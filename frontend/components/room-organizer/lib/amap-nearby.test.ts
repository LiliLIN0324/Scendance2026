import { describe, expect, it } from 'vitest';
import { NEARBY_KINDS, nearbyStatusText, parseNearbyPois } from './amap-nearby';

describe('周边点位（充电/停车/地铁）', () => {
  it('只留带坐标的点，坐标缺失的丢掉', () => {
    const points = parseNearbyPois({
      poiList: {
        pois: [
          { id: 'a', name: '国网充电站', location: { lng: 120.1, lat: 30.2 } },
          { id: 'b', name: '没有坐标' },
          { id: 'c', name: '坐标是空串', location: { lng: '', lat: '' } },
        ],
      },
    });
    expect(points).toEqual([{ id: 'a', name: '国网充电站', lng: 120.1, lat: 30.2 }]);
  });

  it('同 id 去重，坐标字符串转成数字', () => {
    const points = parseNearbyPois({
      poiList: {
        pois: [
          { id: 'a', name: 'A', location: { lng: '120.1', lat: '30.2' } },
          { id: 'a', name: 'A 重复', location: { lng: 120.1, lat: 30.2 } },
        ],
      },
    });
    expect(points).toHaveLength(1);
    expect(points[0]?.lng).toBe(120.1);
  });

  it('空回包不抛错', () => {
    expect(parseNearbyPois(null)).toEqual([]);
    expect(parseNearbyPois({})).toEqual([]);
    expect(parseNearbyPois({ poiList: {} })).toEqual([]);
  });

  it('回执写清半径与数量', () => {
    expect(nearbyStatusText('charging', 12)).toBe('周边 1.5 km 内 12 个充电点');
    expect(nearbyStatusText('bus', 3)).toBe('周边 1.5 km 内 3 个公交点');
    expect(nearbyStatusText('parking', 0)).toBe('周边 1.5 km 内没找到停车点');
  });

  it('五个点位类型都有中文检索词，颜色互不重复', () => {
    expect(NEARBY_KINDS.map(kind => kind.keyword)).toEqual(['充电桩', '停车场', '地铁站', '公交站', '公共厕所']);
    expect(new Set(NEARBY_KINDS.map(kind => kind.color)).size).toBe(NEARBY_KINDS.length);
    for (const kind of NEARBY_KINDS) expect(kind.color).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
