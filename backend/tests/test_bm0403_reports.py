import io
from PIL import Image

from app.services.drive_adapter import LocalSandboxDriveAdapter
from tests.conftest import login_headers


def _make_fake_jpeg_bytes(color=(220, 50, 50)) -> bytes:
    img = Image.new("RGB", (64, 64), color=color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


def test_bm0403_100_pass_and_multi_row_auto_subtract_scrap_and_previous_trend(
    client_and_sandbox,
):
    client, _ = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")

    ws_list = client.get("/api/catalog/workshops", headers=ht_headers).json()
    ht_ws = next(w for w in ws_list if w["code"] == "PX_HOAN_THIEN")

    prods = {
        p["code"]: p["id"]
        for p in client.get("/api/products/workshop-active", headers=ht_headers).json()
    }
    defs = {
        d["code"]: d["id"]
        for d in client.get("/api/catalog/defect-types", headers=ht_headers).json()
    }

    # Tạo báo cáo ngày 25/10/2026 tại PX Hoàn thiện
    payload = {
        "workshop_unit_id": ht_ws["id"],
        "report_date": "2026-10-25",
        "shift_code": "CA_NGAY_CHUNG",
        "shift_label": "Ca ngày (25/10/2026)",
        "reporter_name": "Lê Quản Đốc",
        "lines": [
            {
                # Câu 53: Lô Đạt 100% (25 cái, 0 Xử lý, 0 Hỏng)
                "product_id": prods["IS.WW01"],
                "evaluated_qty": 25,
                "is_100_pass": True,
                "defect_rows": [],
            },
            {
                # Câu 50: Đa dòng lỗi tự trừ tổng SL Hỏng (15 cái, 1 Hỏng xuyên suốt)
                "product_id": prods["AL.WW03"],
                "evaluated_qty": 15,
                "is_100_pass": False,
                "defect_rows": [
                    {
                        "rework_defect_type_id": defs["RO_MIENG_GC"],
                        "scrap_defect_type_id": defs["RO_XUYEN_CANH"],
                        "rework_qty": 3,
                        "scrap_qty": 1,
                        "handling_mode": "REQUEST_NCCN",
                    },
                    {
                        "rework_defect_type_id": defs["BE_MAT_RO_TAP_CHAT"],
                        "rework_qty": 6,
                        "scrap_qty": 0,
                        "handling_mode": "SELF",
                    },
                    {
                        "rework_defect_type_id": defs["DUN_THEP"],
                        "rework_qty": 9,
                        "scrap_qty": 0,
                        "is_pass_manual_override": True,
                        "pass_qty": 4,
                        "handling_mode": "SELF",
                    },
                ],
            },
        ],
    }

    resp = client.post("/api/reports/bm0403", headers=ht_headers, json=payload)
    assert resp.status_code == 201, resp.text
    rep = resp.json()

    # Dòng 1: Đạt 100% -> pass_qty = 25
    l1 = rep["lines"][0]
    assert l1["is_100_pass"] is True
    assert len(l1["defect_rows"]) == 1
    assert l1["defect_rows"][0]["pass_qty"] == 25
    assert l1["defect_rows"][0]["rework_qty"] == 0
    assert l1["defect_rows"][0]["scrap_qty"] == 0

    # Dòng 2: Tổng Hỏng = 1 -> Dòng 2.1: 15-1-3 = 11; Dòng 2.2: 15-1-6 = 8; Dòng 2.3: giữ sửa tay = 4
    l2 = rep["lines"][1]
    r2_1, r2_2, r2_3 = l2["defect_rows"]
    assert r2_1["pass_qty"] == 11
    assert r2_2["pass_qty"] == 8
    assert r2_3["pass_qty"] == 4
    assert r2_3["is_pass_manual_override"] is True

    # So với lần trước (ngày 23/10/2026 RO_MIENG_GC là 8/15 = 53.3%, nay còn 3/15 = 20% -> IMPROVED)
    assert r2_1["previous_rate_pct"] == 53.3
    assert r2_1["trend_vs_previous"] == "IMPROVED"
    assert r2_2["trend_vs_previous"] == "NO_CHANGE"

    # Thống kê không cộng trùng % Xử lý giữa các dòng lỗi con của cùng 1 SP:
    # Tổng Đánh giá = 25 + 15 = 40; Tổng Hỏng = 1; Tổng Xử lý không trùng = max(3, 6, 9) = 9
    stats = rep["summary_stats"]
    assert stats["total_evaluated_qty"] == 40
    assert stats["total_scrap_qty"] == 1
    assert stats["total_rework_qty"] == 9

    # Kiểm tra chặn nhập số lượng vượt SL Đánh giá
    bad_payload = {
        "workshop_unit_id": ht_ws["id"],
        "report_date": "2026-10-26",
        "shift_code": "CA_NGAY_CHUNG",
        "shift_label": "Ca ngày",
        "reporter_name": "Test",
        "lines": [
            {
                "product_id": prods["AL.WW03"],
                "evaluated_qty": 10,
                "defect_rows": [
                    {
                        "rework_defect_type_id": defs["RO_MIENG_GC"],
                        "scrap_defect_type_id": defs["RO_KHI"],
                        "rework_qty": 8,
                        "scrap_qty": 3,
                    }
                ],
            }
        ],
    }
    assert client.post("/api/reports/bm0403", headers=ht_headers, json=bad_payload).status_code == 400
    _ = nccn_headers


def test_photo_tray_batch_upload_preservation_on_edit_album_and_png_export(
    client_and_sandbox,
):
    client, sandbox_root = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")

    ws_list = client.get("/api/catalog/workshops", headers=ht_headers).json()
    ht_ws = next(w for w in ws_list if w["code"] == "PX_HOAN_THIEN")
    prods = {
        p["code"]: p["id"]
        for p in client.get("/api/products/workshop-active", headers=ht_headers).json()
    }
    defs = {
        d["code"]: d["id"]
        for d in client.get("/api/catalog/defect-types", headers=ht_headers).json()
    }

    create_resp = client.post(
        "/api/reports/bm0403",
        headers=ht_headers,
        json={
            "workshop_unit_id": ht_ws["id"],
            "report_date": "2026-10-25",
            "shift_code": "CA_NGAY_CHUNG",
            "shift_label": "Ca ngày (25/10/2026)",
            "reporter_name": "Trần Thống Kê",
            "lines": [
                {
                    "product_id": prods["AL.WW03"],
                    "evaluated_qty": 15,
                    "defect_rows": [
                        {
                            "rework_defect_type_id": defs["RO_MIENG_GC"],
                            "rework_qty": 5,
                            "scrap_qty": 0,
                        }
                    ],
                }
            ],
        },
    )
    assert create_resp.status_code == 201
    report = create_resp.json()
    row_id = report["lines"][0]["defect_rows"][0]["id"]

    # Gắn chùm 5 ảnh Zalo vào đúng dòng lỗi con
    jpeg_bytes = _make_fake_jpeg_bytes()
    files_payload = [
        ("files", (f"zalo_batch_{i}.jpg", jpeg_bytes, "image/jpeg"))
        for i in range(1, 6)
    ]
    up_resp = client.post(
        f"/api/reports/bm0403/defect-rows/{row_id}/photos",
        headers=ht_headers,
        files=files_payload,
    )
    assert up_resp.status_code == 201, up_resp.text
    atts = up_resp.json()
    assert len(atts) == 5

    # Xác minh cả 5 ảnh nằm đúng trong folder '.../AL.WW03 - ALKTOP 1342M/Ảnh lỗi/2026-10-25_PX-Hoan-thien/'
    expected_batch_dir = (
        sandbox_root
        / "WW - Win-Win"
        / "AL.WW03 - ALKTOP 1342M"
        / "Ảnh lỗi"
        / "2026-10-25_PX-Hoan-thien"
    )
    assert expected_batch_dir.is_dir()
    saved_jpgs = sorted(p.name for p in expected_batch_dir.glob("*.jpg"))
    assert saved_jpgs == [
        f"20261025_AL.WW03_Ro-mieng-gia-cong_0{i}.jpg" for i in range(1, 6)
    ]

    # Xác minh bộ đọc AI RAG vẫn chỉ đọc HDCN & Báo cáo chất lượng, không bị nhiễu bởi Ảnh lỗi
    adapter = LocalSandboxDriveAdapter(sandbox_root)
    assert adapter.list_rag_allowed_files("WW - Win-Win/AL.WW03 - ALKTOP 1342M") == []

    # Người lập sửa lại số lượng trong vòng 24h -> SL Đạt tự cập nhật VÀ không bị mất 5 tấm ảnh đã gắn!
    upd_resp = client.put(
        f"/api/reports/bm0403/{report['id']}",
        headers=ht_headers,
        json={
            "reporter_name": "Trần Thống Kê",
            "lines": [
                {
                    "product_id": prods["AL.WW03"],
                    "evaluated_qty": 15,
                    "defect_rows": [
                        {
                            "id": row_id,
                            "rework_defect_type_id": defs["RO_MIENG_GC"],
                            "rework_qty": 6,
                            "scrap_qty": 1,
                            "scrap_defect_type_id": defs["RO_KHI"],
                        }
                    ],
                }
            ],
        },
    )
    assert upd_resp.status_code == 200, upd_resp.text
    updated_report = upd_resp.json()
    updated_row = updated_report["lines"][0]["defect_rows"][0]
    assert updated_row["pass_qty"] == 8  # 15 - 1 - 6 = 8
    assert len(updated_row["attachments"]) == 5

    # Kiểm tra Link xem Album ảnh lỗi cho Chủ tịch trên Zalo
    share_token = updated_report["album_share_token"]
    album_resp = client.get(f"/api/reports/public-album/{share_token}")
    assert album_resp.status_code == 200
    album_data = album_resp.json()
    assert album_data["summary_stats"]["total_photos"] == 5
    first_photo_url = album_data["lines"][0]["rows"][0]["photos"][0]["url"]
    stream_resp = client.get(first_photo_url)
    assert stream_resp.status_code == 200
    assert stream_resp.headers["content-type"].startswith("image/")

    # Kiểm tra nút [📸 Xuất ảnh báo cáo] chuẩn 14 cột mẫu Excel cũ
    png_resp = client.get(
        f"/api/reports/bm0403/{report['id']}/export-image.png",
        headers=ht_headers,
    )
    assert png_resp.status_code == 200
    assert png_resp.headers["content-type"] == "image/png"
    assert png_resp.content[:8] == b"\x89PNG\r\n\x1a\n"
    exported_img = Image.open(io.BytesIO(png_resp.content))
    assert exported_img.width > 1400


def test_24h_auto_lock_cross_workshop_isolation_and_nccn_unlock(client_and_sandbox):
    client, _ = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")
    gcck_headers = login_headers(client, "gcck@vico.vn")
    duc1_headers = login_headers(client, "duc1@vico.vn")
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")
    kysu_headers = login_headers(client, "kysu.nccn@vico.vn")
    chutich_headers = login_headers(client, "chutich@vico.vn")
    admin_headers = login_headers(client, "admin@vico.vn")

    # Lấy báo cáo mẫu ngày 23/10/2026 của PX Hoàn thiện (đã quá 24h kể từ submitted_at)
    reports = client.get(
        "/api/reports/bm0403", params={"report_date": "2026-10-23"}, headers=ht_headers
    ).json()
    assert len(reports) == 1
    old_rep = reports[0]
    assert old_rep["workshop_unit"]["code"] == "PX_HOAN_THIEN"
    assert old_rep["is_editable_now"] is False

    # 1. Cô lập Sổ báo cáo theo xưởng:
    # - PX Hoàn thiện lấy danh sách chỉ thấy báo cáo của riêng PX Hoàn thiện
    ht_all_list = client.get("/api/reports/bm0403", headers=ht_headers).json()
    assert len(ht_all_list) >= 1
    assert all(r["workshop_unit"]["code"] == "PX_HOAN_THIEN" for r in ht_all_list)

    # - PX GCCK lấy danh sách chỉ thấy báo cáo của riêng PX GCCK, cố mở hoặc xuất ảnh báo cáo PX Hoàn thiện -> 403
    gcck_all_list = client.get("/api/reports/bm0403", headers=gcck_headers).json()
    assert all(r["workshop_unit"]["code"] == "PX_GCCK" for r in gcck_all_list)
    assert (
        client.get(f"/api/reports/bm0403/{old_rep['id']}", headers=gcck_headers).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/reports/bm0403/{old_rep['id']}/export-image.png", headers=gcck_headers
        ).status_code
        == 403
    )
    assert (
        client.get(
            "/api/reports/bm0403",
            params={"workshop_unit_id": old_rep["workshop_unit_id"]},
            headers=gcck_headers,
        ).status_code
        == 403
    )

    # - PX Hoàn thiện không xem được báo cáo Đúc 1 (BM.04.02), và ngược lại PX Đúc 1 không xem được BM.04.03
    assert client.get("/api/reports/bm0402", headers=ht_headers).json() == []
    assert client.get("/api/reports/bm0403", headers=duc1_headers).json() == []
    duc1_list = client.get("/api/reports/bm0402", headers=duc1_headers).json()
    assert len(duc1_list) >= 1
    assert (
        client.get(
            f"/api/reports/bm0402/{duc1_list[0]['id']}", headers=ht_headers
        ).status_code
        == 403
    )

    # - Phòng NCCN (QT_DU_LIEU_NCCN, KY_SU_NCCN) và Quản lý (BAN_GIAM_DOC, ADMIN) xem được tất cả phân xưởng
    for mgr_hdr in (nccn_headers, kysu_headers, chutich_headers, admin_headers):
        all_0403 = client.get("/api/reports/bm0403", headers=mgr_hdr).json()
        ws_codes = {r["workshop_unit"]["code"] for r in all_0403}
        assert "PX_HOAN_THIEN" in ws_codes
        assert len(ws_codes) >= 2
        assert (
            client.get(f"/api/reports/bm0403/{old_rep['id']}", headers=mgr_hdr).status_code
            == 200
        )
        assert len(client.get("/api/reports/bm0402", headers=mgr_hdr).json()) >= 1

    # 2. Chính PX Hoàn thiện vào sửa báo cáo đã quá 24h -> bị khóa 403 Forbidden
    update_body = {
        "reporter_name": "Sửa sau 24h",
        "lines": [
            {
                "product_id": old_rep["lines"][2]["product_id"],
                "evaluated_qty": 22,
                "is_100_pass": True,
                "defect_rows": [],
            }
        ],
    }
    locked_resp = client.put(
        f"/api/reports/bm0403/{old_rep['id']}",
        headers=ht_headers,
        json=update_body,
    )
    assert locked_resp.status_code == 403

    # 3. Chuyên trách Dữ liệu NCCN bấm Mở khóa thêm 24h cho xưởng -> PX Hoàn thiện sửa được và ghi audit_log
    unlock_resp = client.post(
        f"/api/reports/bm0403/{old_rep['id']}/unlock",
        headers=nccn_headers,
        json={"hours": 24, "reason": "Mở khóa bổ sung 2 phôi kiểm cuối ca"},
    )
    assert unlock_resp.status_code == 200

    unlocked_edit = client.put(
        f"/api/reports/bm0403/{old_rep['id']}",
        headers=ht_headers,
        json=update_body,
    )
    assert unlocked_edit.status_code == 200
    assert unlocked_edit.json()["lines"][0]["evaluated_qty"] == 22

    # 4. Ngay cả khi đang mở khóa, PX GCCK (xưởng khác) vẫn bị chặn 403
    assert (
        client.put(
            f"/api/reports/bm0403/{old_rep['id']}",
            headers=gcck_headers,
            json=update_body,
        ).status_code
        == 403
    )

    # 5. Kiểm tra Audit Log ghi nhận đủ UNLOCK_24H & UPDATE_WITHIN_24H
    logs = client.get("/api/rbac/audit-logs", headers=admin_headers).json()
    actions = {l["action"] for l in logs}
    assert "UNLOCK_24H" in actions
    assert "UPDATE_WITHIN_24H" in actions


def test_manual_product_drive_folder_uploads_daily_photos_into_anh_loi_child(
    client_and_sandbox,
):
    client, sandbox_root = client_and_sandbox
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")
    ht_headers = login_headers(client, "hoanthien@vico.vn")

    # Giả lập cấu trúc Google Drive thực tế của VICO:
    # <Khách hàng> / Sản phẩm / <Mã SP - Tên SP> chỉ có file bản vẽ PDF ban đầu
    real_vico_prod_dir = (
        sandbox_root
        / "Cơ khí - Đúc hợp kim Thịnh Hưng"
        / "Sản phẩm"
        / "PT.TH01 - Guồng bi- Định hướng bi máy MJ1516"
    )
    real_vico_prod_dir.mkdir(parents=True, exist_ok=True)
    drawing_pdf = real_vico_prod_dir / "2026-10-17 Guồng bi- Định hướng bi máy MJ1516.pdf"
    drawing_pdf.write_bytes(b"%PDF-1.4 sample drawing")

    prods = {
        p["code"]: p["id"]
        for p in client.get("/api/products/workshop-active", headers=ht_headers).json()
    }
    prod_id = prods["IS.WW01"]

    # Đặt thủ công đường dẫn đến folder Sản phẩm
    manual_rel_path = (
        "Cơ khí - Đúc hợp kim Thịnh Hưng/Sản phẩm/PT.TH01 - Guồng bi- Định hướng bi máy MJ1516"
    )
    link_resp = client.put(
        f"/api/drive/products/{prod_id}/manual-folder",
        headers=nccn_headers,
        json={"folder_url_or_ref": manual_rel_path},
    )
    assert link_resp.status_code == 200, link_resp.text
    link_info = link_resp.json()
    assert link_info["exists"] is True
    assert link_info["folder_ref"] == manual_rel_path

    # Đảm bảo KHÔNG tự đẻ các folder Hợp đồng / HDCN làm bẩn folder gốc
    assert not (real_vico_prod_dir / "Hợp đồng").exists()
    assert not (real_vico_prod_dir / "HDCN").exists()
    assert drawing_pdf.is_file()

    # Phân xưởng Hoàn thiện báo cáo lỗi hàng ngày cho sản phẩm này
    ws_list = client.get("/api/catalog/workshops", headers=ht_headers).json()
    ht_ws = next(w for w in ws_list if w["code"] == "PX_HOAN_THIEN")
    defs = {
        d["code"]: d["id"]
        for d in client.get("/api/catalog/defect-types", headers=ht_headers).json()
    }

    rep_resp = client.post(
        "/api/reports/bm0403",
        headers=ht_headers,
        json={
            "workshop_unit_id": ht_ws["id"],
            "report_date": "2026-10-31",
            "shift_code": "CA_NGAY_CHUNG",
            "shift_label": "Ca ngày (31/10/2026)",
            "reporter_name": "Nguyễn Văn Ab",
            "lines": [
                {
                    "product_id": prod_id,
                    "evaluated_qty": 10,
                    "is_100_pass": False,
                    "defect_rows": [
                        {
                            "rework_defect_type_id": defs["RO_MIENG_GC"],
                            "rework_qty": 2,
                            "scrap_qty": 0,
                        }
                    ],
                }
            ],
        },
    )
    assert rep_resp.status_code == 201, rep_resp.text
    defect_row_id = rep_resp.json()["lines"][0]["defect_rows"][0]["id"]

    up_resp = client.post(
        f"/api/reports/bm0403/defect-rows/{defect_row_id}/photos",
        headers=ht_headers,
        files=[("files", ("zalo_photo_1.jpg", _make_fake_jpeg_bytes(), "image/jpeg"))],
    )
    assert up_resp.status_code == 201, up_resp.text

    # Xác minh ảnh tự động đưa vào folder con 'Ảnh lỗi' của đúng folder vừa chỉ dẫn!
    expected_photo = (
        real_vico_prod_dir
        / "Ảnh lỗi"
        / "2026-10-31_PX-Hoan-thien"
        / "20261031_IS.WW01_Ro-mieng-gia-cong_01.jpg"
    )
    assert expected_photo.is_file()
    assert drawing_pdf.is_file()
    assert not (real_vico_prod_dir / "Hợp đồng").exists()


def test_compose_excel_note_and_unified_disposition_rows(client_and_sandbox):
    from app.services.bm0403_image_exporter import _compose_excel_note

    assert _compose_excel_note("Hàn đắp lại", "Ghi chú lô") == "Hàn đắp lại"
    assert _compose_excel_note(None, "Ghi chú lô") == "Ghi chú lô"
    assert _compose_excel_note("   ", None) == ""

    client, _ = client_and_sandbox
    ht_headers = login_headers(client, "hoanthien@vico.vn")
    ws_list = client.get("/api/catalog/workshops", headers=ht_headers).json()
    ht_ws = next(w for w in ws_list if w["code"] == "PX_HOAN_THIEN")
    prods = {
        p["code"]: p["id"]
        for p in client.get("/api/products/workshop-active", headers=ht_headers).json()
    }
    defs = {
        d["code"]: d["id"]
        for d in client.get("/api/catalog/defect-types", headers=ht_headers).json()
    }

    # Tạo báo cáo với 2 dòng lỗi đơn nhất (1 dòng Xử lý + 1 dòng Hủy) trên cùng 1 SP
    resp = client.post(
        "/api/reports/bm0403",
        headers=ht_headers,
        json={
            "workshop_unit_id": ht_ws["id"],
            "report_date": "2026-11-01",
            "shift_code": "CA_NGAY_CHUNG",
            "shift_label": "Ca ngày (01/11/2026)",
            "reporter_name": "Nguyễn KCS",
            "lines": [
                {
                    "product_id": prods["AL.WW03"],
                    "evaluated_qty": 20,
                    "is_100_pass": False,
                    "defect_rows": [
                        {
                            "rework_defect_type_id": defs["RO_MIENG_GC"],
                            "rework_qty": 4,
                            "scrap_qty": 0,
                            "handling_mode": None,
                            "defect_location_note": None,
                            "trend_vs_previous": None,
                            "note": "Mài xử lý",
                        },
                        {
                            "scrap_defect_type_id": defs["RO_XUYEN_CANH"],
                            "rework_qty": 0,
                            "scrap_qty": 2,
                            "handling_mode": None,
                            "defect_location_note": None,
                            "trend_vs_previous": None,
                            "note": "Hủy phế phẩm",
                        },
                    ],
                }
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    rep = resp.json()
    stats = rep["summary_stats"]
    assert stats["total_evaluated_qty"] == 20
    assert stats["total_rework_qty"] == 4
    assert stats["total_scrap_qty"] == 2

    png_resp = client.get(
        f"/api/reports/bm0403/{rep['id']}/export-image.png",
        headers=ht_headers,
    )
    assert png_resp.status_code == 200
