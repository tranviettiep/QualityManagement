"""Add ThingsBoard configuration fields to edge_device_configs

Revision ID: 0021_thingsboard_config
Revises: 0020_lfc_vacuum_plans
Create Date: 2026-12-05 16:05:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0021_thingsboard_config"
down_revision = "0020_lfc_vacuum_plans"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "edge_device_configs",
        sa.Column("tb_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "edge_device_configs",
        sa.Column("tb_base_url", sa.String(length=255), nullable=False, server_default=""),
    )
    op.add_column(
        "edge_device_configs",
        sa.Column(
            "tb_device_id",
            sa.String(length=64),
            nullable=False,
            server_default="79c167e0-f089-11f1-932e-8de2b05d79fd",
        ),
    )
    op.add_column(
        "edge_device_configs",
        sa.Column(
            "tb_device_name",
            sa.String(length=120),
            nullable=False,
            server_default="DUC01_VACUUM_PUMP",
        ),
    )
    op.add_column(
        "edge_device_configs",
        sa.Column("tb_username", sa.String(length=150), nullable=False, server_default=""),
    )
    op.add_column(
        "edge_device_configs",
        sa.Column("tb_password", sa.String(length=255), nullable=False, server_default=""),
    )
    op.add_column(
        "edge_device_configs",
        sa.Column(
            "tb_device_access_token",
            sa.String(length=255),
            nullable=False,
            server_default="",
        ),
    )
    op.add_column(
        "edge_device_configs",
        sa.Column(
            "tb_pressure_unit",
            sa.String(length=24),
            nullable=False,
            server_default="auto",
        ),
    )
    op.add_column(
        "edge_device_configs",
        sa.Column("tb_last_sync_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "edge_device_configs",
        sa.Column("tb_last_status_json", sa.JSON(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("edge_device_configs", "tb_last_status_json")
    op.drop_column("edge_device_configs", "tb_last_sync_at")
    op.drop_column("edge_device_configs", "tb_pressure_unit")
    op.drop_column("edge_device_configs", "tb_device_access_token")
    op.drop_column("edge_device_configs", "tb_password")
    op.drop_column("edge_device_configs", "tb_username")
    op.drop_column("edge_device_configs", "tb_device_name")
    op.drop_column("edge_device_configs", "tb_device_id")
    op.drop_column("edge_device_configs", "tb_base_url")
    op.drop_column("edge_device_configs", "tb_enabled")
