from datetime import UTC, datetime, timedelta
from typing import Annotated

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
        "label": "Giám đốc Kỹ thuật phê duyệt cuối phiếu bổ sung lương khoán",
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
        "key": "dashboard.view_all_workshops",
        "module": "Dashboard Chủ tịch",
        "label": "Xem Dashboard % Hỏng & % Xử lý toàn công ty (Tắt = chỉ xem xưởng mình)",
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
]

ALL_ROLE_CODES = {r["code"] for r in ROLE_DEFINITIONS}
ALL_PERMISSION_KEYS = {str(p["key"]) for p in PERMISSION_DEFINITIONS}

bearer_scheme = HTTPBearer(auto_error=False)


def create_access_token(user: User, expires_hours: int = 24 * 7) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": str(user.id),
        "email": user.email,
        "role": user.role_code,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=expires_hours)).timestamp()),
    }
    return jwt.encode(payload, settings.app_secret_key, algorithm="HS256")


def get_permissions_for_role(db: Session, role_code: str) -> dict[str, bool]:
    rows = db.scalars(
        select(RolePermission).where(RolePermission.role_code == role_code)
    ).all()
    perm_map = {str(p["key"]): False for p in PERMISSION_DEFINITIONS}
    for row in rows:
        perm_map[row.permission_key] = row.is_allowed
    if role_code == "ADMIN":
        perm_map["system_settings.manage_rbac"] = True
    return perm_map


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Chưa đăng nhập hoặc thiếu Bearer token.",
        )

    token = credentials.credentials
    try:
        payload = jwt.decode(token, settings.app_secret_key, algorithms=["HS256"])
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
    return user


def has_permission(db: Session, user: User, permission_key: str) -> bool:
    if user.role_code == "ADMIN" and permission_key == "system_settings.manage_rbac":
        return True
    row = db.scalar(
        select(RolePermission).where(
            RolePermission.role_code == user.role_code,
            RolePermission.permission_key == permission_key,
        )
    )
    return bool(row and row.is_allowed)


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
