import { describe, expect, it } from 'vitest';
import { itemCorners, itemInsideRect } from './transform';
import type { FurnitureItem } from './types';

function item(overrides: Partial<FurnitureItem> = {}): FurnitureItem {
  return {
    id: 'geo',
    type: 'glb-asset',
    name: '几何件',
    width: 2,
    depth: 2,
    height: 0.8,
    color: '#cfc6b6',
    icon: 'view_in_ar',
    position: { x: 0, z: 0 },
    rotation: 0,
    ...overrides,
  } as FurnitureItem;
}

describe('itemCorners：按旋转展开四角，0° 与 90° 宽深互换', () => {
  it('0°：四角相对中心 ±width/2、±depth/2', () => {
    const corners = itemCorners(item({ position: { x: 5, z: 4 }, width: 2, depth: 2 }));
    const xs = corners.map(c => c.x).sort((a, b) => a - b);
    const zs = corners.map(c => c.z).sort((a, b) => a - b);
    expect(xs).toEqual([4, 4, 6, 6]);
    expect(zs).toEqual([3, 3, 5, 5]);
  });

  it('90°：宽深沿旋转互换', () => {
    const corners = itemCorners(item({ position: { x: 0, z: 0 }, width: 4, depth: 2, rotation: Math.PI / 2 }));
    const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
    const xs = corners.map(c => round6(c.x)).sort((a, b) => a - b);
    const zs = corners.map(c => round6(c.z)).sort((a, b) => a - b);
    expect(xs).toEqual([-1, -1, 1, 1]);
    expect(zs).toEqual([-2, -2, 2, 2]);
  });
});

describe('itemInsideRect：中心或任一角落在框内即命中', () => {
  it('中心在框内 → 命中', () => {
    expect(itemInsideRect(item({ position: { x: 0, z: 0 } }), { x: -1, z: -1, w: 2, d: 2 })).toBe(true);
  });

  it('中心在外、一角伸入框内 → 命中', () => {
    expect(itemInsideRect(item({ position: { x: 2, z: 0 }, width: 2, depth: 2 }), { x: 0, z: -1, w: 2, d: 2 })).toBe(true);
  });

  it('整体在框外 → 不命中', () => {
    expect(itemInsideRect(item({ position: { x: 10, z: 10 } }), { x: -1, z: -1, w: 2, d: 2 })).toBe(false);
  });
});
