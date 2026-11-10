"""Add product_id to ai_chat_messages for Product Workspace AI Chat

Revision ID: 0004_ai_chat_product_workspace
Revises: 0003_slices3_to_6_complete
Create Date: 2026-10-26 08:50:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0004_ai_chat_product_workspace"
down_revision = "0003_slices3_to_6_complete"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "ai_chat_messages",
        sa.Column("product_id", sa.Integer(), nullable=True),
    )
    op.create_index(
        "ix_ai_chat_messages_product_id",
        "ai_chat_messages",
        ["product_id"],
    )
    op.create_foreign_key(
        "fk_ai_chat_messages_product_id",
        "ai_chat_messages",
        "products",
        ["product_id"],
        ["id"],
        ondelete="CASCADE",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_ai_chat_messages_product_id", "ai_chat_messages", type_="foreignkey"
    )
    op.drop_index("ix_ai_chat_messages_product_id", table_name="ai_chat_messages")
    op.drop_column("ai_chat_messages", "product_id")
