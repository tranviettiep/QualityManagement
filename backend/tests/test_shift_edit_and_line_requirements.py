from app.services.bm0402_service import parse_requirement_text
from tests.conftest import login_headers


def test_parse_requirement_text_paper_formats():
    assert parse_requirement_text(">0,55") == (0.55, None)
    assert parse_requirement_text("0,4") == (0.4, 0.4)
    assert parse_requirement_text("0,4 - 0,6") == (0.4, 0.6)
    assert parse_requirement_text("-0,45 ÷ -0,6 kg/cm²") == (0.45, 0.6)
    assert parse_requirement_text("1560-1580") == (1560, 1580)
    assert parse_requirement_text("15 - 25 kg/s") == (15, 25)
    assert parse_requirement_text("<5") == (None, 5)
    assert parse_requirement_text("Max") == (None, None)
    assert parse_requirement_text("") == (None, None)


def _duc_context(client):
    headers = login_headers(client, "duc1@vico.vn")
    ws = next(
        w for w in client.get("/api/catalog/workshops", headers=headers).json()
        if w["code"] == "PX_DUC_1"
    )
    prods = {
        p["code"]: p["id"]
        for p in client.get("/api/products/workshop-active", headers=headers).json()
    }
    return headers, ws, prods


def _line(prod_id, **extra):
    base = {
        "product_id": prod_id,
        "cast_qty_text": "4hx1",
        "vacuum_actual_min_kgcm2": 0.58,
        "vacuum_actual_max_kgcm2": 0.64,
        "pour_temp_actual_c": 1580.0,
        "pour_weight_kg": 272.0,
        "pour_time_s": 20.0,
    }
    base.update(extra)
    return base


def _create(client, headers, ws_id, report_date, lines):
    resp = client.post(
        "/api/reports/bm0402",
        headers=headers,
        json={
            "workshop_unit_id": ws_id,
            "report_date": report_date,
            "shift_code": "DUC1_CA_DEM",
            "shift_label": "Ca đêm",
            "reporter_name": "Tổ trưởng",
            "lines": lines,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_bm0402_line_requirement_overrides_drive_violations_and_png(client_and_sandbox):
    client, _ = client_and_sandbox
    headers, ws, prods = _duc_context(client)

    rep = _create(
        client,
        headers,
        ws["id"],
        "2026-11-05",
        [
            _line(prods["IS.WW01"]),
            _line(
                prods["IS.WW01"],
                req_vacuum_text="0,4",
                req_temp_text="1550 - 1570",
                req_speed_text="Max",
            ),
        ],
    )
    default_line, custom_line = rep["lines"]
    assert default_line["has_spec_violation"] is False
    assert custom_line["req_vacuum_text"] == "0,4"
    assert custom_line["req_speed_text"] == "Max"
    # '0,4' là đúng giá trị -> 0,64 vượt; 1580 > 1570; 'Max' -> không kiểm tra vận tốc
    assert custom_line["violation_flags_json"] == {
        "vacuum": True,
        "temperature": True,
        "speed": False,
    }

    png = client.get(f"/api/reports/bm0402/{rep['id']}/export-image.png", headers=headers)
    assert png.status_code == 200
    assert png.content[:4] == b"\x89PNG"


def test_resolve_shift_with_user_selected_date_and_shift(client_and_sandbox):
    client, _ = client_and_sandbox
    headers = login_headers(client, "duc1@vico.vn")
    resp = client.get(
        "/api/catalog/shifts/resolve",
        params={"workshop_code": "PX_DUC_1", "report_date": "2026-11-02", "shift_code": "DUC1_CA_NGAY"},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["report_date"] == "2026-11-02"
    assert body["shift_code"] == "DUC1_CA_NGAY"
    assert body["display_label"].endswith("(02/11/2026)")


def test_change_saved_report_shift_and_conflict(client_and_sandbox):
    client, _ = client_and_sandbox
    headers, ws, prods = _duc_context(client)

    rep_a = _create(client, headers, ws["id"], "2026-11-06", [_line(prods["IS.WW01"])])
    rep_b = _create(client, headers, ws["id"], "2026-11-08", [_line(prods["IS.WW01"])])

    moved = client.patch(
        f"/api/reports/daily/{rep_a['id']}/shift",
        headers=headers,
        json={"report_date": "2026-11-07", "shift_code": "DUC1_CA_DEM"},
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["report_date"] == "2026-11-07"
    assert moved.json()["shift_label"] == "Ca đêm 07/11 → 08/11"

    reloaded = client.get(f"/api/reports/bm0402/{rep_a['id']}", headers=headers).json()
    assert reloaded["report_date"] == "2026-11-07"

    clash = client.patch(
        f"/api/reports/daily/{rep_a['id']}/shift",
        headers=headers,
        json={"report_date": "2026-11-08", "shift_code": "DUC1_CA_DEM"},
    )
    assert clash.status_code == 409
    assert str(rep_b["id"]) in clash.json()["detail"]
