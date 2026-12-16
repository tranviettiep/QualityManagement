"""Dựng file Excel MẪU (template) cho các chức năng Import của VICO QMS.

Nguyên tắc chung cho mọi file mẫu:
- Sheet dữ liệu đứng đầu workbook và CHỈ có dòng tiêu đề (không để dòng ví dụ) vì các
  danh mục nạp thẳng, không qua bước xem trước — dòng ví dụ bị bỏ sót sẽ thành dữ liệu rác.
- Dòng tiêu đề dùng đúng danh sách cột của chức năng Export (một nguồn duy nhất, tránh lệch).
- Sheet "Hướng dẫn" giải thích từng cột (bắt buộc?, ý nghĩa, ví dụ) kèm các ví dụ minh họa.
- Sheet tra cứu (nếu có) liệt kê mã hợp lệ lấy từ dữ liệu thật trong hệ thống.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import io
from math import ceil
from typing import Any

from fastapi import Response
import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.worksheet import Worksheet

GUIDE_SHEET_NAME = "Hướng dẫn"
XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

REQUIRED = "Bắt buộc"
OPTIONAL = "Không bắt buộc"
CONDITIONAL = "Có điều kiện"

_MAX_DROPDOWN_ROW = 1000
_GUIDE_WIDTHS = [38, 17, 74, 36]
_GUIDE_TOTAL_CHARS = 150  # số ký tự tối đa/dòng khi gộp ô A:D (để ước lượng chiều cao dòng)

_HEADER_FILL = PatternFill(start_color="EEF2FF", end_color="EEF2FF", fill_type="solid")
_HEADER_FONT = Font(bold=True)
_GUIDE_HEAD_FILL = PatternFill(start_color="4F46E5", end_color="4F46E5", fill_type="solid")
_GUIDE_HEAD_FONT = Font(bold=True, color="FFFFFF")
_SECTION_FILL = PatternFill(start_color="E0E7FF", end_color="E0E7FF", fill_type="solid")
_WRAP_TOP = Alignment(wrap_text=True, vertical="top")


@dataclass(frozen=True)
class ColumnGuide:
    """Giải thích 1 cột trên sheet "Hướng dẫn" (đi song song với danh sách tiêu đề)."""

    required: str
    meaning: str
    example: str = ""


@dataclass(frozen=True)
class DataSheetSpec:
    title: str
    headers: list[str]
    widths: list[int]
    columns: list[ColumnGuide]
    # chỉ số cột (0-based) -> danh sách giá trị gợi ý (dropdown, chỉ cảnh báo chứ không chặn)
    dropdowns: dict[int, list[str]] = field(default_factory=dict)
    # chỉ số cột (0-based) cần định dạng Text sẵn để Excel không tự đổi kiểu (giờ, mã có số 0 đầu...)
    text_columns: tuple[int, ...] = ()
    note: str = ""


# (tiêu đề sheet, tiêu đề cột, các dòng, độ rộng cột)
ReferenceSheet = tuple[str, list[str], list[list[Any]], list[int]]
# (chú thích, tiêu đề cột, các dòng) — bảng ví dụ minh họa trên sheet "Hướng dẫn"
ExampleTable = tuple[str, list[str], list[list[Any]]]


def style_header_row(ws: Worksheet, n_cols: int, row: int = 1) -> None:
    for col_idx in range(1, n_cols + 1):
        cell = ws.cell(row=row, column=col_idx)
        cell.font = _HEADER_FONT
        cell.fill = _HEADER_FILL
        cell.alignment = Alignment(wrap_text=True, vertical="center")


def set_column_widths(ws: Worksheet, widths: list[int]) -> None:
    for idx, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = w


def _fill_table_sheet(
    ws: Worksheet, headers: list[str], rows: list[list[Any]], widths: list[int]
) -> None:
    ws.append(headers)
    style_header_row(ws, len(headers))
    for r in rows:
        ws.append(r)
    set_column_widths(ws, widths)
    ws.freeze_panes = "A2"


def _add_dropdowns(ws: Worksheet, dropdowns: dict[int, list[str]]) -> None:
    for col_idx, options in dropdowns.items():
        dv = DataValidation(
            type="list",
            formula1='"' + ",".join(options) + '"',
            allow_blank=True,
            errorStyle="warning",
            showErrorMessage=True,
            errorTitle="Giá trị chưa chuẩn",
            error="Nên chọn một trong: " + ", ".join(options),
        )
        letter = get_column_letter(col_idx + 1)
        dv.add(f"{letter}2:{letter}{_MAX_DROPDOWN_ROW}")
        ws.add_data_validation(dv)


def _format_text_columns(ws: Worksheet, text_columns: tuple[int, ...]) -> None:
    for col_idx in text_columns:
        for row in range(2, _MAX_DROPDOWN_ROW + 1):
            ws.cell(row=row, column=col_idx + 1).number_format = "@"


def _write_merged_text(
    ws: Worksheet, row: int, text: str, *, bold: bool = False, fill: PatternFill | None = None
) -> None:
    cell = ws.cell(row=row, column=1, value=text)
    cell.alignment = _WRAP_TOP
    if bold:
        cell.font = Font(bold=True)
    if fill is not None:
        for col_idx in range(1, len(_GUIDE_WIDTHS) + 1):
            ws.cell(row=row, column=col_idx).fill = fill
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=len(_GUIDE_WIDTHS))
    lines = sum(max(1, ceil(len(part) / _GUIDE_TOTAL_CHARS)) for part in text.split("\n"))
    ws.row_dimensions[row].height = 16 * lines + 2


def add_guide_sheet(
    wb: openpyxl.Workbook,
    *,
    title: str,
    notes: list[str],
    sections: list[DataSheetSpec],
    examples: list[ExampleTable] | None = None,
) -> Worksheet:
    ws = wb.create_sheet(GUIDE_SHEET_NAME)
    for idx, w in enumerate(_GUIDE_WIDTHS, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = w

    ws.cell(row=1, column=1, value=f"HƯỚNG DẪN NHẬP EXCEL — {title}").font = Font(
        bold=True, size=14
    )
    row = 3
    if notes:
        _write_merged_text(ws, row, "Lưu ý chung", bold=True, fill=_SECTION_FILL)
        row += 1
        for note in notes:
            _write_merged_text(ws, row, f"• {note}")
            row += 1
        row += 1

    for spec in sections:
        _write_merged_text(ws, row, f"Sheet «{spec.title}»", bold=True, fill=_SECTION_FILL)
        row += 1
        if spec.note:
            _write_merged_text(ws, row, spec.note)
            row += 1
        for col_idx, head in enumerate(["Tên cột", "Mức độ", "Ý nghĩa / quy tắc nhập", "Ví dụ"], 1):
            cell = ws.cell(row=row, column=col_idx, value=head)
            cell.font = _GUIDE_HEAD_FONT
            cell.fill = _GUIDE_HEAD_FILL
        row += 1
        for header, col in zip(spec.headers, spec.columns, strict=True):
            for col_idx, val in enumerate((header, col.required, col.meaning, col.example), 1):
                ws.cell(row=row, column=col_idx, value=val).alignment = _WRAP_TOP
            row += 1
        row += 1

    for caption, ex_headers, ex_rows in examples or []:
        _write_merged_text(ws, row, caption, bold=True, fill=_SECTION_FILL)
        row += 1
        for col_idx, head in enumerate(ex_headers, 1):
            cell = ws.cell(row=row, column=col_idx, value=head)
            cell.font = _GUIDE_HEAD_FONT
            cell.fill = _GUIDE_HEAD_FILL
            cell.alignment = _WRAP_TOP
        row += 1
        for ex_row in ex_rows:
            for col_idx, val in enumerate(ex_row, 1):
                ws.cell(row=row, column=col_idx, value=val).alignment = _WRAP_TOP
            row += 1
        row += 1
    return ws


def _validate_spec(spec: DataSheetSpec) -> None:
    if not (len(spec.headers) == len(spec.columns) == len(spec.widths)):
        raise ValueError(
            f"Mẫu '{spec.title}': số tiêu đề ({len(spec.headers)}), hướng dẫn cột "
            f"({len(spec.columns)}) và độ rộng ({len(spec.widths)}) phải bằng nhau."
        )


def workbook_to_bytes(wb: openpyxl.Workbook) -> bytes:
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_template_workbook(
    *,
    title: str,
    notes: list[str],
    sheets: list[DataSheetSpec],
    reference_sheets: list[ReferenceSheet] | None = None,
) -> bytes:
    """Sheet dữ liệu (chỉ tiêu đề) -> Hướng dẫn -> các sheet tra cứu."""
    if not sheets:
        raise ValueError("Cần ít nhất 1 sheet dữ liệu.")
    wb = openpyxl.Workbook()
    for idx, spec in enumerate(sheets):
        _validate_spec(spec)
        ws = wb.active if idx == 0 else wb.create_sheet()
        ws.title = spec.title
        _fill_table_sheet(ws, spec.headers, [], spec.widths)
        _add_dropdowns(ws, spec.dropdowns)
        _format_text_columns(ws, spec.text_columns)

    add_guide_sheet(wb, title=title, notes=notes, sections=sheets)

    for ref_title, ref_headers, ref_rows, ref_widths in reference_sheets or []:
        ref_ws = wb.create_sheet(ref_title)
        _fill_table_sheet(ref_ws, ref_headers, ref_rows, ref_widths)
    return workbook_to_bytes(wb)


def xlsx_response(content: bytes, filename: str) -> Response:
    return Response(
        content=content,
        media_type=XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
