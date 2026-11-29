// 过滤流水线：复读机 → 去重间隔（秒）→ 文件类型 → 排除关键词 → 黑名单 → 上限采样。
// 顺序按说明书：全部采集 → 复读 → 去重 → 类型 → 排除词 → 黑名单 → 送模型。

export const MESSAGE_TYPES = ['text', 'image', 'sticker', 'voice', 'file', 'link', 'miniapp'];
// 设置页只开放这四类（说明书：只要文本、图片、表情、链接）；其余类型即使旧设置里为 true 也不再采集。
export const COLLECT_TYPES = ['text', 'image', 'sticker', 'link'];
export const QQ_EXTRA_TYPES = ['forward', 'redpacket', 'poke'];

const TYPE_ALIASES = {
  text: 'text', image: 'image', sticker: 'sticker', emoji: 'sticker',
  voice: 'voice', audio: 'voice', video: 'file', file: 'file',
  link: 'link', miniapp: 'miniapp', app: 'link', quote: 'text',
  forward: 'forward', redpacket: 'redpacket', poke: 'poke', system: 'other', other: 'other',
};

export function typeCategory(kind) {
  return TYPE_ALIASES[String(kind || '').toLowerCase()] || 'other';
}

export function normalizeFilterConfig(raw = {}) {
  const types = raw.types && typeof raw.types === 'object' ? raw.types : {};
  const enabled = new Set();
  for (const [k, v] of Object.entries(types)) if (v === true) { const c = typeCategory(k); if (c !== 'other') enabled.add(c); }
  // 只有设置里完全没给类型时才回落到默认（只采文本）；用户把所有类型都关掉就是「一条都不采集」。
  if (Object.keys(types).length === 0) enabled.add('text');
  const legacySeconds = Number.isFinite(Number(raw.dedupeMinutes)) ? Number(raw.dedupeMinutes) * 60 : NaN;
  return {
    types: enabled,
    repeatFilter: raw.repeatFilter !== false,
    dedupeSeconds: clamp(Number.isFinite(Number(raw.dedupeSeconds)) ? Number(raw.dedupeSeconds) : Number.isFinite(legacySeconds) ? legacySeconds : 60, 0, 86_400),
    exclude: toList(raw.exclude),
    blockSenders: toList(raw.blockSenders),
  };
}

function toList(value) {
  const arr = Array.isArray(value) ? value : String(value ?? '').split(/\r?\n/);
  return [...new Set(arr.map(v => String(v).trim()).filter(Boolean))];
}

function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo)); }

function hitsAny(text, words) {
  const low = String(text || '').toLowerCase();
  return words.some(w => low.includes(w.toLowerCase()));
}

export function applyFilters(messages, rawConfig = {}, { limitPerGroup = 2000 } = {}) {
  const cfg = normalizeFilterConfig(rawConfig);
  const dropped = { type: 0, keyword: 0, sender: 0, repeat: 0, dedupe: 0 };
  let list = [];
  for (const m of messages) {
    const cat = typeCategory(m.kind);
    if (cat === 'other' || !cfg.types.has(cat)) { dropped.type += 1; continue; }
    if (cfg.exclude.length && hitsAny(m.text, cfg.exclude)) { dropped.keyword += 1; continue; }
    const sender = String(m.sender || '');
    if (cfg.blockSenders.length && hitsAny(sender, cfg.blockSenders)) { dropped.sender += 1; continue; }
    list.push(m);
  }
  if (cfg.repeatFilter) {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const cur = list[i];
      if (out.length && out[out.length - 1].text === cur.text) continue;
      let runEnd = i;
      while (runEnd + 1 < list.length && list[runEnd + 1].text === cur.text) runEnd += 1;
      const run = list.slice(i, runEnd + 1);
      const senders = new Set(run.map(m => m.sender));
      if (run.length >= 3 && senders.size >= 2) { out.push(cur); dropped.repeat += run.length - 1; } else out.push(...run);
      i = runEnd;
    }
    list = out;
  }
  if (cfg.dedupeSeconds > 0) {
    const seen = new Map();
    const out = [];
    for (const m of list) {
      const key = m.sender + '\u0000' + m.text;
      const t = Date.parse(m.at) || 0;
      const prev = seen.get(key);
      if (prev !== undefined && t - prev <= cfg.dedupeSeconds * 1000) { dropped.dedupe += 1; continue; }
      seen.set(key, t);
      out.push(m);
    }
    list = out;
  }
  let sampled = false;
  if (list.length > limitPerGroup) {
    const step = list.length / limitPerGroup;
    const picked = [];
    for (let i = 0; i < limitPerGroup; i++) picked.push(list[Math.floor(i * step)]);
    list = picked;
    sampled = true;
  }
  return { messages: list, dropped, sampled, kept: list.length };
}

export function filterErrors(raw = {}) {
  const errors = [];
  const exclude = String(Array.isArray(raw.exclude) ? raw.exclude.join('\n') : raw.exclude ?? '');
  for (const [idx, line] of exclude.split(/\r?\n/).entries()) {
    const v = line.trim();
    if (v.length > 40) errors.push({ field: 'exclude', line: idx + 1, message: '第 ' + (idx + 1) + ' 行的写法有误，请检查' });
  }
  if (exclude.split(/\r?\n/).filter(v => v.trim()).length > 50) errors.push({ field: 'exclude', line: 0, message: '排除关键词最多 50 个' });
  return errors;
}
