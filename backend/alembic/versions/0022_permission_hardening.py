"""Album link expiry; ADMIN no longer approves piecework claims by default

Revision ID: 0022_permission_hardening
Revises: 0021_thingsboard_config
Create Date: 2026-12-14 12:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0022_permission_hardening"
down_revision = "0021_thingsboard_config"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Link album đã gửi trước đây còn dùng được thêm 30 ngày kể từ lúc nâng cấp
    op.add_column(
        "daily_reports",
        sa.Column(
            "album_expires_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now() + interval '30 days'"),
        ),
    )
    op.execute(
        "UPDATE role_permissions SET is_allowed = false, updated_by = 'migration_0022' "
        "WHERE role_code = 'ADMIN' AND permission_key = 'piecework.approve_tech_director'"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE role_permissions SET is_allowed = true, updated_by = 'migration_0022' "
        "WHERE role_code = 'ADMIN' AND permission_key = 'piecework.approve_tech_director'"
    )
    op.execute(
        "DELETE FROM role_permissions WHERE permission_key IN "
        "('tech_meeting.view_complaints', 'product_dossier.edit')"
    )
    op.drop_column("daily_reports", "album_expires_at")
