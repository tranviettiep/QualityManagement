"""KB v2: AI budget guard, Plant Profile, Foundry Ontology, Product geometry & Golden Eval

Revision ID: 0006_kb_v2_plant_geo_cost
Revises: 0005_report_workshop_scope
Create Date: 2026-10-27 13:42:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0006_kb_v2_plant_geo_cost"
down_revision = "0005_report_workshop_scope"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Product geometry columns
    op.add_column("products", sa.Column("wall_thickness_min_mm", sa.Float(), nullable=True))
    op.add_column("products", sa.Column("wall_thickness_max_mm", sa.Float(), nullable=True))
    op.add_column(
        "products",
        sa.Column("has_sand_core", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.add_column("products", sa.Column("bounding_box_mm", sa.String(length=100), nullable=True))
    op.add_column("products", sa.Column("thermal_hotspot_count", sa.Integer(), nullable=True))

    # 2. KnowledgeEntry v2 columns
    op.add_column(
        "knowledge_entries",
        sa.Column(
            "process_scope",
            sa.String(length=40),
            server_default="ALL",
            nullable=False,
        ),
    )
    op.add_column(
        "knowledge_entries",
        sa.Column(
            "is_restricted",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )
    op.add_column(
        "knowledge_entries",
        sa.Column(
            "parent_entry_id",
            sa.Integer(),
            sa.ForeignKey("knowledge_entries.id", ondelete="CASCADE"),
            nullable=True,
        ),
    )
    op.add_column("knowledge_entries", sa.Column("chunk_index", sa.Integer(), nullable=True))
    op.add_column(
        "knowledge_entries", sa.Column("page_label", sa.String(length=120), nullable=True)
    )
    op.add_column(
        "knowledge_entries",
        sa.Column(
            "embedding_model",
            sa.String(length=80),
            server_default="local-ngram-v1",
            nullable=False,
        ),
    )
    op.create_index("ix_knowledge_entries_process_scope", "knowledge_entries", ["process_scope"])
    op.create_index("ix_knowledge_entries_is_restricted", "knowledge_entries", ["is_restricted"])
    op.create_index(
        "ix_knowledge_entries_parent_entry_id", "knowledge_entries", ["parent_entry_id"]
    )
    op.create_index(
        "ix_knowledge_entries_embedding_model", "knowledge_entries", ["embedding_model"]
    )

    # 3. AiProviderConfig budget cap columns
    op.add_column(
        "ai_provider_configs",
        sa.Column(
            "monthly_budget_limit_usd",
            sa.Float(),
            server_default="300.0",
            nullable=False,
        ),
    )
    op.add_column(
        "ai_provider_configs",
        sa.Column(
            "warn_threshold_usd",
            sa.Float(),
            server_default="200.0",
            nullable=False,
        ),
    )
    op.add_column(
        "ai_provider_configs",
        sa.Column(
            "flash_only_threshold_usd",
            sa.Float(),
            server_default="270.0",
            nullable=False,
        ),
    )
    op.add_column(
        "ai_provider_configs",
        sa.Column(
            "current_billing_month",
            sa.String(length=10),
            server_default="2026-10",
            nullable=False,
        ),
    )

    # 4. New KB v2 tables
    op.create_table(
        "ai_usage_logs",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("billing_month", sa.String(length=10), nullable=False, index=True),
        sa.Column("operation_type", sa.String(length=40), nullable=False, index=True),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("model_name", sa.String(length=100), nullable=False),
        sa.Column("input_tokens", sa.Integer(), server_default="0", nullable=False),
        sa.Column("output_tokens", sa.Integer(), server_default="0", nullable=False),
        sa.Column("cost_usd", sa.Float(), server_default="0.0", nullable=False),
        sa.Column("status_note", sa.String(length=200), nullable=True),
        sa.Column("actor_email", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )

    op.create_table(
        "plant_profiles",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "singleton_key",
            sa.String(length=32),
            unique=True,
            server_default="DEFAULT",
            nullable=False,
        ),
        sa.Column("plant_scale_markdown", sa.Text(), server_default="", nullable=False),
        sa.Column("equipment_limits_markdown", sa.Text(), server_default="", nullable=False),
        sa.Column("qc_instruments_markdown", sa.Text(), server_default="", nullable=False),
        sa.Column(
            "qc_gates_and_weld_rules_markdown", sa.Text(), server_default="", nullable=False
        ),
        sa.Column("updated_by", sa.String(length=150), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )

    op.create_table(
        "foundry_ontology_rules",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("concept_code", sa.String(length=50), unique=True, index=True, nullable=False),
        sa.Column("canonical_name", sa.String(length=200), nullable=False),
        sa.Column("metallurgical_class", sa.String(length=150), nullable=False),
        sa.Column("process_scope", sa.String(length=40), server_default="ALL", nullable=False),
        sa.Column("shop_synonyms_json", sa.JSON(), nullable=False),
        sa.Column("linked_process_params_json", sa.JSON(), nullable=False),
        sa.Column("recommended_checks_markdown", sa.Text(), server_default="", nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )

    op.create_table(
        "kb_eval_cases",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("expected_source_type", sa.String(length=40), nullable=True),
        sa.Column("expected_keywords_json", sa.JSON(), nullable=False),
        sa.Column(
            "product_id",
            sa.Integer(),
            sa.ForeignKey("products.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("notes", sa.String(length=255), nullable=True),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )

    # 5. Seed RBAC permissions
    op.execute(
        """
        INSERT INTO role_permissions (role_code, permission_key, is_allowed, updated_by)
        VALUES
            ('PHAN_XUONG', 'kb.curate', FALSE, 'migration_0006'),
            ('QT_DU_LIEU_NCCN', 'kb.curate', TRUE, 'migration_0006'),
            ('KY_SU_NCCN', 'kb.curate', TRUE, 'migration_0006'),
            ('BAN_GIAM_DOC', 'kb.curate', FALSE, 'migration_0006'),
            ('ADMIN', 'kb.curate', TRUE, 'migration_0006'),
            ('PHAN_XUONG', 'kb.view_restricted', FALSE, 'migration_0006'),
            ('QT_DU_LIEU_NCCN', 'kb.view_restricted', TRUE, 'migration_0006'),
            ('KY_SU_NCCN', 'kb.view_restricted', TRUE, 'migration_0006'),
            ('BAN_GIAM_DOC', 'kb.view_restricted', TRUE, 'migration_0006'),
            ('ADMIN', 'kb.view_restricted', TRUE, 'migration_0006')
        ON CONFLICT (role_code, permission_key) DO NOTHING
        """
    )

    # 6. Grant SELECT on new tables to vico_readonly if role exists
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vico_readonly') THEN
                GRANT SELECT ON plant_profiles, foundry_ontology_rules, kb_eval_cases TO vico_readonly;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute(
        "DELETE FROM role_permissions WHERE permission_key IN ('kb.curate', 'kb.view_restricted')"
    )
    op.drop_table("kb_eval_cases")
    op.drop_table("foundry_ontology_rules")
    op.drop_table("plant_profiles")
    op.drop_table("ai_usage_logs")

    op.drop_column("ai_provider_configs", "current_billing_month")
    op.drop_column("ai_provider_configs", "flash_only_threshold_usd")
    op.drop_column("ai_provider_configs", "warn_threshold_usd")
    op.drop_column("ai_provider_configs", "monthly_budget_limit_usd")

    op.drop_index("ix_knowledge_entries_embedding_model", table_name="knowledge_entries")
    op.drop_index("ix_knowledge_entries_parent_entry_id", table_name="knowledge_entries")
    op.drop_index("ix_knowledge_entries_is_restricted", table_name="knowledge_entries")
    op.drop_index("ix_knowledge_entries_process_scope", table_name="knowledge_entries")
    op.drop_column("knowledge_entries", "embedding_model")
    op.drop_column("knowledge_entries", "page_label")
    op.drop_column("knowledge_entries", "chunk_index")
    op.drop_column("knowledge_entries", "parent_entry_id")
    op.drop_column("knowledge_entries", "is_restricted")
    op.drop_column("knowledge_entries", "process_scope")

    op.drop_column("products", "thermal_hotspot_count")
    op.drop_column("products", "bounding_box_mm")
    op.drop_column("products", "has_sand_core")
    op.drop_column("products", "wall_thickness_max_mm")
    op.drop_column("products", "wall_thickness_min_mm")
