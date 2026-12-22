import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getPickStatus,
  isUntouchedLine,
  mergePickedProducts,
  remainingDefectHints,
  type PreviousProduct,
  type TemplateLine,
} from '../src/utils/previousTemplate.ts';

const row = (over = {}): TemplateLine['defect_rows'][number] => ({
  disposition: 'REWORK', qty: 0, defect_type_id: null, note: '',
  attachments: [], pendingPhotos: [], ...over,
});
const line = (product_id: number, over = {}): TemplateLine => ({
  product_id, evaluated_qty: 0, is_100_pass: false, note: '', defect_rows: [row()], ...over,
});
const prev = (product_id: number): PreviousProduct => ({
  product_id, code: `SP${product_id}`, name: `SP ${product_id}`, evaluated_qty: 40,
  defects: [{ defect_type_id: 5, name: 'Rỗ khí', disposition: 'REWORK' }],
});
const make = (p: PreviousProduct) => line(p.product_id);

test('thay dòng trống mặc định, giữ thứ tự, không chép số lượng', () => {
  const out = mergePickedProducts([line(1)], [prev(3), prev(1)], 1, make);
  assert.deepEqual(out.map((l) => l.product_id), [3, 1]);
  assert.ok(out.every(isUntouchedLine));
});

test('giữ dòng đã nhập và không tạo mã trùng', () => {
  const typed = line(1, { evaluated_qty: 12 });
  const out = mergePickedProducts([typed], [prev(1), prev(2)], 1, make);
  assert.deepEqual(out.map((l) => l.product_id), [1, 2]);
  assert.equal(out[0], typed);
});

test('dòng đã đổi sang sản phẩm khác không bị coi là dòng mặc định', () => {
  const out = mergePickedProducts([line(9)], [prev(2)], 1, make);
  assert.deepEqual(out.map((l) => l.product_id), [9, 2]);
});

test('không chọn gì thì phiếu giữ nguyên', () => {
  const lines = [line(1)];
  assert.equal(mergePickedProducts(lines, [], 1, make), lines);
});

test('trạng thái chọn: sẵn sàng, đã có, ngừng sản xuất', () => {
  const active = new Set([1, 2]);
  assert.equal(getPickStatus(prev(1), [line(1)], active, 1), 'available');
  assert.equal(getPickStatus(prev(2), [line(1), line(2)], active, 1), 'already');
  assert.equal(getPickStatus(prev(3), [line(1)], active, 1), 'inactive');
});

test('dòng có lỗi, ghi chú, ảnh hoặc Đạt 100% không bị coi là chưa nhập', () => {
  assert.equal(isUntouchedLine(line(1)), true);
  for (const over of [
    { evaluated_qty: 1 },
    { is_100_pass: true },
    { note: 'x' },
    { defect_rows: [row({ defect_type_id: 5 })] },
    { defect_rows: [row({ pendingPhotos: [{}] })] },
  ]) {
    assert.equal(isUntouchedLine(line(1, over)), false);
  }
});

test('gợi ý lỗi ẩn đi khi đã thêm hoặc khi Đạt 100%', () => {
  const hints = prev(1).defects;
  assert.equal(remainingDefectHints(line(1), hints).length, 1);
  assert.equal(
    remainingDefectHints(line(1, { defect_rows: [row({ defect_type_id: 5 })] }), hints).length, 0,
  );
  assert.equal(
    remainingDefectHints(
      line(1, { defect_rows: [row({ defect_type_id: 5, disposition: 'SCRAP' })] }), hints,
    ).length, 1,
  );
  assert.equal(remainingDefectHints(line(1, { is_100_pass: true }), hints).length, 0);
});
