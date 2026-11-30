import { describe, expect, it } from 'vitest';
import { PLANNING_ROUTE_KIND_COLORS } from '@/lib/outdoor-plan-tokens';
import { routeDisplayColor } from './route-carrier-color';

describe('route-carrier-color 载体取色', () => {
  it('动线自带主题色时优先，不被载体/kind 覆盖', () => {
    expect(
      routeDisplayColor({ kind: 'vehicle', carrier: 'vehicle', color: '#ff0000' }),
    ).toBe('#ff0000');
  });

  it('无自带色：按显式 carrier 映射三类 token 色（mixed 归后勤色）', () => {
    expect(routeDisplayColor({ kind: 'pedestrian', carrier: 'walk' })).toBe(
      PLANNING_ROUTE_KIND_COLORS.pedestrian,
    );
    expect(routeDisplayColor({ kind: 'service', carrier: 'trolley' })).toBe(
      PLANNING_ROUTE_KIND_COLORS.service,
    );
    expect(routeDisplayColor({ kind: 'vehicle', carrier: 'vehicle' })).toBe(
      PLANNING_ROUTE_KIND_COLORS.vehicle,
    );
    expect(routeDisplayColor({ kind: 'service', carrier: 'mixed' })).toBe(
      PLANNING_ROUTE_KIND_COLORS.service,
    );
  });

  it('无 carrier 时由 kind 兜底推导：车辆→车行、后勤→人车一起、人行→步行', () => {
    expect(routeDisplayColor({ kind: 'vehicle' })).toBe(
      PLANNING_ROUTE_KIND_COLORS.vehicle,
    );
    expect(routeDisplayColor({ kind: 'service' })).toBe(
      PLANNING_ROUTE_KIND_COLORS.service,
    );
    expect(routeDisplayColor({ kind: 'pedestrian' })).toBe(
      PLANNING_ROUTE_KIND_COLORS.pedestrian,
    );
  });
});
