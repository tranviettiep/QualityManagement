"""Add product_families catalog and link to product_groups & products

Revision ID: 0017_product_families
Revises: 0016_piecework_claims
Create Date: 2026-11-10 11:18:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0017_product_families"
down_revision = "0016_piecework_claims"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "product_families",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=50), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column(
            "sequence_order",
            sa.Integer(),
            server_default=sa.text("1"),
            nullable=False,
        ),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column(
            "is_active",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
        sa.Column("created_by", sa.String(length=150), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_product_families_code",
        "product_families",
        ["code"],
        unique=True,
    )

    op.add_column(
        "product_groups",
        sa.Column("product_family_id", sa.Integer(), nullable=True),
    )
    op.create_index(
        "ix_product_groups_product_family_id",
        "product_groups",
        ["product_family_id"],
    )
    op.create_foreign_key(
        "fk_product_groups_product_family_id",
        "product_groups",
        "product_families",
        ["product_family_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.add_column(
        "products",
        sa.Column("product_family_id", sa.Integer(), nullable=True),
    )
    op.create_index(
        "ix_products_product_family_id",
        "products",
        ["product_family_id"],
    )
    op.create_foreign_key(
        "fk_products_product_family_id",
        "products",
        "product_families",
        ["product_family_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # Seed 4 Họ sản phẩm cơ bản VICO & gán mặc định cho Nhóm SP + Sản phẩm hiện hữu
    op.execute(
        """
        INSERT INTO product_families (code, name, sequence_order, description, created_by)
        VALUES
            ('PHU_TUNG', 'Phụ tùng', 1, 'Các chi tiết phụ tùng đúc chung: tấm lót, hàm nghiền, búa, bạc, bích, bánh răng, dao, sàng...', 'system_seed'),
            ('BI_NGHIEN', 'Bi nghiền', 2, 'Dòng sản phẩm bi nghiền hợp kim chống mài mòn', 'system_seed'),
            ('CANH_XOAN_KHOP_NOI', 'Cánh xoắn & khớp nối', 3, 'Cánh xoắn, Auger và các dòng khớp nối cọc bê tông (Ishizue, Alkatop, Omega...)', 'system_seed'),
            ('CR', 'CR', 4, 'Dòng sản phẩm thuộc họ CR (CS-CR, L-CR và chi tiết khách hàng CR)', 'system_seed')
        ON CONFLICT (code) DO NOTHING;
        """
    )

    op.execute(
        """
        UPDATE product_groups
        SET product_family_id = pf.id
        FROM product_families pf
        WHERE product_groups.code = 'BI' AND pf.code = 'BI_NGHIEN';
        """
    )
    op.execute(
        """
        UPDATE product_groups
        SET product_family_id = pf.id
        FROM product_families pf
        WHERE product_groups.code IN ('CX', 'AU', 'IS', 'AL', 'OM')
          AND pf.code = 'CANH_XOAN_KHOP_NOI';
        """
    )
    op.execute(
        """
        UPDATE product_groups
        SET product_family_id = pf.id
        FROM product_families pf
        WHERE product_groups.code IN ('CS', 'L')
          AND pf.code = 'CR';
        """
    )
    op.execute(
        """
        UPDATE product_groups
        SET product_family_id = pf.id
        FROM product_families pf
        WHERE product_groups.product_family_id IS NULL
          AND pf.code = 'PHU_TUNG';
        """
    )

    # Gán Họ sản phẩm cho các sản phẩm đang có trong CSDL
    op.execute(
        """
        UPDATE products p
        SET product_family_id = pf.id
        FROM customers c, product_families pf
        WHERE p.customer_id = c.id
          AND UPPER(c.code) = 'CR'
          AND pf.code = 'CR'
          AND p.product_family_id IS NULL;
        """
    )
    op.execute(
        """
        UPDATE products p
        SET product_family_id = pg.product_family_id
        FROM product_groups pg
        WHERE p.product_group_id = pg.id
          AND p.product_family_id IS NULL
          AND pg.product_family_id IS NOT NULL;
        """
    )


def downgrade() -> None:
    op.drop_constraint("fk_products_product_family_id", "products", type_="foreignkey")
    op.drop_index("ix_products_product_family_id", table_name="products")
    op.drop_column("products", "product_family_id")

    op.drop_constraint(
        "fk_product_groups_product_family_id", "product_groups", type_="foreignkey"
    )
    op.drop_index("ix_product_groups_product_family_id", table_name="product_groups")
    op.drop_column("product_groups", "product_family_id")

    op.drop_index("ix_product_families_code", table_name="product_families")
    op.drop_table("product_families")
