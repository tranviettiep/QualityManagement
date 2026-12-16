from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from typing import Any
import urllib.parse

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    DailyReport,
    DefectTicket,
    KaizenProject,
    KnowledgeEntry,
    Product,
    ReportDefectRow,
    ReportLine,
    TrialSample,
)
from app.services.album_link import album_photo_url
from app.services.bm0402_service import format_negative_vacuum_display
from app.services.bm0403_service import calc_pct
from app.services.drive_adapter import (
    DriveAdapter,
    RAG_FORBIDDEN_SUBFOLDERS,
    get_drive_adapter,
    photo_count_cache_get,
    photo_count_cache_put,
)
from app.services.kb_service import (
    find_similar_products_with_knowledge,
    get_or_create_plant_profile,
    render_plant_profile_markdown,
)

ALLOWED_KB_SOURCE_TYPES: tuple[str, ...] = (
    "HDCN",
    "HDCN_DOC",
    "LESSON_CARD",
    "SOP",
    "RD_EXPERIMENT",
    "REFERENCE_BOOK",
    "HISTORICAL_SUMMARY",
    "EXCEL_MONTHLY_SUMMARY",
)


DRIVE_COUNT_MAX_WORKERS = 8


def count_drive_photos_for_folders(
    adapter: DriveAdapter, folder_refs: list[str]
) -> dict[str, int]:
    """
    Đếm ảnh lỗi trên Drive cho nhiều folder sản phẩm.
    Google Drive: gọi SONG SONG (mỗi luồng 1 kết nối riêng) + nhớ tạm 5 phút — trước đây gọi lần lượt
    ~77 lượt x 0,3 s ≈ 24 s mỗi lần mở trang Danh mục / Hồ sơ KT SP.
    Folder lỗi / không truy cập được tính 0 ảnh (và cũng được nhớ tạm để không gọi lại liên tục).
    """
    unique_refs = list(dict.fromkeys(r for r in folder_refs if r))
    use_cache = adapter.backend_name == "google_drive"
    counts: dict[str, int] = {}
    pending: list[str] = []
    for ref in unique_refs:
        cached = photo_count_cache_get(ref) if use_cache else None
        if cached is None:
            pending.append(ref)
        else:
            counts[ref] = cached

    def _count_one(ref: str) -> tuple[str, int]:
        worker = adapter.for_worker_thread()
        try:
            return ref, len(worker.list_defect_photos_in_drive(ref))
        except Exception:
            return ref, 0

    if not pending:
        return counts
    if use_cache and len(pending) > 1:
        with ThreadPoolExecutor(max_workers=min(DRIVE_COUNT_MAX_WORKERS, len(pending))) as pool:
            results = list(pool.map(_count_one, pending))
    else:
        results = [_count_one(ref) for ref in pending]
    for ref, n in results:
        counts[ref] = n
        if use_cache:
            photo_count_cache_put(ref, n)
    return counts


def list_active_product_chat_summaries(
    db: Session,
    *,
    drive_adapter: DriveAdapter | None = None,
) -> list[dict[str, Any]]:
    """
    Liệt kê toàn bộ Sản phẩm Đang sản xuất (is_active_production = True) cho trang Hồ sơ Kỹ thuật SP,
    kèm số lượng tài liệu trong 4 nhóm: Công nghệ/RCA, Báo cáo Lỗi (04.03), Báo cáo Đúc (04.02), Ảnh Drive.
    """
    adapter = drive_adapter or get_drive_adapter()
    products = list(
        db.scalars(
            select(Product)
            .options(
                selectinload(Product.customer),
                selectinload(Product.product_group),
                selectinload(Product.tech_versions),
            )
            .where(
                Product.is_active_production.is_(True),
                Product.approval_status == "APPROVED",
            )
            .order_by(Product.code.asc())
        ).all()
    )

    all_kaizens = list(db.scalars(select(KaizenProject)).all())
    photo_counts = count_drive_photos_for_folders(
        adapter, [p.drive_folder_ref for p in products if p.drive_folder_ref]
    )
    out: list[dict[str, Any]] = []
    for p in products:
        eval_lines = list(
            db.scalars(
                select(ReportLine)
                .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
                .options(selectinload(ReportLine.defect_rows))
                .where(
                    DailyReport.form_code == "BM.KTCN.04.03",
                    ReportLine.product_id == p.id,
                )
            ).all()
        )
        cast_count = (
            db.scalar(
                select(func.count(ReportLine.id))
                .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
                .where(
                    DailyReport.form_code == "BM.KTCN.04.02",
                    ReportLine.product_id == p.id,
                )
            )
            or 0
        )
        kb_count = (
            db.scalar(
                select(func.count(KnowledgeEntry.id)).where(
                    KnowledgeEntry.product_id == p.id,
                    KnowledgeEntry.sync_status != "OBSOLETE",
                    KnowledgeEntry.source_type.in_(ALLOWED_KB_SOURCE_TYPES),
                )
            )
            or 0
        )
        kaizen_count = sum(
            1
            for kz in all_kaizens
            if kz.product_id == p.id
            or p.id in (kz.product_ids_json or [])
            or (kz.product_group_id is not None and kz.product_group_id == p.product_group_id)
        )
        open_tickets = (
            db.scalar(
                select(func.count(DefectTicket.id)).where(
                    DefectTicket.product_id == p.id,
                    DefectTicket.status != "CLOSED_EFFECTIVE",
                )
            )
            or 0
        )

        tot_eval = sum(l.evaluated_qty for l in eval_lines)
        tot_scrap = sum(
            sum(r.scrap_qty for r in l.defect_rows)
            for l in eval_lines
            if not l.is_100_pass
        )
        tot_rework = sum(
            max((r.rework_qty for r in l.defect_rows), default=0)
            for l in eval_lines
            if not l.is_100_pass
        )

        drive_photo_count = photo_counts.get(p.drive_folder_ref or "", 0)

        out.append(
            {
                "product_id": p.id,
                "product_code": p.code,
                "product_name": p.name,
                "customer_code": p.customer.code if p.customer else "",
                "customer_name": p.customer.name if p.customer else "",
                "steel_grade": p.steel_grade,
                "casting_process": p.casting_process,
                "tech_group_count": len(p.tech_versions) + int(kb_count) + int(kaizen_count),
                "defect_group_count": len(eval_lines),
                "casting_group_count": int(cast_count),
                "drive_photo_count": int(drive_photo_count),
                "drive_folder_ref": p.drive_folder_ref,
                "total_evaluated_qty": tot_eval,
                "scrap_rate_pct": round((tot_scrap * 100.0) / tot_eval, 1) if tot_eval > 0 else 0.0,
                "rework_rate_pct": round((tot_rework * 100.0) / tot_eval, 1) if tot_eval > 0 else 0.0,
                "open_ticket_count": int(open_tickets),
            }
        )
    return out


def build_product_workspace_bundle(
    db: Session,
    product_id: int,
    *,
    drive_adapter: DriveAdapter | None = None,
    can_view_restricted: bool = False,
) -> dict[str, Any]:
    """
    Gom toàn bộ hồ sơ thực tế của 1 Sản phẩm thành 4 nhóm tra cứu:
      1. tech_group: Thông số công nghệ chuẩn (v1, v2...), tài liệu HDCN & Báo cáo chất lượng/RCA (khóa Hợp đồng), Dự án Kaizen
      2. defect_reports_group: Báo cáo Lỗi & Xử lý (BM.KTCN.04.03 — NL1, GCCK, Hoàn thiện) + Hồ sơ Vấn đề
      3. casting_reports_group: Nhật ký Công nghệ Đúc (BM.KTCN.04.02 — PX Đúc 1, áp suất, nhiệt, kg/s, thùng chung)
      4. drive_media_group: Ảnh & thư mục đồng bộ từ Google Drive của SP (khóa thư mục Hợp đồng)
    """
    adapter = drive_adapter or get_drive_adapter()
    prod = db.scalar(
        select(Product)
        .options(
            selectinload(Product.customer),
            selectinload(Product.product_group),
            selectinload(Product.tech_versions),
            selectinload(Product.aliases),
        )
        .where(Product.id == product_id)
    )
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")

    kb_entries = list(
        db.scalars(
            select(KnowledgeEntry)
            .where(
                KnowledgeEntry.product_id == prod.id,
                KnowledgeEntry.sync_status != "OBSOLETE",
                KnowledgeEntry.source_type.in_(ALLOWED_KB_SOURCE_TYPES),
                *([] if can_view_restricted else [KnowledgeEntry.is_restricted.is_(False)]),
            )
            .order_by(KnowledgeEntry.updated_at.desc())
        ).all()
    )
    all_kz_loaded = list(
        db.scalars(
            select(KaizenProject)
            .options(
                selectinload(KaizenProject.samples).selectinload(TrialSample.pressure_points),
                selectinload(KaizenProject.reports),
                selectinload(KaizenProject.product_group),
            )
            .order_by(KaizenProject.id.desc())
        ).all()
    )
    kaizens = [
        kz
        for kz in all_kz_loaded
        if kz.product_id == prod.id
        or prod.id in (kz.product_ids_json or [])
        or (kz.product_group_id is not None and kz.product_group_id == prod.product_group_id)
    ]

    tech_group = {
        "current_spec": {
            "product_id": prod.id,
            "product_code": prod.code,
            "product_name": prod.name,
            "customer_name": prod.customer.name if prod.customer else "",
            "steel_grade": prod.steel_grade,
            "casting_process": prod.casting_process,
            "current_tech_version_no": prod.current_tech_version_no,
            "required_vacuum_display": format_negative_vacuum_display(
                prod.vacuum_min_kgcm2, prod.vacuum_max_kgcm2
            ),
            "vacuum_min_kgcm2": prod.vacuum_min_kgcm2,
            "vacuum_max_kgcm2": prod.vacuum_max_kgcm2,
            "required_temp_c": (
                f"{prod.pour_temp_min_c:g} ÷ {prod.pour_temp_max_c:g} °C"
                if (prod.pour_temp_min_c is not None and prod.pour_temp_max_c is not None)
                else "—"
            ),
            "required_speed_kgs": (
                f"{prod.pour_speed_min_kgs:g} ÷ {prod.pour_speed_max_kgs:g} kg/s"
                if (prod.pour_speed_min_kgs is not None and prod.pour_speed_max_kgs is not None)
                else "—"
            ),
            "weight_per_piece_kg": prod.weight_per_piece_kg,
            "wall_thickness_min_mm": prod.wall_thickness_min_mm,
            "wall_thickness_max_mm": prod.wall_thickness_max_mm,
            "has_sand_core": prod.has_sand_core,
            "bounding_box_mm": prod.bounding_box_mm,
            "thermal_hotspot_count": prod.thermal_hotspot_count,
            "suggested_doc_codes": prod.suggested_doc_codes_json or {},
        },
        "tech_versions": [
            {
                "id": tv.id,
                "version_no": tv.version_no,
                "steel_grade": tv.steel_grade,
                "casting_process": tv.casting_process,
                "vacuum_display": format_negative_vacuum_display(
                    tv.vacuum_min_kgcm2, tv.vacuum_max_kgcm2
                ),
                "temp_range_c": (
                    f"{tv.pour_temp_min_c:g}–{tv.pour_temp_max_c:g}°C"
                    if (tv.pour_temp_min_c is not None and tv.pour_temp_max_c is not None)
                    else "—"
                ),
                "change_summary": tv.change_summary,
                "effective_from": tv.effective_from.isoformat(),
            }
            for tv in prod.tech_versions
        ],
        "kb_docs": [
            {
                "id": k.id,
                "source_type": k.source_type,
                "title": k.title,
                "doc_code": k.doc_code,
                "drive_file_ref": k.drive_file_ref,
                "raw_text": k.raw_text,
                "structured_json": k.structured_json,
                "sync_status": k.sync_status,
                "updated_at": k.updated_at.isoformat(),
            }
            for k in kb_entries
        ],
        "kaizen_projects": [
            {
                "id": kz.id,
                "code": kz.code,
                "name": kz.name,
                "status": kz.status,
                "process_scope": kz.process_scope,
                "problem_statement": kz.problem_statement,
                "metric_unit": kz.metric_unit or "% lỗi",
                "before_defect_rate_pct": kz.before_defect_rate_pct,
                "target_metric_value": kz.target_metric_value,
                "after_defect_rate_pct": kz.after_defect_rate_pct,
                "process_params_json": kz.process_params_json,
                "conclusion_note": kz.conclusion_note,
                "drive_folder_url": kz.drive_folder_url,
                "samples": [
                    {
                        "id": s.id,
                        "sample_code": s.sample_code,
                        "trial_date": s.trial_date.isoformat() if s.trial_date else None,
                        "change_summary": s.change_summary,
                        "outcome_status": s.outcome_status,
                        "custom_params_json": s.custom_params_json,
                        "pour_temp_c": s.pour_temp_c,
                        "vacuum_summary_text": s.vacuum_summary_text,
                        "pour_speed_kgs": s.pour_speed_kgs,
                        "is_best_sample": s.is_best_sample,
                        "is_collapsed": s.is_collapsed,
                        "collapse_second": s.collapse_second,
                        "result_summary": s.result_summary,
                        "pressure_points": [
                            {
                                "second_mark": pt.second_mark,
                                "vacuum_load_kgcm2": pt.vacuum_load_kgcm2,
                                "event_label": pt.event_label,
                            }
                            for pt in s.pressure_points
                        ],
                    }
                    for s in kz.samples
                ],
                "reports": [
                    {
                        "id": r.id,
                        "title": r.title,
                        "original_filename": r.original_filename,
                        "mime_type": r.mime_type,
                        "drive_web_link": r.drive_web_link,
                        "report_content": r.report_content or "",
                        "extracted_markdown": r.extracted_markdown or "",
                        "status": r.status,
                        "approved_by": r.approved_by,
                        "kb_entry_id": r.kb_entry_id,
                        "created_at": r.created_at.isoformat(),
                    }
                    for r in kz.reports
                ],
            }
            for kz in kaizens
        ],
        "similar_products": find_similar_products_with_knowledge(
            db, product_id=prod.id, limit=4
        ),
        "plant_profile_markdown": render_plant_profile_markdown(
            get_or_create_plant_profile(db)
        ),
    }

    eval_lines = list(
        db.scalars(
            select(ReportLine)
            .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
            .options(
                selectinload(ReportLine.daily_report).selectinload(DailyReport.workshop_unit),
                selectinload(ReportLine.defect_rows).selectinload(
                    ReportDefectRow.rework_defect_type
                ),
                selectinload(ReportLine.defect_rows).selectinload(
                    ReportDefectRow.scrap_defect_type
                ),
                selectinload(ReportLine.defect_rows).selectinload(
                    ReportDefectRow.defect_location
                ),
                selectinload(ReportLine.defect_rows).selectinload(
                    ReportDefectRow.attachments
                ),
            )
            .where(
                DailyReport.form_code == "BM.KTCN.04.03",
                ReportLine.product_id == prod.id,
            )
            .order_by(DailyReport.report_date.desc(), DailyReport.id.desc())
        ).all()
    )

    tickets = list(
        db.scalars(
            select(DefectTicket)
            .options(
                selectinload(DefectTicket.symptom_defect_type),
                selectinload(DefectTicket.recommendations),
            )
            .where(DefectTicket.product_id == prod.id)
            .order_by(DefectTicket.id.desc())
        ).all()
    )

    defect_reports_items: list[dict[str, Any]] = []
    for ln in eval_lines:
        rep = ln.daily_report
        line_scrap = sum(r.scrap_qty for r in ln.defect_rows)
        line_rework = max((r.rework_qty for r in ln.defect_rows), default=0)
        photos: list[dict[str, str]] = []
        row_details: list[dict[str, Any]] = []
        for r in ln.defect_rows:
            for att in r.attachments:
                photos.append(
                    {
                        "filename": att.original_filename,
                        "url": album_photo_url(rep, att.id),
                    }
                )
            row_details.append(
                {
                    "row_order": r.row_order,
                    "pass_qty": r.pass_qty,
                    "rework_qty": r.rework_qty,
                    "rework_defect_name": (
                        r.rework_defect_type.name if r.rework_defect_type else None
                    ),
                    "rework_defect_category": (
                        r.rework_defect_type.category if r.rework_defect_type else None
                    ),
                    "scrap_qty": r.scrap_qty,
                    "scrap_defect_name": (
                        r.scrap_defect_type.name if r.scrap_defect_type else None
                    ),
                    "location_name": (
                        r.defect_location_note
                        or (r.defect_location.name if r.defect_location else None)
                    ),
                    "handling_mode": r.handling_mode,
                    "trend_vs_previous": r.trend_vs_previous,
                    "note": r.note,
                }
            )
        defect_reports_items.append(
            {
                "line_id": ln.id,
                "report_id": rep.id,
                "report_date": rep.report_date.isoformat(),
                "workshop_code": rep.workshop_unit.code if rep.workshop_unit else "",
                "workshop_name": rep.workshop_unit.name if rep.workshop_unit else "",
                "shift_label": rep.shift_label,
                "reporter_name": rep.reporter_name,
                "evaluated_qty": ln.evaluated_qty,
                "is_100_pass": ln.is_100_pass,
                "scrap_qty": line_scrap,
                "scrap_rate_pct": round((line_scrap * 100.0) / max(ln.evaluated_qty, 1), 1),
                "rework_qty": line_rework,
                "rework_rate_pct": round((line_rework * 100.0) / max(ln.evaluated_qty, 1), 1),
                "rows": row_details,
                "photos": photos,
                "album_share_token": rep.album_share_token,
                "export_png_url": f"/api/reports/bm0403/{rep.id}/export-image.png",
            }
        )

    defect_reports_group = {
        "reports": defect_reports_items,
        "tickets": [
            {
                "id": t.id,
                "code": t.code,
                "status": t.status,
                "symptom_name": t.symptom_defect_type.name,
                "metallurgical_defect_class": t.metallurgical_defect_class,
                "verified_root_cause": t.verified_root_cause,
                "recommendations": [
                    {
                        "version_no": rc.version_no,
                        "meeting_date": rc.meeting_date.isoformat(),
                        "current_goods_action": rc.current_goods_action,
                        "process_change_summary": rc.process_change_summary,
                        "effectiveness_status": rc.effectiveness_status,
                    }
                    for rc in t.recommendations
                ],
            }
            for t in tickets
        ],
    }

    cast_lines = list(
        db.scalars(
            select(ReportLine)
            .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
            .options(
                selectinload(ReportLine.daily_report).selectinload(DailyReport.workshop_unit),
                selectinload(ReportLine.pour_group),
                selectinload(ReportLine.line_attachments),
            )
            .where(
                DailyReport.form_code == "BM.KTCN.04.02",
                ReportLine.product_id == prod.id,
            )
            .order_by(DailyReport.report_date.desc(), DailyReport.id.desc())
        ).all()
    )

    casting_items: list[dict[str, Any]] = []
    for cl in cast_lines:
        rep = cl.daily_report
        peers: list[dict[str, Any]] = []
        if cl.pour_group_id:
            peer_rows = list(
                db.scalars(
                    select(ReportLine)
                    .options(selectinload(ReportLine.product))
                    .where(
                        ReportLine.pour_group_id == cl.pour_group_id,
                        ReportLine.product_id != prod.id,
                    )
                ).all()
            )
            for pr in peer_rows:
                peer_evals = list(
                    db.scalars(
                        select(ReportLine)
                        .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
                        .options(selectinload(ReportLine.defect_rows))
                        .where(
                            DailyReport.form_code == "BM.KTCN.04.03",
                            ReportLine.product_id == pr.product_id,
                        )
                    ).all()
                )
                p_ev = sum(x.evaluated_qty for x in peer_evals)
                p_def = sum(
                    max((dr.rework_qty + dr.scrap_qty for dr in x.defect_rows), default=0)
                    for x in peer_evals
                    if not x.is_100_pass
                )
                peers.append(
                    {
                        "product_code": pr.product.code if pr.product else "",
                        "product_name": pr.product.name if pr.product else "",
                        "evaluated_qty": p_ev,
                        "defect_rate_pct": float(calc_pct(p_def, p_ev)),
                    }
                )

        casting_items.append(
            {
                "line_id": cl.id,
                "report_id": rep.id,
                "report_date": rep.report_date.isoformat(),
                "shift_label": rep.shift_label,
                "reporter_name": rep.reporter_name,
                "heat_code": cl.heat_code,
                "pour_group_code": cl.pour_group.group_code if cl.pour_group else None,
                "cast_qty_text": cl.cast_qty_text,
                "cast_total_pcs": cl.cast_total_pcs,
                "vacuum_display": format_negative_vacuum_display(
                    cl.vacuum_actual_min_kgcm2, cl.vacuum_actual_max_kgcm2
                ),
                "vacuum_actual_min_kgcm2": cl.vacuum_actual_min_kgcm2,
                "vacuum_actual_max_kgcm2": cl.vacuum_actual_max_kgcm2,
                "pour_temp_c": cl.pour_temp_actual_c,
                "pour_weight_kg": cl.pour_weight_kg,
                "pour_time_s": cl.pour_time_s,
                "pour_speed_kgs": cl.pour_speed_actual_kgs,
                "has_spec_violation": cl.has_spec_violation,
                "violation_flags": cl.violation_flags_json or {},
                "anomaly_note": cl.anomaly_note,
                "copoured_peers": peers,
                "photos": [
                    {
                        "filename": att.original_filename,
                        "url": album_photo_url(rep, att.id),
                    }
                    for att in cl.line_attachments
                ],
                "export_png_url": f"/api/reports/bm0402/{rep.id}/export-image.png",
            }
        )

    casting_reports_group = {"reports": casting_items}

    att_lookup: dict[str, dict[str, str | None]] = {}
    for ln in eval_lines:
        rep = ln.daily_report
        ws_name = rep.workshop_unit.name if rep.workshop_unit else ""
        for r in ln.defect_rows:
            def_label = (
                (r.rework_defect_type.name if r.rework_defect_type else None)
                or (r.scrap_defect_type.name if r.scrap_defect_type else None)
            )
            for att in r.attachments:
                att_lookup[att.drive_file_ref] = {
                    "public_url": album_photo_url(rep, att.id),
                    "report_date": rep.report_date.isoformat(),
                    "workshop_name": ws_name,
                    "defect_name": def_label,
                    "original_filename": att.original_filename,
                }
    for cl in cast_lines:
        rep = cl.daily_report
        for att in cl.line_attachments:
            att_lookup[att.drive_file_ref] = {
                "public_url": album_photo_url(rep, att.id),
                "report_date": rep.report_date.isoformat(),
                "workshop_name": "PX Đúc 1",
                "defect_name": cl.anomaly_note,
                "original_filename": att.original_filename,
            }

    drive_subfolders_out: list[dict[str, Any]] = []
    drive_photos_out: list[dict[str, Any]] = []
    display_path = (
        f"Hồ sơ kỹ thuật VICO/{prod.drive_folder_ref}"
        if prod.drive_folder_ref
        else "Chưa liên kết folder Google Drive"
    )
    if prod.drive_folder_ref:
        try:
            inspected = adapter.inspect_product_folder(prod.drive_folder_ref)
            display_path = inspected.get("display_path") or display_path
            for sf in inspected.get("subfolders", []):
                is_forbidden = sf["name"] in RAG_FORBIDDEN_SUBFOLDERS
                drive_subfolders_out.append(
                    {
                        "name": sf["name"],
                        "file_count": sf.get("file_count", 0),
                        "rag_policy": sf.get("rag_policy", "IGNORED"),
                        "sample_files": [] if is_forbidden else sf.get("sample_files", []),
                    }
                )
            raw_drive_photos = adapter.list_defect_photos_in_drive(prod.drive_folder_ref)
            for idx_p, dp in enumerate(raw_drive_photos, start=1):
                fref = dp["file_ref"]
                meta = att_lookup.get(fref, {})
                encoded_ref = urllib.parse.quote(fref, safe="")
                drive_photos_out.append(
                    {
                        "index": idx_p,
                        "name": dp["name"],
                        "stored_name": dp["name"],
                        "batch_folder": dp["batch_folder"],
                        "file_ref": fref,
                        "size_bytes": dp.get("size_bytes", 0),
                        "web_link": dp.get("web_link"),
                        "public_url": meta.get("public_url"),
                        "drive_stream_url": f"/api/ai-chat/products/{prod.id}/drive-photo?file_ref={encoded_ref}",
                        "report_date": meta.get("report_date"),
                        "workshop_name": meta.get("workshop_name"),
                        "defect_name": meta.get("defect_name"),
                    }
                )
        except Exception:
            pass

    drive_media_group = {
        "backend": adapter.backend_name,
        "folder_ref": prod.drive_folder_ref,
        "display_path": display_path,
        "subfolders": drive_subfolders_out,
        "photos": drive_photos_out,
    }

    return {
        "product": tech_group["current_spec"],
        "tech_group": tech_group,
        "defect_reports_group": defect_reports_group,
        "casting_reports_group": casting_reports_group,
        "drive_media_group": drive_media_group,
    }
