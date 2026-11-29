// tests/wal.test.mjs — WAL 增量合并自测：构造 32B 头 + 4120B 帧，验证新页覆盖/扩展/旧 salt 跳过。
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decryptWechatDb, mergeWal, WAL_HEADER_SZ, WAL_FRAME_SZ } from '../collector/lib/sqlcipher.mjs';

const PAGE = 4096;
const RESERVE = 80;
const IV_LEN = 16;

function deriveMacKey(rawKey, salt) {
  return crypto.pbkdf2Sync(rawKey, Buffer.from(salt.map((b) => b ^ 0x3a)), 2, 32, 'sha512');
}

function macOver(macKey, enc, iv, pageNo, order = 'little') {
  const h = crypto.createHmac('sha512', macKey);
  h.update(enc); h.update(iv);
  const no = Buffer.alloc(4);
  if (order === 'big') no.writeUInt32BE(pageNo, 0); else no.writeUInt32LE(pageNo, 0);
  h.update(no);
  return h.digest();
}

function makePlainDb(pageCount) {
  const pages = [];
  for (let p = 0; p < pageCount; p++) {
    const page = Buffer.alloc(PAGE);
    for (let i = 0; i < PAGE; i++) page[i] = (p * 37 + i * 11) & 0xff;
    page.fill(0, PAGE - RESERVE);
    if (p === 0) {
      Buffer.from('SQLite format 3\0', 'latin1').copy(page, 0);
      page.writeUInt16BE(PAGE, 16);
      page[18] = 1; page[19] = 1; page[20] = RESERVE;
      page.writeUInt32BE(pageCount, 28);
    }
    pages.push(page);
  }
  return Buffer.concat(pages);
}

function encPage(page, rawKey, macKey, pgno, order = 'little') {
  const iv = crypto.randomBytes(IV_LEN);
  const chunk = pgno === 1 ? page.subarray(16, PAGE - RESERVE) : page.subarray(0, PAGE - RESERVE);
  const cipher = crypto.createCipheriv('aes-256-cbc', rawKey, iv);
  cipher.setAutoPadding(false);
  const enc = Buffer.concat([cipher.update(chunk), cipher.final()]);
  const mac = macOver(macKey, enc, iv, pgno, order);
  const prefix = pgno === 1 ? page.subarray(0, 16) : Buffer.alloc(0);
  return Buffer.concat([prefix, enc, iv, mac]);
}

function makeWal(rawKey, salt, frames) {
  const header = Buffer.alloc(WAL_HEADER_SZ);
  header.writeUInt32BE(0x377f0682, 0);
  header.writeUInt32BE(3007000, 4);
  header.writeUInt32BE(PAGE, 8);
  header.writeUInt32BE(0, 12);
  salt.copy(header, 16);
  const macKey = deriveMacKey(rawKey, salt);
  const out = [header];
  frames.forEach(({ page, pgno, frameSalt }, idx) => {
    const hdr = Buffer.alloc(24);
    hdr.writeUInt32BE(pgno, 0);
    hdr.writeUInt32BE(idx === frames.length - 1 ? 1 : 0, 4);
    (frameSalt || salt).copy(hdr, 8);
    out.push(hdr, encPage(page, rawKey, macKey, pgno));
  });
  return Buffer.concat(out);
}

function tmpWal(buf) {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), '.tmp');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'x-' + crypto.randomBytes(4).toString('hex') + '.db-wal');
  fs.writeFileSync(file, buf);
  return file;
}

test('mergeWal 覆盖页2、追加页3并回写页数', () => {
  const key = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const plain = makePlainDb(2);
  // 主库加密（仅用于取明文；这里直接把明文当作 decrypt 结果更直接）
  const page2 = Buffer.alloc(PAGE, 0x22);
  page2[0] = 13; page2.fill(0, PAGE - RESERVE);
  const page3 = Buffer.alloc(PAGE, 0x33);
  page3[0] = 13; page3.fill(0, PAGE - RESERVE);
  const page1 = Buffer.from(plain.subarray(0, PAGE));
  page1.writeUInt32BE(3, 28);
  page1.fill(0, PAGE - RESERVE);
  const wal = tmpWal(makeWal(key, salt, [
    { page: page2, pgno: 2 },
    { page: page3, pgno: 3 },
    { page: page1, pgno: 1 },
  ]));
  const got = mergeWal(Buffer.from(plain), key, wal, { salt });
  assert.equal(got.merged, true);
  assert.equal(got.applied, 3);
  assert.deepEqual(got.plain.subarray(PAGE, 2 * PAGE), page2);
  assert.deepEqual(got.plain.subarray(2 * PAGE, 3 * PAGE), page3);
  assert.equal(got.plain.readUInt32BE(28), 3);
  assert.equal(got.plain.length, 3 * PAGE);
});

test('salt 一旦改变即停：同一世代之后的旧帧不被应用', () => {
  const key = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const oldSalt = crypto.randomBytes(16);
  const plain = makePlainDb(2);
  const page2 = Buffer.alloc(PAGE, 0x44); page2[0] = 13; page2.fill(0, PAGE - RESERVE);
  const page3 = Buffer.alloc(PAGE, 0x55); page3[0] = 13; page3.fill(0, PAGE - RESERVE);
  // 第 0 帧属于当前世代，第 1 帧换成旧世代 salt（模拟文件尾部残留）
  const wal = tmpWal(makeWal(key, salt, [
    { page: page2, pgno: 2 },
    { page: page3, pgno: 3, frameSalt: oldSalt },
  ]));
  const got = mergeWal(Buffer.from(plain), key, wal, { salt });
  assert.equal(got.merged, true);
  assert.equal(got.applied, 1);
  assert.deepEqual(got.plain.subarray(PAGE, 2 * PAGE), page2);
  assert.equal(got.plain.length, 2 * PAGE); // 页3 未被追加
});

test('页1 change counter 倒退时整段作废', () => {
  const key = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const plain = makePlainDb(2);
  plain.writeUInt32BE(500, 24); // 主库 change counter
  const stalePage1 = Buffer.from(plain.subarray(0, PAGE));
  stalePage1.writeUInt32BE(400, 24); // 更旧的世代
  const wal = tmpWal(makeWal(key, salt, [{ page: stalePage1, pgno: 1 }]));
  const got = mergeWal(Buffer.from(plain), key, wal, { salt });
  assert.equal(got.merged, false);
  assert.deepEqual(got.plain, plain);
});

test('WAL 不存在时原样返回', () => {
  const key = crypto.randomBytes(32);
  const plain = makePlainDb(1);
  const got = mergeWal(Buffer.from(plain), key, path.join(os.tmpdir(), 'no-such-wal-' + Date.now()));
  assert.equal(got.merged, false);
  assert.equal(got.plain.length, plain.length);
});

test('常量与真库一致', () => {
  assert.equal(WAL_HEADER_SZ, 32);
  assert.equal(WAL_FRAME_SZ, 4120);
});
