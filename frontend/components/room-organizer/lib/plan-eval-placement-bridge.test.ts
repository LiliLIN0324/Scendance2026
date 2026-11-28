import { describe, expect, it } from 'vitest';
import { resolveEvalPlacements, type EvalPlacementBridgeInput } from './plan-eval-placement-bridge';
import type { PlanFacility, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import type { ZoneFurniturePlacement } from '../../../lib/plan-approve';

const UUID_A = '11111111-1111-1111-1111-111111111111';
const UUID_B = '22222222-2222-2222-2222-222222222222';

function makeFacility(overrides: Partial<PlanFacility> = {}): PlanFacility {
  return {
    id: UUID_A,
    templateId: 'dining-table',
    name: '主桌',
    position: { x: 1, y: 2 },
    rotationDeg: 0,
    size: { width: 1.8, depth: 1.8 },
    ...overrides,
  } as PlanFacility;
}

function makePlan(facilities: readonly PlanFacility[]): SitePlanData {
  return { facilities } as unknown as SitePlanData;
}

function makeLegacyPlacement(overrides: Partial<ZoneFurniturePlacement> = {}): ZoneFurniturePlacement {
  return {
    spec: { type: 'dining-table', name: '旧桌', category: '', width: 1.8, depth: 1.8, height: 0, color: '', icon: '' },
    x: 2,
    z: -1,
    rotation: 0,
    zoneId: 'z1',
    zoneType: 'roundtable',
    ...overrides,
  };
}

describe('plan-eval-placement-bridge（S4 试算层入参分流）', () => {
  it('bound plan：输出适配器投影的实际件，形状/坐标/类型来自 plan facility', () => {
    const facility = makeFacility({
      id: UUID_A,
      templateId: 'dining-chair',
      name: '餐椅',
      position: { x: 3, y: -2 },
      rotationDeg: 90,
      size: { width: 0.5, depth: 0.5 },
      zoneId: UUID_B,
    });
    const legacy = [makeLegacyPlacement()];

    const placements = resolveEvalPlacements({ plan: makePlan([facility]), legacyPlacements: legacy });

    expect(placements).toHaveLength(1);
    const out = placements[0]!;
    expect(out.spec.type).toBe('dining-chair');
    expect(out.spec.name).toBe('餐椅');
    expect(out.spec.width).toBe(0.5);
    expect(out.spec.depth).toBe(0.5);
    expect(out.x).toBe(3);
    expect(out.z).toBe(2);
    expect(out.rotation).toBeCloseTo(-Math.PI / 2, 12);
    expect(out.zoneId).toBe(UUID_B);
  });

  it('plan=null：legacy placements 原样回落，引用与内容都不变', () => {
    const legacy = [makeLegacyPlacement({ x: 4 }), makeLegacyPlacement({ x: -4 })];

    const placements = resolveEvalPlacements({ plan: null, legacyPlacements: legacy });

    expect(placements).toBe(legacy);
    expect(placements).toEqual(legacy);
  });

  it('bound 态空 facilities：输出空数组，不补占位件', () => {
    const placements = resolveEvalPlacements({
      plan: makePlan([]),
      legacyPlacements: [makeLegacyPlacement()],
    });
    expect(placements).toEqual([]);
  });

  it('bound 态 facilities 缺省（旧数据）：按空数组处理，不读 plan 其他字段', () => {
    const plan = { facilities: undefined } as unknown as SitePlanData;
    const placements = resolveEvalPlacements({ plan, legacyPlacements: [makeLegacyPlacement()] });
    expect(placements).toEqual([]);
  });

  it('不合格件不进结果，沿用适配器既有跳过口径；入参不被 mutate', () => {
    const good = makeFacility({ id: UUID_A, name: '圆桌' });
    const badSize = makeFacility({ id: UUID_B, name: '超小件', size: { width: 0, depth: 1 } });
    const badPos = makeFacility({ id: UUID_B, name: '无坐标', position: { x: NaN, y: 1 } });
    const inputFacilities = [good, badSize, badPos];
    const legacy = [makeLegacyPlacement()];
    const snapshotPlan = JSON.stringify(makePlan(inputFacilities));
    const snapshotLegacy = JSON.stringify(legacy);

    const placements = resolveEvalPlacements({ plan: makePlan(inputFacilities), legacyPlacements: legacy });

    expect(placements).toHaveLength(1);
    expect(placements[0]!.spec.name).toBe('圆桌');
    expect(JSON.stringify(makePlan(inputFacilities))).toBe(snapshotPlan);
    expect(JSON.stringify(legacy)).toBe(snapshotLegacy);
  });

  it('opts.zoneTypeFor 透传给适配器；缺省 zoneType 回落 reserved', () => {
    const facility = makeFacility();
    const withoutOpts = resolveEvalPlacements({ plan: makePlan([facility]), legacyPlacements: [] });
    expect(withoutOpts[0]!.zoneType).toBe('reserved');

    const withOpts = resolveEvalPlacements({
      plan: makePlan([facility]),
      legacyPlacements: [],
      opts: { zoneTypeFor: () => 'checkin' },
    });
    expect(withOpts[0]!.zoneType).toBe('checkin');
  });

  it('legacy 回落路径不被投影改写：bound 态之外不读取 plan.facilities', () => {
    const legacy = [makeLegacyPlacement({ zoneId: 'legacy-zone', zoneType: 'rest' })];
    const placements = resolveEvalPlacements({ plan: null, legacyPlacements: legacy } as EvalPlacementBridgeInput);
    expect(placements[0]!.zoneId).toBe('legacy-zone');
    expect(placements[0]!.zoneType).toBe('rest');
  });
});
