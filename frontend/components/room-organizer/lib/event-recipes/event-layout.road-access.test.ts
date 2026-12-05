/**
 * 2026-12-05 C5 接线层验收：event-layout 的接入判定改走共享道路可达验算。
 * 模块自身的几何负例在 road-reachability.test.ts；这里验的是引擎把三种状态如实写进回执。
 */
import { describe, expect, it } from 'vitest';
import type { PlanFacility, PlanNode, PlanRoute, SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { fillExistingRecipeZones } from './event-layout';

const ENTRY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ZONE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ROAD_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const BLOCKER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function entryNode(patch: Partial<PlanNode> = {}): PlanNode {
  return { id: ENTRY_ID, kind: 'entry', name: '入口', position: { x: 60, y: 0 }, verification: 'user-confirmed', notes: '', ...patch };
}

function planWith(patch: Partial<SitePlanData> = {}): SitePlanData {
  return {
    ...createStarterOutdoorPlan(),
    boundary: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 90 }, { x: 0, y: 90 }],
    zones: [{ id: ZONE_ID, name: '保持畅通', semantic: 'reserved', purpose: 'service', polygon: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 35 }, { x: 10, y: 35 }], notes: '' }],
    facilities: [],
    routes: [],
    workers: [],
    nodes: [entryNode()],
    ...patch,
  };
}

/** 从已确认入口出发、穿过分区上边界的实体道路。 */
function roadFromEntry(patch: Partial<PlanRoute> = {}): PlanRoute {
  return {
    id: ROAD_ID,
    kind: 'pedestrian',
    purpose: 'road',
    carrier: 'walk',
    name: '人行主通路',
    points: [{ x: 60, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 22 }],
    widthM: 3,
    oneWay: false,
    startNodeId: ENTRY_ID,
    notes: '',
    ...patch,
  };
}

async function fill(plan: SitePlanData) {
  const result = await fillExistingRecipeZones({ plan, activity: { id: null }, noPaving: true, limits: { maxFacilities: 80 } });
  return result.report.zones[0]!;
}

describe('C5 接线：接入判定走共享道路可达验算', () => {
  it('接到已确认入口出发的实体道路：判定 connected，不写接入缺口', async () => {
    const zone = await fill(planWith({ routes: [roadFromEntry()] }));
    expect(zone.access).toBe('connected');
    expect(zone.gaps.join('')).not.toContain('道路可达依据不足');
    expect(zone.gaps.join('')).not.toContain('尚未接通实体道路');
  });

  it('只有动线时按依据不足记，动线不升级成建成道路', async () => {
    const zone = await fill(planWith({ routes: [roadFromEntry({ purpose: 'flow' })] }));
    expect(zone.access).toBe('unknown-basis');
    expect(zone.gaps.join('')).toContain('道路可达依据不足');
    expect(zone.completion).not.toBe('complete');
  });

  it('入口没核对过时按依据不足记，不当成几何断开', async () => {
    const zone = await fill(planWith({ nodes: [entryNode({ verification: 'unverified' })], routes: [roadFromEntry()] }));
    expect(zone.access).toBe('unknown-basis');
    expect(zone.gaps.join('')).toContain('道路可达依据不足');
  });

  it('道路不在入口路网时判定断开，如实记缺口', async () => {
    const zone = await fill(planWith({ routes: [roadFromEntry({ startNodeId: undefined, points: [{ x: 45, y: 12 }, { x: 25, y: 12 }, { x: 25, y: 22 }] })] }));
    expect(zone.access).toBe('unconnected');
    expect(zone.gaps.join('')).toContain('尚未接通实体道路');
    expect(zone.completion).not.toBe('complete');
  });

  it('接口被物料封住时判定断开，如实记缺口', async () => {
    const blocker: PlanFacility = { id: BLOCKER_ID, templateId: 'crate', name: '挡路箱', position: { x: 25, y: 8 }, rotationDeg: 0, size: { width: 4, depth: 2 }, notes: '' };
    const zone = await fill(planWith({ facilities: [blocker], routes: [roadFromEntry()] }));
    expect(zone.access).toBe('unconnected');
    expect(zone.gaps.join('')).toContain('尚未接通实体道路');
  });

  it('不同层的路不算接到这个分区', async () => {
    const zone = await fill(planWith({ routes: [roadFromEntry({ levelId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' })] }));
    expect(zone.access).toBe('unconnected');
    expect(zone.gaps.join('')).toContain('尚未接通实体道路');
  });
});
