/**
 * 配方登记表（R1）：三层配方的唯一入口——目录角色、组合、分区配方、活动配方 + 整体校验 + 支持状态。
 *
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §5 / §6.2 / §13 R1。
 *
 * - 引擎与 Agent 只从这里取配方，不直接碰各表；
 * - validateBuiltinRecipes() 对内置三张表做结构与引用的整体自检，registry.test.ts 断言 0 错误；
 * - activityGaps() 如实算出每类活动的缺口：哪些必需件目录里没有、哪些区依赖现场条件。
 *   「列了目录」不等于「生成已实现」；「本地已验 / 真实场景已验」不是代码能自证的，记在计划台账里。
 */

import { ACTIVITY_RECIPES, OFFICIAL_ACTIVITY_IDS, activityById, detectActivity, normalizeExclusions } from './activities';
import { MISSING_ROLES, ROLE_TABLE, loadRecipeLibrary, resolveCatalogRoles } from './catalog-roles';
import { COMPOSITIONS, compositionById } from './compositions';
import { validateActivityRecipe, validateComposition, validateZoneRecipe } from './validate';
import { ZONE_RECIPES, findZoneRecipeByName as findBuiltinByName } from './zone-recipes';
import type { ActivityRecipeDef, CatalogResolution, ZoneRecipeDef } from './types';
import type { RecipeIssue, ReferenceContext } from './validate';

export {
  ACTIVITY_RECIPES,
  COMPOSITIONS,
  OFFICIAL_ACTIVITY_IDS,
  ZONE_RECIPES,
  activityById,
  compositionById,
  detectActivity,
  normalizeExclusions,
};

let personalRecipes: ReadonlyMap<string, ZoneRecipeDef> = new Map();

export function zoneRecipeById(id: string): ZoneRecipeDef | undefined {
  return ZONE_RECIPES.get(id) ?? personalRecipes.get(id);
}

export function findZoneRecipeByName(name: string): ZoneRecipeDef | null {
  const builtin = findBuiltinByName(name);
  let result = builtin;
  let length = builtin ? Math.max(...[builtin.label, ...builtin.aliases].filter(alias => name.includes(alias)).map(alias => alias.length)) : 0;
  for (const recipe of personalRecipes.values()) {
    for (const alias of [recipe.label, ...recipe.aliases]) {
      if (alias.length > length && name.includes(alias)) { result = recipe; length = alias.length; }
    }
  }
  return result;
}

export function listPersonalZoneRecipes(): ZoneRecipeDef[] {
  return [...personalRecipes.values()].map(recipe => JSON.parse(JSON.stringify(recipe)) as ZoneRecipeDef);
}

/** Atomic registration: no builtin overwrite, alias ambiguity, stale version or in-place version mutation. */
export function setPersonalZoneRecipes(recipes: readonly ZoneRecipeDef[]): { ok: boolean; issues: RecipeIssue[] } {
  const issues: RecipeIssue[] = [];
  if (!Array.isArray(recipes) || recipes.length > 100) return { ok: false, issues: [{ level: 'error', path: 'personal', message: '个人配方必须是最多 100 项的列表。' }] };
  const next = new Map<string, ZoneRecipeDef>();
  const owners = new Map<string, string>();
  for (const builtin of ZONE_RECIPES.values()) for (const alias of [builtin.label, ...builtin.aliases]) owners.set(alias, builtin.id);
  for (const recipe of recipes) {
    const validation = validateZoneRecipe(recipe, referenceContext());
    issues.push(...validation);
    if (validation.some(issue => issue.level === 'error')) continue;
    if (ZONE_RECIPES.has(recipe.id) || next.has(recipe.id)) issues.push({ level: 'error', path: recipe.id, message: '配方 ID 重复或覆盖内置配方。' });
    const old = personalRecipes.get(recipe.id);
    if (old && (recipe.version < old.version || recipe.version === old.version && JSON.stringify(old) !== JSON.stringify(recipe))) issues.push({ level: 'error', path: recipe.id, message: '配方版本冲突；修改内容需要新版本，不能覆盖旧版本。' });
    for (const alias of new Set([recipe.label, ...recipe.aliases])) {
      const owner = owners.get(alias);
      if (owner && owner !== recipe.id) issues.push({ level: 'error', path: recipe.id, message: `分区说法「${alias}」已属于 ${owner}。` });
      owners.set(alias, recipe.id);
    }
    next.set(recipe.id, JSON.parse(JSON.stringify(recipe)) as ZoneRecipeDef);
  }
  if (issues.some(issue => issue.level === 'error')) return { ok: false, issues };
  personalRecipes = next;
  return { ok: true, issues };
}

export function registerPersonalZoneRecipes(recipes: readonly ZoneRecipeDef[]): { ok: boolean; issues: RecipeIssue[] } {
  const merged = new Map(personalRecipes);
  for (const recipe of recipes) merged.set(recipe.id, recipe);
  return setPersonalZoneRecipes([...merged.values()]);
}

/** 配方可以引用的全部角色名：目录角色 + 已登记的素材缺口。 */
export const RECIPE_ROLES: ReadonlySet<string> = new Set([...Object.keys(ROLE_TABLE), ...Object.keys(MISSING_ROLES)]);

export function referenceContext(): ReferenceContext {
  return { roles: RECIPE_ROLES, compositions: COMPOSITIONS, catalogRoles: new Set(Object.keys(ROLE_TABLE)) };
}

let cachedIssues: RecipeIssue[] | null = null;

/**
 * 内置三张表的整体自检：结构、引用、别名撞车。返回全部问题；测试断言 0 错误。
 * 结果只算一次——内置表是常量。
 */
export function validateBuiltinRecipes(): RecipeIssue[] {
  if (cachedIssues) return cachedIssues;
  const ctx = referenceContext();
  const issues: RecipeIssue[] = [];
  for (const composition of COMPOSITIONS.values()) issues.push(...validateComposition(composition, ctx));
  for (const recipe of ZONE_RECIPES.values()) issues.push(...validateZoneRecipe(recipe, ctx));
  for (const activity of ACTIVITY_RECIPES.values()) issues.push(...validateActivityRecipe(activity, { zoneRecipes: ZONE_RECIPES }));
  // 别名撞车：同一说法被两个分区配方认领时，识别结果取决于登记顺序——不允许，必须各让一个。
  // （同一配方内部 label 与别名重复是无害的，按一份算。）
  const owners = new Map<string, Set<string>>();
  for (const recipe of ZONE_RECIPES.values()) {
    for (const alias of new Set([recipe.label, ...recipe.aliases])) {
      const set = owners.get(alias) ?? new Set<string>();
      set.add(recipe.id);
      owners.set(alias, set);
    }
  }
  for (const [alias, ids] of owners) {
    if (ids.size > 1) issues.push({ level: 'error', path: 'aliases', message: `说法「${alias}」同时属于 ${[...ids].join(' / ')}` });
  }
  cachedIssues = issues;
  return issues;
}

/** 测试接缝。 */
export function resetRecipeValidationCache(): void {
  cachedIssues = null;
}

/** 内置配方用到的全部角色（组合的件 + 分区配方的单元与组件），给目录解析用。 */
export function allRecipeRoles(): string[] {
  const roles = new Set<string>();
  for (const composition of COMPOSITIONS.values()) for (const item of composition.parts) roles.add(item.role);
  for (const recipe of ZONE_RECIPES.values()) {
    for (const component of recipe.components ?? []) {
      const composition = COMPOSITIONS.get(component.role);
      if (composition) for (const item of composition.parts) roles.add(item.role);
      else roles.add(component.role);
    }
    if (recipe.ground?.role) roles.add(recipe.ground.role);
  }
  return [...roles];
}

/**
 * 解析内置配方用到的全部角色（含物料库角色）。物料库索引是异步的，生成前 await 一次。
 */
let loadedRecipeCatalog: CatalogResolution | null = null;

/** 同步重排只消费已成功加载的完整目录，未加载时由调用方保留现有图形。 */
export function getLoadedRecipeCatalog(): CatalogResolution | null {
  return loadedRecipeCatalog;
}

export async function loadRecipeCatalog(): Promise<CatalogResolution> {
  const catalog = resolveCatalogRoles(allRecipeRoles(), await loadRecipeLibrary());
  loadedRecipeCatalog = catalog;
  return catalog;
}

/** 某个活动的一处缺口。 */
export interface ActivityGap {
  /** 缺目录条目的角色。 */
  role: string;
  /** 因为哪些必需分区而缺（活动分区键 + 分区名）。 */
  zones: string[];
  note: string;
}

export interface ActivitySupport {
  activityId: string;
  /** 进了官网名单。 */
  catalog: boolean;
  /** 有活动配方（引用的分区配方都通过内置自检）。 */
  recipe: boolean;
  /**
   * 生成能力：
   * - `implemented`：必需分区都能由引擎真实生成；
   * - `partial`：有必需件目录里没有，或有必需区依赖现场条件（岸线 / 水域），只能出候选。
   */
  generation: 'implemented' | 'partial';
  /** 必需件缺口（生成时这些区如实记未完成）。 */
  gaps: ActivityGap[];
  /** 依赖现场条件的必需分区（只出候选，保持待核对）。 */
  siteDependent: string[];
  /** 点名了也不会生成的条件项（条件触发但目录里没有）。 */
  conditionalGaps: string[];
}

/** 一个分区配方里「必需但目录没有」的组件角色。 */
export function zoneRecipeMissingRoles(recipe: ZoneRecipeDef): string[] {
  return (recipe.components ?? [])
    .filter(component => component.required && !ROLE_TABLE[component.role] && !COMPOSITIONS.has(component.role))
    .map(component => component.role);
}

/** 一个分区配方能否由引擎真实生成（结构上）：不是依赖现场条件、没有必需件缺口。 */
export function zoneRecipeGeneratable(recipe: ZoneRecipeDef): boolean {
  return recipe.shape !== 'site-dependent' && zoneRecipeMissingRoles(recipe).length === 0;
}

export function activitySupport(activityId: string): ActivitySupport | null {
  const activity = ACTIVITY_RECIPES.get(activityId);
  if (!activity) return null;
  const byRole = new Map<string, ActivityGap>();
  const siteDependent: string[] = [];
  const conditionalGaps: string[] = [];
  for (const requirement of activity.zones) {
    const recipe = ZONE_RECIPES.get(requirement.recipe);
    if (!recipe) continue;
    const display = `${requirement.key}（${requirement.label ?? recipe.label}）`;
    const missing = zoneRecipeMissingRoles(recipe);
    if (requirement.requirement === 'required') {
      if (recipe.shape === 'site-dependent') siteDependent.push(display);
      for (const role of missing) {
        const gap = byRole.get(role) ?? { role, zones: [], note: MISSING_ROLES[role] ?? '目录里没有' };
        gap.zones.push(display);
        byRole.set(role, gap);
      }
    } else {
      for (const role of missing) conditionalGaps.push(`${display}：${role}`);
    }
  }
  const gaps = [...byRole.values()];
  return {
    activityId,
    catalog: OFFICIAL_ACTIVITY_IDS.includes(activityId),
    recipe: true,
    generation: gaps.length === 0 && siteDependent.length === 0 ? 'implemented' : 'partial',
    gaps,
    siteDependent,
    conditionalGaps,
  };
}

/** 全部活动的支持状态（给台账与属性面板的候选列表用）。 */
export function allActivitySupport(): ActivitySupport[] {
  return [...ACTIVITY_RECIPES.values()].map((activity: ActivityRecipeDef) => activitySupport(activity.id)!);
}
