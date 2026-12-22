from datetime import UTC, date, datetime, timedelta
import secrets
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import (
    Attachment,
    DailyReport,
    Product,
    ReportDefectRow,
    ReportLine,
    User,
    WorkshopUnit,
)
from app.schemas import (
    AlbumLinkOut,
    AttachmentOut,
    BM0403PreviousTemplateOut,
    BM0403ReportCreate,
    BM0403ReportOut,
    BM0403ReportUpdate,
    BM0403SummaryStats,
    PreviousTemplateDefectOut,
    PreviousTemplateProductOut,
    ReportLineIn,
    UnlockReportRequest,
)
from app.security import get_current_user, get_optional_user, has_permission, require_permission
from app.services.required_text import MIN_REASON_LENGTH, require_text
from app.services.image_upload import read_images
from app.services.audit import record_audit_log
from app.services.db_locks import lock_daily_report
from app.services.bm0403_image_exporter import render_bm0403_report_png
from app.errors import (
    DEFECT_QTY_EXCEEDS,
    REPORT_SHIFT_EXISTS,
    DefectQtyExceedsError,
    GuidedHTTPException,
)
from app.services.album_link import (
    album_photo_key,
    album_photo_url,
    is_album_link_active,
    is_valid_photo_key,
    renew_album_link,
    revoke_album_link,
)
from app.services.bm0403_service import (
    DefectRowInput,
    calc_pct,
    compute_bm0403_line_rows,
    compute_report_summary_stats,
    enforce_report_edit_permission,
    enforce_report_view_permission,
    enforce_report_workshop_write_scope,
    find_previous_bm0403_report,
    is_report_within_edit_window,
    lookup_previous_defect_trend,
    resolve_report_view_workshop_scope,
)
from app.services.drive_adapter import (
    adapter_for_stored_file,
    DriveAdapter,
    build_defect_photo_filename,
    extract_google_drive_id,
    format_report_batch_folder,
    get_drive_adapter,
    next_photo_sequence_for_prefix,
    sanitize_folder_segment,
    short_defect_slug,
)

router = APIRouter(prefix="/api/reports", tags=["reports-bm0403"])


def _report_query_options():
    return [
        selectinload(DailyReport.workshop_unit),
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
        selectinload(DailyReport.lines)
        .selectinload(ReportLine.defect_rows)
        .selectinload(ReportDefectRow.rework_defect_type),
        selectinload(DailyReport.lines)
        .selectinload(ReportLine.defect_rows)
        .selectinload(ReportDefectRow.scrap_defect_type),
        selectinload(DailyReport.lines)
        .selectinload(ReportLine.defect_rows)
        .selectinload(ReportDefectRow.defect_location),
        selectinload(DailyReport.lines)
        .selectinload(ReportLine.defect_rows)
        .selectinload(ReportDefectRow.attachments),
        selectinload(DailyReport.lines).selectinload(ReportLine.line_attachments),
    ]


def _load_report_full(db: Session, report_id: int) -> DailyReport:
    report = db.scalar(
        select(DailyReport).options(*_report_query_options()).where(DailyReport.id == report_id)
    )
    if report is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy báo cáo ngày.")
    return report


def _serialize_report(db: Session, report: DailyReport, viewer: User | None) -> BM0403ReportOut:
    stats = BM0403SummaryStats(**compute_report_summary_stats(report))
    editable = False
    if viewer is not None:
        try:
            enforce_report_edit_permission(db, user=viewer, report=report)
            editable = True
        except HTTPException:
            editable = False

    out = BM0403ReportOut.model_validate(report)
    out.album_photo_key = album_photo_key(report)
    out.is_editable_now = editable
    out.summary_stats = stats
    return out


def _snapshot_report_for_audit(report: DailyReport) -> dict[str, Any]:
    return {
        "reporter_name": report.reporter_name,
        "line_count": len(report.lines),
        "lines": [
            {
                "line_no": l.line_no,
                "product_id": l.product_id,
                "evaluated_qty": l.evaluated_qty,
                "is_100_pass": l.is_100_pass,
                "rows": [
                    {
                        "pass_qty": r.pass_qty,
                        "rework_qty": r.rework_qty,
                        "rework_defect_type_id": r.rework_defect_type_id,
                        "scrap_qty": r.scrap_qty,
                        "scrap_defect_type_id": r.scrap_defect_type_id,
                    }
                    for r in l.defect_rows
                ],
            }
            for l in report.lines
        ],
    }


def _populate_report_lines(
    db: Session,
    *,
    report: DailyReport,
    lines_in: list[ReportLineIn],
    actor_email: str,
    preserved_attachments_by_old_row_id: dict[int, list[Attachment]] | None = None,
) -> None:
    if not lines_in:
        raise HTTPException(
            status_code=400, detail="Báo cáo phải có ít nhất 1 dòng Sản phẩm."
        )

    for idx, line_in in enumerate(lines_in, start=1):
        prod = db.get(Product, line_in.product_id)
        if prod is None:
            raise HTTPException(
                status_code=404,
                detail=f"Dòng #{idx}: Không tìm thấy Sản phẩm ID={line_in.product_id}.",
            )

        try:
            normalized_100_pass, computed_rows = compute_bm0403_line_rows(
                evaluated_qty=line_in.evaluated_qty,
                is_100_pass=line_in.is_100_pass,
                rows=[
                    DefectRowInput(
                        rework_defect_type_id=r.rework_defect_type_id,
                        scrap_defect_type_id=r.scrap_defect_type_id,
                        rework_qty=r.rework_qty,
                        scrap_qty=r.scrap_qty,
                        pass_qty=r.pass_qty,
                        is_pass_manual_override=r.is_pass_manual_override,
                        handling_mode=r.handling_mode,
                        defect_location_id=r.defect_location_id,
                        defect_location_note=r.defect_location_note,
                        trend_vs_previous=r.trend_vs_previous,
                        note=r.note,
                    )
                    for r in line_in.defect_rows
                ],
            )
        except ValueError as exc:
            message = f"SP '{prod.name}' (Dòng #{idx}): {exc}"
            if isinstance(exc, DefectQtyExceedsError):
                raise GuidedHTTPException(400, message, DEFECT_QTY_EXCEEDS) from exc
            raise HTTPException(status_code=400, detail=message) from exc

        rep_line = ReportLine(
            daily_report_id=report.id,
            line_no=idx,
            product_id=prod.id,
            heat_code=line_in.heat_code.strip() if line_in.heat_code else None,
            evaluated_qty=line_in.evaluated_qty,
            is_100_pass=normalized_100_pass,
            note=line_in.note,
            created_by=actor_email,
        )
        db.add(rep_line)
        db.flush()

        raw_effective_inputs = [
            r for r in line_in.defect_rows if (r.rework_qty > 0 or r.scrap_qty > 0)
        ]

        for c_idx, comp in enumerate(computed_rows):
            primary_def_id = comp.rework_defect_type_id or comp.scrap_defect_type_id
            prev_pct: float | None = None
            auto_trend = comp.trend_vs_previous
            if primary_def_id is not None:
                curr_pct = calc_pct(
                    comp.rework_qty if comp.rework_defect_type_id == primary_def_id else comp.scrap_qty,
                    line_in.evaluated_qty,
                )
                prev_pct, _, suggested_trend = lookup_previous_defect_trend(
                    db,
                    workshop_unit_id=report.workshop_unit_id,
                    product_id=prod.id,
                    defect_type_id=primary_def_id,
                    before_date=report.report_date,
                    current_rate_pct=float(curr_pct),
                )
                if not auto_trend:
                    auto_trend = suggested_trend

            new_row = ReportDefectRow(
                report_line_id=rep_line.id,
                row_order=comp.row_order,
                rework_defect_type_id=comp.rework_defect_type_id,
                scrap_defect_type_id=comp.scrap_defect_type_id,
                pass_qty=comp.pass_qty,
                rework_qty=comp.rework_qty,
                scrap_qty=comp.scrap_qty,
                is_pass_manual_override=comp.is_pass_manual_override,
                handling_mode=comp.handling_mode,
                defect_location_id=comp.defect_location_id,
                defect_location_note=comp.defect_location_note,
                previous_rate_pct=prev_pct,
                trend_vs_previous=auto_trend,
                note=comp.note,
                created_by=actor_email,
            )
            db.add(new_row)
            db.flush()

            # Bảo toàn chùm ảnh đã gắn nếu người dùng sửa lại số lượng trong vòng 24h
            if (
                preserved_attachments_by_old_row_id
                and not normalized_100_pass
                and c_idx < len(raw_effective_inputs)
            ):
                old_id = raw_effective_inputs[c_idx].id
                if old_id and old_id in preserved_attachments_by_old_row_id:
                    for old_att in preserved_attachments_by_old_row_id.pop(old_id):
                        db.add(
                            Attachment(
                                report_defect_row_id=new_row.id,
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


# --- 1. Tra cứu & Gợi ý xu hướng so với lần trước ---
@router.get("/bm0403/previous-trend")
def get_previous_defect_trend(
    workshop_unit_id: int,
    product_id: int,
    defect_type_id: int,
    before_date: date,
    current_rate_pct: float = 0.0,
    viewer: Annotated[User, Depends(get_current_user)] = None,  # type: ignore[assignment]
    db: Annotated[Session, Depends(get_db)] = None,  # type: ignore[assignment]
) -> dict[str, Any]:
    resolve_report_view_workshop_scope(
        db, viewer=viewer, requested_workshop_unit_id=workshop_unit_id
    )
    prev_pct, prev_date, suggested = lookup_previous_defect_trend(
        db,
        workshop_unit_id=workshop_unit_id,
        product_id=product_id,
        defect_type_id=defect_type_id,
        before_date=before_date,
        current_rate_pct=current_rate_pct,
    )
    return {
        "previous_rate_pct": prev_pct,
        "previous_report_date": prev_date,
        "suggested_trend": suggested,
    }


@router.get("/bm0403", response_model=list[BM0403ReportOut])
def list_bm0403_reports(
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    workshop_unit_id: int | None = None,
    report_date: date | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = Query(default=100, le=500),
) -> list[BM0403ReportOut]:
    effective_ws_id = resolve_report_view_workshop_scope(
        db, viewer=viewer, requested_workshop_unit_id=workshop_unit_id
    )
    stmt = (
        select(DailyReport)
        .options(*_report_query_options())
        .where(DailyReport.form_code == "BM.KTCN.04.03")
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
    reports = list(db.scalars(stmt).all())
    return [_serialize_report(db, r, viewer) for r in reports]


@router.get("/bm0403/by-context", response_model=BM0403ReportOut | None)
def get_bm0403_by_context(
    workshop_unit_id: int,
    report_date: date,
    shift_code: str,
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> BM0403ReportOut | None:
    resolve_report_view_workshop_scope(
        db, viewer=viewer, requested_workshop_unit_id=workshop_unit_id
    )
    rep = db.scalar(
        select(DailyReport)
        .options(*_report_query_options())
        .where(
            DailyReport.workshop_unit_id == workshop_unit_id,
            DailyReport.report_date == report_date,
            DailyReport.shift_code == shift_code,
        )
    )
    if rep is None:
        return None
    return _serialize_report(db, rep, viewer)


@router.get("/bm0403/previous-template", response_model=BM0403PreviousTemplateOut | None)
def get_bm0403_previous_template(
    workshop_unit_id: int,
    report_date: date,
    shift_code: str,
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> BM0403PreviousTemplateOut | None:
    """Danh sách SP + loại lỗi của phiếu trước cho nút 'Lấy từ phiếu trước' (chỉ đọc)."""
    resolve_report_view_workshop_scope(
        db, viewer=viewer, requested_workshop_unit_id=workshop_unit_id
    )
    source = find_previous_bm0403_report(
        db,
        workshop_unit_id=workshop_unit_id,
        before_date=report_date,
        shift_code=shift_code,
    )
    if source is None:
        return None

    # Một mã SP có thể nằm ở nhiều dòng: gộp thành 1 mục, cộng SL và gom loại lỗi không trùng
    products: dict[int, PreviousTemplateProductOut] = {}
    seen_defects: set[tuple[int, int, str]] = set()
    for line in _load_report_full(db, source.id).lines:
        item = products.get(line.product_id)
        if item is None:
            item = products[line.product_id] = PreviousTemplateProductOut(
                product_id=line.product_id,
                code=line.product.code,
                name=line.product.name,
                evaluated_qty=0,
            )
        item.evaluated_qty += line.evaluated_qty
        for row in line.defect_rows:
            for defect, qty, disposition in (
                (row.rework_defect_type, row.rework_qty, "REWORK"),
                (row.scrap_defect_type, row.scrap_qty, "SCRAP"),
            ):
                if defect is None or qty <= 0:
                    continue
                key = (line.product_id, defect.id, disposition)
                if key in seen_defects:
                    continue
                seen_defects.add(key)
                item.defects.append(
                    PreviousTemplateDefectOut(
                        defect_type_id=defect.id, name=defect.name, disposition=disposition
                    )
                )

    return BM0403PreviousTemplateOut(
        source_report_date=source.report_date,
        source_shift_code=source.shift_code,
        source_shift_label=source.shift_label,
        is_same_shift=source.shift_code == shift_code,
        products=list(products.values()),
    )


@router.get("/bm0403/{report_id}", response_model=BM0403ReportOut)
def get_bm0403_report(
    report_id: int,
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> BM0403ReportOut:
    rep = _load_report_full(db, report_id)
    enforce_report_view_permission(db, viewer=viewer, report=rep)
    return _serialize_report(db, rep, viewer)


# --- 2. Tạo & Sửa Báo cáo BM.KTCN.04.03 (Khóa sửa sau 24h + Audit Log) ---
@router.post("/bm0403", response_model=BM0403ReportOut, status_code=status.HTTP_201_CREATED)
def create_bm0403_report(
    payload: BM0403ReportCreate,
    actor: Annotated[User, Depends(require_permission("reports.create_edit_own_24h"))],
    db: Annotated[Session, Depends(get_db)],
) -> BM0403ReportOut:
    enforce_report_workshop_write_scope(
        db, user=actor, workshop_unit_id=payload.workshop_unit_id
    )

    ws = db.get(WorkshopUnit, payload.workshop_unit_id)
    if ws is None or not ws.has_daily_report or ws.default_form_code != "BM.KTCN.04.03":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Phân xưởng này không sử dụng biểu mẫu BM.KTCN.04.03.",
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
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Báo cáo ca '{payload.shift_code}' ngày {payload.report_date} của {ws.name} đã tồn tại (ID={existing.id}). Hãy mở báo cáo đó để cập nhật.",
            code=REPORT_SHIFT_EXISTS,
        )

    report = DailyReport(
        workshop_unit_id=ws.id,
        form_code="BM.KTCN.04.03",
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

    _populate_report_lines(
        db,
        report=report,
        lines_in=payload.lines,
        actor_email=actor.email,
    )

    loaded = _load_report_full(db, report.id)
    record_audit_log(
        db,
        entity_type="DAILY_REPORT_0403",
        entity_id=report.id,
        action="CREATE",
        actor=actor,
        after_json=_snapshot_report_for_audit(loaded),
    )
    db.commit()
    return _serialize_report(db, _load_report_full(db, report.id), actor)


@router.put("/bm0403/{report_id}", response_model=BM0403ReportOut)
def update_bm0403_report(
    report_id: int,
    payload: BM0403ReportUpdate,
    actor: Annotated[User, Depends(require_permission("reports.create_edit_own_24h"))],
    db: Annotated[Session, Depends(get_db)],
) -> BM0403ReportOut:
    # Khóa TRƯỚC khi đọc: lần lưu đến sau phải chờ lần trước xong và thấy đúng các dòng mới nhất
    lock_daily_report(db, report_id)
    report = _load_report_full(db, report_id)
    is_override = enforce_report_edit_permission(db, user=actor, report=report)

    # Nội dung gửi lên mang mã dòng lỗi đã bị thay bởi lần lưu khác (nút khác / máy khác):
    # từ chối rõ ràng, tuyệt đối không âm thầm dựng lại và làm mất ảnh đã gắn.
    live_row_ids = {row.id for ln in report.lines for row in ln.defect_rows}
    if any(
        r.id is not None and r.id not in live_row_ids
        for ln_in in payload.lines
        for r in ln_in.defect_rows
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Báo cáo vừa được cập nhật bởi một thao tác khác (nút khác hoặc máy khác). "
                "Vui lòng tải lại báo cáo rồi sửa tiếp — nội dung và ảnh đã lưu vẫn được giữ nguyên."
            ),
        )

    before_snap = _snapshot_report_for_audit(report)

    # Trích xuất danh sách ảnh đang gắn trên từng dòng lỗi con cũ để bảo toàn khi sửa số
    preserved_atts: dict[int, list[Attachment]] = {}
    for old_line in report.lines:
        for old_row in old_line.defect_rows:
            if old_row.attachments:
                preserved_atts[old_row.id] = list(old_row.attachments)

    report.reporter_name = require_text(payload.reporter_name, "Vui lòng nhập tên người lập báo cáo.")
    report.notes = payload.notes

    for old_line in list(report.lines):
        db.delete(old_line)
    db.flush()

    _populate_report_lines(
        db,
        report=report,
        lines_in=payload.lines,
        actor_email=actor.email,
        preserved_attachments_by_old_row_id=preserved_atts,
    )

    db.expire(report, ["lines"])
    updated_full = _load_report_full(db, report.id)
    record_audit_log(
        db,
        entity_type="DAILY_REPORT_0403",
        entity_id=report.id,
        action="OVERRIDE_AFTER_24H" if is_override else "UPDATE_WITHIN_24H",
        actor=actor,
        before_json=before_snap,
        after_json=_snapshot_report_for_audit(updated_full),
    )
    db.commit()
    return _serialize_report(db, _load_report_full(db, report.id), actor)


@router.post("/bm0403/{report_id}/unlock", response_model=BM0403ReportOut)
def unlock_bm0403_report_for_workshop(
    report_id: int,
    payload: UnlockReportRequest,
    actor: Annotated[User, Depends(require_permission("reports.unlock_override_24h"))],
    db: Annotated[Session, Depends(get_db)],
) -> BM0403ReportOut:
    report = _load_report_full(db, report_id)
    reason = require_text(
        payload.reason,
        "Vui lòng nhập lý do mở khóa (tối thiểu 5 ký tự).",
        MIN_REASON_LENGTH,
    )
    hours = max(1, min(payload.hours, 72))
    report.unlocked_until = datetime.now(UTC) + timedelta(hours=hours)
    record_audit_log(
        db,
        entity_type="DAILY_REPORT_0403",
        entity_id=report.id,
        action="UNLOCK_24H",
        actor=actor,
        after_json={
            "unlocked_until": report.unlocked_until.isoformat(),
            "reason": reason,
        },
    )
    db.commit()
    return _serialize_report(db, _load_report_full(db, report.id), actor)


# --- 3. Khay Ảnh Tạm & Ctrl+V Gắn Chùm Ảnh Zalo vào Từng Dòng Lỗi Con ---
@router.post(
    "/bm0403/defect-rows/{defect_row_id}/photos",
    response_model=list[AttachmentOut],
    status_code=status.HTTP_201_CREATED,
)
async def upload_photos_to_defect_row(
    defect_row_id: int,
    files: Annotated[list[UploadFile], File(...)],
    actor: Annotated[User, Depends(require_permission("reports.create_edit_own_24h"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> list[Attachment]:
    # Đọc file trước khi chạm DB: sau đoạn này mọi bước đều đồng bộ (không còn 'await'),
    # nên giữ khóa báo cáo không thể làm kẹt vòng lặp sự kiện.
    images = await read_images(files, "zalo_photo.jpg")
    defect_row = db.scalar(
        select(ReportDefectRow)
        .options(
            selectinload(ReportDefectRow.rework_defect_type),
            selectinload(ReportDefectRow.scrap_defect_type),
            selectinload(ReportDefectRow.report_line)
            .selectinload(ReportLine.daily_report)
            .selectinload(DailyReport.workshop_unit),
            selectinload(ReportDefectRow.report_line)
            .selectinload(ReportLine.product)
            .selectinload(Product.customer),
        )
        .where(ReportDefectRow.id == defect_row_id)
    )
    if defect_row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy dòng lỗi con.")

    report = defect_row.report_line.daily_report
    enforce_report_edit_permission(db, user=actor, report=report)

    # Xếp hàng sau lần lưu đang chạy; rồi kiểm tra lại dòng lỗi còn tồn tại (lần lưu đó có thể vừa
    # dựng lại dòng) -> báo rõ thay vì gắn ảnh vào dòng đã xóa
    lock_daily_report(db, report.id)
    if db.scalar(select(ReportDefectRow.id).where(ReportDefectRow.id == defect_row_id)) is None:
        raise HTTPException(
            status_code=404,
            detail="Không tìm thấy dòng lỗi con: báo cáo vừa được cập nhật. Vui lòng tải lại báo cáo.",
        )

    prod = defect_row.report_line.product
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

    ws_code = report.workshop_unit.code if report.workshop_unit else "PX"
    batch_folder_name = format_report_batch_folder(
        report.report_date, ws_code, report.shift_code
    )
    defect_label = (
        (defect_row.rework_defect_type.name if defect_row.rework_defect_type else None)
        or (defect_row.scrap_defect_type.name if defect_row.scrap_defect_type else None)
        or defect_row.note
    )
    existing_stored_names = list(
        db.scalars(
            select(Attachment.stored_filename)
            .join(ReportDefectRow, Attachment.report_defect_row_id == ReportDefectRow.id)
            .join(ReportLine, ReportDefectRow.report_line_id == ReportLine.id)
            .where(
                ReportLine.daily_report_id == report.id,
                Attachment.product_id == prod.id,
            )
        ).all()
    )
    name_prefix = (
        f"{report.report_date.strftime('%Y%m%d')}_"
        f"{sanitize_folder_segment(prod.code).replace(' ', '')}_"
        f"{short_defect_slug(defect_label)}_"
    )
    seq_no = next_photo_sequence_for_prefix(existing_stored_names, name_prefix)

    saved_attachments: list[Attachment] = []
    for image in images:
        raw_bytes, mime, orig_name = image.content, image.mime_type, image.filename
        clean_filename = build_defect_photo_filename(
            report_date=report.report_date,
            product_code=prod.code,
            defect_label=defect_label,
            seq_no=seq_no,
            original_filename=orig_name,
            mime_type=mime,
        )
        seq_no += 1
        stored = drive_adapter.save_defect_photo(
            product_folder_ref=prod.drive_folder_ref,
            batch_folder_name=batch_folder_name,
            original_filename=orig_name,
            content=raw_bytes,
            mime_type=mime,
            preferred_filename=clean_filename,
        )
        att = Attachment(
            report_defect_row_id=defect_row.id,
            product_id=prod.id,
            original_filename=orig_name,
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
        saved_attachments.append(att)

    record_audit_log(
        db,
        entity_type="REPORT_DEFECT_PHOTOS",
        entity_id=f"report:{report.id}:row:{defect_row.id}",
        action="UPLOAD_PHOTOS",
        actor=actor,
        after_json={
            "count": len(saved_attachments),
            "product_code": prod.code,
            "batch_folder": batch_folder_name,
        },
    )
    db.commit()
    for a in saved_attachments:
        db.refresh(a)
    return saved_attachments


@router.delete("/bm0403/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_defect_photo_attachment(
    attachment_id: int,
    actor: Annotated[User, Depends(require_permission("reports.create_edit_own_24h"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> Response:
    att = db.scalar(
        select(Attachment)
        .options(
            selectinload(Attachment.defect_row)
            .selectinload(ReportDefectRow.report_line)
            .selectinload(ReportLine.daily_report),
            selectinload(Attachment.report_line).selectinload(ReportLine.daily_report),
        )
        .where(Attachment.id == attachment_id)
    )
    if att is None:
        if not has_permission(db, actor, "reports.view_all") and not has_permission(
            db, actor, "reports.unlock_override_24h"
        ):
            raise HTTPException(
                status_code=403,
                detail="Bạn không có quyền truy cập hoặc xóa ảnh không thuộc phân xưởng mình.",
            )
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh đính kèm.")

    parent_line = att.defect_row.report_line if att.defect_row else att.report_line
    if parent_line is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy dòng báo cáo chứa ảnh.")
    report = parent_line.daily_report
    enforce_report_edit_permission(db, user=actor, report=report)

    # Bấm xóa 2 lần / xóa lúc đang lưu: xếp hàng, ảnh đã xóa rồi thì coi như xong (không báo lỗi 500)
    lock_daily_report(db, report.id)
    if db.scalar(select(Attachment.id).where(Attachment.id == attachment_id)) is None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    adapter_for_stored_file(att.drive_backend, drive_adapter).delete_defect_photo(att.drive_file_ref)

    record_audit_log(
        db,
        entity_type="REPORT_DEFECT_PHOTOS",
        entity_id=f"att:{att.id}",
        action="DELETE_PHOTO",
        actor=actor,
        before_json={"drive_file_ref": att.drive_file_ref},
    )
    db.delete(att)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- 4. Xuất Ảnh Bảng Báo cáo Chuẩn 14 cột Excel cũ & Album Ảnh Zalo ---
@router.get("/bm0403/{report_id}/export-image.png")
def export_bm0403_report_png(
    report_id: int,
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    report = _load_report_full(db, report_id)
    enforce_report_view_permission(db, viewer=viewer, report=report)
    png_bytes = render_bm0403_report_png(report)
    filename = f"BM_KTCN_04_03_{report.workshop_unit.code}_{report.report_date.isoformat()}.png"
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


def _can_view_report(db: Session, viewer: User, report: DailyReport) -> bool:
    try:
        enforce_report_view_permission(db, viewer=viewer, report=report)
    except HTTPException:
        return False
    return True


def _load_report_for_album_link(db: Session, report_id: int) -> DailyReport:
    report = db.get(DailyReport, report_id)
    if report is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiếu báo cáo.")
    return report


def _save_album_link(db: Session, report: DailyReport, actor: User, action: str) -> AlbumLinkOut:
    record_audit_log(
        db,
        entity_type=(
            "DAILY_REPORT_0402" if report.form_code == "BM.KTCN.04.02" else "DAILY_REPORT_0403"
        ),
        entity_id=report.id,
        action=action,
        actor=actor,
        after_json={"album_expires_at": report.album_expires_at.isoformat()},
    )
    db.commit()
    return AlbumLinkOut(
        album_share_token=report.album_share_token,
        album_expires_at=report.album_expires_at,
        album_photo_key=album_photo_key(report),
    )


@router.post("/daily/{report_id}/album-link/renew", response_model=AlbumLinkOut)
def renew_report_album_link(
    report_id: int,
    actor: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> AlbumLinkOut:
    """Gia hạn link album khi cần gửi (lại) lên Zalo."""
    report = _load_report_for_album_link(db, report_id)
    enforce_report_view_permission(db, viewer=actor, report=report)
    renew_album_link(report)
    return _save_album_link(db, report, actor, "RENEW_ALBUM_LINK")


@router.post("/daily/{report_id}/album-link/revoke", response_model=AlbumLinkOut)
def revoke_report_album_link(
    report_id: int,
    actor: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> AlbumLinkOut:
    """Thu hồi link đã gửi: phân xưởng lập phiếu, hoặc người có quyền mở khóa báo cáo."""
    report = _load_report_for_album_link(db, report_id)
    enforce_report_view_permission(db, viewer=actor, report=report)
    if not has_permission(db, actor, "reports.unlock_override_24h"):
        if not has_permission(db, actor, "reports.create_edit_own_24h"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Tài khoản không có quyền thu hồi link album của phiếu này.",
            )
        enforce_report_workshop_write_scope(
            db, user=actor, workshop_unit_id=report.workshop_unit_id
        )
    revoke_album_link(report)
    return _save_album_link(db, report, actor, "REVOKE_ALBUM_LINK")


@router.get("/public-album/{share_token}")
def get_public_report_album(
    share_token: str,
    viewer: Annotated[User | None, Depends(get_optional_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """
    Album ảnh lỗi theo báo cáo ngày (dùng để Chủ tịch & BGĐ bấm mở nhanh từ Link Zalo trên điện thoại).
    Chỉ trả về dữ liệu của đúng báo cáo ứng với share_token, tuyệt đối không lộ Hợp đồng.
    Khách (chưa đăng nhập) chỉ xem được khi link còn hạn và không thấy tên khách hàng, liên kết Drive.
    """
    report = db.scalar(
        select(DailyReport)
        .options(*_report_query_options())
        .where(DailyReport.album_share_token == share_token)
    )
    if report is None:
        raise HTTPException(status_code=404, detail="Link Album không tồn tại hoặc đã thu hồi.")
    is_insider = viewer is not None and _can_view_report(db, viewer, report)
    if not is_insider and not is_album_link_active(report):
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Link Album đã hết hạn. Hãy đăng nhập để xem hoặc nhờ phân xưởng gửi lại link.",
        )

    stats = compute_report_summary_stats(report)
    items = []
    for line in report.lines:
        rows_out = []
        for r in line.defect_rows:
            rows_out.append(
                {
                    "id": r.id,
                    "row_order": r.row_order,
                    "pass_qty": r.pass_qty,
                    "rework_qty": r.rework_qty,
                    "rework_defect_name": r.rework_defect_type.name if r.rework_defect_type else None,
                    "scrap_qty": r.scrap_qty,
                    "scrap_defect_name": r.scrap_defect_type.name if r.scrap_defect_type else None,
                    "handling_mode": r.handling_mode,
                    "defect_location_name": (
                        r.defect_location_note
                        or (r.defect_location.name if r.defect_location else None)
                    ),
                    "photos": [
                        {
                            "id": a.id,
                            "original_filename": a.original_filename,
                            "url": album_photo_url(report, a.id, signed=is_insider),
                            "drive_web_link": a.drive_web_link if is_insider else None,
                            "drive_file_ref": a.drive_file_ref if is_insider else None,
                        }
                        for a in r.attachments
                    ],
                }
            )
        if report.form_code == "BM.KTCN.04.02" and line.line_attachments:
            rows_out.append(
                {
                    "id": line.id,
                    "row_order": 1,
                    "pass_qty": line.cast_total_pcs or 0,
                    "rework_qty": 1 if line.anomaly_note else 0,
                    "rework_defect_name": line.anomaly_note or "Ảnh hiện tượng đúc",
                    "scrap_qty": 0,
                    "scrap_defect_name": None,
                    "handling_mode": "SELF",
                    "defect_location_name": None,
                    "photos": [
                        {
                            "id": a.id,
                            "original_filename": a.original_filename,
                            "url": album_photo_url(report, a.id, signed=is_insider),
                            "drive_web_link": a.drive_web_link if is_insider else None,
                            "drive_file_ref": a.drive_file_ref if is_insider else None,
                        }
                        for a in line.line_attachments
                    ],
                }
            )
            stats["total_photos"] = stats.get("total_photos", 0) + len(line.line_attachments)
            stats["total_evaluated_qty"] = stats.get("total_evaluated_qty", 0) + (
                line.cast_total_pcs or 0
            )
        items.append(
            {
                "line_no": line.line_no,
                "product_code": line.product.code if line.product else "",
                "product_name": line.product.name if line.product else "",
                "customer_name": (
                    line.product.customer.name
                    if is_insider and line.product and line.product.customer
                    else ""
                ),
                "steel_grade": line.product.steel_grade if line.product else "",
                "evaluated_qty": (
                    (line.cast_total_pcs or 0)
                    if report.form_code == "BM.KTCN.04.02"
                    else line.evaluated_qty
                ),
                "is_100_pass": line.is_100_pass,
                "rows": rows_out,
            }
        )

    return {
        "report_id": report.id,
        "form_code": report.form_code,
        "workshop_name": report.workshop_unit.name if report.workshop_unit else "",
        "report_date": report.report_date.isoformat(),
        "shift_label": report.shift_label,
        "reporter_name": report.reporter_name,
        "is_within_24h": is_report_within_edit_window(report),
        "summary_stats": stats,
        "lines": items,
    }


@router.get("/public-album/{share_token}/photos/{attachment_id}")
def stream_public_album_photo(
    share_token: str,
    attachment_id: int,
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
    k: str | None = None,
) -> Response:
    att = db.scalar(
        select(Attachment)
        .options(
            selectinload(Attachment.defect_row)
            .selectinload(ReportDefectRow.report_line)
            .selectinload(ReportLine.daily_report),
            selectinload(Attachment.report_line).selectinload(ReportLine.daily_report),
        )
        .where(Attachment.id == attachment_id)
    )
    parent_line = (
        att.defect_row.report_line
        if (att and att.defect_row)
        else (att.report_line if att else None)
    )
    if parent_line is None or parent_line.daily_report.album_share_token != share_token:
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh trong Album này.")
    report = parent_line.daily_report
    if not is_album_link_active(report) and not is_valid_photo_key(report, k):
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Link Album đã hết hạn.")

    try:
        read_adapter = adapter_for_stored_file(att.drive_backend, drive_adapter)
        raw = read_adapter.read_photo_bytes(att.drive_file_ref)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(content=raw, media_type=att.mime_type or "image/jpeg")
