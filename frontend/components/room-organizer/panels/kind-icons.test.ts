/**
 * 四类生成入口的图标映射护栏（2026-12-05 第二十三批，跑 node 环境：只需身份与源码对照）。
 *
 * 为什么补：注释写死「同一概念全站只用一个图标：物料=Boxes、场地=Scan、图片建模=ImageIcon、
 * 场地重建=Camera……别再各写一个」。这张表只有 11 行，但它是那条口径的唯一落点；
 * 映射错了的表现是「点进去才知道点错」——图标和功能对不上，且不报错。
 *
 * 只钉映射本身，不钉「谁在用」：注释提到的生成条芯片 / 「+」菜单 / 观感面板两卡目前并不
 * 从这里取（见台账第二十三批「注释与现状的偏差」），把消费方数量钉死会把在途改动冻成契约。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Boxes, Camera, Image as ImageIcon, Scan } from '@/components/solid-icons';
import { KIND_ICONS } from './kind-icons';

const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const SOLID_ICONS = read('../../../components/solid-icons.tsx');
const MATERIAL_SYMBOL = read('./material-symbol.tsx');
const CODEPOINTS = read('../../../components/material-symbol-codepoints.ts');

/** solid-icons 里某个导出实际用的 Material Symbols 名字。 */
function glyphOf(exportName: string): string {
  const match = SOLID_ICONS.match(new RegExp(`export const ${exportName} = makeSolidIcon\\('([a-z0-9_]+)'\\)`));
  expect(match, `solid-icons 里找不到 ${exportName} 的 makeSolidIcon 声明`).not.toBeNull();
  return match![1];
}

describe('KIND_ICONS 四类生成入口图标', () => {
  it('键恰好四类：文字 / 图片 / 场地 / 场地重建，不多不少', () => {
    expect(Object.keys(KIND_ICONS).sort()).toEqual(['image', 'recon', 'text', 'world']);
  });

  it('映射到规定的四个图标组件（同一概念全站只用一个）', () => {
    expect(KIND_ICONS.text).toBe(Boxes);
    expect(KIND_ICONS.image).toBe(ImageIcon);
    expect(KIND_ICONS.world).toBe(Scan);
    expect(KIND_ICONS.recon).toBe(Camera);
  });

  it('四个图标组件两两不同（没有两类共用一个图标）', () => {
    const icons = [KIND_ICONS.text, KIND_ICONS.image, KIND_ICONS.world, KIND_ICONS.recon];
    expect(new Set(icons).size).toBe(4);
  });

  it('钉住实际字形：物料=widgets、图片建模=image、场地=document_scanner、场地重建=photo_camera', () => {
    expect(glyphOf('Boxes')).toBe('widgets');
    expect(glyphOf('Image')).toBe('image');
    expect(glyphOf('Scan')).toBe('document_scanner');
    expect(glyphOf('Camera')).toBe('photo_camera');
  });

  it('四个字形都已登记，不会静默渲染成空白（第十七批踩过这个坑）', () => {
    for (const name of ['widgets', 'image', 'document_scanner', 'photo_camera']) {
      const registered = CODEPOINTS.includes(`'${name}':`) || MATERIAL_SYMBOL.includes(`'${name}'`);
      expect(registered, `${name} 未登记，会静默空白`).toBe(true);
    }
  });

  it('每个值都是可渲染的组件（不是字符串或图标名）', () => {
    for (const icon of Object.values(KIND_ICONS)) expect(typeof icon).toBe('function');
  });
});
