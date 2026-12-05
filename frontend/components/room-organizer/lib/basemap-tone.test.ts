import { describe, expect, it } from 'vitest';
import { basemapTone, basemapToneFilter } from './basemap-tone';

describe('basemapTone', () => {
  it('白模与夜间各自有档，其余图源一律不上色', () => {
    expect(basemapTone('amap-blank')).toBe('white');
    expect(basemapTone('amap-night')).toBe('night');
    for (const other of ['amap-streets', 'amap-satellite', 'carto-dark', 'carto-light', 'osm', 'img']) {
      expect(basemapTone(other)).toBeNull();
      expect(basemapToneFilter(other)).toBeUndefined();
    }
  });

  it('夜间必须先灰度再反相：漏了灰度就成了彩照负片', () => {
    const filter = basemapToneFilter('amap-night')!;
    expect(filter.indexOf('grayscale(1)')).toBe(0);
    expect(filter.indexOf('invert(1)')).toBeGreaterThan(filter.indexOf('grayscale(1)'));
  });

  it('白模只去色提亮，不反相', () => {
    const filter = basemapToneFilter('amap-blank')!;
    expect(filter).toContain('grayscale(1)');
    expect(filter).not.toContain('invert');
  });
});
