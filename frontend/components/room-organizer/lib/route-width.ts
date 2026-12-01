/**
 * 路线宽度（2026-12-01 用户指令「先做①：路线宽度可改，这条路 6 米要能落到 widthM」）。
 *
 * 现状：`planRouteSchema.widthM` 一直存在，但没有任何入口能设它——理解层协议里唯一的
 * widthM 是场地长宽，画布上也没有路线宽度编辑。于是所有路线（含场地既有道路）
 * 都按 3 m 常量算走廊。
 *
 * 这里只做两件纯函数：从一句中文里认出「路 + 数字 + 米」，以及把它写进目标路线的 widthM。
 * 不改走向、端点、颜色，也不改 Edge 契约（不新增 facts 字段）。
 */
import { isSiteRoadRoute } from './site-facts';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

/** planRouteSchema.widthM 的合法区间：>0 且 ≤ 30。 */
export const ROUTE_WIDTH_MIN_M = 0.5;
export const ROUTE_WIDTH_MAX_M = 30;

export interface RouteWidthRequest {
  widthM: number;
  /** site-roads = 只改场地既有道路（画布上有场地道路时默认）；all = 所有路线。 */
  target: 'site-roads' | 'all';
}

const ROAD_WORD = /(道路|马路|车行道|车道|路面|这条路|那条路|这几条路|道路宽度|路宽)/u;

/**
 * 「这条路 6 米」「道路宽 8 米」「把场地道路改成 5 m」→ 请求；
 * 认不出就返回 null（场地长宽、桌距、通道净空这些数字不在这里吞掉）。
 */
export function readRouteWidthRequest(message: string): RouteWidthRequest | null {
  const text = message.trim();
  if (!text || text.length > 60) return null;
  // 场地长宽句（20×15 米 / 长 20 米 宽 15 米）交给范围与尺寸口径，不当路线宽度。
  if (/\d\s*(?:米|m)?\s*[×xX*]\s*\d/u.test(text) || /场地.*(?:长|宽).*米/u.test(text)) return null;
  if (!ROAD_WORD.test(text)) return null;
  const match = /(\d+(?:\.\d+)?)\s*(?:米|m|M)(?:\s*(?:宽|宽的|路宽))?/u.exec(text)
    ?? /(?:宽|路宽)\s*(\d+(?:\.\d+)?)\s*(?:米|m|M)/u.exec(text);
  if (!match) return null;
  const widthM = Number(match[1]);
  if (!Number.isFinite(widthM)) return null;
  return { widthM, target: /(所有|全部|每条|各路|都)/u.test(text) ? 'all' : 'site-roads' };
}

/**
 * 把宽度写进目标路线。画布上还没有场地道路时，退化为「所有路线」——
 * 用户说的「这条路」指的只能是眼前那条，而不是一个空集合。
 */
export function applyRouteWidth(
  plan: SitePlanData,
  request: RouteWidthRequest,
): { plan: SitePlanData; changed: string[]; widthM: number } | null {
  if (!(request.widthM > 0) || request.widthM > ROUTE_WIDTH_MAX_M) return null;
  const hasSiteRoads = plan.routes.some(isSiteRoadRoute);
  const isTarget = (route: SitePlanData['routes'][number]): boolean =>
    request.target === 'all' ? true : hasSiteRoads ? isSiteRoadRoute(route) : true;
  const targets = plan.routes.filter(isTarget);
  if (!targets.length) return null;
  return {
    plan: {
      ...plan,
      routes: plan.routes.map(route => (isTarget(route) ? { ...route, widthM: request.widthM } : route)),
    },
    changed: targets.map(route => route.name),
    widthM: request.widthM,
  };
}