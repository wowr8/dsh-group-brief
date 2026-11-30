// 投递层：把整轮报告作为一条用户消息送进指定 DSH 会话。
// DSH 的用法（同 dsh-better-sidebar 的侧边对话实现）：
//   agent = ctx.get('agents').get(sessionId)，冷会话再走 ctx.get('sessionController').resolveAgent(sessionId)
//   message = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
//   agent.followup(message)
// createUserMessage 来自 @deepseek-ai/dsh-llm，插件与宿主同进程，可用裸包名解析。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const LLM_SPECIFIER = '@deepseek-ai/dsh-llm';
let llmPromise = null;

// 插件装在 profile 目录之外（或经 junction 链接）时，裸包名解析不到宿主自带的 @deepseek-ai/dsh-llm；
// 这时改用宿主安装目录里的 package.json 作锚点解析，再按文件 URL 引入。
function hostAnchors() {
  const anchors = [];
  const resources = process.resourcesPath;
  if (resources) anchors.push(path.join(resources, "app.asar", "dsh", "package.json"));
  anchors.push(path.join(path.dirname(process.execPath), "resources", "app.asar", "dsh", "package.json"));
  return anchors;
}

async function importHostModule(specifier) {
  try { return await import(specifier); } catch { /* 落到宿主锚点解析 */ }
  for (const anchor of hostAnchors()) {
    try {
      const resolved = createRequire(anchor).resolve(specifier);
      return await import(pathToFileURL(resolved).href);
    } catch { /* 试下一个锚点 */ }
  }
  return null;
}

export function loadLlm() {
  if (!llmPromise) llmPromise = importHostModule(LLM_SPECIFIER).catch(() => null);
  return llmPromise;
}

function safeGet(ctx, name) {
  try { return ctx.get(name) ?? null; } catch { return null; }
}

export class DeliveryService {
  constructor({ ctx, paths, probeCacheFile, llmLoader } = {}) {
    this.ctx = ctx ?? null;
    this.llmLoader = llmLoader ?? loadLlm;
    this.paths = paths;
    this.probeCacheFile = probeCacheFile;
    this.lastSessionId = null;
  }

  sessionFile() { return path.join(this.paths.stateDir, 'session.json'); }

  // 工具执行时记下当前会话；定时汇报没有调用方时用它投递。
  rememberSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return this.storedSession();
    if (sessionId !== this.lastSessionId) {
      this.lastSessionId = sessionId;
      try {
        fs.mkdirSync(this.paths.stateDir, { recursive: true });
        fs.writeFileSync(this.sessionFile(), JSON.stringify({ sessionId, at: new Date().toISOString() }, null, 2) + '\n');
      } catch { /* 记不住会话不影响本次投递 */ }
    }
    return this.lastSessionId;
  }

  storedSession() {
    if (this.lastSessionId) return this.lastSessionId;
    try {
      const raw = JSON.parse(fs.readFileSync(this.sessionFile(), 'utf8'));
      if (typeof raw?.sessionId === 'string' && raw.sessionId) this.lastSessionId = raw.sessionId;
    } catch { /* 还没有记录过会话 */ }
    return this.lastSessionId;
  }

  targetSessionId(preferred) {
    return typeof preferred === 'string' && preferred ? preferred : this.storedSession();
  }

  liveAgent(sessionId) {
    const agents = safeGet(this.ctx, 'agents');
    if (!agents || typeof agents.get !== 'function') return null;
    if (sessionId) {
      try { return agents.get(sessionId) ?? null; } catch { return null; }
    }
    // 没指定会话时只在唯一活动助手的情况下才敢用。
    try {
      const listed = typeof agents.list === 'function' ? agents.list() : null;
      const items = Array.isArray(listed) ? listed : (listed && typeof listed === 'object' ? Object.values(listed) : []);
      return items.length === 1 ? items[0] ?? null : null;
    } catch { return null; }
  }

  async resumeAgent(sessionId) {
    if (!sessionId) return null;
    const controller = safeGet(this.ctx, 'sessionController');
    if (!controller || typeof controller.resolveAgent !== 'function') return null;
    try {
      const resolved = await controller.resolveAgent(sessionId);
      return resolved?.agent ?? null;
    } catch { return null; }
  }

  // 同步探测（设置页与自检直接读），不做任何投递。
  probe() {
    const agents = safeGet(this.ctx, 'agents');
    const controller = safeGet(this.ctx, 'sessionController');
    const sessionId = this.targetSessionId('');
    const live = this.liveAgent(sessionId);
    const service = Boolean(agents || controller);
    let detail;
    if (!service) detail = '当前 DSH 版本没有会话服务，结果会留在待发收件箱';
    else if (live) detail = '可用：会向运行中的会话追加一条消息';
    else if (sessionId) detail = '目标会话当前没有在跑，投递时会尝试唤起';
    else detail = '还没有记录会话，先在对话里用一次本插件工具';
    return { ok: service, via: service ? 'agents.followup' : null, sessionId: sessionId ?? null, live: Boolean(live), detail, probedAt: new Date().toISOString() };
  }

  // 落盘兜底：整轮消息与 manifest 写进 inbox，投递成败都留记录。
  spool({ runId, text, files, meta }) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(this.paths.inboxDir, stamp + '-' + String(runId || '').slice(0, 8));
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'message.md'), String(text || ''));
      const manifest = { runId, at: new Date().toISOString(), text, files: files || [], meta: meta || {} };
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
      this.appendPending({ runId, at: manifest.at, dir, files: (files || []).map((f) => f.file || f), delivered: false });
      return { ok: true, dir };
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
  }

  pendingFile() { return path.join(this.paths.stateDir, 'pending-delivery.json'); }

  readPending() {
    try { return JSON.parse(fs.readFileSync(this.pendingFile(), 'utf8')); } catch { return { entries: [] }; }
  }

  appendPending(entry) {
    const state = this.readPending();
    const entries = Array.isArray(state.entries) ? state.entries : [];
    entries.push(entry);
    try { fs.writeFileSync(this.pendingFile(), JSON.stringify({ entries: entries.slice(-200) }, null, 2) + '\n'); } catch { /* 收件箱写不进去也不影响投递 */ }
  }

  markPending(runId, patch) {
    const state = this.readPending();
    const entries = Array.isArray(state.entries) ? state.entries : [];
    for (const entry of entries) if (entry.runId === runId) Object.assign(entry, patch);
    try { fs.writeFileSync(this.pendingFile(), JSON.stringify({ entries }, null, 2) + '\n'); } catch { /* 同上 */ }
  }

  // 把报告文件存成 DSH 附件，聊天里显示为可点开的文件卡片；失败时退回 Markdown 文件链接。
  async buildFileBlocks(files, signal) {
    const attachments = safeGet(this.ctx, 'attachments');
    const blocks = [];
    const fallback = [];
    for (const item of files) {
      const file = typeof item === 'string' ? item : item?.file;
      if (!file) continue;
      signal?.throwIfAborted();
      try {
        if (typeof attachments?.saveFile === 'function') {
          const ref = await attachments.saveFile({ data: fs.readFileSync(file), name: path.basename(file), signal });
          blocks.push({ type: 'file', attachment: ref });
          continue;
        }
      } catch { /* 附件服务不可用就退回链接 */ }
      fallback.push(file);
    }
    return { blocks, fallback };
  }

  markdownFileLink(file) {
    const name = path.basename(file).replace(/[\[\]]/g, '');
    return '- [' + name + '](<' + String(file).replace(/\\/g, '/') + '>)';
  }

  // 失败不抛：返回结构化结果，调用方据此标 ok / fail。
  async send({ runId, sessionId, text, files = [], signal } = {}) {
    const spooled = this.spool({ runId, text, files, meta: { sessionId } });
    const targetId = this.targetSessionId(sessionId);
    const { blocks, fallback } = await this.buildFileBlocks(files, signal);
    let body = String(text || '');
    if (blocks.length) body += '\n\n报告文件见下方附件。';
    if (fallback.length) body += (body ? '\n\n' : '') + '报告文件：\n' + fallback.map((file) => this.markdownFileLink(file)).join('\n');
    const content = [{ type: 'text', text: body }, ...blocks];
    const llm = await this.llmLoader();
    if (!llm?.createUserMessage) {
      return { ok: false, spooled, via: null, error: '当前 DSH 版本取不到消息构造函数，整轮结果已保存到待发收件箱。' };
    }
    let agent = this.liveAgent(targetId);
    if (!agent) agent = await this.resumeAgent(targetId);
    if (!agent) {
      return { ok: false, spooled, via: null, error: targetId ? '目标会话当前没有运行中的助手，结果已保存到待发收件箱。' : '还没有记录投递会话，先在对话里用一次本插件工具。' };
    }
    try {
      signal?.throwIfAborted();
      const message = llm.createUserMessage({ content, source: { kind: 'user' } });
      await agent.followup(message);
      this.markPending(runId, { delivered: true, via: 'agents.followup', sessionId: targetId, at: new Date().toISOString() });
      return { ok: true, via: 'agents.followup', sessionId: targetId, spooled };
    } catch (error) {
      return { ok: false, spooled, via: null, error: '投递失败：' + String(error?.message ?? error).slice(0, 200) };
    }
  }
}
