import { describe, expect, it } from 'vitest';
import {
  claimsFromSource,
  entityKeyOf,
  missingEvidenceOf,
  normalizeResearchUrl,
  sourceTypeOf,
} from '../supabase/functions/_shared/web-evidence.ts';

describe('sourceTypeOf：按 host 分派证据来源档位', () => {
  it('UGC 平台归 ugc', () => {
    for (const host of ['xiaohongshu.com', 'www.douyin.com', 'zhihu.com', 'bilibili.com', 'weibo.com']) {
      expect(sourceTypeOf(host)).toBe('ugc');
    }
  });

  it('旅游点评平台归 media', () => {
    for (const host of ['ctrip.com', 'qunar.cn', 'mafengwo.cn', 'tripadvisor.com', 'booking.com']) {
      expect(sourceTypeOf(host)).toBe('media');
    }
  });

  it('本地生活平台与无归属 www 站点归 unknown', () => {
    expect(sourceTypeOf('dianping.com')).toBe('unknown');
    expect(sourceTypeOf('meituan.com')).toBe('unknown');
    expect(sourceTypeOf('www.example.com')).toBe('unknown');
  });

  it('酒店集团官网与政府域名归 official', () => {
    for (const host of ['marriott.com', 'hilton.com', 'x.shangri-la.com', 'hotel.gov.cn', 'city.gov']) {
      expect(sourceTypeOf(host)).toBe('official');
    }
  });

  it('其余无 www 普通站点归 venue', () => {
    expect(sourceTypeOf('venue.example.com')).toBe('venue');
  });
});

describe('entityKeyOf：同一实体不同页面/参数不并键', () => {
  it('取 host 与前两段路径，参数与 hash 不入键', () => {
    expect(entityKeyOf('https://www.marriott.com/hotels/travel/shaxxx/overview?x=1#anchor')).toBe(
      'www.marriott.com/hotels/travel',
    );
    expect(entityKeyOf('https://lawn.example.com/')).toBe('lawn.example.com');
  });

  it('非法 URL 回落原始串并截断 180', () => {
    expect(entityKeyOf('not a url')).toBe('not a url');
    const long = 'a'.repeat(260);
    expect(entityKeyOf(long).length).toBe(180);
  });
});

describe('normalizeResearchUrl：fail-closed 护栏', () => {
  it('非 https、带凭据、带端口、字面 IP、内网后缀、凭据参数均拒绝', () => {
    expect(normalizeResearchUrl('http://example.com/')).toBeNull();
    expect(normalizeResearchUrl('https://user:pass@example.com/')).toBeNull();
    expect(normalizeResearchUrl('https://example.com:8443/')).toBeNull();
    expect(normalizeResearchUrl('https://1.2.3.4/')).toBeNull();
    expect(normalizeResearchUrl('https://example.invalid/')).toBeNull();
    expect(normalizeResearchUrl('https://localhost/')).toBeNull();
    expect(normalizeResearchUrl('https://example.com/?token=abc')).toBeNull();
    expect(normalizeResearchUrl('https://example.com/?api_key=abc')).toBeNull();
  });

  it('干净 https 域名保留并去掉末尾斜杠', () => {
    expect(normalizeResearchUrl('https://venue.example.com/hall/')).toBe('https://venue.example.com/hall');
  });
});

describe('claimsFromSource：每条 claim 只从自己那条来源取证', () => {
  it('命中的四类必需证据加位置标 sourced，回带 sourceId/value/asOf', () => {
    const claims = claimsFromSource('W1', '可容纳 300 人，租金 2 万元，档期周末可预约，地址在西湖边', '2026-11-30');
    const byKey = Object.fromEntries(claims.map(c => [c.key, c]));
    expect(byKey['容纳能力']!.status).toBe('sourced');
    expect(byKey['容纳能力']!.value).toContain('300');
    expect(byKey['承租']!.status).toBe('sourced');
    expect(byKey['价格']!.status).toBe('sourced');
    expect(byKey['档期']!.status).toBe('sourced');
    expect(byKey['位置']!.status).toBe('sourced');
    for (const claim of claims) {
      expect(claim.sourceId).toBe('W1');
      expect(claim.asOf).toBe('2026-11-30');
    }
  });

  it('未命中的 claim 全 null 且标 unsourced，不跨条目搬运', () => {
    const claims = claimsFromSource('W2', '草坪开阔，适合户外仪式', null);
    for (const claim of claims) {
      expect(claim.status).toBe('unsourced');
      expect(claim.value).toBeNull();
      expect(claim.sourceId).toBeNull();
      expect(claim.quote).toBeNull();
      expect(claim.asOf).toBeNull();
    }
  });
});

describe('missingEvidenceOf：只核对四类必需证据，位置不计入', () => {
  it('空来源清单四类全缺', () => {
    expect(missingEvidenceOf([])).toEqual(['容纳能力', '承租', '价格', '档期']);
  });

  it('某类在任一来源 sourced 后即不再列为缺失', () => {
    const claims = claimsFromSource('W1', '可容纳 300 人，地址在西湖边', null);
    expect(missingEvidenceOf([claims])).toEqual(['承租', '价格', '档期']);
  });

  it('位置即使 sourced 也不影响必需证据判定', () => {
    const claims = claimsFromSource('W1', '位于西湖边', null);
    expect(missingEvidenceOf([claims])).toEqual(['容纳能力', '承租', '价格', '档期']);
  });
});
