from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.config import settings
from app.database import get_db
from app.models import User
from app.schemas import (
    AuthConfigOut,
    AuthSessionOut,
    ChangePasswordRequest,
    DevLoginRequest,
    GoogleLoginRequest,
    PasswordLoginRequest,
    UserOut,
)
from app.security import (
    create_access_token,
    get_current_user,
    get_permissions_for_role,
    hash_password,
    validate_password_strength,
    verify_password,
)
from app.services.audit import record_audit_log

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _build_session(db: Session, user: User) -> AuthSessionOut:
    token = create_access_token(user)
    perms = get_permissions_for_role(db, user.role_code)
    return AuthSessionOut(
        access_token=token,
        user=UserOut.model_validate(user),
        permissions=perms,
        dev_auth_enabled=settings.enable_dev_auth,
    )


@router.get("/config", response_model=AuthConfigOut)
def get_auth_config() -> AuthConfigOut:
    client_id = settings.google_client_id.strip() or None
    return AuthConfigOut(
        dev_auth_enabled=settings.enable_dev_auth,
        password_auth_enabled=True,
        google_sso_enabled=bool(client_id),
        google_client_id=client_id,
    )


@router.get("/dev-personas", response_model=list[UserOut])
def list_dev_personas(db: Annotated[Session, Depends(get_db)]) -> list[User]:
    if not settings.enable_dev_auth:
        return []
    users = db.scalars(
        select(User)
        .options(joinedload(User.workshop_unit))
        .where(User.is_active.is_(True))
        .order_by(User.id)
    ).all()
    return list(users)


@router.post("/dev-login", response_model=AuthSessionOut)
def dev_login(
    payload: DevLoginRequest,
    db: Annotated[Session, Depends(get_db)],
) -> AuthSessionOut:
    if not settings.enable_dev_auth:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Dev Role Switcher đã tắt trong môi trường Production.",
        )

    email = payload.email.strip().lower()
    user = db.scalar(
        select(User)
        .options(joinedload(User.workshop_unit))
        .where(User.email == email, User.is_active.is_(True))
    )
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy tài khoản hoạt động với email '{email}'.",
        )

    return _build_session(db, user)


@router.post("/login", response_model=AuthSessionOut)
def password_login(
    payload: PasswordLoginRequest,
    db: Annotated[Session, Depends(get_db)],
) -> AuthSessionOut:
    email = payload.email.strip().lower()
    user = db.scalar(
        select(User)
        .options(joinedload(User.workshop_unit))
        .where(User.email == email)
    )
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email hoặc mật khẩu không đúng.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản đã bị khóa. Vui lòng liên hệ Quản trị viên.",
        )
    if not user.password_hash:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tài khoản này chưa đặt mật khẩu nội bộ. Vui lòng đăng nhập bằng Google hoặc nhờ Quản trị viên cấp mật khẩu.",
        )
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email hoặc mật khẩu không đúng.",
        )

    return _build_session(db, user)


@router.post("/google-login", response_model=AuthSessionOut)
def google_login(
    payload: GoogleLoginRequest,
    db: Annotated[Session, Depends(get_db)],
) -> AuthSessionOut:
    client_id = settings.google_client_id.strip()
    if not client_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chưa cấu hình GOOGLE_CLIENT_ID trên máy chủ.",
        )

    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token

    try:
        idinfo = id_token.verify_oauth2_token(
            payload.id_token, google_requests.Request(), client_id
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Xác thực Google ID Token thất bại.",
        ) from exc

    if idinfo.get("email_verified") is False:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email Google chưa được xác minh.",
        )

    email = str(idinfo.get("email", "")).strip().lower()
    user = db.scalar(
        select(User)
        .options(joinedload(User.workshop_unit))
        .where(User.email == email)
    )
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Email Google '{email}' chưa được cấp quyền truy cập hệ thống VICO QMS.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Tài khoản '{email}' đã bị khóa. Vui lòng liên hệ Quản trị viên.",
        )

    return _build_session(db, user)


@router.post("/change-password", response_model=UserOut)
def change_password(
    payload: ChangePasswordRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    new_password = validate_password_strength(payload.new_password)

    if current_user.password_hash:
        if not payload.current_password or not verify_password(
            payload.current_password, current_user.password_hash
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Mật khẩu hiện tại không chính xác.",
            )

    current_user.password_hash = hash_password(new_password)
    current_user.must_change_password = False
    current_user.password_updated_at = datetime.now(UTC)

    record_audit_log(
        db,
        entity_type="USER",
        entity_id=current_user.id,
        action="CHANGE_PASSWORD",
        actor=current_user,
        after_json={"self_service": True},
    )
    db.commit()
    return db.scalar(
        select(User)
        .options(joinedload(User.workshop_unit))
        .where(User.id == current_user.id)
    )  # type: ignore[return-value]


@router.get("/me", response_model=AuthSessionOut)
def get_me(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> AuthSessionOut:
    return _build_session(db, current_user)
