/**
 * plan 结果快照当前性守卫纯函数层（阶段 2 铺垫；对齐 legacy `bingo-audit-card`
 * L187 的 `appliedLayout + appliedRevision + 全等` 三判据）。
 *
 * 设计红线：
 * - 纯函数、不可变；不接 React/store/context/网络；不碰 legacy 三链；入参不被改写。
 * - 回答「一次生成冻结的结果快照，是否仍对应当前平面」；结果归为历史即不标当前。
 * - 内容相等复用 `planSnapshotsEqual`（键序无关、数组保序），不依赖对象引用相等。
 * - revision 喂源口径（2026-12-01 拍板）：接壳时喂**持久回执版本**
 *   （`planVersion.revision` / 版本化 store snapshot.revision），不喂编辑器内存失效计数
 *   `planRevision`。后者只驱动本地「结论可能过期」提示，刷新/同步后语义不稳定，不进持久
 *   版本视图，不能作快照当前性比对基；未同步（`null`/非有限数）按历史判 `false`。
 */

import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { planSnapshotsEqual } from './plan-history';

/** 结果冻结时的基线快照；任一缺省即判历史，不兜底当前。 */
export interface PlanOutcomeBaseline {
  /** 冻结时的 plan 数据；`null`/`undefined` = 无快照。 */
  plan?: SitePlanData | null;
  /** 冻结时的快照 revision；`null`/`undefined`/非有限数 = 无有效基线。 */
  revision?: number | null;
}

/** 当前平面与当前 revision。 */
export interface PlanOutcomeCurrentTarget {
  plan: SitePlanData;
  revision: number;
}

/**
 * 结果快照是否仍对应当前平面。三条全满足才算当前：
 * 1. 冻结快照 plan 存在；
 * 2. 冻结 revision 是有效有限数且等于当前 revision；
 * 3. 快照 plan 与当前 plan 内容全等。
 *
 * 任一侧缺基线或不可比较 → 保守返回 `false`（视为历史），不臆断当前。
 */
export function isPlanOutcomeCurrent(
  baseline: PlanOutcomeBaseline,
  current: PlanOutcomeCurrentTarget,
): boolean {
  const baselinePlan = baseline.plan;
  if (baselinePlan == null) return false;

  const baselineRevision = baseline.revision;
  if (baselineRevision == null || !Number.isFinite(baselineRevision)) return false;
  if (baselineRevision !== current.revision) return false;

  return planSnapshotsEqual(baselinePlan, current.plan);
}
