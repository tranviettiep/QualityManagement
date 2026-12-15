from datetime import UTC, date, datetime
import mimetypes
from typing import Annotated, Any
from urllib.parse import quote

import httpx

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.database import get_db
from app.models import (
    AiUsageLog,
    DefectTicket,
    DefectType,
    FoundryOntologyRule,
    KaizenProject,
    KaizenReportDocument,
    KaizenTask,
    KbEvalCase,
    KnowledgeEntry,
    PressurePoint,
    Product,
    ProductGroup,
    TrialSample,
    User,
)
from app.schemas import (
    AiProviderConfigOut,
    AiProviderConfigUpdate,
    FoundryOntologyRuleCreate,
    FoundryOntologyRuleOut,
    KaizenProjectBriefProduct,
    KaizenProjectCreate,
    KaizenProjectOut,
    KaizenProjectUpdate,
    KaizenReportDocumentOut,
    KaizenTaskIn,
    KaizenTaskOut,
    KaizenTaskUpdate,
    KbAskRequest,
    KbEvalCaseCreate,
    KbEvalCaseOut,
    KnowledgeEntryCreate,
    KnowledgeEntryOut,
    KnowledgeEntryUpdate,
    PlantProfileOut,
    PlantProfileUpdate,
    TrialSampleIn,
    TrialSampleOut,
)
from app.security import (
    get_current_user,
    has_permission,
    require_permission,
)
from app.services.ai_gateway_service import (
    evaluate_budget_tier,
    generate_grounded_kb_answer,
    get_or_create_ai_config,
    mask_api_key,
    resolve_active_embedding_model_tag,
    resolve_gemini_key,
    resolve_openai_key,
)
from app.services.audit import record_audit_log
from app.services.db_locks import LOCK_KAIZEN_PROJECT_CODE, lock_code_sequence
from app.services.drive_adapter import (
    DriveAdapter,
    LocalSandboxDriveAdapter,
    get_drive_adapter,
)
from app.services.embedding_service import compute_text_embedding_with_model
from app.services.kb_service import (
    _assert_not_confidential_contract,
    create_lesson_card_entry,
    extract_text_universal,
    find_similar_products_with_knowledge,
    get_or_create_plant_profile,
    ingest_uploaded_kb_document,
    match_ontology_rules_for_query,
    reindex_all_knowledge_embeddings,
    render_plant_profile_markdown,
    run_kb_golden_evaluation,
    search_knowledge_hybrid,
    sync_drive_hdcn_to_kb,
    vectorize_kaizen_project_to_kb,
    vectorize_kaizen_report_to_kb,
)

router = APIRouter(prefix="/api", tags=["kb-and-kaizen"])


# ==============================================================================
# 1. Kho Tri Thức v2 (Knowledge Base — pgvector 1536 chiều + Đa định dạng + Phân cấp nguồn)
# ==============================================================================
@router.get("/kb/entries", response_model=list[KnowledgeEntryOut])
def list_kb_entries(
    user: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    source_type: str | None = None,
    process_scope: str | None = None,
    sync_status: str | None = None,
    product_id: int | None = None,
    include_chunks: bool = False,
) -> list[KnowledgeEntry]:
    stmt = select(KnowledgeEntry).order_by(
        KnowledgeEntry.updated_at.desc(), KnowledgeEntry.id.desc()
    )
    if not include_chunks:
        stmt = stmt.where(KnowledgeEntry.parent_entry_id.is_(None))
    if not has_permission(db, user, "kb.view_restricted"):
        stmt = stmt.where(KnowledgeEntry.is_restricted.is_(False))
    if source_type:
        stmt = stmt.where(KnowledgeEntry.source_type == source_type)
    if process_scope and process_scope != "ALL":
        stmt = stmt.where(KnowledgeEntry.process_scope == process_scope)
    if sync_status:
        stmt = stmt.where(KnowledgeEntry.sync_status == sync_status)
    if product_id is not None:
        stmt = stmt.where(KnowledgeEntry.product_id == product_id)
    return list(db.scalars(stmt).all())


@router.post("/kb/sync-drive")
def sync_drive_kb_endpoint(
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
    product_id: int | None = None,
) -> dict[str, Any]:
    res = sync_drive_hdcn_to_kb(
        db,
        drive_adapter=drive_adapter,
        actor_email=actor.email,
        product_id=product_id,
    )
    record_audit_log(
        db,
        entity_type="KNOWLEDGE_BASE",
        entity_id="sync_drive",
        action="SYNC_HDCN",
        actor=actor,
        after_json=res,
    )
    db.commit()
    return res


@router.post(
    "/kb/entries", response_model=KnowledgeEntryOut, status_code=status.HTTP_201_CREATED
)
def create_kb_entry_endpoint(
    payload: KnowledgeEntryCreate,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> KnowledgeEntry:
    prod = db.get(Product, payload.product_id) if payload.product_id else None
    if payload.structured_json and "symptom" in payload.structured_json:
        origin = str(payload.structured_json.get("origin") or "TACIT_EXPERIENCE")
        extra = {
            k: v
            for k, v in payload.structured_json.items()
            if k not in ("origin", "symptom", "root_cause", "successful_fix", "failed_fixes")
        }
        entry = create_lesson_card_entry(
            db,
            product=prod,
            title=payload.title.strip(),
            symptom=str(payload.structured_json.get("symptom") or ""),
            root_cause=str(payload.structured_json.get("root_cause") or ""),
            successful_fix=str(payload.structured_json.get("successful_fix") or ""),
            failed_fixes=payload.structured_json.get("failed_fixes"),
            source_type=payload.source_type,
            process_scope=payload.process_scope,
            origin=origin,
            extra_structured=extra or None,
            doc_code=payload.doc_code,
            actor_email=actor.email,
        )
        entry.is_restricted = payload.is_restricted
    else:
        emb, emb_model = compute_text_embedding_with_model(
            db, f"{payload.title}\n{payload.raw_text}", actor_email=actor.email
        )
        init_status = (
            "NEEDS_REVIEW" if payload.source_type == "RD_EXPERIMENT" else "READY"
        )
        entry = KnowledgeEntry(
            source_type=payload.source_type,
            product_id=prod.id if prod else None,
            product_group_code=payload.product_group_code
            or (prod.code.split(".")[0] if (prod and "." in prod.code) else None),
            process_scope=payload.process_scope or "ALL",
            is_restricted=payload.is_restricted,
            title=payload.title.strip(),
            doc_code=payload.doc_code,
            raw_text=payload.raw_text.strip(),
            structured_json=payload.structured_json,
            sync_status=init_status,
            embedding_model=emb_model,
            embedding=emb,
            created_by=actor.email,
        )
        db.add(entry)
        db.flush()

    record_audit_log(
        db,
        entity_type="KNOWLEDGE_ENTRY",
        entity_id=entry.id,
        action="CREATE",
        actor=actor,
        after_json={"title": entry.title, "source_type": entry.source_type},
    )
    db.commit()
    db.refresh(entry)
    return entry


@router.post("/kb/upload-document")
async def upload_kb_document_endpoint(
    file: Annotated[UploadFile, File(...)],
    source_type: Annotated[str, Form()] = "RD_EXPERIMENT",
    process_scope: Annotated[str, Form()] = "ALL",
    title: Annotated[str | None, Form()] = None,
    doc_code: Annotated[str | None, Form()] = None,
    product_id: Annotated[int | None, Form()] = None,
    is_restricted: Annotated[bool, Form()] = False,
    actor: Annotated[
        User, Depends(require_permission("kb.curate"))
    ] = None,  # type: ignore[assignment]
    db: Annotated[Session, Depends(get_db)] = None,  # type: ignore[assignment]
) -> dict[str, Any]:
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Tệp tải lên rỗng.")
    fname = file.filename or "tai_lieu_vico.txt"
    try:
        res = ingest_uploaded_kb_document(
            db,
            filename=fname,
            raw_bytes=raw_bytes,
            title=title,
            source_type=source_type,
            process_scope=process_scope,
            product_id=product_id,
            doc_code=doc_code,
            is_restricted=is_restricted,
            actor_email=actor.email,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    entry: KnowledgeEntry = res["entry"]
    record_audit_log(
        db,
        entity_type="KNOWLEDGE_UPLOAD",
        entity_id=entry.id,
        action="INGEST_DOC",
        actor=actor,
        after_json={
            "filename": fname,
            "source_type": source_type,
            "chunks_created": res["chunks_created"],
            "sync_status": res["sync_status"],
        },
    )
    db.commit()
    db.refresh(entry)
    return {
        "entry": KnowledgeEntryOut.model_validate(entry).model_dump(mode="json"),
        "chunks_created": res["chunks_created"],
        "sync_status": res["sync_status"],
    }


def _is_kph_lesson(db: Session, entry: KnowledgeEntry) -> bool:
    return (
        db.scalar(
            select(DefectTicket.id).where(DefectTicket.lesson_kb_entry_id == entry.id).limit(1)
        )
        is not None
    )


@router.put("/kb/entries/{entry_id}", response_model=KnowledgeEntryOut)
def update_kb_entry_endpoint(
    entry_id: int,
    payload: KnowledgeEntryUpdate,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> KnowledgeEntry:
    """
    Cập nhật nội dung Kho Tri Thức, đánh dấu OBSOLETE hoặc Duyệt đối chiếu song song báo cáo R&D.
    """
    entry = db.get(KnowledgeEntry, entry_id)
    if entry is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục tri thức.")
    if entry.is_restricted and not has_permission(db, actor, "kb.view_restricted"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Đây là tài liệu hạn chế. Tài khoản không có quyền xem nên không thể chỉnh sửa.",
        )
    needs_leader_approval = _is_kph_lesson(db, entry) and not has_permission(
        db, actor, "tech_meeting.approve_lesson"
    )
    if needs_leader_approval and (
        payload.sync_status == "READY" or entry.sync_status == "READY"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Thẻ bài học của Hồ sơ KPH phải do lãnh đạo duyệt ở Bước 6 của hồ sơ; tài khoản này không có quyền duyệt, sửa hoặc ngừng hiệu lực bản đã duyệt.",
        )

    merged_struct = dict(entry.structured_json or {})
    if payload.structured_json is not None:
        merged_struct.update(payload.structured_json)
    if payload.verified_failed_trials is not None:
        merged_struct["verified_failed_trials"] = payload.verified_failed_trials
    if payload.verified_solution_confirm is not None:
        merged_struct["verified_solution_confirm"] = payload.verified_solution_confirm

    target_status = payload.sync_status
    if (
        target_status is None
        and payload.raw_text is not None
        and entry.sync_status == "NEEDS_REVIEW"
        and entry.source_type != "RD_EXPERIMENT"
        and not needs_leader_approval
    ):
        target_status = "READY"

    if entry.source_type == "RD_EXPERIMENT" and target_status == "READY":
        if not (
            bool(merged_struct.get("verified_failed_trials"))
            and bool(merged_struct.get("verified_solution_confirm"))
        ):
            raise HTTPException(
                status_code=400,
                detail=(
                    "Báo cáo R&D bắt buộc người duyệt đối chiếu với bản gốc và xác nhận riêng cả 2 mục: "
                    "'Phương án thử sai (failed_trials)' và 'Phương án chốt thành công (verified_solution)' trước khi duyệt READY."
                ),
            )
        merged_struct["reviewed_by"] = actor.email

    if payload.title is not None:
        entry.title = payload.title.strip()
    if payload.process_scope is not None:
        entry.process_scope = payload.process_scope
    if payload.is_restricted is not None:
        entry.is_restricted = payload.is_restricted
    if (
        payload.structured_json is not None
        or payload.verified_failed_trials is not None
        or payload.verified_solution_confirm is not None
    ):
        entry.structured_json = merged_struct

    if payload.raw_text is not None:
        entry.raw_text = payload.raw_text.strip()
        emb, emb_model = compute_text_embedding_with_model(
            db, f"{entry.title}\n{entry.raw_text[:8000]}", actor_email=actor.email
        )
        entry.embedding = emb
        entry.embedding_model = emb_model

    if target_status is not None:
        entry.sync_status = target_status
        # Đồng bộ trạng thái xuống các đoạn con (nếu là sách/tài liệu dài)
        child_chunks = list(
            db.scalars(
                select(KnowledgeEntry).where(KnowledgeEntry.parent_entry_id == entry.id)
            ).all()
        )
        for ch in child_chunks:
            ch.sync_status = target_status
            if payload.is_restricted is not None:
                ch.is_restricted = payload.is_restricted

        # Nếu phê duyệt Thẻ bài học của Hồ sơ KPH từ màn hình Kho Tri Thức -> đồng bộ đóng Hồ sơ KPH
        if target_status == "READY" and entry.source_type == "LESSON_CARD":
            linked_tickets = list(
                db.scalars(
                    select(DefectTicket).where(
                        DefectTicket.lesson_kb_entry_id == entry.id,
                        DefectTicket.status == "PENDING_LESSON_APPROVAL",
                    )
                ).all()
            )
            now_utc = datetime.now(UTC)
            for ltk in linked_tickets:
                ltk.status = "CLOSED_EFFECTIVE"
                ltk.lesson_approved_by = actor.full_name
                ltk.lesson_approved_at = now_utc
                if ltk.closed_at is None:
                    ltk.closed_at = now_utc

    record_audit_log(
        db,
        entity_type="KNOWLEDGE_ENTRY",
        entity_id=entry.id,
        action="UPDATE_KB",
        actor=actor,
        after_json={"sync_status": entry.sync_status},
    )
    db.commit()
    db.refresh(entry)
    return entry


@router.get("/kb/search")
def search_kb_endpoint(
    q: str = Query(..., min_length=1),
    product_id: int | None = None,
    process_scope: str | None = None,
    top_k: int = Query(default=6, ge=1, le=20),
    user: Annotated[User, Depends(require_permission("catalog.view"))] = None,  # type: ignore[assignment]
    db: Annotated[Session, Depends(get_db)] = None,  # type: ignore[assignment]
) -> list[dict[str, Any]]:
    prod = db.get(Product, product_id) if product_id else None
    grp = prod.code.split(".")[0] if (prod and "." in prod.code) else None
    can_restricted = has_permission(db, user, "kb.view_restricted")
    return search_knowledge_hybrid(
        db,
        query_text=q,
        product_id=product_id,
        product_group_code=grp,
        process_scope=process_scope,
        can_view_restricted=can_restricted,
        top_k=top_k,
    )


@router.post("/kb/ask")
def ask_kb_advisor_endpoint(
    payload: KbAskRequest,
    user: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    can_restricted = has_permission(db, user, "kb.view_restricted")
    prod = db.get(Product, payload.product_id) if payload.product_id else None
    grp = prod.code.split(".")[0] if (prod and "." in prod.code) else None

    kb_hits = search_knowledge_hybrid(
        db,
        query_text=payload.question,
        product_id=payload.product_id,
        product_group_code=grp,
        process_scope=payload.process_scope,
        can_view_restricted=can_restricted,
        top_k=6,
    )
    ontology_matches, _ = match_ontology_rules_for_query(db, payload.question)
    similar_prods = (
        find_similar_products_with_knowledge(db, product_id=payload.product_id, limit=3)
        if payload.product_id
        else []
    )
    prof = get_or_create_plant_profile(db)
    prof_md = render_plant_profile_markdown(prof)

    res = generate_grounded_kb_answer(
        db,
        question=payload.question,
        plant_profile_md=prof_md,
        ontology_matches=ontology_matches,
        kb_hits=kb_hits,
        similar_products=similar_prods,
        deep_mode=payload.deep_mode,
        actor_email=user.email,
    )
    db.commit()
    return {
        **res,
        "ontology_matches": ontology_matches,
        "citations": kb_hits,
        "similar_products": similar_prods,
    }


@router.post("/kb/reindex")
def reindex_kb_endpoint(
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    res = reindex_all_knowledge_embeddings(db, actor_email=actor.email)
    record_audit_log(
        db,
        entity_type="KNOWLEDGE_BASE",
        entity_id="reindex_vectors",
        action="REINDEX",
        actor=actor,
        after_json=res,
    )
    db.commit()
    return res


@router.get("/kb/similar-products/{product_id}")
def get_similar_products_endpoint(
    product_id: int,
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[dict[str, Any]]:
    return find_similar_products_with_knowledge(db, product_id=product_id, limit=6)


# ==============================================================================
# 1B. Hồ sơ Nền Nhà máy (Tầng 1), Ontology Nhẹ, Ngân sách AI & Bộ Câu Hỏi Kiểm Chuẩn
# ==============================================================================
@router.get("/kb/plant-profile", response_model=PlantProfileOut)
def get_plant_profile_endpoint(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
):
    prof = get_or_create_plant_profile(db)
    db.commit()
    db.refresh(prof)
    return prof


@router.put("/kb/plant-profile", response_model=PlantProfileOut)
def update_plant_profile_endpoint(
    payload: PlantProfileUpdate,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
):
    prof = get_or_create_plant_profile(db)
    prof.plant_scale_markdown = payload.plant_scale_markdown.strip()
    prof.equipment_limits_markdown = payload.equipment_limits_markdown.strip()
    prof.qc_instruments_markdown = payload.qc_instruments_markdown.strip()
    prof.qc_gates_and_weld_rules_markdown = (
        payload.qc_gates_and_weld_rules_markdown.strip()
    )
    prof.updated_by = actor.email
    record_audit_log(
        db,
        entity_type="PLANT_PROFILE",
        entity_id="DEFAULT",
        action="UPDATE",
        actor=actor,
        after_json={"updated_by": actor.email},
    )
    db.commit()
    db.refresh(prof)
    return prof


@router.get("/kb/ontology", response_model=list[FoundryOntologyRuleOut])
def list_ontology_rules_endpoint(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[FoundryOntologyRule]:
    return list(
        db.scalars(
            select(FoundryOntologyRule).order_by(FoundryOntologyRule.concept_code)
        ).all()
    )


@router.post(
    "/kb/ontology",
    response_model=FoundryOntologyRuleOut,
    status_code=status.HTTP_201_CREATED,
)
def create_ontology_rule_endpoint(
    payload: FoundryOntologyRuleCreate,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> FoundryOntologyRule:
    code = payload.concept_code.strip().upper()
    existing = db.scalar(
        select(FoundryOntologyRule).where(FoundryOntologyRule.concept_code == code)
    )
    if existing:
        existing.canonical_name = payload.canonical_name.strip()
        existing.metallurgical_class = payload.metallurgical_class.strip()
        existing.process_scope = payload.process_scope
        existing.shop_synonyms_json = [
            s.strip() for s in payload.shop_synonyms if s.strip()
        ]
        existing.linked_process_params_json = [
            p.strip() for p in payload.linked_process_params if p.strip()
        ]
        existing.recommended_checks_markdown = payload.recommended_checks_markdown.strip()
        db.commit()
        db.refresh(existing)
        return existing

    rule = FoundryOntologyRule(
        concept_code=code,
        canonical_name=payload.canonical_name.strip(),
        metallurgical_class=payload.metallurgical_class.strip(),
        process_scope=payload.process_scope,
        shop_synonyms_json=[s.strip() for s in payload.shop_synonyms if s.strip()],
        linked_process_params_json=[
            p.strip() for p in payload.linked_process_params if p.strip()
        ],
        recommended_checks_markdown=payload.recommended_checks_markdown.strip(),
        created_by=actor.email,
    )
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return rule


def _serialize_ai_config(db: Session) -> AiProviderConfigOut:
    cfg = get_or_create_ai_config(db)
    oai = resolve_openai_key(cfg)
    gem = resolve_gemini_key(cfg)
    logs = list(
        db.scalars(
            select(AiUsageLog).order_by(AiUsageLog.id.desc()).limit(20)
        ).all()
    )
    return AiProviderConfigOut(
        has_openai_key=bool(oai),
        openai_key_masked=mask_api_key(oai),
        has_gemini_key=bool(gem),
        gemini_key_masked=mask_api_key(gem),
        ocr_model=cfg.ocr_model,
        embedding_model=cfg.embedding_model,
        active_embedding_model_tag=resolve_active_embedding_model_tag(cfg),
        primary_chat_model=cfg.primary_chat_model,
        debate_challenger_model=cfg.debate_challenger_model,
        current_billing_month=cfg.current_billing_month,
        monthly_cost_usd=round(float(cfg.monthly_cost_usd or 0.0), 4),
        monthly_budget_limit_usd=cfg.monthly_budget_limit_usd,
        warn_threshold_usd=cfg.warn_threshold_usd,
        flash_only_threshold_usd=cfg.flash_only_threshold_usd,
        budget_tier=evaluate_budget_tier(cfg),
        recent_usage_logs=logs,
    )


@router.get("/kb/ai-config", response_model=AiProviderConfigOut)
def get_ai_config_endpoint(
    viewer: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> AiProviderConfigOut:
    if viewer.role_code not in ("BAN_GIAM_DOC", "ADMIN") and not has_permission(
        db, viewer, "system_settings.manage_rbac"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Ban Giám đốc hoặc Quản trị hệ thống mới có quyền xem cấu hình & chi phí AI.",
        )
    out = _serialize_ai_config(db)
    db.commit()
    return out


@router.put("/kb/ai-config", response_model=AiProviderConfigOut)
def update_ai_config_endpoint(
    payload: AiProviderConfigUpdate,
    actor: Annotated[
        User,
        Depends(require_permission("system_settings.manage_rbac")),
    ],
    db: Annotated[Session, Depends(get_db)],
) -> AiProviderConfigOut:
    cfg = get_or_create_ai_config(db)
    if payload.openai_api_key is not None:
        cfg.openai_api_key = payload.openai_api_key.strip() or None
    if payload.gemini_api_key is not None:
        cfg.gemini_api_key = payload.gemini_api_key.strip() or None
    if payload.ocr_model is not None:
        cfg.ocr_model = payload.ocr_model.strip()
    if payload.embedding_model is not None:
        cfg.embedding_model = payload.embedding_model.strip()
    if payload.primary_chat_model is not None:
        cfg.primary_chat_model = payload.primary_chat_model.strip()
    if payload.debate_challenger_model is not None:
        cfg.debate_challenger_model = payload.debate_challenger_model.strip()
    if payload.monthly_budget_limit_usd is not None:
        cfg.monthly_budget_limit_usd = max(1.0, payload.monthly_budget_limit_usd)
    if payload.warn_threshold_usd is not None:
        cfg.warn_threshold_usd = max(0.0, payload.warn_threshold_usd)
    if payload.flash_only_threshold_usd is not None:
        cfg.flash_only_threshold_usd = max(0.0, payload.flash_only_threshold_usd)
    cfg.updated_by = actor.email

    record_audit_log(
        db,
        entity_type="AI_PROVIDER_CONFIG",
        entity_id="DEFAULT",
        action="UPDATE_BUDGET_AND_MODELS",
        actor=actor,
        after_json={
            "monthly_budget_limit_usd": cfg.monthly_budget_limit_usd,
            "warn_threshold_usd": cfg.warn_threshold_usd,
            "flash_only_threshold_usd": cfg.flash_only_threshold_usd,
            "has_openai_key": bool(cfg.openai_api_key),
            "has_gemini_key": bool(cfg.gemini_api_key),
        },
    )
    db.commit()
    return _serialize_ai_config(db)


@router.post("/kb/ai-config/test")
def test_ai_provider_keys_endpoint(
    _: Annotated[User, Depends(require_permission("system_settings.manage_rbac"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    cfg = get_or_create_ai_config(db)
    gem = resolve_gemini_key(cfg)
    oai = resolve_openai_key(cfg)

    def _check_gemini() -> dict[str, Any]:
        if not gem:
            return {"configured": False, "ok": False, "message": "Chưa cấu hình Google Gemini API Key."}
        try:
            resp = httpx.get(
                "https://generativelanguage.googleapis.com/v1beta/models",
                params={"key": gem},
                timeout=10.0,
            )
            if resp.status_code == 200:
                cnt = len((resp.json() or {}).get("models") or [])
                return {"configured": True, "ok": True, "message": f"Kết nối Gemini hợp lệ ({cnt} model khả dụng)."}
            return {"configured": True, "ok": False, "message": f"Gemini từ chối API Key (HTTP {resp.status_code})."}
        except Exception as exc:
            return {"configured": True, "ok": False, "message": f"Lỗi kết nối Gemini: {exc}"}

    def _check_openai() -> dict[str, Any]:
        if not oai:
            return {"configured": False, "ok": False, "message": "Chưa cấu hình OpenAI API Key."}
        try:
            resp = httpx.get(
                "https://api.openai.com/v1/models",
                headers={"Authorization": f"Bearer {oai}"},
                timeout=10.0,
            )
            if resp.status_code == 200:
                cnt = len((resp.json() or {}).get("data") or [])
                return {"configured": True, "ok": True, "message": f"Kết nối OpenAI hợp lệ ({cnt} model khả dụng)."}
            return {"configured": True, "ok": False, "message": f"OpenAI từ chối API Key (HTTP {resp.status_code})."}
        except Exception as exc:
            return {"configured": True, "ok": False, "message": f"Lỗi kết nối OpenAI: {exc}"}

    return {
        "gemini": _check_gemini(),
        "openai": _check_openai(),
    }


@router.get("/kb/eval-cases", response_model=list[KbEvalCaseOut])
def list_eval_cases_endpoint(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[KbEvalCase]:
    return list(db.scalars(select(KbEvalCase).order_by(KbEvalCase.id)).all())


@router.post(
    "/kb/eval-cases",
    response_model=KbEvalCaseOut,
    status_code=status.HTTP_201_CREATED,
)
def create_eval_case_endpoint(
    payload: KbEvalCaseCreate,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> KbEvalCase:
    c = KbEvalCase(
        question=payload.question.strip(),
        expected_source_type=payload.expected_source_type,
        expected_keywords_json=[
            k.strip() for k in payload.expected_keywords if k.strip()
        ],
        product_id=payload.product_id,
        notes=payload.notes,
        created_by=actor.email,
    )
    db.add(c)
    db.commit()
    db.refresh(c)
    return c


@router.post("/kb/eval-run")
def run_eval_cases_endpoint(
    _: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    return run_kb_golden_evaluation(db, top_k=5)


# ==============================================================================
# 2. Dự Án & Chương Trình Cải Tiến (Linh hoạt phạm vi + Báo cáo đọc trực tiếp trên App)
# ==============================================================================
def _kaizen_query_options():
    return [
        selectinload(KaizenProject.product).selectinload(Product.customer),
        selectinload(KaizenProject.product).selectinload(Product.product_group),
        selectinload(KaizenProject.product).selectinload(Product.tech_versions),
        selectinload(KaizenProject.product).selectinload(Product.aliases),
        selectinload(KaizenProject.product_group),
        selectinload(KaizenProject.target_defect_type),
        selectinload(KaizenProject.tasks),
        selectinload(KaizenProject.samples).selectinload(TrialSample.pressure_points),
        selectinload(KaizenProject.reports).selectinload(KaizenReportDocument.kb_entry),
    ]


def _normalize_project_status(raw: str | None) -> str:
    st = (raw or "NEW").strip().upper()
    if st in ("ACTIVE", "MONITORING", "PAUSED", "IN_PROGRESS"):
        return "IN_PROGRESS"
    if st == "COMPLETED":
        return "COMPLETED"
    return "NEW"


def _normalize_task_status(raw: str | None) -> str:
    st = (raw or "IN_PROGRESS").strip().upper()
    return "COMPLETED" if st == "COMPLETED" else "IN_PROGRESS"


def _enrich_report_doc(
    rep: KaizenReportDocument, proj: KaizenProject | None = None
) -> KaizenReportDocument:
    p = proj or rep.project
    rep.project_code = p.code if p else None  # type: ignore[attr-defined]
    rep.project_name = p.name if p else None  # type: ignore[attr-defined]
    rep.project_owner_name = p.owner_name if p else None  # type: ignore[attr-defined]
    rep.project_status = p.status if p else None  # type: ignore[attr-defined]
    kb = rep.kb_entry
    rep.kb_doc_code = kb.doc_code if kb else None  # type: ignore[attr-defined]
    rep.kb_sync_status = kb.sync_status if kb else None  # type: ignore[attr-defined]
    return rep


def _hydrate_linked_products(db: Session, projects: list[KaizenProject]) -> list[KaizenProject]:
    all_pids: set[int] = set()
    for p in projects:
        for pid in p.product_ids_json or []:
            if isinstance(pid, int):
                all_pids.add(pid)
        if p.product_id:
            all_pids.add(p.product_id)

    prod_map: dict[int, Product] = {}
    if all_pids:
        for pr in db.scalars(select(Product).where(Product.id.in_(all_pids))).all():
            prod_map[pr.id] = pr

    for p in projects:
        ordered_ids = list(
            dict.fromkeys(
                [
                    *(p.product_ids_json or []),
                    *([p.product_id] if p.product_id else []),
                ]
            )
        )
        p.linked_products = [  # type: ignore[attr-defined]
            KaizenProjectBriefProduct(
                id=prod_map[pid].id,
                code=prod_map[pid].code,
                name=prod_map[pid].name,
                steel_grade=prod_map[pid].steel_grade,
                casting_process=prod_map[pid].casting_process,
            )
            for pid in ordered_ids
            if pid in prod_map
        ]
        for rep in p.reports or []:
            _enrich_report_doc(rep, p)
    return projects


def _normalize_outcome_and_best(s_in: TrialSampleIn) -> tuple[str, bool, bool]:
    raw_out = (s_in.outcome_status or "").strip().upper()
    if raw_out in ("ADOPTED", "FAILED", "PROMISING"):
        outcome = raw_out
    elif s_in.is_best_sample:
        outcome = "ADOPTED"
    elif s_in.is_collapsed:
        outcome = "FAILED"
    else:
        outcome = "PROMISING"
    is_best = bool(s_in.is_best_sample or outcome == "ADOPTED")
    is_col = bool(s_in.is_collapsed)
    return outcome, is_best, is_col


def _resolve_kaizen_drive_folder(
    drive_adapter: DriveAdapter, raw_url: str | None
) -> tuple[str | None, str | None]:
    cleaned = (raw_url or "").strip()
    if not cleaned:
        return None, None
    try:
        info = drive_adapter.resolve_manual_folder_ref(cleaned)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    folder_ref = str(info["folder_ref"])
    web_url = str(info.get("web_link") or cleaned)
    return folder_ref, web_url


def _ensure_kaizen_not_locked(db: Session, actor: User, *, approved: bool, label: str) -> None:
    """Dự án/báo cáo đã nghiệm thu thì chỉ người có quyền duyệt mới sửa, xóa được."""
    if approved and not has_permission(db, actor, "kaizen.approve"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"{label} đã được duyệt Hoàn thành. Chỉ người có quyền nghiệm thu mới sửa hoặc xóa được.",
        )


def _ensure_project_not_locked(db: Session, actor: User, project: KaizenProject | None) -> None:
    if project is not None:
        _ensure_kaizen_not_locked(
            db, actor, approved=project.status == "COMPLETED", label=f"Dự án {project.code}"
        )


def _ensure_report_not_locked(db: Session, actor: User, report: KaizenReportDocument) -> None:
    _ensure_kaizen_not_locked(
        db, actor, approved=report.status == "COMPLETED", label="Báo cáo dự án"
    )


def _require_kb_curate_for_vectorize(db: Session, actor: User, requested: bool) -> None:
    if requested and not has_permission(db, actor, "kb.curate"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản không có quyền nạp nội dung vào Kho Tri Thức.",
        )


@router.get("/kaizen/projects", response_model=list[KaizenProjectOut])
def list_kaizen_projects(
    _: Annotated[User, Depends(require_permission("kaizen.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[KaizenProject]:
    projs = list(
        db.scalars(
            select(KaizenProject)
            .options(*_kaizen_query_options())
            .order_by(KaizenProject.id.desc())
        ).all()
    )
    return _hydrate_linked_products(db, projs)


@router.get("/kaizen/projects/{project_id}", response_model=KaizenProjectOut)
def get_kaizen_project(
    project_id: int,
    _: Annotated[User, Depends(require_permission("kaizen.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> KaizenProject:
    proj = db.scalar(
        select(KaizenProject)
        .options(*_kaizen_query_options())
        .where(KaizenProject.id == project_id)
    )
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")
    _hydrate_linked_products(db, [proj])
    return proj


@router.post(
    "/kaizen/projects",
    response_model=KaizenProjectOut,
    status_code=status.HTTP_201_CREATED,
)
def create_kaizen_project(
    payload: KaizenProjectCreate,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> KaizenProject:
    _require_kb_curate_for_vectorize(db, actor, payload.auto_vectorize_to_kb)
    if not payload.name or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Tên dự án là trường bắt buộc.")

    norm_status = _normalize_project_status(payload.status)
    if norm_status == "COMPLETED" and not has_permission(db, actor, "kaizen.approve"):
        raise HTTPException(
            status_code=403,
            detail="Chỉ Giám đốc Kỹ thuật hoặc Ban Giám đốc mới có quyền duyệt Dự án sang Hoàn thành.",
        )

    norm_pids = list(
        dict.fromkeys(
            [
                *(payload.product_ids or []),
                *([payload.product_id] if payload.product_id else []),
            ]
        )
    )
    for pid in norm_pids:
        if not db.get(Product, pid):
            raise HTTPException(
                status_code=404, detail=f"Sản phẩm ID={pid} không tồn tại."
            )
    if payload.product_group_id and not db.get(ProductGroup, payload.product_group_id):
        raise HTTPException(status_code=404, detail="Nhóm sản phẩm không tồn tại.")
    if payload.target_defect_type_id and not db.get(DefectType, payload.target_defect_type_id):
        raise HTTPException(status_code=404, detail="Loại lỗi mục tiêu không tồn tại.")

    primary_pid = payload.product_id or (norm_pids[0] if norm_pids else None)
    primary_prod = db.get(Product, primary_pid) if primary_pid else None
    resolved_group_id = payload.product_group_id or (
        primary_prod.product_group_id if primary_prod and len(norm_pids) == 1 else None
    )

    folder_ref, folder_url = _resolve_kaizen_drive_folder(
        drive_adapter, payload.drive_folder_url
    )

    lock_code_sequence(db, LOCK_KAIZEN_PROJECT_CODE)
    seq = (
        db.scalar(select(KaizenProject.id).order_by(KaizenProject.id.desc()).limit(1))
        or 0
    ) + 1
    code = payload.code.strip() if payload.code and payload.code.strip() else f"DA-{date.today().year}-{seq:03d}"
    if db.scalar(select(KaizenProject.id).where(KaizenProject.code == code)) is not None:
        raise HTTPException(
            status_code=409, detail=f"Mã dự án '{code}' đã tồn tại trong hệ thống."
        )

    proj = KaizenProject(
        code=code,
        name=payload.name.strip(),
        product_id=primary_pid,
        product_group_id=resolved_group_id,
        product_ids_json=norm_pids,
        process_scope=(payload.process_scope or "ALL").strip(),
        target_defect_type_id=payload.target_defect_type_id,
        status=norm_status,
        owner_name=(payload.owner_name or "").strip() or actor.full_name,
        problem_statement=(payload.problem_statement or "").strip() or None,
        notes=(payload.notes or "").strip() or None,
        metric_unit=(payload.metric_unit or "% lỗi").strip() or "% lỗi",
        start_date=payload.start_date,
        end_date=payload.end_date,
        process_params_json=payload.process_params_json,
        before_defect_rate_pct=payload.before_defect_rate_pct,
        target_metric_value=payload.target_metric_value,
        after_defect_rate_pct=payload.after_defect_rate_pct,
        conclusion_note=payload.conclusion_note,
        drive_folder_ref=folder_ref,
        drive_folder_url=folder_url,
        approved_by=actor.full_name if norm_status == "COMPLETED" else None,
        approved_at=datetime.now(UTC) if norm_status == "COMPLETED" else None,
        created_by=actor.email,
    )
    db.add(proj)
    db.flush()

    for t_idx, t_in in enumerate(payload.tasks, start=1):
        if not t_in.title or not t_in.title.strip():
            continue
        db.add(
            KaizenTask(
                kaizen_project_id=proj.id,
                task_order=t_in.task_order or t_idx,
                title=t_in.title.strip(),
                assignee_name=(t_in.assignee_name or "").strip() or None,
                due_date=t_in.due_date,
                status=_normalize_task_status(t_in.status),
                note=(t_in.note or "").strip() or None,
                created_by=actor.email,
            )
        )

    for s_idx, s_in in enumerate(payload.samples, start=1):
        outcome, is_best, is_col = _normalize_outcome_and_best(s_in)
        sample = TrialSample(
            kaizen_project_id=proj.id,
            sample_order=s_in.sample_order or s_idx,
            sample_code=s_in.sample_code.strip(),
            trial_date=s_in.trial_date,
            change_summary=s_in.change_summary,
            outcome_status=outcome,
            custom_params_json=s_in.custom_params_json,
            pour_temp_c=s_in.pour_temp_c,
            vacuum_summary_text=s_in.vacuum_summary_text,
            pour_speed_kgs=s_in.pour_speed_kgs,
            is_collapsed=is_col,
            collapse_second=s_in.collapse_second,
            is_best_sample=is_best,
            result_summary=s_in.result_summary,
            created_by=actor.email,
        )
        db.add(sample)
        db.flush()
        for pt in s_in.pressure_points:
            db.add(
                PressurePoint(
                    trial_sample_id=sample.id,
                    second_mark=pt.second_mark,
                    vacuum_load_kgcm2=abs(pt.vacuum_load_kgcm2),
                    event_label=pt.event_label,
                )
            )

    kb_entry_id: int | None = None
    if payload.auto_vectorize_to_kb:
        proj_loaded = db.scalar(
            select(KaizenProject)
            .options(*_kaizen_query_options())
            .where(KaizenProject.id == proj.id)
        )
        if proj_loaded is not None:
            kb_entry = vectorize_kaizen_project_to_kb(
                db, project=proj_loaded, actor_email=actor.email
            )
            kb_entry_id = kb_entry.id

    record_audit_log(
        db,
        entity_type="KAIZEN_PROJECT",
        entity_id=proj.id,
        action="CREATE",
        actor=actor,
        after_json={
            "code": proj.code,
            "status": proj.status,
            "product_ids": norm_pids,
            "product_group_id": resolved_group_id,
            "process_scope": proj.process_scope,
            "tasks": len(payload.tasks),
            "samples": len(payload.samples),
            "vectorized_kb_entry_id": kb_entry_id,
        },
    )
    db.commit()
    return get_kaizen_project(proj.id, actor, db)


@router.patch("/kaizen/projects/{project_id}", response_model=KaizenProjectOut)
def update_kaizen_project(
    project_id: int,
    payload: KaizenProjectUpdate,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> KaizenProject:
    proj = db.get(KaizenProject, project_id)
    _require_kb_curate_for_vectorize(db, actor, bool(payload.auto_vectorize_to_kb))
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")
    _ensure_project_not_locked(db, actor, proj)

    data = payload.model_dump(exclude_unset=True)
    if "code" in data and data["code"] and data["code"].strip() != proj.code:
        new_code = data["code"].strip()
        dup = db.scalar(
            select(KaizenProject.id).where(
                KaizenProject.code == new_code, KaizenProject.id != proj.id
            )
        )
        if dup is not None:
            raise HTTPException(status_code=409, detail=f"Mã dự án '{new_code}' đã tồn tại.")
        proj.code = new_code

    if "name" in data and data["name"]:
        proj.name = data["name"].strip()

    if "status" in data and data["status"] is not None:
        next_status = _normalize_project_status(data["status"])
        if next_status == "COMPLETED" and proj.status != "COMPLETED":
            if not has_permission(db, actor, "kaizen.approve"):
                raise HTTPException(
                    status_code=403,
                    detail="Chỉ Giám đốc Kỹ thuật hoặc Ban Giám đốc mới có quyền duyệt Dự án sang Hoàn thành.",
                )
            proj.approved_by = actor.full_name
            proj.approved_at = datetime.now(UTC)
            if not proj.end_date and "end_date" not in data:
                proj.end_date = date.today()
        if next_status != "COMPLETED" and proj.status == "COMPLETED":
            # Mở lại dự án: chữ ký nghiệm thu cũ không còn giá trị
            proj.approved_by = None
            proj.approved_at = None
        data["status"] = next_status

    if "product_ids" in data or "product_id" in data:
        raw_list = data.get("product_ids")
        if raw_list is None:
            raw_list = [data["product_id"]] if data.get("product_id") else []
        norm_pids = list(dict.fromkeys([int(x) for x in raw_list if x]))
        for pid in norm_pids:
            if not db.get(Product, pid):
                raise HTTPException(status_code=404, detail=f"Sản phẩm ID={pid} không tồn tại.")
        proj.product_ids_json = norm_pids
        proj.product_id = norm_pids[0] if norm_pids else None

    if "product_group_id" in data:
        pg_id = data["product_group_id"]
        if pg_id and not db.get(ProductGroup, pg_id):
            raise HTTPException(status_code=404, detail="Nhóm sản phẩm không tồn tại.")
        proj.product_group_id = pg_id

    if "target_defect_type_id" in data:
        dt_id = data["target_defect_type_id"]
        if dt_id and not db.get(DefectType, dt_id):
            raise HTTPException(status_code=404, detail="Loại lỗi mục tiêu không tồn tại.")
        proj.target_defect_type_id = dt_id

    for attr in (
        "process_scope",
        "status",
        "owner_name",
        "problem_statement",
        "notes",
        "metric_unit",
        "start_date",
        "end_date",
        "process_params_json",
        "before_defect_rate_pct",
        "target_metric_value",
        "after_defect_rate_pct",
        "conclusion_note",
    ):
        if attr in data:
            setattr(proj, attr, data[attr])

    if "drive_folder_url" in data:
        folder_ref, folder_url = _resolve_kaizen_drive_folder(
            drive_adapter, data["drive_folder_url"]
        )
        proj.drive_folder_ref = folder_ref
        proj.drive_folder_url = folder_url

    db.flush()
    if payload.auto_vectorize_to_kb:
        proj_loaded = db.scalar(
            select(KaizenProject)
            .options(*_kaizen_query_options())
            .where(KaizenProject.id == proj.id)
        )
        if proj_loaded is not None:
            vectorize_kaizen_project_to_kb(
                db, project=proj_loaded, actor_email=actor.email
            )

    record_audit_log(
        db,
        entity_type="KAIZEN_PROJECT",
        entity_id=proj.id,
        action="UPDATE",
        actor=actor,
        after_json={"code": proj.code, "status": proj.status},
    )
    db.commit()
    return get_kaizen_project(proj.id, actor, db)


@router.post("/kaizen/projects/{project_id}/approve", response_model=KaizenProjectOut)
def approve_kaizen_project(
    project_id: int,
    actor: Annotated[User, Depends(require_permission("kaizen.approve"))],
    db: Annotated[Session, Depends(get_db)],
) -> KaizenProject:
    proj = db.get(KaizenProject, project_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")

    proj.status = "COMPLETED"
    proj.approved_by = actor.full_name
    proj.approved_at = datetime.now(UTC)
    if proj.end_date is None:
        proj.end_date = date.today()

    record_audit_log(
        db,
        entity_type="KAIZEN_PROJECT",
        entity_id=proj.id,
        action="APPROVE_PROJECT",
        actor=actor,
        after_json={
            "code": proj.code,
            "status": proj.status,
            "approved_by": proj.approved_by,
        },
    )
    db.commit()
    return get_kaizen_project(proj.id, actor, db)


@router.delete("/kaizen/projects/{project_id}", status_code=status.HTTP_200_OK)
def delete_kaizen_project(
    project_id: int,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    proj = db.scalar(
        select(KaizenProject)
        .options(selectinload(KaizenProject.reports))
        .where(KaizenProject.id == project_id)
    )
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")
    _ensure_project_not_locked(db, actor, proj)
    code = proj.code
    linked_kb = db.scalar(
        select(KnowledgeEntry).where(KnowledgeEntry.doc_code == f"KAIZEN-{code}")
    )
    if linked_kb is not None:
        linked_kb.sync_status = "OBSOLETE"

    for rep in proj.reports or []:
        if rep.kb_entry_id:
            rep_kb = db.get(KnowledgeEntry, rep.kb_entry_id)
            if rep_kb is not None:
                rep_kb.sync_status = "OBSOLETE"

    record_audit_log(
        db,
        entity_type="KAIZEN_PROJECT",
        entity_id=proj.id,
        action="DELETE",
        actor=actor,
        before_json={"code": code, "name": proj.name},
    )
    db.delete(proj)
    db.commit()
    return {"deleted": True, "code": code}


@router.post(
    "/kaizen/projects/{project_id}/tasks",
    response_model=KaizenTaskOut,
    status_code=status.HTTP_201_CREATED,
)
def create_kaizen_task(
    project_id: int,
    payload: KaizenTaskIn,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> KaizenTask:
    proj = db.scalar(
        select(KaizenProject)
        .options(selectinload(KaizenProject.tasks))
        .where(KaizenProject.id == project_id)
    )
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")
    _ensure_project_not_locked(db, actor, proj)
    if not payload.title or not payload.title.strip():
        raise HTTPException(status_code=400, detail="Tên công việc (task) không được để trống.")

    next_order = max((t.task_order for t in proj.tasks), default=0) + 1
    task = KaizenTask(
        kaizen_project_id=proj.id,
        task_order=payload.task_order or next_order,
        title=payload.title.strip(),
        assignee_name=(payload.assignee_name or "").strip() or None,
        due_date=payload.due_date,
        status=_normalize_task_status(payload.status),
        note=(payload.note or "").strip() or None,
        created_by=actor.email,
    )
    db.add(task)
    record_audit_log(
        db,
        entity_type="KAIZEN_TASK",
        entity_id=proj.id,
        action="CREATE_TASK",
        actor=actor,
        after_json={"title": task.title, "status": task.status, "project_code": proj.code},
    )
    db.commit()
    db.refresh(task)
    return task


@router.patch(
    "/kaizen/projects/{project_id}/tasks/{task_id}",
    response_model=KaizenTaskOut,
)
def update_kaizen_task(
    project_id: int,
    task_id: int,
    payload: KaizenTaskUpdate,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> KaizenTask:
    _ensure_project_not_locked(db, actor, db.get(KaizenProject, project_id))
    task = db.scalar(
        select(KaizenTask).where(
            KaizenTask.id == task_id,
            KaizenTask.kaizen_project_id == project_id,
        )
    )
    if task is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy công việc trong dự án.")

    data = payload.model_dump(exclude_unset=True)
    if "title" in data and data["title"] is not None:
        cleaned = data["title"].strip()
        if not cleaned:
            raise HTTPException(status_code=400, detail="Tên công việc không được để trống.")
        task.title = cleaned
    if "assignee_name" in data:
        task.assignee_name = (data["assignee_name"] or "").strip() or None
    if "due_date" in data:
        task.due_date = data["due_date"]
    if "status" in data and data["status"] is not None:
        task.status = _normalize_task_status(data["status"])
    if "note" in data:
        task.note = (data["note"] or "").strip() or None
    if "task_order" in data and data["task_order"] is not None:
        task.task_order = int(data["task_order"])

    record_audit_log(
        db,
        entity_type="KAIZEN_TASK",
        entity_id=task.id,
        action="UPDATE_TASK",
        actor=actor,
        after_json={"title": task.title, "status": task.status},
    )
    db.commit()
    db.refresh(task)
    return task


@router.delete(
    "/kaizen/projects/{project_id}/tasks/{task_id}",
    status_code=status.HTTP_200_OK,
)
def delete_kaizen_task(
    project_id: int,
    task_id: int,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, bool]:
    _ensure_project_not_locked(db, actor, db.get(KaizenProject, project_id))
    task = db.scalar(
        select(KaizenTask).where(
            KaizenTask.id == task_id,
            KaizenTask.kaizen_project_id == project_id,
        )
    )
    if task is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy công việc trong dự án.")
    record_audit_log(
        db,
        entity_type="KAIZEN_TASK",
        entity_id=task.id,
        action="DELETE_TASK",
        actor=actor,
        before_json={"title": task.title},
    )
    db.delete(task)
    db.commit()
    return {"deleted": True}


@router.post(
    "/kaizen/projects/{project_id}/trials",
    response_model=TrialSampleOut,
    status_code=status.HTTP_201_CREATED,
)
def add_kaizen_trial_log(
    project_id: int,
    payload: TrialSampleIn,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> TrialSample:
    proj = db.scalar(
        select(KaizenProject)
        .options(selectinload(KaizenProject.samples))
        .where(KaizenProject.id == project_id)
    )
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")
    _ensure_project_not_locked(db, actor, proj)

    next_order = (max((s.sample_order for s in proj.samples), default=0)) + 1
    outcome, is_best, is_col = _normalize_outcome_and_best(payload)
    ts = TrialSample(
        kaizen_project_id=proj.id,
        sample_order=payload.sample_order if payload.sample_order > 1 else next_order,
        sample_code=payload.sample_code.strip() or f"Đợt {next_order}",
        trial_date=payload.trial_date or date.today(),
        change_summary=payload.change_summary,
        outcome_status=outcome,
        custom_params_json=payload.custom_params_json,
        pour_temp_c=payload.pour_temp_c,
        vacuum_summary_text=payload.vacuum_summary_text,
        pour_speed_kgs=payload.pour_speed_kgs,
        is_collapsed=is_col,
        collapse_second=payload.collapse_second,
        is_best_sample=is_best,
        result_summary=payload.result_summary,
        created_by=actor.email,
    )
    db.add(ts)
    db.flush()
    for pt in payload.pressure_points:
        db.add(
            PressurePoint(
                trial_sample_id=ts.id,
                second_mark=pt.second_mark,
                vacuum_load_kgcm2=abs(pt.vacuum_load_kgcm2),
                event_label=pt.event_label,
            )
        )
    db.commit()
    loaded = db.scalar(
        select(TrialSample)
        .options(selectinload(TrialSample.pressure_points))
        .where(TrialSample.id == ts.id)
    )
    return loaded or ts


@router.put(
    "/kaizen/projects/{project_id}/trials/{trial_id}",
    response_model=TrialSampleOut,
)
def update_kaizen_trial_log(
    project_id: int,
    trial_id: int,
    payload: TrialSampleIn,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> TrialSample:
    _ensure_project_not_locked(db, actor, db.get(KaizenProject, project_id))
    ts = db.scalar(
        select(TrialSample)
        .options(selectinload(TrialSample.pressure_points))
        .where(
            TrialSample.id == trial_id, TrialSample.kaizen_project_id == project_id
        )
    )
    if ts is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đợt thử nghiệm.")

    outcome, is_best, is_col = _normalize_outcome_and_best(payload)
    ts.sample_code = payload.sample_code.strip() or ts.sample_code
    ts.trial_date = payload.trial_date
    ts.change_summary = payload.change_summary
    ts.outcome_status = outcome
    ts.custom_params_json = payload.custom_params_json
    ts.is_best_sample = is_best
    ts.is_collapsed = is_col
    ts.pour_temp_c = payload.pour_temp_c
    ts.vacuum_summary_text = payload.vacuum_summary_text
    ts.pour_speed_kgs = payload.pour_speed_kgs
    ts.collapse_second = payload.collapse_second
    ts.result_summary = payload.result_summary
    if payload.pressure_points is not None:
        ts.pressure_points.clear()
        db.flush()
        for pt in payload.pressure_points:
            ts.pressure_points.append(
                PressurePoint(
                    trial_sample_id=ts.id,
                    second_mark=pt.second_mark,
                    vacuum_load_kgcm2=abs(pt.vacuum_load_kgcm2),
                    event_label=pt.event_label,
                )
            )
    db.commit()
    loaded = db.scalar(
        select(TrialSample)
        .options(selectinload(TrialSample.pressure_points))
        .where(TrialSample.id == ts.id)
    )
    return loaded or ts


@router.delete(
    "/kaizen/projects/{project_id}/trials/{trial_id}",
    status_code=status.HTTP_200_OK,
)
def delete_kaizen_trial_log(
    project_id: int,
    trial_id: int,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, bool]:
    _ensure_project_not_locked(db, actor, db.get(KaizenProject, project_id))
    ts = db.scalar(
        select(TrialSample).where(
            TrialSample.id == trial_id, TrialSample.kaizen_project_id == project_id
        )
    )
    if ts is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đợt thử nghiệm.")
    db.delete(ts)
    db.commit()
    return {"deleted": True}


def _load_enriched_report(db: Session, report_id: int) -> KaizenReportDocument:
    rep = db.scalar(
        select(KaizenReportDocument)
        .options(
            selectinload(KaizenReportDocument.project),
            selectinload(KaizenReportDocument.kb_entry),
        )
        .where(KaizenReportDocument.id == report_id)
    )
    if rep is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy báo cáo dự án.")
    return _enrich_report_doc(rep)


async def _process_optional_report_file(
    *,
    db: Session,
    drive_adapter: DriveAdapter,
    proj: KaizenProject,
    file: UploadFile | None,
    actor_email: str,
) -> dict[str, Any] | None:
    if file is None or not (file.filename or "").strip():
        return None
    fname = (file.filename or "bao_cao_cai_tien.pdf").strip()
    try:
        _assert_not_confidential_contract(fname)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Tệp tải lên đang rỗng.")

    guessed_mime, _ = mimetypes.guess_type(fname)
    mime_type = file.content_type or guessed_mime or "application/octet-stream"
    if mime_type == "application/octet-stream" and guessed_mime:
        mime_type = guessed_mime

    stored = drive_adapter.save_project_file(
        project_code=proj.code,
        project_folder_ref=proj.drive_folder_ref,
        original_filename=fname,
        content=raw_bytes,
        mime_type=mime_type,
    )
    extracted_md, ext_status = extract_text_universal(
        db, filename=fname, raw_bytes=raw_bytes, actor_email=actor_email
    )
    return {
        "original_filename": fname,
        "mime_type": mime_type,
        "size_bytes": stored.size_bytes,
        "drive_backend": stored.backend,
        "drive_file_ref": stored.drive_file_ref,
        "drive_web_link": stored.drive_web_link,
        "extracted_markdown": extracted_md,
        "extraction_status": ext_status,
    }


@router.get("/kaizen/reports", response_model=list[KaizenReportDocumentOut])
def list_kaizen_reports(
    _: Annotated[User, Depends(require_permission("kaizen.view"))],
    db: Annotated[Session, Depends(get_db)],
    kaizen_project_id: int | None = None,
    project_id: int | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    vector_status: str | None = None,
) -> list[KaizenReportDocument]:
    stmt = (
        select(KaizenReportDocument)
        .options(
            selectinload(KaizenReportDocument.project),
            selectinload(KaizenReportDocument.kb_entry),
        )
        .order_by(KaizenReportDocument.id.desc())
    )
    eff_proj_id = kaizen_project_id if kaizen_project_id is not None else project_id
    if eff_proj_id is not None:
        stmt = stmt.where(KaizenReportDocument.kaizen_project_id == eff_proj_id)
    if status_filter:
        stmt = stmt.where(KaizenReportDocument.status == status_filter.strip().upper())
    if vector_status:
        vs = vector_status.strip().upper()
        if vs == "VECTORIZED":
            stmt = stmt.where(KaizenReportDocument.kb_entry_id.is_not(None))
        elif vs == "NOT_VECTORIZED":
            stmt = stmt.where(KaizenReportDocument.kb_entry_id.is_(None))

    reps = list(db.scalars(stmt).all())
    return [_enrich_report_doc(r) for r in reps]


@router.post(
    "/kaizen/reports",
    response_model=KaizenReportDocumentOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_kaizen_report_form(
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
    kaizen_project_id: int = Form(...),
    title: str = Form(...),
    report_content: str = Form(""),
    file: UploadFile | None = File(None),
) -> KaizenReportDocument:
    proj = db.get(KaizenProject, kaizen_project_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")
    cleaned_title = (title or "").strip()
    if not cleaned_title:
        raise HTTPException(status_code=400, detail="Tiêu đề báo cáo là trường bắt buộc.")

    cleaned_content = (report_content or "").strip()
    file_meta = await _process_optional_report_file(
        db=db,
        drive_adapter=drive_adapter,
        proj=proj,
        file=file,
        actor_email=actor.email,
    )
    if not cleaned_content and file_meta is None:
        raise HTTPException(
            status_code=400,
            detail="Vui lòng nhập nội dung báo cáo hoặc đính kèm tệp tài liệu.",
        )

    rep = KaizenReportDocument(
        kaizen_project_id=proj.id,
        title=cleaned_title,
        report_content=cleaned_content,
        original_filename=file_meta["original_filename"] if file_meta else None,
        mime_type=file_meta["mime_type"] if file_meta else None,
        size_bytes=file_meta["size_bytes"] if file_meta else 0,
        drive_backend=file_meta["drive_backend"] if file_meta else None,
        drive_file_ref=file_meta["drive_file_ref"] if file_meta else None,
        drive_web_link=file_meta["drive_web_link"] if file_meta else None,
        extracted_markdown=file_meta["extracted_markdown"] if file_meta else "",
        extraction_status=file_meta["extraction_status"] if file_meta else "READY",
        status="PENDING_APPROVAL",
        created_by=actor.email,
    )
    db.add(rep)
    db.flush()
    record_audit_log(
        db,
        entity_type="KAIZEN_REPORT",
        entity_id=rep.id,
        action="CREATE_REPORT",
        actor=actor,
        after_json={
            "title": rep.title,
            "project_code": proj.code,
            "filename": rep.original_filename,
            "status": rep.status,
        },
    )
    db.commit()
    return _load_enriched_report(db, rep.id)


@router.put(
    "/kaizen/reports/{report_id}",
    response_model=KaizenReportDocumentOut,
)
async def update_kaizen_report_form(
    report_id: int,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
    title: str = Form(...),
    report_content: str = Form(""),
    kaizen_project_id: int | None = Form(None),
    update_kb: bool = Form(False),
    file: UploadFile | None = File(None),
) -> KaizenReportDocument:
    rep = db.get(KaizenReportDocument, report_id)
    _require_kb_curate_for_vectorize(db, actor, update_kb)
    if rep is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy báo cáo dự án.")
    _ensure_report_not_locked(db, actor, rep)

    cleaned_title = (title or "").strip()
    if not cleaned_title:
        raise HTTPException(status_code=400, detail="Tiêu đề báo cáo là trường bắt buộc.")

    target_proj_id = kaizen_project_id or rep.kaizen_project_id
    proj = db.get(KaizenProject, target_proj_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")

    file_meta = await _process_optional_report_file(
        db=db,
        drive_adapter=drive_adapter,
        proj=proj,
        file=file,
        actor_email=actor.email,
    )
    cleaned_content = (report_content or "").strip()
    has_existing_file = bool(rep.original_filename or rep.drive_file_ref)
    if not cleaned_content and file_meta is None and not has_existing_file:
        raise HTTPException(
            status_code=400,
            detail="Vui lòng nhập nội dung báo cáo hoặc đính kèm tệp tài liệu.",
        )

    rep.kaizen_project_id = proj.id
    rep.title = cleaned_title
    rep.report_content = cleaned_content
    if file_meta is not None:
        rep.original_filename = file_meta["original_filename"]
        rep.mime_type = file_meta["mime_type"]
        rep.size_bytes = file_meta["size_bytes"]
        rep.drive_backend = file_meta["drive_backend"]
        rep.drive_file_ref = file_meta["drive_file_ref"]
        rep.drive_web_link = file_meta["drive_web_link"]
        rep.extracted_markdown = file_meta["extracted_markdown"]
        rep.extraction_status = file_meta["extraction_status"]

    db.flush()

    if update_kb:
        if rep.status != "COMPLETED":
            raise HTTPException(
                status_code=400,
                detail="Báo cáo phải được phê duyệt Hoàn thành trước khi cập nhật Kho Tri Thức.",
            )
        proj_loaded = db.scalar(
            select(KaizenProject)
            .options(*_kaizen_query_options())
            .where(KaizenProject.id == proj.id)
        )
        if proj_loaded is not None:
            vectorize_kaizen_report_to_kb(
                db, report=rep, project=proj_loaded, actor_email=actor.email
            )

    record_audit_log(
        db,
        entity_type="KAIZEN_REPORT",
        entity_id=rep.id,
        action="UPDATE_REPORT",
        actor=actor,
        after_json={
            "title": rep.title,
            "status": rep.status,
            "kb_entry_id": rep.kb_entry_id,
            "update_kb": update_kb,
        },
    )
    db.commit()
    return _load_enriched_report(db, rep.id)


@router.post(
    "/kaizen/reports/{report_id}/approve",
    response_model=KaizenReportDocumentOut,
)
def approve_kaizen_report(
    report_id: int,
    actor: Annotated[User, Depends(require_permission("kaizen.approve"))],
    db: Annotated[Session, Depends(get_db)],
) -> KaizenReportDocument:
    rep = db.get(KaizenReportDocument, report_id)
    if rep is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy báo cáo dự án.")

    rep.status = "COMPLETED"
    rep.approved_by = actor.full_name
    rep.approved_at = datetime.now(UTC)

    record_audit_log(
        db,
        entity_type="KAIZEN_REPORT",
        entity_id=rep.id,
        action="APPROVE_REPORT",
        actor=actor,
        after_json={
            "title": rep.title,
            "status": rep.status,
            "approved_by": rep.approved_by,
        },
    )
    db.commit()
    return _load_enriched_report(db, rep.id)


@router.post(
    "/kaizen/reports/{report_id}/vectorize",
    response_model=KaizenReportDocumentOut,
)
def vectorize_kaizen_report_endpoint(
    report_id: int,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> KaizenReportDocument:
    rep = db.get(KaizenReportDocument, report_id)
    if rep is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy báo cáo dự án.")
    if rep.status != "COMPLETED":
        raise HTTPException(
            status_code=400,
            detail="Báo cáo phải được phê duyệt sang trạng thái Hoàn thành trước khi Vector hóa vào Kho Tri Thức.",
        )

    proj = db.scalar(
        select(KaizenProject)
        .options(*_kaizen_query_options())
        .where(KaizenProject.id == rep.kaizen_project_id)
    )
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")

    entry = vectorize_kaizen_report_to_kb(
        db, report=rep, project=proj, actor_email=actor.email
    )
    record_audit_log(
        db,
        entity_type="KAIZEN_REPORT",
        entity_id=rep.id,
        action="VECTORIZE_REPORT_TO_KB",
        actor=actor,
        after_json={
            "kb_entry_id": entry.id,
            "doc_code": entry.doc_code,
            "sync_status": entry.sync_status,
            "embedding_model": entry.embedding_model,
        },
    )
    db.commit()
    return _load_enriched_report(db, rep.id)


@router.post(
    "/kaizen/projects/{project_id}/reports/upload",
    response_model=KaizenReportDocumentOut,
    status_code=status.HTTP_201_CREATED,
)
async def upload_kaizen_project_report(
    project_id: int,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
    file: UploadFile = File(...),
    title: str = Form(""),
    report_content: str = Form(""),
    trial_sample_id: int | None = Form(None),
) -> KaizenReportDocument:
    proj = db.get(KaizenProject, project_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")

    file_meta = await _process_optional_report_file(
        db=db,
        drive_adapter=drive_adapter,
        proj=proj,
        file=file,
        actor_email=actor.email,
    )
    if file_meta is None:
        raise HTTPException(status_code=400, detail="Tệp tải lên đang rỗng.")

    valid_trial_id: int | None = None
    if trial_sample_id:
        ts = db.get(TrialSample, trial_sample_id)
        if ts and ts.kaizen_project_id == proj.id:
            valid_trial_id = ts.id

    fname = file_meta["original_filename"]
    rep = KaizenReportDocument(
        kaizen_project_id=proj.id,
        trial_sample_id=valid_trial_id,
        title=title.strip() or fname,
        report_content=(report_content or "").strip(),
        original_filename=fname,
        mime_type=file_meta["mime_type"],
        size_bytes=file_meta["size_bytes"],
        drive_backend=file_meta["drive_backend"],
        drive_file_ref=file_meta["drive_file_ref"],
        drive_web_link=file_meta["drive_web_link"],
        extracted_markdown=file_meta["extracted_markdown"],
        extraction_status=file_meta["extraction_status"],
        status="PENDING_APPROVAL",
        created_by=actor.email,
    )
    db.add(rep)
    db.flush()
    record_audit_log(
        db,
        entity_type="KAIZEN_REPORT",
        entity_id=rep.id,
        action="UPLOAD_REPORT",
        actor=actor,
        after_json={"filename": fname, "project_code": proj.code},
    )
    db.commit()
    return _load_enriched_report(db, rep.id)


@router.post("/kaizen/projects/{project_id}/sync-drive")
def sync_kaizen_project_drive_reports(
    project_id: int,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    proj = db.get(KaizenProject, project_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")
    if not proj.drive_folder_ref:
        raise HTTPException(
            status_code=400,
            detail="Dự án này chưa gắn đường dẫn Folder Google Drive để đồng bộ.",
        )

    files = drive_adapter.list_project_report_files(proj.drive_folder_ref)
    synced_count = 0
    for item in files:
        f_ref = str(item["file_ref"])
        orig_name = str(item["name"])
        orig_mime = str(item.get("mime_type") or "")
        raw_bytes, eff_name, eff_mime = drive_adapter.read_project_file_bytes(
            f_ref, original_filename=orig_name, mime_type=orig_mime
        )
        guessed_mime, _ = mimetypes.guess_type(eff_name)
        final_mime = (
            guessed_mime
            if eff_mime in ("", "application/octet-stream") and guessed_mime
            else (eff_mime or "application/octet-stream")
        )
        extracted_md, ext_status = extract_text_universal(
            db, filename=eff_name, raw_bytes=raw_bytes, actor_email=actor.email
        )
        sub = str(item.get("subfolder") or "").strip()
        disp_title = f"[{sub}] {orig_name}" if sub else orig_name

        existing = db.scalar(
            select(KaizenReportDocument).where(
                KaizenReportDocument.kaizen_project_id == proj.id,
                KaizenReportDocument.drive_file_ref == f_ref,
            )
        )
        if existing is not None:
            if existing.status == "COMPLETED":
                continue  # báo cáo đã duyệt: không ghi đè bằng tệp mới trên Drive
            existing.title = disp_title
            existing.original_filename = eff_name
            existing.mime_type = final_mime
            existing.size_bytes = len(raw_bytes)
            existing.drive_web_link = item.get("web_link") or existing.drive_web_link
            existing.extracted_markdown = extracted_md
            existing.extraction_status = ext_status
        else:
            db.add(
                KaizenReportDocument(
                    kaizen_project_id=proj.id,
                    title=disp_title,
                    original_filename=eff_name,
                    mime_type=final_mime,
                    size_bytes=len(raw_bytes),
                    drive_backend=drive_adapter.backend_name,
                    drive_file_ref=f_ref,
                    drive_web_link=item.get("web_link"),
                    extracted_markdown=extracted_md,
                    extraction_status=ext_status,
                    status="PENDING_APPROVAL",
                    created_by=actor.email,
                )
            )
        synced_count += 1

    record_audit_log(
        db,
        entity_type="KAIZEN_PROJECT",
        entity_id=proj.id,
        action="SYNC_DRIVE_REPORTS",
        actor=actor,
        after_json={"synced_count": synced_count, "folder_ref": proj.drive_folder_ref},
    )
    db.commit()
    return {
        "synced_count": synced_count,
        "project": KaizenProjectOut.model_validate(
            get_kaizen_project(proj.id, actor, db)
        ).model_dump(mode="json"),
    }


@router.get("/kaizen/reports/{report_id}/content")
def stream_kaizen_report_content(
    report_id: int,
    _: Annotated[User, Depends(require_permission("kaizen.view"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> Response:
    rep = db.get(KaizenReportDocument, report_id)
    if rep is None or not rep.drive_file_ref:
        raise HTTPException(status_code=404, detail="Không tìm thấy tệp báo cáo dự án.")

    reader: DriveAdapter = (
        LocalSandboxDriveAdapter(settings.resolved_sandbox_root)
        if rep.drive_backend == "local_sandbox"
        and drive_adapter.backend_name != "local_sandbox"
        else drive_adapter
    )
    try:
        data, eff_name, eff_mime = reader.read_project_file_bytes(
            rep.drive_file_ref,
            original_filename=rep.original_filename,
            mime_type=rep.mime_type,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=404, detail=f"Không thể đọc tệp báo cáo: {exc}"
        ) from exc

    guessed_mime, _ = mimetypes.guess_type(eff_name)
    media_type = (
        guessed_mime
        if eff_mime in ("", "application/octet-stream") and guessed_mime
        else (eff_mime or rep.mime_type or "application/octet-stream")
    )
    encoded_name = quote(eff_name)
    return Response(
        content=data,
        media_type=media_type,
        headers={
            "Content-Disposition": f"inline; filename*=UTF-8''{encoded_name}",
        },
    )


@router.delete("/kaizen/reports/{report_id}", status_code=status.HTTP_200_OK)
def delete_kaizen_report(
    report_id: int,
    actor: Annotated[User, Depends(require_permission("kaizen.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, bool]:
    rep = db.get(KaizenReportDocument, report_id)
    if rep is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy báo cáo dự án.")
    _ensure_report_not_locked(db, actor, rep)
    if rep.kb_entry_id:
        linked_kb = db.get(KnowledgeEntry, rep.kb_entry_id)
        if linked_kb is not None:
            linked_kb.sync_status = "OBSOLETE"
    record_audit_log(
        db,
        entity_type="KAIZEN_REPORT",
        entity_id=rep.id,
        action="DELETE_REPORT",
        actor=actor,
        before_json={"title": rep.title, "filename": rep.original_filename},
    )
    db.delete(rep)
    db.commit()
    return {"deleted": True}


@router.post(
    "/kaizen/projects/{project_id}/vectorize",
    response_model=KnowledgeEntryOut,
)
def vectorize_kaizen_project_endpoint(
    project_id: int,
    actor: Annotated[User, Depends(require_permission("kb.curate"))],
    db: Annotated[Session, Depends(get_db)],
) -> KnowledgeEntry:
    proj = db.scalar(
        select(KaizenProject)
        .options(*_kaizen_query_options())
        .where(KaizenProject.id == project_id)
    )
    if proj is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Dự án cải tiến.")

    entry = vectorize_kaizen_project_to_kb(db, project=proj, actor_email=actor.email)
    record_audit_log(
        db,
        entity_type="KAIZEN_PROJECT",
        entity_id=proj.id,
        action="VECTORIZE_TO_KB",
        actor=actor,
        after_json={
            "kb_entry_id": entry.id,
            "doc_code": entry.doc_code,
            "sync_status": entry.sync_status,
            "embedding_model": entry.embedding_model,
        },
    )
    db.commit()
    db.refresh(entry)
    return entry
