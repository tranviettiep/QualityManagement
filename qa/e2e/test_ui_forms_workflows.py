"""
VICO QMS — Bộ Kiểm thử E2E Điền Form Thực tế trên Trình duyệt (13 Luồng Nghiệp vụ + Đối soát SQL)
Chạy trực tiếp bằng thao tác người dùng thật (fill, select_option, set_input_files, click)
trên stack độc lập qms-qa (Frontend :4173, Backend :8001, PostgreSQL :5434/qms_test).
"""
from __future__ import annotations

from contextlib import contextmanager
import os
from pathlib import Path
import struct
import time
from typing import Iterator
import zlib

import httpx
from playwright.sync_api import Browser, Page, expect, sync_playwright
import psycopg2
import pytest

from qa.e2e.auth_setup import AUTH_DIR, generate_storage_states

FRONTEND_URL = os.environ.get("QA_FRONTEND_ORIGIN", "http://localhost:4173")
QA_DB_DSN = os.environ.get(
    "QA_DB_DSN",
    "postgresql://vico_qms:vico_qms_pass@127.0.0.1:5434/qms_test",
)
QA_TPL_DSN = os.environ.get(
    "QA_TPL_DSN",
    "postgresql://vico_qms:vico_qms_pass@127.0.0.1:5434/qms_test_tpl",
)


def _make_valid_png_bytes() -> bytes:
    """Sinh ảnh PNG 4x4 màu đỏ hợp lệ chuẩn RFC 2083 để upload qua input[type=file]."""
    width, height = 4, 4
    raw_rows = b"".join(b"\x00" + (b"\xd9\x2d\x20" * width) for _ in range(height))

    def _chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", ihdr)
        + _chunk(b"IDAT", zlib.compress(raw_rows))
        + _chunk(b"IEND", b"")
    )


VALID_PNG_PAYLOAD = {
    "name": "anh_loi_hien_truong_ui.png",
    "mimeType": "image/png",
    "buffer": _make_valid_png_bytes(),
}


def _query_table_counts(dsn: str, tables: list[str]) -> dict[str, int]:
    counts: dict[str, int] = {}
    conn = psycopg2.connect(dsn)
    try:
        with conn.cursor() as cur:
            for tbl in tables:
                cur.execute(f"SELECT COUNT(*) FROM {tbl};")
                row = cur.fetchone()
                counts[tbl] = int(row[0]) if row else 0
    finally:
        conn.close()
    return counts


@pytest.fixture(scope="session")
def ensure_auth_states() -> dict[str, str]:
    return generate_storage_states()


@pytest.fixture(scope="session")
def browser_instance() -> Iterator[Browser]:
    deadline = time.monotonic() + 20.0
    while time.monotonic() < deadline:
        try:
            resp = httpx.get(FRONTEND_URL, timeout=2.0)
            if resp.status_code < 500:
                break
        except httpx.HTTPError:
            pass
        time.sleep(0.5)

    headless = os.environ.get("QA_HEADED") != "1"
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=headless)
        yield browser
        browser.close()


@contextmanager
def open_role_page(browser: Browser, role_key: str | None = None) -> Iterator[Page]:
    """Mở phiên trình duyệt cho vai trò chỉ định (hoặc chưa đăng nhập nếu role_key=None) kèm giám sát lỗi."""
    ctx_kwargs: dict[str, object] = {"viewport": {"width": 1440, "height": 900}}
    if role_key is not None:
        state_path: Path = AUTH_DIR / f"{role_key}.json"
        assert state_path.exists(), f"Thiếu storageState cho {role_key}: {state_path}"
        ctx_kwargs["storage_state"] = str(state_path)

    ctx = browser.new_context(**ctx_kwargs)
    page = ctx.new_page()
    page.set_default_timeout(15000)

    page_errors: list[str] = []
    server_5xx: list[str] = []
    unexpected_alerts: list[str] = []

    page.on("pageerror", lambda exc: page_errors.append(str(exc)))
    page.on(
        "response",
        lambda resp: server_5xx.append(f"{resp.status} {resp.url}")
        if resp.status >= 500
        else None,
    )

    def _on_dialog(dialog) -> None:
        if dialog.type == "confirm":
            dialog.accept()
        else:
            unexpected_alerts.append(f"[{dialog.type}] {dialog.message}")
            dialog.dismiss()

    page.on("dialog", _on_dialog)

    try:
        page.goto(FRONTEND_URL, wait_until="networkidle")
        if role_key is not None:
            expect(page.locator("aside")).to_be_visible()
        yield page
    finally:
        if page_errors or server_5xx or unexpected_alerts:
            print(
                f"[DIAG role={role_key}] page_errors={page_errors} "
                f"5xx={server_5xx} alerts={unexpected_alerts}"
            )
        ctx.close()

    assert not page_errors, f"Lỗi JS pageerror ({role_key}): {page_errors}"
    assert not server_5xx, f"Lỗi HTTP 5xx ({role_key}): {server_5xx}"
    assert not unexpected_alerts, f"Cảnh báo alert() ngoài dự kiến ({role_key}): {unexpected_alerts}"


def click_sidebar(page: Page, label: str) -> None:
    btn = page.locator("aside button").filter(has_text=label).first
    expect(btn).to_be_visible()
    btn.click()


# ==============================================================================
# MODULE 1: BÁO CÁO CA SẢN XUẤT & SỔ CHẤT LƯỢNG (TC-UI-01, TC-UI-02)
# ==============================================================================


def test_tc_ui_01_bm0403_create_with_photo_and_unlock_24h(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-01: PHAN_XUONG lập báo cáo BM.KTCN.04.03 trên UI (điền SL đánh giá, lỗi Xử lý, đính kèm ảnh PNG),
    kiểm tra trên Sổ Tổng hợp đánh giá chất lượng, sau đó QT_DU_LIEU_NCCN bấm Mở khóa 24h cho phiếu cũ.
    """
    reporter_name = "Lê Văn Hoàn Thiện UI-01"

    with open_role_page(browser_instance, "PHAN_XUONG") as page:
        click_sidebar(page, "Báo cáo Ca sản xuất")
        expect(page.get_by_label("Ngày báo cáo")).to_be_visible()
        save_btn = page.get_by_role("button", name="Lưu báo cáo ngày")
        expect(save_btn).to_be_visible()

        page.get_by_placeholder("Nhập họ tên người lập...").fill(reporter_name)

        pass_checkbox = (
            page.locator("label", has_text="Đạt 100%")
            .locator('input[type="checkbox"]')
            .first
        )
        if pass_checkbox.is_checked():
            pass_checkbox.uncheck()

        qty_eval_input = (
            page.locator("span", has_text="SL đánh giá:")
            .locator("..")
            .locator('input[type="number"]')
            .first
        )
        qty_eval_input.fill("25")

        defect_qty_input = page.get_by_label("Số lượng lỗi").first
        expect(defect_qty_input).to_be_visible()
        defect_qty_input.fill("2")
        page.get_by_label("Tình trạng lỗi").first.select_option(index=1)
        page.get_by_placeholder("Ghi chú chi tiết (nếu có)...").first.fill(
            "Bavia mép bích cần mài hoàn thiện UI-01"
        )

        # Nạp file ảnh PNG trực tiếp vào ô input[type=file] của dòng lỗi
        row_file_inputs = page.locator('input[type="file"][accept*="image"]')
        row_file_inputs.last.set_input_files(VALID_PNG_PAYLOAD)
        expect(page.locator('img[alt="anh_loi_hien_truong_ui.png"]')).to_be_visible()

        save_btn.click()
        expect(page.get_by_text("Mở Album Zalo (1 ảnh)")).to_be_visible()

        click_sidebar(page, "Sổ Báo cáo Chất lượng")
        expect(page.get_by_text(reporter_name).first).to_be_visible()

    with open_role_page(browser_instance, "QT_DU_LIEU_NCCN") as page:
        click_sidebar(page, "Sổ Báo cáo Chất lượng")
        locked_row = page.locator("table tbody tr").filter(has_text="Đã khóa 24h").first
        expect(locked_row).to_be_visible()
        locked_row.locator('button[aria-label^="Thao tác khác phiếu"]').click()
        unlock_btn = page.get_by_role("button", name="Mở khóa 24h")
        expect(unlock_btn).to_be_visible()
        unlock_btn.click()

        confirm_modal = page.get_by_role("dialog")
        expect(confirm_modal).to_be_visible()
        confirm_modal.get_by_placeholder("Nhập lý do chi tiết (tối thiểu 5 ký tự)...").fill(
            "Mở khóa 24h bổ sung ảnh lỗi hiện trường UI-01"
        )
        confirm_modal.get_by_role("button", name="Mở khóa 24h").click()
        expect(
            page.get_by_text("Đã mở khóa chỉnh sửa thêm 24h cho phiếu báo cáo!").first
        ).to_be_visible()


def test_tc_ui_02_bm0402_casting_pour_group_and_cluster_calc(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-02: PX_DUC_1 lập báo cáo công nghệ đúc BM.KTCN.04.02 có Thùng rót chung (tự tính 30.0 kg/s)
    và chùm đúc 2x4 (= 8 SP), lưu và đối chiếu trên Sổ Tổng hợp báo cáo công nghệ đúc.
    """
    reporter_name = "Nguyễn Văn Đúc UI-02"
    heat_code = "ME-UI-1105"

    with open_role_page(browser_instance, "PX_DUC_1") as page:
        click_sidebar(page, "Báo cáo Ca sản xuất")
        expect(page.get_by_label("Ngày báo cáo")).to_be_visible()
        save_btn = page.get_by_role("button", name="Lưu báo cáo ca")
        expect(save_btn).to_be_visible()

        page.get_by_placeholder("Nhập họ tên người lập...").fill(reporter_name)

        page.get_by_role("button", name="Thêm thùng rót chung").click()
        pg_box = (
            page.locator("label", has_text="Mã thùng chung")
            .locator("../..")
            .first
        )
        pg_inputs = pg_box.locator("input")
        pg_inputs.nth(1).fill("0.50")
        pg_inputs.nth(2).fill("0.58")
        pg_inputs.nth(3).fill("1592")
        pg_inputs.nth(4).fill("480")
        pg_inputs.nth(5).fill("16")
        expect(pg_box.get_by_text("30.0 kg/s")).to_be_visible()

        cast_row = page.locator("table tbody tr").first
        cast_row.get_by_placeholder("Mã mẻ (VD: ME-1024-A)").fill(heat_code)
        pour_group_select = cast_row.locator('select[aria-label="Thùng rót chung"]')
        pour_group_select.select_option("THUNG-1")

        cluster_input = cast_row.locator('input[placeholder*="22x4"]')
        cluster_input.fill("2x4")
        expect(cast_row.get_by_text("8 SP")).to_be_visible()

        save_btn.click()
        banner = page.get_by_text("Đã lưu Báo cáo Đúc 1").first
        expect(banner).to_be_visible()
        assert "undefined" not in banner.inner_text()

        click_sidebar(page, "Sổ Báo cáo Chất lượng")
        bm0402_tab = page.get_by_role("tab", name="BM.04.02 · Công nghệ đúc")
        if bm0402_tab.is_visible():
            bm0402_tab.click()
        expect(page.get_by_text(reporter_name).first).to_be_visible()
        assert "NaN" not in page.locator("main").inner_text()

        page.get_by_role("button", name="Chi tiết từng SP").click()
        expect(page.get_by_text("THUNG-1").first).to_be_visible()
        expect(page.get_by_text(heat_code).first).to_be_visible()


# ==============================================================================
# MODULE 2: BÙ LƯƠNG KHOÁN HÀNG HỦY & HÀNG LỖI (TC-UI-03, TC-UI-04)
# ==============================================================================


def test_tc_ui_03_piecework_scrap_entry_and_kcs_verify(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-03: PHAN_XUONG thêm dòng Hàng Hủy bù công đoạn trên modal UI (tự tính thành tiền),
    sau đó PHONG_KSCL bấm Xác nhận nghiệm thu hiện trường.
    """
    serial_code = "VF-UI-SCRAP-01"

    with open_role_page(browser_instance, "PHAN_XUONG") as page:
        click_sidebar(page, "Khoán & Hàng hủy/Lỗi")
        page.locator("button").filter(has_text="Sổ hàng hủy bù công đoạn").first.click()
        page.get_by_role("button", name="Thêm dòng Hàng Hủy").click()

        dialog = page.get_by_role("dialog")
        expect(dialog).to_be_visible()
        prod_select = (
            dialog.locator("label", has_text="Sản phẩm").locator("..").locator("select")
        )
        expect(prod_select.locator("option").nth(1)).to_be_attached()
        prod_select.select_option(index=1)
        dialog.get_by_placeholder(
            "VD: Lõm đậu 9-10mm / Rỗ ngót chân đậu, sau hoàn thiện..."
        ).fill("Rỗ ngót chân đậu sâu sau cắt đậu UI-03")

        scrap_row = dialog.locator("table tbody tr").first
        scrap_row.get_by_placeholder("VD: VF0627004").fill(serial_code)
        num_inputs = scrap_row.locator('input[type="number"]')
        num_inputs.nth(0).fill("40")     # 40 kg
        num_inputs.nth(1).fill("80")     # 80% công đoạn
        num_inputs.nth(2).fill("15000")  # 15,000 đ/kg -> 480,000 đ

        dialog.get_by_role("button", name="Lưu vào Sổ kê khai").click()
        expect(dialog).to_be_hidden()
        expect(page.get_by_text(serial_code).first).to_be_visible()

    with open_role_page(browser_instance, "PHONG_KSCL") as page:
        click_sidebar(page, "Khoán & Hàng hủy/Lỗi")
        page.locator("button").filter(has_text="Sổ hàng hủy bù công đoạn").first.click()
        target_row = page.locator("table tbody tr").filter(has_text=serial_code).first
        expect(target_row).to_be_visible()
        target_row.get_by_role("button", name="Xác nhận").click()
        expect(page.get_by_text("KCS đã xác nhận 1 dòng hiện trường.")).to_be_visible()
        target_row.locator('button[aria-label^="Thao tác dòng"]').click()
        expect(page.get_by_role("menuitem", name="Mở khóa KCS")).to_be_visible()
        page.keyboard.press("Escape")


def test_tc_ui_04_piecework_rework_sheet_return_and_3tier_approval(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-04: PHAN_XUONG thêm dòng Hàng Lỗi xử lý thêm -> PHONG_KSCL xác nhận -> PHAN_XUONG gom lập
    Phiếu tổng hợp & gửi duyệt -> PHONG_KSCL Trả lại (RETURNED) -> PHAN_XUONG gửi lại ->
    PHONG_KSCL duyệt đạt -> GIAM_DOC_KY_THUAT phê duyệt khóa sổ (APPROVED).
    """
    rework_cause = "Mài hàn đắp bavia rãnh lắp ghép UI-04"

    with open_role_page(browser_instance, "PHAN_XUONG") as page:
        click_sidebar(page, "Khoán & Hàng hủy/Lỗi")
        page.locator("button").filter(has_text="Sổ hàng lỗi và xử lý phát sinh").first.click()
        page.get_by_role("button", name="Thêm dòng Hàng Lỗi").click()

        dialog = page.get_by_role("dialog")
        expect(dialog).to_be_visible()
        prod_select = (
            dialog.locator("label", has_text="Sản phẩm").locator("..").locator("select")
        )
        expect(prod_select.locator("option").nth(1)).to_be_attached()
        prod_select.select_option(index=1)
        dialog.get_by_placeholder(
            "VD: Lõm đậu 9-10mm / Rỗ ngót chân đậu, sau hoàn thiện..."
        ).fill(rework_cause)

        rework_qty_input = (
            dialog.locator("label", has_text="Số lượng chi tiết")
            .locator("..")
            .locator('input[type="number"]')
        )
        rework_qty_input.fill("4")
        dialog.get_by_placeholder("VD: 2.5").fill("3.5")
        dialog.get_by_placeholder("Hàn đắp, mài, nắn...").fill("Hàn TIG + mài khuôn UI-04")

        dialog.get_by_role("button", name="Lưu vào Sổ kê khai").click()
        expect(dialog).to_be_hidden()
        expect(page.get_by_text(rework_cause).first).to_be_visible()

    with open_role_page(browser_instance, "PHONG_KSCL") as page:
        click_sidebar(page, "Khoán & Hàng hủy/Lỗi")
        page.locator("button").filter(has_text="Sổ hàng lỗi và xử lý phát sinh").first.click()
        rw_row = page.locator("table tbody tr").filter(has_text=rework_cause).first
        expect(rw_row).to_be_visible()
        rw_row.get_by_role("button", name="Xác nhận").click()
        rw_row.locator('button[aria-label^="Thao tác dòng"]').click()
        expect(page.get_by_role("menuitem", name="Mở khóa KCS")).to_be_visible()
        page.keyboard.press("Escape")

    sheet_code = ""
    with open_role_page(browser_instance, "PHAN_XUONG") as page:
        click_sidebar(page, "Khoán & Hàng hủy/Lỗi")
        page.locator("button").filter(has_text="Phiếu tổng hợp trình duyệt").first.click()
        page.locator("button").filter(has_text="Lập Phiếu Tổng hợp mới").first.click()

        create_modal = page.get_by_role("dialog")
        expect(create_modal).to_be_visible()
        create_modal.get_by_placeholder("VD: Bàn giao phôi hồi liệu đợt 1 + 2...").fill(
            "Đợt nghiệm thu UI E2E tháng 11"
        )
        create_modal.get_by_role("button", name="Tạo Phiếu Tổng hợp").click()

        detail_modal = page.get_by_role("dialog")
        expect(
            detail_modal.get_by_role("button", name="Gửi Phòng KSCL thẩm tra")
        ).to_be_visible()
        sheet_code = detail_modal.locator("span.font-mono").first.inner_text().strip()
        assert sheet_code.startswith("LK-"), f"Mã phiếu không hợp lệ: {sheet_code}"

        detail_modal.get_by_role("button", name="Gửi Phòng KSCL thẩm tra").click()
        expect(detail_modal.get_by_text("Chờ P.KSCL thẩm tra")).to_be_visible()

    with open_role_page(browser_instance, "PHONG_KSCL") as page:
        click_sidebar(page, "Khoán & Hàng hủy/Lỗi")
        page.locator("button").filter(has_text="Phiếu tổng hợp trình duyệt").first.click()
        row = page.locator("table tbody tr").filter(has_text=sheet_code).first
        row.get_by_role("button", name="Xem").click()

        detail_modal = page.get_by_role("dialog")
        detail_modal.get_by_role("button", name="Trả lại").click()
        confirm_modal = page.get_by_role("dialog").last
        confirm_modal.get_by_placeholder(
            "Nhập lý do chi tiết (tối thiểu 5 ký tự)..."
        ).fill("Đề nghị phân xưởng đối chiếu lại biên bản bàn giao phôi UI-04")
        confirm_modal.get_by_role("button", name="Xác nhận trả lại").click()
        expect(detail_modal.get_by_text("Trả lại chỉnh sửa")).to_be_visible()

    with open_role_page(browser_instance, "PHAN_XUONG") as page:
        click_sidebar(page, "Khoán & Hàng hủy/Lỗi")
        page.locator("button").filter(has_text="Phiếu tổng hợp trình duyệt").first.click()
        row = page.locator("table tbody tr").filter(has_text=sheet_code).first
        expect(row.get_by_text("Trả lại chỉnh sửa")).to_be_visible()
        row.get_by_role("button", name="Xem").click()

        detail_modal = page.get_by_role("dialog")
        detail_modal.get_by_role("button", name="Gửi Phòng KSCL thẩm tra").click()
        expect(detail_modal.get_by_text("Chờ P.KSCL thẩm tra")).to_be_visible()

    with open_role_page(browser_instance, "PHONG_KSCL") as page:
        click_sidebar(page, "Khoán & Hàng hủy/Lỗi")
        page.locator("button").filter(has_text="Phiếu tổng hợp trình duyệt").first.click()
        row = page.locator("table tbody tr").filter(has_text=sheet_code).first
        row.get_by_role("button", name="Xem").click()

        detail_modal = page.get_by_role("dialog")
        detail_modal.get_by_placeholder(
            "Ghi chú nhanh / Lý do trả lại..."
        ).fill("Đã kiểm tra đủ chứng từ hiện trường UI-04")
        detail_modal.get_by_role("button", name="KSCL Thẩm tra Đạt → Trình GĐKT").click()
        close_btn = detail_modal.locator('button[title="Đóng"]')
        if close_btn.is_visible():
            close_btn.click()
        expect(
            page.locator("table tbody tr").filter(has_text=sheet_code).first.get_by_text("Chờ GĐKT phê duyệt")
        ).to_be_visible()

    with open_role_page(browser_instance, "GIAM_DOC_KY_THUAT") as page:
        click_sidebar(page, "Khoán & Hàng hủy/Lỗi")
        page.locator("button").filter(has_text="Phiếu tổng hợp trình duyệt").first.click()
        row = page.locator("table tbody tr").filter(has_text=sheet_code).first
        row.get_by_role("button", name="Xem").click()

        detail_modal = page.get_by_role("dialog")
        detail_modal.get_by_placeholder(
            "Ghi chú nhanh / Lý do trả lại..."
        ).fill("Đồng ý quyết toán bổ sung lương khoán UI-04")
        detail_modal.get_by_role("button", name="Duyệt & Mở phiếu kế tiếp").click()
        close_btn = detail_modal.locator('button[title="Đóng"]')
        if close_btn.is_visible():
            close_btn.click()
        expect(
            page.locator("table tbody tr").filter(has_text=sheet_code).first.get_by_text("Đã phê duyệt (GĐKT)")
        ).to_be_visible()


# ==============================================================================
# MODULE 3: KHIẾU NẠI KHÁCH HÀNG & KPH 6 BƯỚC KHÉP KÍN (TC-UI-05, TC-UI-06)
# ==============================================================================


def test_tc_ui_05_customer_complaint_spawn_kph_ticket(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-05: KY_SU_NCCN ghi nhận Khiếu nại khách hàng mới trên UI rồi bấm 'Kế thừa lập KPH'
    để tự động sinh Hồ sơ KPH liên kết.
    """
    complaint_desc = "Khách hàng phản ánh rỗ khí bề mặt mặt bích gia công tinh UI-05"

    with open_role_page(browser_instance, "KY_SU_NCCN") as page:
        click_sidebar(page, "Họp CN & Hồ sơ KPH")
        page.locator("button").filter(has_text="Khiếu nại khách hàng").first.click()
        page.get_by_role("button", name="Ghi nhận khiếu nại mới").click()

        form = page.locator("form").first
        selects = form.locator("select")
        selects.nth(0).select_option(index=1)
        selects.nth(1).select_option(index=1)
        form.get_by_placeholder("VD: 12").fill("6")
        form.locator(
            'textarea[placeholder*="Ghi rõ hiện tượng lỗi khách hàng phản ánh"]'
        ).fill(complaint_desc)
        form.get_by_role("button", name="Lưu khiếu nại").click()

        complaint_row = page.locator("table tbody tr").filter(has_text=complaint_desc).first
        expect(complaint_row).to_be_visible()
        complaint_row.get_by_role("button", name="Kế thừa lập KPH").click()

        expect(page.locator("#kph-step-2")).to_be_visible()
        expect(page.get_by_text(complaint_desc).first).to_be_visible()


def test_tc_ui_06_internal_kph_6step_closed_loop_to_kb(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-06: KY_SU_NCCN mở mới Hồ sơ KPH nội bộ và điền trọn vẹn Bước 1 -> Bước 5 trên UI,
    sau đó GIAM_DOC_KY_THUAT phê duyệt Bước 6 nạp chính thức vào Kho Tri Thức.
    """
    context_text = "Tỷ lệ rỗ khí chân đậu tăng cao trên lô đúc ca đêm UI-06"
    ticket_code = ""

    with open_role_page(browser_instance, "KY_SU_NCCN") as page:
        click_sidebar(page, "Họp CN & Hồ sơ KPH")
        page.locator("button").filter(has_text="Hồ sơ KPH").first.click()
        page.get_by_role("button", name="Mở Hồ sơ KPH mới").click()

        open_form = page.locator("form").first
        open_form.locator("select").nth(0).select_option("AUDIT")
        open_form.locator("select").nth(1).select_option(index=3)
        open_form.locator("select").nth(2).select_option(index=6)
        open_form.get_by_placeholder("Để trống để tự cộng từ báo cáo").fill("8")
        open_form.get_by_placeholder("Tự lấy mã mẻ hoặc nhập PO...").fill("ME-UI-KPH-06")
        open_form.locator("textarea").first.fill(context_text)
        open_form.get_by_role("button", name="Tạo & Mở Chi tiết Hồ sơ KPH").click()

        # Bước 1 -> Xác nhận sang Bước 2 và chờ reload hoàn tất
        step1 = page.locator("#kph-step-1")
        expect(step1).to_be_visible()
        confirm_step1_btn = step1.get_by_role(
            "button", name="Xác nhận thông tin Bước 1"
        )
        if confirm_step1_btn.is_visible():
            confirm_step1_btn.click()

        # Bước 2: Lập Bản dự thảo NCCN
        step2 = page.locator("#kph-step-2")
        expect(step2.get_by_text("Đang triển khai (Bước 2/6)")).to_be_visible()
        ticket_code = (
            page.locator("span.font-mono")
            .filter(has_text="KPH-")
            .first.inner_text()
            .strip()
        )
        assert ticket_code.startswith("KPH-"), f"Mã KPH không hợp lệ: {ticket_code}"
        step2.locator('textarea[placeholder*="VD: Rỗ khí chân không cục bộ"]').fill(
            "Rỗ khí dưới da vùng cổ đậu do thoát khí kém UI-06"
        )
        step2.locator('textarea[placeholder*="VD: Keo dán mép bích dày"]').fill(
            "Độ ẩm lớp sơn khuôn vượt 0.8% khi lắp hộp cát UI-06"
        )
        step2.locator('textarea[placeholder*="VD: Khoanh vùng mài mở rỗ"]').fill(
            "Chiếu MT 100%, mài mở rỗ và hàn phục hồi theo WPS-04"
        )
        step2.locator('textarea[placeholder*="VD: Giảm lượng keo mép bích"]').fill(
            "Tăng thời gian sấy khuôn lên 4.5 giờ ở 65°C trước khi ráp"
        )
        step2.get_by_role(
            "button", name="Lưu Bản Dự thảo NCCN → Chuyển sang Bước 3"
        ).click()

        # Bước 3: Phê duyệt Nguyên nhân & BPKP (chờ reload xong Bước 2 -> Bước 3)
        step3 = page.locator("#kph-step-3")
        expect(step3.get_by_text("Đang triển khai (Bước 3/6)")).to_be_visible()
        pull_draft_btn = step3.get_by_role(
            "button", name="Đồng bộ lại từ Bước 2"
        )
        if pull_draft_btn.is_visible():
            pull_draft_btn.click()
        step3.get_by_role("button", name="Phê duyệt & Chuyển sang Bước 4").click()

        # Bước 4: Đánh giá hiệu quả đối chứng
        step4 = page.locator("#kph-step-4")
        expect(step4.get_by_text("Đang triển khai (Bước 4/6)")).to_be_visible()
        step4.locator('textarea[placeholder*="Ghi chú kết quả kiểm tra thực tế"]').fill(
            "Theo dõi 3 mẻ liên tiếp (90 sản phẩm) đạt 100%, không tái phát rỗ khí UI-06."
        )
        step4.get_by_role(
            "button", name="✓ Đạt hiệu quả (Đủ điều kiện sang Bước 5)"
        ).click()

        # Bước 5: Đóng hồ sơ & Trình duyệt Bài học sang Bước 6
        step5 = page.locator("#kph-step-5")
        expect(step5.get_by_text("Đang triển khai (Bước 5/6)")).to_be_visible()
        step5.locator('textarea[placeholder*="Nguyên nhân gốc đã được chứng minh"]').fill(
            "Độ ẩm lớp sơn Zircon còn dư gây phản ứng khí tại cổ đậu UI-06"
        )
        step5.locator('textarea[placeholder*="Giải pháp thành công áp dụng ổn định"]').fill(
            "Chuẩn hóa sấy buồng 65°C tối thiểu 4.5 giờ và đo ẩm < 0.3% trước rót"
        )
        step5.get_by_placeholder("VD: 35.0").fill("18.5")
        step5.get_by_placeholder("VD: 1.5").fill("0.5")
        step5.get_by_role(
            "button", name="Lập Báo cáo PDF & Gửi Bài học sang Bước 6 chờ duyệt"
        ).click()

        expect(
            page.locator("#kph-step-6").get_by_text("Đang triển khai (Bước 6/6)")
        ).to_be_visible()

    with open_role_page(browser_instance, "GIAM_DOC_KY_THUAT") as page:
        click_sidebar(page, "Họp CN & Hồ sơ KPH")
        page.locator("button").filter(has_text="Hồ sơ KPH").first.click()
        ticket_btn = page.get_by_role("button", name=ticket_code).first
        expect(ticket_btn).to_be_visible()
        ticket_btn.click()

        step6 = page.locator("#kph-step-6")
        expect(step6).to_be_visible()
        step6.get_by_role(
            "button", name="✓ Phê duyệt & Chuyển chính thức vào Kho Tri Thức"
        ).click()
        expect(
            page.get_by_text("Đã phê duyệt chính thức Thẻ bài học").first
        ).to_be_visible()


# ==============================================================================
# MODULE 4: DỰ ÁN & BÁO CÁO CHƯƠNG TRÌNH CẢI TIẾN KAIZEN (TC-UI-07, TC-UI-08)
# ==============================================================================


def test_tc_ui_07_kaizen_project_task_and_bgd_approval(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-07: KY_SU_NCCN tạo Dự án Cải tiến mới, mở chi tiết thêm Công việc (Task) và tích Hoàn thành;
    sau đó BAN_GIAM_DOC bấm Phê duyệt Hoàn thành dự án trên UI.
    """
    project_name = "Dự án UI Giảm rỗ xỉ cổ đậu LFC 2026"

    with open_role_page(browser_instance, "KY_SU_NCCN") as page:
        click_sidebar(page, "Dự án Cải tiến")
        page.get_by_role("button", name="+ Tạo Dự án mới").click()

        modal = page.locator("form").last
        modal.locator('input[placeholder*="VD: Cải tiến giảm rỗ khí"]').fill(project_name)
        modal.get_by_placeholder("Họ tên người phụ trách *").fill("KS. Nguyễn Cải Tiến UI")
        modal.locator("select").first.select_option("IN_PROGRESS")
        modal.locator("textarea").first.fill(
            "Nghiên cứu bố trí lọc gốm 10ppi tại cốc rót giảm cuốn xỉ đầu dòng."
        )
        modal.get_by_role("button", name="Tạo Dự án").click()

        # Nhấn vào tiêu đề chính xác trên thẻ Kanban (tránh bấm nhầm vào banner thông báo)
        card_title = page.get_by_text(project_name, exact=True).first
        expect(card_title).to_be_visible()
        card_title.click()

        task_input = page.get_by_placeholder("Tên công việc / task cần thực hiện *")
        expect(task_input).to_be_visible()
        task_input.fill("Thiết kế hốc đặt lọc gốm 50x50x22mm")
        page.get_by_placeholder("Người thực hiện").fill("KS. Nam")
        page.get_by_role("button", name="+ Thêm").click()

        expect(page.get_by_text("Thiết kế hốc đặt lọc gốm 50x50x22mm")).to_be_visible()
        toggle_task_btn = page.locator(
            'button[title="Chuyển trạng thái Đang triển khai / Hoàn thành"]'
        ).first
        toggle_task_btn.click()
        expect(page.get_by_text("1/1 hoàn thành").first).to_be_visible()

    with open_role_page(browser_instance, "BAN_GIAM_DOC") as page:
        click_sidebar(page, "Dự án Cải tiến")
        card_title = page.get_by_text(project_name, exact=True).first
        expect(card_title).to_be_visible()
        approve_btn = (
            page.locator("div")
            .filter(has=card_title)
            .get_by_role("button", name="Phê duyệt Hoàn thành")
            .last
        )
        approve_btn.click()
        confirm_modal = page.get_by_role("dialog")
        expect(confirm_modal).to_be_visible()
        confirm_modal.get_by_role("button", name="Duyệt Hoàn thành").click()
        expect(page.get_by_text("✓ Duyệt bởi:").first).to_be_visible()


def test_tc_ui_08_kaizen_report_attachment_approval_and_vectorize(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-08: KY_SU_NCCN lập Báo cáo Dự án kèm file đính kèm Markdown -> BAN_GIAM_DOC duyệt Hoàn thành
    -> KY_SU_NCCN bấm Vector hóa Tri thức đưa báo cáo vào Kho Tri Thức.
    """
    report_title = "Báo cáo nghiệm thu lọc gốm 10ppi UI-08"

    with open_role_page(browser_instance, "KY_SU_NCCN") as page:
        click_sidebar(page, "Dự án Cải tiến")
        page.locator("button").filter(has_text="Quản lý Báo cáo Dự án").first.click()
        page.get_by_role("button", name="+ Báo cáo Dự án").click()

        form = page.locator("form").last
        form.locator("select").first.select_option(index=1)
        form.locator('input[placeholder*="VD: Báo cáo kết quả đúc thử"]').fill(report_title)
        form.locator('textarea[placeholder*="Nhập nội dung báo cáo tự do"]').fill(
            "## Kết quả đúc thử 50 phôi\n- Giảm tỷ lệ rỗ xỉ từ 6.2% xuống 0.4%.\n- Thông số ổn định."
        )
        form.locator('input[type="file"]').set_input_files(
            {
                "name": "bien_ban_duc_thu_ui08.md",
                "mimeType": "text/markdown",
                "buffer": "# Biên bản đúc thử lọc gốm UI-08\nĐạt 100% yêu cầu UT/MT.".encode(
                    "utf-8"
                ),
            }
        )
        form.get_by_role("button", name="Lưu Báo cáo (Chờ duyệt)").click()

        expect(page.get_by_text(report_title, exact=True).first).to_be_visible()

    with open_role_page(browser_instance, "BAN_GIAM_DOC") as page:
        click_sidebar(page, "Dự án Cải tiến")
        page.locator("button").filter(has_text="Quản lý Báo cáo Dự án").first.click()
        rep_row = page.locator("table tbody tr").filter(has_text=report_title).first
        rep_row.locator('button[aria-label^="Thao tác báo cáo"]').click()
        page.get_by_role("menuitem", name="Duyệt Hoàn thành").click()
        confirm_modal = page.get_by_role("dialog")
        expect(confirm_modal).to_be_visible()
        confirm_modal.get_by_role("button", name="Duyệt Hoàn thành").click()
        expect(page.get_by_text("sang Hoàn thành").first).to_be_visible()

    with open_role_page(browser_instance, "KY_SU_NCCN") as page:
        click_sidebar(page, "Dự án Cải tiến")
        page.locator("button").filter(has_text="Quản lý Báo cáo Dự án").first.click()
        rep_row = page.locator("table tbody tr").filter(has_text=report_title).first
        rep_row.locator('button[aria-label^="Thao tác báo cáo"]').click()
        vec_item = page.get_by_role("menuitem", name="Vector hóa Tri thức")
        expect(vec_item).to_be_visible()
        vec_item.click()
        expect(
            page.get_by_text("Đã chuyển Vector hóa báo cáo").first
        ).to_be_visible()


# ==============================================================================
# MODULE 5: KHO TRI THỨC CÔNG NGHỆ, ONTOLOGY & AI GOVERNANCE (TC-UI-09, TC-UI-10)
# ==============================================================================


def test_tc_ui_09_kb_lesson_card_upload_doc_and_hybrid_search(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-09: QT_DU_LIEU_NCCN ghi Thẻ bài học kinh nghiệm mới, tải lên tài liệu SOP (.md) vào Kho Tri Thức
    và thực hiện Tìm lai (Vector) kiểm chứng kết quả trả về.
    """
    lesson_title = "Chống cháy cát góc R thân van cầu UI-09"
    doc_title = "Quy trình sơn khuôn Zircon hai lớp UI-09"

    with open_role_page(browser_instance, "QT_DU_LIEU_NCCN") as page:
        click_sidebar(page, "Kho Tri thức & AI")

        # 1. Ghi thẻ bài học
        page.get_by_role("button", name="Ghi thẻ bài học").click()
        lesson_form = page.locator("form").first
        lesson_form.locator('input[placeholder*="VD: Chống sập khuôn"]').fill(lesson_title)
        lesson_form.get_by_placeholder("Mô tả triệu chứng thực tế...").fill(
            "Cháy cát bám chặt tại góc lượn R12 dưới rãnh dẫn."
        )
        lesson_form.get_by_placeholder("Cơ chế gây lỗi...").fill(
            "Nhiệt tập trung cục bộ làm xuyên thấu lớp sơn Baume thấp."
        )
        lesson_form.get_by_placeholder("Thông số / thao tác xử lý hiệu quả...").fill(
            "Quét 2 lớp sơn Zircon 68 Baume, sấy khô từng lớp trước khi rót."
        )
        lesson_form.get_by_role("button", name="Lưu Thẻ Bài Học").click()
        expect(page.get_by_text(lesson_title).first).to_be_visible()

        # 2. Nạp tài liệu file .md ở chế độ SOP (Bậc 2 - Sẵn sàng tra cứu ngay)
        page.get_by_role("button", name="Nạp tài liệu").click()
        upload_form = page.locator("form").first
        upload_form.locator("select").first.select_option("SOP")
        upload_form.locator('input[type="file"]').set_input_files(
            {
                "name": "sop_zircon_ui_09.md",
                "mimeType": "text/markdown",
                "buffer": (
                    "# Quy trình sơn khuôn Zircon UI-09\n"
                    "Kiểm soát tỷ trọng sơn Zircon 65-68 Baume cho thép đúc chịu áp."
                ).encode("utf-8"),
            }
        )
        upload_form.get_by_placeholder("Để trống = lấy tên file").fill(doc_title)
        upload_form.get_by_placeholder("VD: SOP-KSCL-02, RD-2026-05").fill("SOP-UI-09")
        upload_form.get_by_role("button", name="Tải lên & Nạp Kho Tri Thức").click()
        expect(page.get_by_text(doc_title).first).to_be_visible()

        # 3. Tìm kiếm lai (Hybrid Vector Search)
        search_box = page.locator(
            'input[placeholder*="Nhập từ khóa tra cứu tài liệu"]'
        ).first
        search_box.fill("Zircon UI-09")
        page.get_by_role("button", name="Tìm lai (Vector)").click()
        expect(page.get_by_text(doc_title).first).to_be_visible()


def test_tc_ui_10_ontology_rule_ai_advisor_and_budget_governance(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-10: QT_DU_LIEU_NCCN tra cứu Kho Tri thức & thêm mới Luật Ontology;
    sau đó ADMIN mở tab Ngân Sách AI cập nhật ngưỡng cảnh báo ngân sách.
    """
    rule_code = "UI_SLAG_TRAP_10"

    with open_role_page(browser_instance, "QT_DU_LIEU_NCCN") as page:
        click_sidebar(page, "Kho Tri thức & AI")

        # 1. Tra cứu Hybrid Search trực tiếp trên UI
        search_box = page.locator(
            'input[placeholder*="Nhập từ khóa tra cứu tài liệu"]'
        ).first
        search_box.fill("SCW480")
        page.get_by_role("button", name="Tìm lai (Vector)").click()

        # 2. Thêm Luật Ontology Luyện kim
        page.locator("button").filter(
            has_text="Hồ Sơ Nền Nhà Máy & Ontology"
        ).first.click()
        page.get_by_role("button", name="Thêm luật Ontology").click()

        ont_form = page.locator("form").first
        ont_form.get_by_placeholder("VD: LFC_CARBON_DEFECT").fill(rule_code)
        ont_form.get_by_placeholder("Tên kỹ thuật chuẩn...").fill(
            "Bẫy xỉ rãnh dẫn LFC kèm lọc gốm UI-10"
        )
        ont_form.get_by_placeholder("VD: LUSTROUS_CARBON").fill("SLAG_INCLUSION")
        ont_form.get_by_placeholder("VD: nhăn da voi, muội đen xốp").fill(
            "xỉ đen cổ rót, bọt xỉ bề mặt"
        )
        ont_form.get_by_placeholder("VD: foam_density_kgm3, pour_temp_c").fill(
            "pour_temp_c, ceramic_filter_ppi"
        )
        ont_form.get_by_placeholder(
            "Gợi ý bước kiểm tra nhanh trên dây chuyền..."
        ).fill("Đặt lọc gốm 10ppi kết hợp bậc chắn xỉ đầu rãnh dẫn để tách xỉ nổi.")
        ont_form.get_by_role("button", name="Lưu vào Ma Trận Ontology").click()
        expect(page.get_by_text(rule_code).first).to_be_visible()

    with open_role_page(browser_instance, "ADMIN") as page:
        click_sidebar(page, "Kho Tri thức & AI")
        page.locator("button").filter(has_text="Ngân Sách AI").first.click()
        cfg_btn = page.get_by_role("button", name="Cấu hình API & Ngân sách")
        if cfg_btn.is_visible():
            cfg_btn.click()

        save_cfg_btn = page.get_by_role(
            "button", name="Lưu Cấu Hình AI & Hạn Mức Ngân Sách"
        )
        expect(save_cfg_btn).to_be_visible()
        budget_form = save_cfg_btn.locator("xpath=ancestor::form[1]")
        num_fields = budget_form.locator('input[type="number"]')
        if num_fields.count() >= 3:
            # Thứ tự trong form: Trần ngân sách (300), Cảnh báo (195), Ép Flash (245) hoặc ngược lại — đọc giá trị mặc định để điền chuẩn
            vals = [num_fields.nth(i).input_value() for i in range(3)]
            for i, v in enumerate(vals):
                if v.startswith("200"):
                    num_fields.nth(i).fill("195")
                elif v.startswith("270"):
                    num_fields.nth(i).fill("245")
                elif v.startswith("300"):
                    num_fields.nth(i).fill("300")
        save_cfg_btn.click()
        expect(page.get_by_text("Cảnh báo 195 USD").first).to_be_visible()


# ==============================================================================
# MODULE 6: DANH MỤC CHUẨN NCCN, ĐỀ XUẤT SP & QUANG PHỔ MÁC THÉP (TC-UI-11, TC-UI-12)
# ==============================================================================


def test_tc_ui_11_propose_product_create_customer_and_approve_catalog(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-11: PHAN_XUONG bấm 'Đề xuất SP mới' gửi đề xuất từ giao diện xưởng ->
    QT_DU_LIEU_NCCN tạo Khách hàng mới 'UIV', sau đó duyệt đề xuất sinh mã chuẩn và gắn link Google Drive Hồ sơ KT.
    """
    proposed_name = "Thân van bi cao áp UI-11"
    customer_name = "Công ty TNHH Cơ khí UI Việt"
    customer_code = "UIV"

    with open_role_page(browser_instance, "PHAN_XUONG") as page:
        click_sidebar(page, "Báo cáo Ca sản xuất")
        page.get_by_role("button", name="Thao tác khác").click()
        page.get_by_role("button", name="+ Đề xuất SP mới").click()
        page.get_by_placeholder("VD: Ishizue 500-1200").fill(proposed_name)
        page.get_by_placeholder("VD: SCW480").fill("WCB")
        page.get_by_placeholder("Khách hàng / số lượng lô đầu...").fill(
            "Đơn hàng mẫu 30 cái cho khách UIV"
        )
        page.get_by_role("button", name="Gửi đề xuất").click()
        expect(page.get_by_text("Đã gửi đề xuất").first).to_be_visible()

    with open_role_page(browser_instance, "QT_DU_LIEU_NCCN") as page:
        click_sidebar(page, "Danh mục Chuẩn NCCN")

        # 1. Tạo Khách hàng mới qua form mở rộng trực tiếp
        page.locator("button").filter(has_text="Khách hàng").first.click()
        page.get_by_role("button", name="Thêm khách hàng").click()
        page.get_by_placeholder("VD: Nguyễn Văn Anh").fill(customer_name)
        page.get_by_placeholder("VD: WW / 0NVA").fill(customer_code)
        page.get_by_role("button", name="Lưu khách hàng").click()
        expect(page.get_by_text(customer_code, exact=True).first).to_be_visible()

        # 2. Quay về tab Sản phẩm & duyệt đề xuất của xưởng
        page.locator("button").filter(has_text="Sản phẩm & Hồ sơ KT").first.click()
        page.locator("button").filter(has_text="Xem & Duyệt đề xuất").first.click()

        target_bar = (
            page.locator("div")
            .filter(has_text="Chọn Khách hàng & Nhóm SP đích để duyệt sinh mã:")
            .last
        )
        target_bar.locator("select").nth(0).select_option(
            label=f"{customer_code} — {customer_name}"
        )

        prop_card = (
            page.locator("div")
            .filter(has_text=proposed_name)
            .filter(has=page.get_by_role("button", name="Duyệt & Sinh Mã chuẩn"))
            .last
        )
        prop_card.get_by_role("button", name="Duyệt & Sinh Mã chuẩn").click()

        # Modal cập nhật sản phẩm tự mở để dán link Google Drive bắt buộc
        drive_input = page.locator(
            'input[placeholder*="https://drive.google.com/drive/folders/"]'
        ).first
        expect(drive_input).to_be_visible()
        drive_input.fill("https://drive.google.com/drive/folders/1QaUiCatalogFolder11")
        page.get_by_role("button", name="Lưu thay đổi").click()
        expect(drive_input).to_be_hidden()
        expect(page.get_by_text(proposed_name).first).to_be_visible()


def test_tc_ui_12_product_dossier_and_spectrometer_grade_match(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-12: KY_SU_NCCN mở Hồ sơ Kỹ thuật sản phẩm kiểm tra, sau đó sang tab Vật liệu & Mác thép
    nhập thành phần hóa học (%C, %Si, %Mn, %Cr) để chạy Đối sánh Quang phổ Lò nấu.
    """
    with open_role_page(browser_instance, "KY_SU_NCCN") as page:
        click_sidebar(page, "Danh mục Chuẩn NCCN")

        open_dossier_btn = page.locator('button[title="Mở Hồ sơ Kỹ thuật SP"]').first
        expect(open_dossier_btn).to_be_visible()
        open_dossier_btn.click()
        back_btn = page.locator("button").filter(has_text="Quay lại").first
        expect(back_btn).to_be_visible()
        back_btn.click()

        page.locator("button").filter(has_text="Vật liệu & Mác thép").first.click()
        page.locator("button").filter(
            has_text="Đối sánh Quang phổ Lò nấu"
        ).first.click()

        match_btn = page.get_by_role("button", name="Đối sánh mẫu quang phổ")
        expect(match_btn).to_be_visible()

        spec_inputs = page.locator('input[placeholder="—"]')
        spec_inputs.nth(0).fill("0.22")  # %C
        spec_inputs.nth(1).fill("0.45")  # %Si
        spec_inputs.nth(2).fill("0.78")  # %Mn
        if spec_inputs.count() > 5:
            spec_inputs.nth(5).fill("0.12")  # %Cr
        match_btn.click()

        expect(page.get_by_text("Đã quét").first).to_be_visible()


# ==============================================================================
# MODULE 7: ĐĂNG NHẬP THẬT, CẤP TÀI KHOẢN & MA TRẬN RBAC (TC-UI-13) + SQL (TC-UI-14)
# ==============================================================================


def test_tc_ui_13_login_form_rbac_user_matrix_toggle_and_reset(
    ensure_auth_states: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    TC-UI-13: Đăng xuất về màn hình Đăng nhập thật (#vico-login-email), đăng nhập bằng admin@vico.vn,
    vào Phân quyền & Nhật ký tạo tài khoản mới, bật/tắt 1 ô quyền kiểm tra Audit Log, rồi bấm
    Khôi phục mặc định để trả ma trận RBAC về đúng chuẩn Oracle.
    """
    new_user_email = "kcs.ui.e2e@vico.vn"
    new_user_name = "KCS Kiểm Thử UI-13"

    with open_role_page(browser_instance, role_key=None) as page:
        logout_btn = page.get_by_role("button", name="Đăng xuất hệ thống")
        if logout_btn.is_visible():
            logout_btn.click()

        login_input = page.locator("#vico-login-email")
        expect(login_input).to_be_visible()
        login_input.fill("admin@vico.vn")
        page.locator("#vico-login-password").fill("Vico@2026")
        page.get_by_role("button", name="Đăng nhập VICO QMS").click()

        expect(page.locator("aside")).to_be_visible()
        click_sidebar(page, "Quản trị Hệ thống")

        # 1. Cấp tài khoản mới qua form UI
        page.get_by_placeholder("VD: duc2@vico.vn hoặc gmail").fill(new_user_email)
        page.get_by_placeholder("VD: Tài khoản PX Đúc 2").fill(new_user_name)
        page.get_by_role("button", name="+ Cấp quyền Tài khoản").click()
        expect(page.get_by_text(new_user_email).first).to_be_visible()

        # 2. Bật/tắt 1 quyền trên ma trận và chờ API ghi nhận Audit Log
        toggleable_cell = (
            page.locator("table")
            .first.locator("tbody button:not([disabled])")
            .first
        )
        with page.expect_response(lambda r: "/api/rbac/matrix" in r.url and r.status == 200):
            toggleable_cell.click()

        # 3. Khôi phục ma trận phân quyền mặc định để bảo toàn trạng thái chuẩn Oracle
        page.get_by_role("button", name="Khôi phục mặc định").click()
        confirm_modal = page.get_by_role("dialog")
        expect(confirm_modal).to_be_visible()
        confirm_modal.get_by_placeholder(
            "VD: Đặt lại phân quyền chuẩn sau đợt kiểm tra nội bộ..."
        ).fill("Khôi phục phân quyền chuẩn sau kiểm thử E2E UI-13")
        with page.expect_response(
            lambda r: "/api/rbac/reset-defaults" in r.url and r.status == 200
        ):
            confirm_modal.get_by_role("button", name="Khôi phục mặc định").click()

        expect(page.locator("table").last.get_by_text("admin@vico.vn").first).to_be_visible()


def test_tc_ui_14_verify_database_persisted_deltas() -> None:
    """
    TC-UI-14: Đối soát trực tiếp cơ sở dữ liệu PostgreSQL qms_test (:5434) so với bản gốc qms_test_tpl
    để chứng minh cả 7 phân hệ đều đã sinh bản ghi thực sự từ thao tác điền form trên trình duyệt.
    """
    tracked_tables = [
        "daily_reports",
        "report_lines",
        "report_defect_rows",
        "attachments",
        "pour_groups",
        "piecework_entries",
        "piecework_claim_sheets",
        "customer_complaints",
        "defect_tickets",
        "recommendation_versions",
        "kaizen_projects",
        "kaizen_tasks",
        "kaizen_report_documents",
        "knowledge_entries",
        "foundry_ontology_rules",
        "customers",
        "products",
        "users",
        "audit_logs",
    ]

    baseline = _query_table_counts(QA_TPL_DSN, tracked_tables)
    actual = _query_table_counts(QA_DB_DSN, tracked_tables)

    missing_growth = [
        f"{tbl} (tpl={baseline[tbl]} -> now={actual[tbl]})"
        for tbl in tracked_tables
        if actual[tbl] <= baseline[tbl]
    ]
    assert not missing_growth, (
        "Các bảng chưa ghi nhận dữ liệu mới từ thao tác điền form UI: "
        + ", ".join(missing_growth)
    )

    conn = psycopg2.connect(QA_DB_DSN)
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT warn_threshold_usd FROM ai_provider_configs LIMIT 1;")
            row = cur.fetchone()
            assert row is not None and float(row[0]) == 195.0, (
                f"Cấu hình ngưỡng cảnh báo AI chưa lưu từ UI: {row}"
            )
    finally:
        conn.close()
