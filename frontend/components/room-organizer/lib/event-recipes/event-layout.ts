/** Activities and existing zones use the same real-component recipe executor. */
import { routeCarrier, type PlanPoint, type PlanZone, type SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { outdoorCorridorStrips } from '../outdoor-event-logic';
import { createRecipeZoneRule, withRecipeZoneRules } from '../smart-zone-layout';
import { facilityFootprintRing } from '../site-plan-facilities';
import { planRingsOverlap } from '../site-plan-editing';
import { buildRecipeRoads, connectRecipeZones } from '../recipe-road-layout';
import { activityById, detectActivity, normalizeExclusions } from './activities';
import { resolveParams } from './formulas';
import { fillZone, recipeFacilityId } from './layout/fill';
import { largestInteriorRects, localBasis, rectArea, rectRing, ringCenter, type LocalRect } from './layout/geometry';
import { findZoneRecipeByName, loadRecipeCatalog, zoneRecipeById } from './registry';
import { buildSiteFrame, normDeg } from './site-frame';
import type { ActivityCondition, ActivityRecipeDef, ActivityZoneRequirement, CatalogResolution, EventLayoutInput, EventLayoutReport, EventLayoutResult, RecipeBinding, ZoneRecipeDef, ZoneReport } from './types';

interface Demand {
  key: string;
  name: string;
  recipe: ZoneRecipeDef;
  requirement: ActivityZoneRequirement;
  weight: number;
  target: number | undefined;
}

function conditionMatches(condition: ActivityCondition, text: string, params: Record<string, number>): boolean {
  return !!condition.keywords?.some(word => text.toLowerCase().includes(word.toLowerCase()))
    || !!(condition.paramAtLeast && (params[condition.paramAtLeast.key] ?? 0) >= condition.paramAtLeast.min)
    || !!condition.anyOf?.some(child => conditionMatches(child, text, params));
}

function activityOf(input: EventLayoutInput): ActivityRecipeDef | null {
  return (input.activity.id ? activityById(input.activity.id) : undefined)
    ?? detectActivity(input.activity.rawText ?? input.activity.label ?? '') ?? null;
}

function emptyReport(input: EventLayoutInput, activity: ActivityRecipeDef | null): EventLayoutReport {
  const target = input.activity.params?.guests;
  return { activityId: activity?.id ?? null, activityVersion: activity?.version ?? null, zones: [], roads: [], crossings: [], assumptions: [], gaps: [], excluded: normalizeExclusions(input.excluded), capacity: { target: target && Number.isFinite(target) ? target : null, actual: 0 } };
}

/** Resolve only known purposes. Unknown requests remain explicit gaps rather than generic empty rectangles. */
function demandsOf(input: EventLayoutInput, activity: ActivityRecipeDef | null, report: EventLayoutReport): Demand[] {
  const params = activity ? resolveParams(activity.params, input.activity.params) : input.activity.params ?? {};
  const text = input.activity.rawText ?? '';
  let requirements: ActivityZoneRequirement[];
  if (input.zoneRequests?.length) {
    requirements = input.zoneRequests.flatMap((request, index) => {
      let recipe = request.recipe ? zoneRecipeById(request.recipe) : findZoneRecipeByName(request.name);
      if (!request.recipe && request.purpose === 'audience' && recipe?.purpose !== 'audience') recipe = zoneRecipeById(/坐席|座椅|椅排/.test(request.name) ? 'zone-seated' : 'zone-standing');
      if (!request.recipe && request.purpose === 'performance' && recipe?.purpose !== 'performance') recipe = zoneRecipeById('zone-stage');
      if (!recipe) { report.gaps.push(`未找到「${request.name}」的分区配方，请选择或创建配方。`); return []; }
      return [{ key: `request-${index}`, recipe: recipe.id, label: request.name, requirement: 'required' as const, role: 'core' as const }];
    });
  } else {
    requirements = activity?.zones.filter(requirement => requirement.requirement === 'required'
      || !!requirement.when && conditionMatches(requirement.when, text, params)
      || text.includes(requirement.label ?? zoneRecipeById(requirement.recipe)?.label ?? '\u0000')) ?? [];
  }
  const output: Demand[] = [];
  for (const requirement of requirements) {
    const recipe = zoneRecipeById(requirement.recipe);
    if (!recipe) { report.gaps.push(`缺少分区配方 ${requirement.recipe}`); continue; }
    const name = requirement.label ?? recipe.label;
    if (report.excluded.some(key => key === requirement.key || key === recipe.id || name.includes(key))) continue;
    const count = typeof requirement.count === 'number' ? requirement.count : requirement.count ? params[requirement.count.param] ?? 1 : 1;
    const boundedCount = Math.min(32, Math.max(0, Math.floor(count)));
    if (count > boundedCount) report.gaps.push(`${name}请求 ${count} 个实例，单次最多生成 ${boundedCount} 个。`);
    const target = requirement.capacityShare && params.guests > 0 ? Math.ceil(params.guests * requirement.capacityShare) : undefined;
    const weight = Math.max(recipe.area.minM2, target ? target * (recipe.area.m2PerPerson ?? 1) : recipe.area.minM2 * (requirement.role === 'core' ? 3 : 1));
    for (let index = 0; index < boundedCount; index++) output.push({ key: `${requirement.key}-${index}`, name: boundedCount > 1 ? `${name} ${index + 1}` : name, recipe, requirement, target, weight });
  }
  return output;
}

/** Split one free rectangle while preserving an actual circulation gap. */
function allocate(pool: LocalRect[], desiredArea: number, minSide: number, gutter: number): LocalRect | null {
  const candidates = pool.map((rect, index) => ({ rect, index, area: rectArea(rect) }))
    .filter(({ rect }) => rect.x1 - rect.x0 >= minSide && rect.y1 - rect.y0 >= minSide)
    .sort((a, b) => b.area - a.area);
  const best = candidates[0];
  if (!best) return null;
  pool.splice(best.index, 1);
  const rect = best.rect;
  const width = rect.x1 - rect.x0;
  const depth = rect.y1 - rect.y0;
  const axis = width > depth ? 'x' : 'y';
  const short = axis === 'x' ? depth : width;
  const long = axis === 'x' ? width : depth;
  const span = Math.max(minSide, Math.min(long, desiredArea / short));
  if (long - span - gutter < minSide) return rect;
  if (axis === 'x') {
    pool.push({ ...rect, x0: rect.x0 + span + gutter });
    return { ...rect, x1: rect.x0 + span };
  }
  pool.push({ ...rect, y0: rect.y0 + span + gutter });
  return { ...rect, y1: rect.y0 + span };
}

function bindingsFor(demand: Demand, input: EventLayoutInput): RecipeBinding {
  const params: Record<string, number> = {};
  const activityParams = input.activity.params ?? {};
  if (activityParams.exhibitors && demand.requirement.recipe === 'zone-booths') params.count = activityParams.exhibitors;
  if (activityParams.seats && demand.requirement.recipe === 'zone-seated') params.count = activityParams.seats;
  return { id: demand.recipe.id, version: demand.recipe.version, params, seed: Math.max(0, Math.min(0x7fffffff, Math.floor(input.seed ?? 0))), ...(demand.requirement.variant ? { variant: demand.requirement.variant } : {}) };
}

function connected(zone: PlanZone, plan: SitePlanData): boolean {
  return plan.routes.some(route => route.purpose === 'road' && outdoorCorridorStrips(route.points, (route.widthM ?? 1) + 1).some(strip => planRingsOverlap(zone.polygon, strip)));
}

function crossing(a: PlanPoint, b: PlanPoint, c: PlanPoint, d: PlanPoint): PlanPoint | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const ex = d.x - c.x;
  const ey = d.y - c.y;
  const determinant = dx * ey - dy * ex;
  if (Math.abs(determinant) < 1e-9) return null;
  const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / determinant;
  const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / determinant;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + t * dx, y: a.y + t * dy } : null;
}

function updateRoadReport(report: EventLayoutReport, plan: SitePlanData): void {
  report.roads = plan.routes.filter(route => route.purpose === 'road').map(route => {
    const lengthM = route.points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - route.points[index]!.x, point.y - route.points[index]!.y), 0);
    return { routeId: route.id, name: route.name, kind: route.kind, carrier: routeCarrier(route), widthM: route.widthM ?? 1, lengthM, areaM2: lengthM * (route.widthM ?? 1) };
  });
  const walking = plan.routes.filter(route => routeCarrier(route) === 'walk');
  const vehicles = plan.routes.filter(route => ['vehicle', 'mixed'].includes(routeCarrier(route)));
  const seen = new Set<string>();
  for (const pedestrian of walking) for (const other of vehicles) {
    for (let i = 1; i < pedestrian.points.length; i++) for (let j = 1; j < other.points.length; j++) {
      const point = crossing(pedestrian.points[i - 1]!, pedestrian.points[i]!, other.points[j - 1]!, other.points[j]!);
      if (!point) continue;
      const key = `${pedestrian.id}:${other.id}:${point.x.toFixed(3)}:${point.y.toFixed(3)}`;
      if (!seen.has(key)) { seen.add(key); report.crossings.push({ ...point, pedestrian: pedestrian.id, other: other.id }); }
    }
  }
  if (report.crossings.length) report.gaps.push(`有 ${report.crossings.length} 处人车路线交叉，尚未核对时段分离或现场管控。`);
}

function fillOne(plan: SitePlanData, zone: PlanZone, recipe: ZoneRecipeDef, binding: RecipeBinding, input: EventLayoutInput, catalog: CatalogResolution, report: EventLayoutReport, frontDeg: number, target?: number) {
  const remaining = Math.max(0, (input.limits?.maxFacilities ?? 1500) - plan.facilities.filter(facility => facility.zoneId !== zone.id).length);
  const output = (input.fillZone ?? fillZone)(recipe, binding, { plan, zone, polygon: zone.polygon, frontDeg: normDeg(frontDeg), catalog, ...(zone.recipe ? { previous: zone.recipe.managed, ...(zone.recipe.excludedSlots ? { excludedSlots: zone.recipe.excludedSlots } : {}) } : {}), ...(input.hardBlocks ? { obstacles: input.hardBlocks } : {}), fixed: plan.facilities.filter(facility => facility.zoneId !== zone.id), ...(input.noPaving !== undefined ? { noPaving: input.noPaving } : {}), ...(target !== undefined ? { targetCapacity: target } : {}), limits: { maxFacilities: remaining } });
  const access = connected(zone, plan) ? 'connected' : 'unconnected';
  const entry: ZoneReport = { ...output.report, access };
  if (access === 'unconnected') {
    entry.gaps = [...entry.gaps, '尚未建立与实际通路的连接。'];
    if (entry.completion === 'complete') entry.completion = 'partial';
  }
  report.zones.push(entry);
  report.gaps.push(...entry.gaps.map(gap => `${zone.name}：${gap}`));
  const present = new Set(plan.facilities.map(item => item.id));
  const removed = Object.entries(zone.recipe?.managed ?? {}).filter(([, item]) => !present.has(item.id)).map(([slot]) => slot);
  const excluded = [...new Set([...(zone.recipe?.excludedSlots ?? []), ...removed])];
  const rule = createRecipeZoneRule(binding, output.managed, normDeg(frontDeg), excluded);
  const next = { ...plan, facilities: [...plan.facilities.filter(facility => facility.zoneId !== zone.id), ...output.facilities] };
  return { plan: withRecipeZoneRules(next, { [zone.id]: rule }), rule };
}

/** Generate known activity requirements without deleting any existing entity. */
export async function buildEventLayout(input: EventLayoutInput): Promise<EventLayoutResult> {
  const activity = activityOf(input);
  const report = emptyReport(input, activity);
  const frame = buildSiteFrame(input.plan);
  report.assumptions.push(...frame.assumptions);
  const demands = demandsOf(input, activity, report);
  if (!demands.length) {
    if (!report.gaps.length) report.gaps.push('请指定活动类型或需要添加的分区。');
    return { plan: input.plan, rules: {}, report };
  }
  const roadResult = input.zoneOnly ? { routes: [], gaps: [] } : buildRecipeRoads({ plan: input.plan, frame, activity, seed: input.seed ?? 0, ...(input.hardBlocks ? { hardBlocks: input.hardBlocks } : {}) });
  report.gaps.push(...roadResult.gaps);
  const roadPlan = { ...input.plan, routes: [...input.plan.routes, ...roadResult.routes] };
  const basis = localBasis(frame.frontDeg, ringCenter(frame.boundary));
  const blockers = [
    ...(input.hardBlocks ?? []),
    ...input.plan.zones.map(zone => zone.polygon),
    ...input.plan.facilities.map(facilityFootprintRing),
    ...roadPlan.routes.flatMap(route => outdoorCorridorStrips(route.points, (route.widthM ?? 1) + 1)),
  ];
  const pool = largestInteriorRects(basis, frame.boundary, blockers, { insetM: frame.marginM, maxRects: 20, minSideM: 2, minAreaM2: 8, cellM: 0.5 });
  let plan = roadPlan;
  const rules: EventLayoutResult['rules'] = {};
  const catalog = input.zoneOnly ? null : await loadRecipeCatalog();
  const placements: Array<{ zone: PlanZone; demand: Demand }> = [];
  const pending = [...demands].sort((a, b) => b.weight - a.weight);
  while (pending.length) {
    const demand = pending.shift()!;
    const availableArea = pool.reduce((sum, rect) => sum + rectArea(rect), 0);
    const weight = demand.weight + pending.reduce((sum, other) => sum + other.weight, 0);
    const area = Math.max(demand.recipe.area.minM2, availableArea * demand.weight / weight);
    const rect = allocate(pool, area, demand.recipe.minSideM, Math.max(0.6, frame.gutterM));
    if (!rect || rectArea(rect) < demand.recipe.area.minM2) {
      report.gaps.push(`${demand.name}：可用空间不足，尚未生成；需要至少 ${demand.recipe.area.minM2} ㎡及 ${demand.recipe.minSideM} m 边长。`);
      continue;
    }
    const id = recipeFacilityId(`event-${activity?.id ?? 'custom'}-${input.seed ?? 0}`, demand.key);
    if (plan.zones.some(zone => zone.id === id)) { report.gaps.push(`${demand.name}：该实例已经存在，请修改现有分区。`); continue; }
    const zone: PlanZone = { id, name: demand.name, semantic: demand.recipe.semantic, purpose: demand.recipe.purpose, polygon: rectRing(basis, rect), notes: '', ...(plan.zones[0]?.levelId ? { levelId: plan.zones[0].levelId } : {}) };
    plan = { ...plan, zones: [...plan.zones, zone] };
    placements.push({ zone, demand });
  }
  if (catalog) {
    const connectors = connectRecipeZones(plan, placements.map(item => item.zone.id), frame);
    plan = { ...plan, routes: [...plan.routes, ...connectors.routes] };
    report.gaps.push(...connectors.gaps);
  }
  for (const { zone, demand } of placements) {
    if (!catalog) continue;
    const result = fillOne(plan, zone, demand.recipe, bindingsFor(demand, input), input, catalog, report, frame.frontDeg + 180, demand.target);
    plan = result.plan;
    rules[zone.id] = result.rule;
  }
  // A person's seat at a workshop and at a meal cannot both count toward event attendance.
  report.capacity.actual = Math.max(0, ...report.zones.filter(zone => /座|人/.test(zone.capacityLabel)).map(zone => zone.actual));
  updateRoadReport(report, plan);
  return { plan, rules, report };
}

/** Fill existing named zones without moving their boundaries or replacing unrelated objects. */
export async function fillExistingRecipeZones(input: EventLayoutInput): Promise<EventLayoutResult> {
  const activity = activityOf(input);
  const report = emptyReport(input, activity);
  const frame = buildSiteFrame(input.plan);
  report.assumptions.push(...frame.assumptions);
  const catalog = await loadRecipeCatalog();
  let plan = input.plan;
  const rules: EventLayoutResult['rules'] = {};
  for (const zone of input.plan.zones) {
    const request = input.zoneRequests?.find(candidate => candidate.name === zone.name);
    if (input.zoneRequests?.length && !request) continue;
    const recipe = request?.recipe ? zoneRecipeById(request.recipe) : zone.recipe ? zoneRecipeById(zone.recipe.id) : findZoneRecipeByName(zone.name);
    if (!recipe) { report.gaps.push(`${zone.name}：没有匹配的填充配方，保留原分区。`); continue; }
    if (zone.recipe && zone.recipe.version !== recipe.version) { report.gaps.push(`${zone.name}：配方版本不一致，原有实例保持不变；请先预览升级。`); continue; }
    const binding: RecipeBinding = zone.recipe ? { id: zone.recipe.id, version: zone.recipe.version, params: zone.recipe.params, seed: zone.recipe.seed, ...(zone.recipe.variant ? { variant: zone.recipe.variant } : {}) } : { id: recipe.id, version: recipe.version, params: {}, seed: input.seed ?? 0 };
    const result = fillOne(plan, zone, recipe, binding, input, catalog, report, zone.recipe?.frontDeg ?? frame.frontDeg + 180);
    plan = result.plan;
    rules[zone.id] = result.rule;
  }
  report.capacity.actual = Math.max(0, ...report.zones.filter(zone => /座|人/.test(zone.capacityLabel)).map(zone => zone.actual));
  updateRoadReport(report, plan);
  return { plan, rules, report };
}
