"""Slices 3-6: PourGroup, BM.KTCN.04.02, DefectTicket, RecommendationVersion, KnowledgeEntry (pgvector), KaizenProject, AI Chat & Gateway

Revision ID: 0003_slices3_to_6_complete
Revises: 0002_slice2_bm0403_reports
Create Date: 2026-10-25

"""
from typing import Sequence, Union

from alembic import op
from pgvector.sqlalchemy import Vector
import sqlalchemy as sa

revision: str = "0003_slices3_to_6_complete"
down_revision: Union[str, None] = "0002_slice2_bm0403_reports"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")

    # 1. Pour Groups (BM.KTCN.04.02 shared pouring buckets)
    op.create_table(
        "pour_groups",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("daily_report_id", sa.Integer(), nullable=False),
        sa.Column("group_code", sa.String(length=64), nullable=False),
        sa.Column("vacuum_actual_min_kgcm2", sa.Float(), nullable=True),
        sa.Column("vacuum_actual_max_kgcm2", sa.Float(), nullable=True),
        sa.Column("pour_temp_c", sa.Float(), nullable=True),
        sa.Column("pour_weight_kg", sa.Float(), nullable=True),
        sa.Column("pour_time_s", sa.Float(), nullable=True),
        sa.Column("pour_speed_kgs", sa.Float(), nullable=True),
        sa.Column("pour_start_at", sa.String(length=32), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["daily_report_id"], ["daily_reports.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_pour_groups_daily_report_id", "pour_groups", ["daily_report_id"])

    # 2. Extend report_lines for BM.KTCN.04.02
    op.add_column("report_lines", sa.Column("pour_group_id", sa.Integer(), nullable=True))
    op.add_column("report_lines", sa.Column("cast_qty_text", sa.String(length=64), nullable=True))
    op.add_column("report_lines", sa.Column("cast_total_pcs", sa.Integer(), nullable=True))
    op.add_column("report_lines", sa.Column("vacuum_actual_min_kgcm2", sa.Float(), nullable=True))
    op.add_column("report_lines", sa.Column("vacuum_actual_max_kgcm2", sa.Float(), nullable=True))
    op.add_column("report_lines", sa.Column("pour_temp_actual_c", sa.Float(), nullable=True))
    op.add_column("report_lines", sa.Column("pour_weight_kg", sa.Float(), nullable=True))
    op.add_column("report_lines", sa.Column("pour_time_s", sa.Float(), nullable=True))
    op.add_column("report_lines", sa.Column("pour_speed_actual_kgs", sa.Float(), nullable=True))
    op.add_column("report_lines", sa.Column("pour_start_at", sa.String(length=32), nullable=True))
    op.add_column("report_lines", sa.Column("anomaly_note", sa.Text(), nullable=True))
    op.add_column(
        "report_lines",
        sa.Column("has_spec_violation", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.add_column("report_lines", sa.Column("violation_flags_json", sa.JSON(), nullable=True))
    op.create_index("ix_report_lines_pour_group_id", "report_lines", ["pour_group_id"])
    op.create_foreign_key(
        "fk_report_lines_pour_group_id",
        "report_lines",
        "pour_groups",
        ["pour_group_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # 3. Defect Tickets (3-Layer Metallurgical Diagnosis) & Recommendation Versions (v1, v2...)
    op.create_table(
        "defect_tickets",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=40), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("symptom_defect_type_id", sa.Integer(), nullable=False),
        sa.Column("metallurgical_defect_class", sa.String(length=150), nullable=True),
        sa.Column("interview_facts_json", sa.JSON(), nullable=True),
        sa.Column("verified_root_cause", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=32), server_default="OPEN", nullable=False),
        sa.Column("priority_flags_json", sa.JSON(), nullable=True),
        sa.Column("closed_report_drive_ref", sa.String(length=500), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["symptom_defect_type_id"], ["defect_types.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code", name="uq_defect_ticket_code"),
    )
    op.create_index("ix_defect_tickets_code", "defect_tickets", ["code"])
    op.create_index("ix_defect_tickets_product_id", "defect_tickets", ["product_id"])
    op.create_index(
        "ix_defect_tickets_symptom_defect_type_id",
        "defect_tickets",
        ["symptom_defect_type_id"],
    )
    op.create_index("ix_defect_tickets_status", "defect_tickets", ["status"])

    op.create_table(
        "recommendation_versions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("ticket_id", sa.Integer(), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("meeting_date", sa.Date(), nullable=False),
        sa.Column("approved_by", sa.String(length=150), nullable=False),
        sa.Column("current_goods_action", sa.Text(), nullable=False),
        sa.Column("process_change_summary", sa.Text(), nullable=True),
        sa.Column("process_change_json", sa.JSON(), nullable=True),
        sa.Column(
            "needs_hdcn_reissue",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column("hdcn_reissued_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "effectiveness_status",
            sa.String(length=32),
            server_default="PENDING",
            nullable=False,
        ),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["ticket_id"], ["defect_tickets.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("ticket_id", "version_no", name="uq_ticket_rec_version"),
    )
    op.create_index("ix_recommendation_versions_ticket_id", "recommendation_versions", ["ticket_id"])
    op.create_index(
        "ix_recommendation_versions_meeting_date",
        "recommendation_versions",
        ["meeting_date"],
    )

    op.add_column("report_defect_rows", sa.Column("ticket_id", sa.Integer(), nullable=True))
    op.create_index("ix_report_defect_rows_ticket_id", "report_defect_rows", ["ticket_id"])
    op.create_foreign_key(
        "fk_report_defect_rows_ticket_id",
        "report_defect_rows",
        "defect_tickets",
        ["ticket_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # 4. Extend attachments to support BM.KTCN.04.02 line-level anomaly photos
    op.alter_column("attachments", "report_defect_row_id", existing_type=sa.Integer(), nullable=True)
    op.add_column("attachments", sa.Column("report_line_id", sa.Integer(), nullable=True))
    op.create_index("ix_attachments_report_line_id", "attachments", ["report_line_id"])
    op.create_foreign_key(
        "fk_attachments_report_line_id",
        "attachments",
        "report_lines",
        ["report_line_id"],
        ["id"],
        ondelete="CASCADE",
    )

    # 5. Knowledge Base (pgvector 1536 dims)
    op.create_table(
        "knowledge_entries",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("source_type", sa.String(length=40), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=True),
        sa.Column("product_group_code", sa.String(length=16), nullable=True),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("doc_code", sa.String(length=120), nullable=True),
        sa.Column("drive_file_ref", sa.String(length=500), nullable=True),
        sa.Column("raw_text", sa.Text(), nullable=False),
        sa.Column("structured_json", sa.JSON(), nullable=True),
        sa.Column("sync_status", sa.String(length=32), server_default="READY", nullable=False),
        sa.Column("embedding", Vector(1536), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_knowledge_entries_source_type", "knowledge_entries", ["source_type"])
    op.create_index("ix_knowledge_entries_product_id", "knowledge_entries", ["product_id"])
    op.create_index(
        "ix_knowledge_entries_product_group_code",
        "knowledge_entries",
        ["product_group_code"],
    )
    op.create_index("ix_knowledge_entries_drive_file_ref", "knowledge_entries", ["drive_file_ref"])
    op.create_index("ix_knowledge_entries_sync_status", "knowledge_entries", ["sync_status"])

    # 6. Kaizen Improvement Projects & 0s-90s Pressure Curves
    op.create_table(
        "kaizen_projects",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=50), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("target_defect_type_id", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=32), server_default="ACTIVE", nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("process_params_json", sa.JSON(), nullable=True),
        sa.Column("before_defect_rate_pct", sa.Float(), nullable=True),
        sa.Column("after_defect_rate_pct", sa.Float(), nullable=True),
        sa.Column("conclusion_note", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(
            ["target_defect_type_id"], ["defect_types.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code", name="uq_kaizen_project_code"),
    )
    op.create_index("ix_kaizen_projects_code", "kaizen_projects", ["code"])
    op.create_index("ix_kaizen_projects_product_id", "kaizen_projects", ["product_id"])
    op.create_index("ix_kaizen_projects_status", "kaizen_projects", ["status"])

    op.create_table(
        "trial_samples",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("kaizen_project_id", sa.Integer(), nullable=False),
        sa.Column("sample_order", sa.Integer(), server_default="1", nullable=False),
        sa.Column("sample_code", sa.String(length=64), nullable=False),
        sa.Column("trial_date", sa.Date(), nullable=True),
        sa.Column("pour_temp_c", sa.Float(), nullable=True),
        sa.Column("vacuum_summary_text", sa.String(length=100), nullable=True),
        sa.Column("pour_speed_kgs", sa.Float(), nullable=True),
        sa.Column(
            "is_collapsed",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column("collapse_second", sa.Integer(), nullable=True),
        sa.Column(
            "is_best_sample",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column("result_summary", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["kaizen_project_id"], ["kaizen_projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_trial_samples_kaizen_project_id", "trial_samples", ["kaizen_project_id"])

    op.create_table(
        "pressure_points",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("trial_sample_id", sa.Integer(), nullable=False),
        sa.Column("second_mark", sa.Integer(), nullable=False),
        sa.Column("vacuum_load_kgcm2", sa.Float(), nullable=False),
        sa.Column("event_label", sa.String(length=200), nullable=True),
        sa.ForeignKeyConstraint(["trial_sample_id"], ["trial_samples.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_pressure_points_trial_sample_id", "pressure_points", ["trial_sample_id"])

    # 7. AI Gateway Config & Chat Messages
    op.create_table(
        "ai_provider_configs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("singleton_key", sa.String(length=32), server_default="DEFAULT", nullable=False),
        sa.Column("openai_api_key", sa.String(length=255), nullable=True),
        sa.Column("gemini_api_key", sa.String(length=255), nullable=True),
        sa.Column("anthropic_api_key", sa.String(length=255), nullable=True),
        sa.Column("ocr_model", sa.String(length=80), server_default="gemini-2.5-flash", nullable=False),
        sa.Column(
            "embedding_model",
            sa.String(length=80),
            server_default="text-embedding-3-large",
            nullable=False,
        ),
        sa.Column("primary_chat_model", sa.String(length=80), server_default="gpt-4o", nullable=False),
        sa.Column(
            "debate_challenger_model",
            sa.String(length=80),
            server_default="claude-3-7-sonnet-latest",
            nullable=False,
        ),
        sa.Column("monthly_cost_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("updated_by", sa.String(length=150), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("singleton_key", name="uq_ai_provider_singleton"),
    )

    op.create_table(
        "ai_chat_messages",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("ticket_id", sa.Integer(), nullable=True),
        sa.Column("kaizen_project_id", sa.Integer(), nullable=True),
        sa.Column("sender_role", sa.String(length=40), nullable=False),
        sa.Column("step_stage", sa.String(length=40), nullable=False),
        sa.Column("content_markdown", sa.Text(), nullable=False),
        sa.Column("structured_payload_json", sa.JSON(), nullable=True),
        sa.Column("model_name", sa.String(length=180), nullable=True),
        sa.Column("cost_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["ticket_id"], ["defect_tickets.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["kaizen_project_id"], ["kaizen_projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_ai_chat_messages_ticket_id", "ai_chat_messages", ["ticket_id"])
    op.create_index(
        "ix_ai_chat_messages_kaizen_project_id",
        "ai_chat_messages",
        ["kaizen_project_id"],
    )


def downgrade() -> None:
    op.drop_table("ai_chat_messages")
    op.drop_table("ai_provider_configs")
    op.drop_table("pressure_points")
    op.drop_table("trial_samples")
    op.drop_table("kaizen_projects")
    op.drop_table("knowledge_entries")
    op.drop_constraint("fk_attachments_report_line_id", "attachments", type_="foreignkey")
    op.drop_index("ix_attachments_report_line_id", table_name="attachments")
    op.drop_column("attachments", "report_line_id")
    op.drop_constraint(
        "fk_report_defect_rows_ticket_id", "report_defect_rows", type_="foreignkey"
    )
    op.drop_index("ix_report_defect_rows_ticket_id", table_name="report_defect_rows")
    op.drop_column("report_defect_rows", "ticket_id")
    op.drop_table("recommendation_versions")
    op.drop_table("defect_tickets")
    op.drop_constraint("fk_report_lines_pour_group_id", "report_lines", type_="foreignkey")
    op.drop_index("ix_report_lines_pour_group_id", table_name="report_lines")
    for col in [
        "violation_flags_json",
        "has_spec_violation",
        "anomaly_note",
        "pour_start_at",
        "pour_speed_actual_kgs",
        "pour_time_s",
        "pour_weight_kg",
        "pour_temp_actual_c",
        "vacuum_actual_max_kgcm2",
        "vacuum_actual_min_kgcm2",
        "cast_total_pcs",
        "cast_qty_text",
        "pour_group_id",
    ]:
        op.drop_column("report_lines", col)
    op.drop_table("pour_groups")
