/**
 * 选址地图的周边点位（充电 / 停车 / 地铁）。
 *
 * 2026-12-05 用户对照高德示例提出：充电、停车这些点位对活动选址同样重要
 * （车怎么停、电车怎么补能、人从哪个地铁口来）。这里只放类型表与结果解析，
 * 真正的 nearby 检索由 `AMap.PlaceSearch.searchNearBy` 在面板里发起。
 */

export type NearbyKind = 'charging' | 'parking' | 'subway' | 'bus' | 'toilet';

export interface NearbyKindSpec {
  value: NearbyKind;
  label: string;
  keyword: string;
  color: string;
}

export const NEARBY_KINDS: readonly NearbyKindSpec[] = [
  { value: 'charging', label: '充电', keyword: '充电桩', color: '#16a34a' },
  { value: 'parking', label: '停车', keyword: '停车场', color: '#2563eb' },
  { value: 'subway', label: '地铁', keyword: '地铁站', color: '#d97706' },
  { value: 'bus', label: '公交', keyword: '公交站', color: '#7c3aed' },
  { value: 'toilet', label: '卫生间', keyword: '公共厕所', color: '#0891b2' },
];

/** 以当前地图中心为圆心的检索半径（米）。 */
export const NEARBY_RADIUS_M = 1500;

export interface NearbyPoi {
  id: string;
  name: string;
  lng: number;
  lat: number;
}

export function nearbyKindOf(value: NearbyKind): NearbyKindSpec {
  return NEARBY_KINDS.find(kind => kind.value === value) ?? NEARBY_KINDS[0]!;
}

type RawPoi = {
  id?: string;
  name?: string;
  location?: { lng?: number | string; lat?: number | string };
};

/**
 * 高德 poiList → 干净的点位。坐标缺失/重复的点直接丢掉：
 * 没有坐标的点画不出来，重复点会在同一位置叠出好几枚标记。
 */
export function parseNearbyPois(result: unknown): NearbyPoi[] {
  const pois = (result as { poiList?: { pois?: RawPoi[] } } | null)?.poiList?.pois;
  if (!Array.isArray(pois)) return [];
  const seen = new Set<string>();
  const points: NearbyPoi[] = [];
  for (const poi of pois) {
    const rawLng = poi?.location?.lng;
    const rawLat = poi?.location?.lat;
    // `Number('')` 是 0，空串必须先挡掉，否则会画到几内亚湾。
    if (rawLng == null || rawLat == null) continue;
    if (typeof rawLng === 'string' && !rawLng.trim()) continue;
    if (typeof rawLat === 'string' && !rawLat.trim()) continue;
    const lng = Number(rawLng);
    const lat = Number(rawLat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (lng === 0 && lat === 0) continue;
    const id = String(poi?.id ?? `${lng},${lat}`);
    if (seen.has(id)) continue;
    seen.add(id);
    points.push({ id, name: poi?.name ?? '', lng, lat });
  }
  return points;
}

/** 一句话回执：周边 1.5 km 内 12 个充电点 / 没找到充电点。 */
export function nearbyStatusText(kind: NearbyKind, count: number): string {
  const { label } = nearbyKindOf(kind);
  const km = NEARBY_RADIUS_M / 1000;
  return count > 0 ? `周边 ${km} km 内 ${count} 个${label}点` : `周边 ${km} km 内没找到${label}点`;
}
