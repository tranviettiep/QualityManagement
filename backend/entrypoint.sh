#!/bin/sh
set -e

echo "[VICO QMS] Running Alembic database migrations..."
alembic upgrade head

echo "[VICO QMS] Starting FastAPI server..."
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
