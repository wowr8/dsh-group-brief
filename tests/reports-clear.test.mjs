import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WechatBriefService } from '../service.mjs';

function makeService(settings) {
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { settingsFile: 'memory://settings', groupsFile: 'memory://groups' };
  svc.loadJson = (file, fallback) => (file === 'memory://settings' ? structuredClone(settings ?? {}) : structuredClone(fallback));
  svc.writeJson = (file, value) => value;
  return svc;
}

test('默认设置：保留 7 天、只采文本、去重 60 秒', () => {
  const svc = makeService({ version: 4 });
  const settings = svc.loadSettings();
  assert.equal(settings.advanced.retentionDays.wechat, 7);
  assert.equal(settings.advanced.retentionDays.qq, 7);
  for (const platform of ['wechat', 'qq']) {
    assert.deepEqual(settings[platform].types, { text: true, image: false, sticker: false, link: false });
    assert.equal(settings[platform].dedupeSeconds, 60);
    assert.equal(settings[platform].repeatFilter, true);
  }
});

test('旧版设置（v3）升级后按新默认：只采文本、保留 7 天、旧快照作废', () => {
  const svc = makeService({
    version: 3,
    wechat: { enabled: true, groups: ['a@chatroom'], types: { text: true, image: true, sticker: true, voice: true, file: true, link: true, miniapp: true }, dedupeMinutes: 30, mode: 'mention', myNickname: '我', include: ['x'], allowSenders: [] },
    schedule: { wechat: { enabled: true, windows: [{ start: '09:00', end: '12:00' }], rules: { mode: 'mention', include: ['x'], at: '2026-11-01T00:00:00.000Z' } } },
    advanced: { retentionDays: { wechat: 30, qq: 30 } },
  });
  const settings = svc.loadSettings();
  assert.deepEqual(settings.wechat.types, { text: true, image: false, sticker: false, link: false });
  assert.equal(settings.wechat.dedupeSeconds, 60);
  assert.equal(settings.advanced.retentionDays.wechat, 7);
  assert.equal(settings.schedule.wechat.rules, null);
  assert.deepEqual(settings.wechat.groups, ['a@chatroom']);
});

test('清除报告：只清指定平台，保留 reports 目录，返回文件数与字节', () => {
  const base = new URL('../.tmp', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(path.join(base, 'clear-'));
  const accountsDir = path.join(root, 'accounts');
  const wxDay = path.join(accountsDir, 'wxid_demo', 'reports', '2026-11-29');
  const wxDay2 = path.join(accountsDir, 'wxid_demo', 'reports', '2026-11-28');
  const qqDay = path.join(accountsDir, '505102574', 'reports', '2026-11-29');
  for (const dir of [wxDay, wxDay2, qqDay]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(wxDay, 'a.md'), '# 一');
  writeFileSync(path.join(wxDay, 'a.png'), 'PNG');
  writeFileSync(path.join(wxDay2, 'b.md'), '# 二');
  writeFileSync(path.join(qqDay, 'q.md'), '# QQ');

  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { accountsDir };

  const wx = svc.clearReports({ platform: 'wechat' });
  assert.equal(wx.ok, true);
  assert.equal(wx.platform, 'wechat');
  assert.equal(wx.files, 3);
  assert.ok(wx.bytes > 0);
  assert.ok(existsSync(path.join(accountsDir, 'wxid_demo', 'reports')), 'reports 目录应保留');
  assert.equal(existsSync(path.join(wxDay, 'a.md')), false);
  assert.equal(existsSync(path.join(qqDay, 'q.md')), true, 'QQ 报告不受影响');

  const qq = svc.clearReports({ platform: 'qq' });
  assert.equal(qq.files, 1);
  assert.equal(existsSync(path.join(qqDay, 'q.md')), false);

  const none = svc.clearReports({ platform: 'wechat' });
  assert.equal(none.files, 0);
  assert.throws(() => svc.clearReports({ platform: 'both' }), /平台参数不对/);
  assert.throws(() => svc.clearReports({}), /平台参数不对/);
});
