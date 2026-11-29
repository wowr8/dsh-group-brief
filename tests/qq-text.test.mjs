import test from 'node:test';
import assert from 'node:assert/strict';
import { qqMessageText } from '../collector/qq/collect.mjs';

// --- 极简 protobuf 编码器：只够造测试数据 ---
function varint(value) {
  let v = BigInt(value);
  const out = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v) byte |= 0x80;
    out.push(byte);
  } while (v);
  return out;
}
const tag = (num, wt) => varint(num * 8 + wt);
function strField(num, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  return Buffer.from([...tag(num, 2), ...varint(body.length), ...body]);
}
const intField = (num, value) => Buffer.from([...tag(num, 0), ...varint(value)]);
const body = segments => Buffer.concat(segments.map(seg => strField(40800, seg)));
const segment = fields => Buffer.concat(fields);

test('文本段解析成原话', () => {
  const blob = body([segment([intField(45002, 1), strField(45101, '早，开始干活')])]);
  assert.equal(qqMessageText(blob), '早，开始干活');
});

test('图片段标注 [图片]，不把消息判成空', () => {
  const blob = body([segment([
    intField(45002, 2), strField(45402, 'ACE37E84597BFF90A5DCB0598751348A.png'),
    intField(45411, 300), intField(45412, 300),
  ])]);
  assert.equal(qqMessageText(blob), '[图片]');
});

test('引用回复加 [回复] 前缀', () => {
  const blob = body([segment([strField(45101, '收到'), intField(47402, 7)])]);
  assert.equal(qqMessageText(blob), '[回复] 收到');
});

test('9 字节大整数（消息序号）不会截断后面的字段', () => {
  const blob = body([segment([intField(45001, 7713235187142545000n), strField(45101, '发链接啊')])]);
  assert.equal(qqMessageText(blob), '发链接啊');
});

test('畸形 varint 不会死循环', () => {
  const junk = Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01, 0x02]);
  const started = Date.now();
  const text = qqMessageText(junk);
  assert.equal(typeof text, 'string');
  assert.ok(Date.now() - started < 500, '解析畸形数据耗时过长');
});

test('空消息返回空串', () => {
  assert.equal(qqMessageText(Buffer.alloc(0)), '');
});
