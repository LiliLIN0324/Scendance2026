// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import type { PlanFacility } from '../../../../supabase/functions/_shared/site-plan';

/**
 * 2026-12-04 用户反馈「只能一件一件摆放」「围栏要绕区域一圈」：
 * 画布接线这一层只需证明——属性卡真有入口、点下去真按角度成排 / 沿红线围合、
 * 没有可围的分区或红线时围合钮置灰（不弹假入口）。
 */
const FACILITY_ID = '44444444-4444-4444-8444-444444444444';

function planWith(overrides: { rotationDeg?: number; boundary?: { x: number; y: number }[] } = {}) {
  const plan = createStarterOutdoorPlan();
  const facility: PlanFacility = {
    id: FACILITY_ID,
    templateId: 'oneplan:scale:tent',
    name: '帐篷',
    position: { x: 5, y: 5 },
    rotationDeg: overrides.rotationDeg ?? 0,
    size: { width: 3, depth: 3 },
    notes: '',
  };
  return {
    ...plan,
    boundary: overrides.boundary ?? [],
    facilities: [facility],
  };
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount(overrides: { rotationDeg?: number; boundary?: { x: number; y: number }[] } = {}) {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={planWith(overrides)} onPlanChange={commit} />);
  act(() => {
    ref.current!.pointerFromPlan('contextmenu', { px: { x: 120, y: 120 }, pt: { x: 5, y: 5 } }, { button: 2 });
  });
  act(() => { ref.current!.setInspector(true, 'selection'); });
  return { ref, commit };
}

it('属性卡的「沿角度排 N 件」按当前角度接出 N 件，一条提交', () => {
  const { commit } = mount();
  const button = screen.getByTestId('facility-run-apply');
  expect(button.textContent).toContain('沿角度排 3 件');
  fireEvent.click(button);
  const facilities = commit.mock.calls.at(-1)![0].facilities;
  expect(facilities).toHaveLength(4);
  // 3 m 宽、件距 0：沿 0° 每 3 m 接一件
  expect(facilities.map((f: { position: { x: number } }) => f.position.x)).toEqual([5, 8, 11, 14]);
  expect(facilities.every((f: { rotationDeg: number }) => f.rotationDeg === 0)).toBe(true);
});

it('物件本身是 90° 时，新件跟着这个角度往上接', () => {
  const { commit } = mount({ rotationDeg: 90 });
  fireEvent.click(screen.getByTestId('facility-run-apply'));
  const facilities = commit.mock.calls.at(-1)![0].facilities;
  expect(facilities).toHaveLength(4);
  expect(facilities.every((f: { rotationDeg: number }) => f.rotationDeg === 90)).toBe(true);
  expect(facilities.map((f: { position: { y: number } }) => f.position.y)).toEqual([5, 8, 11, 14]);
});

it('有红线时围合钮可点，沿红线逐边围一圈', () => {
  const boundary = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }];
  const { commit } = mount({ boundary });
  const ring = screen.getByTestId('facility-ring-apply') as HTMLButtonElement;
  expect(ring.disabled).toBe(false);
  expect(ring.textContent).toContain('沿红线围一圈');
  fireEvent.click(ring);
  const facilities = commit.mock.calls.at(-1)![0].facilities;
  // 20 m 边 7 件 + 10 m 边 3 件（按 3 m 四舍五入），两端各一遍 = 20 件，另加原件
  expect(facilities).toHaveLength(21);
  expect(facilities.filter((f: { rotationDeg: number }) => f.rotationDeg === 0)).toHaveLength(8);
  expect(facilities.filter((f: { rotationDeg: number }) => f.rotationDeg === 90)).toHaveLength(3);
});

it('没有分区也没有红线时围合钮置灰，不假装能围', () => {
  mount();
  const ring = screen.getByTestId('facility-ring-apply') as HTMLButtonElement;
  expect(ring.disabled).toBe(true);
  expect(ring.getAttribute('title')).toContain('没有可围');
});
