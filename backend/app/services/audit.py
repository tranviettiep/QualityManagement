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
    entry = AuditLog(
        entity_type=entity_type,
        entity_id=str(entity_id),
        action=action,
        actor_user_id=actor.id if actor else None,
        actor_email=actor_email_override or (actor.email if actor else "system"),
        before_json=before_json,
        after_json=after_json,
    )
    db.add(entry)
    return entry
