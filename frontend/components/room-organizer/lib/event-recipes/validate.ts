/**
 * 配方校验（R1）：结构与引用。
 *
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §5 / §13 R1「ID/版本/单位明确，引用无环、公式有界，缺组件不能完成」。
 *
 * 三层校验分开写，内置配方与导入的个人配方共用同一套：
 *  - 结构（isXxx 守卫）：字段、枚举、数值范围、数量上限——导入的坏数据在这里拒绝，不执行任何脚本；
 *  - 引用（validateXxx）：组合 / 角色 / 分区配方 id 必须存在；公式里的参数、件数来源必须声明过；
 *  - 口径（validateBuiltinRecipes）：内置表整体自洽——别名不撞车、组合与角色同名时必须是单件组合。
 *
 * 引用了「目录里确实没有」的角色（MISSING_ROLES）不算结构错误：那是如实记录的素材缺口，
 * 生成时按「必需件缺目录 → 该区未完成」处理；引用一个连缺口清单都没登记的名字才是错误。
 */

import { quantityExprValid, QUANTITY_MAX_VALUE } from './formulas';
import type {
  ActivityRecipeDef,
  CapacityExpr,
  CompositionDef,
  ComponentFacing,
  ComponentPlacement,
  LayoutStrategy,
  ParamDef,
  QuantityExpr,
  RecipeCategory,
  ZoneRecipeDef,
  ZoneShape,
} from './types';

export type IssueLevel = 'error' | 'warning';
export interface RecipeIssue {
  level: IssueLevel;
  /** 出问题的位置：`zone-dining/unit.composition`。 */
  path: string;
  message: string;
}

export const RECIPE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const VARIANT_KEY_PATTERN = /^[a-z0-9]{1,24}$/;
export const PARAM_KEY_PATTERN = /^[a-z][a-z0-9-]{0,40}$/;

export const RECIPE_CATEGORIES: readonly RecipeCategory[] = ['entry', 'visitor', 'commercial', 'backstage', 'logistics', 'traffic', 'emergency', 'content', 'ground'];
export const ZONE_SHAPES: readonly ZoneShape[] = ['facility', 'display', 'activity-surface', 'passage', 'keep-clear', 'site-dependent'];
export const LAYOUT_STRATEGIES: readonly LayoutStrategy[] = ['units-grid', 'rows', 'single', 'perimeter', 'scatter', 'none'];
export const COMPONENT_PLACEMENTS: readonly ComponentPlacement[] = ['center', 'front-edge', 'back-edge', 'left-edge', 'right-edge', 'corners', 'perimeter', 'near-front-left', 'near-front-right'];
export const COMPONENT_FACINGS: readonly ComponentFacing[] = ['front', 'back', 'inward', 'outward', 'along-edge'];
export const ZONE_SEMANTICS = ['stage', 'audience', 'parking', 'loading', 'checkin', 'queue', 'medical', 'vip', 'reserved', 'indoor', 'functional'] as const;
export const ZONE_PURPOSES = ['exhibition', 'performance', 'market', 'service', 'audience'] as const;

/** 规模上限：导入的配方超出即拒绝，不让一份配方拖垮编辑器。 */
export const RECIPE_LIMITS = {
  aliases: 80,
  components: 48,
  params: 16,
  variants: 24,
  compositionParts: 96,
  activityZones: 64,
  activityRoads: 16,
  matchKeywords: 24,
  labelText: 60,
} as const;

class Issues {
  list: RecipeIssue[] = [];
  constructor(private readonly root: string) {}
  error(path: string, message: string): void {
    this.list.push({ level: 'error', path: `${this.root}/${path}`, message });
  }
  warning(path: string, message: string): void {
    this.list.push({ level: 'warning', path: `${this.root}/${path}`, message });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const inRange = (value: unknown, min: number, max: number): value is number => isNumber(value) && value >= min && value <= max;
const isText = (value: unknown, max: number = RECIPE_LIMITS.labelText): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const oneOf = <T extends string>(value: unknown, options: readonly T[]): value is T => typeof value === 'string' && (options as readonly string[]).includes(value);
const isStringArray = (value: unknown, max: number): value is string[] => Array.isArray(value) && value.length <= max && value.every(item => isText(item, 80));

/** 公式里引用的参数名与件数来源（角色名 / units）。 */
export function quantityReferences(expr: QuantityExpr): { params: string[]; counts: string[] } {
  const params: string[] = [];
  const counts: string[] = [];
  const walk = (node: QuantityExpr): void => {
    if (typeof node === 'number') return;
    if ('param' in node) params.push(node.param);
    else if ('area' in node) return;
    else if ('count' in node) counts.push(node.count);
    else {
      const [a, b] = Object.values(node)[0] as [QuantityExpr, QuantityExpr];
      walk(a);
      walk(b);
    }
  };
  if (quantityExprValid(expr)) walk(expr);
  return { params, counts };
}

/* ------------------------------- 结构守卫 ------------------------------- */

export function isQuantityExpr(value: unknown): value is QuantityExpr {
  return quantityExprValid(value);
}

function checkQuantity(value: unknown, path: string, issues: Issues, max = QUANTITY_MAX_VALUE): boolean {
  if (!quantityExprValid(value)) {
    issues.error(path, '不是合法的数量公式（只允许常数 / 参数 / 面积 / 件数与 mul·add·ceilDiv·min·max）');
    return false;
  }
  if (typeof value === 'number' && value > max) { issues.error(path, `常数 ${value} 超过上限 ${max}`); return false; }
  return true;
}

export function isParamDef(value: unknown): value is ParamDef {
  if (!isRecord(value)) return false;
  return PARAM_KEY_PATTERN.test(String(value.key))
    && isText(value.label, 40)
    && oneOf(value.unit, ['person', 'm2', 'm', 'count', 'ratio'] as const)
    && inRange(value.min, 0, 1_000_000)
    && inRange(value.max, 0, 1_000_000)
    && (value.min as number) <= (value.max as number)
    && inRange(value.designDefault, value.min as number, value.max as number)
    && typeof value.derivable === 'boolean'
    && isText(value.basis, 400);
};


export function isCapacityExpr(value: unknown): value is CapacityExpr {
  if (!isRecord(value)) return false;
  if (value.kind === 'none') return isText(value.label, 40);
  if (value.kind === 'count') return isText(value.role, 60) && isText(value.label, 40);
  if (value.kind === 'units') return inRange(value.perUnit, 0, 1000) && isText(value.label, 40);
  if (value.kind === 'area-density') return inRange(value.m2PerPerson, 0.1, 100) && isText(value.label, 40);
  return false;
}

/** 分区配方的结构守卫（不看引用）：通过返回 true；给 issues 时逐项写原因。 */
export function isZoneRecipeShape(value: unknown, issues?: Issues): value is ZoneRecipeDef {
  let ok = true;
  const fail = (path: string, message: string): void => {
    ok = false;
    issues?.error(path, message);
  };
  if (!isRecord(value)) {
    fail('', '不是对象');
    return false;
  }
  if (!(typeof value.id === 'string' && RECIPE_ID_PATTERN.test(value.id) && value.id.length <= 64)) fail('id', 'id 只能是小写 kebab-case，≤64 字符');
  if (!Number.isInteger(value.version) || (value.version as number) < 1 || (value.version as number) > 9999) fail('version', 'version 必须是 1–9999 的整数');
  if (!isText(value.label)) fail('label', 'label 必须是 1–60 字符');
  if (!oneOf(value.category, RECIPE_CATEGORIES)) fail('category', `category 只能是 ${RECIPE_CATEGORIES.join(' / ')}`);
  if (!oneOf(value.semantic, ZONE_SEMANTICS)) fail('semantic', `semantic 只能是契约枚举 ${ZONE_SEMANTICS.join(' / ')}`);
  if (!oneOf(value.purpose, ZONE_PURPOSES)) fail('purpose', `purpose 只能是契约枚举 ${ZONE_PURPOSES.join(' / ')}`);
  if (!oneOf(value.shape, ZONE_SHAPES)) fail('shape', `shape 只能是 ${ZONE_SHAPES.join(' / ')}`);
  if (!isStringArray(value.aliases, RECIPE_LIMITS.aliases)) fail('aliases', `aliases 必须是 ≤${RECIPE_LIMITS.aliases} 条非空字符串`);
  else if (new Set(value.aliases).size !== value.aliases.length) fail('aliases', 'aliases 内部有重复');

  if (value.unit !== undefined) {
    const unit = value.unit;
    if (!isRecord(unit)) fail('unit', 'unit 必须是对象');
    else {
      if (!isText(unit.composition, 64)) fail('unit.composition', '缺组合 id');
      const gap = unit.gapM;
      if (!Array.isArray(gap) || gap.length !== 2 || !gap.every(n => inRange(n, 0, 50))) fail('unit.gapM', 'gapM 必须是 [横向间距, 排间距]，0–50 米');
      if (unit.count !== undefined && !checkQuantity(unit.count, 'unit.count', issues ?? new Issues('x'))) ok = false;
      if (unit.rows !== undefined && !oneOf(unit.rows, ['single', 'back-to-back'] as const)) fail('unit.rows', "rows 只能是 single / back-to-back");
      if (unit.aisles !== undefined) {
        const aisles = unit.aisles;
        if (!isRecord(aisles)) fail('unit.aisles', 'aisles 必须是对象');
        else {
          if (aisles.centerWidthM !== undefined && !inRange(aisles.centerWidthM, 0.5, 30)) fail('unit.aisles.centerWidthM', '通道宽 0.5–30 米');
          if (aisles.crossWidthM !== undefined && !inRange(aisles.crossWidthM, 0.5, 30)) fail('unit.aisles.crossWidthM', '通道宽 0.5–30 米');
          if (aisles.crossEveryRows !== undefined && !(Number.isInteger(aisles.crossEveryRows) && (aisles.crossEveryRows as number) >= 2)) fail('unit.aisles.crossEveryRows', '每隔几排插横通道：≥2 的整数');
        }
      }
      if (unit.variants !== undefined) {
        const variants = unit.variants;
        if (!isRecord(variants) || Object.keys(variants).length > RECIPE_LIMITS.variants) fail('unit.variants', `变体最多 ${RECIPE_LIMITS.variants} 个`);
        else {
          for (const [key, variant] of Object.entries(variants)) {
            if (!VARIANT_KEY_PATTERN.test(key)) fail(`unit.variants.${key}`, '变体键只能是小写字母数字，≤24 字符');
            if (!isRecord(variant) || !isText(variant.composition, 64) || !isText(variant.label, 40)) fail(`unit.variants.${key}`, '变体要有 composition 与 label');
          }
        }
      }
    }
  }

  if (value.components !== undefined) {
    const components = value.components;
    if (!Array.isArray(components) || components.length > RECIPE_LIMITS.components) fail('components', `组件最多 ${RECIPE_LIMITS.components} 条`);
    else {
      components.forEach((component, index) => {
        const path = `components[${index}]`;
        if (!isRecord(component)) return fail(path, '不是对象');
        if (!isText(component.role, 60)) fail(`${path}.role`, '缺角色');
        if (typeof component.required !== 'boolean') fail(`${path}.required`, 'required 必须是布尔');
        if (!checkQuantity(component.count, `${path}.count`, issues ?? new Issues('x'))) ok = false;
        if (component.placement !== undefined && !oneOf(component.placement, COMPONENT_PLACEMENTS)) fail(`${path}.placement`, '未知的摆放位置');
        if (component.facing !== undefined && !oneOf(component.facing, COMPONENT_FACINGS)) fail(`${path}.facing`, '未知的朝向');
        if (component.gapM !== undefined && !inRange(component.gapM, 0, 50)) fail(`${path}.gapM`, '间距 0–50 米');
        if (component.standoffM !== undefined && !inRange(component.standoffM, 0, 20)) fail(`${path}.standoffM`, '离内容边 0–20 米');
      });
    }
  }

  const layout = value.layout;
  if (!isRecord(layout)) fail('layout', '缺 layout');
  else {
    if (!oneOf(layout.strategy, LAYOUT_STRATEGIES)) fail('layout.strategy', '未知的排布策略');
    if (!inRange(layout.insetM, 0, 20)) fail('layout.insetM', '内缩 0–20 米');
    if (!oneOf(layout.facing, ['front', 'center', 'back'] as const)) fail('layout.facing', 'facing 只能是 front / center / back');
    if (layout.reserveBackM !== undefined && !inRange(layout.reserveBackM, 0, 30)) fail('layout.reserveBackM', '背面预留 0–30 米');
  }
  if (value.surface !== undefined && !(isRecord(value.surface) && inRange(value.surface.m2PerPerson, 0.1, 100) && isText(value.surface.label, 40))) {
    fail('surface', 'surface 要有 m2PerPerson（0.1–100）与 label');
  }
  if (value.ground !== undefined) {
    const ground: unknown = value.ground;
    if (!isRecord(ground) || !oneOf(ground.kind, ['original', 'modules'] as const)) fail('ground', 'ground.kind 只能是 original / modules');
    else if (ground.kind === 'modules' && !(isText(ground.role, 60) && oneOf(ground.scope, ['core', 'front'] as const))) fail('ground', '模块铺装要有 role 与 scope');
    else if (ground.stripM !== undefined && !inRange(ground.stripM, 0.5, 50)) fail('ground.stripM', 'stripM 0.5–50 米');
  }
  const access = value.access;
  if (!isRecord(access)) fail('access', '缺 access');
  else {
    if (!oneOf(access.sides, ['front', 'front-back'] as const)) fail('access.sides', 'sides 只能是 front / front-back');
    if (!inRange(access.minClearM, 0.5, 30)) fail('access.minClearM', '接口净宽 0.5–30 米');
  }
  if (!Array.isArray(value.params) || value.params.length > RECIPE_LIMITS.params) fail('params', `参数最多 ${RECIPE_LIMITS.params} 个`);
  else {
    value.params.forEach((param, index) => {
      if (!isParamDef(param)) fail(`params[${index}]`, '参数定义不合法（key / label / unit / min ≤ max / designDefault 在范围内 / derivable / basis）');
    });
    const keys = value.params.map(param => (param as ParamDef).key);
    if (new Set(keys).size !== keys.length) fail('params', '参数 key 重复');
  }
  if (!isCapacityExpr(value.capacity)) fail('capacity', 'capacity 口径不合法');
  const area = value.area;
  if (!isRecord(area) || !inRange(area.minM2, 1, 100000)) fail('area.minM2', '最小占地 1–100000 ㎡');
  else {
    if (area.m2PerUnit !== undefined && !inRange(area.m2PerUnit, 0.1, 100000)) fail('area.m2PerUnit', '每单元占地必须为正');
    if (area.m2PerPerson !== undefined && !inRange(area.m2PerPerson, 0.1, 100000)) fail('area.m2PerPerson', '每人占地必须为正');
    if (area.maxShare !== undefined && !inRange(area.maxShare, 0.01, 1)) fail('area.maxShare', 'maxShare 0.01–1');
  }
  if (!inRange(value.minSideM, 0.5, 500)) fail('minSideM', '最小边长 0.5–500 米');
  if (value.note !== undefined && !isText(value.note, 500)) fail('note', 'note ≤500 字符');
  return ok;
}

export function isCompositionShape(value: unknown, issues?: Issues): value is CompositionDef {
  let ok = true;
  const fail = (path: string, message: string): void => {
    ok = false;
    issues?.error(path, message);
  };
  if (!isRecord(value)) {
    fail('', '不是对象');
    return false;
  }
  if (!(typeof value.id === 'string' && RECIPE_ID_PATTERN.test(value.id) && value.id.length <= 64)) fail('id', 'id 只能是小写 kebab-case，≤64 字符');
  if (!Number.isInteger(value.version) || (value.version as number) < 1) fail('version', 'version 必须是正整数');
  if (!isText(value.label)) fail('label', 'label 必须是 1–60 字符');
  if (!Array.isArray(value.parts) || value.parts.length === 0 || value.parts.length > RECIPE_LIMITS.compositionParts) fail('parts', `组合要有 1–${RECIPE_LIMITS.compositionParts} 件`);
  else {
    const slots = new Set<string>();
    value.parts.forEach((raw, index) => {
      const path = `parts[${index}]`;
      if (!isRecord(raw)) return fail(path, '不是对象');
      if (!isText(raw.role, 60)) fail(`${path}.role`, '缺角色');
      if (!(typeof raw.slot === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(raw.slot))) fail(`${path}.slot`, '槽名只能是小写字母数字连字符');
      else if (slots.has(raw.slot)) fail(`${path}.slot`, '槽名重复');
      else slots.add(raw.slot);
      if (!inRange(raw.dx, -200, 200) || !inRange(raw.dy, -200, 200)) fail(`${path}.dx/dy`, '局部坐标 −200–200 米');
      if (!inRange(raw.rotationDeg, 0, 360)) fail(`${path}.rotationDeg`, 'rotationDeg 0–360');
      if (typeof raw.required !== 'boolean') fail(`${path}.required`, 'required 必须是布尔');
    });
  }
  if (!inRange(value.capacity, 0, 100000)) fail('capacity', 'capacity 0–100000');
  if (value.note !== undefined && !isText(value.note, 400)) fail('note', 'note ≤400 字符');
  return ok;
}

/* ------------------------------- 引用校验 ------------------------------- */

export interface ReferenceContext {
  /** 可以引用的角色：目录角色 + 已登记的素材缺口。 */
  roles: ReadonlySet<string>;
  compositions: ReadonlyMap<string, CompositionDef>;
  /** 真实目录里有的角色；给了它，引用「已登记缺口」的必需件会出一条警告（生成时记未完成）。 */
  catalogRoles?: ReadonlySet<string>;
}

/** 一个「组件角色」可解析：是角色，或者是登记过的组合（按组合整体落位）。 */
export function componentResolvable(role: string, ctx: ReferenceContext): 'role' | 'composition' | null {
  if (ctx.roles.has(role)) return 'role';
  if (ctx.compositions.has(role)) return 'composition';
  return null;
}

export function validateComposition(comp: CompositionDef, ctx: ReferenceContext): RecipeIssue[] {
  const issues = new Issues(`composition:${comp.id}`);
  if (!isCompositionShape(comp, issues)) return issues.list;
  comp.parts.forEach((item, index) => {
    if (!componentResolvable(item.role, ctx)) issues.error(`parts[${index}].role`, `角色 ${item.role} 既不在目录角色表里，也不在组合表里`);
  });
  // 组合与角色同名（tent / marquee）时，引用方按组合优先解析——所以它必须是这个角色的单件组合，否则语义分叉。
  if (ctx.roles.has(comp.id) && !(comp.parts.length === 1 && comp.parts[0]!.role === comp.id)) {
    issues.error('id', `组合 id 与角色 ${comp.id} 同名，但不是它的单件组合`);
  }
  if (comp.id === comp.parts[0]?.role && comp.parts.length > 1) issues.error('id', '组合不能引用自己');
  return issues.list;
}

export function validateZoneRecipe(recipe: unknown, ctx: ReferenceContext): RecipeIssue[] {
  const issues = new Issues(`zone:${isRecord(recipe) && typeof recipe.id === 'string' ? recipe.id : 'unknown'}`);
  if (!isZoneRecipeShape(recipe, issues)) return issues.list;
  const paramKeys = new Set(recipe.params.map(param => param.key));
  /** 本区会生成的全部角色：重复单元（缺省 + 各变体）的件 + 区域级组件的件。 */
  const generatedRoles = new Set<string>();
  const rolesOf = (role: string): string[] => {
    const kind = componentResolvable(role, ctx);
    return kind === 'role' ? [role] : kind === 'composition' ? ctx.compositions.get(role)!.parts.map(item => item.role) : [];
  };
  if (recipe.unit) {
    const unit = recipe.unit;
    const composition = ctx.compositions.get(unit.composition);
    if (!composition) issues.error('unit.composition', `组合 ${unit.composition} 不存在`);
    else for (const item of composition.parts) generatedRoles.add(item.role);
    for (const [key, variant] of Object.entries(unit.variants ?? {})) {
      const variantComposition = ctx.compositions.get(variant.composition);
      if (!variantComposition) issues.error(`unit.variants.${key}.composition`, `组合 ${variant.composition} 不存在`);
      else for (const item of variantComposition.parts) generatedRoles.add(item.role);
    }
  }
  const checkFormula = (expr: QuantityExpr, path: string): void => {
    const refs = quantityReferences(expr);
    for (const param of refs.params) if (!paramKeys.has(param)) issues.error(path, `公式引用了未声明的参数「${param}」`);
    for (const count of refs.counts) {
      if (count === 'units' && !recipe.unit) issues.error(path, '没有重复单元的分区不能引用「单元数」');
      // 件数来源（count: 角色）只认本区会生成的角色，否则公式永远「此刻不可用」。
      if (count !== 'units' && !generatedRoles.has(count) && !(recipe.components ?? []).some(component => rolesOf(component.role).includes(count))) {
        issues.error(path, `公式引用了本区不会生成的件数来源「${count}」`);
      }
    }
  };
  (recipe.components ?? []).forEach((component, index) => {
    const path = `components[${index}]`;
    if (!componentResolvable(component.role, ctx)) {
      issues.error(`${path}.role`, `组件 ${component.role} 既不是目录角色也不是组合`);
      return;
    }
    for (const role of rolesOf(component.role)) generatedRoles.add(role);
    checkFormula(component.count, `${path}.count`);
  });
  if (recipe.unit?.count) checkFormula(recipe.unit.count, 'unit.count');
  const capacityRole = recipe.capacity.kind === 'count' ? recipe.capacity.role : null;
  if (capacityRole !== null && !generatedRoles.has(capacityRole) && !(recipe.components ?? []).some(component => component.role === capacityRole)) {
    issues.error('capacity.role', `容量按「${capacityRole}」的件数计，但本区不生成它`);
  }
  if (recipe.ground?.kind === 'modules' && recipe.ground.role && !ctx.roles.has(recipe.ground.role)) {
    issues.error('ground.role', `铺装角色 ${recipe.ground.role} 不在目录角色表里`);
  }
  if (recipe.capacity.kind === 'units' && !recipe.unit) issues.error('capacity', '按单元计容量的分区必须有重复单元');
  if (recipe.capacity.kind === 'area-density' && !recipe.surface) issues.error('capacity', '按密度计容量的分区要声明 surface（人均净面积）');
  if (recipe.capacity.kind !== 'area-density' && recipe.surface) issues.error('surface', '只有按密度计容量的分区才声明 surface');
  if (recipe.layout.strategy === 'units-grid' && !recipe.unit) issues.error('layout.strategy', 'units-grid 需要重复单元');
  if (recipe.unit && recipe.layout.strategy === 'none') issues.error('layout.strategy', '有重复单元的分区不能用 none');
  // 必需件引用了「已登记的素材缺口」：如实提示（生成时按未完成处理），不算结构错误。
  for (const component of recipe.components ?? []) {
    if (!component.required || !ctx.catalogRoles) continue;
    // 组件是组合时看它的每一件（组合本身不是目录条目）。
    const partRoles = ctx.compositions.get(component.role)?.parts.map(item => item.role) ?? [component.role];
    for (const role of partRoles) {
      if (!ctx.catalogRoles.has(role)) issues.warning(`components[${component.role}]`, `必需组件 ${role} 不在目录里，这一区生成后记未完成`);
    }
  }
  return issues.list;
}

/* ------------------------------- 活动配方 ------------------------------- */

const ROAD_KINDS = ['pedestrian', 'vehicle', 'service'] as const;
const ROAD_CARRIERS = ['walk', 'trolley', 'vehicle', 'mixed'] as const;
const ROAD_ROLES = ['main', 'secondary', 'service', 'access'] as const;
const ROAD_GEOMETRIES = ['entrance-spine', 'cross', 'service-edge', 'connector'] as const;

export function validateActivityRecipe(activity: ActivityRecipeDef, ctx: { zoneRecipes: ReadonlyMap<string, ZoneRecipeDef> }): RecipeIssue[] {
  const issues = new Issues(`activity:${activity.id}`);
  if (!(typeof activity.id === 'string' && RECIPE_ID_PATTERN.test(activity.id))) issues.error('id', 'id 只能是小写 kebab-case');
  if (!Number.isInteger(activity.version) || activity.version < 1) issues.error('version', 'version 必须是正整数');
  if (!isText(activity.label)) issues.error('label', 'label 必须是 1–60 字符');
  if (!isStringArray(activity.match, RECIPE_LIMITS.matchKeywords) || !activity.match.length) issues.error('match', '识别说法必须是非空字符串数组');
  if (activity.zones.length > RECIPE_LIMITS.activityZones) issues.error('zones', `分区需求最多 ${RECIPE_LIMITS.activityZones} 条`);
  const keys = new Set<string>();
  const paramKeys = new Set(activity.params.map(param => param.key));
  activity.params.forEach((param, index) => {
    if (!isParamDef(param)) issues.error(`params[${index}]`, '参数定义不合法');
  });
  for (const zone of activity.zones) {
    const path = `zones[${zone.key}]`;
    if (!RECIPE_ID_PATTERN.test(zone.key)) issues.error(`${path}.key`, '分区键只能是小写 kebab-case');
    if (keys.has(zone.key)) issues.error(`${path}.key`, '分区键在同一活动内重复');
    keys.add(zone.key);
    if (!oneOf(zone.requirement, ['required', 'conditional', 'optional'] as const)) issues.error(`${path}.requirement`, 'requirement 只能是 required / conditional / optional');
    if (!oneOf(zone.role, ['entry', 'core', 'support', 'backstage', 'logistics', 'traffic', 'emergency'] as const)) issues.error(`${path}.role`, '未知的分区角色');
    if (!ctx.zoneRecipes.has(zone.recipe)) issues.error(`${path}.recipe`, `分区配方 ${zone.recipe} 不存在`);
    else if (zone.variant && !ctx.zoneRecipes.get(zone.recipe)!.unit?.variants?.[zone.variant]) {
      issues.error(`${path}.variant`, `分区配方 ${zone.recipe} 没有变体 ${zone.variant}`);
    }
    if (zone.count !== undefined) {
      if (typeof zone.count === 'object' && !paramKeys.has(zone.count.param)) issues.error(`${path}.count`, `引用了未声明的活动参数「${zone.count.param}」`);
      if (typeof zone.count === 'number' && !(Number.isInteger(zone.count) && zone.count >= 1 && zone.count <= 20)) issues.error(`${path}.count`, '实例数是 1–20 的整数');
    }
    if (zone.capacityShare !== undefined && !inRange(zone.capacityShare, 0.01, 1)) issues.error(`${path}.capacityShare`, 'capacityShare 0.01–1');
    if (zone.share && !(zone.share.length === 2 && inRange(zone.share[0], 0, 1) && inRange(zone.share[1], 0, 1) && zone.share[0] <= zone.share[1])) issues.error(`${path}.share`, 'share 是 [最小, 最大] 占比');
    if (zone.label !== undefined && !isText(zone.label, 40)) issues.error(`${path}.label`, 'label ≤40 字符');
  }
  for (const zone of activity.zones) {
    const path = `zones[${zone.key}]`;
    for (const other of [...(zone.adjacentTo ?? []), ...(zone.awayFrom ?? [])]) {
      if (other === zone.key) issues.error(path, '分区不能邻接 / 远离自己');
      else if (!keys.has(other)) issues.error(`${path}.${zone.adjacentTo?.includes(other) ? 'adjacentTo' : 'awayFrom'}`, `引用了活动里不存在的分区键「${other}」`);
    }
    const checkCondition = (condition: unknown, where: string): void => {
      if (!isRecord(condition)) return;
      if (condition.keywords !== undefined && !isStringArray(condition.keywords, 40)) issues.error(`${path}.${where}.keywords`, 'keywords 必须是字符串数组');
      const threshold = condition.paramAtLeast as { key?: unknown; min?: unknown } | undefined;
      if (threshold !== undefined && !(isRecord(threshold) && typeof threshold.key === 'string' && paramKeys.has(threshold.key) && inRange(threshold.min, 0, 1_000_000))) {
        issues.error(`${path}.${where}.paramAtLeast`, 'paramAtLeast 要引用已声明的活动参数');
      }
      if (condition.anyOf !== undefined) {
        if (!Array.isArray(condition.anyOf) || condition.anyOf.length > 8) issues.error(`${path}.${where}.anyOf`, 'anyOf 最多 8 条');
        else condition.anyOf.forEach((inner, index) => checkCondition(inner, `${where}.anyOf[${index}]`));
      }
    };
    checkCondition(zone.when, 'when');
  }
  if (!activity.zones.some(zone => zone.requirement === 'required')) issues.error('zones', '活动至少要有一个必需分区');
  if (activity.roads.length > RECIPE_LIMITS.activityRoads) issues.error('roads', `道路最多 ${RECIPE_LIMITS.activityRoads} 条`);
  const roadKeys = new Set<string>();
  for (const spec of activity.roads) {
    const path = `roads[${spec.key}]`;
    if (!RECIPE_ID_PATTERN.test(spec.key)) issues.error(`${path}.key`, '道路键只能是小写 kebab-case');
    if (roadKeys.has(spec.key)) issues.error(`${path}.key`, '道路键重复');
    roadKeys.add(spec.key);
    if (!oneOf(spec.kind, ROAD_KINDS)) issues.error(`${path}.kind`, 'kind 只能是 pedestrian / vehicle / service');
    if (!oneOf(spec.carrier, ROAD_CARRIERS)) issues.error(`${path}.carrier`, '未知的载体');
    if (!inRange(spec.widthM, 0.5, 30)) issues.error(`${path}.widthM`, '道路宽 0.5–30 米（契约上限）');
    if (!oneOf(spec.role, ROAD_ROLES)) issues.error(`${path}.role`, '未知的道路角色');
    if (!oneOf(spec.geometry, ROAD_GEOMETRIES)) issues.error(`${path}.geometry`, '未知道路几何');
    for (const served of spec.serves ?? []) if (!keys.has(served)) issues.error(`${path}.serves`, `引用了活动里不存在的分区键「${served}」`);
  }
  if (activity.note !== undefined && !isText(activity.note, 500)) issues.error('note', 'note ≤500 字符');
  return issues.list;
}
