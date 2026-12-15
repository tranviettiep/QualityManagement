from __future__ import annotations

from datetime import date
import io
import re
from typing import Any

import openpyxl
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
    sheet_names = list(wb.sheetnames)
    if not sheet_names:
        raise ValueError("File Excel không có sheet nào.")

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
