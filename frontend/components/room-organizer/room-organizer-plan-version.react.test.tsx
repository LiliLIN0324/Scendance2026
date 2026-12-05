// @vitest-environment jsdom
/**
 * F4-1 装配护栏（2026-12-05 登记后落码）：
 * 独占壳里 `planVersion` 必须走双路径选择器 `versionViewFor(storeState, record)`，
 * 且 context 要带得出版本化 store 槽（planStore / planStoreState / planStoreStatus）。
 *
 * 钉住的回归：
 * - store 已发号（snapshot.planId 非空）→ 版本视图取 store 的 planId / revision / updatedAt；
 * - store 空行（未发号）→ 回落本机草稿记录，planId 必须为 null（绝不拿 projectId 凑 uuid）；
 * - 未绑定 plan（legacy 草稿）→ planVersion 仍为 null。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { layoutStore } from './hooks/use-layout-store';
import { makeFloor, makeLayout } from './lib/__testfixtures__/fixtures';
import { INITIAL_LAYOUT } from './lib/initial-layout';
import { STORAGE_KEY } from './lib/constants';
import { createStarterOutdoorPlan, saveOutdoorProjectRecord } from './lib/outdoor-project-store';
import { resetVolatileAssistantMemoriesForTests } from './panels/agent-panel';
import { MemoryStorage } from '../../lib/test-support-memory-storage';
import type { RoomEditorContextValue } from './contexts/room-editor-context';
import type { OutdoorPlanOverlayProps } from './components/outdoor-plan-overlay';
import type { SitePlanData, SitePlanSnapshot } from '../../../../supabase/functions/_shared/site-plan';

const mem = new MemoryStorage();
Object.defineProperty(globalThis, 'Storage', { configurable: true, value: MemoryStorage });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: mem });
Object.defineProperty(window, 'localStorage', { configurable: true, value: mem });

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

const captured = vi.hoisted(() => ({ overlay: null as OutdoorPlanOverlayProps | null, ctx: null as RoomEditorContextValue | null }));
vi.mock('./components/outdoor-plan-overlay', async () => {
  const React = await import('react');
  const { useRoomEditor } = await import('./contexts/room-editor-context');
  return {
    default: React.forwardRef(function OverlayMock(props: OutdoorPlanOverlayProps, _ref: React.Ref<unknown>) {
      captured.overlay = props;
      captured.ctx = useRoomEditor();
      return null;
    }),
  };
});

import { RoomOrganizer } from './room-organizer';
import { resetSharedPlanVersionStoreForTests, sharedPlanVersionStore } from './contexts/plan-version-store';

const PLAN_ID = '99999999-9999-4999-8999-999999999999';

function snapshot(revision: number): SitePlanSnapshot {
  return {
    planId: PLAN_ID,
    projectId: '88888888-8888-4888-8888-888888888888',
    revision,
    updatedAt: '2026-12-05T05:00:00.000Z',
    data: createStarterOutdoorPlan(),
  };
}

function seedLayout(id: string) {
  const layout = makeLayout({ id, name: '本地活动', width: 12, height: 9, roof: { style: 'none' }, floors: [makeFloor({ id: 'f', items: [] })] });
  layoutStore.setState({ layout, activeFloorIndex: 0 });
  localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
}

/** 画布把 plan 交回来 = 绑定当前槽位的 plan（与真机「户外 2D 载入/改一下」同一条路径）。 */
async function bindPlan(plan: SitePlanData) {
  await waitFor(() => expect(captured.overlay).not.toBeNull());
  act(() => {
    captured.overlay!.onPlanChange?.(plan);
  });
}

beforeEach(() => {
  resetSharedPlanVersionStoreForTests();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } });
});

afterEach(() => {
  cleanup();
  captured.overlay = null;
  captured.ctx = null;
  layoutStore.setState({ layout: INITIAL_LAYOUT, activeFloorIndex: 0 });
  mem.clear();
  resetVolatileAssistantMemoriesForTests();
  resetSharedPlanVersionStoreForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('store 已发号：版本视图走版本化 store，context 带得出 store 槽', async () => {
  seedLayout('plan-version-store');
  const store = sharedPlanVersionStore();
  await store.save('proj-store', snapshot(1), 0);
  render(<RoomOrganizer outdoorProjectId="proj-store" />);
  await bindPlan(createStarterOutdoorPlan());
  await waitFor(() => expect(captured.ctx?.planStoreStatus).toBe('ready'));
  expect(captured.ctx?.planStore).toBe(store);
  expect(captured.ctx?.planStoreState?.snapshot?.planId).toBe(PLAN_ID);
  expect(captured.ctx?.planVersion).toEqual({
    planId: PLAN_ID,
    revision: 1,
    updatedAt: '2026-12-05T05:00:00.000Z',
    dirty: false,
  });
});

it('store 未发号：回落本机草稿记录，planId 必须是 null（不拿 projectId 凑 uuid）', async () => {
  seedLayout('plan-version-record');
  saveOutdoorProjectRecord(
    {
      v: 1,
      projectId: 'proj-record',
      name: '本地活动',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-04T00:00:00.000Z',
      plan: createStarterOutdoorPlan(),
      remoteRevision: 5,
      unsyncedPlan: false,
    },
    mem,
    false,
  );
  render(<RoomOrganizer outdoorProjectId="proj-record" />);
  await bindPlan(createStarterOutdoorPlan());
  await waitFor(() => expect(captured.ctx?.planStoreStatus).toBe('ready'));
  expect(captured.ctx?.planStoreState?.snapshot).toBeUndefined();
  expect(captured.ctx?.planVersion).toEqual({
    planId: null,
    revision: 5,
    updatedAt: '2026-12-04T00:00:00.000Z',
    dirty: false,
  });
});

it('未绑定 plan 的 legacy 草稿：planVersion 仍为 null，但 store 槽已装配', async () => {
  seedLayout('plan-version-legacy');
  render(<RoomOrganizer />);
  await waitFor(() => expect(captured.ctx).not.toBeNull());
  expect(captured.ctx?.planVersion).toBeNull();
  expect(captured.ctx?.planStore).toBe(sharedPlanVersionStore());
  expect(captured.ctx?.planStoreStatus).toBe('idle');
});
