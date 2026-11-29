import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WechatBriefService } from '../service.mjs';

function makeService(store) {
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { settingsFile: 'memory://settings', groupsFile: 'memory://groups' };
  svc.loadJson = (file, fallback) => (file === 'memory://settings' ? structuredClone(store.settings) : structuredClone(fallback));
  svc.writeJson = (file, value) => { store.settings = structuredClone(value); return value; };
  return svc;
}


test('保存自动汇总时记下过滤规则快照，之后改过滤规则不影响快照', () => {
  const store = {
    settings: {
      version: 4,
      wechat: { enabled: true, groups: ['a@chatroom'], exclude: ['广告'], blockSenders: ['广告号'], types: { text: true, image: false }, dedupeSeconds: 45 },
      qq: { enabled: false, groups: [], exclude: [] },
    },
  };
  const svc = makeService(store);
  const first = svc.saveSettings({ schedule: { wechat: { enabled: true } } });
  assert.ok(first.schedule.wechat.rules, '应当生成快照');
  assert.deepEqual(first.schedule.wechat.rules.exclude, ['广告']);
  assert.deepEqual(first.schedule.wechat.rules.blockSenders, ['广告号']);
  assert.equal(first.schedule.wechat.rules.types.text, true);
  assert.equal(first.schedule.wechat.rules.types.image, false);
  assert.equal(first.schedule.wechat.rules.dedupeSeconds, 45);
  assert.ok(typeof first.schedule.wechat.rules.at === 'string');

  const second = svc.saveSettings({ wechat: { exclude: ['阳台'] } });
  assert.deepEqual(second.schedule.wechat.rules.exclude, ['广告'], '快照不跟实时修改');
  assert.deepEqual(second.wechat.exclude, ['阳台']);

  const third = svc.saveSettings({ schedule: { wechat: { snapshot: true } } });
  assert.deepEqual(third.schedule.wechat.rules.exclude, ['阳台'], '显式刷新快照');
});

test('快照在重新读设置后仍然保留', () => {
  const store = {
    settings: {
      version: 4,
      schedule: { wechat: { enabled: true, windows: [{ start: '09:00', end: '12:00' }], rules: { types: { text: true, image: false }, repeatFilter: true, dedupeSeconds: 30, exclude: ['a'], blockSenders: ['b'], at: '2026-11-29T04:00:00.000Z' } } },
      wechat: { enabled: true, groups: ['g'] },
    },
  };
  const svc = makeService(store);
  const settings = svc.loadSettings();
  assert.equal(settings.schedule.wechat.rules.types.image, false);
  assert.deepEqual(settings.schedule.wechat.rules.exclude, ['a']);
  assert.deepEqual(settings.schedule.wechat.rules.blockSenders, ['b']);
  assert.equal(settings.schedule.wechat.rules.dedupeSeconds, 30);
  assert.equal(settings.schedule.wechat.rules.at, '2026-11-29T04:00:00.000Z');
});

test('reportsList 按平台过滤并带日期/群名/大小，reportRead 只认列表里的文件', () => {
  const base = new URL('../.tmp', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(path.join(base, 'reports-'));
  const accountsDir = path.join(root, 'accounts');
  const wxDir = path.join(accountsDir, 'wxid_demo', 'reports', '2026-11-29');
  const qqDir = path.join(accountsDir, '505102574', 'reports', '2026-11-29');
  mkdirSync(wxDir, { recursive: true });
  mkdirSync(qqDir, { recursive: true });
  const wxFile = path.join(wxDir, '2026-11-29_1015_老家.md');
  writeFileSync(wxFile, '# 汇报\n内容');
  writeFileSync(path.join(wxDir, '2026-11-29_1015_老家.png'), 'PNG');
  writeFileSync(path.join(qqDir, '2026-11-29_1016_魔兽世界.md'), '# QQ 汇报');

  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { accountsDir };

  const wechat = svc.reportsList({ platform: 'wechat' });
  assert.equal(wechat.length, 2);
  assert.ok(wechat.every(item => item.platform === 'wechat'));
  const md = wechat.find(item => item.ext === 'md');
  assert.equal(md.date, '2026-11-29');
  assert.equal(md.name, '老家');
  assert.ok(md.bytes > 0);

  const qq = svc.reportsList({ platform: 'qq' });
  assert.equal(qq.length, 1);
  assert.equal(qq[0].name, '魔兽世界');

  const read = svc.reportRead({ file: wxFile });
  assert.equal(read.ok, true);
  assert.match(read.text, /汇报/);

  const outside = svc.reportRead({ file: path.join(root, 'secret.txt') });
  assert.equal(outside.ok, false);

  const png = svc.reportRead({ file: path.join(wxDir, '2026-11-29_1015_老家.png') });
  assert.equal(png.ok, true);
  assert.ok(png.note);

  const byDate = svc.reportRead({ date: '2026-11-29', platform: 'qq' });
  assert.equal(byDate.ok, true);
  assert.match(byDate.text, /QQ 汇报/);
});
