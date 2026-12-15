from __future__ import annotations

from datetime import UTC, date, datetime
import io
import re
import secrets
from typing import Any

import openpyxl
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    DailyReport,
    DefectType,
    KnowledgeEntry,
    Product,
    ProductAlias,
    ReportDefectRow,
    ReportLine,
    WorkshopUnit,
)
from app.services.bm0402_service import (
    compute_pour_speed_kgs,
    evaluate_bm0402_spec_violations,
    parse_cast_qty_expr,
    parse_positive_vacuum_range,
)
from app.services.bm0403_service import DefectRowInput, compute_bm0403_line_rows
from app.services.code_generator import strip_vietnamese_accents
from app.services.embedding_service import compute_text_embedding_with_model


def _norm_key(val: str | None) -> str:
    if not val:
        return ""
    ascii_s = strip_vietnamese_accents(val).lower()
    return re.sub(r"[^a-z0-9]+", " ", ascii_s).strip()


def _parse_sheet_date(sheet_name: str, fallback_year: int = 2026) -> date | None:
    s = sheet_name.strip()
    m_iso = re.search(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", s)
    if m_iso:
        try:
            return date(int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3)))
        except ValueError:
            pass
    m_dmy = re.search(r"(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?", s)
    if m_dmy:
        d, mo = int(m_dmy.group(1)), int(m_dmy.group(2))
        yr = int(m_dmy.group(3)) if m_dmy.group(3) else fallback_year
        if yr < 100:
            yr += 2000
        try:
            return date(yr, mo, d)
        except ValueError:
            pass
    return None


def _build_product_lookup(db: Session) -> dict[str, Product]:
    products = list(
        db.scalars(select(Product).options(selectinload(Product.aliases))).all()
    )
    lookup: dict[str, Product] = {}
    for p in products:
        lookup[_norm_key(p.code)] = p
        lookup[_norm_key(p.name)] = p
        for al in p.aliases:
            lookup[_norm_key(al.alias_name)] = p
    return lookup


def _build_defect_lookup(db: Session) -> dict[str, DefectType]:
    defects = list(db.scalars(select(DefectType)).all())
    lookup: dict[str, DefectType] = {}
    for d in defects:
        lookup[_norm_key(d.code)] = d
        lookup[_norm_key(d.name)] = d
        for leg in d.legacy_names or []:
            lookup[_norm_key(leg)] = d
    return lookup


def build_sample_monthly_excel_bytes(form_code: str = "BM.KTCN.04.03") -> bytes:
    """
    Tạo file Excel mẫu chuẩn cấu trúc '1 file/tháng nhiều sheet ngày' của VICO
    (có kèm tên gọi viết lệch như 'ALKTOP 1130 H', 'Ishizue 457 - 1150' để kiểm thử ghép Alias).
    """
    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = "18-10-2026"

    if form_code == "BM.KTCN.04.02":
        headers = [
            "TT",
            "Tên Sản Phẩm",
            "Khách Hàng",
            "Mác Thép",
            "Số lượng đúc",
            "Áp suất TT",
            "Nhiệt độ rót TT",
            "Khối lượng rót (kg)",
            "Thời gian rót (s)",
            "Hiện tượng bất thường",
        ]
        ws1.append(["CÔNG TY TNHH THẮNG LỢI - BÁO CÁO NGÀY BM.KTCN.04.02"])
        ws1.append(headers)
        ws1.append([1, "ALKTOP 1130H", "W-W", "SCW480", "22x4", "0,46 - 0,58", 1625, 352, 64, "Áp hút hụt nhẹ đầu ca"])
        ws1.append([2, "Ishizue 457 - 1150", "Win-Win", "SCW480", "5x1", "0,50 - 0,60", 1575, 360, 66, ""])

        ws2 = wb.create_sheet("19-10-2026")
        ws2.append(["CÔNG TY TNHH THẮNG LỢI - BÁO CÁO NGÀY BM.KTCN.04.02"])
        ws2.append(headers)
        ws2.append([1, "ALKTOP 1342M", "Win-Win", "SCW410", "7x4", "0,52 - 0,60", 1608, 87, 25, ""])
    else:
        headers = [
            "TT",
            "Tên Sản Phẩm",
            "Khách Hàng",
            "Mác Thép",
            "Số lượng Đánh giá",
            "SL Đạt",
            "SL Xử lý",
            "Tình trạng lỗi",
            "SL Hỏng",
            "Tình trạng hỏng",
            "Ghi chú",
        ]
        ws1.append(["CÔNG TY TNHH THẮNG LỢI - BÁO CÁO NGÀY BM.KTCN.04.03"])
        ws1.append(headers)
        ws1.append([1, "ALKTOP 1130 H", "W-W", "SCW480", 60, 42, 18, "Rỗ miệng gia công", 0, "", "Không cải thiện"])
        ws1.append([2, "Ishizue 457 - 1150", "Win-Win", "SCW480", 25, 25, 0, "", 0, "", "Đạt 100%"])

        ws2 = wb.create_sheet("20-10-2026")
        ws2.append(["CÔNG TY TNHH THẮNG LỢI - BÁO CÁO NGÀY BM.KTCN.04.03"])
        ws2.append(headers)
        ws2.append([1, "ALKTOP 1342M", "Win-Win", "SCW410", 20, 14, 5, "Đùn thép, bavia, lệch khuôn", 1, "Rỗ xuyên cánh", "Đề nghị NCCN"])

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def preview_monthly_excel_import(
    db: Session, *, workshop: WorkshopUnit, file_bytes: bytes
) -> dict[str, Any]:
    if not file_bytes:
        raise ValueError("Tệp Excel trống.")
    try:
        wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    except Exception as exc:
        raise ValueError("Không đọc được tệp Excel (.xlsx) — tệp bị hỏng hoặc sai định dạng.") from exc
    prod_lookup = _build_product_lookup(db)
    def_lookup = _build_defect_lookup(db)

    form_code = workshop.default_form_code or "BM.KTCN.04.03"
    preview_rows: list[dict[str, Any]] = []
    unmatched_products: set[str] = set()
    unmatched_defects: set[str] = set()

    for sheet_name in wb.sheetnames:
        sheet_date = _parse_sheet_date(sheet_name)
        if sheet_date is None:
            continue
        ws = wb[sheet_name]
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            continue

        # Tìm dòng tiêu đề có chữ "Tên Sản Phẩm" hoặc "Sản phẩm"
        header_idx = 0
        for r_i, row in enumerate(rows[:10]):
            joined = " ".join(str(c or "") for c in row).lower()
            if "sản phẩm" in joined or "san pham" in strip_vietnamese_accents(joined).lower():
                header_idx = r_i
                break

        last_product_name = ""
        last_eval_qty = 0
        for raw_row in rows[header_idx + 1 :]:
            if not raw_row or all(c is None or str(c).strip() == "" for c in raw_row):
                continue
            prod_cell = str(raw_row[1] or "").strip() if len(raw_row) > 1 else ""
            if prod_cell:
                last_product_name = prod_cell
            if not last_product_name:
                continue

            matched_prod = prod_lookup.get(_norm_key(last_product_name))
            if not matched_prod:
                unmatched_products.add(last_product_name)

            if form_code == "BM.KTCN.04.02":
                cast_txt = str(raw_row[4] or "1x1").strip() if len(raw_row) > 4 else "1x1"
                vac_txt = str(raw_row[5] or "").strip() if len(raw_row) > 5 else ""
                temp_val = float(raw_row[6]) if len(raw_row) > 6 and raw_row[6] not in (None, "") else None
                wt_val = float(raw_row[7]) if len(raw_row) > 7 and raw_row[7] not in (None, "") else None
                tm_val = float(raw_row[8]) if len(raw_row) > 8 and raw_row[8] not in (None, "") else None
                anom = str(raw_row[9] or "").strip() if len(raw_row) > 9 else ""
                preview_rows.append(
                    {
                        "sheet_name": sheet_name,
                        "report_date": sheet_date.isoformat(),
                        "form_code": "BM.KTCN.04.02",
                        "raw_product_name": last_product_name,
                        "matched_product_id": matched_prod.id if matched_prod else None,
                        "matched_product_code": matched_prod.code if matched_prod else None,
                        "cast_qty_text": cast_txt,
                        "vacuum_text": vac_txt,
                        "pour_temp_c": temp_val,
                        "pour_weight_kg": wt_val,
                        "pour_time_s": tm_val,
                        "anomaly_note": anom,
                    }
                )
            else:
                # Hỗ trợ cả bảng rút gọn 11 cột và bảng đầy đủ 14 cột Excel BM.KTCN.04.03
                is_14_col = len(raw_row) >= 13
                ev_raw = raw_row[4] if len(raw_row) > 4 else None
                if ev_raw not in (None, ""):
                    try:
                        last_eval_qty = int(float(ev_raw))
                    except ValueError:
                        pass
                if last_eval_qty <= 0:
                    continue

                if is_14_col:
                    rw_qty = int(float(raw_row[7] or 0))
                    rw_name = str(raw_row[9] or "").strip()
                    sc_qty = int(float(raw_row[10] or 0))
                    sc_name = str(raw_row[12] or "").strip()
                    note_txt = str(raw_row[13] or "").strip() if len(raw_row) > 13 else ""
                else:
                    rw_qty = int(float(raw_row[6] or 0)) if len(raw_row) > 6 and raw_row[6] not in (None, "") else 0
                    rw_name = str(raw_row[7] or "").strip() if len(raw_row) > 7 else ""
                    sc_qty = int(float(raw_row[8] or 0)) if len(raw_row) > 8 and raw_row[8] not in (None, "") else 0
                    sc_name = str(raw_row[9] or "").strip() if len(raw_row) > 9 else ""
                    note_txt = str(raw_row[10] or "").strip() if len(raw_row) > 10 else ""

                matched_rw = def_lookup.get(_norm_key(rw_name)) if rw_name else None
                matched_sc = def_lookup.get(_norm_key(sc_name)) if sc_name else None
                if rw_name and not matched_rw:
                    unmatched_defects.add(rw_name)
                if sc_name and not matched_sc:
                    unmatched_defects.add(sc_name)

                preview_rows.append(
                    {
                        "sheet_name": sheet_name,
                        "report_date": sheet_date.isoformat(),
                        "form_code": "BM.KTCN.04.03",
                        "raw_product_name": last_product_name,
                        "matched_product_id": matched_prod.id if matched_prod else None,
                        "matched_product_code": matched_prod.code if matched_prod else None,
                        "evaluated_qty": last_eval_qty,
                        "rework_qty": rw_qty,
                        "raw_rework_defect": rw_name,
                        "matched_rework_defect_id": matched_rw.id if matched_rw else None,
                        "scrap_qty": sc_qty,
                        "raw_scrap_defect": sc_name,
                        "matched_scrap_defect_id": matched_sc.id if matched_sc else None,
                        "note": note_txt,
                    }
                )

    return {
        "workshop_id": workshop.id,
        "workshop_name": workshop.name,
        "form_code": form_code,
        "total_rows": len(preview_rows),
        "unmatched_product_names": sorted(unmatched_products),
        "unmatched_defect_names": sorted(unmatched_defects),
        "preview_rows": preview_rows,
    }


def commit_monthly_excel_import(
    db: Session,
    *,
    workshop: WorkshopUnit,
    preview_rows: list[dict[str, Any]],
    alias_bindings: list[tuple[str, int]],
    defect_bindings: list[tuple[str, int]],
    actor_email: str,
) -> dict[str, Any]:
    # 1. Lưu vĩnh viễn bảng ghép Alias mới để các tháng sau tự nhận diện 100%
    for legacy_name, prod_id in alias_bindings:
        clean_name = legacy_name.strip()
        if not clean_name:
            continue
        exists = db.scalar(
            select(ProductAlias).where(ProductAlias.alias_name == clean_name)
        )
        if not exists:
            db.add(
                ProductAlias(
                    product_id=prod_id,
                    alias_name=clean_name,
                    source_hint="Nạp Excel lịch sử",
                    created_by=actor_email,
                )
            )

    for legacy_def, def_id in defect_bindings:
        dt = db.get(DefectType, def_id)
        if dt and legacy_def.strip():
            existing_names = list(dt.legacy_names or [])
            if legacy_def.strip() not in existing_names:
                dt.legacy_names = [*existing_names, legacy_def.strip()]
    db.flush()

    prod_lookup = _build_product_lookup(db)
    def_lookup = _build_defect_lookup(db)

    # 2. Gom theo report_date để tạo DailyReport lịch sử
    rows_by_date: dict[date, list[dict[str, Any]]] = {}
    for r in preview_rows:
        d = date.fromisoformat(str(r["report_date"]))
        rows_by_date.setdefault(d, []).append(r)

    imported_reports = 0
    imported_lines = 0
    touched_product_ids: set[int] = set()

    shift_code = "CA_DEM_DUC1" if workshop.code == "PX_DUC_1" else "CA_NGAY"
    shift_label = (
        "Ca đêm 21:00–06:00 (Excel lịch sử)"
        if workshop.code == "PX_DUC_1"
        else "Ca ngày 07:00–17:00 (Excel lịch sử)"
    )

    for rep_date, day_rows in sorted(rows_by_date.items()):
        existing_rep = db.scalar(
            select(DailyReport).where(
                DailyReport.workshop_unit_id == workshop.id,
                DailyReport.report_date == rep_date,
                DailyReport.shift_code == shift_code,
            )
        )
        if existing_rep is not None:
            continue

        form_code = workshop.default_form_code or "BM.KTCN.04.03"
        rep = DailyReport(
            workshop_unit_id=workshop.id,
            form_code=form_code,
            report_date=rep_date,
            shift_code=shift_code,
            shift_label=shift_label,
            reporter_name="Nạp từ Excel lịch sử",
            status="SUBMITTED",
            submitted_at=datetime(rep_date.year, rep_date.month, rep_date.day, 10, 0, tzinfo=UTC),
            album_share_token=secrets.token_urlsafe(18),
            notes="Đồng bộ từ file Excel báo cáo tháng cũ",
            created_by=actor_email,
        )
        db.add(rep)
        db.flush()
        imported_reports += 1

        if form_code == "BM.KTCN.04.02":
            for idx, r in enumerate(day_rows, start=1):
                pid = r.get("matched_product_id")
                prod = db.get(Product, int(pid)) if pid else prod_lookup.get(_norm_key(r.get("raw_product_name")))
                if prod is None:
                    continue
                touched_product_ids.add(prod.id)
                cast_txt = str(r.get("cast_qty_text") or "1x1")
                total_pcs = parse_cast_qty_expr(cast_txt)
                vmin, vmax = parse_positive_vacuum_range(r.get("vacuum_text"))
                temp_c = float(r["pour_temp_c"]) if r.get("pour_temp_c") is not None else None
                wt = float(r["pour_weight_kg"]) if r.get("pour_weight_kg") is not None else None
                tm = float(r["pour_time_s"]) if r.get("pour_time_s") is not None else None
                spd = compute_pour_speed_kgs(wt, tm)
                flags = evaluate_bm0402_spec_violations(
                    prod,
                    vacuum_actual_min=vmin,
                    vacuum_actual_max=vmax,
                    pour_temp_actual_c=temp_c,
                    pour_speed_actual_kgs=spd,
                )
                db.add(
                    ReportLine(
                        daily_report_id=rep.id,
                        line_no=idx,
                        product_id=prod.id,
                        cast_qty_text=cast_txt,
                        cast_total_pcs=total_pcs,
                        vacuum_actual_min_kgcm2=vmin,
                        vacuum_actual_max_kgcm2=vmax,
                        pour_temp_actual_c=temp_c,
                        pour_weight_kg=wt,
                        pour_time_s=tm,
                        pour_speed_actual_kgs=spd,
                        anomaly_note=r.get("anomaly_note") or None,
                        has_spec_violation=any(flags.values()),
                        violation_flags_json=flags,
                        created_by=actor_email,
                    )
                )
                imported_lines += 1
        else:
            # Gom nhiều dòng lỗi con của cùng 1 SP trong ngày
            grouped_by_prod: dict[int, list[dict[str, Any]]] = {}
            for r in day_rows:
                pid = r.get("matched_product_id")
                prod = db.get(Product, int(pid)) if pid else prod_lookup.get(_norm_key(r.get("raw_product_name")))
                if prod is None:
                    continue
                touched_product_ids.add(prod.id)
                grouped_by_prod.setdefault(prod.id, []).append(r)

            for idx, (pid, p_rows) in enumerate(grouped_by_prod.items(), start=1):
                eval_qty = int(p_rows[0].get("evaluated_qty") or 1)
                row_inputs: list[DefectRowInput] = []
                for pr in p_rows:
                    rw_qty = int(pr.get("rework_qty") or 0)
                    sc_qty = int(pr.get("scrap_qty") or 0)
                    if rw_qty == 0 and sc_qty == 0:
                        continue
                    rw_id = pr.get("matched_rework_defect_id")
                    if not rw_id and pr.get("raw_rework_defect"):
                        d_match = def_lookup.get(_norm_key(pr.get("raw_rework_defect")))
                        rw_id = d_match.id if d_match else None
                    sc_id = pr.get("matched_scrap_defect_id")
                    if not sc_id and pr.get("raw_scrap_defect"):
                        d_match = def_lookup.get(_norm_key(pr.get("raw_scrap_defect")))
                        sc_id = d_match.id if d_match else None
                    handling = (
                        "REQUEST_NCCN"
                        if "đề nghị" in (pr.get("note") or "").lower()
                        else "SELF"
                    )
                    row_inputs.append(
                        DefectRowInput(
                            rework_defect_type_id=rw_id,
                            scrap_defect_type_id=sc_id,
                            rework_qty=rw_qty,
                            scrap_qty=sc_qty,
                            handling_mode=handling,
                            note=pr.get("note") or None,
                        )
                    )
                is_pass = len(row_inputs) == 0
                norm_pass, comp_rows = compute_bm0403_line_rows(
                    evaluated_qty=eval_qty,
                    is_100_pass=is_pass,
                    rows=row_inputs,
                )
                line_obj = ReportLine(
                    daily_report_id=rep.id,
                    line_no=idx,
                    product_id=pid,
                    evaluated_qty=eval_qty,
                    is_100_pass=norm_pass,
                    created_by=actor_email,
                )
                db.add(line_obj)
                db.flush()
                for c in comp_rows:
                    db.add(
                        ReportDefectRow(
                            report_line_id=line_obj.id,
                            row_order=c.row_order,
                            rework_defect_type_id=c.rework_defect_type_id,
                            scrap_defect_type_id=c.scrap_defect_type_id,
                            pass_qty=c.pass_qty,
                            rework_qty=c.rework_qty,
                            scrap_qty=c.scrap_qty,
                            handling_mode=c.handling_mode,
                            note=c.note,
                            created_by=actor_email,
                        )
                    )
                imported_lines += 1

    db.flush()

    # 3. Sinh bản tóm tắt lịch sử (HISTORICAL_SUMMARY) nạp vào pgvector cho từng SP vừa nhập
    summaries_created = 0
    for pid in touched_product_ids:
        prod = db.get(Product, pid)
        if not prod:
            continue
        summary_text = (
            f"Tóm tắt lịch sử báo cáo Excel xưởng {workshop.name} cho sản phẩm "
            f"{prod.name} ({prod.code}, mác thép {prod.steel_grade}): "
            f"đã đồng bộ dữ liệu {len(rows_by_date)} ngày sản xuất phục vụ đối chiếu độ trễ 5 ngày và xu hướng lỗi."
        )
        emb, emb_model = compute_text_embedding_with_model(
            db, summary_text, actor_email=actor_email
        )
        existing_kb = db.scalar(
            select(KnowledgeEntry).where(
                KnowledgeEntry.source_type == "HISTORICAL_SUMMARY",
                KnowledgeEntry.product_id == pid,
                KnowledgeEntry.doc_code == f"HIST-{workshop.code}-{prod.code}",
            )
        )
        if existing_kb:
            existing_kb.raw_text = summary_text
            existing_kb.embedding = emb
            existing_kb.embedding_model = emb_model
        else:
            db.add(
                KnowledgeEntry(
                    source_type="HISTORICAL_SUMMARY",
                    product_id=pid,
                    product_group_code=prod.code.split(".")[0],
                    title=f"Lịch sử Excel {workshop.name} — {prod.name} ({prod.code})",
                    doc_code=f"HIST-{workshop.code}-{prod.code}",
                    raw_text=summary_text,
                    sync_status="READY",
                    embedding_model=emb_model,
                    embedding=emb,
                    created_by=actor_email,
                )
            )
            summaries_created += 1

    return {
        "imported_reports": imported_reports,
        "imported_lines": imported_lines,
        "knowledge_summaries_created": summaries_created,
    }
