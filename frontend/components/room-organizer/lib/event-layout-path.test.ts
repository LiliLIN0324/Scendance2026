/**
 * eventLayoutPath：宽度感知的有界 A*，产出的是建议动线，不是现场实测通道。
 * 护栏锁两条最确定的分支——空旷可直连时返回首尾衔接的路径；起点被障碍吞掉、
 * 网格里找不到可达邻点时回 null，不硬凑一条穿障路线。绕障拐点的具体形状不在此锁定。
 */
import { describe, expect, it } from 'vitest';
import type { PlanPoint } from '../../../../supabase/functions/_shared/site-plan';
import { eventLayoutPath } from './event-layout-path';

/** 100×100 的闭合矩形场地。 */
const BOUNDARY: PlanPoint[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];

const rect = (x0: number, y0: number, x1: number, y1: number): PlanPoint[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

describe('eventLayoutPath 建议动线', () => {
  it('空旷场地两点直连 → 返回首尾分别对齐起点/终点的路径', () => {
    const start = { x: 20, y: 50 };
    const end = { x: 80, y: 50 };
    const path = eventLayoutPath({ boundary: BOUNDARY, blocked: [], start, end, widthM: 2 });
    expect(path).not.toBeNull();
    expect(path!.length).toBeGreaterThanOrEqual(2);
    expect(path![0]).toEqual(start);
    expect(path![path!.length - 1]).toEqual(end);
  });

  it('起点落在障碍包围内、网格找不到可达邻点 → 回 null', () => {
    const start = { x: 20, y: 50 };
    const end = { x: 80, y: 50 };
    const blocked = [rect(10, 40, 30, 60)];
    const path = eventLayoutPath({ boundary: BOUNDARY, blocked, start, end, widthM: 2 });
    expect(path).toBeNull();
  });
});
