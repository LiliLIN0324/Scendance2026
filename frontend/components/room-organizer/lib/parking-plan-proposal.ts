/**
 * 停车排布 → 正式方案候选（2026-12-05 参数化排布闭环 C4）。
 *
 * 现状问题：停车预览算出了车道与出入口接入车道，落库时只写了车辆点位，
 * 车道与入口连接只活在预览里——刷新、撤销、切流线显隐之后就消失了。
 * 本模块把「一次停车排布」转成**一笔**方案变更：车辆 + 道路 + 引用同时落盘，一次撤销全部恢复。
 *
 * 口径（计划 §4.4）：
 * - 车道与接入车道写成实体道路（`purpose='road'`、`kind='vehicle'`、`carrier='vehicle'`）；
 * - 不给车辆写 `routeIds`：那个字段会驱动车辆沿路行进，停车位不该因为「有归属」就开始漫游；
 * - 道路 id 由「来源车辆 + 车位/车道序号」确定：同一版重复应用是覆盖而不是叠加（幂等）；
 * - 首次生成不删任何既有路线——用户自己画的 road 一律保留；
 * - 真实上限用共享契约核对（车辆 ≤ 200、路线 ≤ 200、路线点数 ≤ 128），不只看算法自己的 maxStalls。
 *
 * 纯函数：不改方案，不写盘。落盘由画布一次提交完成。
 */
import { planRouteSchema, planVehicleSchema, type PlanRoute, type PlanVehicle } from '../../../../supabase/functions/_shared/site-plan';
import type { AutoParkingResult } from './parking-auto-layout';

/** 共享契约里的真实上限（site-plan.ts）。 */
export const PARKING_MAX_VEHICLES = 200;
export const PARKING_MAX_ROUTES = 200;

const ROUTE_POINTS_MAX = 128;

/** 稳定的 UUID：由 key 决定，同一版排布重复应用得到同一条道路 id。 */
export function parkingStableId(key: string): string {
  let hash = 2166136261;
  const words: string[] = [];
  for (let round = 0; round < 4; round += 1) {
    for (let i = 0; i < key.length; i += 1) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
    hash = Math.imul(hash ^ (round + 1), 16777619) >>> 0;
    words.push(hash.toString(16).padStart(8, '0'));
  }
  const hex = words.join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export interface ParkingProposalInput {
  /** 预览算出来的完整结果（车位 + 车道 + 出入口接入车道）。 */
  layout: AutoParkingResult;
  /** 被这一排取代的那台车（车型、图层等属性沿用它）。 */
  source: PlanVehicle;
  /** 画布上已有的车辆数量（算上限要扣掉已有的）。 */
  existingVehicleCount: number;
  /** 画布上已有的路线数量（算上限要扣掉已有的）。 */
  existingRouteCount: number;
  /** 画布上已有的路线 id：本次生成的同名 id 是替换，不是新增。 */
  existingRouteIds?: readonly string[];
  /** 落点所在分区（由调用方按几何判定）。 */
  resolveZoneId?: (position: { x: number; y: number }) => string | undefined;
  levelId?: string;
}

export interface ParkingProposalResult {
  /** 可以整笔落盘。 */
  ok: boolean;
  vehicles: PlanVehicle[];
  routes: PlanRoute[];
  /** 本次生成的道路 id：再次应用同一版时替换这些，不动别人画的。 */
  routeIds: string[];
  /** 不能整笔落盘的原因（真实差额，不是泛泛一句）。 */
  gaps: string[];
}

/**
 * 把一次停车排布转成「车辆 + 道路」的一笔变更候选。
 * 放不下或超过契约上限时不返回半成品：`ok=false` 时调用方必须整笔不落盘。
 */
export function parkingPlanProposal(input: ParkingProposalInput): ParkingProposalResult {
  const gaps: string[] = [];
  const stalls = input.layout.stalls;
  if (!stalls.length) {
    return { ok: false, vehicles: [], routes: [], routeIds: [], gaps: ['这片区域排不下车位。'] };
  }

  const vehicles: PlanVehicle[] = stalls.map((stall, index) => ({
    id: parkingStableId(`parking-stall:${input.source.id}:${index}`),
    type: input.source.type,
    count: 1,
    position: { x: stall.position.x, y: stall.position.y },
    rotationDeg: ((stall.rotationDeg % 360) + 360) % 360,
    ...(input.levelId ? { levelId: input.levelId } : {}),
    ...(input.resolveZoneId?.(stall.position)
      ? { zoneId: input.resolveZoneId!(stall.position)! }
      : {}),
    notes: input.source.notes ?? '',
  }));

  const routes: PlanRoute[] = [];
  const routeIds: string[] = [];
  const push = (id: string, name: string, from: { x: number; y: number }, to: { x: number; y: number }, widthM: number, notes: string): void => {
    const route: PlanRoute = {
      id,
      kind: 'vehicle',
      carrier: 'vehicle',
      purpose: 'road',
      name,
      points: [{ x: from.x, y: from.y }, { x: to.x, y: to.y }],
      oneWay: false,
      widthM,
      ...(input.levelId ? { levelId: input.levelId } : {}),
      notes,
    };
    const parsed = planRouteSchema.safeParse(route);
    if (!parsed.success) {
      gaps.push(`${name}不满足方案契约（${parsed.error.issues[0]?.message ?? '字段不合规'}），未落盘。`);
      return;
    }
    routes.push(route);
    routeIds.push(id);
  };

  input.layout.aisles.forEach((aisle, index) => {
    push(
      parkingStableId(`parking-lane:${input.source.id}:${index}`),
      `停车场车道 ${index + 1}`,
      aisle.from,
      aisle.to,
      aisle.widthM,
      '由停车区自动排布生成的车道。',
    );
  });
  if (input.layout.driveway) {
    push(
      parkingStableId(`parking-driveway:${input.source.id}`),
      '停车场出入口连接',
      input.layout.driveway.from,
      input.layout.driveway.to,
      input.layout.driveway.widthM,
      '由停车区自动排布生成的出入口接入车道。',
    );
  }

  // 真实上限：车辆 ≤ 200、路线 ≤ 200，且要把已有的算进来。
  const replacedVehicles = 1; // 来源那台车被这一排取代
  const vehicleTotal = Math.max(0, input.existingVehicleCount - replacedVehicles) + vehicles.length;
  if (vehicleTotal > PARKING_MAX_VEHICLES) {
    gaps.push(`排完后车辆 ${vehicleTotal} 台，超过方案上限 ${PARKING_MAX_VEHICLES} 台；这一版没有落盘。`);
  }
  // 本次生成的路线 id 若已存在，算作替换而不是新增（同一版重复应用是幂等的）。
  const existingRouteIds = new Set(input.existingRouteIds ?? []);
  const addedRouteCount = routes.filter((route) => !existingRouteIds.has(route.id)).length;
  const routeTotal = input.existingRouteCount + addedRouteCount;
  if (routeTotal > PARKING_MAX_ROUTES) {
    gaps.push(`排完后道路 ${routeTotal} 条，超过方案上限 ${PARKING_MAX_ROUTES} 条；这一版没有落盘。`);
  }
  if (routes.some((route) => route.points.length > ROUTE_POINTS_MAX)) {
    gaps.push('车道点数超出方案契约上限；这一版没有落盘。');
  }
  const invalidVehicles = vehicles.filter((vehicle) => !planVehicleSchema.safeParse(vehicle).success);
  if (invalidVehicles.length) {
    gaps.push(`${invalidVehicles.length} 个车位不满足车辆契约；这一版没有落盘。`);
  }

  return { ok: gaps.length === 0, vehicles, routes, routeIds, gaps };
}
