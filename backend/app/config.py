from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]
ENV_FILES = [str(PROJECT_ROOT / ".env"), ".env"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ENV_FILES,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    app_secret_key: str = "vico-qms-local-dev-secret-change-in-prod-2026"
    enable_dev_auth: bool = True
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    database_url: str = (
        "postgresql+psycopg://vico_qms:vico_qms_pass@localhost:5433/vico_qms"
    )

    google_client_id: str = ""

    drive_backend: str = "local_sandbox"  # local_sandbox | google_drive
    drive_sandbox_root: str = str(PROJECT_ROOT / "drive_sandbox" / "Ho_so_ky_thuat_VICO")
    google_drive_root_folder_id: str = ""
    google_service_account_file: str = ""
    google_oauth_token_file: str = ""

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
