"""Nhật ký đăng nhập và chặn dò mật khẩu.

Đếm số lần sai ngay trên nhật ký trong DB nên vẫn đúng khi máy chủ khởi động lại. Không chặn theo
địa chỉ IP vì cả nhà máy đi chung một đường mạng.
"""

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import AuditLog, User
from app.services.audit import record_audit_log

LOGIN_ENTITY = "AUTH_LOGIN"
MAX_FAILED_LOGINS = 10
LOCK_WINDOW = timedelta(minutes=10)


def _entity_id(email: str) -> str:
    return email[:64]


def _client_ip(request: Request) -> str:
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    return (forwarded or (request.client.host if request.client else ""))[:64]


def _record(db: Session, request: Request, email: str, action: str, user: User | None, method: str) -> None:
    record_audit_log(
        db,
        entity_type=LOGIN_ENTITY,
        entity_id=_entity_id(email),
        action=action,
        actor=user,
        actor_email_override=email[:150],
        after_json={"method": method, "ip": _client_ip(request)},
    )
    db.commit()


def ensure_not_locked(db: Session, email: str) -> None:
    since = datetime.now(UTC) - LOCK_WINDOW
    last_reset_id = db.scalar(
        select(func.max(AuditLog.id)).where(
            AuditLog.entity_type == LOGIN_ENTITY,
            AuditLog.entity_id == _entity_id(email),
            AuditLog.action.in_(("LOGIN_SUCCESS", "LOGIN_UNLOCKED")),
        )
    )
    failed = db.scalar(
        select(func.count(AuditLog.id)).where(
            AuditLog.entity_type == LOGIN_ENTITY,
            AuditLog.entity_id == _entity_id(email),
            AuditLog.action == "LOGIN_FAILED",
            AuditLog.created_at >= since,
            AuditLog.id > (last_reset_id or 0),
        )
    )
    if (failed or 0) >= MAX_FAILED_LOGINS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Đã nhập sai mật khẩu {MAX_FAILED_LOGINS} lần. Vui lòng thử lại sau "
                f"{int(LOCK_WINDOW.total_seconds() // 60)} phút hoặc nhờ Admin đặt lại mật khẩu."
            ),
        )


def record_failure(db: Session, request: Request, email: str, user: User | None, method: str = "password") -> None:
    _record(db, request, email, "LOGIN_FAILED", user, method)


def record_success(db: Session, request: Request, user: User, method: str) -> None:
    _record(db, request, user.email, "LOGIN_SUCCESS", user, method)


def clear_failures(db: Session, user: User) -> None:
    """Admin đặt lại mật khẩu thì người dùng đăng nhập được ngay. Không tự commit."""
    record_audit_log(
        db,
        entity_type=LOGIN_ENTITY,
        entity_id=_entity_id(user.email),
        action="LOGIN_UNLOCKED",
        actor_email_override=user.email,
    )
