import io
import openpyxl

from app.routers.piecework import calc_scrap_amount_vnd
from tests.conftest import login_headers


def test_calc_scrap_amount_matches_factory_sheet_half_up():
    # Kiểm chứng khớp 100% từng dòng trên Hình 1 (media_1794108540065_8a2e6c58.jpg)
    assert calc_scrap_amount_vnd(419, 80, 709) == 237657
    assert calc_scrap_amount_vnd(196, 80, 2024) == 317363
    assert calc_scrap_amount_vnd(157, 80, 2024) == 254214
    # 215 * 90% * 2571 = 497488.5 -> phải làm tròn HALF_UP thành 497489 (không phải 497488)
    assert calc_scrap_amount_vnd(215, 90, 2571) == 497489
    assert calc_scrap_amount_vnd(110, 50, 2024) == 111320
    assert calc_scrap_amount_vnd(136, 80, 1403) == 152646

    total = (
        237657
        + 317363
        + 254214
        + 3 * 497489
        + 3 * 111320
        + 3 * 152646
    )
    assert total == 3093599


def test_piecework_end_to_end_bm0403_sync_kcs_verify_and_2step_approval(
    client_and_sandbox,
):
    client, _ = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")
    gcck_headers = login_headers(client, "gcck@vico.vn")
    kscl_headers = login_headers(client, "kscl@vico.vn")
    gdkt_headers = login_headers(client, "gd.kythuat@vico.vn")

    # 1. Lấy đơn vị PX Hoàn thiện, sản phẩm & loại lỗi
    me_ht = client.get("/api/auth/me", headers=ht_headers).json()
    ht_ws_id = me_ht["user"]["workshop_unit_id"]
    assert me_ht["permissions"]["piecework.view"] is True
    assert me_ht["permissions"]["piecework.create_edit_own"] is True
    assert me_ht["permissions"]["piecework.verify_kscl"] is False

    prods = client.get("/api/products/workshop-active", headers=ht_headers).json()
    prod_a = prods[0]
    prod_b = prods[1]
    defects = client.get("/api/catalog/defect-types", headers=kscl_headers).json()
    def_scrap = defects[0]
    def_rework = defects[1]

    # 2. PX Hoàn thiện lưu Báo cáo Ca (BM.KTCN.04.03) có 2 phôi Hủy & 5 chi tiết Xử lý
    rep_resp = client.post(
        "/api/reports/bm0403",
        headers=ht_headers,
        json={
            "workshop_unit_id": ht_ws_id,
            "report_date": "2026-11-08",
            "shift_code": "CA_NGAY_CHUNG",
            "shift_label": "Ca ngày (07:00–17:00)",
            "reporter_name": "Nguyễn Văn Hoàng",
            "lines": [
                {
                    "product_id": prod_a["id"],
                    "evaluated_qty": 20,
                    "is_100_pass": False,
                    "defect_rows": [
                        {
                            "scrap_defect_type_id": def_scrap["id"],
                            "scrap_qty": 2,
                            "rework_qty": 0,
                            "note": "Lệch thao cát",
                        },
                        {
                            "rework_defect_type_id": def_rework["id"],
                            "rework_qty": 5,
                            "scrap_qty": 0,
                            "note": "Hàn đắp mài phẳng bavia",
                        },
                    ],
                }
            ],
        },
    )
    assert rep_resp.status_code == 201, rep_resp.text

    # 3. API gợi ý từ BM.04.03 tự động trả về 1 mục SCRAP (remaining=2) & 1 mục REWORK (remaining=5)
    sug_resp = client.get(
        "/api/piecework/bm0403-suggestions?date_from=2026-11-08&date_to=2026-11-08",
        headers=ht_headers,
    )
    assert sug_resp.status_code == 200
    sugs = sug_resp.json()
    scrap_sug = next(
        s
        for s in sugs
        if s["item_type"] == "SCRAP" and s["product"]["id"] == prod_a["id"]
    )
    rework_sug = next(
        s
        for s in sugs
        if s["item_type"] == "REWORK" and s["product"]["id"] == prod_a["id"]
    )
    assert scrap_sug["remaining_qty"] == 2
    assert rework_sug["remaining_qty"] == 5

    # 4. PX Hoàn thiện đưa 2 phôi Hủy (VF0718101, VF0718104) & 1 dòng Xử lý (5 cái, 3.5 giờ) vào Sổ kê khai
    batch_resp = client.post(
        "/api/piecework/entries/batch",
        headers=ht_headers,
        json={
            "entries": [
                {
                    "workshop_unit_id": ht_ws_id,
                    "source_defect_row_id": scrap_sug["source_defect_row_id"],
                    "entry_date": "2026-11-08",
                    "item_type": "SCRAP",
                    "product_id": prod_a["id"],
                    "defect_type_id": def_scrap["id"],
                    "cause_text": scrap_sug["suggested_cause_text"],
                    "handover_destination": "Hồi liệu",
                    "piece_serial_code": "VF0718101",
                    "weight_kg": 215,
                    "stage_completion_pct": 90,
                    "unit_price_vnd": 2571,
                    "workshop_preparer_name": "Nguyễn Văn Hoàng",
                },
                {
                    "workshop_unit_id": ht_ws_id,
                    "source_defect_row_id": scrap_sug["source_defect_row_id"],
                    "entry_date": "2026-11-08",
                    "item_type": "SCRAP",
                    "product_id": prod_a["id"],
                    "defect_type_id": def_scrap["id"],
                    "cause_text": scrap_sug["suggested_cause_text"],
                    "handover_destination": "Hồi liệu",
                    "piece_serial_code": "VF0718104",
                    "weight_kg": 215,
                    "stage_completion_pct": 90,
                    # Chưa điền đơn giá ở phôi 2 để kiểm tra bổ sung đơn giá sau khi KCS đã xác nhận!
                    "unit_price_vnd": None,
                    "workshop_preparer_name": "Nguyễn Văn Hoàng",
                },
                {
                    "workshop_unit_id": ht_ws_id,
                    "source_defect_row_id": rework_sug["source_defect_row_id"],
                    "entry_date": "2026-11-08",
                    "item_type": "REWORK",
                    "product_id": prod_a["id"],
                    "defect_type_id": def_rework["id"],
                    "cause_text": rework_sug["suggested_cause_text"],
                    "handover_destination": "Kho Thành phẩm",
                    "quantity": 5,
                    "rework_hours": 3.5,
                    "workshop_preparer_name": "Nguyễn Văn Hoàng",
                    "note": "Hàn bù + mài dưỡng",
                },
            ]
        },
    )
    assert batch_resp.status_code == 201, batch_resp.text
    created = batch_resp.json()
    assert len(created) == 3
    assert created[0]["amount_vnd"] == 497489
    assert created[1]["amount_vnd"] is None
    entry_ids = [e["id"] for e in created]

    # Sau khi đã kê khai đủ SL, danh sách gợi ý BM.04.03 ngày 08/11 không còn mục thừa
    sugs_after = client.get(
        "/api/piecework/bm0403-suggestions?date_from=2026-11-08&date_to=2026-11-08",
        headers=ht_headers,
    ).json()
    assert not any(
        s["source_defect_row_id"]
        in (scrap_sug["source_defect_row_id"], rework_sug["source_defect_row_id"])
        for s in sugs_after
    )

    # 5. Chặn kê khai trùng mã số phôi VF0718101 (kể cả khác chữ hoa/thường)
    dup_resp = client.post(
        "/api/piecework/entries/batch",
        headers=ht_headers,
        json={
            "entries": [
                {
                    "workshop_unit_id": ht_ws_id,
                    "entry_date": "2026-11-08",
                    "item_type": "SCRAP",
                    "product_id": prod_b["id"],
                    "cause_text": "Nứt móc cẩu",
                    "handover_destination": "Hồi liệu",
                    "piece_serial_code": "vf0718101",
                    "weight_kg": 157,
                    "stage_completion_pct": 80,
                }
            ]
        },
    )
    assert dup_resp.status_code == 400

    # 6. Cô lập phân xưởng: PX GCCK không nhìn thấy dữ liệu của PX Hoàn thiện
    gcck_list = client.get("/api/piecework/entries", headers=gcck_headers).json()
    assert all(r["workshop_unit_id"] != ht_ws_id for r in gcck_list)

    # 7. Chưa có xác nhận KCS thì chưa được gom Phiếu tổng hợp
    premature_sheet = client.post(
        "/api/piecework/sheets",
        headers=ht_headers,
        json={
            "workshop_unit_id": ht_ws_id,
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
            "prepared_by": "Nguyễn Văn Hoàng",
            "entry_ids": entry_ids,
        },
    )
    assert premature_sheet.status_code == 400

    # 8. KCS (Phòng KSCL) xác nhận hiện trường 3 dòng hằng ngày
    verify_resp = client.post(
        "/api/piecework/entries/kcs-verify",
        headers=kscl_headers,
        json={
            "entry_ids": entry_ids,
            "verified": True,
            "verifier_name": "Trần Thị KCS",
        },
    )
    assert verify_resp.status_code == 200
    assert all(e["kcs_verified"] is True for e in verify_resp.json())

    # Sau khi KCS xác nhận: sửa % công đoạn bị khóa, nhưng cập nhật Đơn giá (2571) vẫn được phép!
    locked_tech = client.patch(
        f"/api/piecework/entries/{entry_ids[1]}",
        headers=ht_headers,
        json={"stage_completion_pct": 100},
    )
    assert locked_tech.status_code == 400

    price_fill = client.patch(
        f"/api/piecework/entries/{entry_ids[1]}",
        headers=ht_headers,
        json={"unit_price_vnd": 2571},
    )
    assert price_fill.status_code == 200
    assert price_fill.json()["amount_vnd"] == 497489

    # 9. Lập Phiếu Tổng hợp tháng 11 -> Gửi KSCL thẩm tra -> GĐKT trả lại 1 lần -> Sửa & Trình lại -> GĐKT Phê duyệt
    sheet_resp = client.post(
        "/api/piecework/sheets",
        headers=ht_headers,
        json={
            "workshop_unit_id": ht_ws_id,
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
            "prepared_by": "Nguyễn Văn Hoàng",
            "entry_ids": entry_ids,
        },
    )
    assert sheet_resp.status_code == 201, sheet_resp.text
    sheet = sheet_resp.json()
    sheet_id = sheet["id"]
    assert sheet["code"].startswith("LK-HT-202611-")
    assert sheet["summary"]["scrap_piece_count"] == 2
    assert sheet["summary"]["scrap_total_weight_kg"] == 430.0
    assert sheet["summary"]["scrap_total_amount_vnd"] == 497489 * 2
    assert sheet["summary"]["rework_total_qty"] == 5
    assert sheet["summary"]["rework_total_hours"] == 3.5

    # Trình KSCL
    sub1 = client.post(
        f"/api/piecework/sheets/{sheet_id}/submit",
        headers=ht_headers,
        json={"actor_name": "Nguyễn Văn Hoàng"},
    )
    assert sub1.status_code == 200
    assert sub1.json()["status"] == "PENDING_KSCL"

    # Phòng KSCL thẩm tra -> chuyển GĐKT
    kscl_ok = client.post(
        f"/api/piecework/sheets/{sheet_id}/kscl-review?decision=approve",
        headers=kscl_headers,
        json={"actor_name": "Lê Văn Trưởng KSCL", "note": "Đã đối chiếu sổ ca & phôi hồi liệu"},
    )
    assert kscl_ok.status_code == 200
    assert kscl_ok.json()["status"] == "PENDING_TECH_DIRECTOR"

    # GĐKT trả lại yêu cầu ghi rõ ghi chú lô hàng
    gd_ret = client.post(
        f"/api/piecework/sheets/{sheet_id}/director-decision?decision=return",
        headers=gdkt_headers,
        json={"actor_name": "GĐKT VICO", "note": "Bổ sung ghi chú đợt giao hồi liệu"},
    )
    assert gd_ret.status_code == 200
    assert gd_ret.json()["status"] == "RETURNED"

    # Phân xưởng cập nhật ghi chú & trình lại -> KSCL duyệt -> GĐKT phê duyệt cuối
    client.patch(
        f"/api/piecework/sheets/{sheet_id}",
        headers=ht_headers,
        json={"notes": "Đã bàn giao PX Liệu đợt 1 ngày 08/11"},
    )
    client.post(
        f"/api/piecework/sheets/{sheet_id}/submit",
        headers=ht_headers,
        json={},
    )
    client.post(
        f"/api/piecework/sheets/{sheet_id}/kscl-review?decision=approve",
        headers=kscl_headers,
        json={"actor_name": "Lê Văn Trưởng KSCL"},
    )
    gd_ok = client.post(
        f"/api/piecework/sheets/{sheet_id}/director-decision?decision=approve",
        headers=gdkt_headers,
        json={"actor_name": "GĐKT VICO", "note": "Đồng ý bổ sung lương khoán tháng 11"},
    )
    assert gd_ok.status_code == 200
    final_sheet = gd_ok.json()
    assert final_sheet["status"] == "APPROVED"
    assert final_sheet["approved_by"] == "Giám đốc Kỹ thuật VICO"

    # Sau khi APPROVED, mọi chỉnh sửa đều bị khóa
    assert (
        client.patch(
            f"/api/piecework/entries/{entry_ids[0]}",
            headers=ht_headers,
            json={"unit_price_vnd": 3000},
        ).status_code
        == 400
    )

    # 10. Xuất file Excel (.xlsx) có đủ 2 sheet chuẩn Hình 1 & Hình 2
    xlsx_resp = client.get(
        f"/api/piecework/sheets/{sheet_id}/export.xlsx",
        headers=ht_headers,
    )
    assert xlsx_resp.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_resp.content))
    assert wb.sheetnames == ["1. Hang huy bu luong", "2. Hang loi xu ly"]
    ws1 = wb["1. Hang huy bu luong"]
    assert ws1["C5"].value == "VF0718101"
    assert ws1["J5"].value == 497489
    assert ws1["J7"].value == 497489 * 2
    ws2 = wb["2. Hang loi xu ly"]
    assert ws2["F5"].value == 5
    assert ws2["G5"].value == 3.5


def _create_verified_sheet(
    client,
    *,
    ht_headers: dict[str, str],
    kscl_headers: dict[str, str],
    ws_id: int,
    product_id: int,
    serial_code: str,
    submit: bool = True,
) -> dict:
    batch_resp = client.post(
        "/api/piecework/entries/batch",
        headers=ht_headers,
        json={
            "entries": [
                {
                    "workshop_unit_id": ws_id,
                    "entry_date": "2026-11-12",
                    "item_type": "SCRAP",
                    "product_id": product_id,
                    "cause_text": "Lệch thao cát",
                    "handover_destination": "Hồi liệu",
                    "piece_serial_code": serial_code,
                    "weight_kg": 200,
                    "stage_completion_pct": 80,
                    "unit_price_vnd": 2000,
                    "workshop_preparer_name": "Nguyễn Văn Hoàng",
                }
            ]
        },
    )
    assert batch_resp.status_code == 201, batch_resp.text
    entry_id = batch_resp.json()[0]["id"]

    verify_resp = client.post(
        "/api/piecework/entries/kcs-verify",
        headers=kscl_headers,
        json={
            "entry_ids": [entry_id],
            "verified": True,
            "verifier_name": "Trần Thị KCS",
        },
    )
    assert verify_resp.status_code == 200, verify_resp.text

    sheet_resp = client.post(
        "/api/piecework/sheets",
        headers=ht_headers,
        json={
            "workshop_unit_id": ws_id,
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
            "prepared_by": "Nguyễn Văn Hoàng",
            "entry_ids": [entry_id],
        },
    )
    assert sheet_resp.status_code == 201, sheet_resp.text
    sheet = sheet_resp.json()
    if submit:
        sub_resp = client.post(
            f"/api/piecework/sheets/{sheet['id']}/submit",
            headers=ht_headers,
            json={"actor_name": "Nguyễn Văn Hoàng"},
        )
        assert sub_resp.status_code == 200, sub_resp.text
        return sub_resp.json()
    return sheet


def test_piecework_batch_kscl_review_atomic_and_validation(client_and_sandbox):
    client, _ = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")
    kscl_headers = login_headers(client, "kscl@vico.vn")

    ht_ws_id = client.get("/api/auth/me", headers=ht_headers).json()["user"][
        "workshop_unit_id"
    ]
    prod_id = client.get("/api/products/workshop-active", headers=ht_headers).json()[0][
        "id"
    ]

    s1 = _create_verified_sheet(
        client,
        ht_headers=ht_headers,
        kscl_headers=kscl_headers,
        ws_id=ht_ws_id,
        product_id=prod_id,
        serial_code="VF-BATCH-KSCL-01",
        submit=True,
    )
    s2 = _create_verified_sheet(
        client,
        ht_headers=ht_headers,
        kscl_headers=kscl_headers,
        ws_id=ht_ws_id,
        product_id=prod_id,
        serial_code="VF-BATCH-KSCL-02",
        submit=True,
    )
    s_draft = _create_verified_sheet(
        client,
        ht_headers=ht_headers,
        kscl_headers=kscl_headers,
        ws_id=ht_ws_id,
        product_id=prod_id,
        serial_code="VF-BATCH-KSCL-DRAFT",
        submit=False,
    )

    # Phân xưởng không có quyền thẩm tra KSCL -> 403
    forbidden = client.post(
        "/api/piecework/sheets/batch-kscl-review",
        headers=ht_headers,
        json={"sheet_ids": [s1["id"]], "decision": "approve"},
    )
    assert forbidden.status_code == 403

    # Trả lại thiếu lý do -> 400
    missing_note = client.post(
        "/api/piecework/sheets/batch-kscl-review",
        headers=kscl_headers,
        json={"sheet_ids": [s1["id"], s2["id"]], "decision": "return", "note": "   "},
    )
    assert missing_note.status_code == 400

    # Thiếu 1 phiếu không tồn tại -> 404 và không cập nhật s1
    missing_sheet = client.post(
        "/api/piecework/sheets/batch-kscl-review",
        headers=kscl_headers,
        json={"sheet_ids": [s1["id"], 999999], "decision": "approve"},
    )
    assert missing_sheet.status_code == 404
    assert (
        client.get(f"/api/piecework/sheets/{s1['id']}", headers=kscl_headers).json()[
            "status"
        ]
        == "PENDING_KSCL"
    )

    # 1 phiếu sai trạng thái (DRAFT) -> rollback toàn bộ, s1 vẫn PENDING_KSCL
    bad_status = client.post(
        "/api/piecework/sheets/batch-kscl-review",
        headers=kscl_headers,
        json={
            "sheet_ids": [s1["id"], s_draft["id"]],
            "decision": "approve",
            "actor_name": "Lê Văn Trưởng KSCL",
        },
    )
    assert bad_status.status_code == 400
    assert (
        client.get(f"/api/piecework/sheets/{s1['id']}", headers=kscl_headers).json()[
            "status"
        ]
        == "PENDING_KSCL"
    )
    assert (
        client.get(
            f"/api/piecework/sheets/{s_draft['id']}", headers=kscl_headers
        ).json()["status"]
        == "DRAFT"
    )

    # Duyệt hàng loạt (có trùng ID trong payload -> tự loại trùng giữ thứ tự)
    ok_resp = client.post(
        "/api/piecework/sheets/batch-kscl-review",
        headers=kscl_headers,
        json={
            "sheet_ids": [s1["id"], s1["id"], s2["id"]],
            "decision": "approve",
            "actor_name": "Lê Văn Trưởng KSCL",
            "note": "Đạt kiểm tra KSCL hàng loạt",
        },
    )
    assert ok_resp.status_code == 200, ok_resp.text
    body = ok_resp.json()
    assert body["updated_count"] == 2
    assert [sh["id"] for sh in body["sheets"]] == [s1["id"], s2["id"]]
    assert all(sh["status"] == "PENDING_TECH_DIRECTOR" for sh in body["sheets"])
    kscl_name = client.get("/api/auth/me", headers=kscl_headers).json()["user"]["full_name"]
    assert all(sh["kscl_verified_by"] == kscl_name for sh in body["sheets"])


def test_piecework_batch_director_decision_rbac_and_workflow(client_and_sandbox):
    client, _ = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")
    kscl_headers = login_headers(client, "kscl@vico.vn")
    gdkt_headers = login_headers(client, "gd.kythuat@vico.vn")

    ht_ws_id = client.get("/api/auth/me", headers=ht_headers).json()["user"][
        "workshop_unit_id"
    ]
    prod_id = client.get("/api/products/workshop-active", headers=ht_headers).json()[0][
        "id"
    ]

    s1 = _create_verified_sheet(
        client,
        ht_headers=ht_headers,
        kscl_headers=kscl_headers,
        ws_id=ht_ws_id,
        product_id=prod_id,
        serial_code="VF-BATCH-GD-01",
        submit=True,
    )
    s2 = _create_verified_sheet(
        client,
        ht_headers=ht_headers,
        kscl_headers=kscl_headers,
        ws_id=ht_ws_id,
        product_id=prod_id,
        serial_code="VF-BATCH-GD-02",
        submit=True,
    )
    s3 = _create_verified_sheet(
        client,
        ht_headers=ht_headers,
        kscl_headers=kscl_headers,
        ws_id=ht_ws_id,
        product_id=prod_id,
        serial_code="VF-BATCH-GD-03",
        submit=True,
    )

    # Đưa s1, s2 lên PENDING_TECH_DIRECTOR; giữ s3 ở PENDING_KSCL
    kscl_ok = client.post(
        "/api/piecework/sheets/batch-kscl-review",
        headers=kscl_headers,
        json={"sheet_ids": [s1["id"], s2["id"]], "decision": "approve"},
    )
    assert kscl_ok.status_code == 200

    # Phân quyền: PHAN_XUONG & PHONG_KSCL đều bị 403
    assert (
        client.post(
            "/api/piecework/sheets/batch-director-decision",
            headers=ht_headers,
            json={"sheet_ids": [s1["id"]], "decision": "approve"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/piecework/sheets/batch-director-decision",
            headers=kscl_headers,
            json={"sheet_ids": [s1["id"]], "decision": "approve"},
        ).status_code
        == 403
    )

    # Return thiếu note -> 400
    assert (
        client.post(
            "/api/piecework/sheets/batch-director-decision",
            headers=gdkt_headers,
            json={"sheet_ids": [s1["id"]], "decision": "return", "note": ""},
        ).status_code
        == 400
    )

    # Lẫn s3 đang PENDING_KSCL -> rollback toàn bộ, s1 vẫn PENDING_TECH_DIRECTOR
    mixed_status = client.post(
        "/api/piecework/sheets/batch-director-decision",
        headers=gdkt_headers,
        json={"sheet_ids": [s1["id"], s3["id"]], "decision": "approve"},
    )
    assert mixed_status.status_code == 400
    assert (
        client.get(f"/api/piecework/sheets/{s1['id']}", headers=gdkt_headers).json()[
            "status"
        ]
        == "PENDING_TECH_DIRECTOR"
    )

    # GĐKT phê duyệt hàng loạt s1, s2 -> APPROVED
    approve_resp = client.post(
        "/api/piecework/sheets/batch-director-decision",
        headers=gdkt_headers,
        json={
            "sheet_ids": [s1["id"], s2["id"]],
            "decision": "approve",
            "actor_name": "GĐKT VICO",
            "note": "Phê duyệt hàng loạt kỳ tháng 11",
        },
    )
    assert approve_resp.status_code == 200, approve_resp.text
    approve_body = approve_resp.json()
    assert approve_body["updated_count"] == 2
    assert all(sh["status"] == "APPROVED" for sh in approve_body["sheets"])
    assert all(sh["approved_by"] == "Giám đốc Kỹ thuật VICO" for sh in approve_body["sheets"])

    # Đưa s3 lên PENDING_TECH_DIRECTOR rồi GĐKT trả lại kèm note -> RETURNED
    assert (
        client.post(
            "/api/piecework/sheets/batch-kscl-review",
            headers=kscl_headers,
            json={"sheet_ids": [s3["id"]], "decision": "approve"},
        ).status_code
        == 200
    )
    ret_resp = client.post(
        "/api/piecework/sheets/batch-director-decision",
        headers=gdkt_headers,
        json={
            "sheet_ids": [s3["id"]],
            "decision": "return",
            "actor_name": "GĐKT VICO",
            "note": "Kiểm tra lại đơn giá công đoạn",
        },
    )
    assert ret_resp.status_code == 200, ret_resp.text
    ret_body = ret_resp.json()
    assert ret_body["updated_count"] == 1
    assert ret_body["sheets"][0]["status"] == "RETURNED"
    assert ret_body["sheets"][0]["approval_note"] == "[GĐKT trả lại] Kiểm tra lại đơn giá công đoạn"


def test_piecework_entry_rejects_invalid_numbers_and_blank_serial(client_and_sandbox):
    client, _ = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")
    ht_ws_id = client.get("/api/auth/me", headers=ht_headers).json()["user"][
        "workshop_unit_id"
    ]
    prod_id = client.get("/api/products/workshop-active", headers=ht_headers).json()[0][
        "id"
    ]

    def _base_scrap(**overrides):
        row = {
            "workshop_unit_id": ht_ws_id,
            "entry_date": "2026-12-10",
            "item_type": "SCRAP",
            "product_id": prod_id,
            "cause_text": "Lệch thao cát",
            "handover_destination": "Hồi liệu",
            "piece_serial_code": "VF-VALID-001",
            "weight_kg": 10.5,
            "stage_completion_pct": 80,
            "unit_price_vnd": 1000,
        }
        row.update(overrides)
        return row

    # Negative/zero weight -> 422
    assert (
        client.post(
            "/api/piecework/entries/batch",
            headers=ht_headers,
            json={"entries": [_base_scrap(weight_kg=-2.5)]},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/piecework/entries/batch",
            headers=ht_headers,
            json={"entries": [_base_scrap(weight_kg=0)]},
        ).status_code
        == 422
    )

    # Stage completion pct <= 0 or > 100 -> 422
    assert (
        client.post(
            "/api/piecework/entries/batch",
            headers=ht_headers,
            json={"entries": [_base_scrap(stage_completion_pct=101)]},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/piecework/entries/batch",
            headers=ht_headers,
            json={"entries": [_base_scrap(stage_completion_pct=0)]},
        ).status_code
        == 422
    )

    # Negative unit price -> 422
    assert (
        client.post(
            "/api/piecework/entries/batch",
            headers=ht_headers,
            json={"entries": [_base_scrap(unit_price_vnd=-100)]},
        ).status_code
        == 422
    )

    # Blank / whitespace serial code on SCRAP -> 400
    assert (
        client.post(
            "/api/piecework/entries/batch",
            headers=ht_headers,
            json={"entries": [_base_scrap(piece_serial_code="   ")]},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/piecework/entries/batch",
            headers=ht_headers,
            json={"entries": [_base_scrap(piece_serial_code="")]},
        ).status_code
        == 400
    )

    # REWORK with quantity <= 0 or rework_hours <= 0 -> 422
    assert (
        client.post(
            "/api/piecework/entries/batch",
            headers=ht_headers,
            json={
                "entries": [
                    {
                        "workshop_unit_id": ht_ws_id,
                        "entry_date": "2026-12-10",
                        "item_type": "REWORK",
                        "product_id": prod_id,
                        "cause_text": "Mài sửa",
                        "handover_destination": "Kho Thành phẩm",
                        "quantity": 0,
                        "rework_hours": 1.5,
                    }
                ]
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/piecework/entries/batch",
            headers=ht_headers,
            json={
                "entries": [
                    {
                        "workshop_unit_id": ht_ws_id,
                        "entry_date": "2026-12-10",
                        "item_type": "REWORK",
                        "product_id": prod_id,
                        "cause_text": "Mài sửa",
                        "handover_destination": "Kho Thành phẩm",
                        "quantity": 2,
                        "rework_hours": -1,
                    }
                ]
            },
        ).status_code
        == 422
    )

    # Valid SCRAP entry created, then PATCH invalid values -> rejected
    ok_resp = client.post(
        "/api/piecework/entries/batch",
        headers=ht_headers,
        json={"entries": [_base_scrap()]},
    )
    assert ok_resp.status_code == 201, ok_resp.text
    eid = ok_resp.json()[0]["id"]

    assert (
        client.patch(
            f"/api/piecework/entries/{eid}",
            headers=ht_headers,
            json={"weight_kg": -1},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/piecework/entries/{eid}",
            headers=ht_headers,
            json={"stage_completion_pct": 105},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/piecework/entries/{eid}",
            headers=ht_headers,
            json={"unit_price_vnd": -50},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/piecework/entries/{eid}",
            headers=ht_headers,
            json={"piece_serial_code": "   "},
        ).status_code
        == 400
    )


def test_returned_sheet_full_edit_flow_kscl_and_director(client_and_sandbox):
    client, _ = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")
    kscl_headers = login_headers(client, "kscl@vico.vn")
    gdkt_headers = login_headers(client, "gd.kythuat@vico.vn")

    ht_ws_id = client.get("/api/auth/me", headers=ht_headers).json()["user"][
        "workshop_unit_id"
    ]
    prod_id = client.get("/api/products/workshop-active", headers=ht_headers).json()[0][
        "id"
    ]

    # Tạo 2 dòng SCRAP & 1 dòng REWORK và KCS xác nhận cả 3
    batch_resp = client.post(
        "/api/piecework/entries/batch",
        headers=ht_headers,
        json={
            "entries": [
                {
                    "workshop_unit_id": ht_ws_id,
                    "entry_date": "2026-12-10",
                    "item_type": "SCRAP",
                    "product_id": prod_id,
                    "cause_text": "Rỗ khí bề mặt",
                    "handover_destination": "Hồi liệu",
                    "piece_serial_code": "VF-RET-01",
                    "weight_kg": 200,
                    "stage_completion_pct": 80,
                    "unit_price_vnd": 2000,
                    "workshop_preparer_name": "Nguyễn Văn A",
                },
                {
                    "workshop_unit_id": ht_ws_id,
                    "entry_date": "2026-12-10",
                    "item_type": "SCRAP",
                    "product_id": prod_id,
                    "cause_text": "Lệch thao",
                    "handover_destination": "Hồi liệu",
                    "piece_serial_code": "VF-RET-02",
                    "weight_kg": 150,
                    "stage_completion_pct": 50,
                    "unit_price_vnd": 2000,
                    "workshop_preparer_name": "Nguyễn Văn A",
                },
                {
                    "workshop_unit_id": ht_ws_id,
                    "entry_date": "2026-12-10",
                    "item_type": "REWORK",
                    "product_id": prod_id,
                    "cause_text": "Mài ba via",
                    "handover_destination": "Kho Thành phẩm",
                    "quantity": 4,
                    "rework_hours": 2.0,
                    "workshop_preparer_name": "Nguyễn Văn A",
                },
            ]
        },
    )
    assert batch_resp.status_code == 201, batch_resp.text
    e_scrap1, e_scrap2, e_rework = batch_resp.json()

    v_resp = client.post(
        "/api/piecework/entries/kcs-verify",
        headers=kscl_headers,
        json={
            "entry_ids": [e_scrap1["id"], e_scrap2["id"], e_rework["id"]],
            "verified": True,
            "verifier_name": "KCS Kiểm tra",
        },
    )
    assert v_resp.status_code == 200

    # Gom phiếu với [VF-RET-01, REWORK] và gửi KSCL
    sh_resp = client.post(
        "/api/piecework/sheets",
        headers=ht_headers,
        json={
            "workshop_unit_id": ht_ws_id,
            "title": "Phiếu ban đầu",
            "period_start": "2026-12-01",
            "period_end": "2026-12-15",
            "prepared_by": "Nguyễn Văn A",
            "entry_ids": [e_scrap1["id"], e_rework["id"]],
        },
    )
    assert sh_resp.status_code == 201, sh_resp.text
    sheet_id = sh_resp.json()["id"]

    assert (
        client.post(
            f"/api/piecework/sheets/{sheet_id}/submit",
            headers=ht_headers,
            json={"actor_name": "Nguyễn Văn A"},
        ).status_code
        == 200
    )

    # Case A: KSCL trả lại
    kscl_ret = client.post(
        f"/api/piecework/sheets/{sheet_id}/kscl-review?decision=return",
        headers=kscl_headers,
        json={"actor_name": "Trưởng KSCL", "note": "Cân lại khối lượng phôi và thêm VF-RET-02"},
    )
    assert kscl_ret.status_code == 200
    assert kscl_ret.json()["status"] == "RETURNED"
    assert kscl_ret.json()["approval_note"].startswith("[KSCL trả lại]")

    # Phân xưởng sửa thông tin phiếu + bổ sung VF-RET-02
    patch_sheet = client.patch(
        f"/api/piecework/sheets/{sheet_id}",
        headers=ht_headers,
        json={
            "title": "Phiếu đã bổ sung lần 1",
            "period_start": "2026-12-01",
            "period_end": "2026-12-20",
            "prepared_by": "Trần Văn B",
            "notes": "Đã thêm VF-RET-02 theo yêu cầu KSCL",
            "entry_ids": [e_scrap1["id"], e_scrap2["id"], e_rework["id"]],
        },
    )
    assert patch_sheet.status_code == 200, patch_sheet.text
    ps_body = patch_sheet.json()
    assert ps_body["title"] == "Phiếu đã bổ sung lần 1"
    assert ps_body["prepared_by"] == "Trần Văn B"
    assert len(ps_body["entries"]) == 3

    # Sửa đơn giá riêng lẻ -> vẫn giữ kcs_verified=True
    p_price = client.patch(
        f"/api/piecework/entries/{e_scrap1['id']}",
        headers=ht_headers,
        json={"unit_price_vnd": 2500},
    )
    assert p_price.status_code == 200
    assert p_price.json()["kcs_verified"] is True

    # Sửa thông số kỹ thuật (weight_kg 200 -> 185) trên phiếu RETURNED -> được phép & tự đặt lại kcs_verified=False
    p_tech = client.patch(
        f"/api/piecework/entries/{e_scrap1['id']}",
        headers=ht_headers,
        json={"weight_kg": 185},
    )
    assert p_tech.status_code == 200, p_tech.text
    assert p_tech.json()["weight_kg"] == 185
    assert p_tech.json()["kcs_verified"] is False
    assert p_tech.json()["amount_vnd"] == 185 * 80 // 100 * 2500

    # Chưa KCS xác nhận lại -> submit phải bị chặn 400
    blocked_sub = client.post(
        f"/api/piecework/sheets/{sheet_id}/submit",
        headers=ht_headers,
        json={},
    )
    assert blocked_sub.status_code == 400

    # KCS xác nhận lại dòng đã sửa -> submit lại thành công
    assert (
        client.post(
            "/api/piecework/entries/kcs-verify",
            headers=kscl_headers,
            json={"entry_ids": [e_scrap1["id"]], "verified": True, "verifier_name": "KCS Kiểm tra"},
        ).status_code
        == 200
    )
    resub_a = client.post(
        f"/api/piecework/sheets/{sheet_id}/submit",
        headers=ht_headers,
        json={},
    )
    assert resub_a.status_code == 200
    assert resub_a.json()["status"] == "PENDING_KSCL"

    # Case B: KSCL duyệt -> GĐKT trả lại
    assert (
        client.post(
            f"/api/piecework/sheets/{sheet_id}/kscl-review?decision=approve",
            headers=kscl_headers,
            json={"actor_name": "Trưởng KSCL"},
        ).status_code
        == 200
    )
    gd_ret = client.post(
        f"/api/piecework/sheets/{sheet_id}/director-decision?decision=return",
        headers=gdkt_headers,
        json={"actor_name": "GĐKT VICO", "note": "Gỡ VF-RET-02 sang kỳ sau và sửa giờ XL"},
    )
    assert gd_ret.status_code == 200
    gd_ret_body = gd_ret.json()
    assert gd_ret_body["status"] == "RETURNED"
    assert gd_ret_body["approval_note"].startswith("[GĐKT trả lại]")
    assert gd_ret_body["kscl_verified_by"] is None
    assert gd_ret_body["kscl_verified_at"] is None

    # Phân xưởng sửa REWORK rework_hours -> tự reset KCS, sau đó gỡ VF-RET-02 bằng PATCH sheet
    p_rw = client.patch(
        f"/api/piecework/entries/{e_rework['id']}",
        headers=ht_headers,
        json={"rework_hours": 1.5},
    )
    assert p_rw.status_code == 200, p_rw.text
    assert p_rw.json()["rework_hours"] == 1.5
    assert p_rw.json()["kcs_verified"] is False

    patch_rm = client.patch(
        f"/api/piecework/sheets/{sheet_id}",
        headers=ht_headers,
        json={
            "notes": "Đã tách VF-RET-02 và giảm giờ XL xuống 1.5h",
            "entry_ids": [e_scrap1["id"], e_rework["id"]],
        },
    )
    assert patch_rm.status_code == 200, patch_rm.text
    assert len(patch_rm.json()["entries"]) == 2

    # KCS xác nhận lại REWORK -> Gửi trình -> KSCL duyệt -> GĐKT phê duyệt cuối
    assert (
        client.post(
            "/api/piecework/entries/kcs-verify",
            headers=kscl_headers,
            json={"entry_ids": [e_rework["id"]], "verified": True},
        ).status_code
        == 200
    )
    resub_b = client.post(
        f"/api/piecework/sheets/{sheet_id}/submit",
        headers=ht_headers,
        json={},
    )
    assert resub_b.status_code == 200
    assert resub_b.json()["status"] == "PENDING_KSCL"
    assert resub_b.json()["kscl_verified_by"] is None

    assert (
        client.post(
            f"/api/piecework/sheets/{sheet_id}/kscl-review?decision=approve",
            headers=kscl_headers,
            json={"actor_name": "Trưởng KSCL"},
        ).status_code
        == 200
    )
    gd_ok = client.post(
        f"/api/piecework/sheets/{sheet_id}/director-decision?decision=approve",
        headers=gdkt_headers,
        json={"actor_name": "GĐKT VICO", "note": "Đồng ý duyệt sau chỉnh sửa"},
    )
    assert gd_ok.status_code == 200
    assert gd_ok.json()["status"] == "APPROVED"

    # Kiểm tra lịch sử chỉnh sửa & phê duyệt của phiếu (bao gồm cô lập phân xưởng)
    gcck_headers = login_headers(client, "gcck@vico.vn")
    assert (
        client.get(
            f"/api/piecework/sheets/{sheet_id}/history",
            headers=gcck_headers,
        ).status_code
        == 403
    )

    hist_resp = client.get(
        f"/api/piecework/sheets/{sheet_id}/history",
        headers=kscl_headers,
    )
    assert hist_resp.status_code == 200, hist_resp.text
    hist = hist_resp.json()
    actions = {h["action"] for h in hist}
    for expected in (
        "CREATE",
        "SUBMIT_TO_KSCL",
        "KSCL_RETURN",
        "UPDATE",
        "UPDATE_SHEET_ENTRY",
        "KCS_VERIFY_ENTRIES",
        "TECH_DIRECTOR_RETURN",
        "TECH_DIRECTOR_APPROVE",
    ):
        assert expected in actions, f"Missing {expected} in {actions}"

    weight_edit_log = next(
        h
        for h in hist
        if h["action"] == "UPDATE_SHEET_ENTRY"
        and "weight_kg" in (h.get("after_json") or {}).get("changes", {})
    )
    assert weight_edit_log["after_json"]["changes"]["weight_kg"] == {
        "from": 200.0,
        "to": 185.0,
    }
    assert weight_edit_log["after_json"]["reset_kcs"] is True
