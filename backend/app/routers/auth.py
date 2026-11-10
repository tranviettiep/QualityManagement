from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.config import settings
from app.database import get_db
from app.models import User
from app.schemas import AuthSessionOut, DevLoginRequest, GoogleLoginRequest, UserOut
from app.security import create_access_token, get_current_user, get_permissions_for_role

router = APIRouter(prefix="/api/auth", tags=["auth"])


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

    token = create_access_token(user)
    perms = get_permissions_for_role(db, user.role_code)
    return AuthSessionOut(
        access_token=token,
        user=UserOut.model_validate(user),
        permissions=perms,
        dev_auth_enabled=settings.enable_dev_auth,
    )


@router.post("/google-login", response_model=AuthSessionOut)
def google_login(
    payload: GoogleLoginRequest,
    db: Annotated[Session, Depends(get_db)],
) -> AuthSessionOut:
    if not settings.google_client_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chưa cấu hình GOOGLE_CLIENT_ID trên máy chủ.",
        )

    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token

    try:
        idinfo = id_token.verify_oauth2_token(
            payload.id_token, google_requests.Request(), settings.google_client_id
        )
        email = str(idinfo.get("email", "")).strip().lower()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Xác thực Google ID Token thất bại.",
        ) from exc

    user = db.scalar(
        select(User)
        .options(joinedload(User.workshop_unit))
        .where(User.email == email, User.is_active.is_(True))
    )
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Email Google '{email}' chưa được cấp quyền truy cập hệ thống VICO QMS.",
        )

    token = create_access_token(user)
    perms = get_permissions_for_role(db, user.role_code)
    return AuthSessionOut(
        access_token=token,
        user=UserOut.model_validate(user),
        permissions=perms,
        dev_auth_enabled=settings.enable_dev_auth,
    )


@router.get("/me", response_model=AuthSessionOut)
def get_me(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> AuthSessionOut:
    token = create_access_token(current_user)
    perms = get_permissions_for_role(db, current_user.role_code)
    return AuthSessionOut(
        access_token=token,
        user=UserOut.model_validate(current_user),
        permissions=perms,
        dev_auth_enabled=settings.enable_dev_auth,
    )
