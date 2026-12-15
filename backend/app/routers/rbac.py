import re
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import AuditLog, RolePermission, User, WorkshopUnit
from app.schemas import (
    AdminResetPasswordRequest,
    AuditLogOut,
    BulkPermissionUpdateRequest,
    UserCreateUpdate,
    UserOut,
    UserStatusUpdate,
)
from app.security import (
    ALL_PERMISSION_KEYS,
    ALL_ROLE_CODES,
    PERMISSION_DEFINITIONS,
    ROLE_DEFINITIONS,
    get_role_matrix,
    hash_password,
    require_permission,
    validate_password_strength,
)
from app.services.audit import record_audit_log
from app.services.login_guard import LOGIN_ENTITY, clear_failures

router = APIRouter(prefix="/api/rbac", tags=["rbac"])


_EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validate_user_payload(db: Session, payload: UserCreateUpdate) -> str:
    """Kiểm tra vai trò, email và phân xưởng; trả về email đã chuẩn hóa."""
    if payload.role_code not in ALL_ROLE_CODES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Vai trò '{payload.role_code}' không hợp lệ.",
        )
    email = payload.email.strip().lower()
    if not _EMAIL_PATTERN.match(email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Email '{email}' không đúng định dạng.",
        )
    if payload.workshop_unit_id is None:
        if payload.role_code == "PHAN_XUONG":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tài khoản vai trò Phân xưởng bắt buộc phải gán một phân xưởng.",
            )
    elif db.get(WorkshopUnit, payload.workshop_unit_id) is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Phân xưởng được gán không tồn tại.",
        )
    return email


def _build_matrix_payload(db: Session) -> dict[str, Any]:
    matrix: dict[str, dict[str, bool]] = {}
    for r in ROLE_DEFINITIONS:
        r_code = r["code"]
        matrix[r_code] = get_role_matrix(db, r_code)
    return {
        "roles": ROLE_DEFINITIONS,
        "permissions": [
            {
                "key": p["key"],
                "module": p["module"],
                "label": p["label"],
            }
            for p in PERMISSION_DEFINITIONS
        ],
        "matrix": matrix,
    }


@router.get("/matrix")
def get_rbac_matrix(
    _: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    return _build_matrix_payload(db)


@router.put("/matrix")
def update_rbac_matrix(
    payload: BulkPermissionUpdateRequest,
    actor: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    for item in payload.updates:
        if item.role_code not in ALL_ROLE_CODES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Mã vai trò không hợp lệ: {item.role_code}",
            )
        if item.permission_key not in ALL_PERMISSION_KEYS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Mã quyền không hợp lệ: {item.permission_key}",
            )
        if (
            item.role_code == "ADMIN"
            and item.permission_key == "system_settings.manage_rbac"
            and not item.is_allowed
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Không thể tự khóa quyền quản trị RBAC của vai trò ADMIN.",
            )

        row = db.scalar(
            select(RolePermission).where(
                RolePermission.role_code == item.role_code,
                RolePermission.permission_key == item.permission_key,
            )
        )
        old_val = row.is_allowed if row else None
        if row is None:
            row = RolePermission(
                role_code=item.role_code,
                permission_key=item.permission_key,
                is_allowed=item.is_allowed,
                updated_by=actor.email,
            )
            db.add(row)
        else:
            row.is_allowed = item.is_allowed
            row.updated_by = actor.email

        if old_val != item.is_allowed:
            record_audit_log(
                db,
                entity_type="ROLE_PERMISSION",
                entity_id=f"{item.role_code}:{item.permission_key}",
                action="UPDATE_PERMISSION",
                actor=actor,
                before_json={"is_allowed": old_val},
                after_json={"is_allowed": item.is_allowed},
            )

    db.commit()
    return _build_matrix_payload(db)


@router.post("/reset-defaults")
def reset_rbac_defaults(
    actor: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    before = {r["code"]: get_role_matrix(db, r["code"]) for r in ROLE_DEFINITIONS}
    for perm_def in PERMISSION_DEFINITIONS:
        perm_key = str(perm_def["key"])
        defaults = dict(perm_def["defaults"])  # type: ignore[arg-type]
        for role_code, default_allowed in defaults.items():
            row = db.scalar(
                select(RolePermission).where(
                    RolePermission.role_code == role_code,
                    RolePermission.permission_key == perm_key,
                )
            )
            if row is None:
                db.add(
                    RolePermission(
                        role_code=role_code,
                        permission_key=perm_key,
                        is_allowed=bool(default_allowed),
                        updated_by=actor.email,
                    )
                )
            else:
                row.is_allowed = bool(default_allowed)
                row.updated_by = actor.email

    record_audit_log(
        db,
        entity_type="ROLE_PERMISSION",
        entity_id="ALL",
        action="RESET_DEFAULTS",
        actor=actor,
        before_json=before,
        after_json={"reset": True},
    )
    db.commit()
    return _build_matrix_payload(db)


@router.get("/users", response_model=list[UserOut])
def list_users(
    _: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[User]:
    return list(
        db.scalars(
            select(User).options(joinedload(User.workshop_unit)).order_by(User.id)
        ).all()
    )


@router.post("/users", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreateUpdate,
    actor: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    email = _validate_user_payload(db, payload)
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Email '{email}' đã tồn tại.",
        )

    password_hash: str | None = None
    must_change_password = False
    password_updated_at: datetime | None = None
    if payload.password is not None and payload.password != "":
        validated_pw = validate_password_strength(payload.password)
        password_hash = hash_password(validated_pw)
        must_change_password = bool(payload.must_change_password)
        password_updated_at = datetime.now(UTC)

    user = User(
        email=email,
        full_name=payload.full_name.strip(),
        role_code=payload.role_code,
        workshop_unit_id=payload.workshop_unit_id,
        password_hash=password_hash,
        must_change_password=must_change_password,
        password_updated_at=password_updated_at,
        is_active=payload.is_active,
        created_by=actor.email,
    )
    db.add(user)
    db.flush()
    record_audit_log(
        db,
        entity_type="USER",
        entity_id=user.id,
        action="CREATE",
        actor=actor,
        after_json={
            "email": user.email,
            "role_code": user.role_code,
            "has_password": bool(user.password_hash),
        },
    )
    db.commit()
    return db.scalar(
        select(User).options(joinedload(User.workshop_unit)).where(User.id == user.id)
    )  # type: ignore[return-value]


@router.put("/users/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    payload: UserCreateUpdate,
    actor: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    new_email = _validate_user_payload(db, payload)
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    if new_email != user.email:
        conflict = db.scalar(select(User).where(User.email == new_email, User.id != user.id))
        if conflict is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Email '{new_email}' đã tồn tại.",
            )

    if user.id == actor.id:
        if not payload.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Không thể tự khóa tài khoản của chính mình.",
            )
        if payload.role_code != "ADMIN":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Không thể tự thay đổi vai trò ADMIN của chính mình.",
            )

    before = {
        "full_name": user.full_name,
        "email": user.email,
        "role_code": user.role_code,
        "workshop_unit_id": user.workshop_unit_id,
        "is_active": user.is_active,
    }
    user.email = new_email
    user.full_name = payload.full_name.strip()
    user.role_code = payload.role_code
    user.workshop_unit_id = payload.workshop_unit_id
    user.is_active = payload.is_active

    after: dict[str, Any] = {
        "full_name": user.full_name,
        "email": user.email,
        "role_code": user.role_code,
        "workshop_unit_id": user.workshop_unit_id,
        "is_active": user.is_active,
    }
    if payload.password is not None and payload.password != "":
        validated_pw = validate_password_strength(payload.password)
        user.password_hash = hash_password(validated_pw)
        user.must_change_password = bool(payload.must_change_password)
        user.password_updated_at = datetime.now(UTC)
        after["password_updated"] = True
        clear_failures(db, user)

    record_audit_log(
        db,
        entity_type="USER",
        entity_id=user.id,
        action="UPDATE",
        actor=actor,
        before_json=before,
        after_json=after,
    )
    db.commit()
    return db.scalar(
        select(User).options(joinedload(User.workshop_unit)).where(User.id == user.id)
    )  # type: ignore[return-value]


@router.patch("/users/{user_id}/status", response_model=UserOut)
def update_user_status(
    user_id: int,
    payload: UserStatusUpdate,
    actor: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")
    if user.id == actor.id and not payload.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Không thể tự khóa tài khoản của chính mình.",
        )

    old_active = user.is_active
    user.is_active = payload.is_active
    record_audit_log(
        db,
        entity_type="USER",
        entity_id=user.id,
        action="UNLOCK" if payload.is_active else "LOCK",
        actor=actor,
        before_json={"is_active": old_active},
        after_json={"is_active": user.is_active},
    )
    db.commit()
    return db.scalar(
        select(User).options(joinedload(User.workshop_unit)).where(User.id == user.id)
    )  # type: ignore[return-value]


@router.post("/users/{user_id}/reset-password", response_model=UserOut)
def admin_reset_user_password(
    user_id: int,
    payload: AdminResetPasswordRequest,
    actor: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    new_password = validate_password_strength(payload.new_password)
    user.password_hash = hash_password(new_password)
    user.must_change_password = bool(payload.must_change_password)
    user.password_updated_at = datetime.now(UTC)
    clear_failures(db, user)

    record_audit_log(
        db,
        entity_type="USER",
        entity_id=user.id,
        action="RESET_PASSWORD",
        actor=actor,
        after_json={"must_change_password": user.must_change_password},
    )
    db.commit()
    return db.scalar(
        select(User).options(joinedload(User.workshop_unit)).where(User.id == user.id)
    )  # type: ignore[return-value]


@router.get("/audit-logs", response_model=list[AuditLogOut])
def list_audit_logs(
    _: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
    limit: int = 50,
    logins: bool = False,
) -> list[AuditLog]:
    """logins=true: chỉ nhật ký đăng nhập; mặc định: các thay đổi khác, không lẫn đăng nhập."""
    entity_filter = (
        AuditLog.entity_type == LOGIN_ENTITY
        if logins
        else AuditLog.entity_type != LOGIN_ENTITY
    )
    return list(
        db.scalars(
            select(AuditLog).where(entity_filter).order_by(AuditLog.id.desc()).limit(min(limit, 200))
        ).all()
    )
