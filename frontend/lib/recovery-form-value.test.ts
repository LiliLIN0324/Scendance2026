import { describe, expect, it } from 'vitest';
import { sameRecoveryFormValue } from './recovery-form-value';

describe('sameRecoveryFormValue 精确等值比较', () => {
  it('-0 与 -0 等价；-0 与 0 按符号区分', () => {
    expect(sameRecoveryFormValue(-0, -0)).toBe(true);
    expect(sameRecoveryFormValue(-0, 0)).toBe(false);
  });

  it('null 与 undefined 不等，布尔/数字与同形字符串不等', () => {
    expect(sameRecoveryFormValue(null, undefined)).toBe(false);
    expect(sameRecoveryFormValue(true, 'true')).toBe(false);
    expect(sameRecoveryFormValue(1, '1')).toBe(false);
  });

  it('同值字符串等价，异值不等', () => {
    expect(sameRecoveryFormValue('plan-a', 'plan-a')).toBe(true);
    expect(sameRecoveryFormValue('plan-a', 'plan-b')).toBe(false);
  });

  it('循环引用抛错', () => {
    const a: Record<string, unknown> = {};
    a.self = a;
    expect(() => sameRecoveryFormValue(a, a)).toThrow('恢复表单包含不支持的数据。');
  });

  it('非普通对象（类实例）抛错', () => {
    class X {}
    expect(() => sameRecoveryFormValue(new X(), new X())).toThrow('恢复表单包含不支持的数据。');
  });

  it('带 symbol 键抛错', () => {
    const obj: Record<string | symbol, unknown> = { a: 1 };
    obj[Symbol('secret')] = 2;
    expect(() => sameRecoveryFormValue(obj, obj)).toThrow('恢复表单包含不支持的数据。');
  });

  it('取值器（getter）抛错', () => {
    const obj = Object.defineProperty({}, 'x', { get: () => 1, configurable: true });
    expect(() => sameRecoveryFormValue(obj, obj)).toThrow('恢复表单包含不支持的取值器。');
  });
});
