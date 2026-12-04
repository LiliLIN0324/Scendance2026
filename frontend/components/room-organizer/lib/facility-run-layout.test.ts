import { describe, expect, it } from 'vitest';
import {
  FACILITY_RUN_MAX_COPIES,
  layoutRingRun,
  layoutRunFromAnchor,
  layoutRunOnSegment,
  nearestRingEdgeAngleDeg,
  normalizeRotationDeg,
} from './facility-run-layout';

/**
 * 2026-12-04 用户反馈「只能一件一件摆」「围栏要绕着区域走一圈」：
 * 成排/围合先在这一层算清落点，画布只负责接线与反馈。
 */
describe('layoutRunOnSegment', () => {
  it('沿 10 m 排 3.4 m 的件：件数取整、每件摊平到正好排满，首尾对齐', () => {
    const run = layoutRunOnSegment({ x: 0, y: 0 }, { x: 10, y: 0 }, 3.4, 0.2);
    expect(run.angleDeg).toBe(0);
    expect(run.slots).toHaveLength(3);
    // 步距 10/3，件宽 = 步距 − 间距
    expect(run.slots[0]!.position.x).toBeCloseTo(10 / 6, 6);
    expect(run.slots[2]!.position.x).toBeCloseTo(10 - 10 / 6, 6);
    expect(run.slots.every(slot => slot.rotationDeg === 0)).toBe(true);
    expect(run.slots[0]!.width).toBeCloseTo(10 / 3 - 0.2, 6);
    expect(run.clampedCount).toBe(0);
  });

  it('斜向排布：方向角跟线段走，落点都在线上', () => {
    const len = Math.hypot(7, 7);
    const run = layoutRunOnSegment({ x: 1, y: 2 }, { x: 8, y: 9 }, len / 3, 0);
    expect(run.angleDeg).toBeCloseTo(45, 6);
    expect(run.slots).toHaveLength(3);
    for (const slot of run.slots) {
      expect(slot.rotationDeg).toBeCloseTo(45, 6);
      // 45° 线上：x − 1 === y − 2
      expect(slot.position.x - 1).toBeCloseTo(slot.position.y - 2, 6);
    }
  });

  it('退化输入返回空结果，不编造落点', () => {
    expect(layoutRunOnSegment({ x: 0, y: 0 }, { x: 0, y: 0 }, 3.4, 0).slots).toHaveLength(0);
    expect(layoutRunOnSegment({ x: 0, y: 0 }, { x: 10, y: 0 }, 0, 0).slots).toHaveLength(0);
    expect(layoutRunOnSegment({ x: 0, y: 0 }, { x: 10, y: 0 }, 3.4, 0, { maxCount: 0 }).slots).toHaveLength(
      1,
    );
  });
});

describe('layoutRingRun', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 10 },
    { x: 0, y: 10 },
  ];

  it('围一圈：逐边铺满，四角接上，每件转向所在边', () => {
    const ring = layoutRingRun(square, 3.4, 0);
    // 20 m 边 6 件，10 m 边 3 件（按 3.4 m 四舍五入）
    expect(ring.edges.map(edge => edge.count)).toEqual([6, 3, 6, 3]);
    expect(ring.slots).toHaveLength(18);
    expect(ring.slots[0]!.position.x).toBeCloseTo(20 / 12, 6);
    expect(ring.slots[0]!.position.y).toBeCloseTo(0, 6);
    expect(ring.slots[0]!.rotationDeg).toBe(0);
    // 东边从南向北：方向 90°
    const east = ring.slots[6]!;
    expect(east.rotationDeg).toBeCloseTo(90, 6);
    expect(east.position.x).toBeCloseTo(20, 6);
    // 北边自东向西：180°
    expect(ring.slots[9]!.rotationDeg).toBeCloseTo(180, 6);
    // 每边「件数 × 摊平宽度」正好是边长，拐角不留半件缝
    for (const edge of ring.edges) {
      expect(edge.count * edge.width).toBeCloseTo(edge.lengthM, 6);
    }
    expect(ring.clampedCount).toBe(0);
  });

  it('边长不足一件时仍出一件并记账（不静默丢边）', () => {
    const thin = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
    ];
    const ring = layoutRingRun(thin, 3.4, 0);
    expect(ring.slots).toHaveLength(3);
    expect(ring.clampedCount).toBe(3);
  });

  it('环不足 3 点、或点非有限：返回空，不抛错', () => {
    expect(layoutRingRun([{ x: 0, y: 0 }, { x: 1, y: 1 }], 3.4).slots).toHaveLength(0);
    expect(layoutRingRun([{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }, { x: 0, y: 2 }], 3.4).slots).toHaveLength(0);
  });
});

describe('layoutRunFromAnchor', () => {
  it('从原件沿自身角度往外接，尺寸不变，原件不重复出现', () => {
    const slots = layoutRunFromAnchor({ position: { x: 5, y: 5 }, rotationDeg: 90, width: 2 }, 3, 0.5);
    expect(slots).toHaveLength(3);
    expect(slots[0]!.position.x).toBeCloseTo(5, 6);
    expect(slots[0]!.position.y).toBeCloseTo(7.5, 6);
    expect(slots[2]!.position.y).toBeCloseTo(12.5, 6);
    expect(slots.every(slot => slot.width === 2 && slot.rotationDeg === 90)).toBe(true);
  });

  it('件数上限与退化输入', () => {
    const slots = layoutRunFromAnchor({ position: { x: 0, y: 0 }, rotationDeg: 0, width: 1 }, 10_000, 0);
    expect(slots.length).toBe(FACILITY_RUN_MAX_COPIES - 1);
    expect(layoutRunFromAnchor({ position: { x: 0, y: 0 }, rotationDeg: 0, width: 1 }, 0, 0)).toHaveLength(0);
    expect(layoutRunFromAnchor({ position: { x: 0, y: 0 }, rotationDeg: 0, width: 0 }, 3, 0)).toHaveLength(0);
  });
});

describe('nearestRingEdgeAngleDeg', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 10 },
    { x: 0, y: 10 },
  ];

  it('贴着哪条边就取哪条边的方向', () => {
    expect(nearestRingEdgeAngleDeg([square], { x: 10, y: 0.2 }, 0.5)).toBe(0);
    expect(nearestRingEdgeAngleDeg([square], { x: 19.8, y: 5 }, 0.5)).toBe(90);
    expect(nearestRingEdgeAngleDeg([square], { x: 10, y: 9.8 }, 0.5)).toBe(180);
  });

  it('离所有边都远时给 null（不硬掰角度）', () => {
    expect(nearestRingEdgeAngleDeg([square], { x: 10, y: 5 }, 0.5)).toBeNull();
    expect(nearestRingEdgeAngleDeg([], { x: 0, y: 0 }, 10)).toBeNull();
  });
});

describe('normalizeRotationDeg', () => {
  it('归一化到 [0,360)，非有限值给 0', () => {
    expect(normalizeRotationDeg(360)).toBe(0);
    expect(normalizeRotationDeg(-15)).toBe(345);
    expect(normalizeRotationDeg(725)).toBe(5);
    expect(normalizeRotationDeg(Number.NaN)).toBe(0);
  });
});
