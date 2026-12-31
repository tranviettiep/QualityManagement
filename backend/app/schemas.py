from datetime import date, datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.errors import VACUUM_PRESSURE_RANGE, guided_validation_error


# ==============================================================================
# Auth & RBAC Schemas
# ==============================================================================
class DevLoginRequest(BaseModel):
    email: str


class PasswordLoginRequest(BaseModel):
    email: str
    password: str


class GoogleLoginRequest(BaseModel):
    id_token: str


class AuthConfigOut(BaseModel):
    dev_auth_enabled: bool
    password_auth_enabled: bool = True
    google_sso_enabled: bool
    google_client_id: str | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str | None = None
    new_password: str


class ForgotPasswordRequestIn(BaseModel):
    email: str


class ForgotPasswordRequestOut(BaseModel):
    message: str
    cooldown_seconds: int
    expires_in_minutes: int
    delivery_mode: Literal["smtp", "console"]


class ForgotPasswordConfirmIn(BaseModel):
    email: str
    otp_code: str
    new_password: str


class ForgotPasswordConfirmOut(BaseModel):
    message: str


class AdminResetPasswordRequest(BaseModel):
    new_password: str
    must_change_password: bool = True


class UserStatusUpdate(BaseModel):
    is_active: bool


class WorkshopBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    factory_id: int
    has_daily_report: bool
    default_form_code: str | None


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    full_name: str
    role_code: str
    workshop_unit_id: int | None
    workshop_unit: WorkshopBrief | None = None
    is_active: bool
    has_password: bool = False
    must_change_password: bool = False
    password_updated_at: datetime | None = None


class ChangePasswordOut(UserOut):
    access_token: str


class AuthSessionOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut
    permissions: dict[str, bool]
    dev_auth_enabled: bool


class UserCreateUpdate(BaseModel):
    email: str
    full_name: str
    role_code: str
    workshop_unit_id: int | None = None
    is_active: bool = True
    password: str | None = None
    must_change_password: bool = False


class PermissionCellUpdate(BaseModel):
    role_code: str
    permission_key: str
    is_allowed: bool


class BulkPermissionUpdateRequest(BaseModel):
    updates: list[PermissionCellUpdate]


# ==============================================================================
# Master Catalog Schemas
# ==============================================================================
class FactoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    description: str | None
    is_active: bool


class FactoryCreate(BaseModel):
    code: str
    name: str
    description: str | None = None


class FactoryUpdate(BaseModel):
    code: str | None = None
    name: str | None = None
    description: str | None = None


class WorkshopUnitOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    factory_id: int
    code: str
    name: str
    sequence_order: int
    has_daily_report: bool
    default_form_code: str | None
    description: str | None
    is_active: bool


class WorkshopUnitCreate(BaseModel):
    factory_id: int
    code: str
    name: str
    sequence_order: int = 1
    has_daily_report: bool = False
    default_form_code: str | None = None
    description: str | None = None


class WorkshopFlagUpdate(BaseModel):
    factory_id: int | None = None
    code: str | None = None
    name: str | None = None
    sequence_order: int | None = None
    has_daily_report: bool | None = None
    default_form_code: str | None = None
    description: str | None = None


class ShiftOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    workshop_unit_id: int | None
    start_time: str
    end_time: str
    crosses_midnight: bool
    is_active: bool


class ShiftCreate(BaseModel):
    code: str
    name: str
    workshop_unit_id: int | None = None
    start_time: str
    end_time: str
    crosses_midnight: bool = False


class ShiftUpdate(BaseModel):
    code: str | None = None
    name: str | None = None
    workshop_unit_id: int | None = None
    start_time: str | None = None
    end_time: str | None = None
    crosses_midnight: bool | None = None


class ResolvedShiftOut(BaseModel):
    workshop_code: str
    workshop_name: str
    factory_name: str
    report_date: date
    shift_code: str
    shift_name: str
    start_time: str
    end_time: str
    crosses_midnight: bool
    display_label: str
    form_code: str | None


class CustomerCreate(BaseModel):
    code: str | None = None  # Nếu khách lẻ và để trống code -> tự sinh 0NVA / 01NVA
    name: str
    customer_type: str = "ENTERPRISE"  # ENTERPRISE | INDIVIDUAL
    legacy_aliases: list[str] = Field(default_factory=list)
    drive_folder_name: str | None = None
    notes: str | None = None


class CustomerUpdate(BaseModel):
    code: str | None = None
    name: str | None = None
    customer_type: str | None = None
    legacy_aliases: list[str] | None = None
    notes: str | None = None


class CustomerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    customer_type: str
    legacy_aliases: list[str]
    drive_folder_name: str | None
    drive_folder_ref: str | None
    notes: str | None
    is_active: bool


class ProductFamilyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    sequence_order: int
    description: str | None
    is_active: bool


class ProductFamilyCreate(BaseModel):
    code: str
    name: str
    sequence_order: int = 1
    description: str | None = None


class ProductFamilyUpdate(BaseModel):
    code: str | None = None
    name: str | None = None
    sequence_order: int | None = None
    description: str | None = None
    is_active: bool | None = None


class ProductGroupOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    product_family_id: int | None = None
    product_family: ProductFamilyOut | None = None
    description: str | None
    is_active: bool


class ProductGroupCreate(BaseModel):
    code: str
    name: str
    product_family_id: int | None = None
    description: str | None = None


class ProductGroupUpdate(BaseModel):
    code: str | None = None
    name: str | None = None
    product_family_id: int | None = None
    description: str | None = None


class DefectTypeCreate(BaseModel):
    code: str
    name: str
    category: str | None = None
    is_compound: bool = False
    legacy_names: list[str] = Field(default_factory=list)
    description: str | None = None


class DefectTypeUpdate(BaseModel):
    code: str | None = None
    name: str | None = None
    category: str | None = None
    is_compound: bool | None = None
    legacy_names: list[str] | None = None
    description: str | None = None


class DefectTypeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    category: str | None
    is_compound: bool
    legacy_names: list[str]
    description: str | None
    is_active: bool


class DefectLocationCreate(BaseModel):
    code: str
    name: str
    description: str | None = None


class DefectLocationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    description: str | None
    is_active: bool


# ==============================================================================
# Product, Code Generator & Tech Version Schemas
# ==============================================================================
class ProductCodePreviewRequest(BaseModel):
    product_group_id: int
    customer_id: int
    drawing_seq: int | None = None
    is_multi_part_drawing: bool = False
    is_multi_group_drawing: bool = False
    part_seq: int | None = None
    doc_version: int = 1


class ProductCodePreviewOut(BaseModel):
    effective_group_code: str
    customer_code: str
    drawing_seq: int
    part_seq: int | None
    product_code: str
    suggested_doc_codes: dict[str, str]


class ProductCreate(BaseModel):
    name: str
    customer_id: int
    product_group_id: int
    product_family_id: int | None = None
    drawing_seq: int | None = None
    part_seq: int | None = None
    is_multi_part_drawing: bool = False
    is_multi_group_drawing: bool = False
    steel_grade: str
    casting_process: str = "LFC"
    vacuum_min_kgcm2: float | None = None
    vacuum_max_kgcm2: float | None = None
    pour_temp_min_c: float | None = None
    pour_temp_max_c: float | None = None
    pour_speed_min_kgs: float | None = None
    pour_speed_max_kgs: float | None = None
    weight_per_piece_kg: float | None = None
    wall_thickness_min_mm: float | None = None
    wall_thickness_max_mm: float | None = None
    has_sand_core: bool = False
    bounding_box_mm: str | None = None
    thermal_hotspot_count: int | None = None
    is_active_production: bool = True
    aliases: list[str] = Field(default_factory=list)
    legacy_doc_codes_json: dict[str, str] | None = None
    manual_drive_folder_url: str | None = None
    existing_drive_folder_ref: str | None = None
    create_drive_folders: bool = True
    notes: str | None = None


class ProductUpdate(BaseModel):
    name: str | None = None
    steel_grade: str | None = None
    product_family_id: int | None = None
    aliases: list[str] | None = None
    manual_drive_folder_url: str | None = None
    is_active_production: bool | None = None
    notes: str | None = None
    legacy_doc_codes_json: dict[str, str] | None = None
    weight_per_piece_kg: float | None = None
    wall_thickness_min_mm: float | None = None
    wall_thickness_max_mm: float | None = None
    has_sand_core: bool | None = None
    bounding_box_mm: str | None = None
    thermal_hotspot_count: int | None = None


class ProductTechVersionCreate(BaseModel):
    steel_grade: str
    casting_process: str
    vacuum_min_kgcm2: float | None = None
    vacuum_max_kgcm2: float | None = None
    pour_temp_min_c: float | None = None
    pour_temp_max_c: float | None = None
    pour_speed_min_kgs: float | None = None
    pour_speed_max_kgs: float | None = None
    change_summary: str
    effective_from: date | None = None


class ProductTechVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    version_no: int
    steel_grade: str
    casting_process: str
    vacuum_min_kgcm2: float | None
    vacuum_max_kgcm2: float | None
    pour_temp_min_c: float | None
    pour_temp_max_c: float | None
    pour_speed_min_kgs: float | None
    pour_speed_max_kgs: float | None
    change_summary: str | None
    effective_from: date
    created_by: str | None
    created_at: datetime


class ProductAliasOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    alias_name: str
    source_hint: str | None


class ProductAliasCreate(BaseModel):
    alias_name: str
    source_hint: str | None = "NCCN nhập"


class ProductProposeRequest(BaseModel):
    name: str
    steel_grade: str = ""
    notes: str | None = None


class ProductApproveProposalRequest(BaseModel):
    name: str | None = None
    customer_id: int
    product_group_id: int
    product_family_id: int | None = None
    drawing_seq: int | None = None
    part_seq: int | None = None
    is_multi_part_drawing: bool = False
    is_multi_group_drawing: bool = False
    steel_grade: str
    casting_process: str = "LFC"
    vacuum_min_kgcm2: float | None = None
    vacuum_max_kgcm2: float | None = None
    pour_temp_min_c: float | None = None
    pour_temp_max_c: float | None = None
    is_active_production: bool = True
    create_drive_folders: bool = True


class ProductOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    customer_id: int | None
    customer: CustomerOut | None = None
    product_group_id: int | None
    product_group: ProductGroupOut | None = None
    product_family_id: int | None = None
    product_family: ProductFamilyOut | None = None
    drawing_seq: int | None
    part_seq: int | None
    is_multi_part_drawing: bool
    is_multi_group_drawing: bool
    steel_grade: str
    casting_process: str
    vacuum_min_kgcm2: float | None
    vacuum_max_kgcm2: float | None
    pour_temp_min_c: float | None
    pour_temp_max_c: float | None
    pour_speed_min_kgs: float | None
    pour_speed_max_kgs: float | None
    weight_per_piece_kg: float | None
    wall_thickness_min_mm: float | None = None
    wall_thickness_max_mm: float | None = None
    has_sand_core: bool = False
    bounding_box_mm: str | None = None
    thermal_hotspot_count: int | None = None
    is_active_production: bool
    approval_status: str
    proposed_by_workshop_id: int | None
    current_tech_version_no: int
    drive_folder_ref: str | None
    drive_subfolders_json: dict[str, str] | None
    suggested_doc_codes_json: dict[str, str] | None
    legacy_doc_codes_json: dict[str, str] | None
    notes: str | None
    tech_versions: list[ProductTechVersionOut] = Field(default_factory=list)
    aliases: list[ProductAliasOut] = Field(default_factory=list)
    created_at: datetime


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    entity_type: str
    entity_id: str
    action: str
    actor_email: str | None
    before_json: dict[str, Any] | None
    after_json: dict[str, Any] | None
    created_at: datetime


# ==============================================================================
# Slice 2 — BM.KTCN.04.03 Daily Reports, Defect Sub-Rows & Photo Attachments
# ==============================================================================
class AttachmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    report_defect_row_id: int | None = None
    report_line_id: int | None = None
    product_id: int
    original_filename: str
    stored_filename: str
    mime_type: str
    size_bytes: int
    drive_backend: str
    drive_file_ref: str
    drive_web_link: str | None
    created_at: datetime


class ReportDefectRowIn(BaseModel):
    id: int | None = None
    rework_defect_type_id: int | None = None
    scrap_defect_type_id: int | None = None
    rework_qty: int = 0
    scrap_qty: int = 0
    pass_qty: int | None = None
    is_pass_manual_override: bool = False
    handling_mode: str | None = "SELF"
    defect_location_id: int | None = None
    defect_location_note: str | None = None
    trend_vs_previous: str | None = None
    note: str | None = None


class ReportLineIn(BaseModel):
    product_id: int
    heat_code: str | None = None
    evaluated_qty: int
    is_100_pass: bool = False
    note: str | None = None
    defect_rows: list[ReportDefectRowIn] = Field(default_factory=list)


class PreviousTemplateDefectOut(BaseModel):
    defect_type_id: int
    name: str
    disposition: str  # REWORK (Xử lý) | SCRAP (Hủy)


class PreviousTemplateProductOut(BaseModel):
    product_id: int
    code: str
    name: str
    evaluated_qty: int
    defects: list[PreviousTemplateDefectOut] = Field(default_factory=list)


class BM0403PreviousTemplateOut(BaseModel):
    """Danh sách SP của phiếu trước để lập nhanh phiếu mới (số liệu chỉ để tham khảo)."""

    source_report_date: date
    source_shift_code: str
    source_shift_label: str
    is_same_shift: bool
    products: list[PreviousTemplateProductOut]


class BM0403ReportCreate(BaseModel):
    workshop_unit_id: int
    report_date: date
    shift_code: str
    shift_label: str
    reporter_name: str
    notes: str | None = None
    lines: list[ReportLineIn]


class BM0403ReportUpdate(BaseModel):
    reporter_name: str
    notes: str | None = None
    lines: list[ReportLineIn]


class AlbumLinkOut(BaseModel):
    album_share_token: str
    album_expires_at: datetime
    album_photo_key: str


class UnlockReportRequest(BaseModel):
    hours: int = 24
    reason: str | None = None


class ReportShiftChange(BaseModel):
    """Sửa Ngày + Ca của một phiếu báo cáo đã lưu (dùng chung BM.04.02 / BM.04.03)."""

    report_date: date
    shift_code: str


class ReportShiftOut(BaseModel):
    id: int
    form_code: str
    report_date: date
    shift_code: str
    shift_label: str


class ReportDefectRowOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    row_order: int
    rework_defect_type_id: int | None
    rework_defect_type: DefectTypeOut | None = None
    scrap_defect_type_id: int | None
    scrap_defect_type: DefectTypeOut | None = None
    pass_qty: int
    rework_qty: int
    scrap_qty: int
    is_pass_manual_override: bool
    handling_mode: str | None
    defect_location_id: int | None
    defect_location: DefectLocationOut | None = None
    defect_location_note: str | None = None
    previous_rate_pct: float | None
    trend_vs_previous: str | None
    note: str | None
    attachments: list[AttachmentOut] = Field(default_factory=list)


class ReportLineOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    line_no: int
    product_id: int
    product: ProductOut
    heat_code: str | None
    evaluated_qty: int
    is_100_pass: bool
    note: str | None
    defect_rows: list[ReportDefectRowOut] = Field(default_factory=list)


class BM0403SummaryStats(BaseModel):
    total_evaluated_qty: int = 0
    total_scrap_qty: int = 0
    total_rework_qty: int = 0
    scrap_rate_pct: float = 0.0
    rework_rate_pct: float = 0.0
    total_photos: int = 0


class BM0403ReportOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    workshop_unit_id: int
    workshop_unit: WorkshopUnitOut
    form_code: str
    report_date: date
    shift_code: str
    shift_label: str
    reporter_name: str
    status: str
    submitted_at: datetime
    unlocked_until: datetime | None
    album_share_token: str
    album_expires_at: datetime
    album_photo_key: str = ""
    notes: str | None
    created_by: str | None
    created_at: datetime
    updated_at: datetime
    is_editable_now: bool = True
    summary_stats: BM0403SummaryStats = Field(default_factory=BM0403SummaryStats)
    lines: list[ReportLineOut] = Field(default_factory=list)


# ==============================================================================
# Slice 3 — BM.KTCN.04.02 Casting Reports (Đúc 1) & Excel Historical Importer
# ==============================================================================
class PourGroupIn(BaseModel):
    group_code: str
    vacuum_actual_min_kgcm2: float | None = None
    vacuum_actual_max_kgcm2: float | None = None
    vacuum_source: str | None = None
    pour_temp_c: float | None = None
    pour_weight_kg: float | None = None
    pour_time_s: float | None = None
    pour_start_at: str | None = None

    @field_validator("vacuum_actual_min_kgcm2", "vacuum_actual_max_kgcm2")
    @classmethod
    def _validate_vacuum_bounds(cls, v: float | None) -> float | None:
        if v is not None and abs(v) > 1.033:
            raise guided_validation_error(
                VACUUM_PRESSURE_RANGE,
                "Áp suất chân không không thể vượt quá giới hạn vật lý 1,033 kg/cm².",
            )
        return v

    @field_validator("pour_time_s")
    @classmethod
    def _validate_pour_time_positive(cls, v: float | None) -> float | None:
        if v is not None and v <= 0:
            raise ValueError("Thời gian rót (pour_time_s) phải lớn hơn 0 giây.")
        return v


class PourGroupOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    group_code: str
    vacuum_actual_min_kgcm2: float | None
    vacuum_actual_max_kgcm2: float | None
    vacuum_source: str | None = None
    pour_temp_c: float | None
    pour_weight_kg: float | None
    pour_time_s: float | None
    pour_speed_kgs: float | None
    pour_start_at: str | None


class LfcClusterBriefOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    flask_id: int
    cluster_seq: int
    product_id: int | None = None
    product_name_snapshot: str
    pcs_per_cluster: int
    weight_per_cluster_kg: float | None = None
    status: str
    pump_code: int | None = None
    parallel_flasks: int | None = None
    heat_code: str | None = None
    pour_temp_c: float | None = None
    pour_start_at: datetime | None = None
    pour_end_at: datetime | None = None
    pour_time_s: float | None = None
    pour_speed_kgs: float | None = None
    vacuum_batch_id: int | None = None
    vacuum_actual_min_kgcm2: float | None = None
    vacuum_actual_max_kgcm2: float | None = None
    vacuum_source: str | None = None
    vacuum_avg_kgcm2: float | None = None
    vacuum_match_note: str | None = None
    anomaly_note: str | None = None


class BM0402LineIn(BaseModel):
    id: int | None = None
    product_id: int
    pour_group_code: str | None = None
    heat_code: str | None = None
    cast_qty_text: str
    vacuum_actual_min_kgcm2: float | None = None
    vacuum_actual_max_kgcm2: float | None = None
    vacuum_source: str | None = None
    pour_temp_actual_c: float | None = None
    pour_weight_kg: float | None = None
    pour_time_s: float | None = None
    pour_start_at: str | None = None
    anomaly_note: str | None = None
    # Yêu cầu riêng của dòng (trống = theo Danh mục SP). VD: ">0,55", "0,4", "0,4 - 0,6", "Max"
    req_vacuum_text: str | None = None
    req_temp_text: str | None = None
    req_speed_text: str | None = None
    vacuum_batch_id: int | None = None
    vacuum_window_start_at: datetime | None = None
    vacuum_window_end_at: datetime | None = None
    flask_no: int | None = None
    pump_code: int | None = None
    lfc_flask_id: int | None = None
    lfc_line_key: str | None = None

    @field_validator("vacuum_actual_min_kgcm2", "vacuum_actual_max_kgcm2")
    @classmethod
    def _validate_line_vacuum_bounds(cls, v: float | None) -> float | None:
        if v is not None and abs(v) > 1.033:
            raise guided_validation_error(
                VACUUM_PRESSURE_RANGE,
                "Áp suất chân không không thể vượt quá giới hạn vật lý 1,033 kg/cm².",
            )
        return v

    @field_validator("pour_time_s")
    @classmethod
    def _validate_line_pour_time_positive(cls, v: float | None) -> float | None:
        if v is not None and v <= 0:
            raise ValueError("Thời gian rót (pour_time_s) phải lớn hơn 0 giây.")
        return v


class BM0402ReportCreate(BaseModel):
    workshop_unit_id: int
    report_date: date
    shift_code: str
    shift_label: str
    reporter_name: str
    notes: str | None = None
    pour_groups: list[PourGroupIn] = Field(default_factory=list)
    lines: list[BM0402LineIn]


class BM0402ReportUpdate(BaseModel):
    reporter_name: str
    notes: str | None = None
    pour_groups: list[PourGroupIn] = Field(default_factory=list)
    lines: list[BM0402LineIn]


class BM0402LineOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    line_no: int
    product_id: int
    product: ProductOut
    pour_group_id: int | None
    pour_group: PourGroupOut | None = None
    heat_code: str | None
    cast_qty_text: str | None
    cast_total_pcs: int | None
    vacuum_actual_min_kgcm2: float | None
    vacuum_actual_max_kgcm2: float | None
    vacuum_source: str | None = None
    pour_temp_actual_c: float | None
    pour_weight_kg: float | None
    pour_time_s: float | None
    pour_speed_actual_kgs: float | None
    pour_start_at: str | None
    anomaly_note: str | None
    req_vacuum_text: str | None = None
    req_temp_text: str | None = None
    req_speed_text: str | None = None
    has_spec_violation: bool = False
    violation_flags_json: dict[str, bool] | None = None
    vacuum_batch_id: int | None = None
    vacuum_window_start_at: datetime | None = None
    vacuum_window_end_at: datetime | None = None
    flask_no: int | None = None
    pump_code: int | None = None
    lfc_flask_id: int | None = None
    lfc_line_key: str | None = None
    lfc_clusters: list[LfcClusterBriefOut] = Field(default_factory=list)
    line_attachments: list[AttachmentOut] = Field(default_factory=list)


class BM0402SummaryStats(BaseModel):
    total_lines: int = 0
    total_cast_pcs: int = 0
    violation_count: int = 0
    total_photos: int = 0


class BM0402ReportOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    workshop_unit_id: int
    workshop_unit: WorkshopUnitOut
    form_code: str
    report_date: date
    shift_code: str
    shift_label: str
    reporter_name: str
    status: str
    submitted_at: datetime
    unlocked_until: datetime | None
    album_share_token: str
    album_expires_at: datetime
    album_photo_key: str = ""
    notes: str | None
    created_by: str | None
    created_at: datetime
    updated_at: datetime
    is_editable_now: bool = True
    summary_stats: BM0402SummaryStats = Field(default_factory=BM0402SummaryStats)
    pour_groups: list[PourGroupOut] = Field(default_factory=list)
    lines: list[BM0402LineOut] = Field(default_factory=list)


class ExcelAliasBindItem(BaseModel):
    legacy_product_name: str
    product_id: int


class ExcelDefectAliasBindItem(BaseModel):
    legacy_defect_name: str
    defect_type_id: int


class ExcelImportCommitRequest(BaseModel):
    workshop_unit_id: int
    preview_rows: list[dict[str, Any]]
    alias_bindings: list[ExcelAliasBindItem] = Field(default_factory=list)
    defect_bindings: list[ExcelDefectAliasBindItem] = Field(default_factory=list)


# ==============================================================================
# Slice 4 — Tech Meeting, 4-Step KPH Workflow (Draft -> Meeting -> v1,v2 -> Lesson Approval) & Dashboard
# ==============================================================================
class DefectTicketCreate(BaseModel):
    product_id: int
    symptom_defect_type_id: int
    source_type: str = "INTERNAL"  # INTERNAL | CUSTOMER_COMPLAINT | AUDIT
    workshop_unit_id: int | None = None
    batch_or_po_ref: str | None = None
    affected_qty: int | None = None
    source_note: str | None = None
    complaint_id: int | None = None
    force_new: bool = False


class CustomerComplaintCreate(BaseModel):
    received_date: date
    product_id: int
    defect_type_id: int
    complaint_qty: int | None = None
    feedback_content: str


class CustomerComplaintUpdate(BaseModel):
    received_date: date | None = None
    product_id: int | None = None
    defect_type_id: int | None = None
    complaint_qty: int | None = None
    feedback_content: str | None = None


class CustomerComplaintOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    received_date: date
    product_id: int
    product: ProductOut
    defect_type_id: int
    defect_type: DefectTypeOut
    complaint_qty: int | None = None
    feedback_content: str
    ticket_id: int | None = None
    ticket_code: str | None = None
    ticket_status: str | None = None
    created_by: str | None = None
    created_at: datetime
    updated_at: datetime


class DefectTicketUpdate(BaseModel):
    source_type: str | None = None
    workshop_unit_id: int | None = None
    batch_or_po_ref: str | None = None
    affected_qty: int | None = None
    source_note: str | None = None
    metallurgical_defect_class: str | None = None
    interview_facts_json: dict[str, Any] | None = None
    verified_root_cause: str | None = None
    horizontal_check_note: str | None = None
    status: str | None = None


class DefectTicketDraftUpdate(BaseModel):
    draft_defect_class: str | None = None
    draft_root_cause: str | None = None
    draft_ai_consult_note: str | None = None
    draft_goods_action: str | None = None
    draft_process_change: str | None = None


class RecommendationVersionCreate(BaseModel):
    meeting_date: date
    approved_by: str
    action_owner: str | None = None
    due_date: date | None = None
    metallurgical_defect_class: str | None = None
    verified_root_cause: str | None = None
    current_goods_action: str
    process_change_summary: str | None = None
    process_change_json: dict[str, Any] | None = None
    needs_hdcn_reissue: bool = False
    notes: str | None = None


class RecommendationResultUpdate(BaseModel):
    effectiveness_status: str  # PENDING | EFFECTIVE | NOT_EFFECTIVE
    mark_hdcn_reissued: bool = False
    notes: str | None = None


class RecommendationVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    ticket_id: int
    version_no: int
    meeting_date: date
    approved_by: str
    action_owner: str | None = None
    due_date: date | None = None
    current_goods_action: str
    process_change_summary: str | None
    process_change_json: dict[str, Any] | None
    needs_hdcn_reissue: bool
    hdcn_reissued_at: datetime | None
    effectiveness_status: str
    notes: str | None
    created_by: str | None
    created_at: datetime


class TicketLessonBriefOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    raw_text: str
    sync_status: str
    structured_json: dict[str, Any] | None = None


class DefectTicketOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    product_id: int
    product: ProductOut
    symptom_defect_type_id: int
    symptom_defect_type: DefectTypeOut
    source_type: str = "INTERNAL"
    workshop_unit_id: int | None = None
    workshop_unit: WorkshopBrief | None = None
    batch_or_po_ref: str | None = None
    affected_qty: int | None = None
    source_note: str | None = None
    draft_defect_class: str | None = None
    draft_root_cause: str | None = None
    draft_ai_consult_note: str | None = None
    draft_goods_action: str | None = None
    draft_process_change: str | None = None
    draft_updated_by: str | None = None
    draft_updated_at: datetime | None = None
    metallurgical_defect_class: str | None
    interview_facts_json: dict[str, Any] | None
    verified_root_cause: str | None
    horizontal_check_note: str | None = None
    successful_fix_summary: str | None = None
    failed_fixes_summary: str | None = None
    effectiveness_evidence: str | None = None
    rate_before_pct: float | None = None
    rate_after_pct: float | None = None
    closed_by: str | None = None
    lesson_kb_entry_id: int | None = None
    lesson_kb_entry: TicketLessonBriefOut | None = None
    lesson_approved_by: str | None = None
    lesson_approved_at: datetime | None = None
    status: str
    priority_flags_json: dict[str, Any] | None
    closed_report_drive_ref: str | None
    closed_at: datetime | None
    created_by: str | None
    created_at: datetime
    updated_at: datetime
    recommendations: list[RecommendationVersionOut] = Field(default_factory=list)


class CloseTicketRequest(BaseModel):
    verified_root_cause: str
    successful_fix_summary: str
    failed_fixes_summary: str | None = None
    effectiveness_evidence: str | None = None
    horizontal_check_note: str | None = None
    rate_before_pct: float | None = None
    rate_after_pct: float | None = None
    closed_by: str | None = None


class ApproveTicketLessonRequest(BaseModel):
    title: str | None = None
    verified_root_cause: str | None = None
    successful_fix_summary: str | None = None
    failed_fixes_summary: str | None = None


# ==============================================================================
# Slice 5 — Knowledge Base (pgvector) & Kaizen Projects (Ishizue 0s-90s Curves)
# ==============================================================================
class KnowledgeEntryCreate(BaseModel):
    source_type: str = "LESSON_CARD"
    product_id: int | None = None
    product_group_code: str | None = None
    process_scope: str = "ALL"
    is_restricted: bool = False
    title: str
    doc_code: str | None = None
    raw_text: str
    structured_json: dict[str, Any] | None = None


class KnowledgeEntryUpdate(BaseModel):
    title: str | None = None
    raw_text: str | None = None
    process_scope: str | None = None
    is_restricted: bool | None = None
    structured_json: dict[str, Any] | None = None
    sync_status: str | None = None  # READY | NEEDS_REVIEW | OBSOLETE
    verified_failed_trials: bool | None = None
    verified_solution_confirm: bool | None = None


class KnowledgeEntryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    source_type: str
    product_id: int | None
    product_group_code: str | None
    process_scope: str = "ALL"
    is_restricted: bool = False
    parent_entry_id: int | None = None
    chunk_index: int | None = None
    page_label: str | None = None
    title: str
    doc_code: str | None
    drive_file_ref: str | None
    raw_text: str
    structured_json: dict[str, Any] | None
    sync_status: str
    embedding_model: str = "local-ngram-v1"
    created_by: str | None
    created_at: datetime
    updated_at: datetime


class PressurePointIn(BaseModel):
    second_mark: int = Field(ge=0, le=90)
    vacuum_load_kgcm2: float
    event_label: str | None = None

    @field_validator("vacuum_load_kgcm2")
    @classmethod
    def _validate_point_vacuum(cls, v: float) -> float:
        if abs(v) > 1.033:
            raise guided_validation_error(
                VACUUM_PRESSURE_RANGE, "Áp suất điểm đo không thể vượt quá 1,033 kg/cm²."
            )
        return v


class PressurePointOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    second_mark: int
    vacuum_load_kgcm2: float
    event_label: str | None


class TrialSampleIn(BaseModel):
    sample_order: int = 1
    sample_code: str
    trial_date: date | None = None
    change_summary: str | None = None
    outcome_status: str | None = None  # FAILED | PROMISING | ADOPTED
    custom_params_json: dict[str, Any] | None = None
    pour_temp_c: float | None = None
    vacuum_summary_text: str | None = None
    pour_speed_kgs: float | None = None
    is_collapsed: bool = False
    collapse_second: int | None = None
    is_best_sample: bool = False
    result_summary: str | None = None
    pressure_points: list[PressurePointIn] = Field(default_factory=list)


class TrialSampleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sample_order: int
    sample_code: str
    trial_date: date | None
    change_summary: str | None = None
    outcome_status: str = "PROMISING"
    custom_params_json: dict[str, Any] | None = None
    pour_temp_c: float | None
    vacuum_summary_text: str | None
    pour_speed_kgs: float | None
    is_collapsed: bool
    collapse_second: int | None
    is_best_sample: bool
    result_summary: str | None
    pressure_points: list[PressurePointOut] = Field(default_factory=list)


class KaizenTaskIn(BaseModel):
    title: str
    assignee_name: str | None = None
    due_date: date | None = None
    status: str = "IN_PROGRESS"
    note: str | None = None
    task_order: int | None = None


class KaizenTaskUpdate(BaseModel):
    title: str | None = None
    assignee_name: str | None = None
    due_date: date | None = None
    status: str | None = None
    note: str | None = None
    task_order: int | None = None


class KaizenTaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kaizen_project_id: int
    task_order: int
    title: str
    assignee_name: str | None = None
    due_date: date | None = None
    status: str
    note: str | None = None
    created_by: str | None = None
    created_at: datetime
    updated_at: datetime


class KaizenReportDocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kaizen_project_id: int
    trial_sample_id: int | None = None
    title: str
    original_filename: str | None = None
    mime_type: str | None = None
    size_bytes: int = 0
    drive_backend: str | None = None
    drive_file_ref: str | None = None
    drive_web_link: str | None = None
    report_content: str = ""
    extracted_markdown: str = ""
    extraction_status: str = "READY"
    status: str = "PENDING_APPROVAL"
    approved_by: str | None = None
    approved_at: datetime | None = None
    kb_entry_id: int | None = None
    vectorized_at: datetime | None = None
    created_by: str | None = None
    created_at: datetime
    updated_at: datetime | None = None
    project_code: str | None = None
    project_name: str | None = None
    project_owner_name: str | None = None
    project_status: str | None = None
    kb_doc_code: str | None = None
    kb_sync_status: str | None = None


class KaizenProjectBriefProduct(BaseModel):
    id: int
    code: str
    name: str
    steel_grade: str
    casting_process: str


class KaizenProjectCreate(BaseModel):
    code: str | None = None
    name: str
    product_id: int | None = None
    product_ids: list[int] = Field(default_factory=list)
    product_group_id: int | None = None
    process_scope: str = "ALL"
    target_defect_type_id: int | None = None
    status: str = "NEW"
    owner_name: str | None = None
    problem_statement: str | None = None
    notes: str | None = None
    metric_unit: str | None = "% lỗi"
    start_date: date | None = None
    end_date: date | None = None
    process_params_json: dict[str, Any] | None = None
    before_defect_rate_pct: float | None = None
    target_metric_value: float | None = None
    after_defect_rate_pct: float | None = None
    conclusion_note: str | None = None
    drive_folder_url: str | None = None
    auto_vectorize_to_kb: bool = False
    tasks: list[KaizenTaskIn] = Field(default_factory=list)
    samples: list[TrialSampleIn] = Field(default_factory=list)


class KaizenProjectUpdate(BaseModel):
    code: str | None = None
    name: str | None = None
    product_id: int | None = None
    product_ids: list[int] | None = None
    product_group_id: int | None = None
    process_scope: str | None = None
    target_defect_type_id: int | None = None
    status: str | None = None
    owner_name: str | None = None
    problem_statement: str | None = None
    notes: str | None = None
    metric_unit: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    process_params_json: dict[str, Any] | None = None
    before_defect_rate_pct: float | None = None
    target_metric_value: float | None = None
    after_defect_rate_pct: float | None = None
    conclusion_note: str | None = None
    drive_folder_url: str | None = None
    auto_vectorize_to_kb: bool = False


class KaizenProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    product_id: int | None = None
    product: ProductOut | None = None
    product_group_id: int | None = None
    product_group: ProductGroupOut | None = None
    product_ids_json: list[int] = Field(default_factory=list)
    linked_products: list[KaizenProjectBriefProduct] = Field(default_factory=list)
    process_scope: str = "ALL"
    target_defect_type_id: int | None = None
    target_defect_type: DefectTypeOut | None = None
    status: str
    owner_name: str | None = None
    problem_statement: str | None = None
    notes: str | None = None
    metric_unit: str | None = "% lỗi"
    start_date: date | None = None
    end_date: date | None = None
    process_params_json: dict[str, Any] | None = None
    before_defect_rate_pct: float | None = None
    target_metric_value: float | None = None
    after_defect_rate_pct: float | None = None
    conclusion_note: str | None = None
    drive_folder_ref: str | None = None
    drive_folder_url: str | None = None
    approved_by: str | None = None
    approved_at: datetime | None = None
    created_by: str | None = None
    created_at: datetime
    tasks: list[KaizenTaskOut] = Field(default_factory=list)
    samples: list[TrialSampleOut] = Field(default_factory=list)
    reports: list[KaizenReportDocumentOut] = Field(default_factory=list)


# ==============================================================================
# Slice 7 — KB v2: AI Budget Guard, Plant Profile, Ontology & Golden Eval Set
# ==============================================================================
class AiUsageLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    billing_month: str
    operation_type: str
    provider: str
    model_name: str
    input_tokens: int
    output_tokens: int
    cost_usd: float
    status_note: str | None
    actor_email: str | None
    created_at: datetime


class AiProviderConfigUpdate(BaseModel):
    openai_api_key: str | None = None
    gemini_api_key: str | None = None
    ocr_model: str | None = None
    embedding_model: str | None = None
    primary_chat_model: str | None = None
    debate_challenger_model: str | None = None
    monthly_budget_limit_usd: float | None = None
    warn_threshold_usd: float | None = None
    flash_only_threshold_usd: float | None = None


class AiProviderConfigOut(BaseModel):
    has_openai_key: bool
    openai_key_masked: str | None
    has_gemini_key: bool
    gemini_key_masked: str | None
    ocr_model: str
    embedding_model: str
    active_embedding_model_tag: str
    primary_chat_model: str
    debate_challenger_model: str
    current_billing_month: str
    monthly_cost_usd: float
    monthly_budget_limit_usd: float
    warn_threshold_usd: float
    flash_only_threshold_usd: float
    budget_tier: str  # OK | WARNING | FLASH_ONLY | BLOCKED_CAP | LOCAL_ONLY
    recent_usage_logs: list[AiUsageLogOut] = Field(default_factory=list)


class PlantProfileUpdate(BaseModel):
    plant_scale_markdown: str
    equipment_limits_markdown: str
    qc_instruments_markdown: str
    qc_gates_and_weld_rules_markdown: str


class PlantProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    plant_scale_markdown: str
    equipment_limits_markdown: str
    qc_instruments_markdown: str
    qc_gates_and_weld_rules_markdown: str
    updated_by: str | None
    updated_at: datetime


class FoundryOntologyRuleCreate(BaseModel):
    concept_code: str
    canonical_name: str
    metallurgical_class: str
    process_scope: str = "ALL"
    shop_synonyms: list[str] = Field(default_factory=list)
    linked_process_params: list[str] = Field(default_factory=list)
    recommended_checks_markdown: str = ""


class FoundryOntologyRuleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    concept_code: str
    canonical_name: str
    metallurgical_class: str
    process_scope: str
    shop_synonyms_json: list[str] = Field(default_factory=list)
    linked_process_params_json: list[str] = Field(default_factory=list)
    recommended_checks_markdown: str
    is_active: bool


class KbEvalCaseCreate(BaseModel):
    question: str
    expected_source_type: str | None = None
    expected_keywords: list[str] = Field(default_factory=list)
    product_id: int | None = None
    notes: str | None = None


class KbEvalCaseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    question: str
    expected_source_type: str | None
    expected_keywords_json: list[str] = Field(default_factory=list)
    product_id: int | None
    notes: str | None
    is_active: bool


class KbAskRequest(BaseModel):
    question: str
    product_id: int | None = None
    process_scope: str | None = None
    deep_mode: bool = False


# ==============================================================================
# Thống kê Hàng Lỗi / Hủy & Bổ sung Lương khoán Công đoạn (KSCL & GĐKT duyệt)
# ==============================================================================
class PieceworkEntryIn(BaseModel):
    workshop_unit_id: int
    source_defect_row_id: int | None = None
    entry_date: date
    item_type: str  # SCRAP | REWORK
    product_id: int
    defect_type_id: int | None = None
    cause_text: str = ""
    handover_destination: str = ""
    piece_serial_code: str | None = None
    weight_kg: float | None = Field(default=None, gt=0)
    stage_completion_pct: float | None = Field(default=None, gt=0, le=100)
    unit_price_vnd: float | None = Field(default=None, ge=0)
    quantity: int = Field(default=1, ge=1)
    rework_hours: float | None = Field(default=None, gt=0)
    workshop_preparer_name: str | None = None
    note: str | None = None


class PieceworkBatchCreateRequest(BaseModel):
    entries: list[PieceworkEntryIn]


class PieceworkEntryUpdate(BaseModel):
    entry_date: date | None = None
    product_id: int | None = None
    defect_type_id: int | None = None
    cause_text: str | None = None
    handover_destination: str | None = None
    piece_serial_code: str | None = None
    weight_kg: float | None = Field(default=None, gt=0)
    stage_completion_pct: float | None = Field(default=None, gt=0, le=100)
    unit_price_vnd: float | None = Field(default=None, ge=0)
    quantity: int | None = Field(default=None, ge=1)
    rework_hours: float | None = Field(default=None, gt=0)
    workshop_preparer_name: str | None = None
    note: str | None = None


class PieceworkKcsVerifyRequest(BaseModel):
    entry_ids: list[int]
    verified: bool = True
    verifier_name: str | None = None


class PieceworkEntryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    workshop_unit_id: int
    workshop_unit: WorkshopBrief
    claim_sheet_id: int | None
    claim_sheet_code: str | None = None
    claim_sheet_status: str | None = None
    source_defect_row_id: int | None
    source_attachments: list[AttachmentOut] = Field(default_factory=list)
    entry_date: date
    item_type: str
    product_id: int
    product: ProductOut
    defect_type_id: int | None
    defect_type: DefectTypeOut | None = None
    cause_text: str
    handover_destination: str
    piece_serial_code: str | None
    weight_kg: float | None
    stage_completion_pct: float | None
    unit_price_vnd: float | None
    amount_vnd: int | None
    quantity: int
    rework_hours: float | None
    kcs_verified: bool
    kcs_verified_by: str | None
    kcs_verified_at: datetime | None
    workshop_preparer_name: str | None
    note: str | None
    created_by: str | None
    created_at: datetime
    updated_at: datetime


class BM0403PieceworkSuggestionOut(BaseModel):
    source_defect_row_id: int
    daily_report_id: int
    workshop_unit_id: int
    workshop_unit: WorkshopBrief
    report_date: date
    shift_label: str
    reporter_name: str
    item_type: str  # SCRAP | REWORK
    reported_qty: int
    claimed_qty: int
    remaining_qty: int
    product: ProductOut
    defect_type: DefectTypeOut | None = None
    suggested_cause_text: str
    suggested_unit_price_vnd: float | None = None
    attachments: list[AttachmentOut] = Field(default_factory=list)


class PieceworkClaimSheetCreate(BaseModel):
    workshop_unit_id: int
    title: str | None = None
    period_start: date
    period_end: date
    prepared_by: str = ""
    notes: str | None = None
    entry_ids: list[int]


class PieceworkClaimSheetUpdate(BaseModel):
    title: str | None = None
    period_start: date | None = None
    period_end: date | None = None
    prepared_by: str | None = None
    notes: str | None = None
    entry_ids: list[int] | None = None


class PieceworkSheetActionRequest(BaseModel):
    actor_name: str | None = None
    note: str | None = None


class PieceworkClaimSheetSummaryStats(BaseModel):
    scrap_piece_count: int = 0
    scrap_total_weight_kg: float = 0.0
    scrap_total_amount_vnd: int = 0
    rework_row_count: int = 0
    rework_total_qty: int = 0
    rework_total_hours: float = 0.0


class PieceworkClaimSheetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    workshop_unit_id: int
    workshop_unit: WorkshopBrief
    title: str
    period_start: date
    period_end: date
    status: str
    prepared_by: str
    submitted_at: datetime | None
    kscl_verified_by: str | None
    kscl_verified_at: datetime | None
    kscl_note: str | None
    approved_by: str | None
    approved_at: datetime | None
    approval_note: str | None
    notes: str | None
    created_by: str | None
    created_at: datetime
    updated_at: datetime
    summary: PieceworkClaimSheetSummaryStats = Field(
        default_factory=PieceworkClaimSheetSummaryStats
    )
    entries: list[PieceworkEntryOut] = Field(default_factory=list)


class PieceworkBatchReviewIn(BaseModel):
    sheet_ids: list[int] = Field(min_length=1, max_length=100)
    decision: Literal["approve", "return"]
    actor_name: str | None = None
    note: str | None = None


class PieceworkBatchReviewOut(BaseModel):
    updated_count: int
    sheets: list[PieceworkClaimSheetOut]


class PieceworkSheetHistoryItemOut(BaseModel):
    id: int
    action: str
    actor_email: str | None = None
    actor_name: str | None = None
    before_json: dict[str, Any] | None = None
    after_json: dict[str, Any] | None = None
    created_at: datetime


# ==============================================================================
# LFC Vacuum Monitoring (MiniPC Edge 8010), Casting Plan (BM.KHVT.01.11) & LFC Ops
# ==============================================================================
class EdgePumpCatalogItem(BaseModel):
    code: int = Field(ge=1, le=9999)
    label: str = Field(min_length=1, max_length=150)


class EdgeDeviceConfigOut(BaseModel):
    id: int
    device_id: str
    label: str
    base_url: str
    has_api_key: bool = False
    api_key_masked: str = ""
    pumps: list[EdgePumpCatalogItem] = Field(default_factory=list)
    timeout_sec: float = 2.5
    is_active: bool = True
    last_health_at: datetime | None = None
    last_health_json: dict[str, Any] | None = None
    tb_enabled: bool = False
    tb_base_url: str = ""
    tb_device_id: str = "79c167e0-f089-11f1-932e-8de2b05d79fd"
    tb_device_name: str = "DUC01_VACUUM_PUMP"
    tb_username: str = ""
    has_tb_password: bool = False
    tb_password_masked: str = ""
    has_tb_access_token: bool = False
    tb_access_token_masked: str = ""
    tb_pressure_unit: str = "auto"
    tb_last_sync_at: datetime | None = None
    tb_last_status_json: dict[str, Any] | None = None
    updated_by: str | None = None
    updated_at: datetime


class EdgeDeviceConfigUpdate(BaseModel):
    device_id: str = "MINIPC-DUC1"
    label: str = "MiniPC Đo Chân Không Đúc 1"
    base_url: str = ""
    api_key: str | None = None
    pumps: list[EdgePumpCatalogItem] | None = None
    timeout_sec: float = Field(default=2.5, ge=0.5, le=15.0)
    is_active: bool = True
    tb_enabled: bool | None = None
    tb_base_url: str | None = None
    tb_device_id: str | None = None
    tb_device_name: str | None = None
    tb_username: str | None = None
    tb_password: str | None = None
    tb_device_access_token: str | None = None
    tb_pressure_unit: str | None = None


class EdgeHealthTestOut(BaseModel):
    ok: bool
    base_url: str
    status_code: int | None = None
    message: str
    health_payload: dict[str, Any] | None = None
    checked_at: datetime


class EdgePublicStatusOut(BaseModel):
    device_id: str
    base_url_configured: bool
    pumps: list[EdgePumpCatalogItem] = Field(default_factory=list)
    last_health_at: datetime | None = None
    last_health_json: dict[str, Any] | None = None
    tb_enabled: bool = False
    tb_base_url_configured: bool = False
    tb_device_name: str = "DUC01_VACUUM_PUMP"
    tb_last_sync_at: datetime | None = None


class ThingsBoardTestIn(BaseModel):
    tb_base_url: str | None = None
    tb_device_id: str | None = None
    tb_device_name: str | None = None
    tb_username: str | None = None
    tb_password: str | None = None
    tb_device_access_token: str | None = None


class ThingsBoardTestOut(BaseModel):
    ok: bool
    base_url: str
    device_id: str | None = None
    device_name: str | None = None
    device_label: str | None = None
    latest_keys: list[str] = Field(default_factory=list)
    latest_telemetry: dict[str, Any] = Field(default_factory=dict)
    message: str
    checked_at: datetime


class ThingsBoardShiftSyncIn(BaseModel):
    report_date: date
    shift_code: str = "DUC1_CA_DEM"


class ThingsBoardShiftSyncOut(BaseModel):
    ok: bool = True
    daily_report_id: int
    synced_flasks: int = 0
    synced_lines: int = 0
    tb_connected: bool = False
    tb_samples_pulled: int = 0
    tb_batches_created: int = 0
    fallback_edge_matches: int = 0
    skipped_unmapped_clusters: int = 0
    warnings: list[str] = Field(default_factory=list)
    message: str = ""


class VacuumSampleIn(BaseModel):
    seq_sec: int
    recorded_at: str
    p_sand_kgcm2: float | None = None
    p_source_kgcm2: float | None = None
    delta_p_kgcm2: float | None = None
    p_sand_kpa: float | None = None
    p_source_kpa: float | None = None
    delta_p_kpa: float | None = None
    status_word: int = 0
    alarm_text: str = "Bình thường"


class VacuumKpiKgcm2In(BaseModel):
    p_sand_peak: float | None = None
    p_sand_worst_dip: float | None = None
    p_sand_avg_working: float | None = None
    p_source_peak: float | None = None
    delta_p_avg_working: float | None = None


class VacuumBatchIngestIn(BaseModel):
    batch_uid: str
    device_id: str = "MINIPC-DUC1"
    edge_batch_id: int | None = None
    cluster_no: int = 0
    flask_no: int
    pump_code: int = 1
    pump_label: str | None = None
    flask_label: str | None = None
    parallel_flasks: int = 1
    source: str = "LIVE_PLC"
    status: str = "COMPLETED"
    started_at: str
    ended_at: str | None = None
    duration_sec: int = 0
    unit: str = "kg/cm²"
    working_threshold_kpa: float = -10.0
    kpi_kgcm2: VacuumKpiKgcm2In = Field(default_factory=VacuumKpiKgcm2In)
    summary_kpa: dict[str, Any] | None = None
    samples: list[VacuumSampleIn] = Field(default_factory=list)


class VacuumIngestResponseOut(BaseModel):
    ok: bool = True
    batch_id: int
    batch_uid: str
    samples_saved: int
    matched_clusters: int = 0
    synced_reports: int = 0


class VacuumSampleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    seq_sec: int
    recorded_at: datetime
    p_sand_kgcm2: float | None = None
    p_source_kgcm2: float | None = None
    delta_p_kgcm2: float | None = None
    p_sand_kpa: float | None = None
    p_source_kpa: float | None = None
    delta_p_kpa: float | None = None
    status_word: int
    alarm_text: str


class VacuumClusterOverlayOut(BaseModel):
    id: int
    flask_id: int
    flask_no: int
    cluster_seq: int
    product_id: int | None = None
    product_code: str | None = None
    product_name: str
    weight_per_cluster_kg: float | None = None
    pour_start_at: datetime | None = None
    pour_end_at: datetime | None = None
    pour_time_s: float | None = None
    pour_speed_kgs: float | None = None
    vacuum_actual_min_kgcm2: float | None = None
    vacuum_actual_max_kgcm2: float | None = None
    vacuum_source: str | None = None
    vacuum_min_req_kgcm2: float | None = None
    vacuum_max_req_kgcm2: float | None = None


class VacuumBatchOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    batch_uid: str
    device_id: str
    edge_batch_id: int | None = None
    cluster_no: int
    flask_no: int
    pump_code: int
    pump_label: str | None = None
    flask_label: str | None = None
    parallel_flasks: int
    source: str
    status: str
    started_at: datetime
    ended_at: datetime | None = None
    duration_sec: int
    unit: str
    working_threshold_kpa: float
    p_sand_peak_kgcm2: float | None = None
    p_sand_worst_dip_kgcm2: float | None = None
    p_sand_avg_working_kgcm2: float | None = None
    p_source_peak_kgcm2: float | None = None
    delta_p_avg_working_kgcm2: float | None = None
    summary_kpa_json: dict[str, Any] | None = None
    samples_count: int
    created_at: datetime


class VacuumBatchDetailOut(BaseModel):
    batch: VacuumBatchOut
    samples: list[VacuumSampleOut] = Field(default_factory=list)
    linked_clusters: list[VacuumClusterOverlayOut] = Field(default_factory=list)


class CastingPlanPreviewItemOut(BaseModel):
    line_no: int
    raw_product_name: str
    product_name_clean: str
    serial_range_text: str | None = None
    product_id: int | None = None
    matched_product_code: str | None = None
    matched_product_name: str | None = None
    is_test_sample: bool = False
    customer_name_raw: str | None = None
    steel_grade_raw: str | None = None
    weight_per_piece_kg: float | None = None
    weight_per_cluster_kg: float | None = None
    required_qty: int | None = None
    plan_expr: str | None = None
    process_type: str = "LFC"
    planned_clusters: int = 1
    pcs_per_cluster: int = 1
    planned_total_pcs: int = 1
    heat_group_weight_kg: float | None = None
    heat_batch_no: str | None = None
    actual_qty_raw: str | None = None
    note: str | None = None


class CastingPlanPreviewOut(BaseModel):
    sheet_name: str
    sheet_names: list[str] = Field(default_factory=list)
    detected_workshop: str | None = None
    detected_date: date | None = None
    total_rows: int = 0
    lfc_rows: int = 0
    alfaset_rows: int = 0
    unmatched_product_names: list[str] = Field(default_factory=list)
    rows: list[CastingPlanPreviewItemOut] = Field(default_factory=list)


class CastingPlanCommitRowIn(BaseModel):
    line_no: int
    raw_product_name: str
    product_name_clean: str
    serial_range_text: str | None = None
    product_id: int | None = None
    is_test_sample: bool = False
    customer_name_raw: str | None = None
    steel_grade_raw: str | None = None
    weight_per_piece_kg: float | None = None
    weight_per_cluster_kg: float | None = None
    required_qty: int | None = None
    plan_expr: str | None = None
    process_type: str = "LFC"
    planned_clusters: int = 1
    pcs_per_cluster: int = 1
    planned_total_pcs: int = 1
    heat_group_weight_kg: float | None = None
    heat_batch_no: str | None = None
    actual_qty_raw: str | None = None
    note: str | None = None


class CastingPlanAliasBindIn(BaseModel):
    clean_product_name: str
    product_id: int


class CastingPlanCommitIn(BaseModel):
    plan_date: date
    shift_code: str = "DUC1_CA_DEM"
    source_filename: str | None = None
    sheet_name: str | None = None
    notes: str | None = None
    rows: list[CastingPlanCommitRowIn]
    alias_bindings: list[CastingPlanAliasBindIn] = Field(default_factory=list)


class CastingPlanItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    casting_plan_id: int
    line_no: int
    raw_product_name: str
    product_name_clean: str
    serial_range_text: str | None = None
    product_id: int | None = None
    product: ProductOut | None = None
    is_test_sample: bool
    customer_name_raw: str | None = None
    steel_grade_raw: str | None = None
    weight_per_piece_kg: float | None = None
    weight_per_cluster_kg: float | None = None
    required_qty: int | None = None
    plan_expr: str | None = None
    process_type: str
    planned_clusters: int
    pcs_per_cluster: int
    planned_total_pcs: int
    heat_group_weight_kg: float | None = None
    heat_batch_no: str | None = None
    actual_qty_raw: str | None = None
    note: str | None = None
    packed_clusters: int = 0
    poured_clusters: int = 0


class CastingPlanOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    workshop_unit_id: int
    plan_date: date
    shift_code: str
    source_filename: str | None = None
    sheet_name: str | None = None
    status: str
    notes: str | None = None
    created_by: str | None = None
    created_at: datetime
    updated_at: datetime
    items: list[CastingPlanItemOut] = Field(default_factory=list)


class LfcClusterAssignIn(BaseModel):
    cluster_seq: int = Field(ge=1, le=10)
    casting_plan_item_id: int | None = None
    product_id: int | None = None
    product_name_snapshot: str | None = None
    pcs_per_cluster: int | None = Field(default=None, ge=1, le=500)
    weight_per_cluster_kg: float | None = None
    heat_code: str | None = None
    anomaly_note: str | None = None


class LfcFlaskCreateIn(BaseModel):
    casting_plan_id: int | None = None
    report_date: date
    shift_code: str = "DUC1_CA_DEM"
    flask_no: int = Field(ge=1, le=9999)
    flask_label: str | None = None
    pump_code: int = Field(default=1, ge=1, le=9999)
    parallel_flasks: int = Field(default=1, ge=1, le=200)
    heat_code: str | None = None
    notes: str | None = None
    mark_ready: bool = True
    clusters: list[LfcClusterAssignIn] = Field(min_length=1, max_length=10)


class LfcFlaskUpdateIn(BaseModel):
    flask_no: int | None = Field(default=None, ge=1, le=9999)
    flask_label: str | None = None
    pump_code: int | None = Field(default=None, ge=1, le=9999)
    parallel_flasks: int | None = Field(default=None, ge=1, le=200)
    heat_code: str | None = None
    notes: str | None = None
    clusters: list[LfcClusterAssignIn] | None = Field(default=None, max_length=10)


class LfcFlaskBulkAssignIn(BaseModel):
    report_date: date
    shift_code: str = Field(default="DUC1_CA_DEM", min_length=1, max_length=64)
    casting_plan_id: int | None = None
    casting_plan_item_id: int | None = None
    product_id: int | None = None
    product_name_snapshot: str | None = Field(default=None, max_length=255)
    pcs_per_cluster: int | None = Field(default=None, ge=1, le=500)
    weight_per_cluster_kg: float | None = Field(default=None, gt=0)
    heat_code: str | None = Field(default=None, max_length=64)
    pump_code: int = Field(default=1, ge=1, le=2)
    flask_nos: list[int] = Field(..., min_length=1, max_length=60)


class LfcFlaskStatusIn(BaseModel):
    status: str


class LfcClusterPourStartIn(BaseModel):
    pump_code: int = Field(default=1, ge=1, le=9999)
    parallel_flasks: int = Field(default=1, ge=1, le=200)
    heat_code: str | None = None
    pour_temp_c: float | None = None
    started_at: datetime | None = None
    client_event_id: str | None = None


class LfcClusterPourStopIn(BaseModel):
    ended_at: datetime | None = None
    override_pour_time_s: float | None = Field(default=None, gt=0)
    pour_temp_c: float | None = None
    heat_code: str | None = None
    anomaly_note: str | None = None
    client_event_id: str | None = None


class LfcClusterPatchIn(BaseModel):
    pour_time_s: float | None = Field(default=None, gt=0)
    pour_temp_c: float | None = None
    heat_code: str | None = None
    weight_per_cluster_kg: float | None = Field(default=None, gt=0)
    product_id: int | None = None
    anomaly_note: str | None = None


class LfcOfflineEventIn(BaseModel):
    event_type: str  # POUR_START | POUR_STOP | CLUSTER_PATCH
    cluster_id: int
    client_event_id: str
    pump_code: int | None = None
    parallel_flasks: int | None = None
    heat_code: str | None = None
    pour_temp_c: float | None = None
    timestamp: datetime | None = None
    override_pour_time_s: float | None = None
    pour_time_s: float | None = None
    anomaly_note: str | None = None


class LfcOfflineBatchSyncIn(BaseModel):
    events: list[LfcOfflineEventIn]


class LfcClusterOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    flask_id: int
    cluster_seq: int
    casting_plan_item_id: int | None = None
    product_id: int | None = None
    product: ProductOut | None = None
    product_name_snapshot: str
    pcs_per_cluster: int
    weight_per_cluster_kg: float | None = None
    status: str
    pump_code: int | None = None
    parallel_flasks: int | None = None
    heat_code: str | None = None
    pour_temp_c: float | None = None
    pour_start_at: datetime | None = None
    pour_end_at: datetime | None = None
    pour_time_s: float | None = None
    pour_time_manual_override: bool = False
    pour_speed_kgs: float | None = None
    plc_sync_status: str
    plc_sync_error: str | None = None
    plc_d200_cluster_no: int | None = None
    vacuum_batch_id: int | None = None
    vacuum_actual_min_kgcm2: float | None = None
    vacuum_actual_max_kgcm2: float | None = None
    vacuum_source: str | None = None
    vacuum_avg_kgcm2: float | None = None
    vacuum_matched_samples: int | None = None
    vacuum_match_note: str | None = None
    report_line_id: int | None = None
    anomaly_note: str | None = None


class LfcFlaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    workshop_unit_id: int
    casting_plan_id: int | None = None
    report_date: date
    shift_code: str
    flask_no: int
    cycle_no: int
    flask_label: str | None = None
    status: str
    pump_code: int
    parallel_flasks: int
    heat_code: str | None = None
    pour_temp_c: float | None = None
    daily_report_id: int | None = None
    pour_group_id: int | None = None
    notes: str | None = None
    packed_by: str | None = None
    poured_by: str | None = None
    created_at: datetime
    updated_at: datetime
    clusters: list[LfcClusterOut] = Field(default_factory=list)


class LfcSyncBm0402ResultOut(BaseModel):
    ok: bool = True
    daily_report_id: int
    synced_lines: int
    skipped_unmapped_clusters: int = 0
    warnings: list[str] = Field(default_factory=list)


class LfcOfflineBatchSyncOut(BaseModel):
    processed: int
    skipped_duplicates: int
    errors: list[str] = Field(default_factory=list)
    failed_event_ids: list[str] = Field(default_factory=list)


# ==============================================================================
# Vòng lặp Tự học 4 Agent & Đề xuất Cải tiến Hàng ngày
# ==============================================================================
class AgentLessonCreate(BaseModel):
    agent_name: str
    lesson_key: str | None = None
    category: str = "general"
    title: str
    symptom: str | None = None
    root_cause: str | None = None
    rule_fix: str | None = None
    raw_markdown: str
    source_file: str | None = None
    product_code: str | None = None
    submitted_host: str | None = None


class AgentLessonBatchCreate(BaseModel):
    lessons: list[AgentLessonCreate] = Field(default_factory=list)


class AgentLessonUpdate(BaseModel):
    status: str | None = None
    review_note: str | None = None


class AgentLessonOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    agent_name: str
    lesson_key: str | None = None
    category: str
    title: str
    symptom: str | None = None
    root_cause: str | None = None
    rule_fix: str | None = None
    raw_markdown: str
    source_file: str | None = None
    product_code: str | None = None
    content_hash: str
    status: str
    review_note: str | None = None
    promoted_kb_entry_id: int | None = None
    submitted_by: str
    submitted_host: str | None = None
    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class AgentLessonUpsertResultOut(BaseModel):
    lesson: AgentLessonOut
    created: bool
    updated: bool = False


class AgentLessonBatchResultOut(BaseModel):
    created_count: int
    updated_count: int = 0
    duplicate_count: int
    rejected: list[dict[str, str]] = Field(default_factory=list)


class AgentProposalCreate(BaseModel):
    run_date: date | None = None
    reviewer_source: str = "ANTIGRAVITY_AGENT"
    agent_name: str
    proposal_type: str
    priority: str = "MEDIUM"
    title: str
    summary: str
    target_file: str | None = None
    proposed_diff: str | None = None
    rationale: str | None = None
    related_lesson_ids: list[int] | None = None


class AgentProposalBatchCreate(BaseModel):
    proposals: list[AgentProposalCreate] = Field(default_factory=list)
    notify_email: bool = False


class AgentProposalDecision(BaseModel):
    status: str  # APPROVED | REJECTED
    decision_note: str | None = None


class AgentProposalApplyMark(BaseModel):
    applied_commit: str | None = None
    decision_note: str | None = None


class AgentProposalOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    run_date: date
    reviewer_source: str
    agent_name: str
    proposal_type: str
    priority: str
    title: str
    summary: str
    target_file: str | None = None
    proposed_diff: str | None = None
    rationale: str | None = None
    related_lesson_ids: list[int] | None = None
    status: str
    decision_note: str | None = None
    decided_by: str | None = None
    decided_at: datetime | None = None
    applied_by: str | None = None
    applied_at: datetime | None = None
    applied_commit: str | None = None
    created_by: str
    created_at: datetime
    updated_at: datetime


class AgentLearningSummaryOut(BaseModel):
    total_lessons: int
    pending_lessons: int
    approved_lessons: int
    promoted_lessons: int
    total_proposals: int
    pending_proposals: int
    approved_unapplied_proposals: int
    applied_proposals: int
    last_run_date: date | None = None
    by_agent: dict[str, int] = Field(default_factory=dict)


class AgentQuickReviewResultOut(BaseModel):
    mode: str  # llm | heuristic
    analyzed_lessons: int
    created_count: int
    proposals: list[AgentProposalOut] = Field(default_factory=list)
    note: str = ""


class AgentEvaluationCreate(BaseModel):
    agent_name: str
    task_ref: str | None = None
    task_summary: str
    outcome_level: str  # PASS_FIRST_TRY | MINOR_FIX | MAJOR_REWORK | FAILED
    satisfaction_pct: int | None = Field(default=None, ge=0, le=100)
    iterations: int = Field(default=1, ge=1, le=50)
    auto_gate_status: str | None = None  # PASS | PASS_WITH_WARNINGS | FAIL | NA
    failure_tags: list[str] = Field(default_factory=list)
    user_note: str | None = None
    evaluated_host: str | None = None


class AgentEvaluationVerify(BaseModel):
    verified_outcome: str  # VERIFIED_OK | VERIFIED_PARTIAL | VERIFIED_WRONG
    verified_note: str | None = None


class AgentEvaluationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    agent_name: str
    task_ref: str | None = None
    task_summary: str
    outcome_level: str
    satisfaction_pct: int
    first_pass_ok: bool
    iterations: int
    auto_gate_status: str | None = None
    failure_tags: list[str] | None = None
    user_note: str | None = None
    verified_outcome: str | None = None
    verified_note: str | None = None
    evaluated_by: str
    evaluated_host: str | None = None
    created_at: datetime
    updated_at: datetime


class AgentMetricTagCountOut(BaseModel):
    tag: str
    count: int


class AgentMetricBucketOut(BaseModel):
    agent_name: str
    eval_count: int
    avg_satisfaction_pct: float | None = None
    first_pass_rate_pct: float | None = None
    avg_iterations: float | None = None
    verified_count: int = 0
    verified_ok_rate_pct: float | None = None
    top_failure_tags: list[AgentMetricTagCountOut] = Field(default_factory=list)


class ProposalImpactOut(BaseModel):
    proposal_id: int
    title: str
    agent_name: str
    applied_at: datetime
    before_avg_pct: float | None = None
    before_count: int = 0
    after_avg_pct: float | None = None
    after_count: int = 0
    delta_pct: float | None = None


class AgentMetricsOut(BaseModel):
    days: int
    overall_eval_count: int
    overall_avg_satisfaction_pct: float | None = None
    overall_first_pass_rate_pct: float | None = None
    by_agent: list[AgentMetricBucketOut] = Field(default_factory=list)
    proposal_impacts: list[ProposalImpactOut] = Field(default_factory=list)
