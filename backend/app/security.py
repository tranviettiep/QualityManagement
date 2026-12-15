from datetime import UTC, datetime, timedelta
import hashlib
import hmac
import secrets
from typing import Annotated, Any

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.config import settings
from app.database import get_db
from app.models import RolePermission, User

# 5 Vai trò hệ thống (Phần II & Phần III — LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md)
ROLE_DEFINITIONS: list[dict[str, str]] = [
    {
        "code": "PHAN_XUONG",
        "name": "Phân xưởng (Đúc 1, NL1, GCCK, Hoàn thiện)",
        "description": "Tài khoản máy tính chung từng phân xưởng: nhập báo cáo ngày, sửa trong 24h, kê khai lương phát sinh, đề xuất SP mới.",
    },
    {
        "code": "PHONG_KSCL",
        "name": "Phòng KSCL (KCS)",
        "description": "Kiểm tra xác nhận hàng lỗi/hủy hằng ngày tại hiện trường & thẩm tra phiếu bổ sung lương khoán trước khi trình GĐKT.",
    },
    {
        "code": "QT_DU_LIEU_NCCN",
        "name": "Chuyên trách Dữ liệu NCCN",
        "description": "Quản trị Danh mục chuẩn, bộ sinh Mã SP, liên kết Folder Google Drive, duyệt đề xuất SP mới, nạp tài liệu.",
    },
    {
        "code": "KY_SU_NCCN",
        "name": "Kỹ sư NCCN / Thư ký họp",
        "description": "Điều hành Họp Công nghệ, lập Phương án v1/v2 cho Hồ sơ KPH, theo dõi Dự án Cải tiến & Hồ sơ Kỹ thuật SP.",
    },
    {
        "code": "GIAM_DOC_KY_THUAT",
        "name": "Giám đốc Kỹ thuật",
        "description": "Phê duyệt Phiếu bổ sung lương khoán, các Dự án & Báo cáo Cải tiến công nghệ, chỉ đạo Họp Công nghệ và chuẩn hóa Kho Tri Thức.",
    },
    {
        "code": "BAN_GIAM_DOC",
        "name": "Chủ tịch / Ban Giám đốc",
        "description": "Xem Dashboard tỷ lệ Hỏng & Xử lý theo xưởng, chỉ đạo & duyệt Phương án, tra cứu Hồ sơ Kỹ thuật SP.",
    },
    {
        "code": "ADMIN",
        "name": "Admin Hệ thống",
        "description": "Toàn quyền quản trị hệ thống, tài khoản và ma trận phân quyền RBAC.",
    },
]

# Ma trận phân quyền mặc định theo đúng Phần III (LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md)
PERMISSION_DEFINITIONS: list[dict[str, object]] = [
    {
        "key": "reports.view_own",
        "module": "Báo cáo ngày",
        "label": "Xem sổ & chi tiết báo cáo chất lượng của riêng phân xưởng mình",
        "defaults": {
            "PHAN_XUONG": True,
            "PHONG_KSCL": True,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "reports.view_all",
        "module": "Báo cáo ngày",
        "label": "Xem sổ báo cáo chất lượng của tất cả phân xưởng (NCCN & Quản lý)",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": True,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "reports.create_edit_own_24h",
        "module": "Báo cáo ngày",
        "label": "Lập & tự sửa báo cáo ngày xưởng mình (trong 24h)",
        "defaults": {
            "PHAN_XUONG": True,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": False,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": False,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "reports.unlock_override_24h",
        "module": "Báo cáo ngày",
        "label": "Mở khóa / sửa báo cáo ngày đã quá 24h",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": False,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "piecework.view",
        "module": "Lương phát sinh (Lỗi/Hủy)",
        "label": "Xem sổ thống kê hàng lỗi/hủy & phiếu bổ sung lương khoán công đoạn",
        "defaults": {
            "PHAN_XUONG": True,
            "PHONG_KSCL": True,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "piecework.create_edit_own",
        "module": "Lương phát sinh (Lỗi/Hủy)",
        "label": "Kê khai dòng hàng lỗi/hủy & lập phiếu bổ sung lương khoán phân xưởng mình",
        "defaults": {
            "PHAN_XUONG": True,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": False,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": False,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "piecework.verify_kscl",
        "module": "Lương phát sinh (Lỗi/Hủy)",
        "label": "KCS xác nhận hàng lỗi/hủy hằng ngày & Phòng KSCL thẩm tra phiếu tổng hợp kỳ",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": True,
            "QT_DU_LIEU_NCCN": False,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": False,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "piecework.approve_tech_director",
        "module": "Lương phát sinh (Lỗi/Hủy)",
        "label": "GĐKT (hoặc BGĐ duyệt thay) phê duyệt cuối phiếu bổ sung lương khoán",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": False,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": False,
        },
    },
    {
        "key": "products.propose_new",
        "module": "Danh mục & NCCN Hub",
        "label": "Đề xuất Sản phẩm mới khi gặp mã chưa có",
        "defaults": {
            "PHAN_XUONG": True,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": False,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "catalog.view",
        "module": "Danh mục & NCCN Hub",
        "label": "Xem tra cứu Danh mục chuẩn, Mã SP, Folder Drive, KB (Ẩn với xưởng)",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": True,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "catalog.manage",
        "module": "Danh mục & NCCN Hub",
        "label": "Quản trị Danh mục chuẩn, duyệt SP mới, tạo Mã SP & Folder Drive",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": False,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "kb.curate",
        "module": "Kho Tri Thức & AI",
        "label": "Nạp tài liệu đa định dạng, duyệt R&D đối chiếu & cập nhật Hồ sơ nền nhà máy",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "kb.view_restricted",
        "module": "Kho Tri Thức & AI",
        "label": "Xem Sách chuyên ngành & Tài liệu độc quyền hạn chế (REFERENCE_BOOK)",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "tech_meeting.view",
        "module": "Họp Công nghệ",
        "label": "Xem Bảng tổng hợp lỗi, Chương trình họp & Hồ sơ KPH",
        "defaults": {
            "PHAN_XUONG": True,
            "PHONG_KSCL": True,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "tech_meeting.view_complaints",
        "module": "Họp Công nghệ",
        "label": "Xem Khiếu nại khách hàng, tên khách hàng trên Hồ sơ KPH & bản tóm tắt KPH cho AI",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": True,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "tech_meeting.manage",
        "module": "Họp Công nghệ",
        "label": "Điều hành Họp Công nghệ & Phê duyệt Phương án / Đóng Hồ sơ KPH",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": False,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "tech_meeting.approve_lesson",
        "module": "Họp Công nghệ",
        "label": "Phê duyệt Thẻ bài học kinh nghiệm của Hồ sơ KPH chuyển chính thức vào Kho Tri Thức",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": False,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "kaizen.view",
        "module": "Dự án Cải tiến",
        "label": "Xem Dự án & Chương trình Cải tiến, đọc báo cáo dự án trên App",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "kaizen.manage",
        "module": "Dự án Cải tiến",
        "label": "Tạo, cập nhật Dự án Cải tiến, task nhỏ & lập báo cáo dự án",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": False,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "kaizen.approve",
        "module": "Dự án Cải tiến",
        "label": "Phê duyệt nghiệm thu Dự án Cải tiến & Duyệt Báo cáo dự án sang Hoàn thành",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": False,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "ai_chat.access",
        "module": "Hồ sơ Kỹ thuật SP",
        "label": "Tra cứu Hồ sơ Kỹ thuật SP tổng hợp (Ẩn hoàn toàn với Phân xưởng)",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "product_dossier.edit",
        "module": "Hồ sơ Kỹ thuật SP",
        "label": "Tải ảnh hiện trường & đồng bộ Drive trong Hồ sơ Kỹ thuật SP",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "dashboard.view_all_workshops",
        "module": "Dashboard Chủ tịch",
        "label": "Xem Dashboard % Hỏng & % Xử lý toàn công ty (Tắt = không vào được Dashboard)",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": True,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "system_settings.manage_rbac",
        "module": "Quản trị Hệ thống",
        "label": "Cài đặt Phân quyền RBAC & Quản lý Tài khoản",
        "defaults": {
            "PHAN_XUONG": False,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": False,
            "KY_SU_NCCN": False,
            "GIAM_DOC_KY_THUAT": False,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
    {
        "key": "lfc_ops.view",
        "module": "Đúc 1 LFC & Chân không",
        "label": "Xem kế hoạch đúc, rung chèn LFC, bãi rót & biểu đồ chân không 1 Hz",
        "defaults": {
            "PHAN_XUONG": True,
            "PHONG_KSCL": True,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": True,
            "BAN_GIAM_DOC": True,
            "ADMIN": True,
        },
    },
    {
        "key": "lfc_ops.operate",
        "module": "Đúc 1 LFC & Chân không",
        "label": "Import kế hoạch đúc, xếp thùng rung chèn & thao tác bấm giờ bãi rót LFC",
        "defaults": {
            "PHAN_XUONG": True,
            "PHONG_KSCL": False,
            "QT_DU_LIEU_NCCN": True,
            "KY_SU_NCCN": True,
            "GIAM_DOC_KY_THUAT": False,
            "BAN_GIAM_DOC": False,
            "ADMIN": True,
        },
    },
]

ALL_ROLE_CODES = {r["code"] for r in ROLE_DEFINITIONS}
ALL_PERMISSION_KEYS = {str(p["key"]) for p in PERMISSION_DEFINITIONS}

# Quyền thao tác chỉ có hiệu lực khi còn ít nhất một quyền xem tương ứng: tắt quyền xem là chặn luôn cả ghi.
PERMISSION_PREREQUISITES: dict[str, tuple[str, ...]] = {
    "reports.create_edit_own_24h": ("reports.view_own", "reports.view_all"),
    "reports.unlock_override_24h": ("reports.view_own", "reports.view_all"),
    "piecework.create_edit_own": ("piecework.view",),
    "piecework.verify_kscl": ("piecework.view",),
    "piecework.approve_tech_director": ("piecework.view",),
    "catalog.manage": ("catalog.view",),
    "kb.curate": ("catalog.view",),
    "tech_meeting.view_complaints": ("tech_meeting.view",),
    "tech_meeting.manage": ("tech_meeting.view",),
    "tech_meeting.approve_lesson": ("tech_meeting.view",),
    "kaizen.manage": ("kaizen.view",),
    "kaizen.approve": ("kaizen.view",),
    "product_dossier.edit": ("ai_chat.access",),
    "lfc_ops.operate": ("lfc_ops.view",),
}

bearer_scheme = HTTPBearer(auto_error=False)

PASSWORD_HASH_SCHEME = "pbkdf2_sha256"
PASSWORD_HASH_ITERATIONS = 600_000
MIN_PASSWORD_LENGTH = 6
MAX_PASSWORD_LENGTH = 128
MAX_SESSION_DAYS = 30


def validate_password_strength(raw_password: str) -> str:
    """Kiểm tra độ dài hợp lệ của mật khẩu người dùng."""
    if not raw_password or not raw_password.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mật khẩu không được để trống.",
        )
    if len(raw_password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Mật khẩu phải có ít nhất {MIN_PASSWORD_LENGTH} ký tự.",
        )
    if len(raw_password) > MAX_PASSWORD_LENGTH:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Mật khẩu không được vượt quá {MAX_PASSWORD_LENGTH} ký tự.",
        )
    return raw_password


def hash_password(password: str, iterations: int = PASSWORD_HASH_ITERATIONS) -> str:
    """Băm mật khẩu bằng PBKDF2-HMAC-SHA256 với salt ngẫu nhiên 16 byte."""
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"{PASSWORD_HASH_SCHEME}${iterations}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    """Kiểm tra mật khẩu khớp với chuỗi băm PBKDF2 đã lưu."""
    if not stored_hash or not password:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 4:
        return False
    scheme, iter_str, salt_hex, hash_hex = parts
    if scheme != PASSWORD_HASH_SCHEME:
        return False
    try:
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        expected_dk = bytes.fromhex(hash_hex)
    except ValueError:
        return False
    if iterations <= 0:
        return False
    candidate_dk = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, iterations
    )
    return hmac.compare_digest(candidate_dk, expected_dk)


def _password_version(user: User) -> int:
    """Đổi theo mỗi lần đổi/đặt lại mật khẩu, nên token cấp trước đó hết hiệu lực ngay."""
    if user.password_updated_at is None:
        return 0
    return int(user.password_updated_at.timestamp() * 1_000_000)


def create_access_token(
    user: User, expires_hours: int = 24 * 7, signed_in_at: int | None = None
) -> str:
    """signed_in_at: thời điểm đăng nhập gốc, giữ nguyên khi gia hạn để phiên không kéo dài vô hạn."""
    now = datetime.now(UTC)
    payload = {
        "sub": str(user.id),
        "email": user.email,
        "role": user.role_code,
        "pv": _password_version(user),
        "signed_in_at": signed_in_at or int(now.timestamp()),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=expires_hours)).timestamp()),
    }
    return jwt.encode(payload, settings.app_secret_key, algorithm="HS256")


def get_role_matrix(db: Session, role_code: str) -> dict[str, bool]:
    """Đúng các ô đã bật/tắt trong ma trận (dùng cho màn hình Phân quyền)."""
    rows = db.scalars(
        select(RolePermission).where(RolePermission.role_code == role_code)
    ).all()
    perm_map = {str(p["key"]): False for p in PERMISSION_DEFINITIONS}
    for row in rows:
        perm_map[row.permission_key] = row.is_allowed
    if role_code == "ADMIN":
        perm_map["system_settings.manage_rbac"] = True
    return perm_map


def _is_effective(matrix: dict[str, bool], permission_key: str) -> bool:
    if not matrix.get(permission_key):
        return False
    needed = PERMISSION_PREREQUISITES.get(permission_key)
    return needed is None or any(matrix.get(k) for k in needed)


def get_permissions_for_role(db: Session, role_code: str) -> dict[str, bool]:
    """Quyền thực tế sau khi áp quyền xem bắt buộc đi kèm."""
    matrix = get_role_matrix(db, role_code)
    return {key: _is_effective(matrix, key) for key in matrix}


def get_session_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    """Người đang đăng nhập, kể cả khi còn nợ việc đổi mật khẩu bắt buộc."""
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Chưa đăng nhập hoặc thiếu Bearer token.",
        )

    try:
        payload = decode_access_token(credentials.credentials)
        user_id = int(payload["sub"])
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn.",
        ) from exc

    user = db.scalar(
        select(User)
        .options(joinedload(User.workshop_unit))
        .where(User.id == user_id, User.is_active.is_(True))
    )
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tài khoản không tồn tại hoặc đã bị khóa.",
        )
    if payload.get("pv") != _password_version(user):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Mật khẩu đã thay đổi hoặc phiên đã cũ. Vui lòng đăng nhập lại.",
        )
    return user


def decode_access_token(token: str) -> dict[str, Any]:
    payload = jwt.decode(token, settings.app_secret_key, algorithms=["HS256"])
    signed_in_at = int(payload.get("signed_in_at") or 0)
    if datetime.now(UTC).timestamp() - signed_in_at > MAX_SESSION_DAYS * 86400:
        raise ValueError("Phiên đã vượt thời hạn tối đa.")
    return payload


def get_current_user(user: Annotated[User, Depends(get_session_user)]) -> User:
    if user.must_change_password:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn cần đổi mật khẩu trước khi tiếp tục sử dụng hệ thống.",
        )
    return user


def get_optional_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[Session, Depends(get_db)],
) -> User | None:
    """Dùng cho trang công khai: có phiên hợp lệ thì trả người dùng, không thì coi như khách."""
    try:
        return get_current_user(get_session_user(credentials, db))
    except HTTPException:
        return None


def has_permission(db: Session, user: User, permission_key: str) -> bool:
    if user.role_code == "ADMIN" and permission_key == "system_settings.manage_rbac":
        return True
    keys = (permission_key, *PERMISSION_PREREQUISITES.get(permission_key, ()))
    matrix = dict(
        db.execute(
            select(RolePermission.permission_key, RolePermission.is_allowed).where(
                RolePermission.role_code == user.role_code,
                RolePermission.permission_key.in_(keys),
            )
        ).all()
    )
    return _is_effective(matrix, permission_key)


def require_permission(permission_key: str):
    def _dep(
        user: Annotated[User, Depends(get_current_user)],
        db: Annotated[Session, Depends(get_db)],
    ) -> User:
        if not has_permission(db, user, permission_key):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Vai trò '{user.role_code}' không có quyền '{permission_key}'.",
            )
        return user

    return _dep


def require_any_permission(*permission_keys: str):
    def _dep(
        user: Annotated[User, Depends(get_current_user)],
        db: Annotated[Session, Depends(get_db)],
    ) -> User:
        if not any(has_permission(db, user, k) for k in permission_keys):
            joined = " | ".join(permission_keys)
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Vai trò '{user.role_code}' không có quyền ({joined}).",
            )
        return user

    return _dep
