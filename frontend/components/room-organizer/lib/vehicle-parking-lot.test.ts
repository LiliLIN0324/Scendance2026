import { describe, expect, it } from 'vitest';
import {
  edgeStalls,
  longestEdgeAngleDeg,
  parkingLotStalls,
  pointInRing,
  type StallSize,
} from './vehicle-parking-lot';

/**
 * 2026-12-04 用户纠正「车不是沿着分区围一圈的」：车的停放只有两种——
 * 贴一条边停一排（`edgeStalls`），或在停车场区域里强排（`parkingLotStalls`）。
 */
const SMALL: StallSize = { widthM: 2.5, depthM: 5.3 };
const SQUARE = [
  { x: -10, y: -10 }, { x: 10, y: -10 }, { x: 10, y: 10 }, { x: -10, y: 10 },
];

describe('vehicle-parking-lot · 贴边停车', () => {
  it('沿一条边停一排：车头朝内，首尾余量均分', () => {
    const stalls = edgeStalls({ x: -10, y: -10 }, { x: 10, y: -10 }, SQUARE, SMALL);
    expect(stalls).toHaveLength(7);
    expect(stalls.map(s => Math.round(s.position.x * 100) / 100)).toEqual([-7.5, -5, -2.5, 0, 2.5, 5, 7.5]);
    // 车位中心离边 = 半深 + 余量。
    expect(stalls[0]!.position.y).toBeCloseTo(-10 + 5.3 / 2 + 0.3, 9);
    expect(stalls.every(s => s.rotationDeg === 90)).toBe(true);
  });

  it('边的方向反过来（顺时针画）也朝内', () => {
    const stalls = edgeStalls({ x: 10, y: -10 }, { x: -10, y: -10 }, SQUARE, SMALL);
    expect(stalls).toHaveLength(7);
    expect(stalls.every(s => s.rotationDeg === 90)).toBe(true);
  });

  it('沿侧边停就朝东，跟着边走向走', () => {
    const stalls = edgeStalls({ x: -10, y: -10 }, { x: -10, y: 10 }, SQUARE, SMALL);
    expect(stalls.every(s => s.rotationDeg === 0)).toBe(true);
  });

  it('边太短、或整排会退到区域外：不摆，返回空', () => {
    expect(edgeStalls({ x: 0, y: 0 }, { x: 1, y: 0 }, SQUARE, SMALL)).toEqual([]);
    // 窄长条：深度不够一整排。
    const thin = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 3 }, { x: 0, y: 3 }];
    expect(edgeStalls({ x: 0, y: 0 }, { x: 40, y: 0 }, thin, SMALL)).toEqual([]);
  });
});

describe('vehicle-parking-lot · 停车场强排', () => {
  const LOT = [
    { x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 },
  ];

  it('40×30 区域、小型车位：一条停车带 = 两排 × 15 个，车头各自朝车道', () => {
    const result = parkingLotStalls(LOT, { stall: SMALL, aisleM: 6 });
    expect(result.bands).toBe(1);
    expect(result.stalls).toHaveLength(30);
    const headings = new Set(result.stalls.map(s => s.rotationDeg));
    expect([...headings].sort((a, b) => a - b)).toEqual([90, 270]);
    expect(result.stalls.every(s => pointInRing(s.position, LOT))).toBe(true);
  });

  it('区域够高就排多条带，带与带之间的车道不摆车位', () => {
    const tall = [
      { x: -20, y: -30 }, { x: 20, y: -30 }, { x: 20, y: 30 }, { x: -20, y: 30 },
    ];
    // 排向明定为 0°（东西向）：可用高度 59.4 / 16.6 ≈ 3 条带。
    const result = parkingLotStalls(tall, { stall: SMALL, aisleM: 6, angleDeg: 0 });
    expect(result.bands).toBe(3);
    expect(result.stalls).toHaveLength(90);
    // 第一条带的车道中心附近没有车位中心。
    const aisleY = -30 + 0.3 + 5.3 + 3;
    expect(result.stalls.filter(s => Math.abs(s.position.y - aisleY) < 1.5)).toHaveLength(0);
  });

  it('不指定排向时取最长边：40×60 的场地按南北向排', () => {
    const tall = [
      { x: -20, y: -30 }, { x: 20, y: -30 }, { x: 20, y: 30 }, { x: -20, y: 30 },
    ];
    const result = parkingLotStalls(tall, { stall: SMALL, aisleM: 6 });
    expect(result.angleDeg).toBeCloseTo(90, 6);
    // 沿 60 m 的长边排：每排 23 个，短边向下只能容 2 条带。
    expect(result.bands).toBe(2);
    expect(result.stalls).toHaveLength(92);
  });

  it('排向跟着区域走向：斜放 30° 的场地，车头是 120° / 300°', () => {
    const rotate = (p: { x: number; y: number }, deg: number) => {
      const t = (deg * Math.PI) / 180;
      return { x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) };
    };
    const tilted = LOT.map(p => rotate(p, 30));
    expect(longestEdgeAngleDeg(tilted)).toBeCloseTo(30, 6);
    const result = parkingLotStalls(tilted, { stall: SMALL, aisleM: 6 });
    expect(result.stalls.length).toBeGreaterThan(0);
    const headings = [...new Set(result.stalls.map(s => Math.round(s.rotationDeg)))].sort((a, b) => a - b);
    expect(headings).toEqual([120, 300]);
    expect(result.stalls.every(s => pointInRing(s.position, tilted))).toBe(true);
  });

  it('区域缺角时被切掉的格子计数丢弃，不挪出去凑数', () => {
    // L 形：右下 12×14 切掉。
    const lShape = [
      { x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 14 },
      { x: 18, y: 14 }, { x: 18, y: 30 }, { x: 0, y: 30 },
    ];
    const result = parkingLotStalls(lShape, { stall: SMALL, aisleM: 6, angleDeg: 0 });
    expect(result.stalls.length).toBeGreaterThan(0);
    expect(result.dropped).toBeGreaterThan(0);
    expect(result.stalls.every(s => pointInRing(s.position, lShape))).toBe(true);
  });

  it('退化输入不编造车位', () => {
    expect(parkingLotStalls([{ x: 0, y: 0 }, { x: 1, y: 1 }], { stall: SMALL, aisleM: 6 }).stalls).toEqual([]);
    expect(parkingLotStalls(LOT, { stall: { widthM: 0, depthM: 0 }, aisleM: 6 }).stalls).toEqual([]);
    const capped = parkingLotStalls(LOT, { stall: SMALL, aisleM: 6, maxStalls: 5 });
    expect(capped.stalls).toHaveLength(5);
  });
});
