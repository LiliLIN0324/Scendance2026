/** Local editor rules. Only generated facilities, never these rules, enter the SitePlan wire format. */
import {
  planFacilitySchema,
  type PlanFacility,
  type PlanPoint,
  type SitePlanData,
} from '../../../../supabase/functions/_shared/site-plan';
import { outdoorCorridorStrips } from './outdoor-event-logic';
import { entityLevelId } from './plan-levels';
import { ringBounds } from './plan-ring-scale';
import { facilityFootprintRing, facilityPlacementIssues } from './site-plan-facilities';
import { planPointInRing, planRingsOverlap } from './site-plan-editing';
import { checkZoneRing } from './zone-polygon';
import { RECIPE_SLOT_PATTERN, recipeAllocationKey, type RecipeBinding } from './event-recipes/types';
import { getLoadedRecipeCatalog, zoneRecipeById } from './event-recipes/registry';
import { fillZone } from './event-recipes/layout/fill';

export type SmartZonePattern = 'seating' | 'banquet' | 'booths' | 'recipe';
export interface SmartZoneConfig {
  pattern: SmartZonePattern;
  gapM: number;
  rowGapM: number;
  aisleM: number;
  insetM: number;
  rotationDeg: number;
}
export interface SmartZoneRule {
  config: SmartZoneConfig;
  prototype?: PlanFacility;
  recipe?: RecipeBinding;
  /** Last automatic geometry, keyed by stable row/block/column slots. */
  managed: Record<string, PlanFacility>;
  /** Last selected prototype, distinct from per-instance model overrides. */
  prototypeIdentity?: string;
  /** Deleted or manually taken-over slots must not silently reappear. */
  excludedSlots?: string[];
}
export type SmartZoneState = Record<string, SmartZoneRule>;
export interface SmartZoneStats {
  /** Total associated facilities, including manually preserved ones. */
  count: number;
  preserved: number;
  outside: number;
  limited: boolean;
  /**
   * 2026-12-05 C3：配方这一版的实算回执（取自 fill 的完整报告，不是另算的一套）。
   * 普通排布（seating/banquet/booths）没有 fill 报告，这一项缺省。
   */
  report?: SmartZoneReport;
}

/** 配方这一版要显示的事实：目标与实际分列、缺口、完成状态、道路接通情况。 */
export interface SmartZoneReport {
  target: number | null;
  actual: number;
  capacityLabel: string;
  completion: string;
  /** 道路接通情况：引擎在更外层补上时才有，缺省表示这一层没判。 */
  access?: 'connected' | 'unconnected';
  gaps: string[];
}

export const SMART_ZONE_MAX_ITEMS = 500;
export const SMART_ZONE_MAX_CANDIDATES = 4000;
const EPSILON = 1e-7;
const SLOT_PATTERN = /^r\d+:[lrs]:\d+$/;
const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function defaultSmartZoneConfig(pattern: SmartZonePattern): SmartZoneConfig {
  const spacing = pattern === 'seating'
    ? { gapM: 0.15, rowGapM: 0.45, aisleM: 1.2, insetM: 0.3 }
    : pattern === 'banquet'
      ? { gapM: 1, rowGapM: 1, aisleM: 2, insetM: 0.5 }
      : { gapM: 0.5, rowGapM: 1, aisleM: 2.4, insetM: 0.5 };
  return { pattern, ...spacing, rotationDeg: 0 };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validConfig(value: unknown): value is SmartZoneConfig {
  if (!record(value) || !['seating', 'banquet', 'booths', 'recipe'].includes(String(value.pattern))) return false;
  for (const key of ['gapM', 'rowGapM', 'aisleM', 'insetM'] as const) {
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] < 0 || value[key] > 20) return false;
  }
  return typeof value.rotationDeg === 'number' && Number.isFinite(value.rotationDeg)
    && Math.abs(value.rotationDeg) <= 360;
}

const allocationKey = (zoneId: string, slot: string): string => `smart:v1:${zoneId}:${slot}`;

export function createRecipeZoneRule(recipe: RecipeBinding, managed: Record<string, PlanFacility>, frontDeg = 90,
  excludedSlots?: string[]): SmartZoneRule {
  return { config: { ...defaultSmartZoneConfig('recipe'), rotationDeg: frontDeg },
    recipe: { ...recipe, params: { ...recipe.params } }, managed,
    ...(excludedSlots ? { excludedSlots: [...excludedSlots] } : {}) };
}

function validBinding(value: unknown): value is RecipeBinding {
  if (!record(value) || typeof value.id !== 'string' || !/^[a-z][a-z0-9-]{0,99}$/.test(value.id)
    || !Number.isSafeInteger(value.version) || Number(value.version) < 1
    || !Number.isSafeInteger(value.seed) || Number(value.seed) < 0 || Number(value.seed) > 2147483647
    || !record(value.params) || Object.keys(value.params).length > 64) return false;
  if (value.variant !== undefined && (typeof value.variant !== 'string' || value.variant.length > 100)) return false;
  return Object.entries(value.params).every(([key, number]) => /^[a-z][a-zA-Z0-9_-]{0,63}$/.test(key)
    && typeof number === 'number' && Number.isFinite(number) && Math.abs(number) <= 1000000);
}
const prototypeIdentity = (prototype: PlanFacility): string => JSON.stringify([
  prototype.id, prototype.templateId, prototype.sourceAssetId ?? '', prototype.modelOverride ?? '',
  prototype.shape ?? '', prototype.finish ?? '',
]);

/** Corrupt local metadata never prevents the physical plan from opening. */
export function parseSmartZoneState(value: unknown, plan?: SitePlanData): SmartZoneState {
  const result: SmartZoneState = {};
  const input = { ...(record(value) ? value : {}) };
  for (const zone of plan?.zones ?? []) {
    if (zone.recipe) {
      const { frontDeg, managed, excludedSlots, ...binding } = zone.recipe;
      input[zone.id] = createRecipeZoneRule({ id: binding.id, version: binding.version, params: binding.params, seed: binding.seed,
        ...(binding.variant ? { variant: binding.variant } : {}) }, managed, frontDeg, excludedSlots);
    }
  }
  const zoneIds = plan ? new Set(plan.zones.map(zone => zone.id)) : null;
  for (const [zoneId, candidate] of Object.entries(input).slice(0, 200)) {
    if (!UUID_PATTERN.test(zoneId) || zoneIds && !zoneIds.has(zoneId) || !record(candidate)) continue;
    if (!validConfig(candidate.config) || !record(candidate.managed)) continue;
    const isRecipe = candidate.config.pattern === 'recipe';
    if (isRecipe && !validBinding(candidate.recipe)) continue;
    const prototype = planFacilitySchema.safeParse(candidate.prototype);
    if (!isRecipe && !prototype.success) continue;
    const slots = isRecipe ? RECIPE_SLOT_PATTERN : SLOT_PATTERN;
    const keyFor = isRecipe ? recipeAllocationKey : allocationKey;
    if (candidate.prototypeIdentity !== undefined && (typeof candidate.prototypeIdentity !== 'string'
      || candidate.prototypeIdentity.length > 1024)) continue;
    const entries = Object.entries(candidate.managed);
    if (entries.length > SMART_ZONE_MAX_ITEMS) continue;
    const managed: Record<string, PlanFacility> = {};
    const seen = new Set<string>();
    let valid = true;
    for (const [slot, raw] of entries) {
      const facility = planFacilitySchema.safeParse(raw);
      if (!slots.test(slot) || !facility.success || facility.data.zoneId !== zoneId
        || facility.data.allocationKey !== keyFor(zoneId, slot) || seen.has(facility.data.id)) {
        valid = false;
        break;
      }
      seen.add(facility.data.id);
      managed[slot] = facility.data;
    }
    if (!valid) continue;
    const excluded = candidate.excludedSlots;
    if (excluded !== undefined && (!Array.isArray(excluded) || excluded.length > SMART_ZONE_MAX_CANDIDATES
      || !excluded.every(slot => typeof slot === 'string' && slots.test(slot)))) continue;
    result[zoneId] = {
      config: { ...candidate.config }, ...(prototype.success ? { prototype: prototype.data } : {}), managed,
      ...(isRecipe ? { recipe: { ...(candidate.recipe as RecipeBinding), params: { ...(candidate.recipe as RecipeBinding).params } } } : {}),
      ...(typeof candidate.prototypeIdentity === 'string' ? { prototypeIdentity: candidate.prototypeIdentity } : {}),
      ...(excluded === undefined ? {} : { excludedSlots: [...new Set(excluded as string[])] }),
    };
  }
  return result;
}

/** The zone's optional metadata is the same rule baseline used by undo and cloud/share snapshots. */
export function withRecipeZoneRules(plan: SitePlanData, rules: SmartZoneState): SitePlanData {
  const zones = plan.zones.map(zone => {
    const rule = rules[zone.id];
    if (rule?.recipe && rule.config.pattern === 'recipe') {
      return { ...zone, recipe: { ...rule.recipe, frontDeg: rule.config.rotationDeg,
        managed: rule.managed, ...(rule.excludedSlots ? { excludedSlots: rule.excludedSlots } : {}) } };
    }
    if (!zone.recipe) return zone;
    const { recipe: _recipe, ...manual } = zone;
    return manual;
  });
  return { ...plan, zones };
}

/**
 * 方案里各分区自带的配方规则基线（绑定 + 槽位归属 + 已排除槽位）。
 *
 * 2026-12-05（R8）：`withRecipeZoneRules` 的语义是「规则表里没有这个分区 = 这个分区被手动接管了」，
 * 于是把它的配方绑定剥掉。只更新了部分分区时（Agent 新增两个区、其余不动），
 * 把这一次的局部规则表整份交给它，其它分区就被当成手动区剥掉绑定——
 * 存盘刷新后这些分区没有配方身份了（A13），手改与删除的基线也没了（A18）。
 * 所以先把方案里已有的绑定还原成规则表，再叠加本次的规则。
 */
export function recipeRulesFromPlan(plan: SitePlanData): SmartZoneState {
  const rules: SmartZoneState = {};
  for (const zone of plan.zones) {
    if (!zone.recipe) continue;
    const { frontDeg, managed, excludedSlots, ...binding } = zone.recipe;
    rules[zone.id] = createRecipeZoneRule(
      { id: binding.id, version: binding.version, params: binding.params, seed: binding.seed,
        ...(binding.variant ? { variant: binding.variant } : {}) },
      managed,
      frontDeg,
      excludedSlots,
    );
  }
  return rules;
}

/**
 * 写入方案时的规则表 = 方案里已有的绑定 + 本次改动带来的规则。
 * 本次规则覆盖同名分区（那一区被重新生成过），其余分区沿用原绑定。
 */
export function mergeRecipeRules(base: SitePlanData, rules?: SmartZoneState): SmartZoneState {
  return { ...recipeRulesFromPlan(base), ...(rules ?? {}) };
}

function sameGeometry(a: PlanFacility, b: PlanFacility): boolean {
  const close = (x: number, y: number): boolean => Math.abs(x - y) < EPSILON;
  return close(a.position.x, b.position.x) && close(a.position.y, b.position.y)
    && close(a.rotationDeg, b.rotationDeg) && close(a.size.width, b.size.width)
    && close(a.size.depth, b.size.depth) && a.zoneId === b.zoneId && a.levelId === b.levelId
    && a.allocationKey === b.allocationKey;
}

/** Deterministic UUID: preview and commit of the same empty slot must have the same identity. */
function slotId(zoneId: string, prototypeId: string, slot: string): string {
  const input = `${zoneId}:${prototypeId}:${slot}`;
  let hash = 2166136261;
  const words: string[] = [];
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619) >>> 0;
    hash = Math.imul(hash ^ (round + 1), 16777619) >>> 0;
    words.push(hash.toString(16).padStart(8, '0'));
  }
  const hex = words.join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function statsFor(plan: SitePlanData, zoneId: string, polygon: PlanPoint[], managed: Record<string, PlanFacility>, limited: boolean, report?: SmartZoneReport): SmartZoneStats {
  const items = plan.facilities.filter(item => item.zoneId === zoneId);
  const ids = new Set(Object.values(managed).map(item => item.id));
  return {
    count: items.length,
    preserved: items.filter(item => !ids.has(item.id)).length,
    outside: items.filter(item => facilityPlacementIssues(facilityFootprintRing(item), polygon).length > 0).length,
    limited,
    ...(report ? { report } : {}),
  };
}

/**
 * Reflow only this rule's untouched instances. Human edits become fixed obstacles;
 * deleting a managed item excludes its slot. Banquet mode places the chosen tables
 * at their real size; it never invents chairs or cloud asset identities.
 */
export function computeSmartZoneLayout(
  plan: SitePlanData,
  zoneId: string,
  polygon: PlanPoint[],
  rule: SmartZoneRule,
): { plan: SitePlanData; rule: SmartZoneRule; stats: SmartZoneStats } {
  const zone = plan.zones.find(item => item.id === zoneId);
  if (rule.config.pattern === 'recipe') {
    const binding = rule.recipe;
    const catalog = getLoadedRecipeCatalog();
    const recipe = binding ? zoneRecipeById(binding.id) : undefined;
    if (!zone || !binding || !validBinding(binding) || !catalog || !recipe || recipe.version !== binding.version
      || !checkZoneRing(polygon).ok) {
      return { plan, rule, stats: statsFor(plan, zoneId, zone?.polygon ?? [], rule.managed, true) };
    }
    const output = fillZone(recipe, binding, { plan, zone: { ...zone, polygon }, polygon,
      frontDeg: rule.config.rotationDeg, catalog, previous: rule.managed,
      ...(rule.excludedSlots ? { excludedSlots: rule.excludedSlots } : {}),
      limits: { maxFacilities: SMART_ZONE_MAX_ITEMS } });
    const ids = new Set(output.facilities.map(item => item.id));
    const next: SitePlanData = { ...plan, zones: plan.zones.map(item => item.id === zoneId ? { ...item, polygon } : item),
      facilities: [...plan.facilities.filter(item => item.zoneId !== zoneId && !ids.has(item.id)), ...output.facilities] };
    const removed = Object.entries(rule.managed).filter(([, item]) => !plan.facilities.some(current => current.id === item.id)).map(([slot]) => slot);
    const nextRule = { ...rule, managed: output.managed,
      excludedSlots: [...new Set([...(rule.excludedSlots ?? []), ...removed])] };
    // 完整报告原样透出：面板显示的缺口与实际数就是 fill 算出来的那份。
    const access = (output.report as { access?: 'connected' | 'unconnected' }).access;
    const report: SmartZoneReport = {
      target: output.report.target,
      actual: output.report.actual,
      capacityLabel: output.report.capacityLabel,
      completion: output.report.completion,
      ...(access ? { access } : {}),
      gaps: [...output.report.gaps],
    };
    return { plan: next, rule: nextRule, stats: statsFor(next, zoneId, polygon, output.managed, output.report.completion !== 'complete', report) };
  }
  const valid = validConfig(rule.config) && planFacilitySchema.safeParse(rule.prototype).success
    && polygon.every(point => Number.isFinite(point.x) && Number.isFinite(point.y) && Math.abs(point.x) <= 5000 && Math.abs(point.y) <= 5000)
    && checkZoneRing(polygon).ok;
  if (!zone || !valid || !rule.prototype) return { plan, rule, stats: statsFor(plan, zoneId, zone?.polygon ?? [], rule.managed, false) };

  const currentById = new Map(plan.facilities.map(item => [item.id, item]));
  const movable = new Map<string, PlanFacility>();
  const excluded = new Set(rule.excludedSlots ?? []);
  for (const [slot, expected] of Object.entries(rule.managed)) {
    const current = currentById.get(expected.id);
    if (!current) {
      excluded.add(slot);
    } else if (current.locked || !sameGeometry(current, expected)) {
      excluded.add(slot);
    } else if (expected.zoneId === zoneId && expected.allocationKey === allocationKey(zoneId, slot)) {
      movable.set(slot, current);
    }
  }
  const movableIds = new Set([...movable.values()].map(item => item.id));
  const fixed = plan.facilities.filter(item => !movableIds.has(item.id));
  const levelId = entityLevelId(plan, zone);
  const sameLevel = (item: { levelId?: string | undefined }): boolean => entityLevelId(plan, item) === levelId;
  const obstacles = fixed.filter(sameLevel).map(item => facilityFootprintRing(item));
  const hardAreas = [
    ...(plan.buildings ?? []).map(building => building.points),
    ...plan.zones.filter(other => other.id !== zoneId && sameLevel(other)
      && (other.environment === 'indoor' || other.semantic === 'indoor')).map(other => other.polygon),
    ...plan.routes.filter(sameLevel).flatMap(route => outdoorCorridorStrips(route.points, route.widthM ?? 3)),
  ];
  const nodes = plan.nodes.filter(sameLevel);
  const workers = plan.workers.filter(sameLevel);
  const blockers = [...obstacles, ...hardAreas].map(ring => ({ ring, bounds: ringBounds(ring) }));
  const { config, prototype } = rule;
  const identity = prototypeIdentity(prototype);
  // Legacy rules initialize this marker without treating hand-edited instances as a template switch.
  const materialChanged = rule.prototypeIdentity !== undefined && rule.prototypeIdentity !== identity;
  const theta = config.rotationDeg * Math.PI / 180;
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const toLocal = (point: PlanPoint): PlanPoint => ({ x: point.x * cos + point.y * sin, y: -point.x * sin + point.y * cos });
  const bounds = ringBounds(polygon.map(toLocal))!;
  const { width, depth } = prototype.size;
  const spanX = bounds.maxX - bounds.minX - config.insetM * 2;
  const spanY = bounds.maxY - bounds.minY - config.insetM * 2;
  const requestedRows = Math.max(0, Math.floor((spanY + config.rowGapM + EPSILON) / (depth + config.rowGapM)));
  const rowCount = Math.min(SMART_ZONE_MAX_CANDIDATES, requestedRows);
  const rawBlocks = config.aisleM > 0
    ? [
        { side: 'l', start: bounds.minX + config.insetM, span: (spanX - config.aisleM) / 2 },
        { side: 'r', start: (bounds.minX + bounds.maxX + config.aisleM) / 2, span: (spanX - config.aisleM) / 2 },
      ]
    : [{ side: 's', start: bounds.minX + config.insetM, span: spanX }];
  const blocks = rawBlocks.map(block => {
    const requestedCols = Math.max(0, Math.floor((block.span + config.gapM + EPSILON) / (width + config.gapM)));
    return { ...block, requestedCols, cols: Math.min(SMART_ZONE_MAX_CANDIDATES, requestedCols) };
  }).filter(block => block.cols > 0);
  const available = Math.min(SMART_ZONE_MAX_ITEMS, Math.max(0, 2000 - fixed.length));
  const managed: Record<string, PlanFacility> = {};
  const generated: PlanFacility[] = [];
  const occupiedIds = new Set([
    ...fixed, ...plan.zones, ...plan.routes, ...plan.nodes, ...plan.workers,
    ...(plan.vehicles ?? []), ...(plan.annotations ?? []), ...(plan.measurements ?? []), ...(plan.walls ?? []), ...(plan.levels ?? []),
  ].map(item => item.id));
  let candidates = 0;
  let limited = blocks.length > 0 && rowCount > 0 && (requestedRows > rowCount || blocks.some(block => block.requestedCols > block.cols));

  outer: for (let row = 0; blocks.length > 0 && row < rowCount; row++) {
    for (const block of blocks) {
      for (let col = 0; col < block.cols; col++) {
        if (candidates++ >= SMART_ZONE_MAX_CANDIDATES || generated.length >= available) { limited = true; break outer; }
        const slot = `r${row}:${block.side}:${col}`;
        if (excluded.has(slot)) continue;
        const local = {
          x: block.start + width / 2 + col * (width + config.gapM),
          y: bounds.minY + config.insetM + depth / 2 + row * (depth + config.rowGapM),
        };
        const old = movable.get(slot);
        const id = old?.id ?? slotId(zoneId, prototype.id, slot);
        if (occupiedIds.has(id)) continue;
        // A different selected model also selects its own commercial details. Keeping the old
        // model, price or supplier while borrowing the new size would misrepresent the material.
        const source = materialChanged ? prototype : old ?? prototype;
        const { locked: _locked, levelId: _levelId, ...base } = source;
        const facility: PlanFacility = {
          ...base, id, zoneId, allocationKey: allocationKey(zoneId, slot),
          position: { x: local.x * cos - local.y * sin, y: local.x * sin + local.y * cos },
          rotationDeg: config.rotationDeg,
          size: { ...prototype.size },
          ...(zone.levelId ? { levelId: zone.levelId } : {}),
        };
        const footprint = facilityFootprintRing(facility);
        const clearance = config.insetM > 0
          ? facilityFootprintRing({ ...facility, size: { width: width + config.insetM * 2, depth: depth + config.insetM * 2 } })
          : footprint;
        if (facilityPlacementIssues(clearance, polygon).length || facilityPlacementIssues(footprint, plan.boundary).length) continue;
        const itemBounds = ringBounds(footprint)!;
        if (blockers.some(blocker => blocker.bounds
          && itemBounds.minX < blocker.bounds.maxX && itemBounds.maxX > blocker.bounds.minX
          && itemBounds.minY < blocker.bounds.maxY && itemBounds.maxY > blocker.bounds.minY
          && planRingsOverlap(footprint, blocker.ring))) continue;
        if (nodes.some(node => Math.hypot(node.position.x - facility.position.x, node.position.y - facility.position.y)
          < Math.hypot(width, depth) / 2 + 0.5)) continue;
        if (workers.some(worker => planPointInRing(worker.position, footprint))) continue;
        managed[slot] = facility;
        generated.push(facility);
        occupiedIds.add(id);
      }
    }
  }
  const next: SitePlanData = {
    ...plan,
    zones: plan.zones.map(item => item.id === zoneId ? { ...item, polygon } : item),
    facilities: [...fixed, ...generated],
  };
  const nextRule: SmartZoneRule = {
    ...rule, managed, prototypeIdentity: identity,
    ...(excluded.size ? { excludedSlots: [...excluded].slice(0, SMART_ZONE_MAX_CANDIDATES) } : {}),
  };
  return { plan: next, rule: nextRule, stats: statsFor(next, zoneId, polygon, managed, limited) };
}
