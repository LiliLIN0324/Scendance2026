/**
 * R5 验收：一句话 → 完整场地。
 *
 * 口径（派工版 §5 R5 退出条件）：分区来自活动配方、件落在分区内、道路有宽度、
 * 必需区放不下要说缺口、任何件不得越界或跨区重叠。
 */
import { describe, expect, it } from 'vitest';
import type { PlanPoint, SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { planPointInRing, planRingsOverlap } from '../site-plan-editing';
import { buildEventLayout } from './event-layout';
import { facilityFootprintRing } from '../site-plan-facilities';

function rectRing(x: number, y: number, width: number, depth: number): PlanPoint[] {
  return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + depth }, { x, y: y + depth }];
}

function lawn(width: number, depth: number): SitePlanData {
  const starter = createStarterOutdoorPlan();
  return { ...starter, boundary: rectRing(0, 0, width, depth), zones: [], routes: [], facilities: [] } as SitePlanData;
}

describe('R5 一句话出完整场地', () => {
  it('40×30 草坪 + 「grok bot meetup 120 人」→ 分区、设施、道路齐备', () => {
    const result = buildEventLayout({ plan: lawn(40, 30), text: 'grok bot meetup 120 人' });
    expect(result.report.activityId).toBe('grok-meetup');
    expect(result.report.zones.length).toBeGreaterThanOrEqual(5);
    expect(result.plan.facilities.length).toBeGreaterThan(40);
    expect(result.report.roads.length).toBeGreaterThan(0);
    expect(result.report.capacity.target).toBe(120);
    expect(Object.keys(result.rules).length).toBe(result.report.zones.length);
    expect(result.report.assumptions.length).toBeGreaterThan(0);
  });

  it('全部设施落在自己分区的多边形内', () => {
    const result = buildEventLayout({ plan: lawn(40, 30), text: 'grok bot meetup 120 人' });
    const zones = new Map(result.plan.zones.map((zone) => [zone.id, zone]));
    for (const facility of result.plan.facilities) {
      const zone = facility.zoneId ? zones.get(facility.zoneId) : undefined;
      if (!zone) continue;
      for (const corner of facilityFootprintRing(facility)) {
        expect(planPointInRing(corner, zone.polygon)).toBe(true);
      }
    }
  });

  it('跨区不重叠', () => {
    const result = buildEventLayout({ plan: lawn(40, 30), text: 'grok bot meetup 120 人' });
    const rings = result.plan.facilities.map((facility) => ({ id: facility.id, ring: facilityFootprintRing(facility) }));
    let hits = 0;
    for (let i = 0; i < rings.length; i++) {
      for (let j = i + 1; j < rings.length; j++) {
        if (planRingsOverlap(rings[i]!.ring, rings[j]!.ring)) hits++;
      }
    }
    expect(hits).toBe(0);
  });

  it('分区之间互不重叠，且都在场地边界内', () => {
    const result = buildEventLayout({ plan: lawn(40, 30), text: 'grok bot meetup 120 人' });
    for (let i = 0; i < result.plan.zones.length; i++) {
      const a = result.plan.zones[i]!;
      for (const point of a.polygon) expect(planPointInRing(point, rectRing(0, 0, 40, 30))).toBe(true);
      for (let j = i + 1; j < result.plan.zones.length; j++) {
        expect(planRingsOverlap(a.polygon, result.plan.zones[j]!.polygon)).toBe(false);
      }
    }
  });

  it('识别不出活动时不编造场地，只报缺口', () => {
    const result = buildEventLayout({ plan: lawn(40, 30), text: '我们下周搞个内部培训' });
    expect(result.report.activityId).toBeNull();
    expect(result.plan.facilities).toEqual([]);
    expect(result.report.gaps.length).toBeGreaterThan(0);
  });

  it('用户排除的分区不生成', () => {
    const result = buildEventLayout({ plan: lawn(40, 30), text: 'grok bot meetup 120 人', excludedZones: ['lounge'] });
    expect(result.report.excluded.some((line) => line.startsWith('lounge'))).toBe(true);
    expect(result.plan.zones.some((zone) => zone.name.includes('休息'))).toBe(false);
  });

  it('场地过小如实报缺口，不硬塞', () => {
    const result = buildEventLayout({ plan: lawn(6, 6), text: 'grok bot meetup 120 人' });
    expect(result.report.gaps.length).toBeGreaterThan(0);
    expect(result.report.zones.length).toBeLessThan(5);
  });

  it('建筑足迹是禁区：分区和件都不压楼', () => {
    // 楼横跨场地中段：任何分区压上去都不许落，缺口必须点名这栋楼。
    const base = lawn(40, 30);
    const blocked: SitePlanData = {
      ...base,
      buildings: [{
        id: 'building:1',
        name: '三号楼',
        points: [{ x: 0, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 20 }, { x: 0, y: 20 }],
      }],
    } as SitePlanData;
    const result = buildEventLayout({ plan: blocked, text: 'grok bot meetup 120 人' });
    for (const zone of result.plan.zones) {
      expect(planRingsOverlap(zone.polygon, blocked.buildings![0]!.points)).toBe(false);
    }
    for (const facility of result.plan.facilities) {
      expect(planRingsOverlap(facilityFootprintRing(facility), blocked.buildings![0]!.points)).toBe(false);
    }
    expect(result.report.gaps.some((line) => line.includes('三号楼'))).toBe(true);
  });
});
