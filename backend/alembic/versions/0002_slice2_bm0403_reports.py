"""Slice 2: BM.KTCN.04.03 daily reports, report lines, defect sub-rows, photo attachments

Revision ID: 0002_slice2_bm0403_reports
Revises: 0001_slice1_foundation
Create Date: 2026-10-25

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_slice2_bm0403_reports"
down_revision: Union[str, None] = "0001_slice1_foundation"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "daily_reports",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("workshop_unit_id", sa.Integer(), nullable=False),
        sa.Column("form_code", sa.String(length=32), nullable=False),
        sa.Column("report_date", sa.Date(), nullable=False),
        sa.Column("shift_code", sa.String(length=50), nullable=False),
        sa.Column("shift_label", sa.String(length=120), nullable=False),
        sa.Column("reporter_name", sa.String(length=150), nullable=False, server_default=""),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="SUBMITTED"),
        sa.Column(
            "submitted_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("unlocked_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("album_share_token", sa.String(length=64), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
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
        sa.ForeignKeyConstraint(["workshop_unit_id"], ["workshop_units.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "workshop_unit_id",
            "report_date",
            "shift_code",
            name="uq_daily_report_ws_date_shift",
        ),
        sa.UniqueConstraint("album_share_token"),
    )
    op.create_index("ix_daily_reports_workshop_unit_id", "daily_reports", ["workshop_unit_id"])
    op.create_index("ix_daily_reports_form_code", "daily_reports", ["form_code"])
    op.create_index("ix_daily_reports_report_date", "daily_reports", ["report_date"])
    op.create_index("ix_daily_reports_album_share_token", "daily_reports", ["album_share_token"])

    op.create_table(
        "report_lines",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("daily_report_id", sa.Integer(), nullable=False),
        sa.Column("line_no", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("heat_code", sa.String(length=64), nullable=True),
        sa.Column("evaluated_qty", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_100_pass", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["daily_report_id"], ["daily_reports.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_report_lines_daily_report_id", "report_lines", ["daily_report_id"])
    op.create_index("ix_report_lines_product_id", "report_lines", ["product_id"])

    op.create_table(
        "report_defect_rows",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("report_line_id", sa.Integer(), nullable=False),
        sa.Column("row_order", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("rework_defect_type_id", sa.Integer(), nullable=True),
        sa.Column("scrap_defect_type_id", sa.Integer(), nullable=True),
        sa.Column("pass_qty", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("rework_qty", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("scrap_qty", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "is_pass_manual_override",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column("handling_mode", sa.String(length=32), nullable=True),
        sa.Column("defect_location_id", sa.Integer(), nullable=True),
        sa.Column("previous_rate_pct", sa.Float(), nullable=True),
        sa.Column("trend_vs_previous", sa.String(length=32), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["report_line_id"], ["report_lines.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["rework_defect_type_id"], ["defect_types.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["scrap_defect_type_id"], ["defect_types.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["defect_location_id"], ["defect_locations.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_report_defect_rows_report_line_id", "report_defect_rows", ["report_line_id"])
    op.create_index("ix_report_defect_rows_rework_defect_type_id", "report_defect_rows", ["rework_defect_type_id"])
    op.create_index("ix_report_defect_rows_scrap_defect_type_id", "report_defect_rows", ["scrap_defect_type_id"])

    op.create_table(
        "attachments",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("report_defect_row_id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("stored_filename", sa.String(length=255), nullable=False),
        sa.Column("mime_type", sa.String(length=80), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("drive_backend", sa.String(length=32), nullable=False),
        sa.Column("drive_file_ref", sa.String(length=500), nullable=False),
        sa.Column("drive_web_link", sa.String(length=500), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["report_defect_row_id"], ["report_defect_rows.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_attachments_report_defect_row_id", "attachments", ["report_defect_row_id"]
    )
    op.create_index("ix_attachments_product_id", "attachments", ["product_id"])


def downgrade() -> None:
    op.drop_table("attachments")
    op.drop_table("report_defect_rows")
    op.drop_table("report_lines")
    op.drop_table("daily_reports")
