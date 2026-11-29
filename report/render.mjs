// 报告渲染：Markdown 与离线 HTML 同文；每条结论带真实消息编号，引用原文可折叠核对。
const PLATFORM_LABEL = { wechat: '微信', qq: 'QQ' };
const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function shortRef(ref) {
  const id = String(ref?.id || '');
  const parts = id.split(':');
  if (parts[0] === 'wx') return Number(parts[2] ?? 0) || parts[2];
  if (parts[0] === 'qq') return (parts[2] ?? '') + '/' + (parts[3] ?? '');
  return id;
}

function refLabel(refs) {
  return (refs || []).map(shortRef).filter(Boolean).map(n => '#' + n).join(' ');
}

export function buildDoc({ platform, group, structured, messages, meta }) {
  const byId = new Map((messages || []).map(m => [m.id, m]));
  const withRefs = item => ({
    ...item,
    refs: (item.ids || []).map(id => byId.get(id)).filter(Boolean).map(m => ({
      id: m.id, local: m.local, sender: m.sender || '未知', text: String(m.text || '').slice(0, 300),
    })),
  });
  return {
    platform,
    platformLabel: PLATFORM_LABEL[platform] || platform,
    group: group.name || group.key,
    groupKey: group.key,
    account: meta?.account || '',
    coverageDates: meta?.coverageDates || [],
    windowText: meta?.windowText || '',
    generatedAt: meta?.generatedAt || new Date().toISOString(),
    tags: meta?.tags || [],
    intro: structured.intro || '',
    topics: (structured.topics || []).map(t => ({ title: t.title, points: (t.points || []).map(withRefs) })),
    followups: (structured.followups || []).map(withRefs),
    resolved: (structured.resolved || []).map(withRefs),
    open: (structured.open || []).map(withRefs),
    other: (structured.other || []).map(withRefs),
    stats: meta?.stats || null,
    notes: meta?.notes || [],
  };
}

export function toMarkdown(doc) {
  const lines = [];
  lines.push('# ' + doc.group + ' · 群消息汇报', '');
  if (doc.intro) lines.push('> ' + doc.intro, '');
  lines.push('**来源** ' + doc.platformLabel + ' ｜ **时间范围** ' + (doc.windowText || '—') + ' ｜ **覆盖日期** ' + (doc.coverageDates.join('、') || '—'));
  if (doc.stats) lines.push('**消息** 采集 ' + doc.stats.raw + ' 条，入选 ' + doc.stats.kept + ' 条' + (doc.stats.sampled ? '（超量均匀采样）' : '') + (doc.tags.length ? ' ｜ ' + doc.tags.join(' ｜ ') : ''));
  lines.push('');
  if (doc.topics.length) {
    lines.push('## 讨论');
    for (const topic of doc.topics) {
      lines.push('### ' + (topic.title || '要点'));
      for (const p of topic.points) lines.push('- ' + p.text + (p.refs.length ? ' 〔' + refLabel(p.refs) + '〕' : ''));
      lines.push('');
    }
  }
  if (doc.followups.length) {
    lines.push('## 待办');
    for (const f of doc.followups) {
      lines.push('- ' + f.item + '（负责人：' + f.owner + '，时间：' + f.deadline + '，状态：' + f.status + '）' + (f.refs.length ? ' 〔' + refLabel(f.refs) + '〕' : ''));
    }
    lines.push('');
  }
  const simple = (title, list) => {
    if (!list.length) return;
    lines.push('## ' + title);
    for (const item of list) lines.push('- ' + item.text + (item.refs.length ? ' 〔' + refLabel(item.refs) + '〕' : ''));
    lines.push('');
  };
  simple('已解决', doc.resolved);
  simple('尚未解决', doc.open);
  simple('其他', doc.other);
  if (!doc.topics.length && !doc.followups.length && !doc.resolved.length && !doc.open.length && !doc.other.length) {
    lines.push('_本期没有需要关注的内容。_', '');
  }
  lines.push('---', '**数据范围与阅读口径**');
  lines.push('- 只读取本机已同步的' + doc.platformLabel + '记录，窗口 ' + (doc.windowText || '—') + (doc.account ? '，账号 ' + doc.account : ''));
  lines.push('- 结论后的 #编号 是本地消息编号，可用于回溯；HTML 版点开可看原文摘录。');
  for (const note of doc.notes) lines.push('- ' + note);
  lines.push('- 生成时间 ' + localStamp(doc.generatedAt));
  return lines.join('\n');
}

function localStamp(iso) {
  const d = new Date(iso);
  const t = new Date(d.getTime() + 480 * 60_000);
  return t.toISOString().slice(0, 16).replace('T', ' ');
}

function quoteBlock(refs) {
  if (!refs.length) return '';
  return '<details class="q"><summary>引用 ' + refs.length + ' 条原文</summary>' +
    refs.map(r => '<p><b>' + esc(r.sender) + '</b> <span class="t">' + esc(r.local || '') + '</span> ' + esc(r.text) + '</p>').join('') +
    '</details>';
}

export function toHtmlBody(doc) {
  const sec = (cls) => '<section class="blk ' + cls + '">';
  const parts = [];
  parts.push(sec('head') + '<h1>' + esc(doc.group) + ' · 群消息汇报</h1>' +
    (doc.intro ? '<p class="intro">' + esc(doc.intro) + '</p>' : '') +
    '<p class="meta">' + esc(doc.platformLabel) + ' ｜ ' + esc(doc.windowText || '—') + ' ｜ 覆盖日期 ' + esc(doc.coverageDates.join('、') || '—') +
    (doc.stats ? ' ｜ 采集 ' + doc.stats.raw + ' 条 · 入选 ' + doc.stats.kept + ' 条' + (doc.stats.sampled ? ' · 超量采样' : '') : '') +
    (doc.tags.length ? ' ｜ ' + esc(doc.tags.join(' ｜ ')) : '') + '</p></section>');
  if (doc.topics.length) {
    parts.push(sec('topics') + '<h2>讨论</h2>' + doc.topics.map(t =>
      '<div class="topic"><h3>' + esc(t.title || '要点') + '</h3><ul>' +
      t.points.map(p => '<li>' + esc(p.text) + (p.refs.length ? ' <span class="ref">' + esc(refLabel(p.refs)) + '</span>' : '') + quoteBlock(p.refs) + '</li>').join('') +
      '</ul></div>').join('') + '</section>');
  }
  if (doc.followups.length) {
    parts.push(sec('followups') + '<h2>待办</h2><table><thead><tr><th>事项</th><th>负责人</th><th>时间要求</th><th>状态</th><th>出处</th></tr></thead><tbody>' +
      doc.followups.map(f => '<tr><td>' + esc(f.item) + '</td><td>' + esc(f.owner) + '</td><td>' + esc(f.deadline) + '</td><td>' + esc(f.status) + '</td><td class="ref">' + esc(refLabel(f.refs)) + '</td></tr>').join('') +
      '</tbody></table><div class="quotes">' + doc.followups.map(f => quoteBlock(f.refs)).join('') + '</div></section>');
  }
  const list = (title, cls, items) => {
    if (!items.length) return '';
    return sec(cls) + '<h2>' + title + '</h2><ul>' + items.map(i =>
      '<li>' + esc(i.text) + (i.refs.length ? ' <span class="ref">' + esc(refLabel(i.refs)) + '</span>' : '') + quoteBlock(i.refs) + '</li>').join('') + '</ul></section>';
  };
  parts.push(list('已解决', 'resolved', doc.resolved));
  parts.push(list('尚未解决', 'open', doc.open));
  parts.push(list('其他', 'other', doc.other));
  if (!doc.topics.length && !doc.followups.length && !doc.resolved.length && !doc.open.length && !doc.other.length) {
    parts.push(sec('empty') + '<p>本期没有需要关注的内容。</p></section>');
  }
  parts.push(sec('footer') + '<h2>数据范围与阅读口径</h2><ul>' +
    '<li>只读取本机已同步的' + esc(doc.platformLabel) + '记录，窗口 ' + esc(doc.windowText || '—') + (doc.account ? '，账号 ' + esc(doc.account) : '') + '</li>' +
    '<li>结论后的 #编号 是本地消息编号，点开「引用原文」可核对原话。</li>' +
    doc.notes.map(n => '<li>' + esc(n) + '</li>').join('') +
    '<li>生成时间 ' + esc(localStamp(doc.generatedAt)) + '</li></ul></section>');
  return parts.join('\n');
}

export const BASE_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; padding: 48px 56px 64px; background: #fff; color: #1b1f24;
  font: 16px/1.65 "Microsoft YaHei", "PingFang SC", "Segoe UI", system-ui, sans-serif; }
.wrap { max-width: 1488px; margin: 0 auto; }
.blk { margin: 0 0 28px; }
h1 { font-size: 34px; margin: 0 0 12px; letter-spacing: .3px; }
h2 { font-size: 22px; margin: 28px 0 12px; padding-bottom: 8px; border-bottom: 2px solid #e8ebef; }
h3 { font-size: 18px; margin: 18px 0 8px; }
.intro { font-size: 18px; background: #f4f7fb; border-left: 4px solid #4a7dd6; padding: 12px 16px; margin: 0 0 14px; }
.meta { color: #5b6472; font-size: 14px; margin: 0; }
ul { margin: 6px 0 0; padding-left: 22px; }
li { margin: 6px 0; }
.topic { margin: 0 0 6px; }
.ref { color: #3d6fd0; font-size: 13px; white-space: nowrap; }
table { width: 100%; border-collapse: collapse; margin: 8px 0 4px; font-size: 15px; }
th, td { border: 1px solid #e3e7ee; padding: 8px 10px; text-align: left; vertical-align: top; }
th { background: #f6f8fb; font-weight: 600; }
details.q { margin: 6px 0 2px; }
details.q summary { cursor: pointer; color: #6b7482; font-size: 13px; }
details.q p { margin: 6px 0; padding: 8px 12px; background: #fbfbfc; border: 1px solid #eceff4; border-radius: 6px; font-size: 14px; color: #333a44; }
details.q .t { color: #8a929e; }
.quotes { margin-top: 6px; }
.empty { color: #5b6472; }
.footer { margin-top: 36px; border-top: 1px dashed #d6dbe4; padding-top: 16px; color: #5b6472; font-size: 14px; }
.footer h2 { font-size: 18px; }
@media print { body { padding: 0; } details { display: block; } details > summary { display: none; } }
`;

export function toHtmlDocument(doc) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=1600">' +
    '<title>' + esc(doc.group + ' · ' + doc.coverageDates.join('、')) + '</title>' +
    '<style>' + BASE_CSS + '</style></head><body><div class="wrap">' + toHtmlBody(doc) + '</div></body></html>';
}

// 多群合并成一份 HTML（说明书：2 个以上群改用 HTML 投递）
export function toBundledHtml(docs) {
  const links = docs.map((d, i) => '<li><a href="#r' + i + '">' + esc(d.group) + '</a> <span class="ref">' + esc(d.coverageDates.join('、')) + '</span></li>').join('');
  const body = docs.map((d, i) => '<section class="blk bundle-item" id="r' + i + '">' + toHtmlBody(d) + '</section>').join('<hr>');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=1600">' +
    '<title>群消息汇报 ' + esc(docs.map(d => d.coverageDates.join('、')).join(' ')) + '</title><style>' + BASE_CSS + '</style></head><body><div class="wrap">' +
    '<section class="blk head"><h1>群消息汇报（' + docs.length + ' 个群）</h1><ul>' + links + '</ul></section>' + body + '</div></body></html>';
}
