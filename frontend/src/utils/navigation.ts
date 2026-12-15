import type { AuthSession } from '../types';

/**
 * 10 phân hệ cấp 1 chuẩn hóa trong Sidebar V2.0 (3 nhóm).
 */
export type CanonicalNavTabKey =
  | 'chairman_dashboard'
  | 'tech_meeting'
  | 'kaizen'
  | 'lfc_plan_packing'
  | 'daily_report'
  | 'report_book'
  | 'piecework_scrap'
  | 'kaizen_projects'
  | 'nccn_hub'
  | 'rbac_settings';

/**
 * Bao gồm 10 key chuẩn và 4 alias cũ để tương thích ngược URL/callback từ module con.
 */
export type NavTabKey =
  | CanonicalNavTabKey
  | 'lfc_pouring_mobile'
  | 'report_book_bm0402'
  | 'piecework_rework'
  | 'piecework_sheets';

export const CANONICAL_NAV_TABS: readonly CanonicalNavTabKey[] = [
  'chairman_dashboard',
  'tech_meeting',
  'kaizen',
  'lfc_plan_packing',
  'daily_report',
  'report_book',
  'piecework_scrap',
  'kaizen_projects',
  'nccn_hub',
  'rbac_settings',
] as const;

export type LfcSubTab = 'packing' | 'pouring';
export type ReportBookSubTab = 'BM0403' | 'BM0402';
export type PieceworkSubTab = 'scrap_ledger' | 'rework_ledger' | 'claim_sheets';

export interface NormalizedTabTarget {
  tab: CanonicalNavTabKey;
  lfcSubTab?: LfcSubTab;
  reportBookSubTab?: ReportBookSubTab;
  pieceworkSubTab?: PieceworkSubTab;
}

const CANONICAL_SET = new Set<string>(CANONICAL_NAV_TABS);

/**
 * Chuẩn hóa tên tab hoặc alias cũ (?tab=... hoặc callback từ page con) về tab cấp 1 + sub-tab tương ứng.
 */
export function normalizeTabRequest(
  raw: string | null | undefined,
): NormalizedTabTarget | null {
  if (!raw) return null;
  const key = raw.trim();
  if (!key) return null;

  if (key === 'lfc_pouring_mobile') {
    return { tab: 'lfc_plan_packing', lfcSubTab: 'pouring' };
  }
  if (key === 'lfc_plan_packing') {
    return { tab: 'lfc_plan_packing', lfcSubTab: 'packing' };
  }
  if (key === 'report_book_bm0402') {
    return { tab: 'report_book', reportBookSubTab: 'BM0402' };
  }
  if (key === 'piecework_rework') {
    return { tab: 'piecework_scrap', pieceworkSubTab: 'rework_ledger' };
  }
  if (key === 'piecework_sheets') {
    return { tab: 'piecework_scrap', pieceworkSubTab: 'claim_sheets' };
  }
  if (key === 'piecework_scrap') {
    return { tab: 'piecework_scrap', pieceworkSubTab: 'scrap_ledger' };
  }

  if (CANONICAL_SET.has(key)) {
    return { tab: key as CanonicalNavTabKey };
  }
  return null;
}

export function getWorkshopPermissions(session: AuthSession) {
  const perms = session.permissions;
  const canViewReports = Boolean(
    perms['reports.view_own'] || perms['reports.view_all'],
  );
  const canViewAllReports = Boolean(perms['reports.view_all']);
  const canEditReports = Boolean(perms['reports.create_edit_own_24h']);
  const ownWorkshop = session.user.workshop_unit || null;

  const allowBM0403 =
    canViewReports &&
    (canViewAllReports || ownWorkshop?.default_form_code === 'BM.KTCN.04.03');
  const allowBM0402 =
    canViewReports &&
    (canViewAllReports || ownWorkshop?.default_form_code === 'BM.KTCN.04.02');
  const allowLfcOps =
    Boolean(perms['lfc_ops.view']) &&
    (canViewAllReports ||
      ownWorkshop?.code === 'PX_DUC_1' ||
      ownWorkshop?.default_form_code === 'BM.KTCN.04.02');
  const allowPiecework =
    Boolean(perms['piecework.view']) &&
    (session.user.role_code !== 'PHAN_XUONG' ||
      ['PX_HOAN_THIEN', 'PX_GCCK', 'PX_NHIET_LUYEN_1'].includes(
        ownWorkshop?.code || '',
      ));

  return {
    perms,
    canViewReports,
    canViewAllReports,
    canEditReports,
    ownWorkshop,
    allowBM0403,
    allowBM0402,
    allowLfcOps,
    allowPiecework,
  };
}

/**
 * Kiểm tra quyền truy cập một tab cấp 1 theo session RBAC.
 */
export function canAccessTab(
  tab: CanonicalNavTabKey,
  session: AuthSession,
  options?: { allowDailyReportOverride?: boolean },
): boolean {
  const {
    perms,
    canEditReports,
    allowBM0403,
    allowBM0402,
    allowLfcOps,
    allowPiecework,
  } = getWorkshopPermissions(session);

  switch (tab) {
    case 'chairman_dashboard':
      return Boolean(perms['dashboard.view_all_workshops']);
    case 'tech_meeting':
      return Boolean(perms['tech_meeting.view']);
    case 'kaizen':
      return Boolean(
        perms['kaizen.view'] || perms['kb.curate'] || perms['kb.view_restricted'],
      );
    case 'lfc_plan_packing':
      return allowLfcOps;
    case 'daily_report':
      return canEditReports || Boolean(options?.allowDailyReportOverride);
    case 'report_book':
      return allowBM0403 || allowBM0402;
    case 'piecework_scrap':
      return allowPiecework;
    case 'kaizen_projects':
      return Boolean(perms['kaizen.view']);
    case 'nccn_hub':
      return Boolean(
        perms['catalog.view'] || perms['catalog.manage'] || perms['ai_chat.access'],
      );
    case 'rbac_settings':
      return Boolean(perms['system_settings.manage_rbac']);
    default:
      return false;
  }
}

/**
 * Chọn tab mặc định theo vai trò & quyền thực tế của người dùng.
 */
export function pickDefaultTab(session: AuthSession): CanonicalNavTabKey {
  const role = session.user.role_code;
  const candidates: CanonicalNavTabKey[] = [];

  if (role === 'PHAN_XUONG') {
    candidates.push('daily_report', 'lfc_plan_packing', 'report_book');
  } else if (role === 'PHONG_KSCL') {
    candidates.push('piecework_scrap', 'tech_meeting', 'report_book');
  } else if (
    role === 'GIAM_DOC_KY_THUAT' ||
    role === 'BAN_GIAM_DOC' ||
    role === 'ADMIN' ||
    role === 'QUAN_LY_SX'
  ) {
    candidates.push('chairman_dashboard', 'kaizen_projects', 'tech_meeting');
  }

  if (session.permissions['catalog.manage']) {
    candidates.push('nccn_hub');
  }
  if (session.permissions['tech_meeting.manage']) {
    candidates.push('tech_meeting');
  }

  candidates.push(
    'report_book',
    'daily_report',
    'tech_meeting',
    'nccn_hub',
    'kaizen',
    'kaizen_projects',
    'lfc_plan_packing',
    'piecework_scrap',
    'chairman_dashboard',
    'rbac_settings',
  );

  for (const tab of candidates) {
    if (canAccessTab(tab, session)) return tab;
  }
  return 'report_book';
}

/**
 * Đích điều hướng an toàn khi bấm breadcrumb "VICO QMS".
 * Chỉ trỏ chairman_dashboard khi có quyền dashboard.view_all_workshops.
 */
export function resolveBreadcrumbTarget(
  session: AuthSession,
  fallbackTab?: CanonicalNavTabKey,
): CanonicalNavTabKey {
  if (session.permissions['dashboard.view_all_workshops']) {
    return 'chairman_dashboard';
  }
  if (fallbackTab && canAccessTab(fallbackTab, session)) {
    return fallbackTab;
  }
  return pickDefaultTab(session);
}

/**
 * Danh sách tối đa 4 nút ưu tiên cho thanh điều hướng đáy Mobile (< 768px) theo vai trò.
 */
export function getMobileBottomPriority(session: AuthSession): CanonicalNavTabKey[] {
  const role = session.user.role_code;
  const order: CanonicalNavTabKey[] =
    role === 'PHAN_XUONG'
      ? [
          'lfc_plan_packing',
          'daily_report',
          'report_book',
          'piecework_scrap',
          'tech_meeting',
          'nccn_hub',
        ]
      : role === 'PHONG_KSCL' || role === 'KCS'
        ? [
            'piecework_scrap',
            'tech_meeting',
            'report_book',
            'nccn_hub',
            'daily_report',
          ]
        : [
            'chairman_dashboard',
            'lfc_plan_packing',
            'daily_report',
            'tech_meeting',
            'report_book',
            'piecework_scrap',
            'nccn_hub',
            'kaizen_projects',
            'kaizen',
            'rbac_settings',
          ];

  const picked: CanonicalNavTabKey[] = [];
  for (const key of order) {
    if (picked.length >= 4) break;
    if (canAccessTab(key, session)) {
      picked.push(key);
    }
  }
  if (picked.length < 4) {
    for (const key of CANONICAL_NAV_TABS) {
      if (picked.length >= 4) break;
      if (!picked.includes(key) && canAccessTab(key, session)) {
        picked.push(key);
      }
    }
  }
  return picked;
}
