import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldDispatchAuthExpired } from '../src/api.ts';
import { formatDateVn, fmtNegVac } from '../src/utils/formatters.ts';
import {
  CANONICAL_NAV_TABS,
  canAccessTab,
  getMobileBottomPriority,
  normalizeTabRequest,
  pickDefaultTab,
  resolveBreadcrumbTarget,
} from '../src/utils/navigation.ts';
import type { AuthSession } from '../src/types.ts';

function makeSession(
  roleCode: string,
  permissions: Record<string, boolean>,
  workshop?: { code: string; default_form_code: string },
): AuthSession {
  return {
    access_token: 'test-token',
    token_type: 'bearer',
    user: {
      id: 1,
      email: 'test@vico.vn',
      full_name: 'Test User',
      role_code: roleCode,
      workshop_unit_id: workshop ? 10 : null,
      workshop_unit: workshop
        ? {
            id: 10,
            code: workshop.code,
            name: workshop.code,
            default_form_code: workshop.default_form_code,
          }
        : null,
      is_active: true,
    },
    permissions,
  };
}

test('formatters: formatDateVn formats ISO dates, timestamps, Date, and nullish values', () => {
  assert.equal(formatDateVn(null), '—');
  assert.equal(formatDateVn(undefined), '—');
  assert.equal(formatDateVn(''), '—');
  assert.equal(formatDateVn('2026-12-08'), '08/12/2026');
  assert.equal(formatDateVn('2026-12-08T14:30:00Z'), '08/12/2026');
  assert.equal(formatDateVn(new Date(2026, 0, 5)), '05/01/2026');
});

test('formatters: fmtNegVac formats single, range, equal min/max, and withUnit', () => {
  assert.equal(fmtNegVac(null, null), '—');
  assert.equal(fmtNegVac(undefined, undefined), '—');
  assert.equal(fmtNegVac(-0.52), '-0,52');
  assert.equal(fmtNegVac(0.45), '-0,45');
  assert.equal(fmtNegVac(-0.5, -0.5), '-0,50');
  assert.equal(fmtNegVac(-0.45, -0.58), '-0,45 ÷ -0,58');
  assert.equal(fmtNegVac(-0.45, -0.58, { withUnit: true }), '-0,45 ÷ -0,58 kg/cm²');
  assert.equal(fmtNegVac(-0.5, null, { withUnit: true }), '-0,50 kg/cm²');
});

test('navigation: CANONICAL_NAV_TABS contains exactly 10 consolidated tabs', () => {
  assert.equal(CANONICAL_NAV_TABS.length, 10);
});

test('navigation: normalizeTabRequest maps legacy aliases and canonical keys', () => {
  assert.deepEqual(normalizeTabRequest('lfc_pouring_mobile'), {
    tab: 'lfc_plan_packing',
    lfcSubTab: 'pouring',
  });
  assert.deepEqual(normalizeTabRequest('lfc_plan_packing'), {
    tab: 'lfc_plan_packing',
    lfcSubTab: 'packing',
  });
  assert.deepEqual(normalizeTabRequest('report_book_bm0402'), {
    tab: 'report_book',
    reportBookSubTab: 'BM0402',
  });
  assert.deepEqual(normalizeTabRequest('piecework_rework'), {
    tab: 'piecework_scrap',
    pieceworkSubTab: 'rework_ledger',
  });
  assert.deepEqual(normalizeTabRequest('piecework_sheets'), {
    tab: 'piecework_scrap',
    pieceworkSubTab: 'claim_sheets',
  });
  assert.deepEqual(normalizeTabRequest('chairman_dashboard'), {
    tab: 'chairman_dashboard',
  });
  assert.equal(normalizeTabRequest('unknown_tab'), null);
  assert.equal(normalizeTabRequest(null), null);
});

test('navigation: pickDefaultTab puts GIAM_DOC_KY_THUAT on chairman_dashboard when permitted', () => {
  const gdkt = makeSession('GIAM_DOC_KY_THUAT', {
    'dashboard.view_all_workshops': true,
    'kaizen.view': true,
  });
  assert.equal(pickDefaultTab(gdkt), 'chairman_dashboard');

  const kscl = makeSession('PHONG_KSCL', {
    'piecework.view': true,
    'tech_meeting.view': true,
  });
  assert.equal(pickDefaultTab(kscl), 'piecework_scrap');
});

test('navigation: RBAC guard prevents unauthorized breadcrumb/tab access', () => {
  const pxDuc1 = makeSession(
    'PHAN_XUONG',
    {
      'reports.view_own': true,
      'reports.create_edit_own_24h': true,
      'lfc_ops.view': true,
      'dashboard.view_all_workshops': false,
    },
    { code: 'PX_DUC_1', default_form_code: 'BM.KTCN.04.02' },
  );

  assert.equal(canAccessTab('chairman_dashboard', pxDuc1), false);
  assert.equal(canAccessTab('lfc_plan_packing', pxDuc1), true);
  assert.equal(canAccessTab('report_book', pxDuc1), true);
  assert.equal(canAccessTab('piecework_scrap', pxDuc1), false);
  assert.equal(resolveBreadcrumbTarget(pxDuc1), 'daily_report');

  const gdkt = makeSession('GIAM_DOC_KY_THUAT', {
    'dashboard.view_all_workshops': true,
  });
  assert.equal(resolveBreadcrumbTarget(gdkt), 'chairman_dashboard');

  const kscl = makeSession('PHONG_KSCL', {
    'piecework.view': true,
    'catalog.view': true,
    'kaizen.view': false,
    'lfc_ops.view': false,
  });
  assert.equal(canAccessTab('kaizen', kscl), false);
  assert.equal(canAccessTab('lfc_plan_packing', kscl), false);
});

test('navigation: mobile bottom priority returns at most 4 items and respects permissions', () => {
  const pxDuc1 = makeSession(
    'PHAN_XUONG',
    {
      'reports.view_own': true,
      'reports.create_edit_own_24h': true,
      'lfc_ops.view': true,
    },
    { code: 'PX_DUC_1', default_form_code: 'BM.KTCN.04.02' },
  );
  const mobileTabs = getMobileBottomPriority(pxDuc1);
  assert.ok(mobileTabs.length <= 4);
  assert.ok(mobileTabs.includes('lfc_plan_packing'));
  assert.ok(mobileTabs.includes('daily_report'));
});

test('api: shouldDispatchAuthExpired only fires on 401 for non-login endpoints', () => {
  assert.equal(shouldDispatchAuthExpired('/api/auth/me', 401), true);
  assert.equal(shouldDispatchAuthExpired('/api/piecework/sheets?status=DRAFT', 401), true);
  assert.equal(shouldDispatchAuthExpired('/api/auth/me', 403), false);
  assert.equal(shouldDispatchAuthExpired('/api/auth/me', 200), false);
  assert.equal(shouldDispatchAuthExpired('/api/auth/login', 401), false);
  assert.equal(shouldDispatchAuthExpired('/api/auth/google-login', 401), false);
  assert.equal(shouldDispatchAuthExpired('/api/auth/dev-login', 401), false);
});
