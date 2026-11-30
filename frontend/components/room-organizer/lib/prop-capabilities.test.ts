import { describe, expect, it } from 'vitest';
import { capabilityCoverage } from './prop-capabilities';
import { LIBRARY_CAPABILITIES } from './library-capabilities';

const knownSlug = Object.keys(LIBRARY_CAPABILITIES)[0]!;

describe('capabilityCoverage：统计已打能力标签的物料，表外归入 missing', () => {
  it('空清单：三项归零', () => {
    expect(capabilityCoverage([])).toEqual({ total: 0, labelled: 0, missing: [] });
  });

  it('已知 + 未知混合：labelled 计数已知，missing 只收表外 slug', () => {
    const result = capabilityCoverage([knownSlug, 'not-in-library-xyz']);
    expect(result.total).toBe(2);
    expect(result.labelled).toBe(1);
    expect(result.missing).toEqual(['not-in-library-xyz']);
  });

  it('全为表外 slug：labelled 为 0，missing 全收', () => {
    const result = capabilityCoverage(['alpha', 'beta']);
    expect(result.total).toBe(2);
    expect(result.labelled).toBe(0);
    expect(result.missing).toEqual(['alpha', 'beta']);
  });
});
