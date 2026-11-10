from __future__ import annotations

import base64
from datetime import UTC, datetime
import json
import math
import os
import re
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AiProviderConfig, AiUsageLog

LOCAL_EMBEDDING_TAG = "local-ngram-v1"

# Bảng giá tham khảo trên 1 triệu token (USD) phục vụ ghi sổ & chặn trần ngân sách
PRICING_PER_1M_TOKENS: dict[str, tuple[float, float]] = {
    "gemini-2.5-flash": (0.30, 2.50),
    "gemini-2.0-flash": (0.15, 0.60),
    "gemini-2.5-pro": (1.25, 10.00),
    "gpt-4o": (2.50, 10.00),
    "gpt-4o-mini": (0.15, 0.60),
    "text-embedding-3-small": (0.02, 0.0),
    "text-embedding-3-large": (0.13, 0.0),
    "gemini-embedding-001": (0.02, 0.0),
}


def mask_api_key(raw_key: str | None) -> str | None:
    if not raw_key or not raw_key.strip():
        return None
    s = raw_key.strip()
    if len(s) <= 8:
        return "****"
    return f"{s[:4]}...{s[-4:]}"


def current_ym() -> str:
    return datetime.now(UTC).strftime("%Y-%m")


def get_or_create_ai_config(db: Session) -> AiProviderConfig:
    cfg = db.scalar(
        select(AiProviderConfig).where(AiProviderConfig.singleton_key == "DEFAULT")
    )
    ym = current_ym()
    if cfg is None:
        cfg = AiProviderConfig(
            singleton_key="DEFAULT",
            ocr_model="gemini-2.5-flash",
            embedding_model="text-embedding-3-small",
            primary_chat_model="gemini-2.5-flash",
            debate_challenger_model="gemini-2.5-pro",
            monthly_cost_usd=0.0,
            monthly_budget_limit_usd=300.0,
            warn_threshold_usd=200.0,
            flash_only_threshold_usd=270.0,
            current_billing_month=ym,
        )
        db.add(cfg)
        db.flush()
    elif cfg.current_billing_month != ym:
        cfg.current_billing_month = ym
        cfg.monthly_cost_usd = 0.0
        db.flush()
    return cfg


def resolve_openai_key(cfg: AiProviderConfig) -> str | None:
    val = (cfg.openai_api_key or os.getenv("OPENAI_API_KEY") or "").strip()
    return val or None


def resolve_gemini_key(cfg: AiProviderConfig) -> str | None:
    val = (cfg.gemini_api_key or os.getenv("GEMINI_API_KEY") or "").strip()
    return val or None


def evaluate_budget_tier(cfg: AiProviderConfig) -> str:
    """
    Trả về trạng thái ngân sách AI hiện tại:
    - LOCAL_ONLY: Chưa cấu hình API key -> chạy 100% cục bộ an toàn
    - BLOCKED_CAP: Chạm/vượt trần monthly_budget_limit_usd (300 USD) -> khóa gọi API ngoài
    - FLASH_ONLY: Vượt ngưỡng flash_only_threshold_usd (270 USD) -> chỉ cho phép model rẻ Flash
    - WARNING: Vượt ngưỡng warn_threshold_usd (200 USD) -> cảnh báo
    - OK: Dưới ngưỡng cảnh báo
    """
    has_any_key = bool(resolve_openai_key(cfg) or resolve_gemini_key(cfg))
    if not has_any_key:
        return "LOCAL_ONLY"
    if cfg.monthly_cost_usd >= cfg.monthly_budget_limit_usd:
        return "BLOCKED_CAP"
    if cfg.monthly_cost_usd >= cfg.flash_only_threshold_usd:
        return "FLASH_ONLY"
    if cfg.monthly_cost_usd >= cfg.warn_threshold_usd:
        return "WARNING"
    return "OK"


def resolve_active_embedding_model_tag(cfg: AiProviderConfig) -> str:
    tier = evaluate_budget_tier(cfg)
    if tier in ("LOCAL_ONLY", "BLOCKED_CAP"):
        return LOCAL_EMBEDDING_TAG
    oai_key = resolve_openai_key(cfg)
    gem_key = resolve_gemini_key(cfg)
    emb_name = (cfg.embedding_model or "").strip()
    if oai_key and emb_name.startswith("text-embedding"):
        return f"openai:{emb_name}"
    if gem_key:
        return "gemini:gemini-embedding-001"
    if oai_key:
        return "openai:text-embedding-3-small"
    return LOCAL_EMBEDDING_TAG


def estimate_cost_usd(model_name: str, input_tokens: int, output_tokens: int = 0) -> float:
    in_rate, out_rate = PRICING_PER_1M_TOKENS.get(model_name, (0.50, 2.50))
    cost = (max(input_tokens, 0) * in_rate + max(output_tokens, 0) * out_rate) / 1_000_000.0
    return round(cost, 6)


def record_ai_usage(
    db: Session,
    cfg: AiProviderConfig,
    *,
    operation_type: str,
    provider: str,
    model_name: str,
    input_tokens: int,
    output_tokens: int = 0,
    cost_usd: float | None = None,
    status_note: str | None = None,
    actor_email: str | None = None,
) -> AiUsageLog:
    actual_cost = (
        round(cost_usd, 6)
        if cost_usd is not None
        else estimate_cost_usd(model_name, input_tokens, output_tokens)
    )
    cfg.monthly_cost_usd = round(float(cfg.monthly_cost_usd or 0.0) + actual_cost, 6)
    log_row = AiUsageLog(
        billing_month=cfg.current_billing_month,
        operation_type=operation_type,
        provider=provider,
        model_name=model_name,
        input_tokens=max(input_tokens, 0),
        output_tokens=max(output_tokens, 0),
        cost_usd=actual_cost,
        status_note=status_note,
        actor_email=actor_email,
    )
    db.add(log_row)
    db.flush()
    return log_row


def _l2_normalize_1536(vec: list[float]) -> list[float]:
    if len(vec) > 1536:
        vec = vec[:1536]
    elif len(vec) < 1536:
        vec = vec + [0.0] * (1536 - len(vec))
    norm = math.sqrt(sum(v * v for v in vec))
    if norm > 1e-9:
        return [round(v / norm, 6) for v in vec]
    out = [0.0] * 1536
    out[0] = 1.0
    return out


def try_remote_semantic_embedding_1536(
    db: Session,
    text: str,
    *,
    actor_email: str | None = None,
) -> tuple[list[float], str] | None:
    """
    Gọi API tạo vector ngữ nghĩa 1536 chiều nếu có API key và chưa chạm trần 300 USD.
    Nếu lỗi mạng / chưa có key / vượt trần -> trả None để fallback mượt về bộ băm cục bộ.
    """
    cfg = get_or_create_ai_config(db)
    tier = evaluate_budget_tier(cfg)
    if tier in ("LOCAL_ONLY", "BLOCKED_CAP"):
        return None

    clipped = (text or "").strip()[:16000]
    if not clipped:
        return None
    approx_tokens = max(1, len(clipped) // 4)

    oai_key = resolve_openai_key(cfg)
    gem_key = resolve_gemini_key(cfg)
    emb_model = (cfg.embedding_model or "text-embedding-3-small").strip()

    # 1. OpenAI Embeddings (cấu hình dimensions=1536)
    if oai_key and (emb_model.startswith("text-embedding") or not gem_key):
        model_to_use = (
            emb_model if emb_model.startswith("text-embedding") else "text-embedding-3-small"
        )
        try:
            resp = httpx.post(
                "https://api.openai.com/v1/embeddings",
                headers={"Authorization": f"Bearer {oai_key}"},
                json={
                    "model": model_to_use,
                    "input": clipped,
                    "dimensions": 1536,
                },
                timeout=10.0,
            )
            if resp.status_code == 200:
                body = resp.json()
                raw_vec = body["data"][0]["embedding"]
                used_toks = int(body.get("usage", {}).get("prompt_tokens") or approx_tokens)
                record_ai_usage(
                    db,
                    cfg,
                    operation_type="EMBEDDING",
                    provider="openai",
                    model_name=model_to_use,
                    input_tokens=used_toks,
                    status_note="OK",
                    actor_email=actor_email,
                )
                return _l2_normalize_1536(raw_vec), f"openai:{model_to_use}"
        except Exception:
            pass

    # 2. Google Gemini Embeddings (outputDimensionality=1536)
    if gem_key:
        try:
            url = (
                "https://generativelanguage.googleapis.com/v1beta/models/"
                f"gemini-embedding-001:embedContent?key={gem_key}"
            )
            resp = httpx.post(
                url,
                json={
                    "model": "models/gemini-embedding-001",
                    "content": {"parts": [{"text": clipped}]},
                    "outputDimensionality": 1536,
                },
                timeout=10.0,
            )
            if resp.status_code == 200:
                body = resp.json()
                raw_vec = body["embedding"]["values"]
                record_ai_usage(
                    db,
                    cfg,
                    operation_type="EMBEDDING",
                    provider="google",
                    model_name="gemini-embedding-001",
                    input_tokens=approx_tokens,
                    status_note="OK",
                    actor_email=actor_email,
                )
                return _l2_normalize_1536(raw_vec), "gemini:gemini-embedding-001"
        except Exception:
            pass

    return None


def extract_multimodal_via_gemini_flash(
    db: Session,
    *,
    filename: str,
    mime_type: str,
    raw_bytes: bytes,
    actor_email: str | None = None,
) -> str | None:
    """
    Đọc PDF scan mờ, ảnh chụp sổ tay kỹ thuật hoặc gỡ băng file ghi âm qua Gemini Flash.
    Chặn tự động nếu vượt trần 300 USD hoặc file > 18MB.
    """
    if len(raw_bytes) > 18 * 1024 * 1024:
        return None
    cfg = get_or_create_ai_config(db)
    tier = evaluate_budget_tier(cfg)
    gem_key = resolve_gemini_key(cfg)
    if not gem_key or tier in ("LOCAL_ONLY", "BLOCKED_CAP"):
        return None

    model_name = cfg.ocr_model or "gemini-2.5-flash"
    prompt = (
        "Bạn là chuyên gia số hóa tài liệu xưởng đúc VICO. "
        "Hãy trích xuất ĐẦY ĐỦ, CHÍNH XÁC nội dung tiếng Việt trong tệp đính kèm. "
        "Nếu có bảng thông số kỹ thuật, hãy trình bày nguyên vẹn bằng bảng Markdown (| Cột | ... |). "
        "Nếu tài liệu có nhiều trang, đánh dấu [Trang X] ở đầu mỗi trang. "
        "Nếu là file ghi âm chia sẻ kinh nghiệm xưởng, hãy gỡ băng đầy đủ nguyên văn."
    )
    b64 = base64.b64encode(raw_bytes).decode("ascii")
    try:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model_name}:generateContent?key={gem_key}"
        )
        resp = httpx.post(
            url,
            json={
                "contents": [
                    {
                        "parts": [
                            {"text": prompt},
                            {"inline_data": {"mime_type": mime_type, "data": b64}},
                        ]
                    }
                ],
                "generationConfig": {"temperature": 0.1},
            },
            timeout=35.0,
        )
        if resp.status_code != 200:
            return None
        body = resp.json()
        candidates = body.get("candidates") or []
        if not candidates:
            return None
        parts = candidates[0].get("content", {}).get("parts") or []
        out_txt = "\n".join(p.get("text", "") for p in parts).strip()
        if not out_txt:
            return None
        usage = body.get("usageMetadata") or {}
        in_toks = int(usage.get("promptTokenCount") or max(200, len(raw_bytes) // 800))
        out_toks = int(usage.get("candidatesTokenCount") or max(50, len(out_txt) // 4))
        record_ai_usage(
            db,
            cfg,
            operation_type="OCR_MULTIMODAL",
            provider="google",
            model_name=model_name,
            input_tokens=in_toks,
            output_tokens=out_toks,
            status_note=f"OCR {filename[:60]}",
            actor_email=actor_email,
        )
        return out_txt
    except Exception:
        return None


def _heuristic_rnd_distill(title: str, raw_text: str) -> dict[str, Any]:
    """Bộ bóc tách cục bộ dự phòng khi không bật API ngoài — tách rõ Thử sai vs Thành công."""
    lines = [ln.strip() for ln in (raw_text or "").splitlines() if ln.strip()]
    failed_lines: list[str] = []
    success_lines: list[str] = []
    goal_lines: list[str] = []
    boundary_lines: list[str] = []

    fail_pat = re.compile(
        r"(thất bại|không đạt|bị sập|sập khuôn|loại bỏ|lỗi cao|phương án 1|mẫu hỏng|cấm lặp)",
        re.IGNORECASE,
    )
    ok_pat = re.compile(
        r"(thành công|tối ưu|kết luận|phương án chốt|đạt yêu cầu|áp dụng chính thức|giảm lỗi)",
        re.IGNORECASE,
    )
    goal_pat = re.compile(r"(mục tiêu|vấn đề|bối cảnh|đề tài|hiện trạng)", re.IGNORECASE)
    bound_pat = re.compile(r"(lưu ý|điều kiện|phạm vi|khuyến nghị|giới hạn)", re.IGNORECASE)

    for ln in lines:
        if fail_pat.search(ln):
            failed_lines.append(ln)
        if ok_pat.search(ln):
            success_lines.append(ln)
        if goal_pat.search(ln):
            goal_lines.append(ln)
        if bound_pat.search(ln):
            boundary_lines.append(ln)

    return {
        "problem_and_goal": "\n".join(goal_lines[:4]) or title,
        "scope": "Theo nội dung báo cáo gốc đính kèm",
        "failed_trials": "\n".join(failed_lines[:6])
        or "[Cần người duyệt đối chiếu file gốc và ghi rõ các mẫu thử hỏng / thông số cấm lặp lại]",
        "verified_solution": "\n".join(success_lines[:6])
        or "[Cần người duyệt đối chiếu file gốc và xác nhận bộ thông số chốt thành công]",
        "boundary_conditions": "\n".join(boundary_lines[:4])
        or "Kiểm tra điều kiện thiết bị VICO trước khi áp dụng đại trà.",
        "distilled_by": "local-heuristic",
        "verified_failed_trials": False,
        "verified_solution_confirm": False,
    }


def distill_rnd_report_fields(
    db: Session,
    *,
    title: str,
    raw_text: str,
    actor_email: str | None = None,
) -> dict[str, Any]:
    """
    Tóm tắt báo cáo R&D / Cải tiến về 5 trường chuẩn, tách rạch ròi failed_trials và verified_solution.
    Luôn khởi tạo cờ verified_* = False để bắt buộc người duyệt đối chiếu song song.
    """
    cfg = get_or_create_ai_config(db)
    tier = evaluate_budget_tier(cfg)
    gem_key = resolve_gemini_key(cfg)
    if gem_key and tier not in ("LOCAL_ONLY", "BLOCKED_CAP"):
        model_name = "gemini-2.5-flash"
        prompt = (
            "Bạn là Kỹ sư Trưởng Luyện kim VICO. Hãy đọc báo cáo thí nghiệm/cải tiến dưới đây và "
            "trả về ĐÚNG 1 JSON object có 5 khóa tiếng Việt rõ ràng:\n"
            '- "problem_and_goal": Mục tiêu & vấn đề cần giải quyết\n'
            '- "scope": Công nghệ (LFC/Alfaset/...), mác thép, sản phẩm áp dụng\n'
            '- "failed_trials": CÁC PHƯƠNG ÁN/MẪU THỬ ĐÃ THẤT BẠI kèm thông số gây hỏng (tuyệt đối không nhầm với mẫu đạt)\n'
            '- "verified_solution": PHƯƠNG ÁN THÀNH CÔNG ĐÃ NGHIỆM THU kèm bộ thông số chốt\n'
            '- "boundary_conditions": Điều kiện biên & lưu ý khi áp dụng\n\n'
            f"Tiêu đề: {title}\nNội dung:\n{(raw_text or '')[:24000]}"
        )
        try:
            url = (
                "https://generativelanguage.googleapis.com/v1beta/models/"
                f"{model_name}:generateContent?key={gem_key}"
            )
            resp = httpx.post(
                url,
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {
                        "temperature": 0.1,
                        "responseMimeType": "application/json",
                    },
                },
                timeout=25.0,
            )
            if resp.status_code == 200:
                body = resp.json()
                txt = (
                    body.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                )
                parsed = json.loads(txt)
                usage = body.get("usageMetadata") or {}
                record_ai_usage(
                    db,
                    cfg,
                    operation_type="RND_DISTILL",
                    provider="google",
                    model_name=model_name,
                    input_tokens=int(usage.get("promptTokenCount") or len(prompt) // 4),
                    output_tokens=int(usage.get("candidatesTokenCount") or len(txt) // 4),
                    status_note=f"Distill {title[:50]}",
                    actor_email=actor_email,
                )
                return {
                    "problem_and_goal": str(parsed.get("problem_and_goal") or title),
                    "scope": str(parsed.get("scope") or ""),
                    "failed_trials": str(parsed.get("failed_trials") or ""),
                    "verified_solution": str(parsed.get("verified_solution") or ""),
                    "boundary_conditions": str(parsed.get("boundary_conditions") or ""),
                    "distilled_by": model_name,
                    "verified_failed_trials": False,
                    "verified_solution_confirm": False,
                }
        except Exception:
            pass

    return _heuristic_rnd_distill(title, raw_text)


def generate_grounded_kb_answer(
    db: Session,
    *,
    question: str,
    plant_profile_md: str,
    ontology_matches: list[dict[str, Any]],
    kb_hits: list[dict[str, Any]],
    similar_products: list[dict[str, Any]],
    deep_mode: bool = False,
    actor_email: str | None = None,
) -> dict[str, Any]:
    """
    Trợ lý Tư vấn Kỹ thuật Kho Tri Thức:
    - Luôn đính kèm Hồ sơ nền nhà máy (Tầng 1) + Luật Ontology + Thứ tự ưu tiên nguồn.
    - Nếu vượt 270 USD tự ép về Flash; nếu vượt 300 USD hoặc không có API key / lỗi mạng -> trả về Bản Tổng Hợp Cấu Trúc Nội Bộ (không bao giờ lỗi Web App).
    """
    cfg = get_or_create_ai_config(db)
    tier = evaluate_budget_tier(cfg)

    # Phát hiện sớm khả năng xung đột giữa HDCN và Kinh nghiệm / R&D
    has_hdcn = any(h.get("source_type") in ("HDCN_DOC", "HDCN") for h in kb_hits)
    has_experiential = any(
        h.get("source_type") in ("LESSON_CARD", "RD_EXPERIMENT") for h in kb_hits
    )
    hierarchy_note = (
        "Thứ tự ưu tiên bắt buộc: (1) HDCN hiện hành > (2) SOP/KSCL > "
        "(3) Báo cáo R&D & Ticket đã chốt hiệu quả > (4) Kinh nghiệm cá nhân > (5) Sách tham khảo."
    )

    gem_key = resolve_gemini_key(cfg)
    oai_key = resolve_openai_key(cfg)

    if tier not in ("LOCAL_ONLY", "BLOCKED_CAP") and (gem_key or oai_key):
        # Áp dụng hạ cấp model nếu chạm ngưỡng FLASH_ONLY (270 USD)
        effective_deep = deep_mode and (tier != "FLASH_ONLY")
        system_prompt = (
            "Bạn là Chuyên gia Tư vấn Công nghệ Đúc VICO (LFC & Alfaset).\n"
            f"{hierarchy_note}\n"
            "QUY TẮC BẮT BUỘC:\n"
            "1. Mọi khuyến nghị phải nằm trong GIỚI HẠN VẬT LÝ THIẾT BỊ & THIẾT BỊ ĐO KCS của VICO dưới đây.\n"
            "2. Trích dẫn rõ mã tài liệu / tiêu đề nguồn và số trang (nếu có).\n"
            "3. Nếu Kinh nghiệm cá nhân hoặc R&D khác với HDCN hiện hành, PHẢI NÊU RÕ MÂU THUẪN để đưa ra Họp 15h–17h, tuyệt đối không tự ý khuyên làm trái HDCN.\n"
            "4. Giữ trần độ tin cậy <= 88% trước khi có lô đúc thử đối chứng.\n"
        )
        context_blocks = [
            "=== TẦNG 1: HỒ SƠ NỀN NHÀ MÁY VICO ===",
            plant_profile_md[:4500],
            "\n=== TỪ ĐIỂN & MA TRẬN ONTOLOGY NGÀNH ĐÚC KHỚP CÂU HỎI ===",
            json.dumps(ontology_matches[:3], ensure_ascii=False),
            "\n=== KẾT QUẢ TRA CỨU KHO TRI THỨC (ĐÃ SẮP THEO ĐỘ LIÊN QUAN & THỨ TỰ ƯU TIÊN) ===",
            json.dumps(
                [
                    {
                        "rank_tier": h.get("authority_rank_label"),
                        "source_type": h.get("source_type"),
                        "title": h.get("title"),
                        "doc_code": h.get("doc_code"),
                        "page_label": h.get("page_label"),
                        "excerpt": (h.get("raw_text") or "")[:1500],
                        "structured": h.get("structured_json"),
                    }
                    for h in kb_hits[:6]
                ],
                ensure_ascii=False,
            ),
        ]
        if similar_products:
            context_blocks.append(
                "\n=== MÃ SẢN PHẨM TƯƠNG ĐỒNG ĐỂ HỌC CHÉO ===\n"
                + json.dumps(similar_products[:3], ensure_ascii=False)
            )
        full_user_prompt = "\n".join(context_blocks) + f"\n\nCÂU HỎI: {question}"

        if gem_key:
            model_name = (
                "gemini-2.5-pro"
                if effective_deep
                else (cfg.primary_chat_model if "gemini" in cfg.primary_chat_model else "gemini-2.5-flash")
            )
            try:
                url = (
                    "https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{model_name}:generateContent?key={gem_key}"
                )
                resp = httpx.post(
                    url,
                    json={
                        "systemInstruction": {"parts": [{"text": system_prompt}]},
                        "contents": [{"parts": [{"text": full_user_prompt}]}],
                        "generationConfig": {"temperature": 0.2},
                    },
                    timeout=30.0,
                )
                if resp.status_code == 200:
                    body = resp.json()
                    ans = (
                        body.get("candidates", [{}])[0]
                        .get("content", {})
                        .get("parts", [{}])[0]
                        .get("text", "")
                    ).strip()
                    if ans:
                        usage = body.get("usageMetadata") or {}
                        log_row = record_ai_usage(
                            db,
                            cfg,
                            operation_type="KB_QA_DEEP" if effective_deep else "KB_QA_FLASH",
                            provider="google",
                            model_name=model_name,
                            input_tokens=int(
                                usage.get("promptTokenCount") or len(full_user_prompt) // 4
                            ),
                            output_tokens=int(
                                usage.get("candidatesTokenCount") or len(ans) // 4
                            ),
                            status_note="OK",
                            actor_email=actor_email,
                        )
                        return {
                            "mode": "LLM_API",
                            "model_used": model_name,
                            "budget_tier": evaluate_budget_tier(cfg),
                            "cost_usd": log_row.cost_usd,
                            "hierarchy_rule": hierarchy_note,
                            "conflict_check_required": bool(has_hdcn and has_experiential),
                            "answer_markdown": ans,
                        }
            except Exception:
                pass

        if oai_key:
            model_name = "gpt-4o" if effective_deep else "gpt-4o-mini"
            try:
                resp = httpx.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {oai_key}"},
                    json={
                        "model": model_name,
                        "temperature": 0.2,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": full_user_prompt},
                        ],
                    },
                    timeout=30.0,
                )
                if resp.status_code == 200:
                    body = resp.json()
                    ans = body["choices"][0]["message"]["content"].strip()
                    usage = body.get("usage") or {}
                    log_row = record_ai_usage(
                        db,
                        cfg,
                        operation_type="KB_QA_DEEP" if effective_deep else "KB_QA_FAST",
                        provider="openai",
                        model_name=model_name,
                        input_tokens=int(
                            usage.get("prompt_tokens") or len(full_user_prompt) // 4
                        ),
                        output_tokens=int(usage.get("completion_tokens") or len(ans) // 4),
                        status_note="OK",
                        actor_email=actor_email,
                    )
                    return {
                        "mode": "LLM_API",
                        "model_used": model_name,
                        "budget_tier": evaluate_budget_tier(cfg),
                        "cost_usd": log_row.cost_usd,
                        "hierarchy_rule": hierarchy_note,
                        "conflict_check_required": bool(has_hdcn and has_experiential),
                        "answer_markdown": ans,
                    }
            except Exception:
                pass

    # Chế độ Dự phòng Nội bộ 100% (khi chưa gắn API key, lỗi mạng, hoặc chạm trần 300 USD)
    tier_vn = {
        "LOCAL_ONLY": "Nội bộ",
        "OK": "Hoạt động bình thường",
        "WARNING": "Cảnh báo ngân sách",
        "FLASH_ONLY": "Tiết kiệm Flash",
        "BLOCKED_CAP": "Đã khóa trần",
    }.get(tier, tier)
    md_parts = [
        f"### Tổng hợp Tri thức Nội bộ VICO *(Chế độ `{tier_vn}` — `0 USD`)*",
        f"> **Quy tắc ưu tiên nguồn:** {hierarchy_note}",
    ]
    if has_hdcn and has_experiential:
        md_parts.append(
            "> **Lưu ý kiểm tra xung đột:** Kết quả bên dưới bao gồm cả `HDCN` hiện hành lẫn `Bài học / R&D`. "
            "Nếu thông số thực nghiệm khác `HDCN`, bắt buộc tuân thủ `HDCN` và đưa đề xuất điều chỉnh vào Họp 15h–17h."
        )
    if ontology_matches:
        md_parts.append("\n#### 1. Gợi ý Kiểm tra theo Ma trận Ontology Ngành Đúc VICO")
        for om in ontology_matches[:3]:
            params_str = ", ".join(om.get("linked_process_params", []))
            md_parts.append(
                f"- **{om['canonical_name']}** (*{om['metallurgical_class']}*): "
                f"Ưu tiên kiểm tra `{params_str}`. {om.get('recommended_checks_markdown', '')}"
            )

    md_parts.append("\n#### 2. Trích dẫn Kho Tri Thức (theo thứ tự ưu tiên nguồn)")
    if not kb_hits:
        md_parts.append("- Chưa tìm thấy tài liệu khớp trực tiếp trong Kho Tri Thức.")
    else:
        for idx, h in enumerate(kb_hits[:5], start=1):
            pg = f" · {h['page_label']}" if h.get("page_label") else ""
            excerpt = (h.get("raw_text") or "").strip().replace("\n", " ")[:280]
            md_parts.append(
                f"{idx}. **[{h.get('authority_rank_label', h['source_type'])}]** "
                f"**{h['title']}**{pg} — {excerpt}..."
            )

    if similar_products:
        md_parts.append("\n#### 3. Gợi ý Học chéo từ Mã Sản phẩm Tương đồng")
        for sp in similar_products[:3]:
            md_parts.append(
                f"- **{sp['product_code']} ({sp['product_name']})** — Mác `{sp['steel_grade']}`, "
                f"Điểm tương đồng `{sp['similarity_score']}` ({', '.join(sp['match_reasons'])})"
            )

    return {
        "mode": "LOCAL_FALLBACK",
        "model_used": "local-structured-synthesizer",
        "budget_tier": tier,
        "cost_usd": 0.0,
        "hierarchy_rule": hierarchy_note,
        "conflict_check_required": bool(has_hdcn and has_experiential),
        "answer_markdown": "\n".join(md_parts),
    }
