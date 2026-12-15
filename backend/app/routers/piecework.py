from datetime import UTC, date, datetime
from decimal import Decimal, ROUND_HALF_UP
import io
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.errors import (
    PIECEWORK_DUPLICATE_SERIAL,
    PIECEWORK_KCS_REQUIRED,
    PIECEWORK_UNIT_PRICE_REQUIRED,
    GuidedHTTPException,
)
from app.models import (
    AuditLog,
    DailyReport,
    PieceworkClaimSheet,
    PieceworkEntry,
    Product,
    ReportDefectRow,
    ReportLine,
    User,
    WorkshopUnit,
)
from app.schemas import (
    AttachmentOut,
    BM0403PieceworkSuggestionOut,
    DefectTypeOut,
    PieceworkBatchCreateRequest,
    PieceworkBatchReviewIn,
    PieceworkBatchReviewOut,
    PieceworkClaimSheetCreate,
    PieceworkClaimSheetOut,
    PieceworkClaimSheetSummaryStats,
    PieceworkClaimSheetUpdate,
    PieceworkEntryIn,
    PieceworkEntryOut,
    PieceworkEntryUpdate,
    PieceworkKcsVerifyRequest,
    PieceworkSheetActionRequest,
    PieceworkSheetHistoryItemOut,
    ProductOut,
    WorkshopBrief,
)
from app.security import get_current_user, require_permission
from app.services.required_text import MIN_REASON_LENGTH
from app.services.audit import record_audit_log

router = APIRouter(prefix="/api/piecework", tags=["piecework-claims"])

ELIGIBLE_WORKSHOP_CODES: set[str] = {
    "PX_HOAN_THIEN",
    "PX_GCCK",
    "PX_NHIET_LUYEN_1",
}

WORKSHOP_SHORT_PREFIX: dict[str, str] = {
    "PX_HOAN_THIEN": "HT",
    "PX_GCCK": "GC",
    "PX_NHIET_LUYEN_1": "NL1",
}


def calc_scrap_amount_vnd(
    weight_kg: float | None,
    stage_completion_pct: float | None,
    unit_price_vnd: float | None,
) -> int | None:
    """Tính Thành tiền = round_half_up(Khối lượng × % Công đoạn × Đơn giá) khớp chuẩn Kế toán VICO."""
    if weight_kg is None or stage_completion_pct is None or unit_price_vnd is None:
        return None
    val = (
        Decimal(str(weight_kg))
        * (Decimal(str(stage_completion_pct)) / Decimal("100"))
        * Decimal(str(unit_price_vnd))
    )
    return int(val.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _product_load_options():
    return [
        selectinload(Product.customer),
        selectinload(Product.product_group),
        selectinload(Product.tech_versions),
        selectinload(Product.aliases),
    ]


def _entry_load_options():
    return [
        selectinload(PieceworkEntry.workshop_unit),
        selectinload(PieceworkEntry.claim_sheet),
        selectinload(PieceworkEntry.defect_type),
        selectinload(PieceworkEntry.product).options(*_product_load_options()),
        selectinload(PieceworkEntry.source_defect_row).selectinload(
            ReportDefectRow.attachments
        ),
        selectinload(PieceworkEntry.source_defect_row)
        .selectinload(ReportDefectRow.report_line)
        .selectinload(ReportLine.line_attachments),
    ]


def _sheet_load_options():
    return [
        selectinload(PieceworkClaimSheet.workshop_unit),
        selectinload(PieceworkClaimSheet.entries).options(*_entry_load_options()),
    ]


def _resolve_workshop_scope(user: User, requested_workshop_id: int | None) -> int | None:
    if user.role_code == "PHAN_XUONG":
        if user.workshop_unit_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Tài khoản phân xưởng chưa được gán đơn vị.",
            )
        if user.workshop_unit is None or user.workshop_unit.code not in ELIGIBLE_WORKSHOP_CODES:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Phân xưởng của bạn không thuộc nhóm kê khai lương phát sinh.",
            )
        if (
            requested_workshop_id is not None
            and requested_workshop_id != user.workshop_unit_id
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Phân xưởng chỉ được truy cập dữ liệu lương phát sinh của đơn vị mình.",
            )
        return user.workshop_unit_id
    return requested_workshop_id


def _enforce_workshop_write_scope(db: Session, user: User, workshop_unit_id: int) -> WorkshopUnit:
    ws = db.get(WorkshopUnit, workshop_unit_id)
    if ws is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy phân xưởng.")
    if ws.code not in ELIGIBLE_WORKSHOP_CODES:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Đơn vị '{ws.name}' không thuộc nhóm 3 phân xưởng kê khai lương phát sinh "
                "(Hoàn thiện, Gia công cơ khí, Nhiệt luyện)."
            ),
        )
    if user.role_code == "PHAN_XUONG" and user.workshop_unit_id != ws.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản phân xưởng chỉ được lập dữ liệu cho đơn vị mình.",
        )
    return ws


def _serialize_entry(entry: PieceworkEntry) -> PieceworkEntryOut:
    attachments: list[AttachmentOut] = []
    seen_att_ids: set[int] = set()
    if entry.source_defect_row is not None:
        for att in entry.source_defect_row.attachments:
            if att.id not in seen_att_ids:
                seen_att_ids.add(att.id)
                attachments.append(AttachmentOut.model_validate(att))
        if entry.source_defect_row.report_line is not None:
            for att in entry.source_defect_row.report_line.line_attachments:
                if att.id not in seen_att_ids:
                    seen_att_ids.add(att.id)
                    attachments.append(AttachmentOut.model_validate(att))

    return PieceworkEntryOut(
        id=entry.id,
        workshop_unit_id=entry.workshop_unit_id,
        workshop_unit=WorkshopBrief.model_validate(entry.workshop_unit),
        claim_sheet_id=entry.claim_sheet_id,
        claim_sheet_code=entry.claim_sheet.code if entry.claim_sheet else None,
        claim_sheet_status=entry.claim_sheet.status if entry.claim_sheet else None,
        source_defect_row_id=entry.source_defect_row_id,
        source_attachments=attachments,
        entry_date=entry.entry_date,
        item_type=entry.item_type,
        product_id=entry.product_id,
        product=ProductOut.model_validate(entry.product),
        defect_type_id=entry.defect_type_id,
        defect_type=(
            DefectTypeOut.model_validate(entry.defect_type)
            if entry.defect_type is not None
            else None
        ),
        cause_text=entry.cause_text,
        handover_destination=entry.handover_destination,
        piece_serial_code=entry.piece_serial_code,
        weight_kg=entry.weight_kg,
        stage_completion_pct=entry.stage_completion_pct,
        unit_price_vnd=entry.unit_price_vnd,
        amount_vnd=entry.amount_vnd,
        quantity=entry.quantity,
        rework_hours=entry.rework_hours,
        kcs_verified=entry.kcs_verified,
        kcs_verified_by=entry.kcs_verified_by,
        kcs_verified_at=entry.kcs_verified_at,
        workshop_preparer_name=entry.workshop_preparer_name,
        note=entry.note,
        created_by=entry.created_by,
        created_at=entry.created_at,
        updated_at=entry.updated_at,
    )


def _compute_sheet_summary(entries: list[PieceworkEntry]) -> PieceworkClaimSheetSummaryStats:
    scrap_count = 0
    scrap_weight = 0.0
    scrap_amount = 0
    rework_rows = 0
    rework_qty = 0
    rework_hours = 0.0

    for e in entries:
        if e.item_type == "SCRAP":
            scrap_count += 1
            scrap_weight += float(e.weight_kg or 0.0)
            scrap_amount += int(e.amount_vnd or 0)
        elif e.item_type == "REWORK":
            rework_rows += 1
            rework_qty += int(e.quantity or 0)
            rework_hours += float(e.rework_hours or 0.0)

    return PieceworkClaimSheetSummaryStats(
        scrap_piece_count=scrap_count,
        scrap_total_weight_kg=round(scrap_weight, 2),
        scrap_total_amount_vnd=scrap_amount,
        rework_row_count=rework_rows,
        rework_total_qty=rework_qty,
        rework_total_hours=round(rework_hours, 2),
    )


def _serialize_sheet(sheet: PieceworkClaimSheet) -> PieceworkClaimSheetOut:
    sorted_entries = sorted(sheet.entries, key=lambda x: (x.entry_date, x.id))
    return PieceworkClaimSheetOut(
        id=sheet.id,
        code=sheet.code,
        workshop_unit_id=sheet.workshop_unit_id,
        workshop_unit=WorkshopBrief.model_validate(sheet.workshop_unit),
        title=sheet.title,
        period_start=sheet.period_start,
        period_end=sheet.period_end,
        status=sheet.status,
        prepared_by=sheet.prepared_by,
        submitted_at=sheet.submitted_at,
        kscl_verified_by=sheet.kscl_verified_by,
        kscl_verified_at=sheet.kscl_verified_at,
        kscl_note=sheet.kscl_note,
        approved_by=sheet.approved_by,
        approved_at=sheet.approved_at,
        approval_note=sheet.approval_note,
        notes=sheet.notes,
        created_by=sheet.created_by,
        created_at=sheet.created_at,
        updated_at=sheet.updated_at,
        summary=_compute_sheet_summary(sorted_entries),
        entries=[_serialize_entry(e) for e in sorted_entries],
    )


def _load_entry_full(db: Session, entry_id: int) -> PieceworkEntry:
    entry = db.scalar(
        select(PieceworkEntry)
        .options(*_entry_load_options())
        .where(PieceworkEntry.id == entry_id)
    )
    if entry is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy dòng kê khai lương phát sinh.")
    return entry


def _load_sheet_full(db: Session, sheet_id: int) -> PieceworkClaimSheet:
    sheet = db.scalar(
        select(PieceworkClaimSheet)
        .options(*_sheet_load_options())
        .where(PieceworkClaimSheet.id == sheet_id)
    )
    if sheet is None:
        raise HTTPException(
            status_code=404, detail="Không tìm thấy Phiếu bổ sung lương khoán."
        )
    return sheet


def _check_duplicate_piece_serial(
    db: Session,
    serial_code: str | None,
    *,
    exclude_entry_id: int | None = None,
) -> None:
    if not serial_code:
        return
    normalized = serial_code.strip().upper()
    if not normalized:
        return
    stmt = select(PieceworkEntry).where(
        PieceworkEntry.item_type == "SCRAP",
        func.upper(PieceworkEntry.piece_serial_code) == normalized,
    )
    if exclude_entry_id is not None:
        stmt = stmt.where(PieceworkEntry.id != exclude_entry_id)
    dup = db.scalar(stmt)
    if dup is not None:
        raise GuidedHTTPException(
            status_code=400,
            detail=(
                f"Mã số phôi '{serial_code.strip()}' đã được kê khai hủy trước đó "
                f"(Ngày {dup.entry_date.isoformat()}). Không thể kê khai trùng lặp."
            ),
            code=PIECEWORK_DUPLICATE_SERIAL,
        )


def _validate_entry_fields_for_kcs_or_submit(
    entry: PieceworkEntry,
    *,
    require_unit_price: bool,
) -> None:
    prod_name = entry.product.name if entry.product else f"SP#{entry.product_id}"
    if not (entry.cause_text or "").strip():
        raise HTTPException(
            status_code=400,
            detail=f"Dòng '{prod_name}' (ngày {entry.entry_date}): Chưa nhập Nguyên nhân lỗi/hủy.",
        )
    if not (entry.handover_destination or "").strip():
        raise HTTPException(
            status_code=400,
            detail=f"Dòng '{prod_name}' (ngày {entry.entry_date}): Chưa chọn Nơi bàn giao.",
        )

    if entry.item_type == "SCRAP":
        if not (entry.piece_serial_code or "").strip():
            raise HTTPException(
                status_code=400,
                detail=f"Dòng hàng hủy '{prod_name}' (ngày {entry.entry_date}): Bắt buộc nhập Mã số phôi (VD: VF...).",
            )
        if entry.weight_kg is None or entry.weight_kg <= 0:
            raise HTTPException(
                status_code=400,
                detail=f"Phôi '{entry.piece_serial_code}' ({prod_name}): Khối lượng (kg) phải > 0.",
            )
        if (
            entry.stage_completion_pct is None
            or entry.stage_completion_pct <= 0
            or entry.stage_completion_pct > 100
        ):
            raise HTTPException(
                status_code=400,
                detail=f"Phôi '{entry.piece_serial_code}' ({prod_name}): % Công đoạn phải từ 1% đến 100%.",
            )
        if require_unit_price and (
            entry.unit_price_vnd is None or entry.unit_price_vnd < 0
        ):
            raise GuidedHTTPException(
                status_code=400,
                detail=f"Phôi '{entry.piece_serial_code}' ({prod_name}): Chưa nhập Đơn giá (VNĐ/kg) trước khi trình duyệt.",
                code=PIECEWORK_UNIT_PRICE_REQUIRED,
            )
    elif entry.item_type == "REWORK":
        if entry.quantity is None or entry.quantity <= 0:
            raise HTTPException(
                status_code=400,
                detail=f"Dòng xử lý '{prod_name}' (ngày {entry.entry_date}): Số lượng phải >= 1.",
            )
        if entry.rework_hours is None or entry.rework_hours <= 0:
            raise HTTPException(
                status_code=400,
                detail=f"Dòng xử lý '{prod_name}' (ngày {entry.entry_date}): Thời gian xử lý (giờ công) phải > 0.",
            )


def _lookup_last_unit_prices(db: Session, workshop_unit_id: int) -> dict[int, float]:
    rows = db.execute(
        select(PieceworkEntry.product_id, PieceworkEntry.unit_price_vnd)
        .where(
            PieceworkEntry.workshop_unit_id == workshop_unit_id,
            PieceworkEntry.item_type == "SCRAP",
            PieceworkEntry.unit_price_vnd.is_not(None),
        )
        .order_by(PieceworkEntry.entry_date.desc(), PieceworkEntry.id.desc())
    ).all()
    price_map: dict[int, float] = {}
    for pid, uprice in rows:
        if pid not in price_map and uprice is not None:
            price_map[int(pid)] = float(uprice)
    return price_map


def _generate_sheet_code(db: Session, ws: WorkshopUnit, period_end: date) -> str:
    short_ws = WORKSHOP_SHORT_PREFIX.get(ws.code, ws.code.replace("PX_", "")[:4])
    ym = period_end.strftime("%Y%m")
    prefix = f"LK-{short_ws}-{ym}-"
    existing_codes = db.scalars(
        select(PieceworkClaimSheet.code).where(
            PieceworkClaimSheet.code.like(f"{prefix}%")
        )
    ).all()
    max_seq = 0
    for c in existing_codes:
        tail = c[len(prefix) :]
        if tail.isdigit():
            max_seq = max(max_seq, int(tail))
    return f"{prefix}{max_seq + 1:02d}"


@router.get("/workshops", response_model=list[WorkshopBrief])
def list_eligible_piecework_workshops(
    user: Annotated[User, Depends(require_permission("piecework.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[WorkshopBrief]:
    stmt = (
        select(WorkshopUnit)
        .where(
            WorkshopUnit.is_active.is_(True),
            WorkshopUnit.code.in_(ELIGIBLE_WORKSHOP_CODES),
        )
        .order_by(WorkshopUnit.sequence_order, WorkshopUnit.id)
    )
    if user.role_code == "PHAN_XUONG" and user.workshop_unit_id is not None:
        stmt = stmt.where(WorkshopUnit.id == user.workshop_unit_id)
    units = db.scalars(stmt).all()
    return [WorkshopBrief.model_validate(u) for u in units]


@router.get("/last-unit-prices", response_model=dict[int, float])
def get_last_unit_prices(
    workshop_unit_id: int,
    user: Annotated[User, Depends(require_permission("piecework.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[int, float]:
    scoped_ws_id = _resolve_workshop_scope(user, workshop_unit_id)
    assert scoped_ws_id is not None
    return _lookup_last_unit_prices(db, scoped_ws_id)


@router.get(
    "/bm0403-suggestions",
    response_model=list[BM0403PieceworkSuggestionOut],
)
def list_bm0403_piecework_suggestions(
    user: Annotated[User, Depends(require_permission("piecework.view"))],
    db: Annotated[Session, Depends(get_db)],
    workshop_unit_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    product_id: int | None = None,
    product_family_id: int | None = None,
) -> list[BM0403PieceworkSuggestionOut]:
    scoped_ws_id = _resolve_workshop_scope(user, workshop_unit_id)

    stmt = (
        select(DailyReport)
        .join(WorkshopUnit, DailyReport.workshop_unit_id == WorkshopUnit.id)
        .options(
            selectinload(DailyReport.workshop_unit),
            selectinload(DailyReport.lines)
            .selectinload(ReportLine.product)
            .options(*_product_load_options()),
            selectinload(DailyReport.lines).selectinload(ReportLine.line_attachments),
            selectinload(DailyReport.lines)
            .selectinload(ReportLine.defect_rows)
            .selectinload(ReportDefectRow.rework_defect_type),
            selectinload(DailyReport.lines)
            .selectinload(ReportLine.defect_rows)
            .selectinload(ReportDefectRow.scrap_defect_type),
            selectinload(DailyReport.lines)
            .selectinload(ReportLine.defect_rows)
            .selectinload(ReportDefectRow.attachments),
        )
        .where(
            DailyReport.form_code == "BM.KTCN.04.03",
            WorkshopUnit.code.in_(ELIGIBLE_WORKSHOP_CODES),
        )
        .order_by(DailyReport.report_date.desc(), DailyReport.id.desc())
    )
    if scoped_ws_id is not None:
        stmt = stmt.where(DailyReport.workshop_unit_id == scoped_ws_id)
    if date_from is not None:
        stmt = stmt.where(DailyReport.report_date >= date_from)
    if date_to is not None:
        stmt = stmt.where(DailyReport.report_date <= date_to)

    reports = db.scalars(stmt).all()
    if not reports:
        return []

    defect_row_ids: list[int] = []
    ws_ids: set[int] = set()
    for rep in reports:
        ws_ids.add(rep.workshop_unit_id)
        for line in rep.lines:
            for drow in line.defect_rows:
                if drow.scrap_qty > 0 or drow.rework_qty > 0:
                    defect_row_ids.append(drow.id)

    if not defect_row_ids:
        return []

    # Đếm số lượng đã đưa sang sổ kê khai cho từng source_defect_row_id + item_type
    claimed_map: dict[tuple[int, str], int] = {}
    existing_entries = db.scalars(
        select(PieceworkEntry).where(
            PieceworkEntry.source_defect_row_id.in_(defect_row_ids)
        )
    ).all()
    for ent in existing_entries:
        if ent.source_defect_row_id is None:
            continue
        key = (ent.source_defect_row_id, ent.item_type)
        qty_inc = 1 if ent.item_type == "SCRAP" else max(1, int(ent.quantity or 1))
        claimed_map[key] = claimed_map.get(key, 0) + qty_inc

    price_by_ws: dict[int, dict[int, float]] = {
        wid: _lookup_last_unit_prices(db, wid) for wid in ws_ids
    }

    suggestions: list[BM0403PieceworkSuggestionOut] = []
    for rep in reports:
        ws_brief = WorkshopBrief.model_validate(rep.workshop_unit)
        ws_prices = price_by_ws.get(rep.workshop_unit_id, {})
        for line in rep.lines:
            if product_id is not None and line.product_id != product_id:
                continue
            if product_family_id is not None:
                eff_fam_id = line.product.product_family_id or (
                    line.product.product_group.product_family_id
                    if line.product.product_group is not None
                    else None
                )
                if eff_fam_id != product_family_id:
                    continue
            prod_out = ProductOut.model_validate(line.product)
            for drow in line.defect_rows:
                # Gom ảnh minh chứng của dòng lỗi + dòng SP
                atts: list[AttachmentOut] = []
                seen_ids: set[int] = set()
                for a in drow.attachments:
                    if a.id not in seen_ids:
                        seen_ids.add(a.id)
                        atts.append(AttachmentOut.model_validate(a))
                for a in line.line_attachments:
                    if a.id not in seen_ids:
                        seen_ids.add(a.id)
                        atts.append(AttachmentOut.model_validate(a))

                if drow.scrap_qty > 0:
                    claimed = claimed_map.get((drow.id, "SCRAP"), 0)
                    rem = drow.scrap_qty - claimed
                    if rem > 0:
                        def_obj = drow.scrap_defect_type or drow.rework_defect_type
                        cause_parts = [
                            p
                            for p in [
                                def_obj.name if def_obj else None,
                                (drow.note or "").strip() or None,
                            ]
                            if p
                        ]
                        suggestions.append(
                            BM0403PieceworkSuggestionOut(
                                source_defect_row_id=drow.id,
                                daily_report_id=rep.id,
                                workshop_unit_id=rep.workshop_unit_id,
                                workshop_unit=ws_brief,
                                report_date=rep.report_date,
                                shift_label=rep.shift_label,
                                reporter_name=rep.reporter_name,
                                item_type="SCRAP",
                                reported_qty=drow.scrap_qty,
                                claimed_qty=claimed,
                                remaining_qty=rem,
                                product=prod_out,
                                defect_type=(
                                    DefectTypeOut.model_validate(def_obj)
                                    if def_obj is not None
                                    else None
                                ),
                                suggested_cause_text=" — ".join(cause_parts),
                                suggested_unit_price_vnd=ws_prices.get(line.product_id),
                                attachments=atts,
                            )
                        )

                if drow.rework_qty > 0:
                    claimed = claimed_map.get((drow.id, "REWORK"), 0)
                    rem = drow.rework_qty - claimed
                    if rem > 0:
                        def_obj = drow.rework_defect_type or drow.scrap_defect_type
                        cause_parts = [
                            p
                            for p in [
                                def_obj.name if def_obj else None,
                                (drow.note or "").strip() or None,
                            ]
                            if p
                        ]
                        suggestions.append(
                            BM0403PieceworkSuggestionOut(
                                source_defect_row_id=drow.id,
                                daily_report_id=rep.id,
                                workshop_unit_id=rep.workshop_unit_id,
                                workshop_unit=ws_brief,
                                report_date=rep.report_date,
                                shift_label=rep.shift_label,
                                reporter_name=rep.reporter_name,
                                item_type="REWORK",
                                reported_qty=drow.rework_qty,
                                claimed_qty=claimed,
                                remaining_qty=rem,
                                product=prod_out,
                                defect_type=(
                                    DefectTypeOut.model_validate(def_obj)
                                    if def_obj is not None
                                    else None
                                ),
                                suggested_cause_text=" — ".join(cause_parts),
                                suggested_unit_price_vnd=None,
                                attachments=atts,
                            )
                        )

    return suggestions


@router.get("/entries", response_model=list[PieceworkEntryOut])
def list_piecework_entries(
    user: Annotated[User, Depends(require_permission("piecework.view"))],
    db: Annotated[Session, Depends(get_db)],
    workshop_unit_id: int | None = None,
    item_type: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    unbundled_only: bool = False,
    kcs_verified: bool | None = None,
    claim_sheet_id: int | None = None,
    product_id: int | None = None,
    product_family_id: int | None = None,
) -> list[PieceworkEntryOut]:
    scoped_ws_id = _resolve_workshop_scope(user, workshop_unit_id)

    stmt = (
        select(PieceworkEntry)
        .options(*_entry_load_options())
        .order_by(PieceworkEntry.entry_date.desc(), PieceworkEntry.id.desc())
    )
    if scoped_ws_id is not None:
        stmt = stmt.where(PieceworkEntry.workshop_unit_id == scoped_ws_id)
    if item_type:
        stmt = stmt.where(PieceworkEntry.item_type == item_type.upper())
    if date_from is not None:
        stmt = stmt.where(PieceworkEntry.entry_date >= date_from)
    if date_to is not None:
        stmt = stmt.where(PieceworkEntry.entry_date <= date_to)
    if unbundled_only:
        stmt = stmt.where(PieceworkEntry.claim_sheet_id.is_(None))
    if kcs_verified is not None:
        stmt = stmt.where(PieceworkEntry.kcs_verified.is_(kcs_verified))
    if claim_sheet_id is not None:
        stmt = stmt.where(PieceworkEntry.claim_sheet_id == claim_sheet_id)
    if product_id is not None:
        stmt = stmt.where(PieceworkEntry.product_id == product_id)
    if product_family_id is not None:
        stmt = stmt.join(Product, PieceworkEntry.product_id == Product.id).where(
            Product.product_family_id == product_family_id
        )

    rows = db.scalars(stmt).all()
    return [_serialize_entry(r) for r in rows]


@router.post(
    "/entries/batch",
    response_model=list[PieceworkEntryOut],
    status_code=status.HTTP_201_CREATED,
)
def create_piecework_entries_batch(
    payload: PieceworkBatchCreateRequest,
    user: Annotated[User, Depends(require_permission("piecework.create_edit_own"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[PieceworkEntryOut]:
    if not payload.entries:
        raise HTTPException(status_code=400, detail="Danh sách kê khai trống.")

    seen_batch_serials: set[str] = set()
    created_ids: list[int] = []

    for idx, item in enumerate(payload.entries, start=1):
        _enforce_workshop_write_scope(db, user, item.workshop_unit_id)
        itype = item.item_type.strip().upper()
        if itype not in ("SCRAP", "REWORK"):
            raise HTTPException(
                status_code=400,
                detail=f"Dòng #{idx}: item_type phải là SCRAP hoặc REWORK.",
            )
        prod = db.get(Product, item.product_id)
        if prod is None:
            raise HTTPException(
                status_code=404,
                detail=f"Dòng #{idx}: Không tìm thấy sản phẩm ID={item.product_id}.",
            )

        serial_clean: str | None = None
        weight_val: float | None = None
        pct_val: float | None = None
        uprice_val: float | None = None
        amount_val: int | None = None
        qty_val = 1
        hours_val: float | None = None

        if itype == "SCRAP":
            serial_clean = (item.piece_serial_code or "").strip() or None
            if serial_clean is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"Dòng #{idx}: Bắt buộc nhập Mã số phôi cho hàng hủy (không được để trống).",
                )
            upper_s = serial_clean.upper()
            if upper_s in seen_batch_serials:
                raise HTTPException(
                    status_code=400,
                    detail=f"Mã số phôi '{serial_clean}' bị lặp lại trong cùng lần lưu.",
                )
            seen_batch_serials.add(upper_s)
            _check_duplicate_piece_serial(db, serial_clean)

            weight_val = (
                item.weight_kg
                if item.weight_kg is not None
                else prod.weight_per_piece_kg
            )
            if weight_val is None or weight_val <= 0:
                raise HTTPException(
                    status_code=400,
                    detail=f"Dòng #{idx}: Khối lượng phôi (kg) phải lớn hơn 0.",
                )
            pct_val = item.stage_completion_pct
            if pct_val is None or pct_val <= 0 or pct_val > 100:
                raise HTTPException(
                    status_code=400,
                    detail=f"Dòng #{idx}: % Công đoạn phải lớn hơn 0 và tối đa 100%.",
                )
            uprice_val = item.unit_price_vnd
            if uprice_val is not None and uprice_val < 0:
                raise HTTPException(
                    status_code=400,
                    detail=f"Dòng #{idx}: Đơn giá (VNĐ/kg) không được âm.",
                )
            amount_val = calc_scrap_amount_vnd(weight_val, pct_val, uprice_val)
            qty_val = 1
        else:
            if item.quantity is None or item.quantity < 1:
                raise HTTPException(
                    status_code=400,
                    detail=f"Dòng #{idx}: Số lượng chi tiết phải >= 1.",
                )
            qty_val = int(item.quantity)
            hours_val = item.rework_hours
            if hours_val is None or hours_val <= 0:
                raise HTTPException(
                    status_code=400,
                    detail=f"Dòng #{idx}: Thời gian xử lý (giờ công) phải lớn hơn 0.",
                )

        default_dest = (
            (item.handover_destination or "").strip()
            or ("Hồi liệu" if itype == "SCRAP" else "")
        )

        ent = PieceworkEntry(
            workshop_unit_id=item.workshop_unit_id,
            source_defect_row_id=item.source_defect_row_id,
            entry_date=item.entry_date,
            item_type=itype,
            product_id=prod.id,
            defect_type_id=item.defect_type_id,
            cause_text=(item.cause_text or "").strip(),
            handover_destination=default_dest,
            piece_serial_code=serial_clean,
            weight_kg=weight_val,
            stage_completion_pct=pct_val,
            unit_price_vnd=uprice_val,
            amount_vnd=amount_val,
            quantity=qty_val,
            rework_hours=hours_val,
            workshop_preparer_name=(item.workshop_preparer_name or "").strip()
            or user.full_name,
            note=(item.note or "").strip() or None,
            created_by=user.email,
        )
        db.add(ent)
        db.flush()
        created_ids.append(ent.id)

    record_audit_log(
        db,
        entity_type="PieceworkEntry",
        entity_id=",".join(str(i) for i in created_ids),
        action="CREATE_BATCH",
        actor=user,
        after_json={"count": len(created_ids), "entry_ids": created_ids},
    )
    db.commit()

    loaded = db.scalars(
        select(PieceworkEntry)
        .options(*_entry_load_options())
        .where(PieceworkEntry.id.in_(created_ids))
        .order_by(PieceworkEntry.id)
    ).all()
    return [_serialize_entry(e) for e in loaded]


@router.patch("/entries/{entry_id}", response_model=PieceworkEntryOut)
def update_piecework_entry(
    entry_id: int,
    payload: PieceworkEntryUpdate,
    user: Annotated[User, Depends(require_permission("piecework.create_edit_own"))],
    db: Annotated[Session, Depends(get_db)],
) -> PieceworkEntryOut:
    entry = _load_entry_full(db, entry_id)
    _enforce_workshop_write_scope(db, user, entry.workshop_unit_id)

    if entry.claim_sheet is not None and entry.claim_sheet.status not in (
        "DRAFT",
        "RETURNED",
    ):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Dòng này đang nằm trong phiếu '{entry.claim_sheet.code}' "
                f"(trạng thái {entry.claim_sheet.status}), không thể chỉnh sửa."
            ),
        )

    fields_set = payload.model_fields_set
    is_in_returned_sheet = (
        entry.claim_sheet is not None and entry.claim_sheet.status == "RETURNED"
    )
    changed_tech: list[str] = []
    was_kcs_verified = bool(entry.kcs_verified)
    before_snap: dict[str, Any] = {
        "entry_date": entry.entry_date.isoformat(),
        "product_id": entry.product_id,
        "cause_text": entry.cause_text,
        "handover_destination": entry.handover_destination,
        "piece_serial_code": entry.piece_serial_code,
        "weight_kg": entry.weight_kg,
        "stage_completion_pct": entry.stage_completion_pct,
        "unit_price_vnd": entry.unit_price_vnd,
        "amount_vnd": entry.amount_vnd,
        "quantity": entry.quantity,
        "rework_hours": entry.rework_hours,
        "workshop_preparer_name": entry.workshop_preparer_name,
        "note": entry.note,
    }

    # Nếu KCS đã xác nhận hiện trường: khóa thông số kỹ thuật trên sổ/phiếu nháp;
    # chỉ cho phép sửa kỹ thuật khi phiếu đã bị KSCL/GĐKT trả lại (RETURNED) và tự động đặt lại cờ chờ KCS xác nhận lại.
    if entry.kcs_verified:
        tech_fields = {
            "entry_date",
            "product_id",
            "defect_type_id",
            "cause_text",
            "handover_destination",
            "piece_serial_code",
            "weight_kg",
            "stage_completion_pct",
            "quantity",
            "rework_hours",
        }
        for tf in tech_fields & fields_set:
            incoming = getattr(payload, tf)
            current = getattr(entry, tf)
            if isinstance(incoming, str):
                incoming = incoming.strip() or (
                    "" if tf in ("cause_text", "handover_destination") else None
                )
            if incoming != current:
                changed_tech.append(tf)
        if changed_tech and not is_in_returned_sheet:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Dòng này đã được KCS xác nhận hiện trường nên không thể sửa thông số kỹ thuật "
                    "(chỉ được cập nhật Đơn giá hoặc Ghi chú). Nếu cần sửa kỹ thuật, đề nghị KCS mở xác nhận."
                ),
            )

    if not entry.kcs_verified or is_in_returned_sheet:
        if "entry_date" in fields_set and payload.entry_date is not None:
            entry.entry_date = payload.entry_date
        if "product_id" in fields_set and payload.product_id is not None:
            prod = db.get(Product, payload.product_id)
            if prod is None:
                raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")
            entry.product_id = prod.id
        if "defect_type_id" in fields_set:
            entry.defect_type_id = payload.defect_type_id
        if "cause_text" in fields_set and payload.cause_text is not None:
            entry.cause_text = payload.cause_text.strip()
        if (
            "handover_destination" in fields_set
            and payload.handover_destination is not None
        ):
            entry.handover_destination = payload.handover_destination.strip()

        if entry.item_type == "SCRAP":
            if "piece_serial_code" in fields_set:
                serial_clean = (payload.piece_serial_code or "").strip() or None
                if serial_clean is None:
                    raise HTTPException(
                        status_code=400,
                        detail="Mã số phôi hàng hủy không được để trống.",
                    )
                _check_duplicate_piece_serial(
                    db, serial_clean, exclude_entry_id=entry.id
                )
                entry.piece_serial_code = serial_clean
            if "weight_kg" in fields_set:
                if payload.weight_kg is None or payload.weight_kg <= 0:
                    raise HTTPException(
                        status_code=400,
                        detail="Khối lượng phôi (kg) phải lớn hơn 0.",
                    )
                entry.weight_kg = payload.weight_kg
            if "stage_completion_pct" in fields_set:
                if (
                    payload.stage_completion_pct is None
                    or payload.stage_completion_pct <= 0
                    or payload.stage_completion_pct > 100
                ):
                    raise HTTPException(
                        status_code=400,
                        detail="% Công đoạn phải lớn hơn 0 và tối đa 100%.",
                    )
                entry.stage_completion_pct = payload.stage_completion_pct
        else:
            if "quantity" in fields_set:
                if payload.quantity is None or payload.quantity < 1:
                    raise HTTPException(
                        status_code=400,
                        detail="Số lượng chi tiết phải >= 1.",
                    )
                entry.quantity = int(payload.quantity)
            if "rework_hours" in fields_set:
                if payload.rework_hours is None or payload.rework_hours <= 0:
                    raise HTTPException(
                        status_code=400,
                        detail="Thời gian xử lý (giờ công) phải lớn hơn 0.",
                    )
                entry.rework_hours = payload.rework_hours

        did_reset_kcs = bool(
            was_kcs_verified and changed_tech and entry.claim_sheet is not None
        )
        if did_reset_kcs:
            entry.kcs_verified = False
            entry.kcs_verified_by = None
            entry.kcs_verified_at = None
    else:
        did_reset_kcs = False

    if entry.item_type == "SCRAP":
        if "unit_price_vnd" in fields_set:
            entry.unit_price_vnd = payload.unit_price_vnd
        entry.amount_vnd = calc_scrap_amount_vnd(
            entry.weight_kg, entry.stage_completion_pct, entry.unit_price_vnd
        )

    if "workshop_preparer_name" in fields_set:
        entry.workshop_preparer_name = (
            (payload.workshop_preparer_name or "").strip() or None
        )
    if "note" in fields_set:
        entry.note = (payload.note or "").strip() or None

    after_snap: dict[str, Any] = {
        "entry_date": entry.entry_date.isoformat(),
        "product_id": entry.product_id,
        "cause_text": entry.cause_text,
        "handover_destination": entry.handover_destination,
        "piece_serial_code": entry.piece_serial_code,
        "weight_kg": entry.weight_kg,
        "stage_completion_pct": entry.stage_completion_pct,
        "unit_price_vnd": entry.unit_price_vnd,
        "amount_vnd": entry.amount_vnd,
        "quantity": entry.quantity,
        "rework_hours": entry.rework_hours,
        "workshop_preparer_name": entry.workshop_preparer_name,
        "note": entry.note,
    }
    diff_before = {
        k: before_snap[k] for k in before_snap if before_snap[k] != after_snap[k]
    }
    diff_after = {
        k: after_snap[k] for k in after_snap if before_snap[k] != after_snap[k]
    }
    if diff_after or did_reset_kcs:
        record_audit_log(
            db,
            entity_type="PieceworkEntry",
            entity_id=entry.id,
            action="EDIT_RETURNED_RESET_KCS" if did_reset_kcs else "UPDATE_ENTRY",
            actor=user,
            before_json=diff_before,
            after_json={
                **diff_after,
                "changed_fields": sorted(diff_after.keys()),
                "claim_sheet_code": entry.claim_sheet.code if entry.claim_sheet else None,
            },
        )
        if entry.claim_sheet_id is not None:
            record_audit_log(
                db,
                entity_type="PieceworkClaimSheet",
                entity_id=entry.claim_sheet_id,
                action="UPDATE_SHEET_ENTRY",
                actor=user,
                before_json=diff_before,
                after_json={
                    "entry_id": entry.id,
                    "item_type": entry.item_type,
                    "piece_serial_code": (
                        entry.piece_serial_code or before_snap["piece_serial_code"]
                    ),
                    "product_name": entry.product.name if entry.product else None,
                    "changes": {
                        k: {"from": diff_before[k], "to": diff_after[k]}
                        for k in diff_after
                    },
                    "reset_kcs": did_reset_kcs,
                },
            )

    db.commit()
    return _serialize_entry(_load_entry_full(db, entry.id))


@router.delete("/entries/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_piecework_entry(
    entry_id: int,
    user: Annotated[User, Depends(require_permission("piecework.create_edit_own"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    entry = _load_entry_full(db, entry_id)
    _enforce_workshop_write_scope(db, user, entry.workshop_unit_id)

    if entry.claim_sheet_id is not None:
        raise HTTPException(
            status_code=400,
            detail="Dòng đã đưa vào Phiếu tổng hợp. Hãy gỡ khỏi phiếu trước khi xóa.",
        )
    if entry.kcs_verified:
        raise HTTPException(
            status_code=400,
            detail="Dòng đã có xác nhận của KCS, không thể tự xóa.",
        )

    record_audit_log(
        db,
        entity_type="PieceworkEntry",
        entity_id=entry.id,
        action="DELETE",
        actor=user,
        before_json={
            "item_type": entry.item_type,
            "product_id": entry.product_id,
            "piece_serial_code": entry.piece_serial_code,
        },
    )
    db.delete(entry)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/entries/kcs-verify", response_model=list[PieceworkEntryOut])
def verify_piecework_entries_by_kcs(
    payload: PieceworkKcsVerifyRequest,
    user: Annotated[User, Depends(require_permission("piecework.verify_kscl"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[PieceworkEntryOut]:
    if not payload.entry_ids:
        raise HTTPException(status_code=400, detail="Chưa chọn dòng nào để xác nhận.")

    entries = db.scalars(
        select(PieceworkEntry)
        .options(*_entry_load_options())
        .where(PieceworkEntry.id.in_(payload.entry_ids))
        .order_by(PieceworkEntry.id)
    ).all()
    if len(entries) != len(set(payload.entry_ids)):
        raise HTTPException(
            status_code=404, detail="Một số dòng kê khai không tồn tại."
        )

    # Tên người xác nhận/thẩm tra/duyệt luôn lấy từ tài khoản đang đăng nhập, không nhận từ client
    verifier = user.full_name
    now = datetime.now(UTC)

    for ent in entries:
        if ent.claim_sheet is not None and ent.claim_sheet.status not in (
            "DRAFT",
            "RETURNED",
        ):
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Dòng #{ent.id} thuộc phiếu '{ent.claim_sheet.code}' "
                    f"đang ở trạng thái {ent.claim_sheet.status}, không thể đổi xác nhận KCS."
                ),
            )
        if payload.verified and ent.created_by == user.email:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Dòng #{ent.id} do chính tài khoản này kê khai, không thể tự xác nhận KCS.",
            )
        if payload.verified:
            _validate_entry_fields_for_kcs_or_submit(ent, require_unit_price=False)
            ent.kcs_verified = True
            ent.kcs_verified_by = verifier
            ent.kcs_verified_at = now
        else:
            ent.kcs_verified = False
            ent.kcs_verified_by = None
            ent.kcs_verified_at = None

    record_audit_log(
        db,
        entity_type="PieceworkEntry",
        entity_id=",".join(str(e.id) for e in entries),
        action="KCS_VERIFY" if payload.verified else "KCS_UNVERIFY",
        actor=user,
        after_json={
            "verified": payload.verified,
            "verifier": verifier,
            "entry_ids": [e.id for e in entries],
        },
    )
    sheet_entry_groups: dict[int, list[int]] = {}
    for ent in entries:
        if ent.claim_sheet_id is not None:
            sheet_entry_groups.setdefault(ent.claim_sheet_id, []).append(ent.id)
    for sid, eids in sheet_entry_groups.items():
        record_audit_log(
            db,
            entity_type="PieceworkClaimSheet",
            entity_id=sid,
            action="KCS_VERIFY_ENTRIES" if payload.verified else "KCS_UNVERIFY_ENTRIES",
            actor=user,
            after_json={
                "verifier": verifier,
                "entry_ids": eids,
                "count": len(eids),
            },
        )
    db.commit()

    refreshed = db.scalars(
        select(PieceworkEntry)
        .options(*_entry_load_options())
        .where(PieceworkEntry.id.in_(payload.entry_ids))
        .order_by(PieceworkEntry.id)
    ).all()
    return [_serialize_entry(e) for e in refreshed]


# ==============================================================================
# Phiếu Tổng hợp Bổ sung Lương khoán Kỳ (Tuần / Tháng) — KSCL & GĐKT duyệt
# ==============================================================================
@router.get("/sheets", response_model=list[PieceworkClaimSheetOut])
def list_piecework_claim_sheets(
    user: Annotated[User, Depends(require_permission("piecework.view"))],
    db: Annotated[Session, Depends(get_db)],
    workshop_unit_id: int | None = None,
    status_filter: Annotated[str | None, Query(alias="status")] = None,
    product_id: int | None = None,
    product_family_id: int | None = None,
) -> list[PieceworkClaimSheetOut]:
    scoped_ws_id = _resolve_workshop_scope(user, workshop_unit_id)

    stmt = (
        select(PieceworkClaimSheet)
        .options(*_sheet_load_options())
        .order_by(PieceworkClaimSheet.id.desc())
    )
    if scoped_ws_id is not None:
        stmt = stmt.where(PieceworkClaimSheet.workshop_unit_id == scoped_ws_id)
    if status_filter:
        stmt = stmt.where(PieceworkClaimSheet.status == status_filter.upper())

    sheets = list(db.scalars(stmt).all())
    if product_id is not None or product_family_id is not None:
        filtered: list[PieceworkClaimSheet] = []
        for sh in sheets:
            if any(
                (product_id is None or e.product_id == product_id)
                and (
                    product_family_id is None
                    or (
                        e.product.product_family_id
                        or (
                            e.product.product_group.product_family_id
                            if e.product.product_group
                            else None
                        )
                    )
                    == product_family_id
                )
                for e in sh.entries
            ):
                filtered.append(sh)
        sheets = filtered

    return [_serialize_sheet(s) for s in sheets]


def _ensure_independent_reviewer(
    db: Session,
    *,
    sheet: PieceworkClaimSheet,
    user: User,
    stage: Literal["kscl", "director"],
) -> None:
    """Không ai được thẩm tra hoặc duyệt phiếu do chính tài khoản mình lập; người duyệt cuối còn
    không được là người đã xác nhận KCS hoặc thẩm tra phiếu đó."""

    def _reject(reason: str) -> None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Phiếu '{sheet.code}': tài khoản này đã {reason} nên không được "
                + ("thẩm tra." if stage == "kscl" else "phê duyệt cuối.")
                + " Cần một tài khoản khác thực hiện."
            ),
        )

    if any(ent.created_by == user.email for ent in sheet.entries):
        _reject("kê khai dòng trong phiếu")
    # Dựa vào nhật ký theo ID tài khoản: vẫn đúng khi tài khoản đổi email hoặc đổi tên
    actions = set(
        db.scalars(
            select(AuditLog.action).where(
                AuditLog.entity_type == "PieceworkClaimSheet",
                AuditLog.entity_id == str(sheet.id),
                AuditLog.actor_user_id == user.id,
            )
        ).all()
    )
    if sheet.created_by == user.email or actions & {
        "CREATE",
        "UPDATE",
        "UPDATE_SHEET_ENTRY",
        "SUBMIT_TO_KSCL",
    }:
        _reject("lập phiếu")
    if stage == "kscl":
        return
    if "KSCL_APPROVE" in actions:
        _reject("thẩm tra phiếu")

    entry_ids = {ent.id for ent in sheet.entries}
    kcs_logs = db.scalars(
        select(AuditLog.after_json).where(
            AuditLog.entity_type == "PieceworkEntry",
            AuditLog.action == "KCS_VERIFY",
            AuditLog.actor_user_id == user.id,
        )
    ).all()
    if any(entry_ids & set((log or {}).get("entry_ids", [])) for log in kcs_logs):
        _reject("xác nhận KCS cho phiếu")


def _execute_batch_sheet_review(
    db: Session,
    *,
    payload: PieceworkBatchReviewIn,
    user: User,
    stage: Literal["kscl", "director"],
) -> PieceworkBatchReviewOut:
    """Validate and update a batch of piecework claim sheets in one atomic transaction."""
    note_clean = (payload.note or "").strip() or None
    if payload.decision == "return" and len(note_clean or "") < MIN_REASON_LENGTH:
        msg = (
            "Vui lòng nhập lý do trả lại để phân xưởng chỉnh sửa (tối thiểu 5 ký tự)."
            if stage == "kscl"
            else "Vui lòng nhập lý do trả lại phiếu để phân xưởng / KSCL rà soát (tối thiểu 5 ký tự)."
        )
        raise HTTPException(status_code=400, detail=msg)

    unique_ids = list(dict.fromkeys(payload.sheet_ids))
    loaded = db.scalars(
        select(PieceworkClaimSheet)
        .options(*_sheet_load_options())
        .where(PieceworkClaimSheet.id.in_(unique_ids))
    ).all()
    sheets_by_id = {s.id: s for s in loaded}
    missing_ids = [sid for sid in unique_ids if sid not in sheets_by_id]
    if missing_ids:
        raise HTTPException(
            status_code=404,
            detail=(
                "Không tìm thấy Phiếu bổ sung lương khoán: "
                + ", ".join(f"#{sid}" for sid in missing_ids)
                + "."
            ),
        )

    expected_status = "PENDING_KSCL" if stage == "kscl" else "PENDING_TECH_DIRECTOR"
    ordered_sheets = [sheets_by_id[sid] for sid in unique_ids]
    for sheet in ordered_sheets:
        if sheet.status != expected_status:
            detail = (
                f"Phiếu '{sheet.code}' đang ở trạng thái {sheet.status}, không ở bước chờ Phòng KSCL thẩm tra."
                if stage == "kscl"
                else f"Phiếu '{sheet.code}' đang ở trạng thái {sheet.status}, chưa ở bước chờ GĐKT phê duyệt."
            )
            raise HTTPException(status_code=400, detail=detail)
        if payload.decision == "approve":
            _ensure_independent_reviewer(db, sheet=sheet, user=user, stage=stage)

    actor_display = user.full_name
    now = datetime.now(UTC)

    try:
        for sheet in ordered_sheets:
            if stage == "kscl":
                if payload.decision == "approve":
                    sheet.status = "PENDING_TECH_DIRECTOR"
                    sheet.kscl_verified_by = actor_display
                    sheet.kscl_verified_at = now
                    sheet.kscl_note = note_clean
                    action_tag = "KSCL_APPROVE"
                else:
                    sheet.status = "RETURNED"
                    sheet.kscl_note = note_clean
                    sheet.approval_note = f"[KSCL trả lại] {note_clean}"
                    action_tag = "KSCL_RETURN"
                after_actor_key = "kscl_verified_by"
            else:
                if payload.decision == "approve":
                    sheet.status = "APPROVED"
                    sheet.approved_by = actor_display
                    sheet.approved_at = now
                    sheet.approval_note = note_clean
                    action_tag = "TECH_DIRECTOR_APPROVE"
                else:
                    sheet.status = "RETURNED"
                    sheet.kscl_verified_by = None
                    sheet.kscl_verified_at = None
                    sheet.approval_note = f"[GĐKT trả lại] {note_clean}"
                    action_tag = "TECH_DIRECTOR_RETURN"
                after_actor_key = "approved_by"

            record_audit_log(
                db,
                entity_type="PieceworkClaimSheet",
                entity_id=sheet.id,
                action=action_tag,
                actor=user,
                before_json={"status": expected_status},
                after_json={
                    "status": sheet.status,
                    after_actor_key: actor_display,
                    "note": note_clean,
                },
            )
        db.commit()
    except Exception:
        db.rollback()
        raise

    refreshed = db.scalars(
        select(PieceworkClaimSheet)
        .options(*_sheet_load_options())
        .where(PieceworkClaimSheet.id.in_(unique_ids))
    ).all()
    refreshed_by_id = {s.id: s for s in refreshed}
    out_sheets = [_serialize_sheet(refreshed_by_id[sid]) for sid in unique_ids]
    return PieceworkBatchReviewOut(updated_count=len(out_sheets), sheets=out_sheets)


@router.post("/sheets/batch-kscl-review", response_model=PieceworkBatchReviewOut)
def batch_kscl_review_piecework_claim_sheets(
    payload: PieceworkBatchReviewIn,
    user: Annotated[User, Depends(require_permission("piecework.verify_kscl"))],
    db: Annotated[Session, Depends(get_db)],
) -> PieceworkBatchReviewOut:
    return _execute_batch_sheet_review(db, payload=payload, user=user, stage="kscl")


@router.post("/sheets/batch-director-decision", response_model=PieceworkBatchReviewOut)
def batch_director_decide_piecework_claim_sheets(
    payload: PieceworkBatchReviewIn,
    user: Annotated[
        User, Depends(require_permission("piecework.approve_tech_director"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> PieceworkBatchReviewOut:
    return _execute_batch_sheet_review(db, payload=payload, user=user, stage="director")


@router.get("/sheets/{sheet_id}", response_model=PieceworkClaimSheetOut)
def get_piecework_claim_sheet(
    sheet_id: int,
    user: Annotated[User, Depends(require_permission("piecework.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> PieceworkClaimSheetOut:
    sheet = _load_sheet_full(db, sheet_id)
    _resolve_workshop_scope(user, sheet.workshop_unit_id)
    return _serialize_sheet(sheet)


@router.get(
    "/sheets/{sheet_id}/history",
    response_model=list[PieceworkSheetHistoryItemOut],
)
def get_piecework_claim_sheet_history(
    sheet_id: int,
    user: Annotated[User, Depends(require_permission("piecework.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[PieceworkSheetHistoryItemOut]:
    sheet = _load_sheet_full(db, sheet_id)
    _resolve_workshop_scope(user, sheet.workshop_unit_id)

    logs = list(
        db.scalars(
            select(AuditLog)
            .where(
                AuditLog.entity_type == "PieceworkClaimSheet",
                AuditLog.entity_id == str(sheet.id),
            )
            .order_by(AuditLog.id.desc())
            .limit(100)
        ).all()
    )
    user_ids = {log.actor_user_id for log in logs if log.actor_user_id is not None}
    actor_names: dict[int, str] = {}
    if user_ids:
        for u in db.scalars(select(User).where(User.id.in_(user_ids))).all():
            actor_names[u.id] = u.full_name

    return [
        PieceworkSheetHistoryItemOut(
            id=log.id,
            action=log.action,
            actor_email=log.actor_email,
            actor_name=(
                actor_names.get(log.actor_user_id)
                if log.actor_user_id is not None
                else None
            ),
            before_json=log.before_json,
            after_json=log.after_json,
            created_at=log.created_at,
        )
        for log in logs
    ]


@router.post(
    "/sheets",
    response_model=PieceworkClaimSheetOut,
    status_code=status.HTTP_201_CREATED,
)
def create_piecework_claim_sheet(
    payload: PieceworkClaimSheetCreate,
    user: Annotated[User, Depends(require_permission("piecework.create_edit_own"))],
    db: Annotated[Session, Depends(get_db)],
) -> PieceworkClaimSheetOut:
    ws = _enforce_workshop_write_scope(db, user, payload.workshop_unit_id)
    if payload.period_end < payload.period_start:
        raise HTTPException(
            status_code=400, detail="Ngày kết thúc kỳ không được nhỏ hơn ngày bắt đầu."
        )
    if not payload.entry_ids:
        raise HTTPException(
            status_code=400,
            detail="Phiếu tổng hợp phải chọn ít nhất 1 dòng đã được KCS xác nhận.",
        )

    entries = db.scalars(
        select(PieceworkEntry)
        .options(*_entry_load_options())
        .where(PieceworkEntry.id.in_(payload.entry_ids))
    ).all()
    if len(entries) != len(set(payload.entry_ids)):
        raise HTTPException(
            status_code=404, detail="Một số dòng được chọn không tồn tại."
        )

    for ent in entries:
        if ent.workshop_unit_id != ws.id:
            raise HTTPException(
                status_code=400,
                detail="Không thể gom dòng của phân xưởng khác vào cùng 1 phiếu.",
            )
        if ent.claim_sheet_id is not None:
            raise HTTPException(
                status_code=400,
                detail=f"Dòng #{ent.id} đã nằm trong phiếu khác.",
            )
        if not ent.kcs_verified:
            raise GuidedHTTPException(
                status_code=400,
                detail=(
                    f"Dòng '{ent.product.name}' (ngày {ent.entry_date}) chưa được KCS xác nhận hiện trường. "
                    "Chỉ gom các dòng đã có KCS xác nhận."
                ),
                code=PIECEWORK_KCS_REQUIRED,
            )

    code = _generate_sheet_code(db, ws, payload.period_end)
    default_title = (
        f"Phiếu bổ sung lương khoán ({payload.period_start.strftime('%d/%m/%Y')} – "
        f"{payload.period_end.strftime('%d/%m/%Y')}) — {ws.name}"
    )
    sheet = PieceworkClaimSheet(
        code=code,
        workshop_unit_id=ws.id,
        title=(payload.title or "").strip() or default_title,
        period_start=payload.period_start,
        period_end=payload.period_end,
        status="DRAFT",
        prepared_by=(payload.prepared_by or "").strip() or user.full_name,
        notes=(payload.notes or "").strip() or None,
        created_by=user.email,
    )
    db.add(sheet)
    db.flush()

    for ent in entries:
        ent.claim_sheet_id = sheet.id

    record_audit_log(
        db,
        entity_type="PieceworkClaimSheet",
        entity_id=sheet.id,
        action="CREATE",
        actor=user,
        after_json={
            "code": sheet.code,
            "workshop": ws.code,
            "entry_count": len(entries),
        },
    )
    db.commit()
    return _serialize_sheet(_load_sheet_full(db, sheet.id))


@router.patch("/sheets/{sheet_id}", response_model=PieceworkClaimSheetOut)
def update_piecework_claim_sheet(
    sheet_id: int,
    payload: PieceworkClaimSheetUpdate,
    user: Annotated[User, Depends(require_permission("piecework.create_edit_own"))],
    db: Annotated[Session, Depends(get_db)],
) -> PieceworkClaimSheetOut:
    sheet = _load_sheet_full(db, sheet_id)
    _enforce_workshop_write_scope(db, user, sheet.workshop_unit_id)

    if sheet.status not in ("DRAFT", "RETURNED"):
        raise HTTPException(
            status_code=400,
            detail=f"Phiếu đang ở trạng thái {sheet.status}, không thể chỉnh sửa.",
        )

    fields_set = payload.model_fields_set
    before_entry_ids = sorted(e.id for e in sheet.entries)
    before_sheet: dict[str, Any] = {
        "title": sheet.title,
        "period_start": sheet.period_start.isoformat(),
        "period_end": sheet.period_end.isoformat(),
        "prepared_by": sheet.prepared_by,
        "notes": sheet.notes,
        "entry_ids": before_entry_ids,
    }
    if "title" in fields_set and payload.title is not None:
        sheet.title = payload.title.strip() or sheet.title
    if "period_start" in fields_set and payload.period_start is not None:
        sheet.period_start = payload.period_start
    if "period_end" in fields_set and payload.period_end is not None:
        sheet.period_end = payload.period_end
    if sheet.period_end < sheet.period_start:
        raise HTTPException(
            status_code=400, detail="Ngày kết thúc kỳ không được nhỏ hơn ngày bắt đầu."
        )
    if "prepared_by" in fields_set and payload.prepared_by is not None:
        sheet.prepared_by = payload.prepared_by.strip()
    if "notes" in fields_set:
        sheet.notes = (payload.notes or "").strip() or None

    after_entry_ids = before_entry_ids
    if "entry_ids" in fields_set and payload.entry_ids is not None:
        if not payload.entry_ids:
            raise HTTPException(
                status_code=400, detail="Phiếu tổng hợp phải có ít nhất 1 dòng."
            )
        target_ids = set(payload.entry_ids)
        new_entries = db.scalars(
            select(PieceworkEntry)
            .options(*_entry_load_options())
            .where(PieceworkEntry.id.in_(target_ids))
        ).all()
        if len(new_entries) != len(target_ids):
            raise HTTPException(
                status_code=404, detail="Một số dòng được chọn không tồn tại."
            )
        for ent in new_entries:
            if ent.workshop_unit_id != sheet.workshop_unit_id:
                raise HTTPException(
                    status_code=400,
                    detail="Không thể gắn dòng của phân xưởng khác vào phiếu.",
                )
            if ent.claim_sheet_id not in (None, sheet.id):
                raise HTTPException(
                    status_code=400,
                    detail=f"Dòng #{ent.id} đã thuộc một phiếu khác.",
                )
            if ent.claim_sheet_id != sheet.id and not ent.kcs_verified:
                raise GuidedHTTPException(
                    status_code=400,
                    detail=f"Dòng #{ent.id} chưa được KCS xác nhận hiện trường.",
                    code=PIECEWORK_KCS_REQUIRED,
                )

        for old_ent in list(sheet.entries):
            if old_ent.id not in target_ids:
                old_ent.claim_sheet_id = None
        for ent in new_entries:
            ent.claim_sheet_id = sheet.id
        after_entry_ids = sorted(target_ids)

    after_sheet: dict[str, Any] = {
        "title": sheet.title,
        "period_start": sheet.period_start.isoformat(),
        "period_end": sheet.period_end.isoformat(),
        "prepared_by": sheet.prepared_by,
        "notes": sheet.notes,
        "entry_ids": after_entry_ids,
    }
    diff_before = {
        k: before_sheet[k] for k in before_sheet if before_sheet[k] != after_sheet[k]
    }
    diff_after = {
        k: after_sheet[k] for k in after_sheet if before_sheet[k] != after_sheet[k]
    }
    if diff_after:
        record_audit_log(
            db,
            entity_type="PieceworkClaimSheet",
            entity_id=sheet.id,
            action="UPDATE",
            actor=user,
            before_json=diff_before,
            after_json=diff_after,
        )

    db.commit()
    return _serialize_sheet(_load_sheet_full(db, sheet.id))


@router.delete("/sheets/{sheet_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_piecework_claim_sheet(
    sheet_id: int,
    user: Annotated[User, Depends(require_permission("piecework.create_edit_own"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    sheet = _load_sheet_full(db, sheet_id)
    _enforce_workshop_write_scope(db, user, sheet.workshop_unit_id)

    if sheet.status not in ("DRAFT", "RETURNED"):
        raise HTTPException(
            status_code=400,
            detail="Chỉ được hủy phiếu nháp hoặc phiếu trả lại (các dòng kê khai vẫn được giữ trong sổ ngày).",
        )

    for ent in sheet.entries:
        ent.claim_sheet_id = None

    record_audit_log(
        db,
        entity_type="PieceworkClaimSheet",
        entity_id=sheet.id,
        action="DELETE",
        actor=user,
        before_json={"code": sheet.code, "status": sheet.status},
    )
    db.delete(sheet)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/sheets/{sheet_id}/submit", response_model=PieceworkClaimSheetOut)
def submit_piecework_claim_sheet(
    sheet_id: int,
    payload: PieceworkSheetActionRequest,
    user: Annotated[User, Depends(require_permission("piecework.create_edit_own"))],
    db: Annotated[Session, Depends(get_db)],
) -> PieceworkClaimSheetOut:
    sheet = _load_sheet_full(db, sheet_id)
    _enforce_workshop_write_scope(db, user, sheet.workshop_unit_id)

    if sheet.status not in ("DRAFT", "RETURNED"):
        raise HTTPException(
            status_code=400,
            detail=f"Phiếu đang ở trạng thái {sheet.status}, không thể gửi trình duyệt.",
        )
    if not sheet.entries:
        raise HTTPException(
            status_code=400, detail="Phiếu chưa có dòng dữ liệu nào để trình duyệt."
        )

    for ent in sheet.entries:
        if not ent.kcs_verified:
            raise GuidedHTTPException(
                status_code=400,
                detail=f"Dòng '{ent.product.name}' (ngày {ent.entry_date}) chưa được KCS xác nhận.",
                code=PIECEWORK_KCS_REQUIRED,
            )
        _validate_entry_fields_for_kcs_or_submit(ent, require_unit_price=True)
        if ent.item_type == "SCRAP":
            ent.amount_vnd = calc_scrap_amount_vnd(
                ent.weight_kg, ent.stage_completion_pct, ent.unit_price_vnd
            )

    prev_status = sheet.status
    if (payload.actor_name or "").strip():
        sheet.prepared_by = payload.actor_name.strip()
    sheet.status = "PENDING_KSCL"
    sheet.submitted_at = datetime.now(UTC)
    sheet.kscl_verified_by = None
    sheet.kscl_verified_at = None
    sheet.approved_by = None
    sheet.approved_at = None

    record_audit_log(
        db,
        entity_type="PieceworkClaimSheet",
        entity_id=sheet.id,
        action="SUBMIT_TO_KSCL",
        actor=user,
        before_json={"status": prev_status},
        after_json={"status": sheet.status, "prepared_by": sheet.prepared_by},
    )
    db.commit()
    return _serialize_sheet(_load_sheet_full(db, sheet.id))


@router.post("/sheets/{sheet_id}/kscl-review", response_model=PieceworkClaimSheetOut)
def kscl_review_piecework_claim_sheet(
    sheet_id: int,
    decision: Annotated[str, Query(pattern="^(approve|return)$")],
    payload: PieceworkSheetActionRequest,
    user: Annotated[User, Depends(require_permission("piecework.verify_kscl"))],
    db: Annotated[Session, Depends(get_db)],
) -> PieceworkClaimSheetOut:
    sheet = _load_sheet_full(db, sheet_id)
    if sheet.status != "PENDING_KSCL":
        raise HTTPException(
            status_code=400,
            detail=f"Phiếu đang ở trạng thái {sheet.status}, không ở bước chờ Phòng KSCL thẩm tra.",
        )

    reviewer_name = user.full_name
    note_clean = (payload.note or "").strip() or None
    now = datetime.now(UTC)

    if decision == "approve":
        _ensure_independent_reviewer(db, sheet=sheet, user=user, stage="kscl")
        sheet.status = "PENDING_TECH_DIRECTOR"
        sheet.kscl_verified_by = reviewer_name
        sheet.kscl_verified_at = now
        sheet.kscl_note = note_clean
        action_tag = "KSCL_APPROVE"
    else:
        if len(note_clean or "") < MIN_REASON_LENGTH:
            raise HTTPException(
                status_code=400,
                detail="Vui lòng ghi rõ lý do trả lại để phân xưởng chỉnh sửa (tối thiểu 5 ký tự).",
            )
        sheet.status = "RETURNED"
        sheet.kscl_note = note_clean
        sheet.approval_note = f"[KSCL trả lại] {note_clean}"
        action_tag = "KSCL_RETURN"

    record_audit_log(
        db,
        entity_type="PieceworkClaimSheet",
        entity_id=sheet.id,
        action=action_tag,
        actor=user,
        before_json={"status": "PENDING_KSCL"},
        after_json={
            "status": sheet.status,
            "kscl_verified_by": reviewer_name,
            "note": note_clean,
        },
    )
    db.commit()
    return _serialize_sheet(_load_sheet_full(db, sheet.id))


@router.post(
    "/sheets/{sheet_id}/director-decision", response_model=PieceworkClaimSheetOut
)
def director_decide_piecework_claim_sheet(
    sheet_id: int,
    decision: Annotated[str, Query(pattern="^(approve|return)$")],
    payload: PieceworkSheetActionRequest,
    user: Annotated[
        User, Depends(require_permission("piecework.approve_tech_director"))
    ],
    db: Annotated[Session, Depends(get_db)],
) -> PieceworkClaimSheetOut:
    sheet = _load_sheet_full(db, sheet_id)
    if sheet.status != "PENDING_TECH_DIRECTOR":
        raise HTTPException(
            status_code=400,
            detail=f"Phiếu đang ở trạng thái {sheet.status}, chưa ở bước chờ GĐKT phê duyệt.",
        )

    approver_name = user.full_name
    note_clean = (payload.note or "").strip() or None
    now = datetime.now(UTC)

    if decision == "approve":
        _ensure_independent_reviewer(db, sheet=sheet, user=user, stage="director")
        sheet.status = "APPROVED"
        sheet.approved_by = approver_name
        sheet.approved_at = now
        sheet.approval_note = note_clean
        action_tag = "TECH_DIRECTOR_APPROVE"
    else:
        if len(note_clean or "") < MIN_REASON_LENGTH:
            raise HTTPException(
                status_code=400,
                detail="Vui lòng nhập lý do trả lại phiếu để phân xưởng / KSCL rà soát (tối thiểu 5 ký tự).",
            )
        sheet.status = "RETURNED"
        sheet.kscl_verified_by = None
        sheet.kscl_verified_at = None
        sheet.approval_note = f"[GĐKT trả lại] {note_clean}"
        action_tag = "TECH_DIRECTOR_RETURN"

    record_audit_log(
        db,
        entity_type="PieceworkClaimSheet",
        entity_id=sheet.id,
        action=action_tag,
        actor=user,
        before_json={"status": "PENDING_TECH_DIRECTOR"},
        after_json={
            "status": sheet.status,
            "approved_by": approver_name,
            "note": note_clean,
        },
    )
    db.commit()
    return _serialize_sheet(_load_sheet_full(db, sheet.id))


# ==============================================================================
# Xuất Excel (.xlsx) chuẩn 2 bảng Hình 1 (Hàng Hủy) & Hình 2 (Hàng Lỗi Xử lý)
# ==============================================================================
@router.get("/sheets/{sheet_id}/export.xlsx")
def export_piecework_claim_sheet_xlsx(
    sheet_id: int,
    user: Annotated[User, Depends(require_permission("piecework.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    sheet = _load_sheet_full(db, sheet_id)
    _resolve_workshop_scope(user, sheet.workshop_unit_id)

    sorted_entries = sorted(sheet.entries, key=lambda x: (x.entry_date, x.id))
    scrap_entries = [e for e in sorted_entries if e.item_type == "SCRAP"]
    rework_entries = [e for e in sorted_entries if e.item_type == "REWORK"]
    summary = _compute_sheet_summary(sorted_entries)

    wb = openpyxl.Workbook()
    thin = Side(border_style="thin", color="333333")
    border_all = Border(left=thin, right=thin, top=thin, bottom=thin)
    header_fill = PatternFill("solid", fgColor="EEF2FF")
    total_fill = PatternFill("solid", fgColor="F8FAFC")

    font_title = Font(name="Arial", size=13, bold=True)
    font_sub = Font(name="Arial", size=10, italic=True)
    font_th = Font(name="Arial", size=10, bold=True)
    font_td = Font(name="Arial", size=10)
    font_bold = Font(name="Arial", size=10, bold=True)

    # ------------------------------------------------------------------
    # Sheet 1: BẢNG KÊ HÀNG HỦY BỔ SUNG LƯƠNG KHOÁN & BÀN GIAO (Hình 1)
    # ------------------------------------------------------------------
    ws1 = wb.active
    ws1.title = "1. Hang huy bu luong"

    ws1.merge_cells("A1:J1")
    ws1["A1"] = (
        f"BẢNG THỐNG KÊ SẢN PHẨM HỦY TÍNH BÙ LƯƠNG KHOÁN & BÀN GIAO — {sheet.workshop_unit.name.upper()}"
    )
    ws1["A1"].font = font_title
    ws1["A1"].alignment = Alignment(horizontal="center", vertical="center")

    ws1.merge_cells("A2:J2")
    ws1["A2"] = (
        f"Mã phiếu: {sheet.code}   |   Kỳ: {sheet.period_start.strftime('%d/%m/%Y')} – "
        f"{sheet.period_end.strftime('%d/%m/%Y')}   |   Trạng thái: {sheet.status}"
    )
    ws1["A2"].font = font_sub
    ws1["A2"].alignment = Alignment(horizontal="center", vertical="center")

    headers_1 = [
        "STT",
        "Tên sản phẩm",
        "Mã sản phẩm",
        "Mác thép",
        "Nguyên nhân hủy",
        "Khối lượng",
        "% Công đoạn",
        "Nơi bàn giao",
        "Đơn giá",
        "Thành tiền",
    ]
    row_idx = 4
    for col_i, h_text in enumerate(headers_1, start=1):
        cell = ws1.cell(row=row_idx, column=col_i, value=h_text)
        cell.font = font_th
        cell.fill = header_fill
        cell.border = border_all
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    for idx, ent in enumerate(scrap_entries, start=1):
        row_idx += 1
        pct_str = (
            f"{ent.stage_completion_pct:g}%"
            if ent.stage_completion_pct is not None
            else ""
        )
        vals: list[Any] = [
            idx,
            ent.product.name,
            ent.piece_serial_code or "",
            ent.product.steel_grade,
            ent.cause_text,
            ent.weight_kg or 0,
            pct_str,
            ent.handover_destination,
            ent.unit_price_vnd or 0,
            ent.amount_vnd or 0,
        ]
        for col_i, val in enumerate(vals, start=1):
            c = ws1.cell(row=row_idx, column=col_i, value=val)
            c.font = font_td
            c.border = border_all
            if col_i in (1, 3, 4, 7, 8):
                c.alignment = Alignment(horizontal="center", vertical="center")
            elif col_i in (6, 9, 10):
                c.alignment = Alignment(horizontal="right", vertical="center")
                c.number_format = "#,##0.##" if col_i == 6 else "#,##0"
            else:
                c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)

    # Dòng Tổng cộng (khớp Hình 1)
    row_idx += 1
    ws1.merge_cells(start_row=row_idx, start_column=1, end_row=row_idx, end_column=5)
    for col_i in range(1, 11):
        c = ws1.cell(row=row_idx, column=col_i)
        c.border = border_all
        c.fill = total_fill
        c.font = font_bold
    ws1.cell(row=row_idx, column=1, value="Tổng:").alignment = Alignment(
        horizontal="center", vertical="center"
    )
    tot_w = ws1.cell(row=row_idx, column=6, value=summary.scrap_total_weight_kg)
    tot_w.alignment = Alignment(horizontal="right", vertical="center")
    tot_w.number_format = "#,##0.##"
    tot_amt = ws1.cell(row=row_idx, column=10, value=summary.scrap_total_amount_vnd)
    tot_amt.alignment = Alignment(horizontal="right", vertical="center")
    tot_amt.number_format = "#,##0"

    # 4 Chân chữ ký dưới cùng Hình 1
    sig_row = row_idx + 2
    ws1.cell(row=sig_row, column=2, value=sheet.workshop_unit.name).font = font_bold
    ws1.cell(row=sig_row, column=5, value="Người Kiểm tra (P.KSCL)").font = font_bold
    ws1.cell(row=sig_row, column=7, value="Nơi nhận bàn giao").font = font_bold
    ws1.cell(row=sig_row, column=9, value="Phê Duyệt (GĐKT)").font = font_bold

    ws1.cell(row=sig_row + 1, column=2, value=sheet.prepared_by or "").font = font_td
    ws1.cell(
        row=sig_row + 1,
        column=5,
        value=(
            f"Đã thẩm tra: {sheet.kscl_verified_by}"
            if sheet.kscl_verified_by
            else "(Chờ KSCL duyệt)"
        ),
    ).font = font_td
    ws1.cell(
        row=sig_row + 1, column=7, value="(Ký nhận thực tế khi giao phôi)"
    ).font = font_sub
    ws1.cell(
        row=sig_row + 1,
        column=9,
        value=(
            f"Đã phê duyệt: {sheet.approved_by}"
            if sheet.approved_by
            else "(Chờ GĐKT phê duyệt)"
        ),
    ).font = font_td

    widths_1 = [6, 22, 16, 12, 34, 12, 13, 15, 12, 15]
    for i, w in enumerate(widths_1, start=1):
        ws1.column_dimensions[get_column_letter(i)].width = w

    # ------------------------------------------------------------------
    # Sheet 2: TỔNG HỢP HÀNG LỖI XỬ LÝ PHÁT SINH (Hình 2)
    # ------------------------------------------------------------------
    ws2 = wb.create_sheet(title="2. Hang loi xu ly")
    ws2.merge_cells("A1:L1")
    ws2["A1"] = f"TỔNG HỢP HÀNG LỖI CHẤT LƯỢNG PHẢI XỬ LÝ — {sheet.workshop_unit.name.upper()}"
    ws2["A1"].font = font_title
    ws2["A1"].alignment = Alignment(horizontal="center", vertical="center")

    ws2.merge_cells("A2:L2")
    ws2["A2"] = (
        f"Mã phiếu: {sheet.code}   |   Kỳ: {sheet.period_start.strftime('%d/%m/%Y')} – "
        f"{sheet.period_end.strftime('%d/%m/%Y')}   |   Chốt tổng Số lượng & Giờ công chuyển P. Kế toán - Tiền lương"
    )
    ws2["A2"].font = font_sub
    ws2["A2"].alignment = Alignment(horizontal="center", vertical="center")

    headers_2 = [
        "STT",
        "Ngày tháng",
        "Tên sản phẩm",
        "Khách hàng",
        "Mác thép",
        "Số lượng",
        "Thời gian xử lý (giờ)",
        "Nguyên nhân",
        "Nơi bàn giao",
        "KCS",
        "Phân xưởng",
        "Ghi chú",
    ]
    r2 = 4
    for col_i, h_text in enumerate(headers_2, start=1):
        cell = ws2.cell(row=r2, column=col_i, value=h_text)
        cell.font = font_th
        cell.fill = header_fill
        cell.border = border_all
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    for idx, ent in enumerate(rework_entries, start=1):
        r2 += 1
        cust_name = ent.product.customer.name if ent.product.customer else ""
        vals2: list[Any] = [
            idx,
            ent.entry_date.strftime("%d/%m/%Y"),
            ent.product.name,
            cust_name,
            ent.product.steel_grade,
            ent.quantity,
            ent.rework_hours or 0,
            ent.cause_text,
            ent.handover_destination,
            ent.kcs_verified_by or ("Đã XN" if ent.kcs_verified else ""),
            ent.workshop_preparer_name or "",
            ent.note or "",
        ]
        for col_i, val in enumerate(vals2, start=1):
            c = ws2.cell(row=r2, column=col_i, value=val)
            c.font = font_td
            c.border = border_all
            if col_i in (1, 2, 5, 6, 9, 10, 11):
                c.alignment = Alignment(horizontal="center", vertical="center")
            elif col_i == 7:
                c.alignment = Alignment(horizontal="right", vertical="center")
                c.number_format = "#,##0.##"
            else:
                c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)

    r2 += 1
    ws2.merge_cells(start_row=r2, start_column=1, end_row=r2, end_column=5)
    for col_i in range(1, 13):
        c = ws2.cell(row=r2, column=col_i)
        c.border = border_all
        c.fill = total_fill
        c.font = font_bold
    ws2.cell(row=r2, column=1, value="Tổng cộng:").alignment = Alignment(
        horizontal="center", vertical="center"
    )
    tot_q = ws2.cell(row=r2, column=6, value=summary.rework_total_qty)
    tot_q.alignment = Alignment(horizontal="center", vertical="center")
    tot_h = ws2.cell(row=r2, column=7, value=summary.rework_total_hours)
    tot_h.alignment = Alignment(horizontal="right", vertical="center")
    tot_h.number_format = "#,##0.##"

    sig2 = r2 + 2
    ws2.cell(row=sig2, column=3, value=sheet.workshop_unit.name).font = font_bold
    ws2.cell(row=sig2, column=7, value="Người Kiểm tra (P.KSCL)").font = font_bold
    ws2.cell(row=sig2, column=10, value="Phê Duyệt (GĐKT)").font = font_bold
    ws2.cell(row=sig2 + 1, column=3, value=sheet.prepared_by or "").font = font_td
    ws2.cell(
        row=sig2 + 1,
        column=7,
        value=sheet.kscl_verified_by or "(Chờ KSCL duyệt)",
    ).font = font_td
    ws2.cell(
        row=sig2 + 1,
        column=10,
        value=sheet.approved_by or "(Chờ GĐKT phê duyệt)",
    ).font = font_td

    widths_2 = [6, 13, 22, 18, 12, 10, 16, 30, 16, 16, 16, 20]
    for i, w in enumerate(widths_2, start=1):
        ws2.column_dimensions[get_column_letter(i)].width = w

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)

    filename = f"{sheet.code}.xlsx"
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
