/**
 * #36 C1 触点编排：用户在地图上手画/校正闭合并提交的场地红线，回写本机 manual 记忆。
 *
 * `plan.boundary` 是锚点坐标系下的 ENU 米制环（x 东、y 北），而地点轮廓缓存
 * （`rememberManualPlaceShape`）收 GCJ-02 经纬度环；这里用既有 `enuToLngLat`
 * 逆投影逐点换算，再走同一条可信几何守卫。换算留在 lib 纯层，组件只提交快照。
 *
 * 不回写的情形：名字不足 2 字、缺锚点、边界不足 3 点、坏顶点过滤后不足 3 点——
 * 一律返回 null，不写缓存。
 */

import { enuToLngLat } from './outdoor-plan-canvas';
import { rememberManualPlaceShape, type PlaceArea } from './place-area';

export interface ManualVenueMemoryInput {
  /** 当前选中的场地名（搜索钉标签 / 候选地名）；不足 2 字不回写。 */
  name?: string | null | undefined;
  /** plan.anchor（GCJ-02），作 ENU 原点与缓存键的 near。 */
  anchor?: { lng: number; lat: number } | null | undefined;
  /** plan.boundary：ENU 米制环。 */
  boundary: readonly { x: number; y: number }[];
}

export function rememberManualVenueShape(input: ManualVenueMemoryInput): PlaceArea | null {
  const name = (input.name ?? '').trim();
  if (name.length < 2) return null;
  const anchor = input.anchor;
  if (!anchor || !Number.isFinite(anchor.lng) || !Number.isFinite(anchor.lat)) return null;

  const boundary = input.boundary;
  if (!Array.isArray(boundary) || boundary.length < 3) return null;

  const polygon: [number, number][] = [];
  for (const p of boundary) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const geo = enuToLngLat(p.x, p.y, anchor.lng, anchor.lat);
    polygon.push([geo.lng, geo.lat]);
  }
  if (polygon.length < 3) return null;

  return rememberManualPlaceShape(name, anchor, polygon);
}
