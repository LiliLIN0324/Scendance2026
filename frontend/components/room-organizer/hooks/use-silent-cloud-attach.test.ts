import { describe, expect, it } from 'vitest';
import { defaultAttachName } from './use-silent-cloud-attach';

describe('defaultAttachName 默认挂云命名', () => {
  it('按注入日期生成「未命名方案 · MM-DD」，月日补零', () => {
    expect(defaultAttachName(new Date(2026, 0, 5))).toBe('未命名方案 · 01-05');
    expect(defaultAttachName(new Date(2026, 11, 4))).toBe('未命名方案 · 12-04');
  });
});
