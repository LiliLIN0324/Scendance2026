import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../../lib/test-support-memory-storage';
import {
  createLocalStorageSitePlanStore,
  sitePlanLocalStorageKey,
} from './site-plan-local-store';
import { SitePlanStoreError } from './site-plan-store';
import type { KeyValueStorage } from './outdoor-project-store';
import type { SitePlanData, SitePlanSnapshot } from '../../../../supabase/functions/_shared/site-plan';

const PLAN_ID = '99999999-9999-4999-8999-999999999999';
const OTHER_PLAN_ID = '11111111-1111-4111-8111-111111111111';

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

function snapshot(revision = 1, planId = PLAN_ID): SitePlanSnapshot {
  return {
    planId,
    revision,
    updatedAt: '2026-12-05T05:00:00.000Z',
    data: sampleData(),
  };
}

/** 写盘失败 / 读盘抛错的假存储。seedStorage 用来预置旧版本（模拟「已有旧版本但新写入失败」）。 */
function failingStorage(mode: 'read' | 'write', error: Error, seedStorage?: KeyValueStorage): KeyValueStorage {
  const inner = seedStorage ?? new MemoryStorage();
  return {
    getItem(key: string) {
      if (mode === 'read') throw error;
      return inner.getItem(key);
    },
    setItem(key: string, value: string) {
      if (mode === 'write') throw error;
      inner.setItem(key, value);
    },
    removeItem(key: string) {
      inner.removeItem(key);
    },
  };
}

function quotaError(): Error {
  const error = new Error('quota');
  error.name = 'QuotaExceededError';
  return error;
}

function rawOf(storage: KeyValueStorage, projectId: string): string | null {
  return storage.getItem(sitePlanLocalStorageKey(projectId));
}

describe('createLocalStorageSitePlanStore（F4-2a 本机落盘）', () => {
  it('桶里没有记录：load 回空行（revision 0 / 无快照 / 不 dirty），且不写任何 key', async () => {
    const storage = new MemoryStorage();
    const store = createLocalStorageSitePlanStore(storage);
    const state = await store.load('proj-empty');
    expect(state).toEqual({ revision: 0, snapshot: undefined, dirty: false, sceneRevision: undefined });
    expect(storage.length).toBe(0);
  });

  it('保存后能原样读回：revision 1、planId 不变、dirty 恒 false、sceneRevision 对齐记录', async () => {
    const storage = new MemoryStorage();
    const store = createLocalStorageSitePlanStore(storage, () => new Date('2026-12-05T06:00:00.000Z'));
    const saved = await store.save('proj-1', snapshot(1), 0, 7);
    expect(saved).toEqual({ revision: 1, updatedAt: '2026-12-05T06:00:00.000Z' });
    const state = await store.load('proj-1');
    expect(state.revision).toBe(1);
    expect(state.dirty).toBe(false);
    expect(state.sceneRevision).toBe(7);
    expect(state.snapshot?.planId).toBe(PLAN_ID);
    expect(state.snapshot?.revision).toBe(1);
    expect(state.snapshot?.data.zones).toEqual([]);
    expect(rawOf(storage, 'proj-1')).toContain('"v":1');
  });

  it('版本单调：连续保存 revision 逐次 +1，传入的 revision 被盘上版本覆盖', async () => {
    const storage = new MemoryStorage();
    const store = createLocalStorageSitePlanStore(storage);
    expect((await store.save('proj-2', snapshot(9), 0)).revision).toBe(1);
    expect((await store.save('proj-2', snapshot(9), 1)).revision).toBe(2);
    const state = await store.load('proj-2');
    expect(state.revision).toBe(2);
    expect(state.snapshot?.revision).toBe(2);
  });

  it('baseRevision 与盘上不一致：抛 REVISION_CONFLICT，盘上版本一个字节不动', async () => {
    const storage = new MemoryStorage();
    const store = createLocalStorageSitePlanStore(storage);
    await store.save('proj-3', snapshot(1), 0);
    const before = rawOf(storage, 'proj-3');
    await expect(store.save('proj-3', snapshot(1), 0)).rejects.toBeInstanceOf(SitePlanStoreError);
    await expect(store.save('proj-3', snapshot(1), 0)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect(rawOf(storage, 'proj-3')).toBe(before);
    expect((await store.load('proj-3')).revision).toBe(1);
  });

  it('快照没有 planId / planId 不是 uuid：拒存 INVALID_SNAPSHOT（本机不发号不凑 uuid）', async () => {
    const storage = new MemoryStorage();
    const store = createLocalStorageSitePlanStore(storage);
    const noId = { ...snapshot(1), planId: undefined } as unknown as SitePlanSnapshot;
    await expect(store.save('proj-4', noId, 0)).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
    const fakeId = { ...snapshot(1), planId: 'proj-4' } as unknown as SitePlanSnapshot;
    await expect(store.save('proj-4', fakeId, 0)).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
    expect(rawOf(storage, 'proj-4')).toBeNull();
  });

  it('planId 与已存不同：拒覆盖并提示另存，盘上仍是原方案', async () => {
    const storage = new MemoryStorage();
    const store = createLocalStorageSitePlanStore(storage);
    await store.save('proj-5', snapshot(1, PLAN_ID), 0);
    await expect(store.save('proj-5', snapshot(1, OTHER_PLAN_ID), 1)).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
    expect((await store.load('proj-5')).snapshot?.planId).toBe(PLAN_ID);
  });

  it('盘上是坏 JSON：load 抛 INVALID_SNAPSHOT（不当空行），save 也不覆盖坏资料', async () => {
    const storage = new MemoryStorage();
    storage.setItem(sitePlanLocalStorageKey('proj-6'), '{"v":1,"projectId":"proj-6","snapshot":');
    const store = createLocalStorageSitePlanStore(storage);
    await expect(store.load('proj-6')).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
    const before = rawOf(storage, 'proj-6');
    await expect(store.save('proj-6', snapshot(1), 0)).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
    expect(rawOf(storage, 'proj-6')).toBe(before);
  });

  it('信封结构对但快照不合契约：load 抛 INVALID_SNAPSHOT，不静默降级成空行', async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      sitePlanLocalStorageKey('proj-7'),
      JSON.stringify({ v: 1, projectId: 'proj-7', snapshot: { planId: PLAN_ID, revision: 1, data: { schemaVersion: 1 } }, savedAt: 'x' }),
    );
    const store = createLocalStorageSitePlanStore(storage);
    await expect(store.load('proj-7')).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
  });

  it('桶里是别的项目：不并入（抛错），不被当成空行再覆盖', async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      sitePlanLocalStorageKey('proj-8'),
      JSON.stringify({ v: 1, projectId: 'proj-other', snapshot: snapshot(1), savedAt: '2026-12-05T05:00:00.000Z' }),
    );
    const store = createLocalStorageSitePlanStore(storage);
    await expect(store.load('proj-8')).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
    await expect(store.save('proj-8', snapshot(1), 0)).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
  });

  it('存储不可用（无 window / 被禁）：load 与 save 都抛 STORAGE_UNAVAILABLE，不假装成功', async () => {
    const store = createLocalStorageSitePlanStore(null);
    await expect(store.load('proj-9')).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    await expect(store.save('proj-9', snapshot(1), 0)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
  });

  it('写盘抛配额错误：抛 STORAGE_UNAVAILABLE 且带「空间不够」，盘上旧版本保留', async () => {
    const storage = new MemoryStorage();
    const seed = createLocalStorageSitePlanStore(storage);
    await seed.save('proj-10', snapshot(1), 0);
    const before = rawOf(storage, 'proj-10');
    // 假存储里先灌入旧版本，再让新写入失败，模拟「已有旧版本 + 超配额」
    const seedStorage = new MemoryStorage();
    seedStorage.setItem(sitePlanLocalStorageKey('proj-10'), before!);
    const store = createLocalStorageSitePlanStore(failingStorage('write', quotaError(), seedStorage));
    await expect(store.save('proj-10', snapshot(1), 1)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    await expect(store.save('proj-10', snapshot(1), 1)).rejects.toThrow(/空间不够/);
    expect(seedStorage.getItem(sitePlanLocalStorageKey('proj-10'))).toBe(before);
  });

  it('读盘抛错：load 抛 STORAGE_UNAVAILABLE，不当空行', async () => {
    const store = createLocalStorageSitePlanStore(failingStorage('read', new Error('denied')));
    await expect(store.load('proj-11')).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
  });
});
