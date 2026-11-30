import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersion, clientVersionCheck, SUPPORTED_CLIENTS, parseVersion } from '../collector/versions.mjs';

test('版本号解析与比较支持四段和带后缀', () => {
  assert.deepEqual(parseVersion('4.2.1.8'), [4, 2, 1, 8]);
  assert.equal(compareVersion('4.2.1.8', '4.2.99.999'), -1);
  assert.equal(compareVersion('9.9.37.54395-add8ace5', '9.9.37.54395'), 0);
  assert.equal(compareVersion('10.0', '9.9.99.99999'), 1);
});

test('本机常见版本落在已测试范围内', () => {
  const wx = clientVersionCheck('wechat', '4.2.1.8', SUPPORTED_CLIENTS.wechat);
  const qq = clientVersionCheck('qq', '9.9.37.54395', SUPPORTED_CLIENTS.qq);
  assert.equal(wx.ok, true);
  assert.match(wx.detail, /本机 4\.2\.1\.8/);
  assert.equal(qq.ok, true);
  assert.match(qq.detail, /本机 9\.9\.37\.54395/);
});

test('高于已测试上限或读不到版本时不算通过', () => {
  const high = clientVersionCheck('wechat', '5.0.0', SUPPORTED_CLIENTS.wechat);
  assert.equal(high.ok, false);
  assert.match(high.detail, /高于已测试上限/);
  const none = clientVersionCheck('qq', '', SUPPORTED_CLIENTS.qq);
  assert.equal(none.ok, false);
  assert.equal(none.level, 'warn');
});
