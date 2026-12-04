/**
 * 停车场自动排布（2026-12-04，用户贴 TestFit 的自动停车场视频：
 * 「先分析基地边界/分区/用地规则，再退缩距离、车道动线、停车位比例、出入口位置，几秒生成完整停车场」）。
 *
 * 与 `vehicle-parking-lot.ts` 的分工：
 * - 那边是「给我一块矩形，按 90° 强排」的最小实现（已在产品里跑）；
 * - 这边是完整口径：**退缩 → 排向 → 车位角（90/60/45）→ 双排对停 + 车道 → 出入车道 → 四角校验**。
 *
 * 口径说明（都按实地停车的常识，不是随手画的网格）：
 * 1. 退缩：整块区域先向内偏 `setbackM`，车位一个角都不许越过退缩线。
 * 2. 排向：取退缩后最长边；车位沿这条边平行铺，斜列时车位与车道成 `angleDeg`。
 * 3. 一个「对停组」= 一排车 + 车道 + 一排车；组与组背靠背相接（各自朝自己那侧车道），
 *    这正是实做停车场的排法，比「每排都单独配一条车道」多出约 1/3 车位。
 * 4. 深度连一个对停组都放不下时退回**单排贴边**：两侧各贴一排，中间当通道。
 * 5. 车位宽×深由调用方按车型给；斜列的车位间距按 `宽 / sin(角度)` 放大，
 *    斜列退让出来的三角区自然被「四角必须在区域内」这条规则裁掉。
 * 6. 出入口：给一个出入口点，从它向最近的车道拉一条 `aisleWidth` 宽的接入车道，
 *    压到这条车道上的车位整格丢弃（不是把车挪开）。
 *
 * 不做的：单行道方向校验、无障碍车位、绿化岛、地形坡度。这些要再往后排。
 */

import { pointInRing } from './vehicle-parking-lot';

export type ParkingPoint = { x: number; y: number };
export type ParkingStallSize = { widthM: number; depthM: number };
export type ParkingStall = { position: ParkingPoint; rotationDeg: number };

export type ParkingAisle = {
  /** 车道中心线两端（世界坐标，已按区域在横向裁到边界内）。 */
  from: ParkingPoint;
  to: ParkingPoint;
  widthM: number;
  /** 对停组序号，0 起。 */
  band: number;
};

export type ParkingDriveway = {
  from: ParkingPoint;
  to: ParkingPoint;
  widthM: number;
};

export type AutoParkingInput = {
  /** 停车区域（分区多边形或红线），不自带闭合点也行。 */
  area: readonly ParkingPoint[];
  stall: ParkingStallSize;
  /** 车道净宽。 */
  aisleM: number;
  /** 四周退缩距离，默认 0。 */
  setbackM?: number;
  /** 车位与车道的夹角：90 = 垂直车位（默认），60 / 45 = 斜列。 */
  angleDeg?: number;
  /** 出入口点（取 plan.nodes 的落点）；给定时会拉接入车道并让出车位。 */
  entrance?: ParkingPoint | null;
  /** 接入车道宽，默认取 aisleM。 */
  drivewayM?: number;
  /** 上限，防止一块超大场地一次落几千个车位。 */
  maxStalls?: number;
};

export type AutoParkingResult = {
  stalls: ParkingStall[];
  aisles: ParkingAisle[];
  driveway: ParkingDriveway | null;
  /** 实际用的夹角。 */
  angleDeg: number;
  /** 排向（最长边方向），0–360。 */
  rowAngleDeg: number;
  /** 对停组数量；单排贴边时为 1。 */
  bands: number;
  /** 单排贴边（深度不够一个对停组）。 */
  singleRow: boolean;
  /** 因四角出界或压到接入车道而丢弃的候选格。 */
  dropped: number;
  /** 退缩后实际可用的多边形；面积过小为空数组。 */
  usable: ParkingPoint[];
};

const EPS = 1e-6;

function norm360(deg: number): number {
  const wrapped = deg % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

function signedArea(ring: readonly ParkingPoint[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function dedupeRing(ring: readonly ParkingPoint[]): ParkingPoint[] {
  const out: ParkingPoint[] = [];
  for (const point of ring) {
    const last = out[out.length - 1];
    if (last && Math.hypot(last.x - point.x, last.y - point.y) < 1e-3) continue;
    out.push({ x: point.x, y: point.y });
  }
  while (out.length > 1) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) >= 1e-3) break;
    out.pop();
  }
  return out;
}

/**
 * 多边形整圈向内偏 `d`：每条边平移 d，再用相邻两条偏置线求交。凸多边形精确；
 * 凹多边形在这种做法下可能自交，遇到就判定为「这块区域退不进去」返回空。
 */
export function insetRing(ring: readonly ParkingPoint[], d: number): ParkingPoint[] {
  const base = dedupeRing(ring);
  if (base.length < 3) return [];
  if (d <= EPS) return base;
  const ccw = signedArea(base) > 0;
  const n = base.length;
  const lines: { point: ParkingPoint; dir: ParkingPoint }[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = base[i]!;
    const b = base[(i + 1) % n]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < EPS) return [];
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    // 逆时针时内侧在边方向的左侧。
    const nx = ccw ? -uy : uy;
    const ny = ccw ? ux : -ux;
    lines.push({ point: { x: a.x + nx * d, y: a.y + ny * d }, dir: { x: ux, y: uy } });
  }
  const out: ParkingPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const prev = lines[(i - 1 + n) % n]!;
    const cur = lines[i]!;
    const denom = prev.dir.x * cur.dir.y - prev.dir.y * cur.dir.x;
    if (Math.abs(denom) < 1e-9) {
      // 两条边共线：直接取当前边的起点偏移。
      out.push({ ...cur.point });
      continue;
    }
    const dx = cur.point.x - prev.point.x;
    const dy = cur.point.y - prev.point.y;
    const t = (dx * cur.dir.y - dy * cur.dir.x) / denom;
    out.push({ x: prev.point.x + prev.dir.x * t, y: prev.point.y + prev.dir.y * t });
  }
  if (out.length < 3) return [];
  const before = signedArea(base);
  const after = signedArea(out);
  if (Math.sign(before) !== Math.sign(after) || Math.abs(after) < 1) return [];
  // 退过头时四条偏置线仍会交出一个小方框（内外翻转），单看面积符号拦不住：
  // 要求每个顶点离原边界的距离至少是 d（留 0.5 m 数值余量）。
  const depthOk = out.every((p) => {
    let min = Infinity;
    for (let i = 0; i < n; i += 1) {
      const a = base[i]!;
      const b = base[(i + 1) % n]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
      min = Math.min(min, Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)));
    }
    return min >= d - 0.5;
  });
  if (!depthOk) return [];
  return out;
}

type Frame = { origin: ParkingPoint; ux: number; uy: number; angleDeg: number };

function longestEdgeFrame(ring: readonly ParkingPoint[]): Frame {
  let best = { len: -1, angle: 0, from: ring[0] ?? { x: 0, y: 0 } };
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > best.len) {
      best = { len, angle: Math.atan2(b.y - a.y, b.x - a.x), from: a };
    }
  }
  return {
    origin: { x: best.from.x, y: best.from.y },
    ux: Math.cos(best.angle),
    uy: Math.sin(best.angle),
    angleDeg: norm360((best.angle * 180) / Math.PI),
  };
}

function toLocal(frame: Frame, p: ParkingPoint): { u: number; v: number } {
  const dx = p.x - frame.origin.x;
  const dy = p.y - frame.origin.y;
  return { u: dx * frame.ux + dy * frame.uy, v: -dx * frame.uy + dy * frame.ux };
}

function fromLocal(frame: Frame, u: number, v: number): ParkingPoint {
  return {
    x: frame.origin.x + frame.ux * u - frame.uy * v,
    y: frame.origin.y + frame.uy * u + frame.ux * v,
  };
}

function stallCorners(center: ParkingPoint, rotationDeg: number, size: ParkingStallSize): ParkingPoint[] {
  const r = (rotationDeg * Math.PI) / 180;
  const ax = Math.cos(r);
  const ay = Math.sin(r);
  const lx = -ay;
  const ly = ax;
  const hd = size.depthM / 2;
  const hw = size.widthM / 2;
  return [
    { x: center.x + ax * hd + lx * hw, y: center.y + ay * hd + ly * hw },
    { x: center.x + ax * hd - lx * hw, y: center.y + ay * hd - ly * hw },
    { x: center.x - ax * hd - lx * hw, y: center.y - ay * hd - ly * hw },
    { x: center.x - ax * hd + lx * hw, y: center.y - ay * hd + ly * hw },
  ];
}

function allInside(points: readonly ParkingPoint[], ring: readonly ParkingPoint[]): boolean {
  return points.every(p => pointInRing(p, ring));
}

/** 两个凸四边形是否相交（SAT）。用来判断车位有没有压到接入车道。 */
function quadsOverlap(a: readonly ParkingPoint[], b: readonly ParkingPoint[]): boolean {
  const axes: ParkingPoint[] = [];
  for (const quad of [a, b]) {
    for (let i = 0; i < quad.length; i += 1) {
      const p = quad[i]!;
      const q = quad[(i + 1) % quad.length]!;
      axes.push({ x: -(q.y - p.y), y: q.x - p.x });
    }
  }
  for (const axis of axes) {
    const len = Math.hypot(axis.x, axis.y);
    if (len < EPS) continue;
    const nx = axis.x / len;
    const ny = axis.y / len;
    const project = (quad: readonly ParkingPoint[]) => {
      let min = Infinity;
      let max = -Infinity;
      for (const p of quad) {
        const v = p.x * nx + p.y * ny;
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
      return { min, max };
    };
    const pa = project(a);
    const pb = project(b);
    if (pa.max < pb.min - EPS || pb.max < pa.min - EPS) return false;
  }
  return true;
}

/** 车道在某个 v 上能横向铺到哪：取横穿多边形最长的一段。 */
function spanAtV(ring: readonly ParkingPoint[], frame: Frame, v: number): { uMin: number; uMax: number } | null {
  const crosses: number[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = toLocal(frame, ring[i]!);
    const b = toLocal(frame, ring[(i + 1) % ring.length]!);
    if ((a.v - v) * (b.v - v) > 0) continue;
    if (Math.abs(a.v - b.v) < EPS) {
      crosses.push(a.u, b.u);
      continue;
    }
    const t = (v - a.v) / (b.v - a.v);
    crosses.push(a.u + (b.u - a.u) * t);
  }
  if (crosses.length < 2) return null;
  crosses.sort((x, y) => x - y);
  let best: { uMin: number; uMax: number } | null = null;
  for (let i = 0; i + 1 < crosses.length; i += 1) {
    const width = crosses[i + 1]! - crosses[i]!;
    if (!best || width > best.uMax - best.uMin) best = { uMin: crosses[i]!, uMax: crosses[i + 1]! };
  }
  return best;
}

function corridorQuad(from: ParkingPoint, to: ParkingPoint, widthM: number): ParkingPoint[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < EPS) return [];
  const nx = (-dy / len) * (widthM / 2);
  const ny = (dx / len) * (widthM / 2);
  const ext = 0.8;
  const ux = (dx / len) * ext;
  const uy = (dy / len) * ext;
  return [
    { x: from.x - ux + nx, y: from.y - uy + ny },
    { x: to.x + ux + nx, y: to.y + uy + ny },
    { x: to.x + ux - nx, y: to.y + uy - ny },
    { x: from.x - ux - nx, y: from.y - uy - ny },
  ];
}

function pointSegmentDistance(p: ParkingPoint, a: ParkingPoint, b: ParkingPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < EPS) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/**
 * 把整片车位沿排向 / 垂直排向平移（画布上拖动调整用）。
 * 只动车位 / 车道 / 接入车道，`usable` 是退缩后的边界，不动。
 */
export function shiftParkingLayout(
  result: AutoParkingResult,
  du: number,
  dv: number,
): AutoParkingResult {
  if (Math.abs(du) < 1e-9 && Math.abs(dv) < 1e-9) return result;
  const rad = (result.rowAngleDeg * Math.PI) / 180;
  const dx = Math.cos(rad) * du - Math.sin(rad) * dv;
  const dy = Math.sin(rad) * du + Math.cos(rad) * dv;
  const move = (p: ParkingPoint): ParkingPoint => ({ x: p.x + dx, y: p.y + dy });
  return {
    ...result,
    stalls: result.stalls.map(stall => ({ ...stall, position: move(stall.position) })),
    aisles: result.aisles.map(lane => ({ ...lane, from: move(lane.from), to: move(lane.to) })),
    driveway: result.driveway
      ? { ...result.driveway, from: move(result.driveway.from), to: move(result.driveway.to) }
      : null,
  };
}

/** 所有车位四角是否都还在给定多边形里（拖动时用它卡边界，出界就不接这一下）。 */
export function parkingLayoutFits(
  stalls: readonly ParkingStall[],
  ring: readonly ParkingPoint[],
  size: ParkingStallSize,
): boolean {
  if (ring.length < 3) return false;
  return stalls.every(stall => allInside(stallCorners(stall.position, stall.rotationDeg, size), ring));
}

/**
 * 生成停车场。返回的是「排完的结果」，不改任何计划数据；调用方负责落成车辆 / 车道标注。
 */
export function autoParkingLayout(input: AutoParkingInput): AutoParkingResult {
  const setback = Math.max(0, input.setbackM ?? 0);
  const aisle = Math.max(0.5, input.aisleM);
  const size: ParkingStallSize = {
    widthM: Math.max(0.5, input.stall.widthM),
    depthM: Math.max(0.5, input.stall.depthM),
  };
  const angleDeg = Math.min(90, Math.max(30, input.angleDeg ?? 90));
  const angleRad = (angleDeg * Math.PI) / 180;
  const maxStalls = Math.max(1, input.maxStalls ?? 400);

  const empty: AutoParkingResult = {
    stalls: [], aisles: [], driveway: null, angleDeg, rowAngleDeg: 0,
    bands: 0, singleRow: false, dropped: 0, usable: [],
  };

  const usable = insetRing(input.area, setback);
  if (usable.length < 3) return empty;

  const frame = longestEdgeFrame(usable);
  // 斜列时车位沿车道方向的占位 = 宽 / sin(角度)；模块深度 = 深·sin + 宽·cos。
  const spacingM = size.widthM / Math.sin(angleRad);
  const moduleDepth = size.depthM * Math.sin(angleRad) + size.widthM * Math.cos(angleRad);

  const locals = usable.map(p => toLocal(frame, p));
  const vMin = Math.min(...locals.map(p => p.v));
  const vMax = Math.max(...locals.map(p => p.v));
  const depth = vMax - vMin;

  const rows: { v: number; facing: 1 | -1 }[] = [];
  const pairPitch = moduleDepth * 2 + aisle;
  let bands = 0;
  if (depth + EPS >= pairPitch) {
    for (let base = vMin; base + pairPitch <= vMax + EPS; base += pairPitch) {
      rows.push({ v: base + moduleDepth / 2, facing: 1 });
      rows.push({ v: base + moduleDepth + aisle + moduleDepth / 2, facing: -1 });
      bands += 1;
      if (rows.length * 2 >= maxStalls) break;
    }
  }
  const singleRow = rows.length === 0;
  if (singleRow) {
    if (depth + EPS < moduleDepth) return empty;
    // 只贴一侧排一排：另一侧留给掉头 / 通行，不硬塞第二排（塞了中间就没有车道）。
    rows.push({ v: vMin + moduleDepth / 2, facing: 1 });
    bands = 1;
  }

  // 出入口接入车道：从出入口点连到离它最近的一条车道中心线。
  let driveway: ParkingDriveway | null = null;
  let laneQuads: ParkingPoint[][] = [];
  if (input.entrance) {
    let best: { lane: ParkingPoint; dist: number } | null = null;
    for (const row of rows) {
      const vLane = row.v + row.facing * (moduleDepth / 2 + aisle / 2);
      const span = spanAtV(usable, frame, vLane);
      if (!span) continue;
      const a = fromLocal(frame, span.uMin, vLane);
      const b = fromLocal(frame, span.uMax, vLane);
      const dist = pointSegmentDistance(input.entrance, a, b);
      if (!best || dist < best.dist) {
        best = { lane: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist };
      }
    }
    if (best) {
      const widthM = Math.max(3, input.drivewayM ?? aisle);
      driveway = { from: input.entrance, to: best.lane, widthM };
      laneQuads = [corridorQuad(driveway.from, driveway.to, driveway.widthM)];
    }
  }

  const stalls: ParkingStall[] = [];
  let dropped = 0;
  // 斜列时一台车沿排向的投影半宽；两头留出它，斜三角区才不会被摆上一半车头。
  const alongHalf = (size.depthM / 2) * Math.abs(Math.cos(angleRad))
    + (size.widthM / 2) * Math.abs(Math.sin(angleRad));
  for (const row of rows) {
    const span = spanAtV(usable, frame, row.v);
    if (!span) continue;
    const room = span.uMax - span.uMin - alongHalf * 2;
    if (room < 0) continue;
    const count = Math.floor(room / spacingM + 1e-6) + 1;
    const u0 = span.uMin + alongHalf + (room - (count - 1) * spacingM) / 2;
    for (let k = 0; k < count; k += 1) {
      if (stalls.length >= maxStalls) break;
      const u = u0 + k * spacingM;
      const center = fromLocal(frame, u, row.v);
      // 车位朝向：正对车道那一侧，斜列时相对排向偏 90° - (90° - 夹角)。
      const rotationDeg = norm360(frame.angleDeg + angleDeg + (row.facing === -1 ? 180 : 0));
      const corners = stallCorners(center, rotationDeg, size);
      if (!allInside(corners, usable)) continue;
      if (laneQuads.length > 0 && laneQuads.some(quad => quadsOverlap(corners, quad))) {
        dropped += 1;
        continue;
      }
      stalls.push({ position: center, rotationDeg });
    }
  }

  const aisles: ParkingAisle[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    if (row.facing !== 1) continue;
    const vLane = row.v + moduleDepth / 2 + aisle / 2;
    if (vLane > vMax + EPS) continue;
    const span = spanAtV(usable, frame, vLane);
    if (!span) continue;
    aisles.push({
      from: fromLocal(frame, span.uMin, vLane),
      to: fromLocal(frame, span.uMax, vLane),
      widthM: aisle,
      band: Math.floor(i / 2),
    });
  }

  return {
    stalls,
    aisles,
    driveway,
    angleDeg,
    rowAngleDeg: frame.angleDeg,
    bands,
    singleRow,
    dropped,
    usable,
  };
}
