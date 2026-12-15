from __future__ import annotations

from datetime import UTC, datetime
import io
import mimetypes
import re
import time
from typing import Any

import docx
import openpyxl
from googleapiclient.errors import HttpError as GoogleHttpError
from pptx import Presentation
from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    FoundryOntologyRule,
    KaizenProject,
    KaizenReportDocument,
    KbEvalCase,
    KnowledgeEntry,
    PlantProfile,
    Product,
)
from app.services.ai_gateway_service import (
    distill_rnd_report_fields,
    extract_multimodal_via_gemini_flash,
    get_or_create_ai_config,
    resolve_active_embedding_model_tag,
)
from app.services.code_generator import strip_vietnamese_accents
from app.services.drive_adapter import (
    is_confidential_name,
    RAG_FORBIDDEN_SUBFOLDERS,
    DriveAdapter,
    drive_access_denied_reason,
)
from app.services.embedding_service import compute_text_embedding_with_model

# Thứ tự ưu tiên nguồn khi mâu thuẫn (Mục 5 — CHIEN_LUOC_KHO_TRI_THUC_KNOWLEDGE_BASE_VICO_QMS.md)
SOURCE_AUTHORITY_MAP: dict[str, tuple[int, float, str]] = {
    "HDCN_DOC": (1, 0.18, "Mức 1 — HDCN hiện hành"),
    "HDCN": (1, 0.18, "Mức 1 — HDCN hiện hành"),
    "SOP": (2, 0.14, "Mức 2 — SOP / Quy trình KSCL"),
    "RD_EXPERIMENT": (3, 0.10, "Mức 3 — Báo cáo R&D đã nghiệm thu"),
    "LESSON_CARD": (3, 0.10, "Mức 3 — Thẻ bài học kiểm chứng"),
    "HISTORICAL_SUMMARY": (4, 0.05, "Mức 4 — Lịch sử sản xuất"),
    "EXCEL_MONTHLY_SUMMARY": (4, 0.05, "Mức 4 — Tổng hợp lịch sử Excel"),
    "REFERENCE_BOOK": (5, 0.02, "Mức 5 — Sách / Tài liệu tham khảo"),
}


def resolve_authority_info(
    source_type: str, structured_json: dict[str, Any] | None
) -> tuple[int, float, str]:
    if (
        source_type == "LESSON_CARD"
        and isinstance(structured_json, dict)
        and structured_json.get("origin") == "TACIT_EXPERIENCE"
    ):
        return (4, 0.06, "Mức 4 — Kinh nghiệm cá nhân")
    return SOURCE_AUTHORITY_MAP.get(
        source_type, (5, 0.02, f"Mức 5 — {source_type}")
    )


def _assert_not_confidential_contract(filename: str) -> None:
    if is_confidential_name(filename):
        raise ValueError(
            "Từ chối nạp tài liệu: Quy luật an toàn số 6 cấm tuyệt đối đưa Hợp đồng / Báo giá thương mại vào Kho Tri Thức."
        )


def _rows_to_markdown_table(rows: list[list[str]]) -> str:
    cleaned = [[c.replace("\n", " ").replace("|", "/").strip() for c in r] for r in rows]
    cleaned = [r for r in cleaned if any(r)]
    if not cleaned:
        return ""
    col_count = max(len(r) for r in cleaned)
    padded = [r + [""] * (col_count - len(r)) for r in cleaned]
    header = "| " + " | ".join(padded[0]) + " |"
    sep = "| " + " | ".join(["---"] * col_count) + " |"
    body = ["| " + " | ".join(r) + " |" for r in padded[1:]]
    return "\n".join([header, sep, *body])


def extract_text_universal(
    db: Session | None,
    *,
    filename: str,
    raw_bytes: bytes,
    actor_email: str | None = None,
) -> tuple[str, str]:
    """
    Bộ đọc đa định dạng không giới hạn 15 trang:
    - Hỗ trợ .txt, .md, .csv, .json, .pdf (mọi trang), .docx, .xlsx, .pptx
    - Với PDF bản scan mờ, ảnh chụp (.png/.jpg/.webp) và ghi âm (.mp3/.m4a/.wav):
      tự động gọi Gemini Flash Multimodal nếu đã bật API & dưới trần 300 USD;
      nếu chưa có API key thì đánh dấu NEEDS_REVIEW an toàn.
    """
    _assert_not_confidential_contract(filename)
    lower = filename.lower()

    if lower.endswith((".txt", ".md", ".csv", ".json")):
        txt = raw_bytes.decode("utf-8", errors="replace").strip()
        return (txt or f"Tài liệu {filename}"), ("READY" if len(txt) >= 15 else "NEEDS_REVIEW")

    if lower.endswith(".docx"):
        try:
            doc = docx.Document(io.BytesIO(raw_bytes))
            blocks: list[str] = []
            for p in doc.paragraphs:
                if p.text and p.text.strip():
                    blocks.append(p.text.strip())
            for tbl in doc.tables:
                t_rows = [[cell.text.strip() for cell in row.cells] for row in tbl.rows]
                md_tbl = _rows_to_markdown_table(t_rows)
                if md_tbl:
                    blocks.append(md_tbl)
            joined = "\n\n".join(blocks).strip()
            if len(joined) >= 15:
                return joined, "READY"
        except Exception:
            pass

    if lower.endswith(".xlsx"):
        try:
            wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True)
            sheets_md: list[str] = []
            for sname in wb.sheetnames:
                ws = wb[sname]
                s_rows: list[list[str]] = []
                for row in ws.iter_rows(values_only=True):
                    vals = [str(c).strip() if c is not None else "" for c in row]
                    if any(vals):
                        s_rows.append(vals)
                    if len(s_rows) >= 250:
                        break
                md_tbl = _rows_to_markdown_table(s_rows)
                if md_tbl:
                    sheets_md.append(f"### Bảng tính: {sname}\n{md_tbl}")
            joined = "\n\n".join(sheets_md).strip()
            if len(joined) >= 15:
                return joined, "READY"
        except Exception:
            pass

    if lower.endswith(".pptx"):
        try:
            prs = Presentation(io.BytesIO(raw_bytes))
            slides_md: list[str] = []
            for idx, slide in enumerate(prs.slides, start=1):
                s_parts: list[str] = [f"[Trang {idx} — Slide {idx}]"]
                for shape in slide.shapes:
                    if getattr(shape, "has_text_frame", False) and shape.text_frame:
                        t = shape.text_frame.text.strip()
                        if t:
                            s_parts.append(t)
                    if getattr(shape, "has_table", False) and shape.table:
                        t_rows = [
                            [c.text.strip() for c in r.cells] for r in shape.table.rows
                        ]
                        md_tbl = _rows_to_markdown_table(t_rows)
                        if md_tbl:
                            s_parts.append(md_tbl)
                if len(s_parts) > 1:
                    slides_md.append("\n".join(s_parts))
            joined = "\n\n".join(slides_md).strip()
            if len(joined) >= 15:
                return joined, "READY"
        except Exception:
            pass

    if lower.endswith(".pdf"):
        extracted_pages: list[str] = []
        try:
            reader = PdfReader(io.BytesIO(raw_bytes))
            for idx, page in enumerate(reader.pages, start=1):
                page_txt = (page.extract_text() or "").strip()
                if page_txt:
                    extracted_pages.append(f"[Trang {idx}]\n{page_txt}")
        except Exception:
            pass

        joined = "\n\n".join(extracted_pages).strip()
        if len(joined) >= 35:
            return joined, "READY"

        if db is not None:
            ocr_txt = extract_multimodal_via_gemini_flash(
                db,
                filename=filename,
                mime_type="application/pdf",
                raw_bytes=raw_bytes,
                actor_email=actor_email,
            )
            if ocr_txt and len(ocr_txt) >= 25:
                return ocr_txt, "READY"

        fallback = (
            joined
            or f"[Bản scan PDF: {filename}] Cần kiểm tra nhanh thông số (áp suất, nhiệt độ rót, quy định hàn sửa lỗi)."
        )
        return fallback, "NEEDS_REVIEW"

    if lower.endswith((".png", ".jpg", ".jpeg", ".webp", ".mp3", ".m4a", ".wav", ".ogg")):
        mime, _ = mimetypes.guess_type(filename)
        if not mime:
            mime = "audio/mpeg" if lower.endswith((".mp3", ".m4a")) else "image/jpeg"
        if db is not None:
            mm_txt = extract_multimodal_via_gemini_flash(
                db,
                filename=filename,
                mime_type=mime,
                raw_bytes=raw_bytes,
                actor_email=actor_email,
            )
            if mm_txt and len(mm_txt) >= 15:
                return mm_txt, "NEEDS_REVIEW"
        return (
            f"[Tệp đa phương thức: {filename}] Chờ gỡ băng / OCR (hãy bật khóa Gemini API hoặc nhập nội dung rà soát).",
            "NEEDS_REVIEW",
        )

    return f"[Tệp kỹ thuật: {filename}] Đã ghi nhận trong Kho Tri Thức.", "NEEDS_REVIEW"


def _extract_text_from_file_bytes(*, filename: str, raw_bytes: bytes) -> tuple[str, str]:
    """Giữ hàm tương thích ngược cho các luồng gọi cũ không truyền db."""
    return extract_text_universal(None, filename=filename, raw_bytes=raw_bytes)


def chunk_reference_book_text(
    *, title: str, raw_text: str, target_words: int = 550
) -> list[dict[str, str]]:
    """
    Chia nhỏ sách / tài liệu dài theo Chương/Mục & [Trang X] (khoảng 400–800 từ),
    bảo toàn trọn vẹn bảng Markdown không cắt ngang bảng.
    """
    lines = (raw_text or "").splitlines()
    blocks: list[tuple[str, str, str]] = []  # (heading, page, text_block)
    cur_heading = "Tổng quan"
    cur_page = "Trang 1"
    buf: list[str] = []
    in_table = False

    page_pat = re.compile(r"^\[Trang\s+(\d+)[^\]]*\]", re.IGNORECASE)
    head_pat = re.compile(
        r"^(#{1,4}\s+.+|Chương\s+\d+.*|CHƯƠNG\s+\d+.*|Mục\s+\d+\.\d+.*)",
        re.IGNORECASE,
    )

    def _flush_buf() -> None:
        if buf:
            txt = "\n".join(buf).strip()
            if txt:
                blocks.append((cur_heading, cur_page, txt))
            buf.clear()

    for ln in lines:
        stripped = ln.strip()
        m_pg = page_pat.match(stripped)
        if m_pg and not in_table:
            _flush_buf()
            cur_page = f"Trang {m_pg.group(1)}"
            continue
        if head_pat.match(stripped) and not in_table:
            _flush_buf()
            cur_heading = stripped.lstrip("#").strip()[:90]
            buf.append(ln)
            continue

        is_tbl_line = stripped.startswith("|") and stripped.endswith("|")
        if is_tbl_line:
            in_table = True
            buf.append(ln)
        else:
            if in_table:
                in_table = False
            buf.append(ln)

    _flush_buf()

    chunks: list[dict[str, str]] = []
    acc_texts: list[str] = []
    acc_words = 0
    chunk_heading = "Tổng quan"
    start_page = "Trang 1"
    end_page = "Trang 1"

    for h, pg, btxt in blocks:
        w_count = len(btxt.split())
        if not acc_texts:
            chunk_heading = h
            start_page = pg
        end_page = pg
        acc_texts.append(btxt)
        acc_words += w_count

        if acc_words >= target_words:
            pg_label = start_page if start_page == end_page else f"{start_page}–{end_page}"
            prefix = f"[Tài liệu: {title} | {chunk_heading} | {pg_label}]"
            chunks.append(
                {
                    "page_label": f"{chunk_heading} · {pg_label}",
                    "text": f"{prefix}\n" + "\n\n".join(acc_texts),
                }
            )
            acc_texts = []
            acc_words = 0

    if acc_texts:
        pg_label = start_page if start_page == end_page else f"{start_page}–{end_page}"
        prefix = f"[Tài liệu: {title} | {chunk_heading} | {pg_label}]"
        chunks.append(
            {
                "page_label": f"{chunk_heading} · {pg_label}",
                "text": f"{prefix}\n" + "\n\n".join(acc_texts),
            }
        )

    return chunks


def get_or_create_plant_profile(db: Session) -> PlantProfile:
    prof = db.scalar(select(PlantProfile).where(PlantProfile.singleton_key == "DEFAULT"))
    if prof is None:
        prof = PlantProfile(
            singleton_key="DEFAULT",
            plant_scale_markdown=(
                "- **Nhà máy Chính VICO:** Chuyên đúc mẫu cháy (`Lost Foam LFC`) & khuôn cát nhựa tự đóng rắn (`Alfaset`).\n"
                "- **Luồng dây chuyền chuẩn:** `PX Mẫu xốp (tạo mẫu, dán chùm, sơn & sấy >= 24h)` → `PX Khuôn / Đúc 1 (nấu rót ca đêm 21h–6h)` → `PX Nhiệt luyện 1 (làm sạch, bắn bi, cắt đậu, nhiệt luyện)` → `PX GCCK` → `PX Hoàn thiện & Bao gói`.\n"
                "- **Độ trễ dây chuyền đặc thù:** Lỗi phát hiện ở Hoàn thiện / GCCK ngày `T` thường tương ứng mẻ nấu rót Đúc 1 cách đó **`2–10 ngày` (trung bình ~5 ngày)**.\n"
                "- **Quy mô mã hàng:** Hàng nghìn mã sản phẩm/năm, hàng trăm mã luân chuyển/tháng, ~30 mã chạy đồng thời trên chuyền tại một thời điểm."
            ),
            equipment_limits_markdown=(
                "- **Lò nấu luyện cảm ứng trung tần (PX Đúc 1):** Nhiệt độ ra lò làm việc ổn định `1540 – 1630 °C`; kiểm soát xỉ & khử oxy tại lò/gầu trước khi rót.\n"
                "- **Hệ thống chân không & Hòm khuôn LFC:** Áp suất hút chân không làm việc chuẩn `-0,45 ÷ -0,65 kg/cm²` (cảnh báo hụt áp khi độ lớn `< 0,50 kg/cm²`; nguy cơ xâm nhập kim loại/cháy cát nếu sập áp cục bộ trong 0s–45s đầu khi rót).\n"
                "- **Buồng sấy mẫu xốp & lớp sơn chịu lửa:** Kiểm soát nhiệt độ & độ ẩm buồng sấy, thời gian sấy khô hoàn toàn lớp sơn và đường keo dán mẫu.\n"
                "- **Dây chuyền cát nhựa Alfaset & Lò nhiệt luyện:** Tuân thủ giới hạn kích thước buồng lò và chế độ làm nguội hiện có tại PX Nhiệt luyện 1."
            ),
            qc_instruments_markdown=(
                "- **Phân tích thành phần hóa học:** Máy quang phổ phát xạ (đọc C, Si, Mn, P, S, Cr, Ni, Mo, Cu, Al, V... theo kênh hiệu chuẩn hiện có của phòng thí nghiệm).\n"
                "- **Đo kiểm quá trình Đúc & Mẫu:** Can nhiệt nhúng đo nhiệt độ nước kim loại, đồng hồ/cảm biến áp suất âm chân không theo thùng rót, cốc/tỷ trọng kế đo độ nhớt `Baume` sơn khuôn, cân định lượng keo.\n"
                "- **Kiểm tra cơ tính & Không phá hủy (NDT):** Thử cơ tính/độ cứng, kiểm tra ngoại quan 100%, kiểm tra thẩm thấu `PT` / từ tính `MT` / siêu âm `UT` và đo kích thước gia công theo yêu cầu từng mã `HDCN`."
            ),
            qc_gates_and_weld_rules_markdown=(
                "- **Các cổng KSCL bắt buộc:** (1) Nghiệm thu mẫu trắng & chùm mẫu sau sơn sấy -> (2) Kiểm soát mẻ nấu, nhiệt rót & áp chân không tại `BM.KTCN.04.02` -> (3) Kiểm phôi thô sau bắn bi/cắt đậu tại NL1 -> (4) Kiểm sau gia công GCCK -> (5) Kiểm hoàn thiện 100% trước đóng gói (`BM.KTCN.04.03`).\n"
                "- **Quy định hàn sửa phôi đúc:** Chỉ được hàn đắp tại các vùng cho phép trong `HDCN` hiện hành bằng quy trình/vật liệu hàn được duyệt; vùng chịu lực đặc biệt hoặc cấm hàn bắt buộc phân loại `Hỏng (Scrap)`."
            ),
            updated_by="system_default",
        )
        db.add(prof)
        db.flush()
    return prof


def render_plant_profile_markdown(prof: PlantProfile) -> str:
    return (
        "### 1. Quy mô & Luồng dây chuyền VICO\n"
        f"{prof.plant_scale_markdown}\n\n"
        "### 2. Giới hạn Vật lý Thiết bị chính\n"
        f"{prof.equipment_limits_markdown}\n\n"
        "### 3. Thiết bị Đo kiểm KCS / Phòng Thí nghiệm\n"
        f"{prof.qc_instruments_markdown}\n\n"
        "### 4. Ma trận Cổng KSCL & Quy định Hàn sửa\n"
        f"{prof.qc_gates_and_weld_rules_markdown}"
    )


def match_ontology_rules_for_query(
    db: Session, query_text: str
) -> tuple[list[dict[str, Any]], list[str]]:
    """
    Khớp câu hỏi với Từ điển Từ lóng xưởng & Ma trận Khuyết tật <-> Thông số công nghệ (Ontology nhẹ).
    Trả về (danh sách luật khớp, danh sách từ khóa mở rộng câu hỏi).
    """
    q_norm = strip_vietnamese_accents((query_text or "").lower())
    if not q_norm.strip():
        return [], []

    rules = list(
        db.scalars(
            select(FoundryOntologyRule).where(FoundryOntologyRule.is_active.is_(True))
        ).all()
    )
    matched: list[dict[str, Any]] = []
    expanded_terms: list[str] = []

    for r in rules:
        candidates = [r.canonical_name, r.metallurgical_class, *(r.shop_synonyms_json or [])]
        hit = False
        for term in candidates:
            t_norm = strip_vietnamese_accents(term.lower()).strip()
            if t_norm and len(t_norm) >= 3 and t_norm in q_norm:
                hit = True
                break
        if hit:
            matched.append(
                {
                    "concept_code": r.concept_code,
                    "canonical_name": r.canonical_name,
                    "metallurgical_class": r.metallurgical_class,
                    "process_scope": r.process_scope,
                    "shop_synonyms": r.shop_synonyms_json or [],
                    "linked_process_params": r.linked_process_params_json or [],
                    "recommended_checks_markdown": r.recommended_checks_markdown,
                }
            )
            expanded_terms.append(r.canonical_name)
            expanded_terms.append(r.metallurgical_class)
            expanded_terms.extend((r.linked_process_params_json or [])[:3])

    return matched, expanded_terms


def sync_drive_hdcn_to_kb(
    db: Session,
    *,
    drive_adapter: DriveAdapter,
    actor_email: str,
    product_id: int | None = None,
) -> dict[str, Any]:
    """
    Quét thư mục con được phép ('HDCN' & 'Báo cáo chất lượng') trên Drive,
    TUYỆT ĐỐI BỎ QUA 'Hợp đồng' & 'Ảnh lỗi' (Quy luật 6).

    Thư mục/tệp không truy cập được (404/403) chỉ bị bỏ qua và liệt kê trong kết quả,
    không làm dừng việc đồng bộ các sản phẩm còn lại.
    """
    stmt = select(Product)
    if product_id is not None:
        stmt = stmt.where(Product.id == product_id)
    products = list(db.scalars(stmt).all())

    synced_files = 0
    needs_review_count = 0
    skipped_confidential_checks = 0
    skipped_folders: list[dict[str, Any]] = []
    skipped_files: list[dict[str, Any]] = []

    for prod in products:
        if not prod.drive_folder_ref:
            continue
        try:
            allowed_files = drive_adapter.list_rag_allowed_files(prod.drive_folder_ref)
        except GoogleHttpError as exc:
            reason = drive_access_denied_reason(exc)
            if reason is None:
                raise
            skipped_folders.append(
                {
                    "product_id": prod.id,
                    "product_code": prod.code,
                    "product_name": prod.name,
                    "reason": reason,
                }
            )
            continue
        for f_item in allowed_files:
            if (
                f_item.subfolder in RAG_FORBIDDEN_SUBFOLDERS
                or "Hợp đồng" in f_item.file_ref
            ):
                skipped_confidential_checks += 1
                continue

            try:
                raw_bytes = drive_adapter.read_photo_bytes(f_item.file_ref)
            except GoogleHttpError as exc:
                reason = drive_access_denied_reason(exc)
                if reason is None:
                    raise
                skipped_files.append(
                    {
                        "product_code": prod.code,
                        "filename": f_item.name,
                        "reason": reason,
                    }
                )
                continue
            extracted_txt, sync_st = extract_text_universal(
                db,
                filename=f_item.name,
                raw_bytes=raw_bytes,
                actor_email=actor_email,
            )
            enriched_for_vec = (
                f"Sản phẩm {prod.name} ({prod.code}) Mác thép {prod.steel_grade} "
                f"Công nghệ {prod.casting_process}: {extracted_txt}"
            )
            emb, emb_model = compute_text_embedding_with_model(
                db, enriched_for_vec, actor_email=actor_email
            )
            group_code = prod.code.split(".")[0] if "." in prod.code else None

            existing = db.scalar(
                select(KnowledgeEntry).where(
                    KnowledgeEntry.drive_file_ref == f_item.file_ref
                )
            )
            if existing:
                if existing.sync_status != "OBSOLETE":
                    existing.raw_text = extracted_txt
                    existing.sync_status = sync_st
                    existing.embedding_model = emb_model
                    existing.embedding = emb
            else:
                db.add(
                    KnowledgeEntry(
                        source_type="HDCN_DOC",
                        product_id=prod.id,
                        product_group_code=group_code,
                        process_scope=(
                            "MOLDING_LFC"
                            if prod.casting_process == "LFC"
                            else "MOLDING_ALFASET"
                            if prod.casting_process == "ALFASET"
                            else "ALL"
                        ),
                        title=f"[{f_item.subfolder}] {f_item.name} — {prod.name}",
                        doc_code=(prod.suggested_doc_codes_json or {}).get("HDCN")
                        or f"HDCN-{prod.code}",
                        drive_file_ref=f_item.file_ref,
                        raw_text=extracted_txt,
                        structured_json={
                            "subfolder": f_item.subfolder,
                            "filename": f_item.name,
                            "steel_grade": prod.steel_grade,
                        },
                        sync_status=sync_st,
                        embedding_model=emb_model,
                        embedding=emb,
                        created_by=actor_email,
                    )
                )
            synced_files += 1
            if sync_st == "NEEDS_REVIEW":
                needs_review_count += 1

    db.flush()
    return {
        "products_scanned": len(products),
        "synced_files": synced_files,
        "needs_review_count": needs_review_count,
        "hop_dong_blocked": True,
        "skipped_folders_count": len(skipped_folders),
        "skipped_folders": skipped_folders,
        "skipped_files_count": len(skipped_files),
        "skipped_files": skipped_files,
    }


def create_lesson_card_entry(
    db: Session,
    *,
    product: Product | None,
    title: str,
    symptom: str,
    root_cause: str,
    successful_fix: str,
    failed_fixes: str | None,
    source_type: str = "LESSON_CARD",
    process_scope: str = "ALL",
    origin: str = "CLOSED_TICKET",
    extra_structured: dict[str, Any] | None = None,
    doc_code: str | None = None,
    sync_status: str = "READY",
    existing_entry_id: int | None = None,
    actor_email: str,
) -> KnowledgeEntry:
    group_code = (
        product.code.split(".")[0]
        if (product and "." in product.code)
        else None
    )
    raw_text = (
        f"Sản phẩm: {product.name + ' (' + product.code + ')' if product else 'Dùng chung'}\n"
        f"Triệu chứng / Tình huống: {symptom}\n"
        f"Nguyên nhân gốc / Cơ lý: {root_cause}\n"
        f"Giải pháp thành công: {successful_fix}\n"
        f"Giải pháp đã thử nhưng thất bại: {failed_fixes or 'Không ghi nhận'}"
    )
    emb, emb_model = compute_text_embedding_with_model(
        db, f"{title}\n{raw_text}", actor_email=actor_email
    )
    s_json: dict[str, Any] = {
        "origin": origin,
        "symptom": symptom,
        "root_cause": root_cause,
        "successful_fix": successful_fix,
        "failed_fixes": failed_fixes,
    }
    if extra_structured:
        s_json.update(extra_structured)

    if existing_entry_id is not None:
        existing = db.get(KnowledgeEntry, existing_entry_id)
        if existing is not None:
            existing.source_type = source_type
            existing.product_id = product.id if product else None
            existing.product_group_code = group_code
            existing.process_scope = process_scope or "ALL"
            existing.title = title
            existing.doc_code = doc_code
            existing.raw_text = raw_text
            existing.structured_json = s_json
            existing.sync_status = sync_status
            existing.embedding_model = emb_model
            existing.embedding = emb
            db.flush()
            return existing

    entry = KnowledgeEntry(
        source_type=source_type,
        product_id=product.id if product else None,
        product_group_code=group_code,
        process_scope=process_scope or "ALL",
        title=title,
        doc_code=doc_code,
        raw_text=raw_text,
        structured_json=s_json,
        sync_status=sync_status,
        embedding_model=emb_model,
        embedding=emb,
        created_by=actor_email,
    )
    db.add(entry)
    db.flush()
    return entry


def vectorize_kaizen_report_to_kb(
    db: Session,
    *,
    report: KaizenReportDocument,
    project: KaizenProject,
    actor_email: str,
) -> KnowledgeEntry:
    """
    Chuyển 1 Báo cáo Dự án cải tiến đã được phê duyệt (status == 'COMPLETED')
    sang Kho Tri Thức (Bậc 3 `RD_EXPERIMENT`, sync_status='READY') và tính vector 1536 chiều.
    Khi sửa báo cáo và gọi lại hàm này, bản ghi KnowledgeEntry liên kết được cập nhật tại chỗ (không nhân bản).
    """
    prod_ids = list(
        dict.fromkeys(
            [
                *(project.product_ids_json or []),
                *([project.product_id] if project.product_id else []),
            ]
        )
    )
    linked_prods = (
        list(db.scalars(select(Product).where(Product.id.in_(prod_ids))).all())
        if prod_ids
        else []
    )
    prod_by_id = {p.id: p for p in linked_prods}
    ordered_prods = [prod_by_id[pid] for pid in prod_ids if pid in prod_by_id]
    primary_prod = project.product or (ordered_prods[0] if ordered_prods else None)

    group_code: str | None = None
    if project.product_group is not None:
        group_code = project.product_group.code
    elif primary_prod and "." in primary_prod.code:
        group_code = primary_prod.code.split(".")[0]

    process_scope = project.process_scope or "ALL"
    if process_scope == "ALL" and primary_prod:
        if primary_prod.casting_process == "LFC":
            process_scope = "MOLDING_LFC"
        elif primary_prod.casting_process == "ALFASET":
            process_scope = "MOLDING_ALFASET"

    scope_segments: list[str] = []
    if project.product_group is not None:
        scope_segments.append(
            f"Nhóm SP {project.product_group.code} ({project.product_group.name})"
        )
    if ordered_prods:
        scope_segments.append(
            "Sản phẩm: "
            + ", ".join(f"{p.code} ({p.name} · {p.steel_grade})" for p in ordered_prods)
        )
    scope_segments.append(f"Công đoạn: {process_scope}")
    scope_text = " · ".join(scope_segments)

    doc_code = f"KZ-REP-{report.id}"
    title = f"[{project.code}] {report.title.strip()}"
    content_text = (report.report_content or "").strip()
    attachment_md = (report.extracted_markdown or "").strip()

    raw_sections = [
        f"# {title}",
        f"- **Dự án cải tiến:** [{project.code}] {project.name}",
        f"- **Phụ trách dự án:** {project.owner_name or '—'}",
        f"- **Phạm vi áp dụng:** {scope_text}",
    ]
    if (project.problem_statement or "").strip():
        raw_sections.append(f"- **Nội dung dự án:** {project.problem_statement.strip()}")
    if report.approved_by:
        raw_sections.append(f"- **Phê duyệt nghiệm thu:** {report.approved_by}")
    if content_text:
        raw_sections.append(f"\n## Nội dung Báo cáo Dự án\n{content_text}")
    if attachment_md and attachment_md != content_text:
        fname_note = f" (`{report.original_filename}`)" if report.original_filename else ""
        raw_sections.append(
            f"\n## Nội dung Tài liệu Đính kèm{fname_note}\n{attachment_md[:6000]}"
        )
    raw_text = "\n".join(raw_sections)

    prod_keywords = " ".join(
        f"{p.code} {p.name} {p.steel_grade}" for p in ordered_prods
    )
    vec_input = f"{title}\n{prod_keywords}\n{raw_text[:8000]}"
    emb, emb_model = compute_text_embedding_with_model(
        db, vec_input, actor_email=actor_email
    )

    summary_solution = (content_text or attachment_md or report.title)[:1500]
    structured_payload: dict[str, Any] = {
        "origin": "KAIZEN_REPORT",
        "kaizen_project_id": project.id,
        "kaizen_project_code": project.code,
        "kaizen_report_id": report.id,
        "kaizen_product_ids": prod_ids,
        "problem_and_goal": (project.problem_statement or project.name).strip(),
        "scope": scope_text,
        "failed_trials": "Xem chi tiết trong nội dung báo cáo dự án.",
        "verified_solution": summary_solution,
        "boundary_conditions": project.notes or "Áp dụng theo điều kiện VICO.",
        "verified_failed_trials": True,
        "verified_solution_confirm": True,
        "reviewed_by": report.approved_by or actor_email,
    }
    if report.original_filename:
        structured_payload["original_filename"] = report.original_filename

    existing: KnowledgeEntry | None = None
    if report.kb_entry_id:
        existing = db.get(KnowledgeEntry, report.kb_entry_id)
    if existing is None:
        existing = db.scalar(
            select(KnowledgeEntry).where(KnowledgeEntry.doc_code == doc_code)
        )

    if existing is not None:
        existing.source_type = "RD_EXPERIMENT"
        existing.product_id = primary_prod.id if primary_prod else None
        existing.product_group_code = group_code
        existing.process_scope = process_scope
        existing.title = title
        existing.doc_code = doc_code
        existing.drive_file_ref = report.drive_file_ref
        existing.raw_text = raw_text
        existing.structured_json = structured_payload
        existing.sync_status = "READY"
        existing.embedding_model = emb_model
        existing.embedding = emb
        db.flush()
        report.kb_entry_id = existing.id
        report.vectorized_at = datetime.now(UTC)
        db.flush()
        return existing

    entry = KnowledgeEntry(
        source_type="RD_EXPERIMENT",
        product_id=primary_prod.id if primary_prod else None,
        product_group_code=group_code,
        process_scope=process_scope,
        is_restricted=False,
        title=title,
        doc_code=doc_code,
        drive_file_ref=report.drive_file_ref,
        raw_text=raw_text,
        structured_json=structured_payload,
        sync_status="READY",
        embedding_model=emb_model,
        embedding=emb,
        created_by=actor_email,
    )
    db.add(entry)
    db.flush()
    report.kb_entry_id = entry.id
    report.vectorized_at = datetime.now(UTC)
    db.flush()
    return entry


def vectorize_kaizen_project_to_kb(
    db: Session,
    *,
    project: KaizenProject,
    actor_email: str,
) -> KnowledgeEntry:
    """
    Đúc kết tự động Dự án & Chương trình Cải tiến (1 SP, nhiều SP, Nhóm SP hoặc Toàn công đoạn,
    kèm nhật ký các đợt thử nghiệm và toàn bộ báo cáo đính kèm) thành tài liệu Bậc 3 `RD_EXPERIMENT`
    trong Kho Tri Thức và băm vector 1536 chiều.
    """
    prod_ids = list(dict.fromkeys([*(project.product_ids_json or []), *([project.product_id] if project.product_id else [])]))
    linked_prods = (
        list(db.scalars(select(Product).where(Product.id.in_(prod_ids))).all())
        if prod_ids
        else []
    )
    prod_by_id = {p.id: p for p in linked_prods}
    ordered_prods = [prod_by_id[pid] for pid in prod_ids if pid in prod_by_id]
    primary_prod = project.product or (ordered_prods[0] if ordered_prods else None)

    defect_label = (
        project.target_defect_type.name
        if project.target_defect_type is not None
        else "Cải tiến & tối ưu ổn định chất lượng"
    )
    group_code: str | None = None
    if project.product_group is not None:
        group_code = project.product_group.code
    elif primary_prod and "." in primary_prod.code:
        group_code = primary_prod.code.split(".")[0]

    process_scope = project.process_scope or "ALL"
    if process_scope == "ALL" and primary_prod:
        if primary_prod.casting_process == "LFC":
            process_scope = "MOLDING_LFC"
        elif primary_prod.casting_process == "ALFASET":
            process_scope = "MOLDING_ALFASET"

    sorted_samples = sorted(project.samples or [], key=lambda s: s.sample_order)
    has_any_best = any(
        s.is_best_sample or s.outcome_status == "ADOPTED" for s in sorted_samples
    )

    failed_lines: list[str] = []
    best_lines: list[str] = []
    trial_table_rows: list[list[str]] = [
        [
            "Đợt / Mã mẫu",
            "Ngày thử",
            "Nội dung thay đổi & Thông số",
            "Kết quả thực tế",
            "Đánh giá",
        ]
    ]

    for s in sorted_samples:
        pts_sorted = sorted(s.pressure_points or [], key=lambda p: p.second_mark)
        events = [
            f"{p.second_mark}s (-{p.vacuum_load_kgcm2:.2f}): {p.event_label}"
            for p in pts_sorted
            if p.event_label
        ]
        param_bits: list[str] = []
        if (s.change_summary or "").strip():
            param_bits.append(s.change_summary.strip())
        if isinstance(s.custom_params_json, dict) and s.custom_params_json:
            kv_str = ", ".join(
                f"{k}: {v}" for k, v in s.custom_params_json.items() if str(v).strip()
            )
            if kv_str and kv_str not in " ".join(param_bits):
                param_bits.append(kv_str)
        legacy_bits: list[str] = []
        if s.pour_temp_c is not None:
            legacy_bits.append(f"Nhiệt rót {s.pour_temp_c:g}°C")
        if s.pour_speed_kgs is not None:
            legacy_bits.append(f"Vận tốc {s.pour_speed_kgs:g} kg/s")
        if s.vacuum_summary_text:
            legacy_bits.append(f"Chân không {s.vacuum_summary_text}")
        if legacy_bits:
            leg_joined = ", ".join(legacy_bits)
            if leg_joined not in " ".join(param_bits):
                param_bits.append(leg_joined)

        is_adopted = bool(s.is_best_sample or s.outcome_status == "ADOPTED")
        is_failed = bool(s.is_collapsed or s.outcome_status == "FAILED")

        if s.is_collapsed:
            status_tag = (
                f"SẬP KHUÔN @{s.collapse_second}s"
                if s.collapse_second is not None
                else "SẬP KHUÔN"
            )
        elif is_failed:
            status_tag = "THẤT BẠI / LOẠI BỎ"
        elif is_adopted:
            status_tag = "PHƯƠNG ÁN TỐI ƯU ★"
        else:
            status_tag = "Khả quan / Đang tinh chỉnh"

        change_str = " · ".join(param_bits) if param_bits else "—"
        res_str = (s.result_summary or "").strip()
        if events:
            res_str = f"{res_str} [{' ; '.join(events)}]".strip()

        trial_table_rows.append(
            [
                s.sample_code,
                s.trial_date.isoformat() if s.trial_date else "—",
                change_str,
                res_str or "—",
                status_tag,
            ]
        )

        detail_line = (
            f"Đợt/Mẫu {s.sample_code}"
            + (f" ({change_str})" if change_str != "—" else "")
            + f": {status_tag}."
            + (f" {res_str}" if res_str else "")
        ).strip()

        if is_failed or (has_any_best and not is_adopted):
            failed_lines.append(detail_line)
        elif is_adopted:
            best_lines.append(detail_line)

    unit_lbl = (project.metric_unit or "% lỗi").strip()
    metric_parts: list[str] = []
    if project.before_defect_rate_pct is not None:
        metric_parts.append(f"trước cải tiến {project.before_defect_rate_pct:g} ({unit_lbl})")
    if project.target_metric_value is not None:
        metric_parts.append(f"mục tiêu {project.target_metric_value:g} ({unit_lbl})")
    if project.after_defect_rate_pct is not None:
        metric_parts.append(f"đạt được {project.after_defect_rate_pct:g} ({unit_lbl})")
    rate_summary = f" ({' → '.join(metric_parts)})" if metric_parts else ""

    prob_text = (project.problem_statement or "").strip()
    goal_text = (
        f"[{project.code}] {project.name} — {prob_text or defect_label}{rate_summary}."
    )

    scope_segments: list[str] = []
    if project.product_group is not None:
        scope_segments.append(
            f"Nhóm SP {project.product_group.code} ({project.product_group.name})"
        )
    if ordered_prods:
        scope_segments.append(
            "Sản phẩm: "
            + ", ".join(f"{p.code} ({p.name} · {p.steel_grade})" for p in ordered_prods)
        )
    scope_segments.append(f"Công đoạn: {process_scope}")
    scope_text = " · ".join(scope_segments)

    failed_text = (
        "\n".join(f"- {ln}" for ln in failed_lines)
        if failed_lines
        else "Chưa ghi nhận phương án thử sai / thông số cấm lặp lại."
    )
    solution_parts = [f"- {ln}" for ln in best_lines]
    if (project.conclusion_note or "").strip():
        solution_parts.append(f"- Kết luận chuẩn hóa: {project.conclusion_note.strip()}")
    verified_solution_text = (
        "\n".join(solution_parts)
        if solution_parts
        else "[Đang triển khai — chờ chốt phương án nghiệm thu]"
    )

    params_dict = project.process_params_json or {}
    boundary_text = (
        "; ".join(f"{k}: {v}" for k, v in params_dict.items() if str(v).strip())
        if params_dict
        else "Áp dụng theo điều kiện thiết bị & HDCN hiện hành của nhà máy VICO."
    )

    reports_list = list(project.reports or [])
    report_blocks: list[str] = []
    for rep in reports_list:
        body_parts = [
            p.strip()
            for p in [(rep.report_content or ""), (rep.extracted_markdown or "")]
            if p and p.strip()
        ]
        excerpt = "\n\n".join(body_parts)
        if excerpt:
            file_note = f" (`{rep.original_filename}`)" if rep.original_filename else ""
            report_blocks.append(f"### Báo cáo: {rep.title}{file_note}\n{excerpt[:4000]}")

    is_ready = project.status == "COMPLETED" and bool(solution_parts or report_blocks)
    sync_status = "READY" if is_ready else "NEEDS_REVIEW"

    doc_code = f"KAIZEN-{project.code}"
    scope_badge = (
        ", ".join(p.code for p in ordered_prods[:3])
        + (f" +{len(ordered_prods) - 3}" if len(ordered_prods) > 3 else "")
        if ordered_prods
        else (project.product_group.code if project.product_group else "VICO")
    )
    title = f"[{project.code}] {project.name} ({scope_badge})"
    md_table = (
        _rows_to_markdown_table(trial_table_rows)
        if len(trial_table_rows) > 1
        else "_Chưa có dòng nhật ký đợt thử riêng (xem báo cáo đính kèm bên dưới)._"
    )

    raw_sections = [
        f"# {title}",
        f"- **Phạm vi:** {scope_text}",
        f"- **Bài toán & Mục tiêu:** {goal_text}",
        f"- **Điều kiện biên / Ghi chú nền:** {boundary_text}",
        f"\n## 1. Nhật Ký Các Đợt Thử Nghiệm\n{md_table}",
        f"\n## 2. Phương Án Đã Thử Nhưng Thất Bại / Tránh Lặp Lại\n{failed_text}",
        f"\n## 3. Phương Án Tối Ưu & Kết Luận Nghiệm Thu\n{verified_solution_text}",
    ]
    if report_blocks:
        raw_sections.append(
            "\n## 4. Nội Dung Báo Cáo Kỹ Thuật Đính Kèm\n" + "\n\n".join(report_blocks)
        )
    raw_text = "\n".join(raw_sections)

    prod_keywords = " ".join(
        f"{p.code} {p.name} {p.steel_grade}" for p in ordered_prods
    )
    vec_input = f"{title}\n{prod_keywords}\n{raw_text[:8000]}"
    emb, emb_model = compute_text_embedding_with_model(
        db, vec_input, actor_email=actor_email
    )

    structured_payload: dict[str, Any] = {
        "origin": "KAIZEN_PROJECT",
        "kaizen_project_id": project.id,
        "kaizen_project_code": project.code,
        "kaizen_product_ids": prod_ids,
        "problem_and_goal": goal_text,
        "scope": scope_text,
        "failed_trials": failed_text,
        "verified_solution": verified_solution_text,
        "boundary_conditions": boundary_text,
        "verified_failed_trials": is_ready,
        "verified_solution_confirm": is_ready,
    }
    if is_ready:
        structured_payload["reviewed_by"] = actor_email

    existing = db.scalar(
        select(KnowledgeEntry).where(KnowledgeEntry.doc_code == doc_code)
    )
    if existing is not None:
        existing.source_type = "RD_EXPERIMENT"
        existing.product_id = primary_prod.id if primary_prod else None
        existing.product_group_code = group_code
        existing.process_scope = process_scope
        existing.title = title
        existing.raw_text = raw_text
        existing.structured_json = structured_payload
        existing.sync_status = sync_status
        existing.embedding_model = emb_model
        existing.embedding = emb
        db.flush()
        return existing

    entry = KnowledgeEntry(
        source_type="RD_EXPERIMENT",
        product_id=primary_prod.id if primary_prod else None,
        product_group_code=group_code,
        process_scope=process_scope,
        is_restricted=False,
        title=title,
        doc_code=doc_code,
        raw_text=raw_text,
        structured_json=structured_payload,
        sync_status=sync_status,
        embedding_model=emb_model,
        embedding=emb,
        created_by=actor_email,
    )
    db.add(entry)
    db.flush()
    return entry


def ingest_uploaded_kb_document(
    db: Session,
    *,
    filename: str,
    raw_bytes: bytes,
    title: str | None,
    source_type: str,
    process_scope: str = "ALL",
    product_id: int | None = None,
    doc_code: str | None = None,
    is_restricted: bool = False,
    actor_email: str,
) -> dict[str, Any]:
    """
    Cổng nạp tài liệu đa định dạng chuẩn hóa theo 3 khuôn tri thức:
    - RD_EXPERIMENT: Tóm tắt 5 trường, bắt buộc trạng thái NEEDS_REVIEW chờ duyệt đối chiếu song song.
    - REFERENCE_BOOK: Nếu dài > 450 từ thì tự chia đoạn theo Chương/Mục/Trang (giữ nguyên bảng Markdown).
    - SOP / HDCN_DOC / LESSON_CARD: Trích xuất toàn văn và băm vector đồng bộ.
    """
    _assert_not_confidential_contract(filename)
    prod = db.get(Product, product_id) if product_id else None
    extracted_txt, base_status = extract_text_universal(
        db, filename=filename, raw_bytes=raw_bytes, actor_email=actor_email
    )
    resolved_title = (title or "").strip() or filename
    group_code = prod.code.split(".")[0] if (prod and "." in prod.code) else None

    structured: dict[str, Any] = {"original_filename": filename}
    final_status = base_status

    if source_type == "RD_EXPERIMENT":
        distilled = distill_rnd_report_fields(
            db, title=resolved_title, raw_text=extracted_txt, actor_email=actor_email
        )
        structured.update(distilled)
        # Bắt buộc duyệt đối chiếu song song trước khi đưa vào sử dụng
        final_status = "NEEDS_REVIEW"

    vec_input = (
        f"{resolved_title}\n"
        f"{prod.code + ' ' + prod.steel_grade if prod else ''}\n"
        f"{extracted_txt[:8000]}"
    )
    emb, emb_model = compute_text_embedding_with_model(
        db, vec_input, actor_email=actor_email
    )

    parent_entry = KnowledgeEntry(
        source_type=source_type,
        product_id=prod.id if prod else None,
        product_group_code=group_code,
        process_scope=process_scope or "ALL",
        is_restricted=bool(is_restricted),
        title=resolved_title,
        doc_code=doc_code,
        raw_text=extracted_txt,
        structured_json=structured,
        sync_status=final_status,
        embedding_model=emb_model,
        embedding=emb,
        created_by=actor_email,
    )
    db.add(parent_entry)
    db.flush()

    created_chunks = 0
    if source_type == "REFERENCE_BOOK" and len(extracted_txt.split()) > 450:
        chunks = chunk_reference_book_text(title=resolved_title, raw_text=extracted_txt)
        for idx, ch in enumerate(chunks, start=1):
            c_emb, c_model = compute_text_embedding_with_model(
                db, ch["text"], actor_email=actor_email
            )
            db.add(
                KnowledgeEntry(
                    source_type="REFERENCE_BOOK",
                    product_id=prod.id if prod else None,
                    product_group_code=group_code,
                    process_scope=process_scope or "ALL",
                    is_restricted=bool(is_restricted),
                    parent_entry_id=parent_entry.id,
                    chunk_index=idx,
                    page_label=ch["page_label"][:120],
                    title=f"{resolved_title} [{ch['page_label'][:60]}]",
                    doc_code=doc_code,
                    raw_text=ch["text"],
                    structured_json={
                        "original_filename": filename,
                        "is_book_chunk": True,
                        "chunk_index": idx,
                    },
                    sync_status=final_status,
                    embedding_model=c_model,
                    embedding=c_emb,
                    created_by=actor_email,
                )
            )
            created_chunks += 1
        parent_entry.structured_json = {
            **structured,
            "chunk_count": created_chunks,
        }
        db.flush()

    return {
        "entry": parent_entry,
        "chunks_created": created_chunks,
        "sync_status": final_status,
    }


def search_knowledge_hybrid(
    db: Session,
    *,
    query_text: str,
    product_id: int | None = None,
    product_group_code: str | None = None,
    process_scope: str | None = None,
    can_view_restricted: bool = True,
    top_k: int = 6,
) -> list[dict[str, Any]]:
    """
    Hybrid Retriever v2:
    1. Mở rộng từ đồng nghĩa & từ lóng xưởng từ FoundryOntologyRule.
    2. Chống trộn vector: chỉ tính cosine distance trên bản ghi có cùng `embedding_model`.
    3. Kết hợp khớp từ khóa / mã SP / mác thép từ danh mục `Product` (Full-Text / Keyword).
    4. Tự động loại bỏ bản OBSOLETE và báo cáo RD_EXPERIMENT chưa duyệt đối chiếu (NEEDS_REVIEW).
    5. Cộng trọng số theo Thứ tự Ưu tiên Nguồn (HDCN > SOP > R&D/Ticket > Kinh nghiệm > Sách).
    """
    _, expanded_terms = match_ontology_rules_for_query(db, query_text)
    expanded_query = (
        f"{query_text} {' '.join(expanded_terms)}".strip()
        if expanded_terms
        else query_text
    )

    q_vec, q_model = compute_text_embedding_with_model(db, expanded_query)
    dist_col = KnowledgeEntry.embedding.cosine_distance(q_vec).label("cos_dist")

    target_prod = db.get(Product, product_id) if product_id else None
    if target_prod and not product_group_code and "." in target_prod.code:
        product_group_code = target_prod.code.split(".")[0]

    # Loại các bản ghi gốc của sách đã chia thành các đoạn con để không trả trùng cả cuốn sách
    parent_ids_with_chunks = set(
        db.scalars(
            select(KnowledgeEntry.parent_entry_id).where(
                KnowledgeEntry.parent_entry_id.is_not(None)
            )
        ).all()
    )

    stmt = (
        select(KnowledgeEntry, dist_col)
        .options(selectinload(KnowledgeEntry.product))
        .where(KnowledgeEntry.sync_status != "OBSOLETE")
    )
    if not can_view_restricted:
        stmt = stmt.where(KnowledgeEntry.is_restricted.is_(False))
    if process_scope and process_scope != "ALL":
        stmt = stmt.where(KnowledgeEntry.process_scope.in_([process_scope, "ALL"]))

    rows = db.execute(stmt).all()

    q_raw_lower = (query_text or "").lower().strip()
    q_norm = strip_vietnamese_accents(expanded_query.lower())
    q_tokens = [t for t in re.findall(r"[a-z0-9\.]+", q_norm) if len(t) >= 2]

    scored: list[tuple[float, int, KnowledgeEntry]] = []
    for entry, dist in rows:
        if entry.id in parent_ids_with_chunks:
            continue
        # Báo cáo R&D và Thẻ bài học đang chờ phê duyệt (NEEDS_REVIEW) chưa được đưa vào tra cứu chính thức
        if entry.source_type in ("RD_EXPERIMENT", "LESSON_CARD") and entry.sync_status == "NEEDS_REVIEW":
            continue

        # 1. Điểm Vector (chỉ tính khi khớp đúng không gian model nhúng!)
        if entry.embedding_model == q_model and dist is not None:
            vec_sim = max(0.0, 1.0 - float(dist))
        else:
            vec_sim = 0.0

        # 2. Điểm Từ khóa / Full-Text (mã hàng, mác thép, từ khóa chuyên ngành)
        entry_prod = entry.product
        prod_meta = (
            f"{entry_prod.code} {entry_prod.name} {entry_prod.steel_grade} {entry_prod.casting_process}"
            if entry_prod
            else ""
        )
        haystack_raw = f"{entry.title} {entry.doc_code or ''} {prod_meta} {entry.raw_text}".lower()
        haystack_norm = strip_vietnamese_accents(haystack_raw)

        kw_score = 0.0
        if q_raw_lower and q_raw_lower in haystack_raw:
            kw_score += 0.25
        if q_tokens:
            matched_toks = sum(1 for tok in q_tokens if tok in haystack_norm)
            kw_score += 0.35 * (matched_toks / len(q_tokens))

        sim = 0.65 * vec_sim + kw_score

        # 3. Ưu tiên khớp Sản phẩm / Mác thép / Công nghệ đúc từ bảng Product
        kaizen_pids = (
            entry.structured_json.get("kaizen_product_ids")
            if isinstance(entry.structured_json, dict)
            else None
        ) or []
        if product_id and (entry.product_id == product_id or product_id in kaizen_pids):
            sim += 0.32
        elif target_prod and entry_prod:
            if (
                target_prod.steel_grade
                and entry_prod.steel_grade.lower() == target_prod.steel_grade.lower()
            ):
                sim += 0.14
            if target_prod.casting_process == entry_prod.casting_process:
                sim += 0.06
            if product_group_code and entry.product_group_code == product_group_code:
                sim += 0.10
        elif product_group_code and entry.product_group_code == product_group_code:
            sim += 0.12

        # 4. Thứ tự ưu tiên nguồn khi mâu thuẫn
        auth_rank, auth_boost, _ = resolve_authority_info(
            entry.source_type, entry.structured_json
        )
        if sim > 0.05:
            sim += auth_boost

        scored.append((round(sim, 4), auth_rank, entry))

    scored.sort(key=lambda x: (-x[0], x[1]))
    results: list[dict[str, Any]] = []
    for sc, _, e in scored[:top_k]:
        auth_rank, _, auth_label = resolve_authority_info(e.source_type, e.structured_json)
        results.append(
            {
                "id": e.id,
                "score": sc,
                "authority_rank": auth_rank,
                "authority_rank_label": auth_label,
                "source_type": e.source_type,
                "process_scope": e.process_scope,
                "is_restricted": e.is_restricted,
                "page_label": e.page_label,
                "title": e.title,
                "doc_code": e.doc_code,
                "product_id": e.product_id,
                "product_code": e.product.code if e.product else None,
                "steel_grade": e.product.steel_grade if e.product else None,
                "drive_file_ref": e.drive_file_ref,
                "sync_status": e.sync_status,
                "embedding_model": e.embedding_model,
                "raw_text": e.raw_text,
                "structured_json": e.structured_json,
            }
        )
    return results


def reindex_all_knowledge_embeddings(
    db: Session, *, actor_email: str
) -> dict[str, Any]:
    """
    Chuyển đổi đồng bộ toàn bộ vector Kho Tri Thức sang model đang kích hoạt,
    đảm bảo không bao giờ trộn lẫn vector cũ và vector mới.
    """
    cfg = get_or_create_ai_config(db)
    target_tag = resolve_active_embedding_model_tag(cfg)
    entries = list(
        db.scalars(
            select(KnowledgeEntry)
            .options(selectinload(KnowledgeEntry.product))
            .where(KnowledgeEntry.sync_status != "OBSOLETE")
        ).all()
    )
    updated = 0
    for e in entries:
        prod_ctx = (
            f"Sản phẩm {e.product.name} ({e.product.code}) Mác thép {e.product.steel_grade}: "
            if e.product
            else ""
        )
        vec, model_tag = compute_text_embedding_with_model(
            db, f"{e.title}\n{prod_ctx}{e.raw_text[:8000]}", actor_email=actor_email
        )
        e.embedding = vec
        e.embedding_model = model_tag
        updated += 1
    db.flush()
    return {
        "reindexed_count": updated,
        "active_embedding_model": target_tag,
        "monthly_cost_usd": cfg.monthly_cost_usd,
    }


def find_similar_products_with_knowledge(
    db: Session, *, product_id: int, limit: int = 5
) -> list[dict[str, Any]]:
    """
    Tìm các mã sản phẩm tương đồng nhất trong hàng nghìn mã (dựa trên Mác thép, Công nghệ đúc,
    Nhóm SP, Chiều dày thành, Có lõi cát, Khối lượng) để học chéo cho mã mới / mã quay lại.
    """
    target = db.get(Product, product_id)
    if target is None:
        return []

    others = list(
        db.scalars(
            select(Product).where(
                Product.id != target.id,
                Product.approval_status == "APPROVED",
            )
        ).all()
    )
    kb_by_prod: dict[int, list[KnowledgeEntry]] = {}
    for ke in db.scalars(
        select(KnowledgeEntry).where(
            KnowledgeEntry.product_id.is_not(None),
            KnowledgeEntry.sync_status == "READY",
        )
    ).all():
        if ke.product_id:
            kb_by_prod.setdefault(ke.product_id, []).append(ke)

    scored_peers: list[tuple[float, Product, list[str]]] = []
    for cand in others:
        score = 0.0
        reasons: list[str] = []
        if cand.casting_process == target.casting_process:
            score += 0.25
            reasons.append(f"Cùng công nghệ {cand.casting_process}")
        if (
            target.steel_grade
            and cand.steel_grade
            and cand.steel_grade.strip().lower() == target.steel_grade.strip().lower()
        ):
            score += 0.30
            reasons.append(f"Cùng mác thép {cand.steel_grade}")
        if target.product_group_id and cand.product_group_id == target.product_group_id:
            score += 0.15
            reasons.append("Cùng nhóm kết cấu SP")
        if cand.has_sand_core == target.has_sand_core and target.has_sand_core:
            score += 0.10
            reasons.append("Cùng kết cấu đặt lõi cát")
        if (
            target.wall_thickness_min_mm is not None
            and cand.wall_thickness_min_mm is not None
        ):
            diff_min = abs(target.wall_thickness_min_mm - cand.wall_thickness_min_mm)
            if diff_min <= 4.0:
                score += 0.12
                reasons.append(
                    f"Chiều dày thành gần nhau ({cand.wall_thickness_min_mm}–{cand.wall_thickness_max_mm or '?'} mm)"
                )
        if (
            target.weight_per_piece_kg
            and cand.weight_per_piece_kg
            and target.weight_per_piece_kg > 0
        ):
            rel = abs(target.weight_per_piece_kg - cand.weight_per_piece_kg) / max(
                target.weight_per_piece_kg, cand.weight_per_piece_kg
            )
            if rel <= 0.35:
                score += 0.08
                reasons.append(f"Khối lượng tương đương ({cand.weight_per_piece_kg} kg)")

        if score >= 0.25:
            scored_peers.append((round(score, 3), cand, reasons))

    scored_peers.sort(key=lambda x: x[0], reverse=True)
    out: list[dict[str, Any]] = []
    for sc, cand, reasons in scored_peers[:limit]:
        lessons = kb_by_prod.get(cand.id, [])
        out.append(
            {
                "product_id": cand.id,
                "product_code": cand.code,
                "product_name": cand.name,
                "steel_grade": cand.steel_grade,
                "casting_process": cand.casting_process,
                "wall_thickness_min_mm": cand.wall_thickness_min_mm,
                "wall_thickness_max_mm": cand.wall_thickness_max_mm,
                "has_sand_core": cand.has_sand_core,
                "similarity_score": sc,
                "match_reasons": reasons,
                "shared_knowledge": [
                    {
                        "id": k.id,
                        "source_type": k.source_type,
                        "title": k.title,
                        "excerpt": (k.raw_text or "")[:220],
                    }
                    for k in lessons[:4]
                ],
            }
        )
    return out


def run_kb_golden_evaluation(db: Session, *, top_k: int = 5) -> dict[str, Any]:
    """
    Chạy tự động Bộ câu hỏi kiểm chuẩn (Golden Test Set) của phòng NCCN,
    đo tỷ lệ Hit@5 (tìm trúng nguồn / từ khóa chuẩn trong Top 5).
    """
    cases = list(
        db.scalars(
            select(KbEvalCase).where(KbEvalCase.is_active.is_(True)).order_by(KbEvalCase.id)
        ).all()
    )
    if not cases:
        return {"total_cases": 0, "passed_cases": 0, "hit_at_5_pct": 0.0, "details": []}

    passed = 0
    details: list[dict[str, Any]] = []
    t0 = time.perf_counter()

    for c in cases:
        hits = search_knowledge_hybrid(
            db,
            query_text=c.question,
            product_id=c.product_id,
            can_view_restricted=True,
            top_k=top_k,
        )
        expected_kws = [
            strip_vietnamese_accents(k.lower()).strip()
            for k in (c.expected_keywords_json or [])
            if k.strip()
        ]
        case_hit = False
        matched_title: str | None = None
        for h in hits:
            type_ok = (
                not c.expected_source_type
                or h["source_type"] == c.expected_source_type
            )
            blob = strip_vietnamese_accents(
                f"{h['title']} {h.get('doc_code') or ''} {h['raw_text']}".lower()
            )
            kw_ok = all(kw in blob for kw in expected_kws) if expected_kws else True
            if type_ok and kw_ok:
                case_hit = True
                matched_title = h["title"]
                break

        if case_hit:
            passed += 1
        details.append(
            {
                "case_id": c.id,
                "question": c.question,
                "expected_source_type": c.expected_source_type,
                "expected_keywords": c.expected_keywords_json or [],
                "passed": case_hit,
                "matched_title": matched_title,
                "top_hit_titles": [h["title"] for h in hits[:3]],
            }
        )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    return {
        "total_cases": len(cases),
        "passed_cases": passed,
        "hit_at_5_pct": round((passed / len(cases)) * 100.0, 1),
        "elapsed_ms": elapsed_ms,
        "details": details,
    }
