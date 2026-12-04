/**
 * 车辆排布（2026-12-04，用户「车辆也要能排停车位」「车头垂直对齐排布轴时才是标准停车位」）。
 *
 * 与设施成排共用同一套落点算法（`facility-run-layout`），差别只有两处：
 * - **垂直排布**：车头 = 排布轴 + 90°，这是标准停车位的摆法（车头朝车位内侧，车身排成一条线）；
 * - **占位尺寸**：沿排布轴占的是车的「宽」，不是「长」。斜列/侧方停车按车长排会让车位间距多出
 *   一倍，看着就像一排空半边——所以这里按 perpendicular 换 footprint，不自作主张取长。
 *
 * 纯数据、不 import three/react/canvas；调用方负责 commitPlan 与提示文案。
 */

import type { PlanPoint } from '../../../../supabase/functions/_shared/site-plan';
import {
  layoutRingRun,
  layoutRunFromAnchor,
  normalizeRotationDeg,
  type FacilityRunSlot,
} from './facility-run-layout';

export interface VehicleFootprint {
  /** 车身长（沿车头方向），米。 */
  lengthM: number;
  /** 车身宽（横向），米；垂直排布时它就是沿排布轴占的尺寸。 */
  widthM: number;
}

/** 一个车位落点：center 是车体中心，headingDeg 是车头朝向（plan 数学角）。 */
export interface VehicleParkingSlot {
  position: PlanPoint;
  rotationDeg: number;
}

/** 沿排布轴占的尺寸：顺排 = 车长，垂直排 = 车宽。 */
export function vehicleAxisFootprintM(footprint: VehicleFootprint, perpendicular: boolean): number {
  const along = perpendicular ? footprint.widthM : footprint.lengthM;
  return Number.isFinite(along) && along > 0 ? along : 0;
}

/**
 * 环的绕向：数学坐标（y 向上）里鞋带面积为正 = 逆时针，此时「边方向 +90°」指向内侧。
 * 面积为 0（退化环）时取 +1，宁可按逆时针算，不翻转。
 */
export function ringWindingSign(ring: readonly PlanPoint[]): 1 | -1 {
  if (!Array.isArray(ring) || ring.length < 3) return 1;
  let area2 = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return 1;
    area2 += a.x * b.y - b.x * a.y;
  }
  if (!Number.isFinite(area2) || Math.abs(area2) < 1e-9) return 1;
  return area2 > 0 ? 1 : -1;
}

function toParkingSlot(slot: FacilityRunSlot, perpendicular: boolean, normalSign = 1): VehicleParkingSlot {
  return {
    position: slot.position,
    rotationDeg: perpendicular ? normalizeRotationDeg(slot.rotationDeg + 90 * normalSign) : slot.rotationDeg,
  };
}

/**
 * 从一台车出发、沿它的朝向再排 `count` 台。
 * `count` 不含原件（与设施成排 / 阵列复制同语义）。
 * 车长或车宽非正、件数为 0 时返回空数组，不编造落点。
 */
export function vehicleRunSlots(
  anchor: { position: PlanPoint; rotationDeg: number; footprint: VehicleFootprint },
  count: number,
  gapM: number,
  perpendicular = false,
): VehicleParkingSlot[] {
  const width = vehicleAxisFootprintM(anchor.footprint, perpendicular);
  if (width <= 0) return [];
  return layoutRunFromAnchor(
    { position: anchor.position, rotationDeg: anchor.rotationDeg, width },
    count,
    gapM,
  ).map(slot => toParkingSlot(slot, perpendicular));
}

/**
 * 沿一条闭合环（分区边 / 红线）把车停一圈：每边按占位铺满，拐角闭合。
 * 垂直排布时车头“一律朝环内侧”（2026-12-04 用户拍定，不做翻向开关）：
 * 先按鞋带面积判绕向，逆时针取 +90°、顺时针取 −90°——这样不管红线是顺着画还是倒着画，
 * 车头都朝场内。
 */
export function vehicleRingSlots(
  ring: readonly PlanPoint[],
  footprint: VehicleFootprint,
  perpendicular = false,
): VehicleParkingSlot[] {
  const width = vehicleAxisFootprintM(footprint, perpendicular);
  if (width <= 0) return [];
  const normalSign = perpendicular ? ringWindingSign(ring) : 1;
  return layoutRingRun(ring, width, 0).slots.map(slot => toParkingSlot(slot, perpendicular, normalSign));
}
