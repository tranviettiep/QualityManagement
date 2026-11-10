"""Refactor defect_tickets to 4-step NCCN workflow (Draft -> Meeting Conclusion -> v1,v2 -> Report & Lesson Approval)

Revision ID: 0012_kph_4step_workflow
Revises: 0011_iso9001_kph_closed_loop
Create Date: 2026-11-04 14:50:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0012_kph_4step_workflow"
down_revision = "0011_iso9001_kph_closed_loop"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Drop shopfloor rework/quarantine/concession columns removed from NCCN KPH scope
    op.drop_column("defect_tickets", "rework_verification_note")
    op.drop_column("defect_tickets", "rework_verified_at")
    op.drop_column("defect_tickets", "rework_verified_by")
    op.drop_column("defect_tickets", "rework_verified_scrap_qty")
    op.drop_column("defect_tickets", "rework_verified_pass_qty")
    op.drop_column("defect_tickets", "concession_approved_by")
    op.drop_column("defect_tickets", "disposition_type")
    op.drop_column("defect_tickets", "quarantine_area")

    # 2. Add Step 2 Draft fields (NCCN evaluation after local AI consultation)
    op.add_column(
        "defect_tickets",
        sa.Column("draft_defect_class", sa.String(length=150), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("draft_root_cause", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("draft_ai_consult_note", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("draft_goods_action", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("draft_process_change", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("draft_updated_by", sa.String(length=150), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("draft_updated_at", sa.DateTime(timezone=True), nullable=True),
    )

    # 3. Add Step 4 Final Report & Lesson Approval fields
    op.add_column(
        "defect_tickets",
        sa.Column("successful_fix_summary", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("failed_fixes_summary", sa.Text(), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column(
            "lesson_kb_entry_id",
            sa.Integer(),
            sa.ForeignKey("knowledge_entries.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_defect_tickets_lesson_kb_entry_id",
        "defect_tickets",
        ["lesson_kb_entry_id"],
    )
    op.add_column(
        "defect_tickets",
        sa.Column("lesson_approved_by", sa.String(length=150), nullable=True),
    )
    op.add_column(
        "defect_tickets",
        sa.Column("lesson_approved_at", sa.DateTime(timezone=True), nullable=True),
    )

    # 4. Clean up retired permission key from role_permissions
    op.execute(
        "DELETE FROM role_permissions WHERE permission_key = 'tech_meeting.verify_rework'"
    )


def downgrade() -> None:
    op.drop_column("defect_tickets", "lesson_approved_at")
    op.drop_column("defect_tickets", "lesson_approved_by")
    op.drop_index("ix_defect_tickets_lesson_kb_entry_id", table_name="defect_tickets")
    op.drop_column("defect_tickets", "lesson_kb_entry_id")
    op.drop_column("defect_tickets", "failed_fixes_summary")
    op.drop_column("defect_tickets", "successful_fix_summary")

    op.drop_column("defect_tickets", "draft_updated_at")
    op.drop_column("defect_tickets", "draft_updated_by")
    op.drop_column("defect_tickets", "draft_process_change")
    op.drop_column("defect_tickets", "draft_goods_action")
    op.drop_column("defect_tickets", "draft_ai_consult_note")
    op.drop_column("defect_tickets", "draft_root_cause")
    op.drop_column("defect_tickets", "draft_defect_class")

    op.add_column(
        "defect_tickets",
        sa.Column("quarantine_area", sa.String(length=255), nullable=True),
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
