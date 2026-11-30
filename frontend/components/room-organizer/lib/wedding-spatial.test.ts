import { describe, expect, it } from 'vitest';
import {
  axisToward,
  directionOfAxis,
  directionParts,
  estimateBanquetTables,
  estimateCeremonySeats,
  isDiagonalDirection,
  rectArea,
  rectCenter,
  rectDepth,
  rectWidth,
  snapAxis,
  splitAcross,
  type PlanRect,
  type WeddingAxis,
} from './wedding-spatial';

const rect: PlanRect = { w: 0, e: 4, s: 0, n: 3 };

describe('矩形度量：宽深面积与中心', () => {
  it('宽深取值沿轴方向', () => {
    expect(rectWidth(rect)).toBe(4);
    expect(rectDepth(rect)).toBe(3);
  });

  it('面积为正，退化边界钳到 0', () => {
    expect(rectArea(rect)).toBe(12);
    expect(rectArea({ w: 4, e: 0, s: 0, n: 3 })).toBe(0);
    expect(rectArea({ w: 0, e: 4, s: 3, n: 0 })).toBe(0);
  });

  it('中心取四边中点均值', () => {
    expect(rectCenter(rect)).toEqual({ x: 2, y: 1.5 });
  });
});

describe('方向分解与轴向映射', () => {
  it('斜向拆两个正交分量，正交方向返回自身', () => {
    expect(directionParts('northeast')).toEqual(['north', 'east']);
    expect(directionParts('northwest')).toEqual(['north', 'west']);
    expect(directionParts('southeast')).toEqual(['south', 'east']);
    expect(directionParts('southwest')).toEqual(['south', 'west']);
    expect(directionParts('north')).toEqual(['north']);
  });

  it('斜向判定与 directionOfAxis / axisToward 往返一致', () => {
    expect(isDiagonalDirection('northeast')).toBe(true);
    expect(isDiagonalDirection('west')).toBe(false);
    const axes: WeddingAxis[] = [
      { axis: 'y', sign: 1 },
      { axis: 'y', sign: -1 },
      { axis: 'x', sign: 1 },
      { axis: 'x', sign: -1 },
    ];
    for (const axis of axes) expect(axisToward(directionOfAxis(axis))).toEqual(axis);
  });
});

describe('snapAxis：吸附最近坐标轴，零向量与非数回北向', () => {
  it('零向量 / NaN 回北向', () => {
    expect(snapAxis(0, 0)).toEqual({ axis: 'y', sign: 1 });
    expect(snapAxis(Number.NaN, 1)).toEqual({ axis: 'y', sign: 1 });
  });

  it('按主导分量取轴并带正负号', () => {
    expect(snapAxis(0, 2)).toEqual({ axis: 'y', sign: 1 });
    expect(snapAxis(0, -2)).toEqual({ axis: 'y', sign: -1 });
    expect(snapAxis(2, 0)).toEqual({ axis: 'x', sign: 1 });
    expect(snapAxis(-2, 0)).toEqual({ axis: 'x', sign: -1 });
    expect(snapAxis(1, 1)).toEqual({ axis: 'y', sign: 1 });
  });
});

describe('splitAcross：沿横轴按权重切条，过滤非正权重', () => {
  it('等权切成两条，边界按宽度比例', () => {
    const slices = splitAcross(rect, { axis: 'y', sign: 1 }, [1, 1]);
    expect(slices.map((s) => ({ w: s.w, e: s.e }))).toEqual([
      { w: 0, e: 2 },
      { w: 2, e: 4 },
    ]);
  });

  it('过滤零/负权重；无有效权重返回空', () => {
    const slices = splitAcross(rect, { axis: 'y', sign: 1 }, [0, -1, 2]);
    expect(slices).toHaveLength(1);
    expect(splitAcross(rect, { axis: 'x', sign: 1 }, [0, -2])).toEqual([]);
  });
});

describe('容量估算：放不下时回落 0，不编造桌数/席数', () => {
  it('进深过小：观礼席数为 0', () => {
    const tiny: PlanRect = { w: 0, e: 4, s: 0, n: 0.5 };
    expect(estimateCeremonySeats(tiny, { axis: 'y', sign: 1 }, { width: 0.5, depth: 0.5 })).toBe(0);
  });

  it('宽度过小：观礼席数为 0', () => {
    const narrow: PlanRect = { w: 0, e: 0.4, s: 0, n: 6 };
    expect(estimateCeremonySeats(narrow, { axis: 'y', sign: 1 }, { width: 0.5, depth: 0.5 })).toBe(0);
  });

  it('进深过小：宴席桌数为 0', () => {
    const tiny: PlanRect = { w: 0, e: 4, s: 0, n: 0.5 };
    expect(estimateBanquetTables(tiny, { axis: 'y', sign: 1 }, 0.9)).toBe(0);
  });
});
