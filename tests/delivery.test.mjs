import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DeliveryService } from '../delivery.mjs';

// 沙箱里 os.tmpdir() 不可写，统一落在 tests/.tmp。
const root = path.join(import.meta.dirname, '.tmp', 'delivery-' + process.pid);
const paths = () => ({
  stateDir: path.join(root, 'state'),
  inboxDir: path.join(root, 'inbox'),
});
const setup = () => { fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(root, { recursive: true }); return paths(); };

const fakeLlm = () => ({ createUserMessage: ({ content, source }) => ({ id: 'msg-1', content, source }) });

test('没有会话服务时如实失败并落盘到收件箱', async () => {
  const p = setup();
  const delivery = new DeliveryService({ ctx: { get: () => undefined }, paths: p, llmLoader: async () => fakeLlm() });
  const result = await delivery.send({ runId: 'r1', text: '正文' });
  assert.equal(result.ok, false);
  assert.match(result.error, /会话|构造/);
  assert.equal(result.spooled.ok, true);
  assert.equal(fs.existsSync(path.join(result.spooled.dir, 'message.md')), true);
});

test('有活动助手时把报告文件作为附件投递，不在正文里堆路径', async () => {
  const p = setup();
  const sent = [];
  const file = path.join(root, 'a.png');
  fs.writeFileSync(file, 'png-bytes');
  const saved = [];
  const attachments = { saveFile: async ({ data, name }) => { const ref = { attachmentId: 'sha256:test', name, bytes: data.byteLength }; saved.push(ref); return ref; } };
  const agent = { session: { id: 's-1' }, followup: (message) => { sent.push(message); } };
  const ctx = { get: (name) => (name === 'agents' ? { get: (id) => (id === 's-1' ? agent : undefined) } : name === 'attachments' ? attachments : undefined) };
  const delivery = new DeliveryService({ ctx, paths: p, llmLoader: async () => fakeLlm() });
  delivery.rememberSession('s-1');
  const result = await delivery.send({ runId: 'r2', text: '正文', files: [{ file }] });
  assert.equal(result.ok, true);
  assert.equal(result.via, 'agents.followup');
  assert.equal(sent.length, 1);
  assert.match(sent[0].content[0].text, /正文/);
  assert.match(sent[0].content[0].text, /报告文件见下方附件/);
  assert.ok(!sent[0].content[0].text.includes(file), '正文不应再显示原始路径');
  assert.equal(sent[0].content[1].type, 'file');
  assert.equal(sent[0].content[1].attachment.name, 'a.png');
  assert.equal(sent[0].content[1].attachment.bytes, 9);
  assert.equal(saved.length, 1);
  assert.equal(sent[0].source.kind, 'user');
  assert.equal(delivery.readPending().entries.at(-1).delivered, true);
});

test('投递会话会写进 state，并在没有参数时复用', async () => {
  const p = setup();
  const delivery = new DeliveryService({ ctx: { get: () => undefined }, paths: p, llmLoader: async () => fakeLlm() });
  assert.equal(delivery.targetSessionId(''), null);
  delivery.rememberSession('s-9');
  assert.equal(delivery.targetSessionId(''), 's-9');
  const again = new DeliveryService({ ctx: { get: () => undefined }, paths: p, llmLoader: async () => fakeLlm() });
  assert.equal(again.targetSessionId(''), 's-9');
  assert.equal(again.targetSessionId('s-2'), 's-2');
});

test('probe 报告会话服务是否可用', async () => {
  const p = setup();
  const none = new DeliveryService({ ctx: { get: () => undefined }, paths: p });
  assert.equal(none.probe().ok, false);
  assert.match(none.probe().detail, /没有会话服务/);
  const agent = { followup() {} };
  const ctx = { get: (name) => (name === 'agents' ? { get: () => agent } : undefined) };
  const ready = new DeliveryService({ ctx, paths: p });
  ready.rememberSession('s-1');
  assert.equal(ready.probe().ok, true);
  assert.equal(ready.probe().live, true);
});
