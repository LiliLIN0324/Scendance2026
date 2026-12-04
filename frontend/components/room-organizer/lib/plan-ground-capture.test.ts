// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import {
  boundsSpanMeters,
  latToTileY,
  lngToTileX,
  planGroundTiles,
  planGroundMaxZoom,
  tileNorthLat,
  zoomForGroundSpan,
  PLAN_GROUND_BACKDROP,
} from './plan-ground-capture';
import {
  isPlanGroundMode,
  isPlanGroundSource,
  readPlanGroundMode,
  readPlanGroundSource,
  resetPlanBasemapSourceCacheForTest,
  subscribePlanGroundMode,
  writePlanGroundMode,
  writePlanGroundSource,
} from './plan-basemap-source';

// 杭州平湖秋月一带：约 100 m × 80 m 的场地。
const BOUNDS = { west: 120.1472, south: 30.2455, east: 120.14825, north: 30.24622 };

let mem: MemoryStorage;
beforeEach(() => {
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
});
afterEach(() => { mem?.clear(); vi.unstubAllGlobals(); });

describe('plan-ground-capture 投影', () => {
  it('各图源的贴地拼图上限跟公共常量表一致：Carto / 高德到 z18，OSM 到 z19', () => {
    // Carto 同一把 key 下 z18 是真图、z19/z20 回 403（2026-11-16 实测），拼图级别封顶 18；
    // 高德卫星 z19 是 4235 B 的「此区域无卫星图」占位（两点同图），矢量 z19 是空瓦片。
    expect(planGroundMaxZoom('carto-light')).toBe(18);
    expect(planGroundMaxZoom('carto-dark')).toBe(18);
    expect(planGroundMaxZoom('amap-streets')).toBe(18);
    expect(planGroundMaxZoom('amap-satellite')).toBe(18);
    expect(planGroundMaxZoom('osm')).toBe(19);
  });

  it('墨卡托瓦片边界：zoom 0 的北缘是 ±85.05°，y=1 处回到赤道', () => {
    expect(tileNorthLat(0, 0)).toBeCloseTo(85.0511, 3);
    expect(tileNorthLat(1, 1)).toBeCloseTo(0, 6);
    expect(latToTileY(0, 1)).toBeCloseTo(1, 6);
    expect(lngToTileX(-180, 0)).toBeCloseTo(0, 6);
    expect(lngToTileX(180, 1)).toBeCloseTo(2, 6);
  });

  it('经纬范围换算米数：0.001° 经度在 30° 纬度约 96 m，0.001° 纬度约 110 m', () => {
    const span = boundsSpanMeters({ west: 120.1, south: 30.2, east: 120.101, north: 30.201 });
    expect(span.width).toBeGreaterThan(94);
    expect(span.width).toBeLessThan(99);
    expect(span.depth).toBeGreaterThan(109);
    expect(span.depth).toBeLessThan(112);
  });

  it('拼图级别随场地变小而变高，且限在 13..19', () => {
    const big = zoomForGroundSpan(2000, 1500, 768);
    const small = zoomForGroundSpan(30, 20, 768);
    expect(small).toBeGreaterThan(big);
    expect(big).toBeGreaterThanOrEqual(13);
    expect(small).toBeLessThanOrEqual(19);
    expect(zoomForGroundSpan(1, 1, 768)).toBeLessThanOrEqual(19);
  });
});

describe('planGroundTiles', () => {
  const urlFor = (z: number, x: number, y: number) => `tile/${z}/${x}/${y}.png`;

  it('每块瓦片都带 URL，落点连续覆盖整张画布', () => {
    const plan = planGroundTiles(BOUNDS, 768, 17, urlFor);
    expect(plan.placements.length).toBeGreaterThan(0);
    expect(plan.zoom).toBe(17);
    for (const tile of plan.placements) {
      expect(tile.url).toMatch(/^tile\/17\/\d+\/\d+\.png$/);
      expect(tile.w).toBeGreaterThan(0);
      expect(tile.h).toBeGreaterThan(0);
    }
    // 横向落点从 0 附近开始、到 768 附近结束（可略超出画布）。
    const left = Math.min(...plan.placements.map(t => t.x));
    const right = Math.max(...plan.placements.map(t => t.x + t.w));
    expect(left).toBeLessThanOrEqual(0.5);
    expect(right).toBeGreaterThanOrEqual(767.5);
    // 行列范围与落点一致：块数不超过范围格数。
    const cols = plan.range.maxX - plan.range.minX + 1;
    const rows = plan.range.maxY - plan.range.minY + 1;
    expect(plan.placements.length).toBeLessThanOrEqual(cols * rows);
  });

  it('场地越小需要的瓦片越少（同一像素尺寸下）', () => {
    const wide = planGroundTiles({ west: 120.1, south: 30.2, east: 120.12, north: 30.22 }, 768, 16, urlFor);
    const tiny = planGroundTiles({ west: 120.1, south: 30.2, east: 120.1005, north: 30.2005 }, 768, 16, urlFor);
    expect(tiny.placements.length).toBeLessThanOrEqual(wide.placements.length);
  });

  it('每张底图都有兜底底色', () => {
    for (const color of Object.values(PLAN_GROUND_BACKDROP)) expect(color).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('plan-basemap-source', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('缺省是高德街道，写进去能读回来', () => {
    expect(readPlanGroundSource()).toBe('amap-streets');
    writePlanGroundSource('carto-dark');
    expect(readPlanGroundSource()).toBe('carto-dark');
    expect(window.localStorage.getItem('scendance-plan-basemap-source-v1')).toBe('carto-dark');
  });

  it('只认 OSM / Carto 三档，天地图与脏值忽略', () => {
    expect(isPlanGroundSource('vec')).toBe(false);
    expect(isPlanGroundSource('img')).toBe(false);
    expect(isPlanGroundSource('carto-light')).toBe(true);
    window.localStorage.setItem('scendance-plan-basemap-source-v1', 'carto-light');
    writePlanGroundSource('vec');
    writePlanGroundSource('img');
    expect(window.localStorage.getItem('scendance-plan-basemap-source-v1')).toBe('carto-light');
  });
});

/**
 * 2026-12-01：一种选择只记一个图源。
 *
 * 这一组不是新功能，是 2026-11-23 那道色缝的回归护栏：工作台曾把「卫星」记成全球卫星
 * （Esri），评审页按同一选择铺高德卫星，同一方案两套影像。只要写入时没收成唯一源，
 * 或者读盘时又信任了旧的图源 id，这里就会红。
 */
describe('plan-basemap-source 只记一种选择', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetPlanBasemapSourceCacheForTest();
  });

  it('全球卫星 / 天地图影像写入就收成高德卫星，不再作为第二种卫星留下', () => {
    writePlanGroundSource('esri-satellite');
    expect(readPlanGroundSource()).toBe('amap-satellite');
    expect(window.localStorage.getItem('scendance-plan-basemap-source-v1')).toBe('amap-satellite');
    writePlanGroundSource('img');
    expect(window.localStorage.getItem('scendance-plan-basemap-source-v1')).toBe('amap-satellite');
  });

  it('OSM 收成地图档的高德街道（境外换源发生在取瓦片时，不写进偏好）', () => {
    writePlanGroundSource('osm');
    expect(readPlanGroundSource()).toBe('amap-streets');
    expect(window.localStorage.getItem('scendance-plan-basemap-source-v1')).toBe('amap-streets');
  });

  it('顺手记下选择本身：深色写 dark、浅色旧值写 light', () => {
    writePlanGroundSource('carto-dark');
    expect(window.localStorage.getItem('scendance-basemap-style-v1')).toBe('dark');
    writePlanGroundSource('carto-light');
    expect(window.localStorage.getItem('scendance-basemap-style-v1')).toBe('light');
  });

  it('读盘时已记下的选择优先：不会再从 esri-satellite 猜回全球卫星', () => {
    window.localStorage.setItem('scendance-basemap-style-v1', 'satellite');
    window.localStorage.setItem('scendance-plan-basemap-source-v1', 'esri-satellite');
    expect(readPlanGroundSource()).toBe('amap-satellite');
  });
});

describe('plan-basemap-source 地面形态（map / paper）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetPlanBasemapSourceCacheForTest();
  });

  it('缺省是 map，写 paper 能读回并落盘', () => {
    expect(readPlanGroundMode()).toBe('map');
    writePlanGroundMode('paper');
    expect(readPlanGroundMode()).toBe('paper');
    expect(window.localStorage.getItem('scendance-plan-ground-mode-v1')).toBe('paper');
  });

  it('守卫只认 map / paper，脏值忽略且不覆盖已存形态', () => {
    expect(isPlanGroundMode('map')).toBe(true);
    expect(isPlanGroundMode('paper')).toBe(true);
    expect(isPlanGroundMode('vec')).toBe(false);
    expect(isPlanGroundMode(null)).toBe(false);
    expect(isPlanGroundMode(undefined)).toBe(false);
    writePlanGroundMode('paper');
    writePlanGroundMode('vec');
    expect(readPlanGroundMode()).toBe('paper');
  });

  it('形态变化通知订阅者；同值重写不重复通知；退订后不再收到', () => {
    const calls: string[] = [];
    const off = subscribePlanGroundMode(() => calls.push('tick'));
    writePlanGroundMode('paper');
    expect(calls).toEqual(['tick']);
    writePlanGroundMode('paper');
    expect(calls).toEqual(['tick']);
    off();
    writePlanGroundMode('map');
    expect(calls).toEqual(['tick']);
  });

  it('清缓存后从已落盘形态重读；盘上无值时缺省回落 map', () => {
    writePlanGroundMode('paper');
    resetPlanBasemapSourceCacheForTest();
    expect(readPlanGroundMode()).toBe('paper');
    window.localStorage.removeItem('scendance-plan-ground-mode-v1');
    resetPlanBasemapSourceCacheForTest();
    expect(readPlanGroundMode()).toBe('map');
  });
});