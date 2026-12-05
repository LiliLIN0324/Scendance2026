import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { requestsZonesOnly } from './agent-deliverable';
import type { OutdoorBrief } from './outdoor-agent-contract';
import { activityById, detectActivity, findZoneRecipeByName } from './event-recipes/registry';
import type { EventLayoutInput, EventLayoutReport, EventLayoutResult } from './event-recipes/types';

/** Explicit exclusions belong to the current request; they never become invented brief facts. */
export function recipeExclusions(text: string): string[] {
  return [...text.matchAll(/(?:不要|不需要|不设|不设置|取消|去掉|移除)\s*([^，。；、,;\n]{1,20})/gu)]
    .map(match => match[1].replace(/(?:但是|但|然后|再|并且|并).*/u, '').trim())
    .filter(Boolean);
}

export function recipeLayoutInput(plan: SitePlanData, brief: OutdoorBrief, message: string): EventLayoutInput | null {
  const activity = (brief.event ? activityById(brief.event) ?? detectActivity(brief.event) : null) ?? detectActivity(message);
  const zones = brief.zones.filter(zone => Boolean(findZoneRecipeByName(zone.name)));
  if (!activity && !zones.length && !plan.zones.some(zone => findZoneRecipeByName(zone.name))) return null;
  return {
    plan,
    activity: {
      id: activity?.id ?? null,
      ...(brief.event ? { label: brief.event } : {}),
      rawText: message,
      ...(brief.guests !== undefined ? { params: { guests: brief.guests } } : {}),
    },
    excluded: recipeExclusions(message),
    // Without an explicit zone list, the activity recipe supplies the complete set.
    ...(zones.length ? { zoneRequests: zones.map(zone => ({ name: zone.name, ...(zone.purpose ? { purpose: zone.purpose } : {}), ...(zone.position ? { position: zone.position } : {}) })) } : {}),
    zoneOnly: requestsZonesOnly(message),
    noPaving: /(?:不要|不需要|不做|不铺|不新铺).{0,6}(?:铺装|铺地|地面|地毯)|保留原地面/u.test(message),
  };
}

/** Use the same report for the proposal and the applied receipt; missing parts never become completion. */
export function recipeReportLines(report: EventLayoutReport): string[] {
  const zones = report.zones.map(zone => {
    const capacity = zone.target === null
      ? `${zone.actual} ${zone.capacityLabel}`
      : `${zone.capacityLabel} ${zone.actual}/${zone.target}`;
    return `${zone.zoneName}：${capacity}，${zone.completion === 'complete' ? '已填充' : '待补齐'}${zone.access === 'unconnected' ? '，道路未接通' : ''}`;
  });
  return [...new Set([...zones, ...report.gaps, ...report.assumptions,
    ...report.crossings.map(() => '人行与车行/后勤路径存在交叉，尚未完成时段分离核对。')])];
}

export type RecipeLayoutBuilder = (input: EventLayoutInput) => Promise<EventLayoutResult>;

/** Unknown uses stay on the existing tool path instead of receiving a generic rectangular recipe. */
export async function proposeRecipeLayout(
  plan: SitePlanData,
  brief: OutdoorBrief,
  message: string,
  mode: 'activity' | 'existing',
  builders?: { activity: RecipeLayoutBuilder; existing: RecipeLayoutBuilder },
  constraints?: Pick<EventLayoutInput, 'hardBlocks'>,
): Promise<EventLayoutResult | null> {
  const input = recipeLayoutInput(plan, brief, message);
  if (!input) return null;
  const engines: { activity: RecipeLayoutBuilder; existing: RecipeLayoutBuilder } = builders ?? await import('./event-recipes/event-layout').then(module => ({
    activity: module.buildEventLayout,
    existing: module.fillExistingRecipeZones,
  }));
  const constrained = { ...input, ...constraints };
  const result = mode === 'existing' ? await engines.existing(constrained) : await engines.activity(constrained);
  // 没有逐件清单时，这一版是按活动配方出的首版：写进设计假设，别让用户以为点过物料。
  const activityLabel = input.activity.id ? activityById(input.activity.id)?.label : undefined;
  result.report.assumptions.unshift(activityLabel
    ? `按「${activityLabel}」默认配方生成首版，未逐件点名物料。`
    : '按分区默认配方组合生成首版，未逐件点名物料。');
  return result;
}
