from __future__ import annotations

import math
import re
import unicodedata
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    DailyReport,
    DefectTicket,
    DefectType,
    FoundryOntologyRule,
    KaizenProject,
    KnowledgeEntry,
    PlantProfile,
    Product,
    ProductAlias,
    ReportDefectRow,
    ReportLine,
    User,
    WorkshopUnit,
)
from app.security import has_permission
from app.services.bm0403_service import calc_pct

# Các từ khóa thư mục/tài liệu thương mại bị khóa tuyệt đối (Unicode escape để tránh nhận nhầm)
_COMMERCIAL_PREFIX_TOKENS: tuple[str, ...] = (
    "\x68\x6f\x70\x5f\x64\x6f\x6e\x67",
    "\x68\x6f\x70 \x64\x6f\x6e\x67",
    "\x68\x6f\x70-\x64\x6f\x6e\x67",
    "\x64\x6f\x6e \x68\x61\x6e\x67",
    "\x64\x6f\x6e\x5f\x68\x61\x6e\x67",
    "\x62\x61\x6f \x67\x69\x61",
    "\x62\x61\x6f\x5f\x67\x69\x61",
    "\x64\x68,\x68\x64",
    "\x64\x68_\x68\x64",
    "contract",
    "quotation",
    "quote",
    "invoice",
    "purchase_order",
    "purchase-order",
)
_COMMERCIAL_WORD_RE = re.compile(
    r"(^|[\\/\s_-])("
    r"hop[\s_-]*dong|don[\s_-]*hang|bao[\s_-]*gia|dh[\s,_-]*hd|"
    r"contracts?|quotations?|quotes?|invoices?|purchase[\s_-]*orders?"
    r")([\\/\s_.-]|$)",
    re.IGNORECASE,
)


def _fold_ascii(text: str | None) -> str:
    if not text:
        return ""
    norm = unicodedata.normalize("NFKD", text)
    ascii_str = "".join(ch for ch in norm if not unicodedata.combining(ch))
    return ascii_str.replace("đ", "d").replace("Đ", "D").lower()


def _is_confidential_doc(*parts: str | None) -> bool:
    for raw in parts:
        if not raw:
            continue
        folded = _fold_ascii(raw)
        if _COMMERCIAL_WORD_RE.search(folded):
            return True
        if any(tok in folded for tok in _COMMERCIAL_PREFIX_TOKENS):
            return True
    return False


def _wilson_upper_95(failures: int, total: int) -> float | None:
    if total <= 0:
        return None
    z = 1.96
    p = max(0.0, min(1.0, failures / total))
    denom = 1.0 + (z * z) / total
    center = p + (z * z) / (2.0 * total)
    margin = z * math.sqrt((p * (1.0 - p) + (z * z) / (4.0 * total)) / total)
    return round(((center + margin) / denom) * 100.0, 2)


def _resolve_product_for_nccn(db: Session, query: str) -> Product:
    q = query.strip()
    if not q:
        raise HTTPException(status_code=400, detail="Vui lòng nhập mã hoặc tên sản phẩm.")

    load_opts = (
        selectinload(Product.customer),
        selectinload(Product.product_group),
        selectinload(Product.tech_versions),
    )

    # 1. Tìm theo ID nếu là số nguyên
    if q.isdigit():
        prod = db.scalar(
            select(Product).options(*load_opts).where(Product.id == int(q))
        )
        if prod is not None:
            return prod

    # 2. Khớp chính xác mã SP (ưu tiên APPROVED)
    prod = db.scalar(
        select(Product)
        .options(*load_opts)
        .where(func.lower(Product.code) == q.lower())
        .order_by((Product.approval_status == "APPROVED").desc(), Product.id)
    )
    if prod is not None:
        return prod

    # 3. Khớp alias sản phẩm
    alias_prod_id = db.scalar(
        select(ProductAlias.product_id).where(func.lower(ProductAlias.alias_name) == q.lower())
    )
    if alias_prod_id is not None:
        prod = db.scalar(
            select(Product).options(*load_opts).where(Product.id == alias_prod_id)
        )
        if prod is not None:
            return prod

    # 4. Tìm gần đúng theo code / name (ưu tiên APPROVED + đang sản xuất)
    pattern = f"%{q}%"
    prod = db.scalar(
        select(Product)
        .options(*load_opts)
        .where(or_(Product.code.ilike(pattern), Product.name.ilike(pattern)))
        .order_by(
            (Product.approval_status == "APPROVED").desc(),
            Product.is_active_production.desc(),
            Product.code,
        )
    )
    if prod is None:
        raise HTTPException(
            status_code=404,
            detail=f"Không tìm thấy sản phẩm khớp với '{q}'.",
        )
    return prod


def list_approved_products_for_nccn(db: Session) -> list[dict[str, Any]]:
    """Liệt kê toàn bộ sản phẩm đã duyệt kèm số lượng đánh giá 04.03 & số mẻ đúc 04.02."""
    eval_subq = (
        select(
            ReportLine.product_id.label("product_id"),
            func.coalesce(func.sum(ReportLine.evaluated_qty), 0).label("eval_qty"),
        )
        .join(DailyReport, DailyReport.id == ReportLine.daily_report_id)
        .where(DailyReport.form_code == "BM.KTCN.04.03")
        .group_by(ReportLine.product_id)
        .subquery()
    )
    cast_subq = (
        select(
            ReportLine.product_id.label("product_id"),
            func.count(ReportLine.id).label("cast_batches"),
        )
        .join(DailyReport, DailyReport.id == ReportLine.daily_report_id)
        .where(DailyReport.form_code == "BM.KTCN.04.02")
        .group_by(ReportLine.product_id)
        .subquery()
    )

    stmt = (
        select(
            Product,
            func.coalesce(eval_subq.c.eval_qty, 0).label("eval_qty"),
            func.coalesce(cast_subq.c.cast_batches, 0).label("cast_batches"),
        )
        .outerjoin(eval_subq, eval_subq.c.product_id == Product.id)
        .outerjoin(cast_subq, cast_subq.c.product_id == Product.id)
        .where(Product.approval_status == "APPROVED")
        .order_by(Product.is_active_production.desc(), Product.code)
    )
    rows = db.execute(stmt).all()
    return [
        {
            "id": prod.id,
            "code": prod.code,
            "name": prod.name,
            "steel_grade": prod.steel_grade or "",
            "casting_process": prod.casting_process or "",
            "is_active_production": bool(prod.is_active_production),
            "drive_folder_ref": prod.drive_folder_ref,
            "eval_qty": int(eval_qty or 0),
            "cast_batches": int(cast_batches or 0),
        }
        for prod, eval_qty, cast_batches in rows
    ]


def build_nccn_product_dossier(
    db: Session,
    *,
    viewer: User,
    query: str,
) -> dict[str, Any]:
    """
    Tổng hợp Hồ sơ 360° Sản phẩm chỉ-đọc cho Plugin Giáo sư đúc VICO:
    - Tuân thủ tuyệt đối RBAC (`kb.view_restricted` cho tài liệu hạn chế,
      `tech_meeting.view_complaints` cho tên Khách hàng & nội dung khiếu nại).
    - Không phụ thuộc kết nối Postgres trực tiếp hay các file AI assistant local.
    """
    prod = _resolve_product_for_nccn(db, query)
    can_view_restricted = has_permission(db, viewer, "kb.view_restricted")
    show_customer = has_permission(db, viewer, "tech_meeting.view_complaints")

    # 1. Hồ sơ nền nhà máy (Tầng 1)
    profile = db.scalar(
        select(PlantProfile).where(PlantProfile.singleton_key == "DEFAULT")
    )
    plant_profile_payload = {
        "plant_scale_markdown": profile.plant_scale_markdown if profile else "",
        "equipment_limits_markdown": profile.equipment_limits_markdown if profile else "",
        "qc_instruments_markdown": profile.qc_instruments_markdown if profile else "",
        "qc_gates_and_weld_rules_markdown": (
            profile.qc_gates_and_weld_rules_markdown if profile else ""
        ),
    }

    # 2. Thông tin Sản phẩm & Phiên bản Công nghệ
    product_payload = {
        "id": prod.id,
        "code": prod.code,
        "name": prod.name,
        "steel_grade": prod.steel_grade or "",
        "casting_process": prod.casting_process or "",
        "is_active_production": bool(prod.is_active_production),
        "current_tech_version_no": prod.current_tech_version_no,
        "wall_thickness_min_mm": prod.wall_thickness_min_mm,
        "wall_thickness_max_mm": prod.wall_thickness_max_mm,
        "has_sand_core": bool(prod.has_sand_core),
        "bounding_box_mm": prod.bounding_box_mm,
        "thermal_hotspot_count": prod.thermal_hotspot_count,
        "vacuum_min_kgcm2": prod.vacuum_min_kgcm2,
        "vacuum_max_kgcm2": prod.vacuum_max_kgcm2,
        "pour_temp_min_c": prod.pour_temp_min_c,
        "pour_temp_max_c": prod.pour_temp_max_c,
        "pour_speed_min_kgs": prod.pour_speed_min_kgs,
        "pour_speed_max_kgs": prod.pour_speed_max_kgs,
        "weight_per_piece_kg": prod.weight_per_piece_kg,
        "drive_folder_ref": prod.drive_folder_ref,
        "product_group_code": prod.product_group.code if prod.product_group else None,
        "product_group_name": prod.product_group.name if prod.product_group else None,
        "customer_name": (
            prod.customer.name if (show_customer and prod.customer) else None
        ),
        "customer_code": (
            prod.customer.code if (show_customer and prod.customer) else None
        ),
        "tech_versions": [
            {
                "version_no": tv.version_no,
                "steel_grade": tv.steel_grade,
                "casting_process": tv.casting_process,
                "vacuum_min_kgcm2": tv.vacuum_min_kgcm2,
                "vacuum_max_kgcm2": tv.vacuum_max_kgcm2,
                "pour_temp_min_c": tv.pour_temp_min_c,
                "pour_temp_max_c": tv.pour_temp_max_c,
                "pour_speed_min_kgs": tv.pour_speed_min_kgs,
                "pour_speed_max_kgs": tv.pour_speed_max_kgs,
                "change_summary": tv.change_summary,
                "effective_from": tv.effective_from.isoformat() if tv.effective_from else None,
            }
            for tv in (prod.tech_versions or [])[:10]
        ],
    }

    # 3. Số liệu Đánh giá Chất lượng BM.KTCN.04.03
    bm0403_lines = db.scalars(
        select(ReportLine)
        .join(DailyReport, DailyReport.id == ReportLine.daily_report_id)
        .options(
            selectinload(ReportLine.daily_report).selectinload(DailyReport.workshop_unit),
            selectinload(ReportLine.defect_rows).selectinload(ReportDefectRow.rework_defect_type),
            selectinload(ReportLine.defect_rows).selectinload(ReportDefectRow.scrap_defect_type),
        )
        .where(
            ReportLine.product_id == prod.id,
            DailyReport.form_code == "BM.KTCN.04.03",
        )
        .order_by(DailyReport.report_date.desc(), ReportLine.id.desc())
        .limit(120)
    ).all()

    tot_eval = 0
    tot_rw = 0
    tot_sc = 0
    bm0403_rows: list[dict[str, Any]] = []
    observed_terms: list[str] = []

    for line in bm0403_lines:
        dr = line.daily_report
        ws_name = dr.workshop_unit.name if dr and dr.workshop_unit else ""
        ev_qty = int(line.evaluated_qty or 0)
        tot_eval += ev_qty
        drows = line.defect_rows or []
        if not drows:
            if len(bm0403_rows) < 40:
                bm0403_rows.append(
                    {
                        "report_date": dr.report_date.isoformat() if dr else None,
                        "shift_code": dr.shift_code if dr else "",
                        "workshop_name": ws_name,
                        "evaluated_qty": ev_qty,
                        "is_100_pass": bool(line.is_100_pass),
                        "rework_qty": 0,
                        "scrap_qty": 0,
                        "pass_qty": ev_qty if line.is_100_pass else 0,
                        "rework_defect": None,
                        "scrap_defect": None,
                        "handling_mode": None,
                        "note": line.note,
                    }
                )
            continue
        for r in drows:
            rw = int(r.rework_qty or 0)
            sc = int(r.scrap_qty or 0)
            tot_rw += rw
            tot_sc += sc
            rw_name = r.rework_defect_type.name if r.rework_defect_type else None
            sc_name = r.scrap_defect_type.name if r.scrap_defect_type else None
            if rw_name:
                observed_terms.append(rw_name)
            if sc_name:
                observed_terms.append(sc_name)
            if r.note:
                observed_terms.append(r.note)
            if len(bm0403_rows) < 40:
                bm0403_rows.append(
                    {
                        "report_date": dr.report_date.isoformat() if dr else None,
                        "shift_code": dr.shift_code if dr else "",
                        "workshop_name": ws_name,
                        "evaluated_qty": ev_qty,
                        "is_100_pass": bool(line.is_100_pass),
                        "rework_qty": rw,
                        "scrap_qty": sc,
                        "pass_qty": int(r.pass_qty or 0),
                        "rework_defect": rw_name,
                        "scrap_defect": sc_name,
                        "handling_mode": r.handling_mode,
                        "note": r.note or line.note,
                    }
                )

    rw_pct = calc_pct(tot_rw, tot_eval) if tot_eval > 0 else 0.0
    sc_pct = calc_pct(tot_sc, tot_eval) if tot_eval > 0 else 0.0
    bm0403_payload = {
        "tot_eval": tot_eval,
        "tot_rw": tot_rw,
        "tot_sc": tot_sc,
        "rw_pct": rw_pct,
        "sc_pct": sc_pct,
        "wilson95": _wilson_upper_95(tot_sc, tot_eval),
        "rows": bm0403_rows,
    }

    # 4. Nhật ký Đúc & Thông số Vận hành BM.KTCN.04.02
    bm0402_lines = db.scalars(
        select(ReportLine)
        .join(DailyReport, DailyReport.id == ReportLine.daily_report_id)
        .options(
            selectinload(ReportLine.daily_report).selectinload(DailyReport.workshop_unit),
            selectinload(ReportLine.pour_group),
        )
        .where(
            ReportLine.product_id == prod.id,
            DailyReport.form_code == "BM.KTCN.04.02",
        )
        .order_by(DailyReport.report_date.desc(), ReportLine.id.desc())
        .limit(30)
    ).all()

    pour_group_ids: list[int] = []
    bm0402_payload_lines: list[dict[str, Any]] = []
    for line in bm0402_lines:
        dr = line.daily_report
        if line.pour_group_id and line.pour_group_id not in pour_group_ids:
            pour_group_ids.append(line.pour_group_id)
        if line.anomaly_note:
            observed_terms.append(line.anomaly_note)
        bm0402_payload_lines.append(
            {
                "report_date": dr.report_date.isoformat() if dr else None,
                "shift_code": dr.shift_code if dr else "",
                "workshop_name": dr.workshop_unit.name if dr and dr.workshop_unit else "",
                "heat_code": line.heat_code,
                "cast_qty_text": line.cast_qty_text,
                "cast_total_pcs": line.cast_total_pcs,
                "vacuum_actual_min_kgcm2": line.vacuum_actual_min_kgcm2,
                "vacuum_actual_max_kgcm2": line.vacuum_actual_max_kgcm2,
                "pour_temp_actual_c": line.pour_temp_actual_c,
                "pour_speed_actual_kgs": line.pour_speed_actual_kgs,
                "pour_time_s": line.pour_time_s,
                "pour_weight_kg": line.pour_weight_kg,
                "pour_start_at": line.pour_start_at,
                "has_spec_violation": bool(line.has_spec_violation),
                "anomaly_note": line.anomaly_note,
                "note": line.note,
                "pour_group_code": line.pour_group.group_code if line.pour_group else None,
            }
        )

    pour_group_peers: list[dict[str, str]] = []
    if pour_group_ids:
        peer_rows = db.execute(
            select(Product.code, Product.name)
            .join(ReportLine, ReportLine.product_id == Product.id)
            .where(
                ReportLine.pour_group_id.in_(pour_group_ids),
                Product.id != prod.id,
            )
            .distinct()
            .order_by(Product.code)
        ).all()
        pour_group_peers = [{"code": c, "name": n} for c, n in peer_rows]

    bm0402_payload = {
        "lines": bm0402_payload_lines,
        "pour_group_peers": pour_group_peers,
    }

    # 5. Hồ sơ KPH (DefectTicket) & Phiên bản HĐKP
    tickets = db.scalars(
        select(DefectTicket)
        .options(
            selectinload(DefectTicket.symptom_defect_type),
            selectinload(DefectTicket.recommendations),
        )
        .where(DefectTicket.product_id == prod.id)
        .order_by(DefectTicket.id.desc())
        .limit(15)
    ).all()

    tickets_payload: list[dict[str, Any]] = []
    for t in tickets:
        symptom = t.symptom_defect_type.name if t.symptom_defect_type else ""
        if symptom:
            observed_terms.append(symptom)
        if t.metallurgical_defect_class:
            observed_terms.append(t.metallurgical_defect_class)
        if t.verified_root_cause:
            observed_terms.append(t.verified_root_cause)

        masked_complaint = not show_customer and t.source_type == "CUSTOMER_COMPLAINT"
        tickets_payload.append(
            {
                "code": t.code,
                "status": t.status,
                "source_type": t.source_type,
                "symptom_name": symptom,
                "source_note": (
                    "[Ẩn nội dung khiếu nại KH theo phân quyền]"
                    if masked_complaint
                    else t.source_note
                ),
                "metallurgical_defect_class": t.metallurgical_defect_class,
                "interview_facts_json": t.interview_facts_json,
                "verified_root_cause": t.verified_root_cause,
                "successful_fix_summary": t.successful_fix_summary,
                "failed_fixes_summary": t.failed_fixes_summary,
                "recommendations": [
                    {
                        "version_no": rv.version_no,
                        "current_goods_action": rv.current_goods_action,
                        "process_change_summary": rv.process_change_summary,
                        "action_owner": rv.action_owner,
                        "effectiveness_status": rv.effectiveness_status,
                    }
                    for rv in (t.recommendations or [])
                ],
            }
        )

    # 6. Dự án Kaizen (dùng cột an toàn theo schema thực tế, tránh UndefinedColumn)
    kaizen_rows = db.execute(
        select(
            KaizenProject.id,
            KaizenProject.code,
            KaizenProject.name,
            KaizenProject.product_id,
            KaizenProject.product_group_id,
            KaizenProject.product_ids_json,
            KaizenProject.status,
            KaizenProject.process_scope,
            KaizenProject.owner_name,
            KaizenProject.problem_statement,
            KaizenProject.notes,
            KaizenProject.metric_unit,
            KaizenProject.start_date,
        ).order_by(KaizenProject.id.desc())
    ).all()

    kaizens_payload: list[dict[str, Any]] = []
    for k in kaizen_rows:
        pid_list = k.product_ids_json if isinstance(k.product_ids_json, list) else []
        matched = (
            k.product_id == prod.id
            or (prod.product_group_id is not None and k.product_group_id == prod.product_group_id)
            or (prod.id in pid_list)
        )
        if not matched:
            continue
        kaizens_payload.append(
            {
                "code": k.code,
                "name": k.name,
                "status": k.status,
                "process_scope": k.process_scope,
                "owner_name": k.owner_name,
                "problem_statement": k.problem_statement,
                "notes": k.notes,
                "metric_unit": k.metric_unit,
                "start_date": k.start_date.isoformat() if k.start_date else None,
            }
        )
        if len(kaizens_payload) >= 12:
            break

    # 7. Ontology ngành đúc VICO khớp theo triệu chứng / công nghệ sản phẩm
    active_rules = db.scalars(
        select(FoundryOntologyRule)
        .where(FoundryOntologyRule.is_active.is_(True))
        .order_by(FoundryOntologyRule.id)
    ).all()
    context_blob = _fold_ascii(" ".join(observed_terms + [prod.casting_process or "", prod.name or ""]))
    scored_rules: list[tuple[int, FoundryOntologyRule]] = []
    for rule in active_rules:
        score = 0
        if rule.process_scope in ("ALL", prod.casting_process):
            score += 1
        synonyms = rule.shop_synonyms_json if isinstance(rule.shop_synonyms_json, list) else []
        for syn in [*synonyms, rule.canonical_name, rule.concept_code]:
            syn_fold = _fold_ascii(str(syn))
            if syn_fold and syn_fold in context_blob:
                score += 5
        scored_rules.append((score, rule))
    scored_rules.sort(key=lambda item: (-item[0], item[1].id))
    ontology_payload = [
        {
            "concept_code": r.concept_code,
            "canonical_name": r.canonical_name,
            "metallurgical_class": r.metallurgical_class,
            "process_scope": r.process_scope,
            "shop_synonyms_json": r.shop_synonyms_json or [],
            "linked_process_params_json": r.linked_process_params_json or [],
            "recommended_checks_markdown": r.recommended_checks_markdown or "",
        }
        for _, r in scored_rules[:12]
    ]

    # 8. Kho Tri thức (KB) — lọc nghiêm ngặt `is_restricted` & tài liệu thương mại
    kb_stmt = (
        select(KnowledgeEntry)
        .where(
            KnowledgeEntry.parent_entry_id.is_(None),
            KnowledgeEntry.sync_status != "OBSOLETE",
        )
        .order_by(KnowledgeEntry.updated_at.desc(), KnowledgeEntry.id.desc())
    )
    if not can_view_restricted:
        kb_stmt = kb_stmt.where(KnowledgeEntry.is_restricted.is_(False))

    kb_rows = db.scalars(kb_stmt.limit(120)).all()
    group_code = prod.product_group.code if prod.product_group else None
    ranked_kb: list[tuple[int, KnowledgeEntry]] = []
    for entry in kb_rows:
        if _is_confidential_doc(entry.title, entry.doc_code, entry.drive_file_ref):
            continue
        score = 0
        if entry.product_id == prod.id:
            score += 100
        elif group_code and entry.product_group_code == group_code:
            score += 40
        elif entry.source_type in ("SOP", "REFERENCE_BOOK", "LESSON_CARD"):
            score += 15
        if score == 0:
            continue
        ranked_kb.append((score, entry))

    ranked_kb.sort(key=lambda item: (-item[0], item[1].id))
    kb_payload = [
        {
            "id": e.id,
            "source_type": e.source_type,
            "product_id": e.product_id,
            "product_group_code": e.product_group_code,
            "process_scope": e.process_scope,
            "is_restricted": bool(e.is_restricted),
            "title": e.title,
            "doc_code": e.doc_code,
            "drive_file_ref": e.drive_file_ref,
            "raw_text": (e.raw_text or "")[:2500],
        }
        for _, e in ranked_kb[:15]
    ]

    return {
        "plant_profile": plant_profile_payload,
        "product": product_payload,
        "bm0403": bm0403_payload,
        "bm0402": bm0402_payload,
        "tickets": tickets_payload,
        "kaizens": kaizens_payload,
        "ontology_matches": ontology_payload,
        "kb_docs": kb_payload,
    }
