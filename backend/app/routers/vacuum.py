from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import (
    APIRouter,
    Body,
    Depends,
    Header,
    HTTPException,
    Query,
    status,
)
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import LfcFlaskCluster, User, VacuumBatch, VacuumSample
from app.schemas import (
    EdgeDeviceConfigOut,
    EdgeDeviceConfigUpdate,
    EdgeHealthTestOut,
    EdgePublicStatusOut,
    EdgePumpCatalogItem,
    ThingsBoardShiftSyncIn,
    ThingsBoardShiftSyncOut,
    ThingsBoardTestIn,
    ThingsBoardTestOut,
    VacuumBatchDetailOut,
    VacuumBatchIngestIn,
    VacuumBatchOut,
    VacuumClusterOverlayOut,
    VacuumIngestResponseOut,
    VacuumSampleOut,
)
from app.security import require_any_permission, require_permission
from app.services.audit import record_audit_log
from app.services.lfc_ops_service import resolve_duc1_workshop
from app.services.thingsboard_service import (
    sync_shift_from_thingsboard,
    test_thingsboard_connection,
)
from app.services.vacuum_service import (
    get_or_create_edge_config,
    ingest_vacuum_batch,
    serialize_edge_config,
    test_edge_health,
    verify_edge_api_key,
)

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")

router = APIRouter(prefix="/api/vacuum", tags=["lfc-vacuum"])


@router.post(
    "/batches",
    response_model=VacuumIngestResponseOut,
    status_code=status.HTTP_201_CREATED,
)
def ingest_vacuum_batch_endpoint(
    payload: VacuumBatchIngestIn,
    db: Annotated[Session, Depends(get_db)],
    x_edge_api_key: Annotated[str | None, Header(alias="X-Edge-Api-Key")] = None,
) -> VacuumIngestResponseOut:
    """Endpoint cho MiniPC Edge (AnalogRecoder) đẩy mẻ chân không 1 Hz lên QMS."""
    if not verify_edge_api_key(db, x_edge_api_key):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="X-Edge-Api-Key không hợp lệ hoặc bị thiếu.",
        )

    batch, is_dup, match_stats = ingest_vacuum_batch(db, payload)
    if is_dup:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Mẻ chân không '{payload.batch_uid}' đã tồn tại trên QMS (ID={batch.id}).",
        )

    db.commit()
    return VacuumIngestResponseOut(
        ok=True,
        batch_id=batch.id,
        batch_uid=batch.batch_uid,
        samples_saved=batch.samples_count,
        matched_clusters=match_stats["matched_clusters"],
        synced_reports=match_stats["synced_reports"],
    )


@router.get("/batches", response_model=list[VacuumBatchOut])
def list_vacuum_batches(
    _: Annotated[
        User,
        Depends(require_any_permission("lfc_ops.view", "reports.view_all", "reports.view_own")),
    ],
    db: Annotated[Session, Depends(get_db)],
    date_from: date | None = None,
    date_to: date | None = None,
    flask_no: int | None = None,
    pump_code: int | None = None,
    limit: int = Query(default=100, ge=1, le=500),
) -> list[VacuumBatchOut]:
    stmt = select(VacuumBatch).order_by(VacuumBatch.started_at.desc(), VacuumBatch.id.desc())
    if date_from is not None:
        start_dt = datetime.combine(date_from, time.min, tzinfo=VN_TZ)
        stmt = stmt.where(VacuumBatch.started_at >= start_dt)
    if date_to is not None:
        end_dt = datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=VN_TZ)
        stmt = stmt.where(VacuumBatch.started_at < end_dt)
    if flask_no is not None:
        stmt = stmt.where(VacuumBatch.flask_no == flask_no)
    if pump_code is not None:
        stmt = stmt.where(VacuumBatch.pump_code == pump_code)
    stmt = stmt.limit(limit)
    rows = list(db.scalars(stmt).all())
    return [VacuumBatchOut.model_validate(b) for b in rows]


@router.get("/batches/{batch_id}", response_model=VacuumBatchDetailOut)
def get_vacuum_batch_detail(
    batch_id: int,
    _: Annotated[
        User,
        Depends(require_any_permission("lfc_ops.view", "reports.view_all", "reports.view_own")),
    ],
    db: Annotated[Session, Depends(get_db)],
) -> VacuumBatchDetailOut:
    batch = db.get(VacuumBatch, batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy mẻ chân không.")

    samples = list(
        db.scalars(
            select(VacuumSample)
            .where(VacuumSample.vacuum_batch_id == batch.id)
            .order_by(VacuumSample.seq_sec.asc())
        ).all()
    )
    clusters = list(
        db.scalars(
            select(LfcFlaskCluster)
            .options(
                selectinload(LfcFlaskCluster.flask),
                selectinload(LfcFlaskCluster.product),
            )
            .where(LfcFlaskCluster.vacuum_batch_id == batch.id)
            .order_by(LfcFlaskCluster.pour_start_at.asc(), LfcFlaskCluster.cluster_seq.asc())
        ).all()
    )
    overlays = [
        VacuumClusterOverlayOut(
            id=c.id,
            flask_id=c.flask_id,
            flask_no=c.flask.flask_no if c.flask else batch.flask_no,
            cluster_seq=c.cluster_seq,
            product_id=c.product_id,
            product_code=c.product.code if c.product else None,
            product_name=c.product.name if c.product else c.product_name_snapshot,
            weight_per_cluster_kg=c.weight_per_cluster_kg,
            pour_start_at=c.pour_start_at,
            pour_end_at=c.pour_end_at,
            pour_time_s=c.pour_time_s,
            pour_speed_kgs=c.pour_speed_kgs,
            vacuum_actual_min_kgcm2=c.vacuum_actual_min_kgcm2,
            vacuum_actual_max_kgcm2=c.vacuum_actual_max_kgcm2,
            vacuum_min_req_kgcm2=c.product.vacuum_min_kgcm2 if c.product else None,
            vacuum_max_req_kgcm2=c.product.vacuum_max_kgcm2 if c.product else None,
        )
        for c in clusters
    ]
    return VacuumBatchDetailOut(
        batch=VacuumBatchOut.model_validate(batch),
        samples=[VacuumSampleOut.model_validate(s) for s in samples],
        linked_clusters=overlays,
    )


@router.get("/edge-status", response_model=EdgePublicStatusOut)
def get_edge_public_status(
    _: Annotated[
        User,
        Depends(require_any_permission("lfc_ops.view", "reports.view_all", "reports.view_own")),
    ],
    db: Annotated[Session, Depends(get_db)],
) -> EdgePublicStatusOut:
    cfg = get_or_create_edge_config(db)
    db.commit()
    out = serialize_edge_config(cfg)
    return EdgePublicStatusOut(
        device_id=out.device_id,
        base_url_configured=bool(out.base_url),
        pumps=out.pumps,
        last_health_at=out.last_health_at,
        last_health_json=out.last_health_json,
        tb_enabled=out.tb_enabled,
        tb_base_url_configured=bool(out.tb_base_url),
        tb_device_name=out.tb_device_name,
        tb_last_sync_at=out.tb_last_sync_at,
    )


@router.get("/edge-config", response_model=EdgeDeviceConfigOut)
def get_edge_device_config(
    _: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> EdgeDeviceConfigOut:
    cfg = get_or_create_edge_config(db)
    db.commit()
    return serialize_edge_config(cfg)


@router.put("/edge-config", response_model=EdgeDeviceConfigOut)
def update_edge_device_config(
    payload: EdgeDeviceConfigUpdate,
    actor: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> EdgeDeviceConfigOut:
    cfg = get_or_create_edge_config(db)
    cfg.device_id = payload.device_id.strip() or "MINIPC-DUC1"
    cfg.label = payload.label.strip() or "MiniPC Đo Chân Không Đúc 1"
    cfg.base_url = payload.base_url.strip().rstrip("/")
    if payload.api_key is not None and payload.api_key.strip():
        cfg.api_key = payload.api_key.strip()
    if payload.pumps is not None:
        cfg.pumps_json = [
            {"code": p.code, "label": p.label.strip()} for p in payload.pumps
        ]
    cfg.timeout_sec = payload.timeout_sec
    cfg.is_active = payload.is_active
    if payload.tb_enabled is not None:
        cfg.tb_enabled = payload.tb_enabled
    if payload.tb_base_url is not None:
        cfg.tb_base_url = payload.tb_base_url.strip().rstrip("/")
    if payload.tb_device_id is not None and payload.tb_device_id.strip():
        cfg.tb_device_id = payload.tb_device_id.strip()
    if payload.tb_device_name is not None and payload.tb_device_name.strip():
        cfg.tb_device_name = payload.tb_device_name.strip()
    if payload.tb_username is not None:
        cfg.tb_username = payload.tb_username.strip()
    if payload.tb_password is not None and payload.tb_password.strip():
        cfg.tb_password = payload.tb_password.strip()
    if payload.tb_device_access_token is not None and payload.tb_device_access_token.strip():
        cfg.tb_device_access_token = payload.tb_device_access_token.strip()
    if payload.tb_pressure_unit is not None and payload.tb_pressure_unit.strip():
        cfg.tb_pressure_unit = payload.tb_pressure_unit.strip().lower()
    cfg.updated_by = actor.email

    record_audit_log(
        db,
        entity_type="EDGE_DEVICE_CONFIG",
        entity_id=cfg.device_id,
        action="UPDATE",
        actor=actor,
        after_json={
            "base_url": cfg.base_url,
            "has_api_key": bool(cfg.api_key),
            "is_active": cfg.is_active,
            "tb_enabled": cfg.tb_enabled,
            "tb_base_url": cfg.tb_base_url,
            "tb_device_name": cfg.tb_device_name,
        },
    )
    db.commit()
    db.refresh(cfg)
    return serialize_edge_config(cfg)


@router.post("/edge-config/test", response_model=EdgeHealthTestOut)
def test_edge_device_connection(
    _: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
    base_url: str | None = Body(default=None, embed=True),
) -> EdgeHealthTestOut:
    res = test_edge_health(db, base_url_override=base_url)
    db.commit()
    return EdgeHealthTestOut(**res)


@router.post("/thingsboard/test", response_model=ThingsBoardTestOut)
def test_thingsboard_connection_endpoint(
    _: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
    payload: ThingsBoardTestIn = Body(default_factory=ThingsBoardTestIn),
) -> ThingsBoardTestOut:
    res = test_thingsboard_connection(
        db,
        tb_base_url=payload.tb_base_url,
        tb_device_id=payload.tb_device_id,
        tb_device_name=payload.tb_device_name,
        tb_username=payload.tb_username,
        tb_password=payload.tb_password,
        tb_device_access_token=payload.tb_device_access_token,
    )
    db.commit()
    return ThingsBoardTestOut(**res)


@router.post("/thingsboard/sync-shift", response_model=ThingsBoardShiftSyncOut)
def sync_shift_from_thingsboard_endpoint(
    payload: ThingsBoardShiftSyncIn,
    actor: Annotated[
        User,
        Depends(require_any_permission("lfc_ops.operate", "reports.create_edit_own_24h")),
    ],
    db: Annotated[Session, Depends(get_db)],
) -> ThingsBoardShiftSyncOut:
    ws = resolve_duc1_workshop(db, actor)
    res = sync_shift_from_thingsboard(
        db,
        workshop=ws,
        report_date=payload.report_date,
        shift_code=payload.shift_code,
        actor=actor,
    )
    db.commit()
    return ThingsBoardShiftSyncOut(**res)
