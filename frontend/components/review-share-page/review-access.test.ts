import { describe, expect, it } from 'vitest';
import {
  REVIEW_BASEMAP_LABEL,
  REVIEW_BASEMAPS,
  REVIEW_QUICK_SOURCE,
  parseReviewAccess,
  reviewBasemapFromGround,
} from './review-access';

describe('review basemap styles', () => {
  it('offers the same four labels as the workbench shortcut strip', () => {
    expect(REVIEW_BASEMAPS.map(style => REVIEW_BASEMAP_LABEL[style])).toEqual(['地图', '卫星', '深色', '纸面']);
    expect(REVIEW_QUICK_SOURCE).toEqual({
      map: 'amap-streets',
      satellite: 'amap-satellite',
      dark: 'carto-dark',
    });
  });

  it('records the workbench shortcut sources onto those styles, and keeps a legacy light link on Carto light', () => {
    expect(reviewBasemapFromGround('paper', 'amap-satellite')).toBe('paper');
    expect(reviewBasemapFromGround('map', 'amap-satellite')).toBe('satellite');
    expect(reviewBasemapFromGround('map', 'esri-satellite')).toBe('satellite');
    expect(reviewBasemapFromGround('map', 'img')).toBe('satellite');
    expect(reviewBasemapFromGround('map', 'carto-dark')).toBe('dark');
    expect(reviewBasemapFromGround('map', 'carto-light')).toBe('light');
    expect(reviewBasemapFromGround('map', 'amap-streets')).toBe('map');
    expect(parseReviewAccess({ basemapStyle: 'dark' }).basemapStyle).toBe('dark');
    expect(parseReviewAccess({ basemapStyle: 'light' }).basemapStyle).toBe('light');
    expect(parseReviewAccess({ basemapStyle: 'neon' }).basemapStyle).toBe('map');
  });
});
