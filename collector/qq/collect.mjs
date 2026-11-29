// QQ NT 群消息采集：账号发现、解密、群列表、按时间窗读消息。
import fs from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { decryptQqDb, readDbBytes, isQqDb } from './qqnt.mjs';
import { qqKeyFor } from '../key-store.mjs';

const QQ_ROOTS = () => {
  const home = homedir();
  const candidates = [];
  for (const drive of ['C:', 'D:', 'E:', 'F:']) {
    candidates.push(path.join(drive + '\\', 'Tencent Files'));
    candidates.push(path.join(drive + '\\', 'TencentFiles'));
  }
  candidates.push(path.join(home, 'Documents', 'Tencent Files'), path.join(home, 'Tencent Files'));
  return [...new Set(candidates)];
};

export function findQqAccounts() {
  const out = [];
  for (const root of QQ_ROOTS()) {
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || !/^\d{5,12}$/.test(e.name)) continue;
      const dbDir = path.join(root, e.name, 'nt_qq', 'nt_db');
      const msgDb = path.join(dbDir, 'nt_msg.db');
      if (!fs.existsSync(msgDb)) continue;
      let stat = null;
      try { stat = fs.statSync(msgDb); } catch {}
      out.push({ uin: e.name, dir: path.join(root, e.name), dbDir, msgDb, mtime: stat ? stat.mtimeMs : 0, bytes: stat ? stat.size : 0 });
    }
  }
  return out;
}

// 账号密钥：可能是 { passphrase } 或 { rawKeys: { '<salthex>': '<keyhex>' } }，由 resolveQqKeys 按库 salt 挑。
export function qqAccountKey(keys, uin) {
  return qqKeyFor(keys, uin);
}

export function qqPassphraseFor(keys, uin) {
  const entry = qqKeyFor(keys, uin);
  return typeof entry?.passphrase === 'string' && entry.passphrase.length >= 8 ? entry.passphrase : null;
}

function openPlain(SQL, plain) {
  const db = new SQL.Database(new Uint8Array(plain));
  db.exec('PRAGMA query_only = ON;');
  return db;
}

export function openQqDb(SQL, file, passphrase) {
  const buf = readDbBytes(file);
  if (!isQqDb(buf)) return { ok: false, error: '不是 QQ NT 数据库' };
  const r = decryptQqDb(buf, passphrase);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, db: openPlain(SQL, r.plain), pages: r.pages, bytes: buf.length };
}

function tableNames(db) {
  // group_info.db 里有 fts5 虚表，sql.js 未编 fts5 模块，任何触碰 schema 的操作都可能抛错，所以整体兜住。
  try {
    const res = db.exec("select name from sqlite_master where type='table'");
    return res.length ? res[0].values.map(r => String(r[0])) : [];
  } catch { return []; }
}

function columns(db, table) {
  try {
    const res = db.exec('PRAGMA table_info("' + table + '")');
    return res.length ? res[0].values.map(r => String(r[1])) : [];
  } catch { return []; }
}

function s(v) { if (v === null || v === undefined) return ''; if (v instanceof Uint8Array) { try { return new TextDecoder('utf-8').decode(v); } catch { return ''; } } return String(v); }

function uvarint(b, i) {
  // 用乘法累加，避免 32 位移位溢出成负数（负长度会让 i 倒退，进而死循环）。
  let r = 0, mul = 1, steps = 0;
  while (i < b.length && steps < 10) {
    const x = b[i]; i += 1; steps += 1;
    r += (x & 0x7f) * mul;
    if (!(x & 0x80)) return [r, i];
    mul *= 128;
  }
  return [null, i];
}

// 40800 = MsgBody：内部 repeated 40800 = MsgContent 段；段内 45002 类型、45101 文本、45402 文件名、
// 45411/45412 图片宽高、47413 引用摘要、47602 视频描述、48153 通话、47901 转发、80900 系统消息。
// 参考 _ref/qqmsg-adapted/.../references/field-map.md。
const TEXT_FIELD = 45101;
const IMAGE_EXT = /^(jpg|jpeg|png|gif|webp|bmp)$/;
const VIDEO_EXT = /^(mp4|mov|avi|mkv)$/;

function parseFields(b) {
  const out = [];
  let i = 0;
  while (i < b.length) {
    let tag; [tag, i] = uvarint(b, i);
    if (tag === null) break;
    const fn = Math.floor(tag / 8), wt = tag % 8;
    if (wt === 0) {
      const r = uvarint(b, i);
      if (r[0] === null) break;
      out.push({ n: fn, wt: 0, v: r[0] }); i = r[1];
    } else if (wt === 2) {
      let len; [len, i] = uvarint(b, i);
      if (len === null || len < 0 || len > b.length - i) break;
      out.push({ n: fn, wt: 2, v: b.subarray(i, i + len) }); i += len;
    } else if (wt === 5) {
      if (i + 4 > b.length) break;
      out.push({ n: fn, wt: 5, v: b.subarray(i, i + 4) }); i += 4;
    } else if (wt === 1) {
      if (i + 8 > b.length) break;
      out.push({ n: fn, wt: 1, v: b.subarray(i, i + 8) }); i += 8;
    } else break;
  }
  return out;
}

function fieldStr(fields, num) {
  for (const f of fields) {
    if (f.n !== num || f.wt !== 2) continue;
    try { return new TextDecoder('utf-8').decode(f.v).trim(); } catch { return ''; }
  }
  return '';
}

function fieldInt(fields, num) {
  for (const f of fields) if (f.n === num && f.wt === 0) return f.v;
  return null;
}

function hasAny(fields, nums) { return fields.some(f => nums.includes(f.n)); }

function segmentText(fields) {
  const parts = [];
  const text = fieldStr(fields, TEXT_FIELD);
  const ctype = fieldInt(fields, 45002);
  const filename = fieldStr(fields, 45402);
  const w = fieldInt(fields, 45411), h = fieldInt(fields, 45412);
  const video = fieldStr(fields, 47602);
  const call = fieldStr(fields, 48153);
  const reply = fieldStr(fields, 47413);
  const fwd = fieldStr(fields, 47901);
  const sys = fieldStr(fields, 80900);
  const quoted = hasAny(fields, [47401, 47402, 47413]);
  if (text) parts.push((quoted ? '[回复] ' : '') + text);
  if (filename) {
    const ext = (filename.split('.').pop() || '').toLowerCase();
    if ((w && h) || IMAGE_EXT.test(ext)) parts.push('[图片]');
    else if (VIDEO_EXT.test(ext)) parts.push('[视频]');
    else parts.push('[文件]');
  }
  if (video && !text) parts.push('[视频] ' + video);
  if (call) parts.push('[通话] ' + call);
  if (reply && !text) parts.push('[引用] ' + reply);
  if (fwd && !text) parts.push('[转发] ' + fwd);
  if (sys && !text) parts.push('[系统] ' + sys);
  if (!parts.length) {
    if (quoted) parts.push('[回复引用]');
    else if (hasAny(fields, [80900, 80810])) parts.push('[系统消息]');
    else if (ctype === 6 && hasAny(fields, [47601])) parts.push('[表情]');
    else parts.push('[其他消息]');
  }
  return parts.join(' ').trim();
}

export function qqMessageText(blob) {
  if (!blob || !blob.length) return '';
  const top = parseFields(blob);
  const out = [];
  for (const f of top) {
    if (f.n === 40800 && f.wt === 2) out.push(segmentText(parseFields(f.v)));
    else if (f.n === 80900 && f.wt === 2) {
      const t = fieldStr([f], 80900);
      if (t) out.push('[系统] ' + t);
    }
  }
  const merged = out.filter(Boolean).join(' ').trim();
  return merged || segmentText(top);
}

export function listQqGroups({ msgDb }) {
  const groups = new Map();
  for (const t of tableNames(msgDb)) {
    if (!t.startsWith('group_msg_table')) continue;
    const cols = columns(msgDb, t);
    if (!cols.includes('40030')) continue;
    // 分组统计顺手带上条数和最后一条时间：distinct 本来就要扫一遍，多取两列几乎不花时间。
    const timeCol = cols.includes('40050') ? ', max("40050")' : '';
    let res;
    try { res = msgDb.exec('select "40030", count(*)' + timeCol + ' from "' + t + '" group by "40030"'); } catch { continue; }
    for (const row of (res[0]?.values ?? [])) {
      const code = s(row[0]);
      if (!code || code === '0') continue; // 40030 = 0 是本地占位行，不是真群
      const messages = Number(row[1]) || 0;
      const lastMs = Number(row[2]) > 0 ? Number(row[2]) * 1000 : 0;
      const prev = groups.get(code);
      groups.set(code, {
        key: code,
        name: 'QQ群' + code,
        messages: (prev?.messages ?? 0) + messages,
        lastMessageAt: Math.max(prev?.lastMessageAt ?? 0, lastMs) || null,
      });
    }
  }
  return [...groups.values()];
}

export function applyQqGroupNames(groups, infoDb) {
  if (!infoDb) return groups;
  const names = new Map();
  // QQ NT 的群名在 group_list / group_detail_info_ver1 的 [60007]，群号在 [60001]；
  // 这两张表的 fts5 影子表在 sql.js 里碰不得，所以只按显式列读。
  for (const t of ['group_list', 'group_detail_info_ver1']) {
    const cols = columns(infoDb, t);
    if (!cols.includes('60001') || !cols.includes('60007')) continue;
    try {
      const res = infoDb.exec('select "60001","60007" from "' + t + '"');
      for (const row of (res[0]?.values ?? [])) {
        const gid = s(row[0]), nm = s(row[1]).trim();
        if (gid && nm && !names.has(gid)) names.set(gid, nm);
      }
    } catch {}
  }
  // 其余表（含 fts5 影子表）一律不碰：sql.js 没有 fts5 模块，整表 select 会卡死。
  return groups.map(g => ({ ...g, name: names.get(g.key) || g.name }));
}

export function qqUidNames(profileDb) {
  const names = new Map();
  if (!profileDb) return names;
  // profile_info_v6：[1000] 是 uid（u_ 开头），[20002] 是昵称；只读这两列，别碰 fts5 影子表。
  const tables = tableNames(profileDb).filter(t => !/fts/.test(t));
  for (const t of tables) {
    const cols = columns(profileDb, t);
    if (!cols.includes('1000') || !cols.includes('20002')) continue;
    try {
      const res = profileDb.exec('select "1000","20002" from "' + t + '" limit 50000');
      for (const row of (res[0]?.values ?? [])) {
        const uid = s(row[0]), nick = s(row[1]);
        if (/^u_/.test(uid) && nick && !names.has(uid)) names.set(uid, nick);
      }
    } catch {}
  }
  return names;
}

const MAX_TEXT = 600;

export function readQqMessages({ msgDb, groupCode, groupName, startSec, endSec, limit = 2000, uidNames, selfUin, myNickname = '' }) {
  const messages = [];
  for (const t of tableNames(msgDb)) {
    if (!t.startsWith('group_msg_table')) continue;
    const cols = columns(msgDb, t);
    if (!['40800', '40020', '40030', '40050'].every(c => cols.includes(c))) continue;
    const stmt = 'select "40800","40020","40030","40050","40050" as ts from "' + t + '" where "40030" = ? and "40050" >= ? and "40050" < ? order by "40050" asc limit ' + Math.max(1, Math.floor(limit));
    let res;
    try { res = msgDb.exec(stmt, [String(groupCode), Math.floor(startSec), Math.ceil(endSec)]); } catch { continue; }
    if (!res.length) continue;
    for (const row of res[0].values) {
      const blob = row[0] instanceof Uint8Array ? row[0] : new Uint8Array();
      const sender = s(row[1]);
      const ts = Number(row[3]) || 0;
      const text = qqMessageText(blob);
      const kind = text ? (text.includes('[图片]') || /\[图片\]/.test(text) ? 'image' : 'text') : 'other';
      const senderName = uidNames.get(sender) || sender || '未知';
      messages.push({
        id: 'qq:' + groupCode + ':' + ts + ':' + messages.length,
        platform: 'qq',
        groupKey: String(groupCode),
        groupName,
        senderId: sender,
        sender: senderName,
        isSelf: selfUin ? senderName === selfUin || sender === 'u_' + selfUin : false,
        at: new Date(ts * 1000).toISOString(),
        local: formatLocal(ts),
        kind: text ? kind : 'other',
        text: text ? text.slice(0, MAX_TEXT) : '[非文字消息]',
        mentionMe: Boolean(myNickname && text && text.includes('@' + myNickname)),
      });
    }
  }
  messages.sort((a, b) => a.at.localeCompare(b.at));
  return messages;
}

function formatLocal(sec) {
  const d = new Date((sec + 8 * 3600) * 1000);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}
