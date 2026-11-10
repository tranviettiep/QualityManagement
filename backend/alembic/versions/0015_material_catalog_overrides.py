"""Create material_catalog_overrides table for NCCN Material Catalog

Revision ID: 0015_material_catalog_overrides
Revises: 0014_customer_complaints
Create Date: 2026-11-06 17:40:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0015_material_catalog_overrides"
down_revision = "0014_customer_complaints"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "material_catalog_overrides",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("vk_key", sa.Integer(), nullable=False),
        sa.Column("material_name", sa.String(length=200), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=True),
        sa.Column("updated_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_material_catalog_overrides_vk_key",
        "material_catalog_overrides",
        ["vk_key"],
        unique=True,
    )
    op.create_index(
        "ix_material_catalog_overrides_material_name",
        "material_catalog_overrides",
        ["material_name"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_material_catalog_overrides_material_name",
        table_name="material_catalog_overrides",
    )
    op.drop_index(
        "ix_material_catalog_overrides_vk_key",
        table_name="material_catalog_overrides",
    )
    op.drop_table("material_catalog_overrides")
