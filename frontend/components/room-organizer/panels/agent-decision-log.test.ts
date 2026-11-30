import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agentDecisionKindForCard,
  clearAgentDecisions,
  getAgentDecisions,
  recordAgentDecision,
  subscribeAgentDecisions,
} from './agent-decision-log';

/**
 * D8（决策留痕单一化）：户外主路径的卡收场要能进同一本留痕。
 * 这里钉的是口径本身——尤其 `replaced`（系统顶替）不许被记成用户否决。
 */
describe('agentDecisionKindForCard', () => {
  it('用户确认 → approved，用户撤回 → rejected', () => {
    expect(agentDecisionKindForCard('confirmed')).toBe('approved');
    expect(agentDecisionKindForCard('withdrawn')).toBe('rejected');
  });

  it('系统顶替（replaced）不进决策留痕，返回 null', () => {
    expect(agentDecisionKindForCard('replaced')).toBeNull();
  });
});

describe('决策留痕账本', () => {
  beforeEach(() => {
    clearAgentDecisions();
  });

  it('一条决定只留一条，订阅者收到一次通知', () => {
    const listener = vi.fn();
    const off = subscribeAgentDecisions(listener);
    recordAgentDecision({ kind: 'approved', label: '分区提案' });
    expect(getAgentDecisions()).toHaveLength(1);
    expect(getAgentDecisions()[0]).toMatchObject({ kind: 'approved', label: '分区提案' });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it('理由去空白后落库；空理由不落键', () => {
    recordAgentDecision({ kind: 'rejected', label: '流线提案', reason: '  不想走这条  ' });
    recordAgentDecision({ kind: 'rejected', label: '流线提案', reason: '   ' });
    const [withReason, withoutReason] = getAgentDecisions();
    expect(withReason!.reason).toBe('不想走这条');
    expect(Object.prototype.hasOwnProperty.call(withoutReason!, 'reason')).toBe(false);
  });

  it('只留最近 20 条', () => {
    for (let i = 0; i < 25; i += 1) recordAgentDecision({ kind: 'approved', label: `第 ${i} 张` });
    const decisions = getAgentDecisions();
    expect(decisions).toHaveLength(20);
    expect(decisions[19]!.label).toBe('第 24 张');
  });
});
