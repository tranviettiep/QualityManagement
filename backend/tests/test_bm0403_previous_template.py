from tests.conftest import login_headers

URL = "/api/reports/bm0403/previous-template"


def _setup(client, email, ws_code):
    headers = login_headers(client, email)
    workshops = client.get("/api/catalog/workshops", headers=headers).json()
    ws_id = next(w["id"] for w in workshops if w["code"] == ws_code)
    prods = {
        p["code"]: p["id"]
        for p in client.get("/api/products/workshop-active", headers=headers).json()
    }
    defs = {
        d["code"]: d["id"]
        for d in client.get("/api/catalog/defect-types", headers=headers).json()
    }
    return headers, ws_id, prods, defs


def _create(client, headers, ws_id, day, shift, lines):
    resp = client.post(
        "/api/reports/bm0403",
        headers=headers,
        json={
            "workshop_unit_id": ws_id,
            "report_date": day,
            "shift_code": shift,
            "shift_label": f"{shift} {day}",
            "reporter_name": "Người lập",
            "lines": lines,
        },
    )
    assert resp.status_code == 201, resp.text


def _get(client, headers, ws_id, day, shift):
    return client.get(
        URL,
        headers=headers,
        params={"workshop_unit_id": ws_id, "report_date": day, "shift_code": shift},
    )


def _ok(product_id, qty):
    return {"product_id": product_id, "evaluated_qty": qty, "is_100_pass": True}


def test_same_shift_preferred_across_day_off_and_never_same_day(client_and_sandbox):
    client, _ = client_and_sandbox
    h, ws, prods, _ = _setup(client, "gcck@vico.vn", "PX_GCCK")
    _create(client, h, ws, "2026-11-21", "GCCK_CA_1", [_ok(prods["IS.WW01"], 40)])
    _create(client, h, ws, "2026-11-22", "GCCK_CA_2", [_ok(prods["AL.WW03"], 7)])
    _create(client, h, ws, "2026-11-23", "GCCK_CA_1", [_ok(prods["AL.WW03"], 9)])

    # Ca 1 ngày 23: bỏ qua ca 2 ngày 22 (gần hơn) và chính phiếu ngày 23
    out = _get(client, h, ws, "2026-11-23", "GCCK_CA_1").json()
    assert (out["source_report_date"], out["source_shift_code"]) == ("2026-11-21", "GCCK_CA_1")
    assert out["is_same_shift"] is True
    assert [(p["code"], p["evaluated_qty"]) for p in out["products"]] == [("IS.WW01", 40)]


def test_fallback_other_shift_and_no_previous(client_and_sandbox):
    client, _ = client_and_sandbox
    h, ws, prods, _ = _setup(client, "gcck@vico.vn", "PX_GCCK")
    _create(client, h, ws, "2026-11-22", "GCCK_CA_2", [_ok(prods["AL.WW03"], 7)])

    out = _get(client, h, ws, "2026-11-23", "GCCK_CA_3").json()
    assert out["source_shift_code"] == "GCCK_CA_2"
    assert out["is_same_shift"] is False

    none = _get(client, h, ws, "2020-01-01", "GCCK_CA_1")
    assert none.status_code == 200
    assert none.json() is None


def test_duplicate_product_merged_with_unique_defects(client_and_sandbox):
    client, _ = client_and_sandbox
    h, ws, prods, defs = _setup(client, "hoanthien@vico.vn", "PX_HOAN_THIEN")
    ro, dun = defs["RO_MIENG_GC"], defs["DUN_THEP"]
    pid = prods["AL.WW03"]
    _create(
        client, h, ws, "2026-11-20", "CA_NGAY_CHUNG",
        [
            {"product_id": pid, "evaluated_qty": 10, "defect_rows": [
                {"rework_defect_type_id": ro, "rework_qty": 2},
                {"scrap_defect_type_id": dun, "scrap_qty": 1},
            ]},
            _ok(prods["IS.WW01"], 5),
            {"product_id": pid, "evaluated_qty": 6, "defect_rows": [
                {"rework_defect_type_id": ro, "rework_qty": 1},
            ]},
        ],
    )
    products = _get(client, h, ws, "2026-11-21", "CA_NGAY_CHUNG").json()["products"]
    assert [(p["product_id"], p["evaluated_qty"]) for p in products] == [
        (pid, 16),
        (prods["IS.WW01"], 5),
    ]
    assert [(d["defect_type_id"], d["disposition"]) for d in products[0]["defects"]] == [
        (ro, "REWORK"),
        (dun, "SCRAP"),
    ]
    assert products[1]["defects"] == []


def test_other_workshop_forbidden(client_and_sandbox):
    client, _ = client_and_sandbox
    _, gcck_ws, _, _ = _setup(client, "gcck@vico.vn", "PX_GCCK")
    h = login_headers(client, "hoanthien@vico.vn")
    assert _get(client, h, gcck_ws, "2026-11-23", "GCCK_CA_1").status_code == 403
