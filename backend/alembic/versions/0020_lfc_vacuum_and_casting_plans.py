"""Add LFC vacuum monitoring, casting plans, flask packing, and BM0402 linkage

Revision ID: 0020_lfc_vacuum_plans
Revises: 0019_user_password_auth
Create Date: 2026-12-05 07:40:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0020_lfc_vacuum_plans"
down_revision = "0019_user_password_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "edge_device_configs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column(
            "device_id",
            sa.String(length=64),
            nullable=False,
            server_default="MINIPC-DUC1",
        ),
        sa.Column(
            "label",
            sa.String(length=150),
            nullable=False,
            server_default="MiniPC Đo Chân Không Đúc 1",
        ),
        sa.Column("base_url", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("api_key", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("pumps_json", sa.JSON(), nullable=False),
        sa.Column("timeout_sec", sa.Float(), nullable=False, server_default="2.5"),
        sa.Column(
            "is_active", sa.Boolean(), nullable=False, server_default=sa.true()
        ),
        sa.Column("last_health_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_health_json", sa.JSON(), nullable=True),
        sa.Column("updated_by", sa.String(length=150), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("device_id"),
    )
    op.create_index(
        "ix_edge_device_configs_device_id",
        "edge_device_configs",
        ["device_id"],
        unique=True,
    )

    op.create_table(
        "vacuum_batches",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("batch_uid", sa.String(length=128), nullable=False),
        sa.Column(
            "device_id",
            sa.String(length=64),
            nullable=False,
            server_default="MINIPC-DUC1",
        ),
        sa.Column("edge_batch_id", sa.Integer(), nullable=True),
        sa.Column("cluster_no", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("flask_no", sa.Integer(), nullable=False),
        sa.Column("pump_code", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("pump_label", sa.String(length=150), nullable=True),
        sa.Column("flask_label", sa.String(length=150), nullable=True),
        sa.Column("parallel_flasks", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "source", sa.String(length=32), nullable=False, server_default="LIVE_PLC"
        ),
        sa.Column(
            "status", sa.String(length=32), nullable=False, server_default="COMPLETED"
        ),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("duration_sec", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "unit", sa.String(length=24), nullable=False, server_default="kg/cm²"
        ),
        sa.Column(
            "working_threshold_kpa", sa.Float(), nullable=False, server_default="-10.0"
        ),
        sa.Column("p_sand_peak_kgcm2", sa.Float(), nullable=True),
        sa.Column("p_sand_worst_dip_kgcm2", sa.Float(), nullable=True),
        sa.Column("p_sand_avg_working_kgcm2", sa.Float(), nullable=True),
        sa.Column("p_source_peak_kgcm2", sa.Float(), nullable=True),
        sa.Column("delta_p_avg_working_kgcm2", sa.Float(), nullable=True),
        sa.Column("summary_kpa_json", sa.JSON(), nullable=True),
        sa.Column("samples_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("batch_uid"),
    )
    op.create_index(
        "ix_vacuum_batches_batch_uid", "vacuum_batches", ["batch_uid"], unique=True
    )
    op.create_index("ix_vacuum_batches_device_id", "vacuum_batches", ["device_id"])
    op.create_index("ix_vacuum_batches_flask_no", "vacuum_batches", ["flask_no"])
    op.create_index("ix_vacuum_batches_pump_code", "vacuum_batches", ["pump_code"])
    op.create_index("ix_vacuum_batches_started_at", "vacuum_batches", ["started_at"])
    op.create_index("ix_vacuum_batches_ended_at", "vacuum_batches", ["ended_at"])

    op.create_table(
        "vacuum_samples",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("vacuum_batch_id", sa.Integer(), nullable=False),
        sa.Column("seq_sec", sa.Integer(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("p_sand_kgcm2", sa.Float(), nullable=True),
        sa.Column("p_source_kgcm2", sa.Float(), nullable=True),
        sa.Column("delta_p_kgcm2", sa.Float(), nullable=True),
        sa.Column("p_sand_kpa", sa.Float(), nullable=False),
        sa.Column("p_source_kpa", sa.Float(), nullable=True),
        sa.Column("delta_p_kpa", sa.Float(), nullable=True),
        sa.Column("status_word", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "alarm_text",
            sa.String(length=255),
            nullable=False,
            server_default="Bình thường",
        ),
        sa.ForeignKeyConstraint(
            ["vacuum_batch_id"], ["vacuum_batches.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_vacuum_samples_vacuum_batch_id", "vacuum_samples", ["vacuum_batch_id"]
    )
    op.create_index(
        "ix_vacuum_samples_recorded_at", "vacuum_samples", ["recorded_at"]
    )
    op.create_index(
        "ix_vacuum_samples_batch_recorded",
        "vacuum_samples",
        ["vacuum_batch_id", "recorded_at"],
    )

    op.create_table(
        "casting_plans",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("workshop_unit_id", sa.Integer(), nullable=False),
        sa.Column("plan_date", sa.Date(), nullable=False),
        sa.Column(
            "shift_code",
            sa.String(length=50),
            nullable=False,
            server_default="DUC1_CA_DEM",
        ),
        sa.Column("source_filename", sa.String(length=255), nullable=True),
        sa.Column("sheet_name", sa.String(length=80), nullable=True),
        sa.Column(
            "status", sa.String(length=24), nullable=False, server_default="ACTIVE"
        ),
        sa.Column("notes", sa.Text(), nullable=True),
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
        sa.ForeignKeyConstraint(
            ["workshop_unit_id"], ["workshop_units.id"], ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_casting_plans_workshop_unit_id", "casting_plans", ["workshop_unit_id"]
    )
    op.create_index("ix_casting_plans_plan_date", "casting_plans", ["plan_date"])

    op.create_table(
        "casting_plan_items",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("casting_plan_id", sa.Integer(), nullable=False),
        sa.Column("line_no", sa.Integer(), nullable=False),
        sa.Column("raw_product_name", sa.String(length=300), nullable=False),
        sa.Column("product_name_clean", sa.String(length=255), nullable=False),
        sa.Column("serial_range_text", sa.String(length=255), nullable=True),
        sa.Column("product_id", sa.Integer(), nullable=True),
        sa.Column(
            "is_test_sample", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
        sa.Column("customer_name_raw", sa.String(length=255), nullable=True),
        sa.Column("steel_grade_raw", sa.Text(), nullable=True),
        sa.Column("weight_per_piece_kg", sa.Float(), nullable=True),
        sa.Column("weight_per_cluster_kg", sa.Float(), nullable=True),
        sa.Column("required_qty", sa.Integer(), nullable=True),
        sa.Column("plan_expr", sa.String(length=64), nullable=True),
        sa.Column(
            "process_type", sa.String(length=16), nullable=False, server_default="LFC"
        ),
        sa.Column("planned_clusters", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("pcs_per_cluster", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "planned_total_pcs", sa.Integer(), nullable=False, server_default="1"
        ),
        sa.Column("heat_group_weight_kg", sa.Float(), nullable=True),
        sa.Column("heat_batch_no", sa.String(length=64), nullable=True),
        sa.Column("actual_qty_raw", sa.String(length=64), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(
            ["casting_plan_id"], ["casting_plans.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_casting_plan_items_casting_plan_id",
        "casting_plan_items",
        ["casting_plan_id"],
    )
    op.create_index(
        "ix_casting_plan_items_product_id", "casting_plan_items", ["product_id"]
    )
    op.create_index(
        "ix_casting_plan_items_process_type", "casting_plan_items", ["process_type"]
    )

    op.create_table(
        "lfc_flasks",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("workshop_unit_id", sa.Integer(), nullable=False),
        sa.Column("casting_plan_id", sa.Integer(), nullable=True),
        sa.Column("report_date", sa.Date(), nullable=False),
        sa.Column("shift_code", sa.String(length=50), nullable=False),
        sa.Column("flask_no", sa.Integer(), nullable=False),
        sa.Column("cycle_no", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("flask_label", sa.String(length=120), nullable=True),
        sa.Column(
            "status", sa.String(length=24), nullable=False, server_default="PACKING"
        ),
        sa.Column("pump_code", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("parallel_flasks", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("heat_code", sa.String(length=64), nullable=True),
        sa.Column("pour_temp_c", sa.Float(), nullable=True),
        sa.Column("daily_report_id", sa.Integer(), nullable=True),
        sa.Column("pour_group_id", sa.Integer(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("packed_by", sa.String(length=150), nullable=True),
        sa.Column("poured_by", sa.String(length=150), nullable=True),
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
        sa.ForeignKeyConstraint(
            ["workshop_unit_id"], ["workshop_units.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["casting_plan_id"], ["casting_plans.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["daily_report_id"], ["daily_reports.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["pour_group_id"], ["pour_groups.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_lfc_flasks_workshop_unit_id", "lfc_flasks", ["workshop_unit_id"])
    op.create_index("ix_lfc_flasks_casting_plan_id", "lfc_flasks", ["casting_plan_id"])
    op.create_index("ix_lfc_flasks_report_date", "lfc_flasks", ["report_date"])
    op.create_index("ix_lfc_flasks_shift_code", "lfc_flasks", ["shift_code"])
    op.create_index("ix_lfc_flasks_flask_no", "lfc_flasks", ["flask_no"])
    op.create_index("ix_lfc_flasks_status", "lfc_flasks", ["status"])
    op.create_index("ix_lfc_flasks_daily_report_id", "lfc_flasks", ["daily_report_id"])
    op.create_index("ix_lfc_flasks_pour_group_id", "lfc_flasks", ["pour_group_id"])

    op.add_column(
        "report_lines", sa.Column("vacuum_batch_id", sa.Integer(), nullable=True)
    )
    op.add_column(
        "report_lines",
        sa.Column("vacuum_window_start_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "report_lines",
        sa.Column("vacuum_window_end_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("report_lines", sa.Column("flask_no", sa.Integer(), nullable=True))
    op.add_column("report_lines", sa.Column("pump_code", sa.Integer(), nullable=True))
    op.add_column(
        "report_lines", sa.Column("lfc_flask_id", sa.Integer(), nullable=True)
    )
    op.add_column(
        "report_lines", sa.Column("lfc_line_key", sa.String(length=160), nullable=True)
    )
    op.create_index(
        "ix_report_lines_vacuum_batch_id", "report_lines", ["vacuum_batch_id"]
    )
    op.create_index("ix_report_lines_lfc_flask_id", "report_lines", ["lfc_flask_id"])
    op.create_index("ix_report_lines_lfc_line_key", "report_lines", ["lfc_line_key"])
    op.create_foreign_key(
        "fk_report_lines_vacuum_batch_id",
        "report_lines",
        "vacuum_batches",
        ["vacuum_batch_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_report_lines_lfc_flask_id",
        "report_lines",
        "lfc_flasks",
        ["lfc_flask_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.create_table(
        "lfc_flask_clusters",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("flask_id", sa.Integer(), nullable=False),
        sa.Column("cluster_seq", sa.Integer(), nullable=False),
        sa.Column("casting_plan_item_id", sa.Integer(), nullable=True),
        sa.Column("product_id", sa.Integer(), nullable=True),
        sa.Column("product_name_snapshot", sa.String(length=255), nullable=False),
        sa.Column("pcs_per_cluster", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("weight_per_cluster_kg", sa.Float(), nullable=True),
        sa.Column(
            "status", sa.String(length=24), nullable=False, server_default="WAITING"
        ),
        sa.Column("pump_code", sa.Integer(), nullable=True),
        sa.Column("parallel_flasks", sa.Integer(), nullable=True),
        sa.Column("heat_code", sa.String(length=64), nullable=True),
        sa.Column("pour_temp_c", sa.Float(), nullable=True),
        sa.Column("pour_start_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("pour_end_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("pour_time_s", sa.Float(), nullable=True),
        sa.Column(
            "pour_time_manual_override",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column("pour_speed_kgs", sa.Float(), nullable=True),
        sa.Column(
            "plc_sync_status",
            sa.String(length=24),
            nullable=False,
            server_default="PENDING",
        ),
        sa.Column("plc_sync_error", sa.String(length=255), nullable=True),
        sa.Column("plc_d200_cluster_no", sa.Integer(), nullable=True),
        sa.Column("vacuum_batch_id", sa.Integer(), nullable=True),
        sa.Column("vacuum_actual_min_kgcm2", sa.Float(), nullable=True),
        sa.Column("vacuum_actual_max_kgcm2", sa.Float(), nullable=True),
        sa.Column("vacuum_avg_kgcm2", sa.Float(), nullable=True),
        sa.Column("vacuum_matched_samples", sa.Integer(), nullable=True),
        sa.Column("vacuum_match_note", sa.String(length=255), nullable=True),
        sa.Column("report_line_id", sa.Integer(), nullable=True),
        sa.Column("anomaly_note", sa.Text(), nullable=True),
        sa.Column("client_event_id", sa.String(length=64), nullable=True),
        sa.ForeignKeyConstraint(
            ["flask_id"], ["lfc_flasks.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["casting_plan_item_id"], ["casting_plan_items.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["vacuum_batch_id"], ["vacuum_batches.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["report_line_id"], ["report_lines.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("flask_id", "cluster_seq", name="uq_lfc_flask_cluster_seq"),
        sa.UniqueConstraint("client_event_id"),
    )
    op.create_index(
        "ix_lfc_flask_clusters_flask_id", "lfc_flask_clusters", ["flask_id"]
    )
    op.create_index(
        "ix_lfc_flask_clusters_casting_plan_item_id",
        "lfc_flask_clusters",
        ["casting_plan_item_id"],
    )
    op.create_index(
        "ix_lfc_flask_clusters_product_id", "lfc_flask_clusters", ["product_id"]
    )
    op.create_index("ix_lfc_flask_clusters_status", "lfc_flask_clusters", ["status"])
    op.create_index(
        "ix_lfc_flask_clusters_pour_start_at",
        "lfc_flask_clusters",
        ["pour_start_at"],
    )
    op.create_index(
        "ix_lfc_flask_clusters_vacuum_batch_id",
        "lfc_flask_clusters",
        ["vacuum_batch_id"],
    )
    op.create_index(
        "ix_lfc_flask_clusters_report_line_id",
        "lfc_flask_clusters",
        ["report_line_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_lfc_flask_clusters_report_line_id", table_name="lfc_flask_clusters"
    )
    op.drop_index(
        "ix_lfc_flask_clusters_vacuum_batch_id", table_name="lfc_flask_clusters"
    )
    op.drop_index(
        "ix_lfc_flask_clusters_pour_start_at", table_name="lfc_flask_clusters"
    )
    op.drop_index("ix_lfc_flask_clusters_status", table_name="lfc_flask_clusters")
    op.drop_index(
        "ix_lfc_flask_clusters_product_id", table_name="lfc_flask_clusters"
    )
    op.drop_index(
        "ix_lfc_flask_clusters_casting_plan_item_id",
        table_name="lfc_flask_clusters",
    )
    op.drop_index("ix_lfc_flask_clusters_flask_id", table_name="lfc_flask_clusters")
    op.drop_table("lfc_flask_clusters")

    op.drop_constraint(
        "fk_report_lines_lfc_flask_id", "report_lines", type_="foreignkey"
    )
    op.drop_constraint(
        "fk_report_lines_vacuum_batch_id", "report_lines", type_="foreignkey"
    )
    op.drop_index("ix_report_lines_lfc_line_key", table_name="report_lines")
    op.drop_index("ix_report_lines_lfc_flask_id", table_name="report_lines")
    op.drop_index("ix_report_lines_vacuum_batch_id", table_name="report_lines")
    op.drop_column("report_lines", "lfc_line_key")
    op.drop_column("report_lines", "lfc_flask_id")
    op.drop_column("report_lines", "pump_code")
    op.drop_column("report_lines", "flask_no")
    op.drop_column("report_lines", "vacuum_window_end_at")
    op.drop_column("report_lines", "vacuum_window_start_at")
    op.drop_column("report_lines", "vacuum_batch_id")

    op.drop_index("ix_lfc_flasks_pour_group_id", table_name="lfc_flasks")
    op.drop_index("ix_lfc_flasks_daily_report_id", table_name="lfc_flasks")
    op.drop_index("ix_lfc_flasks_status", table_name="lfc_flasks")
    op.drop_index("ix_lfc_flasks_flask_no", table_name="lfc_flasks")
    op.drop_index("ix_lfc_flasks_shift_code", table_name="lfc_flasks")
    op.drop_index("ix_lfc_flasks_report_date", table_name="lfc_flasks")
    op.drop_index("ix_lfc_flasks_casting_plan_id", table_name="lfc_flasks")
    op.drop_index("ix_lfc_flasks_workshop_unit_id", table_name="lfc_flasks")
    op.drop_table("lfc_flasks")

    op.drop_index(
        "ix_casting_plan_items_process_type", table_name="casting_plan_items"
    )
    op.drop_index("ix_casting_plan_items_product_id", table_name="casting_plan_items")
    op.drop_index(
        "ix_casting_plan_items_casting_plan_id", table_name="casting_plan_items"
    )
    op.drop_table("casting_plan_items")

    op.drop_index("ix_casting_plans_plan_date", table_name="casting_plans")
    op.drop_index("ix_casting_plans_workshop_unit_id", table_name="casting_plans")
    op.drop_table("casting_plans")

    op.drop_index("ix_vacuum_samples_batch_recorded", table_name="vacuum_samples")
    op.drop_index("ix_vacuum_samples_recorded_at", table_name="vacuum_samples")
    op.drop_index("ix_vacuum_samples_vacuum_batch_id", table_name="vacuum_samples")
    op.drop_table("vacuum_samples")

    op.drop_index("ix_vacuum_batches_ended_at", table_name="vacuum_batches")
    op.drop_index("ix_vacuum_batches_started_at", table_name="vacuum_batches")
    op.drop_index("ix_vacuum_batches_pump_code", table_name="vacuum_batches")
    op.drop_index("ix_vacuum_batches_flask_no", table_name="vacuum_batches")
    op.drop_index("ix_vacuum_batches_device_id", table_name="vacuum_batches")
    op.drop_index("ix_vacuum_batches_batch_uid", table_name="vacuum_batches")
    op.drop_table("vacuum_batches")

    op.drop_index(
        "ix_edge_device_configs_device_id", table_name="edge_device_configs"
    )
    op.drop_table("edge_device_configs")
