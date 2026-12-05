import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Icon, iconForItem } from './icon';

/**
 * 第四十一批护栏：`iconForItem` 是导出的家具图标映射，生产暂未接线、
 * 之前零覆盖；它自己的注释引着 #122（历史布局里的 `type` 会带
 * `constructor` / `toString`），这里把那条口径钉住，别让原型链成员
 * 把图例渲染成空白。
 */

describe('iconForItem 家具图标映射', () => {
  it('家具 type 走自己的字形，常见同义类型各有落点', () => {
    expect(iconForItem('chair')).toBe('chair');
    expect(iconForItem('dining-chair')).toBe('chair');
    expect(iconForItem('sofa')).toBe('sofa');
    expect(iconForItem('wardrobe')).toBe('wardrobe');
    expect(iconForItem('tv')).toBe('tv');
    expect(iconForItem('tree')).toBe('tree');
  });

  it('type 不认识时回落到分区 category，再回落 box', () => {
    expect(iconForItem('unheard-of', 'stage')).toBe('build');
    expect(iconForItem('unheard-of', 'seating')).toBe('chair');
    expect(iconForItem('unheard-of', 'no-such-category')).toBe('box');
    expect(iconForItem('unheard-of')).toBe('box');
    expect(iconForItem('')).toBe('box');
  });

  it('原型链成员名不会被当成图标键（#122）', () => {
    for (const crafted of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(iconForItem(crafted)).toBe('box');
      expect(iconForItem(crafted, crafted)).toBe('box');
    }
  });

  it('type 命中优先于 category 命中：两处都有值时按 type', () => {
    expect(iconForItem('sofa', 'kitchen')).toBe('sofa');
  });
});

describe('Icon 组件', () => {
  it('按 name 画出 1.5px 描边的 currentColor 图形，不带 aria 名称', () => {
    const html = renderToStaticMarkup(<Icon name="sofa" size={18} />);
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('stroke-width="1.5"');
    expect(html).toContain('width="18"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('<path');
  });

  it('调用方传进来的 className 跟 aria-hidden 一起保留', () => {
    const html = renderToStaticMarkup(<Icon name="warn" className="pc-warn" />);
    expect(html).toContain('class="pc-warn"');
    expect(html).toContain('aria-hidden="true"');
  });
});
