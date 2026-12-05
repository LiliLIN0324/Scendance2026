// @vitest-environment jsdom
/**
 * 2026-12-05 C4：停车排布整笔落盘。
 * 原来「应用」只写车辆点位，车道与出入口接入车道只活在预览里——刷新/撤销/切流线显隐之后就消失。
 * 这里走真实 UI：选车 → 生成整片车位 → 应用，然后核车辆与道路是否同一笔进方案、撤销是否全部恢复。
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

const vehicleId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const zoneId = '11111111-1111-4111-8111-111111111111';

const basePlan = (): SitePlanData => ({
  ...createStarterOutdoorPlan(),
  anchor: { lng: 120, lat: 30, crs: 'gcj-02' as const, source: 'manual' as const },
  boundary: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }],
  zones: [{
    id: zoneId, name: '停车区', semantic: 'parking', purpose: 'service',
    polygon: [{ x: 5, y: 5 }, { x: 55, y: 5 }, { x: 55, y: 35 }, { x: 5, y: 35 }], notes: '',
  }],
  vehicles: [{ id: vehicleId, type: 'daily', count: 1, position: { x: 30, y: 20 }, notes: '' }],
});

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount(plan: SitePlanData) {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  const view = render(<Canvas ref={ref} plan={plan} onPlanChange={commit} />);
  return { ref, commit, view };
}


it('停车应用：车位与车道同一笔进方案；撤销一次全部恢复', () => {
  const plan = basePlan();
  const { ref, commit, view } = mount(plan);
  let ok = false;
  act(() => { ok = ref.current!.applyParkingLayout(vehicleId); });
  expect(ok).toBe(true);

  expect(commit).toHaveBeenCalled();
  const applied = commit.mock.calls.at(-1)![0] as SitePlanData;
  // 车位进了方案。
  expect(applied.vehicles!.length).toBeGreaterThan(1);
  // 车道与出入口接入车道也在同一笔里——不是只活在预览里。
  expect(applied.routes.length).toBeGreaterThan(0);
  expect(applied.routes.every((route) => route.purpose === 'road' && route.kind === 'vehicle')).toBe(true);
  // 停车位不挂动线：写 routeIds 会让车开始沿路行进。
  expect(applied.vehicles!.every((vehicle) => vehicle.routeIds === undefined)).toBe(true);
  // 原来的那台车被这一排取代。
  expect(applied.vehicles!.some((vehicle) => vehicle.id === vehicleId)).toBe(false);

  // 父级把新方案回灌，再撤销一次：原单车与原道路一起回来。
  view.rerender(<Canvas ref={ref} plan={applied} onPlanChange={commit} />);
  act(() => { ref.current!.undo(); });
  const restored = commit.mock.calls.at(-1)![0] as SitePlanData;
  expect(restored.vehicles!.length).toBe(1);
  expect(restored.vehicles![0]!.id).toBe(vehicleId);
  expect(restored.routes.length).toBe(0);
});

it('道路层锁着时：整笔不落盘，原来的车保留', () => {
  const plan = basePlan();
  const { ref, commit } = mount(plan);
  fireEvent.click(screen.getByTestId('layer-lock-route'));
  let ok = true;
  act(() => { ok = ref.current!.applyParkingLayout(vehicleId); });
  expect(ok).toBe(false);
  expect(commit).not.toHaveBeenCalled();
  expect(ref.current!.getEditVisuals().plan.vehicles!.length).toBe(1);
});
