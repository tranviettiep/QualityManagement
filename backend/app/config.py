from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]

DEFAULT_APP_SECRET_KEY = "vico-qms-local-dev-secret-change-in-prod-2026"
DEFAULT_SEED_PASSWORD = "Vico@2026"
MIN_PRODUCTION_SECRET_LENGTH = 32
ENV_FILES = [str(PROJECT_ROOT / ".env"), ".env"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ENV_FILES,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    app_secret_key: str = DEFAULT_APP_SECRET_KEY
    enable_dev_auth: bool = True
    default_seed_password: str = DEFAULT_SEED_PASSWORD
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    database_url: str = (
        "postgresql+psycopg://vico_qms:vico_qms_pass@localhost:5433/vico_qms"
    )

    google_client_id: str = ""

    edge_api_key: str = ""
    edge_minipc_base_url: str = ""

    thingsboard_base_url: str = ""
    thingsboard_username: str = ""
    thingsboard_password: str = ""
    thingsboard_device_id: str = "79c167e0-f089-11f1-932e-8de2b05d79fd"
    thingsboard_device_name: str = "DUC01_VACUUM_PUMP"
    thingsboard_device_access_token: str = ""

    drive_backend: str = "local_sandbox"  # local_sandbox | google_drive
    drive_sandbox_root: str = str(PROJECT_ROOT / "drive_sandbox" / "Ho_so_ky_thuat_VICO")
    google_drive_root_folder_id: str = ""
    google_service_account_file: str = ""
    google_oauth_token_file: str = ""

    # --- Email SMTP & Password Reset OTP ---
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_use_tls: bool = True
    smtp_use_ssl: bool = False
    smtp_from_email: str = ""
    smtp_from_name: str = "VICO QMS"
    smtp_timeout_seconds: int = 15
    otp_expire_minutes: int = 10
    otp_resend_cooldown_seconds: int = 60
    otp_max_attempts: int = 5

    def production_config_errors(self) -> list[str]:
        """Các lỗi cấu hình khiến KHÔNG ĐƯỢC chạy ở APP_ENV=production (rỗng = an toàn)."""
        if not self.is_production:
            return []
        errors: list[str] = []
        secret = (self.app_secret_key or "").strip()
        if secret == DEFAULT_APP_SECRET_KEY or len(secret) < MIN_PRODUCTION_SECRET_LENGTH:
            errors.append(
                "APP_SECRET_KEY còn là giá trị mặc định hoặc quá ngắn "
                f"(< {MIN_PRODUCTION_SECRET_LENGTH} ký tự). Hãy đặt chuỗi ngẫu nhiên dài trong .env "
                "(ví dụ: openssl rand -hex 32). Khóa mặc định nằm công khai trong mã nguồn nên ai cũng "
                "có thể giả mạo phiên đăng nhập."
            )
        return errors

    def assert_safe_for_production(self) -> None:
        errors = self.production_config_errors()
        if errors:
            raise RuntimeError(
                "Từ chối khởi động VICO QMS với APP_ENV=production vì cấu hình chưa an toàn:\n- "
                + "\n- ".join(errors)
            )

    @property
    def smtp_configured(self) -> bool:
        return bool(self.smtp_host.strip())

    @property
    def is_production(self) -> bool:
        return self.app_env.strip().lower() in ("production", "prod")

    @property
    def dev_auth_active(self) -> bool:
        """Đăng nhập không mật khẩu: không bao giờ bật trên môi trường production."""
        return self.enable_dev_auth and not self.is_production

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def resolved_sandbox_root(self) -> Path:
        p = Path(self.drive_sandbox_root)
        if not p.is_absolute():
            p = (PROJECT_ROOT / p).resolve()
        return p


settings = Settings()
