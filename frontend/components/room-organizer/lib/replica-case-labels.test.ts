import { describe, expect, it } from 'vitest';
import { replicaCaseLabels } from './replica-case-labels';

describe('replicaCaseLabels：中文层查表，缺一条退回原文而不是空串', () => {
  it('已知 slug / 分类 / 区域取中文层', () => {
    expect(
      replicaCaseLabels('scotiabank-hockey-day-canada', {
        title: 'Scotiabank Hockey Day Canada',
        category: 'Festivals',
        region: 'North America',
      }),
    ).toEqual({ title: 'Scotiabank 加拿大冰球日', category: '节庆', region: '北美' });
  });

  it('未知 slug / 分类 / 区域各自独立退回原文', () => {
    expect(
      replicaCaseLabels('unknown-slug', {
        title: 'Unknown Case',
        category: 'Unknown Category',
        region: 'Atlantis',
      }),
    ).toEqual({ title: 'Unknown Case', category: 'Unknown Category', region: 'Atlantis' });
  });

  it('slug 命中但分类 / 区域未命中：标题中文，其余回原文', () => {
    expect(
      replicaCaseLabels('scotiabank-hockey-day-canada', {
        title: 'Scotiabank Hockey Day Canada',
        category: 'Bogus',
        region: 'Bogus Region',
      }),
    ).toEqual({ title: 'Scotiabank 加拿大冰球日', category: 'Bogus', region: 'Bogus Region' });
  });
});
