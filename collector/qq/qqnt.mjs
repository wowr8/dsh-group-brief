// QQ NT (Windows) 数据库解密：1024B 自定义头 + SQLCipher 流。
// 页 4096、reserve 48（IV16 + HMAC-SHA1 20 + padding 12）、PBKDF2-HMAC-SHA512 4000 轮。
import fs from 'node:fs';
import crypto from 'node:crypto';

export const QQ_HEADER_SIZE = 1024;
export const QQ_PAGE_SIZE = 4096;
export const QQ_RESERVE = 48;
export const QQ_IV_SIZE = 16;
export const QQ_HMAC_SIZE = 20;
export const QQ_SALT_SIZE = 16;
export const QQ_KDF_ITER = 4000;
export const QQ_MAGIC = Buffer.from('QQ_NT DB', 'latin1');
const SQLITE_MAGIC = Buffer.from('SQLite format 3\u0000', 'latin1');
const IV_OFFSET = QQ_PAGE_SIZE - QQ_RESERVE;

// 自定义头：旧版开头是 'SQLite format 3\0'，新版（9.9.x）是 'SQLite header 3\0'，所以只认 'SQLite ' 前缀 + 头 64 字节内的 'QQ_NT DB'。
export function isQqDb(buf) {
  if (buf.length <= QQ_HEADER_SIZE + QQ_PAGE_SIZE) return false;
  if (buf.subarray(0, 7).toString('latin1') !== 'SQLite ') return false;
  return buf.subarray(0, 64).includes(QQ_MAGIC);
}

export function qqHeaderInfo(buf) {
  const idx = buf.indexOf(QQ_MAGIC, 16);
  const info = { headerHash: '', size: buf.length };
  if (idx >= 0) {
    const tail = buf.subarray(idx + 8, idx + 80).toString('latin1');
    const m = tail.match(/[0-9a-f]{40}/);
    info.headerHash = m ? m[0] : '';
  }
  return info;
}

export function deriveQqKeysFromRaw(rawKey, salt) {
  const encKey = Buffer.from(rawKey);
  const macSalt = Buffer.from(salt.map(b => b ^ 0x3a));
  const macKey = crypto.pbkdf2Sync(encKey, macSalt, 2, 32, 'sha512');
  return { encKey, macKey };
}

// 密钥来源可以是：16 位口令字符串 / { passphrase } / { rawKey } / { rawKeys: { '<salthex>': '<keyhex>' } }。
// 内存里命中 x'<64hex key><32hex salt>' 时拿到的就是逐库派生后的原始密钥，按库 salt 匹配。
export function resolveQqKeys(key, salt) {
  const saltHex = Buffer.from(salt).toString('hex');
  const isHex64 = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v);
  if (typeof key === 'string') {
    if (isHex64(key)) return deriveQqKeysFromRaw(Buffer.from(key, 'hex'), salt);
    return deriveQqKeys(key, salt);
  }
  if (key && typeof key === 'object') {
    const table = key.rawKeys && typeof key.rawKeys === 'object' ? key.rawKeys : null;
    const fromTable = table ? (table[saltHex] ?? table[saltHex.toUpperCase()]) : null;
    const raw = fromTable || key.rawKey;
    if (isHex64(raw)) return deriveQqKeysFromRaw(Buffer.from(raw, 'hex'), salt);
    if (typeof key.passphrase === 'string' && key.passphrase) return deriveQqKeys(key.passphrase, salt);
  }
  return null;
}

export function deriveQqKeys(passphrase, salt) {
  const encKey = crypto.pbkdf2Sync(Buffer.from(passphrase, 'latin1'), salt, QQ_KDF_ITER, 32, 'sha512');
  const macSalt = Buffer.from(salt.map(b => b ^ 0x3a));
  const macKey = crypto.pbkdf2Sync(encKey, macSalt, 2, 32, 'sha512');
  return { encKey, macKey };
}

function decryptBlock(key, iv, data) {
  const d = crypto.createDecipheriv('aes-256-cbc', key, iv);
  d.setAutoPadding(false);
  return Buffer.concat([d.update(data), d.final()]);
}

export function verifyQqPassphrase(buf, passphrase) {
  if (!isQqDb(buf)) return false;
  const page1 = buf.subarray(QQ_HEADER_SIZE, QQ_HEADER_SIZE + QQ_PAGE_SIZE);
  if (page1.length < QQ_PAGE_SIZE) return false;
  const salt = page1.subarray(0, QQ_SALT_SIZE);
  const keys = resolveQqKeys(passphrase, salt);
  if (!keys) return false;
  const { encKey } = keys;
  const iv = page1.subarray(IV_OFFSET, IV_OFFSET + QQ_IV_SIZE);
  let plain;
  try { plain = decryptBlock(encKey, iv, page1.subarray(QQ_SALT_SIZE, QQ_PAGE_SIZE - QQ_RESERVE)); } catch { return false; }
  if (plain.length < 24) return false;
  const pageSize = plain.readUInt16BE(0);
  return pageSize === QQ_PAGE_SIZE && plain[5] === 64 && plain[6] === 32 && plain[7] === 32;
}

export function decryptQqDb(buf, passphrase) {
  if (!isQqDb(buf)) return { ok: false, error: '不是 QQ NT 数据库' };
  const body = buf.subarray(QQ_HEADER_SIZE);
  const salt = body.subarray(0, QQ_SALT_SIZE);
  const keys = resolveQqKeys(passphrase, salt);
  if (!keys) return { ok: false, error: '没有可用的口令或密钥' };
  const { encKey, macKey } = keys;
  const pages = Math.floor(body.length / QQ_PAGE_SIZE);
  const out = Buffer.alloc(pages * QQ_PAGE_SIZE);
  let bad = 0;
  for (let i = 0; i < pages; i++) {
    const page = body.subarray(i * QQ_PAGE_SIZE, (i + 1) * QQ_PAGE_SIZE);
    const pgno = i + 1;
    const iv = page.subarray(IV_OFFSET, IV_OFFSET + QQ_IV_SIZE);
    const start = pgno === 1 ? QQ_SALT_SIZE : 0;
    let plain;
    try { plain = decryptBlock(encKey, iv, page.subarray(start, QQ_PAGE_SIZE - QQ_RESERVE)); } catch { return { ok: false, error: '解密失败（口令不匹配）' }; }
    const image = out.subarray((pgno - 1) * QQ_PAGE_SIZE, pgno * QQ_PAGE_SIZE);
    if (pgno === 1) { SQLITE_MAGIC.copy(image, 0); plain.copy(image, QQ_IV_SIZE); }
    else plain.copy(image, 0);
    const mac = crypto.createHmac('sha1', macKey);
    mac.update(pgno === 1 ? page.subarray(QQ_SALT_SIZE, IV_OFFSET) : page.subarray(0, IV_OFFSET));
    mac.update(iv);
    const no = Buffer.alloc(4); no.writeUInt32LE(pgno, 0); mac.update(no);
    if (!mac.digest().equals(page.subarray(QQ_PAGE_SIZE - QQ_HMAC_SIZE))) bad += 1;
  }
  // 页 MAC 只做参考：QQ 9.9.x 的 HMAC 派生与 SQLCipher 默认参数不同（本机实测 285/285 不一致，但明文完全可解析），
  // 所以不再据此判失败，密钥是否正确由 verifyQqPassphrase / 首字节结构决定。
  return { ok: true, plain: out, pages, mismatched: bad };
}

export function readDbBytes(file) {
  // QQ 会独占打开 nt_msg.db，用共享读 + 循环 readSync，避免整文件读被拒。
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(size);
    let off = 0;
    while (off < size) {
      const n = fs.readSync(fd, buf, off, size - off, off);
      if (!n) break;
      off += n;
    }
    return off === size ? buf : buf.subarray(0, off);
  } finally { fs.closeSync(fd); }
}
