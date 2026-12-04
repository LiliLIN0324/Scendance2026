import { describe, expect, it } from 'vitest';
import { boundedRadius } from './evidence';
import {
  bounds, boundsIntersect, pointSegmentDistance, edges, containsPoint,
  geometryDistance, isValidGeometry,
} from './geometry';
import type { Geometry, Point } from './types';

const square = (x0: number, y0: number, size: number): Geometry => ({
  type: 'polygon',
  points: [{ x: x0, y: y0 }, { x: x0 + size, y: y0 }, { x: x0 + size, y: y0 + size }, { x: x0, y: y0 + size }],
});

describe('site-intelligence geometry bounds', () => {
  it('bounds 取各轴极值', () => {
    const g: Geometry = { type: 'line', points: [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: -3, y: 8 }] };
    expect(bounds(g)).toEqual({ minX: -3, minY: 0, maxX: 10, maxY: 8 });
  });

  it('boundsIntersect 重叠为真、分离为假', () => {
    const a = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    const overlap = { minX: 5, minY: 5, maxX: 15, maxY: 15 };
    const apart = { minX: 20, minY: 0, maxX: 30, maxY: 10 };
    expect(boundsIntersect(a, overlap)).toBe(true);
    expect(boundsIntersect(a, apart)).toBe(false);
  });
});

describe('pointSegmentDistance', () => {
  const a: Point = { x: 0, y: 0 };
  const b: Point = { x: 10, y: 0 };

  it('垂足落段内返回垂直距离', () => {
    expect(pointSegmentDistance({ x: 5, y: 3 }, a, b)).toBeCloseTo(3, 9);
  });

  it('垂足落段外回退到最近端点', () => {
    expect(pointSegmentDistance({ x: 15, y: 0 }, a, b)).toBeCloseTo(5, 9);
    expect(pointSegmentDistance({ x: -5, y: 0 }, a, b)).toBeCloseTo(5, 9);
  });

  it('退化段按点到点距离', () => {
    expect(pointSegmentDistance({ x: 3, y: 4 }, a, a)).toBeCloseTo(5, 9);
  });
});

describe('edges', () => {
  it('line 只连相邻点', () => {
    const g: Geometry = { type: 'line', points: [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }] };
    expect(edges(g)).toHaveLength(2);
  });

  it('polygon 额外闭合首尾', () => {
    expect(edges(square(0, 0, 10))).toHaveLength(4);
  });
});

describe('containsPoint', () => {
  const poly = square(0, 0, 10);

  it('非多边形一律不含', () => {
    expect(containsPoint({ type: 'line', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }, { x: 5, y: 5 })).toBe(false);
  });

  it('内点为真、外点为假、边界上为真', () => {
    expect(containsPoint(poly, { x: 5, y: 5 })).toBe(true);
    expect(containsPoint(poly, { x: 15, y: 5 })).toBe(false);
    expect(containsPoint(poly, { x: 0, y: 5 })).toBe(true);
  });
});

describe('geometryDistance', () => {
  it('相交或包含返回 0', () => {
    expect(geometryDistance(square(0, 0, 10), square(2, 2, 4))).toBe(0);
  });

  it('分离图形返回最近间距', () => {
    expect(geometryDistance(square(0, 0, 1), square(10, 0, 1))).toBeCloseTo(9, 9);
  });
});

describe('isValidGeometry', () => {
  it('point 仅接受单点', () => {
    expect(isValidGeometry({ type: 'point', points: [{ x: 0, y: 0 }] })).toBe(true);
    expect(isValidGeometry({ type: 'point', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] })).toBe(false);
  });

  it('line 至少两点且边不退化', () => {
    expect(isValidGeometry({ type: 'line', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }] })).toBe(true);
    expect(isValidGeometry({ type: 'line', points: [{ x: 0, y: 0 }] })).toBe(false);
    expect(isValidGeometry({ type: 'line', points: [{ x: 0, y: 0 }, { x: 0, y: 0 }] })).toBe(false);
  });

  it('合法多边形为真、共线/重复顶点/自交/非有限为假', () => {
    expect(isValidGeometry(square(0, 0, 10))).toBe(true);
    const collinear: Geometry = { type: 'polygon', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }] };
    expect(isValidGeometry(collinear)).toBe(false);
    const repeated: Geometry = { type: 'polygon', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }] };
    expect(isValidGeometry(repeated)).toBe(false);
    const bowtie: Geometry = { type: 'polygon', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }, { x: 0, y: 10 }] };
    expect(isValidGeometry(bowtie)).toBe(false);
    const invalid: Geometry = { type: 'polygon', points: [{ x: 0, y: NaN }, { x: 10, y: 0 }, { x: 0, y: 10 }] };
    expect(isValidGeometry(invalid)).toBe(false);
  });
});

describe('boundedRadius', () => {
  it('区间内原样保留', () => {
    expect(boundedRadius(100)).toBe(100);
  });

  it('上下限收敛到 50 与 750', () => {
    expect(boundedRadius(10)).toBe(50);
    expect(boundedRadius(5000)).toBe(750);
  });

  it('非有限或小于 1 抛错', () => {
    expect(() => boundedRadius(0)).toThrow();
    expect(() => boundedRadius(-5)).toThrow();
    expect(() => boundedRadius(NaN)).toThrow();
  });
});
