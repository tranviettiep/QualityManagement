export const KB_SYNC_STATUS_LABELS: Record<string, string> = {
  ALL: 'Tất cả trạng thái',
  READY: 'Sẵn sàng',
  NEEDS_REVIEW: 'Chờ duyệt',
  OBSOLETE: 'Hết hiệu lực',
};

export const KB_SOURCE_TYPE_LABELS: Record<string, string> = {
  HDCN_DOC: 'HDCN hiện hành (Bậc 1)',
  HDCN: 'HDCN hiện hành (Bậc 1)',
  SOP: 'Quy trình KSCL / SOP (Bậc 2)',
  RD_EXPERIMENT: 'Báo cáo R&D / Cải tiến (Bậc 3)',
  LESSON_CARD: 'Thẻ bài học kinh nghiệm (Bậc 3–4)',
  HISTORICAL_SUMMARY: 'Lịch sử sản xuất (Bậc 4)',
  EXCEL_MONTHLY_SUMMARY: 'Tổng hợp lịch sử Excel (Bậc 4)',
  REFERENCE_BOOK: 'Sách & Giáo trình đúc (Bậc 5)',
};

export const PROCESS_SCOPE_LABELS: Record<string, string> = {
  ALL: 'Tất cả công đoạn',
  MELTING: 'Nấu luyện & Biến tính',
  MELTING_POURING: 'Nấu luyện & Rót',
  FOAM_PATTERN: 'Tạo mẫu xốp',
  MOLDING_LFC: 'Tạo khuôn Mẫu xốp (LFC)',
  MOLDING_ALFASET: 'Tạo khuôn Cát nhựa (Alfaset)',
  HEAT_TREAT: 'Nhiệt luyện',
  QC_MACHINING: 'Làm sạch, Hàn sửa, GCCK & KCS',
  FINISHING_QC: 'Làm sạch, Hoàn thiện & KCS',
};

export const AI_BUDGET_TIER_LABELS: Record<string, string> = {
  LOCAL_ONLY: 'Nội bộ (0 USD)',
  OK: 'Hoạt động bình thường',
  WARNING: 'Cảnh báo ngân sách',
  FLASH_ONLY: 'Tiết kiệm (Chỉ dùng Flash)',
  BLOCKED_CAP: 'Đã khóa trần ngân sách',
};

export const KAIZEN_STATUS_LABELS: Record<string, string> = {
  ALL: 'Tất cả trạng thái',
  NEW: 'Tạo mới',
  IN_PROGRESS: 'Đang triển khai',
  COMPLETED: 'Hoàn thành',
  ACTIVE: 'Đang triển khai',
  MONITORING: 'Đang triển khai',
  PAUSED: 'Tạm dừng',
};

export const KAIZEN_TASK_STATUS_LABELS: Record<string, string> = {
  IN_PROGRESS: 'Đang triển khai',
  COMPLETED: 'Hoàn thành',
};

export const KAIZEN_REPORT_STATUS_LABELS: Record<string, string> = {
  ALL: 'Tất cả trạng thái',
  PENDING_APPROVAL: 'Chờ duyệt',
  COMPLETED: 'Hoàn thành',
};

export const TRIAL_OUTCOME_LABELS: Record<string, string> = {
  FAILED: 'Thất bại (Tránh lặp lại)',
  PROMISING: 'Khả quan (Cần tinh chỉnh)',
  ADOPTED: 'Đạt — Phương án chốt ★',
};

export const TICKET_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Bước 1 · Mở Hồ sơ KPH',
  IN_DRAFT: 'Bước 2 · Bản Dự thảo NCCN',
  IN_MEETING: 'Bước 2 · Lập dự thảo mới',
  DRAFT_READY: 'Bước 3 · Chờ phê duyệt NN & BPKP',
  MONITORING: 'Bước 4 · Đang triển khai HĐKP',
  IN_PROGRESS: 'Bước 4 · Đang triển khai HĐKP',
  PENDING_LESSON_APPROVAL: 'Bước 6 · Chờ duyệt bài học KB',
  CLOSED_EFFECTIVE: 'Hoàn tất · Đã nạp Kho Tri Thức',
  CLOSED: 'Đã đóng',
};

export const KPH_SOURCE_TYPE_LABELS: Record<string, string> = {
  INTERNAL: 'Phát hiện nội bộ',
  CUSTOMER_COMPLAINT: 'Khiếu nại khách hàng',
  AUDIT: 'Đánh giá ISO / Audit',
};

export const EFFECTIVENESS_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Đang theo dõi lô sau',
  EFFECTIVE: 'Đạt hiệu quả',
  NOT_EFFECTIVE: 'Chưa hiệu quả',
};

export const AI_OPERATION_TYPE_LABELS: Record<string, string> = {
  EMBEDDING: 'Tạo Vector nhúng',
  OCR_MULTIMODAL: 'Đọc OCR ảnh / ghi âm',
  KB_QA_FLASH: 'Tư vấn nhanh',
  KB_QA_FAST: 'Tư vấn nhanh',
  KB_QA_DEEP: 'Phân tích chuyên sâu',
  RND_DISTILL: 'Bóc tách báo cáo R&D',
};

export const formatKbSyncStatus = (st?: string | null): string =>
  (st && KB_SYNC_STATUS_LABELS[st]) || st || '';

export const formatKbSourceType = (src?: string | null): string =>
  (src && KB_SOURCE_TYPE_LABELS[src]) || src || '';

export const formatProcessScope = (scope?: string | null): string =>
  (scope && PROCESS_SCOPE_LABELS[scope]) || scope || 'Tất cả công đoạn';

export const formatBudgetTier = (tier?: string | null): string =>
  (tier && AI_BUDGET_TIER_LABELS[tier]) || tier || '';

export const formatKaizenStatus = (st?: string | null): string =>
  (st && KAIZEN_STATUS_LABELS[st]) || st || '';

export const formatKaizenTaskStatus = (st?: string | null): string =>
  (st && KAIZEN_TASK_STATUS_LABELS[st]) || st || '';

export const formatKaizenReportStatus = (st?: string | null): string =>
  (st && KAIZEN_REPORT_STATUS_LABELS[st]) || st || '';

export const formatTrialOutcome = (st?: string | null): string =>
  (st && TRIAL_OUTCOME_LABELS[st]) || st || '';

export const formatTicketStatus = (st?: string | null): string =>
  (st && TICKET_STATUS_LABELS[st]) || st || '';

export const formatKphSourceType = (src?: string | null): string =>
  (src && KPH_SOURCE_TYPE_LABELS[src]) || src || 'Phát hiện nội bộ';

export const formatEffectivenessStatus = (st?: string | null): string =>
  (st && EFFECTIVENESS_STATUS_LABELS[st]) || st || '';

export const formatAiOperationType = (op?: string | null): string =>
  (op && AI_OPERATION_TYPE_LABELS[op]) || op || '';

export const AGENT_NAME_LABELS: Record<string, string> = {
  'vico-casting-professor': 'Giáo sư đúc VICO',
  'cad-expert': 'CAD Expert',
  'cam-expert': 'CAM Expert',
  'foundry-engineer': 'Foundry Engineer',
  ALL: 'Tất cả Agent',
};

export const AGENT_LESSON_STATUS_LABELS: Record<string, string> = {
  PENDING_REVIEW: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  MERGED: 'Đã gộp',
  REJECTED: 'Từ chối',
};

export const AGENT_PROPOSAL_TYPE_LABELS: Record<string, string> = {
  LESSON_DEDUP: 'Tinh gọn / Gộp trùng',
  PROMPT_UPDATE: 'Cập nhật Prompt/Skill',
  RULE_UPDATE: 'Bổ sung Quy tắc',
  SCRIPT_FIX: 'Sửa Script',
  PROMOTE_TO_KB: 'Đẩy Kho Tri Thức',
};

export const AGENT_PROPOSAL_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã chấp thuận',
  REJECTED: 'Đã từ chối',
  APPLIED: 'Đã áp dụng',
};

export const formatAgentName = (name?: string | null): string =>
  (name && AGENT_NAME_LABELS[name]) || name || '';

export const formatAgentLessonStatus = (st?: string | null): string =>
  (st && AGENT_LESSON_STATUS_LABELS[st]) || st || '';

export const formatAgentProposalType = (t?: string | null): string =>
  (t && AGENT_PROPOSAL_TYPE_LABELS[t]) || t || '';

export const formatAgentProposalStatus = (st?: string | null): string =>
  (st && AGENT_PROPOSAL_STATUS_LABELS[st]) || st || '';

export const EVAL_OUTCOME_LABELS: Record<string, string> = {
  PASS_FIRST_TRY: '100% · Đạt ngay lần đầu',
  MINOR_FIX: '75% · Đạt, sửa nhẹ',
  MAJOR_REWORK: '40% · Phải sửa nhiều',
  FAILED: '0% · Sai / Không dùng được',
};

export const VERIFIED_OUTCOME_LABELS: Record<string, string> = {
  VERIFIED_OK: 'Hậu kiểm: Đúng',
  VERIFIED_PARTIAL: 'Hậu kiểm: Đúng 1 phần',
  VERIFIED_WRONG: 'Hậu kiểm: Sai',
};

export const formatEvalOutcome = (lv?: string | null): string =>
  (lv && EVAL_OUTCOME_LABELS[lv]) || lv || '';

export const formatVerifiedOutcome = (st?: string | null): string =>
  (st && VERIFIED_OUTCOME_LABELS[st]) || st || '';
