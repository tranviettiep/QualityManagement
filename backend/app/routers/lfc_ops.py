from __future__ import annotations

from datetime import date
from typing import Annotated

from fastapi import (
    APIRouter,
    Body,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import (
    CastingPlan,
    CastingPlanItem,
    DailyReport,
    LfcFlask,
    LfcFlaskCluster,
    Product,
    ReportLine,
    User,
)
from app.schemas import (
    CastingPlanCommitIn,
    CastingPlanOut,
    CastingPlanPreviewOut,
    LfcClusterPatchIn,
    LfcClusterPourStartIn,
    LfcClusterPourStopIn,
    LfcFlaskBulkAssignIn,
    LfcFlaskCreateIn,
    LfcFlaskOut,
    LfcFlaskStatusIn,
    LfcFlaskUpdateIn,
    LfcOfflineBatchSyncIn,
    LfcOfflineBatchSyncOut,
    LfcSyncBm0402ResultOut,
)
from app.security import require_permission
from app.services.audit import record_audit_log
from app.services.bm0402_service import (
    effective_requirements,
    evaluate_bm0402_spec_violations,
)
from app.services.casting_plan_importer import (
    build_casting_plan_template_bytes,
    commit_casting_plan,
    preview_casting_plan_excel,
)
from app.services.import_templates import xlsx_response
from app.services.lfc_ops_service import (
    bulk_assign_lfc_flasks,
    create_lfc_flask,
    load_flask_full,
    patch_cluster,
    process_offline_batch_sync,
    resolve_duc1_workshop,
    serialize_casting_plan,
    start_cluster_pour,
    stop_cluster_pour,
    sync_flask_to_bm0402,
    update_lfc_flask,
)
from app.services.vacuum_service import match_vacuum_for_cluster

router = APIRouter(prefix="/api/lfc", tags=["lfc-operations"])


def _load_plan_full(db: Session, plan_id: int) -> CastingPlan:
    plan = db.scalar(
        select(CastingPlan)
        .options(
            selectinload(CastingPlan.items)
            .selectinload(CastingPlanItem.product)
            .selectinload(Product.customer),
            selectinload(CastingPlan.items)
            .selectinload(CastingPlanItem.product)
            .selectinload(Product.product_group),
            selectinload(CastingPlan.items)
            .selectinload(CastingPlanItem.product)
            .selectinload(Product.tech_versions),
            selectinload(CastingPlan.items)
            .selectinload(CastingPlanItem.product)
            .selectinload(Product.aliases),
        )
        .where(CastingPlan.id == plan_id)
    )
    if plan is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Kế hoạch đúc.")
    return plan


# --- 1. Kế hoạch đúc (BM.KHVT.01.11) ---
@router.post("/plans/preview", response_model=CastingPlanPreviewOut)
async def preview_casting_plan(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
    sheet_name: Annotated[str | None, Form()] = None,
) -> CastingPlanPreviewOut:
    resolve_duc1_workshop(db, actor)
    raw = await file.read()
    try:
        res = preview_casting_plan_excel(db, file_bytes=raw, sheet_name=sheet_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return CastingPlanPreviewOut(**res)


@router.post(
    "/plans/commit",
    response_model=CastingPlanOut,
    status_code=status.HTTP_201_CREATED,
)
def commit_casting_plan_endpoint(
    payload: CastingPlanCommitIn,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> CastingPlanOut:
    ws = resolve_duc1_workshop(db, actor)
    if not payload.rows:
        raise HTTPException(status_code=400, detail="Kế hoạch đúc phải có ít nhất 1 dòng.")

    plan = commit_casting_plan(
        db,
        workshop=ws,
        payload=payload,
        actor_email=actor.email,
    )
    record_audit_log(
        db,
        entity_type="CASTING_PLAN",
        entity_id=plan.id,
        action="IMPORT_PLAN",
        actor=actor,
        after_json={
            "plan_date": payload.plan_date.isoformat(),
            "shift_code": payload.shift_code,
            "row_count": len(payload.rows),
        },
    )
    db.commit()
    return serialize_casting_plan(db, _load_plan_full(db, plan.id))


# Phải khai báo TRƯỚC "/plans/{plan_id}" để "template.xlsx" không bị hiểu là plan_id
@router.get("/plans/template.xlsx")
def download_casting_plan_template(
    actor: Annotated[User, Depends(require_permission("lfc_ops.operate"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    # Cùng phạm vi với preview/commit: tài khoản phân xưởng khác Đúc 1 bị chặn 403
    resolve_duc1_workshop(db, actor)
    return xlsx_response(
        build_casting_plan_template_bytes(),
        "Mau_Ke_Hoach_Duc_BM_KHVT_01_11.xlsx",
    )


@router.get("/plans", response_model=list[CastingPlanOut])
def list_casting_plans(
    actor: Annotated[
        User,
        Depends(require_permission("lfc_ops.view")),
    ],
    db: Annotated[Session, Depends(get_db)],
    plan_date: date | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = Query(default=30, ge=1, le=200),
) -> list[CastingPlanOut]:
    resolve_duc1_workshop(db, actor)
    stmt = (
        select(CastingPlan)
        .options(
            selectinload(CastingPlan.items)
            .selectinload(CastingPlanItem.product)
            .selectinload(Product.customer),
            selectinload(CastingPlan.items)
            .selectinload(CastingPlanItem.product)
            .selectinload(Product.product_group),
            selectinload(CastingPlan.items)
            .selectinload(CastingPlanItem.product)
            .selectinload(Product.tech_versions),
            selectinload(CastingPlan.items)
            .selectinload(CastingPlanItem.product)
            .selectinload(Product.aliases),
        )
        .order_by(CastingPlan.plan_date.desc(), CastingPlan.id.desc())
        .limit(limit)
    )
    if plan_date is not None:
        stmt = stmt.where(CastingPlan.plan_date == plan_date)
    if date_from is not None:
        stmt = stmt.where(CastingPlan.plan_date >= date_from)
    if date_to is not None:
        stmt = stmt.where(CastingPlan.plan_date <= date_to)
    plans = list(db.scalars(stmt).all())
    return [serialize_casting_plan(db, p) for p in plans]


@router.get("/plans/{plan_id}", response_model=CastingPlanOut)
def get_casting_plan_detail(
    plan_id: int,
    actor: Annotated[
        User,
        Depends(require_permission("lfc_ops.view")),
    ],
    db: Annotated[Session, Depends(get_db)],
) -> CastingPlanOut:
    resolve_duc1_workshop(db, actor)
    return serialize_casting_plan(db, _load_plan_full(db, plan_id))


# --- 2. Khâu Rung chèn (Xếp Thùng cát LFC) ---
@router.get("/flasks", response_model=list[LfcFlaskOut])
def list_lfc_flasks(
    actor: Annotated[
        User,
        Depends(require_permission("lfc_ops.view")),
    ],
    db: Annotated[Session, Depends(get_db)],
    report_date: date | None = None,
    shift_code: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=100, ge=1, le=500),
) -> list[LfcFlaskOut]:
    resolve_duc1_workshop(db, actor)
    stmt = (
        select(LfcFlask)
        .options(
            selectinload(LfcFlask.clusters)
            .selectinload(LfcFlaskCluster.product)
            .selectinload(Product.customer),
            selectinload(LfcFlask.clusters)
            .selectinload(LfcFlaskCluster.product)
            .selectinload(Product.product_group),
            selectinload(LfcFlask.clusters)
            .selectinload(LfcFlaskCluster.product)
            .selectinload(Product.tech_versions),
            selectinload(LfcFlask.clusters)
            .selectinload(LfcFlaskCluster.product)
            .selectinload(Product.aliases),
        )
        .order_by(LfcFlask.report_date.desc(), LfcFlask.flask_no.asc(), LfcFlask.id.desc())
        .limit(limit)
    )
    if report_date is not None:
        stmt = stmt.where(LfcFlask.report_date == report_date)
    if shift_code is not None and shift_code.strip():
        stmt = stmt.where(LfcFlask.shift_code == shift_code.strip())
    if status_filter is not None and status_filter.strip():
        statuses = [s.strip() for s in status_filter.split(",") if s.strip()]
        if statuses:
            stmt = stmt.where(LfcFlask.status.in_(statuses))
    rows = list(db.scalars(stmt).all())
    return [LfcFlaskOut.model_validate(f) for f in rows]


@router.post("/flasks", response_model=LfcFlaskOut, status_code=status.HTTP_201_CREATED)
def create_lfc_flask_endpoint(
    payload: LfcFlaskCreateIn,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcFlaskOut:
    ws = resolve_duc1_workshop(db, actor)
    flask = create_lfc_flask(db, workshop=ws, payload=payload, actor=actor)
    db.commit()
    return LfcFlaskOut.model_validate(load_flask_full(db, flask.id))


@router.post(
    "/flasks/bulk-assign",
    response_model=list[LfcFlaskOut],
    status_code=status.HTTP_201_CREATED,
)
def bulk_assign_lfc_flasks_endpoint(
    payload: LfcFlaskBulkAssignIn,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> list[LfcFlaskOut]:
    ws = resolve_duc1_workshop(db, actor)
    created = bulk_assign_lfc_flasks(db, workshop=ws, payload=payload, actor=actor)
    db.commit()
    return [LfcFlaskOut.model_validate(f) for f in created]


@router.get("/flasks/{flask_id}", response_model=LfcFlaskOut)
def get_lfc_flask_detail(
    flask_id: int,
    actor: Annotated[
        User,
        Depends(require_permission("lfc_ops.view")),
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcFlaskOut:
    resolve_duc1_workshop(db, actor)
    return LfcFlaskOut.model_validate(load_flask_full(db, flask_id))


@router.put("/flasks/{flask_id}", response_model=LfcFlaskOut)
def update_lfc_flask_endpoint(
    flask_id: int,
    payload: LfcFlaskUpdateIn,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcFlaskOut:
    resolve_duc1_workshop(db, actor)
    flask = update_lfc_flask(db, flask_id=flask_id, payload=payload)
    db.commit()
    return LfcFlaskOut.model_validate(load_flask_full(db, flask.id))


@router.patch("/flasks/{flask_id}/status", response_model=LfcFlaskOut)
def update_lfc_flask_status(
    flask_id: int,
    payload: LfcFlaskStatusIn,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcFlaskOut:
    resolve_duc1_workshop(db, actor)
    allowed = {"PACKING", "READY_TO_POUR", "POURING", "POURED", "SYNCED_BM0402"}
    st = payload.status.strip().upper()
    if st not in allowed:
        raise HTTPException(status_code=400, detail=f"Trạng thái '{st}' không hợp lệ.")
    flask = load_flask_full(db, flask_id)
    flask.status = st
    db.commit()
    return LfcFlaskOut.model_validate(load_flask_full(db, flask.id))


@router.delete("/flasks/{flask_id}")
def delete_lfc_flask(
    flask_id: int,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, object]:
    resolve_duc1_workshop(db, actor)
    flask = load_flask_full(db, flask_id)
    if any(c.status in ("POURING", "POURED") for c in flask.clusters):
        raise HTTPException(
            status_code=409,
            detail="Không thể xóa thùng đã có chùm đang rót hoặc đã rót xong.",
        )
    db.delete(flask)
    db.commit()
    return {"ok": True, "deleted_id": flask_id}


# --- 3. Bãi rót Mobile (Stopwatch + D200-D203 + Offline Sync) ---
@router.post("/clusters/{cluster_id}/pour-start", response_model=LfcFlaskOut)
def start_cluster_pour_endpoint(
    cluster_id: int,
    payload: LfcClusterPourStartIn,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcFlaskOut:
    resolve_duc1_workshop(db, actor)
    flask = start_cluster_pour(db, cluster_id=cluster_id, payload=payload, actor=actor)
    db.commit()
    return LfcFlaskOut.model_validate(load_flask_full(db, flask.id))


@router.post("/clusters/{cluster_id}/pour-stop", response_model=LfcFlaskOut)
def stop_cluster_pour_endpoint(
    cluster_id: int,
    payload: LfcClusterPourStopIn,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcFlaskOut:
    resolve_duc1_workshop(db, actor)
    flask = stop_cluster_pour(db, cluster_id=cluster_id, payload=payload, actor=actor)
    db.commit()
    return LfcFlaskOut.model_validate(load_flask_full(db, flask.id))


@router.patch("/clusters/{cluster_id}", response_model=LfcFlaskOut)
def patch_cluster_endpoint(
    cluster_id: int,
    payload: LfcClusterPatchIn,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcFlaskOut:
    resolve_duc1_workshop(db, actor)
    flask = patch_cluster(db, cluster_id=cluster_id, payload=payload, actor=actor)
    db.commit()
    return LfcFlaskOut.model_validate(load_flask_full(db, flask.id))


@router.post("/events/batch-sync", response_model=LfcOfflineBatchSyncOut)
def sync_offline_events_endpoint(
    payload: LfcOfflineBatchSyncIn,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcOfflineBatchSyncOut:
    resolve_duc1_workshop(db, actor)
    res = process_offline_batch_sync(db, payload=payload, actor=actor)
    db.commit()
    return LfcOfflineBatchSyncOut(**res)


# --- 4. Đồng bộ vào BM.KTCN.04.02 & Khớp lại chân không ---
@router.post("/flasks/{flask_id}/sync-bm0402", response_model=LfcSyncBm0402ResultOut)
def sync_flask_bm0402_endpoint(
    flask_id: int,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcSyncBm0402ResultOut:
    resolve_duc1_workshop(db, actor)
    flask = load_flask_full(db, flask_id)
    res = sync_flask_to_bm0402(
        db, flask, actor_email=actor.email, reporter_name=actor.full_name
    )
    db.commit()
    return LfcSyncBm0402ResultOut(ok=True, **res)


@router.post("/reports/sync-shift-bm0402", response_model=LfcSyncBm0402ResultOut)
def sync_shift_flasks_to_bm0402(
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
    report_date: date = Body(...),
    shift_code: str = Body(default="DUC1_CA_DEM"),
) -> LfcSyncBm0402ResultOut:
    ws = resolve_duc1_workshop(db, actor)
    flasks = list(
        db.scalars(
            select(LfcFlask)
            .options(selectinload(LfcFlask.clusters))
            .where(
                LfcFlask.workshop_unit_id == ws.id,
                LfcFlask.report_date == report_date,
                LfcFlask.shift_code == shift_code.strip(),
            )
            .order_by(LfcFlask.flask_no.asc(), LfcFlask.cycle_no.asc())
        ).all()
    )
    total_lines = 0
    total_skipped = 0
    all_warnings: list[str] = []
    daily_report_id = 0
    for f in flasks:
        if not any(c.status == "POURED" for c in f.clusters):
            continue
        res = sync_flask_to_bm0402(
            db, f, actor_email=actor.email, reporter_name=actor.full_name
        )
        daily_report_id = res["daily_report_id"]
        total_lines += res["synced_lines"]
        total_skipped += res["skipped_unmapped_clusters"]
        all_warnings.extend(res["warnings"])

    if daily_report_id == 0:
        raise HTTPException(
            status_code=404,
            detail="Không có thùng LFC nào đã rót trong ca này để đồng bộ.",
        )
    db.commit()
    return LfcSyncBm0402ResultOut(
        ok=True,
        daily_report_id=daily_report_id,
        synced_lines=total_lines,
        skipped_unmapped_clusters=total_skipped,
        warnings=all_warnings,
    )


@router.post("/reports/{report_id}/rematch-vacuum", response_model=LfcSyncBm0402ResultOut)
def rematch_report_vacuum_endpoint(
    report_id: int,
    actor: Annotated[
        User, Depends(require_permission("lfc_ops.operate"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> LfcSyncBm0402ResultOut:
    resolve_duc1_workshop(db, actor)
    rep = db.scalar(
        select(DailyReport)
        .options(
            selectinload(DailyReport.lines).selectinload(ReportLine.lfc_clusters),
            selectinload(DailyReport.lines).selectinload(ReportLine.product),
        )
        .where(DailyReport.id == report_id, DailyReport.form_code == "BM.KTCN.04.02")
    )
    if rep is None:
        raise HTTPException(
            status_code=404, detail="Không tìm thấy báo cáo BM.KTCN.04.02."
        )

    touched_flasks: dict[int, LfcFlask] = {}
    for ln in rep.lines:
        for cl in ln.lfc_clusters:
            cl_full = db.scalar(
                select(LfcFlaskCluster)
                .options(selectinload(LfcFlaskCluster.flask))
                .where(LfcFlaskCluster.id == cl.id)
            )
            if cl_full is not None and cl_full.status == "POURED":
                if match_vacuum_for_cluster(db, cl_full) and cl_full.flask is not None:
                    touched_flasks[cl_full.flask.id] = cl_full.flask

    synced = 0
    warnings: list[str] = []
    skipped = 0
    for f in touched_flasks.values():
        res = sync_flask_to_bm0402(
            db, f, actor_email=actor.email, reporter_name=actor.full_name
        )
        synced += res["synced_lines"]
        skipped += res["skipped_unmapped_clusters"]
        warnings.extend(res["warnings"])

    # Cập nhật cờ vi phạm trên các dòng hiện có nếu dữ liệu thay đổi
    for ln in rep.lines:
        if ln.product is not None:
            flags = evaluate_bm0402_spec_violations(
                effective_requirements(
                    ln.product,
                    req_vacuum_text=ln.req_vacuum_text,
                    req_temp_text=ln.req_temp_text,
                    req_speed_text=ln.req_speed_text,
                ),
                vacuum_actual_min=ln.vacuum_actual_min_kgcm2,
                vacuum_actual_max=ln.vacuum_actual_max_kgcm2,
                pour_temp_actual_c=ln.pour_temp_actual_c,
                pour_speed_actual_kgs=ln.pour_speed_actual_kgs,
            )
            ln.has_spec_violation = any(flags.values())
            ln.violation_flags_json = flags

    db.commit()
    return LfcSyncBm0402ResultOut(
        ok=True,
        daily_report_id=rep.id,
        synced_lines=synced,
        skipped_unmapped_clusters=skipped,
        warnings=warnings,
    )
