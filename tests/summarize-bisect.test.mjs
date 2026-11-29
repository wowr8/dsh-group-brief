import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.WECHAT_BRIEF_STATE_DIR = path.join(import.meta.dirname, '.tmp', 'bisect-state');
const { WechatBriefService } = await import('../service.mjs');

const messages = (n) => Array.from({ length: n }, (_, i) => ({
  id: 'm' + (i + 1), local: '2026-11-28 10:00', sender: '甲', text: '内容' + (i + 1),
}));

const okJson = JSON.stringify({
  intro: '本期一条结论',
  topics: [{ title: '主题', points: [{ text: '要点', n: [1] }] }],
  followups: [], resolved: [], open: [], other: [],
});

test('模型 max-tokens 截断时自动二分重试，结果仍合并成一份', async () => {
  const calls = [];
  const summarize = async ({ prompt }) => {
    const n = (prompt.match(/^\[\d+\]/gm) || []).length;
    calls.push(n);
    if (n > 30) throw Object.assign(new Error('模型未完整返回汇报（max-tokens）。'), { code: 'BRIEF_INCOMPLETE' });
    return okJson;
  };
  const svc = new WechatBriefService({ summarize });
  const out = await svc.summarizeGroup({ platform: 'wechat', group: { name: '测试群' }, messages: messages(60), windowText: '今天' });
  assert.equal(out.counted, 60);
  assert.equal(out.chunks, 1);
  assert.deepEqual(calls, [60, 30, 30]);
  assert.ok(out.structured.topics.length >= 1);
  assert.equal(out.structured.topics[0].points[0].ids.length, 1);
});

test('非截断错误直接抛出，不重试', async () => {
  let calls = 0;
  const summarize = async () => { calls++; throw new Error('网络断了'); };
  const svc = new WechatBriefService({ summarize });
  await assert.rejects(() => svc.summarizeGroup({ platform: 'wechat', group: { name: '测试群' }, messages: messages(10), windowText: '今天' }), /网络断了/);
  assert.equal(calls, 1);
});

test('模型不接受大 maxTokens 时自动降到 2000 再试', async () => {
  const budgets = [];
  const summarize = async ({ prompt, maxTokens }) => {
    budgets.push(maxTokens);
    const n = (prompt.match(/^\[\d+\]/gm) || []).length;
    if (maxTokens > 2048) throw new Error('max_tokens is too large: 6000');
    if (n > 30) throw Object.assign(new Error('模型未完整返回汇报（max-tokens）。'), { code: 'BRIEF_INCOMPLETE' });
    return okJson;
  };
  const svc = new WechatBriefService({ summarize });
  const out = await svc.summarizeGroup({ platform: 'wechat', group: { name: '测试群' }, messages: messages(40), windowText: '今天' });
  assert.equal(out.counted, 40);
  assert.deepEqual(budgets, [6000, 2000, 6000, 2000, 6000, 2000]);
});

test('分块参数收紧：60 条 / 9000 字', async () => {
  const model = await import('../report/model.mjs');
  assert.equal(model.CHUNK_MESSAGES, 60);
  assert.equal(model.CHUNK_CHARS, 9000);
  assert.ok(model.REPORT_SYSTEM.includes('1200 字以内'));
});
