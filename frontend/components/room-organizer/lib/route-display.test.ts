import { describe, expect, it } from 'vitest';
import { isDesignRoad, roadSurfaceRings } from './route-display';

describe('explicit road display', () => {
  const line = { kind: 'pedestrian' as const, points: [{ x: 0, y: 0 }, { x: 0, y: 20 }], widthM: 4 };
  it('does not upgrade legacy flow geometry to a physical road', () => {
    expect(roadSurfaceRings(line)).toEqual([]);
    expect(roadSurfaceRings({ ...line, purpose: 'flow' })).toEqual([]);
    expect(isDesignRoad({})).toBe(false);
  });
  it('uses true metric width with the same footprint after flow visibility changes', () => {
    const road = { ...line, purpose: 'road' as const };
    const before = JSON.stringify(road);
    expect(roadSurfaceRings(road)).toEqual([[{ x: -2, y: 0 }, { x: -2, y: 20 }, { x: 2, y: 20 }, { x: 2, y: 0 }]]);
    expect(JSON.stringify(road)).toBe(before);
  });
  it('keeps oblique segment width and rejects invalid geometry', () => {
    const rings = roadSurfaceRings({ ...line, purpose: 'road', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] });
    expect(Math.hypot(rings[0]![0]!.x - rings[0]![3]!.x, rings[0]![0]!.y - rings[0]![3]!.y)).toBeCloseTo(4);
    expect(roadSurfaceRings({ ...line, purpose: 'road', widthM: NaN })).toEqual([]);
    expect(roadSurfaceRings({ ...line, purpose: 'road', points: [{ x: 0, y: 0 }, { x: 0, y: 0 }] })).toEqual([]);
  });
});
