"""Add ISO 9001:2015 Clauses 8.7 & 10.2 closed-loop fields to defect_tickets and recommendation_versions

Revision ID: 0011_iso9001_kph_closed_loop
Revises: 0010_rename_vd_to_kph
Create Date: 2026-11-03 16:48:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0011_iso9001_kph_closed_loop"
down_revision = "0010_rename_vd_to_kph"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "defect_tickets",
        sa.Column("source_type", sa.String(length=32), server_default="INTERNAL", nullable=False),
    )
    op.add_column(
        "defect_tickets",
        sa.Column(
            "workshop_unit_id",
            sa.Integer(),
            sa.ForeignKey("workshop_units.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index("ix_defect_tickets_workshop_unit_id", "defect_tickets", ["workshop_unit_id"])
    op.add_column(
        "defect_tickets",
        sa.Column("batch_or_po_ref", sa.String(length=120), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("affected_qty", sa.Integer(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("quarantine_area", sa.String(length=255), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("source_note", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("disposition_type", sa.String(length=32), server_default="REWORK", nullable=False),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("concession_approved_by", sa.String(length=255), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("rework_verified_pass_qty", sa.Integer(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("rework_verified_scrap_qty", sa.Integer(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("rework_verified_by", sa.String(length=150), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("rework_verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("rework_verification_note", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("horizontal_check_note", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("effectiveness_evidence", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("rate_before_pct", sa.Float(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("rate_after_pct", sa.Float(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("closed_by", sa.String(length=150), nullable=True),
    )

    op.add_column(
        "recommendation_versions",
        sa.Column("action_owner", sa.String(length=150), nullable=True),
    )
    op.add_column(
        "recommendation_versions",
        sa.Column("due_date", sa.Date(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("recommendation_versions", "due_date")
    op.drop_column("recommendation_versions", "action_owner")

    op.drop_column("defect_tickets", "closed_by")
    op.drop_column("defect_tickets", "rate_after_pct")
    op.drop_column("defect_tickets", "rate_before_pct")
    op.drop_column("defect_tickets", "effectiveness_evidence")
    op.drop_column("defect_tickets", "horizontal_check_note")
    op.drop_column("defect_tickets", "rework_verification_note")
    op.drop_column("defect_tickets", "rework_verified_at")
    op.drop_column("defect_tickets", "rework_verified_by")
    op.drop_column("defect_tickets", "rework_verified_scrap_qty")
    op.drop_column("defect_tickets", "rework_verified_pass_qty")
    op.drop_column("defect_tickets", "concession_approved_by")
    op.drop_column("defect_tickets", "disposition_type")
    op.drop_column("defect_tickets", "source_note")
    op.drop_column("defect_tickets", "quarantine_area")
    op.drop_column("defect_tickets", "affected_qty")
    op.drop_column("defect_tickets", "batch_or_po_ref")
    op.drop_index("ix_defect_tickets_workshop_unit_id", table_name="defect_tickets")
    op.drop_column("defect_tickets", "workshop_unit_id")
    op.drop_column("defect_tickets", "source_type")
