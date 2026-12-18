import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fixedReportWorkshop } from '../src/utils/workshopScope.ts';

const ws = (code: string, hasReport: boolean) => ({
  id: 1,
  code,
  name: code,
  factory_id: 1,
  has_daily_report: hasReport,
  default_form_code: hasReport ? 'BM.KTCN.04.02' : null,
});

test('fixedReportWorkshop: tài khoản xưởng có lập báo cáo bị khóa vào xưởng mình', () => {
  assert.equal(fixedReportWorkshop({ workshop_unit: ws('PX_DUC_1', true) })?.code, 'PX_DUC_1');
});

test('fixedReportWorkshop: KCS gắn Phòng KSCL (không lập báo cáo) KHÔNG bị khóa -> xem được mọi xưởng', () => {
  assert.equal(fixedReportWorkshop({ workshop_unit: ws('PHONG_KSCL', false) }), null);
});

test('fixedReportWorkshop: tài khoản không gắn đơn vị (NCCN, Quản lý, Admin) không bị khóa', () => {
  assert.equal(fixedReportWorkshop({ workshop_unit: null }), null);
  assert.equal(fixedReportWorkshop({}), null);
});

test('WorkshopPortalPage dùng quy tắc xưởng cố định thay vì mọi đơn vị được gắn', () => {
  const src = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/WorkshopPortalPage.tsx'),
    'utf8',
  );
  assert.match(src, /fixedReportWorkshop\(session\.user\)/);
  assert.equal(
    /session\.user\.workshop_unit\?\.code/.test(src),
    false,
    'Không được ép xưởng theo session.user.workshop_unit nữa (KCS sẽ ra màn hình trắng)',
  );
});

test('Chuông nhắc việc chỉ gọi /api/piecework/sheets với xưởng thuộc nhóm lương khoán (tránh 403 ở PX Đúc 1)', () => {
  const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/App.tsx'), 'utf8');
  assert.match(src, /getWorkshopPermissions\(session\)\.allowPiecework/);
});
