import { describe, expect, it } from 'vitest';
import { classifyPlanPlacementDiff, type PlanPlacementDiff } from './plan-placement-diff';
import type { PlanFacility, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

const UUID_A = '11111111-1111-1111-1111-111111111111';
const UUID_B = '22222222-2222-2222-2222-222222222222';
const UUID_C = '33333333-3333-3333-3333-333333333333';

function facility(id: string, overrides: Partial<PlanFacility> = {}): PlanFacility {
  return {
    id,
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

describe('classifyPlanPlacementDiff（plan 批次放置差集守卫）', () => {
  it('两份内容全等 → unchanged', () => {
    const before = makePlan({ facilities: [facility(UUID_A)] });
    const after = makePlan({ facilities: [facility(UUID_A)] });
    expect(classifyPlanPlacementDiff(before, after)).toEqual({ kind: 'unchanged' });
  });

  it('恰好新增一件设施、其余不变 → single-add（自动识别新 id）', () => {
    const before = makePlan({ facilities: [facility(UUID_A)] });
    const after = makePlan({ facilities: [facility(UUID_A), facility(UUID_B, { position: { x: 4, y: 5 } })] });
    expect(classifyPlanPlacementDiff(before, after)).toEqual({ kind: 'single-add', id: UUID_B });
  });

  it('传入匹配的 placedId → single-add；id 不匹配 → id-mismatch', () => {
    const before = makePlan({ facilities: [facility(UUID_A)] });
    const after = makePlan({ facilities: [facility(UUID_A), facility(UUID_B)] });
    expect(classifyPlanPlacementDiff(before, after, UUID_B)).toEqual({ kind: 'single-add', id: UUID_B });
    expect(classifyPlanPlacementDiff(before, after, UUID_C)).toEqual({ kind: 'other-change', reason: 'id-mismatch' });
  });

  it('新增两件 → multiple-adds', () => {
    const before = makePlan({ facilities: [facility(UUID_A)] });
    const after = makePlan({ facilities: [facility(UUID_A), facility(UUID_B), facility(UUID_C)] });
    expect(classifyPlanPlacementDiff(before, after)).toEqual({ kind: 'other-change', reason: 'multiple-adds' });
  });

  it('移除一件 → removed-entity', () => {
    const before = makePlan({ facilities: [facility(UUID_A), facility(UUID_B)] });
    const after = makePlan({ facilities: [facility(UUID_A)] });
    expect(classifyPlanPlacementDiff(before, after)).toEqual({ kind: 'other-change', reason: 'removed-entity' });
  });

  it('既有件被改位置 → mutated-existing（剥离新增件后仍不全等）', () => {
    const before = makePlan({ facilities: [facility(UUID_A, { position: { x: 1, y: 2 } })] });
    const after = makePlan({
      facilities: [facility(UUID_A, { position: { x: 9, y: 9 } }), facility(UUID_B)],
    });
    expect(classifyPlanPlacementDiff(before, after)).toEqual({ kind: 'other-change', reason: 'mutated-existing' });
  });

  it('非集合字段（boundary）被改动 → mutated-existing', () => {
    const before = makePlan({ boundary: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    const after = makePlan({
      boundary: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }],
      facilities: [facility(UUID_B)],
    });
    expect(classifyPlanPlacementDiff(before, after)).toEqual({ kind: 'other-change', reason: 'mutated-existing' });
  });

  it('新增件落在分区集合 → single-add', () => {
    const before = makePlan();
    const after = makePlan({
      zones: [{ id: UUID_A, semantic: 'stage', name: '舞台', notes: '', polygon: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }] }],
    });
    const diff: PlanPlacementDiff = classifyPlanPlacementDiff(before, after);
    expect(diff).toEqual({ kind: 'single-add', id: UUID_A });
  });

  it('没有新增实体、仅既有件变化 → no-add', () => {
    const before = makePlan({ facilities: [facility(UUID_A, { name: '旧名' })] });
    const after = makePlan({ facilities: [facility(UUID_A, { name: '新名' })] });
    expect(classifyPlanPlacementDiff(before, after)).toEqual({ kind: 'other-change', reason: 'no-add' });
  });
});
