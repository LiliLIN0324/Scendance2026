/**
 * Agent 结果摘要（2026-11-20 场地自主规划交互 P1）。
 *
 * 目标：用户看完一版方案，能在三行内知道「为什么这样排、实际摆下多少、哪些是我猜的」。
 * 这里只做**纯展示归纳**——不重算布局、不改 plan、不碰婚礼布局算法；
 * 输入是规划器已经产出的 quantities / checks / notes，输出是可直接渲染的结构。
 *
 * 口径（与 docs/05-设计规范 §五.4「不确定性诚实」一致）：
 * - 目标人数与**实际摆下**分开写，绝不把「目标 60 人」写成「已满足 60 人」。
 * - 推荐理由最多 3 条，每条都要能落到真实数字或真实分区名。
 * - 假设只收原 notes 里明确标了未确认/占位/假设的句子，不自行补充「应该没问题」。
 * - 几何硬冲突（碰撞/越界/障碍/占道）单独列出，且写明「处理后才算合格」。
 * - 草案内部动线自检（reachability）与几何冲突分开：它只说明本轮画出的通道串没串起来，
 *   不写「现场可达/疏散合格」。
 */
import { buildDesignPlanPreview, type DesignPlanPreview } from "./outdoor-design-preview";
import type { PlanPoint, SitePlanData } from "../../../../supabase/functions/_shared/site-plan";

export interface DesignQuantity {
  role: string;
  zone: string;
  requested: number;
  placed: number;
  placeholder?: boolean;
}

export interface DesignChecks {
  collisions: number;
  boundary: number;
  obstacles: number;
  corridors: number;
  ceremonySeats: number;
  banquetSeats: number;
  target: number;
  access?: string;
  safety?: string;
}

export interface DesignReachability {
  /** 草案内部：每个分区都有通道贴边或靠相邻分区穿行。 */
  connected: boolean;
  /** 既没有通道贴边、也不与有通道分区相邻的分区名。 */
  zonesWithoutRoute: readonly string[];
}

export interface DesignSummaryInput {
  plan: SitePlanData;
  quantities: readonly DesignQuantity[];
  checks: DesignChecks;
  notes: readonly string[];
  /** 实际进入动线避让计算的场地障碍，只用于展示，不进入方案契约。 */
  routeObstacles?: readonly PlanPoint[][];
  /** 规划器的草案内部动线自检；缺省时不推断「已连通」。 */
  reachability?: DesignReachability;
  strategy?: "ceremony-first" | "banquet-first";
  guests?: number;
}

export interface DesignSummaryZone {
  id: string;
  name: string;
  facilityCount: number;
}

/** 婚礼口径的容量：观礼 / 宴席分开写，不合并成一个更好看的数字。 */
export interface DesignWeddingCapacity {
  kind: "wedding";
  target: number;
  ceremonySeats: number;
  banquetSeats: number;
  tables: number;
  placedTotal: number;
  requestedTotal: number;
  placeholders: number;
  reusedMaterials: number;
}

/**
 * 2026-12-05 C6：市集等非婚礼活动的容量口径。
 * 数量通道（摊位 / 席位）单独走这里——不借婚礼的观礼 / 宴席字段，也不把摊位数写成席位数。
 */
export interface DesignMarketCapacity {
  kind: "market";
  /** 数量口径名（如「摊位数量」）。 */
  unitLabel: string;
  /** 用户确认的目标数量；没确认就是 null（不拿 0 冒充「没目标」）。 */
  target: number | null;
  /** 这一版实际排下的数量。 */
  placed: number;
  placedTotal: number;
  requestedTotal: number;
  placeholders: number;
  reusedMaterials: number;
  /** 这一版自己的可解释指标（数量、通道净宽、缺口条数）；只写实算出来的数。 */
  metrics: { label: string; value: string }[];
}

export type DesignCapacity = DesignWeddingCapacity | DesignMarketCapacity;

export interface DesignSummary {
  title: string;
  strategyLabel: string;
  /** 推荐理由，最多 3 条。 */
  reasons: string[];
  capacity: DesignCapacity;
  /** 需要核对的关键假设，最多 4 条。 */
  assumptions: string[];
  /** 几何硬冲突；空数组代表这一版没有已知硬冲突。 */
  issues: string[];
  /** 草案内部没有通道接上的分区名；空数组 = 本轮每个分区都接上了。 */
  unreachableZones: string[];
  /**
   * 2026-12-05 C6：待核对的事实（依据不足、现场未核实）。
   * 与 issues 分开：这些不是「处理后才算合格」的硬冲突，也不能算已通过。
   */
  pending?: string[];
  /**
   * 2026-12-05 C6：还没达成的目标（数量差额等）。
   * 与硬冲突分开：没排满也允许采用这一版，缺口照实写在卡上。
   */
  shortfalls?: string[];
  zones: DesignSummaryZone[];
  preview?: DesignPlanPreview | null;
  /** 查询用：分区名 → 该区设施 id，用于摘要与画布双向定位。 */
  zoneFacilities: Record<string, string[]>;
}

const STRATEGY_LABELS: Record<NonNullable<DesignSummaryInput["strategy"]>, string> = {
  "ceremony-first": "仪式优先",
  "banquet-first": "宴席优先",
};

const ASSUMPTION_PATTERN = /假设|未提供|未确认|待核对|占位|待选型|不推断|未识别|尚未|未找到|留到|未取得|未知|暂按|草案|不写成/u;

function unique(list: readonly string[]): string[] {
  return [...new Set(list.map((item) => item.trim()).filter(Boolean))];
}

function countFacilities(plan: SitePlanData, zoneId: string): number {
  return plan.facilities.filter((facility) => facility.zoneId === zoneId).length;
}

/** 从规划报告归纳出一张结果摘要；对缺失字段保持保守（不补默认值）。 */
export function buildDesignSummary(input: DesignSummaryInput): DesignSummary {
  const { plan, checks } = input;
  const quantities = input.quantities;
  const guests = input.guests ?? checks.target;
  const ceremonySeats = checks.ceremonySeats;
  const banquetSeats = checks.banquetSeats;
  const tables = quantities.find((quantity) => quantity.role === "宴席圆桌")?.placed ?? 0;
  const placedTotal = quantities.reduce((sum, quantity) => sum + quantity.placed, 0);
  const requestedTotal = quantities.reduce((sum, quantity) => sum + quantity.requested, 0);
  const placeholders = plan.facilities.filter((facility) => facility.templateId.startsWith("wedding-placeholder:")).length;
  const reusedMaterials = plan.facilities.filter((facility) => Boolean(facility.sourceAssetId)).length;

  const reasons: string[] = [];
  const bothFit = ceremonySeats >= guests && banquetSeats >= guests;
  reasons.push(
    `观礼 ${ceremonySeats} 席、宴席 ${banquetSeats} 席（目标 ${guests} 人）${bothFit
      ? "，两个环节都摆得下"
      : "，没摆满的差额留在清单里，不降低人数"}`,
  );
  const zoneNames = plan.zones.slice(0, 4).map((zone) => zone.name);
  const spatialReason = input.notes.find((note) => note.startsWith("宾客主通道绕开中轴障碍"))
    ?? input.notes.find((note) => note.startsWith("根据地图地表，"));
  if (spatialReason) {
    reasons.push(spatialReason);
  } else if (zoneNames.length) {
    reasons.push(
      `按「${zoneNames.join("、")}」${plan.zones.length > 4 ? "等" : ""}分区摆放，桌椅留在各自分区内`,
    );
  }
  if (reusedMaterials || placeholders) {
    reasons.push(
      `${reusedMaterials} 件复用真实物料${placeholders ? `，${placeholders} 件是标注过的尺寸占位` : ""}`,
    );
  }

  const assumptions = unique(input.notes.filter((note) => ASSUMPTION_PATTERN.test(note))).slice(0, 4);

  const issues: string[] = [];
  if (checks.collisions > 0) issues.push(`物件互相压占 ${checks.collisions} 处`);
  if (checks.boundary > 0) issues.push(`越出分区或活动范围 ${checks.boundary} 件`);
  if (checks.obstacles > 0) issues.push(`压到已知障碍 ${checks.obstacles} 件`);
  if (checks.corridors > 0) issues.push(`占用通道 ${checks.corridors} 件`);

  // 只转述规划器给出的分区名：没给 reachability 就不声称「已连通」，也不自己推算。
  const unreachableZones = input.reachability ? [...input.reachability.zonesWithoutRoute] : [];

  return {
    title: `婚礼布置 · ${STRATEGY_LABELS[input.strategy ?? "ceremony-first"]}`,
    strategyLabel: STRATEGY_LABELS[input.strategy ?? "ceremony-first"],
    reasons: reasons.slice(0, 3),
    capacity: {
      kind: "wedding",
      target: guests,
      ceremonySeats,
      banquetSeats,
      tables,
      placedTotal,
      requestedTotal,
      placeholders,
      reusedMaterials,
    },
    assumptions,
    issues,
    unreachableZones,
    preview: buildDesignPlanPreview(plan, input.routeObstacles),
    zones: plan.zones.map((zone) => ({
      id: zone.id,
      name: zone.name,
      facilityCount: countFacilities(plan, zone.id),
    })),
    zoneFacilities: Object.fromEntries(
      plan.zones.map((zone) => [
        zone.id,
        plan.facilities.filter((facility) => facility.zoneId === zone.id).map((facility) => facility.id),
      ]),
    ),
  };
}

/** 实际摆下的座椅数（观礼与宴席分开，不合并成一个更好看的数字）。 */
export function seatedSummary(summary: DesignSummary): string {
  const capacity = summary.capacity;
  if (capacity.kind === "market") {
    return capacity.target === null
      ? `${capacity.unitLabel} ${capacity.placed}（目标数量未确认）`
      : `${capacity.unitLabel} ${capacity.placed} / 目标 ${capacity.target}`;
  }
  const { ceremonySeats, banquetSeats, target } = capacity;
  return `观礼 ${ceremonySeats} / 宴席 ${banquetSeats} / 目标 ${target} 人`;
}

/** 这一版能否直接说「满足人数」——两处都摆满才算，缺一处就照实说。 */
export function meetsTarget(summary: DesignSummary): boolean {
  const capacity = summary.capacity;
  if (capacity.kind === "market") {
    return capacity.target !== null && capacity.placed >= capacity.target;
  }
  const { ceremonySeats, banquetSeats, target } = capacity;
  return ceremonySeats >= target && banquetSeats >= target;
}

/**
 * 2026-12-05 C6：市集等非婚礼活动的摘要。
 * 只转述候选模块实算出来的数（数量、通道宽度、缺口），不套婚礼口径，也不自己造分。
 */
export interface MarketDesignSummaryInput {
  plan: SitePlanData;
  /** 活动名（如「市集」）。 */
  label: string;
  /** 策略名（如「数量优先」「通道优先」）。 */
  strategyLabel: string;
  /** 数量口径名（如「摊位数量」）。 */
  unitLabel: string;
  /** 用户确认的目标数量；没有就 null。 */
  target: number | null;
  /** 这一版实际排下的数量。 */
  placed: number;
  /** 实算指标行。 */
  metrics: { label: string; value: string }[];
  /** 硬冲突句；没有就空数组。 */
  issues: readonly string[];
  /** 待核对句（依据不足、现场未核实）；没有就空数组。 */
  pending: readonly string[];
  /** 还没达成的目标句（数量差额之类）；没有就空数组。 */
  shortfalls: readonly string[];
  notes?: readonly string[];
}
export function buildMarketDesignSummary(input: MarketDesignSummaryInput): DesignSummary {
  const plan = input.plan;
  const reusedMaterials = plan.facilities.filter((facility) => Boolean(facility.sourceAssetId)).length;
  const reasons: string[] = [
    input.target === null
      ? `${input.unitLabel} ${input.placed}（目标数量未确认，不写成达标）`
      : `${input.unitLabel} ${input.placed} / 目标 ${input.target}${input.placed >= input.target ? "，目标达成" : "，差额留在缺口里"}`,
  ];
  const metricLine = input.metrics.map((metric) => `${metric.label} ${metric.value}`).join(" · ");
  if (metricLine) reasons.push(metricLine);
  if (input.pending.length) reasons.push(input.pending[0]!);
  else if (input.issues.length) reasons.push(input.issues[0]!);
  return {
    title: `${input.label} · ${input.strategyLabel}`,
    strategyLabel: input.strategyLabel,
    reasons: reasons.slice(0, 3),
    capacity: {
      kind: "market",
      unitLabel: input.unitLabel,
      target: input.target,
      placed: input.placed,
      placedTotal: plan.facilities.length,
      requestedTotal: input.target ?? input.placed,
      placeholders: plan.facilities.filter((facility) => facility.templateId.startsWith("wedding-placeholder:")).length,
      reusedMaterials,
      metrics: input.metrics,
    },
    assumptions: unique((input.notes ?? []).filter((note) => ASSUMPTION_PATTERN.test(note))).slice(0, 4),
    issues: [...input.issues],
    pending: [...input.pending],
    shortfalls: [...input.shortfalls],
    unreachableZones: [],
    preview: buildDesignPlanPreview(plan),
    zones: plan.zones.map((zone) => ({
      id: zone.id,
      name: zone.name,
      facilityCount: countFacilities(plan, zone.id),
    })),
    zoneFacilities: Object.fromEntries(
      plan.zones.map((zone) => [
        zone.id,
        plan.facilities.filter((facility) => facility.zoneId === zone.id).map((facility) => facility.id),
      ]),
    ),
  };
}
