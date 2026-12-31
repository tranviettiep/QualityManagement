from datetime import UTC, date, datetime, timedelta
import secrets
from typing import Annotated, Any

from fastapi import (
    APIRouter,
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
    Attachment,
    DailyReport,
    LfcFlaskCluster,
    PourGroup,
    Product,
    ReportLine,
    Shift,
    User,
    WorkshopUnit,
)
from app.schemas import (
    AttachmentOut,
    BM0402LineIn,
    BM0402ReportCreate,
    BM0402ReportOut,
    BM0402ReportUpdate,
    BM0402SummaryStats,
    ExcelImportCommitRequest,
    PourGroupIn,
    ReportShiftChange,
    ReportShiftOut,
    UnlockReportRequest,
)
from app.security import get_current_user, has_permission, require_permission
from app.errors import REPORT_SHIFT_EXISTS, GuidedHTTPException
from app.services.required_text import MIN_REASON_LENGTH, require_text
from app.services.image_upload import read_images
from app.services.audit import record_audit_log
from app.services.db_locks import lock_daily_report
from app.services.bm0402_image_exporter import render_bm0402_report_png
from app.services.bm0402_service import (
    compute_bm0402_summary_stats,
    compute_pour_speed_kgs,
    effective_requirements,
    evaluate_bm0402_spec_violations,
    parse_cast_qty_expr,
)
from app.services.album_link import album_photo_key
from app.services.bm0403_service import (
    enforce_report_edit_permission,
    enforce_report_view_permission,
    enforce_report_workshop_write_scope,
    resolve_report_view_workshop_scope,
)
from app.services.drive_adapter import (
    DriveAdapter,
    build_defect_photo_filename,
    extract_google_drive_id,
    format_report_batch_folder,
    get_drive_adapter,
    next_photo_sequence_for_prefix,
    sanitize_folder_segment,
    short_defect_slug,
)
from app.services.shift_resolver import build_shift_info_for_date
from app.services.excel_importer import (
    build_sample_monthly_excel_bytes,
    commit_monthly_excel_import,
    preview_monthly_excel_import,
)

router = APIRouter(prefix="/api/reports", tags=["reports-bm0402-and-excel"])


def _bm0402_query_options():
    return [
        selectinload(DailyReport.workshop_unit),
        selectinload(DailyReport.pour_groups),
        selectinload(DailyReport.lines).selectinload(ReportLine.pour_group),
        selectinload(DailyReport.lines)
        .selectinload(ReportLine.product)
        .selectinload(Product.customer),
        selectinload(DailyReport.lines)
        .selectinload(ReportLine.product)
        .selectinload(Product.product_group),
        selectinload(DailyReport.lines)
        .selectinload(ReportLine.product)
        .selectinload(Product.tech_versions),
        selectinload(DailyReport.lines)
        .selectinload(ReportLine.product)
        .selectinload(Product.aliases),
        selectinload(DailyReport.lines).selectinload(ReportLine.lfc_clusters),
        selectinload(DailyReport.lines).selectinload(ReportLine.line_attachments),
    ]


def _load_bm0402_full(db: Session, report_id: int) -> DailyReport:
    rep = db.scalar(
        select(DailyReport)
        .options(*_bm0402_query_options())
        .where(DailyReport.id == report_id, DailyReport.form_code == "BM.KTCN.04.02")
    )
    if rep is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy báo cáo Đúc 1 (BM.KTCN.04.02).")
    return rep


def _serialize_bm0402(
    db: Session, report: DailyReport, viewer: User | None
) -> BM0402ReportOut:
    stats = BM0402SummaryStats(**compute_bm0402_summary_stats(report))
    editable = False
    if viewer is not None:
        try:
            enforce_report_edit_permission(db, user=viewer, report=report)
            editable = True
        except HTTPException:
            editable = False
    out = BM0402ReportOut.model_validate(report)
    out.album_photo_key = album_photo_key(report)
    out.is_editable_now = editable
    out.summary_stats = stats
    return out


def _populate_bm0402_lines(
    db: Session,
    *,
    report: DailyReport,
    pour_groups_in: list[PourGroupIn],
    lines_in: list[BM0402LineIn],
    actor_email: str,
    preserved_atts_by_old_line_id: dict[int, list[Attachment]] | None = None,
    preserved_lfc_by_old_line_id: dict[int, dict[str, Any]] | None = None,
) -> None:
    if not lines_in:
        raise HTTPException(
            status_code=400, detail="Báo cáo Đúc 1 phải có ít nhất 1 dòng Sản phẩm."
        )

    pg_map: dict[str, PourGroup] = {}
    for pg_in in pour_groups_in:
        code = pg_in.group_code.strip()
        if not code:
            continue
        vmin = abs(pg_in.vacuum_actual_min_kgcm2) if pg_in.vacuum_actual_min_kgcm2 is not None else None
        vmax = abs(pg_in.vacuum_actual_max_kgcm2) if pg_in.vacuum_actual_max_kgcm2 is not None else None
        if vmin is not None and vmax is not None and vmin > vmax:
            vmin, vmax = vmax, vmin
        spd = compute_pour_speed_kgs(pg_in.pour_weight_kg, pg_in.pour_time_s)
        pg_obj = PourGroup(
            daily_report_id=report.id,
            group_code=code,
            vacuum_actual_min_kgcm2=vmin,
            vacuum_actual_max_kgcm2=vmax,
            vacuum_source=pg_in.vacuum_source,
            pour_temp_c=pg_in.pour_temp_c,
            pour_weight_kg=pg_in.pour_weight_kg,
            pour_time_s=pg_in.pour_time_s,
            pour_speed_kgs=spd,
            pour_start_at=pg_in.pour_start_at,
            created_by=actor_email,
        )
        db.add(pg_obj)
        db.flush()
        pg_map[code] = pg_obj

    for idx, line_in in enumerate(lines_in, start=1):
        prod = db.get(Product, line_in.product_id)
        if prod is None:
            raise HTTPException(
                status_code=404,
                detail=f"Dòng #{idx}: Không tìm thấy Sản phẩm ID={line_in.product_id}.",
            )
        try:
            total_pcs = parse_cast_qty_expr(line_in.cast_qty_text)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        pg_obj = (
            pg_map.get(line_in.pour_group_code.strip())
            if line_in.pour_group_code and line_in.pour_group_code.strip()
            else None
        )

        # Nếu thuộc Nhóm rót chung, kế thừa thông số của nhóm rót chung khi dòng không nhập riêng
        raw_vmin = (
            line_in.vacuum_actual_min_kgcm2
            if line_in.vacuum_actual_min_kgcm2 is not None
            else (pg_obj.vacuum_actual_min_kgcm2 if pg_obj else None)
        )
        raw_vmax = (
            line_in.vacuum_actual_max_kgcm2
            if line_in.vacuum_actual_max_kgcm2 is not None
            else (pg_obj.vacuum_actual_max_kgcm2 if pg_obj else None)
        )
        vmin = abs(raw_vmin) if raw_vmin is not None else None
        vmax = abs(raw_vmax) if raw_vmax is not None else None
        if vmin is not None and vmax is not None and vmin > vmax:
            vmin, vmax = vmax, vmin
        if vmin is not None and vmax is None:
            vmax = vmin

        temp_c = (
            line_in.pour_temp_actual_c
            if line_in.pour_temp_actual_c is not None
            else (pg_obj.pour_temp_c if pg_obj else None)
        )
        wt_kg = (
            line_in.pour_weight_kg
            if line_in.pour_weight_kg is not None
            else (pg_obj.pour_weight_kg if pg_obj else None)
        )
        tm_s = (
            line_in.pour_time_s
            if line_in.pour_time_s is not None
            else (pg_obj.pour_time_s if pg_obj else None)
        )
        spd_kgs = compute_pour_speed_kgs(wt_kg, tm_s)
        start_at = line_in.pour_start_at or (pg_obj.pour_start_at if pg_obj else None)

        req_vac = (line_in.req_vacuum_text or "").strip() or None
        req_temp = (line_in.req_temp_text or "").strip() or None
        req_spd = (line_in.req_speed_text or "").strip() or None
        flags = evaluate_bm0402_spec_violations(
            effective_requirements(
                prod,
                req_vacuum_text=req_vac,
                req_temp_text=req_temp,
                req_speed_text=req_spd,
            ),
            vacuum_actual_min=vmin,
            vacuum_actual_max=vmax,
            pour_temp_actual_c=temp_c,
            pour_speed_actual_kgs=spd_kgs,
        )

        pres_lfc = (
            preserved_lfc_by_old_line_id.pop(line_in.id, None)
            if (preserved_lfc_by_old_line_id and line_in.id)
            else None
        )
        vac_source = (
            line_in.vacuum_source
            if line_in.vacuum_source is not None
            else (
                pg_obj.vacuum_source
                if (
                    pg_obj is not None
                    and line_in.vacuum_actual_min_kgcm2 is None
                    and line_in.vacuum_actual_max_kgcm2 is None
                )
                else (pres_lfc["vacuum_source"] if pres_lfc else None)
            )
        )
        new_line = ReportLine(
            daily_report_id=report.id,
            line_no=idx,
            product_id=prod.id,
            pour_group_id=pg_obj.id if pg_obj else None,
            heat_code=line_in.heat_code.strip() if line_in.heat_code else None,
            cast_qty_text=line_in.cast_qty_text.strip(),
            cast_total_pcs=total_pcs,
            vacuum_actual_min_kgcm2=vmin,
            vacuum_actual_max_kgcm2=vmax,
            vacuum_source=vac_source,
            pour_temp_actual_c=temp_c,
            pour_weight_kg=wt_kg,
            pour_time_s=tm_s,
            pour_speed_actual_kgs=spd_kgs,
            pour_start_at=start_at,
            anomaly_note=line_in.anomaly_note.strip() if line_in.anomaly_note else None,
            req_vacuum_text=req_vac,
            req_temp_text=req_temp,
            req_speed_text=req_spd,
            has_spec_violation=any(flags.values()),
            violation_flags_json=flags,
            vacuum_batch_id=(
                line_in.vacuum_batch_id
                if line_in.vacuum_batch_id is not None
                else (pres_lfc["vacuum_batch_id"] if pres_lfc else None)
            ),
            vacuum_window_start_at=(
                line_in.vacuum_window_start_at
                or (pres_lfc["vacuum_window_start_at"] if pres_lfc else None)
            ),
            vacuum_window_end_at=(
                line_in.vacuum_window_end_at
                or (pres_lfc["vacuum_window_end_at"] if pres_lfc else None)
            ),
            flask_no=(
                line_in.flask_no
                if line_in.flask_no is not None
                else (pres_lfc["flask_no"] if pres_lfc else None)
            ),
            pump_code=(
                line_in.pump_code
                if line_in.pump_code is not None
                else (pres_lfc["pump_code"] if pres_lfc else None)
            ),
            lfc_flask_id=(
                line_in.lfc_flask_id
                if line_in.lfc_flask_id is not None
                else (pres_lfc["lfc_flask_id"] if pres_lfc else None)
            ),
            lfc_line_key=(
                line_in.lfc_line_key
                or (pres_lfc["lfc_line_key"] if pres_lfc else None)
            ),
            created_by=actor_email,
        )
        db.add(new_line)
        db.flush()

        if pres_lfc and pres_lfc.get("clusters"):
            for cl in pres_lfc["clusters"]:
                cl.report_line_id = new_line.id

        if (
            preserved_atts_by_old_line_id
            and line_in.id
            and line_in.id in preserved_atts_by_old_line_id
        ):
            for old_att in preserved_atts_by_old_line_id.pop(line_in.id):
                db.add(
                    Attachment(
                        report_line_id=new_line.id,
                        product_id=old_att.product_id,
                        original_filename=old_att.original_filename,
                        stored_filename=old_att.stored_filename,
                        mime_type=old_att.mime_type,
                        size_bytes=old_att.size_bytes,
                        drive_backend=old_att.drive_backend,
                        drive_file_ref=old_att.drive_file_ref,
                        drive_web_link=old_att.drive_web_link,
                        created_by=old_att.created_by,
                    )
                )


@router.get("/bm0402", response_model=list[BM0402ReportOut])
def list_bm0402_reports(
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    workshop_unit_id: int | None = None,
    report_date: date | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = Query(default=100, le=500),
) -> list[BM0402ReportOut]:
    effective_ws_id = resolve_report_view_workshop_scope(
        db, viewer=viewer, requested_workshop_unit_id=workshop_unit_id
    )
    stmt = (
        select(DailyReport)
        .options(*_bm0402_query_options())
        .where(DailyReport.form_code == "BM.KTCN.04.02")
        .order_by(DailyReport.report_date.desc(), DailyReport.id.desc())
        .limit(limit)
    )
    if effective_ws_id is not None:
        stmt = stmt.where(DailyReport.workshop_unit_id == effective_ws_id)
    if report_date is not None:
        stmt = stmt.where(DailyReport.report_date == report_date)
    if date_from is not None:
        stmt = stmt.where(DailyReport.report_date >= date_from)
    if date_to is not None:
        stmt = stmt.where(DailyReport.report_date <= date_to)
    reps = list(db.scalars(stmt).all())
    return [_serialize_bm0402(db, r, viewer) for r in reps]


@router.get("/bm0402/by-context", response_model=BM0402ReportOut | None)
def get_bm0402_by_context(
    workshop_unit_id: int,
    report_date: date,
    shift_code: str,
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> BM0402ReportOut | None:
    resolve_report_view_workshop_scope(
        db, viewer=viewer, requested_workshop_unit_id=workshop_unit_id
    )
    rep = db.scalar(
        select(DailyReport)
        .options(*_bm0402_query_options())
        .where(
            DailyReport.workshop_unit_id == workshop_unit_id,
            DailyReport.report_date == report_date,
            DailyReport.shift_code == shift_code,
            DailyReport.form_code == "BM.KTCN.04.02",
        )
    )
    if rep is None:
        return None
    return _serialize_bm0402(db, rep, viewer)


@router.get("/bm0402/{report_id}", response_model=BM0402ReportOut)
def get_bm0402_report(
    report_id: int,
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> BM0402ReportOut:
    rep = _load_bm0402_full(db, report_id)
    enforce_report_view_permission(db, viewer=viewer, report=rep)
    return _serialize_bm0402(db, rep, viewer)


@router.post(
    "/bm0402", response_model=BM0402ReportOut, status_code=status.HTTP_201_CREATED
)
def create_bm0402_report(
    payload: BM0402ReportCreate,
    actor: Annotated[User, Depends(require_permission("reports.create_edit_own_24h"))],
    db: Annotated[Session, Depends(get_db)],
) -> BM0402ReportOut:
    enforce_report_workshop_write_scope(
        db, user=actor, workshop_unit_id=payload.workshop_unit_id
    )

    ws = db.get(WorkshopUnit, payload.workshop_unit_id)
    if ws is None or not ws.has_daily_report or ws.default_form_code != "BM.KTCN.04.02":
        raise HTTPException(
            status_code=400,
            detail="Phân xưởng này không sử dụng biểu mẫu Đúc BM.KTCN.04.02.",
        )

    existing = db.scalar(
        select(DailyReport).where(
            DailyReport.workshop_unit_id == payload.workshop_unit_id,
            DailyReport.report_date == payload.report_date,
            DailyReport.shift_code == payload.shift_code,
        )
    )
    if existing is not None:
        raise GuidedHTTPException(
            status_code=409,
            detail=f"Báo cáo ca '{payload.shift_code}' ngày {payload.report_date} đã tồn tại (ID={existing.id}).",
            code=REPORT_SHIFT_EXISTS,
        )

    report = DailyReport(
        workshop_unit_id=ws.id,
        form_code="BM.KTCN.04.02",
        report_date=payload.report_date,
        shift_code=payload.shift_code.strip(),
        shift_label=payload.shift_label.strip(),
        reporter_name=require_text(payload.reporter_name, "Vui lòng nhập tên người lập báo cáo."),
        status="SUBMITTED",
        submitted_at=datetime.now(UTC),
        album_share_token=secrets.token_urlsafe(18),
        notes=payload.notes,
        created_by=actor.email,
    )
    db.add(report)
    db.flush()

    _populate_bm0402_lines(
        db,
        report=report,
        pour_groups_in=payload.pour_groups,
        lines_in=payload.lines,
        actor_email=actor.email,
    )
    record_audit_log(
        db,
        entity_type="DAILY_REPORT_0402",
        entity_id=report.id,
        action="CREATE",
        actor=actor,
        after_json={"line_count": len(payload.lines)},
    )
    db.commit()
    return _serialize_bm0402(db, _load_bm0402_full(db, report.id), actor)


@router.put("/bm0402/{report_id}", response_model=BM0402ReportOut)
def update_bm0402_report(
    report_id: int,
    payload: BM0402ReportUpdate,
    actor: Annotated[User, Depends(require_permission("reports.create_edit_own_24h"))],
    db: Annotated[Session, Depends(get_db)],
) -> BM0402ReportOut:
    # Khóa TRƯỚC khi đọc: các lần lưu / tải ảnh của cùng 1 báo cáo chạy lần lượt (xem lock_daily_report)
    lock_daily_report(db, report_id)
    report = _load_bm0402_full(db, report_id)
    is_override = enforce_report_edit_permission(db, user=actor, report=report)

    # Mã dòng đúc đã bị thay bởi lần lưu khác -> từ chối rõ ràng, không âm thầm làm mất ảnh / số liệu LFC
    live_line_ids = {ln.id for ln in report.lines}
    if any(l_in.id is not None and l_in.id not in live_line_ids for l_in in payload.lines):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Báo cáo vừa được cập nhật bởi một thao tác khác (nút khác hoặc máy khác). "
                "Vui lòng tải lại báo cáo rồi sửa tiếp — nội dung và ảnh đã lưu vẫn được giữ nguyên."
            ),
        )

    preserved: dict[int, list[Attachment]] = {}
    preserved_lfc: dict[int, dict[str, Any]] = {}
    for old_line in report.lines:
        if old_line.line_attachments:
            preserved[old_line.id] = list(old_line.line_attachments)
        if (
            old_line.vacuum_batch_id is not None
            or old_line.lfc_flask_id is not None
            or old_line.lfc_clusters
        ):
            preserved_lfc[old_line.id] = {
                "vacuum_batch_id": old_line.vacuum_batch_id,
                "vacuum_source": old_line.vacuum_source,
                "vacuum_window_start_at": old_line.vacuum_window_start_at,
                "vacuum_window_end_at": old_line.vacuum_window_end_at,
                "flask_no": old_line.flask_no,
                "pump_code": old_line.pump_code,
                "lfc_flask_id": old_line.lfc_flask_id,
                "lfc_line_key": old_line.lfc_line_key,
                "clusters": list(old_line.lfc_clusters),
            }
            for cl in old_line.lfc_clusters:
                cl.report_line_id = None

    report.reporter_name = require_text(payload.reporter_name, "Vui lòng nhập tên người lập báo cáo.")
    report.notes = payload.notes

    for old_line in list(report.lines):
        db.delete(old_line)
    for old_pg in list(report.pour_groups):
        db.delete(old_pg)
    db.flush()

    _populate_bm0402_lines(
        db,
        report=report,
        pour_groups_in=payload.pour_groups,
        lines_in=payload.lines,
        actor_email=actor.email,
        preserved_atts_by_old_line_id=preserved,
        preserved_lfc_by_old_line_id=preserved_lfc,
    )
    db.expire(report, ["lines", "pour_groups"])
    record_audit_log(
        db,
        entity_type="DAILY_REPORT_0402",
        entity_id=report.id,
        action="OVERRIDE_AFTER_24H" if is_override else "UPDATE_WITHIN_24H",
        actor=actor,
        after_json={"line_count": len(payload.lines)},
    )
    db.commit()
    return _serialize_bm0402(db, _load_bm0402_full(db, report.id), actor)


@router.patch("/daily/{report_id}/shift", response_model=ReportShiftOut)
def change_daily_report_shift(
    report_id: int,
    payload: ReportShiftChange,
    actor: Annotated[User, Depends(require_permission("reports.create_edit_own_24h"))],
    db: Annotated[Session, Depends(get_db)],
) -> ReportShiftOut:
    """Sửa Ngày + Ca của phiếu đã lưu (dùng chung BM.KTCN.04.02 và BM.KTCN.04.03)."""
    report = db.scalar(
        select(DailyReport)
        .options(selectinload(DailyReport.workshop_unit).selectinload(WorkshopUnit.factory))
        .where(DailyReport.id == report_id)
    )
    if report is None:
        if not has_permission(db, actor, "reports.view_all") and not has_permission(
            db, actor, "reports.unlock_override_24h"
        ):
            raise HTTPException(
                status_code=403,
                detail="Bạn không có quyền truy cập hoặc sửa phiếu báo cáo không thuộc phân xưởng mình.",
            )
        raise HTTPException(status_code=404, detail="Không tìm thấy phiếu báo cáo.")
    enforce_report_edit_permission(db, user=actor, report=report)

    shift = db.scalar(select(Shift).where(Shift.code == payload.shift_code.strip()))
    if shift is None:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy ca '{payload.shift_code}'.")

    clash = db.scalar(
        select(DailyReport).where(
            DailyReport.workshop_unit_id == report.workshop_unit_id,
            DailyReport.report_date == payload.report_date,
            DailyReport.shift_code == shift.code,
            DailyReport.id != report.id,
        )
    )
    if clash is not None:
        raise HTTPException(
            status_code=409,
            detail=f"{shift.name} ngày {payload.report_date:%d/%m/%Y} đã có phiếu báo cáo (ID={clash.id}).",
        )

    before = {
        "report_date": report.report_date.isoformat(),
        "shift_code": report.shift_code,
        "shift_label": report.shift_label,
    }
    info = build_shift_info_for_date(report.workshop_unit, shift, payload.report_date)
    report.report_date = payload.report_date
    report.shift_code = shift.code
    report.shift_label = info.display_label
    record_audit_log(
        db,
        entity_type=(
            "DAILY_REPORT_0402" if report.form_code == "BM.KTCN.04.02" else "DAILY_REPORT_0403"
        ),
        entity_id=report.id,
        action="CHANGE_SHIFT",
        actor=actor,
        before_json=before,
        after_json={
            "report_date": payload.report_date.isoformat(),
            "shift_code": shift.code,
            "shift_label": info.display_label,
        },
    )
    db.commit()
    return ReportShiftOut(
        id=report.id,
        form_code=report.form_code,
        report_date=report.report_date,
        shift_code=report.shift_code,
        shift_label=report.shift_label,
    )


@router.post("/bm0402/{report_id}/unlock", response_model=BM0402ReportOut)
def unlock_bm0402_report(
    report_id: int,
    payload: UnlockReportRequest,
    actor: Annotated[User, Depends(require_permission("reports.unlock_override_24h"))],
    db: Annotated[Session, Depends(get_db)],
) -> BM0402ReportOut:
    report = _load_bm0402_full(db, report_id)
    reason = require_text(
        payload.reason,
        "Vui lòng nhập lý do mở khóa (tối thiểu 5 ký tự).",
        MIN_REASON_LENGTH,
    )
    hours = max(1, min(payload.hours, 72))
    report.unlocked_until = datetime.now(UTC) + timedelta(hours=hours)
    record_audit_log(
        db,
        entity_type="DAILY_REPORT_0402",
        entity_id=report.id,
        action="UNLOCK_24H",
        actor=actor,
        after_json={"unlocked_until": report.unlocked_until.isoformat(), "reason": reason},
    )
    db.commit()
    return _serialize_bm0402(db, _load_bm0402_full(db, report.id), actor)


@router.post(
    "/bm0402/lines/{line_id}/photos",
    response_model=list[AttachmentOut],
    status_code=status.HTTP_201_CREATED,
)
async def upload_photos_to_bm0402_line(
    line_id: int,
    files: Annotated[list[UploadFile], File(...)],
    actor: Annotated[User, Depends(require_permission("reports.create_edit_own_24h"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> list[Attachment]:
    # Đọc file trước khi chạm DB: sau đoạn này không còn 'await' nên giữ khóa không làm kẹt vòng lặp
    images = await read_images(files, "duc1_photo.jpg")
    line = db.scalar(
        select(ReportLine)
        .options(
            selectinload(ReportLine.daily_report).selectinload(DailyReport.workshop_unit),
            selectinload(ReportLine.product).selectinload(Product.customer),
        )
        .where(ReportLine.id == line_id)
    )
    if line is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy dòng đúc.")
    report = line.daily_report
    enforce_report_edit_permission(db, user=actor, report=report)

    lock_daily_report(db, report.id)
    if db.scalar(select(ReportLine.id).where(ReportLine.id == line_id)) is None:
        raise HTTPException(
            status_code=404,
            detail="Không tìm thấy dòng đúc: báo cáo vừa được cập nhật. Vui lòng tải lại báo cáo.",
        )

    prod = line.product
    needs_tree = not prod.drive_folder_ref or (
        drive_adapter.backend_name == "google_drive"
        and not extract_google_drive_id(prod.drive_folder_ref)
    )
    if needs_tree:
        cust_folder = (
            prod.customer.drive_folder_name
            if prod.customer and prod.customer.drive_folder_name
            else (prod.customer.name if prod.customer else "Khach_hang_chung")
        )
        tree = drive_adapter.ensure_product_folder_tree(
            customer_folder_name=cust_folder,
            product_folder_name=f"{prod.code} - {prod.name}",
            existing_folder_ref=prod.drive_folder_ref,
        )
        prod.drive_folder_ref = tree.folder_ref
        prod.drive_subfolders_json = tree.subfolders
        db.flush()

    ws_code = report.workshop_unit.code if report.workshop_unit else "PX_DUC_1"
    batch_folder = format_report_batch_folder(
        report.report_date, ws_code, report.shift_code
    )
    existing_stored_names = list(
        db.scalars(
            select(Attachment.stored_filename)
            .join(ReportLine, Attachment.report_line_id == ReportLine.id)
            .where(
                ReportLine.daily_report_id == report.id,
                Attachment.product_id == prod.id,
            )
        ).all()
    )
    slug = short_defect_slug(line.anomaly_note, fallback="Hien-tuong-duc")
    name_prefix = (
        f"{report.report_date.strftime('%Y%m%d')}_"
        f"{sanitize_folder_segment(prod.code).replace(' ', '')}_"
        f"{slug}_"
    )
    seq_no = next_photo_sequence_for_prefix(existing_stored_names, name_prefix)

    saved: list[Attachment] = []
    for image in images:
        raw, mime, orig = image.content, image.mime_type, image.filename
        clean_filename = build_defect_photo_filename(
            report_date=report.report_date,
            product_code=prod.code,
            defect_label=line.anomaly_note,
            seq_no=seq_no,
            original_filename=orig,
            mime_type=mime,
            fallback_slug="Hien-tuong-duc",
        )
        seq_no += 1
        stored = drive_adapter.save_defect_photo(
            product_folder_ref=prod.drive_folder_ref,
            batch_folder_name=batch_folder,
            original_filename=orig,
            content=raw,
            mime_type=mime,
            preferred_filename=clean_filename,
        )
        att = Attachment(
            report_line_id=line.id,
            product_id=prod.id,
            original_filename=orig,
            stored_filename=stored.stored_filename,
            mime_type=mime,
            size_bytes=stored.size_bytes,
            drive_backend=stored.backend,
            drive_file_ref=stored.drive_file_ref,
            drive_web_link=stored.drive_web_link,
            created_by=actor.email,
        )
        db.add(att)
        db.flush()
        saved.append(att)

    db.commit()
    for a in saved:
        db.refresh(a)
    return saved


@router.get("/bm0402/{report_id}/export-image.png")
def export_bm0402_report_png(
    report_id: int,
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    report = _load_bm0402_full(db, report_id)
    enforce_report_view_permission(db, viewer=viewer, report=report)
    png_bytes = render_bm0402_report_png(report)
    filename = f"BM_KTCN_04_02_PX_DUC_1_{report.report_date.isoformat()}.png"
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


# --- Bộ nạp Excel Báo cáo tháng cũ (nhiều sheet ngày) + Màn hình ghép Alias ---
@router.get("/excel-import/sample.xlsx")
def download_sample_monthly_excel(
    form_code: str = Query(default="BM.KTCN.04.03"),
    _: Annotated[User, Depends(require_permission("catalog.view"))] = None,  # type: ignore[assignment]
) -> Response:
    xlsx_bytes = build_sample_monthly_excel_bytes(form_code=form_code)
    fname = f"Mau_Bao_Cao_Thang_VICO_{form_code.replace('.', '_')}.xlsx"
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.post("/excel-import/preview")
async def preview_excel_import_endpoint(
    workshop_unit_id: Annotated[int, Form(...)],
    file: Annotated[UploadFile, File(...)],
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    ws = db.get(WorkshopUnit, workshop_unit_id)
    if ws is None or not ws.has_daily_report:
        raise HTTPException(status_code=400, detail="Phân xưởng không hợp lệ.")
    raw = await file.read()
    try:
        return preview_monthly_excel_import(db, workshop=ws, file_bytes=raw)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/excel-import/commit")
def commit_excel_import_endpoint(
    payload: ExcelImportCommitRequest,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    ws = db.get(WorkshopUnit, payload.workshop_unit_id)
    if ws is None or not ws.has_daily_report:
        raise HTTPException(status_code=400, detail="Phân xưởng không hợp lệ.")
    res = commit_monthly_excel_import(
        db,
        workshop=ws,
        preview_rows=payload.preview_rows,
        alias_bindings=[(b.legacy_product_name, b.product_id) for b in payload.alias_bindings],
        defect_bindings=[
            (b.legacy_defect_name, b.defect_type_id) for b in payload.defect_bindings
        ],
        actor_email=actor.email,
    )
    record_audit_log(
        db,
        entity_type="EXCEL_HISTORICAL_IMPORT",
        entity_id=f"ws:{ws.id}",
        action="COMMIT_EXCEL",
        actor=actor,
        after_json=res,
    )
    db.commit()
    return res
