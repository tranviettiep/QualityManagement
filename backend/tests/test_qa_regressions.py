"""Test hồi quy cho các lỗi QA tháng 12/2026 (mã lỗi ghi trong từng test)."""

import io
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from app.services.drive_adapter import LocalSandboxDriveAdapter, adapter_for_stored_file
from tests.conftest import login_headers
from tests.test_kb_v2_features import _google_http_error

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 64


def _first_product_and_defects(client, headers):
    product = client.get("/api/products", headers=headers).json()[0]
    defects = client.get("/api/catalog/defect-types", headers=headers).json()
    return product["id"], [d["id"] for d in defects]


def _parallel(n, fn):
    with ThreadPoolExecutor(max_workers=n) as pool:
        return list(pool.map(fn, range(n)))


def test_concurrent_codes_are_unique(client_and_sandbox):
    """SEC-001: tạo hồ sơ KPH / khiếu nại song song không được trùng mã (trước đây trả 500)."""
    client, _ = client_and_sandbox
    headers = login_headers(client, "kysu.nccn@vico.vn")
    product_id, defect_ids = _first_product_and_defects(client, headers)

    def complaint(i):
        return client.post(
            "/api/tech-meeting/complaints",
            headers=headers,
            json={
                "received_date": date.today().isoformat(),
                "product_id": product_id,
                "defect_type_id": defect_ids[0],
                "feedback_content": f"Phản ánh {i}",
            },
        )

    def ticket(i, *, force_new, defect_id):
        return client.post(
            "/api/tech-meeting/tickets",
            headers=headers,
            json={
                "product_id": product_id,
                "symptom_defect_type_id": defect_id,
                "force_new": force_new,
            },
        )

    complaints = _parallel(6, complaint)
    assert {r.status_code for r in complaints} == {201}, [r.text for r in complaints]
    assert len({r.json()["code"] for r in complaints}) == 6

    forced = _parallel(6, lambda i: ticket(i, force_new=True, defect_id=defect_ids[0]))
    assert all(r.status_code < 300 for r in forced), [r.text for r in forced]
    assert len({r.json()["code"] for r in forced}) == 6

    # Bấm 2 lần nút Lập KPH: chỉ được có 1 hồ sơ đang mở
    same = _parallel(6, lambda i: ticket(i, force_new=False, defect_id=defect_ids[1]))
    assert all(r.status_code < 300 for r in same), [r.text for r in same]
    assert len({r.json()["code"] for r in same}) == 1


def test_complaint_rejects_blank_feedback(client_and_sandbox):
    """FN-02"""
    client, _ = client_and_sandbox
    headers = login_headers(client, "kysu.nccn@vico.vn")
    product_id, defect_ids = _first_product_and_defects(client, headers)
    base = {
        "received_date": date.today().isoformat(),
        "product_id": product_id,
        "defect_type_id": defect_ids[0],
    }
    for blank in ("", "   \n"):
        resp = client.post(
            "/api/tech-meeting/complaints", headers=headers, json={**base, "feedback_content": blank}
        )
        assert resp.status_code == 400, resp.text
    created = client.post(
        "/api/tech-meeting/complaints", headers=headers, json={**base, "feedback_content": " Nứt "}
    )
    assert created.status_code == 201
    assert created.json()["feedback_content"] == "Nứt"
    upd = client.put(
        f"/api/tech-meeting/complaints/{created.json()['id']}",
        headers=headers,
        json={"feedback_content": "  "},
    )
    assert upd.status_code == 400, upd.text


def _fake_zip() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("hello.txt", "khong phai excel")
    return buf.getvalue()


@pytest.mark.parametrize("content", [b"", b"not an excel file", _fake_zip()])
def test_bad_excel_returns_400(client_and_sandbox, content):
    """FN-01"""
    client, _ = client_and_sandbox
    files = {"file": ("ke_hoach.xlsx", content, "application/octet-stream")}
    resp = client.post(
        "/api/lfc/plans/preview", headers=login_headers(client, "duc1@vico.vn"), files=files
    )
    assert resp.status_code == 400, resp.text
    assert "Excel" in resp.json()["detail"]

    nccn = login_headers(client, "dulieu.nccn@vico.vn")
    workshops = client.get("/api/catalog/workshops", headers=nccn).json()
    ws_id = next(w["id"] for w in workshops if w["code"] == "PX_HOAN_THIEN")
    resp = client.post(
        "/api/reports/excel-import/preview",
        headers=nccn,
        files=files,
        data={"workshop_unit_id": str(ws_id)},
    )
    assert resp.status_code == 400, resp.text


def test_lfc_view_permission_is_enforced(client_and_sandbox, test_engine):
    """AUD-001: tắt lfc_ops.view thì không được vào nhờ quyền xem báo cáo."""
    client, _ = client_and_sandbox
    headers = login_headers(client, "duc1@vico.vn")
    endpoints = [
        "/api/lfc/plans",
        "/api/lfc/flasks",
        "/api/vacuum/batches",
        "/api/vacuum/edge-status",
    ]
    for ep in endpoints:
        assert client.get(ep, headers=headers).status_code == 200
    with test_engine.begin() as conn:
        changed = conn.execute(
            text(
                "UPDATE role_permissions SET is_allowed = false "
                "WHERE role_code = 'PHAN_XUONG' AND permission_key = 'lfc_ops.view'"
            )
        )
        assert changed.rowcount == 1
    for ep in endpoints:
        assert client.get(ep, headers=headers).status_code == 403, ep


def test_inaccessible_drive_folder_is_reported_clearly(client_and_sandbox, monkeypatch):
    """DATA-001"""
    client, _ = client_and_sandbox
    headers = login_headers(client, "dulieu.nccn@vico.vn")
    product = next(
        p for p in client.get("/api/products", headers=headers).json() if p["drive_folder_ref"]
    )
    url = f"/api/drive/products/{product['id']}"

    def missing(self, ref):
        return {
            "exists": False,
            "backend": self.backend_name,
            "folder_ref": ref,
            "web_link": None,
            "subfolders": [],
            "access_error": "Không tìm thấy",
        }

    def boom(self, *args, **kwargs):
        raise _google_http_error(404)

    monkeypatch.setattr(LocalSandboxDriveAdapter, "inspect_product_folder", missing)
    monkeypatch.setattr(LocalSandboxDriveAdapter, "list_rag_allowed_files", boom)
    monkeypatch.setattr(LocalSandboxDriveAdapter, "ensure_product_folder_tree", boom)

    resp = client.get(f"{url}/inspect", headers=headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["exists"] is False
    assert resp.json()["rag_eligible_files"] == []

    resp = client.post(f"{url}/sync", headers=headers, json={})
    assert resp.status_code == 400, resp.text
    assert product["code"] in resp.json()["detail"]


def test_delete_dossier_photo(client_and_sandbox):
    """E2E-002"""
    client, root = client_and_sandbox
    admin = login_headers(client, "dulieu.nccn@vico.vn")
    engineer = login_headers(client, "kysu.nccn@vico.vn")
    products = [p for p in client.get("/api/products", headers=admin).json() if p["drive_folder_ref"]]
    pid, other = products[0]["id"], products[1]["id"]
    url = f"/api/ai-chat/products/{pid}/drive-photo"

    before = client.get(f"/api/ai-chat/products/{pid}/workspace", headers=admin).json()
    known = {p["file_ref"] for p in before["drive_media_group"]["photos"]}
    up = client.post(
        f"/api/ai-chat/products/{pid}/drive-photos",
        headers=admin,
        files=[("files", ("nham.png", PNG, "image/png"))],
    )
    assert up.status_code == 200, up.text
    ref = next(
        p["file_ref"]
        for p in up.json()["drive_media_group"]["photos"]
        if p["file_ref"] not in known
    )
    assert (root / ref).is_file()

    assert client.delete(url, headers=engineer, params={"file_ref": ref}).status_code == 403
    wrong = f"/api/ai-chat/products/{other}/drive-photo"
    assert client.delete(wrong, headers=admin, params={"file_ref": ref}).status_code == 404
    for evil in ("../../etc/passwd", f"{products[0]['drive_folder_ref']}/Hợp đồng/a.png"):
        assert client.delete(url, headers=admin, params={"file_ref": evil}).status_code == 404
    assert (root / ref).is_file()

    resp = client.delete(url, headers=admin, params={"file_ref": ref})
    assert resp.status_code == 200, resp.text
    assert ref not in {p["file_ref"] for p in resp.json()["drive_media_group"]["photos"]}
    assert not (root / ref).exists()


def test_stored_file_adapter_selection(tmp_path):
    """DATA-002: ảnh lưu tạm trên máy chủ phải đọc bằng đúng kho đang dùng."""
    local = LocalSandboxDriveAdapter(tmp_path)
    google = SimpleNamespace(backend_name="google_drive")
    assert adapter_for_stored_file("local_sandbox", local) is local
    assert adapter_for_stored_file("local_sandbox", google).backend_name == "local_sandbox"
    assert adapter_for_stored_file("google_drive", google) is google
