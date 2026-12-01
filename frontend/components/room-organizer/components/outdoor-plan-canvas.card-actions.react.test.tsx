// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

/**
 * 2026-11-20 审计 K9：单件属性卡缺删除/复制，只有多选卡有——只用属性卡的用户找不到删除，
 * 选中两件时又突然冒出按钮。这里锁的是「单件卡的两个钮真的落到同一个 commit」。
 */
const FACILITY_ID = '11111111-1111-4111-8111-111111111111';
const ZONE_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function planWithOneFacility(): SitePlanData {
  const plan = createStarterOutdoorPlan();
  return {
    ...plan,
    facilities: [{
      id: FACILITY_ID,
      templateId: 'oneplan:scale:tent',
      name: '桁架 1',
      position: { x: 2, y: 2 },
      rotationDeg: 0,
      size: { width: 3, depth: 3 },
      notes: '',
    }],
  };
}

function planWithOneZone(): SitePlanData {
  const plan = createStarterOutdoorPlan();
  return {
    ...plan,
    zones: [{
      id: ZONE_ID,
      semantic: 'reserved',
      name: '展览区',
      polygon: [{ x: 2, y: 2 }, { x: 20, y: 2 }, { x: 20, y: 20 }, { x: 2, y: 20 }],
      event: '',
      notes: '',
    }],
  };
}

function mount() {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={planWithOneFacility()} onPlanChange={commit} />);
  act(() => {
    ref.current!.setInspector(true);
    expect(ref.current!.inspectFacility(FACILITY_ID)).toBe(true);
  });
  return { ref, commit };
}

it('单件卡删除按钮删掉当前设施（同一条 commit）', () => {
  const { commit } = mount();
  fireEvent.click(screen.getByTestId('facility-card-delete'));
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit.mock.calls[0]![0].facilities).toHaveLength(0);
});

it('单件卡复制按钮复制出一件副本并偏移落位', () => {
  const { commit } = mount();
  fireEvent.click(screen.getByTestId('facility-card-copy'));
  expect(commit).toHaveBeenCalledTimes(1);
  const facilities = commit.mock.calls[0]![0].facilities;
  expect(facilities).toHaveLength(2);
  expect(facilities[1].name).toBe('桁架 1 副本');
  expect(facilities[1].id).not.toBe(FACILITY_ID);
  expect(facilities[1].position).not.toEqual(facilities[0].position);
});

it('分区属性卡：室内外三档直写 environment，删除分区走同一条 commit（2026-12-01 激进版）', () => {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={planWithOneZone()} onPlanChange={commit} />);
  const before = ref.current!.getView();
  act(() => {
    ref.current!.setInspector(true);
    expect(ref.current!.inspectZone(ZONE_ID)).toBe(true);
  });
  // 飞到分区：视图中心跟着分区的外接框走（保留同一个画布，不开第二套选中）。
  expect(ref.current!.getView().lng).not.toBeCloseTo(before.lng, 6);
  const card = screen.getByTestId(`zone-row-${ZONE_ID}`);
  expect(ref.current!.inspectZone('no-such-zone')).toBe(false);
  fireEvent.click(within(card).getByRole('button', { name: '室内' }));
  expect(commit.mock.calls.at(-1)![0].zones[0].environment).toBe('indoor');
  fireEvent.click(within(card).getByRole('button', { name: '室外' }));
  expect(commit.mock.calls.at(-1)![0].zones[0].environment).toBe('outdoor');
  fireEvent.click(within(card).getByRole('button', { name: '删除分区' }));
  expect(commit.mock.calls.at(-1)![0].zones).toHaveLength(0);
});

/**
 * 2026-11-20 P1：结果卡「定位到分区」走整组入镜。这里锁两件事：
 * 能找到就回 true（真去改视图），一件都找不到就回 false（不假装动了镜头）。
 */
it('整组入镜：有这组设施时返回 true，全是未知 id 时如实返回 false', () => {
  const { ref } = mount();
  act(() => {
    expect(ref.current!.focusFacilities([FACILITY_ID])).toBe(true);
    expect(ref.current!.focusFacilities([FACILITY_ID, 'not-a-real-id'])).toBe(true);
    expect(ref.current!.focusFacilities(['not-a-real-id'])).toBe(false);
    expect(ref.current!.focusFacilities([])).toBe(false);
  });
});
