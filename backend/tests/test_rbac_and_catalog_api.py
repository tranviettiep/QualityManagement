import io

import openpyxl

from tests.conftest import login_headers


def test_mvp_4_workshops_have_daily_report_enabled(client_and_sandbox):
    client, _ = client_and_sandbox
    headers = login_headers(client, "dulieu.nccn@vico.vn")

    resp = client.get("/api/catalog/workshops", headers=headers)
    assert resp.status_code == 200
    workshops = {w["code"]: w for w in resp.json()}

    # 4 phân xưởng có báo cáo ngày trong MVP
    assert workshops["PX_HOAN_THIEN"]["has_daily_report"] is True
    assert workshops["PX_HOAN_THIEN"]["default_form_code"] == "BM.KTCN.04.03"
    assert workshops["PX_GCCK"]["has_daily_report"] is True
    assert workshops["PX_GCCK"]["default_form_code"] == "BM.KTCN.04.03"
    assert workshops["PX_NHIET_LUYEN_1"]["has_daily_report"] is True
    assert workshops["PX_NHIET_LUYEN_1"]["default_form_code"] == "BM.KTCN.04.03"
    assert workshops["PX_DUC_1"]["has_daily_report"] is True
    assert workshops["PX_DUC_1"]["default_form_code"] == "BM.KTCN.04.02"

    # Nhà máy DISA, Mẫu xốp, Khuôn, KSCL tạm tắt cờ báo cáo ngày
    for disabled_code in ("PX_MAU_XOP", "PX_KHUON", "PHONG_KSCL", "PX_DUC_2", "PX_NHIET_LUYEN_2"):
        assert workshops[disabled_code]["has_daily_report"] is False


def test_workshop_rbac_hides_ai_chat_and_filters_active_products(client_and_sandbox):
    client, _ = client_and_sandbox
    ws_headers = login_headers(client, "hoanthien@vico.vn")

    # 1. Me endpoint xác nhận ẩn Phòng Chat AI & Quản trị Danh mục đối với tài khoản Phân xưởng
    me = client.get("/api/auth/me", headers=ws_headers).json()
    assert me["user"]["role_code"] == "PHAN_XUONG"
    assert me["permissions"]["ai_chat.access"] is False
    assert me["permissions"]["catalog.view"] is False
    assert me["permissions"]["catalog.manage"] is False
    assert me["permissions"]["system_settings.manage_rbac"] is False
    assert me["permissions"]["reports.create_edit_own_24h"] is True
    assert me["permissions"]["products.propose_new"] is True

    # 2. Gọi thẳng API Phòng Chat AI, Quản trị Danh mục, RBAC bị chặn 403 Forbidden
    assert client.get("/api/ai-chat/status", headers=ws_headers).status_code == 403
    assert client.get("/api/products", headers=ws_headers).status_code == 403
    assert client.get("/api/rbac/matrix", headers=ws_headers).status_code == 403

    # 3. Dropdown SP ở xưởng chỉ hiện SP có is_active_production = True, và 1130M != 1130H
    active_resp = client.get("/api/products/workshop-active", headers=ws_headers)
    assert active_resp.status_code == 200
    active_prods = active_resp.json()
    codes = {p["code"] for p in active_prods}
    names = {p["name"] for p in active_prods}

    assert "IS.WW01" in codes
    assert "ALKTOP 1130M" in names
    assert "ALKTOP 1130H" in names
    assert "L.CR01" not in codes  # L.CR01 đang tắt cờ is_active_production


def test_nccn_create_product_tech_version_and_approve_workshop_proposal(client_and_sandbox):
    client, sandbox_root = client_and_sandbox
    ws_headers = login_headers(client, "hoanthien@vico.vn")
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")
    kysu_headers = login_headers(client, "kysu.nccn@vico.vn")

    # Kỹ sư NCCN dùng được Phòng Chat AI & xem Danh mục nhưng không được sửa Danh mục
    assert client.get("/api/ai-chat/status", headers=kysu_headers).status_code == 200
    assert client.get("/api/products", headers=kysu_headers).status_code == 200
    assert (
        client.post(
            "/api/catalog/defect-locations",
            json={"code": "TEST_LOC", "name": "Test"},
            headers=kysu_headers,
        ).status_code
        == 403
    )

    # Lấy ID khách hàng WW và nhóm IS, OM
    customers = {c["code"]: c["id"] for c in client.get("/api/catalog/customers", headers=nccn_headers).json()}
    groups = {g["code"]: g["id"] for g in client.get("/api/catalog/product-groups", headers=nccn_headers).json()}
    assert len(groups) == 25

    # Chuyên trách Dữ liệu NCCN tạo SP mới nhóm IS cho khách WW -> tự sinh IS.WW02 + tạo 4 folder Drive
    create_resp = client.post(
        "/api/products",
        headers=nccn_headers,
        json={
            "name": "ISHIZUE 406-850",
            "customer_id": customers["WW"],
            "product_group_id": groups["IS"],
            "steel_grade": "SCW480",
            "casting_process": "LFC",
            "vacuum_min_kgcm2": 0.55,
            "vacuum_max_kgcm2": 0.65,
            "pour_temp_min_c": 1560,
            "pour_temp_max_c": 1590,
            "aliases": ["406-850"],
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    prod = create_resp.json()
    assert prod["code"] == "IS.WW02"
    assert prod["current_tech_version_no"] == 1
    assert prod["suggested_doc_codes_json"]["HDCN"] == "HDCN-IS-WW02"

    # Kiểm tra 4 folder vật lý đã được tạo trong sandbox
    prod_folder = sandbox_root / prod["drive_folder_ref"]
    for sub in ("HDCN", "Hợp đồng", "Ảnh lỗi", "Báo cáo chất lượng"):
        assert (prod_folder / sub).is_dir()

    # Đổi công nghệ sang ALFASET + mác thép mới -> tạo Phiên bản công nghệ v2, vẫn giữ lịch sử v1
    ver_resp = client.post(
        f"/api/products/{prod['id']}/tech-versions",
        headers=nccn_headers,
        json={
            "steel_grade": "SCW480-Mod",
            "casting_process": "ALFASET",
            "pour_temp_min_c": 1550,
            "pour_temp_max_c": 1580,
            "change_summary": "Chuyển từ khuôn xốp LFC sang cát nhựa Alfaset giảm rỗ xỉ",
        },
    )
    assert ver_resp.status_code == 200
    updated_prod = ver_resp.json()
    assert updated_prod["current_tech_version_no"] == 2
    assert updated_prod["casting_process"] == "ALFASET"
    assert len(updated_prod["tech_versions"]) == 2

    # Phân xưởng Hoàn thiện gặp mã mới chưa có danh mục -> bấm Đề xuất SP mới
    prop_resp = client.post(
        "/api/products/propose",
        headers=ws_headers,
        json={"name": "Omega mẫu mới WW", "steel_grade": "Cr26", "notes": "Hàng mới về ca chiều"},
    )
    assert prop_resp.status_code == 201
    proposal = prop_resp.json()
    assert proposal["approval_status"] == "PENDING_APPROVAL"
    assert proposal["is_active_production"] is False

    # Chưa duyệt thì chưa xuất hiện trong dropdown đang sản xuất
    ws_codes_before = {
        p["code"]
        for p in client.get("/api/products/workshop-active", headers=ws_headers).json()
    }
    assert proposal["code"] not in ws_codes_before

    # NCCN duyệt đề xuất -> sinh mã chuẩn OM.WW01 + 4 thư mục Drive + bật cờ Đang SX
    approve_resp = client.post(
        f"/api/products/{proposal['id']}/approve",
        headers=nccn_headers,
        json={
            "customer_id": customers["WW"],
            "product_group_id": groups["OM"],
            "steel_grade": "Cr26",
            "casting_process": "LFC",
            "vacuum_min_kgcm2": 0.55,
            "is_active_production": True,
        },
    )
    assert approve_resp.status_code == 200
    approved = approve_resp.json()
    assert approved["code"] == "OM.WW01"
    assert approved["approval_status"] == "APPROVED"
    assert (sandbox_root / approved["drive_folder_ref"] / "Ảnh lỗi").is_dir()

    ws_codes_after = {
        p["code"]
        for p in client.get("/api/products/workshop-active", headers=ws_headers).json()
    }
    assert "OM.WW01" in ws_codes_after


def test_dynamic_rbac_toggle_and_admin_lockout_protection(client_and_sandbox):
    client, _ = client_and_sandbox
    admin_headers = login_headers(client, "admin@vico.vn")
    kysu_headers = login_headers(client, "kysu.nccn@vico.vn")

    # 1. Không cho phép ADMIN tự tắt quyền quản trị RBAC của chính ADMIN
    lockout_resp = client.put(
        "/api/rbac/matrix",
        headers=admin_headers,
        json={
            "updates": [
                {
                    "role_code": "ADMIN",
                    "permission_key": "system_settings.manage_rbac",
                    "is_allowed": False,
                }
            ]
        },
    )
    assert lockout_resp.status_code == 400

    # 2. Admin bật động quyền catalog.manage cho KY_SU_NCCN -> có hiệu lực tức thì không cần sửa code
    enable_resp = client.put(
        "/api/rbac/matrix",
        headers=admin_headers,
        json={
            "updates": [
                {
                    "role_code": "KY_SU_NCCN",
                    "permission_key": "catalog.manage",
                    "is_allowed": True,
                }
            ]
        },
    )
    assert enable_resp.status_code == 200

    loc_resp = client.post(
        "/api/catalog/defect-locations",
        headers=kysu_headers,
        json={"code": "CHAN_DAU_PHU", "name": "Chân đậu phụ"},
    )
    assert loc_resp.status_code == 201

    # 3. Admin tắt lại quyền catalog.manage -> lập tức chặn 403 trở lại
    client.put(
        "/api/rbac/matrix",
        headers=admin_headers,
        json={
            "updates": [
                {
                    "role_code": "KY_SU_NCCN",
                    "permission_key": "catalog.manage",
                    "is_allowed": False,
                }
            ]
        },
    )
    assert (
        client.post(
            "/api/catalog/defect-locations",
            headers=kysu_headers,
            json={"code": "CHAN_DAU_2", "name": "Chân đậu 2"},
        ).status_code
        == 403
    )

    # 4. Kiểm tra Audit Log đã ghi nhận các thao tác phân quyền & danh mục
    logs_resp = client.get("/api/rbac/audit-logs", headers=admin_headers)
    assert logs_resp.status_code == 200
    actions = {entry["action"] for entry in logs_resp.json()}
    assert "UPDATE_PERMISSION" in actions
    assert "CREATE" in actions


def test_patch_product_edits_name_steel_aliases_and_manual_drive_folder(client_and_sandbox):
    client, _ = client_and_sandbox
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")

    prods = client.get("/api/products", headers=nccn_headers).json()
    target = next(p for p in prods if p["code"] == "AL.WW03")

    patch_resp = client.patch(
        f"/api/products/{target['id']}",
        headers=nccn_headers,
        json={
            "name": "ALKTOP 1342M (Bản cải tiến)",
            "steel_grade": "SCW480",
            "manual_drive_folder_url": "Win-Win/Sản phẩm/AL.WW03 - ALKTOP 1342M",
            "aliases": ["ALKATOP 1342M", "1342M-V2"],
            "is_active_production": False,
        },
    )
    assert patch_resp.status_code == 200, patch_resp.text
    updated = patch_resp.json()
    assert updated["name"] == "ALKTOP 1342M (Bản cải tiến)"
    assert updated["steel_grade"] == "SCW480"
    assert updated["drive_folder_ref"] == "Win-Win/Sản phẩm/AL.WW03 - ALKTOP 1342M"
    assert sorted(a["alias_name"] for a in updated["aliases"]) == [
        "1342M-V2",
        "ALKATOP 1342M",
    ]
    assert updated["is_active_production"] is False


def test_export_and_import_products_excel_with_unit_weight(client_and_sandbox):
    client, _ = client_and_sandbox
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")

    # 1. Export danh mục sản phẩm ra Excel (.xlsx)
    export_resp = client.get("/api/products/export.xlsx", headers=nccn_headers)
    assert export_resp.status_code == 200
    assert (
        export_resp.headers["content-type"]
        == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )

    wb = openpyxl.load_workbook(io.BytesIO(export_resp.content))
    assert "Danh mục Sản phẩm" in wb.sheetnames
    assert "Mã KH, Nhóm SP & Họ SP" in wb.sheetnames
    ws = wb["Danh mục Sản phẩm"]
    headers = [ws.cell(row=1, column=c).value for c in range(1, ws.max_column + 1)]
    col_weight = headers.index("Đơn trọng (kg)") + 1
    col_drive = headers.index("Đường dẫn Folder Google Drive *") + 1

    # 2. Cập nhật Đơn trọng cho IS.WW01 và thêm 1 dòng sản phẩm mới (để trống Mã SP để tự sinh)
    updated_existing = False
    for row_idx in range(2, ws.max_row + 1):
        if ws.cell(row=row_idx, column=1).value == "IS.WW01":
            ws.cell(row=row_idx, column=col_weight).value = "52,5"  # hỗ trợ cả dấu phẩy thập phân
            ws.cell(row=row_idx, column=col_drive).value = "Win-Win/Sản phẩm/IS.WW01"
            updated_existing = True
    assert updated_existing is True

    ws.append(
        [
            "",  # Để trống = Tự sinh mã XX.YYzz
            "WW",
            "Win-Win",
            "IS",
            "",  # Họ SP để trống = tự chọn họ mặc định
            "ISHIZUE 500-900",
            "SCW480",
            68.25,
            "Win-Win/Sản phẩm/ISHIZUE 500-900",
            "Đang SX",
        ]
    )

    out_buf = io.BytesIO()
    wb.save(out_buf)
    out_buf.seek(0)

    # 3. Import lại tệp Excel
    import_resp = client.post(
        "/api/products/import-excel",
        headers=nccn_headers,
        files={
            "file": (
                "products_import.xlsx",
                out_buf.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert import_resp.status_code == 200, import_resp.text
    result = import_resp.json()
    assert result["created_count"] == 1
    assert result["updated_count"] >= 1

    # 4. Kiểm tra dữ liệu sau Import + PATCH xóa đơn trọng
    prods = client.get("/api/products", headers=nccn_headers).json()
    is_ww01 = next(p for p in prods if p["code"] == "IS.WW01")
    assert is_ww01["weight_per_piece_kg"] == 52.5

    new_prod = next(p for p in prods if p["name"] == "ISHIZUE 500-900")
    assert new_prod["code"].startswith("IS.WW")
    assert new_prod["weight_per_piece_kg"] == 68.25
    assert new_prod["drive_folder_ref"] == "Win-Win/Sản phẩm/ISHIZUE 500-900"
    assert new_prod["is_active_production"] is True

    clear_weight = client.patch(
        f"/api/products/{new_prod['id']}",
        headers=nccn_headers,
        json={"weight_per_piece_kg": None},
    )
    assert clear_weight.status_code == 200
    assert clear_weight.json()["weight_per_piece_kg"] is None

    # Xóa SP đã phát sinh báo cáo -> chặn 409; xóa SP mới chưa phát sinh báo cáo -> 200
    assert client.delete(f"/api/products/{is_ww01['id']}", headers=nccn_headers).status_code == 409
    assert client.delete(f"/api/products/{new_prod['id']}", headers=nccn_headers).status_code == 200


def test_all_catalogs_crud_and_excel_roundtrip_plus_manual_defect_location(client_and_sandbox):
    client, _ = client_and_sandbox
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")
    ws_headers = login_headers(client, "hoanthien@vico.vn")

    def roundtrip_excel(export_url: str, import_url: str, extra_row: list):
        exp = client.get(export_url, headers=nccn_headers)
        assert exp.status_code == 200, exp.text
        wb = openpyxl.load_workbook(io.BytesIO(exp.content))
        ws = wb.active
        headers = [str(ws.cell(row=1, column=i).value or "") for i in range(1, ws.max_column + 1)]
        ws.append(extra_row)
        buf = io.BytesIO()
        wb.save(buf)
        imp = client.post(
            import_url,
            headers=nccn_headers,
            files={
                "file": (
                    "import.xlsx",
                    buf.getvalue(),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
        )
        assert imp.status_code == 200, imp.text
        assert imp.json()["created_count"] == 1
        return headers

    # 1. Khách hàng: không còn cột Drive folder, hỗ trợ Import/Export + Sửa + Xóa + chặn 409
    cust_headers = roundtrip_excel(
        "/api/catalog/customers/export.xlsx",
        "/api/catalog/customers/import-excel",
        ["TH", "Thịnh Hưng", "ENTERPRISE", "Thinh Hung", "Khách mới"],
    )
    assert all("drive" not in h.lower() for h in cust_headers)
    custs = {c["code"]: c for c in client.get("/api/catalog/customers", headers=nccn_headers).json()}
    assert "TH" in custs
    assert client.delete(f"/api/catalog/customers/{custs['WW']['id']}", headers=nccn_headers).status_code == 409
    upd_c = client.patch(
        f"/api/catalog/customers/{custs['TH']['id']}",
        headers=nccn_headers,
        json={"name": "Cơ khí Thịnh Hưng"},
    )
    assert upd_c.status_code == 200 and upd_c.json()["name"] == "Cơ khí Thịnh Hưng"
    assert client.delete(f"/api/catalog/customers/{custs['TH']['id']}", headers=nccn_headers).status_code == 200

    # 2. Nhóm SP chuẩn (1-2 ký tự)
    roundtrip_excel(
        "/api/catalog/product-groups/export.xlsx",
        "/api/catalog/product-groups/import-excel",
        ["ZX", "Nhóm thử nghiệm ZX", "", "Mô tả ZX"],  # cột 3 = Mã Họ SP mặc định (để trống)
    )
    grps = {g["code"]: g for g in client.get("/api/catalog/product-groups", headers=nccn_headers).json()}
    assert "ZX" in grps
    assert client.delete(f"/api/catalog/product-groups/{grps['IS']['id']}", headers=nccn_headers).status_code == 409
    assert (
        client.patch(
            f"/api/catalog/product-groups/{grps['ZX']['id']}",
            headers=nccn_headers,
            json={"name": "Nhóm ZX cập nhật"},
        ).status_code
        == 200
    )
    assert client.delete(f"/api/catalog/product-groups/{grps['ZX']['id']}", headers=nccn_headers).status_code == 200

    # 3. Nhà máy
    roundtrip_excel(
        "/api/catalog/factories/export.xlsx",
        "/api/catalog/factories/import-excel",
        ["NM3", "Nhà máy 3", "Tuyến thử nghiệm"],
    )
    facs = {f["code"]: f for f in client.get("/api/catalog/factories", headers=nccn_headers).json()}
    assert "NM3" in facs
    assert client.delete(f"/api/catalog/factories/{facs['MAIN']['id']}", headers=nccn_headers).status_code == 409
    assert (
        client.patch(
            f"/api/catalog/factories/{facs['NM3']['id']}",
            headers=nccn_headers,
            json={"name": "Nhà máy số 3"},
        ).status_code
        == 200
    )
    assert client.delete(f"/api/catalog/factories/{facs['NM3']['id']}", headers=nccn_headers).status_code == 200

    # 4. Phân xưởng
    roundtrip_excel(
        "/api/catalog/workshops/export.xlsx",
        "/api/catalog/workshops/import-excel",
        [12, "PX_SON_TEST", "PX Sơn thử nghiệm", "MAIN", "Có", "BM.KTCN.04.03", "Sơn phủ"],
    )
    wss = {w["code"]: w for w in client.get("/api/catalog/workshops", headers=nccn_headers).json()}
    assert "PX_SON_TEST" in wss
    assert client.delete(f"/api/catalog/workshops/{wss['PX_HOAN_THIEN']['id']}", headers=nccn_headers).status_code == 409
    assert (
        client.patch(
            f"/api/catalog/workshops/{wss['PX_SON_TEST']['id']}",
            headers=nccn_headers,
            json={"name": "PX Sơn & Đóng gói"},
        ).status_code
        == 200
    )
    assert client.delete(f"/api/catalog/workshops/{wss['PX_SON_TEST']['id']}", headers=nccn_headers).status_code == 200

    # 5. Ca làm việc
    roundtrip_excel(
        "/api/catalog/shifts/export.xlsx",
        "/api/catalog/shifts/import-excel",
        ["CA_TANG_CUONG", "Ca tăng cường tối", "", "18:00", "22:00", "Không"],
    )
    shs = {s["code"]: s for s in client.get("/api/catalog/shifts", headers=nccn_headers).json()}
    assert "CA_TANG_CUONG" in shs
    assert client.delete(f"/api/catalog/shifts/{shs['CA_NGAY_CHUNG']['id']}", headers=nccn_headers).status_code == 409
    assert (
        client.patch(
            f"/api/catalog/shifts/{shs['CA_TANG_CUONG']['id']}",
            headers=nccn_headers,
            json={"end_time": "21:30"},
        ).status_code
        == 200
    )
    assert client.delete(f"/api/catalog/shifts/{shs['CA_TANG_CUONG']['id']}", headers=nccn_headers).status_code == 200

    # 6. Loại lỗi chung
    roundtrip_excel(
        "/api/catalog/defect-types/export.xlsx",
        "/api/catalog/defect-types/import-excel",
        ["LOI_THU_NGHIEM", "Lỗi thử nghiệm bề mặt", "Bề mặt", "Không", "Loi TN", "Mô tả"],
    )
    defs = {d["code"]: d for d in client.get("/api/catalog/defect-types", headers=nccn_headers).json()}
    assert "LOI_THU_NGHIEM" in defs
    assert client.delete(f"/api/catalog/defect-types/{defs['RO_MIENG_GC']['id']}", headers=nccn_headers).status_code == 409
    assert (
        client.patch(
            f"/api/catalog/defect-types/{defs['LOI_THU_NGHIEM']['id']}",
            headers=nccn_headers,
            json={"name": "Lỗi thử nghiệm bề mặt v2"},
        ).status_code
        == 200
    )
    assert client.delete(f"/api/catalog/defect-types/{defs['LOI_THU_NGHIEM']['id']}", headers=nccn_headers).status_code == 200

    # 7. BM.KTCN.04.03 cho phép nhập thủ công Vị trí lỗi (không bắt buộc)
    prods = {p["code"]: p for p in client.get("/api/products/workshop-active", headers=ws_headers).json()}
    rep_resp = client.post(
        "/api/reports/bm0403",
        headers=ws_headers,
        json={
            "workshop_unit_id": wss["PX_HOAN_THIEN"]["id"],
            "report_date": "2026-10-30",
            "shift_code": "CA_NGAY_CHUNG",
            "shift_label": "Ca ngày (30/10/2026)",
            "reporter_name": "Tổ trưởng Hoàn thiện",
            "lines": [
                {
                    "product_id": prods["IS.WW01"]["id"],
                    "evaluated_qty": 20,
                    "is_100_pass": False,
                    "defect_rows": [
                        {
                            "rework_defect_type_id": defs["RO_MIENG_GC"]["id"],
                            "rework_qty": 3,
                            "scrap_qty": 0,
                            "defect_location_note": "Mép bích trên gần cổ đậu",
                        },
                        {
                            "rework_defect_type_id": defs["RO_KHI"]["id"],
                            "rework_qty": 1,
                            "scrap_qty": 0,
                            # Không nhập defect_location_note -> vẫn hợp lệ
                        },
                    ],
                }
            ],
        },
    )
    assert rep_resp.status_code == 201, rep_resp.text
    rep_data = rep_resp.json()
    saved_rows = rep_data["lines"][0]["defect_rows"]
    assert saved_rows[0]["defect_location_note"] == "Mép bích trên gần cổ đậu"
    assert saved_rows[1]["defect_location_note"] is None

    album = client.get(f"/api/reports/public-album/{rep_data['album_share_token']}").json()
    assert album["lines"][0]["rows"][0]["defect_location_name"] == "Mép bích trên gần cổ đậu"
    assert album["lines"][0]["rows"][1]["defect_location_name"] is None


