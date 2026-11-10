"""Per-line requirement overrides for BM.KTCN.04.02 (vacuum / pour temp / pour speed)

Revision ID: 0018_bm0402_line_requirements
Revises: 0017_product_families
Create Date: 2026-11-10 17:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0018_bm0402_line_requirements"
down_revision = "0017_product_families"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("report_lines", sa.Column("req_vacuum_text", sa.String(length=40), nullable=True))
    op.add_column("report_lines", sa.Column("req_temp_text", sa.String(length=40), nullable=True))
    op.add_column("report_lines", sa.Column("req_speed_text", sa.String(length=40), nullable=True))


def downgrade() -> None:
    op.drop_column("report_lines", "req_speed_text")
    op.drop_column("report_lines", "req_temp_text")
    op.drop_column("report_lines", "req_vacuum_text")
