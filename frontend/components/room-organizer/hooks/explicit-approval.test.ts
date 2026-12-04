import { describe, expect, it } from 'vitest';
import { explicitProposalApproval } from './use-outdoor-agent-workflow';

describe('explicitProposalApproval 显式批准边界判定', () => {
  it('明确同意/确认/照办类短句判为批准', () => {
    for (const message of ['同意', '确认', '好的', '可以', '没问题', '就这样', '按这个方案开工']) {
      expect(explicitProposalApproval(message), message).toBe(true);
    }
  });

  it('带否定/犹豫/疑问/条件词的不判为批准', () => {
    for (const message of ['不同意', '取消', '等一下', '可以吗', '如果可以就用', '先别动手', '不过再看看']) {
      expect(explicitProposalApproval(message), message).toBe(false);
    }
  });

  it('空串与含糊陈述不判为批准', () => {
    expect(explicitProposalApproval('')).toBe(false);
    expect(explicitProposalApproval('把椅子摆过去')).toBe(false);
  });
});
