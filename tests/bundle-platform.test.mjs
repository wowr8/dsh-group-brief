import test from 'node:test';
import assert from 'node:assert/strict';
import { WechatBriefService } from '../service.mjs';

function makeService(settings) {
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { settingsFile: 'memory://settings', groupsFile: 'memory://groups' };
  svc.loadJson = (file, fallback) => (file === 'memory://settings' ? structuredClone(settings ?? {}) : structuredClone(fallback));
  svc.writeJson = (file, value) => value;
  return svc;
}

test('合并网页按平台独立：改一个不影响另一个', () => {
  const svc = makeService({ version: 4, wechat: { enabled: false }, qq: { enabled: false } });
  const next = svc.saveSettings({ wechat: { bundleHtml: false } });
  assert.equal(next.wechat.bundleHtml, false);
  assert.equal(next.qq.bundleHtml, true);
  assert.equal('bundleHtml' in next.base, false, 'base 里不再存合并开关');
});

test('老设置 base.bundleHtml 读完作为两个平台的初始值', () => {
  const off = makeService({ version: 4, base: { bundleHtml: false } }).loadSettings();
  assert.equal(off.wechat.bundleHtml, false);
  assert.equal(off.qq.bundleHtml, false);
  const oneOff = makeService({ version: 4, base: { bundleHtml: false }, qq: { bundleHtml: true } }).loadSettings();
  assert.equal(oneOff.wechat.bundleHtml, false);
  assert.equal(oneOff.qq.bundleHtml, true, '平台自己的值优先');
});

test('设置保存后重读，两个平台的合并开关都保留', () => {
  const store = { settings: { version: 4, wechat: { enabled: false }, qq: { enabled: false } } };
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { settingsFile: 'memory://settings', groupsFile: 'memory://groups' };
  svc.loadJson = (file, fallback) => (file === 'memory://settings' ? structuredClone(store.settings) : structuredClone(fallback));
  svc.writeJson = (file, value) => { store.settings = structuredClone(value); return value; };
  svc.saveSettings({ wechat: { bundleHtml: false }, qq: { bundleHtml: true } });
  const reloaded = svc.loadSettings();
  assert.equal(reloaded.wechat.bundleHtml, false);
  assert.equal(reloaded.qq.bundleHtml, true);
});
