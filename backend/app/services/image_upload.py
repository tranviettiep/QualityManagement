"""Kiểm tra ảnh tải lên: đúng là ảnh (đọc vài byte đầu, không tin đuôi tệp) và không quá lớn."""

from dataclasses import dataclass

from fastapi import HTTPException, UploadFile

MAX_IMAGE_MB = 15
MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024

# Loại MIME -> các đuôi tệp được giữ nguyên; đuôi đầu tiên dùng khi đuôi gốc không khớp nội dung
_EXTENSIONS: dict[str, tuple[str, ...]] = {
    "image/jpeg": (".jpg", ".jpeg"),
    "image/png": (".png",),
    "image/gif": (".gif",),
    "image/webp": (".webp",),
    "image/bmp": (".bmp",),
    "image/heic": (".heic", ".heif"),
}


@dataclass(frozen=True)
class CheckedImage:
    filename: str
    content: bytes
    mime_type: str


def _sniff_mime(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:2] == b"BM":
        return "image/bmp"
    if data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"heif", b"mif1", b"msf1"):
        return "image/heic"
    return None


async def read_images(files: list[UploadFile], default_name: str) -> list[CheckedImage]:
    """Đọc và kiểm tra hết các tệp trước khi lưu tệp nào, để một tệp hỏng không làm lưu dở dang."""
    checked: list[CheckedImage] = []
    for upload in files:
        name = (upload.filename or default_name).strip() or default_name
        content = await upload.read(MAX_IMAGE_BYTES + 1)
        if not content:
            raise HTTPException(
                status_code=400,
                detail=f"Tệp '{name}' rỗng (0 byte). Hãy chụp hoặc chọn lại ảnh.",
            )
        if len(content) > MAX_IMAGE_BYTES:
            raise HTTPException(
                status_code=413,
                detail=f"Ảnh '{name}' lớn hơn {MAX_IMAGE_MB} MB. Hãy giảm kích thước rồi tải lại.",
            )
        mime_type = _sniff_mime(content)
        if mime_type is None:
            raise HTTPException(
                status_code=400,
                detail=f"Tệp '{name}' không phải ảnh hợp lệ (nhận JPG, PNG, WEBP, GIF, BMP, HEIC).",
            )
        extensions = _EXTENSIONS[mime_type]
        if not name.lower().endswith(extensions):
            name = f"{name.rsplit('.', 1)[0]}{extensions[0]}"
        checked.append(CheckedImage(name, content, mime_type))
    return checked
