from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import REPORT_LOCKED_24H, DefectQtyExceedsError, GuidedHTTPException
from app.models import DailyReport, ReportDefectRow, ReportLine, User
from app.security import has_permission


@dataclass
class DefectRowInput:
    rework_defect_type_id: int | None = None
    scrap_defect_type_id: int | None = None
    rework_qty: int = 0
    scrap_qty: int = 0
    pass_qty: int | None = None
    is_pass_manual_override: bool = False
    handling_mode: str | None = None
    defect_location_id: int | None = None
    defect_location_note: str | None = None
    trend_vs_previous: str | None = None
    note: str | None = None


@dataclass
class ComputedDefectRow:
    row_order: int
    rework_defect_type_id: int | None
    scrap_defect_type_id: int | None
    pass_qty: int
    rework_qty: int
    scrap_qty: int
    is_pass_manual_override: bool
    handling_mode: str | None
    defect_location_id: int | None
    defect_location_note: str | None
    trend_vs_previous: str | None
    note: str | None


def compute_bm0403_line_rows(
    *,
    evaluated_qty: int,
    is_100_pass: bool,
    rows: list[DefectRowInput],
) -> tuple[bool, list[ComputedDefectRow]]:
    """
    Thực thi chính xác Quy luật 4 (Câu 50, 51, 53):
    - Nếu lô Đạt 100% (hoặc không có dòng lỗi nào có SL > 0): sinh 1 dòng chuẩn
      với 0 Xử lý, 0 Hỏng, SL Đạt = SL Đánh giá.
    - Nếu có lỗi: Tổng SL Hỏng của SP = sum(scrap_qty).
      Mặc định SL Đạt dòng i = SL Đánh giá - Tổng SL Hỏng của SP - SL Xử lý dòng i
      (cho phép giữ pass_qty sửa tay khi is_pass_manual_override = True).
    """
    if evaluated_qty < 1:
        raise ValueError("Số lượng đánh giá phải >= 1.")

    effective_defect_rows = [
        r for r in rows if (r.rework_qty > 0 or r.scrap_qty > 0)
    ]

    if is_100_pass or len(effective_defect_rows) == 0:
        return True, [
            ComputedDefectRow(
                row_order=1,
                rework_defect_type_id=None,
                scrap_defect_type_id=None,
                pass_qty=evaluated_qty,
                rework_qty=0,
                scrap_qty=0,
                is_pass_manual_override=False,
                handling_mode=None,
                defect_location_id=None,
                defect_location_note=None,
                trend_vs_previous=None,
                note=rows[0].note if rows else None,
            )
        ]

    total_scrap = sum(r.scrap_qty for r in effective_defect_rows)
    if total_scrap < 0:
        raise ValueError("Số lượng hỏng không được âm.")
    if total_scrap > evaluated_qty:
        raise DefectQtyExceedsError(
            f"Tổng SL Hỏng ({total_scrap}) vượt quá SL Đánh giá ({evaluated_qty})."
        )

    computed: list[ComputedDefectRow] = []
    for idx, r in enumerate(effective_defect_rows, start=1):
        if r.rework_qty < 0 or r.scrap_qty < 0:
            raise ValueError("SL Xử lý và SL Hỏng không được âm.")
        if r.rework_qty > 0 and r.rework_defect_type_id is None:
            raise ValueError(f"Dòng lỗi #{idx}: Có SL Xử lý ({r.rework_qty}) nhưng chưa chọn Tình trạng lỗi.")
        if r.scrap_qty > 0 and r.scrap_defect_type_id is None:
            raise ValueError(f"Dòng lỗi #{idx}: Có SL Hỏng ({r.scrap_qty}) nhưng chưa chọn Tình trạng hỏng.")
        if total_scrap + r.rework_qty > evaluated_qty:
            raise DefectQtyExceedsError(
                f"Dòng lỗi #{idx}: SL Xử lý ({r.rework_qty}) + Tổng SL Hỏng ({total_scrap}) vượt quá SL Đánh giá ({evaluated_qty})."
            )

        if r.is_pass_manual_override and r.pass_qty is not None:
            if r.pass_qty < 0 or r.pass_qty > evaluated_qty:
                raise ValueError(
                    f"Dòng lỗi #{idx}: SL Đạt sửa tay ({r.pass_qty}) phải nằm trong khoảng 0..{evaluated_qty}."
                )
            final_pass = r.pass_qty
            manual_flag = True
        else:
            final_pass = evaluated_qty - total_scrap - r.rework_qty
            manual_flag = False

        computed.append(
            ComputedDefectRow(
                row_order=idx,
                rework_defect_type_id=r.rework_defect_type_id if r.rework_qty > 0 else None,
                scrap_defect_type_id=r.scrap_defect_type_id if r.scrap_qty > 0 else None,
                pass_qty=final_pass,
                rework_qty=r.rework_qty,
                scrap_qty=r.scrap_qty,
                is_pass_manual_override=manual_flag,
                handling_mode=r.handling_mode or "SELF",
                defect_location_id=r.defect_location_id,
                defect_location_note=(
                    r.defect_location_note.strip() if r.defect_location_note and r.defect_location_note.strip() else None
                ),
                trend_vs_previous=r.trend_vs_previous,
                note=r.note,
            )
        )

    return False, computed


def calc_pct(qty: int, evaluated_qty: int) -> int:
    if evaluated_qty <= 0:
        return 0
    return int(round((qty * 100.0) / evaluated_qty))


def lookup_previous_defect_trend(
    db: Session,
    *,
    workshop_unit_id: int,
    product_id: int,
    defect_type_id: int,
    before_date: date,
    current_rate_pct: float,
) -> tuple[float | None, date | None, str]:
    """
    Tìm % lỗi cùng tiêu chí của lần báo cáo trước gần nhất cho SP đó tại cùng phân xưởng,
    gợi ý: IMPROVED (Cải thiện) | NO_CHANGE (Không cải thiện) | WORSE (Xấu hơn) | FIRST_TIME.
    """
    stmt = (
        select(ReportDefectRow, ReportLine, DailyReport)
        .join(ReportLine, ReportDefectRow.report_line_id == ReportLine.id)
        .join(DailyReport, ReportLine.daily_report_id == DailyReport.id)
        .where(
            DailyReport.workshop_unit_id == workshop_unit_id,
            DailyReport.form_code == "BM.KTCN.04.03",
            DailyReport.report_date < before_date,
            ReportLine.product_id == product_id,
            (ReportDefectRow.rework_defect_type_id == defect_type_id)
            | (ReportDefectRow.scrap_defect_type_id == defect_type_id),
        )
        .order_by(DailyReport.report_date.desc(), DailyReport.id.desc())
        .limit(1)
    )
    hit = db.execute(stmt).first()
    if hit is None:
        return None, None, "FIRST_TIME"

    prev_row, prev_line, prev_report = hit
    eval_q = max(prev_line.evaluated_qty, 1)
    matched_qty = 0
    if prev_row.rework_defect_type_id == defect_type_id:
        matched_qty += prev_row.rework_qty
    if prev_row.scrap_defect_type_id == defect_type_id:
        matched_qty += prev_row.scrap_qty
    prev_pct = round((matched_qty * 100.0) / eval_q, 1)

    if current_rate_pct < prev_pct - 2.0:
        trend = "IMPROVED"
    elif current_rate_pct > prev_pct + 2.0:
        trend = "WORSE"
    else:
        trend = "NO_CHANGE"
    return prev_pct, prev_report.report_date, trend


def find_previous_bm0403_report(
    db: Session,
    *,
    workshop_unit_id: int,
    before_date: date,
    shift_code: str,
) -> DailyReport | None:
    """
    Phiếu gần nhất TRƯỚC ngày đang lập của cùng xưởng: ưu tiên cùng ca,
    không có mới lấy phiếu gần nhất ở ca khác.
    """
    base = (
        select(DailyReport)
        .where(
            DailyReport.workshop_unit_id == workshop_unit_id,
            DailyReport.form_code == "BM.KTCN.04.03",
            DailyReport.report_date < before_date,
            DailyReport.lines.any(),
        )
        .order_by(DailyReport.report_date.desc(), DailyReport.id.desc())
        .limit(1)
    )
    same_shift = db.scalar(base.where(DailyReport.shift_code == shift_code))
    return same_shift or db.scalar(base)


def is_report_within_edit_window(report: DailyReport, now_utc: datetime | None = None) -> bool:
    now = now_utc or datetime.now(UTC)
    sub_at = report.submitted_at
    if sub_at.tzinfo is None:
        sub_at = sub_at.replace(tzinfo=UTC)
    if now <= sub_at + timedelta(hours=24):
        return True
    if report.unlocked_until is not None:
        unl = report.unlocked_until
        if unl.tzinfo is None:
            unl = unl.replace(tzinfo=UTC)
        if now <= unl:
            return True
    return False


def resolve_report_view_workshop_scope(
    db: Session,
    *,
    viewer: User,
    requested_workshop_unit_id: int | None = None,
) -> int | None:
    """
    Kiểm tra quyền xem Sổ báo cáo chất lượng & trả về workshop_unit_id cần lọc
    (None = được phép xem tất cả phân xưởng):
    - Có 'reports.view_all' (NCCN, Quản lý, Admin): xem tất cả hoặc lọc theo xưởng bất kỳ.
    - Chỉ có 'reports.view_own' (Phân xưởng): chỉ xem được báo cáo của riêng xưởng mình;
      cố tình truy vấn sang xưởng khác bị chặn 403 Forbidden.
    """
    can_all = has_permission(db, viewer, "reports.view_all")
    can_own = has_permission(db, viewer, "reports.view_own")
    if not can_all and not can_own:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản không có quyền xem sổ báo cáo chất lượng.",
        )

    if can_all:
        return requested_workshop_unit_id

    if viewer.workshop_unit_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản chưa được gắn phân xưởng cố định và không có quyền xem toàn bộ phân xưởng.",
        )

    if (
        requested_workshop_unit_id is not None
        and requested_workshop_unit_id != viewer.workshop_unit_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản phân xưởng chỉ được phép xem báo cáo chất lượng của riêng phân xưởng mình.",
        )

    return viewer.workshop_unit_id


def enforce_report_view_permission(
    db: Session,
    *,
    viewer: User,
    report: DailyReport,
) -> None:
    """
    Ném HTTPException 403 nếu tài khoản phân xưởng cố xem hoặc xuất/in báo cáo của xưởng khác.
    """
    resolve_report_view_workshop_scope(
        db,
        viewer=viewer,
        requested_workshop_unit_id=report.workshop_unit_id,
    )


def enforce_report_workshop_write_scope(
    db: Session, *, user: User, workshop_unit_id: int
) -> None:
    """Tài khoản gắn xưởng chỉ ghi được xưởng mình; chưa gắn xưởng thì phải có quyền toàn nhà máy."""
    if user.workshop_unit_id is None:
        if not has_permission(db, user, "reports.view_all"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Tài khoản chưa được gán phân xưởng nên chưa lập/sửa được báo cáo. Vui lòng báo Admin.",
            )
    elif user.workshop_unit_id != workshop_unit_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản phân xưởng chỉ được phép lập/sửa báo cáo của chính phân xưởng mình.",
        )


def enforce_report_edit_permission(
    db: Session,
    *,
    user: User,
    report: DailyReport,
    now_utc: datetime | None = None,
) -> bool:
    """
    Trả về is_override_after_24h (bool). Ném HTTPException 403 nếu không đủ quyền hoặc quá hạn 24h.
    """
    within_window = is_report_within_edit_window(report, now_utc=now_utc)
    can_override_24h = has_permission(db, user, "reports.unlock_override_24h")
    can_edit_own = has_permission(db, user, "reports.create_edit_own_24h")

    if not can_edit_own:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản của bạn không có quyền tạo/sửa báo cáo ngày.",
        )

    enforce_report_workshop_write_scope(
        db, user=user, workshop_unit_id=report.workshop_unit_id
    )

    if not within_window and not can_override_24h:
        raise GuidedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Báo cáo đã tự động khóa sau 24h kể từ lúc gửi. Vui lòng nhờ Phòng NCCN hoặc Admin mở khóa.",
            code=REPORT_LOCKED_24H,
        )

    return not within_window


def compute_report_summary_stats(report: DailyReport) -> dict[str, Any]:
    """
    Thống kê chuẩn cho từng báo cáo phân xưởng (Mục 5.1 & Câu 49):
    - Không cộng gộp % Xử lý giữa các dòng lỗi con của cùng 1 SP (lấy max rework_qty trên 1 SP).
    - Tách riêng % Hỏng (phế phẩm hủy bỏ) và % Xử lý (sửa lại).
    """
    total_eval = 0
    total_scrap = 0
    total_rework_non_dup = 0
    total_photos = 0

    for line in report.lines:
        total_eval += line.evaluated_qty
        line_scrap = sum(r.scrap_qty for r in line.defect_rows)
        line_max_rework = max((r.rework_qty for r in line.defect_rows), default=0)
        total_scrap += line_scrap
        total_rework_non_dup += min(line_max_rework, max(0, line.evaluated_qty - line_scrap))
        for r in line.defect_rows:
            total_photos += len(r.attachments)

    scrap_pct = round((total_scrap * 100.0) / total_eval, 1) if total_eval > 0 else 0.0
    rework_pct = (
        round((total_rework_non_dup * 100.0) / total_eval, 1) if total_eval > 0 else 0.0
    )
    return {
        "total_evaluated_qty": total_eval,
        "total_scrap_qty": total_scrap,
        "total_rework_qty": total_rework_non_dup,
        "scrap_rate_pct": scrap_pct,
        "rework_rate_pct": rework_pct,
        "total_photos": total_photos,
    }
