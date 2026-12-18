"""Chốt chặn cấu hình production: khóa bí mật mặc định & OTP không bao giờ in ra log."""

from __future__ import annotations

import pytest

from app.config import DEFAULT_APP_SECRET_KEY, Settings, settings
from app.services import email_service


def _prod(**overrides) -> Settings:
    base = {"app_env": "production", "app_secret_key": "x" * 48}
    return Settings(**{**base, **overrides})


def test_production_refuses_default_or_short_secret_key() -> None:
    with pytest.raises(RuntimeError, match="APP_SECRET_KEY"):
        _prod(app_secret_key=DEFAULT_APP_SECRET_KEY).assert_safe_for_production()
    with pytest.raises(RuntimeError, match="APP_SECRET_KEY"):
        _prod(app_secret_key="ngan").assert_safe_for_production()
    _prod().assert_safe_for_production()  # khóa ngẫu nhiên đủ dài: cho khởi động


def test_non_production_never_blocks_startup_even_with_default_secret() -> None:
    for env in ("development", "staging", "test"):
        Settings(app_env=env, app_secret_key=DEFAULT_APP_SECRET_KEY).assert_safe_for_production()


def test_production_without_smtp_never_prints_otp(monkeypatch, capsys, caplog) -> None:
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "smtp_host", "")
    with pytest.raises(RuntimeError):
        email_service.send_password_reset_otp_email(
            to_email="a@vico.vn", full_name="A", otp_code="123456", expire_minutes=10
        )
    leaked = capsys.readouterr().out + caplog.text
    assert "123456" not in leaked, "Mã OTP không được xuất hiện trong log/console ở production"


def test_development_without_smtp_still_prints_otp_for_testing(monkeypatch, capsys) -> None:
    monkeypatch.setattr(settings, "app_env", "development")
    monkeypatch.setattr(settings, "smtp_host", "")
    mode = email_service.send_password_reset_otp_email(
        to_email="a@vico.vn", full_name="A", otp_code="654321", expire_minutes=10
    )
    assert mode == "console"
    assert "654321" in capsys.readouterr().out
