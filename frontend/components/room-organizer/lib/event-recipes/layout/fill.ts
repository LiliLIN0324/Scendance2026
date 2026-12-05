/**
 * 填充引擎（R2）：把一个分区配方实例兑现成真实设施——重复单元、区域级组件、地面铺装。
 *
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §7 / §8 第 5 步 / §13 R2。
 *
 * 一次填充做的事（顺序固定，结果可复现）：
 *  1. 认出哪些件是用户接管 / 锁定 / 删除的——它们原地不动、是这一轮的障碍，槽位号不再生成（A09）；
 *  2. 在分区多边形里求核心矩形（凹形分区最多取 3 块），避开障碍；量出核心到分区边的边距带；
 *  3. 贴边的区域级组件先落进边距带（回收点、标识、洗手站……不占单元位）；带子不够深时按侵入深度收缩单元区；
 *  4. 排重复单元：从单元面向的那一侧开始填，排不下就不排，如实报差额；
 *  5. 其余组件（居中的帐篷、台上的讲台与音箱）在单元之后落位，附近找一个真正能放的位置（占位判定与校验闸同口径）；
 *  6. 铺地面：真实目录里的铺装模块留缝铺，预算用完或边缘放不下的面积记「未铺」；
 *  7. 出回执：目标与实际容量分列、每类组件的件数、缺口、完成状态。
 *
 * 贴边组件的件数常引用单元数（每 10 组一个回收点），所以整体跑两遍：第一遍按「核心能排多少组」估件数，
 * 得到实际排下的组数；第二遍用它定件数。第二遍的组件不会更多，排下的单元只会不少，件数公式对得上。
 *
 * 口径：
 * - 设施 id / 归属键由「分区 id + 槽名」决定；单元的槽名按网格位置编（矩形 × 1e6 + 排 × 1000 + 列 + 1），
 *   同一分区同一位置重算结果逐位一致（A15），被用户接管的位置不会被新组顶替；
 * - 没被用户动过的槽位，重排时沿用原 id 与商业字段（供应商 / 进撤场 / 用电 / 单价）；
 * - 一组里有一件被锁 / 被拖，整组原地不动；
 * - 不编造资产：角色解析不到就记缺件，必需件缺目录这一区不算完成。
 */

import { facilityLayer, isGroundCoverFacility, type FacilityLayer } from '../../plan-facility-overlap';
import { facilityFootprintRing } from '../../site-plan-facilities';
import { compositionById, compositionEnvelope } from '../compositions';
import { effectiveAisles, effectiveSpatialParams, evalQuantityInt, resolveParams } from '../formulas';
import {
  recipeAllocationKey,
  recipeSlotOf,
  type CapacityExpr,
  type CatalogResolution,
  type ComponentPlacement,
  type ComponentReport,
  type ComponentSpec,
  type ComponentStatus,
  type FillZoneContext,
  type FillZoneFn,
  type ResolvedComponent,
  type ZoneCompletion,
  type ZoneReport,
} from '../types';
import {
  NO_BANDS,
  edgeMargins,
  largestInteriorRects,
  localBasis,
  rectArea,
  rectCenter,
  ringAreaM2,
  ringCenter,
  shrinkRect,
  type Edge,
  type EdgeBands,
  type EdgeMargins,
  type LocalBasis,
  type LocalPoint,
  type LocalRect,
} from './geometry';
import { findSpot, makeCandidate, Occupancy, planModuleTiles, planUnitGrid, unitSlotIndex, type CandidateItem, type UnitGridInput } from './place';
import type { PlanFacility, PlanPoint } from '../../../../../../supabase/functions/_shared/site-plan';

/** 一块分区最多铺多少件铺装模块：再多的面积如实记「未铺」，不静默吞掉。 */
export const DEFAULT_MAX_PAVING_MODULES = 240;
/** 同一件被用户动过的判定阈值：位置 / 尺寸 1 mm、角度 0.01°。 */
const UNTOUCHED_POSITION_M = 0.001;
const UNTOUCHED_ROTATION_DEG = 0.01;
/** 求核心矩形时，固定件周围额外留的净距（米）。 */
const BLOCKER_CLEARANCE_M = 0.3;
/** 贴边组件离分区边的净距（米）。 */
const EDGE_CLEARANCE_M = 0.2;
/** 贴边组件侵入单元区的余量（米）：离分区边的净距 + 与单元之间至少 0.1 m 缝。 */
const BAND_PAD_M = 0.3;
/** 贴边组件离核心矩形角的距离（米）。 */
const CORNER_OFFSET_M = 0.6;
/** 边距带很宽时，贴边组件离参照矩形边的距离（米）——不必贴着远处的分区边。 */
const MAX_STANDOFF_M = 0.5;
/** 内容边离核心边超过这个距离时，贴边组件改为贴着内容边放（米）。 */
const HUG_GAP_M = 1.5;
/** 找位置的搜索半径（米）。 */
const SEARCH_RADIUS_M = 8;

/* ------------------------------- 身份 ------------------------------- */

/** 槽位 → 稳定的 UUID（v4 形状）：同一分区同一槽位永远同一个 id，重算、重排、撤销重做都对得上。 */
export function recipeFacilityId(zoneId: string, slot: string): string {
  const input = `${zoneId}:${slot}`;
  let hash = 2166136261;
  const words: string[] = [];
  for (let round = 0; round < 4; round += 1) {
    for (let index = 0; index < input.length; index += 1) hash = Math.imul(hash ^ input.charCodeAt(index), 16777619) >>> 0;
    hash = Math.imul(hash ^ (round + 1), 16777619) >>> 0;
    words.push(hash.toString(16).padStart(8, '0'));
  }
  const digits = words.join('');
  return `${digits.slice(0, 8)}-${digits.slice(8, 12)}-4${digits.slice(13, 16)}-a${digits.slice(17, 20)}-${digits.slice(20, 32)}`;
}

/**
 * 槽名 → 它所属的整组 / 整件：单元给组号（`g12`），组件给「角色 + 第几件」（`c:bin#2`），铺装给自己。
 * 用户删掉 / 拖动 / 锁定按这个键生效：删一组桌椅是整组，拖组合里的一件是整个组合。
 */
export function recipeOwnerKey(slot: string, roles: readonly string[] = []): string {
  const group = /^g\d+(?=:)/.exec(slot);
  if (group) return group[0];
  if (!slot.startsWith('c:')) return slot;
  const rest = slot.slice(2);
  let role = '';
  for (const candidate of roles) {
    if (candidate.length > role.length && (rest === candidate || rest.startsWith(`${candidate}-`))) role = candidate;
  }
  if (!role) role = /^[a-z][a-z0-9-]*(?=-\d)/.exec(rest)?.[0] ?? rest;
  const instance = /^-(\d+)/.exec(rest.slice(role.length))?.[1] ?? '1';
  return `c:${role}#${instance}`;
}

/* ------------------------------- 接管判定 ------------------------------- */

/** 用户没动过的自动件：模板 / 模型 / 位置 / 朝向 / 尺寸都与上一轮自动几何一致（只改商业字段不算动）。 */
export function isUntouchedAutoFacility(current: PlanFacility, previous: PlanFacility): boolean {
  return current.templateId === previous.templateId
    && (current.modelOverride ?? null) === (previous.modelOverride ?? null)
    && Math.abs(current.position.x - previous.position.x) <= UNTOUCHED_POSITION_M
    && Math.abs(current.position.y - previous.position.y) <= UNTOUCHED_POSITION_M
    && Math.abs(current.size.width - previous.size.width) <= UNTOUCHED_POSITION_M
    && Math.abs(current.size.depth - previous.size.depth) <= UNTOUCHED_POSITION_M
    && Math.abs(current.rotationDeg - previous.rotationDeg) <= UNTOUCHED_ROTATION_DEG;
}

export interface ZoneTakeover {
  /** 原地不动的件：锁定的、用户动过的、手摆的（没有配方归属键的）。 */
  fixed: PlanFacility[];
  /** 不再生成的槽位：用户删掉的、明确排除的。 */
  excludedSlots: string[];
  /** 仍然归引擎管的槽位 → 图上现在的那一件（重排时沿用 id 与商业字段）。 */
  reusable: Map<string, PlanFacility>;
  /** 被用户接管的整组 / 整件的键（g3 / c:bin#2 / p7）：这些号不再生成，但算作已经落在图上。 */
  frozen: string[];
}

/**
 * 读出这一区的接管状态（纯函数，R3 的局部修改也复用它）。
 * 一组里有一件被锁 / 被拖，同组其余件也原地不动——用户在改这一组，引擎不替他把剩下的半组重排到别处。
 */
export function readTakeover(ctx: Pick<FillZoneContext, 'plan' | 'zone' | 'previous' | 'excludedSlots'>, roles: readonly string[] = []): ZoneTakeover {
  const fixed: PlanFacility[] = [];
  const reusable = new Map<string, PlanFacility>();
  const present = new Set<string>();
  const frozen = new Set<string>();
  const excluded = new Set<string>(ctx.excludedSlots ?? []);
  const ownerOf = (slot: string): string => recipeOwnerKey(slot, roles);
  for (const facility of ctx.plan.facilities) {
    const slot = recipeSlotOf(facility.allocationKey, ctx.zone.id);
    if (facility.zoneId !== ctx.zone.id && slot === null) continue;
    if (!slot) {
      fixed.push(facility);
      continue;
    }
    // 只要还在图上就算「在」：被锁 / 被拖的件不是用户删的，不能记成移除。
    present.add(slot);
    const auto = ctx.previous?.[slot];
    if (!auto) {
      fixed.push(facility);
      frozen.add(ownerOf(slot));
      continue;
    }
    if (facility.locked || !isUntouchedAutoFacility(facility, auto)) {
      fixed.push(facility);
      frozen.add(ownerOf(slot));
      continue;
    }
    reusable.set(slot, facility);
  }
  for (const [slot, facility] of reusable) {
    if (frozen.has(ownerOf(slot))) {
      fixed.push(facility);
      reusable.delete(slot);
    }
  }
  // 上一轮有、这一轮图上没了 = 用户删了；不再长回来。
  for (const slot of Object.keys(ctx.previous ?? {})) if (!present.has(slot)) excluded.add(slot);
  return { fixed, excludedSlots: [...excluded], reusable, frozen: [...frozen] };
}

/* ------------------------------- 角色引用 → 要落的东西 ------------------------------- */

interface ItemPart {
  component: ResolvedComponent;
  /** 组合内的槽名；单件时就是角色名去掉连字符。 */
  slot: string;
  dx: number;
  dy: number;
  rotationDeg: number;
}

interface ItemSource {
  label: string;
  parts: ItemPart[];
  /** 计件用的名字：角色名；组合则是「组合 id + 各件角色」，每落一组各计一次。 */
  countAs: string[];
  /** 垂直层：组合取各件里最靠上的那层——顶棚优先，其次普通，最后承托。 */
  layer: FacilityLayer;
  /** 找位置用的整体尺寸（单件 = 外廓，组合 = 包络）。 */
  size: { width: number; depth: number };
  /** 组合包络中心相对组合原点的偏移；单件为 0。 */
  offset: { x: number; y: number };
  /** 是不是组合（组合只按 0° / 180° 落）。 */
  composition: boolean;
  missingNote: string | null;
}

const LAYER_RANK: Record<FacilityLayer, number> = { canopy: 2, normal: 1, ground: 0 };

const layerOf = (component: ResolvedComponent): FacilityLayer => facilityLayer({ templateId: component.ref.templateId, name: component.name });

/**
 * 一个「角色引用」→ 要落的东西：角色是一件；组合 id（workstation / prep-counter）是几件一起落。
 * 目录里解析不到的件记在 missingNote 里，不编造。
 */
function resolveItem(role: string, catalog: CatalogResolution): ItemSource {
  const missing = (note: string): ItemSource => ({
    label: role, parts: [], countAs: [role], layer: 'normal', size: { width: 0, depth: 0 }, offset: { x: 0, y: 0 }, composition: false, missingNote: note,
  });
  const composition = compositionById(role);
  if (!composition) {
    const entry = catalog.get(role);
    if (!entry || entry.status === 'missing') return missing(`${role}：${entry?.status === 'missing' ? entry.note : '目录里没有'}`);
    return {
      label: entry.name,
      parts: [{ component: entry, slot: role.replace(/-/g, ''), dx: 0, dy: 0, rotationDeg: 0 }],
      countAs: [role],
      layer: layerOf(entry),
      size: { width: entry.width, depth: entry.depth },
      offset: { x: 0, y: 0 },
      composition: false,
      missingNote: null,
    };
  }
  const envelope = compositionEnvelope(composition, catalog);
  const parts: ItemPart[] = [];
  const missingParts: string[] = [];
  for (const item of composition.parts) {
    const entry = catalog.get(item.role);
    if (!entry || entry.status === 'missing') {
      missingParts.push(`${item.role}：${entry?.status === 'missing' ? entry.note : '目录里没有'}`);
      continue;
    }
    parts.push({ component: entry, slot: item.slot, dx: item.dx, dy: item.dy, rotationDeg: item.rotationDeg });
  }
  const layer = parts.reduce<FacilityLayer>((top, item) => (LAYER_RANK[layerOf(item.component)] > LAYER_RANK[top] ? layerOf(item.component) : top), 'ground');
  return {
    label: composition.label,
    parts,
    countAs: [role, ...composition.parts.map(item => item.role)],
    layer,
    size: envelope ? { width: envelope.width, depth: envelope.depth } : { width: 0, depth: 0 },
    offset: envelope ? { x: envelope.offsetX, y: envelope.offsetY } : { x: 0, y: 0 },
    composition: true,
    missingNote: missingParts.length ? missingParts.join('；') : null,
  };
}

/* ------------------------------- 组件摆放位置 ------------------------------- */

interface Preference {
  point: LocalPoint;
  edge: Edge | 'center';
}

function spread(count: number, low: number, high: number): number[] {
  if (count <= 0) return [];
  if (count === 1 || high <= low) return [(low + high) / 2];
  return Array.from({ length: count }, (_, index) => low + ((high - low) * index) / (count - 1));
}

/** 摆放位置落在核心矩形的哪几条边上；居中 / 未指定的返回空。 */
export function edgesOf(placement: ComponentPlacement | undefined): Edge[] {
  switch (placement) {
    case 'front-edge':
    case 'near-front-left':
    case 'near-front-right':
      return ['front'];
    case 'back-edge':
      return ['back'];
    case 'left-edge':
      return ['left'];
    case 'right-edge':
      return ['right'];
    case 'corners':
      return ['front', 'back'];
    case 'perimeter':
      return ['front', 'back', 'left', 'right'];
    default:
      return [];
  }
}

/**
 * 一个组件实例的首选点。贴边摆放的落在参照矩形（单元排出来的那一块，或核心）外的边距带里：
 * 带子窄就贴着分区边（侵入核心的深度由收缩量兜住），带子宽就停在参照边外——缺省 0.5 m，
 * 配方写了 standoffM 的（讲台离第一排 2.5 m）按配方。居中 / 未指定的：单件给中心，多件在参照矩形里匀开。
 * `index` / `count` 用来沿边均分、轮转。
 */
function preferenceFor(spec: ComponentSpec, size: { width: number; depth: number }, index: number, count: number, rect: LocalRect, margins: EdgeMargins): Preference {
  const halfW = size.width / 2;
  const halfD = size.depth / 2;
  const center = rectCenter(rect);
  if (!edgesOf(spec.placement).length) {
    if (count <= 1) return { point: center, edge: 'center' };
    // 多件居中：近似方阵摊开（舞台两侧的音箱、罩着整片长桌的拉伸棚），不要全挤在同一个点上。
    // 件与件之间至少留 0.5 m；参照矩形刚好放得下时边距收到 5 cm，不让相邻两件压在一起。
    const columns = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / columns);
    const pad = (span: number, size: number, lines: number): number => Math.max(0.05, Math.min(CORNER_OFFSET_M, (span - lines * size - (lines - 1) * 0.5) / 2));
    const padX = pad(rect.x1 - rect.x0, size.width, columns);
    const padY = pad(rect.y1 - rect.y0, size.depth, rows);
    const xs = spread(columns, rect.x0 + halfW + padX, rect.x1 - halfW - padX);
    const ys = spread(rows, rect.y0 + halfD + padY, rect.y1 - halfD - padY);
    const at = (values: number[], value: number): number => values[Math.min(value, values.length - 1)]!;
    return { point: { x: at(xs, index % columns), y: at(ys, Math.floor(index / columns)) }, edge: 'center' };
  }
  // 这一件在某个方向上「停在哪」：边距带窄 → 贴分区边；宽 → 离参照边 standoff。
  const standOff = (margin: number): number => Math.min(margin, halfD + EDGE_CLEARANCE_M + (spec.standoffM ?? MAX_STANDOFF_M));
  const frontY = rect.y1 + standOff(margins.front) - halfD - EDGE_CLEARANCE_M;
  const backY = rect.y0 - standOff(margins.back) + halfD + EDGE_CLEARANCE_M;
  const leftX = rect.x0 - standOff(margins.left) + halfD + EDGE_CLEARANCE_M;
  const rightX = rect.x1 + standOff(margins.right) - halfD - EDGE_CLEARANCE_M;
  const alongX = spread(Math.max(1, count), rect.x0 + halfW + EDGE_CLEARANCE_M, rect.x1 - halfW - EDGE_CLEARANCE_M);
  const at = (values: number[]): number => values[Math.min(index, values.length - 1)]!;
  switch (spec.placement) {
    case 'front-edge':
      return { point: { x: at(alongX), y: frontY }, edge: 'front' };
    case 'back-edge':
      return { point: { x: at(alongX), y: backY }, edge: 'back' };
    case 'left-edge':
      return { point: { x: leftX, y: center.y }, edge: 'left' };
    case 'right-edge':
      return { point: { x: rightX, y: center.y }, edge: 'right' };
    case 'near-front-left':
      return { point: { x: rect.x0 + halfW + CORNER_OFFSET_M, y: frontY }, edge: 'front' };
    case 'near-front-right':
      return { point: { x: rect.x1 - halfW - CORNER_OFFSET_M, y: frontY }, edge: 'front' };
    case 'corners': {
      const corners: Preference[] = [
        { point: { x: rect.x0 + halfW + CORNER_OFFSET_M, y: backY }, edge: 'back' },
        { point: { x: rect.x1 - halfW - CORNER_OFFSET_M, y: backY }, edge: 'back' },
        { point: { x: rect.x1 - halfW - CORNER_OFFSET_M, y: frontY }, edge: 'front' },
        { point: { x: rect.x0 + halfW + CORNER_OFFSET_M, y: frontY }, edge: 'front' },
      ];
      return corners[index % corners.length]!;
    }
    case 'perimeter': {
      const step = Math.max(size.width, size.depth, 0.5) + (spec.gapM ?? 1);
      const along = (from: number, to: number): number[] => {
        const values: number[] = [];
        for (let value = from + step / 2; value <= to - step / 2 + 1e-9; value += step) values.push(value);
        return values.length ? values : [(from + to) / 2];
      };
      // 左右边距带窄到放不下半件时不沿那条边排——硬挤只会把单元区吃掉一大截。
      const sideOk = (margin: number): boolean => margin >= Math.min(halfD, 0.6);
      const points: Preference[] = [];
      for (const x of along(rect.x0 + halfW + EDGE_CLEARANCE_M, rect.x1 - halfW - EDGE_CLEARANCE_M)) points.push({ point: { x, y: frontY }, edge: 'front' });
      for (const x of along(rect.x0 + halfW + EDGE_CLEARANCE_M, rect.x1 - halfW - EDGE_CLEARANCE_M)) points.push({ point: { x, y: backY }, edge: 'back' });
      if (sideOk(margins.left)) for (const y of along(rect.y0 + halfW, rect.y1 - halfW)) points.push({ point: { x: leftX, y }, edge: 'left' });
      if (sideOk(margins.right)) for (const y of along(rect.y0 + halfW, rect.y1 - halfW)) points.push({ point: { x: rightX, y }, edge: 'right' });
      return points[index % points.length] ?? { point: center, edge: 'center' };
    }
    default:
      return { point: center, edge: 'center' };
  }
}

/** 朝向 → 要试的局部旋转（首选在前）：沿边、朝正面 / 背面、朝内 / 朝外；都再兜三个直角。 */
function rotationsFor(spec: ComponentSpec, preference: Preference, rect: LocalRect): number[] {
  let primary: number;
  switch (spec.facing) {
    case 'front':
      primary = 0;
      break;
    case 'back':
      primary = 180;
      break;
    case 'along-edge':
      primary = preference.edge === 'left' || preference.edge === 'right' ? 90 : 0;
      break;
    case 'inward':
    case 'outward': {
      // 贴着哪条边就沿那条边的法线：正面边朝里 = 180°，背面边 = 0°，左边 = 270°，右边 = 90°（件正面朝 +y）。
      const inwardDeg: Record<Edge, number> = { front: 180, back: 0, left: 270, right: 90 };
      if (preference.edge !== 'center') {
        primary = spec.facing === 'inward' ? inwardDeg[preference.edge] : inwardDeg[preference.edge] + 180;
        break;
      }
      const center = rectCenter(rect);
      // 件正面朝 +y；要朝向中心，旋转 = 指向中心的角 − 90°。
      const toward = (Math.atan2(center.y - preference.point.y, center.x - preference.point.x) * 180) / Math.PI - 90;
      primary = spec.facing === 'inward' ? toward : toward + 180;
      break;
    }
    default:
      primary = 0;
  }
  const base = ((Math.round(primary) % 360) + 360) % 360;
  return [base, (base + 90) % 360, (base + 180) % 360, (base + 270) % 360];
}

/* ------------------------------- 小工具 ------------------------------- */

const round1 = (value: number): number => Math.round(value * 10) / 10;

function boxOf(ring: readonly PlanPoint[]): { minX: number; minY: number; maxX: number; maxY: number } {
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
  return { minX, minY, maxX, maxY };
}

function boxesOverlap(a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>, pad: number): boolean {
  return a.minX <= b.maxX + pad && a.maxX >= b.minX - pad && a.minY <= b.maxY + pad && a.maxY >= b.minY - pad;
}

function expandBoxRing(ring: readonly PlanPoint[], by: number): PlanPoint[] {
  const box = boxOf(ring);
  return [
    { x: box.minX - by, y: box.minY - by },
    { x: box.maxX + by, y: box.minY - by },
    { x: box.maxX + by, y: box.maxY + by },
    { x: box.minX - by, y: box.maxY + by },
  ];
}

function localBox(basis: LocalBasis, ring: readonly PlanPoint[]): LocalRect {
  const points = ring.map(point => basis.toLocal(point));
  return {
    x0: Math.min(...points.map(point => point.x)),
    y0: Math.min(...points.map(point => point.y)),
    x1: Math.max(...points.map(point => point.x)),
    y1: Math.max(...points.map(point => point.y)),
  };
}

function commercialFieldsOf(previous: PlanFacility | undefined): Partial<PlanFacility> {
  if (!previous) return {};
  const out: Partial<PlanFacility> = {};
  const source = previous as unknown as Record<string, unknown>;
  const target = out as Record<string, unknown>;
  for (const key of ['vendorName', 'vendorZone', 'inDate', 'inTime', 'outDate', 'outTime', 'electricKw', 'unitPrice', 'color', 'opacity', 'strokeStyle', 'groupId', 'heightM', 'sourceAssetId'] as const) {
    if (source[key] !== undefined) target[key] = source[key];
  }
  return out;
}

/** 组件实例的槽名：第 1 件 `c:<角色>`（组合再加件名），第 n 件 `c:<角色>-<n>`。 */
function componentSlot(role: string, instance: number, partSlot?: string): string {
  const suffix = instance <= 1 ? '' : `-${instance}`;
  return partSlot ? `c:${role}${suffix}-${partSlot}` : `c:${role}${suffix}`;
}

/* ------------------------------- 主流程 ------------------------------- */

interface Placement {
  slot: string;
  facility: PlanFacility;
  footprintM2: number;
  layer: FacilityLayer;
}

interface QuantityScope {
  units: number;
  roleCounts: Map<string, number>;
}

interface RoleProgress {
  spec: ComponentSpec;
  source: ItemSource;
  /** 件数公式是否已经求出值（引用了还没生成的件数时先欠着）。 */
  resolved: boolean;
  wanted: number;
  placed: number;
  excluded: number;
  /** 下一个还没处理过的实例号。 */
  next: number;
}

interface PassResult {
  placed: Placement[];
  managed: Record<string, PlanFacility>;
  /** 第一遍（只求单元数）里这份回执不完整，调用方只看 scope / estimate。 */
  report: Omit<ZoneReport, 'access'>;
  scope: QuantityScope;
  /** 贴边组件件数公式里代入的单元数。 */
  estimate: number;
}

export const fillZone: FillZoneFn = (recipe, binding, ctx) => {
  const zoneId = ctx.zone.id;
  const params = resolveParams(recipe.params, binding.params);
  // 空间参数（排距 / 组间净距 / 中央通道 / 内部退距）：配方声明了才生效，
  // 没声明就用配方自己的缺省值——不提供参数时几何一点不变。
  const spatial = effectiveSpatialParams(recipe, params, binding.params);
  const unitAisles = effectiveAisles(recipe, params, binding.params);
  const specs = recipe.components ?? [];
  const roles = specs.map(spec => spec.role);
  const takeover = readTakeover(ctx, roles);
  const excluded = new Set(takeover.excludedSlots);
  const excludedKeys = new Set(takeover.excludedSlots.map(slot => recipeOwnerKey(slot, roles)));
  // 「c:<角色>」不带序号 = 整个组件不要（带序号 / 带件名的是用户删掉的那一件）。
  const excludedRoles = new Set(roles.filter(role => excluded.has(`c:${role}`)));
  const frozenKeys = new Set(takeover.frozen);
  const isUnitKey = (key: string): boolean => /^g\d+$/.test(key);
  const frozenUnits = [...frozenKeys].filter(isUnitKey).length;
  const excludedUnits = [...excludedKeys].filter(isUnitKey).length;
  const budget = ctx.limits?.maxFacilities ?? Number.POSITIVE_INFINITY;
  const areaM2 = ringAreaM2(ctx.polygon);
  const basis = localBasis(ctx.frontDeg, ringCenter(ctx.polygon));
  const strategy = recipe.layout.strategy;
  const single = strategy === 'single';
  // 单元铺满 / 摊开核心的排法才需要给贴边组件让出边距带；单组居中的不用。
  const spreadsUnits = strategy === 'units-grid' || strategy === 'rows' || strategy === 'perimeter' || strategy === 'scatter';

  const others = ctx.plan.facilities.filter(facility => facility.zoneId !== zoneId && recipeSlotOf(facility.allocationKey, zoneId) === null);
  const occupiedIds = new Set([...ctx.plan.facilities, ...ctx.plan.zones, ...ctx.plan.routes, ...ctx.plan.nodes, ...ctx.plan.workers].map(item => item.id));

  const sources = new Map<string, ItemSource>();
  const sourceOf = (role: string): ItemSource => {
    let source = sources.get(role);
    if (!source) {
      source = resolveItem(role, ctx.catalog);
      sources.set(role, source);
    }
    return source;
  };
  const unitDef = recipe.unit;
  const unitCompositionId = unitDef ? (binding.variant && unitDef.variants?.[binding.variant]?.composition || unitDef.composition) : null;
  const unitSource = unitCompositionId ? sourceOf(unitCompositionId) : null;
  const unitCapacity = unitCompositionId ? compositionById(unitCompositionId)?.capacity ?? 0 : 0;

  // 2) 核心矩形：避开固定件，以及别的区里落进本区包围盒的件。
  // 本区被接管的整组 / 整件只当占位障碍，不改变核心矩形——否则用户拖一下桌子，整片阵列跟着换位。
  const zoneBox = boxOf(ctx.polygon);
  const blockers: PlanPoint[][] = [];
  for (const facility of [...takeover.fixed, ...others]) {
    if (facility.zoneId === zoneId && recipeSlotOf(facility.allocationKey, zoneId)) continue;
    const ring = facilityFootprintRing(facility);
    if (boxesOverlap(boxOf(ring), zoneBox, 0.5)) blockers.push(expandBoxRing(ring, BLOCKER_CLEARANCE_M));
  }
  const coreRects = largestInteriorRects(basis, ctx.polygon, blockers, {
    insetM: spatial.insetM,
    maxRects: 3,
    minAreaM2: 1,
    minSideM: 1,
  });
  // 没有可用核心（分区太小或有障碍）：退一步取分区的局部包围盒，单件仍可尝试落位。
  if (!coreRects.length) coreRects.push(localBox(basis, ctx.polygon));
  const mainRect = coreRects[0]!;
  const margins = edgeMargins(basis, ctx.polygon, mainRect);
  const coreAreaM2 = coreRects.reduce((sum, rect) => sum + rectArea(rect), 0);
  const quantityContext = (scope: QuantityScope, net: number) => ({
    params,
    counts: { units: scope.units, roles: Object.fromEntries(scope.roleCounts) },
    areaM2: { zone: areaM2, core: coreAreaM2, net },
  });
  const gridInput = (rect: LocalRect, scatter: boolean, limit: number): UnitGridInput => ({
    envelope: unitSource!.size,
    area: rect,
    gapX: spatial.gapM,
    gapY: spatial.rowGapM,
    rows: unitDef!.rows ?? 'single',
    ...(unitAisles ? { aisles: unitAisles } : {}),
    scatter,
    facing: recipe.layout.facing,
    limit,
  });
  /** 不看占位，光按几何这块区域能排多少组——给贴边组件的件数当估算。 */
  const countSlots = (rects: LocalRect[], scatter: boolean): number => {
    if (!unitSource || unitSource.missingNote) return 0;
    return rects.reduce((sum, rect) => sum + planUnitGrid(gridInput(rect, scatter, Number.POSITIVE_INFINITY)).length, 0);
  };
  const hasUnit = !!unitSource && !unitSource.missingNote;

  /**
   * 一遍完整排布。`hint` = 贴边组件件数公式里代入的单元数（null = 按几何容量估）；
   * `full` = 是否走完组件、铺装与回执（第一遍只求实际排下的单元数）。
   */
  const runPass = (hint: number | null, full: boolean): PassResult => {
    const gaps: string[] = [];
    // 目标容量在「重复单元」算件数时就要用，先于组件回执取。
    const target = ctx.targetCapacity ?? null;
    const placed: Placement[] = [];
    const managed: Record<string, PlanFacility> = {};
    const scope: QuantityScope = { units: frozenUnits, roleCounts: new Map() };
    const names = new Map<string, number>();
    let budgetLimited = false;
    // 被接管的单元组也算已落在图上：按当前单元的计件口径补记角色件数。
    for (let index = 0; index < frozenUnits; index += 1) {
      if (unitSource) for (const name of unitSource.countAs) scope.roleCounts.set(name, (scope.roleCounts.get(name) ?? 0) + 1);
    }
    const occupancy = new Occupancy({
      facilities: [...others, ...takeover.fixed],
      containers: [ctx.plan.boundary, ctx.polygon],
      routes: ctx.plan.routes,
      nodes: ctx.plan.nodes,
      workers: ctx.plan.workers,
      ...(ctx.obstacles ? { hardBlocks: ctx.obstacles } : {}),
    });

    /** 落一件：建设施、登记占位。id 与方案里别的实体撞上（概率可忽略）就不落。 */
    const commit = (slot: string, component: ResolvedComponent, candidate: CandidateItem): boolean => {
      const previous = takeover.reusable.get(slot);
      const id = previous?.id ?? recipeFacilityId(zoneId, slot);
      if (!previous && occupiedIds.has(id)) return false;
      const serial = (names.get(component.name) ?? 0) + 1;
      names.set(component.name, serial);
      const facility: PlanFacility = {
        id,
        allocationKey: recipeAllocationKey(zoneId, slot),
        templateId: component.ref.templateId,
        ...(component.ref.modelSlug ? { modelOverride: component.ref.modelSlug } : {}),
        name: `${component.name} ${serial}`,
        position: { x: candidate.x, y: candidate.y },
        rotationDeg: Math.round(candidate.rotationDeg * 1000) / 1000,
        size: { width: component.width, depth: component.depth },
        zoneId,
        ...(component.heightM !== undefined ? { heightM: component.heightM } : {}),
        notes: previous?.notes ?? '',
        ...commercialFieldsOf(previous),
      };
      placed.push({ slot, facility, footprintM2: component.width * component.depth, layer: layerOf(component) });
      managed[slot] = facility;
      occupancy.addFacility(facility);
      return true;
    };

    /** 一个角色引用在局部 (x, y)、局部旋转 localRotation 下的全部件 → 候选；组合按包络中心对齐。 */
    const candidatesFor = (source: ItemSource, x: number, y: number, localRotation: number): Array<{ part: ItemPart; candidate: CandidateItem }> => {
      if (!source.composition) {
        const part = source.parts[0]!;
        return [{ part, candidate: makeCandidate(basis, { x, y }, localRotation, { width: part.component.width, depth: part.component.depth }, layerOf(part.component)) }];
      }
      // 包络中心 (x, y) → 组合原点；旋转 180° 时偏移与件坐标一起转。
      const turned = ((Math.round(localRotation) % 360) + 360) % 360 === 180;
      const originX = x - (turned ? -source.offset.x : source.offset.x);
      const originY = y - (turned ? -source.offset.y : source.offset.y);
      return source.parts.map(part => ({
        part,
        candidate: makeCandidate(
          basis,
          { x: originX + (turned ? -part.dx : part.dx), y: originY + (turned ? -part.dy : part.dy) },
          turned ? part.rotationDeg + 180 : part.rotationDeg,
          { width: part.component.width, depth: part.component.depth },
          layerOf(part.component),
        ),
      }));
    };

    /** 这几件整体能不能放（每一件都要过占位判定；组合内部同层件之间留缝由组合定义保证）。 */
    const allFree = (items: Array<{ part: ItemPart; candidate: CandidateItem }>): boolean => {
      for (const item of items) {
        if (!occupancy.isFree({ ring: item.candidate.ring, layer: layerOf(item.part.component), x: item.candidate.x, y: item.candidate.y, width: item.candidate.width, depth: item.candidate.depth, groundCover: isGroundCoverFacility({ templateId: item.part.component.ref.templateId, name: item.part.component.name }) })) return false;
      }
      return true;
    };

    /** 落一个角色引用（单件或组合）的全部件；放不下或超预算返回 false。 */
    const placeSource = (source: ItemSource, slotOf: (part: ItemPart) => string, x: number, y: number, localRotation: number): boolean => {
      const items = candidatesFor(source, x, y, localRotation);
      if (!items.length || !allFree(items)) return false;
      if (placed.length + items.length > budget) {
        budgetLimited = true;
        return false;
      }
      let committed = 0;
      for (const item of items) if (commit(slotOf(item.part), item.part.component, item.candidate)) committed += 1;
      if (!committed) return false;
      for (const name of source.countAs) scope.roleCounts.set(name, (scope.roleCounts.get(name) ?? 0) + 1);
      return true;
    };

    // 3) 贴边组件：先落进边距带；带子不够深时按侵入深度收缩单元区。
    const isEarly = new Map(specs.map(spec => {
      const source = sourceOf(spec.role);
      return [spec, !source.missingNote && source.layer === 'normal' && edgesOf(spec.placement).length > 0] as const;
    }));
    const apronM = (): number => {
      const ground = recipe.ground;
      return ground?.kind === 'modules' && ground.scope === 'front' && !ctx.noPaving ? ground.stripM ?? 3 : 0;
    };
    const computeBands = (withApron: boolean, scale: number): EdgeBands => {
      const bands: EdgeBands = { ...NO_BANDS };
      if (!spreadsUnits || !hasUnit) return bands;
      for (const spec of specs) {
        if (!isEarly.get(spec)) continue;
        for (const edge of edgesOf(spec.placement)) {
          bands[edge] = Math.max(bands[edge], Math.max(0, (sourceOf(spec.role).size.depth + BAND_PAD_M - margins[edge]) * scale));
        }
      }
      // 出餐面：正面预留一条铺装带，摊位从它后面开始排（核心深度够才留）。
      const apron = withApron ? apronM() : 0;
      if (apron > 0 && mainRect.y1 - mainRect.y0 - bands.back - apron >= unitSource!.size.depth + 0.1) bands.front = Math.max(bands.front, apron);
      // 背面预留：论坛 / 课堂的讲台面，单元从它后面开始排。
      const reserveBack = recipe.layout.reserveBackM ?? 0;
      if (reserveBack > 0 && mainRect.y1 - mainRect.y0 - bands.front - reserveBack >= unitSource!.size.depth + 0.1) bands.back = Math.max(bands.back, reserveBack);
      return bands;
    };
    const planRects = (bands: EdgeBands): LocalRect[] => coreRects.map((rect, index) => (index === 0 ? shrinkRect(rect, bands) : rect));
    let bands = computeBands(true, 1);
    let unitRects = planRects(bands);
    if (hasUnit && !single && countSlots(unitRects, strategy === 'scatter') === 0) {
      // 收缩后一组都排不下：先放弃出餐面，再把组件的侵入量减半、归零——不让贴边的小件把整区吃空。
      for (const fallback of [computeBands(false, 1), computeBands(false, 0.5), computeBands(false, 0)]) {
        const rects = planRects(fallback);
        if (countSlots(rects, strategy === 'scatter') > 0) {
          bands = fallback;
          unitRects = rects;
          break;
        }
      }
    }

    // 参照矩形：单元实际排出来的那一块（按网格预报，不看占位）。贴边组件贴着它放，而不是贴着可能大得多的核心——
    // 舞台区的大屏紧贴台后、论坛的讲台离第一排 2.5 m 都靠它。内容边与核心边离得近（不足 1.5 m）时仍按核心边算，
    // 组件回到分区边上的边距带里（就餐区的回收点贴着分区边，而不是挤在椅子旁）。
    const predicted = hasUnit && !single ? unitRects.flatMap(rect => planUnitGrid(gridInput(rect, strategy === 'scatter', Number.POSITIVE_INFINITY))) : [];
    const contentRect: LocalRect = predicted.length
      ? {
          x0: Math.min(...predicted.map(slot => slot.cx)) - unitSource!.size.width / 2,
          y0: Math.min(...predicted.map(slot => slot.cy)) - unitSource!.size.depth / 2,
          x1: Math.max(...predicted.map(slot => slot.cx)) + unitSource!.size.width / 2,
          y1: Math.max(...predicted.map(slot => slot.cy)) + unitSource!.size.depth / 2,
        }
      : mainRect;
    const hug = (gap: number): boolean => gap >= HUG_GAP_M;
    const edgeRect: LocalRect = {
      x0: hug(contentRect.x0 - mainRect.x0) ? contentRect.x0 : mainRect.x0,
      y0: hug(contentRect.y0 - mainRect.y0) ? contentRect.y0 : mainRect.y0,
      x1: hug(mainRect.x1 - contentRect.x1) ? contentRect.x1 : mainRect.x1,
      y1: hug(mainRect.y1 - contentRect.y1) ? contentRect.y1 : mainRect.y1,
    };
    const edgeMarginsOfReference = edgeMargins(basis, ctx.polygon, edgeRect);
    // 居中摆放（台上的音箱与讲台、罩着长桌的拉伸棚）以内容为准；没有单元的区以核心为准。
    const centerRect: LocalRect = hasUnit && !single ? contentRect : mainRect;

    const progress: RoleProgress[] = specs.map(spec => ({ spec, source: sourceOf(spec.role), resolved: false, wanted: 0, placed: 0, excluded: 0, next: 1 }));
    const netOf = (): number => Math.max(0, coreAreaM2 - placed.filter(item => item.layer === 'normal').reduce((sum, item) => sum + item.footprintM2, 0));
    /** 件数公式求值；null = 公式引用的件数此刻还拿不到（欠着，下一轮再算）。 */
    const evaluate = (entry: RoleProgress, units: number): number | null => (entry.source.missingNote ? 0 : evalQuantityInt(entry.spec.count, quantityContext({ units, roleCounts: scope.roleCounts }, netOf())));

    /** 把一个角色还没处理过的实例逐个落下去；`avoid` = 尽量不压的那一块（单元实际排出来的内容）。 */
    const placeInstances = (entry: RoleProgress, avoid: LocalRect | null): void => {
      const { spec, source } = entry;
      // 明确写「c:<角色>」（不带序号）= 这个组件整个不要；用户在图上删掉某一件则是带序号的精确槽位。
      if (excludedRoles.has(spec.role)) {
        entry.excluded += Math.max(0, entry.wanted - entry.next + 1);
        entry.next = entry.wanted + 1;
        return;
      }
      const edged = edgesOf(spec.placement).length > 0;
      for (let instance = entry.next; instance <= entry.wanted; instance += 1) {
        entry.next = instance + 1;
        const probe = componentSlot(spec.role, instance);
        const key = recipeOwnerKey(probe, roles);
        if (frozenKeys.has(key)) {
          entry.placed += 1;
          continue;
        }
        if (excludedKeys.has(key) || (source.composition && source.parts.some(part => excluded.has(componentSlot(spec.role, instance, part.slot))))) {
          entry.excluded += 1;
          continue;
        }
        const preference = preferenceFor(spec, source.size, entry.placed + entry.excluded, entry.wanted, edged ? edgeRect : centerRect, edged ? edgeMarginsOfReference : margins);
        const rotations = source.composition ? [0, 180] : rotationsFor(spec, preference, edged ? edgeRect : centerRect);
        const spot = findSpot(basis, preference.point, source.size, rotations, source.layer, occupancy, SEARCH_RADIUS_M, avoid);
        // findSpot 给的是局部位置：组合的各件还要在局部坐标里展开，不能拿世界坐标再换算一遍。
        if (!spot || !placeSource(source, part => componentSlot(spec.role, instance, part.slot), spot.local.x, spot.local.y, spot.localRotationDeg)) continue;
        entry.placed += 1;
      }
    };

    const estimate = hint ?? countSlots(coreRects, strategy === 'scatter');
    let pending = progress.filter(entry => isEarly.get(entry.spec) && !entry.source.missingNote);
    let progressed = true;
    while (pending.length && progressed) {
      progressed = false;
      for (const entry of [...pending]) {
        const wanted = evaluate(entry, estimate);
        if (wanted === null) continue;
        entry.wanted = wanted;
        entry.resolved = true;
        pending = pending.filter(item => item !== entry);
        progressed = true;
        placeInstances(entry, single || !hasUnit ? null : contentRect);
      }
    }

    // 4) 重复单元。
    let unitSeats = frozenUnits * (unitCapacity > 0 ? unitCapacity : recipe.capacity.kind === 'units' ? recipe.capacity.perUnit : 0);
    let wantedUnits: number | null = null;
    if (unitSource && unitSource.missingNote) gaps.push(`重复单元缺目录条目——${unitSource.missingNote}`);
    if (hasUnit && unitDef) {
      const facingBack = recipe.layout.facing === 'back';
      const seatsPerUnit = unitCapacity > 0 ? unitCapacity : recipe.capacity.kind === 'units' ? recipe.capacity.perUnit : 0;
      const addUnit = (): void => {
        scope.units += 1;
        unitSeats += seatsPerUnit;
      };
      if (single) {
        // 单组：落在核心中心，被占就在附近找。
        const groupKey = 'g1';
        if (!frozenKeys.has(groupKey) && !excludedKeys.has(groupKey)) {
          const spot = findSpot(basis, rectCenter(mainRect), unitSource.size, [facingBack ? 180 : 0], unitSource.layer, occupancy, SEARCH_RADIUS_M);
          if (spot && placeSource(unitSource, part => `${groupKey}:${part.slot}`, spot.local.x, spot.local.y, spot.localRotationDeg)) addUnit();
          else if (!budgetLimited) gaps.push('核心空间放不下一个完整单元。');
        }
      } else {
        const declared = unitDef.count !== undefined ? evalQuantityInt(unitDef.count, quantityContext({ units: 0, roleCounts: new Map() }, areaM2)) : null;
        const fromCount = params.count > 0 ? Math.round(params.count) : declared ?? 0;
        // 单元数按容量目标封顶：120 人的集市不该按面积排成 323 个摊位。
        // 只封「这个单元本身就是容量口径的一部分」的配方：按人 / 座计的组合（每单元若干座），
        // 以及按件计的摊位 / 餐饮摊（一个单元就是一件）。站立面这类按面积算容量的不封。
        // 用户显式给的件数（展商数、桌数）优先于容量目标。
        const capacityPerUnit = recipe.capacity.kind === 'units'
          ? seatsPerUnit
          : recipe.capacity.kind === 'count' && unitSource?.countAs.includes(recipe.capacity.role) ? 1 : 0;
        const fromTarget = target !== null && capacityPerUnit > 0 ? Math.ceil(target / capacityPerUnit) : 0;
        const explicit = fromCount > 0 ? fromCount : (fromTarget > 0 ? fromTarget : 0);
        wantedUnits = explicit > 0 ? explicit : null;
        let remaining = wantedUnits !== null ? Math.max(0, wantedUnits - frozenUnits) : Number.POSITIVE_INFINITY;
        unitRects.forEach((rect, rectIndex) => {
          if (remaining <= 0) return;
          const slots = planUnitGrid(gridInput(rect, strategy === 'scatter', remaining));
          for (const slot of slots) {
            if (remaining <= 0) break;
            const groupKey = `g${unitSlotIndex(rectIndex, slot.row, slot.column)}`;
            // 用户接管的那一组：位置留着、不再生成；用户删过这一组里的件：整组不再长回来。
            if (frozenKeys.has(groupKey) || excludedKeys.has(groupKey) || unitSource.parts.some(part => excluded.has(`${groupKey}:${part.slot}`))) continue;
            if (!placeSource(unitSource, part => `${groupKey}:${part.slot}`, slot.cx, slot.cy, slot.rotationDeg)) continue;
            remaining -= 1;
            addUnit();
          }
        });
      }
    }

    // 5) 其余组件：件数公式里引用的件数要等前面的组件落完才拿得到——分轮求值，直到一轮没有进展。
    // 贴边的角色在这里再按实际单元数核一次：单元比估算的多，就补上多出来的那几件。
    pending = progress.filter(entry => !entry.resolved || isEarly.get(entry.spec));
    progressed = true;
    while (pending.length && progressed) {
      progressed = false;
      for (const entry of [...pending]) {
        const wanted = evaluate(entry, scope.units);
        if (wanted === null) continue;
        entry.wanted = wanted;
        entry.resolved = true;
        pending = pending.filter(item => item !== entry);
        progressed = true;
        placeInstances(entry, null);
      }
    }

    // 6) 地面。
    let pavedM2 = 0;
    const ground = recipe.ground;
    if (full && ground?.kind === 'modules' && ground.role && !ctx.noPaving) {
      const paving = sourceOf(ground.role);
      if (paving.missingNote || !paving.parts.length) {
        gaps.push(`铺装缺目录条目——${paving.missingNote ?? '无法解析'}`);
      } else {
        const pavingModule = paving.parts[0]!.component;
        const area: LocalRect = ground.scope === 'front'
          ? { x0: mainRect.x0, x1: mainRect.x1, y0: mainRect.y1 - bands.front, y1: mainRect.y1 + margins.front - EDGE_CLEARANCE_M }
          : mainRect;
        const cap = ctx.maxPavingModules ?? DEFAULT_MAX_PAVING_MODULES;
        const tiles = planModuleTiles(area, { width: pavingModule.width, depth: pavingModule.depth }, cap);
        let serial = 0;
        let removed = 0;
        for (const tile of tiles) {
          const slot = `p${serial + 1}`;
          if (excluded.has(slot) || frozenKeys.has(slot)) {
            removed += 1;
            serial += 1;
            continue;
          }
          const candidate = makeCandidate(basis, tile, 0, { width: pavingModule.width, depth: pavingModule.depth }, 'ground');
          if (!occupancy.isFree({ ring: candidate.ring, layer: 'ground', x: candidate.x, y: candidate.y, width: pavingModule.width, depth: pavingModule.depth, groundCover: isGroundCoverFacility({ templateId: pavingModule.ref.templateId, name: pavingModule.name }) })) continue;
          if (placed.length + 1 > budget) {
            budgetLimited = true;
            break;
          }
          serial += 1;
          pavedM2 += pavingModule.width * pavingModule.depth;
          commit(slot, pavingModule, candidate);
        }
        const uncovered = Math.max(0, rectArea(area) - pavedM2);
        if (uncovered > 0.5) {
          gaps.push(`铺装还有 ${Math.round(uncovered)} ㎡ 未铺${removed ? '（含用户移除的模块）' : tiles.length >= cap ? '（模块件数达到预算上限）' : '（边缘放不下整块模块或被物件占用）'}。`);
        }
      }
    }

    // 7) 回执。
    const netAreaM2 = netOf();
    const expr: CapacityExpr = recipe.capacity;
    // 件数口径的角色若既不是当前单元变体产出的、也不是哪个组件产出的（换变体后常见），按单元数计。
    const countRoleLive = unitSource?.countAs.includes(expr.kind === 'count' ? expr.role : '') || specs.some(spec => spec.role === (expr.kind === 'count' ? expr.role : ''));
    const density = params.density > 0 ? params.density : expr.kind === 'area-density' ? expr.m2PerPerson : 0;
    const capacity = expr.kind === 'none' ? { actual: 0, label: expr.label }
      : expr.kind === 'units' ? { actual: unitSeats, label: expr.label }
        : expr.kind === 'count' ? { actual: scope.roleCounts.get(expr.role) ?? (countRoleLive ? 0 : scope.units), label: expr.label }
          : { actual: density > 0 ? Math.floor(netAreaM2 / density) : 0, label: expr.label };
    const reports: ComponentReport[] = progress.map(entry => {
      const { spec, source } = entry;
      if (!entry.resolved) {
        return { role: spec.role, required: spec.required, status: 'blocked', wanted: 0, placed: entry.placed, note: '件数公式此刻不可用（引用了还没生成的件数）' };
      }
      // 第一遍估多时已经落下的件保留：目标不小于实际。
      const wanted = Math.max(entry.wanted, entry.placed);
      const shortfall = Math.max(0, entry.wanted - entry.placed - entry.excluded);
      let status: ComponentStatus;
      if (source.missingNote) status = 'missing-catalog';
      else if (shortfall === 0 && entry.placed + entry.excluded >= wanted) status = entry.placed >= wanted ? 'placed' : 'excluded';
      else status = 'blocked';
      return {
        role: spec.role,
        required: spec.required,
        status,
        wanted,
        placed: entry.placed,
        ...(source.missingNote
          ? { note: source.missingNote }
          : status === 'blocked'
            ? { note: `有 ${shortfall} 件找不到可放的位置` }
            : status === 'excluded'
              ? { note: `用户移除了 ${wanted - entry.placed} 件` }
              : {}),
      };
    });
    const requiredMissing = reports.filter(report => report.required && report.status === 'missing-catalog');
    for (const report of requiredMissing) gaps.push(`必需件缺目录条目——${report.note ?? report.role}`);
    for (const report of reports) {
      if (report.required && report.status === 'blocked') gaps.push(`必需件「${report.role}」有 ${report.wanted - report.placed} 件放不下。`);
      if (report.required && report.status === 'excluded') gaps.push(`必需件「${report.role}」被移除了。`);
      if (!report.required && report.status === 'missing-catalog') gaps.push(`可选件缺目录条目——${report.note ?? report.role}`);
    }
    const hasCapacity = expr.kind !== 'none';
    const unitShortfall = wantedUnits !== null && scope.units < wantedUnits;
    const targetShortfall = target !== null && hasCapacity && capacity.actual < target;
    // 差额按容量口径报（人 / 座），组数只作补充——目标 200 座不该只说「差 23 组」。
    if (targetShortfall) {
      gaps.push(`目标 ${target} ${capacity.label}，实际 ${capacity.actual}${unitShortfall ? `（放下 ${scope.units} 组）` : ''}（可用核心 ${round1(coreAreaM2)} ㎡）。`);
    } else if (unitShortfall) {
      gaps.push(`目标 ${wantedUnits} 组，实际放下 ${scope.units} 组（可用核心 ${round1(coreAreaM2)} ㎡）。`);
    }
    if (excludedUnits > 0) gaps.push(`用户移除了 ${excludedUnits} 组重复单元，不再生成。`);
    if (budgetLimited) gaps.push(`件数达到预算上限（${budget}），还有单元 / 组件 / 铺装没放。`);
    if (recipe.shape === 'site-dependent') gaps.push('依赖现场条件（岸线 / 水域位置）：只出候选，保持待核对。');
    const hasContent = hasUnit || specs.length > 0 || ground?.kind === 'modules';
    let completion: ZoneCompletion;
    if (requiredMissing.length) completion = 'incomplete';
    else if (hasContent && placed.length === 0 && frozenUnits === 0) completion = 'incomplete';
    else if (recipe.shape === 'site-dependent' || reports.some(report => report.required && report.status !== 'placed') || unitShortfall || targetShortfall || excludedUnits > 0 || budgetLimited) completion = 'partial';
    else completion = 'complete';

    const report: Omit<ZoneReport, 'access'> = {
      zoneId,
      zoneName: ctx.zone.name,
      recipeId: recipe.id,
      recipeVersion: recipe.version,
      shape: recipe.shape,
      target,
      actual: capacity.actual,
      capacityLabel: capacity.label,
      unitCount: scope.units,
      components: reports,
      areaM2: round1(areaM2),
      coreAreaM2: round1(coreAreaM2),
      netAreaM2: round1(netAreaM2),
      pavedM2: round1(pavedM2),
      completion,
      gaps,
    };
    return { placed, managed, report, scope, estimate };
  };

  const first = runPass(null, false);
  // 第二遍用第一遍实际排下的单元数定贴边组件件数；估得很准时两遍的件数本来就一样。
  const result = first.scope.units === first.estimate ? runPass(first.estimate, true) : runPass(first.scope.units, true);
  const frameCenter = basis.toWorld(rectCenter(mainRect));
  return {
    facilities: [...result.placed.map(item => item.facility), ...takeover.fixed],
    managed: result.managed,
    report: result.report,
    frame: { cx: frameCenter.x, cy: frameCenter.y, width: round1(mainRect.x1 - mainRect.x0), depth: round1(mainRect.y1 - mainRect.y0), deg: basis.worldRotation(0) },
  };
};
