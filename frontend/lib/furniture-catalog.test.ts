import { describe, expect, it } from 'vitest';
import { FURNITURE_CATALOG, getCatalogByType, getCatalogForZone } from './furniture-catalog';

describe('furniture-catalog 查询', () => {
  it('getCatalogByType 取第一条匹配，圆桌带圆台与配椅数', () => {
    const table = getCatalogByType('dining-table');
    expect(table?.name).toBe('圆桌');
    expect(table?.tableShape).toBe('round');
    expect(table?.chairsPerTable).toBe(8);
  });

  it('同名多条时 getCatalogByType 按 catalog 顺序取首条', () => {
    expect(getCatalogByType('dining-chair')?.zoneTypes).toContain('roundtable');
  });

  it('getCatalogForZone 用 zoneTypes 在同名条目中二选一', () => {
    expect(getCatalogForZone('dining-chair', 'roundtable')?.name).toBe('餐椅');
    expect(getCatalogForZone('dining-chair', 'checkin')?.name).toBe('工作椅');
  });

  it('未知 type 或 type 与 zone 不匹配时返回 undefined', () => {
    expect(getCatalogByType('not-a-furniture')).toBeUndefined();
    expect(getCatalogForZone('dining-chair', 'reserved')).toBeUndefined();
  });

  it('目录条目尺寸为正且适用区非空', () => {
    for (const entry of FURNITURE_CATALOG) {
      expect(entry.width).toBeGreaterThan(0);
      expect(entry.depth).toBeGreaterThan(0);
      expect(entry.height).toBeGreaterThan(0);
      expect(entry.zoneTypes.length).toBeGreaterThan(0);
    }
  });
});
