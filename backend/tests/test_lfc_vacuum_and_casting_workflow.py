from __future__ import annotations

from datetime import date, datetime, timedelta
import os
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
import pytest

from app.services import lfc_ops_service, thingsboard_service, vacuum_service
from tests.conftest import login_headers

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")


def _build_edge_payload(
    *,
    batch_uid: str,
    flask_no: int,
    started_at: datetime,
    duration_sec: int = 40,
    p_sand_kpa_vals: list[float] | None = None,
) -> dict:
    vals = p_sand_kpa_vals or ([-55.0] * duration_sec)
    ended_at = started_at + timedelta(seconds=len(vals) - 1)
    samples = []
    for idx, kpa in enumerate(vals):
        ts = started_at + timedelta(seconds=idx)
        p_src_kpa = kpa - 3.0
        dp_kpa = round(p_src_kpa - kpa, 3)
        samples.append(
            {
                "seq_sec": idx,
                "recorded_at": ts.isoformat(timespec="seconds"),
                "p_sand_kgcm2": round(kpa / 98.0665, 3),
                "p_source_kgcm2": round(p_src_kpa / 98.0665, 3),
                "delta_p_kgcm2": round(dp_kpa / 98.0665, 3),
                "p_sand_kpa": kpa,
                "p_source_kpa": p_src_kpa,
                "delta_p_kpa": dp_kpa,
                "status_word": 1,
                "alarm_text": "Đang ghi",
            }
        )
    return {
        "batch_uid": batch_uid,
        "device_id": "MINIPC-DUC1",
        "edge_batch_id": 101,
        "cluster_no": 1,
        "flask_no": flask_no,
        "pump_code": 2,
        "pump_label": "2 - Bơm mới",
        "flask_label": f"{flask_no} - Thùng tiêu chuẩn",
        "parallel_flasks": 1,
        "source": "LIVE_PLC",
        "status": "COMPLETED",
        "started_at": started_at.isoformat(timespec="seconds"),
        "ended_at": ended_at.isoformat(timespec="seconds"),
        "duration_sec": len(vals),
        "unit": "kg/cm²",
        "working_threshold_kpa": -10.0,
        "kpi_kgcm2": {
            "p_sand_peak": round(min(vals) / 98.0665, 3),
            "p_sand_worst_dip": round(max(vals) / 98.0665, 3),
            "p_sand_avg_working": round(sum(vals) / len(vals) / 98.0665, 3),
            "p_source_peak": round((min(vals) - 3.0) / 98.0665, 3),
            "delta_p_avg_working": -0.031,
        },
        "summary_kpa": {"sample_count": len(vals)},
        "samples": samples,
    }


def test_vacuum_ingest_auth_and_idempotency(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    admin_hdr = login_headers(client, "admin@vico.vn")

    # Cấu hình Edge API key
    put_cfg = client.put(
        "/api/vacuum/edge-config",
        headers=admin_hdr,
        json={
            "device_id": "MINIPC-DUC1",
            "label": "MiniPC Đúc 1",
            "base_url": "http://192.168.1.99:8010",
            "api_key": "secret-edge-key-2026",
            "timeout_sec": 2.0,
            "is_active": True,
        },
    )
    assert put_cfg.status_code == 200, put_cfg.text
    assert put_cfg.json()["has_api_key"] is True

    start_dt = datetime(2026, 12, 4, 22, 10, 0, tzinfo=VN_TZ)
    payload = _build_edge_payload(
        batch_uid="sha256-test-batch-001",
        flask_no=12,
        started_at=start_dt,
        duration_sec=10,
    )

    # Thiếu hoặc sai X-Edge-Api-Key -> 401
    r_no_key = client.post("/api/vacuum/batches", json=payload)
    assert r_no_key.status_code == 401

    r_bad_key = client.post(
        "/api/vacuum/batches",
        headers={"X-Edge-Api-Key": "wrong-key"},
        json=payload,
    )
    assert r_bad_key.status_code == 401

    # Đúng key -> 201 Created
    r_ok = client.post(
        "/api/vacuum/batches",
        headers={"X-Edge-Api-Key": "secret-edge-key-2026"},
        json=payload,
    )
    assert r_ok.status_code == 201, r_ok.text
    body = r_ok.json()
    assert body["samples_saved"] == 10
    batch_id = body["batch_id"]

    # Gửi lại cùng batch_uid -> 409 Conflict (AnalogRecoder coi là đã đồng bộ)
    r_dup = client.post(
        "/api/vacuum/batches",
        headers={"X-Edge-Api-Key": "secret-edge-key-2026"},
        json=payload,
    )
    assert r_dup.status_code == 409

    # Xem chi tiết 1 Hz
    detail = client.get(f"/api/vacuum/batches/{batch_id}", headers=admin_hdr)
    assert detail.status_code == 200
    assert len(detail.json()["samples"]) == 10


def test_import_real_kh_duc_excel_and_classify(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    duc1_hdr = login_headers(client, "duc1@vico.vn")
    # File KH Duc.xlsx thật nằm ngoài repo: chỉ đường dẫn qua biến môi trường KH_DUC_XLSX nếu ở máy khác.
    # Bố cục form đã được kiểm tra độc lập bằng file mẫu trong tests/test_import_templates.py.
    xlsx_path = Path(os.getenv("KH_DUC_XLSX", r"F:\Projects\AnalogRecoder\KH Duc.xlsx"))
    if not xlsx_path.exists():
        pytest.skip(f"Không có file KH Duc.xlsx thật để kiểm thử: {xlsx_path}")

    with xlsx_path.open("rb") as f:
        resp = client.post(
            "/api/lfc/plans/preview",
            headers=duc1_hdr,
            files={"file": ("KH Duc.xlsx", f.read(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
    assert resp.status_code == 200, resp.text
    pv = resp.json()
    assert pv["sheet_name"] == "04"
    assert pv["detected_date"] == "2026-12-04"
    assert pv["total_rows"] == 22
    assert pv["lfc_rows"] == 9
    assert pv["alfaset_rows"] == 13

    rows = pv["rows"]
    # Kiểm tra bung ô gộp & phân loại
    r1 = rows[0]
    assert r1["product_name_clean"] == "L6670"
    assert "VF-1204" in (r1["serial_range_text"] or "")
    assert r1["process_type"] == "ALFASET"
    assert r1["heat_batch_no"] == "1"

    # Hai dòng trùng tên ISHIZUE 267Dw700 nhưng khác Kg/chùm (189 và 165) & được bung Khách hàng / Mác thép / Mẻ nấu
    ish_267 = [r for r in rows if r["product_name_clean"] == "ISHIZUE 267Dw700"]
    assert len(ish_267) == 2
    assert {r["weight_per_cluster_kg"] for r in ish_267} == {189.0, 165.0}
    assert all(r["process_type"] == "LFC" for r in ish_267)
    assert all(r["customer_name_raw"] == "Win-Win" for r in ish_267)
    assert all(r["heat_batch_no"] == "10" for r in ish_267)

    # Kiểm tra dòng ALKTOP 1342H (24x4) -> LFC 24 chùm x 4 cái, 184 kg/chùm
    alk = next(r for r in rows if r["product_name_clean"] == "ALKTOP 1342H")
    assert alk["process_type"] == "LFC"
    assert alk["planned_clusters"] == 24
    assert alk["pcs_per_cluster"] == 4
    assert alk["weight_per_cluster_kg"] == 184.0

    # Mẫu thử được đánh dấu is_test_sample
    samples = [r for r in rows if r["is_test_sample"]]
    assert len(samples) >= 4

    # Lấy 1 product để bind thử alias và commit kế hoạch
    prods = client.get("/api/products/workshop-active", headers=duc1_hdr).json()
    alk_prod = next(p for p in prods if "ALKTOP" in p["name"].upper())
    for r in rows:
        if r["product_name_clean"] == "ALKTOP 1342H":
            r["product_id"] = alk_prod["id"]

    commit_resp = client.post(
        "/api/lfc/plans/commit",
        headers=duc1_hdr,
        json={
            "plan_date": "2026-12-04",
            "shift_code": "DUC1_CA_DEM",
            "source_filename": "KH Duc.xlsx",
            "sheet_name": "04",
            "rows": rows,
            "alias_bindings": [
                {"clean_product_name": "ALKTOP 1342H", "product_id": alk_prod["id"]}
            ],
        },
    )
    assert commit_resp.status_code == 201, commit_resp.text
    plan = commit_resp.json()
    assert len(plan["items"]) == 22


def test_full_lfc_packing_pouring_bidirectional_vacuum_and_bm0402_sync(
    client_and_sandbox, monkeypatch
) -> None:
    client, _ = client_and_sandbox
    duc1_hdr = login_headers(client, "duc1@vico.vn")
    admin_hdr = login_headers(client, "admin@vico.vn")

    # Cấu hình Edge & ghi nhận các lệnh PUT /api/plc/metadata
    client.put(
        "/api/vacuum/edge-config",
        headers=admin_hdr,
        json={
            "device_id": "MINIPC-DUC1",
            "base_url": "http://192.168.1.50:8010",
            "api_key": "edge-key-full",
            "timeout_sec": 2.0,
            "is_active": True,
        },
    )

    plc_calls: list[dict] = []

    class FakeHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def put(self, url, json=None):
            plc_calls.append({"url": url, "json": json})
            return SimpleNamespace(status_code=200, text="ok")

    monkeypatch.setattr(vacuum_service.httpx, "Client", FakeHttpxClient)

    prods = client.get("/api/products/workshop-active", headers=duc1_hdr).json()
    prod_a = prods[0]
    prod_b = prods[1] if len(prods) > 1 else prods[0]

    # Nạp nhanh 1 kế hoạch có 2 dòng LFC
    plan_resp = client.post(
        "/api/lfc/plans/commit",
        headers=duc1_hdr,
        json={
            "plan_date": "2026-12-04",
            "shift_code": "DUC1_CA_DEM",
            "rows": [
                {
                    "line_no": 1,
                    "raw_product_name": prod_a["name"],
                    "product_name_clean": prod_a["name"],
                    "product_id": prod_a["id"],
                    "weight_per_cluster_kg": 184.0,
                    "plan_expr": "10x4",
                    "process_type": "LFC",
                    "planned_clusters": 10,
                    "pcs_per_cluster": 4,
                    "planned_total_pcs": 40,
                    "heat_batch_no": "ME-04-A",
                },
                {
                    "line_no": 2,
                    "raw_product_name": prod_b["name"],
                    "product_name_clean": prod_b["name"],
                    "product_id": prod_b["id"],
                    "weight_per_cluster_kg": 120.0,
                    "plan_expr": "5x1",
                    "process_type": "LFC",
                    "planned_clusters": 5,
                    "pcs_per_cluster": 1,
                    "planned_total_pcs": 5,
                    "heat_batch_no": "ME-04-A",
                },
            ],
        },
    )
    assert plan_resp.status_code == 201, plan_resp.text
    plan = plan_resp.json()
    item_a, item_b = plan["items"][0], plan["items"][1]

    # Rung chèn: Xếp 3 chùm (2 chùm A + 1 chùm B) vào Thùng #43
    flask_resp = client.post(
        "/api/lfc/flasks",
        headers=duc1_hdr,
        json={
            "casting_plan_id": plan["id"],
            "report_date": "2026-12-04",
            "shift_code": "DUC1_CA_DEM",
            "flask_no": 43,
            "pump_code": 2,
            "parallel_flasks": 1,
            "heat_code": "ME-04-A",
            "mark_ready": True,
            "clusters": [
                {"cluster_seq": 1, "casting_plan_item_id": item_a["id"]},
                {"cluster_seq": 2, "casting_plan_item_id": item_a["id"]},
                {"cluster_seq": 3, "casting_plan_item_id": item_b["id"]},
            ],
        },
    )
    assert flask_resp.status_code == 201, flask_resp.text
    flask = flask_resp.json()
    assert flask["status"] == "READY_TO_POUR"
    c1, c2, c3 = flask["clusters"]

    # Bãi rót: Bấm RÓT Chùm #1 lúc 22:00:10 -> đẩy D200=1, D201=43, D202=2, D203=1
    t0 = datetime(2026, 12, 4, 22, 0, 10, tzinfo=VN_TZ)
    r_s1 = client.post(
        f"/api/lfc/clusters/{c1['id']}/pour-start",
        headers=duc1_hdr,
        json={
            "pump_code": 2,
            "parallel_flasks": 1,
            "pour_temp_c": 1595,
            "heat_code": "ME-04-A",
            "started_at": t0.isoformat(),
            "client_event_id": "evt-s1",
        },
    )
    assert r_s1.status_code == 200, r_s1.text
    assert len(plc_calls) == 1
    assert plc_calls[0]["json"] == {
        "cluster_no": 1,
        "flask_no": 43,
        "pump_code": 2,
        "parallel_flasks": 1,
    }

    # Bấm sang Chùm #2 lúc 22:00:50 -> tự chốt Chùm #1 (40s -> 184/40=4.6 kg/s) & tự đổ BM.KTCN.04.02!
    t1 = datetime(2026, 12, 4, 22, 0, 50, tzinfo=VN_TZ)
    r_s2 = client.post(
        f"/api/lfc/clusters/{c2['id']}/pour-start",
        headers=duc1_hdr,
        json={
            "pump_code": 2,
            "parallel_flasks": 1,
            "pour_temp_c": 1590,
            "started_at": t1.isoformat(),
            "client_event_id": "evt-s2",
        },
    )
    assert r_s2.status_code == 200
    f_after_s2 = r_s2.json()
    assert f_after_s2["clusters"][0]["status"] == "POURED"
    assert f_after_s2["clusters"][0]["pour_time_s"] == 40.0
    assert f_after_s2["clusters"][0]["pour_speed_kgs"] == 4.6

    # DỪNG Chùm #2 lúc 22:01:36 (46s) và DỪNG Chùm #3 lúc 22:02:10 (30s)
    r_stop2 = client.post(
        f"/api/lfc/clusters/{c2['id']}/pour-stop",
        headers=duc1_hdr,
        json={"ended_at": (t1 + timedelta(seconds=46)).isoformat(), "client_event_id": "evt-e2"},
    )
    assert r_stop2.status_code == 200

    t2 = datetime(2026, 12, 4, 22, 1, 40, tzinfo=VN_TZ)
    client.post(
        f"/api/lfc/clusters/{c3['id']}/pour-start",
        headers=duc1_hdr,
        json={"pump_code": 2, "parallel_flasks": 1, "started_at": t2.isoformat()},
    )
    r_stop3 = client.post(
        f"/api/lfc/clusters/{c3['id']}/pour-stop",
        headers=duc1_hdr,
        json={"ended_at": (t2 + timedelta(seconds=30)).isoformat()},
    )
    assert r_stop3.status_code == 200
    f_done = r_stop3.json()
    bm_id = f_done["daily_report_id"]
    assert bm_id is not None

    # Kiểm tra BM.KTCN.04.02 trước khi MiniPC đẩy (Phương án A gom 2 chùm A thành '2x4', 1 chùm B thành '1x1')
    bm_rep = client.get(f"/api/reports/bm0402/{bm_id}", headers=duc1_hdr).json()
    assert len(bm_rep["lines"]) == 2
    assert len(bm_rep["pour_groups"]) == 1
    assert bm_rep["pour_groups"][0]["group_code"] == "THUNG-43"
    line_a = next(ln for ln in bm_rep["lines"] if ln["product_id"] == prod_a["id"])
    assert line_a["cast_qty_text"] == "2x4"
    assert line_a["cast_total_pcs"] == 8
    assert line_a["pour_weight_kg"] == 368.0
    assert line_a["pour_time_s"] == 86.0
    assert line_a["vacuum_batch_id"] is None

    # CHIỀU 1 AUTO-MATCH: MiniPC đẩy mẻ hoàn tất sau khi đã bấm DỪNG trên mobile
    # Trong cửa sổ chùm 1 (t0..t0+40s), tạo điểm tụt áp -42.0 kPa (-0.428 kg/cm²) và sâu -58.0 kPa (-0.591 kg/cm²)
    batch_start = datetime(2026, 12, 4, 22, 0, 0, tzinfo=VN_TZ)
    kpa_series = [-55.0] * 150
    for s in range(15, 30):
        kpa_series[s] = -42.0
    for s in range(60, 80):
        kpa_series[s] = -58.0
    vac_payload = _build_edge_payload(
        batch_uid="sha256-thung-43-night",
        flask_no=43,
        started_at=batch_start,
        p_sand_kpa_vals=kpa_series,
    )
    ing_resp = client.post(
        "/api/vacuum/batches",
        headers={"X-Edge-Api-Key": "edge-key-full"},
        json=vac_payload,
    )
    assert ing_resp.status_code == 201, ing_resp.text
    assert ing_resp.json()["matched_clusters"] == 3
    assert ing_resp.json()["synced_reports"] == 1

    # Kiểm tra BM.KTCN.04.02 đã tự động có vacuum_actual_min/max_kgcm2 dương & vacuum_batch_id!
    bm_rep2 = client.get(f"/api/reports/bm0402/{bm_id}", headers=duc1_hdr).json()
    line_a2 = next(ln for ln in bm_rep2["lines"] if ln["product_id"] == prod_a["id"])
    assert line_a2["vacuum_batch_id"] == ing_resp.json()["batch_id"]
    assert line_a2["vacuum_actual_min_kgcm2"] is not None
    assert line_a2["vacuum_actual_max_kgcm2"] is not None
    assert 0.40 <= line_a2["vacuum_actual_min_kgcm2"] <= 0.45
    assert 0.57 <= line_a2["vacuum_actual_max_kgcm2"] <= 0.61
    assert len(line_a2["lfc_clusters"]) == 2

    # Lưu sửa thủ công BM.KTCN.04.02 (PUT) -> phải giữ nguyên liên kết vacuum_batch_id & lfc_clusters
    put_bm = client.put(
        f"/api/reports/bm0402/{bm_id}",
        headers=duc1_hdr,
        json={
            "reporter_name": "Tổ trưởng Đúc 1",
            "notes": "Đã kiểm tra ghi chú tay",
            "pour_groups": [
                {
                    "group_code": pg["group_code"],
                    "vacuum_actual_min_kgcm2": pg["vacuum_actual_min_kgcm2"],
                    "vacuum_actual_max_kgcm2": pg["vacuum_actual_max_kgcm2"],
                    "pour_temp_c": pg["pour_temp_c"],
                    "pour_weight_kg": pg["pour_weight_kg"],
                    "pour_time_s": pg["pour_time_s"],
                    "pour_start_at": pg["pour_start_at"],
                }
                for pg in bm_rep2["pour_groups"]
            ],
            "lines": [
                {
                    "id": ln["id"],
                    "product_id": ln["product_id"],
                    "pour_group_code": ln["pour_group"]["group_code"] if ln["pour_group"] else None,
                    "heat_code": ln["heat_code"],
                    "cast_qty_text": ln["cast_qty_text"],
                    "vacuum_actual_min_kgcm2": ln["vacuum_actual_min_kgcm2"],
                    "vacuum_actual_max_kgcm2": ln["vacuum_actual_max_kgcm2"],
                    "pour_temp_actual_c": ln["pour_temp_actual_c"],
                    "pour_weight_kg": ln["pour_weight_kg"],
                    "pour_time_s": ln["pour_time_s"],
                    "pour_start_at": ln["pour_start_at"],
                    "anomaly_note": "Ghi chú thêm trên BM0402",
                    "vacuum_batch_id": ln["vacuum_batch_id"],
                    "vacuum_window_start_at": ln["vacuum_window_start_at"],
                    "vacuum_window_end_at": ln["vacuum_window_end_at"],
                    "flask_no": ln["flask_no"],
                    "pump_code": ln["pump_code"],
                    "lfc_flask_id": ln["lfc_flask_id"],
                    "lfc_line_key": ln["lfc_line_key"],
                }
                for ln in bm_rep2["lines"]
            ],
        },
    )
    assert put_bm.status_code == 200, put_bm.text
    bm_rep3 = put_bm.json()
    line_a3 = next(ln for ln in bm_rep3["lines"] if ln["product_id"] == prod_a["id"])
    assert line_a3["vacuum_batch_id"] == ing_resp.json()["batch_id"]
    assert line_a3["lfc_flask_id"] == flask["id"]
    assert len(line_a3["lfc_clusters"]) == 2

    # Sửa nhanh giây rót trên Chùm #1 -> cập nhật lại tốc độ trên BM.KTCN.04.02
    patch_c1 = client.patch(
        f"/api/lfc/clusters/{c1['id']}",
        headers=duc1_hdr,
        json={"pour_time_s": 50.0, "anomaly_note": "Rót chậm đầu vòi"},
    )
    assert patch_c1.status_code == 200
    assert patch_c1.json()["clusters"][0]["pour_speed_kgs"] == round(184.0 / 50.0, 2)

    # Test Offline batch sync idempotency
    offline_res = client.post(
        "/api/lfc/events/batch-sync",
        headers=duc1_hdr,
        json={
            "events": [
                {
                    "event_type": "POUR_START",
                    "cluster_id": c1["id"],
                    "client_event_id": "evt-s1",  # trùng evt-s1 -> skipped_duplicates=1
                    "pump_code": 2,
                    "parallel_flasks": 1,
                }
            ]
        },
    )
    assert offline_res.status_code == 200
    assert offline_res.json()["skipped_duplicates"] == 1


def test_direction2_vacuum_match_plc_failsafe_and_flask_cycle_reuse(
    client_and_sandbox, monkeypatch
) -> None:
    client, _ = client_and_sandbox
    duc1_hdr = login_headers(client, "duc1@vico.vn")
    admin_hdr = login_headers(client, "admin@vico.vn")

    client.put(
        "/api/vacuum/edge-config",
        headers=admin_hdr,
        json={
            "device_id": "MINIPC-DUC1",
            "base_url": "http://192.168.1.50:8010",
            "api_key": "edge-key-dir2",
            "timeout_sec": 1.0,
            "is_active": True,
        },
    )

    class FailingHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def put(self, url, json=None):
            raise ConnectionError("MiniPC unreachable")

    monkeypatch.setattr(vacuum_service.httpx, "Client", FailingHttpxClient)

    prods = client.get("/api/products/workshop-active", headers=duc1_hdr).json()
    prod = prods[0]

    # CHIỀU 2: MiniPC đẩy mẻ hoàn tất TRƯỚC khi Mobile bấm rót/dừng
    batch_start = datetime(2026, 12, 4, 23, 0, 0, tzinfo=VN_TZ)
    kpa_series = [-50.0] * 120
    for s in range(20, 45):
        kpa_series[s] = -39.2  # ~0.400 kg/cm²
    for s in range(45, 70):
        kpa_series[s] = -60.0  # ~0.612 kg/cm²
    ing_resp = client.post(
        "/api/vacuum/batches",
        headers={"X-Edge-Api-Key": "edge-key-dir2"},
        json=_build_edge_payload(
            batch_uid="sha256-dir2-thung-88",
            flask_no=88,
            started_at=batch_start,
            p_sand_kpa_vals=kpa_series,
        ),
    )
    assert ing_resp.status_code == 201, ing_resp.text
    vac_batch_id = ing_resp.json()["batch_id"]

    # Rung chèn Thùng #88 (cycle 1)
    f1 = client.post(
        "/api/lfc/flasks",
        headers=duc1_hdr,
        json={
            "report_date": "2026-12-04",
            "shift_code": "DUC1_CA_DEM",
            "flask_no": 88,
            "pump_code": 2,
            "parallel_flasks": 1,
            "clusters": [
                {
                    "cluster_seq": 1,
                    "product_id": prod["id"],
                    "product_name_snapshot": prod["name"],
                    "pcs_per_cluster": 2,
                    "weight_per_cluster_kg": 150.0,
                }
            ],
        },
    ).json()
    assert f1["cycle_no"] == 1
    c1_id = f1["clusters"][0]["id"]

    # Mobile bấm RÓT khi MiniPC offline -> fail-safe HTTP 200, plc_sync_status == FAILED
    t_pour_start = datetime(2026, 12, 4, 23, 0, 15, tzinfo=VN_TZ)
    r_start = client.post(
        f"/api/lfc/clusters/{c1_id}/pour-start",
        headers=duc1_hdr,
        json={"pump_code": 2, "parallel_flasks": 1, "started_at": t_pour_start.isoformat()},
    )
    assert r_start.status_code == 200, r_start.text
    c_started = r_start.json()["clusters"][0]
    assert c_started["plc_sync_status"] == "FAILED"
    assert "MiniPC unreachable" in (c_started["plc_sync_error"] or "")

    # Mobile bấm DỪNG -> tự khớp ngay với mẻ đã có từ MiniPC & đổ BM.KTCN.04.02
    r_stop = client.post(
        f"/api/lfc/clusters/{c1_id}/pour-stop",
        headers=duc1_hdr,
        json={"ended_at": (t_pour_start + timedelta(seconds=55)).isoformat()},
    )
    assert r_stop.status_code == 200, r_stop.text
    f1_done = r_stop.json()
    c_done = f1_done["clusters"][0]
    assert c_done["vacuum_batch_id"] == vac_batch_id
    assert c_done["vacuum_actual_min_kgcm2"] is not None
    assert c_done["vacuum_actual_max_kgcm2"] is not None
    assert 0.39 <= c_done["vacuum_actual_min_kgcm2"] <= 0.41
    assert 0.60 <= c_done["vacuum_actual_max_kgcm2"] <= 0.62

    bm_rep = client.get(
        f"/api/reports/bm0402/{f1_done['daily_report_id']}", headers=duc1_hdr
    ).json()
    assert bm_rep["lines"][0]["vacuum_batch_id"] == vac_batch_id

    # Tái sử dụng Số thùng #88 lần 2 trong cùng ca -> cycle_no == 2
    f2_resp = client.post(
        "/api/lfc/flasks",
        headers=duc1_hdr,
        json={
            "report_date": "2026-12-04",
            "shift_code": "DUC1_CA_DEM",
            "flask_no": 88,
            "pump_code": 1,
            "parallel_flasks": 1,
            "clusters": [
                {
                    "cluster_seq": 1,
                    "product_id": prod["id"],
                    "product_name_snapshot": prod["name"],
                    "pcs_per_cluster": 2,
                    "weight_per_cluster_kg": 150.0,
                }
            ],
        },
    )
    assert f2_resp.status_code == 201, f2_resp.text
    assert f2_resp.json()["cycle_no"] == 2


def test_thingsboard_config_push_and_dual_pump_shift_sync(
    client_and_sandbox, monkeypatch
) -> None:
    client, _ = client_and_sandbox
    duc1_hdr = login_headers(client, "duc1@vico.vn")
    admin_hdr = login_headers(client, "admin@vico.vn")

    # 1. Lưu cấu hình ThingsBoard (ẩn mật khẩu & token khi trả ra API)
    put_tb = client.put(
        "/api/vacuum/edge-config",
        headers=admin_hdr,
        json={
            "device_id": "MINIPC-DUC1",
            "base_url": "http://192.168.1.50:8010",
            "timeout_sec": 2.0,
            "is_active": True,
            "tb_enabled": True,
            "tb_base_url": "http://tb.vico.local:8080",
            "tb_device_id": "79c167e0-f089-11f1-932e-8de2b05d79fd",
            "tb_device_name": "DUC01_VACUUM_PUMP",
            "tb_username": "nccn@vico.vn",
            "tb_password": "tb-secret-password",
            "tb_device_access_token": "tb-dev-token-123",
            "tb_pressure_unit": "auto",
        },
    )
    assert put_tb.status_code == 200, put_tb.text
    tb_cfg = put_tb.json()
    assert tb_cfg["tb_enabled"] is True
    assert tb_cfg["has_tb_password"] is True
    assert tb_cfg["has_tb_access_token"] is True
    assert "tb-secret-password" not in put_tb.text
    assert "tb-dev-token-123" not in put_tb.text

    pub_status = client.get("/api/vacuum/edge-status", headers=duc1_hdr)
    assert pub_status.status_code == 200
    assert pub_status.json()["tb_enabled"] is True
    assert pub_status.json()["tb_device_name"] == "DUC01_VACUUM_PUMP"

    # Mock ThingsBoard + MiniPC Edge HTTP calls
    t_base = datetime(2026, 12, 5, 14, 0, 0, tzinfo=VN_TZ)
    # Hệ 1: -0.450 -> -0.520 kg/cm² (trả ở dạng kPa * 10 = -441 .. -510 để kiểm tra chế độ auto)
    # Hệ 2: -0.600 -> -0.680 kg/cm² (trả ở dạng kPa = -58.8 .. -66.7)
    p1_sand_series = [
        {"ts": int((t_base + timedelta(seconds=i)).timestamp() * 1000), "value": str(-450 - (i % 5) * 15)}
        for i in range(120)
    ]
    p1_src_series = [
        {"ts": int((t_base + timedelta(seconds=i)).timestamp() * 1000), "value": str(-490 - (i % 5) * 15)}
        for i in range(120)
    ]
    p2_sand_series = [
        {"ts": int((t_base + timedelta(seconds=i)).timestamp() * 1000), "value": str(-58.8 - (i % 4) * 2.5)}
        for i in range(120)
    ]
    p2_src_series = [
        {"ts": int((t_base + timedelta(seconds=i)).timestamp() * 1000), "value": str(-63.0 - (i % 4) * 2.5)}
        for i in range(120)
    ]

    edge_puts: list[dict] = []
    tb_events: list[dict] = []

    class MockHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def put(self, url, json=None):
            edge_puts.append({"url": url, "json": json})
            return SimpleNamespace(status_code=200, text="ok")

        def post(self, url, json=None, headers=None):
            if url.endswith("/api/auth/login"):
                return SimpleNamespace(status_code=200, json=lambda: {"token": "jwt-tb-mock"}, text="ok")
            tb_events.append({"url": url, "json": json})
            return SimpleNamespace(status_code=200, text="ok")

        def get(self, url, headers=None, params=None):
            if "/api/device/" in url:
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {
                        "id": {"id": "79c167e0-f089-11f1-932e-8de2b05d79fd"},
                        "name": "DUC01_VACUUM_PUMP",
                        "label": "HỆ THỐNG BƠM HÚT CHÂN KHÔNG",
                    },
                )
            if "/values/timeseries" in url:
                if params and params.get("startTs"):
                    return SimpleNamespace(
                        status_code=200,
                        json=lambda: {
                            "p_sand_1": p1_sand_series,
                            "p_source_1": p1_src_series,
                            "p_sand_2": p2_sand_series,
                            "p_source_2": p2_src_series,
                        },
                    )
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {
                        "p_sand_1": [p1_sand_series[0]],
                        "p_sand_2": [p2_sand_series[0]],
                    },
                )
            return SimpleNamespace(status_code=404, json=lambda: {}, text="not found")

    monkeypatch.setattr(vacuum_service.httpx, "Client", MockHttpxClient)
    monkeypatch.setattr(thingsboard_service.httpx, "Client", MockHttpxClient)

    # 2. Test endpoint kiểm tra kết nối ThingsBoard
    r_tb_test = client.post("/api/vacuum/thingsboard/test", headers=admin_hdr, json={})
    assert r_tb_test.status_code == 200, r_tb_test.text
    assert r_tb_test.json()["ok"] is True
    assert "p_sand_1" in r_tb_test.json()["latest_keys"]
    assert "p_sand_2" in r_tb_test.json()["latest_keys"]

    # 3. Xếp 2 thùng chạy song song trên 2 Hệ Bơm (1 thùng = 1 sản phẩm)
    prods = client.get("/api/products/workshop-active", headers=duc1_hdr).json()
    prod_1 = prods[0]
    prod_2 = prods[1] if len(prods) > 1 else prods[0]

    f1 = client.post(
        "/api/lfc/flasks",
        headers=duc1_hdr,
        json={
            "report_date": "2026-12-05",
            "shift_code": "DUC1_CA_NGAY",
            "flask_no": 11,
            "pump_code": 1,
            "parallel_flasks": 1,
            "clusters": [
                {
                    "cluster_seq": 1,
                    "product_id": prod_1["id"],
                    "product_name_snapshot": prod_1["name"],
                    "pcs_per_cluster": 4,
                    "weight_per_cluster_kg": 160.0,
                }
            ],
        },
    ).json()
    f2 = client.post(
        "/api/lfc/flasks",
        headers=duc1_hdr,
        json={
            "report_date": "2026-12-05",
            "shift_code": "DUC1_CA_NGAY",
            "flask_no": 22,
            "pump_code": 2,
            "parallel_flasks": 1,
            "clusters": [
                {
                    "cluster_seq": 1,
                    "product_id": prod_2["id"],
                    "product_name_snapshot": prod_2["name"],
                    "pcs_per_cluster": 2,
                    "weight_per_cluster_kg": 180.0,
                }
            ],
        },
    ).json()

    # Rót đồng thời Thùng #11 (Bơm 1) và Thùng #22 (Bơm 2)
    t_start1 = t_base + timedelta(seconds=10)
    t_start2 = t_base + timedelta(seconds=20)
    assert (
        client.post(
            f"/api/lfc/clusters/{f1['clusters'][0]['id']}/pour-start",
            headers=duc1_hdr,
            json={"pump_code": 1, "parallel_flasks": 1, "started_at": t_start1.isoformat()},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/lfc/clusters/{f2['clusters'][0]['id']}/pour-start",
            headers=duc1_hdr,
            json={"pump_code": 2, "parallel_flasks": 1, "started_at": t_start2.isoformat()},
        ).status_code
        == 200
    )

    # Kiểm tra lệnh đẩy xuống AnalogRecoder phân biệt line_no=1 vs line_no=2 và ThingsBoard nhận active_flasks cả 2 thùng
    assert edge_puts[0]["url"].endswith("/api/plc/metadata")
    assert edge_puts[1]["url"].endswith("/api/plc/metadata?line_no=2")
    assert any(
        ev["json"]["values"]["pour_event"] == "START" and ev["json"]["values"]["pump1_flask_no"] == 11 and ev["json"]["values"]["pump2_flask_no"] == 22
        for ev in tb_events
    )

    # Dừng rót cả 2 thùng
    assert (
        client.post(
            f"/api/lfc/clusters/{f1['clusters'][0]['id']}/pour-stop",
            headers=duc1_hdr,
            json={"ended_at": (t_start1 + timedelta(seconds=40)).isoformat()},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/lfc/clusters/{f2['clusters'][0]['id']}/pour-stop",
            headers=duc1_hdr,
            json={"ended_at": (t_start2 + timedelta(seconds=45)).isoformat()},
        ).status_code
        == 200
    )

    # 4. Nút bấm 1 chạm trên BM.KTCN.04.02: Kéo telemetry từ ThingsBoard & tạo báo cáo
    r_sync = client.post(
        "/api/vacuum/thingsboard/sync-shift",
        headers=duc1_hdr,
        json={"report_date": "2026-12-05", "shift_code": "DUC1_CA_NGAY"},
    )
    assert r_sync.status_code == 200, r_sync.text
    sync_body = r_sync.json()
    assert sync_body["tb_connected"] is True
    assert sync_body["synced_flasks"] == 2
    assert sync_body["synced_lines"] == 2
    assert sync_body["tb_batches_created"] == 2
    assert sync_body["tb_samples_pulled"] > 50

    bm_rep = client.get(
        f"/api/reports/bm0402/{sync_body['daily_report_id']}", headers=duc1_hdr
    ).json()
    assert len(bm_rep["lines"]) == 2
    line_p1 = next(ln for ln in bm_rep["lines"] if ln["flask_no"] == 11)
    line_p2 = next(ln for ln in bm_rep["lines"] if ln["flask_no"] == 22)

    # Bơm 1 dao động quanh 0.46..0.52 kg/cm²; Bơm 2 dao động quanh 0.60..0.68 kg/cm² (không bị trộn chéo!)
    assert line_p1["vacuum_batch_id"] is not None
    assert line_p2["vacuum_batch_id"] is not None
    assert line_p1["vacuum_batch_id"] != line_p2["vacuum_batch_id"]
    assert 0.44 <= line_p1["vacuum_actual_min_kgcm2"] <= 0.48
    assert 0.50 <= line_p1["vacuum_actual_max_kgcm2"] <= 0.54
    assert 0.58 <= line_p2["vacuum_actual_min_kgcm2"] <= 0.62
    assert 0.65 <= line_p2["vacuum_actual_max_kgcm2"] <= 0.70

    # Kiểm tra API chi tiết đường cong 1 Hz trả về đúng nguồn THINGSBOARD
    detail_p2 = client.get(
        f"/api/vacuum/batches/{line_p2['vacuum_batch_id']}", headers=duc1_hdr
    ).json()
    assert detail_p2["batch"]["source"] == "THINGSBOARD"
    assert detail_p2["batch"]["pump_code"] == 2
    assert len(detail_p2["samples"]) > 20


def test_bm0402_manual_plan_lines_thingsboard_time_match(
    client_and_sandbox, monkeypatch
) -> None:
    """Nạp KH đúc trực tiếp vào BM.KTCN.04.02 (không dùng Bãi rót Mobile), điền Giờ rót + TG rót -> bấm lấy ThingsBoard khớp cả trước & sau 00h ca đêm."""
    client, _ = client_and_sandbox
    duc1_hdr = login_headers(client, "duc1@vico.vn")
    admin_hdr = login_headers(client, "admin@vico.vn")

    client.put(
        "/api/vacuum/edge-config",
        headers=admin_hdr,
        json={
            "device_id": "MINIPC-DUC1",
            "tb_enabled": True,
            "tb_base_url": "http://tb.vico.local:8080",
            "tb_device_id": "79c167e0-f089-11f1-932e-8de2b05d79fd",
            "tb_device_name": "DUC01_VACUUM_PUMP",
            "tb_username": "nccn@vico.vn",
            "tb_password": "tb-secret-password",
            "tb_pressure_unit": "auto",
        },
    )

    workshops = client.get("/api/catalog/workshops", headers=duc1_hdr).json()
    duc1_ws = next(w for w in workshops if w["code"] == "PX_DUC_1")
    prods = client.get("/api/products/workshop-active", headers=duc1_hdr).json()
    prod_a = prods[0]
    prod_b = prods[1] if len(prods) > 1 else prods[0]

    # Tạo BM.KTCN.04.02 ca đêm ngày 2026-12-06 (3 dòng từ Kế hoạch đúc, không có LfcFlask)
    # Dòng 1: rót lúc 22:15:10 (ngày 06), chọn rõ pump_code=1 (-0.50)
    # Dòng 2: rót lúc 00:20:05 (sau nửa đêm -> ngày 07), chỉ định pump_code=2 (-0.64)
    # Dòng 3: rót lúc 22:15:10 nhưng bỏ trống pump_code -> phải bị bỏ qua và trả cảnh báo
    r_create = client.post(
        "/api/reports/bm0402",
        headers=duc1_hdr,
        json={
            "workshop_unit_id": duc1_ws["id"],
            "report_date": "2026-12-06",
            "shift_code": "DUC1_CA_DEM",
            "shift_label": "Ca đêm 06/12 → 07/12",
            "reporter_name": "Phụ trách đúc 1",
            "lines": [
                {
                    "product_id": prod_a["id"],
                    "heat_code": "ME-DEM-01",
                    "cast_qty_text": "10x4",
                    "pour_weight_kg": 184.0,
                    "pour_time_s": 40.0,
                    "pour_start_at": "22:15:10",
                    "pump_code": 1,
                },
                {
                    "product_id": prod_b["id"],
                    "heat_code": "ME-DEM-02",
                    "cast_qty_text": "3hx1",
                    "pour_weight_kg": 150.0,
                    "pour_time_s": 35.0,
                    "pour_start_at": "00:20:05",
                    "pump_code": 2,
                },
                {
                    "product_id": prod_a["id"],
                    "heat_code": "ME-DEM-03",
                    "cast_qty_text": "2x1",
                    "pour_weight_kg": 120.0,
                    "pour_time_s": 30.0,
                    "pour_start_at": "22:15:10",
                },
            ],
        },
    )
    assert r_create.status_code == 201, r_create.text
    rep_id = r_create.json()["id"]

    t_2215 = datetime(2026, 12, 6, 22, 15, 0, tzinfo=VN_TZ)
    t_0020 = datetime(2026, 12, 7, 0, 20, 0, tzinfo=VN_TZ)

    # Hệ 1 hút sâu lúc 22:15 (~ -0.51 kg/cm²), Hệ 2 nghỉ (~ -0.02 kg/cm²)
    # Hệ 2 hút sâu lúc 00:20 (~ -0.65 kg/cm²)
    p1_sand = [
        {"ts": int((t_2215 + timedelta(seconds=i)).timestamp() * 1000), "value": str(-49.0 - (i % 3) * 1.5)}
        for i in range(60)
    ] + [
        {"ts": int((t_0020 + timedelta(seconds=i)).timestamp() * 1000), "value": "-1.5"}
        for i in range(60)
    ]
    p2_sand = [
        {"ts": int((t_2215 + timedelta(seconds=i)).timestamp() * 1000), "value": "-1.2"}
        for i in range(60)
    ] + [
        {"ts": int((t_0020 + timedelta(seconds=i)).timestamp() * 1000), "value": str(-62.0 - (i % 4) * 1.8)}
        for i in range(60)
    ]

    class MockTbClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, json=None, headers=None):
            if url.endswith("/api/auth/login"):
                return SimpleNamespace(status_code=200, json=lambda: {"token": "jwt-manual-match"}, text="ok")
            return SimpleNamespace(status_code=200, text="ok")

        def get(self, url, headers=None, params=None):
            if "/api/device/" in url:
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"id": {"id": "79c167e0-f089-11f1-932e-8de2b05d79fd"}, "name": "DUC01_VACUUM_PUMP"},
                )
            if "/values/timeseries" in url:
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"p_sand_1": p1_sand, "p_sand_2": p2_sand},
                )
            return SimpleNamespace(status_code=404, json=lambda: {})

    monkeypatch.setattr(thingsboard_service.httpx, "Client", MockTbClient)

    r_sync = client.post(
        "/api/vacuum/thingsboard/sync-shift",
        headers=duc1_hdr,
        json={"report_date": "2026-12-06", "shift_code": "DUC1_CA_DEM"},
    )
    assert r_sync.status_code == 200, r_sync.text
    sync_out = r_sync.json()
    assert sync_out["daily_report_id"] == rep_id
    assert sync_out["synced_lines"] == 2
    assert sync_out["tb_batches_created"] == 2
    assert any("chưa chọn Bơm 1/2" in w for w in sync_out["warnings"])

    bm_after = client.get(f"/api/reports/bm0402/{rep_id}", headers=duc1_hdr).json()
    ln1, ln2, ln3 = bm_after["lines"][0], bm_after["lines"][1], bm_after["lines"][2]
    assert ln1["pump_code"] == 1
    assert ln1["vacuum_batch_id"] is not None
    assert ln1["vacuum_source"] == "P_SAND"
    assert 0.48 <= ln1["vacuum_actual_min_kgcm2"] <= 0.54
    assert ln2["pump_code"] == 2
    assert ln2["vacuum_batch_id"] is not None
    assert ln2["vacuum_source"] == "P_SAND"
    assert 0.61 <= ln2["vacuum_actual_min_kgcm2"] <= 0.70
    assert ln3["vacuum_batch_id"] is None
    assert ln3["vacuum_actual_min_kgcm2"] is None


def test_lfc_bulk_assign_and_pump_switch_guard(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    duc1_hdr = login_headers(client, "duc1@vico.vn")
    prods = client.get("/api/products/workshop-active", headers=duc1_hdr).json()
    prod = prods[0]

    # 1. Gán hàng loạt thùng 1,2,3 vào Bơm 1 và thùng 5,6 vào Bơm 2
    r_p1 = client.post(
        "/api/lfc/flasks/bulk-assign",
        headers=duc1_hdr,
        json={
            "report_date": "2026-12-06",
            "shift_code": "DUC1_CA_DEM",
            "product_id": prod["id"],
            "product_name_snapshot": prod["name"],
            "pcs_per_cluster": 1,
            "weight_per_cluster_kg": 535.0,
            "pump_code": 1,
            "flask_nos": [1, 2, 3],
        },
    )
    assert r_p1.status_code == 201, r_p1.text
    p1_flasks = r_p1.json()
    assert [f["flask_no"] for f in p1_flasks] == [1, 2, 3]
    assert all(f["status"] == "READY_TO_POUR" and f["pump_code"] == 1 for f in p1_flasks)
    assert all(len(f["clusters"]) == 1 for f in p1_flasks)

    r_p2 = client.post(
        "/api/lfc/flasks/bulk-assign",
        headers=duc1_hdr,
        json={
            "report_date": "2026-12-06",
            "shift_code": "DUC1_CA_DEM",
            "product_id": prod["id"],
            "product_name_snapshot": prod["name"],
            "pcs_per_cluster": 1,
            "weight_per_cluster_kg": 535.0,
            "pump_code": 2,
            "flask_nos": [5, 6],
        },
    )
    assert r_p2.status_code == 201, r_p2.text
    assert [f["pump_code"] for f in r_p2.json()] == [2, 2]

    # 2. Chặn trùng số thùng hàng loạt (chứa số 2 đã gán) -> 409 và không tạo nửa vời số 9
    r_dup = client.post(
        "/api/lfc/flasks/bulk-assign",
        headers=duc1_hdr,
        json={
            "report_date": "2026-12-06",
            "shift_code": "DUC1_CA_DEM",
            "product_id": prod["id"],
            "pump_code": 2,
            "flask_nos": [2, 9],
        },
    )
    assert r_dup.status_code == 409
    all_flasks = client.get(
        "/api/lfc/flasks?report_date=2026-12-06&shift_code=DUC1_CA_DEM",
        headers=duc1_hdr,
    ).json()
    assert all(f["flask_no"] != 9 for f in all_flasks)

    # 3. Đổi bơm TRƯỚC khi rót -> cho phép (200)
    f3 = p1_flasks[2]
    f3_id = f3["id"]
    f3_cid = f3["clusters"][0]["id"]
    r_switch_ok = client.put(
        f"/api/lfc/flasks/{f3_id}",
        headers=duc1_hdr,
        json={"pump_code": 2},
    )
    assert r_switch_ok.status_code == 200, r_switch_ok.text
    assert r_switch_ok.json()["pump_code"] == 2

    # 4. Bắt đầu rót -> thử đổi bơm về 1 phải bị chặn (409)
    r_start = client.post(
        f"/api/lfc/clusters/{f3_cid}/pour-start",
        headers=duc1_hdr,
        json={"pump_code": 2, "parallel_flasks": 1},
    )
    assert r_start.status_code == 200, r_start.text
    r_switch_pouring = client.put(
        f"/api/lfc/flasks/{f3_id}",
        headers=duc1_hdr,
        json={"pump_code": 1},
    )
    assert r_switch_pouring.status_code == 409

    # 5. Dừng rót -> thử đổi bơm về 1 vẫn phải bị chặn (409)
    r_stop = client.post(
        f"/api/lfc/clusters/{f3_cid}/pour-stop",
        headers=duc1_hdr,
        json={},
    )
    assert r_stop.status_code == 200, r_stop.text
    r_switch_poured = client.put(
        f"/api/lfc/flasks/{f3_id}",
        headers=duc1_hdr,
        json={"pump_code": 1},
    )
    assert r_switch_poured.status_code == 409


def test_lfc_offline_batch_sync_returns_failed_event_ids(
    client_and_sandbox, monkeypatch
) -> None:
    client, _ = client_and_sandbox
    duc1_hdr = login_headers(client, "duc1@vico.vn")

    prods = client.get("/api/products/workshop-active", headers=duc1_hdr).json()
    prod = prods[0]

    # Tạo 2 thùng sẵn sàng rót
    assign_resp = client.post(
        "/api/lfc/flasks/bulk-assign",
        headers=duc1_hdr,
        json={
            "report_date": "2026-12-07",
            "shift_code": "DUC1_CA_DEM",
            "product_id": prod["id"],
            "product_name_snapshot": prod["name"],
            "pcs_per_cluster": 1,
            "weight_per_cluster_kg": 400.0,
            "pump_code": 1,
            "flask_nos": [11, 12],
        },
    )
    assert assign_resp.status_code == 201, assign_resp.text
    flasks = assign_resp.json()
    c1_id = flasks[0]["clusters"][0]["id"]
    c2_id = flasks[1]["clusters"][0]["id"]

    # Bắt đầu rót trước c1 với client_event_id = "evt-dup-1"
    start_resp = client.post(
        f"/api/lfc/clusters/{c1_id}/pour-start",
        headers=duc1_hdr,
        json={"pump_code": 1, "parallel_flasks": 1, "client_event_id": "evt-dup-1"},
    )
    assert start_resp.status_code == 200, start_resp.text

    def _boom_patch(*args, **kwargs):
        raise RuntimeError("Simulated DB/unexpected error")

    monkeypatch.setattr(lfc_ops_service, "patch_cluster", _boom_patch)

    sync_resp = client.post(
        "/api/lfc/events/batch-sync",
        headers=duc1_hdr,
        json={
            "events": [
                {
                    "event_type": "POUR_START",
                    "cluster_id": c1_id,
                    "client_event_id": "evt-dup-1",
                    "pump_code": 1,
                    "parallel_flasks": 1,
                },
                {
                    "event_type": "POUR_START",
                    "cluster_id": c2_id,
                    "client_event_id": "evt-ok-2",
                    "pump_code": 1,
                    "parallel_flasks": 1,
                },
                {
                    "event_type": "UNSUPPORTED_OP",
                    "cluster_id": c2_id,
                    "client_event_id": "evt-bad-type",
                },
                {
                    "event_type": "POUR_START",
                    "cluster_id": 999999,
                    "client_event_id": "evt-missing-404",
                    "pump_code": 1,
                    "parallel_flasks": 1,
                },
                {
                    "event_type": "CLUSTER_PATCH",
                    "cluster_id": c2_id,
                    "client_event_id": "evt-unexpected-exc",
                    "pour_time_s": 25.0,
                },
            ]
        },
    )
    assert sync_resp.status_code == 200, sync_resp.text
    body = sync_resp.json()
    assert body["processed"] == 1
    assert body["skipped_duplicates"] == 1
    assert body["failed_event_ids"] == [
        "evt-bad-type",
        "evt-missing-404",
        "evt-unexpected-exc",
    ]
    assert len(body["errors"]) == 3

    # Kiểm tra event hợp lệ evt-ok-2 thực sự đã được lưu trên c2
    flasks_after = client.get(
        "/api/lfc/flasks?report_date=2026-12-07&shift_code=DUC1_CA_DEM",
        headers=duc1_hdr,
    ).json()
    f2_after = next(f for f in flasks_after if f["id"] == flasks[1]["id"])
    assert f2_after["status"] == "POURING"
    assert f2_after["clusters"][0]["status"] == "POURING"

    # Gửi lại evt-ok-2 -> phải bị bỏ qua do đã lưu client_event_id thành công
    retry_resp = client.post(
        "/api/lfc/events/batch-sync",
        headers=duc1_hdr,
        json={
            "events": [
                {
                    "event_type": "POUR_START",
                    "cluster_id": c2_id,
                    "client_event_id": "evt-ok-2",
                    "pump_code": 1,
                    "parallel_flasks": 1,
                }
            ]
        },
    )
    assert retry_resp.status_code == 200
    assert retry_resp.json()["skipped_duplicates"] == 1
    assert retry_resp.json()["processed"] == 0
    assert retry_resp.json()["failed_event_ids"] == []


def test_lfc_and_vacuum_get_endpoints_block_non_duc1_workshops(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    endpoints = [
        "/api/lfc/plans",
        "/api/lfc/flasks",
        "/api/vacuum/batches",
        "/api/vacuum/edge-status",
    ]

    for blocked_email in ("hoanthien@vico.vn", "gcck@vico.vn"):
        hdr = login_headers(client, blocked_email)
        for ep in endpoints:
            resp = client.get(ep, headers=hdr)
            assert resp.status_code == 403, f"{blocked_email} {ep}: {resp.status_code} {resp.text}"

    for allowed_email in (
        "duc1@vico.vn",
        "admin@vico.vn",
        "kscl@vico.vn",
        "kysu.nccn@vico.vn",
    ):
        hdr = login_headers(client, allowed_email)
        for ep in endpoints:
            resp = client.get(ep, headers=hdr)
            assert resp.status_code == 200, f"{allowed_email} {ep}: {resp.status_code} {resp.text}"


def test_plc_delta_kgcm2_p_sand_zero_fallback_to_p_source_with_median_filter_and_png_marker(
    client_and_sandbox, monkeypatch
) -> None:
    """PLC Delta gửi kg/cm², p_sand=0 -> fallback p_source có lọc gai 1s nhưng giữ tụt áp thật 4s, giữ nguyên chấm đỏ cả chặn dưới & trên, PNG có (N)."""
    from app.services import bm0402_image_exporter

    client, _ = client_and_sandbox
    duc1_hdr = login_headers(client, "duc1@vico.vn")
    admin_hdr = login_headers(client, "admin@vico.vn")

    client.put(
        "/api/vacuum/edge-config",
        headers=admin_hdr,
        json={
            "device_id": "MINIPC-DUC1",
            "tb_enabled": True,
            "tb_base_url": "http://tb.vico.local:8080",
            "tb_device_id": "79c167e0-f089-11f1-932e-8de2b05d79fd",
            "tb_device_name": "DUC01_VACUUM_PUMP",
            "tb_username": "nccn@vico.vn",
            "tb_password": "tb-secret-password",
            "tb_pressure_unit": "kgcm2",
        },
    )

    workshops = client.get("/api/catalog/workshops", headers=duc1_hdr).json()
    duc1_ws = next(w for w in workshops if w["code"] == "PX_DUC_1")
    prods = client.get("/api/products/workshop-active", headers=duc1_hdr).json()
    prod = prods[0]

    # Tạo 3 dòng có req_vacuum_text = "0,45 - 0,58" để kiểm tra cả chặn dưới lẫn chặn trên
    r_create = client.post(
        "/api/reports/bm0402",
        headers=duc1_hdr,
        json={
            "workshop_unit_id": duc1_ws["id"],
            "report_date": "2026-12-10",
            "shift_code": "DUC1_CA_NGAY",
            "shift_label": "Ca ngày 10/12",
            "reporter_name": "Phụ trách đúc 1",
            "lines": [
                {
                    "product_id": prod["id"],
                    "cast_qty_text": "1x1",
                    "pour_time_s": 10.0,
                    "pour_start_at": "08:00:00",
                    "pump_code": 1,
                    "req_vacuum_text": "0,45 - 0,58",
                },
                {
                    "product_id": prod["id"],
                    "cast_qty_text": "1x1",
                    "pour_time_s": 10.0,
                    "pour_start_at": "08:02:00",
                    "pump_code": 1,
                    "req_vacuum_text": "0,45 - 0,58",
                },
                {
                    "product_id": prod["id"],
                    "cast_qty_text": "1x1",
                    "pour_time_s": 10.0,
                    "pour_start_at": "08:04:00",
                    "pump_code": 1,
                    "req_vacuum_text": "0,45 - 0,58",
                },
            ],
        },
    )
    assert r_create.status_code == 201, r_create.text
    rep_id = r_create.json()["id"]

    t0 = datetime(2026, 12, 10, 8, 0, 0, tzinfo=VN_TZ)
    t1 = datetime(2026, 12, 10, 8, 2, 0, tzinfo=VN_TZ)
    t2 = datetime(2026, 12, 10, 8, 4, 0, tzinfo=VN_TZ)

    # Cửa sổ 1: ổn định -0.52 với 1 giây gai tụt -0.20 (phải bị lọc bỏ -> không đỏ)
    # Cửa sổ 2: tụt áp thật kéo dài 4 giây -0.35 (phải giữ nguyên -> đỏ chặn dưới)
    # Cửa sổ 3: kéo sâu -0.65 (phải đỏ chặn trên)
    p1_src = []
    p1_sand = []
    for i in range(11):
        val = -0.20 if i == 5 else -0.52
        ts_ms = int((t0 + timedelta(seconds=i)).timestamp() * 1000)
        p1_src.append({"ts": ts_ms, "value": str(val)})
        p1_sand.append({"ts": ts_ms, "value": "0"})
    for i in range(11):
        val = -0.35 if 4 <= i <= 7 else -0.52
        ts_ms = int((t1 + timedelta(seconds=i)).timestamp() * 1000)
        p1_src.append({"ts": ts_ms, "value": str(val)})
        p1_sand.append({"ts": ts_ms, "value": "0"})
    for i in range(11):
        ts_ms = int((t2 + timedelta(seconds=i)).timestamp() * 1000)
        p1_src.append({"ts": ts_ms, "value": "-0.65"})
        p1_sand.append({"ts": ts_ms, "value": "0"})

    class MockTbClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, json=None, headers=None):
            if url.endswith("/api/auth/login"):
                return SimpleNamespace(status_code=200, json=lambda: {"token": "jwt-delta"}, text="ok")
            return SimpleNamespace(status_code=200, text="ok")

        def get(self, url, headers=None, params=None):
            if "/api/device/" in url:
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"id": {"id": "79c167e0-f089-11f1-932e-8de2b05d79fd"}, "name": "DUC01_VACUUM_PUMP"},
                )
            if "/values/timeseries" in url:
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"p_source_1": p1_src, "p_sand_1": p1_sand},
                )
            return SimpleNamespace(status_code=404, json=lambda: {})

    monkeypatch.setattr(thingsboard_service.httpx, "Client", MockTbClient)

    r_sync = client.post(
        "/api/vacuum/thingsboard/sync-shift",
        headers=duc1_hdr,
        json={"report_date": "2026-12-10", "shift_code": "DUC1_CA_NGAY"},
    )
    assert r_sync.status_code == 200, r_sync.text

    bm = client.get(f"/api/reports/bm0402/{rep_id}", headers=duc1_hdr).json()
    ln_spike, ln_real_dip, ln_high = bm["lines"]

    assert ln_spike["vacuum_source"] == "P_SOURCE"
    assert ln_spike["vacuum_actual_min_kgcm2"] == pytest.approx(0.52, abs=0.005)
    assert ln_spike["vacuum_actual_max_kgcm2"] == pytest.approx(0.52, abs=0.005)
    assert ln_spike["violation_flags_json"]["vacuum"] is False

    assert ln_real_dip["vacuum_source"] == "P_SOURCE"
    assert ln_real_dip["vacuum_actual_min_kgcm2"] == pytest.approx(0.35, abs=0.005)
    assert ln_real_dip["violation_flags_json"]["vacuum"] is True

    assert ln_high["vacuum_source"] == "P_SOURCE"
    assert ln_high["vacuum_actual_max_kgcm2"] == pytest.approx(0.65, abs=0.005)
    assert ln_high["violation_flags_json"]["vacuum"] is True

    # Kiểm tra helper hiển thị (N) và xuất PNG thành công
    assert bm0402_image_exporter._fmt_act_vac(0.48, 0.55, "P_SOURCE") == "0,48 - 0,55 (N)"
    assert bm0402_image_exporter._fmt_act_vac(0.48, 0.55, "P_SAND") == "0,48 - 0,55"
    r_png = client.get(f"/api/reports/bm0402/{rep_id}/export-image.png", headers=duc1_hdr)
    assert r_png.status_code == 200
    assert r_png.headers["content-type"] == "image/png"
    assert r_png.content[:8] == b"\x89PNG\r\n\x1a\n"


def test_plc_delta_kgcm2_p_sand_overflow_does_not_corrupt_unit_detection() -> None:
    """Giá trị tràn PLC Delta (32767, -999, 5.0) trên p_sand không làm sai detect_tb_series_unit và lưu p_sand=None."""
    assert thingsboard_service.detect_tb_series_unit([-0.55, -0.52, 32767.0, -999.0], "auto") == "kgcm2"
    assert thingsboard_service.detect_tb_series_unit([32767.0, 9999.0, 0.0], "auto") == "kgcm2"

    t0 = datetime(2026, 12, 11, 9, 0, 0, tzinfo=VN_TZ)
    overflow_vals = [32767.0, -999.0, 5.0, 32767.0, -999.0, 5.0]
    raw_json = {
        "p_source_1": [
            {"ts": int((t0 + timedelta(seconds=i)).timestamp() * 1000), "value": "-0.55"}
            for i in range(6)
        ],
        "p_sand_1": [
            {"ts": int((t0 + timedelta(seconds=i)).timestamp() * 1000), "value": str(overflow_vals[i])}
            for i in range(6)
        ],
    }
    samples = thingsboard_service._build_line_samples_from_tb(
        raw_json, line_no=1, unit_mode="auto"
    )
    assert len(samples) == 6
    assert all(s["p_sand_kpa"] is None and s["p_sand_kgcm2"] is None for s in samples)
    assert all(s["delta_p_kpa"] is None and s["delta_p_kgcm2"] is None for s in samples)
    assert all(s["p_source_kgcm2"] == pytest.approx(-0.55, abs=0.005) for s in samples)

    sample_objs = [
        SimpleNamespace(
            recorded_at=s["recorded_at"],
            p_sand_kpa=s["p_sand_kpa"],
            p_sand_kgcm2=s["p_sand_kgcm2"],
            p_source_kpa=s["p_source_kpa"],
            p_source_kgcm2=s["p_source_kgcm2"],
        )
        for s in samples
    ]
    stats = vacuum_service.compute_window_vacuum_stats(
        sample_objs, t0, t0 + timedelta(seconds=5)
    )
    assert stats["source"] == "P_SOURCE"
    assert stats["min_kgcm2"] == pytest.approx(0.55, abs=0.005)
    assert stats["max_kgcm2"] == pytest.approx(0.55, abs=0.005)


def test_p_sand_connected_mid_pour_drop_is_not_masked() -> None:
    """Khi p_sand đang cắm (-0.55 kg/cm²) mà tụt về 0.0 giữa chừng 2 giây -> vẫn giữ P_SAND và min=0.0."""
    t0 = datetime(2026, 12, 11, 10, 0, 0, tzinfo=VN_TZ)
    sand_series = [-0.55, -0.55, -0.54, 0.0, 0.0, -0.55, -0.56, -0.55]
    samples = [
        SimpleNamespace(
            recorded_at=t0 + timedelta(seconds=i),
            p_sand_kgcm2=v,
            p_sand_kpa=round(v * 98.0665, 3),
            p_source_kgcm2=-0.60,
            p_source_kpa=round(-0.60 * 98.0665, 3),
        )
        for i, v in enumerate(sand_series)
    ]
    stats = vacuum_service.compute_window_vacuum_stats(
        samples, t0, t0 + timedelta(seconds=len(sand_series) - 1)
    )
    assert stats["source"] == "P_SAND"
    assert stats["min_kgcm2"] == 0.0
    assert stats["max_kgcm2"] == pytest.approx(0.56, abs=0.005)


def test_mobile_pour_stop_auto_syncs_thingsboard_by_flask_pump_code(
    client_and_sandbox, monkeypatch
) -> None:
    """Không dùng MiniPC: bấm DỪNG trên mobile với thùng gán Bơm 2 tự kéo ThingsBoard p_source_2 và đổ BM.KTCN.04.02."""
    client, _ = client_and_sandbox
    duc1_hdr = login_headers(client, "duc1@vico.vn")
    admin_hdr = login_headers(client, "admin@vico.vn")

    client.put(
        "/api/vacuum/edge-config",
        headers=admin_hdr,
        json={
            "device_id": "MINIPC-DUC1",
            "base_url": "",
            "is_active": False,
            "tb_enabled": True,
            "tb_base_url": "http://tb.vico.local:8080",
            "tb_device_id": "79c167e0-f089-11f1-932e-8de2b05d79fd",
            "tb_device_name": "DUC01_VACUUM_PUMP",
            "tb_username": "nccn@vico.vn",
            "tb_password": "tb-secret-password",
            "tb_pressure_unit": "kgcm2",
        },
    )

    prods = client.get("/api/products/workshop-active", headers=duc1_hdr).json()
    prod = prods[0]

    r_create = client.post(
        "/api/lfc/flasks",
        headers=duc1_hdr,
        json={
            "report_date": "2026-12-12",
            "shift_code": "DUC1_CA_NGAY",
            "flask_no": 42,
            "pump_code": 2,
            "parallel_flasks": 1,
            "mark_ready": True,
            "clusters": [
                {
                    "cluster_seq": 1,
                    "product_id": prod["id"],
                    "product_name_snapshot": prod["name"],
                    "pcs_per_cluster": 2,
                    "weight_per_cluster_kg": 180.0,
                }
            ],
        },
    )
    assert r_create.status_code == 201, r_create.text
    flask = r_create.json()
    cid = flask["clusters"][0]["id"]

    t_start = datetime(2026, 12, 12, 14, 0, 0, tzinfo=VN_TZ)
    t_end = t_start + timedelta(seconds=20)
    p1_src = [
        {"ts": int((t_start + timedelta(seconds=i)).timestamp() * 1000), "value": "-0.10"}
        for i in range(21)
    ]
    p2_src = [
        {"ts": int((t_start + timedelta(seconds=i)).timestamp() * 1000), "value": "-0.58"}
        for i in range(21)
    ]
    p2_sand = [
        {"ts": int((t_start + timedelta(seconds=i)).timestamp() * 1000), "value": "0"}
        for i in range(21)
    ]

    class MockTbClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, json=None, headers=None):
            if url.endswith("/api/auth/login"):
                return SimpleNamespace(status_code=200, json=lambda: {"token": "jwt-stop"}, text="ok")
            return SimpleNamespace(status_code=200, text="ok")

        def get(self, url, headers=None, params=None):
            if "/api/device/" in url:
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"id": {"id": "79c167e0-f089-11f1-932e-8de2b05d79fd"}, "name": "DUC01_VACUUM_PUMP"},
                )
            if "/values/timeseries" in url:
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"p_source_1": p1_src, "p_source_2": p2_src, "p_sand_2": p2_sand},
                )
            return SimpleNamespace(status_code=404, json=lambda: {})

    monkeypatch.setattr(thingsboard_service.httpx, "Client", MockTbClient)

    r_start = client.post(
        f"/api/lfc/clusters/{cid}/pour-start",
        headers=duc1_hdr,
        json={"pump_code": 2, "parallel_flasks": 1, "started_at": t_start.isoformat()},
    )
    assert r_start.status_code == 200, r_start.text
    assert r_start.json()["clusters"][0]["plc_sync_status"] == "SKIPPED"

    r_stop = client.post(
        f"/api/lfc/clusters/{cid}/pour-stop",
        headers=duc1_hdr,
        json={"ended_at": t_end.isoformat()},
    )
    assert r_stop.status_code == 200, r_stop.text
    stopped = r_stop.json()
    cl = stopped["clusters"][0]
    assert cl["vacuum_source"] == "P_SOURCE"
    assert cl["vacuum_actual_min_kgcm2"] == pytest.approx(0.58, abs=0.005)
    assert cl["vacuum_actual_max_kgcm2"] == pytest.approx(0.58, abs=0.005)
    assert stopped["daily_report_id"] is not None

    bm = client.get(f"/api/reports/bm0402/{stopped['daily_report_id']}", headers=duc1_hdr).json()
    ln = bm["lines"][0]
    assert ln["pump_code"] == 2
    assert ln["vacuum_source"] == "P_SOURCE"
    assert ln["vacuum_actual_min_kgcm2"] == pytest.approx(0.58, abs=0.005)


