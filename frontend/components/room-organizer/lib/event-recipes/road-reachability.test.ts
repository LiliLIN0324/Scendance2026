import { describe, expect, it } from 'vitest';
import type { PlanFacility, PlanNode, PlanRoute, PlanZone, SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { checkZoneRoadAccess, isTrustedEntrance, reachableRoads, roadAccessGap } from './road-reachability';

const uid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

const zone: PlanZone = {
  id: uid(1),
  semantic: 'functional',
  name: '餐饮摊位',
  polygon: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }],
  notes: '',
} as unknown as PlanZone;

function road(over: Partial<PlanRoute> & { points: PlanRoute['points'] }): PlanRoute {
  return {
    id: uid(10),
    name: '主路',
    purpose: 'road',
    kind: 'vehicle',
    carrier: 'vehicle',
    oneWay: false,
    widthM: 4,
    notes: '',
    ...over,
  } as PlanRoute;
}

function entrance(over: Partial<PlanNode> = {}): PlanNode {
  return {
    id: uid(20),
    kind: 'entry',
    name: '南门',
    position: { x: -10, y: 5 },
    verification: 'user-confirmed',
    notes: '',
    ...over,
  } as PlanNode;
}

function facility(name: string, x: number, y: number): PlanFacility {
  return {
    id: uid(30),
    templateId: 'oneplan:scale-fg:table',
    name,
    position: { x, y },
    size: { width: 2, depth: 4 },
    rotationDeg: 0,
    notes: '',
  } as PlanFacility;
}

function planOf(over: Partial<SitePlanData>): SitePlanData {
  return {
    id: uid(1),
    name: '测试场地',
    zones: [zone],
    facilities: [],
    routes: [],
    nodes: [],
    ...over,
  } as unknown as SitePlanData;
}

const mainRoad = road({ id: uid(10), points: [{ x: -10, y: 5 }, { x: 0, y: 5 }] });

describe('C5 道路可达验算', () => {
  it('V24 正例：核对过的入口连着同一条路网，路接到分区接口 → 接通', () => {
    const plan = planOf({ routes: [mainRoad], nodes: [entrance({ id: uid(20) })] });
    const result = checkZoneRoadAccess(plan, zone);
    expect(result.status).toBe('connected');
    expect(result.entryNodeId).toBe(uid(20));
    expect(result.interfaces).toHaveLength(1);
    expect(result.interfaces[0]!.blocked).toBe(false);
    expect(roadAccessGap(result)).toBeNull();
  });

  it('V24 伪连接：入口挂在另一条不连通的路上 → 几何断开', () => {
    const other = road({ id: uid(11), name: '孤路', points: [{ x: 40, y: 5 }, { x: 60, y: 5 }] });
    const plan = planOf({
      routes: [mainRoad, other],
      nodes: [entrance({ id: uid(20), position: { x: 40, y: 5 } })],
    });
    const result = checkZoneRoadAccess(plan, zone);
    expect(result.status).toBe('disconnected');
    expect(result.reason).toContain('不连通');
    expect(result.entryNodeId).toBeNull();
  });

  it('V24 孤立道路：没有任何入口依据 → 依据不足，不报已接通', () => {
    const plan = planOf({ routes: [mainRoad], nodes: [] });
    const result = checkZoneRoadAccess(plan, zone);
    expect(result.status).toBe('unknown-basis');
    expect(roadAccessGap(result)).toContain('依据不足');
  });

  it('V21 只给未核对节点：不造依据，也不报已接入', () => {
    const plan = planOf({ routes: [mainRoad], nodes: [entrance({ id: uid(20), verification: 'unverified' })] });
    const result = checkZoneRoadAccess(plan, zone);
    expect(result.status).toBe('unknown-basis');
    expect(result.entryNodeId).toBeNull();
  });

  it('只有动线没有实体道路：旧动线不升级成建成道路', () => {
    const flow = road({ id: uid(12), purpose: 'flow', kind: 'pedestrian', points: [{ x: -10, y: 5 }, { x: 0, y: 5 }] });
    const plan = planOf({ routes: [flow], nodes: [entrance({ id: uid(20) })] });
    const result = checkZoneRoadAccess(plan, zone);
    expect(result.status).toBe('unknown-basis');
  });

  it('V24 封口：接口被物料堵住 → 不算接通', () => {
    const plan = planOf({
      routes: [mainRoad],
      nodes: [entrance({ id: uid(20) })],
      facilities: [facility('大屏 1', 0.2, 5)],
    });
    const result = checkZoneRoadAccess(plan, zone);
    expect(result.status).toBe('disconnected');
    expect(result.interfaces[0]!.blocked).toBe(true);
    expect(result.interfaces[0]!.blockers).toContain('大屏 1');
  });

  it('V24 不同层：同层没有实体道路 → 不连通', () => {
    const upper = road({ id: uid(13), levelId: 'level-2', points: [{ x: -10, y: 5 }, { x: 0, y: 5 }] });
    const plan = planOf({ routes: [upper], nodes: [entrance({ id: uid(20) })] });
    const result = checkZoneRoadAccess(plan, zone);
    expect(result.status).toBe('disconnected');
    expect(result.reason).toContain('同层');
  });

  it('V24 前后双侧接口：两条路分别接前后两侧，分别报出来', () => {
    const front = road({ id: uid(14), name: '前路', points: [{ x: 20, y: 5 }, { x: 30, y: 5 }] });
    const back = road({ id: uid(15), name: '后路', points: [{ x: -10, y: 5 }, { x: 0, y: 5 }] });
    const plan = planOf({
      routes: [front, back],
      nodes: [entrance({ id: uid(20), position: { x: 30, y: 5 } })],
    });
    const result = checkZoneRoadAccess(plan, zone);
    expect(result.interfaces).toHaveLength(2);
    expect(result.interfaces.map(item => item.side).sort()).toEqual(['back', 'front']);
    expect(result.status).toBe('connected');
  });

  it('端点在容差内才算接上：差半米以外的断开路不连', () => {
    const plan = planOf({
      routes: [road({ id: uid(16), points: [{ x: -10, y: 5 }, { x: 0, y: 5 }] })],
      nodes: [entrance({ id: uid(20), position: { x: -10.9, y: 5 } })],
    });
    expect(reachableRoads(plan.routes!, plan.nodes!).size).toBe(0);
  });

  it('出口节点不算入口依据', () => {
    expect(isTrustedEntrance(entrance({ kind: 'exit' }))).toBe(false);
    expect(isTrustedEntrance(entrance({ kind: 'both' }))).toBe(true);
    expect(isTrustedEntrance(entrance({ verification: undefined }))).toBe(false);
  });
});
