import os
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.database import Base, get_db
from app.main import app
from app.services.drive_adapter import LocalSandboxDriveAdapter, get_drive_adapter
from app.services.seed import seed_master_data

ADMIN_PG_URL = os.getenv(
    "TEST_PG_ADMIN_URL",
    "postgresql://vico_qms:vico_qms_pass@localhost:5433/postgres",
)
TEST_DB_NAME = "vico_qms_pytest"
TEST_DATABASE_URL = os.getenv(
    "TEST_DATABASE_URL",
    f"postgresql+psycopg://vico_qms:vico_qms_pass@localhost:5433/{TEST_DB_NAME}",
)


def _ensure_test_db() -> None:
    with psycopg.connect(ADMIN_PG_URL, autocommit=True) as conn:
        exists = conn.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (TEST_DB_NAME,)
        ).fetchone()
        if not exists:
            conn.execute(f'CREATE DATABASE "{TEST_DB_NAME}"')


@pytest.fixture(scope="session")
def test_engine():
    _ensure_test_db()
    eng = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    with eng.begin() as conn:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    yield eng
    eng.dispose()


@pytest.fixture()
def client_and_sandbox(test_engine, tmp_path: Path):
    Base.metadata.drop_all(bind=test_engine)
    Base.metadata.create_all(bind=test_engine)

    TestingSessionLocal = sessionmaker(
        bind=test_engine, autoflush=False, autocommit=False
    )
    sandbox_root = tmp_path / "Ho_so_ky_thuat_VICO"
    sandbox_adapter = LocalSandboxDriveAdapter(sandbox_root)

    with TestingSessionLocal() as db:
        seed_master_data(db, drive_adapter=sandbox_adapter)

    def _override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_drive_adapter] = lambda: sandbox_adapter

    with TestClient(app) as c:
        yield c, sandbox_root

    app.dependency_overrides.clear()


def login_headers(client: TestClient, email: str) -> dict[str, str]:
    resp = client.post("/api/auth/dev-login", json={"email": email})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}
