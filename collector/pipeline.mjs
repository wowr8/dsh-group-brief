// 采集管道：微信（本地库只读）与 QQ（NT 库只读）统一入口。
// 报告以时间窗为单位；消息统一成 {id, platform, groupKey, groupName, sender, senderId, kind, text, at, local, mentionMe}。
import path from 'node:path';
import { createSql, openEncryptedDb, listGroups as listWechatGroups, buildSenderMap, buildContactNameMap, readMessagesRange, md5Hex } from './lib/wechat.mjs';
import { findWechatDataRoot, findAccountDirs, listMessageDbs } from './index.mjs';
import { findQqAccounts, openQqDb, listQqGroups, applyQqGroupNames, qqUidNames, readQqMessages, qqAccountKey } from './qq/collect.mjs';
import { loadKeys, loadQqKeys } from './key-store.mjs';

const MAX_PER_GROUP = 2000;

export async function collectPlatform({ platform, paths, settings = {}, window, groups = [], signal } = {}) {
  if (platform === 'qq') return collectQq({ paths, settings, window, groups, signal });
  return collectWechat({ paths, settings, window, groups, signal });
}


// 列群：只读，不解消息正文；用于设置页的群清单与账号识别。
export async function listPlatformGroups({ platform, paths, settings = {}, signal } = {}) {
  if (platform === 'qq') {
    const accounts = findQqAccounts();
    if (!accounts.length) return { ok: false, platform: 'qq', error: '没有找到 QQ 数据目录，请确认 QQ 已登录。' };
    const keys = loadQqKeys(paths.qqKeysFile);
    const account = pickQq(accounts, settings?.account);
    const key = qqAccountKey(keys, account.uin);
    if (!key) return { ok: false, platform: 'qq', account: account.uin, error: 'QQ 库口令还没填：在「设置 → 群消息助手 → QQ」里填入 QQ 库口令。' };
    signal?.throwIfAborted();
    const SQL = await createSql();
    const msg = openQqDb(SQL, account.msgDb, key);
    if (!msg.ok) return { ok: false, platform: 'qq', account: account.uin, error: 'QQ 数据库需要重新提取口令：' + msg.error };
    const info = openQqDb(SQL, path.join(account.dbDir, 'group_info.db'), key);
    const groups = applyQqGroupNames(listQqGroups({ msgDb: msg.db }), info.ok ? info.db : null);
    return {
      ok: true, platform: 'qq', account: account.uin, accounts: accounts.map(a => ({ account: a.uin, mtime: a.mtime })),
      groups: groups.map(g => ({
        key: g.key, name: g.name,
        messages: Number.isFinite(g.messages) ? g.messages : null,
        lastMessageAt: g.lastMessageAt ? new Date(g.lastMessageAt).toISOString() : null,
      })),
    };
  }
  const keys = loadKeys(paths.keysFile);
  const dataRoot = findWechatDataRoot();
  if (!dataRoot) return { ok: false, platform: 'wechat', error: '没有找到微信数据目录，请确认微信已登录。' };
  const accounts = findAccountDirs(dataRoot);
  if (!accounts.length) return { ok: false, platform: 'wechat', error: '没有找到微信账号目录。' };
  const usable = accounts.filter(a => listMessageDbs(a.dir).some(db => keyForDbSafe(keys, db)));
  const account = pickAccount(accounts, usable, settings?.account);
  if (!account) return { ok: false, platform: 'wechat', error: '没有可解密的微信数据库，请重新提取密钥后刷新账号。' };
  signal?.throwIfAborted();
  const SQL = await createSql();
  const contact = openEncryptedDb(SQL, path.join(account.dir, 'db_storage', 'contact', 'contact.db'), keys);
  if (!contact.ok) return { ok: false, platform: 'wechat', account: account.name, error: '微信数据库需要重新提取密钥：' + contact.error };
  const messageDbs = listMessageDbs(account.dir).map(file => openEncryptedDb(SQL, file, keys)).filter(x => x.ok).map(x => x.db);
  const groups = listWechatGroups({ contactDb: contact.db, messageDbs });
  return {
    ok: true, platform: 'wechat', account: account.name,
    accounts: accounts.map(a => ({ account: a.name, mtime: a.mtime, usable: usable.includes(a) })),
    groups: groups.map(g => ({ key: g.username, name: g.name, messages: g.rows, lastMessageAt: g.lastMessageAt, hasMessages: g.hasMessages })),
  };
}

async function collectWechat({ paths, settings, window, groups, signal }) {
  const keys = loadKeys(paths.keysFile);
  const dataRoot = findWechatDataRoot();
  if (!dataRoot) return { ok: false, platform: 'wechat', error: '没有找到微信数据目录，请确认微信已登录。' };
  const accounts = findAccountDirs(dataRoot);
  if (!accounts.length) return { ok: false, platform: 'wechat', error: '没有找到微信账号目录。' };
  const usable = accounts.filter(a => listMessageDbs(a.dir).some(db => keyForDbSafe(keys, db)));
  const account = pickAccount(accounts, usable, settings?.account);
  if (!account) return { ok: false, platform: 'wechat', error: '没有可解密的微信数据库，请重新提取密钥后刷新账号。' };
  signal?.throwIfAborted();
  const SQL = await createSql();
  const contact = openEncryptedDb(SQL, path.join(account.dir, 'db_storage', 'contact', 'contact.db'), keys);
  if (!contact.ok) return { ok: false, platform: 'wechat', account: account.name, error: '微信数据库需要重新提取密钥：' + contact.error };
  const resource = openEncryptedDb(SQL, path.join(account.dir, 'db_storage', 'message', 'message_resource.db'), keys);
  const messageDbs = listMessageDbs(account.dir).map(file => ({ file, opened: openEncryptedDb(SQL, file, keys) })).filter(x => x.opened.ok);
  const all = listWechatGroups({ contactDb: contact.db, messageDbs: messageDbs.map(x => x.opened.db) });
  const senderMap = buildSenderMap(resource.ok ? resource.db : null);
  const people = buildContactNameMap(contact.db); // wxid → 备注/昵称，报告里的负责人用这个名字
  const selfUsername = account.name.replace(/_([0-9a-f]{4})$/, '');
  const nameOf = new Map(all.map(g => [g.username, g.name]));
  const owner = new Map(messageDbs.map(x => [x.file, x.opened.db]));
  const out = [];
  const errors = [];
  const wanted = groups.length ? groups : all.filter(g => g.hasMessages).map(g => g.username);
  for (const username of wanted) {
    signal?.throwIfAborted();
    const table = 'Msg_' + md5Hex(username);
    let db = null;
    for (const x of messageDbs) if (tableExists(x.opened.db, table)) { db = x.opened.db; break; }
    if (!db) { errors.push({ group: username, error: '群消息不在本地库里（可能已退出或未同步）' }); continue; }
    const r = readMessagesRange({ db, table, startSec: window.start / 1000, endSec: window.end / 1000, limit: MAX_PER_GROUP + 1, senderMap, groupName: nameOf.get(username) || username, selfUsername, myNickname: settings?.myNickname || '', groupKey: username });
    if (!r.ok) { errors.push({ group: username, error: r.error }); continue; }
    const raw = r.messages.map(m => ({ ...m, sender: people.get(m.sender) || nameOf.get(m.sender) || m.sender || '未知' }));
    out.push({ key: username, name: nameOf.get(username) || username, raw });
  }
  return { ok: true, platform: 'wechat', account: account.name, groups: out, errors, sql: SQL };
}

function tableExists(db, table) {
  try {
    return (db.exec("SELECT name FROM sqlite_master WHERE type='table' AND lower(name)=lower('" + table + "')")[0]?.values?.length ?? 0) > 0;
  } catch { return false; }
}

function keyForDbSafe(keys, dbPath) {
  const byDb = keys?.byDb || {};
  const target = String(dbPath).toLowerCase().replace(/\\/g, '/');
  for (const k of Object.keys(byDb)) if (String(k).toLowerCase().replace(/\\/g, '/') === target) return byDb[k];
  return null;
}

function pickAccount(accounts, usable, preferred) {
  if (preferred) {
    const hit = accounts.find(a => a.name === preferred);
    if (hit && usable.includes(hit)) return hit;
  }
  if (usable.length) return usable.sort((a, b) => (b.mtime || 0) - (a.mtime || 0))[0];
  return accounts.sort((a, b) => (b.mtime || 0) - (a.mtime || 0))[0];
}

async function collectQq({ paths, settings, window, groups, signal }) {
  const accounts = findQqAccounts();
  if (!accounts.length) return { ok: false, platform: 'qq', error: '没有找到 QQ 数据目录，请确认 QQ 已登录。' };
  const keys = loadQqKeys(paths.qqKeysFile);
  const account = pickQq(accounts, settings?.account);
  const key = qqAccountKey(keys, account.uin);
  if (!key) return { ok: false, platform: 'qq', account: account.uin, error: 'QQ 库口令还没填：在「设置 → 群消息助手 → QQ」里填入 QQ 库口令。' };
  signal?.throwIfAborted();
  const SQL = await createSql();
  const msg = openQqDb(SQL, account.msgDb, key);
  if (!msg.ok) return { ok: false, platform: 'qq', account: account.uin, error: 'QQ 数据库需要重新提取口令：' + msg.error };
  const info = openQqDb(SQL, path.join(account.dbDir, 'group_info.db'), key);
  const profile = openQqDb(SQL, path.join(account.dbDir, 'profile_info.db'), key);
  const all = applyQqGroupNames(listQqGroups({ msgDb: msg.db }), info.ok ? info.db : null);
  const uidNames = qqUidNames(profile.ok ? profile.db : null);
  const out = [];
  const errors = [];
  const wanted = groups.length ? groups : all.map(g => g.key);
  const byKey = new Map(all.map(g => [g.key, g]));
  for (const code of wanted) {
    signal?.throwIfAborted();
    const info2 = byKey.get(String(code)) || { key: String(code), name: 'QQ群' + code };
    const msgs = readQqMessages({ msgDb: msg.db, groupCode: String(code), groupName: info2.name, startSec: window.start / 1000, endSec: window.end / 1000, limit: MAX_PER_GROUP + 1, uidNames, selfUin: account.uin, myNickname: settings?.myNickname || '' });
    if (!msgs.length) { out.push({ key: String(code), name: info2.name, raw: [] }); continue; }
    out.push({ key: String(code), name: info2.name, raw: msgs });
  }
  return { ok: true, platform: 'qq', account: account.uin, groups: out, errors, sql: SQL };
}

function pickQq(accounts, preferred) {
  if (preferred) { const hit = accounts.find(a => a.uin === preferred); if (hit) return hit; }
  return accounts.sort((a, b) => (b.mtime || 0) - (a.mtime || 0))[0];
}
