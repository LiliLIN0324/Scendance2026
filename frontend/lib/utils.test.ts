import { describe, expect, it } from 'vitest';
import { extractErrorMessage } from './utils';

describe('extractErrorMessage：按输入类型取最短错误文本', () => {
  it('Error 实例取 message', () => {
    expect(extractErrorMessage(new Error('连接超时'))).toBe('连接超时');
  });

  it('字符串原样返回', () => {
    expect(extractErrorMessage('plain reason')).toBe('plain reason');
  });

  it('数字 / null / undefined / 对象回落到通用文案', () => {
    expect(extractErrorMessage(42)).toBe('An unknown error occurred');
    expect(extractErrorMessage(null)).toBe('An unknown error occurred');
    expect(extractErrorMessage(undefined)).toBe('An unknown error occurred');
    expect(extractErrorMessage({ code: 500 })).toBe('An unknown error occurred');
  });
});
