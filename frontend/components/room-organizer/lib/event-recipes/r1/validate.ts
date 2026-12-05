/**
 * 配方定义校验（注册即校验，不合格不许注册）。
 *
 * 口径（规格真源 §5 / §12「非法配方与不可控资源」）：校验拒绝要**结构化说清哪一条不合格**，
 * 不能只在生成阶段才炸，也不能把「缺件」当成「校验失败」——
 * 缺件是 `warning`（记入缺口），引用不存在的角色 / 组合 / 参数才是 `error`。
 */

import { ROLE_CATALOG, ROLE_MISSING } from './catalog-roles';
import { evaluateQuantity, probeScope, tryEvaluateQuantity, type FormulaScope } from './formulas';
import type {
  ActivityRecipeDef,
  CompositionDef,
  QuantityExpr,
  ZoneRecipeDef,
} from '../types';

export type ValidationCode =
  | 'empty-id'
  | 'bad-id'
  | 'bad-version'
  | 'duplicate-id'
  | 'unknown-role'
  | 'missing-role-catalog'
  | 'unknown-composition'
  | 'unknown-zone'
  | 'bad-formula'
  | 'bad-share'
  | 'bad-param'
  | 'bad-area'
  | 'bad-capacity'
  | 'bad-access'
  | 'bad-road'
  | 'bad-part-slot'
  | 'bad-condition'
  | 'bad-reference';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: ValidationCode;
  /** 出问题的对象（分区 / 组合 / 活动的 id）。 */
  target: string;
  message: string;
}

export interface Definitions {
  zones: readonly ZoneRecipeDef[];
  compositions: readonly CompositionDef[];
  activities: readonly ActivityRecipeDef[];
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

const SHAPES = ['facility', 'display', 'activity-surface', 'passage', 'keep-clear', 'site-dependent'] as const;
const CATEGORIES = ['entry', 'visitor', 'commercial', 'backstage', 'logistics', 'traffic', 'emergency', 'content', 'ground'] as const;
const REQUIREMENTS = ['required', 'conditional', 'optional'] as const;
const ZONE_ROLES = ['entry', 'core', 'support', 'backstage', 'logistics', 'traffic', 'emergency'] as const;
const STRATEGIES = ['units-grid', 'rows', 'single', 'perimeter', 'scatter', 'none'] as const;
const ROAD_KINDS = ['pedestrian', 'vehicle', 'service'] as const;
const ROAD_CARRIERS = ['walk', 'trolley', 'vehicle', 'mixed'] as const;
const ROAD_ROLES = ['main', 'secondary', 'service', 'access'] as const;
const ROAD_GEOMETRIES = ['entrance-spine', 'cross', 'service-edge', 'connector'] as const;
const GROUND_KINDS = ['original', 'modules'] as const;
const PARAM_UNITS = ['person', 'm2', 'm', 'count', 'ratio'] as const;

const ID_PATTERN = /^[a-z][a-z0-9-]{1,47}$/;

function issue(severity: ValidationIssue['severity'], code: ValidationCode, target: string, message: string): ValidationIssue {
  return { severity, code, target, message };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 角色登记状态：已登记（有目录或已知缺件）才算认得。 */
function knownRole(role: string): 'catalog' | 'missing' | 'unknown' {
  if (ROLE_CATALOG[role]) return 'catalog';
  if (ROLE_MISSING[role]) return 'missing';
  return 'unknown';
}

/** 一个分区「把参数与件数都按设计默认填好」的作用域，用于静态求值公式。 */
function zoneScope(zone: ZoneRecipeDef): FormulaScope {
  const params = Object.fromEntries(zone.params.map((param) => [param.key, param.designDefault]));
  const base = probeScope(params);
  return { ...base, counts: { units: 1 } };
}

function checkFormula(
  expr: QuantityExpr,
  scope: FormulaScope,
  target: string,
  where: string,
  push: (issue: ValidationIssue) => void,
): void {
  // 结构自检：先用探针跑一遍，能直接抓出深度 / 节点 / 未知参数。
  const probe = tryEvaluateQuantity(expr, { ...scope, counts: { ...scope.counts, units: 1 } });
  if (!probe.ok) {
    push(issue('error', 'bad-formula', target, `${where} 公式不可求值：${probe.message}`));
    return;
  }
  // 真值自检：参数取设计默认，件数取 1，看结果是否仍在界内。
  try {
    evaluateQuantity(expr, scope);
  } catch (error) {
    push(issue('error', 'bad-formula', target, `${where} 公式越界：${(error as Error).message}`));
  }
}

export function validateComposition(
  composition: CompositionDef,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (item: ValidationIssue) => issues.push(item);

  if (!composition.id) push(issue('error', 'empty-id', '(组合)', '组合缺少 id'));
  else if (!ID_PATTERN.test(composition.id)) push(issue('error', 'bad-id', composition.id, '组合 id 必须是 kebab-case'));
  if (!Number.isInteger(composition.version) || composition.version < 1) {
    push(issue('error', 'bad-version', composition.id, '组合 version 必须是 ≥1 的整数'));
  }
  if (!composition.parts.length) push(issue('error', 'bad-formula', composition.id, '组合没有任何零件'));

  const slots = new Set<string>();
  for (const part of composition.parts) {
    if (!part.slot) push(issue('error', 'bad-part-slot', composition.id, '零件缺少槽名'));
    else if (slots.has(part.slot)) push(issue('error', 'bad-part-slot', composition.id, `槽名 ${part.slot} 重复`));
    else slots.add(part.slot);
    if (!isFiniteNumber(part.dx) || !isFiniteNumber(part.dy) || !isFiniteNumber(part.rotationDeg)) {
      push(issue('error', 'bad-formula', composition.id, `零件 ${part.slot} 的局部坐标不是有限数`));
    }
    const presence = knownRole(part.role);
    if (presence === 'unknown') push(issue('error', 'unknown-role', composition.id, `零件 ${part.slot} 引用了未登记的角色 ${part.role}`));
    if (presence === 'missing') {
      push(issue(part.required ? 'warning' : 'warning', 'missing-role-catalog', composition.id, `零件 ${part.slot} 的角色 ${part.role} 在目录里缺件`));
    }
  }
  if (!isFiniteNumber(composition.capacity) || composition.capacity < 0) {
    push(issue('error', 'bad-capacity', composition.id, '组合容量必须是非负数'));
  }
  return issues;
}

export function validateZoneRecipe(zone: ZoneRecipeDef, compositions: readonly CompositionDef[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (item: ValidationIssue) => issues.push(item);
  const compositionIds = new Set(compositions.map((item) => item.id));

  if (!zone.id) push(issue('error', 'empty-id', '(分区配方)', '分区配方缺少 id'));
  else if (!ID_PATTERN.test(zone.id)) push(issue('error', 'bad-id', zone.id, '分区 id 必须是 kebab-case'));
  if (!Number.isInteger(zone.version) || zone.version < 1) push(issue('error', 'bad-version', zone.id, 'version 必须是 ≥1 的整数'));
  if (!zone.label) push(issue('error', 'empty-id', zone.id, '分区缺少中文名'));
  if (!(CATEGORIES as readonly string[]).includes(zone.category)) push(issue('error', 'bad-id', zone.id, `未知分类 ${zone.category}`));
  if (!(SHAPES as readonly string[]).includes(zone.shape)) push(issue('error', 'bad-id', zone.id, `未知分区形态 ${zone.shape}`));
  if (!(STRATEGIES as readonly string[]).includes(zone.layout.strategy)) push(issue('error', 'bad-id', zone.id, `未知布局策略 ${zone.layout.strategy}`));
  if (!(zone.layout.insetM >= 0)) push(issue('error', 'bad-area', zone.id, '内缩必须 ≥0'));

  if (!isFiniteNumber(zone.minSideM) || zone.minSideM <= 0) push(issue('error', 'bad-area', zone.id, '最小边长必须为正数'));
  if (!isFiniteNumber(zone.area.minM2) || zone.area.minM2 <= 0) push(issue('error', 'bad-area', zone.id, '最小占地必须为正数'));
  if (zone.area.m2PerUnit !== undefined && !(zone.area.m2PerUnit > 0)) push(issue('error', 'bad-area', zone.id, '每单元占地必须为正数'));
  if (zone.area.maxShare !== undefined && !(zone.area.maxShare > 0 && zone.area.maxShare <= 1)) {
    push(issue('error', 'bad-area', zone.id, '面积上限份额必须在 (0,1]'));
  }

  const paramKeys = new Set<string>();
  for (const param of zone.params) {
    if (paramKeys.has(param.key)) push(issue('error', 'bad-param', zone.id, `参数 ${param.key} 重复`));
    paramKeys.add(param.key);
    if (!(PARAM_UNITS as readonly string[]).includes(param.unit)) push(issue('error', 'bad-param', zone.id, `参数 ${param.key} 单位未知`));
    if (!isFiniteNumber(param.min) || !isFiniteNumber(param.max) || !isFiniteNumber(param.designDefault)) {
      push(issue('error', 'bad-param', zone.id, `参数 ${param.key} 数值不是有限数`));
      continue;
    }
    if (param.min > param.max) push(issue('error', 'bad-param', zone.id, `参数 ${param.key} 下限大于上限`));
    if (param.designDefault < param.min || param.designDefault > param.max) {
      push(issue('error', 'bad-param', zone.id, `参数 ${param.key} 设计默认值不在区间内`));
    }
    if (param.min < 0) push(issue('error', 'bad-param', zone.id, `参数 ${param.key} 下限不得为负`));
    if (!param.basis) push(issue('warning', 'bad-param', zone.id, `参数 ${param.key} 没写依据`));
  }

  const scope = zoneScope(zone);

  if (zone.unit) {
    if (!compositionIds.has(zone.unit.composition)) {
      push(issue('error', 'unknown-composition', zone.id, `单元组合 ${zone.unit.composition} 未注册`));
    }
    for (const [name, variant] of Object.entries(zone.unit.variants ?? {})) {
      if (!compositionIds.has(variant.composition)) {
        push(issue('error', 'unknown-composition', zone.id, `变体 ${name} 的组合 ${variant.composition} 未注册`));
      }
      if (!variant.label) push(issue('error', 'bad-formula', zone.id, `变体 ${name} 缺少中文名`));
    }
    const [gapMin, gapMax] = zone.unit.gapM;
    if (!isFiniteNumber(gapMin) || !isFiniteNumber(gapMax) || gapMin < 0 || gapMax < gapMin) {
      push(issue('error', 'bad-area', zone.id, '单元间距区间不合法'));
    }
    if (zone.unit.aisles) {
      const { centerWidthM, crossWidthM } = zone.unit.aisles;
      for (const [name, width] of Object.entries({ centerWidthM, crossWidthM })) {
        if (width !== undefined && !(width > 0)) push(issue('error', 'bad-area', zone.id, `${name} 必须为正数`));
      }
    }
    if (zone.unit.count !== undefined) checkFormula(zone.unit.count, scope, zone.id, 'unit.count', push);
    if (zone.area.m2PerUnit === undefined && zone.unit.count === undefined) {
      push(issue('warning', 'bad-area', zone.id, '单元既没给每单元占地也没给数量：只能按面积排满，不能算目标件数'));
    }
  }

  for (const component of zone.components ?? []) {
    const presence = knownRole(component.role);
    if (presence === 'unknown') push(issue('error', 'unknown-role', zone.id, `组件角色 ${component.role} 未登记`));
    if (presence === 'missing') {
      push(issue(component.required ? 'warning' : 'warning', 'missing-role-catalog', zone.id, `组件 ${component.role} 在目录里缺件`));
    }
    checkFormula(component.count, scope, zone.id, `component ${component.role} count`, push);
  }

  if (zone.shape === 'activity-surface') {
    if (!zone.surface || !(zone.surface.m2PerPerson > 0)) {
      push(issue('error', 'bad-area', zone.id, '活动面分区必须给人均面积'));
    }
  }
  if (zone.surface && !(zone.surface.m2PerPerson > 0)) push(issue('error', 'bad-area', zone.id, '人均面积必须为正数'));

  if (zone.ground) {
    if (!(GROUND_KINDS as readonly string[]).includes(zone.ground.kind)) push(issue('error', 'bad-area', zone.id, '地面处理类型未知'));
    if (zone.ground.kind === 'modules') {
      if (!zone.ground.role) push(issue('error', 'unknown-role', zone.id, '模块铺装必须指定角色'));
      else {
        const presence = knownRole(zone.ground.role);
        if (presence === 'unknown') push(issue('error', 'unknown-role', zone.id, `铺装角色 ${zone.ground.role} 未登记`));
        if (presence === 'missing') push(issue('warning', 'missing-role-catalog', zone.id, `铺装角色 ${zone.ground.role} 在目录里缺件`));
      }
    }
  }

  if (!('front' === zone.access.sides || 'front-back' === zone.access.sides)) {
    push(issue('error', 'bad-access', zone.id, `未知接路侧 ${zone.access.sides}`));
  }
  if (!(zone.access.minClearM > 0)) push(issue('error', 'bad-access', zone.id, '接口净宽必须为正数'));

  const capacity = zone.capacity as { kind?: string; role?: string };
  if (!capacity.kind) push(issue('error', 'bad-capacity', zone.id, '分区缺少容量口径'));
  else if (capacity.kind === 'count') {
    if (!capacity.role) push(issue('error', 'bad-capacity', zone.id, '按件数计容量必须指定角色'));
    else if (knownRole(capacity.role) === 'unknown') push(issue('error', 'bad-capacity', zone.id, `容量引用的角色 ${capacity.role} 未登记`));
  }

  return issues;
}

export function validateActivity(
  activity: ActivityRecipeDef,
  zones: readonly ZoneRecipeDef[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (item: ValidationIssue) => issues.push(item);
  const zoneIds = new Set(zones.map((zone) => zone.id));
  const activityParamKeys = new Set(activity.params.map((param) => param.key));

  if (!activity.id) push(issue('error', 'empty-id', '(活动)', '活动配方缺少 id'));
  else if (!ID_PATTERN.test(activity.id)) push(issue('error', 'bad-id', activity.id, '活动 id 必须是 kebab-case'));
  if (!Number.isInteger(activity.version) || activity.version < 1) push(issue('error', 'bad-version', activity.id, 'version 必须是 ≥1 的整数'));
  if (!activity.label) push(issue('error', 'empty-id', activity.id, '活动缺少中文名'));
  if (!activity.match.length) push(issue('error', 'bad-id', activity.id, '活动没有任何识别说法'));

  for (const param of activity.params) {
    if (!isFiniteNumber(param.min) || !isFiniteNumber(param.max) || !isFiniteNumber(param.designDefault)) {
      push(issue('error', 'bad-param', activity.id, `参数 ${param.key} 数值不是有限数`));
      continue;
    }
    if (param.min > param.max) push(issue('error', 'bad-param', activity.id, `参数 ${param.key} 下限大于上限`));
    if (param.designDefault < param.min || param.designDefault > param.max) {
      push(issue('error', 'bad-param', activity.id, `参数 ${param.key} 默认值不在区间内`));
    }
  }

  const keys = new Set<string>();
  for (const requirement of activity.zones) {
    if (!requirement.key) push(issue('error', 'bad-id', activity.id, '分区需求缺少 key'));
    else if (keys.has(requirement.key)) push(issue('error', 'bad-id', activity.id, `分区 key ${requirement.key} 重复`));
    else keys.add(requirement.key);

    if (!zoneIds.has(requirement.recipe)) push(issue('error', 'unknown-zone', activity.id, `分区需求 ${requirement.key} 引用了未注册配方 ${requirement.recipe}`));
    if (!(REQUIREMENTS as readonly string[]).includes(requirement.requirement)) {
      push(issue('error', 'bad-id', activity.id, `分区 ${requirement.key} 的必需级别未知`));
    }
    if (!(ZONE_ROLES as readonly string[]).includes(requirement.role)) {
      push(issue('error', 'bad-id', activity.id, `分区 ${requirement.key} 的场地角色未知`));
    }
    if (typeof requirement.count === 'number') {
      if (!(requirement.count > 0) || !Number.isInteger(requirement.count)) {
        push(issue('error', 'bad-formula', activity.id, `分区 ${requirement.key} 实例数必须是正整数`));
      }
    } else if (requirement.count) {
      if (!activityParamKeys.has(requirement.count.param)) {
        push(issue('error', 'bad-formula', activity.id, `分区 ${requirement.key} 引用了活动未声明的参数 ${requirement.count.param}`));
      }
    }
    if (requirement.share) {
      const [min, max] = requirement.share;
      if (!(min >= 0 && min <= 1 && max >= 0 && max <= 1 && min <= max)) {
        push(issue('error', 'bad-share', activity.id, `分区 ${requirement.key} 面积份额不合法`));
      }
    }
    for (const other of requirement.adjacentTo ?? []) {
      if (!keys.has(other) && !activity.zones.some((item) => item.key === other)) {
        push(issue('error', 'bad-reference', activity.id, `分区 ${requirement.key} 邻接的分区 ${other} 不存在`));
      }
    }
    for (const other of requirement.awayFrom ?? []) {
      if (!activity.zones.some((item) => item.key === other)) {
        push(issue('error', 'bad-reference', activity.id, `分区 ${requirement.key} 避让的分区 ${other} 不存在`));
      }
    }
    if (requirement.when) {
      const condition = requirement.when;
      if (condition.keywords && condition.keywords.length === 0) {
        push(issue('error', 'bad-condition', activity.id, `分区 ${requirement.key} 的条件没有任何关键词`));
      }
      if (condition.paramAtLeast && !activityParamKeys.has(condition.paramAtLeast.key)) {
        push(issue('error', 'bad-condition', activity.id, `分区 ${requirement.key} 的条件引用了未声明参数 ${condition.paramAtLeast.key}`));
      }
      if (!condition.keywords && !condition.paramAtLeast && !condition.anyOf) {
        push(issue('error', 'bad-condition', activity.id, `分区 ${requirement.key} 的条件为空`));
      }
    }
  }

  const roadKeys = new Set<string>();
  for (const road of activity.roads) {
    if (!road.key) push(issue('error', 'bad-road', activity.id, '道路缺少 key'));
    else if (roadKeys.has(road.key)) push(issue('error', 'bad-road', activity.id, `道路 key ${road.key} 重复`));
    else roadKeys.add(road.key);
    if (!(ROAD_KINDS as readonly string[]).includes(road.kind)) push(issue('error', 'bad-road', activity.id, `道路 ${road.key} 类型未知`));
    if (!(ROAD_CARRIERS as readonly string[]).includes(road.carrier)) push(issue('error', 'bad-road', activity.id, `道路 ${road.key} 载体未知`));
    if (!(ROAD_ROLES as readonly string[]).includes(road.role)) push(issue('error', 'bad-road', activity.id, `道路 ${road.key} 角色未知`));
    if (!(ROAD_GEOMETRIES as readonly string[]).includes(road.geometry)) push(issue('error', 'bad-road', activity.id, `道路 ${road.key} 几何未知`));
    if (!(road.widthM > 0)) push(issue('error', 'bad-road', activity.id, `道路 ${road.key} 宽度必须为正数`));
  }

  return issues;
}

/** 一组定义的整体校验：单个对象的规则 + 跨对象引用 + 重复 id。 */
export function validateDefinitions(definitions: Definitions): ValidationResult {
  const issues: ValidationIssue[] = [];

  const seen = new Map<string, string[]>();
  const noteId = (kind: string, id: string) => {
    const bucket = seen.get(id) ?? [];
    bucket.push(kind);
    seen.set(id, bucket);
  };

  for (const zone of definitions.zones) {
    issues.push(...validateZoneRecipe(zone, definitions.compositions));
    noteId('分区', zone.id);
  }
  for (const composition of definitions.compositions) {
    issues.push(...validateComposition(composition));
    noteId('组合', composition.id);
  }
  for (const activity of definitions.activities) {
    issues.push(...validateActivity(activity, definitions.zones));
    noteId('活动', activity.id);
  }
  for (const [id, owners] of seen) {
    if (owners.length > 1) {
      issues.push(issue('error', 'duplicate-id', id, `${owners.join(' / ')} 共用了同一个 id`));
    }
  }

  const errors = issues.filter((item) => item.severity === 'error');
  const warnings = issues.filter((item) => item.severity === 'warning');
  return { ok: errors.length === 0, issues, errors, warnings };
}

/** 单条定义的快速校验（注册时用，避免每次都跑全量）。 */
export function assertValid(issues: ValidationIssue[], what: string): void {
  const errors = issues.filter((item) => item.severity === 'error');
  if (!errors.length) return;
  throw new Error(
    `${what} 校验未通过：\n${errors.map((item) => `- [${item.code}] ${item.target} ${item.message}`).join('\n')}`,
  );
}
