// @vitest-environment jsdom
/**
 * 底图缩略图护栏（2026-12-05 第二十五批）。
 *
 * 为什么补：这两枚缩略图是「选底图」时的全部视觉依据。坏掉的表现都无声：
 * ① 境外锚点仍拿高德格子 → 永远是灰图（用户以为底图坏了）；
 * ② 瓦片加载失败 / 6s 不出图却一直空着 → 用户盯着空格等浏览器超时；
 * ③ 手绘示意的四种配色被改混 → 四行底图长得一样，认不出谁是谁。
 *
 * `alignedTileCenter` / `sourceForLocation` / `lngLatToTileXY` 用生产实现（它们决定取哪一格、
 * 换哪个源，是这个组件的核心口径）；两个拼 URL 的函数换桩，只钉「走哪条分支、传什么参数」。
 */
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alignedTileCenter, sourceForLocation } from '../lib/basemap-alignment';
import { lngLatToTileXY } from '../lib/tdt-probe';
import type { MapSourceId } from '../lib/map-source-slots';

const publicSourceTileUrl = vi.fn<(source: string, z: number, x: number, y: number) => string>();
const tdtProbeTileUrl = vi.fn<(layer: string, z: number, x: number, y: number) => { base: string; annotation: string }>();

vi.mock('../lib/tdt-probe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/tdt-probe')>();
  return {
    ...actual,
    publicSourceTileUrl: (...args: [string, number, number, number]) => publicSourceTileUrl(...args),
    tdtProbeTileUrl: (...args: [string, number, number, number]) => tdtProbeTileUrl(...args),
  };
});

const { RealSourceThumb, SourceThumb } = await import('./map-source-thumb');

const HANGZHOU = { lng: 120.15, lat: 30.28 };
const TOKYO = { lng: 139.69, lat: 35.69 };

const ALL_IDS: MapSourceId[] = [
  'amap-streets',
  'amap-satellite',
  'carto-dark',
  'osm',
  'carto-light',
  'amap-streets-labels',
  'esri-satellite',
  'vec',
  'img',
];

beforeEach(() => {
  vi.useFakeTimers();
  publicSourceTileUrl.mockReset();
  publicSourceTileUrl.mockImplementation((source, z, x, y) => `PUBLIC:${source}/${z}/${x}/${y}`);
  tdtProbeTileUrl.mockReset();
  tdtProbeTileUrl.mockImplementation((layer, z, x, y) => ({
    base: `TDT:${layer}/${z}/${x}/${y}`,
    annotation: `TDT-ANNO:${layer}/${z}/${x}/${y}`,
  }));
});

afterEach(() => {
  vi.useRealTimers();
});

function expectedTile(id: MapSourceId, at: { lng: number; lat: number }) {
  const center = alignedTileCenter(at.lng, at.lat, id);
  return lngLatToTileXY(center.lng, center.lat, 16);
}

describe('SourceThumb 手绘示意', () => {
  it('九枚底图各有一张 svg，对读屏隐藏，铺满方格', () => {
    for (const id of ALL_IDS) {
      const { container, unmount } = render(<SourceThumb id={id} />);
      const svg = container.querySelector('svg') as SVGElement;
      expect(svg).not.toBeNull();
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('viewBox')).toBe('0 0 48 48');
      expect(svg.getAttribute('preserveAspectRatio')).toBe('xMidYMid slice');
      expect(svg.getAttribute('width')).toBe('100%');
      expect(container.querySelector('img')).toBeNull();
      unmount();
    }
  });

  it('底色逐枚对得上（四种模板配色）', () => {
    const expected: Record<MapSourceId, string> = {
      'amap-streets': '#E9F1E6',
      'amap-satellite': '#5E7A52',
      'carto-dark': '#2B2F36',
      osm: '#EAF3E4',
      'carto-light': '#F3F1EC',
      'amap-streets-labels': '#EDF3EE',
      'amap-blank': '#F7F5F2',
      'amap-night': '#14181F',
      'esri-satellite': '#4E6B55',
      vec: '#EAF0F6',
      img: '#4E6B55',
    };
    for (const id of ALL_IDS) {
      const { container, unmount } = render(<SourceThumb id={id} />);
      const bg = container.querySelector('svg > rect') as SVGElement;
      expect(bg.getAttribute('width')).toBe('48');
      expect(bg.getAttribute('height')).toBe('48');
      expect(bg.getAttribute('fill')).toBe(expected[id]);
      unmount();
    }
  });

  it('街道 / 矢量：两条路 + 三块街区；深色：两条路 + 两块；卫星：两条路 + 两个圆斑', () => {
    const shape = (id: MapSourceId) => {
      const { container, unmount } = render(<SourceThumb id={id} />);
      const svg = container.querySelector('svg') as SVGElement;
      const counts = {
        paths: svg.querySelectorAll('path').length,
        rects: svg.querySelectorAll('rect').length - 1, // 扣掉底色
        circles: svg.querySelectorAll('circle').length,
      };
      unmount();
      return counts;
    };
    for (const id of ['amap-streets', 'osm', 'carto-light', 'amap-streets-labels', 'vec'] as MapSourceId[]) {
      expect(shape(id)).toEqual({ paths: 2, rects: 3, circles: 0 });
    }
    expect(shape('carto-dark')).toEqual({ paths: 2, rects: 2, circles: 0 });
    for (const id of ['amap-satellite', 'esri-satellite', 'img'] as MapSourceId[]) {
      expect(shape(id)).toEqual({ paths: 2, rects: 0, circles: 2 });
    }
  });

  it('道路用描边不填充，卫星底图的路更细', () => {
    const street = render(<SourceThumb id="amap-streets" />);
    const streetPath = street.container.querySelector('svg path') as SVGElement;
    expect(streetPath.getAttribute('fill')).toBe('none');
    expect(streetPath.getAttribute('stroke-width')).toBe('4');
    const dark = render(<SourceThumb id="carto-dark" />);
    expect((dark.container.querySelector('svg path') as SVGElement).getAttribute('stroke-width')).toBe('3');
    const satellite = render(<SourceThumb id="amap-satellite" />);
    const satellitePath = satellite.container.querySelector('svg path') as SVGElement;
    expect(satellitePath.getAttribute('fill')).toBe('none');
    expect(satellitePath.getAttribute('stroke-width')).toBe('7');
  });
});

describe('RealSourceThumb 真瓦片', () => {
  it('没有锚点：直接给手绘示意，不去拼瓦片地址', () => {
    const { container } = render(<RealSourceThumb id="amap-streets" lngLat={null} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
    expect(publicSourceTileUrl).not.toHaveBeenCalled();
    expect(tdtProbeTileUrl).not.toHaveBeenCalled();
  });

  it('境内锚点 + 公开源：z16、按对齐后的中心取格', () => {
    const { container } = render(<RealSourceThumb id="amap-streets" lngLat={HANGZHOU} />);
    const tile = expectedTile('amap-streets', HANGZHOU);
    expect(publicSourceTileUrl).toHaveBeenCalledTimes(1);
    expect(publicSourceTileUrl).toHaveBeenCalledWith('amap-streets', 16, tile.x, tile.y);
    expect(tdtProbeTileUrl).not.toHaveBeenCalled();
    const img = container.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(`PUBLIC:amap-streets/16/${tile.x}/${tile.y}`);
  });

  it('境内锚点 + 天地图两档：走 tdtProbeTileUrl 的 base（不是注记层）', () => {
    for (const id of ['vec', 'img'] as MapSourceId[]) {
      const { container, unmount } = render(<RealSourceThumb id={id} lngLat={HANGZHOU} />);
      const tile = expectedTile(id, HANGZHOU);
      expect(tdtProbeTileUrl).toHaveBeenCalledWith(id, 16, tile.x, tile.y);
      expect(publicSourceTileUrl).not.toHaveBeenCalled();
      expect((container.querySelector('img') as HTMLImageElement).getAttribute('src')).toBe(`TDT:${id}/16/${tile.x}/${tile.y}`);
      unmount();
      tdtProbeTileUrl.mockClear();
      publicSourceTileUrl.mockClear();
    }
  });

  it('境外锚点：先把中国专属源换成全球源（街道→OSM、卫星→Esri），不再拿高德灰图', () => {
    const cases: Array<[MapSourceId, string]> = [
      ['amap-streets', 'osm'],
      ['amap-streets-labels', 'osm'],
      ['amap-satellite', 'esri-satellite'],
      ['vec', 'osm'],
      ['img', 'esri-satellite'],
    ];
    for (const [id, expectedSource] of cases) {
      expect(sourceForLocation(id, TOKYO.lng, TOKYO.lat)).toBe(expectedSource);
      const { unmount } = render(<RealSourceThumb id={id} lngLat={TOKYO} />);
      expect(publicSourceTileUrl).toHaveBeenCalledTimes(1);
      expect(publicSourceTileUrl.mock.calls[0][0]).toBe(expectedSource);
      unmount();
      publicSourceTileUrl.mockClear();
    }
  });

  it('境外锚点 + 本来就是全球源：源不变', () => {
    for (const id of ['osm', 'carto-dark', 'esri-satellite'] as MapSourceId[]) {
      const { unmount } = render(<RealSourceThumb id={id} lngLat={TOKYO} />);
      expect(publicSourceTileUrl.mock.calls[0][0]).toBe(id);
      unmount();
      publicSourceTileUrl.mockClear();
    }
  });

  it('瓦片图对读屏隐藏、不带 alt 文本、异步解码、铺满裁切', () => {
    const { container } = render(<RealSourceThumb id="amap-streets" lngLat={HANGZHOU} />);
    const img = container.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('aria-hidden')).toBe('true');
    expect(img.getAttribute('decoding')).toBe('async');
    expect(img.style.objectFit).toBe('cover');
    expect(img.style.display).toBe('block');
    expect(img.style.width).toBe('100%');
    expect(img.style.height).toBe('100%');
  });

  it('加载失败：立刻回落手绘示意，不留空格', () => {
    const { container } = render(<RealSourceThumb id="amap-streets" lngLat={HANGZHOU} />);
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('6 秒还没出图：回落手绘示意（不让用户盯着空格等浏览器超时）', () => {
    const { container } = render(<RealSourceThumb id="amap-streets" lngLat={HANGZHOU} />);
    expect(container.querySelector('img')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(5999); });
    expect(container.querySelector('img')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('出图后不再被 6 秒计时器打回示意', () => {
    const { container } = render(<RealSourceThumb id="amap-streets" lngLat={HANGZHOU} />);
    fireEvent.load(container.querySelector('img') as HTMLImageElement);
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(container.querySelector('img')).not.toBeNull();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('换底图会重新取格；同坐标换对象不重算', () => {
    const { rerender } = render(<RealSourceThumb id="amap-streets" lngLat={HANGZHOU} />);
    expect(publicSourceTileUrl).toHaveBeenCalledTimes(1);
    rerender(<RealSourceThumb id="amap-streets" lngLat={{ ...HANGZHOU }} />);
    expect(publicSourceTileUrl).toHaveBeenCalledTimes(1);
    rerender(<RealSourceThumb id="carto-dark" lngLat={HANGZHOU} />);
    expect(publicSourceTileUrl).toHaveBeenCalledTimes(2);
    expect(publicSourceTileUrl.mock.calls[1][0]).toBe('carto-dark');
    rerender(<RealSourceThumb id="carto-dark" lngLat={TOKYO} />);
    expect(publicSourceTileUrl).toHaveBeenCalledTimes(3);
    expect(publicSourceTileUrl.mock.calls[2][1]).toBe(16);
  });

  it('没有锚点时不会挂 6 秒计时器（不空转）', () => {
    render(<RealSourceThumb id="amap-streets" lngLat={null} />);
    expect(vi.getTimerCount()).toBe(0);
  });
});
