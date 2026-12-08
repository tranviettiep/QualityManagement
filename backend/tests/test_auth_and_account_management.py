from app.config import settings
from tests.conftest import login_headers


def test_auth_config_and_password_login_flows(client_and_sandbox):
    client, _ = client_and_sandbox

    # 1. GET /api/auth/config
    cfg_resp = client.get("/api/auth/config")
    assert cfg_resp.status_code == 200
    cfg = cfg_resp.json()
    assert cfg["password_auth_enabled"] is True
    assert cfg["dev_auth_enabled"] is True
    assert cfg["google_sso_enabled"] is False
    assert cfg["google_client_id"] is None

    # 2. Seed account logs in with default password
    ok_resp = client.post(
        "/api/auth/login",
        json={"email": "admin@vico.vn", "password": settings.default_seed_password},
    )
    assert ok_resp.status_code == 200, ok_resp.text
    sess = ok_resp.json()
    assert sess["user"]["email"] == "admin@vico.vn"
    assert sess["user"]["has_password"] is True
    assert "password_hash" not in sess["user"]

    # 3. Wrong password -> 401
    bad_pw = client.post(
        "/api/auth/login",
        json={"email": "admin@vico.vn", "password": "WrongPassword123"},
    )
    assert bad_pw.status_code == 401

    # 4. Nonexistent email -> 401
    missing = client.post(
        "/api/auth/login",
        json={"email": "nobody@vico.vn", "password": settings.default_seed_password},
    )
    assert missing.status_code == 401

    # 5. Google-only user (created without password) -> 401 on password login
    admin_headers = login_headers(client, "admin@vico.vn")
    google_only_resp = client.post(
        "/api/rbac/users",
        headers=admin_headers,
        json={
            "email": "sso.only@vico.vn",
            "full_name": "Kỹ sư Google SSO",
            "role_code": "KY_SU_NCCN",
            "is_active": True,
        },
    )
    assert google_only_resp.status_code == 201
    sso_user = google_only_resp.json()
    assert sso_user["has_password"] is False

    sso_pw_login = client.post(
        "/api/auth/login",
        json={"email": "sso.only@vico.vn", "password": "AnyPassword123"},
    )
    assert sso_pw_login.status_code == 401

    # 6. Locked account -> 403
    lock_resp = client.patch(
        f"/api/rbac/users/{sso_user['id']}/status",
        headers=admin_headers,
        json={"is_active": False},
    )
    assert lock_resp.status_code == 200
    assert lock_resp.json()["is_active"] is False

    locked_login = client.post(
        "/api/auth/login",
        json={"email": "sso.only@vico.vn", "password": "AnyPassword123"},
    )
    assert locked_login.status_code == 403


def test_google_sso_whitelist_and_locked_account(client_and_sandbox, monkeypatch):
    client, _ = client_and_sandbox
    admin_headers = login_headers(client, "admin@vico.vn")

    # Tạo tài khoản Google SSO trong whitelist (không cần mật khẩu nội bộ)
    create_resp = client.post(
        "/api/rbac/users",
        headers=admin_headers,
        json={
            "email": "kysu.google@gmail.com",
            "full_name": "Kỹ sư Google",
            "role_code": "KY_SU_NCCN",
            "is_active": True,
        },
    )
    assert create_resp.status_code == 201
    google_user = create_resp.json()

    monkeypatch.setattr(settings, "google_client_id", "test-client-id.apps.googleusercontent.com")
    cfg = client.get("/api/auth/config").json()
    assert cfg["google_sso_enabled"] is True
    assert cfg["google_client_id"] == "test-client-id.apps.googleusercontent.com"

    from google.oauth2 import id_token as google_id_token

    token_claims = {
        "kysu-token": {"email": "kysu.google@gmail.com", "email_verified": True},
        "outsider-token": {"email": "stranger@gmail.com", "email_verified": True},
        "unverified-token": {"email": "kysu.google@gmail.com", "email_verified": False},
    }

    def _fake_verify(tok, _req, audience):
        assert audience == "test-client-id.apps.googleusercontent.com"
        if tok not in token_claims:
            raise ValueError("Invalid token")
        return token_claims[tok]

    monkeypatch.setattr(google_id_token, "verify_oauth2_token", _fake_verify)

    # Whitelisted active email -> 200
    ok_sso = client.post("/api/auth/google-login", json={"id_token": "kysu-token"})
    assert ok_sso.status_code == 200, ok_sso.text
    assert ok_sso.json()["user"]["email"] == "kysu.google@gmail.com"
    assert ok_sso.json()["user"]["role_code"] == "KY_SU_NCCN"

    # Unverified email -> 401
    unverified_sso = client.post("/api/auth/google-login", json={"id_token": "unverified-token"})
    assert unverified_sso.status_code == 401

    # Email not in whitelist -> 403
    outsider_sso = client.post("/api/auth/google-login", json={"id_token": "outsider-token"})
    assert outsider_sso.status_code == 403

    # Locked whitelisted account -> 403
    assert (
        client.patch(
            f"/api/rbac/users/{google_user['id']}/status",
            headers=admin_headers,
            json={"is_active": False},
        ).status_code
        == 200
    )
    locked_sso = client.post("/api/auth/google-login", json={"id_token": "kysu-token"})
    assert locked_sso.status_code == 403


def test_self_change_password_and_admin_account_management(client_and_sandbox):
    client, _ = client_and_sandbox
    admin_headers = login_headers(client, "admin@vico.vn")

    # 1. Admin tạo user có mật khẩu + bắt buộc đổi lần đầu
    secret_init = "InitPass@2026"
    create_resp = client.post(
        "/api/rbac/users",
        headers=admin_headers,
        json={
            "email": "duc2@vico.vn",
            "full_name": "Tài khoản PX Đúc 2",
            "role_code": "PHAN_XUONG",
            "is_active": True,
            "password": secret_init,
            "must_change_password": True,
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    duc2 = create_resp.json()
    assert duc2["has_password"] is True
    assert duc2["must_change_password"] is True

    # Đăng nhập bằng mật khẩu ban đầu
    login_duc2 = client.post(
        "/api/auth/login",
        json={"email": "duc2@vico.vn", "password": secret_init},
    )
    assert login_duc2.status_code == 200
    duc2_headers = {"Authorization": f"Bearer {login_duc2.json()['access_token']}"}
    assert login_duc2.json()["user"]["must_change_password"] is True

    # Sai mật khẩu hiện tại -> 400
    assert (
        client.post(
            "/api/auth/change-password",
            headers=duc2_headers,
            json={"current_password": "WrongCurrent", "new_password": "NewPass@2026"},
        ).status_code
        == 400
    )

    # Mật khẩu ngắn < 6 ký tự -> 400
    assert (
        client.post(
            "/api/auth/change-password",
            headers=duc2_headers,
            json={"current_password": secret_init, "new_password": "12345"},
        ).status_code
        == 400
    )

    # Đổi mật khẩu thành công -> xóa cờ must_change_password
    secret_new = "NewDuc2Pass@99"
    chg_resp = client.post(
        "/api/auth/change-password",
        headers=duc2_headers,
        json={"current_password": secret_init, "new_password": secret_new},
    )
    assert chg_resp.status_code == 200, chg_resp.text
    assert chg_resp.json()["must_change_password"] is False

    # Đăng nhập bằng mật khẩu mới -> 200, mật khẩu cũ -> 401
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "duc2@vico.vn", "password": secret_new},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "duc2@vico.vn", "password": secret_init},
        ).status_code
        == 401
    )

    # 2. Tài khoản Google-only đặt mật khẩu lần đầu không cần current_password
    sso_create = client.post(
        "/api/rbac/users",
        headers=admin_headers,
        json={
            "email": "firstset@vico.vn",
            "full_name": "First Set",
            "role_code": "KY_SU_NCCN",
        },
    )
    assert sso_create.status_code == 201
    first_headers = login_headers(client, "firstset@vico.vn")
    first_set_resp = client.post(
        "/api/auth/change-password",
        headers=first_headers,
        json={"new_password": "FirstSet@2026"},
    )
    assert first_set_resp.status_code == 200
    assert first_set_resp.json()["has_password"] is True

    # 3. Admin sửa thông tin & check trùng email -> 409
    upd_ok = client.put(
        f"/api/rbac/users/{duc2['id']}",
        headers=admin_headers,
        json={
            "email": "duc2.updated@vico.vn",
            "full_name": "PX Đúc 2 (Đã cập nhật)",
            "role_code": "PHAN_XUONG",
            "is_active": True,
        },
    )
    assert upd_ok.status_code == 200
    assert upd_ok.json()["email"] == "duc2.updated@vico.vn"

    upd_conflict = client.put(
        f"/api/rbac/users/{duc2['id']}",
        headers=admin_headers,
        json={
            "email": "admin@vico.vn",
            "full_name": "Trùng email",
            "role_code": "PHAN_XUONG",
            "is_active": True,
        },
    )
    assert upd_conflict.status_code == 409

    # 4. Chặn Admin tự khóa hoặc tự hạ vai trò chính mình -> 400
    users = client.get("/api/rbac/users", headers=admin_headers).json()
    admin_user = next(u for u in users if u["email"] == "admin@vico.vn")

    assert (
        client.patch(
            f"/api/rbac/users/{admin_user['id']}/status",
            headers=admin_headers,
            json={"is_active": False},
        ).status_code
        == 400
    )
    assert (
        client.put(
            f"/api/rbac/users/{admin_user['id']}",
            headers=admin_headers,
            json={
                "email": "admin@vico.vn",
                "full_name": admin_user["full_name"],
                "role_code": "PHAN_XUONG",
                "is_active": True,
            },
        ).status_code
        == 400
    )

    # 5. Admin reset mật khẩu & khóa/mở khóa tài khoản khác + kiểm tra Audit Log không lộ mật khẩu
    reset_secret = "AdminReset@777"
    reset_resp = client.post(
        f"/api/rbac/users/{duc2['id']}/reset-password",
        headers=admin_headers,
        json={"new_password": reset_secret, "must_change_password": True},
    )
    assert reset_resp.status_code == 200
    assert reset_resp.json()["must_change_password"] is True

    assert (
        client.post(
            "/api/auth/login",
            json={"email": "duc2.updated@vico.vn", "password": reset_secret},
        ).status_code
        == 200
    )

    logs_text = client.get("/api/rbac/audit-logs?limit=50", headers=admin_headers).text
    assert secret_init not in logs_text
    assert secret_new not in logs_text
    assert reset_secret not in logs_text
    assert "pbkdf2_sha256" not in logs_text
