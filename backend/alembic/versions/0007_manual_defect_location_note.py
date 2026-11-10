"""Add manual defect_location_note on report_defect_rows

Revision ID: 0007_manual_defect_location_note
Revises: 0006_kb_v2_plant_geo_cost
Create Date: 2026-11-01 07:40:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0007_manual_defect_location_note"
down_revision = "0006_kb_v2_plant_geo_cost"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "report_defect_rows",
        sa.Column("defect_location_note", sa.String(length=255), nullable=True),
    )
    op.execute(
        """
        UPDATE report_defect_rows r
        SET defect_location_note = l.name
        FROM defect_locations l
        WHERE r.defect_location_id = l.id AND r.defect_location_note IS NULL
        """
    )


def downgrade() -> None:
    op.drop_column("report_defect_rows", "defect_location_note")
