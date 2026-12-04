import { describe, expect, it } from 'vitest';
import { venueArea } from './structural-layout';
import type { RoomLayout } from './types';

function layout(width: number, height: number, polygon?: Array<{ x: number; z: number }>): RoomLayout {
  return {
    width,
    height,
    floors: [],
    ...(polygon ? { backendVenue: { polygon, entrances: [], shape: 'polygon' as const } } : {}),
  } as unknown as RoomLayout;
}

const lShape = [
  { x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 5 },
  { x: 5, z: 5 }, { x: 5, z: 2 }, { x: 0, z: 2 },
];

describe('venueArea 可用足迹面积', () => {
  it('无场地多边形时回落到矩形宽高乘积', () => {
    expect(venueArea(layout(10, 5))).toBe(50);
  });

  it('有矩形多边形时按环面积计算', () => {
    const rect = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 5 }, { x: 0, z: 5 }];
    expect(venueArea(layout(10, 5, rect))).toBe(50);
  });

  it('L 形多边形按凹面环面积计 35 平米', () => {
    expect(venueArea(layout(10, 5, lShape))).toBe(35);
  });

  it('顺时针反向多边形同样取绝对值', () => {
    const reversed = [...lShape].reverse();
    expect(venueArea(layout(10, 5, reversed))).toBe(35);
  });
});
