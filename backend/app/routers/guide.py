from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User
from app.security import get_current_user, get_permissions_for_role
from app.services.user_guide import (
    IMAGE_DIR,
    OWN_CHAPTER_BY_ROLE,
    VIEW_ALL_ROLES,
    article_images,
    build_guide_docx,
    guide_payload,
    load_guide,
    public_articles,
    visible_articles,
)

router = APIRouter(prefix="/api/guide", tags=["user-guide"])

DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _image_response(name: str, articles: list[dict[str, Any]], scope: str) -> FileResponse:
    # Chỉ phục vụ tên ảnh có trong các bài được xem nên không thể trỏ ra ngoài thư mục ảnh
    if not any(name in article_images(a) for a in articles):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh hướng dẫn.")
    return FileResponse(
        IMAGE_DIR / name,
        media_type="image/webp",
        headers={"Cache-Control": f"{scope}, max-age=604800", "Vary": "Authorization"},
    )


@router.get("/public")
def get_public_guide() -> dict[str, Any]:
    """Phần xem được ở màn hình đăng nhập: cách đăng nhập và cài app."""
    return guide_payload(public_articles(), can_view_all=False, own_chapter=None, errors={})


@router.get("/public/images/{name}")
def get_public_guide_image(name: str) -> FileResponse:
    return _image_response(name, public_articles(), "public")


@router.get("")
def get_guide(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    permissions = get_permissions_for_role(db, user.role_code)
    return guide_payload(
        visible_articles(user, permissions, include_all=True),
        can_view_all=user.role_code in VIEW_ALL_ROLES,
        own_chapter=OWN_CHAPTER_BY_ROLE.get(user.role_code),
        errors=load_guide()["errors"],
    )


@router.get("/images/{name}")
def get_guide_image(
    name: str,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> FileResponse:
    permissions = get_permissions_for_role(db, user.role_code)
    return _image_response(name, visible_articles(user, permissions, include_all=True), "private")


@router.get("/word")
def download_guide_word(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    all_roles: Annotated[bool, Query()] = False,
) -> Response:
    permissions = get_permissions_for_role(db, user.role_code)
    articles = visible_articles(user, permissions, include_all=all_roles)
    return Response(
        content=build_guide_docx(tuple(a["id"] for a in articles)),
        media_type=DOCX_MEDIA_TYPE,
        headers={"Content-Disposition": 'attachment; filename="HDSD_VICO_QMS.docx"'},
    )
