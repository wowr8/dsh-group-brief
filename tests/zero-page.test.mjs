// tests/zero-page.test.mjs — 未写入的空白页（全 0）应当产出零页明文，而不是判失败。
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { decryptWechatDb, verifyKeyForPage1 } from '../collector/lib/sqlcipher.mjs';

const PAGE = 4096;
const RESERVE = 80;

function deriveMacKey(rawKey, salt) {
  return crypto.pbkdf2Sync(rawKey, Buffer.from(salt.map((b) => b ^ 0x3a)), 2, 32, 'sha512');
}

function encryptPage(page, rawKey, macKey, pageNo) {
  const iv = crypto.randomBytes(16);
  const chunk = pageNo === 1 ? page.subarray(16, PAGE - RESERVE) : page.subarray(0, PAGE - RESERVE);
  const cipher = crypto.createCipheriv('aes-256-cbc', rawKey, iv);
  cipher.setAutoPadding(false);
  const enc = Buffer.concat([cipher.update(chunk), cipher.final()]);
  const h = crypto.createHmac('sha512', macKey);
  h.update(enc); h.update(iv);
  const no = Buffer.alloc(4); no.writeUInt32LE(pageNo); h.update(no);
  return Buffer.concat([enc, iv, h.digest()]);
}

function headerPage(seed) {
  const page1 = Buffer.alloc(PAGE);
  for (let i = 16; i < PAGE - RESERVE; i++) page1[i] = (i * seed) & 0xff;
  Buffer.from('SQLite format 3\0', 'latin1').copy(page1, 0);
  page1.writeUInt16BE(PAGE, 16);
  page1[20] = RESERVE;
  return page1;
}

test('blank trailing page decrypts as zero page', () => {
  const key = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const macKey = deriveMacKey(key, salt);
  const page1 = headerPage(7);
  const enc = Buffer.concat([salt, encryptPage(page1, key, macKey, 1), Buffer.alloc(PAGE)]);
  const out = decryptWechatDb(enc, key, { order: 'little' });
  assert.ok(out, 'decrypt should tolerate blank page');
  assert.equal(out.length, PAGE * 2);
  assert.ok(out.subarray(PAGE).every((b) => b === 0));
});

test('verifyKeyForPage1 still true for real layout', () => {
  const key = crypto.randomBytes(32);
  const salt = crypto.randomBytes(16);
  const page1 = headerPage(13);
  const macKey = deriveMacKey(key, salt);
  const encrypted = encryptPage(page1, key, macKey, 1);
  const rebuilt = Buffer.concat([salt, encrypted]);
  assert.equal(verifyKeyForPage1(key, rebuilt.subarray(0, PAGE)), true);
});
