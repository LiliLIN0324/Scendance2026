/**
 * 活动分区配方 —— 共享类型契约（三层配方：活动 → 分区 → 组合）。
 *
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §4–§5。
 *
 * 三层各自回答一个问题：
 * - 活动配方（ActivityRecipeDef）：这类活动需要哪些分区，哪些必需 / 条件触发 / 可选；
 * - 分区配方（ZoneRecipeDef）：一种用途由什么组成、怎么摆、地面怎么处理、从哪侧接道路；
 * - 组合（CompositionDef）：一桌多椅、完整摊位这种可复用组——局部米制坐标 + 朝向。
 *
 * 口径（与本目录所有实现共用）：
 * - 配方只按「角色」引用物料，目录 id 只出现在 catalog-roles.ts 一张表里；角色解析不到真实
 *   目录条目时如实记缺件，不编造资产、不拿占位模型冒充填充完成。
 * - 配方定义、配方实例（RecipeBinding）、生成出来的实体（SitePlanData）三者分开：
 *   画布里的正式实体仍是清单与交付真源，实例只解释它们怎么来的。
 * - 数量关系只走白名单公式（QuantityExpr），有界、可序列化、不执行脚本。
 * - 坐标一律局部米制 ENU（x 东、y 北）；角度为数学角（0 = +x 东，逆时针为正），与契约 rotationDeg 同口径。
 * - 这里的类型全部是纯数据；运行时校验在 validate.ts，公式求值在 formulas.ts。
 *
 * 本文件只放类型与少量与类型同义的常量，不 import 运行时模块（允许 `import type`），
 * 便于 smart-zone-layout 等既有模块以类型方式引用，避免运行时循环依赖。
 */
import type { PlanFacility, PlanPoint, PlanRoute, PlanZone, SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import type { SmartZoneState } from '../smart-zone-layout';

/* ------------------------------- 目录与角色 ------------------------------- */

/**
 * 真实目录条目的引用。只允许写仓库里真实存在的 id（内置模板 / `oneplan:<kind>:<slug>` /
 * `web:<…>` 物料库模型模板），validate.ts 会逐条解析核对，解析不到即注册失败。
 */
export interface CatalogRef {
  templateId: string;
  /** 3D 模型 slug（物料库 merged.json 主键）；贴纸自带模型时省略。 */
  modelSlug?: string;
}

/** 角色解析结果：真实尺寸取 facilityFootprintSpec 的权威外廓（模型优先），不是手填数字。 */
export interface ResolvedComponent {
  /** 判别字段：与 MissingComponent 的 `status: 'missing'` 成对，收窄联合类型用。 */
  status: 'resolved';
  role: string;
  ref: CatalogRef;
  /** 权威外廓宽（米，对应模型 X 轴）。 */
  width: number;
  /** 权威外廓深（米，对应模型 Z 轴）。 */
  depth: number;
  /** 权威高度（米）；目录给不出时省略。 */
  heightM?: number;
  /** 展示名：取自目录，不在这里改写。 */
  name: string;
}

export interface MissingComponent {
  role: string;
  status: 'missing';
  /** 缺件原因：目录里没有这个角色 / 引用了解析不到的 id。 */
  reason: 'no-catalog' | 'unresolved';
  note: string;
}

export type CatalogEntry = ResolvedComponent | MissingComponent;
/** 角色 → 解析结果。实现方提供只读 Map；求值前不修改。 */
export type CatalogResolution = ReadonlyMap<string, CatalogEntry>;

/* ------------------------------- 白名单公式 ------------------------------- */

/**
 * 有界数量表达式（代替公式字符串与 eval）。
 * 叶子：常数、分区参数（param）、面积（area）、已排单元数或某角色件数（count）。
 * 运算：mul / add / ceilDiv / min / max。求值口径见 formulas.ts（深度、节点数、结果都有上限）。
 */
export type QuantityExpr =
  | number
  | { param: string }
  | { area: 'zone' | 'core' | 'net' }
  | { count: 'units' | string }
  | { mul: [QuantityExpr, QuantityExpr] }
  | { add: [QuantityExpr, QuantityExpr] }
  | { ceilDiv: [QuantityExpr, QuantityExpr] }
  | { min: [QuantityExpr, QuantityExpr] }
  | { max: [QuantityExpr, QuantityExpr] };

/** 容量口径：按某角色的件数（椅子数）、按单元数×每单元容量、按净面积÷密度；保持畅通区没有容量语义。 */
export type CapacityExpr =
  | { kind: 'count'; role: string; label: string }
  | { kind: 'units'; perUnit: number; label: string }
  | { kind: 'area-density'; m2PerPerson: number; label: string }
  | { kind: 'none'; label: string };

/* ------------------------------- 组件与组合 ------------------------------- */

/** 区域级组件的摆放位置（相对分区朝向：front = 接道路的观众面）。 */
export type ComponentPlacement =
  | 'center' | 'front-edge' | 'back-edge' | 'left-edge' | 'right-edge'
  | 'corners' | 'perimeter' | 'near-front-left' | 'near-front-right';

/** 组件朝向（相对分区朝向）。 */
export type ComponentFacing = 'front' | 'back' | 'inward' | 'outward' | 'along-edge';

/** 配方 / 组合里的一件东西：按角色引用，数量走白名单公式。 */
export interface ComponentSpec {
  /** 物料角色；也可以是一个组合 id（workstation / prep-counter）——引擎按组合整体落位。 */
  role: string;
  /** 必需组件缺目录 → 该分区不算完成；可选组件缺目录只记一笔。 */
  required: boolean;
  count: QuantityExpr;
  placement?: ComponentPlacement;
  facing?: ComponentFacing;
  /** 同角色多件之间的间距（米），缺省由布局引擎按净距给。 */
  gapM?: number;
  /**
   * 离内容边的距离（米）：贴边摆放时离最近的单元排 / 台口多远。缺省 0.5 m；
   * 讲台离第一排 2.5 m 这类「要留出面」的才写。边距带比它窄时仍然贴分区边放。
   */
  standoffM?: number;
}

/** 组合里的一件：局部坐标（原点 = 组合中心，+y = 正面朝向），rotationDeg 0 = 正面朝 +y。 */
export interface CompositionPart {
  role: string;
  /** 组合内唯一槽名（table / chair-1 / counter…），进设施 allocationKey，所以要短而稳定。 */
  slot: string;
  dx: number;
  dy: number;
  rotationDeg: number;
  required: boolean;
}

/** 可复用组合：一桌多椅、标准摊位……占地包络由各件真实尺寸算出，不手填。 */
export interface CompositionDef {
  id: string;
  version: number;
  label: string;
  parts: CompositionPart[];
  /** 容量口径（如一桌 8 座）；无座位语义的组合给 0。 */
  capacity: number;
  note?: string;
}

/* ------------------------------- 分区配方 ------------------------------- */

export type RecipeCategory =
  | 'entry' | 'visitor' | 'commercial' | 'backstage' | 'logistics'
  | 'traffic' | 'emergency' | 'content' | 'ground';

/**
 * 分区形态（计划 §3「什么叫分区完成」）：
 * - facility：必需组件落位、容量可算、内外通路成立（就餐 / 课堂 / 摊位）；
 * - display：实际展示内容、观看位置、维护接近成立，缺展件即未完成；
 * - activity-surface：有净活动面、朝向、边缘设施、入口和容量口径，不为凑件数摆家具；
 * - passage：有真实宽度、连接和占地检查；
 * - keep-clear：有用途与几何，不相容设施不得侵入；
 * - site-dependent：依有据位置生成候选，条件未确认保持待核对（登舟点 / 比赛水域）。
 */
export type ZoneShape =
  | 'facility' | 'display' | 'activity-surface' | 'passage' | 'keep-clear' | 'site-dependent';

export type LayoutStrategy = 'units-grid' | 'rows' | 'single' | 'perimeter' | 'scatter' | 'none';

/** 地面处理：原地面 / 模块铺装（真实目录里的垫板）/ 缺口如实记录。 */
export interface GroundSpec {
  kind: 'original' | 'modules';
  /** kind = modules 时的角色（trackway / ground-mat / deck-tile / carpet）。 */
  role?: string;
  /** 铺装范围：core = 可用核心矩形；front = 只铺正面进深 stripM 米。 */
  scope?: 'core' | 'front';
  stripM?: number;
}

export interface AisleSpec {
  /** 单元阵列中间留一条纵向通道（米），把阵列分成左右两块。 */
  centerWidthM?: number;
  /** 每隔若干排留一条横向通道（米）；与 crossEveryRows 搭配。 */
  crossWidthM?: number;
  /** 每隔多少排插一条横通道（≥2）。 */
  crossEveryRows?: number;
}

/* ------------------------------- 数量通道与空间参数 ------------------------------- */

/**
 * 数量通道：这个分区的「数量」参数代表哪一种目标。
 * - exhibitors：摊位单元目标（摊位 / 展位 / 摊位区）；
 * - seats：座席目标（座位 / 席位 / 椅）。
 * 不声明 = 这个分区不消费全场数量目标（人数仍按活动参数分摊，不按数量通道）。
 */
export type QuantityChannel = 'exhibitors' | 'seats';

/** 数量的四种语义，互不替代（计划 §4.1）。 */
export type QuantityMode = 'unspecified' | 'explicit' | 'fill-area' | 'excluded';

/** 具名分区的明确数量目标。 */
export interface QuantityZoneTarget {
  /** 分区名（与 brief.zones[].name / 用户说的分区名一致）。 */
  zone: string;
  kind: QuantityChannel;
  count: number;
  /** 这个数来自哪条物件说法。 */
  source: string;
}

/** 分区级的排除：只撤掉这个分区里的这一种用途，不动整个分区。 */
export interface QuantityZoneExclusion {
  zone: string;
  usage: string;
}

/**
 * 数量需求的统一解析结果——唯一适配器 lib/outdoor-quantity-params.ts 的输出。
 * 引擎只认这份结构，不再自己猜语义。
 */
export interface QuantityResolution {
  /** 人数：只有已确认的才有值；未确认时是 null（不补默认客人数）。 */
  guests: number | null;
  /** 全场摊位目标（明确数量；未指定 / 排除时为 null）。 */
  exhibitors: number | null;
  /** 全场席位目标（明确数量；未指定 / 排除时为 null）。 */
  seats: number | null;
  /** 每个数量通道的整体语义。 */
  modes: Record<QuantityChannel, QuantityMode>;
  /** 具名分区的明确目标（先扣掉这些，余数才分给未指定区）。 */
  zoneTargets: QuantityZoneTarget[];
  /** 全场排除的用途（不要摊位……）。 */
  excluded: string[];
  /** 分区级排除。 */
  zoneExclusions: QuantityZoneExclusion[];
  /** 需要澄清的缺口。 */
  gaps: string[];
  /** 如实记录但不追问的事实（如「40 张桌按家具记，没折成席位」）。 */
  notes: string[];
}

/**
 * 空间参数：普通智能分区配置与配方参数共用同一套计量含义（米）。
 * 配方参数 key 受 PARAM_KEY_PATTERN 限制（小写字母 / 数字 / 短横线），
 * 所以同一个参数在两侧各有一个 key，标签与单位必须一致。
 */
export type SpatialParamKey = 'gapM' | 'rowGapM' | 'aisleM' | 'insetM';

export interface SpatialParamSpec {
  /** 配方参数 key。 */
  recipeKey: string;
  /** 普通智能分区配置里的字段名（同一含义，不同容器）。 */
  configKey: SpatialParamKey;
  /** 界面标签：普通侧与配方侧必须一致。 */
  label: string;
  /** 计量单位：米。 */
  unit: 'm';
  /** 这个参数量什么（口径说明）。 */
  meaning: string;
}

export const SPATIAL_PARAMS: readonly SpatialParamSpec[] = [
  { recipeKey: 'gap-m', configKey: 'gapM', label: '单元横向净距', unit: 'm', meaning: '相邻单元左右之间的净距（米）。' },
  { recipeKey: 'row-gap-m', configKey: 'rowGapM', label: '排/组间净距', unit: 'm', meaning: '相邻两排之间的净距（米）；背靠背排型里这是两组之间的观众通道，背面之间的接缝是固定值，不随本参数变化。' },
  { recipeKey: 'aisle-m', configKey: 'aisleM', label: '中央通道', unit: 'm', meaning: '单元阵列中间那条纵向通道的净宽（米）；排型不支持中央通道时不提供本参数。' },
  { recipeKey: 'inset-m', configKey: 'insetM', label: '分区内部退距', unit: 'm', meaning: '内容离分区边的内部退距（米）；与场地退线、道路宽度不是一回事。' },
];

/** 按配方参数 key 取空间参数定义。 */
export function spatialParam(recipeKey: string): SpatialParamSpec | undefined {
  return SPATIAL_PARAMS.find(spec => spec.recipeKey === recipeKey);
}

/** 参数定义：类型、单位、范围、是否可推算、设计默认值及依据（计划 §5）。 */
export type ParamUnit = 'person' | 'm2' | 'm' | 'count' | 'ratio';
export interface ParamDef {
  key: string;
  label: string;
  unit: ParamUnit;
  min: number;
  max: number;
  /** 设计默认值——是可调设计假设，不是行业标准；依据写在 basis。 */
  designDefault: number;
  /** 可由活动输入推算（如容量按同时人数分摊）。 */
  derivable: boolean;
  basis: string;
}

export interface ZoneRecipeDef {
  /** 稳定 id（kebab-case），如 zone-dining。 */
  id: string;
  version: number;
  label: string;
  category: RecipeCategory;
  /** 画布分区语义（契约枚举）——沿用粗粒度 semantic 供既有检查使用。 */
  semantic: PlanZone['semantic'];
  purpose: NonNullable<PlanZone['purpose']>;
  shape: ZoneShape;
  /** 认这个分区的说法（分区名关键词）；用于把模型给的分区名映射到配方。 */
  aliases: string[];
  /** 重复单元（组合）；null / 省略 = 无重复单元。 */
  unit?: {
    composition: string;
    /** 变体：换组合不改占地口径之外的规则（圆桌 ↔ 长桌）。 */
    variants?: Record<string, { composition: string; label: string }>;
    /** 单元数量；缺省按可用面积排满（不设上限时排到放不下为止）。 */
    count?: QuantityExpr;
    /** [相邻单元横向间距, 排间距]（米）。 */
    gapM: [number, number];
    /**
     * 排布的排型（缺省 single）：
     * - `single`：每排同向朝分区正面，排间是通道；
     * - `back-to-back`：两排背靠背成一组（背面贴背面），各自朝外的一侧是观众通道——摊位的标准排法。
     */
    rows?: 'single' | 'back-to-back';
    aisles?: AisleSpec;
  };
  /** 区域级固定组件（不随单元重复）：服务台、回收点、指示牌…… */
  components?: ComponentSpec[];
  layout: {
    strategy: LayoutStrategy;
    /** 分区内缩（米）：沿分区边留出的内部通道。 */
    insetM: number;
    /** 单元 / 固定组件朝向：front = 朝接道路的正面。 */
    facing: 'front' | 'center' | 'back';
    /**
     * 背面预留（米）：单元从背面开始排时（论坛、课堂），背面先留出讲台 / 演示台站的那一条，
     * 单元从它后面开始排。省略 = 不预留。
     */
    reserveBackM?: number;
  };
  /** 活动面口径（shape = activity-surface）。 */
  surface?: { m2PerPerson: number; label: string };
  ground?: GroundSpec;
  access: {
    /** 需要几侧接道路：front = 只要正面；front-back = 前后台分离（舞台、后台区）。 */
    sides: 'front' | 'front-back';
    /** 接口净宽（米）。 */
    minClearM: number;
  };
  params: ParamDef[];
  capacity: CapacityExpr;
  /** 面积预算（给场地布局用）。 */
  area: {
    /** 最小占地（㎡）：小于它放不下核心内容。 */
    minM2: number;
    /** 每单元含通道的占地（㎡）。 */
    m2PerUnit?: number;
    /** 每人占地含通道（㎡）。 */
    m2PerPerson?: number;
    /** 最多占可用面积的比例（0–1）。 */
    maxShare?: number;
  };
  /** 最小边长（米）。 */
  minSideM: number;
  /** 这个分区消费哪一种数量目标（不声明 = 不消费全场数量目标）。 */
  quantity?: QuantityChannel;
  note?: string;
}

/* ------------------------------- 活动配方 ------------------------------- */

export type Requirement = 'required' | 'conditional' | 'optional';
/** 分区在场地里的角色，决定落位次序与邻接偏好。 */
export type ZoneRole = 'entry' | 'core' | 'support' | 'backstage' | 'logistics' | 'traffic' | 'emergency';

export interface ActivityZoneRequirement {
  /** 活动内稳定键（checkin / dining / workshop…），用户排除项按它记。 */
  key: string;
  recipe: string;
  /** 默认分区显示名；省略时用配方 label。 */
  label?: string;
  requirement: Requirement;
  /** 实例数：常数或引用活动参数（如「三个餐饮区」）。 */
  count?: number | { param: string };
  role: ZoneRole;
  /** 这个实例缺省用的单元变体键（zone-booths 的 flower / zone-stage 的 festival）；省略用配方缺省变体。 */
  variant?: string;
  /** 面积份额区间（占可用面积的比例），预算用。 */
  share?: [number, number];
  /**
   * 这一分区要承接活动同时人数的多少（0–1，设计假设）。面积预算 = 人数 × 本比例 × 每人占地。
   * 例：就餐区按同时在座 60% 计。省略 = 不按人数推，按最小占地与份额给。
   */
  capacityShare?: number;
  adjacentTo?: string[];
  awayFrom?: string[];
  /** 条件触发：满足任一条件才纳入（「酒水」不自动触发大型舞台）。 */
  when?: ActivityCondition;
}

export interface ActivityCondition {
  /** 输入原话里出现这些说法之一。 */
  keywords?: string[];
  /** 活动参数达到下限。 */
  paramAtLeast?: { key: string; min: number };
  anyOf?: ActivityCondition[];
}

export interface ActivityRoadSpec {
  key: string;
  kind: PlanRoute['kind'];
  carrier: NonNullable<PlanRoute['carrier']>;
  widthM: number;
  role: 'main' | 'secondary' | 'service' | 'access';
  geometry: 'entrance-spine' | 'cross' | 'service-edge' | 'connector';
  /** true = 没有依据（如车行入口）时不生成，并记缺口。 */
  needsEvidence?: boolean;
  /** 这条路服务的分区键；缺省 = 全部分区。 */
  serves?: string[];
  /** 这条道路的铺装角色（缺省不铺：原地面）。 */
  paving?: string;
  /** 作为流线展示时的人群（audiences）；缺省不当流线展示。 */
  audiences?: NonNullable<PlanRoute['audiences']>;
}

export interface ActivityRecipeDef {
  /** 与官网活动 id 对齐（market / tech-conference / music-festival…）；其余模板保留自己的 id。 */
  id: string;
  version: number;
  label: string;
  /** 识别说法：原话命中即认这类活动（先长后短，避免「相亲市集」落成市集）。 */
  match: string[];
  zones: ActivityZoneRequirement[];
  roads: ActivityRoadSpec[];
  /** 优先复用的已有设施角色（卫生间、固定舞台）：场地里已有就不再生成。 */
  reuse?: string[];
  params: ParamDef[];
  note?: string;
}

/* ------------------------------- 实例绑定 ------------------------------- */

/**
 * 配方实例：一个分区「用哪个配方、固定哪个版本、参数快照、种子」。
 * 不存设施列表（设施在 SitePlanData 里），只解释它们怎么来的。
 */
export interface RecipeBinding {
  id: string;
  version: number;
  /** 参数取值（只存被设置过的键；其余取配方设计默认值）。 */
  params: Record<string, number>;
  /** 单元变体键（round / long…）。 */
  variant?: string;
  /** 0–2³¹−1 的整数种子。 */
  seed: number;
}

/* ------------------------------- 生成结果与回执 ------------------------------- */

export type ComponentStatus = 'placed' | 'missing-catalog' | 'blocked' | 'excluded';

export interface ComponentReport {
  role: string;
  required: boolean;
  status: ComponentStatus;
  wanted: number;
  placed: number;
  note?: string;
}

export type ZoneCompletion = 'complete' | 'partial' | 'incomplete';

export interface ZoneReport {
  zoneId: string;
  zoneName: string;
  recipeId: string;
  recipeVersion: number;
  shape: ZoneShape;
  /** 目标与实际分列：目标来自参数 / 用户口径，实际从实体与净面积推导。 */
  target: number | null;
  actual: number;
  capacityLabel: string;
  unitCount: number;
  components: ComponentReport[];
  areaM2: number;
  coreAreaM2: number;
  netAreaM2: number;
  pavedM2: number;
  /** 接入判定：connected=已走通；unconnected=几何断开；unknown-basis=依据不足（待核对，不是合规失败）。 */
  access: 'connected' | 'unconnected' | 'unknown-basis';
  completion: ZoneCompletion;
  gaps: string[];
}

/** 场地布局产出的道路回执：真实长度、宽度、铺装面积。 */
export interface RoadReport {
  routeId: string;
  name: string;
  kind: PlanRoute['kind'];
  carrier: string;
  widthM: number;
  lengthM: number;
  areaM2: number;
}

/** 人车交叉点：如实记录，不做时段分离时不算解决。 */
export interface CrossingReport {
  x: number;
  y: number;
  pedestrian: string;
  other: string;
}

export interface EventLayoutReport {
  activityId: string | null;
  activityVersion: number | null;
  zones: ZoneReport[];
  roads: RoadReport[];
  crossings: CrossingReport[];
  /** 设计假设：入口方位、人数口径、未给的条件。 */
  assumptions: string[];
  /** 缺件与未满足项。 */
  gaps: string[];
  /** 用户明确排除、没有生成的内容。 */
  excluded: string[];
  capacity: { target: number | null; actual: number };
}

/* ------------------------------- 引擎接口 ------------------------------- */

/** 填充分区的输入。frontDeg = 分区正面方向（接道路的一侧），ENU 数学角。 */
export interface FillZoneContext {
  plan: SitePlanData;
  zone: PlanZone;
  polygon: PlanPoint[];
  frontDeg: number;
  /** 额外禁区（水面 / 围栏），plan 同基准 ENU 环。 */
  obstacles?: PlanPoint[][];
  /** 不得再长回来的槽（用户删掉 / 手动接管）。 */
  excludedSlots?: string[];
  /** 上一轮自动几何：槽 → 设施；用来延续商业字段与稳定身份。 */
  previous?: Record<string, PlanFacility>;
  /** 这一分区之外要避开的固定设施（含本区被接管的件）。 */
  fixed?: PlanFacility[];
  catalog: CatalogResolution;
  limits?: { maxFacilities?: number };
  /** 不新铺地面（用户明确说「不要新铺地面」）。 */
  noPaving?: boolean;
  /** 目标容量（人数 / 摊数）：来自用户口径或活动人数分摊；回执里与实际容量分列。 */
  targetCapacity?: number;
  /** 本区铺装模块的件数预算（缺省 240）：超出的面积如实记「未铺」。 */
  maxPavingModules?: number;
}

export interface FillZoneOutput {
  /** 本区填充后的全部设施（新生成 + 原样保留的固定件）。 */
  facilities: PlanFacility[];
  /** 槽 → 最后一轮自动几何。 */
  managed: Record<string, PlanFacility>;
  report: Omit<ZoneReport, 'access'>;
  /** 实际采用的核心矩形（世界坐标，deg = 朝向角）。 */
  frame?: { cx: number; cy: number; width: number; depth: number; deg: number };
}

export type FillZoneFn = (
  recipe: ZoneRecipeDef,
  binding: RecipeBinding,
  ctx: FillZoneContext,
) => FillZoneOutput;

export interface EventLayoutResult {
  plan: SitePlanData;
  /** 新生成 / 更新的配方规则，交给 commitPlan 与方案一起提交（一次撤销覆盖全部）。 */
  rules: SmartZoneState;
  report: EventLayoutReport;
}

export interface ZoneRequest {
  name: string;
  purpose?: NonNullable<PlanZone['purpose']>;
  /** 用户说的方位（九宫格说法）。 */
  position?: string;
  /** 直接点名配方 id。 */
  recipe?: string;
  /** 这个分区的明确数量目标（单位由该分区的「数量」参数决定）。 */
  count?: number;
}

export interface EventLayoutInput {
  plan: SitePlanData;
  activity: {
    id: string | null;
    label?: string;
    rawText?: string;
    params?: Record<string, number>;
  };
  /** 明确排除：活动分区键（checkin）或说法（签到）。 */
  excluded?: string[];
  /** 用户 / 模型点名的分区；为空按活动配方默认。 */
  zoneRequests?: ZoneRequest[];
  /** 数量需求的统一解析结果（唯一适配器的输出）；缺省时只认 activity.params。 */
  quantity?: QuantityResolution;
  /** 「先只分区」：只交付分区范围。 */
  zoneOnly?: boolean;
  /** 「不要新铺地面」。 */
  noPaving?: boolean;
  /** 水面 / 围栏等禁区。 */
  hardBlocks?: PlanPoint[][];
  seed?: number;
  /** 测试注入用；缺省 import ./layout/fill。 */
  fillZone?: FillZoneFn;
  limits?: { maxCandidates?: number; maxFacilities?: number };
}

/* ------------------------------- 常量（与类型同义） ------------------------------- */

/** 配方规则在智能分区规则里的形态标记。 */
export const RECIPE_PATTERN = 'recipe' as const;
/** 配方生成设施的槽位键前缀（与 smart:v1:、`区:物料名` 两种既有键互不相撞）。 */
export const RECIPE_ALLOCATION_PREFIX = 'recipe:v1' as const;
/** 槽名格式：`g<单元号>:<件>` / `c:<角色>[-<序号>]` / `p<序号>`（铺装）。 */
export const RECIPE_SLOT_PATTERN = /^(?:g\d+:[a-z][a-z0-9-]*|c:[a-z][a-z0-9-]*|p\d+)$/;

/** 设施归属键：`recipe:v1:<zoneId>:<slot>`。 */
export function recipeAllocationKey(zoneId: string, slot: string): string {
  return `${RECIPE_ALLOCATION_PREFIX}:${zoneId}:${slot}`;
}

/** 从归属键读回槽名；不是配方键返回 null。 */
export function recipeSlotOf(allocationKey: string | undefined, zoneId: string): string | null {
  if (!allocationKey) return null;
  const prefix = `${RECIPE_ALLOCATION_PREFIX}:${zoneId}:`;
  return allocationKey.startsWith(prefix) ? allocationKey.slice(prefix.length) : null;
}
