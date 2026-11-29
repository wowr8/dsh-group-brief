// 群消息助手插件入口：只读采集微信群 / QQ 群消息，结构化汇总后投递到 DSH 会话。
// 结构参照 dsh-douyin-browser-local：native 工具注册 + 统一输出 schema；报告文件不经过图片通道。
import { TOOL_DEFINITIONS, validateToolArguments } from './tool-definitions.mjs';
import { WechatBriefService } from './service.mjs';
import { createNativeSettingsRoute } from './native-settings.mjs';
import { bindNativeSettingsRoutes } from './native-settings-transport.mjs';
import { createNativeBrief } from './native-brief.mjs';
import { BriefSchedule } from './native-schedule.mjs';

export const name = 'wechat-group-brief';
export const inject = ['tools'];

// 原生 ToolRuntime 接收领域 JSON 值，再由 output.render 生成模型上下文。
export const NATIVE_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    tool: { type: 'string' },
    result: { type: 'object', additionalProperties: true },
    images: { type: 'array', items: { type: 'object', additionalProperties: true } },
    imageStatus: { type: 'string' },
  },
  required: ['tool', 'result', 'images', 'imageStatus'],
};

function renderNativeValue(_args, value) {
  return [{ type: 'text', text: JSON.stringify({ tool: value.tool, ...value.result, imageStatus: value.imageStatus }, null, 2) }];
}

function nativeParameters(schema) {
  // 当前 DSH 的 schema 子集不接收长度、正则或数值边界；执行时仍由统一验证器检查。
  return {
    ...schema,
    properties: Object.fromEntries(Object.entries(schema.properties).map(([key, field]) => {
      const { minLength, maxLength, minimum, maximum, pattern, ...supported } = field;
      return [key, supported];
    })),
  };
}

const platformOf = value => (value === 'qq' ? 'qq' : 'wechat');

export function createNativeToolDefinitions({ getService }) {
  return TOOL_DEFINITIONS.map((definition) => ({
    ...definition,
    parameters: nativeParameters(definition.parameters),
    timeoutMs: 180000,
    output: { schema: NATIVE_OUTPUT_SCHEMA, render: renderNativeValue },
    async execute(args, exec = {}) {
      validateToolArguments(definition, args);
      exec.signal?.throwIfAborted();
      const service = await getService();
      try { service.noteModelRoute?.(exec); } catch { /* 记录模型路由失败不影响工具执行 */ }
      let result;
      if (definition.name === 'wx_groups_status') result = service.state();
      else if (definition.name === 'wx_groups_list') result = await service.listGroups({ platform: platformOf(args.platform), signal: exec.signal });
      else if (definition.name === 'wx_groups_set') result = service.setGroups({ platform: platformOf(args.platform), rooms: args.rooms, mode: args.mode ?? 'replace' });
      else if (definition.name === 'wx_brief_run') result = await service.runBrief({
        platform: platformOf(args.platform),
        trigger: 'manual',
        window: service.buildWindow({ daysBack: args.daysBack ?? 0 }),
        groups: args.groups,
        signal: exec.signal,
      });
      else if (definition.name === 'wx_report_list') {
        // 服务层返回的是数组（设置页的 /reports/list 直接用），工具输出必须是对象，这里包一层。
        const platform = platformOf(args.platform);
        const reports = service.reportsList({ platform, limit: args.limit ?? 50 });
        result = { ok: true, platform, total: Array.isArray(reports) ? reports.length : 0, reports: Array.isArray(reports) ? reports : [] };
      }
      else if (definition.name === 'wx_report_read') result = service.reportRead({ file: args.file, date: args.date, platform: platformOf(args.platform) });
      else if (definition.name === 'wx_runs') result = { ok: true, runs: service.runs({ all: true }).slice(0, args.limit ?? 30) };
      else if (definition.name === 'wx_diagnostics') result = await service.diagnostics({ signal: exec.signal });
      else throw new Error('未支持的工具：' + definition.name);
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('服务未返回 JSON 对象。');
      return { tool: definition.name, result, images: [], imageStatus: '本次操作不采集画面。' };
    },
  }));
}

export async function apply(ctx, config = {}) {
  const optionalService = (serviceName) => { try { return ctx.get(serviceName); } catch { return undefined; } };
  let serviceInstance;
  let servicePromise;
  const summarize = (options) => createNativeBrief({
    getLlm: () => optionalService('llm'),
    getRoute: () => serviceInstance?.modelRoute() ?? null,
  })(options);
  const getService = () => {
    if (servicePromise) return servicePromise;
    servicePromise = Promise.resolve()
      .then(() => { serviceInstance = new WechatBriefService({ summarize, ctx }); return serviceInstance; })
      .catch((error) => { servicePromise = undefined; throw error; });
    return servicePromise;
  };
  const definitions = createNativeToolDefinitions({ getService });
  const disposers = [];
  let settingsFiber;
  let schedule;
  let cleanupPromise;
  const teardown = () => cleanupPromise ??= (async () => {
    schedule?.stop();
    await settingsFiber?.dispose?.();
    for (const dispose of disposers.reverse()) dispose?.();
    try { await serviceInstance?.close?.(); } catch { /* 卸载时忽略关闭失败 */ }
  })();
  try {
    for (const tool of definitions) disposers.push(ctx.tools.register(tool));
    // 设置页复用 DSH 自身的 WebServer；缺少对应服务时不影响工具注册。
    settingsFiber = bindNativeSettingsRoutes(ctx, () => createNativeSettingsRoute({ getService }));
    await settingsFiber.ready?.();
    // 定时汇报：只在设置页开了定时且到点时才跑，不额外占资源。
    schedule = new BriefSchedule({ getService, onError: (error) => { console.error('[wechat-brief] 定时汇报失败：' + (error?.message ?? error)); } });
    schedule.start();
    ctx.effect?.(() => teardown);
  } catch (error) { await teardown(); throw error; }
}

export default { name, inject, apply };
