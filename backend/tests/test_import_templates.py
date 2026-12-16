"""File mẫu (template) cho mọi chức năng Import: tải về -> điền -> nạp lại phải chạy được."""

from __future__ import annotations

import io

import openpyxl
import pytest

from app.services.casting_plan_importer import CASTING_PLAN_HEADER_ROW, CASTING_PLAN_HEADERS
from app.services.import_templates import (
    GUIDE_SHEET_NAME,
    REQUIRED,
    ColumnGuide,
    DataSheetSpec,
    build_template_workbook,
)
from tests.conftest import login_headers

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _load(resp) -> openpyxl.Workbook:
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"] == XLSX
    assert "attachment;" in resp.headers["content-disposition"]
    return openpyxl.load_workbook(io.BytesIO(resp.content))


def _row_values(ws, row: int) -> list:
    return [ws.cell(row=row, column=c).value for c in range(1, ws.max_column + 1)]


def _to_bytes(wb: openpyxl.Workbook) -> bytes:
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# 1. Kế hoạch đúc BM.KHVT.01.11 (Vận hành Bãi rót LFC)
# ---------------------------------------------------------------------------
def test_casting_plan_template_download_fill_preview_and_commit(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    duc1 = login_headers(client, "duc1@vico.vn")

    resp = client.get("/api/lfc/plans/template.xlsx", headers=duc1)
    wb = _load(resp)
    assert "Mau_Ke_Hoach_Duc_BM_KHVT_01_11.xlsx" in resp.headers["content-disposition"]
    assert wb.sheetnames[0] == "Ke Hoach Duc"
    assert GUIDE_SHEET_NAME in wb.sheetnames
    ws = wb["Ke Hoach Duc"]
    header = [ws.cell(row=CASTING_PLAN_HEADER_ROW, column=c).value for c in range(1, 13)]
    assert header == CASTING_PLAN_HEADERS
    # File mẫu không chứa dòng dữ liệu nào (tránh nạp nhầm dòng ví dụ)
    assert all(v is None for v in _row_values(ws, CASTING_PLAN_HEADER_ROW + 1))

    # Nạp nguyên file mẫu trống: đọc được, 0 dòng, sheet Hướng dẫn không lọt vào danh sách Sheet ngày
    empty_pv = client.post(
        "/api/lfc/plans/preview",
        headers=duc1,
        files={"file": ("mau.xlsx", resp.content, XLSX)},
    )
    assert empty_pv.status_code == 200, empty_pv.text
    assert empty_pv.json()["total_rows"] == 0
    assert empty_pv.json()["sheet_names"] == ["Ke Hoach Duc"]

    # Người dùng điền ngày + 4 dòng theo đúng hướng dẫn
    ws["A2"] = "Đơn vị thực hiện: PX Đúc 1    Ngày 16 tháng 12 năm 2026"
    rows = [
        [1, "ALKTOP 1130H", "WW", "SCW480", 18.5, 74, 96, "24x4", 1776, None, "Mẻ 01", ""],
        [2, "ISHIZUE 457-1150\nS/N: 261201-261208", "WW", "SCW480", 72, 72, 8, "8x1", 576, None, "Mẻ 02", ""],
        [3, "Tấm lót L-CR bản vẽ 01", "CR", "GS-42CrMo4", 45, 45, 3, "3hx1", 135, None, "Mẻ 03", ""],
        [4, "Mẫu thử: SCW480 kéo uốn", "WW", "SCW480", 4.5, 4.5, 2, "2x1", 9, None, "Mẻ 02", ""],
    ]
    for offset, row in enumerate(rows, start=1):
        for col, val in enumerate(row, start=1):
            ws.cell(row=CASTING_PLAN_HEADER_ROW + offset, column=col, value=val)

    pv_resp = client.post(
        "/api/lfc/plans/preview",
        headers=duc1,
        files={"file": ("KH_Duc_16-12.xlsx", _to_bytes(wb), XLSX)},
    )
    assert pv_resp.status_code == 200, pv_resp.text
    pv = pv_resp.json()
    assert pv["detected_date"] == "2026-12-16"
    assert pv["total_rows"] == 4
    assert pv["lfc_rows"] == 3
    assert pv["alfaset_rows"] == 1
    by_line = {r["line_no"]: r for r in pv["rows"]}
    assert by_line[1]["planned_clusters"] == 24 and by_line[1]["pcs_per_cluster"] == 4
    assert by_line[2]["product_name_clean"] == "ISHIZUE 457-1150"
    assert by_line[2]["serial_range_text"] == "S/N: 261201-261208"
    assert by_line[3]["process_type"] == "ALFASET"
    assert by_line[4]["is_test_sample"] is True

    commit = client.post(
        "/api/lfc/plans/commit",
        headers=duc1,
        json={
            "plan_date": pv["detected_date"],
            "shift_code": "DUC1_CA_DEM",
            "source_filename": "KH_Duc_16-12.xlsx",
            "sheet_name": pv["sheet_name"],
            "rows": pv["rows"],
        },
    )
    assert commit.status_code == 201, commit.text
    assert len(commit.json()["items"]) == 4


def test_casting_plan_template_requires_operate_permission(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    resp = client.get(
        "/api/lfc/plans/template.xlsx", headers=login_headers(client, "hoanthien@vico.vn")
    )
    assert resp.status_code == 403


# ---------------------------------------------------------------------------
# 2. Danh mục NCCN, Sản phẩm, Mác vật liệu
# ---------------------------------------------------------------------------
CATALOG_CASES = [
    ("/api/catalog/factories", "Mau_Import_Nha_May_VICO.xlsx", ["NM_MAU", "Nhà máy mẫu", "Tuyến thử"]),
    (
        "/api/catalog/workshops",
        "Mau_Import_Phan_Xuong_VICO.xlsx",
        [15, "PX_MAU", "PX mẫu", "MAIN", "Có", "BM.KTCN.04.03", "Sơn phủ"],
    ),
    (
        "/api/catalog/shifts",
        "Mau_Import_Ca_Lam_Viec_VICO.xlsx",
        ["CA_MAU", "Ca mẫu", "", "18:00", "22:00", "Không"],
    ),
    (
        "/api/catalog/customers",
        "Mau_Import_Khach_Hang_VICO.xlsx",
        ["MAU", "Khách mẫu", "ENTERPRISE", "Khach Mau", ""],
    ),
    ("/api/catalog/product-groups", "Mau_Import_Nhom_SP_VICO.xlsx", ["ZQ", "Nhóm mẫu ZQ", "", "Mô tả"]),
    ("/api/catalog/product-families", "Mau_Import_Ho_San_Pham_VICO.xlsx", ["HO_MAU", "Họ mẫu", 9, ""]),
    (
        "/api/catalog/defect-types",
        "Mau_Import_Loai_Loi_VICO.xlsx",
        ["LOI_MAU", "Lỗi mẫu", "Bề mặt", "Không", "Loi mau", ""],
    ),
    (
        "/api/products",
        "Mau_Import_San_Pham_VICO.xlsx",
        ["", "WW", "Win-Win", "IS", "", "ISHIZUE MAU 01", "SCW480", 50, "Win-Win/Sản phẩm/ISHIZUE MAU 01", "Đang SX"],
    ),
    (
        "/api/materials",
        "Mau_Import_Mac_Vat_Lieu_VICO.xlsx",
        ["", "VICO-MAU-XLSX", "VM-01", "NOI_BO", 6, "", "Thép thử", "C: 0.3-0.4", "", "", "", "", "", ""],
    ),
]


@pytest.mark.parametrize(("base", "filename", "row"), CATALOG_CASES, ids=lambda v: str(v)[:40])
def test_catalog_template_matches_export_and_imports(client_and_sandbox, base, filename, row) -> None:
    client, _ = client_and_sandbox
    nccn = login_headers(client, "dulieu.nccn@vico.vn")

    resp = client.get(f"{base}/template.xlsx", headers=nccn)
    wb = _load(resp)
    assert filename in resp.headers["content-disposition"]

    # Sheet dữ liệu đứng đầu, có đúng các cột như file Export và không có dòng dữ liệu
    export_wb = _load(client.get(f"{base}/export.xlsx", headers=nccn))
    ws = wb.worksheets[0]
    assert ws.title == export_wb.worksheets[0].title
    assert _row_values(ws, 1) == _row_values(export_wb.worksheets[0], 1)
    assert all(v is None for v in _row_values(ws, 2))

    guide = wb[GUIDE_SHEET_NAME]
    guide_text = " ".join(
        str(c.value) for r in guide.iter_rows() for c in r if c.value is not None
    )
    for header in _row_values(ws, 1):
        assert header in guide_text, f"Thiếu hướng dẫn cho cột '{header}'"

    # Điền 1 dòng vào file mẫu và nạp lại -> thêm mới đúng 1 dòng
    for col, val in enumerate(row, start=1):
        ws.cell(row=2, column=col, value=val)
    imp = client.post(
        f"{base}/import-excel",
        headers=nccn,
        files={"file": ("filled.xlsx", _to_bytes(wb), XLSX)},
    )
    assert imp.status_code == 200, imp.text
    assert imp.json()["created_count"] == 1


def test_product_template_has_reference_sheets_from_real_data(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    wb = _load(
        client.get("/api/products/template.xlsx", headers=login_headers(client, "dulieu.nccn@vico.vn"))
    )
    assert wb.sheetnames == [
        "Danh mục Sản phẩm",
        GUIDE_SHEET_NAME,
        "Mã Khách hàng",
        "Mã Nhóm SP",
        "Mã Họ SP",
    ]
    cust_codes = {r[0] for r in wb["Mã Khách hàng"].iter_rows(min_row=2, values_only=True)}
    assert "WW" in cust_codes
    group_codes = {r[0] for r in wb["Mã Nhóm SP"].iter_rows(min_row=2, values_only=True)}
    assert "IS" in group_codes


def test_material_template_detail_sheets_are_imported(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    nccn = login_headers(client, "dulieu.nccn@vico.vn")
    wb = _load(client.get("/api/materials/template.xlsx", headers=nccn))
    assert wb.sheetnames[:4] == [
        "Danh mục Mác vật liệu",
        "Chi tiết Hóa học",
        "Chi tiết Cơ tính",
        GUIDE_SHEET_NAME,
    ]
    wb["Danh mục Mác vật liệu"].append(["", "VICO-MAU-CHITIET", "", "", 6])
    wb["Chi tiết Hóa học"].append(["", "vico-mau-chitiet", "Cr", 0.9, 1.2, None, 0.95, 1.15, ""])
    wb["Chi tiết Cơ tính"].append(["", "VICO-MAU-CHITIET", "Mẫu đúc kèm", 500, None, 700, 850, 12, 27, "210-250 HB"])
    imp = client.post(
        "/api/materials/import-excel",
        headers=nccn,
        files={"file": ("mac.xlsx", _to_bytes(wb), XLSX)},
    )
    assert imp.status_code == 200, imp.text
    assert imp.json()["created_count"] == 1
    found = client.get(
        "/api/materials", params={"only_internal": True, "q": "VICO-MAU-CHITIET"}, headers=nccn
    ).json()
    assert found["total"] == 1
    assert "Cr" in found["items"][0]["chem_preview"]


@pytest.mark.parametrize("base", [c[0] for c in CATALOG_CASES])
def test_catalog_templates_require_manage_permission(client_and_sandbox, base) -> None:
    client, _ = client_and_sandbox
    resp = client.get(f"{base}/template.xlsx", headers=login_headers(client, "kscl@vico.vn"))
    assert resp.status_code == 403


def test_template_builder_rejects_column_guide_mismatch() -> None:
    spec = DataSheetSpec(
        title="X",
        headers=["A *", "B"],
        widths=[10, 10],
        columns=[ColumnGuide(REQUIRED, "chỉ 1 dòng hướng dẫn cho 2 cột")],
    )
    with pytest.raises(ValueError):
        build_template_workbook(title="X", notes=[], sheets=[spec])
