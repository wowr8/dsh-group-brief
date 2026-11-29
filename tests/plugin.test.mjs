// 插件接线自测：不经过 DSH 运行时，直接调 createNativeToolDefinitions 的 execute。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNativeToolDefinitions, NATIVE_OUTPUT_SCHEMA } from '../dsh-plugin.mjs';

const service = {
  state: () => ({ ok: true, keys: { wechatDbs: 20 }, settings: { global: { enabled: true } } }),
  buildWindow: ({ daysBack }) => ({ start: 0, end: 1, daysBack }),
  listGroups: async ({ platform }) => ({ ok: true, platform, total: 1, groups: [{ key: '1@chatroom', name: '测试群', messages: 3, selected: false }] }),
  setGroups: ({ platform, rooms, mode }) => ({ ok: true, platform, mode, total: rooms.length }),
  runBrief: async ({ platform, window }) => ({ ok: true, platform, run: { result: 'ok', days: window.daysBack } }),
  reportsList: ({ limit }) => [{ file: 'a.md', bytes: 12, limit }], // 真实 service 返回裸数组
  reportRead: ({ date, platform }) => ({ ok: true, date, platform, text: '# 汇报' }),
  runs: () => [{ id: 'r1', at: '2026-11-28T01:00:00.000Z', result: 'ok' }, { id: 'r2', at: '2026-11-27T01:00:00.000Z', result: 'fail' }],
  diagnostics: async () => ({ ok: true, checks: [{ name: 'keys', ok: true, detail: '20 个库有密钥' }] }),
};

const definitions = createNativeToolDefinitions({ getService: async () => service });
const byName = new Map(definitions.map((d) => [d.name, d]));

const samples = {
  wx_groups_status: {},
  wx_groups_list: { platform: 'wechat' },
  wx_groups_set: { rooms: ['1@chatroom'] },
  wx_brief_run: { daysBack: 1 },
  wx_report_list: { limit: 10 },
  wx_report_read: { date: '2026-11-28' },
  wx_runs: { limit: 1 },
  wx_diagnostics: {},
};

test('每个工具都有 schema 与 render，且输出含四个必填字段', async () => {
  assert.equal(definitions.length, 8);
  for (const def of definitions) {
    assert.equal(def.output.schema, NATIVE_OUTPUT_SCHEMA);
    const value = await def.execute(samples[def.name], {});
    assert.deepEqual(Object.keys(value).sort(), ['imageStatus', 'images', 'result', 'tool']);
    assert.equal(value.tool, def.name);
    assert.deepEqual(value.images, []);
  }
});

test('参数校验拒绝未知字段、缺参、越界与坏日期', async () => {
  await assert.rejects(() => byName.get('wx_brief_run').execute({ bogus: 1 }, {}), /不支持的参数/);
  await assert.rejects(() => byName.get('wx_groups_set').execute({}, {}), /缺少参数：rooms/);
  await assert.rejects(() => byName.get('wx_brief_run').execute({ daysBack: 1.5 }, {}), /类型错误/);
  await assert.rejects(() => byName.get('wx_brief_run').execute({ daysBack: 9 }, {}), /0 到 3/);
  await assert.rejects(() => byName.get('wx_groups_list').execute({ platform: 'telegram' }, {}), /取值不在允许范围/);
  await assert.rejects(() => byName.get('wx_groups_set').execute({ rooms: [] }, {}), /1 到 100/);
  await assert.rejects(() => byName.get('wx_report_read').execute({ date: '2026/11/28' }, {}), /YYYY-MM-DD/);
  await assert.rejects(() => byName.get('wx_report_read').execute({}, {}), /需要 file 或 date/);
  await assert.rejects(() => byName.get('wx_report_list').execute({ limit: 999 }, {}), /1 到 200/);
});

test('转发参数到服务层', async () => {
  const ran = await byName.get('wx_brief_run').execute({ platform: 'qq', daysBack: 2 }, {});
  assert.equal(ran.result.platform, 'qq');
  assert.equal(ran.result.run.days, 2);
  const listed = await byName.get('wx_report_list').execute({ limit: 10 }, {});
  assert.equal(listed.result.total, 1);
  assert.equal(listed.result.reports[0].limit, 10);
  const runs = await byName.get('wx_runs').execute({ limit: 1 }, {});
  assert.equal(runs.result.runs.length, 1);
});
