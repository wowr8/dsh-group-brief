// 自动汇总调度：按设置里的时间段（最多 3 段）在每段结束时生成并投递；
// 支持周末跳过、最近 3 天缺轮补跑、失败自动重试 2 次。串行执行，同一时段只跑一次。
import { localDay } from './service.mjs';

const TZ = '+08:00';
const minutesOf = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export class BriefSchedule {
  constructor({ getService, intervalMs = 30_000, onError, retryDelayMs = 8_000 } = {}) {
    this.getService = getService;
    this.intervalMs = intervalMs;
    this.onError = onError;
    this.retryDelayMs = retryDelayMs;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, this.intervalMs);
    this.timer.unref?.();
    void this.tick();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.running) return { ok: true, skipped: 'busy' };
    let service;
    let settings;
    try {
      service = await this.getService();
      settings = service.loadSettings();
    } catch (error) { this.report(error); return { ok: false, error: String(error?.message ?? error) }; }
    if (!settings.global.enabled) return { ok: true, skipped: 'disabled' };
    this.running = true;
    try {
      return await this.runDue(service, settings);
    } catch (error) {
      this.report(error);
      return { ok: false, error: String(error?.message ?? error) };
    } finally {
      this.running = false;
    }
  }

  async runDue(service, settings) {
    const now = Date.now();
    const today = localDay(now);
    const state = service.scheduleState();
    const runs = state.runs || {};
    const weekend = [0, 6].includes(new Date(now + 8 * 3600_000).getUTCDay());
    // 调度按平台独立：各自的开时段、周末跳过、范围群。
    for (const platform of ['wechat', 'qq']) {
      if (!settings[platform].enabled) continue;
      const sched = settings.schedule?.[platform];
      if (!sched?.enabled) continue;
      for (let back = 0; back < 3; back++) {
        const day = localDay(now - back * 86_400_000);
        for (const window of sched.windows) {
          const endMs = Date.parse(day + 'T' + window.end + ':00' + TZ);
          if (!Number.isFinite(endMs) || endMs > now) continue;
          const key = day + '|' + window.end + '|' + platform;
          if (runs[key]?.ok) continue;
          if (day === today && weekend && sched.weekendSkip) {
            service.markScheduleKey(key, { ok: true, error: '周末不汇总' });
            continue;
          }
          const groups = (sched.groups?.length ? sched.groups : settings[platform].groups);
          if (!groups.length) continue;
          const trigger = day === today ? 'schedule' : 'catchup';
          let last = null;
          for (let attempt = 0; attempt <= 2; attempt++) {
            last = await this.runOnce(service, { platform, groups, window: { start: Date.parse(day + 'T00:00:00' + TZ), end: endMs }, trigger });
            if (last?.ok) break;
            if (attempt < 2) await sleep(this.retryDelayMs);
          }
          service.markScheduleKey(key, last ?? { ok: false, error: '没有执行' });
          return { ok: last?.ok !== false, platform, day, window, trigger, error: last?.error ?? null };
        }
      }
    }
    return { ok: true, skipped: 'not-due' };
  }

  async runOnce(service, { platform, groups, window, trigger }) {
    try {
      const result = await service.runBrief({ platform, trigger, window, groups });
      if (result?.ok === false) this.report(new Error(result.error || '自动汇总失败。'));
      return result;
    } catch (error) {
      this.report(error);
      return { ok: false, error: String(error?.message ?? error) };
    }
  }

  report(error) {
    try { this.onError?.(error); } catch { /* 记录失败不影响调度 */ }
  }
}
