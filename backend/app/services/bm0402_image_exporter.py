from __future__ import annotations

import io
import textwrap

from PIL import Image, ImageDraw

from app.models import DailyReport, ReportLine
from app.services.bm0403_image_exporter import _load_font


def _fmt_num_vn(val: float | None) -> str:
    if val is None:
        return ""
    if abs(val - round(val)) < 1e-6:
        return str(int(round(val)))
    return f"{val:g}".replace(".", ",")


def _fmt_req_vac(line: ReportLine) -> str:
    if line.req_vacuum_text:  # YC riêng của dòng, in đúng như người lập ghi
        return line.req_vacuum_text
    p = line.product
    if not p or (p.vacuum_min_kgcm2 is None and p.vacuum_max_kgcm2 is None):
        return ""
    if p.vacuum_min_kgcm2 is not None and p.vacuum_max_kgcm2 is None:
        return f">{_fmt_num_vn(p.vacuum_min_kgcm2)}"
    if p.vacuum_min_kgcm2 is not None and p.vacuum_max_kgcm2 is not None:
        if abs(p.vacuum_min_kgcm2 - p.vacuum_max_kgcm2) < 1e-6:
            return _fmt_num_vn(p.vacuum_min_kgcm2)
        return f"{_fmt_num_vn(p.vacuum_min_kgcm2)} - {_fmt_num_vn(p.vacuum_max_kgcm2)}"
    return _fmt_num_vn(p.vacuum_max_kgcm2)


def _fmt_act_vac(
    vmin: float | None, vmax: float | None, vacuum_source: str | None = None
) -> str:
    if vmin is None and vmax is None:
        return ""
    if vmin is not None and vmax is not None:
        if abs(vmin - vmax) < 1e-6:
            txt = _fmt_num_vn(vmin)
        else:
            txt = f"{_fmt_num_vn(vmin)} - {_fmt_num_vn(vmax)}"
    else:
        txt = _fmt_num_vn(vmin if vmin is not None else vmax)
    if txt and vacuum_source == "P_SOURCE":
        return f"{txt} (N)"
    return txt


def _fmt_req_temp(line: ReportLine) -> str:
    if line.req_temp_text:  # YC riêng của dòng, in đúng như người lập ghi
        return line.req_temp_text
    p = line.product
    if not p or (p.pour_temp_min_c is None and p.pour_temp_max_c is None):
        return ""
    if p.pour_temp_min_c is not None and p.pour_temp_max_c is not None:
        return f"{_fmt_num_vn(p.pour_temp_min_c)} - {_fmt_num_vn(p.pour_temp_max_c)}"
    return _fmt_num_vn(p.pour_temp_min_c or p.pour_temp_max_c)


def _fmt_req_speed(line: ReportLine) -> str:
    if line.req_speed_text:  # YC riêng của dòng, in đúng như người lập ghi
        return line.req_speed_text
    p = line.product
    if not p or (p.pour_speed_min_kgs is None and p.pour_speed_max_kgs is None):
        return ""
    if p.pour_speed_min_kgs is not None and p.pour_speed_max_kgs is not None:
        if abs(p.pour_speed_min_kgs - p.pour_speed_max_kgs) < 1e-6:
            return f"{_fmt_num_vn(p.pour_speed_min_kgs)} kg/s"
        return f"{_fmt_num_vn(p.pour_speed_min_kgs)} - {_fmt_num_vn(p.pour_speed_max_kgs)} kg/s"
    return f"{_fmt_num_vn(p.pour_speed_min_kgs or p.pour_speed_max_kgs)} kg/s"


def _fmt_act_speed(
    weight_kg: float | None, time_s: float | None, speed_kgs: float | None
) -> str:
    if speed_kgs is None:
        return ""
    speed_kgs = round(speed_kgs, 1)  # Mẫu ghi 1 chữ số thập phân: 24,5 kg/s
    if weight_kg and time_s:
        return f"{_fmt_num_vn(weight_kg)}/{_fmt_num_vn(time_s)} = {_fmt_num_vn(speed_kgs)} kg/s"
    return f"{_fmt_num_vn(speed_kgs)} kg/s"


def render_bm0402_report_png(report: DailyReport) -> bytes:
    """
    Xuất ảnh bảng Báo cáo Ngày chuẩn 13 cột mẫu Excel BM.KTCN.04.02 của PX Đúc 1:
    1.TT | 2.Tên Sản Phẩm | 3.Khách Hàng | 4.Mác Thép |
    Dữ Liệu Đúc: 5.Số lượng đúc | Áp suất [6.Yêu cầu | 7.Thực tế] |
    Nhiệt độ rót [8.Yêu cầu | 9.Thực tế] |
    Vận tốc rót [10.Yêu cầu | 11.Thời gian rót | 12.Thực tế] |
    13.Hiện tượng bất thường (nếu có)
    """
    col_widths = [44, 215, 115, 195, 70, 74, 108, 92, 74, 96, 68, 145, 200]
    total_table_w = sum(col_widths)
    margin = 20
    img_w = total_table_w + margin * 2

    f_title = _load_font(22, bold=True)
    f_sub = _load_font(15, bold=True)
    f_meta = _load_font(13, bold=False)
    f_hdr = _load_font(13, bold=True)
    f_cell = _load_font(13, bold=False)
    f_cell_b = _load_font(13, bold=True)
    f_logo = _load_font(34, bold=True)

    # Nội dung 13 ô của từng dòng (cột -> (chữ, khóa cờ vượt ngưỡng))
    LINE_H = 18
    rows_cells: list[dict[int, tuple[str, str | None]]] = []
    for line in report.lines:
        p = line.product
        cust_name = p.customer.name if p and p.customer else ""
        rows_cells.append(
            {
                0: (str(line.line_no), None),
                1: ("\n".join(textwrap.wrap(p.name or "", 28)), None),
                2: ("\n".join(textwrap.wrap(cust_name, 15)), None),
                3: ("\n".join(textwrap.wrap(p.steel_grade or "", 26)), None),
                4: (line.cast_qty_text or "", None),
                5: (_fmt_req_vac(line), None),
                6: (
                    _fmt_act_vac(
                        line.vacuum_actual_min_kgcm2,
                        line.vacuum_actual_max_kgcm2,
                        line.vacuum_source,
                    ),
                    "vacuum",
                ),
                7: (_fmt_req_temp(line), None),
                8: (_fmt_num_vn(line.pour_temp_actual_c), "temperature"),
                9: (_fmt_req_speed(line), None),
                10: (f"{_fmt_num_vn(line.pour_time_s)}s" if line.pour_time_s else "", None),
                11: (
                    _fmt_act_speed(
                        line.pour_weight_kg, line.pour_time_s, line.pour_speed_actual_kgs
                    ),
                    "speed",
                ),
                12: ("\n".join(textwrap.wrap(line.anomaly_note or "", 26)), None),
            }
        )

    # Gộp dọc giống ô Merge trên mẫu Excel: các dòng liền kề cùng nội dung (khác rỗng)
    MERGE_COLS = {2, 3, 5, 6, 7, 8, 9, 10, 11, 12}
    col_spans: dict[int, list[tuple[int, int]]] = {}
    for c in range(13):
        spans: list[tuple[int, int]] = []
        i = 0
        while i < len(rows_cells):
            j = i + 1
            txt = rows_cells[i][c][0]
            if c in MERGE_COLS and txt:
                while j < len(rows_cells) and rows_cells[j][c][0] == txt:
                    j += 1
            spans.append((i, j))
            i = j
        col_spans[c] = spans

    def _need_h(txt: str) -> int:
        return LINE_H * max(1, len(txt.split("\n"))) + 12

    row_heights = [40] * len(rows_cells)
    for c, spans in col_spans.items():
        for a, b in spans:
            if b - a == 1:
                row_heights[a] = max(row_heights[a], _need_h(rows_cells[a][c][0]))
    for c, spans in col_spans.items():
        for a, b in spans:
            if b - a > 1:
                deficit = _need_h(rows_cells[a][c][0]) - sum(row_heights[a:b])
                if deficit > 0:
                    add = -(-deficit // (b - a))
                    for k in range(a, b):
                        row_heights[k] += add
    if not row_heights:
        row_heights = [48]

    has_source_vac = any(ln.vacuum_source == "P_SOURCE" for ln in report.lines)
    footnote_h = 26 if has_source_vac else 0

    banner_h = 88
    ws_bar_h = 36
    hdr_h = 84
    img_h = margin * 2 + banner_h + ws_bar_h + hdr_h + sum(row_heights) + footnote_h

    img = Image.new("RGB", (img_w, img_h), "white")
    draw = ImageDraw.Draw(img)

    BLACK = (15, 23, 42)
    RED = (192, 0, 0)
    BLUE_LOGO = (15, 52, 166)
    PINK_LOGO = (214, 31, 105)
    HDR_BG = (244, 246, 250)
    BORDER = (30, 41, 59)

    x0 = margin
    y0 = margin
    x_end = x0 + total_table_w

    def draw_centered_text(box: tuple[int, int, int, int], text: str, font, fill=BLACK):
        lines = text.split("\n")
        line_h = 18
        total_h = len(lines) * line_h
        cy = (box[1] + box[3] - total_h) // 2
        for idx, ln in enumerate(lines):
            bbox = draw.textbbox((0, 0), ln, font=font)
            tw = bbox[2] - bbox[0]
            tx = (box[0] + box[2] - tw) // 2
            draw.text((tx, cy + idx * line_h), ln, font=font, fill=fill)

    # 1. Banner đầu trang
    logo_w = 240
    meta_w = 250
    draw.rectangle((x0, y0, x_end, y0 + banner_h), outline=BORDER, width=1)
    draw.line((x0 + logo_w, y0, x0 + logo_w, y0 + banner_h), fill=BORDER, width=1)
    draw.line((x_end - meta_w, y0, x_end - meta_w, y0 + banner_h), fill=BORDER, width=1)
    draw.line((x0 + logo_w, y0 + 44, x_end - meta_w, y0 + 44), fill=BORDER, width=1)

    oval_box = (x0 + 28, y0 + 12, x0 + logo_w - 28, y0 + banner_h - 12)
    draw.ellipse(oval_box, outline=BLUE_LOGO, width=3)
    draw_centered_text(oval_box, "ViCO", f_logo, fill=PINK_LOGO)

    draw_centered_text((x0 + logo_w, y0, x_end - meta_w, y0 + 44), "CÔNG TY TNHH THẮNG LỢI", f_sub)
    draw_centered_text((x0 + logo_w, y0 + 44, x_end - meta_w, y0 + banner_h), "BÁO CÁO NGÀY", f_title)

    mx = x_end - meta_w + 10
    draw.text((mx, y0 + 10), "Mã số: BM.KTCN.04.02", font=f_meta, fill=BLACK)
    draw.text((mx, y0 + 34), "Lần ban hành: 01", font=f_meta, fill=BLACK)
    draw.text((mx, y0 + 58), "Ngày hiệu lực: 28/03/2026", font=f_meta, fill=BLACK)

    # 2. Thanh Phân xưởng & Ngày báo cáo
    y_ws = y0 + banner_h
    draw.rectangle((x0, y_ws, x_end, y_ws + ws_bar_h), outline=BORDER, width=1)
    mid_ws = x0 + sum(col_widths[:4])  # Mẫu: "Ngày báo cáo" bắt đầu từ cột Số lượng đúc
    draw.line((mid_ws, y_ws, mid_ws, y_ws + ws_bar_h), fill=BORDER, width=1)
    ws_name = report.workshop_unit.name if report.workshop_unit else "PX Đúc 1"
    draw.text((x0 + 12, y_ws + 9), f"Phân xưởng: {ws_name}", font=f_sub, fill=BLACK)
    rd = report.report_date
    d_str = f"{rd.day}/{rd.month}/{rd.year}"
    shift_txt = f"   —   {report.shift_label}" if report.shift_label else ""
    draw.text(
        (mid_ws + 14, y_ws + 9), f"Ngày báo cáo: {d_str}{shift_txt}", font=f_sub, fill=BLACK
    )

    # 3. Header 13 cột (3 tầng gộp chuẩn mẫu Đúc 1)
    y_h = y_ws + ws_bar_h
    draw.rectangle((x0, y_h, x_end, y_h + hdr_h), fill=HDR_BG, outline=BORDER, width=1)

    col_x = [x0]
    for w in col_widths:
        col_x.append(col_x[-1] + w)

    # Cột gộp dọc toàn bộ chiều cao header: 0(TT), 1(SP), 2(KH), 3(Mác Thép), 12(Hiện tượng)
    full_span_headers = [
        (0, "TT"),
        (1, "Tên Sản Phẩm"),
        (2, "Khách Hàng"),
        (3, "Mác Thép"),
        (12, "Hiện tượng bất thường\n(nếu có)"),
    ]
    for idx, label in full_span_headers:
        box = (col_x[idx], y_h, col_x[idx + 1], y_h + hdr_h)
        draw.rectangle(box, outline=BORDER, width=1)
        draw_centered_text(box, label, f_hdr)

    # Khối "Dữ Liệu Đúc" (cột 4 -> 12)
    y_h1 = y_h + 22
    y_h2 = y_h + 44
    box_dld = (col_x[4], y_h, col_x[12], y_h1)
    draw.rectangle(box_dld, outline=BORDER, width=1)
    draw_centered_text(box_dld, "Dữ Liệu Đúc", f_hdr)

    # Cột 4: Số lượng đúc (gộp tầng 2+3)
    box_qty = (col_x[4], y_h1, col_x[5], y_h + hdr_h)
    draw.rectangle(box_qty, outline=BORDER, width=1)
    draw_centered_text(box_qty, "Số lượng\nđúc", f_hdr)

    # Nhóm Áp suất (cột 5, 6)
    draw.rectangle((col_x[5], y_h1, col_x[7], y_h2), outline=BORDER, width=1)
    draw_centered_text((col_x[5], y_h1, col_x[7], y_h2), "Áp suất", f_hdr)
    for c_i, lb in [(5, "Yêu cầu"), (6, "Thực tế")]:
        draw.rectangle((col_x[c_i], y_h2, col_x[c_i + 1], y_h + hdr_h), outline=BORDER, width=1)
        draw_centered_text((col_x[c_i], y_h2, col_x[c_i + 1], y_h + hdr_h), lb, f_hdr)

    # Nhóm Nhiệt độ rót (cột 7, 8)
    draw.rectangle((col_x[7], y_h1, col_x[9], y_h2), outline=BORDER, width=1)
    draw_centered_text((col_x[7], y_h1, col_x[9], y_h2), "Nhiệt độ rót", f_hdr)
    for c_i, lb in [(7, "Yêu cầu"), (8, "Thực tế")]:
        draw.rectangle((col_x[c_i], y_h2, col_x[c_i + 1], y_h + hdr_h), outline=BORDER, width=1)
        draw_centered_text((col_x[c_i], y_h2, col_x[c_i + 1], y_h + hdr_h), lb, f_hdr)

    # Nhóm Vận tốc rót (cột 9, 10, 11)
    draw.rectangle((col_x[9], y_h1, col_x[12], y_h2), outline=BORDER, width=1)
    draw_centered_text((col_x[9], y_h1, col_x[12], y_h2), "Vận tốc rót", f_hdr)
    for c_i, lb in [(9, "Yêu cầu"), (10, "Thời gian\nrót"), (11, "Thực tế")]:
        draw.rectangle((col_x[c_i], y_h2, col_x[c_i + 1], y_h + hdr_h), outline=BORDER, width=1)
        draw_centered_text((col_x[c_i], y_h2, col_x[c_i + 1], y_h + hdr_h), lb, f_hdr)

    # 4. Vẽ dữ liệu từng dòng, gộp dọc theo col_spans (cùng nội dung liền kề)
    row_y = [y_h + hdr_h]
    for rh in row_heights:
        row_y.append(row_y[-1] + rh)

    n_lines = len(report.lines)
    if n_lines == 0:
        draw.rectangle((x0, row_y[0], x_end, row_y[1]), outline=BORDER, width=1)
        draw_centered_text((x0, row_y[0], x_end, row_y[1]), "Chưa có dữ liệu đúc", f_cell)
    else:
        for c_idx, spans in col_spans.items():
            for a, b in spans:
                txt, flag_key = rows_cells[a][c_idx]
                box = (col_x[c_idx], row_y[a], col_x[c_idx + 1], row_y[b])
                draw.rectangle(box, outline=BORDER, width=1)
                if not txt:
                    continue
                if flag_key:
                    is_err = any(
                        (gl.violation_flags_json or {}).get(flag_key)
                        for gl in report.lines[a:b]
                    )
                else:
                    is_err = False
                fn = f_cell_b if is_err or c_idx == 1 else f_cell
                draw_centered_text(box, txt, fn, fill=RED if is_err else BLACK)

    if has_source_vac:
        note_y = row_y[-1] + 6
        note_txt = "Ghi chú: (N) = Áp suất đo tại đường ống nguồn (p_source); định mức yêu cầu áp dụng cho áp suất cát."
        draw.text((x0 + 4, note_y), note_txt, font=_load_font(12, bold=False), fill=(100, 116, 139))

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
