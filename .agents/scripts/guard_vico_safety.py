"""
Chốt chặn an toàn cứng (PreToolUse Hook) dùng chung cho toàn bộ máy trạm Phòng NCCN VICO:
1. Quy luật 6 VICO: Cấm tuyệt đối mọi công cụ đọc/ghi/tìm kiếm đụng vào thư mục thương mại
   ('Hợp đồng', 'ĐH,HĐ', 'Đơn hàng', 'Báo giá').
2. Chốt chặn ghi 1 chiều trên Folder Sản phẩm: Cấm ghi đè/sửa file gốc trong 'HDCN/' và 'Ảnh lỗi/'.
3. Bảo vệ CSDL QMS: Cấm chạy lệnh SQL ghi/xóa (INSERT/UPDATE/DELETE/DROP/ALTER/TRUNCATE) lên vico_qms.
"""
from __future__ import annotations

import json
import os
import re
import sys
import unicodedata

FORBIDDEN_COMMERCIAL_DIR_RE = re.compile(
    r"(^|[\\/])(hop[\s_-]*dong|dh[\s,_-]*hd|don[\s_-]*hang|bao[\s_-]*gia)([\\/]|$)",
    re.IGNORECASE,
)
PROTECTED_READONLY_SUBDIR_RE = re.compile(
    r"[\\/](hdcn|anh[\s_-]*loi)[\\/]",
    re.IGNORECASE,
)
MUTATING_SQL_RE = re.compile(
    r"\b(INSERT\s+INTO|DELETE\s+FROM|DROP\s+TABLE|DROP\s+DATABASE|TRUNCATE\s+TABLE|ALTER\s+TABLE|UPDATE\s+\w+\s+SET)\b",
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
    if tool_name in {"write_file", "edit_file"} and target_path.endswith((".gitignore", "GEMINI.md", "AGENTS.md")):
        _reply({"decision": "allow"})
        return

    # 1. Khóa cứng thư mục thương mại (Hợp đồng / ĐH,HĐ / Đơn hàng / Báo giá)
    # Với write_file/edit_file, chỉ kiểm tra đường dẫn Path (không chặn nhầm nội dung văn bản báo cáo)
    strings_to_check = [target_path] if tool_name in {"write_file", "edit_file"} else list(_iter_strings(args))
    for val in strings_to_check:
        if FORBIDDEN_COMMERCIAL_DIR_RE.search(_strip_accents(val)):
            _reply(
                {
                    "decision": "deny",
                    "reason": (
                        "CHOT CHAN AN TOAN VICO (Quy luat 6): Cam tuyet doi truy cap thu muc thuong mai "
                        "('Hop dong' / 'DH,HD' / 'Don hang' / 'Bao gia'). Chi duoc lam viec voi "
                        "'HDCN', 'Anh loi', 'Bao cao chat luong'."
                    ),
                }
            )
            return

    # 2. Khóa ghi đè/sửa file gốc đã tồn tại trong HDCN/ và Ảnh lỗi/
    if tool_name in {"write_file", "edit_file"} and target_path:
        norm_target = _strip_accents(target_path)
        if PROTECTED_READONLY_SUBDIR_RE.search(norm_target):
            if tool_name == "edit_file" or os.path.exists(target_path):
                _reply(
                    {
                        "decision": "deny",
                        "reason": (
                            "CHOT CHAN GHI 1 CHIEU VICO: Khong duoc sua de file goc trong 'HDCN/' hoac 'Anh loi/'. "
                            "Hay xuat bien ban phan tich moi vao 'Bao cao chat luong/YYYY-MM-DD_RCA_<Ma_SP>.md'."
                        ),
                    }
                )
                return

    # 3. Cấm chạy lệnh SQL sửa/xóa trực tiếp lên CSDL QMS
    if tool_name == "run_command":
        cmd = str(args.get("CommandLine") or "")
        if ("vico_qms" in cmd or "psql" in cmd) and MUTATING_SQL_RE.search(cmd):
            _reply(
                {
                    "decision": "deny",
                    "reason": (
                        "CHOT CHAN CSDL QMS: Phien tu van ky thuat NCCN chi duoc truy van Read-only "
                        "(SELECT qua vico_readonly), cam sua/xoa du lieu goc."
                    ),
                }
            )
            return

    _reply({"decision": "allow"})


if __name__ == "__main__":
    main()
