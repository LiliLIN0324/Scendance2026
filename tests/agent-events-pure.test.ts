import { describe, expect, it } from 'vitest';
import {
  agentRoundThought,
  agentThoughtMaxChars,
  agentThoughtText,
} from '../supabase/functions/_shared/agent-events.ts';

describe('agentThoughtText：可见自报清洗与按码位截断', () => {
  it('非字符串、空串或纯空白回落 null', () => {
    expect(agentThoughtText(null)).toBeNull();
    expect(agentThoughtText(undefined)).toBeNull();
    expect(agentThoughtText('')).toBeNull();
    expect(agentThoughtText('   ')).toBeNull();
  });

  it('控制字符替换为空格，think 标签剥离，空白压缩为单空格', () => {
    expect(agentThoughtText('a\u0001b')).toBe('a b');
    expect(agentThoughtText('<think>草稿</think>  可见结论  ')).toBe('草稿 可见结论');
  });

  it('超长按码位截断并加省略号，不拆代理对', () => {
    const long = '字'.repeat(agentThoughtMaxChars + 1);
    const result = agentThoughtText(long);
    expect(result).not.toBeNull();
    expect(result!.length).toBe(agentThoughtMaxChars);
    expect(result!.endsWith('…')).toBe(true);
  });
});

describe('agentRoundThought：轮次帧组装，可见文本优先，工具名兜底', () => {
  it('轮次非整数、越界（1–6）回落 null', () => {
    expect(agentRoundThought(0, '内容', [])).toBeNull();
    expect(agentRoundThought(7, '内容', [])).toBeNull();
    expect(agentRoundThought(3.5, '内容', [])).toBeNull();
  });

  it('有可见文本时组装该轮帧', () => {
    expect(agentRoundThought(2, '我先看一下场地', [])).toEqual({ round: 2, thought: '我先看一下场地' });
  });

  it('无可见文本时按白名单工具名兜底，无工具名则不出帧', () => {
    expect(agentRoundThought(1, null, ['get_scene'])).toEqual({
      round: 1,
      thought: '本轮准备调用工具：get_scene。',
    });
    expect(agentRoundThought(1, undefined, [])).toBeNull();
  });
});
