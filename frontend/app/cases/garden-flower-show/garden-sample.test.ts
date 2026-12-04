/**
 * 秋圃示范园案例数据护栏（2026-12-05 第二十八批，纯数据 / 纯函数，node 环境）。
 *
 * 为什么补：这份数据同时喂给案例页的平面图与工作台的真实布置（`gardenLayout`），坏掉的表现
 * 都是「图画得出来但尺寸 / 数量不对」：园路分段数与实际折线对不上、导视牌在两种状态下没动、
 * 花盆数与 `count` 不一致、支路没有接回主园路（看起来像断头路）。数据是 `as const` 手写的，
 * 没有别的地方会替它兜底。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROOF } from '@/components/room-organizer/lib/constants';
import {
  change, detour, flowers, garden, gardenLayout, guidePoints, handoffs, nodes, path, steps, stockPoint, trees,
} from './garden-sample';

const items = (guideMoved: boolean) => gardenLayout(guideMoved).floors[0]!.items;
const byId = (guideMoved: boolean, id: string) => items(guideMoved).find(item => item.id === id)!;

describe('garden-sample 步骤与展点', () => {
  it('五步，标题不重复且都有一句说明', () => {
    expect(steps).toHaveLength(5);
    expect(new Set(steps.map(step => step.title)).size).toBe(5);
    expect(steps.every(step => step.detail.length > 0)).toBe(true);
  });

  it('三个展点：编号 / 批次不重复，盆数与尺寸为正，落在园内', () => {
    expect(nodes.map(node => node.id)).toEqual(['A01', 'B02', 'C03']);
    expect(new Set(nodes.map(node => node.batch)).size).toBe(3);
    for (const node of nodes) {
      expect(node.count).toBeGreaterThan(0);
      expect(node.width).toBeGreaterThan(0);
      expect(node.depth).toBeGreaterThan(0);
      expect(node.x).toBeGreaterThan(0);
      expect(node.x).toBeLessThan(garden.width);
      expect(node.y).toBeGreaterThan(0);
      expect(node.y).toBeLessThan(garden.height);
      expect(node.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(node.slot).toMatch(/^\d{2}:\d{2}–\d{2}:\d{2}$/);
    }
  });

  it('变更单指向 B02，替换量不超过该展点现有盆数', () => {
    expect(change.node).toBe(nodes[1]);
    expect(change.reserve).toBe('CH-04');
    expect(change.quantity).toBeGreaterThan(0);
    expect(change.quantity).toBeLessThanOrEqual(nodes[1].count);
    expect(change.evidence).toHaveLength(2);
    expect(change.evidence.every(line => line.includes('12 盆'))).toBe(true);
    expect(change.suggestion).toContain('B02');
  });

  it('三组交接：组名不重复，每组都有图名与至少三条待办', () => {
    expect(new Set(handoffs.map(group => group.name)).size).toBe(3);
    for (const group of handoffs) {
      expect(group.sheet.length).toBeGreaterThan(0);
      expect(group.tasks.length).toBeGreaterThanOrEqual(3);
      expect(group.tasks.every(task => task.length > 0)).toBe(true);
    }
  });
});

describe('garden-sample 平面几何', () => {
  it('主园路与北侧支路：支路从主园路第 3 点分出、在第 7 点汇回（不是断头路）', () => {
    expect(detour[0]).toEqual(path[2]);
    expect(detour[detour.length - 1]).toEqual(path[6]);
  });

  it('所有折线点、乔木、导视与备花点都在园内', () => {
    const inGarden = (x: number, y: number) => x >= 0 && x <= garden.width && y >= 0 && y <= garden.height;
    for (const [x, y] of [...path, ...detour, ...guidePoints, stockPoint]) expect(inGarden(x, y)).toBe(true);
    for (const [x, y, radius] of trees) {
      expect(inGarden(x, y)).toBe(true);
      expect(radius).toBeGreaterThan(0);
    }
  });

  it('导视牌有两个候选位置（原地 / 挪到支路口）', () => {
    expect(guidePoints).toHaveLength(2);
    expect(guidePoints[0]).not.toEqual(guidePoints[1]);
  });

  it('每个展点一簇花盆，偏移都在展点周围 50 × 30 像素内', () => {
    expect(flowers).toHaveLength(nodes.length);
    for (const cluster of flowers) {
      expect(cluster.length).toBeGreaterThan(0);
      for (const [x, y] of cluster) {
        expect(Math.abs(x)).toBeLessThanOrEqual(50);
        expect(Math.abs(y)).toBeLessThanOrEqual(30);
      }
    }
  });
});

describe('gardenLayout 房间与地面', () => {
  it('房间尺寸是园子按 10 像素一米换算的，屋顶用默认、地平面图不透明度为 0', () => {
    const layout = gardenLayout(false);
    expect(layout.name).toBe('秋圃示范园 · 布置示意');
    expect(layout.width).toBe(garden.width / 10);
    expect(layout.height).toBe(garden.height / 10);
    expect(layout.floorPlanOpacity).toBe(0);
    expect(layout.roof).toEqual(DEFAULT_ROOF);
  });

  it('只有一层地面，四面墙都隐藏', () => {
    const floor = gardenLayout(false).floors[0]!;
    expect(gardenLayout(false).floors).toHaveLength(1);
    expect(floor.id).toBe('garden');
    expect(floor.name).toBe('秋圃示范园');
    expect(floor.height).toBe(2.5);
    expect(floor.floorColor).toBe('#b3bd91');
    expect(floor.floorPattern).toBe('solid');
    expect(floor.hiddenWalls).toEqual(['north', 'south', 'east', 'west']);
  });

  it('同参数两次调用结果完全一致（没有随机 / 时间）', () => {
    expect(gardenLayout(true)).toEqual(gardenLayout(true));
  });
});

describe('gardenLayout 物件', () => {
  it('物件总数 = 园路分段 + 展点与花盆 + 乔木 + 四个固定件，且 id 不重复', () => {
    const all = items(false);
    const expected = (path.length - 1) + (detour.length - 1) + nodes.reduce((sum, _node, index) => sum + 1 + flowers[index]!.length, 0) + trees.length + 4;
    expect(all).toHaveLength(expected);
    expect(new Set(all.map(item => item.id)).size).toBe(all.length);
  });

  it('园路：每段一条，主园路 2.4 米宽、支路 1.7 米宽，长度按段长换算并留 0.8 米搭接', () => {
    const roads = items(false).filter(item => item.type === 'backdrop' && item.id.startsWith('road-'));
    expect(roads.filter(road => road.name === '主园路')).toHaveLength(path.length - 1);
    expect(roads.filter(road => road.name === '北侧支路')).toHaveLength(detour.length - 1);
    for (const road of roads) {
      expect(road.depth).toBe(road.name === '主园路' ? 2.4 : 1.7);
      expect(road.height).toBe(0.04);
      expect(road.color).toBe('#eee4cb');
      expect(road.width).toBeGreaterThan(0.8);
    }
    // 第一段主园路：段长 81.6 px → 8.16 m + 0.8 搭接。
    const [startX, startY] = path[0]!;
    const [endX, endY] = path[1]!;
    const first = byId(false, 'road-0-0');
    expect(first.width).toBeCloseTo(Math.hypot(endX - startX, endY - startY) / 10 + 0.8, 6);
    expect(first.rotation).toBeCloseTo(-Math.atan2(endY - startY, endX - startX), 6);
    expect(first.position).toEqual({ x: (startX + endX) / 2 / 10 - garden.width / 20, z: (startY + endY) / 2 / 10 - garden.height / 20 });
  });

  it('展点：一张地毯 + 与花盆簇等量的花盆，花盆用展点的批次名与颜色', () => {
    nodes.forEach((node, index) => {
      const rug = byId(false, node.id);
      expect(rug.type).toBe('rug');
      expect(rug.name).toBe(node.name);
      expect(rug.width).toBe(node.width);
      expect(rug.depth).toBe(node.depth);
      const pots = items(false).filter(item => item.id.startsWith(`${node.id}-`));
      expect(pots).toHaveLength(flowers[index]!.length);
      expect(pots.every(pot => pot.type === 'flowerpot' && pot.name === node.batch && pot.color === node.color)).toBe(true);
      expect(pots.every(pot => pot.width === 1.15 && pot.depth === 1.15 && pot.height === 0.8)).toBe(true);
    });
  });

  it('乔木：宽深 = 半径 / 5，高 = 半径 / 3', () => {
    const treeItems = items(false).filter(item => item.type === 'tree');
    expect(treeItems).toHaveLength(trees.length);
    trees.forEach(([, , radius], index) => {
      const tree = byId(false, `tree-${index}`);
      expect(tree.name).toBe('园区乔木');
      expect(tree.color).toBe('#87a77c');
      expect(tree.width).toBeCloseTo(radius / 5, 6);
      expect(tree.depth).toBeCloseTo(radius / 5, 6);
      expect(tree.height).toBeCloseTo(radius / 3, 6);
    });
  });

  it('四个固定件：水生花境 / 南入口标记 / 备花点 / 临时导视', () => {
    expect(byId(false, 'pond')).toMatchObject({ type: 'pool', name: '水生花境', width: 27, depth: 6.4, height: 0.1, color: '#719e9a' });
    expect(byId(false, 'gate')).toMatchObject({ type: 'backdrop', name: '南入口标记', width: 3.2, depth: 0.6, height: 2.8, color: '#637551', rotation: -0.6 });
    expect(byId(false, 'stock')).toMatchObject({ type: 'table', name: '备花点', width: 8, depth: 5.6, height: 1.3, color: '#e3d9b7' });
    expect(byId(false, 'guide')).toMatchObject({ type: 'backdrop', name: '临时导视', width: 1.2, depth: 0.5, height: 1.7, color: '#52798b' });
  });

  it('坐标换算：像素中心对齐房间中心，10 像素一米', () => {
    const gate = byId(false, 'gate');
    expect(gate.position).toEqual({ x: (79 - garden.width / 2) / 10, z: (409 - garden.height / 2) / 10 });
    expect(gate.icon).toBe('');
  });

  it('所有物件的坐标都是有限数、图标为空串（案例页不依赖外部图标资源）', () => {
    for (const item of items(true)) {
      expect(item.position).toBeDefined();
      expect(Number.isFinite(item.position!.x)).toBe(true);
      expect(Number.isFinite(item.position!.z)).toBe(true);
      expect(Number.isFinite(item.rotation)).toBe(true);
      expect(item.icon).toBe('');
    }
  });

  it('导视牌挪动只改那一件：数量与其它物件完全不变', () => {
    const before = items(false);
    const after = items(true);
    expect(after).toHaveLength(before.length);
    const moved = after.filter((item, index) => item.id !== 'guide' && JSON.stringify(item) !== JSON.stringify(before[index]));
    expect(moved).toHaveLength(0);
    expect(byId(false, 'guide').position).toEqual({ x: (guidePoints[0]![0] - garden.width / 2) / 10, z: (guidePoints[0]![1] - garden.height / 2) / 10 });
    expect(byId(true, 'guide').position).toEqual({ x: (guidePoints[1]![0] - garden.width / 2) / 10, z: (guidePoints[1]![1] - garden.height / 2) / 10 });
  });
});
