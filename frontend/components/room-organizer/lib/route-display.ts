import type { PlanPoint, PlanRoute } from '../../../../supabase/functions/_shared/site-plan';

/** Only explicit road purpose is a road; legacy routes retain their analysis semantics. */
export type DisplayRoute = Pick<PlanRoute, 'points' | 'widthM' | 'kind' | 'purpose'>;

export const ROAD_SURFACE_COLORS = {
  pedestrian: '#d8d0be',
  vehicle: '#a8adb0',
  service: '#c4baa4',
} as const;

export function isDesignRoad(route: { purpose?: 'road' | 'flow' | undefined }): boolean {
  return route.purpose === 'road';
}

/** Butt-ended segment footprints, matching outdoorCorridorStrips collision geometry. */
export function roadSurfaceRings(route: DisplayRoute): PlanPoint[][] {
  const widthM = route.widthM;
  if (!isDesignRoad(route) || typeof widthM !== 'number' || !Number.isFinite(widthM) || widthM <= 0) return [];
  const rings: PlanPoint[][] = [];
  for (let i = 1; i < route.points.length; i += 1) {
    const a = route.points[i - 1]!;
    const b = route.points[i]!;
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length <= 1e-8) continue;
    const dx = -(b.y - a.y) / length * widthM / 2;
    const dy = (b.x - a.x) / length * widthM / 2;
    rings.push([
      { x: a.x + dx, y: a.y + dy }, { x: b.x + dx, y: b.y + dy },
      { x: b.x - dx, y: b.y - dy }, { x: a.x - dx, y: a.y - dy },
    ]);
  }
  return rings;
}
