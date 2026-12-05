// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../../../lib/test-support-memory-storage';
import { sitePlanLocalStorageKey } from '../lib/site-plan-local-store';
import {
  createInMemorySitePlanStore,
  type SitePlanPersistence,
  type SitePlanVersioned,
} from '../lib/site-plan-store';
import {
  resetSharedPlanVersionStoreForTests,
  sharedPlanVersionStore,
  usePlanVersionStore,
  type PlanVersionStoreSlot,
} from './plan-version-store';
import type { SitePlanData, SitePlanSnapshot } from '../../../../supabase/functions/_shared/site-plan';

function sampleData(): SitePlanData {
  return {
    schemaVersion: 1,
    anchor: { lng: 120.1443, lat: 30.2459, crs: 'gcj-02', source: 'picker' },
    boundary: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 120 },
      { x: 0, y: 120 },
    ],
    zones: [],
    facilities: [],
    routes: [],
    nodes: [],
    workers: [],
  };
}

function snapshot(revision: number, planId = '99999999-9999-4999-8999-999999999999'): SitePlanSnapshot {
  return {
    planId,
    projectId: '88888888-8888-4888-8888-888888888888',
    revision,
    updatedAt: '2026-12-05T05:00:00.000Z',
    data: sampleData(),
  };
}

/** 延迟可控的假 store：load 的 resolve 时机由测试决定，用来看清「换槽不残留 / 迟到不回写」。 */
function deferredStore(): {
  store: SitePlanPersistence;
  calls: string[];
  resolve: (projectId: string, state: SitePlanVersioned) => void;
  reject: (projectId: string, error: unknown) => void;
} {
  const calls: string[] = [];
  const waiting = new Map<string, { resolve: (s: SitePlanVersioned) => void; reject: (e: unknown) => void }>();
  return {
    calls,
    store: {
      load(projectId: string) {
        calls.push(projectId);
        return new Promise<SitePlanVersioned>((resolve, reject) => {
          waiting.set(projectId, { resolve, reject });
        });
      },
      async save() {
        throw new Error('本片只读：写侧未接');
      },
    },
    resolve(projectId, state) {
      waiting.get(projectId)?.resolve(state);
    },
    reject(projectId, error) {
      waiting.get(projectId)?.reject(error);
    },
  };
}

function Probe({ projectId, store, capture }: { projectId: string | null; store?: SitePlanPersistence; capture?: (slot: PlanVersionStoreSlot) => void }) {
  const slot = usePlanVersionStore(projectId, store);
  capture?.(slot);
  return (
    <div>
      <span data-testid="status">{slot.status}</span>
      <span data-testid="planId">{slot.state?.snapshot?.planId ?? 'null'}</span>
      <span data-testid="revision">{slot.state ? String(slot.state.revision) : 'null'}</span>
    </div>
  );
}

afterEach(() => {
  cleanup();
  resetSharedPlanVersionStoreForTests();
  vi.restoreAllMocks();
});

describe('usePlanVersionStore（F4-1 只读装配槽）', () => {
  it('有槽位时按槽装载，空 store 落到 ready + 空行（不编造 planId）', async () => {
    const store = createInMemorySitePlanStore();
    render(<Probe projectId="proj-1" store={store} />);
    expect(screen.getByTestId('status').textContent).toBe('loading');
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('status').textContent).toBe('ready');
    expect(screen.getByTestId('planId').textContent).toBe('null');
    expect(screen.getByTestId('revision').textContent).toBe('0');
  });

  it('store 里已有发号快照时，state 带出 planId 与已确认 revision', async () => {
    const store = createInMemorySitePlanStore();
    await store.save('proj-1', snapshot(1), 0);
    render(<Probe projectId="proj-1" store={store} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('status').textContent).toBe('ready');
    expect(screen.getByTestId('planId').textContent).toBe('99999999-9999-4999-8999-999999999999');
    expect(screen.getByTestId('revision').textContent).toBe('1');
  });

  it('换槽立即回 loading 且不残留上一槽的 state', async () => {
    const { store, resolve } = deferredStore();
    const { rerender } = render(<Probe projectId="proj-1" store={store} />);
    await act(async () => {
      resolve('proj-1', { revision: 3, snapshot: snapshot(3), dirty: false, sceneRevision: undefined });
      await Promise.resolve();
    });
    expect(screen.getByTestId('planId').textContent).toBe('99999999-9999-4999-8999-999999999999');
    rerender(<Probe projectId="proj-2" store={store} />);
    // 新槽结果未回：必须看不到上一槽的 planId。
    expect(screen.getByTestId('status').textContent).toBe('loading');
    expect(screen.getByTestId('planId').textContent).toBe('null');
    expect(screen.getByTestId('revision').textContent).toBe('null');
  });

  it('迟到的旧槽 load 结果不回写到新槽', async () => {
    const { store, resolve } = deferredStore();
    const { rerender } = render(<Probe projectId="proj-1" store={store} />);
    rerender(<Probe projectId="proj-2" store={store} />);
    await act(async () => {
      // 旧槽的结果现在才回来。
      resolve('proj-1', { revision: 7, snapshot: snapshot(7), dirty: false, sceneRevision: undefined });
      await Promise.resolve();
    });
    expect(screen.getByTestId('status').textContent).toBe('loading');
    expect(screen.getByTestId('revision').textContent).toBe('null');
    await act(async () => {
      resolve('proj-2', { revision: 1, snapshot: snapshot(1, '11111111-1111-4111-8111-111111111111'), dirty: false, sceneRevision: undefined });
      await Promise.resolve();
    });
    expect(screen.getByTestId('planId').textContent).toBe('11111111-1111-4111-8111-111111111111');
    expect(screen.getByTestId('revision').textContent).toBe('1');
  });

  it('无槽位（null / 空串）不发起 load，status idle、state null', () => {
    const { store, calls } = deferredStore();
    const { rerender } = render(<Probe projectId={null} store={store} />);
    expect(screen.getByTestId('status').textContent).toBe('idle');
    expect(screen.getByTestId('planId').textContent).toBe('null');
    rerender(<Probe projectId="" store={store} />);
    expect(screen.getByTestId('status').textContent).toBe('idle');
    expect(calls).toEqual([]);
  });

  it('load 抛错落 error + 可读文案，state 为 null，不把异常抛到渲染', async () => {
    const { store, reject } = deferredStore();
    render(<Probe projectId="proj-err" store={store} />);
    await act(async () => {
      reject('proj-err', new Error('读取方案版本失败'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('status').textContent).toBe('error');
    expect(screen.getByTestId('planId').textContent).toBe('null');
  });

  it('缺省用单例 store，跨渲染引用稳定；重置后换新实例', () => {
    const first = sharedPlanVersionStore();
    const second = sharedPlanVersionStore();
    expect(second).toBe(first);
    resetSharedPlanVersionStoreForTests();
    expect(sharedPlanVersionStore()).not.toBe(first);
  });

  it('F4-2b：浏览器侧缺省单例是本机落盘 store——保存会写进 localStorage，换页面重读仍在', async () => {
    const mem = new MemoryStorage();
    Object.defineProperty(window, 'localStorage', { configurable: true, value: mem });
    resetSharedPlanVersionStoreForTests();
    const store = sharedPlanVersionStore();
    await store.save('proj-disk', snapshot(1), 0);
    expect(mem.getItem(sitePlanLocalStorageKey('proj-disk'))).toContain('"v":1');
    // 模拟重新进页面：单例重建后仍从盘上读回同一条快照
    resetSharedPlanVersionStoreForTests();
    const reloaded = await sharedPlanVersionStore().load('proj-disk');
    expect(reloaded.revision).toBe(1);
    expect(reloaded.snapshot?.planId).toBe('99999999-9999-4999-8999-999999999999');
  });
});
