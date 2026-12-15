"""Hướng dẫn sử dụng trong phần mềm: phân quyền, ảnh, mã lỗi và bản Word."""

import io
import json
import re
from pathlib import Path

import pytest
from docx import Document

from app import errors
from app.services.user_guide import GUIDE_DIR, IMAGE_DIR, article_images, load_guide
from tests.conftest import login_headers

# Quyền cần có để mở từng màn hình (khớp canAccessTab ở frontend/src/utils/navigation.ts)
SCREEN_PERMISSIONS = {
    "chairman_dashboard": ["dashboard.view_all_workshops"],
    "tech_meeting": ["tech_meeting.view"],
    "kaizen": ["kaizen.view", "kb.curate", "kb.view_restricted"],
    "lfc_plan_packing": ["lfc_ops.view"],
    "daily_report": ["reports.create_edit_own_24h"],
    "report_book": ["reports.view_own", "reports.view_all"],
    "piecework_scrap": ["piecework.view"],
    "kaizen_projects": ["kaizen.view"],
    "nccn_hub": ["catalog.view", "catalog.manage", "ai_chat.access"],
    "rbac_settings": ["system_settings.manage_rbac"],
}
ACCOUNTS = [
    "duc1@vico.vn",
    "hoanthien@vico.vn",
    "gcck@vico.vn",
    "nhietluyen1@vico.vn",
    "kscl@vico.vn",
    "dulieu.nccn@vico.vn",
    "kysu.nccn@vico.vn",
    "gd.kythuat@vico.vn",
    "chutich@vico.vn",
    "admin@vico.vn",
]


def test_guide_content_is_consistent():
    guide = load_guide()
    ids = [a["id"] for a in guide["articles"]]
    assert len(ids) == len(set(ids))

    used = {name for a in guide["articles"] for name in article_images(a)}
    on_disk = {p.name for p in IMAGE_DIR.glob("*")}
    assert used == on_disk, {"thiếu": used - on_disk, "thừa": on_disk - used}

    known_permissions = {
        key
        for a in guide["articles"]
        for field in ("any_permission", "all_permissions")
        for key in a["access"].get(field, [])
    }
    from app.security import PERMISSION_DEFINITIONS

    assert known_permissions <= {p["key"] for p in PERMISSION_DEFINITIONS}

    for article in guide["articles"]:
        assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", article["updated_at"]), article["id"]
        assert set(article["screens"]) <= set(SCREEN_PERMISSIONS), article["id"]
        assert len(article["quick"]) <= 5, article["id"]
        if any(b["type"] == "step" for b in article["blocks"]):
            assert article["quick"], f"Bài {article['id']} chưa có các bước ngắn"

    codes = {v for k, v in vars(errors).items() if k.isupper() and v == k}
    assert codes == set(guide["errors"])
    for item in guide["errors"].values():
        assert set(item["articles"]) <= set(ids)


def test_guide_has_no_default_password():
    from app.config import settings

    raw = (GUIDE_DIR / "guide.json").read_text(encoding="utf-8")
    assert settings.default_seed_password not in raw
    assert "Vico@" not in raw


def test_guide_requires_login_except_login_articles(client_and_sandbox):
    client, _ = client_and_sandbox
    for path in ("/api/guide", "/api/guide/word", "/api/guide/images/chung_01_dang_nhap.webp"):
        assert client.get(path).status_code == 401, path

    public = client.get("/api/guide/public").json()
    assert [a["id"] for a in public["articles"]] == ["2.1", "2.4", "2.7"]
    assert client.get("/api/guide/public/images/chung_01_dang_nhap.webp").status_code == 200
    assert client.get("/api/guide/public/images/admin_01_ma_tran_rbac.webp").status_code == 404
    assert client.get("/api/guide/public/images/..%2Fguide.json").status_code == 404


@pytest.mark.parametrize("email", ACCOUNTS)
def test_every_accessible_screen_has_an_article(client_and_sandbox, email):
    client, _ = client_and_sandbox
    session = client.post("/api/auth/dev-login", json={"email": email}).json()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    articles = client.get("/api/guide", headers=headers).json()["articles"]
    covered = {s for a in articles if a["mine"] for s in a["screens"]}

    unit = session["user"]["workshop_unit"]
    form = unit["default_form_code"] if unit else None
    missing = []
    for screen, keys in SCREEN_PERMISSIONS.items():
        if not any(session["permissions"].get(k) for k in keys):
            continue
        if unit and screen == "lfc_plan_packing" and form != "BM.KTCN.04.02":
            continue
        if unit and screen == "piecework_scrap" and form != "BM.KTCN.04.03":
            continue
        if screen not in covered:
            missing.append(screen)
    assert not missing


def test_guide_follows_permission_and_workshop(client_and_sandbox):
    client, _ = client_and_sandbox

    def ids(email, mine_only=True):
        body = client.get("/api/guide", headers=login_headers(client, email)).json()
        return {a["id"] for a in body["articles"] if a["mine"] or not mine_only}

    duc1, finishing = ids("duc1@vico.vn", False), ids("hoanthien@vico.vn", False)
    assert {"4.1", "4.2", "4.3"} <= duc1 and not {"4.5", "4.7", "10.2", "11.2", "3.0", "1.4"} & duc1
    assert {"4.5", "4.7", "4.8", "4.10", "11.2"} <= finishing and not {"4.2", "4.3", "5.1", "10.2", "3.0", "1.4"} & finishing
    assert "5.1" in ids("kscl@vico.vn", False)
    engineer = ids("kysu.nccn@vico.vn", False)
    assert {"6.2", "7.2"} <= engineer and not {"4.10", "3.0"} & engineer

    director = client.get("/api/guide", headers=login_headers(client, "gd.kythuat@vico.vn")).json()
    assert director["can_view_all"] is True
    assert len(director["articles"]) == len(load_guide()["articles"])
    assert "10.2" not in {a["id"] for a in director["articles"] if a["mine"]}

    headers = login_headers(client, "duc1@vico.vn")
    assert client.get("/api/guide/images/admin_02_quan_ly_tai_khoan.webp", headers=headers).status_code == 404
    ok = client.get("/api/guide/images/px_duc1_03_bai_rot_1_cham.webp", headers=headers)
    assert ok.status_code == 200 and ok.headers["content-type"] == "image/webp"


def test_guide_follows_custom_permission_matrix(client_and_sandbox):
    """Admin cấp thêm quyền cho một vai trò thì bài tương ứng hiện ra, thu quyền thì ẩn."""
    client, _ = client_and_sandbox
    admin = login_headers(client, "admin@vico.vn")
    headers = login_headers(client, "kscl@vico.vn")

    def has_article():
        return "6.6" in {a["id"] for a in client.get("/api/guide", headers=headers).json()["articles"]}

    def set_permission(allowed):
        res = client.put(
            "/api/rbac/matrix",
            headers=admin,
            json={
                "updates": [
                    {
                        "role_code": "PHONG_KSCL",
                        "permission_key": "reports.unlock_override_24h",
                        "is_allowed": allowed,
                    }
                ]
            },
        )
        assert res.status_code == 200, res.text

    assert not has_article()

    # Tắt quyền tech_meeting.view_complaints (giữ tech_meeting.manage) -> phải ẩn bài 7.2
    eng_headers = login_headers(client, "kysu.nccn@vico.vn")
    assert "7.2" in {a["id"] for a in client.get("/api/guide", headers=eng_headers).json()["articles"]}
    assert (
        client.put(
            "/api/rbac/matrix",
            headers=admin,
            json={
                "updates": [
                    {
                        "role_code": "KY_SU_NCCN",
                        "permission_key": "tech_meeting.view_complaints",
                        "is_allowed": False,
                    }
                ]
            },
        ).status_code
        == 200
    )
    try:
        assert "7.2" not in {
            a["id"] for a in client.get("/api/guide", headers=eng_headers).json()["articles"]
        }
    finally:
        client.put(
            "/api/rbac/matrix",
            headers=admin,
            json={
                "updates": [
                    {
                        "role_code": "KY_SU_NCCN",
                        "permission_key": "tech_meeting.view_complaints",
                        "is_allowed": True,
                    }
                ]
            },
        )
    set_permission(True)
    try:
        assert has_article()
    finally:
        set_permission(False)
    assert not has_article()

    # Tắt quyền tech_meeting.view_complaints (giữ tech_meeting.manage) -> phải ẩn bài 7.2
    eng_headers = login_headers(client, "kysu.nccn@vico.vn")
    assert "7.2" in {a["id"] for a in client.get("/api/guide", headers=eng_headers).json()["articles"]}
    assert (
        client.put(
            "/api/rbac/matrix",
            headers=admin,
            json={
                "updates": [
                    {
                        "role_code": "KY_SU_NCCN",
                        "permission_key": "tech_meeting.view_complaints",
                        "is_allowed": False,
                    }
                ]
            },
        ).status_code
        == 200
    )
    try:
        assert "7.2" not in {
            a["id"] for a in client.get("/api/guide", headers=eng_headers).json()["articles"]
        }
    finally:
        client.put(
            "/api/rbac/matrix",
            headers=admin,
            json={
                "updates": [
                    {
                        "role_code": "KY_SU_NCCN",
                        "permission_key": "tech_meeting.view_complaints",
                        "is_allowed": True,
                    }
                ]
            },
        )


def test_guide_word_contains_only_allowed_articles(client_and_sandbox):
    client, _ = client_and_sandbox

    def text_of(email, query=""):
        res = client.get(f"/api/guide/word{query}", headers=login_headers(client, email))
        assert res.status_code == 200
        return "\n".join(p.text for p in Document(io.BytesIO(res.content)).paragraphs)

    workshop = text_of("duc1@vico.vn", "?all_roles=true")
    assert "Bãi rót 1 chạm" in workshop and "Cấu hình Ma trận Phân quyền" not in workshop
    everything = text_of("admin@vico.vn", "?all_roles=true")
    for chapter in load_guide()["chapters"]:
        assert f"CHƯƠNG {chapter['no']}: {chapter['title']}" in everything


def test_common_errors_carry_guide_code(client_and_sandbox):
    client, _ = client_and_sandbox
    headers = login_headers(client, "hoanthien@vico.vn")
    me = client.get("/api/auth/me", headers=headers).json()
    admin = login_headers(client, "admin@vico.vn")
    product = client.get("/api/products", headers=admin).json()[0]
    defect = client.get("/api/catalog/defect-types", headers=admin).json()[0]
    payload = {
        "workshop_unit_id": me["user"]["workshop_unit"]["id"],
        "report_date": "2026-11-02",
        "shift_code": "CA_NGAY_CHUNG",
        "shift_label": "Ca ngày",
        "reporter_name": "Test HDSD",
        "lines": [
            {
                "product_id": product["id"],
                "evaluated_qty": 5,
                "is_100_pass": False,
                "defect_rows": [
                    {"rework_qty": 0, "scrap_qty": 9, "scrap_defect_type_id": defect["id"]}
                ],
            }
        ],
    }
    too_many = client.post("/api/reports/bm0403", headers=headers, json=payload)
    assert too_many.status_code == 400, too_many.text
    assert too_many.json()["code"] == errors.DEFECT_QTY_EXCEEDS
    assert "vượt quá SL Đánh giá" in too_many.json()["detail"]

    payload["lines"][0]["defect_rows"][0]["scrap_qty"] = 1
    assert client.post("/api/reports/bm0403", headers=headers, json=payload).status_code == 201
    again = client.post("/api/reports/bm0403", headers=headers, json=payload)
    assert again.status_code == 409 and again.json()["code"] == errors.REPORT_SHIFT_EXISTS


def test_vacuum_range_error_has_code_in_validation_detail():
    from pydantic import ValidationError

    from app.schemas import PressurePointIn

    with pytest.raises(ValidationError) as caught:
        PressurePointIn(second_mark=1, vacuum_load_kgcm2=58)
    item = json.loads(caught.value.json())[0]
    assert item["type"] == errors.VACUUM_PRESSURE_RANGE
    assert "1,033" in item["msg"]


def test_web_source_does_not_show_default_password():
    src = Path(__file__).resolve().parents[2] / "frontend" / "src"
    if not src.exists():
        pytest.skip("Không có mã nguồn frontend trong môi trường test này")
    from app.config import settings

    for file in src.rglob("*.ts*"):
        assert settings.default_seed_password not in file.read_text(encoding="utf-8"), file
