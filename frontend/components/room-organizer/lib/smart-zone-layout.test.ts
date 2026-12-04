import { describe, expect, it } from 'vitest';
import { sitePlanDataSchema, type PlanFacility, type PlanPoint, type SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { facilityFootprintRing, facilityPlacementIssues } from './site-plan-facilities';
import { planPointInRing, planRingsOverlap } from './site-plan-editing';
import {
  SMART_ZONE_MAX_ITEMS,
  computeSmartZoneLayout,
  defaultSmartZoneConfig,
  parseSmartZoneState,
  type SmartZoneConfig,
  type SmartZonePattern,
  type SmartZoneRule,
} from './smart-zone-layout';

const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const ZONE = id(1), OTHER_ZONE = id(2), LOWER = id(3), UPPER = id(4);
function rect(w: number, h: number, x = 0, y = 0): PlanPoint[] {
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}
function facility(patch: Partial<PlanFacility> = {}): PlanFacility {
  return { id: id(10), templateId: 'oneplan:chair', name: '选定座椅', position: { x: 80, y: 80 },
    rotationDeg: 0, size: { width: 1, depth: 1 }, notes: '供应商确认的实际型号',
    sourceAssetId: 'my-real-asset', modelOverride: 'my-real-model', unitPrice: 25, vendorName: '既有供应商', ...patch };
}
function base(ring = rect(10, 8)): SitePlanData {
  return { schemaVersion: 1, boundary: rect(200, 200, -50, -50),
    zones: [{ id: ZONE, semantic: 'audience', name: '观众区', polygon: ring, notes: '' }],
    facilities: [], routes: [], nodes: [], workers: [] };
}
function rule(config: Partial<SmartZoneConfig> = {}, prototype = facility()): SmartZoneRule {
  return { config: { ...defaultSmartZoneConfig('seating'), gapM: 0, rowGapM: 0, aisleM: 0, insetM: 0, ...config },
    prototype, managed: {} };
}
function generate(ring = rect(10, 8), currentRule = rule(), plan = base(ring)) {
  return computeSmartZoneLayout(plan, ZONE, ring, currentRule);
}

describe('smart zone geometry and stable slots', () => {
  it('expands and shrinks the count while retaining surviving IDs and real model metadata', () => {
    const initial = generate(rect(4, 3));
    expect(initial.stats.count).toBe(12);
    const grown = computeSmartZoneLayout(initial.plan, ZONE, rect(6, 3), initial.rule);
    expect(grown.stats.count).toBe(18);
    expect(grown.rule.managed['r0:s:0']!.id).toBe(initial.rule.managed['r0:s:0']!.id);
    const shrunk = computeSmartZoneLayout(grown.plan, ZONE, rect(3, 3), grown.rule);
    expect(shrunk.stats.count).toBe(9);
    expect(shrunk.rule.managed['r0:s:0']!.id).toBe(initial.rule.managed['r0:s:0']!.id);
    for (const item of shrunk.plan.facilities) {
      expect(item).toMatchObject({ templateId: 'oneplan:chair', sourceAssetId: 'my-real-asset',
        modelOverride: 'my-real-model', unitPrice: 25, vendorName: '既有供应商', size: { width: 1, depth: 1 } });
    }
    expect(sitePlanDataSchema.safeParse(shrunk.plan).success).toBe(true);
  });

  it('moves the entire automatic layout and produces identical IDs for preview and commit', () => {
    const initial = generate(rect(4, 3));
    const moved = computeSmartZoneLayout(initial.plan, ZONE, rect(4, 3, 10, 5), initial.rule);
    for (const [slot, item] of Object.entries(moved.rule.managed)) {
      expect(item.id).toBe(initial.rule.managed[slot]!.id);
      expect(item.position.x).toBeCloseTo(initial.rule.managed[slot]!.position.x + 10);
      expect(item.position.y).toBeCloseTo(initial.rule.managed[slot]!.position.y + 5);
    }
    expect(generate().plan).toEqual(generate().plan);
  });

  it.each<SmartZonePattern>(['seating', 'banquet', 'booths'])('%s uses the selected prototype dimensions without inventing extra furniture', pattern => {
    const result = generate(rect(10, 8), rule({ pattern }, facility({ size: { width: 2.5, depth: 2 } })));
    expect(result.stats.count).toBe(16);
    expect(result.plan.facilities.every(item => item.sourceAssetId === 'my-real-asset')).toBe(true);
    expect(new Set(result.plan.facilities.map(item => item.templateId))).toEqual(new Set(['oneplan:chair']));
  });

  it('checks whole footprints inside concave polygons, including edges crossing a notch', () => {
    const concave = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 4.5, y: 8 },
      { x: 4.5, y: 2 }, { x: 3.5, y: 2 }, { x: 3.5, y: 8 }, { x: 0, y: 8 }];
    const result = generate(concave, rule({}, facility({ size: { width: 3, depth: 3 } })));
    expect(result.stats.count).toBeGreaterThan(0);
    for (const item of result.plan.facilities) expect(facilityPlacementIssues(facilityFootprintRing(item), concave)).toEqual([]);
  });

  it('reserves an actual central aisle and edge inset', () => {
    const config = { gapM: 0.1, rowGapM: 0.2, aisleM: 2, insetM: 0.5 };
    const result = generate(rect(10, 8), rule(config));
    const aisle = rect(2, 8, 4, 0);
    expect(result.stats.count).toBeGreaterThan(0);
    for (const item of result.plan.facilities) {
      const fp = facilityFootprintRing(item);
      expect(planRingsOverlap(fp, aisle)).toBe(false);
      expect(facilityPlacementIssues(fp, rect(9, 7, 0.5, 0.5))).toEqual([]);
    }
  });

  it('supports arbitrary rotation without changing dimensions or overlapping generated slots', () => {
    const result = generate(rect(10, 8), rule({ rotationDeg: 33, gapM: 0.2, rowGapM: 0.2 }));
    expect(result.stats.count).toBeGreaterThan(0);
    result.plan.facilities.forEach((item, index, items) => {
      expect(item.rotationDeg).toBe(33);
      expect(facilityPlacementIssues(facilityFootprintRing(item), rect(10, 8))).toEqual([]);
      for (const other of items.slice(index + 1)) expect(planRingsOverlap(facilityFootprintRing(item), facilityFootprintRing(other))).toBe(false);
    });
  });
});

describe('smart zones preserve human edits and ownership', () => {
  it('retains locked instances at their absolute position even when the zone moves away', () => {
    const initial = generate(rect(4, 3));
    const locked = { ...initial.plan.facilities[0]!, locked: true };
    const plan = { ...initial.plan, facilities: initial.plan.facilities.map(item => item.id === locked.id ? locked : item) };
    const result = computeSmartZoneLayout(plan, ZONE, rect(4, 3, 10, 0), initial.rule);
    expect(result.plan.facilities.find(item => item.id === locked.id)).toBe(locked);
    expect(Object.values(result.rule.managed).some(item => item.id === locked.id)).toBe(false);
    expect(result.stats.preserved).toBe(1);
    expect(result.stats.outside).toBe(1);
  });

  it.each([
    { position: { x: 20, y: 20 } },
    { rotationDeg: 45 },
    { size: { width: 2, depth: 1 } },
    { zoneId: OTHER_ZONE },
  ] satisfies Partial<PlanFacility>[])('detaches a manual transform or reassignment without overwriting it: %o', patch => {
    const initial = generate(rect(4, 3));
    const manual = { ...initial.plan.facilities[0]!, ...patch };
    const current = { ...initial.plan, facilities: initial.plan.facilities.map(item => item.id === manual.id ? manual : item) };
    const result = computeSmartZoneLayout(current, ZONE, rect(6, 3), initial.rule);
    expect(result.plan.facilities.find(item => item.id === manual.id)).toBe(manual);
    expect(Object.values(result.rule.managed).some(item => item.id === manual.id)).toBe(false);
    expect(result.rule.excludedSlots).toContain('r0:s:0');
  });

  it('keeps a human deletion excluded after successive reflows and serialization', () => {
    const initial = generate(rect(4, 3));
    const removed = initial.rule.managed['r0:s:0']!;
    const current = { ...initial.plan, facilities: initial.plan.facilities.filter(item => item.id !== removed.id) };
    const first = computeSmartZoneLayout(current, ZONE, rect(4, 3), initial.rule);
    expect(first.stats.count).toBe(11);
    const restored = parseSmartZoneState(JSON.parse(JSON.stringify({ [ZONE]: first.rule })), first.plan)[ZONE]!;
    const again = computeSmartZoneLayout(first.plan, ZONE, rect(4, 3), restored);
    expect(again.stats.count).toBe(11);
    expect(again.rule.managed['r0:s:0']).toBeUndefined();
  });

  it('preserves per-instance price, model, notes and supplier edits when the slot moves', () => {
    const initial = generate(rect(4, 3));
    const changed = { ...initial.plan.facilities[0]!, unitPrice: 137, vendorName: '人工供应商', modelOverride: 'another-real-model', notes: '人工备注' };
    const current = { ...initial.plan, facilities: initial.plan.facilities.map(item => item.id === changed.id ? changed : item) };
    const result = computeSmartZoneLayout(current, ZONE, rect(4, 3, 10, 0), initial.rule);
    expect(result.plan.facilities.find(item => item.id === changed.id)).toMatchObject({
      unitPrice: 137, vendorName: '人工供应商', modelOverride: 'another-real-model', notes: '人工备注', position: { x: 10.5, y: 0.5 },
    });
  });

  it('switches selected material without combining the old model and price with new dimensions', () => {
    const initial = generate(rect(8, 6));
    const replacement = facility({ id: id(71), templateId: 'oneplan:table', name: '选定桌子',
      size: { width: 2, depth: 2 }, sourceAssetId: 'real-table', modelOverride: 'real-table-model',
      unitPrice: 300, vendorName: '桌子供应商', inDate: '2026-12-04' });
    const changedRule = { ...initial.rule, prototype: replacement };
    const switched = computeSmartZoneLayout(initial.plan, ZONE, rect(8, 6), changedRule);
    expect(switched.rule.managed['r0:s:0']!.id).toBe(initial.rule.managed['r0:s:0']!.id);
    expect(switched.stats.count).toBe(12);
    for (const item of Object.values(switched.rule.managed)) expect(item).toMatchObject({
      templateId: 'oneplan:table', name: '选定桌子', size: { width: 2, depth: 2 },
      sourceAssetId: 'real-table', modelOverride: 'real-table-model', unitPrice: 300,
      vendorName: '桌子供应商', inDate: '2026-12-04',
    });
    const noPrice = { ...replacement, id: id(72) };
    delete noPrice.unitPrice;
    delete noPrice.vendorName;
    const cleared = computeSmartZoneLayout(switched.plan, ZONE, rect(8, 6), { ...switched.rule, prototype: noPrice });
    expect(cleared.plan.facilities.every(item => item.unitPrice === undefined && item.vendorName === undefined)).toBe(true);
  });

  it('initializes legacy prototype markers without erasing individual manual model overrides', () => {
    const initial = generate(rect(4, 3));
    const changed = { ...initial.plan.facilities[0]!, modelOverride: 'individual-override' };
    const current = { ...initial.plan, facilities: initial.plan.facilities.map(item => item.id === changed.id ? changed : item) };
    const { prototypeIdentity: _identity, ...legacy } = initial.rule;
    const result = computeSmartZoneLayout(current, ZONE, rect(4, 3), legacy);
    expect(result.plan.facilities.find(item => item.id === changed.id)!.modelOverride).toBe('individual-override');
    const again = computeSmartZoneLayout(result.plan, ZONE, rect(4, 3, 10, 0), result.rule);
    expect(again.plan.facilities.find(item => item.id === changed.id)!.modelOverride).toBe('individual-override');
  });

  it('never recycles other rules, unmanaged items or their business properties', () => {
    const initial = generate(rect(4, 3));
    const unrelated = facility({ id: id(90), zoneId: ZONE, allocationKey: 'other-owner:slot', position: { x: 0.5, y: 0.5 }, locked: true });
    const current = { ...initial.plan, facilities: [...initial.plan.facilities, unrelated] };
    const result = computeSmartZoneLayout(current, ZONE, rect(1, 1), initial.rule);
    expect(result.plan.facilities).toContain(unrelated);
    expect(result.stats.preserved).toBe(1);
    expect(unrelated.allocationKey).toBe('other-owner:slot');
  });

  it('does not mutate the plan or supplied rule while computing a preview', () => {
    const plan = base(), settings = rule();
    const before = JSON.stringify({ plan, settings });
    generate(rect(6, 6), settings, plan);
    expect(JSON.stringify({ plan, settings })).toBe(before);
  });
});

describe('smart zone obstacles and layers', () => {
  it('avoids existing facilities, buildings, indoor zones, full route width, entry nodes and workers', () => {
    const plan = base();
    const obstacle = facility({ id: id(20), position: { x: 0.5, y: 0.5 } });
    plan.facilities.push(obstacle);
    plan.buildings = [{ id: 'building', points: rect(2, 2, 2, 2) }];
    plan.zones.push({ id: OTHER_ZONE, semantic: 'indoor', name: '室内', polygon: rect(2, 2, 7, 5), notes: '' });
    plan.routes.push({ id: id(21), name: '通道', kind: 'pedestrian', points: [{ x: 5, y: 0 }, { x: 5, y: 8 }], widthM: 2, oneWay: false, notes: '' });
    plan.nodes.push({ id: id(22), name: '出口', kind: 'exit', position: { x: 9.5, y: 0.5 }, notes: '' });
    plan.workers.push({ id: id(23), role: '工作人员', count: 1, position: { x: 1.5, y: 6.5 }, notes: '' });
    const result = generate(rect(10, 8), rule(), plan);
    expect(result.stats.count).toBeGreaterThan(0);
    expect(result.stats.count).toBeLessThan(80);
    expect(result.plan.facilities).toContain(obstacle);
    for (const item of Object.values(result.rule.managed)) {
      const fp = facilityFootprintRing(item);
      for (const ring of [facilityFootprintRing(obstacle), plan.buildings[0]!.points, plan.zones[1]!.polygon, rect(2, 8, 4, 0)]) {
        expect(planRingsOverlap(fp, ring)).toBe(false);
      }
      expect(planPointInRing(plan.workers[0]!.position, fp)).toBe(false);
      expect(Math.hypot(item.position.x - 9.5, item.position.y - 0.5)).toBeGreaterThanOrEqual(Math.SQRT2 / 2 + 0.5);
    }
  });

  it('ignores facilities, indoor areas, routes, nodes and workers on another layer', () => {
    const plan = base();
    plan.levels = [{ id: LOWER, name: '一层' }, { id: UPPER, name: '二层' }];
    plan.facilities.push(facility({ levelId: UPPER, position: { x: 0.5, y: 0.5 } }));
    plan.zones.push({ id: OTHER_ZONE, semantic: 'indoor', name: '二层室内', levelId: UPPER, polygon: rect(10, 8), notes: '' });
    plan.routes.push({ id: id(21), name: '二层通道', kind: 'pedestrian', levelId: UPPER,
      points: [{ x: 5, y: 0 }, { x: 5, y: 8 }], widthM: 2, oneWay: false, notes: '' });
    plan.nodes.push({ id: id(22), name: '二层出口', kind: 'exit', levelId: UPPER, position: { x: 9.5, y: 0.5 }, notes: '' });
    plan.workers.push({ id: id(23), role: '二层工作人员', count: 1, levelId: UPPER, position: { x: 1.5, y: 6.5 }, notes: '' });
    const result = generate(rect(10, 8), rule(), plan);
    expect(result.stats.count).toBe(80);
    expect(sitePlanDataSchema.safeParse(result.plan).success).toBe(true);
  });

  it('stamps generated items onto the zone layer rather than the seed layer', () => {
    const plan = base();
    plan.levels = [{ id: LOWER, name: '一层' }, { id: UPPER, name: '二层' }];
    plan.zones[0]!.levelId = UPPER;
    const result = generate(rect(10, 8), rule({}, facility({ levelId: LOWER })), plan);
    expect(result.plan.facilities.every(item => item.levelId === UPPER)).toBe(true);
    expect(sitePlanDataSchema.safeParse(result.plan).success).toBe(true);
  });
});

describe('smart zone bounded computation and metadata', () => {
  it('retains a valid rule when no selected object fits, then restores it after reload and expansion', () => {
    const empty = generate(rect(1, 1), rule({}, facility({ size: { width: 3, depth: 3 } })));
    expect(empty.stats.count).toBe(0);
    const stored = parseSmartZoneState(JSON.parse(JSON.stringify({ [ZONE]: empty.rule })), empty.plan);
    expect(stored[ZONE]).toBeDefined();
    const grown = computeSmartZoneLayout(empty.plan, ZONE, rect(9, 9), stored[ZONE]!);
    expect(grown.stats.count).toBe(9);
  });

  it('caps generated items and respects the whole-plan facility limit', () => {
    const large = rect(1000, 1000);
    const plan = { ...base(large), boundary: large };
    const result = generate(large, rule(), plan);
    expect(result.plan.facilities).toHaveLength(SMART_ZONE_MAX_ITEMS);
    expect(result.stats.limited).toBe(true);
    const crowded = { ...base(), facilities: Array.from({ length: 1998 }, (_, n) => facility({ id: id(100 + n) })) };
    const capped = generate(rect(10, 8), rule(), crowded);
    expect(capped.plan.facilities).toHaveLength(2000);
    expect(capped.stats.limited).toBe(true);
  });

  it('bounds candidate work even when all candidate footprints are blocked', () => {
    const large = rect(1000, 1000);
    const plan = { ...base(large), boundary: large, buildings: [{ id: 'blocked', points: large }] };
    const result = generate(large, rule(), plan);
    expect(result.stats.count).toBe(0);
    expect(result.stats.limited).toBe(true);
  });

  it('terminates when an extremely shallow prototype fits many rows but no columns', () => {
    const tall = rect(1, 1000);
    const result = generate(tall, rule({}, facility({ size: { width: 2, depth: 0.000001 } })), base(tall));
    expect(result.stats.count).toBe(0);
    expect(result.stats.limited).toBe(false);
  });

  it('caps row and column iteration even for legal subnormal positive dimensions', () => {
    const result = generate(rect(10, 8), rule({}, facility({ size: { width: Number.MIN_VALUE, depth: Number.MIN_VALUE } })));
    expect(result.plan.facilities.length).toBeLessThanOrEqual(SMART_ZONE_MAX_ITEMS);
    expect(result.stats.limited).toBe(true);
  });

  it('uses the zone as the placement constraint while a site boundary is still absent', () => {
    const plan = { ...base(), boundary: [] };
    const result = generate(rect(10, 8), rule(), plan);
    expect(result.stats.count).toBe(80);
    expect(sitePlanDataSchema.safeParse(result.plan).success).toBe(true);
  });

  it.each([
    { gapM: Number.NaN }, { rowGapM: -1 }, { aisleM: Infinity }, { insetM: 50 }, { rotationDeg: 361 },
  ])('returns the original plan without deleting anything for invalid config %o', config => {
    const initial = generate(rect(4, 3));
    const bad = { ...initial.rule, config: { ...initial.rule.config, ...config } };
    const result = computeSmartZoneLayout(initial.plan, ZONE, rect(4, 3), bad);
    expect(result.plan).toBe(initial.plan);
    expect(result.stats.limited).toBe(false);
  });

  it('does not remove existing objects when polygon geometry or target zone is invalid', () => {
    const initial = generate(rect(4, 3));
    expect(computeSmartZoneLayout(initial.plan, ZONE, [{ x: 0, y: 0 }], initial.rule).plan).toBe(initial.plan);
    expect(computeSmartZoneLayout(initial.plan, OTHER_ZONE, rect(4, 3), initial.rule).plan).toBe(initial.plan);
  });

  it('ignores corrupt metadata rules, nonexistent zones and invalid managed snapshots without throwing', () => {
    const initial = generate(rect(4, 3));
    const valid = { [ZONE]: initial.rule };
    expect(parseSmartZoneState(valid, initial.plan)[ZONE]).toEqual(initial.rule);
    expect(parseSmartZoneState(valid, { ...initial.plan, zones: [] })).toEqual({});
    for (const value of [null, [], 1, { bad: initial.rule }, { [ZONE]: {} },
      { [ZONE]: { ...initial.rule, config: { ...initial.rule.config, gapM: -1 } } },
      { [ZONE]: { ...initial.rule, prototype: { ...initial.rule.prototype, sourceAssetId: '' } } },
      { [ZONE]: { ...initial.rule, managed: { ...initial.rule.managed, 'r0:s:0': { ...initial.rule.managed['r0:s:0']!, zoneId: OTHER_ZONE } } } },
      { [ZONE]: { ...initial.rule, excludedSlots: ['__proto__'] } },
      { [ZONE]: { ...initial.rule, prototypeIdentity: 'x'.repeat(1025) } },
    ]) expect(parseSmartZoneState(value)).toEqual({});
  });
});
