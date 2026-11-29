import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

function loadClient() {
  let mod;
  const window = {
    __ModuleLoader__: { load: ({ factory }) => { mod = factory(spec => {
      if (spec === 'react') return { createElement: () => null, useEffect: () => {}, useRef: value => ({ current: value }), useState: value => [value, () => {}] };
      return { Button: 'button', Input: 'input' };
    }); } },
  };
  new Function('window', source)(window);
  return mod;
}

function fakeGlobals() {
  const calls = [];
  const globals = {
    location: { protocol: 'http:', hostname: '127.0.0.1' },
    fetch: async (url, options = {}) => {
      calls.push({ url, method: options.method || 'GET', headers: options.headers || {}, body: options.body });
      if (url.endsWith('/state')) return { ok: true, status: 200, json: async () => ({ token: 'tk', settings: { version: 3 }, status: {} }) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  };
  return { globals, calls };
}

test('模型接口在客户端白名单里，其他路由被拦住', async () => {
  const mod = loadClient();
  const { globals, calls } = fakeGlobals();
  const transport = mod.createSettingsTransport(globals);
  await transport.request('/state');
  await transport.request('/models');
  await transport.request('/models?refresh=1');
  await transport.request('/models/configure', { provider: 'magpie', model: 'group' });
  await transport.request('/reports/list?platform=wechat');
  await transport.request('/reports/read?file=x.md');
  assert.deepEqual(calls.map(item => item.url.replace('/api/wechat-brief', '')), ['/state', '/models', '/models?refresh=1', '/models/configure', '/reports/list?platform=wechat', '/reports/read?file=x.md']);
  const write = calls.find(item => item.url.endsWith('/models/configure'));
  assert.equal(write.method, 'POST');
  assert.equal(write.headers['x-wechat-brief-token'], 'tk');
  await assert.rejects(() => transport.request('/evil'), /只允许本插件的设置接口/);
});
