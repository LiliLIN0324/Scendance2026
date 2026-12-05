/**
 * R3 验收：配方规则能持久化、刷新不丢、手改不吞、重试不复制、换配方不叠旧件。
 *
 * 口径（派工版 §5 R3 退出条件）：
 * - 刷新不丢：序列化 → `parseSmartZoneState` 之后规则与 `managed` 完全一致；
 * - 手改不吞：移动 / 锁定过的件不被重排推回原位，槽进 `excludedSlots`；
 * - 重试不复制：同分区连续重算两次，件数与 id 不变；
 * - 旧方案打开不变：没有 `recipe` 规则的分区，网格重排不会把配方件推平。
 */
import { describe, expect, it } from 'vitest';
import type { PlanPoint, PlanZone, SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { computeSmartZoneLayout, parseSmartZoneState, type SmartZoneRule } from '../smart-zone-layout';
import { computeRecipeZoneLayout, isRecipeAllocationKey, recipeLinkFor, sameRecipeLink } from './recipe-instance';
import { recipeAllocationKey } from './types';

const ZONE_ID = '77777777-7777-4777-8777-777777777777';

function rectRing(x: number, y: number, width: number, depth: number): PlanPoint[] {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + depth },
    { x, y: y + depth },
  ];
}

function makePlan(polygon: PlanPoint[]): SitePlanData {
  const zone: PlanZone = {
    id: ZONE_ID,
    semantic: 'audience',
    name: '休息区',
    polygon,
    event: 'Grok Bot Meetup',
    environment: 'outdoor',
    purpose: 'audience',
    geometrySource: 'user-drawing',
    notes: '',
  };
  return { ...createStarterOutdoorPlan(), zones: [zone] } as SitePlanData;
}

const POLYGON = rectRing(0, 0, 12, 13);
const LINK = recipeLinkFor('grok-meetup', 'zone-lounge', { headcount: 120 }, 90);

function fill(plan: SitePlanData, previousRule?: SmartZoneRule | null) {
  return computeRecipeZoneLayout(plan, ZONE_ID, POLYGON, LINK, previousRule ? { previousRule } : {});
}

describe('R3 配方实例', () => {
  it('首次生成：件带配方归属键，规则带连接块', () => {
    const result = fill(makePlan(POLYGON));
    expect(result.rule).not.toBeNull();
    expect(result.rule!.config.pattern).toBe('recipe');
    expect(result.rule!.recipe?.recipeId).toBe('zone-lounge');
    const slots = Object.keys(result.rule!.managed);
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      const facility = result.rule!.managed[slot]!;
      expect(facility.allocationKey).toBe(recipeAllocationKey(ZONE_ID, slot));
      expect(facility.zoneId).toBe(ZONE_ID);
      expect(isRecipeAllocationKey(facility.allocationKey, ZONE_ID)).toBe(true);
    }
    expect(result.plan.facilities.length).toBeGreaterThan(0);
  });

  it('刷新不丢：序列化后 parseSmartZoneState 原样还原规则', () => {
    const first = fill(makePlan(POLYGON));
    const stored = JSON.parse(JSON.stringify({ [ZONE_ID]: first.rule }));
    const parsed = parseSmartZoneState(stored, first.plan);
    expect(Object.keys(parsed)).toEqual([ZONE_ID]);
    const rule = parsed[ZONE_ID]!;
    expect(rule.config.pattern).toBe('recipe');
    expect(rule.recipe).toEqual(LINK);
    expect(Object.keys(rule.managed).sort()).toEqual(Object.keys(first.rule!.managed).sort());
    expect(rule.managed[Object.keys(rule.managed)[0]!]!.id)
      .toBe(first.rule!.managed[Object.keys(first.rule!.managed)[0]!]!.id);
  });

  it('损坏连接块整条丢弃，不让脏规则进画布', () => {
    const first = fill(makePlan(POLYGON));
    const bad = JSON.parse(JSON.stringify({ [ZONE_ID]: first.rule }));
    bad[ZONE_ID].recipe.binding.seed = 2 ** 40;
    expect(parseSmartZoneState(bad, first.plan)).toEqual({});
    const noLink = JSON.parse(JSON.stringify({ [ZONE_ID]: first.rule }));
    delete noLink[ZONE_ID].recipe;
    expect(parseSmartZoneState(noLink, first.plan)).toEqual({});
  });

  it('重试不复制：连续重算件数与 id 不变', () => {
    const first = fill(makePlan(POLYGON));
    const second = fill(first.plan, first.rule ?? undefined);
    expect(Object.keys(second.rule!.managed).length).toBe(Object.keys(first.rule!.managed).length);
    expect(second.plan.facilities.map((item) => item.id).sort())
      .toEqual(first.plan.facilities.map((item) => item.id).sort());
    expect(second.rule!.excludedSlots ?? []).toEqual(first.rule!.excludedSlots ?? []);
  });

  it('手改不吞：移动过的件留在原地，槽进 excludedSlots 不再长回来', () => {
    const first = fill(makePlan(POLYGON));
    const slot = Object.keys(first.rule!.managed)[0]!;
    const target = first.rule!.managed[slot]!;
    const moved: SitePlanData = {
      ...first.plan,
      facilities: first.plan.facilities.map((item) => item.id === target.id
        ? { ...item, position: { x: item.position.x + 1.5, y: item.position.y + 1.5 } }
        : item),
    };
    const second = fill(moved, first.rule ?? undefined);
    const kept = second.plan.facilities.find((item) => item.id === target.id);
    expect(kept).toBeTruthy();
    expect(kept!.position.x).toBeCloseTo(target.position.x + 1.5, 5);
    expect(second.rule!.excludedSlots).toContain(slot);
    expect(second.rule!.managed[slot]).toBeUndefined();
  });

  it('锁定件不动，且不被当成可复用槽', () => {
    const first = fill(makePlan(POLYGON));
    const slot = Object.keys(first.rule!.managed)[1]!;
    const target = first.rule!.managed[slot]!;
    const locked: SitePlanData = {
      ...first.plan,
      facilities: first.plan.facilities.map((item) => item.id === target.id ? { ...item, locked: true } : item),
    };
    const second = fill(locked, first.rule ?? undefined);
    const kept = second.plan.facilities.find((item) => item.id === target.id);
    expect(kept?.position).toEqual(target.position);
    expect(kept?.rotationDeg).toBe(target.rotationDeg);
    expect(second.rule!.excludedSlots).toContain(slot);
  });

  it('删掉的件不复制：缺槽不被新件自动补回同一 id', () => {
    const first = fill(makePlan(POLYGON));
    const slot = Object.keys(first.rule!.managed)[0]!;
    const target = first.rule!.managed[slot]!;
    const removed: SitePlanData = {
      ...first.plan,
      facilities: first.plan.facilities.filter((item) => item.id !== target.id),
    };
    const second = fill(removed, first.rule ?? undefined);
    expect(second.plan.facilities.some((item) => item.id === target.id)).toBe(false);
    expect(second.rule!.excludedSlots).toContain(slot);
  });

  it('换配方：旧自动件整体退场，手改件保留', () => {
    const first = fill(makePlan(POLYGON));
    const manualSlot = Object.keys(first.rule!.managed)[0]!;
    const manual = first.rule!.managed[manualSlot]!;
    const edited: SitePlanData = {
      ...first.plan,
      facilities: first.plan.facilities.map((item) => item.id === manual.id
        ? { ...item, position: { x: item.position.x + 2, y: item.position.y } }
        : item),
    };
    const next = computeRecipeZoneLayout(edited, ZONE_ID, POLYGON, { ...LINK, recipeId: 'zone-service' },
      first.rule ? { previousRule: first.rule } : {});
    expect(sameRecipeLink(next.rule?.recipe, LINK)).toBe(false);
    const oldIds = Object.keys(first.rule!.managed)
      .map((slot) => first.rule!.managed[slot]!.id)
      .filter((id) => id !== manual.id);
    for (const id of oldIds) expect(next.plan.facilities.some((item) => item.id === id)).toBe(false);
    expect(next.plan.facilities.some((item) => item.id === manual.id)).toBe(true);
  });

  it('网格重排不碰配方分区：把配方规则交给网格函数也不推平', () => {
    const first = fill(makePlan(POLYGON));
    const recipeRuleAsGrid = computeSmartZoneLayout(first.plan, ZONE_ID, POLYGON, first.rule!);
    expect(recipeRuleAsGrid.plan.facilities.map((item) => item.id).sort())
      .toEqual(first.plan.facilities.map((item) => item.id).sort());
  });
});
