from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.models import (
    DailyReport,
    EdgeDeviceConfig,
    LfcFlask,
    LfcFlaskCluster,
    Product,
    ReportLine,
    Shift,
    User,
    VacuumBatch,
    VacuumSample,
    WorkshopUnit,
)
from app.services.bm0402_service import (
    effective_requirements,
    evaluate_bm0402_spec_violations,
)
from app.services.vacuum_service import (
    KPA_PER_KGCM2,
    apply_batch_to_cluster,
    compute_window_vacuum_stats,
    get_or_create_edge_config,
    is_valid_vacuum_reading,
    match_vacuum_for_cluster,
)

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")

TB_TELEMETRY_KEYS_LINE1 = ("p_sand_1", "p_source_1", "delta_p_1", "status_1", "D100", "D101", "D102", "D105")
TB_TELEMETRY_KEYS_LINE2 = ("p_sand_2", "p_source_2", "delta_p_2", "status_2", "D110", "D111", "D112", "D115")
TB_ALL_VACUUM_KEYS = ",".join((*TB_TELEMETRY_KEYS_LINE1, *TB_TELEMETRY_KEYS_LINE2))


def resolve_tb_settings(cfg: EdgeDeviceConfig) -> dict[str, Any]:
    """Resolve ThingsBoard connection settings from DB config with .env fallback."""
    return {
        "enabled": bool(cfg.tb_enabled),
        "base_url": ((cfg.tb_base_url or "").strip() or (settings.thingsboard_base_url or "").strip()).rstrip("/"),
        "device_id": (cfg.tb_device_id or "").strip() or (settings.thingsboard_device_id or "").strip(),
        "device_name": (
            (cfg.tb_device_name or "").strip()
            or (settings.thingsboard_device_name or "").strip()
            or "DUC01_VACUUM_PUMP"
        ),
        "username": (cfg.tb_username or "").strip() or (settings.thingsboard_username or "").strip(),
        "password": (cfg.tb_password or "").strip() or (settings.thingsboard_password or "").strip(),
        "access_token": (
            (cfg.tb_device_access_token or "").strip()
            or (settings.thingsboard_device_access_token or "").strip()
        ),
        "pressure_unit": (cfg.tb_pressure_unit or "auto").strip().lower() or "auto",
        "timeout_sec": max(1.0, min(float(cfg.timeout_sec or 4.0), 15.0)),
    }


def detect_tb_series_unit(values: list[float], unit_mode: str = "auto") -> str:
    """Resolve unit mode across an entire time-series while ignoring PLC Delta overflow values."""
    mode = (unit_mode or "auto").strip().lower()
    if mode in ("kpa_x10", "kpa", "kgcm2"):
        return mode
    in_range = [abs(float(v)) for v in values if abs(float(v)) <= 1050.0]
    non_zero = sorted(v for v in in_range if v > 1e-6)
    if not non_zero:
        return "kgcm2"
    ref = non_zero[int(0.9 * (len(non_zero) - 1))]
    if ref > 120.0:
        return "kpa_x10"
    if ref > 1.1:
        return "kpa"
    return "kgcm2"


def normalize_tb_pressure(raw_val: float, unit_mode: str = "auto") -> tuple[float, float]:
    """Convert raw ThingsBoard telemetry value into normalized (kPa, kg/cm²)."""
    val = float(raw_val)
    mode = (unit_mode or "auto").strip().lower()
    if mode == "kpa_x10":
        kpa = val * 0.1
        kgcm2 = kpa / KPA_PER_KGCM2
    elif mode == "kpa":
        kpa = val
        kgcm2 = kpa / KPA_PER_KGCM2
    elif mode == "kgcm2":
        kgcm2 = val
        kpa = val * KPA_PER_KGCM2
    else:
        # Fallback per-point auto: |raw| > 120 -> kPa*10; |raw| > 1.1 -> kPa (1 atm = 1.033 kg/cm²); else kg/cm²
        if abs(val) > 120.0:
            kpa = val * 0.1
            kgcm2 = kpa / KPA_PER_KGCM2
        elif abs(val) > 1.1:
            kpa = val
            kgcm2 = kpa / KPA_PER_KGCM2
        else:
            kgcm2 = val
            kpa = val * KPA_PER_KGCM2
    return round(kpa, 3), round(kgcm2, 3)


def tb_login(client: httpx.Client, base_url: str, username: str, password: str) -> str:
    resp = client.post(
        f"{base_url}/api/auth/login",
        json={"username": username, "password": password},
    )
    if resp.status_code != 200:
        raise RuntimeError(f"Đăng nhập ThingsBoard thất bại (HTTP {resp.status_code})")
    token = (resp.json() or {}).get("token")
    if not token:
        raise RuntimeError("ThingsBoard không trả về JWT token.")
    return str(token)


def resolve_tb_device(
    client: httpx.Client,
    base_url: str,
    token: str,
    device_id: str,
    device_name: str,
) -> tuple[str, str | None, str | None]:
    headers = {"X-Authorization": f"Bearer {token}"}
    if device_id:
        r = client.get(f"{base_url}/api/device/{device_id}", headers=headers)
        if r.status_code == 200:
            d = r.json()
            return str(d.get("id", {}).get("id") or device_id), d.get("name"), d.get("label")
    if device_name:
        r = client.get(
            f"{base_url}/api/tenant/devices",
            params={"deviceName": device_name},
            headers=headers,
        )
        if r.status_code == 200:
            d = r.json()
            did = str((d.get("id") or {}).get("id") or "")
            if did:
                return did, d.get("name"), d.get("label")
    raise RuntimeError(
        f"Không tìm thấy thiết bị '{device_name or device_id}' trên ThingsBoard."
    )


def test_thingsboard_connection(
    db: Session,
    *,
    tb_base_url: str | None = None,
    tb_device_id: str | None = None,
    tb_device_name: str | None = None,
    tb_username: str | None = None,
    tb_password: str | None = None,
    tb_device_access_token: str | None = None,
) -> dict[str, Any]:
    cfg = get_or_create_edge_config(db)
    resolved = resolve_tb_settings(cfg)
    base_url = (tb_base_url or "").strip().rstrip("/") or resolved["base_url"]
    device_id = (tb_device_id or "").strip() or resolved["device_id"]
    device_name = (tb_device_name or "").strip() or resolved["device_name"]
    username = (tb_username or "").strip() or resolved["username"]
    password = (tb_password or "").strip() or resolved["password"]
    access_token = (tb_device_access_token or "").strip() or resolved["access_token"]
    checked_at = datetime.now(UTC)

    if not base_url:
        return {
            "ok": False,
            "base_url": "",
            "device_id": device_id or None,
            "device_name": device_name,
            "device_label": None,
            "latest_keys": [],
            "latest_telemetry": {},
            "message": "Chưa nhập ThingsBoard Server URL (VD: http://192.168.1.30:8080).",
            "checked_at": checked_at,
        }

    if not (username and password) and not access_token:
        return {
            "ok": False,
            "base_url": base_url,
            "device_id": device_id or None,
            "device_name": device_name,
            "device_label": None,
            "latest_keys": [],
            "latest_telemetry": {},
            "message": "Cần nhập Tài khoản/Mật khẩu ThingsBoard (hoặc Device Access Token).",
            "checked_at": checked_at,
        }

    try:
        with httpx.Client(timeout=resolved["timeout_sec"]) as client:
            if username and password:
                token = tb_login(client, base_url, username, password)
                resolved_id, found_name, found_label = resolve_tb_device(
                    client, base_url, token, device_id, device_name
                )
                r_lat = client.get(
                    f"{base_url}/api/plugins/telemetry/DEVICE/{resolved_id}/values/timeseries",
                    headers={"X-Authorization": f"Bearer {token}"},
                )
                latest_raw = r_lat.json() if r_lat.status_code == 200 else {}
                keys = sorted(latest_raw.keys()) if isinstance(latest_raw, dict) else []
                latest_map = {
                    k: v[0]
                    for k, v in (latest_raw.items() if isinstance(latest_raw, dict) else [])
                    if isinstance(v, list) and v
                }
                cfg.tb_last_status_json = {
                    "ok": True,
                    "device_id": resolved_id,
                    "device_name": found_name or device_name,
                    "keys": keys,
                    "checked_at": checked_at.isoformat(),
                }
                db.flush()
                return {
                    "ok": True,
                    "base_url": base_url,
                    "device_id": resolved_id,
                    "device_name": found_name or device_name,
                    "device_label": found_label,
                    "latest_keys": keys,
                    "latest_telemetry": latest_map,
                    "message": (
                        f"Kết nối ThingsBoard OK ({found_name or device_name} · "
                        f"{len(keys)} key telemetry)."
                    ),
                    "checked_at": checked_at,
                }

            # Fallback: test Device Access Token attributes/endpoint
            r_tok = client.get(
                f"{base_url}/api/v1/{access_token}/attributes",
                params={"sharedKeys": "ping"},
            )
            ok = 200 <= r_tok.status_code < 300
            return {
                "ok": ok,
                "base_url": base_url,
                "device_id": device_id or None,
                "device_name": device_name,
                "device_label": None,
                "latest_keys": [],
                "latest_telemetry": {},
                "message": (
                    f"Device Access Token hợp lệ (HTTP {r_tok.status_code} — chế độ chỉ đẩy telemetry)."
                    if ok
                    else f"Device Access Token không hợp lệ (HTTP {r_tok.status_code})."
                ),
                "checked_at": checked_at,
            }
    except Exception as exc:
        return {
            "ok": False,
            "base_url": base_url,
            "device_id": device_id or None,
            "device_name": device_name,
            "device_label": None,
            "latest_keys": [],
            "latest_telemetry": {},
            "message": f"Lỗi kết nối ThingsBoard: {exc}",
            "checked_at": checked_at,
        }


def push_pour_event_to_thingsboard(
    db: Session,
    *,
    event_type: str,
    flask: LfcFlask,
    cluster: LfcFlaskCluster,
    active_flasks: list[LfcFlask] | None = None,
) -> tuple[str, str | None]:
    """Push structured mobile pouring telemetry event to ThingsBoard (fail-safe)."""
    cfg = get_or_create_edge_config(db)
    resolved = resolve_tb_settings(cfg)
    base_url = resolved["base_url"]
    if not resolved["enabled"] or not base_url:
        return "SKIPPED", "Chưa bật đồng bộ ThingsBoard."

    pump_code = int(cluster.pump_code or flask.pump_code or 1)
    active_list = active_flasks or []
    active_nums = ",".join(str(f.flask_no) for f in active_list)

    p1_flask = next((f for f in active_list if (f.pump_code or 1) == 1), None)
    p2_flask = next((f for f in active_list if (f.pump_code or 1) == 2), None)

    values: dict[str, Any] = {
        "pour_event": event_type,
        "flask_no": int(flask.flask_no),
        "cluster_no": int(cluster.cluster_seq),
        "pump_code": pump_code,
        "parallel_flasks": int(cluster.parallel_flasks or flask.parallel_flasks or 1),
        "product_name": cluster.product_name_snapshot,
        "heat_code": cluster.heat_code or flask.heat_code or "",
        "active_flasks": active_nums,
        "pump1_flask_no": int(p1_flask.flask_no) if p1_flask else 0,
        "pump2_flask_no": int(p2_flask.flask_no) if p2_flask else 0,
    }
    if cluster.pour_temp_c is not None:
        values["pour_temp_c"] = float(cluster.pour_temp_c)
    if cluster.pour_time_s is not None:
        values["pour_time_s"] = float(cluster.pour_time_s)

    ts_dt = (
        cluster.pour_end_at
        if event_type == "STOP" and cluster.pour_end_at
        else cluster.pour_start_at
    ) or datetime.now(UTC)
    ts_ms = int(ts_dt.timestamp() * 1000)

    try:
        with httpx.Client(timeout=resolved["timeout_sec"]) as client:
            if resolved["access_token"]:
                resp = client.post(
                    f"{base_url}/api/v1/{resolved['access_token']}/telemetry",
                    json={"ts": ts_ms, "values": values},
                )
            elif resolved["username"] and resolved["password"]:
                token = tb_login(
                    client, base_url, resolved["username"], resolved["password"]
                )
                dev_id, _, _ = resolve_tb_device(
                    client,
                    base_url,
                    token,
                    resolved["device_id"],
                    resolved["device_name"],
                )
                resp = client.post(
                    f"{base_url}/api/plugins/telemetry/DEVICE/{dev_id}/timeseries/ANY",
                    headers={"X-Authorization": f"Bearer {token}"},
                    json={"ts": ts_ms, "values": values},
                )
            else:
                return "SKIPPED", "Thiếu Device Access Token hoặc tài khoản ThingsBoard."

        if 200 <= resp.status_code < 300:
            return "SYNCED", None
        return "FAILED", f"ThingsBoard HTTP {resp.status_code}: {resp.text[:160]}"
    except Exception as exc:
        return "FAILED", f"Lỗi đẩy telemetry ThingsBoard: {exc}"


def _parse_series_dict(raw_json: dict[str, Any], key_candidates: tuple[str, ...]) -> list[tuple[int, float]]:
    for key in key_candidates:
        entries = raw_json.get(key)
        if isinstance(entries, list) and entries:
            parsed: list[tuple[int, float]] = []
            for item in entries:
                if not isinstance(item, dict) or item.get("ts") is None or item.get("value") is None:
                    continue
                try:
                    parsed.append((int(item["ts"]), float(item["value"])))
                except (TypeError, ValueError):
                    continue
            if parsed:
                parsed.sort(key=lambda x: x[0])
                return parsed
    return []


def _find_nearest_val(series: list[tuple[int, float]], ts_ms: int, tol_ms: int = 1500) -> float | None:
    if not series:
        return None
    # Simple binary search for nearest timestamp
    lo, hi = 0, len(series) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if series[mid][0] < ts_ms:
            lo = mid + 1
        else:
            hi = mid
    candidates = [series[lo]]
    if lo > 0:
        candidates.append(series[lo - 1])
    best_ts, best_val = min(candidates, key=lambda x: abs(x[0] - ts_ms))
    if abs(best_ts - ts_ms) <= tol_ms:
        return best_val
    return None


def _build_line_samples_from_tb(
    raw_json: dict[str, Any],
    *,
    line_no: int,
    unit_mode: str,
) -> list[dict[str, Any]]:
    if line_no == 1:
        sand_s = _parse_series_dict(raw_json, ("p_sand_1", "D100", "p_sand", "P_cat_1"))
        src_s = _parse_series_dict(raw_json, ("p_source_1", "D101", "p_source", "P_nguon_1"))
        dp_s = _parse_series_dict(raw_json, ("delta_p_1", "D102", "delta_p"))
        st_s = _parse_series_dict(raw_json, ("status_1", "D105", "status_word"))
    else:
        sand_s = _parse_series_dict(raw_json, ("p_sand_2", "D110", "P_cat_2"))
        src_s = _parse_series_dict(raw_json, ("p_source_2", "D111", "P_nguon_2"))
        dp_s = _parse_series_dict(raw_json, ("delta_p_2", "D112"))
        st_s = _parse_series_dict(raw_json, ("status_2", "D115"))

    if not src_s and not sand_s:
        return []

    eff_unit_src = (
        detect_tb_series_unit([v for _, v in src_s], unit_mode)
        if src_s
        else detect_tb_series_unit([v for _, v in sand_s], unit_mode)
    )
    eff_unit_sand = (
        unit_mode.strip().lower()
        if unit_mode.strip().lower() in ("kpa_x10", "kpa", "kgcm2")
        else eff_unit_src
    )
    eff_unit_dp = detect_tb_series_unit([v for _, v in dp_s], unit_mode) if dp_s else eff_unit_src

    # Dùng p_source làm trục thời gian chính (luôn liên tục); fallback sang p_sand nếu dữ liệu cũ thiếu p_source
    axis_is_source = bool(src_s)
    axis_s = src_s if axis_is_source else sand_s

    out: list[dict[str, Any]] = []
    for ts_ms, raw_axis in axis_s:
        if axis_is_source:
            raw_src: float | None = raw_axis
            raw_sand = _find_nearest_val(sand_s, ts_ms)
        else:
            raw_sand = raw_axis
            raw_src = _find_nearest_val(src_s, ts_ms)

        p_source_kpa: float | None = None
        p_source_kgcm2: float | None = None
        if raw_src is not None:
            cand_kpa, cand_kg = normalize_tb_pressure(raw_src, unit_mode=eff_unit_src)
            if is_valid_vacuum_reading(cand_kpa, cand_kg):
                p_source_kpa, p_source_kgcm2 = cand_kpa, cand_kg

        p_sand_kpa: float | None = None
        p_sand_kgcm2: float | None = None
        if raw_sand is not None:
            cand_kpa, cand_kg = normalize_tb_pressure(raw_sand, unit_mode=eff_unit_sand)
            if is_valid_vacuum_reading(cand_kpa, cand_kg):
                p_sand_kpa, p_sand_kgcm2 = cand_kpa, cand_kg

        if p_source_kpa is not None and p_sand_kpa is not None:
            raw_dp = _find_nearest_val(dp_s, ts_ms)
            if raw_dp is not None:
                delta_p_kpa, delta_p_kgcm2 = normalize_tb_pressure(raw_dp, unit_mode=eff_unit_dp)
            else:
                delta_p_kpa = round(p_source_kpa - p_sand_kpa, 3)
                delta_p_kgcm2 = round(delta_p_kpa / KPA_PER_KGCM2, 3)
        else:
            delta_p_kpa, delta_p_kgcm2 = None, None

        raw_st = _find_nearest_val(st_s, ts_ms)
        status_word = int(raw_st) if raw_st is not None else 1
        rec_dt = datetime.fromtimestamp(ts_ms / 1000.0, tz=VN_TZ)

        out.append(
            {
                "recorded_at": rec_dt,
                "p_sand_kpa": p_sand_kpa,
                "p_sand_kgcm2": p_sand_kgcm2,
                "p_source_kpa": p_source_kpa,
                "p_source_kgcm2": p_source_kgcm2,
                "delta_p_kpa": delta_p_kpa,
                "delta_p_kgcm2": delta_p_kgcm2,
                "status_word": status_word,
            }
        )
    return out


def fetch_thingsboard_vacuum_timeseries(
    db: Session,
    *,
    start_dt: datetime,
    end_dt: datetime,
    timeout_override: float | None = None,
) -> tuple[bool, dict[int, list[dict[str, Any]]], str | None]:
    """Fetch 1-Hz telemetry for Line 1 & Line 2 from ThingsBoard DUC01_VACUUM_PUMP."""
    cfg = get_or_create_edge_config(db)
    resolved = resolve_tb_settings(cfg)
    base_url = resolved["base_url"]
    if not resolved["enabled"] or not base_url or not (resolved["username"] and resolved["password"]):
        return False, {1: [], 2: []}, "Chưa bật hoặc chưa đủ tài khoản đọc ThingsBoard."

    start_ms = int((start_dt - timedelta(minutes=5)).timestamp() * 1000)
    end_ms = int((end_dt + timedelta(minutes=5)).timestamp() * 1000)
    eff_timeout = timeout_override if timeout_override is not None else resolved["timeout_sec"]

    try:
        with httpx.Client(timeout=eff_timeout) as client:
            token = tb_login(client, base_url, resolved["username"], resolved["password"])
            dev_id, _, _ = resolve_tb_device(
                client,
                base_url,
                token,
                resolved["device_id"],
                resolved["device_name"],
            )
            resp = client.get(
                f"{base_url}/api/plugins/telemetry/DEVICE/{dev_id}/values/timeseries",
                headers={"X-Authorization": f"Bearer {token}"},
                params={
                    "keys": TB_ALL_VACUUM_KEYS,
                    "startTs": start_ms,
                    "endTs": end_ms,
                    "limit": 50000,
                    "agg": "NONE",
                },
            )
            if resp.status_code != 200:
                return False, {1: [], 2: []}, f"ThingsBoard HTTP {resp.status_code}: {resp.text[:160]}"
            raw_json = resp.json() if isinstance(resp.json(), dict) else {}

        line1 = _build_line_samples_from_tb(
            raw_json, line_no=1, unit_mode=resolved["pressure_unit"]
        )
        line2 = _build_line_samples_from_tb(
            raw_json, line_no=2, unit_mode=resolved["pressure_unit"]
        )
        return True, {1: line1, 2: line2}, None
    except Exception as exc:
        return False, {1: [], 2: []}, f"Lỗi đọc dữ liệu ThingsBoard: {exc}"


def _parse_line_time_window(
    *,
    report_date: date,
    shift_crosses_midnight: bool,
    pour_start_at: str | None,
    pour_time_s: float | None,
) -> tuple[datetime, datetime] | None:
    """Convert BM.KTCN.04.02 string HH:MM(:SS) into VN timezone [start, end] datetimes."""
    raw = (pour_start_at or "").strip()
    if not raw:
        return None
    parts = raw.split(":")
    if len(parts) < 2:
        return None
    try:
        hour = int(parts[0])
        minute = int(parts[1])
        second = int(parts[2]) if len(parts) >= 3 and parts[2].isdigit() else 0
        t_val = time(hour=hour, minute=minute, second=second)
    except ValueError:
        return None

    target_date = (
        report_date + timedelta(days=1)
        if (shift_crosses_midnight and hour < 12)
        else report_date
    )
    start_dt = datetime.combine(target_date, t_val, tzinfo=VN_TZ)
    dur_s = max(10.0, float(pour_time_s)) if (pour_time_s and pour_time_s > 0) else 45.0
    end_dt = start_dt + timedelta(seconds=dur_s)
    return start_dt, end_dt


def _upsert_thingsboard_batch_for_window(
    db: Session,
    *,
    batch_uid: str,
    device_name: str,
    flask_no: int,
    flask_label: str,
    pump_code: int,
    parallel_flasks: int,
    window_samples: list[dict[str, Any]],
) -> tuple[VacuumBatch, list[VacuumSample]]:
    first_dt = window_samples[0]["recorded_at"]
    last_dt = window_samples[-1]["recorded_at"]

    batch = db.scalar(select(VacuumBatch).where(VacuumBatch.batch_uid == batch_uid))
    sand_vals = [
        float(s["p_sand_kgcm2"])
        for s in window_samples
        if s["p_sand_kgcm2"] is not None
    ]
    src_vals = [
        float(s["p_source_kgcm2"])
        for s in window_samples
        if s["p_source_kgcm2"] is not None
    ]
    dp_vals = [
        float(s["delta_p_kgcm2"])
        for s in window_samples
        if s["delta_p_kgcm2"] is not None
    ]
    dur = max(1, int((last_dt - first_dt).total_seconds()) + 1)

    if batch is None:
        batch = VacuumBatch(
            batch_uid=batch_uid,
            device_id=device_name,
            edge_batch_id=None,
            cluster_no=0,
            flask_no=flask_no,
            pump_code=pump_code,
            pump_label=f"Bơm {pump_code} (ThingsBoard)",
            flask_label=flask_label,
            parallel_flasks=parallel_flasks,
            source="THINGSBOARD",
            status="COMPLETED",
            started_at=first_dt,
            ended_at=last_dt,
            duration_sec=dur,
            unit="kg/cm²",
            working_threshold_kpa=-10.0,
            p_sand_peak_kgcm2=min(sand_vals) if sand_vals else None,
            p_sand_worst_dip_kgcm2=max(sand_vals) if sand_vals else None,
            p_sand_avg_working_kgcm2=(
                round(sum(sand_vals) / len(sand_vals), 3) if sand_vals else None
            ),
            p_source_peak_kgcm2=min(src_vals) if src_vals else None,
            delta_p_avg_working_kgcm2=(
                round(sum(dp_vals) / len(dp_vals), 3) if dp_vals else None
            ),
            summary_kpa_json={"source": "THINGSBOARD", "sample_count": len(window_samples)},
            samples_count=len(window_samples),
        )
        db.add(batch)
        db.flush()
    else:
        batch.started_at = first_dt
        batch.ended_at = last_dt
        batch.duration_sec = dur
        batch.pump_code = pump_code
        batch.parallel_flasks = parallel_flasks
        batch.p_sand_peak_kgcm2 = min(sand_vals) if sand_vals else None
        batch.p_sand_worst_dip_kgcm2 = max(sand_vals) if sand_vals else None
        batch.p_sand_avg_working_kgcm2 = (
            round(sum(sand_vals) / len(sand_vals), 3) if sand_vals else None
        )
        batch.p_source_peak_kgcm2 = min(src_vals) if src_vals else None
        batch.delta_p_avg_working_kgcm2 = (
            round(sum(dp_vals) / len(dp_vals), 3) if dp_vals else None
        )
        batch.samples_count = len(window_samples)
        db.execute(delete(VacuumSample).where(VacuumSample.vacuum_batch_id == batch.id))
        db.flush()

    sample_objs: list[VacuumSample] = []
    for idx, s in enumerate(window_samples):
        sample_objs.append(
            VacuumSample(
                vacuum_batch_id=batch.id,
                seq_sec=idx,
                recorded_at=s["recorded_at"],
                p_sand_kgcm2=s["p_sand_kgcm2"],
                p_source_kgcm2=s["p_source_kgcm2"],
                delta_p_kgcm2=s["delta_p_kgcm2"],
                p_sand_kpa=s["p_sand_kpa"],
                p_source_kpa=s["p_source_kpa"],
                delta_p_kpa=s["delta_p_kpa"],
                status_word=s["status_word"],
                alarm_text="ThingsBoard 1 Hz",
            )
        )
    db.add_all(sample_objs)
    db.flush()
    return batch, sample_objs


def _upsert_thingsboard_batch_for_flask(
    db: Session,
    *,
    flask: LfcFlask,
    pump_code: int,
    device_name: str,
    window_samples: list[dict[str, Any]],
) -> tuple[VacuumBatch, list[VacuumSample]]:
    return _upsert_thingsboard_batch_for_window(
        db,
        batch_uid=f"tb:{device_name}:flask:{flask.id}:pump:{pump_code}",
        device_name=device_name,
        flask_no=flask.flask_no,
        flask_label=flask.flask_label or f"Thùng #{flask.flask_no}",
        pump_code=pump_code,
        parallel_flasks=flask.parallel_flasks,
        window_samples=window_samples,
    )


def sync_cluster_from_thingsboard(
    db: Session,
    *,
    flask: LfcFlask,
    cluster: LfcFlaskCluster,
) -> bool:
    """Kéo ngay telemetry ThingsBoard cho đúng bơm của thùng khi bấm DỪNG (fail-safe)."""
    if cluster.pour_start_at is None:
        return False
    try:
        st = (
            cluster.pour_start_at
            if cluster.pour_start_at.tzinfo
            else cluster.pour_start_at.replace(tzinfo=VN_TZ)
        )
        en = cluster.pour_end_at or st
        if en.tzinfo is None:
            en = en.replace(tzinfo=VN_TZ)
        w0 = st - timedelta(seconds=30)
        w1 = en + timedelta(seconds=30)

        cfg = get_or_create_edge_config(db)
        resolved = resolve_tb_settings(cfg)
        if not resolved["enabled"]:
            return False

        tb_ok, tb_series, _ = fetch_thingsboard_vacuum_timeseries(
            db, start_dt=st, end_dt=en, timeout_override=3.0
        )
        if not tb_ok:
            return False

        pump_code = int(cluster.pump_code or flask.pump_code or 1)
        line_key = 2 if pump_code == 2 else 1
        win_samples = [
            s for s in tb_series.get(line_key, []) if w0 <= s["recorded_at"] <= w1
        ]
        if not win_samples:
            return False

        batch, sample_objs = _upsert_thingsboard_batch_for_flask(
            db,
            flask=flask,
            pump_code=pump_code,
            device_name=resolved["device_name"],
            window_samples=win_samples,
        )
        applied = apply_batch_to_cluster(cluster, batch, sample_objs)
        db.flush()
        return applied
    except Exception:
        return False


def sync_shift_from_thingsboard(
    db: Session,
    *,
    workshop: WorkshopUnit,
    report_date: date,
    shift_code: str,
    actor: User,
) -> dict[str, Any]:
    """
    Nút bấm 1 chạm trên BM.KTCN.04.02:
    Lấy dữ liệu chân không 1 Hz từ ThingsBoard (kèm fallback MiniPC Edge) + ghép các Thùng LFC
    từ Bãi rót Mobile HOẶC các dòng đã nạp từ Kế hoạch đúc có nhập Giờ rót trên BM.KTCN.04.02.
    """
    from fastapi import HTTPException
    from app.services.lfc_ops_service import sync_flask_to_bm0402

    shift_clean = shift_code.strip()
    shift_obj = db.scalar(select(Shift).where(Shift.code == shift_clean))
    shift_crosses_midnight = (
        bool(shift_obj.crosses_midnight)
        if shift_obj is not None
        else ("DEM" in shift_clean.upper())
    )

    flasks = list(
        db.scalars(
            select(LfcFlask)
            .options(selectinload(LfcFlask.clusters))
            .where(
                LfcFlask.workshop_unit_id == workshop.id,
                LfcFlask.report_date == report_date,
                LfcFlask.shift_code == shift_clean,
            )
            .order_by(LfcFlask.flask_no.asc(), LfcFlask.cycle_no.asc())
        ).all()
    )
    poured_flasks = [f for f in flasks if any(c.status == "POURED" for c in f.clusters)]

    existing_report = db.scalar(
        select(DailyReport)
        .options(selectinload(DailyReport.lines).selectinload(ReportLine.product))
        .where(
            DailyReport.workshop_unit_id == workshop.id,
            DailyReport.report_date == report_date,
            DailyReport.shift_code == shift_clean,
            DailyReport.form_code == "BM.KTCN.04.02",
        )
    )
    manual_timed_lines: list[tuple[ReportLine, datetime, datetime]] = []
    if existing_report is not None:
        for ln in existing_report.lines:
            if ln.lfc_flask_id is None and ln.pour_start_at:
                parsed_win = _parse_line_time_window(
                    report_date=report_date,
                    shift_crosses_midnight=shift_crosses_midnight,
                    pour_start_at=ln.pour_start_at,
                    pour_time_s=ln.pour_time_s,
                )
                if parsed_win is not None:
                    manual_timed_lines.append((ln, parsed_win[0], parsed_win[1]))

    if not poured_flasks and not manual_timed_lines:
        raise HTTPException(
            status_code=404,
            detail=(
                "Chưa có thùng LFC đã rót trên Bãi rót Mobile hoặc dòng có 'Giờ rót' "
                "trên báo cáo để lấy dữ liệu ThingsBoard."
            ),
        )

    all_starts: list[datetime] = []
    all_ends: list[datetime] = []
    for f in poured_flasks:
        for c in f.clusters:
            if c.status == "POURED" and c.pour_start_at is not None:
                st = (
                    c.pour_start_at
                    if c.pour_start_at.tzinfo
                    else c.pour_start_at.replace(tzinfo=VN_TZ)
                )
                en = c.pour_end_at or st
                if en.tzinfo is None:
                    en = en.replace(tzinfo=VN_TZ)
                all_starts.append(st)
                all_ends.append(en)
    for _, ln_st, ln_en in manual_timed_lines:
        all_starts.append(ln_st)
        all_ends.append(ln_en)

    cfg = get_or_create_edge_config(db)
    resolved = resolve_tb_settings(cfg)
    tb_connected = False
    tb_series: dict[int, list[dict[str, Any]]] = {1: [], 2: []}
    warnings: list[str] = []

    if all_starts and resolved["enabled"]:
        tb_connected, tb_series, tb_err = fetch_thingsboard_vacuum_timeseries(
            db, start_dt=min(all_starts), end_dt=max(all_ends)
        )
        if tb_err:
            warnings.append(tb_err)

    tb_batches_created = 0
    tb_samples_pulled = 0
    fallback_edge_matches = 0
    synced_lines = 0
    skipped_unmapped = 0
    daily_report_id = existing_report.id if existing_report is not None else 0

    for f in poured_flasks:
        poured_clusters = [c for c in f.clusters if c.status == "POURED"]
        f_starts = [
            c.pour_start_at if c.pour_start_at.tzinfo else c.pour_start_at.replace(tzinfo=VN_TZ)
            for c in poured_clusters
            if c.pour_start_at is not None
        ]
        f_ends = [
            (c.pour_end_at or c.pour_start_at)
            if (c.pour_end_at or c.pour_start_at).tzinfo
            else (c.pour_end_at or c.pour_start_at).replace(tzinfo=VN_TZ)
            for c in poured_clusters
            if c.pour_start_at is not None
        ]
        pump_code = int(
            next((c.pump_code for c in poured_clusters if c.pump_code is not None), f.pump_code)
            or 1
        )
        line_key = 2 if pump_code == 2 else 1
        raw_line = tb_series.get(line_key, [])

        if f_starts and raw_line:
            w0 = min(f_starts) - timedelta(seconds=30)
            w1 = max(f_ends) + timedelta(seconds=30)
            win_samples = [s for s in raw_line if w0 <= s["recorded_at"] <= w1]
            if win_samples:
                batch, sample_objs = _upsert_thingsboard_batch_for_flask(
                    db,
                    flask=f,
                    pump_code=pump_code,
                    device_name=resolved["device_name"],
                    window_samples=win_samples,
                )
                tb_batches_created += 1
                tb_samples_pulled += len(sample_objs)
                for c in poured_clusters:
                    apply_batch_to_cluster(c, batch, sample_objs)
                db.flush()
            else:
                for c in poured_clusters:
                    if match_vacuum_for_cluster(db, c):
                        fallback_edge_matches += 1
        else:
            for c in poured_clusters:
                if match_vacuum_for_cluster(db, c):
                    fallback_edge_matches += 1

        res = sync_flask_to_bm0402(
            db, f, actor_email=actor.email, reporter_name=actor.full_name
        )
        daily_report_id = res["daily_report_id"]
        synced_lines += res["synced_lines"]
        skipped_unmapped += res["skipped_unmapped_clusters"]
        warnings.extend(res["warnings"])

    # Khớp các dòng nhập tay / nạp từ Kế hoạch đúc có điền Giờ rót và đã chọn rõ Bơm 1/2
    for ln, ln_start, ln_end in manual_timed_lines:
        if ln.pump_code not in (1, 2):
            prod_label = ln.product.code if ln.product else "BM0402"
            warnings.append(
                f"Dòng #{ln.line_no} ({prod_label}) chưa chọn Bơm 1/2 nên chưa đồng bộ áp suất ThingsBoard."
            )
            continue
        chosen_pump = int(ln.pump_code)

        w0 = ln_start - timedelta(seconds=30)
        w1 = ln_end + timedelta(seconds=30)
        win_samples = [
            s for s in tb_series.get(chosen_pump, []) if w0 <= s["recorded_at"] <= w1
        ]
        if not win_samples:
            continue

        batch, sample_objs = _upsert_thingsboard_batch_for_window(
            db,
            batch_uid=f"tb:{resolved['device_name']}:bm_line:{ln.id}:p{chosen_pump}",
            device_name=resolved["device_name"],
            flask_no=ln.flask_no or ln.line_no,
            flask_label=f"Dòng #{ln.line_no} ({ln.product.code if ln.product else 'BM0402'})",
            pump_code=chosen_pump,
            parallel_flasks=1,
            window_samples=win_samples,
        )
        stats = compute_window_vacuum_stats(
            sample_objs,
            ln_start,
            ln_end,
            working_threshold_kpa=batch.working_threshold_kpa,
        )
        ln.vacuum_batch_id = batch.id
        ln.vacuum_window_start_at = ln_start
        ln.vacuum_window_end_at = ln_end
        ln.pump_code = chosen_pump
        ln.vacuum_actual_min_kgcm2 = stats["min_kgcm2"]
        ln.vacuum_actual_max_kgcm2 = stats["max_kgcm2"]
        ln.vacuum_source = stats["source"]

        if ln.product is not None:
            flags = evaluate_bm0402_spec_violations(
                effective_requirements(
                    ln.product,
                    req_vacuum_text=ln.req_vacuum_text,
                    req_temp_text=ln.req_temp_text,
                    req_speed_text=ln.req_speed_text,
                ),
                vacuum_actual_min=ln.vacuum_actual_min_kgcm2,
                vacuum_actual_max=ln.vacuum_actual_max_kgcm2,
                pour_temp_actual_c=ln.pour_temp_actual_c,
                pour_speed_actual_kgs=ln.pour_speed_actual_kgs,
            )
            ln.has_spec_violation = any(flags.values())
            ln.violation_flags_json = flags

        tb_batches_created += 1
        tb_samples_pulled += len(sample_objs)
        synced_lines += 1
        if daily_report_id == 0 and existing_report is not None:
            daily_report_id = existing_report.id

    db.flush()

    if tb_connected:
        cfg.tb_last_sync_at = datetime.now(UTC)
        db.flush()

    source_note = (
        f"ThingsBoard ({tb_samples_pulled} điểm 1 Hz)"
        if tb_samples_pulled > 0
        else f"MiniPC/Fallback ({fallback_edge_matches} chùm)"
    )
    return {
        "ok": True,
        "daily_report_id": daily_report_id,
        "synced_flasks": len(poured_flasks),
        "synced_lines": synced_lines,
        "tb_connected": tb_connected,
        "tb_samples_pulled": tb_samples_pulled,
        "tb_batches_created": tb_batches_created,
        "fallback_edge_matches": fallback_edge_matches,
        "skipped_unmapped_clusters": skipped_unmapped,
        "warnings": warnings,
        "message": (
            f"Đã đồng bộ {synced_lines} dòng SP vào BM.KTCN.04.02 "
            f"#{daily_report_id} từ {source_note}."
        ),
    }
