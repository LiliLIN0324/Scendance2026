import { describe, expect, it } from 'vitest';
import { withoutNonTotalHeadcounts } from './attendance-evidence';

const digits = (text: string): string[] => text.match(/\d+/g) ?? [];

describe('withoutNonTotalHeadcounts 人数清洗', () => {
  it('独立总人数保留', () => {
    const out = withoutNonTotalHeadcounts('50人参加活动');
    expect(digits(out)).toContain('50');
  });

  it('每桌配比人数剔除，不当作总人数', () => {
    const out = withoutNonTotalHeadcounts('每桌2人');
    expect(digits(out)).not.toContain('2');
  });

  it('「30人每桌2人」保留总人数 30，剔除每桌 2', () => {
    const out = withoutNonTotalHeadcounts('30人每桌2人');
    expect(digits(out)).toContain('30');
    expect(digits(out)).not.toContain('2');
  });

  it('同句另有总人数时，角色名额（3 名工作人员）剔除，只留总人数', () => {
    const out = withoutNonTotalHeadcounts('50人参加，另有3名工作人员');
    expect(digits(out)).toContain('50');
    expect(digits(out)).not.toContain('3');
  });

  it('纯角色名额句兜底保留原句，不把整句人数清空', () => {
    // 设计口径：只有另有独立总数时才剔角色名额；单独成句时返回原 clean。
    const out = withoutNonTotalHeadcounts('3名工作人员');
    expect(digits(out)).toContain('3');
  });
});
