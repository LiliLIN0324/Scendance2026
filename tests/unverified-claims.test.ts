import { describe, expect, it } from 'vitest';
import { hideUnverifiedSafetyClaim, redactPrivateModelReview } from '../supabase/functions/_shared/unverified-claims.ts';

describe('hideUnverifiedSafetyClaim：安全词与验收断言同时命中才隐藏', () => {
  it('同时含安全词与达标断言 → 隐藏文案', () => {
    expect(hideUnverifiedSafetyClaim('防火达标')).toBe('模型意见含未核验安全结论，已隐藏');
    expect(hideUnverifiedSafetyClaim('疏散通道已验收合格')).toBe('模型意见含未核验安全结论，已隐藏');
  });

  it('只含安全词或只含断言 → 原样保留', () => {
    expect(hideUnverifiedSafetyClaim('消防设施待核查')).toBe('消防设施待核查');
    expect(hideUnverifiedSafetyClaim('桌椅摆放布置')).toBe('桌椅摆放布置');
  });
});

describe('redactPrivateModelReview：私密链接/凭据/敏感键递归脱敏', () => {
  it('Bearer token 与 http 链接在字符串中隐藏', () => {
    expect(redactPrivateModelReview('Bearer abcdef0123456789')).toBe('[私密内容已隐藏]');
    expect(redactPrivateModelReview('https://example.com/secret')).toBe('[私密内容已隐藏]');
    expect(redactPrivateModelReview('普通文案')).toBe('普通文案');
  });

  it('数组递归脱敏，非字符串原样返回', () => {
    expect(redactPrivateModelReview(['ok', 'Bearer xyz'])).toEqual(['ok', '[私密内容已隐藏]']);
    expect(redactPrivateModelReview(42)).toBe(42);
    expect(redactPrivateModelReview(null)).toBeNull();
  });

  it('对象敏感键的值隐藏，普通键递归值', () => {
    const cleaned = redactPrivateModelReview({ note: 'ok', token: 'abc123', nested: { secret: 'x', title: 'y' } }) as Record<string, unknown>;
    expect(cleaned.note).toBe('ok');
    expect(cleaned.token).toBe('[私密内容已隐藏]');
    const nested = cleaned.nested as Record<string, unknown>;
    expect(nested.secret).toBe('[私密内容已隐藏]');
    expect(nested.title).toBe('y');
  });
});
