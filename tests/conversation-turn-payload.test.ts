import { describe, expect, it } from 'vitest';
import {
  conversationTurnPayload,
  type ConversationTurn,
} from '../supabase/functions/_shared/conversation-turn-contract.ts';

const baseTurn = (overrides: Partial<ConversationTurn> = {}): ConversationTurn => ({
  turnKey: crypto.randomUUID(),
  sessionId: 'ses-test',
  turnIndex: 0,
  surface: 'local_command',
  userText: '帮我加两把椅子',
  outcome: 'local_only',
  ...overrides,
});

describe('conversationTurnPayload：RPC 投影，可选字段空值省略', () => {
  it('仅必填字段时不带任何可选键', () => {
    const payload = conversationTurnPayload(baseTurn());
    expect(payload).toEqual({
      turnKey: expect.any(String),
      sessionId: 'ses-test',
      turnIndex: 0,
      surface: 'local_command',
      userText: '帮我加两把椅子',
      outcome: 'local_only',
    });
    expect(payload).not.toHaveProperty('assistantText');
    expect(payload).not.toHaveProperty('provider');
    expect(payload).not.toHaveProperty('model');
    expect(payload).not.toHaveProperty('toolSummary');
    expect(payload).not.toHaveProperty('errorCode');
    expect(payload).not.toHaveProperty('latencyMs');
    expect(payload).not.toHaveProperty('agentRunId');
    expect(payload).not.toHaveProperty('projectId');
  });

  it('可选字段齐备时全部投影', () => {
    const turn = baseTurn({
      assistantText: '已加 2 把椅子',
      provider: 'openai-next',
      model: 'gpt-x',
      toolSummary: [{ tool: 'place-search', outcome: 'success' }],
      errorCode: 'SEATING_SHORTFALL',
      latencyMs: 312,
      agentRunId: crypto.randomUUID(),
      projectId: crypto.randomUUID(),
    });
    const payload = conversationTurnPayload(turn);
    expect(payload.assistantText).toBe('已加 2 把椅子');
    expect(payload.provider).toBe('openai-next');
    expect(payload.model).toBe('gpt-x');
    expect(payload.toolSummary).toEqual([{ tool: 'place-search', outcome: 'success' }]);
    expect(payload.errorCode).toBe('SEATING_SHORTFALL');
    expect(payload.latencyMs).toBe(312);
    expect(payload.agentRunId).toBe(turn.agentRunId);
    expect(payload.projectId).toBe(turn.projectId);
  });

  it('projectId 参数优先于 turn 自带值；缺参数回落 turn；都缺不带键', () => {
    const paramProject = crypto.randomUUID();
    const fromParam = conversationTurnPayload(baseTurn({ projectId: crypto.randomUUID() }), paramProject);
    expect(fromParam.projectId).toBe(paramProject);

    const turnProject = crypto.randomUUID();
    const fromTurn = conversationTurnPayload(baseTurn({ projectId: turnProject }));
    expect(fromTurn.projectId).toBe(turnProject);

    const none = conversationTurnPayload(baseTurn());
    expect(none).not.toHaveProperty('projectId');
  });

  it('toolSummary 空数组与空文本可选字段省略，latencyMs 为 0 仍保留', () => {
    const payload = conversationTurnPayload(
      baseTurn({ toolSummary: [], assistantText: '', provider: '', latencyMs: 0 }),
    );
    expect(payload).not.toHaveProperty('toolSummary');
    expect(payload).not.toHaveProperty('assistantText');
    expect(payload).not.toHaveProperty('provider');
    expect(payload.latencyMs).toBe(0);
  });
});
