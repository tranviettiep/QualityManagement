"""Link album ảnh gửi Zalo: có hạn dùng và thu hồi được.

Người ngoài chỉ mở được khi link còn hạn. Ảnh hiển thị bên trong phần mềm dùng chung đường dẫn với
album nhưng thẻ <img> không gửi được token đăng nhập, nên kèm khóa xem ảnh `k` ngắn hạn do máy chủ ký.
Thu hồi = đổi mã chia sẻ, khi đó cả link cũ lẫn khóa xem ảnh cũ đều hết tác dụng.
"""

import hashlib
import hmac
import secrets
from datetime import UTC, date, datetime, timedelta

from app.config import settings
from app.models import ALBUM_LINK_DAYS, DailyReport


def _photo_key(share_token: str, day: date) -> str:
    message = f"album-photo:{share_token}:{day.isoformat()}".encode()
    return hmac.new(settings.app_secret_key.encode(), message, hashlib.sha256).hexdigest()[:32]


def album_photo_key(report: DailyReport) -> str:
    return _photo_key(report.album_share_token, datetime.now(UTC).date())


def is_valid_photo_key(report: DailyReport, key: str | None) -> bool:
    if not key:
        return False
    today = datetime.now(UTC).date()
    return any(
        hmac.compare_digest(_photo_key(report.album_share_token, day), key)
        for day in (today, today - timedelta(days=1))
    )


def album_photo_url(report: DailyReport, attachment_id: int, *, signed: bool = True) -> str:
    url = f"/api/reports/public-album/{report.album_share_token}/photos/{attachment_id}"
    return f"{url}?k={album_photo_key(report)}" if signed else url


def is_album_link_active(report: DailyReport) -> bool:
    expires_at = report.album_expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    return datetime.now(UTC) < expires_at


def renew_album_link(report: DailyReport) -> None:
    report.album_expires_at = datetime.now(UTC) + timedelta(days=ALBUM_LINK_DAYS)


def revoke_album_link(report: DailyReport) -> None:
    """Link đã gửi mất tác dụng ngay. Mã mới chưa chia sẻ cho ai nên đặt sẵn là hết hạn."""
    report.album_share_token = secrets.token_urlsafe(18)
    report.album_expires_at = datetime.now(UTC)
