import { PLANNING_ZONE_COLORS } from "@/lib/outdoor-plan-tokens";
import {
  planRingAreaM2, planRouteLengthM, type PlanPoint, type PlanRoute, type SitePlanData,
} from "../../../../supabase/functions/_shared/site-plan";
import { entityLevelId, filterPlanByLevel } from "./plan-levels";
import { routeDisplayColor } from "./route-carrier-color";

export type DesignPlanPreview = {
  boundary: PlanPoint[];
  scope: PlanPoint[];
  routeObstacles?: readonly PlanPoint[][];
  zones: Array<{
    id: string; name: string; points: PlanPoint[]; color: string; areaM2: number; facilityCount: number;
  }>;
  routes: Array<{
    id: string; name: string; points: PlanPoint[]; color: string; kind: PlanRoute["kind"]; lengthM: number;
  }>;
  nodes: Array<{ id: string; position: PlanPoint; name: string; verified: boolean }>;
};

export function buildDesignPlanPreview(plan: SitePlanData, routeObstacles?: readonly PlanPoint[][]): DesignPlanPreview | null {
  if (!plan.zones.length) return null;
  const level = entityLevelId(plan, plan.zones[0]!);
  // Independent plans must not get drawn on top of each other as if they shared one layout.
  if (plan.zones.some((zone) => entityLevelId(plan, zone) !== level)) return null;
  const { zones, facilities, routes, nodes } = filterPlanByLevel(plan, level);
  const counts = new Map<string, number>();
  for (const { zoneId } of facilities) {
    if (zoneId) counts.set(zoneId, (counts.get(zoneId) ?? 0) + 1);
  }
  return {
    boundary: plan.boundary,
    scope: plan.designScope ?? [],
    ...(routeObstacles?.length && plan.boundary.length >= 3 ? { routeObstacles } : {}),
    zones: zones.map(({ id, name, polygon, semantic, color }) => ({
      id, name, points: polygon,
      color: color ?? PLANNING_ZONE_COLORS[semantic],
      areaM2: planRingAreaM2(polygon),
      facilityCount: counts.get(id) ?? 0,
    })),
    routes: routes.map((route) => ({
      id: route.id, name: route.name, points: route.points, kind: route.kind,
      color: routeDisplayColor(route), lengthM: planRouteLengthM(route.points),
    })),
    nodes: nodes.map(({ id, position, name, verification }) => ({
      id, position, name, verified: verification === "user-confirmed",
    })),
  };
}

export const DESIGN_PREVIEW_WIDTH = 320;
export const DESIGN_PREVIEW_HEIGHT = 174;

/** Fit both candidates together so the boundary and scale do not jump when switching A/B. */
export function designPreviewProjection(plans: readonly DesignPlanPreview[]) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  function include(point: PlanPoint) {
    west = Math.min(west, point.x);
    east = Math.max(east, point.x);
    south = Math.min(south, point.y);
    north = Math.max(north, point.y);
  }
  for (const plan of plans) {
    plan.boundary.forEach(include);
    plan.scope.forEach(include);
    plan.zones.forEach(({ points }) => points.forEach(include));
    plan.routes.forEach(({ points }) => points.forEach(include));
    plan.nodes.forEach(({ position }) => include(position));
  }
  if (!Number.isFinite(west)) return null;
  const padding = 16;
  const scale = Math.min(
    (DESIGN_PREVIEW_WIDTH - 2 * padding) / Math.max(east - west, 1),
    (DESIGN_PREVIEW_HEIGHT - 2 * padding) / Math.max(north - south, 1),
  );
  const midX = (west + east) / 2;
  const midY = (north + south) / 2;
  return (point: PlanPoint): PlanPoint => ({
    x: DESIGN_PREVIEW_WIDTH / 2 + (point.x - midX) * scale,
    y: DESIGN_PREVIEW_HEIGHT / 2 - (point.y - midY) * scale,
  });
}
