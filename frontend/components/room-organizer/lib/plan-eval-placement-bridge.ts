/**
 * S4 试算层入参桥接（读点纯层）：bound plan 态喂实际 plan 设施件，
 * legacy 草稿态维持既有（配方 / 候选）placements 回落。
 *
 * 设计红线：
 * - 纯函数、不可变；不接 React、不读 store/context、不调网络；
 * - 只做「选哪一路 placements」的分流，不新增过滤规则、不补占位件、不编槽位；
 * - bound 态投影复用 `plan-facility-placement` 适配器既有口径（含跳过原因追溯）；
 * - 不改评分权重、容量 / 越界 / 动线 / 人体工学阈值与判定文案。
 */

import {
  planFacilitiesToPlacements,
  type FacilityPlacementOptions,
} from './plan-facility-placement';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import type { ZoneFurniturePlacement } from '../../../lib/plan-approve';

/** 桥接入参：绑定 plan（null = legacy 草稿）+ 回落用的既有 placements。 */
export interface EvalPlacementBridgeInput {
  /** 绑定的户外 plan；`null` 表示 legacy 草稿，沿用 `legacyPlacements`。 */
  plan: SitePlanData | null;
  /** legacy 草稿 / 候选管线既有的试算入参；plan 为 null 时原样回落，不投影。 */
  legacyPlacements: readonly ZoneFurniturePlacement[];
  /** 透传适配器选项（如 `zoneTypeFor`）；缺省走适配器 `reserved` 兜底。 */
  opts?: FacilityPlacementOptions;
}

/**
 * 试算层 placements 分流：
 * - plan 非 null：`plan.facilities` 经适配器投影为试算入参；不合格件进适配器
 *   `skipped`（沿用既有 `facilityPlacementSkipReason` 口径），不进结果数组；
 * - plan 为 null：原样返回 `legacyPlacements`（引用不换、内容不改）。
 *
 * 入参数组不被修改；返回数组为新数组（bound 态）或原引用（legacy 态）。
 */
export function resolveEvalPlacements(
  input: EvalPlacementBridgeInput,
): readonly ZoneFurniturePlacement[] {
  const { plan, legacyPlacements, opts } = input;
  if (!plan) return legacyPlacements;
  const facilities = plan.facilities ?? [];
  return planFacilitiesToPlacements(facilities, opts).placements;
}
