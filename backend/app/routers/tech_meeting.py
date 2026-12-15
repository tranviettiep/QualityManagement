from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import (
    CustomerComplaint,
    DailyReport,
    DefectTicket,
    DefectType,
    KnowledgeEntry,
    Product,
    RecommendationVersion,
    ReportDefectRow,
    ReportLine,
    User,
    WorkshopUnit,
)
from app.schemas import (
    ApproveTicketLessonRequest,
    CloseTicketRequest,
    CustomerComplaintCreate,
    CustomerComplaintOut,
    CustomerComplaintUpdate,
    DefectTicketCreate,
    DefectTicketDraftUpdate,
    DefectTicketOut,
    DefectTicketUpdate,
    ProductOut,
    RecommendationResultUpdate,
    RecommendationVersionCreate,
    RecommendationVersionOut,
)
from app.security import get_current_user, has_permission, require_permission
from app.services.audit import record_audit_log
from app.services.bm0403_service import calc_pct, compute_report_summary_stats
from app.services.db_locks import (
    LOCK_CUSTOMER_COMPLAINT_CODE,
    LOCK_DEFECT_TICKET_CODE,
    lock_code_sequence,
)
from app.services.drive_adapter import DriveAdapter, extract_google_drive_id, get_drive_adapter
from app.services.embedding_service import compute_text_embedding_with_model
from app.services.kb_service import create_lesson_card_entry
from app.services.pdf_exporter import render_closed_ticket_summary_pdf

router = APIRouter(prefix="/api/tech-meeting", tags=["tech-meeting-and-dashboard"])


def _ticket_query_options():
    return [
        selectinload(DefectTicket.product).selectinload(Product.customer),
        selectinload(DefectTicket.product).selectinload(Product.product_group),
        selectinload(DefectTicket.product).selectinload(Product.tech_versions),
        selectinload(DefectTicket.product).selectinload(Product.aliases),
        selectinload(DefectTicket.symptom_defect_type),
        selectinload(DefectTicket.workshop_unit),
        selectinload(DefectTicket.lesson_kb_entry),
        selectinload(DefectTicket.recommendations),
    ]


def _load_ticket(db: Session, ticket_id: int) -> DefectTicket:
    t = db.scalar(
        select(DefectTicket)
        .options(*_ticket_query_options())
        .where(DefectTicket.id == ticket_id)
    )
    if t is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Hồ sơ KPH.")
    return t


def _can_view_customer_data(db: Session, viewer: User) -> bool:
    return has_permission(db, viewer, "tech_meeting.view_complaints")


def _tickets_for_viewer(
    db: Session, viewer: User, tickets: list[DefectTicket]
) -> list[DefectTicketOut]:
    """Hồ sơ KPH xem chung toàn nhà máy; ẩn thông tin khách hàng với người không có quyền."""
    show_customer = _can_view_customer_data(db, viewer)
    result: list[DefectTicketOut] = []
    for ticket in tickets:
        out = DefectTicketOut.model_validate(ticket)
        if not show_customer:
            out.product.customer = None
            # Đường dẫn PDF tổng kết nằm trong thư mục mang tên khách hàng
            out.closed_report_drive_ref = None
            out.product.customer_id = None
            out.product.drive_folder_ref = None
            out.product.drive_subfolders_json = None
            if out.source_type == "CUSTOMER_COMPLAINT":
                # Ghi chú nguồn của hồ sơ này là nguyên văn phản ánh của khách
                out.source_note = None
                out.batch_or_po_ref = None
        result.append(out)
    return result


_CLOSING_STATUSES = ("PENDING_LESSON_APPROVAL", "CLOSED_EFFECTIVE", "CLOSED")


def _ensure_ticket_not_locked(db: Session, actor: User, ticket: DefectTicket) -> None:
    """Hồ sơ lãnh đạo đã duyệt đóng thì chỉ người có quyền duyệt mới sửa, xóa được."""
    if ticket.status in ("CLOSED_EFFECTIVE", "CLOSED") and not has_permission(
        db, actor, "tech_meeting.approve_lesson"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Hồ sơ {ticket.code} đã được duyệt đóng. Chỉ người có quyền duyệt bài học mới sửa hoặc xóa được.",
        )


# --- 1. Bảng Tổng Hợp Lỗi (Gom theo Sản phẩm + Loại lỗi, hỗ trợ bộ lọc) ---
@router.get("/aggregation")
def get_defect_aggregation_table(
    viewer: Annotated[User, Depends(require_permission("tech_meeting.view"))],
    db: Annotated[Session, Depends(get_db)],
    days: int = Query(default=30, ge=1, le=3650),
    all_time: bool = Query(default=False),
    date_from: date | None = None,
    date_to: date | None = None,
    product_id: int | None = None,
    defect_type_id: int | None = None,
    workshop_unit_id: int | None = None,
) -> list[dict[str, Any]]:
    show_customer = _can_view_customer_data(db, viewer)
    stmt = (
        select(ReportDefectRow)
        .join(ReportLine, ReportDefectRow.report_line_id == ReportLine.id)
        .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
        .options(
            selectinload(ReportDefectRow.report_line)
            .selectinload(ReportLine.daily_report)
            .selectinload(DailyReport.workshop_unit),
            selectinload(ReportDefectRow.report_line)
            .selectinload(ReportLine.product)
            .selectinload(Product.customer),
            selectinload(ReportDefectRow.rework_defect_type),
            selectinload(ReportDefectRow.scrap_defect_type),
            selectinload(ReportDefectRow.attachments),
        )
        .where(
            DailyReport.form_code == "BM.KTCN.04.03",
            ReportLine.is_100_pass.is_(False),
        )
    )

    if date_from is not None or date_to is not None:
        if date_from is not None:
            stmt = stmt.where(DailyReport.report_date >= date_from)
        if date_to is not None:
            stmt = stmt.where(DailyReport.report_date <= date_to)
    elif not all_time:
        cutoff = date.today() - timedelta(days=days)
        stmt = stmt.where(DailyReport.report_date >= cutoff)

    if product_id is not None:
        stmt = stmt.where(ReportLine.product_id == product_id)
    if workshop_unit_id is not None:
        stmt = stmt.where(DailyReport.workshop_unit_id == workshop_unit_id)
    if defect_type_id is not None:
        stmt = stmt.where(
            (ReportDefectRow.rework_defect_type_id == defect_type_id)
            | (ReportDefectRow.scrap_defect_type_id == defect_type_id)
        )

    rows = list(
        db.scalars(
            stmt.order_by(DailyReport.report_date.asc(), ReportDefectRow.id.asc())
        ).all()
    )

    open_tickets = list(
        db.scalars(
            select(DefectTicket)
            .options(selectinload(DefectTicket.recommendations))
            .where(DefectTicket.status != "CLOSED_EFFECTIVE")
        ).all()
    )
    ticket_map: dict[tuple[int, int], DefectTicket] = {
        (t.product_id, t.symptom_defect_type_id): t for t in open_tickets
    }

    buckets: dict[tuple[int, int], dict[str, Any]] = {}
    for r in rows:
        line = r.report_line
        rep = line.daily_report
        prod = line.product

        entries_to_record: list[tuple[DefectType, int, bool]] = []
        if r.rework_defect_type and r.rework_qty > 0:
            entries_to_record.append((r.rework_defect_type, r.rework_qty, False))
        if r.scrap_defect_type and r.scrap_qty > 0:
            entries_to_record.append((r.scrap_defect_type, r.scrap_qty, True))

        for dt, qty, is_scrap in entries_to_record:
            if defect_type_id is not None and dt.id != defect_type_id:
                continue
            key = (prod.id, dt.id)
            b = buckets.get(key)
            if b is None:
                linked_ticket = ticket_map.get(key)
                b = {
                    "product_id": prod.id,
                    "product_code": prod.code,
                    "product_name": prod.name,
                    "customer_name": prod.customer.name if (show_customer and prod.customer) else "",
                    "steel_grade": prod.steel_grade,
                    "defect_type_id": dt.id,
                    "defect_code": dt.code,
                    "defect_name": dt.name,
                    "workshops_seen": set(),
                    "daily_series": [],
                    "total_affected_qty": 0,
                    "total_scrap_qty": 0,
                    "photo_count": 0,
                    "alerts": {
                        "is_new": False,
                        "requested_nccn": False,
                        "no_improvement_streak": False,
                        "scrap_rising": False,
                    },
                    "ticket_id": linked_ticket.id if linked_ticket else None,
                    "ticket_code": linked_ticket.code if linked_ticket else None,
                    "ticket_status": linked_ticket.status if linked_ticket else None,
                    "latest_version_no": (
                        linked_ticket.recommendations[-1].version_no
                        if (linked_ticket and linked_ticket.recommendations)
                        else None
                    ),
                    "needs_hdcn_reissue": any(
                        rec.needs_hdcn_reissue and rec.hdcn_reissued_at is None
                        for rec in (linked_ticket.recommendations if linked_ticket else [])
                    ),
                }
                buckets[key] = b

            rate = float(calc_pct(qty, line.evaluated_qty))
            b["workshops_seen"].add(rep.workshop_unit.name if rep.workshop_unit else "")
            b["total_affected_qty"] += qty
            if is_scrap:
                b["total_scrap_qty"] += qty
            b["photo_count"] += len(r.attachments)
            b["daily_series"].append(
                {
                    "date": rep.report_date.isoformat(),
                    "workshop": rep.workshop_unit.name if rep.workshop_unit else "",
                    "evaluated_qty": line.evaluated_qty,
                    "qty": qty,
                    "rate_pct": rate,
                    "is_scrap": is_scrap,
                    "trend": r.trend_vs_previous,
                }
            )
            if r.handling_mode == "REQUEST_NCCN":
                b["alerts"]["requested_nccn"] = True
            if r.trend_vs_previous == "FIRST_TIME":
                b["alerts"]["is_new"] = True
            if r.trend_vs_previous in ("NO_CHANGE", "WORSE"):
                b["alerts"]["no_improvement_streak"] = True

    result: list[dict[str, Any]] = []
    for b in buckets.values():
        b["workshops_seen"] = sorted(w for w in b["workshops_seen"] if w)
        series = b["daily_series"]
        if len(series) == 1:
            b["alerts"]["is_new"] = True
        scrap_pts = [pt["rate_pct"] for pt in series if pt["is_scrap"]]
        if len(scrap_pts) >= 2 and scrap_pts[-1] > scrap_pts[-2]:
            b["alerts"]["scrap_rising"] = True
        elif b["total_scrap_qty"] > 0:
            b["alerts"]["scrap_rising"] = True
        b["latest_rate_pct"] = series[-1]["rate_pct"] if series else 0.0
        b["latest_date"] = series[-1]["date"] if series else None
        b["alert_score"] = int(b["alerts"]["is_new"]) + int(
            b["alerts"]["no_improvement_streak"]
        )
        result.append(b)

    result.sort(
        key=lambda x: (
            x["latest_date"] or "",
            x["alert_score"],
            x["latest_rate_pct"],
            x["total_affected_qty"],
        ),
        reverse=True,
    )
    return result


# --- 2. Màn hình Chương trình Họp Công nghệ (Chiều hôm qua + Ca đêm Đúc 1 sáng nay) ---
@router.get("/agenda")
def get_afternoon_meeting_agenda(
    viewer: Annotated[User, Depends(require_permission("tech_meeting.view"))],
    db: Annotated[Session, Depends(get_db)],
    meeting_date: date | None = None,
) -> dict[str, Any]:
    """
    Câu 59: Họp Công nghệ ngày D gom:
    - Báo cáo BM.KTCN.04.03 hôm qua (D - 1) của NL1, GCCK, Hoàn thiện (kể cả trong ngày D nếu nộp sớm)
    - Báo cáo BM.KTCN.04.02 ca đêm Đúc 1 nộp lúc 5h–6h sáng nay (lưu ngày bắt đầu ca D - 1)
    - Các Hồ sơ KPH đang mở & danh sách nhắc ban hành lại HDCN.
    """
    m_date = meeting_date or date.today()
    prev_date = m_date - timedelta(days=1)
    can_view_all_reports = has_permission(db, viewer, "reports.view_all")

    eval_reports = list(
        db.scalars(
            select(DailyReport)
            .options(
                selectinload(DailyReport.workshop_unit),
                selectinload(DailyReport.lines)
                .selectinload(ReportLine.product)
                .selectinload(Product.customer),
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
                DailyReport.report_date.in_([prev_date, m_date]),
            )
            .order_by(DailyReport.report_date.desc(), DailyReport.id.desc())
        ).all()
    )

    duc1_reports = list(
        db.scalars(
            select(DailyReport)
            .options(
                selectinload(DailyReport.workshop_unit),
                selectinload(DailyReport.lines).selectinload(ReportLine.product),
            )
            .where(
                DailyReport.form_code == "BM.KTCN.04.02",
                DailyReport.report_date.in_([prev_date, m_date]),
            )
            .order_by(DailyReport.report_date.desc(), DailyReport.id.desc())
        ).all()
    )

    eval_items: list[dict[str, Any]] = []
    for rep in eval_reports:
        for line in rep.lines:
            if line.is_100_pass:
                continue
            for r in line.defect_rows:
                eval_items.append(
                    {
                        "report_id": rep.id,
                        "report_date": rep.report_date.isoformat(),
                        "workshop_name": rep.workshop_unit.name if rep.workshop_unit else "",
                        "album_share_token": (
                            rep.album_share_token
                            if can_view_all_reports
                            or rep.workshop_unit_id == viewer.workshop_unit_id
                            else None
                        ),
                        "product_id": line.product_id,
                        "product_code": line.product.code if line.product else "",
                        "product_name": line.product.name if line.product else "",
                        "steel_grade": line.product.steel_grade if line.product else "",
                        "evaluated_qty": line.evaluated_qty,
                        "rework_qty": r.rework_qty,
                        "rework_defect_id": r.rework_defect_type_id,
                        "rework_defect_name": (
                            r.rework_defect_type.name if r.rework_defect_type else None
                        ),
                        "scrap_qty": r.scrap_qty,
                        "scrap_defect_id": r.scrap_defect_type_id,
                        "scrap_defect_name": (
                            r.scrap_defect_type.name if r.scrap_defect_type else None
                        ),
                        "handling_mode": r.handling_mode,
                        "trend_vs_previous": r.trend_vs_previous,
                        "photo_count": len(r.attachments),
                    }
                )

    duc1_highlights: list[dict[str, Any]] = []
    for rep in duc1_reports:
        for line in rep.lines:
            if line.has_spec_violation or line.anomaly_note:
                duc1_highlights.append(
                    {
                        "report_id": rep.id,
                        "report_date": rep.report_date.isoformat(),
                        "shift_label": rep.shift_label,
                        "product_code": line.product.code if line.product else "",
                        "product_name": line.product.name if line.product else "",
                        "cast_qty_text": line.cast_qty_text,
                        "cast_total_pcs": line.cast_total_pcs,
                        "vacuum_actual_min_kgcm2": line.vacuum_actual_min_kgcm2,
                        "vacuum_actual_max_kgcm2": line.vacuum_actual_max_kgcm2,
                        "pour_temp_actual_c": line.pour_temp_actual_c,
                        "pour_speed_actual_kgs": line.pour_speed_actual_kgs,
                        "violation_flags": line.violation_flags_json,
                        "anomaly_note": line.anomaly_note,
                    }
                )

    open_tickets = list(
        db.scalars(
            select(DefectTicket)
            .options(*_ticket_query_options())
            .where(DefectTicket.status != "CLOSED_EFFECTIVE")
            .order_by(DefectTicket.updated_at.desc())
        ).all()
    )

    pending_hdcn = [
        {
            "rec_id": rec.id,
            "ticket_id": t.id,
            "ticket_code": t.code,
            "product_code": t.product.code if t.product else "",
            "product_name": t.product.name if t.product else "",
            "version_no": rec.version_no,
            "meeting_date": rec.meeting_date.isoformat(),
            "process_change_summary": rec.process_change_summary,
        }
        for t in open_tickets
        for rec in t.recommendations
        if rec.needs_hdcn_reissue and rec.hdcn_reissued_at is None
    ]

    return {
        "meeting_date": m_date.isoformat(),
        "yesterday_date": prev_date.isoformat(),
        "yesterday_eval_defects": eval_items,
        "morning_duc1_anomalies": duc1_highlights,
        "open_tickets": _tickets_for_viewer(db, viewer, open_tickets),
        "pending_hdcn_reissues": pending_hdcn,
    }


# --- 3. Vấn đề Công nghệ 3 Lớp & Phương án Phiên bản v1, v2... ---
@router.get("/tickets", response_model=list[DefectTicketOut])
def list_defect_tickets(
    viewer: Annotated[User, Depends(require_permission("tech_meeting.view"))],
    db: Annotated[Session, Depends(get_db)],
    status_filter: str | None = None,
) -> list[DefectTicketOut]:
    stmt = (
        select(DefectTicket)
        .options(*_ticket_query_options())
        .order_by(DefectTicket.id.desc())
    )
    if status_filter:
        stmt = stmt.where(DefectTicket.status == status_filter)
    return _tickets_for_viewer(db, viewer, list(db.scalars(stmt).all()))


@router.get("/tickets/{ticket_id}", response_model=DefectTicketOut)
def get_defect_ticket(
    ticket_id: int,
    viewer: Annotated[User, Depends(require_permission("tech_meeting.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> DefectTicketOut:
    return _tickets_for_viewer(db, viewer, [_load_ticket(db, ticket_id)])[0]


@router.post(
    "/tickets", response_model=DefectTicketOut, status_code=status.HTTP_201_CREATED
)
def open_or_get_defect_ticket(
    payload: DefectTicketCreate,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> DefectTicket:
    # Khóa trước khi kiểm tra hồ sơ đã có & sinh mã: 2 người bấm cùng lúc không bị trùng mã KPH
    lock_code_sequence(db, LOCK_DEFECT_TICKET_CODE)

    complaint: CustomerComplaint | None = None
    if payload.complaint_id is not None:
        complaint = db.get(CustomerComplaint, payload.complaint_id, populate_existing=True)
        if complaint is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy phiếu Khiếu nại khách hàng.")
        if complaint.ticket_id is not None and not payload.force_new:
            return _load_ticket(db, complaint.ticket_id)

    # Nếu bấm từ Bảng tổng hợp lỗi nội bộ (không ép tạo mới) và đã có Hồ sơ KPH đang mở thì trả về luôn
    if not payload.force_new and payload.source_type == "INTERNAL" and complaint is None:
        existing = db.scalar(
            select(DefectTicket).where(
                DefectTicket.product_id == payload.product_id,
                DefectTicket.symptom_defect_type_id == payload.symptom_defect_type_id,
                DefectTicket.status != "CLOSED_EFFECTIVE",
            )
        )
        if existing is not None:
            return _load_ticket(db, existing.id)

    prod = db.get(Product, payload.product_id)
    dt = db.get(DefectType, payload.symptom_defect_type_id)
    if prod is None or dt is None:
        raise HTTPException(status_code=404, detail="Sản phẩm hoặc Loại lỗi không tồn tại.")

    seq = (db.scalar(select(DefectTicket.id).order_by(DefectTicket.id.desc()).limit(1)) or 0) + 1
    year = date.today().year
    code = f"KPH-{year}-{seq:03d}"
    while db.scalar(select(DefectTicket.id).where(DefectTicket.code == code)) is not None:
        seq += 1
        code = f"KPH-{year}-{seq:03d}"

    matching_rows = list(
        db.scalars(
            select(ReportDefectRow)
            .join(ReportLine, ReportDefectRow.report_line_id == ReportLine.id)
            .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
            .options(
                selectinload(ReportDefectRow.report_line)
                .selectinload(ReportLine.daily_report)
                .selectinload(DailyReport.workshop_unit)
            )
            .where(
                DailyReport.form_code == "BM.KTCN.04.03",
                ReportLine.product_id == prod.id,
                (ReportDefectRow.rework_defect_type_id == dt.id)
                | (ReportDefectRow.scrap_defect_type_id == dt.id),
            )
            .order_by(DailyReport.report_date.asc(), ReportDefectRow.id.asc())
        ).all()
    )

    eff_source_type = (
        "CUSTOMER_COMPLAINT" if complaint is not None else (payload.source_type or "INTERNAL")
    )
    eff_ws_id = payload.workshop_unit_id
    eff_batch = payload.batch_or_po_ref.strip() if payload.batch_or_po_ref else None
    auto_qty = payload.affected_qty
    eff_note = payload.source_note.strip() if payload.source_note else None

    if complaint is not None:
        if auto_qty is None:
            auto_qty = complaint.complaint_qty
        if not eff_batch:
            eff_batch = f"Phiếu {complaint.code} ({complaint.received_date.strftime('%d/%m/%Y')})"
        if not eff_note:
            eff_note = complaint.feedback_content
    elif eff_source_type == "INTERNAL" and matching_rows:
        total_rw = sum(
            mr.rework_qty if mr.rework_defect_type_id == dt.id else 0 for mr in matching_rows
        )
        total_sc = sum(
            mr.scrap_qty if mr.scrap_defect_type_id == dt.id else 0 for mr in matching_rows
        )
        if auto_qty is None:
            auto_qty = total_rw + total_sc
        if eff_ws_id is None:
            latest_rep = matching_rows[-1].report_line.daily_report
            eff_ws_id = latest_rep.workshop_unit_id
        if not eff_batch:
            heats: list[str] = []
            for mr in matching_rows:
                hc = (mr.report_line.heat_code or "").strip()
                if hc and hc not in heats:
                    heats.append(hc)
            if heats:
                eff_batch = ", ".join(heats)[:118]
        if not eff_note:
            dates = sorted(
                {mr.report_line.daily_report.report_date.strftime("%d/%m/%Y") for mr in matching_rows}
            )
            ws_names = sorted(
                {
                    mr.report_line.daily_report.workshop_unit.name
                    for mr in matching_rows
                    if mr.report_line.daily_report.workshop_unit
                }
            )
            date_span = (
                dates[0] if len(dates) == 1 else f"{dates[0]} → {dates[-1]} ({len(dates)} ngày)"
            )
            ws_label = ", ".join(ws_names) if ws_names else "Phân xưởng đánh giá"
            row_notes: list[str] = []
            for mr in matching_rows:
                rn = (mr.note or "").strip()
                if rn and rn not in row_notes:
                    row_notes.append(rn)
            summary_parts = [
                f"Kế thừa từ Bảng tổng hợp lỗi ({date_span} tại {ws_label}): "
                f"Tổng lỗi {total_rw + total_sc} SP (Sửa {total_rw} SP, Hỏng {total_sc} SP)."
            ]
            if row_notes:
                summary_parts.append("Ghi chú xưởng: " + "; ".join(row_notes[:4]))
            eff_note = "\n".join(summary_parts)

    ticket = DefectTicket(
        code=code,
        product_id=prod.id,
        symptom_defect_type_id=dt.id,
        source_type=eff_source_type,
        workshop_unit_id=eff_ws_id,
        batch_or_po_ref=eff_batch[:120] if eff_batch else None,
        affected_qty=auto_qty,
        source_note=eff_note,
        status="OPEN",
        created_by=actor.email,
    )
    db.add(ticket)
    db.flush()

    if complaint is not None:
        complaint.ticket_id = ticket.id
    elif eff_source_type == "INTERNAL":
        for mr in matching_rows:
            if mr.ticket_id is None:
                mr.ticket_id = ticket.id

    record_audit_log(
        db,
        entity_type="DEFECT_TICKET",
        entity_id=ticket.id,
        action="OPEN_TICKET",
        actor=actor,
        after_json={
            "code": code,
            "product": prod.code,
            "defect": dt.code,
            "source_type": ticket.source_type,
            "complaint_id": complaint.id if complaint else None,
        },
    )
    db.commit()
    return _load_ticket(db, ticket.id)


@router.delete("/tickets/{ticket_id}")
def delete_defect_ticket(
    ticket_id: int,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_not_locked(db, actor, ticket)
    code = ticket.code

    for mr in list(
        db.scalars(
            select(ReportDefectRow).where(ReportDefectRow.ticket_id == ticket.id)
        ).all()
    ):
        mr.ticket_id = None

    for comp in list(
        db.scalars(
            select(CustomerComplaint).where(CustomerComplaint.ticket_id == ticket.id)
        ).all()
    ):
        comp.ticket_id = None

    if ticket.lesson_kb_entry_id is not None:
        kb_entry = db.get(KnowledgeEntry, ticket.lesson_kb_entry_id)
        ticket.lesson_kb_entry_id = None
        db.flush()
        if kb_entry is not None and kb_entry.sync_status == "NEEDS_REVIEW":
            db.delete(kb_entry)

    record_audit_log(
        db,
        entity_type="DEFECT_TICKET",
        entity_id=ticket_id,
        action="DELETE_TICKET",
        actor=actor,
        before_json={"code": code, "status": ticket.status},
    )
    db.delete(ticket)
    db.commit()
    return {"deleted_id": ticket_id, "code": code}


# --- 3b. Sổ Khiếu nại khách hàng tối giản & Kế thừa sang Bước 1 Hồ sơ KPH ---
def _complaint_query_options():
    return [
        selectinload(CustomerComplaint.product).selectinload(Product.customer),
        selectinload(CustomerComplaint.product).selectinload(Product.product_group),
        selectinload(CustomerComplaint.product).selectinload(Product.tech_versions),
        selectinload(CustomerComplaint.product).selectinload(Product.aliases),
        selectinload(CustomerComplaint.defect_type),
        selectinload(CustomerComplaint.ticket),
    ]


def _serialize_complaint(c: CustomerComplaint) -> CustomerComplaintOut:
    return CustomerComplaintOut(
        id=c.id,
        code=c.code,
        received_date=c.received_date,
        product_id=c.product_id,
        product=ProductOut.model_validate(c.product),
        defect_type_id=c.defect_type_id,
        defect_type=c.defect_type,
        complaint_qty=c.complaint_qty,
        feedback_content=c.feedback_content,
        ticket_id=c.ticket_id,
        ticket_code=c.ticket.code if c.ticket else None,
        ticket_status=c.ticket.status if c.ticket else None,
        created_by=c.created_by,
        created_at=c.created_at,
        updated_at=c.updated_at,
    )


def _load_complaint(db: Session, complaint_id: int) -> CustomerComplaint:
    c = db.scalar(
        select(CustomerComplaint)
        .options(*_complaint_query_options())
        .where(CustomerComplaint.id == complaint_id)
    )
    if c is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiếu Khiếu nại khách hàng.")
    return c


@router.get("/complaints", response_model=list[CustomerComplaintOut])
def list_customer_complaints(
    _: Annotated[User, Depends(require_permission("tech_meeting.view_complaints"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[CustomerComplaintOut]:
    items = list(
        db.scalars(
            select(CustomerComplaint)
            .options(*_complaint_query_options())
            .order_by(CustomerComplaint.received_date.desc(), CustomerComplaint.id.desc())
        ).all()
    )
    return [_serialize_complaint(c) for c in items]


def _clean_feedback_content(raw: str) -> str:
    content = raw.strip()
    if not content:
        raise HTTPException(
            status_code=400, detail="Vui lòng nhập Nội dung phản ánh của khách hàng."
        )
    return content


def _ensure_complaints_view_access(db: Session, actor: User) -> None:
    if not has_permission(db, actor, "tech_meeting.view_complaints"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản không có quyền xem hoặc thao tác Khiếu nại khách hàng.",
        )


@router.post(
    "/complaints",
    response_model=CustomerComplaintOut,
    status_code=status.HTTP_201_CREATED,
)
def create_customer_complaint(
    payload: CustomerComplaintCreate,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> CustomerComplaintOut:
    _ensure_complaints_view_access(db, actor)
    prod = db.get(Product, payload.product_id)
    dt = db.get(DefectType, payload.defect_type_id)
    if prod is None or dt is None:
        raise HTTPException(status_code=404, detail="Sản phẩm hoặc Loại lỗi không tồn tại.")
    feedback_content = _clean_feedback_content(payload.feedback_content)

    lock_code_sequence(db, LOCK_CUSTOMER_COMPLAINT_CODE)
    seq = (
        db.scalar(select(CustomerComplaint.id).order_by(CustomerComplaint.id.desc()).limit(1))
        or 0
    ) + 1
    year = payload.received_date.year
    code = f"KN-{year}-{seq:03d}"
    while db.scalar(select(CustomerComplaint.id).where(CustomerComplaint.code == code)) is not None:
        seq += 1
        code = f"KN-{year}-{seq:03d}"

    comp = CustomerComplaint(
        code=code,
        received_date=payload.received_date,
        product_id=prod.id,
        defect_type_id=dt.id,
        complaint_qty=payload.complaint_qty,
        feedback_content=feedback_content,
        created_by=actor.email,
    )
    db.add(comp)
    db.flush()

    record_audit_log(
        db,
        entity_type="CUSTOMER_COMPLAINT",
        entity_id=comp.id,
        action="CREATE_COMPLAINT",
        actor=actor,
        after_json={"code": code, "product": prod.code, "defect": dt.code},
    )
    db.commit()
    return _serialize_complaint(_load_complaint(db, comp.id))


@router.put("/complaints/{complaint_id}", response_model=CustomerComplaintOut)
def update_customer_complaint(
    complaint_id: int,
    payload: CustomerComplaintUpdate,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> CustomerComplaintOut:
    _ensure_complaints_view_access(db, actor)
    comp = _load_complaint(db, complaint_id)
    if payload.received_date is not None:
        comp.received_date = payload.received_date
    if payload.product_id is not None:
        if db.get(Product, payload.product_id) is None:
            raise HTTPException(status_code=404, detail="Sản phẩm không tồn tại.")
        comp.product_id = payload.product_id
    if payload.defect_type_id is not None:
        if db.get(DefectType, payload.defect_type_id) is None:
            raise HTTPException(status_code=404, detail="Loại lỗi không tồn tại.")
        comp.defect_type_id = payload.defect_type_id
    if "complaint_qty" in payload.model_fields_set:
        comp.complaint_qty = payload.complaint_qty
    if payload.feedback_content is not None:
        comp.feedback_content = _clean_feedback_content(payload.feedback_content)

    record_audit_log(
        db,
        entity_type="CUSTOMER_COMPLAINT",
        entity_id=comp.id,
        action="UPDATE_COMPLAINT",
        actor=actor,
        after_json={"code": comp.code, "complaint_qty": comp.complaint_qty},
    )
    db.commit()
    return _serialize_complaint(_load_complaint(db, comp.id))


@router.delete("/complaints/{complaint_id}")
def delete_customer_complaint(
    complaint_id: int,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    _ensure_complaints_view_access(db, actor)
    comp = _load_complaint(db, complaint_id)
    code = comp.code
    record_audit_log(
        db,
        entity_type="CUSTOMER_COMPLAINT",
        entity_id=complaint_id,
        action="DELETE_COMPLAINT",
        actor=actor,
        before_json={"code": code},
    )
    db.delete(comp)
    db.commit()
    return {"deleted_id": complaint_id, "code": code}


@router.post("/complaints/{complaint_id}/open-ticket", response_model=DefectTicketOut)
def open_ticket_from_complaint(
    complaint_id: int,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> DefectTicket:
    _ensure_complaints_view_access(db, actor)
    comp = _load_complaint(db, complaint_id)
    if comp.ticket_id is not None:
        return _load_ticket(db, comp.ticket_id)
    return open_or_get_defect_ticket(
        payload=DefectTicketCreate(
            product_id=comp.product_id,
            symptom_defect_type_id=comp.defect_type_id,
            source_type="CUSTOMER_COMPLAINT",
            complaint_id=comp.id,
        ),
        actor=actor,
        db=db,
    )


@router.put("/tickets/{ticket_id}", response_model=DefectTicketOut)
def update_defect_ticket_layers(
    ticket_id: int,
    payload: DefectTicketUpdate,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> DefectTicket:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_not_locked(db, actor, ticket)
    if payload.status in _CLOSING_STATUSES and payload.status != ticket.status:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Không thể đóng Hồ sơ KPH bằng cách sửa trạng thái. Hãy lập Báo cáo tổng kết (Bước 5) rồi trình lãnh đạo duyệt bài học (Bước 6).",
        )
    if payload.source_type is not None:
        ticket.source_type = payload.source_type
    if "workshop_unit_id" in payload.model_fields_set:
        ticket.workshop_unit_id = payload.workshop_unit_id
    if payload.batch_or_po_ref is not None:
        ticket.batch_or_po_ref = payload.batch_or_po_ref.strip() or None
    if "affected_qty" in payload.model_fields_set:
        ticket.affected_qty = payload.affected_qty
    if payload.source_note is not None:
        ticket.source_note = payload.source_note.strip() or None
    if payload.metallurgical_defect_class is not None:
        ticket.metallurgical_defect_class = payload.metallurgical_defect_class.strip() or None
    if payload.interview_facts_json is not None:
        ticket.interview_facts_json = payload.interview_facts_json
    if payload.verified_root_cause is not None:
        ticket.verified_root_cause = payload.verified_root_cause.strip() or None
    if payload.horizontal_check_note is not None:
        ticket.horizontal_check_note = payload.horizontal_check_note.strip() or None
    if payload.status is not None:
        ticket.status = payload.status

    record_audit_log(
        db,
        entity_type="DEFECT_TICKET",
        entity_id=ticket.id,
        action="UPDATE_KPH_CONTEXT",
        actor=actor,
        after_json={
            "source_type": ticket.source_type,
            "metallurgical_defect_class": ticket.metallurgical_defect_class,
            "verified_root_cause": ticket.verified_root_cause,
            "horizontal_check_note": ticket.horizontal_check_note,
            "status": ticket.status,
        },
    )
    db.commit()
    return _load_ticket(db, ticket.id)


@router.get("/tickets/{ticket_id}/ai-brief")
def get_defect_ticket_ai_brief(
    ticket_id: int,
    _: Annotated[User, Depends(require_permission("tech_meeting.view_complaints"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """
    Bước 2a: Xuất Hồ sơ Tóm tắt Vấn đề (Markdown, 0 tốn phí API) để kỹ sư NCCN copy sang
    Antigravity / Claude trên máy local, tham chiếu trực tiếp thư mục Google Drive của sản phẩm.
    """
    ticket = _load_ticket(db, ticket_id)
    prod = ticket.product
    dt = ticket.symptom_defect_type
    cust_name = prod.customer.name if prod.customer else "Chưa gắn KH"
    cust_folder = (
        prod.customer.drive_folder_name
        if prod.customer and prod.customer.drive_folder_name
        else cust_name
    )
    drive_folder_path = prod.drive_folder_ref or f"{cust_folder}/{prod.code} - {prod.name}"

    recent_eval_rows = list(
        db.scalars(
            select(ReportDefectRow)
            .join(ReportLine, ReportDefectRow.report_line_id == ReportLine.id)
            .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
            .options(
                selectinload(ReportDefectRow.report_line)
                .selectinload(ReportLine.daily_report)
                .selectinload(DailyReport.workshop_unit)
            )
            .where(
                DailyReport.form_code == "BM.KTCN.04.03",
                ReportLine.product_id == prod.id,
                (ReportDefectRow.rework_defect_type_id == dt.id)
                | (ReportDefectRow.scrap_defect_type_id == dt.id),
            )
            .order_by(DailyReport.report_date.desc(), ReportDefectRow.id.desc())
            .limit(15)
        ).all()
    )

    recent_duc1_lines = list(
        db.scalars(
            select(ReportLine)
            .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
            .options(selectinload(ReportLine.daily_report))
            .where(
                DailyReport.form_code == "BM.KTCN.04.02",
                ReportLine.product_id == prod.id,
            )
            .order_by(DailyReport.report_date.desc(), ReportLine.id.desc())
            .limit(10)
        ).all()
    )

    vac_range = (
        f"-{prod.vacuum_min_kgcm2:g} đến -{prod.vacuum_max_kgcm2:g} kg/cm²"
        if prod.vacuum_min_kgcm2 is not None and prod.vacuum_max_kgcm2 is not None
        else "Xem trong HDCN"
    )
    temp_range = (
        f"{prod.pour_temp_min_c:g}–{prod.pour_temp_max_c:g} °C"
        if prod.pour_temp_min_c is not None and prod.pour_temp_max_c is not None
        else "Xem trong HDCN"
    )
    speed_range = (
        f"{prod.pour_speed_min_kgs:g}–{prod.pour_speed_max_kgs:g} kg/s"
        if prod.pour_speed_min_kgs is not None and prod.pour_speed_max_kgs is not None
        else "Xem trong HDCN"
    )

    eval_md_lines: list[str] = []
    for r in recent_eval_rows:
        line = r.report_line
        rep = line.daily_report
        ws_name = rep.workshop_unit.name if rep.workshop_unit else "Xưởng"
        rw_q = r.rework_qty if r.rework_defect_type_id == dt.id else 0
        sc_q = r.scrap_qty if r.scrap_defect_type_id == dt.id else 0
        rate = float(calc_pct(rw_q + sc_q, line.evaluated_qty))
        note_part = f" | Ghi chú: {r.note}" if r.note else ""
        eval_md_lines.append(
            f"- {rep.report_date.isoformat()} [{ws_name}]: Đánh giá {line.evaluated_qty} sp -> "
            f"Sửa {rw_q}, Hủy {sc_q} ({rate:.1f}%){note_part}"
        )

    duc1_md_lines: list[str] = []
    for dl in recent_duc1_lines:
        rep = dl.daily_report
        vac_txt = (
            f"-{dl.vacuum_actual_min_kgcm2:g}..-{dl.vacuum_actual_max_kgcm2:g}"
            if dl.vacuum_actual_min_kgcm2 is not None and dl.vacuum_actual_max_kgcm2 is not None
            else "—"
        )
        temp_txt = f"{dl.pour_temp_actual_c:g}°C" if dl.pour_temp_actual_c is not None else "—"
        spd_txt = f"{dl.pour_speed_actual_kgs:g} kg/s" if dl.pour_speed_actual_kgs is not None else "—"
        flag_txt = " [VI PHẠM THÔNG SỐ]" if dl.has_spec_violation else ""
        anom_txt = f" | Bất thường: {dl.anomaly_note}" if dl.anomaly_note else ""
        duc1_md_lines.append(
            f"- {rep.report_date.isoformat()} ({rep.shift_label}): Đúc {dl.cast_qty_text or dl.cast_total_pcs or '—'} | "
            f"CK {vac_txt} | Nhiệt rót {temp_txt} | Tốc độ {spd_txt}{flag_txt}{anom_txt}"
        )

    rec_md_lines: list[str] = []
    for rec in ticket.recommendations:
        note_part = f" — Ghi chú kết quả: {rec.notes}" if rec.notes else ""
        rec_md_lines.append(
            f"- Phiên bản v{rec.version_no} ({rec.meeting_date.isoformat()}, KQ: {rec.effectiveness_status}): "
            f"Xử lý lô hiện tại: {rec.current_goods_action} | "
            f"Điều chỉnh công nghệ: {rec.process_change_summary or 'Giữ nguyên'}{note_part}"
        )

    brief_md = "\n".join(
        [
            f"# HỒ SƠ THAM VẤN AI KỸ THUẬT ĐÚC — {ticket.code}",
            "",
            "## 1. Thông tin Sản phẩm & Thư mục Google Drive Local",
            f"- **Mã & Tên sản phẩm:** {prod.code} — {prod.name}",
            f"- **Khách hàng:** {cust_name}",
            f"- **Mác thép:** {prod.steel_grade} | **Công nghệ đúc:** {prod.casting_process}",
            f"- **Khối lượng tịnh:** {f'{prod.weight_per_piece_kg:g} kg/sp' if prod.weight_per_piece_kg else 'Chưa khai báo'}",
            f"- **Chuẩn kiểm soát hệ thống:** Chân không `{vac_range}` | Nhiệt rót `{temp_range}` | Tốc độ rót `{speed_range}`",
            f"- **Thư mục tài liệu trên Google Drive (đồng bộ máy Local):** `{drive_folder_path}`",
            "  *(Vui lòng đọc các file HDCN hiện hành, Bản vẽ và Báo cáo chất lượng trước đó trong thư mục này)*",
            "",
            "## 2. Triệu chứng KPH & Bối cảnh phát sinh",
            f"- **Lỗi ghi nhận:** {dt.name} ({dt.code})",
            f"- **Nguồn phát hiện:** {ticket.source_type} | **Phân xưởng:** {ticket.workshop_unit.name if ticket.workshop_unit else 'Nhiều công đoạn / Chung'}",
            f"- **Mẻ đúc / Lô / PO:** {ticket.batch_or_po_ref or '—'} | **Tổng SL ảnh hưởng:** {ticket.affected_qty if ticket.affected_qty is not None else '—'} sp",
            f"- **Mô tả bối cảnh:** {ticket.source_note or 'Theo dõi từ bảng tổng hợp lỗi hàng ngày'}",
            "",
            "## 3. Diễn biến lỗi thực tế gần đây (BM.KTCN.04.03)",
            *(eval_md_lines if eval_md_lines else ["- Chưa có dòng báo cáo 04.03 khớp mã lỗi này."]),
            "",
            "## 4. Nhật ký thông số rót Đúc 1 gần đây (BM.KTCN.04.02)",
            *(duc1_md_lines if duc1_md_lines else ["- Chưa có dòng nhật ký rót 04.02 gần đây."]),
            "",
            "## 5. Lịch sử các Phương án HĐKP đã thử trước đó (nếu có)",
            *(rec_md_lines if rec_md_lines else ["- Chưa có phiên bản HĐKP nào (đang lập dự thảo lần đầu v1)."]),
            "",
            "## 6. Yêu cầu Tham vấn cho AI Agent (Antigravity / Claude)",
            "Dựa trên dữ liệu thực tế ở trên và tài liệu HDCN / Bản vẽ trong thư mục Google Drive Local của sản phẩm, hãy:",
            "1. Phân định **Bản chất khuyết tật đúc (Lớp 2)** và cơ chế hình thành.",
            "2. Chỉ ra các giả thuyết **Nguyên nhân gốc rễ (Lớp 3)** có xác suất cao nhất và cách kiểm chứng tại xưởng.",
            "3. Đề xuất **Phương án khắc phục (Dự thảo trình Họp Công nghệ)**: xử lý lô hiện tại & thông số công nghệ cần điều chỉnh cho đợt đúc tới (tránh lặp lại các phương án đã thất bại ở Mục 5).",
        ]
    )

    return {
        "ticket_id": ticket.id,
        "ticket_code": ticket.code,
        "drive_folder_path": drive_folder_path,
        "brief_markdown": brief_md,
    }


@router.put("/tickets/{ticket_id}/draft", response_model=DefectTicketOut)
def save_defect_ticket_draft(
    ticket_id: int,
    payload: DefectTicketDraftUpdate,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> DefectTicket:
    """
    Bước 2b: Nhân viên NCCN lưu Bản Dự thảo đánh giá nguyên nhân & biện pháp khắc phục
    (sau khi tham vấn AI trên máy local) để chuẩn bị đưa ra cuộc họp chốt.
    """
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_not_locked(db, actor, ticket)
    if payload.draft_defect_class is not None:
        ticket.draft_defect_class = payload.draft_defect_class.strip() or None
    if payload.draft_root_cause is not None:
        ticket.draft_root_cause = payload.draft_root_cause.strip() or None
    if payload.draft_ai_consult_note is not None:
        ticket.draft_ai_consult_note = payload.draft_ai_consult_note.strip() or None
    if payload.draft_goods_action is not None:
        ticket.draft_goods_action = payload.draft_goods_action.strip() or None
    if payload.draft_process_change is not None:
        ticket.draft_process_change = payload.draft_process_change.strip() or None

    ticket.draft_updated_by = actor.full_name
    ticket.draft_updated_at = datetime.now(UTC)
    if ticket.status in ("OPEN", "IN_DRAFT", "IN_MEETING"):
        ticket.status = "DRAFT_READY"

    record_audit_log(
        db,
        entity_type="DEFECT_TICKET",
        entity_id=ticket.id,
        action="SAVE_NCCN_DRAFT",
        actor=actor,
        after_json={
            "code": ticket.code,
            "status": ticket.status,
            "draft_defect_class": ticket.draft_defect_class,
            "draft_root_cause": ticket.draft_root_cause,
        },
    )
    db.commit()
    return _load_ticket(db, ticket.id)


@router.get("/tickets/{ticket_id}/pdf")
def export_defect_ticket_iso_pdf(
    ticket_id: int,
    viewer: Annotated[User, Depends(require_permission("tech_meeting.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    ticket = _load_ticket(db, ticket_id)
    failed_list = [
        f"v{r.version_no}: {r.process_change_summary or r.current_goods_action}"
        for r in ticket.recommendations
        if r.effectiveness_status == "NOT_EFFECTIVE"
    ]
    effective_rec = next(
        (
            r.process_change_summary or r.current_goods_action
            for r in reversed(ticket.recommendations)
            if r.effectiveness_status == "EFFECTIVE"
        ),
        None,
    )
    pdf_bytes = render_closed_ticket_summary_pdf(
        ticket,
        show_customer=_can_view_customer_data(db, viewer),
        successful_fix_summary=ticket.successful_fix_summary or effective_rec,
        failed_fixes_summary=ticket.failed_fixes_summary
        or ("; ".join(failed_list) if failed_list else None),
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="Ho_so_KPH_{ticket.code}.pdf"'
        },
    )


@router.post("/tickets/{ticket_id}/recommendations")
def create_recommendation_version(
    ticket_id: int,
    payload: RecommendationVersionCreate,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """
    Bước 2c -> Bước 3: Chốt nguyên nhân & biện pháp khắc phục sau cuộc họp,
    khởi tạo Phiên bản HĐKP v1, v2... bất biến và chuyển sang theo dõi thực hiện.
    """
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_not_locked(db, actor, ticket)
    if payload.metallurgical_defect_class is not None and payload.metallurgical_defect_class.strip():
        ticket.metallurgical_defect_class = payload.metallurgical_defect_class.strip()
    elif not ticket.metallurgical_defect_class and ticket.draft_defect_class:
        ticket.metallurgical_defect_class = ticket.draft_defect_class

    if payload.verified_root_cause is not None and payload.verified_root_cause.strip():
        ticket.verified_root_cause = payload.verified_root_cause.strip()
    elif not ticket.verified_root_cause and ticket.draft_root_cause:
        ticket.verified_root_cause = ticket.draft_root_cause

    next_ver = (
        max((r.version_no for r in ticket.recommendations), default=0) + 1
    )
    rec = RecommendationVersion(
        ticket_id=ticket.id,
        version_no=next_ver,
        meeting_date=payload.meeting_date,
        approved_by=payload.approved_by.strip(),
        action_owner=(
            payload.action_owner.strip()
            if payload.action_owner and payload.action_owner.strip()
            else None
        ),
        due_date=payload.due_date,
        current_goods_action=payload.current_goods_action.strip(),
        process_change_summary=(
            payload.process_change_summary.strip()
            if payload.process_change_summary
            else None
        ),
        process_change_json=payload.process_change_json,
        needs_hdcn_reissue=payload.needs_hdcn_reissue,
        effectiveness_status="PENDING",
        notes=payload.notes,
        created_by=actor.email,
    )
    db.add(rec)
    ticket.status = "MONITORING"
    db.flush()

    record_audit_log(
        db,
        entity_type="RECOMMENDATION_VERSION",
        entity_id=f"{ticket.code}:v{next_ver}",
        action="APPROVE_RECOMMENDATION",
        actor=actor,
        after_json={
            "version_no": next_ver,
            "approved_by": rec.approved_by,
            "action_owner": rec.action_owner,
            "due_date": rec.due_date.isoformat() if rec.due_date else None,
            "metallurgical_defect_class": ticket.metallurgical_defect_class,
            "verified_root_cause": ticket.verified_root_cause,
            "needs_hdcn_reissue": rec.needs_hdcn_reissue,
        },
    )
    db.commit()
    db.refresh(rec)
    refreshed_ticket = _load_ticket(db, ticket.id)

    owner_due_lines: list[str] = []
    if rec.action_owner or rec.due_date:
        parts = []
        if rec.action_owner:
            parts.append(f"Phụ trách: {rec.action_owner}")
        if rec.due_date:
            parts.append(f"Hạn hoàn thành: {rec.due_date.isoformat()}")
        owner_due_lines.append("• " + " · ".join(parts))

    root_cause_lines = (
        [f"• Nguyên nhân chốt: {refreshed_ticket.verified_root_cause}"]
        if refreshed_ticket.verified_root_cause
        else []
    )

    zalo_directive = "\n".join(
        [
            f"📌 [CHỈ ĐẠO HỌP CÔNG NGHỆ {rec.meeting_date.isoformat()}] {ticket.code} — Phương án v{rec.version_no}",
            f"• Sản phẩm: {ticket.product.name} ({ticket.product.code}) — Mác thép: {ticket.product.steel_grade}",
            f"• Lỗi theo dõi: {ticket.symptom_defect_type.name}",
            *root_cause_lines,
            f"• Người phê duyệt: {rec.approved_by}",
            *owner_due_lines,
            f"1️⃣ Hành động khắc phục lô hiện tại: {rec.current_goods_action}",
            f"2️⃣ Điều chỉnh công nghệ đợt sau: {rec.process_change_summary or 'Giữ nguyên HDCN hiện hành'}",
            *(
                ["⚠️ Nhắc Phòng NCCN: Cần ban hành lại HDCN cho mã này!"]
                if rec.needs_hdcn_reissue
                else []
            ),
        ]
    )
    return {
        "recommendation": RecommendationVersionOut.model_validate(rec),
        "ticket": DefectTicketOut.model_validate(refreshed_ticket),
        "zalo_directive_text": zalo_directive,
    }


@router.put("/recommendations/{rec_id}/result", response_model=RecommendationVersionOut)
def update_recommendation_result(
    rec_id: int,
    payload: RecommendationResultUpdate,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> RecommendationVersion:
    rec = db.get(RecommendationVersion, rec_id)
    if rec is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên bản phương án.")
    _ensure_ticket_not_locked(db, actor, _load_ticket(db, rec.ticket_id))
    rec.effectiveness_status = payload.effectiveness_status
    if payload.mark_hdcn_reissued:
        rec.hdcn_reissued_at = datetime.now(UTC)
        ticket = db.get(DefectTicket, rec.ticket_id)
        if ticket:
            old_docs = list(
                db.scalars(
                    select(KnowledgeEntry).where(
                        KnowledgeEntry.product_id == ticket.product_id,
                        KnowledgeEntry.source_type == "HDCN_DOC",
                    )
                ).all()
            )
            for doc in old_docs:
                doc.sync_status = "OBSOLETE"
    if payload.notes is not None:
        rec.notes = payload.notes

    # Nếu chưa hiệu quả -> quay lại Bước 2 để NCCN tham vấn lại & lập dự thảo phương án v(N+1)
    if payload.effectiveness_status == "NOT_EFFECTIVE":
        t = db.get(DefectTicket, rec.ticket_id)
        if t:
            t.status = "IN_MEETING"

    record_audit_log(
        db,
        entity_type="RECOMMENDATION_VERSION",
        entity_id=rec.id,
        action="UPDATE_RESULT",
        actor=actor,
        after_json={"effectiveness_status": rec.effectiveness_status},
    )
    db.commit()
    db.refresh(rec)
    return rec


def _ensure_product_drive_folder(prod: Product, drive_adapter: DriveAdapter, db: Session) -> str:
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
        )
        prod.drive_folder_ref = tree.folder_ref
        prod.drive_subfolders_json = tree.subfolders
        db.flush()
    return prod.drive_folder_ref


# --- 4. Bước 4a & 4b: Lập Báo cáo Tổng kết PDF -> Trình duyệt Bài học -> Phê duyệt vào Kho Tri Thức ---
@router.post("/tickets/{ticket_id}/close")
def close_defect_ticket_and_publish_kb_pdf(
    ticket_id: int,
    payload: CloseTicketRequest,
    actor: Annotated[User, Depends(require_permission("tech_meeting.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    """
    Bước 4a: Phòng NCCN lập Báo cáo tổng kết Hồ sơ KPH (lưu PDF vào Google Drive),
    đồng thời khởi tạo Thẻ bài học kinh nghiệm ở trạng thái Chờ phê duyệt (NEEDS_REVIEW).
    Thẻ bài học chỉ được đưa chính thức vào tìm kiếm Kho Tri Thức sau Bước 4b (Phê duyệt).
    """
    ticket = _load_ticket(db, ticket_id)
    if ticket.status in ("PENDING_LESSON_APPROVAL", "CLOSED_EFFECTIVE", "CLOSED"):
        raise HTTPException(
            status_code=400,
            detail="Hồ sơ KPH đã trình duyệt bài học hoặc đã đóng, không thể đóng lặp lại.",
        )
    if not ticket.recommendations:
        raise HTTPException(
            status_code=400,
            detail="Hồ sơ KPH phải có ít nhất 1 Phương án xử lý (Recommendation) trước khi lập báo cáo tổng kết và đóng hồ sơ.",
        )
    ticket.verified_root_cause = payload.verified_root_cause.strip()
    ticket.successful_fix_summary = payload.successful_fix_summary.strip()

    failed_list = [
        f"v{r.version_no}: {r.process_change_summary or r.current_goods_action}"
        for r in ticket.recommendations
        if r.effectiveness_status == "NOT_EFFECTIVE"
    ]
    failed_summary = (
        payload.failed_fixes_summary.strip()
        if payload.failed_fixes_summary and payload.failed_fixes_summary.strip()
        else ("; ".join(failed_list) if failed_list else None)
    )
    ticket.failed_fixes_summary = failed_summary

    if payload.effectiveness_evidence is not None:
        ticket.effectiveness_evidence = payload.effectiveness_evidence.strip() or None
    if payload.horizontal_check_note is not None:
        ticket.horizontal_check_note = payload.horizontal_check_note.strip() or None
    if payload.rate_before_pct is not None:
        ticket.rate_before_pct = payload.rate_before_pct
    if payload.rate_after_pct is not None:
        ticket.rate_after_pct = payload.rate_after_pct

    ticket.closed_by = (
        payload.closed_by.strip()
        if payload.closed_by and payload.closed_by.strip()
        else actor.full_name
    )
    if ticket.recommendations and ticket.recommendations[-1].effectiveness_status == "PENDING":
        ticket.recommendations[-1].effectiveness_status = "EFFECTIVE"

    fix_with_evidence = ticket.successful_fix_summary
    if ticket.effectiveness_evidence:
        fix_with_evidence = (
            f"{fix_with_evidence} (Bằng chứng kiểm chứng: {ticket.effectiveness_evidence})"
        )

    # 1. Tạo / cập nhật Thẻ bài học kinh nghiệm ở trạng thái NEEDS_REVIEW (Chờ phê duyệt)
    kb_entry = create_lesson_card_entry(
        db,
        product=ticket.product,
        title=f"Bài học KPH {ticket.code} — {ticket.product.name} ({ticket.symptom_defect_type.name})",
        symptom=(
            f"{ticket.symptom_defect_type.name} "
            f"(Bản chất đúc: {ticket.metallurgical_defect_class or 'Đã xác minh'})"
        ),
        root_cause=ticket.verified_root_cause,
        successful_fix=fix_with_evidence,
        failed_fixes=failed_summary,
        source_type="LESSON_CARD",
        doc_code=ticket.code,
        sync_status="NEEDS_REVIEW",
        existing_entry_id=ticket.lesson_kb_entry_id,
        extra_structured={
            "ticket_id": ticket.id,
            "ticket_code": ticket.code,
            "submitted_by": actor.email,
            "submitted_by_name": ticket.closed_by,
        },
        actor_email=actor.email,
    )
    ticket.lesson_kb_entry_id = kb_entry.id
    ticket.status = "PENDING_LESSON_APPROVAL"

    # 2. Xuất PDF Báo cáo tổng kết KPH và lưu vào thư mục con 'Báo cáo chất lượng' trên Drive
    prod = ticket.product
    folder_ref = _ensure_product_drive_folder(prod, drive_adapter, db)
    pdf_bytes = render_closed_ticket_summary_pdf(
        ticket,
        successful_fix_summary=ticket.successful_fix_summary,
        failed_fixes_summary=ticket.failed_fixes_summary,
    )
    stored_pdf = drive_adapter.save_quality_report_pdf(
        product_folder_ref=folder_ref,
        filename=f"Bao_cao_tong_ket_{ticket.code}_{prod.code}.pdf",
        content=pdf_bytes,
    )
    ticket.closed_report_drive_ref = stored_pdf.drive_file_ref

    record_audit_log(
        db,
        entity_type="DEFECT_TICKET",
        entity_id=ticket.id,
        action="SUBMIT_CLOSE_REPORT_AND_LESSON",
        actor=actor,
        after_json={
            "kb_entry_id": kb_entry.id,
            "lesson_sync_status": kb_entry.sync_status,
            "pdf_drive_ref": stored_pdf.drive_file_ref,
            "closed_by": ticket.closed_by,
        },
    )
    db.commit()
    return {
        "ticket": DefectTicketOut.model_validate(_load_ticket(db, ticket.id)),
        "lesson_card_id": kb_entry.id,
        "lesson_sync_status": kb_entry.sync_status,
        "pdf_drive_ref": stored_pdf.drive_file_ref,
        "pdf_size_bytes": stored_pdf.size_bytes,
    }


@router.post("/tickets/{ticket_id}/approve-lesson")
def approve_ticket_lesson_to_kb(
    ticket_id: int,
    payload: ApproveTicketLessonRequest,
    actor: Annotated[User, Depends(require_permission("tech_meeting.approve_lesson"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    """
    Bước 4b: Cấp Lãnh đạo (Giám đốc Kỹ thuật / Ban Giám đốc / Admin) phê duyệt Thẻ bài học kinh nghiệm,
    chuyển Thẻ bài học sang trạng thái READY trong Kho Tri Thức (pgvector) và đóng hoàn tất Hồ sơ KPH.
    """
    ticket = _load_ticket(db, ticket_id)
    if not ticket.lesson_kb_entry_id:
        raise HTTPException(
            status_code=400,
            detail="Hồ sơ KPH chưa lập Báo cáo tổng kết & Thẻ bài học ở Bước 4a.",
        )
    kb_entry = db.get(KnowledgeEntry, ticket.lesson_kb_entry_id)
    if kb_entry is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Thẻ bài học liên kết.")

    if payload.verified_root_cause is not None and payload.verified_root_cause.strip():
        ticket.verified_root_cause = payload.verified_root_cause.strip()
    if payload.successful_fix_summary is not None and payload.successful_fix_summary.strip():
        ticket.successful_fix_summary = payload.successful_fix_summary.strip()
    if payload.failed_fixes_summary is not None:
        ticket.failed_fixes_summary = payload.failed_fixes_summary.strip() or None

    resolved_title = (
        payload.title.strip()
        if payload.title and payload.title.strip()
        else kb_entry.title
    )
    fix_with_evidence = ticket.successful_fix_summary or ""
    if ticket.effectiveness_evidence:
        fix_with_evidence = (
            f"{fix_with_evidence} (Bằng chứng kiểm chứng: {ticket.effectiveness_evidence})"
        )

    kb_entry = create_lesson_card_entry(
        db,
        product=ticket.product,
        title=resolved_title,
        symptom=(
            f"{ticket.symptom_defect_type.name} "
            f"(Bản chất đúc: {ticket.metallurgical_defect_class or 'Đã xác minh'})"
        ),
        root_cause=ticket.verified_root_cause or "",
        successful_fix=fix_with_evidence,
        failed_fixes=ticket.failed_fixes_summary,
        source_type="LESSON_CARD",
        doc_code=ticket.code,
        sync_status="READY",
        existing_entry_id=kb_entry.id,
        extra_structured={
            "ticket_id": ticket.id,
            "ticket_code": ticket.code,
            "reviewed_by": actor.email,
            "approved_by_name": actor.full_name,
        },
        actor_email=actor.email,
    )

    now = datetime.now(UTC)
    ticket.lesson_approved_by = actor.full_name
    ticket.lesson_approved_at = now
    ticket.closed_at = now
    ticket.status = "CLOSED_EFFECTIVE"

    # Xuất lại PDF bản chốt chính thức có dấu phê duyệt bài học lưu lên Drive
    prod = ticket.product
    folder_ref = _ensure_product_drive_folder(prod, drive_adapter, db)
    pdf_bytes = render_closed_ticket_summary_pdf(
        ticket,
        successful_fix_summary=ticket.successful_fix_summary,
        failed_fixes_summary=ticket.failed_fixes_summary,
    )
    stored_pdf = drive_adapter.save_quality_report_pdf(
        product_folder_ref=folder_ref,
        filename=f"Bao_cao_tong_ket_{ticket.code}_{prod.code}.pdf",
        content=pdf_bytes,
    )
    ticket.closed_report_drive_ref = stored_pdf.drive_file_ref

    record_audit_log(
        db,
        entity_type="DEFECT_TICKET",
        entity_id=ticket.id,
        action="APPROVE_TICKET_LESSON_TO_KB",
        actor=actor,
        after_json={
            "kb_entry_id": kb_entry.id,
            "lesson_sync_status": kb_entry.sync_status,
            "lesson_approved_by": ticket.lesson_approved_by,
            "pdf_drive_ref": stored_pdf.drive_file_ref,
        },
    )
    db.commit()
    return {
        "ticket": DefectTicketOut.model_validate(_load_ticket(db, ticket.id)),
        "lesson_card_id": kb_entry.id,
        "lesson_sync_status": kb_entry.sync_status,
        "pdf_drive_ref": stored_pdf.drive_file_ref,
    }


# --- 5. Dashboard Chủ Tịch (Tách riêng % Hỏng & % Xử lý theo từng Phân xưởng) ---
@router.get("/chairman-dashboard")
def get_chairman_dashboard(
    viewer: Annotated[User, Depends(require_permission("dashboard.view_all_workshops"))],
    db: Annotated[Session, Depends(get_db)],
    days: int = Query(default=30, ge=1, le=365),
) -> dict[str, Any]:
    """
    Câu 36 & Câu 49:
    - Tách riêng từng phân xưởng (Nhiệt luyện 1, GCCK, Hoàn thiện) — KHÔNG cộng gộp lỗi giữa các xưởng.
    - Hiển thị độc lập 2 chỉ số: '% Hỏng (phế phẩm hủy bỏ)' và '% Xử lý (sửa lại)' trên tổng SL đánh giá của xưởng đó.
    """
    cutoff = date.today() - timedelta(days=days)

    ws_stmt = (
        select(WorkshopUnit)
        .where(WorkshopUnit.has_daily_report.is_(True))
        .order_by(WorkshopUnit.sequence_order.asc())
    )
    workshops = list(db.scalars(ws_stmt).all())

    eval_workshop_cards: list[dict[str, Any]] = []
    duc1_card: dict[str, Any] | None = None

    for ws in workshops:
        reps = list(
            db.scalars(
                select(DailyReport)
                .options(
                    selectinload(DailyReport.lines).selectinload(ReportLine.defect_rows),
                    selectinload(DailyReport.lines).selectinload(ReportLine.line_attachments),
                )
                .where(
                    DailyReport.workshop_unit_id == ws.id,
                    DailyReport.report_date >= cutoff,
                )
                .order_by(DailyReport.report_date.asc())
            ).all()
        )

        if ws.default_form_code == "BM.KTCN.04.02":
            total_cast = sum(
                (l.cast_total_pcs or 0) for r in reps for l in r.lines
            )
            viol_lines = sum(
                1 for r in reps for l in r.lines if l.has_spec_violation
            )
            duc1_card = {
                "workshop_id": ws.id,
                "workshop_code": ws.code,
                "workshop_name": ws.name,
                "report_count": len(reps),
                "total_cast_pcs": total_cast,
                "spec_violation_lines": viol_lines,
            }
            continue

        ws_eval = 0
        ws_scrap = 0
        ws_rework = 0
        daily_trend: list[dict[str, Any]] = []

        for r in reps:
            st = compute_report_summary_stats(r)
            ws_eval += st["total_evaluated_qty"]
            ws_scrap += st["total_scrap_qty"]
            ws_rework += st["total_rework_qty"]
            daily_trend.append(
                {
                    "date": r.report_date.isoformat(),
                    "evaluated_qty": st["total_evaluated_qty"],
                    "scrap_qty": st["total_scrap_qty"],
                    "rework_qty": st["total_rework_qty"],
                    "scrap_rate_pct": st["scrap_rate_pct"],
                    "rework_rate_pct": st["rework_rate_pct"],
                }
            )

        eval_workshop_cards.append(
            {
                "workshop_id": ws.id,
                "workshop_code": ws.code,
                "workshop_name": ws.name,
                "report_count": len(reps),
                "total_evaluated_qty": ws_eval,
                "total_scrap_qty": ws_scrap,
                "scrap_rate_pct": round((ws_scrap / ws_eval) * 100.0, 2) if ws_eval > 0 else 0.0,
                "total_rework_qty": ws_rework,
                "rework_rate_pct": round((ws_rework / ws_eval) * 100.0, 2) if ws_eval > 0 else 0.0,
                "daily_trend": daily_trend,
            }
        )

    return {
        "days": days,
        "scope": "ALL_WORKSHOPS",
        "evaluation_workshops": eval_workshop_cards,
        "casting_duc1_summary": duc1_card,
    }
