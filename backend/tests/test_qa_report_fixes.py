"""Các lỗi trong báo cáo QA v2.1 đã vá: mỗi bài giữ một hành vi không được phép quay lại."""

from datetime import date

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog
from app.services.drive_adapter import is_confidential_name
from app.services.image_upload import MAX_IMAGE_BYTES
from tests.conftest import login_headers
from tests.test_permission_hardening import (
    _create_report,
    _piecework_entry,
    _product_and_defect,
    _submit_sheet,
    _ticket_with_lesson,
    _verify,
    _workshop_ids,
)

TODAY = date.today().isoformat()
JPEG = b"\xff\xd8\xff" + b"0" * 64


@pytest.fixture()
def client(client_and_sandbox):
    return client_and_sandbox[0]


@pytest.fixture()
def admin(client):
    return login_headers(client, "admin@vico.vn")


def _customer_product(client, admin):
    return next(p for p in client.get("/api/products", headers=admin).json() if p["customer"])


def _casting_report(client, admin, headers, reporter="Người trực ca"):
    return client.post(
        "/api/reports/bm0402",
        headers=headers,
        json={
            "workshop_unit_id": _workshop_ids(client, admin)["PX_DUC_1"],
            "report_date": TODAY,
            "shift_code": "DUC1_CA_DEM",
            "shift_label": "Ca đêm",
            "reporter_name": reporter,
            "lines": [{"product_id": _product_and_defect(client, admin)[0], "heat_code": "M1", "cast_qty_text": "10x4"}],
        },
    )


def test_closed_ticket_hides_customer_folder_from_workshop(client, admin):
    engineer, director, gcck = (login_headers(client, f"{n}@vico.vn") for n in ("kysu.nccn", "gd.kythuat", "gcck"))
    ticket = _ticket_with_lesson(client, admin, engineer)
    base = f"/api/tech-meeting/tickets/{ticket['id']}"
    assert client.post(f"{base}/approve-lesson", headers=director, json={}).status_code == 200
    assert client.get(base, headers=engineer).json()["closed_report_drive_ref"]
    seen = client.get(base, headers=gcck)
    assert seen.status_code == 200 and seen.json()["closed_report_drive_ref"] is None
    customer = ticket["product"]["customer"]
    if customer:
        assert customer["name"] not in seen.text


@pytest.mark.parametrize(
    ("name", "content", "status_code"),
    [
        ("script.exe", b"MZ\x90\x00", 400),
        ("fake.jpg", b"not an image", 400),
        ("empty.jpg", b"", 400),
        ("big.jpg", b"\xff\xd8\xff" + b"0" * MAX_IMAGE_BYTES, 413),
    ],
)
def test_uploads_accept_only_real_images(client, admin, name, content, status_code):
    gcck, engineer, duc1 = (login_headers(client, f"{n}@vico.vn") for n in ("gcck", "kysu.nccn", "duc1"))
    product_id, _ = _product_and_defect(client, admin)
    report = _create_report(client, admin, gcck, _workshop_ids(client, admin)["PX_GCCK"]).json()
    casting = _casting_report(client, admin, duc1).json()
    targets = [
        (f"/api/reports/bm0403/defect-rows/{report['lines'][0]['defect_rows'][0]['id']}/photos", gcck),
        (f"/api/reports/bm0402/lines/{casting['lines'][0]['id']}/photos", duc1),
        (f"/api/ai-chat/products/{product_id}/drive-photos", engineer),
    ]
    for url, headers in targets:
        # Kèm một ảnh tốt đứng trước: cả lô bị từ chối, không lưu dở dang
        files = [("files", ("tot.jpg", JPEG, "image/jpeg")), ("files", (name, content, "image/jpeg"))]
        res = client.post(url, headers=headers, files=files)
        assert res.status_code == status_code, (url, res.text)
    assert client.get(f"/api/reports/bm0403/{report['id']}", headers=gcck).json()["summary_stats"]["total_photos"] == 0


def test_stored_type_follows_content_not_the_name(client, admin):
    gcck = login_headers(client, "gcck@vico.vn")
    report = _create_report(client, admin, gcck, _workshop_ids(client, admin)["PX_GCCK"]).json()
    row = report["lines"][0]["defect_rows"][0]["id"]
    res = client.post(
        f"/api/reports/bm0403/defect-rows/{row}/photos",
        headers=gcck,
        files={"files": ("trang.html", JPEG, "text/html")},
    )
    assert res.status_code == 201, res.text
    saved = res.json()[0]
    assert saved["mime_type"] == "image/jpeg" and saved["stored_filename"].endswith(".jpg")


def test_commercial_documents_are_recognised():
    for name in (
        "Hợp đồng 12.pdf", "Hop dong A.docx", "HopDong.pdf", "Bao gia 2026.docx", "Báo giá.xlsx",
        "Contract_VICO.pdf", "Quotation.xlsx", "Don hang 12.txt", "Đơn hàng.pdf", "ĐH,HĐ", "dh_hd",
    ):
        assert is_confidential_name(name), name
    for name in ("HDCN đúc gang.pdf", "Đảm bảo gia công chính xác.docx", "Contraction allowance.pdf", "Bao cao RCA.pdf"):
        assert not is_confidential_name(name), name


def test_commercial_documents_are_refused(client, admin):
    data = login_headers(client, "dulieu.nccn@vico.vn")
    product_id, _ = _product_and_defect(client, admin)
    upload = client.post(
        "/api/kb/upload-document",
        headers=data,
        files={"file": ("Quotation.txt", b"noi dung tai lieu " * 10, "text/plain")},
    )
    assert upload.status_code == 400, upload.text
    for folder in ("KH/SP/Hop dong", "KH/SP/Bao gia", "KH/SP/Contract"):
        res = client.patch(f"/api/products/{product_id}", headers=data, json={"manual_drive_folder_url": folder})
        assert res.status_code == 400, folder


def test_foundry_workshop_has_no_piecework_book(client):
    duc1 = login_headers(client, "duc1@vico.vn")
    for path in ("/api/piecework/entries", "/api/piecework/sheets"):
        assert client.get(path, headers=duc1).status_code == 403
        assert client.get(path, headers=login_headers(client, "gcck@vico.vn")).status_code == 200


def test_unlock_needs_a_reason_and_logs_it(client, admin, test_engine):
    data, duc1 = login_headers(client, "dulieu.nccn@vico.vn"), login_headers(client, "duc1@vico.vn")
    ws = _workshop_ids(client, admin)
    finishing = _create_report(client, admin, admin, ws["PX_HOAN_THIEN"]).json()
    casting = _casting_report(client, admin, duc1).json()
    for url in (f"/api/reports/bm0403/{finishing['id']}/unlock", f"/api/reports/bm0402/{casting['id']}/unlock"):
        for body in ({}, {"reason": ""}, {"reason": "  ab   "}):
            assert client.post(url, headers=data, json=body).status_code == 400, (url, body)
        assert client.post(url, headers=data, json={"reason": "Sửa số liệu ca đêm"}).status_code == 200
        with Session(test_engine) as db:
            log = db.scalar(select(AuditLog).where(AuditLog.action == "UNLOCK_24H").order_by(AuditLog.id.desc()))
            assert log.after_json["reason"] == "Sửa số liệu ca đêm"


def test_returning_a_sheet_needs_a_reason(client, admin):
    ws = _workshop_ids(client, admin)["PX_GCCK"]
    gcck, kscl = login_headers(client, "gcck@vico.vn"), login_headers(client, "kscl@vico.vn")
    entry = _piecework_entry(client, gcck, admin, ws, "VF1")
    assert _verify(client, kscl, entry).status_code == 200
    sheet = _submit_sheet(client, gcck, ws, entry)
    single = f"/api/piecework/sheets/{sheet}/kscl-review?decision=return"
    assert client.post(single, headers=kscl, json={"note": "ab"}).status_code == 400
    batch = {"sheet_ids": [sheet], "decision": "return", "note": "ab"}
    assert client.post("/api/piecework/sheets/batch-kscl-review", headers=kscl, json=batch).status_code == 400
    assert client.post(single, headers=kscl, json={"note": "Sai đơn giá"}).status_code == 200


def test_reporter_name_and_steel_grade_are_required(client, admin):
    gcck, duc1, data = (login_headers(client, f"{n}@vico.vn") for n in ("gcck", "duc1", "dulieu.nccn"))
    assert _casting_report(client, admin, duc1, reporter="   ").status_code == 400
    product = _customer_product(client, admin)
    res = client.post(
        "/api/reports/bm0403",
        headers=gcck,
        json={
            "workshop_unit_id": _workshop_ids(client, admin)["PX_GCCK"],
            "report_date": TODAY,
            "shift_code": "CA_A",
            "shift_label": "A",
            "reporter_name": "",
            "lines": [{"product_id": product["id"], "evaluated_qty": 1, "is_100_pass": True, "defect_rows": []}],
        },
    )
    assert res.status_code == 400, res.text

    proposal = client.post("/api/products/propose", headers=gcck, json={"name": "SP đề xuất"}).json()
    approve = {
        "customer_id": product["customer"]["id"],
        "product_group_id": product["product_group"]["id"],
        "steel_grade": "  ",
        "create_drive_folders": False,
    }
    assert client.post(f"/api/products/{proposal['id']}/approve", headers=data, json=approve).status_code == 400
    approve["steel_grade"] = "SCW480"
    assert client.post(f"/api/products/{proposal['id']}/approve", headers=data, json=approve).status_code == 200


def test_login_with_blank_fields_is_a_form_error(client):
    for body in ({"email": "", "password": ""}, {"email": "   ", "password": "x"}, {"email": "a@vico.vn", "password": ""}):
        assert client.post("/api/auth/login", json=body).status_code == 400, body
