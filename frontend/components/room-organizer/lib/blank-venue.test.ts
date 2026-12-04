/**
 * 空地卡护栏（2026-12-05 第十三批）。
 *
 * 为什么补：`createBlankVenue` 零测试，而它是「用户点一下就换掉整张图」的入口。
 * 风险有两头：一头是资料丢了（活动需求 / 任务 / 变体册是用户填的，不能跟着新壳一起清），
 * 另一头是场地真相错了（空地必须真按 12×8 立起来，主入口锚点要指到那件门洞上，
 * 不能留一个没有入口的壳）。桌椅这类布置则必须清掉。
 */
import { describe, expect, it } from 'vitest';
import { makeFloor, makeItem, makeLayout } from './__testfixtures__/fixtures';
import { createBlankVenue } from './blank-venue';
import type { RoomLayout } from './types';

const before = (): RoomLayout =>
  makeLayout({
    name: '婚礼方案',
    id: 'proj-1',
    width: 20,
    height: 15,
    floors: [makeFloor({ items: [makeItem({ id: 'chair-1', type: 'chair', name: '椅' })] })],
    eventOperations: { schedule: [{ id: 's1', title: '迎宾' }] } as never,
    productionPlan: { tasks: [{ id: 't1', title: '搭台' }] } as never,
    designBook: { variants: [{ id: 'v1', name: '方案A', layout: makeLayout({ name: 'A' }) }] } as never,
  });

describe('createBlankVenue', () => {
  it('空地按 12×8 立起来，场地真相如实标注', () => {
    const venue = createBlankVenue(before()).backendVenue as unknown as {
      width: number;
      depth: number;
      height: number;
      shape: string;
      heightSource: string;
      site: { indoorOutdoor: string; scale: { confidence: string }; mainEntrance: { openingId: string } };
    };
    expect(venue.width).toBe(12);
    expect(venue.depth).toBe(8);
    expect(venue.shape).toBe('rectangle');
    expect(venue.site.indoorOutdoor).toBe('indoor');
    // 卡片上填的尺度：置信度高；层高没人说过，取默认并如实标 default。
    expect(venue.site.scale.confidence).toBe('high');
    expect(venue.height).toBe(4);
    expect(venue.heightSource).toBe('default');
  });

  it('正面主入口锚点指向唯一那件锁定门洞', () => {
    const result = createBlankVenue(before());
    const items = result.floors[0]!.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'door', locked: true, width: 1.8 });
    const venue = result.backendVenue as unknown as { site: { mainEntrance: { openingId: string } } };
    expect(venue.site.mainEntrance.openingId).toBe(items[0]!.id);
  });

  it('原有桌椅布置清掉，不把旧家具搬进空地', () => {
    const result = createBlankVenue(before());
    expect(result.floors[0]!.items.map((item) => item.id)).not.toContain('chair-1');
  });

  it('项目身份沿用原方案的名字与编号', () => {
    const result = createBlankVenue(before());
    expect(result.name).toBe('婚礼方案');
    expect(result.id).toBe('proj-1');
  });

  it('活动需求、任务与变体册跟着人原来填的走', () => {
    const source = before();
    const result = createBlankVenue(source);
    expect(result.eventOperations).toEqual(source.eventOperations);
    expect(result.productionPlan).toEqual(source.productionPlan);
    expect(result.designBook?.variants.map((variant) => variant.id)).toEqual(['v1']);
    expect(result.designBook?.variants[0]!.layout.name).toBe('A');
  });

  it('空地没有屋顶', () => {
    expect(createBlankVenue(before()).roof).toEqual({ style: 'none' });
  });

  it('不改传入的原方案', () => {
    const source = before();
    const snapshot = JSON.stringify(source);
    createBlankVenue(source);
    expect(JSON.stringify(source)).toBe(snapshot);
  });
});
