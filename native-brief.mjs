import { randomUUID } from 'node:crypto';

// 从 llm 服务里找一个可用的文本模型：不同版本暴露的枚举方法名不一样，逐个试。
async function probeRoute(llm, signal) {
  for (const method of ['listModels', 'models', 'listProviders', 'providers']) {
    if (typeof llm?.[method] !== 'function') continue;
    try {
      const list = await llm[method](signal);
      const flat = [];
      if (Array.isArray(list)) flat.push(...list);
      else if (list && typeof list === 'object') for (const [key, value] of Object.entries(list)) {
        if (Array.isArray(value)) for (const item of value) flat.push({ provider: key, ...(item && typeof item === 'object' ? item : { model: String(item) }) });
        else if (value && typeof value === 'object') flat.push({ provider: key, ...value });
      }
      const hit = flat.find(item => item && (item.id || item.model) && (item.provider || item.providerId));
      if (hit) return { provider: hit.provider || hit.providerId, model: hit.model || hit.id };
    } catch { /* 换下一种枚举方式 */ }
  }
  return null;
}

// 复用当前 DSH 模型路由做纯文本汇报生成；不读凭据、不读普通会话历史。
export function createNativeBrief({ getLlm, getRoute }) {
  return async function summarize({ system, prompt, signal, maxTokens = 2000 } = {}) {
    const llm = getLlm?.();
    if (!llm || typeof llm.stream !== 'function' || typeof llm.resolveModelInfo !== 'function') {
      throw Object.assign(new Error('DSH 模型服务未就绪，无法生成汇报。'), { code: 'NO_LLM' });
    }
    let route = await getRoute?.();
    if (!route?.provider || !route?.model) route = await probeRoute(llm, signal);
    if (!route?.provider || !route?.model) {
      throw Object.assign(new Error('还没有可用的模型：请先在 DSH 里调用一次本插件工具，或打开本插件的设置页刷新后重试。'), { code: 'NO_MODEL_ROUTE' });
    }
    signal?.throwIfAborted();
    const info = await llm.resolveModelInfo(route.provider, route.model, signal);
    const shortReplyControls = Array.isArray(info?.reasoning?.efforts) && info.reasoning.efforts.some(e => e.id === 'off') ? { reasoningEffort: 'off' } : {};
    const messages = [{
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: String(prompt ?? '') }],
      source: { kind: 'plugin', plugin: 'wechat-group-brief', form: 'snapshot', sections: [] },
    }];
    let text = '';
    let finish;
    const deltaIndexes = new Set();
    for await (const chunk of llm.stream({ provider: route.provider, model: route.model, messages, system, maxTokens, ...shortReplyControls, signal, sessionId: route.sessionId ?? undefined })) {
      signal?.throwIfAborted();
      if (chunk.type === 'text-delta') {
        deltaIndexes.add(chunk.index);
        text += chunk.text;
        if (text.length > 12_000) throw new Error('汇报文本超过长度上限。');
      }
      if (chunk.type === 'block-end' && chunk.block?.type === 'text' && !deltaIndexes.has(chunk.index)) text += chunk.block.text;
      if (chunk.type === 'finish') finish = chunk.reason;
    }
    if (finish?.kind !== 'stop' || !text.trim()) {
      throw Object.assign(new Error('模型未完整返回汇报（' + (finish?.kind || '缺少完成标记') + '）。'), { code: 'BRIEF_INCOMPLETE' });
    }
    return text.trim();
  };
}
