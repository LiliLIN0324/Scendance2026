import { describe, expect, it } from 'vitest';
import { segmentsCross } from './floor-reading';

describe('segmentsCross 严格线段相交', () => {
  it('两条线段在内部相交返回 true', () => {
    expect(segmentsCross(0, 0, 2, 2, 0, 2, 2, 0)).toBe(true);
  });

  it('平行线段返回 false', () => {
    expect(segmentsCross(0, 0, 2, 0, 0, 1, 2, 1)).toBe(false);
  });

  it('端点相切共点不算相交', () => {
    expect(segmentsCross(0, 0, 2, 0, 2, 0, 3, 1)).toBe(false);
  });

  it('共线线段返回 false', () => {
    expect(segmentsCross(0, 0, 2, 0, 3, 0, 5, 0)).toBe(false);
    expect(segmentsCross(0, 0, 4, 0, 2, 0, 3, 0)).toBe(false);
  });

  it('一条线段退化为点返回 false', () => {
    expect(segmentsCross(1, 1, 1, 1, 0, 0, 2, 2)).toBe(false);
  });
});
