"""Create customer_complaints table for KPH Step 1 inheritance

Revision ID: 0014_customer_complaints
Revises: 0013_kph_defect_class_text
Create Date: 2026-11-05 17:36:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0014_customer_complaints"
down_revision = "0013_kph_defect_class_text"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "customer_complaints",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=40), nullable=False),
        sa.Column("received_date", sa.Date(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("defect_type_id", sa.Integer(), nullable=False),
        sa.Column("complaint_qty", sa.Integer(), nullable=True),
        sa.Column("feedback_content", sa.Text(), server_default="", nullable=False),
        sa.Column("ticket_id", sa.Integer(), nullable=True),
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
        sa.ForeignKeyConstraint(["defect_type_id"], ["defect_types.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["ticket_id"], ["defect_tickets.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_customer_complaints_code", "customer_complaints", ["code"], unique=True)
    op.create_index("ix_customer_complaints_received_date", "customer_complaints", ["received_date"])
    op.create_index("ix_customer_complaints_product_id", "customer_complaints", ["product_id"])
    op.create_index("ix_customer_complaints_defect_type_id", "customer_complaints", ["defect_type_id"])
    op.create_index("ix_customer_complaints_ticket_id", "customer_complaints", ["ticket_id"])


def downgrade() -> None:
    op.drop_index("ix_customer_complaints_ticket_id", table_name="customer_complaints")
    op.drop_index("ix_customer_complaints_defect_type_id", table_name="customer_complaints")
    op.drop_index("ix_customer_complaints_product_id", table_name="customer_complaints")
    op.drop_index("ix_customer_complaints_received_date", table_name="customer_complaints")
    op.drop_index("ix_customer_complaints_code", table_name="customer_complaints")
    op.drop_table("customer_complaints")
