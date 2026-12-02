// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { rememberManualVenueShape } from './manual-venue-memory';
import { enuToLngLat } from './outdoor-plan-canvas';
import { peekCachedPlaceShape } from './place-area';

beforeEach(() => {
  const mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
  localStorage.clear();
});

const ANCHOR = { lng: 120.204815, lat: 30.313081 };
const RECT: { x: number; y: number }[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 50 },
  { x: 0, y: 50 },
];

describe('rememberManualVenueShape（#36 红线回写本机记忆编排）', () => {
  it('有效 ENU 环逆投影成经纬度写入，peek 读回标 manual', () => {
    const saved = rememberManualVenueShape({ name: '首章新所', anchor: ANCHOR, boundary: RECT });
    expect(saved).not.toBeNull();
    expect(saved!.source).toBe('manual');
    expect(saved!.polygon).toHaveLength(4);

    const expected = RECT.map(p => {
      const g = enuToLngLat(p.x, p.y, ANCHOR.lng, ANCHOR.lat);
      return [g.lng, g.lat] as [number, number];
    });
    expect(saved!.polygon).toEqual(expected);

    const cached = peekCachedPlaceShape('首章新所', ANCHOR);
    expect(cached).not.toBeNull();
    expect(cached!.source).toBe('manual');
    expect(cached!.polygon).toEqual(expected);
  });

  it('名不足 2 字 / 缺锚点 / 边界不足 3 点 → null，不写缓存', () => {
    expect(rememberManualVenueShape({ name: '甲', anchor: ANCHOR, boundary: RECT })).toBeNull();
    expect(rememberManualVenueShape({ name: null, anchor: ANCHOR, boundary: RECT })).toBeNull();
    expect(rememberManualVenueShape({ name: '首章新所', anchor: null, boundary: RECT })).toBeNull();
    expect(rememberManualVenueShape({ name: '首章新所', anchor: ANCHOR, boundary: RECT.slice(0, 2) })).toBeNull();
    expect(peekCachedPlaceShape('首章新所', ANCHOR)).toBeNull();
  });

  it('坏顶点过滤后仍 ≥3 点才写；过滤后 <3 点返回 null', () => {
    const withBad = [...RECT.slice(0, 3), { x: NaN, y: 20 }];
    const saved = rememberManualVenueShape({ name: '首章新所', anchor: ANCHOR, boundary: withBad });
    expect(saved).not.toBeNull();
    expect(saved!.polygon).toHaveLength(3);

    const tooFew = [{ x: 0, y: 0 }, { x: NaN, y: 0 }, { x: 100, y: NaN }];
    expect(rememberManualVenueShape({ name: '首章新所', anchor: ANCHOR, boundary: tooFew })).toBeNull();
  });
});
