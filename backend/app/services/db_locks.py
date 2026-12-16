from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

# Khóa cố định cho từng loại mã tự tăng (chỉ cần khác nhau, không đổi giữa các phiên bản)
LOCK_DEFECT_TICKET_CODE = 720_001
LOCK_CUSTOMER_COMPLAINT_CODE = 720_002
LOCK_KAIZEN_PROJECT_CODE = 720_003
# Sinh Mã SP chuẩn (tạo mới / duyệt đề xuất / import Excel): bấm liên tục không còn trùng mã, trùng SP
LOCK_PRODUCT_CODE = 720_004


# Khóa theo TỪNG báo cáo ngày (BM.04.02 / BM.04.03): lưu, tải ảnh, xóa ảnh của cùng 1 báo cáo
# chạy lần lượt; báo cáo khác nhau vẫn chạy song song.
LOCK_DAILY_REPORT = 721_001


def lock_daily_report(db: Session, report_id: int) -> None:
    """
    Xếp hàng mọi thao tác GHI lên cùng 1 báo cáo ngày. Bấm 'Cập nhật' rồi 'Xuất ảnh Zalo' liên tiếp
    (hoặc lưu từ 2 máy) trước đây chạy chồng nhau: cả hai cùng xóa-dựng-lại các dòng -> nhân đôi dòng,
    ảnh tải lên dòng vừa bị xóa nên mất. Phải gọi TRƯỚC khi đọc báo cáo để thấy dữ liệu mới nhất.
    Khóa tự nhả khi giao dịch commit hoặc rollback.
    """
    db.execute(select(func.pg_advisory_xact_lock(LOCK_DAILY_REPORT, report_id)))


def lock_code_sequence(db: Session, lock_key: int) -> None:
    """
    Xếp hàng các giao dịch cùng sinh một loại mã (KPH-/KN-/DA-) để không trùng mã khi bấm song song.
    Khóa tự nhả khi giao dịch commit hoặc rollback.
    """
    db.execute(select(func.pg_advisory_xact_lock(lock_key)))
