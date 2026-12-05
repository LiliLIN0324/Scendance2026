import { describe, expect, it } from 'vitest';
import {
  MEMORY_HEADER, MEMORY_MAX_CHARS, MEMORY_MAX_FACT_CHARS, MEMORY_MAX_FACTS,
  memoryChars, mergeMemory, normalizeMemory, renderMemorySection,
  type MemoryFact,
} from '../supabase/functions/_shared/project-memory.ts';

const NOW = '2026-12-05T10:00:00.000Z';

function fact(text: string, index = 0): MemoryFact {
  return { id: `f-${index}`, text, source: 'user', createdAt: NOW };
}

function ids(): () => string {
  let next = 0;
  return () => `new-${(next += 1)}`;
}

describe('项目记忆：读取清洗', () => {
  it('jsonb 里混进非对象、缺文本、控制字符、超长项时只留下合法项', () => {
    const facts = normalizeMemory([
      null,
      'not-an-object',
      {},
      { text: 42 },
      { text: '   ' },
      { text: '入口\n留 3 米' },
      { text: '含\u0000控制字符' },
      { text: '超'.repeat(MEMORY_MAX_FACT_CHARS + 1) },
      { text: '入口 留 3 米' },
    ]);
    expect(facts.map(item => item.text)).toEqual(['入口 留 3 米']);
    expect(facts[0].source).toBe('user');
    expect(facts[0].createdAt).toBe(new Date(0).toISOString());
    expect(facts[0].id).toMatch(/^legacy-[0-9a-f]+$/);
  });

  it('同一文本只留第一条，保留原顺序', () => {
    const facts = normalizeMemory([
      { text: '不要圆桌', id: 'a' },
      { text: '入口留 3 米', id: 'b' },
      { text: '不要圆桌', id: 'c' },
    ]);
    expect(facts.map(item => item.id)).toEqual(['a', 'b']);
  });

  it('超过条数上限时截到上限，不报错', () => {
    const input = Array.from({ length: MEMORY_MAX_FACTS + 5 }, (_, index) => ({ text: `偏好 ${index}` }));
    expect(normalizeMemory(input)).toHaveLength(MEMORY_MAX_FACTS);
  });
});

describe('项目记忆：写入整批校验', () => {
  it('正常合并：新条目带来源与时间，added 如实计数', () => {
    const result = mergeMemory([fact('不要圆桌')], [
      { text: '入口留 3 米', source: 'user' },
      { text: '主色用暖白', source: 'agent' },
    ], NOW, ids());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.added).toBe(2);
    expect(result.facts.map(item => item.text)).toEqual(['不要圆桌', '入口留 3 米', '主色用暖白']);
    expect(result.facts[2].source).toBe('agent');
    expect(result.facts[2].createdAt).toBe(NOW);
    // 第一条新增拿走 new-1，第二条（agent）是 new-2
    expect(result.facts[2].id).toBe('new-2');
  });

  it('重复文本不新增，也不占用条数', () => {
    const result = mergeMemory([fact('不要圆桌')], [
      { text: ' 不要圆桌 ' },
      { text: '入口留 3 米' },
    ], NOW, ids());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.added).toBe(1);
    expect(result.facts).toHaveLength(2);
  });

  it('单条超长整批拒绝，不截断、不部分写入', () => {
    const result = mergeMemory([fact('不要圆桌')], [
      { text: '入口留 3 米' },
      { text: '超'.repeat(MEMORY_MAX_FACT_CHARS + 1) },
    ], NOW, ids());
    expect(result).toEqual({ ok: false, code: 'MEMORY_INVALID', message: `单条偏好最多 ${MEMORY_MAX_FACT_CHARS} 字。` });
  });

  it('空文本与控制字符拒绝整批', () => {
    expect(mergeMemory([], [{ text: '   ' }], NOW).ok).toBe(false);
    expect(mergeMemory([], [{ text: 'a\u0000b' }], NOW).ok).toBe(false);
  });

  it('合并后超过 20 条时整批拒绝', () => {
    const existing = Array.from({ length: MEMORY_MAX_FACTS }, (_, index) => fact(`偏好 ${index}`, index));
    const result = mergeMemory(existing, [{ text: '再来一条' }], NOW);
    expect(result).toEqual({ ok: false, code: 'MEMORY_LIMIT', message: `最多保留 ${MEMORY_MAX_FACTS} 条偏好；本次未写入。` });
  });

  it('总字符超过 1200 时整批拒绝，哪怕条数没超', () => {
    const perFact = 65;
    const existing = Array.from({ length: 18 }, (_, index) => fact(`${index}`.padEnd(perFact, '字'), index));
    expect(memoryChars(existing)).toBe(18 * perFact);
    const result = mergeMemory(existing, [{ text: '新'.repeat(MEMORY_MAX_FACT_CHARS) }], NOW);
    expect(result).toMatchObject({ ok: false, code: 'MEMORY_LIMIT' });
  });

  it('没有新增时返回原样，added 为 0', () => {
    const result = mergeMemory([fact('不要圆桌')], [], NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.added).toBe(0);
    expect(result.facts.map(item => item.text)).toEqual(['不要圆桌']);
  });
});

describe('项目记忆：渲染给模型', () => {
  it('空记忆返回空串，调用方不会凭空多出一段', () => {
    expect(renderMemorySection([], [])).toBe('');
    expect(renderMemorySection(normalizeMemory([{ nope: 1 }]), [])).toBe('');
  });

  it('项目偏好在前、工作室默认在后，且开头写明冲突口径', () => {
    const text = renderMemorySection([fact('不要圆桌')], [fact('主色用暖白')]);
    expect(text.startsWith(MEMORY_HEADER)).toBe(true);
    expect(text.indexOf('项目偏好')).toBeLessThan(text.indexOf('工作室默认'));
    expect(text).toContain('- 不要圆桌');
    expect(text).toContain('- 主色用暖白');
  });

  it('预算不够时保留项目偏好、逐行截断，绝不超过 1200 字', () => {
    const project = Array.from({ length: 12 }, (_, index) => fact('项'.repeat(MEMORY_MAX_FACT_CHARS), index));
    const studio = Array.from({ length: 12 }, (_, index) => fact('室'.repeat(MEMORY_MAX_FACT_CHARS), index + 100));
    const text = renderMemorySection(project, studio);
    expect(text.length).toBeGreaterThan(0);
    expect(text.length).toBeLessThanOrEqual(MEMORY_MAX_CHARS);
    expect(text).toContain('项目偏好');
    // 每一行都是完整条目：不会以半句结尾
    for (const line of text.split('\n').filter(item => item.startsWith('- '))) {
      expect(line.length).toBeLessThanOrEqual(2 + MEMORY_MAX_FACT_CHARS);
      expect(line.trim().length).toBeGreaterThan(2);
    }
  });

  it('绝不写没有内容的标题：出现「工作室默认：」就必须跟着至少一条', () => {
    const project = Array.from({ length: 6 }, (_, index) => fact('项'.repeat(MEMORY_MAX_FACT_CHARS), index));
    const text = renderMemorySection(project, [fact('工作室偏好')]);
    const lines = text.split('\n');
    for (const [label, prefix] of [['项目偏好：', '项'], ['工作室默认：', '工作室']] as const) {
      const index = lines.indexOf(label);
      if (index < 0) continue;
      expect(lines[index + 1]).toMatch(new RegExp(`^- ${prefix}`));
    }
  });
});
