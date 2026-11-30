import { describe, expect, it } from 'vitest';
import { handleVenueResearch } from '../functions/api/venue-research.ts';

/**
 * 真端点 smoke：**没有 TAVILY_API_KEY 时必须 skipped，不能算通过**。
 *
 * 依据 `.temp/agent-audit/web-retrieval-design.md` §6.3：未配置 key 时产品返回
 * `not-configured`，那是契约正确，不是「联网已验证」。只有真跑过 key、拿到真实
 * `contentStatus === 'read'` 的正文，才允许写「真实来源已验证」。
 *
 * 本机执行：`TAVILY_API_KEY=... npm test -- venue-research-live`
 * （vitest 不会读根 `.env.local`，key 必须显式进环境。）
 */
const apiKey = (process.env.TAVILY_API_KEY ?? '').trim();

describe.skipIf(!apiKey)('venue research 真端点 smoke', () => {
  it('至少返回一条可读正文，且不回传密钥', async () => {
    const startedAt = Date.now();
    const response = await handleVenueResearch(
      new Request(`http://fixture.local/api/venue-research?q=${encodeURIComponent('上海 草坪婚礼 场地 容纳人数')}`),
      { TAVILY_API_KEY: apiKey },
    );
    expect(response.status).toBe(200);
    const body = await response.json() as {
      status: string;
      searchedAt: string;
      sources: { url: string; contentStatus: string; excerpt: string }[];
    };
    expect(body.status).toBe('ok');
    expect(body.sources.length).toBeGreaterThan(0);
    expect(body.sources.some(source => source.contentStatus === 'read' && source.excerpt.length > 0)).toBe(true);
    expect(new Date(body.searchedAt).getTime()).toBeGreaterThanOrEqual(startedAt - 60_000);
    expect(JSON.stringify(body)).not.toContain(apiKey);
  }, 60_000);
});
