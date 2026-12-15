"""
Kho nội dung Hướng dẫn sử dụng (HDSD).

Nguồn duy nhất là `app/data/user_guide/guide.json` + `images/*.webp`: web, bản in A4 và bản Word
đều lấy từ đây. Mỗi bài có `access` để lọc theo quyền thực tế của tài khoản:
  - public:          xem được khi chưa đăng nhập (chỉ bài đăng nhập, quên mật khẩu và cài app)
  - any_permission:  cần ít nhất một quyền trong danh sách (OR)
  - all_permissions: cần đồng thời toàn bộ quyền trong danh sách (AND)
  - workshop_form:   với tài khoản phân xưởng, chỉ xưởng dùng biểu mẫu này mới thấy
  - roles:           bài viết riêng cho vai trò
"""

import hashlib
import json
import re
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import Any

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from PIL import Image

from app.models import User

GUIDE_DIR = Path(__file__).resolve().parents[1] / "data" / "user_guide"
IMAGE_DIR = GUIDE_DIR / "images"

# Được xem toàn bộ bài của 7 vai trò (để hướng dẫn, kiểm tra cấp dưới)
VIEW_ALL_ROLES = {"ADMIN", "GIAM_DOC_KY_THUAT", "BAN_GIAM_DOC"}

OWN_CHAPTER_BY_ROLE = {
    "PHAN_XUONG": 4,
    "PHONG_KSCL": 5,
    "QT_DU_LIEU_NCCN": 6,
    "KY_SU_NCCN": 7,
    "GIAM_DOC_KY_THUAT": 8,
    "BAN_GIAM_DOC": 9,
    "ADMIN": 10,
}


@lru_cache(maxsize=1)
def load_guide() -> dict[str, Any]:
    raw = (GUIDE_DIR / "guide.json").read_bytes()
    guide = json.loads(raw)
    digest = hashlib.sha256(raw)
    for image in sorted(IMAGE_DIR.glob("*.webp")):
        digest.update(image.name.encode())
        digest.update(image.read_bytes())
    guide["revision"] = digest.hexdigest()[:12]
    return guide


def article_images(article: dict[str, Any]) -> list[str]:
    return [b["src"] for b in article["blocks"] if b["type"] == "image"]


def is_article_relevant(
    article: dict[str, Any], user: User, permissions: dict[str, bool]
) -> bool:
    access = article["access"]
    roles = access.get("roles")
    if roles and user.role_code not in roles:
        return False
    needed = access.get("any_permission")
    if needed and not any(permissions.get(key) for key in needed):
        return False
    required_all = access.get("all_permissions")
    if required_all and not all(permissions.get(key) for key in required_all):
        return False
    form = access.get("workshop_form")
    if form and user.workshop_unit is not None:
        return user.workshop_unit.default_form_code == form
    return True


def visible_articles(
    user: User, permissions: dict[str, bool], include_all: bool
) -> list[dict[str, Any]]:
    """Danh sách bài tài khoản được đọc, kèm cờ `mine` = đúng việc của tài khoản này."""
    can_view_all = include_all and user.role_code in VIEW_ALL_ROLES
    result = []
    for article in load_guide()["articles"]:
        mine = is_article_relevant(article, user, permissions)
        if mine or can_view_all:
            result.append({**article, "mine": mine})
    return result


def public_articles() -> list[dict[str, Any]]:
    return [
        {**a, "mine": True} for a in load_guide()["articles"] if a["access"].get("public")
    ]


def guide_payload(articles: list[dict[str, Any]], **extra: Any) -> dict[str, Any]:
    guide = load_guide()
    chapter_nos = {a["chapter"] for a in articles}
    return {
        "title": guide["title"],
        "version": guide["version"],
        "revision": guide["revision"],
        "chapters": [c for c in guide["chapters"] if c["no"] in chapter_nos],
        "articles": [{k: v for k, v in a.items() if k != "access"} for a in articles],
        **extra,
    }


# --------------------------------------------------------------------------
# Xuất Word
# --------------------------------------------------------------------------
NAVY = RGBColor(0x1B, 0x36, 0x5D)
_BOLD = re.compile(r"\*\*(.+?)\*\*")


def _add_rich(paragraph, text: str, size: float | None = None) -> None:
    pos = 0
    pieces: list[tuple[str, bool]] = []
    for m in _BOLD.finditer(text):
        pieces += [(text[pos : m.start()], False), (m[1], True)]
        pos = m.end()
    pieces.append((text[pos:], False))
    for piece, bold in pieces:
        if not piece:
            continue
        run = paragraph.add_run(piece)
        run.bold = bold
        if size:
            run.font.size = Pt(size)


def _shade(cell, fill: str) -> None:
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    cell._tc.get_or_add_tcPr().append(shd)


def _field(paragraph, instruction: str, placeholder: str = "1") -> None:
    for kind in ("begin", None, "separate", "text", "end"):
        run = paragraph.add_run()
        if kind is None:
            instr = OxmlElement("w:instrText")
            instr.set(qn("xml:space"), "preserve")
            instr.text = instruction
            run._r.append(instr)
        elif kind == "text":
            run.text = placeholder
        else:
            char = OxmlElement("w:fldChar")
            char.set(qn("w:fldCharType"), kind)
            run._r.append(char)


def _add_table(doc, rows: list[list[str]]) -> None:
    table = doc.add_table(rows=0, cols=len(rows[0]))
    table.style = "Table Grid"
    size = 8 if len(rows[0]) > 6 else 10
    for r, row in enumerate(rows):
        cells = table.add_row().cells
        for cell, value in zip(cells, row, strict=True):
            paragraph = cell.paragraphs[0]
            paragraph.paragraph_format.space_after = Pt(2)
            _add_rich(paragraph, f"**{value}**" if r == 0 else value, size)
            if r == 0:
                _shade(cell, "E8EDF5")
    header = OxmlElement("w:tblHeader")
    table.rows[0]._tr.get_or_add_trPr().append(header)
    doc.add_paragraph()


def _add_article(doc, article: dict[str, Any]) -> None:
    heading = article["title"]
    if not article["id"].endswith(".0"):
        heading = f"{article['id']}. {heading}"
    doc.add_heading(heading, level=2)
    step_no = 0
    for block in article["blocks"]:
        kind = block["type"]
        if kind in ("purpose", "path", "result"):
            label = {"purpose": "Mục đích", "path": "Đường dẫn", "result": "Kết quả"}[kind]
            _add_rich(doc.add_paragraph(), f"**{label}:** {block['text']}")
        elif kind == "heading":
            doc.add_heading(block["text"], level=3)
        elif kind == "step":
            step_no += 1
            _add_rich(doc.add_paragraph(), f"**Bước {step_no}:** {block['text']}")
        elif kind == "bullet":
            _add_rich(doc.add_paragraph(style="List Bullet"), block["text"])
        elif kind == "text":
            _add_rich(doc.add_paragraph(), block["text"])
        elif kind == "table":
            _add_table(doc, block["rows"])
        elif kind == "note":
            cell = doc.add_table(rows=1, cols=1, style="Table Grid").rows[0].cells[0]
            _shade(cell, "FFF8E6")
            _add_rich(cell.paragraphs[0], f"**{block['title']}**")
            for item in block["items"]:
                _add_rich(cell.add_paragraph(), f"• {item}")
            doc.add_paragraph()
        elif kind == "image":
            # Word không đọc được WebP nên đổi sang JPEG
            buffer = BytesIO()
            with Image.open(IMAGE_DIR / block["src"]) as im:
                im.convert("RGB").save(buffer, "JPEG", quality=85)
            buffer.seek(0)
            width = Cm(17)
            if block["height"] > block["width"]:
                width = Cm(min(17, 18 * block["width"] / block["height"]))
            doc.add_picture(buffer, width=width)
            picture = doc.paragraphs[-1]
            picture.alignment = WD_ALIGN_PARAGRAPH.CENTER
            picture.paragraph_format.keep_with_next = bool(block["caption"])
            if block["caption"]:
                caption = doc.add_paragraph()
                caption.alignment = WD_ALIGN_PARAGRAPH.CENTER
                run = caption.add_run(block["caption"])
                run.italic = True
                run.font.size = Pt(10)


@lru_cache(maxsize=4)
def build_guide_docx(article_ids: tuple[str, ...]) -> bytes:
    guide = load_guide()
    wanted = set(article_ids)
    articles = [a for a in guide["articles"] if a["id"] in wanted]

    doc = Document()
    section = doc.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.left_margin = section.right_margin = Cm(2)
    section.top_margin = section.bottom_margin = Cm(2)
    for name, size in (("Normal", 12), ("Heading 1", 16), ("Heading 2", 13.5), ("Heading 3", 12)):
        style = doc.styles[name]
        style.font.name = "Times New Roman"
        fonts = style.element.get_or_add_rPr().get_or_add_rFonts()
        for attr in list(fonts.attrib):
            if "Theme" in attr:
                del fonts.attrib[attr]
        for attr in ("w:ascii", "w:hAnsi", "w:eastAsia", "w:cs"):
            fonts.set(qn(attr), "Times New Roman")
        style.font.size = Pt(size)
        if name != "Normal":
            style.font.color.rgb = NAVY
    doc.styles["Normal"].paragraph_format.space_after = Pt(6)

    header = section.header.paragraphs[0]
    header.text = "VICO QMS — Tài liệu Hướng dẫn Sử dụng  |  Công ty TNHH Thắng Lợi (VICO)"
    header.runs[0].font.size = Pt(9)
    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer.add_run("Trang ")
    _field(footer, "PAGE")
    footer.add_run(" / ")
    _field(footer, "NUMPAGES")

    for _ in range(6):
        doc.add_paragraph()
    updated = max(a["updated_at"] for a in articles)
    cover = [
        ("CÔNG TY TNHH THẮNG LỢI (VICO)", 14),
        ("TÀI LIỆU HƯỚNG DẪN SỬ DỤNG PHẦN MỀM", 20),
        ("VICO QMS", 28),
        (f"Phiên bản {guide['version']} — cập nhật {'/'.join(reversed(updated.split('-')))}", 12),
    ]
    for text, size in cover:
        paragraph = doc.add_paragraph()
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        run = paragraph.add_run(text)
        run.bold = size > 12
        run.font.size = Pt(size)
        run.font.color.rgb = NAVY
    doc.add_page_break()

    title = doc.add_paragraph()
    run = title.add_run("MỤC LỤC")
    run.bold = True
    run.font.size = Pt(16)
    run.font.color.rgb = NAVY
    chapters = [c for c in guide["chapters"] if any(a["chapter"] == c["no"] for a in articles)]
    for chapter in chapters:
        _add_rich(doc.add_paragraph(), f"**CHƯƠNG {chapter['no']}: {chapter['title']}**", 11)
        for article in articles:
            if article["chapter"] == chapter["no"]:
                line = doc.add_paragraph()
                line.paragraph_format.left_indent = Cm(0.8)
                line.paragraph_format.space_after = Pt(1)
                prefix = "" if article["id"].endswith(".0") else f"{article['id']}. "
                _add_rich(line, f"{prefix}{article['title']}", 11)

    for chapter in chapters:
        doc.add_page_break()
        doc.add_heading(f"CHƯƠNG {chapter['no']}: {chapter['title']}", level=1)
        for article in articles:
            if article["chapter"] == chapter["no"]:
                _add_article(doc, article)

    doc.core_properties.title = guide["title"]
    doc.core_properties.author = "VICO"
    out = BytesIO()
    doc.save(out)
    return out.getvalue()
