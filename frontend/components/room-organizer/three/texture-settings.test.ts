import { describe, expect, it } from 'vitest';
import { getMaxAnisotropy, setMaxAnisotropy } from './texture-settings';

/**
 * 各向异性上限是渲染器初始化时抓一次的能力值，材质构造（拿不到 renderer）
 * 从这读取。夹到 ≥1 是唯一的护栏：值传 0 会让 CanvasTexture 在掠射角抖成噪点。
 */
describe('texture-settings · 各向异性上限', () => {
  it('未初始化时读到的默认值是 1', () => {
    expect(getMaxAnisotropy()).toBe(1);
  });

  it('写入的合法值原样读回，且是全局单值', () => {
    setMaxAnisotropy(8);
    expect(getMaxAnisotropy()).toBe(8);
    setMaxAnisotropy(16);
    expect(getMaxAnisotropy()).toBe(16);
  });

  it('0 / 负数 / 小数一律夹到 1，不留半档', () => {
    setMaxAnisotropy(4);
    setMaxAnisotropy(0);
    expect(getMaxAnisotropy()).toBe(1);
    setMaxAnisotropy(-4);
    expect(getMaxAnisotropy()).toBe(1);
    setMaxAnisotropy(0.5);
    expect(getMaxAnisotropy()).toBe(1);
  });
});
