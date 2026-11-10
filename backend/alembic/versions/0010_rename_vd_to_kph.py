"""Rename legacy VD- defect ticket codes to KPH-

Revision ID: 0010_rename_vd_to_kph
Revises: 0009_kaizen_tasks_reports
Create Date: 2026-11-03 09:15:00
"""

from alembic import op

revision = "0010_rename_vd_to_kph"
down_revision = "0009_kaizen_tasks_reports"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE defect_tickets
        SET code = 'KPH-' || SUBSTRING(code FROM 4)
        WHERE code LIKE 'VD-%'
          AND NOT EXISTS (
              SELECT 1 FROM defect_tickets dt2
              WHERE dt2.code = 'KPH-' || SUBSTRING(defect_tickets.code FROM 4)
          )
        """
    )
    op.execute(
        """
        UPDATE knowledge_entries
        SET doc_code = 'KPH-' || SUBSTRING(doc_code FROM 4)
        WHERE doc_code LIKE 'VD-%'
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE defect_tickets
        SET code = 'VD-' || SUBSTRING(code FROM 5)
        WHERE code LIKE 'KPH-%'
          AND NOT EXISTS (
              SELECT 1 FROM defect_tickets dt2
              WHERE dt2.code = 'VD-' || SUBSTRING(defect_tickets.code FROM 5)
          )
        """
    )
    op.execute(
        """
        UPDATE knowledge_entries
        SET doc_code = 'VD-' || SUBSTRING(doc_code FROM 5)
        WHERE doc_code LIKE 'KPH-%'
        """
    )
