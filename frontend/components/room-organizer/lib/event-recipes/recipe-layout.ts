/**
 * 组合填充引擎（R2）：把组合真落进分区多边形。
 *
 * 口径（派工版 §5 R2 / 规格真源 §7 必须满足的既有闸）：
 * - 判位用**整个组合包络**，不是中心点；凹形 / 孔洞 / 狭长场地不得越界。
 * - 与任何占地相交都算冲突（与 `clearForObject` 同口径）；覆盖类物料不重复摆。
 * - 尺寸取 `facilityFootprintSpec` 权威外廓，不做非等比缩放（否则打开方案时被吸附漂移）。
 * - 归属键 `recipe:v1:<zoneId>:<slot>`，槽名符合 `RECIPE_SLOT_PATTERN`；同空槽重算得到同一个槽身份。
 * - 上限按 `maxFacilities`；超限给部分结果并写进 gaps，不静默截断。
 *
 * 坐标：内部在「分区朝向坐标系」里做轴对齐矩形排布（a 沿正面横向、b 沿正面法向），
 * 排完再转回世界坐标；`frontDeg` 是正面方向的数学角。
 */

import { ringBounds } from '../plan-ring-scale';
import { planPointInRing, planRingsOverlap } from '../site-plan-editing';
import { ringArea } from '../zone-polygon';
import type { PlanFacility, PlanPoint } from '../../../../../supabase/functions/_shared/site-plan';
import { builtinRegistry, resolveComposition, type RecipeRegistry } from './registry';
import { evaluateCapacity, evaluateQuantity } from './formulas';
import { recipeAllocationKey, recipeSlotOf } from './types';
import type {
  ComponentReport,
  CompositionDef,
  FillZoneContext,
  FillZoneFn,
  FillZoneOutput,
  QuantityExpr,
  RecipeBinding,
  ZoneCompletion,
  ZoneRecipeDef,
  ZoneReport,
} from './types';

const EPS = 1e-6;
const DEFAULT_MAX_FACILITIES = 500;

/* ------------------------------ 小几何工具 ------------------------------ */

const deg2rad = (deg: number) => (deg * Math.PI) / 180;

/** 就地旋转（数学角，逆时针为正）。 */
function rotatePoint(x: number, y: number, rad: number): PlanPoint {
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/** 矩形 → 四角环（先按自身旋转再平移到中心点）。 */
function rectRing(cx: number, cy: number, width: number, depth: number, deg: number): PlanPoint[] {
  const rad = deg2rad(deg);
  const halfW = width / 2;
  const halfD = depth / 2;
  const corners: PlanPoint[] = [
    { x: -halfW, y: -halfD },
    { x: halfW, y: -halfD },
    { x: halfW, y: halfD },
    { x: -halfW, y: halfD },
  ];
  return corners.map((corner) => {
    const rotated = rotatePoint(corner.x, corner.y, rad);
    return { x: rotated.x + cx, y: rotated.y + cy };
  });
}

/** 把一个世界点转到分区朝向坐标系（原点 = 分区中心）。 */
function toFrame(point: PlanPoint, centre: PlanPoint, axisX: PlanPoint, axisY: PlanPoint): PlanPoint {
  const dx = point.x - centre.x;
  const dy = point.y - centre.y;
  return { x: dx * axisX.x + dy * axisX.y, y: dx * axisY.x + dy * axisY.y };
}

/** 环是否完全在另一个环内（四角 + 四边中点 + 中心，对凹形更稳）。 */
function ringInside(inner: readonly PlanPoint[], outer: readonly PlanPoint[]): boolean {
  const probes: PlanPoint[] = [...inner];
  for (let index = 0; index < inner.length; index += 1) {
    const a = inner[index]!;
    const b = inner[(index + 1) % inner.length]!;
    probes.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  const cx = inner.reduce((sum, point) => sum + point.x, 0) / inner.length;
  const cy = inner.reduce((sum, point) => sum + point.y, 0) / inner.length;
  probes.push({ x: cx, y: cy });
  return probes.every((point) => planPointInRing(point, outer));
}

/** 环径向外扩 margin（沿环心方向推），用来验「留出内缩后仍在分区内」。 */
function expandRing(ring: readonly PlanPoint[], margin: number): PlanPoint[] {
  const cx = ring.reduce((sum, point) => sum + point.x, 0) / ring.length;
  const cy = ring.reduce((sum, point) => sum + point.y, 0) / ring.length;
  return ring.map((point) => {
    const dx = point.x - cx;
    const dy = point.y - cy;
    const len = Math.hypot(dx, dy);
    if (len < EPS) return point;
    return { x: point.x + (dx / len) * margin, y: point.y + (dy / len) * margin };
  });
}

function overlapsAny(ring: readonly PlanPoint[], others: readonly (readonly PlanPoint[])[]): boolean {
  return others.some((other) => planRingsOverlap(ring, other));
}

/* ------------------------------ 组合包络 ------------------------------ */

interface PartPlacement {
  role: string;
  slot: string;
  name: string;
  templateId: string;
  modelSlug?: string;
  width: number;
  depth: number;
  dx: number;
  dy: number;
  rotationDeg: number;
  required: boolean;
}

interface Envelope {
  /** 组合在局部坐标里的半宽（沿 a 轴）与半深（沿 b 轴）。 */
  halfW: number;
  halfD: number;
  parts: PartPlacement[];
  missing: string[];
}

/** 组合 → 包络 + 可用零件（缺件角色单独收集，不占位）。 */
function compositionEnvelope(composition: CompositionDef, catalog: FillZoneContext['catalog']): Envelope {
  const parts: PartPlacement[] = [];
  const missing: string[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const part of composition.parts) {
    const entry = catalog.get(part.role);
    if (!entry || !('ref' in entry)) {
      if (part.required) missing.push(part.role);
      continue;
    }
    const corners = rectRing(part.dx, part.dy, entry.width, entry.depth, part.rotationDeg);
    for (const corner of corners) {
      minX = Math.min(minX, corner.x);
      maxX = Math.max(maxX, corner.x);
      minY = Math.min(minY, corner.y);
      maxY = Math.max(maxY, corner.y);
    }
    parts.push({
      role: part.role,
      slot: part.slot,
      name: entry.name,
      templateId: entry.ref.templateId,
      ...(entry.ref.modelSlug ? { modelSlug: entry.ref.modelSlug } : {}),
      width: entry.width,
      depth: entry.depth,
      dx: part.dx,
      dy: part.dy,
      rotationDeg: part.rotationDeg,
      required: part.required,
    });
  }

  if (!parts.length) return { halfW: 0, halfD: 0, parts, missing };
  return {
    halfW: (maxX - minX) / 2,
    halfD: (maxY - minY) / 2,
    parts: parts.map((part) => ({ ...part, dx: part.dx - (minX + maxX) / 2, dy: part.dy - (minY + maxY) / 2 })),
    missing,
  };
}

/* ------------------------------ 主流程 ------------------------------ */

/**
 * 一个分区「最小可容纳」的横竖尺寸：取本区所有重复单元组合（含变体）的包络最大值。
 * 给活动级布局用，避免把分区画得比一张桌子还小，然后怪填充器「放不下」。
 */
export function recipeEnvelope(
  recipe: ZoneRecipeDef,
  registry: RecipeRegistry,
  catalog: FillZoneContext['catalog'],
): { width: number; depth: number } {
  const ids = [
    recipe.unit?.composition,
    ...Object.values(recipe.unit?.variants ?? {}).map((variant) => variant.composition),
  ].filter((id): id is string => Boolean(id));
  let width = 0, depth = 0;
  for (const id of ids) {
    const composition = resolveComposition(registry, id);
    if (!composition) continue;
    const envelope = compositionEnvelope(composition, catalog);
    width = Math.max(width, envelope.halfW * 2);
    depth = Math.max(depth, envelope.halfD * 2);
  }
  return { width, depth };
}

function paramsOf(recipe: ZoneRecipeDef, binding: RecipeBinding): Record<string, number> {
  const defaults = Object.fromEntries(recipe.params.map((param) => [param.key, param.designDefault]));
  return { ...defaults, ...binding.params };
}

/**
 * 造一个分区填充器。`registry` 注入是为了让 R5 能换一套配方做测试，
 * 也能在单测里塞一个故意不合格的组合。
 */
export function createRecipeFiller(registry: RecipeRegistry): FillZoneFn {
  return (recipe, binding, ctx) => fillZoneWith(registry, recipe, binding, ctx);
}

/** 内置配方表上的默认填充器（与契约 `FillZoneFn` 同形）。 */
export const recipeFiller: FillZoneFn = createRecipeFiller(builtinRegistry);

function fillZoneWith(
  registry: RecipeRegistry,
  recipe: ZoneRecipeDef,
  binding: RecipeBinding,
  ctx: FillZoneContext,
): FillZoneOutput {
  const polygon = ctx.polygon;
  const areaM2 = Math.abs(ringArea(polygon));
  const bounds = ringBounds(polygon);
  const centre: PlanPoint = bounds ? { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 } : { x: 0, y: 0 };

  // 分区朝向坐标系：Y 轴 = 正面方向，X 轴 = 面向正面时的右手方向。
  const frontRad = deg2rad(ctx.frontDeg);
  const axisY: PlanPoint = { x: Math.cos(frontRad), y: Math.sin(frontRad) };
  const axisX: PlanPoint = { x: Math.sin(frontRad), y: -Math.cos(frontRad) };

  const framePolygon = polygon.map((point) => toFrame(point, centre, axisX, axisY));
  const frameBounds = ringBounds(framePolygon);
  const inset = Math.max(0, recipe.layout.insetM);
  const core = frameBounds
    ? {
        minA: frameBounds.minX + inset,
        maxA: frameBounds.maxX - inset,
        minB: frameBounds.minY + inset,
        maxB: frameBounds.maxY - inset,
      }
    : { minA: 0, maxA: 0, minB: 0, maxB: 0 };
  const coreWidth = Math.max(0, core.maxA - core.minA);
  const coreDepth = Math.max(0, core.maxB - core.minB);

  const params = paramsOf(recipe, binding);
  const scope = {
    params,
    area: { zone: areaM2, core: coreWidth * coreDepth, net: coreWidth * coreDepth },
    counts: {} as Record<string, number>,
  };

  const missingRoles: string[] = [];
  const excluded = new Set(ctx.excludedSlots ?? []);
  const previous = ctx.previous ?? {};
  const maxFacilities = ctx.limits?.maxFacilities ?? DEFAULT_MAX_FACILITIES;

  // 已有固定件（区内被接管 / 区外要避开的）一律参与碰撞。
  const blockers: PlanPoint[][] = [
    ...(ctx.fixed ?? []).map((facility) => rectRing(facility.position.x, facility.position.y, facility.size.width, facility.size.depth, facility.rotationDeg)),
    ...(ctx.obstacles ?? []),
  ];

  const facilities: PlanFacility[] = [];
  const managed: Record<string, PlanFacility> = {};
  let unitCount = 0;
  let truncated = false;

  const emit = (slot: string, part: PartPlacement, cx: number, cy: number, extra: Partial<PlanFacility> = {}) => {
    if (facilities.length >= maxFacilities) {
      truncated = true;
      return null;
    }
    const prior = previous[slot];
    const facility: PlanFacility = {
      id: prior?.id ?? crypto.randomUUID(),
      templateId: part.templateId,
      name: prior?.name ?? part.name,
      position: { x: cx, y: cy },
      rotationDeg: normaliseDeg(ctx.frontDeg - 90 + part.rotationDeg),
      size: { width: part.width, depth: part.depth },
      zoneId: ctx.zone.id,
      allocationKey: recipeAllocationKey(ctx.zone.id, slot),
      ...(part.modelSlug ? { modelOverride: part.modelSlug } : prior?.modelOverride ? { modelOverride: prior.modelOverride } : {}),
      // 商业字段跟着槽走：重算不丢供应商 / 进撤场 / 用电。
      ...(prior?.vendorName ? { vendorName: prior.vendorName } : {}),
      ...(prior?.vendorZone ? { vendorZone: prior.vendorZone } : {}),
      ...(prior?.inDate ? { inDate: prior.inDate } : {}),
      ...(prior?.inTime ? { inTime: prior.inTime } : {}),
      ...(prior?.outDate ? { outDate: prior.outDate } : {}),
      ...(prior?.outTime ? { outTime: prior.outTime } : {}),
      ...(prior?.electricKw !== undefined ? { electricKw: prior.electricKw } : {}),
      ...(prior?.unitPrice !== undefined ? { unitPrice: prior.unitPrice } : {}),
      ...(prior?.locked ? { locked: true } : {}),
      ...extra,
      notes: prior?.notes ?? '',
    };
    facilities.push(facility);
    managed[slot] = facility;
    // 新落的件立刻进碰撞集合：同区组件之间也要互不重叠。
    blockers.push(rectRing(cx, cy, part.width, part.depth, facility.rotationDeg));
    return facility;
  };

  /* ---- 单元阵列 ---- */
  if (recipe.unit && coreWidth > EPS && coreDepth > EPS) {
    const composition = registry.compositions.get(recipe.unit.composition);
    if (!composition) {
      missingRoles.push(`组合 ${recipe.unit.composition} 未注册`);
    } else {
      const envelope = compositionEnvelope(composition, ctx.catalog);
      missingRoles.push(...envelope.missing);
      if (envelope.parts.length && envelope.halfW > EPS && envelope.halfD > EPS) {
        const gap = Math.max(recipe.unit.gapM[0], 0);
        const pitchA = envelope.halfW * 2 + gap;
        const pitchB = envelope.halfD * 2 + gap;
        const cols = Math.max(1, Math.floor((coreWidth + gap) / pitchA));
        const rows = Math.max(1, Math.floor((coreDepth + gap) / pitchB));

        // 目标单元数：显式 count 优先；否则按面积排满。
        let wanted: number | null = null;
        if (recipe.unit.count !== undefined) {
          try {
            wanted = Math.floor(evaluateQuantity(recipe.unit.count as QuantityExpr, scope));
          } catch {
            wanted = null;
          }
        }

        // 通道：a 向中央竖道 + b 向横道（宽度取自 aisles）。只有一列 / 一行时不切通道——
        // 切了就等于把唯一一排推到通道里，整区落空。
        const aisles: PlanPoint[][] = [];
        const aisleSpec = recipe.unit.aisles;
        if (aisleSpec?.centerWidthM && coreWidth > aisleSpec.centerWidthM && cols >= 2) {
          const midA = (core.minA + core.maxA) / 2;
          aisles.push(rectRingInFrame(midA, (core.minB + core.maxB) / 2, aisleSpec.centerWidthM, coreDepth));
        }
        if (aisleSpec?.crossWidthM && coreDepth > aisleSpec.crossWidthM && rows >= 2) {
          const midB = (core.minB + core.maxB) / 2;
          aisles.push(rectRingInFrame((core.minA + core.maxA) / 2, midB, coreWidth, aisleSpec.crossWidthM));
        }

        const gridWidth = cols * pitchA - gap;
        const gridDepth = rows * pitchB - gap;
        const startA = (core.minA + core.maxA) / 2 - gridWidth / 2 + envelope.halfW;
        const startB = (core.minB + core.maxB) / 2 - gridDepth / 2 + envelope.halfD;

        // 从前排往后排：b 从小到大（正面在 b 负侧）。
        for (let row = 0; row < rows && !truncated; row += 1) {
          for (let col = 0; col < cols && !truncated; col += 1) {
            if (wanted !== null && unitCount >= wanted) break;
            const a = startA + col * pitchA;
            const b = startB + row * pitchB;
            if (!cellFits(a, b, envelope.halfW, envelope.halfD, core, framePolygon, aisles, blockers, centre, axisX, axisY, inset)) continue;
            // 单元号从 1 起，槽名 `g<unit>:<part-slot>`
            const unitIndex = unitCount + 1;
            for (const part of envelope.parts) {
              const slot = `g${unitIndex}:${part.slot}`;
              if (excluded.has(slot)) continue;
              const local = rotatePoint(part.dx, part.dy, deg2rad(ctx.frontDeg - 90));
              const worldX = centre.x + a * axisX.x + b * axisY.x + local.x;
              const worldY = centre.y + a * axisX.y + b * axisY.y + local.y;
              emit(slot, part, worldX, worldY);
            }
            // 被上限截断时不把半个单元计入目标数，避免 unitCount 与件数错位。
            if (!truncated) unitCount += 1;
          }
        }
      }
    }
  }

  /* ---- 区域级固定组件 ---- */
  for (const component of recipe.components ?? []) {
    const entry = ctx.catalog.get(component.role);
    if (!entry || !('ref' in entry)) {
      if (component.required) missingRoles.push(component.role);
      continue;
    }
    let count = 0;
    try {
      count = Math.max(0, Math.floor(evaluateQuantity(component.count, { ...scope, counts: { units: unitCount } })));
    } catch {
      count = 0;
    }
    for (let index = 1; index <= count && !truncated; index += 1) {
      const finalSlot = count > 1 ? `c:${component.role}-${index}` : `c:${component.role}`;
      if (excluded.has(finalSlot)) continue;
      const spot = placeComponent(component.placement ?? 'center', recipe, core, framePolygon, index, count, blockers, centre, axisX, axisY, entry.width, entry.depth, ctx.frontDeg);
      if (!spot) continue;
      emit(finalSlot, {
        role: component.role,
        slot: finalSlot,
        name: entry.name,
        templateId: entry.ref.templateId,
        ...(entry.ref.modelSlug ? { modelSlug: entry.ref.modelSlug } : {}),
        width: entry.width,
        depth: entry.depth,
        dx: 0,
        dy: 0,
        rotationDeg: 0,
        required: component.required,
      }, spot.x, spot.y);
    }
  }

  /* ---- 铺装（模块铺装） ---- */
  let pavedM2 = 0;
  if (recipe.ground?.kind === 'modules' && recipe.ground.role) {
    const entry = ctx.catalog.get(recipe.ground.role);
    if (entry && 'ref' in entry) {
      const tileW = Math.max(0.2, entry.width);
      const tileD = Math.max(0.2, entry.depth);
      const cols = Math.floor(coreWidth / tileW + EPS);
      const rows = Math.floor(coreDepth / tileD + EPS);
      let index = 0;
      for (let row = 0; row < rows && !truncated; row += 1) {
        for (let col = 0; col < cols && !truncated; col += 1) {
          index += 1;
          const slot = `p${index}`;
          if (excluded.has(slot)) continue;
          const a = core.minA + tileW / 2 + col * tileW;
          const b = core.minB + tileD / 2 + row * tileD;
          const worldX = centre.x + a * axisX.x + b * axisY.x;
          const worldY = centre.y + a * axisX.y + b * axisY.y;
          emit(slot, {
            role: recipe.ground.role,
            slot,
            name: entry.name,
            templateId: entry.ref.templateId,
            width: tileW,
            depth: tileD,
            dx: 0,
            dy: 0,
            rotationDeg: 0,
            required: false,
          }, worldX, worldY, { opacity: 0.9 });
          pavedM2 += tileW * tileD;
        }
      }
      if (truncated) index = index;
    } else {
      missingRoles.push(recipe.ground.role);
    }
  }

  /* ---- 回执 ---- */
  const netArea = coreWidth * coreDepth;
  const counts: Record<string, number> = {};
  // 按角色计件：槽名 `g<单元>:<零件槽>` 反查组合零件角色，`c:<角色>[-序号]` 直接读角色，铺装 `p<n>` 不计入设施件数。
  const partRoleBySlotTail = new Map<string, string>();
  if (recipe.unit) {
    const composition = registry.compositions.get(recipe.unit.composition);
    for (const part of composition?.parts ?? []) partRoleBySlotTail.set(part.slot, part.role);
  }
  for (const facility of facilities) {
    const slot = recipeSlotOf(facility.allocationKey, ctx.zone.id);
    if (!slot) continue;
    let role = '';
    if (/^g\d+:/.test(slot)) role = partRoleBySlotTail.get(slot.slice(slot.indexOf(':') + 1)) ?? '';
    else if (slot.startsWith('c:')) role = slot.slice(2).replace(/-\d+$/, '');
    if (!role) continue;
    counts[role] = (counts[role] ?? 0) + 1;
  }
  counts.units = unitCount;

  let actual = 0;
  let capacityLabel = '无容量口径';
  try {
    const capacity = evaluateCapacity(recipe.capacity, { ...scope, counts });
    actual = capacity.value;
    capacityLabel = capacity.label;
  } catch {
    actual = 0;
  }

  let target: number | null = null;
  if (recipe.unit?.count !== undefined) {
    try {
      const unitsTarget = Math.floor(evaluateQuantity(recipe.unit.count, scope));
      target = recipe.capacity.kind === 'units' ? unitsTarget * recipe.capacity.perUnit : unitsTarget;
    } catch {
      target = null;
    }
  }
  if (recipe.capacity.kind === 'count' && target === null) target = null; // 件数口径的目标由净面积决定，不在这里虚报

  const components: ComponentReport[] = [];
  const partRoles = new Set(recipe.unit ? (registry.compositions.get(recipe.unit.composition)?.parts ?? []).map((part) => part.role) : []);
  for (const role of partRoles) {
    components.push({
      role,
      required: true,
      status: missingRoles.includes(role) ? 'missing-catalog' : 'placed',
      wanted: counts[role] ?? 0,
      placed: counts[role] ?? 0,
    });
  }
  for (const component of recipe.components ?? []) {
    components.push({
      role: component.role,
      required: component.required,
      status: missingRoles.includes(component.role) ? 'missing-catalog' : (counts[component.role] ?? 0) > 0 ? 'placed' : 'blocked',
      wanted: 0,
      placed: counts[component.role] ?? 0,
    });
  }

  const gaps: string[] = [];
  if (missingRoles.length) gaps.push(`缺件：${[...new Set(missingRoles)].join('、')}`);
  if (truncated) gaps.push(`件数超过上限 ${maxFacilities}，只落了部分`);
  if (netArea < recipe.area.minM2) gaps.push(`净面积 ${netArea.toFixed(1)} ㎡ 小于最小占地 ${recipe.area.minM2} ㎡`);
  if (wantedUnitShort(recipe, unitCount, scope)) gaps.push('分区放不下目标单元数，目标与实际差额见 target/actual');

  let completion: ZoneCompletion;
  const requiredMissing = components.some((component) => component.required && component.status === 'missing-catalog');
  if (requiredMissing) completion = 'partial';
  else if (recipe.shape === 'activity-surface' || recipe.shape === 'keep-clear') {
    completion = netArea >= recipe.area.minM2 ? 'complete' : 'partial';
  } else if (netArea < recipe.area.minM2) completion = 'partial';
  else completion = facilities.length > 0 ? 'complete' : 'incomplete';
  if (completion === 'incomplete' && requiredMissing) completion = 'partial';

  const report: Omit<ZoneReport, 'access'> = {
    zoneId: ctx.zone.id,
    zoneName: ctx.zone.name,
    recipeId: recipe.id,
    recipeVersion: recipe.version,
    shape: recipe.shape,
    target,
    actual,
    capacityLabel,
    unitCount,
    components,
    areaM2,
    coreAreaM2: coreWidth * coreDepth,
    netAreaM2: netArea,
    pavedM2,
    completion,
    gaps,
  };

  return {
    facilities,
    managed,
    report,
    frame: { cx: centre.x, cy: centre.y, width: coreWidth, depth: coreDepth, deg: ctx.frontDeg },
  };
}

function wantedUnitShort(recipe: ZoneRecipeDef, unitCount: number, scope: Parameters<typeof evaluateQuantity>[1]): boolean {
  if (recipe.unit?.count === undefined) return false;
  try {
    return unitCount < Math.floor(evaluateQuantity(recipe.unit.count, scope));
  } catch {
    return false;
  }
}

/** 分区朝向坐标系里的轴对齐矩形（只用于通道判定，不直接落盘）。 */
function rectRingInFrame(a: number, b: number, width: number, depth: number): PlanPoint[] {
  return [
    { x: a - width / 2, y: b - depth / 2 },
    { x: a + width / 2, y: b - depth / 2 },
    { x: a + width / 2, y: b + depth / 2 },
    { x: a - width / 2, y: b + depth / 2 },
  ];
}

/** 把朝向坐标系的环转回世界坐标。 */
function frameRingToWorld(ring: readonly PlanPoint[], centre: PlanPoint, axisX: PlanPoint, axisY: PlanPoint): PlanPoint[] {
  return ring.map((point) => ({
    x: centre.x + point.x * axisX.x + point.y * axisY.x,
    y: centre.y + point.x * axisX.y + point.y * axisY.y,
  }));
}

/** 单元落位判定：包络外扩内缩后整个在分区内、不压通道、不撞固定件。 */
function cellFits(
  a: number,
  b: number,
  halfW: number,
  halfD: number,
  core: { minA: number; maxA: number; minB: number; maxB: number },
  framePolygon: readonly PlanPoint[],
  aisles: readonly PlanPoint[][],
  blockers: readonly (readonly PlanPoint[])[],
  centre: PlanPoint,
  axisX: PlanPoint,
  axisY: PlanPoint,
  inset: number,
): boolean {
  if (a - halfW < core.minA - EPS || a + halfW > core.maxA + EPS) return false;
  if (b - halfD < core.minB - EPS || b + halfD > core.maxB + EPS) return false;

  const ring = rectRingInFrame(a, b, halfW * 2, halfD * 2);
  if (!ringInside(ring, framePolygon)) return false;
  // 与通道相交即让位（通道在朝向坐标系里，直接比）
  if (aisles.some((aisle) => planRingsOverlap(ring, aisle))) return false;

  const worldRing = frameRingToWorld(ring, centre, axisX, axisY);
  // 与固定件冲突用外扩后的环，保证留出内缩都不压别人
  if (overlapsAny(expandRing(worldRing, Math.max(0, inset)), blockers)) return false;
  return true;
}

/** 区域级固定组件的落点（按 placement 语义给一个候选，放不下就返回 null 记 blocked）。 */
function placeComponent(
  placement: NonNullable<ZoneRecipeDef['components']>[number]['placement'] & string,
  recipe: ZoneRecipeDef,
  core: { minA: number; maxA: number; minB: number; maxB: number },
  framePolygon: readonly PlanPoint[],
  index: number,
  count: number,
  blockers: readonly (readonly PlanPoint[])[],
  centre: PlanPoint,
  axisX: PlanPoint,
  axisY: PlanPoint,
  entryWidth: number,
  entryDepth: number,
  frontDeg: number,
): PlanPoint | null {
  void recipe;
  void framePolygon;
  void frontDeg;
  const halfW = entryWidth / 2;
  const halfD = entryDepth / 2;
  const spread = count > 1 ? (index - (count + 1) / 2) * (entryWidth + 0.6) : 0;
  const candidates: { a: number; b: number }[] = [];
  // 同一侧多个组件（发电机 + 长凳都靠后沿）会撞，所以要给出沿边的备选位移：
  // 依次试 0 / ±1 / ±2 格，取第一个不撞固定件的落点。
  const slips = [0, 1, -1, 2, -2].map((step) => step * (entryWidth + 0.6));
  const alongA = (base: number, b: number) => slips.forEach((slip) => candidates.push({ a: base + spread + slip, b }));
  const alongB = (a: number, base: number) => slips.forEach((slip) => candidates.push({ a, b: base + spread + slip }));
  switch (placement) {
    // 2026-12-05 修方向：b 轴沿「正面方向」增大（`axisY` = frontDeg 的单位向量），
    // 所以 front-edge 在 maxB、back-edge 在 minB。此前写反，舞台背框被摆到了台口侧、
    // 观众看到的是背框正面；服务点/合影架的「靠后沿」也全反。
    case 'front-edge':
      alongA((core.minA + core.maxA) / 2, core.maxB - halfD);
      break;
    case 'back-edge':
      alongA((core.minA + core.maxA) / 2, core.minB + halfD);
      break;
    case 'left-edge':
      alongB(core.minA + halfW, (core.minB + core.maxB) / 2);
      break;
    case 'right-edge':
      alongB(core.maxA - halfW, (core.minB + core.maxB) / 2);
      break;
    case 'corners': {
      const corners = [
        { a: core.minA + halfW, b: core.minB + halfD },
        { a: core.maxA - halfW, b: core.minB + halfD },
        { a: core.minA + halfW, b: core.maxB - halfD },
        { a: core.maxA - halfW, b: core.maxB - halfD },
      ] as const;
      // 从指定角开始，四个角逐个试，保证同 role 的第四件 / 第五件也能分开。
      for (let offset = 0; offset < corners.length; offset += 1) {
        candidates.push(corners[(index - 1 + offset) % corners.length]!);
      }
      break;
    }
    case 'near-front-left':
      alongA(core.minA + halfW, core.minB + halfD);
      break;
    case 'near-front-right':
      alongA(core.maxA - halfW, core.minB + halfD);
      break;
    case 'perimeter': {
      const total = core.maxA - core.minA + core.maxB - core.minB;
      const t = ((index - 1) / Math.max(1, count)) * total;
      const wPart = core.maxA - core.minA;
      candidates.push(t <= wPart ? { a: core.minA + t, b: core.minB + halfD } : { a: core.maxA - halfW, b: core.minB + (t - wPart) });
      break;
    }
    default:
      alongA((core.minA + core.maxA) / 2, (core.minB + core.maxB) / 2);
  }

  for (const candidate of candidates) {
    const ring = rectRingInFrame(candidate.a, candidate.b, entryWidth, entryDepth);
    if (!ringInside(ring, framePolygon)) continue;
    const worldRing = frameRingToWorld(ring, centre, axisX, axisY);
    if (overlapsAny(worldRing, blockers)) continue;
    return { x: centre.x + candidate.a * axisX.x + candidate.b * axisY.x, y: centre.y + candidate.a * axisX.y + candidate.b * axisY.y };
  }
  return null;
}

/** 把角度收敛到 (-360, 360)，与契约 rotationDeg 同界。 */
function normaliseDeg(deg: number): number {
  let value = deg % 360;
  if (value > 180) value -= 360;
  if (value < -180) value += 360;
  return Math.round(value * 1000) / 1000;
}
