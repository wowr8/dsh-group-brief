// PNG 渲染：纯 Node 绘制（@napi-rs/canvas），不依赖无头浏览器；1600 宽 2x，超高按 3500px 切片（重叠 80px）。
import fs from 'node:fs';
import path from 'node:path';

export const PNG_WIDTH = 1600;
export const PNG_SCALE = 2;
export const PAGE_CSS_HEIGHT = 7200;
// 成品长边上限（宽 3200 已达标，超高时按切片处理，极端情况才等比缩）
export const MAX_LONG_EDGE = 3840;
// 单张超过这个像素高度就纵向切片
export const TILE_TRIGGER_H = 4000;
// 每片高度上限
export const TILE_MAX_H = 3500;
// 相邻切片重叠像素（保证跨切片的内容不被切断半行）
export const TILE_OVERLAP = 80;

const MARGIN_X = 56;
const CONTENT_W = PNG_WIDTH - MARGIN_X * 2;
const HEADER_H = 72;
const FOOTER_H = 56;
const PAGE_CONTENT_H = PAGE_CSS_HEIGHT - HEADER_H - FOOTER_H;

const FONT_STACK = '"Microsoft YaHei", "Segoe UI", system-ui, sans-serif';
const C = {
  text: '#1b1f24', meta: '#5b6472', ref: '#3d6fd0', rule: '#e8ebef', introBg: '#f4f7fb',
  introBar: '#4a7dd6', thBg: '#f6f8fb', cell: '#e3e7ee', faint: '#8a929e',
};

const fontOf = (size, bold) => (bold ? 'bold ' : '') + size + 'px ' + FONT_STACK;

function line_(text, size, bold, maxW, measure) {
  measure.font = fontOf(size, bold);
  const out = [];
  for (const para of String(text ?? '').split(/\n/)) {
    if (!para) { out.push(''); continue; }
    let cur = '';
    for (const ch of para) {
      const next = cur + ch;
      if (cur && measure.measureText(next).width > maxW) { out.push(cur); cur = ch; } else cur = next;
    }
    out.push(cur);
  }
  return out.length ? out : [''];
}

function drawLines(ctx, lines, x, y, size, lh, color) {
  ctx.fillStyle = color;
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], x, y + i * lh + (lh - size) / 2);
}

function refText(refs) {
  const labels = (refs || []).map(r => {
    const id = String(r?.id || '');
    const parts = id.split(':');
    if (parts[0] === 'wx') return Number(parts[2] ?? 0) || parts[2];
    if (parts[0] === 'qq') return (parts[2] ?? '') + '/' + (parts[3] ?? '');
    return id;
  }).filter(Boolean);
  return labels.length ? '〔' + labels.map(n => '#' + n).join(' ') + '〕' : '';
}

const bulletItem = (text, refs, indent = 22) => {
  const rt = refText(refs);
  return (measure) => {
    measure.font = fontOf(16, false);
    const lines = line_(text, 16, false, CONTENT_W - indent, measure);
    let inline = false;
    if (rt) {
      measure.font = fontOf(13, false);
      const wRef = measure.measureText(rt).width;
      measure.font = fontOf(16, false);
      inline = measure.measureText(lines[lines.length - 1] + ' ').width + wRef <= CONTENT_W - indent;
    }
    const height = lines.length * 26 + (rt && !inline ? 22 : 0) + 12;
    return {
      height,
      draw(ctx, x, y) {
        ctx.beginPath();
        ctx.arc(x + 5, y + 6 + 13, 3, 0, Math.PI * 2);
        ctx.fillStyle = C.meta;
        ctx.fill();
        drawLines(ctx, lines, x + indent, y + 6, 16, 26, C.text);
        if (!rt) return;
        const lastY = y + 6 + (lines.length - 1) * 26;
        if (inline) {
          measure.font = fontOf(16, false);
          const w = measure.measureText(lines[lines.length - 1] + ' ').width;
          ctx.fillStyle = C.ref;
          ctx.font = fontOf(13, false);
          ctx.fillText(rt, x + indent + w, lastY + (26 - 13) / 2 + 4);
          ctx.font = fontOf(16, false);
        } else {
          ctx.fillStyle = C.ref;
          ctx.font = fontOf(13, false);
          ctx.fillText(rt, x + indent, lastY + 26 + 2);
          ctx.font = fontOf(16, false);
        }
      },
    };
  };
};

function tableItem(header, rows) {
  const widths = [600, 150, 170, 140, CONTENT_W - 600 - 150 - 170 - 140];
  return (measure) => {
    const layout = (cells, bold) => {
      measure.font = fontOf(15, bold);
      const wrapped = cells.map((cell, i) => line_(cell, 15, bold, widths[i] - 20, measure));
      const lines = Math.max(1, ...wrapped.map(w => w.length));
      return { wrapped, height: lines * 24 + 20 };
    };
    const head = layout(header, true);
    const body = rows.map(r => layout(r, false));
    const totalH = head.height + body.reduce((s, r) => s + r.height, 0);
    return {
      height: totalH + 8,
      draw(ctx, x, y) {
        const drawRow = (row, top, isHead) => {
          let cx = x;
          for (let i = 0; i < widths.length; i++) {
            if (isHead) { ctx.fillStyle = C.thBg; ctx.fillRect(cx, top, widths[i], row.height); }
            ctx.strokeStyle = C.cell;
            ctx.lineWidth = 1;
            ctx.strokeRect(cx + 0.5, top + 0.5, widths[i] - 1, row.height - 1);
            drawLines(ctx, row.wrapped[i], cx + 10, top + 10, 15, 24, C.text);
            cx += widths[i];
          }
        };
        let top = y;
        drawRow(head, top, true);
        top += head.height;
        for (const row of body) { drawRow(row, top, false); top += row.height; }
      },
    };
  };
}

function buildItems(doc, measure) {
  const items = [];
  const push = (fn) => items.push(fn(measure));

  // 标题
  push(() => {
    const lines = line_(doc.group + ' · 群消息汇报', 34, true, CONTENT_W, measure);
    return {
      height: lines.length * 46 + 12,
      draw: (ctx, x, y) => { ctx.font = fontOf(34, true); drawLines(ctx, lines, x, y, 34, 46, C.text); ctx.font = fontOf(16, false); },
    };
  });

  // 一句话结论
  if (doc.intro) push(() => {
    const lines = line_(doc.intro, 18, false, CONTENT_W - 32, measure);
    const h = lines.length * 30 + 24;
    return {
      height: h + 14,
      draw: (ctx, x, y) => {
        ctx.fillStyle = C.introBg; ctx.fillRect(x, y, CONTENT_W, h);
        ctx.fillStyle = C.introBar; ctx.fillRect(x, y, 4, h);
        ctx.font = fontOf(18, false);
        drawLines(ctx, lines, x + 16, y + 12, 18, 30, C.text);
      },
    };
  });

  // 元信息
  push(() => {
    const parts = [doc.platformLabel, doc.windowText || '—', '覆盖日期 ' + (doc.coverageDates.join('、') || '—')];
    if (doc.stats) parts.push('采集 ' + doc.stats.raw + ' 条 · 入选 ' + doc.stats.kept + ' 条' + (doc.stats.sampled ? ' · 超量采样' : ''));
    if (doc.tags?.length) parts.push(...doc.tags);
    const lines = line_(parts.join(' ｜ '), 14, false, CONTENT_W, measure);
    return {
      height: lines.length * 22 + 6,
      draw: (ctx, x, y) => { ctx.font = fontOf(14, false); drawLines(ctx, lines, x, y, 14, 22, C.meta); },
    };
  });

  const sectionTitle = (title) => push(() => {
    const lines = line_(title, 22, true, CONTENT_W, measure);
    return {
      height: 28 + lines.length * 32 + 10,
      draw: (ctx, x, y) => {
        ctx.font = fontOf(22, true);
        drawLines(ctx, lines, x, y + 28, 22, 32, C.text);
        ctx.fillStyle = C.rule;
        ctx.fillRect(x, y + 28 + lines.length * 32 + 6, CONTENT_W, 2);
        ctx.font = fontOf(16, false);
      },
    };
  });

  if (doc.topics?.length) {
    sectionTitle('讨论');
    for (const topic of doc.topics) {
      push(() => {
        const lines = line_(topic.title || '要点', 18, true, CONTENT_W, measure);
        return {
          height: 18 + lines.length * 28 + 8,
          draw: (ctx, x, y) => { ctx.font = fontOf(18, true); drawLines(ctx, lines, x, y + 18, 18, 28, C.text); ctx.font = fontOf(16, false); },
        };
      });
      for (const p of topic.points || []) push(bulletItem(p.text, p.refs));
    }
  }

  if (doc.followups?.length) {
    sectionTitle('待办');
    push(tableItem(['事项', '负责人', '时间要求', '状态', '出处'],
      doc.followups.map(f => [f.item, f.owner || '未注明', f.deadline || '未注明', f.status || '未注明', refText(f.refs).replace(/[〔〕]/g, '') || '—'])));
  }

  if (doc.resolved?.length) { sectionTitle('已解决'); for (const it of doc.resolved) push(bulletItem(it.text, it.refs)); }
  if (doc.open?.length) { sectionTitle('尚未解决'); for (const it of doc.open) push(bulletItem(it.text, it.refs)); }
  if (doc.other?.length) { sectionTitle('其他'); for (const it of doc.other) push(bulletItem(it.text, it.refs)); }

  if (!doc.topics?.length && !doc.followups?.length && !doc.resolved?.length && !doc.open?.length && !doc.other?.length) {
    push(bulletItem('本期没有需要关注的内容。', []));
  }

  // 页脚口径
  push(() => {
    const notes = ['只读取本机已同步的' + doc.platformLabel + '记录，窗口 ' + (doc.windowText || '—') + (doc.account ? '，账号 ' + doc.account : ''),
      '结论后的 #编号 是本地消息编号，可在 HTML 版点开核对原话。',
      ...(doc.notes || []),
      '生成时间 ' + stamp(doc.generatedAt)];
    measure.font = fontOf(14, false);
    const lines = notes.map(n => line_(n, 14, false, CONTENT_W - 22, measure));
    const total = lines.reduce((s, l) => s + l.length * 24 + 6, 0);
    return {
      height: 76 + total,
      draw: (ctx, x, y) => {
        ctx.fillStyle = C.rule;
        ctx.fillRect(x, y + 24, CONTENT_W, 1);
        ctx.font = fontOf(18, true);
        ctx.fillStyle = C.meta;
        ctx.fillText('数据范围与阅读口径', x, y + 36);
        ctx.font = fontOf(14, false);
        let top = y + 76;
        for (const l of lines) { drawLines(ctx, l, x + 22, top, 14, 24, C.meta); top += l.length * 24 + 6; }
      },
    };
  });

  return items;
}

function stamp(iso) {
  const d = new Date(iso || Date.now());
  const t = new Date(d.getTime() + 480 * 60_000);
  return t.toISOString().slice(0, 16).replace('T', ' ');
}

function paginate(items) {
  const pages = [];
  let cur = [];
  let used = 0;
  for (const item of items) {
    if (cur.length && used + item.height > PAGE_CONTENT_H) { pages.push({ items: cur, used }); cur = []; used = 0; }
    cur.push(item);
    used += item.height;
  }
  if (cur.length) pages.push({ items: cur, used });
  if (!pages.length) pages.push({ items: [], used: 0 });
  return pages;
}

export function pngSize(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    fs.closeSync(fd);
    if (buf.readUInt32BE(0) !== 0x89504e47) return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } catch { return null; }
}

// 兼容旧接口：不再依赖浏览器
export function findBrowser() { return null; }

export async function renderDocPng({ doc, outBasePath, cacheDir }) {
  let canvasLib;
  try { canvasLib = await import('@napi-rs/canvas'); }
  catch { return { ok: false, error: '缺少图片渲染依赖 @napi-rs/canvas，请重新安装插件依赖后重试。' }; }
  const { createCanvas } = canvasLib;
  const measure = createCanvas(16, 16).getContext('2d');
  measure.textBaseline = 'top';

  const items = buildItems(doc, measure);
  const pages = paginate(items);
  fs.mkdirSync(cacheDir, { recursive: true });

  const pxW = PNG_WIDTH * PNG_SCALE;
  const tiles = [];
  for (let p = 0; p < pages.length; p++) {
    const logicalH = Math.min(PAGE_CSS_HEIGHT, Math.ceil(HEADER_H + pages[p].used + FOOTER_H + 20));
    const pxH = Math.ceil(logicalH * PNG_SCALE);
    const canvas = createCanvas(pxW, pxH);
    const ctx = canvas.getContext('2d');
    ctx.scale(PNG_SCALE, PNG_SCALE);
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PNG_WIDTH, logicalH);

    // 页眉
    ctx.font = fontOf(13, false);
    ctx.fillStyle = C.faint;
    if (pages.length > 1) ctx.fillText('第 ' + (p + 1) + '/' + pages.length + ' 页', MARGIN_X, 30);
    const footer = doc.group + ' ｜ ' + doc.platformLabel;
    const fw = ctx.measureText(footer).width;
    ctx.fillText(footer, MARGIN_X + CONTENT_W - fw, 30);

    let y = HEADER_H;
    for (const item of pages[p].items) {
      ctx.font = fontOf(16, false);
      item.draw(ctx, MARGIN_X, y);
      y += item.height;
    }

    tiles.push(...sliceTiles({ canvas, width: pxW, height: pxH, createCanvas }));
  }

  const files = [];
  for (let i = 0; i < tiles.length; i++) {
    const file = i === 0 ? outBasePath : outBasePath.replace(/\.png$/i, '') + '_p' + (i + 1) + '.png';
    try { fs.rmSync(file, { force: true }); } catch { /* 忽略 */ }
    const buffer = tiles[i].toBuffer('image/png');
    fs.writeFileSync(file, buffer);
    files.push({ file, bytes: buffer.length, size: pngSize(file) });
  }
  return { ok: true, files, pages: pages.length, tiles: tiles.length, width: pxW, maxPixelHeight: TILE_MAX_H, maxLongEdge: MAX_LONG_EDGE };
}

// 长图纵向切片：单张超过触发阈值（4000，且受长边上限 3840 压着）就切成每片 ≤3500px、相邻重叠 80px。
function sliceTiles({ canvas, width, height, createCanvas }) {
  if (height <= Math.min(TILE_TRIGGER_H, MAX_LONG_EDGE)) return [canvas];
  const step = TILE_MAX_H - TILE_OVERLAP;
  const starts = [];
  for (let y = 0; y < height; y += step) starts.push(y);
  // 尾片太矮（<600px）时把最后一片上移，让它吃满 3500，避免出现一条细条
  const MIN_TILE_H = 600;
  const last = starts.length - 1;
  if (last > 0 && height - starts[last] < MIN_TILE_H) starts[last] = Math.max(0, height - TILE_MAX_H);
  const out = [];
  for (const y of starts) {
    const h = Math.min(TILE_MAX_H, height - y);
    const tile = createCanvas(width, h);
    tile.getContext('2d').drawImage(canvas, 0, y, width, h, 0, 0, width, h);
    out.push(tile);
  }
  return out;
}
