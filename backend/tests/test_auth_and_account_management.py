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
    ws_id = next(
        w["id"]
        for w in client.get("/api/catalog/workshops", headers=admin_headers).json()
        if w["code"] == "PX_GCCK"
    )
    create_resp = client.post(
        "/api/rbac/users",
        headers=admin_headers,
        json={
            "email": "duc2@vico.vn",
            "full_name": "Tài khoản PX Đúc 2",
            "role_code": "PHAN_XUONG",
            "workshop_unit_id": ws_id,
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
            "workshop_unit_id": ws_id,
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
            "workshop_unit_id": ws_id,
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
                "workshop_unit_id": ws_id,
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


def test_forgot_password_otp_end_to_end_and_security_guards(
    client_and_sandbox, test_engine, monkeypatch, capsys
):
    from datetime import UTC, datetime, timedelta
    import re
    import smtplib

    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from app.models import PasswordResetOtp
    from app.routers import auth as auth_router

    client, _ = client_and_sandbox
    admin_headers = login_headers(client, "admin@vico.vn")
    auth_router._UNKNOWN_EMAIL_COOLDOWN.clear()
    monkeypatch.setattr(settings, "smtp_host", "")

    def _extract_last_otp() -> str:
        out = capsys.readouterr().out
        matches = re.findall(r"Mã OTP\s*:\s*(\d{6})", out)
        assert matches, f"Expected OTP in console output, got: {out!r}"
        return matches[-1]

    # 1. Tạo tài khoản test riêng
    email = "otp.tester@vico.vn"
    init_pw = "OldPass@2026"
    assert (
        client.post(
            "/api/rbac/users",
            headers=admin_headers,
            json={
                "email": email,
                "full_name": "Kỹ sư OTP Test",
                "role_code": "KY_SU_NCCN",
                "is_active": True,
                "password": init_pw,
            },
        ).status_code
        == 201
    )

    # 2. Validate email sai định dạng -> 400
    assert (
        client.post(
            "/api/auth/forgot-password/request",
            json={"email": "khong-phai-email"},
        ).status_code
        == 400
    )

    # 3. Email không tồn tại -> trả 200 trung lập, gửi lại ngay trong cooldown -> 429
    unknown1 = client.post(
        "/api/auth/forgot-password/request",
        json={"email": "khong.ton.tai@vico.vn"},
    )
    assert unknown1.status_code == 200
    assert unknown1.json()["delivery_mode"] == "console"
    unknown2 = client.post(
        "/api/auth/forgot-password/request",
        json={"email": "khong.ton.tai@vico.vn"},
    )
    assert unknown2.status_code == 429

    # 4. Yêu cầu gửi OTP cho tài khoản hợp lệ -> 200, in mã OTP ra log, lưu dạng hash trong DB
    req1 = client.post("/api/auth/forgot-password/request", json={"email": email})
    assert req1.status_code == 200, req1.text
    assert req1.json()["cooldown_seconds"] == settings.otp_resend_cooldown_seconds
    assert req1.json()["expires_in_minutes"] == settings.otp_expire_minutes
    otp1 = _extract_last_otp()

    with Session(test_engine) as db:
        row1 = db.scalar(
            select(PasswordResetOtp)
            .where(PasswordResetOtp.email == email)
            .order_by(PasswordResetOtp.id.desc())
        )
        assert row1 is not None
        assert otp1 not in row1.otp_hash
        assert "$" in row1.otp_hash

    # 5. Gửi lại quá nhanh (trong 60s) -> 429
    too_fast = client.post("/api/auth/forgot-password/request", json={"email": email})
    assert too_fast.status_code == 429

    # 6. Sai định dạng OTP -> 400
    assert (
        client.post(
            "/api/auth/forgot-password/confirm",
            json={"email": email, "otp_code": "12ab", "new_password": "NewPass@2026"},
        ).status_code
        == 400
    )

    # 7. Nhập sai OTP 5 lần -> tự hủy mã
    wrong_otp = "000000" if otp1 != "000000" else "999999"
    for attempt in range(5):
        bad = client.post(
            "/api/auth/forgot-password/confirm",
            json={"email": email, "otp_code": wrong_otp, "new_password": "NewPass@2026"},
        )
        assert bad.status_code == 400
        if attempt < 4:
            assert "còn" in bad.json()["detail"]
        else:
            assert "đã bị hủy" in bad.json()["detail"]

    # Dù nhập đúng otp1 sau khi đã quá 5 lần sai vẫn bị chặn
    assert (
        client.post(
            "/api/auth/forgot-password/confirm",
            json={"email": email, "otp_code": otp1, "new_password": "NewPass@2026"},
        ).status_code
        == 400
    )

    # 8. Giả lập qua cooldown -> xin OTP #2 và kiểm tra hết hạn
    with Session(test_engine) as db:
        for r in db.scalars(select(PasswordResetOtp).where(PasswordResetOtp.email == email)).all():
            r.created_at = datetime.now(UTC) - timedelta(seconds=120)
        db.commit()

    assert client.post("/api/auth/forgot-password/request", json={"email": email}).status_code == 200
    otp2 = _extract_last_otp()
    with Session(test_engine) as db:
        row2 = db.scalar(
            select(PasswordResetOtp)
            .where(PasswordResetOtp.email == email)
            .order_by(PasswordResetOtp.id.desc())
        )
        row2.expires_at = datetime.now(UTC) - timedelta(seconds=5)
        row2.created_at = datetime.now(UTC) - timedelta(seconds=120)
        db.commit()

    expired = client.post(
        "/api/auth/forgot-password/confirm",
        json={"email": email, "otp_code": otp2, "new_password": "NewPass@2026"},
    )
    assert expired.status_code == 400
    assert "hết hạn" in expired.json()["detail"].lower()

    # 9. Xin OTP #3 rồi xin tiếp OTP #4 -> OTP #3 bị vô hiệu hóa ngay
    assert client.post("/api/auth/forgot-password/request", json={"email": email}).status_code == 200
    otp3 = _extract_last_otp()
    with Session(test_engine) as db:
        row3 = db.scalar(
            select(PasswordResetOtp)
            .where(PasswordResetOtp.email == email)
            .order_by(PasswordResetOtp.id.desc())
        )
        row3.created_at = datetime.now(UTC) - timedelta(seconds=120)
        db.commit()

    assert client.post("/api/auth/forgot-password/request", json={"email": email}).status_code == 200
    otp4 = _extract_last_otp()
    if otp3 != otp4:
        assert (
            client.post(
                "/api/auth/forgot-password/confirm",
                json={"email": email, "otp_code": otp3, "new_password": "NewPass@2026"},
            ).status_code
            == 400
        )

    # 10. Đang có phiên cũ + bị khóa đăng nhập do sai mật khẩu 10 lần
    old_session = client.post("/api/auth/login", json={"email": email, "password": init_pw})
    assert old_session.status_code == 200
    old_headers = {"Authorization": f"Bearer {old_session.json()['access_token']}"}
    for _ in range(10):
        client.post("/api/auth/login", json={"email": email, "password": "wrong"})
    assert client.post("/api/auth/login", json={"email": email, "password": init_pw}).status_code == 429

    # Đặt lại mật khẩu thành công bằng OTP #4 -> hủy phiên cũ, mở khóa brute-force, mã chỉ dùng 1 lần
    final_pw = "OtpReset@2026"
    ok_reset = client.post(
        "/api/auth/forgot-password/confirm",
        json={"email": email, "otp_code": otp4, "new_password": final_pw},
    )
    assert ok_reset.status_code == 200, ok_reset.text

    # Phiên cũ bị thu hồi ngay
    assert client.get("/api/auth/me", headers=old_headers).status_code == 401
    # Dùng lại OTP #4 lần 2 -> 400
    assert (
        client.post(
            "/api/auth/forgot-password/confirm",
            json={"email": email, "otp_code": otp4, "new_password": "Another@2026"},
        ).status_code
        == 400
    )
    # Đăng nhập bằng mật khẩu mới thành công ngay (đã gỡ khóa 429), mật khẩu cũ -> 401
    assert client.post("/api/auth/login", json={"email": email, "password": final_pw}).status_code == 200
    assert client.post("/api/auth/login", json={"email": email, "password": init_pw}).status_code == 401

    # Audit log không lộ mật khẩu hay OTP
    logs_text = client.get("/api/rbac/audit-logs?limit=50", headers=admin_headers).text
    assert otp4 not in logs_text
    assert final_pw not in logs_text

    # 11. Kiểm tra chế độ SMTP thật (mock smtplib.SMTP)
    sent_messages = []

    class _FakeSMTP:
        def __init__(self, host, port, timeout=None):
            self.host = host
            self.port = port
            self.started_tls = False
            self.logged_in = None

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def ehlo(self):
            return (250, b"ok")

        def starttls(self, context=None):
            self.started_tls = True

        def login(self, user, pw):
            self.logged_in = (user, pw)

        def send_message(self, msg):
            sent_messages.append((self.host, self.port, self.started_tls, self.logged_in, msg))

    monkeypatch.setattr(smtplib, "SMTP", _FakeSMTP)
    monkeypatch.setattr(settings, "smtp_host", "smtp.gmail.com")
    monkeypatch.setattr(settings, "smtp_port", 587)
    monkeypatch.setattr(settings, "smtp_username", "qms@vico.vn")
    monkeypatch.setattr(settings, "smtp_password", "app-pass-16-chars")
    monkeypatch.setattr(settings, "smtp_use_tls", True)
    monkeypatch.setattr(settings, "smtp_use_ssl", False)

    with Session(test_engine) as db:
        for r in db.scalars(select(PasswordResetOtp).where(PasswordResetOtp.email == email)).all():
            r.created_at = datetime.now(UTC) - timedelta(seconds=120)
        db.commit()

    smtp_req = client.post("/api/auth/forgot-password/request", json={"email": email})
    assert smtp_req.status_code == 200, smtp_req.text
    assert smtp_req.json()["delivery_mode"] == "smtp"
    assert len(sent_messages) == 1
    host, port, started_tls, logged_in, msg = sent_messages[0]
    assert (host, port, started_tls, logged_in) == (
        "smtp.gmail.com",
        587,
        True,
        ("qms@vico.vn", "app-pass-16-chars"),
    )
    assert msg["To"] == email
    assert "[VICO QMS]" in msg["Subject"]
