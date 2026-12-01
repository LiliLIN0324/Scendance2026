import { describe, expect, it } from 'vitest';
import { outdoorTurnSchema } from '../../../../supabase/functions/_shared/outdoor-agent-response-contract';
import {
  describeImageHints, imageHintBands, readImageSiteHints, SOFT_GROUND_BAND_M, STEPS_BAND_M,
} from './image-site-hints';

const boundary = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];

describe('附图事实：只收看得见的四类，数字由引擎算', () => {
  it('读得出入口与台阶，坏形状/未知类型丢弃', () => {
    const hints = readImageSiteHints({
      siteHints: [
        { kind: 'entrance', side: 'north', evidence: '北侧有铁门' },
        { kind: 'steps', side: 'south', evidence: '南侧三级踏步' },
        { kind: 'steps', side: 'south', evidence: '重复' },
        { kind: 'roof', side: 'east', evidence: '未知类型' },
        { kind: 'steps', side: 'up', evidence: '非法方位' },
        { kind: 'entrance', side: 'west', evidence: '' },
      ],
    });
    expect(hints.map(h => `${h.kind}:${h.side}`)).toEqual(['entrance:north', 'steps:south']);
    expect(readImageSiteHints(null)).toEqual([]);
    expect(readImageSiteHints({ siteHints: 'nope' })).toEqual([]);
  });

  it('台阶 2 m、软地 3 m 边带按边界 bbox 落；入口与硬化地面不挡', () => {
    const hints = readImageSiteHints({
      siteHints: [
        { kind: 'steps', side: 'south', evidence: '南侧踏步' },
        { kind: 'soft-ground', side: 'west', evidence: '西侧草地' },
        { kind: 'entrance', side: 'north', evidence: '北门' },
        { kind: 'hard-ground', side: 'east', evidence: '东侧铺装' },
      ],
    });
    const bands = imageHintBands(hints, boundary);
    expect(bands).toHaveLength(2);
    const ys = bands[0]!.map(p => p.y);
    const xs = bands[1]!.map(p => p.x);
    expect(Math.max(...ys)).toBeCloseTo(STEPS_BAND_M);
    expect(Math.max(...xs)).toBeCloseTo(SOFT_GROUND_BAND_M);
  });

  it('斜角方向只描述，不落带；没有边界就不产带', () => {
    const hints = readImageSiteHints({
      siteHints: [{ kind: 'steps', side: 'north-east', evidence: '东北角有台阶' }],
    });
    expect(imageHintBands(hints, boundary)).toEqual([]);
    expect(describeImageHints(hints)).toContain('东北角有台阶');
    expect(imageHintBands(hints, [{ x: 0, y: 0 }])).toEqual([]);
  });

  it('一句话说清图上看到了什么，并说明尺寸交给引擎', () => {
    const hints = readImageSiteHints({
      siteHints: [
        { kind: 'entrance', side: 'north', evidence: '北门' },
        { kind: 'soft-ground', side: 'west', evidence: '西侧草地' },
      ],
    });
    expect(describeImageHints(hints)).toBe('图上：入口在北侧；西侧是草地/泥地。尺寸与落点由引擎按边界算。');
    expect(describeImageHints([])).toBeNull();
  });

  it('协议接收 siteHints，strictObject 仍拒绝未知字段', () => {
    const base = { action: 'ask', reply: '看图', facts: {} };
    const ok = outdoorTurnSchema.safeParse({
      ...base,
      facts: { siteHints: [{ kind: 'entrance', side: 'north', evidence: '北门' }] },
    });
    expect(ok.success).toBe(true);
    const bad = outdoorTurnSchema.safeParse({
      ...base,
      facts: { siteHints: [{ kind: 'roof', side: 'north', evidence: 'x' }] },
    });
    expect(bad.success).toBe(false);
  });
});