import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { alignedTileCenter } from '../room-organizer/lib/basemap-alignment';
import { planPointToPixel } from '../room-organizer/lib/outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../room-organizer/lib/outdoor-project-store';
import { basemapSourceAttribution } from '../room-organizer/lib/tdt-probe';
import {
  fitReviewCamera,
  reviewPointAt,
  reviewTileSource,
  reviewTiles,
  reviewViewport,
  type ReviewTile,
} from './review-site-map';

function centerTileLngLat(tiles: readonly ReviewTile[], cx: number, cy: number): { tileLng: number; tileLat: number } {
  const center = tiles.reduce((best, tile) => {
    const dx = tile.left + tile.size / 2 - cx;
    const dy = tile.top + tile.size / 2 - cy;
    const dist = dx * dx + dy * dy;
    return dist < best.dist ? { tile, dist } : best;
  }, { tile: tiles[0]!, dist: Number.POSITIVE_INFINITY }).tile;
  const url = new URL(center.url, 'https://tiles.local');
  const esri = center.url.match(/\/tile\/(\d+)\/(\d+)\/(\d+)/);
  const z = esri ? Number(esri[1]) : Number(url.searchParams.get('z'));
  const x = esri ? Number(esri[3]) : Number(url.searchParams.get('x'));
  const y = esri ? Number(esri[2]) : Number(url.searchParams.get('y'));
  const tileLng = ((x + 0.5) / 2 ** z) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * (y + 0.5)) / 2 ** z;
  const tileLat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { tileLng, tileLat };
}

const hangzhou = createStarterOutdoorPlan({
  lng: 120.138,
  lat: 30.254,
  crs: 'gcj-02',
  source: 'picker',
});
hangzhou.boundary = [
  { x: -40, y: -30 },
  { x: 80, y: -30 },
  { x: 80, y: 50 },
  { x: -40, y: 50 },
];

describe('review site map', () => {
  it('frames a Hangzhou anchor on the street basemap, not a blank schematic', () => {
    const camera = fitReviewCamera(hangzhou, 960, 640);
    expect(camera).not.toBeNull();
    if (!camera) return;
    expect(camera.lng).toBeGreaterThan(120.13);
    expect(camera.lng).toBeLessThan(120.15);
    expect(camera.lat).toBeGreaterThan(30.24);
    expect(camera.lat).toBeLessThan(30.27);
    const tiles = reviewTiles({ style: 'map', camera, width: 960, height: 640 });
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.some(tile => tile.url.includes('webrd') && tile.url.includes('autonavi.com'))).toBe(true);
    expect(reviewTileSource('map', camera.lng, camera.lat)).toBe('amap-streets');
    expect(reviewTileSource('dark', camera.lng, camera.lat)).toBe('carto-dark');
    expect(reviewTileSource('light', camera.lng, camera.lat)).toBe('carto-light');
    expect(reviewTileSource('paper', camera.lng, camera.lat)).toBeNull();
    expect(reviewTiles({ style: 'paper', camera, width: 960, height: 640 })).toEqual([]);
  });

  it('uses Gaode satellite for a China anchor, the same source as the workbench 卫星 shortcut, without moving that anchor', () => {
    const anchor = { lng: 120.1460368, lat: 30.2521924, crs: 'gcj-02' as const, source: 'preset' as const };
    const plan = createStarterOutdoorPlan(anchor);
    const camera = fitReviewCamera(plan, 960, 640);
    expect(camera).not.toBeNull();
    if (!camera) return;
    expect(plan.anchor).toEqual(anchor);
    expect(camera.lng).toBeCloseTo(anchor.lng, 4);
    expect(camera.lat).toBeCloseTo(anchor.lat, 4);
    expect(reviewTileSource('satellite', camera.lng, camera.lat)).toBe('amap-satellite');
    const credit = basemapSourceAttribution('amap-satellite');
    expect(credit).toContain('高德');
    expect(credit).toContain('卫星');
    expect(credit).not.toContain('Esri');
    const tiles = reviewTiles({ style: 'satellite', camera, width: 960, height: 640 });
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.every(tile => tile.url.includes('autonavi.com') && tile.url.includes('style=6'))).toBe(true);
    expect(tiles.some(tile => tile.url.includes('World_Imagery'))).toBe(false);
    const { tileLng, tileLat } = centerTileLngLat(tiles, 480, 320);
    const wgs = alignedTileCenter(camera.lng, camera.lat, 'esri-satellite');
    const toWgs = Math.hypot(tileLng - wgs.lng, tileLat - wgs.lat);
    const toGcj = Math.hypot(tileLng - camera.lng, tileLat - camera.lat);
    expect(toGcj).toBeLessThan(toWgs);
  });

  it('keeps alignedTileCenter for the dark style so a Hangzhou view does not sit on the GCJ point', () => {
    const camera = { lng: 120.1460368, lat: 30.2521924, zoom: 16 };
    expect(reviewTileSource('dark', camera.lng, camera.lat)).toBe('carto-dark');
    const tiles = reviewTiles({ style: 'dark', camera, width: 960, height: 640 });
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.every(tile => tile.url.includes('style=dark'))).toBe(true);
    const { tileLng, tileLat } = centerTileLngLat(tiles, 480, 320);
    const wgs = alignedTileCenter(camera.lng, camera.lat, 'carto-dark');
    const toWgs = Math.hypot(tileLng - wgs.lng, tileLat - wgs.lat);
    const toGcj = Math.hypot(tileLng - camera.lng, tileLat - camera.lat);
    expect(toWgs).toBeLessThan(toGcj);
    expect(wgs.lng).not.toBeCloseTo(camera.lng, 4);
  });

  it('still swaps an overseas street style onto OSM, and an overseas satellite style onto Esri', () => {
    expect(reviewTileSource('map', 2.3522, 48.8566)).toBe('osm');
    expect(reviewTileSource('satellite', 2.3522, 48.8566)).toBe('esri-satellite');
    expect(reviewTileSource('dark', 2.3522, 48.8566)).toBe('carto-dark');
  });

  it('maps a click at the anchor back to the ENU origin', () => {
    const viewport = reviewViewport({
      anchorLng: 120.138,
      anchorLat: 30.254,
      camera: { lng: 120.138, lat: 30.254, zoom: 17 },
      width: 800,
      height: 600,
    });
    const origin = planPointToPixel({ x: 0, y: 0 }, viewport);
    expect(origin.x).toBeCloseTo(400, 0);
    expect(origin.y).toBeCloseTo(300, 0);
    const point = reviewPointAt({
      clientX: origin.x,
      clientY: origin.y,
      rect: { left: 0, top: 0, width: 800, height: 600 },
      viewport,
    });
    expect(point.x).toBeCloseTo(0, 1);
    expect(point.y).toBeCloseTo(0, 1);
  });

  it('styles 完成评审 as ink and 导出备份 as a text control', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../app/review/review-share-page.css'), 'utf8');
    expect(css).toContain('--ink: #141416');
    expect(css).toContain('--green: #4a7c59');
    expect(css).toContain('--r-lg: 18px');
    expect(css).toContain('--r-md: 14px');
    expect(css).toContain('--r-sm: 10px');
    expect(css).toContain('--e1: 0 6px 18px rgba(20, 20, 22, .10)');
    const primary = css.slice(css.indexOf('.rsp-primary {'), css.indexOf('.rsp-backup'));
    expect(primary).toContain('background: var(--ink)');
    expect(primary).not.toMatch(/#35624a|#4a7c59|var\(--brand\)|var\(--green\)/i);
    const backup = css.slice(css.indexOf('.rsp-backup {'), css.indexOf('.rsp-backup:hover'));
    expect(backup).toContain('background: transparent');
    expect(backup).toContain('border: 0');
    expect(css).toContain('height: 100dvh');
    const boundary = css.slice(css.indexOf('.rsp-map-boundary {'), css.indexOf('.rsp-map-card'));
    expect(boundary).toContain('fill: rgba(74, 106, 240, 0.14)');
    expect(boundary).toContain('stroke: rgba(200, 54, 44, 0.88)');
    expect(boundary).not.toContain('stroke-dasharray');
    expect(css).toContain(".rsp-map[data-review-basemap='satellite'] .rsp-map-boundary");
    expect(css).toContain('fill: rgba(255, 255, 255, 0.16)');
  });

  it('does not invent a map camera when the plan has no anchor', () => {
    const { anchor: _anchor, ...rest } = hangzhou;
    expect(fitReviewCamera({ ...rest }, 800, 600)).toBeNull();
  });
});
