import { describe, expect, it } from 'vitest';
import { isPlanOutcomeCurrent, type PlanOutcomeBaseline, type PlanOutcomeCurrentTarget } from './plan-outcome-guard';
import type { PlanFacility, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

const UUID_A = '11111111-1111-1111-1111-111111111111';

function facility(overrides: Partial<PlanFacility> = {}): PlanFacility {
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

function makePlan(overrides: Partial<SitePlanData> = {}): SitePlanData {
  return {
    schemaVersion: 1,
    boundary: [],
    zones: [],
    facilities: [],
    routes: [],
    nodes: [],
    workers: [],
    ...overrides,
  };
}

const current: PlanOutcomeCurrentTarget = {
  plan: makePlan({ facilities: [facility()] }),
  revision: 3,
};

describe('isPlanOutcomeCurrent（plan 结果快照当前性守卫）', () => {
  it('快照 plan 缺省 → 判历史（false）', () => {
    expect(isPlanOutcomeCurrent({ revision: 3 }, current)).toBe(false);
    expect(isPlanOutcomeCurrent({ plan: null, revision: 3 }, current)).toBe(false);
  });

  it('快照 revision 缺省 → 判历史（false）', () => {
    expect(isPlanOutcomeCurrent({ plan: current.plan }, current)).toBe(false);
    expect(isPlanOutcomeCurrent({ plan: current.plan, revision: null }, current)).toBe(false);
  });

  it('revision 不等 → 判历史（false）', () => {
    const baseline: PlanOutcomeBaseline = { plan: current.plan, revision: 2 };
    expect(isPlanOutcomeCurrent(baseline, current)).toBe(false);
  });

  it('revision 为非有限数（NaN / Infinity）→ 判历史（false）', () => {
    expect(isPlanOutcomeCurrent({ plan: current.plan, revision: NaN }, current)).toBe(false);
    expect(isPlanOutcomeCurrent({ plan: current.plan, revision: Number.POSITIVE_INFINITY }, current)).toBe(false);
  });

  it('revision 相等但 plan 内容被改动 → 判历史（false）', () => {
    const changed: PlanOutcomeBaseline = {
      plan: makePlan({ facilities: [facility({ position: { x: 9, y: 9 } })] }),
      revision: 3,
    };
    expect(isPlanOutcomeCurrent(changed, current)).toBe(false);
  });

  it('revision 相等且 plan 内容全等 → 当前（true）', () => {
    const baseline: PlanOutcomeBaseline = { plan: makePlan({ facilities: [facility()] }), revision: 3 };
    expect(isPlanOutcomeCurrent(baseline, current)).toBe(true);
  });

  it('revision 下界 0 有效：相等且全等 → 当前（true），不误判为缺省', () => {
    const zero: PlanOutcomeCurrentTarget = { plan: makePlan({ facilities: [facility()] }), revision: 0 };
    expect(isPlanOutcomeCurrent({ plan: zero.plan, revision: 0 }, zero)).toBe(true);
  });
});
