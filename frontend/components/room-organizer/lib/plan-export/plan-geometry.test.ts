import { describe, expect, it } from 'vitest';
import {
  gridLinePositions,
  isWallHidden,
  itemWorldCorners,
  openingAxes,
  planBounds,
  planContentBounds,
  planExportUnsupportedReason,
  splitPlanItems,
  unplacedPlanItems,
  type PlacedItem,
} from './plan-geometry';
import { makeFloor, makeItem, makeLayout, makeUnplacedItem } from '../__testfixtures__/fixtures';
import type { FurnitureItem } from '../types';

const round6 = (n: number) => {
  const v = Math.round(n * 1e6) / 1e6;
  return v === 0 ? 0 : v;
};

const placed = (overrides: Partial<FurnitureItem> = {}): PlacedItem => ({
  ...makeItem(overrides),
  position: overrides.position ?? { x: 0, z: 0 },
});

describe('unplacedPlanItems：只返回没有落位坐标的件', () => {
  it('过滤出无 position 的条目', () => {
    const floor = makeFloor({ items: [makeItem({ id: 'placed' }), makeUnplacedItem({ id: 'unplaced' })] });
    expect(unplacedPlanItems(floor).map((item) => item.id)).toEqual(['unplaced']);
  });
});

describe('splitPlanItems：门窗归入开洞，其余归家具；未落位跳过', () => {
  it('door/window 进 openings，chair 进 furniture，无坐标件被跳过', () => {
    const { openings, furniture } = splitPlanItems([
      makeItem({ id: 'door', type: 'door' }),
      makeItem({ id: 'window', type: 'window' }),
      makeItem({ id: 'chair', type: 'chair' }),
      makeUnplacedItem({ id: 'loose' }),
    ]);
    expect(openings.map((item) => item.id)).toEqual(['door', 'window']);
    expect(furniture.map((item) => item.id)).toEqual(['chair']);
  });
});

describe('itemWorldCorners：按画布旋转约定展开四角', () => {
  it('0°：四角相对中心 ±width/2、±depth/2', () => {
    const corners = itemWorldCorners(placed({ position: { x: 5, z: 4 }, width: 2, depth: 2 }));
    expect(corners.map((c) => round6(c.x)).sort((a, b) => a - b)).toEqual([4, 4, 6, 6]);
    expect(corners.map((c) => round6(c.z)).sort((a, b) => a - b)).toEqual([3, 3, 5, 5]);
  });

  it('90°：宽深沿旋转互换', () => {
    const corners = itemWorldCorners(
      placed({ position: { x: 0, z: 0 }, width: 4, depth: 2, rotation: Math.PI / 2 }),
    );
    expect(corners.map((c) => round6(c.x)).sort((a, b) => a - b)).toEqual([-1, -1, 1, 1]);
    expect(corners.map((c) => round6(c.z)).sort((a, b) => a - b)).toEqual([-2, -2, 2, 2]);
  });
});

describe('openingAxes：门窗沿墙 / 入房单位向量', () => {
  it('0°：沿墙 +x，入房 +z', () => {
    const { along, into } = openingAxes(placed({ rotation: 0 }));
    expect(round6(along.x)).toBe(1);
    expect(round6(along.z)).toBe(0);
    expect(round6(into.x)).toBe(0);
    expect(round6(into.z)).toBe(1);
  });

  it('90°：沿墙 -z，入房 +x', () => {
    const { along, into } = openingAxes(placed({ rotation: Math.PI / 2 }));
    expect(round6(along.x)).toBe(0);
    expect(round6(along.z)).toBe(-1);
    expect(round6(into.x)).toBe(1);
    expect(round6(into.z)).toBe(0);
  });
});

describe('gridLinePositions：以世界中心为锚取网格线，非正步长回落默认', () => {
  it('2 m 范围、0.5 m 步长居中取线', () => {
    expect(gridLinePositions(2, 0.5)).toEqual([-1, -0.5, 0, 0.5, 1]);
  });

  it('步长 ≤ 0 时回落默认网格步长', () => {
    expect(gridLinePositions(1, 0)).toEqual(gridLinePositions(1));
  });
});

describe('isWallHidden：按楼层隐藏墙清单判定', () => {
  it('清单命中为 true，未命中为 false', () => {
    expect(isWallHidden(makeFloor({ hiddenWalls: ['north'] }), 'north')).toBe(true);
    expect(isWallHidden(makeFloor({ hiddenWalls: ['north'] }), 'south')).toBe(false);
    expect(isWallHidden(makeFloor(), 'north')).toBe(false);
  });
});

describe('planContentBounds / planBounds：内容角撑展并按边距扩边', () => {
  it('家具角越出墙体后内容边界跟随，planBounds 再外扩边距', () => {
    const layout = makeLayout({ width: 8, height: 8 });
    const floor = makeFloor({ items: [makeItem({ id: 'outside', type: 'chair', position: { x: 6, z: 0 }, width: 2, depth: 2 })] });
    const content = planContentBounds(layout, floor);
    expect(round6(content.maxX)).toBe(7);
    expect(content.minX).toBe(-4);
    const sheet = planBounds(layout, floor, 1);
    expect(round6(sheet.maxX)).toBe(8);
    expect(round6(sheet.minX)).toBe(-5);
  });
});

describe('planExportUnsupportedReason：多边形场地与复杂结构拦截平面图导出', () => {
  it('a plain rectangular venue with no structure is exportable', () => {
    expect(planExportUnsupportedReason(makeLayout())).toBeNull();
  });

  it('flags a polygon venue from either backend venue view', () => {
    const fromVenue = { ...makeLayout(), backendVenue: { shape: 'polygon' } } as unknown as ReturnType<typeof makeLayout>;
    expect(planExportUnsupportedReason(fromVenue)).toContain('多边形');
    const fromScene = { ...makeLayout(), backendSceneV2: { venue: { shape: 'polygon' } } } as unknown as ReturnType<typeof makeLayout>;
    expect(planExportUnsupportedReason(fromScene)).toContain('多边形');
  });

  it('flags a complex venue structure or an item carrying a glb node', () => {
    const withStructure = { ...makeLayout(), backendSceneV2: { venue: { shape: 'rectangle' }, structure: { walls: [] } } } as unknown as ReturnType<typeof makeLayout>;
    expect(planExportUnsupportedReason(withStructure)).toContain('复杂场馆或结构');
    const withNode = makeLayout({ floors: [makeFloor({ items: [makeItem({ id: 'node', glbNode: 'node-1' })] })] });
    expect(planExportUnsupportedReason(withNode)).toContain('复杂场馆或结构');
  });
});
