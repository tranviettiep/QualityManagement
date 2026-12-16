"""Bấm 'Cập nhật báo cáo' rồi 'Xuất ảnh gửi Zalo' liên tiếp: không được nhân đôi dòng / mất ảnh."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import io
import time

from PIL import Image

from app.routers import reports_bm0403
from tests.conftest import login_headers


def _jpeg() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (48, 48), color=(200, 40, 40)).save(buf, format="JPEG")
    return buf.getvalue()


def _setup(client):
    ht = login_headers(client, "hoanthien@vico.vn")
    ws = next(
        w for w in client.get("/api/catalog/workshops", headers=ht).json() if w["code"] == "PX_HOAN_THIEN"
    )
    prods = {p["code"]: p["id"] for p in client.get("/api/products/workshop-active", headers=ht).json()}
    defs = {d["code"]: d["id"] for d in client.get("/api/catalog/defect-types", headers=ht).json()}
    payload = {
        "workshop_unit_id": ws["id"],
        "report_date": "2026-12-16",
        "shift_code": "CA_NGAY_CHUNG",
        "shift_label": "Ca ngày (16/12/2026)",
        "reporter_name": "Người lập",
        "lines": [
            {
                "product_id": prods["AL.WW03"],
                "evaluated_qty": 20,
                "is_100_pass": False,
                "defect_rows": [
                    {"rework_defect_type_id": defs["RO_MIENG_GC"], "rework_qty": 5, "handling_mode": "SELF"}
                ],
            },
            {"product_id": prods["IS.WW01"], "evaluated_qty": 10, "is_100_pass": True, "defect_rows": []},
        ],
    }
    created = client.post("/api/reports/bm0403", headers=ht, json=payload)
    assert created.status_code == 201, created.text
    return ht, payload, created.json()


def _put_payload(base: dict, report: dict) -> dict:
    """Nội dung PUT giống hệt như màn hình gửi: dòng lỗi mang db_id đã biết từ lần lưu trước."""
    lines = []
    for src, saved in zip(base["lines"], report["lines"]):
        rows = []
        for r, saved_row in zip(src["defect_rows"], saved["defect_rows"]):
            rows.append({**r, "id": saved_row["id"]})
        lines.append({**src, "defect_rows": rows})
    return {"reporter_name": base["reporter_name"], "notes": None, "lines": lines}


def test_concurrent_updates_do_not_duplicate_lines_or_lose_photos(client_and_sandbox, monkeypatch) -> None:
    client, _ = client_and_sandbox
    ht, payload, report = _setup(client)
    report_id = report["id"]
    row_id = report["lines"][0]["defect_rows"][0]["id"]

    up = client.post(
        f"/api/reports/bm0403/defect-rows/{row_id}/photos",
        headers=ht,
        files=[("files", ("anh1.jpg", _jpeg(), "image/jpeg"))],
    )
    assert up.status_code == 201, up.text
    body = _put_payload(payload, client.get(f"/api/reports/bm0403/{report_id}", headers=ht).json())

    # Kéo dài đoạn dựng lại dòng để 2 yêu cầu chắc chắn chồng lên nhau (như bấm 2 nút liên tiếp)
    real_populate = reports_bm0403._populate_report_lines

    def slow_populate(*args, **kwargs):
        time.sleep(0.4)
        return real_populate(*args, **kwargs)

    monkeypatch.setattr(reports_bm0403, "_populate_report_lines", slow_populate)

    def _put(_: int):
        return client.put(f"/api/reports/bm0403/{report_id}", headers=ht, json=body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(_put, range(2)))
    monkeypatch.setattr(reports_bm0403, "_populate_report_lines", real_populate)

    assert all(r.status_code in (200, 409) for r in responses), [r.text for r in responses]
    assert any(r.status_code == 200 for r in responses)

    final = client.get(f"/api/reports/bm0403/{report_id}", headers=ht).json()
    assert len(final["lines"]) == 2, "Không được nhân đôi dòng sản phẩm"
    defect_line = next(ln for ln in final["lines"] if not ln["is_100_pass"])
    assert len(defect_line["defect_rows"]) == 1, "Không được nhân đôi dòng lỗi"
    assert len(defect_line["defect_rows"][0]["attachments"]) == 1, "Ảnh đã gắn không được mất hoặc nhân đôi"


def test_update_with_stale_row_ids_is_rejected_instead_of_dropping_photos(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    ht, payload, report = _setup(client)
    report_id = report["id"]
    old_row_id = report["lines"][0]["defect_rows"][0]["id"]
    client.post(
        f"/api/reports/bm0403/defect-rows/{old_row_id}/photos",
        headers=ht,
        files=[("files", ("anh1.jpg", _jpeg(), "image/jpeg"))],
    )
    stale_body = _put_payload(payload, client.get(f"/api/reports/bm0403/{report_id}", headers=ht).json())

    # Một lần lưu khác (máy khác / nút khác) thay đổi mã dòng lỗi trước
    first = client.put(f"/api/reports/bm0403/{report_id}", headers=ht, json=stale_body)
    assert first.status_code == 200, first.text

    # Lần lưu thứ 2 vẫn mang mã dòng cũ -> phải bị từ chối rõ ràng, KHÔNG âm thầm xóa ảnh
    second = client.put(f"/api/reports/bm0403/{report_id}", headers=ht, json=stale_body)
    assert second.status_code == 409, second.text
    assert "tải lại" in second.json()["detail"].lower()

    final = client.get(f"/api/reports/bm0403/{report_id}", headers=ht).json()
    defect_line = next(ln for ln in final["lines"] if not ln["is_100_pass"])
    rows = defect_line["defect_rows"]
    assert len(rows) == 1 and len(rows[0]["attachments"]) == 1


def test_photo_upload_to_deleted_row_returns_404_not_500(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    ht, payload, report = _setup(client)
    old_row_id = report["lines"][0]["defect_rows"][0]["id"]
    body = _put_payload(payload, client.get(f"/api/reports/bm0403/{report['id']}", headers=ht).json())
    assert client.put(f"/api/reports/bm0403/{report['id']}", headers=ht, json=body).status_code == 200
    resp = client.post(
        f"/api/reports/bm0403/defect-rows/{old_row_id}/photos",
        headers=ht,
        files=[("files", ("anh1.jpg", _jpeg(), "image/jpeg"))],
    )
    assert resp.status_code == 404


def test_bm0402_concurrent_updates_do_not_duplicate_lines_and_stale_ids_are_rejected(
    client_and_sandbox, monkeypatch
) -> None:
    from app.routers import reports_bm0402

    client, _ = client_and_sandbox
    duc1 = login_headers(client, "duc1@vico.vn")
    ws = next(w for w in client.get("/api/catalog/workshops", headers=duc1).json() if w["code"] == "PX_DUC_1")
    prod = next(p for p in client.get("/api/products/workshop-active", headers=duc1).json())
    created = client.post(
        "/api/reports/bm0402",
        headers=duc1,
        json={
            "workshop_unit_id": ws["id"],
            "report_date": "2026-12-16",
            "shift_code": "DUC1_CA_DEM",
            "shift_label": "Ca đêm",
            "reporter_name": "Người trực ca",
            "lines": [{"product_id": prod["id"], "heat_code": "M1", "cast_qty_text": "10x4"}],
        },
    )
    assert created.status_code == 201, created.text
    report = created.json()
    line_id = report["lines"][0]["id"]
    body = {
        "reporter_name": "Người trực ca",
        "notes": None,
        "pour_groups": [],
        "lines": [{"id": line_id, "product_id": prod["id"], "heat_code": "M1", "cast_qty_text": "10x4"}],
    }

    real_populate = reports_bm0402._populate_bm0402_lines

    def slow_populate(*args, **kwargs):
        time.sleep(0.4)
        return real_populate(*args, **kwargs)

    monkeypatch.setattr(reports_bm0402, "_populate_bm0402_lines", slow_populate)
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(
            pool.map(lambda _: client.put(f"/api/reports/bm0402/{report['id']}", headers=duc1, json=body), range(2))
        )
    monkeypatch.setattr(reports_bm0402, "_populate_bm0402_lines", real_populate)

    codes = sorted(r.status_code for r in responses)
    assert codes == [200, 409], [r.text for r in responses]
    final = client.get(f"/api/reports/bm0402/{report['id']}", headers=duc1).json()
    assert len(final["lines"]) == 1, "Không được nhân đôi dòng đúc"
