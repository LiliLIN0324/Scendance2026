import { describe, expect, it } from 'vitest';
import { rectsOverlap, overlapX, pointRectDistance, toCells } from './geometry';
import type { Rect } from './types';

const a: Rect = { minX: 0, minY: 0, maxX: 10, maxY: 10 };

describe('agent-corpus geometry 正交框判定', () => {
  it('rectsOverlap 真重叠为真、仅相切或分离为假', () => {
    const overlap: Rect = { minX: 5, minY: 5, maxX: 15, maxY: 15 };
    const touch: Rect = { minX: 10, minY: 0, maxX: 20, maxY: 10 };
    const apart: Rect = { minX: 20, minY: 0, maxX: 30, maxY: 10 };
    expect(rectsOverlap(a, overlap)).toBe(true);
    expect(rectsOverlap(a, touch)).toBe(false);
    expect(rectsOverlap(a, apart)).toBe(false);
  });

  it('overlapX 只看 x 向严格交叠', () => {
    const xOverlap: Rect = { minX: 5, minY: 20, maxX: 15, maxY: 30 };
    const xApart: Rect = { minX: 20, minY: 0, maxX: 30, maxY: 10 };
    expect(overlapX(a, xOverlap)).toBe(true);
    expect(overlapX(a, xApart)).toBe(false);
  });

  it('pointRectDistance 点在框内为 0，外侧按正交偏移取较大轴', () => {
    expect(pointRectDistance({ x: 5, y: 5 }, a)).toBe(0);
    expect(pointRectDistance({ x: 15, y: 5 }, a)).toBe(5);
    expect(pointRectDistance({ x: 5, y: -3 }, a)).toBe(3);
    expect(pointRectDistance({ x: 14, y: 13 }, a)).toBe(4);
  });

  it('toCells 按取整口径换算米到格', () => {
    expect(toCells(2.1)).toBe(3);
    expect(toCells(2.0)).toBe(2);
    expect(toCells(2.1, 'floor')).toBe(2);
    expect(toCells(2.9, 'floor')).toBe(2);
  });
});
