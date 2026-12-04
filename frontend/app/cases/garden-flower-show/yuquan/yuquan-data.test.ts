/**
 * 玉泉案例数据护栏（2026-12-05 第二十八批，纯数据 / 纯函数，node 环境）。
 *
 * 为什么补：这份数据是「实地调查 → 像素取点 → 米制场地」的换算链，坏掉的表现是整张图悄悄错位
 * 或摊位能叠在一起：换算原点 / 比例被改、转绘点跑到场地外、摊位框没有以中心定位、
 * 旋转后宽高没换、拖拽时能被拖出场地、重叠提示把「自己」算进去、读档把坏数据当合法。
 *
 * 已知现状（钉住不改）：`readBooths` 对坏 JSON 会抛错，靠调用方 `yuquan-planner.tsx` 的
 * try/catch 接住并提示「存不下」——所以这里断言「抛错」而不是「回落空数组」。
 */
import { describe, expect, it } from 'vitest';
import {
  boothBox, boothNotice, boothTypes, existingPlan, fromSource, hallMarker, initialBooths, mainPool, photoSources,
  placeAt, points, readBooths, site, survey, traces, type Booth,
} from './yuquan-data';

const booth = (over: Partial<Booth> = {}): Booth => ({ id: 1, type: 'desk', x: 20, y: 20, rotated: false, ...over });

describe('yuquan-data 出处', () => {
  it('十处图片出处：链接不重复、全是 https、标题与备注都在', () => {
    expect(photoSources).toHaveLength(10);
    expect(new Set(photoSources.map(source => source.url)).size).toBe(10);
    for (const source of photoSources) {
      expect(source.url.startsWith('https://')).toBe(true);
      expect(source.title.length).toBeGreaterThan(0);
      expect(source.note.length).toBeGreaterThan(0);
    }
  });

  it('调查表与既有规划两张附件也是 https', () => {
    expect(survey.startsWith('https://')).toBe(true);
    expect(existingPlan.startsWith('https://')).toBe(true);
  });

  it('三个展点的出处都取自上面那张出处表（不另写裸链接）', () => {
    expect(points.map(point => point.id)).toEqual(['01', '02', '03']);
    for (const point of points) {
      expect(point.sources.length).toBeGreaterThan(0);
      for (const source of point.sources) expect(photoSources).toContain(source);
      expect(point.note.length).toBeGreaterThan(0);
    }
  });
});

describe('yuquan-data 像素取点换算', () => {
  it('原点 (1330, 70)、比例 2.73 px/m', () => {
    expect(fromSource(1330, 70)).toEqual({ x: 0, y: 0 });
    const ten = fromSource(1330 + 27.3, 70 + 27.3);
    expect(ten.x).toBeCloseTo(10, 9);
    expect(ten.y).toBeCloseTo(10, 9);
  });

  it('主池是四点环，长边比短边长', () => {
    expect(mainPool).toHaveLength(4);
    const edge = (a: number, b: number) => Math.hypot(mainPool[b]!.x - mainPool[a]!.x, mainPool[b]!.y - mainPool[a]!.y);
    expect(edge(0, 1)).toBeGreaterThan(edge(1, 2));
  });

  it('所有转绘点都落在场地内（没有取点取到图外）', () => {
    const inside = (x: number, y: number) => x >= 0 && x <= site.width && y >= 0 && y <= site.height;
    for (const trace of traces) for (const point of trace.points) expect(inside(point.x, point.y)).toBe(true);
    expect(inside(hallMarker.x, hallMarker.y)).toBe(true);
    for (const point of mainPool) expect(inside(point.x, point.y)).toBe(true);
  });

  it('十条转绘：id 不重复、类型只有三种、每条至少四个点', () => {
    expect(traces).toHaveLength(10);
    expect(new Set(traces.map(trace => trace.id)).size).toBe(10);
    for (const trace of traces) {
      expect(['hall', 'line', 'path']).toContain(trace.kind);
      expect(trace.points.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('内园是闭合环（首尾同一点）', () => {
    const inner = traces.find(trace => trace.id === 'inner-court')!;
    expect(inner.points[0]).toEqual(inner.points[inner.points.length - 1]);
  });

  it('题匾标记在主池南侧外（调查表：题匾定位在主池南面亭廊）', () => {
    const poolBottom = Math.max(...mainPool.map(point => point.y));
    expect(hallMarker.y).toBeGreaterThan(poolBottom);
  });
});

describe('yuquan-data 摊位类型与外框', () => {
  it('五种摊位：id / 名称不重复，颜色是六位十六进制，尺寸为正', () => {
    expect(boothTypes.map(type => type.id)).toEqual(['desk', 'stall', 'double', 'flower', 'sign']);
    expect(new Set(boothTypes.map(type => type.label)).size).toBe(5);
    for (const type of boothTypes) {
      expect(type.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(type.width).toBeGreaterThan(0);
      expect(type.height).toBeGreaterThan(0);
    }
    expect(Math.max(...boothTypes.map(type => type.width))).toBe(6);
    expect(Math.min(...boothTypes.map(type => type.height))).toBe(0.5);
  });

  it('外框以摊位中心定位', () => {
    expect(boothBox(booth({ type: 'stall', x: 30, y: 40 }))).toEqual({ x: 28.5, y: 38.5, width: 3, height: 3 });
  });

  it('旋转后宽高互换，中心不动', () => {
    const box = boothBox(booth({ type: 'flower', x: 30, y: 40, rotated: true }));
    expect(box).toEqual({ x: 29, y: 38, width: 2, height: 4 });
  });
});

describe('yuquan-data 落位', () => {
  it('坐标吸附到 0.5 米网格', () => {
    expect(placeAt(booth({ x: 20.24, y: 20.26 }), { x: 20.24, y: 20.26 })).toMatchObject({ x: 20, y: 20.5 });
  });

  it('拖不出场地：按外框半宽 / 半高夹住', () => {
    expect(placeAt(booth({ type: 'desk' }), { x: -100, y: -100 })).toMatchObject({ x: 1, y: 1 });
    expect(placeAt(booth({ type: 'desk' }), { x: 999, y: 999 })).toMatchObject({ x: site.width - 1, y: site.height - 1 });
  });

  it('旋转的摊位按旋转后的半宽 / 半高夹', () => {
    expect(placeAt(booth({ type: 'double', rotated: true }), { x: 0, y: 0 })).toMatchObject({ x: 1.5, y: 3 });
  });

  it('不动 id / 类型 / 旋转标记', () => {
    expect(placeAt(booth({ id: 7, type: 'sign', rotated: true }), { x: 10, y: 10 })).toMatchObject({ id: 7, type: 'sign', rotated: true });
  });

  it('已落位的再落一次不变（幂等）', () => {
    const once = placeAt(booth({ type: 'stall' }), { x: 131.9, y: 0.1 });
    expect(placeAt(once, once)).toEqual(once);
  });
});

describe('yuquan-data 重叠提示', () => {
  const poolCenter = {
    x: mainPool.reduce((sum, point) => sum + point.x, 0) / mainPool.length,
    y: mainPool.reduce((sum, point) => sum + point.y, 0) / mainPool.length,
  };

  it('空位不提示', () => {
    expect(boothNotice(booth(), [])).toBe('');
  });

  it('与别的摊位重叠才提示；自己不算', () => {
    const a = booth({ id: 1, x: 20, y: 20 });
    expect(boothNotice(a, [a])).toBe('');
    expect(boothNotice(a, [a, booth({ id: 2, x: 21, y: 21 })])).toBe('与其他摊位重叠');
  });

  it('边贴边不算重叠', () => {
    expect(boothNotice(booth({ id: 1, x: 10, y: 10 }), [booth({ id: 1, x: 10, y: 10 }), booth({ id: 2, x: 12, y: 10 })])).toBe('');
  });

  it('压到已转绘水面提示水面', () => {
    expect(boothNotice(booth({ x: poolCenter.x, y: poolCenter.y }), [])).toBe('与已转绘水面重叠');
  });

  it('水面优先于摊位（两个都占时先说水面）', () => {
    const at = { x: poolCenter.x, y: poolCenter.y };
    expect(boothNotice(booth({ id: 1, ...at }), [booth({ id: 1, ...at }), booth({ id: 2, ...at })])).toBe('与已转绘水面重叠');
  });
});

describe('yuquan-data 读档', () => {
  const stored = (value: unknown) => JSON.stringify(value);

  it('没有存档时回到初始空位', () => {
    expect(initialBooths).toEqual([]);
    expect(readBooths(null)).toEqual([]);
  });

  it('合法存档：逐个按落位规则归一', () => {
    const raw = [{ id: 1, type: 'desk', x: 1000, y: -50, rotated: false }, { id: 2, type: 'double', x: 20.24, y: 20.26, rotated: true }];
    const result = readBooths(stored(raw));
    expect(result).toEqual([placeAt(raw[0] as Booth, raw[0] as Booth), placeAt(raw[1] as Booth, raw[1] as Booth)]);
    expect(result[0]!.x).toBeLessThanOrEqual(site.width);
  });

  it('不是数组 / 超过 100 条：整份丢弃', () => {
    expect(readBooths(stored({ booths: [] }))).toEqual([]);
    expect(readBooths(stored(Array.from({ length: 101 }, (_, index) => ({ id: index + 1, type: 'desk', x: 10, y: 10, rotated: false }))))).toEqual([]);
  });

  it('任一条不合法就整份丢弃（不让半份坏数据进画布）', () => {
    const good = { id: 1, type: 'desk', x: 10, y: 10, rotated: false };
    const bad = [
      null,
      { ...good, id: 0 },
      { ...good, id: 1.5 },
      { ...good, id: '1' },
      { ...good, type: 'tent' },
      { ...good, x: Number.NaN },
      { ...good, y: Number.POSITIVE_INFINITY },
      { ...good, rotated: 'no' },
    ];
    for (const item of bad) expect(readBooths(stored([good, item]))).toEqual([]);
    // 重复 id 也整份丢弃（两个摊位不能共用一个 id）。
    expect(readBooths(stored([good, { ...good, id: 1 }]))).toEqual([]);
    // 对照：id 不同、位置相同是合法的（只是会提示重叠），别把它算进坏数据。
    expect(readBooths(stored([good, { ...good, id: 2 }]))).toHaveLength(2);
  });

  it('坏 JSON 会抛错（由调用方 catch 并提示存不下）', () => {
    expect(() => readBooths('{"booths":')).toThrow();
  });
});
