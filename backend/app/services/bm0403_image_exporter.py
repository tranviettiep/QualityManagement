from __future__ import annotations

import io
from pathlib import Path
import textwrap

from PIL import Image, ImageDraw, ImageFont

from app.models import DailyReport
from app.services.bm0403_service import calc_pct


def _load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            "C:/Windows/Fonts/timesbd.ttf",
            "C:/Windows/Fonts/arialbd.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        ]
        if bold
        else [
            "C:/Windows/Fonts/times.ttf",
            "C:/Windows/Fonts/arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for path in candidates:
        if Path(path).is_file():
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


def _compose_excel_note(
    row_note: str | None,
    line_note: str | None,
) -> str:
    """
    Giữ đúng cột 'Ghi chú' của mẫu 14 cột BM.KTCN.04.03 — chỉ hiển thị ghi chú thực tế
    (không tự chèn chữ xu hướng so với lần trước hay đề nghị NCCN).
    """
    if row_note and row_note.strip():
        return row_note.strip()
    if line_note and line_note.strip():
        return line_note.strip()
    return ""


def render_bm0403_report_png(report: DailyReport) -> bytes:
    """
    Xuất ảnh bảng báo cáo ngày chuẩn mẫu Excel BM.KTCN.04.03 của VICO (đúng 14 cột):
    1.TT | 2.Tên Sản Phẩm | 3.Khách Hàng | 4.Mác Thép | 5.Số lượng Đánh giá |
    Đạt: 6.Số lượng, 7.% | Xử lý: 8.Số lượng, 9.%, 10.Tình trạng lỗi |
    Hỏng: 11.Số lượng, 12.%, 13.Tình trạng hỏng | 14.Ghi chú
    """
    col_widths = [
        42,   # 1. TT
        185,  # 2. Tên Sản Phẩm
        110,  # 3. Khách Hàng
        105,  # 4. Mác Thép
        78,   # 5. SL Đánh giá
        62,   # 6. Đạt - SL
        56,   # 7. Đạt - %
        62,   # 8. Xử lý - SL
        56,   # 9. Xử lý - %
        220,  # 10. Tình trạng lỗi
        62,   # 11. Hỏng - SL
        56,   # 12. Hỏng - %
        195,  # 13. Tình trạng hỏng
        185,  # 14. Ghi chú
    ]
    margin = 16
    table_w = sum(col_widths)
    img_w = table_w + margin * 2

    font_company = _load_font(20, bold=True)
    font_title = _load_font(24, bold=True)
    font_logo = _load_font(38, bold=True)
    font_meta = _load_font(14, bold=False)
    font_sub_b = _load_font(16, bold=True)
    font_th = _load_font(14, bold=True)
    font_td = _load_font(14, bold=False)
    font_td_b = _load_font(14, bold=True)

    # Tiền xử lý chiều cao từng dòng dữ liệu
    prepared_lines = []
    for line in report.lines:
        sub_items = []
        rows = line.defect_rows if line.defect_rows else []
        for idx, r in enumerate(rows):
            rework_name = r.rework_defect_type.name if r.rework_defect_type else ""
            scrap_name = r.scrap_defect_type.name if r.scrap_defect_type else ""
            note_text = _compose_excel_note(
                r.note,
                line.note if idx == 0 else None,
            )

            rw_lines = textwrap.wrap(rework_name, width=26) or [""]
            sc_lines = textwrap.wrap(scrap_name, width=22) or [""]
            nt_lines = textwrap.wrap(note_text, width=22) or [""]
            max_lines = max(len(rw_lines), len(sc_lines), len(nt_lines), 1)
            row_h = max(36, 14 + max_lines * 18)

            sub_items.append(
                {
                    "eval_qty": str(line.evaluated_qty),
                    "pass_qty": str(r.pass_qty),
                    "pass_pct": f"{calc_pct(r.pass_qty, line.evaluated_qty)}%",
                    "rework_qty": str(r.rework_qty) if r.rework_qty > 0 else ("0" if line.is_100_pass else ""),
                    "rework_pct": f"{calc_pct(r.rework_qty, line.evaluated_qty)}%" if r.rework_qty > 0 else ("0%" if line.is_100_pass else ""),
                    "rework_lines": rw_lines,
                    "rework_highlight": r.rework_qty > 0,
                    "scrap_qty": str(r.scrap_qty) if r.scrap_qty > 0 else ("0" if line.is_100_pass else ""),
                    "scrap_pct": f"{calc_pct(r.scrap_qty, line.evaluated_qty)}%" if r.scrap_qty > 0 else ("0%" if line.is_100_pass else ""),
                    "scrap_lines": sc_lines,
                    "scrap_highlight": r.scrap_qty > 0,
                    "note_lines": nt_lines,
                    "height": row_h,
                }
            )
        prepared_lines.append(
            {
                "tt": str(line.line_no),
                "prod_name": line.product.name if line.product else "",
                "cust_name": (
                    line.product.customer.name
                    if (line.product and line.product.customer)
                    else ""
                ),
                "steel_grade": line.product.steel_grade if line.product else "",
                "sub_items": sub_items,
                "total_h": sum(x["height"] for x in sub_items) or 38,
            }
        )

    top_header_h = 92
    sub_header_h = 38
    table_header_h1 = 30
    table_header_h2 = 34
    body_h = sum(pl["total_h"] for pl in prepared_lines) or 44
    img_h = margin * 2 + top_header_h + sub_header_h + table_header_h1 + table_header_h2 + body_h

    img = Image.new("RGB", (img_w, img_h), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)

    BLACK = (15, 23, 42)
    GRAY_BORDER = (100, 116, 139)
    HEADER_BG = (248, 250, 252)
    RED_TEXT = (192, 0, 0)
    VICO_BLUE = (18, 43, 148)
    VICO_PINK = (214, 31, 105)

    x0 = margin
    y0 = margin
    x_end = x0 + table_w

    # --- 1. Khung Tiêu đề trên cùng (Logo ViCO | CÔNG TY TNHH THẮNG LỢI / BÁO CÁO NGÀY | Mã số BM.KTCN.04.03) ---
    logo_box_w = 227
    meta_box_w = 240
    draw.rectangle([x0, y0, x_end, y0 + top_header_h], outline=BLACK, width=1)
    draw.line([x0 + logo_box_w, y0, x0 + logo_box_w, y0 + top_header_h], fill=BLACK, width=1)
    draw.line([x_end - meta_box_w, y0, x_end - meta_box_w, y0 + top_header_h], fill=BLACK, width=1)
    draw.line(
        [x0 + logo_box_w, y0 + 42, x_end - meta_box_w, y0 + 42],
        fill=BLACK,
        width=1,
    )

    # Vẽ Logo Oval ViCO
    oval_box = [x0 + 22, y0 + 12, x0 + logo_box_w - 22, y0 + top_header_h - 12]
    draw.ellipse(oval_box, outline=VICO_BLUE, width=4)
    draw.text(
        (x0 + logo_box_w // 2, y0 + top_header_h // 2),
        "ViCO",
        font=font_logo,
        fill=VICO_PINK,
        anchor="mm",
    )

    center_x = (x0 + logo_box_w + x_end - meta_box_w) // 2
    draw.text(
        (center_x, y0 + 21),
        "CÔNG TY TNHH THẮNG LỢI",
        font=font_company,
        fill=BLACK,
        anchor="mm",
    )
    draw.text(
        (center_x, y0 + 67),
        "BÁO CÁO NGÀY",
        font=font_title,
        fill=BLACK,
        anchor="mm",
    )

    mx = x_end - meta_box_w + 10
    draw.text((mx, y0 + 12), f"Mã số: {report.form_code}", font=font_meta, fill=BLACK)
    draw.text((mx, y0 + 38), "Lần ban hành: 01", font=font_meta, fill=BLACK)
    draw.text((mx, y0 + 64), "Ngày hiệu lực: 28/03/2026", font=font_meta, fill=BLACK)

    # --- 2. Dòng Phân xưởng & Ngày báo cáo ---
    y_sub = y0 + top_header_h
    split_date_x = x0 + sum(col_widths[:10])
    draw.rectangle([x0, y_sub, x_end, y_sub + sub_header_h], outline=BLACK, width=1)
    draw.line([split_date_x, y_sub, split_date_x, y_sub + sub_header_h], fill=BLACK, width=1)

    ws_display = report.workshop_unit.name if report.workshop_unit else ""
    draw.text(
        (x0 + 14, y_sub + sub_header_h // 2),
        f"Phân xưởng: {ws_display}",
        font=font_sub_b,
        fill=BLACK,
        anchor="lm",
    )
    date_str = report.report_date.strftime("%d / %m / %Y")
    date_label = "Ngày báo cáo: "
    draw.text(
        (split_date_x + 12, y_sub + sub_header_h // 2),
        date_label,
        font=font_sub_b,
        fill=BLACK,
        anchor="lm",
    )
    label_w = int(draw.textlength(date_label, font=font_sub_b))
    draw.text(
        (split_date_x + 12 + label_w + 6, y_sub + sub_header_h // 2),
        date_str,
        font=font_sub_b,
        fill=RED_TEXT,
        anchor="lm",
    )

    # --- 3. Header Bảng 14 Cột chuẩn mẫu Excel ---
    yh1 = y_sub + sub_header_h
    yh2 = yh1 + table_header_h1
    yb_start = yh2 + table_header_h2

    draw.rectangle([x0, yh1, x_end, yb_start], fill=HEADER_BG, outline=BLACK, width=1)

    col_x = [x0]
    for w in col_widths:
        col_x.append(col_x[-1] + w)

    # Vẽ đường dọc các cột rowspan=2 & biên nhóm Đạt/Xử lý/Hỏng
    group_boundaries = {0, 1, 2, 3, 4, 5, 7, 10, 13, 14}
    for ci in range(15):
        top_y = yh1 if ci in group_boundaries else yh2
        draw.line([col_x[ci], top_y, col_x[ci], yb_start], fill=BLACK, width=1)

    # Đường ngang chia tầng 2 cho Đạt (5..7), Xử lý (7..10), Hỏng (10..13)
    draw.line([col_x[5], yh2, col_x[13], yh2], fill=BLACK, width=1)

    rowspan_titles = {
        0: "TT",
        1: "Tên Sản Phẩm",
        2: "Khách Hàng",
        3: "Mác Thép",
        4: "Số lượng\nĐánh giá",
        13: "Ghi chú",
    }
    for ci, title in rowspan_titles.items():
        cx = (col_x[ci] + col_x[ci + 1]) // 2
        cy = (yh1 + yb_start) // 2
        draw.multiline_text((cx, cy), title, font=font_th, fill=BLACK, anchor="mm", align="center")

    # Tiêu đề nhóm tầng 1
    draw.text(((col_x[5] + col_x[7]) // 2, (yh1 + yh2) // 2), "Đạt", font=font_th, fill=BLACK, anchor="mm")
    draw.text(((col_x[7] + col_x[10]) // 2, (yh1 + yh2) // 2), "Xử lý", font=font_th, fill=BLACK, anchor="mm")
    draw.text(((col_x[10] + col_x[13]) // 2, (yh1 + yh2) // 2), "Hỏng", font=font_th, fill=BLACK, anchor="mm")

    # Tiêu đề con tầng 2
    sub_col_titles = {
        5: "Số lượng",
        6: "%",
        7: "Số lượng",
        8: "%",
        9: "Tình trạng lỗi",
        10: "Số lượng",
        11: "%",
        12: "Tình trạng hỏng",
    }
    for ci, title in sub_col_titles.items():
        cx = (col_x[ci] + col_x[ci + 1]) // 2
        cy = (yh2 + yb_start) // 2
        draw.text((cx, cy), title, font=font_th, fill=BLACK, anchor="mm")

    # --- 4. Vẽ dữ liệu từng Sản phẩm & Dòng lỗi con ---
    curr_y = yb_start
    for pl in prepared_lines:
        line_top = curr_y
        line_bot = curr_y + pl["total_h"]

        # Cột gộp dọc: TT, Tên SP, Khách Hàng, Mác Thép
        draw.text(((col_x[0] + col_x[1]) // 2, (line_top + line_bot) // 2), pl["tt"], font=font_td, fill=BLACK, anchor="mm")
        prod_wrapped = "\n".join(textwrap.wrap(pl["prod_name"], width=22))
        draw.multiline_text((col_x[1] + 8, (line_top + line_bot) // 2), prod_wrapped, font=font_td_b, fill=BLACK, anchor="lm")
        cust_wrapped = "\n".join(textwrap.wrap(pl["cust_name"], width=13))
        draw.multiline_text(((col_x[2] + col_x[3]) // 2, (line_top + line_bot) // 2), cust_wrapped, font=font_td, fill=BLACK, anchor="mm", align="center")
        steel_wrapped = "\n".join(textwrap.wrap(pl["steel_grade"], width=12))
        draw.multiline_text(((col_x[3] + col_x[4]) // 2, (line_top + line_bot) // 2), steel_wrapped, font=font_td, fill=BLACK, anchor="mm", align="center")

        for s_idx, sub in enumerate(pl["sub_items"]):
            ry1 = curr_y
            ry2 = curr_y + sub["height"]
            rcy = (ry1 + ry2) // 2

            if s_idx > 0:
                draw.line([col_x[4], ry1, col_x[14], ry1], fill=GRAY_BORDER, width=1)

            draw.text(((col_x[4] + col_x[5]) // 2, rcy), sub["eval_qty"], font=font_td, fill=BLACK, anchor="mm")
            draw.text(((col_x[5] + col_x[6]) // 2, rcy), sub["pass_qty"], font=font_td, fill=BLACK, anchor="mm")
            draw.text(((col_x[6] + col_x[7]) // 2, rcy), sub["pass_pct"], font=font_td, fill=BLACK, anchor="mm")

            draw.text(((col_x[7] + col_x[8]) // 2, rcy), sub["rework_qty"], font=font_td, fill=BLACK, anchor="mm")
            draw.text(((col_x[8] + col_x[9]) // 2, rcy), sub["rework_pct"], font=font_td, fill=BLACK, anchor="mm")
            draw.multiline_text(
                (col_x[9] + 8, rcy),
                "\n".join(sub["rework_lines"]),
                font=font_td,
                fill=RED_TEXT if sub["rework_highlight"] else BLACK,
                anchor="lm",
            )

            draw.text(((col_x[10] + col_x[11]) // 2, rcy), sub["scrap_qty"], font=font_td_b if sub["scrap_highlight"] else font_td, fill=RED_TEXT if sub["scrap_highlight"] else BLACK, anchor="mm")
            draw.text(((col_x[11] + col_x[12]) // 2, rcy), sub["scrap_pct"], font=font_td_b if sub["scrap_highlight"] else font_td, fill=RED_TEXT if sub["scrap_highlight"] else BLACK, anchor="mm")
            draw.multiline_text(
                (col_x[12] + 8, rcy),
                "\n".join(sub["scrap_lines"]),
                font=font_td,
                fill=RED_TEXT if sub["scrap_highlight"] else BLACK,
                anchor="lm",
            )

            draw.multiline_text(
                (col_x[13] + 8, rcy),
                "\n".join(sub["note_lines"]),
                font=font_td,
                fill=BLACK,
                anchor="lm",
            )

            curr_y = ry2

        # Đường kẻ đậm hết 1 sản phẩm
        draw.line([x0, line_bot, x_end, line_bot], fill=BLACK, width=1)

    # Đường dọc suốt chiều cao thân bảng
    for ci in range(15):
        draw.line([col_x[ci], yb_start, col_x[ci], curr_y], fill=BLACK, width=1)

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()
