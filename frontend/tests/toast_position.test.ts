import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const read = (rel: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/components/ui', rel), 'utf8');

test('Toast hiện ở góc TRÊN bên phải, không còn ở đáy màn hình (tránh che nút Lưu/Gửi)', () => {
  const src = read('ToastProvider.tsx');
  const container = src.match(/className="vico-no-print fixed ([^"]+)"/)?.[1] ?? '';
  assert.match(container, /top-\[calc\(3\.75rem/);
  assert.match(container, /\bright-3\b/);
  assert.equal(/\bbottom-/.test(container), false);
});

test('Khung "Đang xử lý" cũng ở phía trên, không che nút ở đáy', () => {
  const src = read('GlobalActivityIndicator.tsx');
  assert.match(src, /fixed left-1\/2 -translate-x-1\/2 top-\[calc\(3\.75rem/);
  assert.equal(/fixed[^"]*\bbottom-/.test(src), false);
});
