import { describe, expect, it } from 'vitest';
import {
  evaluateLayout,
  hardViolations,
  isFlame,
  isStage,
  isStall,
  isTent,
  unsupportedReason,
} from './evaluate';
import type { CorpusRule, Evaluation } from './types';

function rule(id: string, check: string, severity: CorpusRule['severity'] = 'hard'): CorpusRule {
  return {
    id,
    scope: 'test',
    zh: '',
    en: '',
    thresholds: [],
    check,
    spec: '',
    severity,
    runtime: 'static',
    sourceLevel: 'A',
    source: '',
    conflictWith: [],
    promptCore: false,
  };
}

const facility = (templateId: string) => ({
  id: `f-${templateId}`,
  templateId,
  name: templateId,
  position: { x: 0, y: 0 },
  rotationDeg: 0,
  size: { width: 2, depth: 2 },
});

describe('设施类别正则判定', () => {
  it('isStall 匹配摊位模板，不匹配舞台', () => {
    expect(isStall(facility('booth-01'))).toBe(true);
    expect(isStall(facility('market-stall-a'))).toBe(true);
    expect(isStall(facility('stage-main'))).toBe(false);
  });

  it('isFlame 匹配明火/餐饮模板', () => {
    expect(isFlame(facility('food-truck'))).toBe(true);
    expect(isFlame(facility('kitchen-trailer'))).toBe(true);
    expect(isFlame(facility('booth-01'))).toBe(false);
  });

  it('isTent 匹配帐篷类模板', () => {
    expect(isTent(facility('tent-a'))).toBe(true);
    expect(isTent(facility('yurt-1'))).toBe(true);
    expect(isTent(facility('booth-01'))).toBe(false);
  });

  it('isStage 匹配舞台模板', () => {
    expect(isStage(facility('stage-main'))).toBe(true);
    expect(isStage(facility('booth-01'))).toBe(false);
  });
});

describe('unsupportedReason 原因码分类', () => {
  it.each([
    ['free_width', 'needs-raster'],
    ['water_depth', 'needs-water-depth'],
    ['slope', 'needs-elevation'],
    ['cover_ratio', 'needs-canopy'],
    ['wind_speed', 'needs-runtime-sensor'],
    ['sun_hours', 'needs-season-simulation'],
    ['surfacing', 'needs-surface-data'],
    ['hydrant', 'needs-fixture-typing'],
    ['aisle_envelope', 'needs-aisle-semantics'],
    ['reachable', 'needs-route-topology'],
    ['angle(seat_front', 'needs-orientation-semantics'],
  ])('check 含 %s 归为 %s', (check, reason) => {
    expect(unsupportedReason(rule('X', check))).toBe(reason);
  });

  it('无特征关键词兜底 needs-metadata', () => {
    expect(unsupportedReason(rule('X', 'something else'))).toBe('needs-metadata');
  });
});

describe('evaluateLayout 路由与 hardViolations 筛选', () => {
  it('已实现判据进入 evaluator，未实现进 unsupported，顺序与传入一致', () => {
    const evaluation = evaluateLayout({ facilities: [] }, [
      rule('GEN-04', 'count exits'),
      rule('FOO-99', 'unimplemented check'),
    ]);
    expect(evaluation.receipts.map((r) => r.ruleId)).toEqual(['GEN-04', 'FOO-99']);
    expect(evaluation.receipts[0]?.status).not.toBe('unsupported');
    expect(evaluation.receipts[1]?.status).toBe('unsupported');
    expect(evaluation.unsupported.map((u) => u.ruleId)).toEqual(['FOO-99']);
  });

  it('hardViolations 只留 hard 级 violation，pass/skipped/unsupported 与 warn 均剔除', () => {
    const evaluation: Evaluation = {
      receipts: [
        { ruleId: 'A', severity: 'hard', status: 'violation', actual: '', expected: '', detail: '', objectIds: [] },
        { ruleId: 'B', severity: 'warn', status: 'violation', actual: '', expected: '', detail: '', objectIds: [] },
        { ruleId: 'C', severity: 'hard', status: 'pass', actual: '', expected: '', detail: '', objectIds: [] },
        { ruleId: 'D', severity: 'hard', status: 'skipped', actual: '', expected: '', detail: '', objectIds: [], reason: 'x' },
      ],
      unsupported: [],
    };
    expect(hardViolations(evaluation).map((r) => r.ruleId)).toEqual(['A']);
  });
});
