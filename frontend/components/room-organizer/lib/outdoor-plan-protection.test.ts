import { expect, it } from 'vitest';
import { createStarterOutdoorPlan } from './outdoor-project-store';
import { checkBoundaryRing } from './site-plan-editing';
import { lngLatToEnu } from './outdoor-plan-canvas';
import { boundaryAtNewAnchor, canReanchorOutdoorPlan, carriesOldFrameEntities, clearPlanBoundary, planForPickedVenue } from './outdoor-plan-protection';
import { trueFootprintBoundary } from './outdoor-venue-sync';
it('空规划允许真实选址；已有入口/物料等不随新地名悄悄搬家，原对象不变', () => {
  const plan = createStarterOutdoorPlan(); const next = { ...plan.anchor!, lng: plan.anchor!.lng + 0.1 };
  expect(canReanchorOutdoorPlan(plan, next)).toBe(true);
  plan.nodes.push({ id: 'entry', name: '入口', kind: 'both', notes: '', position: { x: 0, y: 0 } });
  const before = JSON.stringify(plan);
  expect(canReanchorOutdoorPlan(plan, next)).toBe(false);
  expect(canReanchorOutdoorPlan(plan, plan.anchor!)).toBe(true);
  expect(JSON.stringify(plan)).toBe(before);
});
it('只有车（plan.vehicles）的平面也算有内容：不许整体改锤点把车搬走', () => {
  const plan = createStarterOutdoorPlan();
  plan.vehicles = [
    { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', type: 'coach', count: 3, position: { x: 6, y: 8 }, notes: '' },
  ];
  const moved = { ...plan.anchor!, lng: plan.anchor!.lng + 0.1 };
  const before = JSON.stringify(plan);
  expect(canReanchorOutdoorPlan(plan, moved)).toBe(false);
  // 锤点没变时仍允许重复提交同一锤点（幂等），且判定纯读不改 plan。
  expect(canReanchorOutdoorPlan(plan, plan.anchor!)).toBe(true);
  expect(JSON.stringify(plan)).toBe(before);
});

it('换场提案只带新场地的道路：不算携带旧内容，不必先手动清空', () => {
  const plan = createStarterOutdoorPlan();
  plan.zones.push({ id: '11111111-1111-4111-8111-111111111111', semantic: 'audience', name: '旧观众区', polygon: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }, { x: 1, y: 5 }], notes: '' });
  plan.routes.push({ id: '22222222-2222-4222-8222-222222222222', kind: 'pedestrian', name: '旧流线', points: [{ x: 1, y: 6 }, { x: 5, y: 6 }], oneWay: false, notes: '' });
  const next = {
    ...plan,
    anchor: { ...plan.anchor!, lng: plan.anchor!.lng + 0.3 },
    zones: [],
    routes: [{ id: '33333333-3333-4333-8333-333333333333', kind: 'vehicle' as const, carrier: 'vehicle' as const, name: '场地道路 · 主路', points: [{ x: -10, y: 0 }, { x: 10, y: 0 }], oneWay: false, widthM: 3, notes: '' }],
    buildings: [{ id: 'building:0', points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }] }],
  };
  expect(carriesOldFrameEntities(plan, next)).toBe(false);
});

it('换场提案原样带着旧场地的分区/流线：算携带，仍拦下', () => {
  const plan = createStarterOutdoorPlan();
  plan.zones.push({ id: '11111111-1111-4111-8111-111111111111', semantic: 'audience', name: '旧观众区', polygon: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }, { x: 1, y: 5 }], notes: '' });
  plan.routes.push({ id: '22222222-2222-4222-8222-222222222222', kind: 'pedestrian', name: '旧流线', points: [{ x: 1, y: 6 }, { x: 5, y: 6 }], oneWay: false, notes: '' });
  expect(carriesOldFrameEntities(plan, { ...plan, anchor: { ...plan.anchor!, lng: plan.anchor!.lng + 0.3 } })).toBe(true);
  // 空提案不虚构携带。
  expect(carriesOldFrameEntities(plan, { ...plan, zones: [], routes: [] })).toBe(false);
});

it('旧 plan 不带 vehicles 字段不虚构车：空规划仍可换锤点', () => {
  const plan = createStarterOutdoorPlan();
  delete (plan as { vehicles?: unknown }).vehicles;
  expect(canReanchorOutdoorPlan(plan, { ...plan.anchor!, lng: plan.anchor!.lng + 0.1 })).toBe(true);
});

it('真实面写米制坐标，边界是街区尺度并过红线校验', () => {
  const anchor = { lng: 120.163, lat: 30.25, crs: 'gcj-02' as const, source: 'lookup' as const };
  const footprint = [{ lng: 120.163, lat: 30.25 }, { lng: 120.165, lat: 30.25 }, { lng: 120.165, lat: 30.251 }, { lng: 120.163, lat: 30.251 }];
  const boundary = trueFootprintBoundary([...footprint, footprint[0]!], anchor)!;
  expect(boundary).toHaveLength(4); expect(checkBoundaryRing(boundary).ok).toBe(true); expect(Math.max(...boundary.map(p => p.x))).toBeGreaterThan(150);
});

it('远处场地手画前不改锚点，闭合时一次转换旧视口坐标到新地理原点', () => {
  const oldAnchor = { lng: 120.1, lat: 30.2 }; const next = { lng: 120.5, lat: 30.4 };
  const geos = [{ lng: 120.5, lat: 30.4 }, { lng: 120.501, lat: 30.4 }, { lng: 120.501, lat: 30.401 }, { lng: 120.5, lat: 30.401 }];
  const draft = geos.map(p => lngLatToEnu(p.lng, p.lat, oldAnchor.lng, oldAnchor.lat));
  expect(Math.max(...draft.map(p => p.x))).toBeGreaterThan(30000);
  const converted = boundaryAtNewAnchor(draft, oldAnchor, next);
  expect(converted[0]!.x).toBeCloseTo(0, 3); expect(converted[0]!.y).toBeCloseTo(0, 3);
  expect(checkBoundaryRing(converted).ok).toBe(true);
  expect(oldAnchor).toEqual({ lng: 120.1, lat: 30.2 });
});

// 2026-11-16 用户定稿「换场地就是新场地」：换了地理位置就把旧草稿删掉，不再拒改。
it('换场地：锚点真挪了就清空旧草稿，只留新锚点与新用地红线', () => {
  const plan = createStarterOutdoorPlan();
  plan.nodes.push({ id: 'entry', name: '入口', kind: 'both', notes: '', position: { x: 0, y: 0 } });
  plan.zones.push({ id: '11111111-1111-4111-8111-111111111111', name: '观众区', color: '#888', polygon: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }] } as never);
  plan.facilities.push({ id: '22222222-2222-4222-8222-222222222222', name: '摊位', catalogId: 'booth', position: { x: 2, y: 2 }, rotation: 0 } as never);
  const nextAnchor = { lng: plan.anchor!.lng + 0.1, lat: plan.anchor!.lat, crs: 'gcj-02' as const, source: 'picker' as const };
  const boundary = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }];
  const result = planForPickedVenue(plan, nextAnchor, boundary);
  expect(result.replaced).toBe(true);
  expect(result.cleared).toBe(3);
  expect(result.plan.anchor).toEqual(nextAnchor);
  expect(result.plan.boundary).toEqual(boundary);
  for (const items of [result.plan.zones, result.plan.routes, result.plan.nodes, result.plan.facilities, result.plan.workers]) {
    expect(items).toHaveLength(0);
  }
  // 原对象不被就地改动：撤销与历史快照还靠它。
  expect(plan.zones).toHaveLength(1);
  expect(plan.nodes).toHaveLength(1);
});

it('换场地：车辆跟旧内容一起清掉，不把旧坐标系的活车留在新场地上', () => {
  const plan = createStarterOutdoorPlan();
  plan.vehicles = [
    { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', type: 'business', count: 2, position: { x: 6, y: 8 }, notes: '' },
  ];
  const nextAnchor = { lng: plan.anchor!.lng + 0.1, lat: plan.anchor!.lat, crs: 'gcj-02' as const, source: 'picker' as const };
  const boundary = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }];
  const result = planForPickedVenue(plan, nextAnchor, boundary);
  expect(result.replaced).toBe(true);
  // 清空计数要含车：否则提示条说「没清掉任何东西」，实际车没了。
  expect(result.cleared).toBe(1);
  expect(result.plan.vehicles).toEqual([]);
  // 原对象不被就地改动（撤销与历史快照还靠它）。
  expect(plan.vehicles).toHaveLength(1);
});

// 2026-11-28：标注/测量也画在旧坐标系上——清空计数早把它们算进去，plan 却没清，
// 换场后钉在新场地上（与 #118 车辆同一类漏）。
it('换场地：标注与测量一并清掉，计数与实际清空一致', () => {
  const plan = createStarterOutdoorPlan();
  plan.annotations = [
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'note', name: '备注', text: '舞台在北侧', position: { x: 3, y: 4 }, notes: '' },
  ] as never;
  plan.measurements = [
    { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', kind: 'distance', name: '测量', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }], lengthM: 5, notes: '' },
  ] as never;
  const nextAnchor = { lng: plan.anchor!.lng + 0.1, lat: plan.anchor!.lat, crs: 'gcj-02' as const, source: 'picker' as const };
  const boundary = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }];
  const result = planForPickedVenue(plan, nextAnchor, boundary);
  expect(result.replaced).toBe(true);
  expect(result.cleared).toBe(2);
  expect(result.plan.annotations).toEqual([]);
  expect(result.plan.measurements).toEqual([]);
  expect(plan.annotations).toHaveLength(1);
  expect(plan.measurements).toHaveLength(1);
});

// 2026-12-02 用户实机：「换了一个地方，建筑分区跟着过来了」——建筑足迹是锚点坐标系里的场地事实，
// 换锚点必须跟分区/车一样整批清掉；同一锚点重画红线仍保留（那还是这块地）。
it('换场地：旧场地的建筑足迹随场清掉，不在新锚点上错位重画', () => {
  const plan = createStarterOutdoorPlan();
  plan.buildings = [{ id: 'building:0', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 0, y: 8 }] }];
  const nextAnchor = { lng: plan.anchor!.lng + 0.1, lat: plan.anchor!.lat, crs: 'gcj-02' as const, source: 'picker' as const };
  const boundary = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }];
  const moved = planForPickedVenue(plan, nextAnchor, boundary);
  // 只有建筑（没有分区/物料）也算换场：锚点真挪了，房屋环不许跨场。
  expect(moved.plan.buildings).toEqual([]);
  expect(moved.plan.anchor).toEqual(nextAnchor);
  // 建筑不是用户内容：换场提示不把它算进「清掉 N 项」。
  expect(moved.cleared).toBe(0);
  // 纯函数：原方案不被就地改（撤销还靠它）。
  expect(plan.buildings).toHaveLength(1);
  // 同一锚点原地重画红线：这还是这块地，建筑留着。
  const same = planForPickedVenue(plan, { ...plan.anchor! }, boundary);
  expect(same.replaced).toBe(false);
  expect(same.plan.buildings).toHaveLength(1);
});

it('同一锚点原地重画边界：内容原样保留，只换 boundary', () => {
  const plan = createStarterOutdoorPlan();
  plan.nodes.push({ id: 'entry', name: '入口', kind: 'both', notes: '', position: { x: 0, y: 0 } });
  const boundary = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 0, y: 20 }];
  const result = planForPickedVenue(plan, { ...plan.anchor! }, boundary);
  expect(result.replaced).toBe(false);
  expect(result.cleared).toBe(0);
  expect(result.plan.nodes).toHaveLength(1);
  expect(result.plan.boundary).toEqual(boundary);
});

it('空草稿换场：不报清空项，锚点与红线照样跟着新场地走', () => {  const plan = createStarterOutdoorPlan();
  const nextAnchor = { lng: 120.5, lat: 30.4, crs: 'gcj-02' as const, source: 'picker' as const };
  const boundary = [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 8 }, { x: 0, y: 8 }];
  const result = planForPickedVenue(plan, nextAnchor, boundary);
  expect(result.cleared).toBe(0);
  expect(result.plan.anchor).toEqual(nextAnchor);
  expect(result.plan.boundary).toEqual(boundary);
});

// 2026-11-19 用户实测「用地红线不能整个删掉」：空 boundary 是 schema 允许的起步态（0 或 3–64 点）。
it('整条删除用地红线：只清场地壳与设计范围，已摆内容同一引用、锚点不动', () => {
  const plan = createStarterOutdoorPlan();
  // 起步草稿本来就是 boundary: []，这里显式给一块场地壳，才能验「整条删掉」。
  const square = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 0, y: 20 }];
  const withScope = { ...plan, boundary: square, designScope: square.map(point => ({ ...point })) };
  const cleared = clearPlanBoundary(withScope);
  expect(cleared.boundary).toEqual([]);
  expect(cleared.designScope).toBeUndefined();
  expect(cleared.anchor).toEqual(plan.anchor);
  // 同一引用 = 一个分区/物料都没被复制、没被改写。
  expect(cleared.zones).toBe(plan.zones);
  expect(cleared.facilities).toBe(plan.facilities);
  expect(cleared.routes).toBe(plan.routes);
  expect(cleared.nodes).toBe(plan.nodes);
  expect(cleared.workers).toBe(plan.workers);
  // 纯函数：原 plan 不被改。
  expect(withScope.boundary.length).toBeGreaterThan(0);
  expect(withScope.designScope).toHaveLength(withScope.boundary.length);
});

it('本来就没红线：恒等返回，不产生新对象', () => {
  const plan = createStarterOutdoorPlan();
  const empty = { ...plan, boundary: [], designScope: undefined };
  expect(clearPlanBoundary(empty)).toBe(empty);
});
