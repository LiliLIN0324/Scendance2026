// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/**
 * 2026-11-28 用户实机：第二轮确认活动范围（画布已有红线）时，任务卡反复报
 * 「画布当前不可写或保存身份变化，未应用；原规划保留。」——重试永远同样失败。
 * 根因：applyWorkflowPlan 自己那道 refusePlanWrite(next, true) 会越过红线默认锁，
 * 但随后 commitPlan 内部的 refusePlanWrite(next) 不带这个豁免，默认锁把写入拦下。
 */
it('agent 确认卡应用范围：画布已有红线且用户没亲手碰过锁时，默认锁不阻断应用', () => {
  const plan = {
    ...createStarterOutdoorPlan(),
    boundary: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }],
  };
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={plan} onPlanChange={commit} />);
  const next = {
    ...plan,
    boundary: [{ x: 5, y: 5 }, { x: 150, y: 5 }, { x: 150, y: 120 }, { x: 5, y: 120 }],
  };
  let ok = false;
  act(() => { ok = ref.current!.applyWorkflowPlan(next, JSON.stringify(plan)); });
  expect(ok).toBe(true);
  expect(commit).toHaveBeenCalledOnce();
  expect(commit.mock.calls[0]![0]!.boundary).toHaveLength(4);
});

/**
 * 2026-12-02 用户实测：生成场地会自动把新场地的建筑与道路写进这一版；
 * 之后换到另一处时，旧口径把「提案里有道路」当成「把旧内容搬到新锚点」，
 * applyWorkflowPlan 直接拒绝——用户只能先把旧场地清空才能换场。
 * 新场地的道路/建筑是新编号、属于新坐标系，不该被当成携带旧内容。
 */
it('换场提案自带新场地的道路与建筑：旧场地内容不必先手动清空也能落地', () => {
  const oldRing = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }];
  const plan = {
    ...createStarterOutdoorPlan(),
    anchor: { lng: 120.1, lat: 30.2, crs: 'gcj-02' as const, source: 'picker' as const },
    boundary: oldRing,
    zones: [{ id: '11111111-1111-4111-8111-111111111111', semantic: 'audience' as const, name: '旧观众区', polygon: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 30 }, { x: 10, y: 30 }], notes: '' }],
    routes: [{ id: '22222222-2222-4222-8222-222222222222', kind: 'pedestrian' as const, name: '旧流线', points: [{ x: 10, y: 40 }, { x: 40, y: 40 }], oneWay: false, notes: '' }],
    buildings: [{ id: 'building:0', points: [{ x: 60, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 40 }, { x: 60, y: 40 }] }],
  };
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={plan} onPlanChange={commit} />);
  const next = {
    ...plan,
    anchor: { ...plan.anchor, lng: plan.anchor.lng + 0.3 },
    boundary: [{ x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 }],
    zones: [],
    facilities: [],
    routes: [{ id: '33333333-3333-4333-8333-333333333333', kind: 'vehicle' as const, carrier: 'vehicle' as const, name: '场地道路 · 主路', points: [{ x: -30, y: 0 }, { x: 30, y: 0 }], oneWay: false, widthM: 3, notes: '' }],
    nodes: [],
    workers: [],
    annotations: [],
    measurements: [],
    vehicles: [],
    buildings: [{ id: 'building:0', points: [{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }, { x: 2, y: 8 }] }],
  };
  let ok = false;
  act(() => { ok = ref.current!.applyWorkflowPlan(next, JSON.stringify(plan)); });
  expect(ok).toBe(true);
  expect(commit).toHaveBeenCalledOnce();
  const applied = commit.mock.calls[0]![0] as SitePlanData;
  expect(applied.zones).toEqual([]);
  expect(applied.routes.map(route => route.id)).toEqual(['33333333-3333-4333-8333-333333333333']);
  expect(applied.buildings?.map(building => building.id)).toEqual(['building:0']);
});

/**
 * 2026-12-02 用户实测：换场落地后按撤销，场地没退回旧场。
 * 换场是一整笔写入，撤销必须整份回到换场前：旧锚点、旧分区、旧流线一起回来。
 */
it('换场写入后撤销：整份退回旧锚点、旧分区与旧流线', () => {
  const oldRing = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }];
  const plan = {
    ...createStarterOutdoorPlan(),
    anchor: { lng: 120.1, lat: 30.2, crs: 'gcj-02' as const, source: 'picker' as const },
    boundary: oldRing,
    zones: [{ id: '11111111-1111-4111-8111-111111111111', semantic: 'audience' as const, name: '旧观众区', polygon: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 30 }, { x: 10, y: 30 }], notes: '' }],
    routes: [{ id: '22222222-2222-4222-8222-222222222222', kind: 'pedestrian' as const, name: '旧流线', points: [{ x: 10, y: 40 }, { x: 40, y: 40 }], oneWay: false, notes: '' }],
  };
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  const view = render(<Canvas ref={ref} plan={plan} onPlanChange={commit} />);
  const next = {
    ...plan,
    anchor: { ...plan.anchor, lng: plan.anchor.lng + 0.3, source: 'lookup' as const },
    boundary: [{ x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 }],
    zones: [],
    routes: [{ id: '33333333-3333-4333-8333-333333333333', kind: 'vehicle' as const, carrier: 'vehicle' as const, name: '场地道路 · 主路', points: [{ x: -30, y: 0 }, { x: 30, y: 0 }], oneWay: false, widthM: 3, notes: '' }],
  };
  let ok = false;
  act(() => { ok = ref.current!.applyWorkflowPlan(next, JSON.stringify(plan)); });
  expect(ok).toBe(true);
  expect(ref.current!.canUndo()).toBe(true);
  // 真实覆盖层会在 onPlanChange 后把新方案回灌成 plan prop。
  act(() => { view.rerender(<Canvas ref={ref} plan={next} onPlanChange={commit} />); });
  expect(ref.current!.canUndo()).toBe(true);
  act(() => { ref.current!.undo(); });
  const restored = commit.mock.calls.at(-1)![0] as SitePlanData;
  expect(restored.anchor).toEqual(plan.anchor);
  expect(restored.boundary).toEqual(oldRing);
  expect(restored.zones.map(zone => zone.name)).toEqual(['旧观众区']);
  expect(restored.routes.map(route => route.name)).toEqual(['旧流线']);
  expect(ref.current!.canRedo()).toBe(true);
});

it('换场提案原样带着旧场地的分区与流线：仍然拒绝，不静默搬场', () => {
  const oldRing = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }];
  const plan = {
    ...createStarterOutdoorPlan(),
    anchor: { lng: 120.1, lat: 30.2, crs: 'gcj-02' as const, source: 'picker' as const },
    boundary: oldRing,
    zones: [{ id: '11111111-1111-4111-8111-111111111111', semantic: 'audience' as const, name: '旧观众区', polygon: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 30 }, { x: 10, y: 30 }], notes: '' }],
    routes: [{ id: '22222222-2222-4222-8222-222222222222', kind: 'pedestrian' as const, name: '旧流线', points: [{ x: 10, y: 40 }, { x: 40, y: 40 }], oneWay: false, notes: '' }],
  };
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={plan} onPlanChange={commit} />);
  const next = {
    ...plan,
    anchor: { ...plan.anchor, lng: plan.anchor.lng + 0.3 },
    boundary: [{ x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 }],
  };
  let ok = true;
  act(() => { ok = ref.current!.applyWorkflowPlan(next, JSON.stringify(plan)); });
  expect(ok).toBe(false);
  expect(commit).not.toHaveBeenCalled();
});


/**
 * 2026-12-05 C1 / V29：只改参数（实体坐标没变）也是一次真实变更。
 * 原来 applyWorkflowPlan 只看「方案内容相同就返回」，规则变了却被吞掉：
 * 参数改了不落盘，撤销/重做也恢复不了那一版。
 */
it('只改规则不改实体：参数变更必须落盘，撤销/重做恢复同一版', () => {
  const zoneId = '11111111-1111-4111-8111-111111111111';
  const plan = {
    ...createStarterOutdoorPlan(),
    anchor: { lng: 116.4, lat: 39.9, crs: 'gcj-02' as const, source: 'picker' as const },
    boundary: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }],
    zones: [{ id: zoneId, semantic: 'audience' as const, name: '观众区', polygon: [{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 60 }, { x: 10, y: 60 }], notes: '' }],
  };
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={plan} onPlanChange={commit} />);
  const rules = {
    [zoneId]: {
      config: { pattern: 'seating' as const, gapM: 0.2, rowGapM: 0.5, aisleM: 1.2, insetM: 0.3, rotationDeg: 0 },
      managed: {},
    },
  };
  let ok = false;
  act(() => { ok = ref.current!.applyWorkflowPlan(plan, JSON.stringify(plan), rules); });
  expect(ok).toBe(true);
  // 实体没变、规则变了：必须真的写下去。
  expect(commit).toHaveBeenCalled();
  expect(commit.mock.calls[0]![1]).toEqual(rules);
  expect(ref.current!.canUndo()).toBe(true);

  // 撤销回到应用前那一版规则，重做再回到这一版。
  commit.mockClear();
  act(() => { ref.current!.undo(); });
  expect(commit.mock.calls.at(-1)![1]).toEqual({});
  act(() => { ref.current!.redo(); });
  expect(commit.mock.calls.at(-1)![1]).toEqual(rules);
});

it('相同方案确认成功且不产生新的提交', () => {
  const plan = {
    ...createStarterOutdoorPlan(),
    anchor: { lng: 116.4, lat: 39.9, crs: 'gcj-02' as const, source: 'picker' as const },
    boundary: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }],
  };
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={plan} onPlanChange={commit} />);
  let ok = false;
  act(() => { ok = ref.current!.applyWorkflowPlan(plan, JSON.stringify(plan)); });
  expect(ok).toBe(true);
  expect(commit).not.toHaveBeenCalled();
});
