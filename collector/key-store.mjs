// 密钥缓存：候选池（内存扫描出的 32B 逐库密钥）+ 每个库文件解析出的密钥映射。
// 形态：{ candidates: [hex64...], byDb: { "<小写绝对路径>": "<hex64>" }, updatedAt }
// 兼容旧形态 { "<账号>": { rawKey } }：旧条目并入 candidates 池。
import fs from 'node:fs';
import path from 'node:path';

const HEX64 = /^[0-9a-f]{64}$/;

function norm(hex) {
  if (typeof hex !== 'string') return null;
  const s = hex.trim().replace(/^x'|'$/g, '').toLowerCase();
  return HEX64.test(s) ? s : null;
}

export function loadKeys(keysFile) {
  let data = null;
  try { data = JSON.parse(fs.readFileSync(keysFile, 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return { candidates: [], byDb: {} };
    throw error;
  }
  const out = { candidates: [], byDb: {}, updatedAt: data?.updatedAt ?? null };
  const pool = new Set();
  for (const c of Array.isArray(data?.candidates) ? data.candidates : []) {
    const h = norm(c);
    if (h) pool.add(h);
  }
  for (const [dbPath, hex] of Object.entries(data?.byDb || {})) {
    const h = norm(hex);
    if (h) { out.byDb[String(dbPath).toLowerCase()] = h; pool.add(h); }
  }
  for (const [account, entry] of Object.entries(data || {})) {
    if (!entry || typeof entry !== 'object' || account === 'candidates' || account === 'byDb' || account === 'updatedAt') continue;
    const legacy = norm(entry.rawKey || entry.key || entry.dbKey || entry.raw_key);
    if (legacy) pool.add(legacy);
    const master = norm(entry.masterKey);
    if (master) pool.add(master);
  }
  out.candidates = [...pool];
  return out;
}

function persist(keysFile, state) {
  const data = {
    candidates: [...new Set(state.candidates)].sort(),
    byDb: Object.fromEntries(Object.entries(state.byDb).sort(([a], [b]) => a.localeCompare(b))),
    updatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(keysFile), { recursive: true });
  fs.writeFileSync(keysFile, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  return data;
}

export function saveCandidates(keysFile, hexes) {
  const state = loadKeys(keysFile);
  const pool = new Set(state.candidates);
  for (const h of hexes) { const n = norm(h); if (n) pool.add(n); }
  state.candidates = [...pool];
  return persist(keysFile, state);
}

export function saveDbKey(keysFile, dbPath, hex) {
  const key = norm(hex);
  if (!key) throw new Error('密钥必须是 64 位 hex。');
  const state = loadKeys(keysFile);
  state.byDb[String(dbPath).toLowerCase()] = key;
  if (!state.candidates.includes(key)) state.candidates.push(key);
  return persist(keysFile, state);
}

const normPath = (p) => String(p).toLowerCase().replace(/\\/g, '/');

export function keyForDb(keys, dbPath) {
  const byDb = keys?.byDb;
  if (!byDb) return null;
  const direct = byDb[String(dbPath).toLowerCase()];
  if (direct) return direct;
  const target = normPath(dbPath);
  for (const [k, v] of Object.entries(byDb)) if (normPath(k) === target) return v;
  return null;
}

export function hasAnyKey(keys) {
  return !!(keys && (keys.candidates.length || Object.keys(keys.byDb).length));
}

// ---------- QQ NT：16 位口令或按库原始密钥（内存里 x'<key><salt>'），按账号（QQ 号）缓存 ----------
// 形态：{ accounts: { '<uin>': { passphrase?, rawKey?, rawKeys?: { '<salthex>': '<keyhex>' } } } }
const HEX64QQ = /^[0-9a-f]{64}$/i;

function normQqEntry(v) {
  if (typeof v === 'string') {
    const s = v.trim();
    if (HEX64QQ.test(s)) return { rawKey: s.toLowerCase() };
    if (s.length >= 8 && s.length <= 64 && /^[\x20-\x7e]+$/.test(s)) return { passphrase: s };
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const out = {};
  if (typeof v.passphrase === 'string' && v.passphrase.length >= 8 && v.passphrase.length <= 64 && /^[\x20-\x7e]+$/.test(v.passphrase)) out.passphrase = v.passphrase;
  if (HEX64QQ.test(String(v.rawKey ?? ''))) out.rawKey = String(v.rawKey).toLowerCase();
  const table = {};
  for (const [salt, key] of Object.entries(v.rawKeys || {})) {
    if (HEX64QQ.test(String(key))) table[String(salt).toLowerCase()] = String(key).toLowerCase();
  }
  if (Object.keys(table).length) out.rawKeys = table;
  return out.passphrase || out.rawKey || out.rawKeys ? out : null;
}

export function loadQqKeys(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const accounts = {};
    for (const [uin, v] of Object.entries(data?.accounts || {})) {
      const entry = normQqEntry(v);
      if (entry) accounts[String(uin)] = entry;
    }
    return { accounts, updatedAt: data?.updatedAt ?? null };
  } catch (error) {
    if (error.code === 'ENOENT') return { accounts: {} };
    throw error;
  }
}

function persistQq(file, accounts) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ accounts, updatedAt: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600 });
  return accounts;
}

export function saveQqKey(file, uin, passphrase) {
  const state = loadQqKeys(file);
  const entry = normQqEntry(passphrase);
  if (!entry) throw new Error('QQ 口令必须是 8-64 位可打印字符。');
  const u = String(uin);
  state.accounts[u] = { ...(state.accounts[u] || {}), ...entry };
  return persistQq(file, state.accounts);
}

export function saveQqRawKeys(file, uin, rawKeys) {
  const state = loadQqKeys(file);
  const u = String(uin);
  const entry = { ...(state.accounts[u] || {}) };
  entry.rawKeys = { ...(entry.rawKeys || {}) };
  for (const [salt, key] of Object.entries(rawKeys || {})) {
    const s = String(salt).toLowerCase();
    const k = String(key).toLowerCase();
    if (/^[0-9a-f]{32}$/.test(s) && HEX64QQ.test(k)) entry.rawKeys[s] = k;
  }
  if (!Object.keys(entry.rawKeys).length) throw new Error('没有有效的 QQ 密钥。');
  state.accounts[u] = entry;
  return persistQq(file, state.accounts);
}

export function qqKeyFor(keys, uin) {
  const map = keys?.accounts || {};
  return map[String(uin)] ?? map[String(uin).toLowerCase()] ?? null;
}

