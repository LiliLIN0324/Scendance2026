import { describe, expect, it, vi } from 'vitest';
import { createWebRunState } from '../supabase/functions/_shared/agent-web-search.ts';
import { RESEARCH_LIMITS, parseJsonObject, runResearch, type ResearchCallModel } from '../supabase/functions/_shared/research-runner.ts';
import type { Env } from '../supabase/functions/_shared/http.ts';

// 这一组只验证子代理的契约与降级，不发真实请求、不调真实模型：
// - 主流程只拿 brief 与 W 编号，拿不到 URL 与整页正文；
// - 任何失败都返回 degraded，不抛异常；
// - 来源编号只认 webState 里真实存在的映射，模型编造的被丢弃。

const env: Env = key => ({
  AGENT_WEB_SEARCH_ENABLED: '1',
  TAVILY_API_KEY: 'tvly-fixture-key',
  WEB_SEARCH_MAX_PER_TURN: '3',
  WEB_SEARCH_MAX_QUERIES_PER_RUN: '8',
})[key];

const PAGE_HTML = `<html><body><p>${'草坪可容纳一百二十人，场地费两万元一天。'.repeat(6)}</p></body></html>`;

function searchResponse(results: unknown[]): Response {
  return Response.json({ results });
}

/** 一个只回答固定检索结果的 fetcher：tavily、robots、页面三条路径。 */
function fixtureFetcher(options: { results?: unknown[]; robots?: string | null } = {}) {
  return vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.tavily.com') {
      expect(JSON.parse(String(init?.body)).query).toBeTruthy();
      return searchResponse(options.results ?? [{ url: 'https://venue.example.com/lawn', title: '湖畔草坪', content: '草坪可容纳 120 人，场地费 2 万元/天' }]);
    }
    if (url.pathname === '/robots.txt') {
      if (options.robots === null) return new Response('', { status: 404 });
      return new Response(options.robots ?? 'User-agent: *\nAllow: /\n', { headers: { 'content-type': 'text/plain' } });
    }
    return new Response(PAGE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  });
}

const plan = (queries: string[]) => ({ content: JSON.stringify({ queries }) });
const summary = (body: unknown) => ({ content: JSON.stringify(body) });

function scriptedCallModel(replies: Array<{ content?: string | null }>) {
  const calls: { role: string; content: string }[][] = [];
  const model: ResearchCallModel = async messages => {
    calls.push(messages.map(message => ({ ...message })));
    return replies[Math.min(calls.length - 1, replies.length - 1)] ?? {};
  };
  return { model, calls };
}

describe('研究子代理', () => {
  it('两段式产出结论与来源，且归纳提示词里没有 URL 与整页正文', async () => {
    const fetcher = fixtureFetcher();
    const { model, calls } = scriptedCallModel([
      plan(['杭州 草坪 婚礼 场地']),
      summary({ brief: '湖畔草坪可办户外婚礼，容量与档期仍需向场地方确认。', sources: [{ id: 'W1', title: '湖畔草坪', quote: '草坪可容纳 120 人' }], unknowns: ['档期'] }),
    ]);
    const result = await runResearch({ env, question: '杭州有没有能办草坪婚礼的场地', fetcher, callModel: model, webState: createWebRunState(), now: () => 0, budgetMs: 25_000 });

    expect(result.degraded).toBe(false);
    expect(result.brief).toContain('湖畔草坪');
    expect(result.sources).toEqual([{ id: 'W1', title: '湖畔草坪', url: 'https://venue.example.com/lawn', quote: '草坪可容纳 120 人' }]);
    expect(result.unknowns).toEqual(['档期']);
    expect(calls).toHaveLength(2);

    const summaryPrompt = calls[1]!.map(message => message.content).join('\n');
    expect(summaryPrompt).not.toMatch(/https?:\/\//);
    // 正文可以进子代理，但只能截断后的摘录，不是整页。
    expect(summaryPrompt.length).toBeLessThan(6_000);
  });

  it('检索词不是 JSON 时退化为问题原文检索，不整趟失败', async () => {
    const fetcher = fixtureFetcher();
    const { model, calls } = scriptedCallModel([
      { content: '我先看看这个问题需要哪些资料。' },
      summary({ brief: '查到一处草坪场地。', sources: [{ id: 'W1', quote: '草坪可容纳 120 人' }], unknowns: [] }),
    ]);
    const result = await runResearch({ env, question: '杭州 草坪 婚礼', fetcher, callModel: model, webState: createWebRunState(), now: () => 0, budgetMs: 25_000 });

    expect(result.degraded).toBe(false);
    expect(calls).toHaveLength(2);
    const tavilyBody = JSON.parse(String((fetcher.mock.calls.find(call => String(call[0]).includes('api.tavily.com'))?.[1] as RequestInit).body));
    expect(tavilyBody.query).toBe('杭州 草坪 婚礼');
  });

  it('未配置检索时直接降级，不花模型调用', async () => {
    const { model, calls } = scriptedCallModel([plan(['杭州 草坪'])]);
    const result = await runResearch({ env: () => undefined, question: '杭州 草坪', fetcher: fixtureFetcher(), callModel: model, webState: createWebRunState(), now: () => 0, budgetMs: 25_000 });

    expect(result).toMatchObject({ degraded: true, reason: 'not-configured' });
    expect(calls).toHaveLength(0);
  });

  it('搜索为空就是 degraded，不编造结论', async () => {
    const { model, calls } = scriptedCallModel([plan(['不存在的场地'])]);
    const result = await runResearch({ env, question: '不存在的场地', fetcher: fixtureFetcher({ results: [] }), callModel: model, webState: createWebRunState(), now: () => 0, budgetMs: 25_000 });

    expect(result).toMatchObject({ brief: '', sources: [], degraded: true, reason: 'no-results' });
    expect(calls).toHaveLength(1);
  });

  it('预算不足时一次模型调用都不发', async () => {
    const { model, calls } = scriptedCallModel([plan(['杭州 草坪'])]);
    const result = await runResearch({ env, question: '杭州 草坪', fetcher: fixtureFetcher(), callModel: model, webState: createWebRunState(), now: () => 0, budgetMs: RESEARCH_LIMITS.minCallBudgetMs - 1 });

    expect(result).toMatchObject({ degraded: true, reason: 'budget' });
    expect(calls).toHaveLength(0);
  });

  it('编造的来源编号被丢弃；没有可引用来源就不给结论', async () => {
    const { model } = scriptedCallModel([
      plan(['杭州 草坪']),
      summary({ brief: '某场地可以办婚礼。', sources: [{ id: 'W9', quote: '编的' }], unknowns: [] }),
    ]);
    const result = await runResearch({ env, question: '杭州 草坪', fetcher: fixtureFetcher(), callModel: model, webState: createWebRunState(), now: () => 0, budgetMs: 25_000 });

    expect(result.sources).toEqual([]);
    expect(result.brief).toBe('');
    expect(result).toMatchObject({ degraded: true, reason: 'no-sources' });
  });

  it('brief 与 quote 按契约截断', async () => {
    const { model } = scriptedCallModel([
      plan(['杭州 草坪']),
      summary({ brief: '长'.repeat(300), sources: [{ id: 'W1', quote: '引'.repeat(200) }], unknowns: [] }),
    ]);
    const result = await runResearch({ env, question: '杭州 草坪', fetcher: fixtureFetcher(), callModel: model, webState: createWebRunState(), now: () => 0, budgetMs: 25_000 });

    expect(result.brief).toHaveLength(RESEARCH_LIMITS.maxBriefChars);
    expect(result.sources[0]!.quote).toHaveLength(RESEARCH_LIMITS.maxQuoteChars);
  });

  it('同一 run 里再检索时不覆盖已有来源，新结果顺延编号', async () => {
    const webState = createWebRunState();
    webState.sources.set('W1', { url: 'https://old.example.com/brief', title: '上一轮的来源' });
    const fetcher = fixtureFetcher({ robots: null });
    const { model } = scriptedCallModel([
      plan(['杭州 草坪']),
      summary({ brief: '新查到的场地。', sources: [{ id: 'W2', quote: '草坪可容纳 120 人' }], unknowns: [] }),
    ]);
    const result = await runResearch({ env, question: '杭州 草坪', fetcher, callModel: model, webState, now: () => 0, budgetMs: 25_000 });

    expect(webState.sources.get('W1')!.url).toBe('https://old.example.com/brief');
    expect(webState.sources.get('W2')!.url).toBe('https://venue.example.com/lawn');
    expect(result.sources[0]).toMatchObject({ id: 'W2', url: 'https://venue.example.com/lawn' });
  });

  it('页面抓不到时用搜索摘要，不因一页失败而整趟降级', async () => {
    const fetcher = fixtureFetcher({ robots: 'User-agent: *\nDisallow: /\n' });
    const { model } = scriptedCallModel([
      plan(['杭州 草坪']),
      summary({ brief: '按搜索摘要，草坪可办婚礼。', sources: [{ id: 'W1', quote: '草坪可容纳 120 人' }], unknowns: ['容量未核对正文'] }),
    ]);
    const result = await runResearch({ env, question: '杭州 草坪', fetcher, callModel: model, webState: createWebRunState(), now: () => 0, budgetMs: 25_000 });

    expect(result.degraded).toBe(false);
    expect(result.sources[0]!.id).toBe('W1');
  });

  it('JSON 解析容忍代码围栏，拒绝非对象', () => {
    expect(parseJsonObject('```json\n{"queries":["a"]}\n```')).toEqual({ queries: ['a'] });
    expect(parseJsonObject('前言 {"brief":"x"} 后记')).toEqual({ brief: 'x' });
    expect(parseJsonObject('没有 JSON')).toBeNull();
    expect(parseJsonObject('')).toBeNull();
  });
});
