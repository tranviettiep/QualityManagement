from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

# Khóa cố định cho từng loại mã tự tăng (chỉ cần khác nhau, không đổi giữa các phiên bản)
LOCK_DEFECT_TICKET_CODE = 720_001
LOCK_CUSTOMER_COMPLAINT_CODE = 720_002
LOCK_KAIZEN_PROJECT_CODE = 720_003


def lock_code_sequence(db: Session, lock_key: int) -> None:
    """
    Xếp hàng các giao dịch cùng sinh một loại mã (KPH-/KN-/DA-) để không trùng mã khi bấm song song.
    Khóa tự nhả khi giao dịch commit hoặc rollback.
    """
    db.execute(select(func.pg_advisory_xact_lock(lock_key)))
