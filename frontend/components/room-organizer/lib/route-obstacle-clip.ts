/**
 * 主通道与已排设施：沿到场端保留，遇到第一个设施就停。
 *
 * 2026-12-05 活动分区配方（R4）：配方先把分区排满真实设施，主通道再按真实路网生成时，
 * 原样穿过摊位会让整份提案被「新路线全宽占地穿越现有设施」拦下。道路应当在障碍前结束
 * （到场段仍然保留），而不是把摊位删掉或缩窄路宽蒙混过去。
 */
import type { PlanFacility, PlanPoint, PlanRoute } from '../../../../supabase/functions/_shared/site-plan';
import { facilityFootprintRing } from './site-plan-facilities';
import { isGroundCoverFacility } from './plan-facility-overlap';
import { planPointInRing } from './site-plan-editing';

/** 采样步长（米）：设施占地最小边 0.5 m，0.25 m 不会从中间穿过去。 */
const SAMPLE_M = 0.25;

function ringContains(ring: readonly PlanPoint[], point: PlanPoint): boolean {
  return planPointInRing(point, ring as PlanPoint[]);
}

function distance(a: PlanPoint, b: PlanPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function pointAt(a: PlanPoint, b: PlanPoint, t: number): PlanPoint {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** 从 keepStart 端往另一端走，返回到第一个设施前的折线；一点都走不出去时返回 null。 */
function walkUntilObstacle(points: readonly PlanPoint[], obstacles: readonly PlanPoint[][], keepStart: boolean): PlanPoint[] | null {
  const path = keepStart ? [...points] : [...points].reverse();
  const output: PlanPoint[] = [path[0]!];
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const length = distance(a, b);
    const steps = Math.max(1, Math.ceil(length / SAMPLE_M));
    let blockedAt: number | null = null;
    for (let step = 1; step <= steps; step += 1) {
      const sample = pointAt(a, b, step / steps);
      if (obstacles.some(ring => ringContains(ring, sample))) { blockedAt = (step - 1) / steps; break; }
    }
    if (blockedAt === null) { output.push(b); continue; }
    if (blockedAt > 0) output.push(pointAt(a, b, blockedAt));
    return output.length >= 2 ? output : null;
  }
  return output.length >= 2 ? output : null;
}

/**
 * 把一条主通道裁到第一个非贴地设施之前。保留「到场端」——离边界更远的那一端；
 * 两端的远近相同（都在界内）时保留起点。裁完短于最短长度就返回 null（不画一条没意义的短线）。
 */
export function clipRouteAtFacilities(
  route: PlanRoute,
  facilities: readonly PlanFacility[],
  boundary: readonly PlanPoint[],
  minLengthM = 2,
): PlanRoute | null {
  const obstacles = facilities.filter(item => !isGroundCoverFacility(item)).map(facilityFootprintRing);
  if (!obstacles.length || route.points.length < 2) return route;
  const start = route.points[0]!;
  const end = route.points[route.points.length - 1]!;
  const outside = (point: PlanPoint): number => boundary.length >= 3 && !ringContains(boundary, point) ? 1 : 0;
  // 到场端优先：先在界外的那一端；两端同样在界内时保留起点。
  const keepStart = outside(start) > outside(end) || (outside(start) === outside(end));
  const kept = walkUntilObstacle(route.points, obstacles, keepStart);
  if (!kept) return null;
  const length = kept.slice(1).reduce((sum, point, index) => sum + distance(kept[index]!, point), 0);
  if (length < minLengthM) return null;
  return { ...route, points: keepStart ? kept : kept.reverse() };
}
