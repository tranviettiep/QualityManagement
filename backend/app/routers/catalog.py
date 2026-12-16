from datetime import date, datetime
import io
from typing import Annotated, Any, NamedTuple

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
import openpyxl
from openpyxl.styles import Font, PatternFill
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import (
    Customer,
    DailyReport,
    DefectLocation,
    DefectTicket,
    DefectType,
    Factory,
    KaizenProject,
    Product,
    ProductFamily,
    ProductGroup,
    ReportDefectRow,
    Shift,
    User,
    WorkshopUnit,
)
from app.schemas import (
    CustomerCreate,
    CustomerOut,
    CustomerUpdate,
    DefectLocationCreate,
    DefectLocationOut,
    DefectTypeCreate,
    DefectTypeOut,
    DefectTypeUpdate,
    FactoryCreate,
    FactoryOut,
    FactoryUpdate,
    ProductFamilyCreate,
    ProductFamilyOut,
    ProductFamilyUpdate,
    ProductGroupCreate,
    ProductGroupOut,
    ProductGroupUpdate,
    ResolvedShiftOut,
    ShiftCreate,
    ShiftOut,
    ShiftUpdate,
    WorkshopFlagUpdate,
    WorkshopUnitCreate,
    WorkshopUnitOut,
)
from app.security import get_current_user, require_permission
from app.services.audit import record_audit_log
from app.services.code_generator import (
    normalize_customer_code,
    normalize_group_code,
    strip_vietnamese_accents,
    suggest_individual_customer_code,
)
from app.services.import_templates import (
    CONDITIONAL,
    OPTIONAL,
    REQUIRED,
    ColumnGuide,
    DataSheetSpec,
    ReferenceSheet,
    build_template_workbook,
    xlsx_response,
)
from app.services.shift_resolver import build_shift_info_for_date, resolve_shift_for_workshop

router = APIRouter(prefix="/api/catalog", tags=["catalog"])


# ==============================================================================
# Shared Excel Helpers
# ==============================================================================
def _build_xlsx_response(
    *,
    sheet_title: str,
    headers: list[str],
    rows: list[list[Any]],
    widths: list[int],
    filename_prefix: str,
    extra_sheets: list[tuple[str, list[str], list[list[Any]], list[int]]] | None = None,
) -> Response:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = sheet_title

    header_fill = PatternFill(start_color="EEF2FF", end_color="EEF2FF", fill_type="solid")
    header_font = Font(bold=True)

    def _populate_sheet(sheet: Any, hdrs: list[str], data_rows: list[list[Any]], col_widths: list[int]) -> None:
        sheet.append(hdrs)
        for col_idx in range(1, len(hdrs) + 1):
            c = sheet.cell(row=1, column=col_idx)
            c.font = header_font
            c.fill = header_fill
        for r in data_rows:
            sheet.append(r)
        for idx, w in enumerate(col_widths, start=1):
            sheet.column_dimensions[openpyxl.utils.get_column_letter(idx)].width = w

    _populate_sheet(ws, headers, rows, widths)
    for ex_title, ex_hdrs, ex_rows, ex_widths in extra_sheets or []:
        ex_ws = wb.create_sheet(ex_title)
        _populate_sheet(ex_ws, ex_hdrs, ex_rows, ex_widths)

    buf = io.BytesIO()
    wb.save(buf)
    fname = f"{filename_prefix}_{date.today().isoformat()}.xlsx"
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


async def _read_xlsx_rows(file: UploadFile) -> tuple[list[str], list[tuple[int, tuple[Any, ...]]]]:
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Tệp Excel trống.")
    try:
        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Không đọc được tệp Excel (.xlsx).") from exc

    ws = wb.active
    all_rows = list(ws.iter_rows(values_only=True))
    if len(all_rows) < 2:
        raise HTTPException(status_code=400, detail="Tệp Excel chưa có dòng dữ liệu.")

    norm_headers = [strip_vietnamese_accents(str(h or "")).lower().strip() for h in all_rows[0]]
    non_empty: list[tuple[int, tuple[Any, ...]]] = []
    for row_num, r in enumerate(all_rows[1:], start=2):
        if r and not all(c is None or str(c).strip() == "" for c in r):
            non_empty.append((row_num, r))
    if not non_empty:
        raise HTTPException(status_code=400, detail="Tệp Excel chưa có dòng dữ liệu hợp lệ.")
    return norm_headers, non_empty


def _find_col(norm_headers: list[str], *keywords: str, default: int | None = None) -> int | None:
    for idx, h in enumerate(norm_headers):
        if any(k in h for k in keywords):
            return idx
    return default


def _cell_str(row: tuple[Any, ...], idx: int | None) -> str:
    if idx is None or idx >= len(row) or row[idx] is None:
        return ""
    return str(row[idx]).strip()


def _parse_bool_vn(val: str, default: bool = False) -> bool:
    s = strip_vietnamese_accents(val).lower().strip()
    if not s:
        return default
    if any(k in s for k in ("co", "yes", "true", "1", "bat", "gop", "qua dem")):
        return True
    if any(k in s for k in ("khong", "no", "false", "0", "tat")):
        return False
    return default


def _raise_if_excel_errors(db: Session, errors: list[str]) -> None:
    if errors:
        db.rollback()
        preview = "\n".join(errors[:8])
        more = f"\n... và {len(errors) - 8} lỗi khác." if len(errors) > 8 else ""
        raise HTTPException(status_code=400, detail=f"Lỗi dữ liệu Excel:\n{preview}{more}")


# ==============================================================================
# Bố cục cột Excel của từng danh mục — DÙNG CHUNG cho Export và File mẫu Import
# (một nguồn duy nhất để file mẫu không bao giờ lệch so với file xuất / bộ đọc import)
# ==============================================================================
class _Layout(NamedTuple):
    sheet_title: str
    headers: list[str]
    widths: list[int]


_FACTORY_LAYOUT = _Layout(
    "Danh mục Nhà máy",
    ["Mã Nhà máy *", "Tên Nhà máy *", "Mô tả tuyến công nghệ"],
    [18, 34, 54],
)
_WORKSHOP_LAYOUT = _Layout(
    "Danh mục Phân xưởng",
    [
        "TT",
        "Mã Phân xưởng *",
        "Tên Phân xưởng / Đơn vị *",
        "Mã Nhà máy *",
        "Có báo cáo ngày (Có/Không)",
        "Biểu mẫu áp dụng (BM.KTCN.04.02 / BM.KTCN.04.03)",
        "Ghi chú tuyến công nghệ",
    ],
    [8, 22, 32, 16, 24, 34, 48],
)
_SHIFT_LAYOUT = _Layout(
    "Danh mục Ca làm việc",
    [
        "Mã Ca *",
        "Tên Ca làm việc *",
        "Mã Phân xưởng (Để trống = Dùng chung)",
        "Giờ bắt đầu (HH:MM) *",
        "Giờ kết thúc (HH:MM) *",
        "Ca qua đêm (Có/Không)",
    ],
    [20, 32, 34, 22, 22, 22],
)
_CUSTOMER_LAYOUT = _Layout(
    "Danh mục Khách hàng",
    [
        "Mã Khách hàng (Khách lẻ để trống = Tự sinh)",
        "Tên Khách hàng *",
        "Phân loại (ENTERPRISE / INDIVIDUAL)",
        "Tên gọi cũ Excel (cách dấu phẩy)",
        "Ghi chú",
    ],
    [34, 36, 30, 34, 30],
)
_PRODUCT_GROUP_LAYOUT = _Layout(
    "Danh mục Nhóm SP",
    ["Mã Nhóm SP (1-2 ký tự) *", "Tên Nhóm SP *", "Mã Họ SP mặc định", "Mô tả"],
    [24, 34, 24, 46],
)
_PRODUCT_FAMILY_LAYOUT = _Layout(
    "Danh mục Họ sản phẩm",
    ["Mã Họ SP *", "Tên Họ sản phẩm *", "Thứ tự hiển thị", "Mô tả"],
    [26, 34, 16, 52],
)
_DEFECT_TYPE_LAYOUT = _Layout(
    "Danh mục Loại lỗi chung",
    [
        "Mã Loại lỗi *",
        "Tên Loại lỗi chuẩn *",
        "Nhóm phân loại",
        "Tiêu chí gộp (Có/Không)",
        "Tên gọi cũ Excel (cách dấu phẩy)",
        "Mô tả",
    ],
    [22, 38, 24, 22, 34, 34],
)

_YES_NO = ["Có", "Không"]

_CATALOG_IMPORT_NOTES = [
    "Điền dữ liệu từ DÒNG 2 của sheet đầu tiên. Không đổi tên, không xóa, không đổi thứ tự các cột ở dòng 1.",
    "Danh mục này được nạp THẲNG vào hệ thống, không có bước xem trước — hãy kiểm tra kỹ rồi mới nạp.",
    "Mã đã có trong hệ thống → hệ thống CẬP NHẬT dòng đó; mã chưa có → THÊM MỚI. Dòng để trống hoàn toàn sẽ bị bỏ qua.",
    "Chỉ cần 1 dòng sai thì cả file không được nạp; hệ thống báo rõ số dòng lỗi để bạn sửa rồi nạp lại.",
    "Cột có dấu * là bắt buộc. Chỉ nhận file .xlsx.",
]


def _catalog_template_response(
    *,
    filename: str,
    layout: _Layout,
    columns: list[ColumnGuide],
    dropdowns: dict[int, list[str]] | None = None,
    text_columns: tuple[int, ...] = (),
    notes: list[str] | None = None,
    reference_sheets: list[ReferenceSheet] | None = None,
) -> Response:
    content = build_template_workbook(
        title=layout.sheet_title,
        notes=[*_CATALOG_IMPORT_NOTES, *(notes or [])],
        sheets=[
            DataSheetSpec(
                title=layout.sheet_title,
                headers=layout.headers,
                widths=layout.widths,
                columns=columns,
                dropdowns=dropdowns or {},
                text_columns=text_columns,
            )
        ],
        reference_sheets=reference_sheets,
    )
    return xlsx_response(content, filename)


# ==============================================================================
# 1. Nhà máy (Factories)
# ==============================================================================
@router.get("/factories", response_model=list[FactoryOut])
def list_factories(
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[Factory]:
    return list(db.scalars(select(Factory).order_by(Factory.id)).all())


@router.get("/factories/export.xlsx")
def export_factories_excel(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    items = list(db.scalars(select(Factory).order_by(Factory.id)).all())
    return _build_xlsx_response(
        sheet_title=_FACTORY_LAYOUT.sheet_title,
        headers=_FACTORY_LAYOUT.headers,
        rows=[[f.code, f.name, f.description or ""] for f in items],
        widths=_FACTORY_LAYOUT.widths,
        filename_prefix="Danh_Muc_Nha_May_VICO",
    )


@router.get("/factories/template.xlsx")
def download_factories_template(
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
) -> Response:
    return _catalog_template_response(
        filename="Mau_Import_Nha_May_VICO.xlsx",
        layout=_FACTORY_LAYOUT,
        columns=[
            ColumnGuide(
                REQUIRED,
                "Mã định danh nhà máy, viết liền không dấu cách (dấu cách tự đổi thành _, chữ tự viết HOA). "
                "Trùng mã đã có = cập nhật nhà máy đó.",
                "NM_CHINH",
            ),
            ColumnGuide(REQUIRED, "Tên đầy đủ của nhà máy.", "Nhà máy chính"),
            ColumnGuide(OPTIONAL, "Mô tả ngắn tuyến công nghệ của nhà máy.", "Đúc LFC - Gia công - Nhiệt luyện"),
        ],
    )


@router.post("/factories/import-excel")
async def import_factories_excel(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, int]:
    hdrs, rows = await _read_xlsx_rows(file)
    c_code = _find_col(hdrs, "ma nha may", "ma nm", "code", default=0)
    c_name = _find_col(hdrs, "ten nha may", "ten nm", "name", default=1)
    c_desc = _find_col(hdrs, "mo ta", "ghi chu", default=2)

    by_code = {f.code.upper(): f for f in db.scalars(select(Factory)).all()}
    created_count = 0
    updated_count = 0
    errors: list[str] = []

    for row_num, r in rows:
        code = _cell_str(r, c_code).upper().replace(" ", "_")
        name = _cell_str(r, c_name)
        desc = _cell_str(r, c_desc) or None
        if not code or not name:
            errors.append(f"Dòng {row_num}: Thiếu Mã Nhà máy hoặc Tên Nhà máy.")
            continue
        existing = by_code.get(code)
        if existing:
            existing.name = name
            existing.description = desc
            updated_count += 1
        else:
            nf = Factory(code=code, name=name, description=desc, created_by=actor.email)
            db.add(nf)
            db.flush()
            by_code[code] = nf
            created_count += 1

    _raise_if_excel_errors(db, errors)
    record_audit_log(
        db,
        entity_type="FACTORY_EXCEL_IMPORT",
        entity_id="batch",
        action="IMPORT_EXCEL",
        actor=actor,
        after_json={"created_count": created_count, "updated_count": updated_count},
    )
    db.commit()
    return {"created_count": created_count, "updated_count": updated_count}


@router.post("/factories", response_model=FactoryOut, status_code=status.HTTP_201_CREATED)
def create_factory(
    payload: FactoryCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Factory:
    code = payload.code.strip().upper().replace(" ", "_")
    if not code or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Mã Nhà máy và Tên Nhà máy không được để trống.")
    if db.scalar(select(Factory).where(Factory.code == code)):
        raise HTTPException(status_code=409, detail=f"Mã Nhà máy '{code}' đã tồn tại.")
    fac = Factory(
        code=code,
        name=payload.name.strip(),
        description=payload.description.strip() if payload.description else None,
        created_by=actor.email,
    )
    db.add(fac)
    db.flush()
    record_audit_log(
        db,
        entity_type="FACTORY",
        entity_id=fac.code,
        action="CREATE",
        actor=actor,
        after_json={"name": fac.name},
    )
    db.commit()
    db.refresh(fac)
    return fac


@router.patch("/factories/{factory_id}", response_model=FactoryOut)
def update_factory(
    factory_id: int,
    payload: FactoryUpdate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Factory:
    fac = db.get(Factory, factory_id)
    if fac is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Nhà máy.")
    before = {"code": fac.code, "name": fac.name, "description": fac.description}
    if payload.code is not None and payload.code.strip():
        new_code = payload.code.strip().upper().replace(" ", "_")
        if new_code != fac.code and db.scalar(select(Factory).where(Factory.code == new_code)):
            raise HTTPException(status_code=409, detail=f"Mã Nhà máy '{new_code}' đã tồn tại.")
        fac.code = new_code
    if payload.name is not None and payload.name.strip():
        fac.name = payload.name.strip()
    if "description" in payload.model_fields_set:
        fac.description = payload.description.strip() if payload.description else None

    record_audit_log(
        db,
        entity_type="FACTORY",
        entity_id=fac.code,
        action="UPDATE",
        actor=actor,
        before_json=before,
        after_json={"code": fac.code, "name": fac.name, "description": fac.description},
    )
    db.commit()
    db.refresh(fac)
    return fac


@router.delete("/factories/{factory_id}")
def delete_factory(
    factory_id: int,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    fac = db.get(Factory, factory_id)
    if fac is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Nhà máy.")
    ws_cnt = db.scalar(select(func.count(WorkshopUnit.id)).where(WorkshopUnit.factory_id == fac.id)) or 0
    if ws_cnt > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Không thể xóa Nhà máy '{fac.code}' vì đang có {ws_cnt} phân xưởng trực thuộc.",
        )
    code = fac.code
    before = {"code": fac.code, "name": fac.name}
    db.delete(fac)
    record_audit_log(db, entity_type="FACTORY", entity_id=code, action="DELETE", actor=actor, before_json=before)
    db.commit()
    return {"status": "deleted", "code": code}


# ==============================================================================
# 2. Phân xưởng / Đơn vị (Workshops)
# ==============================================================================
@router.get("/workshops", response_model=list[WorkshopUnitOut])
def list_workshops(
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    daily_report_only: bool = False,
) -> list[WorkshopUnit]:
    stmt = select(WorkshopUnit).order_by(WorkshopUnit.sequence_order, WorkshopUnit.id)
    if daily_report_only:
        stmt = stmt.where(WorkshopUnit.has_daily_report.is_(True))
    return list(db.scalars(stmt).all())


@router.get("/workshops/export.xlsx")
def export_workshops_excel(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    facs = {f.id: f for f in db.scalars(select(Factory).order_by(Factory.id)).all()}
    items = list(db.scalars(select(WorkshopUnit).order_by(WorkshopUnit.sequence_order, WorkshopUnit.id)).all())
    return _build_xlsx_response(
        sheet_title=_WORKSHOP_LAYOUT.sheet_title,
        headers=_WORKSHOP_LAYOUT.headers,
        rows=[
            [
                w.sequence_order,
                w.code,
                w.name,
                facs[w.factory_id].code if w.factory_id in facs else "",
                "Có" if w.has_daily_report else "Không",
                w.default_form_code or "",
                w.description or "",
            ]
            for w in items
        ],
        widths=_WORKSHOP_LAYOUT.widths,
        filename_prefix="Danh_Muc_Phan_Xuong_VICO",
        extra_sheets=[
            (
                "Mã Nhà máy",
                ["Mã Nhà máy", "Tên Nhà máy"],
                [[f.code, f.name] for f in facs.values()],
                [18, 36],
            )
        ],
    )


@router.get("/workshops/template.xlsx")
def download_workshops_template(
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    facs = list(db.scalars(select(Factory).order_by(Factory.id)).all())
    return _catalog_template_response(
        filename="Mau_Import_Phan_Xuong_VICO.xlsx",
        layout=_WORKSHOP_LAYOUT,
        columns=[
            ColumnGuide(OPTIONAL, "Thứ tự hiển thị của phân xưởng (số nguyên). Để trống = 1.", "3"),
            ColumnGuide(
                REQUIRED,
                "Mã định danh phân xưởng, viết liền không dấu cách (dấu cách tự đổi thành _, chữ tự viết HOA). "
                "Trùng mã đã có = cập nhật.",
                "PX_DUC_1",
            ),
            ColumnGuide(REQUIRED, "Tên phân xưởng / đơn vị.", "Phân xưởng Đúc 1"),
            ColumnGuide(
                REQUIRED,
                "Mã Nhà máy mà phân xưởng thuộc về — phải là mã đã có (xem sheet «Mã Nhà máy»).",
                "MAIN",
            ),
            ColumnGuide(
                OPTIONAL,
                "Phân xưởng có lập báo cáo ngày hay không. Chọn Có / Không; để trống = Không.",
                "Có",
            ),
            ColumnGuide(
                CONDITIONAL,
                "Biểu mẫu báo cáo ngày áp dụng. Chỉ dùng khi cột trước là Có; để trống thì hệ thống tự gán "
                "(mã có chữ DUC → BM.KTCN.04.02, còn lại → BM.KTCN.04.03). Nếu cột trước là Không thì bỏ qua.",
                "BM.KTCN.04.02",
            ),
            ColumnGuide(OPTIONAL, "Ghi chú tuyến công nghệ của phân xưởng.", "Đúc LFC / Alfaset"),
        ],
        dropdowns={4: _YES_NO, 5: ["BM.KTCN.04.02", "BM.KTCN.04.03"]},
        reference_sheets=[
            ("Mã Nhà máy", ["Mã Nhà máy", "Tên Nhà máy"], [[f.code, f.name] for f in facs], [18, 36])
        ],
    )


@router.post("/workshops/import-excel")
async def import_workshops_excel(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, int]:
    hdrs, rows = await _read_xlsx_rows(file)
    c_seq = _find_col(hdrs, "tt", "thu tu", default=0)
    c_code = _find_col(hdrs, "ma phan xuong", "ma px", default=1)
    c_name = _find_col(hdrs, "ten phan xuong", "ten px", "don vi", default=2)
    c_fac = _find_col(hdrs, "ma nha may", "nha may", default=3)
    c_has = _find_col(hdrs, "bao cao ngay", default=4)
    c_form = _find_col(hdrs, "bieu mau", default=5)
    c_desc = _find_col(hdrs, "ghi chu", "mo ta", default=6)

    fac_by_code = {f.code.upper(): f for f in db.scalars(select(Factory)).all()}
    ws_by_code = {w.code.upper(): w for w in db.scalars(select(WorkshopUnit)).all()}
    created_count = 0
    updated_count = 0
    errors: list[str] = []

    for row_num, r in rows:
        seq_str = _cell_str(r, c_seq)
        code = _cell_str(r, c_code).upper().replace(" ", "_")
        name = _cell_str(r, c_name)
        fac_code = _cell_str(r, c_fac).upper().replace(" ", "_")
        has_rep = _parse_bool_vn(_cell_str(r, c_has), default=False)
        form_code = _cell_str(r, c_form) or None
        desc = _cell_str(r, c_desc) or None

        if not code or not name:
            errors.append(f"Dòng {row_num}: Thiếu Mã Phân xưởng hoặc Tên Phân xưởng.")
            continue
        fac = fac_by_code.get(fac_code)
        if fac is None:
            errors.append(f"Dòng {row_num}: Không tìm thấy Mã Nhà máy '{fac_code}'.")
            continue
        try:
            seq = int(float(seq_str)) if seq_str else 1
        except ValueError:
            errors.append(f"Dòng {row_num}: Thứ tự TT '{seq_str}' không hợp lệ.")
            continue
        if has_rep and not form_code:
            form_code = "BM.KTCN.04.02" if "DUC" in code else "BM.KTCN.04.03"
        if not has_rep:
            form_code = None

        existing = ws_by_code.get(code)
        if existing:
            existing.factory_id = fac.id
            existing.name = name
            existing.sequence_order = seq
            existing.has_daily_report = has_rep
            existing.default_form_code = form_code
            existing.description = desc
            updated_count += 1
        else:
            nw = WorkshopUnit(
                factory_id=fac.id,
                code=code,
                name=name,
                sequence_order=seq,
                has_daily_report=has_rep,
                default_form_code=form_code,
                description=desc,
                created_by=actor.email,
            )
            db.add(nw)
            db.flush()
            ws_by_code[code] = nw
            created_count += 1

    _raise_if_excel_errors(db, errors)
    record_audit_log(
        db,
        entity_type="WORKSHOP_EXCEL_IMPORT",
        entity_id="batch",
        action="IMPORT_EXCEL",
        actor=actor,
        after_json={"created_count": created_count, "updated_count": updated_count},
    )
    db.commit()
    return {"created_count": created_count, "updated_count": updated_count}


@router.post("/workshops", response_model=WorkshopUnitOut, status_code=status.HTTP_201_CREATED)
def create_workshop(
    payload: WorkshopUnitCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> WorkshopUnit:
    if db.get(Factory, payload.factory_id) is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Nhà máy trực thuộc.")
    code = payload.code.strip().upper().replace(" ", "_")
    if not code or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Mã và Tên phân xưởng không được để trống.")
    if db.scalar(select(WorkshopUnit).where(WorkshopUnit.code == code)):
        raise HTTPException(status_code=409, detail=f"Mã phân xưởng '{code}' đã tồn tại.")

    form_code = payload.default_form_code.strip() if payload.default_form_code else None
    if payload.has_daily_report and not form_code:
        form_code = "BM.KTCN.04.02" if "DUC" in code else "BM.KTCN.04.03"
    if not payload.has_daily_report:
        form_code = None

    ws = WorkshopUnit(
        factory_id=payload.factory_id,
        code=code,
        name=payload.name.strip(),
        sequence_order=payload.sequence_order,
        has_daily_report=payload.has_daily_report,
        default_form_code=form_code,
        description=payload.description.strip() if payload.description else None,
        created_by=actor.email,
    )
    db.add(ws)
    db.flush()
    record_audit_log(
        db,
        entity_type="WORKSHOP_UNIT",
        entity_id=ws.code,
        action="CREATE",
        actor=actor,
        after_json={"name": ws.name, "factory_id": ws.factory_id},
    )
    db.commit()
    db.refresh(ws)
    return ws


@router.patch("/workshops/{workshop_id}", response_model=WorkshopUnitOut)
def update_workshop_report_flag(
    workshop_id: int,
    payload: WorkshopFlagUpdate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> WorkshopUnit:
    ws = db.get(WorkshopUnit, workshop_id)
    if ws is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy phân xưởng.")
    before = {
        "code": ws.code,
        "name": ws.name,
        "factory_id": ws.factory_id,
        "sequence_order": ws.sequence_order,
        "has_daily_report": ws.has_daily_report,
        "default_form_code": ws.default_form_code,
    }
    if payload.factory_id is not None:
        if db.get(Factory, payload.factory_id) is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy Nhà máy trực thuộc.")
        ws.factory_id = payload.factory_id
    if payload.code is not None and payload.code.strip():
        new_code = payload.code.strip().upper().replace(" ", "_")
        if new_code != ws.code and db.scalar(select(WorkshopUnit).where(WorkshopUnit.code == new_code)):
            raise HTTPException(status_code=409, detail=f"Mã phân xưởng '{new_code}' đã tồn tại.")
        ws.code = new_code
    if payload.name is not None and payload.name.strip():
        ws.name = payload.name.strip()
    if payload.sequence_order is not None:
        ws.sequence_order = payload.sequence_order
    if payload.has_daily_report is not None:
        ws.has_daily_report = payload.has_daily_report
    if "default_form_code" in payload.model_fields_set:
        ws.default_form_code = payload.default_form_code.strip() if payload.default_form_code else None
    if not ws.has_daily_report:
        ws.default_form_code = None
    elif ws.has_daily_report and not ws.default_form_code:
        ws.default_form_code = "BM.KTCN.04.02" if "DUC" in ws.code else "BM.KTCN.04.03"
    if "description" in payload.model_fields_set:
        ws.description = payload.description.strip() if payload.description else None

    record_audit_log(
        db,
        entity_type="WORKSHOP_UNIT",
        entity_id=ws.code,
        action="UPDATE",
        actor=actor,
        before_json=before,
        after_json={
            "code": ws.code,
            "name": ws.name,
            "has_daily_report": ws.has_daily_report,
            "default_form_code": ws.default_form_code,
        },
    )
    db.commit()
    db.refresh(ws)
    return ws


@router.delete("/workshops/{workshop_id}")
def delete_workshop(
    workshop_id: int,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    ws = db.get(WorkshopUnit, workshop_id)
    if ws is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy phân xưởng.")
    rep_cnt = db.scalar(select(func.count(DailyReport.id)).where(DailyReport.workshop_unit_id == ws.id)) or 0
    if rep_cnt > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Không thể xóa Phân xưởng '{ws.code}' vì đã có {rep_cnt} báo cáo ngày thuộc phân xưởng này.",
        )
    usr_cnt = db.scalar(select(func.count(User.id)).where(User.workshop_unit_id == ws.id)) or 0
    if usr_cnt > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Không thể xóa Phân xưởng '{ws.code}' vì đang có {usr_cnt} tài khoản người dùng gắn vào xưởng.",
        )
    code = ws.code
    before = {"code": ws.code, "name": ws.name}
    db.delete(ws)
    record_audit_log(db, entity_type="WORKSHOP_UNIT", entity_id=code, action="DELETE", actor=actor, before_json=before)
    db.commit()
    return {"status": "deleted", "code": code}


# ==============================================================================
# 3. Ca làm việc & Tự động nhận diện Ca (Shifts)
# ==============================================================================
@router.get("/shifts", response_model=list[ShiftOut])
def list_shifts(
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[Shift]:
    return list(db.scalars(select(Shift).order_by(Shift.id)).all())


@router.get("/shifts/resolve", response_model=ResolvedShiftOut)
def resolve_current_shift_endpoint(
    workshop_code: str,
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    at: datetime | None = Query(default=None, description="ISO timestamp để giả lập giờ mở máy"),
    report_date: date | None = Query(default=None, description="Ngày báo cáo do người dùng tự chọn"),
    shift_code: str | None = Query(default=None, description="Mã ca do người dùng tự chọn"),
) -> ResolvedShiftOut:
    ws = db.scalar(
        select(WorkshopUnit)
        .options(joinedload(WorkshopUnit.factory))
        .where(WorkshopUnit.code == workshop_code.strip().upper())
    )
    if ws is None:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy phân xưởng '{workshop_code}'.")
    if report_date is not None and shift_code:
        shift = db.scalar(select(Shift).where(Shift.code == shift_code.strip()))
        if shift is None:
            raise HTTPException(status_code=404, detail=f"Không tìm thấy ca '{shift_code}'.")
        return ResolvedShiftOut(**build_shift_info_for_date(ws, shift, report_date).__dict__)
    shifts = list(db.scalars(select(Shift)).all())
    info = resolve_shift_for_workshop(ws, shifts, now_dt=at)
    return ResolvedShiftOut(**info.__dict__)


@router.get("/shifts/export.xlsx")
def export_shifts_excel(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    ws_map = {w.id: w for w in db.scalars(select(WorkshopUnit).order_by(WorkshopUnit.sequence_order)).all()}
    items = list(db.scalars(select(Shift).order_by(Shift.id)).all())
    return _build_xlsx_response(
        sheet_title=_SHIFT_LAYOUT.sheet_title,
        headers=_SHIFT_LAYOUT.headers,
        rows=[
            [
                s.code,
                s.name,
                ws_map[s.workshop_unit_id].code if s.workshop_unit_id and s.workshop_unit_id in ws_map else "",
                s.start_time,
                s.end_time,
                "Có" if s.crosses_midnight else "Không",
            ]
            for s in items
        ],
        widths=_SHIFT_LAYOUT.widths,
        filename_prefix="Danh_Muc_Ca_Lam_Viec_VICO",
    )


@router.get("/shifts/template.xlsx")
def download_shifts_template(
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    workshops = list(
        db.scalars(select(WorkshopUnit).order_by(WorkshopUnit.sequence_order, WorkshopUnit.id)).all()
    )
    return _catalog_template_response(
        filename="Mau_Import_Ca_Lam_Viec_VICO.xlsx",
        layout=_SHIFT_LAYOUT,
        columns=[
            ColumnGuide(
                REQUIRED,
                "Mã định danh ca, viết liền không dấu cách (dấu cách tự đổi thành _, chữ tự viết HOA). "
                "Trùng mã đã có = cập nhật.",
                "CA_DEM_DUC1",
            ),
            ColumnGuide(REQUIRED, "Tên ca làm việc.", "Ca đêm Đúc 1"),
            ColumnGuide(
                OPTIONAL,
                "Mã Phân xưởng áp dụng ca này — phải là mã đã có (xem sheet «Mã Phân xưởng»). "
                "Để trống = ca dùng chung cho mọi phân xưởng.",
                "PX_DUC_1",
            ),
            ColumnGuide(REQUIRED, "Giờ bắt đầu ca, định dạng HH:MM (24 giờ).", "19:00"),
            ColumnGuide(REQUIRED, "Giờ kết thúc ca, định dạng HH:MM (24 giờ).", "07:00"),
            ColumnGuide(
                OPTIONAL,
                "Ca có kéo qua 00:00 (sang ngày hôm sau) hay không. Chọn Có / Không; để trống = Không.",
                "Có",
            ),
        ],
        notes=[
            "Hai cột giờ đã được định dạng sẵn là Text — nhập dạng HH:MM (ví dụ 07:00, 19:30).",
        ],
        dropdowns={5: _YES_NO},
        text_columns=(3, 4),
        reference_sheets=[
            (
                "Mã Phân xưởng",
                ["Mã Phân xưởng", "Tên Phân xưởng"],
                [[w.code, w.name] for w in workshops],
                [24, 36],
            )
        ],
    )


@router.post("/shifts/import-excel")
async def import_shifts_excel(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, int]:
    hdrs, rows = await _read_xlsx_rows(file)
    c_code = _find_col(hdrs, "ma ca", "code", default=0)
    c_name = _find_col(hdrs, "ten ca", "name", default=1)
    c_ws = _find_col(hdrs, "ma phan xuong", "phan xuong", "ma px", default=2)
    c_start = _find_col(hdrs, "bat dau", "start", default=3)
    c_end = _find_col(hdrs, "ket thuc", "end", default=4)
    c_cross = _find_col(hdrs, "qua dem", "midnight", default=5)

    ws_by_code = {w.code.upper(): w for w in db.scalars(select(WorkshopUnit)).all()}
    sh_by_code = {s.code.upper(): s for s in db.scalars(select(Shift)).all()}
    created_count = 0
    updated_count = 0
    errors: list[str] = []

    for row_num, r in rows:
        code = _cell_str(r, c_code).upper().replace(" ", "_")
        name = _cell_str(r, c_name)
        ws_code = _cell_str(r, c_ws).upper().replace(" ", "_")
        st = _cell_str(r, c_start)[:5]
        et = _cell_str(r, c_end)[:5]
        cross = _parse_bool_vn(_cell_str(r, c_cross), default=False)

        if not code or not name or not st or not et:
            errors.append(f"Dòng {row_num}: Thiếu Mã ca, Tên ca, Giờ bắt đầu hoặc Giờ kết thúc.")
            continue
        ws_id: int | None = None
        if ws_code:
            ws = ws_by_code.get(ws_code)
            if ws is None:
                errors.append(f"Dòng {row_num}: Không tìm thấy Mã Phân xưởng '{ws_code}'.")
                continue
            ws_id = ws.id

        existing = sh_by_code.get(code)
        if existing:
            existing.name = name
            existing.workshop_unit_id = ws_id
            existing.start_time = st
            existing.end_time = et
            existing.crosses_midnight = cross
            updated_count += 1
        else:
            ns = Shift(
                code=code,
                name=name,
                workshop_unit_id=ws_id,
                start_time=st,
                end_time=et,
                crosses_midnight=cross,
                created_by=actor.email,
            )
            db.add(ns)
            db.flush()
            sh_by_code[code] = ns
            created_count += 1

    _raise_if_excel_errors(db, errors)
    record_audit_log(
        db,
        entity_type="SHIFT_EXCEL_IMPORT",
        entity_id="batch",
        action="IMPORT_EXCEL",
        actor=actor,
        after_json={"created_count": created_count, "updated_count": updated_count},
    )
    db.commit()
    return {"created_count": created_count, "updated_count": updated_count}


@router.post("/shifts", response_model=ShiftOut, status_code=status.HTTP_201_CREATED)
def create_shift(
    payload: ShiftCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Shift:
    code = payload.code.strip().upper().replace(" ", "_")
    if db.scalar(select(Shift).where(Shift.code == code)):
        raise HTTPException(status_code=409, detail=f"Mã ca '{code}' đã tồn tại.")
    shift = Shift(
        code=code,
        name=payload.name.strip(),
        workshop_unit_id=payload.workshop_unit_id,
        start_time=payload.start_time.strip(),
        end_time=payload.end_time.strip(),
        crosses_midnight=payload.crosses_midnight,
        created_by=actor.email,
    )
    db.add(shift)
    db.flush()
    record_audit_log(
        db,
        entity_type="SHIFT",
        entity_id=shift.code,
        action="CREATE",
        actor=actor,
        after_json={"name": shift.name, "start": shift.start_time, "end": shift.end_time},
    )
    db.commit()
    db.refresh(shift)
    return shift


@router.patch("/shifts/{shift_id}", response_model=ShiftOut)
def update_shift(
    shift_id: int,
    payload: ShiftUpdate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Shift:
    sh = db.get(Shift, shift_id)
    if sh is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Ca làm việc.")
    before = {"code": sh.code, "name": sh.name, "start_time": sh.start_time, "end_time": sh.end_time}
    if payload.code is not None and payload.code.strip():
        new_code = payload.code.strip().upper().replace(" ", "_")
        if new_code != sh.code and db.scalar(select(Shift).where(Shift.code == new_code)):
            raise HTTPException(status_code=409, detail=f"Mã ca '{new_code}' đã tồn tại.")
        sh.code = new_code
    if payload.name is not None and payload.name.strip():
        sh.name = payload.name.strip()
    if "workshop_unit_id" in payload.model_fields_set:
        sh.workshop_unit_id = payload.workshop_unit_id
    if payload.start_time is not None and payload.start_time.strip():
        sh.start_time = payload.start_time.strip()
    if payload.end_time is not None and payload.end_time.strip():
        sh.end_time = payload.end_time.strip()
    if payload.crosses_midnight is not None:
        sh.crosses_midnight = payload.crosses_midnight

    record_audit_log(
        db,
        entity_type="SHIFT",
        entity_id=sh.code,
        action="UPDATE",
        actor=actor,
        before_json=before,
        after_json={"code": sh.code, "name": sh.name, "start_time": sh.start_time, "end_time": sh.end_time},
    )
    db.commit()
    db.refresh(sh)
    return sh


@router.delete("/shifts/{shift_id}")
def delete_shift(
    shift_id: int,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    sh = db.get(Shift, shift_id)
    if sh is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Ca làm việc.")
    rep_cnt = db.scalar(select(func.count(DailyReport.id)).where(DailyReport.shift_code == sh.code)) or 0
    if rep_cnt > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Không thể xóa Ca làm việc '{sh.code}' vì đã có {rep_cnt} báo cáo ngày gắn với ca này.",
        )
    code = sh.code
    before = {"code": sh.code, "name": sh.name}
    db.delete(sh)
    record_audit_log(db, entity_type="SHIFT", entity_id=code, action="DELETE", actor=actor, before_json=before)
    db.commit()
    return {"status": "deleted", "code": code}


# ==============================================================================
# 4. Khách hàng (Customers — Quy định 6.1, đã bỏ Folder gốc trên Drive)
# ==============================================================================
@router.get("/customers", response_model=list[CustomerOut])
def list_customers(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[Customer]:
    return list(db.scalars(select(Customer).order_by(Customer.code)).all())


@router.get("/customers/suggest-individual-code")
def suggest_individual_code_endpoint(
    full_name: str,
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    existing_codes = list(db.scalars(select(Customer.code)).all())
    try:
        code = suggest_individual_customer_code(full_name, existing_codes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"suggested_code": code}


@router.get("/customers/export.xlsx")
def export_customers_excel(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    items = list(db.scalars(select(Customer).order_by(Customer.code)).all())
    return _build_xlsx_response(
        sheet_title=_CUSTOMER_LAYOUT.sheet_title,
        headers=_CUSTOMER_LAYOUT.headers,
        rows=[
            [
                c.code,
                c.name,
                c.customer_type,
                ", ".join(c.legacy_aliases or []),
                c.notes or "",
            ]
            for c in items
        ],
        widths=_CUSTOMER_LAYOUT.widths,
        filename_prefix="Danh_Muc_Khach_Hang_VICO",
    )


@router.get("/customers/template.xlsx")
def download_customers_template(
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
) -> Response:
    return _catalog_template_response(
        filename="Mau_Import_Khach_Hang_VICO.xlsx",
        layout=_CUSTOMER_LAYOUT,
        columns=[
            ColumnGuide(
                CONDITIONAL,
                "Mã khách hàng: chữ cái/số IN HOA, không dấu cách (VD WW, CH). "
                "Khách DOANH NGHIỆP bắt buộc có mã. Khách LẺ (INDIVIDUAL) để trống → hệ thống tự sinh "
                "(0 + chữ cái đầu của tên, VD Nguyễn Văn Anh → 0NVA).",
                "WW",
            ),
            ColumnGuide(REQUIRED, "Tên khách hàng.", "Win-Win"),
            ColumnGuide(
                OPTIONAL,
                "ENTERPRISE = doanh nghiệp, INDIVIDUAL = khách lẻ (cũng nhận 'Khách lẻ' / 'Cá nhân'). "
                "Để trống = ENTERPRISE.",
                "ENTERPRISE",
            ),
            ColumnGuide(
                OPTIONAL,
                "Các cách gọi cũ/viết lệch của khách này trong file Excel báo cáo cũ, cách nhau bằng dấu phẩy "
                "— dùng để tự ghép khi nạp Excel lịch sử.",
                "W-W, Win Win",
            ),
            ColumnGuide(OPTIONAL, "Ghi chú tự do.", "Khách xuất khẩu"),
        ],
        dropdowns={2: ["ENTERPRISE", "INDIVIDUAL"]},
    )


@router.post("/customers/import-excel")
async def import_customers_excel(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, int]:
    hdrs, rows = await _read_xlsx_rows(file)
    c_code = _find_col(hdrs, "ma kh", "ma khach", default=0)
    c_name = _find_col(hdrs, "ten kh", "ten khach", default=1)
    c_type = _find_col(hdrs, "phan loai", "loai", default=2)
    c_aliases = _find_col(hdrs, "alias", "ten goi cu", default=3)
    c_notes = _find_col(hdrs, "ghi chu", "mo ta", default=4)

    by_code = {c.code.upper(): c for c in db.scalars(select(Customer)).all()}
    existing_codes = list(by_code.keys())
    created_count = 0
    updated_count = 0
    errors: list[str] = []

    for row_num, r in rows:
        raw_code = _cell_str(r, c_code)
        name = _cell_str(r, c_name)
        raw_type = strip_vietnamese_accents(_cell_str(r, c_type)).upper()
        c_type_val = "INDIVIDUAL" if ("INDIVIDUAL" in raw_type or "KHACH LE" in raw_type or "CA NHAN" in raw_type) else "ENTERPRISE"
        aliases = [a.strip() for a in _cell_str(r, c_aliases).split(",") if a.strip()]
        notes = _cell_str(r, c_notes) or None

        if not name:
            errors.append(f"Dòng {row_num}: Thiếu Tên Khách hàng.")
            continue

        if raw_code:
            try:
                norm_code = normalize_customer_code(raw_code)
            except ValueError as exc:
                errors.append(f"Dòng {row_num}: {exc}")
                continue
            existing = by_code.get(norm_code.upper())
            if existing:
                existing.name = name
                existing.customer_type = c_type_val
                existing.legacy_aliases = aliases
                existing.notes = notes
                updated_count += 1
                continue
        else:
            if c_type_val == "INDIVIDUAL":
                try:
                    norm_code = suggest_individual_customer_code(name, existing_codes)
                except ValueError as exc:
                    errors.append(f"Dòng {row_num}: {exc}")
                    continue
            else:
                errors.append(f"Dòng {row_num}: Khách hàng doanh nghiệp bắt buộc nhập Mã Khách hàng.")
                continue

        nc = Customer(
            code=norm_code,
            name=name,
            customer_type=c_type_val,
            legacy_aliases=aliases,
            drive_folder_name=None,
            notes=notes,
            created_by=actor.email,
        )
        db.add(nc)
        db.flush()
        by_code[norm_code.upper()] = nc
        existing_codes.append(norm_code)
        created_count += 1

    _raise_if_excel_errors(db, errors)
    record_audit_log(
        db,
        entity_type="CUSTOMER_EXCEL_IMPORT",
        entity_id="batch",
        action="IMPORT_EXCEL",
        actor=actor,
        after_json={"created_count": created_count, "updated_count": updated_count},
    )
    db.commit()
    return {"created_count": created_count, "updated_count": updated_count}


@router.post("/customers", response_model=CustomerOut, status_code=status.HTTP_201_CREATED)
def create_customer(
    payload: CustomerCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Customer:
    existing_codes = list(db.scalars(select(Customer.code)).all())
    try:
        if payload.customer_type.upper() == "INDIVIDUAL" and (
            not payload.code or not payload.code.strip()
        ):
            code = suggest_individual_customer_code(payload.name, existing_codes)
        elif payload.code and payload.code.strip():
            code = normalize_customer_code(payload.code)
        else:
            raise ValueError("Khách hàng doanh nghiệp bắt buộc nhập Mã KH viết tắt (VD: WW, CH, ĐPHU).")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if code in {c.upper() for c in existing_codes}:
        raise HTTPException(status_code=409, detail=f"Mã khách hàng '{code}' đã tồn tại.")

    cust = Customer(
        code=code,
        name=payload.name.strip(),
        customer_type=payload.customer_type.upper(),
        legacy_aliases=[a.strip() for a in payload.legacy_aliases if a.strip()],
        drive_folder_name=payload.drive_folder_name.strip() if payload.drive_folder_name else None,
        notes=payload.notes,
        created_by=actor.email,
    )
    db.add(cust)
    db.flush()
    record_audit_log(
        db,
        entity_type="CUSTOMER",
        entity_id=cust.code,
        action="CREATE",
        actor=actor,
        after_json={"name": cust.name, "customer_type": cust.customer_type},
    )
    db.commit()
    db.refresh(cust)
    return cust


@router.patch("/customers/{customer_id}", response_model=CustomerOut)
def update_customer(
    customer_id: int,
    payload: CustomerUpdate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Customer:
    cust = db.get(Customer, customer_id)
    if cust is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Khách hàng.")
    before = {"code": cust.code, "name": cust.name, "customer_type": cust.customer_type}

    if payload.code is not None and payload.code.strip():
        try:
            new_code = normalize_customer_code(payload.code)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if new_code != cust.code and db.scalar(select(Customer).where(Customer.code == new_code)):
            raise HTTPException(status_code=409, detail=f"Mã khách hàng '{new_code}' đã tồn tại.")
        cust.code = new_code
    if payload.name is not None and payload.name.strip():
        cust.name = payload.name.strip()
    if payload.customer_type is not None and payload.customer_type.strip():
        cust.customer_type = payload.customer_type.strip().upper()
    if payload.legacy_aliases is not None:
        cust.legacy_aliases = [a.strip() for a in payload.legacy_aliases if a.strip()]
    if "notes" in payload.model_fields_set:
        cust.notes = payload.notes.strip() if payload.notes else None

    record_audit_log(
        db,
        entity_type="CUSTOMER",
        entity_id=cust.code,
        action="UPDATE",
        actor=actor,
        before_json=before,
        after_json={"code": cust.code, "name": cust.name, "customer_type": cust.customer_type},
    )
    db.commit()
    db.refresh(cust)
    return cust


@router.delete("/customers/{customer_id}")
def delete_customer(
    customer_id: int,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    cust = db.get(Customer, customer_id)
    if cust is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Khách hàng.")
    prod_cnt = db.scalar(select(func.count(Product.id)).where(Product.customer_id == cust.id)) or 0
    if prod_cnt > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Không thể xóa Khách hàng '{cust.code}' vì đang có {prod_cnt} sản phẩm gắn với khách hàng này.",
        )
    code = cust.code
    before = {"code": cust.code, "name": cust.name}
    db.delete(cust)
    record_audit_log(db, entity_type="CUSTOMER", entity_id=code, action="DELETE", actor=actor, before_json=before)
    db.commit()
    return {"status": "deleted", "code": code}


# ==============================================================================
# 5. Nhóm Sản phẩm chuẩn (Product Groups — Quy định 6.3.1)
# ==============================================================================
@router.get("/product-groups", response_model=list[ProductGroupOut])
def list_product_groups(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[ProductGroup]:
    return list(db.scalars(select(ProductGroup).order_by(ProductGroup.code)).all())


@router.get("/product-groups/export.xlsx")
def export_product_groups_excel(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    items = list(db.scalars(select(ProductGroup).order_by(ProductGroup.code)).all())
    return _build_xlsx_response(
        sheet_title=_PRODUCT_GROUP_LAYOUT.sheet_title,
        headers=_PRODUCT_GROUP_LAYOUT.headers,
        rows=[
            [
                g.code,
                g.name,
                g.product_family.code if g.product_family else "",
                g.description or "",
            ]
            for g in items
        ],
        widths=_PRODUCT_GROUP_LAYOUT.widths,
        filename_prefix="Danh_Muc_Nhom_SP_VICO",
    )


@router.get("/product-groups/template.xlsx")
def download_product_groups_template(
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    families = list(
        db.scalars(
            select(ProductFamily).order_by(ProductFamily.sequence_order, ProductFamily.id)
        ).all()
    )
    return _catalog_template_response(
        filename="Mau_Import_Nhom_SP_VICO.xlsx",
        layout=_PRODUCT_GROUP_LAYOUT,
        columns=[
            ColumnGuide(
                REQUIRED,
                "Mã nhóm sản phẩm gồm 1–2 CHỮ CÁI in hoa (chữ thường tự đổi thành HOA). "
                "Trùng mã đã có = cập nhật.",
                "IS",
            ),
            ColumnGuide(REQUIRED, "Tên nhóm sản phẩm.", "Ishizue"),
            ColumnGuide(
                OPTIONAL,
                "Họ sản phẩm mặc định của nhóm — ghi Mã Họ SP hoặc Tên Họ SP đã có (xem sheet «Mã Họ SP»). "
                "Để trống = giữ nguyên họ hiện tại của nhóm.",
                "TAM_LOT",
            ),
            ColumnGuide(OPTIONAL, "Mô tả nhóm.", "Tấm lót Ishizue"),
        ],
        reference_sheets=[
            (
                "Mã Họ SP",
                ["Mã Họ SP", "Tên Họ sản phẩm"],
                [[f.code, f.name] for f in families],
                [26, 34],
            )
        ],
    )


@router.post("/product-groups/import-excel")
async def import_product_groups_excel(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, int]:
    hdrs, rows = await _read_xlsx_rows(file)
    c_code = _find_col(hdrs, "ma nhom", "code", default=0)
    c_name = _find_col(hdrs, "ten nhom", "name", default=1)
    c_fam = _find_col(hdrs, "ho sp", "ho san pham", "family", default=None)
    c_desc = _find_col(hdrs, "mo ta", "ghi chu", default=2 if c_fam is None else 3)

    by_code = {g.code.upper(): g for g in db.scalars(select(ProductGroup)).all()}
    fam_by_code = {f.code.upper(): f for f in db.scalars(select(ProductFamily)).all()}
    fam_by_name = {
        strip_vietnamese_accents(f.name).lower().strip(): f
        for f in fam_by_code.values()
    }
    created_count = 0
    updated_count = 0
    errors: list[str] = []

    for row_num, r in rows:
        raw_code = _cell_str(r, c_code)
        name = _cell_str(r, c_name)
        fam_raw = _cell_str(r, c_fam)
        desc = _cell_str(r, c_desc) or None
        if not raw_code or not name:
            errors.append(f"Dòng {row_num}: Thiếu Mã Nhóm SP hoặc Tên Nhóm SP.")
            continue
        try:
            code = normalize_group_code(raw_code)
        except ValueError as exc:
            errors.append(f"Dòng {row_num}: {exc}")
            continue

        resolved_fam_id: int | None = None
        if fam_raw:
            fam_obj = fam_by_code.get(fam_raw.upper().replace(" ", "_")) or fam_by_name.get(
                strip_vietnamese_accents(fam_raw).lower().strip()
            )
            if fam_obj is None:
                errors.append(f"Dòng {row_num}: Không tìm thấy Họ sản phẩm '{fam_raw}'.")
                continue
            resolved_fam_id = fam_obj.id

        existing = by_code.get(code)
        if existing:
            existing.name = name
            if resolved_fam_id is not None:
                existing.product_family_id = resolved_fam_id
            existing.description = desc
            updated_count += 1
        else:
            ng = ProductGroup(
                code=code,
                name=name,
                product_family_id=resolved_fam_id,
                description=desc,
                created_by=actor.email,
            )
            db.add(ng)
            db.flush()
            by_code[code] = ng
            created_count += 1

    _raise_if_excel_errors(db, errors)
    record_audit_log(
        db,
        entity_type="PRODUCT_GROUP_EXCEL_IMPORT",
        entity_id="batch",
        action="IMPORT_EXCEL",
        actor=actor,
        after_json={"created_count": created_count, "updated_count": updated_count},
    )
    db.commit()
    return {"created_count": created_count, "updated_count": updated_count}


@router.post("/product-groups", response_model=ProductGroupOut, status_code=status.HTTP_201_CREATED)
def create_product_group(
    payload: ProductGroupCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> ProductGroup:
    try:
        code = normalize_group_code(payload.code)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if db.scalar(select(ProductGroup).where(ProductGroup.code == code)):
        raise HTTPException(status_code=409, detail=f"Mã nhóm '{code}' đã tồn tại.")

    if payload.product_family_id is not None and db.get(ProductFamily, payload.product_family_id) is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Họ sản phẩm.")

    grp = ProductGroup(
        code=code,
        name=payload.name.strip(),
        product_family_id=payload.product_family_id,
        description=payload.description.strip() if payload.description else None,
        created_by=actor.email,
    )
    db.add(grp)
    db.flush()
    record_audit_log(
        db,
        entity_type="PRODUCT_GROUP",
        entity_id=grp.code,
        action="CREATE",
        actor=actor,
        after_json={"name": grp.name, "product_family_id": grp.product_family_id},
    )
    db.commit()
    db.refresh(grp)
    return grp


@router.patch("/product-groups/{group_id}", response_model=ProductGroupOut)
def update_product_group(
    group_id: int,
    payload: ProductGroupUpdate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> ProductGroup:
    grp = db.get(ProductGroup, group_id)
    if grp is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Nhóm sản phẩm.")
    before = {
        "code": grp.code,
        "name": grp.name,
        "product_family_id": grp.product_family_id,
        "description": grp.description,
    }
    if payload.code is not None and payload.code.strip():
        try:
            new_code = normalize_group_code(payload.code)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if new_code != grp.code and db.scalar(select(ProductGroup).where(ProductGroup.code == new_code)):
            raise HTTPException(status_code=409, detail=f"Mã nhóm '{new_code}' đã tồn tại.")
        grp.code = new_code
    if payload.name is not None and payload.name.strip():
        grp.name = payload.name.strip()
    if "product_family_id" in payload.model_fields_set:
        if payload.product_family_id is not None and db.get(ProductFamily, payload.product_family_id) is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy Họ sản phẩm.")
        grp.product_family_id = payload.product_family_id
    if "description" in payload.model_fields_set:
        grp.description = payload.description.strip() if payload.description else None

    record_audit_log(
        db,
        entity_type="PRODUCT_GROUP",
        entity_id=grp.code,
        action="UPDATE",
        actor=actor,
        before_json=before,
        after_json={
            "code": grp.code,
            "name": grp.name,
            "product_family_id": grp.product_family_id,
            "description": grp.description,
        },
    )
    db.commit()
    db.refresh(grp)
    return grp


@router.delete("/product-groups/{group_id}")
def delete_product_group(
    group_id: int,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    grp = db.get(ProductGroup, group_id)
    if grp is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Nhóm sản phẩm.")
    prod_cnt = db.scalar(select(func.count(Product.id)).where(Product.product_group_id == grp.id)) or 0
    if prod_cnt > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Không thể xóa Nhóm SP '{grp.code}' vì đang có {prod_cnt} sản phẩm thuộc nhóm này.",
        )
    code = grp.code
    before = {"code": grp.code, "name": grp.name}
    db.delete(grp)
    record_audit_log(db, entity_type="PRODUCT_GROUP", entity_id=code, action="DELETE", actor=actor, before_json=before)
    db.commit()
    return {"status": "deleted", "code": code}


# ==============================================================================
# 5b. Họ sản phẩm (Product Families — Phụ tùng, Bi nghiền, Cánh xoắn & khớp nối, CR...)
# ==============================================================================
def _normalize_family_code(raw_code: str, fallback_name: str = "") -> str:
    candidate = raw_code.strip()
    if not candidate and fallback_name.strip():
        candidate = strip_vietnamese_accents(fallback_name).upper()
    cleaned = strip_vietnamese_accents(candidate).upper()
    cleaned = "_".join(
        part
        for part in "".join(ch if ch.isalnum() else " " for ch in cleaned).split()
        if part
    )
    if not cleaned:
        raise ValueError("Mã Họ sản phẩm không hợp lệ.")
    return cleaned[:50]


@router.get("/product-families", response_model=list[ProductFamilyOut])
def list_product_families(
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[ProductFamily]:
    return list(
        db.scalars(
            select(ProductFamily).order_by(
                ProductFamily.sequence_order, ProductFamily.id
            )
        ).all()
    )


@router.get("/product-families/export.xlsx")
def export_product_families_excel(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    items = list(
        db.scalars(
            select(ProductFamily).order_by(
                ProductFamily.sequence_order, ProductFamily.id
            )
        ).all()
    )
    return _build_xlsx_response(
        sheet_title=_PRODUCT_FAMILY_LAYOUT.sheet_title,
        headers=_PRODUCT_FAMILY_LAYOUT.headers,
        rows=[
            [f.code, f.name, f.sequence_order, f.description or ""]
            for f in items
        ],
        widths=_PRODUCT_FAMILY_LAYOUT.widths,
        filename_prefix="Danh_Muc_Ho_San_Pham_VICO",
    )


@router.get("/product-families/template.xlsx")
def download_product_families_template(
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
) -> Response:
    return _catalog_template_response(
        filename="Mau_Import_Ho_San_Pham_VICO.xlsx",
        layout=_PRODUCT_FAMILY_LAYOUT,
        columns=[
            ColumnGuide(
                CONDITIONAL,
                "Mã họ sản phẩm: chữ/số không dấu, nhiều từ nối bằng _ (tự viết HOA). "
                "Để trống thì hệ thống tự sinh từ Tên Họ SP. Trùng mã đã có = cập nhật.",
                "TAM_LOT",
            ),
            ColumnGuide(REQUIRED, "Tên họ sản phẩm.", "Tấm lót"),
            ColumnGuide(
                OPTIONAL,
                "Thứ tự hiển thị — chỉ nhận số nguyên dương. Để trống = xếp cuối danh sách.",
                "5",
            ),
            ColumnGuide(OPTIONAL, "Mô tả họ sản phẩm.", "Các loại tấm lót chịu mài mòn"),
        ],
    )


@router.post("/product-families/import-excel")
async def import_product_families_excel(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, int]:
    hdrs, rows = await _read_xlsx_rows(file)
    c_code = _find_col(hdrs, "ma ho", "code", default=0)
    c_name = _find_col(hdrs, "ten ho", "ho san pham", "name", default=1)
    c_seq = _find_col(hdrs, "thu tu", "stt", "order", default=2)
    c_desc = _find_col(hdrs, "mo ta", "ghi chu", default=3)

    by_code = {f.code.upper(): f for f in db.scalars(select(ProductFamily)).all()}
    created_count = 0
    updated_count = 0
    errors: list[str] = []

    for row_num, r in rows:
        raw_code = _cell_str(r, c_code)
        name = _cell_str(r, c_name)
        seq_str = _cell_str(r, c_seq)
        desc = _cell_str(r, c_desc) or None

        if not name:
            errors.append(f"Dòng {row_num}: Thiếu Tên Họ sản phẩm.")
            continue
        try:
            code = _normalize_family_code(raw_code, name)
        except ValueError as exc:
            errors.append(f"Dòng {row_num}: {exc}")
            continue

        seq_val = int(seq_str) if seq_str.isdigit() else (created_count + len(by_code) + 1)
        existing = by_code.get(code)
        if existing:
            existing.name = name
            if seq_str.isdigit():
                existing.sequence_order = seq_val
            existing.description = desc
            updated_count += 1
        else:
            nf = ProductFamily(
                code=code,
                name=name,
                sequence_order=seq_val,
                description=desc,
                created_by=actor.email,
            )
            db.add(nf)
            db.flush()
            by_code[code] = nf
            created_count += 1

    _raise_if_excel_errors(db, errors)
    record_audit_log(
        db,
        entity_type="PRODUCT_FAMILY_EXCEL_IMPORT",
        entity_id="batch",
        action="IMPORT_EXCEL",
        actor=actor,
        after_json={"created_count": created_count, "updated_count": updated_count},
    )
    db.commit()
    return {"created_count": created_count, "updated_count": updated_count}


@router.post(
    "/product-families",
    response_model=ProductFamilyOut,
    status_code=status.HTTP_201_CREATED,
)
def create_product_family(
    payload: ProductFamilyCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> ProductFamily:
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="Tên Họ sản phẩm không được để trống.")
    try:
        code = _normalize_family_code(payload.code, payload.name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if db.scalar(select(ProductFamily).where(ProductFamily.code == code)):
        raise HTTPException(
            status_code=409, detail=f"Mã Họ sản phẩm '{code}' đã tồn tại."
        )

    fam = ProductFamily(
        code=code,
        name=payload.name.strip(),
        sequence_order=max(1, int(payload.sequence_order or 1)),
        description=payload.description.strip() if payload.description else None,
        created_by=actor.email,
    )
    db.add(fam)
    db.flush()
    record_audit_log(
        db,
        entity_type="PRODUCT_FAMILY",
        entity_id=fam.code,
        action="CREATE",
        actor=actor,
        after_json={"name": fam.name, "sequence_order": fam.sequence_order},
    )
    db.commit()
    db.refresh(fam)
    return fam


@router.patch("/product-families/{family_id}", response_model=ProductFamilyOut)
def update_product_family(
    family_id: int,
    payload: ProductFamilyUpdate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> ProductFamily:
    fam = db.get(ProductFamily, family_id)
    if fam is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Họ sản phẩm.")

    before = {
        "code": fam.code,
        "name": fam.name,
        "sequence_order": fam.sequence_order,
        "description": fam.description,
    }
    if payload.code is not None and payload.code.strip():
        try:
            new_code = _normalize_family_code(payload.code, fam.name)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if new_code != fam.code and db.scalar(
            select(ProductFamily).where(ProductFamily.code == new_code)
        ):
            raise HTTPException(
                status_code=409, detail=f"Mã Họ sản phẩm '{new_code}' đã tồn tại."
            )
        fam.code = new_code
    if payload.name is not None and payload.name.strip():
        fam.name = payload.name.strip()
    if payload.sequence_order is not None:
        fam.sequence_order = max(1, int(payload.sequence_order))
    if "description" in payload.model_fields_set:
        fam.description = payload.description.strip() if payload.description else None
    if payload.is_active is not None:
        fam.is_active = payload.is_active

    record_audit_log(
        db,
        entity_type="PRODUCT_FAMILY",
        entity_id=fam.code,
        action="UPDATE",
        actor=actor,
        before_json=before,
        after_json={
            "code": fam.code,
            "name": fam.name,
            "sequence_order": fam.sequence_order,
            "description": fam.description,
        },
    )
    db.commit()
    db.refresh(fam)
    return fam


@router.delete("/product-families/{family_id}")
def delete_product_family(
    family_id: int,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    fam = db.get(ProductFamily, family_id)
    if fam is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Họ sản phẩm.")
    prod_cnt = (
        db.scalar(
            select(func.count(Product.id)).where(Product.product_family_id == fam.id)
        )
        or 0
    )
    if prod_cnt > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Không thể xóa Họ sản phẩm '{fam.name}' vì đang có {prod_cnt} sản phẩm gắn với họ này.",
        )
    # Gỡ liên kết mặc định trên Nhóm SP nếu có trước khi xóa
    for grp in db.scalars(
        select(ProductGroup).where(ProductGroup.product_family_id == fam.id)
    ).all():
        grp.product_family_id = None

    code = fam.code
    before = {"code": fam.code, "name": fam.name}
    db.delete(fam)
    record_audit_log(
        db,
        entity_type="PRODUCT_FAMILY",
        entity_id=code,
        action="DELETE",
        actor=actor,
        before_json=before,
    )
    db.commit()
    return {"status": "deleted", "code": code}


# ==============================================================================
# 6. Loại lỗi dùng chung (Defect Types)
# ==============================================================================
@router.get("/defect-types", response_model=list[DefectTypeOut])
def list_defect_types(
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[DefectType]:
    return list(db.scalars(select(DefectType).order_by(DefectType.code)).all())


@router.get("/defect-types/export.xlsx")
def export_defect_types_excel(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    items = list(db.scalars(select(DefectType).order_by(DefectType.code)).all())
    return _build_xlsx_response(
        sheet_title=_DEFECT_TYPE_LAYOUT.sheet_title,
        headers=_DEFECT_TYPE_LAYOUT.headers,
        rows=[
            [
                d.code,
                d.name,
                d.category or "",
                "Có" if d.is_compound else "Không",
                ", ".join(d.legacy_names or []),
                d.description or "",
            ]
            for d in items
        ],
        widths=_DEFECT_TYPE_LAYOUT.widths,
        filename_prefix="Danh_Muc_Loai_Loi_VICO",
    )


@router.get("/defect-types/template.xlsx")
def download_defect_types_template(
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
) -> Response:
    return _catalog_template_response(
        filename="Mau_Import_Loai_Loi_VICO.xlsx",
        layout=_DEFECT_TYPE_LAYOUT,
        columns=[
            ColumnGuide(
                REQUIRED,
                "Mã định danh loại lỗi, viết liền không dấu cách (dấu cách tự đổi thành _, chữ tự viết HOA). "
                "Trùng mã đã có = cập nhật.",
                "RO_MIENG_GC",
            ),
            ColumnGuide(REQUIRED, "Tên chuẩn của loại lỗi (tên sẽ hiện trên báo cáo).", "Rỗ miệng gia công"),
            ColumnGuide(OPTIONAL, "Nhóm phân loại lỗi để thống kê.", "Bề mặt"),
            ColumnGuide(
                OPTIONAL,
                "Lỗi có phải là tiêu chí gộp nhiều lỗi nhỏ hay không. Chọn Có / Không; để trống = Không.",
                "Không",
            ),
            ColumnGuide(
                OPTIONAL,
                "Các cách gọi cũ/viết lệch của lỗi này trong file Excel báo cáo cũ, cách nhau bằng dấu phẩy "
                "— dùng để tự ghép khi nạp Excel lịch sử.",
                "Rỗ miệng, Rổ miệng GC",
            ),
            ColumnGuide(OPTIONAL, "Mô tả lỗi.", "Rỗ khí tại miệng rót sau gia công"),
        ],
        dropdowns={3: _YES_NO},
    )


@router.post("/defect-types/import-excel")
async def import_defect_types_excel(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, int]:
    hdrs, rows = await _read_xlsx_rows(file)
    c_code = _find_col(hdrs, "ma loai loi", "ma loi", "code", default=0)
    c_name = _find_col(hdrs, "ten loai loi", "ten loi", "name", default=1)
    c_cat = _find_col(hdrs, "nhom phan loai", "nhom", "category", default=2)
    c_comp = _find_col(hdrs, "tieu chi gop", "gop", default=3)
    c_leg = _find_col(hdrs, "ten goi cu", "alias", default=4)
    c_desc = _find_col(hdrs, "mo ta", "ghi chu", default=5)

    by_code = {d.code.upper(): d for d in db.scalars(select(DefectType)).all()}
    created_count = 0
    updated_count = 0
    errors: list[str] = []

    for row_num, r in rows:
        code = _cell_str(r, c_code).upper().replace(" ", "_")
        name = _cell_str(r, c_name)
        cat = _cell_str(r, c_cat) or None
        is_comp = _parse_bool_vn(_cell_str(r, c_comp), default=False)
        leg = [x.strip() for x in _cell_str(r, c_leg).split(",") if x.strip()]
        desc = _cell_str(r, c_desc) or None

        if not code or not name:
            errors.append(f"Dòng {row_num}: Thiếu Mã Loại lỗi hoặc Tên Loại lỗi.")
            continue

        existing = by_code.get(code)
        if existing:
            existing.name = name
            existing.category = cat
            existing.is_compound = is_comp
            existing.legacy_names = leg
            existing.description = desc
            updated_count += 1
        else:
            nd = DefectType(
                code=code,
                name=name,
                category=cat,
                is_compound=is_comp,
                legacy_names=leg,
                description=desc,
                created_by=actor.email,
            )
            db.add(nd)
            db.flush()
            by_code[code] = nd
            created_count += 1

    _raise_if_excel_errors(db, errors)
    record_audit_log(
        db,
        entity_type="DEFECT_TYPE_EXCEL_IMPORT",
        entity_id="batch",
        action="IMPORT_EXCEL",
        actor=actor,
        after_json={"created_count": created_count, "updated_count": updated_count},
    )
    db.commit()
    return {"created_count": created_count, "updated_count": updated_count}


@router.post("/defect-types", response_model=DefectTypeOut, status_code=status.HTTP_201_CREATED)
def create_defect_type(
    payload: DefectTypeCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> DefectType:
    code = payload.code.strip().upper().replace(" ", "_")
    if not code or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Mã và Tên loại lỗi không được để trống.")
    if db.scalar(select(DefectType).where(DefectType.code == code)):
        raise HTTPException(status_code=409, detail=f"Mã loại lỗi '{code}' đã tồn tại.")

    dt = DefectType(
        code=code,
        name=payload.name.strip(),
        category=payload.category.strip() if payload.category else None,
        is_compound=payload.is_compound,
        legacy_names=[x.strip() for x in payload.legacy_names if x.strip()],
        description=payload.description.strip() if payload.description else None,
        created_by=actor.email,
    )
    db.add(dt)
    db.flush()
    record_audit_log(
        db,
        entity_type="DEFECT_TYPE",
        entity_id=dt.code,
        action="CREATE",
        actor=actor,
        after_json={"name": dt.name},
    )
    db.commit()
    db.refresh(dt)
    return dt


@router.patch("/defect-types/{defect_id}", response_model=DefectTypeOut)
def update_defect_type(
    defect_id: int,
    payload: DefectTypeUpdate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> DefectType:
    dt = db.get(DefectType, defect_id)
    if dt is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Loại lỗi.")
    before = {"code": dt.code, "name": dt.name, "is_compound": dt.is_compound}
    if payload.code is not None and payload.code.strip():
        new_code = payload.code.strip().upper().replace(" ", "_")
        if new_code != dt.code and db.scalar(select(DefectType).where(DefectType.code == new_code)):
            raise HTTPException(status_code=409, detail=f"Mã loại lỗi '{new_code}' đã tồn tại.")
        dt.code = new_code
    if payload.name is not None and payload.name.strip():
        dt.name = payload.name.strip()
    if "category" in payload.model_fields_set:
        dt.category = payload.category.strip() if payload.category else None
    if payload.is_compound is not None:
        dt.is_compound = payload.is_compound
    if payload.legacy_names is not None:
        dt.legacy_names = [x.strip() for x in payload.legacy_names if x.strip()]
    if "description" in payload.model_fields_set:
        dt.description = payload.description.strip() if payload.description else None

    record_audit_log(
        db,
        entity_type="DEFECT_TYPE",
        entity_id=dt.code,
        action="UPDATE",
        actor=actor,
        before_json=before,
        after_json={"code": dt.code, "name": dt.name, "is_compound": dt.is_compound},
    )
    db.commit()
    db.refresh(dt)
    return dt


@router.delete("/defect-types/{defect_id}")
def delete_defect_type(
    defect_id: int,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    dt = db.get(DefectType, defect_id)
    if dt is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Loại lỗi.")
    row_cnt = (
        db.scalar(
            select(func.count(ReportDefectRow.id)).where(
                or_(
                    ReportDefectRow.rework_defect_type_id == dt.id,
                    ReportDefectRow.scrap_defect_type_id == dt.id,
                )
            )
        )
        or 0
    )
    tkt_cnt = db.scalar(select(func.count(DefectTicket.id)).where(DefectTicket.symptom_defect_type_id == dt.id)) or 0
    kz_cnt = db.scalar(select(func.count(KaizenProject.id)).where(KaizenProject.target_defect_type_id == dt.id)) or 0
    if row_cnt or tkt_cnt or kz_cnt:
        raise HTTPException(
            status_code=409,
            detail=f"Không thể xóa Loại lỗi '{dt.code}' vì đã phát sinh dữ liệu báo cáo / hồ sơ lỗi liên quan.",
        )
    code = dt.code
    before = {"code": dt.code, "name": dt.name}
    db.delete(dt)
    record_audit_log(db, entity_type="DEFECT_TYPE", entity_id=code, action="DELETE", actor=actor, before_json=before)
    db.commit()
    return {"status": "deleted", "code": code}


# ==============================================================================
# Legacy Defect Locations (Giữ tương thích ngược cho dữ liệu lịch sử & RBAC test)
# ==============================================================================
@router.get("/defect-locations", response_model=list[DefectLocationOut])
def list_defect_locations(
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[DefectLocation]:
    return list(db.scalars(select(DefectLocation).order_by(DefectLocation.code)).all())


@router.post(
    "/defect-locations",
    response_model=DefectLocationOut,
    status_code=status.HTTP_201_CREATED,
)
def create_defect_location(
    payload: DefectLocationCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> DefectLocation:
    code = payload.code.strip().upper().replace(" ", "_")
    if db.scalar(select(DefectLocation).where(DefectLocation.code == code)):
        raise HTTPException(status_code=409, detail=f"Mã vị trí lỗi '{code}' đã tồn tại.")

    loc = DefectLocation(
        code=code,
        name=payload.name.strip(),
        description=payload.description,
        created_by=actor.email,
    )
    db.add(loc)
    db.flush()
    record_audit_log(
        db,
        entity_type="DEFECT_LOCATION",
        entity_id=loc.code,
        action="CREATE",
        actor=actor,
        after_json={"name": loc.name},
    )
    db.commit()
    db.refresh(loc)
    return loc
