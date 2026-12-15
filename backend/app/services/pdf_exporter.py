from __future__ import annotations

import io
import textwrap

from PIL import Image, ImageDraw

from app.models import DefectTicket
from app.services.bm0403_image_exporter import _load_font

SOURCE_TYPE_VN = {
    "INTERNAL": "Nội bộ sản xuất / Bảng tổng hợp lỗi",
    "CUSTOMER_COMPLAINT": "Khiếu nại khách hàng / Hàng trả về",
    "AUDIT": "Đánh giá nội bộ / Đánh giá ISO",
}

STATUS_VN = {
    "OPEN": "Bước 1 · Mới mở Hồ sơ KPH",
    "IN_DRAFT": "Bước 2 · Đang lập Bản dự thảo NCCN",
    "IN_MEETING": "Bước 2 · Lập Bản dự thảo phương án mới",
    "DRAFT_READY": "Bước 3 · Chờ phê duyệt Nguyên nhân & BPKP",
    "MONITORING": "Bước 4 · Đang triển khai & Kiểm tra HĐKP",
    "PENDING_LESSON_APPROVAL": "Bước 6 · Chờ phê duyệt Bài học vào Kho Tri Thức",
    "CLOSED_EFFECTIVE": "Hoàn tất · Đã nạp Kho Tri Thức",
}


def render_closed_ticket_summary_pdf(
    ticket: DefectTicket,
    *,
    successful_fix_summary: str | None = None,
    failed_fixes_summary: str | None = None,
    show_customer: bool = True,
) -> bytes:
    """
    Xuất Báo cáo Hành động Khắc phục (Hồ sơ KPH 4 bước — Phòng NCCN) khổ A4,
    hỗ trợ tự động sang trang khi nội dung dài.
    """
    page_w, page_h = 1240, 1754  # A4 @ ~150 DPI
    margin = 70

    f_h1 = _load_font(25, bold=True)
    f_h2 = _load_font(19, bold=True)
    f_b = _load_font(15, bold=True)
    f_p = _load_font(15, bold=False)

    NAVY = (15, 23, 42)
    BLUE = (29, 78, 216)
    GRAY = (71, 85, 105)
    BORDER = (203, 213, 225)

    pages: list[Image.Image] = []
    cur_img = Image.new("RGB", (page_w, page_h), "white")
    draw = ImageDraw.Draw(cur_img)
    y = 60

    def _draw_footer(d: ImageDraw.ImageDraw, page_no: int) -> None:
        d.line((margin, page_h - 82, page_w - margin, page_h - 82), fill=BORDER, width=1)
        d.text(
            (margin, page_h - 66),
            f"Hệ thống VICO QMS — Báo cáo Hành động Khắc phục (Hồ sơ KPH) · Mã: {ticket.code} · Trang {page_no}",
            font=f_b,
            fill=GRAY,
        )

    def _new_page() -> None:
        nonlocal cur_img, draw, y
        _draw_footer(draw, len(pages) + 1)
        pages.append(cur_img)
        cur_img = Image.new("RGB", (page_w, page_h), "white")
        draw = ImageDraw.Draw(cur_img)
        y = 65

    def _ensure_space(needed_px: int) -> None:
        if y + needed_px > page_h - 105:
            _new_page()

    # Khung tiêu đề
    draw.rectangle((margin, y, page_w - margin, y + 112), outline=NAVY, width=2)
    draw.text(
        (margin + 22, y + 14),
        "CÔNG TY TNHH THẮNG LỢI (VICO) — PHÒNG NGHIÊN CỨU CÔNG NGHỆ (NCCN)",
        font=f_b,
        fill=BLUE,
    )
    draw.text(
        (margin + 22, y + 42),
        f"HỒ SƠ HÀNH ĐỘNG KHẮC PHỤC & ĐÚC KẾT BÀI HỌC ({ticket.code})",
        font=f_h1,
        fill=NAVY,
    )
    draw.text(
        (margin + 22, y + 80),
        f"Tham chiếu ISO 9001:2015 (ĐK 10.2) · Trạng thái: {STATUS_VN.get(ticket.status, ticket.status)}",
        font=f_p,
        fill=GRAY,
    )
    y += 136

    def draw_section(title: str, lines: list[str]) -> None:
        nonlocal y
        _ensure_space(80)
        draw.text((margin, y), title, font=f_h2, fill=BLUE)
        y += 28
        draw.line((margin, y, page_w - margin, y), fill=BORDER, width=2)
        y += 12
        for raw_ln in lines:
            wrapped = textwrap.wrap(raw_ln, width=84) or [""]
            for wln in wrapped:
                _ensure_space(28)
                draw.text((margin + 10, y), wln, font=f_p, fill=NAVY)
                y += 24
        y += 16

    prod = ticket.product
    cust_name = prod.customer.name if show_customer and prod and prod.customer else "—"
    ws_name = ticket.workshop_unit.name if ticket.workshop_unit else "Theo tổng hợp báo cáo ngày"
    created_dt = ticket.created_at.strftime("%d/%m/%Y %H:%M") if ticket.created_at else "—"

    draw_section(
        "1. THÔNG TIN SẢN PHẨM & BỐI CẢNH PHÁT SINH KPH",
        [
            f"• Nguồn phát sinh: {SOURCE_TYPE_VN.get(ticket.source_type, ticket.source_type)} · Ngày mở: {created_dt}",
            f"• Sản phẩm: {prod.name if prod else ''} (Mã: {prod.code if prod else ''}) — Khách hàng: {cust_name}",
            f"• Mác thép: {prod.steel_grade if prod else ''} — Công nghệ đúc: {prod.casting_process if prod else ''}",
            f"• Phân xưởng liên quan: {ws_name} · Lô / Mẻ nấu / PO: {ticket.batch_or_po_ref or '—'}",
            f"• Số lượng lỗi ghi nhận: {f'{ticket.affected_qty} SP' if ticket.affected_qty is not None else 'Theo sổ báo cáo ngày'}",
            *([f"• Mô tả bối cảnh / Phản hồi: {ticket.source_note}"] if ticket.source_note else []),
        ],
    )

    eff_class = ticket.metallurgical_defect_class or ticket.draft_defect_class or "Đang phân tích"
    eff_root = ticket.verified_root_cause or ticket.draft_root_cause or "Đang điều tra & thử nghiệm"
    rca_lines = [
        f"• Lớp 1 (Triệu chứng ghi nhận): {ticket.symptom_defect_type.name if ticket.symptom_defect_type else ''}",
        f"• Lớp 2 (Bản chất khuyết tật đúc): {eff_class}",
        f"• Lớp 3 (Nguyên nhân gốc rễ đã chốt): {eff_root}",
    ]
    if ticket.draft_ai_consult_note:
        rca_lines.append(f"• Tóm tắt tham vấn AI & đánh giá chuyên môn NCCN: {ticket.draft_ai_consult_note}")
    if ticket.horizontal_check_note:
        rca_lines.append(f"• Rà soát mở rộng mã sản phẩm tương tự: {ticket.horizontal_check_note}")

    draw_section(
        "2. PHÂN TÍCH NGUYÊN NHÂN GỐC RỄ & RÀ SOÁT NGANG (ISO 9001 — ĐK 10.2.1b)",
        rca_lines,
    )

    rec_lines: list[str] = []
    for rec in ticket.recommendations:
        owner_txt = f" · Phụ trách: {rec.action_owner}" if rec.action_owner else ""
        due_txt = f" · Hạn: {rec.due_date.isoformat()}" if rec.due_date else ""
        hdcn_txt = (
            f" · Đã ban hành HDCN mới ({rec.hdcn_reissued_at.strftime('%d/%m/%Y')})"
            if rec.hdcn_reissued_at
            else (" · Chờ ban hành lại HDCN" if rec.needs_hdcn_reissue else "")
        )
        rec_lines.append(
            f"[Phương án v{rec.version_no} — Ngày họp {rec.meeting_date.isoformat()} — Duyệt: {rec.approved_by}{owner_txt}{due_txt}]"
        )
        rec_lines.append(f"  - Xử lý lô hiện tại: {rec.current_goods_action}")
        rec_lines.append(
            f"  - Điều chỉnh công nghệ / HDCN: {rec.process_change_summary or 'Giữ nguyên HDCN'}"
        )
        rec_lines.append(f"  - Kết quả kiểm tra thực tế: {rec.effectiveness_status}{hdcn_txt}")
        if rec.notes:
            rec_lines.append(f"  - Ghi chú theo dõi: {rec.notes}")
    if not rec_lines:
        rec_lines.append("Chưa ban hành phiên bản phương án chính thức sau cuộc họp.")

    draw_section(
        "3. LỊCH SỬ TRIỂN KHAI & CẢI TIẾN QUA CÁC PHIÊN BẢN (v1, v2...)",
        rec_lines,
    )

    final_fix = successful_fix_summary or ticket.successful_fix_summary
    final_failed = failed_fixes_summary or ticket.failed_fixes_summary

    eff_lines: list[str] = []
    if ticket.rate_before_pct is not None or ticket.rate_after_pct is not None:
        b_str = f"{ticket.rate_before_pct}%" if ticket.rate_before_pct is not None else "—"
        a_str = f"{ticket.rate_after_pct}%" if ticket.rate_after_pct is not None else "—"
        eff_lines.append(f"• Đối chiếu tỷ lệ lỗi định lượng: Trước khắc phục {b_str} -> Sau khắc phục {a_str}")
    if ticket.effectiveness_evidence:
        eff_lines.append(f"• Bằng chứng lô sản xuất đối chứng: {ticket.effectiveness_evidence}")
    if final_fix:
        eff_lines.append(f"• Giải pháp khắc phục thành công: {final_fix}")
    if final_failed:
        eff_lines.append(f"• Các phương án đã thử nghiệm nhưng thất bại: {final_failed}")
    if ticket.closed_by:
        eff_lines.append(f"• Người lập báo cáo tổng kết: {ticket.closed_by}")
    if ticket.lesson_approved_at:
        eff_lines.append(
            f"• Phê duyệt chuyển vào Kho Tri Thức: ĐÃ DUYỆT bởi {ticket.lesson_approved_by or '—'} "
            f"lúc {ticket.lesson_approved_at.strftime('%d/%m/%Y %H:%M')}"
        )
    elif ticket.lesson_kb_entry_id:
        eff_lines.append("• Trạng thái Thẻ bài học kinh nghiệm: ĐANG CHỜ LÃNH ĐẠO PHÊ DUYỆT VÀO KHO TRI THỨC")
    elif not eff_lines:
        eff_lines.append("• Hồ sơ đang trong giai đoạn triển khai và theo dõi đánh giá hiệu lực.")

    draw_section(
        "4. BÁO CÁO KẾT QUẢ & ĐÚC KẾT BÀI HỌC KINH NGHIỆM VÀO KHO TRI THỨC",
        eff_lines,
    )

    _draw_footer(draw, len(pages) + 1)
    pages.append(cur_img)

    buf = io.BytesIO()
    pages[0].save(
        buf,
        format="PDF",
        resolution=150.0,
        save_all=True,
        append_images=pages[1:],
    )
    return buf.getvalue()
