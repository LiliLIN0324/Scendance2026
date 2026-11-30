import { describe, expect, it } from 'vitest';
import { safeOfficialLink } from './workspace-api';

describe('safeOfficialLink：只放行 http/https 官方链接，其余回落 null', () => {
  it('null 或空串回落 null', () => {
    expect(safeOfficialLink(null)).toBeNull();
    expect(safeOfficialLink('')).toBeNull();
  });

  it('https / http 归一为 href 放行', () => {
    expect(safeOfficialLink('https://example.com/news?a=1')).toBe('https://example.com/news?a=1');
    expect(safeOfficialLink('http://example.com')).toBe('http://example.com/');
  });

  it('非 http(s) 协议与非法字符串拒绝', () => {
    expect(safeOfficialLink('javascript:alert(1)')).toBeNull();
    expect(safeOfficialLink('ftp://example.com/file')).toBeNull();
    expect(safeOfficialLink('not a url')).toBeNull();
  });
});
