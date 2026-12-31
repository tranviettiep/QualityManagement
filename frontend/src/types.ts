export interface WorkshopBrief {
  id: number;
  code: string;
  name: string;
  factory_id: number;
  has_daily_report: boolean;
  default_form_code: string | null;
}

export interface UserOut {
  id: number;
  email: string;
  full_name: string;
  role_code: string;
  workshop_unit_id: number | null;
  workshop_unit?: WorkshopBrief | null;
  is_active: boolean;
  has_password?: boolean;
  must_change_password?: boolean;
  password_updated_at?: string | null;
}

export interface AuthConfig {
  dev_auth_enabled: boolean;
  password_auth_enabled: boolean;
  google_sso_enabled: boolean;
  google_client_id: string | null;
}

export interface AuthSession {
  access_token: string;
  token_type: string;
  user: UserOut;
  permissions: Record<string, boolean>;
  dev_auth_enabled: boolean;
}

export interface FactoryItem {
  id: number;
  code: string;
  name: string;
  description: string | null;
  is_active: boolean;
}

export interface WorkshopUnitItem {
  id: number;
  factory_id: number;
  code: string;
  name: string;
  sequence_order: number;
  has_daily_report: boolean;
  default_form_code: string | null;
  description: string | null;
  is_active: boolean;
}

export interface ShiftItem {
  id: number;
  code: string;
  name: string;
  workshop_unit_id: number | null;
  start_time: string;
  end_time: string;
  crosses_midnight: boolean;
  is_active: boolean;
}

export interface ResolvedShift {
  workshop_code: string;
  workshop_name: string;
  factory_name: string;
  report_date: string;
  shift_code: string;
  shift_name: string;
  start_time: string;
  end_time: string;
  crosses_midnight: boolean;
  display_label: string;
  form_code: string | null;
}

export interface ReportShiftResult {
  id: number;
  form_code: string;
  report_date: string;
  shift_code: string;
  shift_label: string;
}

export interface CustomerItem {
  id: number;
  code: string;
  name: string;
  customer_type: string;
  legacy_aliases: string[];
  drive_folder_name: string | null;
  drive_folder_ref: string | null;
  notes: string | null;
  is_active: boolean;
}

export interface ProductFamilyItem {
  id: number;
  code: string;
  name: string;
  sequence_order: number;
  description: string | null;
  is_active: boolean;
}

export interface ProductGroupItem {
  id: number;
  code: string;
  name: string;
  product_family_id?: number | null;
  product_family?: ProductFamilyItem | null;
  description: string | null;
  is_active: boolean;
}

export interface DefectTypeItem {
  id: number;
  code: string;
  name: string;
  category: string | null;
  is_compound: boolean;
  legacy_names: string[];
  description: string | null;
  is_active: boolean;
}

export interface DefectLocationItem {
  id: number;
  code: string;
  name: string;
  description: string | null;
  is_active: boolean;
}

export interface ProductTechVersionItem {
  id: number;
  version_no: number;
  steel_grade: string;
  casting_process: string;
  vacuum_min_kgcm2: number | null;
  vacuum_max_kgcm2: number | null;
  pour_temp_min_c: number | null;
  pour_temp_max_c: number | null;
  pour_speed_min_kgs: number | null;
  pour_speed_max_kgs: number | null;
  change_summary: string | null;
  effective_from: string;
  created_by: string | null;
  created_at: string;
}

export interface ProductAliasItem {
  id: number;
  alias_name: string;
  source_hint: string | null;
}

export interface ProductItem {
  id: number;
  code: string;
  name: string;
  customer_id: number | null;
  customer: CustomerItem | null;
  product_group_id: number | null;
  product_group: ProductGroupItem | null;
  product_family_id?: number | null;
  product_family?: ProductFamilyItem | null;
  drawing_seq: number | null;
  part_seq: number | null;
  is_multi_part_drawing: boolean;
  is_multi_group_drawing: boolean;
  steel_grade: string;
  casting_process: string;
  vacuum_min_kgcm2: number | null;
  vacuum_max_kgcm2: number | null;
  pour_temp_min_c: number | null;
  pour_temp_max_c: number | null;
  pour_speed_min_kgs: number | null;
  pour_speed_max_kgs: number | null;
  weight_per_piece_kg: number | null;
  wall_thickness_min_mm: number | null;
  wall_thickness_max_mm: number | null;
  has_sand_core: boolean;
  bounding_box_mm: string | null;
  thermal_hotspot_count: number | null;
  is_active_production: boolean;
  approval_status: string;
  proposed_by_workshop_id: number | null;
  current_tech_version_no: number;
  drive_folder_ref: string | null;
  drive_subfolders_json: Record<string, string> | null;
  suggested_doc_codes_json: Record<string, string> | null;
  legacy_doc_codes_json: Record<string, string> | null;
  notes: string | null;
  tech_versions: ProductTechVersionItem[];
  aliases: ProductAliasItem[];
  created_at: string;
}

export interface ProductCodePreview {
  effective_group_code: string;
  customer_code: string;
  drawing_seq: number;
  part_seq: number | null;
  product_code: string;
  suggested_doc_codes: Record<string, string>;
}

export interface RbacMatrixPayload {
  roles: { code: string; name: string; description: string }[];
  permissions: { key: string; module: string; label: string }[];
  matrix: Record<string, Record<string, boolean>>;
}

export interface AuditLogItem {
  id: number;
  entity_type: string;
  entity_id: string;
  action: string;
  actor_email: string | null;
  before_json: Record<string, unknown> | null;
  after_json: Record<string, unknown> | null;
  created_at: string;
}

// --- Slice 2: BM.KTCN.04.03 Daily Reports & Photo Tray ---
export interface AttachmentItem {
  id: number;
  report_defect_row_id?: number | null;
  report_line_id?: number | null;
  product_id: number;
  original_filename: string;
  stored_filename: string;
  mime_type: string;
  size_bytes: number;
  drive_backend: string;
  drive_file_ref: string;
  drive_web_link: string | null;
  created_at: string;
}

export interface ReportDefectRowItem {
  id: number;
  row_order: number;
  rework_defect_type_id: number | null;
  rework_defect_type: DefectTypeItem | null;
  scrap_defect_type_id: number | null;
  scrap_defect_type: DefectTypeItem | null;
  pass_qty: number;
  rework_qty: number;
  scrap_qty: number;
  is_pass_manual_override: boolean;
  handling_mode: string | null;
  defect_location_id: number | null;
  defect_location: DefectLocationItem | null;
  defect_location_note?: string | null;
  previous_rate_pct: number | null;
  trend_vs_previous: string | null;
  note: string | null;
  attachments: AttachmentItem[];
}

export interface ReportLineItem {
  id: number;
  line_no: number;
  product_id: number;
  product: ProductItem;
  heat_code: string | null;
  evaluated_qty: number;
  is_100_pass: boolean;
  note: string | null;
  defect_rows: ReportDefectRowItem[];
}

export interface BM0403SummaryStats {
  total_evaluated_qty: number;
  total_scrap_qty: number;
  total_rework_qty: number;
  scrap_rate_pct: number;
  rework_rate_pct: number;
  total_photos: number;
}

export interface BM0403ReportItem {
  id: number;
  workshop_unit_id: number;
  workshop_unit: WorkshopUnitItem;
  form_code: string;
  report_date: string;
  shift_code: string;
  shift_label: string;
  reporter_name: string;
  status: string;
  submitted_at: string;
  unlocked_until: string | null;
  album_share_token: string;
  album_expires_at: string;
  album_photo_key: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  is_editable_now: boolean;
  summary_stats: BM0403SummaryStats;
  lines: ReportLineItem[];
}

export interface AlbumLink {
  album_share_token: string;
  album_expires_at: string;
  album_photo_key: string;
}

export interface PublicAlbumData {
  report_id: number;
  form_code: string;
  workshop_name: string;
  report_date: string;
  shift_label: string;
  reporter_name: string;
  is_within_24h: boolean;
  summary_stats: BM0403SummaryStats;
  lines: {
    line_no: number;
    product_code: string;
    product_name: string;
    customer_name: string;
    steel_grade: string;
    evaluated_qty: number;
    is_100_pass: boolean;
    rows: {
      id: number;
      row_order: number;
      pass_qty: number;
      rework_qty: number;
      rework_defect_name: string | null;
      scrap_qty: number;
      scrap_defect_name: string | null;
      handling_mode: string | null;
      defect_location_name: string | null;
      photos: {
        id: number;
        original_filename: string;
        url: string;
        drive_web_link: string | null;
        drive_file_ref: string | null;
      }[];
    }[];
  }[];
}

// --- Slice 3: BM.KTCN.04.02 (PX Đúc 1) & Excel Importer ---
export interface PourGroupItem {
  id: number;
  group_code: string;
  vacuum_actual_min_kgcm2: number | null;
  vacuum_actual_max_kgcm2: number | null;
  vacuum_source?: 'P_SAND' | 'P_SOURCE' | 'MANUAL' | string | null;
  pour_temp_c: number | null;
  pour_weight_kg: number | null;
  pour_time_s: number | null;
  pour_speed_kgs: number | null;
  pour_start_at: string | null;
}

export interface BM0402LineItem {
  id: number;
  line_no: number;
  product_id: number;
  product: ProductItem;
  pour_group_id: number | null;
  pour_group: PourGroupItem | null;
  heat_code: string | null;
  cast_qty_text: string | null;
  cast_total_pcs: number | null;
  vacuum_actual_min_kgcm2: number | null;
  vacuum_actual_max_kgcm2: number | null;
  vacuum_source?: 'P_SAND' | 'P_SOURCE' | 'MANUAL' | string | null;
  pour_temp_actual_c: number | null;
  pour_weight_kg: number | null;
  pour_time_s: number | null;
  pour_speed_actual_kgs: number | null;
  pour_start_at: string | null;
  anomaly_note: string | null;
  req_vacuum_text: string | null;
  req_temp_text: string | null;
  req_speed_text: string | null;
  has_spec_violation: boolean;
  violation_flags_json: Record<string, boolean> | null;
  vacuum_batch_id?: number | null;
  vacuum_window_start_at?: string | null;
  vacuum_window_end_at?: string | null;
  flask_no?: number | null;
  pump_code?: number | null;
  lfc_flask_id?: number | null;
  lfc_line_key?: string | null;
  lfc_clusters?: LfcClusterBriefItem[];
  line_attachments: AttachmentItem[];
}

export interface LfcClusterBriefItem {
  id: number;
  flask_id: number;
  cluster_seq: number;
  product_id: number | null;
  product_name_snapshot: string;
  pcs_per_cluster: number;
  weight_per_cluster_kg: number | null;
  status: string;
  pump_code: number | null;
  parallel_flasks: number | null;
  heat_code: string | null;
  pour_temp_c: number | null;
  pour_start_at: string | null;
  pour_end_at: string | null;
  pour_time_s: number | null;
  pour_speed_kgs: number | null;
  vacuum_batch_id: number | null;
  vacuum_actual_min_kgcm2: number | null;
  vacuum_actual_max_kgcm2: number | null;
  vacuum_source?: 'P_SAND' | 'P_SOURCE' | 'MANUAL' | string | null;
  vacuum_avg_kgcm2: number | null;
  vacuum_match_note: string | null;
  anomaly_note: string | null;
}

export interface BM0402SummaryStats {
  total_lines: number;
  total_cast_pcs: number;
  violation_count: number;
  total_photos: number;
}

export interface BM0402ReportItem {
  id: number;
  workshop_unit_id: number;
  workshop_unit: WorkshopUnitItem;
  form_code: string;
  report_date: string;
  shift_code: string;
  shift_label: string;
  reporter_name: string;
  status: string;
  submitted_at: string;
  unlocked_until: string | null;
  album_share_token: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  is_editable_now: boolean;
  summary_stats: BM0402SummaryStats;
  pour_groups: PourGroupItem[];
  lines: BM0402LineItem[];
}

export interface ExcelPreviewPayload {
  workshop_id: number;
  workshop_name: string;
  form_code: string;
  total_rows: number;
  unmatched_product_names: string[];
  unmatched_defect_names: string[];
  preview_rows: Record<string, unknown>[];
}

// --- Slice 4: Bảng Tổng hợp lỗi, Họp Công nghệ 15h–17h & Dashboard Chủ tịch ---
export interface AggregationBucketItem {
  product_id: number;
  product_code: string;
  product_name: string;
  customer_name: string;
  steel_grade: string;
  defect_type_id: number;
  defect_code: string;
  defect_name: string;
  workshops_seen: string[];
  daily_series: {
    date: string;
    workshop: string;
    evaluated_qty: number;
    qty: number;
    rate_pct: number;
    is_scrap: boolean;
    trend: string | null;
  }[];
  total_affected_qty: number;
  total_scrap_qty: number;
  photo_count: number;
  alerts: {
    is_new: boolean;
    requested_nccn: boolean;
    no_improvement_streak: boolean;
    scrap_rising: boolean;
  };
  ticket_id: number | null;
  ticket_code: string | null;
  ticket_status: string | null;
  latest_version_no: number | null;
  needs_hdcn_reissue: boolean;
  latest_rate_pct: number;
  latest_date: string | null;
  alert_score: number;
}

export interface RecommendationVersionItem {
  id: number;
  ticket_id: number;
  version_no: number;
  meeting_date: string;
  approved_by: string;
  action_owner: string | null;
  due_date: string | null;
  current_goods_action: string;
  process_change_summary: string | null;
  process_change_json: Record<string, unknown> | null;
  needs_hdcn_reissue: boolean;
  hdcn_reissued_at: string | null;
  effectiveness_status: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface TicketLessonBriefItem {
  id: number;
  title: string;
  raw_text: string;
  sync_status: string;
  structured_json: Record<string, unknown> | null;
}

export interface DefectTicketItem {
  id: number;
  code: string;
  product_id: number;
  product: ProductItem;
  symptom_defect_type_id: number;
  symptom_defect_type: DefectTypeItem;
  source_type: string;
  workshop_unit_id: number | null;
  workshop_unit: { id: number; code: string; name: string } | null;
  batch_or_po_ref: string | null;
  affected_qty: number | null;
  source_note: string | null;
  draft_defect_class: string | null;
  draft_root_cause: string | null;
  draft_ai_consult_note: string | null;
  draft_goods_action: string | null;
  draft_process_change: string | null;
  draft_updated_by: string | null;
  draft_updated_at: string | null;
  metallurgical_defect_class: string | null;
  interview_facts_json: Record<string, unknown> | null;
  verified_root_cause: string | null;
  horizontal_check_note: string | null;
  successful_fix_summary: string | null;
  failed_fixes_summary: string | null;
  effectiveness_evidence: string | null;
  rate_before_pct: number | null;
  rate_after_pct: number | null;
  closed_by: string | null;
  lesson_kb_entry_id: number | null;
  lesson_kb_entry: TicketLessonBriefItem | null;
  lesson_approved_by: string | null;
  lesson_approved_at: string | null;
  status: string;
  created_at: string;
  opened_at?: string;
  closed_at: string | null;
  closed_report_drive_ref: string | null;
  recommendations: RecommendationVersionItem[];
}

export interface CustomerComplaintItem {
  id: number;
  code: string;
  received_date: string;
  product_id: number;
  product: ProductItem;
  defect_type_id: number;
  defect_type: DefectTypeItem;
  complaint_qty: number | null;
  feedback_content: string;
  ticket_id: number | null;
  ticket_code: string | null;
  ticket_status: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface MeetingAgendaPayload {
  meeting_date: string;
  yesterday_date: string;
  yesterday_eval_defects: {
    report_id: number;
    report_date: string;
    workshop_name: string;
    album_share_token: string | null;
    product_id: number;
    product_code: string;
    product_name: string;
    steel_grade: string;
    evaluated_qty: number;
    rework_qty: number;
    rework_defect_id: number | null;
    rework_defect_name: string | null;
    scrap_qty: number;
    scrap_defect_id: number | null;
    scrap_defect_name: string | null;
    handling_mode: string | null;
    trend_vs_previous: string | null;
    photo_count: number;
  }[];
  morning_duc1_anomalies: {
    report_id: number;
    report_date: string;
    shift_label: string;
    product_code: string;
    product_name: string;
    cast_qty_text: string | null;
    cast_total_pcs: number | null;
    vacuum_actual_min_kgcm2: number | null;
    vacuum_actual_max_kgcm2: number | null;
    pour_temp_actual_c: number | null;
    pour_speed_actual_kgs: number | null;
    violation_flags: Record<string, boolean> | null;
    anomaly_note: string | null;
  }[];
  open_tickets: DefectTicketItem[];
  pending_hdcn_reissues: {
    rec_id: number;
    ticket_id: number;
    ticket_code: string;
    product_code: string;
    product_name: string;
    version_no: number;
    meeting_date: string;
    process_change_summary: string | null;
  }[];
}

export interface ChairmanDashboardPayload {
  days: number;
  scope: 'ALL_WORKSHOPS' | 'OWN_WORKSHOP_ONLY';
  evaluation_workshops: {
    workshop_id: number;
    workshop_code: string;
    workshop_name: string;
    report_count: number;
    total_evaluated_qty: number;
    total_scrap_qty: number;
    scrap_rate_pct: number;
    total_rework_qty: number;
    rework_rate_pct: number;
    daily_trend: {
      date: string;
      evaluated_qty: number;
      scrap_qty: number;
      rework_qty: number;
      scrap_rate_pct: number;
      rework_rate_pct: number;
    }[];
  }[];
  casting_duc1_summary: {
    workshop_id: number;
    workshop_code: string;
    workshop_name: string;
    report_count: number;
    total_cast_pcs: number;
    spec_violation_lines: number;
  } | null;
}

// --- Slice 5 & 7: Kho Tri Thức v2, Hồ sơ Nền, Ontology, Ngân sách AI & Dự án Cải tiến ---
export interface KnowledgeEntryItem {
  id: number;
  source_type: string;
  product_id: number | null;
  product_group_code?: string | null;
  process_scope: string;
  is_restricted: boolean;
  parent_entry_id?: number | null;
  chunk_index?: number | null;
  page_label?: string | null;
  title: string;
  doc_code: string | null;
  drive_file_ref: string | null;
  raw_text: string;
  structured_json: Record<string, unknown> | null;
  sync_status: string;
  embedding_model?: string;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  // Các trường mở rộng khi trả về từ /api/kb/search hoặc /api/kb/ask
  score?: number;
  authority_rank?: number;
  authority_rank_label?: string;
  product_code?: string | null;
  steel_grade?: string | null;
}

export interface SimilarProductItem {
  product_id: number;
  product_code: string;
  product_name: string;
  steel_grade: string;
  casting_process: string;
  wall_thickness_min_mm: number | null;
  wall_thickness_max_mm: number | null;
  has_sand_core: boolean;
  similarity_score: number;
  match_reasons: string[];
  shared_knowledge: {
    id: number;
    source_type: string;
    title: string;
    excerpt: string;
  }[];
}

export interface PlantProfileData {
  id: number;
  plant_scale_markdown: string;
  equipment_limits_markdown: string;
  qc_instruments_markdown: string;
  qc_gates_and_weld_rules_markdown: string;
  updated_by: string | null;
  updated_at: string;
}

export interface FoundryOntologyRuleItem {
  id: number;
  concept_code: string;
  canonical_name: string;
  metallurgical_class: string;
  process_scope: string;
  shop_synonyms_json: string[];
  linked_process_params_json: string[];
  recommended_checks_markdown: string;
  is_active: boolean;
}

export interface AiUsageLogItem {
  id: number;
  billing_month: string;
  operation_type: string;
  provider: string;
  model_name: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  status_note: string | null;
  actor_email: string | null;
  created_at: string;
}

export interface AiProviderConfigData {
  has_openai_key: boolean;
  openai_key_masked: string | null;
  has_gemini_key: boolean;
  gemini_key_masked: string | null;
  ocr_model: string;
  embedding_model: string;
  active_embedding_model_tag: string;
  primary_chat_model: string;
  debate_challenger_model: string;
  current_billing_month: string;
  monthly_cost_usd: number;
  monthly_budget_limit_usd: number;
  warn_threshold_usd: number;
  flash_only_threshold_usd: number;
  budget_tier: 'OK' | 'WARNING' | 'FLASH_ONLY' | 'BLOCKED_CAP' | 'LOCAL_ONLY' | string;
  recent_usage_logs: AiUsageLogItem[];
}

export interface KbEvalCaseItem {
  id: number;
  question: string;
  expected_source_type: string | null;
  expected_keywords_json: string[];
  product_id: number | null;
  notes: string | null;
  is_active: boolean;
}

export interface KbEvalRunResult {
  total_cases: number;
  passed_cases: number;
  hit_at_5_pct: number;
  elapsed_ms?: number;
  details: {
    case_id: number;
    question: string;
    expected_source_type: string | null;
    expected_keywords: string[];
    passed: boolean;
    matched_title: string | null;
    top_hit_titles: string[];
  }[];
}

export interface KbAskResponse {
  mode: string;
  model_used: string;
  budget_tier: string;
  cost_usd: number;
  hierarchy_rule: string;
  conflict_check_required: boolean;
  answer_markdown: string;
  ontology_matches: {
    concept_code: string;
    canonical_name: string;
    metallurgical_class: string;
    process_scope: string;
    shop_synonyms: string[];
    linked_process_params: string[];
    recommended_checks_markdown: string;
  }[];
  citations: KnowledgeEntryItem[];
  similar_products: SimilarProductItem[];
}

export interface PressurePointItem {
  id: number;
  second_mark: number;
  vacuum_load_kgcm2: number;
  event_label: string | null;
}

export interface TrialSampleItem {
  id: number;
  sample_order: number;
  sample_code: string;
  trial_date: string | null;
  change_summary: string | null;
  outcome_status: 'FAILED' | 'PROMISING' | 'ADOPTED' | string;
  custom_params_json: Record<string, string> | null;
  pour_temp_c: number | null;
  vacuum_summary_text: string | null;
  pour_speed_kgs: number | null;
  is_collapsed: boolean;
  collapse_second: number | null;
  is_best_sample: boolean;
  result_summary: string | null;
  pressure_points: PressurePointItem[];
}

export interface KaizenTaskItem {
  id: number;
  kaizen_project_id: number;
  task_order: number;
  title: string;
  assignee_name: string | null;
  due_date: string | null;
  status: 'IN_PROGRESS' | 'COMPLETED' | string;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface KaizenReportDocumentItem {
  id: number;
  kaizen_project_id: number;
  trial_sample_id: number | null;
  title: string;
  original_filename: string | null;
  mime_type: string | null;
  size_bytes: number;
  drive_backend: string | null;
  drive_file_ref: string | null;
  drive_web_link: string | null;
  report_content: string;
  extracted_markdown: string;
  extraction_status: string;
  status: 'PENDING_APPROVAL' | 'COMPLETED' | string;
  approved_by: string | null;
  approved_at: string | null;
  kb_entry_id: number | null;
  vectorized_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at?: string | null;
  project_code?: string | null;
  project_name?: string | null;
  project_owner_name?: string | null;
  project_status?: string | null;
  kb_doc_code?: string | null;
  kb_sync_status?: string | null;
}

export interface KaizenBriefProductItem {
  id: number;
  code: string;
  name: string;
  steel_grade: string;
  casting_process: string;
}

export interface KaizenProjectItem {
  id: number;
  code: string;
  name: string;
  product_id: number | null;
  product: ProductItem | null;
  product_group_id: number | null;
  product_group: ProductGroupItem | null;
  product_ids_json: number[];
  linked_products: KaizenBriefProductItem[];
  process_scope: string;
  target_defect_type_id: number | null;
  target_defect_type: DefectTypeItem | null;
  status: 'NEW' | 'IN_PROGRESS' | 'COMPLETED' | string;
  owner_name: string | null;
  problem_statement: string | null;
  notes: string | null;
  metric_unit: string | null;
  start_date: string | null;
  end_date: string | null;
  process_params_json: Record<string, string> | null;
  before_defect_rate_pct: number | null;
  target_metric_value: number | null;
  after_defect_rate_pct: number | null;
  conclusion_note: string | null;
  drive_folder_ref: string | null;
  drive_folder_url: string | null;
  approved_by: string | null;
  approved_at: string | null;
  tasks: KaizenTaskItem[];
  samples: TrialSampleItem[];
  reports: KaizenReportDocumentItem[];
  created_at: string;
}

// --- Hồ sơ Kỹ thuật Sản phẩm tổng hợp (4 nhóm dữ liệu) ---
export interface ProductChatSummaryItem {
  product_id: number;
  product_code: string;
  product_name: string;
  customer_code: string;
  customer_name: string;
  steel_grade: string;
  casting_process: string;
  tech_group_count: number;
  defect_group_count: number;
  casting_group_count: number;
  drive_photo_count: number;
  drive_folder_ref: string | null;
  total_evaluated_qty: number;
  scrap_rate_pct: number;
  rework_rate_pct: number;
  open_ticket_count: number;
}

export interface WorkspaceKbDocItem {
  id: number;
  source_type: string;
  title: string;
  doc_code: string | null;
  drive_file_ref: string | null;
  raw_text: string;
  structured_json: Record<string, unknown> | null;
  sync_status: string;
  updated_at: string;
}

export interface WorkspaceKaizenProjectItem {
  id: number;
  code: string;
  name: string;
  status: string;
  process_scope?: string;
  problem_statement?: string | null;
  metric_unit?: string | null;
  before_defect_rate_pct: number | null;
  target_metric_value?: number | null;
  after_defect_rate_pct: number | null;
  process_params_json: Record<string, string> | null;
  conclusion_note: string | null;
  drive_folder_url?: string | null;
  samples: {
    id: number;
    sample_code: string;
    trial_date?: string | null;
    change_summary?: string | null;
    outcome_status?: string;
    custom_params_json?: Record<string, string> | null;
    pour_temp_c: number | null;
    vacuum_summary_text: string | null;
    pour_speed_kgs: number | null;
    is_best_sample: boolean;
    is_collapsed: boolean;
    collapse_second: number | null;
    result_summary: string | null;
    pressure_points: {
      second_mark: number;
      vacuum_load_kgcm2: number;
      event_label: string | null;
    }[];
  }[];
  reports?: {
    id: number;
    title: string;
    original_filename: string | null;
    mime_type: string | null;
    drive_web_link: string | null;
    report_content?: string;
    extracted_markdown: string;
    status?: string;
    approved_by?: string | null;
    kb_entry_id?: number | null;
    created_at: string;
  }[];
}

export interface WorkspaceDefectReportItem {
  line_id: number;
  report_id: number;
  report_date: string;
  workshop_code: string;
  workshop_name: string;
  shift_label: string;
  reporter_name: string;
  evaluated_qty: number;
  is_100_pass: boolean;
  scrap_qty: number;
  scrap_rate_pct: number;
  rework_qty: number;
  rework_rate_pct: number;
  rows: {
    row_order: number;
    pass_qty: number;
    rework_qty: number;
    rework_defect_name: string | null;
    rework_defect_category: string | null;
    scrap_qty: number;
    scrap_defect_name: string | null;
    location_name: string | null;
    handling_mode: string | null;
    trend_vs_previous: string | null;
    note: string | null;
  }[];
  photos: { filename: string; url: string }[];
  album_share_token: string;
  export_png_url: string;
}

export interface WorkspaceTicketItem {
  id: number;
  code: string;
  status: string;
  symptom_name: string;
  metallurgical_defect_class: string | null;
  verified_root_cause: string | null;
  recommendations: {
    version_no: number;
    meeting_date: string;
    current_goods_action: string;
    process_change_summary: string | null;
    effectiveness_status: string;
  }[];
}

export interface WorkspaceCastingReportItem {
  line_id: number;
  report_id: number;
  report_date: string;
  shift_label: string;
  reporter_name: string;
  heat_code: string | null;
  pour_group_code: string | null;
  cast_qty_text: string | null;
  cast_total_pcs: number | null;
  vacuum_display: string;
  vacuum_actual_min_kgcm2: number | null;
  vacuum_actual_max_kgcm2: number | null;
  vacuum_source?: 'P_SAND' | 'P_SOURCE' | 'MANUAL' | string | null;
  pour_temp_c: number | null;
  pour_weight_kg: number | null;
  pour_time_s: number | null;
  pour_speed_kgs: number | null;
  has_spec_violation: boolean;
  violation_flags: Record<string, boolean>;
  anomaly_note: string | null;
  copoured_peers: {
    product_code: string;
    product_name: string;
    evaluated_qty: number;
    defect_rate_pct: number;
  }[];
  photos: { filename: string; url: string }[];
  export_png_url: string;
}

export interface ProductWorkspacePayload {
  product: {
    product_id: number;
    product_code: string;
    product_name: string;
    customer_name: string;
    steel_grade: string;
    casting_process: string;
    current_tech_version_no: number;
    required_vacuum_display: string;
    vacuum_min_kgcm2: number | null;
    vacuum_max_kgcm2: number | null;
    required_temp_c: string;
    required_speed_kgs: string;
    weight_per_piece_kg: number | null;
    wall_thickness_min_mm: number | null;
    wall_thickness_max_mm: number | null;
    has_sand_core: boolean;
    bounding_box_mm: string | null;
    thermal_hotspot_count: number | null;
    suggested_doc_codes: Record<string, string>;
  };
  tech_group: {
    current_spec: ProductWorkspacePayload['product'];
    tech_versions: {
      id: number;
      version_no: number;
      steel_grade: string;
      casting_process: string;
      vacuum_display: string;
      temp_range_c: string;
      change_summary: string | null;
      effective_from: string;
    }[];
    kb_docs: WorkspaceKbDocItem[];
    kaizen_projects: WorkspaceKaizenProjectItem[];
    similar_products: SimilarProductItem[];
    plant_profile_markdown: string;
  };
  defect_reports_group: {
    reports: WorkspaceDefectReportItem[];
    tickets: WorkspaceTicketItem[];
  };
  casting_reports_group: {
    reports: WorkspaceCastingReportItem[];
  };
  drive_media_group: {
    backend: string;
    folder_ref: string | null;
    display_path: string;
    subfolders: {
      name: string;
      file_count: number;
      rag_policy: string;
      sample_files: string[];
    }[];
    photos: WorkspaceDrivePhotoItem[];
  };
}

export interface WorkspaceDrivePhotoItem {
  index: number;
  name: string;
  stored_name: string;
  batch_folder: string;
  file_ref: string;
  size_bytes: number;
  web_link: string | null;
  public_url: string | null;
  drive_stream_url: string;
  report_date: string | null;
  workshop_name: string | null;
  defect_name: string | null;
}

// --- Danh mục Vật liệu & Mác thép/gang (Tích hợp NCCN & Key to Steel) ---
export interface MaterialStandardOption {
  standard: string;
  country: string;
  is_internal: number;
  mat_count: number;
}

export interface MaterialGroupOption {
  grp_code: number;
  grp_desc: string;
  grp_desc_vi: string;
  mat_count: number;
}

export interface MaterialSubgroupOption {
  name: string;
  count: number;
}

export interface MaterialMetaResponse {
  total_materials: number;
  internal_materials: number;
  cast_steel_count: number;
  cast_iron_count: number;
  qms_linked_grade_count: number;
  standards: MaterialStandardOption[];
  steel_groups: MaterialGroupOption[];
  internal_subgroups: MaterialSubgroupOption[];
  common_elements: string[];
  internal_grade_names: string[];
}

export interface MaterialSummaryItem {
  vk_key: number;
  material: string;
  material_norm: string;
  standard: string;
  country: string;
  grp_code: number;
  grp_desc_vi: string;
  subgroup: string;
  chem_preview: string;
  mech_preview: string;
  is_internal: number;
  internal_code: string;
  application?: string;
  casting_notes?: string;
  qms_product_count: number;
  qms_matched_grade: string | null;
}

export interface MaterialListResponse {
  total: number;
  page: number;
  page_size: number;
  items: MaterialSummaryItem[];
}

export interface MaterialChemRow {
  element: string;
  c_min: number | null;
  c_max: number | null;
  c_approx: number | null;
  internal_min: number | null;
  internal_max: number | null;
  c_text: string;
  subgroup?: string;
}

export interface MaterialMechRow {
  dimen: string;
  y_min: number | null;
  y_max: number | null;
  t_min: number | null;
  t_max: number | null;
  e_min: number | null;
  i_min: number | null;
  hardness: string;
  subgroup?: string;
}

export interface MaterialDetailItem extends MaterialSummaryItem {
  subgroup_desc: string;
  comment: string;
  application: string;
  product_form: string;
  heat_treatment: string;
  casting_notes: string;
  chem: MaterialChemRow[];
  mech: MaterialMechRow[];
  crt_nums: number[];
  equivalents: MaterialSummaryItem[];
}

export interface SpectrometerElemEval {
  element: string;
  actual: number;
  range: string;
  status: 'ok' | 'low' | 'high' | 'excess' | 'missing';
  note: string;
}

export interface SpectrometerMatchItem extends MaterialSummaryItem {
  match_pct: number;
  bounded_count: number;
  elem_details: SpectrometerElemEval[];
}

export interface SpectrometerMatchResponse {
  total_evaluated: number;
  items: SpectrometerMatchItem[];
}

export interface MaterialCompareResponse {
  materials: MaterialDetailItem[];
  all_elements: string[];
}

// ==============================================================================
// Thống kê Hàng Lỗi / Hủy & Bổ sung Lương khoán Công đoạn (KSCL & GĐKT duyệt)
// ==============================================================================
export type PieceworkItemType = 'SCRAP' | 'REWORK';

export type PieceworkSheetStatus =
  | 'DRAFT'
  | 'PENDING_KSCL'
  | 'PENDING_TECH_DIRECTOR'
  | 'APPROVED'
  | 'RETURNED';

export interface PieceworkEntryItem {
  id: number;
  workshop_unit_id: number;
  workshop_unit: WorkshopBrief;
  claim_sheet_id: number | null;
  claim_sheet_code: string | null;
  claim_sheet_status: PieceworkSheetStatus | string | null;
  source_defect_row_id: number | null;
  source_attachments: AttachmentItem[];
  entry_date: string;
  item_type: PieceworkItemType;
  product_id: number;
  product: ProductItem;
  defect_type_id: number | null;
  defect_type: DefectTypeItem | null;
  cause_text: string;
  handover_destination: string;
  piece_serial_code: string | null;
  weight_kg: number | null;
  stage_completion_pct: number | null;
  unit_price_vnd: number | null;
  previous_unit_price_vnd?: number | null;
  price_delta_pct?: number | null;
  amount_vnd: number | null;
  quantity: number;
  rework_hours: number | null;
  kcs_verified: boolean;
  kcs_verified_by: string | null;
  kcs_verified_at: string | null;
  workshop_preparer_name: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BM0403PieceworkSuggestionItem {
  source_defect_row_id: number;
  daily_report_id: number;
  workshop_unit_id: number;
  workshop_unit: WorkshopBrief;
  report_date: string;
  shift_label: string;
  reporter_name: string;
  item_type: PieceworkItemType;
  reported_qty: number;
  claimed_qty: number;
  remaining_qty: number;
  product: ProductItem;
  defect_type: DefectTypeItem | null;
  suggested_cause_text: string;
  suggested_unit_price_vnd: number | null;
  previous_unit_price_vnd?: number | null;
  price_delta_pct?: number | null;
  attachments: AttachmentItem[];
}

export interface PieceworkClaimSheetSummary {
  scrap_piece_count: number;
  scrap_total_weight_kg: number;
  scrap_total_amount_vnd: number;
  rework_row_count: number;
  rework_total_qty: number;
  rework_total_hours: number;
}

export interface PieceworkClaimSheetItem {
  id: number;
  code: string;
  workshop_unit_id: number;
  workshop_unit: WorkshopBrief;
  title: string;
  period_start: string;
  period_end: string;
  status: PieceworkSheetStatus | string;
  prepared_by: string;
  submitted_at: string | null;
  kscl_verified_by: string | null;
  kscl_verified_at: string | null;
  kscl_note: string | null;
  approved_by: string | null;
  approved_at: string | null;
  approval_note: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  summary: PieceworkClaimSheetSummary;
  entries: PieceworkEntryItem[];
}

export interface PieceworkBatchReviewIn {
  sheet_ids: number[];
  decision: 'approve' | 'return';
  actor_name?: string | null;
  note?: string | null;
}

export interface PieceworkBatchReviewOut {
  updated_count: number;
  sheets: PieceworkClaimSheetItem[];
}

export interface PieceworkSheetHistoryItem {
  id: number;
  action: string;
  actor_email: string | null;
  actor_name: string | null;
  before_json: Record<string, unknown> | null;
  after_json: Record<string, unknown> | null;
  created_at: string;
}

// ==============================================================================
// LFC Vacuum Monitoring (MiniPC Edge 8010), Casting Plan & Mobile Pouring Floor
// ==============================================================================
export interface EdgePumpCatalogItem {
  code: number;
  label: string;
}

export interface EdgeDeviceConfigData {
  id: number;
  device_id: string;
  label: string;
  base_url: string;
  has_api_key: boolean;
  api_key_masked: string;
  pumps: EdgePumpCatalogItem[];
  timeout_sec: number;
  is_active: boolean;
  last_health_at: string | null;
  last_health_json: Record<string, unknown> | null;
  tb_enabled?: boolean;
  tb_base_url?: string;
  tb_device_id?: string;
  tb_device_name?: string;
  tb_username?: string;
  has_tb_password?: boolean;
  tb_password_masked?: string;
  has_tb_access_token?: boolean;
  tb_access_token_masked?: string;
  tb_pressure_unit?: string;
  tb_last_sync_at?: string | null;
  tb_last_status_json?: Record<string, unknown> | null;
  updated_by: string | null;
  updated_at: string;
}

export interface EdgeHealthTestResult {
  ok: boolean;
  base_url: string;
  status_code: number | null;
  message: string;
  health_payload: Record<string, unknown> | null;
  checked_at: string;
}

export interface EdgePublicStatus {
  device_id: string;
  base_url_configured: boolean;
  pumps: EdgePumpCatalogItem[];
  last_health_at: string | null;
  last_health_json: Record<string, unknown> | null;
  tb_enabled?: boolean;
  tb_base_url_configured?: boolean;
  tb_device_name?: string;
  tb_last_sync_at?: string | null;
}

export interface ThingsBoardTestResult {
  ok: boolean;
  base_url: string;
  device_id: string | null;
  device_name: string | null;
  device_label: string | null;
  latest_keys: string[];
  latest_telemetry: Record<string, unknown>;
  message: string;
  checked_at: string;
}

export interface ThingsBoardShiftSyncResult {
  ok: boolean;
  daily_report_id: number;
  synced_flasks: number;
  synced_lines: number;
  tb_connected: boolean;
  tb_samples_pulled: number;
  tb_batches_created: number;
  fallback_edge_matches: number;
  skipped_unmapped_clusters: number;
  warnings: string[];
  message: string;
}

export interface VacuumSamplePoint {
  id: number;
  seq_sec: number;
  recorded_at: string;
  p_sand_kgcm2: number | null;
  p_source_kgcm2: number | null;
  delta_p_kgcm2: number | null;
  p_sand_kpa: number | null;
  p_source_kpa: number | null;
  delta_p_kpa: number | null;
  status_word: number;
  alarm_text: string;
}

export interface VacuumClusterOverlayItem {
  id: number;
  flask_id: number;
  flask_no: number;
  cluster_seq: number;
  product_id: number | null;
  product_code: string | null;
  product_name: string;
  weight_per_cluster_kg: number | null;
  pour_start_at: string | null;
  pour_end_at: string | null;
  pour_time_s: number | null;
  pour_speed_kgs: number | null;
  vacuum_actual_min_kgcm2: number | null;
  vacuum_actual_max_kgcm2: number | null;
  vacuum_source?: 'P_SAND' | 'P_SOURCE' | 'MANUAL' | string | null;
  vacuum_min_req_kgcm2: number | null;
  vacuum_max_req_kgcm2: number | null;
}

export interface VacuumBatchSummary {
  id: number;
  batch_uid: string;
  device_id: string;
  edge_batch_id: number | null;
  cluster_no: number;
  flask_no: number;
  pump_code: number;
  pump_label: string | null;
  flask_label: string | null;
  parallel_flasks: number;
  source: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  duration_sec: number;
  unit: string;
  working_threshold_kpa: number;
  p_sand_peak_kgcm2: number | null;
  p_sand_worst_dip_kgcm2: number | null;
  p_sand_avg_working_kgcm2: number | null;
  p_source_peak_kgcm2: number | null;
  delta_p_avg_working_kgcm2: number | null;
  summary_kpa_json: Record<string, unknown> | null;
  samples_count: number;
  created_at: string;
}

export interface VacuumBatchDetail {
  batch: VacuumBatchSummary;
  samples: VacuumSamplePoint[];
  linked_clusters: VacuumClusterOverlayItem[];
}

export interface CastingPlanPreviewItem {
  line_no: number;
  raw_product_name: string;
  product_name_clean: string;
  serial_range_text: string | null;
  product_id: number | null;
  matched_product_code: string | null;
  matched_product_name: string | null;
  is_test_sample: boolean;
  customer_name_raw: string | null;
  steel_grade_raw: string | null;
  weight_per_piece_kg: number | null;
  weight_per_cluster_kg: number | null;
  required_qty: number | null;
  plan_expr: string | null;
  process_type: 'LFC' | 'ALFASET' | string;
  planned_clusters: number;
  pcs_per_cluster: number;
  planned_total_pcs: number;
  heat_group_weight_kg: number | null;
  heat_batch_no: string | null;
  actual_qty_raw: string | null;
  note: string | null;
}

export interface CastingPlanPreview {
  sheet_name: string;
  sheet_names: string[];
  detected_workshop: string | null;
  detected_date: string | null;
  total_rows: number;
  lfc_rows: number;
  alfaset_rows: number;
  unmatched_product_names: string[];
  rows: CastingPlanPreviewItem[];
}

export interface CastingPlanItemData {
  id: number;
  casting_plan_id: number;
  line_no: number;
  raw_product_name: string;
  product_name_clean: string;
  serial_range_text: string | null;
  product_id: number | null;
  product: ProductItem | null;
  is_test_sample: boolean;
  customer_name_raw: string | null;
  steel_grade_raw: string | null;
  weight_per_piece_kg: number | null;
  weight_per_cluster_kg: number | null;
  required_qty: number | null;
  plan_expr: string | null;
  process_type: 'LFC' | 'ALFASET' | string;
  planned_clusters: number;
  pcs_per_cluster: number;
  planned_total_pcs: number;
  heat_group_weight_kg: number | null;
  heat_batch_no: string | null;
  actual_qty_raw: string | null;
  note: string | null;
  packed_clusters: number;
  poured_clusters: number;
}

export interface CastingPlanData {
  id: number;
  workshop_unit_id: number;
  plan_date: string;
  shift_code: string;
  source_filename: string | null;
  sheet_name: string | null;
  status: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  items: CastingPlanItemData[];
}

export interface LfcFlaskClusterData {
  id: number;
  flask_id: number;
  cluster_seq: number;
  casting_plan_item_id: number | null;
  product_id: number | null;
  product: ProductItem | null;
  product_name_snapshot: string;
  pcs_per_cluster: number;
  weight_per_cluster_kg: number | null;
  status: 'WAITING' | 'POURING' | 'POURED' | 'SKIPPED' | string;
  pump_code: number | null;
  parallel_flasks: number | null;
  heat_code: string | null;
  pour_temp_c: number | null;
  pour_start_at: string | null;
  pour_end_at: string | null;
  pour_time_s: number | null;
  pour_time_manual_override: boolean;
  pour_speed_kgs: number | null;
  plc_sync_status: string;
  plc_sync_error: string | null;
  plc_d200_cluster_no: number | null;
  vacuum_batch_id: number | null;
  vacuum_actual_min_kgcm2: number | null;
  vacuum_actual_max_kgcm2: number | null;
  vacuum_source?: 'P_SAND' | 'P_SOURCE' | 'MANUAL' | string | null;
  vacuum_avg_kgcm2: number | null;
  vacuum_matched_samples: number | null;
  vacuum_match_note: string | null;
  report_line_id: number | null;
  anomaly_note: string | null;
}

export interface LfcFlaskData {
  id: number;
  workshop_unit_id: number;
  casting_plan_id: number | null;
  report_date: string;
  shift_code: string;
  flask_no: number;
  cycle_no: number;
  flask_label: string | null;
  status: 'PACKING' | 'READY_TO_POUR' | 'POURING' | 'POURED' | 'SYNCED_BM0402' | string;
  pump_code: number;
  parallel_flasks: number;
  heat_code: string | null;
  pour_temp_c: number | null;
  daily_report_id: number | null;
  pour_group_id: number | null;
  notes: string | null;
  packed_by: string | null;
  poured_by: string | null;
  created_at: string;
  updated_at: string;
  clusters: LfcFlaskClusterData[];
}

export interface LfcSyncBm0402Result {
  ok: boolean;
  daily_report_id: number;
  synced_lines: number;
  skipped_unmapped_clusters: number;
  warnings: string[];
}

export interface LfcOfflineBatchSyncOut {
  processed: number;
  skipped_duplicates: number;
  errors: string[];
  failed_event_ids?: string[];
}

// --- Vòng lặp Tự học 4 Agent & Đề xuất Cải tiến Hàng ngày ---
export type AgentNameKey =
  | 'vico-casting-professor'
  | 'cad-expert'
  | 'cam-expert'
  | 'foundry-engineer';

export interface AgentLessonItem {
  id: number;
  agent_name: AgentNameKey | string;
  lesson_key: string | null;
  category: string;
  title: string;
  symptom: string | null;
  root_cause: string | null;
  rule_fix: string | null;
  raw_markdown: string;
  source_file: string | null;
  product_code: string | null;
  content_hash: string;
  status: 'PENDING_REVIEW' | 'APPROVED' | 'MERGED' | 'REJECTED' | string;
  review_note: string | null;
  promoted_kb_entry_id: number | null;
  submitted_by: string;
  submitted_host: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentProposalItem {
  id: number;
  run_date: string;
  reviewer_source: 'ANTIGRAVITY_AGENT' | 'QMS_AI_QUICK' | string;
  agent_name: AgentNameKey | 'ALL' | string;
  proposal_type:
    | 'LESSON_DEDUP'
    | 'PROMPT_UPDATE'
    | 'RULE_UPDATE'
    | 'SCRIPT_FIX'
    | 'PROMOTE_TO_KB'
    | string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW' | string;
  title: string;
  summary: string;
  target_file: string | null;
  proposed_diff: string | null;
  rationale: string | null;
  related_lesson_ids: number[] | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'APPLIED' | string;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  applied_by: string | null;
  applied_at: string | null;
  applied_commit: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AgentLearningSummary {
  total_lessons: number;
  pending_lessons: number;
  approved_lessons: number;
  promoted_lessons: number;
  total_proposals: number;
  pending_proposals: number;
  approved_unapplied_proposals: number;
  applied_proposals: number;
  last_run_date: string | null;
  by_agent: Record<string, number>;
}

export interface AgentQuickReviewResult {
  mode: 'llm' | 'heuristic' | string;
  analyzed_lessons: number;
  created_count: number;
  proposals: AgentProposalItem[];
  note: string;
}

export type EvalOutcomeLevel =
  | 'PASS_FIRST_TRY'
  | 'MINOR_FIX'
  | 'MAJOR_REWORK'
  | 'FAILED';

export interface AgentEvaluationItem {
  id: number;
  agent_name: AgentNameKey | string;
  task_ref: string | null;
  task_summary: string;
  outcome_level: EvalOutcomeLevel | string;
  satisfaction_pct: number;
  first_pass_ok: boolean;
  iterations: number;
  auto_gate_status: string | null;
  failure_tags: string[] | null;
  user_note: string | null;
  verified_outcome: 'VERIFIED_OK' | 'VERIFIED_PARTIAL' | 'VERIFIED_WRONG' | string | null;
  verified_note: string | null;
  evaluated_by: string;
  evaluated_host: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentMetricTagCount {
  tag: string;
  count: number;
}

export interface AgentMetricBucket {
  agent_name: AgentNameKey | string;
  eval_count: number;
  avg_satisfaction_pct: number | null;
  first_pass_rate_pct: number | null;
  avg_iterations: number | null;
  verified_count: number;
  verified_ok_rate_pct: number | null;
  top_failure_tags: AgentMetricTagCount[];
}

export interface ProposalImpactItem {
  proposal_id: number;
  title: string;
  agent_name: string;
  applied_at: string;
  before_avg_pct: number | null;
  before_count: number;
  after_avg_pct: number | null;
  after_count: number;
  delta_pct: number | null;
}

export interface AgentMetricsData {
  days: number;
  overall_eval_count: number;
  overall_avg_satisfaction_pct: number | null;
  overall_first_pass_rate_pct: number | null;
  by_agent: AgentMetricBucket[];
  proposal_impacts: ProposalImpactItem[];
}
