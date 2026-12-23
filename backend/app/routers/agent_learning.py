from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import (
    AgentImprovementProposal,
    AgentLesson,
    AgentTaskEvaluation,
    User,
)
from app.schemas import (
    AgentEvaluationCreate,
    AgentEvaluationOut,
    AgentEvaluationVerify,
    AgentLearningSummaryOut,
    AgentLessonBatchCreate,
    AgentLessonBatchResultOut,
    AgentLessonCreate,
    AgentLessonOut,
    AgentLessonUpdate,
    AgentLessonUpsertResultOut,
    AgentMetricsOut,
    AgentProposalApplyMark,
    AgentProposalBatchCreate,
    AgentProposalCreate,
    AgentProposalDecision,
    AgentProposalOut,
    AgentQuickReviewResultOut,
)
from app.security import require_permission
from app.services.agent_learning_service import (
    ALLOWED_LESSON_STATUSES,
    ALLOWED_VERIFIED_OUTCOMES,
    build_agent_learning_summary,
    build_agent_metrics,
    create_agent_evaluation,
    create_proposal,
    get_pending_proposed_lesson_ids,
    promote_agent_lesson_to_kb,
    run_quick_qms_ai_review,
    upsert_agent_lesson,
)
from app.services.audit import record_audit_log
from app.services.email_service import send_agent_review_digest_email

router = APIRouter(prefix="/api/agent-lessons", tags=["agent-learning"])


@router.get("/summary", response_model=AgentLearningSummaryOut)
def get_agent_learning_summary_endpoint(
    _: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    return build_agent_learning_summary(db)


@router.get("", response_model=list[AgentLessonOut])
def list_agent_lessons_endpoint(
    _: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
    agent_name: str | None = None,
    status_filter: Annotated[str | None, Query(alias="status")] = None,
    category: str | None = None,
    q: str | None = None,
    only_unproposed: bool = False,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> list[AgentLesson]:
    stmt = (
        select(AgentLesson)
        .order_by(AgentLesson.created_at.desc(), AgentLesson.id.desc())
        .limit(limit)
    )
    if only_unproposed:
        excluded_ids = get_pending_proposed_lesson_ids(db)
        if excluded_ids:
            stmt = stmt.where(AgentLesson.id.not_in(excluded_ids))
    if agent_name and agent_name != "ALL":
        stmt = stmt.where(AgentLesson.agent_name == agent_name)
    if status_filter and status_filter != "ALL":
        stmt = stmt.where(AgentLesson.status == status_filter)
    if category and category != "ALL":
        stmt = stmt.where(AgentLesson.category == category)
    if q and q.strip():
        pat = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                AgentLesson.title.ilike(pat),
                AgentLesson.lesson_key.ilike(pat),
                AgentLesson.rule_fix.ilike(pat),
                AgentLesson.raw_markdown.ilike(pat),
            )
        )
    return list(db.scalars(stmt).all())


@router.post(
    "", response_model=AgentLessonUpsertResultOut, status_code=status.HTTP_201_CREATED
)
def create_agent_lesson_endpoint(
    payload: AgentLessonCreate,
    actor: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    try:
        row, created, updated = upsert_agent_lesson(
            db,
            agent_name=payload.agent_name,
            lesson_key=payload.lesson_key,
            category=payload.category,
            title=payload.title,
            symptom=payload.symptom,
            root_cause=payload.root_cause,
            rule_fix=payload.rule_fix,
            raw_markdown=payload.raw_markdown,
            source_file=payload.source_file,
            product_code=payload.product_code,
            submitted_host=payload.submitted_host,
            actor_email=actor.email,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if created or updated:
        record_audit_log(
            db,
            entity_type="AGENT_LESSON",
            entity_id=row.id,
            action="CREATE" if created else "UPSERT_UPDATE",
            actor=actor,
            after_json={
                "agent_name": row.agent_name,
                "lesson_key": row.lesson_key,
                "title": row.title,
            },
        )
    db.commit()
    db.refresh(row)
    return {"lesson": row, "created": created, "updated": updated}


@router.post("/batch", response_model=AgentLessonBatchResultOut)
def batch_create_agent_lessons_endpoint(
    payload: AgentLessonBatchCreate,
    actor: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    created_count = 0
    updated_count = 0
    duplicate_count = 0
    rejected: list[dict[str, str]] = []
    for item in payload.lessons:
        try:
            _, created, updated = upsert_agent_lesson(
                db,
                agent_name=item.agent_name,
                lesson_key=item.lesson_key,
                category=item.category,
                title=item.title,
                symptom=item.symptom,
                root_cause=item.root_cause,
                rule_fix=item.rule_fix,
                raw_markdown=item.raw_markdown,
                source_file=item.source_file,
                product_code=item.product_code,
                submitted_host=item.submitted_host,
                actor_email=actor.email,
            )
            if created:
                created_count += 1
            elif updated:
                updated_count += 1
            else:
                duplicate_count += 1
        except ValueError as exc:
            rejected.append({"title": item.title[:120], "reason": str(exc)})

    if created_count > 0 or updated_count > 0:
        record_audit_log(
            db,
            entity_type="AGENT_LESSON",
            entity_id="batch",
            action="BATCH_INGEST",
            actor=actor,
            after_json={
                "created_count": created_count,
                "updated_count": updated_count,
                "duplicate_count": duplicate_count,
                "rejected_count": len(rejected),
            },
        )
    db.commit()
    return {
        "created_count": created_count,
        "updated_count": updated_count,
        "duplicate_count": duplicate_count,
        "rejected": rejected,
    }


@router.patch("/{lesson_id}", response_model=AgentLessonOut)
def update_agent_lesson_endpoint(
    lesson_id: int,
    payload: AgentLessonUpdate,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> AgentLesson:
    row = db.get(AgentLesson, lesson_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy bài học agent.")

    if payload.status is not None:
        st = payload.status.strip().upper()
        if st not in ALLOWED_LESSON_STATUSES:
            raise HTTPException(status_code=400, detail=f"Trạng thái không hợp lệ: {st}")
        row.status = st
        row.reviewed_by = actor.email
        row.reviewed_at = datetime.now(UTC)
    if payload.review_note is not None:
        row.review_note = payload.review_note.strip() or None

    record_audit_log(
        db,
        entity_type="AGENT_LESSON",
        entity_id=row.id,
        action="REVIEW_UPDATE",
        actor=actor,
        after_json={"status": row.status, "review_note": row.review_note},
    )
    db.commit()
    db.refresh(row)
    return row


@router.post("/{lesson_id}/promote-kb")
def promote_agent_lesson_endpoint(
    lesson_id: int,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    row = db.get(AgentLesson, lesson_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy bài học agent.")
    entry = promote_agent_lesson_to_kb(db, row, actor_email=actor.email)
    record_audit_log(
        db,
        entity_type="AGENT_LESSON",
        entity_id=row.id,
        action="PROMOTE_TO_KB",
        actor=actor,
        after_json={"kb_entry_id": entry.id, "title": entry.title},
    )
    db.commit()
    db.refresh(row)
    return {
        "lesson": AgentLessonOut.model_validate(row).model_dump(mode="json"),
        "kb_entry_id": entry.id,
        "kb_title": entry.title,
    }


@router.get("/proposals", response_model=list[AgentProposalOut])
def list_agent_proposals_endpoint(
    _: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
    status_filter: Annotated[str | None, Query(alias="status")] = None,
    agent_name: str | None = None,
    run_date: date | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> list[AgentImprovementProposal]:
    stmt = (
        select(AgentImprovementProposal)
        .order_by(
            AgentImprovementProposal.run_date.desc(),
            AgentImprovementProposal.id.desc(),
        )
        .limit(limit)
    )
    if status_filter and status_filter != "ALL":
        stmt = stmt.where(AgentImprovementProposal.status == status_filter)
    if agent_name and agent_name != "ALL":
        stmt = stmt.where(AgentImprovementProposal.agent_name == agent_name)
    if run_date is not None:
        stmt = stmt.where(AgentImprovementProposal.run_date == run_date)
    return list(db.scalars(stmt).all())


@router.post(
    "/proposals", response_model=AgentProposalOut, status_code=status.HTTP_201_CREATED
)
def create_agent_proposal_endpoint(
    payload: AgentProposalCreate,
    actor: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
) -> AgentImprovementProposal:
    try:
        row = create_proposal(
            db,
            run_date=payload.run_date,
            reviewer_source=payload.reviewer_source,
            agent_name=payload.agent_name,
            proposal_type=payload.proposal_type,
            priority=payload.priority,
            title=payload.title,
            summary=payload.summary,
            target_file=payload.target_file,
            proposed_diff=payload.proposed_diff,
            rationale=payload.rationale,
            related_lesson_ids=payload.related_lesson_ids,
            actor_email=actor.email,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    record_audit_log(
        db,
        entity_type="AGENT_PROPOSAL",
        entity_id=row.id,
        action="CREATE",
        actor=actor,
        after_json={"agent_name": row.agent_name, "proposal_type": row.proposal_type},
    )
    db.commit()
    db.refresh(row)
    return row


@router.post("/proposals/batch")
def batch_create_agent_proposals_endpoint(
    payload: AgentProposalBatchCreate,
    actor: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    created: list[AgentImprovementProposal] = []
    rejected: list[dict[str, str]] = []
    for item in payload.proposals:
        try:
            row = create_proposal(
                db,
                run_date=item.run_date,
                reviewer_source=item.reviewer_source,
                agent_name=item.agent_name,
                proposal_type=item.proposal_type,
                priority=item.priority,
                title=item.title,
                summary=item.summary,
                target_file=item.target_file,
                proposed_diff=item.proposed_diff,
                rationale=item.rationale,
                related_lesson_ids=item.related_lesson_ids,
                actor_email=actor.email,
            )
            created.append(row)
        except ValueError as exc:
            rejected.append({"title": item.title[:120], "reason": str(exc)})

    email_sent = False
    if payload.notify_email and created and settings.smtp_configured:
        admins = list(
            db.scalars(
                select(User.email).where(
                    User.role_code == "ADMIN", User.is_active.is_(True)
                )
            ).all()
        )
        email_sent = send_agent_review_digest_email(
            to_emails=admins, proposals=created
        )

    if created:
        record_audit_log(
            db,
            entity_type="AGENT_PROPOSAL",
            entity_id="batch",
            action="BATCH_CREATE",
            actor=actor,
            after_json={
                "created_count": len(created),
                "rejected_count": len(rejected),
                "email_sent": email_sent,
            },
        )
    db.commit()
    return {
        "created_count": len(created),
        "rejected": rejected,
        "email_sent": email_sent,
        "proposal_ids": [p.id for p in created],
    }


@router.post("/proposals/{proposal_id}/decide", response_model=AgentProposalOut)
def decide_agent_proposal_endpoint(
    proposal_id: int,
    payload: AgentProposalDecision,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> AgentImprovementProposal:
    row = db.get(AgentImprovementProposal, proposal_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đề xuất cải tiến.")
    st = (payload.status or "").strip().upper()
    if st not in ("APPROVED", "REJECTED"):
        raise HTTPException(
            status_code=400, detail="Chỉ chấp nhận quyết định APPROVED hoặc REJECTED."
        )
    if row.status == "APPLIED":
        raise HTTPException(
            status_code=400, detail="Đề xuất đã được áp dụng, không thể thay đổi."
        )
    row.status = st
    row.decision_note = (payload.decision_note or "").strip() or None
    row.decided_by = actor.email
    row.decided_at = datetime.now(UTC)

    record_audit_log(
        db,
        entity_type="AGENT_PROPOSAL",
        entity_id=row.id,
        action=f"DECIDE_{st}",
        actor=actor,
        after_json={"status": row.status, "decision_note": row.decision_note},
    )
    db.commit()
    db.refresh(row)
    return row


@router.post("/proposals/{proposal_id}/mark-applied", response_model=AgentProposalOut)
def mark_agent_proposal_applied_endpoint(
    proposal_id: int,
    payload: AgentProposalApplyMark,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> AgentImprovementProposal:
    row = db.get(AgentImprovementProposal, proposal_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đề xuất cải tiến.")
    if row.status != "APPROVED":
        raise HTTPException(
            status_code=400,
            detail="Chỉ được đánh dấu đã áp dụng cho đề xuất ở trạng thái APPROVED.",
        )
    row.status = "APPLIED"
    row.applied_by = actor.email
    row.applied_at = datetime.now(UTC)
    row.applied_commit = (payload.applied_commit or "").strip()[:120] or None
    if payload.decision_note:
        row.decision_note = payload.decision_note.strip()

    record_audit_log(
        db,
        entity_type="AGENT_PROPOSAL",
        entity_id=row.id,
        action="MARK_APPLIED",
        actor=actor,
        after_json={"applied_commit": row.applied_commit},
    )
    db.commit()
    db.refresh(row)
    return row


@router.post("/quick-review", response_model=AgentQuickReviewResultOut)
def run_quick_review_endpoint(
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
    agent_name: str | None = None,
) -> dict[str, Any]:
    res = run_quick_qms_ai_review(
        db, actor_email=actor.email, agent_name=agent_name
    )
    record_audit_log(
        db,
        entity_type="AGENT_PROPOSAL",
        entity_id="quick_review",
        action="QUICK_REVIEW",
        actor=actor,
        after_json={
            "mode": res["mode"],
            "analyzed_lessons": res["analyzed_lessons"],
            "created_count": res["created_count"],
        },
    )
    db.commit()
    for p in res["proposals"]:
        db.refresh(p)
    return res


@router.post(
    "/evaluations",
    response_model=AgentEvaluationOut,
    status_code=status.HTTP_201_CREATED,
)
def create_agent_evaluation_endpoint(
    payload: AgentEvaluationCreate,
    actor: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
) -> AgentTaskEvaluation:
    try:
        row = create_agent_evaluation(
            db,
            agent_name=payload.agent_name,
            task_ref=payload.task_ref,
            task_summary=payload.task_summary,
            outcome_level=payload.outcome_level,
            satisfaction_pct=payload.satisfaction_pct,
            iterations=payload.iterations,
            auto_gate_status=payload.auto_gate_status,
            failure_tags=payload.failure_tags,
            user_note=payload.user_note,
            evaluated_host=payload.evaluated_host,
            actor_email=actor.email,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    record_audit_log(
        db,
        entity_type="AGENT_EVALUATION",
        entity_id=row.id,
        action="CREATE",
        actor=actor,
        after_json={
            "agent_name": row.agent_name,
            "outcome_level": row.outcome_level,
            "satisfaction_pct": row.satisfaction_pct,
        },
    )
    db.commit()
    db.refresh(row)
    return row


@router.get("/evaluations", response_model=list[AgentEvaluationOut])
def list_agent_evaluations_endpoint(
    _: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
    agent_name: str | None = None,
    outcome_level: str | None = None,
    days: Annotated[int, Query(ge=1, le=365)] = 30,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[AgentTaskEvaluation]:
    since_dt = datetime.now(UTC) - timedelta(days=days)
    stmt = (
        select(AgentTaskEvaluation)
        .where(AgentTaskEvaluation.created_at >= since_dt)
        .order_by(AgentTaskEvaluation.created_at.desc(), AgentTaskEvaluation.id.desc())
        .limit(limit)
    )
    if agent_name and agent_name != "ALL":
        stmt = stmt.where(AgentTaskEvaluation.agent_name == agent_name)
    if outcome_level and outcome_level != "ALL":
        stmt = stmt.where(AgentTaskEvaluation.outcome_level == outcome_level)
    return list(db.scalars(stmt).all())


@router.patch("/evaluations/{eval_id}/verify", response_model=AgentEvaluationOut)
def verify_agent_evaluation_endpoint(
    eval_id: int,
    payload: AgentEvaluationVerify,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> AgentTaskEvaluation:
    row = db.get(AgentTaskEvaluation, eval_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy bản ghi đánh giá.")
    v_out = (payload.verified_outcome or "").strip().upper()
    if v_out not in ALLOWED_VERIFIED_OUTCOMES:
        raise HTTPException(
            status_code=400,
            detail="Chỉ chấp nhận VERIFIED_OK | VERIFIED_PARTIAL | VERIFIED_WRONG.",
        )
    row.verified_outcome = v_out
    row.verified_note = (payload.verified_note or "").strip() or None
    record_audit_log(
        db,
        entity_type="AGENT_EVALUATION",
        entity_id=row.id,
        action="VERIFY",
        actor=actor,
        after_json={"verified_outcome": v_out, "verified_note": row.verified_note},
    )
    db.commit()
    db.refresh(row)
    return row


@router.get("/metrics", response_model=AgentMetricsOut)
def get_agent_metrics_endpoint(
    _: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
    days: Annotated[int, Query(ge=1, le=365)] = 30,
) -> dict[str, Any]:
    return build_agent_metrics(db, days=days)
