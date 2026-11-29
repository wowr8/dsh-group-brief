// tests/sqlcipher.test.mjs — SQLCipher 4 (WCDB) 解密核心自测：按真实微信库约定构造密文再往返解密。
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { decryptWechatDb, verifyKeyForPage1, deriveKeyFromMaster } from '../collector/lib/sqlcipher.mjs';

const PAGE = 4096;
const RESERVE = 80;
const IV_LEN = 16;

function deriveMacKey(rawKey, salt) {
  const macSalt = Buffer.from(salt.map((b) => b ^ 0x3a));
  return crypto.pbkdf2Sync(rawKey, macSalt, 2, 32, 'sha512');
}

function macOver(macKey, enc, iv, pageNo, order) {
  const h = crypto.createHmac('sha512', macKey);
  h.update(enc);
  h.update(iv);
  const no = Buffer.alloc(4);
  if (order === 'big') no.writeUInt32BE(pageNo, 0);
  else no.writeUInt32LE(pageNo, 0);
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
      page[18] = 1;
      page[19] = 1;
      page[20] = RESERVE;
      page.writeUInt32BE(1, 28);
    }
    pages.push(page);
  }
  return Buffer.concat(pages);
}

function encryptDb(plain, rawKey, { order = 'little', salt } = {}) {
  const pages = [];
  const macKey = deriveMacKey(rawKey, salt);
  let pageNo = 1;
  for (let off = 0; off < plain.length; off += PAGE) {
    const page = plain.subarray(off, off + PAGE);
    const iv = crypto.randomBytes(IV_LEN);
    const chunk = pageNo === 1 ? page.subarray(16, PAGE - RESERVE) : page.subarray(0, PAGE - RESERVE);
    const cipher = crypto.createCipheriv('aes-256-cbc', rawKey, iv);
    cipher.setAutoPadding(false);
    const enc = Buffer.concat([cipher.update(chunk), cipher.final()]);
    const mac = macOver(macKey, enc, iv, pageNo, order);
    pages.push(Buffer.concat([enc, iv, mac]));
    pageNo += 1;
  }
  return Buffer.concat([salt, ...pages]);
}

test('roundtrip little order restores plain db', () => {
  const key = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const plain = makePlainDb(3);
  const enc = encryptDb(plain, key, { order: 'little', salt });
  const out = decryptWechatDb(enc, key, { order: 'little' });
  assert.ok(out, 'decrypt should succeed');
  assert.equal(out.length, plain.length);
  assert.deepEqual(out, plain);
});

test('roundtrip big order restores plain db', () => {
  const key = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const plain = makePlainDb(2);
  const enc = encryptDb(plain, key, { order: 'big', salt });
  const out = decryptWechatDb(enc, key);
  assert.ok(out, 'decrypt should succeed without explicit order');
  assert.deepEqual(out, plain);
});

test('wrong key returns null', () => {
  const key = crypto.randomBytes(32);
  const other = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const plain = makePlainDb(1);
  const enc = encryptDb(plain, key, { order: 'little', salt });
  assert.equal(decryptWechatDb(enc, other), null);
});

test('verifyKeyForPage1 accepts right key and rejects wrong key', () => {
  const key = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const plain = makePlainDb(1);
  const enc = encryptDb(plain, key, { order: 'little', salt });
  const page1 = enc.subarray(0, PAGE);
  assert.equal(verifyKeyForPage1(key, page1, { order: 'little' }), true);
  assert.equal(verifyKeyForPage1(crypto.randomBytes(32), page1, { order: 'little' }), false);
});

test('deriveKeyFromMaster recovers derived per-db key', () => {
  const master = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(master, salt, 256000, 32, 'sha512');
  const plain = makePlainDb(1);
  const enc = encryptDb(plain, derived, { order: 'little', salt });
  const page1 = enc.subarray(0, PAGE);
  const got = deriveKeyFromMaster(master, page1);
  assert.ok(got, 'derived key should verify');
  assert.deepEqual(got, derived);
});
