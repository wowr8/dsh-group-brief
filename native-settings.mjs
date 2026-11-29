// 原生设置路由：复用 DSH 已认证的 WebServer，只接受本机页面；写操作要求一次性 token。
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const PREFIX = '/api/wechat-brief';
const TOKEN_HEADER = 'x-wechat-brief-token';

const send = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(value));
};

async function body(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw Object.assign(new Error('只接收 JSON 设置。'), { status: 400 });
  let size = 0;
  const chunks = [];
  for await (const bytes of req) {
    size += bytes.length;
    chunks.push(bytes);
    if (size > 262_144) throw Object.assign(new Error('设置请求过长。'), { status: 413 });
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw 0;
    return value;
  } catch { throw Object.assign(new Error('设置必须是 JSON 对象。'), { status: 400 }); }
}

function pick(input, allowed) {
  for (const key of Object.keys(input)) if (!allowed.includes(key)) throw Object.assign(new Error('设置只接收：' + allowed.join('、') + '。'), { status: 400 });
  return input;
}

const PLATFORMS = ['wechat', 'qq'];

// 报告只允许读：解析真实路径（拦软链接越界）后必须落在 accountsDir 里。
function safeReportFile(file, root) {
  if (typeof file !== 'string' || !file.trim() || file.length > 4096) return null;
  const real = target => {
    const abs = path.resolve(target);
    try { return fs.realpathSync.native(abs); } catch { return abs; }
  };
  const resolved = real(file);
  const base = real(root);
  if (!base) return null;
  return resolved.startsWith(base + path.sep) ? resolved : null;
}

function clampDaysBack(value) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.min(3, Math.max(0, Math.trunc(n)));
}

function groupList(value) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) return undefined;
  return value.filter(v => typeof v === 'string' && v && v.length <= 120).slice(0, 200);
}

export function createNativeSettingsRoute({ getService } = {}) {
  const token = randomBytes(32).toString('hex');
  const sameToken = supplied => typeof supplied === 'string' && /^[a-f0-9]{64}$/.test(supplied) && timingSafeEqual(Buffer.from(supplied), Buffer.from(token));
  return {
    kind: 'prefix',
    path: PREFIX,
    async handler(req, res) {
      try {
        const host = req.headers.host;
        if (!host || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host)) return send(res, 403, { error: '设置页只接受本机来源。' });
        const origin = (req.socket?.encrypted ? 'https' : 'http') + '://' + host;
        const url = new URL(req.url, origin);
        if (url.origin !== origin || (req.headers.origin && req.headers.origin !== origin) || ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return send(res, 403, { error: '拒绝跨来源设置请求。' });

        const service = await getService();

        if (req.method === 'GET' && url.pathname === PREFIX + '/state') {
          return send(res, 200, { token, settings: service.loadSettings(), status: service.state() });
        }
        if (req.method === 'GET' && url.pathname === PREFIX + '/reports/list') {
          const platform = url.searchParams.get('platform') || '';
          if (platform && !PLATFORMS.includes(platform)) return send(res, 400, { error: '平台参数不对。' });
          return send(res, 200, service.reportsList({ platform: platform || undefined }));
        }
        if (req.method === 'GET' && url.pathname === PREFIX + '/reports/read') {
          const file = url.searchParams.get('file');
          if (file) {
            const resolved = safeReportFile(file, service.paths.accountsDir);
            if (!resolved) return send(res, 403, { error: '只能读取插件生成的报告。' });
            return send(res, 200, service.reportRead({ file: resolved }));
          }
          const date = url.searchParams.get('date') || '';
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { error: '日期格式应为 YYYY-MM-DD。' });
          return send(res, 200, service.reportRead({ date }));
        }
        if (req.method === 'GET' && url.pathname === PREFIX + '/runs') {
          return send(res, 200, { ok: true, runs: service.runs().slice(0, 100) });
        }
        if (req.method === 'GET' && url.pathname === PREFIX + '/models') {
          const model = await service.modelCatalog({ force: url.searchParams.get('refresh') === '1' });
          return send(res, 200, { ok: true, model });
        }
        if (req.method === 'GET' && url.pathname === PREFIX + '/qq/capture') {
          return send(res, 200, { ok: true, capture: service.qqCaptureState() });
        }
        if (req.method !== 'POST') return send(res, 404, { error: '设置地址不存在。' });
        if (!sameToken(req.headers[TOKEN_HEADER])) return send(res, 403, { error: '请刷新设置页后重试。' });

        const route = url.pathname.slice(PREFIX.length);
        const input = await body(req);
        if (route === '/settings/configure') {
          pick(input, ['global', 'base', 'schedule', 'wechat', 'qq', 'advanced']);
          const value = service.saveSettings(input);
          return send(res, 200, { ok: true, settings: value });
        }
        if (route === '/runs/clear') {
          // 只清设置页显示：runs.json 保留，wx_runs 仍可查全部。
          return send(res, 200, service.clearRunsView());
        }
        if (route === '/models/configure') {
          pick(input, ['provider', 'model']);
          const model = await service.modelConfigure(input);
          return send(res, 200, { ok: true, model });
        }
        if (route === '/groups/list') {
          pick(input, ['platform']);
          const platform = input.platform || 'wechat';
          if (!PLATFORMS.includes(platform)) return send(res, 400, { error: '平台参数不对。' });
          return send(res, 200, await service.listGroups({ platform }));
        }
        if (route === '/groups/set') {
          pick(input, ['platform', 'rooms', 'mode']);
          const platform = input.platform || 'wechat';
          if (!PLATFORMS.includes(platform)) return send(res, 400, { error: '平台参数不对。' });
          const value = service.setGroups({ platform, rooms: groupList(input.rooms) ?? [], mode: input.mode || 'replace' });
          return send(res, value.ok === false ? 400 : 200, value);
        }
        if (route === '/run') {
          pick(input, ['platform', 'daysBack', 'groups', 'retryOf']);
          const platform = input.platform || 'wechat';
          if (!PLATFORMS.includes(platform)) return send(res, 400, { error: '平台参数不对。' });
          const retryOf = typeof input.retryOf === 'string' && input.retryOf.length <= 64 ? input.retryOf : null;
          const window = retryOf ? undefined : service.buildWindow({ daysBack: clampDaysBack(input.daysBack) });
          const value = await service.runBrief({ platform, trigger: 'manual', window, groups: groupList(input.groups), retryOf });
          return send(res, value.ok === false ? 400 : 200, value);
        }
        if (route === '/brief/run') {
          // 兼容旧按钮：不带平台时跑微信
          const platform = PLATFORMS.includes(input.platform) ? input.platform : 'wechat';
          const value = await service.runBrief({ platform, trigger: 'manual', window: service.buildWindow({ daysBack: 0 }) });
          return send(res, value.ok === false ? 400 : 200, value);
        }
        if (route === '/diagnostics') {
          return send(res, 200, await service.diagnostics({}));
        }
        if (route === '/reports/clear') {
          pick(input, ['platform']);
          const platform = input.platform || '';
          if (!PLATFORMS.includes(platform)) return send(res, 400, { error: '平台参数不对。' });
          return send(res, 200, service.clearReports({ platform }));
        }
        if (route === '/qq/capture') {
          pick(input, ['seconds']);
          const value = service.startQqCapture({ seconds: input.seconds });
          return send(res, value.ok === false ? 400 : 200, value);
        }
        if (route === '/qq/capture/stop') {
          return send(res, 200, { ok: true, capture: service.stopQqCapture() });
        }
        if (route === '/qq/key') {
          pick(input, ['uin', 'passphrase']);
          if (typeof input.passphrase !== 'string' || input.passphrase.length > 128) return send(res, 400, { error: '口令格式不对。' });
          if (input.uin !== undefined && input.uin !== null && (typeof input.uin !== 'string' || input.uin.length > 32)) return send(res, 400, { error: '账号格式不对。' });
          const value = await service.saveQqKey({ uin: input.uin || undefined, passphrase: input.passphrase });
          return send(res, value.ok === false ? 400 : 200, value);
        }
        return send(res, 404, { error: '设置地址不存在。' });
      } catch (error) {
        return send(res, Number.isInteger(error?.status) ? error.status : 500, { error: error?.message || String(error) });
      }
    },
  };
}
