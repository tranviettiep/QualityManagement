"""Add agent_lessons and agent_improvement_proposals tables for 4-agent self-learning loop

Revision ID: 0024_agent_learning_loop
Revises: 0023_password_reset_otp
Create Date: 2026-12-23 15:20:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0024_agent_learning_loop"
down_revision = "0023_password_reset_otp"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "agent_lessons",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("agent_name", sa.String(length=64), nullable=False),
        sa.Column("lesson_key", sa.String(length=64), nullable=True),
        sa.Column("category", sa.String(length=64), nullable=False, server_default="general"),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("symptom", sa.Text(), nullable=True),
        sa.Column("root_cause", sa.Text(), nullable=True),
        sa.Column("rule_fix", sa.Text(), nullable=True),
        sa.Column("raw_markdown", sa.Text(), nullable=False),
        sa.Column("source_file", sa.String(length=300), nullable=True),
        sa.Column("product_code", sa.String(length=64), nullable=True),
        sa.Column("content_hash", sa.String(length=64), nullable=False),
        sa.Column(
            "status",
            sa.String(length=32),
            nullable=False,
            server_default="PENDING_REVIEW",
        ),
        sa.Column("review_note", sa.Text(), nullable=True),
        sa.Column(
            "promoted_kb_entry_id",
            sa.Integer(),
            sa.ForeignKey("knowledge_entries.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("submitted_by", sa.String(length=150), nullable=False),
        sa.Column("submitted_host", sa.String(length=120), nullable=True),
        sa.Column("reviewed_by", sa.String(length=150), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index("ix_agent_lessons_agent_name", "agent_lessons", ["agent_name"])
    op.create_index("ix_agent_lessons_lesson_key", "agent_lessons", ["lesson_key"])
    op.create_index("ix_agent_lessons_category", "agent_lessons", ["category"])
    op.create_index("ix_agent_lessons_product_code", "agent_lessons", ["product_code"])
    op.create_index("ix_agent_lessons_content_hash", "agent_lessons", ["content_hash"], unique=True)
    op.create_index("ix_agent_lessons_status", "agent_lessons", ["status"])

    op.create_table(
        "agent_improvement_proposals",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_date", sa.Date(), nullable=False),
        sa.Column(
            "reviewer_source",
            sa.String(length=32),
            nullable=False,
            server_default="ANTIGRAVITY_AGENT",
        ),
        sa.Column("agent_name", sa.String(length=64), nullable=False),
        sa.Column("proposal_type", sa.String(length=32), nullable=False),
        sa.Column("priority", sa.String(length=16), nullable=False, server_default="MEDIUM"),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("target_file", sa.String(length=300), nullable=True),
        sa.Column("proposed_diff", sa.Text(), nullable=True),
        sa.Column("rationale", sa.Text(), nullable=True),
        sa.Column("related_lesson_ids", sa.JSON(), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="PENDING"),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.Column("decided_by", sa.String(length=150), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("applied_by", sa.String(length=150), nullable=True),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("applied_commit", sa.String(length=120), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index("ix_agent_improvement_proposals_run_date", "agent_improvement_proposals", ["run_date"])
    op.create_index("ix_agent_improvement_proposals_agent_name", "agent_improvement_proposals", ["agent_name"])
    op.create_index("ix_agent_improvement_proposals_proposal_type", "agent_improvement_proposals", ["proposal_type"])
    op.create_index("ix_agent_improvement_proposals_status", "agent_improvement_proposals", ["status"])


def downgrade() -> None:
    op.drop_index("ix_agent_improvement_proposals_status", table_name="agent_improvement_proposals")
    op.drop_index("ix_agent_improvement_proposals_proposal_type", table_name="agent_improvement_proposals")
    op.drop_index("ix_agent_improvement_proposals_agent_name", table_name="agent_improvement_proposals")
    op.drop_index("ix_agent_improvement_proposals_run_date", table_name="agent_improvement_proposals")
    op.drop_table("agent_improvement_proposals")

    op.drop_index("ix_agent_lessons_status", table_name="agent_lessons")
    op.drop_index("ix_agent_lessons_content_hash", table_name="agent_lessons")
    op.drop_index("ix_agent_lessons_product_code", table_name="agent_lessons")
    op.drop_index("ix_agent_lessons_category", table_name="agent_lessons")
    op.drop_index("ix_agent_lessons_lesson_key", table_name="agent_lessons")
    op.drop_index("ix_agent_lessons_agent_name", table_name="agent_lessons")
    op.drop_table("agent_lessons")
