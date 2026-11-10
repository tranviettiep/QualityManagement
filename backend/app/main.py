from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.database import SessionLocal
from app.routers import (
    ai_chat,
    auth,
    catalog,
    drive,
    kb_and_kaizen,
    materials,
    piecework,
    products,
    rbac,
    reports_bm0402,
    reports_bm0403,
    tech_meeting,
)
from app.services.drive_adapter import get_drive_adapter
from app.services.seed import seed_master_data


@asynccontextmanager
async def lifespan(_: FastAPI):
    with SessionLocal() as db:
        seed_master_data(db, drive_adapter=get_drive_adapter())
    yield


app = FastAPI(
    title="VICO QMS API",
    version="2.0.0",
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
app.include_router(piecework.router)
app.include_router(tech_meeting.router)
app.include_router(kb_and_kaizen.router)
app.include_router(ai_chat.router)


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {
        "status": "ok",
        "service": "vico-qms-backend",
        "drive_backend": settings.drive_backend,
    }
