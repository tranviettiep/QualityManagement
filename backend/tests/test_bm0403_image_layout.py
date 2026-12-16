"""Ảnh xuất BM.KTCN.04.03: chữ phải nằm gọn trong ô (không đè đường kẻ / ô bên cạnh)."""

from __future__ import annotations

from datetime import date
import io
from types import SimpleNamespace

from PIL import Image, ImageDraw

from app.services import bm0403_image_exporter as exporter


def _draw() -> ImageDraw.ImageDraw:
    return ImageDraw.Draw(Image.new("RGB", (4, 4)))


def _report(steel: str, product: str = "ALKTOP 1130M", customer: str = "Win-Win", defect_rows=None):
    line = SimpleNamespace(
        line_no=1,
        evaluated_qty=50,
        is_100_pass=defect_rows is None,
        note=None,
        product=SimpleNamespace(
            name=product, steel_grade=steel, customer=SimpleNamespace(name=customer)
        ),
        defect_rows=defect_rows
        if defect_rows is not None
        else [
            SimpleNamespace(
                pass_qty=50,
                rework_qty=0,
                scrap_qty=0,
                rework_defect_type=None,
                scrap_defect_type=None,
                note=None,
            )
        ],
    )
    return SimpleNamespace(
        form_code="BM.KTCN.04.03",
        report_date=date(2026, 12, 30),
        workshop_unit=SimpleNamespace(name="PX Hoàn thiện"),
        lines=[line],
    )


def test_wrap_px_never_exceeds_cell_width_even_for_long_tokens() -> None:
    draw = _draw()
    font = exporter._load_font(14)
    max_w = 90
    text = "SCW410 (C0.14÷0.16 Si0.55÷0.70) ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKL"
    lines = exporter._wrap_px(draw, text, font, max_w)
    assert len(lines) >= 3
    assert all(draw.textlength(ln, font=font) <= max_w for ln in lines), lines
    assert "".join(ln.replace(" ", "") for ln in lines) == text.replace(" ", "")


def test_header_titles_fit_their_columns_with_the_active_font() -> None:
    draw = _draw()
    font = exporter._load_font(14, bold=True)
    titles = {
        4: "Số lượng\nĐánh giá",
        5: "Số lượng",
        7: "Số lượng",
        9: "Tình trạng lỗi",
        10: "Số lượng",
        12: "Tình trạng hỏng",
    }
    widths = exporter._fit_header_widths([42, 185, 110, 140, 78, 62, 56, 62, 56, 220, 62, 56, 195, 185], titles, draw, font)
    for ci, title in titles.items():
        need = max(draw.textlength(part, font=font) for part in title.splitlines())
        assert widths[ci] >= need + 2 * exporter.CELL_PAD_X - 1, (ci, widths[ci], need)


def test_row_is_tall_enough_for_wrapped_steel_grade() -> None:
    steel = "SCW410 (C0.14÷0.16 Si0.55÷0.70)"
    layout = exporter.compute_bm0403_layout(_report(steel))
    pl = layout["prepared_lines"][0]
    assert len(pl["steel_lines"]) >= 2, "Mác thép dài phải xuống dòng"
    needed = len(pl["steel_lines"]) * exporter._line_height(layout["fonts"]["td"]) + 2 * exporter.CELL_PAD_Y
    assert pl["total_h"] >= needed, "Dòng phải đủ cao cho cả mác thép nhiều dòng (không đè viền)"
    assert sum(s["height"] for s in pl["sub_items"]) == pl["total_h"]


def test_render_png_for_long_text_produces_valid_wider_image() -> None:
    long_report = _report("SCW410 (C0.14÷0.16 Si0.55÷0.70)", product="ALKTOP 1130M BẢN CẢI TIẾN DÀI TÊN")
    png = exporter.render_bm0403_report_png(long_report)
    img = Image.open(io.BytesIO(png))
    assert img.format == "PNG" and img.width > 1000 and img.height > 200
