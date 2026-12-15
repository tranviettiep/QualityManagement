import base64
from datetime import UTC, datetime, timedelta
import hashlib
import html
import json
import os
from pathlib import Path
import secrets
import time
from typing import Annotated, Any
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse
from google.auth.exceptions import GoogleAuthError
from googleapiclient.errors import HttpError as GoogleHttpError
import httpx
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import PROJECT_ROOT, settings
from app.database import get_db
from app.models import Product, User
from app.security import require_permission
from app.services.audit import record_audit_log
from app.services.drive_adapter import (
    PRODUCT_REQUIRED_SUBFOLDERS,
    RAG_ALLOWED_SUBFOLDERS,
    RAG_FORBIDDEN_SUBFOLDERS,
    DriveAdapter,
    drive_access_denied_reason,
    get_drive_adapter,
)

router = APIRouter(prefix="/api/drive", tags=["drive"])


class SyncDriveRequest(BaseModel):
    existing_folder_ref: str | None = None


class ManualDriveFolderRequest(BaseModel):
    folder_url_or_ref: str | None = None


@router.get("/policy")
def get_drive_policy(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    return {
        "backend": drive_adapter.backend_name,
        "required_subfolders": list(PRODUCT_REQUIRED_SUBFOLDERS),
        "rag_allowed_subfolders": sorted(RAG_ALLOWED_SUBFOLDERS),
        "rag_forbidden_subfolders": sorted(RAG_FORBIDDEN_SUBFOLDERS),
    }


@router.get("/products/{product_id}/inspect")
def inspect_product_drive_folder(
    product_id: int,
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")
    if not prod.drive_folder_ref:
        return {
            "exists": False,
            "backend": drive_adapter.backend_name,
            "folder_ref": None,
            "subfolders": [],
            "rag_eligible_files": [],
        }

    info = drive_adapter.inspect_product_folder(prod.drive_folder_ref)
    # Thư mục không tồn tại / không có quyền: trả exists=False để màn hình báo rõ, không gọi tiếp Drive
    rag_files = (
        drive_adapter.list_rag_allowed_files(prod.drive_folder_ref) if info["exists"] else []
    )
    info["rag_eligible_files"] = [f.__dict__ for f in rag_files]
    return info


@router.post("/products/{product_id}/sync")
def sync_product_drive_folder(
    product_id: int,
    payload: SyncDriveRequest,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    prod = db.scalar(
        select(Product)
        .options(selectinload(Product.customer))
        .where(Product.id == product_id)
    )
    if prod is None or prod.customer is None:
        raise HTTPException(
            status_code=404, detail="Không tìm thấy sản phẩm hoặc sản phẩm chưa gán Khách hàng."
        )

    target_existing = payload.existing_folder_ref or prod.drive_folder_ref
    try:
        tree = drive_adapter.ensure_product_folder_tree(
            customer_folder_name=prod.customer.drive_folder_name or f"{prod.customer.code} - {prod.customer.name}",
            product_folder_name=f"{prod.code} - {prod.name}",
            existing_folder_ref=target_existing,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except GoogleHttpError as exc:
        reason = drive_access_denied_reason(exc)
        if reason is None:
            raise
        raise HTTPException(
            status_code=400,
            detail=(
                f"Không đồng bộ được thư mục Drive của {prod.code}: {reason}. "
                "Vui lòng kiểm tra lại liên kết hoặc quyền chia sẻ thư mục."
            ),
        ) from exc

    prod.drive_folder_ref = tree.folder_ref
    prod.drive_subfolders_json = tree.subfolders
    record_audit_log(
        db,
        entity_type="PRODUCT_DRIVE",
        entity_id=prod.code,
        action="SYNC_DRIVE_TREE",
        actor=actor,
        after_json={
            "backend": tree.backend,
            "folder_ref": tree.folder_ref,
            "subfolders": tree.subfolders,
        },
    )
    db.commit()

    info = drive_adapter.inspect_product_folder(tree.folder_ref)
    rag_files = drive_adapter.list_rag_allowed_files(tree.folder_ref)
    info["rag_eligible_files"] = [f.__dict__ for f in rag_files]
    return info


@router.put("/products/{product_id}/manual-folder")
def set_manual_product_drive_folder(
    product_id: int,
    payload: ManualDriveFolderRequest,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")

    before_ref = prod.drive_folder_ref
    raw = (payload.folder_url_or_ref or "").strip()
    if not raw:
        prod.drive_folder_ref = None
        prod.drive_subfolders_json = None
        record_audit_log(
            db,
            entity_type="PRODUCT_DRIVE",
            entity_id=prod.code,
            action="CLEAR_MANUAL_DRIVE_FOLDER",
            actor=actor,
            before_json={"folder_ref": before_ref},
            after_json={"folder_ref": None},
        )
        db.commit()
        return {
            "exists": False,
            "backend": drive_adapter.backend_name,
            "folder_ref": None,
            "web_link": None,
            "subfolders": [],
            "rag_eligible_files": [],
        }

    try:
        resolved = drive_adapter.resolve_manual_folder_ref(raw)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    prod.drive_folder_ref = resolved["folder_ref"]
    prod.drive_subfolders_json = None
    record_audit_log(
        db,
        entity_type="PRODUCT_DRIVE",
        entity_id=prod.code,
        action="SET_MANUAL_DRIVE_FOLDER",
        actor=actor,
        before_json={"folder_ref": before_ref},
        after_json={
            "backend": drive_adapter.backend_name,
            "folder_ref": prod.drive_folder_ref,
            "display_path": resolved.get("display_path"),
        },
    )
    db.commit()

    info = drive_adapter.inspect_product_folder(prod.drive_folder_ref)
    if resolved.get("web_link") and not info.get("web_link"):
        info["web_link"] = resolved["web_link"]
    rag_files = (
        drive_adapter.list_rag_allowed_files(prod.drive_folder_ref) if info["exists"] else []
    )
    info["rag_eligible_files"] = [f.__dict__ for f in rag_files]
    return info


@router.get("/products/{product_id}/suggest-legacy")
def suggest_legacy_drive_folders(
    product_id: int,
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> list[dict[str, Any]]:
    prod = db.scalar(
        select(Product)
        .options(selectinload(Product.customer), selectinload(Product.aliases))
        .where(Product.id == product_id)
    )
    if prod is None or prod.customer is None:
        raise HTTPException(
            status_code=404, detail="Không tìm thấy sản phẩm hoặc khách hàng."
        )

    candidates = drive_adapter.scan_and_suggest_legacy_folders(
        customer_name=prod.customer.name,
        customer_aliases=prod.customer.legacy_aliases or [],
        product_code=prod.code,
        product_name=prod.name,
        product_aliases=[a.alias_name for a in prod.aliases],
    )
    return [c.__dict__ for c in candidates]


# ==============================================================================
# QUẢN TRỊ GOOGLE DRIVE TOKEN (CHỈ ADMIN / system_settings.manage_rbac)
# ==============================================================================
_GOOGLE_DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive"]
_OAUTH_STATE_TTL_SECONDS = 600
_PENDING_OAUTH_STATES: dict[str, dict[str, Any]] = {}


class DriveTokenJsonUpdateRequest(BaseModel):
    raw_json: str
    verify_before_save: bool = True


def _resolve_oauth_token_path() -> Path:
    raw = (settings.google_oauth_token_file or "").strip() or "./drive_sandbox/google_oauth_token.json"
    p = Path(raw)
    if p.is_absolute():
        return p
    cwd_candidate = p.resolve()
    if cwd_candidate.exists() or cwd_candidate.parent.exists():
        return cwd_candidate
    sandbox_sibling = settings.resolved_sandbox_root.parent / p.name
    if sandbox_sibling.exists() or sandbox_sibling.parent.exists():
        return sandbox_sibling
    return (PROJECT_ROOT / p).resolve()


def _resolve_client_credentials_path(token_path: Path) -> Path:
    return token_path.parent / "client_credentials.json"


def _load_oauth_client_info(token_path: Path) -> tuple[dict[str, Any] | None, str | None]:
    cred_path = _resolve_client_credentials_path(token_path)
    if cred_path.exists():
        try:
            data = json.loads(cred_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                if isinstance(data.get("web"), dict):
                    return data["web"], "web"
                if isinstance(data.get("installed"), dict):
                    return data["installed"], "installed"
        except Exception:
            pass

    if token_path.exists():
        try:
            tok = json.loads(token_path.read_text(encoding="utf-8"))
            if isinstance(tok, dict) and tok.get("client_id") and tok.get("client_secret"):
                return {
                    "client_id": tok["client_id"],
                    "client_secret": tok["client_secret"],
                    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                    "token_uri": tok.get("token_uri") or "https://oauth2.googleapis.com/token",
                }, "token_embedded"
        except Exception:
            pass

    return None, None


def _compute_oauth_redirect_uri(request: Request) -> str:
    fwd_host = (request.headers.get("x-forwarded-host") or "").strip().split(",")[0].strip()
    fwd_proto = (
        (request.headers.get("x-forwarded-proto") or request.url.scheme or "http")
        .strip()
        .split(",")[0]
        .strip()
    )
    if fwd_host and not fwd_host.lower().startswith("backend"):
        return f"{fwd_proto}://{fwd_host}/api/drive/admin/oauth/callback"

    req_host = (request.headers.get("host") or request.url.netloc or "").strip()
    if req_host and not req_host.lower().startswith("backend"):
        scheme = fwd_proto or request.url.scheme or "http"
        return f"{scheme}://{req_host}/api/drive/admin/oauth/callback"

    host = (request.url.hostname or "").lower()
    if host in ("localhost", "127.0.0.1"):
        return f"{request.url.scheme}://{request.url.netloc}/api/drive/admin/oauth/callback"

    return "http://localhost:8000/api/drive/admin/oauth/callback"


def _verify_google_oauth_creds(info: dict[str, Any]) -> dict[str, Any]:
    from google.oauth2.credentials import Credentials
    from googleapiclient.discovery import build

    creds = Credentials.from_authorized_user_info(info, scopes=_GOOGLE_DRIVE_SCOPES)
    svc = build("drive", "v3", credentials=creds, cache_discovery=False)
    about = svc.about().get(fields="user(emailAddress,displayName)").execute()
    user_info = about.get("user") or {}

    root_folder_name: str | None = None
    root_id = (settings.google_drive_root_folder_id or "").strip()
    if root_id:
        meta = (
            svc.files()
            .get(fileId=root_id, fields="id,name", supportsAllDrives=True)
            .execute()
        )
        root_folder_name = meta.get("name")

    return {
        "email": user_info.get("emailAddress"),
        "display_name": user_info.get("displayName"),
        "root_folder_name": root_folder_name,
    }


def _write_token_atomic(token_path: Path, payload_dict: dict[str, Any]) -> None:
    token_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = token_path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(payload_dict, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp_path, token_path)


def _prune_expired_oauth_states() -> None:
    now = time.time()
    expired = [k for k, v in _PENDING_OAUTH_STATES.items() if float(v.get("expires_at", 0)) < now]
    for k in expired:
        _PENDING_OAUTH_STATES.pop(k, None)


def _build_oauth_callback_html(*, ok: bool, message: str, email: str | None = None) -> str:
    payload_js = json.dumps(
        {"type": "VICO_DRIVE_OAUTH_DONE", "ok": ok, "message": message, "email": email},
        ensure_ascii=False,
    )
    safe_title = "Kết nối Google Drive thành công" if ok else "Kết nối Google Drive thất bại"
    safe_msg = html.escape(message)
    badge_color = "#027A48" if ok else "#B42318"
    badge_bg = "#ECFDF3" if ok else "#FEF3F2"
    close_hint = (
        "Cửa sổ sẽ tự động đóng sau giây lát..."
        if ok
        else "Bạn có thể đóng cửa sổ này và thử lại trên VICO QMS."
    )
    auto_close_js = "setTimeout(function() { window.close(); }, 1200);" if ok else ""
    return f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>{safe_title}</title>
  <style>
    body {{
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #F8F9FB;
      color: #101828;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 20px;
    }}
    .card {{
      background: #FFFFFF;
      border: 1px solid #EAECF0;
      border-radius: 14px;
      padding: 24px 28px;
      max-width: 440px;
      width: 100%;
      box-shadow: 0 4px 16px rgba(16, 24, 40, 0.06);
    }}
    .badge {{
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      color: {badge_color};
      background: {badge_bg};
      margin-bottom: 12px;
    }}
    h1 {{ font-size: 18px; margin: 0 0 8px 0; }}
    p {{ font-size: 13px; color: #475467; line-height: 1.5; margin: 0 0 16px 0; }}
    button {{
      height: 36px;
      padding: 0 14px;
      border-radius: 8px;
      border: 1px solid #D0D5DD;
      background: #FFFFFF;
      color: #344054;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }}
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">{safe_title}</div>
    <h1>VICO QMS — Google Drive OAuth</h1>
    <p>{safe_msg}</p>
    <p style="font-size: 12px; color: #667085;">{close_hint}</p>
    <button type="button" onclick="window.close()">Đóng cửa sổ</button>
  </div>
  <script>
    try {{
      if (window.opener && !window.opener.closed) {{
        window.opener.postMessage({payload_js}, "*");
      }}
    }} catch (e) {{}}
    {auto_close_js}
  </script>
</body>
</html>"""


@router.get("/admin/status")
def get_drive_admin_status(
    request: Request,
    _: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    check_live: Annotated[bool, Query()] = False,
) -> dict[str, Any]:
    token_path = _resolve_oauth_token_path()
    cred_path = _resolve_client_credentials_path(token_path)
    client_info, client_type = _load_oauth_client_info(token_path)

    token_exists = token_path.exists()
    token_updated_at: str | None = None
    if token_exists:
        mtime = datetime.fromtimestamp(token_path.stat().st_mtime, tz=UTC)
        token_updated_at = mtime.isoformat()

    connected: bool | None = None
    connected_email: str | None = None
    root_folder_name: str | None = None
    status_message = ""

    if settings.drive_backend.strip().lower() != "google_drive":
        status_message = f"Hệ thống đang chạy chế độ lưu nội bộ ({settings.drive_backend})."
    elif settings.google_service_account_file:
        status_message = "Đang dùng Service Account cho Google Drive."
    elif not token_exists:
        connected = False if check_live else None
        status_message = f"Chưa có tệp {token_path.name}. Hãy kết nối Google hoặc tải lên JSON token."
    elif check_live:
        try:
            raw_data = json.loads(token_path.read_text(encoding="utf-8"))
            verified = _verify_google_oauth_creds(raw_data)
            connected = True
            connected_email = verified.get("email")
            root_folder_name = verified.get("root_folder_name")
            status_message = (
                f"Kết nối Google Drive ổn định ({connected_email})."
                if connected_email
                else "Kết nối Google Drive ổn định."
            )
        except GoogleAuthError as exc:
            connected = False
            status_message = f"Token Google Drive đã hết hạn hoặc bị thu hồi ({exc})."
        except Exception as exc:
            connected = False
            status_message = f"Không kiểm tra được kết nối Google Drive: {exc}"
    else:
        status_message = f"Đã có tệp {token_path.name}. Bấm 'Kiểm tra kết nối' để xác thực trực tiếp."

    return {
        "drive_backend": settings.drive_backend,
        "root_folder_id": settings.google_drive_root_folder_id or None,
        "token_file_name": token_path.name,
        "token_file_exists": token_exists,
        "token_updated_at": token_updated_at,
        "client_credentials_exists": cred_path.exists(),
        "client_type": client_type,
        "oauth_ready": bool(client_info and client_info.get("client_id") and client_info.get("client_secret")),
        "oauth_redirect_uri": _compute_oauth_redirect_uri(request),
        "checked_live": check_live,
        "connected": connected,
        "connected_email": connected_email,
        "root_folder_name": root_folder_name,
        "status_message": status_message,
    }


@router.post("/admin/oauth/start")
def start_drive_oauth_flow(
    request: Request,
    actor: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
) -> dict[str, Any]:
    token_path = _resolve_oauth_token_path()
    client_info, client_type = _load_oauth_client_info(token_path)
    if not client_info or not client_info.get("client_id") or not client_info.get("client_secret"):
        raise HTTPException(
            status_code=400,
            detail="Chưa tìm thấy client_credentials.json (client_id / client_secret) trong drive_sandbox.",
        )

    _prune_expired_oauth_states()
    state = secrets.token_urlsafe(32)
    code_verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    code_challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")

    redirect_uri = _compute_oauth_redirect_uri(request)
    auth_uri = client_info.get("auth_uri") or "https://accounts.google.com/o/oauth2/auth"
    token_uri = client_info.get("token_uri") or "https://oauth2.googleapis.com/token"

    _PENDING_OAUTH_STATES[state] = {
        "expires_at": time.time() + _OAUTH_STATE_TTL_SECONDS,
        "actor_id": actor.id,
        "actor_email": actor.email,
        "code_verifier": code_verifier,
        "redirect_uri": redirect_uri,
        "client_id": client_info["client_id"],
        "client_secret": client_info["client_secret"],
        "token_uri": token_uri,
    }

    query = urlencode(
        {
            "client_id": client_info["client_id"],
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": " ".join(_GOOGLE_DRIVE_SCOPES),
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
            "state": state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
    )
    return {
        "auth_url": f"{auth_uri}?{query}",
        "redirect_uri": redirect_uri,
        "client_type": client_type,
    }


@router.get("/admin/oauth/callback", response_class=HTMLResponse)
def drive_oauth_callback(
    db: Annotated[Session, Depends(get_db)],
    code: Annotated[str | None, Query()] = None,
    state: Annotated[str | None, Query()] = None,
    error: Annotated[str | None, Query()] = None,
) -> HTMLResponse:
    if error:
        return HTMLResponse(
            content=_build_oauth_callback_html(
                ok=False,
                message=f"Google từ chối cấp quyền: {error}",
            ),
            status_code=400,
        )

    if not code or not state:
        return HTMLResponse(
            content=_build_oauth_callback_html(
                ok=False,
                message="Thiếu mã xác thực (code/state) từ Google.",
            ),
            status_code=400,
        )

    pending = _PENDING_OAUTH_STATES.pop(state, None)
    if not pending or float(pending.get("expires_at", 0)) < time.time():
        return HTMLResponse(
            content=_build_oauth_callback_html(
                ok=False,
                message="Phiên xác thực OAuth đã hết hạn hoặc không hợp lệ. Vui lòng thử lại từ trang Quản trị Hệ thống.",
            ),
            status_code=400,
        )

    try:
        token_resp = httpx.post(
            pending["token_uri"],
            data={
                "code": code,
                "client_id": pending["client_id"],
                "client_secret": pending["client_secret"],
                "redirect_uri": pending["redirect_uri"],
                "grant_type": "authorization_code",
                "code_verifier": pending["code_verifier"],
            },
            timeout=20.0,
        )
    except Exception as exc:
        return HTMLResponse(
            content=_build_oauth_callback_html(
                ok=False,
                message=f"Không thể kết nối máy chủ đổi token của Google: {exc}",
            ),
            status_code=502,
        )

    if token_resp.status_code != 200:
        return HTMLResponse(
            content=_build_oauth_callback_html(
                ok=False,
                message=f"Google trả lỗi khi đổi token (HTTP {token_resp.status_code}): {token_resp.text[:250]}",
            ),
            status_code=400,
        )

    tok_json = token_resp.json()
    token_path = _resolve_oauth_token_path()
    refresh_token = (tok_json.get("refresh_token") or "").strip()
    if not refresh_token and token_path.exists():
        try:
            old_tok = json.loads(token_path.read_text(encoding="utf-8"))
            refresh_token = (old_tok.get("refresh_token") or "").strip()
        except Exception:
            refresh_token = ""

    if not tok_json.get("access_token") or not refresh_token:
        return HTMLResponse(
            content=_build_oauth_callback_html(
                ok=False,
                message="Google không cấp refresh_token. Hãy thử thu hồi quyền cũ hoặc bấm đồng ý cấp quyền đầy đủ.",
            ),
            status_code=400,
        )

    normalized: dict[str, Any] = {
        "token": tok_json["access_token"],
        "refresh_token": refresh_token,
        "token_uri": pending["token_uri"],
        "client_id": pending["client_id"],
        "client_secret": pending["client_secret"],
        "scopes": _GOOGLE_DRIVE_SCOPES,
    }
    expires_in = tok_json.get("expires_in")
    if isinstance(expires_in, (int, float)) and expires_in > 0:
        exp_dt = datetime.now(UTC) + timedelta(seconds=int(expires_in))
        normalized["expiry"] = exp_dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    try:
        verified = _verify_google_oauth_creds(normalized)
    except Exception as exc:
        return HTMLResponse(
            content=_build_oauth_callback_html(
                ok=False,
                message=f"Đổi token xong nhưng kiểm tra quyền Google Drive thất bại: {exc}",
            ),
            status_code=400,
        )

    _write_token_atomic(token_path, normalized)
    actor = db.get(User, pending["actor_id"])
    record_audit_log(
        db,
        entity_type="DRIVE_OAUTH_TOKEN",
        entity_id="GOOGLE_DRIVE",
        action="RENEW_OAUTH_WEB_FLOW",
        actor=actor,
        actor_email_override=pending["actor_email"],
        after_json={
            "method": "oauth_web_flow",
            "connected_email": verified.get("email"),
        },
    )
    db.commit()

    email_str = verified.get("email") or ""
    msg = (
        f"Đã gia hạn Token Google Drive thành công ({email_str})!"
        if email_str
        else "Đã gia hạn Token Google Drive thành công!"
    )
    return HTMLResponse(content=_build_oauth_callback_html(ok=True, message=msg, email=email_str or None))


@router.post("/admin/token-json")
def upload_drive_token_json(
    payload: DriveTokenJsonUpdateRequest,
    actor: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    raw_text = (payload.raw_json or "").strip()
    if not raw_text:
        raise HTTPException(status_code=400, detail="Vui lòng chọn tệp .json hoặc dán nội dung JSON token.")

    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Nội dung không phải JSON hợp lệ (dòng {exc.lineno}, cột {exc.colno}).",
        ) from exc

    if not isinstance(parsed, dict):
        raise HTTPException(status_code=400, detail="Dữ liệu JSON phải là một đối tượng ({ ... }).")

    if ("installed" in parsed or "web" in parsed) and not parsed.get("refresh_token"):
        raise HTTPException(
            status_code=400,
            detail="Đây là tệp client_credentials.json, không phải tệp token (thiếu refresh_token).",
        )

    refresh_token = (parsed.get("refresh_token") or "").strip()
    if not refresh_token:
        raise HTTPException(
            status_code=400,
            detail="Nội dung JSON thiếu trường refresh_token hợp lệ.",
        )

    token_path = _resolve_oauth_token_path()
    client_info, _ = _load_oauth_client_info(token_path)

    client_id = (parsed.get("client_id") or (client_info or {}).get("client_id") or "").strip()
    client_secret = (parsed.get("client_secret") or (client_info or {}).get("client_secret") or "").strip()
    token_uri = (
        parsed.get("token_uri")
        or (client_info or {}).get("token_uri")
        or "https://oauth2.googleapis.com/token"
    ).strip()

    if not client_id or not client_secret:
        raise HTTPException(
            status_code=400,
            detail="Thiếu client_id hoặc client_secret trong JSON token và không tìm thấy trong client_credentials.json.",
        )

    normalized: dict[str, Any] = {
        "token": (parsed.get("token") or parsed.get("access_token") or "").strip(),
        "refresh_token": refresh_token,
        "token_uri": token_uri,
        "client_id": client_id,
        "client_secret": client_secret,
        "scopes": parsed.get("scopes") if isinstance(parsed.get("scopes"), list) else _GOOGLE_DRIVE_SCOPES,
    }
    if parsed.get("expiry"):
        normalized["expiry"] = parsed["expiry"]

    verified: dict[str, Any] = {}
    if payload.verify_before_save:
        try:
            verified = _verify_google_oauth_creds(normalized)
        except GoogleAuthError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Token không hợp lệ hoặc đã hết hạn ({exc}). Tệp cũ vẫn được giữ nguyên.",
            ) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Kiểm tra kết nối Google Drive thất bại ({exc}). Tệp cũ vẫn được giữ nguyên.",
            ) from exc

    _write_token_atomic(token_path, normalized)
    mtime = datetime.fromtimestamp(token_path.stat().st_mtime, tz=UTC).isoformat()

    record_audit_log(
        db,
        entity_type="DRIVE_OAUTH_TOKEN",
        entity_id="GOOGLE_DRIVE",
        action="UPLOAD_TOKEN_JSON",
        actor=actor,
        after_json={
            "method": "json_upload",
            "verified": payload.verify_before_save,
            "connected_email": verified.get("email"),
        },
    )
    db.commit()

    return {
        "connected": True if payload.verify_before_save else None,
        "connected_email": verified.get("email"),
        "root_folder_name": verified.get("root_folder_name"),
        "token_updated_at": mtime,
        "message": (
            f"Đã lưu và xác thực Token Google Drive thành công ({verified['email']})."
            if verified.get("email")
            else "Đã lưu Token Google Drive thành công."
        ),
    }
