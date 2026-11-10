"""Flexible Kaizen projects (multi-product/group/process scope), trial logs, project reports & RBAC

Revision ID: 0008_flexible_kaizen_projects
Revises: 0007_manual_defect_location_note
Create Date: 2026-11-01 16:20:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0008_flexible_kaizen_projects"
down_revision = "0007_manual_defect_location_note"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column(
        "kaizen_projects",
        "product_id",
        existing_type=sa.Integer(),
        nullable=True,
    )
    op.add_column(
        "kaizen_projects",
        sa.Column(
            "product_group_id",
            sa.Integer(),
            sa.ForeignKey("product_groups.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_kaizen_projects_product_group_id",
        "kaizen_projects",
        ["product_group_id"],
    )
    op.add_column(
        "kaizen_projects",
        sa.Column(
            "product_ids_json",
            sa.JSON(),
            server_default=sa.text("'[]'::json"),
            nullable=False,
        ),
    )
    op.add_column(
        "kaizen_projects",
        sa.Column(
            "process_scope",
            sa.String(length=40),
            server_default="ALL",
            nullable=False,
        ),
    )
    op.create_index(
        "ix_kaizen_projects_process_scope",
        "kaizen_projects",
        ["process_scope"],
    )
    op.add_column(
        "kaizen_projects",
        sa.Column("owner_name", sa.String(length=150), nullable=True),
    )
    op.add_column(
        "kaizen_projects",
        sa.Column("problem_statement", sa.Text(), nullable=True),
    )
    op.add_column(
        "kaizen_projects",
        sa.Column(
            "metric_unit",
            sa.String(length=60),
            server_default="% lỗi",
            nullable=True,
        ),
    )
    op.add_column(
        "kaizen_projects",
        sa.Column("target_metric_value", sa.Float(), nullable=True),
    )
    op.add_column(
        "kaizen_projects",
        sa.Column("drive_folder_ref", sa.String(length=500), nullable=True),
    )
    op.add_column(
        "kaizen_projects",
        sa.Column("drive_folder_url", sa.String(length=500), nullable=True),
    )

    op.execute(
        """
        UPDATE kaizen_projects kp
        SET product_ids_json = json_build_array(kp.product_id),
            product_group_id = p.product_group_id,
            process_scope = CASE
                WHEN p.casting_process = 'LFC' THEN 'MOLDING_LFC'
                WHEN p.casting_process = 'ALFASET' THEN 'MOLDING_ALFASET'
                ELSE 'ALL'
            END
        FROM products p
        WHERE kp.product_id = p.id
        """
    )

    op.add_column(
        "trial_samples",
        sa.Column("change_summary", sa.Text(), nullable=True),
    )
    op.add_column(
        "trial_samples",
        sa.Column(
            "outcome_status",
            sa.String(length=24),
            server_default="PROMISING",
            nullable=False,
        ),
    )
    op.add_column(
        "trial_samples",
        sa.Column("custom_params_json", sa.JSON(), nullable=True),
    )

    op.execute(
        """
        UPDATE trial_samples
        SET outcome_status = CASE
            WHEN is_best_sample = TRUE THEN 'ADOPTED'
            WHEN is_collapsed = TRUE THEN 'FAILED'
            ELSE 'PROMISING'
        END,
        change_summary = CASE
            WHEN pour_temp_c IS NOT NULL OR pour_speed_kgs IS NOT NULL THEN
                concat_ws(
                    ' · ',
                    CASE WHEN pour_temp_c IS NOT NULL THEN 'Nhiệt rót ' || pour_temp_c || '°C' END,
                    CASE WHEN pour_speed_kgs IS NOT NULL THEN 'Vận tốc ' || pour_speed_kgs || ' kg/s' END,
                    CASE WHEN vacuum_summary_text IS NOT NULL THEN 'Chân không ' || vacuum_summary_text END
                )
            ELSE NULL
        END
        """
    )

    op.create_table(
        "kaizen_report_documents",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "kaizen_project_id",
            sa.Integer(),
            sa.ForeignKey("kaizen_projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "trial_sample_id",
            sa.Integer(),
            sa.ForeignKey("trial_samples.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column(
            "mime_type",
            sa.String(length=120),
            server_default="application/octet-stream",
            nullable=False,
        ),
        sa.Column("size_bytes", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "drive_backend",
            sa.String(length=32),
            server_default="local_sandbox",
            nullable=False,
        ),
        sa.Column("drive_file_ref", sa.String(length=500), nullable=True),
        sa.Column("drive_web_link", sa.String(length=500), nullable=True),
        sa.Column("extracted_markdown", sa.Text(), server_default="", nullable=False),
        sa.Column(
            "extraction_status",
            sa.String(length=32),
            server_default="READY",
            nullable=False,
        ),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_kaizen_report_documents_kaizen_project_id",
        "kaizen_report_documents",
        ["kaizen_project_id"],
    )
    op.create_index(
        "ix_kaizen_report_documents_trial_sample_id",
        "kaizen_report_documents",
        ["trial_sample_id"],
    )
    op.create_index(
        "ix_kaizen_report_documents_drive_file_ref",
        "kaizen_report_documents",
        ["drive_file_ref"],
    )

    # Bật quyền kaizen.manage cho tài khoản Chuyên trách Dữ liệu Phòng NCCN (QT_DU_LIEU_NCCN)
    op.execute(
        """
        UPDATE role_permissions
        SET is_allowed = TRUE, updated_by = 'migration_0008'
        WHERE role_code = 'QT_DU_LIEU_NCCN' AND permission_key = 'kaizen.manage'
        """
    )


def downgrade() -> None:
    op.drop_index(
        "ix_kaizen_report_documents_drive_file_ref",
        table_name="kaizen_report_documents",
    )
    op.drop_index(
        "ix_kaizen_report_documents_trial_sample_id",
        table_name="kaizen_report_documents",
    )
    op.drop_index(
        "ix_kaizen_report_documents_kaizen_project_id",
        table_name="kaizen_report_documents",
    )
    op.drop_table("kaizen_report_documents")

    op.drop_column("trial_samples", "custom_params_json")
    op.drop_column("trial_samples", "outcome_status")
    op.drop_column("trial_samples", "change_summary")

    op.drop_column("kaizen_projects", "drive_folder_url")
    op.drop_column("kaizen_projects", "drive_folder_ref")
    op.drop_column("kaizen_projects", "target_metric_value")
    op.drop_column("kaizen_projects", "metric_unit")
    op.drop_column("kaizen_projects", "problem_statement")
    op.drop_column("kaizen_projects", "owner_name")
    op.drop_index("ix_kaizen_projects_process_scope", table_name="kaizen_projects")
    op.drop_column("kaizen_projects", "process_scope")
    op.drop_column("kaizen_projects", "product_ids_json")
    op.drop_index(
        "ix_kaizen_projects_product_group_id", table_name="kaizen_projects"
    )
    op.drop_column("kaizen_projects", "product_group_id")
