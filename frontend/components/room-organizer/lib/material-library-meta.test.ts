import { describe, expect, it } from 'vitest';
import { addCustomTag, emptyMaterialLibraryMeta, parseMaterialLibraryMeta, saveMaterialLibraryMeta, toggleAssignment, toggleFavorite } from './material-library-meta';

describe('material library meta', () => {
  it('toggles a favorite without dropping other ids', () => {
    const once = toggleFavorite(emptyMaterialLibraryMeta(), 'chair');
    expect(once.favorites).toEqual(['chair']);
    const twice = toggleFavorite(once, 'chair');
    expect(twice.favorites).toEqual([]);
  });

  it('rejects an empty or reserved tag and keeps a new one', () => {
    const blank = addCustomTag(emptyMaterialLibraryMeta(), '   ');
    expect(blank.tag).toBeNull();
    const taken = addCustomTag(emptyMaterialLibraryMeta(), '空间', ['空间']);
    expect(taken.error).toContain('已经有了');
    const created = addCustomTag(emptyMaterialLibraryMeta(), '  沙滩  ');
    expect(created.tag).toBe('沙滩');
    expect(created.meta.customTags).toEqual(['沙滩']);
  });

  it('keeps a long catalogue slug or asset id when reloading favourites', () => {
    const slug = 'beach-surf-and-paddle-kit-folding-beach-chair-68794f97';
    const stored = toggleFavorite(emptyMaterialLibraryMeta(), slug);
    expect(parseMaterialLibraryMeta(JSON.stringify(stored)).favorites).toEqual([slug]);
    expect(parseMaterialLibraryMeta(JSON.stringify(toggleFavorite(emptyMaterialLibraryMeta(), 'ac5b62b3-cd8f-4638-a0d1-26bf4ffafb6b'))).favorites)
      .toEqual(['ac5b62b3-cd8f-4638-a0d1-26bf4ffafb6b']);
  });

  it('assigns a custom tag onto a material and round-trips through JSON', () => {
    const created = addCustomTag(emptyMaterialLibraryMeta(), '我的');
    const tagged = toggleAssignment(created.meta, 'seating-chaise', '我的');
    expect(tagged.assignments['seating-chaise']).toEqual(['我的']);
    const cleared = toggleAssignment(tagged, 'seating-chaise', '我的');
    expect(cleared.assignments['seating-chaise']).toBeUndefined();
    const raw = JSON.stringify(tagged);
    expect(parseMaterialLibraryMeta(raw).assignments['seating-chaise']).toEqual(['我的']);
    expect(parseMaterialLibraryMeta('nope')).toEqual(emptyMaterialLibraryMeta());
  });
});

// 收藏/挂载是「写进本机」的承诺：写不进就必须回 false，调用方才能告诉用户刷新会丢。
describe('material library meta 落盘回执', () => {
  it('reports true only when the record actually reached storage', () => {
    const meta = toggleFavorite(emptyMaterialLibraryMeta(), 'chair');
    const writes: [string, string][] = [];
    const storage = { setItem: (key: string, value: string) => { writes.push([key, value]); } };
    expect(saveMaterialLibraryMeta(storage, meta)).toBe(true);
    expect(writes).toHaveLength(1);
    expect(parseMaterialLibraryMeta(writes[0]![1]).favorites).toEqual(['chair']);
  });

  it('reports false when the browser refuses the write, and when there is no storage at all', () => {
    const meta = toggleFavorite(emptyMaterialLibraryMeta(), 'chair');
    expect(saveMaterialLibraryMeta({ setItem: () => { throw new Error('QuotaExceededError'); } }, meta)).toBe(false);
    expect(saveMaterialLibraryMeta(null, meta)).toBe(false);
  });

  it('does not throw out of a refused write', () => {
    expect(() => saveMaterialLibraryMeta({ setItem: () => { throw new Error('SecurityError'); } }, emptyMaterialLibraryMeta())).not.toThrow();
  });
});
