/**
 * 2026-12-05 C6：市集两策略候选（数量优先 / 通道优先）。
 *
 * 复用同一套引擎（buildEventLayout）与同一份基线输入，只改「这一版允许变的空间参数」：
 * - A 数量优先：空间参数保持配方缺省（或用户显式给的值），尽量把目标数量排满；
 * - B 通道优先：把「通道」加宽一档（用户显式固定的值不动），数量可能因此下降。
 *
 * 首版最多两种策略、最多两次本地求解；两版算出来一样就去重只报一版；
 * 只有一版可行就只报一版；都不行就如实说不行——不复制同一份布局装成 A/B。
 *
 * 通道语义按 §4.2：配方声明中央通道（aisle-m）时它是中央通道；没有中央通道但声明
 * 组间净距（row-gap-m）时，那是背靠背摊位之间的组间观众通道（背面接缝是固定值，不随它变）。
 *
 * 参数键有两套：配方绑定里用 recipeKey（row-gap-m），规则与控件里用 configKey（rowGapM）。
 * 这里统一按 SPATIAL_PARAMS 换算，不手写两套含义。
 */
import type { SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { fillZone as defaultFillZone } from './layout/fill';
import { SPATIAL_PARAMS, type EventLayoutInput, type EventLayoutResult, type FillZoneFn, type RecipeBinding, type ZoneReport } from './types';

export type MarketStrategyId = 'quantity-first' | 'aisle-first';

export interface MarketCandidateZone {
  zoneName: string;
  recipeId: string;
  capacityLabel: string;
  actual: number;
  target: number | null;
  completion: string;
  /** 这一区用的通道宽度（m）；该区没有通道参数时为 null。 */
  channelM: number | null;
}

export interface MarketCandidateMetrics {
  zones: MarketCandidateZone[];
  /** 目标差额合计（目标 − 实际，只算有目标的分区）。 */
  targetGap: number;
  facilityCount: number;
  /** 这一版用到的最大通道宽度（m）；没有通道参数时为 null。 */
  channelM: number | null;
  /** 通道参数被改动的分区名。 */
  widenedZones: string[];
}

export interface MarketCandidate {
  id: 'A' | 'B';
  strategy: MarketStrategyId;
  label: string;
  plan: SitePlanData;
  metrics: MarketCandidateMetrics;
  tradeoffs: string[];
  gaps: string[];
}

export interface MarketCandidatesResult {
  candidates: MarketCandidate[];
  /** 两版有差别 / 算下来一样 / 只有一版 / 都不行时的诚实说明。 */
  note: string;
}

export type MarketLayoutBuilder = (input: EventLayoutInput) => Promise<EventLayoutResult>;

export interface MarketCandidateOptions {
  /** 求解器；缺省用 buildEventLayout。 */
  builder?: MarketLayoutBuilder;
  /** 用户显式固定的空间参数（按 configKey 写）：这一版不得改动。 */
  fixed?: { gapM?: number; rowGapM?: number; aisleM?: number; insetM?: number };
  /** 通道优先版把通道加宽多少（米）。 */
  channelStepM?: number;
}

/** 通道语义键（configKey）：优先中央通道，其次组间观众通道。 */
export const CHANNEL_CONFIG_KEYS = ['aisleM', 'rowGapM'] as const;

export const DEFAULT_CHANNEL_STEP_M = 1.5;

interface ChannelBinding {
  configKey: (typeof CHANNEL_CONFIG_KEYS)[number];
  recipeKey: string;
  value: number;
  /** 这一版是不是把通道改宽了（改过的才写回方案与规则）。 */
  widened: boolean;
}

function channelDef(recipe: { params: readonly { key: string; min: number; max: number; designDefault: number }[] }) {
  for (const configKey of CHANNEL_CONFIG_KEYS) {
    const spec = SPATIAL_PARAMS.find(item => item.configKey === configKey);
    if (!spec) continue;
    const def = recipe.params.find(param => param.key === spec.recipeKey);
    if (def) return { configKey, recipeKey: spec.recipeKey, def };
  }
  return null;
}

/** 布局指纹：实体 + 分区 + 动线，用来判断两版是不是同一份布局。 */
export function planFingerprint(plan: SitePlanData): string {
  const facilities = plan.facilities
    .map(item => `${item.templateId}|${item.zoneId ?? ''}|${item.position.x.toFixed(3)}|${item.position.y.toFixed(3)}|${item.rotationDeg}`)
    .sort()
    .join(';');
  const zones = plan.zones.map(zone => `${zone.name}:${zone.polygon.length}`).sort().join(';');
  const routes = plan.routes.map(route => `${route.name}:${route.points.length}`).sort().join(';');
  return `${facilities}#${zones}#${routes}`;
}

/**
 * 通道优先版：给声明了通道参数的配方加宽一档通道。
 * 加宽值写进 binding.params（recipeKey），引擎里 fill 与 rule 用的是同一套数字。
 */
function recordingFill(
  fill: FillZoneFn,
  widen: boolean,
  stepM: number,
  fixed: MarketCandidateOptions['fixed'],
  applied: Map<string, ChannelBinding>,
): FillZoneFn {
  return (recipe, binding, ctx) => {
    const channel = channelDef(recipe);
    if (!channel) return fill(recipe, binding, ctx);
    const current = binding.params[channel.recipeKey] ?? channel.def.designDefault;
    if (!widen || fixed?.[channel.configKey] !== undefined) {
      applied.set(ctx.zone.id, { configKey: channel.configKey, recipeKey: channel.recipeKey, value: current, widened: false });
      return fill(recipe, binding, ctx);
    }
    const next = Math.min(channel.def.max, Math.max(channel.def.min, current + stepM));
    applied.set(ctx.zone.id, { configKey: channel.configKey, recipeKey: channel.recipeKey, value: next, widened: next > current });
    if (!(next > current)) return fill(recipe, binding, ctx);
    const params: RecipeBinding['params'] = { ...binding.params, [channel.recipeKey]: next };
    return fill(recipe, { ...binding, params }, ctx);
  };
}

/** 把这一版真正用到的通道参数写回方案与规则：参数、几何、规则三处同一套数字。 */
function recordChannel(result: EventLayoutResult, applied: Map<string, ChannelBinding>): EventLayoutResult {
  if (!applied.size) return result;
  const zones = result.plan.zones.map(zone => {
    const appliedValue = applied.get(zone.id);
    if (!appliedValue || !appliedValue.widened || !zone.recipe) return zone;
    return {
      ...zone,
      recipe: { ...zone.recipe, params: { ...zone.recipe.params, [appliedValue.recipeKey]: appliedValue.value } },
    };
  });
  const rules = { ...result.rules };
  for (const [zoneId, appliedValue] of applied) {
    const rule = rules[zoneId];
    if (!rule || !appliedValue.widened) continue;
    rules[zoneId] = { ...rule, config: { ...rule.config, [appliedValue.configKey]: appliedValue.value } };
  }
  return { ...result, plan: { ...result.plan, zones }, rules };
}

function metricsOf(result: EventLayoutResult, applied: Map<string, ChannelBinding>): MarketCandidateMetrics {
  const zones: MarketCandidateZone[] = result.report.zones.map((zone: ZoneReport) => ({
    zoneName: zone.zoneName,
    recipeId: zone.recipeId,
    capacityLabel: zone.capacityLabel,
    actual: zone.actual,
    target: zone.target,
    completion: zone.completion,
    channelM: applied.get(zone.zoneId)?.value ?? null,
  }));
  const targetGap = zones.reduce((sum, zone) => sum + (zone.target === null ? 0 : Math.max(0, zone.target - zone.actual)), 0);
  const channelValues = zones.map(zone => zone.channelM).filter((value): value is number => typeof value === 'number');
  return {
    zones,
    targetGap,
    facilityCount: result.plan.facilities.length,
    channelM: channelValues.length ? Math.max(...channelValues) : null,
    widenedZones: zones.filter(zone => zone.channelM !== null).map(zone => zone.zoneName),
  };
}

function capacityLine(metrics: MarketCandidateMetrics): string {
  return metrics.zones
    .map(zone => (zone.target === null ? `${zone.capacityLabel} ${zone.actual}` : `${zone.capacityLabel} ${zone.actual}/${zone.target}`))
    .join('，');
}

/**
 * 两版候选：同一份目标、同一块场地、同一份物料与约束，只改这一版允许变的通道参数。
 * 最多两次本地求解。
 */
export async function proposeMarketCandidates(
  input: EventLayoutInput,
  options: MarketCandidateOptions = {},
): Promise<MarketCandidatesResult> {
  const builder = options.builder ?? (await import('./event-layout')).buildEventLayout;
  const fill = input.fillZone ?? defaultFillZone;
  const stepM = options.channelStepM ?? DEFAULT_CHANNEL_STEP_M;

  const quantityApplied = new Map<string, ChannelBinding>();
  const quantityResult = recordChannel(
    await builder({ ...input, fillZone: recordingFill(fill, false, stepM, options.fixed, quantityApplied) }),
    quantityApplied,
  );
  const aisleApplied = new Map<string, ChannelBinding>();
  const aisleResult = recordChannel(
    await builder({ ...input, fillZone: recordingFill(fill, true, stepM, options.fixed, aisleApplied) }),
    aisleApplied,
  );

  const quantityOk = quantityResult.report.zones.length > 0;
  const aisleOk = aisleResult.report.zones.length > 0;
  const quantityMetrics = metricsOf(quantityResult, quantityApplied);
  const aisleMetrics = metricsOf(aisleResult, aisleApplied);

  const candidates: MarketCandidate[] = [];
  if (quantityOk) {
    candidates.push({
      id: 'A',
      strategy: 'quantity-first',
      label: '数量优先',
      plan: quantityResult.plan,
      metrics: quantityMetrics,
      tradeoffs: [`通道保持缺省：${capacityLine(quantityMetrics)}`],
      gaps: [...quantityResult.report.gaps],
    });
  }
  if (aisleOk) {
    candidates.push({
      id: 'B',
      strategy: 'aisle-first',
      label: '通道优先',
      plan: aisleResult.plan,
      metrics: aisleMetrics,
      tradeoffs: [
        aisleMetrics.channelM === null
          ? '这套配方没有可调的通道参数：通道优先与数量优先排出来一样。'
          : `通道加宽到 ${aisleMetrics.channelM} m：${capacityLine(aisleMetrics)}`,
      ],
      gaps: [...aisleResult.report.gaps],
    });
  }

  if (!quantityOk && !aisleOk) {
    const reasons = [...new Set([...quantityResult.report.gaps, ...aisleResult.report.gaps])];
    return { candidates: [], note: `两版都排不出来${reasons.length ? '：' + reasons.join('；') : '：没有分区可以落地。'}` };
  }
  if (quantityOk && !aisleOk) {
    return { candidates: candidates.slice(0, 1), note: '只有数量优先这一版算得出来：通道优先版没有分区能落地。' };
  }
  if (!quantityOk && aisleOk) {
    return { candidates: candidates.slice(1), note: '只有通道优先这一版算得出来：数量优先版没有分区能落地。' };
  }

  if (planFingerprint(quantityResult.plan) === planFingerprint(aisleResult.plan)) {
    return { candidates: candidates.slice(0, 1), note: '两版按同一份目标与约束算下来是同一份布局，不复制成两页签；只显示一版。' };
  }
  const quantityGap = quantityMetrics.targetGap;
  const aisleGap = aisleMetrics.targetGap;
  const note = aisleGap === quantityGap
    ? `两版按同一份目标与场地算：目标差额都是 ${quantityGap}，差别在通道宽度（数量优先 ${quantityMetrics.channelM ?? '—'} m，通道优先 ${aisleMetrics.channelM ?? '—'} m）。`
    : `两版按同一份目标与场地算：数量优先差额 ${quantityGap}，通道优先差额 ${aisleGap}；通道宽度 ${quantityMetrics.channelM ?? '—'} m 对 ${aisleMetrics.channelM ?? '—'} m。`;
  return { candidates, note };
}
