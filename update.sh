#!/usr/bin/env bash
# ==============================================================================
# VICO QMS & AI-RCA — Kịch bản cập nhật 1 lệnh trên VPS Ubuntu 24.04 LTS
# Chức năng:
#   1. Sao lưu toàn bộ PostgreSQL + pgvector ra bản nén timestamp trước khi nâng cấp
#   2. Kéo mã nguồn mới nhất từ Git (fast-forward an toàn)
#   3. Dựng & khởi động lại các container vico-qms-* (tự chạy alembic upgrade head)
#   4. Kiểm tra /api/health để xác nhận dịch vụ sẵn sàng 100%
# ==============================================================================
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR"

BACKUP_DIR="${PROJECT_DIR}/backups/postgres"
mkdir -p "$BACKUP_DIR"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
BACKUP_FILE="${BACKUP_DIR}/vico_qms_${TIMESTAMP}.sql.gz"

echo "=== [1/4] Sao lưu PostgreSQL (pgvector) trước khi cập nhật ==="
if docker ps --format '{{.Names}}' | grep -qx 'vico-qms-db'; then
  docker exec vico-qms-db pg_dump -U "${POSTGRES_USER:-vico_qms}" "${POSTGRES_DB:-vico_qms}" \
    | gzip > "$BACKUP_FILE"
  echo "  -> Đã lưu bản sao lưu tại: ${BACKUP_FILE}"
  # Giữ lại 30 bản backup gần nhất để tránh đầy ổ đĩa VPS
  ls -1t "${BACKUP_DIR}"/vico_qms_*.sql.gz 2>/dev/null | tail -n +31 | xargs -r rm -f
else
  echo "  -> Container vico-qms-db chưa chạy (lần cài đặt đầu tiên), bỏ qua pg_dump."
fi

echo "=== [2/4] Đồng bộ mã nguồn mới từ Git ==="
if [ -d ".git" ]; then
  git pull --ff-only
else
  echo "  -> Thư mục chưa gắn Git remote, sử dụng mã nguồn hiện tại trên máy."
fi

echo "=== [3/4] Build & Khởi động lại Docker Compose (DB + Backend + Frontend) ==="
docker compose up -d --build

echo "=== [4/4] Kiểm tra trạng thái sẵn sàng (/api/health) ==="
MAX_RETRIES=25
SLEEP_SEC=2
for i in $(seq 1 "$MAX_RETRIES"); do
  if curl -fsS "http://localhost:${BACKEND_HOST_PORT:-8000}/api/health" >/dev/null 2>&1; then
    echo "✅ Cập nhật thành công! VICO QMS & AI-RCA đang hoạt động ổn định."
    curl -fsS "http://localhost:${BACKEND_HOST_PORT:-8000}/api/health"
    echo ""
    exit 0
  fi
  echo "  ... đang chờ Backend khởi động & chạy Alembic migration (${i}/${MAX_RETRIES})..."
  sleep "$SLEEP_SEC"
done

echo "❌ Backend chưa phản hồi sau $((MAX_RETRIES * SLEEP_SEC))s. Kiểm tra log bằng lệnh: docker compose logs -n 100 backend"
exit 1
