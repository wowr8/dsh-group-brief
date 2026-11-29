// 微信本地库只读访问：解密 → 打开 → 群/消息查询 → 消息归一化。
// 事实依据：真实 4.2.1.8 库，Msg_<md5(群username)> 分表；message_content 为 ZSTD 压缩；
// 群消息正文形如 "<发送者wxid>:\n<内容>"；real_sender_id 经 message_resource.SenderName2Id 反查。
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import initSqlJs from 'sql.js';
import zlib from 'node:zlib';
import { decryptWechatDb, deriveKeyFromMaster, mergeWal } from './sqlcipher.mjs';
import { keyForDb } from '../key-store.mjs';

const ZSTD_MAGIC = 0x28b52ffd;
const MAX_TEXT = 600;

// 微信库时间是 Unix 秒；给人看用本地时间（默认 +08:00，可用 WECHAT_BRIEF_TZ_OFFSET 覆盖小时数）。
const TZ_OFFSET_HOURS = Number(process.env.WECHAT_BRIEF_TZ_OFFSET ?? 8);
const TZ_OFFSET_SEC = (Number.isFinite(TZ_OFFSET_HOURS) ? TZ_OFFSET_HOURS : 8) * 3600;

export function md5Hex(s) {
  return crypto.createHash('md5').update(s, 'utf8').digest('hex');
}

function decompress(raw) {
  if (!raw || raw.length < 4) return '';
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  if (buf.readUInt32BE(0) === ZSTD_MAGIC) {
    try {
      if (typeof zlib.zstdDecompressSync === 'function') return zlib.zstdDecompressSync(buf).toString('utf8');
    } catch {
      return '';
    }
    return '';
  }
  return buf.toString('utf8');
}

export async function createSql() {
  return initSqlJs();
}

export function openEncryptedDb(SQL, dbPath, keys) {
  let buf;
  try {
    buf = readFileSync(dbPath);
  } catch (error) {
    return { ok: false, error: '读取失败：' + error.message };
  }
  let plain = null;
  let hex = keyForDb(keys, dbPath);
  if (hex) plain = decryptWechatDb(buf, Buffer.from(hex, 'hex'));
  // 按路径缓存的库密钥失效（库被重建/换 salt）时，用候选池里的主密钥重新派生兜底
  if (!plain) {
    const pool = Array.isArray(keys?.candidates) ? keys.candidates : [];
    for (const candidate of pool) {
      const derived = deriveKeyFromMaster(Buffer.from(candidate, 'hex'), buf.subarray(0, 4096));
      if (!derived) continue;
      const p = decryptWechatDb(buf, derived);
      if (p) { plain = p; hex = derived.toString('hex'); break; }
    }
  }
  if (!plain) return { ok: false, error: hex ? '解密失败（密钥与页校验不匹配）：' + dbPath : '缺少该库密钥：' + dbPath };
  let applied = 0;
  try {
    const merged = mergeWal(plain, Buffer.from(hex, 'hex'), dbPath + '-wal', { salt: buf.subarray(0, 16) });
    plain = merged.plain;
    applied = merged.applied;
  } catch { /* WAL 异常不影响主库读取 */ }
  return { ok: true, db: new SQL.Database(plain), bytes: buf.length, walPages: applied };
}

const tableNames = (db) => (db.exec("SELECT name FROM sqlite_master WHERE type='table'")[0]?.values ?? []).map((r) => r[0]);

// 群列表：contact.db 的 chat_room + contact 备注/昵称；同时统计各群在消息分库里的表与条数。
export function listGroups({ contactDb, messageDbs = [] }) {
  const names = new Map();
  const rows = contactDb.exec('SELECT username, nick_name, remark FROM contact')[0]?.values ?? [];
  for (const [username, nick, remark] of rows) names.set(username, { nickName: nick || '', remark: remark || '' });
  const rooms = (contactDb.exec('SELECT username FROM chat_room')[0]?.values ?? []).map((r) => r[0]);
  const stats = new Map();
  for (const db of messageDbs) {
    for (const t of tableNames(db)) {
      if (!/^Msg_/i.test(t)) continue;
      const cnt = db.exec('SELECT COUNT(*), MAX(create_time) FROM "' + t + '"')[0]?.values?.[0] ?? [0, 0];
      stats.set(t.toLowerCase(), { rows: cnt[0] || 0, lastTime: cnt[1] || 0 });
    }
  }
  const out = [];
  for (const username of rooms) {
    const table = 'Msg_' + md5Hex(username);
    const st = stats.get(table.toLowerCase());
    const info = names.get(username) || { nickName: '', remark: '' };
    out.push({
      username,
      name: info.remark || info.nickName || username,
      nickName: info.nickName,
      remark: info.remark,
      hasMessages: !!st,
      rows: st?.rows ?? 0,
      lastMessageAt: st?.lastTime ? new Date(st.lastTime * 1000).toISOString() : null,
    });
  }
  out.sort((a, b) => (b.lastMessageAt || '').localeCompare(a.lastMessageAt || ''));
  return out;
}

export function buildSenderMap(resourceDb) {
  const map = new Map();
  if (!resourceDb) return map;
  try {
    for (const [id, name] of resourceDb.exec('SELECT rowid, user_name FROM SenderName2Id')[0]?.values ?? []) map.set(Number(id), String(name));
  } catch { /* 表缺失时忽略 */ }
  return map;
}

// 联系人昵称：contact.db 的 contact 表（username → 备注/昵称）。
// 报告里的「负责人」以前直接显示 wxid，就是因为只用 message_resource 的 SenderName2Id 兜底。
export function buildContactNameMap(contactDb) {
  const map = new Map();
  if (!contactDb) return map;
  try {
    const rows = contactDb.exec('SELECT username, nick_name, remark FROM contact')[0]?.values ?? [];
    for (const [username, nickName, remark] of rows) {
      const name = String(remark ?? '').trim() || String(nickName ?? '').trim();
      if (username && name) map.set(String(username), name);
    }
  } catch { /* 表缺失时忽略 */ }
  return map;
}

function xmlField(xml, tag) {
  const m = xml.match(new RegExp('<' + tag + '>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</' + tag + '>'));
  return m ? m[1] : '';
}

function unescapeXml(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

// 把一行消息解释成 {kind, text}。kind: text/image/voice/video/emoji/link/file/system/other
export function describeMessage({ localType, content }) {
  const raw = String(content || '');
  const lt = Number(localType) || 0;
  const sub = Math.floor(lt / 4294967296); // 高 32 位：appmsg 子类型
  const base = lt % 4294967296; // 低 32 位：主类型
  if (base === 1) {
    const t = raw.trim();
    return { kind: 'text', text: t ? unescapeXml(t) : '' };
  }
  if (base === 3) return { kind: 'image', text: '[图片]' };
  if (base === 34) return { kind: 'voice', text: '[语音]' };
  if (base === 43) return { kind: 'video', text: '[视频]' };
  if (base === 47) return { kind: 'emoji', text: '[表情]' };
  if (base === 42) return { kind: 'card', text: '[名片]' };
  if (base === 48) return { kind: 'location', text: '[位置]' };
  if (base === 49) {
    const title = xmlField(raw, 'title');
    const type = xmlField(raw, 'type') || (sub === 57 ? '57' : '');
    if (title) {
      if (type === '6') return { kind: 'file', text: '[文件] ' + unescapeXml(title) };
      if (type === '19') return { kind: 'forward', text: '[合并转发] ' + unescapeXml(title) };
      if (type === '33' || type === '36') return { kind: 'miniapp', text: '[小程序] ' + unescapeXml(title) };
      if (type === '57') return { kind: 'quote', text: '[引用] ' + unescapeXml(title) };
      return { kind: 'link', text: '[链接] ' + unescapeXml(title) };
    }
    return { kind: 'link', text: '[链接/小程序]' };
  }
  if (lt === 10000 || lt === 10002) {
    const t = raw.trim();
    if (t.startsWith('<')) {
      const type = (t.match(/<sysmsg[^>]*type="([^"]+)"/) || [])[1] || '';
      const content = unescapeXml((t.match(/<content>([\s\S]*?)<\/content>/) || [])[1] || '').trim();
      const plain = unescapeXml(t.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (type === 'revokemsg') return { kind: 'system', text: '[撤回] ' + (content || plain || '一条消息') };
      if (type === 'pat') return { kind: 'system', text: '[拍一拍] ' + (content || plain) };
      return { kind: 'system', text: plain || '[系统消息]' };
    }
    return { kind: 'system', text: unescapeXml(t) };
  }
  return { kind: 'other', text: '[消息类型 ' + lt + ']' };
}

// 时间窗查询：报告以「窗口」为单位，不依赖水位。
export function readMessagesRange({ db, table, startSec = 0, endSec = Number.MAX_SAFE_INTEGER, limit = 2000, senderMap, groupName, selfUsername = '', myNickname = '', groupKey = '' }) {
  const cols = 'local_id, server_id, local_type, sort_seq, real_sender_id, create_time, message_content';
  const sql = 'SELECT ' + cols + ' FROM "' + table + '" WHERE create_time >= ? AND create_time < ? ORDER BY sort_seq ASC, local_id ASC LIMIT ?';
  let res;
  try {
    res = db.exec(sql, [Math.floor(startSec), Math.ceil(endSec), Math.floor(limit)])[0];
  } catch (error) {
    return { ok: false, error: '查询失败：' + error.message };
  }
  const messages = [];
  for (const v of (res?.values ?? [])) {
    const [localId, serverId, localType, sortSeq, senderId, createTime, contentRaw] = v;
    const decoded = describeMessage({ localType, content: decompress(contentRaw) });
    const prefixed = splitSenderPrefix(decoded.text);
    const sender = prefixed.sender || senderMap?.get(Number(senderId)) || '';
    const body = prefixed.sender ? prefixed.body : decoded.text;
    const text = String(body || '').slice(0, MAX_TEXT);
    messages.push({
      id: 'wx:' + (groupKey || groupName) + ':' + Number(localId),
      platform: 'wechat',
      groupKey: String(groupKey || ''),
      groupName: groupName || '',
      senderId: String(senderId ?? ''),
      sender,
      isSelf: !!selfUsername && sender === selfUsername,
      kind: decoded.kind,
      text,
      mentionMe: Boolean(myNickname && text.includes('@' + myNickname)),
      at: new Date(Number(createTime) * 1000).toISOString(),
      local: new Date((Number(createTime) + TZ_OFFSET_SEC) * 1000).toISOString().slice(0, 16).replace('T', ' '),
    });
  }
  return { ok: true, messages };
}

// 群消息正文前缀 "<wxid>:\n"（群聊里由库写入），剥离并返回发送者 username。
export function splitSenderPrefix(text) {
  const m = String(text || '').match(/^([A-Za-z0-9_\-.@]{3,64}):\n([\s\S]*)$/);
  if (!m) return { sender: null, body: String(text || '') };
  const id = m[1];
  const looksLikeId = /^(wxid_|gh_|[A-Za-z][A-Za-z0-9_\-]{4,}$|\d+@(chatroom|openim|im\.wechat)$|[A-Za-z0-9_.\-]+@[A-Za-z0-9.]+$)/.test(id);
  if (!looksLikeId) return { sender: null, body: String(text || '') };
  return { sender: id, body: m[2] };
}

export function readMessages({ db, table, afterSortSeq = 0, afterLocalId = 0, sinceTime = 0, limit = 200, senderMap, groupName, selfUsername = '', newestFirst = false }) {
  const cols = 'local_id, server_id, local_type, sort_seq, real_sender_id, create_time, message_content';
  const order = newestFirst ? 'ORDER BY sort_seq DESC, local_id DESC' : 'ORDER BY sort_seq ASC, local_id ASC';
  const sql = 'SELECT ' + cols + ' FROM "' + table + '" WHERE (sort_seq > ? OR (sort_seq = ? AND local_id > ?)) AND create_time >= ? ' + order + ' LIMIT ?';
  let rows;
  try {
    rows = db.exec(sql, [String(afterSortSeq), String(afterSortSeq), afterLocalId, sinceTime, limit])[0];
  } catch (error) {
    return { ok: false, error: '查询失败：' + error.message };
  }
  if (!rows) return { ok: true, messages: [], maxSortSeq: afterSortSeq, maxLocalId: afterLocalId };
  const messages = [];
  let maxSortSeq = afterSortSeq;
  let maxLocalId = afterLocalId;
  for (const v of rows.values) {
    const [localId, serverId, localType, sortSeq, senderId, createTime, contentRaw] = v;
    const decoded = describeMessage({ localType, content: decompress(contentRaw) });
    const prefixed = splitSenderPrefix(decoded.text);
    const sender = prefixed.sender || senderMap?.get(Number(senderId)) || '';
    const body = prefixed.sender ? prefixed.body : decoded.text;
    messages.push({
      localId: Number(localId),
      serverId: String(serverId ?? ''),
      sortSeq: String(sortSeq),
      kind: decoded.kind,
      text: String(body || '').slice(0, MAX_TEXT),
      sender,
      isSelf: !!selfUsername && sender === selfUsername,
      at: new Date(Number(createTime) * 1000).toISOString(),
      local: new Date((Number(createTime) + TZ_OFFSET_SEC) * 1000).toISOString().slice(0, 16).replace('T', ' '),
      group: groupName || '',
    });
    if (String(sortSeq) > String(maxSortSeq) || Number(localId) > maxLocalId) {
      maxSortSeq = sortSeq;
      maxLocalId = Number(localId);
    }
  }
  if (newestFirst) messages.reverse();
  return { ok: true, messages, maxSortSeq, maxLocalId };
}
