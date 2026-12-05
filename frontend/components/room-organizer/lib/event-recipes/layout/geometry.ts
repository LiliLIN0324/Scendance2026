/**
 * 填充引擎的几何层（R2）：分区局部坐标系、核心矩形（最大内接矩形）、边距带、包络换算。
 *
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §8 第 5 步 / §13 R2「凹形不越界」。
 *
 * 口径：
 * - 局部坐标：原点 = 分区质心，+x = 正面的右侧，+y = 正面方向（接道路的一侧）。组合与排布都在这套坐标里算，
 *   最后换回 ENU；世界 rotationDeg = frontDeg − 90 + 局部旋转（0 = 正面朝 +y）。
 * - 核心矩形用栅格法求：把分区多边形按 0.25 m 栅格化（在局部坐标里，分区带旋转时矩形仍然贴着分区边），
 *   取「全部落在区内且避开障碍」的最大轴对齐矩形，最多取若干块——L 形 / 凹形分区因此能得到两块核心，
 *   而不是拿包围盒跨过凹口。结果偏保守（少算不到一格），宁可少摆一件，不让一件出界。
 * - 边距带：核心矩形边到分区边的距离。贴边的区域级组件（回收点、标识、洗手站）先落在这条带里，
 *   不占重复单元的位置；带子不够深时按「侵入深度」收缩单元区。
 * - 纯函数，不改入参。
 */

import { planPointInRing } from '../../site-plan-editing';
import { normDeg, unitAtDeg } from '../site-frame';
import type { PlanPoint } from '../../../../../../supabase/functions/_shared/site-plan';

export interface LocalPoint {
  x: number;
  y: number;
}

/** 局部坐标里的轴对齐矩形（x0 < x1，y0 < y1）。 */
export interface LocalRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 分区局部坐标 ↔ ENU。 */
export interface LocalBasis {
  readonly origin: PlanPoint;
  /** 局部 +x 在世界里的单位向量（正面方向顺时针转 90°）。 */
  readonly right: PlanPoint;
  /** 局部 +y 在世界里的单位向量 = 分区正面方向。 */
  readonly front: PlanPoint;
  toLocal(point: PlanPoint): LocalPoint;
  toWorld(point: LocalPoint): PlanPoint;
  /** 组合 / 单元里的一件转到世界：局部旋转 r（正面朝 +y 为 0）→ 世界 rotationDeg。 */
  worldRotation(localRotationDeg: number): number;
}

export function localBasis(frontDeg: number, origin: PlanPoint): LocalBasis {
  const front = unitAtDeg(frontDeg);
  const right = { x: front.y, y: -front.x };
  return {
    origin,
    right,
    front,
    toLocal(point) {
      const dx = point.x - origin.x;
      const dy = point.y - origin.y;
      return { x: dx * right.x + dy * right.y, y: dx * front.x + dy * front.y };
    },
    toWorld(point) {
      return roundWorld({
        x: origin.x + point.x * right.x + point.y * front.x,
        y: origin.y + point.x * right.y + point.y * front.y,
      });
    },
    worldRotation(localRotationDeg: number) {
      return normDeg(frontDeg - 90 + localRotationDeg);
    },
  };
}

/** 世界坐标留到毫米：同一局部点换算出的世界点逐位一致，撤销 / 重放才对得上。 */
export function roundWorld(point: PlanPoint): PlanPoint {
  return { x: Math.round(point.x * 1000) / 1000, y: Math.round(point.y * 1000) / 1000 };
}

export function ringCenter(ring: readonly PlanPoint[]): PlanPoint {
  let x = 0;
  let y = 0;
  for (const point of ring) {
    x += point.x;
    y += point.y;
  }
  return { x: x / ring.length, y: y / ring.length };
}

export function ringAreaM2(ring: readonly PlanPoint[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export function rectArea(rect: LocalRect): number {
  return Math.max(0, rect.x1 - rect.x0) * Math.max(0, rect.y1 - rect.y0);
}

export function rectCenter(rect: LocalRect): LocalPoint {
  return { x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2 };
}

/** 局部矩形 → 世界四角环。 */
export function rectRing(basis: LocalBasis, rect: LocalRect): PlanPoint[] {
  return [
    basis.toWorld({ x: rect.x0, y: rect.y0 }),
    basis.toWorld({ x: rect.x1, y: rect.y0 }),
    basis.toWorld({ x: rect.x1, y: rect.y1 }),
    basis.toWorld({ x: rect.x0, y: rect.y1 }),
  ];
}

/* ------------------------------- 边距带 ------------------------------- */

export type Edge = 'front' | 'back' | 'left' | 'right';
/** 核心矩形四条边各自的收缩量（米）：贴边组件的侵入深度、出餐面预留。 */
export type EdgeBands = Record<Edge, number>;

export const NO_BANDS: EdgeBands = { front: 0, back: 0, left: 0, right: 0 };

/** 核心矩形按四边收缩（收过头就并成一条线，面积记 0）。 */
export function shrinkRect(rect: LocalRect, bands: Partial<EdgeBands>): LocalRect {
  const x0 = rect.x0 + (bands.left ?? 0);
  const y0 = rect.y0 + (bands.back ?? 0);
  return { x0, y0, x1: Math.max(x0, rect.x1 - (bands.right ?? 0)), y1: Math.max(y0, rect.y1 - (bands.front ?? 0)) };
}

/** 两个局部矩形（含边）是否相交；空矩形（宽或高为 0）与谁都不相交。 */
export function rectsIntersect(a: LocalRect, b: LocalRect): boolean {
  if (a.x1 <= a.x0 || a.y1 <= a.y0 || b.x1 <= b.x0 || b.y1 <= b.y0) return false;
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;
}

export interface EdgeMargins {
  front: number;
  back: number;
  left: number;
  right: number;
}

/** 边距带量测的最大距离（米）：再宽的边距带也用不上。 */
const MARGIN_PROBE_MAX_M = 8;
const MARGIN_PROBE_STEP_M = 0.1;

/**
 * 核心矩形的四条边到分区边界的距离（米）：沿每条边取样，从矩形边向外步进到出界，取整条边上最近的一处。
 * 取样点在角上遇到凹口时距离会是 0——那一侧的边距带就当作没有。
 */
export function edgeMargins(basis: LocalBasis, zone: readonly PlanPoint[], rect: LocalRect): EdgeMargins {
  const measure = (start: LocalPoint, dir: LocalPoint): number => {
    let distance = 0;
    while (distance < MARGIN_PROBE_MAX_M) {
      const next = distance + MARGIN_PROBE_STEP_M;
      if (!planPointInRing(basis.toWorld({ x: start.x + dir.x * next, y: start.y + dir.y * next }), zone)) break;
      distance = next;
    }
    return distance;
  };
  const samples = (from: number, to: number): number[] => {
    const span = to - from;
    const count = Math.max(2, Math.ceil(span));
    return Array.from({ length: count + 1 }, (_, index) => from + (span * index) / count);
  };
  let front = Infinity;
  let back = Infinity;
  let left = Infinity;
  let right = Infinity;
  for (const x of samples(rect.x0, rect.x1)) {
    front = Math.min(front, measure({ x, y: rect.y1 }, { x: 0, y: 1 }));
    back = Math.min(back, measure({ x, y: rect.y0 }, { x: 0, y: -1 }));
  }
  for (const y of samples(rect.y0, rect.y1)) {
    left = Math.min(left, measure({ x: rect.x0, y }, { x: -1, y: 0 }));
    right = Math.min(right, measure({ x: rect.x1, y }, { x: 1, y: 0 }));
  }
  return { front, back, left, right };
}

/* ------------------------------- 核心矩形 ------------------------------- */

export interface InteriorRectOptions {
  /** 栅格边长（米）；缺省 0.25。场地太大时自动放大，单元格总数有上限。 */
  cellM?: number;
  /** 最多取几块核心矩形；缺省 3。 */
  maxRects?: number;
  /** 比它小的核心矩形不要；缺省 1 ㎡。 */
  minAreaM2?: number;
  /** 核心矩形的最短边；缺省 0.5 m。 */
  minSideM?: number;
  /** 从分区边向内留的距离（米）：内缩通道；缺省 0。 */
  insetM?: number;
}

/** 单元格数量上限：再大就把栅格放大一档，别让一个几公顷的广场拖垮编辑器。 */
const MAX_CELLS = 240_000;

/**
 * 分区多边形里的核心矩形（最大内接的轴对齐矩形，按局部坐标朝向），面积大的在前。
 *
 * `blockers` 是已经外扩过净距的禁区环（世界坐标：固定设施、锁定件、水面）。栅格单元的四个角加中心
 * 都在分区（再往里 insetM）之内、且不落在任何禁区里，才算可用。
 */
export function largestInteriorRects(
  basis: LocalBasis,
  zone: readonly PlanPoint[],
  blockers: readonly PlanPoint[][] = [],
  options: InteriorRectOptions = {},
): LocalRect[] {
  if (zone.length < 3) return [];
  const localZone = zone.map(point => basis.toLocal(point));
  const localBlockers = blockers.filter(blocker => blocker.length >= 3).map(blocker => blocker.map(point => basis.toLocal(point)));
  const maxRects = options.maxRects ?? 3;
  const minArea = options.minAreaM2 ?? 1;
  const minSide = options.minSideM ?? 0.5;
  const inset = options.insetM ?? 0;
  const xs = localZone.map(point => point.x);
  const ys = localZone.map(point => point.y);
  let cell = options.cellM ?? 0.25;
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  if (!(spanX > 0) || !(spanY > 0)) return [];
  while (Math.ceil(spanX / cell) * Math.ceil(spanY / cell) > MAX_CELLS) cell *= 2;
  // 栅格原点取整格：同一分区多次重算得到逐位一致的核心矩形。
  const ox = Math.floor(minX / cell) * cell;
  const oy = Math.floor(minY / cell) * cell;
  const nx = Math.max(1, Math.ceil((minX + spanX - ox) / cell));
  const ny = Math.max(1, Math.ceil((minY + spanY - oy) / cell));
  const half = cell / 2;
  const inZone = (point: LocalPoint): boolean => planPointInRing(point, localZone);
  const free = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const cx = ox + (i + 0.5) * cell;
      const cy = oy + (j + 0.5) * cell;
      // 四角 + 中心都要在「往里收 inset」的分区内；凹口窄于一格时中心测试兜住。
      const reach = half + inset;
      free[j * nx + i] = inZone({ x: cx, y: cy })
        && inZone({ x: cx - reach, y: cy - reach })
        && inZone({ x: cx + reach, y: cy - reach })
        && inZone({ x: cx - reach, y: cy + reach })
        && inZone({ x: cx + reach, y: cy + reach })
        ? 1
        : 0;
    }
  }
  for (const blocker of localBlockers) {
    const bx = blocker.map(point => point.x);
    const by = blocker.map(point => point.y);
    const i0 = Math.max(0, Math.floor((Math.min(...bx) - ox) / cell));
    const i1 = Math.min(nx - 1, Math.floor((Math.max(...bx) - ox) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(...by) - oy) / cell));
    const j1 = Math.min(ny - 1, Math.floor((Math.max(...by) - oy) / cell));
    for (let j = j0; j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) {
        if (free[j * nx + i] && planPointInRing({ x: ox + (i + 0.5) * cell, y: oy + (j + 0.5) * cell }, blocker)) free[j * nx + i] = 0;
      }
    }
  }
  const rects: LocalRect[] = [];
  const heights = new Int32Array(nx);
  const stack = new Int32Array(nx + 1);
  for (let count = 0; count < maxRects; count += 1) {
    let best: { area: number; squareness: number; i0: number; i1: number; j0: number; j1: number } | null = null;
    heights.fill(0);
    for (let j = 0; j < ny; j += 1) {
      for (let i = 0; i < nx; i += 1) heights[i] = free[j * nx + i] ? heights[i]! + 1 : 0;
      // 直方图最大矩形：单调栈枚举每个「以某根柱子为高」的极大矩形。
      let top = 0;
      for (let i = 0; i <= nx; i += 1) {
        const current = i === nx ? 0 : heights[i]!;
        while (top > 0 && heights[stack[top - 1]!]! >= current) {
          const h = heights[stack[top - 1]!]!;
          top -= 1;
          const left = top > 0 ? stack[top - 1]! + 1 : 0;
          const width = (i - left) * cell;
          const height = h * cell;
          if (width < minSide || height < minSide) continue;
          const area = width * height;
          if (area < minArea) continue;
          const squareness = Math.min(width, height) / Math.max(width, height);
          // 面积优先；同面积取更接近正方形的（排单元更整）。
          if (best && (area < best.area || (area === best.area && squareness <= best.squareness))) continue;
          best = { area, squareness, i0: left, i1: i - 1, j0: j - h + 1, j1: j };
        }
        stack[top] = i;
        top += 1;
      }
    }
    if (!best) break;
    // 边界取首末格的中心：整块矩形严格落在可用格里，不会戳出分区半格。
    const rect: LocalRect = {
      x0: ox + (best.i0 + 0.5) * cell,
      y0: oy + (best.j0 + 0.5) * cell,
      x1: ox + (best.i1 + 0.5) * cell,
      y1: oy + (best.j1 + 0.5) * cell,
    };
    for (let j = best.j0; j <= best.j1; j += 1) for (let i = best.i0; i <= best.i1; i += 1) free[j * nx + i] = 0;
    rects.push(rect);
  }
  return rects.filter(rect => rect.x1 - rect.x0 > 0 && rect.y1 - rect.y0 > 0);
}

/** 局部环 → 世界环。 */
export function localRingToWorld(basis: LocalBasis, ring: readonly LocalPoint[]): PlanPoint[] {
  return ring.map(point => basis.toWorld(point));
}
