/**
 * 分享示例护栏（2026-12-05 第十四批）。
 *
 * 为什么补：`createSharingExample` 零测试，而它是「一键把当前活动换成示例布置」的入口。
 * 它自带三条硬护栏——多楼层、有区域标注、有锁定物件时**宁可拒绝也不动用户布置**；
 * 放行时又必须把示例布置落在原有楼层上、并把活动需求 / 任务 / 变体册原样带过来。
 * 另一头是诚实口径：示例尺寸不是场地证据，尺度置信度必须是 low。
 */
import { describe, expect, it } from 'vitest';
import { makeFloor, makeItem, makeLayout, makeZone } from './__testfixtures__/fixtures';
import { createSharingExample } from './sharing-example';
import type { RoomLayout } from './types';

const before = (over: Partial<RoomLayout> = {}): RoomLayout =>
  makeLayout({
    name: '读书会',
    id: 'proj-1',
    floors: [makeFloor({ id: 'floor-main', items: [makeItem({ id: 'old-chair' })] })],
    eventOperations: { schedule: [{ id: 's1', title: '开场' }] } as never,
    productionPlan: { tasks: [{ id: 't1', title: '摆椅' }] } as never,
    designBook: { variants: [{ id: 'v1', name: '方案A', layout: makeLayout({ name: 'A' }) }] } as never,
    ...over,
  });

describe('createSharingExample 拒绝条件', () => {
  it('多楼层时拒绝，并说明原布置未更改', () => {
    const source = before({ floors: [makeFloor({ id: 'f1' }), makeFloor({ id: 'f2' })] });
    const snapshot = JSON.stringify(source);
    expect(() => createSharingExample(source)).toThrow('当前活动有多个楼层，请先新建活动再使用示例；原布置未更改。');
    expect(JSON.stringify(source)).toBe(snapshot);
  });

  it('有区域标注时拒绝', () => {
    const source = before({ floors: [makeFloor({ id: 'f1', zones: [makeZone({ id: 'z1' })] })] });
    expect(() => createSharingExample(source)).toThrow('当前场地有区域标注，请先新建活动再使用示例；原布置未更改。');
  });

  it('有锁定物件时拒绝', () => {
    const source = before({ floors: [makeFloor({ id: 'f1', items: [makeItem({ id: 'pinned', locked: true })] })] });
    expect(() => createSharingExample(source)).toThrow('当前场地有锁定物件，请先新建活动再使用示例；原布置未更改。');
  });
});

describe('createSharingExample 示例布置', () => {
  it('换成 12×10 的壳，示例家具 18 件（背景 + 讲桌 + 4×4 座椅）落在原有楼层上', () => {
    const result = createSharingExample(before());
    expect(result.floors).toHaveLength(1);
    expect(result.floors[0]!.id).toBe('floor-main');
    const items = result.floors[0]!.items;
    // 1 件壳体门洞 + 1 背景 + 1 讲桌 + 16 座椅
    expect(items).toHaveLength(19);
    expect(items.filter((item) => item.type === 'chair')).toHaveLength(16);
    expect(items.filter((item) => item.name === '分享区背景')).toHaveLength(1);
    expect(items.filter((item) => item.name === '主讲桌')).toHaveLength(1);
    expect(items.map((item) => item.id)).not.toContain('old-chair');
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
  });

  it('座椅 4 排 4 列、统一朝向讲桌', () => {
    const result = createSharingExample(before());
    const seats = result.floors[0]!.items.filter((item) => item.type === 'chair');
    expect(new Set(seats.map((seat) => seat.position!.z)).size).toBe(4);
    expect(new Set(seats.map((seat) => seat.position!.x)).size).toBe(4);
    expect(seats.every((seat) => seat.rotation === Math.PI)).toBe(true);
  });

  it('示例尺度不是场地证据：置信度 low，尺寸 12×10', () => {
    const venue = createSharingExample(before()).backendVenue as unknown as {
      width: number;
      depth: number;
      site: { scale: { confidence: string } };
    };
    expect(venue.width).toBe(12);
    expect(venue.depth).toBe(10);
    expect(venue.site.scale.confidence).toBe('low');
  });

  it('活动需求、任务与变体册跟着人原来填的走', () => {
    const source = before();
    const result = createSharingExample(source);
    expect(result.eventOperations).toEqual(source.eventOperations);
    expect(result.productionPlan).toEqual(source.productionPlan);
    expect(result.designBook?.variants.map((variant) => variant.id)).toEqual(['v1']);
  });

  it('项目身份沿用原活动的名字与编号', () => {
    const result = createSharingExample(before());
    expect(result.name).toBe('读书会');
    expect(result.id).toBe('proj-1');
  });

  it('不改传入的原活动', () => {
    const source = before();
    const snapshot = JSON.stringify(source);
    createSharingExample(source);
    expect(JSON.stringify(source)).toBe(snapshot);
  });
});
