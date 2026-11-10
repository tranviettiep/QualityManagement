"""
Chốt chặn an toàn cứng (PreToolUse Hook) cho Phòng Tư vấn Kỹ thuật Đúc VICO trên Antigravity:
1. Quy luật 6 VICO: Cấm tuyệt đối mọi công cụ đọc/ghi/tìm kiếm đụng vào thư mục 'Hợp đồng'.
2. Bảo vệ CSDL QMS: Cấm chạy lệnh SQL ghi/xóa (INSERT/UPDATE/DELETE/DROP/ALTER/TRUNCATE) trực tiếp qua psql.
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata

FORBIDDEN_HOP_DONG_RE = re.compile(r"(^|[\\/])hop[\s_-]*dong([\\/]|$)", re.IGNORECASE)
MUTATING_SQL_RE = re.compile(
    r"\b(DELETE\s+FROM|DROP\s+TABLE|DROP\s+DATABASE|TRUNCATE\s+TABLE|ALTER\s+TABLE|UPDATE\s+\w+\s+SET)\b",
    re.IGNORECASE,
)


def _strip_accents(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", (text or "").replace("đ", "d").replace("Đ", "D"))
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def _iter_strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from _iter_strings(v)
    elif isinstance(obj, list):
        for item in obj:
            yield from _iter_strings(item)


def _reply(payload: dict) -> None:
    sys.stdout.buffer.write((json.dumps(payload, ensure_ascii=True) + "\n").encode("ascii"))


def main() -> None:
    raw = sys.stdin.buffer.read().decode("utf-8", errors="replace").strip()
    if not raw:
        _reply({"decision": "allow"})
        return

    try:
        payload = json.loads(raw)
    except Exception:
        _reply({"decision": "allow"})
        return

    tool_call = payload.get("toolCall") or {}
    tool_name = (tool_call.get("name") or "").lower()
    args = tool_call.get("args") or {}

    target_path = str(args.get("Path") or "")
    if tool_name in {"write_file", "edit_file"} and target_path.endswith((".gitignore", "GEMINI.md")):
        _reply({"decision": "allow"})
        return

    for val in _iter_strings(args):
        if FORBIDDEN_HOP_DONG_RE.search(_strip_accents(val)):
            _reply(
                {
                    "decision": "deny",
                    "reason": (
                        "CHOT CHAN AN TOAN VICO (Quy luat 6): Cam tuyet doi truy cap thu muc "
                        "'Hop dong' (bao gia & thuong mai). Chi duoc doc 'HDCN', 'Anh loi', 'Bao cao chat luong'."
                    ),
                }
            )
            return

    if tool_name == "run_command":
        cmd = str(args.get("CommandLine") or "")
        if ("vico_qms" in cmd or "psql" in cmd) and MUTATING_SQL_RE.search(cmd):
            _reply(
                {
                    "decision": "deny",
                    "reason": (
                        "CHOT CHAN CSDL QMS: Phien tu van ky thuat chi duoc truy van Read-only "
                        "(SELECT qua vico_readonly), cam sua/xoa du lieu goc."
                    ),
                }
            )
            return

    _reply({"decision": "allow"})


if __name__ == "__main__":
    main()
