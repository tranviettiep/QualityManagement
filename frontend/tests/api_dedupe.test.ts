import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type ApiActivity,
  requestDedupeKey,
  runTrackedRequest,
  subscribeApiActivity,
} from '../src/api.ts';

test('requestDedupeKey: cùng phương thức + đường dẫn + nội dung -> cùng khóa', () => {
  const a = requestDedupeKey('post', '/api/products', '{"name":"SP 5"}');
  const b = requestDedupeKey('POST', '/api/products', '{"name":"SP 5"}');
  const c = requestDedupeKey('POST', '/api/products', '{"name":"SP 6"}');
  assert.equal(a, b);
  assert.notEqual(a, c);

  const fd1 = new FormData();
  fd1.append('file', new File(['abc'], 'anh.jpg', { lastModified: 1 }));
  const fd2 = new FormData();
  fd2.append('file', new File(['abc'], 'anh.jpg', { lastModified: 1 }));
  assert.equal(requestDedupeKey('POST', '/up', fd1), requestDedupeKey('POST', '/up', fd2));
  assert.equal(requestDedupeKey('POST', '/up', new Blob(['x'])), null);
});

test('runTrackedRequest: bấm liên tục chỉ gửi 1 yêu cầu, xong rồi mới cho gửi lại', async () => {
  let sent = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const send = async () => {
    sent += 1;
    await gate;
    return { id: 1 };
  };
  const key = requestDedupeKey('POST', '/api/products', '{"name":"SP 5"}');
  const clicks = [1, 2, 3, 4, 5].map(() => runTrackedRequest(key, 'POST', send));
  release();
  const results = await Promise.all(clicks);
  assert.equal(sent, 1);
  assert.ok(results.every((r) => r === results[0]));

  await runTrackedRequest(key, 'POST', send);
  assert.equal(sent, 2, 'Sau khi yêu cầu trước xong, bấm lại là gửi yêu cầu mới');
});

test('subscribeApiActivity: đếm yêu cầu đang chạy và yêu cầu ghi dữ liệu', async () => {
  const seen: ApiActivity[] = [];
  const unsubscribe = subscribeApiActivity((a) => seen.push(a));
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const p = runTrackedRequest(null, 'PATCH', async () => {
    await gate;
  });
  assert.deepEqual(seen.at(-1), { pending: 1, mutating: 1 });
  release();
  await p;
  assert.deepEqual(seen.at(-1), { pending: 0, mutating: 0 });

  await assert.rejects(
    runTrackedRequest(null, 'GET', async () => {
      throw new Error('mạng lỗi');
    }),
  );
  assert.deepEqual(seen.at(-1), { pending: 0, mutating: 0 }, 'Lỗi cũng phải giảm bộ đếm');
  unsubscribe();
});
