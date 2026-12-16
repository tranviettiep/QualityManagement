from __future__ import annotations

import difflib
import io
import re
import threading
import time
import unicodedata
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

from googleapiclient.errors import HttpError as GoogleHttpError

from app.config import settings
from app.services.code_generator import strip_vietnamese_accents

# Quy ước bất di bất dịch (Mục 4 & Quy luật 6):
# 4 thư mục con chuẩn trong mỗi folder Sản phẩm trên Drive
PRODUCT_REQUIRED_SUBFOLDERS: tuple[str, ...] = (
    "HDCN",
    "Hợp đồng",
    "Ảnh lỗi",
    "Báo cáo chất lượng",
)

# Bộ đọc AI RAG đọc thư mục con được phép ('HDCN', 'Báo cáo chất lượng') VÀ tài liệu kỹ thuật
# đặt trực tiếp ở gốc folder Sản phẩm, nhưng TUYỆT ĐỐI bỏ qua Hợp đồng / ĐH,HĐ / Báo giá / Ảnh lỗi.
RAG_ALLOWED_SUBFOLDERS: frozenset[str] = frozenset({"HDCN", "Báo cáo chất lượng"})
RAG_FORBIDDEN_SUBFOLDERS: frozenset[str] = frozenset(
    {"Hợp đồng", "ĐH,HĐ", "ĐH, HĐ", "Đơn hàng", "Báo giá"}
)
RAG_DIRECT_DOC_EXTENSIONS: tuple[str, ...] = (
    ".pdf",
    ".docx",
    ".xlsx",
    ".xlsm",
    ".pptx",
    ".md",
    ".txt",
    ".csv",
)
RAG_FORBIDDEN_FILE_KEYWORDS: tuple[str, ...] = (
    "hợp đồng",
    "hop dong",
    "hop_dong",
    "đh,hđ",
    "dh,hd",
    "dh_hd",
    "đơn hàng",
    "don hang",
    "don_hang",
    "báo giá",
    "bao gia",
    "bao_gia",
    "contract",
    "quotation",
)
# Tên tệp / thư mục mang các từ này là giấy tờ thương mại (Quy luật an toàn số 6)
_CONFIDENTIAL_ACCENTED = ("hợp đồng", "báo giá", "đơn hàng", "đh,hđ")
_CONFIDENTIAL_PLAIN = re.compile(
    r"(?<![a-z])(?:hop[ _\-]*dong|bao[ _\-]*gia|don[ _\-]*hang|dh[ _,\-]*hd|contracts?|quotations?)(?![a-z])"
)


def is_confidential_name(name: str) -> bool:
    raw = unicodedata.normalize("NFC", name or "").lower()
    if any(word in raw for word in _CONFIDENTIAL_ACCENTED):
        return True
    # "Đảm bảo gia công" không phải "báo giá"
    plain = strip_vietnamese_accents(raw.replace("bảo gia", ""))
    return bool(_CONFIDENTIAL_PLAIN.search(plain.lower()))


IMAGE_FILE_EXTENSIONS: tuple[str, ...] = (
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".bmp",
    ".gif",
)


def is_safe_rag_document_filename(filename: str) -> bool:
    """Chỉ cho phép tệp tài liệu kỹ thuật và chặn tuyệt đối tệp Hợp đồng / Báo giá / Ảnh."""
    raw_lower = (filename or "").strip().lower()
    if not raw_lower or not raw_lower.endswith(RAG_DIRECT_DOC_EXTENSIONS):
        return False
    plain_lower = strip_vietnamese_accents(raw_lower)
    return not any(
        kw in raw_lower or kw in plain_lower for kw in RAG_FORBIDDEN_FILE_KEYWORDS
    )


def is_safe_image_filename(filename: str) -> bool:
    """Chỉ cho phép tệp ảnh và chặn tệp mang từ khóa Hợp đồng / Báo giá."""
    raw_lower = (filename or "").strip().lower()
    if not raw_lower or not raw_lower.endswith(IMAGE_FILE_EXTENSIONS):
        return False
    plain_lower = strip_vietnamese_accents(raw_lower)
    return not any(
        kw in raw_lower or kw in plain_lower for kw in RAG_FORBIDDEN_FILE_KEYWORDS
    )


PROJECT_REPORT_EXTENSIONS: tuple[str, ...] = (
    *RAG_DIRECT_DOC_EXTENSIONS,
    ".json",
    *IMAGE_FILE_EXTENSIONS,
)

GOOGLE_WORKSPACE_EXPORT_MIMES: dict[str, tuple[str, str]] = {
    "application/vnd.google-apps.document": (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".docx",
    ),
    "application/vnd.google-apps.spreadsheet": (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".xlsx",
    ),
    "application/vnd.google-apps.presentation": (
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ".pptx",
    ),
}


def is_safe_project_report_filename(filename: str, allow_no_ext: bool = False) -> bool:
    """Cho phép báo cáo kỹ thuật & ảnh minh họa của dự án cải tiến, chặn Hợp đồng / Báo giá."""
    raw_lower = (filename or "").strip().lower()
    if not raw_lower:
        return False
    if not allow_no_ext and not raw_lower.endswith(PROJECT_REPORT_EXTENSIONS):
        return False
    plain_lower = strip_vietnamese_accents(raw_lower)
    return not any(
        kw in raw_lower or kw in plain_lower for kw in RAG_FORBIDDEN_FILE_KEYWORDS
    )


@dataclass
class ProductDriveTree:
    backend: str
    folder_ref: str
    folder_display_path: str
    subfolders: dict[str, str]


@dataclass
class DriveFileItem:
    name: str
    subfolder: str
    file_ref: str
    size_bytes: int = 0


@dataclass
class LegacyFolderCandidate:
    folder_ref: str
    customer_folder: str
    product_folder: str
    existing_subfolders: list[str] = field(default_factory=list)
    similarity_score: float = 0.0


@dataclass
class StoredPhotoInfo:
    backend: str
    stored_filename: str
    drive_file_ref: str
    drive_web_link: str | None
    size_bytes: int


WORKSHOP_FOLDER_LABELS: dict[str, str] = {
    "PX_HOAN_THIEN": "PX-Hoan-thien",
    "PX_GCCK": "PX-GCCK",
    "PX_NHIET_LUYEN_1": "PX-Nhiet-luyen-1",
    "PX_DUC_1": "PX-Duc-1",
    "PX_DUC_2": "PX-Duc-2",
    "PX_NHIET_LUYEN_2": "PX-Nhiet-luyen-2",
    "PX_MAU_XOP": "PX-Mau-xop",
    "PX_KHUON": "PX-Khuon",
    "PHONG_KSCL": "Phong-KSCL",
}

MIME_TO_IMAGE_EXT: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/bmp": ".bmp",
    "image/gif": ".gif",
}


def sanitize_folder_segment(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*]+', "-", name.strip())
    cleaned = re.sub(r"\s+", " ", cleaned).strip(". ")
    return cleaned or "Unnamed"


def format_report_batch_folder(
    report_date: date,
    workshop_code: str | None,
    shift_code: str | None = None,
) -> str:
    ws_raw = (workshop_code or "PX").strip().upper()
    ws_label = WORKSHOP_FOLDER_LABELS.get(ws_raw)
    if not ws_label:
        tokens = [t for t in re.split(r"[^A-Za-z0-9]+", strip_vietnamese_accents(ws_raw)) if t]
        ws_label = "-".join(tokens) or "PX"

    sc = (shift_code or "").strip().upper()
    shift_suffix = ""
    if sc and sc not in ("CA_NGAY_CHUNG", "CA_NGAY"):
        m_num = re.search(r"CA[_-]?(\d+)", sc)
        if m_num:
            shift_suffix = f"_Ca-{m_num.group(1)}"
        elif "DEM" in sc:
            shift_suffix = "_Ca-dem"
        elif "NGAY" in sc:
            shift_suffix = "_Ca-ngay"
        else:
            s_tokens = [t.capitalize() for t in re.split(r"[^A-Za-z0-9]+", sc) if t]
            if s_tokens:
                shift_suffix = "_" + "-".join(s_tokens[:2])

    return f"{report_date.isoformat()}_{ws_label}{shift_suffix}"


def short_defect_slug(label: str | None, fallback: str = "Anh-loi") -> str:
    if not label or not label.strip():
        return fallback
    first_clause = re.split(r"[,;/()|]+", label.strip())[0].strip()
    ascii_clause = strip_vietnamese_accents(first_clause).lower()
    words = re.findall(r"[a-z0-9]+", ascii_clause)
    if not words:
        return fallback
    picked: list[str] = []
    total_len = 0
    for w in words[:4]:
        if picked and total_len + 1 + len(w) > 22:
            break
        picked.append(w)
        total_len += len(w) + (1 if len(picked) > 1 else 0)
    picked[0] = picked[0].capitalize()
    return "-".join(picked)


def resolve_photo_extension(original_filename: str, mime_type: str = "image/jpeg") -> str:
    ext = Path(original_filename or "").suffix.lower()
    if ext == ".jpeg":
        return ".jpg"
    if ext in IMAGE_FILE_EXTENSIONS:
        return ext
    return MIME_TO_IMAGE_EXT.get((mime_type or "").lower().strip(), ".jpg")


def build_defect_photo_filename(
    *,
    report_date: date,
    product_code: str,
    defect_label: str | None,
    seq_no: int,
    original_filename: str,
    mime_type: str = "image/jpeg",
    fallback_slug: str = "Anh-loi",
) -> str:
    date_part = report_date.strftime("%Y%m%d")
    prod_part = sanitize_folder_segment(product_code).replace(" ", "")
    slug_part = short_defect_slug(defect_label, fallback=fallback_slug)
    ext = resolve_photo_extension(original_filename, mime_type)
    return f"{date_part}_{prod_part}_{slug_part}_{max(seq_no, 1):02d}{ext}"


def next_photo_sequence_for_prefix(existing_filenames: list[str], prefix: str) -> int:
    max_seq = 0
    for fname in existing_filenames:
        if fname and fname.startswith(prefix):
            m = re.match(r"^(\d+)\.", fname[len(prefix) :])
            if m:
                max_seq = max(max_seq, int(m.group(1)))
    return max_seq + 1


def _norm_match_key(text: str) -> str:
    ascii_text = strip_vietnamese_accents(text).lower()
    return re.sub(r"[^a-z0-9]+", " ", ascii_text).strip()


def extract_google_drive_folder_id(raw_input: str) -> str:
    """
    Trích xuất Folder ID từ đường dẫn Google Drive người dùng dán vào hoặc ID trực tiếp.
    Hỗ trợ:
      - https://drive.google.com/drive/folders/<ID>?usp=drive_link
      - https://drive.google.com/drive/u/0/folders/<ID>
      - https://drive.google.com/open?id=<ID>
      - <ID> trực tiếp
    """
    raw = (raw_input or "").strip()
    if not raw:
        raise ValueError("Vui lòng nhập đường dẫn hoặc ID thư mục Google Drive.")

    if "/file/d/" in raw or "docs.google.com/" in raw:
        raise ValueError("Đường dẫn vừa dán là tệp tin, không phải thư mục Google Drive.")

    m_folder = re.search(r"/folders/([A-Za-z0-9_-]{10,})", raw)
    if m_folder:
        return m_folder.group(1)

    m_query = re.search(r"[?&]id=([A-Za-z0-9_-]{10,})", raw)
    if m_query:
        return m_query.group(1)

    if re.fullmatch(r"[A-Za-z0-9_-]{10,}", raw):
        return raw

    raise ValueError(
        "Đường dẫn Google Drive không hợp lệ. Hãy dán link dạng https://drive.google.com/drive/folders/..."
    )


def extract_google_drive_id(ref: str | None) -> str | None:
    """Trích xuất ID Google Drive từ URL hoặc ID thuần; trả None nếu là đường dẫn sandbox nội bộ."""
    raw = (ref or "").strip()
    if not raw:
        return None
    m_folder = re.search(r"/folders/([A-Za-z0-9_-]{10,})", raw)
    if m_folder:
        return m_folder.group(1)
    m_file = re.search(r"/d/([A-Za-z0-9_-]{10,})", raw)
    if m_file:
        return m_file.group(1)
    if "/" not in raw and not any(ch.isspace() for ch in raw) and re.fullmatch(r"[A-Za-z0-9_-]{10,}", raw):
        return raw
    return None


def drive_access_denied_reason(exc: GoogleHttpError) -> str | None:
    """Lý do bỏ qua khi thư mục/tệp không truy cập được (404/403); None nếu là lỗi chung phải báo."""
    status_code = getattr(exc.resp, "status", None)
    if status_code == 404:
        return "Không tìm thấy hoặc chưa được chia sẻ (HTTP 404)"
    if status_code == 403:
        # 403 cũng là mã Google dùng khi vượt hạn mức gọi API / API chưa bật -> không phải lỗi riêng thư mục
        detail = f"{exc} {exc.error_details}".lower()
        if any(k in detail for k in ("ratelimit", "rate limit", "quota", "accessnotconfigured")):
            return None
        return "Không có quyền truy cập (HTTP 403)"
    return None


class DriveAdapter(ABC):
    backend_name: str

    def for_worker_thread(self) -> "DriveAdapter":
        """Bản adapter dùng an toàn trong luồng phụ (ThreadPool). Mặc định dùng lại chính nó."""
        return self

    @abstractmethod
    def resolve_manual_folder_ref(self, raw_input: str) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    def ensure_product_folder_tree(
        self,
        *,
        customer_folder_name: str,
        product_folder_name: str,
        existing_folder_ref: str | None = None,
    ) -> ProductDriveTree:
        raise NotImplementedError

    @abstractmethod
    def inspect_product_folder(self, folder_ref: str) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    def list_rag_allowed_files(self, folder_ref: str) -> list[DriveFileItem]:
        raise NotImplementedError

    @abstractmethod
    def list_defect_photos_in_drive(self, folder_ref: str) -> list[dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def scan_and_suggest_legacy_folders(
        self,
        *,
        customer_name: str,
        customer_aliases: list[str],
        product_code: str,
        product_name: str,
        product_aliases: list[str],
        limit: int = 5,
    ) -> list[LegacyFolderCandidate]:
        raise NotImplementedError

    @abstractmethod
    def save_defect_photo(
        self,
        *,
        product_folder_ref: str,
        batch_folder_name: str,
        original_filename: str,
        content: bytes,
        mime_type: str,
        preferred_filename: str | None = None,
    ) -> StoredPhotoInfo:
        raise NotImplementedError

    @abstractmethod
    def read_photo_bytes(self, drive_file_ref: str) -> bytes:
        raise NotImplementedError

    @abstractmethod
    def delete_defect_photo(self, drive_file_ref: str) -> None:
        raise NotImplementedError

    @abstractmethod
    def save_quality_report_pdf(
        self,
        *,
        product_folder_ref: str,
        filename: str,
        content: bytes,
    ) -> StoredPhotoInfo:
        raise NotImplementedError

    @abstractmethod
    def list_project_report_files(self, folder_ref: str) -> list[dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def save_project_file(
        self,
        *,
        project_code: str,
        project_folder_ref: str | None,
        original_filename: str,
        content: bytes,
        mime_type: str,
    ) -> StoredPhotoInfo:
        raise NotImplementedError

    @abstractmethod
    def read_project_file_bytes(
        self,
        drive_file_ref: str,
        *,
        original_filename: str = "",
        mime_type: str = "",
    ) -> tuple[bytes, str, str]:
        raise NotImplementedError


class LocalSandboxDriveAdapter(DriveAdapter):
    backend_name = "local_sandbox"

    def __init__(self, root_dir: Path) -> None:
        self.root_dir = root_dir.resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def _resolve_safe_ref(self, folder_ref: str) -> Path:
        ref_path = Path(folder_ref)
        target = (ref_path if ref_path.is_absolute() else (self.root_dir / ref_path)).resolve()
        try:
            target.relative_to(self.root_dir)
        except ValueError as exc:
            raise ValueError(f"Đường dẫn '{folder_ref}' nằm ngoài thư mục gốc Drive Sandbox.") from exc
        return target

    def _to_rel_ref(self, path: Path) -> str:
        return path.resolve().relative_to(self.root_dir).as_posix()

    def resolve_manual_folder_ref(self, raw_input: str) -> dict[str, Any]:
        raw = (raw_input or "").strip()
        if not raw:
            raise ValueError("Vui lòng nhập đường dẫn thư mục Sản phẩm.")

        if re.match(r"^https?://", raw, flags=re.IGNORECASE):
            if is_confidential_name(raw):
                raise ValueError("Không được phép gắn đường dẫn Hợp đồng / Báo giá bảo mật.")
            folder_id = extract_google_drive_folder_id(raw)
            rel_ref = f"linked_urls/{sanitize_folder_segment(folder_id)}"
            target = (self.root_dir / rel_ref).resolve()
            target.mkdir(parents=True, exist_ok=True)
            return {
                "folder_ref": rel_ref,
                "display_path": f"Google Drive Link ({folder_id})",
                "web_link": raw,
            }

        target = self._resolve_safe_ref(raw)
        rel_parts = target.relative_to(self.root_dir).parts
        if not rel_parts:
            raise ValueError("Vui lòng trỏ tới thư mục con của sản phẩm, không trỏ vào thư mục gốc.")
        if any(part in RAG_FORBIDDEN_SUBFOLDERS or is_confidential_name(part) for part in rel_parts):
            raise ValueError("Không được phép gắn thư mục Hợp đồng / ĐH,HĐ bảo mật.")
        if target.exists() and not target.is_dir():
            raise ValueError("Đường dẫn vừa nhập là tệp tin, không phải thư mục.")
        target.mkdir(parents=True, exist_ok=True)
        rel_ref = self._to_rel_ref(target)
        return {
            "folder_ref": rel_ref,
            "display_path": f"Hồ sơ kỹ thuật VICO/{rel_ref}",
            "web_link": None,
        }

    def ensure_product_folder_tree(
        self,
        *,
        customer_folder_name: str,
        product_folder_name: str,
        existing_folder_ref: str | None = None,
    ) -> ProductDriveTree:
        if existing_folder_ref:
            product_dir = self._resolve_safe_ref(existing_folder_ref)
            product_dir.mkdir(parents=True, exist_ok=True)
        else:
            cust_seg = sanitize_folder_segment(customer_folder_name)
            prod_seg = sanitize_folder_segment(product_folder_name)
            product_dir = self.root_dir / cust_seg / prod_seg
            product_dir.mkdir(parents=True, exist_ok=True)

        subfolders_map: dict[str, str] = {}
        for sub_name in PRODUCT_REQUIRED_SUBFOLDERS:
            sub_dir = product_dir / sub_name
            sub_dir.mkdir(parents=True, exist_ok=True)
            subfolders_map[sub_name] = self._to_rel_ref(sub_dir)

        rel_ref = self._to_rel_ref(product_dir)
        return ProductDriveTree(
            backend=self.backend_name,
            folder_ref=rel_ref,
            folder_display_path=f"Hồ sơ kỹ thuật VICO/{rel_ref}",
            subfolders=subfolders_map,
        )

    def inspect_product_folder(self, folder_ref: str) -> dict[str, Any]:
        product_dir = self._resolve_safe_ref(folder_ref)
        if not product_dir.exists():
            return {
                "exists": False,
                "backend": self.backend_name,
                "folder_ref": folder_ref,
                "subfolders": [],
            }

        subfolders_info = []
        for sub_dir in sorted([p for p in product_dir.iterdir() if p.is_dir()], key=lambda x: x.name):
            files = [f.name for f in sub_dir.rglob("*") if f.is_file()]
            subfolders_info.append(
                {
                    "name": sub_dir.name,
                    "ref": self._to_rel_ref(sub_dir),
                    "file_count": len(files),
                    "sample_files": files[:10],
                    "rag_policy": (
                        "ALLOWED"
                        if sub_dir.name in RAG_ALLOWED_SUBFOLDERS
                        else ("BLOCKED_CONFIDENTIAL" if sub_dir.name in RAG_FORBIDDEN_SUBFOLDERS else "IGNORED")
                    ),
                }
            )
        missing_required = [
            req for req in PRODUCT_REQUIRED_SUBFOLDERS if not (product_dir / req).is_dir()
        ]
        rel_ref = self._to_rel_ref(product_dir)
        linked_web_link: str | None = None
        if rel_ref.startswith("linked_urls/"):
            linked_id = rel_ref.split("/", 1)[1].strip()
            if linked_id:
                linked_web_link = f"https://drive.google.com/drive/folders/{linked_id}"
        return {
            "exists": True,
            "backend": self.backend_name,
            "folder_ref": rel_ref,
            "display_path": (
                f"Google Drive Link ({rel_ref.split('/', 1)[1]})"
                if linked_web_link
                else f"Hồ sơ kỹ thuật VICO/{rel_ref}"
            ),
            "web_link": linked_web_link,
            "subfolders": subfolders_info,
            "missing_required_subfolders": missing_required,
        }

    def list_rag_allowed_files(self, folder_ref: str) -> list[DriveFileItem]:
        """
        Hàng rào bảo mật giá thương mại (Quy luật 6):
        1. Quét các tệp tài liệu kỹ thuật (.pdf/.docx/.xlsx/...) đặt trực tiếp ở gốc folder Sản phẩm
           (như cấu trúc Drive thực tế VICO: PT.TH01/...pdf), bỏ qua ảnh và chặn cứng tên file Hợp đồng/Báo giá.
        2. Quét đúng 2 thư mục con được phép ('HDCN', 'Báo cáo chất lượng'),
           tuyệt đối bỏ qua 'Hợp đồng', 'ĐH,HĐ', 'Ảnh lỗi' và mọi thư mục con khác.
        """
        product_dir = self._resolve_safe_ref(folder_ref)
        if not product_dir.exists():
            return []

        items: list[DriveFileItem] = []

        # 1. Tệp tài liệu kỹ thuật đặt trực tiếp ngay trong folder Sản phẩm
        for direct_file in sorted(product_dir.iterdir(), key=lambda p: p.name):
            if not direct_file.is_file():
                continue
            if not is_safe_rag_document_filename(direct_file.name):
                continue
            items.append(
                DriveFileItem(
                    name=direct_file.name,
                    subfolder="HDCN",
                    file_ref=self._to_rel_ref(direct_file),
                    size_bytes=direct_file.stat().st_size,
                )
            )

        # 2. Tệp trong 2 thư mục con chuẩn được phép ('HDCN', 'Báo cáo chất lượng')
        for allowed_sub in sorted(RAG_ALLOWED_SUBFOLDERS):
            if allowed_sub in RAG_FORBIDDEN_SUBFOLDERS:
                continue
            sub_dir = product_dir / allowed_sub
            if not sub_dir.is_dir():
                continue
            for file_path in sorted(sub_dir.rglob("*")):
                if not file_path.is_file():
                    continue
                rel_parts = file_path.relative_to(product_dir).parts
                if any(part in RAG_FORBIDDEN_SUBFOLDERS or is_confidential_name(part) for part in rel_parts):
                    continue
                if not is_safe_rag_document_filename(file_path.name):
                    continue
                items.append(
                    DriveFileItem(
                        name=file_path.name,
                        subfolder=allowed_sub,
                        file_ref=self._to_rel_ref(file_path),
                        size_bytes=file_path.stat().st_size,
                    )
                )
        return items

    def list_defect_photos_in_drive(self, folder_ref: str) -> list[dict[str, Any]]:
        """
        Quét toàn bộ ảnh trong thư mục con 'Ảnh lỗi' VÀ các ảnh đặt trực tiếp
        ở gốc folder Sản phẩm trên Drive, TUYỆT ĐỐI không quét sang thư mục 'Hợp đồng'.
        """
        product_dir = self._resolve_safe_ref(folder_ref)
        if not product_dir.exists():
            return []

        photos: list[dict[str, Any]] = []
        seen_refs: set[str] = set()

        anh_loi_dir = product_dir / "Ảnh lỗi"
        if anh_loi_dir.is_dir():
            for file_path in sorted(
                anh_loi_dir.rglob("*"),
                key=lambda p: p.stat().st_mtime if p.exists() else 0,
                reverse=True,
            ):
                if not file_path.is_file():
                    continue
                if any(part in RAG_FORBIDDEN_SUBFOLDERS for part in file_path.parts):
                    continue
                if not is_safe_image_filename(file_path.name):
                    continue
                rel_inside = file_path.relative_to(anh_loi_dir)
                batch_folder = (
                    rel_inside.parent.as_posix()
                    if str(rel_inside.parent) not in (".", "")
                    else "Ảnh lỗi (Gốc Drive)"
                )
                rel_ref = self._to_rel_ref(file_path)
                seen_refs.add(rel_ref)
                photos.append(
                    {
                        "name": file_path.name,
                        "batch_folder": batch_folder,
                        "file_ref": rel_ref,
                        "size_bytes": file_path.stat().st_size,
                        "web_link": None,
                    }
                )

        # Quét thêm ảnh đặt trực tiếp ở gốc thư mục Sản phẩm (như thư mục Drive thực tế)
        for direct_file in sorted(
            (p for p in product_dir.iterdir() if p.is_file()),
            key=lambda p: p.stat().st_mtime if p.exists() else 0,
            reverse=True,
        ):
            if not is_safe_image_filename(direct_file.name):
                continue
            rel_ref = self._to_rel_ref(direct_file)
            if rel_ref in seen_refs:
                continue
            photos.append(
                {
                    "name": direct_file.name,
                    "batch_folder": "Thư mục gốc SP",
                    "file_ref": rel_ref,
                    "size_bytes": direct_file.stat().st_size,
                    "web_link": None,
                }
            )
        return photos

    def scan_and_suggest_legacy_folders(
        self,
        *,
        customer_name: str,
        customer_aliases: list[str],
        product_code: str,
        product_name: str,
        product_aliases: list[str],
        limit: int = 5,
    ) -> list[LegacyFolderCandidate]:
        cust_keys = [
            _norm_match_key(x)
            for x in [customer_name, *customer_aliases]
            if x and x.strip()
        ]
        prod_keys = [
            _norm_match_key(x)
            for x in [product_name, product_code, *product_aliases]
            if x and x.strip()
        ]

        candidates: list[LegacyFolderCandidate] = []
        if not self.root_dir.exists():
            return candidates

        for cust_dir in sorted([p for p in self.root_dir.iterdir() if p.is_dir()]):
            cust_dir_key = _norm_match_key(cust_dir.name)
            cust_score = max(
                (
                    1.0
                    if (ck in cust_dir_key or cust_dir_key in ck)
                    else difflib.SequenceMatcher(None, ck, cust_dir_key).ratio()
                    for ck in cust_keys
                ),
                default=0.5,
            )

            for prod_dir in sorted([p for p in cust_dir.iterdir() if p.is_dir()]):
                prod_dir_key = _norm_match_key(prod_dir.name)
                prod_score = max(
                    (
                        1.0
                        if (pk and (pk in prod_dir_key or prod_dir_key in pk))
                        else difflib.SequenceMatcher(None, pk, prod_dir_key).ratio()
                        for pk in prod_keys
                    ),
                    default=0.0,
                )
                combined = round(0.35 * cust_score + 0.65 * prod_score, 3)
                if combined >= 0.35:
                    subs = sorted([d.name for d in prod_dir.iterdir() if d.is_dir()])
                    candidates.append(
                        LegacyFolderCandidate(
                            folder_ref=self._to_rel_ref(prod_dir),
                            customer_folder=cust_dir.name,
                            product_folder=prod_dir.name,
                            existing_subfolders=subs,
                            similarity_score=combined,
                        )
                    )

        candidates.sort(key=lambda c: c.similarity_score, reverse=True)
        return candidates[:limit]

    def save_defect_photo(
        self,
        *,
        product_folder_ref: str,
        batch_folder_name: str,
        original_filename: str,
        content: bytes,
        mime_type: str,
        preferred_filename: str | None = None,
    ) -> StoredPhotoInfo:
        product_dir = self._resolve_safe_ref(product_folder_ref)
        batch_seg = sanitize_folder_segment(batch_folder_name)
        target_dir = product_dir / "Ảnh lỗi" / batch_seg
        target_dir.mkdir(parents=True, exist_ok=True)

        if preferred_filename:
            stored_name = sanitize_folder_segment(preferred_filename)
            target_file = target_dir / stored_name
            if target_file.exists():
                stem = target_file.stem
                suffix = target_file.suffix
                bump = 2
                while (target_dir / f"{stem}_{bump}{suffix}").exists():
                    bump += 1
                stored_name = f"{stem}_{bump}{suffix}"
                target_file = target_dir / stored_name
        else:
            safe_orig = sanitize_folder_segment(original_filename)
            stored_name = f"{uuid.uuid4().hex[:8]}_{safe_orig}"
            target_file = target_dir / stored_name

        target_file.write_bytes(content)

        return StoredPhotoInfo(
            backend=self.backend_name,
            stored_filename=stored_name,
            drive_file_ref=self._to_rel_ref(target_file),
            drive_web_link=None,
            size_bytes=len(content),
        )

    def read_photo_bytes(self, drive_file_ref: str) -> bytes:
        file_path = self._resolve_safe_ref(drive_file_ref)
        if any(part in RAG_FORBIDDEN_SUBFOLDERS for part in file_path.parts):
            raise ValueError("Truy cập bị từ chối đối với thư mục Hợp đồng bảo mật.")
        if not file_path.is_file():
            raise FileNotFoundError(f"Không tìm thấy file ảnh: {drive_file_ref}")
        return file_path.read_bytes()

    def delete_defect_photo(self, drive_file_ref: str) -> None:
        file_path = self._resolve_safe_ref(drive_file_ref)
        if file_path.is_file():
            file_path.unlink()

    def save_quality_report_pdf(
        self,
        *,
        product_folder_ref: str,
        filename: str,
        content: bytes,
    ) -> StoredPhotoInfo:
        product_dir = self._resolve_safe_ref(product_folder_ref)
        target_dir = product_dir / "Báo cáo chất lượng"
        target_dir.mkdir(parents=True, exist_ok=True)
        safe_name = sanitize_folder_segment(filename)
        if not safe_name.lower().endswith(".pdf"):
            safe_name = f"{safe_name}.pdf"
        target_file = target_dir / safe_name
        target_file.write_bytes(content)
        return StoredPhotoInfo(
            backend=self.backend_name,
            stored_filename=safe_name,
            drive_file_ref=self._to_rel_ref(target_file),
            drive_web_link=None,
            size_bytes=len(content),
        )

    def list_project_report_files(self, folder_ref: str) -> list[dict[str, Any]]:
        proj_dir = self._resolve_safe_ref(folder_ref)
        if not proj_dir.is_dir():
            return []
        items: list[dict[str, Any]] = []
        for file_path in sorted(proj_dir.rglob("*")):
            if not file_path.is_file():
                continue
            rel_parts = file_path.relative_to(proj_dir).parts
            if any(part in RAG_FORBIDDEN_SUBFOLDERS or is_confidential_name(part) for part in rel_parts):
                continue
            if not is_safe_project_report_filename(file_path.name):
                continue
            subfolder = rel_parts[0] if len(rel_parts) > 1 else ""
            items.append(
                {
                    "name": file_path.name,
                    "subfolder": subfolder,
                    "file_ref": self._to_rel_ref(file_path),
                    "mime_type": "",
                    "size_bytes": file_path.stat().st_size,
                    "web_link": None,
                }
            )
        return items

    def save_project_file(
        self,
        *,
        project_code: str,
        project_folder_ref: str | None,
        original_filename: str,
        content: bytes,
        mime_type: str,
    ) -> StoredPhotoInfo:
        if project_folder_ref:
            target_dir = self._resolve_safe_ref(project_folder_ref)
        else:
            target_dir = (
                self.root_dir
                / "Du_an_Cai_tien"
                / sanitize_folder_segment(project_code or "KAIZEN")
            )
        target_dir.mkdir(parents=True, exist_ok=True)
        safe_name = sanitize_folder_segment(original_filename or "bao_cao.pdf")
        target_file = target_dir / safe_name
        if target_file.exists():
            stem, suffix = target_file.stem, target_file.suffix
            bump = 2
            while (target_dir / f"{stem}_{bump}{suffix}").exists():
                bump += 1
            safe_name = f"{stem}_{bump}{suffix}"
            target_file = target_dir / safe_name
        target_file.write_bytes(content)
        return StoredPhotoInfo(
            backend=self.backend_name,
            stored_filename=safe_name,
            drive_file_ref=self._to_rel_ref(target_file),
            drive_web_link=None,
            size_bytes=len(content),
        )

    def read_project_file_bytes(
        self,
        drive_file_ref: str,
        *,
        original_filename: str = "",
        mime_type: str = "",
    ) -> tuple[bytes, str, str]:
        data = self.read_photo_bytes(drive_file_ref)
        fname = original_filename or Path(drive_file_ref).name
        return data, fname, (mime_type or "application/octet-stream")


# ------------------------------------------------------------------------------
# Tăng tốc Google Drive (đo thực tế: mỗi lần gọi API ~0,3-0,6 s; dựng kết nối + xin token ~0,5-1 s)
# 1. Credentials dùng chung toàn tiến trình -> không xin token OAuth lại cho mỗi request.
# 2. Service Drive riêng cho từng luồng (httplib2 KHÔNG an toàn khi dùng chung giữa các luồng),
#    nhưng được giữ lại giữa các request chạy trên cùng luồng của threadpool.
# 3. Nhớ tạm ID thư mục con (cha + tên -> ID) 10 phút: tải ảnh lỗi không phải tìm lại
#    "Ảnh lỗi" / thư mục đợt cho từng ảnh; khóa theo từng thư mục để 2 request song song
#    trong cùng tiến trình không tạo trùng thư mục.
# ------------------------------------------------------------------------------
_CREDS_LOCK = threading.Lock()
_CREDS_CACHE: dict[tuple[str, str], Any] = {}
_THREAD_LOCAL = threading.local()

FOLDER_ID_CACHE_TTL_SEC = 600.0
_FOLDER_CACHE_LOCK = threading.Lock()
_FOLDER_ID_CACHE: dict[tuple[str, str], tuple[float, str]] = {}
_FOLDER_KEY_LOCKS: dict[tuple[str, str], threading.Lock] = {}


def _load_shared_credentials(service_account_file: str, oauth_token_file: str) -> Any:
    key = (service_account_file, oauth_token_file)
    with _CREDS_LOCK:
        creds = _CREDS_CACHE.get(key)
        if creds is not None:
            return creds
        scopes = ["https://www.googleapis.com/auth/drive"]
        if service_account_file:
            from google.oauth2 import service_account

            creds = service_account.Credentials.from_service_account_file(
                service_account_file, scopes=scopes
            )
        elif oauth_token_file:
            from google.oauth2.credentials import Credentials

            creds = Credentials.from_authorized_user_file(oauth_token_file, scopes=scopes)
        else:
            raise ValueError(
                "Cần cấu hình GOOGLE_SERVICE_ACCOUNT_FILE hoặc GOOGLE_OAUTH_TOKEN_FILE cho Google Drive API."
            )
        _CREDS_CACHE[key] = creds
        return creds


def _thread_drive_service(service_account_file: str, oauth_token_file: str) -> Any:
    services: dict[tuple[str, str], Any] | None = getattr(_THREAD_LOCAL, "services", None)
    if services is None:
        services = {}
        _THREAD_LOCAL.services = services
    key = (service_account_file, oauth_token_file)
    svc = services.get(key)
    if svc is None:
        from googleapiclient.discovery import build

        svc = build(
            "drive",
            "v3",
            credentials=_load_shared_credentials(service_account_file, oauth_token_file),
            cache_discovery=False,
        )
        services[key] = svc
    return svc


def _folder_cache_get(key: tuple[str, str]) -> str | None:
    with _FOLDER_CACHE_LOCK:
        hit = _FOLDER_ID_CACHE.get(key)
        if hit is None:
            return None
        expires_at, folder_id = hit
        if expires_at < time.monotonic():
            _FOLDER_ID_CACHE.pop(key, None)
            return None
        return folder_id


def _folder_cache_put(key: tuple[str, str], folder_id: str) -> None:
    with _FOLDER_CACHE_LOCK:
        _FOLDER_ID_CACHE[key] = (time.monotonic() + FOLDER_ID_CACHE_TTL_SEC, folder_id)


def _folder_key_lock(key: tuple[str, str]) -> threading.Lock:
    with _FOLDER_CACHE_LOCK:
        lock = _FOLDER_KEY_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _FOLDER_KEY_LOCKS[key] = lock
        return lock


def clear_drive_folder_cache() -> None:
    with _FOLDER_CACHE_LOCK:
        _FOLDER_ID_CACHE.clear()


# Nhớ tạm số ảnh lỗi trên Drive theo folder sản phẩm (dùng cho danh sách Hồ sơ KT SP).
# Tự quên khi tải ảnh lên / xóa ảnh qua hệ thống; ảnh thêm thẳng trên Drive hiện sau tối đa 5 phút.
PHOTO_COUNT_TTL_SEC = 300.0
_PHOTO_COUNT_LOCK = threading.Lock()
_PHOTO_COUNT_CACHE: dict[str, tuple[float, int]] = {}


def photo_count_cache_get(folder_ref: str) -> int | None:
    with _PHOTO_COUNT_LOCK:
        hit = _PHOTO_COUNT_CACHE.get(folder_ref)
        if hit is None:
            return None
        expires_at, count = hit
        if expires_at < time.monotonic():
            _PHOTO_COUNT_CACHE.pop(folder_ref, None)
            return None
        return count


def photo_count_cache_put(folder_ref: str, count: int) -> None:
    with _PHOTO_COUNT_LOCK:
        _PHOTO_COUNT_CACHE[folder_ref] = (time.monotonic() + PHOTO_COUNT_TTL_SEC, count)


def invalidate_photo_count(folder_ref: str | None) -> None:
    """Quên số ảnh đã nhớ của 1 folder (None = quên tất cả)."""
    with _PHOTO_COUNT_LOCK:
        if folder_ref is None:
            _PHOTO_COUNT_CACHE.clear()
        else:
            _PHOTO_COUNT_CACHE.pop(folder_ref, None)


class GoogleDriveApiAdapter(DriveAdapter):
    """
    Adapter kết nối Google Drive API v3 thật (hỗ trợ cả My Drive cá nhân & Shared Drive VICO).
    Kích hoạt khi đặt DRIVE_BACKEND=google_drive trong .env.
    """

    backend_name = "google_drive"
    FOLDER_MIME = "application/vnd.google-apps.folder"

    def __init__(
        self,
        *,
        root_folder_id: str,
        service_account_file: str = "",
        oauth_token_file: str = "",
    ) -> None:
        if not root_folder_id:
            raise ValueError(
                "Cần cấu hình GOOGLE_DRIVE_ROOT_FOLDER_ID khi dùng DRIVE_BACKEND=google_drive."
            )
        self.root_folder_id = root_folder_id
        self.service_account_file = service_account_file
        self.oauth_token_file = oauth_token_file
        self._service = None

    def _get_service(self):
        # Không giữ service trên đối tượng adapter: luôn lấy service của luồng đang chạy,
        # để một adapter có lỡ bị dùng ở luồng khác cũng không chia sẻ httplib2 giữa các luồng.
        return _thread_drive_service(self.service_account_file, self.oauth_token_file)

    def for_worker_thread(self) -> DriveAdapter:
        return GoogleDriveApiAdapter(
            root_folder_id=self.root_folder_id,
            service_account_file=self.service_account_file,
            oauth_token_file=self.oauth_token_file,
        )

    def _find_or_create_child_folder(self, parent_id: str, name: str) -> str:
        key = (parent_id, name)
        cached = _folder_cache_get(key)
        if cached:
            return cached
        with _folder_key_lock(key):
            cached = _folder_cache_get(key)
            if cached:
                return cached
            folder_id = self._find_or_create_child_folder_uncached(parent_id, name)
            _folder_cache_put(key, folder_id)
            return folder_id

    def _find_or_create_child_folder_uncached(self, parent_id: str, name: str) -> str:
        svc = self._get_service()
        safe_name = name.replace("'", "\\'")
        query = (
            f"'{parent_id}' in parents and mimeType = '{self.FOLDER_MIME}' "
            f"and name = '{safe_name}' and trashed = false"
        )
        resp = (
            svc.files()
            .list(
                q=query,
                fields="files(id, name)",
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        files = resp.get("files", [])
        if files:
            return files[0]["id"]

        created = (
            svc.files()
            .create(
                body={
                    "name": name,
                    "mimeType": self.FOLDER_MIME,
                    "parents": [parent_id],
                },
                fields="id",
                supportsAllDrives=True,
            )
            .execute()
        )
        return created["id"]

    def ensure_product_folder_tree(
        self,
        *,
        customer_folder_name: str,
        product_folder_name: str,
        existing_folder_ref: str | None = None,
    ) -> ProductDriveTree:
        extracted_id = extract_google_drive_id(existing_folder_ref)
        if extracted_id:
            product_folder_id = extracted_id
            display = f"GoogleDrive://{product_folder_id}"
        else:
            cust_id = self._find_or_create_child_folder(
                self.root_folder_id, sanitize_folder_segment(customer_folder_name)
            )
            product_folder_id = self._find_or_create_child_folder(
                cust_id, sanitize_folder_segment(product_folder_name)
            )
            display = f"Hồ sơ kỹ thuật VICO/{customer_folder_name}/{product_folder_name}"

        subfolders_map: dict[str, str] = {}
        for sub_name in PRODUCT_REQUIRED_SUBFOLDERS:
            subfolders_map[sub_name] = self._find_or_create_child_folder(
                product_folder_id, sub_name
            )

        return ProductDriveTree(
            backend=self.backend_name,
            folder_ref=product_folder_id,
            folder_display_path=display,
            subfolders=subfolders_map,
        )

    def resolve_manual_folder_ref(self, raw_input: str) -> dict[str, Any]:
        folder_id = extract_google_drive_folder_id(raw_input)
        svc = self._get_service()
        try:
            meta = (
                svc.files()
                .get(
                    fileId=folder_id,
                    fields="id, name, mimeType, webViewLink, trashed",
                    supportsAllDrives=True,
                )
                .execute()
            )
        except Exception as exc:
            raise ValueError(
                "Không tìm thấy hoặc tài khoản Google Drive chưa có quyền truy cập thư mục này."
            ) from exc

        if meta.get("trashed"):
            raise ValueError("Thư mục Google Drive này đang nằm trong Thùng rác.")
        if meta.get("mimeType") != self.FOLDER_MIME:
            raise ValueError("Đường dẫn vừa dán là tệp tin, không phải thư mục Google Drive.")
        folder_name = (meta.get("name") or "").strip()
        if folder_name in RAG_FORBIDDEN_SUBFOLDERS or is_confidential_name(folder_name):
            raise ValueError("Không được phép gắn thư mục Hợp đồng / ĐH,HĐ bảo mật.")

        real_id = meta["id"]
        return {
            "folder_ref": real_id,
            "display_path": folder_name or real_id,
            "web_link": meta.get("webViewLink") or f"https://drive.google.com/drive/folders/{real_id}",
        }

    def inspect_product_folder(self, folder_ref: str) -> dict[str, Any]:
        clean_id = extract_google_drive_id(folder_ref)
        if not clean_id:
            return {
                "exists": False,
                "backend": self.backend_name,
                "folder_ref": folder_ref,
                "web_link": None,
                "subfolders": [],
            }
        svc = self._get_service()
        try:
            meta = (
                svc.files()
                .get(
                    fileId=clean_id,
                    fields="id, name, mimeType, webViewLink, trashed",
                    supportsAllDrives=True,
                )
                .execute()
            )
        except GoogleHttpError as exc:
            reason = drive_access_denied_reason(exc)
            if reason is None:
                raise
            return {
                "exists": False,
                "backend": self.backend_name,
                "folder_ref": folder_ref,
                "web_link": None,
                "subfolders": [],
                "access_error": reason,
            }

        if meta.get("trashed") or meta.get("mimeType") != self.FOLDER_MIME:
            return {
                "exists": False,
                "backend": self.backend_name,
                "folder_ref": folder_ref,
                "web_link": None,
                "subfolders": [],
            }

        query = f"'{clean_id}' in parents and mimeType = '{self.FOLDER_MIME}' and trashed = false"
        resp = (
            svc.files()
            .list(
                q=query,
                fields="files(id, name)",
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        subfolders_info = []
        found_names = set()
        for f in resp.get("files", []):
            found_names.add(f["name"])
            subfolders_info.append(
                {
                    "name": f["name"],
                    "ref": f["id"],
                    "file_count": 0,
                    "sample_files": [],
                    "rag_policy": (
                        "ALLOWED"
                        if f["name"] in RAG_ALLOWED_SUBFOLDERS
                        else ("BLOCKED_CONFIDENTIAL" if f["name"] in RAG_FORBIDDEN_SUBFOLDERS else "IGNORED")
                    ),
                }
            )
        missing_required = [
            req for req in PRODUCT_REQUIRED_SUBFOLDERS if req not in found_names
        ]
        real_id = meta.get("id") or folder_ref
        return {
            "exists": True,
            "backend": self.backend_name,
            "folder_ref": real_id,
            "display_path": meta.get("name") or f"GoogleDrive://{real_id}",
            "web_link": meta.get("webViewLink") or f"https://drive.google.com/drive/folders/{real_id}",
            "subfolders": subfolders_info,
            "missing_required_subfolders": missing_required,
        }

    def list_rag_allowed_files(self, folder_ref: str) -> list[DriveFileItem]:
        clean_id = extract_google_drive_id(folder_ref)
        if not clean_id:
            return []
        svc = self._get_service()
        items: list[DriveFileItem] = []

        # 1. Quét các tệp tài liệu kỹ thuật (.pdf/.docx/.xlsx/...) đặt trực tiếp ở gốc folder Sản phẩm
        direct_resp = (
            svc.files()
            .list(
                q=f"'{clean_id}' in parents and mimeType != '{self.FOLDER_MIME}' and trashed = false",
                fields="files(id, name, size, mimeType)",
                pageSize=200,
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        for doc in direct_resp.get("files", []):
            mime = str(doc.get("mimeType") or "")
            if mime.startswith("application/vnd.google-apps."):
                continue
            if not is_safe_rag_document_filename(doc["name"]):
                continue
            items.append(
                DriveFileItem(
                    name=doc["name"],
                    subfolder="HDCN",
                    file_ref=doc["id"],
                    size_bytes=int(doc.get("size") or 0),
                )
            )

        # 2. Quét đúng 2 thư mục con được phép ('HDCN', 'Báo cáo chất lượng'), bỏ qua Hợp đồng & Ảnh lỗi
        query = f"'{clean_id}' in parents and mimeType = '{self.FOLDER_MIME}' and trashed = false"
        resp = (
            svc.files()
            .list(
                q=query,
                fields="files(id, name)",
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        for sub in resp.get("files", []):
            sub_name = sub["name"]
            if sub_name not in RAG_ALLOWED_SUBFOLDERS or sub_name in RAG_FORBIDDEN_SUBFOLDERS:
                continue
            f_resp = (
                svc.files()
                .list(
                    q=f"'{sub['id']}' in parents and mimeType != '{self.FOLDER_MIME}' and trashed = false",
                    fields="files(id, name, size, mimeType)",
                    pageSize=200,
                    supportsAllDrives=True,
                    includeItemsFromAllDrives=True,
                )
                .execute()
            )
            for doc in f_resp.get("files", []):
                mime = str(doc.get("mimeType") or "")
                if mime.startswith("application/vnd.google-apps."):
                    continue
                if not is_safe_rag_document_filename(doc["name"]):
                    continue
                items.append(
                    DriveFileItem(
                        name=doc["name"],
                        subfolder=sub_name,
                        file_ref=doc["id"],
                        size_bytes=int(doc.get("size") or 0),
                    )
                )
        return items

    def list_defect_photos_in_drive(self, folder_ref: str) -> list[dict[str, Any]]:
        clean_id = extract_google_drive_id(folder_ref)
        if not clean_id:
            return []
        svc = self._get_service()
        photos: list[dict[str, Any]] = []

        # 1. Ảnh đặt trực tiếp tại gốc folder Sản phẩm (bỏ qua tên tệp nhạy cảm)
        root_imgs_resp = (
            svc.files()
            .list(
                q=f"'{clean_id}' in parents and mimeType contains 'image/' and trashed = false",
                fields="files(id, name, size, webViewLink)",
                pageSize=200,
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        for img in root_imgs_resp.get("files", []):
            name_lower = (img.get("name") or "").strip().lower()
            plain_lower = strip_vietnamese_accents(name_lower)
            if any(kw in name_lower or kw in plain_lower for kw in RAG_FORBIDDEN_FILE_KEYWORDS):
                continue
            photos.append(
                {
                    "name": img["name"],
                    "batch_folder": "Thư mục gốc SP",
                    "file_ref": img["id"],
                    "size_bytes": int(img.get("size") or 0),
                    "web_link": img.get("webViewLink"),
                }
            )

        # 2. Ảnh trong thư mục con 'Ảnh lỗi' và các thư mục ngày bên trong
        sub_resp = (
            svc.files()
            .list(
                q=(
                    f"'{clean_id}' in parents and mimeType = '{self.FOLDER_MIME}' "
                    "and name = 'Ảnh lỗi' and trashed = false"
                ),
                fields="files(id, name)",
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        anh_loi_folders = sub_resp.get("files", [])
        if not anh_loi_folders:
            return photos
        anh_loi_id = anh_loi_folders[0]["id"]

        direct_resp = (
            svc.files()
            .list(
                q=f"'{anh_loi_id}' in parents and mimeType contains 'image/' and trashed = false",
                fields="files(id, name, size, webViewLink)",
                pageSize=200,
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        for img in direct_resp.get("files", []):
            photos.append(
                {
                    "name": img["name"],
                    "batch_folder": "Ảnh lỗi (Gốc Drive)",
                    "file_ref": img["id"],
                    "size_bytes": int(img.get("size") or 0),
                    "web_link": img.get("webViewLink"),
                }
            )

        batch_resp = (
            svc.files()
            .list(
                q=f"'{anh_loi_id}' in parents and mimeType = '{self.FOLDER_MIME}' and trashed = false",
                fields="files(id, name)",
                pageSize=100,
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        for b_dir in batch_resp.get("files", []):
            img_resp = (
                svc.files()
                .list(
                    q=f"'{b_dir['id']}' in parents and mimeType contains 'image/' and trashed = false",
                    fields="files(id, name, size, webViewLink)",
                    pageSize=200,
                    supportsAllDrives=True,
                    includeItemsFromAllDrives=True,
                )
                .execute()
            )
            for img in img_resp.get("files", []):
                photos.append(
                    {
                        "name": img["name"],
                        "batch_folder": b_dir["name"],
                        "file_ref": img["id"],
                        "size_bytes": int(img.get("size") or 0),
                        "web_link": img.get("webViewLink"),
                    }
                )
        return photos

    def scan_and_suggest_legacy_folders(
        self,
        *,
        customer_name: str,
        customer_aliases: list[str],
        product_code: str,
        product_name: str,
        product_aliases: list[str],
        limit: int = 5,
    ) -> list[LegacyFolderCandidate]:
        svc = self._get_service()
        cust_resp = (
            svc.files()
            .list(
                q=f"'{self.root_folder_id}' in parents and mimeType = '{self.FOLDER_MIME}' and trashed = false",
                fields="files(id, name)",
                pageSize=200,
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        cust_keys = [_norm_match_key(x) for x in [customer_name, *customer_aliases] if x]
        prod_keys = [_norm_match_key(x) for x in [product_name, product_code, *product_aliases] if x]

        candidates: list[LegacyFolderCandidate] = []
        for cust in cust_resp.get("files", []):
            c_key = _norm_match_key(cust["name"])
            c_score = max(
                (difflib.SequenceMatcher(None, ck, c_key).ratio() for ck in cust_keys),
                default=0.5,
            )
            if c_score < 0.35:
                continue
            prod_resp = (
                svc.files()
                .list(
                    q=f"'{cust['id']}' in parents and mimeType = '{self.FOLDER_MIME}' and trashed = false",
                    fields="files(id, name)",
                    pageSize=500,
                    supportsAllDrives=True,
                    includeItemsFromAllDrives=True,
                )
                .execute()
            )
            for prod in prod_resp.get("files", []):
                p_key = _norm_match_key(prod["name"])
                p_score = max(
                    (difflib.SequenceMatcher(None, pk, p_key).ratio() for pk in prod_keys),
                    default=0.0,
                )
                combined = round(0.35 * c_score + 0.65 * p_score, 3)
                if combined >= 0.4:
                    candidates.append(
                        LegacyFolderCandidate(
                            folder_ref=prod["id"],
                            customer_folder=cust["name"],
                            product_folder=prod["name"],
                            existing_subfolders=[],
                            similarity_score=combined,
                        )
                    )
        candidates.sort(key=lambda c: c.similarity_score, reverse=True)
        return candidates[:limit]

    def save_defect_photo(
        self,
        *,
        product_folder_ref: str,
        batch_folder_name: str,
        original_filename: str,
        content: bytes,
        mime_type: str,
        preferred_filename: str | None = None,
    ) -> StoredPhotoInfo:
        from googleapiclient.http import MediaIoBaseUpload

        clean_id = extract_google_drive_id(product_folder_ref)
        if not clean_id:
            raise ValueError("Chưa có ID thư mục sản phẩm hợp lệ trên Google Drive.")
        svc = self._get_service()
        if preferred_filename:
            stored_name = sanitize_folder_segment(preferred_filename)
        else:
            safe_orig = sanitize_folder_segment(original_filename)
            stored_name = f"{uuid.uuid4().hex[:8]}_{safe_orig}"

        def _upload() -> dict[str, Any]:
            anh_loi_id = self._find_or_create_child_folder(clean_id, "Ảnh lỗi")
            batch_id = self._find_or_create_child_folder(
                anh_loi_id, sanitize_folder_segment(batch_folder_name)
            )
            media = MediaIoBaseUpload(io.BytesIO(content), mimetype=mime_type, resumable=False)
            return (
                svc.files()
                .create(
                    body={"name": stored_name, "parents": [batch_id]},
                    media_body=media,
                    fields="id, webViewLink, size",
                    supportsAllDrives=True,
                )
                .execute()
            )

        try:
            created = _upload()
        except GoogleHttpError as exc:
            # Thư mục đã nhớ tạm có thể vừa bị xóa trên Drive -> quên cache, tìm/tạo lại 1 lần
            if getattr(getattr(exc, "resp", None), "status", None) != 404:
                raise
            clear_drive_folder_cache()
            created = _upload()
        invalidate_photo_count(product_folder_ref)
        return StoredPhotoInfo(
            backend=self.backend_name,
            stored_filename=stored_name,
            drive_file_ref=created["id"],
            drive_web_link=created.get("webViewLink"),
            size_bytes=len(content),
        )

    def read_photo_bytes(self, drive_file_ref: str) -> bytes:
        svc = self._get_service()
        return svc.files().get_media(fileId=drive_file_ref, supportsAllDrives=True).execute()

    def delete_defect_photo(self, drive_file_ref: str) -> None:
        svc = self._get_service()
        svc.files().update(
            fileId=drive_file_ref, body={"trashed": True}, supportsAllDrives=True
        ).execute()
        invalidate_photo_count(None)

    def save_quality_report_pdf(
        self,
        *,
        product_folder_ref: str,
        filename: str,
        content: bytes,
    ) -> StoredPhotoInfo:
        from googleapiclient.http import MediaIoBaseUpload

        clean_id = extract_google_drive_id(product_folder_ref)
        if not clean_id:
            raise ValueError("Chưa có ID thư mục sản phẩm hợp lệ trên Google Drive.")
        svc = self._get_service()
        bccl_id = self._find_or_create_child_folder(
            clean_id, "Báo cáo chất lượng"
        )
        safe_name = sanitize_folder_segment(filename)
        if not safe_name.lower().endswith(".pdf"):
            safe_name = f"{safe_name}.pdf"
        media = MediaIoBaseUpload(
            io.BytesIO(content), mimetype="application/pdf", resumable=False
        )
        created = (
            svc.files()
            .create(
                body={"name": safe_name, "parents": [bccl_id]},
                media_body=media,
                fields="id, webViewLink, size",
                supportsAllDrives=True,
            )
            .execute()
        )
        return StoredPhotoInfo(
            backend=self.backend_name,
            stored_filename=safe_name,
            drive_file_ref=created["id"],
            drive_web_link=created.get("webViewLink"),
            size_bytes=len(content),
        )

    def list_project_report_files(self, folder_ref: str) -> list[dict[str, Any]]:
        svc = self._get_service()
        items: list[dict[str, Any]] = []

        def _collect_from_folder(parent_id: str, sub_label: str) -> None:
            resp = (
                svc.files()
                .list(
                    q=f"'{parent_id}' in parents and mimeType != '{self.FOLDER_MIME}' and trashed = false",
                    fields="files(id, name, size, mimeType, webViewLink)",
                    pageSize=200,
                    supportsAllDrives=True,
                    includeItemsFromAllDrives=True,
                )
                .execute()
            )
            for doc in resp.get("files", []):
                mime = str(doc.get("mimeType") or "")
                is_gworkspace = mime in GOOGLE_WORKSPACE_EXPORT_MIMES
                if mime.startswith("application/vnd.google-apps.") and not is_gworkspace:
                    continue
                if not is_safe_project_report_filename(doc["name"], allow_no_ext=is_gworkspace):
                    continue
                items.append(
                    {
                        "name": doc["name"],
                        "subfolder": sub_label,
                        "file_ref": doc["id"],
                        "mime_type": mime,
                        "size_bytes": int(doc.get("size") or 0),
                        "web_link": doc.get("webViewLink"),
                    }
                )

        _collect_from_folder(folder_ref, "")

        sub_resp = (
            svc.files()
            .list(
                q=f"'{folder_ref}' in parents and mimeType = '{self.FOLDER_MIME}' and trashed = false",
                fields="files(id, name)",
                pageSize=100,
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        for sub in sub_resp.get("files", []):
            sub_name = (sub.get("name") or "").strip()
            if sub_name in RAG_FORBIDDEN_SUBFOLDERS:
                continue
            _collect_from_folder(sub["id"], sub_name)
        return items

    def save_project_file(
        self,
        *,
        project_code: str,
        project_folder_ref: str | None,
        original_filename: str,
        content: bytes,
        mime_type: str,
    ) -> StoredPhotoInfo:
        from googleapiclient.http import MediaIoBaseUpload

        target_parent_id = (project_folder_ref or "").strip()
        if not target_parent_id and self.root_folder_id:
            try:
                kaizen_root = self._find_or_create_child_folder(
                    self.root_folder_id, "Dự án cải tiến"
                )
                target_parent_id = self._find_or_create_child_folder(
                    kaizen_root, sanitize_folder_segment(project_code or "KAIZEN")
                )
            except Exception:
                target_parent_id = ""

        if not target_parent_id:
            local_fallback = LocalSandboxDriveAdapter(settings.resolved_sandbox_root)
            return local_fallback.save_project_file(
                project_code=project_code,
                project_folder_ref=None,
                original_filename=original_filename,
                content=content,
                mime_type=mime_type,
            )

        svc = self._get_service()
        safe_name = sanitize_folder_segment(original_filename or "bao_cao.pdf")
        media = MediaIoBaseUpload(
            io.BytesIO(content),
            mimetype=mime_type or "application/octet-stream",
            resumable=False,
        )
        created = (
            svc.files()
            .create(
                body={"name": safe_name, "parents": [target_parent_id]},
                media_body=media,
                fields="id, webViewLink, size",
                supportsAllDrives=True,
            )
            .execute()
        )
        return StoredPhotoInfo(
            backend=self.backend_name,
            stored_filename=safe_name,
            drive_file_ref=created["id"],
            drive_web_link=created.get("webViewLink"),
            size_bytes=len(content),
        )

    def read_project_file_bytes(
        self,
        drive_file_ref: str,
        *,
        original_filename: str = "",
        mime_type: str = "",
    ) -> tuple[bytes, str, str]:
        svc = self._get_service()
        if mime_type in GOOGLE_WORKSPACE_EXPORT_MIMES:
            export_mime, ext = GOOGLE_WORKSPACE_EXPORT_MIMES[mime_type]
            data = svc.files().export_media(fileId=drive_file_ref, mimeType=export_mime).execute()
            fname = original_filename or drive_file_ref
            if not fname.lower().endswith(ext):
                fname = f"{fname}{ext}"
            return data, fname, export_mime
        data = svc.files().get_media(fileId=drive_file_ref, supportsAllDrives=True).execute()
        return data, (original_filename or drive_file_ref), (mime_type or "application/octet-stream")


def get_drive_adapter() -> DriveAdapter:
    mode = settings.drive_backend.strip().lower()
    if mode == "google_drive":
        return GoogleDriveApiAdapter(
            root_folder_id=settings.google_drive_root_folder_id,
            service_account_file=settings.google_service_account_file,
            oauth_token_file=settings.google_oauth_token_file,
        )
    return LocalSandboxDriveAdapter(settings.resolved_sandbox_root)


def get_local_sandbox_adapter() -> LocalSandboxDriveAdapter:
    return LocalSandboxDriveAdapter(settings.resolved_sandbox_root)


def adapter_for_stored_file(stored_backend: str | None, current: DriveAdapter) -> DriveAdapter:
    """Chọn nơi đọc/xóa tệp theo kho đã lưu: ảnh cũ trên máy chủ vẫn dùng được khi đã chuyển sang Drive."""
    if stored_backend == "local_sandbox" and current.backend_name != "local_sandbox":
        return get_local_sandbox_adapter()
    return current
