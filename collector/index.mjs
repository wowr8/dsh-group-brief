// 采集入口：定位微信数据 → 解密库 → 按白名单读增量（实现在 pipeline.mjs）。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { decryptWechatDb } from './lib/sqlcipher.mjs';
export { collectPlatform, listPlatformGroups } from './pipeline.mjs';

// 从腾讯 xwechat 配置找数据根目录（config 下 ini 内容是重定向路径）。
export function findWechatDataRoot({ home = os.homedir() } = {}) {
  const candidates = [
    path.join(home, 'Documents', 'xwechat_files'),
    path.join(home, 'AppData', 'Roaming', 'Tencent', 'xwechat', 'files'),
  ];
  const configDir = path.join(home, 'AppData', 'Roaming', 'Tencent', 'xwechat', 'config');
  try {
    for (const name of fs.readdirSync(configDir)) {
      if (!name.endsWith('.ini')) continue;
      const dir = fs.readFileSync(path.join(configDir, name), 'utf8').trim();
      if (dir && fs.existsSync(path.join(dir, 'xwechat_files'))) return path.join(dir, 'xwechat_files');
    }
  } catch { /* 配置目录缺失时走默认候选 */ }
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

// 微信追加新消息时只写 -wal，db_storage 目录 mtime 不变；所以取 message 库与 -wal 的最大写入时间。
function newestMessageMtime(accountDir) {
  let newest = 0;
  const dir = path.join(accountDir, 'db_storage', 'message');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return newest; }
  for (const name of names) {
    if (!/^message_\d+\.db(-wal)?$/.test(name)) continue;
    try { newest = Math.max(newest, fs.statSync(path.join(dir, name)).mtimeMs); } catch { /* 读不到就跳过 */ }
  }
  return newest;
}

export function findAccountDirs(dataRoot) {
  if (!dataRoot || !fs.existsSync(dataRoot)) return [];
  return fs.readdirSync(dataRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith('wxid_'))
    .map((e) => {
      const dir = path.join(dataRoot, e.name);
      let mtime = newestMessageMtime(dir);
      try { mtime = Math.max(mtime, fs.statSync(path.join(dir, 'db_storage')).mtimeMs); } catch { /* 目录缺失时用文件时间兜底 */ }
      return { dir, name: e.name, mtime };
    });
}

export function listMessageDbs(accountDir) {
  const dir = path.join(accountDir, 'db_storage', 'message');
  try {
    return fs.readdirSync(dir).filter((n) => /^message_\d+\.db$/.test(n)).sort().map((n) => path.join(dir, n));
  } catch {
    return [];
  }
}

export function readPage1(dbPath) {
  try {
    const fd = fs.openSync(dbPath, 'r');
    const buf = Buffer.alloc(4096);
    const read = fs.readSync(fd, buf, 0, 4096, 0);
    fs.closeSync(fd);
    return read === 4096 ? buf : null;
  } catch {
    return null;
  }
}

// 联调探针：解密最新分库并返回库内容量，用于核对真实字段。
export function probeLibrary({ accountDir, rawKey }) {
  const dbs = listMessageDbs(accountDir);
  if (!dbs.length) return { ok: false, error: '未找到 message_*.db' };
  const target = dbs[dbs.length - 1];
  const encrypted = fs.readFileSync(target);
  const plain = decryptWechatDb(encrypted, rawKey);
  if (!plain) return { ok: false, error: '解密失败（密钥或页校验不匹配）', db: target };
  return { ok: true, db: target, bytes: plain.length, dbs };
}

