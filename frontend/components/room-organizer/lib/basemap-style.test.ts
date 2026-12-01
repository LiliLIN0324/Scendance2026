import { describe, expect, it } from 'vitest';
import {
  BASEMAP_LABEL,
  BASEMAP_SOURCE,
  BASEMAP_STYLES,
  canonicalPlanGroundSource,
  styleFromGround,
  styleFromProvider,
  tileSourceForBasemapStyle,
} from './basemap-style';

/**
 * 户外底图的唯一记录（2026-12-01 从分支 05da6612 移植，保留 main 的「深色」档）。
 *
 * 要钉住的三件事：
 * 1. 可选项只有四档：地图 / 卫星 / 深色 / 纸面；「浅色」是旧链接与旧偏好的值，能读、能铺，但不再作为新选项。
 * 2. 一种选择只对应一个图源 id——全球卫星、天地图影像都收成「卫星」的高德瓦片，
 *    否则工作台图层写着全球卫星、评审页却铺高德卫星，画布上两套影像接出 2026-11-23 那道色缝。
 * 3. 境外换源只发生在取瓦片那一刻，不写进偏好，也就不构成「第二种被记下来的选择」。
 */
describe('basemap-style', () => {
  it('四档顺序固定，第四档是深色；浅色只留文案给旧值', () => {
    expect(BASEMAP_STYLES).toEqual(['map', 'satellite', 'dark', 'paper']);
    expect(BASEMAP_LABEL.dark).toBe('深色');
    expect(BASEMAP_LABEL.light).toBe('浅色');
    expect(BASEMAP_LABEL.paper).toBe('纸面');
  });

  it('每种影像选择只记一个图源：卫星=高德卫星、深色=Carto 深色', () => {
    expect(BASEMAP_SOURCE).toEqual({
      map: 'amap-streets',
      satellite: 'amap-satellite',
      dark: 'carto-dark',
      light: 'carto-light',
    });
  });

  it('旧图源归到四档：全球卫星/天地图影像并入卫星，Carto 深色单列为深色', () => {
    expect(styleFromProvider('esri-satellite')).toBe('satellite');
    expect(styleFromProvider('img')).toBe('satellite');
    expect(styleFromProvider('amap-satellite')).toBe('satellite');
    expect(styleFromProvider('carto-dark')).toBe('dark');
    expect(styleFromProvider('osm')).toBe('map');
    expect(styleFromProvider(null)).toBe('map');
    expect(styleFromProvider(undefined)).toBe('map');
  });

  it('Carto 浅色走旧值兼容：仍归到「浅色」，不假装成深色', () => {
    expect(styleFromProvider('carto-light')).toBe('light');
  });

  it('纸面优先于图源', () => {
    expect(styleFromGround('paper', 'amap-satellite')).toBe('paper');
    expect(styleFromGround('map', 'amap-satellite')).toBe('satellite');
    expect(styleFromGround(null, null)).toBe('map');
  });

  it('记盘时收成该选择的唯一源：全球卫星不再作为第二种卫星留下', () => {
    expect(canonicalPlanGroundSource('esri-satellite')).toBe('amap-satellite');
    expect(canonicalPlanGroundSource('img')).toBe('amap-satellite');
    expect(canonicalPlanGroundSource('carto-dark')).toBe('carto-dark');
    expect(canonicalPlanGroundSource('carto-light')).toBe('carto-light');
    expect(canonicalPlanGroundSource('osm')).toBe('amap-streets');
  });

  it('取瓦片：境内卫星是高德、深色是 Carto 深色、纸面没有瓦片', () => {
    expect(tileSourceForBasemapStyle('satellite', 120.146, 30.252)).toBe('amap-satellite');
    expect(tileSourceForBasemapStyle('map', 120.146, 30.252)).toBe('amap-streets');
    expect(tileSourceForBasemapStyle('dark', 120.146, 30.252)).toBe('carto-dark');
    expect(tileSourceForBasemapStyle('light', 120.146, 30.252)).toBe('carto-light');
    expect(tileSourceForBasemapStyle('paper', 120.146, 30.252)).toBeNull();
  });

  it('境外同一选择才换源：卫星换 Esri、地图换 OSM，深色不动', () => {
    expect(tileSourceForBasemapStyle('satellite', 2.3522, 48.8566)).toBe('esri-satellite');
    expect(tileSourceForBasemapStyle('map', 2.3522, 48.8566)).toBe('osm');
    expect(tileSourceForBasemapStyle('dark', 2.3522, 48.8566)).toBe('carto-dark');
  });
});