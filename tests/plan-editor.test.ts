import { describe, expect, it } from 'vitest';
import {
  currencySymbol,
  formatMoney,
  isLogoUrl,
  parseLengthPrecisionM,
  resolveSetting,
  sanitizeStudioSettings,
} from '../supabase/functions/_shared/plan-editor.ts';

describe('currencySymbol：货币代码查表符号', () => {
  it('五种货币各取对应符号', () => {
    expect(currencySymbol('CNY')).toBe('¥');
    expect(currencySymbol('USD')).toBe('$');
    expect(currencySymbol('EUR')).toBe('€');
    expect(currencySymbol('GBP')).toBe('£');
    expect(currencySymbol('JPY')).toBe('¥');
  });
});

describe('formatMoney：金额格式化与非有限回落', () => {
  it('非有限金额回落破折号，不拼出 NaN/Infinity', () => {
    expect(formatMoney(Number.NaN)).toBe('—');
    expect(formatMoney(Number.POSITIVE_INFINITY)).toBe('—');
  });

  it('常规货币保留两位小数，日元取整', () => {
    expect(formatMoney(12.5, 'CNY')).toBe('¥12.50');
    expect(formatMoney(10, 'USD')).toBe('$10.00');
    expect(formatMoney(12.5, 'JPY')).toBe('¥13');
  });
});

describe('parseLengthPrecisionM：精度步长匹配', () => {
  it('命中三个合法步长之一', () => {
    expect(parseLengthPrecisionM(0.01)).toBe(0.01);
    expect(parseLengthPrecisionM(0.1)).toBe(0.1);
    expect(parseLengthPrecisionM(1)).toBe(1);
  });

  it('非数字、非有限或未落在步长上时回落 undefined', () => {
    expect(parseLengthPrecisionM(0.05)).toBeUndefined();
    expect(parseLengthPrecisionM(Number.NaN)).toBeUndefined();
    expect(parseLengthPrecisionM('0.1')).toBeUndefined();
    expect(parseLengthPrecisionM(undefined)).toBeUndefined();
  });
});

describe('isLogoUrl：报价抬头 logo 白名单', () => {
  it('接受本机 data URL 与 https 地址', () => {
    expect(isLogoUrl('data:image/png;base64,SGVsbG8=')).toBe(true);
    expect(isLogoUrl('data:image/webp;base64,AAAA+/=')).toBe(true);
    expect(isLogoUrl('https://example.com/logo.png')).toBe(true);
  });

  it('拒绝空串、超长、http、非图片 data URL 与任意脚本', () => {
    expect(isLogoUrl('')).toBe(false);
    expect(isLogoUrl('x'.repeat(80_001))).toBe(false);
    expect(isLogoUrl('http://example.com/logo.png')).toBe(false);
    expect(isLogoUrl('data:image/gif;base64,AAAA')).toBe(false);
    expect(isLogoUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('resolveSetting：方案值优先，回落个人/团队，最后内置默认', () => {
  it('方案值存在时取方案并标 plan', () => {
    expect(resolveSetting('客厅', '书房', '默认厅', 'personal')).toEqual({ value: '客厅', source: 'plan' });
  });

  it('方案值缺失时回落个人档并标对应来源', () => {
    expect(resolveSetting(null, '书房', '默认厅', 'personal')).toEqual({ value: '书房', source: 'personal' });
    expect(resolveSetting(undefined, '书房', '默认厅', 'team')).toEqual({ value: '书房', source: 'team' });
  });

  it('方案与回落都缺失时取内置默认并标 builtin', () => {
    expect(resolveSetting(undefined, null, '默认厅', 'personal')).toEqual({ value: '默认厅', source: 'builtin' });
  });

  it('空白串与非有限数不算存在，继续回落', () => {
    expect(resolveSetting('  ', '书房', '默认厅', 'personal')).toEqual({ value: '书房', source: 'personal' });
    expect(resolveSetting(Number.NaN, 2, 5, 'personal')).toEqual({ value: 2, source: 'personal' });
  });
});

describe('sanitizeStudioSettings：只收白名单与区间内的编辑档字段', () => {
  it('非对象输入回落空档', () => {
    expect(sanitizeStudioSettings(null)).toEqual({});
    expect(sanitizeStudioSettings([])).toEqual({});
    expect(sanitizeStudioSettings(5)).toEqual({});
  });

  it('合法字段 trim 后保留，落在币种/单位/区间白名单内', () => {
    expect(sanitizeStudioSettings({
      companyName: '  幕景活动  ',
      quoteContact: '张三',
      logoUrl: 'data:image/png;base64,SGVsbG8=',
      currency: 'USD',
      defaultUnit: 'm',
      defaultAisleClearM: 1.2,
      defaultBoothSpacingM: 2,
    })).toEqual({
      companyName: '幕景活动',
      quoteContact: '张三',
      logoUrl: 'data:image/png;base64,SGVsbG8=',
      currency: 'USD',
      defaultUnit: 'm',
      defaultAisleClearM: 1.2,
      defaultBoothSpacingM: 2,
    });
  });

  it('空白抬头、非法币种/单位与越界数值、非白名单 logo 一律剔除', () => {
    expect(sanitizeStudioSettings({
      companyName: '   ',
      currency: 'XXX',
      defaultUnit: 'km',
      defaultAisleClearM: 20,
      defaultBoothSpacingM: 9,
      logoUrl: 'javascript:alert(1)',
    })).toEqual({});
  });
});
