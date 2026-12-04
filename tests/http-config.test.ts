import { describe, expect, it } from 'vitest';
import { allowedDownload, required, reserveCost, type Env } from '../supabase/functions/_shared/http.ts';

const env = (values: Record<string, string | undefined>): Env => (key) => values[key];

describe('required 配置读取', () => {
  it('有值原样返回', () => {
    expect(required(env({ FOO: 'bar' }), 'FOO')).toBe('bar');
  });

  it('缺值或空串抛 SERVICE_NOT_CONFIGURED 503', () => {
    expect(() => required(env({}), 'MISSING')).toThrow(expect.objectContaining({ code: 'SERVICE_NOT_CONFIGURED', status: 503 }));
    expect(() => required(env({ EMPTY: '' }), 'EMPTY')).toThrow(expect.objectContaining({ code: 'SERVICE_NOT_CONFIGURED', status: 503 }));
  });
});

describe('reserveCost 正整数额度', () => {
  it('正安全整数转数值返回', () => {
    expect(reserveCost(env({ N: '8' }), 'N')).toBe(8);
  });

  it('零、负数、小数、非数字、缺值都抛 BILLING_NOT_CONFIGURED 503', () => {
    for (const value of ['0', '-3', '1.5', 'abc', '']) {
      expect(() => reserveCost(env({ N: value }), 'N')).toThrow(expect.objectContaining({ code: 'BILLING_NOT_CONFIGURED', status: 503 }));
    }
    expect(() => reserveCost(env({}), 'N')).toThrow(expect.objectContaining({ code: 'BILLING_NOT_CONFIGURED', status: 503 }));
  });
});

describe('allowedDownload 白名单放行', () => {
  it('https 子域与裸域命中白名单时放行', () => {
    expect(allowedDownload('https://a.myqcloud.com/x.png', ['.myqcloud.com'])).toMatch(/^https:\/\//);
    expect(allowedDownload('https://myqcloud.com/x.png', ['myqcloud.com'])).toMatch(/^https:\/\//);
  });
});
