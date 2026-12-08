#!/usr/bin/env python3
"""Build deterministic QA template database `qms_test_tpl` on port 5434.

Steps performed:
1. Validate target URL (must be localhost/127.0.0.1 port 5434, db name containing `qms_test`).
2. Recreate `qms_test_tpl` clean on `db-qa` (port 5434).
3. Enable `CREATE EXTENSION IF NOT EXISTS vector`.
4. Run `alembic upgrade head` against `qms_test_tpl`.
5. Run `seed_master_data` (7 persona accounts + master catalog) with deterministic timestamps/tokens.
6. Create `_qa_sentinel(env='TEST')` table in `qms_test_tpl`.
7. Snapshot seeded `drive_sandbox_qa/Ho_so_ky_thuat_VICO` into `drive_sandbox_qa/.tpl_snapshot`
   and clone `qms_test` from `qms_test_tpl`.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB_URL = "postgresql+psycopg://vico_qms:vico_qms_pass@localhost:5434/qms_test"
TEMPLATE_DB = "qms_test_tpl"
TARGET_DB = "qms_test"
QA_DB_CONTAINER = "qms-qa-db"
QA_BACKEND_CONTAINER = "qms-qa-backend"


def validate_qa_url(raw_url: str) -> tuple[str, int, str, str, str]:
    parsed = urlparse(raw_url)
    host = parsed.hostname or ""
    port = parsed.port
    db_name = (parsed.path or "").lstrip("/")
    user = parsed.username or "vico_qms"
    password = parsed.password or "vico_qms_pass"

    if host not in ("localhost", "127.0.0.1"):
        print(
            f"[FATAL][G3-GUARD] Refusing non-local host '{host}'. Only localhost/127.0.0.1 allowed.",
            file=sys.stderr,
        )
        sys.exit(2)
    if port != 5434:
        print(
            f"[FATAL][G3-GUARD] Refusing port {port!r} in URL '{raw_url}'. QA scripts ONLY run on port 5434.",
            file=sys.stderr,
        )
        sys.exit(2)
    if "qms_test" not in db_name:
        print(
            f"[FATAL][G3-GUARD] Refusing database '{db_name}'. Database name must contain 'qms_test'.",
            file=sys.stderr,
        )
        sys.exit(2)
    return host, port, db_name, user, password


def run_psql(user: str, password: str, db: str, sql: str) -> str:
    """Execute SQL against port 5434 via psycopg (if available) or docker exec qms-qa-db."""
    try:
        import psycopg  # type: ignore

        conn_str = f"postgresql://{user}:{password}@127.0.0.1:5434/{db}"
        with psycopg.connect(conn_str, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
                if cur.description:
                    rows = cur.fetchall()
                    return "\n".join("\t".join(str(c) for c in r) for r in rows)
                return ""
    except ImportError:
        cmd = [
            "docker",
            "exec",
            "-i",
            "-e",
            f"PGPASSWORD={password}",
            QA_DB_CONTAINER,
            "psql",
            "-h",
            "127.0.0.1",
            "-p",
            "5432",
            "-U",
            user,
            "-d",
            db,
            "-v",
            "ON_ERROR_STOP=1",
            "-t",
            "-A",
            "-c",
            sql,
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if res.returncode != 0:
            raise RuntimeError(f"psql failed ({res.returncode}): {res.stderr.strip()}")
        return res.stdout.strip()


def build_template(raw_url: str) -> None:
    _, _, _, user, password = validate_qa_url(raw_url)

    print(f"[build_template] 1/5 Recreating template database '{TEMPLATE_DB}' on port 5434...")
    run_psql(
        user,
        password,
        "postgres",
        f"""
        SELECT pg_terminate_backend(pid)
        FROM pg_stat_activity
        WHERE datname IN ('{TEMPLATE_DB}', '{TARGET_DB}') AND pid <> pg_backend_pid();
        """,
    )
    run_psql(
        user,
        password,
        "postgres",
        f"ALTER DATABASE {TEMPLATE_DB} WITH is_template FALSE;",
    ) if TEMPLATE_DB in run_psql(
        user,
        password,
        "postgres",
        f"SELECT datname FROM pg_database WHERE datname = '{TEMPLATE_DB}';",
    ) else None
    run_psql(user, password, "postgres", f"DROP DATABASE IF EXISTS {TEMPLATE_DB} WITH (FORCE);")
    run_psql(user, password, "postgres", f"CREATE DATABASE {TEMPLATE_DB};")
    run_psql(user, password, TEMPLATE_DB, "CREATE EXTENSION IF NOT EXISTS vector;")

    print(f"[build_template] 2/5 Running Alembic migrations (upgrade head) on '{TEMPLATE_DB}'...")
    tpl_container_url = f"postgresql+psycopg://{user}:{password}@db-qa:5432/{TEMPLATE_DB}"
    alembic_cmd = [
        "docker",
        "exec",
        "-e",
        f"DATABASE_URL={tpl_container_url}",
        "-e",
        "OPENAI_API_KEY=",
        "-e",
        "GEMINI_API_KEY=",
        "-e",
        "ANTHROPIC_API_KEY=",
        QA_BACKEND_CONTAINER,
        "alembic",
        "upgrade",
        "head",
    ]
    res = subprocess.run(alembic_cmd, capture_output=True, text=True, check=False)
    if res.returncode != 0:
        print(res.stdout)
        print(res.stderr, file=sys.stderr)
        sys.exit(1)

    print(f"[build_template] 3/5 Preparing clean sandbox & running seed_master_data on '{TEMPLATE_DB}'...")
    sandbox_qa = REPO_ROOT / "drive_sandbox_qa"
    sandbox_root = sandbox_qa / "Ho_so_ky_thuat_VICO"
    tpl_snapshot = sandbox_qa / ".tpl_snapshot"
    if sandbox_root.exists():
        shutil.rmtree(sandbox_root)
    if tpl_snapshot.exists():
        shutil.rmtree(tpl_snapshot)
    sandbox_root.mkdir(parents=True, exist_ok=True)

    seed_py = (
        "import secrets, sqlalchemy as sa\n"
        "from datetime import UTC, datetime\n"
        "# Make secrets.token_urlsafe deterministic during template build\n"
        "_counter = [0]\n"
        "def _det_token(n=18):\n"
        "    _counter[0] += 1\n"
        "    return f'qa_seed_album_token_{_counter[0]:04d}'\n"
        "secrets.token_urlsafe = _det_token\n"
        "from app.database import SessionLocal\n"
        "from app.services.drive_adapter import get_drive_adapter\n"
        "from app.services.seed import seed_master_data\n"
        "with SessionLocal() as db:\n"
        "    seed_master_data(db, drive_adapter=get_drive_adapter())\n"
        "    # Clear any AI provider keys and normalize timestamps for deterministic dumps\n"
        "    db.execute(sa.text(\"UPDATE ai_provider_configs SET openai_api_key=NULL, gemini_api_key=NULL, anthropic_api_key=NULL, updated_at='2026-10-25T00:00:00+00:00'\"))\n"
        "    db.execute(sa.text(\"UPDATE kaizen_report_documents SET approved_at='2026-10-25T00:00:00+00:00'\"))\n"
        "    db.commit()\n"
    )
    seed_cmd = [
        "docker",
        "exec",
        "-e",
        f"DATABASE_URL={tpl_container_url}",
        "-e",
        "DRIVE_SANDBOX_ROOT=/app/drive_sandbox_qa/Ho_so_ky_thuat_VICO",
        "-e",
        "OPENAI_API_KEY=",
        "-e",
        "GEMINI_API_KEY=",
        "-e",
        "ANTHROPIC_API_KEY=",
        QA_BACKEND_CONTAINER,
        "python",
        "-c",
        seed_py,
    ]
    res = subprocess.run(seed_cmd, capture_output=True, text=True, check=False)
    if res.returncode != 0:
        print(res.stdout)
        print(res.stderr, file=sys.stderr)
        sys.exit(1)

    shutil.copytree(sandbox_root, tpl_snapshot)

    print(f"[build_template] 4/5 Creating _qa_sentinel(env='TEST') in '{TEMPLATE_DB}'...")
    run_psql(
        user,
        password,
        TEMPLATE_DB,
        """
        CREATE TABLE IF NOT EXISTS _qa_sentinel (
            id INT PRIMARY KEY DEFAULT 1,
            env VARCHAR(32) NOT NULL CHECK (env = 'TEST'),
            created_at TIMESTAMPTZ NOT NULL DEFAULT '2026-10-25T00:00:00+00:00'
        );
        TRUNCATE TABLE _qa_sentinel;
        INSERT INTO _qa_sentinel (id, env, created_at) VALUES (1, 'TEST', '2026-10-25T00:00:00+00:00');
        """,
    )
    run_psql(user, password, TEMPLATE_DB, "VACUUM FREEZE ANALYZE;")
    run_psql(user, password, "postgres", f"ALTER DATABASE {TEMPLATE_DB} WITH is_template TRUE;")

    print(f"[build_template] 5/5 Cloning '{TARGET_DB}' from '{TEMPLATE_DB}' via reset_db.py...")
    reset_script = Path(__file__).resolve().parent / "reset_db.py"
    subprocess.run([sys.executable, str(reset_script), "--db-url", raw_url], check=True)
    print(f"[build_template] OK — '{TEMPLATE_DB}' and '{TARGET_DB}' are ready.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build QA template database qms_test_tpl.")
    parser.add_argument(
        "--db-url",
        default=os.environ.get("QA_DATABASE_URL")
        or os.environ.get("TEST_DATABASE_URL")
        or os.environ.get("DATABASE_URL")
        or DEFAULT_DB_URL,
        help="Target QA database URL (must be port 5434 and contain qms_test).",
    )
    args = parser.parse_args()
    build_template(args.db_url)


if __name__ == "__main__":
    main()
