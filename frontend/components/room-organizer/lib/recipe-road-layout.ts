/** Conservative design-road skeletons. No entrance is invented and every full-width segment is checked. */
import type { PlanPoint, PlanRoute, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import type { ActivityRecipeDef, ZoneRecipeDef } from './event-recipes/types';
import type { SiteEntrance, SiteFrame } from './event-recipes/site-frame';
import { recipeFacilityId } from './event-recipes/layout/fill';
import { facilityFootprintRing } from './site-plan-facilities';
import { planPointInRing, planRingsOverlap, planSegmentsCrossStrict } from './site-plan-editing';
import { roadSurfaceRings, type DisplayRoute } from './route-display';
import { isGroundCoverFacility } from './plan-facility-overlap';
import { entityLevelId } from './plan-levels';

export type RecipeRoad = PlanRoute & { purpose: 'road' };

/** 配方缺失时按的区内边界带宽度（米）——连接通路默认接到这里。 */
const DEFAULT_ZONE_INSET_M = 1.2;
export interface RecipeRoadInput {
  plan: SitePlanData;
  frame: SiteFrame;
  activity: ActivityRecipeDef | null;
  seed: number;
  hardBlocks?: PlanPoint[][];
  /** Design input, not a regulation or verified site width. Never narrowed silently to fit. */
  widthM?: number;
}

function distanceToSegment(point: PlanPoint, a: PlanPoint, b: PlanPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const squared = dx * dx + dy * dy;
  const t = squared ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / squared)) : 0;
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

function edgeInward(boundary: readonly PlanPoint[], entrance: SiteEntrance): PlanPoint | null {
  let closest = Infinity;
  let edge: { a: PlanPoint; b: PlanPoint } | null = null;
  let area = 0;
  for (let i = 0; i < boundary.length; i += 1) {
    const a = boundary[i]!;
    const b = boundary[(i + 1) % boundary.length]!;
    area += a.x * b.y - b.x * a.y;
    const distance = distanceToSegment(entrance.point, a, b);
    if (distance < closest) { closest = distance; edge = { a, b }; }
  }
  if (!edge || closest > 0.1) return null;
  const dx = edge.b.x - edge.a.x;
  const dy = edge.b.y - edge.a.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-8) return null;
  const sign = area >= 0 ? 1 : -1;
  return { x: -dy / length * sign, y: dx / length * sign };
}

/** Corners plus strict edge-crossing catches concave notches, unlike sampled centerline checks. */
export function roadCorridorFits(
  road: DisplayRoute,
  boundary: readonly PlanPoint[],
  obstacles: readonly (readonly PlanPoint[])[],
): boolean {
  const rings = roadSurfaceRings(road);
  if (!rings.length || boundary.length < 3) return false;
  return rings.every(ring => {
    if (ring.some(point => !planPointInRing(point, boundary))) return false;
    for (let i = 0; i < ring.length; i += 1) {
      for (let j = 0; j < boundary.length; j += 1) {
        if (planSegmentsCrossStrict(ring[i]!, ring[(i + 1) % ring.length]!, boundary[j]!, boundary[(j + 1) % boundary.length]!)) return false;
      }
    }
    return obstacles.every(obstacle => obstacle.length < 3 || !planRingsOverlap(ring, obstacle));
  });
}

function fromEntrance(
  entrance: SiteEntrance,
  kind: PlanRoute['kind'],
  input: RecipeRoadInput,
  obstacles: readonly (readonly PlanPoint[])[],
  internalCandidate = false,
): RecipeRoad | null {
  const { frame } = input;
  const inward = edgeInward(frame.boundary, entrance);
  if (!inward) return null;
  const roadSpec = input.activity?.roads.find(item => item.role === (kind === 'service' ? 'service' : 'main'));
  const widthM = input.widthM ?? roadSpec?.widthM ?? (kind === 'service' ? 4 : 3);
  if (!Number.isFinite(widthM) || widthM < 0.5 || widthM > 30) return null;
  const origin = internalCandidate
    ? { x: entrance.point.x + inward.x * widthM, y: entrance.point.y + inward.y * widthM }
    : entrance.point;
  const levelId = input.plan.nodes.find(node => node.id === entrance.nodeId)?.levelId
    ?? input.plan.zones[0]?.levelId ?? input.plan.facilities[0]?.levelId;
  const road: RecipeRoad = {
    id: recipeFacilityId('recipe-road', `${input.seed}:${kind}:${entrance.nodeId ?? entrance.name}`),
    purpose: 'road',
    kind,
    carrier: kind === 'service' ? 'mixed' : 'walk',
    name: internalCandidate ? '场内人行设计通路' : kind === 'service' ? '后勤设计通路' : '人行主通路',
    points: [origin, origin],
    widthM,
    oneWay: false,
    ...(!internalCandidate && entrance.nodeId ? { startNodeId: entrance.nodeId } : {}),
    ...(levelId ? { levelId } : {}),
    notes: internalCandidate ? '场内设计候选，尚未与现场入口接通；宽度为可调整设计输入。' : '设计候选：宽度为可调整设计输入，现场通行条件待核对。',
  };
  const span = Math.hypot(frame.bbox.e - frame.bbox.w, frame.bbox.n - frame.bbox.s);
  let longest = 0;
  // Up to 2,000 checks at 0.5 m steps; the first blocked section stops the road, never tunnels through it.
  const step = Math.max(0.5, span / 2000);
  for (let length = step; length <= span; length += step) {
    const end = { x: origin.x + inward.x * length, y: origin.y + inward.y * length };
    if (!roadCorridorFits({ ...road, points: [origin, end] }, frame.boundary, obstacles)) break;
    longest = length;
  }
  if (longest < widthM * 2) return null;
  // Leave an end circulation margin instead of terminating flush against the far boundary.
  const length = Math.max(widthM * 2, longest - widthM / 2);
  return { ...road, points: [{ ...origin }, { x: origin.x + inward.x * length, y: origin.y + inward.y * length }] };
}

/**
 * 横向支路：从主路中点向两侧延伸，给分区第二个接口。
 *
 * 活动配方的 roads 里写了「横向支路」，但之前只落地了入场主路——
 * 排在一列深处的分区（比如主路另一侧的第二列）要穿过别的分区才能接到路，只能记成未接通。
 */
function crossBranch(main: RecipeRoad, frame: SiteFrame, input: RecipeRoadInput, obstacles: readonly PlanPoint[][]): RecipeRoad | null {
  const spec = input.activity?.roads.find(item => item.role === 'secondary');
  if (!spec) return null;
  const widthM = spec.widthM;
  if (!Number.isFinite(widthM) || widthM < 0.5 || widthM > 30) return null;
  const a = main.points[0]!;
  const b = main.points[main.points.length - 1]!;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const span = Math.hypot(dx, dy);
  if (span < 1e-6) return null;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const px = -dy / span;
  const py = dx / span;
  const levelId = main.levelId;
  const road: RecipeRoad = {
    id: recipeFacilityId('recipe-road', `${input.seed}:cross:${main.id}`),
    purpose: 'road', kind: 'pedestrian', carrier: 'walk',
    name: '横向支路', points: [mid, mid], widthM, oneWay: false,
    ...(levelId ? { levelId } : {}),
    notes: '横向支路设计候选：宽度为可调整设计输入，现场通行条件待核对。',
  };
  const reach = (direction: number): PlanPoint | null => {
    const step = 0.5;
    const limit = Math.hypot(frame.bbox.e - frame.bbox.w, frame.bbox.n - frame.bbox.s);
    let longest = 0;
    for (let length = step; length <= limit; length += step) {
      const end = { x: mid.x + px * direction * length, y: mid.y + py * direction * length };
      if (!roadCorridorFits({ ...road, points: [mid, end] }, frame.boundary, obstacles)) break;
      longest = length;
    }
    return longest >= widthM ? { x: mid.x + px * direction * longest, y: mid.y + py * direction * longest } : null;
  };
  const left = reach(1);
  const right = reach(-1);
  if (!left && !right) return null;
  const points = left && right ? [left, mid, right] : left ? [left, mid] : [mid, right!];
  return { ...road, points };
}
/** Returns new candidate roads only. Caller merges with existing routes; existing geometry is never rewritten. */
export function buildRecipeRoads(input: RecipeRoadInput): { routes: RecipeRoad[]; gaps: string[] } {
  const { plan, frame } = input;
  const gaps: string[] = [];
  const obstacles = [...(input.hardBlocks ?? []), ...plan.facilities.filter(item => !isGroundCoverFacility(item)).map(facilityFootprintRing),
    ...plan.zones.filter(zone => zone.semantic === 'reserved' || zone.semantic === 'indoor').map(zone => zone.polygon)];
  const entrance = frame.entrances.find(item => item.evidence === 'confirmed' && !item.vehicle);
  const routes: RecipeRoad[] = [];
  if (!entrance) {
    gaps.push('缺少已确认的人行入口，场内设计通路尚未与现场入口接通。');
    const assumed = frame.entrances.find(item => !item.vehicle) ?? frame.entrances[0];
    const internal = assumed ? fromEntrance(assumed, 'pedestrian', input, obstacles, true) : null;
    if (internal) routes.push(internal);
  }
  else {
    const main = fromEntrance(entrance, 'pedestrian', input, obstacles);
    if (main) {
      routes.push(main);
      // 横向支路：分区排在主路另一侧时也要有接口，不然只能记成未接通。
      const cross = crossBranch(main, frame, input, obstacles);
      if (cross) routes.push(cross);
    } else gaps.push('人行入口处无法容纳完整宽度的主道路，需调整障碍或核对入口。');
  }
  const vehicleEntrance = frame.vehicleEntrances.find(item => item.evidence === 'confirmed' && item.nodeId !== entrance?.nodeId);
  if (vehicleEntrance) {
    const service = fromEntrance(vehicleEntrance, 'service', input, obstacles);
    if (service) {
      routes.push(service);
      if (routes.length > 1 && roadSurfaceRings(service).some(a => roadSurfaceRings(routes[0]!).some(b => planRingsOverlap(a, b)))) {
        gaps.push('人行与后勤设计通路有交叉，需确定分隔或错时安排。');
      }
      gaps.push('后勤通路仅核对平面宽度与障碍，车辆转弯、承载及现场许可未核对。');
    } else gaps.push('已确认后勤入口处无法布下完整宽度通路。');
  } else if (input.activity?.roads.some(item => item.role === 'service' && item.needsEvidence)) gaps.push('配方需要后勤入口依据，尚未生成后勤道路。');
  if (frame.entrances.filter(item => item.evidence === 'confirmed' && !item.vehicle).length > 1) gaps.push('其余人行入口与各分区接口仍需连接核对。');
  return { routes, gaps };
}

function projection(point: PlanPoint, a: PlanPoint, b: PlanPoint): PlanPoint {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2)) : 0;
  return { x: Math.round((a.x + t * dx) * 1e6) / 1e6 || 0, y: Math.round((a.y + t * dy) * 1e6) / 1e6 || 0 };
}

/** Connect only from the walking-road component rooted at a confirmed entrance. */
function connectedWalkingRoads(plan: SitePlanData): RecipeRoad[] {
  const candidates = plan.routes.filter((route): route is RecipeRoad =>
    route.purpose === 'road' && route.kind === 'pedestrian' && route.points.length >= 2 && (route.widthM ?? 0) > 0);
  const entrances = plan.nodes.filter(node => node.kind !== 'exit' && (node.verification === 'user-confirmed' || node.verification === 'map-evidenced'));
  const connected = candidates.filter(route => entrances.some(node => {
    const end = node.id === route.startNodeId ? route.points[0] : node.id === route.endNodeId ? route.points[route.points.length - 1] : undefined;
    return end && entityLevelId(plan, node) === entityLevelId(plan, route) && Math.hypot(end.x - node.position.x, end.y - node.position.y) <= (route.widthM ?? 0) / 2;
  }));
  const seen = new Set(connected.map(route => route.id));
  // Bounded by the count of stored routes; no recursive graph expansion.
  for (let pass = 0; pass < candidates.length; pass += 1) {
    let added = false;
    for (const candidate of candidates) {
      if (seen.has(candidate.id)) continue;
      const joined = connected.some(road => entityLevelId(plan, road) === entityLevelId(plan, candidate) && candidate.points.some(point => road.points.some((end, index) =>
        index > 0 && distanceToSegment(point, road.points[index - 1]!, end) <= ((road.widthM ?? 0) + (candidate.widthM ?? 0)) / 2)));
      if (joined) { connected.push(candidate); seen.add(candidate.id); added = true; }
    }
    if (!added) break;
  }
  return connected;
}

/** Straight, full-width branch candidates. An impossible connection stays an explicit gap instead of tunneling through a zone. */
export function connectRecipeZones(
  plan: SitePlanData,
  zoneIds: readonly string[],
  frame: SiteFrame,
  widthM = 1.8,
  recipes?: ReadonlyMap<string, ZoneRecipeDef>,
): { routes: RecipeRoad[]; gaps: string[] } {
  const routes: RecipeRoad[] = [];
  const gaps: string[] = [];
  let walkingRoads = connectedWalkingRoads(plan);
  if (!walkingRoads.length) {
    walkingRoads = plan.routes.filter((route): route is RecipeRoad => route.purpose === 'road' && route.kind === 'pedestrian' && route.points.length >= 2);
    if (walkingRoads.length) gaps.push('场内分区连接尚未接通已确认入口。');
  }
  if (!Number.isFinite(widthM) || widthM <= 0 || widthM > 30) return { routes, gaps: ['连接通路宽度无效。'] };
  for (const zoneId of zoneIds) {
    const zone = plan.zones.find(item => item.id === zoneId);
    if (!zone || zone.polygon.length < 3) continue;
    const sameLevel = (item: { levelId?: string | undefined }): boolean => entityLevelId(plan, item) === entityLevelId(plan, zone);
    const availableRoads = walkingRoads.filter(sameLevel);
    if (!availableRoads.length) { gaps.push(`「${zone.name}」没有连接已确认入口的人行道路。`); continue; }
    const obstacles = [...plan.zones.filter(item => item.id !== zone.id && sameLevel(item)).map(item => item.polygon), ...plan.facilities.filter(item => sameLevel(item) && !isGroundCoverFacility(item)).map(facilityFootprintRing)];
    const emptyRoad: RecipeRoad = {
      id: recipeZoneConnectorId(zone.id), purpose: 'road', kind: 'pedestrian', carrier: 'walk',
      name: `${zone.name.slice(0, 50)}连接通路`, points: [], widthM, oneWay: false,
      ...(zone.levelId ? { levelId: zone.levelId } : {}),
      notes: '分区连接设计候选：入口在区界，区内通路及现场宽度待核对。',
    };
    const candidates: { start: PlanPoint; end: PlanPoint; length: number; edge: number }[] = [];
    for (let edge = 0; edge < zone.polygon.length; edge += 1) {
      const a = zone.polygon[edge]!;
      const b = zone.polygon[(edge + 1) % zone.polygon.length]!;
      if (Math.hypot(b.x - a.x, b.y - a.y) < widthM) continue;
      const end = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      for (const road of availableRoads) for (let i = 1; i < road.points.length; i += 1) {
        const start = projection(end, road.points[i - 1]!, road.points[i]!);
        candidates.push({ start, end, length: Math.hypot(end.x - start.x, end.y - start.y), edge });
      }
    }
    candidates.sort((a, b) => a.length - b.length || a.end.x - b.end.x || a.end.y - b.end.y);
    let joined = false;
    for (const candidate of candidates) {
      // A boundary interface already on the connected centerline requires no extra zero-length route.
      if (candidate.length < 1e-6) { joined = true; break; }
      const variants: PlanPoint[][] = [
        [candidate.start, candidate.end],
        [candidate.start, { x: candidate.start.x, y: candidate.end.y }, candidate.end],
        [candidate.start, { x: candidate.end.x, y: candidate.start.y }, candidate.end],
      ];
      const normalize = (points: PlanPoint[]): PlanPoint[] => points
        .filter((point, index) => index === 0 || Math.hypot(point.x - points[index - 1]!.x, point.y - points[index - 1]!.y) > 1e-6);
      const fitting = (list: PlanPoint[][]): PlanPoint[] | undefined => list
        .map(normalize)
        .filter(points => points.length >= 2)
        .sort((a, b) => pathLength(a) - pathLength(b))
        .find(points => roadCorridorFits({ ...emptyRoad, points }, frame.boundary, obstacles));
      // 通路要接到区里的内部通道，不能只让中心线碰到区界（计划 §9）：
      // 先试「伸进区内边界带」的版本，再退回只到区界的版本并如实记账。
      const reach = reachIntoZone(zone, candidate.edge, recipes?.get(zone.id), widthM);
      const inbound = reach ? { x: candidate.end.x + reach.x, y: candidate.end.y + reach.y } : null;
      const extended = inbound ? variants.map(points => [...points, inbound]) : [];
      const path = fitting(extended) ?? fitting(variants);
      if (!path) continue;
      const reachesInside = inbound !== null && path.length > 0
        && Math.hypot(path[path.length - 1]!.x - candidate.end.x, path[path.length - 1]!.y - candidate.end.y) > 1e-6;
      const road: RecipeRoad = {
        ...emptyRoad,
        points: path,
        notes: reachesInside
          ? '分区连接设计候选：通路接到区内边界带，区内净宽与现场宽度待核对。'
          : '分区连接设计候选：入口在区界，区内通路及现场宽度待核对。',
      };
      routes.push(road);
      // Branches can serve another zone, but only after this connection is verified.
      walkingRoads.push(road);
      joined = true;
      if (!reachesInside) gaps.push(`「${zone.name}」连接通路只到区界，区内内部通道尚未接通。`);
      break;
    }
    if (!joined) gaps.push(`「${zone.name}」无法布下完整宽度的连接通路，需调整分区或障碍。`);
  }
  return { routes, gaps };
}

export function recipeZoneConnectorId(zoneId: string): string {
  return recipeFacilityId('recipe-zone-road', zoneId);
}

/** 环的有向面积（鞋带公式）：正 = 逆时针，内部在有向边的左手侧。 */
function ringShoelace(ring: readonly PlanPoint[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

/** 某条边指向环内部的单位法线；退化边返回 null。 */
function inwardNormal(ring: readonly PlanPoint[], edge: number): PlanPoint | null {
  const a = ring[edge % ring.length];
  const b = ring[(edge + 1) % ring.length];
  if (!a || !b) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return null;
  const sign = ringShoelace(ring) >= 0 ? 1 : -1;
  return { x: -dy / length * sign, y: dx / length * sign };
}

/** 通路要伸进区里多远：接到区内边界带（配方留的内缩边）为止，不越过区的另一侧。 */
function reachIntoZone(
  zone: { polygon: readonly PlanPoint[] },
  edge: number,
  recipe: ZoneRecipeDef | undefined,
  widthM: number,
): PlanPoint | null {
  const normal = inwardNormal(zone.polygon, edge);
  if (!normal) return null;
  const xs = zone.polygon.map(point => point.x);
  const ys = zone.polygon.map(point => point.y);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const minSide = Math.min(spanX, spanY);
  // 内缩边带（区内通道）就是通路该接到的深度；再按区尺寸封顶，别捅到邻区去。
  const inset = recipe?.layout.insetM ?? DEFAULT_ZONE_INSET_M;
  const reach = Math.min(Math.max(inset, widthM / 2 + 0.1), minSide * 0.4);
  if (reach <= 0) return null;
  return { x: normal.x * reach, y: normal.y * reach };
}

function pathLength(points: readonly PlanPoint[]): number {
  return points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index]!.x, point.y - points[index]!.y), 0);
}

/** Conservative dependency guard for local edits: a branch cannot move away from another road's endpoint or an access node. */
export function recipeRoadDependents(plan: SitePlanData, roadId: string): { routeIds: string[]; nodeIds: string[] } {
  const source = plan.routes.find(item => item.id === roadId);
  if (!source || source.purpose !== 'road') return { routeIds: [], nodeIds: [] };
  const rings = roadSurfaceRings(source);
  const onRoad = (point: PlanPoint): boolean => rings.some(ring => planPointInRing(point, ring));
  return {
    routeIds: plan.routes.filter(route => route.id !== roadId && entityLevelId(plan, route) === entityLevelId(plan, source) &&
      (route.points[0] && onRoad(route.points[0]) || route.points.length > 1 && onRoad(route.points[route.points.length - 1]!))).map(route => route.id),
    nodeIds: plan.nodes.filter(node => entityLevelId(plan, node) === entityLevelId(plan, source) && onRoad(node.position)).map(node => node.id),
  };
}
