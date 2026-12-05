import { afterEach, describe, expect, it } from 'vitest';
import { listPersonalZoneRecipes, setPersonalZoneRecipes, zoneRecipeById } from './event-recipes/registry';
import { copyRecipeDefinition, exportPersonalRecipes, loadPersonalRecipes, parsePersonalRecipes, PERSONAL_RECIPE_KEY, savePersonalRecipes } from './personal-zone-recipes';

afterEach(() => { setPersonalZoneRecipes([]); });
function copy() { return copyRecipeDefinition(zoneRecipeById('zone-dining')!, '宠物休息', {}, 'personal-pet-rest'); }
function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}
describe('personal recipe definitions', () => {
  it('copies a definition without project identity and reopens a saved private recipe', () => {
    const value = copy(); const store = storage();
    expect(savePersonalRecipes(JSON.stringify({ version: 1, recipes: [value] }), store).ok).toBe(true);
    setPersonalZoneRecipes([]);
    expect(loadPersonalRecipes(store)).toEqual({ ok: true, recipes: [value] });
    expect(zoneRecipeById(value.id)?.label).toBe('宠物休息');
    expect(JSON.parse(exportPersonalRecipes())).toEqual({ version: 1, recipes: [value] });
  });
  it('rejects oversized input, malformed formulas, unsupported versions and built-in overwrite', () => {
    expect(parsePersonalRecipes('x'.repeat(1024 * 1024 + 1)).ok).toBe(false);
    expect(parsePersonalRecipes('{"version":2,"recipes":[]}').ok).toBe(false);
    expect(savePersonalRecipes(JSON.stringify({ version: 1, recipes: [zoneRecipeById('zone-dining')] }), storage()).ok).toBe(false);
    const value = copy(); value.components = [{ role: 'chair', required: true, count: { evil: 'fetch(secret)' } as never }];
    expect(savePersonalRecipes(JSON.stringify({ version: 1, recipes: [value] }), storage()).ok).toBe(false);
  });
  it('restores registered definitions on failed durable write and preserves stored data', () => {
    const value = copy(); const store = storage();
    expect(savePersonalRecipes(JSON.stringify({ version: 1, recipes: [value] }), store).ok).toBe(true);
    const before = store.getItem(PERSONAL_RECIPE_KEY);
    const update = { ...value, version: 2, note: '新版' };
    expect(savePersonalRecipes(JSON.stringify({ version: 1, recipes: [update] }), { getItem: store.getItem,
      setItem: () => { throw new Error('quota'); } }).ok).toBe(false);
    expect(listPersonalZoneRecipes()).toEqual([value]);
    expect(store.getItem(PERSONAL_RECIPE_KEY)).toBe(before);
  });
  it('refuses same-version content replacement and leaves an invalid import atomic', () => {
    const value = copy(); const store = storage();
    expect(savePersonalRecipes(JSON.stringify({ version: 1, recipes: [value] }), store).ok).toBe(true);
    expect(savePersonalRecipes(JSON.stringify({ version: 1, recipes: [{ ...value, note: '变更' }] }), store).ok).toBe(false);
    expect(savePersonalRecipes(JSON.stringify({ version: 1, recipes: [value, value] }), store).ok).toBe(false);
    expect(listPersonalZoneRecipes()).toEqual([value]);
  });
});
