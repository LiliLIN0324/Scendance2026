import { describe, expect, it } from 'vitest';
import { sitePlanDataSchema } from '../supabase/functions/_shared/site-plan.ts';

const ZONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ITEM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
function fixture() {
  const polygon = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];
  const facility = { id: ITEM, zoneId: ZONE, allocationKey: `recipe:v1:${ZONE}:g1:table`, templateId: 'table', name: '桌',
    position: { x: 5, y: 5 }, rotationDeg: 0, size: { width: 2, depth: 1 }, notes: '' };
  return { schemaVersion: 1 as const, boundary: polygon, zones: [{ id: ZONE, semantic: 'functional' as const,
    name: '就餐', polygon, notes: '', recipe: { id: 'zone-dining', version: 1, params: { count: 1 }, seed: 0,
      frontDeg: 90, managed: { 'g1:table': facility }, excludedSlots: ['g2:table'] } }], facilities: [facility],
    routes: [{ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', purpose: 'road' as const, kind: 'pedestrian' as const,
      points: [{ x: 1, y: 1 }, { x: 1, y: 10 }], name: '步道', oneWay: false, widthM: 2, notes: '' }], nodes: [], workers: [] };
}
describe('user-reviewed SitePlan recipe contract', () => {
  it('round trips full identity/baseline and explicit road purpose without stripping fields', () => {
    const plan = fixture();
    expect(sitePlanDataSchema.parse(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
  });
  it('keeps deleted managed slots as baselines rather than requiring a physical duplicate', () => {
    expect(sitePlanDataSchema.safeParse({ ...fixture(), facilities: [] }).success).toBe(true);
  });
  it('reads legacy zones/routes without inventing metadata or upgrading old routes', () => {
    const plan = fixture();
    const { recipe: _recipe, ...zone } = plan.zones[0]!;
    const { purpose: _purpose, ...route } = plan.routes[0]!;
    const read = sitePlanDataSchema.parse({ ...plan, zones: [{ ...zone, semantic: 'reserved' }], routes: [route] });
    expect(read.zones[0]).not.toHaveProperty('recipe');
    expect(read.routes[0]).not.toHaveProperty('purpose');
  });
  it.each(['zoneId', 'allocationKey'] as const)('rejects invalid %s in a managed slot', key => {
    const plan = fixture();
    plan.zones[0]!.recipe.managed['g1:table']![key] = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    expect(sitePlanDataSchema.safeParse(plan).success).toBe(false);
  });
  it.each([0, -1, 1.5, Number.NaN])('rejects invalid version %s', version => {
    const plan = fixture(); plan.zones[0]!.recipe.version = version;
    expect(sitePlanDataSchema.safeParse(plan).success).toBe(false);
  });
  it('rejects unknown fields and expression payloads instead of executing them', () => {
    const plan = fixture();
    expect(sitePlanDataSchema.safeParse({ ...plan, arbitraryRecipeStore: {} }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...plan, zones: [{ ...plan.zones[0], recipe: { ...plan.zones[0]!.recipe,
      params: { count: 'fetch(secret)' } } }] }).success).toBe(false);
  });
});
