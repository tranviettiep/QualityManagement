import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  articlesForScreen,
  foldVietnamese,
  type GuideArticleData,
  searchGuide,
} from '../src/utils/guideSearch.ts';

const guide = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, '../../backend/app/data/user_guide/guide.json'),
    'utf-8',
  ),
) as { articles: GuideArticleData[] };
const articles = guide.articles.map((a) => ({ ...a, mine: true }));

test('tìm không dấu: bỏ dấu và chữ đ', () => {
  assert.equal(foldVietnamese('Đúc Nhiệt độ rót'), 'duc nhiet do rot');
});

test('các từ xưởng hay gõ đưa đúng bài lên đầu', () => {
  const first = (q: string) => searchGuide(articles, q)[0]?.id;
  assert.equal(first('quen mat khau'), '2.7');
  assert.equal(first('bai rot'), '4.2');
  assert.equal(first('mo khoa 24h'), '6.6');
  assert.equal(first('xep thung'), '4.1');
  assert.ok(searchGuide(articles, 'xoa anh').some((a) => a.id === '6.2'));
  assert.deepEqual(searchGuide(articles, 'khongcogi123'), []);
});

test('bảng hướng dẫn chỉ lấy bài của màn hình, vai trò mình xếp trước', () => {
  const list = articlesForScreen(articles, 'piecework_scrap', 5);
  assert.ok(list.every((a) => a.screens.includes('piecework_scrap')));
  assert.equal(list[0].id, '5.1');
  const hidden = articles.map((a) => ({ ...a, mine: a.id !== '5.1' }));
  assert.equal(articlesForScreen(hidden, 'piecework_scrap', 5)[0].id, '5.2');
});
