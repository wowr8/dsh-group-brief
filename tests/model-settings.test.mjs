import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NativeModelSettings } from '../native-model-settings.mjs';
import { resolveRuntimePaths } from '../runtime-paths.mjs';
import { WechatBriefService } from '../service.mjs';

const tmpDir = () => {
  const base = fileURLToPath(new URL('../.tmp', import.meta.url));
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, 'model-'));
};

const fakeLlm = (models = [{ provider: 'magpie', id: 'group', name: 'Group' }]) => ({
  calls: { providers: 0, models: 0, resolve: 0 },
  listProviders() { this.calls.providers += 1; return [{ id: 'magpie', name: 'Magpie' }]; },
  async listModels(provider) { this.calls.models += 1; return models.filter(item => item.provider === provider); },
  async resolveModelInfo() { this.calls.resolve += 1; return { provider: 'magpie', model: 'group' }; },
});

test('模型目录按提供商读取并缓存', async () => {
  const dir = tmpDir();
  const llm = fakeLlm();
  const settings = new NativeModelSettings({ stateDir: dir, llm, now: () => 1_000 });
  const first = await settings.catalog();
  assert.equal(first.providers.length, 1);
  assert.equal(first.models[0].id, 'group');
  assert.equal(first.configured, false);
  await settings.catalog();
  assert.equal(llm.calls.models, 1, '第二次走缓存');
  await settings.catalog({ force: true });
  assert.equal(llm.calls.models, 2);
});

test('保存模型只接受目录里的提供商和型号', async () => {
  const dir = tmpDir();
  const llm = fakeLlm();
  const settings = new NativeModelSettings({ stateDir: dir, llm });
  await assert.rejects(() => settings.configure({ provider: 'other', model: 'x' }, { explicit: true }), /提供商尚未在 DSH 配置/);
  await assert.rejects(() => settings.configure({ provider: 'magpie', model: 'nope' }, { explicit: true }), /不在 DSH 可用目录/);
  await assert.rejects(() => settings.configure({ provider: 'magpie', model: 'group', extra: 1 }, { explicit: true }), /请从 DSH 已配置提供商中选择模型/);
  const saved = await settings.configure({ provider: 'magpie', model: 'group' }, { explicit: true });
  assert.equal(saved.configured, true);
  assert.equal(saved.provider, 'magpie');
  assert.equal(llm.calls.resolve, 1);
  const reread = new NativeModelSettings({ stateDir: dir, llm });
  assert.equal(reread.state().model, 'group');
});

test('服务优先用设置页选的模型，没有设置时回落到会话记录的模型', async () => {
  const dir = tmpDir();
  const paths = resolveRuntimePaths({ env: { WECHAT_BRIEF_STATE_DIR: dir }, home: dir });
  fs.mkdirSync(paths.stateDir, { recursive: true });
  fs.writeFileSync(paths.modelRouteFile, JSON.stringify({ provider: 'session-provider', model: 'session-model', sessionId: 's-1', at: '2026-11-29T00:00:00.000Z' }));
  const llm = fakeLlm();
  const service = new WechatBriefService({ paths, summarize: null, modelSettings: new NativeModelSettings({ stateDir: paths.stateDir, llm }) });
  assert.deepEqual(service.modelRoute(), { provider: 'session-provider', model: 'session-model', sessionId: 's-1', at: '2026-11-29T00:00:00.000Z' });
  await service.modelConfigure({ provider: 'magpie', model: 'group' });
  const route = service.modelRoute();
  assert.equal(route.provider, 'magpie');
  assert.equal(route.model, 'group');
  assert.equal(route.sessionId, 's-1');
  assert.equal(route.source, 'settings');
  assert.equal(service.state().model.configured, true);
});
