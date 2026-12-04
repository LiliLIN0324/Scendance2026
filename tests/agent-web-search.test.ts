import { describe, expect, it, vi } from 'vitest';
import {
  agentFetchPageSchema, agentWebSearchEnabled, agentWebSearchSchema,
  createWebRunState, fetchAgentPage, modelSafeWebResult, searchAgentWeb, webSourceReceipt,
} from '../supabase/functions/_shared/agent-web-search.ts';
import { normalizeResearchUrl } from '../supabase/functions/_shared/web-evidence.ts';
import type { Env } from '../supabase/functions/_shared/http.ts';

// 这一组用例只验证「契约与降级」：未配置不发请求、空结果不编造、错误不泄漏、
// 去重与实体不串、结构上没有匹配率。真实检索需要 TAVILY_API_KEY，见
// tests/venue-research-live.test.ts（无 key 即 skipped）。

const configured: Env = key => ({
  AGENT_WEB_SEARCH_ENABLED: '1',
  TAVILY_API_KEY: 'tvly-fixture-key',
  WEB_SEARCH_MAX_PER_TURN: '3',
  WEB_SEARCH_MAX_QUERIES_PER_RUN: '8',
})[key];

const json = (body: unknown, init: ResponseInit = {}) => Response.json(body, init);

function tavily(results: unknown[]): typeof fetch {
  return (async () => json({ results })) as unknown as typeof fetch;
}

describe('search_web 契约', () => {
  it('未配置或半配置时不发任何请求', async () => {
    expect(agentWebSearchEnabled(() => undefined)).toBe(false);
    expect(agentWebSearchEnabled(key => key === 'TAVILY_API_KEY' ? 'k' : undefined)).toBe(false);
    expect(agentWebSearchEnabled(key => key === 'AGENT_WEB_SEARCH_ENABLED' ? '1' : undefined)).toBe(false);
    expect(agentWebSearchEnabled(configured)).toBe(true);

    const fetcher = vi.fn() as unknown as typeof fetch;
    const result = await searchAgentWeb(() => undefined, { query: '上海草坪婚礼' }, createWebRunState(), fetcher);
    expect(result.status).toBe('not-configured');
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.missingEvidence).toEqual(['容纳能力', '承租', '价格', '档期']);
  });

  it('只打固定端点，请求体不含答案、禁止重定向，结果不带密钥', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return json({ results: [{ url: 'https://venue.example.com/hall', title: '湖畔宴会厅', content: '可容纳 300 人，场地费 8 万元/天' }] });
    }) as unknown as typeof fetch;
    const result = await searchAgentWeb(configured, { query: '上海 湖景 婚宴 场地' }, createWebRunState(), fetcher);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.tavily.com/search');
    expect(calls[0]!.init.method).toBe('POST');
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect(body.include_answer).toBe(false);
    expect(result.status).toBe('ok');
    expect(result.providerId).toBe('tavily');
    expect(result.results[0]!.id).toBe('W1');
    expect(JSON.stringify(result)).not.toContain('tvly-fixture-key');
  });

  it('拒绝 URL、多余字段与控制字符', () => {
    expect(agentWebSearchSchema.safeParse({ query: 'https://evil.example.com' }).success).toBe(false);
    expect(agentWebSearchSchema.safeParse({ query: '上海草坪婚礼', url: 'https://x.example.com' }).success).toBe(false);
    expect(agentWebSearchSchema.safeParse({ query: '上海\u0000草坪' }).success).toBe(false);
    expect(agentWebSearchSchema.safeParse({ query: '上海草坪婚礼' }).success).toBe(true);
    expect(agentFetchPageSchema.safeParse({ sourceId: 'https://evil.example.com' }).success).toBe(false);
    expect(agentFetchPageSchema.safeParse({ sourceId: 'W3' }).success).toBe(true);
  });

  it('成功但空结果就是 empty，不编造来源', async () => {
    const result = await searchAgentWeb(configured, { query: '不存在的场地' }, createWebRunState(), tavily([]));
    expect(result.status).toBe('empty');
    expect(result.results).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('W1');
  });

  it('去重：tracking 参数不同的同一页只保留一条', async () => {
    const fetcher = tavily([
      { url: 'https://venue.example.com/hall?utm_source=a&utm_medium=b', title: 'A 酒店宴会厅', content: '可容纳 200 人' },
      { url: 'https://venue.example.com/hall?utm_source=c', title: 'A 酒店宴会厅（重复）', content: '可容纳 200 人' },
    ]);
    const result = await searchAgentWeb(configured, { query: 'A 酒店宴会厅' }, createWebRunState(), fetcher);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.url).toBe('https://venue.example.com/hall');
    expect(normalizeResearchUrl('https://venue.example.com/hall?utm_source=x&fbclid=y#top')).toBe('https://venue.example.com/hall');
  });

  it('实体不串：酒店与其草坪各自取证据，容量不互相搬运', async () => {
    const fetcher = tavily([
      { url: 'https://venue.example.com/hotel', title: '湖畔酒店', content: '酒店可容纳 500 人' },
      { url: 'https://venue.example.com/hotel/lawn', title: '湖畔酒店草坪', content: '草坪位于湖边，适合仪式' },
    ]);
    const result = await searchAgentWeb(configured, { query: '湖畔酒店 草坪' }, createWebRunState(), fetcher);
    expect(result.results).toHaveLength(2);
    const [hotel, lawn] = result.results;
    expect(hotel!.entityKey).not.toBe(lawn!.entityKey);
    expect(hotel!.claims.find(claim => claim.key === '容纳能力')?.status).toBe('sourced');
    expect(lawn!.claims.find(claim => claim.key === '容纳能力')?.status).toBe('unsourced');
    expect(lawn!.claims.find(claim => claim.key === '容纳能力')?.sourceId).toBeNull();
  });

  it('结构上没有匹配率/置信度字段，排序只给可回指的 rankReason', async () => {
    const fetcher = tavily([{ url: 'https://venue.example.com/a', title: 'A', content: '可容纳 120 人' }]);
    const result = await searchAgentWeb(configured, { query: 'A 场地' }, createWebRunState(), fetcher);
    const encoded = JSON.stringify(result);
    expect(encoded).not.toMatch(/matchPercent|match_rate|confidence|score/i);
    expect(result.results[0]!.rankReason.every(reason => reason === 'local-only' || /W\d+/.test(reason))).toBe(true);
  });

  it('本轮预算用尽时降级而不抛错，也不发请求', async () => {
    const state = createWebRunState();
    const fetcher = vi.fn(async () => json({ results: [{ url: 'https://venue.example.com/a', title: 'A', content: '可容纳 120 人' }] })) as unknown as typeof fetch;
    for (let i = 0; i < 3; i++) await searchAgentWeb(configured, { query: `上海场地 ${i}` }, state, fetcher);
    const exhausted = await searchAgentWeb(configured, { query: '上海场地 再来一次' }, state, fetcher);
    expect(exhausted.status).toBe('budget-exhausted');
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe('fetch_page 受限抓取', () => {
  const robots = (body: string) => (async (url: string | URL | Request) =>
    String(url).endsWith('/robots.txt') ? new Response(body, { status: 200 }) : null);

  it('robots 禁止时不抓正文', async () => {
    const fetcher = (async (url: string | URL | Request) => {
      if (String(url).endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /', { status: 200 });
      return new Response('<html><body><p>不该到这里</p></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }) as unknown as typeof fetch;
    const state = createWebRunState();
    state.sources.set('W1', { url: 'https://venue.example.com/hall', title: '宴会厅' });
    const page = await fetchAgentPage(configured, { sourceId: 'W1' }, state, fetcher);
    expect(page.status).toBe('refused');
    expect(page.reason).toContain('robots');
  });

  it('取不到 robots 时保守拒抓；PDF 与非文本一律拒', async () => {
    const noRobots = (async (url: string | URL | Request) => {
      if (String(url).endsWith('/robots.txt')) return new Response('nope', { status: 404 });
      return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }) as unknown as typeof fetch;
    const state = createWebRunState();
    state.sources.set('W1', { url: 'https://venue.example.com/hall', title: '宴会厅' });
    expect((await fetchAgentPage(configured, { sourceId: 'W1' }, state, noRobots)).status).toBe('refused');

    const pdf = (async (url: string | URL | Request) => {
      if (String(url).endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /', { status: 200 });
      return new Response('%PDF-1.7', { status: 200, headers: { 'content-type': 'application/pdf' } });
    }) as unknown as typeof fetch;
    const state2 = createWebRunState();
    state2.sources.set('W2', { url: 'https://venue.example.com/menu', title: '菜单' });
    const page = await fetchAgentPage(configured, { sourceId: 'W2' }, state2, pdf);
    expect(page.status).toBe('refused');
    expect(page.reason).toContain('PDF');
  });

  it('超字节拒绝；正常 HTML 抽正文并剥脚本', async () => {
    const robotsOk = 'User-agent: *\nAllow: /\n';
    const big = (async (url: string | URL | Request) => {
      if (String(url).endsWith('/robots.txt')) return new Response(robotsOk, { status: 200 });
      return new Response('x'.repeat(600_001), { status: 200, headers: { 'content-type': 'text/html' } });
    }) as unknown as typeof fetch;
    const state = createWebRunState();
    state.sources.set('W1', { url: 'https://venue.example.com/big', title: '大页面' });
    expect((await fetchAgentPage(configured, { sourceId: 'W1' }, state, big)).status).toBe('unavailable');

    const ok = (async (url: string | URL | Request) => {
      if (String(url).endsWith('/robots.txt')) return new Response(robotsOk, { status: 200 });
      return new Response('<html><head><style>.a{}</style></head><body><script>alert(1)</script><p>草坪可容纳 120 人，' + '环境安静。'.repeat(20) + '</p></body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }) as unknown as typeof fetch;
    const state2 = createWebRunState();
    state2.sources.set('W3', { url: 'https://venue.example.com/lawn', title: '草坪' });
    const page = await fetchAgentPage(configured, { sourceId: 'W3' }, state2, ok);
    expect(page.status).toBe('read');
    expect(page.excerpt).toContain('草坪可容纳 120 人');
    expect(page.excerpt).not.toContain('alert(1)');
    expect(page.excerpt).not.toContain('.a{}');
  });

  it('模型可见副本里外链被替换，且正文标注为不可信数据', async () => {
    const fetcher = tavily([{ url: 'https://venue.example.com/hall', title: '宴会厅', content: '可容纳 300 人' }]);
    const result = await searchAgentWeb(configured, { query: '宴会厅' }, createWebRunState(), fetcher);
    const safe = JSON.stringify(modelSafeWebResult(result));
    expect(safe).not.toContain('https://venue.example.com/hall');
    expect(safe).toContain('[来源链接见资料卡]');
    expect(result.notice).toContain('不可信数据');
  });
});

describe('webSourceReceipt：交付回执只带编号与可核对链接', () => {
  it('无来源返回空串', () => {
    expect(webSourceReceipt(createWebRunState())).toBe('');
  });

  it('标题括号清洗，链接括号编码，按编号生成 markdown 回执', () => {
    const state = createWebRunState();
    state.sources.set('W1', { url: 'https://a.test/x(1).html', title: '场地（主）[东区]' });
    const receipt = webSourceReceipt(state);
    expect(receipt.startsWith('检索来源（待核对）：')).toBe(true);
    expect(receipt).toContain('[W1');
    expect(receipt).toContain('https://a.test/x%281%29.html');
    expect(receipt).not.toContain('(1).html');
  });

  it('标题为空时回落来源编号', () => {
    const state = createWebRunState();
    state.sources.set('W2', { url: 'https://b.test/p', title: '   ' });
    expect(webSourceReceipt(state)).toContain('W2');
  });

  it('回执受预算约束，放不下的条目不硬塞', () => {
    const state = createWebRunState();
    state.sources.set('W1', { url: 'https://a.test/' + 'x'.repeat(40), title: '长标题'.repeat(10) });
    expect(webSourceReceipt(state, 30)).toBe('');
  });
});
