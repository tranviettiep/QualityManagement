from datetime import UTC, date, datetime, timedelta
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


ALBUM_LINK_DAYS = 30


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    entity_type: Mapped[str] = mapped_column(String(64), index=True)
    entity_id: Mapped[str] = mapped_column(String(64), index=True)
    action: Mapped[str] = mapped_column(String(32), index=True)
    actor_user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    actor_email: Mapped[str | None] = mapped_column(String(150), nullable=True)
    before_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    after_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class RolePermission(Base):
    __tablename__ = "role_permissions"
    __table_args__ = (
        UniqueConstraint("role_code", "permission_key", name="uq_role_permission"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    role_code: Mapped[str] = mapped_column(String(50), index=True, nullable=False)
    permission_key: Mapped[str] = mapped_column(String(80), index=True, nullable=False)
    is_allowed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    updated_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class Factory(Base):
    __tablename__ = "factories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    workshops: Mapped[list["WorkshopUnit"]] = relationship(
        back_populates="factory", order_by="WorkshopUnit.sequence_order"
    )


class WorkshopUnit(Base):
    __tablename__ = "workshop_units"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    factory_id: Mapped[int] = mapped_column(
        ForeignKey("factories.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    code: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    sequence_order: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    has_daily_report: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    default_form_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    factory: Mapped["Factory"] = relationship(back_populates="workshops")
    shifts: Mapped[list["Shift"]] = relationship(back_populates="workshop_unit")
    users: Mapped[list["User"]] = relationship(back_populates="workshop_unit")


class Shift(Base):
    __tablename__ = "shifts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    workshop_unit_id: Mapped[int | None] = mapped_column(
        ForeignKey("workshop_units.id", ondelete="CASCADE"), index=True, nullable=True
    )
    start_time: Mapped[str] = mapped_column(String(5), nullable=False)  # HH:MM
    end_time: Mapped[str] = mapped_column(String(5), nullable=False)  # HH:MM
    crosses_midnight: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    workshop_unit: Mapped["WorkshopUnit | None"] = relationship(back_populates="shifts")


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(150), unique=True, index=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    role_code: Mapped[str] = mapped_column(String(50), index=True, nullable=False)
    workshop_unit_id: Mapped[int | None] = mapped_column(
        ForeignKey("workshop_units.id", ondelete="SET NULL"), index=True, nullable=True
    )
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    must_change_password: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    password_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    workshop_unit: Mapped["WorkshopUnit | None"] = relationship(back_populates="users")

    @property
    def has_password(self) -> bool:
        return bool(self.password_hash)


class PasswordResetOtp(Base):
    __tablename__ = "password_reset_otps"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    email: Mapped[str] = mapped_column(String(150), index=True, nullable=False)
    otp_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    requested_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True, nullable=False
    )


class Customer(Base):
    __tablename__ = "customers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    customer_type: Mapped[str] = mapped_column(
        String(20), default="ENTERPRISE", nullable=False
    )  # ENTERPRISE | INDIVIDUAL
    legacy_aliases: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    drive_folder_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    drive_folder_ref: Mapped[str | None] = mapped_column(String(255), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    products: Mapped[list["Product"]] = relationship(back_populates="customer")


class ProductFamily(Base):
    __tablename__ = "product_families"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    sequence_order: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    product_groups: Mapped[list["ProductGroup"]] = relationship(back_populates="product_family")
    products: Mapped[list["Product"]] = relationship(back_populates="product_family")


class ProductGroup(Base):
    __tablename__ = "product_groups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(4), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    product_family_id: Mapped[int | None] = mapped_column(
        ForeignKey("product_families.id", ondelete="SET NULL"), index=True, nullable=True
    )
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    product_family: Mapped["ProductFamily | None"] = relationship(
        back_populates="product_groups", lazy="selectin"
    )
    products: Mapped[list["Product"]] = relationship(back_populates="product_group")


class Product(Base):
    __tablename__ = "products"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), index=True, nullable=False)

    customer_id: Mapped[int | None] = mapped_column(
        ForeignKey("customers.id", ondelete="RESTRICT"), index=True, nullable=True
    )
    product_group_id: Mapped[int | None] = mapped_column(
        ForeignKey("product_groups.id", ondelete="RESTRICT"), index=True, nullable=True
    )
    product_family_id: Mapped[int | None] = mapped_column(
        ForeignKey("product_families.id", ondelete="SET NULL"), index=True, nullable=True
    )

    drawing_seq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    part_seq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_multi_part_drawing: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_multi_group_drawing: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    # Quy ước Câu 57: 1 ô Mác thép duy nhất xuyên suốt toàn bộ báo cáo xưởng
    steel_grade: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    casting_process: Mapped[str] = mapped_column(
        String(32), default="LFC", nullable=False
    )  # LFC | ALFASET | DISAMATIC

    # Ngưỡng công nghệ chuẩn (Áp suất lưu số dương theo Quy ước 5.3)
    vacuum_min_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_max_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_temp_min_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_temp_max_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_speed_min_kgs: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_speed_max_kgs: Mapped[float | None] = mapped_column(Float, nullable=True)
    weight_per_piece_kg: Mapped[float | None] = mapped_column(Float, nullable=True)

    # Đặc trưng hình học vật đúc (phục vụ học chéo giữa hàng nghìn mã SP)
    wall_thickness_min_mm: Mapped[float | None] = mapped_column(Float, nullable=True)
    wall_thickness_max_mm: Mapped[float | None] = mapped_column(Float, nullable=True)
    has_sand_core: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    bounding_box_mm: Mapped[str | None] = mapped_column(String(100), nullable=True)
    thermal_hotspot_count: Mapped[int | None] = mapped_column(Integer, nullable=True)

    is_active_production: Mapped[bool] = mapped_column(
        Boolean, default=True, index=True, nullable=False
    )
    approval_status: Mapped[str] = mapped_column(
        String(32), default="APPROVED", index=True, nullable=False
    )  # APPROVED | PENDING_APPROVAL | REJECTED
    proposed_by_workshop_id: Mapped[int | None] = mapped_column(
        ForeignKey("workshop_units.id", ondelete="SET NULL"), nullable=True
    )
    current_tech_version_no: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    drive_folder_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    drive_subfolders_json: Mapped[dict[str, str] | None] = mapped_column(JSON, nullable=True)
    suggested_doc_codes_json: Mapped[dict[str, str] | None] = mapped_column(JSON, nullable=True)
    legacy_doc_codes_json: Mapped[dict[str, str] | None] = mapped_column(JSON, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    customer: Mapped["Customer | None"] = relationship(back_populates="products")
    product_group: Mapped["ProductGroup | None"] = relationship(back_populates="products")
    product_family: Mapped["ProductFamily | None"] = relationship(
        back_populates="products", lazy="selectin"
    )
    proposed_by_workshop: Mapped["WorkshopUnit | None"] = relationship(
        foreign_keys=[proposed_by_workshop_id]
    )
    tech_versions: Mapped[list["ProductTechVersion"]] = relationship(
        back_populates="product",
        cascade="all, delete-orphan",
        order_by="ProductTechVersion.version_no.desc()",
    )
    aliases: Mapped[list["ProductAlias"]] = relationship(
        back_populates="product",
        cascade="all, delete-orphan",
        order_by="ProductAlias.alias_name",
    )


class ProductTechVersion(Base):
    __tablename__ = "product_tech_versions"
    __table_args__ = (
        UniqueConstraint("product_id", "version_no", name="uq_product_tech_version"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(
        ForeignKey("products.id", ondelete="CASCADE"), index=True, nullable=False
    )
    version_no: Mapped[int] = mapped_column(Integer, nullable=False)
    steel_grade: Mapped[str] = mapped_column(String(255), nullable=False)
    casting_process: Mapped[str] = mapped_column(String(32), nullable=False)
    vacuum_min_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_max_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_temp_min_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_temp_max_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_speed_min_kgs: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_speed_max_kgs: Mapped[float | None] = mapped_column(Float, nullable=True)
    change_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    effective_from: Mapped[date] = mapped_column(
        Date, server_default=func.current_date(), nullable=False
    )
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    product: Mapped["Product"] = relationship(back_populates="tech_versions")


class ProductAlias(Base):
    __tablename__ = "product_aliases"
    __table_args__ = (
        UniqueConstraint("alias_name", name="uq_product_alias_name"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(
        ForeignKey("products.id", ondelete="CASCADE"), index=True, nullable=False
    )
    alias_name: Mapped[str] = mapped_column(String(200), index=True, nullable=False)
    source_hint: Mapped[str | None] = mapped_column(String(100), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    product: Mapped["Product"] = relationship(back_populates="aliases")


class DefectType(Base):
    """1 Danh mục Loại lỗi chung dùng cho cả cột Tình trạng lỗi (Xử lý) và Tình trạng hỏng (Hỏng)."""

    __tablename__ = "defect_types"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str | None] = mapped_column(String(80), nullable=True)
    is_compound: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    legacy_names: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class DefectLocation(Base):
    __tablename__ = "defect_locations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class DailyReport(Base):
    __tablename__ = "daily_reports"
    __table_args__ = (
        UniqueConstraint(
            "workshop_unit_id",
            "report_date",
            "shift_code",
            name="uq_daily_report_ws_date_shift",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    workshop_unit_id: Mapped[int] = mapped_column(
        ForeignKey("workshop_units.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    form_code: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    report_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    shift_code: Mapped[str] = mapped_column(String(50), nullable=False)
    shift_label: Mapped[str] = mapped_column(String(120), nullable=False)
    reporter_name: Mapped[str] = mapped_column(String(150), default="", nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), default="SUBMITTED", nullable=False
    )  # DRAFT | SUBMITTED
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    unlocked_until: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    album_share_token: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False
    )
    album_expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC) + timedelta(days=ALBUM_LINK_DAYS),
        server_default=text("now() + interval '30 days'"),
        nullable=False,
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    workshop_unit: Mapped["WorkshopUnit"] = relationship()
    pour_groups: Mapped[list["PourGroup"]] = relationship(
        back_populates="daily_report",
        cascade="all, delete-orphan",
        order_by="PourGroup.id",
    )
    lines: Mapped[list["ReportLine"]] = relationship(
        back_populates="daily_report",
        cascade="all, delete-orphan",
        order_by="ReportLine.line_no",
    )


class PourGroup(Base):
    """Nhóm rót chung (BM.KTCN.04.02 — Đúc 1, VD gộp ALKTOP 1130M/1135M/1335M)."""

    __tablename__ = "pour_groups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    daily_report_id: Mapped[int] = mapped_column(
        ForeignKey("daily_reports.id", ondelete="CASCADE"), index=True, nullable=False
    )
    group_code: Mapped[str] = mapped_column(String(64), nullable=False)
    vacuum_actual_min_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_actual_max_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_source: Mapped[str | None] = mapped_column(String(16), nullable=True)
    pour_temp_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_weight_kg: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_time_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_speed_kgs: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_start_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    daily_report: Mapped["DailyReport"] = relationship(back_populates="pour_groups")
    lines: Mapped[list["ReportLine"]] = relationship(back_populates="pour_group")


class ReportLine(Base):
    __tablename__ = "report_lines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    daily_report_id: Mapped[int] = mapped_column(
        ForeignKey("daily_reports.id", ondelete="CASCADE"), index=True, nullable=False
    )
    line_no: Mapped[int] = mapped_column(Integer, nullable=False)
    product_id: Mapped[int] = mapped_column(
        ForeignKey("products.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    pour_group_id: Mapped[int | None] = mapped_column(
        ForeignKey("pour_groups.id", ondelete="SET NULL"), index=True, nullable=True
    )
    heat_code: Mapped[str | None] = mapped_column(String(64), nullable=True)

    # BM.KTCN.04.03
    evaluated_qty: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_100_pass: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    # BM.KTCN.04.02 (PX Đúc 1 — LFC & Alfaset)
    cast_qty_text: Mapped[str | None] = mapped_column(String(64), nullable=True)
    cast_total_pcs: Mapped[int | None] = mapped_column(Integer, nullable=True)
    vacuum_actual_min_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_actual_max_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_source: Mapped[str | None] = mapped_column(String(16), nullable=True)
    pour_temp_actual_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_weight_kg: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_time_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_speed_actual_kgs: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_start_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    anomaly_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Yêu cầu riêng theo dòng (NULL = theo Danh mục SP): ">0,55", "0,4", "0,4 - 0,6", "Max"
    req_vacuum_text: Mapped[str | None] = mapped_column(String(40), nullable=True)
    req_temp_text: Mapped[str | None] = mapped_column(String(40), nullable=True)
    req_speed_text: Mapped[str | None] = mapped_column(String(40), nullable=True)
    has_spec_violation: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    violation_flags_json: Mapped[dict[str, bool] | None] = mapped_column(
        JSON, nullable=True
    )

    # Liên kết dữ liệu chân không 1 Hz (MiniPC) & Bãi rót LFC
    vacuum_batch_id: Mapped[int | None] = mapped_column(
        ForeignKey("vacuum_batches.id", ondelete="SET NULL"), index=True, nullable=True
    )
    vacuum_window_start_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    vacuum_window_end_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    flask_no: Mapped[int | None] = mapped_column(Integer, nullable=True)
    pump_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    lfc_flask_id: Mapped[int | None] = mapped_column(
        ForeignKey("lfc_flasks.id", ondelete="SET NULL"), index=True, nullable=True
    )
    lfc_line_key: Mapped[str | None] = mapped_column(
        String(160), index=True, nullable=True
    )

    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    daily_report: Mapped["DailyReport"] = relationship(back_populates="lines")
    product: Mapped["Product"] = relationship()
    pour_group: Mapped["PourGroup | None"] = relationship(back_populates="lines")
    vacuum_batch: Mapped["VacuumBatch | None"] = relationship()
    lfc_clusters: Mapped[list["LfcFlaskCluster"]] = relationship(
        back_populates="report_line",
        order_by="LfcFlaskCluster.cluster_seq",
    )
    defect_rows: Mapped[list["ReportDefectRow"]] = relationship(
        back_populates="report_line",
        cascade="all, delete-orphan",
        order_by="ReportDefectRow.row_order",
    )
    line_attachments: Mapped[list["Attachment"]] = relationship(
        back_populates="report_line",
        cascade="all, delete-orphan",
        order_by="Attachment.id",
    )


class DefectTicket(Base):
    """Hồ sơ KPH 4 bước: Mở KPH -> Dự thảo NCCN (tham vấn AI local) & Họp chốt -> Triển khai v1,v2 -> Báo cáo & Duyệt Bài học KB."""

    __tablename__ = "defect_tickets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(40), unique=True, index=True, nullable=False)
    product_id: Mapped[int] = mapped_column(
        ForeignKey("products.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    symptom_defect_type_id: Mapped[int] = mapped_column(
        ForeignKey("defect_types.id", ondelete="RESTRICT"), index=True, nullable=False
    )

    # Bước 1 — Nguồn phát sinh & Bối cảnh bài toán công nghệ
    source_type: Mapped[str] = mapped_column(
        String(32), default="INTERNAL", server_default="INTERNAL", nullable=False
    )  # INTERNAL | CUSTOMER_COMPLAINT | AUDIT
    workshop_unit_id: Mapped[int | None] = mapped_column(
        ForeignKey("workshop_units.id", ondelete="SET NULL"), index=True, nullable=True
    )
    batch_or_po_ref: Mapped[str | None] = mapped_column(String(120), nullable=True)
    affected_qty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_note: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Bước 2a — Bản Dự thảo của nhân viên NCCN (sau khi tham vấn AI local Antigravity/Claude)
    draft_defect_class: Mapped[str | None] = mapped_column(Text, nullable=True)
    draft_root_cause: Mapped[str | None] = mapped_column(Text, nullable=True)
    draft_ai_consult_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    draft_goods_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    draft_process_change: Mapped[str | None] = mapped_column(Text, nullable=True)
    draft_updated_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    draft_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Bước 2b — Nguyên nhân gốc chính thức đã chốt sau cuộc họp & Rà soát ngang
    metallurgical_defect_class: Mapped[str | None] = mapped_column(
        Text, nullable=True
    )
    interview_facts_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    verified_root_cause: Mapped[str | None] = mapped_column(Text, nullable=True)
    horizontal_check_note: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Bước 4 — Báo cáo tổng kết HĐKP & Phê duyệt Thẻ bài học vào Kho Tri Thức
    successful_fix_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    failed_fixes_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    effectiveness_evidence: Mapped[str | None] = mapped_column(Text, nullable=True)
    rate_before_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    rate_after_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    closed_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    lesson_kb_entry_id: Mapped[int | None] = mapped_column(
        ForeignKey("knowledge_entries.id", ondelete="SET NULL"), index=True, nullable=True
    )
    lesson_approved_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    lesson_approved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    status: Mapped[str] = mapped_column(
        String(32), default="OPEN", index=True, nullable=False
    )  # OPEN | DRAFT_READY | IN_MEETING | MONITORING | PENDING_LESSON_APPROVAL | CLOSED_EFFECTIVE
    priority_flags_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    closed_report_drive_ref: Mapped[str | None] = mapped_column(
        String(500), nullable=True
    )
    closed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    product: Mapped["Product"] = relationship()
    symptom_defect_type: Mapped["DefectType"] = relationship()
    workshop_unit: Mapped["WorkshopUnit | None"] = relationship()
    lesson_kb_entry: Mapped["KnowledgeEntry | None"] = relationship(
        foreign_keys=[lesson_kb_entry_id]
    )
    recommendations: Mapped[list["RecommendationVersion"]] = relationship(
        back_populates="ticket",
        cascade="all, delete-orphan",
        order_by="RecommendationVersion.version_no",
    )
    defect_rows: Mapped[list["ReportDefectRow"]] = relationship(back_populates="ticket")
    customer_complaints: Mapped[list["CustomerComplaint"]] = relationship(
        back_populates="ticket"
    )
    chat_messages: Mapped[list["AiChatMessage"]] = relationship(
        back_populates="ticket",
        cascade="all, delete-orphan",
        order_by="AiChatMessage.id",
    )


class CustomerComplaint(Base):
    """Sổ Khiếu nại khách hàng tối giản để lưu trữ và kế thừa sang Bước 1 của Hồ sơ KPH."""

    __tablename__ = "customer_complaints"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(40), unique=True, index=True, nullable=False)
    received_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    product_id: Mapped[int] = mapped_column(
        ForeignKey("products.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    defect_type_id: Mapped[int] = mapped_column(
        ForeignKey("defect_types.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    complaint_qty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    feedback_content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    ticket_id: Mapped[int | None] = mapped_column(
        ForeignKey("defect_tickets.id", ondelete="SET NULL"), index=True, nullable=True
    )
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    product: Mapped["Product"] = relationship()
    defect_type: Mapped["DefectType"] = relationship()
    ticket: Mapped["DefectTicket | None"] = relationship(
        back_populates="customer_complaints"
    )


class RecommendationVersion(Base):
    """Phương án xử lý theo phiên bản v1, v2... (thay biên bản Họp Công nghệ)."""

    __tablename__ = "recommendation_versions"
    __table_args__ = (
        UniqueConstraint("ticket_id", "version_no", name="uq_ticket_rec_version"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ticket_id: Mapped[int] = mapped_column(
        ForeignKey("defect_tickets.id", ondelete="CASCADE"), index=True, nullable=False
    )
    version_no: Mapped[int] = mapped_column(Integer, nullable=False)
    meeting_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    approved_by: Mapped[str] = mapped_column(String(150), nullable=False)
    action_owner: Mapped[str | None] = mapped_column(String(150), nullable=True)
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    current_goods_action: Mapped[str] = mapped_column(Text, nullable=False)
    process_change_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    process_change_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    needs_hdcn_reissue: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    hdcn_reissued_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    effectiveness_status: Mapped[str] = mapped_column(
        String(32), default="PENDING", nullable=False
    )  # PENDING | EFFECTIVE | NOT_EFFECTIVE
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    ticket: Mapped["DefectTicket"] = relationship(back_populates="recommendations")


class ReportDefectRow(Base):
    __tablename__ = "report_defect_rows"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    report_line_id: Mapped[int] = mapped_column(
        ForeignKey("report_lines.id", ondelete="CASCADE"), index=True, nullable=False
    )
    ticket_id: Mapped[int | None] = mapped_column(
        ForeignKey("defect_tickets.id", ondelete="SET NULL"), index=True, nullable=True
    )
    row_order: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    rework_defect_type_id: Mapped[int | None] = mapped_column(
        ForeignKey("defect_types.id", ondelete="RESTRICT"), index=True, nullable=True
    )
    scrap_defect_type_id: Mapped[int | None] = mapped_column(
        ForeignKey("defect_types.id", ondelete="RESTRICT"), index=True, nullable=True
    )

    pass_qty: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    rework_qty: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    scrap_qty: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_pass_manual_override: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )

    handling_mode: Mapped[str | None] = mapped_column(
        String(32), nullable=True
    )  # SELF | REQUEST_NCCN
    defect_location_id: Mapped[int | None] = mapped_column(
        ForeignKey("defect_locations.id", ondelete="SET NULL"), nullable=True
    )
    defect_location_note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    previous_rate_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    trend_vs_previous: Mapped[str | None] = mapped_column(
        String(32), nullable=True
    )  # IMPROVED | NO_CHANGE | WORSE | FIRST_TIME
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    report_line: Mapped["ReportLine"] = relationship(back_populates="defect_rows")
    ticket: Mapped["DefectTicket | None"] = relationship(back_populates="defect_rows")
    rework_defect_type: Mapped["DefectType | None"] = relationship(
        foreign_keys=[rework_defect_type_id]
    )
    scrap_defect_type: Mapped["DefectType | None"] = relationship(
        foreign_keys=[scrap_defect_type_id]
    )
    defect_location: Mapped["DefectLocation | None"] = relationship()
    attachments: Mapped[list["Attachment"]] = relationship(
        back_populates="defect_row",
        cascade="all, delete-orphan",
        order_by="Attachment.id",
    )


class Attachment(Base):
    __tablename__ = "attachments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    report_defect_row_id: Mapped[int | None] = mapped_column(
        ForeignKey("report_defect_rows.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    report_line_id: Mapped[int | None] = mapped_column(
        ForeignKey("report_lines.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    product_id: Mapped[int] = mapped_column(
        ForeignKey("products.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(80), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    drive_backend: Mapped[str] = mapped_column(String(32), nullable=False)
    drive_file_ref: Mapped[str] = mapped_column(String(500), nullable=False)
    drive_web_link: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    defect_row: Mapped["ReportDefectRow | None"] = relationship(
        back_populates="attachments"
    )
    report_line: Mapped["ReportLine | None"] = relationship(
        back_populates="line_attachments"
    )


class KnowledgeEntry(Base):
    """Kho tri thức pgvector (1536 chiều): Tài liệu HDCN, Thẻ bài học chuẩn & Tóm tắt lịch sử."""

    __tablename__ = "knowledge_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source_type: Mapped[str] = mapped_column(
        String(40), index=True, nullable=False
    )  # HDCN_DOC | SOP | LESSON_CARD | HISTORICAL_SUMMARY | RD_EXPERIMENT | REFERENCE_BOOK
    product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="SET NULL"), index=True, nullable=True
    )
    product_group_code: Mapped[str | None] = mapped_column(
        String(16), index=True, nullable=True
    )
    process_scope: Mapped[str] = mapped_column(
        String(40), default="ALL", index=True, nullable=False
    )  # ALL | FOAM_PATTERN | MOLDING_LFC | MOLDING_ALFASET | MELTING_POURING | HEAT_TREAT | MACHINING | FINISHING_QC
    is_restricted: Mapped[bool] = mapped_column(
        Boolean, default=False, index=True, nullable=False
    )  # Tài liệu độc quyền hạn chế (kb.view_restricted)
    parent_entry_id: Mapped[int | None] = mapped_column(
        ForeignKey("knowledge_entries.id", ondelete="CASCADE"), index=True, nullable=True
    )
    chunk_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    page_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    doc_code: Mapped[str | None] = mapped_column(String(120), nullable=True)
    drive_file_ref: Mapped[str | None] = mapped_column(
        String(500), index=True, nullable=True
    )
    raw_text: Mapped[str] = mapped_column(Text, nullable=False)
    structured_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    sync_status: Mapped[str] = mapped_column(
        String(32), default="READY", index=True, nullable=False
    )  # READY | NEEDS_REVIEW | OBSOLETE
    embedding_model: Mapped[str] = mapped_column(
        String(80), default="local-ngram-v1", index=True, nullable=False
    )
    embedding: Mapped[Any] = mapped_column(Vector(1536), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    product: Mapped["Product | None"] = relationship()


class KaizenProject(Base):
    """Dự án & Chương trình cải tiến công nghệ (áp dụng cho 1 SP, nhiều SP, Nhóm SP hoặc Toàn công đoạn)."""

    __tablename__ = "kaizen_projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="SET NULL"), index=True, nullable=True
    )
    product_group_id: Mapped[int | None] = mapped_column(
        ForeignKey("product_groups.id", ondelete="SET NULL"), index=True, nullable=True
    )
    product_ids_json: Mapped[list[int]] = mapped_column(
        JSON, default=list, nullable=False
    )
    process_scope: Mapped[str] = mapped_column(
        String(40), default="ALL", index=True, nullable=False
    )
    target_defect_type_id: Mapped[int | None] = mapped_column(
        ForeignKey("defect_types.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(
        String(32), default="NEW", index=True, nullable=False
    )  # NEW | IN_PROGRESS | COMPLETED
    owner_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    problem_statement: Mapped[str | None] = mapped_column(Text, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    metric_unit: Mapped[str | None] = mapped_column(
        String(60), default="% lỗi", nullable=True
    )
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    process_params_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    before_defect_rate_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    target_metric_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    after_defect_rate_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    conclusion_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    drive_folder_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    drive_folder_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    approved_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    product: Mapped["Product | None"] = relationship()
    product_group: Mapped["ProductGroup | None"] = relationship()
    target_defect_type: Mapped["DefectType | None"] = relationship()
    tasks: Mapped[list["KaizenTask"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="KaizenTask.task_order, KaizenTask.id",
    )
    samples: Mapped[list["TrialSample"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="TrialSample.sample_order",
    )
    reports: Mapped[list["KaizenReportDocument"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="KaizenReportDocument.id.desc()",
    )


class KaizenTask(Base):
    """Các công việc / task nhỏ bên trong từng Dự án Cải tiến (Đang triển khai | Hoàn thành)."""

    __tablename__ = "kaizen_tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    kaizen_project_id: Mapped[int] = mapped_column(
        ForeignKey("kaizen_projects.id", ondelete="CASCADE"), index=True, nullable=False
    )
    task_order: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    assignee_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(
        String(32), default="IN_PROGRESS", index=True, nullable=False
    )  # IN_PROGRESS | COMPLETED
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    project: Mapped["KaizenProject"] = relationship(back_populates="tasks")


class TrialSample(Base):
    __tablename__ = "trial_samples"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    kaizen_project_id: Mapped[int] = mapped_column(
        ForeignKey("kaizen_projects.id", ondelete="CASCADE"), index=True, nullable=False
    )
    sample_order: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    sample_code: Mapped[str] = mapped_column(String(64), nullable=False)
    trial_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    change_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    outcome_status: Mapped[str] = mapped_column(
        String(24), default="PROMISING", nullable=False
    )  # FAILED | PROMISING | ADOPTED
    custom_params_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    pour_temp_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_summary_text: Mapped[str | None] = mapped_column(String(100), nullable=True)
    pour_speed_kgs: Mapped[float | None] = mapped_column(Float, nullable=True)
    is_collapsed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    collapse_second: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_best_sample: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    result_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    project: Mapped["KaizenProject"] = relationship(back_populates="samples")
    pressure_points: Mapped[list["PressurePoint"]] = relationship(
        back_populates="sample",
        cascade="all, delete-orphan",
        order_by="PressurePoint.second_mark",
    )


class KaizenReportDocument(Base):
    """Biểu mẫu Báo cáo Dự án Cải tiến (nhập trực tiếp + đính kèm file tùy chọn, duyệt & Vector hóa KB)."""

    __tablename__ = "kaizen_report_documents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    kaizen_project_id: Mapped[int] = mapped_column(
        ForeignKey("kaizen_projects.id", ondelete="CASCADE"), index=True, nullable=False
    )
    trial_sample_id: Mapped[int | None] = mapped_column(
        ForeignKey("trial_samples.id", ondelete="SET NULL"), index=True, nullable=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    report_content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    original_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    mime_type: Mapped[str | None] = mapped_column(String(120), nullable=True)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    drive_backend: Mapped[str | None] = mapped_column(String(32), nullable=True)
    drive_file_ref: Mapped[str | None] = mapped_column(
        String(500), index=True, nullable=True
    )
    drive_web_link: Mapped[str | None] = mapped_column(String(500), nullable=True)
    extracted_markdown: Mapped[str] = mapped_column(Text, default="", nullable=False)
    extraction_status: Mapped[str] = mapped_column(
        String(32), default="READY", nullable=False
    )  # READY | NEEDS_REVIEW
    status: Mapped[str] = mapped_column(
        String(32), default="PENDING_APPROVAL", index=True, nullable=False
    )  # PENDING_APPROVAL | COMPLETED
    approved_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    kb_entry_id: Mapped[int | None] = mapped_column(
        ForeignKey("knowledge_entries.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    vectorized_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    project: Mapped["KaizenProject"] = relationship(back_populates="reports")
    trial_sample: Mapped["TrialSample | None"] = relationship()
    kb_entry: Mapped["KnowledgeEntry | None"] = relationship()


class PressurePoint(Base):
    __tablename__ = "pressure_points"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trial_sample_id: Mapped[int] = mapped_column(
        ForeignKey("trial_samples.id", ondelete="CASCADE"), index=True, nullable=False
    )
    second_mark: Mapped[int] = mapped_column(Integer, nullable=False)  # 0..90s
    vacuum_load_kgcm2: Mapped[float] = mapped_column(Float, nullable=False)  # 0..0.7
    event_label: Mapped[str | None] = mapped_column(String(200), nullable=True)

    sample: Mapped["TrialSample"] = relationship(back_populates="pressure_points")


class AiProviderConfig(Base):
    """Cấu hình động Cổng AI đa hãng (OpenAI + Google Gemini + Anthropic Claude)."""

    __tablename__ = "ai_provider_configs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    singleton_key: Mapped[str] = mapped_column(
        String(32), unique=True, default="DEFAULT", nullable=False
    )
    openai_api_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    gemini_api_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    anthropic_api_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    ocr_model: Mapped[str] = mapped_column(
        String(80), default="gemini-2.5-flash", nullable=False
    )
    embedding_model: Mapped[str] = mapped_column(
        String(80), default="text-embedding-3-small", nullable=False
    )
    primary_chat_model: Mapped[str] = mapped_column(
        String(80), default="gemini-2.5-flash", nullable=False
    )
    debate_challenger_model: Mapped[str] = mapped_column(
        String(80), default="claude-3-7-sonnet-latest", nullable=False
    )
    monthly_cost_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    monthly_budget_limit_usd: Mapped[float] = mapped_column(
        Float, default=300.0, nullable=False
    )
    warn_threshold_usd: Mapped[float] = mapped_column(
        Float, default=200.0, nullable=False
    )
    flash_only_threshold_usd: Mapped[float] = mapped_column(
        Float, default=270.0, nullable=False
    )
    current_billing_month: Mapped[str] = mapped_column(
        String(10), default="2026-10", nullable=False
    )
    updated_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class AiUsageLog(Base):
    """Nhật ký đo chi phí từng lượt gọi API AI (OCR, Embedding, Tóm tắt R&D, Hỏi đáp)."""

    __tablename__ = "ai_usage_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    billing_month: Mapped[str] = mapped_column(String(10), index=True, nullable=False)
    operation_type: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    model_name: Mapped[str] = mapped_column(String(100), nullable=False)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    cost_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    status_note: Mapped[str | None] = mapped_column(String(200), nullable=True)
    actor_email: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class PlantProfile(Base):
    """Tầng 1 — Hồ sơ Nền tảng Kỹ thuật Nhà máy VICO luôn đính kèm cố định."""

    __tablename__ = "plant_profiles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    singleton_key: Mapped[str] = mapped_column(
        String(32), unique=True, default="DEFAULT", nullable=False
    )
    plant_scale_markdown: Mapped[str] = mapped_column(Text, default="", nullable=False)
    equipment_limits_markdown: Mapped[str] = mapped_column(Text, default="", nullable=False)
    qc_instruments_markdown: Mapped[str] = mapped_column(Text, default="", nullable=False)
    qc_gates_and_weld_rules_markdown: Mapped[str] = mapped_column(
        Text, default="", nullable=False
    )
    updated_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class FoundryOntologyRule(Base):
    """Ontology nhẹ ngành đúc VICO: Từ điển từ lóng xưởng & Ma trận Khuyết tật <-> Thông số công nghệ."""

    __tablename__ = "foundry_ontology_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    concept_code: Mapped[str] = mapped_column(
        String(50), unique=True, index=True, nullable=False
    )
    canonical_name: Mapped[str] = mapped_column(String(200), nullable=False)
    metallurgical_class: Mapped[str] = mapped_column(String(150), nullable=False)
    process_scope: Mapped[str] = mapped_column(String(40), default="ALL", nullable=False)
    shop_synonyms_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    linked_process_params_json: Mapped[list[str]] = mapped_column(
        JSON, default=list, nullable=False
    )
    recommended_checks_markdown: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class KbEvalCase(Base):
    """Bộ câu hỏi kiểm chuẩn Kho Tri Thức (Golden Test Set — đo Hit@5 trước & sau nâng cấp)."""

    __tablename__ = "kb_eval_cases"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    question: Mapped[str] = mapped_column(Text, nullable=False)
    expected_source_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    expected_keywords_json: Mapped[list[str]] = mapped_column(
        JSON, default=list, nullable=False
    )
    product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="SET NULL"), nullable=True
    )
    notes: Mapped[str | None] = mapped_column(String(255), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AiChatMessage(Base):
    __tablename__ = "ai_chat_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="CASCADE"), index=True, nullable=True
    )
    ticket_id: Mapped[int | None] = mapped_column(
        ForeignKey("defect_tickets.id", ondelete="CASCADE"), index=True, nullable=True
    )
    kaizen_project_id: Mapped[int | None] = mapped_column(
        ForeignKey("kaizen_projects.id", ondelete="CASCADE"), index=True, nullable=True
    )
    sender_role: Mapped[str] = mapped_column(
        String(40), nullable=False
    )  # SYSTEM_DOSSIER | USER | AI_INTERVIEWER | DEBATE_OPENAI | DEBATE_CHALLENGER | DEBATE_JUDGE
    step_stage: Mapped[str] = mapped_column(
        String(40), nullable=False
    )  # STEP1_DOSSIER | STEP2_TIER1 | STEP3_TIER2 | STEP4_RANKING | CROSS_DEBATE | FREE_QA
    content_markdown: Mapped[str] = mapped_column(Text, nullable=False)
    structured_payload_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    model_name: Mapped[str | None] = mapped_column(String(180), nullable=True)
    cost_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    ticket: Mapped["DefectTicket | None"] = relationship(back_populates="chat_messages")


class MaterialCatalogOverride(Base):
    """Lưu trữ thay đổi / bổ sung / xóa các Mác thép & Gang nội bộ VICO trong Danh mục Chuẩn NCCN."""

    __tablename__ = "material_catalog_overrides"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    vk_key: Mapped[int] = mapped_column(Integer, unique=True, index=True, nullable=False)
    material_name: Mapped[str] = mapped_column(String(200), index=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    payload_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class PieceworkClaimSheet(Base):
    """Phiếu Tổng hợp Bổ sung Lương khoán theo kỳ (Hoàn thiện / GCCK / Nhiệt luyện) trình KSCL & GĐKT."""

    __tablename__ = "piecework_claim_sheets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(
        String(50), unique=True, index=True, nullable=False
    )
    workshop_unit_id: Mapped[int] = mapped_column(
        ForeignKey("workshop_units.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    period_start: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    period_end: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), default="DRAFT", index=True, nullable=False
    )  # DRAFT | PENDING_KSCL | PENDING_TECH_DIRECTOR | APPROVED | RETURNED

    prepared_by: Mapped[str] = mapped_column(String(150), default="", nullable=False)
    submitted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    kscl_verified_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    kscl_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    kscl_note: Mapped[str | None] = mapped_column(Text, nullable=True)

    approved_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    approval_note: Mapped[str | None] = mapped_column(Text, nullable=True)

    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    workshop_unit: Mapped["WorkshopUnit"] = relationship()
    entries: Mapped[list["PieceworkEntry"]] = relationship(
        back_populates="claim_sheet",
        order_by="PieceworkEntry.entry_date, PieceworkEntry.id",
    )


class PieceworkEntry(Base):
    """Dòng kê khai hằng ngày: SCRAP (Hàng hủy bù công đoạn — Hình 1) & REWORK (Hàng lỗi xử lý — Hình 2)."""

    __tablename__ = "piecework_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    workshop_unit_id: Mapped[int] = mapped_column(
        ForeignKey("workshop_units.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    claim_sheet_id: Mapped[int | None] = mapped_column(
        ForeignKey("piecework_claim_sheets.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    source_defect_row_id: Mapped[int | None] = mapped_column(
        ForeignKey("report_defect_rows.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )

    entry_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    item_type: Mapped[str] = mapped_column(
        String(16), index=True, nullable=False
    )  # SCRAP | REWORK

    product_id: Mapped[int] = mapped_column(
        ForeignKey("products.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    defect_type_id: Mapped[int | None] = mapped_column(
        ForeignKey("defect_types.id", ondelete="SET NULL"), nullable=True
    )
    cause_text: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    handover_destination: Mapped[str] = mapped_column(
        String(150), default="", nullable=False
    )

    # Nhánh SCRAP (Hình 1: 1 phôi đúc = 1 dòng, tính Khối lượng × % Công đoạn × Đơn giá = Thành tiền)
    piece_serial_code: Mapped[str | None] = mapped_column(
        String(100), index=True, nullable=True
    )
    weight_kg: Mapped[float | None] = mapped_column(Float, nullable=True)
    stage_completion_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit_price_vnd: Mapped[float | None] = mapped_column(Float, nullable=True)
    amount_vnd: Mapped[int | None] = mapped_column(Integer, nullable=True)

    # Nhánh REWORK (Hình 2: Số lượng & Thời gian xử lý giờ công, Kế toán tự áp giá)
    quantity: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    rework_hours: Mapped[float | None] = mapped_column(Float, nullable=True)

    # Tầng 1 — KCS xác nhận hiện trường hằng ngày
    kcs_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    kcs_verified_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    kcs_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    workshop_preparer_name: Mapped[str | None] = mapped_column(
        String(150), nullable=True
    )

    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    workshop_unit: Mapped["WorkshopUnit"] = relationship()
    claim_sheet: Mapped["PieceworkClaimSheet | None"] = relationship(
        back_populates="entries"
    )
    source_defect_row: Mapped["ReportDefectRow | None"] = relationship()
    product: Mapped["Product"] = relationship()
    defect_type: Mapped["DefectType | None"] = relationship()


class EdgeDeviceConfig(Base):
    """Cấu hình kết nối MiniPC Edge đo áp suất chân không LFC (AnalogRecoder cổng 8010)."""

    __tablename__ = "edge_device_configs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, default="MINIPC-DUC1", nullable=False
    )
    label: Mapped[str] = mapped_column(
        String(150), default="MiniPC Đo Chân Không Đúc 1", nullable=False
    )
    base_url: Mapped[str] = mapped_column(
        String(255), default="", nullable=False
    )
    api_key: Mapped[str] = mapped_column(
        String(255), default="", nullable=False
    )
    pumps_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON,
        default=lambda: [
            {"code": 1, "label": "Bơm 1 (Bơm cũ)"},
            {"code": 2, "label": "Bơm 2 (Bơm mới)"},
        ],
        nullable=False,
    )
    timeout_sec: Mapped[float] = mapped_column(Float, default=2.5, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last_health_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_health_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    tb_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    tb_base_url: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    tb_device_id: Mapped[str] = mapped_column(
        String(64), default="79c167e0-f089-11f1-932e-8de2b05d79fd", nullable=False
    )
    tb_device_name: Mapped[str] = mapped_column(
        String(120), default="DUC01_VACUUM_PUMP", nullable=False
    )
    tb_username: Mapped[str] = mapped_column(String(150), default="", nullable=False)
    tb_password: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    tb_device_access_token: Mapped[str] = mapped_column(
        String(255), default="", nullable=False
    )
    tb_pressure_unit: Mapped[str] = mapped_column(
        String(24), default="auto", nullable=False
    )
    tb_last_sync_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    tb_last_status_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    updated_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class VacuumBatch(Base):
    """Mẻ đo áp suất chân không LFC 1 Hz đồng bộ từ MiniPC Edge."""

    __tablename__ = "vacuum_batches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    batch_uid: Mapped[str] = mapped_column(
        String(128), unique=True, index=True, nullable=False
    )
    device_id: Mapped[str] = mapped_column(
        String(64), index=True, default="MINIPC-DUC1", nullable=False
    )
    edge_batch_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cluster_no: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    flask_no: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    pump_code: Mapped[int] = mapped_column(Integer, index=True, default=1, nullable=False)
    pump_label: Mapped[str | None] = mapped_column(String(150), nullable=True)
    flask_label: Mapped[str | None] = mapped_column(String(150), nullable=True)
    parallel_flasks: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    source: Mapped[str] = mapped_column(String(32), default="LIVE_PLC", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="COMPLETED", nullable=False)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    ended_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), index=True, nullable=True
    )
    duration_sec: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    unit: Mapped[str] = mapped_column(String(24), default="kg/cm²", nullable=False)
    working_threshold_kpa: Mapped[float] = mapped_column(
        Float, default=-10.0, nullable=False
    )

    p_sand_peak_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    p_sand_worst_dip_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    p_sand_avg_working_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    p_source_peak_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    delta_p_avg_working_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    summary_kpa_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    samples_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    samples: Mapped[list["VacuumSample"]] = relationship(
        back_populates="batch",
        cascade="all, delete-orphan",
        order_by="VacuumSample.seq_sec",
    )


class VacuumSample(Base):
    """Chuỗi dữ liệu 1 Hz của một mẻ chân không LFC."""

    __tablename__ = "vacuum_samples"
    __table_args__ = (
        Index("ix_vacuum_samples_batch_recorded", "vacuum_batch_id", "recorded_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    vacuum_batch_id: Mapped[int] = mapped_column(
        ForeignKey("vacuum_batches.id", ondelete="CASCADE"), index=True, nullable=False
    )
    seq_sec: Mapped[int] = mapped_column(Integer, nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    p_sand_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    p_source_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    delta_p_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    p_sand_kpa: Mapped[float | None] = mapped_column(Float, nullable=True)
    p_source_kpa: Mapped[float | None] = mapped_column(Float, nullable=True)
    delta_p_kpa: Mapped[float | None] = mapped_column(Float, nullable=True)
    status_word: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    alarm_text: Mapped[str] = mapped_column(
        String(255), default="Bình thường", nullable=False
    )

    batch: Mapped["VacuumBatch"] = relationship(back_populates="samples")


class CastingPlan(Base):
    """Kế hoạch đúc theo ngày/ca (BM.KHVT.01.11)."""

    __tablename__ = "casting_plans"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    workshop_unit_id: Mapped[int] = mapped_column(
        ForeignKey("workshop_units.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    plan_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    shift_code: Mapped[str] = mapped_column(
        String(50), default="DUC1_CA_DEM", nullable=False
    )
    source_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    sheet_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    status: Mapped[str] = mapped_column(String(24), default="ACTIVE", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    workshop_unit: Mapped["WorkshopUnit"] = relationship()
    items: Mapped[list["CastingPlanItem"]] = relationship(
        back_populates="plan",
        cascade="all, delete-orphan",
        order_by="CastingPlanItem.line_no",
    )


class CastingPlanItem(Base):
    """Từng dòng sản phẩm trong Kế hoạch đúc BM.KHVT.01.11 (phân loại LFC / ALFASET)."""

    __tablename__ = "casting_plan_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    casting_plan_id: Mapped[int] = mapped_column(
        ForeignKey("casting_plans.id", ondelete="CASCADE"), index=True, nullable=False
    )
    line_no: Mapped[int] = mapped_column(Integer, nullable=False)
    raw_product_name: Mapped[str] = mapped_column(String(300), nullable=False)
    product_name_clean: Mapped[str] = mapped_column(String(255), nullable=False)
    serial_range_text: Mapped[str | None] = mapped_column(String(255), nullable=True)
    product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="SET NULL"), index=True, nullable=True
    )
    is_test_sample: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    customer_name_raw: Mapped[str | None] = mapped_column(String(255), nullable=True)
    steel_grade_raw: Mapped[str | None] = mapped_column(Text, nullable=True)
    weight_per_piece_kg: Mapped[float | None] = mapped_column(Float, nullable=True)
    weight_per_cluster_kg: Mapped[float | None] = mapped_column(Float, nullable=True)
    required_qty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    plan_expr: Mapped[str | None] = mapped_column(String(64), nullable=True)
    process_type: Mapped[str] = mapped_column(
        String(16), index=True, default="LFC", nullable=False
    )  # LFC | ALFASET
    planned_clusters: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    pcs_per_cluster: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    planned_total_pcs: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    heat_group_weight_kg: Mapped[float | None] = mapped_column(Float, nullable=True)
    heat_batch_no: Mapped[str | None] = mapped_column(String(64), nullable=True)
    actual_qty_raw: Mapped[str | None] = mapped_column(String(64), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)

    plan: Mapped["CastingPlan"] = relationship(back_populates="items")
    product: Mapped["Product | None"] = relationship()
    flask_clusters: Mapped[list["LfcFlaskCluster"]] = relationship(
        back_populates="plan_item"
    )


class LfcFlask(Base):
    """Thùng cát LFC xếp ở khâu Rung chèn và theo dõi rót ở Bãi rót."""

    __tablename__ = "lfc_flasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    workshop_unit_id: Mapped[int] = mapped_column(
        ForeignKey("workshop_units.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    casting_plan_id: Mapped[int | None] = mapped_column(
        ForeignKey("casting_plans.id", ondelete="SET NULL"), index=True, nullable=True
    )
    report_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    shift_code: Mapped[str] = mapped_column(String(50), index=True, nullable=False)
    flask_no: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    cycle_no: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    flask_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24), index=True, default="PACKING", nullable=False
    )  # PACKING | READY_TO_POUR | POURING | POURED | SYNCED_BM0402
    pump_code: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    parallel_flasks: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    heat_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    pour_temp_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    daily_report_id: Mapped[int | None] = mapped_column(
        ForeignKey("daily_reports.id", ondelete="SET NULL"), index=True, nullable=True
    )
    pour_group_id: Mapped[int | None] = mapped_column(
        ForeignKey("pour_groups.id", ondelete="SET NULL"), index=True, nullable=True
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    packed_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    poured_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    workshop_unit: Mapped["WorkshopUnit"] = relationship()
    casting_plan: Mapped["CastingPlan | None"] = relationship()
    daily_report: Mapped["DailyReport | None"] = relationship()
    pour_group: Mapped["PourGroup | None"] = relationship()
    clusters: Mapped[list["LfcFlaskCluster"]] = relationship(
        back_populates="flask",
        cascade="all, delete-orphan",
        order_by="LfcFlaskCluster.cluster_seq",
    )


class LfcFlaskCluster(Base):
    """Từng chùm sản phẩm (1..10) bên trong một Thùng cát LFC."""

    __tablename__ = "lfc_flask_clusters"
    __table_args__ = (
        UniqueConstraint("flask_id", "cluster_seq", name="uq_lfc_flask_cluster_seq"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    flask_id: Mapped[int] = mapped_column(
        ForeignKey("lfc_flasks.id", ondelete="CASCADE"), index=True, nullable=False
    )
    cluster_seq: Mapped[int] = mapped_column(Integer, nullable=False)
    casting_plan_item_id: Mapped[int | None] = mapped_column(
        ForeignKey("casting_plan_items.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="SET NULL"), index=True, nullable=True
    )
    product_name_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    pcs_per_cluster: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    weight_per_cluster_kg: Mapped[float | None] = mapped_column(Float, nullable=True)

    status: Mapped[str] = mapped_column(
        String(24), index=True, default="WAITING", nullable=False
    )  # WAITING | POURING | POURED | SKIPPED
    pump_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    parallel_flasks: Mapped[int | None] = mapped_column(Integer, nullable=True)
    heat_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    pour_temp_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_start_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), index=True, nullable=True
    )
    pour_end_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    pour_time_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    pour_time_manual_override: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    pour_speed_kgs: Mapped[float | None] = mapped_column(Float, nullable=True)

    plc_sync_status: Mapped[str] = mapped_column(
        String(24), default="PENDING", nullable=False
    )
    plc_sync_error: Mapped[str | None] = mapped_column(String(255), nullable=True)
    plc_d200_cluster_no: Mapped[int | None] = mapped_column(Integer, nullable=True)

    vacuum_batch_id: Mapped[int | None] = mapped_column(
        ForeignKey("vacuum_batches.id", ondelete="SET NULL"), index=True, nullable=True
    )
    vacuum_actual_min_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_actual_max_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_source: Mapped[str | None] = mapped_column(String(16), nullable=True)
    vacuum_avg_kgcm2: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacuum_matched_samples: Mapped[int | None] = mapped_column(Integer, nullable=True)
    vacuum_match_note: Mapped[str | None] = mapped_column(String(255), nullable=True)

    report_line_id: Mapped[int | None] = mapped_column(
        ForeignKey("report_lines.id", ondelete="SET NULL"), index=True, nullable=True
    )
    anomaly_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    client_event_id: Mapped[str | None] = mapped_column(
        String(64), unique=True, nullable=True
    )

    flask: Mapped["LfcFlask"] = relationship(back_populates="clusters")
    plan_item: Mapped["CastingPlanItem | None"] = relationship(
        back_populates="flask_clusters"
    )
    product: Mapped["Product | None"] = relationship()
    vacuum_batch: Mapped["VacuumBatch | None"] = relationship()
    report_line: Mapped["ReportLine | None"] = relationship(
        back_populates="lfc_clusters"
    )


class AgentLesson(Base):
    """Bài học kỹ thuật/vận hành tự động thu thập từ 4 AI Agent (tách khỏi RAG sản xuất)."""

    __tablename__ = "agent_lessons"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    agent_name: Mapped[str] = mapped_column(
        String(64), index=True, nullable=False
    )  # vico-casting-professor | cad-expert | cam-expert | foundry-engineer
    lesson_key: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    category: Mapped[str] = mapped_column(
        String(64), default="general", index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    symptom: Mapped[str | None] = mapped_column(Text, nullable=True)
    root_cause: Mapped[str | None] = mapped_column(Text, nullable=True)
    rule_fix: Mapped[str | None] = mapped_column(Text, nullable=True)
    raw_markdown: Mapped[str] = mapped_column(Text, nullable=False)
    source_file: Mapped[str | None] = mapped_column(String(300), nullable=True)
    product_code: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    content_hash: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(32), default="PENDING_REVIEW", index=True, nullable=False
    )  # PENDING_REVIEW | APPROVED | MERGED | REJECTED
    review_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    promoted_kb_entry_id: Mapped[int | None] = mapped_column(
        ForeignKey("knowledge_entries.id", ondelete="SET NULL"), nullable=True
    )
    submitted_by: Mapped[str] = mapped_column(String(150), nullable=False)
    submitted_host: Mapped[str | None] = mapped_column(String(120), nullable=True)
    reviewed_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    promoted_kb_entry: Mapped["KnowledgeEntry | None"] = relationship()


class AgentImprovementProposal(Base):
    """Đề xuất cải tiến Agent (tinh gọn sổ tay, sửa prompt/skill, vá script) chờ duyệt thủ công."""

    __tablename__ = "agent_improvement_proposals"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    reviewer_source: Mapped[str] = mapped_column(
        String(32), default="ANTIGRAVITY_AGENT", nullable=False
    )  # ANTIGRAVITY_AGENT | QMS_AI_QUICK
    agent_name: Mapped[str] = mapped_column(
        String(64), index=True, nullable=False
    )  # vico-casting-professor | cad-expert | cam-expert | foundry-engineer | ALL
    proposal_type: Mapped[str] = mapped_column(
        String(32), index=True, nullable=False
    )  # LESSON_DEDUP | PROMPT_UPDATE | RULE_UPDATE | SCRIPT_FIX | PROMOTE_TO_KB
    priority: Mapped[str] = mapped_column(
        String(16), default="MEDIUM", nullable=False
    )  # HIGH | MEDIUM | LOW
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    target_file: Mapped[str | None] = mapped_column(String(300), nullable=True)
    proposed_diff: Mapped[str | None] = mapped_column(Text, nullable=True)
    rationale: Mapped[str | None] = mapped_column(Text, nullable=True)
    related_lesson_ids: Mapped[list[int] | None] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(
        String(32), default="PENDING", index=True, nullable=False
    )  # PENDING | APPROVED | REJECTED | APPLIED
    decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    decided_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    applied_by: Mapped[str | None] = mapped_column(String(150), nullable=True)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    applied_commit: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_by: Mapped[str] = mapped_column(String(150), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class AgentTaskEvaluation(Base):
    """Đánh giá mức độ hoàn thành / % hài lòng & tín hiệu kỹ thuật cho từng ca làm việc của Agent."""

    __tablename__ = "agent_task_evaluations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    agent_name: Mapped[str] = mapped_column(
        String(64), index=True, nullable=False
    )  # vico-casting-professor | cad-expert | cam-expert | foundry-engineer
    task_ref: Mapped[str | None] = mapped_column(String(120), index=True, nullable=True)
    task_summary: Mapped[str] = mapped_column(String(255), nullable=False)
    outcome_level: Mapped[str] = mapped_column(
        String(24), index=True, nullable=False
    )  # PASS_FIRST_TRY | MINOR_FIX | MAJOR_REWORK | FAILED
    satisfaction_pct: Mapped[int] = mapped_column(Integer, nullable=False)
    first_pass_ok: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    iterations: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    auto_gate_status: Mapped[str | None] = mapped_column(
        String(32), nullable=True
    )  # PASS | PASS_WITH_WARNINGS | FAIL | NA
    failure_tags: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    user_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    verified_outcome: Mapped[str | None] = mapped_column(
        String(24), nullable=True
    )  # VERIFIED_OK | VERIFIED_PARTIAL | VERIFIED_WRONG
    verified_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    evaluated_by: Mapped[str] = mapped_column(String(150), nullable=False)
    evaluated_host: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
