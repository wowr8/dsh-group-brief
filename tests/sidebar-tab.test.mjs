import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

function loadBundle() {
  let mod;
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect() {},
    useRef: value => ({ current: value }),
    useState: value => [value, () => {}],
  };
  const requireStub = id => {
    if (id === 'react') return react;
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return { Button: 'button', Input: 'input' };
    throw new Error('unknown module ' + id);
  };
  const win = { __ModuleLoader__: { load: ({ factory }) => { mod = factory(requireStub); } } };
  new Function('window', source)(win);
  return mod;
}

function makeCtx(betterSidebar) {
  const sections = [];
  const tabs = [];
  const ctx = {
    get: name => (name === 'betterSidebar' ? betterSidebar : null),
    effect: fn => { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {}; },
    slots: {
      inject: (name, register) => sections.push({ name, register }),
      register: (meta) => meta,
    },
  };
  return { ctx, sections, tabs, sidebar: betterSidebar };
}

test('设置只注册一次 settings.section，不会在别处出现设置入口', () => {
  const mod = loadBundle();
  const { ctx, sections } = makeCtx({ registerTab: tab => { return () => {}; } });
  mod.apply(ctx);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].name, 'settings.section');
  const meta = sections[0].register();
  assert.equal(meta.id, 'wechat-group-brief');
  assert.equal(meta.order, 17);
});

test('装有 betterSidebar 时注册只读汇报页签', () => {
  const mod = loadBundle();
  const tabs = [];
  const { ctx } = makeCtx({ registerTab: tab => { tabs.push(tab); return () => {}; } });
  mod.apply(ctx);
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0].id, 'wechat-brief:reports');
  assert.equal(tabs[0].single, true);
  assert.equal(tabs[0].order, 60);
  assert.equal(typeof tabs[0].component, 'function');
  assert.equal(typeof tabs[0].title(), 'string');
});

test('没有 betterSidebar 时不报错、也不注册页签', () => {
  const mod = loadBundle();
  const { ctx, sections } = makeCtx(null);
  assert.doesNotThrow(() => mod.apply(ctx));
  assert.equal(sections.length, 1);
});
