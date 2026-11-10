"""Kaizen Kanban 3-status, sub-tasks, minimal project reports with approval & KB sync, and Technical Director role

Revision ID: 0009_kaizen_tasks_reports
Revises: 0008_flexible_kaizen_projects
Create Date: 2026-11-02 17:20:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0009_kaizen_tasks_reports"
down_revision = "0008_flexible_kaizen_projects"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Cập nhật bảng kaizen_projects (3 trạng thái: NEW, IN_PROGRESS, COMPLETED + duyệt + start_date tùy chọn + notes)
    op.alter_column(
        "kaizen_projects",
        "start_date",
        existing_type=sa.Date(),
        nullable=True,
    )
    op.add_column(
        "kaizen_projects",
        sa.Column("notes", sa.Text(), nullable=True),
    )
    op.add_column(
        "kaizen_projects",
        sa.Column("approved_by", sa.String(length=150), nullable=True),
    )
    op.add_column(
        "kaizen_projects",
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.execute(
        """
        UPDATE kaizen_projects
        SET status = 'IN_PROGRESS'
        WHERE status IN ('ACTIVE', 'MONITORING', 'PAUSED')
        """
    )

    # 2. Tạo bảng kaizen_tasks (các công việc nhỏ bên trong dự án: IN_PROGRESS | COMPLETED)
    op.create_table(
        "kaizen_tasks",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "kaizen_project_id",
            sa.Integer(),
            sa.ForeignKey("kaizen_projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("task_order", sa.Integer(), server_default="1", nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("assignee_name", sa.String(length=150), nullable=True),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column(
            "status",
            sa.String(length=32),
            server_default="IN_PROGRESS",
            nullable=False,
        ),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_kaizen_tasks_kaizen_project_id",
        "kaizen_tasks",
        ["kaizen_project_id"],
    )
    op.create_index(
        "ix_kaizen_tasks_status",
        "kaizen_tasks",
        ["status"],
    )

    # 3. Nâng cấp bảng kaizen_report_documents thành Biểu mẫu Báo cáo Dự án (file không bắt buộc, duyệt Hoàn thành & liên kết KB)
    op.alter_column(
        "kaizen_report_documents",
        "original_filename",
        existing_type=sa.String(length=255),
        nullable=True,
    )
    op.alter_column(
        "kaizen_report_documents",
        "mime_type",
        existing_type=sa.String(length=120),
        nullable=True,
    )
    op.alter_column(
        "kaizen_report_documents",
        "drive_backend",
        existing_type=sa.String(length=32),
        nullable=True,
    )
    op.add_column(
        "kaizen_report_documents",
        sa.Column("report_content", sa.Text(), server_default="", nullable=False),
    )
    op.add_column(
        "kaizen_report_documents",
        sa.Column(
            "status",
            sa.String(length=32),
            server_default="PENDING_APPROVAL",
            nullable=False,
        ),
    )
    op.create_index(
        "ix_kaizen_report_documents_status",
        "kaizen_report_documents",
        ["status"],
    )
    op.add_column(
        "kaizen_report_documents",
        sa.Column("approved_by", sa.String(length=150), nullable=True),
    )
    op.add_column(
        "kaizen_report_documents",
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "kaizen_report_documents",
        sa.Column(
            "kb_entry_id",
            sa.Integer(),
            sa.ForeignKey("knowledge_entries.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_kaizen_report_documents_kb_entry_id",
        "kaizen_report_documents",
        ["kb_entry_id"],
    )
    op.add_column(
        "kaizen_report_documents",
        sa.Column("vectorized_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "kaizen_report_documents",
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )

    # 4. Bổ sung tài khoản Giám đốc Kỹ thuật (gd.kythuat@vico.vn) nếu CSDL đã được khởi tạo trước đó
    op.execute(
        """
        INSERT INTO users (email, full_name, role_code, workshop_unit_id, is_active, created_by)
        SELECT 'gd.kythuat@vico.vn', 'Giám đốc Kỹ thuật VICO', 'GIAM_DOC_KY_THUAT', NULL, TRUE, 'system_migration'
        WHERE EXISTS (SELECT 1 FROM users)
          AND NOT EXISTS (SELECT 1 FROM users WHERE email = 'gd.kythuat@vico.vn')
        """
    )


def downgrade() -> None:
    op.drop_column("kaizen_report_documents", "updated_at")
    op.drop_column("kaizen_report_documents", "vectorized_at")
    op.drop_index("ix_kaizen_report_documents_kb_entry_id", table_name="kaizen_report_documents")
    op.drop_column("kaizen_report_documents", "kb_entry_id")
    op.drop_column("kaizen_report_documents", "approved_at")
    op.drop_column("kaizen_report_documents", "approved_by")
    op.drop_index("ix_kaizen_report_documents_status", table_name="kaizen_report_documents")
    op.drop_column("kaizen_report_documents", "status")
    op.drop_column("kaizen_report_documents", "report_content")

    op.drop_index("ix_kaizen_tasks_status", table_name="kaizen_tasks")
    op.drop_index("ix_kaizen_tasks_kaizen_project_id", table_name="kaizen_tasks")
    op.drop_table("kaizen_tasks")

    op.drop_column("kaizen_projects", "approved_at")
    op.drop_column("kaizen_projects", "approved_by")
    op.drop_column("kaizen_projects", "notes")
