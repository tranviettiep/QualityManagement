from __future__ import annotations

import re
from types import SimpleNamespace
from typing import Any

from app.models import DailyReport, Product

CAST_EXPR_RE = re.compile(
    r"^\s*(\d+)\s*[hH]?\s*[xX\*×]\s*(\d+)\s*$"
)


def parse_cast_qty_expr(cast_qty_text: str) -> int:
    """
    Câu 56: Quy ước cột Số lượng đúc dạng 'số chùm * số cái/1 chùm':
    - '22x4' -> 88
    - '7x12' -> 84
    - '4hx1' -> 4
    - '1hx1' -> 1
    - Hoặc số nguyên trực tiếp '15' -> 15
    """
    raw = (cast_qty_text or "").strip()
    if not raw:
        raise ValueError("Số lượng đúc không được để trống.")

    m = CAST_EXPR_RE.match(raw)
    if m:
        clusters = int(m.group(1))
        pcs_per_cluster = int(m.group(2))
        total = clusters * pcs_per_cluster
        if total <= 0:
            raise ValueError(f"Số lượng đúc '{raw}' phải > 0.")
        return total

    if raw.isdigit():
        val = int(raw)
        if val <= 0:
            raise ValueError(f"Số lượng đúc '{raw}' phải > 0.")
        return val

    raise ValueError(
        f"Định dạng Số lượng đúc '{raw}' không hợp lệ (ví dụ hợp lệ: 22x4, 7x12, 4hx1, 10)."
    )


def parse_positive_vacuum_range(text: str | None) -> tuple[float | None, float | None]:
    """
    Mục 5.3: Nhập độ lớn dương ('0.45', '0.45 - 0.6', '0,45 - 0,6').
    Nếu người dùng lỡ gõ dấu âm '-0.45 - -0.6', tự chuyển về độ lớn dương kg/cm².
    """
    if not text or not text.strip():
        return None, None
    normalized = text.replace(",", ".").replace("÷", "-")
    nums = [abs(float(x)) for x in re.findall(r"-?\d+(?:\.\d+)?", normalized)]
    if not nums:
        return None, None
    if len(nums) == 1:
        return nums[0], nums[0]
    return min(nums), max(nums)


def format_negative_vacuum_display(
    vmin: float | None, vmax: float | None, with_unit: bool = True
) -> str:
    """Hiển thị áp suất chân không kèm dấu âm (-0,45 ÷ -0,6 kg/cm²)."""
    if vmin is None and vmax is None:
        return "—"
    unit = " kg/cm²" if with_unit else ""
    fmt = lambda v: f"-{abs(v):g}".replace(".", ",")
    if vmin is not None and vmax is not None:
        if abs(vmin - vmax) < 1e-6:
            return f"{fmt(vmin)}{unit}"
        return f"{fmt(vmin)} ÷ {fmt(vmax)}{unit}"
    val = vmin if vmin is not None else vmax
    return f"{fmt(val or 0)}{unit}"


def compute_pour_speed_kgs(
    weight_kg: float | None, time_s: float | None
) -> float | None:
    if weight_kg is None or time_s is None or time_s <= 0 or weight_kg <= 0:
        return None
    return round(weight_kg / time_s, 2)


_REQ_UNIT_RE = re.compile(r"kg\s*/\s*cm\s*[2²]?|kg\s*/\s*s|°\s*c", re.IGNORECASE)
_REQ_NUM_RE = re.compile(r"\d+(?:[.,]\d+)?")


def parse_requirement_text(text: str | None) -> tuple[float | None, float | None]:
    """
    Đọc ô Yêu cầu ghi theo kiểu bản giấy BM.KTCN.04.02 -> (min, max):
    - '>0,55' -> (0.55, None)   chỉ chặn dưới
    - '<5'    -> (None, 5)      chỉ chặn trên
    - '0,4'   -> (0.4, 0.4)     đúng giá trị
    - '0,4 - 0,6', '1560-1580', '15 - 25 kg/s' -> khoảng
    - 'Max' / chữ không có số -> (None, None) không kiểm tra
    Dấu âm của áp suất chân không được bỏ qua (so theo độ lớn dương).
    """
    s = _REQ_UNIT_RE.sub("", text or "").strip()
    nums = [float(x.replace(",", ".")) for x in _REQ_NUM_RE.findall(s)]
    if not nums:
        return None, None
    if s[0] in ">≥":
        return nums[0], None
    if s[0] in "<≤":
        return None, nums[0]
    if len(nums) == 1:
        return nums[0], nums[0]
    return min(nums[:2]), max(nums[:2])


def effective_requirements(
    product: Product,
    *,
    req_vacuum_text: str | None = None,
    req_temp_text: str | None = None,
    req_speed_text: str | None = None,
) -> SimpleNamespace:
    """Ngưỡng áp dụng cho 1 dòng: ô YC riêng của dòng (nếu có) ưu tiên hơn Danh mục SP."""
    vmin, vmax = (
        parse_requirement_text(req_vacuum_text)
        if req_vacuum_text
        else (product.vacuum_min_kgcm2, product.vacuum_max_kgcm2)
    )
    tmin, tmax = (
        parse_requirement_text(req_temp_text)
        if req_temp_text
        else (product.pour_temp_min_c, product.pour_temp_max_c)
    )
    smin, smax = (
        parse_requirement_text(req_speed_text)
        if req_speed_text
        else (product.pour_speed_min_kgs, product.pour_speed_max_kgs)
    )
    return SimpleNamespace(
        vacuum_min_kgcm2=vmin,
        vacuum_max_kgcm2=vmax,
        pour_temp_min_c=tmin,
        pour_temp_max_c=tmax,
        pour_speed_min_kgs=smin,
        pour_speed_max_kgs=smax,
    )


def evaluate_bm0402_spec_violations(
    product: Product,
    *,
    vacuum_actual_min: float | None,
    vacuum_actual_max: float | None,
    pour_temp_actual_c: float | None,
    pour_speed_actual_kgs: float | None,
) -> dict[str, bool]:
    """
    Tự động kiểm tra vượt ngưỡng so với thông số yêu cầu của Sản phẩm/HDCN:
    - Áp suất chân không so theo độ lớn dương: yêu cầu >0.55 mà thực tế 0.45–0.6 -> 0.45 < 0.55 -> TÔ ĐỎ.
    - Nhiệt độ rót nằm ngoài [pour_temp_min_c, pour_temp_max_c] -> TÔ ĐỎ.
    - Vận tốc rót nằm ngoài [pour_speed_min_kgs, pour_speed_max_kgs] -> TÔ ĐỎ.
    """
    vac_violation = False
    if product.vacuum_min_kgcm2 is not None and vacuum_actual_min is not None:
        if vacuum_actual_min + 1e-6 < product.vacuum_min_kgcm2:
            vac_violation = True
    if product.vacuum_max_kgcm2 is not None and vacuum_actual_max is not None:
        if vacuum_actual_max - 1e-6 > product.vacuum_max_kgcm2:
            vac_violation = True

    temp_violation = False
    if pour_temp_actual_c is not None:
        if (
            product.pour_temp_min_c is not None
            and pour_temp_actual_c + 1e-6 < product.pour_temp_min_c
        ):
            temp_violation = True
        if (
            product.pour_temp_max_c is not None
            and pour_temp_actual_c - 1e-6 > product.pour_temp_max_c
        ):
            temp_violation = True

    speed_violation = False
    if pour_speed_actual_kgs is not None:
        if (
            product.pour_speed_min_kgs is not None
            and pour_speed_actual_kgs + 1e-6 < product.pour_speed_min_kgs
        ):
            speed_violation = True
        if (
            product.pour_speed_max_kgs is not None
            and pour_speed_actual_kgs - 1e-6 > product.pour_speed_max_kgs
        ):
            speed_violation = True

    return {
        "vacuum": vac_violation,
        "temperature": temp_violation,
        "speed": speed_violation,
    }


def compute_bm0402_summary_stats(report: DailyReport) -> dict[str, Any]:
    total_lines = len(report.lines)
    total_pcs = sum((line.cast_total_pcs or 0) for line in report.lines)
    violation_count = sum(1 for line in report.lines if line.has_spec_violation)
    total_photos = sum(len(line.line_attachments) for line in report.lines)
    return {
        "total_lines": total_lines,
        "total_cast_pcs": total_pcs,
        "violation_count": violation_count,
        "total_photos": total_photos,
    }
