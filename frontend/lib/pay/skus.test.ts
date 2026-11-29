import { describe, expect, it } from 'vitest';
import { planCardAction, planTier, type PlanCode } from './skus';

describe('planTier 档位层级', () => {
  it('免费 < 专业 < 团队', () => {
    expect(planTier('free')).toBeLessThan(planTier('pro'));
    expect(planTier('pro')).toBeLessThan(planTier('team'));
  });
});

describe('planCardAction 定价页按钮动作', () => {
  const cases: Array<{
    card: PlanCode;
    current: PlanCode;
    permanent: boolean;
    expected: ReturnType<typeof planCardAction>;
  }> = [
    // 免费基线：当前档标当前，其余付费档可升级
    { card: 'free', current: 'free', permanent: false, expected: 'current' },
    { card: 'pro', current: 'free', permanent: false, expected: 'upgrade' },
    { card: 'team', current: 'free', permanent: false, expected: 'upgrade' },
    // 专业版当前：团队是升级入口，免费基线无按钮，专业自身当前
    { card: 'pro', current: 'pro', permanent: false, expected: 'current' },
    { card: 'team', current: 'pro', permanent: false, expected: 'upgrade' },
    { card: 'free', current: 'pro', permanent: false, expected: 'none' },
    // 团队版当前：专业是更低档，不在定价页提供入口
    { card: 'team', current: 'team', permanent: false, expected: 'current' },
    { card: 'pro', current: 'team', permanent: false, expected: 'downgrade' },
    { card: 'free', current: 'team', permanent: false, expected: 'none' },
    // 永久豁免：只有当前档标永久权益，其余档一律不出现购买入口
    { card: 'team', current: 'team', permanent: true, expected: 'current' },
    { card: 'pro', current: 'team', permanent: true, expected: 'none' },
    { card: 'free', current: 'team', permanent: true, expected: 'none' },
    { card: 'pro', current: 'pro', permanent: true, expected: 'current' },
    { card: 'team', current: 'pro', permanent: true, expected: 'none' },
  ];

  for (const { card, current, permanent, expected } of cases) {
    it(`card=${card} current=${current} permanent=${permanent} → ${expected}`, () => {
      expect(planCardAction(card, current, permanent)).toBe(expected);
    });
  }
});
