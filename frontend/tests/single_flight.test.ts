import assert from 'node:assert/strict';
import test from 'node:test';
import { createSingleFlight } from '../src/hooks/useSingleFlight.ts';

test('createSingleFlight: bấm Cập nhật rồi Xuất ảnh Zalo liên tiếp chỉ chạy 1 lần lưu', async () => {
  const runSave = createSingleFlight<{ id: number }>();
  let saves = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const doSave = async () => {
    saves += 1;
    await gate;
    return { id: 34 };
  };

  const clickUpdate = runSave(doSave);
  const clickZalo = runSave(doSave); // nút Xuất ảnh tự lưu trước khi xuất
  const ctrlS = runSave(doSave);
  release();

  const results = await Promise.all([clickUpdate, clickZalo, ctrlS]);
  assert.equal(saves, 1);
  assert.ok(results.every((r) => r === results[0]), 'Mọi nơi gọi nhận cùng một kết quả lưu');
});

test('createSingleFlight: xong rồi (kể cả lỗi) thì lần sau được chạy lại bình thường', async () => {
  const runSave = createSingleFlight<number>();
  let n = 0;
  assert.equal(await runSave(async () => ++n), 1);
  assert.equal(await runSave(async () => ++n), 2);

  await assert.rejects(
    runSave(async () => {
      throw new Error('mạng lỗi');
    }),
  );
  assert.equal(await runSave(async () => ++n), 3, 'Sau lỗi vẫn lưu lại được');
});
