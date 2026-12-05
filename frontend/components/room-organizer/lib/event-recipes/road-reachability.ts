/**
 * 2026-12-05 C5：道路可达验算（入口依据 → 路网 → 分区接口）。
 *
 * 旧口径（event-layout 的 connected）只判「区界与道路缓冲带相交」：碰到一条路就算接通。
 * 它不问这条路是不是声明过的实体道路（purpose='road'），不问能不能从入口走到，
 * 更不问接口有没有被物料封住。这里按三步做几何检查，并把「依据不足」与「几何断开」分开。
 *
 * 本模块只做几何可达，不代表消防 / 无障碍 / 车行合规；mixed 载体仍算人车共用。
 */
import type { PlanNode, PlanPoint, PlanRoute, PlanZone, SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { outdoorCorridorStrips } from '../outdoor-event-logic';
import { planPointInRing } from '../site-plan-editing';
import { facilityFootprintRing } from '../site-plan-facilities';

export type RoadAccessStatus = 'connected' | 'disconnected' | 'unknown-basis';

/** 分区与道路的接口：哪条路、落在分区哪一侧、有没有被物料封住。 */
export interface RoadInterface {
  routeId: string;
  routeName: string;
  side: 'front' | 'back';
  /** 声明的廊道宽度（m）；未声明宽度时为 null。 */
  widthM: number | null;
  blocked: boolean;
  /** 被挡时列出占道的物件名。 */
  blockers: string[];
  /** 接口中点。 */
  at: PlanPoint;
}

export interface RoadAccessResult {
  zoneId: string;
  zoneName: string;
  status: RoadAccessStatus;
  reason: string;
  /** 走通这条路径的入口节点；没有可信入口时为 null。 */
  entryNodeId: string | null;
  /** 接到这个分区的实体道路。 */
  routeIds: string[];
  interfaces: RoadInterface[];
}

/** 路线端点相距在此范围内算同一路网里的接点；过宽的容差会把断开的路接上，不允许。 */
export const ROAD_JOIN_TOLERANCE_M = 0.5;

function levelOf(item: { levelId?: string | undefined }): string {
  return item.levelId ?? '';
}

function distance(a: PlanPoint, b: PlanPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 可信入口：核对过来源的出入口节点。未核对 / 没有验证标记的节点不升级成依据。 */
export function isTrustedEntrance(node: PlanNode): boolean {
  if (node.kind !== 'entry' && node.kind !== 'both') return false;
  return node.verification === 'user-confirmed' || node.verification === 'map-evidenced';
}

function cross(ox: number, oy: number, ax: number, ay: number, bx: number, by: number): number {
  return (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
}

function segmentsIntersect(a: PlanPoint, b: PlanPoint, c: PlanPoint, d: PlanPoint): boolean {
  const d1 = cross(a.x, a.y, b.x, b.y, c.x, c.y);
  const d2 = cross(a.x, a.y, b.x, b.y, d.x, d.y);
  const d3 = cross(c.x, c.y, d.x, d.y, a.x, a.y);
  const d4 = cross(c.x, c.y, d.x, d.y, b.x, b.y);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    Math.min(px, qx) - 1e-9 <= rx && rx <= Math.max(px, qx) + 1e-9 &&
    Math.min(py, qy) - 1e-9 <= ry && ry <= Math.max(py, qy) + 1e-9;
  if (Math.abs(d1) < 1e-9 && on(a.x, a.y, b.x, b.y, c.x, c.y)) return true;
  if (Math.abs(d2) < 1e-9 && on(a.x, a.y, b.x, b.y, d.x, d.y)) return true;
  if (Math.abs(d3) < 1e-9 && on(c.x, c.y, d.x, d.y, a.x, a.y)) return true;
  if (Math.abs(d4) < 1e-9 && on(c.x, c.y, d.x, d.y, b.x, b.y)) return true;
  return false;
}

/** 这条线段是否碰到这个环（进了环、或者穿过环的边）。 */
function segmentTouchesRing(a: PlanPoint, b: PlanPoint, ring: readonly PlanPoint[]): boolean {
  if (planPointInRing(a, ring) || planPointInRing(b, ring)) return true;
  for (let i = 0; i < ring.length; i += 1) {
    if (segmentsIntersect(a, b, ring[i]!, ring[(i + 1) % ring.length]!)) return true;
  }
  return false;
}

function centroidOf(ring: readonly PlanPoint[]): PlanPoint {
  let x = 0;
  let y = 0;
  for (const point of ring) { x += point.x; y += point.y; }
  return { x: x / Math.max(1, ring.length), y: y / Math.max(1, ring.length) };
}

/** 端点是否在容差内接到一起。 */
function endpointsTouch(a: PlanPoint, b: PlanPoint): boolean {
  return distance(a, b) <= ROAD_JOIN_TOLERANCE_M;
}

function routeEndpoints(route: PlanRoute): PlanPoint[] {
  return [route.points[0]!, route.points[route.points.length - 1]!];
}

/**
 * 实体道路的路网：两条路共用端点节点，或端点几何相接，才算同一条路网。
 * 只有 purpose='road' 的路线参与；旧动线（purpose 缺省 / 'flow'）不升级成建成道路。
 */
export function buildRoadNetwork(routes: readonly PlanRoute[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  for (const route of routes) {
    if (!adj.has(route.id)) adj.set(route.id, new Set());
  }
  for (let i = 0; i < routes.length; i += 1) {
    for (let j = i + 1; j < routes.length; j += 1) {
      const a = routes[i]!;
      const b = routes[j]!;
      const sharedNode = [a.startNodeId, a.endNodeId].some(id => id && (id === b.startNodeId || id === b.endNodeId));
      const joined = sharedNode || routeEndpoints(a).some(pa => routeEndpoints(b).some(pb => endpointsTouch(pa, pb)));
      if (!joined) continue;
      adj.get(a.id)!.add(b.id);
      adj.get(b.id)!.add(a.id);
    }
  }
  return adj;
}

/** 从可信入口出发能走到哪些路（只走实体道路网络）。 */
export function reachableRoads(routes: readonly PlanRoute[], nodes: readonly PlanNode[]): Map<string, string> {
  const trusted = nodes.filter(isTrustedEntrance);
  const adj = buildRoadNetwork(routes);
  const reached = new Map<string, string>();
  const queue: string[] = [];
  for (const route of routes) {
    const ends = routeEndpoints(route);
    for (const node of trusted) {
      const linked = (route.startNodeId === node.id || route.endNodeId === node.id)
        || ends.some(point => distance(point, node.position) <= ROAD_JOIN_TOLERANCE_M);
      if (!linked) continue;
      if (!reached.has(route.id)) { reached.set(route.id, node.id); queue.push(route.id); }
    }
  }
  while (queue.length) {
    const current = queue.shift()!;
    for (const next of adj.get(current) ?? []) {
      if (reached.has(next)) continue;
      reached.set(next, reached.get(current)!);
      queue.push(next);
    }
  }
  return reached;
}

function blockersOnSegment(plan: SitePlanData, route: PlanRoute, a: PlanPoint, b: PlanPoint): string[] {
  const width = route.widthM ?? 3;
  const strips = outdoorCorridorStrips([a, b], width);
  const names: string[] = [];
  for (const facility of plan.facilities) {
    const ring = facilityFootprintRing(facility);
    for (const strip of strips) {
      let hit = false;
      for (const point of strip) { if (planPointInRing(point, ring)) { hit = true; break; } }
      if (!hit) {
        for (let i = 0; i < strip.length && !hit; i += 1) {
          for (let j = 0; j < ring.length && !hit; j += 1) {
            if (segmentsIntersect(strip[i]!, strip[(i + 1) % strip.length]!, ring[j]!, ring[(j + 1) % ring.length]!)) hit = true;
          }
        }
      }
      if (hit) { names.push(facility.name); break; }
    }
  }
  return names;
}

/**
 * 一个分区到实体道路的可达检查。
 * status='unknown-basis' 表示依据不足（没有声明过的实体道路 / 没有核对过的入口 / 本层没有道路）；
 * 'disconnected' 表示做了几何检查但不通（不在同一路网、接口被封住、不同层）。
 */
export function checkZoneRoadAccess(plan: SitePlanData, zone: PlanZone): RoadAccessResult {
  const base = { zoneId: zone.id, zoneName: zone.name, entryNodeId: null as string | null, routeIds: [] as string[], interfaces: [] as RoadInterface[] };
  const roads = (plan.routes ?? []).filter(route => route.purpose === 'road');
  if (!roads.length) {
    return { ...base, status: 'unknown-basis', reason: '方案里没有声明为实体道路（purpose=road）的路线，动线不能当建成道路。' };
  }
  const trusted = (plan.nodes ?? []).filter(isTrustedEntrance);
  if (!trusted.length) {
    return { ...base, status: 'unknown-basis', reason: '没有核对过来源的入口节点，无法判断这个分区是否真的接到路网。' };
  }
  const sameLevel = roads.filter(route => levelOf(route) === levelOf(zone));
  if (!sameLevel.length) {
    return { ...base, status: 'disconnected', reason: '同层没有实体道路；不同层的路不算接到这个分区。' };
  }
  const reached = reachableRoads(sameLevel, plan.nodes ?? []);
  const centre = centroidOf(zone.polygon);
  const frontDeg = zone.recipe?.frontDeg ?? 0;
  const front = { x: Math.cos(frontDeg * Math.PI / 180), y: Math.sin(frontDeg * Math.PI / 180) };
  const interfaces: RoadInterface[] = [];
  for (const route of sameLevel) {
    for (let i = 1; i < route.points.length; i += 1) {
      const a = route.points[i - 1]!;
      const b = route.points[i]!;
      if (!segmentTouchesRing(a, b, zone.polygon)) continue;
      const blockers = blockersOnSegment(plan, route, a, b);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const dot = (mid.x - centre.x) * front.x + (mid.y - centre.y) * front.y;
      interfaces.push({
        routeId: route.id,
        routeName: route.name,
        side: dot >= 0 ? 'front' : 'back',
        widthM: route.widthM ?? null,
        blocked: blockers.length > 0,
        blockers: Array.from(new Set(blockers)),
        at: mid,
      });
    }
  }
  if (!interfaces.length) {
    return { ...base, status: 'disconnected', reason: '分区没有接到任何实体道路。', interfaces: [] };
  }
  const usable = interfaces.filter(item => !item.blocked && reached.has(item.routeId));
  if (usable.length) {
    const first = usable[0]!;
    return {
      ...base,
      status: 'connected',
      reason: '入口到分区接口的路走通了。',
      entryNodeId: reached.get(first.routeId) ?? null,
      routeIds: Array.from(new Set(interfaces.map(item => item.routeId))),
      interfaces,
    };
  }
  const allBlocked = interfaces.every(item => item.blocked);
  if (allBlocked) {
    return { ...base, status: 'disconnected', reason: '接口被物料封住，道路没有真正接到分区。', routeIds: Array.from(new Set(interfaces.map(item => item.routeId))), interfaces };
  }
  return {
    ...base,
    status: 'disconnected',
    reason: '入口与该分区之间的道路不连通（不在同一路网）。',
    routeIds: Array.from(new Set(interfaces.map(item => item.routeId))),
    interfaces,
  };
}

/** 给报告用的缺口句：没有条件时不返回 null。 */
export function roadAccessGap(result: RoadAccessResult): string | null {
  if (result.status === 'connected') return null;
  if (result.status === 'unknown-basis') return `${result.zoneName}：道路可达依据不足——${result.reason}`;
  return `${result.zoneName}：尚未接通实体道路——${result.reason}`;
}
