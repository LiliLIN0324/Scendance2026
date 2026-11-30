import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { createStarterOutdoorPlan, readOutdoorProjectRecord, samePlanContent } from './outdoor-project-store';
import { createVenueHandoffSnapshot, discardVenueHandoffPlan, parseVenueHandoffSnapshot, persistVenueHandoffPlan, venueHandoffPlan } from './venue-handoff';

describe('venueHandoffPlan', () => {
  it('copies only the candidate anchor and boundary', () => {
    const source = { ...createStarterOutdoorPlan(), anchor: { lng: 121, lat: 31, crs: 'gcj-02' as const, source: 'picker' as const }, boundary: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], designScope: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 20 }] };
    const result = venueHandoffPlan(source);
    expect(result.anchor).toEqual(source.anchor);
    expect(result.boundary).toEqual(source.boundary);
    expect(result.boundary).not.toBe(source.boundary);
    expect(result.designScope ?? []).toEqual([]);
    expect(result.facilities).toEqual([]);
  });
  it('rejects invalid geometry', () => {
    expect(() => venueHandoffPlan({ ...createStarterOutdoorPlan(), boundary: [{ x: 0, y: 0 }] })).toThrow();
  });
});

describe('persistVenueHandoffPlan', () => {
  let storage: MemoryStorage;
  const candidate = () => ({
    ...createStarterOutdoorPlan(),
    anchor: { lng: 121.5, lat: 31.2, crs: 'gcj-02' as const, source: 'picker' as const },
    boundary: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 0, y: 8 }],
    vehicles: [{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', type: 'coach' as const, count: 3, position: { x: 1, y: 2 }, notes: '旧活动的车' }],
  });
  beforeEach(() => { storage = new MemoryStorage(); });

  it('writes only the whitelisted venue and reads it back for the new activity', () => {
    const handed = persistVenueHandoffPlan('house-11111111-1111-4111-8111-111111111111', '新活动', candidate(), storage);
    const stored = readOutdoorProjectRecord('house-11111111-1111-4111-8111-111111111111', storage);
    expect(stored?.projectId).toBe('house-11111111-1111-4111-8111-111111111111');
    expect(stored?.name).toBe('新活动');
    expect(samePlanContent(stored!.plan, handed)).toBe(true);
    expect(handed.anchor).toEqual(candidate().anchor);
    expect(handed.boundary).toEqual(candidate().boundary);
    // 旧活动的车辆等设计内容不跟着换场走。
    expect(handed.vehicles ?? []).toEqual([]);
  });

  it('leaves nothing behind and refuses to switch when the write fails', () => {
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
    expect(() => persistVenueHandoffPlan('house-22222222-2222-4222-8222-222222222222', '新活动', candidate(), storage))
      .toThrow('新活动的场地未能写入本机存储，原活动未改变。请释放存储空间后重试。');
  });

  it('refuses the switch when the written record cannot be read back identically', () => {
    vi.spyOn(storage, 'getItem').mockReturnValue(null);
    expect(() => persistVenueHandoffPlan('house-33333333-3333-4333-8333-333333333333', '新活动', candidate(), storage))
      .toThrow('新活动的场地写入后核对不一致，原活动未改变。请重试。');
  });
});

describe('discardVenueHandoffPlan', () => {
  it('removes only the record this run wrote', () => {
    const storage = new MemoryStorage();
    const handed = persistVenueHandoffPlan('house-44444444-4444-4444-8444-444444444444', '新活动', createStarterOutdoorPlan(), storage);
    discardVenueHandoffPlan('house-44444444-4444-4444-8444-444444444444', handed, storage);
    expect(readOutdoorProjectRecord('house-44444444-4444-4444-8444-444444444444', storage)).toBeNull();
  });

  it('keeps a record someone else has changed meanwhile', () => {
    const storage = new MemoryStorage();
    const handed = persistVenueHandoffPlan('house-55555555-5555-4555-8555-555555555555', '新活动', createStarterOutdoorPlan(), storage);
    persistVenueHandoffPlan('house-55555555-5555-4555-8555-555555555555', '别人改过', { ...createStarterOutdoorPlan(), boundary: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 0, y: 30 }] }, storage);
    discardVenueHandoffPlan('house-55555555-5555-4555-8555-555555555555', handed, storage);
    expect(readOutdoorProjectRecord('house-55555555-5555-4555-8555-555555555555', storage)?.name).toBe('别人改过');
  });
});

describe('parseVenueHandoffSnapshot', () => {
  const validPlan = () => ({
    ...createStarterOutdoorPlan(),
    anchor: { lng: 121.5, lat: 31.2, crs: 'gcj-02' as const, source: 'picker' as const },
    boundary: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 0, y: 8 }],
  });

  it('returns null for non-object, wrong version, missing plan, or invalid geometry', () => {
    expect(parseVenueHandoffSnapshot(null)).toBeNull();
    expect(parseVenueHandoffSnapshot('not-an-object')).toBeNull();
    expect(parseVenueHandoffSnapshot({ version: 2, plan: {} })).toBeNull();
    expect(parseVenueHandoffSnapshot({ version: 1 })).toBeNull();
    expect(parseVenueHandoffSnapshot({ version: 1, plan: { boundary: [{ x: 0, y: 0 }] } })).toBeNull();
  });

  it('reads back a well-formed snapshot and normalizes a non-string activity id to null', () => {
    const snap = createVenueHandoffSnapshot(validPlan(), 'activity-1');
    const back = parseVenueHandoffSnapshot(snap);
    expect(back?.version).toBe(1);
    expect(back?.sourceActivityId).toBe('activity-1');
    expect(back && samePlanContent(back.plan, snap.plan)).toBe(true);

    const withBadId = parseVenueHandoffSnapshot({ version: 1, sourceActivityId: 7, plan: snap.plan });
    expect(withBadId?.sourceActivityId).toBeNull();
  });
});
