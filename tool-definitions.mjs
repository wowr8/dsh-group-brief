// 群消息助手工具目录：白名单群只读采集 + 结构化汇报 + 报告读取；微信与 QQ 同一套。
const empty = () => ({ type: 'object', properties: {}, additionalProperties: false });
const platformField = { type: 'string', enum: ['wechat', 'qq'], description: 'wechat 或 qq，默认 wechat。' };

export const TOOL_DEFINITIONS = [
  {
    name: 'wx_groups_status',
    description: '读取群消息助手状态：当前账号、密钥库、白名单群、上次运行、待投递、数据目录。只读。',
    parameters: empty(),
  },
  {
    name: 'wx_groups_list',
    description: '列出本机某平台（微信或 QQ）可采集的群，含消息条数与最近消息时间。只读本地数据库。',
    parameters: {
      type: 'object',
      properties: { platform: platformField },
      additionalProperties: false,
    },
  },
  {
    name: 'wx_groups_set',
    description: '设置要汇报的群。rooms 传群 id（从 wx_groups_list 取），mode=replace 覆盖 / add 追加 / remove 移除。',
    parameters: {
      type: 'object',
      properties: {
        platform: platformField,
        rooms: { type: 'array', items: { type: 'string' }, description: '群 id 列表。' },
        mode: { type: 'string', enum: ['replace', 'add', 'remove'], description: '默认 replace。' },
      },
      required: ['rooms'],
      additionalProperties: false,
    },
  },
  {
    name: 'wx_brief_run',
    description: '立即跑一次群消息汇报：采集白名单群指定时间范围的消息，过滤后交模型汇总，生成 PNG/HTML/Markdown 并投递到 DSH 会话。',
    parameters: {
      type: 'object',
      properties: {
        platform: platformField,
        daysBack: { type: 'integer', description: '往前几天，0 表示今天 00:00 到现在，最多 3。' },
        groups: { type: 'array', items: { type: 'string' }, description: '临时指定群 id；不传用白名单。' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'wx_report_list',
    description: '列出已生成的报告文件（平台、日期、群名、格式、大小）。',
    parameters: {
      type: 'object',
      properties: {
        platform: platformField,
        limit: { type: 'integer', description: '最多返回多少条，默认 50。' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'wx_report_read',
    description: '读取一份报告正文；Markdown 返回全文，HTML/PNG 返回文件说明。',
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string', description: '报告文件的绝对路径（从 wx_report_list 取）。' },
        date: { type: 'string', description: 'YYYY-MM-DD，读当天最近一份微信报告。' },
        platform: platformField,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'wx_runs',
    description: '读取最近的运行记录：时间、来源（手动/自动/补跑/重试）、结果、群数、失败原因。',
    parameters: {
      type: 'object',
      properties: { limit: { type: 'integer', description: '最多返回多少条，默认 30。' } },
      additionalProperties: false,
    },
  },
  {
    name: 'wx_diagnostics',
    description: '自检 14 项：微信/QQ 登录态与数据库、客户端版本、采集可行性、时间范围查询、生成报告、发送、过滤规则、待重试轮、补跑检查、磁盘空间。',
    parameters: empty(),
  },
];

// 注册前和执行前均使用同一份定义；只接受目录中声明的简单参数。
export function validateToolArguments(definition, args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new TypeError('工具参数必须是 JSON 对象。');
  const schema = definition.parameters;
  for (const key of schema.required ?? []) {
    if (!Object.hasOwn(args, key)) throw new TypeError('缺少参数：' + key);
  }
  for (const [key, value] of Object.entries(args)) {
    const field = schema.properties[key];
    if (!field) throw new TypeError('不支持的参数：' + key);
    if (field.type === 'array') {
      if (!Array.isArray(value)) throw new TypeError('参数 ' + key + ' 必须是数组。');
      continue;
    }
    if (field.type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== field.type) throw new TypeError('参数 ' + key + ' 类型错误。');
    if (field.enum && !field.enum.includes(value)) throw new TypeError('参数 ' + key + ' 取值不在允许范围。');
  }
  if (args.daysBack !== undefined && (args.daysBack < 0 || args.daysBack > 3)) throw new RangeError('往前天数须在 0 到 3 之间。');
  if (args.limit !== undefined && (args.limit < 1 || args.limit > 200)) throw new RangeError('返回条数须在 1 到 200 之间。');
  if (args.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw new TypeError('日期格式须为 YYYY-MM-DD。');
  if (args.file !== undefined && (typeof args.file !== 'string' || !args.file.trim())) throw new TypeError('报告文件路径不能为空。');
  if (args.file === undefined && args.date === undefined && definition.name === 'wx_report_read') throw new TypeError('wx_report_read 需要 file 或 date。');
  if (args.rooms !== undefined) {
    if (args.rooms.length < 1 || args.rooms.length > 100) throw new RangeError('群数量须在 1 到 100 之间。');
    for (const item of args.rooms) if (typeof item !== 'string' || !item.trim()) throw new TypeError('群 id 必须是非空字符串。');
  }
  if (args.groups !== undefined && args.groups.length > 100) throw new RangeError('临时群数量过多。');
  return args;
}
