from __future__ import annotations

from collections import Counter, defaultdict
from datetime import UTC, date, datetime, timedelta
import hashlib
import json
import logging
import re
from typing import Any

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    AgentImprovementProposal,
    AgentLesson,
    AgentTaskEvaluation,
    KnowledgeEntry,
    Product,
)
from app.services.ai_gateway_service import (
    evaluate_budget_tier,
    get_or_create_ai_config,
    record_ai_usage,
    resolve_gemini_key,
    resolve_openai_key,
)
from app.services.code_generator import strip_vietnamese_accents
from app.services.drive_adapter import is_confidential_name
from app.services.kb_service import create_lesson_card_entry

logger = logging.getLogger("vico_qms.agent_learning")

ALLOWED_AGENT_NAMES: frozenset[str] = frozenset(
    {
        "vico-casting-professor",
        "cad-expert",
        "cam-expert",
        "foundry-engineer",
    }
)
ALLOWED_PROPOSAL_AGENTS: frozenset[str] = ALLOWED_AGENT_NAMES | {"ALL"}
ALLOWED_LESSON_STATUSES: frozenset[str] = frozenset(
    {"PENDING_REVIEW", "APPROVED", "MERGED", "REJECTED"}
)
ALLOWED_PROPOSAL_TYPES: frozenset[str] = frozenset(
    {"LESSON_DEDUP", "PROMPT_UPDATE", "RULE_UPDATE", "SCRIPT_FIX", "PROMOTE_TO_KB"}
)
ALLOWED_PRIORITIES: frozenset[str] = frozenset({"HIGH", "MEDIUM", "LOW"})

OUTCOME_DEFAULT_PCT: dict[str, int] = {
    "PASS_FIRST_TRY": 100,
    "MINOR_FIX": 75,
    "MAJOR_REWORK": 40,
    "FAILED": 0,
}
ALLOWED_AUTO_GATES: frozenset[str] = frozenset(
    {"PASS", "PASS_WITH_WARNINGS", "FAIL", "NA"}
)
ALLOWED_VERIFIED_OUTCOMES: frozenset[str] = frozenset(
    {"VERIFIED_OK", "VERIFIED_PARTIAL", "VERIFIED_WRONG"}
)

_COMMERCIAL_RE = re.compile(
    r"(^|[\\/\s_,;:.()\[\]-])("
    r"hop[\s_-]*dong|don[\s_-]*hang|bao[\s_-]*gia|dh[\s,_-]*hd|"
    r"contracts?|quotations?|quotes?|invoices?|purchase[\s_-]*orders?"
    r")([\\/\s_,;:.()\[\]-]|$)",
    re.IGNORECASE,
)

_TOKEN_RE = re.compile(r"[a-z0-9]{3,}")
_STOP_WORDS = frozenset(
    {
        "cho",
        "cua",
        "khi",
        "voi",
        "cac",
        "nhu",
        "la",
        "tren",
        "trong",
        "tu",
        "theo",
        "va",
        "hoac",
        "khong",
        "duoc",
        "can",
        "phai",
        "the",
        "and",
        "for",
        "with",
        "that",
        "from",
        "this",
        "khac",
        "neu",
        "thi",
        "sau",
        "truoc",
        "nhat",
    }
)


def _fold_text(text: str | None) -> str:
    if not text:
        return ""
    return strip_vietnamese_accents(text).replace("đ", "d").replace("Đ", "D").lower()


def assert_no_commercial_leak(*texts: str | None) -> None:
    """Chặn tuyệt đối nội dung chứa thông tin thương mại/hợp đồng (TV + EN)."""
    for raw in texts:
        if not raw:
            continue
        if is_confidential_name(raw) or _COMMERCIAL_RE.search(_fold_text(raw)):
            raise ValueError(
                "Từ chối lưu bài học: phát hiện từ khóa thương mại nhạy cảm "
                "(Hợp đồng / Đơn hàng / Báo giá / Contract / Quotation / Invoice)."
            )


def compute_lesson_hash(
    agent_name: str,
    title: str,
    rule_fix: str | None,
    raw_markdown: str,
) -> str:
    norm = re.sub(
        r"\s+",
        " ",
        f"{agent_name}|{title}|{rule_fix or ''}|{raw_markdown}".strip().lower(),
    )
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()


def get_pending_proposed_lesson_ids(db: Session) -> set[int]:
    """Trả về tập ID bài học đang được nhắc tới trong các đề xuất PENDING (chống bão đề xuất lặp)."""
    rows = db.scalars(
        select(AgentImprovementProposal.related_lesson_ids).where(
            AgentImprovementProposal.status == "PENDING"
        )
    ).all()
    out: set[int] = set()
    for rel in rows:
        if isinstance(rel, list):
            for x in rel:
                if isinstance(x, int):
                    out.add(x)
                elif isinstance(x, str) and x.isdigit():
                    out.add(int(x))
    return out


def upsert_agent_lesson(
    db: Session,
    *,
    agent_name: str,
    title: str,
    raw_markdown: str,
    actor_email: str,
    lesson_key: str | None = None,
    category: str = "general",
    symptom: str | None = None,
    root_cause: str | None = None,
    rule_fix: str | None = None,
    source_file: str | None = None,
    product_code: str | None = None,
    submitted_host: str | None = None,
) -> tuple[AgentLesson, bool, bool]:
    """Upsert bài học: trả về (row, created, updated).

    - Trùng đúng `content_hash` -> không thay đổi (False, False).
    - Cùng `agent_name` + `lesson_key` (ưu tiên khớp `source_file`) -> cập nhật tại chỗ (False, True).
    - Chưa có -> thêm mới PENDING_REVIEW (True, False).
    """
    clean_agent = (agent_name or "").strip()
    if clean_agent not in ALLOWED_AGENT_NAMES:
        raise ValueError(
            f"Tên agent không hợp lệ: '{clean_agent}'. "
            f"Chỉ chấp nhận: {', '.join(sorted(ALLOWED_AGENT_NAMES))}."
        )
    clean_title = (title or "").strip()[:255]
    clean_md = (raw_markdown or "").strip()
    if not clean_title or not clean_md:
        raise ValueError("Thiếu tiêu đề hoặc nội dung bài học.")

    assert_no_commercial_leak(
        clean_title, symptom, root_cause, rule_fix, clean_md, source_file
    )

    clean_key = (lesson_key or "").strip()[:64] or None
    clean_cat = (category or "general").strip()[:64] or "general"
    clean_sym = (symptom or "").strip() or None
    clean_rc = (root_cause or "").strip() or None
    clean_fix = (rule_fix or "").strip() or None
    clean_src = (source_file or "").strip()[:300] or None
    clean_prod = (product_code or "").strip()[:64] or None
    clean_host = (submitted_host or "").strip()[:120] or None

    content_hash = compute_lesson_hash(clean_agent, clean_title, clean_fix, clean_md)
    exact = db.scalar(
        select(AgentLesson).where(AgentLesson.content_hash == content_hash)
    )
    if exact is not None:
        return exact, False, False

    if clean_key is not None:
        key_match = None
        if clean_src is not None:
            key_match = db.scalar(
                select(AgentLesson)
                .where(
                    AgentLesson.agent_name == clean_agent,
                    AgentLesson.lesson_key == clean_key,
                    AgentLesson.source_file == clean_src,
                )
                .order_by(AgentLesson.updated_at.desc(), AgentLesson.id.desc())
                .limit(1)
            )
        if key_match is None:
            key_match = db.scalar(
                select(AgentLesson)
                .where(
                    AgentLesson.agent_name == clean_agent,
                    AgentLesson.lesson_key == clean_key,
                )
                .order_by(AgentLesson.updated_at.desc(), AgentLesson.id.desc())
                .limit(1)
            )
        if key_match is not None:
            key_match.category = clean_cat
            key_match.title = clean_title
            key_match.symptom = clean_sym
            key_match.root_cause = clean_rc
            key_match.rule_fix = clean_fix
            key_match.raw_markdown = clean_md
            key_match.source_file = clean_src or key_match.source_file
            key_match.product_code = clean_prod or key_match.product_code
            key_match.content_hash = content_hash
            key_match.submitted_by = actor_email
            key_match.submitted_host = clean_host or key_match.submitted_host
            db.flush()
            return key_match, False, True

    row = AgentLesson(
        agent_name=clean_agent,
        lesson_key=clean_key,
        category=clean_cat,
        title=clean_title,
        symptom=clean_sym,
        root_cause=clean_rc,
        rule_fix=clean_fix,
        raw_markdown=clean_md,
        source_file=clean_src,
        product_code=clean_prod,
        content_hash=content_hash,
        status="PENDING_REVIEW",
        submitted_by=actor_email,
        submitted_host=clean_host,
    )
    db.add(row)
    db.flush()
    return row, True, False


def promote_agent_lesson_to_kb(
    db: Session,
    lesson: AgentLesson,
    *,
    actor_email: str,
) -> KnowledgeEntry:
    """Đẩy 1 bài học đã duyệt (ưu tiên bài học đúc/luyện kim) sang Kho Tri Thức LESSON_CARD."""
    if lesson.promoted_kb_entry_id is not None:
        existing_kb = db.get(KnowledgeEntry, lesson.promoted_kb_entry_id)
        if existing_kb is not None:
            return existing_kb

    product = None
    if lesson.product_code:
        product = db.scalar(
            select(Product).where(Product.code == lesson.product_code.strip())
        )

    process_scope = "ALL"
    cat_low = (lesson.category or "").lower()
    if "lfc" in cat_low:
        process_scope = "MOLDING_LFC"
    elif "alfaset" in cat_low:
        process_scope = "MOLDING_ALFASET"
    elif "metal" in cat_low:
        process_scope = "MELTING"

    entry = create_lesson_card_entry(
        db,
        product=product,
        title=f"[{lesson.lesson_key or lesson.agent_name}] {lesson.title}"[:255],
        symptom=lesson.symptom or lesson.title,
        root_cause=lesson.root_cause or "Đúc kết từ thực chiến / phân tích RCA.",
        successful_fix=lesson.rule_fix or lesson.raw_markdown[:1500],
        failed_fixes=None,
        source_type="LESSON_CARD",
        process_scope=process_scope,
        origin="AGENT_LESSON_APPROVED",
        extra_structured={
            "agent_name": lesson.agent_name,
            "agent_lesson_id": lesson.id,
            "lesson_key": lesson.lesson_key,
            "category": lesson.category,
        },
        doc_code=lesson.lesson_key,
        sync_status="READY",
        actor_email=actor_email,
    )
    lesson.promoted_kb_entry_id = entry.id
    if lesson.status == "PENDING_REVIEW":
        lesson.status = "APPROVED"
        lesson.reviewed_by = actor_email
        lesson.reviewed_at = datetime.now(UTC)
    db.flush()
    return entry


def create_proposal(
    db: Session,
    *,
    agent_name: str,
    proposal_type: str,
    title: str,
    summary: str,
    actor_email: str,
    run_date: date | None = None,
    reviewer_source: str = "ANTIGRAVITY_AGENT",
    priority: str = "MEDIUM",
    target_file: str | None = None,
    proposed_diff: str | None = None,
    rationale: str | None = None,
    related_lesson_ids: list[int] | None = None,
) -> AgentImprovementProposal:
    clean_agent = (agent_name or "").strip()
    if clean_agent not in ALLOWED_PROPOSAL_AGENTS:
        raise ValueError(f"Agent đề xuất không hợp lệ: '{clean_agent}'.")
    clean_type = (proposal_type or "").strip().upper()
    if clean_type not in ALLOWED_PROPOSAL_TYPES:
        raise ValueError(f"Loại đề xuất không hợp lệ: '{clean_type}'.")
    clean_priority = (priority or "MEDIUM").strip().upper()
    if clean_priority not in ALLOWED_PRIORITIES:
        clean_priority = "MEDIUM"
    clean_source = (reviewer_source or "ANTIGRAVITY_AGENT").strip().upper()
    if clean_source not in ("ANTIGRAVITY_AGENT", "QMS_AI_QUICK"):
        clean_source = "ANTIGRAVITY_AGENT"

    assert_no_commercial_leak(title, summary, rationale, proposed_diff, target_file)

    row = AgentImprovementProposal(
        run_date=run_date or date.today(),
        reviewer_source=clean_source,
        agent_name=clean_agent,
        proposal_type=clean_type,
        priority=clean_priority,
        title=title.strip()[:255],
        summary=summary.strip(),
        target_file=(target_file or "").strip()[:300] or None,
        proposed_diff=proposed_diff,
        rationale=rationale,
        related_lesson_ids=related_lesson_ids or [],
        status="PENDING",
        created_by=actor_email,
    )
    db.add(row)
    db.flush()
    return row


def build_agent_learning_summary(db: Session) -> dict[str, Any]:
    total_lessons = db.scalar(select(func.count(AgentLesson.id))) or 0
    pending_lessons = (
        db.scalar(
            select(func.count(AgentLesson.id)).where(
                AgentLesson.status == "PENDING_REVIEW"
            )
        )
        or 0
    )
    approved_lessons = (
        db.scalar(
            select(func.count(AgentLesson.id)).where(AgentLesson.status == "APPROVED")
        )
        or 0
    )
    promoted_lessons = (
        db.scalar(
            select(func.count(AgentLesson.id)).where(
                AgentLesson.promoted_kb_entry_id.is_not(None)
            )
        )
        or 0
    )
    total_proposals = db.scalar(select(func.count(AgentImprovementProposal.id))) or 0
    pending_proposals = (
        db.scalar(
            select(func.count(AgentImprovementProposal.id)).where(
                AgentImprovementProposal.status == "PENDING"
            )
        )
        or 0
    )
    approved_unapplied = (
        db.scalar(
            select(func.count(AgentImprovementProposal.id)).where(
                AgentImprovementProposal.status == "APPROVED"
            )
        )
        or 0
    )
    applied_proposals = (
        db.scalar(
            select(func.count(AgentImprovementProposal.id)).where(
                AgentImprovementProposal.status == "APPLIED"
            )
        )
        or 0
    )
    last_run_date = db.scalar(select(func.max(AgentImprovementProposal.run_date)))
    rows = db.execute(
        select(AgentLesson.agent_name, func.count(AgentLesson.id)).group_by(
            AgentLesson.agent_name
        )
    ).all()
    by_agent = {str(r[0]): int(r[1]) for r in rows}
    return {
        "total_lessons": int(total_lessons),
        "pending_lessons": int(pending_lessons),
        "approved_lessons": int(approved_lessons),
        "promoted_lessons": int(promoted_lessons),
        "total_proposals": int(total_proposals),
        "pending_proposals": int(pending_proposals),
        "approved_unapplied_proposals": int(approved_unapplied),
        "applied_proposals": int(applied_proposals),
        "last_run_date": last_run_date,
        "by_agent": by_agent,
    }


def _lesson_tokens(lesson: AgentLesson) -> set[str]:
    folded = _fold_text(f"{lesson.title} {lesson.symptom or ''} {lesson.rule_fix or ''}")
    return {t for t in _TOKEN_RE.findall(folded) if t not in _STOP_WORDS}


def _heuristic_analyze_lessons(lessons: list[AgentLesson]) -> list[dict[str, Any]]:
    """Phân tích cục bộ không cần API ngoài: phát hiện trùng lặp, phình sổ tay & gợi ý đẩy KB."""
    proposals: list[dict[str, Any]] = []
    by_agent: dict[str, list[AgentLesson]] = defaultdict(list)
    by_cat: dict[tuple[str, str], list[AgentLesson]] = defaultdict(list)
    for l in lessons:
        by_agent[l.agent_name].append(l)
        by_cat[(l.agent_name, l.category)].append(l)

    # 1. Phát hiện cặp bài học trùng lặp cao theo Jaccard token
    for agent_name, items in by_agent.items():
        tok_map = {it.id: _lesson_tokens(it) for it in items}
        dup_pairs: list[tuple[AgentLesson, AgentLesson, float]] = []
        for i in range(len(items)):
            a = items[i]
            ta = tok_map[a.id]
            if len(ta) < 3:
                continue
            for j in range(i + 1, len(items)):
                b = items[j]
                tb = tok_map[b.id]
                if len(tb) < 3:
                    continue
                inter = len(ta & tb)
                union = len(ta | tb)
                score = inter / union if union else 0.0
                if score >= 0.45:
                    dup_pairs.append((a, b, score))
        if dup_pairs:
            dup_pairs.sort(key=lambda x: x[2], reverse=True)
            top = dup_pairs[:5]
            ids = sorted({it.id for a, b, _ in top for it in (a, b)})
            lines = [
                f"- #{a.id} ({a.lesson_key or a.title}) ↔ #{b.id} ({b.lesson_key or b.title}) — tương đồng ~{int(sc*100)}%"
                for a, b, sc in top
            ]
            proposals.append(
                {
                    "agent_name": agent_name,
                    "proposal_type": "LESSON_DEDUP",
                    "priority": "MEDIUM",
                    "title": f"Gộp/tinh gọn {len(top)} cặp bài học tương đồng của {agent_name}",
                    "summary": "Phát hiện các bài học có mức độ trùng lặp từ khóa cao:\n"
                    + "\n".join(lines),
                    "target_file": top[0][0].source_file,
                    "proposed_diff": None,
                    "rationale": "Giữ sổ tay ngắn gọn giúp tránh loãng context của agent khi nạp quy tắc.",
                    "related_lesson_ids": ids,
                }
            )

    # 2. Cảnh báo nhóm bài học quá dài (> 25 mục) cần tinh gọn
    for (agent_name, cat), items in by_cat.items():
        if len(items) > 25:
            proposals.append(
                {
                    "agent_name": agent_name,
                    "proposal_type": "LESSON_DEDUP",
                    "priority": "HIGH",
                    "title": f"Sổ tay {cat} của {agent_name} có {len(items)} bài học — cần cô đọng",
                    "summary": (
                        f"Nhóm '{cat}' đang chứa {len(items)} bài học chờ duyệt (vượt ngưỡng khuyến nghị 25 mục). "
                        "Đề nghị gộp các quy tắc cùng chủ đề hoặc chuyển bớt sang phụ lục on-demand."
                    ),
                    "target_file": items[0].source_file,
                    "proposed_diff": None,
                    "rationale": "Sổ tay > 25–30 mục làm tăng chi phí token và dễ khiến agent bỏ sót quy tắc cốt lõi.",
                    "related_lesson_ids": [x.id for x in items[:30]],
                }
            )

    # 3. Gợi ý đẩy bài học đúc/luyện kim từ Giáo sư đúc VICO sang Kho Tri Thức (LESSON_CARD)
    prof_lessons = [
        l
        for l in by_agent.get("vico-casting-professor", [])
        if l.promoted_kb_entry_id is None
    ]
    if prof_lessons:
        proposals.append(
            {
                "agent_name": "vico-casting-professor",
                "proposal_type": "PROMOTE_TO_KB",
                "priority": "MEDIUM",
                "title": f"Xem xét đẩy {len(prof_lessons)} bài học luyện kim sang Kho Tri Thức (LESSON_CARD)",
                "summary": "Các bài học chưa được liên kết KB:\n"
                + "\n".join(
                    f"- #{l.id} [{l.category}] {l.title}" for l in prof_lessons[:10]
                ),
                "target_file": None,
                "proposed_diff": None,
                "rationale": "Bài học đúc/luyện kim đã kiểm chứng nên chia sẻ vào RAG Kho Tri Thức cho toàn bộ kỹ sư NCCN.",
                "related_lesson_ids": [l.id for l in prof_lessons[:10]],
            }
        )

    # 4. Nếu không có trùng lặp rõ rệt nhưng vẫn có bài học chờ duyệt -> tạo 1 phiếu tổng hợp
    if not proposals and lessons:
        by_a_str = ", ".join(f"{k}: {len(v)}" for k, v in sorted(by_agent.items()))
        proposals.append(
            {
                "agent_name": "ALL",
                "proposal_type": "RULE_UPDATE",
                "priority": "LOW",
                "title": f"Rà soát {len(lessons)} bài học mới chờ duyệt ({by_a_str})",
                "summary": (
                    "Không phát hiện trùng lặp cao hay nhóm quá tải. "
                    "Hãy chạy Antigravity Agent Reviewer (08:00) để đối chiếu chi tiết với SKILL.md/code từng agent."
                ),
                "target_file": None,
                "proposed_diff": None,
                "rationale": "Rà soát cục bộ nhanh (heuristic) không phát hiện xung đột bề mặt.",
                "related_lesson_ids": [l.id for l in lessons[:20]],
            }
        )
    return proposals


def _extract_json_array(text: str) -> list[dict[str, Any]] | None:
    raw = (text or "").strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
    start = raw.find("[")
    end = raw.rfind("]")
    if start == -1 or end == -1 or end <= start:
        return None
    try:
        parsed = json.loads(raw[start : end + 1])
        return parsed if isinstance(parsed, list) else None
    except Exception:
        return None


def create_agent_evaluation(
    db: Session,
    *,
    agent_name: str,
    task_summary: str,
    outcome_level: str,
    actor_email: str,
    task_ref: str | None = None,
    satisfaction_pct: int | None = None,
    iterations: int = 1,
    auto_gate_status: str | None = None,
    failure_tags: list[str] | None = None,
    user_note: str | None = None,
    evaluated_host: str | None = None,
) -> AgentTaskEvaluation:
    clean_agent = (agent_name or "").strip()
    if clean_agent not in ALLOWED_AGENT_NAMES:
        raise ValueError(
            f"Tên agent không hợp lệ: '{clean_agent}'. "
            f"Chỉ chấp nhận: {', '.join(sorted(ALLOWED_AGENT_NAMES))}."
        )
    clean_outcome = (outcome_level or "").strip().upper()
    if clean_outcome not in OUTCOME_DEFAULT_PCT:
        raise ValueError(
            f"Mức kết quả không hợp lệ: '{clean_outcome}'. "
            f"Chỉ chấp nhận: {', '.join(OUTCOME_DEFAULT_PCT.keys())}."
        )
    clean_summary = (task_summary or "").strip()[:255]
    if not clean_summary:
        raise ValueError("Thiếu mô tả ngắn công việc (task_summary).")
    assert_no_commercial_leak(clean_summary, user_note, task_ref)

    pct = (
        int(satisfaction_pct)
        if satisfaction_pct is not None
        else OUTCOME_DEFAULT_PCT[clean_outcome]
    )
    pct = max(0, min(100, pct))
    iters = max(1, min(50, int(iterations or 1)))
    clean_gate = (auto_gate_status or "").strip().upper() or None
    if clean_gate and clean_gate not in ALLOWED_AUTO_GATES:
        clean_gate = "NA"
    clean_tags = [
        str(t).strip()[:48]
        for t in (failure_tags or [])
        if str(t).strip()
    ][:10]
    row = AgentTaskEvaluation(
        agent_name=clean_agent,
        task_ref=(task_ref or "").strip()[:120] or None,
        task_summary=clean_summary,
        outcome_level=clean_outcome,
        satisfaction_pct=pct,
        first_pass_ok=(clean_outcome == "PASS_FIRST_TRY" and iters <= 1),
        iterations=iters,
        auto_gate_status=clean_gate,
        failure_tags=clean_tags,
        user_note=(user_note or "").strip() or None,
        evaluated_by=actor_email,
        evaluated_host=(evaluated_host or "").strip()[:120] or None,
    )
    db.add(row)
    db.flush()
    return row


def _avg_or_none(vals: list[float | int]) -> float | None:
    if not vals:
        return None
    return round(sum(vals) / len(vals), 1)


def build_agent_metrics(db: Session, *, days: int = 30) -> dict[str, Any]:
    clean_days = max(1, min(365, int(days or 30)))
    since_dt = datetime.now(UTC) - timedelta(days=clean_days)
    evals = list(
        db.scalars(
            select(AgentTaskEvaluation)
            .where(AgentTaskEvaluation.created_at >= since_dt)
            .order_by(AgentTaskEvaluation.created_at.desc())
        ).all()
    )

    by_agent_map: dict[str, list[AgentTaskEvaluation]] = {
        a: [] for a in sorted(ALLOWED_AGENT_NAMES)
    }
    for ev in evals:
        by_agent_map.setdefault(ev.agent_name, []).append(ev)

    buckets: list[dict[str, Any]] = []
    for ag in sorted(ALLOWED_AGENT_NAMES):
        items = by_agent_map.get(ag, [])
        tag_counter: Counter[str] = Counter()
        for it in items:
            for tag in it.failure_tags or []:
                tag_counter[str(tag)] += 1
        verified_items = [it for it in items if it.verified_outcome]
        verified_ok = sum(1 for it in verified_items if it.verified_outcome == "VERIFIED_OK")
        buckets.append(
            {
                "agent_name": ag,
                "eval_count": len(items),
                "avg_satisfaction_pct": _avg_or_none([it.satisfaction_pct for it in items]),
                "first_pass_rate_pct": (
                    round(100.0 * sum(1 for it in items if it.first_pass_ok) / len(items), 1)
                    if items
                    else None
                ),
                "avg_iterations": _avg_or_none([it.iterations for it in items]),
                "verified_count": len(verified_items),
                "verified_ok_rate_pct": (
                    round(100.0 * verified_ok / len(verified_items), 1)
                    if verified_items
                    else None
                ),
                "top_failure_tags": [
                    {"tag": k, "count": int(v)} for k, v in tag_counter.most_common(5)
                ],
            }
        )

    # So sánh trước/sau 14 ngày cho tối đa 10 đề xuất APPLIED gần nhất
    applied_props = list(
        db.scalars(
            select(AgentImprovementProposal)
            .where(
                AgentImprovementProposal.status == "APPLIED",
                AgentImprovementProposal.applied_at.is_not(None),
            )
            .order_by(AgentImprovementProposal.applied_at.desc())
            .limit(10)
        ).all()
    )
    impacts: list[dict[str, Any]] = []
    if applied_props:
        min_before = min(p.applied_at for p in applied_props if p.applied_at) - timedelta(days=14)
        all_window_evals = list(
            db.scalars(
                select(AgentTaskEvaluation).where(
                    AgentTaskEvaluation.created_at >= min_before
                )
            ).all()
        )
        for prop in applied_props:
            at = prop.applied_at
            if at is None:
                continue
            b_start = at - timedelta(days=14)
            a_end = at + timedelta(days=14)
            scoped = [
                ev
                for ev in all_window_evals
                if prop.agent_name == "ALL" or ev.agent_name == prop.agent_name
            ]
            before_vals = [ev.satisfaction_pct for ev in scoped if b_start <= ev.created_at < at]
            after_vals = [ev.satisfaction_pct for ev in scoped if at <= ev.created_at <= a_end]
            b_avg = _avg_or_none(before_vals)
            a_avg = _avg_or_none(after_vals)
            delta = round(a_avg - b_avg, 1) if (b_avg is not None and a_avg is not None) else None
            impacts.append(
                {
                    "proposal_id": prop.id,
                    "title": prop.title,
                    "agent_name": prop.agent_name,
                    "applied_at": at,
                    "before_avg_pct": b_avg,
                    "before_count": len(before_vals),
                    "after_avg_pct": a_avg,
                    "after_count": len(after_vals),
                    "delta_pct": delta,
                }
            )

    return {
        "days": clean_days,
        "overall_eval_count": len(evals),
        "overall_avg_satisfaction_pct": _avg_or_none([ev.satisfaction_pct for ev in evals]),
        "overall_first_pass_rate_pct": (
            round(100.0 * sum(1 for ev in evals if ev.first_pass_ok) / len(evals), 1)
            if evals
            else None
        ),
        "by_agent": buckets,
        "proposal_impacts": impacts,
    }


def _call_llm_for_proposals(
    db: Session,
    *,
    lessons: list[AgentLesson],
    actor_email: str,
    metrics_snapshot: dict[str, Any] | None = None,
) -> tuple[list[dict[str, Any]] | None, str]:
    ai_cfg = get_or_create_ai_config(db)
    tier = evaluate_budget_tier(ai_cfg)
    if tier in ("LOCAL_ONLY", "BLOCKED_CAP"):
        return None, f"Chạy chế độ cục bộ heuristic ({tier})."

    gem_key = resolve_gemini_key(ai_cfg)
    oai_key = resolve_openai_key(ai_cfg)
    compact_items = [
        {
            "id": l.id,
            "agent": l.agent_name,
            "key": l.lesson_key,
            "category": l.category,
            "title": l.title,
            "symptom": (l.symptom or "")[:220],
            "rule_fix": (l.rule_fix or l.raw_markdown)[:320],
            "source_file": l.source_file,
        }
        for l in lessons
    ]
    metrics_block = ""
    if metrics_snapshot and metrics_snapshot.get("by_agent"):
        metrics_block = (
            f"\nCHỈ SỐ HÀI LÒNG 30 NGÀY (ưu tiên HIGH cho agent < 75%):\n"
            f"{json.dumps(metrics_snapshot['by_agent'], ensure_ascii=False)}\n"
        )
    prompt = (
        "Bạn là Kiến trúc sư tối ưu hóa AI Agent cho công ty đúc VICO.\n"
        "Hãy rà soát danh sách bài học kỹ thuật dưới đây và trả về DUY NHẤT 1 mảng JSON các đề xuất cải tiến "
        "(tối đa 8 đề xuất, ngắn gọn, thiết thực bằng tiếng Việt). Mỗi phần tử có cấu trúc:\n"
        '{"agent_name": "vico-casting-professor|cad-expert|cam-expert|foundry-engineer|ALL", '
        '"proposal_type": "LESSON_DEDUP|PROMPT_UPDATE|RULE_UPDATE|SCRIPT_FIX|PROMOTE_TO_KB", '
        '"priority": "HIGH|MEDIUM|LOW", '
        '"title": "...", "summary": "...", "target_file": "...", '
        '"proposed_diff": null, "rationale": "...", "related_lesson_ids": [1, 2]}\n'
        f"{metrics_block}\n"
        f"DANH SÁCH BÀI HỌC:\n{json.dumps(compact_items, ensure_ascii=False)}"
    )

    try:
        if gem_key:
            model = ai_cfg.primary_chat_model or "gemini-2.5-flash"
            if not model.startswith("gemini"):
                model = "gemini-2.5-flash"
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gem_key}"
            body = {
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"temperature": 0.2},
            }
            with httpx.Client(timeout=45.0) as client:
                resp = client.post(url, json=body)
            resp.raise_for_status()
            data = resp.json()
            text = (
                data.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
            )
            usage = data.get("usageMetadata") or {}
            record_ai_usage(
                db,
                cfg=ai_cfg,
                operation_type="AGENT_LESSON_REVIEW",
                provider="gemini",
                model_name=model,
                input_tokens=int(usage.get("promptTokenCount") or len(prompt) // 4),
                output_tokens=int(usage.get("candidatesTokenCount") or len(text) // 4),
                status_note="OK",
                actor_email=actor_email,
            )
            parsed = _extract_json_array(text)
            if parsed is not None:
                return parsed, f"Đã phân tích bằng Gemini ({model})."

        if oai_key:
            model = "gpt-4o-mini"
            with httpx.Client(timeout=45.0) as client:
                resp = client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {oai_key}"},
                    json={
                        "model": model,
                        "temperature": 0.2,
                        "messages": [{"role": "user", "content": prompt}],
                    },
                )
            resp.raise_for_status()
            data = resp.json()
            text = data["choices"][0]["message"]["content"]
            usage = data.get("usage") or {}
            record_ai_usage(
                db,
                cfg=ai_cfg,
                operation_type="AGENT_LESSON_REVIEW",
                provider="openai",
                model_name=model,
                input_tokens=int(usage.get("prompt_tokens") or len(prompt) // 4),
                output_tokens=int(usage.get("completion_tokens") or len(text) // 4),
                status_note="OK",
                actor_email=actor_email,
            )
            parsed = _extract_json_array(text)
            if parsed is not None:
                return parsed, f"Đã phân tích bằng OpenAI ({model})."
    except Exception as exc:
        logger.warning("LLM quick review failed, falling back to heuristic: %s", exc)
        return None, f"API AI tạm lỗi ({exc}) — đã tự chuyển sang rà soát heuristic cục bộ."

    return None, "Không nhận được JSON hợp lệ từ AI — đã chuyển sang heuristic cục bộ."


def run_quick_qms_ai_review(
    db: Session,
    *,
    actor_email: str,
    agent_name: str | None = None,
    max_lessons: int = 40,
) -> dict[str, Any]:
    excluded_ids = get_pending_proposed_lesson_ids(db)
    stmt = (
        select(AgentLesson)
        .where(AgentLesson.status == "PENDING_REVIEW")
        .order_by(AgentLesson.created_at.desc(), AgentLesson.id.desc())
        .limit(max(1, min(max_lessons, 100)))
    )
    if excluded_ids:
        stmt = stmt.where(AgentLesson.id.not_in(excluded_ids))
    if agent_name and agent_name != "ALL":
        stmt = stmt.where(AgentLesson.agent_name == agent_name)
    lessons = list(db.scalars(stmt).all())
    if not lessons:
        note = (
            "Tất cả bài học PENDING_REVIEW đều đã có đề xuất PENDING chờ duyệt (không tạo trùng)."
            if excluded_ids
            else "Hiện không có bài học nào ở trạng thái PENDING_REVIEW."
        )
        return {
            "mode": "heuristic",
            "analyzed_lessons": 0,
            "created_count": 0,
            "proposals": [],
            "note": note,
        }

    metrics_snapshot = build_agent_metrics(db, days=30)
    low_sat_agents = {
        b["agent_name"]
        for b in metrics_snapshot["by_agent"]
        if b["eval_count"] >= 2
        and b["avg_satisfaction_pct"] is not None
        and b["avg_satisfaction_pct"] < 75.0
    }

    llm_items, note = _call_llm_for_proposals(
        db,
        lessons=lessons,
        actor_email=actor_email,
        metrics_snapshot=metrics_snapshot,
    )
    if llm_items is not None:
        raw_proposals = llm_items
        mode = "llm"
    else:
        raw_proposals = _heuristic_analyze_lessons(lessons)
        mode = "heuristic"

    created: list[AgentImprovementProposal] = []
    for item in raw_proposals[:10]:
        if not isinstance(item, dict):
            continue
        p_agent = str(item.get("agent_name") or "ALL")
        if p_agent not in ALLOWED_PROPOSAL_AGENTS:
            p_agent = "ALL"
        p_type = str(item.get("proposal_type") or "RULE_UPDATE").upper()
        if p_type not in ALLOWED_PROPOSAL_TYPES:
            p_type = "RULE_UPDATE"
        p_title = str(item.get("title") or "").strip()
        p_summary = str(item.get("summary") or "").strip()
        if not p_title or not p_summary:
            continue
        rel_ids = item.get("related_lesson_ids")
        if not isinstance(rel_ids, list):
            rel_ids = []
        clean_ids = [int(x) for x in rel_ids if isinstance(x, (int, str)) and str(x).isdigit()]
        priority = str(item.get("priority") or "MEDIUM").upper()
        if p_agent in low_sat_agents:
            priority = "HIGH"
        try:
            row = create_proposal(
                db,
                run_date=date.today(),
                reviewer_source="QMS_AI_QUICK",
                agent_name=p_agent,
                proposal_type=p_type,
                priority=priority,
                title=p_title,
                summary=p_summary,
                target_file=str(item.get("target_file")) if item.get("target_file") else None,
                proposed_diff=str(item.get("proposed_diff")) if item.get("proposed_diff") else None,
                rationale=str(item.get("rationale")) if item.get("rationale") else None,
                related_lesson_ids=clean_ids,
                actor_email=actor_email,
            )
            created.append(row)
        except ValueError:
            continue

    return {
        "mode": mode,
        "analyzed_lessons": len(lessons),
        "created_count": len(created),
        "proposals": created,
        "note": note,
    }
