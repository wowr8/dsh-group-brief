import test from 'node:test';
import assert from 'node:assert/strict';
import { WechatBriefService } from '../service.mjs';

function makeService(initialRuns = [], initialSchedule = {}) {
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { runsFile: 'memory://runs', scheduleStateFile: 'memory://schedule' };
  let runsStore = { runs: structuredClone(initialRuns) };
  let scheduleStore = structuredClone(initialSchedule);
  svc.loadJson = (file) => structuredClone(file === 'memory://runs' ? runsStore : scheduleStore);
  svc.writeJson = (file, value) => {
    if (file === 'memory://runs') runsStore = structuredClone(value);
    else scheduleStore = structuredClone(value);
  };
  return { svc, runs: () => structuredClone(runsStore.runs), schedule: () => structuredClone(scheduleStore) };
}

test('recordRun 追加并保留已有运行记录', async () => {
  const { svc, runs } = makeService([{ id: 'old', at: '2026-11-27T01:00:00.000Z', result: 'ok' }]);
  await svc.recordRun({ id: 'new', at: '2026-11-28T01:00:00.000Z', result: 'fail', error: '模型失败' });
  assert.equal(runs().length, 2);
  const list = svc.runs();
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 'new');
  assert.equal(list[1].id, 'old');
});

test('markScheduleKey 记录每段时间的结果且不清掉其它段', () => {
  const { svc, schedule } = makeService([], { runs: { '2026-11-28 09:00': { at: 'x', ok: true } } });
  svc.markScheduleKey('2026-11-28 18:00', { ok: false, error: '投递失败' });
  const state = schedule();
  assert.equal(state.runs['2026-11-28 09:00'].ok, true);
  assert.equal(state.runs['2026-11-28 18:00'].ok, false);
  assert.equal(state.runs['2026-11-28 18:00'].error, '投递失败');
});

test('损坏/缺失的运行记录退回空列表', () => {
  const { svc } = makeService();
  assert.deepEqual(svc.runs(), []);
  assert.deepEqual(svc.scheduleState().runs, {});
});
