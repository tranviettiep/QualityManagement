"""Create piecework_claim_sheets and piecework_entries tables

Revision ID: 0016_piecework_claims
Revises: 0015_material_catalog_overrides
Create Date: 2026-11-08 12:15:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0016_piecework_claims"
down_revision = "0015_material_catalog_overrides"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "piecework_claim_sheets",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=50), nullable=False),
        sa.Column("workshop_unit_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column(
            "status",
            sa.String(length=32),
            server_default=sa.text("'DRAFT'"),
            nullable=False,
        ),
        sa.Column(
            "prepared_by",
            sa.String(length=150),
            server_default=sa.text("''"),
            nullable=False,
        ),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("kscl_verified_by", sa.String(length=150), nullable=True),
        sa.Column("kscl_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("kscl_note", sa.Text(), nullable=True),
        sa.Column("approved_by", sa.String(length=150), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("approval_note", sa.Text(), nullable=True),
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
        sa.ForeignKeyConstraint(
            ["workshop_unit_id"], ["workshop_units.id"], ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_piecework_claim_sheets_code",
        "piecework_claim_sheets",
        ["code"],
        unique=True,
    )
    op.create_index(
        "ix_piecework_claim_sheets_workshop_unit_id",
        "piecework_claim_sheets",
        ["workshop_unit_id"],
    )
    op.create_index(
        "ix_piecework_claim_sheets_period_start",
        "piecework_claim_sheets",
        ["period_start"],
    )
    op.create_index(
        "ix_piecework_claim_sheets_period_end",
        "piecework_claim_sheets",
        ["period_end"],
    )
    op.create_index(
        "ix_piecework_claim_sheets_status",
        "piecework_claim_sheets",
        ["status"],
    )

    op.create_table(
        "piecework_entries",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("workshop_unit_id", sa.Integer(), nullable=False),
        sa.Column("claim_sheet_id", sa.Integer(), nullable=True),
        sa.Column("source_defect_row_id", sa.Integer(), nullable=True),
        sa.Column("entry_date", sa.Date(), nullable=False),
        sa.Column("item_type", sa.String(length=16), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("defect_type_id", sa.Integer(), nullable=True),
        sa.Column(
            "cause_text",
            sa.String(length=500),
            server_default=sa.text("''"),
            nullable=False,
        ),
        sa.Column(
            "handover_destination",
            sa.String(length=150),
            server_default=sa.text("''"),
            nullable=False,
        ),
        sa.Column("piece_serial_code", sa.String(length=100), nullable=True),
        sa.Column("weight_kg", sa.Float(), nullable=True),
        sa.Column("stage_completion_pct", sa.Float(), nullable=True),
        sa.Column("unit_price_vnd", sa.Float(), nullable=True),
        sa.Column("amount_vnd", sa.Integer(), nullable=True),
        sa.Column(
            "quantity",
            sa.Integer(),
            server_default=sa.text("1"),
            nullable=False,
        ),
        sa.Column("rework_hours", sa.Float(), nullable=True),
        sa.Column(
            "kcs_verified",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column("kcs_verified_by", sa.String(length=150), nullable=True),
        sa.Column("kcs_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("workshop_preparer_name", sa.String(length=150), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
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
        sa.ForeignKeyConstraint(
            ["workshop_unit_id"], ["workshop_units.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["claim_sheet_id"], ["piecework_claim_sheets.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["source_defect_row_id"], ["report_defect_rows.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["product_id"], ["products.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["defect_type_id"], ["defect_types.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_piecework_entries_workshop_unit_id",
        "piecework_entries",
        ["workshop_unit_id"],
    )
    op.create_index(
        "ix_piecework_entries_claim_sheet_id",
        "piecework_entries",
        ["claim_sheet_id"],
    )
    op.create_index(
        "ix_piecework_entries_source_defect_row_id",
        "piecework_entries",
        ["source_defect_row_id"],
    )
    op.create_index(
        "ix_piecework_entries_entry_date",
        "piecework_entries",
        ["entry_date"],
    )
    op.create_index(
        "ix_piecework_entries_item_type",
        "piecework_entries",
        ["item_type"],
    )
    op.create_index(
        "ix_piecework_entries_product_id",
        "piecework_entries",
        ["product_id"],
    )
    op.create_index(
        "ix_piecework_entries_piece_serial_code",
        "piecework_entries",
        ["piece_serial_code"],
    )


def downgrade() -> None:
    op.drop_index("ix_piecework_entries_piece_serial_code", table_name="piecework_entries")
    op.drop_index("ix_piecework_entries_product_id", table_name="piecework_entries")
    op.drop_index("ix_piecework_entries_item_type", table_name="piecework_entries")
    op.drop_index("ix_piecework_entries_entry_date", table_name="piecework_entries")
    op.drop_index("ix_piecework_entries_source_defect_row_id", table_name="piecework_entries")
    op.drop_index("ix_piecework_entries_claim_sheet_id", table_name="piecework_entries")
    op.drop_index("ix_piecework_entries_workshop_unit_id", table_name="piecework_entries")
    op.drop_table("piecework_entries")

    op.drop_index("ix_piecework_claim_sheets_status", table_name="piecework_claim_sheets")
    op.drop_index("ix_piecework_claim_sheets_period_end", table_name="piecework_claim_sheets")
    op.drop_index("ix_piecework_claim_sheets_period_start", table_name="piecework_claim_sheets")
    op.drop_index("ix_piecework_claim_sheets_workshop_unit_id", table_name="piecework_claim_sheets")
    op.drop_index("ix_piecework_claim_sheets_code", table_name="piecework_claim_sheets")
    op.drop_table("piecework_claim_sheets")
