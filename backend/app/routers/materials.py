from __future__ import annotations

from collections import defaultdict
from datetime import date
import io
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
import openpyxl
from openpyxl.styles import Font, PatternFill
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User
from app.security import get_current_user, require_permission
from app.services.audit import record_audit_log
from app.services.code_generator import strip_vietnamese_accents
from app.services.import_templates import (
    OPTIONAL,
    REQUIRED,
    ColumnGuide,
    DataSheetSpec,
    build_template_workbook,
    xlsx_response,
)
from app.services.materials_service import (
    compare_materials_by_keys,
    delete_internal_material_by_vk,
    get_material_detail_by_vk,
    get_materials_metadata,
    list_materials_for_export,
    match_spectrometer_composition,
    parse_free_text_chem,
    search_materials_catalog,
    sync_from_vico_google_sheet,
    upsert_internal_material,
)

router = APIRouter(prefix="/api/materials", tags=["materials"])

# Bố cục Excel Mác vật liệu — dùng chung cho Export, Import và File mẫu (một nguồn duy nhất)
_MAT_MAIN_SHEET = "Danh mục Mác vật liệu"
_MAT_CHEM_SHEET = "Chi tiết Hóa học"
_MAT_MECH_SHEET = "Chi tiết Cơ tính"
_MAT_MAIN_HEADERS = [
    "VK_KEY",
    "Tên Mác Vật Liệu *",
    "Mã Nội Bộ",
    "Bộ Tiêu Chuẩn",
    "Mã Nhóm (1-10)",
    "Nhóm Vật Liệu",
    "Phân Nhóm NCCN",
    "Thành Phần Hóa Học",
    "Cơ Tính",
    "Chế Độ Nhiệt Luyện",
    "Dạng Phôi / Khuôn Đúc",
    "Ứng Dụng",
    "Ghi Chú Nấu Luyện & Đúc",
    "Số Mã SP QMS",
]
_MAT_MAIN_WIDTHS = [12, 24, 15, 15, 14, 28, 32, 42, 34, 26, 24, 30, 36, 14]
_MAT_CHEM_HEADERS = [
    "VK_KEY",
    "Tên Mác Vật Liệu",
    "Nguyên Tố",
    "Min Chuẩn (%)",
    "Max Chuẩn (%)",
    "Xấp Xỉ (%)",
    "Min Nội Bộ Lò Nấu (%)",
    "Max Nội Bộ Lò Nấu (%)",
    "Ghi Chú",
]
_MAT_CHEM_WIDTHS = [12, 24, 12, 14, 14, 14, 20, 20, 24]
_MAT_MECH_HEADERS = [
    "VK_KEY",
    "Tên Mác Vật Liệu",
    "Quy Cách Mẫu",
    "Re Min (MPa)",
    "Re Max (MPa)",
    "Rm Min (MPa)",
    "Rm Max (MPa)",
    "A Min (%)",
    "KV Min (J)",
    "Độ Cứng",
]
_MAT_MECH_WIDTHS = [12, 24, 20, 14, 14, 14, 14, 12, 12, 18]


class ChemItemIn(BaseModel):
    element: str
    c_min: float | None = None
    c_max: float | None = None
    c_approx: float | None = None
    internal_min: float | None = None
    internal_max: float | None = None
    c_text: str = ""


class MechItemIn(BaseModel):
    dimen: str = ""
    y_min: float | None = None
    y_max: float | None = None
    t_min: float | None = None
    t_max: float | None = None
    e_min: float | None = None
    i_min: float | None = None
    hardness: str = ""


class InternalMaterialWriteIn(BaseModel):
    material: str
    internal_code: str = ""
    standard: str = "NOI_BO"
    country: str = "Tiêu chuẩn Nội bộ VICO"
    grp_code: int = 6
    subgroup: str = ""
    subgroup_desc: str = ""
    comment: str = ""
    application: str = ""
    product_form: str = ""
    heat_treatment: str = ""
    casting_notes: str = ""
    equivalent_vk_key: int | None = None
    crt_num: int | None = None
    chem: list[ChemItemIn] = Field(default_factory=list)
    mech: list[MechItemIn] = Field(default_factory=list)


class SpectrometerMatchRequest(BaseModel):
    elements: dict[str, float]
    tolerance_pct: float = 15.0
    standard: str | None = None
    grp_code: int | None = None
    only_internal: bool = False
    limit: int = 40


def _find_col(norm_headers: list[str], *keywords: str, default: int | None = None) -> int | None:
    for idx, h in enumerate(norm_headers):
        if any(k in h for k in keywords):
            return idx
    return default


def _cell_str(row: tuple[Any, ...], idx: int | None) -> str:
    if idx is None or idx >= len(row) or row[idx] is None:
        return ""
    return str(row[idx]).strip()


def _cell_float(row: tuple[Any, ...], idx: int | None) -> float | None:
    s = _cell_str(row, idx).replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _cell_int(row: tuple[Any, ...], idx: int | None) -> int | None:
    s = _cell_str(row, idx)
    if not s:
        return None
    try:
        return int(float(s))
    except ValueError:
        return None


@router.get("/meta")
def read_materials_metadata(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    return get_materials_metadata(db)


@router.get("")
def list_materials(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    q: str = Query("", description="Từ khóa tìm kiếm tên mác, mã nội bộ, phân nhóm"),
    standard: str = Query("", description="Bộ tiêu chuẩn (VD: NOI_BO, JIS, ASTM...)"),
    grp_code: int | None = Query(None, description="Mã nhóm vật liệu 1..10"),
    only_internal: bool = Query(False, description="Chỉ lấy danh mục Mác nội bộ VICO"),
    internal_subgroup: str = Query("", description="Phân nhóm NCCN nội bộ"),
    only_qms_linked: bool = Query(False, description="Chỉ lấy mác đang gắn Sản phẩm QMS"),
    y_min: float | None = Query(None),
    t_min: float | None = Query(None),
    t_max: float | None = Query(None),
    e_min: float | None = Query(None),
    i_min: float | None = Query(None),
    hardness_q: str = Query(""),
    ht_q: str = Query(""),
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=200),
) -> dict[str, Any]:
    return search_materials_catalog(
        db,
        q=q,
        standard=standard,
        grp_code=grp_code,
        only_internal=only_internal,
        internal_subgroup=internal_subgroup,
        only_qms_linked=only_qms_linked,
        y_min=y_min,
        t_min=t_min,
        t_max=t_max,
        e_min=e_min,
        i_min=i_min,
        hardness_q=hardness_q,
        ht_q=ht_q,
        page=page,
        page_size=page_size,
    )


@router.get("/compare")
def compare_materials(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    vk_keys: str = Query(..., description="Danh sách vk_key cách nhau dấu phẩy (tối đa 6 mác)"),
) -> dict[str, Any]:
    keys: list[int] = []
    for raw in vk_keys.split(","):
        s = raw.strip()
        if not s:
            continue
        try:
            v = int(s)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Mã vk_key không hợp lệ: {s}") from exc
        if v not in keys:
            keys.append(v)
    if not keys:
        raise HTTPException(status_code=400, detail="Vui lòng chọn ít nhất 1 mác vật liệu để so sánh.")
    return compare_materials_by_keys(db, keys[:6])


@router.get("/export.xlsx")
def export_materials_excel(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    vk_keys: str = Query("", description="Tùy chọn: danh sách vk_key xuất riêng; rỗng = toàn bộ Mác Nội bộ VICO"),
) -> Response:
    parsed_keys: list[int] | None = None
    if vk_keys.strip():
        parsed_keys = []
        for part in vk_keys.split(","):
            s = part.strip()
            if s:
                try:
                    parsed_keys.append(int(s))
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail=f"vk_key không hợp lệ: {s}") from exc

    details = list_materials_for_export(db, parsed_keys)

    wb = openpyxl.Workbook()
    ws_main = wb.active
    ws_main.title = _MAT_MAIN_SHEET
    ws_chem = wb.create_sheet(_MAT_CHEM_SHEET)
    ws_mech = wb.create_sheet(_MAT_MECH_SHEET)

    header_fill = PatternFill(start_color="EEF2FF", end_color="EEF2FF", fill_type="solid")
    header_font = Font(bold=True)

    main_headers = _MAT_MAIN_HEADERS
    chem_headers = _MAT_CHEM_HEADERS
    mech_headers = _MAT_MECH_HEADERS

    main_rows: list[list[Any]] = []
    chem_rows: list[list[Any]] = []
    mech_rows: list[list[Any]] = []

    for d in details:
        vk = d["vk_key"]
        mat_name = d["material"]
        main_rows.append(
            [
                vk,
                mat_name,
                d.get("internal_code") or "",
                d.get("standard") or "NOI_BO",
                d.get("grp_code") or 6,
                d.get("grp_desc_vi") or "",
                d.get("subgroup") or "",
                d.get("chem_preview") or "",
                d.get("mech_preview") or "",
                d.get("heat_treatment") or "",
                d.get("product_form") or "",
                d.get("application") or "",
                d.get("casting_notes") or "",
                d.get("qms_product_count") or 0,
            ]
        )
        for c in d.get("chem") or []:
            chem_rows.append(
                [
                    vk,
                    mat_name,
                    c.get("element") or "",
                    c.get("c_min"),
                    c.get("c_max"),
                    c.get("c_approx"),
                    c.get("internal_min"),
                    c.get("internal_max"),
                    c.get("c_text") or "",
                ]
            )
        for m in d.get("mech") or []:
            mech_rows.append(
                [
                    vk,
                    mat_name,
                    m.get("dimen") or "",
                    m.get("y_min"),
                    m.get("y_max"),
                    m.get("t_min"),
                    m.get("t_max"),
                    m.get("e_min"),
                    m.get("i_min"),
                    m.get("hardness") or "",
                ]
            )

    def _fill_sheet(ws: Any, hdrs: list[str], rows_data: list[list[Any]], widths: list[int]) -> None:
        ws.append(hdrs)
        for col_idx in range(1, len(hdrs) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.font = header_font
            cell.fill = header_fill
        for r in rows_data:
            ws.append(r)
        for idx, w in enumerate(widths, start=1):
            ws.column_dimensions[openpyxl.utils.get_column_letter(idx)].width = w

    _fill_sheet(ws_main, main_headers, main_rows, _MAT_MAIN_WIDTHS)
    _fill_sheet(ws_chem, chem_headers, chem_rows, _MAT_CHEM_WIDTHS)
    _fill_sheet(ws_mech, mech_headers, mech_rows, _MAT_MECH_WIDTHS)

    buf = io.BytesIO()
    wb.save(buf)
    prefix = "Phieu_So_Sanh_Vat_Lieu_VICO" if parsed_keys else "Danh_Muc_Vat_Lieu_Mac_Thep_VICO"
    fname = f"{prefix}_{date.today().isoformat()}.xlsx"
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/template.xlsx")
def download_materials_template(
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    meta = get_materials_metadata(db)
    vk_col = ColumnGuide(
        OPTIONAL,
        "Khóa nội bộ của mác (chỉ có ở file Export). Thêm mác mới thì để TRỐNG; giữ nguyên khi sửa từ file Export.",
        "(để trống)",
    )
    detail_name_col = ColumnGuide(
        REQUIRED,
        "Tên mác — phải viết GIỐNG HỆT cột «Tên Mác Vật Liệu» ở sheet chính (không phân biệt hoa/thường). "
        "Mỗi dòng là 1 chỉ tiêu.",
        "GS-42CrMo4",
    )
    main_spec = DataSheetSpec(
        title=_MAT_MAIN_SHEET,
        headers=_MAT_MAIN_HEADERS,
        widths=_MAT_MAIN_WIDTHS,
        columns=[
            vk_col,
            ColumnGuide(
                REQUIRED,
                "Tên mác vật liệu. Trùng tên (không phân biệt hoa/thường) với mác nội bộ đã có = cập nhật mác đó. "
                "Dòng để trống tên sẽ bị bỏ qua.",
                "GS-42CrMo4",
            ),
            ColumnGuide(OPTIONAL, "Mã nội bộ VICO của mác.", "VICO-42CRMO4"),
            ColumnGuide(OPTIONAL, "Bộ tiêu chuẩn của mác. Để trống = NOI_BO (nội bộ VICO).", "NOI_BO"),
            ColumnGuide(
                OPTIONAL,
                "Mã nhóm vật liệu, số nguyên 1–10 (xem sheet «Mã nhóm vật liệu»). Để trống = 6 (mác mới) "
                "hoặc giữ nguyên (mác đã có).",
                "6",
            ),
            ColumnGuide(OPTIONAL, "Tên nhóm vật liệu — chỉ để đọc, hệ thống tự điền theo Mã nhóm, không cần nhập.", ""),
            ColumnGuide(
                OPTIONAL,
                "Phân nhóm theo NCCN. Để trống = «Mác nội bộ VICO» (mác mới) hoặc giữ nguyên (mác đã có).",
                "Thép hợp kim thấp",
            ),
            ColumnGuide(
                OPTIONAL,
                "Thành phần hóa học dạng chữ: Nguyên tố: min-max, cách nhau bằng dấu chấm phẩy (dùng ≤ / ≥ cho "
                "giới hạn 1 phía). Chỉ dùng khi KHÔNG khai báo ở sheet «Chi tiết Hóa học».",
                "C: 0.38-0.45; Si: ≤0.6; Mn: 0.6-0.9; Cr: 0.9-1.2; Mo: 0.15-0.3",
            ),
            ColumnGuide(
                OPTIONAL,
                "Cơ tính dạng chữ. Chỉ dùng khi KHÔNG khai báo ở sheet «Chi tiết Cơ tính».",
                "Rm ≥ 700 MPa; Độ cứng: 210-250 HB",
            ),
            ColumnGuide(OPTIONAL, "Chế độ nhiệt luyện.", "Tôi 860°C + Ram 600°C"),
            ColumnGuide(OPTIONAL, "Dạng phôi / khuôn đúc.", "Đúc khuôn cát LFC"),
            ColumnGuide(OPTIONAL, "Ứng dụng điển hình.", "Bánh răng, trục chịu tải"),
            ColumnGuide(OPTIONAL, "Ghi chú nấu luyện & đúc.", "Nhiệt độ rót 1560-1590°C"),
            ColumnGuide(OPTIONAL, "Số mã SP đang dùng mác này — chỉ để đọc, hệ thống tự tính, không cần nhập.", ""),
        ],
        text_columns=(2,),
    )
    chem_spec = DataSheetSpec(
        title=_MAT_CHEM_SHEET,
        headers=_MAT_CHEM_HEADERS,
        widths=_MAT_CHEM_WIDTHS,
        columns=[
            vk_col,
            detail_name_col,
            ColumnGuide(REQUIRED, "Ký hiệu nguyên tố hóa học.", "Cr"),
            ColumnGuide(OPTIONAL, "Giới hạn dưới theo tiêu chuẩn (%). Số, dấu phẩy hoặc chấm đều được.", "0.9"),
            ColumnGuide(OPTIONAL, "Giới hạn trên theo tiêu chuẩn (%).", "1.2"),
            ColumnGuide(OPTIONAL, "Giá trị xấp xỉ (%) khi tiêu chuẩn chỉ ghi 1 giá trị.", ""),
            ColumnGuide(OPTIONAL, "Giới hạn dưới nội bộ khi nấu luyện (%), thường hẹp hơn tiêu chuẩn.", "0.95"),
            ColumnGuide(OPTIONAL, "Giới hạn trên nội bộ khi nấu luyện (%).", "1.15"),
            ColumnGuide(OPTIONAL, "Ghi chú cho nguyên tố.", ""),
        ],
        note="Không bắt buộc. Khai báo chi tiết từng nguyên tố; nếu có thì hệ thống dùng sheet này thay cho cột "
        "«Thành Phần Hóa Học» ở sheet chính.",
    )
    mech_spec = DataSheetSpec(
        title=_MAT_MECH_SHEET,
        headers=_MAT_MECH_HEADERS,
        widths=_MAT_MECH_WIDTHS,
        columns=[
            vk_col,
            detail_name_col,
            ColumnGuide(OPTIONAL, "Quy cách / kích thước mẫu thử.", "Mẫu đúc kèm ≤ 100 mm"),
            ColumnGuide(OPTIONAL, "Giới hạn chảy Re tối thiểu (MPa).", "500"),
            ColumnGuide(OPTIONAL, "Giới hạn chảy Re tối đa (MPa).", ""),
            ColumnGuide(OPTIONAL, "Giới hạn bền kéo Rm tối thiểu (MPa).", "700"),
            ColumnGuide(OPTIONAL, "Giới hạn bền kéo Rm tối đa (MPa).", "850"),
            ColumnGuide(OPTIONAL, "Độ giãn dài A tối thiểu (%).", "12"),
            ColumnGuide(OPTIONAL, "Năng lượng va đập KV tối thiểu (J).", "27"),
            ColumnGuide(OPTIONAL, "Độ cứng (ghi kèm đơn vị).", "210-250 HB"),
        ],
        note="Không bắt buộc. Khai báo chi tiết cơ tính; nếu có thì hệ thống dùng sheet này thay cho cột "
        "«Cơ Tính» ở sheet chính.",
    )
    content = build_template_workbook(
        title="Danh mục Mác vật liệu nội bộ VICO",
        notes=[
            "Chỉ nạp/cập nhật được Mác NỘI BỘ VICO. Mác theo tiêu chuẩn quốc tế là dữ liệu tham chiếu, không nhập qua Excel.",
            "Điền mỗi mác 1 dòng ở sheet «Danh mục Mác vật liệu» từ DÒNG 2. Không đổi tên sheet, không đổi tên/thứ tự cột ở dòng 1.",
            "Hai sheet «Chi tiết Hóa học» và «Chi tiết Cơ tính» là tùy chọn — dùng khi cần khai báo chi tiết từng "
            "nguyên tố / chỉ tiêu; nếu không thì ghi gọn dạng chữ ở sheet chính.",
            "Danh mục này được nạp THẲNG vào hệ thống, không có bước xem trước — hãy kiểm tra kỹ rồi mới nạp. "
            "Chỉ nhận file .xlsx.",
        ],
        sheets=[main_spec, chem_spec, mech_spec],
        reference_sheets=[
            (
                "Mã nhóm vật liệu",
                ["Mã nhóm", "Tên nhóm vật liệu"],
                [[g["grp_code"], g["grp_desc_vi"]] for g in meta.get("steel_groups", [])],
                [12, 46],
            )
        ],
    )
    return xlsx_response(content, "Mau_Import_Mac_Vat_Lieu_VICO.xlsx")


@router.post("/import-excel")
async def import_materials_excel(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, int]:
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Tệp Excel trống.")
    try:
        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Không đọc được tệp Excel (.xlsx).") from exc

    ws_main = wb[_MAT_MAIN_SHEET] if _MAT_MAIN_SHEET in wb.sheetnames else wb.active
    main_all = list(ws_main.iter_rows(values_only=True))
    if len(main_all) < 2:
        raise HTTPException(status_code=400, detail="Tệp Excel chưa có dòng dữ liệu.")

    hdrs = [strip_vietnamese_accents(str(h or "")).lower().strip() for h in main_all[0]]
    c_vk = _find_col(hdrs, "vk_key", "vk key")
    c_mat = _find_col(hdrs, "ten mac", "mac vat lieu", "mac thep", "ma vat lieu", "material", default=1 if c_vk is not None else 0)
    c_icode = _find_col(hdrs, "ma noi bo", "internal_code")
    c_std = _find_col(hdrs, "bo tieu chuan", "tieu chuan", "standard")
    c_grp = _find_col(hdrs, "ma nhom", "grp_code")
    c_sub = _find_col(hdrs, "phan nhom", "subgroup")
    c_chem_txt = _find_col(hdrs, "thanh phan hoa hoc", "hoa hoc", "tphh")
    c_mech_txt = _find_col(hdrs, "co tinh")
    c_ht = _find_col(hdrs, "nhiet luyen")
    c_form = _find_col(hdrs, "dang phoi", "khuon duc")
    c_app = _find_col(hdrs, "ung dung")
    c_cast = _find_col(hdrs, "ghi chu", "nau luyen")

    # Đọc tùy chọn sheet Chi tiết Hóa học và Chi tiết Cơ tính nếu có
    chem_by_mat_upper: dict[str, list[dict[str, Any]]] = defaultdict(list)
    if _MAT_CHEM_SHEET in wb.sheetnames:
        c_rows = list(wb[_MAT_CHEM_SHEET].iter_rows(values_only=True))
        if len(c_rows) >= 2:
            ch_hdr = [strip_vietnamese_accents(str(h or "")).lower().strip() for h in c_rows[0]]
            idx_m = _find_col(ch_hdr, "ten mac", "mac vat lieu", default=1)
            idx_el = _find_col(ch_hdr, "nguyen to", "element", default=2)
            idx_min = _find_col(ch_hdr, "min chuan", default=3)
            idx_max = _find_col(ch_hdr, "max chuan", default=4)
            idx_apr = _find_col(ch_hdr, "xap xi", default=5)
            idx_imin = _find_col(ch_hdr, "min noi bo", default=6)
            idx_imax = _find_col(ch_hdr, "max noi bo", default=7)
            idx_txt = _find_col(ch_hdr, "ghi chu", default=8)
            for r in c_rows[1:]:
                m_up = _cell_str(r, idx_m).upper()
                el = _cell_str(r, idx_el)
                if m_up and el:
                    chem_by_mat_upper[m_up].append(
                        {
                            "element": el,
                            "c_min": _cell_float(r, idx_min),
                            "c_max": _cell_float(r, idx_max),
                            "c_approx": _cell_float(r, idx_apr),
                            "internal_min": _cell_float(r, idx_imin),
                            "internal_max": _cell_float(r, idx_imax),
                            "c_text": _cell_str(r, idx_txt),
                        }
                    )

    mech_by_mat_upper: dict[str, list[dict[str, Any]]] = defaultdict(list)
    if _MAT_MECH_SHEET in wb.sheetnames:
        m_rows = list(wb[_MAT_MECH_SHEET].iter_rows(values_only=True))
        if len(m_rows) >= 2:
            mh_hdr = [strip_vietnamese_accents(str(h or "")).lower().strip() for h in m_rows[0]]
            idx_m = _find_col(mh_hdr, "ten mac", "mac vat lieu", default=1)
            idx_dim = _find_col(mh_hdr, "quy cach", default=2)
            idx_ymin = _find_col(mh_hdr, "re min", default=3)
            idx_ymax = _find_col(mh_hdr, "re max", default=4)
            idx_tmin = _find_col(mh_hdr, "rm min", default=5)
            idx_tmax = _find_col(mh_hdr, "rm max", default=6)
            idx_emin = _find_col(mh_hdr, "a min", default=7)
            idx_imin = _find_col(mh_hdr, "kv min", default=8)
            idx_hard = _find_col(mh_hdr, "do cung", default=9)
            for r in m_rows[1:]:
                m_up = _cell_str(r, idx_m).upper()
                if m_up:
                    mech_by_mat_upper[m_up].append(
                        {
                            "dimen": _cell_str(r, idx_dim),
                            "y_min": _cell_float(r, idx_ymin),
                            "y_max": _cell_float(r, idx_ymax),
                            "t_min": _cell_float(r, idx_tmin),
                            "t_max": _cell_float(r, idx_tmax),
                            "e_min": _cell_float(r, idx_emin),
                            "i_min": _cell_float(r, idx_imin),
                            "hardness": _cell_str(r, idx_hard),
                        }
                    )

    existing_details = list_materials_for_export(db, None)
    by_vk = {d["vk_key"]: d for d in existing_details}
    by_upper = {d["material"].strip().upper(): d for d in existing_details}

    created_count = 0
    updated_count = 0

    for r in main_all[1:]:
        if not r or all(c is None or str(c).strip() == "" for c in r):
            continue
        mat_name = _cell_str(r, c_mat)
        if not mat_name:
            continue

        row_vk = _cell_int(r, c_vk)
        existing = by_vk.get(row_vk) if (row_vk and row_vk in by_vk) else by_upper.get(mat_name.upper())

        icode = _cell_str(r, c_icode)
        std = _cell_str(r, c_std) or "NOI_BO"
        grp = _cell_int(r, c_grp) or (existing["grp_code"] if existing else 6)
        subgroup = _cell_str(r, c_sub)
        chem_txt = _cell_str(r, c_chem_txt)
        mech_txt = _cell_str(r, c_mech_txt)
        ht = _cell_str(r, c_ht)
        form = _cell_str(r, c_form)
        app = _cell_str(r, c_app)
        cast_note = _cell_str(r, c_cast)

        mat_up = mat_name.upper()
        if mat_up in chem_by_mat_upper:
            chem_payload = chem_by_mat_upper[mat_up]
        elif existing and chem_txt == (existing.get("chem_preview") or ""):
            chem_payload = existing.get("chem") or []
        elif chem_txt:
            chem_payload = parse_free_text_chem(chem_txt)
        else:
            chem_payload = existing.get("chem") or [] if existing else []

        if mat_up in mech_by_mat_upper:
            mech_payload = mech_by_mat_upper[mat_up]
        elif existing and mech_txt == (existing.get("mech_preview") or ""):
            mech_payload = existing.get("mech") or []
        elif mech_txt:
            mech_payload = [{"dimen": "Theo Excel", "hardness": mech_txt}]
        else:
            mech_payload = existing.get("mech") or [] if existing else []

        payload = {
            "material": mat_name,
            "internal_code": icode or (existing.get("internal_code") or "" if existing else ""),
            "standard": std,
            "grp_code": grp,
            "subgroup": subgroup or (existing.get("subgroup") or "" if existing else "Mác nội bộ VICO"),
            "heat_treatment": ht,
            "product_form": form,
            "application": app,
            "casting_notes": cast_note,
            "chem": chem_payload,
            "mech": mech_payload,
        }

        if existing is None:
            saved = upsert_internal_material(db, vk_key=None, payload=payload, actor_email=actor.email)
            by_vk[saved["vk_key"]] = saved
            by_upper[mat_up] = saved
            created_count += 1
        else:
            # Chỉ ghi nhận cập nhật nếu dữ liệu có thay đổi so với hiện trạng
            changed = (
                existing["material"] != payload["material"]
                or (existing.get("internal_code") or "") != payload["internal_code"]
                or (existing.get("standard") or "NOI_BO") != payload["standard"]
                or int(existing.get("grp_code") or 6) != int(payload["grp_code"])
                or (existing.get("subgroup") or "") != payload["subgroup"]
                or (existing.get("heat_treatment") or "") != payload["heat_treatment"]
                or (existing.get("product_form") or "") != payload["product_form"]
                or (existing.get("application") or "") != payload["application"]
                or (existing.get("casting_notes") or "") != payload["casting_notes"]
                or len(existing.get("chem") or []) != len(chem_payload)
                or len(existing.get("mech") or []) != len(mech_payload)
            )
            if not changed:
                for old_c, new_c in zip(existing.get("chem") or [], chem_payload):
                    if (
                        old_c.get("element") != new_c.get("element")
                        or old_c.get("c_min") != new_c.get("c_min")
                        or old_c.get("c_max") != new_c.get("c_max")
                        or old_c.get("internal_min") != new_c.get("internal_min")
                        or old_c.get("internal_max") != new_c.get("internal_max")
                    ):
                        changed = True
                        break
            if changed:
                saved = upsert_internal_material(
                    db, vk_key=existing["vk_key"], payload=payload, actor_email=actor.email
                )
                by_vk[saved["vk_key"]] = saved
                by_upper[mat_up] = saved
                updated_count += 1

    record_audit_log(
        db,
        entity_type="MATERIAL_EXCEL_IMPORT",
        entity_id="materials",
        action="IMPORT_EXCEL",
        actor=actor,
        after_json={"created_count": created_count, "updated_count": updated_count},
    )
    db.commit()
    return {"created_count": created_count, "updated_count": updated_count}


@router.post("/spectrometer-match")
def match_spectrometer(
    req: SpectrometerMatchRequest,
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    return match_spectrometer_composition(
        db,
        elements=req.elements,
        tolerance_pct=req.tolerance_pct,
        standard=req.standard,
        grp_code=req.grp_code,
        only_internal=req.only_internal,
        limit=req.limit,
    )


@router.post("/sync-google-sheet")
def sync_materials_from_gsheet(
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    stats = sync_from_vico_google_sheet(db, actor_email=actor.email)
    record_audit_log(
        db,
        entity_type="MATERIAL_GSHEET_SYNC",
        entity_id="NCCN-Vat_lieu-Mac_thep",
        action="SYNC_GSHEET",
        actor=actor,
        after_json=stats,
    )
    db.commit()
    return {
        **stats,
        "message": (
            f"Đã đồng bộ {stats['sheet_rows']} dòng từ Google Sheet 'NCCN-Vật liệu - Mác thép': "
            f"thêm mới {stats['created_count']} mác, cập nhật {stats['updated_count']} mác."
        ),
    }


@router.post("/internal", status_code=status.HTTP_201_CREATED)
def create_internal_material(
    body: InternalMaterialWriteIn,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    detail = upsert_internal_material(
        db,
        vk_key=None,
        payload=body.model_dump(),
        actor_email=actor.email,
    )
    record_audit_log(
        db,
        entity_type="MATERIAL_GRADE",
        entity_id=detail["vk_key"],
        action="CREATE",
        actor=actor,
        after_json={"vk_key": detail["vk_key"], "material": detail["material"]},
    )
    db.commit()
    return detail


@router.patch("/internal/{vk_key}")
def update_internal_material(
    vk_key: int,
    body: InternalMaterialWriteIn,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    before = get_material_detail_by_vk(db, vk_key)
    detail = upsert_internal_material(
        db,
        vk_key=vk_key,
        payload=body.model_dump(),
        actor_email=actor.email,
    )
    record_audit_log(
        db,
        entity_type="MATERIAL_GRADE",
        entity_id=vk_key,
        action="UPDATE",
        actor=actor,
        before_json={"material": before["material"], "subgroup": before.get("subgroup")},
        after_json={"material": detail["material"], "subgroup": detail.get("subgroup")},
    )
    db.commit()
    return detail


@router.delete("/internal/{vk_key}")
def remove_internal_material(
    vk_key: int,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    removed = delete_internal_material_by_vk(db, vk_key=vk_key, actor_email=actor.email)
    record_audit_log(
        db,
        entity_type="MATERIAL_GRADE",
        entity_id=vk_key,
        action="DELETE",
        actor=actor,
        before_json={"vk_key": vk_key, "material": removed["material"]},
    )
    db.commit()
    return {"status": "deleted", "vk_key": vk_key, "material": removed["material"]}


@router.get("/{vk_key}")
def read_material_detail(
    vk_key: int,
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    return get_material_detail_by_vk(db, vk_key)
