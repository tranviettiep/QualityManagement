from __future__ import annotations

import hashlib
import math
import re

from sqlalchemy.orm import Session

from app.services.ai_gateway_service import (
    LOCAL_EMBEDDING_TAG,
    try_remote_semantic_embedding_1536,
)
from app.services.code_generator import strip_vietnamese_accents

EMBEDDING_DIM = 1536


def _deterministic_ngram_embedding(text: str) -> list[float]:
    """
    Bộ sinh vector 1536 chiều chuẩn hóa L2 cục bộ (Feature Hashing trên word + char 3-gram).
    Làm phương án dự phòng 0 USD khi chưa gắn API key, lỗi mạng hoặc chạm trần chi phí.
    """
    vec = [0.0] * EMBEDDING_DIM
    cleaned = strip_vietnamese_accents((text or "").lower())
    tokens = re.findall(r"[a-z0-9]+", cleaned)
    if not tokens:
        vec[0] = 1.0
        return vec

    features: list[tuple[str, float]] = []
    for tok in tokens:
        features.append((f"w:{tok}", 2.0))
        if len(tok) >= 3:
            for i in range(len(tok) - 2):
                features.append((f"c:{tok[i:i+3]}", 0.7))
    for i in range(len(tokens) - 1):
        features.append((f"bi:{tokens[i]}_{tokens[i+1]}", 1.5))

    for feat, weight in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        h = int.from_bytes(digest, "little")
        idx = h % EMBEDDING_DIM
        sign = 1.0 if ((h >> 32) & 1) == 0 else -1.0
        vec[idx] += sign * weight

    norm = math.sqrt(sum(v * v for v in vec))
    if norm > 1e-9:
        vec = [round(v / norm, 6) for v in vec]
    else:
        vec[0] = 1.0
    return vec


def compute_text_embedding_with_model(
    db: Session,
    text: str,
    *,
    actor_email: str | None = None,
) -> tuple[list[float], str]:
    """
    Ưu tiên tạo vector ngữ nghĩa 1536 chiều qua API trả phí (nếu đã cấu hình & chưa chạm trần 300 USD),
    và tự động dự phòng về bộ băm cục bộ `local-ngram-v1` khi offline/chưa cấu hình.
    Luôn trả kèm nhãn `embedding_model` để chống trộn lẫn không gian vector.
    """
    remote = try_remote_semantic_embedding_1536(db, text, actor_email=actor_email)
    if remote is not None:
        return remote
    return _deterministic_ngram_embedding(text), LOCAL_EMBEDDING_TAG


def compute_text_embedding(db: Session, text: str) -> list[float]:
    vec, _ = compute_text_embedding_with_model(db, text)
    return vec
