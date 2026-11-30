import { describe, expect, it } from 'vitest';
import { stableMeasurement } from './structural-layout';

describe('stableMeasurement：保留未编辑的导线原值，逆变换噪声不覆盖', () => {
  it('未给 original 时原样返回 value', () => {
    expect(stableMeasurement(1.234567)).toBe(1.234567);
  });

  it('差值在 1e-12 以内时回落到 original', () => {
    expect(stableMeasurement(1.5 + 1e-13, 1.5)).toBe(1.5);
  });

  it('差值超出容差时采用新的 value', () => {
    expect(stableMeasurement(1.5, 1.2)).toBe(1.5);
  });
});
