import { describe, expect, it } from 'vitest';
import type { PlanFacility, PlanPoint, PlanRoute } from '../../../../supabase/functions/_shared/site-plan';
import { clipRouteAtFacilities } from './route-obstacle-clip';

const boundary: PlanPoint[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];
const route = (points: PlanPoint[]): PlanRoute => ({
  id: '00000000-0000-4000-8000-000000000001', kind: 'pedestrian', name: '人行主通道',
  points, oneWay: false, widthM: 3, notes: '',
});
const stall = (position: PlanPoint, size = { width: 3, depth: 3 }): PlanFacility => ({
  id: '00000000-0000-4000-8000-000000000002', templateId: 'web:stall', name: '市集摊位 1',
  position, rotationDeg: 0, size, notes: '',
});

describe('主通道裁到设施边缘', () => {
  it('keeps the arriving end and stops before the first stall', () => {
    const clipped = clipRouteAtFacilities(route([{ x: 20, y: -10 }, { x: 20, y: 20 }]), [stall({ x: 20, y: 10 })], boundary)!;
    expect(clipped.points[0]).toEqual({ x: 20, y: -10 });
    expect(clipped.points[clipped.points.length - 1]!.y).toBeLessThan(8.5);
    expect(clipped.points[clipped.points.length - 1]!.y).toBeGreaterThan(7);
  });

  it('leaves a road that misses every footprint untouched', () => {
    const source = route([{ x: 2, y: -10 }, { x: 2, y: 20 }]);
    expect(clipRouteAtFacilities(source, [stall({ x: 20, y: 10 })], boundary)).toEqual(source);
  });

  it('keeps the inside end when both ends are inside and stops on the far side', () => {
    const clipped = clipRouteAtFacilities(route([{ x: 20, y: 1 }, { x: 20, y: 29 }]), [stall({ x: 20, y: 10 })], boundary)!;
    expect(clipped.points[0]).toEqual({ x: 20, y: 1 });
    expect(clipped.points[clipped.points.length - 1]!.y).toBeLessThan(8.5);
  });

  it('drops a route that is blocked before it can leave the facility', () => {
    const wide = stall({ x: 20, y: 0 }, { width: 40, depth: 4 });
    expect(clipRouteAtFacilities(route([{ x: 20, y: 0 }, { x: 20, y: 20 }]), [wide], boundary)).toBeNull();
  });

  it('ignores ground cover: paving under a road is not an obstacle', () => {
    const mat: PlanFacility = { ...stall({ x: 20, y: 10 }), templateId: 'oneplan:scale:metal-trackway', name: '铺道板 1' };
    const source = route([{ x: 20, y: -10 }, { x: 20, y: 20 }]);
    expect(clipRouteAtFacilities(source, [mat], boundary)).toEqual(source);
  });
});
