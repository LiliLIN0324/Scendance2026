/**
 * 门的贴边吸附（2026-11-16 用户指令，2026-11-18 修角度）：
 * 「落点离室内区域边线 10px 内时，门自动贴边；放下后坐标应落在边上。」
 *
 * 角度口径（2026-11-18 用户报「吸附在室内，但旋转角度是错误的」后修正）：
 * 门在 2D 是一条宽 1.2 m、深 0.2 m 的横条（见 oneplan-library-size 的 door 规则），
 * 要「贴在墙上」就得让**长边沿墙**，所以 rotationDeg 取墙的走向（tangent），
 * 不是墙的法线——取法线会把门横着钉穿墙面（截图里那根斜穿蓝线的橙条就是这个）。
 * 墙面朝外方向另外给一个 normalDeg，只给「贴边高亮」那根小刻度用，不写进门。
 *
 * 只认「有墙的室内」：`environment/semantic = indoor` 的分区，或用户手画的墙
 * （2026-12-02 起加上 `plan.buildings` 的生成室内区域，见 `snapDoorToIndoorEdge`）。
 * 室外分区没有墙，吸边没有意义。
 * 纯函数，不碰画布：像素只用来量「离边多远」，吸上去的坐标在米制里算，
 * 所以缩放多少都不会让门偏离边线（像素距离只是阈值，不参与落点）。
 */

import { planMetersPerPixel, planPointToPixel, type PlanViewport } from './outdoor-plan-canvas';
import { zoneIsIndoor } from './plan-indoor-walls';
import type { PlanPoint } from '../../../../supabase/functions/_shared/site-plan';

/** 参与吸附的分区（用到 id / 室内外 / 语义 / 轮廓）。 */
export interface DoorSnapZone {
  id: string;
  environment?: 'indoor' | 'outdoor' | 'unknown' | undefined;
  /** 分区语义：没有 environment 的旧数据/AI 分区靠 `semantic: 'indoor'` 认。 */
  semantic?: string | undefined;
  polygon: readonly PlanPoint[];
}

/** 参与吸附的手画墙（`plan.walls`）：一段墙 = 两点，米制。 */
export interface DoorSnapWall {
  id: string;
  points: readonly [PlanPoint, PlanPoint];
}

/**
 * 参与吸附的「生成的室内区域」（`plan.buildings` 的建筑足迹，米制闭合环）。
 *
 * 2026-12-02 用户报「这个门没有办法放到生成的室内区域」：那块灰的室内区域是从地图
 * 拉回来的建筑足迹，不是分区——此前吸附只认室内分区边与手画墙，门永远贴不上去。
 * 现在建筑边与分区边同权（谁近吸谁），3D 立墙判据同步（`plan-indoor-walls`）。
 */
export interface DoorSnapBuilding {
  id: string;
  points: readonly PlanPoint[];
}

export interface DoorSnap {
  /** 吸到边上的落点（米制，正好在边线/墙线上）。 */
  point: PlanPoint;
  /** 门的落位角度：与墙线同向（东为 0、逆时针为正，与设施 rotationDeg 同口径），门横条压在墙上。 */
  rotationDeg: number;
  /** 墙面朝外的法线角（同上口径，只给贴边高亮的小刻度用）。 */
  normalDeg: number;
  /** 吸到了哪个室内分区（手画墙/建筑上吸住时没有分区，省略）。 */
  zoneId?: string;
  /** 吸到了哪段手画墙；分区边或建筑边赢的时候没有这个字段。 */
  wallId?: string;
  /** 吸到了哪栋生成的室内区域（建筑足迹）；分区边/手画墙赢的时候没有这个字段。 */
  buildingId?: string;
  /** 命中的那条边（米制两端，画高亮用）。 */
  edge: readonly [PlanPoint, PlanPoint];
}

/** 默认吸附半径：10 CSS px（用户口径）。 */
export const DOOR_SNAP_TOLERANCE_PX = 10;

/** `plan.walls` → 吸附候选：只收正好两点的段（schema 就是两点，多点/退化的直接跳过）。 */
export function doorSnapWalls(
  walls: readonly { id: string; points: readonly PlanPoint[] }[] | undefined,
): DoorSnapWall[] {
  const out: DoorSnapWall[] = [];
  for (const wall of walls ?? []) {
    const a = wall.points[0];
    const b = wall.points[1];
    if (!a || !b || wall.points.length !== 2) continue;
    out.push({ id: wall.id, points: [a, b] });
  }
  return out;
}

/* `plan.buildings` 的包围盒缓存：悬停吸附每次 mousemove 都要过一遍，
 * 场地里可能挂着几百栋（契约上限 300 栋 × 每环 200 点），
 * 按环数组身份缓存包围盒，避免每次重算全环 min/max。 */
const BUILDING_BBOX_CACHE = new WeakMap<readonly PlanPoint[], { minX: number; maxX: number; minY: number; maxY: number }>();

function buildingBBox(points: readonly PlanPoint[]) {
  const cached = BUILDING_BBOX_CACHE.get(points);
  if (cached) return cached;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
  }
  const box = { minX, maxX, minY, maxY };
  BUILDING_BBOX_CACHE.set(points, box);
  return box;
}

/** 落点离环包围盒还超过阈值时直接跳过（米制判，与像素阈值等价）。 */
function ringNear(points: readonly PlanPoint[], pt: PlanPoint, toleranceM: number): boolean {
  const box = buildingBBox(points);
  const dx = Math.max(box.minX - pt.x, 0, pt.x - box.maxX);
  const dy = Math.max(box.minY - pt.y, 0, pt.y - box.maxY);
  return Math.hypot(dx, dy) <= toleranceM;
}

/** `plan.buildings` → 吸附候选：不足三点的退化环直接跳过（不是面，吸上去也没墙）。 */
export function doorSnapBuildings(
  buildings: readonly { id: string; points: readonly PlanPoint[] }[] | undefined,
): DoorSnapBuilding[] {
  const out: DoorSnapBuilding[] = [];
  for (const building of buildings ?? []) {
    if (!building.id || building.points.length < 3) continue;
    out.push({ id: building.id, points: building.points });
  }
  return out;
}

/** 阈值内最近的一段手画墙；没有就返回 null，调用方退回分区边/建筑边。 */
function nearestDrawnWall(
  walls: readonly DoorSnapWall[] | undefined,
  pt: PlanPoint,
  pPx: { x: number; y: number },
  viewport: PlanViewport,
  tolerance: number,
): { wall: DoorSnapWall; a: PlanPoint; b: PlanPoint; foot: PlanPoint; t: number } | null {
  if (!walls?.length) return null;
  let best: { wall: DoorSnapWall; a: PlanPoint; b: PlanPoint; foot: PlanPoint; t: number; distPx: number } | null = null;
  for (const wall of walls) {
    const [a, b] = wall.points;
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (!(lenSq > 1e-12)) continue;
    const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
    const foot = { x: a.x + dx * t, y: a.y + dy * t };
    const footPx = planPointToPixel(foot, viewport);
    const distPx = Math.hypot(footPx.x - pPx.x, footPx.y - pPx.y);
    if (!best || distPx < best.distPx) best = { wall, a, b, foot, t, distPx };
  }
  if (!best || best.distPx > tolerance) return null;
  return { wall: best.wall, a: best.a, b: best.b, foot: best.foot, t: best.t };
}

function centroid(polygon: readonly PlanPoint[]): PlanPoint {
  const n = polygon.length;
  return polygon.reduce(
    (acc, p) => ({ x: acc.x + p.x / n, y: acc.y + p.y / n }),
    { x: 0, y: 0 },
  );
}

/**
 * 落点 → 最近的室内区域边。
 * 超出 tolerancePx 返回 null；分区少于 3 点、或退化成零长边的一律跳过。
 */
export function snapDoorToIndoorEdge(input: {
  pt: PlanPoint;
  zones: readonly DoorSnapZone[];
  /** 手画的墙（`plan.walls`）：2026-11-18 用户口径，墙段优先于分区边。 */
  walls?: readonly DoorSnapWall[];
  /** 生成的室内区域（`plan.buildings`）：与分区边同权，最近者胜。 */
  buildings?: readonly DoorSnapBuilding[];
  viewport: PlanViewport;
  tolerancePx?: number;
}): DoorSnap | null {
  const tolerance = input.tolerancePx ?? DOOR_SNAP_TOLERANCE_PX;
  const pPx = planPointToPixel(input.pt, input.viewport);

  // 1) 手画的墙优先：只要某段墙在阈值内就贴墙，不再看分区边（哪怕分区边更近）。
  //    两个理由：用户明确要「墙优先」；3D 开洞只认墙，落在分区边上会变成没洞的门。
  const wallHit = nearestDrawnWall(input.walls, input.pt, pPx, input.viewport, tolerance);
  if (wallHit) {
    const { a, b, foot, t } = wallHit;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    // 法线取「门来的一侧」：门从哪边靠近，就朝哪边开。
    let nx = -uy;
    let ny = ux;
    if (nx * (input.pt.x - foot.x) + ny * (input.pt.y - foot.y) < 0) {
      nx = -nx;
      ny = -ny;
    }
    void t;
    return {
      point: foot,
      rotationDeg: (Math.atan2(uy, ux) * 180) / Math.PI,
      normalDeg: (Math.atan2(ny, nx) * 180) / Math.PI,
      wallId: wallHit.wall.id,
      edge: [a, b],
    };
  }

  type RingOwner = { zoneId?: string; buildingId?: string };
  type EdgeCandidate = {
    distPx: number;
    edge: [PlanPoint, PlanPoint];
    ring: readonly PlanPoint[];
    owner: RingOwner;
    t: number;
  };
  let best: EdgeCandidate | null = null;

  /** 环上最近的一条边（分区边、建筑边同一份算法：像素只量距离，落点在米制里算）。 */
  const nearestOnRing = (ring: readonly PlanPoint[], owner: RingOwner): EdgeCandidate | null => {
    if (ring.length < 3) return null;
    let found: EdgeCandidate | null = null;
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i] as PlanPoint;
      const b = ring[(i + 1) % ring.length] as PlanPoint;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      if (!(lenSq > 1e-12)) continue;
      // 投影系数在像素/米制里一样（等比缩放），所以用米制算 t，像素只量距离。
      const t = Math.max(0, Math.min(1, ((input.pt.x - a.x) * dx + (input.pt.y - a.y) * dy) / lenSq));
      const footPx = planPointToPixel({ x: a.x + dx * t, y: a.y + dy * t }, input.viewport);
      const distPx = Math.hypot(footPx.x - pPx.x, footPx.y - pPx.y);
      if (!found || distPx < found.distPx) found = { distPx, edge: [a, b], ring, owner, t };
    }
    return found;
  };

  for (const zone of input.zones) {
    if (!zoneIsIndoor(zone)) continue;
    const candidate = nearestOnRing(zone.polygon, { zoneId: zone.id });
    if (candidate && (!best || candidate.distPx < best.distPx)) best = candidate;
  }

  // 生成的室内区域：先按包围盒粗筛（几百栋时省掉逐边投影），再按边算距离。
  const toleranceM = tolerance * planMetersPerPixel(input.viewport);
  for (const building of input.buildings ?? []) {
    if (building.points.length < 3) continue;
    if (!ringNear(building.points, input.pt, toleranceM)) continue;
    const candidate = nearestOnRing(building.points, { buildingId: building.id });
    if (candidate && (!best || candidate.distPx < best.distPx)) best = candidate;
  }

  if (!best || best.distPx > tolerance) return null;
  const hit = best;

  const [a, b] = hit.edge;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(len > 0)) return null;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  // 法线取「朝外」那一侧：背离环的质心（分区与建筑足迹都适用）。
  const center = centroid(hit.ring);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  let nx = -uy;
  let ny = ux;
  if (nx * (center.x - mid.x) + ny * (center.y - mid.y) > 0) {
    nx = -nx;
    ny = -ny;
  }
  return {
    point: { x: a.x + (b.x - a.x) * hit.t, y: a.y + (b.y - a.y) * hit.t },
    // 长边沿墙：门贴在墙上，不是横着穿墙。
    rotationDeg: (Math.atan2(uy, ux) * 180) / Math.PI,
    // 朝外法线：只用于高亮刻度，不参与落位。
    normalDeg: (Math.atan2(ny, nx) * 180) / Math.PI,
    ...hit.owner,
    edge: [a, b],
  };
}
