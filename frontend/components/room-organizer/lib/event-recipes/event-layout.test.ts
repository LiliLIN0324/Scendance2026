import { describe, expect, it } from 'vitest';
import { sitePlanDataSchema, type SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { validateWorkflowPlan } from '../outdoor-agent-planning';
import { buildEventLayout, fillExistingRecipeZones } from './event-layout';
import { OFFICIAL_ACTIVITY_IDS } from './activities';
import { buildSiteFrame } from './site-frame';

function plan(): SitePlanData {
  return { ...createStarterOutdoorPlan(), boundary: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 90 }, { x: 0, y: 90 }], zones: [], facilities: [], routes: [], workers: [], nodes: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'entry', name: '入口', position: { x: 60, y: 0 }, verification: 'user-confirmed', notes: '' }] };
}

describe('完整活动配方', () => {
  it.each(OFFICIAL_ACTIVITY_IDS)('%s 产生真实实体与逐区缺口，不修改原方案', async id => {
    const base = plan();
    const frozen = JSON.stringify(base);
    const result = await buildEventLayout({ plan: base, activity: { id, params: { guests: 120 }, rawText: '带手作和休息' }, noPaving: true, limits: { maxFacilities: 250 } });
    expect(result.plan.zones.length).toBeGreaterThan(0);
    expect(result.plan.facilities.length).toBeGreaterThan(0);
    expect(sitePlanDataSchema.safeParse(result.plan).success).toBe(true);
    expect(new Set(result.plan.facilities.map(item => item.id)).size).toBe(result.plan.facilities.length);
    expect(() => validateWorkflowPlan(base, result.plan)).not.toThrow();
    expect(JSON.stringify(base)).toBe(frozen);
    expect(result.report.zones.every(zone => zone.access === 'connected' || zone.completion !== 'complete')).toBe(true);
  });

  it('用户排除项覆盖活动默认分区，未知需求不降级为通用区', async () => {
    const result = await buildEventLayout({ plan: plan(), activity: { id: 'market' }, excluded: ['不要医疗', '不要卫生间'], noPaving: true });
    expect(result.plan.zones.some(zone => /医疗|卫生间/.test(zone.name))).toBe(false);
    const unknown = await buildEventLayout({ plan: plan(), activity: { id: null }, zoneRequests: [{ name: '未知航天操作区' }] });
    expect(unknown.plan.zones).toHaveLength(0);
    expect(unknown.report.gaps.join()).toContain('未找到');
  });

  it('只分区不擅自增加设施；同输入种子返回稳定身份', async () => {
    const input = { plan: plan(), activity: { id: 'market' }, zoneOnly: true, seed: 7 };
    const first = await buildEventLayout(input);
    const second = await buildEventLayout(input);
    expect(first.plan).toEqual(second.plan);
    expect(first.plan.facilities).toHaveLength(0);
    expect(first.rules).toEqual({});
  });

  it('保留既有设施与非目标分区，仅填点名分区', async () => {
    const base = plan();
    base.zones.push({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: '手作区', semantic: 'reserved', purpose: 'service', polygon: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 35 }, { x: 10, y: 35 }], notes: '' });
    base.zones.push({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: '未选分区', semantic: 'reserved', polygon: [{ x: 60, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 35 }, { x: 60, y: 35 }], notes: '' });
    const result = await fillExistingRecipeZones({ plan: base, activity: { id: null }, zoneRequests: [{ name: '手作区' }], noPaving: true });
    // 只填点名区：其它区的每个字段都不动，点名区除新增的 recipe 生成身份外也不动。
    const withoutRecipe = result.plan.zones.map(({ recipe: _recipe, ...zone }) => zone);
    expect(withoutRecipe).toEqual(base.zones);
    expect(result.plan.zones.filter(zone => zone.recipe).map(zone => zone.id)).toEqual([base.zones[0]!.id]);
    expect(result.plan.facilities.length).toBeGreaterThan(0);
    expect(result.plan.facilities.every(item => item.zoneId === base.zones[0]!.id)).toBe(true);
  });

  it('保存的配方基线在刷新后仍保护用户删除与锁定', async () => {
    const first = await buildEventLayout({ plan: plan(), activity: { id: null }, zoneRequests: [{ name: '手作区' }], noPaving: true, limits: { maxFacilities: 80 } });
    const encoded = JSON.parse(JSON.stringify(first.plan)) as SitePlanData;
    expect(encoded.zones[0]!.recipe?.managed).toBeTruthy();
    const removed = encoded.facilities.find(item => item.allocationKey?.includes(':g'))!;
    expect(removed).toBeTruthy();
    encoded.facilities = encoded.facilities.filter(item => item.id !== removed.id);
    const locked = encoded.facilities.find(item => item.allocationKey?.includes(':g'))!;
    locked.locked = true;
    const lockedBefore = JSON.parse(JSON.stringify(locked));
    const result = await fillExistingRecipeZones({ plan: encoded, activity: { id: null }, noPaving: true, limits: { maxFacilities: 80 } });
    expect(result.plan.facilities.some(item => item.id === removed.id)).toBe(false);
    expect(result.plan.facilities.find(item => item.id === locked.id)).toEqual(lockedBefore);
  });

  it('道路与支路有真实宽度，不把所有区都标成已连接', async () => {
    const result = await buildEventLayout({ plan: plan(), activity: { id: 'market' }, noPaving: true, limits: { maxFacilities: 100 } });
    expect(result.plan.routes.some(route => route.purpose === 'road')).toBe(true);
    expect(result.report.roads.every(road => road.widthM > 0 && road.areaM2 > 0)).toBe(true);
    for (const zone of result.report.zones.filter(zone => zone.access === 'unconnected')) expect(zone.completion).not.toBe('complete');
  });

  it('凹形场地和硬障碍不由包围盒填平', async () => {
    const base = plan();
    base.boundary = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 30 }, { x: 40, y: 30 }, { x: 40, y: 80 }, { x: 0, y: 80 }];
    base.nodes[0]!.position = { x: 20, y: 0 };
    const result = await buildEventLayout({ plan: base, activity: { id: 'market' }, noPaving: true, limits: { maxFacilities: 100 }, hardBlocks: [[{ x: 10, y: 10 }, { x: 25, y: 10 }, { x: 25, y: 20 }, { x: 10, y: 20 }]] });
    expect(() => validateWorkflowPlan(base, result.plan)).not.toThrow();
    expect(sitePlanDataSchema.safeParse(result.plan).success).toBe(true);
  });

  it('没有核对入口时只记录候选朝向，不制造入口', () => {
    const base = { ...plan(), nodes: [] };
    const frame = buildSiteFrame(base);
    expect(frame.entrances[0]!.evidence).toBe('assumed');
    expect(frame.vehicleEntrances).toHaveLength(0);
    expect(frame.assumptions.length).toBeGreaterThan(0);
    expect(base.nodes).toHaveLength(0);
  });
});
