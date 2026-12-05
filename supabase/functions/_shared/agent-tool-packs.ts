/**
 * 工具包：把「模型每轮都看 25 个工具」收成「核心常驻 + 按需加载」。
 *
 * 为什么不是按阶段发：模型看不见的能力等于不存在。用户在「看现状」阶段说
 * 「做一个 2 米柜台」，`create_parametric_model` 属于「定落点」，按阶段裁剪时
 * 它不可见，模型只会回「做不到」。所以裁剪单位是「工具包」，模型可以自己开。
 *
 * 这个模块只做纯计算：不读 env、不发请求、不碰数据库。开关与工具表都在
 * agent-runner 里，测试可以直接对字符数断言。
 */

export type ToolPack = 'outdoor' | 'fabrication' | 'research' | 'seating';

export interface ToolPackInfo {
  id: ToolPack;
  label: string;
  when: string;
}

export const TOOL_PACKS: readonly ToolPackInfo[] = [
  { id: 'outdoor', label: '户外平面', when: '户外分区、设施、动线、人员点位' },
  { id: 'fabrication', label: '建模与材质', when: '参数化建模、读取材质、生成材质副本、定制物件需求' },
  { id: 'research', label: '检索', when: '网页检索与正文摘录、地点查询' },
  { id: 'seating', label: '组团试排', when: '课桌/双人桌按人数组团试排' },
];

/** 预判规则只决定「首轮先给哪些包」，判错不致命：模型仍可用 load_tools 自己开。 */
const FABRICATION_HINTS = /(定制|建模|参数化|材质|换色|做一个|做个|打造|生成.{0,4}模型|柜子|柜台|台座|背景板)/;
const SEATING_HINTS = /(课桌|书桌|双人桌|一人一桌|座位|桌椅|座椅|\d{1,4}\s*人)/;
const RESEARCH_HINTS = /(查(一下|一查|询)?|搜(一下|索)?|资料|官网|评价|点评|口碑|地址|电话|营业|价格|报价|档期|租赁|酒店|民宿|场地信息|网页)/;

export interface PackRequest {
  instruction: string;
  brief?: string | undefined;
  /** 请求本身带户外平面观察：户外包首轮就给，与现有户外工具闸同源。 */
  hasOutdoor: boolean;
  webReady: boolean;
  placeReady: boolean;
}

export function packsForRequest(input: PackRequest): ToolPack[] {
  const text = `${input.instruction} ${input.brief ?? ''}`;
  const packs: ToolPack[] = [];
  if (input.hasOutdoor) packs.push('outdoor');
  if (FABRICATION_HINTS.test(text)) packs.push('fabrication');
  if (SEATING_HINTS.test(text)) packs.push('seating');
  if ((input.webReady || input.placeReady) && RESEARCH_HINTS.test(text)) packs.push('research');
  return packs;
}

/**
 * 提示词里的第 1 层元数据：只列包名和用途，不列 19k 字工具说明。
 * 这段太长会把省下来的上下文又吃回去，控制在 4 行以内。
 */
export function renderToolPackCatalog(): string {
  return [
    '工具分核心与工具包：核心工具始终可用；需要包里的能力时先调用 load_tools 打开，下一轮即可使用。不要因为当前没看到某个工具就说做不到。',
    '包目录：',
    ...TOOL_PACKS.map(pack => `- ${pack.id}：${pack.when}。`),
    'load_tools 只增不减；同一批调用里「开包 + 用包内工具」会被整批拒绝——先开包，下一轮再用。',
  ].join('\n');
}

type NamedTool = { function: { name: string; description?: string; parameters?: unknown } };

/**
 * 按「核心 + 已加载/预判包」过滤。开关关闭时返回全量（但不发 load_tools，
 * 因为此时没有任何包机制需要它）。
 */
export function selectToolsByPack<T extends NamedTool>(
  tools: readonly T[],
  options: {
    enabled: boolean;
    core: ReadonlySet<string>;
    packOfTool: Readonly<Record<string, ToolPack | 'core'>>;
    loaded: ReadonlySet<ToolPack>;
  },
): T[] {
  if (!options.enabled) return tools.filter(tool => tool.function.name !== 'load_tools');
  return tools.filter(tool => {
    const name = tool.function.name;
    if (options.core.has(name)) return true;
    const pack = options.packOfTool[name];
    return pack !== undefined && pack !== 'core' && options.loaded.has(pack);
  });
}

export function toolsInPack(
  pack: ToolPack,
  packOfTool: Readonly<Record<string, ToolPack | 'core'>>,
): string[] {
  return Object.entries(packOfTool)
    .filter(([, value]) => value === pack)
    .map(([name]) => name)
    .sort();
}

/**
 * 工具载荷的字符数：名称 + 说明 + 参数 schema。
 * 用字符而不是 token：不同供应商分词不同，字符数是可复现、可断言的硬指标。
 */
export function toolPayloadChars(tools: readonly NamedTool[]): number {
  let total = 0;
  for (const tool of tools) {
    total += tool.function.name.length;
    total += tool.function.description?.length ?? 0;
    total += tool.function.parameters === undefined ? 0 : JSON.stringify(tool.function.parameters).length;
  }
  return total;
}
