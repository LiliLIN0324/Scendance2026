import { beforeAll, expect, it } from 'vitest';
import { createStarterOutdoorPlan } from './outdoor-project-store';
import { createRecipeZoneRule } from './smart-zone-layout';
import { loadRecipeCatalog, zoneRecipeById } from './event-recipes/registry';
import { fillZone } from './event-recipes/layout/fill';
import { applyRecipeZoneEdit, readRecipeZoneEdit } from './outdoor-recipe-edits';
import type { PlanZone } from '../../../../supabase/functions/_shared/site-plan';
import { restoreOutdoorFlow } from './outdoor-flow-restore';

beforeAll(async () => { await loadRecipeCatalog(); });
async function fixture() {
  const recipe = zoneRecipeById('zone-dining')!;
  const zone: PlanZone = { id: '11111111-1111-4111-8111-111111111111', name: '餐饮区', semantic: recipe.semantic, purpose: recipe.purpose,
    polygon: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }], notes: '' };
  const plan = { ...createStarterOutdoorPlan(), boundary: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }], zones: [zone] };
  const binding = { id: recipe.id, version: recipe.version, params: {}, seed: 7 };
  const output = fillZone(recipe, binding, { plan, zone, polygon: zone.polygon, frontDeg: 90, catalog: await loadRecipeCatalog() });
  return { plan: { ...plan, facilities: output.facilities }, rules: { [zone.id]: createRecipeZoneRule(binding, output.managed, 90) }, zone };
}

it('parses explicit named metric moves and area percentages without guessing screen directions', async () => {
  const { plan, rules, zone } = await fixture();
  expect(readRecipeZoneEdit(plan, rules, '把餐饮区往东移2米')).toEqual({ zoneId: zone.id, shiftEastM: 2 });
  expect(readRecipeZoneEdit(plan, rules, '餐饮区面积缩小20%')).toEqual({ zoneId: zone.id, areaScale: 0.8 });
  expect(readRecipeZoneEdit(plan, rules, '餐饮区向右一点')).toBeNull();
  expect(() => readRecipeZoneEdit(plan, rules, '餐饮区面积缩小100%')).toThrow();
});

it('moves zone contents together and leaves unrelated objects and the original input untouched', async () => {
  const { plan, rules, zone } = await fixture();
  const before = JSON.stringify(plan);
  const result = await applyRecipeZoneEdit(plan, rules, { zoneId: zone.id, shiftEastM: 2 });
  expect(JSON.stringify(plan)).toBe(before);
  expect(result.plan.zones[0]!.polygon[0]!.x).toBe(12);
  expect(result.plan.facilities.length).toBeGreaterThan(0);
  expect(result.rules[zone.id]!.recipe).toEqual(rules[zone.id]!.recipe);
});

it('rejects moving any zone with a locked facility before changing geometry', async () => {
  const { plan, rules, zone } = await fixture();
  plan.facilities[0] = { ...plan.facilities[0]!, locked: true };
  await expect(applyRecipeZoneEdit(plan, rules, { zoneId: zone.id, shiftEastM: 2 })).rejects.toThrow('锁定');
});

it('preserves the activity and real guest input when restoring a saved brief', () => {
  const { state } = restoreOutdoorFlow({ raw: { scope: 'saved', stage: 'zones', brief: { event: '集市', guests: 120, zones: [], items: [], people: [] } },
    scope: 'saved', stages: ['zones'] });
  expect(state.brief.event).toBe('集市');
  expect(state.brief.guests).toBe(120);
});
