// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberAholoAsset } from './aholo-assets';
import { PLAN_VENUE_LIMIT, listPlanVenueOptions } from './plan-venue-options';
import { MemoryStorage } from '@/lib/test-support-memory-storage';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day = (month: number, date: number) => Date.UTC(2026, month - 1, date);
const box = (width: number, depth: number) => ({ width, depth, height: 3.6 });

/** 2026-11-30 用户：卡片里的搭配不该是编的，改从真实条目派生。 */
describe('冷启动卡片的场地候选', () => {
  let mem: MemoryStorage;
  beforeEach(() => { mem = new MemoryStorage(); vi.stubGlobal('Storage', MemoryStorage); vi.stubGlobal('localStorage', mem); window.localStorage = mem; localStorage.clear(); });
  afterEach(() => { mem?.clear(); vi.unstubAllGlobals(); });

  it('只收带真实米制尺寸的扫描，新到旧', () => {
    rememberAholoAsset({ assetId: id(1), kind: 'spz', name: '云端高斯 48245ba8', bytes: 10, savedAt: day(11, 8), meters: box(30, 20) });
    rememberAholoAsset({ assetId: id(2), kind: 'spz', name: '本机高斯 6645e211', bytes: 10, savedAt: day(11, 6), meters: box(12.55, 9) });
    rememberAholoAsset({ assetId: id(3), kind: 'spz', name: '没量尺寸的高斯', bytes: 10, savedAt: day(11, 7) });

    expect(listPlanVenueOptions()).toEqual([
      { id: `scan:${id(1)}`, label: '实景扫描 11/08', phrase: '30×20 米', length: 30, depth: 20, source: 'scan', assetId: id(1) },
      { id: `scan:${id(2)}`, label: '实景扫描 11/06', phrase: '12.6×9 米', length: 12.6, depth: 9, source: 'scan', assetId: id(2) },
    ]);
  });

  it('物件模型与没有尺寸的资产都不进候选', () => {
    rememberAholoAsset({ assetId: id(4), kind: 'glb', name: '椅子', bytes: 10, savedAt: day(11, 4), meters: box(1, 1) });
    rememberAholoAsset({ assetId: id(5), kind: 'ply', name: '没量尺寸的高斯', bytes: 10, savedAt: day(11, 3) });
    expect(listPlanVenueOptions()).toEqual([]);
  });

  it('候选最多 6 条，超出的不列', () => {
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      rememberAholoAsset({ assetId: id(n), kind: 'spz', name: `场地 ${n}`, bytes: 10, savedAt: day(11, n), meters: box(10 + n, 8 + n) });
    }
    expect(listPlanVenueOptions()).toHaveLength(PLAN_VENUE_LIMIT);
    expect(listPlanVenueOptions()[0].label).toBe('场地 7');
  });
});
