/**
 * 规划物料面板的视图模型（纯函数，2026-11-30）。
 *
 * 背景：用户原话「规划里面东西其实不方便用户点击。因为一直折叠着。有没有高级的设计？」
 * 这一档全部物料 50 件（用地红线 1 + 分区 10 + 出入口 3 型与 14 个图标 + 室内构件 10 + 路线 3 + 岗位 9），
 * 却藏在「段 → 子组 → 子组的子组」三层折叠里，面板 1100px 高、内容只有 5 行。
 * 这里把「一块屏看完 + 找得到 + 知道下一步」做成可测的纯逻辑，面板只负责画：
 *
 * - 分组：固定六块，顺序就是场地落地的自然顺序（圈地 → 分区 → 路线 → 出入口 → 室内构件 → 岗位）；
 *   2026-12-01 用户「路线出现在出入口的上方」：路线串起出入口，所以排在出入口之前。
 * - 搜索：中文名 / English / slug / 口语别名都能命中（用户会打「门」「动线」「岗位」）；
 * - 下一步：按方案现状推导当前最该点的那一块，渲染成一条标签，而不是再弹一层。
 *
 * 边界：只算视图模型，不碰画布判定、不碰契约、不落盘、不发请求。
 */
import { planZoneSemanticLabels, planZoneSemantics, type PlanZone } from '../../../../supabase/functions/_shared/site-plan';
import { activityById, detectActivity, zoneRecipeById } from './event-recipes/registry';

export type PlanningCatalogBlock = 'scope' | 'zone' | 'entrance' | 'indoor' | 'route' | 'labor';

/** 固定六块，也是渲染顺序（面板的 blocks 字面量必须与这里同序）；调用方不要再排序。 */
export const PLANNING_CATALOG_BLOCKS: readonly PlanningCatalogBlock[] = ['scope', 'zone', 'route', 'entrance', 'indoor', 'labor'];

export const PLANNING_CATALOG_BLOCK_LABEL: Record<PlanningCatalogBlock, string> = {
  scope: '场地范围',
  zone: '分区',
  entrance: '出入口',
  // 不叫「室内」：分区块里已经有「室内区域」这一件，同名会看不出哪个是分区哪个是构件。
  indoor: '室内构件',
  route: '路线',
  // 沿用物料档原来的名字（oneplan-catalog 的 LABOR_ROW_LABEL），不另造词。
  labor: '工作人员',
};

/** 「下一步」标签：状态回执一句话，不写解释（用户 2026-11-21 文案纪律）。 */
export const PLANNING_NEXT_LABEL = '下一步';

/** 「下一步」标签点下去要举起的工具档：只在 suggestPlanningBlock 会返回的四块里用。 */
export type PlanningNextBlock = Extract<PlanningCatalogBlock, 'scope' | 'zone' | 'entrance' | 'route'>;

export function planningNextToolMode(block: PlanningNextBlock): 'boundary' | 'zone' | 'node' | 'route' {
  if (block === 'scope') return 'boundary';
  if (block === 'zone') return 'zone';
  if (block === 'entrance') return 'node';
  return 'route';
}

/** 面板第 11 格：自定义分区（2026-12-01 用户：「很多分区会有自定义的名字」）。 */
export const CUSTOM_ZONE_LABEL = '自定义';

/**
 * 下一个「自定义区域 N」：按已用名字顺延，删掉中间一片也不会撞名。
 * 只算名字，不碰语义——自定义区域仍落在 reserved 语义上（契约固定 10 类，不扩枚举）。
 */
export function nextCustomZoneName(names: readonly string[]): string {
  const used = new Set(names.map(name => name.trim()));
  let index = 1;
  while (used.has(`自定义区域 ${index}`)) index += 1;
  return `自定义区域 ${index}`;
}

/** 块级别名：让「地界」「门」「动线」这些口语也能打中对应的一整块。 */
export const PLANNING_BLOCK_KEYWORDS: Record<PlanningCatalogBlock, string> = {
  scope: 'boundary 红线 地界 地界范围 边界 用地 场地 outline site',
  zone: 'zone 分区 区域 色板 area 划分',
  entrance: 'node 门 门口 大门 入口 出口 出入口 gate door 通道',
  indoor: 'indoor 室内 构件 建筑 楼梯 电梯 墙体 窗户 门 build door interior',
  route: 'route 路线 动线 流线 路径 通道 path 人流 车流',
  labor: 'labor 人员 岗位 人力 布岗 人手 值守 staff worker people 人群',
};

/** 分区语义别名，键与 site-plan 契约同名；多出来的键不会被读到。 */
export const PLANNING_ZONE_KEYWORDS: Record<string, string> = {
  stage: '舞台 主舞台 表演 演出',
  audience: '观众 看台 观礼 席位',
  parking: '停车 车位 车辆停放 停车场',
  loading: '装卸 卸货 货运 上下货',
  checkin: '签到 签到处 登记 核验',
  queue: '排队 候场 队列 等位',
  medical: '医疗 急救 医务 救护',
  vip: 'vip 贵宾 嘉宾 要客',
  reserved: '预留 机动 备用 储备',
  indoor: '室内 建筑 檐下 房内',
  // 2026-12-05 契约补的第十一类语义（活动配方「功能区」）。缺这一条，用户打「功能区」搜不到。
  functional: '功能 功能区 后勤 保障 服务区',
};

/** 手画分区候选：复用活动原名与顺序，保留全部条件项，不生成设施或合并同配方条目。 */
export function planningZoneEntries(activityText?: string | null): {
  key: string;
  label: string;
  semantic: PlanZone['semantic'];
  purpose?: PlanZone['purpose'];
  keywords: string;
}[] {
  const text = activityText?.trim() ?? '';
  const activity = activityById(text) ?? detectActivity(text);
  if (!activity) return planZoneSemantics.map(semantic => ({
    key: semantic,
    label: planZoneSemanticLabels[semantic],
    semantic,
    keywords: `${semantic} ${PLANNING_ZONE_KEYWORDS[semantic] ?? ''}`,
  }));
  return activity.zones.map(requirement => {
    const recipe = zoneRecipeById(requirement.recipe);
    if (!recipe) throw new Error(`活动 ${activity.id} 的分区 ${requirement.key} 缺少配方 ${requirement.recipe}`);
    return {
      key: `${activity.id}-${requirement.key}`,
      label: requirement.label ?? recipe.label,
      semantic: recipe.semantic,
      purpose: recipe.purpose,
      keywords: [recipe.id, recipe.label, ...recipe.aliases, recipe.semantic, PLANNING_ZONE_KEYWORDS[recipe.semantic] ?? '', activity.label].join(' '),
    };
  });
}

/** 出入口三型别名（与 NODE_KIND_OPTIONS 的 entry / exit / both 同名）。 */
export const PLANNING_NODE_KIND_KEYWORDS: Record<string, string> = {
  entry: '入口 进场 进场口 门 gate entry',
  exit: '出口 散场 离场 疏散 exit',
  both: '出入口 双向 进出 混用 both',
};

/** 动线三类别名（与 site-plan 契约的 pedestrian / vehicle / service 同名）。 */
export const PLANNING_ROUTE_KEYWORDS: Record<string, string> = {
  pedestrian: '人行 步行 行人 人流 步道',
  vehicle: '车辆 车行 车流 货车 车道',
  service: '后勤 服务 补给 工作 保洁',
};

/**
 * 岗位别名，键就是岗位名（oneplan-catalog 的 LABOR_ROLES 里那几个中文词）。
 * 只在「素材面板的人群页」和这里叫法不一致时才要写：那边叫「医护」，这边叫「医务人员」，
 * 用户两个词都会打。同名的岗位（保安、消防…）不用重复写，标签本身就命中了。
 */
export const PLANNING_LABOR_KEYWORDS: Record<string, string> = {
  自定义点: 'custom 自定义 自己 其它 其他 手输',
  医务人员: '医护 医生 急救 医疗 medical',
  保安: '安保 秩序 值守 security guard',
  警察: '民警 公安 执勤 police',
  志愿者: '义工 志愿 问询 volunteer',
  管理员: '场地方 场馆 管理 admin',
  主管: '调度 负责人 领班 supervisor',
  经理: '统筹 负责人 manager',
  消防: '消防员 火 安全 fire',
};

/**
 * 归一化查询：小写、去掉所有空白（含全角空格）。
 * 用户会打「舞台 区」「vip 区」，条目名里也可能带空格，两边都抹平才打得中。
 */
export function normalizePlanningQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s\u3000]+/gu, '');
}

export type PlanningCatalogEntryLike = {
  /** 展示名（就是用户看到的那行字）。 */
  label: string;
  /** 附加搜索词：English / slug / 口语别名，空格分隔。 */
  keywords?: string;
};

/** 命中判定：空查询全命中；否则展示名 + 关键词里含归一化查询即可。 */
export function planningEntryMatches(entry: PlanningCatalogEntryLike, query: string): boolean {
  const needle = normalizePlanningQuery(query);
  if (!needle) return true;
  const haystack = normalizePlanningQuery(`${entry.label} ${entry.keywords ?? ''}`);
  return haystack.includes(needle);
}

/** 按查询过滤；空查询原样返回（不复制数组，保持调用方引用语义）。 */
export function filterPlanningEntries<T extends PlanningCatalogEntryLike>(entries: readonly T[], query: string): T[] {
  const needle = normalizePlanningQuery(query);
  if (!needle) return entries as T[];
  return entries.filter(entry => planningEntryMatches(entry, needle));
}

/**
 * 块级别名命中：用户打「动线」「门」这种整块的说法时，整块都该出来，
 * 不该只出恰好字面命中的那一两件。空查询返回 true（没有查询就没有筛选）。
 */
export function planningBlockAliasMatches(block: PlanningCatalogBlock, query: string): boolean {
  return planningEntryMatches({ label: PLANNING_CATALOG_BLOCK_LABEL[block], keywords: PLANNING_BLOCK_KEYWORDS[block] }, query);
}

export type PlanningNextInput = {
  /** 当前举起的工具档（画布 mode）：boundary / zone / node / route / view … */
  toolMode: string;
  /** 红线顶点数；不足 3 点等于没圈地。 */
  boundaryPoints: number;
  zoneCount: number;
  nodeCount: number;
  routeCount: number;
};

/**
 * 方案现状 → 下一步最该点的那一块。规则按场地落地顺序，命中即返回：
 * 已经举着某个工具时不提示（面板就在他手上）；四类都齐了也不提示。
 *
 * 「室内构件」与「工作人员」不参与：门、楼梯、墙体是建筑构件，纯户外场地一件都不需要；
 * 岗位得先有人流才谈得上布点。把它们排进落地顺序只会给不需要的人指路。
 */
export function suggestPlanningBlock(input: PlanningNextInput): PlanningCatalogBlock | null {
  if (input.toolMode === 'boundary' || input.toolMode === 'zone' || input.toolMode === 'node' || input.toolMode === 'route') return null;
  if (input.boundaryPoints < 3) return 'scope';
  if (input.zoneCount <= 0) return 'zone';
  if (input.nodeCount <= 0) return 'entrance';
  if (input.routeCount <= 0) return 'route';
  return null;
}

/** 按固定六块分组，并丢掉空块；入参顺序不影响输出顺序。 */
export function groupPlanningEntries<T extends { block: PlanningCatalogBlock }>(
  entries: readonly T[],
): { block: PlanningCatalogBlock; items: T[] }[] {
  return PLANNING_CATALOG_BLOCKS
    .map(block => ({ block, items: entries.filter(entry => entry.block === block) }))
    .filter(group => group.items.length > 0);
}
