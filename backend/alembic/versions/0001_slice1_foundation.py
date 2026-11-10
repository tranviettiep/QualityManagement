"""Slice 1 foundation: pgvector, RBAC, audit logs, NCCN Data Hub catalog

Revision ID: 0001_slice1_foundation
Revises: None
Create Date: 2026-10-25

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0001_slice1_foundation"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")

    op.create_table(
        "audit_logs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("entity_type", sa.String(length=64), nullable=False),
        sa.Column("entity_id", sa.String(length=64), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("actor_user_id", sa.Integer(), nullable=True),
        sa.Column("actor_email", sa.String(length=150), nullable=True),
        sa.Column("before_json", sa.JSON(), nullable=True),
        sa.Column("after_json", sa.JSON(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_audit_logs_entity_type", "audit_logs", ["entity_type"])
    op.create_index("ix_audit_logs_entity_id", "audit_logs", ["entity_id"])
    op.create_index("ix_audit_logs_action", "audit_logs", ["action"])

    op.create_table(
        "role_permissions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("role_code", sa.String(length=50), nullable=False),
        sa.Column("permission_key", sa.String(length=80), nullable=False),
        sa.Column("is_allowed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("updated_by", sa.String(length=150), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("role_code", "permission_key", name="uq_role_permission"),
    )
    op.create_index("ix_role_permissions_role_code", "role_permissions", ["role_code"])
    op.create_index("ix_role_permissions_permission_key", "role_permissions", ["permission_key"])

    op.create_table(
        "factories",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_index("ix_factories_code", "factories", ["code"])

    op.create_table(
        "workshop_units",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("factory_id", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=50), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("sequence_order", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("has_daily_report", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("default_form_code", sa.String(length=32), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["factory_id"], ["factories.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_index("ix_workshop_units_factory_id", "workshop_units", ["factory_id"])
    op.create_index("ix_workshop_units_code", "workshop_units", ["code"])

    op.create_table(
        "shifts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=50), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("workshop_unit_id", sa.Integer(), nullable=True),
        sa.Column("start_time", sa.String(length=5), nullable=False),
        sa.Column("end_time", sa.String(length=5), nullable=False),
        sa.Column("crosses_midnight", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["workshop_unit_id"], ["workshop_units.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_index("ix_shifts_code", "shifts", ["code"])
    op.create_index("ix_shifts_workshop_unit_id", "shifts", ["workshop_unit_id"])

    op.create_table(
        "users",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("email", sa.String(length=150), nullable=False),
        sa.Column("full_name", sa.String(length=150), nullable=False),
        sa.Column("role_code", sa.String(length=50), nullable=False),
        sa.Column("workshop_unit_id", sa.Integer(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["workshop_unit_id"], ["workshop_units.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("email"),
    )
    op.create_index("ix_users_email", "users", ["email"])
    op.create_index("ix_users_role_code", "users", ["role_code"])
    op.create_index("ix_users_workshop_unit_id", "users", ["workshop_unit_id"])

    op.create_table(
        "customers",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("customer_type", sa.String(length=20), nullable=False, server_default="ENTERPRISE"),
        sa.Column("legacy_aliases", sa.JSON(), nullable=False),
        sa.Column("drive_folder_name", sa.String(length=200), nullable=True),
        sa.Column("drive_folder_ref", sa.String(length=255), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_index("ix_customers_code", "customers", ["code"])

    op.create_table(
        "product_groups",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=4), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_index("ix_product_groups_code", "product_groups", ["code"])

    op.create_table(
        "products",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("customer_id", sa.Integer(), nullable=True),
        sa.Column("product_group_id", sa.Integer(), nullable=True),
        sa.Column("drawing_seq", sa.Integer(), nullable=True),
        sa.Column("part_seq", sa.Integer(), nullable=True),
        sa.Column("is_multi_part_drawing", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("is_multi_group_drawing", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("steel_grade", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("casting_process", sa.String(length=32), nullable=False, server_default="LFC"),
        sa.Column("vacuum_min_kgcm2", sa.Float(), nullable=True),
        sa.Column("vacuum_max_kgcm2", sa.Float(), nullable=True),
        sa.Column("pour_temp_min_c", sa.Float(), nullable=True),
        sa.Column("pour_temp_max_c", sa.Float(), nullable=True),
        sa.Column("pour_speed_min_kgs", sa.Float(), nullable=True),
        sa.Column("pour_speed_max_kgs", sa.Float(), nullable=True),
        sa.Column("weight_per_piece_kg", sa.Float(), nullable=True),
        sa.Column("is_active_production", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("approval_status", sa.String(length=32), nullable=False, server_default="APPROVED"),
        sa.Column("proposed_by_workshop_id", sa.Integer(), nullable=True),
        sa.Column("current_tech_version_no", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("drive_folder_ref", sa.String(length=500), nullable=True),
        sa.Column("drive_subfolders_json", sa.JSON(), nullable=True),
        sa.Column("suggested_doc_codes_json", sa.JSON(), nullable=True),
        sa.Column("legacy_doc_codes_json", sa.JSON(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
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
        sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["product_group_id"], ["product_groups.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["proposed_by_workshop_id"], ["workshop_units.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_index("ix_products_code", "products", ["code"])
    op.create_index("ix_products_name", "products", ["name"])
    op.create_index("ix_products_customer_id", "products", ["customer_id"])
    op.create_index("ix_products_product_group_id", "products", ["product_group_id"])
    op.create_index("ix_products_is_active_production", "products", ["is_active_production"])
    op.create_index("ix_products_approval_status", "products", ["approval_status"])

    op.create_table(
        "product_tech_versions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("steel_grade", sa.String(length=255), nullable=False),
        sa.Column("casting_process", sa.String(length=32), nullable=False),
        sa.Column("vacuum_min_kgcm2", sa.Float(), nullable=True),
        sa.Column("vacuum_max_kgcm2", sa.Float(), nullable=True),
        sa.Column("pour_temp_min_c", sa.Float(), nullable=True),
        sa.Column("pour_temp_max_c", sa.Float(), nullable=True),
        sa.Column("pour_speed_min_kgs", sa.Float(), nullable=True),
        sa.Column("pour_speed_max_kgs", sa.Float(), nullable=True),
        sa.Column("change_summary", sa.Text(), nullable=True),
        sa.Column(
            "effective_from",
            sa.Date(),
            server_default=sa.text("CURRENT_DATE"),
            nullable=False,
        ),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("product_id", "version_no", name="uq_product_tech_version"),
    )
    op.create_index("ix_product_tech_versions_product_id", "product_tech_versions", ["product_id"])

    op.create_table(
        "product_aliases",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("alias_name", sa.String(length=200), nullable=False),
        sa.Column("source_hint", sa.String(length=100), nullable=True),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("alias_name", name="uq_product_alias_name"),
    )
    op.create_index("ix_product_aliases_product_id", "product_aliases", ["product_id"])
    op.create_index("ix_product_aliases_alias_name", "product_aliases", ["alias_name"])

    op.create_table(
        "defect_types",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=50), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("category", sa.String(length=80), nullable=True),
        sa.Column("is_compound", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("legacy_names", sa.JSON(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_index("ix_defect_types_code", "defect_types", ["code"])

    op.create_table(
        "defect_locations",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=50), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_index("ix_defect_locations_code", "defect_locations", ["code"])


def downgrade() -> None:
    op.drop_table("defect_locations")
    op.drop_table("defect_types")
    op.drop_table("product_aliases")
    op.drop_table("product_tech_versions")
    op.drop_table("products")
    op.drop_table("product_groups")
    op.drop_table("customers")
    op.drop_table("users")
    op.drop_table("shifts")
    op.drop_table("workshop_units")
    op.drop_table("factories")
    op.drop_table("role_permissions")
    op.drop_table("audit_logs")
