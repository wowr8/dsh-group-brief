import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// 只做提示：这里记录的是开发时实际验证过的客户端版本，不是硬性兼容承诺。
export const SUPPORTED_CLIENTS = {
  wechat: { min: '4.0.0.0', max: '4.2.99.999', label: '4.0–4.2.x（实测 4.2.1.8）' },
  qq: { min: '9.9.0.0', max: '9.9.99.99999', label: '9.9.x（实测 9.9.37）' },
};

export function parseVersion(value) {
  const match = String(value ?? '').match(/\d+(?:\.\d+){0,3}/);
  return match ? match[0].split('.').map(Number) : null;
}

export function compareVersion(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  const n = Math.max(left.length, right.length, 4);
  for (let i = 0; i < n; i++) {
    const x = left[i] ?? 0;
    const y = right[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export function clientVersionCheck(platform, installed, supported = SUPPORTED_CLIENTS[platform]) {
  if (!supported) return { ok: false, level: 'bad', detail: '没有配置该平台的版本范围', fix: '联系作者更新插件。' };
  if (!installed) return { ok: false, level: 'warn', detail: '没检测到本机客户端版本', fix: '确认微信 / QQ 已安装并至少登录过一次。' };
  const low = compareVersion(installed, supported.min);
  const high = compareVersion(installed, supported.max);
  const ok = low !== null && high !== null && low >= 0 && high <= 0;
  let detail = '本机 ' + installed + ' · 支持 ' + supported.label;
  if (high !== null && high > 0) detail += '（本机高于已测试上限）';
  else if (low !== null && low < 0) detail += '（本机低于最低支持版本）';
  return {
    ok,
    level: ok ? 'ok' : 'bad',
    detail,
    fix: ok ? '' : '如果刚升级了客户端，先等插件适配；仍要使用可回退到已测试版本。',
  };
}

// 读本机安装版本；不读聊天数据，不联网。失败时返回空对象，由调用方标成提醒。
export async function detectClientVersions() {
  if (process.platform !== 'win32') return {};
  const script = "$out = @{}\n$w = (Get-ItemProperty 'HKCU:\\Software\\Tencent\\Weixin' -ErrorAction SilentlyContinue).InstallPath\n$cands = @()\nif ($w) { $cands += (Join-Path $w 'Weixin.exe') }\n$pf = $env:ProgramFiles\n$pf86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')\nforeach ($d in @($pf, $pf86, 'D:\\Program Files', 'E:\\Program Files', 'F:\\Program Files')) {\n  if ($d) { $cands += (Join-Path $d 'Tencent\\Weixin\\Weixin.exe') }\n}\nforeach ($p in $cands) {\n  if ($p -and (Test-Path -LiteralPath $p)) { $out.wechat = (Get-Item -LiteralPath $p).VersionInfo.ProductVersion; break }\n}\n$q = (Get-ItemProperty 'HKCU:\\Software\\Tencent\\QQNT' -ErrorAction SilentlyContinue).version\nif (-not $q) {\n  $proc = Get-Process QQ -ErrorAction SilentlyContinue | Select-Object -First 1\n  if ($proc) { $q = (Get-Item -LiteralPath $proc.Path).VersionInfo.ProductVersion }\n}\nif ($q) { $out.qq = [string]$q }\n$out | ConvertTo-Json -Compress";
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024,
    });
    const line = String(stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '{}';
    const parsed = JSON.parse(line);
    const out = {};
    if (parsed.wechat) out.wechat = String(parsed.wechat);
    if (parsed.qq) out.qq = String(parsed.qq);
    return out;
  } catch { return {}; }
}
