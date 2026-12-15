"""Trường chữ bắt buộc: toàn dấu cách cũng coi là bỏ trống."""

from fastapi import HTTPException

MIN_REASON_LENGTH = 5


def require_text(value: str | None, message: str, min_length: int = 1) -> str:
    text = (value or "").strip()
    if len(text) < min_length:
        raise HTTPException(status_code=400, detail=message)
    return text
