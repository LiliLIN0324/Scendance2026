import { describe, expect, it, vi } from 'vitest';
import { createStarterOutdoorPlan } from './outdoor-project-store';
import { proposeRecipeLayout, recipeExclusions, recipeLayoutInput, recipeReportLines } from './outdoor-recipe-planning';
import type { EventLayoutReport, EventLayoutResult } from './event-recipes/types';

const brief = { zones: [], items: [], people: [] };
const base = () => createStarterOutdoorPlan();

describe('recipe workflow adapter', () => {
  it('keeps an unknown activity unknown and does not invent default headcount', () => {
    expect(recipeLayoutInput(base(), brief, '帮我做一下')).toBeNull();
    const input = recipeLayoutInput(base(), { ...brief, event: '集市' }, '先出一版');
    expect(input?.activity.id).toBe('market');
    expect(input?.activity.params).toBeUndefined();
  });

  it('passes supplied counts, explicit exclusions and zone-only scope', () => {
    const input = recipeLayoutInput(base(), { ...brief, event: '科技大会', guests: 120 }, '只做分区，不需要签到，不铺新地面');
    expect(input?.activity.params).toEqual({ guests: 120 });
    expect(input?.zoneOnly).toBe(true);
    expect(input?.noPaving).toBe(true);
    expect(input?.excluded).toContain('签到');
    expect(recipeExclusions('不要签到，然后加手作区')).toEqual(['签到']);
  });

  it('recognizes a custom set of supported zones without forcing an activity', () => {
    const input = recipeLayoutInput(base(), { ...brief, zones: [{ name: '手作区', purpose: 'service', environment: 'outdoor', evidence: '手作区' }] }, '加手作区');
    expect(input?.activity.id).toBeNull();
    expect(input?.zoneRequests?.[0].name).toBe('手作区');
  });

  it('dispatches whole activity and existing-zone fills without mutating the plan', async () => {
    const plan = base();
    const result = { plan, rules: {}, report: { zones: [], gaps: [], assumptions: [], crossings: [] } } as unknown as EventLayoutResult;
    const builders = { activity: vi.fn(async () => result), existing: vi.fn(async () => result) };
    await proposeRecipeLayout(plan, { ...brief, event: '集市' }, '布置集市', 'activity', builders);
    expect(builders.activity).toHaveBeenCalledOnce();
    expect(builders.existing).not.toHaveBeenCalled();
    await proposeRecipeLayout(plan, { ...brief, event: '集市' }, '布置集市', 'existing', builders);
    expect(builders.existing).toHaveBeenCalledOnce();
    expect(await proposeRecipeLayout(plan, brief, '未知活动', 'activity', builders)).toBeNull();
  });

  it('does not turn an incomplete or disconnected zone into a success receipt', () => {
    const report = { zones: [{ zoneName: '餐饮区', actual: 8, target: 12, capacityLabel: '座位', completion: 'partial', access: 'unconnected' }],
      gaps: ['缺少遮阳'], assumptions: ['目标为同时在座人数'], crossings: [] } as unknown as EventLayoutReport;
    const lines = recipeReportLines(report);
    expect(lines[0]).toContain('8/12');
    expect(lines[0]).toContain('待补齐');
    expect(lines[0]).toContain('道路未接通');
    expect(lines).toContain('缺少遮阳');
  });
});
