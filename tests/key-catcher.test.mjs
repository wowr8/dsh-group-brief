import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { QQ_HEADER_SIZE, QQ_PAGE_SIZE, QQ_RESERVE } from '../collector/qq/qqnt.mjs';
import { extractCandidates, page1Probe, verifyCandidate, scanCandidates, scanDumpFile } from '../collector/qq/key-catcher.mjs';

const IV_OFFSET = QQ_PAGE_SIZE - QQ_RESERVE;

// 造一个能用口令解开的 QQ 加密库：1024B 自定义头（含 SQLite 前缀与 QQ_NT DB 标记）+ 加密 page1。
function makeQqDb(passphrase) {
  const salt = crypto.randomBytes(16);
  const encKey = crypto.pbkdf2Sync(Buffer.from(passphrase, 'latin1'), salt, 4000, 32, 'sha512');
  const plain = Buffer.alloc(QQ_PAGE_SIZE - 16 - QQ_RESERVE);
  plain.writeUInt16BE(QQ_PAGE_SIZE, 0);
  plain[5] = 64; plain[6] = 32; plain[7] = 32;
  const iv = crypto.randomBytes(16);
  const d = crypto.createCipheriv('aes-256-cbc', encKey, iv);
  d.setAutoPadding(false);
  const ct = Buffer.concat([d.update(plain), d.final()]);
  const page1 = Buffer.alloc(QQ_PAGE_SIZE);
  salt.copy(page1, 0);
  ct.copy(page1, 16);
  iv.copy(page1, IV_OFFSET);
  const header = Buffer.alloc(QQ_HEADER_SIZE);
  header.write('SQLite format 3\u0000', 0, 'latin1');
  header.write('QQ_NT DB', 24, 'latin1');
  return Buffer.concat([header, page1]);
}

test('page1Probe 与 verifyCandidate 对合成库判定正确', () => {
  const pass = '?:a#Sm{f>hY,bPZY';
  const db = makeQqDb(pass);
  const probe = page1Probe(db);
  assert.ok(probe, 'probe 取得到');
  assert.equal(verifyCandidate(pass, probe), true);
  assert.equal(verifyCandidate('wrong-passphrase-16', probe), false);
});

test('口令嵌在更长 run 里也能靠滑窗抽出来并命中', async () => {
  const pass = '?:a#Sm{f>hY,bPZY';
  const db = makeQqDb(pass);
  const probe = page1Probe(db);
  const noise = 'the quick brown fox jumps over the lazy dog ' + pass + 'trailing noise text here!!' + 'x'.repeat(80);
  const buf = Buffer.from(noise, 'latin1');
  const seen = new Set();
  const fresh = [];
  extractCandidates(buf, (s) => { if (!seen.has(s)) { seen.add(s); fresh.push(s); } });
  assert.ok(fresh.includes(pass), '候选里应该有完整口令');
  const hit = await scanCandidates(fresh, probe, { workers: 2 });
  assert.equal(hit, pass);
});

test('scanDumpFile 扫假 dump 命中口令并删掉 dump 文件', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const pass = 'K9#mQz$wLp&2VxRd';
  const db = makeQqDb(pass);
  const tmpRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp');
  fs.mkdirSync(tmpRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'qqkey-'));
  const dump = path.join(dir, 'qq_1.bin');
  const junk = Buffer.alloc(64 * 1024, 0x41);
  fs.writeFileSync(dump, Buffer.concat([junk, Buffer.from('prefix-' + pass + '-suffix padding', 'latin1'), junk]));
  const r = await scanDumpFile(dump, db, { workers: 2 });
  assert.equal(r.hit, pass);
  assert.ok(r.candidates > 0);
  assert.equal(fs.existsSync(dump), false, 'dump 文件扫完应删掉');
  fs.rmSync(dir, { recursive: true, force: true });
});
