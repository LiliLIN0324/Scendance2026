/**
 * 方案比较基线（2026-12-05 参数化排布闭环 C1）。
 *
 * 问题：比较候选原先用「最初生成时的方案」算，却拿「开卡时的当前画布」当守卫。
 * 于是开卡前的手改在候选里不存在，采用后会把手改抹掉——用户改过的东西被静默回退。
 *
 * 口径：每一轮生成都记下「这一轮新建了哪些对象」（按 id 比对生成前后两份方案，精确归属，
 * 不按名字猜）。比较基线 = 当前画布 − 仍然原样的生成物。
 *   - 生成物没被动过 → 从基线摘掉，由规划器按同一份场地重新排（否则候选永远等于现状）；
 *   - 生成物被动过（挪了/改了尺寸/锁了/删了）或所在分区被拖过 → 那一区算用户接管，整区留在基线里。
 * 用户在生成之外加的物件一律留在基线里，不被候选删掉。
 *
 * 纯函数，不改任何方案；真源仍是 `SitePlanData`。
 */
import type { PlanFacility, PlanRoute, PlanZone, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

/** 这一轮生成新建的对象，以及它们生成时的样子。 */
export interface GeneratedObjects {
  facilityIds: string[];
  zoneIds: string[];
  routeIds: string[];
  facilities: PlanFacility[];
  zones: PlanZone[];
  routes: PlanRoute[];
}

const sameNumber = (a: number | undefined, b: number | undefined): boolean =>
  Math.abs((a ?? 0) - (b ?? 0)) < 1e-6;

/** 设施是否还停在生成时的样子（位置、朝向、尺寸、归属、锁定）。 */
export function facilityUntouched(now: PlanFacility, was: PlanFacility): boolean {
  return sameNumber(now.position?.x, was.position?.x)
    && sameNumber(now.position?.y, was.position?.y)
    && sameNumber(now.rotationDeg, was.rotationDeg)
    && sameNumber(now.size?.width, was.size?.width)
    && sameNumber(now.size?.depth, was.size?.depth)
    && (now.zoneId ?? '') === (was.zoneId ?? '')
    && Boolean(now.locked) === Boolean(was.locked);
}

/** 分区是否还停在生成时的样子（边界点与顶点顺序）。 */
export function zoneUntouched(now: PlanZone, was: PlanZone): boolean {
  if (now.polygon.length !== was.polygon.length) return false;
  return now.polygon.every((point, index) => {
    const other = was.polygon[index]!;
    return sameNumber(point.x, other.x) && sameNumber(point.y, other.y);
  });
}

/** 路线是否还停在生成时的样子（走向点、宽度、名称）。 */
export function routeUntouched(now: PlanRoute, was: PlanRoute): boolean {
  if (now.points.length !== was.points.length) return false;
  if (!sameNumber(now.widthM, was.widthM) || now.name !== was.name) return false;
  return now.points.every((point, index) => {
    const other = was.points[index]!;
    return sameNumber(point.x, other.x) && sameNumber(point.y, other.y);
  });
}

/**
 * 生成前后的 id 差集 = 这一轮新建的对象。
 * 只有新建的算生成物：本来就有的东西不归这一轮管，比较时必须原样保留。
 */
export function generatedObjects(before: SitePlanData, after: SitePlanData): GeneratedObjects {
  const beforeFacilityIds = new Set(before.facilities.map((item) => item.id));
  const beforeZoneIds = new Set(before.zones.map((zone) => zone.id));
  const beforeRouteIds = new Set(before.routes.map((route) => route.id));
  const facilities = after.facilities.filter((item) => !beforeFacilityIds.has(item.id));
  const zones = after.zones.filter((zone) => !beforeZoneIds.has(zone.id));
  const routes = after.routes.filter((route) => !beforeRouteIds.has(route.id));
  return {
    facilityIds: facilities.map((item) => item.id),
    zoneIds: zones.map((zone) => zone.id),
    routeIds: routes.map((route) => route.id),
    facilities,
    zones,
    routes,
  };
}

export interface DesignBaselineResult {
  /** 比较用的基线方案：当前画布去掉仍原样的生成物。 */
  baseline: SitePlanData;
  /** 用户接管过的分区 id（这些区整区保留在基线里）。 */
  takenOverZoneIds: string[];
  /** 用户删掉的生成物 id（不再出现在基线里，也不再被当成目标数量的一部分）。 */
  deletedGeneratedIds: string[];
}

/**
 * 比较基线：当前画布 − 仍原样的生成物。
 * 生成物被挪过/改过/锁过/删过 → 所在分区整区保留；分区被拖过 → 保留该分区与其内物件。
 */
export function designCompareBaseline(current: SitePlanData, generated: GeneratedObjects): DesignBaselineResult {
  const wasFacility = new Map(generated.facilities.map((item) => [item.id, item]));
  const wasZone = new Map(generated.zones.map((zone) => [zone.id, zone]));
  const wasRoute = new Map(generated.routes.map((route) => [route.id, route]));

  const takenOverZoneIds = new Set<string>();
  const deletedGeneratedIds: string[] = [];

  for (const id of generated.facilityIds) {
    const now = current.facilities.find((item) => item.id === id);
    const was = wasFacility.get(id);
    if (!now) {
      // 用户删掉了这一件：那一区由用户接管，不能让规划器把它补回来。
      deletedGeneratedIds.push(id);
      if (was?.zoneId) takenOverZoneIds.add(was.zoneId);
      continue;
    }
    if (was && !facilityUntouched(now, was) && now.zoneId) takenOverZoneIds.add(now.zoneId);
  }

  const droppedZoneIds = new Set<string>();
  for (const id of generated.zoneIds) {
    const now = current.zones.find((zone) => zone.id === id);
    const was = wasZone.get(id);
    if (!now) continue;
    if (takenOverZoneIds.has(id)) continue;
    if (was && !zoneUntouched(now, was)) {
      takenOverZoneIds.add(id);
      continue;
    }
    droppedZoneIds.add(id);
  }

  const droppedFacilityIds = new Set<string>();
  for (const id of generated.facilityIds) {
    const now = current.facilities.find((item) => item.id === id);
    if (!now) continue;
    const was = wasFacility.get(id);
    if (was && !facilityUntouched(now, was)) continue;      // 手改过的留下
    if (now.zoneId && !droppedZoneIds.has(now.zoneId)) continue; // 区还在就留下
    droppedFacilityIds.add(id);
  }

  const droppedRouteIds = new Set<string>();
  for (const id of generated.routeIds) {
    const now = current.routes.find((route) => route.id === id);
    const was = wasRoute.get(id);
    if (!now) continue;
    if (was && !routeUntouched(now, was)) continue;
    droppedRouteIds.add(id);
  }

  const baseline: SitePlanData = {
    ...current,
    zones: current.zones.filter((zone) => !droppedZoneIds.has(zone.id)),
    facilities: current.facilities.filter((item) => !droppedFacilityIds.has(item.id)),
    routes: current.routes.filter((route) => !droppedRouteIds.has(route.id)),
  };
  return { baseline, takenOverZoneIds: [...takenOverZoneIds], deletedGeneratedIds };
}
