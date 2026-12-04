import { describe, expect, it } from 'vitest';
import {
  agentPlanFromItems,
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

describe('agentPlanFromItems：清单归一化，非法项丢弃、按 id 去重、超上限截断', () => {
  it('非数组或空数组返回 null，调用方据此不发帧', () => {
    expect(agentPlanFromItems(null)).toBeNull();
    expect(agentPlanFromItems(undefined)).toBeNull();
    expect(agentPlanFromItems('not-an-array')).toBeNull();
    expect(agentPlanFromItems({})).toBeNull();
    expect(agentPlanFromItems([])).toBeNull();
  });

  it('丢弃非法状态、空标签的项，只保留可核对的合法条目', () => {
    const out = agentPlanFromItems([
      { id: 'a', label: '舞台搭建', status: 'doing' },
      { id: 'b', label: '   ', status: 'pending' },
      { id: 'c', label: '找物料', status: 'maybe' },
      { id: 'd', label: 123, status: 'done' },
    ]);
    expect(out).toEqual({ items: [{ id: 'a', label: '舞台搭建', status: 'doing' }] });
  });

  it('同一 id 只保留首次出现，缺 id 时按已入列次序兜底 p1/p3', () => {
    const out = agentPlanFromItems([
      { label: '签到台布置', status: 'pending' },
      { id: 'a', label: '重复条目', status: 'done' },
      { id: 'a', label: '重复条目二', status: 'done' },
      { label: '观众席摆放', status: 'doing' },
    ]);
    expect(out).toEqual({
      items: [
        { id: 'p1', label: '签到台布置', status: 'pending' },
        { id: 'a', label: '重复条目', status: 'done' },
        { id: 'p3', label: '观众席摆放', status: 'doing' },
      ],
    });
  });

  it('合法条目超过上限时截断到 agentPlanMaxItems', () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      id: `item-${i}`,
      label: `步骤 ${i}`,
      status: 'pending',
    }));
    const out = agentPlanFromItems(items);
    expect(out).not.toBeNull();
    expect(out!.items).toHaveLength(8);
    expect(out!.items[0].id).toBe('item-0');
    expect(out!.items[7].id).toBe('item-7');
  });
});
