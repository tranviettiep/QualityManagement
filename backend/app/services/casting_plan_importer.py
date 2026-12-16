from __future__ import annotations

from datetime import date
import io
import re
from typing import Any

import openpyxl
from openpyxl.styles import Alignment, Font
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    CastingPlan,
    CastingPlanItem,
    ProductAlias,
    WorkshopUnit,
)
from app.schemas import CastingPlanCommitIn
from app.services.code_generator import strip_vietnamese_accents
from app.services.excel_importer import _build_product_lookup, _norm_key
from app.services.import_templates import (
    GUIDE_SHEET_NAME,
    OPTIONAL,
    REQUIRED,
    ColumnGuide,
    DataSheetSpec,
    add_guide_sheet,
    set_column_widths,
    style_header_row,
    workbook_to_bytes,
)

# Bố cục chuẩn biểu mẫu BM.KHVT.01.11 (khớp bộ đọc _detect_header_row_and_cols bên dưới)
CASTING_PLAN_SHEET_TITLE = "Ke Hoach Duc"
CASTING_PLAN_HEADER_ROW = 4
CASTING_PLAN_HEADERS = [
    "TT",
    "Tên sản phẩm",
    "Khách hàng",
    "Mác thép",
    "Kg/cái",
    "Kg/chùm",
    "SL cần",
    "Kế hoạch",
    "Khối lượng",
    "Số lượng",
    "Mẻ nấu",
    "Ghi chú",
]
CASTING_PLAN_WIDTHS = [6, 32, 14, 14, 10, 10, 10, 12, 12, 10, 16, 28]
_TEMPLATE_LAST_ROW = 300

_PLAN_EXPR_RE = re.compile(r"^\s*(\d+)\s*([hH])?\s*[xX\*×]\s*(\d+)\s*$")
_VN_DATE_RE = re.compile(
    r"ng[aà]y\D*(\d{1,2})\D*th[aá]ng\D*(\d{1,2})\D*n[aă]m\D*(\d{4})",
    re.IGNORECASE,
)


def _to_float_or_none(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip().replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _to_int_or_none(val: Any) -> int | None:
    f = _to_float_or_none(val)
    if f is None:
        return None
    return int(round(f))


def _build_merged_cell_map(ws: openpyxl.worksheet.worksheet.Worksheet) -> dict[tuple[int, int], Any]:
    merged_values: dict[tuple[int, int], Any] = {}
    for rng in ws.merged_cells.ranges:
        master_val = ws.cell(rng.min_row, rng.min_col).value
        for r in range(rng.min_row, rng.max_row + 1):
            for c in range(rng.min_col, rng.max_col + 1):
                merged_values[(r, c)] = master_val
    return merged_values


def _cell_val(
    ws: openpyxl.worksheet.worksheet.Worksheet,
    merged_map: dict[tuple[int, int], Any],
    row: int,
    col: int,
) -> Any:
    if (row, col) in merged_map:
        return merged_map[(row, col)]
    return ws.cell(row, col).value


def parse_plan_expression(expr: str | None) -> tuple[str, int, int, int]:
    """
    Phân loại cột Kế Hoạch (BM.KHVT.01.11):
    - Có chữ 'h' (VD '3hx1', '2hx2') -> ('ALFASET', 3, 1, 3)
    - Không có chữ 'h' (VD '24x4', '8x1') -> ('LFC', 24, 4, 96)
    """
    raw = (expr or "").strip()
    if not raw:
        return "LFC", 1, 1, 1
    m = _PLAN_EXPR_RE.match(raw)
    if m:
        clusters = max(1, int(m.group(1)))
        is_alfaset = bool(m.group(2))
        pcs = max(1, int(m.group(3)))
        return ("ALFASET" if is_alfaset else "LFC"), clusters, pcs, clusters * pcs
    if raw.isdigit():
        val = max(1, int(raw))
        return "LFC", val, 1, val
    has_h = "h" in raw.lower()
    return ("ALFASET" if has_h else "LFC"), 1, 1, 1


def split_product_name_and_serial(raw_text: str) -> tuple[str, str | None]:
    lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
    if not lines:
        return "", None
    clean_name = lines[0]
    serial_text = " | ".join(lines[1:]) if len(lines) > 1 else None
    return clean_name, serial_text


def _is_test_sample_name(clean_name: str) -> bool:
    ascii_s = strip_vietnamese_accents(clean_name).lower().strip()
    return ascii_s.startswith("mau thu") or "mau thu:" in ascii_s


def _detect_header_row_and_cols(
    ws: openpyxl.worksheet.worksheet.Worksheet,
    merged_map: dict[tuple[int, int], Any],
) -> tuple[int, dict[str, int]]:
    for r in range(1, min(ws.max_row + 1, 15)):
        col_map: dict[str, int] = {}
        for c in range(1, min(ws.max_column + 1, 20)):
            val = _cell_val(ws, merged_map, r, c)
            if val is None:
                continue
            nk = _norm_key(str(val))
            if nk in ("tt", "stt"):
                col_map["tt"] = c
            elif "ten san pham" in nk or nk == "san pham":
                col_map["product"] = c
            elif "khach hang" in nk:
                col_map["customer"] = c
            elif "mac thep" in nk:
                col_map["steel_grade"] = c
            elif "kg cai" in nk:
                col_map["kg_piece"] = c
            elif "kg chum" in nk:
                col_map["kg_cluster"] = c
            elif "sl can" in nk:
                col_map["required_qty"] = c
            elif "ke hoach" in nk:
                col_map["plan_expr"] = c
            elif "khoi luong" in nk:
                col_map["heat_weight"] = c
            elif "so luong" in nk:
                col_map["actual_qty"] = c
            elif "me nau" in nk:
                col_map["heat_batch"] = c
            elif "ghi chu" in nk:
                col_map["note"] = c
        if "product" in col_map and "plan_expr" in col_map:
            return r, col_map

    # Fallback đúng vị trí 12 cột chuẩn BM.KHVT.01.11
    return 4, {
        "tt": 1,
        "product": 2,
        "customer": 3,
        "steel_grade": 4,
        "kg_piece": 5,
        "kg_cluster": 6,
        "required_qty": 7,
        "plan_expr": 8,
        "heat_weight": 9,
        "actual_qty": 10,
        "heat_batch": 11,
        "note": 12,
    }


def _extract_meta_from_top_rows(
    ws: openpyxl.worksheet.worksheet.Worksheet,
    merged_map: dict[tuple[int, int], Any],
) -> tuple[str | None, date | None]:
    detected_ws: str | None = None
    detected_date: date | None = None
    for r in range(1, min(ws.max_row + 1, 5)):
        for c in range(1, min(ws.max_column + 1, 15)):
            val = _cell_val(ws, merged_map, r, c)
            if not val:
                continue
            txt = str(val)
            if detected_date is None:
                m_d = _VN_DATE_RE.search(txt)
                if m_d:
                    try:
                        detected_date = date(
                            int(m_d.group(3)), int(m_d.group(2)), int(m_d.group(1))
                        )
                    except ValueError:
                        pass
            if detected_ws is None:
                m_ws = re.search(
                    r"(?:Đơn vị thực hiện|Đơn vị)\s*:\s*([^\n]+?)(?:\s{2,}|Ngày|$)",
                    txt,
                    re.IGNORECASE,
                )
                if m_ws:
                    detected_ws = m_ws.group(1).strip()
    return detected_ws, detected_date


def preview_casting_plan_excel(
    db: Session,
    *,
    file_bytes: bytes,
    sheet_name: str | None = None,
) -> dict[str, Any]:
    if not file_bytes:
        raise ValueError("Tệp Excel trống.")
    try:
        wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    except Exception as exc:
        raise ValueError("Không đọc được tệp Excel (.xlsx) — tệp bị hỏng hoặc sai định dạng.") from exc
    # Bỏ qua sheet "Hướng dẫn" của file mẫu để không lọt vào danh sách "Sheet ngày"
    sheet_names = [n for n in wb.sheetnames if n != GUIDE_SHEET_NAME]
    if not sheet_names:
        raise ValueError("File Excel không có sheet kế hoạch nào.")

    chosen_sheet = (
        sheet_name if (sheet_name and sheet_name in sheet_names) else sheet_names[0]
    )
    ws = wb[chosen_sheet]
    merged_map = _build_merged_cell_map(ws)
    detected_ws, detected_date = _extract_meta_from_top_rows(ws, merged_map)
    header_row, cols = _detect_header_row_and_cols(ws, merged_map)

    prod_lookup = _build_product_lookup(db)
    rows: list[dict[str, Any]] = []
    unmatched: set[str] = set()
    lfc_count = 0
    alfaset_count = 0

    for r in range(header_row + 1, ws.max_row + 1):
        tt_raw = _cell_val(ws, merged_map, r, cols.get("tt", 1))
        if tt_raw is not None:
            tt_norm = _norm_key(str(tt_raw))
            if tt_norm.startswith("tong khoi luong") or tt_norm.startswith("ke hoach"):
                break

        raw_prod_val = ws.cell(r, cols["product"]).value
        if raw_prod_val is None or not str(raw_prod_val).strip():
            continue

        raw_prod_str = str(raw_prod_val).strip()
        if _norm_key(raw_prod_str).startswith("tong khoi luong"):
            break

        clean_name, serial_range = split_product_name_and_serial(raw_prod_str)
        if not clean_name:
            continue
        is_test = _is_test_sample_name(clean_name)

        plan_expr_val = _cell_val(ws, merged_map, r, cols["plan_expr"])
        plan_expr_str = str(plan_expr_val).strip() if plan_expr_val is not None else None
        process_type, planned_clusters, pcs_per_cluster, planned_total_pcs = (
            parse_plan_expression(plan_expr_str)
        )
        if process_type == "ALFASET":
            alfaset_count += 1
        else:
            lfc_count += 1

        matched_prod = prod_lookup.get(_norm_key(clean_name))
        if matched_prod is None and not is_test:
            unmatched.add(clean_name)

        cust_raw = _cell_val(ws, merged_map, r, cols.get("customer", 3))
        steel_raw = _cell_val(ws, merged_map, r, cols.get("steel_grade", 4))
        kg_piece = _to_float_or_none(ws.cell(r, cols.get("kg_piece", 5)).value)
        kg_cluster = _to_float_or_none(ws.cell(r, cols.get("kg_cluster", 6)).value)
        req_qty = _to_int_or_none(ws.cell(r, cols.get("required_qty", 7)).value)
        heat_wt = _to_float_or_none(_cell_val(ws, merged_map, r, cols.get("heat_weight", 9)))
        act_qty_raw = ws.cell(r, cols.get("actual_qty", 10)).value
        heat_batch_val = _cell_val(ws, merged_map, r, cols.get("heat_batch", 11))
        note_val = ws.cell(r, cols.get("note", 12)).value

        line_no = _to_int_or_none(tt_raw) or (len(rows) + 1)
        rows.append(
            {
                "line_no": line_no,
                "raw_product_name": raw_prod_str,
                "product_name_clean": clean_name,
                "serial_range_text": serial_range,
                "product_id": matched_prod.id if matched_prod else None,
                "matched_product_code": matched_prod.code if matched_prod else None,
                "matched_product_name": matched_prod.name if matched_prod else None,
                "is_test_sample": is_test,
                "customer_name_raw": str(cust_raw).strip() if cust_raw is not None else None,
                "steel_grade_raw": str(steel_raw).strip() if steel_raw is not None else None,
                "weight_per_piece_kg": kg_piece,
                "weight_per_cluster_kg": kg_cluster,
                "required_qty": req_qty,
                "plan_expr": plan_expr_str,
                "process_type": process_type,
                "planned_clusters": planned_clusters,
                "pcs_per_cluster": pcs_per_cluster,
                "planned_total_pcs": planned_total_pcs,
                "heat_group_weight_kg": heat_wt,
                "heat_batch_no": (
                    str(heat_batch_val).strip() if heat_batch_val is not None else None
                ),
                "actual_qty_raw": (
                    str(act_qty_raw).strip() if act_qty_raw is not None else None
                ),
                "note": str(note_val).strip() if note_val is not None else None,
            }
        )

    return {
        "sheet_name": chosen_sheet,
        "sheet_names": sheet_names,
        "detected_workshop": detected_ws,
        "detected_date": detected_date,
        "total_rows": len(rows),
        "lfc_rows": lfc_count,
        "alfaset_rows": alfaset_count,
        "unmatched_product_names": sorted(unmatched),
        "rows": rows,
    }


def commit_casting_plan(
    db: Session,
    *,
    workshop: WorkshopUnit,
    payload: CastingPlanCommitIn,
    actor_email: str,
) -> CastingPlan:
    prod_lookup = _build_product_lookup(db)
    alias_map: dict[str, int] = {}

    for binding in payload.alias_bindings:
        clean_name = binding.clean_product_name.strip()
        if not clean_name:
            continue
        nk = _norm_key(clean_name)
        alias_map[nk] = binding.product_id
        existing_alias = db.scalar(
            select(ProductAlias).where(ProductAlias.alias_name == clean_name)
        )
        if existing_alias is None:
            db.add(
                ProductAlias(
                    product_id=binding.product_id,
                    alias_name=clean_name,
                    source_hint="BM.KHVT.01.11",
                    created_by=actor_email,
                )
            )
    db.flush()

    plan = CastingPlan(
        workshop_unit_id=workshop.id,
        plan_date=payload.plan_date,
        shift_code=payload.shift_code.strip() or "DUC1_CA_DEM",
        source_filename=payload.source_filename,
        sheet_name=payload.sheet_name,
        status="ACTIVE",
        notes=payload.notes,
        created_by=actor_email,
    )
    db.add(plan)
    db.flush()

    for idx, r in enumerate(payload.rows, start=1):
        resolved_pid = r.product_id
        if resolved_pid is None:
            nk = _norm_key(r.product_name_clean)
            if nk in alias_map:
                resolved_pid = alias_map[nk]
            elif nk in prod_lookup:
                resolved_pid = prod_lookup[nk].id

        proc = r.process_type.upper().strip()
        if proc not in ("LFC", "ALFASET"):
            proc, clusters, pcs, total_pcs = parse_plan_expression(r.plan_expr)
        else:
            clusters = max(1, int(r.planned_clusters))
            pcs = max(1, int(r.pcs_per_cluster))
            total_pcs = max(1, int(r.planned_total_pcs or clusters * pcs))

        db.add(
            CastingPlanItem(
                casting_plan_id=plan.id,
                line_no=r.line_no or idx,
                raw_product_name=r.raw_product_name,
                product_name_clean=r.product_name_clean,
                serial_range_text=r.serial_range_text,
                product_id=resolved_pid,
                is_test_sample=bool(r.is_test_sample),
                customer_name_raw=r.customer_name_raw,
                steel_grade_raw=r.steel_grade_raw,
                weight_per_piece_kg=r.weight_per_piece_kg,
                weight_per_cluster_kg=r.weight_per_cluster_kg,
                required_qty=r.required_qty,
                plan_expr=r.plan_expr,
                process_type=proc,
                planned_clusters=clusters,
                pcs_per_cluster=pcs,
                planned_total_pcs=total_pcs,
                heat_group_weight_kg=r.heat_group_weight_kg,
                heat_batch_no=r.heat_batch_no,
                actual_qty_raw=r.actual_qty_raw,
                note=r.note,
            )
        )

    db.flush()
    return plan


_CASTING_PLAN_COLUMNS = [
    ColumnGuide(OPTIONAL, "Số thứ tự dòng. Để trống = hệ thống tự đánh số.", "1"),
    ColumnGuide(
        REQUIRED,
        "Tên hoặc mã sản phẩm như trong danh mục (hoặc tên gọi khác đã lưu). Dòng để trống tên sẽ bị bỏ qua. "
        "Muốn ghi dải số S/N: xuống dòng TRONG Ô (Alt+Enter) rồi ghi S/N ở dòng thứ 2. "
        "Dòng bắt đầu bằng «Mẫu thử» là mẫu thử cơ tính, không cần khớp danh mục sản phẩm.",
        "ALKTOP 1130H",
    ),
    ColumnGuide(OPTIONAL, "Khách hàng. Được phép gộp ô cho nhiều dòng liền nhau.", "WW"),
    ColumnGuide(OPTIONAL, "Mác thép. Được phép gộp ô cho nhiều dòng liền nhau.", "SCW480"),
    ColumnGuide(OPTIONAL, "Khối lượng 1 cái (kg), nhập số.", "18.5"),
    ColumnGuide(OPTIONAL, "Khối lượng 1 chùm (kg), nhập số — dùng khi xếp thùng LFC.", "74"),
    ColumnGuide(OPTIONAL, "Số lượng sản phẩm cần đúc (cái), nhập số nguyên.", "96"),
    ColumnGuide(
        REQUIRED,
        "Cú pháp «số chùm x số cái/chùm». CÓ chữ h (VD 3hx1) = khuôn Alfaset; KHÔNG có chữ h (VD 24x4) = LFC. "
        "Dùng được x, X, * hoặc ×. Chỉ ghi 1 số (VD 12) = 12 chùm × 1 cái. Để trống = 1 chùm × 1 cái.",
        "24x4",
    ),
    ColumnGuide(
        OPTIONAL,
        "Khối lượng thép của mẻ / nhóm rót (kg). Được phép gộp ô cho các dòng chung mẻ.",
        "1776",
    ),
    ColumnGuide(OPTIONAL, "Số lượng thực tế (ghi sau khi đúc, khi lập kế hoạch có thể để trống).", "96"),
    ColumnGuide(OPTIONAL, "Số / mã mẻ nấu. Được phép gộp ô cho các dòng chung mẻ.", "Mẻ 261209-01"),
    ColumnGuide(OPTIONAL, "Ghi chú tự do.", "Đúc LFC chùm 4 cái"),
]


def build_casting_plan_template_bytes() -> bytes:
    """File mẫu Kế hoạch đúc BM.KHVT.01.11: đúng bố cục bộ đọc import, chưa có dòng dữ liệu."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = CASTING_PLAN_SHEET_TITLE

    ws.cell(row=1, column=1, value="CÔNG TY TNHH THẮNG LỢI - KẾ HOẠCH ĐÚC (BM.KHVT.01.11)").font = Font(
        bold=True, size=13
    )
    ws.cell(
        row=2,
        column=1,
        value="Đơn vị thực hiện: PX Đúc 1    Ngày …… tháng …… năm ……",
    ).font = Font(italic=True)

    for col_idx, header in enumerate(CASTING_PLAN_HEADERS, start=1):
        ws.cell(row=CASTING_PLAN_HEADER_ROW, column=col_idx, value=header)
    style_header_row(ws, len(CASTING_PLAN_HEADERS), row=CASTING_PLAN_HEADER_ROW)
    set_column_widths(ws, CASTING_PLAN_WIDTHS)
    ws.freeze_panes = ws.cell(row=CASTING_PLAN_HEADER_ROW + 1, column=1)

    plan_col = CASTING_PLAN_HEADERS.index("Kế hoạch") + 1
    heat_col = CASTING_PLAN_HEADERS.index("Mẻ nấu") + 1
    product_col = CASTING_PLAN_HEADERS.index("Tên sản phẩm") + 1
    for row in range(CASTING_PLAN_HEADER_ROW + 1, _TEMPLATE_LAST_ROW + 1):
        # Định dạng Text để Excel không tự đổi "24x4" / "3hx1" / mã mẻ nấu
        ws.cell(row=row, column=plan_col).number_format = "@"
        ws.cell(row=row, column=heat_col).number_format = "@"
        ws.cell(row=row, column=product_col).alignment = Alignment(wrap_text=True, vertical="top")

    add_guide_sheet(
        wb,
        title="Kế hoạch đúc BM.KHVT.01.11 (Vận hành Bãi rót LFC)",
        notes=[
            f"Điền kế hoạch vào sheet «{CASTING_PLAN_SHEET_TITLE}» từ DÒNG {CASTING_PLAN_HEADER_ROW + 1}. "
            f"Giữ nguyên dòng tiêu đề cột ở dòng {CASTING_PLAN_HEADER_ROW}.",
            "Sửa dòng 2 thành ngày thật, đúng dạng «Ngày 16 tháng 12 năm 2026» để hệ thống tự nhận ngày kế hoạch "
            "(nếu không, bạn chọn ngày trên màn hình xem trước).",
            "Có thể thêm nhiều sheet (mỗi sheet 1 ngày, cùng bố cục); khi nạp sẽ chọn sheet ở ô «Sheet ngày».",
            "Khi gặp dòng có chữ «Tổng khối lượng» ở cột TT hoặc Tên sản phẩm, hệ thống dừng đọc — các dòng "
            "tổng/ký tên phía dưới không bị nạp nhầm.",
            "Kế hoạch đúc có bước XEM TRƯỚC: hệ thống tách sẵn dòng LFC / Alfaset và báo các tên sản phẩm chưa khớp "
            "danh mục để bạn ghép trước khi bấm xác nhận nạp. Chỉ nhận file .xlsx / .xlsm.",
        ],
        sections=[
            DataSheetSpec(
                title=CASTING_PLAN_SHEET_TITLE,
                headers=CASTING_PLAN_HEADERS,
                widths=CASTING_PLAN_WIDTHS,
                columns=_CASTING_PLAN_COLUMNS,
            )
        ],
        examples=[
            (
                "Ví dụ cách ghi và cách hệ thống hiểu",
                ["Ô bạn ghi", "Cột", "Hệ thống hiểu là", "Ghi chú"],
                [
                    ["24x4", "Kế hoạch", "LFC — 24 chùm × 4 cái/chùm = 96 cái", "Không có chữ h → LFC"],
                    ["8x1", "Kế hoạch", "LFC — 8 chùm × 1 cái = 8 cái", ""],
                    ["3hx1", "Kế hoạch", "Alfaset — 3 khuôn × 1 cái = 3 cái", "Có chữ h → Alfaset"],
                    ["12", "Kế hoạch", "LFC — 12 chùm × 1 cái = 12 cái", "Chỉ ghi 1 số"],
                    [
                        "ISHIZUE 457-1150\nS/N: 261201-261208",
                        "Tên sản phẩm",
                        "Sản phẩm ISHIZUE 457-1150, dải số S/N: 261201-261208",
                        "Xuống dòng trong ô bằng Alt+Enter",
                    ],
                    [
                        "Mẫu thử: SCW480 kéo uốn",
                        "Tên sản phẩm",
                        "Dòng mẫu thử cơ tính, không cần khớp danh mục sản phẩm",
                        "Bắt đầu bằng «Mẫu thử»",
                    ],
                ],
            )
        ],
    )
    return workbook_to_bytes(wb)
