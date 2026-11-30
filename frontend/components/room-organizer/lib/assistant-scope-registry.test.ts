import { describe, expect, it } from 'vitest';
import { scopeDisplayName } from './assistant-scope-registry';

describe('scopeDisplayName：活动名兜底，不显示完整内部 id', () => {
  it('名录里有映射名时返回 trim 后的名字', () => {
    const names = { 'project:abc-1234': '  西湖草坪婚礼  ' };
    expect(scopeDisplayName('project:abc-1234', names)).toBe('西湖草坪婚礼');
  });

  it('映射名仅空白时回落 id 尾号兜底', () => {
    expect(scopeDisplayName('project:abc-1234', { 'project:abc-1234': '   ' })).toBe('活动 1234');
  });

  it('无前缀 scope 直接取字母数字尾 4 位', () => {
    expect(scopeDisplayName('def-5678', {})).toBe('活动 5678');
  });

  it('剥离 project: 前缀后再取尾号', () => {
    expect(scopeDisplayName('project:abc-1234', {})).toBe('活动 1234');
  });

  it('去掉非字母数字字符，符号不进尾号', () => {
    expect(scopeDisplayName('project:uuid-3fo4fmtukcw4', {})).toBe('活动 kcw4');
  });

  it('没有任何字母数字尾号时回落「未命名活动」', () => {
    expect(scopeDisplayName('project:---', {})).toBe('未命名活动');
  });
});
