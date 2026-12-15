"""Các lỗ hổng phân quyền đã vá: mỗi bài giữ một hành vi không được phép quay lại."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta

import jwt
import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.config import settings
from app.models import DailyReport, KaizenReportDocument, KnowledgeEntry, User
from app.security import create_access_token
from app.services.seed import seed_master_data
from tests.conftest import login_headers

PASSWORD = "Rieng@2026"
TODAY = date.today().isoformat()


@pytest.fixture()
def client(client_and_sandbox):
    return client_and_sandbox[0]


@pytest.fixture()
def admin(client):
    return login_headers(client, "admin@vico.vn")


def _workshop_ids(client, admin):
    return {w["code"]: w["id"] for w in client.get("/api/catalog/workshops", headers=admin).json()}


def _create_user(client, admin, email, role, workshop_id=None, **extra):
    return client.post(
        "/api/rbac/users",
        headers=admin,
        json={
            "email": email,
            "full_name": email,
            "role_code": role,
            "workshop_unit_id": workshop_id,
            "password": PASSWORD,
            **extra,
        },
    )


def _login(client, email, password=PASSWORD):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def _bearer(session):
    return {"Authorization": f"Bearer {session['access_token']}"}


def _set_permission(client, admin, role, key, allowed):
    res = client.put(
        "/api/rbac/matrix",
        headers=admin,
        json={"updates": [{"role_code": role, "permission_key": key, "is_allowed": allowed}]},
    )
    assert res.status_code == 200, res.text


def _product_and_defect(client, admin):
    return (
        client.get("/api/products", headers=admin).json()[0]["id"],
        client.get("/api/catalog/defect-types", headers=admin).json()[0]["id"],
    )


def _create_report(client, admin, headers, workshop_id):
    product_id, defect_id = _product_and_defect(client, admin)
    return client.post(
        "/api/reports/bm0403",
        headers=headers,
        json={
            "workshop_unit_id": workshop_id,
            "report_date": TODAY,
            "shift_code": "CA_NGAY_CHUNG",
            "shift_label": "Ca ngày",
            "reporter_name": "Người trực ca",
            "lines": [
                {
                    "product_id": product_id,
                    "evaluated_qty": 10,
                    "defect_rows": [{"scrap_defect_type_id": defect_id, "scrap_qty": 1, "rework_qty": 0}],
                }
            ],
        },
    )


# --- Tài khoản và phiên đăng nhập ---------------------------------------------------------------


def test_restart_does_not_recreate_default_accounts(client, admin, test_engine):
    users = {u["email"]: u for u in client.get("/api/rbac/users", headers=admin).json()}
    for old, new in (("gd.kythuat@vico.vn", "gd.that@vico.vn"), ("kscl@vico.vn", "kscl.that@vico.vn")):
        u = users[old]
        res = client.put(
            f"/api/rbac/users/{u['id']}",
            headers=admin,
            json={"email": new, "full_name": u["full_name"], "role_code": u["role_code"], "password": PASSWORD},
        )
        assert res.status_code == 200, res.text
    # Tài khoản chỉ dùng Google không được tự gán mật khẩu mặc định
    with Session(test_engine) as db:
        db.execute(text("UPDATE users SET password_hash = NULL WHERE email = 'kysu.nccn@vico.vn'"))
        db.commit()
        seed_master_data(db)
        emails = set(db.scalars(select(User.email)).all())
        assert db.scalar(select(User.password_hash).where(User.email == "kysu.nccn@vico.vn")) is None
    assert not emails & {"gd.kythuat@vico.vn", "kscl@vico.vn"}
    for email in ("gd.kythuat@vico.vn", "kscl@vico.vn", "kysu.nccn@vico.vn"):
        assert _login(client, email, settings.default_seed_password).status_code == 401


def test_password_change_revokes_other_sessions(client, admin):
    user = _create_user(client, admin, "a@vico.vn", "KY_SU_NCCN").json()
    phone, pc = _login(client, "a@vico.vn").json(), _login(client, "a@vico.vn").json()

    same = client.post(
        "/api/auth/change-password",
        headers=_bearer(pc),
        json={"current_password": PASSWORD, "new_password": PASSWORD},
    )
    assert same.status_code == 400
    changed = client.post(
        "/api/auth/change-password",
        headers=_bearer(pc),
        json={"current_password": PASSWORD, "new_password": "Moi@2026"},
    )
    assert changed.status_code == 200
    assert client.get("/api/auth/me", headers=_bearer(phone)).status_code == 401
    assert client.get("/api/auth/me", headers=_bearer(pc)).status_code == 401
    assert client.get("/api/auth/me", headers=_bearer(changed.json())).status_code == 200

    reset = client.post(
        f"/api/rbac/users/{user['id']}/reset-password",
        headers=admin,
        json={"new_password": "Admin@2026", "must_change_password": False},
    )
    assert reset.status_code == 200
    assert client.get("/api/auth/me", headers=_bearer(changed.json())).status_code == 401


def test_session_cannot_be_extended_forever(client, test_engine):
    now = int(datetime.now(UTC).timestamp())
    with Session(test_engine) as db:
        user = db.scalar(select(User).where(User.email == "duc1@vico.vn"))
        recent = create_access_token(user, signed_in_at=now - 29 * 86400)
        too_old = create_access_token(user, signed_in_at=now - 31 * 86400)
    renewed = client.get("/api/auth/me", headers={"Authorization": f"Bearer {recent}"})
    assert renewed.status_code == 200
    claims = jwt.decode(renewed.json()["access_token"], options={"verify_signature": False})
    assert claims["signed_in_at"] == now - 29 * 86400
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {too_old}"}).status_code == 401


def test_forced_password_change_is_enforced_by_server(client, admin):
    ws = _workshop_ids(client, admin)
    _create_user(client, admin, "b@vico.vn", "PHAN_XUONG", ws["PX_GCCK"], must_change_password=True)
    session = _login(client, "b@vico.vn").json()
    assert client.get("/api/auth/me", headers=_bearer(session)).status_code == 200
    assert client.get("/api/reports/bm0403", headers=_bearer(session)).status_code == 403
    changed = client.post(
        "/api/auth/change-password",
        headers=_bearer(session),
        json={"current_password": PASSWORD, "new_password": "Moi@2026"},
    ).json()
    assert client.get("/api/reports/bm0403", headers=_bearer(changed)).status_code == 200


def test_login_is_throttled_and_logged(client, admin):
    user = _create_user(client, admin, "c@vico.vn", "KY_SU_NCCN").json()
    assert [_login(client, "c@vico.vn", "sai").status_code for _ in range(10)] == [401] * 10
    assert _login(client, "c@vico.vn").status_code == 429
    assert _login(client, "duc1@vico.vn", settings.default_seed_password).status_code == 200

    logins = client.get("/api/rbac/audit-logs?logins=true", headers=admin).json()
    assert {log["action"] for log in logins} == {"LOGIN_FAILED", "LOGIN_SUCCESS"}
    changes = client.get("/api/rbac/audit-logs", headers=admin).json()
    assert changes and all(log["entity_type"] != "AUTH_LOGIN" for log in changes)

    # Admin đặt lại mật khẩu thì vào được ngay, không phải chờ
    client.post(
        f"/api/rbac/users/{user['id']}/reset-password",
        headers=admin,
        json={"new_password": "Admin@2026", "must_change_password": False},
    )
    assert _login(client, "c@vico.vn", "Admin@2026").status_code == 200


def test_passwordless_login_is_off_in_production(client, monkeypatch):
    monkeypatch.setattr(settings, "app_env", "production")
    assert client.get("/api/auth/config").json()["dev_auth_enabled"] is False
    assert client.post("/api/auth/dev-login", json={"email": "admin@vico.vn"}).status_code in (403, 404)


def test_account_form_is_validated(client, admin):
    ws = _workshop_ids(client, admin)
    assert _create_user(client, admin, "khong-phai-email", "KY_SU_NCCN").status_code == 400
    assert _create_user(client, admin, "d@vico.vn", "PHAN_XUONG").status_code == 400
    assert _create_user(client, admin, "d@vico.vn", "PHAN_XUONG", 99999).status_code == 400
    assert _create_user(client, admin, "d@vico.vn", "PHAN_XUONG", ws["PX_GCCK"]).status_code == 201


def test_account_without_workshop_cannot_write_reports(client, admin, test_engine):
    ws = _workshop_ids(client, admin)
    gcck = login_headers(client, "gcck@vico.vn")
    report = _create_report(client, admin, gcck, ws["PX_GCCK"])
    assert report.status_code == 201, report.text
    # Tài khoản cũ tạo từ trước khi bắt buộc gán xưởng
    with Session(test_engine) as db:
        db.execute(text("UPDATE users SET workshop_unit_id = NULL WHERE email = 'hoanthien@vico.vn'"))
        db.commit()
    orphan = login_headers(client, "hoanthien@vico.vn")
    assert _create_report(client, admin, orphan, ws["PX_HOAN_THIEN"]).status_code == 403
    body = {"reporter_name": "Sửa trộm", "lines": []}
    assert client.put(f"/api/reports/bm0403/{report.json()['id']}", headers=orphan, json=body).status_code == 403


# --- Ma trận quyền -------------------------------------------------------------------------------


def test_default_matrix_keeps_daily_work_running(client):
    def perms(email):
        return client.get("/api/auth/me", headers=login_headers(client, email)).json()["permissions"]

    assert perms("duc1@vico.vn")["lfc_ops.operate"] is True
    assert perms("dulieu.nccn@vico.vn")["kb.curate"] is True
    assert perms("kysu.nccn@vico.vn")["product_dossier.edit"] is True
    assert perms("gd.kythuat@vico.vn")["piecework.approve_tech_director"] is True
    assert perms("chutich@vico.vn")["piecework.approve_tech_director"] is True
    assert perms("admin@vico.vn")["piecework.approve_tech_director"] is False


def test_turning_off_operate_permission_really_blocks(client, admin):
    product_id, _ = _product_and_defect(client, admin)
    duc1 = login_headers(client, "duc1@vico.vn")

    def create_flask(no):
        return client.post(
            "/api/lfc/flasks",
            headers=duc1,
            json={
                "report_date": TODAY,
                "flask_no": no,
                "clusters": [{"cluster_seq": 1, "product_id": product_id, "pcs_per_cluster": 1}],
            },
        )

    first = create_flask(7)
    assert first.status_code in (200, 201), first.text
    _set_permission(client, admin, "PHAN_XUONG", "lfc_ops.operate", False)
    assert create_flask(8).status_code == 403

    data_manager = login_headers(client, "dulieu.nccn@vico.vn")
    entry = {"source_type": "SOP", "title": "Quy trình", "raw_text": "Nội dung"}
    created = client.post("/api/kb/entries", headers=data_manager, json=entry)
    assert created.status_code in (200, 201), created.text
    _set_permission(client, admin, "QT_DU_LIEU_NCCN", "kb.curate", False)
    assert client.post("/api/kb/entries", headers=data_manager, json=entry).status_code == 403


def test_write_permission_needs_view_permission(client, admin):
    product_id, defect_id = _product_and_defect(client, admin)
    engineer = login_headers(client, "kysu.nccn@vico.vn")
    _set_permission(client, admin, "KY_SU_NCCN", "tech_meeting.view", False)
    res = client.post(
        "/api/tech-meeting/complaints",
        headers=engineer,
        json={
            "received_date": TODAY,
            "product_id": product_id,
            "defect_type_id": defect_id,
            "feedback_content": "Khách phản ánh rỗ khí",
        },
    )
    assert res.status_code == 403
    perms = client.get("/api/auth/me", headers=engineer).json()["permissions"]
    assert perms["tech_meeting.manage"] is False
    # Màn hình Phân quyền vẫn hiện đúng ô đang bật
    matrix = client.get("/api/rbac/matrix", headers=admin).json()["matrix"]
    assert matrix["KY_SU_NCCN"]["tech_meeting.manage"] is True

    # Còn quyền xem Họp CN & điều hành nhưng tắt quyền Khiếu nại KH -> vẫn bị chặn ghi khiếu nại
    _set_permission(client, admin, "KY_SU_NCCN", "tech_meeting.view", True)
    _set_permission(client, admin, "KY_SU_NCCN", "tech_meeting.view_complaints", False)
    blocked_comp = client.post(
        "/api/tech-meeting/complaints",
        headers=engineer,
        json={
            "received_date": TODAY,
            "product_id": product_id,
            "defect_type_id": defect_id,
            "feedback_content": "Khách phản ánh rỗ khí",
        },
    )
    assert blocked_comp.status_code == 403


def test_dossier_viewer_cannot_upload_or_sync(client, admin):
    product_id, _ = _product_and_defect(client, admin)
    chairman = login_headers(client, "chutich@vico.vn")
    base = f"/api/ai-chat/products/{product_id}"
    files = {"files": ("a.jpg", b"\xff\xd8\xff1", "image/jpeg")}
    assert client.get(f"{base}/workspace", headers=chairman).status_code == 200
    assert client.post(f"{base}/sync-drive", headers=chairman).status_code == 403
    assert client.post(f"{base}/drive-photos", headers=chairman, files=files).status_code == 403
    engineer = login_headers(client, "kysu.nccn@vico.vn")
    assert client.post(f"{base}/drive-photos", headers=engineer, files=files).status_code == 200


def test_reset_defaults_keeps_previous_matrix_in_log(client, admin):
    _set_permission(client, admin, "KY_SU_NCCN", "kaizen.view", False)
    assert client.post("/api/rbac/reset-defaults", headers=admin).status_code == 200
    logs = client.get("/api/rbac/audit-logs?limit=5", headers=admin).json()
    assert '"kaizen.view": false' in json.dumps(logs[0]["before_json"])


# --- Lương khoán ---------------------------------------------------------------------------------


def _piecework_entry(client, headers, admin, workshop_id, serial):
    product_id, defect_id = _product_and_defect(client, admin)
    res = client.post(
        "/api/piecework/entries/batch",
        headers=headers,
        json={
            "entries": [
                {
                    "workshop_unit_id": workshop_id,
                    "entry_date": TODAY,
                    "item_type": "SCRAP",
                    "product_id": product_id,
                    "defect_type_id": defect_id,
                    "cause_text": "Rỗ khí",
                    "handover_destination": "Hồi liệu",
                    "piece_serial_code": serial,
                    "weight_kg": 10,
                    "stage_completion_pct": 50,
                    "unit_price_vnd": 1000,
                }
            ]
        },
    )
    assert res.status_code == 201, res.text
    return res.json()[0]["id"]


def _verify(client, headers, entry_id):
    return client.post(
        "/api/piecework/entries/kcs-verify",
        headers=headers,
        json={"entry_ids": [entry_id], "verified": True, "verifier_name": "Tên giả"},
    )


def _verified(client, owner, verifier, admin, workshop_id, serial):
    entry_id = _piecework_entry(client, owner, admin, workshop_id, serial)
    assert _verify(client, verifier, entry_id).status_code == 200
    return entry_id


def _submit_sheet(client, headers, workshop_id, entry_id):
    sheet = client.post(
        "/api/piecework/sheets",
        headers=headers,
        json={
            "workshop_unit_id": workshop_id,
            "period_start": TODAY,
            "period_end": TODAY,
            "entry_ids": [entry_id],
            "prepared_by": "Nguyễn Văn Ca Trưởng",
        },
    )
    assert sheet.status_code == 201, sheet.text
    sheet_id = sheet.json()["id"]
    submitted = client.post(f"/api/piecework/sheets/{sheet_id}/submit", headers=headers, json={})
    assert submitted.status_code == 200, submitted.text
    return sheet_id


def _review(client, headers, sheet_id, step, decision="approve"):
    return client.post(
        f"/api/piecework/sheets/{sheet_id}/{step}?decision={decision}",
        headers=headers,
        json={"actor_name": "Tên giả", "note": "x"},
    )


def test_signer_names_come_from_account_but_preparer_is_typed(client, admin):
    ws = _workshop_ids(client, admin)["PX_GCCK"]
    gcck, kscl, chairman = (login_headers(client, f"{n}@vico.vn") for n in ("gcck", "kscl", "chutich"))

    def full_name(headers):
        return client.get("/api/auth/me", headers=headers).json()["user"]["full_name"]

    entry_id = _piecework_entry(client, gcck, admin, ws, "VF1")
    verified = _verify(client, kscl, entry_id)
    assert verified.status_code == 200 and verified.json()[0]["kcs_verified_by"] == full_name(kscl)
    sheet_id = _submit_sheet(client, gcck, ws, entry_id)
    assert _review(client, kscl, sheet_id, "kscl-review").status_code == 200
    # BGĐ duyệt thay khi GĐKT vắng
    sheet = _review(client, chairman, sheet_id, "director-decision").json()
    assert sheet["status"] == "APPROVED"
    assert sheet["prepared_by"] == "Nguyễn Văn Ca Trưởng"
    assert sheet["kscl_verified_by"] == full_name(kscl)
    assert sheet["approved_by"] == full_name(chairman)


def test_nobody_can_review_their_own_claim(client, admin):
    ws = _workshop_ids(client, admin)["PX_GCCK"]
    gcck, kscl, director = (login_headers(client, f"{n}@vico.vn") for n in ("gcck", "kscl", "gd.kythuat"))

    own = _piecework_entry(client, admin, admin, ws, "VF1")
    assert _verify(client, admin, own).status_code == 403
    assert _verify(client, kscl, own).status_code == 200
    sheet_id = _submit_sheet(client, admin, ws, own)
    assert _review(client, admin, sheet_id, "kscl-review").status_code == 403
    batch = client.post(
        "/api/piecework/sheets/batch-kscl-review",
        headers=admin,
        json={"sheet_ids": [sheet_id], "decision": "approve"},
    )
    assert batch.status_code == 403

    # Kể cả khi Admin được cấp lại quyền duyệt: đã thẩm tra thì không được duyệt cuối
    _set_permission(client, admin, "ADMIN", "piecework.approve_tech_director", True)
    reviewed = _submit_sheet(client, gcck, ws, _verified(client, gcck, kscl, admin, ws, "VF2"))
    assert _review(client, admin, reviewed, "kscl-review").status_code == 200
    assert _review(client, admin, reviewed, "director-decision").status_code == 403
    batch = client.post(
        "/api/piecework/sheets/batch-director-decision",
        headers=admin,
        json={"sheet_ids": [reviewed], "decision": "approve"},
    )
    assert batch.status_code == 403
    assert _review(client, director, reviewed, "director-decision").status_code == 200


def test_kcs_verify_many_entries_at_once(client, admin):
    """Nhật ký chỉ chứa 64 ký tự mã đối tượng: xác nhận nhiều dòng một lần không được lỗi 500."""
    ws = _workshop_ids(client, admin)["PX_GCCK"]
    gcck, kscl = login_headers(client, "gcck@vico.vn"), login_headers(client, "kscl@vico.vn")
    ids = [_piecework_entry(client, gcck, admin, ws, f"VF{i}") for i in range(45)]
    res = client.post(
        "/api/piecework/entries/kcs-verify",
        headers=kscl,
        json={"entry_ids": ids, "verified": True},
    )
    assert res.status_code == 200 and len(res.json()) == 45


# --- Hồ sơ KPH, Kho Tri Thức, Kaizen -------------------------------------------------------------


def _ticket_with_lesson(client, admin, engineer):
    product_id, defect_id = _product_and_defect(client, admin)
    created = client.post(
        "/api/tech-meeting/tickets",
        headers=engineer,
        json={"product_id": product_id, "symptom_defect_type_id": defect_id, "force_new": True},
    )
    assert created.status_code in (200, 201), created.text
    base = f"/api/tech-meeting/tickets/{created.json()['id']}"
    rec = client.post(
        f"{base}/recommendations",
        headers=engineer,
        json={"meeting_date": TODAY, "approved_by": "GĐKT", "current_goods_action": "Hàn đắp"},
    )
    assert rec.status_code in (200, 201), rec.text
    closed = client.post(
        f"{base}/close",
        headers=engineer,
        json={"verified_root_cause": "Cát ẩm", "successful_fix_summary": "Sấy cát"},
    )
    assert closed.status_code == 200, closed.text
    return client.get(base, headers=engineer).json()


def test_kph_cannot_be_closed_without_leader(client, admin):
    engineer, director, data_manager = (
        login_headers(client, f"{n}@vico.vn") for n in ("kysu.nccn", "gd.kythuat", "dulieu.nccn")
    )
    ticket = _ticket_with_lesson(client, admin, engineer)
    assert ticket["status"] == "PENDING_LESSON_APPROVAL"
    base, lesson = f"/api/tech-meeting/tickets/{ticket['id']}", ticket["lesson_kb_entry_id"]

    assert client.put(base, headers=engineer, json={"status": "CLOSED_EFFECTIVE"}).status_code in (400, 403)
    for headers in (engineer, data_manager):
        ready = client.put(f"/api/kb/entries/{lesson}", headers=headers, json={"sync_status": "READY"})
        assert ready.status_code == 403
    # Sửa câu chữ bản nháp thì được, nhưng không vì thế mà thành đã duyệt
    edited = client.put(f"/api/kb/entries/{lesson}", headers=data_manager, json={"raw_text": "Nội dung bổ sung"})
    assert edited.status_code == 200 and edited.json()["sync_status"] != "READY"

    assert client.post(f"{base}/approve-lesson", headers=director, json={}).status_code == 200
    assert client.get(base, headers=engineer).json()["status"] == "CLOSED_EFFECTIVE"
    assert client.put(base, headers=engineer, json={"verified_root_cause": "Khác"}).status_code == 403
    assert client.put(f"{base}/draft", headers=engineer, json={"draft_root_cause": "Khác"}).status_code == 403
    assert client.delete(base, headers=engineer).status_code == 403
    late = client.put(f"/api/kb/entries/{lesson}", headers=data_manager, json={"raw_text": "Sửa sau duyệt"})
    assert late.status_code == 403
    for headers in (data_manager, engineer):
        obsolete = client.put(f"/api/kb/entries/{lesson}", headers=headers, json={"sync_status": "OBSOLETE"})
        assert obsolete.status_code == 403
    assert client.delete(base, headers=director).status_code in (200, 204)


def test_restricted_document_needs_view_permission(client, admin, test_engine):
    engineer = login_headers(client, "kysu.nccn@vico.vn")
    product_id, _ = _product_and_defect(client, admin)
    with Session(test_engine) as db:
        entry = KnowledgeEntry(
            source_type="REFERENCE_BOOK",
            title="Sách mật",
            raw_text="bí mật",
            sync_status="READY",
            is_restricted=True,
            product_id=product_id,
        )
        db.add(entry)
        db.commit()
        entry_id = entry.id
    workspace = f"/api/ai-chat/products/{product_id}/workspace"
    assert "Sách mật" in client.get(workspace, headers=engineer).text
    _set_permission(client, admin, "KY_SU_NCCN", "kb.view_restricted", False)
    res = client.put(f"/api/kb/entries/{entry_id}", headers=engineer, json={"is_restricted": False})
    assert res.status_code == 403 and "bí mật" not in res.text
    assert "Sách mật" not in client.get(workspace, headers=engineer).text


def test_approved_kaizen_is_locked(client, test_engine):
    engineer, director = (login_headers(client, f"{n}@vico.vn") for n in ("kysu.nccn", "gd.kythuat"))
    created = client.post(
        "/api/kaizen/projects", headers=engineer, json={"name": "Giảm rỗ", "tasks": [{"title": "Sấy cát"}]}
    )
    assert created.status_code in (200, 201), created.text
    project = created.json()
    base = f"/api/kaizen/projects/{project['id']}"
    task = f"{base}/tasks/{project['tasks'][0]['id']}"
    assert client.patch(task, headers=engineer, json={"status": "COMPLETED"}).status_code == 200
    with Session(test_engine) as db:
        report = KaizenReportDocument(
            kaizen_project_id=project["id"], title="Báo cáo", report_content="Kết quả", status="PENDING_APPROVAL"
        )
        db.add(report)
        db.commit()
        report_url = f"/api/kaizen/reports/{report.id}"
    for url in (report_url, base):
        approved = client.post(f"{url}/approve", headers=director)
        assert approved.status_code == 200, approved.text

    assert client.patch(base, headers=engineer, json={"after_defect_rate_pct": 0.1}).status_code == 403
    assert client.patch(task, headers=engineer, json={"status": "IN_PROGRESS"}).status_code == 403
    assert client.delete(task, headers=engineer).status_code == 403
    assert client.post(f"{base}/tasks", headers=engineer, json={"title": "Thêm"}).status_code == 403
    assert client.delete(base, headers=engineer).status_code == 403
    assert client.delete(report_url, headers=engineer).status_code == 403

    reopened = client.patch(base, headers=director, json={"status": "IN_PROGRESS"}).json()
    assert reopened["status"] == "IN_PROGRESS" and reopened["approved_by"] is None
    assert client.patch(base, headers=engineer, json={"after_defect_rate_pct": 0.1}).status_code == 200


# --- Dữ liệu khách hàng và album ảnh -------------------------------------------------------------


def test_workshop_sees_kph_without_customer_data(client, admin):
    engineer, gcck = login_headers(client, "kysu.nccn@vico.vn"), login_headers(client, "gcck@vico.vn")
    product = next(p for p in client.get("/api/products", headers=admin).json() if p["customer"])
    _, defect_id = _product_and_defect(client, admin)
    complaint = client.post(
        "/api/tech-meeting/complaints",
        headers=engineer,
        json={
            "received_date": TODAY,
            "product_id": product["id"],
            "defect_type_id": defect_id,
            "feedback_content": "KHACH-PHAN-ANH-RIENG",
        },
    ).json()
    opened = client.post(f"/api/tech-meeting/complaints/{complaint['id']}/open-ticket", headers=engineer)
    assert opened.status_code in (200, 201), opened.text
    tickets = client.get("/api/tech-meeting/tickets", headers=engineer)
    ticket_id = tickets.json()[0]["id"]
    ws = _workshop_ids(client, admin)
    ht = login_headers(client, "hoanthien@vico.vn")
    other = _create_report(client, admin, ht, ws["PX_HOAN_THIEN"]).json()
    own = _create_report(client, admin, gcck, ws["PX_GCCK"]).json()

    assert client.get("/api/tech-meeting/complaints", headers=gcck).status_code == 403
    assert client.get(f"/api/tech-meeting/tickets/{ticket_id}/ai-brief", headers=gcck).status_code == 403
    assert client.get(f"/api/tech-meeting/tickets/{ticket_id}/pdf", headers=gcck).status_code == 200
    for path in ("tickets", f"tickets/{ticket_id}", "agenda"):
        res = client.get(f"/api/tech-meeting/{path}", headers=gcck)
        assert res.status_code == 200, path
        assert product["customer"]["name"] not in res.text, path
        assert other["album_share_token"] not in res.text, path
    assert own["album_share_token"] in client.get("/api/tech-meeting/agenda", headers=gcck).text

    assert client.get("/api/tech-meeting/complaints", headers=engineer).status_code == 200
    assert product["customer"]["name"] in tickets.text
    assert other["album_share_token"] in client.get("/api/tech-meeting/agenda", headers=engineer).text


def test_album_link_expires_and_can_be_revoked(client, admin, test_engine):
    ht, gcck = login_headers(client, "hoanthien@vico.vn"), login_headers(client, "gcck@vico.vn")
    ws = _workshop_ids(client, admin)
    report = _create_report(client, admin, ht, ws["PX_HOAN_THIEN"]).json()
    row_id = report["lines"][0]["defect_rows"][0]["id"]
    uploaded = client.post(
        f"/api/reports/bm0403/defect-rows/{row_id}/photos",
        headers=ht,
        files={"files": ("a.jpg", b"\xff\xd8\xff1", "image/jpeg")},
    )
    assert uploaded.status_code in (200, 201), uploaded.text
    photo = uploaded.json()[0]
    customer = report["lines"][0]["product"]["customer"]["name"]
    token = report["album_share_token"]
    album = f"/api/reports/public-album/{token}"
    photo_url = f"{album}/photos/{photo['id']}"
    signed_url = f"{photo_url}?k={report['album_photo_key']}"

    guest = client.get(album)
    assert guest.status_code == 200 and customer not in guest.text
    assert guest.json()["lines"][0]["rows"][0]["photos"][0]["drive_file_ref"] is None
    assert client.get(photo_url).status_code == 200
    assert customer in client.get(album, headers=ht).text
    assert customer not in client.get(album, headers=gcck).text

    with Session(test_engine) as db:
        db.get(DailyReport, report["id"]).album_expires_at = datetime.now(UTC) - timedelta(minutes=1)
        db.commit()
    for headers in ({}, gcck):
        assert client.get(album, headers=headers).status_code == 410
    assert client.get(photo_url).status_code == 410
    assert client.get(f"{photo_url}?k=sai").status_code == 410
    # Người trong xưởng vẫn xem bình thường trong phần mềm
    inside = client.get(album, headers=ht)
    assert inside.status_code == 200
    assert client.get(inside.json()["lines"][0]["rows"][0]["photos"][0]["url"]).status_code == 200
    assert client.get(signed_url).status_code == 200

    link = f"/api/reports/daily/{report['id']}/album-link"
    assert client.post(f"{link}/renew", headers=gcck).status_code == 403
    assert client.post(f"{link}/renew", headers=ht).status_code == 200
    assert client.get(album).status_code == 200

    assert client.post(f"{link}/revoke", headers=gcck).status_code == 403
    revoked = client.post(f"{link}/revoke", headers=ht).json()
    assert revoked["album_share_token"] != token
    assert client.get(album).status_code == 404
    assert client.get(signed_url).status_code == 404


def test_otp_limit_holds_under_parallel_guesses(client):
    email = "duc1@vico.vn"
    assert client.post("/api/auth/forgot-password/request", json={"email": email}).status_code == 200

    def guess(i):
        body = {"email": email, "otp_code": f"{i:06d}", "new_password": "Moi@2026"}
        return client.post("/api/auth/forgot-password/confirm", json=body).json().get("detail", "")

    with ThreadPoolExecutor(20) as pool:
        details = list(pool.map(guess, range(20)))
    assert sum("không chính xác" in d for d in details) <= settings.otp_max_attempts
