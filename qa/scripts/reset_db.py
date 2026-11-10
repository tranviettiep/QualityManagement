#!/usr/bin/env python3
"""Safe, fast QA database reset (`qms_test` <- `qms_test_tpl`) + sandbox reset.

G3 Safety Guards (hard fail with exit code != 0):
1. Host must be localhost / 127.0.0.1.
2. Port must be 5434 (never 5432 or 5433 dev DB).
3. Target database name must contain `qms_test` (never `vico_qms`).
4. Template database `qms_test_tpl` must exist and contain `_qa_sentinel(env='TEST')`.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB_URL = "postgresql+psycopg://vico_qms:vico_qms_pass@localhost:5434/qms_test"
TEMPLATE_DB = "qms_test_tpl"
QA_DB_CONTAINER = "qms-qa-db"


def validate_qa_url(raw_url: str) -> tuple[str, int, str, str, str]:
    parsed = urlparse(raw_url)
    host = parsed.hostname or ""
    port = parsed.port
    db_name = (parsed.path or "").lstrip("/")
    user = parsed.username or "vico_qms"
    password = parsed.password or "vico_qms_pass"

    if host not in ("localhost", "127.0.0.1"):
        print(
            f"[FATAL][G3-GUARD] Refusing non-local host '{host}' in URL '{raw_url}'.",
            file=sys.stderr,
        )
        sys.exit(2)
    if port != 5434:
        print(
            f"[FATAL][G3-GUARD] Refusing port {port!r} in URL '{raw_url}'. Only QA port 5434 is permitted!",
            file=sys.stderr,
        )
        sys.exit(2)
    if "qms_test" not in db_name or db_name == TEMPLATE_DB:
        print(
            f"[FATAL][G3-GUARD] Refusing database '{db_name}' in URL '{raw_url}'. Must target 'qms_test'!",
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


def verify_template_sentinel(user: str, password: str, template_db: str) -> None:
    try:
        sentinel_val = run_psql(
            user,
            password,
            template_db,
            "SELECT env FROM _qa_sentinel WHERE id = 1 LIMIT 1;",
        ).strip()
    except Exception as exc:
        print(
            f"[FATAL][G3-GUARD] Failed reading _qa_sentinel from template '{template_db}': {exc}",
            file=sys.stderr,
        )
        sys.exit(3)

    if sentinel_val != "TEST":
        print(
            f"[FATAL][G3-GUARD] Template '{template_db}' sentinel is '{sentinel_val}', expected 'TEST'!",
            file=sys.stderr,
        )
        sys.exit(3)


def reset_sandbox() -> None:
    sandbox_qa = REPO_ROOT / "drive_sandbox_qa"
    sandbox_root = sandbox_qa / "Ho_so_ky_thuat_VICO"
    tpl_snapshot = sandbox_qa / ".tpl_snapshot"

    sandbox_qa.mkdir(parents=True, exist_ok=True)
    for child in sandbox_qa.iterdir():
        if child.name == ".tpl_snapshot":
            continue
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()

    if tpl_snapshot.exists():
        shutil.copytree(tpl_snapshot, sandbox_root)
    else:
        sandbox_root.mkdir(parents=True, exist_ok=True)


def reset_db(raw_url: str, template_db: str = TEMPLATE_DB) -> float:
    t0 = time.perf_counter()
    _, _, db_name, user, password = validate_qa_url(raw_url)
    verify_template_sentinel(user, password, template_db)

    # Terminate active connections to both template and target DB, then clone in a single session
    run_psql(
        user,
        password,
        "postgres",
        f"""
        SELECT pg_terminate_backend(pid)
        FROM pg_stat_activity
        WHERE datname IN ('{template_db}', '{db_name}') AND pid <> pg_backend_pid();
        """,
    )
    run_psql(user, password, "postgres", f"DROP DATABASE IF EXISTS {db_name} WITH (FORCE);")
    run_psql(user, password, "postgres", f"CREATE DATABASE {db_name} TEMPLATE {template_db};")

    # Verify target DB sentinel
    verify_template_sentinel(user, password, db_name)

    # Reset drive_sandbox_qa/
    reset_sandbox()

    elapsed = time.perf_counter() - t0
    print(f"[reset_db] OK — '{db_name}' cloned from '{template_db}' + sandbox reset in {elapsed:.2f}s")
    return elapsed


def main() -> None:
    parser = argparse.ArgumentParser(description="Safe QA database reset from qms_test_tpl.")
    parser.add_argument(
        "pos_url",
        nargs="?",
        default=None,
        help="Optional positional database URL.",
    )
    parser.add_argument(
        "--db-url",
        default=None,
        help="Target QA database URL (must be port 5434 and contain qms_test).",
    )
    parser.add_argument(
        "--template",
        default=TEMPLATE_DB,
        help="Template database name (default: qms_test_tpl).",
    )
    args = parser.parse_args()
    raw_url = (
        args.db_url
        or args.pos_url
        or os.environ.get("QA_DATABASE_URL")
        or os.environ.get("TEST_DATABASE_URL")
        or os.environ.get("DATABASE_URL")
        or DEFAULT_DB_URL
    )
    reset_db(raw_url, template_db=args.template)


if __name__ == "__main__":
    main()
