/**
 * 网页证据的纯函数层：URL 归一化、实体键、逐条取证。
 *
 * 单独成文件的原因：它同时被 Edge 工具循环（`agent-web-search.ts`）和
 * Pages 端点（`functions/api/venue-research.ts`）使用。两处必须用同一套口径，
 * 否则「同一页算一条还是两条」「容量会不会串到草坪」会在两个入口给出不同答案。
 * 本文件不依赖 zod、不发请求，便于两处共用与单测。
 */

export type WebClaimKey = '容纳能力' | '承租' | '价格' | '档期' | '位置';
export const WEB_CLAIM_KEYS: readonly WebClaimKey[] = ['容纳能力', '承租', '价格', '档期', '位置'];
export const REQUIRED_EVIDENCE: readonly WebClaimKey[] = ['容纳能力', '承租', '价格', '档期'];

export interface WebClaim {
  key: WebClaimKey;
  value: string | null;
  /** 指向来源编号；null 即未取证，UI 必须显示「未取证」。 */
  sourceId: string | null;
  quote: string | null;
  asOf: string | null;
  status: 'sourced' | 'unsourced';
}

export type WebSourceType = 'official' | 'venue' | 'media' | 'ugc' | 'unknown';

const TRACKING_PARAM = /^(?:utm_[a-z]+|fbclid|gclid|msclkid|spm|scm|ref|ref_src|source|share_[a-z]+|from|_hs[a-z]*)$/i;
const PRIVATE_SUFFIX = /(?:^|\.)(?:localhost|local|internal|intranet|test|example|invalid|home\.arpa)$/;

/**
 * 只允许 https、无凭据、无端口、非字面 IP、非内网后缀，并去掉 tracking 参数与 hash。
 *
 * 已知缺口：只校验**字面 host**，不做 DNS 解析，因此不防 DNS rebinding；
 * 要固定解析结果需要自定义连接层，不在本版范围。
 */
export function normalizeResearchUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || PRIVATE_SUFFIX.test(host)) return null;
    if (/(?:token|secret|password|signature|api[_-]?key)/i.test(url.search)) return null;
    for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
    url.hash = '';
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    return url.href;
  } catch { return null; }
}

export function sourceTypeOf(hostname: string): WebSourceType {
  const host = hostname.toLowerCase();
  if (/(?:^|\.)(?:xiaohongshu|weibo|douyin|zhihu|bilibili)\.com$/.test(host)) return 'ugc';
  if (/(?:^|\.)(?:ctrip|qunar|mafengwo|tripadvisor|booking)\.(?:com|cn)$/.test(host)) return 'media';
  if (/(?:^|\.)(?:dianping|meituan)\.com$/.test(host)) return 'unknown';
  if (/(?:^|\.)(?:marriott|hilton|hyatt|ihg|accor|wyndham|shangri-la|starwoodhotels)\./.test(host)) return 'official';
  if (/\.(?:gov\.cn|gov)$/.test(host)) return 'official';
  return /^www\./.test(host) ? 'unknown' : 'venue';
}

/** 实体键：同一酒店的不同页面不是同一实体，其草坪更是独立实体。 */
export function entityKeyOf(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const segments = url.pathname.split('/').filter(Boolean).slice(0, 2);
    return `${url.hostname.toLowerCase()}${segments.length ? `/${segments.join('/')}` : ''}`.slice(0, 180);
  } catch { return rawUrl.slice(0, 180); }
}

const CLAIM_PATTERNS: Record<WebClaimKey, RegExp> = {
  容纳能力: /(\d{2,4})\s*(?:人|位|桌|席)/,
  承租: /(?:出租|承租|租金|场地费|租赁|可租)/,
  价格: /(?:[¥￥$]\s?\d[\d,.]*|\d+(?:\.\d+)?\s*(?:万元|元))/,
  档期: /(?:档期|可预约|周末|工作日|节假日|available dates?)/i,
  位置: /(?:地址|位于|坐落)/,
};

/** 逐条取证：每条 claim 只从它自己那条来源里取，绝不跨实体搬运。 */
export function claimsFromSource(sourceId: string, sourceText: string, asOf: string | null): WebClaim[] {
  return WEB_CLAIM_KEYS.map(key => {
    const match = CLAIM_PATTERNS[key].exec(sourceText);
    if (!match) return { key, value: null, sourceId: null, quote: null, asOf: null, status: 'unsourced' as const };
    const start = Math.max(0, match.index - 40);
    const quote = sourceText.slice(start, Math.min(sourceText.length, match.index + match[0].length + 60)).trim();
    return {
      key, value: match[0].trim().slice(0, 60), sourceId,
      quote: quote.slice(0, 160), asOf, status: 'sourced' as const,
    };
  });
}

/** 缺少哪几类必需证据（四类：容纳能力/承租/价格/档期）。 */
export function missingEvidenceOf(claimsBySource: readonly WebClaim[][]): WebClaimKey[] {
  return REQUIRED_EVIDENCE.filter(key => !claimsBySource.some(claims => claims.some(claim => claim.key === key && claim.status === 'sourced')));
}
