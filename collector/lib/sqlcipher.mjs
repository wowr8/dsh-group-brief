// SQLCipher 4 (WCDB) 本地库只读解密：AES-256-CBC + HMAC-SHA512。
// 真微信库实测约定：MAC 覆盖 [密文+IV+页号LE u32]（db.py _verify_enc_key 同源）。
// 旧自测构造的库只盖密文，用 macDataMode:'cipher' 兼容；默认 'cipher+iv'。
import crypto from 'node:crypto';
import fs from 'node:fs';

export const MAC_DATA_MODES = ['cipher+iv', 'cipher'];
export const KDF_ITER = 256000; // 主密钥→逐库密钥 PBKDF2 迭代（微信魔改 WCDB）

const PAGE = 4096;
const RESERVE = 80;
const IV_LEN = 16;
const MAC_LEN = 64;
const FIRST_PAGE_OFFSET = 16; // 文件头随机 salt 长度

function deriveMacKey(rawKey, salt) {
  const macSalt = Buffer.from(salt.map((b) => b ^ 0x3a));
  return crypto.pbkdf2Sync(rawKey, macSalt, 2, 32, 'sha512');
}

function pageHmac(macKey, data, iv, pageNo, order, mode) {
  const h = crypto.createHmac('sha512', macKey);
  h.update(data);
  if (mode === 'cipher+iv') h.update(iv);
  const noBuf = Buffer.alloc(4);
  if (order === 'little') noBuf.writeUInt32LE(pageNo, 0);
  else noBuf.writeUInt32BE(pageNo, 0);
  h.update(noBuf);
  return h.digest();
}

// 页1 HMAC 快速验证（不整库解密）。salt 缺省取文件头前 16 字节。
export function verifyKeyForPage1(encKey, page1, { salt, order = 'little', macDataMode = 'cipher+iv' } = {}) {
  if (!Buffer.isBuffer(encKey) || encKey.length !== 32) return false;
  if (!Buffer.isBuffer(page1) || page1.length < PAGE) return false;
  const s = salt && salt.length === 16 ? salt : page1.subarray(0, FIRST_PAGE_OFFSET);
  const macKey = deriveMacKey(encKey, s);
  const data = page1.subarray(FIRST_PAGE_OFFSET, PAGE - RESERVE); // 16..4016 仅密文 4000B；IV 在 pageHmac 内单独 update
  const iv = page1.subarray(PAGE - RESERVE, PAGE - RESERVE + IV_LEN);
  const expected = pageHmac(macKey, data, iv, 1, order, macDataMode);
  const stored = page1.subarray(PAGE - MAC_LEN, PAGE);
  return crypto.timingSafeEqual(expected, stored);
}

// 主密钥派生逐库密钥：PBKDF2-HMAC-SHA512(master, 文件头 salt, 256000, 32)。
// 派生结果必须通过页1 HMAC 校验才返回，否则 null。
export function deriveKeyFromMaster(masterKey, page1, { order = 'little', macDataMode = 'cipher+iv' } = {}) {
  if (typeof masterKey === 'string') masterKey = Buffer.from(masterKey, 'hex');
  if (!Buffer.isBuffer(masterKey) || masterKey.length !== 32) return null;
  if (!Buffer.isBuffer(page1) || page1.length < PAGE) return null;
  const derived = crypto.pbkdf2Sync(masterKey, page1.subarray(0, FIRST_PAGE_OFFSET), KDF_ITER, 32, 'sha512');
  if (!verifyKeyForPage1(derived, page1, { order, macDataMode })) return null;
  return derived;
}

function isZeroPage(buffer, offset, dataLen) {
  const end = offset + dataLen + IV_LEN + MAC_LEN;
  if (end > buffer.length) return false;
  for (let i = offset; i < end; i++) if (buffer[i] !== 0) return false;
  return true;
}

function decryptPageView(buffer, offset, dataLen, rawKey, macKey, pageNo, order, mode) {
  // 未写入的空白页（库预分配、WCDB 不加密零页）：整页 0 → 直接产出零页明文
  if (isZeroPage(buffer, offset, dataLen)) return Buffer.alloc(dataLen);
  const data = buffer.subarray(offset, offset + dataLen);
  const iv = buffer.subarray(offset + dataLen, offset + dataLen + IV_LEN);
  const mac = buffer.subarray(offset + dataLen + IV_LEN, offset + dataLen + IV_LEN + MAC_LEN);
  const expected = pageHmac(macKey, data, iv, pageNo, order, mode);
  if (!crypto.timingSafeEqual(mac, expected)) return null;
  const decipher = crypto.createDecipheriv('aes-256-cbc', rawKey, iv);
  decipher.setAutoPadding(false);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

// 解密整个库文件（Buffer 输入）；成功返回明文 SQLite Buffer（4096B/页，页1 重建 SQLite 明文头、reserve 区补零），失败返回 null。
// 重建规则对齐 wechatauto-replica db.py _decrypt_page：页1 = 明文头(16B) + 解密数据(4000B) + 零(80B)；页N = 解密数据(4016B) + 零(80B)。
export function decryptWechatDb(buffer, rawKey, { order, macDataMode = 'cipher+iv' } = {}) {
  if (!Buffer.isBuffer(rawKey)) rawKey = Buffer.from(rawKey, 'hex');
  if (rawKey.length !== 32) throw new Error('密钥必须是 32 字节（64 位 hex）。');
  if (!buffer || buffer.length < FIRST_PAGE_OFFSET + PAGE) return null;
  const salt = buffer.subarray(0, FIRST_PAGE_OFFSET);
  const macKey = deriveMacKey(rawKey, salt);
  const orders = order ? [order] : ['little', 'big'];
  const magic = Buffer.from('SQLite format 3\0', 'latin1');
  for (const ord of orders) {
    try {
      const pages = [];
      const dataLenFirst = PAGE - RESERVE - FIRST_PAGE_OFFSET; // 4000
      const dataLenNormal = PAGE - RESERVE; // 4016
      let offset = FIRST_PAGE_OFFSET;
      let pageNo = 1;
      while (offset + RESERVE <= buffer.length) {
        const dataLen = pageNo === 1 ? dataLenFirst : dataLenNormal;
        const plain = decryptPageView(buffer, offset, dataLen, rawKey, macKey, pageNo, ord, macDataMode);
        if (!plain) throw new Error('hmac-fail');
        if (pageNo === 1) {
          if (plain.length !== dataLenFirst) throw new Error('page1-len');
          pages.push(Buffer.concat([magic, plain, Buffer.alloc(RESERVE)]));
        } else {
          if (plain.length !== dataLenNormal) throw new Error('page-len');
          pages.push(Buffer.concat([plain, Buffer.alloc(RESERVE)]));
        }
        offset += dataLen + RESERVE;
        pageNo += 1;
        if (pages.length > 1_000_000) throw new Error('too-many-pages');
      }
      const out = Buffer.concat(pages);
      const ps = out.readUInt16BE(16);
      if (ps !== 4096) throw new Error('bad-page-size');
      return out;
    } catch {
      // 换字节序重试
    }
  }
  return null;
}

// ---------------- WAL 增量合并（微信 4.x WCDB：32B 头 + 4120B 帧） ----------------
// 未 checkpoint 的最新消息只存在于 -wal 里；合并规则参考 wechatauto_db.py _merge_wal。
export const WAL_HEADER_SZ = 32;
export const WAL_FRAME_SZ = 4120; // 24B 帧头（pgno BE / commit / salt / checksum）+ 4096B 加密页

// plain: decryptWechatDb 产出的明文 Buffer；rawKey: 该库密钥；walPath: 同目录 <db>-wal。
// 返回 { plain, applied, frames, merged }；WAL 不存在/无本世代帧时原样返回。
export function mergeWal(plain, rawKey, walPath, { salt, order = 'little', macDataMode = 'cipher+iv' } = {}) {
  if (!Buffer.isBuffer(rawKey)) rawKey = Buffer.from(rawKey, 'hex');
  if (rawKey.length !== 32) throw new Error('密钥必须是 32 字节（64 位 hex）。');
  let wal;
  try { wal = fs.readFileSync(walPath); } catch (error) {
    if (error.code === 'ENOENT') return { plain, applied: 0, frames: 0, merged: false };
    throw error;
  }
  if (wal.length <= WAL_HEADER_SZ) return { plain, applied: 0, frames: 0, merged: false };
  const dbSalt = salt && salt.length === 16 ? salt : plain.subarray(0, FIRST_PAGE_OFFSET);
  const mainChange = plain.readUInt32BE(24); // page1[24:28] SQLite change counter
  const macKey = deriveMacKey(rawKey, dbSalt);
  const frameCount = Math.floor((wal.length - WAL_HEADER_SZ) / WAL_FRAME_SZ);
  if (!frameCount) return { plain, applied: 0, frames: 0, merged: false };
  // 微信 WCDB 的 -wal 是复用缓冲：checkpoint 重置后新帧从 0 开始写，文件尾部残留着上一次
  // 世代的旧帧（实测 4MB 文件里前 12 帧是新世代、后面 1000 多帧是旧世代整库快照，页1 的
  // change counter 比主库小）。因此只认「从第 0 帧起 salt 相同的连续段」，遇到 salt 改变即停。
  const firstSalt = wal.subarray(WAL_HEADER_SZ + 8, WAL_HEADER_SZ + 16);
  let maxPgno = Math.floor(plain.length / PAGE);
  const entries = [];
  for (let i = 0; i < frameCount; i++) {
    const off = WAL_HEADER_SZ + i * WAL_FRAME_SZ;
    const hdr = wal.subarray(off, off + 24);
    if (!hdr.subarray(8, 16).equals(firstSalt)) break;
    const pgno = hdr.readUInt32BE(0);
    if (pgno >= 1 && pgno <= 2_000_000) { entries.push({ off: off + 24, pgno }); if (pgno > maxPgno) maxPgno = pgno; }
  }
  if (!entries.length) return { plain, applied: 0, frames: frameCount, merged: false };
  const out = Buffer.alloc(maxPgno * PAGE);
  plain.copy(out, 0, 0, Math.min(plain.length, out.length));
  let applied = 0;
  for (const { off, pgno } of entries) {
    const dataLen = pgno === 1 ? PAGE - RESERVE - FIRST_PAGE_OFFSET : PAGE - RESERVE;
    const start = pgno === 1 ? off + FIRST_PAGE_OFFSET : off;
    const view = wal.subarray(start, off + PAGE);
    const pt = decryptPageView(view, 0, dataLen, rawKey, macKey, pgno, order, macDataMode);
    if (!pt) continue;
    if (pgno === 1) {
      // page1 帧里前 16B 是 salt，解密得到的 pt 对应明文页的 16..4016（页大小在 pt[0:2]）
      if (pt.readUInt16BE(0) !== PAGE) continue;
      // change counter 倒退 = 这个世代比主库旧（checkpoint 已把更新的内容写回主库），整段作废
      if (pt.readUInt32BE(8) < mainChange) return { plain, applied: 0, frames: frameCount, merged: false };
      out.fill(0, 0, PAGE);
      Buffer.from('SQLite format 3\0', 'latin1').copy(out, 0);
      pt.copy(out, FIRST_PAGE_OFFSET);
    } else {
      if (![0, 2, 5, 10, 13].includes(pt[0])) continue;
      out.fill(0, (pgno - 1) * PAGE, pgno * PAGE);
      pt.copy(out, (pgno - 1) * PAGE);
    }
    applied += 1;
  }
  if (!applied) return { plain, applied: 0, frames: frameCount, merged: false };
  out.writeUInt32BE(maxPgno, 28); // page1[28:32] 数据库页数
  return { plain: out, applied, frames: frameCount, merged: true };
}

export default { decryptWechatDb, verifyKeyForPage1, deriveKeyFromMaster, mergeWal };
