/**
 * 场地框架（R4/R5 场地布局引擎第一步）：把已确认的用地边界与出入口依据，整理成道路骨架
 * （roads.ts）和分区布局（site-layout.ts）共用的「正面—进深」坐标系。
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §8 第 1 步。
 *
 * 口径：
 * - 边界是唯一的真。没有边界就没有场地框架，这里直接报错，不悄悄排一块空地。
 * - 入口只认依据。主入口 = 已确认的出入口节点（复用 confirmedOutdoorEntrances 的判定）；
 *   车行 / 后勤入口 = 名称或备注提到「车 / 货运 / 后勤 / 装卸 / 消防」的已确认节点，或是既有
 *   车行 / 后勤路线的起终点节点。没有依据时不发明入口：按公开规则（最长边，并列取南）假定正面，
 *   并写一条假设留给回执。
 * - 局部坐标：u 沿前缘向右（站在场外面向场地），v 自前缘向场内。frontDeg 是「从前缘指向场内」
 *   的 ENU 数学角（南入 = 90°）。道路和分区先在这套坐标里算，再转回 ENU。
 * - 内缩线用逐顶点平移（相邻两条边各自向内平移后求交），不用直骨架：矩形和凸多边形精确，
 *   凹多边形只要内缩量小于最窄部位同样精确。平移后自交、跑出边界或不成形的，退回原始边界并记假设。
 *
 * 纯函数，不改入参。
 */
import {
  planRingAreaM2,
  type PlanPoint,
  type SitePlanData,
} from '../../../../../supabase/functions/_shared/site-plan';
import { confirmedOutdoorEntrances } from '../outdoor-event-logic';
import { checkBoundaryRing, planPointInRing } from '../site-plan-editing';

/** 长宽比达到它就算狭长场地（沿街策略的门槛，设计假设）。 */
export const ELONGATED_ASPECT = 2;
/** 退界：最多 3 m、窄边的 8%；与 proposeUseZones 现有口径一致。 */
export const MARGIN_MAX_M = 3;
export const MARGIN_RATIO = 0.08;
/** 分区之间的余隙：最多 2 m、窄边的 3%；与 proposeUseZones 现有口径一致。 */
export const GUTTER_MAX_M = 2;
export const GUTTER_RATIO = 0.03;

/** 尖角内缩的斜接上限（倍）：超过就把角切成两点，不让尖角戳出一条长刺。 */
const MITRE_LIMIT = 4;
/** 顶点数超过它的凸多边形不再叫「紧凑」（近似圆 / 多边形广场），归到不规则。 */
const IRREGULAR_MAX_VERTICES = 8;
const EPS = 1e-9;
const RAD_PER_DEG = Math.PI / 180;
const DEG_PER_RAD = 180 / Math.PI;

/** 场地已有依据的统一入口；不产生新节点，也不把设计朝向写成已确认入口。 */
export function buildSiteFrame(plan: Pick<SitePlanData, 'boundary' | 'nodes' | 'routes'>): SiteFrame {
  if (plan.boundary.length < 3 || !checkBoundaryRing(plan.boundary).ok) throw new Error('场地边界无效，无法生成配方布局。');
  const boundary = plan.boundary.map(point => ({ ...point }));
  const bbox = { w: Math.min(...boundary.map(p => p.x)), e: Math.max(...boundary.map(p => p.x)), s: Math.min(...boundary.map(p => p.y)), n: Math.max(...boundary.map(p => p.y)) };
  const center = { x: (bbox.w + bbox.e) / 2, y: (bbox.s + bbox.n) / 2 };
  const width = bbox.e - bbox.w;
  const depth = bbox.n - bbox.s;
  const marginM = Math.min(MARGIN_MAX_M, Math.min(width, depth) * MARGIN_RATIO);
  const inset = insetRingInward(boundary, marginM) ?? boundary;
  const confirmed = confirmedOutdoorEntrances(plan.nodes, boundary);
  const assumptions: string[] = [];
  const entrances: SiteEntrance[] = confirmed.map(node => ({ point: { ...node.position }, evidence: 'confirmed', vehicle: /车|货运|后勤|装卸|消防/.test(node.name + node.notes), name: node.name, nodeId: node.id }));
  if (!entrances.length) {
    // 仅决定候选朝向，不能成为业务入口节点或可达性依据。
    // 取南侧边中点而不是角点：从角点起排的整宽道路第一段就有半幅落在边界外，会一条都生成不出来。
    let edgeStart = boundary[0]!;
    let edgeEnd = boundary[1 % boundary.length]!;
    for (let i = 0; i < boundary.length; i += 1) {
      const a = boundary[i]!;
      const b = boundary[(i + 1) % boundary.length]!;
      if ((a.y + b.y) / 2 < (edgeStart.y + edgeEnd.y) / 2) { edgeStart = a; edgeEnd = b; }
    }
    const point = { x: (edgeStart.x + edgeEnd.x) / 2, y: (edgeStart.y + edgeEnd.y) / 2 };
    entrances.push({ point: { ...point }, evidence: 'assumed', vehicle: false, name: '候选前缘' });
    assumptions.push('未取得已确认入口；候选朝向取场地南侧，不代表入口位置已核实。');
  }
  if (inset === boundary) assumptions.push('边界内缩无法保持有效多边形，使用原边界并逐件检查。');
  const frontPoint = entrances[0]!.point;
  const frontDeg = angleOfDeg(center.x - frontPoint.x, center.y - frontPoint.y);
  const vehicleNodeIds = new Set(plan.routes.filter(route => route.kind !== 'pedestrian').flatMap(route => [route.startNodeId, route.endNodeId]).filter((id): id is string => !!id));
  for (const entrance of entrances) if (entrance.nodeId && vehicleNodeIds.has(entrance.nodeId)) entrance.vehicle = true;
  const aspect = Math.max(width, depth) / Math.max(0.001, Math.min(width, depth));
  return { boundary, inset, marginM, gutterM: Math.min(GUTTER_MAX_M, Math.min(width, depth) * GUTTER_RATIO), bbox, areaM2: planRingAreaM2(boundary), usableAreaM2: planRingAreaM2(inset), entrances, vehicleEntrances: entrances.filter(entry => entry.vehicle), frontDeg, frontPoint, aspect, shape: aspect >= ELONGATED_ASPECT ? 'elongated' : boundary.length === 4 ? 'rect' : boundary.length <= IRREGULAR_MAX_VERTICES ? 'compact' : 'irregular', assumptions };
}

export interface SiteEntrance {
  /** 边界上的点（节点投影到最近的边界边）。 */
  point: PlanPoint;
  evidence: 'confirmed' | 'assumed' | 'unverified-node';
  vehicle: boolean;
  name: string;
  nodeId?: string;
}

export interface SiteFrame {
  boundary: PlanPoint[];
  /** 退界后的内缩线；内缩不成形时等于 boundary（并写进 assumptions）。 */
  inset: PlanPoint[];
  marginM: number;
  gutterM: number;
  bbox: { w: number; e: number; s: number; n: number };
  areaM2: number;
  usableAreaM2: number;
  /** entrances[0] 恒为主入口（已确认或假定）；其后是其余已确认入口、未核对的节点。 */
  entrances: SiteEntrance[];
  vehicleEntrances: SiteEntrance[];
  /** 从前缘指向场内的方向（ENU 数学角，度）。 */
  frontDeg: number;
  /** 主入口在前缘上的点（没有依据时 = 假定前缘的中点）。 */
  frontPoint: PlanPoint;
  /** 最长边 / 最短边。 */
  aspect: number;
  shape: 'rect' | 'elongated' | 'compact' | 'irregular';
  assumptions: string[];
}

/** 场地坐标里的点：u 沿前缘向右，v 自前缘向场内，单位米。 */
export interface FramePoint {
  u: number;
  v: number;
}

/** 场地坐标里的轴对齐矩形（分区条带、道路走廊、障碍包围盒都用它）。 */
export interface FrameRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** ENU ↔ 场地坐标的换算。 */
export interface SiteBasis {
  readonly frontPoint: PlanPoint;
  /** 前缘指向场内的单位向量。 */
  readonly inward: PlanPoint;
  /** 沿前缘向右的单位向量。 */
  readonly right: PlanPoint;
  toLocal(point: PlanPoint): FramePoint;
  toWorld(point: FramePoint): PlanPoint;
}

/* ---------------- 角度与方向 ---------------- */

/** 角度归一到 [0, 360)，顺手抹掉浮点噪声（atan2(1, 0) 换算出来是 90.00000000000001）。 */
export function normDeg(deg: number): number {
  const turns = deg / 360;
  const wrapped = (turns - Math.floor(turns)) * 360;
  const rounded = Math.round(wrapped * 1e9) / 1e9;
  return rounded >= 360 ? 0 : rounded;
}

/** 方向角上的单位向量。直角用精确值，免得 cos(90°) 的 6e-17 把坐标弄脏。 */
export function unitAtDeg(deg: number): PlanPoint {
  const d = normDeg(deg);
  if (d === 0) return { x: 1, y: 0 };
  if (d === 90) return { x: 0, y: 1 };
  if (d === 180) return { x: -1, y: 0 };
  if (d === 270) return { x: 0, y: -1 };
  const rad = d * RAD_PER_DEG;
  return { x: Math.cos(rad), y: Math.sin(rad) };
}

/** 向量的 ENU 数学角（0 = +x 东，逆时针为正）。 */
export function angleOfDeg(x: number, y: number): number {
  return normDeg(Math.atan2(y, x) * DEG_PER_RAD);
}

/** 坐标抹到 1e-6 m：同一局部坐标换算出的点在世界坐标里逐位一致。 */
export function roundPoint(point: PlanPoint): PlanPoint {
  return { x: Math.round(point.x * 1e6) / 1e6, y: Math.round(point.y * 1e6) / 1e6 };
}

export function siteBasis(frame: Pick<SiteFrame, 'frontDeg' | 'frontPoint'>): SiteBasis {
  const inward = unitAtDeg(frame.frontDeg);
  // 右手边 = 进深方向顺时针转 90°：南入时进深朝北，右 = 东。
  const right = { x: inward.y, y: -inward.x };
  const origin = frame.frontPoint;
  return {
    frontPoint: origin,
    inward,
    right,
    toLocal(point) {
      const dx = point.x - origin.x;
      const dy = point.y - origin.y;
      return { u: dx * right.x + dy * right.y, v: dx * inward.x + dy * inward.y };
    },
    toWorld(point) {
      return {
        x: origin.x + point.u * right.x + point.v * inward.x,
        y: origin.y + point.u * right.y + point.v * inward.y,
      };
    },
  };
}

/* ---------------- 环的基础量 ---------------- */

function signedArea(ring: readonly PlanPoint[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function unit(x: number, y: number): PlanPoint | null {
  const length = Math.hypot(x, y);
  return length > EPS ? { x: x / length, y: y / length } : null;
}

/** 闭合环的有向面积（逆时针为正）。 */
export function frameRingArea(ring: readonly FramePoint[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a.u * b.v - b.u * a.v;
  }
  return sum / 2;
}

export function ringInFrame(basis: SiteBasis, ring: readonly PlanPoint[]): FramePoint[] {
  return ring.map((point) => basis.toLocal(point));
}

export function frameRectBounds(points: readonly FramePoint[]): FrameRect {
  let u0 = Number.POSITIVE_INFINITY;
  let v0 = Number.POSITIVE_INFINITY;
  let u1 = Number.NEGATIVE_INFINITY;
  let v1 = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    if (point.u < u0) u0 = point.u;
    if (point.u > u1) u1 = point.u;
    if (point.v < v0) v0 = point.v;
    if (point.v > v1) v1 = point.v;
  }
  return { u0, v0, u1, v1 };
}

export function expandRect(rect: FrameRect, by: number): FrameRect {
  return { u0: rect.u0 - by, v0: rect.v0 - by, u1: rect.u1 + by, v1: rect.v1 + by };
}

export function rectWidth(rect: FrameRect): number {
  return rect.u1 - rect.u0;
}

export function rectHeight(rect: FrameRect): number {
  return rect.v1 - rect.v0;
}

/** 场地坐标里的轴对齐矩形 → ENU 四角环。 */
export function frameRectRing(basis: SiteBasis, rect: FrameRect): PlanPoint[] {
  return [
    { u: rect.u0, v: rect.v0 },
    { u: rect.u1, v: rect.v0 },
    { u: rect.u1, v: rect.v1 },
    { u: rect.u0, v: rect.v1 },
  ].map((point) => roundPoint(basis.toWorld(point)));
}

/* ---------------- 场地坐标里的环运算 ---------------- */

function frameOrient(a: FramePoint, b: FramePoint, c: FramePoint): number {
  const value = (b.u - a.u) * (c.v - a.v) - (b.v - a.v) * (c.u - a.u);
  return value > EPS ? 1 : value < -EPS ? -1 : 0;
}

function frameOnSegment(p: FramePoint, q: FramePoint, r: FramePoint): boolean {
  return (
    q.u >= Math.min(p.u, r.u) - EPS && q.u <= Math.max(p.u, r.u) + EPS
    && q.v >= Math.min(p.v, r.v) - EPS && q.v <= Math.max(p.v, r.v) + EPS
  );
}

function frameSegmentsTouch(a1: FramePoint, a2: FramePoint, b1: FramePoint, b2: FramePoint): boolean {
  const o1 = frameOrient(a1, a2, b1);
  const o2 = frameOrient(a1, a2, b2);
  const o3 = frameOrient(b1, b2, a1);
  const o4 = frameOrient(b1, b2, a2);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && frameOnSegment(a1, b1, a2)) return true;
  if (o2 === 0 && frameOnSegment(a1, b2, a2)) return true;
  if (o3 === 0 && frameOnSegment(b1, a1, b2)) return true;
  if (o4 === 0 && frameOnSegment(b1, a2, b2)) return true;
  return false;
}

/** 场地坐标里的闭合环是否自交（口径同 site-plan-editing 的 planRingSelfIntersects）。 */
export function frameRingSelfIntersects(ring: readonly FramePoint[]): boolean {
  const n = ring.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a1 = ring[i];
    const a2 = ring[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      if ((j + 1) % n === i || j === (i + 1) % n) continue;
      if (frameSegmentsTouch(a1, a2, ring[j], ring[(j + 1) % n])) return true;
    }
  }
  return false;
}

/** 点是否在场地坐标的闭合环内（边界上算在内）。 */
export function framePointInRing(point: FramePoint, ring: readonly FramePoint[]): boolean {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (frameOrient(a, b, point) === 0 && frameOnSegment(a, point, b)) return true;
    if (a.v > point.v !== b.v > point.v) {
      const uAtV = a.u + ((point.v - a.v) * (b.u - a.u)) / (b.v - a.v);
      if (uAtV > point.u + EPS) inside = !inside;
    }
  }
  return inside;
}

function pointOnSegment(point: FramePoint, a: FramePoint, b: FramePoint, tolerance: number): boolean {
  const du = b.u - a.u;
  const dv = b.v - a.v;
  const length2 = du * du + dv * dv;
  const t = length2 > EPS ? ((point.u - a.u) * du + (point.v - a.v) * dv) / length2 : 0;
  if (t < -EPS || t > 1 + EPS) return false;
  const x = a.u + Math.max(0, Math.min(1, t)) * du;
  const y = a.v + Math.max(0, Math.min(1, t)) * dv;
  return Math.hypot(point.u - x, point.v - y) <= tolerance;
}

function cyclicSlice<T>(items: readonly T[], from: number, to: number): T[] {
  const n = items.length;
  const out: T[] = [];
  for (let i = from; ; i = (i + 1) % n) {
    out.push(items[i]);
    if (i === to) break;
  }
  return out;
}

/**
 * 把「捏了一点」的环拆成几个简单环。
 *
 * Sutherland–Hodgman 裁凹多边形时，两块不相邻的裁剪结果之间会连一条落在裁剪线上的「桥」
 * （U 形场地拦腰裁一刀就会这样）。桥不拆，一个分区就跨过了凹口。判定：某个顶点落在
 * 不相邻的那条边上，就在这里断开，桥丢弃。
 */
function splitPinchedRing(ring: readonly FramePoint[]): FramePoint[][] {
  const n = ring.length;
  if (n < 4) return [];
  for (let p = 0; p < n; p++) {
    const vertex = ring[p];
    for (let e = 0; e < n; e++) {
      if (e === p || (e + 1) % n === p) continue;
      if (!pointOnSegment(vertex, ring[e], ring[(e + 1) % n], 1e-7)) continue;
      const first = cyclicSlice(ring, e + 1, p);
      const second = cyclicSlice(ring, p + 1, e);
      return [...splitPinchedRing(first), ...splitPinchedRing(second)];
    }
  }
  return [ring.map((point) => ({ u: point.u, v: point.v }))];
}

function dropCollinear(ring: readonly FramePoint[]): FramePoint[] {
  const n = ring.length;
  const out: FramePoint[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ring[(i + n - 1) % n];
    const vertex = ring[i];
    const next = ring[(i + 1) % n];
    const turn = (vertex.u - prev.u) * (next.v - vertex.v) - (vertex.v - prev.v) * (next.u - vertex.u);
    const back = (vertex.u - prev.u) * (next.u - vertex.u) + (vertex.v - prev.v) * (next.v - vertex.v);
    if (Math.abs(turn) <= 1e-9 * Math.max(1, back) && back > 0) continue;
    out.push(vertex);
  }
  return out;
}

/**
 * 轴对齐矩形与任意闭合环求交，返回不相交的几块（面积大的在前）。
 * 分区只取最大的一块：矩形跨过凹口时另一块绝不被一起算进同一个分区。
 */
export function clipFrameRect(ring: readonly FramePoint[], rect: FrameRect): FramePoint[][] {
  let current: FramePoint[] = ring.map((point) => ({ u: point.u, v: point.v }));
  const clipBy = (keep: (point: FramePoint) => boolean, cut: (a: FramePoint, b: FramePoint) => FramePoint): void => {
    const out: FramePoint[] = [];
    const n = current.length;
    for (let i = 0; i < n; i++) {
      const a = current[i];
      const b = current[(i + 1) % n];
      const keepA = keep(a);
      const keepB = keep(b);
      if (keepA) out.push(a);
      if (keepA !== keepB) out.push(cut(a, b));
    }
    current = [];
    for (const point of out) {
      const last = current[current.length - 1];
      if (!last || Math.hypot(point.u - last.u, point.v - last.v) > 1e-6) current.push(point);
    }
    while (current.length > 1) {
      const head = current[0];
      const tail = current[current.length - 1];
      if (Math.hypot(head.u - tail.u, head.v - tail.v) > 1e-6) break;
      current.pop();
    }
  };
  const cutU = (level: number) => (a: FramePoint, b: FramePoint): FramePoint => {
    const k = (level - a.u) / (b.u - a.u);
    return { u: level, v: a.v + k * (b.v - a.v) };
  };
  const cutV = (level: number) => (a: FramePoint, b: FramePoint): FramePoint => {
    const k = (level - a.v) / (b.v - a.v);
    return { u: a.u + k * (b.u - a.u), v: level };
  };
  clipBy((point) => point.u >= rect.u0 - EPS, cutU(rect.u0));
  clipBy((point) => point.u <= rect.u1 + EPS, cutU(rect.u1));
  clipBy((point) => point.v >= rect.v0 - EPS, cutV(rect.v0));
  clipBy((point) => point.v <= rect.v1 + EPS, cutV(rect.v1));
  return splitPinchedRing(current)
    .map(dropCollinear)
    .filter((piece) => piece.length >= 3 && Math.abs(frameRingArea(piece)) > 1e-6 && !frameRingSelfIntersects(piece))
    .sort((a, b) => Math.abs(frameRingArea(b)) - Math.abs(frameRingArea(a)));
}

/**
 * 直线（沿 axis 方向、另一轴坐标恒为 at）落在环内的连续区间，再裁到 [from, to]。
 * 偶奇规则，顶点按半开区间处理，线正好穿过顶点也不会多数一次。
 */
export function lineRunsInRing(
  ring: readonly FramePoint[],
  axis: 'u' | 'v',
  at: number,
  from: number,
  to: number,
): Array<[number, number]> {
  const lineAt = (point: FramePoint): number => (axis === 'v' ? point.u : point.v);
  const along = (point: FramePoint): number => (axis === 'v' ? point.v : point.u);
  const crossings: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const sa = lineAt(a) - at;
    const sb = lineAt(b) - at;
    if (sa > 0 === sb > 0) continue;
    const k = sa / (sa - sb);
    crossings.push(along(a) + k * (along(b) - along(a)));
  }
  crossings.sort((x, y) => x - y);
  const runs: Array<[number, number]> = [];
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    const lo = Math.max(crossings[i], from);
    const hi = Math.min(crossings[i + 1], to);
    if (hi - lo > 1e-9) runs.push([lo, hi]);
  }
  return runs;
}

/* ---------------- 内缩线 ---------------- */

function isOnRingEdge(point: PlanPoint, ring: readonly PlanPoint[]): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length2 = dx * dx + dy * dy;
    if (length2 < EPS) continue;
    const t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2;
    if (t < -EPS || t > 1 + EPS) continue;
    if (Math.hypot(point.x - (a.x + Math.max(0, Math.min(1, t)) * dx), point.y - (a.y + Math.max(0, Math.min(1, t)) * dy)) <= 1e-7) {
      return true;
    }
  }
  return false;
}

/**
 * 闭合环向内平移 marginM。
 *
 * 为什么不是「逐边半平面裁剪」：凹口一条边的半平面会盖住另一条臂（L 形场地会被裁成只剩
 * 下面一横），对凹场地不是近似而是大面积误删。逐顶点平移只在「内缩量超过最窄部位」时才会
 * 自交，而那种情况下面由调用方的校验兜住、退回原始边界。
 * 校验不过（自交 / 跑出原环 / 边落在原边界上 / 面积不成形）返回 null。
 */
export function insetRingInward(ring: readonly PlanPoint[], marginM: number): PlanPoint[] | null {
  const n = ring.length;
  if (n < 3 || !(marginM > 0) || !Number.isFinite(marginM)) return null;
  const counterClockwise = signedArea(ring) > 0;
  const points = counterClockwise ? ring : [...ring].reverse();
  const moved: PlanPoint[] = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i + n - 1) % n];
    const vertex = points[i];
    const next = points[(i + 1) % n];
    const d1 = unit(vertex.x - prev.x, vertex.y - prev.y);
    const d2 = unit(next.x - vertex.x, next.y - vertex.y);
    if (!d1 || !d2) return null;
    // 逆时针环的内侧 = 各边左侧。
    const n1 = { x: -d1.y, y: d1.x };
    const n2 = { x: -d2.y, y: d2.x };
    const first = { x: vertex.x + n1.x * marginM, y: vertex.y + n1.y * marginM };
    const cross = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(cross) < 1e-12) {
      if (d1.x * d2.x + d1.y * d2.y < 0) return null;
      moved.push(first);
      moved.push({ x: vertex.x + n2.x * marginM, y: vertex.y + n2.y * marginM });
      continue;
    }
    const t = (marginM * ((n2.x - n1.x) * d2.y - (n2.y - n1.y) * d2.x)) / cross;
    const mitre = { x: first.x + d1.x * t, y: first.y + d1.y * t };
    if (Math.hypot(mitre.x - vertex.x, mitre.y - vertex.y) > marginM * MITRE_LIMIT) {
      moved.push(first, { x: vertex.x + n2.x * marginM, y: vertex.y + n2.y * marginM });
    } else {
      moved.push(mitre);
    }
  }
  const area = Math.abs(signedArea(moved));
  if (!(area > 0) || area >= Math.abs(signedArea(ring)) - 1e-9) return null;
  if (moved.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y) || !planPointInRing(point, ring))) return null;
  for (let i = 0; i < moved.length; i++) {
    const a = moved[i];
    const b = moved[(i + 1) % moved.length];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (!planPointInRing(mid, ring) || isOnRingEdge(mid, ring)) return null;
  }
  return counterClockwise ? moved : moved.reverse();
}
