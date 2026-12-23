"""Add agent_task_evaluations table for agent satisfaction & impact tracking

Revision ID: 0025_agent_task_evaluations
Revises: 0024_agent_learning_loop
Create Date: 2026-12-23 16:15:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0025_agent_task_evaluations"
down_revision = "0024_agent_learning_loop"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "agent_task_evaluations",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("agent_name", sa.String(length=64), nullable=False),
        sa.Column("task_ref", sa.String(length=120), nullable=True),
        sa.Column("task_summary", sa.String(length=255), nullable=False),
        sa.Column("outcome_level", sa.String(length=24), nullable=False),
        sa.Column("satisfaction_pct", sa.Integer(), nullable=False),
        sa.Column("first_pass_ok", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("iterations", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("auto_gate_status", sa.String(length=32), nullable=True),
        sa.Column("failure_tags", sa.JSON(), nullable=True),
        sa.Column("user_note", sa.Text(), nullable=True),
        sa.Column("verified_outcome", sa.String(length=24), nullable=True),
        sa.Column("verified_note", sa.Text(), nullable=True),
        sa.Column("evaluated_by", sa.String(length=150), nullable=False),
        sa.Column("evaluated_host", sa.String(length=120), nullable=True),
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
    op.create_index("ix_agent_task_evaluations_agent_name", "agent_task_evaluations", ["agent_name"])
    op.create_index("ix_agent_task_evaluations_task_ref", "agent_task_evaluations", ["task_ref"])
    op.create_index("ix_agent_task_evaluations_outcome_level", "agent_task_evaluations", ["outcome_level"])
    op.create_index("ix_agent_task_evaluations_created_at", "agent_task_evaluations", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_agent_task_evaluations_created_at", table_name="agent_task_evaluations")
    op.drop_index("ix_agent_task_evaluations_outcome_level", table_name="agent_task_evaluations")
    op.drop_index("ix_agent_task_evaluations_task_ref", table_name="agent_task_evaluations")
    op.drop_index("ix_agent_task_evaluations_agent_name", table_name="agent_task_evaluations")
    op.drop_table("agent_task_evaluations")
