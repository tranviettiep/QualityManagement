"""
Tách bản Word HDSD gốc thành kho nội dung chuẩn `app/data/user_guide/guide.json` + ảnh WebP.

Chỉ dùng MỘT LẦN để khởi tạo. Từ đó guide.json là nguồn duy nhất: sửa bài ở đó, web và bản Word
tải về tự cập nhật theo. Chạy lại sẽ ghi đè mọi chỉnh sửa tay nên phải thêm --force.

    python backend/scripts/import_user_guide_docx.py docs/HDSD_VICO_QMS.docx docs/hdsd_images [--force]
"""

import hashlib
import json
import re
import sys
from pathlib import Path

from docx import Document
from docx.table import Table
from docx.text.paragraph import Paragraph
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "app" / "data" / "user_guide"
MAX_IMAGE_WIDTH = 1440
LABELS = {"Mục đích:": "purpose", "Đường dẫn:": "path", "Kết quả:": "result"}


def rich(p: Paragraph) -> str:
    """Giữ chữ đậm bằng **...** (gộp các run liền nhau cùng kiểu)."""
    parts: list[list] = []
    for run in p.runs:
        if not run.text:
            continue
        bold = bool(run.bold) and bool(run.text.strip())
        if parts and parts[-1][0] == bold:
            parts[-1][1] += run.text
        else:
            parts.append([bold, run.text])
    out = []
    for bold, text in parts:
        if bold:
            core = text.strip()
            lead = text[: len(text) - len(text.lstrip())]
            tail = text[len(text.rstrip()) :]
            out.append(f"{lead}**{core}**{tail}")
        else:
            out.append(text)
    return "".join(out).strip()


def cell_text(cell) -> str:
    return "\n".join(t for t in (rich(p) for p in cell.paragraphs) if t)


def strip_label(text: str, label: str) -> str:
    return re.sub(rf"^\*\*{re.escape(label)}\*\*\s*|^{re.escape(label)}\s*", "", text).strip()


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    src, image_dir = Path(args[0]), Path(args[1])
    target = OUT / "guide.json"
    if target.exists() and "--force" not in sys.argv:
        sys.exit(f"{target} đã tồn tại; thêm --force nếu thật sự muốn ghi đè các chỉnh sửa tay.")

    names = {
        hashlib.md5(f.read_bytes()).hexdigest(): f.stem for f in image_dir.glob("*.png")
    }
    (OUT / "images").mkdir(parents=True, exist_ok=True)
    doc = Document(str(src))
    chapters: list[dict] = []
    articles: list[dict] = []
    current: dict | None = None

    for el in doc.element.body.iterchildren():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "p":
            p = Paragraph(el, doc)
            style, text = p.style.name, rich(p)
            plain = text.replace("**", "")
            if style == "Heading 1":
                m = re.match(r"CHƯƠNG (\d+): (.+)", plain)
                if not m:
                    continue
                chapters.append({"no": int(m[1]), "title": m[2], "intro": []})
                current = None
                continue
            if not chapters:
                continue
            if style == "Heading 2":
                m = re.match(r"(\d+\.\d+)\. (.+)", plain)
                if not m:  # 4A / 4B / 4C chỉ là vạch chia nhóm
                    current = None
                    continue
                current = {"id": m[1], "chapter": chapters[-1]["no"], "title": m[2], "blocks": []}
                articles.append(current)
                continue
            blocks = current["blocks"] if current else chapters[-1]["intro"]
            blips = el.findall(
                ".//{http://schemas.openxmlformats.org/drawingml/2006/main}blip"
            )
            if blips:
                for blip in blips:
                    rid = blip.get(
                        "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed"
                    )
                    blob = doc.part.related_parts[rid].blob
                    name = names[hashlib.md5(blob).hexdigest()]
                    with Image.open(image_dir / f"{name}.png") as im:
                        im = im.convert("RGB")
                        if im.width > MAX_IMAGE_WIDTH:
                            im = im.resize(
                                (MAX_IMAGE_WIDTH, round(im.height * MAX_IMAGE_WIDTH / im.width)),
                                Image.LANCZOS,
                            )
                        im.save(OUT / "images" / f"{name}.webp", quality=82, method=6)
                        blocks.append(
                            {"type": "image", "src": f"{name}.webp", "caption": "",
                             "width": im.width, "height": im.height}
                        )
                continue
            if not plain:
                continue
            if plain.startswith("Hình ") and blocks and blocks[-1]["type"] == "image":
                blocks[-1]["caption"] = plain
                continue
            if style == "Heading 3":
                blocks.append({"type": "heading", "text": plain})
                continue
            for label, kind in LABELS.items():
                if plain.startswith(label):
                    blocks.append({"type": kind, "text": strip_label(text, label)})
                    break
            else:
                m = re.match(r"Bước \d+:", plain)
                if m:
                    blocks.append({"type": "step", "text": strip_label(text, m[0])})
                elif style == "List Bullet":
                    blocks.append({"type": "bullet", "text": text})
                else:
                    blocks.append({"type": "text", "text": text})
        elif tag == "tbl" and chapters:
            blocks = current["blocks"] if current else chapters[-1]["intro"]
            rows = [[cell_text(c) for c in r.cells] for r in Table(el, doc).rows]
            if len(rows) == 1 and len(rows[0]) == 1:
                title, *items = rows[0][0].split("\n")
                blocks.append(
                    {"type": "note", "title": title.replace("**", ""),
                     "items": [re.sub(r"^(\*\*)?•\s*", r"\1", i) for i in items]}
                )
            else:
                rows[0] = [c.replace("**", "") for c in rows[0]]
                blocks.append({"type": "table", "rows": rows})

    target.write_text(
        json.dumps({"chapters": chapters, "articles": articles}, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8", newline="\n",
    )
    print(f"{len(chapters)} chương, {len(articles)} bài")


if __name__ == "__main__":
    main()
