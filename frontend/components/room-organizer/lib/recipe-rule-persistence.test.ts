import { beforeAll, describe, expect, it } from 'vitest';
import { sitePlanDataSchema } from '../../../../supabase/functions/_shared/site-plan';
import { loadRecipeCatalog, zoneRecipeById } from './event-recipes/registry';
import { createStarterOutdoorPlan } from './outdoor-project-store';
import { computeSmartZoneLayout, createRecipeZoneRule, parseSmartZoneState, withRecipeZoneRules } from './smart-zone-layout';

const ZONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
beforeAll(async () => { await loadRecipeCatalog(); });
function fixture() {
  const polygon = [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 20 }, { x: 0, y: 20 }];
  const recipe = zoneRecipeById('zone-dining')!;
  const plan = { ...createStarterOutdoorPlan(), boundary: polygon,
    zones: [{ id: ZONE, name: '就餐', semantic: recipe.semantic, purpose: recipe.purpose, polygon, notes: '' }],
    facilities: [], routes: [], nodes: [], workers: [] };
  const rule = createRecipeZoneRule({ id: recipe.id, version: recipe.version, params: { count: 2 }, seed: 7 }, {}, 90);
  return { plan, polygon, rule };
}
describe('recipe rules survive canonical plan round trips', () => {
  it('generates real components and restores the same baseline from cloud/share plan data alone', () => {
    const { plan, polygon, rule } = fixture();
    const result = computeSmartZoneLayout(plan, ZONE, polygon, rule);
    expect(result.plan.facilities.length).toBeGreaterThan(2);
    const saved = withRecipeZoneRules(result.plan, { [ZONE]: result.rule });
    const read = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(saved)));
    expect(parseSmartZoneState(undefined, read)[ZONE]).toEqual(result.rule);
    expect(read.facilities).toEqual(result.plan.facilities);
  });
  it('does not resurrect a deleted component after save, refresh and repeated reflow', () => {
    const { plan, polygon, rule } = fixture();
    const first = computeSmartZoneLayout(plan, ZONE, polygon, rule);
    const removed = first.plan.facilities[0]!;
    const edited = { ...first.plan, facilities: first.plan.facilities.filter(item => item.id !== removed.id) };
    const next = computeSmartZoneLayout(edited, ZONE, polygon, first.rule);
    const saved = sitePlanDataSchema.parse(withRecipeZoneRules(next.plan, { [ZONE]: next.rule }));
    const restored = parseSmartZoneState(undefined, saved)[ZONE]!;
    const again = computeSmartZoneLayout(saved, ZONE, polygon, restored);
    expect(again.plan.facilities.some(item => item.id === removed.id)).toBe(false);
    expect(again.rule.excludedSlots?.length).toBeGreaterThan(0);
  });
  it('keeps manually moved and locked furniture fixed', () => {
    const { plan, polygon, rule } = fixture();
    const first = computeSmartZoneLayout(plan, ZONE, polygon, rule);
    const held = first.plan.facilities[0]!;
    const edited = { ...first.plan, facilities: first.plan.facilities.map(item => item.id === held.id
      ? { ...item, locked: true, position: { x: item.position.x + 0.1, y: item.position.y } } : item) };
    const next = computeSmartZoneLayout(edited, ZONE, polygon, first.rule);
    expect(next.plan.facilities.find(item => item.id === held.id)).toEqual(edited.facilities.find(item => item.id === held.id));
  });
  it('rejects foreign slot ownership and invalid versions; disabling retains physical furniture', () => {
    const { plan, polygon, rule } = fixture();
    const first = computeSmartZoneLayout(plan, ZONE, polygon, rule);
    const saved = withRecipeZoneRules(first.plan, { [ZONE]: first.rule });
    const corrupt = structuredClone(saved);
    Object.values(corrupt.zones[0]!.recipe!.managed)[0]!.zoneId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    expect(sitePlanDataSchema.safeParse(corrupt).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...saved, zones: [{ ...saved.zones[0], recipe: { ...saved.zones[0]!.recipe, version: 0 } }] }).success).toBe(false);
    const manual = withRecipeZoneRules(saved, {});
    expect(manual.zones[0]).not.toHaveProperty('recipe');
    expect(manual.facilities).toEqual(saved.facilities);
  });
});
