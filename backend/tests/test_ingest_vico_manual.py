from __future__ import annotations

import json
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from app.models import FoundryOntologyRule, KbEvalCase, KnowledgeEntry
from app.services.kb_service import run_kb_golden_evaluation
from scripts.ingest_vico_manual import (
    DEFAULT_PACK_PATH,
    dry_run_pack,
    ingest_pack_into_session,
)


def _snapshot_counts(db) -> dict[str, int]:
    return {
        "ontology": int(db.scalar(select(func.count(FoundryOntologyRule.id))) or 0),
        "sop": int(
            db.scalar(
                select(func.count(KnowledgeEntry.id)).where(
                    KnowledgeEntry.source_type == "SOP"
                )
            )
            or 0
        ),
        "lesson": int(
            db.scalar(
                select(func.count(KnowledgeEntry.id)).where(
                    KnowledgeEntry.source_type == "LESSON_CARD"
                )
            )
            or 0
        ),
        "ref_parent": int(
            db.scalar(
                select(func.count(KnowledgeEntry.id)).where(
                    KnowledgeEntry.source_type == "REFERENCE_BOOK",
                    KnowledgeEntry.parent_entry_id.is_(None),
                )
            )
            or 0
        ),
        "ref_chunks": int(
            db.scalar(
                select(func.count(KnowledgeEntry.id)).where(
                    KnowledgeEntry.source_type == "REFERENCE_BOOK",
                    KnowledgeEntry.parent_entry_id.is_not(None),
                )
            )
            or 0
        ),
        "eval_cases": int(db.scalar(select(func.count(KbEvalCase.id))) or 0),
    }


def test_dry_run_pack_consistency():
    summary = dry_run_pack(DEFAULT_PACK_PATH)
    assert summary["ontology_count"] == 7
    assert summary["lesson_cards_count"] == 7
    assert summary["eval_cases_count"] == 8
    assert summary["reference_book_chunks"] >= 10
    assert len(summary["sop_sections"]) == 1
    assert summary["sop_sections"][0]["words"] > 1000


def test_ingest_vico_manual_idempotent_and_golden_eval_100pct(
    client_and_sandbox, test_engine
):
    _client, _sandbox_dir = client_and_sandbox
    TestingSessionLocal = sessionmaker(bind=test_engine, autoflush=False, autocommit=False)
    pack_cfg = json.loads(Path(DEFAULT_PACK_PATH).read_text(encoding="utf-8"))
    pack_questions = {ec["question"].strip() for ec in pack_cfg["eval_cases"]}

    with TestingSessionLocal() as db:
        before = _snapshot_counts(db)

        res1 = ingest_pack_into_session(db, DEFAULT_PACK_PATH, actor_email="admin@vico.vn")
        db.commit()
        after1 = _snapshot_counts(db)

        assert res1["ontology_rules_upserted"] == 7
        assert res1["sop_entries_upserted"] == 1
        assert res1["lesson_cards_upserted"] == 7
        assert res1["eval_cases_upserted"] == 8
        assert res1["reference_book"]["chunks_created"] >= 10

        assert after1["ontology"] == before["ontology"] + 7
        assert after1["sop"] == before["sop"] + 1
        assert after1["lesson"] == before["lesson"] + 7
        assert after1["ref_parent"] == before["ref_parent"] + 1
        assert after1["ref_chunks"] == before["ref_chunks"] + res1["reference_book"]["chunks_created"]
        assert after1["eval_cases"] == before["eval_cases"] + 8

        # Nạp lần 2 phải idempotent tuyệt đối (không nhân đôi bản ghi)
        res2 = ingest_pack_into_session(db, DEFAULT_PACK_PATH, actor_email="admin@vico.vn")
        db.commit()
        after2 = _snapshot_counts(db)
        assert res2["reference_book"]["chunks_created"] == res1["reference_book"]["chunks_created"]
        assert after2 == after1

        # Kiểm định Hit@5 trên 8 câu hỏi chuyên đề Rỗ tạp chất
        eval_res = run_kb_golden_evaluation(db, top_k=5)
        pack_details = [d for d in eval_res["details"] if d["question"] in pack_questions]
        assert len(pack_details) == 8
        failed = [d for d in pack_details if not d["passed"]]
        assert not failed, f"Pack eval failed cases: {json.dumps(failed, ensure_ascii=False, indent=2)}"
