from __future__ import annotations

from datetime import UTC, datetime, timedelta
import hmac
import statistics
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.models import (
    EdgeDeviceConfig,
    LfcFlask,
    LfcFlaskCluster,
    VacuumBatch,
    VacuumSample,
)
from app.schemas import EdgeDeviceConfigOut, EdgePumpCatalogItem, VacuumBatchIngestIn

KPA_PER_KGCM2 = 98.0665
MAX_PHYSICAL_VACUUM_KGCM2 = 1.033
MAX_POSITIVE_NOISE_KPA = 5.0
VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")


def is_valid_vacuum_reading(kpa: float | None, kgcm2: float | None) -> bool:
    """Loại giá trị vượt ngưỡng vật lý hoặc áp suất dương nhiễu từ PLC Delta khi rút cảm biến."""
    if kpa is None and kgcm2 is None:
        return False
    kpa_val = float(kpa) if kpa is not None else float(kgcm2) * KPA_PER_KGCM2
    kgcm2_val = float(kgcm2) if kgcm2 is not None else float(kpa) / KPA_PER_KGCM2
    return abs(kgcm2_val) <= MAX_PHYSICAL_VACUUM_KGCM2 and kpa_val <= MAX_POSITIVE_NOISE_KPA


def _rolling_median_3(values: list[float]) -> list[float]:
    """Lọc nhiễu gai 1 giây bằng trung vị trượt 3 điểm khi cửa sổ có >= 5 mẫu."""
    n = len(values)
    if n < 5:
        return list(values)
    out: list[float] = []
    for i in range(n):
        if i == 0:
            win = values[0:3]
        elif i == n - 1:
            win = values[n - 3 : n]
        else:
            win = values[i - 1 : i + 2]
        out.append(float(statistics.median(win)))
    return out


def parse_iso_tz(raw: str | datetime | None) -> datetime | None:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo is not None else raw.replace(tzinfo=VN_TZ)
    txt = raw.strip()
    if not txt:
        return None
    if txt.endswith("Z"):
        txt = txt[:-1] + "+00:00"
    dt = datetime.fromisoformat(txt)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=VN_TZ)
    return dt


def mask_secret(val: str | None) -> str:
    s = (val or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "*" * len(s)
    return f"{s[:4]}...{s[-4:]}"


def get_or_create_edge_config(
    db: Session, device_id: str = "MINIPC-DUC1"
) -> EdgeDeviceConfig:
    cfg = db.scalar(
        select(EdgeDeviceConfig).where(EdgeDeviceConfig.device_id == device_id)
    )
    if cfg is None:
        cfg = db.scalar(select(EdgeDeviceConfig).order_by(EdgeDeviceConfig.id.asc()))
    if cfg is None:
        cfg = EdgeDeviceConfig(
            device_id=device_id,
            label="MiniPC Đo Chân Không Đúc 1",
            base_url=(settings.edge_minipc_base_url or "").strip().rstrip("/"),
            api_key=(settings.edge_api_key or "").strip(),
            pumps_json=[
                {"code": 1, "label": "Bơm 1 (Bơm cũ)"},
                {"code": 2, "label": "Bơm 2 (Bơm mới)"},
            ],
            timeout_sec=2.5,
            is_active=True,
        )
        db.add(cfg)
        db.flush()
    return cfg


def serialize_edge_config(cfg: EdgeDeviceConfig) -> EdgeDeviceConfigOut:
    raw_key = (cfg.api_key or "").strip() or (settings.edge_api_key or "").strip()
    raw_tb_pw = (cfg.tb_password or "").strip() or (
        settings.thingsboard_password or ""
    ).strip()
    raw_tb_tok = (cfg.tb_device_access_token or "").strip() or (
        settings.thingsboard_device_access_token or ""
    ).strip()
    tb_url = (
        (cfg.tb_base_url or "").strip() or (settings.thingsboard_base_url or "").strip()
    )
    tb_dev_id = (
        (cfg.tb_device_id or "").strip()
        or (settings.thingsboard_device_id or "").strip()
        or "79c167e0-f089-11f1-932e-8de2b05d79fd"
    )
    tb_dev_name = (
        (cfg.tb_device_name or "").strip()
        or (settings.thingsboard_device_name or "").strip()
        or "DUC01_VACUUM_PUMP"
    )
    tb_user = (
        (cfg.tb_username or "").strip() or (settings.thingsboard_username or "").strip()
    )
    pumps = [
        EdgePumpCatalogItem(code=int(p["code"]), label=str(p["label"]))
        for p in (cfg.pumps_json or [])
        if isinstance(p, dict) and p.get("code") is not None
    ]
    if not pumps:
        pumps = [
            EdgePumpCatalogItem(code=1, label="Bơm 1 (Bơm cũ)"),
            EdgePumpCatalogItem(code=2, label="Bơm 2 (Bơm mới)"),
        ]
    return EdgeDeviceConfigOut(
        id=cfg.id,
        device_id=cfg.device_id,
        label=cfg.label,
        base_url=cfg.base_url or (settings.edge_minipc_base_url or "").strip(),
        has_api_key=bool(raw_key),
        api_key_masked=mask_secret(raw_key),
        pumps=pumps,
        timeout_sec=cfg.timeout_sec,
        is_active=cfg.is_active,
        last_health_at=cfg.last_health_at,
        last_health_json=cfg.last_health_json,
        tb_enabled=bool(cfg.tb_enabled),
        tb_base_url=tb_url,
        tb_device_id=tb_dev_id,
        tb_device_name=tb_dev_name,
        tb_username=tb_user,
        has_tb_password=bool(raw_tb_pw),
        tb_password_masked=mask_secret(raw_tb_pw),
        has_tb_access_token=bool(raw_tb_tok),
        tb_access_token_masked=mask_secret(raw_tb_tok),
        tb_pressure_unit=(cfg.tb_pressure_unit or "auto"),
        tb_last_sync_at=cfg.tb_last_sync_at,
        tb_last_status_json=cfg.tb_last_status_json,
        updated_by=cfg.updated_by,
        updated_at=cfg.updated_at,
    )


def verify_edge_api_key(db: Session, provided_key: str | None) -> bool:
    cfg = get_or_create_edge_config(db)
    expected_keys = [
        k
        for k in ((cfg.api_key or "").strip(), (settings.edge_api_key or "").strip())
        if k
    ]
    if not expected_keys:
        # Cho phép dev local khi chưa đặt khóa, nhưng ngoài môi trường dev bắt buộc phải có khóa
        return settings.app_env.lower() == "development"
    supplied = (provided_key or "").strip()
    if not supplied:
        return False
    return any(hmac.compare_digest(supplied, exp) for exp in expected_keys)


def _resolve_edge_base_url(cfg: EdgeDeviceConfig) -> str:
    return (
        (cfg.base_url or "").strip() or (settings.edge_minipc_base_url or "").strip()
    ).rstrip("/")


def push_plc_metadata_to_edge(
    db: Session,
    *,
    cluster_no: int,
    flask_no: int,
    pump_code: int,
    parallel_flasks: int,
) -> tuple[str, str | None]:
    """Đẩy D200-D203 xuống MiniPC (fail-safe: không bao giờ làm treo thao tác rót)."""
    cfg = get_or_create_edge_config(db)
    base_url = _resolve_edge_base_url(cfg)
    if not cfg.is_active or not base_url:
        return "SKIPPED", "Chưa cấu hình URL MiniPC Edge."

    line_no = 2 if int(pump_code) == 2 else 1
    url = (
        f"{base_url}/api/plc/metadata?line_no=2"
        if line_no == 2
        else f"{base_url}/api/plc/metadata"
    )
    payload = {
        "cluster_no": int(cluster_no),
        "flask_no": int(flask_no),
        "pump_code": int(pump_code),
        "parallel_flasks": int(parallel_flasks),
    }
    timeout = max(0.5, min(float(cfg.timeout_sec or 2.5), 10.0))
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.put(url, json=payload)
        if 200 <= resp.status_code < 300:
            return "SYNCED", None
        return "FAILED", f"MiniPC HTTP {resp.status_code}: {resp.text[:160]}"
    except Exception as exc:
        return "FAILED", f"Không kết nối được MiniPC ({url}): {exc}"


def test_edge_health(
    db: Session, *, base_url_override: str | None = None
) -> dict[str, Any]:
    cfg = get_or_create_edge_config(db)
    base_url = (base_url_override or "").strip().rstrip("/") or _resolve_edge_base_url(
        cfg
    )
    checked_at = datetime.now(UTC)
    if not base_url:
        return {
            "ok": False,
            "base_url": "",
            "status_code": None,
            "message": "Chưa cấu hình MiniPC Base URL (VD: http://192.168.1.50:8010).",
            "health_payload": None,
            "checked_at": checked_at,
        }

    url = f"{base_url}/api/health"
    timeout = max(0.5, min(float(cfg.timeout_sec or 2.5), 10.0))
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(url)
        data: dict[str, Any] | None = None
        try:
            parsed = resp.json()
            if isinstance(parsed, dict):
                data = parsed
        except Exception:
            data = None

        ok = 200 <= resp.status_code < 300 and bool(data is None or data.get("ok", True))
        if ok:
            cfg.last_health_at = checked_at
            cfg.last_health_json = data
            db.flush()
        return {
            "ok": ok,
            "base_url": base_url,
            "status_code": resp.status_code,
            "message": (
                f"Kết nối MiniPC thành công ({url} -> HTTP {resp.status_code})."
                if ok
                else f"MiniPC phản hồi HTTP {resp.status_code}"
            ),
            "health_payload": data,
            "checked_at": checked_at,
        }
    except Exception as exc:
        return {
            "ok": False,
            "base_url": base_url,
            "status_code": None,
            "message": f"Không kết nối được MiniPC ({url}): {exc}",
            "health_payload": None,
            "checked_at": checked_at,
        }


def compute_window_vacuum_stats(
    samples: list[VacuumSample],
    start_at: datetime,
    end_at: datetime,
    *,
    working_threshold_kpa: float = -10.0,
) -> dict[str, Any]:
    """
    Cắt cửa sổ chân không 1 Hz [start_at .. end_at] và trả về độ lớn dương kg/cm²:
    - Ưu tiên p_sand khi phát hiện có cắm cảm biến (giữ cực trị thô để không bỏ sót tụt áp thật).
    - Tự động fallback sang p_source (kèm trung vị trượt 3s nếu >= 5 mẫu) khi rút/lỗi p_sand.
    """
    if not samples:
        return {
            "min_kgcm2": None,
            "max_kgcm2": None,
            "avg_kgcm2": None,
            "matched_count": 0,
            "note": "Mẻ chân không chưa có mẫu 1 Hz.",
            "source": None,
        }

    s_start = start_at if start_at.tzinfo else start_at.replace(tzinfo=VN_TZ)
    s_end = end_at if end_at.tzinfo else end_at.replace(tzinfo=VN_TZ)
    if s_end < s_start:
        s_start, s_end = s_end, s_start

    def _rec_tz(s: VacuumSample) -> datetime:
        return s.recorded_at if s.recorded_at.tzinfo else s.recorded_at.replace(tzinfo=VN_TZ)

    exact = [s for s in samples if s_start <= _rec_tz(s) <= s_end]
    time_note = "Khớp chính xác cửa sổ rót"
    chosen = exact

    if not chosen:
        tol_start = s_start - timedelta(seconds=15)
        tol_end = s_end + timedelta(seconds=15)
        chosen = [s for s in samples if tol_start <= _rec_tz(s) <= tol_end]
        if chosen:
            time_note = "Khớp cửa sổ rót (±15s)"

    if not chosen:
        chosen = [
            s
            for s in samples
            if (
                s.p_sand_kpa is not None
                and is_valid_vacuum_reading(s.p_sand_kpa, s.p_sand_kgcm2)
                and float(s.p_sand_kpa) < working_threshold_kpa
            )
            or (
                s.p_source_kpa is not None
                and is_valid_vacuum_reading(s.p_source_kpa, s.p_source_kgcm2)
                and float(s.p_source_kpa) < working_threshold_kpa
            )
        ]
        if chosen:
            time_note = "Dùng vùng làm việc toàn mẻ (ngoài cửa sổ giờ)"
        else:
            chosen = list(samples)
            time_note = "Dùng toàn bộ mẫu của mẻ (không đạt ngưỡng làm việc)"

    valid_sand: list[tuple[float, float]] = []
    for s in chosen:
        if not is_valid_vacuum_reading(s.p_sand_kpa, s.p_sand_kgcm2):
            continue
        kpa_val = (
            float(s.p_sand_kpa)
            if s.p_sand_kpa is not None
            else float(s.p_sand_kgcm2) * KPA_PER_KGCM2
        )
        kgcm2_val = (
            float(s.p_sand_kgcm2)
            if s.p_sand_kgcm2 is not None
            else float(s.p_sand_kpa) / KPA_PER_KGCM2
        )
        valid_sand.append((kpa_val, abs(kgcm2_val)))

    working_sand_count = sum(1 for kpa, _ in valid_sand if kpa <= working_threshold_kpa)
    min_working_needed = 1 if len(chosen) < 3 else 2

    if working_sand_count >= min_working_needed:
        source: str | None = "P_SAND"
        mags = [mag for _, mag in valid_sand]
        note = f"Đo cát (p_sand) · {time_note}"
    else:
        raw_src_mags: list[float] = []
        for s in chosen:
            if not is_valid_vacuum_reading(s.p_source_kpa, s.p_source_kgcm2):
                continue
            kgcm2_val = (
                float(s.p_source_kgcm2)
                if s.p_source_kgcm2 is not None
                else float(s.p_source_kpa) / KPA_PER_KGCM2
            )
            raw_src_mags.append(abs(kgcm2_val))

        if raw_src_mags:
            source = "P_SOURCE"
            mags = _rolling_median_3(raw_src_mags)
            filter_tag = ", lọc nhiễu 3s" if len(raw_src_mags) >= 5 else ""
            note = f"Đo nguồn (p_source{filter_tag}) · {time_note}"
        elif valid_sand:
            source = "P_SAND"
            mags = [mag for _, mag in valid_sand]
            note = f"Đo cát (p_sand) · {time_note}"
        else:
            return {
                "min_kgcm2": None,
                "max_kgcm2": None,
                "avg_kgcm2": None,
                "matched_count": 0,
                "note": "Không có giá trị áp suất hợp lệ.",
                "source": None,
            }

    return {
        "min_kgcm2": round(min(mags), 3),
        "max_kgcm2": round(max(mags), 3),
        "avg_kgcm2": round(sum(mags) / len(mags), 3),
        "matched_count": len(mags),
        "note": note,
        "source": source,
    }


def _overlap_score(
    a_start: datetime,
    a_end: datetime,
    b_start: datetime,
    b_end: datetime,
) -> float:
    inter = min(a_end, b_end) - max(a_start, b_start)
    if inter.total_seconds() >= 0:
        return 1_000_000.0 + inter.total_seconds()
    return inter.total_seconds()  # negative gap distance


def apply_batch_to_cluster(
    cluster: LfcFlaskCluster, batch: VacuumBatch, samples: list[VacuumSample]
) -> bool:
    if cluster.pour_start_at is None:
        return False
    win_start = cluster.pour_start_at
    win_end = cluster.pour_end_at or win_start
    stats = compute_window_vacuum_stats(
        samples,
        win_start,
        win_end,
        working_threshold_kpa=batch.working_threshold_kpa,
    )
    cluster.vacuum_batch_id = batch.id
    cluster.vacuum_actual_min_kgcm2 = stats["min_kgcm2"]
    cluster.vacuum_actual_max_kgcm2 = stats["max_kgcm2"]
    cluster.vacuum_source = stats["source"]
    cluster.vacuum_avg_kgcm2 = stats["avg_kgcm2"]
    cluster.vacuum_matched_samples = stats["matched_count"]
    cluster.vacuum_match_note = stats["note"]
    return True


def match_vacuum_for_cluster(db: Session, cluster: LfcFlaskCluster) -> bool:
    """Chiều 2: Khi bấm DỪNG chùm, tìm VacuumBatch đã có cùng Số thùng & trùng thời gian."""
    if cluster.pour_start_at is None or cluster.flask is None:
        return False
    win_start = cluster.pour_start_at
    win_end = cluster.pour_end_at or win_start
    low = win_start - timedelta(seconds=120)
    high = win_end + timedelta(seconds=120)

    candidates = list(
        db.scalars(
            select(VacuumBatch)
            .where(
                VacuumBatch.flask_no == cluster.flask.flask_no,
                VacuumBatch.started_at <= high,
            )
            .order_by(VacuumBatch.started_at.desc())
            .limit(20)
        ).all()
    )
    filtered: list[VacuumBatch] = []
    for b in candidates:
        b_end = b.ended_at or (b.started_at + timedelta(seconds=max(1, b.duration_sec)))
        if b_end >= low:
            filtered.append(b)
    if not filtered:
        return False

    expected_pump = int(cluster.pump_code or cluster.flask.pump_code or 1)
    best = max(
        filtered,
        key=lambda b: _overlap_score(
            win_start,
            win_end,
            b.started_at,
            b.ended_at or (b.started_at + timedelta(seconds=max(1, b.duration_sec))),
        )
        + (500_000.0 if int(b.pump_code or 1) == expected_pump else 0.0),
    )
    samples = list(
        db.scalars(
            select(VacuumSample)
            .where(VacuumSample.vacuum_batch_id == best.id)
            .order_by(VacuumSample.seq_sec.asc())
        ).all()
    )
    return apply_batch_to_cluster(cluster, best, samples)


def match_clusters_for_vacuum_batch(
    db: Session, batch: VacuumBatch, samples: list[VacuumSample]
) -> dict[str, int]:
    """Chiều 1: Khi MiniPC đẩy mẻ hoàn tất lên QMS, tự tìm các chùm đã rót & cập nhật BM.KTCN.04.02."""
    b_start = batch.started_at
    b_end = batch.ended_at or (b_start + timedelta(seconds=max(1, batch.duration_sec)))
    low = b_start - timedelta(seconds=120)
    high = b_end + timedelta(seconds=120)

    clusters = list(
        db.scalars(
            select(LfcFlaskCluster)
            .join(LfcFlask, LfcFlaskCluster.flask_id == LfcFlask.id)
            .options(selectinload(LfcFlaskCluster.flask))
            .where(
                LfcFlask.flask_no == batch.flask_no,
                LfcFlaskCluster.status == "POURED",
                LfcFlaskCluster.pour_start_at.is_not(None),
                LfcFlaskCluster.pour_start_at <= high,
            )
        ).all()
    )

    matched_clusters = 0
    touched_flasks: dict[int, LfcFlask] = {}
    for c in clusters:
        c_end = c.pour_end_at or c.pour_start_at
        expected_pump = int(c.pump_code or (c.flask.pump_code if c.flask else 1) or 1)
        if batch.pump_code and expected_pump != int(batch.pump_code):
            continue
        if c_end is not None and c_end >= low:
            if apply_batch_to_cluster(c, batch, samples):
                matched_clusters += 1
                if c.flask is not None:
                    touched_flasks[c.flask.id] = c.flask

    synced_reports = 0
    if touched_flasks:
        from app.services.lfc_ops_service import sync_flask_to_bm0402

        db.flush()
        seen_reports: set[int] = set()
        for flask in touched_flasks.values():
            res = sync_flask_to_bm0402(db, flask, actor_email="edge-sync")
            if res["daily_report_id"] not in seen_reports:
                seen_reports.add(res["daily_report_id"])
                synced_reports += 1

    return {
        "matched_clusters": matched_clusters,
        "synced_reports": synced_reports,
    }


def ingest_vacuum_batch(
    db: Session, payload: VacuumBatchIngestIn
) -> tuple[VacuumBatch, bool, dict[str, int]]:
    """
    Lưu mẻ chân không từ MiniPC.
    Trả về (batch, is_duplicate, match_stats).
    """
    existing = db.scalar(
        select(VacuumBatch).where(VacuumBatch.batch_uid == payload.batch_uid.strip())
    )
    if existing is not None:
        return existing, True, {"matched_clusters": 0, "synced_reports": 0}

    started_at = parse_iso_tz(payload.started_at)
    if started_at is None:
        started_at = datetime.now(VN_TZ)
    ended_at = parse_iso_tz(payload.ended_at)

    kpi = payload.kpi_kgcm2
    batch = VacuumBatch(
        batch_uid=payload.batch_uid.strip(),
        device_id=payload.device_id.strip() or "MINIPC-DUC1",
        edge_batch_id=payload.edge_batch_id,
        cluster_no=payload.cluster_no,
        flask_no=payload.flask_no,
        pump_code=payload.pump_code,
        pump_label=payload.pump_label,
        flask_label=payload.flask_label,
        parallel_flasks=payload.parallel_flasks,
        source=payload.source,
        status=payload.status,
        started_at=started_at,
        ended_at=ended_at,
        duration_sec=payload.duration_sec or len(payload.samples),
        unit=payload.unit or "kg/cm²",
        working_threshold_kpa=payload.working_threshold_kpa,
        p_sand_peak_kgcm2=kpi.p_sand_peak,
        p_sand_worst_dip_kgcm2=kpi.p_sand_worst_dip,
        p_sand_avg_working_kgcm2=kpi.p_sand_avg_working,
        p_source_peak_kgcm2=kpi.p_source_peak,
        delta_p_avg_working_kgcm2=kpi.delta_p_avg_working,
        summary_kpa_json=payload.summary_kpa,
        samples_count=len(payload.samples),
    )
    db.add(batch)
    db.flush()

    sample_objs: list[VacuumSample] = []
    for s in payload.samples:
        rec_at = parse_iso_tz(s.recorded_at) or started_at
        p_sand_kgcm2 = (
            s.p_sand_kgcm2
            if s.p_sand_kgcm2 is not None
            else (
                round(float(s.p_sand_kpa) / KPA_PER_KGCM2, 3)
                if s.p_sand_kpa is not None
                else None
            )
        )
        p_source_kgcm2 = (
            s.p_source_kgcm2
            if s.p_source_kgcm2 is not None
            else (
                round(float(s.p_source_kpa) / KPA_PER_KGCM2, 3)
                if s.p_source_kpa is not None
                else None
            )
        )
        delta_p_kgcm2 = (
            s.delta_p_kgcm2
            if s.delta_p_kgcm2 is not None
            else (
                round(float(s.delta_p_kpa) / KPA_PER_KGCM2, 3)
                if s.delta_p_kpa is not None
                else None
            )
        )
        sample_objs.append(
            VacuumSample(
                vacuum_batch_id=batch.id,
                seq_sec=s.seq_sec,
                recorded_at=rec_at,
                p_sand_kgcm2=p_sand_kgcm2,
                p_source_kgcm2=p_source_kgcm2,
                delta_p_kgcm2=delta_p_kgcm2,
                p_sand_kpa=(float(s.p_sand_kpa) if s.p_sand_kpa is not None else None),
                p_source_kpa=(
                    float(s.p_source_kpa) if s.p_source_kpa is not None else None
                ),
                delta_p_kpa=(
                    float(s.delta_p_kpa) if s.delta_p_kpa is not None else None
                ),
                status_word=s.status_word,
                alarm_text=s.alarm_text or "Bình thường",
            )
        )

    if sample_objs:
        db.add_all(sample_objs)
        db.flush()

    match_stats = match_clusters_for_vacuum_batch(db, batch, sample_objs)
    return batch, False, match_stats
