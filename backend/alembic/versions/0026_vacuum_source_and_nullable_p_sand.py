"""Add vacuum_source columns and make vacuum_samples.p_sand_kpa nullable

Revision ID: 0026_vacuum_source_and_nullable_p_sand
Revises: 0025_agent_task_evaluations
Create Date: 2026-12-31 17:45:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0026_vacuum_source_and_nullable_p_sand"
down_revision = "0025_agent_task_evaluations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("pour_groups", sa.Column("vacuum_source", sa.String(length=16), nullable=True))
    op.add_column("report_lines", sa.Column("vacuum_source", sa.String(length=16), nullable=True))
    op.add_column(
        "lfc_flask_clusters", sa.Column("vacuum_source", sa.String(length=16), nullable=True)
    )
    with op.batch_alter_table("vacuum_samples") as batch_op:
        batch_op.alter_column("p_sand_kpa", existing_type=sa.Float(), nullable=True)


def downgrade() -> None:
    op.execute("UPDATE vacuum_samples SET p_sand_kpa = 0.0 WHERE p_sand_kpa IS NULL")
    with op.batch_alter_table("vacuum_samples") as batch_op:
        batch_op.alter_column("p_sand_kpa", existing_type=sa.Float(), nullable=False)
    op.drop_column("lfc_flask_clusters", "vacuum_source")
    op.drop_column("report_lines", "vacuum_source")
    op.drop_column("pour_groups", "vacuum_source")
