/**
 * 存量项目的建筑足迹自检（2026-12-02）。
 *
 * 背景：换场时 `plan.buildings` 曾跟旧锚点一起留在方案里（修复见 `planForPickedVenue` /
 * `prunePlanForBoundary`），已经存过盘的项目里就留着几栋「不属于这块地」的房屋环：
 * 按新锚点落位后错在别处，图上像凭空多出一片室内块，分区与排布还围着它做。
 *
 * 这里做一次确定性清理：只留与当前用地红线**有面积交集**的建筑，其余（旧场地的）丢掉。
 * 建筑足迹是自动拉取的场地事实，不是用户画的内容；丢掉的都是落在这块地之外的。
 *
 * 两种情形不猜、也不改动（返回同一引用，不触发「载入即落盘」）：
 * - 没有合法红线（少于 3 点）：无从判断哪栋属于这块地；
 * - 一栋都不需要丢：幂等，反复载入不产生新的保存。
 */
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { planRingsOverlap } from './site-plan-editing';

export function repairOffVenueBuildings(plan: SitePlanData): SitePlanData {
  const buildings = plan.buildings;
  if (!buildings?.length) return plan;
  if ((plan.boundary?.length ?? 0) < 3) return plan;
  const boundary = plan.boundary;
  // 跨红线的建筑（半栋在场内）也算这块地的：判据是「有面积交集」，不是「整栋在里面」。
  const kept = buildings.filter(building => planRingsOverlap(building.points, boundary));
  if (kept.length === buildings.length) return plan;
  return { ...plan, buildings: kept };
}
