from datetime import date
import mimetypes
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import Attachment, Product, User
from app.security import has_permission, require_permission
from app.services.image_upload import read_images
from app.services.ai_product_chat_service import (
    build_product_workspace_bundle,
    list_active_product_chat_summaries,
)
from app.services.nccn_dossier_service import (
    build_nccn_product_dossier,
    list_approved_products_for_nccn,
)
from app.services.audit import record_audit_log
from app.services.drive_adapter import (
    DriveAdapter,
    RAG_FORBIDDEN_SUBFOLDERS,
    extract_google_drive_id,
    get_drive_adapter,
    get_local_sandbox_adapter,
    is_safe_image_filename,
)
from app.services.kb_service import sync_drive_hdcn_to_kb

router = APIRouter(prefix="/api/ai-chat", tags=["product-dossier"])


def _workspace_bundle(
    db: Session, user: User, product_id: int, drive_adapter: DriveAdapter
) -> dict[str, Any]:
    return build_product_workspace_bundle(
        db,
        product_id,
        drive_adapter=drive_adapter,
        can_view_restricted=has_permission(db, user, "kb.view_restricted"),
    )


@router.get("/status")
def get_product_dossier_status(
    user: Annotated[User, Depends(require_permission("ai_chat.access"))],
) -> dict[str, object]:
    """Khóa cứng HTTP 403 đối với tài khoản Phân xưởng (PHAN_XUONG)."""
    return {
        "enabled": True,
        "viewer_email": user.email,
        "viewer_role": user.role_code,
        "message": "Hồ sơ Kỹ thuật Sản phẩm sẵn sàng (dành cho NCCN, BGĐ & Admin).",
    }


@router.get("/products")
def list_active_products_dossier_endpoint(
    _: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> list[dict[str, Any]]:
    return list_active_product_chat_summaries(db, drive_adapter=drive_adapter)


@router.get("/nccn-dossier/products")
def list_nccn_dossier_products_endpoint(
    _: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
) -> list[dict[str, Any]]:
    """Danh sách toàn bộ sản phẩm đã duyệt cho Plugin Giáo sư đúc VICO (không lộ thông tin thương mại)."""
    return list_approved_products_for_nccn(db)


@router.get("/nccn-dossier/lookup")
def lookup_nccn_product_dossier_endpoint(
    q: Annotated[str, Query(min_length=1, max_length=200)],
    actor: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Hồ sơ 360° sản phẩm chỉ-đọc qua HTTP API cho Plugin Giáo sư đúc VICO."""
    return build_nccn_product_dossier(db, viewer=actor, query=q)


@router.get("/products/{product_id}/workspace")
def get_product_workspace_bundle_endpoint(
    product_id: int,
    actor: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    return _workspace_bundle(db, actor, product_id, drive_adapter)


def _ensure_product_drive_tree_if_missing(
    db: Session,
    prod: Product,
    drive_adapter: DriveAdapter,
) -> None:
    """Create missing standard Drive folder tree or missing required subfolders."""
    has_valid_ref = bool(prod.drive_folder_ref) and (
        drive_adapter.backend_name != "google_drive"
        or bool(extract_google_drive_id(prod.drive_folder_ref))
    )
    needs_tree = not has_valid_ref
    if has_valid_ref:
        inspected = drive_adapter.inspect_product_folder(prod.drive_folder_ref or "")
        if inspected.get("exists") and inspected.get("missing_required_subfolders"):
            needs_tree = True
    if needs_tree:
        cust_folder = (
            f"{prod.customer.code} - {prod.customer.name}" if prod.customer else "VICO"
        )
        prod_folder = f"{prod.code} - {prod.name}"
        tree = drive_adapter.ensure_product_folder_tree(
            customer_folder_name=cust_folder,
            product_folder_name=prod_folder,
            existing_folder_ref=prod.drive_folder_ref if has_valid_ref else None,
        )
        prod.drive_folder_ref = tree.folder_ref
        prod.drive_subfolders_json = tree.subfolders
        db.flush()


@router.post("/products/{product_id}/sync-drive")
def sync_product_drive_folder_endpoint(
    product_id: int,
    actor: Annotated[User, Depends(require_permission("product_dossier.edit"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    prod = db.scalar(
        select(Product)
        .options(selectinload(Product.customer))
        .where(Product.id == product_id)
    )
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")

    _ensure_product_drive_tree_if_missing(db, prod, drive_adapter)

    sync_res = sync_drive_hdcn_to_kb(
        db,
        drive_adapter=drive_adapter,
        actor_email=actor.email,
        product_id=prod.id,
    )
    if sync_res["skipped_folders"]:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Không đồng bộ được thư mục Drive của {prod.code}: "
                f"{sync_res['skipped_folders'][0]['reason']}. Vui lòng kiểm tra lại liên kết thư mục."
            ),
        )
    record_audit_log(
        db,
        entity_type="PRODUCT_DRIVE_SYNC",
        entity_id=prod.id,
        action="SYNC_DRIVE_DOSSIER",
        actor=actor,
        after_json={"drive_folder_ref": prod.drive_folder_ref},
    )
    db.commit()
    return _workspace_bundle(db, actor, product_id, drive_adapter)


@router.post("/products/{product_id}/drive-photos")
async def upload_product_dossier_drive_photos(
    product_id: int,
    files: Annotated[list[UploadFile], File(...)],
    actor: Annotated[User, Depends(require_permission("product_dossier.edit"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
    batch_label: Annotated[str | None, Form()] = None,
) -> dict[str, Any]:
    prod = db.scalar(
        select(Product)
        .options(selectinload(Product.customer))
        .where(Product.id == product_id)
    )
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")

    _ensure_product_drive_tree_if_missing(db, prod, drive_adapter)

    batch_name = (
        batch_label.strip()
        if batch_label and batch_label.strip()
        else f"{date.today().isoformat()}_Ho_so_SP"
    )
    uploaded_names: list[str] = []
    for image in await read_images(files, "field_photo.jpg"):
        stored = drive_adapter.save_defect_photo(
            product_folder_ref=prod.drive_folder_ref,
            batch_folder_name=batch_name,
            original_filename=image.filename,
            content=image.content,
            mime_type=image.mime_type,
        )
        uploaded_names.append(stored.stored_filename)

    if not uploaded_names:
        raise HTTPException(status_code=400, detail="Không có ảnh hợp lệ để tải lên.")

    record_audit_log(
        db,
        entity_type="PRODUCT_DRIVE_PHOTO",
        entity_id=prod.id,
        action="UPLOAD_DOSSIER_PHOTOS",
        actor=actor,
        after_json={
            "drive_folder_ref": prod.drive_folder_ref,
            "batch_name": batch_name,
            "uploaded_count": len(uploaded_names),
            "files": uploaded_names,
        },
    )
    db.commit()
    return _workspace_bundle(db, actor, product_id, drive_adapter)


@router.delete("/products/{product_id}/drive-photo")
def delete_product_dossier_drive_photo(
    product_id: int,
    file_ref: Annotated[str, Query(min_length=1)],
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    """Xóa ảnh hiện trường tải nhầm. Ảnh đang gắn với phiếu báo cáo phải xóa từ chính phiếu đó."""
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")

    if db.scalar(select(Attachment.id).where(Attachment.drive_file_ref == file_ref).limit(1)):
        raise HTTPException(
            status_code=409,
            detail="Ảnh này đang gắn với một phiếu báo cáo. Hãy xóa ảnh từ phiếu báo cáo đó.",
        )

    # Chỉ xóa được ảnh thật sự nằm trong thư mục của đúng sản phẩm này
    photos = (
        drive_adapter.list_defect_photos_in_drive(prod.drive_folder_ref)
        if prod.drive_folder_ref
        else []
    )
    photo = next((p for p in photos if p["file_ref"] == file_ref), None)
    if photo is None:
        raise HTTPException(
            status_code=404, detail="Không tìm thấy ảnh trong thư mục của sản phẩm này."
        )

    drive_adapter.delete_defect_photo(file_ref)
    record_audit_log(
        db,
        entity_type="PRODUCT_DRIVE_PHOTO",
        entity_id=prod.id,
        action="DELETE_DOSSIER_PHOTO",
        actor=actor,
        before_json={
            "file_ref": file_ref,
            "name": photo["name"],
            "batch_folder": photo["batch_folder"],
        },
    )
    db.commit()
    return _workspace_bundle(db, actor, product_id, drive_adapter)


@router.get("/products/{product_id}/drive-photo")
def stream_product_drive_photo_endpoint(
    product_id: int,
    file_ref: Annotated[str, Query(min_length=1)],
    _: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> Response:
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")
    if any(forb in file_ref for forb in RAG_FORBIDDEN_SUBFOLDERS):
        raise HTTPException(
            status_code=403,
            detail="Truy cập bị từ chối: Thư mục Hợp đồng bị khóa bảo mật.",
        )
    if (
        drive_adapter.backend_name == "local_sandbox"
        and prod.drive_folder_ref
        and (
            not file_ref.startswith(f"{prod.drive_folder_ref}/")
            or not is_safe_image_filename(file_ref.rsplit("/", 1)[-1])
        )
    ):
        raise HTTPException(
            status_code=403,
            detail="Chỉ cho phép xem ảnh hợp lệ trong thư mục của sản phẩm này.",
        )

    try:
        if drive_adapter.backend_name == "google_drive" and not extract_google_drive_id(file_ref):
            raw_bytes = get_local_sandbox_adapter().read_photo_bytes(file_ref)
        else:
            raw_bytes = drive_adapter.read_photo_bytes(file_ref)
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    guessed_mime, _ = mimetypes.guess_type(file_ref)
    return Response(
        content=raw_bytes,
        media_type=guessed_mime or "image/jpeg",
    )
