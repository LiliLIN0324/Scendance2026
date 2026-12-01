import { describe, expect, it } from 'vitest';
import type { PlanNode, PlanRoute } from '../../../../supabase/functions/_shared/site-plan';
import {
  buildNode,
  buildRoute,
  buildVehicle,
  buildWorker,
  crossingAddedHint,
  crossingNodeKind,
  detachNodeFromRoutes,
  inferNodeZoneId,
  inferVehicleZoneId,
  inferWorkerZoneId,
  movePlanNode,
  nodeOnRoutes,
  nodeRouteRefs,
  planNodeIssues,
  planWorkerIssues,
  reverseRoute,
  workerRoleSummary,
  workerZoneSummary,
} from './site-plan-routes';
import type { PlanEditIssue } from './site-plan-editing';

const NODE_WEST: PlanNode = { id: 'd4000000-0000-4000-8000-000000000001', kind: 'entry', name: '西门', position: { x: 0, y: 60 }, notes: '' };
const NODE_EAST: PlanNode = { id: 'd4000000-0000-4000-8000-000000000002', kind: 'exit', name: '东出口', position: { x: 200, y: 60 }, notes: '' };
const NODE_LONELY: PlanNode = { id: 'd4000000-0000-4000-8000-000000000003', kind: 'both', name: '北门', position: { x: 100, y: 120 }, notes: '' };

function makeRoute(overrides: Partial<PlanRoute> = {}): PlanRoute {
  return {
    id: 'c3000000-0000-4000-8000-000000000001',
    kind: 'pedestrian',
    name: '入场动线',
    points: [{ x: 0, y: 60 }, { x: 55, y: 60 }, { x: 55, y: 30 }],
    oneWay: true,
    startNodeId: NODE_WEST.id,
    endNodeId: NODE_EAST.id,
    notes: '',
    ...overrides,
  };
}

const BOUNDARY = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 120 }, { x: 0, y: 120 }];
const ZONES = [
  { id: 'a1000000-0000-4000-8000-000000000001', name: '观众区', polygon: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 55 }, { x: 10, y: 55 }] },
  { id: 'a1000000-0000-4000-8000-000000000002', name: '排队区', polygon: [{ x: 12, y: 70 }, { x: 42, y: 70 }, { x: 42, y: 108 }, { x: 12, y: 108 }] },
];

function firstIssue(result: { ok: boolean } & { issue?: PlanEditIssue }): PlanEditIssue {
  expect(result.ok).toBe(false);
  return (result as { ok: false; issue: PlanEditIssue }).issue;
}

describe('site-plan routes / nodes (H2-d)', () => {
  it('builds a route with node-referenced endpoints and rejects bad geometry', () => {
    const ok = buildRoute({
      kind: 'vehicle',
      name: '装卸动线',
      points: [{ x: 200, y: 60 }, { x: 160, y: 60 }],
      startNodeId: NODE_EAST.id,
      endNodeId: NODE_WEST.id,
      widthM: 6,
    }, [NODE_EAST, NODE_WEST]);
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.value.oneWay).toBe(false);
    expect(ok.value.startNodeId).toBe(NODE_EAST.id);
    expect(ok.value.widthM).toBe(6);

    const tooFew = buildRoute({ kind: 'pedestrian', name: 'X', points: [{ x: 0, y: 0 }] });
    expect(firstIssue(tooFew).code).toBe('too-few-vertices');

    const dup = buildRoute({ kind: 'pedestrian', name: 'X', points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 0 }] });
    expect(firstIssue(dup).code).toBe('duplicate-vertex');

    const out = buildRoute({ kind: 'pedestrian', name: 'X', points: [{ x: 6000, y: 0 }, { x: 0, y: 0 }] });
    expect(firstIssue(out).code).toBe('out-of-range');

    const dangling = buildRoute({ kind: 'pedestrian', name: 'X', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }], startNodeId: 'd9999999-0000-4000-8000-000000000000' }, [NODE_WEST]);
    expect(firstIssue(dangling).code).toBe('unknown-node');
  });

  it('reverses direction and swaps endpoint references while keeping oneWay', () => {
    const route = makeRoute();
    const flipped = reverseRoute(route);
    expect(flipped.points[0]).toEqual({ x: 55, y: 30 });
    expect(flipped.points[flipped.points.length - 1]).toEqual({ x: 0, y: 60 });
    expect(flipped.startNodeId).toBe(NODE_EAST.id);
    expect(flipped.endNodeId).toBe(NODE_WEST.id);
    expect(flipped.oneWay).toBe(true);
    expect(flipped.id).toBe(route.id);
    expect(flipped.kind).toBe(route.kind);
  });

  it('moves a node and routes referencing it follow the new position', () => {
    const route = makeRoute();
    const next = { x: -10, y: 70 };
    const result = movePlanNode(NODE_WEST, next, [route]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.node.position).toEqual(next);
    expect(result.value.routes[0].points[0]).toEqual(next);
    expect(result.value.routes[0].points[2]).toEqual({ x: 55, y: 30 });
    expect(result.value.routes[0].startNodeId).toBe(NODE_WEST.id);
  });

  it('rejects a node move that collapses a referenced route', () => {
    // 2 点路线两端都引用同一节点：移动节点会让两点重合。
    const loopish = makeRoute({ points: [{ x: 0, y: 60 }, { x: 40, y: 60 }], startNodeId: NODE_WEST.id, endNodeId: NODE_WEST.id });
    const result = movePlanNode(NODE_WEST, { x: 10, y: 60 }, [loopish]);
    expect(firstIssue(result).code).toBe('duplicate-vertex');

    const outOfRange = movePlanNode(NODE_WEST, { x: 9000, y: 0 }, []);
    expect(firstIssue(outOfRange).code).toBe('out-of-range');
  });

  it('detaches node references but keeps route geometry when deleting a node', () => {
    const route = makeRoute();
    const [next] = detachNodeFromRoutes(NODE_WEST.id, [route]);
    expect(next?.startNodeId).toBeUndefined();
    expect(next?.endNodeId).toBe(NODE_EAST.id);
    expect(next?.points).toEqual(route.points);
    // 与删除的节点无关的路线原样返回（同一对象，避免无谓 diff）。
    const [untouched] = detachNodeFromRoutes('d4000000-0000-4000-8000-00000000ffff', [route]);
    expect(untouched).toBe(route);
  });

  it('lists node route references and unconnected nodes', () => {
    const route = makeRoute();
    const refs = nodeRouteRefs(NODE_WEST.id, [route]);
    expect(refs.startRoutes).toHaveLength(1);
    expect(refs.endRoutes).toHaveLength(0);

    const issues = planNodeIssues({ nodes: [NODE_WEST, NODE_EAST, NODE_LONELY], routes: [route] });
    expect(issues).toHaveLength(1);
    expect(issues[0].nodeId).toBe(NODE_LONELY.id);
    expect(issues[0].issue.code).toBe('unconnected-node');
  });

  it('treats a node sitting on a route mid-line as connected (2026-11-15 用户反馈)', () => {
    // 交界处自动建的出入口压在动线中段，不引引用也被算作已连接。
    const route = makeRoute();
    const midNode = {
      id: 'd4000000-0000-4000-8000-0000000000aa',
      kind: 'both' as const,
      name: '出入口 1',
      position: { x: 20, y: 60 },
      notes: '动线与场地边界自动交点：默认出入口',
    };
    const onLine = nodeOnRoutes(midNode.position, [route]);
    expect(onLine).toHaveLength(1);
    expect(planNodeIssues({ nodes: [midNode], routes: [route] })).toHaveLength(0);
    // 离开动线 0.9 m 就不算连着（容差 0.5 m）。
    expect(nodeOnRoutes({ x: 20, y: 60.9 }, [route])).toHaveLength(0);
    expect(planNodeIssues({ nodes: [{ ...midNode, position: { x: 20, y: 60.9 } }], routes: [route] })).toHaveLength(1);
  });
});

describe('site-plan workers (H2-d)', () => {
  it('builds a worker with automatic zone attribution and boundary hints', () => {
    const inZone = buildWorker({ role: '安保', count: 2, position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(inZone.ok).toBe(true);
    if (!inZone.ok) return;
    expect(inZone.value.zoneId).toBe(ZONES[0].id);
    expect(inZone.issues).toBeUndefined();

    const explicit = buildWorker({ role: '引导员', count: 1, position: { x: 30, y: 30 }, zoneId: ZONES[1].id }, BOUNDARY, ZONES);
    expect(explicit.ok).toBe(true);
    if (!explicit.ok) return;
    expect(explicit.value.zoneId).toBe(ZONES[1].id);

    const outside = buildWorker({ role: '机动', count: 1, position: { x: 250, y: 60 } }, BOUNDARY, ZONES);
    expect(outside.ok).toBe(true);
    if (!outside.ok) return;
    expect(outside.value.zoneId).toBeUndefined();
    expect(outside.issues?.[0].code).toBe('out-of-boundary');

    const badCount = buildWorker({ role: '安保', count: 0, position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(firstIssue(badCount).code).toBe('out-of-range');

    const badZone = buildWorker({ role: '安保', count: 1, position: { x: 30, y: 30 }, zoneId: 'a9999999-0000-4000-8000-000000000000' }, BOUNDARY, ZONES);
    expect(firstIssue(badZone).code).toBe('unknown-zone');

    const emptyRole = buildWorker({ role: '  ', count: 1, position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(emptyRole.ok).toBe(false);
  });

  it('keeps the bound walk character assetId on the worker', () => {
    const bound = buildWorker(
      { role: '安保', count: 1, position: { x: 30, y: 30 }, assetId: '7a9f1e21-8c34-4d52-a109-b00000000009' },
      BOUNDARY,
      ZONES,
    );
    expect(bound.ok).toBe(true);
    if (!bound.ok) return;
    expect(bound.value.assetId).toBe('7a9f1e21-8c34-4d52-a109-b00000000009');

    const loose = buildWorker({ role: '安保', count: 1, position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(loose.ok).toBe(true);
    if (!loose.ok) return;
    expect(loose.value.assetId).toBeUndefined();
  });

  it('infers the containing zone by point-in-ring', () => {
    expect(inferWorkerZoneId({ x: 30, y: 30 }, ZONES)).toBe(ZONES[0].id);
    expect(inferWorkerZoneId({ x: 20, y: 90 }, ZONES)).toBe(ZONES[1].id);
    expect(inferWorkerZoneId({ x: 150, y: 90 }, ZONES)).toBeUndefined();
  });

  it('summarizes workers by zone and by role', () => {
    const workers = [
      { id: 'e5000000-0000-4000-8000-000000000001', role: '安保', count: 2, position: { x: 30, y: 30 }, zoneId: ZONES[0].id, notes: '' },
      { id: 'e5000000-0000-4000-8000-000000000002', role: '安保', count: 1, position: { x: 20, y: 90 }, zoneId: ZONES[1].id, notes: '' },
      { id: 'e5000000-0000-4000-8000-000000000003', role: '引导员', count: 1, position: { x: 150, y: 90 }, notes: '' },
    ];
    const byZone = workerZoneSummary({ zones: ZONES, workers });
    expect(byZone).toEqual([
      { zoneId: ZONES[0].id, zoneName: '观众区', total: 2, posts: 1 },
      { zoneId: ZONES[1].id, zoneName: '排队区', total: 1, posts: 1 },
      { zoneId: null, zoneName: '未归属分区', total: 1, posts: 1 },
    ]);
    const byRole = workerRoleSummary({ workers });
    expect(byRole).toEqual([
      { role: '安保', total: 3, posts: 2 },
      { role: '引导员', total: 1, posts: 1 },
    ]);
  });

  it('flags workers placed outside the boundary', () => {
    const workers = [
      { id: 'e5000000-0000-4000-8000-000000000001', role: '机动', count: 1, position: { x: 300, y: 60 }, notes: '' },
    ];
    const issues = planWorkerIssues({ boundary: BOUNDARY, workers });
    expect(issues).toHaveLength(1);
    expect(issues[0].workerId).toBe(workers[0].id);
    expect(issues[0].issue.code).toBe('out-of-boundary');
    expect(planWorkerIssues({ boundary: [], workers })).toHaveLength(0);
  });
});

describe('site-plan nodes (buildNode 归属分区)', () => {
  it('builds a node with automatic zone attribution and boundary hints', () => {
    const inZone = buildNode({ kind: 'entry', name: '入口 1', position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(inZone.ok).toBe(true);
    if (!inZone.ok) return;
    expect(inZone.value.zoneId).toBe(ZONES[0].id);
    expect(inZone.issues).toBeUndefined();

    const explicit = buildNode({ kind: 'exit', name: '出口 1', position: { x: 30, y: 30 }, zoneId: ZONES[1].id }, BOUNDARY, ZONES);
    expect(explicit.ok).toBe(true);
    if (!explicit.ok) return;
    expect(explicit.value.zoneId).toBe(ZONES[1].id);

    const outside = buildNode({ kind: 'both', name: '出入口 1', position: { x: 250, y: 60 } }, BOUNDARY, ZONES);
    expect(outside.ok).toBe(true);
    if (!outside.ok) return;
    expect(outside.value.zoneId).toBeUndefined();
    expect(outside.issues?.[0].code).toBe('out-of-boundary');

    const badZone = buildNode({ kind: 'entry', name: '入口 2', position: { x: 30, y: 30 }, zoneId: 'a9999999-0000-4000-8000-000000000000' }, BOUNDARY, ZONES);
    expect(firstIssue(badZone).code).toBe('unknown-zone');

    const outOfRange = buildNode({ kind: 'entry', name: '入口 3', position: { x: 6000, y: 0 } }, BOUNDARY, ZONES);
    expect(firstIssue(outOfRange).code).toBe('out-of-range');

    const emptyName = buildNode({ kind: 'entry', name: '   ', position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(emptyName.ok).toBe(false);
  });

  it('infers the containing zone by point-in-ring', () => {
    expect(inferNodeZoneId({ x: 30, y: 30 }, ZONES)).toBe(ZONES[0].id);
    expect(inferNodeZoneId({ x: 20, y: 90 }, ZONES)).toBe(ZONES[1].id);
    expect(inferNodeZoneId({ x: 150, y: 90 }, ZONES)).toBeUndefined();
  });
});

/**
 * 车辆录入（2026-11-17 #118 补 UI）：与人员同策略，但两处口径故意不同——
 * `modelSlug` 缺省就是「没有模型」（不回落登记表首项），台数上限按契约的 99。
 */
describe('site-plan vehicles (#118)', () => {
  it('builds a vehicle with automatic zone attribution and boundary hints', () => {
    const inZone = buildVehicle({ type: 'business', count: 2, position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(inZone.ok).toBe(true);
    if (!inZone.ok) return;
    expect(inZone.value.type).toBe('business');
    expect(inZone.value.count).toBe(2);
    expect(inZone.value.zoneId).toBe(ZONES[0].id);
    expect(inZone.issues).toBeUndefined();

    const outside = buildVehicle({ type: 'bus', count: 1, position: { x: 250, y: 60 } }, BOUNDARY, ZONES);
    expect(outside.ok).toBe(true);
    if (!outside.ok) return;
    expect(outside.value.zoneId).toBeUndefined();
    expect(outside.issues?.[0].code).toBe('out-of-boundary');
  });

  it('does not invent a model when the entity does not name one', () => {
    const plain = buildVehicle({ type: 'coach', count: 1, position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;
    expect(plain.value.modelSlug).toBeUndefined(); // 缺省 = 待补模型，不回落登记表首项

    const named = buildVehicle({ type: 'daily', count: 1, position: { x: 30, y: 30 }, modelSlug: 'car-park-and-road-vehicle-fleet-city-car-033e3215' }, BOUNDARY, ZONES);
    expect(named.ok).toBe(true);
    if (!named.ok) return;
    expect(named.value.modelSlug).toBe('car-park-and-road-vehicle-fleet-city-car-033e3215');
  });

  it('rejects an unregistered model type and a bad vehicle count', () => {
    const badType = buildVehicle({ type: 'spaceship' as never, count: 1, position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(badType.ok).toBe(false);

    const zero = buildVehicle({ type: 'taxi', count: 0, position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(firstIssue(zero).code).toBe('out-of-range');

    const tooMany = buildVehicle({ type: 'taxi', count: 100, position: { x: 30, y: 30 } }, BOUNDARY, ZONES);
    expect(firstIssue(tooMany).code).toBe('out-of-range'); // 契约上限 99，不照抄人员的 9999

    const far = buildVehicle({ type: 'bike', count: 1, position: { x: 6000, y: 0 } }, BOUNDARY, ZONES);
    expect(firstIssue(far).code).toBe('out-of-range');
  });

  it('caps the bound routes at the contract limit', () => {
    const many = buildVehicle({ type: 'truck', count: 1, position: { x: 30, y: 30 }, routeIds: Array.from({ length: 25 }, (_, index) => `c3000000-0000-4000-8000-${String(index).padStart(12, '0')}`) }, BOUNDARY, ZONES);
    expect(many.ok).toBe(true);
    if (!many.ok) return;
    expect(many.value.routeIds).toHaveLength(20);
  });

  it('infers the containing zone by point-in-ring', () => {
    expect(inferVehicleZoneId({ x: 30, y: 30 }, ZONES)).toBe(ZONES[0].id);
    expect(inferVehicleZoneId({ x: 20, y: 90 }, ZONES)).toBe(ZONES[1].id);
    expect(inferVehicleZoneId({ x: 150, y: 90 }, ZONES)).toBeUndefined();
  });
});

describe('crossingNodeKind：双向不分进出口，单向按进出分入口/出口', () => {
  it('marks a non-one-way crossing as both regardless of entering', () => {
    expect(crossingNodeKind(undefined, true)).toBe('both');
    expect(crossingNodeKind(false, false)).toBe('both');
  });

  it('splits a one-way crossing into entry or exit', () => {
    expect(crossingNodeKind(true, true)).toBe('entry');
    expect(crossingNodeKind(true, false)).toBe('exit');
  });
});

describe('crossingAddedHint：交界处自动补节点的回执（2026-12-01 压缩）', () => {
  const node = (name: string, kind: PlanNode['kind'], index: number): PlanNode => ({
    id: `d4000000-0000-4000-8000-0000000000${String(index).padStart(2, '0')}`,
    kind,
    name,
    position: { x: 0, y: 0 },
    notes: '',
  });

  it('没有新增节点时不出提示（条件不成立就不渲染这一段）', () => {
    expect(crossingAddedHint([])).toBe('');
  });

  it('两只以内报名字，且不再重复类型：名字里已经带了类型', () => {
    const hint = crossingAddedHint([node('出入口 5', 'both', 1), node('出入口 6', 'both', 2)]);
    expect(hint).toContain('「出入口 5」「出入口 6」');
    // 旧写法「出入口 5」（出入口）——括注与名字重复，§九 第 5 条不要。
    expect(hint).not.toContain('（出入口）');
    expect(hint).not.toContain('、');
  });

  it('再多只报数量，句子不随节点数线性变长', () => {
    const many = Array.from({ length: 6 }, (_, index) => node(`出入口 ${index + 1}`, 'both', index + 1));
    const hint = crossingAddedHint(many);
    expect(hint).toContain('6 个节点');
    expect(hint).not.toContain('出入口 1');
  });
});
