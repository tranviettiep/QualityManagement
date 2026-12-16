import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const COMPONENTS_DIR = path.resolve(import.meta.dirname, '../src/components');

function readComp(filename: string): string {
  return fs.readFileSync(path.join(COMPONENTS_DIR, filename), 'utf8');
}

test('BM0402CastingWorkspace: Vòng 2 UI, pourGroups, heat_code, keyboard nav, RBAC & safety', () => {
  const src = readComp('BM0402CastingWorkspace.tsx');

  // Shared V2 primitives
  assert.match(src, /useToast/);
  assert.match(src, /ConfirmReasonModal/);
  assert.match(src, /useTableKeyboardNav/);
  assert.match(src, /vico-btn-primary/);
  assert.match(src, /vico-btn-secondary/);

  // No raw alert()
  assert.equal(/\balert\s*\(/.test(src), false, 'BM0402 must not call window.alert');

  // No index-based React keys on lines or pourGroups
  assert.equal(/key=\{idx\}/.test(src), false, 'BM0402 must use stable UID keys, not key={idx}');

  // Restored Thùng rót chung (pourGroups) & Mã mẻ (heat_code) matching TC-UI-02
  assert.match(src, /Thêm thùng rót chung/);
  assert.match(src, /<label[^>]*>\s*Mã thùng chung\s*<\/label>/);
  assert.match(src, /placeholder="Mã mẻ \(VD: ME-1024-A\)"/);
  assert.match(src, /aria-label="Thùng rót chung"/);
  assert.match(src, /aria-label="Bơm hút chân không"/);
  // Thùng rót chung select must appear before Bơm hút chân không in the row JSX (so select.nth(1) works)
  assert.ok(
    src.indexOf('aria-label="Thùng rót chung"') < src.indexOf('aria-label="Bơm hút chân không"'),
    'Thùng rót chung select must precede Bơm hút chân không select in row order',
  );

  // Old inline button swap removed; static YC/TT & row menu popover used
  assert.equal(/editingReqCell/.test(src), false, 'Old inline editingReqCell button swap should be removed');
  assert.match(src, /data-nav-row=/);
  assert.match(src, /data-nav-col=/);
  assert.match(src, /tabIndex=\{-1\}/);

  // Dropdown "Thao tác khác" containing Khớp chân không, ShiftMoveControl, Đề xuất SP mới
  assert.match(src, /Thao tác khác/);
  assert.match(src, /ShiftMoveControl/);
  assert.match(src, /Import KH đúc/);
  assert.match(src, /Alfaset/);
  assert.match(src, /LFC/);

  // RBAC guard
  assert.match(src, /reports\.create_edit_own_24h/);
  assert.match(src, /workshop_unit_id/);
});

test('BM0403ReportWorkspace: Vòng 2 layout, Photo Tray, keyboard nav, ConfirmReasonModal & RBAC', () => {
  const src = readComp('BM0403ReportWorkspace.tsx');

  assert.match(src, /useToast/);
  assert.match(src, /ConfirmReasonModal/);
  assert.match(src, /useTableKeyboardNav/);
  assert.match(src, /vico-print-paper/);
  assert.match(src, /vico-btn-primary/);
  assert.match(src, /vico-btn-secondary/);
  assert.equal(/\balert\s*\(/.test(src), false, 'BM0403 must not call window.alert');

  // Bố cục full-width (không còn khung 1040px) & giữ nguyên Photo Tray / Zalo album / modal 14 cột
  assert.doesNotMatch(src, /max-w-\[1040px\]/);
  assert.match(src, /targetRowUid/);
  assert.match(src, /Mở Album Zalo/);
  assert.match(src, /trayItems\.length === 0/);
  assert.match(src, /Thao tác khác/);
  assert.match(src, /ShiftMoveControl/);

  // Keyboard nav & secondary buttons tabIndex={-1}
  assert.match(src, /data-nav-row=/);
  assert.match(src, /data-nav-col=/);
  assert.match(src, /tabIndex=\{-1\}/);

  // RBAC guard must NOT allow editing solely via unlock_override_24h
  assert.match(src, /reports\.create_edit_own_24h/);
  assert.equal(
    /canCreateNewForSelectedWs\s*=\s*Boolean\([^;]*?unlock_override_24h/.test(src),
    false,
    'BM0403 edit permission must be guarded by reports.create_edit_own_24h, not unlock_override_24h',
  );
});

test('QualityReportBookPage: RBAC traps fixed, tabular-nums KPIs, tonal Xem + row menu, escapeHtml & ColumnPicker', () => {
  const src = readComp('QualityReportBookPage.tsx');

  assert.match(src, /useToast/);
  assert.match(src, /ConfirmReasonModal/);
  assert.match(src, /useColumnVisibility/);
  assert.match(src, /ColumnPickerPopover/);
  assert.match(src, /formatDateVn/);
  assert.match(src, /fmtNegVac/);
  assert.match(src, /vico-btn-tonal/);
  assert.match(src, /escapeHtml/);
  assert.equal(/\balert\s*\(/.test(src), false, 'QualityReportBookPage must not call window.alert');

  // Removed loud bg-slate-900 In & bg-orange-100 row buttons
  assert.equal(/bg-slate-900/.test(src), false, 'Should not render black bg-slate-900 In button');
  assert.equal(/bg-orange-100/.test(src), false, 'Should not render bg-orange-100 row button');

  // RBAC traps fixed
  assert.equal(
    /canCreateReport\s*=\s*Boolean\([^;]*?unlock_override_24h/.test(src),
    false,
    'Lập báo cáo hàng ngày must require reports.create_edit_own_24h only',
  );
  assert.match(src, /reports\.create_edit_own_24h/);
  assert.match(src, /workshop_unit_id/);
  assert.match(src, /tabular-nums/);
});
