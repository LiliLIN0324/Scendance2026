/**
 * 设施「成排 / 围合」排布纯函数（2026-12-04，用户反馈「只能一件一件摆」「围栏应该绕着区域走一圈」）。
 *
 * 口径：
 * - 只算米制 ENU（x 东、y 北），与 `rotationDeg` 同向（东为 0、逆时针为正），
 *   与 `site-plan-facilities.facilityFootprintRing` 的旋转矩阵一致；
 * - 「铺满」而不是「从一端开始量」：一件一件按 `宽 + 间距` 往下排，最后一件会差一截；
 *   这里反过来先算件数、再把每件的实际宽度摊平到「整段刚好排满」，
 *   于是首尾两端对齐、围合时四角闭合（不会在拐角留一个半件的缝）；
 * - 摊平幅度有上下限（`RUN_WIDTH_RANGE`）：段太短时宁可留缝/略微出头，也不把 3.4 m 的
 *   围栏片压成 0.4 m 的小片；调用方可以从返回的 `shrunk` / `stretched` 里知道摊平是否被夹住；
 * - 环不足 3 点、段长为 0、宽度非正：返回空结果，不抛错、不编造落点。
 */

import type { PlanPoint } from '../../../../supabase/functions/_shared/site-plan';

/** 排布出的一个落点。`width` 是该件摊平后的实际宽度（米），其余字段与 PlanFacility 同义。 */
export interface FacilityRunSlot {
  position: PlanPoint;
  rotationDeg: number;
  /** 沿排布方向的长度（米）。深度不参与摊平，取原件深度。 */
  width: number;
}

/** 一段边上的排布结果：用于围合时按边核对件数与闭合。 */
export interface FacilityRingEdge {
  index: number;
  lengthM: number;
  angleDeg: number;
  count: number;
  /** 每件摊平后的宽度（米）。 */
  width: number;
  /** 摊平后的实际间距（米）= 边长 / 件数 − 宽度；与要求的 gapM 可能略有出入。 */
  gapM: number;
}

export interface FacilityRingRun {
  slots: FacilityRunSlot[];
  edges: FacilityRingEdge[];
  /** 摊平后被上下限夹住的件数（会留缝或略微出头）。 */
  clampedCount: number;
}

/** 单件宽度允许被摊平到名义宽度的 60%–140%；超出就夹住并记账。 */
const RUN_WIDTH_RANGE = { min: 0.6, max: 1.4 } as const;
/** 单次排布上限，与阵列复制的 100 件同量级；围一圈按总件数算。 */
export const FACILITY_RUN_MAX_COPIES = 200;
/** 摊平后的最小实体宽度（米）：再短就只是一条线，没有摆放意义。 */
const RUN_MIN_WIDTH_M = 0.15;

export function normalizeRotationDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

function finitePoint(pt: PlanPoint | undefined): pt is PlanPoint {
  return pt !== undefined && Number.isFinite(pt.x) && Number.isFinite(pt.y);
}

function segmentLength(from: PlanPoint, to: PlanPoint): number {
  if (!finitePoint(from) || !finitePoint(to)) return Number.NaN;
  return Math.hypot(to.x - from.x, to.y - from.y);
}

/**
 * 沿一条线段铺满：件数 = round(段长 / (名义宽 + 间距))，每件宽度摊平到正好排满。
 * 返回的 `angleDeg` 是线段方向（度，0–360），所有落点同向。
 */
export function layoutRunOnSegment(
  from: PlanPoint,
  to: PlanPoint,
  nominalWidthM: number,
  gapM = 0,
  options: { maxCount?: number } = {},
): { slots: FacilityRunSlot[]; angleDeg: number; lengthM: number; clampedCount: number } {
  const lengthM = segmentLength(from, to);
  const width = Number.isFinite(nominalWidthM) ? nominalWidthM : 0;
  const gap = Number.isFinite(gapM) ? Math.max(0, gapM) : 0;
  if (!Number.isFinite(lengthM) || lengthM < 1e-6 || width <= 0) {
    return { slots: [], angleDeg: 0, lengthM: Number.isFinite(lengthM) ? lengthM : 0, clampedCount: 0 };
  }

  const angleDeg = normalizeRotationDeg((Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI);
  const maxCount = Math.max(1, Math.min(FACILITY_RUN_MAX_COPIES, Math.floor(options.maxCount ?? FACILITY_RUN_MAX_COPIES)));
  const count = Math.max(1, Math.min(maxCount, Math.round(lengthM / (width + gap))));
  const step = lengthM / count;
  const raw = step - gap;
  const pieceWidth = Math.max(RUN_MIN_WIDTH_M, Math.min(width * RUN_WIDTH_RANGE.max, Math.max(width * RUN_WIDTH_RANGE.min, raw)));
  const clamped = Math.abs(pieceWidth - raw) > 1e-6 ? count : 0;

  const ux = (to.x - from.x) / lengthM;
  const uy = (to.y - from.y) / lengthM;
  const slots: FacilityRunSlot[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (i + 0.5) * step;
    slots.push({ position: { x: from.x + ux * t, y: from.y + uy * t }, rotationDeg: angleDeg, width: pieceWidth });
  }
  return { slots, angleDeg, lengthM, clampedCount: clamped };
}

/**
 * 沿多边形围一圈：逐边铺满（同 `layoutRunOnSegment` 的摊平口径），
 * 每件转向该边方向，相邻两边的首尾件在顶点处接上，四角不留半件缝。
 *
 * 边长不足一件时仍出一件（宽度夹在最小实体宽度以上），此时首尾可能略微出头——
 * 用 `clampedCount` 汇总，调用方决定是否提示。
 */
export function layoutRingRun(
  ring: readonly PlanPoint[],
  nominalWidthM: number,
  gapM = 0,
  options: { maxCount?: number } = {},
): FacilityRingRun {
  const slots: FacilityRunSlot[] = [];
  const edges: FacilityRingEdge[] = [];
  if (!Array.isArray(ring) || ring.length < 3) return { slots, edges, clampedCount: 0 };
  if (!ring.every(finitePoint)) return { slots, edges, clampedCount: 0 };

  const maxCount = Math.max(3, Math.floor(options.maxCount ?? FACILITY_RUN_MAX_COPIES));
  let clampedCount = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const from = ring[i]!;
    const to = ring[(i + 1) % ring.length]!;
    const lengthM = segmentLength(from, to);
    if (lengthM < 1e-6) continue;
    const run = layoutRunOnSegment(from, to, nominalWidthM, gapM, { maxCount: Math.max(1, maxCount - slots.length) });
    clampedCount += run.clampedCount;
    for (const slot of run.slots) slots.push(slot);
    const first = run.slots[0];
    edges.push({
      index: i,
      lengthM,
      angleDeg: run.angleDeg,
      count: run.slots.length,
      width: first?.width ?? 0,
      gapM: first ? lengthM / run.slots.length - first.width : 0,
    });
  }
  return { slots, edges, clampedCount };
}

/**
 * 从原件出发、沿一个绝对角度排布：原件占第 1 件，后续按「宽 + 间距」往外接。
 * 与 `layoutRunOnSegment` 的区别是不改件宽（摆货架/摊位时尺寸要守规格），
 * 件数由调用方给，`count` 含原件本身？
 * —— 不含：返回的是要新增的第 2 件起的落点，与阵列复制的语义一致（原件占 (0,0) 格）。
 */
export function layoutRunFromAnchor(
  anchor: { position: PlanPoint; rotationDeg: number; width: number },
  count: number,
  gapM = 0,
): FacilityRunSlot[] {
  const width = Number.isFinite(anchor.width) ? anchor.width : 0;
  const n = Number.isFinite(count) ? Math.floor(count) : 0;
  if (width <= 0 || n <= 0) return [];
  const gap = Number.isFinite(gapM) ? Math.max(0, gapM) : 0;
  const angleDeg = normalizeRotationDeg(anchor.rotationDeg);
  const theta = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const total = Math.min(n, FACILITY_RUN_MAX_COPIES - 1);
  const slots: FacilityRunSlot[] = [];
  for (let i = 1; i <= total; i += 1) {
    const distance = i * (width + gap);
    slots.push({
      position: {
        x: anchor.position.x + distance * cos,
        y: anchor.position.y + distance * sin,
      },
      rotationDeg: angleDeg,
      width,
    });
  }
  return slots;
}

/** 点在线段上的最近点与距离。 */
function closestOnSegment(pt: PlanPoint, from: PlanPoint, to: PlanPoint): { distanceM: number; angleDeg: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((pt.x - from.x) * dx + (pt.y - from.y) * dy) / len2));
  const px = from.x + dx * t;
  const py = from.y + dy * t;
  return { distanceM: Math.hypot(pt.x - px, pt.y - py), angleDeg: normalizeRotationDeg((Math.atan2(dy, dx) * 180) / Math.PI) };
}

/**
 * 落位前「对齐边」：在给定的若干条边界/分区边里找离该点最近的一条，
 * 距离在 `toleranceM` 以内就返回这条边的方向（度），否则 null。
 * 用于把待放置物件一键转到场地/分区的边向上（围栏、展板、签到处最常用）。
 */
export function nearestRingEdgeAngleDeg(
  rings: readonly (readonly PlanPoint[])[],
  point: PlanPoint,
  toleranceM: number,
): number | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const tolerance = Number.isFinite(toleranceM) ? Math.max(0, toleranceM) : 0;
  let best: { distanceM: number; angleDeg: number } | null = null;
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 3) continue;
    for (let i = 0; i < ring.length; i += 1) {
      const from = ring[i]!;
      const to = ring[(i + 1) % ring.length]!;
      const hit = closestOnSegment(point, from, to);
      if (!best || hit.distanceM < best.distanceM) best = hit;
    }
  }
  if (!best || best.distanceM > tolerance) return null;
  return best.angleDeg;
}
