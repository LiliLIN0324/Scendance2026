/**
 * 配方实例（R3）：把「哪个分区用哪个配方、参数快照、种子」落成一条可持久化的本机规则。
 *
 * 口径（派工版 §5 R3）：
 * - 只走**本机信封**（`smartZones` 同款），不动 `SitePlanData` schema、不动 Edge / DB。
 * - 分区刷新语义与 `smart:v1` 规则一致：手改（`locked` 或几何被改）即接管成固定障碍，
 *   删掉的槽进 `excludedSlots` 不再长回来；同槽重算复用原 id 与商业字段，不复制。
 * - 配方规则必须有真实实体才有意义：一件都没落下时不产出规则（不写空壳）。
 * - 旧方案（无 `recipe` 规则）打开时不做任何自动重排。
 */

import {
  planFacilitySchema,
  type PlanFacility,
  type PlanPoint,
  type SitePlanData,
} from '../../../../../supabase/functions/_shared/site-plan';
import { resolveCatalogRoles } from './catalog-roles';
import { recipeFiller } from './recipe-layout';
import {
  builtinRegistry,
  resolveComposition,
  resolveZoneRecipe,
  type RecipeRegistry,
} from './registry';
import {
  RECIPE_ALLOCATION_PREFIX,
  recipeAllocationKey,
  recipeSlotOf,
  type FillZoneContext,
  type RecipeBinding,
  type ZoneRecipeDef,
} from './types';
import type { SmartZoneConfig, SmartZoneRule, SmartZoneStats } from '../smart-zone-layout';

const EPSILON = 1e-7;
const MAX_STRING = 200;
const MAX_PARAMS = 50;
const MAX_PARAM_VALUE = 1_000_000;

/** 配方规则的分区配置：间距字段对配方路径无意义，固定 0 以免被当网格规则误读。 */
export const RECIPE_ZONE_CONFIG: SmartZoneConfig = {
  pattern: 'recipe', gapM: 0, rowGapM: 0, aisleM: 0, insetM: 0, rotationDeg: 0,
};

/** 规则与配方实例的连接：`activityId` + `recipeId` 决定用哪张配方，`binding` 是参数快照。 */
export interface RecipeRuleLink {
  activityId: string;
  recipeId: string;
  /** 正面方向的数学角（度）；刷新 / 移动后同值重算，避免朝向漂移。 */
  frontDeg: number;
  binding: RecipeBinding;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function shortString(value: unknown, max = MAX_STRING): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

/** 本机信封里的连接块：任何一处不合规就整条丢弃，宁可丢规则也不让脏数据进画布。 */
export function parseRecipeRuleLink(value: unknown): RecipeRuleLink | null {
  if (!record(value)) return null;
  const { activityId, recipeId, frontDeg, binding } = value;
  if (!shortString(activityId) || !shortString(recipeId)) return null;
  if (typeof frontDeg !== 'number' || !Number.isFinite(frontDeg) || Math.abs(frontDeg) > 360) return null;
  if (!record(binding) || !shortString(binding.id)) return null;
  const version = binding.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > 9999) return null;
  const seed = binding.seed;
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > 2_147_483_647) return null;
  const variant = binding.variant;
  if (variant !== undefined && !shortString(variant, 64)) return null;
  const rawParams = binding.params;
  if (!record(rawParams) || Object.keys(rawParams).length > MAX_PARAMS) return null;
  const params: Record<string, number> = {};
  for (const [key, raw] of Object.entries(rawParams)) {
    if (!shortString(key, 64)) return null;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > MAX_PARAM_VALUE) return null;
    params[key] = raw;
  }
  return {
    activityId, recipeId, frontDeg,
    binding: {
      id: binding.id, version, params, seed,
      ...(typeof variant === 'string' ? { variant } : {}),
    },
  };
}

/** 同一条连接（用于判断「换配方」还是「同配方重算」）。 */
export function sameRecipeLink(a: RecipeRuleLink | undefined, b: RecipeRuleLink | undefined): boolean {
  return Boolean(a && b && a.activityId === b.activityId && a.recipeId === b.recipeId);
}

/** 配方实际会碰到的角色：区域级组件 + 单元组合（含变体）的全部零件。 */
export function rolesForRecipe(registry: RecipeRegistry, recipe: ZoneRecipeDef): string[] {
  const roles = new Set<string>();
  for (const component of recipe.components ?? []) roles.add(component.role);
  const compositions = [
    recipe.unit?.composition,
    ...Object.values(recipe.unit?.variants ?? {}).map((variant) => variant.composition),
  ];
  for (const id of compositions) {
    if (!id) continue;
    const composition = resolveComposition(registry, id);
    if (!composition) continue;
    for (const part of composition.parts) roles.add(part.role);
  }
  return [...roles];
}

function close(a: number, b: number): boolean {
  return Math.abs(a - b) < EPSILON;
}

function sameGeometry(a: PlanFacility, b: PlanFacility): boolean {
  return close(a.position.x, b.position.x) && close(a.position.y, b.position.y)
    && close(a.rotationDeg, b.rotationDeg) && close(a.size.width, b.size.width)
    && close(a.size.depth, b.size.depth) && a.zoneId === b.zoneId && a.levelId === b.levelId
    && a.allocationKey === b.allocationKey;
}

function statsFor(
  plan: SitePlanData,
  zoneId: string,
  polygon: PlanPoint[],
  managed: Record<string, PlanFacility>,
): SmartZoneStats {
  const items = plan.facilities.filter((item) => item.zoneId === zoneId);
  const ids = new Set(Object.values(managed).map((item) => item.id));
  return {
    count: items.length,
    preserved: items.filter((item) => !ids.has(item.id)).length,
    outside: items.filter((item) => {
      const ring = itemRing(item);
      return ring.some((point) => !planPointInRingSafe(point, polygon));
    }).length,
    limited: false,
  };
}

function itemRing(item: PlanFacility): PlanPoint[] {
  const halfW = item.size.width / 2;
  const halfD = item.size.depth / 2;
  const rad = (item.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  return [[-halfW, -halfD], [halfW, -halfD], [halfW, halfD], [-halfW, halfD]].map(([x, y]) => ({
    x: item.position.x + x! * cos - y! * sin,
    y: item.position.y + x! * sin + y! * cos,
  }));
}

function planPointInRingSafe(point: PlanPoint, polygon: PlanPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!, b = polygon[j]!;
    if ((a.y > point.y) !== (b.y > point.y)
      && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export interface RecipeZoneResult {
  plan: SitePlanData;
  /** 只有真正落下实体时才产出规则；否则为 null，画布维持原样。 */
  rule: SmartZoneRule | null;
  stats: SmartZoneStats;
  /** 本区缺口（缺件、上限、越界），用于如实回报而不是假装完成。 */
  gaps: string[];
}

/**
 * 按配方重算一个分区。
 * `previous` 里手改或锁定的槽转成固定障碍并进 `excludedSlots`，其余沿用原 id 与商业字段。
 */
export function computeRecipeZoneLayout(
  plan: SitePlanData,
  zoneId: string,
  polygon: PlanPoint[],
  link: RecipeRuleLink,
  options: { previousRule?: SmartZoneRule; maxFacilities?: number; obstacles?: readonly (readonly PlanPoint[])[] } = {},
): RecipeZoneResult {
  const zone = plan.zones.find((item) => item.id === zoneId);
  const recipe = resolveZoneRecipe(builtinRegistry, link.recipeId);
  const rule = options.previousRule;
  const priorManaged = sameRecipeLink(rule?.recipe, link) ? rule?.managed ?? {} : {};
  const emptyStats = statsFor(plan, zoneId, polygon, priorManaged);
  if (!zone || !recipe) return { plan, rule: null, stats: emptyStats, gaps: ['分区或配方不存在'] };

  const currentById = new Map(plan.facilities.map((item) => [item.id, item]));
  const excluded = new Set<string>(rule?.excludedSlots ?? []);

  // 换了配方 / 活动：上一套自动件整体退场（手改件与锁定件不动），否则旧件会全程挡新件。
  const staleIds = new Set<string>();
  if (rule?.recipe && !sameRecipeLink(rule.recipe, link)) {
    for (const expected of Object.values(rule.managed)) {
      const current = currentById.get(expected.id);
      if (current && !current.locked && sameGeometry(current, expected)) staleIds.add(expected.id);
    }
  }
  const workingPlan: SitePlanData = staleIds.size
    ? { ...plan, facilities: plan.facilities.filter((item) => !staleIds.has(item.id)) }
    : plan;
  const workingById = new Map(workingPlan.facilities.map((item) => [item.id, item]));

  const previous: Record<string, PlanFacility> = {};
  for (const [slot, expected] of Object.entries(priorManaged)) {
    const current = workingById.get(expected.id);
    if (!current || current.locked || !sameGeometry(current, expected)) {
      // 删掉 / 锁定 / 手改：槽作废，但件留在画布上作为固定障碍。
      excluded.add(slot);
      continue;
    }
    if (expected.zoneId === zoneId && expected.allocationKey === recipeAllocationKey(zoneId, slot)) {
      previous[slot] = current;
    }
  }
  const movableIds = new Set(Object.values(previous).map((item) => item.id));
  const fixed = workingPlan.facilities.filter((item) => !movableIds.has(item.id));

  const context: FillZoneContext = {
    plan: workingPlan,
    zone,
    polygon,
    frontDeg: link.frontDeg,
    excludedSlots: [...excluded],
    previous,
    fixed,
    catalog: resolveCatalogRoles(rolesForRecipe(builtinRegistry, recipe)),
    ...(options.maxFacilities === undefined ? {} : { limits: { maxFacilities: options.maxFacilities } }),
    // 建筑足迹是室内禁区（plan.buildings）：区内件也不得压上去。
    ...(options.obstacles && options.obstacles.length
      ? { obstacles: options.obstacles.map((ring) => [...ring]) }
      : {}),
  };
  const output = recipeFiller(recipe, link.binding, context);
  const managed = output.managed;
  const entries = Object.entries(managed);
  if (entries.length === 0) {
    // 一件都没落下：不写空壳规则，保持原 plan（缺口如实回报）。
    return { plan, rule: null, stats: statsFor(plan, zoneId, polygon, {}), gaps: output.report.gaps };
  }

  const prototype = planFacilitySchema.safeParse(entries[0]![1]);
  if (!prototype.success) {
    return { plan, rule: null, stats: statsFor(plan, zoneId, polygon, {}), gaps: ['首个落件未通过设施校验'] };
  }

  const next: SitePlanData = {
    ...workingPlan,
    zones: workingPlan.zones.map((item) => item.id === zoneId ? { ...item, polygon } : item),
    // 填充器只回本区新生成件；手改 / 锁定 / 区外的固定件必须原样留在画布上。
    facilities: [...fixed, ...output.facilities],
  };
  const nextRule: SmartZoneRule = {
    config: { ...RECIPE_ZONE_CONFIG },
    prototype: prototype.data,
    managed,
    recipe: link,
    ...(excluded.size ? { excludedSlots: [...excluded].slice(0, 4000) } : {}),
  };
  return {
    plan: next,
    rule: nextRule,
    stats: statsFor(next, zoneId, polygon, managed),
    gaps: output.report.gaps,
  };
}

/** 从零给一个空分区建配方规则（画「一句话出场地」时用；不做面积推断，交给配方预算）。 */
export function recipeLinkFor(
  activityId: string,
  recipeId: string,
  params: Record<string, number> = {},
  frontDeg = 0,
  seed = 0,
): RecipeRuleLink {
  return {
    activityId, recipeId, frontDeg,
    binding: { id: `${activityId}:${recipeId}`, version: 1, params, seed },
  };
}

/** 归属键是否属于配方（画布用它区分网格规则与配方规则的件）。 */
export function isRecipeAllocationKey(key: string | undefined, zoneId: string): boolean {
  if (!key || !key.startsWith(`${RECIPE_ALLOCATION_PREFIX}:`)) return false;
  const slot = recipeSlotOf(key, zoneId);
  return slot !== null && slot.length > 0;
}
