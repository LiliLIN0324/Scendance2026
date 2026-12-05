/**
 * SitePlan 编辑操作纯函数层（H2-b）——边界绘制与语义分区的校验、顶点编辑、问题检测。
 *
 * 口径（评审稿 §8 功能矩阵 / §9.1 步骤 3–4）：
 * - 边界：至少 3 顶点、相邻顶点不重合、**拒绝自交提交**、面积不得低于下限；
 *   顶点移动/插入/删除后仍需整环复验，不合法即拒绝并给原因。
 * - 分区：**自交/退化阻止提交；越界允许提交但出提示**（评审稿「阻止自交提交，
 *   允许编辑后显示越界问题」）；分区贴着边界内沿（共边/顶点落在边界上）不算越界，
 *   两个分区贴边相邻不算重叠。
 * - 几何全部在局部米制 ENU（x 东、y 北）上运算，与 site-plan 契约同一坐标口径；
 *   派生量（面积）直接复用契约的 planRingAreaM2，不在本层另立公式。
 */

import { planRingAreaM2, planZoneSemanticLabels, type PlanPoint, type PlanZone, type SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { PLANNING_ZONE_COLORS, PLANNING_ZONE_OPACITY, type PlanningZoneSemantic } from '../../../lib/outdoor-plan-tokens';

/**
 * 场地边界最小面积（m²）：只用来挡「退化形状」（三点几乎共线、误点一下），不限制场地能画多小。
 *
 * 2026-11-15 用户反馈：38.7 m² 的小场地一点就报「面积太小，下限 100 m²」，改不动。
 * 快闪摊位/小型市集就是几米见方的场地，所以下限收到 2 m × 2 m，与设计范围最小边长同口径。
 */
export const PLAN_MIN_BOUNDARY_AREA_M2 = 4;
/** 单个功能分区最小面积（m²）：允许小而有效的签到/医疗点区域。 */
export const PLAN_MIN_ZONE_AREA_M2 = 1;
/** 顶点最小间距（m）：更近视为重复点击，忽略。与室内圈画 MIN_VERTEX_GAP_M 同值。 */
export const PLAN_MIN_VERTEX_GAP_M = 0.5;
/** 环顶点上限：与 site-plan 契约 planRingSchema 一致。 */
export const PLAN_RING_MAX_VERTICES = 64;
/** 越界/重叠提示列表的最大条数（面板展示截断，计算不截断）。 */
export const PLAN_ISSUE_LIST_LIMIT = 8;
/**
 * 平面坐标绝对值上限（米）：与 site-plan 契约 `planPointSchema` 的 ±5000 同口径。
 *
 * 2026-12-05 dev 3002 真机走查抓到的缺陷：概览缩放下 320 px 间距对应几十公里，圈出来的
 * 红线顶点落在 ±5000 m 之外。契约不认这种点，`saveOutdoorProjectRecord` 按设计直接抛错
 * （坏 plan 属程序缺陷），而画布提交前没有范围闸 → 用户画完闭合就静默丢数据 + 未捕获异常。
 * 范围闸必须落在**提交之前**，不能等落盘时才发现。
 */
export const PLAN_COORDINATE_LIMIT_M = 5000;

const EPS = 1e-9;

/** 编辑问题：可定位（at 为问题点的 ENU 坐标，可选）。 */
export interface PlanEditIssue {
  code: 'too-few-vertices' | 'duplicate-vertex' | 'self-intersection' | 'area-below-min' | 'too-many-vertices' | 'out-of-boundary' | 'zones-overlap' | 'bad-index' | 'out-of-range' | 'unknown-template' | 'unknown-node' | 'unknown-zone' | 'unconnected-node'
    // 2026-11-28 B-1 plan 写入口：目标 id 在当前 plan 中找不到；补丁里带了契约白名单外的字段。
    | 'not-found' | 'unknown-field'
    // 2026-11-11 用户指令：自由标注校验新增的四种问题码。
    | 'bad-vertex-count' | 'bad-radius' | 'too-small' | 'empty-text';
  message: string;
  at?: PlanPoint;
}

export type PlanEditResult<T> = { ok: true; value: T; issues?: PlanEditIssue[] } | { ok: false; issue: PlanEditIssue };

/* ---------------- 基础几何（PlanPoint，米制 ENU） ---------------- */

/** 两点距离（米）。 */
export function planPointDistanceM(a: PlanPoint, b: PlanPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function planOrient(p: PlanPoint, q: PlanPoint, r: PlanPoint): number {
  const value = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return value > EPS ? 1 : value < -EPS ? -1 : 0;
}

function planOnSegment(p: PlanPoint, q: PlanPoint, r: PlanPoint): boolean {
  return (
    q.x >= Math.min(p.x, r.x) - EPS && q.x <= Math.max(p.x, r.x) + EPS
    && q.y >= Math.min(p.y, r.y) - EPS && q.y <= Math.max(p.y, r.y) + EPS
  );
}

/** 两线段是否相交（含共线重叠与端点触碰；用于「同一环内」的自交判定——环内任何非相邻接触都算退化）。 */
function planSegmentsTouch(a1: PlanPoint, a2: PlanPoint, b1: PlanPoint, b2: PlanPoint): boolean {
  const o1 = planOrient(a1, a2, b1);
  const o2 = planOrient(a1, a2, b2);
  const o3 = planOrient(b1, b2, a1);
  const o4 = planOrient(b1, b2, a2);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && planOnSegment(a1, b1, a2)) return true;
  if (o2 === 0 && planOnSegment(a1, b2, a2)) return true;
  if (o3 === 0 && planOnSegment(b1, a1, b2)) return true;
  if (o4 === 0 && planOnSegment(b1, a2, b2)) return true;
  return false;
}

/** 两线段是否严格穿越相交（共线重叠、共享端点、贴边触碰都不算；用于跨环的越界/重叠判定）。 */
export function planSegmentsCrossStrict(a1: PlanPoint, a2: PlanPoint, b1: PlanPoint, b2: PlanPoint): boolean {
  const o1 = planOrient(a1, a2, b1);
  const o2 = planOrient(a1, a2, b2);
  const o3 = planOrient(b1, b2, a1);
  const o4 = planOrient(b1, b2, a2);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/**
 * 闭合环是否自交：任两条非相邻边接触（含共线重叠）即为退化。
 * 相邻边共享端点豁免；首尾边同样相邻。
 */
export function planRingSelfIntersects(ring: readonly PlanPoint[]): boolean {
  const n = ring.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a1 = ring[i]!;
    const a2 = ring[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      if ((j + 1) % n === i || j === (i + 1) % n) continue;
      const b1 = ring[j]!;
      const b2 = ring[(j + 1) % n]!;
      if (planSegmentsTouch(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

/** 点是否在闭合环内（边界上视为在内——分区贴边界内沿合法）。射线法 + 边界 epsilon。 */
export function planPointInRing(pt: PlanPoint, ring: readonly PlanPoint[]): boolean {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    // 边界命中：点落在该边上。
    if (planOrient(a, b, pt) === 0 && planOnSegment(a, pt, b)) return true;
    if ((a.y > pt.y) !== (b.y > pt.y)) {
      const xAtY = a.x + (pt.y - a.y) * (b.x - a.x) / (b.y - a.y);
      if (xAtY > pt.x + EPS) inside = !inside;
    }
  }
  return inside;
}

/** 点是否在闭合环的严格内部（边界上视为不在——分区共边相邻不算重叠）。 */
function planPointInRingInterior(pt: PlanPoint, ring: readonly PlanPoint[]): boolean {
  return planPointInRing(pt, ring) && !isOnRingEdge(pt, ring);
}

function isOnRingEdge(pt: PlanPoint, ring: readonly PlanPoint[]): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (planOrient(a, b, pt) === 0 && planOnSegment(a, pt, b)) return true;
  }
  return false;
}

/**
 * 两环是否「同一块地」或「一个套在另一个里」——顶点探针与严格穿越都看不到的两种情形：
 * 完全重合时顶点全落在对方边上；内接（方块里的菱形）时小环顶点全在大环边上。
 * 先用包围盒粗筛，不相嵌的常见情形（共边相邻、分离）不多付点运算的代价。
 */
function planRingsCoincideOrInscribed(a: readonly PlanPoint[], b: readonly PlanPoint[]): boolean {
  const span = (ring: readonly PlanPoint[]) => ({
    w: Math.min(...ring.map(p => p.x)), e: Math.max(...ring.map(p => p.x)),
    s: Math.min(...ring.map(p => p.y)), n: Math.max(...ring.map(p => p.y)),
  });
  const inside = (inner: ReturnType<typeof span>, outer: ReturnType<typeof span>) =>
    inner.w >= outer.w - EPS && inner.e <= outer.e + EPS && inner.s >= outer.s - EPS && inner.n <= outer.n + EPS;
  const [sa, sb] = [span(a), span(b)];
  const smaller = inside(sa, sb) ? a : inside(sb, sa) ? b : null;
  if (!smaller) return false;
  const larger = smaller === a ? b : a;
  const areaSmall = planRingAreaM2(smaller);
  const areaLarge = planRingAreaM2(larger);
  if (areaSmall < EPS) return false;
  // 包围盒一样大还可能是贴边错位（共边相邻的等大分区），所以要求小环顶点全部落在大环的闭区域内。
  if (!smaller.every(pt => planPointInRing(pt, larger))) return false;
  // 完全重合：面积相等且小环顶点全在大环边界上。
  if (Math.abs(areaSmall - areaLarge) <= 1e-6 * Math.max(1, areaLarge)
    && smaller.every(pt => isOnRingEdge(pt, larger))) return true;
  // 内接：大环是凸的，小环顶点全在其闭区域内 → 小环整块落在大环里。
  return isConvexRing(larger);
}

/** 环是否凸（各顶点转向一致；共线顶点不算拐弯）。 */
function isConvexRing(ring: readonly PlanPoint[]): boolean {
  let sign = 0;
  for (let i = 0; i < ring.length; i++) {
    const turn = planOrient(ring[i]!, ring[(i + 1) % ring.length]!, ring[(i + 2) % ring.length]!);
    if (turn === 0) continue;
    if (sign !== 0 && turn !== sign) return false;
    sign = turn;
  }
  return true;
}

/** 两环是否有面积交集（严格判定：共边/顶点触碰不算重叠；完全重合与内接算重叠）。 */
export function planRingsOverlap(a: readonly PlanPoint[], b: readonly PlanPoint[]): boolean {
  if (planRingsCoincideOrInscribed(a, b)) return true;
  for (const pt of a) if (planPointInRingInterior(pt, b)) return true;
  for (const pt of b) if (planPointInRingInterior(pt, a)) return true;
  // 2026-11-15：只比顶点 + 严格穿越会漏掉「边叠在一起」的情形（两个方块错开半格时，
  // 顶点全落在对方边上、交叉点又都在端点）。再拿每条边的中点探一次内部，就能拦住它。
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i]!;
    const a2 = a[(i + 1) % a.length]!;
    if (planPointInRingInterior({ x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 }, b)) return true;
  }
  for (let i = 0; i < b.length; i++) {
    const b1 = b[i]!;
    const b2 = b[(i + 1) % b.length]!;
    if (planPointInRingInterior({ x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 }, a)) return true;
  }
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i]!;
    const a2 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j++) {
      const b1 = b[j]!;
      const b2 = b[(j + 1) % b.length]!;
      if (planSegmentsCrossStrict(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

/** inner 环是否整体在 outer 环内的判定已内联进 zoneOutsideBoundaryIssue（需返回问题位置）。 */

/* ---------------- 边界校验与顶点编辑 ---------------- */

/** 环里有没有顶点超出坐标系范围（非有限数同样算越界：契约只收有限数）。 */
export function checkRingWithinPlanRange(
  ring: readonly PlanPoint[],
  label: string,
): { ok: true } | { ok: false; issue: PlanEditIssue } {
  for (const pt of ring) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)
      || Math.abs(pt.x) > PLAN_COORDINATE_LIMIT_M || Math.abs(pt.y) > PLAN_COORDINATE_LIMIT_M) {
      return {
        ok: false,
        issue: {
          code: 'out-of-range',
          message: `${label}超出场地坐标系 ±${PLAN_COORDINATE_LIMIT_M} m 范围，请先放大地图再画。`,
          at: pt,
        },
      };
    }
  }
  return { ok: true };
}

/**
 * 整份 plan 的坐标范围闸：任何一个带米制点的字段越界都算不合格（落盘会抛错）。
 *
 * 画布的 `refusePlanWrite` 在提交前统一过一遍，覆盖红线、设计范围（含自动外扩出来的
 * 那一圈）、分区、设施、动线、出入口、人员、车辆、测量、标注、墙体与建筑足迹——
 * 不需要每个写入口各记一遍。
 */
export function planCoordinateRangeIssue(plan: SitePlanData): PlanEditIssue | null {
  const fields: [string, readonly PlanPoint[] | undefined][] = [
    ['用地红线', plan.boundary],
    ['设计范围', plan.designScope],
    ...plan.zones.map(zone => [`分区「${zone.name}」`, zone.polygon] as [string, readonly PlanPoint[]]),
    ...plan.facilities.map(item => [`设施「${item.name}」`, [item.position]] as [string, readonly PlanPoint[]]),
    ...plan.routes.map(item => [`动线「${item.name}」`, item.points] as [string, readonly PlanPoint[]]),
    ...plan.nodes.map(item => [`出入口「${item.name}」`, [item.position]] as [string, readonly PlanPoint[]]),
    ...plan.workers.map(item => [`人员「${item.role}」`, [item.position]] as [string, readonly PlanPoint[]]),
    ...(plan.vehicles ?? []).map(item => ['车辆', [item.position]] as [string, readonly PlanPoint[]]),
    ...(plan.measurements ?? []).map(item => [`测量「${item.name}」`, item.points] as [string, readonly PlanPoint[]]),
    ...(plan.annotations ?? []).map(item => [`标注「${item.name}」`, item.points] as [string, readonly PlanPoint[]]),
    ...(plan.walls ?? []).map(item => ['墙体', item.points] as [string, readonly PlanPoint[]]),
    ...(plan.buildings ?? []).map(item => [`建筑「${item.name ?? item.id}」`, item.points] as [string, readonly PlanPoint[]]),
  ];
  for (const [label, ring] of fields) {
    if (!ring) continue;
    const check = checkRingWithinPlanRange(ring, label);
    if (!check.ok) return check.issue;
  }
  return null;
}

/** 边界/分区环的基础校验：顶点数、坐标范围、相邻重复、自交、面积下限。 */
export function checkPlanRing(
  ring: readonly PlanPoint[],
  minAreaM2: number,
  label: string,
): { ok: true; areaM2: number } | { ok: false; issue: PlanEditIssue } {
  if (ring.length < 3) {
    return { ok: false, issue: { code: 'too-few-vertices', message: `${label}至少要 3 个顶点，现在有 ${ring.length} 个。` } };
  }
  if (ring.length > PLAN_RING_MAX_VERTICES) {
    return { ok: false, issue: { code: 'too-many-vertices', message: `${label}顶点超过上限 ${PLAN_RING_MAX_VERTICES} 个。` } };
  }
  const range = checkRingWithinPlanRange(ring, label);
  if (!range.ok) return { ok: false, issue: range.issue };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (planPointDistanceM(a, b) < PLAN_MIN_VERTEX_GAP_M) {
      return { ok: false, issue: { code: 'duplicate-vertex', message: `${label}存在重合顶点（位置 ${a.x.toFixed(1)}, ${a.y.toFixed(1)}）。`, at: a } };
    }
  }
  if (planRingSelfIntersects(ring)) {
    return { ok: false, issue: { code: 'self-intersection', message: `${label}自相交了（边和边交叉），请按顺序描一圈。` } };
  }
  const areaM2 = planRingAreaM2(ring);
  if (areaM2 < minAreaM2) {
    return { ok: false, issue: { code: 'area-below-min', message: `${label}面积太小（约 ${areaM2.toFixed(1)} m²），下限 ${minAreaM2} m²。` } };
  }
  return { ok: true, areaM2 };
}

/** 场地边界校验（面积下限 = PLAN_MIN_BOUNDARY_AREA_M2）。 */
export function checkBoundaryRing(ring: readonly PlanPoint[]): { ok: true; areaM2: number } | { ok: false; issue: PlanEditIssue } {
  return checkPlanRing(ring, PLAN_MIN_BOUNDARY_AREA_M2, '用地红线');
}

function revalidateRing(ring: readonly PlanPoint[], minAreaM2: number, label: string): PlanEditResult<PlanPoint[]> {
  const check = checkPlanRing(ring, minAreaM2, label);
  return check.ok ? { ok: true, value: [...ring] } : { ok: false, issue: check.issue };
}

/** 移动第 index 个顶点；移动后整环复验（重合/自交/面积），不合法即拒绝。 */
export function moveRingVertex(
  ring: readonly PlanPoint[],
  index: number,
  next: PlanPoint,
  opts: { minAreaM2?: number; label?: string } = {},
): PlanEditResult<PlanPoint[]> {
  const label = opts.label ?? '用地红线';
  const minAreaM2 = opts.minAreaM2 ?? PLAN_MIN_BOUNDARY_AREA_M2;
  if (!Number.isInteger(index) || index < 0 || index >= ring.length) {
    return { ok: false, issue: { code: 'bad-index', message: `${label}顶点序号越界（${index}）。` } };
  }
  if (!Number.isFinite(next.x) || !Number.isFinite(next.y)) {
    return { ok: false, issue: { code: 'duplicate-vertex', message: `${label}新顶点坐标无效。` } };
  }
  const moved = ring.map((p, i) => (i === index ? { x: next.x, y: next.y } : p));
  return revalidateRing(moved, minAreaM2, label);
}

/** 在第 edgeIndex 条边（v[edgeIndex] → v[edgeIndex+1]）上插入顶点。 */
export function insertRingVertex(
  ring: readonly PlanPoint[],
  edgeIndex: number,
  point: PlanPoint,
  opts: { minAreaM2?: number; label?: string } = {},
): PlanEditResult<PlanPoint[]> {
  const label = opts.label ?? '用地红线';
  const minAreaM2 = opts.minAreaM2 ?? PLAN_MIN_BOUNDARY_AREA_M2;
  if (!Number.isInteger(edgeIndex) || edgeIndex < 0 || edgeIndex >= ring.length) {
    return { ok: false, issue: { code: 'bad-index', message: `${label}边序号越界（${edgeIndex}）。` } };
  }
  if (ring.length >= PLAN_RING_MAX_VERTICES) {
    return { ok: false, issue: { code: 'too-many-vertices', message: `${label}顶点已达上限 ${PLAN_RING_MAX_VERTICES} 个。` } };
  }
  const inserted = [...ring.slice(0, edgeIndex + 1), { x: point.x, y: point.y }, ...ring.slice(edgeIndex + 1)];
  return revalidateRing(inserted, minAreaM2, label);
}

/** 删除第 index 个顶点；删除后仍须 ≥3 顶点且不自交、面积达标。 */
export function removeRingVertex(
  ring: readonly PlanPoint[],
  index: number,
  opts: { minAreaM2?: number; label?: string } = {},
): PlanEditResult<PlanPoint[]> {
  const label = opts.label ?? '用地红线';
  const minAreaM2 = opts.minAreaM2 ?? PLAN_MIN_BOUNDARY_AREA_M2;
  if (!Number.isInteger(index) || index < 0 || index >= ring.length) {
    return { ok: false, issue: { code: 'bad-index', message: `${label}顶点序号越界（${index}）。` } };
  }
  if (ring.length <= 3) {
    return { ok: false, issue: { code: 'too-few-vertices', message: `${label}至少保留 3 个顶点，不能再删。` } };
  }
  const removed = ring.filter((_, i) => i !== index);
  return revalidateRing(removed, minAreaM2, label);
}

/* ---------------- 语义分区 ---------------- */

/** 分区语义默认色（未显式指定 color 时使用）。 */
export function defaultZoneColor(semantic: PlanningZoneSemantic): string {
  return PLANNING_ZONE_COLORS[semantic];
}

/** 分区填充透明度：显式 opacity 优先，缺省取 tokens 默认值；夹在可编辑区间内。 */
export function planZoneFillAlpha(zone: { opacity?: number | undefined }): number {
  const raw = zone.opacity ?? PLANNING_ZONE_OPACITY.default;
  return Math.min(PLANNING_ZONE_OPACITY.max, Math.max(PLANNING_ZONE_OPACITY.min, raw));
}

/** 分区多边形相对场地边界的越界问题；贴边（顶点落在边界上/共边）不算越界。
    2026-11-11：边界未画（<3 点，新草稿零边界起步）时不判越界——没有基准就没有「出界」。 */
export function zoneOutsideBoundaryIssue(
  polygon: readonly PlanPoint[],
  boundary: readonly PlanPoint[],
): PlanEditIssue | null {
  if (boundary.length < 3) return null;
  for (const pt of polygon) {
    if (!planPointInRing(pt, boundary)) {
      return { code: 'out-of-boundary', message: '分区越界：有顶点落在用地红线之外。', at: pt };
    }
  }
  for (let i = 0; i < polygon.length; i++) {
    const p1 = polygon[i]!;
    const p2 = polygon[(i + 1) % polygon.length]!;
    for (let j = 0; j < boundary.length; j++) {
      const b1 = boundary[j]!;
      const b2 = boundary[(j + 1) % boundary.length]!;
      if (planSegmentsCrossStrict(p1, p2, b1, b2)) {
        return { code: 'out-of-boundary', message: '分区越界：边穿出了用地红线。', at: p2 };
      }
    }
  }
  return null;
}

/** 两个分区是否有面积交集（共边/触碰不算）。 */
export function planZonesOverlap(a: readonly PlanPoint[], b: readonly PlanPoint[]): boolean {
  return planRingsOverlap(a, b);
}

export interface PlanZoneIssue {
  zoneId: string;
  zoneName: string;
  issue: PlanEditIssue;
  /** 重叠问题标注对侧分区名。 */
  otherZoneName?: string;
}

/** 全案分区问题：越界（逐区）+ 重叠（逐对），顺序稳定（按分区原序/对序）。 */
export function planZoneIssues(
  plan: { boundary: readonly PlanPoint[]; zones: readonly { id: string; name: string; polygon: readonly PlanPoint[] }[] },
): PlanZoneIssue[] {
  const issues: PlanZoneIssue[] = [];
  for (const zone of plan.zones) {
    if (zone.polygon.length < 3) continue;
    const outside = zoneOutsideBoundaryIssue(zone.polygon, plan.boundary);
    if (outside) issues.push({ zoneId: zone.id, zoneName: zone.name, issue: outside });
  }
  for (let i = 0; i < plan.zones.length; i++) {
    for (let j = i + 1; j < plan.zones.length; j++) {
      const a = plan.zones[i]!;
      const b = plan.zones[j]!;
      if (a.polygon.length < 3 || b.polygon.length < 3) continue;
      if (planZonesOverlap(a.polygon, b.polygon)) {
        issues.push({ zoneId: a.id, zoneName: a.name, issue: { code: 'zones-overlap', message: `与「${b.name}」面积重叠。` }, otherZoneName: b.name });
      }
    }
  }
  return issues;
}

export interface BuildZoneInput {
  semantic: PlanningZoneSemantic;
  name: string;
  polygon: readonly PlanPoint[];
  color?: string;
  opacity?: number;
  notes?: string;
  id?: string;
}

/**
 * 建立一个语义分区并提交进全案：自交/退化（<3 点、重合顶点、面积 < 1 m²）阻止提交；
 * 越界允许提交但随结果返回提示（评审稿口径「阻止自交提交，允许编辑后显示越界问题」）。
 */
export function buildZone(
  input: BuildZoneInput,
  boundary: readonly PlanPoint[],
  existingZones: readonly { id: string; name: string; polygon: readonly PlanPoint[] }[] = [],
): PlanEditResult<PlanZone> {
  const label = `分区「${input.name}」`;
  const check = checkPlanRing(input.polygon, PLAN_MIN_ZONE_AREA_M2, label);
  if (!check.ok) return { ok: false, issue: check.issue };
  const issues: PlanEditIssue[] = [];
  const outside = zoneOutsideBoundaryIssue(input.polygon, boundary);
  if (outside) issues.push(outside);
  for (const other of existingZones) {
    if (other.polygon.length < 3) continue;
    if (planZonesOverlap(input.polygon, other.polygon)) {
      issues.push({ code: 'zones-overlap', message: `与已有分区「${other.name}」面积重叠。` });
    }
  }
  const zone: PlanZone = {
    id: input.id ?? crypto.randomUUID(),
    semantic: input.semantic,
    name: input.name,
    polygon: input.polygon.map(p => ({ x: p.x, y: p.y })),
    color: input.color ?? defaultZoneColor(input.semantic),
    // 2026-11-14 用户指令「建筑给室内分区」：室内区域语义即室内环境——排物件自动避开。
    ...(input.semantic === 'indoor' ? { environment: 'indoor' as const } : {}),
    ...(input.opacity !== undefined ? { opacity: input.opacity } : {}),
    notes: input.notes ?? '',
  };
  return { ok: true, value: zone, issues };
}

/**
 * 画布上「提交前必须挡住」的硬校验：自交/退化（<3 点、重合顶点、面积 <1 m²）/越界。
 *
 * 2026-11-15 用户指令：分区重叠**不挡编辑**——两个分区叠在一起时还得能继续拖，只在画布上
 * 常驻一条报错，挪开就自动消失（重叠提示由 planZoneIssues 产出，不在这里拒绝提交）。
 */
export function zoneEditBlockingIssue(
  polygon: readonly PlanPoint[],
  boundary: readonly PlanPoint[],
  label: string,
): PlanEditIssue | null {
  const ring = checkPlanRing(polygon, PLAN_MIN_ZONE_AREA_M2, label);
  if (!ring.ok) return ring.issue;
  return zoneOutsideBoundaryIssue(polygon, boundary);
}

/** 分区语义与文案一致性守卫：tokens 的语义集必须与契约九类完全对齐（防两处漂移）。 */
export function zoneSemanticsAlignedWithContract(contractSemantics: readonly string[]): boolean {
  const tokenSemantics = Object.keys(PLANNING_ZONE_COLORS);
  if (tokenSemantics.length !== contractSemantics.length) return false;
  for (const semantic of contractSemantics) {
    if (!tokenSemantics.includes(semantic)) return false;
    if (!(semantic in planZoneSemanticLabels)) return false;
  }
  return true;
}
