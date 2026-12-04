// @vitest-environment jsdom
/**
 * 场地调研来源卡护栏（2026-12-05 第二十三批）。
 *
 * 为什么补：这是**唯一的**来源列表（「不另建第二处」）。它坏掉的表现最坏——把「未取证」
 * 显示成空、把「仅搜索摘要」显示成「已取得正文」、把来源类型吞掉，用户就会把没核过的
 * 数字当成核过的。注释里写死了三条口径：逐条 claim 必须显示自己的来源编号、取不到就写
 * 「未取证」、不留空不推断；这里逐条钉住。
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgentResearchSources } from './agent-research-sources';
import type { VenueWebResearch, VenueWebSource } from '../../../../functions/api/venue-research';
import type { WebClaim, WebClaimKey, WebSourceType } from '../../../../supabase/functions/_shared/web-evidence';
import type { VenueResearch } from '../lib/venue-research';

const SEARCHED_AT = '2026-12-01T08:30:00.000Z';

function makeSource(init: {
  id?: string;
  title?: string;
  url?: string;
  snippet?: string;
  excerpt?: string;
  contentStatus?: 'read' | 'snippet-only';
  publishedAt?: string | null;
  sourceType?: WebSourceType;
  claims?: WebClaim[];
} = {}): VenueWebSource {
  const source: VenueWebSource = {
    id: init.id ?? 'S1',
    title: init.title ?? '某酒店官网',
    url: init.url ?? 'https://example.com/hotel',
    snippet: init.snippet ?? '搜索摘要一句话',
    excerpt: init.excerpt ?? '',
    contentStatus: init.contentStatus ?? 'snippet-only',
  };
  return {
    ...source,
    ...(init.publishedAt !== undefined ? { publishedAt: init.publishedAt } : {}),
    ...(init.sourceType !== undefined ? { sourceType: init.sourceType } : {}),
    ...(init.claims !== undefined ? { claims: init.claims } : {}),
  };
}

function makeClaim(init: {
  key: WebClaimKey;
  value: string | null;
  sourceId: string | null;
  status: 'sourced' | 'unsourced';
}): WebClaim {
  return { key: init.key, value: init.value, sourceId: init.sourceId, quote: null, asOf: null, status: init.status };
}

function makeResearch(init: { web?: VenueWebResearch; notes?: VenueResearch['localNotes'] } = {}): VenueResearch {
  const research: VenueResearch = {
    collectedAt: '2026-12-01T00:00:00.000Z',
    localNotes: init.notes ?? [],
    searches: [],
  };
  return init.web ? { ...research, web: init.web } : research;
}

function makeWeb(init: Partial<VenueWebResearch> = {}): VenueWebResearch {
  return {
    status: 'ok',
    query: '杭州 户外婚礼 场地',
    searchedAt: SEARCHED_AT,
    sources: [],
    ...init,
  };
}

/** 每条来源块里紧跟链接的那一行（状态 / 时间 / 类型 / 查询日期）；正文是它的下一条 <p>。 */
function metaLines(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('details > div')).map(div => div.querySelector('p')?.textContent ?? '');
}

describe('AgentResearchSources 场地调研来源', () => {
  it('没有调研结果就不渲染任何节点', () => {
    const { container } = render(<AgentResearchSources research={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('外层是带名字的 details，摘要写清网页条数', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [makeSource(), makeSource({ id: 'S2' })] }) })} />,
    );
    const outer = container.firstElementChild as HTMLElement;
    expect(outer.tagName).toBe('DETAILS');
    expect(outer.className).toBe('ap-document-sources');
    expect(outer.getAttribute('aria-label')).toBe('场地调研来源');
    expect(outer.querySelector(':scope > summary')?.textContent).toBe('场地调研来源 · 2 条网页');
  });

  it('没跑过网页检索（web 缺省）也不抛：0 条网页，本地笔记照常列出', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({
        notes: [{ id: 'R16', name: '西子宾馆', title: '一分钟了解一家婚宴酒店', author: '杭州婚博会', area: '杭州|西湖景区' }],
      })} />,
    );
    expect(container.querySelector('summary')?.textContent).toBe('场地调研来源 · 0 条网页');
    expect(container.querySelectorAll('details > div > a')).toHaveLength(0);
    expect(container.textContent).toContain('[R16] 本地笔记：一分钟了解一家婚宴酒店 · 杭州婚博会');
  });

  it.each([
    ['not-configured', '网页搜索尚未配置；当前依据为本地笔记和地图地点。'],
    ['unavailable', '这次网页检索未完成；保留本地与地图依据。'],
    ['empty', '本次网页搜索没有返回可用来源。'],
    ['ok', '正文与搜索摘要分别标注，可打开原网页核对。'],
  ] as const)('status=%s 时状态句逐字对应', (status, sentence) => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ status }) })} />,
    );
    expect(Array.from(container.querySelectorAll('details > p')).map(node => node.textContent)).toEqual([sentence]);
  });

  it('仍缺的证据必须写出来并标「未取证」，用 role=status 让人能听到', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({
        web: makeWeb({ missingEvidence: ['容纳能力', '价格'] }),
      })} />,
    );
    const status = container.querySelector('p[role="status"]') as HTMLElement;
    expect(status.textContent).toBe('仍缺：容纳能力、价格（未取证）');
  });

  it('没有缺项就不渲染那一行（空数组与缺省都不渲染）', () => {
    const withEmpty = render(<AgentResearchSources research={makeResearch({ web: makeWeb({ missingEvidence: [] }) })} />);
    expect(withEmpty.container.querySelector('p[role="status"]')).toBeNull();
    const without = render(<AgentResearchSources research={makeResearch({ web: makeWeb() })} />);
    expect(without.container.querySelector('p[role="status"]')).toBeNull();
  });

  it('每条来源是一个外链：编号 + 标题，新窗口打开且带 noopener', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [makeSource({ id: 'S3', title: '草坪婚礼指南', url: 'https://example.com/lawn' })] }) })} />,
    );
    const link = container.querySelector('details > div > a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://example.com/lawn');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.textContent).toBe('[S3] 草坪婚礼指南');
  });

  it('正文取得与否必须分开说：read=已取得正文摘录，snippet-only=仅搜索摘要', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [
        makeSource({ id: 'S1', contentStatus: 'read', publishedAt: '2026-11-20', sourceType: 'official' }),
        makeSource({ id: 'S2', contentStatus: 'snippet-only', publishedAt: '2026-11-20', sourceType: 'official' }),
      ] }) })} />,
    );
    expect(metaLines(container)).toEqual([
      '已取得正文摘录 · 2026-11-20 · 官方页 · 查询于 2026-12-01',
      '仅搜索摘要 · 2026-11-20 · 官方页 · 查询于 2026-12-01',
    ]);
  });

  it('来源没标发布时间就写「未标注时间」，不拿查询时间冒充', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [
        makeSource({ id: 'S1', publishedAt: null }),
        makeSource({ id: 'S2' }),
      ] }) })} />,
    );
    const lines = metaLines(container);
    expect(lines[0]).toBe('仅搜索摘要 · 未标注时间 · 查询于 2026-12-01');
    expect(lines[1]).toBe('仅搜索摘要 · 未标注时间 · 查询于 2026-12-01');
  });

  it.each([
    ['official', '官方页'],
    ['venue', '场地方页'],
    ['media', '媒体/平台'],
    ['ugc', '用户内容'],
    ['unknown', '来源类型未标注'],
  ] as const)('来源类型 %s 显示为「%s」', (sourceType, label) => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [makeSource({ publishedAt: '2026-11-20', sourceType })] }) })} />,
    );
    expect(metaLines(container)[0]).toBe(`仅搜索摘要 · 2026-11-20 · ${label} · 查询于 2026-12-01`);
  });

  it('没登记的来源类型不许静默消失，回落到「来源类型未标注」', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [
        makeSource({ publishedAt: '2026-11-20', sourceType: 'forum' as WebSourceType }),
      ] }) })} />,
    );
    expect(metaLines(container)[0]).toContain('来源类型未标注');
  });

  it('来源没给类型字段时整段不出现（不凭空补一个类型）', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [makeSource({ publishedAt: '2026-11-20' })] }) })} />,
    );
    const line = metaLines(container)[0];
    expect(line).toBe('仅搜索摘要 · 2026-11-20 · 查询于 2026-12-01');
    for (const label of ['官方页', '场地方页', '媒体/平台', '用户内容', '来源类型未标注']) {
      expect(line).not.toContain(label);
    }
  });

  it('「查询于」只显示日期部分，不把时间戳整串甩给人', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ searchedAt: '2026-12-01T08:30:00.000Z', sources: [makeSource()] }) })} />,
    );
    expect(metaLines(container)[0]).toContain('查询于 2026-12-01');
    expect(metaLines(container)[0]).not.toContain('T08:30');
  });

  it('正文优先取摘录，摘录为空才回落搜索摘要', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [
        makeSource({ id: 'S1', excerpt: '摘录：草坪可容纳 300 人', snippet: '摘要' }),
        makeSource({ id: 'S2', excerpt: '', snippet: '只有摘要：草坪可容纳 300 人' }),
      ] }) })} />,
    );
    const bodies = Array.from(container.querySelectorAll('details > div > p')).map(node => node.textContent ?? '');
    expect(bodies).toContain('摘录：草坪可容纳 300 人');
    expect(bodies).toContain('只有摘要：草坪可容纳 300 人');
  });

  it('逐条 claim 带自己的来源编号；取不到就写「未取证」，不留空', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [makeSource({
        claims: [
          makeClaim({ key: '容纳能力', value: '300 人', sourceId: 'S1', status: 'sourced' }),
          makeClaim({ key: '承租', value: null, sourceId: null, status: 'unsourced' }),
          makeClaim({ key: '价格', value: '', sourceId: 'S2', status: 'sourced' }),
        ],
      })] }) })} />,
    );
    const items = Array.from(container.querySelectorAll('ul.ap-claim-list > li')).map(node => node.textContent);
    expect(items).toEqual([
      '容纳能力：300 人（S1）',
      '承租：未取证',
      '价格：未取证',
    ]);
  });

  it('来源没带 claim 就不渲染清单（不造一个空的「未取证」列表）', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({ web: makeWeb({ sources: [makeSource()] }) })} />,
    );
    expect(container.querySelector('ul.ap-claim-list')).toBeNull();
  });

  it('本地笔记逐条列出编号、标题与作者', () => {
    const { container } = render(
      <AgentResearchSources research={makeResearch({
        web: makeWeb(),
        notes: [
          { id: 'R16', name: '西子宾馆', title: '一分钟了解一家婚宴酒店', author: '杭州婚博会', area: '杭州|西湖景区' },
          { id: 'R24', name: '华北饭店', title: '能看到西湖的户外婚礼', author: '杭州户外婚礼场地', area: '杭州|西湖景区' },
        ],
      })} />,
    );
    const notes = Array.from(container.querySelectorAll('details > p')).map(node => node.textContent);
    expect(notes).toContain('[R16] 本地笔记：一分钟了解一家婚宴酒店 · 杭州婚博会');
    expect(notes).toContain('[R24] 本地笔记：能看到西湖的户外婚礼 · 杭州户外婚礼场地');
  });
});
