"""Add password_reset_otps table for email OTP password recovery

Revision ID: 0023_password_reset_otp
Revises: 0022_permission_hardening
Create Date: 2026-12-14 16:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0023_password_reset_otp"
down_revision = "0022_permission_hardening"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "password_reset_otps",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("email", sa.String(length=150), nullable=False),
        sa.Column("otp_hash", sa.String(length=128), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("requested_ip", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index("ix_password_reset_otps_user_id", "password_reset_otps", ["user_id"])
    op.create_index("ix_password_reset_otps_email", "password_reset_otps", ["email"])
    op.create_index("ix_password_reset_otps_expires_at", "password_reset_otps", ["expires_at"])
    op.create_index("ix_password_reset_otps_created_at", "password_reset_otps", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_password_reset_otps_created_at", table_name="password_reset_otps")
    op.drop_index("ix_password_reset_otps_expires_at", table_name="password_reset_otps")
    op.drop_index("ix_password_reset_otps_email", table_name="password_reset_otps")
    op.drop_index("ix_password_reset_otps_user_id", table_name="password_reset_otps")
    op.drop_table("password_reset_otps")
