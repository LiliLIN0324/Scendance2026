import { describe, expect, it } from 'vitest';
import {
  findWeddingVenues,
  rebuiltSceneRefs,
  rebuiltWeddingVenues,
  WEDDING_VENUES,
} from './wedding-venue-catalog';

describe('findWeddingVenues：关键词命中名称/城市/区域/特点，不打分排序', () => {
  it('空或纯空白关键词返回全量副本', () => {
    expect(findWeddingVenues('')).toHaveLength(WEDDING_VENUES.length);
    expect(findWeddingVenues('   ')).toHaveLength(WEDDING_VENUES.length);
  });

  it('按场地名关键词命中唯一一场', () => {
    const hits = findWeddingVenues('虎跑');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe('xishang-hupao-1934');
  });

  it('城市字段也参与命中', () => {
    expect(findWeddingVenues('杭州')).toHaveLength(WEDDING_VENUES.length);
  });

  it('无命中返回空数组', () => {
    expect(findWeddingVenues('不存在的地名 xyz')).toEqual([]);
  });
});

describe('rebuiltWeddingVenues / rebuiltSceneRefs：只认本机真实重建资产', () => {
  it('仅带 rebuiltAssetId 的场地进 3D 清单', () => {
    const rebuilt = rebuiltWeddingVenues();
    expect(rebuilt).toHaveLength(1);
    expect(rebuilt[0]?.id).toBe('xihu-garden-0233');
  });

  it('上报条目只放可核实字段，Demo 标记在位、对应关系未确认一律 false', () => {
    const refs = rebuiltSceneRefs();
    expect(refs).toHaveLength(1);
    const rebuilt = WEDDING_VENUES.find((v) => v.id === 'xihu-garden-0233');
    expect(refs[0]).toMatchObject({
      displayName: '西湖园林',
      assetId: rebuilt?.rebuiltAssetId,
      isDemo: true,
      placeConfirmed: false,
    });
  });
});
