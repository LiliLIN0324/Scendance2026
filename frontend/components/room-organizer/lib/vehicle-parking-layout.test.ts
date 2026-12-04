import { describe, expect, it } from 'vitest';
import { vehicleAxisFootprintM, vehicleRingSlots, vehicleRunSlots } from './vehicle-parking-layout';

/**
 * 2026-12-04 用户「车头垂直对齐排布轴时才是标准停车位」：
 * 垂直排布 = 车头转 90°，且沿排布轴按「车宽」占位（按车长排会把车位间距撑大一倍）。
 */
const footprint = { lengthM: 4.8, widthM: 1.9 };
const anchor = { position: { x: 0, y: 0 }, rotationDeg: 0, footprint };

describe('vehicle-parking-layout（车辆排布）', () => {
  it('顺排：沿车头方向接车，间距 = 车长 + 车距，朝向不变', () => {
    const slots = vehicleRunSlots(anchor, 3, 0.5, false);
    expect(slots).toHaveLength(3);
    expect(slots.map(slot => Math.round(slot.position.x * 100) / 100)).toEqual([5.3, 10.6, 15.9]);
    expect(slots.every(slot => slot.position.y === 0)).toBe(true);
    expect(slots.every(slot => slot.rotationDeg === 0)).toBe(true);
  });

  it('垂直排布：车头转 90°，间距按车宽 + 车距（标准停车位）', () => {
    const slots = vehicleRunSlots(anchor, 2, 0.3, true);
    expect(slots).toHaveLength(2);
    expect(slots.map(slot => Math.round(slot.position.x * 100) / 100)).toEqual([2.2, 4.4]);
    expect(slots.every(slot => slot.rotationDeg === 90)).toBe(true);
  });

  it('垂直排布沿用排布轴的朝向：轴转 30° 时车头是 120°', () => {
    const slots = vehicleRunSlots({ ...anchor, rotationDeg: 30 }, 1, 0, true);
    expect(slots[0]!.rotationDeg).toBeCloseTo(120, 9);
    // 落点仍沿轴方向（30°），不是沿车头方向。
    expect(slots[0]!.position.x).toBeCloseTo(Math.cos(Math.PI / 6) * 1.9, 6);
    expect(slots[0]!.position.y).toBeCloseTo(Math.sin(Math.PI / 6) * 1.9, 6);
  });

  it('围一圈：顺排贴合边向，垂直排垂直于该边', () => {
    const square = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
    ];
    const parallel = vehicleRingSlots(square, footprint, false);
    const perpendicular = vehicleRingSlots(square, footprint, true);
    expect(parallel.length).toBeGreaterThan(0);
    // 底边（y=0）方向 0°：顺排车头 0°，垂直排法车头 90°。
    expect(parallel[0]!.rotationDeg).toBeCloseTo(0, 6);
    expect(perpendicular[0]!.rotationDeg).toBeCloseTo(90, 6);
  });

  // 2026-12-04 用户「谁画的红线都朝场内」：逆时针 +90°、顺时针 −90°，不做翻向开关。
  it('垂直排布一律朝多边形内侧：逆时针 / 顺时针两种绕向都对', () => {
    const ccw = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
    ];
    const cw = [
      { x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 },
    ];
    const inward = (ring: { x: number; y: number }[]) => {
      const cx = ring.reduce((sum, pt) => sum + pt.x, 0) / ring.length;
      const cy = ring.reduce((sum, pt) => sum + pt.y, 0) / ring.length;
      return vehicleRingSlots(ring, footprint, true).filter(slot => {
        const theta = (slot.rotationDeg * Math.PI) / 180;
        // 车头方向与「指向形心」的方向同向，才算朝内。
        return Math.cos(theta) * (cx - slot.position.x) + Math.sin(theta) * (cy - slot.position.y) > 0;
      }).length;
    };
    const ccwSlots = vehicleRingSlots(ccw, footprint, true);
    const cwSlots = vehicleRingSlots(cw, footprint, true);
    expect(inward(ccw)).toBe(ccwSlots.length);
    expect(inward(cw)).toBe(cwSlots.length);
    // 顺时针环的第一条边朝 +y：−90° 后朝 +x（向内）。
    expect(cwSlots[0]!.rotationDeg).toBeCloseTo(0, 6);
  });

  it('占位尺寸非正 / 件数为 0：返回空数组，不编造落点', () => {
    expect(vehicleAxisFootprintM({ lengthM: 0, widthM: 0 }, false)).toBe(0);
    expect(vehicleRunSlots({ ...anchor, footprint: { lengthM: 0, widthM: 0 } }, 3, 0.5)).toEqual([]);
    expect(vehicleRunSlots(anchor, 0, 0.5)).toEqual([]);
    expect(vehicleRingSlots([{ x: 0, y: 0 }, { x: 1, y: 0 }], footprint)).toEqual([]);
  });
});
