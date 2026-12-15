from datetime import UTC, datetime, timedelta
import hashlib
import hmac
import math
import re
import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.config import settings
from app.database import get_db
from app.models import PasswordResetOtp, User
from app.schemas import (
    AuthConfigOut,
    AuthSessionOut,
    ChangePasswordOut,
    ChangePasswordRequest,
    DevLoginRequest,
    ForgotPasswordConfirmIn,
    ForgotPasswordConfirmOut,
    ForgotPasswordRequestIn,
    ForgotPasswordRequestOut,
    GoogleLoginRequest,
    PasswordLoginRequest,
    UserOut,
)
from app.security import (
    bearer_scheme,
    create_access_token,
    decode_access_token,
    get_permissions_for_role,
    get_session_user,
    hash_password,
    validate_password_strength,
    verify_password,
)
from app.services import login_guard
from app.services.audit import record_audit_log
from app.services.email_service import send_password_reset_otp_email

router = APIRouter(prefix="/api/auth", tags=["auth"])

_EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_OTP_PATTERN = re.compile(r"^\d{6}$")
_UNKNOWN_EMAIL_COOLDOWN: dict[str, datetime] = {}


def _generate_otp_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def _hash_otp(email: str, otp_code: str) -> str:
    salt = secrets.token_hex(16)
    digest = hmac.new(
        settings.app_secret_key.encode("utf-8"),
        f"pwd-otp:{salt}:{email}:{otp_code}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{salt}${digest}"


def _verify_otp_hash(email: str, otp_code: str, stored_hash: str) -> bool:
    parts = stored_hash.split("$", 1)
    if len(parts) != 2:
        return False
    salt, expected_digest = parts
    candidate = hmac.new(
        settings.app_secret_key.encode("utf-8"),
        f"pwd-otp:{salt}:{email}:{otp_code}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(candidate, expected_digest)


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def _client_ip(request: Request) -> str:
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    return (forwarded or (request.client.host if request.client else ""))[:64]


def _build_session(
    db: Session, user: User, signed_in_at: int | None = None
) -> AuthSessionOut:
    token = create_access_token(user, signed_in_at=signed_in_at)
    perms = get_permissions_for_role(db, user.role_code)
    return AuthSessionOut(
        access_token=token,
        user=UserOut.model_validate(user),
        permissions=perms,
        dev_auth_enabled=settings.dev_auth_active,
    )


@router.get("/config", response_model=AuthConfigOut)
def get_auth_config() -> AuthConfigOut:
    client_id = settings.google_client_id.strip() or None
    return AuthConfigOut(
        dev_auth_enabled=settings.dev_auth_active,
        password_auth_enabled=True,
        google_sso_enabled=bool(client_id),
        google_client_id=client_id,
    )


@router.get("/dev-personas", response_model=list[UserOut])
def list_dev_personas(db: Annotated[Session, Depends(get_db)]) -> list[User]:
    if not settings.dev_auth_active:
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
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> AuthSessionOut:
    if not settings.dev_auth_active:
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

    login_guard.record_success(db, request, user, "dev")
    return _build_session(db, user)


@router.post("/login", response_model=AuthSessionOut)
def password_login(
    payload: PasswordLoginRequest,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> AuthSessionOut:
    email = payload.email.strip().lower()
    if not email or not payload.password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vui lòng nhập email và mật khẩu.",
        )
    login_guard.ensure_not_locked(db, email)
    user = db.scalar(
        select(User)
        .options(joinedload(User.workshop_unit))
        .where(User.email == email)
    )
    if user is None:
        login_guard.record_failure(db, request, email, None)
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
        login_guard.record_failure(db, request, email, user)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email hoặc mật khẩu không đúng.",
        )

    login_guard.record_success(db, request, user, "password")
    return _build_session(db, user)


@router.post("/google-login", response_model=AuthSessionOut)
def google_login(
    payload: GoogleLoginRequest,
    request: Request,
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

    login_guard.record_success(db, request, user, "google")
    return _build_session(db, user)


@router.post("/change-password", response_model=ChangePasswordOut)
def change_password(
    payload: ChangePasswordRequest,
    current_user: Annotated[User, Depends(get_session_user)],
    db: Annotated[Session, Depends(get_db)],
) -> ChangePasswordOut:
    new_password = validate_password_strength(payload.new_password)

    if current_user.password_hash:
        if not payload.current_password or not verify_password(
            payload.current_password, current_user.password_hash
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Mật khẩu hiện tại không chính xác.",
            )
        if verify_password(new_password, current_user.password_hash):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Mật khẩu mới phải khác mật khẩu hiện tại.",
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
    db.refresh(current_user)
    # Mọi phiên cũ vừa hết hiệu lực; cấp phiên mới cho chính thiết bị đang đổi mật khẩu
    return ChangePasswordOut(
        **UserOut.model_validate(current_user).model_dump(),
        access_token=create_access_token(current_user),
    )


@router.get("/me", response_model=AuthSessionOut)
def get_me(
    current_user: Annotated[User, Depends(get_session_user)],
    credentials: Annotated[HTTPAuthorizationCredentials, Depends(bearer_scheme)],
    db: Annotated[Session, Depends(get_db)],
) -> AuthSessionOut:
    signed_in_at = int(decode_access_token(credentials.credentials)["signed_in_at"])
    return _build_session(db, current_user, signed_in_at=signed_in_at)


@router.post("/forgot-password/request", response_model=ForgotPasswordRequestOut)
def request_password_reset_otp(
    payload: ForgotPasswordRequestIn,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> ForgotPasswordRequestOut:
    """Bước 1 Quên mật khẩu: sinh mã OTP 6 chữ số (hash lưu DB), gửi email hoặc in log test."""
    email = (payload.email or "").strip().lower()
    if not _EMAIL_PATTERN.match(email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Địa chỉ email không đúng định dạng.",
        )

    now = datetime.now(UTC)
    cooldown = max(1, int(settings.otp_resend_cooldown_seconds or 60))
    expire_minutes = max(1, int(settings.otp_expire_minutes or 10))

    latest_otp = db.scalar(
        select(PasswordResetOtp)
        .where(PasswordResetOtp.email == email)
        .order_by(PasswordResetOtp.id.desc())
        .limit(1)
    )
    last_sent_at: datetime | None = (
        _as_utc(latest_otp.created_at)
        if latest_otp is not None
        else _UNKNOWN_EMAIL_COOLDOWN.get(email)
    )
    if last_sent_at is not None:
        elapsed = (now - last_sent_at).total_seconds()
        if elapsed < cooldown:
            wait_sec = max(1, math.ceil(cooldown - elapsed))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Bạn vừa yêu cầu mã OTP. Vui lòng đợi {wait_sec} giây trước khi gửi lại.",
            )

    user = db.scalar(select(User).where(User.email == email))
    delivery_mode: str = "smtp" if settings.smtp_configured else "console"

    if user is not None and user.is_active:
        # Vô hiệu toàn bộ mã OTP cũ chưa dùng trước khi cấp mã mới
        active_otps = list(
            db.scalars(
                select(PasswordResetOtp).where(
                    PasswordResetOtp.user_id == user.id,
                    PasswordResetOtp.used_at.is_(None),
                )
            ).all()
        )
        for old_otp in active_otps:
            old_otp.used_at = now

        otp_code = _generate_otp_code()
        otp_row = PasswordResetOtp(
            user_id=user.id,
            email=email,
            otp_hash=_hash_otp(email, otp_code),
            expires_at=now + timedelta(minutes=expire_minutes),
            attempts=0,
            requested_ip=_client_ip(request),
            created_at=now,
        )
        db.add(otp_row)
        db.flush()

        try:
            delivery_mode = send_password_reset_otp_email(
                to_email=user.email,
                full_name=user.full_name,
                otp_code=otp_code,
                expire_minutes=expire_minutes,
            )
        except RuntimeError as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Không thể gửi email mã xác thực lúc này. Vui lòng thử lại sau hoặc báo Quản trị hệ thống.",
            ) from exc

        record_audit_log(
            db,
            entity_type="USER",
            entity_id=user.id,
            action="FORGOT_PASSWORD_OTP_SENT",
            actor=user,
            after_json={
                "delivery_mode": delivery_mode,
                "expires_in_minutes": expire_minutes,
                "ip": _client_ip(request),
            },
        )
        db.commit()
        _UNKNOWN_EMAIL_COOLDOWN.pop(email, None)
    else:
        _UNKNOWN_EMAIL_COOLDOWN[email] = now

    if delivery_mode == "console":
        msg = (
            "Nếu email tồn tại và đang hoạt động, mã OTP 6 chữ số đã được tạo "
            "(chế độ thử nghiệm: xem mã OTP trong log máy chủ backend)."
        )
    else:
        msg = (
            "Nếu email tồn tại và đang hoạt động trong hệ thống, mã xác thực OTP 6 chữ số "
            "đã được gửi tới hộp thư của bạn."
        )

    return ForgotPasswordRequestOut(
        message=msg,
        cooldown_seconds=cooldown,
        expires_in_minutes=expire_minutes,
        delivery_mode="smtp" if delivery_mode == "smtp" else "console",
    )


@router.post("/forgot-password/confirm", response_model=ForgotPasswordConfirmOut)
def confirm_password_reset_otp(
    payload: ForgotPasswordConfirmIn,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> ForgotPasswordConfirmOut:
    """Bước 2 Quên mật khẩu: xác thực mã OTP 6 số và cập nhật mật khẩu mới."""
    email = (payload.email or "").strip().lower()
    if not _EMAIL_PATTERN.match(email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Địa chỉ email không đúng định dạng.",
        )

    otp_clean = re.sub(r"\s+", "", payload.otp_code or "")
    if not _OTP_PATTERN.match(otp_clean):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mã OTP phải gồm đúng 6 chữ số.",
        )

    new_password = validate_password_strength(payload.new_password)
    now = datetime.now(UTC)
    max_attempts = max(1, int(settings.otp_max_attempts or 5))

    user = db.scalar(select(User).where(User.email == email, User.is_active.is_(True)))
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mã OTP không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu gửi lại mã mới.",
        )

    otp_row = db.scalar(
        select(PasswordResetOtp)
        .where(
            PasswordResetOtp.user_id == user.id,
            PasswordResetOtp.email == email,
            PasswordResetOtp.used_at.is_(None),
        )
        .order_by(PasswordResetOtp.id.desc())
        .limit(1)
        # Khóa dòng để các lần đoán gửi cùng lúc phải xếp hàng, nếu không giới hạn số lần sai vô hiệu
        .with_for_update()
    )
    if otp_row is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mã OTP không hợp lệ hoặc đã được sử dụng. Vui lòng yêu cầu gửi lại mã mới.",
        )

    if now > _as_utc(otp_row.expires_at):
        otp_row.used_at = now
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mã OTP đã hết hạn. Vui lòng bấm Gửi lại mã để nhận mã mới.",
        )

    if otp_row.attempts >= max_attempts:
        otp_row.used_at = now
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Bạn đã nhập sai mã OTP quá {max_attempts} lần. Mã đã bị hủy, vui lòng yêu cầu mã mới.",
        )

    if not _verify_otp_hash(email, otp_clean, otp_row.otp_hash):
        otp_row.attempts += 1
        remaining = max(0, max_attempts - otp_row.attempts)
        if remaining == 0:
            otp_row.used_at = now
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Mã OTP không chính xác. Bạn đã nhập sai {max_attempts}/{max_attempts} lần "
                    "nên mã đã bị hủy, vui lòng yêu cầu gửi lại mã mới."
                ),
            )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Mã OTP không chính xác (còn {remaining} lần thử).",
        )

    # Mã OTP chính xác -> cập nhật mật khẩu, thu hồi mọi phiên cũ, mở khóa đăng nhập
    user.password_hash = hash_password(new_password)
    user.must_change_password = False
    user.password_updated_at = now
    otp_row.used_at = now

    other_unused = list(
        db.scalars(
            select(PasswordResetOtp).where(
                PasswordResetOtp.user_id == user.id,
                PasswordResetOtp.used_at.is_(None),
                PasswordResetOtp.id != otp_row.id,
            )
        ).all()
    )
    for row in other_unused:
        row.used_at = now

    login_guard.clear_failures(db, user)
    record_audit_log(
        db,
        entity_type="USER",
        entity_id=user.id,
        action="RESET_PASSWORD_VIA_OTP",
        actor=user,
        after_json={"via": "email_otp", "ip": _client_ip(request)},
    )
    db.commit()

    return ForgotPasswordConfirmOut(
        message="Đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới ngay bây giờ."
    )
