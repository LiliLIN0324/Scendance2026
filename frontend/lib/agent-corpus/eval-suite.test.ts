import { describe, expect, it } from 'vitest';
import { scoreLayoutSample, summarizeResults } from './eval-suite';
import type { LayoutEvalSample, LayoutProposal, SampleResult } from './eval-suite';

const band = { min: 0, max: 5 };

function sample(over: Partial<LayoutEvalSample['expect']> = {}, extra: Partial<LayoutEvalSample> = {}): LayoutEvalSample {
  return {
    id: 's1',
    kind: 'layout',
    derivedFrom: 'case-1',
    prompt: '',
    expect: {
      templateId: 'booth',
      templateAlt: [],
      templateAsserted: true,
      zones: band,
      objects: band,
      routes: band,
      entrances: band,
      ...over,
    },
    labelSource: '',
    toleranceNote: '',
    measurable: true,
    ...extra,
  };
}

function proposal(over: Partial<LayoutProposal> = {}): LayoutProposal {
  return { templateId: 'booth', zones: 2, objects: 2, routes: 2, entrances: 2, ...over };
}

describe('scoreLayoutSample', () => {
  it('不可测样本直接判负并标注只作参考，不计合格率', () => {
    const result = scoreLayoutSample(sample({}, { measurable: false }), proposal());
    expect(result.pass).toBe(false);
    expect(result.failures).toEqual(['样本不可测']);
    expect(result.notes.join(' ')).toContain('参考');
  });

  it('模板命中且四项计数全在带内 → 通过', () => {
    const result = scoreLayoutSample(sample(), proposal());
    expect(result.pass).toBe(true);
    expect(result.failures).toEqual([]);
  });

  it('模板未分类时不校验模板，只核计数', () => {
    const result = scoreLayoutSample(
      sample({ templateAsserted: false }),
      proposal({ templateId: 'unclassified' }),
    );
    expect(result.pass).toBe(true);
    expect(result.notes.join(' ')).toContain('不校验模板');
  });

  it('模板不在可接受集合 → 记模板失败', () => {
    const result = scoreLayoutSample(sample(), proposal({ templateId: 'stage' }));
    expect(result.pass).toBe(false);
    expect(result.failures.some((f) => f.includes('模板'))).toBe(true);
  });

  it('计数越出落带 → 记该字段失败', () => {
    const result = scoreLayoutSample(sample(), proposal({ objects: 9 }));
    expect(result.pass).toBe(false);
    expect(result.failures.some((f) => f.includes('objects'))).toBe(true);
  });
});

describe('summarizeResults', () => {
  it('空结果集通过率为 0，两类别计数归零', () => {
    const summary = summarizeResults([]);
    expect(summary).toEqual({
      total: 0,
      passed: 0,
      failed: 0,
      passRate: 0,
      byKind: { layout: { total: 0, passed: 0 }, failure: { total: 0, passed: 0 } },
    });
  });

  it('按类别汇总通过数与通过率', () => {
    const results: SampleResult[] = [
      { id: 'l1', kind: 'layout', pass: true, failures: [], notes: [] },
      { id: 'l2', kind: 'layout', pass: false, failures: ['x'], notes: [] },
      { id: 'f1', kind: 'failure', pass: true, failures: [], notes: [] },
    ];
    const summary = summarizeResults(results);
    expect(summary.total).toBe(3);
    expect(summary.passed).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.passRate).toBe(0.667);
    expect(summary.byKind).toEqual({
      layout: { total: 2, passed: 1 },
      failure: { total: 1, passed: 1 },
    });
  });
});
