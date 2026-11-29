import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WechatBriefService } from '../service.mjs';

const settingsOf = (bundleHtml) => ({ base: { formats: ['png'] }, wechat: { bundleHtml }, qq: { bundleHtml: true } });

function serviceWith(settings) {
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { settingsFile: 'memory://settings', runsFile: 'memory://runs' };
  svc.loadJson = (file, fallback) => (file === 'memory://settings' ? structuredClone(settings) : structuredClone(fallback));
  svc.writeJson = () => {};
  return svc;
}

test('多群：合并开关关闭时各群分开投，不生成网页', () => {
  const settings = settingsOf(false);
  const filesAll = [
    { ext: 'png', file: 'a.png' },
    { ext: 'png', file: 'b.png' },
  ];
  const list = serviceWith(settings).attachmentsFor({ docs: [{}, {}], filesAll, settings, platform: 'wechat' });
  assert.deepEqual(list.map(x => x.file), ['a.png', 'b.png']);
});

test('多群：合并开关打开时投汇总网页+一张图预览', () => {
  const settings = settingsOf(true);
  const filesAll = [
    { ext: 'png', file: 'a.png' },
    { ext: 'html', file: 'a.html' },
    { ext: 'png', file: 'b.png' },
    { ext: 'html', file: 'bundle.html', bundle: true },
  ];
  const list = serviceWith(settings).attachmentsFor({ docs: [{}, {}], filesAll, settings, platform: 'wechat' });
  assert.deepEqual(list.map(x => x.file), ['bundle.html', 'a.png']);
});

test('单群：仍按勾选格式只附该群文件', () => {
  const settings = settingsOf(true);
  const filesAll = [{ ext: 'png', file: 'a.png' }, { ext: 'md', file: 'a.md' }];
  const list = serviceWith(settings).attachmentsFor({ docs: [{}], filesAll, settings, platform: 'wechat' });
  assert.deepEqual(list.map(x => x.file), ['a.png']);
});

test('runs.json 并发写：两条记录都保留且锁文件释放', async () => {
  const dir = path.join(import.meta.dirname, '.tmp-runs-lock');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { runsFile: path.join(dir, 'runs.json') };
  svc.ctx = null;
  await Promise.all([
    svc.recordRun({ id: 'a', at: '2026-11-29T01:00:00.000Z' }),
    svc.recordRun({ id: 'b', at: '2026-11-29T02:00:00.000Z' }),
  ]);
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'runs.json'), 'utf8'));
  assert.deepEqual(raw.runs.map(r => r.id).sort(), ['a', 'b']);
  assert.equal(fs.existsSync(path.join(dir, 'runs.json.lock')), false, '锁文件应已释放');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('清除显示只隐藏旧记录，runs.json 保留全部', async () => {
  const dir = path.join(import.meta.dirname, '.tmp-runs-view');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const svc = Object.create(WechatBriefService.prototype);
  svc.paths = { runsFile: path.join(dir, 'runs.json'), stateDir: dir };
  svc.ctx = null;
  await svc.recordRun({ id: 'a', at: '2026-11-27T01:00:00.000Z' });
  await svc.recordRun({ id: 'b', at: '2026-11-29T01:00:00.000Z' });
  svc.writeJson(path.join(dir, 'runs-cleared.json'), { at: '2026-11-28T12:00:00.000Z' });
  assert.deepEqual(svc.runs().map(r => r.id), ['b']);
  assert.deepEqual(svc.runs({ all: true }).map(r => r.id), ['b', 'a']);
  svc.clearRunsView();
  assert.deepEqual(svc.runs(), []);
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'runs.json'), 'utf8'));
  assert.equal(raw.runs.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});
