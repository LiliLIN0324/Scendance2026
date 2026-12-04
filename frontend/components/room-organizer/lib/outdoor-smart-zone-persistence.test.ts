import { describe, expect, it } from 'vitest';
import { createOutdoorPlanSession } from './outdoor-plan-session';
import {
  copyOutdoorProjectRecord,
  createStarterOutdoorPlan,
  outdoorPlanStorageKey,
  patchOutdoorProjectRemote,
  readOutdoorProjectRecord,
  saveOutdoorProjectRecord,
  type KeyValueStorage,
  type OutdoorProjectRecord,
} from './outdoor-project-store';
import { defaultSmartZoneConfig, type SmartZoneState } from './smart-zone-layout';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

const ZONE = '10000000-0000-4000-8000-000000000001';
const PROTOTYPE = '20000000-0000-4000-8000-000000000001';
function fixture() {
  const plan: SitePlanData = {
    ...createStarterOutdoorPlan(),
    zones: [{ id: ZONE, name: '观众区', semantic: 'audience', notes: '', polygon: [
      { x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }, { x: 0, y: 6 },
    ] }],
  };
  const smartZones: SmartZoneState = { [ZONE]: {
    config: defaultSmartZoneConfig('seating'),
    prototype: { id: PROTOTYPE, templateId: 'oneplan:scale:chair', name: '椅子',
      position: { x: 1, y: 1 }, rotationDeg: 0, size: { width: 0.5, depth: 0.5 }, notes: '' },
    managed: {},
  } };
  const record: OutdoorProjectRecord = { v: 1, projectId: 'smart-persistence', name: '活动',
    createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z', plan, smartZones };
  return { plan, smartZones, record };
}
function storage(): KeyValueStorage {
  const data = new Map<string, string>();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); },
    removeItem: key => { data.delete(key); } };
}

describe('智能分区的本机信封', () => {
  it('零物料规则和几何一起写回，规则不进入 plan；复制草稿携带规则', () => {
    const { plan, smartZones, record } = fixture();
    const store = storage();
    expect(saveOutdoorProjectRecord(record, store).ok).toBe(true);
    const restored = readOutdoorProjectRecord(record.projectId, store)!;
    expect(restored.plan).toEqual(plan);
    expect(restored.plan!.facilities).toHaveLength(0);
    expect(restored.smartZones).toEqual(smartZones);
    expect(restored.plan).not.toHaveProperty('smartZones');
    expect(copyOutdoorProjectRecord(record.projectId, 'copy', store)).toBe(true);
    expect(readOutdoorProjectRecord('copy', store)?.smartZones).toEqual(smartZones);
  });

  it('损坏规则仅停用自动排布，不丢已存几何；规则中的失效分区被剔除', () => {
    const { plan, record } = fixture();
    const store = storage();
    store.setItem(outdoorPlanStorageKey(record.projectId), JSON.stringify({ ...record, smartZones: {
      [ZONE]: { config: { pattern: 'seating', gapM: 'bad' } },
    } }));
    const restored = readOutdoorProjectRecord(record.projectId, store)!;
    expect(restored.plan).toEqual(plan);
    expect(restored.smartZones).toBeUndefined();
    saveOutdoorProjectRecord({ ...record, plan: { ...plan, zones: [] } }, store);
    expect(readOutdoorProjectRecord(record.projectId, store)?.smartZones).toBeUndefined();
  });

  it('异步旧云端回执只改版本指针，保留盘上更新的规则和几何', () => {
    const { plan, record, smartZones } = fixture();
    const store = storage();
    saveOutdoorProjectRecord(record, store);
    const newerRules = { [ZONE]: { ...smartZones[ZONE], config: { ...smartZones[ZONE].config, gapM: 0.8 } } };
    const newerPlan = { ...plan, zones: plan.zones.map(zone => ({ ...zone, name: '新名称' })) };
    saveOutdoorProjectRecord({ ...record, plan: newerPlan, smartZones: newerRules }, store);
    expect(patchOutdoorProjectRemote(record.projectId, { remoteRevision: 8 }, store).ok).toBe(true);
    const restored = readOutdoorProjectRecord(record.projectId, store)!;
    expect(restored.plan).toEqual(newerPlan);
    expect(restored.smartZones).toEqual(newerRules);
    expect(restored.remoteRevision).toBe(8);
  });
});

describe('智能分区的会话内容基线', () => {
  it('规则单独修改仍需落盘，老的仅几何调用保持兼容', () => {
    const { plan, smartZones, record } = fixture();
    const session = createOutdoorPlanSession();
    session.hydrate(record);
    const changed = { [ZONE]: { ...smartZones[ZONE], config: { ...smartZones[ZONE].config, gapM: 0.8 } } };
    expect(session.isPersisted(plan, smartZones)).toBe(true);
    expect(session.isPersisted(plan, changed)).toBe(false);
    expect(session.isPersisted(plan)).toBe(true);
    session.markPersisted(plan, changed);
    expect(session.isPersisted(plan, changed)).toBe(true);
    expect(session.buildRecord({ projectId: record.projectId, plan }).smartZones).toEqual(changed);
    expect(session.buildRecord({ projectId: record.projectId, plan, smartZones: {} }).smartZones).toBeUndefined();
  });

  it('换会话不继承上一活动规则；删除分区后不再携带它的规则', () => {
    const { plan, smartZones, record } = fixture();
    const session = createOutdoorPlanSession();
    session.hydrate(record);
    expect(session.buildRecord({ projectId: record.projectId, plan }).smartZones).toEqual(smartZones);
    expect(session.buildRecord({ projectId: record.projectId, plan: { ...plan, zones: [] } }).smartZones).toBeUndefined();
    session.hydrate({ ...record, projectId: 'second', smartZones: {} });
    expect(session.buildRecord({ projectId: 'second', plan }).smartZones).toBeUndefined();
  });
});
