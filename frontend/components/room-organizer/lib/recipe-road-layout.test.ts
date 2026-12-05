import { describe, expect, it } from 'vitest';
import { planRouteSchema, type PlanPoint, type SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { buildSiteFrame } from './event-recipes/site-frame';
import { buildRecipeRoads, connectRecipeZones, recipeRoadDependents, roadCorridorFits } from './recipe-road-layout';

const boundary = [{ x: -30, y: -20 }, { x: 30, y: -20 }, { x: 30, y: 20 }, { x: -30, y: 20 }];
function plan(patch: Partial<SitePlanData> = {}): SitePlanData {
  return { schemaVersion: 1, anchor: { lng: 120, lat: 30, crs: 'gcj-02', source: 'manual' }, boundary, zones: [], facilities: [], routes: [], nodes: [{ id: '00000000-0000-4000-8000-000000000001', kind: 'entry', name: '南侧入口', position: { x: 0, y: -20 }, verification: 'user-confirmed', notes: '' }], workers: [], measurements: [], annotations: [], ...patch };
}
function generate(p: SitePlanData, hardBlocks?: PlanPoint[][]) {
  return buildRecipeRoads({ plan: p, frame: buildSiteFrame(p), activity: null, seed: 42, ...(hardBlocks ? { hardBlocks } : {}) });
}

describe('design road skeleton', () => {
  it('uses the confirmed entrance and full metric width with stable valid IDs', () => {
    const p = plan();
    const before = JSON.stringify(p);
    const result = generate(p);
    expect(result.routes).toHaveLength(1);
    expect(result.routes[0]!.points[0]).toEqual({ x: 0, y: -20 });
    expect(result.routes[0]!.purpose).toBe('road');
    expect(result.routes[0]!.widthM).toBe(3);
    expect(planRouteSchema.safeParse(result.routes[0]).success).toBe(true);
    expect(generate(p)).toEqual(result);
    expect(JSON.stringify(p)).toBe(before);
    expect(roadCorridorFits(result.routes[0]!, boundary, [])).toBe(true);
  });
  it('makes only an internal candidate without claiming an assumed or unverified entrance', () => {
    const p = plan({ nodes: [] });
    const candidate = generate(p).routes[0]!;
    expect(candidate.startNodeId).toBeUndefined();
    expect(candidate.endNodeId).toBeUndefined();
    expect(candidate.points.every(point => point.y > -20 && point.y < 20)).toBe(true);
    expect(generate(p).gaps.join('')).toContain('已确认');
    p.nodes = plan().nodes.map(node => ({ ...node, verification: 'unverified' }));
    expect(generate(p).routes[0]!.startNodeId).toBeUndefined();
  });
  it('stops before an obstacle even if the centerline could continue beyond it', () => {
    const block = [{ x: -5, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 3 }, { x: -5, y: 3 }];
    const road = generate(plan(), [block]).routes[0]!;
    expect(road.points[1]!.y).toBeLessThanOrEqual(0);
    expect(roadCorridorFits(road, boundary, [block])).toBe(true);
  });
  it('rejects a corridor whose sides leave a concave boundary although both line endpoints fit', () => {
    const notched = [{ x: -10, y: -10 }, { x: 10, y: -10 }, { x: 10, y: 10 }, { x: 1, y: 10 }, { x: 1, y: 0 }, { x: -1, y: 0 }, { x: -1, y: 10 }, { x: -10, y: 10 }];
    expect(roadCorridorFits({ kind: 'pedestrian', purpose: 'road', widthM: 4, points: [{ x: -8, y: 5 }, { x: 8, y: 5 }] }, notched, [])).toBe(false);
  });
  it('never narrows a requested road to pass an obstructed entrance', () => {
    const block = [{ x: -2, y: -19 }, { x: 2, y: -19 }, { x: 2, y: -16 }, { x: -2, y: -16 }];
    expect(generate(plan(), [block]).routes).toHaveLength(0);
    expect(generate(plan(), [block]).gaps.join('')).toContain('完整宽度');
  });

  it('connects a zone to the entrance-rooted road without changing the source plan', () => {
    const p = plan();
    p.routes = generate(p).routes;
    p.zones = [{ id: '00000000-0000-4000-8000-000000000002', semantic: 'audience', name: '休息区', polygon: [{ x: 8, y: -5 }, { x: 20, y: -5 }, { x: 20, y: 5 }, { x: 8, y: 5 }], notes: '' }];
    const original = JSON.stringify(p);
    const result = connectRecipeZones(p, [p.zones[0]!.id], buildSiteFrame(p));
    expect(result.gaps).toEqual([]);
    expect(result.routes).toHaveLength(1);
    // 通路要接到区里的内部通道，不只让中心线碰到区界（计划 §9）：末端伸进区内边界带。
    expect(result.routes[0]!.points).toEqual([{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 9.2, y: 0 }]);
    expect(result.routes[0]!.notes).toContain('区内边界带');
    expect(planRouteSchema.safeParse(result.routes[0]).success).toBe(true);
    expect(JSON.stringify(p)).toBe(original);
  });

  it('reports a disconnected zone rather than drawing through an intervening zone', () => {
    const p = plan();
    p.routes = generate(p).routes;
    p.zones = [
      { id: '00000000-0000-4000-8000-000000000002', semantic: 'audience', name: '休息区', polygon: [{ x: 15, y: -5 }, { x: 25, y: -5 }, { x: 25, y: 5 }, { x: 15, y: 5 }], notes: '' },
      { id: '00000000-0000-4000-8000-000000000003', semantic: 'reserved', name: '障碍', polygon: [{ x: 5, y: -20 }, { x: 10, y: -20 }, { x: 10, y: 20 }, { x: 5, y: 20 }], notes: '' },
    ];
    const result = connectRecipeZones(p, [p.zones[0]!.id], buildSiteFrame(p));
    expect(result.routes).toHaveLength(0);
    expect(result.gaps.join('')).toContain('休息区');
    p.routes = p.routes.map(route => { const copy = { ...route }; delete copy.startNodeId; return copy; });
    expect(connectRecipeZones(p, [p.zones[0]!.id], buildSiteFrame(p)).gaps.join('')).toContain('已确认入口');
  });

  it('uses the activity road width without silently narrowing it', () => {
    const p = plan();
    const activity = { roads: [{ role: 'main', widthM: 6 }] } as Parameters<typeof buildRecipeRoads>[0]['activity'];
    const result = buildRecipeRoads({ plan: p, frame: buildSiteFrame(p), activity, seed: 42 });
    expect(result.routes[0]!.widthM).toBe(6);
    expect(buildRecipeRoads({ plan: p, frame: buildSiteFrame(p), activity, seed: 42, widthM: 31 }).routes).toEqual([]);
  });

  it('identifies a branch endpoint and access node that depend on another road', () => {
    const p = plan();
    const source = generate(p).routes[0]!;
    const branch = { ...source, id: '00000000-0000-4000-8000-000000000004', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] };
    p.routes = [source, branch];
    p.nodes.push({ id: '00000000-0000-4000-8000-000000000005', kind: 'both', name: '中途出入口', position: { x: 0, y: 8 }, notes: '' });
    const dependencies = recipeRoadDependents(p, source.id);
    expect(dependencies.routeIds).toContain(branch.id);
    expect(dependencies.nodeIds).toContain(p.nodes[1]!.id);
  });
});
