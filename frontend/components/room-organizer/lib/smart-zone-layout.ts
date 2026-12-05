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
import { parseRecipeRuleLink, type RecipeRuleLink } from './event-recipes/recipe-instance';
import { RECIPE_SLOT_PATTERN, recipeAllocationKey } from './event-recipes/types';

/** `recipe` 不是网格排布：它的件由 `computeRecipeZoneLayout` 按配方生成，这里只认身份与解析。 */
export type SmartZonePattern = 'seating' | 'banquet' | 'booths' | 'recipe';
const SMART_ZONE_PATTERNS: readonly string[] = ['seating', 'banquet', 'booths', 'recipe'];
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
  prototype: PlanFacility;
  /** Last automatic geometry, keyed by stable row/block/column slots. */
  managed: Record<string, PlanFacility>;
  /** Last selected prototype, distinct from per-instance model overrides. */
  prototypeIdentity?: string;
  /** Deleted or manually taken-over slots must not silently reappear. */
  excludedSlots?: string[];
  /** 配方规则才有：活动 + 配方 + 参数快照。网格规则的 `prototype` 对配方路径没用。 */
  recipe?: RecipeRuleLink;
}
export type SmartZoneState = Record<string, SmartZoneRule>;
export interface SmartZoneStats {
  /** Total associated facilities, including manually preserved ones. */
  count: number;
  preserved: number;
  outside: number;
  limited: boolean;
}

export const SMART_ZONE_MAX_ITEMS = 500;
export const SMART_ZONE_MAX_CANDIDATES = 4000;
const EPSILON = 1e-7;
const SLOT_PATTERN = /^r\d+:[lrs]:\d+$/;
const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function defaultSmartZoneConfig(pattern: SmartZonePattern): SmartZoneConfig {
  const spacing = pattern === 'recipe'
    ? { gapM: 0, rowGapM: 0, aisleM: 0, insetM: 0 }
    : pattern === 'seating'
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
  if (!record(value) || !SMART_ZONE_PATTERNS.includes(String(value.pattern))) return false;
  for (const key of ['gapM', 'rowGapM', 'aisleM', 'insetM'] as const) {
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] < 0 || value[key] > 20) return false;
  }
  return typeof value.rotationDeg === 'number' && Number.isFinite(value.rotationDeg)
    && Math.abs(value.rotationDeg) <= 360;
}

const allocationKey = (zoneId: string, slot: string): string => `smart:v1:${zoneId}:${slot}`;
/** 槽名与归属键按 pattern 分派：配方件用 `recipe:v1` 前缀，网格件保持 `smart:v1`。 */
const slotPatternFor = (pattern: SmartZonePattern): RegExp =>
  pattern === 'recipe' ? RECIPE_SLOT_PATTERN : SLOT_PATTERN;
const allocationKeyFor = (pattern: SmartZonePattern, zoneId: string, slot: string): string =>
  pattern === 'recipe' ? recipeAllocationKey(zoneId, slot) : allocationKey(zoneId, slot);
const prototypeIdentity = (prototype: PlanFacility): string => JSON.stringify([
  prototype.id, prototype.templateId, prototype.sourceAssetId ?? '', prototype.modelOverride ?? '',
  prototype.shape ?? '', prototype.finish ?? '',
]);

/** Corrupt local metadata never prevents the physical plan from opening. */
export function parseSmartZoneState(value: unknown, plan?: SitePlanData): SmartZoneState {
  const result: SmartZoneState = {};
  if (!record(value)) return result;
  const zoneIds = plan ? new Set(plan.zones.map(zone => zone.id)) : null;
  for (const [zoneId, candidate] of Object.entries(value).slice(0, 200)) {
    if (!UUID_PATTERN.test(zoneId) || zoneIds && !zoneIds.has(zoneId) || !record(candidate)) continue;
    if (!validConfig(candidate.config) || !record(candidate.managed)) continue;
    const pattern = candidate.config.pattern;
    const slotPattern = slotPatternFor(pattern);
    const recipe = pattern === 'recipe' ? parseRecipeRuleLink(candidate.recipe) : undefined;
    if (pattern === 'recipe' && !recipe) continue;
    const prototype = planFacilitySchema.safeParse(candidate.prototype);
    if (!prototype.success) continue;
    if (candidate.prototypeIdentity !== undefined && (typeof candidate.prototypeIdentity !== 'string'
      || candidate.prototypeIdentity.length > 1024)) continue;
    const entries = Object.entries(candidate.managed);
    if (entries.length > SMART_ZONE_MAX_ITEMS) continue;
    const managed: Record<string, PlanFacility> = {};
    const seen = new Set<string>();
    let valid = true;
    for (const [slot, raw] of entries) {
      const facility = planFacilitySchema.safeParse(raw);
      if (!slotPattern.test(slot) || !facility.success || facility.data.zoneId !== zoneId
        || facility.data.allocationKey !== allocationKeyFor(pattern, zoneId, slot) || seen.has(facility.data.id)) {
        valid = false;
        break;
      }
      seen.add(facility.data.id);
      managed[slot] = facility.data;
    }
    if (!valid) continue;
    const excluded = candidate.excludedSlots;
    if (excluded !== undefined && (!Array.isArray(excluded) || excluded.length > SMART_ZONE_MAX_CANDIDATES
      || !excluded.every(slot => typeof slot === 'string' && slotPattern.test(slot)))) continue;
    result[zoneId] = {
      config: { ...candidate.config }, prototype: prototype.data, managed,
      ...(typeof candidate.prototypeIdentity === 'string' ? { prototypeIdentity: candidate.prototypeIdentity } : {}),
      ...(excluded === undefined ? {} : { excludedSlots: [...new Set(excluded as string[])] }),
      ...(recipe ? { recipe } : {}),
    };
  }
  return result;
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

function statsFor(plan: SitePlanData, zoneId: string, polygon: PlanPoint[], managed: Record<string, PlanFacility>, limited: boolean): SmartZoneStats {
  const items = plan.facilities.filter(item => item.zoneId === zoneId);
  const ids = new Set(Object.values(managed).map(item => item.id));
  return {
    count: items.length,
    preserved: items.filter(item => !ids.has(item.id)).length,
    outside: items.filter(item => facilityPlacementIssues(facilityFootprintRing(item), polygon).length > 0).length,
    limited,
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
  const valid = validConfig(rule.config) && planFacilitySchema.safeParse(rule.prototype).success
    && polygon.every(point => Number.isFinite(point.x) && Number.isFinite(point.y) && Math.abs(point.x) <= 5000 && Math.abs(point.y) <= 5000)
    && checkZoneRing(polygon).ok;
  if (!zone || !valid) return { plan, rule, stats: statsFor(plan, zoneId, zone?.polygon ?? [], rule.managed, false) };
  // 配方规则不在这里重排：它的件由 `computeRecipeZoneLayout` 按配方生成，
  // 走网格逻辑会把配方件当「不属于本规则」推平成空分区。
  if (rule.config.pattern === 'recipe') {
    return { plan, rule, stats: statsFor(plan, zoneId, polygon, rule.managed, false) };
  }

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
