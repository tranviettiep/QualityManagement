import io
import openpyxl
from PIL import Image

from tests.conftest import login_headers


def _make_fake_jpeg_bytes(color=(40, 120, 210)) -> bytes:
    img = Image.new("RGB", (64, 64), color=color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


def _build_legacy_monthly_excel_with_unknown_alias() -> bytes:
    """
    Tạo file Excel '1 file/tháng nhiều sheet ngày' có:
    - Tên sản phẩm viết sai/lệch chưa có trong Alias ('ALKATOP 1130H-CU-2024')
    - Tên lỗi lịch sử chưa có trong legacy_names ('Rỗ mặt bích sau tiện')
    """
    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = "15-10-2026"
    headers = [
        "TT",
        "Tên Sản Phẩm",
        "Khách Hàng",
        "Mác Thép",
        "Số lượng Đánh giá",
        "SL Đạt",
        "SL Xử lý",
        "Tình trạng lỗi",
        "SL Hỏng",
        "Tình trạng hỏng",
        "Ghi chú",
    ]
    ws1.append(["CÔNG TY TNHH THẮNG LỢI - BM.KTCN.04.03"])
    ws1.append(headers)
    ws1.append(
        [
            1,
            "ALKATOP 1130H-CU-2024",
            "Win-Win",
            "SCW480",
            50,
            40,
            10,
            "Rỗ mặt bích sau tiện",
            0,
            "",
            "Đề nghị NCCN kiểm tra",
        ]
    )

    ws2 = wb.create_sheet("16-10-2026")
    ws2.append(["CÔNG TY TNHH THẮNG LỢI - BM.KTCN.04.03"])
    ws2.append(headers)
    ws2.append(
        [
            1,
            "ISHIZUE 457-1150",
            "Win-Win",
            "SCW480",
            30,
            30,
            0,
            "",
            0,
            "",
            "Đạt 100%",
        ]
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ==============================================================================
# SLICE 3: BM.KTCN.04.02 (PX Đúc 1) + Xuất ảnh 13 cột + Bộ nạp Excel lịch sử
# ==============================================================================
def test_slice3_bm0402_pour_group_cluster_math_vacuum_violation_and_png(
    client_and_sandbox,
):
    client, _ = client_and_sandbox
    duc_headers = login_headers(client, "duc1@vico.vn")
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")

    ws_list = client.get("/api/catalog/workshops", headers=duc_headers).json()
    duc_ws = next(w for w in ws_list if w["code"] == "PX_DUC_1")
    prods = {
        p["code"]: p["id"]
        for p in client.get("/api/products/workshop-active", headers=duc_headers).json()
    }

    # Lập báo cáo Ca đêm Đúc 1 ngày 25/10/2026:
    # - Nhóm rót chung THUNG-WW-99 (áp âm nhập -0.45 ÷ -0.60 -> lưu số dương 0.45..0.60, vi phạm <0.55 -> tô ĐỎ)
    # - Phép nhân chùm: 22x4 -> 88; 7x12 -> 84; 4hx1 -> 4; 1hx1 -> 1
    # - Vận tốc rót: 450 kg / 36 s = 12.5 kg/s
    payload = {
        "workshop_unit_id": duc_ws["id"],
        "report_date": "2026-10-25",
        "shift_code": "DUC1_CA_DEM",
        "shift_label": "Ca đêm Đúc 1 (25/10 → 26/10/2026)",
        "reporter_name": "Nguyễn Tổ Trưởng Đúc",
        "pour_groups": [
            {
                "group_code": "THUNG-WW-99",
                "vacuum_actual_min_kgcm2": -0.45,
                "vacuum_actual_max_kgcm2": -0.60,
                "pour_temp_c": 1585.0,
                "pour_weight_kg": 450.0,
                "pour_time_s": 36.0,
                "pour_start_at": "22:30",
            }
        ],
        "lines": [
            {
                "product_id": prods["AL.WW02"],
                "pour_group_code": "THUNG-WW-99",
                "heat_code": "ME-2510-01",
                "cast_qty_text": "22x4",
                "anomaly_note": "Tụt áp nhẹ đầu kỳ rót thùng chung WW-99",
            },
            {
                "product_id": prods["AL.WW01"],
                "pour_group_code": "THUNG-WW-99",
                "heat_code": "ME-2510-01",
                "cast_qty_text": "7x12",
            },
            {
                "product_id": prods["IS.WW01"],
                "heat_code": "ME-2510-02",
                "cast_qty_text": "4hx1",
                "vacuum_actual_min_kgcm2": 0.58,
                "vacuum_actual_max_kgcm2": 0.64,
                "pour_temp_actual_c": 1580.0,
                "pour_weight_kg": 272.0,
                "pour_time_s": 20.0,
            },
            {
                "product_id": prods["AL.WW04"],
                "heat_code": "ME-2510-03",
                "cast_qty_text": "1hx1",
                "vacuum_actual_min_kgcm2": 0.57,
                "vacuum_actual_max_kgcm2": 0.62,
                "pour_temp_actual_c": 1575.0,
                "pour_weight_kg": 130.0,
                "pour_time_s": 10.0,
            },
        ],
    }

    create_resp = client.post("/api/reports/bm0402", headers=duc_headers, json=payload)
    assert create_resp.status_code == 201, create_resp.text
    rep = create_resp.json()

    l1, l2, l3, l4 = rep["lines"]
    assert (
        l1["cast_total_pcs"],
        l2["cast_total_pcs"],
        l3["cast_total_pcs"],
        l4["cast_total_pcs"],
    ) == (88, 84, 4, 1)
    assert rep["summary_stats"]["total_cast_pcs"] == 88 + 84 + 4 + 1

    # Lưu độ lớn dương kg/cm2 & tự động phát hiện vượt ngưỡng chuẩn (0.45 < 0.55)
    assert l1["vacuum_actual_min_kgcm2"] == 0.45
    assert l1["vacuum_actual_max_kgcm2"] == 0.60
    assert l1["pour_speed_actual_kgs"] == 12.5
    assert l1["has_spec_violation"] is True
    assert l1["violation_flags_json"]["vacuum"] is True
    assert l2["pour_group_id"] == l1["pour_group_id"]
    assert l3["has_spec_violation"] is False
    assert l3["pour_speed_actual_kgs"] == 13.6

    # Gắn ảnh hiện tượng bất thường + Xuất ảnh PNG 13 cột gửi Zalo
    up_resp = client.post(
        f"/api/reports/bm0402/lines/{l1['id']}/photos",
        headers=duc_headers,
        files=[("files", ("anomaly_duc1.jpg", _make_fake_jpeg_bytes(), "image/jpeg"))],
    )
    assert up_resp.status_code == 201

    png_resp = client.get(
        f"/api/reports/bm0402/{rep['id']}/export-image.png",
        headers=duc_headers,
    )
    assert png_resp.status_code == 200
    assert png_resp.content[:8] == b"\x89PNG\r\n\x1a\n"
    img = Image.open(io.BytesIO(png_resp.content))
    assert img.width > 1400

    # Kiểm tra khóa tự động sau 24h đối với báo cáo Đúc 1 ngày 18/10/2026 & mở khóa bởi NCCN
    old_duc_reps = client.get(
        "/api/reports/bm0402",
        params={"report_date": "2026-10-18"},
        headers=duc_headers,
    ).json()
    assert len(old_duc_reps) == 1
    old_id = old_duc_reps[0]["id"]
    assert old_duc_reps[0]["is_editable_now"] is False

    upd_attempt = {
        "reporter_name": "Sửa sau 24h",
        "pour_groups": [],
        "lines": [
            {
                "product_id": prods["IS.WW01"],
                "cast_qty_text": "2x1",
                "vacuum_actual_min_kgcm2": 0.58,
                "vacuum_actual_max_kgcm2": 0.62,
                "pour_temp_actual_c": 1580.0,
            }
        ],
    }
    assert (
        client.put(
            f"/api/reports/bm0402/{old_id}", headers=duc_headers, json=upd_attempt
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/reports/bm0402/{old_id}/unlock",
            headers=nccn_headers,
            json={"hours": 12, "reason": "Bổ sung số liệu ca trước"},
        ).status_code
        == 200
    )


def test_slice3_excel_monthly_multi_sheet_import_alias_binding_and_vector_summary(
    client_and_sandbox,
):
    client, _ = client_and_sandbox
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")

    # Tải file Excel mẫu nhiều sheet ngày
    sample_resp = client.get(
        "/api/reports/excel-import/sample.xlsx",
        params={"form_code": "BM.KTCN.04.02"},
        headers=nccn_headers,
    )
    assert sample_resp.status_code == 200
    assert len(sample_resp.content) > 1000

    ws_list = client.get("/api/catalog/workshops", headers=nccn_headers).json()
    ht_ws = next(w for w in ws_list if w["code"] == "PX_HOAN_THIEN")
    prods = {
        p["code"]: p["id"]
        for p in client.get("/api/products", headers=nccn_headers).json()
    }
    defs = {
        d["code"]: d["id"]
        for d in client.get("/api/catalog/defect-types", headers=nccn_headers).json()
    }

    xlsx_bytes = _build_legacy_monthly_excel_with_unknown_alias()
    prev_resp = client.post(
        "/api/reports/excel-import/preview",
        headers=nccn_headers,
        data={"workshop_unit_id": str(ht_ws["id"])},
        files={
            "file": (
                "BC_Thang_10_HoanThien.xlsx",
                xlsx_bytes,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert prev_resp.status_code == 200, prev_resp.text
    preview = prev_resp.json()
    assert preview["total_rows"] == 2
    assert "ALKATOP 1130H-CU-2024" in preview["unmatched_product_names"]
    assert "Rỗ mặt bích sau tiện" in preview["unmatched_defect_names"]

    # Ghép Alias một lần duy nhất & Commit nạp CSDL + tạo vector HISTORICAL_SUMMARY
    commit_resp = client.post(
        "/api/reports/excel-import/commit",
        headers=nccn_headers,
        json={
            "workshop_unit_id": ht_ws["id"],
            "preview_rows": preview["preview_rows"],
            "alias_bindings": [
                {
                    "legacy_product_name": "ALKATOP 1130H-CU-2024",
                    "product_id": prods["AL.WW02"],
                }
            ],
            "defect_bindings": [
                {
                    "legacy_defect_name": "Rỗ mặt bích sau tiện",
                    "defect_type_id": defs["RO_MIENG_GC"],
                }
            ],
        },
    )
    assert commit_resp.status_code == 200, commit_resp.text
    res = commit_resp.json()
    assert res["imported_reports"] == 2
    assert res["imported_lines"] == 2
    assert res["knowledge_summaries_created"] >= 1

    # Xác nhận tháng sau upload lại file đó thì tự khớp 100%, không còn unmatched!
    prev_again = client.post(
        "/api/reports/excel-import/preview",
        headers=nccn_headers,
        data={"workshop_unit_id": str(ht_ws["id"])},
        files={
            "file": (
                "BC_Thang_11_HoanThien.xlsx",
                xlsx_bytes,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    ).json()
    assert prev_again["unmatched_product_names"] == []
    assert prev_again["unmatched_defect_names"] == []


# ==============================================================================
# SLICE 4: Tổng hợp lỗi, Họp Công nghệ 15h–17h, Phiên bản v1/v2 & Dashboard Chủ tịch
# ==============================================================================
def test_slice4_aggregation_afternoon_meeting_immutable_versions_and_chairman_dashboard(
    client_and_sandbox,
):
    client, _ = client_and_sandbox
    kysu_headers = login_headers(client, "kysu.nccn@vico.vn")
    chutich_headers = login_headers(client, "chutich@vico.vn")
    ht_headers = login_headers(client, "hoanthien@vico.vn")

    # 1. Bảng Tổng Hợp Lỗi gom theo (Sản phẩm + Loại lỗi) kèm cờ cảnh báo & bộ lọc
    agg = client.get("/api/tech-meeting/aggregation", headers=kysu_headers).json()
    assert len(agg) >= 3
    agg_dates = [x["latest_date"] or "" for x in agg]
    assert agg_dates == sorted(agg_dates, reverse=True)
    al1130h_ro = next(
        x
        for x in agg
        if x["product_code"] == "AL.WW02" and x["defect_code"] == "RO_MIENG_GC"
    )
    assert al1130h_ro["alerts"]["requested_nccn"] is True
    assert al1130h_ro["ticket_code"] == "KPH-2026-001"
    assert al1130h_ro["needs_hdcn_reissue"] is True

    # Kiểm chứng các bộ lọc Thời gian, Sản phẩm, Loại lỗi, Phân xưởng trên Bảng tổng hợp lỗi
    agg_filtered_prod = client.get(
        "/api/tech-meeting/aggregation",
        params={
            "all_time": "true",
            "product_id": al1130h_ro["product_id"],
            "defect_type_id": al1130h_ro["defect_type_id"],
        },
        headers=kysu_headers,
    ).json()
    assert len(agg_filtered_prod) == 1
    assert agg_filtered_prod[0]["product_code"] == "AL.WW02"
    assert agg_filtered_prod[0]["defect_code"] == "RO_MIENG_GC"

    agg_out_of_range = client.get(
        "/api/tech-meeting/aggregation",
        params={"date_from": "2020-01-01", "date_to": "2020-01-31"},
        headers=kysu_headers,
    ).json()
    assert agg_out_of_range == []

    # Kiểm chứng mở Hồ sơ KPH mới sinh tiền tố KPH-YYYY-NNN
    other_bucket = next(x for x in agg if x["ticket_id"] is None)
    new_tk_resp = client.post(
        "/api/tech-meeting/tickets",
        headers=kysu_headers,
        json={
            "product_id": other_bucket["product_id"],
            "symptom_defect_type_id": other_bucket["defect_type_id"],
        },
    )
    assert new_tk_resp.status_code == 201, new_tk_resp.text
    assert new_tk_resp.json()["code"].startswith("KPH-")

    # 2. Chương trình Họp Công nghệ 15h–17h ngày 25/10/2026:
    #    Gom lỗi chiều hôm qua (24/10) + bất thường Ca đêm Đúc 1 nộp sáng nay (24->25/10)
    agenda = client.get(
        "/api/tech-meeting/agenda",
        params={"meeting_date": "2026-10-25"},
        headers=kysu_headers,
    ).json()
    assert len(agenda["yesterday_eval_defects"]) >= 2
    assert len(agenda["morning_duc1_anomalies"]) >= 1
    assert len(agenda["pending_hdcn_reissues"]) >= 1

    # 3. Đánh giá v1 KHÔNG HIỆU QUẢ -> tự quay lại IN_MEETING -> phê duyệt tiếp v2 (không ghi đè v1!)
    ticket_id = al1130h_ro["ticket_id"]
    ticket_v1 = client.get(
        f"/api/tech-meeting/tickets/{ticket_id}", headers=kysu_headers
    ).json()
    assert len(ticket_v1["recommendations"]) == 1
    rec_v1_id = ticket_v1["recommendations"][0]["id"]

    res_upd = client.put(
        f"/api/tech-meeting/recommendations/{rec_v1_id}/result",
        headers=kysu_headers,
        json={
            "effectiveness_status": "NOT_EFFECTIVE",
            "mark_hdcn_reissued": True,
            "notes": "Lô sau 5 ngày vẫn còn 18% rỗ nhẹ ở mép bích",
        },
    )
    assert res_upd.status_code == 200

    v2_resp = client.post(
        f"/api/tech-meeting/tickets/{ticket_id}/recommendations",
        headers=kysu_headers,
        json={
            "meeting_date": "2026-10-25",
            "approved_by": "Chủ tịch VICO",
            "current_goods_action": "Phân loại riêng lô ME-1024-A, hàn đắp que chịu lực & kiểm tra PT 100%",
            "process_change_summary": "Đổi hướng đặt mẫu mặt gia công quay xuống dưới + nâng sơn Baume 44",
            "needs_hdcn_reissue": True,
        },
    )
    assert v2_resp.status_code == 200, v2_resp.text
    v2_data = v2_resp.json()
    assert v2_data["recommendation"]["version_no"] == 2
    assert "Phương án v2" in v2_data["zalo_directive_text"]

    ticket_after = client.get(
        f"/api/tech-meeting/tickets/{ticket_id}", headers=kysu_headers
    ).json()
    assert [r["version_no"] for r in ticket_after["recommendations"]] == [1, 2]

    # 4. Dashboard Chủ tịch: Tách riêng từng Phân xưởng, hiển thị độc lập % Hỏng & % Xử lý
    dash_all = client.get(
        "/api/tech-meeting/chairman-dashboard", headers=chutich_headers
    ).json()
    assert dash_all["scope"] == "ALL_WORKSHOPS"
    ws_codes = [w["workshop_code"] for w in dash_all["evaluation_workshops"]]
    assert ws_codes == ["PX_NHIET_LUYEN_1", "PX_GCCK", "PX_HOAN_THIEN"]
    assert dash_all["casting_duc1_summary"]["workshop_code"] == "PX_DUC_1"
    for w_card in dash_all["evaluation_workshops"]:
        assert "scrap_rate_pct" in w_card
        assert "rework_rate_pct" in w_card

    # Tài khoản Phân xưởng chỉ thấy đúng phân xưởng của chính mình trên Dashboard
    dash_own = client.get(
        "/api/tech-meeting/chairman-dashboard", headers=ht_headers
    ).json()
    assert dash_own["scope"] == "OWN_WORKSHOP_ONLY"
    assert [w["workshop_code"] for w in dash_own["evaluation_workshops"]] == [
        "PX_HOAN_THIEN"
    ]


# ==============================================================================
# SLICE 5: Kho Tri Thức pgvector (Chặn Hợp đồng, Sửa OCR 5s, OBSOLETE) & Kaizen Ishizue
# ==============================================================================
def test_slice5_pgvector_kb_hop_dong_exclusion_ocr_review_obsolete_and_ishizue_kaizen(
    client_and_sandbox,
):
    client, _ = client_and_sandbox
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")
    kysu_headers = login_headers(client, "kysu.nccn@vico.vn")

    # 1. Đồng bộ HDCN từ Drive: Tuyệt đối KHÔNG đọc thư mục 'Hợp đồng'
    sync_resp = client.post("/api/kb/sync-drive", headers=nccn_headers)
    assert sync_resp.status_code == 200

    all_kb = client.get("/api/kb/entries", headers=kysu_headers).json()
    assert len(all_kb) >= 2
    for entry in all_kb:
        assert "HỢP ĐỒNG THƯƠNG MẠI MẬT" not in entry["raw_text"]
        assert "Bao_gia_WW_1130H_MAT" not in entry["title"]

    # 2. Màn hình sửa tay chữ OCR 5 giây & đánh dấu OBSOLETE ẩn khỏi kết quả tìm kiếm pgvector
    created_kb = client.post(
        "/api/kb/entries",
        headers=nccn_headers,
        json={
            "source_type": "HDCN_DOC",
            "title": "HDCN bản scan thử nghiệm",
            "doc_code": "HDCN-TEST-OCR",
            "raw_text": "Nhiệt độ rót OCR nhầm 15B0 độ C, chân không đặc biệt TỪ_KHÓA_CŨ_OBSOLETE",
        },
    ).json()

    # Sửa chữ OCR
    edited_kb = client.put(
        f"/api/kb/entries/{created_kb['id']}",
        headers=nccn_headers,
        json={"raw_text": "Nhiệt độ rót chuẩn 1580 độ C, chân không TỪ_KHÓA_CŨ_OBSOLETE"},
    ).json()
    assert "1580 độ C" in edited_kb["raw_text"]

    # Trước khi OBSOLETE -> tìm thấy
    hits_before = client.get(
        "/api/kb/search", params={"q": "TỪ_KHÓA_CŨ_OBSOLETE"}, headers=kysu_headers
    ).json()
    assert any(h["id"] == created_kb["id"] for h in hits_before)

    # Đánh dấu OBSOLETE -> tự động loại khỏi kết quả tìm kiếm AI RAG
    client.put(
        f"/api/kb/entries/{created_kb['id']}",
        headers=nccn_headers,
        json={"sync_status": "OBSOLETE"},
    )
    hits_after = client.get(
        "/api/kb/search", params={"q": "TỪ_KHÓA_CŨ_OBSOLETE"}, headers=kysu_headers
    ).json()
    assert all(h["id"] != created_kb["id"] for h in hits_after)

    # 3. Dự án Cải tiến mẫu chuẩn VICO: Ishizue 457-1150 (3 mẫu 11S, 22S tối ưu, Sập @35s)
    projects = client.get("/api/kaizen/projects", headers=kysu_headers).json()
    assert len(projects) >= 1
    ishizue_proj = next(p for p in projects if p["code"] == "DA-2026-001")
    sample_codes = [s["sample_code"] for s in ishizue_proj["samples"]]
    assert sample_codes == ["11S", "22S", "Sập"]

    s_best = next(s for s in ishizue_proj["samples"] if s["sample_code"] == "22S")
    s_sap = next(s for s in ishizue_proj["samples"] if s["sample_code"] == "Sập")
    assert s_best["is_best_sample"] is True
    assert s_best["pour_speed_kgs"] == 13.6
    assert any(
        pt["event_label"] and "giây 42" in pt["event_label"]
        for pt in s_best["pressure_points"]
    )
    assert s_sap["is_collapsed"] is True
    assert s_sap["collapse_second"] == 35


# ==============================================================================
# SLICE 6: Khóa 403 Hồ sơ Kỹ thuật SP với Phân xưởng & Quy trình 4 Bước Hồ sơ KPH
# ==============================================================================
def test_slice6_workshop_403_and_close_ticket_pdf(
    client_and_sandbox,
):
    client, sandbox_root = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")
    duc_headers = login_headers(client, "duc1@vico.vn")
    kysu_headers = login_headers(client, "kysu.nccn@vico.vn")
    chutich_headers = login_headers(client, "chutich@vico.vn")

    tickets = client.get("/api/tech-meeting/tickets", headers=kysu_headers).json()
    kph001 = next(t for t in tickets if t["code"] == "KPH-2026-001")
    ticket_id = kph001["id"]

    # 1. Tuyệt đối khóa 403 đối với mọi tài khoản Phân xưởng ở Phòng Chat AI
    for ws_hdr in (ht_headers, duc_headers):
        assert client.get("/api/ai-chat/status", headers=ws_hdr).status_code == 403
        assert client.get("/api/ai-chat/products", headers=ws_hdr).status_code == 403

    # 2. Bước 1: Mở Hồ sơ KPH mới độc lập (Khiếu nại KH / Lỗi lớn) -> Trạng thái OPEN
    complaint_resp = client.post(
        "/api/tech-meeting/tickets",
        headers=kysu_headers,
        json={
            "product_id": kph001["product_id"],
            "symptom_defect_type_id": kph001["symptom_defect_type_id"],
            "source_type": "CUSTOMER_COMPLAINT",
            "batch_or_po_ref": "PO-WW-2026-11",
            "affected_qty": 4,
            "source_note": "Khách hàng Win-Win phản hồi rỗ bề mặt gia công mặt bích",
            "force_new": True,
        },
    )
    assert complaint_resp.status_code == 201, complaint_resp.text
    complaint_tk = complaint_resp.json()
    assert complaint_tk["code"].startswith("KPH-")
    assert complaint_tk["source_type"] == "CUSTOMER_COMPLAINT"
    assert complaint_tk["status"] == "OPEN"

    # 3. Bước 3 -> Quay lại Bước 2 khi v1 chưa hiệu quả + Bước 2a xuất Hồ sơ Tham vấn AI Local
    v1_id = kph001["recommendations"][0]["id"]
    mark_v1 = client.put(
        f"/api/tech-meeting/recommendations/{v1_id}/result",
        headers=kysu_headers,
        json={
            "effectiveness_status": "NOT_EFFECTIVE",
            "notes": "Đúc thử 10 SP vẫn còn 2 SP bị rỗ mép bích do keo dày",
        },
    )
    assert mark_v1.status_code == 200

    brief_resp = client.get(
        f"/api/tech-meeting/tickets/{ticket_id}/ai-brief",
        headers=kysu_headers,
    )
    assert brief_resp.status_code == 200, brief_resp.text
    brief_data = brief_resp.json()
    assert brief_data["ticket_code"] == "KPH-2026-001"
    assert "AL.WW02" in brief_data["brief_markdown"]
    assert brief_data["drive_folder_path"] in brief_data["brief_markdown"]
    assert "NOT_EFFECTIVE" in brief_data["brief_markdown"]

    # 4. Bước 2b: Nhân viên NCCN lưu Bản Dự thảo sau khi tham vấn AI Local -> DRAFT_READY
    draft_resp = client.put(
        f"/api/tech-meeting/tickets/{ticket_id}/draft",
        headers=kysu_headers,
        json={
            "draft_defect_class": "Rỗ khí chân không cục bộ do khí phân hủy keo dán",
            "draft_root_cause": "Keo dán mối ghép mặt bích dày + suy giảm áp chân không đáy thùng dưới 0,48 kg/cm²",
            "draft_ai_consult_note": "Tham vấn Antigravity trên thư mục Drive AL.WW02 đối chiếu HDCN v1",
            "draft_goods_action": "Khoanh vùng mài mở rỗ, hàn đắp theo quy trình & kiểm tra PT 100%",
            "draft_process_change": "Giảm keo dán mép bích 50%, bổ sung ống hút đáy thùng giữ áp >= 0,58 kg/cm²",
        },
    )
    assert draft_resp.status_code == 200, draft_resp.text
    draft_tk = draft_resp.json()
    assert draft_tk["status"] == "DRAFT_READY"
    assert draft_tk["draft_updated_by"] is not None

    # 5. Bước 2c -> Bước 3: Chốt kết luận sau cuộc họp tạo Phương án v2 -> MONITORING -> Đánh giá EFFECTIVE
    v2_resp = client.post(
        f"/api/tech-meeting/tickets/{ticket_id}/recommendations",
        headers=kysu_headers,
        json={
            "meeting_date": "2026-10-28",
            "approved_by": "Chủ tịch & Hội đồng Công nghệ",
            "action_owner": "Phòng NCCN + PX Đúc 1",
            "due_date": "2026-11-02",
            "current_goods_action": draft_tk["draft_goods_action"],
            "process_change_summary": draft_tk["draft_process_change"],
            "needs_hdcn_reissue": True,
        },
    )
    assert v2_resp.status_code == 200, v2_resp.text
    v2_payload = v2_resp.json()
    assert v2_payload["recommendation"]["version_no"] == 2
    assert v2_payload["ticket"]["status"] == "MONITORING"
    assert "Keo dán mối ghép mặt bích dày" in (v2_payload["ticket"]["verified_root_cause"] or "")

    v2_id = v2_payload["recommendation"]["id"]
    eff_resp = client.put(
        f"/api/tech-meeting/recommendations/{v2_id}/result",
        headers=kysu_headers,
        json={
            "effectiveness_status": "EFFECTIVE",
            "mark_hdcn_reissued": True,
            "notes": "3 mẻ đúc liên tiếp đạt 98,5%, không tái diễn rỗ mép bích",
        },
    )
    assert eff_resp.status_code == 200

    # 6. Bước 4a: NCCN lập Báo cáo tổng kết PDF & Trình duyệt Bài học -> PENDING_LESSON_APPROVAL (NEEDS_REVIEW)
    close_resp = client.post(
        f"/api/tech-meeting/tickets/{ticket_id}/close",
        headers=kysu_headers,
        json={
            "verified_root_cause": "Keo dán mối ghép mặt bích dày + suy giảm áp chân không đáy thùng dưới 0,48 kg/cm² khi rót thùng chung",
            "successful_fix_summary": "Giảm định lượng keo dán mép bích 50%, bổ sung ống hút đáy thùng giữ áp >= 0,58 kg/cm², tỷ lệ rỗ miệng giảm từ 35% về 1,5%.",
            "effectiveness_evidence": "3 lô đúc liên tiếp ME-1029-A, ME-1030-B, ME-1031-A (120 SP) đạt 98,5%",
            "horizontal_check_note": "Đã rà soát mã tương tự AL.WW01 (1130M), áp chân không ổn định.",
            "rate_before_pct": 35.0,
            "rate_after_pct": 1.5,
        },
    )
    assert close_resp.status_code == 200, close_resp.text
    close_data = close_resp.json()
    assert close_data["ticket"]["status"] == "PENDING_LESSON_APPROVAL"
    assert close_data["lesson_sync_status"] == "NEEDS_REVIEW"
    assert close_data["ticket"]["rate_before_pct"] == 35.0
    assert close_data["ticket"]["rate_after_pct"] == 1.5
    assert close_data["pdf_size_bytes"] > 500

    pdf_path = sandbox_root / close_data["pdf_drive_ref"]
    assert pdf_path.is_file()
    assert "Báo cáo chất lượng" in str(pdf_path)
    assert pdf_path.read_bytes()[:5] == b"%PDF-"

    dl_pdf = client.get(
        f"/api/tech-meeting/tickets/{ticket_id}/pdf", headers=kysu_headers
    )
    assert dl_pdf.status_code == 200
    assert dl_pdf.headers["content-type"].startswith("application/pdf")
    assert dl_pdf.content[:5] == b"%PDF-"

    # Khi chưa được phê duyệt (NEEDS_REVIEW), Thẻ bài học CHƯA xuất hiện trong tìm kiếm Kho Tri Thức
    unapproved_hits = client.get(
        "/api/kb/search",
        params={"q": "ống hút đáy thùng giảm định lượng keo dán mép bích"},
        headers=kysu_headers,
    ).json()
    assert not any(h["id"] == close_data["lesson_card_id"] for h in unapproved_hits)

    # 7. Bước 4b: Kỹ sư NCCN bị chặn 403 khi tự duyệt bài học; Chủ tịch / GĐKT phê duyệt 200 -> READY & CLOSED_EFFECTIVE
    kysu_approve = client.post(
        f"/api/tech-meeting/tickets/{ticket_id}/approve-lesson",
        headers=kysu_headers,
        json={},
    )
    assert kysu_approve.status_code == 403

    leader_approve = client.post(
        f"/api/tech-meeting/tickets/{ticket_id}/approve-lesson",
        headers=chutich_headers,
        json={
            "title": "Bài học KPH-2026-001 — Chống rỗ khí mép bích AL.WW02 bằng ống hút đáy thùng"
        },
    )
    assert leader_approve.status_code == 200, leader_approve.text
    approved_data = leader_approve.json()
    assert approved_data["lesson_sync_status"] == "READY"
    assert approved_data["ticket"]["status"] == "CLOSED_EFFECTIVE"
    assert approved_data["ticket"]["lesson_approved_by"] is not None

    # Sau khi phê duyệt, Thẻ bài học lập tức tra cứu được trong Kho Tri Thức!
    learned_hits = client.get(
        "/api/kb/search",
        params={"q": "ống hút đáy thùng giảm định lượng keo dán mép bích"},
        headers=kysu_headers,
    ).json()
    assert any(h["id"] == close_data["lesson_card_id"] for h in learned_hits)


def test_slice7_customer_complaints_inheritance_and_ticket_delete(client_and_sandbox):
    client, _ = client_and_sandbox
    kysu_headers = login_headers(client, "kysu.nccn@vico.vn")

    agg = client.get("/api/tech-meeting/aggregation", headers=kysu_headers).json()
    unopened = next(x for x in agg if x["ticket_id"] is None)

    # 1. Mở từ Bảng tổng hợp lỗi -> Tự động kế thừa Phân xưởng, SL ảnh hưởng & Mô tả bối cảnh
    internal_tk = client.post(
        "/api/tech-meeting/tickets",
        headers=kysu_headers,
        json={
            "product_id": unopened["product_id"],
            "symptom_defect_type_id": unopened["defect_type_id"],
        },
    ).json()
    assert internal_tk["source_type"] == "INTERNAL"
    assert internal_tk["affected_qty"] == unopened["total_affected_qty"]
    assert internal_tk["workshop_unit_id"] is not None
    assert "Kế thừa từ Bảng tổng hợp lỗi" in (internal_tk["source_note"] or "")

    # 2. Tạo Khiếu nại khách hàng -> Cập nhật -> Kế thừa sang Bước 1 Hồ sơ KPH
    comp_resp = client.post(
        "/api/tech-meeting/complaints",
        headers=kysu_headers,
        json={
            "received_date": "2026-11-05",
            "product_id": unopened["product_id"],
            "defect_type_id": unopened["defect_type_id"],
            "complaint_qty": 12,
            "feedback_content": "Khách hàng phản ánh rỗ khí bề mặt sau gia công tinh 12 chi tiết.",
        },
    )
    assert comp_resp.status_code == 201, comp_resp.text
    comp = comp_resp.json()
    assert comp["code"].startswith("KN-2026-")
    assert comp["ticket_id"] is None

    upd_comp = client.put(
        f"/api/tech-meeting/complaints/{comp['id']}",
        headers=kysu_headers,
        json={"complaint_qty": 15},
    )
    assert upd_comp.status_code == 200
    assert upd_comp.json()["complaint_qty"] == 15

    open_from_comp = client.post(
        f"/api/tech-meeting/complaints/{comp['id']}/open-ticket",
        headers=kysu_headers,
    )
    assert open_from_comp.status_code == 200, open_from_comp.text
    comp_tk = open_from_comp.json()
    assert comp_tk["source_type"] == "CUSTOMER_COMPLAINT"
    assert comp_tk["affected_qty"] == 15
    assert comp["code"] in (comp_tk["batch_or_po_ref"] or "")
    assert "Khách hàng phản ánh rỗ khí" in (comp_tk["source_note"] or "")

    comp_list = client.get("/api/tech-meeting/complaints", headers=kysu_headers).json()
    linked_comp = next(c for c in comp_list if c["id"] == comp["id"])
    assert linked_comp["ticket_id"] == comp_tk["id"]
    assert linked_comp["ticket_code"] == comp_tk["code"]

    # 3. Xóa Hồ sơ KPH -> Phiếu khiếu nại tự động gỡ liên kết ticket_id về None
    del_tk = client.delete(
        f"/api/tech-meeting/tickets/{comp_tk['id']}", headers=kysu_headers
    )
    assert del_tk.status_code == 200
    comp_after_del = next(
        c
        for c in client.get("/api/tech-meeting/complaints", headers=kysu_headers).json()
        if c["id"] == comp["id"]
    )
    assert comp_after_del["ticket_id"] is None

    del_comp = client.delete(
        f"/api/tech-meeting/complaints/{comp['id']}", headers=kysu_headers
    )
    assert del_comp.status_code == 200
