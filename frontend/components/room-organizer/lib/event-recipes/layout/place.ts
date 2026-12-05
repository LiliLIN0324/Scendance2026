/**
 * 填充引擎的占位层（R2）：谁占了哪、单元阵列怎么排、一件东西能落在哪。
 *
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §7 / §13 R2「首批组合真实生成，凹形不越界」。
 *
 * 口径（与 Agent 校验闸 clearForObject 的**非硬挤**判定同口径，generate 末尾还会跑一遍真闸复核）：
 * - 同一垂直层的占地不相交——用的是同一个谓词 outdoorRingsOverlap，它把「贴边」也算相交，
 *   所以同层物件之间一律留缝；不同层（桌椅在帐篷下、讲台在舞台上）可以叠；
 * - 承托层（铺道板 / 地毯 / 舞台台面）之外的物件离道路走廊边缘至少 0.5 m（闸按「路宽 + 1 m」的外扩带来判）；
 * - 离出入口节点至少「半对角线 + 2 m」；物件不能压到人员点位。
 * - 为了在几百件设施下还够快，已占的环按 8 m 匀格网建索引，查询只比对包围盒相交的那几件。
 */

import { outdoorCorridorStrips, outdoorRingsOverlap } from '../../outdoor-event-logic';
import { facilityLayer, type FacilityLayer } from '../../plan-facility-overlap';
import { planPointInRing } from '../../site-plan-editing';
import { facilityFootprintRing, facilityPlacementIssues } from '../../site-plan-facilities';
import { JOINT_GAP_M } from '../compositions';
import { BACK_TO_BACK_GAP_M } from '../zone-recipes';
import { type LocalBasis, type LocalPoint, type LocalRect, rectsIntersect } from './geometry';
import type { PlanFacility, PlanPoint } from '../../../../../../supabase/functions/_shared/site-plan';
import type { AisleSpec } from '../types';

/** 校验闸给道路走廊留的外扩（米）：outdoorCorridorStrips(points, width + 1)，两侧各 0.5 m。 */
export const ROUTE_CLEARANCE_M = 0.5;
/** 校验闸给出入口节点留的距离（物件半对角线之外再加这么多米）。 */
export const NODE_CLEARANCE_M = 2;
/** 匀格网的格边（米）。 */
const GRID_CELL_M = 8;
/** 同层判定时的包围盒外扩，吸收浮点噪声；真正的相交仍由精确谓词判。 */
const BBOX_PAD_M = 0.02;
/** 一块核心矩形里每排 / 总排数的上限：槽位号按「矩形 × 1e6 + 排 × 1000 + 列 + 1」编，别越过位宽。 */
export const MAX_GRID_COLUMNS = 999;
export const MAX_GRID_ROWS = 999;
/** 槽位号：同一网格位置永远是同一个号——用户拖走 / 删掉 / 锁定的那一组位置不会被新组顶替。 */
export function unitSlotIndex(rectIndex: number, row: number, column: number): number {
  return rectIndex * 1_000_000 + row * 1000 + column + 1;
}

interface BoxedRing {
  ring: PlanPoint[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  layer: FacilityLayer;
}

function boxRing(ring: PlanPoint[], layer: FacilityLayer): BoxedRing {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of ring) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return { ring, minX, minY, maxX, maxY, layer };
}

/* ------------------------------- 占位索引 ------------------------------- */

/** 匀格网：key = "列,行" → 落进这一格的环。 */
class RingGrid {
  private cells = new Map<string, BoxedRing[]>();

  private key(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  add(item: BoxedRing): void {
    const i0 = Math.floor(item.minX / GRID_CELL_M);
    const i1 = Math.floor(item.maxX / GRID_CELL_M);
    const j0 = Math.floor(item.minY / GRID_CELL_M);
    const j1 = Math.floor(item.maxY / GRID_CELL_M);
    for (let j = j0; j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) {
        const key = this.key(i, j);
        const list = this.cells.get(key);
        if (list) list.push(item);
        else this.cells.set(key, [item]);
      }
    }
  }

  /** 与这个包围盒（外扩 pad 后）相交的全部环（可能有重复，调用方按需去重）。 */
  query(minX: number, minY: number, maxX: number, maxY: number, pad: number): BoxedRing[] {
    const out: BoxedRing[] = [];
    const i0 = Math.floor((minX - pad) / GRID_CELL_M);
    const i1 = Math.floor((maxX + pad) / GRID_CELL_M);
    const j0 = Math.floor((minY - pad) / GRID_CELL_M);
    const j1 = Math.floor((maxY + pad) / GRID_CELL_M);
    for (let j = j0; j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) {
        const list = this.cells.get(this.key(i, j));
        if (list) out.push(...list);
      }
    }
    return out;
  }
}

/** 一样东西能不能放在这里：占位索引 + 必须落在哪些范围之内。 */
export interface PlacementGate {
  /** 这件东西（世界坐标占地环、垂直层、位置与尺寸）能不能放。 */
  isFree(candidate: { ring: PlanPoint[]; layer: FacilityLayer; x: number; y: number; width: number; depth: number; groundCover?: boolean }): boolean;
}

export interface OccupancyInit {
  /** 已有的设施（别的分区的、用户手摆的、锁定的）：按垂直层参与占位。 */
  facilities: readonly PlanFacility[];
  /** 道路：承托层之外的物件不得压走廊（含外扩净距）。 */
  routes: readonly { points: PlanPoint[]; widthM?: number | undefined }[];
  /** 出入口等节点：物件离它至少「半对角线 + 2 m」。 */
  nodes: readonly { position: PlanPoint }[];
  /** 人员点位：物件不得压到。 */
  workers: readonly { position: PlanPoint }[];
  /** 必须完全落在这些环之内（场地边界、分区多边形、避开的硬禁区之外）。 */
  containers?: readonly PlanPoint[][];
  /** 绝对不能碰的环（水面、围栏），已含净距。 */
  hardBlocks?: readonly PlanPoint[][];
}

export class Occupancy implements PlacementGate {
  private readonly items = new RingGrid();
  private readonly corridors = new RingGrid();
  private readonly hardBlocks: BoxedRing[] = [];
  private readonly nodes: { x: number; y: number }[] = [];
  private readonly workers: { x: number; y: number }[] = [];
  private readonly containers: PlanPoint[][] = [];

  constructor(init: OccupancyInit) {
    for (const facility of init.facilities) this.addFacility(facility);
    for (const route of init.routes) {
      if (!(route.widthM && route.widthM > 0)) continue;
      for (const strip of outdoorCorridorStrips(route.points, route.widthM + ROUTE_CLEARANCE_M * 2)) {
        this.corridors.add(boxRing(strip, 'normal'));
      }
    }
    for (const node of init.nodes) this.nodes.push({ x: node.position.x, y: node.position.y });
    for (const worker of init.workers) this.workers.push({ x: worker.position.x, y: worker.position.y });
    for (const block of init.hardBlocks ?? []) if (block.length >= 3) this.hardBlocks.push(boxRing(block, 'normal'));
    for (const container of init.containers ?? []) if (container.length >= 3) this.containers.push([...container]);
  }

  addFacility(facility: PlanFacility): void {
    this.items.add(boxRing(facilityFootprintRing(facility), facilityLayer(facility)));
  }

  addRing(ring: PlanPoint[], layer: FacilityLayer): void {
    this.items.add(boxRing(ring, layer));
  }

  isFree(candidate: { ring: PlanPoint[]; layer: FacilityLayer; x: number; y: number; width: number; depth: number; groundCover?: boolean }): boolean {
    const { ring } = candidate;
    if (ring.length < 3) return false;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of ring) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }
    // 1) 整件占地落在场地边界、分区与许可范围之内（贴边允许，与 facilityPlacementIssues 同口径）。
    for (const container of this.containers) {
      if (facilityPlacementIssues(ring, container).length) return false;
    }
    // 2) 不碰硬禁区。
    for (const block of this.hardBlocks) {
      if (block.minX > maxX || block.maxX < minX || block.minY > maxY || block.maxY < minY) continue;
      if (outdoorRingsOverlap(ring, block.ring)) return false;
    }
    // 3) 同垂直层不相交（不同层可叠）。
    const seen = new Set<BoxedRing>();
    for (const item of this.items.query(minX, minY, maxX, maxY, BBOX_PAD_M)) {
      if (seen.has(item) || item.layer !== candidate.layer) continue;
      seen.add(item);
      if (item.minX > maxX + BBOX_PAD_M || item.maxX < minX - BBOX_PAD_M || item.minY > maxY + BBOX_PAD_M || item.maxY < minY - BBOX_PAD_M) continue;
      if (outdoorRingsOverlap(ring, item.ring)) return false;
    }
    // 4) 物件不压道路走廊（含净距）。只有贴地覆盖物（地垫 / 铺道板）例外——
    //    它们是薄片，垫在路下没问题；舞台台面这类实心平台同样占地方，必须让开。
    if (candidate.layer !== 'ground' || !candidate.groundCover) {
      for (const strip of this.corridors.query(minX, minY, maxX, maxY, BBOX_PAD_M)) {
        if (strip.minX > maxX + BBOX_PAD_M || strip.maxX < minX - BBOX_PAD_M || strip.minY > maxY + BBOX_PAD_M || strip.maxY < minY - BBOX_PAD_M) continue;
        if (outdoorRingsOverlap(ring, strip.ring)) return false;
      }
    }
    // 5) 离出入口节点足够远；6) 不压人员点位。（闸对承托层同样判，所以放在层判断之外。）
    const reach = Math.hypot(candidate.width, candidate.depth) / 2 + NODE_CLEARANCE_M;
    for (const node of this.nodes) {
      if (Math.hypot(node.x - candidate.x, node.y - candidate.y) < reach) return false;
    }
    for (const worker of this.workers) {
      if (worker.x >= minX && worker.x <= maxX && worker.y >= minY && worker.y <= maxY && planPointInRing(worker, ring)) return false;
    }
    return true;
  }
}

/* ------------------------------- 单元阵列 ------------------------------- */

export interface UnitSlot {
  /** 填充次序（靠正面 / 靠舞台的先填）。 */
  index: number;
  /** 在这块核心矩形里的排号、列号（0 起）：槽位号由它们决定，与哪一组被用户接管无关。 */
  row: number;
  column: number;
  /** 包络中心（局部坐标）。 */
  cx: number;
  cy: number;
  /** 局部旋转：0 = 正面朝 +y，180 = 朝 −y。 */
  rotationDeg: 0 | 180;
}

export interface UnitGridInput {
  envelope: { width: number; depth: number };
  area: LocalRect;
  gapX: number;
  gapY: number;
  rows: 'single' | 'back-to-back';
  aisles?: AisleSpec;
  /** 均匀铺开（休息区 / 游艺区）：行列数按间距算，位置在整个区域里等距摊开，不留整块空白。 */
  scatter?: boolean;
  /** front = 单元朝分区正面（+y），从正面一侧开始填；back = 朝背面（−y），从背面一侧开始填。 */
  facing: 'front' | 'back' | 'center';
  /** 最多排几个（缺省排到放不下）。 */
  limit?: number;
}

const spread = (count: number, low: number, high: number): number[] =>
  Array.from({ length: Math.max(0, count) }, (_, index) => (count === 1 ? (low + high) / 2 : low + ((high - low) * index) / (count - 1)));

/**
 * 在一块核心矩形里排重复单元：列沿 x、排沿 y；可选中间纵向通道、每隔几排一条横向通道、
 * 背靠背双排（摊位的标准排法：两排背面贴背面，各自朝外的一侧是观众通道）。
 * 返回按填充次序排好的槽位；limit 用来时后面的槽位不出现——空出来的那一侧是远离正面的一侧。
 * 背靠背的一对排进深放不下（狭长场地）时退成单排，不让整块核心空着。
 */
export function planUnitGrid(input: UnitGridInput): UnitSlot[] {
  const { area, envelope, gapX, gapY, rows, aisles } = input;
  const width = envelope.width;
  const depth = envelope.depth;
  const areaW = area.x1 - area.x0;
  const areaH = area.y1 - area.y0;
  if (!(areaW > 0) || !(areaH > 0) || !(width > 0) || !(depth > 0)) return [];
  const limit = input.limit ?? Number.POSITIVE_INFINITY;
  const fitColumns = (available: number): number => Math.max(0, Math.floor((available + gapX) / (width + gapX) + 1e-9));
  const columnsX: number[] = [];
  if (input.scatter) {
    columnsX.push(...spread(Math.min(MAX_GRID_COLUMNS, fitColumns(areaW)), area.x0 + width / 2, area.x1 - width / 2));
  } else {
    // 纵向通道：有它时左右各一簇列，簇内间隔 gapX，两簇之间留 aisle。
    const aisle = aisles?.centerWidthM ?? 0;
    const perSide = fitColumns((areaW - aisle) / 2);
    if (aisle > 0 && perSide >= 1) {
      const blockWidth = perSide * width + (perSide - 1) * gapX;
      const centerX = (area.x0 + area.x1) / 2;
      for (let i = 0; i < perSide; i += 1) columnsX.push(centerX - aisle / 2 - blockWidth + width / 2 + i * (width + gapX));
      for (let i = 0; i < perSide; i += 1) columnsX.push(centerX + aisle / 2 + width / 2 + i * (width + gapX));
    } else {
      const perBlock = Math.min(MAX_GRID_COLUMNS, fitColumns(areaW));
      const total = perBlock * width + Math.max(0, perBlock - 1) * gapX;
      const start = (area.x0 + area.x1) / 2 - total / 2;
      for (let i = 0; i < perBlock; i += 1) columnsX.push(start + width / 2 + i * (width + gapX));
    }
  }
  if (!columnsX.length) return [];
  // 排的进深方向：返回每排「离起始边的距离」和排号（局部 y 由调用方按朝向换算）。
  const pair = rows === 'back-to-back' && 2 * depth + BACK_TO_BACK_GAP_M <= areaH + 1e-9;
  // 横向通道只插在单排阵列里；背靠背的一对排背面相贴，中间不插通道。
  const crossEvery = pair ? undefined : aisles?.crossEveryRows;
  const crossWidth = crossEvery ? aisles?.crossWidthM ?? 0 : 0;
  const rowOffsets: number[] = [];
  if (input.scatter) {
    const fit = Math.min(MAX_GRID_ROWS, Math.floor((areaH + gapY) / (depth + gapY) + 1e-9));
    rowOffsets.push(...spread(fit, depth / 2, areaH - depth / 2));
  } else {
    for (let row = 0; row < MAX_GRID_ROWS; row += 1) {
      let offset: number;
      if (pair) {
        const pairIndex = Math.floor(row / 2);
        const pairBack = pairIndex * (2 * depth + BACK_TO_BACK_GAP_M + gapY);
        offset = row % 2 === 0 ? pairBack : pairBack + depth + BACK_TO_BACK_GAP_M;
      } else {
        offset = row * (depth + gapY);
      }
      if (crossEvery && crossWidth > 0) offset += Math.floor(row / crossEvery) * crossWidth;
      if (offset + depth > areaH + 1e-9) break;
      rowOffsets.push(offset);
    }
  }
  if (!rowOffsets.length) return [];
  // 从单元面向的那一侧开始填：朝正面 → 正面边（y1）先满；朝背面 → 背面边（y0）先满。
  const fromFront = input.facing !== 'back';
  const startEdge = fromFront ? area.y1 : area.y0;
  const direction = fromFront ? -1 : 1;
  const faceStart: 0 | 180 = fromFront ? 0 : 180;
      const slotAt = (row: number, column: number, index: number): UnitSlot => {
        // 背靠背：同一组的第二排背对起始边，两排背面相贴。
        const turned = pair && row % 2 === 1;
        return {
          index,
          row,
          column,
          cx: columnsX[column]!,
          // 摊开时的行偏移已经是「离区域底边的中心距离」，不用再按朝向从起始边量。
          cy: input.scatter ? area.y0 + rowOffsets[row]! : startEdge + direction * (rowOffsets[row]! + depth / 2),
          rotationDeg: turned ? (faceStart === 0 ? 180 : 0) : faceStart,
        };
      };
  const slots: UnitSlot[] = [];
  if (pair) {
    // 成对地填：limit 落在奇数时，留下的是「整对 + 一个朝正面」，不会只剩一排朝背面的。
    for (let pairIndex = 0; pairIndex * 2 < rowOffsets.length && slots.length < limit; pairIndex += 1) {
      for (let column = 0; column < columnsX.length && slots.length < limit; column += 1) {
        slots.push(slotAt(pairIndex * 2, column, slots.length));
        if (pairIndex * 2 + 1 < rowOffsets.length && slots.length < limit) slots.push(slotAt(pairIndex * 2 + 1, column, slots.length));
      }
    }
  } else {
    for (let row = 0; row < rowOffsets.length && slots.length < limit; row += 1) {
      for (let column = 0; column < columnsX.length && slots.length < limit; column += 1) slots.push(slotAt(row, column, slots.length));
    }
  }
  return slots;
}

/* ------------------------------- 找一个可放的位置 ------------------------------- */

export interface CandidateItem {
  /** 世界坐标位置（毫米）。 */
  x: number;
  y: number;
  /** 世界 rotationDeg（进契约）。 */
  rotationDeg: number;
  /** 局部位置与局部旋转（分区坐标里，0 = 正面朝 +y）。 */
  local: LocalPoint;
  localRotationDeg: number;
  width: number;
  depth: number;
  layer: FacilityLayer;
  /** 世界坐标占地四角环。 */
  ring: PlanPoint[];
}

/** 候选件在局部坐标里的包围盒（含旋转）。 */
export function localFootprintBox(candidate: Pick<CandidateItem, 'local' | 'localRotationDeg' | 'width' | 'depth'>): LocalRect {
  const rad = (candidate.localRotationDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const halfX = (cos * candidate.width + sin * candidate.depth) / 2;
  const halfY = (sin * candidate.width + cos * candidate.depth) / 2;
  return { x0: candidate.local.x - halfX, y0: candidate.local.y - halfY, x1: candidate.local.x + halfX, y1: candidate.local.y + halfY };
}

/**
 * 在首选点附近找一个能放的位置：先试首选点，再按 0.5 m 步长一圈圈往外扩，按离首选点的距离排序。
 * 旋转按给定顺序逐个试（首选朝向优先）。找不到返回 null。
 * `avoid` 是尽量不压的局部矩形（重复单元区）：先只在它之外找，找不到才放开。
 */
export function findSpot(
  basis: LocalBasis,
  preferred: LocalPoint,
  size: { width: number; depth: number },
  rotations: readonly number[],
  layer: FacilityLayer,
  gate: PlacementGate,
  searchRadiusM = 8,
  avoid: LocalRect | null = null,
): CandidateItem | null {
  const step = 0.5;
  const rings = Math.ceil(searchRadiusM / step);
  const offsets: LocalPoint[] = [{ x: 0, y: 0 }];
  for (let ring = 1; ring <= rings; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        offsets.push({ x: dx * step, y: dy * step });
      }
    }
  }
  const deferred: CandidateItem[] = [];
  for (const rotation of rotations.length ? rotations : [0]) {
    for (const offset of offsets) {
      const candidate = makeCandidate(basis, { x: preferred.x + offset.x, y: preferred.y + offset.y }, rotation, size, layer);
      if (avoid && rectsIntersect(localFootprintBox(candidate), avoid)) {
        deferred.push(candidate);
        continue;
      }
      if (gate.isFree(candidate)) return candidate;
    }
  }
  for (const candidate of deferred) if (gate.isFree(candidate)) return candidate;
  return null;
}

/** 局部坐标 (x, y)、局部旋转 → 世界坐标候选（位置、世界角、占地环）。 */
export function makeCandidate(
  basis: LocalBasis,
  position: LocalPoint,
  localRotationDeg: number,
  size: { width: number; depth: number },
  layer: FacilityLayer,
): CandidateItem {
  const world = basis.toWorld(position);
  const rotationDeg = basis.worldRotation(localRotationDeg);
  return {
    x: world.x,
    y: world.y,
    rotationDeg,
    local: position,
    localRotationDeg,
    width: size.width,
    depth: size.depth,
    layer,
    ring: facilityFootprintRing({ position: world, rotationDeg, size }),
  };
}

/** 一块局部矩形里的铺装模块阵列（留缝铺，从一角起）。 */
export function planModuleTiles(
  area: LocalRect,
  module: { width: number; depth: number },
  limit: number,
): LocalPoint[] {
  const pitchX = module.width + JOINT_GAP_M;
  const pitchY = module.depth + JOINT_GAP_M;
  const cols = Math.floor((area.x1 - area.x0 + JOINT_GAP_M) / pitchX + 1e-9);
  const rows = Math.floor((area.y1 - area.y0 + JOINT_GAP_M) / pitchY + 1e-9);
  const out: LocalPoint[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < cols; column += 1) {
      if (out.length >= limit) return out;
      out.push({ x: area.x0 + module.width / 2 + column * pitchX, y: area.y0 + module.depth / 2 + row * pitchY });
    }
  }
  return out;
}
