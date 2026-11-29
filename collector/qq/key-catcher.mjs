// QQ NT 库口令自动抓取：dump QQ 进程内存 → 抽候选串 → 逐条对 nt_msg.db 首页做 PBKDF2+AES 校验。
// 只在用户点「自动抓取口令」时运行；口令只在 QQ 登录瞬间的短命进程内存里出现过，
// 空闲态（登录完成几分钟后）内存里扫不到，所以流程是「用户重启 QQ → 抓取器盯着进程变化 → 登录窗口期反复 dump+扫描」。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { QQ_HEADER_SIZE, QQ_PAGE_SIZE, QQ_RESERVE } from './qqnt.mjs';

const IV_OFFSET = QQ_PAGE_SIZE - QQ_RESERVE;
const PBKDF2_ITER = 4000;

// ---------- 候选抽取 ----------

const isPrintable = (b) => b >= 0x20 && b <= 0x7e;

// 从一段内存里抽 16 字符候选串：ASCII 可打印 run 的 16 字滑窗 + UTF-16LE（Qt QString 形态）。
// 口令可能带 ? : # { > , 等符号（都在可打印区间），所以不做字母数字过滤。
export function extractCandidates(buf, add) {
  const push = (s) => { if (s.length >= 16 && s.length <= 64) add(s); };
  const n = buf.length;
  let i = 0;
  while (i < n) {
    const b = buf[i];
    if (!isPrintable(b)) { i += 1; continue; }
    let j = i;
    while (j < n && isPrintable(buf[j])) j += 1;
    feedRun(buf.toString('latin1', i, j), push);
    i = j;
  }
  // UTF-16LE：形如 [print][00][print][00]...
  i = 0;
  while (i + 1 < n) {
    if (buf[i + 1] !== 0 || !isPrintable(buf[i])) { i += 1; continue; }
    let j = i;
    const chars = [];
    while (j + 1 < n && buf[j + 1] === 0 && isPrintable(buf[j]) && chars.length < 256) { chars.push(buf[j]); j += 2; }
    if (chars.length >= 16) feedRun(Buffer.from(chars).toString('latin1'), push);
    i = j;
  }
}

function feedRun(run, push) {
  if (run.length < 16) return;
  // 短 run 全滑窗；超长 run 也全滑窗（口令可能藏在大段可打印数据中段），
  // 病态巨串由扫描端的 200 万候选总量闸兜底。
  const windows = run.length - 15;
  for (let k = 0; k < windows; k++) push(run.slice(k, k + 16));
}

// ---------- 单候选校验 ----------

// 从 nt_msg.db 原始字节取出 page1 校验参数（salt / iv / 密文）。
export function page1Probe(dbBytes) {
  const page1 = dbBytes.subarray(QQ_HEADER_SIZE, QQ_HEADER_SIZE + QQ_PAGE_SIZE);
  if (page1.length < QQ_PAGE_SIZE) return null;
  return {
    salt: page1.subarray(0, 16).toString('hex'),
    iv: page1.subarray(IV_OFFSET, IV_OFFSET + 16).toString('hex'),
    ct: page1.subarray(16, IV_OFFSET).toString('hex'),
  };
}

// 与 qqnt.verifyQqPassphrase 同判据（页大小 4096 + 头部结构字节），但只对 page1、只算一次 pbkdf2。
export function verifyCandidate(passphrase, probe) {
  const salt = Buffer.from(probe.salt, 'hex');
  const encKey = crypto.pbkdf2Sync(Buffer.from(passphrase, 'latin1'), salt, PBKDF2_ITER, 32, 'sha512');
  const d = crypto.createDecipheriv('aes-256-cbc', encKey, Buffer.from(probe.iv, 'hex'));
  d.setAutoPadding(false);
  const plain = Buffer.concat([d.update(Buffer.from(probe.ct, 'hex')), d.final()]);
  return plain.length > 8 && plain[0] === 0x10 && plain[1] === 0x00 && plain[5] === 64 && plain[6] === 32 && plain[7] === 32;
}

// ---------- worker 池扫描 ----------
// worker 代码用单引号行拼出来，避免源码里出现模板串（打包/转义都省事）。

const WORKER_LINES = [
  "const { parentPort } = require('node:worker_threads');",
  "const crypto = require('node:crypto');",
  "parentPort.on('message', (msg) => {",
  "  const { probe, batch } = msg;",
  "  const salt = Buffer.from(probe.salt, 'hex');",
  "  const iv = Buffer.from(probe.iv, 'hex');",
  "  const ct = Buffer.from(probe.ct, 'hex');",
  "  let hit = null;",
  "  try {",
  "    for (const pass of batch) {",
  "      const encKey = crypto.pbkdf2Sync(Buffer.from(pass, 'latin1'), salt, 4000, 32, 'sha512');",
  "      const d = crypto.createDecipheriv('aes-256-cbc', encKey, iv);",
  "      d.setAutoPadding(false);",
  "      const plain = Buffer.concat([d.update(ct), d.final()]);",
  "      if (plain[0] === 16 && plain[1] === 0 && plain[5] === 64 && plain[6] === 32 && plain[7] === 32) { hit = pass; break; }",
  "    }",
  "  } catch {}",
  "  parentPort.postMessage({ hit, size: batch.length });",
  "});",
];

// 对一批候选逐条校验；命中即返回口令，扫完没中返回 null。
export async function scanCandidates(candidates, probe, { workers = 6, signal } = {}) {
  if (!probe) return null;
  const list = Array.isArray(candidates) ? candidates.slice() : [...candidates];
  if (!list.length) return null;
  const n = Math.max(1, Math.min(workers || 6, 16));
  let next = 0;
  let hit = null;
  await new Promise((resolve) => {
    const pool = [];
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      for (const w of pool) { try { w.terminate(); } catch {} }
      resolve();
    };
    const feed = (w) => {
      if (finished) return;
      if (next >= list.length) { if (pool.every((x) => x.__idle)) finish(); return; }
      w.__idle = false;
      const slice = list.slice(next, next + 4000);
      next += slice.length;
      w.postMessage({ probe, batch: slice });
    };
    for (let i = 0; i < n; i++) {
      const w = new Worker(WORKER_LINES.join('\n'), { eval: true });
      pool.push(w);
      w.__idle = true;
      w.on('message', (msg) => {
        if (msg.hit) { hit = msg.hit; return finish(); }
        w.__idle = true;
        feed(w);
      });
      w.on('error', () => { w.__idle = true; feed(w); });
      feed(w);
    }
    if (signal) {
      if (signal.aborted) return finish();
      signal.addEventListener('abort', finish, { once: true });
    }
  });
  return hit;
}

// ---------- 进程列表 / 内存 dump ----------

export function listQqPids() {
  return new Promise((resolve) => {
    const child = spawn('tasklist', ['/FI', 'IMAGENAME eq QQ.exe', '/FO', 'CSV', '/NH'], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.on('close', () => {
      const pids = [];
      for (const line of out.split(/\r?\n/)) {
        const m = line.match(/^"QQ\.exe","(\d+)"/i);
        if (m) pids.push(Number(m[1]));
      }
      resolve(pids);
    });
    child.on('error', () => resolve([]));
  });
}

// PS 5.1 兼容的内存 dump：VirtualQueryEx + ReadProcessMemory，只读可读区域。
// 注意参数名不能叫 Pid（PowerShell 只读自动变量）；Add-Type 的 Temp 目录要指到自己的工作目录。
const DUMP_PS1_LINES = [
  'param([string]$ProcId, [string]$Out)',
  '$here = Split-Path -Parent $MyInvocation.MyCommand.Path',
  "$env:TEMP = Join-Path $here '.tmp'; $env:TMP = $env:TEMP",
  'New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null',
  'Add-Type -TypeDefinition @"',
  'using System;',
  'using System.IO;',
  'using System.Runtime.InteropServices;',
  'public class DshMemDump {',
  '    [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);',
  '    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool ReadProcessMemory(IntPtr h, ulong addr, byte[] buf, IntPtr size, out IntPtr read);',
  '    [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr VirtualQueryEx(IntPtr h, ulong addr, ref MBI info, uint len);',
  '    [StructLayout(LayoutKind.Sequential)] public struct MBI {',
  '        public ulong BaseAddress; public ulong AllocationBase; public uint AllocationProtect; public ulong RegionSize;',
  '        public uint State; public uint Protect; public uint Type;',
  '    }',
  '    const uint PROCESS_VM_READ = 0x0010; const uint PROCESS_QUERY_INFORMATION = 0x0400;',
  '    public static long Dump(int pid, string outFile) {',
  '        IntPtr h = OpenProcess(PROCESS_VM_READ | PROCESS_QUERY_INFORMATION, false, pid);',
  '        if (h == IntPtr.Zero) return -1;',
  '        long total = 0; ulong addr = 0; ulong maxAddr = 0x7FFFFFFFFFFF;',
  '        byte[] buf = new byte[4 * 1024 * 1024];',
  '        using (FileStream fs = new FileStream(outFile, FileMode.Create, FileAccess.Write)) {',
  '            while (addr < maxAddr) {',
  '                MBI mbi = new MBI();',
  '                if (VirtualQueryEx(h, addr, ref mbi, (uint)Marshal.SizeOf(typeof(MBI))) == IntPtr.Zero) break;',
  '                ulong next = mbi.BaseAddress + mbi.RegionSize;',
  '                bool readable = (mbi.State == 0x1000) && ((mbi.Protect & 0x01) == 0) && ((mbi.Protect & 0x100) == 0) && (mbi.RegionSize <= 268435456UL);',
  '                if (readable) {',
  '                    ulong toRead = mbi.RegionSize; ulong cur = mbi.BaseAddress;',
  '                    while (toRead > 0) {',
  '                        int chunk = (int)Math.Min((ulong)buf.Length, toRead);',
  '                        IntPtr got;',
  '                        if (ReadProcessMemory(h, cur, buf, (IntPtr)chunk, out got) && got.ToInt64() > 0) { fs.Write(buf, 0, got.ToInt32()); total += got.ToInt64(); }',
  '                        cur += (ulong)chunk; toRead -= (ulong)chunk;',
  '                    }',
  '                }',
  '                addr = next;',
  '                if (next <= mbi.BaseAddress) break;',
  '            }',
  '        }',
  '        return total;',
  '    }',
  '}',
  '"@',
  '$bytes = [DshMemDump]::Dump([int]$ProcId, $Out)',
  'if ($bytes -lt 0) { Write-Output "FAIL"; exit 1 }',
  'Write-Output ("OK " + $bytes)',
];

export function dumpQqMem(pid, outFile, workDir) {
  return new Promise((resolve) => {
    try { fs.mkdirSync(workDir, { recursive: true }); } catch (error) { return resolve({ ok: false, error: String(error) }); }
    const script = path.join(workDir, 'dsh-qq-dump.ps1');
    fs.writeFileSync(script, DUMP_PS1_LINES.join('\r\n'), 'utf8');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-ProcId', String(pid), '-Out', outFile], { windowsHide: true, cwd: workDir });
    let out = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, 90_000);
    child.stdout.on('data', (d) => { out += String(d); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const m = out.match(/OK (\d+)/);
      if (code === 0 && m) return resolve({ ok: true, bytes: Number(m[1]) });
      resolve({ ok: false, error: 'dump 失败（pid ' + pid + '）' });
    });
    child.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, error: String(error) }); });
  });
}

// ---------- 一次完整扫描：dump 文件 → 候选 → 校验 → 删 dump ----------

export async function scanDumpFile(dumpFile, dbBytes, { workers = 6, seen = new Set(), onProgress } = {}) {
  const probe = page1Probe(dbBytes);
  if (!probe) return { hit: null, candidates: 0, error: 'QQ 数据库读不出可校验的首页。' };
  let buf;
  try { buf = fs.readFileSync(dumpFile); } catch (error) { return { hit: null, candidates: 0, error: '读不了 dump：' + error.message }; }
  const fresh = [];
  extractCandidates(buf, (s) => {
    if (fresh.length >= 2_000_000) return; // 总量闸：单份 dump 最多试 200 万候选，防病态内存把扫描拖死
    if (!seen.has(s)) { seen.add(s); fresh.push(s); }
  });
  buf = null;
  try { fs.unlinkSync(dumpFile); } catch {}
  const hit = await scanCandidates(fresh, probe, { workers });
  if (onProgress) onProgress({ file: path.basename(dumpFile), candidates: fresh.length });
  return { hit, candidates: fresh.length };
}
