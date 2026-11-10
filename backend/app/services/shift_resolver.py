from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.models import Shift, WorkshopUnit

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")


@dataclass
class ResolvedShiftInfo:
    workshop_code: str
    workshop_name: str
    factory_name: str
    report_date: date
    shift_code: str
    shift_name: str
    start_time: str
    end_time: str
    crosses_midnight: bool
    display_label: str
    form_code: str | None


def _parse_hhmm(hhmm: str) -> time:
    parts = hhmm.strip().split(":")
    return time(int(parts[0]), int(parts[1]))


def resolve_shift_for_workshop(
    workshop: WorkshopUnit,
    shifts: list[Shift],
    now_dt: datetime | None = None,
) -> ResolvedShiftInfo:
    """
    Tự động xác định Ngày báo cáo & Ca làm việc theo giờ mở máy thực tế tại VICO:
    - Đặc biệt với PX Đúc 1 (Ca đêm 21:00 hôm trước -> 06:00 sáng hôm sau, báo cáo lúc 5h-6h sáng,
      hoặc kể cả mở nộp muộn tới trước 09:00 sáng): tự động lùi report_date về ngày bắt đầu ca (hôm trước),
      hiển thị 'Ca đêm DD/MM → DD/MM'.
    - Với GCCK (3 ca) hoặc ca vắt qua nửa đêm nói chung: từ 00:00 -> giờ kết thúc ca (+2h ân hạn nộp BC
      nếu xưởng chỉ chạy ca đêm như Đúc 1) thì report_date = ngày hôm trước.
    - Với các xưởng ca ngày (Hoàn thiện, Nhiệt luyện 1...): Ca ngày 07:00-17:00 cùng ngày.
    """
    if now_dt is None:
        local_dt = datetime.now(VN_TZ)
    elif now_dt.tzinfo is None:
        local_dt = now_dt.replace(tzinfo=VN_TZ)
    else:
        local_dt = now_dt.astimezone(VN_TZ)

    workshop_shifts = [
        s for s in shifts if s.is_active and s.workshop_unit_id == workshop.id
    ]
    global_shifts = [
        s for s in shifts if s.is_active and s.workshop_unit_id is None
    ]
    candidates = workshop_shifts if workshop_shifts else global_shifts

    now_t = local_dt.time()
    today = local_dt.date()

    # Trường hợp đặc thù PX_DUC_1 chủ lực làm ca đêm 21:00 -> 06:00, lập báo cáo lúc 5h-6h sáng (cho ân hạn tới 08:59 sáng)
    if workshop.code == "PX_DUC_1":
        night_shift = next(
            (s for s in candidates if s.crosses_midnight), None
        )
        if night_shift is not None:
            start_t = _parse_hhmm(night_shift.start_time)
            grace_morning_end = time(8, 59)
            if now_t >= start_t:
                start_d = today
                end_d = today + timedelta(days=1)
                return ResolvedShiftInfo(
                    workshop_code=workshop.code,
                    workshop_name=workshop.name,
                    factory_name=workshop.factory.name if workshop.factory else "",
                    report_date=start_d,
                    shift_code=night_shift.code,
                    shift_name=night_shift.name,
                    start_time=night_shift.start_time,
                    end_time=night_shift.end_time,
                    crosses_midnight=True,
                    display_label=f"Ca đêm {start_d.strftime('%d/%m')} → {end_d.strftime('%d/%m')}",
                    form_code=workshop.default_form_code,
                )
            if now_t <= grace_morning_end:
                start_d = today - timedelta(days=1)
                end_d = today
                return ResolvedShiftInfo(
                    workshop_code=workshop.code,
                    workshop_name=workshop.name,
                    factory_name=workshop.factory.name if workshop.factory else "",
                    report_date=start_d,
                    shift_code=night_shift.code,
                    shift_name=night_shift.name,
                    start_time=night_shift.start_time,
                    end_time=night_shift.end_time,
                    crosses_midnight=True,
                    display_label=f"Ca đêm {start_d.strftime('%d/%m')} → {end_d.strftime('%d/%m')}",
                    form_code=workshop.default_form_code,
                )

    # Khớp theo khung giờ ca chuẩn
    for s in candidates:
        start_t = _parse_hhmm(s.start_time)
        end_t = _parse_hhmm(s.end_time)
        if s.crosses_midnight:
            if now_t >= start_t:
                start_d = today
                end_d = today + timedelta(days=1)
                return ResolvedShiftInfo(
                    workshop_code=workshop.code,
                    workshop_name=workshop.name,
                    factory_name=workshop.factory.name if workshop.factory else "",
                    report_date=start_d,
                    shift_code=s.code,
                    shift_name=s.name,
                    start_time=s.start_time,
                    end_time=s.end_time,
                    crosses_midnight=True,
                    display_label=f"{s.name} ({start_d.strftime('%d/%m')} → {end_d.strftime('%d/%m')})",
                    form_code=workshop.default_form_code,
                )
            if now_t < end_t:
                start_d = today - timedelta(days=1)
                end_d = today
                return ResolvedShiftInfo(
                    workshop_code=workshop.code,
                    workshop_name=workshop.name,
                    factory_name=workshop.factory.name if workshop.factory else "",
                    report_date=start_d,
                    shift_code=s.code,
                    shift_name=s.name,
                    start_time=s.start_time,
                    end_time=s.end_time,
                    crosses_midnight=True,
                    display_label=f"{s.name} ({start_d.strftime('%d/%m')} → {end_d.strftime('%d/%m')})",
                    form_code=workshop.default_form_code,
                )
        else:
            if start_t <= now_t < end_t:
                return ResolvedShiftInfo(
                    workshop_code=workshop.code,
                    workshop_name=workshop.name,
                    factory_name=workshop.factory.name if workshop.factory else "",
                    report_date=today,
                    shift_code=s.code,
                    shift_name=s.name,
                    start_time=s.start_time,
                    end_time=s.end_time,
                    crosses_midnight=False,
                    display_label=f"{s.name} ({today.strftime('%d/%m/%Y')})",
                    form_code=workshop.default_form_code,
                )

    # Mặc định rơi về ca đầu tiên không qua đêm (VD mở lúc 17h30 sau ca ngày 07:00-17:00)
    fallback = next((s for s in candidates if not s.crosses_midnight), None) or (
        candidates[0] if candidates else None
    )
    if fallback:
        return ResolvedShiftInfo(
            workshop_code=workshop.code,
            workshop_name=workshop.name,
            factory_name=workshop.factory.name if workshop.factory else "",
            report_date=today,
            shift_code=fallback.code,
            shift_name=fallback.name,
            start_time=fallback.start_time,
            end_time=fallback.end_time,
            crosses_midnight=fallback.crosses_midnight,
            display_label=f"{fallback.name} ({today.strftime('%d/%m/%Y')})",
            form_code=workshop.default_form_code,
        )

    return ResolvedShiftInfo(
        workshop_code=workshop.code,
        workshop_name=workshop.name,
        factory_name=workshop.factory.name if workshop.factory else "",
        report_date=today,
        shift_code="CA_NGAY",
        shift_name="Ca ngày (07:00–17:00)",
        start_time="07:00",
        end_time="17:00",
        crosses_midnight=False,
        display_label=f"Ca ngày ({today.strftime('%d/%m/%Y')})",
        form_code=workshop.default_form_code,
    )


def build_shift_info_for_date(
    workshop: WorkshopUnit,
    shift: Shift,
    report_date: date,
) -> ResolvedShiftInfo:
    """Dựng thông tin Ca theo Ngày + Ca do người dùng tự chọn (sửa ca báo cáo)."""
    if shift.crosses_midnight:
        end_d = report_date + timedelta(days=1)
        span = f"{report_date.strftime('%d/%m')} → {end_d.strftime('%d/%m')}"
        label = f"Ca đêm {span}" if workshop.code == "PX_DUC_1" else f"{shift.name} ({span})"
    else:
        label = f"{shift.name} ({report_date.strftime('%d/%m/%Y')})"
    return ResolvedShiftInfo(
        workshop_code=workshop.code,
        workshop_name=workshop.name,
        factory_name=workshop.factory.name if workshop.factory else "",
        report_date=report_date,
        shift_code=shift.code,
        shift_name=shift.name,
        start_time=shift.start_time,
        end_time=shift.end_time,
        crosses_midnight=shift.crosses_midnight,
        display_label=label,
        form_code=workshop.default_form_code,
    )
