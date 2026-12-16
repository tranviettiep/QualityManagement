from datetime import date
import io
import re
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
import openpyxl
from openpyxl.styles import Font, PatternFill
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import (
    Attachment,
    Customer,
    DefectTicket,
    KaizenProject,
    Product,
    ProductAlias,
    ProductFamily,
    ProductGroup,
    ProductTechVersion,
    ReportLine,
    User,
)
from app.schemas import (
    ProductAliasCreate,
    ProductAliasOut,
    ProductApproveProposalRequest,
    ProductCodePreviewOut,
    ProductCodePreviewRequest,
    ProductCreate,
    ProductOut,
    ProductProposeRequest,
    ProductTechVersionCreate,
    ProductUpdate,
)
from app.security import get_current_user, require_permission
from app.services.drive_adapter import is_confidential_name
from app.services.audit import record_audit_log
from app.services.code_generator import (
    generate_accompanying_doc_codes,
    generate_product_code,
    resolve_effective_group_code,
    strip_vietnamese_accents,
)
from app.services.db_locks import LOCK_PRODUCT_CODE, lock_code_sequence
from app.services.drive_adapter import DriveAdapter, get_drive_adapter
from app.services.import_templates import (
    CONDITIONAL,
    OPTIONAL,
    ColumnGuide,
    DataSheetSpec,
    build_template_workbook,
    xlsx_response,
)

router = APIRouter(prefix="/api/products", tags=["products"])

# Bố cục cột Excel Sản phẩm — dùng chung cho Export và File mẫu Import (một nguồn duy nhất)
_PRODUCT_SHEET_TITLE = "Danh mục Sản phẩm"
_PRODUCT_HEADERS = [
    "Mã SP (Để trống = Tự sinh)",
    "Mã Khách hàng *",
    "Tên Khách hàng",
    "Mã Nhóm SP *",
    "Họ Sản phẩm",
    "Tên Sản phẩm *",
    "Mác thép *",
    "Đơn trọng (kg)",
    "Đường dẫn Folder Google Drive *",
    "Trạng thái SX",
]
_PRODUCT_WIDTHS = [24, 16, 28, 15, 24, 32, 18, 16, 48, 16]


def _load_product_full(db: Session, product_id: int) -> Product:
    prod = db.scalar(
        select(Product)
        .options(
            selectinload(Product.customer),
            selectinload(Product.product_group),
            selectinload(Product.tech_versions),
            selectinload(Product.aliases),
        )
        .where(Product.id == product_id)
    )
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")
    return prod


def _resolve_group_and_sequences(
    db: Session,
    *,
    group: ProductGroup,
    customer: Customer,
    drawing_seq: int | None,
    part_seq: int | None,
    is_multi_part_drawing: bool,
    is_multi_group_drawing: bool,
) -> tuple[ProductGroup, int, int | None]:
    eff_code = resolve_effective_group_code(
        group.code,
        is_multi_part_drawing=is_multi_part_drawing,
        is_multi_group_drawing=is_multi_group_drawing,
    )
    if eff_code != group.code:
        pt_group = db.scalar(select(ProductGroup).where(ProductGroup.code == eff_code))
        effective_group = pt_group or group
    else:
        effective_group = group

    if drawing_seq is None:
        max_zz = db.scalar(
            select(func.max(Product.drawing_seq)).where(
                Product.customer_id == customer.id,
                Product.product_group_id == effective_group.id,
                Product.approval_status == "APPROVED",
            )
        )
        resolved_zz = (max_zz or 0) + 1
    else:
        resolved_zz = drawing_seq

    resolved_aa: int | None = None
    if is_multi_part_drawing:
        if part_seq is None:
            max_aa = db.scalar(
                select(func.max(Product.part_seq)).where(
                    Product.customer_id == customer.id,
                    Product.product_group_id == effective_group.id,
                    Product.drawing_seq == resolved_zz,
                    Product.approval_status == "APPROVED",
                )
            )
            resolved_aa = (max_aa or 0) + 1
        else:
            resolved_aa = part_seq

    return effective_group, resolved_zz, resolved_aa


def _normalize_product_name(name: str) -> str:
    return " ".join((name or "").split()).casefold()


def _ensure_no_duplicate_product_name(
    db: Session, *, customer: Customer, name: str, exclude_product_id: int | None = None
) -> None:
    """Chặn tạo 2 sản phẩm ĐÃ DUYỆT cùng khách hàng, cùng tên (không phân biệt hoa/thường, khoảng trắng)."""
    target = _normalize_product_name(name)
    if not target:
        return
    same_customer = db.scalars(
        select(Product).where(
            Product.customer_id == customer.id,
            Product.approval_status == "APPROVED",
        )
    ).all()
    for existing in same_customer:
        if existing.id != exclude_product_id and _normalize_product_name(existing.name) == target:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Khách hàng '{customer.code}' đã có sản phẩm '{existing.name}' "
                    f"(mã {existing.code}). Không tạo trùng — hãy kiểm tra lại danh mục."
                ),
            )


def _resolve_default_family_id(
    db: Session,
    *,
    customer: Customer | None,
    group: ProductGroup | None,
    requested_family_id: int | None,
) -> int | None:
    if requested_family_id is not None:
        if db.get(ProductFamily, requested_family_id) is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy Họ sản phẩm.")
        return requested_family_id
    if customer is not None and customer.code.upper() == "CR":
        cr_fam = db.scalar(select(ProductFamily).where(ProductFamily.code == "CR"))
        if cr_fam is not None:
            return cr_fam.id
    if group is not None and group.product_family_id is not None:
        return group.product_family_id
    return None


# --- Dropdown Sản phẩm tại Phân xưởng: CHỈ hiện SP Đang sản xuất & Đã duyệt ---
@router.get("/workshop-active", response_model=list[ProductOut])
def list_workshop_active_products(
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    search: str | None = None,
    product_family_id: int | None = None,
) -> list[Product]:
    stmt = (
        select(Product)
        .options(
            selectinload(Product.customer),
            selectinload(Product.product_group),
            selectinload(Product.tech_versions),
            selectinload(Product.aliases),
        )
        .where(
            Product.is_active_production.is_(True),
            Product.approval_status == "APPROVED",
        )
        .order_by(Product.code)
    )
    if product_family_id:
        stmt = stmt.where(Product.product_family_id == product_family_id)
    if search and search.strip():
        q = f"%{search.strip()}%"
        stmt = stmt.where(Product.code.ilike(q) | Product.name.ilike(q))
    return list(db.scalars(stmt).all())


# --- Danh sách đầy đủ cho NCCN & BGĐ ---
@router.get("", response_model=list[ProductOut])
def list_products(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    active_only: bool = False,
    approval_status: str | None = None,
    customer_id: int | None = None,
    product_group_id: int | None = None,
    product_family_id: int | None = None,
    search: str | None = Query(default=None),
) -> list[Product]:
    stmt = (
        select(Product)
        .options(
            selectinload(Product.customer),
            selectinload(Product.product_group),
            selectinload(Product.tech_versions),
            selectinload(Product.aliases),
        )
        .order_by(Product.approval_status.desc(), Product.code)
    )
    if active_only:
        stmt = stmt.where(Product.is_active_production.is_(True))
    if approval_status:
        stmt = stmt.where(Product.approval_status == approval_status.upper())
    if customer_id:
        stmt = stmt.where(Product.customer_id == customer_id)
    if product_group_id:
        stmt = stmt.where(Product.product_group_id == product_group_id)
    if product_family_id:
        stmt = stmt.where(Product.product_family_id == product_family_id)
    if search and search.strip():
        q = f"%{search.strip()}%"
        stmt = stmt.where(Product.code.ilike(q) | Product.name.ilike(q))
    return list(db.scalars(stmt).all())


@router.post("/preview-code", response_model=ProductCodePreviewOut)
def preview_product_code(
    payload: ProductCodePreviewRequest,
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
) -> ProductCodePreviewOut:
    grp = db.get(ProductGroup, payload.product_group_id)
    cust = db.get(Customer, payload.customer_id)
    if grp is None or cust is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Nhóm SP hoặc Khách hàng.")

    eff_group, zz, aa = _resolve_group_and_sequences(
        db,
        group=grp,
        customer=cust,
        drawing_seq=payload.drawing_seq,
        part_seq=payload.part_seq,
        is_multi_part_drawing=payload.is_multi_part_drawing,
        is_multi_group_drawing=payload.is_multi_group_drawing,
    )
    try:
        p_code = generate_product_code(
            group_code=grp.code,
            customer_code=cust.code,
            drawing_seq=zz,
            is_multi_part_drawing=payload.is_multi_part_drawing,
            is_multi_group_drawing=payload.is_multi_group_drawing,
            part_seq=aa,
        )
        doc_codes = generate_accompanying_doc_codes(
            group_code=grp.code,
            customer_code=cust.code,
            drawing_seq=zz,
            doc_version=payload.doc_version,
            is_multi_part_drawing=payload.is_multi_part_drawing,
            is_multi_group_drawing=payload.is_multi_group_drawing,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return ProductCodePreviewOut(
        effective_group_code=eff_group.code,
        customer_code=cust.code,
        drawing_seq=zz,
        part_seq=aa,
        product_code=p_code,
        suggested_doc_codes=doc_codes,
    )


@router.post("", response_model=ProductOut, status_code=status.HTTP_201_CREATED)
def create_product(
    payload: ProductCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> Product:
    if is_confidential_name(payload.existing_drive_folder_ref or ""):
        raise HTTPException(status_code=400, detail="Không được phép gắn thư mục Hợp đồng / Báo giá bảo mật.")

    # Xếp hàng mọi yêu cầu sinh Mã SP (khóa tự nhả khi commit/rollback): bấm nút liên tục hay
    # 2 người tạo cùng lúc sẽ chạy lần lượt -> không còn trùng mã (lỗi 500) và không tạo
    # thêm cây thư mục Drive rác cho các yêu cầu bị từ chối.
    lock_code_sequence(db, LOCK_PRODUCT_CODE)

    grp = db.get(ProductGroup, payload.product_group_id)
    cust = db.get(Customer, payload.customer_id)
    if grp is None or cust is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Nhóm SP hoặc Khách hàng.")
    _ensure_no_duplicate_product_name(db, customer=cust, name=payload.name)

    eff_group, zz, aa = _resolve_group_and_sequences(
        db,
        group=grp,
        customer=cust,
        drawing_seq=payload.drawing_seq,
        part_seq=payload.part_seq,
        is_multi_part_drawing=payload.is_multi_part_drawing,
        is_multi_group_drawing=payload.is_multi_group_drawing,
    )
    try:
        p_code = generate_product_code(
            group_code=grp.code,
            customer_code=cust.code,
            drawing_seq=zz,
            is_multi_part_drawing=payload.is_multi_part_drawing,
            is_multi_group_drawing=payload.is_multi_group_drawing,
            part_seq=aa,
        )
        doc_codes = generate_accompanying_doc_codes(
            group_code=grp.code,
            customer_code=cust.code,
            drawing_seq=zz,
            is_multi_part_drawing=payload.is_multi_part_drawing,
            is_multi_group_drawing=payload.is_multi_group_drawing,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if db.scalar(select(Product).where(Product.code == p_code)):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Mã sản phẩm '{p_code}' đã tồn tại trong danh mục chuẩn.",
        )

    folder_ref = payload.existing_drive_folder_ref
    subfolders_json = None
    manual_raw = (payload.manual_drive_folder_url or "").strip()
    if manual_raw:
        # Chỉ đọc kiểm tra link (không tạo gì trên Drive) nên làm trước khi lưu
        try:
            resolved = drive_adapter.resolve_manual_folder_ref(manual_raw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        folder_ref = resolved["folder_ref"]

    resolved_fam_id = _resolve_default_family_id(
        db,
        customer=cust,
        group=eff_group,
        requested_family_id=payload.product_family_id,
    )

    prod = Product(
        code=p_code,
        name=payload.name.strip(),
        customer_id=cust.id,
        product_group_id=eff_group.id,
        product_family_id=resolved_fam_id,
        drawing_seq=zz,
        part_seq=aa,
        is_multi_part_drawing=payload.is_multi_part_drawing,
        is_multi_group_drawing=payload.is_multi_group_drawing,
        steel_grade=payload.steel_grade.strip(),
        casting_process=payload.casting_process.strip().upper(),
        vacuum_min_kgcm2=payload.vacuum_min_kgcm2,
        vacuum_max_kgcm2=payload.vacuum_max_kgcm2,
        pour_temp_min_c=payload.pour_temp_min_c,
        pour_temp_max_c=payload.pour_temp_max_c,
        pour_speed_min_kgs=payload.pour_speed_min_kgs,
        pour_speed_max_kgs=payload.pour_speed_max_kgs,
        weight_per_piece_kg=payload.weight_per_piece_kg,
        wall_thickness_min_mm=payload.wall_thickness_min_mm,
        wall_thickness_max_mm=payload.wall_thickness_max_mm,
        has_sand_core=payload.has_sand_core,
        bounding_box_mm=payload.bounding_box_mm,
        thermal_hotspot_count=payload.thermal_hotspot_count,
        is_active_production=payload.is_active_production,
        approval_status="APPROVED",
        current_tech_version_no=1,
        drive_folder_ref=folder_ref,
        drive_subfolders_json=subfolders_json,
        suggested_doc_codes_json=doc_codes,
        legacy_doc_codes_json=payload.legacy_doc_codes_json,
        notes=payload.notes,
        created_by=actor.email,
    )
    db.add(prod)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Mã sản phẩm '{p_code}' vừa được tạo bởi thao tác khác. Vui lòng tải lại danh mục.",
        ) from exc

    # Chỉ tạo cây thư mục Drive SAU KHI đã giữ chỗ được mã SP -> yêu cầu trùng không để lại folder rác
    if payload.create_drive_folders:
        tree = drive_adapter.ensure_product_folder_tree(
            customer_folder_name=cust.drive_folder_name or f"{cust.code} - {cust.name}",
            product_folder_name=f"{p_code} - {payload.name.strip()}",
            existing_folder_ref=folder_ref,
        )
        prod.drive_folder_ref = tree.folder_ref
        prod.drive_subfolders_json = tree.subfolders

    db.add(
        ProductTechVersion(
            product_id=prod.id,
            version_no=1,
            steel_grade=prod.steel_grade,
            casting_process=prod.casting_process,
            vacuum_min_kgcm2=prod.vacuum_min_kgcm2,
            vacuum_max_kgcm2=prod.vacuum_max_kgcm2,
            pour_temp_min_c=prod.pour_temp_min_c,
            pour_temp_max_c=prod.pour_temp_max_c,
            pour_speed_min_kgs=prod.pour_speed_min_kgs,
            pour_speed_max_kgs=prod.pour_speed_max_kgs,
            change_summary="Khởi tạo sản phẩm & thông số công nghệ gốc (v1)",
            effective_from=date.today(),
            created_by=actor.email,
        )
    )

    for al in {a.strip() for a in payload.aliases if a.strip()}:
        if not db.scalar(select(ProductAlias).where(ProductAlias.alias_name == al)):
            db.add(
                ProductAlias(
                    product_id=prod.id,
                    alias_name=al,
                    source_hint="NCCN khởi tạo",
                    created_by=actor.email,
                )
            )

    record_audit_log(
        db,
        entity_type="PRODUCT",
        entity_id=prod.code,
        action="CREATE",
        actor=actor,
        after_json={
            "name": prod.name,
            "steel_grade": prod.steel_grade,
            "drive_folder_ref": prod.drive_folder_ref,
        },
    )
    db.commit()
    return _load_product_full(db, prod.id)


@router.patch("/{product_id}", response_model=ProductOut)
def update_product_flags(
    product_id: int,
    payload: ProductUpdate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> Product:
    prod = db.scalar(
        select(Product)
        .options(selectinload(Product.aliases))
        .where(Product.id == product_id)
    )
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")

    before = {
        "name": prod.name,
        "steel_grade": prod.steel_grade,
        "drive_folder_ref": prod.drive_folder_ref,
        "is_active_production": prod.is_active_production,
        "notes": prod.notes,
    }
    if payload.name is not None and payload.name.strip():
        prod.name = payload.name.strip()
    if payload.steel_grade is not None and payload.steel_grade.strip():
        prod.steel_grade = payload.steel_grade.strip()
    if "product_family_id" in payload.model_fields_set:
        if (
            payload.product_family_id is not None
            and db.get(ProductFamily, payload.product_family_id) is None
        ):
            raise HTTPException(status_code=404, detail="Không tìm thấy Họ sản phẩm.")
        prod.product_family_id = payload.product_family_id
    if payload.manual_drive_folder_url is not None:
        raw_drive = payload.manual_drive_folder_url.strip()
        if not raw_drive:
            prod.drive_folder_ref = None
            prod.drive_subfolders_json = None
        else:
            try:
                resolved = drive_adapter.resolve_manual_folder_ref(raw_drive)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            prod.drive_folder_ref = resolved["folder_ref"]
            prod.drive_subfolders_json = None
    if payload.aliases is not None:
        desired_aliases: list[str] = []
        seen_lower: set[str] = set()
        for raw_al in payload.aliases:
            al = raw_al.strip()
            if al and al.lower() not in seen_lower:
                seen_lower.add(al.lower())
                desired_aliases.append(al)

        for al in desired_aliases:
            conflict = db.scalar(
                select(ProductAlias).where(
                    ProductAlias.alias_name == al,
                    ProductAlias.product_id != prod.id,
                )
            )
            if conflict is not None:
                raise HTTPException(
                    status_code=409,
                    detail=f"Tên gọi cũ '{al}' đã được gắn cho sản phẩm khác.",
                )

        existing_by_name = {a.alias_name: a for a in prod.aliases}
        desired_set = set(desired_aliases)
        for existing_name, existing_obj in list(existing_by_name.items()):
            if existing_name not in desired_set:
                db.delete(existing_obj)
        db.flush()
        for al in desired_aliases:
            if al not in existing_by_name:
                db.add(
                    ProductAlias(
                        product_id=prod.id,
                        alias_name=al,
                        source_hint="NCCN cập nhật",
                        created_by=actor.email,
                    )
                )
    if payload.is_active_production is not None:
        prod.is_active_production = payload.is_active_production
    if payload.notes is not None:
        prod.notes = payload.notes
    if payload.legacy_doc_codes_json is not None:
        prod.legacy_doc_codes_json = payload.legacy_doc_codes_json
    if "weight_per_piece_kg" in payload.model_fields_set:
        prod.weight_per_piece_kg = payload.weight_per_piece_kg
    if payload.wall_thickness_min_mm is not None:
        prod.wall_thickness_min_mm = payload.wall_thickness_min_mm
    if payload.wall_thickness_max_mm is not None:
        prod.wall_thickness_max_mm = payload.wall_thickness_max_mm
    if payload.has_sand_core is not None:
        prod.has_sand_core = payload.has_sand_core
    if payload.bounding_box_mm is not None:
        prod.bounding_box_mm = payload.bounding_box_mm
    if payload.thermal_hotspot_count is not None:
        prod.thermal_hotspot_count = payload.thermal_hotspot_count

    record_audit_log(
        db,
        entity_type="PRODUCT",
        entity_id=prod.code,
        action="UPDATE",
        actor=actor,
        before_json=before,
        after_json={
            "name": prod.name,
            "steel_grade": prod.steel_grade,
            "drive_folder_ref": prod.drive_folder_ref,
            "is_active_production": prod.is_active_production,
            "notes": prod.notes,
        },
    )
    db.commit()
    return _load_product_full(db, prod.id)


@router.delete("/{product_id}")
def delete_product(
    product_id: int,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")

    line_cnt = db.scalar(select(func.count(ReportLine.id)).where(ReportLine.product_id == prod.id)) or 0
    att_cnt = db.scalar(select(func.count(Attachment.id)).where(Attachment.product_id == prod.id)) or 0
    tkt_cnt = db.scalar(select(func.count(DefectTicket.id)).where(DefectTicket.product_id == prod.id)) or 0
    kz_cnt = db.scalar(select(func.count(KaizenProject.id)).where(KaizenProject.product_id == prod.id)) or 0

    if line_cnt or att_cnt or tkt_cnt or kz_cnt:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Không thể xóa Sản phẩm '{prod.code}' vì đã phát sinh dữ liệu báo cáo / hồ sơ lỗi liên quan. "
                "Vui lòng chuyển sang trạng thái 'Tạm ngưng' để bảo toàn lịch sử."
            ),
        )

    before = {"code": prod.code, "name": prod.name, "steel_grade": prod.steel_grade}
    code = prod.code
    db.delete(prod)
    record_audit_log(
        db,
        entity_type="PRODUCT",
        entity_id=code,
        action="DELETE",
        actor=actor,
        before_json=before,
    )
    db.commit()
    return {"status": "deleted", "code": code}


# --- Phiên bản công nghệ (khi đổi Mác thép / LFC <-> Alfaset — Câu 14) ---
@router.post("/{product_id}/tech-versions", response_model=ProductOut)
def create_product_tech_version(
    product_id: int,
    payload: ProductTechVersionCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Product:
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")

    next_ver = prod.current_tech_version_no + 1
    before = {
        "version_no": prod.current_tech_version_no,
        "steel_grade": prod.steel_grade,
        "casting_process": prod.casting_process,
    }

    prod.current_tech_version_no = next_ver
    prod.steel_grade = payload.steel_grade.strip()
    prod.casting_process = payload.casting_process.strip().upper()
    prod.vacuum_min_kgcm2 = payload.vacuum_min_kgcm2
    prod.vacuum_max_kgcm2 = payload.vacuum_max_kgcm2
    prod.pour_temp_min_c = payload.pour_temp_min_c
    prod.pour_temp_max_c = payload.pour_temp_max_c
    prod.pour_speed_min_kgs = payload.pour_speed_min_kgs
    prod.pour_speed_max_kgs = payload.pour_speed_max_kgs

    db.add(
        ProductTechVersion(
            product_id=prod.id,
            version_no=next_ver,
            steel_grade=prod.steel_grade,
            casting_process=prod.casting_process,
            vacuum_min_kgcm2=prod.vacuum_min_kgcm2,
            vacuum_max_kgcm2=prod.vacuum_max_kgcm2,
            pour_temp_min_c=prod.pour_temp_min_c,
            pour_temp_max_c=prod.pour_temp_max_c,
            pour_speed_min_kgs=prod.pour_speed_min_kgs,
            pour_speed_max_kgs=prod.pour_speed_max_kgs,
            change_summary=payload.change_summary.strip(),
            effective_from=payload.effective_from or date.today(),
            created_by=actor.email,
        )
    )

    record_audit_log(
        db,
        entity_type="PRODUCT_TECH_VERSION",
        entity_id=f"{prod.code}:v{next_ver}",
        action="NEW_TECH_VERSION",
        actor=actor,
        before_json=before,
        after_json={
            "version_no": next_ver,
            "steel_grade": prod.steel_grade,
            "casting_process": prod.casting_process,
            "change_summary": payload.change_summary,
        },
    )
    db.commit()
    return _load_product_full(db, prod.id)


# --- Tên gọi cũ (Alias cho bộ đọc Excel lịch sử) ---
@router.post("/{product_id}/aliases", response_model=ProductAliasOut, status_code=status.HTTP_201_CREATED)
def add_product_alias(
    product_id: int,
    payload: ProductAliasCreate,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> ProductAlias:
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")
    alias_str = payload.alias_name.strip()
    if db.scalar(select(ProductAlias).where(ProductAlias.alias_name == alias_str)):
        raise HTTPException(status_code=409, detail=f"Tên gọi cũ '{alias_str}' đã được gắn trước đó.")

    al = ProductAlias(
        product_id=prod.id,
        alias_name=alias_str,
        source_hint=payload.source_hint,
        created_by=actor.email,
    )
    db.add(al)
    db.flush()
    record_audit_log(
        db,
        entity_type="PRODUCT_ALIAS",
        entity_id=f"{prod.code}:{alias_str}",
        action="CREATE",
        actor=actor,
        after_json={"alias_name": alias_str},
    )
    db.commit()
    db.refresh(al)
    return al


# --- Phân xưởng Đề xuất SP mới & NCCN Phê duyệt ---
@router.post("/propose", response_model=ProductOut, status_code=status.HTTP_201_CREATED)
def propose_new_product(
    payload: ProductProposeRequest,
    actor: Annotated[User, Depends(require_permission("products.propose_new"))],
    db: Annotated[Session, Depends(get_db)],
) -> Product:
    temp_code = f"CHO_DUYET.{uuid.uuid4().hex[:6].upper()}"
    prod = Product(
        code=temp_code,
        name=payload.name.strip(),
        steel_grade=payload.steel_grade.strip(),
        casting_process="LFC",
        is_active_production=False,
        approval_status="PENDING_APPROVAL",
        proposed_by_workshop_id=actor.workshop_unit_id,
        notes=payload.notes,
        created_by=actor.email,
    )
    db.add(prod)
    db.flush()
    record_audit_log(
        db,
        entity_type="PRODUCT_PROPOSAL",
        entity_id=temp_code,
        action="PROPOSE",
        actor=actor,
        after_json={"name": prod.name, "workshop_unit_id": actor.workshop_unit_id},
    )
    db.commit()
    return _load_product_full(db, prod.id)


@router.post("/{product_id}/approve", response_model=ProductOut)
def approve_proposed_product(
    product_id: int,
    payload: ProductApproveProposalRequest,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> Product:
    # Khóa trước khi đọc đề xuất: bấm "Duyệt" 2 lần thì lần sau thấy đề xuất đã được duyệt
    lock_code_sequence(db, LOCK_PRODUCT_CODE)
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đề xuất sản phẩm.")
    if prod.approval_status != "PENDING_APPROVAL":
        raise HTTPException(status_code=400, detail="Sản phẩm này không ở trạng thái chờ duyệt.")
    if not payload.steel_grade.strip():
        raise HTTPException(status_code=400, detail="Vui lòng nhập Mác thép trước khi duyệt sản phẩm.")

    grp = db.get(ProductGroup, payload.product_group_id)
    cust = db.get(Customer, payload.customer_id)
    if grp is None or cust is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy Nhóm SP hoặc Khách hàng.")
    _ensure_no_duplicate_product_name(
        db,
        customer=cust,
        name=(payload.name or "").strip() or prod.name,
        exclude_product_id=prod.id,
    )

    eff_group, zz, aa = _resolve_group_and_sequences(
        db,
        group=grp,
        customer=cust,
        drawing_seq=payload.drawing_seq,
        part_seq=payload.part_seq,
        is_multi_part_drawing=payload.is_multi_part_drawing,
        is_multi_group_drawing=payload.is_multi_group_drawing,
    )
    p_code = generate_product_code(
        group_code=grp.code,
        customer_code=cust.code,
        drawing_seq=zz,
        is_multi_part_drawing=payload.is_multi_part_drawing,
        is_multi_group_drawing=payload.is_multi_group_drawing,
        part_seq=aa,
    )
    if db.scalar(select(Product).where(Product.code == p_code, Product.id != prod.id)):
        raise HTTPException(status_code=409, detail=f"Mã sản phẩm '{p_code}' đã tồn tại.")

    doc_codes = generate_accompanying_doc_codes(
        group_code=grp.code,
        customer_code=cust.code,
        drawing_seq=zz,
        is_multi_part_drawing=payload.is_multi_part_drawing,
        is_multi_group_drawing=payload.is_multi_group_drawing,
    )

    old_temp_code = prod.code
    prod.code = p_code
    if payload.name and payload.name.strip():
        prod.name = payload.name.strip()
    prod.customer_id = cust.id
    prod.product_group_id = eff_group.id
    prod.product_family_id = _resolve_default_family_id(
        db,
        customer=cust,
        group=eff_group,
        requested_family_id=payload.product_family_id,
    )
    prod.drawing_seq = zz
    prod.part_seq = aa
    prod.is_multi_part_drawing = payload.is_multi_part_drawing
    prod.is_multi_group_drawing = payload.is_multi_group_drawing
    prod.steel_grade = payload.steel_grade.strip()
    prod.casting_process = payload.casting_process.strip().upper()
    prod.vacuum_min_kgcm2 = payload.vacuum_min_kgcm2
    prod.vacuum_max_kgcm2 = payload.vacuum_max_kgcm2
    prod.pour_temp_min_c = payload.pour_temp_min_c
    prod.pour_temp_max_c = payload.pour_temp_max_c
    prod.is_active_production = payload.is_active_production
    prod.approval_status = "APPROVED"
    prod.current_tech_version_no = 1
    prod.suggested_doc_codes_json = doc_codes

    if payload.create_drive_folders:
        tree = drive_adapter.ensure_product_folder_tree(
            customer_folder_name=cust.drive_folder_name or f"{cust.code} - {cust.name}",
            product_folder_name=f"{prod.code} - {prod.name}",
        )
        prod.drive_folder_ref = tree.folder_ref
        prod.drive_subfolders_json = tree.subfolders

    db.add(
        ProductTechVersion(
            product_id=prod.id,
            version_no=1,
            steel_grade=prod.steel_grade,
            casting_process=prod.casting_process,
            vacuum_min_kgcm2=prod.vacuum_min_kgcm2,
            vacuum_max_kgcm2=prod.vacuum_max_kgcm2,
            pour_temp_min_c=prod.pour_temp_min_c,
            pour_temp_max_c=prod.pour_temp_max_c,
            change_summary="Duyệt đề xuất SP mới từ phân xưởng (v1)",
            effective_from=date.today(),
            created_by=actor.email,
        )
    )

    record_audit_log(
        db,
        entity_type="PRODUCT",
        entity_id=prod.code,
        action="APPROVE_PROPOSAL",
        actor=actor,
        before_json={"temp_code": old_temp_code, "approval_status": "PENDING_APPROVAL"},
        after_json={"code": prod.code, "approval_status": "APPROVED"},
    )
    db.commit()
    return _load_product_full(db, prod.id)


def _format_drive_ref_for_excel(folder_ref: str | None) -> str:
    if not folder_ref:
        return ""
    if folder_ref.startswith(("http://", "https://")):
        return folder_ref
    if "/" not in folder_ref and "\\" not in folder_ref:
        return f"https://drive.google.com/drive/folders/{folder_ref}"
    return folder_ref


@router.get("/export.xlsx")
def export_products_excel(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    active_only: bool = False,
) -> Response:
    stmt = (
        select(Product)
        .options(selectinload(Product.customer), selectinload(Product.product_group))
        .where(Product.approval_status == "APPROVED")
        .order_by(Product.code)
    )
    if active_only:
        stmt = stmt.where(Product.is_active_production.is_(True))
    products = list(db.scalars(stmt).all())

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = _PRODUCT_SHEET_TITLE

    headers = _PRODUCT_HEADERS
    ws.append(headers)
    header_fill = PatternFill(start_color="EEF2FF", end_color="EEF2FF", fill_type="solid")
    header_font = Font(bold=True)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.font = header_font
        cell.fill = header_fill

    for p in products:
        ws.append(
            [
                p.code,
                p.customer.code if p.customer else "",
                p.customer.name if p.customer else "",
                p.product_group.code if p.product_group else "",
                p.product_family.name if p.product_family else "",
                p.name,
                p.steel_grade,
                p.weight_per_piece_kg if p.weight_per_piece_kg is not None else "",
                _format_drive_ref_for_excel(p.drive_folder_ref),
                "Đang SX" if p.is_active_production else "Tạm ngưng",
            ]
        )

    for idx, w in enumerate(_PRODUCT_WIDTHS, start=1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(idx)].width = w

    # Sheet 2: Tra cứu nhanh Mã Khách hàng, Nhóm SP & Họ SP hợp lệ khi nhập Excel
    ref_ws = wb.create_sheet("Mã KH, Nhóm SP & Họ SP")
    ref_ws.append(
        [
            "Mã Khách hàng",
            "Tên Khách hàng",
            "",
            "Mã Nhóm SP",
            "Tên Nhóm SP",
            "",
            "Mã Họ SP",
            "Tên Họ sản phẩm",
        ]
    )
    for col_idx in (1, 2, 4, 5, 7, 8):
        ref_ws.cell(row=1, column=col_idx).font = header_font
        ref_ws.cell(row=1, column=col_idx).fill = header_fill

    custs = list(db.scalars(select(Customer).order_by(Customer.code)).all())
    grps = list(db.scalars(select(ProductGroup).order_by(ProductGroup.code)).all())
    fams = list(
        db.scalars(
            select(ProductFamily).order_by(
                ProductFamily.sequence_order, ProductFamily.id
            )
        ).all()
    )
    max_len = max(len(custs), len(grps), len(fams))
    for i in range(max_len):
        c = custs[i] if i < len(custs) else None
        g = grps[i] if i < len(grps) else None
        f = fams[i] if i < len(fams) else None
        ref_ws.append(
            [
                c.code if c else "",
                c.name if c else "",
                "",
                g.code if g else "",
                g.name if g else "",
                "",
                f.code if f else "",
                f.name if f else "",
            ]
        )
    for idx, w in enumerate([16, 30, 4, 14, 28, 4, 22, 28], start=1):
        ref_ws.column_dimensions[openpyxl.utils.get_column_letter(idx)].width = w

    buf = io.BytesIO()
    wb.save(buf)
    filename = f"Danh_Muc_San_Pham_VICO_{date.today().isoformat()}.xlsx"
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/template.xlsx")
def download_products_template(
    _: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    custs = list(db.scalars(select(Customer).order_by(Customer.code)).all())
    grps = list(db.scalars(select(ProductGroup).order_by(ProductGroup.code)).all())
    fams = list(
        db.scalars(
            select(ProductFamily).order_by(ProductFamily.sequence_order, ProductFamily.id)
        ).all()
    )
    spec = DataSheetSpec(
        title=_PRODUCT_SHEET_TITLE,
        headers=_PRODUCT_HEADERS,
        widths=_PRODUCT_WIDTHS,
        columns=[
            ColumnGuide(
                OPTIONAL,
                "Để TRỐNG khi thêm sản phẩm mới → hệ thống tự sinh mã chuẩn theo Nhóm SP + Khách hàng. "
                "Điền mã đã có (VD IS.WW01) → cập nhật sản phẩm đó thay vì tạo mới. "
                "Chỉ điền mã chưa có khi bạn chắc chắn muốn tạo sản phẩm với đúng mã đó.",
                "(để trống)",
            ),
            ColumnGuide(
                CONDITIONAL,
                "Mã khách hàng đã có trong danh mục (xem sheet «Mã Khách hàng»). Bắt buộc khi THÊM MỚI sản phẩm "
                "(nếu để trống, hệ thống thử tìm theo Tên Khách hàng ở cột kế bên).",
                "WW",
            ),
            ColumnGuide(
                OPTIONAL,
                "Tên khách hàng — chỉ dùng để tìm khách khi Mã Khách hàng không khớp; không dùng để đổi tên khách.",
                "Win-Win",
            ),
            ColumnGuide(
                CONDITIONAL,
                "Mã nhóm sản phẩm đã có (xem sheet «Mã Nhóm SP»). Bắt buộc khi THÊM MỚI sản phẩm.",
                "IS",
            ),
            ColumnGuide(
                OPTIONAL,
                "Mã hoặc tên Họ sản phẩm đã có (xem sheet «Mã Họ SP»). Để trống = hệ thống tự chọn họ mặc định "
                "theo khách hàng / nhóm.",
                "TAM_LOT",
            ),
            ColumnGuide(
                CONDITIONAL,
                "Tên sản phẩm. Bắt buộc khi THÊM MỚI; khi cập nhật sản phẩm đã có, để trống = giữ nguyên tên cũ.",
                "ISHIZUE 500-900",
            ),
            ColumnGuide(
                CONDITIONAL,
                "Mác thép đúc của sản phẩm. Bắt buộc khi THÊM MỚI; khi cập nhật, để trống = giữ nguyên.",
                "SCW480",
            ),
            ColumnGuide(
                OPTIONAL,
                "Đơn trọng 1 sản phẩm, đơn vị kg (số, dùng được cả dấu phẩy 52,5 hoặc dấu chấm 52.5). "
                "LƯU Ý: khi cập nhật sản phẩm đã có, để trống ô này sẽ XÓA đơn trọng hiện tại.",
                "68.25",
            ),
            ColumnGuide(
                CONDITIONAL,
                "Đường dẫn (URL) thư mục Google Drive hồ sơ kỹ thuật của sản phẩm, mở thư mục rồi copy từ thanh "
                "địa chỉ. Bắt buộc khi THÊM MỚI; khi cập nhật, để trống = giữ nguyên. "
                "Không được gắn thư mục Hợp đồng / Báo giá bảo mật.",
                "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp",
            ),
            ColumnGuide(
                OPTIONAL,
                "Đang SX hoặc Tạm ngưng. Thêm mới để trống = Đang SX; khi cập nhật để trống = giữ nguyên.",
                "Đang SX",
            ),
        ],
        dropdowns={9: ["Đang SX", "Tạm ngưng"]},
    )
    content = build_template_workbook(
        title=_PRODUCT_SHEET_TITLE,
        notes=[
            "Điền dữ liệu từ DÒNG 2 của sheet đầu tiên. Không đổi tên, không xóa, không đổi thứ tự các cột ở dòng 1.",
            "Danh mục này được nạp THẲNG vào hệ thống, không có bước xem trước — hãy kiểm tra kỹ rồi mới nạp.",
            "Mã khách hàng, mã nhóm SP, họ SP phải ĐÃ CÓ trong hệ thống — tra ở các sheet «Mã Khách hàng», "
            "«Mã Nhóm SP», «Mã Họ SP» (lấy từ dữ liệu thật). Nếu thiếu, hãy tạo ở danh mục tương ứng trước.",
            "Chỉ cần 1 dòng sai thì cả file không được nạp; hệ thống báo rõ số dòng lỗi để bạn sửa rồi nạp lại.",
            "Cột có dấu * là bắt buộc khi THÊM MỚI sản phẩm. Chỉ nhận file .xlsx.",
        ],
        sheets=[spec],
        reference_sheets=[
            (
                "Mã Khách hàng",
                ["Mã Khách hàng", "Tên Khách hàng"],
                [[c.code, c.name] for c in custs],
                [16, 36],
            ),
            (
                "Mã Nhóm SP",
                ["Mã Nhóm SP", "Tên Nhóm SP"],
                [[g.code, g.name] for g in grps],
                [14, 36],
            ),
            (
                "Mã Họ SP",
                ["Mã Họ SP", "Tên Họ sản phẩm"],
                [[f.code, f.name] for f in fams],
                [26, 34],
            ),
        ],
    )
    return xlsx_response(content, "Mau_Import_San_Pham_VICO.xlsx")


@router.post("/import-excel")
async def import_products_excel(
    file: Annotated[UploadFile, File(...)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Tệp Excel trống.")
    # Import tự sinh Mã SP -> dùng chung hàng đợi với Tạo mới / Duyệt đề xuất
    lock_code_sequence(db, LOCK_PRODUCT_CODE)

    try:
        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True)
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail="Không đọc được tệp Excel (.xlsx)."
        ) from exc

    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    if len(rows) < 2:
        raise HTTPException(status_code=400, detail="Tệp Excel chưa có dòng dữ liệu sản phẩm.")

    header_row = [strip_vietnamese_accents(str(h or "")).lower().strip() for h in rows[0]]

    def find_col(*keywords: str, default: int | None = None) -> int | None:
        for idx, h in enumerate(header_row):
            if any(k in h for k in keywords):
                return idx
        return default

    col_code = find_col("ma sp", "product code", default=0)
    col_cust_code = find_col("ma khach", "ma kh", default=1)
    col_cust_name = find_col("ten khach", default=2)
    col_grp_code = find_col("ma nhom", "nhom sp", default=3)
    col_fam = find_col("ho san pham", "ma ho", "ho sp", "family", default=None)
    offset = 1 if col_fam is not None else 0
    col_name = find_col("ten san pham", "ten sp", default=4 + offset)
    col_steel = find_col("mac thep", default=5 + offset)
    col_weight = find_col("don trong", "khoi luong", "weight", default=6 + offset)
    col_drive = find_col("drive", "duong dan", "folder", default=7 + offset)
    col_status = find_col("trang thai", "dang sx", default=8 + offset)

    def cell_str(row: tuple[Any, ...], idx: int | None) -> str:
        if idx is None or idx >= len(row) or row[idx] is None:
            return ""
        return str(row[idx]).strip()

    cust_by_code = {
        c.code.upper(): c for c in db.scalars(select(Customer)).all()
    }
    cust_by_name = {
        strip_vietnamese_accents(c.name).lower().strip(): c
        for c in cust_by_code.values()
    }
    grp_by_code = {
        g.code.upper(): g for g in db.scalars(select(ProductGroup)).all()
    }
    fam_by_code = {
        f.code.upper(): f for f in db.scalars(select(ProductFamily)).all()
    }
    fam_by_name = {
        strip_vietnamese_accents(f.name).lower().strip(): f
        for f in fam_by_code.values()
    }
    existing_by_code = {
        p.code.upper(): p for p in db.scalars(select(Product)).all()
    }

    created_count = 0
    updated_count = 0
    errors: list[str] = []

    for row_num, row in enumerate(rows[1:], start=2):
        if not row or all(c is None or str(c).strip() == "" for c in row):
            continue

        code_val = cell_str(row, col_code)
        cust_code_val = cell_str(row, col_cust_code).upper()
        cust_name_val = cell_str(row, col_cust_name)
        grp_code_val = cell_str(row, col_grp_code).upper()
        fam_raw = cell_str(row, col_fam)
        name_val = cell_str(row, col_name)
        steel_val = cell_str(row, col_steel)
        weight_raw = cell_str(row, col_weight)
        drive_val = cell_str(row, col_drive)
        status_raw = strip_vietnamese_accents(cell_str(row, col_status)).lower()

        resolved_fam_id: int | None = None
        if fam_raw:
            fam_obj = fam_by_code.get(fam_raw.upper().replace(" ", "_")) or fam_by_name.get(
                strip_vietnamese_accents(fam_raw).lower().strip()
            )
            if fam_obj is None:
                errors.append(f"Dòng {row_num}: Không tìm thấy Họ sản phẩm '{fam_raw}'.")
                continue
            resolved_fam_id = fam_obj.id

        weight_kg: float | None = None
        if weight_raw:
            try:
                weight_kg = float(weight_raw.replace(",", "."))
                if weight_kg < 0:
                    raise ValueError("negative")
            except ValueError:
                errors.append(f"Dòng {row_num}: Đơn trọng '{weight_raw}' không hợp lệ.")
                continue

        is_active = True
        if status_raw and any(
            kw in status_raw for kw in ("ngung", "0", "false", "khong", "inactive")
        ):
            is_active = False

        existing_prod = existing_by_code.get(code_val.upper()) if code_val else None
        if existing_prod is not None:
            if name_val:
                existing_prod.name = name_val
            if steel_val:
                existing_prod.steel_grade = steel_val
            if resolved_fam_id is not None:
                existing_prod.product_family_id = resolved_fam_id
            existing_prod.weight_per_piece_kg = weight_kg
            if status_raw:
                existing_prod.is_active_production = is_active
            if drive_val:
                current_excel_ref = _format_drive_ref_for_excel(existing_prod.drive_folder_ref)
                if drive_val != existing_prod.drive_folder_ref and drive_val != current_excel_ref:
                    try:
                        resolved = drive_adapter.resolve_manual_folder_ref(drive_val)
                        existing_prod.drive_folder_ref = resolved["folder_ref"]
                        existing_prod.drive_subfolders_json = None
                    except ValueError as exc:
                        errors.append(f"Dòng {row_num} ({existing_prod.code}): {exc}")
                        continue
            updated_count += 1
            continue

        # Thêm mới sản phẩm
        cust = cust_by_code.get(cust_code_val)
        if cust is None and cust_name_val:
            cust = cust_by_name.get(strip_vietnamese_accents(cust_name_val).lower().strip())
        if cust is None:
            errors.append(
                f"Dòng {row_num}: Không tìm thấy Khách hàng '{cust_code_val or cust_name_val}'."
            )
            continue

        grp = grp_by_code.get(grp_code_val)
        if grp is None:
            errors.append(f"Dòng {row_num}: Không tìm thấy Mã Nhóm SP '{grp_code_val}'.")
            continue

        if not name_val:
            errors.append(f"Dòng {row_num}: Thiếu Tên sản phẩm.")
            continue
        if not steel_val:
            errors.append(f"Dòng {row_num}: Thiếu Mác thép.")
            continue
        if not drive_val:
            errors.append(f"Dòng {row_num}: Thiếu Đường dẫn Folder Google Drive (bắt buộc).")
            continue

        try:
            resolved = drive_adapter.resolve_manual_folder_ref(drive_val)
        except ValueError as exc:
            errors.append(f"Dòng {row_num}: {exc}")
            continue

        if code_val:
            p_code = code_val.upper()
            eff_group = grp
            parts = p_code.split(".")
            m_zz = re.search(r"(\d+)$", parts[1]) if len(parts) >= 2 else None
            zz = int(m_zz.group(1)) if m_zz else None
            doc_codes = None
        else:
            eff_group, zz, _ = _resolve_group_and_sequences(
                db,
                group=grp,
                customer=cust,
                drawing_seq=None,
                part_seq=None,
                is_multi_part_drawing=False,
                is_multi_group_drawing=False,
            )
            p_code = generate_product_code(
                group_code=grp.code,
                customer_code=cust.code,
                drawing_seq=zz,
                is_multi_part_drawing=False,
                is_multi_group_drawing=False,
                part_seq=None,
            )
            doc_codes = generate_accompanying_doc_codes(
                group_code=grp.code,
                customer_code=cust.code,
                drawing_seq=zz,
                is_multi_part_drawing=False,
                is_multi_group_drawing=False,
            )

        new_prod = Product(
            code=p_code,
            name=name_val,
            customer_id=cust.id,
            product_group_id=eff_group.id,
            product_family_id=(
                resolved_fam_id
                if resolved_fam_id is not None
                else _resolve_default_family_id(
                    db, customer=cust, group=eff_group, requested_family_id=None
                )
            ),
            drawing_seq=zz,
            steel_grade=steel_val,
            casting_process="LFC",
            weight_per_piece_kg=weight_kg,
            is_active_production=is_active,
            approval_status="APPROVED",
            current_tech_version_no=1,
            drive_folder_ref=resolved["folder_ref"],
            suggested_doc_codes_json=doc_codes,
            created_by=actor.email,
        )
        db.add(new_prod)
        db.flush()
        db.add(
            ProductTechVersion(
                product_id=new_prod.id,
                version_no=1,
                steel_grade=new_prod.steel_grade,
                casting_process="LFC",
                change_summary="Khởi tạo từ Import Excel (v1)",
                effective_from=date.today(),
                created_by=actor.email,
            )
        )
        existing_by_code[p_code.upper()] = new_prod
        created_count += 1

    if errors:
        db.rollback()
        preview_err = "\n".join(errors[:8])
        more = f"\n... và {len(errors) - 8} lỗi khác." if len(errors) > 8 else ""
        raise HTTPException(status_code=400, detail=f"Lỗi dữ liệu Excel:\n{preview_err}{more}")

    record_audit_log(
        db,
        entity_type="PRODUCT_EXCEL_IMPORT",
        entity_id="batch",
        action="IMPORT_EXCEL",
        actor=actor,
        after_json={"created_count": created_count, "updated_count": updated_count},
    )
    db.commit()
    return {"created_count": created_count, "updated_count": updated_count}
