"""Isolate workshop report book view to own workshop; NCCN & Management view all

Revision ID: 0005_report_workshop_scope
Revises: 0004_ai_chat_product_workspace
Create Date: 2026-10-26 17:12:00
"""

from alembic import op

revision = "0005_report_workshop_scope"
down_revision = "0004_ai_chat_product_workspace"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE role_permissions
        SET is_allowed = FALSE, updated_by = 'migration_0005'
        WHERE role_code = 'PHAN_XUONG' AND permission_key = 'reports.view_all'
        """
    )
    op.execute(
        """
        INSERT INTO role_permissions (role_code, permission_key, is_allowed, updated_by)
        VALUES
            ('PHAN_XUONG', 'reports.view_own', TRUE, 'migration_0005'),
            ('QT_DU_LIEU_NCCN', 'reports.view_own', TRUE, 'migration_0005'),
            ('KY_SU_NCCN', 'reports.view_own', TRUE, 'migration_0005'),
            ('BAN_GIAM_DOC', 'reports.view_own', TRUE, 'migration_0005'),
            ('ADMIN', 'reports.view_own', TRUE, 'migration_0005')
        ON CONFLICT (role_code, permission_key) DO NOTHING
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE role_permissions
        SET is_allowed = TRUE, updated_by = 'migration_0005_downgrade'
        WHERE role_code = 'PHAN_XUONG' AND permission_key = 'reports.view_all'
        """
    )
    op.execute(
        "DELETE FROM role_permissions WHERE permission_key = 'reports.view_own'"
    )
