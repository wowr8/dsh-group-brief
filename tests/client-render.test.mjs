import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

const fakeState = {
  settings: {
    version: 4,
    global: { enabled: true },
    base: { account: { wechat: 'wxid_demo', qq: '' }, formats: ['png', 'html', 'md'], bundleHtml: true, outputSession: '' },
    schedule: {
      wechat: { enabled: true, windows: [{ start: '09:00', end: '12:00' }, { start: '18:00', end: '21:00' }], weekendSkip: true, groups: ['a@chatroom'] },
      qq: { enabled: false, windows: [{ start: '09:00', end: '12:00' }], weekendSkip: false, groups: [] },
    },
    wechat: {
      enabled: true, groups: ['a@chatroom'],
      exclude: ['广告'], blockSenders: [],
      types: { text: true, image: false, sticker: true, link: false },
      repeatFilter: true, dedupeSeconds: 30,
    },
    qq: {
      enabled: false, groups: [], exclude: [], blockSenders: [],
      types: { text: true, image: false, sticker: false, link: false },
      repeatFilter: true, dedupeSeconds: 0,
    },
    advanced: { retentionDays: { wechat: 7, qq: 7 } },
  },
  status: {
    now: { day: '2026-11-28', time: '23:30' },
    accounts: { wechat: [{ id: 'wxid_demo', mtime: 1 }], qq: [{ id: '505102574', mtime: 1 }] },
    keys: { files: 20, candidates: 23, qqAccounts: 0 },
    whitelist: ['a@chatroom'],
    watermark: {},
    runs: [{ id: 'r1', at: '2026-11-28T15:00:00.000Z', trigger: 'manual', platform: 'wechat', result: 'fail', error: '投递失败', groups: [], failedGroups: ['a@chatroom'] }],
    lastRun: { at: '2026-11-28T15:00:00.000Z', result: 'fail' },
    schedule: { runs: {}, last: null },
    paths: { stateDir: 'state', keysFile: 'keys.json', reportsDir: 'reports' },
    delivery: { ok: false, detail: '还没有记录会话' },
    lastScan: null,
  },
};

function loadBundle(seeds) {
  let mod;
  let index = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useEffect() {},
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useRef: value => ({ current: value }),
    useState: value => {
      const seed = index < seeds.length ? seeds[index] : undefined;
      index += 1;
      return [seed === undefined ? (typeof value === 'function' ? value() : value) : seed, () => {}];
    },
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

function collect(node, texts, depth = 0) {
  if (depth > 40 || node === null || node === undefined || node === false) return;
  if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return; }
  if (Array.isArray(node)) { for (const child of node) collect(child, texts, depth + 1); return; }
  if (typeof node !== 'object') return;
  for (const value of Object.values(node.props || {})) if (typeof value === 'string') texts.push(value);
  if (typeof node.type === 'function') { collect(node.type({ ...(node.props || {}), children: node.children }, null), texts, depth + 1); return; }
  if (node.children) collect(node.children, texts, depth + 1);
}

const TABS = ['基础', '微信', 'QQ', '高级', '汇报日志'];

for (const tab of TABS) {
  test('设置页「' + tab + '」能渲染', () => {
    const mod = loadBundle([fakeState, true, '', '', tab, {}, { wechat: '', qq: '' }, null, null, false, 'wechat', '0', '']);
    const texts = [];
    assert.doesNotThrow(() => collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts));
    for (const label of TABS) assert.ok(texts.includes(label), '缺少标签 ' + label);
    assert.ok(texts.some(t => t.includes('群消息助手')), '缺少标题');
    assert.ok(!texts.includes('调度'), '不应该再有「调度」标签');
  });
}

test('汇报日志显示报告目录而不是历史正文', () => {
  const state = { ...fakeState, status: { ...fakeState.status, reports: [
    { platform: 'wechat', account: 'wxid_demo', dir: 'C:\\data\\wxid_demo\\reports' },
    { platform: 'qq', account: '505102574', dir: 'C:\\data\\505102574\\reports' },
  ] } };
  const mod = loadBundle([state, true, '', '', '汇报日志', {}, { wechat: '', qq: '' }, null, null, false, 'wechat', '0', '']);
  const texts = [];
  collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts);
  assert.ok(texts.includes('报告文件位置'), '缺少报告文件位置卡');
  assert.ok(texts.includes('微信报告目录'), '缺少微信目录框');
  assert.ok(texts.includes('QQ报告目录'), '缺少 QQ 目录框');
  assert.ok(texts.some(t => t.includes('wxid_demo')), '没显示微信目录路径');
  assert.ok(texts.some(t => t.includes('复制路径')), '缺少复制按钮');
  assert.ok(!texts.includes('微信汇报'), '不应再列历史汇报');
});

test('设置页在没有任何状态时只显示核实中的提示', () => {
  const mod = loadBundle([]);
  const texts = [];
  collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts);
  assert.ok(texts.some(t => t.includes('正在核实插件状态')));
});

test('侧栏组件能渲染且不抛错', () => {
  const mod = loadBundle([]);
  const texts = [];
  assert.doesNotThrow(() => collect(mod.BriefSidebar({ rpc: { call: async () => ({}) } }), texts));
  assert.ok(texts.some(t => t.includes('微信')));
});

const pageSeeds = (tab, extra) => [fakeState, true, '', '', tab, {}, { wechat: '', qq: '' }, null, null, false, 'wechat', '0', '', ...extra];

test('高级页有 DSH 模型卡并能显示已选模型', () => {
  const model = {
    providers: [{ id: 'magpie', name: 'Magpie' }],
    models: [{ provider: 'magpie', id: 'group', name: 'Group' }],
    configured: true, provider: 'magpie', model: 'group', catalogErrors: [], ready: true,
  };
  const mod = loadBundle(pageSeeds('高级', [model, { provider: 'magpie', model: 'group' }, []]));
  const texts = [];
  collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts);
  assert.ok(texts.includes('DSH 模型'), '缺少模型卡');
  assert.ok(texts.includes('模型提供商'), '缺少提供商选择');
  assert.ok(texts.includes('Magpie'), '缺少提供商选项');
  assert.ok(texts.includes('Group'), '缺少模型选项');
  assert.ok(texts.some(t => t.includes('当前使用：magpie / group')), '没有显示当前模型');
});


test('自检结果在卡片里逐项列出问题与处理办法', () => {
  const diag = { ok: false, total: 3, passed: 1, checks: [
    { name: '微信数据库', ok: true, level: 'ok', detail: '1 个账号 · 3 个库密钥', fix: '' },
    { name: 'QQ 库口令', ok: false, level: 'bad', detail: '账号 505102574 还没有口令', fix: '在 QQ 页点自动抓取口令。' },
    { name: '磁盘空间', ok: true, level: 'ok', detail: '可用 90 GB', fix: '' },
  ] };
  const seeds = pageSeeds('高级', []).slice(); seeds[8] = diag;
  const mod = loadBundle(seeds);
  const texts = [];
  collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts);
  assert.ok(texts.some(t => t.includes('通过 2 / 3 项 · 不通过 1 项')), '缺少通过/不通过统计');
  assert.ok(texts.some(t => t.includes('QQ 库口令')), '缺少问题项');
  assert.ok(texts.some(t => t.includes('微信数据库（通过：1 个账号 · 3 个库密钥）')), '通过项也要显示详情');
  assert.ok(texts.some(t => t.includes('处理：在 QQ 页点自动抓取口令。')), '缺少处理办法');
  assert.ok(!texts.includes('自检已完成。'), '不应在页头弹成功提示');
});

test('QQ 口令卡没有手动粘贴入口', () => {
  const mod = loadBundle(pageSeeds('QQ', []));
  const texts = [];
  collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts);
  assert.ok(texts.some(t => t.includes('自动抓取口令')), '缺少自动抓取按钮');
  assert.ok(!texts.some(t => t.includes('手动粘贴')), '不应再有手动粘贴');
});

test('基础页输出会话能列出 DSH 会话', () => {
  const state = { ...fakeState, status: { ...fakeState.status, workspace: 'E:\\work' } };
  const sessions = [
    { id: 's-1', title: '主会话', cwd: 'E:\\work', running: false, retainedBy: { mainView: 1 }, updatedAt: 3 },
    { id: 's-2', title: '别的会话', cwd: 'E:\\other', running: false, updatedAt: 2 },
    { id: 's-3', title: '归档会话', cwd: 'E:\\old', running: false, updatedAt: 1 },
  ];
  const seeds = [state, true, '', '', '基础', {}, { wechat: '', qq: '' }, null, null, false, 'wechat', '0', '', null, { provider: '', model: '' }, sessions];
  const mod = loadBundle(seeds);
  const texts = [];
  const service = { list: { getSnapshot: () => ({ byId: Object.fromEntries(sessions.map(item => [item.id, { ...item, displayTitle: item.title }])) }) } };
  const workspaces = { list: { getSnapshot: () => ({ archivedSessionIds: ['s-3'] }) } };
  collect(mod.SettingsPage({ rpc: { call: async () => ({}) }, ctx: { get: name => (name === 'sessions' ? service : name === 'workspaces' ? workspaces : undefined) } }), texts);
  assert.ok(texts.includes('输出会话'), '缺少输出会话');
  assert.ok(texts.includes('新增会话'), '缺少新增会话选项');
  assert.ok(!texts.some(t => t.includes('归档会话')), '归档会话不应出现在列表里');
  assert.ok(texts.some(t => t.includes('主会话')), '没列出会话');
  assert.ok(texts.some(t => t.includes('别的会话')), '其他工作区的会话也应可选中');
});

test('改了采集群会出「保存修改」，没改动时不显示', () => {
  const seeds = [...pageSeeds('微信', []), null, { provider: '', model: '' }, [], { wechat: { groups: ['a@chatroom'] } }];
  const mod = loadBundle(seeds);
  const texts = [];
  collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts);
  assert.ok(texts.includes('保存修改'), '改了采集群后缺少保存按钮');
  assert.ok(texts.includes('有未保存的修改。'), '缺少未保存提示');
  const clean = [];
  collect(loadBundle(pageSeeds('微信', [])).SettingsPage({ rpc: { call: async () => ({}) } }), clean);
  assert.ok(!clean.includes('保存修改'), '没有改动时不该显示保存按钮');
});

test('自动汇总的群单独列群，改完点保存才生效', () => {
  const seeds = [...pageSeeds('微信', []), null, { provider: '', model: '' }, [], {}];
  seeds[5] = { wechat: [{ key: 'a@chatroom', name: '甲群' }, { key: 'b@chatroom', name: '乙群' }], qq: [] };
  seeds[0] = { ...fakeState, settings: { ...fakeState.settings, wechat: { ...fakeState.settings.wechat, groups: ['a@chatroom'] }, schedule: { ...fakeState.settings.schedule, wechat: { ...fakeState.settings.schedule.wechat, groups: [] } } } };
  const texts = [];
  collect(loadBundle(seeds).SettingsPage({ rpc: { call: async () => ({}) } }), texts);
  assert.ok(texts.includes('自动汇总的群'), '自动汇总卡应有单独的群列表');
  assert.ok(!texts.includes('改选群'), '不该再有「改选群」按钮');
  assert.ok(texts.includes('sg-read-wechat'), '自动汇总应有自己的「读取群列表」');
  assert.ok(texts.includes('sg-clear-wechat'), '自动汇总应有自己的「全部清空」');
  assert.ok(texts.includes('未单独选群'), '没单独选群时应如实提示');
  assert.ok(!texts.includes('sgo-b@chatroom'), '收起时不该列候选群');
  assert.ok(texts.includes('g-save-wechat'), '保存群范围按钮应一直显示（没改动时禁用）');
  const open = [...seeds];
  open[20] = { wechat: true, qq: false };
  const texts2 = [];
  collect(loadBundle(open).SettingsPage({ rpc: { call: async () => ({}) } }), texts2);
  assert.ok(texts2.includes('sgo-a@chatroom') && texts2.includes('sgo-b@chatroom'), '展开后应列出读到的全部群，不受采集群限制');
  const dirty = [...seeds];
  dirty[16] = { schedule: { wechat: { groups: ['b@chatroom'] } } };
  const texts3 = [];
  collect(loadBundle(dirty).SettingsPage({ rpc: { call: async () => ({}) } }), texts3);
  assert.ok(texts3.includes('sg-save-wechat'), '自动汇总卡内应有保存按钮');
  assert.ok(texts3.includes('自动汇总只汇总这份名单。'), '改了之后说明应切换');
  assert.ok(texts3.includes('自动汇总只汇总这份名单。'), '缺少保存按钮的说明');
});

const groupSeeds = (open) => [...pageSeeds('微信', []), null, { provider: '', model: '' }, [], {}, null, '', { wechat: open, qq: false }];

function renderWithGroups(open) {
  const seeds = groupSeeds(open);
  seeds[5] = { wechat: [{ key: 'a@chatroom', name: '甲群' }, { key: 'b@chatroom', name: '乙群' }], qq: [] };
  const mod = loadBundle(seeds);
  const texts = [];
  collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts);
  return texts;
}

test('采集群列表收起时只显示已选群，展开后才显示全部群', () => {
  const closed = renderWithGroups(false);
  assert.ok(closed.some(t => t.includes('要改选点「读取群列表」')), '收起时缺少重新展开提示');
  // 收起时走 g-picked 分支（key 带 pick- 前缀），只列已选的甲群。
  assert.ok(closed.includes('pick-a@chatroom'), '收起时应显示已选群');
  assert.ok(!closed.includes('pick-b@chatroom'), '收起时不该显示未选群');
  const open = renderWithGroups(true);
  assert.ok(!open.some(t => t.includes('要改选点「读取群列表」')), '展开时不该提示收起');
  assert.ok(!open.includes('pick-a@chatroom'), '展开时应走可勾选列表');
  assert.ok(open.includes('b@chatroom'), '展开后应显示全部群');
});

function collectStyles(node, out, depth = 0) {
  if (depth > 40 || node === null || node === undefined || node === false) return;
  if (Array.isArray(node)) { for (const child of node) collectStyles(child, out, depth + 1); return; }
  if (typeof node !== 'object') return;
  if (node.props && node.props.style && typeof node.props.style === 'object') out.push({ type: node.type, style: node.props.style });
  if (typeof node.type === 'function') { collectStyles(node.type({ ...(node.props || {}), children: node.children }, null), out, depth + 1); return; }
  if (node.children) collectStyles(node.children, out, depth + 1);
}

test('文字层级：页面标题 17 / 卡片标题 13.5 / 小节 12.5 粗 / 字段名 12.5 中 / 选项 13', () => {
  const mod = loadBundle(pageSeeds('微信', []));
  const styles = [];
  collectStyles(mod.SettingsPage({ rpc: { call: async () => ({}) } }), styles);
  const h2 = styles.filter(item => item.type === 'h2');
  const h3 = styles.filter(item => item.type === 'h3');
  assert.ok(h2.length >= 1 && h2.every(item => item.style.fontSize === 17 && item.style.fontWeight === 600), '页面标题应为 17/600');
  assert.ok(h3.length >= 3 && h3.every(item => item.style.fontSize === 13.5 && item.style.fontWeight === 600), '卡片标题应为 13.5/600');
  const sections = styles.filter(item => item.style.fontSize === 12.5 && item.style.fontWeight === 600);
  assert.ok(sections.length >= 3, '缺少小节标题（12.5/600）');
  const labels = styles.filter(item => item.style.fontSize === 12.5 && item.style.fontWeight === 500);
  assert.ok(labels.length >= 1, '缺少字段名（12.5/500）');
  const options = styles.filter(item => item.style.fontSize === 13 && item.style.color === 'var(--dsw-alias-label-primary)');
  assert.ok(options.length >= 3, '选项文字应为主色 13px');
});

test('基础页运行卡：立即生成在标题行，下面平台 → 时间范围 → 输出会话 → 输出格式', () => {
  const mod = loadBundle(pageSeeds('基础', []));
  const texts = [];
  collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts);
  assert.ok(!texts.includes('输出'), '不再有单独的「输出」卡');
  assert.ok(!texts.includes('多群时合并成一份网页'), '合并网页开关不该在基础页');
  const order = ['立即生成', '平台', '时间范围', '输出会话', '输出格式'].map(label => texts.indexOf(label));
  assert.ok(order.every(index => index >= 0), '缺少运行字段：' + order.join(','));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), '字段顺序不对：' + order.join(','));
});

test('微信 / QQ 页各自有「多群时合并成一份网页」开关', () => {
  for (const tab of ['微信', 'QQ']) {
    const mod = loadBundle(pageSeeds(tab, []));
    const texts = [];
    collect(mod.SettingsPage({ rpc: { call: async () => ({}) } }), texts);
    assert.ok(texts.includes('多群时合并成一份网页'), tab + '页缺少合并开关');
  }
});

