"""Add password authentication columns to users table

Revision ID: 0019_user_password_auth
Revises: 0018_bm0402_line_requirements
Create Date: 2026-12-04 10:45:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0019_user_password_auth"
down_revision = "0018_bm0402_line_requirements"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("password_hash", sa.String(length=255), nullable=True))
    op.add_column(
        "users",
        sa.Column(
            "must_change_password",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "users",
        sa.Column("password_updated_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("users", "password_updated_at")
    op.drop_column("users", "must_change_password")
    op.drop_column("users", "password_hash")
