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
    assert final_sheet["approved_by"] == "GĐKT VICO"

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
