"""Expand draft_defect_class and metallurgical_defect_class to Text for multi-line input

Revision ID: 0013_kph_defect_class_text
Revises: 0012_kph_4step_workflow
Create Date: 2026-11-04 16:50:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0013_kph_defect_class_text"
down_revision = "0012_kph_4step_workflow"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column(
        "defect_tickets",
        "draft_defect_class",
        existing_type=sa.String(length=150),
        type_=sa.Text(),
        existing_nullable=True,
    )
    op.alter_column(
        "defect_tickets",
        "metallurgical_defect_class",
        existing_type=sa.String(length=150),
        type_=sa.Text(),
        existing_nullable=True,
    )


def downgrade() -> None:
    op.alter_column(
        "defect_tickets",
        "metallurgical_defect_class",
        existing_type=sa.Text(),
        type_=sa.String(length=150),
        existing_nullable=True,
    )
    op.alter_column(
        "defect_tickets",
        "draft_defect_class",
        existing_type=sa.Text(),
        type_=sa.String(length=150),
        existing_nullable=True,
    )
