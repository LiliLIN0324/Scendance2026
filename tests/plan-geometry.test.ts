import { describe, expect, it } from 'vitest';
import {
  planPointDistanceM,
  planPointInRing,
  planRingSelfIntersects,
  planRingsOverlap,
  planSegmentsCrossStrict,
} from '../supabase/functions/_shared/plan-geometry.ts';
import type { PlanPoint } from '../supabase/functions/_shared/site-plan.ts';

const rect = (x0: number, y0: number, x1: number, y1: number): PlanPoint[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

describe('planPointDistanceM：两点欧氏距离（米）', () => {
  it('直角三角形斜边 5 m，同点距离 0', () => {
    expect(planPointDistanceM({ x: 0, y: 0 }, { x: 3, y: 4 })).toBeCloseTo(5, 12);
    expect(planPointDistanceM({ x: 1, y: 1 }, { x: 1, y: 1 })).toBe(0);
  });
});

describe('planSegmentsCrossStrict：严格穿越才算相交，共线/端点触碰不算', () => {
  it('十字交叉为 true', () => {
    expect(planSegmentsCrossStrict({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 })).toBe(true);
  });

  it('平行不相交与共享端点为 false', () => {
    expect(planSegmentsCrossStrict({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 })).toBe(false);
    expect(planSegmentsCrossStrict({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 0 }, { x: 2, y: -2 })).toBe(false);
  });
});

describe('planRingSelfIntersects：非相邻边接触即退化', () => {
  it('简单矩形不相交；交叉环相交；少于四点不判', () => {
    expect(planRingSelfIntersects(rect(0, 0, 2, 2))).toBe(false);
    const bowtie: PlanPoint[] = [{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 }];
    expect(planRingSelfIntersects(bowtie)).toBe(true);
    expect(planRingSelfIntersects([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 2 }])).toBe(false);
  });
});

describe('planPointInRing：射线法，边界视为在内', () => {
  const ring = rect(0, 0, 2, 2);
  it('在内为 true，在外为 false，边界上为 true', () => {
    expect(planPointInRing({ x: 1, y: 1 }, ring)).toBe(true);
    expect(planPointInRing({ x: 3, y: 3 }, ring)).toBe(false);
    expect(planPointInRing({ x: 0, y: 1 }, ring)).toBe(true);
  });
});

describe('planRingsOverlap：面积相交为 true，共边与分离为 false', () => {
  it('两矩形错开叠压为 true', () => {
    expect(planRingsOverlap(rect(0, 0, 2, 2), rect(1, 1, 3, 3))).toBe(true);
  });

  it('完全分离与仅共边为 false', () => {
    expect(planRingsOverlap(rect(0, 0, 1, 1), rect(2, 2, 3, 3))).toBe(false);
    expect(planRingsOverlap(rect(0, 0, 2, 1), rect(0, 1, 2, 2))).toBe(false);
  });
});
