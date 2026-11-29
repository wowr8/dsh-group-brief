// 设置页（群消息助手）：基础 / 微信 / QQ / 高级 / 汇报日志。
window.__ModuleLoader__.load({
  id: 'dsh-group-brief',
  factory: require => {
    const React = require('react');
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives');
    const { createElement: h, useEffect, useRef, useState } = React;
    const Button = primitives.Button, Input = primitives.Input || 'input';
    const PREFIX = '/api/wechat-brief';
    const TOKEN_HEADER = 'x-wechat-brief-token';
    const TABS = ['基础', '微信', 'QQ', '高级', '汇报日志'];
    const routes = new Set(['/state', '/settings/configure', '/groups/list', '/groups/set', '/run', '/brief/run', '/diagnostics', '/runs', '/qq/key', '/qq/capture', '/qq/capture/stop', '/models', '/models/configure', '/reports/list', '/reports/read', '/reports/clear', '/runs/clear']);
    const LABELS = { '/state': '刷新状态', '/settings/configure': '保存设置', '/groups/list': '读取群列表', '/groups/set': '保存群列表', '/run': '生成汇报', '/brief/run': '生成汇报', '/diagnostics': '自检', '/runs': '读取运行记录', '/qq/key': '保存 QQ 口令', '/qq/capture': '启动自动抓取', '/qq/capture/stop': '停止抓取', '/models': '读取模型目录', '/models/configure': '保存模型', '/reports/clear': '清除报告文件', '/runs/clear': '清除运行记录显示' };
    const TYPES = [['text', '文本'], ['image', '图片'], ['sticker', '表情'], ['link', '链接']];
    const FORMATS = [['png', 'PNG 长图'], ['html', 'HTML 网页'], ['md', 'Markdown']];
    const PLATFORMS = ['wechat', 'qq'];
    const PLATFORM_LABEL = { wechat: '微信', qq: 'QQ' };

    // ---- 版式 ----
    const column = { display: 'flex', flexDirection: 'column', gap: 10 };
    const row = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' };
    // 文字层级：页面标题 17 > 卡片标题 13.5 > 小节标题 12.5 > 字段名 12.5 > 值 13 > 说明 12
    const ink = 'var(--dsw-alias-label-primary)';
    const inkSoft = 'var(--dsw-alias-label-secondary)';
    const inkFaint = 'var(--dsw-alias-label-tertiary)';
    const muted = { color: inkFaint, fontSize: 12, lineHeight: 1.6, margin: 0 };
    const warn = { color: '#b25e00', fontSize: 12.5, lineHeight: 1.6, margin: 0 };
    const strong = { color: ink, fontSize: 13, lineHeight: 1.5, fontWeight: 500 };
    const cardStyle = { display: 'flex', flexDirection: 'column', gap: 12, padding: '16px 18px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 12, background: 'var(--dsw-alias-bg-l1, transparent)' };
    const cardHeader = { display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 10, borderBottom: '1px solid var(--dsw-alias-border-l1)' };
    const cardTitle = { margin: 0, color: ink, fontSize: 13.5, fontWeight: 600, letterSpacing: 0.2 };
    const pageTitle = { margin: 0, color: ink, fontSize: 17, fontWeight: 600, letterSpacing: 0.2 };
    const sectionTitle = { margin: 0, color: inkSoft, fontSize: 12.5, fontWeight: 600, letterSpacing: 0.3 };
    const labelText = { color: inkSoft, fontSize: 12.5, lineHeight: 1.4, fontWeight: 500 };
    const optionText = { color: ink, fontSize: 13, lineHeight: 1.5 };
    const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 };
    const formControl = { font: 'inherit', fontSize: 13.5, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 8, padding: '7px 9px', maxWidth: '100%', width: '100%', boxSizing: 'border-box' };
    const preStyle = { whiteSpace: 'pre-wrap', wordBreak: 'break-word', font: 'inherit', fontSize: 13, lineHeight: 1.7, margin: 0 };
    // 操作反馈条：成功绿 / 失败红，和说明文字区分开
    const banner = { margin: 0, fontSize: 12.5, lineHeight: 1.6, padding: '8px 10px', borderRadius: 8, border: '1px solid transparent' };
    const bannerOk = { ...banner, color: '#1f7a3d', borderColor: 'rgba(47,168,79,0.35)', background: 'rgba(47,168,79,0.10)' };
    const bannerFail = { ...banner, color: '#a03030', borderColor: 'rgba(217,83,79,0.35)', background: 'rgba(217,83,79,0.10)' };
    const dot = state => ({ width: 8, height: 8, borderRadius: 8, flex: '0 0 auto', background: state === 'ok' ? '#2fa84f' : state === 'warn' ? '#e8a33d' : '#d9534f' });
    const pill = state => ({ fontSize: 12, lineHeight: 1, padding: '4px 8px', borderRadius: 999, whiteSpace: 'nowrap', color: state === 'ok' ? '#1f7a3d' : state === 'warn' ? '#8a5a00' : '#a03030', background: state === 'ok' ? 'rgba(47,168,79,0.12)' : state === 'warn' ? 'rgba(232,163,61,0.16)' : 'rgba(217,83,79,0.12)' });
    const sliderTrack = on => ({ width: 38, height: 20, borderRadius: 999, flex: '0 0 auto', position: 'relative', background: on ? '#2fa84f' : 'var(--dsw-alias-border-l2)', transition: 'background 0.15s ease' });
    const sliderKnob = on => ({ position: 'absolute', top: 2, left: on ? 20 : 2, width: 16, height: 16, borderRadius: 999, background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,0.25)', transition: 'left 0.15s ease' });
    // 后端 reportsList 直接返回数组，兼容旧版 { reports } 包装
    const reportList = value => (Array.isArray(value) ? value : Array.isArray(value?.reports) ? value.reports : []);

    function createSettingsTransport(globals = globalThis, rpc = globals.__DSH_TRANSPORT__?.rpc) {
      const carrier = globals.__DSH_TRANSPORT__;
      const address = globals.location;
      const http = address && ['http:', 'https:'].includes(address.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname);
      const desktop = ['dsh-app:', 'dsh:'].includes(address?.protocol) && address.hostname === 'app';
      const fetcher = typeof carrier?.fetch === 'function' ? carrier.fetch.bind(carrier) : (http || desktop) && typeof globals.fetch === 'function' ? globals.fetch.bind(globals) : null;
      let token = '';
      const writing = new Set();
      async function request(route, input) {
        const routePath = String(route).split('?')[0];
        if (!routes.has(routePath)) throw new Error('只允许本插件的设置接口。');
        if (!fetcher && typeof rpc?.call !== 'function') throw new Error('当前 DSH 页面没有可用的插件设置通信接口，请完全退出后重开 DSH。');
        const write = input !== undefined;
        const operation = LABELS[route.split('?')[0]] || '本机操作';
        if (write && !token) throw new Error('请先刷新设置页，核实当前状态。');
        if (write && writing.has(route)) throw new Error(operation + '正在处理，请等待当前请求完成。');
        if (write) writing.add(route);
        const timeout = route === '/state' ? 20000 : 300000;
        const signal = AbortSignal.timeout(timeout);
        const headers = write ? { 'content-type': 'application/json', [TOKEN_HEADER]: token } : {};
        try {
          let response;
          if (!fetcher && typeof rpc?.call === 'function') {
            const reply = await rpc.call('/wechat-brief-settings', 'request', write ? { path: route, input, token } : { path: route }, signal);
            if (!reply?.ok) throw new Error(reply?.error?.message || 'DSH 设置通信失败，请确认插件后端已加载。');
            const outcome = reply.value;
            if (!Number.isInteger(outcome?.status) || !outcome.body) throw new Error('DSH 设置接口版本不匹配，请完全退出后重开 DSH。');
            response = { status: outcome.status, ok: outcome.status >= 200 && outcome.status < 300, json: async () => outcome.body };
          } else if (write) {
            response = await fetcher(PREFIX + route, { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal, headers, body: JSON.stringify(input) });
          } else {
            response = await fetcher(PREFIX + route, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal, headers });
          }
          let value;
          try { value = await response.json(); }
          catch { throw new Error('设置接口未返回 JSON（HTTP ' + (response.status || '未知') + '）。'); }
          if (!response.ok) throw new Error(value?.error || '设置操作未完成。');
          if (route === '/state') {
            if (typeof value.token !== 'string' || !value.token) throw new Error('设置页未取得有效会话。');
            token = value.token;
            return { settings: value.settings, status: value.status };
          }
          return value;
        } catch (failure) {
          const detail = failure?.name === 'TimeoutError' ? '等待本机服务超时。' : failure?.message || '操作未完成。';
          throw new Error(operation + '：' + detail);
        } finally { if (write) writing.delete(route); }
      }
      return { request };
    }

    function Area({ label, hint, value, disabled, onCommit }) {
      const joined = (value || []).join('\n');
      const [text, setText] = useState(joined);
      useEffect(() => { setText(joined); }, [joined]);
      return h('label', { style: { ...column, gap: 6 } },
        h('span', { style: strong }, label),
        h('textarea', {
          'aria-label': label, style: { ...formControl, minHeight: 60, resize: 'vertical', lineHeight: 1.6 }, value: text, disabled,
          onChange: event => setText(event.target.value),
          onBlur: () => {
            const next = text.split(/[\n,，]/).map(item => item.trim()).filter(Boolean);
            if (next.join('\n') !== (value || []).join('\n')) onCommit(next);
          },
        }),
        hint ? h('p', { style: muted }, hint) : null);
    }

    function SettingsPage({ rpc, ctx } = {}) {
      const api = useRef(createSettingsTransport(globalThis, rpc)).current;
      const [state, setState] = useState(null);
      const [ready, setReady] = useState(false);
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      const [category, setCategory] = useState('基础');
      const [groupCache, setGroupCache] = useState({});
      const [groupSearch, setGroupSearch] = useState({ wechat: '', qq: '' });
      const [runResult, setRunResult] = useState(null);
      const [diagnostics, setDiagnostics] = useState(null);
      const [diagBusy, setDiagBusy] = useState(false);
      const [platformTab, setPlatformTab] = useState('wechat');
      const [daysBack, setDaysBack] = useState('0');
      const [busy, setBusy] = useState('');
      const [modelState, setModelState] = useState(null);
      const [modelDraft, setModelDraft] = useState({ provider: '', model: '' });
      const [sessions, setSessions] = useState([]);
      const [pending, setPending] = useState({});
      const [qqCapture, setQqCapture] = useState(null);
      const [confirmClear, setConfirmClear] = useState('');
      // 群列表默认收起：保存设置或「全部清空」后回到收起，只有点「读取群列表」才重新下拉。
      const [groupOpen, setGroupOpen] = useState({ wechat: false, qq: false });
      // 「自动汇总的群」同样选完点保存才生效，平时收起只显示已选群。
      const [autoOpen, setAutoOpen] = useState({ wechat: false, qq: false });
      const alive = useRef(true);

      const settings = state?.settings;
      const status = state?.status;

      async function refresh() {
        try {
          const value = await api.request('/state');
          if (!alive.current) return;
          setState(value); setReady(true); setError('');
        } catch (failure) {
          if (alive.current) { setReady(false); setError(failure.message || String(failure)); }
        }
      }
      async function runDiagnostics() {
        if (diagBusy) return;
        setDiagBusy(true); setError('');
        try {
          const value = await api.request('/diagnostics', {});
          if (alive.current) setDiagnostics(value);
        } catch (failure) {
          if (alive.current) setDiagnostics({ ok: false, total: 0, passed: 0, checks: [], error: failure.message || String(failure) });
        } finally { if (alive.current) setDiagBusy(false); }
      }

      // 工作区会话：DSH 客户端 ctx.sessions.list 的快照；归档的会话不列出来。
      const readService = name => {
        try { const service = ctx?.get?.(name); if (service) return service; } catch { /* 服务还没加载 */ }
        try { return ctx?.[name] || null; } catch { return null; }
      };
      const archivedIds = () => {
        try { return new Set(readService('workspaces')?.list?.getSnapshot?.()?.archivedSessionIds || []); } catch { return new Set(); }
      };
      const readSessions = () => {
        try {
          const snapshot = readService('sessions')?.list?.getSnapshot?.();
          const list = snapshot?.byId && typeof snapshot.byId === 'object' ? Object.values(snapshot.byId) : [];
          const archived = archivedIds();
          const rows = list.filter(item => item && typeof item.id === 'string' && item.id && item.origin !== 'subagent' && !archived.has(item.id))
            .map(item => ({ id: item.id, title: String(item.displayTitle || item.id), cwd: String(item.cwd || ''), running: item.running === true, current: (item.retainedBy?.mainView || 0) > 0, updatedAt: Number(item.updatedAt) || 0 }))
            .sort((left, right) => right.updatedAt - left.updatedAt);
          return { rows, current: rows.find(row => row.current)?.id || '' };
        } catch { return { rows: [], current: '' }; }
      };
      const createSession = async () => {
        const service = readService('sessions');
        if (typeof service?.create !== 'function') throw new Error('这个 DSH 版本不支持在设置页新建会话，请手填会话 id。');
        const here = sessions.find(row => row.current);
        const id = await service.create(here?.cwd ? { cwd: here.cwd } : {});
        if (!id) throw new Error('新建会话没有返回会话 id。');
        return id;
      };
      async function loadModels(refresh) {
        try {
          const value = await api.request(refresh ? '/models?refresh=1' : '/models');
          if (!alive.current) return null;
          const model = value?.model || null;
          setModelState(model);
          if (model) setModelDraft(old => ({ provider: old.provider || model.provider || '', model: old.model || model.model || '' }));
          return model;
        } catch (failure) { if (alive.current) setError(failure.message || String(failure)); return null; }
      }
      // 会话列表是异步加载的，刚挂载时可能还是空的：读不到就隔 500ms 再试，最多 20 次。
      useEffect(() => {
        let tries = 0; let timer;
        const tick = () => {
          if (!alive.current) return;
          const { rows } = readSessions();
          if (rows.length) { setSessions(rows); return; }
          if (++tries < 20) timer = setTimeout(tick, 500);
        };
        tick();
        return () => { if (timer) clearTimeout(timer); };
      }, []);
      useEffect(() => { void loadModels(false); }, []);
      // QQ 口令自动抓取：挂载时读一次状态，抓取进行中时每 2.5 秒轮询，结束后刷新页面状态。
      useEffect(() => {
        let stop = false;
        (async () => {
          try { const value = await api.request('/qq/capture'); if (!stop && value?.capture) setQqCapture(value.capture); } catch { /* 后端没加载就算了 */ }
        })();
        return () => { stop = true; };
      }, []);
      useEffect(() => {
        if (!qqCapture?.running) return;
        const timer = setInterval(async () => {
          try {
            const value = await api.request('/qq/capture');
            if (alive.current && value?.capture) {
              setQqCapture(value.capture);
              if (!value.capture.running) void refresh();
            }
          } catch { /* 轮询失败下次再试 */ }
        }, 2500);
        return () => clearInterval(timer);
      }, [qqCapture?.running]);
      async function loadGroups(platform, target = 'group') {
        const value = await api.request('/groups/list', { platform });
        if (value?.ok === false) throw new Error(value?.error || '读取群列表失败。');
        setGroupCache(old => ({ ...old, [platform]: value.groups || [] }));
        if (target === 'auto') setAutoOpen(old => ({ ...old, [platform]: true }));
        else setGroupOpen(old => ({ ...old, [platform]: true }));
        return value;
      }
      useEffect(() => {
        alive.current = true;
        void refresh();
        const timer = setInterval(() => { void refresh(); }, 15000);
        return () => { alive.current = false; clearInterval(timer); };
      }, []);

      async function perform(label, action) {
        if (busy) return undefined;
        setBusy(label); setNotice(''); setError('');
        try {
          const value = await action();
          if (alive.current) setNotice(label + '已完成。');
          await refresh();
          return value;
        } catch (failure) {
          if (alive.current) setError(failure.message || String(failure));
          return undefined;
        } finally { if (alive.current) setBusy(''); }
      }
      const save = async patch => {
        const value = await perform('保存设置', () => api.request('/settings/configure', patch));
        if (value?.ok !== false) setGroupOpen({ wechat: false, qq: false });
        return value;
      };
      const disabled = !ready || Boolean(busy);

      // ---- 未保存的修改（暂存）：改过的字段先记在 pending 里，点每页底部的「保存修改」才生效。 ----
      const deepMerge = (target, patch) => {
        for (const [key, value] of Object.entries(patch || {})) {
          if (value && typeof value === 'object' && !Array.isArray(value) && target?.[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) deepMerge(target[key], value);
          else if (target && typeof target === 'object') target[key] = value;
        }
        return target;
      };
      const stage = patch => setPending(old => deepMerge(structuredClone(old), patch));
      const clearPending = keys => setPending(old => {
        const next = structuredClone(old);
        let cur = next;
        for (let i = 0; i < keys.length - 1; i++) cur = cur?.[keys[i]];
        if (cur && typeof cur === 'object') delete cur[keys[keys.length - 1]];
        return next;
      });
      const pendingAt = keys => { let cur = pending; for (const part of keys) cur = cur?.[part]; return cur; };
      const changeBar = (keys, label, buildPatch) => {
        if (pendingAt(keys) === undefined) return null;
        return h('div', { key: 'savebar-' + label, style: { ...row, gap: 8, padding: '10px 12px', border: '1px dashed var(--dsw-alias-border-l2)', borderRadius: 10 } },
          h('span', { style: warn }, '有未保存的修改。'),
          button('保存修改', 'save-' + label, async () => { const value = await perform('保存设置', () => api.request('/settings/configure', buildPatch())); if (value?.ok !== false) { clearPending(keys); setGroupOpen({ wechat: false, qq: false }); } }, false, 'primary'),
          button('放弃修改', 'reset-' + label, () => clearPending(keys)));
      };

      // ---- 局部组件 ----
      const note = text => (text ? h('p', { style: muted }, text) : null);
      const block = text => (text ? h('pre', { style: preStyle }, text) : null);
      const card = (key, title, children, hint, action) => h('section', { key, 'aria-label': title, style: cardStyle },
        h('div', { style: { ...cardHeader, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
          h('div', { style: { ...column, gap: 4 } }, h('h3', { style: cardTitle }, title), hint ? h('p', { style: muted }, hint) : null),
          action || null),
        ...children.filter(Boolean));
      const switchRow = (label, hint, checked, onChange, off) => h('label', { style: { ...row, justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, cursor: 'pointer' } },
        h('span', { style: { ...column, gap: 2 } }, h('span', { style: optionText }, label), hint ? h('span', { style: muted }, hint) : null),
        h('span', { style: { ...sliderTrack(checked === true) } },
          h('input', { type: 'checkbox', 'aria-label': label, checked: checked === true, disabled: disabled || off === true, onChange: event => onChange(event.target.checked), style: { position: 'absolute', opacity: 0, width: 0, height: 0 } }),
          h('span', { style: sliderKnob(checked === true) })));
      const field = (label, hint, child) => h('label', { style: { ...column, gap: 6 } }, h('span', { style: labelText }, label), child, hint ? h('p', { style: muted }, hint) : null);
      const textField = (label, hint, value, onCommit) => field(label, hint, h(Input, { 'aria-label': label, defaultValue: String(value ?? ''), disabled, onBlur: event => { const next = event.target.value.trim(); if (next !== String(value ?? '')) onCommit(next); } }));
      const numberField = (label, hint, value, range, onCommit) => field(label, hint, h(Input, { 'aria-label': label, type: 'number', min: range[0], max: range[1], defaultValue: String(value ?? ''), disabled, onBlur: event => { const next = event.target.value; if (String(value ?? '') !== next) onCommit(next); } }));
      const selectField = (label, hint, value, options, onCommit) => field(label, hint, h('select', { 'aria-label': label, style: formControl, value, disabled, onChange: event => onCommit(event.target.value) }, ...options.map(item => h('option', { key: item[0], value: item[0] }, item[1]))));
      const button = (label, key, action, off, variant) => h(Button, { key, type: 'button', size: 'sm', variant: variant || 'outline', disabled: disabled || off === true, onClick: () => { void action(); } }, busy === key ? '处理中…' : label);
      const chips = (items, isOn, onPick) => h('div', { style: { ...row, gap: 6 } }, ...items.map(item => {
        const on = isOn(item[0]);
        return h('label', { key: item[0], style: { ...row, gap: 6, padding: '5px 10px', fontSize: 13, cursor: 'pointer', borderRadius: 999, border: '1px solid ' + (on ? 'var(--dsw-alias-border-l2)' : 'var(--dsw-alias-border-l1)'), background: on ? 'var(--dsw-alias-bg-l2, rgba(127,127,127,0.08))' : 'transparent', color: on ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-tertiary)' } },
          h('input', { type: 'checkbox', 'aria-label': item[1], checked: on, disabled, onChange: event => onPick(item[0], event.target.checked) }), item[1]);
      }));

      const tabs = TABS.map(name => h(Button, { key: name, role: 'tab', type: 'button', size: 'sm', variant: category === name ? 'primary' : 'outline', 'aria-selected': category === name, onClick: () => setCategory(name) }, name));

      if (!settings) {
        return h('div', { style: { ...column, maxWidth: 880 } },
          h('h2', { style: pageTitle }, '群消息助手'),
          h('p', { role: 'status', style: muted }, ready ? '正在读取设置…' : '正在核实插件状态。'),
          error ? h('p', { role: 'alert', style: warn }, error) : null);
      }

      const accounts = status?.accounts || { wechat: [], qq: [] };
      const wechatAccount = settings.base?.account?.wechat || (accounts.wechat[0]?.id || '');
      const qqAccount = settings.base?.account?.qq || (accounts.qq[0]?.uin || accounts.qq[0]?.id || '');
      const lastRun = status?.lastRun;
      // view = 已保存的设置 + 本页还没保存的暂存；可编辑的字段一律读 view。
      const view = deepMerge(JSON.parse(JSON.stringify(settings)), pending);
      const formats = view.base?.formats || ['png', 'html', 'md'];
      const sessionChoices = sessions.filter(item => item && !archivedIds().has(item.id));

      // ---------- 基础 ----------
      const basics = [
        card('c-accounts', '当前账号', [
          h('div', { key: 'acc-rows', style: { ...column, gap: 8 } },
            h('div', { style: { ...row, justifyContent: 'space-between' } },
              h('span', { style: labelText }, '微信'),
              h('span', { style: wechatAccount ? { color: ink, fontSize: 13 } : muted }, wechatAccount ? ((view.base?.accountNames?.[wechatAccount] || '') + '（' + wechatAccount + '）') : '还没有检测到已登录的微信')),
            h('div', { style: { ...row, justifyContent: 'space-between' } },
              h('span', { style: labelText }, 'QQ'),
              h('span', { style: qqAccount ? { color: ink, fontSize: 13 } : muted }, qqAccount ? ((view.base?.accountNames?.[qqAccount] || '') + '（' + qqAccount + '）') : '还没有检测到已登录的 QQ'))),
          h('div', { key: 'acc-actions', style: column },
            accounts.wechat.length > 1 ? selectField('切换微信账号', '', wechatAccount, accounts.wechat.map(item => [item.id, item.id]), value => { void save({ base: { account: { wechat: value } } }); }) : null,
            accounts.qq.length > 1 ? selectField('切换 QQ 账号', '', qqAccount, accounts.qq.map(item => [item.uin || item.id, item.uin || item.id]), value => { void save({ base: { account: { qq: value } } }); }) : null,
            wechatAccount ? textField('微信备注名', '只在本插件里显示；留空用原始 id。', view.base?.accountNames?.[wechatAccount] || '', value => { void save({ base: { accountNames: { [wechatAccount]: value } } }); }) : null,
            qqAccount ? textField('QQ 备注名', '', view.base?.accountNames?.[qqAccount] || '', value => { void save({ base: { accountNames: { [qqAccount]: value } } }); }) : null,
            h('div', { style: { ...column, gap: 6 } },
              h('span', { style: labelText }, '刷新'),
              h('div', { style: row }, button('刷新账号', 'refresh', () => refresh()))),
            h('div', { style: { ...column, gap: 6 } },
              h('span', { style: labelText }, '上次采集'),
              h('span', { style: muted }, lastRun ? (lastRun.at || '').replace('T', ' ').slice(0, 16) + ' · ' + (PLATFORM_LABEL[lastRun.platform] || '') : '还没有采集过'))),
        ]),
        card('c-run', '马上跑一次', [
          selectField('平台', '', platformTab, [['wechat', '微信'], ['qq', 'QQ']], value => setPlatformTab(value)),
          selectField('时间范围', '', daysBack, [['0', '今天 00:00 到现在'], ['1', '往前 1 天'], ['2', '往前 2 天'], ['3', '往前 3 天']], value => setDaysBack(value)),
          sessionChoices.length ? selectField('输出会话', '', view.base?.outputSession || '', (() => {
            const saved = view.base?.outputSession || '';
            const current = sessionChoices.find(item => item.current);
            const rows = [['', '当前会话（默认）'], ['__new__', '新增会话']];
            for (const item of sessionChoices) {
              if (current && item.id === current.id) continue;
              rows.push([item.id, item.title + (item.cwd ? ' · ' + item.cwd.split(/[\\/]/).filter(Boolean).slice(-1)[0] : '') + (item.running ? '（运行中）' : '')]);
            }
            if (saved && saved !== '__new__' && !rows.some(row => row[0] === saved)) rows.push([saved, saved + '（已保存）']);
            return rows;
          })(), value => {
            if (value === '__new__') {
              void perform('新建会话', async () => {
                const id = await createSession();
                const { rows } = readSessions();
                if (rows.length) setSessions(rows);
                stage({ base: { outputSession: id } });
                return id;
              });
              return;
            }
            stage({ base: { outputSession: value } });
          })
            : textField('输出会话', '', view.base?.outputSession, value => { stage({ base: { outputSession: value } }); }),
          sessionChoices.length ? null : note('没读到会话列表，可以手填会话 id。'),
          h('div', { key: 'out-formats', style: { ...column, gap: 4 } },
            h('span', { style: sectionTitle }, '输出格式'),
            ...FORMATS.map(pair => switchRow(pair[1], '', formats.includes(pair[0]), on => {
              const next = on ? [...formats, pair[0]] : formats.filter(item => item !== pair[0]);
              if (!next.length) { setError('至少选择一种输出格式'); return; }
              stage({ base: { formats: next } });
            }))),
          runResult ? h('div', { key: 'run-result', style: { ...column, gap: 4 } },
            note(runResult.ok === false ? '没有完成：' + (runResult.error || '未知原因') : (runResult.skipped ? '已跳过：' + runResult.reason : '已生成 ' + (runResult.run?.groups?.length || runResult.groups?.length || 0) + ' 个群的汇报' + (runResult.run?.delivered === false ? '，发送没有成功' : ''))),
            (runResult.run?.groups || runResult.groups || []).map(item => note('· ' + (item.group || '') + '：' + (item.error ? '失败（' + item.error + '）' : '完成')))) : null,
          changeBar(['base'], 'base', () => ({ base: pending.base })),
        ], undefined, button('立即生成', 'run', async () => {
          const back = Math.max(0, Math.min(3, Number(daysBack || 0)));
          const value = await perform('生成汇报', () => api.request('/run', { platform: platformTab, daysBack: back }));
          if (value) setRunResult(value);
        }, false, 'primary')),
      ];

      // ---------- 微信 / QQ（各自的基础与自动设置） ----------
      const timeInput = (label, value, onCommit) => h('input', { type: 'time', 'aria-label': label, style: { ...formControl, width: 128 }, defaultValue: value, disabled, onBlur: event => { const next = event.target.value; if (next && next !== value) onCommit(next); } });
      const setWindows = (platform, next) => { stage({ schedule: { [platform]: { windows: next } } }); };

      function platformPanel(platform) {
        const config = view[platform] || {};
        const sched = view.schedule?.[platform] || { enabled: false, windows: [{ start: '06:00', end: '18:00' }], weekendSkip: false, groups: [], rules: null };
        const types = config.types || {};
        const list = groupCache[platform] || [];
        const keyword = groupSearch[platform] || '';
        const chosen = config.groups || [];
        const gOpen = groupOpen[platform] === true;
        const filtered = keyword ? list.filter(item => String(item.name || '').includes(keyword)) : list;
        const patch = body => { stage({ [platform]: body }); };
        const windows = sched.windows || [{ start: '06:00', end: '18:00' }];
        const autoChosen = sched.groups || [];
        const autoOpenNow = autoOpen[platform] === true;
        // 自动汇总的群和采集群列表互不影响，候选就是读到的全部群。
        const autoList = list;
        const qqKeyReady = Number(status?.keys?.qqAccounts || 0) > 0;
        const snapshot = sched.rules || null;
        const snapshotTypes = snapshot && snapshot.types ? TYPES.filter(pair => snapshot.types[pair[0]] === true).map(pair => pair[1]).join(' / ') || '无' : '不限';
        const snapshotText = snapshot
          ? '快照（' + ((snapshot.at || '').replace('T', ' ').slice(0, 16) || '未记录时间') + '）：'
            + (snapshot.repeatFilter === false ? '不过滤复读' : '过滤复读') + ' · 去重 ' + (snapshot.dedupeSeconds ?? 60) + ' 秒'
            + ' · 排除 ' + (snapshot.exclude || []).length + ' 词 · 黑名单 ' + (snapshot.blockSenders || []).length + ' 个'
            + ' · 类型：' + snapshotTypes
          : '还没有快照：保存自动汇总时会记下当时的过滤规则。';
        const qqKeyCard = platform !== 'qq' ? null : card('p-qq-key', 'QQ 库口令', [
          note(qqKeyReady
            ? '口令已保存，QQ 库可以只读打开。换账号或口令失效时再点一次自动抓取。'
            : 'QQ 聊天记录是加密的，要一个口令才能读。不用你去找：点下面的按钮，再按提示重启一次 QQ，插件会自己抓。'),
          h('div', { key: 'k-auto', style: { ...column, gap: 8 } },
            h('div', { key: 'k-auto-row', style: row },
              button(qqCapture?.running ? '正在抓取，请重启 QQ…' : '自动抓取口令（需重启 QQ）', 'qq-capture', async () => {
                const value = await perform('启动自动抓取', () => api.request('/qq/capture', { seconds: 300 }));
                if (value?.state) setQqCapture(value.state);
                if (value?.ok === false) setError(value.error || '启动抓取失败。');
              }, disabled || qqCapture?.running === true, 'primary'),
              qqCapture?.running ? button('停止抓取', 'qq-capture-stop', async () => {
                const value = await perform('停止抓取', () => api.request('/qq/capture/stop', {}));
                if (value?.capture) setQqCapture(value.capture);
              }, disabled) : null),
            qqCapture ? note(qqCapture.phase + (qqCapture.dumped ? ' · 已抓 ' + qqCapture.dumped + ' 份内存快照' : '') + (qqCapture.candidates ? ' · 已试 ' + qqCapture.candidates.toLocaleString() + ' 个候选串' : '')) : null,
            qqCapture?.running ? note('现在把 QQ 完全退出（托盘也要退）再重新登录；抓取在后台跑，这页可以关掉。') : null,
            qqCapture?.found ? note('口令已自动保存，自检里的 QQ 项会转正常。') : null),
        ]);
        return [
          qqKeyCard,
          card('p-' + platform + '-on', '开关', [
            switchRow('启用' + PLATFORM_LABEL[platform] + '采集', '只读本地记录，不登录、不发消息。', config.enabled, value => patch({ enabled: value })),
            switchRow('多群时合并成一份网页', '一次汇总多个群时，网页输出合成一份。', config.bundleHtml !== false, value => patch({ bundleHtml: value })),
          ]),
          card('p-' + platform + '-groups', '采集群列表', [
            h('div', { key: 'g-actions', style: row },
              h(Input, { 'aria-label': '搜索群名', placeholder: '按群名搜索', defaultValue: keyword, disabled, onBlur: event => setGroupSearch(old => ({ ...old, [platform]: event.target.value.trim() })) }),
              button('读取群列表', 'g-' + platform, async () => { await perform('读取群列表', () => loadGroups(platform)); }),
              button('全部清空', 'g-clear-' + platform, () => { patch({ groups: [] }); setGroupOpen(old => ({ ...old, [platform]: false })); })),
            gOpen
              ? (filtered.length ? h('div', { key: 'g-list', style: { ...column, gap: 4, maxHeight: 240, overflow: 'auto' } }, ...filtered.slice(0, 300).map(item => h('label', { key: item.key, style: { ...row, gap: 6, fontSize: 13 } },
                  h('input', {
                    type: 'checkbox', 'aria-label': item.name, checked: chosen.includes(item.key), disabled,
                    onChange: event => patch({ groups: event.target.checked ? [...chosen, item.key] : chosen.filter(key => key !== item.key) }),
                  }), (item.name || item.key) + (typeof item.messages === 'number' ? ' · ' + item.messages + ' 条' : ''))))
                : note(list.length ? '没有匹配的群。' : '还没有读取群列表。'))
              : (chosen.length
                ? h('div', { key: 'g-picked', style: { ...column, gap: 4 } }, ...list.filter(item => chosen.includes(item.key)).slice(0, 300).map(item => h('label', { key: 'pick-' + item.key, style: { ...row, gap: 6, fontSize: 13 } },
                    h('input', { type: 'checkbox', 'aria-label': item.name, checked: true, disabled: true }), item.name || item.key)))
                : note('群列表已收起，点「读取群列表」展开。')),
            note(chosen.length ? '已选 ' + chosen.length + ' 个群。' + (gOpen ? '' : '要改选点「读取群列表」。') : '还没有选群，至少选 1 个。'),
            h('div', { key: 'g-save', style: { ...row, gap: 8, paddingTop: 4 } },
              button('保存群范围', 'g-save-' + platform, async () => {
                const value = await perform('保存设置', () => api.request('/settings/configure', { [platform]: { groups: pending[platform].groups } }));
                if (value?.ok !== false) { clearPending([platform, 'groups']); setGroupOpen(old => ({ ...old, [platform]: false })); }
              }, pending[platform]?.groups === undefined, 'primary'),
              h('span', { style: muted }, pending[platform]?.groups === undefined ? '勾选群后点这里保存。' : '手动和自动都按这份名单采集。')),
          ], '手动和自动汇总都按这里选定的群采。'),
          card('p-' + platform + '-filter', '过滤规则', [
            switchRow('过滤复读机', '同一句话被多人连刷 3 条以上只留 1 条。', config.repeatFilter !== false, value => patch({ repeatFilter: value })),
            numberField('去重间隔（秒）', '同一个人重复说同一句只算一次；0 不过滤。', config.dedupeSeconds ?? 60, [0, 86400], value => patch({ dedupeSeconds: Number(value) })),
            h('div', { key: 'f-types', style: { ...column, gap: 4 } },
              h('span', { style: sectionTitle }, '文件类型'),
              ...TYPES.map(pair => switchRow(pair[1], '', types[pair[0]] === true, on => patch({ types: { [pair[0]]: on } })))),
            h(Area, { label: '排除关键词', hint: '一行一个；命中就丢弃。', value: config.exclude, disabled, onCommit: value => patch({ exclude: value }) }),
            h(Area, { label: '黑名单', hint: '一行一个群友昵称；命中就丢弃。', value: config.blockSenders, disabled, onCommit: value => patch({ blockSenders: value }) }),
          ], '从上到下依次生效。'),
          card('p-' + platform + '-auto', '自动汇总', [
            switchRow('按时间段自动生成并发送', '每段结束时生成一条汇报，不影响「马上跑一次」。', sched.enabled, value => { stage({ schedule: { [platform]: { enabled: value } } }); }),
            ...windows.map((item, index) => h('div', { key: 'w' + index, style: row },
              timeInput('开始时间 ' + (index + 1), item.start, next => setWindows(platform, windows.map((entry, i) => i === index ? { ...entry, start: next } : entry))),
              h('span', { style: muted }, '到'),
              timeInput('结束时间 ' + (index + 1), item.end, next => setWindows(platform, windows.map((entry, i) => i === index ? { ...entry, end: next } : entry))),
              button('删除', platform + 'del' + index, () => setWindows(platform, windows.filter((entry, i) => i !== index)), windows.length <= 1))),
            h('div', { key: 'w-add', style: row }, button('添加时间段', platform + 'add-window', () => setWindows(platform, [...windows, { start: '18:00', end: '21:00' }]), windows.length >= 3)),
            switchRow('周末不汇总', '', sched.weekendSkip === true, value => { stage({ schedule: { [platform]: { weekendSkip: value } } }); }),
            h('div', { key: 'sg-' + platform, style: { ...column, gap: 6 } },
              h('div', { style: row },
                h('span', { style: sectionTitle }, '自动汇总的群'),
                h('span', { style: muted }, autoOpenNow ? '' : (autoChosen.length ? '已选 ' + autoChosen.length + ' 个' : '未单独选群'))),
              h('div', { key: 'sg-actions', style: row },
                button('读取群列表', 'sg-read-' + platform, async () => { await perform('读取群列表', () => loadGroups(platform, 'auto')); }),
                button('全部清空', 'sg-clear-' + platform, () => { stage({ schedule: { [platform]: { groups: [] } } }); setAutoOpen(old => ({ ...old, [platform]: false })); })),
              autoOpenNow
                ? (autoList.length
                  ? h('div', { key: 'sg-list', style: { ...column, gap: 4, maxHeight: 240, overflow: 'auto' } }, ...autoList.slice(0, 300).map(item => h('label', { key: 'sgo-' + item.key, style: { ...row, gap: 6, fontSize: 13 } },
                    h('input', {
                      type: 'checkbox', 'aria-label': '自动汇总 ' + item.name, checked: autoChosen.includes(item.key), disabled,
                      onChange: event => {
                        const next = event.target.checked ? [...new Set([...autoChosen, item.key])] : autoChosen.filter(key => key !== item.key);
                        stage({ schedule: { [platform]: { groups: next } } });
                      },
                    }), (item.name || item.key) + (typeof item.messages === 'number' ? ' · ' + item.messages + ' 条' : ''))))
                  : note(chosen.length ? '选中的群不在当前群列表里，重新「读取群列表」看看。' : '还没有读取群列表，点上面「读取群列表」展开。'))
                : (autoChosen.length
                  ? h('div', { key: 'sg-picked', style: { ...column, gap: 4 } }, ...autoChosen.slice(0, 300).map(key => {
                    const item = list.find(entry => entry.key === key);
                    return h('label', { key: 'sgp-' + key, style: { ...row, gap: 6, fontSize: 13 } },
                      h('input', { type: 'checkbox', 'aria-label': (item?.name || key), checked: true, disabled: true }), item?.name || key);
                  }))
                  : note('还没单独选群。')),
              note(autoChosen.length ? '已选 ' + autoChosen.length + ' 个群。' : '没单独选群时按「采集群列表」跑；这里选了就只汇总这里勾的。'),
              h('div', { key: 'sg-save', style: { ...row, gap: 8, paddingTop: 4 } },
                button('保存群范围', 'sg-save-' + platform, async () => {
                  const value = await perform('保存设置', () => api.request('/settings/configure', { schedule: { [platform]: { groups: pending.schedule[platform].groups } } }));
                  if (value?.ok !== false) { clearPending(['schedule', platform, 'groups']); setAutoOpen(old => ({ ...old, [platform]: false })); }
                }, pending.schedule?.[platform]?.groups === undefined, 'primary'),
                h('span', { style: muted }, pending.schedule?.[platform]?.groups === undefined ? '勾选群后点这里保存。' : '自动汇总只汇总这份名单。'))),
            h('div', { key: 'snap-' + platform, style: { ...column, gap: 6 } },
              h('span', { style: sectionTitle }, '规则快照'),
              note(snapshotText),
              note('自动汇总按快照跑，不跟随上面的实时改动；改完规则点下面按钮更新。'),
              h('div', { style: row }, button('用当前规则更新快照', platform + 'snap', () => save({ schedule: { [platform]: { snapshot: true } } })))),
          ], '只管' + PLATFORM_LABEL[platform] + '。'),
          (() => {
            const cfg = pending[platform];
            const sch = pending.schedule?.[platform];
            if (cfg === undefined && sch === undefined) return null;
            const build = () => ({
              ...(cfg !== undefined ? { [platform]: cfg } : {}),
              ...(sch !== undefined ? { schedule: { [platform]: sch } } : {}),
            });
            const reset = () => {
              if (cfg !== undefined) clearPending([platform]);
              if (sch !== undefined) clearPending(['schedule', platform]);
            };
            return h('div', { key: 'savebar-' + platform, style: { ...row, gap: 8, padding: '10px 12px', border: '1px dashed var(--dsw-alias-border-l2)', borderRadius: 10 } },
              h('span', { style: warn }, '有未保存的修改。'),
              button('保存修改', 'save-' + platform, async () => {
                const value = await perform('保存设置', () => api.request('/settings/configure', build()));
                if (value?.ok !== false) { reset(); setGroupOpen({ wechat: false, qq: false }); }
              }, false, 'primary'),
              button('放弃修改', 'reset-' + platform, reset));
          })(),
        ];
      }

      // ---------- 高级 ----------
      const level = item => (item.ok ? 'ok' : item.level === 'warn' ? 'warn' : 'bad');
      const okCount = diagnostics ? (diagnostics.checks || []).filter(item => item.ok).length : 0;
      const diagnosticsList = diagnostics
        ? h('div', { key: 'diag-list', style: { ...column, gap: 4 } }, ...(diagnostics.checks || []).map(item => (item.ok
            ? h('div', { key: item.name, style: { ...row, gap: 6, fontSize: 13 } }, h('span', { style: dot('ok') }), h('span', { style: { fontSize: 13 } }, item.name))
            : h('div', { key: item.name, style: { ...column, gap: 2, paddingTop: 6, borderTop: '1px solid var(--dsw-alias-border-l1)' } },
                h('div', { key: 'k', style: { ...row, gap: 6 } },
                  h('span', { style: dot(level(item)) }),
                  h('span', { style: { fontSize: 13, fontWeight: 500 } }, item.name),
                  item.detail ? h('span', { style: { fontSize: 12.5, color: inkSoft } }, item.detail) : null),
                item.fix ? h('p', { style: { ...muted, paddingLeft: 16 } }, '处理：' + item.fix) : null))))
        : null;
      const modelInfo = modelState || status?.model || null;
      const modelProviders = modelInfo?.providers || [];
      const modelChoices = (modelInfo?.models || []).filter(item => item.provider === modelDraft.provider);
      const modelCard = card('a-model', 'DSH 模型', [
        note(modelInfo?.configured ? '当前使用：' + modelInfo.provider + ' / ' + modelInfo.model : (status?.sessionModel ? '还没指定：汇报会沿用当前会话的 ' + status.sessionModel.provider + ' / ' + status.sessionModel.model : '还没有指定模型：汇报会沿用当前 DSH 会话的模型。')),
        !modelInfo?.ready ? note('DSH 模型服务还没就绪：在 DSH 里发一次消息或重启后再点刷新。') : null,
        h('div', { key: 'model-grid', style: gridStyle },
          selectField('模型提供商', '', modelDraft.provider, [['', '请选择 DSH 提供商'], ...modelProviders.map(item => [item.id, item.name])], value => setModelDraft(old => ({ provider: value, model: '' }))),
          selectField('模型名称', '', modelDraft.model, [['', modelDraft.provider ? '请选择模型' : '先选提供商'], ...modelChoices.map(item => [item.id, item.name])], value => setModelDraft(old => ({ ...old, model: value })))),
        ...(modelInfo?.catalogErrors || []).filter(item => item.provider === modelDraft.provider).map(item => h('p', { key: 'model-err-' + item.provider, style: warn }, item.provider + '：' + item.message)),
        h('div', { key: 'model-actions', style: row },
          button('保存模型', 'model-save', async () => {
            if (!modelDraft.provider || !modelDraft.model) { setError('先选提供商和模型。'); return undefined; }
            const value = await perform('保存模型', () => api.request('/models/configure', { provider: modelDraft.provider, model: modelDraft.model }));
            if (value?.model) setModelState(value.model);
            await loadModels(true);
            return value;
          }, false, 'primary'),
          button('刷新模型目录', 'model-refresh', async () => { await loadModels(true); })),
      ], '只用 DSH 已配置的模型；汇报正文由它生成。');
      const advanced = [
        modelCard,
        card('a-diag', '自检', [
          h('div', { key: 'diag-actions', style: row },
            button(diagBusy ? '检查中…' : '开始自检', 'diagnostics', () => runDiagnostics(), diagBusy || disabled, 'primary'),
            diagnostics ? h('span', { key: 'diag-sum', style: { fontSize: 12.5, fontWeight: 500, color: diagnostics.ok ? '#1a7f37' : '#b42318' } }, '通过了 ' + okCount + ' / ' + (diagnostics.total || (diagnostics.checks || []).length) + ' 项') : null),
          diagnostics?.error ? h('p', { key: 'diag-err', style: warn }, '自检没跑完：' + diagnostics.error) : null,
          diagnostics && !diagnostics.error && diagnostics.ok === false ? note('下面标红的是没通过的项，按「处理」自查；改完再点一次。') : null,
          diagnosticsList,
          note('自检只读本机数据，不会发送任何内容。'),
        ]),
        card('a-version', '版本号', [
          h('div', { key: 'ver-row', style: { ...row, gap: 8 } },
            h('span', { key: 'ver-label', style: muted }, '当前版本'),
            h('strong', { key: 'ver-value', style: { fontSize: 13 } }, 'V1.0测试版')),
        ]),
      ];

      // ---------- 汇报日志 ----------
      const retention = view.advanced?.retentionDays || { wechat: 7, qq: 7 };
      const runs = status?.runs || [];
      const resultText = run => {
        if (run.result === 'fail' || run.ok === false) return '失败' + (run.error ? '：' + run.error : '');
        if (run.result === 'skip' || run.skipped) return '跳过' + (run.reason ? '：' + run.reason : '');
        return '完成 · ' + (run.groups?.length || 0) + ' 个群';
      };
      const sourceText = { manual: '手动', schedule: '自动', catchup: '补跑', retry: '重试' };
      // 老记录里 window 是字符串，新记录按对象读；都兼容。
      const runWindowText = run => {
        const win = run?.window;
        if (!win) return '';
        const text = typeof win === 'string' ? win : (win.text || ((win.start || '') + ' → ' + (win.end || '')));
        return String(text).trim();
      };
      const runRows = runs.slice(0, 30).map(run => h('div', { key: run.id || (run.at + run.platform), style: { ...column, gap: 3, borderBottom: '1px solid var(--dsw-alias-border-l1)', paddingBottom: 8 } },
        h('div', { style: row },
          h('span', { style: strong }, (run.at || '').replace('T', ' ').slice(0, 16)),
          h('span', { style: muted }, PLATFORM_LABEL[run.platform] + ' · ' + (sourceText[run.trigger] || run.trigger || '手动')),
          h('span', { style: { fontSize: 13 } }, resultText(run)),
          (run.result === 'fail' || run.ok === false) ? button('重试', 'retry-' + (run.id || run.at), async () => { const value = await perform('生成汇报', () => api.request('/run', { platform: run.platform, retryOf: run.id })); if (value) setRunResult(value); }) : null),
        runWindowText(run) ? note('时间范围：' + runWindowText(run)) : null));
      const reportDirs = Array.isArray(status?.reports) ? status.reports : [];
      const copyDir = async dir => {
        try {
          const clipboard = globalThis.navigator?.clipboard;
          if (!clipboard) throw new Error('no clipboard');
          await clipboard.writeText(dir);
          setNotice('路径已复制。'); setError('');
        } catch { setError('复制不了，可以手动选中路径复制：' + dir); }
      };
      const dirBox = platform => {
        const list = reportDirs.filter(item => item.platform === platform);
        return h('div', { key: 'dir-' + platform, style: { ...column, gap: 8, padding: '10px 12px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 10 } },
          h('div', { key: 'dir-head', style: row },
            h('span', { style: sectionTitle }, PLATFORM_LABEL[platform] + '报告目录'),
            button('清除文件', 'clear-' + platform, () => { setConfirmClear(platform); setNotice(''); setError(''); }, disabled)),
          confirmClear === platform ? h('div', { key: 'dir-confirm', style: { ...column, gap: 8, padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(217,83,79,0.35)', background: 'rgba(217,83,79,0.08)' } },
            h('span', { style: { color: '#a03030', fontSize: 13, fontWeight: 600 } }, '要删除' + PLATFORM_LABEL[platform] + '的全部报告文件吗？'),
            note('删除后不能恢复：账号目录下 reports 里所有日期的文件夹和文件都会清掉。'),
            h('div', { style: row },
              button('确认清除', 'clear-yes-' + platform, async () => {
                const value = await perform('清除报告文件', () => api.request('/reports/clear', { platform }));
                if (value) { setNotice('已清除 ' + PLATFORM_LABEL[platform] + '报告 ' + (value.files || 0) + ' 个文件。'); void refresh(); }
                setConfirmClear('');
              }, disabled, 'primary'),
              button('取消', 'clear-no-' + platform, () => setConfirmClear(''), disabled))) : null,
          list.length
            ? h('div', { key: 'dir-list', style: { ...column, gap: 8 } }, ...list.map(item => h('div', { key: item.dir, style: { ...column, gap: 4 } },
                h('div', { key: 'dir-row', style: row },
                  h('code', { style: { fontSize: 12.5, wordBreak: 'break-all', userSelect: 'all' } }, item.dir),
                  button('复制路径', 'copy-' + item.account, () => copyDir(item.dir))),
                note('账号 ' + item.account + ' · 每天一个日期子目录，里面是 .md / .html / .png。'))))
            : h('div', { key: 'dir-empty', style: { ...column, gap: 4 } },
                note('还没生成过报告，生成后会落在：'),
                h('code', { style: { fontSize: 12.5, wordBreak: 'break-all', userSelect: 'all' } }, (status?.paths?.accountsDir || '…') + '\\<账号>\\reports\\<日期>\\')),
        );
      };
      const logTab = [
        card('l-retention', '保留天数', [
          h('div', { key: 'ret-grid', style: gridStyle },
            numberField('微信汇报保留天数', '', retention.wechat ?? 7, [1, 3650], value => { stage({ advanced: { retentionDays: { wechat: Number(value) } } }); }),
            numberField('QQ 汇报保留天数', '', retention.qq ?? 7, [1, 3650], value => { stage({ advanced: { retentionDays: { qq: Number(value) } } }); })),
          changeBar(['advanced'], 'advanced', () => ({ advanced: pending.advanced })),
        ]),
        card('l-runs', '运行记录', [
          runRows.length ? h('div', { style: { ...column, gap: 10 } }, ...runRows) : note('还没有运行记录。'),
        ], undefined, button('清除', 'runs-clear', () => { void perform('清除运行记录', () => api.request('/runs/clear', {})); }, disabled)),
        card('l-history', '报告文件位置', [
          note('这里只给路径，不在页面里预览；「运行记录」里的每一轮都对应下面目录里的文件。'),
          h('div', { key: 'dir-boxes', style: column }, ...PLATFORMS.map(dirBox)),
        ]),
      ];

      const panels = {
        基础: h('div', { key: 'p-base', style: column }, ...basics),
        微信: h('div', { key: 'p-wx', style: column }, ...platformPanel('wechat')),
        QQ: h('div', { key: 'p-qq', style: column }, ...platformPanel('qq')),
        高级: h('div', { key: 'p-adv', style: column }, ...advanced),
        汇报日志: h('div', { key: 'p-log', style: column }, ...logTab),
      };

      return h('div', { style: { ...column, maxWidth: 880, paddingBottom: 32, gap: 14 } },
        h('div', { style: { ...column, gap: 4 } },
          h('h2', { style: pageTitle }, '群消息助手'),
          h('p', { style: muted }, '微信 / QQ 群消息汇总到 DSH 会话；只读本机聊天记录。')),
        error ? h('p', { role: 'alert', style: bannerFail }, error) : null,
        notice ? h('p', { role: 'status', style: bannerOk }, notice) : null,
        h('div', { role: 'tablist', 'aria-label': '设置分类', style: { ...row, gap: 6, paddingBottom: 8, marginTop: 2, borderBottom: '1px solid var(--dsw-alias-border-l1)' } }, ...tabs),
        panels[category],
      );
    }

    // ---------- 侧栏（dsh-better-sidebar）：只读汇报，设置仍只在设置页 ----------
    function BriefSidebar(props) {
      const [platform, setPlatform] = useState('wechat');
      const [reports, setReports] = useState([]);
      const [text, setText] = useState('');
      const [title, setTitle] = useState('');
      const [busy, setBusy] = useState('');
      const [error, setError] = useState('');
      const [loaded, setLoaded] = useState(false);
      const [tick, setTick] = useState(0);
      const apiRef = useRef(null);
      const api = () => {
        if (!apiRef.current) {
          let rpc = props.rpc;
          if (!rpc) { try { rpc = (props.ctx?.get?.('connection') || props.ctx?.connection)?.rpc; } catch { rpc = undefined; } }
          apiRef.current = createSettingsTransport(globalThis, rpc);
        }
        return apiRef.current;
      };
      useEffect(() => {
        let alive = true;
        setLoaded(false);
        setError('');
        const client = api();
        client.request('/state')
          .then(() => client.request('/reports/list?platform=' + platform))
          .then(value => {
            if (!alive) return;
            setReports(reportList(value));
            setLoaded(true);
          })
          .catch(failure => {
            if (!alive) return;
            setError(failure?.message || '读取汇报失败。');
            setLoaded(true);
          });
        return () => { alive = false; };
      }, [platform, tick]);
      const open = async item => {
        setBusy('打开');
        setError('');
        try {
          const value = await api().request('/reports/read?file=' + encodeURIComponent(item.file));
          setText(value?.text || value?.note || '这份报告不是文本格式，可以在文件里查看。');
          setTitle((item.date || '') + ' · ' + (item.name || ''));
        } catch (failure) {
          setError(failure?.message || '读取汇报失败。');
        } finally {
          setBusy('');
        }
      };
      const generate = async () => {
        setBusy('生成');
        setError('');
        try {
          const value = await api().request('/run', { platform, daysBack: 0 });
          const run = value?.run || {};
          setTitle('刚才的运行');
          setText(run.result === 'fail' ? '这次没有生成成功：' + (run.error || value?.error || '未知原因') : '已生成，可在上面打开查看。');
          const listed = await api().request('/reports/list?platform=' + platform);
          setReports(reportList(listed));
        } catch (failure) {
          setError(failure?.message || '生成汇报失败。');
        } finally {
          setBusy('');
        }
      };
      const rows = reports.slice(0, 60).map(item => h(Button, {
        key: item.file, type: 'button', size: 'sm', variant: 'outline', disabled: busy !== '',
        onClick: () => { void open(item); },
      }, (item.date || '') + ' · ' + (item.name || '') + ' · ' + (Math.round((item.bytes || 0) / 102.4) / 10) + ' KB'));
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10, height: '100%', overflow: 'auto', padding: '12px 12px 28px', fontSize: 13 } },
        h('div', { style: row },
          h('select', {
            'aria-label': '平台', style: { ...formControl, width: 'auto' }, value: platform,
            onChange: event => { setPlatform(event.target.value); setText(''); setTitle(''); },
          }, h('option', { value: 'wechat' }, '微信'), h('option', { value: 'qq' }, 'QQ')),
          h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: busy !== '', onClick: () => { void generate(); } }, busy === '生成' ? '生成中…' : '现在生成'),
          h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: busy !== '', onClick: () => setTick(value => value + 1) }, busy === '打开' ? '读取中…' : '刷新')),
        error ? h('p', { role: 'alert', style: warn }, error) : null,
        !loaded ? h('p', { style: muted }, '正在读取汇报…')
          : reports.length ? h('div', { style: { ...column, gap: 4 } }, ...rows)
          : h('p', { style: muted }, '还没有报告。先在「设置 → 群消息助手」跑一次，或等自动汇总。'),
        title ? h('h4', { style: { margin: '8px 0 0' } }, title) : null,
        text ? h('pre', { style: preStyle }, text) : null,
        h('p', { style: muted }, '采集群、过滤和自动汇总在「设置 → 群消息助手」里调整。'));
    }

    // 只有当 dsh-better-sidebar 装了并暴露 betterSidebar 时才挂这个页签；没装就静默跳过。
    function registerSidebarTab(ctx) {
      let tabRpc;
      try { tabRpc = (ctx.get?.('connection') || ctx.connection)?.rpc; } catch { tabRpc = undefined; }
      const tab = {
        id: 'wechat-brief:reports',
        title: () => '群消息汇报',
        description: () => '查看群消息助手生成的汇报（设置在「设置 → 群消息助手」）。',
        order: 60,
        single: true,
        component: props => h(BriefSidebar, { ...props, rpc: tabRpc }),
      };
      let done = false;
      const attempt = () => {
        if (done) return true;
        let service = null;
        try { service = ctx.get?.('betterSidebar') || null; } catch { service = null; }
        if (!service || typeof service.registerTab !== 'function') return false;
        const dispose = service.registerTab(tab);
        done = true;
        if (typeof ctx.effect === 'function') ctx.effect(() => dispose);
        return true;
      };
      if (attempt()) return;
      let tries = 0;
      const timer = setInterval(() => {
        if (attempt() || ++tries >= 300) clearInterval(timer);
      }, 500);
      if (timer && typeof timer.unref === 'function') timer.unref();
      const off = typeof ctx.on === 'function' ? ctx.on('internal/service', name => { if (name === 'betterSidebar') attempt(); }) : null;
      if (typeof ctx.effect === 'function') ctx.effect(() => () => {
        clearInterval(timer);
        if (typeof off === 'function') off();
      });
    }

    function apply(ctx) {
      let rpc;
      try { rpc = (ctx.get?.('connection') || ctx.connection)?.rpc; } catch { rpc = undefined; }
      const Page = rpc ? () => h(SettingsPage, { rpc, ctx }) : () => h(SettingsPage, { ctx });
      ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'wechat-group-brief', order: 17, label: () => '群消息助手' }, Page));
      registerSidebarTab(ctx);
    }

    return { name: 'wechat-group-brief-settings', inject: ['slots', 'connection'], apply, SettingsPage, BriefSidebar, createSettingsTransport };
  },
});