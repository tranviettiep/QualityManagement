from typing import Any
from sqlalchemy.orm import Session

from app.models import AuditLog, User


def record_audit_log(
    db: Session,
    *,
    entity_type: str,
    entity_id: str | int,
    action: str,
    actor: User | None = None,
    actor_email_override: str | None = None,
    before_json: dict[str, Any] | None = None,
    after_json: dict[str, Any] | None = None,
) -> AuditLog:
    # Thao tác hàng loạt ghép nhiều mã vào một ô 64 ký tự; danh sách đầy đủ nằm ở after_json
    entity_ref = str(entity_id)
    if len(entity_ref) > 64:
        entity_ref = entity_ref[:63].rsplit(",", 1)[0] + "…"
    entry = AuditLog(
        entity_type=entity_type,
        entity_id=entity_ref,
        action=action,
        actor_user_id=actor.id if actor else None,
        actor_email=actor_email_override or (actor.email if actor else "system"),
        before_json=before_json,
        after_json=after_json,
    )
    db.add(entry)
    return entry
