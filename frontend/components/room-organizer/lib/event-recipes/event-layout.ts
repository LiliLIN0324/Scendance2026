/**
 * 活动级布局（R5）：一句话 → 一套完整场地（分区 + 设施 + 道路 + 回执）。
 *
 * 口径（派工版 §5 R5）：
 * - 不旁建第二套模板引擎：分区来自 `matchActivity` 命中的活动配方要求，件来自 R2 组合填充。
 * - 面积按配方预算（`area.minM2` / `m2PerUnit` / `m2PerPerson`，受 `maxShare` 与 `minWidthM` 约束），
 *   不是把场地均分，也不是把测试参数回流成产品默认值。
 * - 必需分区放不下就记缺口，不假装完成；未知现场条件进 `assumptions`。
 * - 布局只产出「候选预览」：分区名、道路、分区规则都带来源，用户可逐条改。
 */

import { ringBounds } from '../plan-ring-scale';
import { ringArea } from '../zone-polygon';
import { planPointInRing, planRingsOverlap } from '../site-plan-editing';
import type { PlanPoint, PlanRoute, PlanZone, SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { builtinRegistry, matchActivity, plannedZoneKeys } from './registry';
import { tryEvaluateQuantity } from './formulas';
import { recipeEnvelope } from './recipe-layout';
import { computeRecipeZoneLayout, rolesForRecipe, type RecipeRuleLink } from './recipe-instance';
import { resolveCatalogRoles } from './catalog-roles';
import type {
  ActivityRecipeDef,
  ActivityZoneRequirement,
  EventLayoutReport,
  EventLayoutResult,
  RoadReport,
  ZoneRecipeDef,
} from './types';

const MARGIN_M = 1.5;
/** 分区之间的横向净距（同时是次要道路宽度）。 */
const X_GUTTER_M = 2.0;
/** 行间净距（次要道路）。 */
const ROW_GUTTER_M = 3.0;
/** 主道路（入口纵向动线）宽度。 */
const SPINE_WIDTH_M = 4.0;

export interface BuildEventLayoutInput {
  /** 现场地：边界已定，可有既有分区 / 设施（作为障碍与复用对象）。 */
  plan: SitePlanData;
  /** 用户原话：用于识别活动类型与条件关键词。 */
  text: string;
  /** 覆盖配方参数默认值（人数、桌数……）；未给的键取 `designDefault`。 */
  params?: Record<string, number>;
  /** 用户明确排除的分区键（活动内 `key`）。 */
  excludedZones?: string[];
  /** 正面朝向（数学角，度）。默认 270 = 朝场地内侧下方的主道路。 */
  frontDeg?: number;
}

function hashUuid(input: string): string {
  let hash = 2166136261;
  const words: string[] = [];
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619) >>> 0;
    hash = Math.imul(hash ^ (round + 1), 16777619) >>> 0;
    words.push(hash.toString(16).padStart(8, '0'));
  }
  const hex = words.join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function rectRing(x: number, y: number, width: number, depth: number): PlanPoint[] {
  return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + depth }, { x, y: y + depth }];
}

function zoneArea(
  recipe: ZoneRecipeDef,
  params: Record<string, number>,
  availableM2: number,
): number {
  const budget = recipe.area;
  const scope = {
    params: { ...params },
    area: { zone: availableM2, core: availableM2, net: availableM2 },
    counts: {} as Record<string, number>,
  };
  let need = budget?.minM2 ?? 40;
  if (recipe.unit?.count && budget?.m2PerUnit) {
    const n = tryEvaluateQuantity(recipe.unit.count, scope);
    if (n.ok) need = Math.max(need, n.value * budget.m2PerUnit);
  }
  const headcount = params.headcount ?? params.totalAttendees;
  if (budget?.m2PerPerson && typeof headcount === 'number') {
    need = Math.max(need, headcount * budget.m2PerPerson);
  }
  // 份额不再主导尺寸：真正的依据是「件数 × 每单元占地 / 每人占地」+ 组合包络。
  if (budget?.maxShare) need = Math.min(need, availableM2 * budget.maxShare);
  return Math.max(budget?.minM2 ?? 20, need);
}

interface ZoneSlot {
  requirement: ActivityZoneRequirement;
  recipe: ZoneRecipeDef;
  area: number;
  minWidthM: number;
  /** 组合包络决定的深度下限：行深不得低于它，否则舞台这类件放不进分区。 */
  minDepthM: number;
}

interface ShelfPlan {
  requirement: ActivityZoneRequirement;
  recipe: ZoneRecipeDef;
  width: number;
  depth: number;
  x: number;
  y: number;
  row: number;
  /** 这一区的正面方向（数学角，度）：舞台朝观众、观众朝舞台，其余朝主入口。 */
  frontDeg: number;
}

/**
 * 分带排布：先按「各分区最小宽度」决定分几行，再把剩余深度按需求分给各行
 * （有舞台的行必须够深，其余行可以浅）。行内按面积切宽，宽度和落在可用宽内。
 * 这样宽的高件（舞台）拿到足够宽与足够深，窄件也不会因为行尾留白就被挤到下一行。
 */
function packBands(
  zones: ZoneSlot[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  startY: number,
  frontDeg: number,
  rowOffset = 0,
): { packed: ShelfPlan[]; overflow: string[] } {
  const usableWidth = bounds.maxX - bounds.minX - MARGIN_M * 2;
  const usableDepth = bounds.maxY - MARGIN_M - startY;
  const packed: ShelfPlan[] = [];
  const overflow: string[] = [];
  if (zones.length === 0 || usableWidth <= 0 || usableDepth <= 0) return { packed, overflow };

  const totalArea = zones.reduce((sum, zone) => sum + zone.area, 0);
  // 行数上限只受「每行至少 5 m 深」约束：具体深度按行里最深的件分配，不再一刀切。
  const maxRows = Math.max(1, Math.floor((usableDepth + ROW_GUTTER_M) / (5 + ROW_GUTTER_M)));

  // 1）分带：大区先占行；只按「最小宽度 + 行内间隔」约束，面积交给后续切宽处理。
  // 单行宽度不超过可用宽的 75%：剩下的留给横向通道，避免把 6 个分区硬塞成一条
  // 「每个都只有 6 m 宽」的窄条——那样舞台放不下台口，观众区也排不满。
  const bandWidthLimit = usableWidth * 0.75;
  const sorted = [...zones].sort((a, b) => b.area - a.area);
  const bands: { zones: ZoneSlot[] }[] = [];
  for (const zone of sorted) {
    const band = bands[bands.length - 1];
    const usedWidth = band ? band.zones.reduce((sum, item) => sum + item.minWidthM, 0) + band.zones.length * X_GUTTER_M : 0;
    if (!band || usedWidth + zone.minWidthM > bandWidthLimit) bands.push({ zones: [zone] });
    else band.zones.push(zone);
  }
  if (bands.length > maxRows) {
    overflow.push(`${zones.length} 个分区按最小宽度需要 ${bands.length} 行，场地只能容 ${maxRows} 行`);
    bands.splice(maxRows);
  }

  // 2）行深：先满足每行的包络下限，剩余深度按行内面积均分；单行不吞满整块地。
  const needDepths = bands.map((band) => Math.max(...band.zones.map((zone) => zone.minDepthM), 4));
  let rowDepths: number[];
  if (bands.length === 1) {
    rowDepths = [Math.min(usableDepth, Math.max(needDepths[0]!, totalArea / usableWidth))];
  } else {
    const available = usableDepth - (bands.length - 1) * ROW_GUTTER_M;
    const slack = available - needDepths.reduce((sum, depth) => sum + depth, 0);
    if (slack < 0) {
      overflow.push(`各行最小深度合计超出场地深度 ${(-slack).toFixed(1)} m`);
      rowDepths = needDepths.map((depth) => Math.max(4, depth + slack / bands.length));
    } else {
      const bandAreas = bands.map((band) => band.zones.reduce((sum, zone) => sum + zone.area, 0));
      const totalBandArea = bandAreas.reduce((sum, area) => sum + area, 0) || 1;
      rowDepths = needDepths.map((depth, index) => depth + slack * (bandAreas[index]! / totalBandArea));
    }
  }

  // 3）行内切宽 + 落位。
  let y = startY;
  bands.forEach((band, bandIndex) => {
    const depth = rowDepths[bandIndex]!;
    const bandArea = band.zones.reduce((sum, zone) => sum + zone.area, 0);
    const bandUsable = usableWidth - (band.zones.length - 1) * X_GUTTER_M;
    // 宽度 = 「最小宽」+ 按面积分「剩余宽」：小分区不会被按面积比例压到最小宽以下，
    // 大分区仍然拿到更多宽度。
    const minWidthSum = band.zones.reduce((sum, zone) => sum + zone.minWidthM, 0);
    const leftover = bandUsable - minWidthSum;
    const widths = minWidthSum > bandUsable
      ? band.zones.map((zone) => zone.minWidthM * (bandUsable / minWidthSum))
      : band.zones.map((zone) => zone.minWidthM + (bandArea > 0 ? leftover * (zone.area / bandArea) : leftover / band.zones.length));
    // 一行只有一个分区时别把整行宽度都给它：宽度按面积/行深算，多的留作通道。
    if (band.zones.length === 1) {
      const only = band.zones[0]!;
      widths[0] = Math.min(widths[0]!, Math.max(only.minWidthM, only.area / Math.max(1, depth) * 1.2));
    }
    let cursorX = bounds.minX + MARGIN_M;
    band.zones.forEach((zone, index) => {
      const width = widths[index]!;
      if (width < zone.minWidthM - 1e-6) {
        overflow.push(`${zone.requirement.key} 行内宽度不足（需 ${zone.minWidthM.toFixed(1)} m，实得 ${width.toFixed(1)} m）`);
        return;
      }
      packed.push({
        requirement: zone.requirement, recipe: zone.recipe,
        width, depth: Math.min(depth, bounds.maxY - MARGIN_M - y),
        x: cursorX, y, row: bandIndex + rowOffset, frontDeg,
      });
      cursorX += width + X_GUTTER_M;
    });
    y += depth + ROW_GUTTER_M;
  });
  return { packed, overflow };
}

function zoneLevelId(plan: SitePlanData): string | undefined {
  return plan.levels?.length === 1 ? plan.levels[0]?.id : undefined;
}

export function buildEventLayout(input: BuildEventLayoutInput): EventLayoutResult {
  const { plan, text } = input;
  const activity: ActivityRecipeDef | null = matchActivity(builtinRegistry, text);
  const report: EventLayoutReport = {
    activityId: activity?.id ?? null,
    activityVersion: activity?.version ?? null,
    zones: [], roads: [], crossings: [], assumptions: [], gaps: [], excluded: [],
    capacity: { target: null, actual: 0 },
  };
  if (!activity) {
    report.gaps.push('没有识别出活动类型：请说明活动（如「grok bot meetup 120 人」）');
    return { plan, rules: {}, report };
  }

  const defaults = Object.fromEntries(activity.params.map((param) => [param.key, param.designDefault]));
  const params = { ...defaults, ...(input.params ?? {}) };
  const userParams = Object.keys(input.params ?? {});
  report.assumptions.push(
    userParams.length ? `人为给定参数：${userParams.map((key) => `${key}=${params[key]}`).join('、')}` : '参数全部取配方设计默认值',
  );
  const headcount = params.headcount ?? params.totalAttendees;
  if (typeof headcount === 'number') report.capacity.target = headcount;

  const boundary = plan.boundary;
  const buildings = plan.buildings ?? [];
  const buildingRings = buildings.map((building) => building.points);
  const bounds = ringBounds(boundary);
  if (!bounds) {
    report.gaps.push('场地边界缺失，无法布置');
    return { plan, rules: {}, report };
  }
  const availableM2 = Math.abs(ringArea(boundary));
  // 2026-12-05 翻案：正面默认朝主入口（y 减小的方向 = 数学角 270°）。
  // 之前统一给 90°，观众被排到舞台侧面、且背框与台口撞到同一侧，一处都不像活动。
  const entranceFront = input.frontDeg ?? 270;
  report.assumptions.push(
    `舞台朝观众（${input.frontDeg ?? 270}°）、观众朝舞台（90°）；其余分区朝主入口（${entranceFront}°）`,
  );

  const plannedKeys = new Set(plannedZoneKeys(activity, text, params));
  const excludedKeys = new Set(input.excludedZones ?? []);
  const included = activity.zones.filter((requirement) => {
    if (!plannedKeys.has(requirement.key)) {
      report.excluded.push(`${requirement.key}（条件未满足，未生成）`);
      return false;
    }
    if (excludedKeys.has(requirement.key)) {
      report.excluded.push(`${requirement.key}（用户排除）`);
      return false;
    }
    if (!builtinRegistry.zones.get(requirement.recipe)) {
      report.gaps.push(`${requirement.key} 引用的配方 ${requirement.recipe} 不存在`);
      return false;
    }
    return true;
  });
  // 只按需求算面积：分区尺寸 = max(需求面积, 组合包络 + 内缩 + 余量)。
  const areaPool = availableM2 * 0.85;
  void areaPool;
  const candidates: ZoneSlot[] = [];
  for (const requirement of included) {
    const recipe = builtinRegistry.zones.get(requirement.recipe)!;
    const count = typeof requirement.count === 'number'
      ? requirement.count
      : requirement.count ? Math.max(1, Math.round(params[requirement.count.param] ?? 1)) : 1;
    const catalog = resolveCatalogRoles(rolesForRecipe(builtinRegistry, recipe));
    const envelope = recipeEnvelope(recipe, builtinRegistry, catalog);
    const inset = recipe.layout.insetM;
    // 沿边组件（背框、靠后沿的发电机/长凳）不算进包络，但分区深度必须给它们留位置，
    // 否则台面居中后背后的空间不够，背框会被逐个跳过（2026-12-05 实测整排丢失）。
    const edgeDepth = Math.max(
      0,
      ...(recipe.components ?? [])
        .filter((part) => part.placement === 'back-edge' || part.placement === 'front-edge')
        .map((part) => {
          const entry = catalog.get(part.role);
          return entry && 'ref' in entry ? entry.depth : 0;
        }),
    );
    for (let index = 1; index <= Math.max(1, count); index++) {
      const demand = zoneArea(recipe, params, availableM2) / Math.max(1, count);
      const minW = Math.max(recipe.minSideM ?? 6, envelope.width + inset * 2 + 1.5);
      const minD = Math.max(recipe.minSideM ?? 6, envelope.depth + inset * 2 + 1.5 + edgeDepth);
      candidates.push({
        requirement: index === 1 ? requirement : { ...requirement, key: `${requirement.key}-${index}` },
        recipe,
        area: Math.max(demand, minW * minD),
        minWidthM: minW,
        minDepthM: minD,
      });
    }
  }

  const spineY = bounds.minY + MARGIN_M + SPINE_WIDTH_M / 2;
  const packed: ShelfPlan[] = [];
  const overflow: string[] = [];
  const startY = bounds.minY + MARGIN_M + SPINE_WIDTH_M + 0.5;
  const usableWidth = bounds.maxX - bounds.minX - MARGIN_M * 2;

  // 2026-12-05 面对面（用户「这不对吧，要改正」）：
  // 舞台与观众不再并排在同一行，而是居中成一条竖带——舞台在最里，观众紧贴台口，
  // 两侧各留一条竖带放展位 / 签到 / 后勤 / 合影。场地够不够由实际几何说话，放不下记缺口。
  const stageSlot = candidates.find((slot) => slot.recipe.semantic === 'stage');
  const audienceSlots = candidates.filter((slot) => slot.recipe.semantic === 'audience');
  const restSlots = candidates.filter((slot) => slot !== stageSlot && !audienceSlots.includes(slot));

  if (stageSlot) {
    // 中央带：宽度取舞台需求，但不超过可用宽 55%（两侧要留出摆放带）。
    const pairWidth = Math.min(
      Math.max(1, usableWidth * 0.55),
      Math.max(stageSlot.minWidthM, ...audienceSlots.map((slot) => slot.minWidthM)),
    );
    const pairX = bounds.minX + MARGIN_M + (usableWidth - pairWidth) / 2;
    const pairStart = startY;
    const pairEnd = bounds.maxY - MARGIN_M;
    const sideWidth = (usableWidth - pairWidth - X_GUTTER_M * 2) / 2;

    let cursor = pairStart;
    // 观众先排（靠入口），舞台在其后：舞台正面 = 270° 朝入口，正好迎着观众。
    for (const audience of audienceSlots) {
      const wanted = Math.max(audience.minDepthM, audience.area / Math.max(1, pairWidth) * 1.1);
      const room = pairEnd - cursor - stageSlot.minDepthM - ROW_GUTTER_M;
      if (room <= 0) {
        overflow.push(`${audience.requirement.key} 面对面排布深度不足，未放置`);
        continue;
      }
      // 观众席是主体验：剩余深度全给它（椅子按净面积极限排），不按面积预算截断。
      const depth = Math.max(audience.minDepthM, Math.min(room, Math.max(wanted, room)));
      packed.push({
        requirement: audience.requirement, recipe: audience.recipe,
        width: pairWidth, depth, x: pairX, y: cursor, row: 0, frontDeg: 90,
      });
      cursor += depth + ROW_GUTTER_M;
    }
    const stageRoom = pairEnd - cursor;
    if (stageRoom < stageSlot.minDepthM - 1e-6) {
      overflow.push(`舞台 面对面排布深度不足（需 ${stageSlot.minDepthM.toFixed(1)} m，剩 ${stageRoom.toFixed(1)} m）`);
    } else {
      const depth = Math.min(stageSlot.minDepthM, stageRoom);
      packed.push({
        requirement: stageSlot.requirement, recipe: stageSlot.recipe,
        width: pairWidth, depth, x: pairX, y: cursor, row: 0, frontDeg: 270,
      });
    }

    // 两侧竖带：按面积大小轮流分配，每条带各排各的；宽度不足的区记缺口。
    if (restSlots.length && sideWidth >= 4) {
      const sides: ZoneSlot[][] = [[], []];
      [...restSlots].sort((a, b) => b.area - a.area).forEach((slot, index) => {
        sides[index % 2]!.push(slot);
      });
      sides.forEach((group, sideIndex) => {
        if (!group.length) return;
        const left = sideIndex === 0;
        const sideBounds = {
          minX: left ? bounds.minX + MARGIN_M : pairX + pairWidth + X_GUTTER_M,
          maxX: left ? pairX - X_GUTTER_M : bounds.maxX - MARGIN_M,
          minY: bounds.minY,
          maxY: bounds.maxY,
        };
        const column = packBands(group, sideBounds, startY, entranceFront, 1);
        packed.push(...column.packed);
        overflow.push(...column.overflow);
      });
    } else if (restSlots.length) {
      // 两侧太窄：退回把其余分区排在整块地上，如实记「没有侧带」。
      const fallback = packBands(restSlots, bounds, startY, entranceFront, 1);
      packed.push(...fallback.packed);
      overflow.push(...fallback.overflow);
      report.gaps.push(`场地宽 ${usableWidth.toFixed(1)} m 不足以在舞台两侧各留一条摆放带，其余分区按整块地排`);
    }
  } else {
    const all = packBands(candidates, bounds, startY, entranceFront);
    packed.push(...all.packed);
    overflow.push(...all.overflow);
  }
  report.gaps.push(...overflow);

  const levelId = zoneLevelId(plan);
  const zones: PlanZone[] = [];
  const rules: EventLayoutResult['rules'] = {};
  let workingPlan: SitePlanData = plan;
  const placed: ShelfPlan[] = [];

  for (const item of packed) {
    const polygon = rectRing(item.x, item.y, item.width, item.depth);
    if (!polygon.every((point) => planPointInRing(point, boundary))) {
      report.gaps.push(`${item.requirement.key} 矩形越出场地边界，未放置`);
      continue;
    }
    // 建筑足迹 = 室内禁区（契约 plan.buildings）：分区不得压楼，压楼就整区不落并记账。
    const crashedBuildings = buildings.filter((building) => planRingsOverlap(polygon, building.points));
    if (crashedBuildings.length) {
      report.gaps.push(
        `${item.requirement.key} 压到建筑「${crashedBuildings.map((building) => building.name ?? building.id).join('、')}」，未放置`,
      );
      continue;
    }
    const zoneId = hashUuid(`${activity.id}:${item.requirement.key}`);
    const zone: PlanZone = {
      id: zoneId,
      semantic: item.recipe.semantic,
      name: item.requirement.label ?? item.recipe.label,
      polygon,
      event: activity.label,
      environment: 'outdoor',
      purpose: item.recipe.purpose,
      geometrySource: 'map-unverified',
      notes: `配方 ${item.recipe.id}`,
      ...(levelId ? { levelId } : {}),
    };
    const link: RecipeRuleLink = {
      activityId: activity.id,
      recipeId: item.recipe.id,
      frontDeg: item.frontDeg,
      binding: {
        id: `${activity.id}:${item.requirement.key}`, version: 1, params: { ...params }, seed: 0,
      },
    };
    const filled = computeRecipeZoneLayout(
      { ...workingPlan, zones: [...workingPlan.zones, zone] },
      zoneId, polygon, link,
      { obstacles: buildingRings },
    );
    if (!filled.rule) {
      report.gaps.push(`${zone.name} 没有落下任何设施：${filled.gaps.join('；') || '无可用件'}`);
    } else {
      rules[zoneId] = filled.rule;
    }
    workingPlan = filled.plan;
    zones.push(zone);
    placed.push(item);
    report.zones.push({
      zoneId, zoneName: zone.name, recipeId: item.recipe.id, recipeVersion: item.recipe.version,
      shape: item.recipe.shape, target: typeof headcount === 'number' ? headcount : null,
      actual: filled.stats.count, capacityLabel: item.recipe.label,
      unitCount: Object.keys(filled.rule?.managed ?? {}).length,
      components: [], areaM2: item.width * item.depth,
      coreAreaM2: item.width * item.depth, netAreaM2: item.width * item.depth,
      pavedM2: 0, access: 'connected',
      completion: filled.rule ? 'partial' : 'incomplete',
      gaps: filled.gaps,
    });
  }

  // 道路：主入口动线必经；竖带布局下补两条纵向通道（中央带与两侧带之间），
  // 不再按「行」画横贯线——面对面只有一条中轴，横线会直接穿过舞台。
  const routes: PlanRoute[] = [];
  const roadReports: RoadReport[] = [];
  const rows = placed.length ? Math.max(...placed.map((item) => item.row)) + 1 : 0;
  if (rows > 0) {
    const main: PlanRoute = {
      id: hashUuid(`${activity.id}:road:main`),
      name: '主入口动线',
      kind: 'pedestrian',
      carrier: 'walk',
      widthM: SPINE_WIDTH_M,
      oneWay: false,
      notes: '',
      points: [
        { x: bounds.minX + MARGIN_M, y: spineY },
        { x: bounds.maxX - MARGIN_M, y: spineY },
      ],
      ...(levelId ? { levelId } : {}),
    };
    routes.push(main);
    roadReports.push({
      routeId: main.id, name: main.name, kind: 'pedestrian', carrier: 'walk',
      widthM: SPINE_WIDTH_M, lengthM: bounds.maxX - bounds.minX - MARGIN_M * 2,
      areaM2: (bounds.maxX - bounds.minX - MARGIN_M * 2) * SPINE_WIDTH_M,
    });
  }
  if (stageSlot) {
    const central = placed.filter((item) => item.row === 0);
    if (central.length) {
      const centralX = Math.min(...central.map((item) => item.x));
      const centralRight = Math.max(...central.map((item) => item.x + item.width));
      const centralTop = Math.min(...central.map((item) => item.y));
      const centralBottom = Math.max(...central.map((item) => item.y + item.depth));
      for (const [side, x] of [['西', centralX - X_GUTTER_M / 2], ['东', centralRight + X_GUTTER_M / 2]] as const) {
        if (x < bounds.minX + MARGIN_M || x > bounds.maxX - MARGIN_M) continue;
        const route: PlanRoute = {
          id: hashUuid(`${activity.id}:road:side-${side}`),
          name: `${side}侧观演通道`,
          kind: 'pedestrian',
          carrier: 'walk',
          widthM: X_GUTTER_M,
          oneWay: false,
          notes: '',
          points: [
            { x, y: centralTop },
            { x, y: Math.max(centralTop, Math.min(centralBottom, bounds.maxY - MARGIN_M)) },
          ],
          ...(levelId ? { levelId } : {}),
        };
        routes.push(route);
        roadReports.push({
          routeId: route.id, name: route.name, kind: 'pedestrian', carrier: 'walk',
          widthM: X_GUTTER_M, lengthM: Math.max(0, Math.min(centralBottom, bounds.maxY - MARGIN_M) - centralTop),
          areaM2: X_GUTTER_M * Math.max(0, Math.min(centralBottom, bounds.maxY - MARGIN_M) - centralTop),
        });
      }
    }
  } else {
    for (let row = 1; row < rows; row++) {
    const rowTop = Math.max(...placed.filter((item) => item.row === row - 1).map((item) => item.y + item.depth));
    const nextBottom = Math.min(...placed.filter((item) => item.row === row).map((item) => item.y));
    if (!Number.isFinite(rowTop) || !Number.isFinite(nextBottom) || nextBottom <= rowTop) continue;
    const y = (rowTop + nextBottom) / 2;
    const gap = nextBottom - rowTop;
    const rowWidth = Math.min(ROW_GUTTER_M, gap);
    const route: PlanRoute = {
      id: hashUuid(`${activity.id}:road:row-${row}`),
      name: `第 ${row} 行内部通道`,
      kind: 'pedestrian',
      carrier: 'walk',
      widthM: rowWidth,
      oneWay: false,
      notes: '',
      points: [
        { x: bounds.minX + MARGIN_M, y },
        { x: bounds.maxX - MARGIN_M, y },
      ],
      ...(levelId ? { levelId } : {}),
    };
    routes.push(route);
    roadReports.push({
      routeId: route.id, name: route.name, kind: 'pedestrian', carrier: 'walk',
      widthM: rowWidth, lengthM: bounds.maxX - bounds.minX - MARGIN_M * 2,
      areaM2: (bounds.maxX - bounds.minX - MARGIN_M * 2) * rowWidth,
    });
  }
  }
  report.roads = roadReports;

  const facilities = workingPlan.facilities;
  report.capacity.actual = facilities.length;
  report.gaps.push(...(activity.roads.some((road) => road.needsEvidence) ? ['车辆入口等缺少现场依据的道路未生成'] : []));

  return {
    plan: { ...workingPlan, zones: [...plan.zones, ...zones], routes: [...plan.routes, ...routes] },
    rules,
    report,
  };
}
