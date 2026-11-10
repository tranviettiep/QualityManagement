#!/usr/bin/env python3
"""
VICO QMS — Setup .auth/<role>.json (Playwright storageState) cho 7 vai trò chuẩn
và các phân xưởng thành viên trên môi trường QA (http://localhost:4173 & :8001).
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import httpx

REPO_ROOT = Path(__file__).resolve().parents[2]
AUTH_DIR = REPO_ROOT / ".auth"
API_BASE_URL = os.environ.get("QA_API_BASE_URL", "http://localhost:8001")
FRONTEND_ORIGIN = os.environ.get("QA_FRONTEND_ORIGIN", "http://localhost:4173")

ROLE_EMAILS: dict[str, str] = {
    "ADMIN": "admin@vico.vn",
    "BAN_GIAM_DOC": "chutich@vico.vn",
    "GIAM_DOC_KY_THUAT": "gd.kythuat@vico.vn",
    "KY_SU_NCCN": "kysu.nccn@vico.vn",
    "QT_DU_LIEU_NCCN": "dulieu.nccn@vico.vn",
    "PHONG_KSCL": "kscl@vico.vn",
    "PHAN_XUONG": "hoanthien@vico.vn",
    # Phụ trợ đa phân xưởng cho kiểm thử chéo (Cross-Workshop E2E)
    "PX_GCCK": "gcck@vico.vn",
    "PX_DUC_1": "duc1@vico.vn",
}


def generate_storage_states() -> dict[str, str]:
    AUTH_DIR.mkdir(parents=True, exist_ok=True)
    tokens: dict[str, str] = {}
    with httpx.Client(base_url=API_BASE_URL, timeout=15.0) as client:
        for key, email in ROLE_EMAILS.items():
            resp = client.post("/api/auth/dev-login", json={"email": email})
            if resp.status_code != 200:
                raise RuntimeError(
                    f"Đăng nhập thất bại cho {key} ({email}): HTTP {resp.status_code} {resp.text}"
                )
            data = resp.json()
            token = data["access_token"]
            tokens[key] = token
            storage_state = {
                "cookies": [],
                "origins": [
                    {
                        "origin": FRONTEND_ORIGIN,
                        "localStorage": [
                            {"name": "vico_qms_token", "value": token},
                        ],
                    }
                ],
            }
            out_file = AUTH_DIR / f"{key}.json"
            out_file.write_text(
                json.dumps(storage_state, indent=2, ensure_ascii=False),
                encoding="utf-8",
            )
    print(f"[auth_setup] Đã khởi tạo {len(tokens)} file storageState tại {AUTH_DIR}")
    return tokens


if __name__ == "__main__":
    generate_storage_states()
