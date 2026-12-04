import { describe, expect, it } from 'vitest';
import { buildPromptDigest, digestLine, DEFAULT_DIGEST_BUDGET } from './prompt-digest';
import type { CorpusRule } from './types';

function rule(over: Partial<CorpusRule> = {}): CorpusRule {
  return {
    id: 'T-01',
    scope: 'test',
    zh: '退距',
    en: '',
    thresholds: [{ label: '退距', m: 3, unit: 'm' }],
    check: 'x',
    severity: 'hard',
    runtime: 'static',
    sourceLevel: 'A',
    source: '',
    conflictWith: [],
    promptCore: true,
    ...over,
  };
}

describe('digestLine 文案映射', () => {
  it('hard 级 A 源：阈值 + 拒绝落笔动作，不带建议字样', () => {
    const line = digestLine(rule());
    expect(line).toContain('T-01｜退距：退距 3m');
    expect(line).toContain('不足即拒绝落笔');
    expect(line).not.toContain('建议值');
  });

  it('C 级源必须带「建议值，非规范」标记', () => {
    expect(digestLine(rule({ sourceLevel: 'C' }))).toContain('（建议值，非规范）');
  });

  it('warn 与 ideal 动作分流', () => {
    expect(digestLine(rule({ severity: 'warn' }))).toContain('不足只警告并说明代价');
    expect(digestLine(rule({ severity: 'ideal' }))).toContain('只进评分');
  });

  it('ratio 阈值转百分比，count 阈值带个单位', () => {
    const ratio = digestLine(rule({ thresholds: [{ label: '占地率', value: 0.35, unit: 'ratio' }] }));
    expect(ratio).toContain('35%');
    const count = digestLine(rule({ thresholds: [{ label: '灭火器', count: 2, unit: 'count' }] }));
    expect(count).toContain('2个');
  });
});

describe('buildPromptDigest 预算与筛选', () => {
  it('只收 promptCore 规则，未标记的不进正文', () => {
    const digest = buildPromptDigest([
      rule({ id: 'A', promptCore: true }),
      rule({ id: 'B', promptCore: false }),
    ]);
    expect(digest.ruleIds).toEqual(['A']);
    expect(digest.omitted).toEqual([]);
    expect(digest.budget).toBe(DEFAULT_DIGEST_BUDGET);
  });

  it('超预算的整条规则进 omitted，不截断半句，ruleIds 不含', () => {
    const a = rule({ id: 'A', zh: '甲' });
    const b = rule({ id: 'B', zh: '乙' });
    const lineLen = digestLine(a).length;
    const digest = buildPromptDigest([a, b], lineLen + 1);
    expect(digest.ruleIds).toEqual(['A']);
    expect(digest.omitted).toEqual(['B']);
    expect(digest.chars).toBeLessThanOrEqual(lineLen + 1);
  });
});
