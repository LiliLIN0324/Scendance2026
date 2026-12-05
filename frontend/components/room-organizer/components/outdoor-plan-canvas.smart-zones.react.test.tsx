// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import { planPointToPixel } from '../lib/outdoor-plan-canvas';
import { outdoorCorridorStrips } from '../lib/outdoor-event-logic';
import { facilityFootprintRing } from '../lib/site-plan-facilities';
import { planRingsOverlap } from '../lib/site-plan-editing';
import { computeSmartZoneLayout, defaultSmartZoneConfig, type SmartZoneRule, type SmartZoneState } from '../lib/smart-zone-layout';
import type { PlanFacility, PlanPoint, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

const zoneId = '11111111-1111-4111-8111-111111111111';
const prototype: PlanFacility = {
  id: '22222222-2222-4222-8222-222222222222', templateId: 'booth-2x2', name: '展位样例',
  position: { x: 0, y: 0 }, size: { width: 1, depth: 1 }, rotationDeg: 0, notes: '',
};
const polygon = [{ x: -5, y: -4 }, { x: 5, y: -4 }, { x: 5, y: 4 }, { x: 0, y: 5 }, { x: -5, y: 4 }];
function fixture(empty = false) {
  const plan: SitePlanData = {
    ...createStarterOutdoorPlan({ lng: 120, lat: 30, crs: 'gcj-02', source: 'manual' }),
    boundary: [{ x: -30, y: -30 }, { x: 30, y: -30 }, { x: 30, y: 30 }, { x: -30, y: 30 }],
    zones: [{ id: zoneId, semantic: 'audience', name: '观众区', polygon, notes: '' }],
  };
  const rule: SmartZoneRule = { config: defaultSmartZoneConfig('seating'), prototype, managed: {} };
  if (empty) return { plan, rule };
  return computeSmartZoneLayout(plan, zoneId, polygon, rule);
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount(input = fixture(), readOnly = false) {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  const initialRules = { [zoneId]: input.rule };
  function Host() {
    const [plan, setPlan] = useState(input.plan);
    const [smartZones, setSmartZones] = useState<SmartZoneState>(initialRules);
    return <Canvas ref={ref} plan={plan} smartZones={smartZones} generationProjectId="smart-zone-test"
      initialView={{ lng: 120, lat: 30, zoom: 20 }}
      {...(!readOnly ? { onPlanChange: (next: SitePlanData, rules?: SmartZoneState) => {
        commit(next, rules); setPlan(next); setSmartZones(rules ?? {});
      } } : {})} />;
  }
  render(<Host />);
  act(() => { ref.current!.setSnapOn(false); ref.current!.inspectZone(zoneId); ref.current!.setMode('view'); });
  return { ref, commit, initialRules };
}

function point(ref: React.RefObject<OutdoorPlanCanvasHandle>, kind: 'down' | 'move' | 'up', pt: PlanPoint) {
  const viewport = ref.current!.getView();
  ref.current!.pointerFromPlan(kind, { pt, px: planPointToPixel(pt, viewport) }, { button: 0, viewport });
}

it('拖动分区顶点时实时重排，松手只提交一次，撤销和重做同时恢复规则与物料', () => {
  const initial = fixture();
  const { ref, commit } = mount(initial);
  act(() => { point(ref, 'down', polygon[3]); point(ref, 'move', { x: 0, y: 10 }); });
  expect(commit).not.toHaveBeenCalled();
  const preview = ref.current!.getEditVisuals().plan;
  expect(preview.zones[0].polygon).not.toEqual(polygon);
  expect(preview.facilities.length).toBeGreaterThan(initial.plan.facilities.length);
  act(() => { point(ref, 'up', { x: 0, y: 10 }); });
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit.mock.calls[0][0]).toEqual(preview);
  const resultRules = commit.mock.calls[0][1];
  expect(Object.keys(resultRules[zoneId].managed)).toHaveLength(preview.facilities.length);
  act(() => { ref.current!.undo(); });
  expect(ref.current!.getEditVisuals().plan).toEqual(initial.plan);
  expect(ref.current!.getSmartZones()).toEqual({ [zoneId]: initial.rule });
  act(() => { ref.current!.redo(); });
  expect(ref.current!.getEditVisuals().plan).toEqual(preview);
  expect(ref.current!.getSmartZones()).toEqual(resultRules);
});

it('Esc取消拖拽保留原布置与规则，不产生提交', () => {
  const initial = fixture();
  const { ref, commit } = mount(initial);
  act(() => { point(ref, 'down', polygon[3]); point(ref, 'move', { x: 0, y: 10 }); });
  expect(ref.current!.getEditVisuals().plan.facilities.length).toBeGreaterThan(initial.plan.facilities.length);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(commit).not.toHaveBeenCalled();
  expect(ref.current!.getEditVisuals().plan).toEqual(initial.plan);
  expect(ref.current!.getSmartZones()).toEqual({ [zoneId]: initial.rule });
});

it('规则-only更新在零物料状态也可整步撤销，转手动不删除物料', () => {
  const input = fixture(true);
  input.plan.zones[0].polygon = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  input.rule.prototype = { ...prototype, size: { width: 10, depth: 10 } };
  const { ref, commit } = mount(input);
  const changed = { ...input.rule, config: { ...input.rule.config, gapM: 2 } };
  act(() => { expect(ref.current!.setSmartZoneRule(zoneId, changed)).toBe(true); });
  expect(commit).toHaveBeenCalledTimes(1);
  expect(ref.current!.getEditVisuals().plan.facilities).toEqual([]);
  expect(ref.current!.getSmartZones()[zoneId].config.gapM).toBe(2);
  act(() => { ref.current!.undo(); });
  expect(ref.current!.getSmartZones()[zoneId].config.gapM).toBe(input.rule.config.gapM);
  act(() => { ref.current!.setSmartZoneRule(zoneId, null); });
  expect(ref.current!.getSmartZones()).toEqual({});
  expect(ref.current!.getEditVisuals().plan.facilities).toEqual([]);
});

it('现有分区属性卡接出真实启用入口和更新回调', () => {
  const { ref, commit } = mount();
  fireEvent.click(screen.getByRole('button', { name: '布置' }));
  expect(screen.getByRole('region', { name: '分区「观众区」自动排布' })).toBeTruthy();
  const gap = screen.getByRole('spinbutton', { name: '件距（m）' });
  fireEvent.change(gap, { target: { value: '0.8' } });
  fireEvent.click(screen.getByRole('button', { name: '更新排布' }));
  expect(commit).toHaveBeenCalledTimes(1);
  expect(ref.current!.getSmartZones()[zoneId].config.gapM).toBe(0.8);
  const before = ref.current!.getEditVisuals().plan.facilities;
  fireEvent.click(screen.getByRole('button', { name: '转为手动' }));
  expect(ref.current!.getSmartZones()).toEqual({});
  expect(ref.current!.getEditVisuals().plan.facilities).toEqual(before);
});

it.each(['locked', 'read-only'])('%s状态拒绝智能分区写入', mode => {
  const { ref, commit } = mount(fixture(), mode === 'read-only');
  if (mode === 'locked') fireEvent.click(screen.getByTestId('layer-lock-facility'));
  act(() => { expect(ref.current!.setSmartZoneRule(zoneId, fixture().rule)).toBe(false); });
  expect(commit).not.toHaveBeenCalled();
});

it('组合提案同时扩大分区并新增通道时，自动物料避让本次新通道', () => {
  const { ref } = mount();
  const current = ref.current!.getEditVisuals().plan;
  const expanded = current.zones[0].polygon.map((p, index) => index === 3 ? { ...p, y: 10 } : p);
  const route = { id: '33333333-3333-4333-8333-333333333333', kind: 'pedestrian' as const,
    name: '新增通道', points: [{ x: -4, y: 7 }, { x: 4, y: 7 }], widthM: 1, oneWay: false, notes: '' };
  const next: SitePlanData = { ...current, zones: [{ ...current.zones[0], polygon: expanded }], routes: [route] };
  act(() => { expect(ref.current!.applyWorkflowPlan(next, JSON.stringify(current))).toBe(true); });
  const applied = ref.current!.getEditVisuals().plan;
  const strips = outdoorCorridorStrips(route.points, route.widthM);
  expect(applied.routes).toEqual([route]);
  expect(applied.facilities.length).toBeGreaterThan(current.facilities.length);
  expect(applied.facilities.some(item => strips.some(strip => planRingsOverlap(facilityFootprintRing(item), strip)))).toBe(false);
});

it('退出临时测量不吞掉零物料规则修改的撤销与重做', () => {
  const input = fixture(true);
  input.rule.prototype = { ...prototype, size: { width: 100, depth: 100 } };
  const { ref } = mount(input);
  act(() => { ref.current!.setMode('measure'); });
  act(() => { point(ref, 'down', { x: -15, y: -15 }); point(ref, 'up', { x: -15, y: -15 }); });
  act(() => { point(ref, 'down', { x: 15, y: -15 }); point(ref, 'up', { x: 15, y: -15 }); });
  act(() => { ref.current!.pointerFromPlan('contextmenu', null, { button: 2 }); });
  expect(ref.current!.getEditVisuals().plan.measurements).toHaveLength(1);
  act(() => { ref.current!.setSmartZoneRule(zoneId, { ...input.rule, config: { ...input.rule.config, gapM: 2 } }); });
  act(() => { ref.current!.setMode('view'); });
  expect(ref.current!.getEditVisuals().plan.measurements ?? []).toHaveLength(0);
  expect(ref.current!.canUndo()).toBe(true);
  act(() => { ref.current!.undo(); });
  expect(ref.current!.getSmartZones()[zoneId].config.gapM).toBe(input.rule.config.gapM);
  expect(ref.current!.getEditVisuals().plan.measurements ?? []).toHaveLength(0);
  act(() => { ref.current!.redo(); });
  expect(ref.current!.getSmartZones()[zoneId].config.gapM).toBe(2);
  expect(ref.current!.getEditVisuals().plan.measurements ?? []).toHaveLength(0);
});
