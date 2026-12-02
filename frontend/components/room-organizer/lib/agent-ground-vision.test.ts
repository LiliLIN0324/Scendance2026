import { describe, expect, it } from 'vitest';
import { groundVisionDataUrl } from './agent-ground-vision';

function ground(image: string | undefined) {
  return image === undefined
    ? null
    : { image, opacity: 0.94, satelliteRef: true, polygon: undefined, center: undefined, frame: undefined, source: 'plan' as const };
}

const JPEG_DATA = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP';

describe('groundVisionDataUrl', () => {
  it('returns null when there is no ground', async () => {
    expect(await groundVisionDataUrl(null)).toBeNull();
    expect(await groundVisionDataUrl(undefined)).toBeNull();
    expect(await groundVisionDataUrl(ground(''))).toBeNull();
  });

  it('drops the SVG placeholder', async () => {
    const svg = 'data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E';
    expect(await groundVisionDataUrl(ground(svg))).toBeNull();
  });

  it('drops the overseas Amap static grey tile', async () => {
    const overseas = '/api/amap-static?west=-74.03&south=40.70&east=-74.00&north=40.73&x-ref=satellite-ground-ref';
    expect(await groundVisionDataUrl(ground(overseas))).toBeNull();
  });

  it('passes through an existing png/jpeg data URL unchanged', async () => {
    expect(await groundVisionDataUrl(ground(JPEG_DATA))).toBe(JPEG_DATA);
  });

  it('does not pass a webp data URL straight through; rasterize failure falls back to null', async () => {
    // 后端 schema 只收 png/jpeg；webp 必须离屏解码压 jpeg。jsdom 无真实图像解码环境，回落 null 即合规。
    const webp = 'data:image/webp;base64,UklGRkAAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAwAAAABBxAR/Q9fEA';
    expect(await groundVisionDataUrl(ground(webp))).toBeNull();
  });

  it('returns null for a string that is neither data nor a remote address', async () => {
    expect(await groundVisionDataUrl(ground('blob:fake-not-a-remote'))).toBeNull();
  });

  it('falls back to null instead of throwing when the remote image cannot be decoded', async () => {
    const proxy = '/api/amap-static?west=120.20&south=30.31&east=120.21&north=30.32&x-ref=satellite-ground-ref';
    expect(await groundVisionDataUrl(ground(proxy))).toBeNull();
  });
});
