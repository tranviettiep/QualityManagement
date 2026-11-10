import mimetypes
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import Product, User
from app.security import require_permission
from app.services.ai_product_chat_service import (
    build_product_workspace_bundle,
    list_active_product_chat_summaries,
)
from app.services.audit import record_audit_log
from app.services.drive_adapter import (
    DriveAdapter,
    RAG_FORBIDDEN_SUBFOLDERS,
    get_drive_adapter,
)
from app.services.kb_service import sync_drive_hdcn_to_kb

router = APIRouter(prefix="/api/ai-chat", tags=["product-dossier"])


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


@router.get("/products/{product_id}/workspace")
def get_product_workspace_bundle_endpoint(
    product_id: int,
    _: Annotated[User, Depends(require_permission("ai_chat.access"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    return build_product_workspace_bundle(db, product_id, drive_adapter=drive_adapter)


@router.post("/products/{product_id}/sync-drive")
def sync_product_drive_folder_endpoint(
    product_id: int,
    actor: Annotated[User, Depends(require_permission("ai_chat.access"))],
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

    if not prod.drive_folder_ref:
        cust_folder = (
            f"{prod.customer.code} - {prod.customer.name}" if prod.customer else "VICO"
        )
        prod_folder = f"{prod.code} - {prod.name}"
        tree = drive_adapter.ensure_product_folder_tree(
            customer_folder_name=cust_folder,
            product_folder_name=prod_folder,
        )
        prod.drive_folder_ref = tree.folder_ref
        prod.drive_subfolders_json = tree.subfolders
        db.flush()

    sync_drive_hdcn_to_kb(
        db,
        drive_adapter=drive_adapter,
        actor_email=actor.email,
        product_id=prod.id,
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
    return build_product_workspace_bundle(db, product_id, drive_adapter=drive_adapter)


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
        and not file_ref.startswith(f"{prod.drive_folder_ref}/Ảnh lỗi")
    ):
        raise HTTPException(
            status_code=403,
            detail="Chỉ cho phép xem ảnh trong thư mục Ảnh lỗi của sản phẩm này.",
        )

    try:
        raw_bytes = drive_adapter.read_photo_bytes(file_ref)
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    guessed_mime, _ = mimetypes.guess_type(file_ref)
    return Response(
        content=raw_bytes,
        media_type=guessed_mime or "image/jpeg",
    )
