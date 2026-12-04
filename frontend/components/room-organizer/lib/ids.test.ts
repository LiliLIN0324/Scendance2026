import { describe, expect, it } from 'vitest';
import { randomId, randomSuffix, withHouseId } from './ids';

describe('ids', () => {
  it('withHouseId 已有 id 时原样返回，不补前缀、不改引用', () => {
    const layout: { id?: string; name: string } = { id: 'house-existing', name: 'Mine' };
    const out = withHouseId(layout);
    expect(out).toBe(layout);
    expect(out.id).toBe('house-existing');
  });

  it('withHouseId 无 id 时补 house- 前缀与两段随机后缀，原对象不动', () => {
    const layout: { id?: string; name: string } = { name: 'Blank' };
    const out = withHouseId(layout);
    expect(out).not.toBe(layout);
    expect(layout).not.toHaveProperty('id');
    expect(out.id).toMatch(/^house-[0-9a-z]{8}$/);
  });

  it('randomSuffix 返回 4 个 base36 字符', () => {
    for (let i = 0; i < 20; i += 1) {
      const suffix = randomSuffix();
      expect(suffix).toHaveLength(4);
      expect(suffix).toMatch(/^[0-9a-z]{4}$/);
    }
  });

  it('randomId 返回非空标识', () => {
    expect(randomId('house')).toBeTruthy();
    expect(typeof randomId('house')).toBe('string');
  });
});
