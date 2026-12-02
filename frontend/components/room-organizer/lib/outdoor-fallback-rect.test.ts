import { describe, expect, it } from 'vitest';
import { estimateFallbackRect, type FallbackUsage } from './outdoor-fallback-rect';

describe('estimateFallbackRect（#37 兜底候选矩形）', () => {
  it('人数非法（0 / 负数 / 小数 / NaN / Infinity）→ null，不出地', () => {
    expect(estimateFallbackRect(0)).toBeNull();
    expect(estimateFallbackRect(-5)).toBeNull();
    expect(estimateFallbackRect(1.5)).toBeNull();
    expect(estimateFallbackRect(Number.NaN)).toBeNull();
    expect(estimateFallbackRect(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('站立档默认 200 人：面积区间 200–300 ㎡、中位 250，矩形宽 ≥ 深', () => {
    const rect = estimateFallbackRect(200)!;
    expect(rect).not.toBeNull();
    expect(rect.density).toMatchObject({ low: 1.0, high: 1.5, label: '站立观演/集会' });
    expect(rect.areaM2).toEqual({ low: 200, high: 300, mid: 250 });
    expect(rect.rect.widthM).toBeGreaterThanOrEqual(rect.rect.depthM);
    expect(rect.rect).toEqual({ widthM: 19.5, depthM: 13.0 });
    expect(rect.estimate).toBe(true);
  });

  it('座椅档 / 市集档人均区间各自正确', () => {
    const seated = estimateFallbackRect(100, { usage: 'seated' as FallbackUsage })!;
    expect(seated.density).toMatchObject({ low: 1.5, high: 2.5 });
    expect(seated.areaM2).toEqual({ low: 150, high: 250, mid: 200 });

    const market = estimateFallbackRect(100, { usage: 'market' })!;
    expect(market.density).toMatchObject({ low: 2.0, high: 3.0 });
    expect(market.areaM2).toEqual({ low: 200, high: 300, mid: 250 });
  });

  it('自定义人均占地覆盖预设；非法区间（low>high / 越界）回落预设', () => {
    const custom = estimateFallbackRect(200, { density: { low: 2, high: 2 } })!;
    expect(custom.areaM2).toEqual({ low: 400, high: 400, mid: 400 });

    const inverted = estimateFallbackRect(200, { density: { low: 3, high: 1 } })!;
    expect(inverted.density.low).toBe(1.0);

    const outOfRange = estimateFallbackRect(200, { density: { low: 0.01, high: 40 } })!;
    expect(outOfRange.density.low).toBe(1.0);
  });

  it('自定义宽深比 aspect=1 → 近正方，宽深相等', () => {
    const rect = estimateFallbackRect(100, { aspect: 1 })!;
    expect(rect.rect.widthM).toBe(rect.rect.depthM);
  });

  it('依据文案带人数/区间/用途，并声明非红线、非法定容纳；不反推可容纳人数', () => {
    const rect = estimateFallbackRect(200, { usage: 'seated' })!;
    expect(rect.basis).toContain('200 人');
    expect(rect.basis).toContain('1.5–2.5 ㎡/人');
    expect(rect.basis).toContain('非场地红线');
    expect(rect.basis).toContain('非法定容纳人数');
    expect(rect.basis).not.toMatch(/可容纳|保证容纳|核定容量/);
  });
});
