import { describe, expect, it } from 'vitest';
import { entranceIconItems, packLabelOf } from './oneplan-catalog';
import type { LibraryEntry } from './oneplan-library';

function entry(nameZh: string, slug: string, categoryZh: string, packId?: string): LibraryEntry {
  return {
    id: `scale:${slug}`, slug, nameZh, nameEn: nameZh, categoryZh, packId,
  } as unknown as LibraryEntry;
}

describe('packLabelOf 包名剥离', () => {
  it('非包条目返回 null', () => {
    expect(packLabelOf(entry('帐篷', 'tent', '设施物料 / 构筑物'))).toBeNull();
  });

  it('带「物件库扩展包 / 」前缀时剥离前缀取包名', () => {
    const label = packLabelOf(entry('圣诞树', 'cn-tree', '物件库扩展包 / 圣诞', 'festival-cn'));
    expect(label).toBe('圣诞');
  });

  it('有包 id 但分类无前缀时原样返回', () => {
    const label = packLabelOf(entry('礼物', 'gifts', '家具', 'festival-cn'));
    expect(label).toBe('家具');
  });
});

describe('entranceIconItems 入口通道图标过滤', () => {
  it('只保留出入口与通行图标条目并按中文名排序', () => {
    const items = [
      entry('乙门', 'gate-b', '活动区域·流线与通行 / 出入口与通行图标'),
      entry('舞台', 'stage', '设施物料 / 构筑物'),
      entry('甲门', 'gate-a', '活动区域·流线与通行 / 出入口与通行图标'),
    ];
    expect(entranceIconItems(items).map(i => i.slug)).toEqual(['gate-a', 'gate-b']);
  });

  it('空列表返回空数组', () => {
    expect(entranceIconItems([])).toEqual([]);
  });
});
