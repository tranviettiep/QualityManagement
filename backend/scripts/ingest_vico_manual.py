"""
CLI & thư viện nạp gói Tri thức Kỹ thuật VICO 5 bậc vào Kho Tri Thức (vico_qms):
  - Bậc 2 (`SOP`): Trích các quy định chuẩn tại phân xưởng.
  - Bậc 3 (`LESSON_CARD`, origin='VERIFIED_CASE_STUDY'): Case Study & ca SEM/EDS thực chứng.
  - Bậc 5 (`REFERENCE_BOOK`): Toàn văn giáo trình Markdown tự chia đoạn giữ nguyên bảng.
  - Ontology (`FoundryOntologyRule`): Từ điển từ lóng xưởng & biến công nghệ liên kết.
  - Kiểm chuẩn (`KbEvalCase`): Bộ câu hỏi kiểm chuẩn đo Hit@5 tự động.

Cách dùng:
  # 1. Kiểm thử cấu trúc & chia chunk không ghi vào DB:
  F:\\Projects\\QualityManagement\\.venv\\Scripts\\python.exe F:\\Projects\\QualityManagement\\backend\\scripts\\ingest_vico_manual.py --dry-run

  # 2. Nạp chính thức vào CSDL cấu hình trong .env (vico_qms) và chạy kiểm định Hit@5:
  F:\\Projects\\QualityManagement\\.venv\\Scripts\\python.exe F:\\Projects\\QualityManagement\\backend\\scripts\\ingest_vico_manual.py --run-eval
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import Any

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import delete, select  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.models import FoundryOntologyRule, KbEvalCase, KnowledgeEntry  # noqa: E402
from app.services.embedding_service import compute_text_embedding_with_model  # noqa: E402
from app.services.kb_service import (  # noqa: E402
    chunk_reference_book_text,
    create_lesson_card_entry,
    ingest_uploaded_kb_document,
    run_kb_golden_evaluation,
)

DEFAULT_PACK_PATH = Path(__file__).resolve().parent / "kb_packs" / "ro_tap_chat_lfc.json"


def extract_markdown_section(
    md_text: str,
    start_heading: str,
    end_heading: str | None = None,
) -> str:
    """Trích nguyên văn 1 chương/mục trong tài liệu Markdown dựa theo tiền tố heading."""
    lines = md_text.splitlines()
    start_idx: int | None = None
    end_idx: int = len(lines)

    for idx, line in enumerate(lines):
        stripped = line.strip()
        if start_idx is None:
            if stripped.startswith(start_heading):
                start_idx = idx
        elif end_heading and stripped.startswith(end_heading):
            end_idx = idx
            break

    if start_idx is None:
        raise ValueError(f"Không tìm thấy mục bắt đầu '{start_heading}' trong file Markdown.")

    section_lines = lines[start_idx:end_idx]
    while section_lines and section_lines[-1].strip() in ("", "---"):
        section_lines.pop()
    return "\n".join(section_lines).strip()


def validate_pack_payload(pack: dict[str, Any], md_text: str) -> None:
    """Kiểm tra trước giới hạn độ dài cột ORM và sự tồn tại của các phần cần trích."""
    ref = pack.get("reference_book") or {}
    if ref:
        if len(ref.get("title", "")) > 180:
            raise ValueError("reference_book.title quá dài (tối đa 180 ký tự để ghép nhãn chunk <= 255).")
        if len(ref.get("doc_code", "")) > 120:
            raise ValueError("reference_book.doc_code vượt quá 120 ký tự.")
        if len(ref.get("process_scope", "ALL")) > 40:
            raise ValueError("reference_book.process_scope vượt quá 40 ký tự.")

    for sop in pack.get("sop_sections", []):
        if len(sop.get("title", "")) > 255:
            raise ValueError(f"SOP title quá 255 ký tự: {sop.get('title')}")
        if len(sop.get("doc_code", "")) > 120:
            raise ValueError(f"SOP doc_code quá 120 ký tự: {sop.get('doc_code')}")
        if len(sop.get("process_scope", "ALL")) > 40:
            raise ValueError(f"SOP process_scope quá 40 ký tự: {sop.get('process_scope')}")
        section_txt = extract_markdown_section(
            md_text,
            sop["start_heading"],
            sop.get("end_heading"),
        )
        if len(section_txt) < 50:
            raise ValueError(f"Nội dung trích cho SOP '{sop['doc_code']}' quá ngắn.")

    for rule in pack.get("ontology_rules", []):
        if len(rule["concept_code"]) > 50:
            raise ValueError(f"concept_code quá 50 ký tự: {rule['concept_code']}")
        if len(rule["canonical_name"]) > 200:
            raise ValueError(f"canonical_name quá 200 ký tự: {rule['canonical_name']}")
        if len(rule["metallurgical_class"]) > 150:
            raise ValueError(f"metallurgical_class quá 150 ký tự: {rule['metallurgical_class']}")
        if len(rule.get("process_scope", "ALL")) > 40:
            raise ValueError(f"ontology process_scope quá 40 ký tự: {rule.get('process_scope')}")

    for lc in pack.get("lesson_cards", []):
        if len(lc["title"]) > 255:
            raise ValueError(f"lesson_card title quá 255 ký tự: {lc['title']}")
        if len(lc["doc_code"]) > 120:
            raise ValueError(f"lesson_card doc_code quá 120 ký tự: {lc['doc_code']}")
        if len(lc.get("process_scope", "ALL")) > 40:
            raise ValueError(f"lesson_card process_scope quá 40 ký tự: {lc.get('process_scope')}")

    for ec in pack.get("eval_cases", []):
        if ec.get("expected_source_type") and len(ec["expected_source_type"]) > 40:
            raise ValueError(f"expected_source_type quá 40 ký tự: {ec['expected_source_type']}")
        if ec.get("notes") and len(ec["notes"]) > 255:
            raise ValueError(f"eval_case notes quá 255 ký tự: {ec['notes']}")


def load_pack_and_markdown(pack_path: Path, markdown_override: Path | None = None) -> tuple[dict[str, Any], Path, str]:
    pack = json.loads(pack_path.read_text(encoding="utf-8"))
    md_path = markdown_override if markdown_override is not None else Path(pack["markdown_path"])
    if not md_path.is_file():
        raise FileNotFoundError(f"Không tìm thấy tài liệu Markdown nguồn: {md_path}")
    md_text = md_path.read_text(encoding="utf-8")
    validate_pack_payload(pack, md_text)
    return pack, md_path, md_text


def dry_run_pack(pack_path: Path, markdown_override: Path | None = None) -> dict[str, Any]:
    pack, md_path, md_text = load_pack_and_markdown(pack_path, markdown_override)

    sop_previews = []
    for sop in pack.get("sop_sections", []):
        sec = extract_markdown_section(md_text, sop["start_heading"], sop.get("end_heading"))
        sop_previews.append(
            {
                "doc_code": sop["doc_code"],
                "title": sop["title"],
                "chars": len(sec),
                "words": len(sec.split()),
            }
        )

    ref = pack.get("reference_book") or {}
    ref_chunks = (
        chunk_reference_book_text(
            title=ref["title"],
            raw_text=md_text,
            target_words=int(ref.get("target_words", 550)),
        )
        if ref
        else []
    )

    return {
        "pack_id": pack.get("pack_id"),
        "markdown_file": str(md_path),
        "markdown_words": len(md_text.split()),
        "sop_sections": sop_previews,
        "ontology_count": len(pack.get("ontology_rules", [])),
        "lesson_cards_count": len(pack.get("lesson_cards", [])),
        "reference_book_chunks": len(ref_chunks),
        "reference_chunk_labels": [c["page_label"] for c in ref_chunks],
        "eval_cases_count": len(pack.get("eval_cases", [])),
    }


def _upsert_ontology_rules(
    db: Session, rules_cfg: list[dict[str, Any]], actor_email: str
) -> int:
    upserted = 0
    for item in rules_cfg:
        code = item["concept_code"].strip().upper()
        existing = db.scalar(
            select(FoundryOntologyRule).where(FoundryOntologyRule.concept_code == code)
        )
        if existing is None:
            db.add(
                FoundryOntologyRule(
                    concept_code=code,
                    canonical_name=item["canonical_name"].strip(),
                    metallurgical_class=item["metallurgical_class"].strip(),
                    process_scope=item.get("process_scope", "ALL").strip(),
                    shop_synonyms_json=[s.strip() for s in item.get("shop_synonyms", []) if s.strip()],
                    linked_process_params_json=[
                        p.strip() for p in item.get("linked_process_params", []) if p.strip()
                    ],
                    recommended_checks_markdown=item.get("recommended_checks_markdown", "").strip(),
                    is_active=True,
                    created_by=actor_email,
                )
            )
        else:
            existing.canonical_name = item["canonical_name"].strip()
            existing.metallurgical_class = item["metallurgical_class"].strip()
            existing.process_scope = item.get("process_scope", "ALL").strip()
            existing.shop_synonyms_json = [s.strip() for s in item.get("shop_synonyms", []) if s.strip()]
            existing.linked_process_params_json = [
                p.strip() for p in item.get("linked_process_params", []) if p.strip()
            ]
            existing.recommended_checks_markdown = item.get("recommended_checks_markdown", "").strip()
            existing.is_active = True
        upserted += 1
    db.flush()
    return upserted


def _upsert_sop_sections(
    db: Session,
    sops_cfg: list[dict[str, Any]],
    md_text: str,
    md_filename: str,
    actor_email: str,
) -> int:
    upserted = 0
    for sop in sops_cfg:
        raw_section = extract_markdown_section(
            md_text, sop["start_heading"], sop.get("end_heading")
        )
        title = sop["title"].strip()
        doc_code = sop["doc_code"].strip()
        process_scope = sop.get("process_scope", "ALL").strip()

        emb, emb_model = compute_text_embedding_with_model(
            db, f"{title}\n{raw_section[:8000]}", actor_email=actor_email
        )
        existing = db.scalar(
            select(KnowledgeEntry).where(
                KnowledgeEntry.doc_code == doc_code,
                KnowledgeEntry.source_type == "SOP",
                KnowledgeEntry.parent_entry_id.is_(None),
            )
        )
        structured = {
            "origin": "VICO_STANDARD_MANUAL",
            "original_filename": md_filename,
            "section": sop["start_heading"],
        }
        if existing is None:
            db.add(
                KnowledgeEntry(
                    source_type="SOP",
                    product_id=None,
                    product_group_code=None,
                    process_scope=process_scope,
                    is_restricted=False,
                    title=title,
                    doc_code=doc_code,
                    raw_text=raw_section,
                    structured_json=structured,
                    sync_status="READY",
                    embedding_model=emb_model,
                    embedding=emb,
                    created_by=actor_email,
                )
            )
        else:
            existing.process_scope = process_scope
            existing.is_restricted = False
            existing.title = title
            existing.raw_text = raw_section
            existing.structured_json = structured
            existing.sync_status = "READY"
            existing.embedding_model = emb_model
            existing.embedding = emb
        upserted += 1
    db.flush()
    return upserted


def _upsert_lesson_cards(
    db: Session, cards_cfg: list[dict[str, Any]], actor_email: str
) -> int:
    upserted = 0
    for lc in cards_cfg:
        doc_code = lc["doc_code"].strip()
        existing = db.scalar(
            select(KnowledgeEntry).where(
                KnowledgeEntry.doc_code == doc_code,
                KnowledgeEntry.source_type == "LESSON_CARD",
                KnowledgeEntry.parent_entry_id.is_(None),
            )
        )
        create_lesson_card_entry(
            db,
            product=None,
            title=lc["title"].strip(),
            symptom=lc["symptom"].strip(),
            root_cause=lc["root_cause"].strip(),
            successful_fix=lc["successful_fix"].strip(),
            failed_fixes=lc.get("failed_fixes"),
            source_type="LESSON_CARD",
            process_scope=lc.get("process_scope", "ALL").strip(),
            origin="VERIFIED_CASE_STUDY",
            doc_code=doc_code,
            sync_status="READY",
            existing_entry_id=existing.id if existing is not None else None,
            actor_email=actor_email,
        )
        upserted += 1
    db.flush()
    return upserted


def _replace_reference_book(
    db: Session,
    ref_cfg: dict[str, Any],
    md_path: Path,
    actor_email: str,
) -> dict[str, Any]:
    doc_code = ref_cfg["doc_code"].strip()
    old_parents = list(
        db.scalars(
            select(KnowledgeEntry).where(
                KnowledgeEntry.doc_code == doc_code,
                KnowledgeEntry.source_type == "REFERENCE_BOOK",
                KnowledgeEntry.parent_entry_id.is_(None),
            )
        ).all()
    )
    for old_parent in old_parents:
        db.execute(
            delete(KnowledgeEntry).where(KnowledgeEntry.parent_entry_id == old_parent.id)
        )
        db.delete(old_parent)
    if old_parents:
        db.flush()

    res = ingest_uploaded_kb_document(
        db,
        filename=md_path.name,
        raw_bytes=md_path.read_bytes(),
        title=ref_cfg["title"].strip(),
        source_type="REFERENCE_BOOK",
        process_scope=ref_cfg.get("process_scope", "ALL").strip(),
        product_id=None,
        doc_code=doc_code,
        is_restricted=bool(ref_cfg.get("is_restricted", False)),
        actor_email=actor_email,
    )
    return {
        "parent_entry_id": res["entry"].id,
        "chunks_created": res["chunks_created"],
        "sync_status": res["sync_status"],
    }


def _upsert_eval_cases(
    db: Session, cases_cfg: list[dict[str, Any]], actor_email: str
) -> int:
    upserted = 0
    for item in cases_cfg:
        q_text = item["question"].strip()
        existing = db.scalar(select(KbEvalCase).where(KbEvalCase.question == q_text))
        kws = [k.strip() for k in item.get("expected_keywords", []) if k.strip()]
        notes = item.get("notes")
        exp_src = item.get("expected_source_type")
        if existing is None:
            db.add(
                KbEvalCase(
                    question=q_text,
                    expected_source_type=exp_src,
                    expected_keywords_json=kws,
                    product_id=None,
                    notes=notes,
                    is_active=True,
                    created_by=actor_email,
                )
            )
        else:
            existing.expected_source_type = exp_src
            existing.expected_keywords_json = kws
            existing.notes = notes
            existing.is_active = True
        upserted += 1
    db.flush()
    return upserted


def ingest_pack_into_session(
    db: Session,
    pack_path: Path = DEFAULT_PACK_PATH,
    *,
    actor_email: str = "admin@vico.vn",
    markdown_override: Path | None = None,
) -> dict[str, Any]:
    """
    Nạp gói tri thức 5 bậc vào một SQLAlchemy Session (Idempotent 100%).
    Hàm không tự commit để caller/pytest kiểm soát transaction; CLI caller sẽ gọi db.commit().
    """
    pack, md_path, md_text = load_pack_and_markdown(pack_path, markdown_override)

    ont_count = _upsert_ontology_rules(db, pack.get("ontology_rules", []), actor_email)
    sop_count = _upsert_sop_sections(
        db, pack.get("sop_sections", []), md_text, md_path.name, actor_email
    )
    lc_count = _upsert_lesson_cards(db, pack.get("lesson_cards", []), actor_email)

    ref_cfg = pack.get("reference_book")
    ref_info = (
        _replace_reference_book(db, ref_cfg, md_path, actor_email)
        if ref_cfg
        else {"parent_entry_id": None, "chunks_created": 0, "sync_status": "SKIPPED"}
    )
    eval_count = _upsert_eval_cases(db, pack.get("eval_cases", []), actor_email)

    return {
        "pack_id": pack.get("pack_id"),
        "ontology_rules_upserted": ont_count,
        "sop_entries_upserted": sop_count,
        "lesson_cards_upserted": lc_count,
        "reference_book": ref_info,
        "eval_cases_upserted": eval_count,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Nạp gói tri thức kỹ thuật VICO (.md + .json pack) vào PostgreSQL vico_qms."
    )
    parser.add_argument(
        "--pack",
        type=Path,
        default=DEFAULT_PACK_PATH,
        help=f"Đường dẫn file JSON pack (mặc định: {DEFAULT_PACK_PATH})",
    )
    parser.add_argument(
        "--markdown",
        type=Path,
        default=None,
        help="Ghi đè đường dẫn file Markdown nguồn (nếu khác markdown_path trong JSON).",
    )
    parser.add_argument(
        "--actor",
        default="admin@vico.vn",
        help="Email tài khoản ghi nhận created_by (mặc định: admin@vico.vn).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Chỉ kiểm tra cấu trúc và chia chunk thử, không kết nối hay ghi vào PostgreSQL.",
    )
    parser.add_argument(
        "--run-eval",
        action="store_true",
        help="Chạy kiểm chuẩn Hit@5 ngay sau khi nạp xong.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.dry_run:
        summary = dry_run_pack(args.pack, markdown_override=args.markdown)
        print("=== DRY-RUN PACK SUMMARY ===")
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0

    with SessionLocal() as db:
        summary = ingest_pack_into_session(
            db,
            args.pack,
            actor_email=args.actor,
            markdown_override=args.markdown,
        )
        db.commit()
        print("=== INGEST SUMMARY (COMMITTED) ===")
        print(json.dumps(summary, ensure_ascii=False, indent=2))

        if args.run_eval:
            eval_res = run_kb_golden_evaluation(db, top_k=5)
            print("=== GOLDEN EVALUATION (Hit@5) ===")
            print(json.dumps(eval_res, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
