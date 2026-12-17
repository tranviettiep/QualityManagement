from sqlalchemy import select

from app.database import get_db
from app.main import app
from app.models import (
    DefectTicket,
    DefectType,
    KaizenProject,
    KnowledgeEntry,
    Product,
    RolePermission,
)
from tests.conftest import login_headers


def _get_test_db():
    return next(app.dependency_overrides[get_db]())


def test_nccn_dossier_blocks_workshop_role_with_403(client_and_sandbox):
    client, _ = client_and_sandbox
    assert client.get("/api/ai-chat/nccn-dossier/products").status_code == 401
    for ws_email in ("hoanthien@vico.vn", "duc1@vico.vn"):
        headers = login_headers(client, ws_email)
        assert client.get("/api/ai-chat/nccn-dossier/products", headers=headers).status_code == 403
        assert (
            client.get(
                "/api/ai-chat/nccn-dossier/lookup",
                params={"q": "AL.WW02"},
                headers=headers,
            ).status_code
            == 403
        )


def test_nccn_dossier_products_lookup_kaizen_and_unknown_404(client_and_sandbox):
    client, _ = client_and_sandbox
    headers = login_headers(client, "kysu.nccn@vico.vn")

    db = _get_test_db()
    try:
        al02 = db.scalar(select(Product).where(Product.code == "AL.WW02"))
        assert al02 is not None
        # Bổ sung Kaizen theo nhóm SP và theo product_ids_json để kiểm tra khớp chéo
        db.add(
            KaizenProject(
                code="KZ-GROUP-TEST",
                name="Giảm rỗ khí nhóm sản phẩm WW",
                product_id=None,
                product_group_id=al02.product_group_id,
                product_ids_json=[],
                process_scope="MOLDING_LFC",
                status="IN_PROGRESS",
                problem_statement="Kiểm tra áp suất chân không theo nhóm",
                metric_unit="% lỗi",
            )
        )
        db.add(
            KaizenProject(
                code="KZ-MULTI-TEST",
                name="Tối ưu tốc độ rót đa mã",
                product_id=None,
                product_group_id=None,
                product_ids_json=[al02.id],
                process_scope="MELTING_POURING",
                status="NEW",
                notes="Áp dụng đa mã",
                metric_unit="% lỗi",
            )
        )
        db.commit()
    finally:
        db.close()

    prods_resp = client.get("/api/ai-chat/nccn-dossier/products", headers=headers)
    assert prods_resp.status_code == 200, prods_resp.text
    prods = prods_resp.json()
    assert any(p["code"] == "AL.WW02" for p in prods)

    lookup_resp = client.get(
        "/api/ai-chat/nccn-dossier/lookup",
        params={"q": "AL.WW02"},
        headers=headers,
    )
    assert lookup_resp.status_code == 200, lookup_resp.text
    data = lookup_resp.json()

    assert data["product"]["code"] == "AL.WW02"
    assert "plant_profile" in data
    assert "bm0403" in data and data["bm0403"]["tot_eval"] >= 0
    assert "bm0402" in data
    assert "ontology_matches" in data

    kaizen_codes = {k["code"] for k in data["kaizens"]}
    assert "KZ-GROUP-TEST" in kaizen_codes
    assert "KZ-MULTI-TEST" in kaizen_codes

    miss_resp = client.get(
        "/api/ai-chat/nccn-dossier/lookup",
        params={"q": "SP_KHONG_TON_TAI_999"},
        headers=headers,
    )
    assert miss_resp.status_code == 404


def test_nccn_dossier_rbac_filters_restricted_kb_confidential_and_customer(client_and_sandbox):
    client, _ = client_and_sandbox
    db = _get_test_db()
    try:
        al02 = db.scalar(select(Product).where(Product.code == "AL.WW02"))
        defect = db.scalar(select(DefectType))
        assert al02 is not None and defect is not None

        db.add(
            KnowledgeEntry(
                source_type="HDCN_DOC",
                product_id=al02.id,
                process_scope="MOLDING_LFC",
                is_restricted=True,
                title="Bí quyết đúc độc quyền AL.WW02",
                doc_code="RES-ALWW02-01",
                raw_text="Thông số hạn chế chỉ nội bộ có quyền xem.",
                sync_status="READY",
                embedding_model="local-ngram-v1",
            )
        )
        db.add(
            KnowledgeEntry(
                source_type="HDCN_DOC",
                product_id=al02.id,
                process_scope="ALL",
                is_restricted=False,
                title="\u0042\u00e1o gi\u00e1 & \u0048\u1ee3p \u0111\u1ed3ng test",
                doc_code="CON-ALWW02-01",
                drive_file_ref="AL.WW02/\x68\x6f\x70 \x64\x6f\x6e\x67/secret.pdf",
                raw_text="Giá bán thương mại",
                sync_status="READY",
                embedding_model="local-ngram-v1",
            )
        )
        db.add(
            DefectTicket(
                code="KPH-RBAC-TEST-01",
                product_id=al02.id,
                symptom_defect_type_id=defect.id,
                source_type="CUSTOMER_COMPLAINT",
                source_note="Khách hàng ABC phàn nàn bề mặt",
                status="OPEN",
            )
        )

        # Gỡ tạm quyền kb.view_restricted và tech_meeting.view_complaints của KY_SU_NCCN
        perms_to_remove = db.scalars(
            select(RolePermission).where(
                RolePermission.role_code == "KY_SU_NCCN",
                RolePermission.permission_key.in_(
                    ["kb.view_restricted", "tech_meeting.view_complaints"]
                ),
            )
        ).all()
        assert len(perms_to_remove) == 2
        for rp in perms_to_remove:
            rp.is_allowed = False
        db.commit()
    finally:
        db.close()

    headers = login_headers(client, "kysu.nccn@vico.vn")
    resp = client.get(
        "/api/ai-chat/nccn-dossier/lookup",
        params={"q": "AL.WW02"},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()

    kb_codes = {k["doc_code"] for k in payload["kb_docs"]}
    assert "RES-ALWW02-01" not in kb_codes
    assert "CON-ALWW02-01" not in kb_codes

    # Tên khách hàng và nội dung khiếu nại KH phải bị ẩn khi thiếu quyền tech_meeting.view_complaints
    assert payload["product"]["customer_name"] is None
    assert payload["product"]["customer_code"] is None
    complaint_ticket = next(
        t for t in payload["tickets"] if t["code"] == "KPH-RBAC-TEST-01"
    )
    assert complaint_ticket["source_note"] == "[Ẩn nội dung khiếu nại KH theo phân quyền]"

    # Ban GĐ có cả kb.view_restricted lẫn tech_meeting.view_complaints -> thấy bản restricted & tên KH, nhưng vẫn khóa tài liệu thương mại
    bgd_headers = login_headers(client, "chutich@vico.vn")
    bgd_resp = client.get(
        "/api/ai-chat/nccn-dossier/lookup",
        params={"q": "AL.WW02"},
        headers=bgd_headers,
    )
    assert bgd_resp.status_code == 200, bgd_resp.text
    bgd_payload = bgd_resp.json()
    bgd_kb_codes = {k["doc_code"] for k in bgd_payload["kb_docs"]}
    assert "RES-ALWW02-01" in bgd_kb_codes
    assert "CON-ALWW02-01" not in bgd_kb_codes
    assert bgd_payload["product"]["customer_name"] is not None
