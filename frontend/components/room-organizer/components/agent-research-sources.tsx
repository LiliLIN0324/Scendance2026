import type { VenueResearch } from '../lib/venue-research';

const SOURCE_TYPE_LABEL: Record<string, string> = {
  official: '官方页', venue: '场地方页', media: '媒体/平台', ugc: '用户内容', unknown: '来源类型未标注',
};

/**
 * 场地调研来源卡。唯一的来源列表，不另建第二处。
 * 逐条 claim 必须显示它自己的来源编号；取不到就写「未取证」，不留空、不推断。
 */
export function AgentResearchSources({ research }: { research: VenueResearch | null }): JSX.Element | null {
  if (!research) return null;
  const web = research.web;
  const missing = web?.missingEvidence ?? [];
  return <details className="ap-document-sources" aria-label="场地调研来源">
    <summary>场地调研来源 · {web?.sources.length ?? 0} 条网页</summary>
    <p>{web?.status === 'not-configured' ? '网页搜索尚未配置；当前依据为本地笔记和地图地点。'
      : web?.status === 'unavailable' ? '这次网页检索未完成；保留本地与地图依据。'
      : web?.status === 'empty' ? '本次网页搜索没有返回可用来源。' : '正文与搜索摘要分别标注，可打开原网页核对。'}</p>
    {missing.length ? <p role="status">仍缺：{missing.join('、')}（未取证）</p> : null}
    {web?.sources.map(source => <div key={source.id}>
      <a href={source.url} target="_blank" rel="noopener noreferrer">[{source.id}] {source.title}</a>
      <p>{source.contentStatus === 'read' ? '已取得正文摘录' : '仅搜索摘要'}
        {' · '}{source.publishedAt ?? '未标注时间'}
        {source.sourceType ? ` · ${SOURCE_TYPE_LABEL[source.sourceType] ?? '来源类型未标注'}` : ''}
        {' · 查询于 '}{web.searchedAt.slice(0, 10)}</p>
      <p>{source.excerpt || source.snippet}</p>
      {source.claims?.length ? <ul className="ap-claim-list">
        {source.claims.map(claim => <li key={claim.key}>
          {claim.key}：{claim.status === 'sourced' && claim.value ? `${claim.value}（${claim.sourceId}）` : '未取证'}
        </li>)}
      </ul> : null}
    </div>)}
    {research.localNotes.map(note => <p key={note.id}>[{note.id}] 本地笔记：{note.title} · {note.author}</p>)}
  </details>;
}
