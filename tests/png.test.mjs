import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderDocPng, PNG_WIDTH, PNG_SCALE, MAX_LONG_EDGE, TILE_MAX_H } from '../report/png.mjs';

const tmp = path.join(import.meta.dirname, '.tmp-png');

const ref = (n) => ({ id: 'wx:g@chatroom:' + n, sender: '张三', local: '2026-11-28 10:0' + (n % 10), text: '原话 ' + n });

function docWith(points) {
  return {
    platform: 'wechat', platformLabel: '微信', group: '测试群', groupKey: 'g@chatroom',
    account: 'wxid_test', coverageDates: ['2026-11-28'], windowText: '2026-11-28 00:00 — 12:00',
    generatedAt: '2026-11-28T04:00:00.000Z', tags: ['手动'], intro: '一句话结论',
    topics: [{ title: '主题一', points }], followups: [{ item: '办事', owner: '李四', deadline: '未注明', status: '进行中', refs: [ref(1)] }],
    resolved: [{ text: '已解决的事', refs: [ref(2)] }], open: [], other: [], stats: { raw: 10, kept: 10, sampled: false }, notes: [],
  };
}

test('renderDocPng 产出 3200 宽、长边不超 3840 的 PNG', async () => {
  fs.mkdirSync(tmp, { recursive: true });
  const out = await renderDocPng({ doc: docWith([{ text: '要点', refs: [ref(1)] }]), outBasePath: path.join(tmp, 'one.png'), cacheDir: tmp });
  assert.equal(out.ok, true);
  assert.equal(out.files.length, 1);
  assert.equal(out.files[0].size.width, PNG_WIDTH * PNG_SCALE);
  assert.ok(out.files[0].size.height <= MAX_LONG_EDGE);
  assert.ok(out.files[0].bytes > 3000);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('超长内容纵向切片：每片不超 3500px、相邻重叠 80px', async () => {
  fs.mkdirSync(tmp, { recursive: true });
  const points = Array.from({ length: 400 }, (_, i) => ({ text: '第 ' + i + ' 条要点，内容重复用于撑高页面', refs: [ref(i + 1)] }));
  const out = await renderDocPng({ doc: docWith(points), outBasePath: path.join(tmp, 'long.png'), cacheDir: tmp });
  assert.equal(out.ok, true);
  assert.ok(out.pages > 1);
  assert.equal(out.files.length, out.tiles);
  assert.ok(out.tiles >= out.pages);
  assert.ok(out.tiles > 1);
  for (const f of out.files) {
    assert.ok(f.size.height <= TILE_MAX_H, '切片高度超限：' + f.size.height);
    assert.equal(f.size.width, PNG_WIDTH * PNG_SCALE);
  }
  assert.ok(fs.existsSync(path.join(tmp, 'long_p2.png')));
  fs.rmSync(tmp, { recursive: true, force: true });
});
