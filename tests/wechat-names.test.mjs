// 微信发送者昵称：备注优先，其次昵称；查不到就保留原值。
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContactNameMap } from '../collector/lib/wechat.mjs';

const fakeDb = (rows) => ({ exec: () => [{ values: rows }] });

test('buildContactNameMap 备注优先、其次昵称', () => {
  const map = buildContactNameMap(fakeDb([
    ['wxid_a', '昵称A', '备注A'],
    ['wxid_b', '昵称B', ''],
    ['wxid_c', '', ''],
  ]));
  assert.equal(map.get('wxid_a'), '备注A');
  assert.equal(map.get('wxid_b'), '昵称B');
  assert.equal(map.has('wxid_c'), false);
});

test('buildContactNameMap 缺表时返回空表，不抛错', () => {
  const map = buildContactNameMap({ exec: () => { throw new Error('no such table: contact'); } });
  assert.equal(map.size, 0);
  assert.equal(buildContactNameMap(null).size, 0);
});
