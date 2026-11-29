import test from 'node:test';
import assert from 'node:assert/strict';
import { WechatBriefService } from '../service.mjs';

function makeService(store) {
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { settingsFile: 'memory://settings', groupsFile: 'memory://groups' };
  svc.loadJson = (file, fallback) => (file === 'memory://settings' ? structuredClone(store.settings) : structuredClone(store.groups ?? fallback));
  return svc;
}

test('旧 groups.json 白名单会迁移进 wechat.groups', () => {
  const svc = makeService({
    settings: null,
    groups: { rooms: [{ username: '57900993951@chatroom', name: 'BanG Dream!' }, { username: '58290221752@chatroom', name: '泉州五中' }, { username: '57900993951@chatroom', name: '重复' }] },
  });
  const settings = svc.loadSettings();
  assert.deepEqual(settings.wechat.groups, ['57900993951@chatroom', '58290221752@chatroom']);
  assert.equal(settings.wechat.enabled, true);
});

test('已经配过 wechat.groups 时不被旧白名单覆盖', () => {
  const svc = makeService({
    settings: { version: 3, wechat: { groups: ['a@chatroom'] } },
    groups: { rooms: [{ username: 'b@chatroom' }] },
  });
  assert.deepEqual(svc.loadSettings().wechat.groups, ['a@chatroom']);
});

test('没有旧白名单时保持空数组', () => {
  const svc = makeService({ settings: null, groups: null });
  assert.deepEqual(svc.loadSettings().wechat.groups, []);
});
