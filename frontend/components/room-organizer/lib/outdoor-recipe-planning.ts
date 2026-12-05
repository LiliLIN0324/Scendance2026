import { requestsZonesOnly } from './agent-deliverable';
import { activityById, detectActivity, findZoneRecipeByName } from './event-recipes/registry';
import { parseExclusions, resolveQuantityDemands } from './outdoor-quantity-params';
import type { EventLayoutInput, EventLayoutReport, EventLayoutResult } from './event-recipes/types';
import type { OutdoorBrief } from './outdoor-agent-contract';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

/** Explicit exclusions belong to the current request; they never become invented brief facts. */
export function recipeExclusions(text: string): string[] {
  return parseExclusions(text);
}

export function recipeLayoutInput(plan: SitePlanData, brief: OutdoorBrief, message: string): EventLayoutInput | null {
  const activity = (brief.event ? activityById(brief.event) ?? detectActivity(brief.event) : null) ?? detectActivity(message);
  const zones = brief.zones.filter(zone => Boolean(findZoneRecipeByName(zone.name)));
  if (!activity && !zones.length && !plan.zones.some(zone => findZoneRecipeByName(zone.name))) return null;
  // 人数 / 摊位数 / 席位数只从已确认事实来：唯一适配器解析一次，入口不自己再猜一套。
  const quantity = resolveQuantityDemands({
    brief: {
      ...(brief.guests !== undefined ? { guests: brief.guests } : {}),
      zones: brief.zones.map(zone => ({ name: zone.name })),
      items: brief.items,
    },
    message,
  });
  const params: Record<string, number> = {};
  if (quantity.guests !== null) params.guests = quantity.guests;
  if (quantity.exhibitors !== null) params.exhibitors = quantity.exhibitors;
  if (quantity.seats !== null) params.seats = quantity.seats;
  return {
    plan,
    activity: {
      id: activity?.id ?? null,
      ...(brief.event ? { label: brief.event } : {}),
      rawText: message,
      ...(Object.keys(params).length ? { params } : {}),
    },
    quantity,
    excluded: [...new Set([...recipeExclusions(message), ...quantity.excluded])],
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
