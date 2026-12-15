"""
VICO QMS — Kiểm thử Smoke 7 Vai trò & Luồng Nghiệp vụ E2E Liên Vai trò
Chạy trên stack độc lập qms-qa (Frontend :4173, Backend :8001).
"""
from __future__ import annotations

from datetime import date
import os
from pathlib import Path
from typing import Iterator

import httpx
from playwright.sync_api import Browser, sync_playwright
import pytest

from qa.e2e.auth_setup import AUTH_DIR, generate_storage_states

API_BASE_URL = os.environ.get("QA_API_BASE_URL", "http://localhost:8001")
FRONTEND_URL = os.environ.get("QA_FRONTEND_ORIGIN", "http://localhost:4173")

EXPECTED_VISIBLE_TABS: dict[str, list[str]] = {
    "PHAN_XUONG": [
        "Họp CN & Hồ sơ KPH",
        "Báo cáo Ca sản xuất",
        "Sổ Báo cáo Chất lượng",
        "Khoán & Hàng hủy/Lỗi",
    ],
    "PHONG_KSCL": [
        "Dashboard Điều hành",
        "Họp CN & Hồ sơ KPH",
        "Kho Tri thức & AI",
        "Vận hành Bãi rót LFC",
        "Sổ Báo cáo Chất lượng",
        "Khoán & Hàng hủy/Lỗi",
        "Danh mục Chuẩn NCCN",
    ],
    "QT_DU_LIEU_NCCN": [
        "Dashboard Điều hành",
        "Họp CN & Hồ sơ KPH",
        "Kho Tri thức & AI",
        "Vận hành Bãi rót LFC",
        "Sổ Báo cáo Chất lượng",
        "Khoán & Hàng hủy/Lỗi",
        "Dự án Cải tiến",
        "Danh mục Chuẩn NCCN",
    ],
    "KY_SU_NCCN": [
        "Dashboard Điều hành",
        "Họp CN & Hồ sơ KPH",
        "Kho Tri thức & AI",
        "Vận hành Bãi rót LFC",
        "Sổ Báo cáo Chất lượng",
        "Khoán & Hàng hủy/Lỗi",
        "Dự án Cải tiến",
        "Danh mục Chuẩn NCCN",
    ],
    "GIAM_DOC_KY_THUAT": [
        "Dashboard Điều hành",
        "Họp CN & Hồ sơ KPH",
        "Kho Tri thức & AI",
        "Vận hành Bãi rót LFC",
        "Sổ Báo cáo Chất lượng",
        "Khoán & Hàng hủy/Lỗi",
        "Dự án Cải tiến",
        "Danh mục Chuẩn NCCN",
    ],
    "BAN_GIAM_DOC": [
        "Dashboard Điều hành",
        "Họp CN & Hồ sơ KPH",
        "Kho Tri thức & AI",
        "Vận hành Bãi rót LFC",
        "Sổ Báo cáo Chất lượng",
        "Khoán & Hàng hủy/Lỗi",
        "Dự án Cải tiến",
        "Danh mục Chuẩn NCCN",
    ],
    "ADMIN": [
        "Dashboard Điều hành",
        "Họp CN & Hồ sơ KPH",
        "Kho Tri thức & AI",
        "Vận hành Bãi rót LFC",
        "Báo cáo Ca sản xuất",
        "Sổ Báo cáo Chất lượng",
        "Khoán & Hàng hủy/Lỗi",
        "Dự án Cải tiến",
        "Danh mục Chuẩn NCCN",
        "Quản trị Hệ thống",
    ],
}

EXPECTED_HIDDEN_TABS: dict[str, list[str]] = {
    "PHAN_XUONG": [
        "Dashboard Điều hành",
        "Kho Tri thức & AI",
        "Vận hành Bãi rót LFC",
        "Dự án Cải tiến",
        "Danh mục Chuẩn NCCN",
        "Quản trị Hệ thống",
    ],
    "PHONG_KSCL": [
        "Báo cáo Ca sản xuất",
        "Dự án Cải tiến",
        "Quản trị Hệ thống",
    ],
    "QT_DU_LIEU_NCCN": [
        "Báo cáo Ca sản xuất",
        "Quản trị Hệ thống",
    ],
    "KY_SU_NCCN": [
        "Báo cáo Ca sản xuất",
        "Quản trị Hệ thống",
    ],
    "GIAM_DOC_KY_THUAT": [
        "Báo cáo Ca sản xuất",
        "Quản trị Hệ thống",
    ],
    "BAN_GIAM_DOC": [
        "Báo cáo Ca sản xuất",
        "Quản trị Hệ thống",
    ],
    "ADMIN": [],
}


@pytest.fixture(scope="session")
def auth_tokens() -> dict[str, str]:
    return generate_storage_states()


@pytest.fixture(scope="session")
def api_client() -> Iterator[httpx.Client]:
    with httpx.Client(base_url=API_BASE_URL, timeout=15.0) as client:
        yield client


@pytest.fixture(scope="session")
def browser_instance() -> Iterator[Browser]:
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        yield browser
        browser.close()


@pytest.mark.parametrize(
    "role",
    [
        "PHAN_XUONG",
        "PHONG_KSCL",
        "QT_DU_LIEU_NCCN",
        "KY_SU_NCCN",
        "GIAM_DOC_KY_THUAT",
        "BAN_GIAM_DOC",
        "ADMIN",
    ],
)
def test_smoke_7_roles_ui_and_navigation(
    role: str,
    auth_tokens: dict[str, str],
    browser_instance: Browser,
) -> None:
    """
    Smoke 7/7 role trên giao diện thật (http://localhost:4173):
    - Nạp phiên từ .auth/<role>.json
    - Không có lỗi JS runtime (pageerror) hoặc HTTP 500
    - Kiểm tra đúng danh sách menu được phép hiển thị và menu bị ẩn theo ma trận RBAC.
    """
    assert role in auth_tokens
    state_file: Path = AUTH_DIR / f"{role}.json"
    assert state_file.exists()

    ctx = browser_instance.new_context(storage_state=str(state_file))
    page = ctx.new_page()
    page_errors: list[str] = []
    server_errors: list[str] = []

    page.on("pageerror", lambda exc: page_errors.append(str(exc)))
    page.on(
        "response",
        lambda resp: server_errors.append(f"{resp.status} {resp.url}")
        if resp.status >= 500
        else None,
    )

    try:
        page.goto(FRONTEND_URL, wait_until="networkidle")
        page.locator("aside").wait_for(state="visible", timeout=10000)

        aside_buttons = [
            b.strip().splitlines()[0]
            for b in page.locator("aside button").all_inner_texts()
            if b.strip()
        ]

        for expected_tab in EXPECTED_VISIBLE_TABS[role]:
            assert expected_tab in aside_buttons, (
                f"Role {role} thiếu menu bắt buộc '{expected_tab}'. Menu hiện tại: {aside_buttons}"
            )

        for forbidden_tab in EXPECTED_HIDDEN_TABS[role]:
            assert forbidden_tab not in aside_buttons, (
                f"Role {role} nhìn thấy menu trái phép '{forbidden_tab}'. Menu hiện tại: {aside_buttons}"
            )

        assert not page_errors, f"Lỗi JS runtime trên trang của {role}: {page_errors}"
        assert not server_errors, f"Lỗi HTTP 5xx trên trang của {role}: {server_errors}"
    finally:
        ctx.close()


def test_e2e_7roles_happy_path_lifecycle(
    auth_tokens: dict[str, str],
    api_client: httpx.Client,
    browser_instance: Browser,
) -> None:
    """
    Luồng E2E nghiệp vụ liên thông 7 vai trò (Happy Path + UI Verification):
    1. PHAN_XUONG đề xuất sản phẩm -> QT_DU_LIEU_NCCN phê duyệt (APPROVED).
    2. PHAN_XUONG (PX_HOAN_THIEN) tạo báo cáo BM.04.03 -> PX_GCCK bị chặn xem chi tiết (403)
       -> QT_DU_LIEU_NCCN mở khóa 24h thành công (200).
    3. PHAN_XUONG tạo bảng kê công nhật -> PHONG_KSCL nghiệm thu hiện trường -> PHAN_XUONG lập phiếu & gửi duyệt
       -> PHONG_KSCL trả lại (RETURNED) -> PHAN_XUONG sửa & gửi lại -> PHONG_KSCL duyệt -> GIAM_DOC_KY_THUAT duyệt (APPROVED)
       & kiểm chứng hiển thị trực tiếp mã phiếu trên UI http://localhost:4173.
    4. KY_SU_NCCN tạo dự án Kaizen -> BAN_GIAM_DOC phê duyệt dự án (COMPLETED).
    5. Kiểm tra AI hỏi đáp khi không có API key hoạt động an toàn (< 500) & ADMIN mở trang Phân quyền RBAC trên UI.
    """
    h_px_ht = {"Authorization": f"Bearer {auth_tokens['PHAN_XUONG']}"}
    h_px_gcck = {"Authorization": f"Bearer {auth_tokens['PX_GCCK']}"}
    h_kscl = {"Authorization": f"Bearer {auth_tokens['PHONG_KSCL']}"}
    h_qtdl = {"Authorization": f"Bearer {auth_tokens['QT_DU_LIEU_NCCN']}"}
    h_kysu = {"Authorization": f"Bearer {auth_tokens['KY_SU_NCCN']}"}
    h_gdkt = {"Authorization": f"Bearer {auth_tokens['GIAM_DOC_KY_THUAT']}"}
    h_bgd = {"Authorization": f"Bearer {auth_tokens['BAN_GIAM_DOC']}"}
    h_admin = {"Authorization": f"Bearer {auth_tokens['ADMIN']}"}

    # --- Chặng 1: Đề xuất & Phê duyệt Sản phẩm (PHAN_XUONG đề xuất -> QT_DU_LIEU_NCCN phê duyệt) ---
    customers = api_client.get("/api/catalog/customers", headers=h_qtdl).json()
    groups = api_client.get("/api/catalog/product-groups", headers=h_qtdl).json()
    cust_id = customers[0]["id"]
    grp_id = groups[0]["id"]

    r_prop = api_client.post(
        "/api/products/propose",
        headers=h_px_ht,
        json={
            "name": "Bi nghiền Cr27 E2E QA",
            "steel_grade": "Cr27",
            "notes": "Đề xuất từ PX Hoàn thiện",
        },
    )
    assert r_prop.status_code in (200, 201), r_prop.text
    prop_id = r_prop.json()["id"]
    assert r_prop.json()["approval_status"] == "PENDING_APPROVAL"

    approve_payload = {
        "customer_id": cust_id,
        "product_group_id": grp_id,
        "steel_grade": "Cr27",
        "casting_process": "LFC",
    }
    assert (
        api_client.post(f"/api/products/{prop_id}/approve", headers=h_px_ht, json=approve_payload).status_code
        == 403
    )
    assert (
        api_client.post(f"/api/products/{prop_id}/approve", headers=h_kscl, json=approve_payload).status_code
        == 403
    )

    r_app_prod = api_client.post(f"/api/products/{prop_id}/approve", headers=h_qtdl, json=approve_payload)
    assert r_app_prod.status_code == 200, r_app_prod.text
    assert r_app_prod.json()["approval_status"] == "APPROVED"

    # --- Chặng 2: Báo cáo Ca BM.04.03 & Mở khóa 24h ---
    workshops = api_client.get("/api/catalog/workshops", headers=h_admin).json()
    ht_ws_id = next(w["id"] for w in workshops if w["code"] == "PX_HOAN_THIEN")
    defects = api_client.get("/api/catalog/defect-types", headers=h_admin).json()
    defect_id = defects[0]["id"]

    today_str = date.today().isoformat()
    r_rep = api_client.post(
        "/api/reports/bm0403",
        headers=h_px_ht,
        json={
            "workshop_unit_id": ht_ws_id,
            "report_date": today_str,
            "shift_code": "CA_1_E2E",
            "shift_label": "Ca 1 Hoàn thiện (06:00–14:00)",
            "reporter_name": "Tổ trưởng Hoàn thiện E2E",
            "notes": "Báo cáo ca kiểm thử E2E",
            "lines": [
                {
                    "product_id": prop_id,
                    "evaluated_qty": 50,
                    "is_100_pass": False,
                    "defect_rows": [
                        {
                            "rework_qty": 2,
                            "rework_defect_type_id": defect_id,
                            "scrap_qty": 0,
                            "scrap_defect_type_id": None,
                            "handling_mode": "REWORK",
                            "note": "Rỗ khí bề mặt",
                        }
                    ],
                }
            ],
        },
    )
    assert r_rep.status_code in (200, 201), r_rep.text
    report_id = r_rep.json()["id"]

    assert api_client.get(f"/api/reports/bm0403/{report_id}", headers=h_px_gcck).status_code == 403

    r_unlock = api_client.post(
        f"/api/reports/bm0403/{report_id}/unlock",
        headers=h_qtdl,
        json={"reason": "Mở khóa ngoại lệ cho phân xưởng bổ sung ảnh"},
    )
    assert r_unlock.status_code == 200

    # --- Chặng 3: Vòng đời Phiếu Công nhật (Piecework) có trả lại RETURNED ---
    r_pw_batch = api_client.post(
        "/api/piecework/entries/batch",
        headers=h_px_ht,
        json={
            "entries": [
                {
                    "workshop_unit_id": ht_ws_id,
                    "entry_date": today_str,
                    "item_type": "REWORK",
                    "product_id": prop_id,
                    "defect_type_id": defect_id,
                    "cause_text": "Hàn đắp và mài bóng rỗ khí",
                    "handover_destination": "Kho thành phẩm",
                    "quantity": 2,
                    "rework_hours": 1.5,
                    "workshop_preparer_name": "Tổ trưởng Hoàn thiện E2E",
                }
            ]
        },
    )
    assert r_pw_batch.status_code in (200, 201), r_pw_batch.text
    entry_id = r_pw_batch.json()[0]["id"]

    assert (
        api_client.post(
            "/api/piecework/entries/kcs-verify",
            headers=h_kscl,
            json={"entry_ids": [entry_id], "verified": True, "verifier_name": "KCS Viên E2E"},
        ).status_code
        == 200
    )

    sheet_title = "Phiếu E2E Hoàn Thiện Trình Duyệt"
    r_sheet = api_client.post(
        "/api/piecework/sheets",
        headers=h_px_ht,
        json={
            "workshop_unit_id": ht_ws_id,
            "period_start": today_str,
            "period_end": today_str,
            "title": sheet_title,
            "entry_ids": [entry_id],
        },
    )
    assert r_sheet.status_code in (200, 201), r_sheet.text
    sheet_id = r_sheet.json()["id"]
    sheet_code = r_sheet.json()["code"]
    assert r_sheet.json()["status"] == "DRAFT"

    assert api_client.post(f"/api/piecework/sheets/{sheet_id}/submit", headers=h_px_ht, json={}).status_code == 200
    r_ret = api_client.post(
        f"/api/piecework/sheets/{sheet_id}/kscl-review",
        headers=h_kscl,
        params={"decision": "return"},
        json={"note": "Yêu cầu ghi rõ số mẻ đúc M-E2E-01"},
    )
    assert r_ret.status_code == 200
    assert r_ret.json()["status"] == "RETURNED"

    assert (
        api_client.post(
            f"/api/piecework/sheets/{sheet_id}/submit",
            headers=h_px_ht,
            json={"note": "Đã bổ sung số mẻ M-E2E-01"},
        ).status_code
        == 200
    )
    assert (
        api_client.post(
            f"/api/piecework/sheets/{sheet_id}/kscl-review",
            headers=h_kscl,
            params={"decision": "approve"},
            json={"note": "KSCL đồng ý trình GĐKT"},
        ).status_code
        == 200
    )
    r_dir = api_client.post(
        f"/api/piecework/sheets/{sheet_id}/director-decision",
        headers=h_gdkt,
        params={"decision": "approve"},
        json={"note": "GĐKT phê duyệt phiếu E2E"},
    )
    assert r_dir.status_code == 200
    assert r_dir.json()["status"] == "APPROVED"

    # Mở UI dưới quyền GIAM_DOC_KY_THUAT kiểm tra mã phiếu hiển thị trên trình duyệt
    ctx_gdkt = browser_instance.new_context(storage_state=str(AUTH_DIR / "GIAM_DOC_KY_THUAT.json"))
    page_gdkt = ctx_gdkt.new_page()
    try:
        page_gdkt.goto(FRONTEND_URL, wait_until="networkidle")
        page_gdkt.locator("aside button", has_text="Khoán & Hàng hủy/Lỗi").click()
        page_gdkt.locator("button").filter(has_text="Phiếu tổng hợp trình duyệt").first.click()
        page_gdkt.get_by_text(sheet_code).first.wait_for(state="visible", timeout=10000)
        assert page_gdkt.get_by_text(sheet_code).first.is_visible()
    finally:
        ctx_gdkt.close()

    # --- Chặng 4: Dự án Cải tiến Kaizen (KY_SU_NCCN tạo -> BAN_GIAM_DOC phê duyệt) ---
    r_kz = api_client.post(
        "/api/kaizen/projects",
        headers=h_kysu,
        json={
            "code": "KZ-E2E-01",
            "name": "Cải tiến đậu ngót giảm rỗ khí Cr27",
            "product_id": prop_id,
            "problem_statement": "Tỷ lệ rỗ khí 2%",
        },
    )
    assert r_kz.status_code in (200, 201), r_kz.text
    kz_id = r_kz.json()["id"]

    r_kz_app = api_client.post(
        f"/api/kaizen/projects/{kz_id}/approve",
        headers=h_bgd,
        json={},
    )
    assert r_kz_app.status_code == 200
    assert r_kz_app.json()["status"] == "COMPLETED"

    # --- Chặng 5: AI hỏi đáp không có API key (< 500) & ADMIN kiểm tra trang Phân quyền trên UI ---
    r_ask = api_client.post(
        "/api/kb/ask",
        headers=h_kysu,
        json={"question": "Cách khắc phục rỗ khí mác Cr27?"},
    )
    assert r_ask.status_code < 500

    ctx_admin = browser_instance.new_context(storage_state=str(AUTH_DIR / "ADMIN.json"))
    page_admin = ctx_admin.new_page()
    try:
        page_admin.goto(FRONTEND_URL, wait_until="networkidle")
        page_admin.locator("aside button", has_text="Quản trị Hệ thống").click()
        page_admin.get_by_text("Phân quyền & Tài khoản").first.wait_for(state="visible", timeout=10000)
        assert page_admin.get_by_text("Phân quyền & Tài khoản").first.is_visible()
    finally:
        ctx_admin.close()


def test_e2e_security_idor_sod_kaizen_aiconfig(
    auth_tokens: dict[str, str],
    api_client: httpx.Client,
) -> None:
    """
    Kiểm thử E2E các ranh giới bảo mật cốt lõi:
    - Chặn IDOR chéo xưởng trên GET /api/reports/bm0403/previous-trend
    - Chặn SoD: QT_DU_LIEU_NCCN không được trực tiếp tạo/sửa báo cáo ca BM.04.03 / BM.04.02
    - Chặn QT_DU_LIEU_NCCN và BAN_GIAM_DOC tạo dự án Kaizen
    - Chặn 5 role không phải BAN_GIAM_DOC/ADMIN đọc cấu hình AI, và chặn 6 role không phải ADMIN sửa cấu hình AI
    """
    h_px_ht = {"Authorization": f"Bearer {auth_tokens['PHAN_XUONG']}"}
    h_px_gcck = {"Authorization": f"Bearer {auth_tokens['PX_GCCK']}"}
    h_kscl = {"Authorization": f"Bearer {auth_tokens['PHONG_KSCL']}"}
    h_qtdl = {"Authorization": f"Bearer {auth_tokens['QT_DU_LIEU_NCCN']}"}
    h_kysu = {"Authorization": f"Bearer {auth_tokens['KY_SU_NCCN']}"}
    h_gdkt = {"Authorization": f"Bearer {auth_tokens['GIAM_DOC_KY_THUAT']}"}
    h_bgd = {"Authorization": f"Bearer {auth_tokens['BAN_GIAM_DOC']}"}
    h_admin = {"Authorization": f"Bearer {auth_tokens['ADMIN']}"}

    workshops = api_client.get("/api/catalog/workshops", headers=h_admin).json()
    ht_ws_id = next(w["id"] for w in workshops if w["code"] == "PX_HOAN_THIEN")
    products = api_client.get("/api/products/workshop-active", headers=h_px_ht).json()
    prod_id = products[0]["id"]
    defects = api_client.get("/api/catalog/defect-types", headers=h_admin).json()
    defect_id = defects[0]["id"]

    # 1. Cross-Workshop IDOR trên previous-trend
    assert (
        api_client.get(
            "/api/reports/bm0403/previous-trend",
            headers=h_px_gcck,
            params={
                "workshop_unit_id": ht_ws_id,
                "product_id": prod_id,
                "defect_type_id": defect_id,
                "before_date": "2026-12-31",
            },
        ).status_code
        == 403
    )

    # 2. SoD: QT_DU_LIEU_NCCN không được tạo báo cáo ca
    assert (
        api_client.post(
            "/api/reports/bm0403",
            headers=h_qtdl,
            json={
                "workshop_unit_id": ht_ws_id,
                "report_date": date.today().isoformat(),
                "shift_code": "CA_SOD",
                "shift_label": "Ca SoD",
                "reporter_name": "QTDL",
                "lines": [],
            },
        ).status_code
        == 403
    )

    # 3. Kaizen: QT_DU_LIEU_NCCN và BAN_GIAM_DOC không được tạo dự án Kaizen
    assert api_client.post("/api/kaizen/projects", headers=h_qtdl, json={"name": "Probe"}).status_code == 403
    assert api_client.post("/api/kaizen/projects", headers=h_bgd, json={"name": "Probe"}).status_code == 403

    # 4. AI Config RBAC
    assert api_client.get("/api/kb/ai-config", headers=h_bgd).status_code == 200
    assert api_client.get("/api/kb/ai-config", headers=h_admin).status_code == 200
    for denied_h in (h_px_ht, h_kscl, h_qtdl, h_kysu, h_gdkt):
        assert api_client.get("/api/kb/ai-config", headers=denied_h).status_code == 403

    for non_admin_h in (h_px_ht, h_kscl, h_qtdl, h_kysu, h_gdkt, h_bgd):
        assert (
            api_client.put(
                "/api/kb/ai-config",
                headers=non_admin_h,
                json={"monthly_budget_usd": 50.0},
            ).status_code
            == 403
        )
    assert (
        api_client.put(
            "/api/kb/ai-config",
            headers=h_admin,
            json={"monthly_budget_usd": 25.0},
        ).status_code
        == 200
    )
