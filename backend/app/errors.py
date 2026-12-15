"""Mã lỗi ổn định cho các lỗi có bài hướng dẫn xử lý (xem `errors` trong data/user_guide/guide.json)."""

from fastapi import HTTPException
from pydantic_core import PydanticCustomError

REPORT_LOCKED_24H = "REPORT_LOCKED_24H"
REPORT_SHIFT_EXISTS = "REPORT_SHIFT_EXISTS"
DEFECT_QTY_EXCEEDS = "DEFECT_QTY_EXCEEDS"
VACUUM_PRESSURE_RANGE = "VACUUM_PRESSURE_RANGE"
PIECEWORK_DUPLICATE_SERIAL = "PIECEWORK_DUPLICATE_SERIAL"
PIECEWORK_KCS_REQUIRED = "PIECEWORK_KCS_REQUIRED"
PIECEWORK_UNIT_PRICE_REQUIRED = "PIECEWORK_UNIT_PRICE_REQUIRED"
DRIVE_TOKEN_EXPIRED = "DRIVE_TOKEN_EXPIRED"


class GuidedHTTPException(HTTPException):
    """HTTPException kèm `code`; `detail` giữ nguyên để các màn hình cũ vẫn hiện đúng."""

    def __init__(self, status_code: int, detail: str, code: str):
        super().__init__(status_code=status_code, detail=detail)
        self.code = code


class DefectQtyExceedsError(ValueError):
    pass


def guided_validation_error(code: str, message: str) -> PydanticCustomError:
    """Lỗi kiểm tra dữ liệu (422): `code` nằm ở detail[].type."""
    return PydanticCustomError(code, message.replace("{", "{{").replace("}", "}}"))
