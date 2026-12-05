import { listPersonalZoneRecipes, setPersonalZoneRecipes, zoneRecipeById } from './event-recipes/registry';
import type { ZoneRecipeDef } from './event-recipes/types';
import { isZoneRecipeShape } from './event-recipes/validate';

export const PERSONAL_RECIPE_KEY = 'scendance:personal-zone-recipes:v1';
export const MAX_RECIPE_FILE_BYTES = 1024 * 1024;
export interface RecipeStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
export type RecipeStoreResult = { ok: true; recipes: ZoneRecipeDef[] } | { ok: false; error: string };

export function parsePersonalRecipes(text: string): RecipeStoreResult {
  if (new TextEncoder().encode(text).length > MAX_RECIPE_FILE_BYTES) return { ok: false, error: '配方文件不能超过 1 MB。' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: '配方 JSON 无法读取。' }; }
  if (!raw || typeof raw !== 'object' || !('version' in raw) || raw.version !== 1
    || !('recipes' in raw) || !Array.isArray(raw.recipes) || raw.recipes.length > 100
    || !raw.recipes.every(recipe => isZoneRecipeShape(recipe))) return { ok: false, error: '配方格式或版本不支持。' };
  // Store definitions only, never project geometry, URLs, session state or opaque imported fields.
  const keys: (keyof ZoneRecipeDef)[] = ['id', 'version', 'label', 'category', 'semantic', 'purpose', 'shape', 'aliases',
    'unit', 'components', 'layout', 'surface', 'ground', 'access', 'params', 'capacity', 'area', 'minSideM', 'note'];
  const recipes = raw.recipes.map((recipe: ZoneRecipeDef) => Object.fromEntries(keys.filter(key => recipe[key] !== undefined)
    .map(key => [key, recipe[key]])) as unknown as ZoneRecipeDef);
  return { ok: true, recipes };
}

export function loadPersonalRecipes(storage: RecipeStorage): RecipeStoreResult {
  let text: string | null;
  try { text = storage.getItem(PERSONAL_RECIPE_KEY); } catch { return { ok: false, error: '个人配方无法从本机读取。' }; }
  const parsed = parsePersonalRecipes(text ?? '{"version":1,"recipes":[]}');
  if (!parsed.ok) return parsed;
  const result = setPersonalZoneRecipes(parsed.recipes);
  return result.ok ? parsed : { ok: false, error: result.issues.map(issue => issue.message).join('；') };
}

/** Validate first; storage failure never replaces the registered in-memory definitions. */
export function savePersonalRecipes(text: string, storage: RecipeStorage): RecipeStoreResult {
  const parsed = parsePersonalRecipes(text);
  if (!parsed.ok) return parsed;
  // Registry validation is atomic. Keep current definitions available if the durable write fails.
  const previous = listPersonalZoneRecipes();
  const before = new Map(previous.map(recipe => [recipe.id, recipe]));
  for (const recipe of parsed.recipes) {
    const existing = zoneRecipeById(recipe.id);
    if (existing && !before.has(recipe.id)) return { ok: false, error: '不能覆盖内置配方。' };
    if (existing && (recipe.version < existing.version || recipe.version === existing.version
      && JSON.stringify(recipe) !== JSON.stringify(existing))) return { ok: false, error: '修改配方需要提高版本号。' };
  }
  // Full reference/alias validation is performed by the registry before touching storage.
  const checked = setPersonalZoneRecipes(parsed.recipes);
  if (!checked.ok) return { ok: false, error: checked.issues.map(issue => issue.message).join('；') };
  try { storage.setItem(PERSONAL_RECIPE_KEY, JSON.stringify({ version: 1, recipes: parsed.recipes })); }
  catch {
    // Restore exact previous state through the registry's explicit recovery hook.
    restorePersonalRecipeRegistry(previous);
    return { ok: false, error: '个人配方未保存，本机存储写入失败。' };
  }
  return parsed;
}

// The recovery operation never generates geometry and is restricted to a previously validated snapshot.
function restorePersonalRecipeRegistry(previous: ZoneRecipeDef[]): void {
  setPersonalZoneRecipes([]);
  setPersonalZoneRecipes(previous);
}

export function exportPersonalRecipes(): string {
  return JSON.stringify({ version: 1, recipes: listPersonalZoneRecipes() }, null, 2);
}

export function copyRecipeDefinition(source: ZoneRecipeDef, label: string, params: Record<string, number>, id: string): ZoneRecipeDef {
  const copy = JSON.parse(JSON.stringify(source)) as ZoneRecipeDef;
  return { ...copy, id, version: 1, label: label.trim(), aliases: [],
    params: copy.params.map(param => ({ ...param, designDefault: params[param.key] ?? param.designDefault })) };
}
