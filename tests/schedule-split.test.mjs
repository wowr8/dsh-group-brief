import test from 'node:test';
import assert from 'node:assert/strict';
import { WechatBriefService } from '../service.mjs';

function makeService(settings, saved) {
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { settingsFile: 'memory://settings', groupsFile: 'memory://groups' };
  svc.loadJson = (file, fallback) => (file === 'memory://settings' ? structuredClone(settings) : structuredClone(fallback));
  svc.writeJson = (file, value) => { saved.push(structuredClone(value)); return value; };
  return svc;
}

test('消息类型逐步开启不会被重置：默认只采文本', () => {
  const saved = [];
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { settingsFile: 'memory://settings', groupsFile: 'memory://groups' };
  svc.loadJson = (file, fallback) => file === 'memory://settings'
    ? structuredClone(saved.length ? saved[saved.length - 1] : { version: 4 })
    : structuredClone(fallback);
  svc.writeJson = (file, value) => { saved.push(structuredClone(value)); return value; };
  const first = svc.saveSettings({ qq: { types: { image: true } } });
  assert.deepEqual(first.qq.types, { text: true, image: true, sticker: false, link: false });
  const next = svc.saveSettings({ qq: { types: { link: true } } });
  assert.deepEqual(next.qq.types, { text: true, image: true, sticker: false, link: true });
  const again = svc.saveSettings({ qq: { dedupeSeconds: 90 } });
  assert.deepEqual(again.qq.types, { text: true, image: true, sticker: false, link: true });
  assert.equal(again.qq.dedupeSeconds, 90);
  assert.deepEqual(saved[0].base.accountNames, {});
});

test('自动汇总的群和采集群列表互不影响', () => {
  const saved = [];
  const svc = makeService({ version: 4, wechat: { groups: ['a@chatroom', 'b@chatroom'] }, schedule: { wechat: { groups: ['a@chatroom', 'b@chatroom'] } } }, saved);
  const next = svc.saveSettings({ wechat: { groups: ['a@chatroom'] } });
  assert.deepEqual(next.wechat.groups, ['a@chatroom']);
  assert.deepEqual(next.schedule.wechat.groups, ['a@chatroom', 'b@chatroom']);
  const svc2 = makeService({ version: 4, wechat: { groups: ['a@chatroom'] }, schedule: { wechat: { groups: ['c@chatroom'] } } }, []);
  const onlySchedule = svc2.saveSettings({ schedule: { wechat: { groups: ['c@chatroom'] } } });
  assert.deepEqual(onlySchedule.wechat.groups, ['a@chatroom']);
  assert.deepEqual(onlySchedule.schedule.wechat.groups, ['c@chatroom']);
});

test('账号备注名：新增、改值、空值删除', () => {
  const saved = [];
  const svc = makeService({ version: 3 }, saved);
  const first = svc.saveSettings({ base: { accountNames: { wxid_aaa: '大号', 505102574: '小Q' } } });
  assert.deepEqual(first.base.accountNames, { wxid_aaa: '大号', 505102574: '小Q' });
  const second = svc.saveSettings({ base: { accountNames: { wxid_aaa: '主号', 505102574: '' } } });
  assert.deepEqual(second.base.accountNames, { wxid_aaa: '主号' });
  assert.throws(() => svc.saveSettings({ base: { accountNames: 'bad' } }), /账号备注格式不对/);
});

test('旧扁平 schedule 迁移进两个平台，输出会话挪到 base', () => {
  const svc = makeService({
    version: 3,
    global: { enabled: true },
    base: { account: { wechat: '', qq: '' }, formats: ['png', 'html', 'md'], bundleHtml: true },
    schedule: { enabled: true, windows: [{ start: '08:00', end: '10:00' }], weekendSkip: true, sessionId: 'sess-1', groups: { wechat: ['a@chatroom'], qq: ['b@chatroom'] } },
  });
  const s = svc.loadSettings();
  assert.equal(s.schedule.wechat.enabled, true);
  assert.equal(s.schedule.qq.enabled, true);
  assert.deepEqual(s.schedule.wechat.windows, [{ start: '08:00', end: '10:00' }]);
  assert.deepEqual(s.schedule.qq.groups, ['b@chatroom']);
  assert.equal(s.base.outputSession, 'sess-1');
  assert.equal(s.schedule.sessionId, undefined);
});

test('新结构读进来保持平台独立', () => {
  const svc = makeService({
    version: 3,
    schedule: {
      wechat: { enabled: true, windows: [{ start: '07:00', end: '09:00' }], weekendSkip: false, groups: [] },
      qq: { enabled: false, windows: [{ start: '20:00', end: '22:00' }], weekendSkip: true, groups: ['c@chatroom'] },
    },
  });
  const s = svc.loadSettings();
  assert.equal(s.schedule.wechat.enabled, true);
  assert.equal(s.schedule.qq.enabled, false);
  assert.deepEqual(s.schedule.qq.windows, [{ start: '20:00', end: '22:00' }]);
  assert.equal(s.schedule.qq.weekendSkip, true);
});

test('saveSettings 只改单个平台，互不干扰', () => {
  const saved = [];
  const svc = makeService({
    version: 3,
    schedule: {
      wechat: { enabled: false, windows: [{ start: '09:00', end: '12:00' }], weekendSkip: false, groups: [] },
      qq: { enabled: true, windows: [{ start: '20:00', end: '22:00' }], weekendSkip: false, groups: ['c@chatroom'] },
    },
  }, saved);
  const next = svc.saveSettings({ schedule: { wechat: { enabled: true, windows: [{ start: '06:00', end: '08:00' }] } } });
  assert.equal(next.schedule.wechat.enabled, true);
  assert.deepEqual(next.schedule.wechat.windows, [{ start: '06:00', end: '08:00' }]);
  assert.equal(next.schedule.qq.enabled, true, 'QQ 不应被影响');
  assert.deepEqual(next.schedule.qq.windows, [{ start: '20:00', end: '22:00' }]);
});

test('输出会话写在 base，旧扁平 sessionId 也兼容', () => {
  const saved = [];
  const svc = makeService({ version: 3 }, saved);
  const next = svc.saveSettings({ base: { outputSession: 'new-sess' } });
  assert.equal(next.base.outputSession, 'new-sess');
  const next2 = svc.saveSettings({ schedule: { sessionId: 'old-sess' } });
  assert.equal(next2.base.outputSession, 'old-sess');
});
