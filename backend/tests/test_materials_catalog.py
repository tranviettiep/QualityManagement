import io

import openpyxl

from tests.conftest import login_headers


def test_materials_meta_search_detail_and_qms_link(client_and_sandbox):
    client, _ = client_and_sandbox
    headers = login_headers(client, "kysu.nccn@vico.vn")

    meta_resp = client.get("/api/materials/meta", headers=headers)
    assert meta_resp.status_code == 200, meta_resp.text
    meta = meta_resp.json()
    assert meta["total_materials"] == 40852
    assert meta["internal_materials"] == 689
    assert len(meta["standards"]) == 37
    assert len(meta["steel_groups"]) == 10
    assert len(meta["internal_subgroups"]) >= 20
    assert "SCW480" in meta["internal_grade_names"]

    # Tìm kiếm danh mục nội bộ VICO
    list_resp = client.get(
        "/api/materials",
        params={"only_internal": True, "q": "SCW480", "page": 1, "page_size": 10},
        headers=headers,
    )
    assert list_resp.status_code == 200, list_resp.text
    list_data = list_resp.json()
    assert list_data["total"] >= 1
    scw = next(x for x in list_data["items"] if x["material"] == "SCW480")
    assert scw["is_internal"] == 1
    assert scw["qms_product_count"] >= 1

    # Tìm kiếm quốc tế WCB (ASTM) và mở chi tiết + quy đổi tương đương
    intl_resp = client.get(
        "/api/materials",
        params={"q": "WCB", "standard": "ASTM"},
        headers=headers,
    )
    assert intl_resp.status_code == 200
    wcb_items = intl_resp.json()["items"]
    assert len(wcb_items) >= 1
    wcb_vk = wcb_items[0]["vk_key"]

    detail_resp = client.get(f"/api/materials/{wcb_vk}", headers=headers)
    assert detail_resp.status_code == 200
    detail = detail_resp.json()
    assert detail["vk_key"] == wcb_vk
    assert len(detail["chem"]) >= 3
    assert isinstance(detail["equivalents"], list)

    # So sánh đối chiếu 2 mác
    cmp_resp = client.get(
        "/api/materials/compare",
        params={"vk_keys": f"{scw['vk_key']},{wcb_vk}"},
        headers=headers,
    )
    assert cmp_resp.status_code == 200
    cmp_data = cmp_resp.json()
    assert len(cmp_data["materials"]) == 2
    assert "C" in cmp_data["all_elements"]


def test_spectrometer_matcher(client_and_sandbox):
    client, _ = client_and_sandbox
    # Đối sánh quang phổ cần quyền catalog.view (PHAN_XUONG không có sau 0022_permission_hardening)
    headers = login_headers(client, "kscl@vico.vn")
    payload = {
        "elements": {"C": 0.22, "Si": 0.45, "Mn": 0.78, "P": 0.02, "S": 0.015},
        "tolerance_pct": 15.0,
        "grp_code": 6,
        "limit": 20,
    }

    denied = client.post(
        "/api/materials/spectrometer-match",
        json=payload,
        headers=login_headers(client, "duc1@vico.vn"),
    )
    assert denied.status_code == 403

    resp = client.post("/api/materials/spectrometer-match", json=payload, headers=headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total_evaluated"] > 100
    assert len(body["items"]) >= 1
    assert body["items"][0]["match_pct"] >= 80.0
    assert len(body["items"][0]["elem_details"]) >= 3


def test_internal_material_crud_and_rbac(client_and_sandbox):
    client, _ = client_and_sandbox
    readonly_hdrs = login_headers(client, "kysu.nccn@vico.vn")
    nccn_admin_hdrs = login_headers(client, "dulieu.nccn@vico.vn")

    payload = {
        "material": "VICO-CR27MO-TEST",
        "internal_code": "VICO-999",
        "standard": "NOI_BO",
        "grp_code": 10,
        "subgroup": "Gang hợp kim Cr cao chịu mài mòn",
        "product_form": "Đúc mẫu cháy LFC",
        "application": "Tấm lót & bi nghiền chịu mài mòn",
        "heat_treatment": "Tôi gió 980°C + Ram 260°C",
        "casting_notes": "Nhiệt độ rót 1420-1450°C",
        "chem": [
            {"element": "C", "c_min": 2.4, "c_max": 2.9, "internal_min": 2.5, "internal_max": 2.8},
            {"element": "Cr", "c_min": 25.0, "c_max": 28.0, "internal_min": 26.0, "internal_max": 27.5},
            {"element": "Mo", "c_min": 0.5, "c_max": 1.0, "internal_min": 0.6, "internal_max": 0.9},
        ],
        "mech": [
            {"dimen": "Đúc + Tôi gió", "hardness": "58 - 62 HRC"},
        ],
    }

    # 1. Kỹ sư NCCN (chỉ có catalog.view, không có catalog.manage) bị chặn 403
    forbidden = client.post("/api/materials/internal", json=payload, headers=readonly_hdrs)
    assert forbidden.status_code == 403

    # 2. Chuyên trách Dữ liệu NCCN tạo mới thành công
    created_resp = client.post("/api/materials/internal", json=payload, headers=nccn_admin_hdrs)
    assert created_resp.status_code == 201, created_resp.text
    created = created_resp.json()
    new_vk = created["vk_key"]
    assert created["material"] == "VICO-CR27MO-TEST"
    assert created["is_internal"] == 1
    assert "Cr: 25-28" in created["chem_preview"]

    meta_after = client.get("/api/materials/meta", headers=readonly_hdrs).json()
    assert meta_after["internal_materials"] == 690

    # 3. Cập nhật mác nội bộ
    payload["heat_treatment"] = "Tôi dầu 960°C + Ram 250°C"
    upd_resp = client.patch(
        f"/api/materials/internal/{new_vk}",
        json=payload,
        headers=nccn_admin_hdrs,
    )
    assert upd_resp.status_code == 200
    assert upd_resp.json()["heat_treatment"] == "Tôi dầu 960°C + Ram 250°C"

    # 4. Chặn xóa mác chuẩn quốc tế
    intl = client.get(
        "/api/materials", params={"standard": "ASTM", "q": "WCB"}, headers=readonly_hdrs
    ).json()["items"][0]
    del_intl = client.delete(f"/api/materials/internal/{intl['vk_key']}", headers=nccn_admin_hdrs)
    assert del_intl.status_code == 400

    # 5. Xóa mác nội bộ vừa tạo
    del_resp = client.delete(f"/api/materials/internal/{new_vk}", headers=nccn_admin_hdrs)
    assert del_resp.status_code == 200
    meta_restored = client.get("/api/materials/meta", headers=readonly_hdrs).json()
    assert meta_restored["internal_materials"] == 689


def test_materials_excel_export_and_import_roundtrip(client_and_sandbox):
    client, _ = client_and_sandbox
    nccn_hdrs = login_headers(client, "dulieu.nccn@vico.vn")

    exp_resp = client.get("/api/materials/export.xlsx", headers=nccn_hdrs)
    assert exp_resp.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(exp_resp.content))
    assert "Danh mục Mác vật liệu" in wb.sheetnames
    assert "Chi tiết Hóa học" in wb.sheetnames

    # Nạp file Excel mới có 1 mác mới
    new_wb = openpyxl.Workbook()
    ws = new_wb.active
    ws.title = "Danh mục Mác vật liệu"
    ws.append(
        [
            "Tên Mác Vật Liệu *",
            "Mã Nội Bộ",
            "Bộ Tiêu Chuẩn",
            "Mã Nhóm (1-10)",
            "Phân Nhóm NCCN",
            "Thành Phần Hóa Học",
            "Cơ Tính",
            "Chế Độ Nhiệt Luyện",
            "Ghi Chú Nấu Luyện & Đúc",
        ]
    )
    ws.append(
        [
            "VICO-MN18CR2-XLSX",
            "VICO-XLSX-01",
            "NOI_BO",
            6,
            "Thép Mangan cao",
            "C: 1.05-1.25; Si: 0.4-0.8; Mn: 17.0-19.0; Cr: 1.8-2.3",
            "Độ cứng: ≥200 HB",
            "Tôi nước 1080°C",
            "Đúc hàm nghiền",
        ]
    )
    buf = io.BytesIO()
    new_wb.save(buf)
    buf.seek(0)

    imp_resp = client.post(
        "/api/materials/import-excel",
        files={"file": ("materials.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=nccn_hdrs,
    )
    assert imp_resp.status_code == 200, imp_resp.text
    stats = imp_resp.json()
    assert stats["created_count"] == 1
    assert stats["updated_count"] == 0

    found = client.get(
        "/api/materials",
        params={"only_internal": True, "q": "VICO-MN18CR2-XLSX"},
        headers=nccn_hdrs,
    ).json()
    assert found["total"] == 1
    assert "Mn: 17-19" in found["items"][0]["chem_preview"]
