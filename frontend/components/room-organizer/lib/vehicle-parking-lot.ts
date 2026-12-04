/**
 * 车辆真实停放（2026-12-04，用户纠正「车不是沿着分区围一圈」）：
 *
 * 两种口径，都不再沿多边形绕圈：
 * 1. `edgeStalls`：**贴边停车**——沿选中的一条边停一排，车头朝这条边的内侧，
 *    首尾按边距留空；边可以是红线的一段，也可以是分区的任意一条边。
 * 2. `parkingLotStalls`：**停车场强排**——给定一块停车场分区，按「停车带」填满：
 *    一排车位（车头朝内）+ 车道 + 一排车位（车头朝内），如此往复；
 *    落在分区外、或压到边距的车位直接不放，不做半个车位硬塞。
 *
 * 纯数据、不 import three/react/canvas；落库与提示由调用方负责。
 */

import type { PlanPoint } from '../../../../supabase/functions/_shared/site-plan';
import { normalizeRotationDeg } from './facility-run-layout';

export interface StallSize {
  /** 车位宽（沿排布轴），米。小型车 2.5、大巴 3.0。 */
  widthM: number;
  /** 车位深（垂直于排布轴，车头方向），米。小型车 5.3、大巴 12。 */
  depthM: number;
}

export interface ParkingStall {
  position: PlanPoint;
  /** 车头朝向（plan 数学角，0 = 向东、逆时针为正）。 */
  rotationDeg: number;
}

const EPS = 1e-9;

const rad = (deg: number) => (deg * Math.PI) / 180;
const rotate = (p: PlanPoint, deg: number): PlanPoint => {
  const t = rad(deg);
  const c = Math.cos(t);
  const s = Math.sin(t);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};

/** 射线法：点是否在环内（含边界附近按容差算内）。 */
export function pointInRing(pt: PlanPoint, ring: readonly PlanPoint[], toleranceM = 1e-6): boolean {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return false;
    const intersects = (a.y > pt.y) !== (b.y > pt.y)
      && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y + EPS) + a.x;
    if (intersects) inside = !inside;
  }
  if (inside) return true;
  // 落点基本压在边上时也算在内，避免"贴着红线摆一格就全被丢掉"。
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 < EPS ? 0 : Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2));
    if (Math.hypot(pt.x - (a.x + dx * t), pt.y - (a.y + dy * t)) <= toleranceM) return true;
  }
  return false;
}

/** 点到环边的最短距离（米）：用于边距判断。 */
export function distanceToRingM(pt: PlanPoint, ring: readonly PlanPoint[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 < EPS ? 0 : Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2));
    best = Math.min(best, Math.hypot(pt.x - (a.x + dx * t), pt.y - (a.y + dy * t)));
  }
  return best;
}

/** 环的最长边方向（度）：作为强排默认的排向，跟场地走向一致最省地方。 */
export function longestEdgeAngleDeg(ring: readonly PlanPoint[]): number {
  let best = { len: 0, angle: 0 };
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > best.len) {
      best = { len, angle: normalizeRotationDeg((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) };
    }
  }
  return best.angle;
}

/**
 * 贴边停车：沿 from→to 这条边摆一排车，车头朝 area（内侧参考点）那一侧。
 * `stall.depthM` 决定这一排往里占多深，`marginM` 是车头/车尾离边的余量。
 * 长度不够一辆车时返回空数组。
 */
export function edgeStalls(
  from: PlanPoint,
  to: PlanPoint,
  area: readonly PlanPoint[],
  stall: StallSize,
  marginM = 0.3,
): ParkingStall[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < stall.widthM || stall.widthM <= 0 || stall.depthM <= 0) return [];

  const ux = dx / len;
  const uy = dy / len;
  // 边的法向：取指向 area 内部的那一侧。
  const sample = area.find(pt => Number.isFinite(pt.x)) ?? { x: 0, y: 0 };
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  let nx = -uy;
  let ny = ux;
  const toward = (idx: number): number => {
    const probe = { x: mid.x + nx * idx, y: mid.y + ny * idx };
    if (area.length >= 3) return pointInRing(probe, area) ? 1 : -1;
    // 没有可判定的区域时，退回"朝参考点"的方向。
    return (sample.x - mid.x) * nx + (sample.y - mid.y) * ny >= 0 ? 1 : -1;
  };
  const sign = toward(0.5);
  if (sign < 0) {
    nx = -nx;
    ny = -ny;
  }
  const headingDeg = normalizeRotationDeg((Math.atan2(ny, nx) * 180) / Math.PI);

  const usable = len - marginM * 2;
  const count = Math.floor((usable + EPS) / stall.widthM);
  if (count < 1) return [];
  const span = count * stall.widthM;
  const start = (len - span) / 2; // 两端余量均分
  const offset = stall.depthM / 2 + marginM;

  const out: ParkingStall[] = [];
  // 停一整排的前提：每辆车的四个角都在区域里；有一条角出界就整排不摆。
  const hw = stall.widthM / 2;
  const hd = stall.depthM / 2;
  const fitsInArea = (center: PlanPoint): boolean => {
    if (area.length < 3) return true;
    const corners = [
      { x: center.x - ux * hw - nx * hd, y: center.y - uy * hw - ny * hd },
      { x: center.x + ux * hw - nx * hd, y: center.y + uy * hw - ny * hd },
      { x: center.x + ux * hw + nx * hd, y: center.y + uy * hw + ny * hd },
      { x: center.x - ux * hw + nx * hd, y: center.y - uy * hw + ny * hd },
    ];
    return corners.every(corner => pointInRing(corner, area));
  };
  for (let i = 0; i < count; i += 1) {
    const along = start + (i + 0.5) * stall.widthM;
    const base = { x: from.x + ux * along, y: from.y + uy * along };
    const position = { x: base.x + nx * offset, y: base.y + ny * offset };
    if (!fitsInArea(position)) return [];
    out.push({ position, rotationDeg: headingDeg });
  }
  return out;
}

export interface ParkingLotOptions {
  stall: StallSize;
  /** 车道宽（米）：小型车 6.0、大巴 12.0。 */
  aisleM: number;
  /** 排向（度）；缺省取区域最长边。 */
  angleDeg?: number;
  /** 车位离区域边的最小余量（米）。 */
  marginM?: number;
  /** 上限，防脏数据把画布打爆。 */
  maxStalls?: number;
}

export interface ParkingLotResult {
  stalls: ParkingStall[];
  /** 实际排了几条停车带（一条带 = 两排车位夹一条车道）。 */
  bands: number;
  /** 排向（度），调用方提示用。 */
  angleDeg: number;
  /** 因压在区域外 / 余量不足被丢掉的位置数。 */
  dropped: number;
}

/** 强排上限：与车辆契约 200 台同量级。 */
export const PARKING_LOT_MAX_STALLS = 200;

/**
 * 停车场强排：把区域按「两排车位 + 一条车道」的停车带铺满。
 * 排向缺省取区域最长边；车位必须整车落在区域里、且与边保持 marginM，
 * 放不下的位置丢弃并计数，不挪到区域外凑数。
 */
export function parkingLotStalls(
  area: readonly PlanPoint[],
  options: ParkingLotOptions,
): ParkingLotResult {
  const { stall, aisleM } = options;
  const margin = Math.max(0, options.marginM ?? 0.3);
  const maxStalls = Math.max(1, Math.floor(options.maxStalls ?? PARKING_LOT_MAX_STALLS));
  const angleDeg = normalizeRotationDeg(options.angleDeg ?? longestEdgeAngleDeg(area));
  const result: ParkingLotResult = { stalls: [], bands: 0, angleDeg, dropped: 0 };
  if (!Array.isArray(area) || area.length < 3) return result;
  if (!(stall.widthM > 0) || !(stall.depthM > 0) || !(aisleM >= 0)) return result;
  if (!area.every(pt => Number.isFinite(pt.x) && Number.isFinite(pt.y))) return result;

  // 转到"排向为 x 轴"的坐标系里做网格，最后转回来。
  const local = area.map(pt => rotate(pt, -angleDeg));
  const xs = local.map(pt => pt.x);
  const ys = local.map(pt => pt.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const bandDepth = stall.depthM * 2 + aisleM;
  const usableHeight = maxY - minY - margin * 2;
  const bandCount = Math.max(0, Math.floor((usableHeight + EPS) / bandDepth));
  if (bandCount === 0) return result;

  const halfWidth = stall.depthM / 2;
  const stallCorners = (cx: number, cy: number): PlanPoint[] => {
    const hw = stall.widthM / 2;
    const hd = stall.depthM / 2;
    return [
      { x: cx - hw, y: cy - hd }, { x: cx + hw, y: cy - hd },
      { x: cx + hw, y: cy + hd }, { x: cx - hw, y: cy + hd },
    ];
  };
  const fits = (corners: readonly PlanPoint[]): boolean =>
    corners.every(pt => pointInRing(pt, local) && distanceToRingM(pt, local) >= margin - EPS);

  const perRow = Math.max(1, Math.floor((maxX - minX - margin * 2 + EPS) / stall.widthM));
  const rowSpan = perRow * stall.widthM;
  const startX = minX + (maxX - minX - rowSpan) / 2;

  for (let band = 0; band < bandCount; band += 1) {
    const bandY0 = minY + margin + band * bandDepth;
    // 两排：下排车头朝 +y（朝车道），上排车头朝 −y（也朝车道）。
    const rows: { cy: number; headingDeg: number }[] = [
      { cy: bandY0 + halfWidth, headingDeg: angleDeg + 90 },
      { cy: bandY0 + stall.depthM + aisleM + halfWidth, headingDeg: angleDeg - 90 },
    ];
    let placedInBand = 0;
    for (const row of rows) {
      for (let i = 0; i < perRow; i += 1) {
        if (result.stalls.length >= maxStalls) return result;
        const cx = startX + (i + 0.5) * stall.widthM;
        const corners = stallCorners(cx, row.cy);
        if (!fits(corners)) {
          result.dropped += 1;
          continue;
        }
        const center = rotate({ x: cx, y: row.cy }, angleDeg);
        result.stalls.push({ position: center, rotationDeg: normalizeRotationDeg(row.headingDeg) });
        placedInBand += 1;
      }
    }
    if (placedInBand > 0) result.bands += 1;
  }
  return result;
}
