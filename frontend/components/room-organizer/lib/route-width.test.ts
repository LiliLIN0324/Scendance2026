import { describe, expect, it } from 'vitest';
import type { PlanRoute, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { applyRouteWidth, readRouteWidthRequest, ROUTE_WIDTH_MAX_M } from './route-width';
import { SITE_ROAD_PREFIX } from './site-facts';

const ring = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }];
const route = (name: string, widthM?: number): PlanRoute => ({
  id: crypto.randomUUID(), kind: 'vehicle', name, points: [{ x: 0, y: 5 }, { x: 30, y: 5 }],
  oneWay: false, notes: '', ...(widthM ? { widthM } : {}),
});
const plan = (routes: PlanRoute[]): SitePlanData => ({
  schemaVersion: 1, boundary: ring, zones: [], facilities: [], routes, nodes: [], workers: [],
});

describe('路线宽度：这句话能落到 widthM', () => {
  it('「这条路 6 米」认成场地道路 6 m', () => {
    expect(readRouteWidthRequest('这条路 6 米')).toEqual({ widthM: 6, target: 'site-roads' });
    expect(readRouteWidthRequest('道路宽 8 米')).toEqual({ widthM: 8, target: 'site-roads' });
    expect(readRouteWidthRequest('把场地道路都改成 5 米')).toMatchObject({ widthM: 5, target: 'all' });
  });

  it('场地长宽、通道净空不在这里被吞掉', () => {
    expect(readRouteWidthRequest('场地 20×15 米')).toBeNull();
    expect(readRouteWidthRequest('通道净空 1.2 米')).toBeNull();
    expect(readRouteWidthRequest('6 米')).toBeNull();
  });

  it('只改场地道路，不动婚礼流线；没有场地道路时才改全部', () => {
    const site = route(`${SITE_ROAD_PREFIX}主路 · 1`, 3);
    const flow = route('婚礼·宾客主通道', 2);
    const result = applyRouteWidth(plan([site, flow]), { widthM: 6, target: 'site-roads' })!;
    expect(result.changed).toEqual([site.name]);
    expect(result.plan.routes.find(r => r.id === site.id)!.widthM).toBe(6);
    expect(result.plan.routes.find(r => r.id === flow.id)!.widthM).toBe(2);

    const fallback = applyRouteWidth(plan([flow]), { widthM: 6, target: 'site-roads' })!;
    expect(fallback.plan.routes[0]!.widthM).toBe(6);
  });

  it('超过 schema 上限（>30 m）不改，返回 null 由调用方明说', () => {
    const r = route(`${SITE_ROAD_PREFIX}主路 · 1`, 3);
    expect(applyRouteWidth(plan([r]), { widthM: ROUTE_WIDTH_MAX_M + 1, target: 'all' })).toBeNull();
    expect(applyRouteWidth(plan([]), { widthM: 6, target: 'all' })).toBeNull();
  });
});