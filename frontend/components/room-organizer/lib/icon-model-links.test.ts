import { describe, expect, it } from 'vitest';
import links from '../../../../assets/library/icon-model-links.json';
import { iconModelSlugs, isLinkedIconModel, packModelSlugs, packagedIconModel } from './icon-model-links';

const iconKey = Object.keys(links.icons)[0]! as keyof typeof links.icons;
const modelKey = Object.keys(links.models)[0]! as keyof typeof links.models;
const packKey = Object.keys(links.packs)[0]! as keyof typeof links.packs;

describe('icon-model-links 查表护栏', () => {
  it('iconModelSlugs 返回主 slug 与备用变体；非 icon/scale 或未知 slug 返回空', () => {
    const slugs = iconModelSlugs(iconKey, 'icon');
    expect(slugs[0]).toBe(links.icons[iconKey]);
    expect(iconModelSlugs(iconKey, 'scale').length).toBeGreaterThan(0);
    expect(iconModelSlugs(iconKey, 'unknown-kind')).toEqual([]);
    expect(iconModelSlugs('not-a-real-icon', 'icon')).toEqual([]);
  });

  it('packModelSlugs 按 pack 模板回查图标模型；未知模板返回空', () => {
    expect(packModelSlugs(packKey).length).toBeGreaterThan(0);
    expect(packModelSlugs('not-a-real-pack')).toEqual([]);
  });

  it('isLinkedIconModel 只认 models 清单内的 slug', () => {
    expect(isLinkedIconModel(modelKey)).toBe(true);
    expect(isLinkedIconModel('not-a-real-model')).toBe(false);
  });

  it('packagedIconModel 命中时带 glb/thumb 路径；未命中返回 null', () => {
    const candidate = packagedIconModel(modelKey);
    expect(candidate).not.toBeNull();
    expect(candidate?.slug).toBe(modelKey);
    expect(candidate?.glbUrl).toContain(modelKey);
    expect(candidate?.thumb).toContain(modelKey);
    expect(packagedIconModel('not-a-real-model')).toBeNull();
  });
});
