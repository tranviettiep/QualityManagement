from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime
import secrets
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    CastingPlan,
    CastingPlanItem,
    DailyReport,
    LfcFlask,
    LfcFlaskCluster,
    PourGroup,
    Product,
    ReportLine,
    Shift,
    User,
    WorkshopUnit,
)
from app.schemas import (
    CastingPlanItemOut,
    CastingPlanOut,
    LfcClusterAssignIn,
    LfcClusterPatchIn,
    LfcClusterPourStartIn,
    LfcClusterPourStopIn,
    LfcFlaskBulkAssignIn,
    LfcFlaskCreateIn,
    LfcFlaskUpdateIn,
    LfcOfflineBatchSyncIn,
)
from app.services.bm0402_service import (
    compute_pour_speed_kgs,
    effective_requirements,
    evaluate_bm0402_spec_violations,
    parse_cast_qty_expr,
)
from app.services.shift_resolver import build_shift_info_for_date
from app.services.vacuum_service import (
    match_vacuum_for_cluster,
    push_plc_metadata_to_edge,
)

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")


def resolve_duc1_workshop(db: Session, actor: User) -> WorkshopUnit:
    ws = db.scalar(select(WorkshopUnit).where(WorkshopUnit.code == "PX_DUC_1"))
    if ws is None:
        raise HTTPException(
            status_code=404, detail="Không tìm thấy phân xưởng PX_DUC_1 trong danh mục."
        )
    if (
        actor.role_code == "PHAN_XUONG"
        and actor.workshop_unit_id != ws.id
    ):
        raise HTTPException(
            status_code=403,
            detail="Tài khoản phân xưởng khác không có quyền truy cập nghiệp vụ Đúc 1 LFC.",
        )
    return ws


def load_flask_full(db: Session, flask_id: int) -> LfcFlask:
    flask = db.scalar(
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
        .where(LfcFlask.id == flask_id)
    )
    if flask is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy thùng cát LFC.")
    return flask


def serialize_casting_plan(db: Session, plan: CastingPlan) -> CastingPlanOut:
    item_ids = [it.id for it in plan.items]
    packed_counts: dict[int, int] = defaultdict(int)
    poured_counts: dict[int, int] = defaultdict(int)
    if item_ids:
        rows = db.execute(
            select(
                LfcFlaskCluster.casting_plan_item_id,
                LfcFlaskCluster.status,
                func.count(LfcFlaskCluster.id),
            )
            .where(LfcFlaskCluster.casting_plan_item_id.in_(item_ids))
            .group_by(LfcFlaskCluster.casting_plan_item_id, LfcFlaskCluster.status)
        ).all()
        for pid, st, cnt in rows:
            if pid is None:
                continue
            if st != "SKIPPED":
                packed_counts[pid] += int(cnt)
            if st == "POURED":
                poured_counts[pid] += int(cnt)

    items_out: list[CastingPlanItemOut] = []
    for it in plan.items:
        item_out = CastingPlanItemOut.model_validate(it)
        item_out.packed_clusters = packed_counts.get(it.id, 0)
        item_out.poured_clusters = poured_counts.get(it.id, 0)
        items_out.append(item_out)

    out = CastingPlanOut.model_validate(plan)
    out.items = items_out
    return out


def _build_cluster_from_input(
    db: Session,
    *,
    flask: LfcFlask,
    item_in: LfcClusterAssignIn,
) -> LfcFlaskCluster:
    plan_item: CastingPlanItem | None = None
    if item_in.casting_plan_item_id is not None:
        plan_item = db.get(CastingPlanItem, item_in.casting_plan_item_id)
        if plan_item is None:
            raise HTTPException(
                status_code=404,
                detail=f"Không tìm thấy dòng kế hoạch ID={item_in.casting_plan_item_id}.",
            )

    product_id = (
        item_in.product_id
        if item_in.product_id is not None
        else (plan_item.product_id if plan_item else None)
    )
    prod = db.get(Product, product_id) if product_id is not None else None
    if product_id is not None and prod is None:
        raise HTTPException(
            status_code=404, detail=f"Không tìm thấy Sản phẩm ID={product_id}."
        )

    snapshot_name = (
        (item_in.product_name_snapshot or "").strip()
        or (plan_item.product_name_clean if plan_item else "")
        or (prod.name if prod else "")
    )
    if not snapshot_name:
        raise HTTPException(
            status_code=400,
            detail=f"Chùm #{item_in.cluster_seq}: Thiếu tên sản phẩm.",
        )

    pcs = (
        item_in.pcs_per_cluster
        if item_in.pcs_per_cluster is not None
        else (plan_item.pcs_per_cluster if plan_item else 1)
    )
    wt = (
        item_in.weight_per_cluster_kg
        if item_in.weight_per_cluster_kg is not None
        else (
            plan_item.weight_per_cluster_kg
            if plan_item and plan_item.weight_per_cluster_kg is not None
            else (
                round(prod.weight_per_piece_kg * pcs, 2)
                if prod and prod.weight_per_piece_kg
                else None
            )
        )
    )
    heat = (
        (item_in.heat_code or "").strip()
        or (flask.heat_code or "").strip()
        or (plan_item.heat_batch_no if plan_item and plan_item.heat_batch_no else None)
    )

    return LfcFlaskCluster(
        flask_id=flask.id,
        cluster_seq=item_in.cluster_seq,
        casting_plan_item_id=plan_item.id if plan_item else None,
        product_id=product_id,
        product_name_snapshot=snapshot_name,
        pcs_per_cluster=max(1, int(pcs)),
        weight_per_cluster_kg=wt,
        status="WAITING",
        heat_code=heat or None,
        anomaly_note=(item_in.anomaly_note or "").strip() or None,
    )


def create_lfc_flask(
    db: Session,
    *,
    workshop: WorkshopUnit,
    payload: LfcFlaskCreateIn,
    actor: User,
) -> LfcFlask:
    existing_active = db.scalar(
        select(LfcFlask).where(
            LfcFlask.workshop_unit_id == workshop.id,
            LfcFlask.report_date == payload.report_date,
            LfcFlask.shift_code == payload.shift_code.strip(),
            LfcFlask.flask_no == payload.flask_no,
            LfcFlask.status.in_(["PACKING", "READY_TO_POUR", "POURING"]),
        )
    )
    if existing_active is not None:
        raise HTTPException(
            status_code=409,
            detail=f"Thùng #{payload.flask_no} đang ở trạng thái '{existing_active.status}' trong ca này (ID={existing_active.id}).",
        )

    max_cycle = db.scalar(
        select(func.max(LfcFlask.cycle_no)).where(
            LfcFlask.workshop_unit_id == workshop.id,
            LfcFlask.report_date == payload.report_date,
            LfcFlask.shift_code == payload.shift_code.strip(),
            LfcFlask.flask_no == payload.flask_no,
        )
    )
    cycle_no = int(max_cycle or 0) + 1

    seqs = [c.cluster_seq for c in payload.clusters]
    if len(seqs) != len(set(seqs)):
        raise HTTPException(
            status_code=400, detail="STT chùm trong cùng một thùng không được trùng nhau."
        )

    flask = LfcFlask(
        workshop_unit_id=workshop.id,
        casting_plan_id=payload.casting_plan_id,
        report_date=payload.report_date,
        shift_code=payload.shift_code.strip(),
        flask_no=payload.flask_no,
        cycle_no=cycle_no,
        flask_label=(payload.flask_label or "").strip() or None,
        status="READY_TO_POUR" if payload.mark_ready else "PACKING",
        pump_code=payload.pump_code,
        parallel_flasks=payload.parallel_flasks,
        heat_code=(payload.heat_code or "").strip() or None,
        notes=(payload.notes or "").strip() or None,
        packed_by=actor.full_name or actor.email,
    )
    db.add(flask)
    db.flush()

    for c_in in sorted(payload.clusters, key=lambda x: x.cluster_seq):
        db.add(_build_cluster_from_input(db, flask=flask, item_in=c_in))

    db.flush()
    return load_flask_full(db, flask.id)


def bulk_assign_lfc_flasks(
    db: Session,
    *,
    workshop: WorkshopUnit,
    payload: LfcFlaskBulkAssignIn,
    actor: User,
) -> list[LfcFlask]:
    unique_nos: list[int] = []
    seen_nos: set[int] = set()
    for raw_no in payload.flask_nos:
        fno = int(raw_no)
        if fno < 1 or fno > 9999:
            raise HTTPException(
                status_code=400,
                detail=f"Số thùng '{fno}' phải nằm trong khoảng 1..9999.",
            )
        if fno not in seen_nos:
            seen_nos.add(fno)
            unique_nos.append(fno)

    if not unique_nos:
        raise HTTPException(
            status_code=400, detail="Cần nhập ít nhất 1 số thùng hợp lệ."
        )

    shift_code = payload.shift_code.strip()
    clashes = list(
        db.scalars(
            select(LfcFlask)
            .options(selectinload(LfcFlask.clusters))
            .where(
                LfcFlask.workshop_unit_id == workshop.id,
                LfcFlask.report_date == payload.report_date,
                LfcFlask.shift_code == shift_code,
                LfcFlask.flask_no.in_(unique_nos),
                LfcFlask.status.in_(["PACKING", "READY_TO_POUR", "POURING"]),
            )
            .order_by(LfcFlask.flask_no.asc())
        ).all()
    )
    if clashes:
        clash_desc = ", ".join(
            f"Thùng #{c.flask_no} ({c.clusters[0].product_name_snapshot if c.clusters else c.status})"
            for c in clashes
        )
        raise HTTPException(
            status_code=409,
            detail=f"Số thùng bị trùng trong ca hiện tại: {clash_desc}.",
        )

    created: list[LfcFlask] = []
    for fno in unique_nos:
        create_in = LfcFlaskCreateIn(
            casting_plan_id=payload.casting_plan_id,
            report_date=payload.report_date,
            shift_code=shift_code,
            flask_no=fno,
            pump_code=payload.pump_code,
            parallel_flasks=1,
            heat_code=payload.heat_code,
            mark_ready=True,
            clusters=[
                LfcClusterAssignIn(
                    cluster_seq=1,
                    casting_plan_item_id=payload.casting_plan_item_id,
                    product_id=payload.product_id,
                    product_name_snapshot=payload.product_name_snapshot,
                    pcs_per_cluster=payload.pcs_per_cluster,
                    weight_per_cluster_kg=payload.weight_per_cluster_kg,
                    heat_code=payload.heat_code,
                )
            ],
        )
        created.append(
            create_lfc_flask(db, workshop=workshop, payload=create_in, actor=actor)
        )
    return created


def update_lfc_flask(
    db: Session,
    *,
    flask_id: int,
    payload: LfcFlaskUpdateIn,
) -> LfcFlask:
    flask = load_flask_full(db, flask_id)
    if payload.flask_no is not None and payload.flask_no != flask.flask_no:
        clash = db.scalar(
            select(LfcFlask).where(
                LfcFlask.workshop_unit_id == flask.workshop_unit_id,
                LfcFlask.report_date == flask.report_date,
                LfcFlask.shift_code == flask.shift_code,
                LfcFlask.flask_no == payload.flask_no,
                LfcFlask.status.in_(["PACKING", "READY_TO_POUR", "POURING"]),
                LfcFlask.id != flask.id,
            )
        )
        if clash is not None:
            raise HTTPException(
                status_code=409,
                detail=f"Thùng #{payload.flask_no} đang hoạt động trong ca này.",
            )
        flask.flask_no = payload.flask_no

    if payload.flask_label is not None:
        flask.flask_label = payload.flask_label.strip() or None
    if payload.pump_code is not None and payload.pump_code != flask.pump_code:
        if flask.status in ("POURING", "POURED", "SYNCED_BM0402") or any(
            c.status in ("POURING", "POURED") for c in flask.clusters
        ):
            raise HTTPException(
                status_code=409,
                detail="Chỉ được đổi Bơm hút chân không trước khi bắt đầu rót thùng.",
            )
        flask.pump_code = payload.pump_code
    if payload.parallel_flasks is not None:
        flask.parallel_flasks = payload.parallel_flasks
    if payload.heat_code is not None:
        flask.heat_code = payload.heat_code.strip() or None
    if payload.notes is not None:
        flask.notes = payload.notes.strip() or None

    if payload.clusters is not None:
        if any(c.status in ("POURING", "POURED") for c in flask.clusters):
            raise HTTPException(
                status_code=409,
                detail="Thùng đã có chùm đang rót hoặc đã rót xong, không thể xếp lại danh sách chùm.",
            )
        seqs = [c.cluster_seq for c in payload.clusters]
        if len(seqs) != len(set(seqs)):
            raise HTTPException(
                status_code=400, detail="STT chùm trong thùng không được trùng nhau."
            )
        for old_c in list(flask.clusters):
            db.delete(old_c)
        db.flush()
        for c_in in sorted(payload.clusters, key=lambda x: x.cluster_seq):
            db.add(_build_cluster_from_input(db, flask=flask, item_in=c_in))

    db.flush()
    return load_flask_full(db, flask.id)


def bulk_assign_lfc_flasks(
    db: Session,
    *,
    workshop: WorkshopUnit,
    payload: LfcFlaskBulkAssignIn,
    actor: User,
) -> list[LfcFlask]:
    unique_nos: list[int] = []
    seen_nos: set[int] = set()
    for raw_no in payload.flask_nos:
        fno = int(raw_no)
        if fno < 1 or fno > 9999:
            raise HTTPException(
                status_code=400,
                detail=f"Số thùng '{fno}' phải nằm trong khoảng 1..9999.",
            )
        if fno not in seen_nos:
            seen_nos.add(fno)
            unique_nos.append(fno)

    if not unique_nos:
        raise HTTPException(
            status_code=400, detail="Cần nhập ít nhất 1 số thùng hợp lệ."
        )

    shift_code = payload.shift_code.strip()
    clashes = list(
        db.scalars(
            select(LfcFlask)
            .options(selectinload(LfcFlask.clusters))
            .where(
                LfcFlask.workshop_unit_id == workshop.id,
                LfcFlask.report_date == payload.report_date,
                LfcFlask.shift_code == shift_code,
                LfcFlask.flask_no.in_(unique_nos),
                LfcFlask.status.in_(["PACKING", "READY_TO_POUR", "POURING"]),
            )
            .order_by(LfcFlask.flask_no.asc())
        ).all()
    )
    if clashes:
        clash_desc = ", ".join(
            f"Thùng #{c.flask_no} ({c.clusters[0].product_name_snapshot if c.clusters else c.status})"
            for c in clashes
        )
        raise HTTPException(
            status_code=409,
            detail=f"Số thùng bị trùng trong ca hiện tại: {clash_desc}.",
        )

    created: list[LfcFlask] = []
    for fno in unique_nos:
        create_in = LfcFlaskCreateIn(
            casting_plan_id=payload.casting_plan_id,
            report_date=payload.report_date,
            shift_code=shift_code,
            flask_no=fno,
            pump_code=payload.pump_code,
            parallel_flasks=1,
            heat_code=payload.heat_code,
            mark_ready=True,
            clusters=[
                LfcClusterAssignIn(
                    cluster_seq=1,
                    casting_plan_item_id=payload.casting_plan_item_id,
                    product_id=payload.product_id,
                    product_name_snapshot=payload.product_name_snapshot,
                    pcs_per_cluster=payload.pcs_per_cluster,
                    weight_per_cluster_kg=payload.weight_per_cluster_kg,
                    heat_code=payload.heat_code,
                )
            ],
        )
        created.append(
            create_lfc_flask(db, workshop=workshop, payload=create_in, actor=actor)
        )
    return created


def _format_vn_hms(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    local = dt.astimezone(VN_TZ) if dt.tzinfo else dt.replace(tzinfo=VN_TZ)
    return local.strftime("%H:%M:%S")


def _get_or_create_bm0402_report(
    db: Session,
    *,
    workshop: WorkshopUnit,
    report_date: date,
    shift_code: str,
    reporter_name: str,
    actor_email: str,
) -> DailyReport:
    rep = db.scalar(
        select(DailyReport).where(
            DailyReport.workshop_unit_id == workshop.id,
            DailyReport.report_date == report_date,
            DailyReport.shift_code == shift_code,
        )
    )
    if rep is not None:
        return rep

    shift = db.scalar(select(Shift).where(Shift.code == shift_code))
    if shift is not None:
        info = build_shift_info_for_date(workshop, shift, report_date)
        shift_label = info.display_label
    else:
        shift_label = f"{shift_code} ({report_date:%d/%m/%Y})"

    rep = DailyReport(
        workshop_unit_id=workshop.id,
        form_code="BM.KTCN.04.02",
        report_date=report_date,
        shift_code=shift_code,
        shift_label=shift_label,
        reporter_name=reporter_name or "Tổ trưởng Đúc 1 (Auto LFC)",
        status="SUBMITTED",
        submitted_at=datetime.now(UTC),
        album_share_token=secrets.token_urlsafe(18),
        notes="Tạo tự động từ khâu Bãi rót LFC.",
        created_by=actor_email,
    )
    db.add(rep)
    db.flush()
    return rep


def _resolve_combined_vacuum_source(clusters: list[LfcFlaskCluster]) -> str | None:
    srcs = [c.vacuum_source for c in clusters if c.vacuum_source]
    if not srcs:
        return None
    if all(s == "P_SAND" for s in srcs):
        return "P_SAND"
    if "P_SOURCE" in srcs:
        return "P_SOURCE"
    return srcs[-1]


def sync_flask_to_bm0402(
    db: Session,
    flask: LfcFlask,
    *,
    actor_email: str,
    reporter_name: str = "",
) -> dict[str, Any]:
    """
    Phương án A (đã chốt): Gom các chùm đã rót trong 1 Thùng theo (product_id, Kg/chùm, heat_code)
    thành 1 dòng BM.KTCN.04.02. Bảo toàn toàn bộ dòng nhập tay (lfc_flask_id IS NULL).
    """
    flask = load_flask_full(db, flask.id)
    ws = db.get(WorkshopUnit, flask.workshop_unit_id)
    if ws is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy phân xưởng Đúc 1.")

    report = (
        db.get(DailyReport, flask.daily_report_id)
        if flask.daily_report_id is not None
        else None
    )
    if report is None:
        report = _get_or_create_bm0402_report(
            db,
            workshop=ws,
            report_date=flask.report_date,
            shift_code=flask.shift_code,
            reporter_name=reporter_name or flask.poured_by or flask.packed_by or "",
            actor_email=actor_email,
        )
        flask.daily_report_id = report.id
        db.flush()

    poured = [c for c in flask.clusters if c.status == "POURED"]
    warnings: list[str] = []
    mappable: list[LfcFlaskCluster] = []
    skipped_unmapped = 0
    for c in poured:
        if c.product_id is None:
            skipped_unmapped += 1
            warnings.append(
                f"Chùm #{c.cluster_seq} ({c.product_name_snapshot}) chưa gắn mã Sản phẩm chuẩn nên chưa đổ sang BM.KTCN.04.02."
            )
            continue
        mappable.append(c)

    if not mappable:
        return {
            "daily_report_id": report.id,
            "synced_lines": 0,
            "skipped_unmapped_clusters": skipped_unmapped,
            "warnings": warnings,
        }

    # Gom theo (product_id, rounded weight_per_cluster_kg, heat_code)
    grouped: dict[tuple[int, float, str], list[LfcFlaskCluster]] = defaultdict(list)
    for c in mappable:
        wt_key = round(float(c.weight_per_cluster_kg or 0.0), 2)
        heat_key = (c.heat_code or flask.heat_code or "").strip()
        grouped[(int(c.product_id), wt_key, heat_key)].append(c)

    # Nếu thùng có >1 nhóm SP khác nhau -> tạo/cập nhật PourGroup THUNG-{flask_no}
    pour_group: PourGroup | None = None
    if len(grouped) > 1:
        pg_code = (
            f"THUNG-{flask.flask_no}"
            if flask.cycle_no <= 1
            else f"THUNG-{flask.flask_no}-L{flask.cycle_no}"
        )
        if flask.pour_group_id is not None:
            pour_group = db.get(PourGroup, flask.pour_group_id)
        if pour_group is None:
            pour_group = db.scalar(
                select(PourGroup).where(
                    PourGroup.daily_report_id == report.id,
                    PourGroup.group_code == pg_code,
                )
            )
        all_vmins = [
            c.vacuum_actual_min_kgcm2
            for c in mappable
            if c.vacuum_actual_min_kgcm2 is not None
        ]
        all_vmaxs = [
            c.vacuum_actual_max_kgcm2
            for c in mappable
            if c.vacuum_actual_max_kgcm2 is not None
        ]
        all_temps = [c.pour_temp_c for c in mappable if c.pour_temp_c is not None]
        if not all_temps and flask.pour_temp_c is not None:
            all_temps = [flask.pour_temp_c]
        total_wt = sum(
            c.weight_per_cluster_kg
            for c in mappable
            if c.weight_per_cluster_kg is not None
        )
        total_tm = sum(c.pour_time_s for c in mappable if c.pour_time_s is not None)
        earliest_start = min(
            (c.pour_start_at for c in mappable if c.pour_start_at is not None),
            default=None,
        )
        pg_vmin = min(all_vmins) if all_vmins else None
        pg_vmax = max(all_vmaxs) if all_vmaxs else pg_vmin
        pg_vac_source = _resolve_combined_vacuum_source(mappable)
        pg_temp = round(sum(all_temps) / len(all_temps), 1) if all_temps else None
        pg_wt = round(total_wt, 2) if total_wt > 0 else None
        pg_tm = round(total_tm, 1) if total_tm > 0 else None
        pg_spd = compute_pour_speed_kgs(pg_wt, pg_tm)
        pg_start_str = _format_vn_hms(earliest_start)

        if pour_group is None:
            pour_group = PourGroup(
                daily_report_id=report.id,
                group_code=pg_code,
                vacuum_actual_min_kgcm2=pg_vmin,
                vacuum_actual_max_kgcm2=pg_vmax,
                vacuum_source=pg_vac_source,
                pour_temp_c=pg_temp,
                pour_weight_kg=pg_wt,
                pour_time_s=pg_tm,
                pour_speed_kgs=pg_spd,
                pour_start_at=pg_start_str,
                created_by=actor_email,
            )
            db.add(pour_group)
            db.flush()
        else:
            pour_group.group_code = pg_code
            pour_group.vacuum_actual_min_kgcm2 = pg_vmin
            pour_group.vacuum_actual_max_kgcm2 = pg_vmax
            pour_group.vacuum_source = pg_vac_source
            pour_group.pour_temp_c = pg_temp
            pour_group.pour_weight_kg = pg_wt
            pour_group.pour_time_s = pg_tm
            pour_group.pour_speed_kgs = pg_spd
            pour_group.pour_start_at = pg_start_str
        flask.pour_group_id = pour_group.id
        db.flush()
    else:
        flask.pour_group_id = None

    existing_flask_lines = {
        ln.lfc_line_key: ln
        for ln in db.scalars(
            select(ReportLine).where(
                ReportLine.daily_report_id == report.id,
                ReportLine.lfc_flask_id == flask.id,
            )
        ).all()
        if ln.lfc_line_key
    }

    max_line_no = (
        db.scalar(
            select(func.max(ReportLine.line_no)).where(
                ReportLine.daily_report_id == report.id
            )
        )
        or 0
    )

    kept_keys: set[str] = set()
    synced_lines = 0

    for (pid, wt_key, heat_key), grp in grouped.items():
        prod = db.get(Product, pid)
        if prod is None:
            continue
        line_key = f"flask:{flask.id}:prod:{pid}:wt:{wt_key:.2f}:heat:{heat_key}"
        kept_keys.add(line_key)

        pcs_set = {c.pcs_per_cluster for c in grp}
        total_pcs = sum(c.pcs_per_cluster for c in grp)
        if len(pcs_set) == 1:
            cast_qty_text = f"{len(grp)}x{next(iter(pcs_set))}"
        else:
            cast_qty_text = str(total_pcs)
        try:
            cast_total_pcs = parse_cast_qty_expr(cast_qty_text)
        except ValueError:
            cast_total_pcs = total_pcs

        wts = [c.weight_per_cluster_kg for c in grp if c.weight_per_cluster_kg is not None]
        tms = [c.pour_time_s for c in grp if c.pour_time_s is not None]
        temps = [c.pour_temp_c for c in grp if c.pour_temp_c is not None]
        if not temps and flask.pour_temp_c is not None:
            temps = [flask.pour_temp_c]

        vmins = [
            abs(c.vacuum_actual_min_kgcm2)
            for c in grp
            if c.vacuum_actual_min_kgcm2 is not None
        ]
        vmaxs = [
            abs(c.vacuum_actual_max_kgcm2)
            for c in grp
            if c.vacuum_actual_max_kgcm2 is not None
        ]
        vmin = min(vmins) if vmins else None
        vmax = max(vmaxs) if vmaxs else vmin
        if vmin is not None and vmax is not None and vmin > vmax:
            vmin, vmax = vmax, vmin
        line_vac_source = _resolve_combined_vacuum_source(grp)

        wt_kg = round(sum(wts), 2) if wts else None
        tm_s = round(sum(tms), 1) if tms else None
        spd_kgs = compute_pour_speed_kgs(wt_kg, tm_s)
        temp_c = round(sum(temps) / len(temps), 1) if temps else None

        starts = [c.pour_start_at for c in grp if c.pour_start_at is not None]
        ends = [c.pour_end_at or c.pour_start_at for c in grp if c.pour_start_at is not None]
        win_start = min(starts) if starts else None
        win_end = max(ends) if ends else None
        start_str = _format_vn_hms(win_start)

        vbatch_ids = [c.vacuum_batch_id for c in grp if c.vacuum_batch_id is not None]
        vacuum_batch_id = vbatch_ids[-1] if vbatch_ids else None
        pump_codes = [c.pump_code for c in grp if c.pump_code is not None]
        pump_code = pump_codes[-1] if pump_codes else flask.pump_code

        cluster_notes = [c.anomaly_note.strip() for c in grp if c.anomaly_note and c.anomaly_note.strip()]
        auto_note = "; ".join(cluster_notes) if cluster_notes else None

        line = existing_flask_lines.get(line_key)
        if line is None:
            max_line_no += 1
            flags = evaluate_bm0402_spec_violations(
                effective_requirements(prod),
                vacuum_actual_min=vmin,
                vacuum_actual_max=vmax,
                pour_temp_actual_c=temp_c,
                pour_speed_actual_kgs=spd_kgs,
            )
            line = ReportLine(
                daily_report_id=report.id,
                line_no=max_line_no,
                product_id=pid,
                pour_group_id=pour_group.id if pour_group else None,
                heat_code=heat_key or None,
                cast_qty_text=cast_qty_text,
                cast_total_pcs=cast_total_pcs,
                vacuum_actual_min_kgcm2=vmin,
                vacuum_actual_max_kgcm2=vmax,
                vacuum_source=line_vac_source,
                pour_temp_actual_c=temp_c,
                pour_weight_kg=wt_kg,
                pour_time_s=tm_s,
                pour_speed_actual_kgs=spd_kgs,
                pour_start_at=start_str,
                anomaly_note=auto_note,
                has_spec_violation=any(flags.values()),
                violation_flags_json=flags,
                vacuum_batch_id=vacuum_batch_id,
                vacuum_window_start_at=win_start,
                vacuum_window_end_at=win_end,
                flask_no=flask.flask_no,
                pump_code=pump_code,
                lfc_flask_id=flask.id,
                lfc_line_key=line_key,
                created_by=actor_email,
            )
            db.add(line)
            db.flush()
        else:
            line.pour_group_id = pour_group.id if pour_group else None
            line.heat_code = heat_key or None
            line.cast_qty_text = cast_qty_text
            line.cast_total_pcs = cast_total_pcs
            if vmin is not None:
                line.vacuum_actual_min_kgcm2 = vmin
            if vmax is not None:
                line.vacuum_actual_max_kgcm2 = vmax
            if vmin is not None or vmax is not None:
                line.vacuum_source = line_vac_source
            if temp_c is not None:
                line.pour_temp_actual_c = temp_c
            if wt_kg is not None:
                line.pour_weight_kg = wt_kg
            if tm_s is not None:
                line.pour_time_s = tm_s
            line.pour_speed_actual_kgs = compute_pour_speed_kgs(
                line.pour_weight_kg, line.pour_time_s
            )
            if start_str:
                line.pour_start_at = start_str
            if auto_note and not line.anomaly_note:
                line.anomaly_note = auto_note
            if vacuum_batch_id is not None:
                line.vacuum_batch_id = vacuum_batch_id
            line.vacuum_window_start_at = win_start
            line.vacuum_window_end_at = win_end
            line.flask_no = flask.flask_no
            line.pump_code = pump_code

            flags = evaluate_bm0402_spec_violations(
                effective_requirements(
                    prod,
                    req_vacuum_text=line.req_vacuum_text,
                    req_temp_text=line.req_temp_text,
                    req_speed_text=line.req_speed_text,
                ),
                vacuum_actual_min=line.vacuum_actual_min_kgcm2,
                vacuum_actual_max=line.vacuum_actual_max_kgcm2,
                pour_temp_actual_c=line.pour_temp_actual_c,
                pour_speed_actual_kgs=line.pour_speed_actual_kgs,
            )
            line.has_spec_violation = any(flags.values())
            line.violation_flags_json = flags
            db.flush()

        for c in grp:
            c.report_line_id = line.id
        synced_lines += 1

    # Xóa các dòng LFC cũ thuộc chính thùng này không còn tồn tại (không đụng dòng nhập tay)
    for old_key, old_line in existing_flask_lines.items():
        if old_key not in kept_keys:
            db.delete(old_line)

    # Đánh số lại line_no gọn gàng
    all_lines = list(
        db.scalars(
            select(ReportLine)
            .where(ReportLine.daily_report_id == report.id)
            .order_by(ReportLine.line_no.asc(), ReportLine.id.asc())
        ).all()
    )
    for i, ln in enumerate(all_lines, start=1):
        ln.line_no = i

    if all(c.status in ("POURED", "SKIPPED") for c in flask.clusters):
        flask.status = "SYNCED_BM0402"

    db.flush()
    return {
        "daily_report_id": report.id,
        "synced_lines": synced_lines,
        "skipped_unmapped_clusters": skipped_unmapped,
        "warnings": warnings,
    }


def _finalize_cluster_stop(
    db: Session,
    *,
    cluster: LfcFlaskCluster,
    ended_at: datetime,
    override_pour_time_s: float | None,
    pour_temp_c: float | None,
    heat_code: str | None,
    anomaly_note: str | None,
    actor: User,
) -> None:
    if cluster.pour_start_at is None:
        cluster.pour_start_at = ended_at
    cluster.pour_end_at = ended_at

    if override_pour_time_s is not None and override_pour_time_s > 0:
        cluster.pour_time_s = round(float(override_pour_time_s), 1)
        cluster.pour_time_manual_override = True
    else:
        elapsed = (ended_at - cluster.pour_start_at).total_seconds()
        cluster.pour_time_s = round(max(1.0, elapsed), 1)
        cluster.pour_time_manual_override = False

    if pour_temp_c is not None:
        cluster.pour_temp_c = pour_temp_c
    if heat_code is not None and heat_code.strip():
        cluster.heat_code = heat_code.strip()
    if anomaly_note is not None:
        cluster.anomaly_note = anomaly_note.strip() or None

    cluster.pour_speed_kgs = compute_pour_speed_kgs(
        cluster.weight_per_cluster_kg, cluster.pour_time_s
    )
    cluster.status = "POURED"
    db.flush()

    from app.services.thingsboard_service import sync_cluster_from_thingsboard

    if not sync_cluster_from_thingsboard(db, flask=cluster.flask, cluster=cluster):
        match_vacuum_for_cluster(db, cluster)


def start_cluster_pour(
    db: Session,
    *,
    cluster_id: int,
    payload: LfcClusterPourStartIn,
    actor: User,
) -> LfcFlask:
    if payload.client_event_id:
        dup = db.scalar(
            select(LfcFlaskCluster).where(
                LfcFlaskCluster.client_event_id == payload.client_event_id
            )
        )
        if dup is not None:
            return load_flask_full(db, dup.flask_id)

    cluster = db.scalar(
        select(LfcFlaskCluster)
        .options(selectinload(LfcFlaskCluster.flask).selectinload(LfcFlask.clusters))
        .where(LfcFlaskCluster.id == cluster_id)
    )
    if cluster is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy chùm LFC.")

    flask = cluster.flask
    now_dt = payload.started_at or datetime.now(VN_TZ)
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=VN_TZ)

    # Nếu có chùm khác trong cùng thùng đang POURING -> tự động chốt chùm cũ trước
    stopped_any = False
    for other in flask.clusters:
        if other.id != cluster.id and other.status == "POURING":
            _finalize_cluster_stop(
                db,
                cluster=other,
                ended_at=now_dt,
                override_pour_time_s=None,
                pour_temp_c=None,
                heat_code=None,
                anomaly_note=None,
                actor=actor,
            )
            stopped_any = True

    cluster.status = "POURING"
    cluster.pour_start_at = now_dt
    cluster.pour_end_at = None
    cluster.pump_code = payload.pump_code
    cluster.parallel_flasks = payload.parallel_flasks
    if payload.heat_code is not None and payload.heat_code.strip():
        cluster.heat_code = payload.heat_code.strip()
    elif not cluster.heat_code and flask.heat_code:
        cluster.heat_code = flask.heat_code
    if payload.pour_temp_c is not None:
        cluster.pour_temp_c = payload.pour_temp_c
    elif cluster.pour_temp_c is None and flask.pour_temp_c is not None:
        cluster.pour_temp_c = flask.pour_temp_c

    cluster.plc_d200_cluster_no = cluster.cluster_seq
    if payload.client_event_id:
        cluster.client_event_id = payload.client_event_id

    flask.status = "POURING"
    flask.pump_code = payload.pump_code
    flask.parallel_flasks = payload.parallel_flasks
    if payload.heat_code is not None and payload.heat_code.strip():
        flask.heat_code = payload.heat_code.strip()
    if payload.pour_temp_c is not None:
        flask.pour_temp_c = payload.pour_temp_c
    flask.poured_by = actor.full_name or actor.email

    sync_status, sync_err = push_plc_metadata_to_edge(
        db,
        cluster_no=cluster.cluster_seq,
        flask_no=flask.flask_no,
        pump_code=payload.pump_code,
        parallel_flasks=payload.parallel_flasks,
    )
    cluster.plc_sync_status = sync_status
    cluster.plc_sync_error = sync_err
    db.flush()

    if stopped_any:
        sync_flask_to_bm0402(
            db, flask, actor_email=actor.email, reporter_name=actor.full_name
        )

    from app.services.thingsboard_service import push_pour_event_to_thingsboard

    active_flasks = list(
        db.scalars(
            select(LfcFlask).where(
                LfcFlask.workshop_unit_id == flask.workshop_unit_id,
                LfcFlask.report_date == flask.report_date,
                LfcFlask.shift_code == flask.shift_code,
                LfcFlask.status == "POURING",
            )
        ).all()
    )
    push_pour_event_to_thingsboard(
        db,
        event_type="START",
        flask=flask,
        cluster=cluster,
        active_flasks=active_flasks,
    )

    return load_flask_full(db, flask.id)


def stop_cluster_pour(
    db: Session,
    *,
    cluster_id: int,
    payload: LfcClusterPourStopIn,
    actor: User,
) -> LfcFlask:
    if payload.client_event_id:
        dup = db.scalar(
            select(LfcFlaskCluster).where(
                LfcFlaskCluster.client_event_id == payload.client_event_id
            )
        )
        if dup is not None and dup.status == "POURED":
            return load_flask_full(db, dup.flask_id)

    cluster = db.scalar(
        select(LfcFlaskCluster)
        .options(selectinload(LfcFlaskCluster.flask).selectinload(LfcFlask.clusters))
        .where(LfcFlaskCluster.id == cluster_id)
    )
    if cluster is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy chùm LFC.")

    ended_at = payload.ended_at or datetime.now(VN_TZ)
    if ended_at.tzinfo is None:
        ended_at = ended_at.replace(tzinfo=VN_TZ)

    _finalize_cluster_stop(
        db,
        cluster=cluster,
        ended_at=ended_at,
        override_pour_time_s=payload.override_pour_time_s,
        pour_temp_c=payload.pour_temp_c,
        heat_code=payload.heat_code,
        anomaly_note=payload.anomaly_note,
        actor=actor,
    )
    if payload.client_event_id and not cluster.client_event_id:
        cluster.client_event_id = payload.client_event_id

    flask = cluster.flask
    flask.poured_by = actor.full_name or actor.email
    if all(c.status in ("POURED", "SKIPPED") for c in flask.clusters):
        flask.status = "POURED"
    else:
        flask.status = "POURING"
    db.flush()

    # Tự động đổ ngay sang Báo cáo Đúc 1 (BM.KTCN.04.02) của ca mỗi lần bấm DỪNG
    sync_flask_to_bm0402(
        db, flask, actor_email=actor.email, reporter_name=actor.full_name
    )

    from app.services.thingsboard_service import push_pour_event_to_thingsboard

    active_flasks = list(
        db.scalars(
            select(LfcFlask).where(
                LfcFlask.workshop_unit_id == flask.workshop_unit_id,
                LfcFlask.report_date == flask.report_date,
                LfcFlask.shift_code == flask.shift_code,
                LfcFlask.status == "POURING",
            )
        ).all()
    )
    push_pour_event_to_thingsboard(
        db,
        event_type="STOP",
        flask=flask,
        cluster=cluster,
        active_flasks=active_flasks,
    )

    return load_flask_full(db, flask.id)


def patch_cluster(
    db: Session,
    *,
    cluster_id: int,
    payload: LfcClusterPatchIn,
    actor: User,
) -> LfcFlask:
    cluster = db.scalar(
        select(LfcFlaskCluster)
        .options(selectinload(LfcFlaskCluster.flask))
        .where(LfcFlaskCluster.id == cluster_id)
    )
    if cluster is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy chùm LFC.")

    if payload.product_id is not None:
        prod = db.get(Product, payload.product_id)
        if prod is None:
            raise HTTPException(
                status_code=404, detail=f"Không tìm thấy Sản phẩm ID={payload.product_id}."
            )
        cluster.product_id = prod.id
        cluster.product_name_snapshot = prod.name
    if payload.weight_per_cluster_kg is not None:
        cluster.weight_per_cluster_kg = payload.weight_per_cluster_kg
    if payload.pour_time_s is not None:
        cluster.pour_time_s = round(float(payload.pour_time_s), 1)
        cluster.pour_time_manual_override = True
    if payload.pour_temp_c is not None:
        cluster.pour_temp_c = payload.pour_temp_c
    if payload.heat_code is not None:
        cluster.heat_code = payload.heat_code.strip() or None
    if payload.anomaly_note is not None:
        cluster.anomaly_note = payload.anomaly_note.strip() or None

    if cluster.pour_time_s is not None:
        cluster.pour_speed_kgs = compute_pour_speed_kgs(
            cluster.weight_per_cluster_kg, cluster.pour_time_s
        )
    db.flush()

    if cluster.status == "POURED":
        sync_flask_to_bm0402(
            db, cluster.flask, actor_email=actor.email, reporter_name=actor.full_name
        )

    return load_flask_full(db, cluster.flask_id)


def process_offline_batch_sync(
    db: Session, *, payload: LfcOfflineBatchSyncIn, actor: User
) -> dict[str, Any]:
    processed = 0
    skipped_duplicates = 0
    errors: list[str] = []
    failed_event_ids: list[str] = []

    for ev in payload.events:
        if ev.client_event_id:
            dup = db.scalar(
                select(LfcFlaskCluster).where(
                    LfcFlaskCluster.client_event_id == ev.client_event_id
                )
            )
            if dup is not None:
                skipped_duplicates += 1
                continue
        try:
            et = ev.event_type.upper().strip()
            if et == "POUR_START":
                safe_parallel = max(1, min(200, int(ev.parallel_flasks or 1)))
                with db.begin_nested():
                    start_cluster_pour(
                        db,
                        cluster_id=ev.cluster_id,
                        payload=LfcClusterPourStartIn(
                            pump_code=ev.pump_code or 1,
                            parallel_flasks=safe_parallel,
                            heat_code=ev.heat_code,
                            pour_temp_c=ev.pour_temp_c,
                            started_at=ev.timestamp,
                            client_event_id=ev.client_event_id,
                        ),
                        actor=actor,
                    )
            elif et == "POUR_STOP":
                with db.begin_nested():
                    stop_cluster_pour(
                        db,
                        cluster_id=ev.cluster_id,
                        payload=LfcClusterPourStopIn(
                            ended_at=ev.timestamp,
                            override_pour_time_s=ev.override_pour_time_s,
                            pour_temp_c=ev.pour_temp_c,
                            heat_code=ev.heat_code,
                            anomaly_note=ev.anomaly_note,
                            client_event_id=ev.client_event_id,
                        ),
                        actor=actor,
                    )
            elif et == "CLUSTER_PATCH":
                with db.begin_nested():
                    patch_cluster(
                        db,
                        cluster_id=ev.cluster_id,
                        payload=LfcClusterPatchIn(
                            pour_time_s=ev.pour_time_s,
                            pour_temp_c=ev.pour_temp_c,
                            heat_code=ev.heat_code,
                            anomaly_note=ev.anomaly_note,
                        ),
                        actor=actor,
                    )
            else:
                errors.append(f"Sự kiện không hỗ trợ: {ev.event_type}")
                if ev.client_event_id:
                    failed_event_ids.append(ev.client_event_id)
                continue
            processed += 1
        except HTTPException as exc:
            errors.append(f"Cluster #{ev.cluster_id} ({ev.event_type}): {exc.detail}")
            if ev.client_event_id:
                failed_event_ids.append(ev.client_event_id)
        except ValidationError as exc:
            first_err = exc.errors()[0] if exc.errors() else {}
            loc = ".".join(str(x) for x in first_err.get("loc", []))
            msg = str(first_err.get("msg") or "Dữ liệu không hợp lệ")
            short_msg = f"{loc}: {msg}" if loc else msg
            errors.append(f"Cluster #{ev.cluster_id} ({ev.event_type}): {short_msg}")
            if ev.client_event_id:
                failed_event_ids.append(ev.client_event_id)
        except Exception as exc:
            errors.append(f"Cluster #{ev.cluster_id} ({ev.event_type}): {exc}")
            if ev.client_event_id:
                failed_event_ids.append(ev.client_event_id)

    return {
        "processed": processed,
        "skipped_duplicates": skipped_duplicates,
        "errors": errors,
        "failed_event_ids": failed_event_ids,
    }
