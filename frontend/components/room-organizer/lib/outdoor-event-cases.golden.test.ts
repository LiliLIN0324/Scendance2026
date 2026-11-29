import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  emptyOutdoorFlow,
  evidencedCount,
  mergeOutdoorFacts,
  outdoorTurnSchema,
  type OutdoorTurn,
} from './outdoor-agent-contract';
import { outdoorEventIssue, supportedOutdoorEvent } from './outdoor-event-logic';

/**
 * 户外 Agent 需求理解层的真实案例 golden set（2026-11-27）。
 *
 * 表在 data/agent-corpus/outdoor-event-cases.json：每条用例来自真实活动策划案/推文，
 * utterance 是用户口吻的说法，facts.evidence 必须逐字出现在 utterance 里。
 *
 * 这张表钉住四条不变量（真实活动上回归，不再只在合成句上回归）：
 * ① 事实必须有原话依据——编造的依据必须被 mergeOutdoorFacts 拒掉；
 * ② 人数不得编造——原文没给人数时，模型说出一个数字必须被拒；
 * ③ 超上限人数不得套模板——1700 人 / 300 人如实要求人工核对容量与疏散；
 * ④ 模板识别与人数闸门——命中哪类模板、缺人数时怎么问，按现有代码口径钉死。
 *
 * 语料规矩同 data/agent-corpus/README.md：数值只抄原文，原文没写的写 null。
 */
// 语料事实形状用 type 别名而不用 interface：type 别名自带隐式索引签名，可以直接传给
// turnOf 的 Record<string, unknown> 参数；interface 没有索引签名，传不进去（TS2345）。
type ValueFact = { value: string; evidence: string };
type GuestFact = { value: number; evidence: string };
type ZoneFact = { name: string; purpose: string; environment: string; evidence: string };
type ItemFact = { zone: string; query: string; count: number; evidence: string };
type PeopleFact = { role: string; zone: string; count: number; audience: string; evidence: string };
type CaseFacts = {
  event?: ValueFact;
  guests?: GuestFact;
  zones?: ZoneFact[];
  items?: ItemFact[];
  people?: PeopleFact[];
};
interface EventCase {
  id: string;
  title: string;
  sourceFile: string;
  venue?: { name?: string; environment?: string };
  utterance: string;
  facts: CaseFacts;
  expectBrief: { event: string | null; guests: number | null };
  expect: { eventTemplate: string | null; guestsIssueContains: string[]; notes?: string };
  unknowns?: string[];
  conflicts?: string[];
}

const corpusPath = new URL('../../../../data/agent-corpus/outdoor-event-cases.json', import.meta.url);
const corpus = JSON.parse(readFileSync(corpusPath, 'utf8')) as {
  comment: string;
  cases: EventCase[];
};

/** 与 mergeOutdoorFacts 同口径的归一化：去空白 + NFKC。 */
const normalize = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');

const turnOf = (facts: Record<string, unknown>): OutdoorTurn =>
  outdoorTurnSchema.parse({ action: 'ask', reply: '语料回放', facts });

const factsOf = (c: EventCase): CaseFacts => c.facts ?? {};

/** 把所有 evidence 换成一句原文里绝不会有的串——用来模拟「模型编造依据」。 */
function withFabricatedEvidence(facts: Record<string, unknown>): Record<string, unknown> {
  const fake = '这句依据不在用户原话里';
  const swap = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(swap);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, v] of Object.entries(value)) out[key] = key === 'evidence' ? fake : swap(v);
      return out;
    }
    return value;
  };
  return swap(facts) as Record<string, unknown>;
}

describe('户外需求理解 · 真实案例 golden set', () => {
  it('表本身健康：id 唯一、来源与话术齐备、事实能进契约', () => {
    const ids = corpus.cases.map(c => c.id);
    expect(new Set(ids).size, '语料 case id 有重复').toBe(ids.length);
    expect(corpus.cases.length, '真实案例语料为空').toBeGreaterThan(0);
    for (const c of corpus.cases) {
      expect(c.title, `${c.id} 缺标题`).toBeTruthy();
      expect(c.sourceFile, `${c.id} 缺来源文件`).toBeTruthy();
      expect(c.utterance.length, `${c.id} 话术为空`).toBeGreaterThan(0);
      expect(c.expectBrief, `${c.id} 缺期望简报`).toBeTruthy();
      expect(c.expect, `${c.id} 缺期望判定`).toBeTruthy();
      // 事实必须符合前后端共享的 Agent 响应契约（否则语料本身是坏的）。
      expect(() => turnOf(c.facts), `${c.id} facts 过不了 outdoorTurnSchema`).not.toThrow();
    }
  });

  it('语料自检：每条 evidence 逐字出现在同条话术里', () => {
    for (const c of corpus.cases) {
      const haystack = normalize(c.utterance);
      const facts = factsOf(c);
      const evidences: string[] = [];
      if (facts.event) evidences.push(facts.event.evidence);
      if (facts.guests) evidences.push(facts.guests.evidence);
      for (const group of [facts.zones, facts.items, facts.people]) {
        for (const fact of group ?? []) evidences.push(fact.evidence);
      }
      expect(evidences.length, `${c.id} 没有任何依据`).toBeGreaterThan(0);
      for (const evidence of evidences) {
        expect(haystack.includes(normalize(evidence)), `${c.id} 的依据「${evidence}」不在话术里`).toBe(true);
      }
    }
  });

  it('正向：一句话 → 事实落进简报，人数/活动原样保留', () => {
    for (const c of corpus.cases) {
      const facts = factsOf(c);
      const next = mergeOutdoorFacts(emptyOutdoorFlow(`corpus:${c.id}`), turnOf(c.facts), c.utterance);
      expect(next.brief.event ?? null, `${c.id} 活动类型`).toBe(c.expectBrief.event);
      expect(next.brief.guests ?? null, `${c.id} 人数`).toBe(c.expectBrief.guests);
      expect(next.brief.zones, `${c.id} 分区`).toEqual(facts.zones ?? []);
      expect(next.brief.items, `${c.id} 物料`).toEqual(facts.items ?? []);
      expect(next.brief.people, `${c.id} 岗位`).toEqual(facts.people ?? []);
    }
  });

  it('反向：模型编造依据时必须被拒，不得静默采用', () => {
    for (const c of corpus.cases) {
      const fabricated = turnOf(withFabricatedEvidence(c.facts));
      expect(
        () => mergeOutdoorFacts(emptyOutdoorFlow(`corpus:${c.id}`), fabricated, c.utterance),
        `${c.id} 编造依据竟然被接受`,
      ).toThrow();
    }
  });

  it('反向：原文没给人数时，模型自己说的数字必须被拒', () => {
    const withoutHeadcount = corpus.cases.filter(c => c.expectBrief.guests === null);
    expect(withoutHeadcount.length, '没有可用于人数反例的用例').toBeGreaterThan(0);
    for (const c of withoutHeadcount) {
      const invented = turnOf({ guests: { value: 137, evidence: '137人' } });
      expect(
        () => mergeOutdoorFacts(emptyOutdoorFlow(`corpus:${c.id}`), invented, c.utterance),
        `${c.id} 编造人数竟然被接受`,
      ).toThrow();
    }
  });

  it('模板识别与人数闸门：按现有代码口径钉死', () => {
    for (const c of corpus.cases) {
      const facts = factsOf(c);
      const event = facts.event?.value ?? null;
      const template = supportedOutdoorEvent(event);
      expect(template?.label ?? null, `${c.id} 命中的模板`).toBe(c.expect.eventTemplate);
      const issue = outdoorEventIssue(event, c.expectBrief.guests);
      if (c.expect.guestsIssueContains.length === 0) {
        expect(issue, `${c.id} 不该有前置缺口`).toBeNull();
      } else {
        expect(issue, `${c.id} 缺前置缺口提示`).toBeTruthy();
        for (const fragment of c.expect.guestsIssueContains) {
          expect(issue!, `${c.id} 提示里缺「${fragment}」`).toContain(fragment);
        }
      }
    }
  });

  it('中文数字口径（代码行为，非素材）：三百/一百二十/五十都要能认出', () => {
    expect(evidencedCount('三百人', 300)).toBe(true);
    expect(evidencedCount('一百二十人', 120)).toBe(true);
    expect(evidencedCount('五十', 50)).toBe(true);
    expect(evidencedCount('三十个人', 31)).toBe(false);
  });
});
