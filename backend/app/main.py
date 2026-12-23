from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from google.auth.exceptions import GoogleAuthError
from googleapiclient.errors import HttpError as GoogleHttpError

from app.config import DEFAULT_SEED_PASSWORD, settings
from app.database import SessionLocal
from app.errors import DRIVE_TOKEN_EXPIRED, GuidedHTTPException
from app.routers import (
    agent_learning,
    ai_chat,
    auth,
    catalog,
    drive,
    guide,
    kb_and_kaizen,
    lfc_ops,
    materials,
    piecework,
    products,
    rbac,
    reports_bm0402,
    reports_bm0403,
    tech_meeting,
    vacuum,
)
from app.services.drive_adapter import get_drive_adapter
from app.services.seed import seed_master_data


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.assert_safe_for_production()
    if settings.is_production and settings.default_seed_password == DEFAULT_SEED_PASSWORD:
        logging.getLogger(__name__).warning(
            "DEFAULT_SEED_PASSWORD vẫn là mật khẩu khởi tạo mặc định: hãy đổi mật khẩu mọi tài khoản vận hành thật."
        )
    with SessionLocal() as db:
        seed_master_data(db, drive_adapter=get_drive_adapter())
    yield


app = FastAPI(
    title="VICO QMS API",
    version="2.2.0",
    description="Hệ thống Quản lý Chất lượng & Công nghệ Đúc — Công ty TNHH Thắng Lợi (VICO)",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(rbac.router)
app.include_router(catalog.router)
app.include_router(materials.router)
app.include_router(products.router)
app.include_router(drive.router)
app.include_router(reports_bm0403.router)
app.include_router(reports_bm0402.router)
app.include_router(vacuum.router)
app.include_router(lfc_ops.router)
app.include_router(piecework.router)
app.include_router(tech_meeting.router)
app.include_router(kb_and_kaizen.router)
app.include_router(ai_chat.router)
app.include_router(agent_learning.router)
app.include_router(guide.router)


@app.exception_handler(GuidedHTTPException)
async def handle_guided_error(
    _request: Request, exc: GuidedHTTPException
) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code, content={"detail": exc.detail, "code": exc.code}
    )


@app.exception_handler(GoogleAuthError)
async def handle_google_auth_error(
    _request: Request, exc: GoogleAuthError
) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={
            "detail": (
                "Token Google Drive đã hết hạn hoặc bị thu hồi (invalid_grant). "
                "Vui lòng cấp lại tệp drive_sandbox/google_oauth_token.json rồi thử lại."
            ),
            "code": DRIVE_TOKEN_EXPIRED,
        },
    )


@app.exception_handler(GoogleHttpError)
async def handle_google_http_error(
    _request: Request, exc: GoogleHttpError
) -> JSONResponse:
    status_code = getattr(exc.resp, "status", 502)
    if status_code in (401, 403):
        msg = (
            "Không có quyền hoặc phiên đăng nhập Google Drive đã hết hạn. "
            "Vui lòng kiểm tra/cấp lại drive_sandbox/google_oauth_token.json."
        )
    else:
        msg = f"Lỗi kết nối Google Drive (HTTP {status_code}). Vui lòng thử lại sau."
    return JSONResponse(status_code=502, content={"detail": msg})


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {
        "status": "ok",
        "service": "vico-qms-backend",
        "drive_backend": settings.drive_backend,
    }
