'use client';

/**
 * F4-1：版本化 plan store 的**只读**装配槽（2026-12-05，用户点名「先解锁前置第一片」）。
 *
 * 目标：把已经写好但生产零引用的 `lib/site-plan-store.ts` 装进工作台上下文，让后续批次
 * 能在 context 里拿到 store 实例与已装载的 `SitePlanVersioned`（planId / revision / updatedAt / dirty）。
 *
 * 边界（接线时不得绕过）：
 * - **只读**：本槽只调 `store.load`，不调 `save`、不落盘、不发 planId。持久发号仍归云端子资源表闸门。
 * - **换槽不残留**：projectId 一变，装载结果立即失效（status 回落 `loading`、state 为 null），
 *   迟到的旧槽 load 结果按 token 丢弃，绝不回写到新槽。
 * - **无槽不装载**：projectId 为 null / 空串时不发起 load，status `idle`、state 为 null。
 * - **load 抛错不崩**：落 `error` + 可读文案，state 为 null，渲染层照常工作。
 */

import { useEffect, useState } from 'react';
import { createLocalStorageSitePlanStore } from '../lib/site-plan-local-store';
import {
  createInMemorySitePlanStore,
  type SitePlanPersistence,
  type SitePlanVersioned,
} from '../lib/site-plan-store';

export type PlanVersionStoreStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface PlanVersionStoreSlot {
  /** store 实例（跨渲染稳定）；后续批次接写侧时从这里拿，不再另起实例。 */
  readonly store: SitePlanPersistence;
  /** 当前槽位已装载的版本化状态；未就绪 / 无槽 / 出错时为 null。 */
  readonly state: SitePlanVersioned | null;
  readonly status: PlanVersionStoreStatus;
  readonly error: string | null;
}

interface LoadedState {
  readonly slotId: string | null;
  readonly status: PlanVersionStoreStatus;
  readonly state: SitePlanVersioned | null;
  readonly error: string | null;
}

const IDLE: LoadedState = { slotId: null, status: 'idle', state: null, error: null };

let shared: SitePlanPersistence | null = null;

/**
 * 工作台默认用的 store 单例：同一页面生命周期内引用稳定，避免换槽时实例漂移。
 * 浏览器侧走本机落盘（`createLocalStorageSitePlanStore`，load 真读 localStorage）；
 * 无 window（SSR / 纯 Node）落回内存版。**写侧仍不自动接**——只读槽只调 load。
 */
export function sharedPlanVersionStore(): SitePlanPersistence {
  if (!shared) {
    shared =
      typeof window === 'undefined' ? createInMemorySitePlanStore() : createLocalStorageSitePlanStore();
  }
  return shared;
}

/** 测试用：丢掉单例，下一次取用得到全新空 store。 */
export function resetSharedPlanVersionStoreForTests(): void {
  shared = null;
}

function slotIdOf(projectId: string | null | undefined): string | null {
  return typeof projectId === 'string' && projectId !== '' ? projectId : null;
}

/**
 * 按槽位装载版本化状态。只读：不 save、不落盘、不构造快照、不发 planId。
 * `store` 可注入（测试 / 将来换云端实现），缺省用单例。
 */
export function usePlanVersionStore(
  projectId: string | null | undefined,
  store?: SitePlanPersistence,
): PlanVersionStoreSlot {
  const resolvedStore = store ?? sharedPlanVersionStore();
  const slotId = slotIdOf(projectId);
  const [loaded, setLoaded] = useState<LoadedState>(IDLE);

  useEffect(() => {
    if (!slotId) {
      setLoaded(IDLE);
      return;
    }
    let cancelled = false;
    setLoaded({ slotId, status: 'loading', state: null, error: null });
    resolvedStore.load(slotId).then(
      state => {
        if (!cancelled) setLoaded({ slotId, status: 'ready', state, error: null });
      },
      error => {
        if (!cancelled) {
          setLoaded({
            slotId,
            status: 'error',
            state: null,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [slotId, resolvedStore]);

  if (!slotId) return { store: resolvedStore, state: null, status: 'idle', error: null };
  // 槽位已换但新结果还没回来：按未就绪算，绝不把上一槽的 state 递给上层。
  if (loaded.slotId !== slotId) {
    return { store: resolvedStore, state: null, status: 'loading', error: null };
  }
  return { store: resolvedStore, state: loaded.state, status: loaded.status, error: loaded.error };
}
