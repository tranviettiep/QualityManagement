import re
import unicodedata
from collections.abc import Iterable

# Phụ lục A — 25 Mã Nhóm Sản phẩm chuẩn (Quy định 6.3.1)
CANONICAL_PRODUCT_GROUPS: list[tuple[str, str]] = [
    ("AL", "Alkatop – WW"),
    ("AU", "Auger – VAUTID"),
    ("BA", "Bạc"),
    ("BC", "Bích"),
    ("BI", "Bi"),
    ("BL", "Bulong"),
    ("HN", "Hàm nghiền"),
    ("CX", "Cánh xoắn"),
    ("BR", "Bánh răng"),
    ("BU", "Búa"),
    ("CE", "Cheek Plate – TFG"),
    ("CO", "Concave – TFG"),
    ("CS", "CS-CR"),
    ("CV", "Nutcover – TFG"),
    ("OM", "Omega – WW"),
    ("DA", "Dao"),
    ("IS", "Ishizue – WW"),
    ("L", "L-CR"),
    ("O", "Ống"),
    ("MA", "Mẫu"),
    ("PT", "Phụ tùng chung"),
    ("SA", "Sàng"),
    ("TA", "Dạng tấm"),
    ("TL", "Tấm lót"),
    ("TY", "Taytona – TFG"),
]

GROUP_CODE_PATTERN = re.compile(r"^[A-Z]{1,2}$")
CUSTOMER_CODE_PATTERN = re.compile(r"^[0-9A-ZĐ]{1,16}$")


def strip_vietnamese_accents(text: str) -> str:
    text = text.replace("đ", "d").replace("Đ", "D")
    normalized = unicodedata.normalize("NFD", text)
    return "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn")


def normalize_group_code(group_code: str) -> str:
    cleaned = group_code.strip().upper()
    if not GROUP_CODE_PATTERN.match(cleaned):
        raise ValueError(
            f"Mã nhóm sản phẩm '{group_code}' không hợp lệ (bắt buộc 1–2 chữ cái in hoa, VD: IS, AL, L, O)."
        )
    return cleaned


def normalize_customer_code(customer_code: str) -> str:
    cleaned = customer_code.strip().upper().replace(" ", "")
    if not CUSTOMER_CODE_PATTERN.match(cleaned):
        raise ValueError(
            f"Mã khách hàng '{customer_code}' không hợp lệ (chỉ dùng chữ cái/số in hoa không dấu cách, VD: WW, CH, ĐPHU, 0NVA)."
        )
    return cleaned


def suggest_individual_customer_code(
    full_name: str, existing_codes: Iterable[str] = ()
) -> str:
    """
    Quy định 6.1.1 — Khách hàng lẻ:
    0 + các chữ cái viết tắt trong tên khách hàng (VD: Nguyễn Văn Anh -> 0NVA).
    Trường hợp trùng tên bổ sung 1, 2... sau số 0 (0NVA -> 01NVA -> 02NVA).
    """
    words = [w for w in strip_vietnamese_accents(full_name).upper().split() if w.isalnum() or any(c.isalpha() for c in w)]
    initials = "".join(re.sub(r"[^A-Z0-9]", "", w)[0] for w in words if re.sub(r"[^A-Z0-9]", "", w))
    if not initials:
        raise ValueError("Không thể trích xuất chữ cái viết tắt từ tên khách hàng lẻ.")

    existing_upper = {c.strip().upper() for c in existing_codes}
    base_candidate = f"0{initials}"
    if base_candidate not in existing_upper:
        return base_candidate

    idx = 1
    while True:
        candidate = f"0{idx}{initials}"
        if candidate not in existing_upper:
            return candidate
        idx += 1


def format_seq(seq: int) -> str:
    if seq < 1:
        raise ValueError("Số thứ tự bản vẽ / chi tiết phải >= 1.")
    return f"{seq:02d}"


def resolve_effective_group_code(
    group_code: str,
    *,
    is_multi_part_drawing: bool = False,
    is_multi_group_drawing: bool = False,
) -> str:
    """
    Quy định III.2: Bản vẽ có nhiều hơn 1 sản phẩm và đặc tính thuộc nhiều nhóm khác nhau
    -> Mặc định XX = PT (Phụ tùng chung).
    """
    norm_group = normalize_group_code(group_code)
    if is_multi_part_drawing and is_multi_group_drawing:
        return "PT"
    return norm_group


def generate_product_code(
    *,
    group_code: str,
    customer_code: str,
    drawing_seq: int,
    is_multi_part_drawing: bool = False,
    is_multi_group_drawing: bool = False,
    part_seq: int | None = None,
) -> str:
    """
    Quy định III — Cách đặt Mã sản phẩm:
    - Bản vẽ chỉ có 1 SP: XX.YYzz (VD: IS.WW01, L.CR01, O.WW01)
    - Bản vẽ có >1 SP: XX.YYzz.aa (VD: BU.CH01.01, hoặc PT.CH01.01 nếu đa nhóm)
    """
    xx = resolve_effective_group_code(
        group_code,
        is_multi_part_drawing=is_multi_part_drawing,
        is_multi_group_drawing=is_multi_group_drawing,
    )
    yy = normalize_customer_code(customer_code)
    zz = format_seq(drawing_seq)

    if is_multi_part_drawing:
        if part_seq is None:
            raise ValueError("Bản vẽ nhiều sản phẩm bắt buộc có số thứ tự chi tiết (aa >= 1).")
        aa = format_seq(part_seq)
        return f"{xx}.{yy}{zz}.{aa}"

    return f"{xx}.{yy}{zz}"


def generate_accompanying_doc_codes(
    *,
    group_code: str,
    customer_code: str,
    drawing_seq: int,
    doc_version: int = 1,
    is_multi_part_drawing: bool = False,
    is_multi_group_drawing: bool = False,
) -> dict[str, str]:
    """
    Quy định II — Gợi ý mã bản vẽ & tài liệu công nghệ đi kèm:
    - CN-BVKT-YY-MãKHxx-Vzz (VD: CN-BVKT-IS-WW01-V01)
    - CN-BVCN-YY-MãKHxx-Vzz (VD: CN-BVCN-IS-WW01-V01)
    - CN-BVK-YY-MãKHxx-Vzz  (VD: CN-BVK-IS-WW01-V01)
    - CN-BVM-YY-MãKHxx-Vzz  (VD: CN-BVM-IS-WW01-V01)
    - HDCN-YY-MãKHxx        (VD: HDCN-IS-WW01)
    - HDNL-YY-MãKH-XX       (VD: HDNL-IS-WW-01)
    """
    grp = resolve_effective_group_code(
        group_code,
        is_multi_part_drawing=is_multi_part_drawing,
        is_multi_group_drawing=is_multi_group_drawing,
    )
    cust = normalize_customer_code(customer_code)
    seq_str = format_seq(drawing_seq)
    ver_str = format_seq(doc_version)

    return {
        "BVKT": f"CN-BVKT-{grp}-{cust}{seq_str}-V{ver_str}",
        "BVCN": f"CN-BVCN-{grp}-{cust}{seq_str}-V{ver_str}",
        "BVK": f"CN-BVK-{grp}-{cust}{seq_str}-V{ver_str}",
        "BVM": f"CN-BVM-{grp}-{cust}{seq_str}-V{ver_str}",
        "HDCN": f"HDCN-{grp}-{cust}{seq_str}",
        "HDNL": f"HDNL-{grp}-{cust}-{seq_str}",
    }


def generate_shared_hdcn_code(customer_code: str, drawing_seqs: Iterable[int]) -> str:
    """
    Quy định II.6 — HDCN dùng chung: HDCN-MãKH(xx,yy,zz,...) -> VD: HDCN-WW(01,02,03)
    """
    cust = normalize_customer_code(customer_code)
    seqs = [format_seq(s) for s in sorted(set(drawing_seqs))]
    if not seqs:
        raise ValueError("Cần ít nhất 1 số thứ tự bản vẽ để sinh mã HDCN dùng chung.")
    return f"HDCN-{cust}({','.join(seqs)})"
