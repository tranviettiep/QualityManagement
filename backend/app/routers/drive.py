from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import Product, User
from app.security import require_permission
from app.services.audit import record_audit_log
from app.services.drive_adapter import (
    PRODUCT_REQUIRED_SUBFOLDERS,
    RAG_ALLOWED_SUBFOLDERS,
    RAG_FORBIDDEN_SUBFOLDERS,
    DriveAdapter,
    get_drive_adapter,
)

router = APIRouter(prefix="/api/drive", tags=["drive"])


class SyncDriveRequest(BaseModel):
    existing_folder_ref: str | None = None


class ManualDriveFolderRequest(BaseModel):
    folder_url_or_ref: str | None = None


@router.get("/policy")
def get_drive_policy(
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    return {
        "backend": drive_adapter.backend_name,
        "required_subfolders": list(PRODUCT_REQUIRED_SUBFOLDERS),
        "rag_allowed_subfolders": sorted(RAG_ALLOWED_SUBFOLDERS),
        "rag_forbidden_subfolders": sorted(RAG_FORBIDDEN_SUBFOLDERS),
    }


@router.get("/products/{product_id}/inspect")
def inspect_product_drive_folder(
    product_id: int,
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")
    if not prod.drive_folder_ref:
        return {
            "exists": False,
            "backend": drive_adapter.backend_name,
            "folder_ref": None,
            "subfolders": [],
            "rag_eligible_files": [],
        }

    info = drive_adapter.inspect_product_folder(prod.drive_folder_ref)
    rag_files = drive_adapter.list_rag_allowed_files(prod.drive_folder_ref)
    info["rag_eligible_files"] = [f.__dict__ for f in rag_files]
    return info


@router.post("/products/{product_id}/sync")
def sync_product_drive_folder(
    product_id: int,
    payload: SyncDriveRequest,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    prod = db.scalar(
        select(Product)
        .options(selectinload(Product.customer))
        .where(Product.id == product_id)
    )
    if prod is None or prod.customer is None:
        raise HTTPException(
            status_code=404, detail="Không tìm thấy sản phẩm hoặc sản phẩm chưa gán Khách hàng."
        )

    target_existing = payload.existing_folder_ref or prod.drive_folder_ref
    try:
        tree = drive_adapter.ensure_product_folder_tree(
            customer_folder_name=prod.customer.drive_folder_name or f"{prod.customer.code} - {prod.customer.name}",
            product_folder_name=f"{prod.code} - {prod.name}",
            existing_folder_ref=target_existing,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    prod.drive_folder_ref = tree.folder_ref
    prod.drive_subfolders_json = tree.subfolders
    record_audit_log(
        db,
        entity_type="PRODUCT_DRIVE",
        entity_id=prod.code,
        action="SYNC_DRIVE_TREE",
        actor=actor,
        after_json={
            "backend": tree.backend,
            "folder_ref": tree.folder_ref,
            "subfolders": tree.subfolders,
        },
    )
    db.commit()

    info = drive_adapter.inspect_product_folder(tree.folder_ref)
    rag_files = drive_adapter.list_rag_allowed_files(tree.folder_ref)
    info["rag_eligible_files"] = [f.__dict__ for f in rag_files]
    return info


@router.put("/products/{product_id}/manual-folder")
def set_manual_product_drive_folder(
    product_id: int,
    payload: ManualDriveFolderRequest,
    actor: Annotated[User, Depends(require_permission("catalog.manage"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> dict[str, Any]:
    prod = db.get(Product, product_id)
    if prod is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm.")

    before_ref = prod.drive_folder_ref
    raw = (payload.folder_url_or_ref or "").strip()
    if not raw:
        prod.drive_folder_ref = None
        prod.drive_subfolders_json = None
        record_audit_log(
            db,
            entity_type="PRODUCT_DRIVE",
            entity_id=prod.code,
            action="CLEAR_MANUAL_DRIVE_FOLDER",
            actor=actor,
            before_json={"folder_ref": before_ref},
            after_json={"folder_ref": None},
        )
        db.commit()
        return {
            "exists": False,
            "backend": drive_adapter.backend_name,
            "folder_ref": None,
            "web_link": None,
            "subfolders": [],
            "rag_eligible_files": [],
        }

    try:
        resolved = drive_adapter.resolve_manual_folder_ref(raw)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    prod.drive_folder_ref = resolved["folder_ref"]
    prod.drive_subfolders_json = None
    record_audit_log(
        db,
        entity_type="PRODUCT_DRIVE",
        entity_id=prod.code,
        action="SET_MANUAL_DRIVE_FOLDER",
        actor=actor,
        before_json={"folder_ref": before_ref},
        after_json={
            "backend": drive_adapter.backend_name,
            "folder_ref": prod.drive_folder_ref,
            "display_path": resolved.get("display_path"),
        },
    )
    db.commit()

    info = drive_adapter.inspect_product_folder(prod.drive_folder_ref)
    rag_files = drive_adapter.list_rag_allowed_files(prod.drive_folder_ref)
    info["rag_eligible_files"] = [f.__dict__ for f in rag_files]
    return info


@router.get("/products/{product_id}/suggest-legacy")
def suggest_legacy_drive_folders(
    product_id: int,
    _: Annotated[User, Depends(require_permission("catalog.view"))],
    db: Annotated[Session, Depends(get_db)],
    drive_adapter: Annotated[DriveAdapter, Depends(get_drive_adapter)],
) -> list[dict[str, Any]]:
    prod = db.scalar(
        select(Product)
        .options(selectinload(Product.customer), selectinload(Product.aliases))
        .where(Product.id == product_id)
    )
    if prod is None or prod.customer is None:
        raise HTTPException(
            status_code=404, detail="Không tìm thấy sản phẩm hoặc khách hàng."
        )

    candidates = drive_adapter.scan_and_suggest_legacy_folders(
        customer_name=prod.customer.name,
        customer_aliases=prod.customer.legacy_aliases or [],
        product_code=prod.code,
        product_name=prod.name,
        product_aliases=[a.alias_name for a in prod.aliases],
    )
    return [c.__dict__ for c in candidates]
