from tests.conftest import login_headers


def test_workshop_role_blocked_403_on_product_dossier_endpoints(client_and_sandbox):
    client, _ = client_and_sandbox
    for ws_email in ("hoanthien@vico.vn", "duc1@vico.vn"):
        headers = login_headers(client, ws_email)
        assert client.get("/api/ai-chat/status", headers=headers).status_code == 403
        assert client.get("/api/ai-chat/products", headers=headers).status_code == 403
        assert (
            client.get("/api/ai-chat/products/1/workspace", headers=headers).status_code
            == 403
        )


def test_active_products_grouped_workspace_and_contract_lock(client_and_sandbox):
    client, sandbox_root = client_and_sandbox
    nccn_headers = login_headers(client, "kysu.nccn@vico.vn")

    resp = client.get("/api/ai-chat/products", headers=nccn_headers)
    assert resp.status_code == 200, resp.text
    items = resp.json()
    codes = {it["product_code"] for it in items}

    # Sản phẩm đang sản xuất phải hiện; mã ngừng sản xuất L.CR01 không được nằm trong hạng mục đang SX
    assert "AL.WW02" in codes
    assert "AL.WW01" in codes
    assert "IS.WW01" in codes
    assert "L.CR01" not in codes

    al02 = next(it for it in items if it["product_code"] == "AL.WW02")
    assert al02["tech_group_count"] >= 2
    assert al02["defect_group_count"] >= 2
    assert al02["casting_group_count"] >= 2
    assert al02["drive_photo_count"] >= 2

    ws_resp = client.get(
        f"/api/ai-chat/products/{al02['product_id']}/workspace", headers=nccn_headers
    )
    assert ws_resp.status_code == 200, ws_resp.text
    ws = ws_resp.json()

    # Kiểm tra đủ 4 nhóm dữ liệu trong Hạng mục SP: Công nghệ, Báo cáo Hỏng, Báo cáo Đúc, Ảnh Drive
    assert "tech_group" in ws
    assert "defect_reports_group" in ws
    assert "casting_reports_group" in ws
    assert "drive_media_group" in ws

    for kb in ws["tech_group"]["kb_docs"]:
        assert kb["source_type"] in (
            "HDCN",
            "HDCN_DOC",
            "LESSON_CARD",
            "SOP",
            "EXCEL_MONTHLY_SUMMARY",
        )
        assert "hop_dong" not in (kb["doc_code"] or "").lower()

    # Kiểm tra đồng bộ Ảnh lỗi từ folder Google Drive & khóa bảo mật Hợp đồng
    dmg = ws["drive_media_group"]
    assert len(dmg["photos"]) >= 2
    hop_dong_sf = next(
        (sf for sf in dmg["subfolders"] if sf["name"] == "Hợp đồng"), None
    )
    if hop_dong_sf:
        assert hop_dong_sf["rag_policy"] == "BLOCKED_CONFIDENTIAL"
        assert hop_dong_sf["sample_files"] == []

    # Thử thả thêm 1 ảnh mới trực tiếp vào folder Google Drive 'Ảnh lỗi' -> bấm Đồng bộ Drive -> thấy ngay & xem ảnh được
    dropped_img = (
        sandbox_root / al02["drive_folder_ref"] / "Ảnh lỗi" / "tha_truc_tiep_drive.png"
    )
    dropped_img.write_bytes(b"\x89PNG\r\n\x1a\nfake-png")
    sync_resp = client.post(
        f"/api/ai-chat/products/{al02['product_id']}/sync-drive", headers=nccn_headers
    )
    assert sync_resp.status_code == 200, sync_resp.text
    synced_photos = sync_resp.json()["drive_media_group"]["photos"]
    new_photo = next(
        p for p in synced_photos if p["stored_name"] == "tha_truc_tiep_drive.png"
    )
    img_stream = client.get(new_photo["drive_stream_url"], headers=nccn_headers)
    assert img_stream.status_code == 200

    # Chặn tuyệt đối đọc file trong Hợp đồng qua endpoint stream ảnh
    forbid_resp = client.get(
        f"/api/ai-chat/products/{al02['product_id']}/drive-photo",
        params={"file_ref": f"{al02['drive_folder_ref']}/Hợp đồng/Bao_gia_WW_1130H_MAT.txt"},
        headers=nccn_headers,
    )
    assert forbid_resp.status_code == 403

    assert len(ws["defect_reports_group"]["reports"]) >= 2
    assert len(ws["casting_reports_group"]["reports"]) >= 2
    has_peer_1130m = any(
        p["product_code"] == "AL.WW01"
        for cr in ws["casting_reports_group"]["reports"]
        for p in cr["copoured_peers"]
    )
    assert has_peer_1130m

    # Kiểm tra Kaizen 0s-90s nằm trong Nhóm Công nghệ của IS.WW01
    is01 = next(it for it in items if it["product_code"] == "IS.WW01")
    ws_is = client.get(
        f"/api/ai-chat/products/{is01['product_id']}/workspace", headers=nccn_headers
    ).json()
    assert len(ws_is["tech_group"]["kaizen_projects"]) >= 1
    assert len(ws_is["tech_group"]["kaizen_projects"][0]["samples"]) >= 2
