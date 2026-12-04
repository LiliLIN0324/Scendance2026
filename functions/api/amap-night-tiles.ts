/**
 * 高德夜间瓦片：GET /api/amap-night-tiles?z=&x=&y=
 *
 * 为什么要有这个端点：2026-12-05 用户要「夜间」图源，但高德不提供暗色瓦片
 * （style 5 是 404、style 9 是更浅的白模，暗色只存在于它的 JS API 里）。
 * 这里取高德自己的 7 路网 + 8 注记两层，按亮度反相压暗：底变深、字变亮，
 * 中文仍可读；图仍从高德国内节点拉，速度与「高德街道」一致，不吃 Carto 的跨境延迟。
 *
 * 口径与 2D/3D 既有管线一致：z 0–18（高德栅格上限），x/y 按 2^z 校验，坏参数直接 404。
 */

const TILE = 256;
const MAX_Z = 18;

/** 反相压暗：out = (1 - 亮度)^1.35，再按蓝灰着色。导出给单测。 */
export function darkenRgba(pixels: Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]! / 255;
    const g = pixels[i + 1]! / 255;
    const b = pixels[i + 2]! / 255;
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    const v = Math.pow(Math.max(0, 1 - luminance), 1.35);
    pixels[i] = (v * 0.9 + 0.03) * 255;
    pixels[i + 1] = (v * 0.96 + 0.04) * 255;
    pixels[i + 2] = (v * 1.1 + 0.06) * 255;
  }
}

interface TileCoord {
  z: number;
  x: number;
  y: number;
}

/** 解析并校验瓦片坐标；不合法返回 null。 */
export function parseTileCoord(params: URLSearchParams): TileCoord | null {
  const z = Number(params.get('z'));
  const x = Number(params.get('x'));
  const y = Number(params.get('y'));
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) return null;
  if (z < 0 || z > MAX_Z) return null;
  const limit = 2 ** z;
  if (x < 0 || y < 0 || x >= limit || y >= limit) return null;
  return { z, x, y };
}

function layerUrl(style: number, coord: TileCoord): string {
  const host = 1 + ((coord.x + coord.y) % 4);
  return `https://webst0${host}.is.autonavi.com/appmaptile?style=${style}&x=${coord.x}&y=${coord.y}&z=${coord.z}`;
}

export async function handleAmapNightTiles(
  request: Request,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const coord = parseTileCoord(url.searchParams);
  if (!coord) return new Response('bad tile coord', { status: 404 });

  try {
    const grab = async (style: number): Promise<Response | null> => {
      try {
        const response = await fetchImpl(layerUrl(style, coord), { signal: AbortSignal.timeout(8000) });
        return response.ok ? response : null;
      } catch {
        return null;
      }
    };
    const [base, overlay] = await Promise.all([grab(7), grab(8)]);
    if (!base) return new Response('upstream unavailable', { status: 502 });

    const canvas = new OffscreenCanvas(TILE, TILE);
    const context = canvas.getContext('2d');
    if (!context) return new Response('no 2d context', { status: 500 });

    context.drawImage(await createImageBitmap(await base.blob()), 0, 0);
    if (overlay) {
      context.drawImage(await createImageBitmap(await overlay.blob()), 0, 0);
    }

    const frame = context.getImageData(0, 0, TILE, TILE);
    darkenRgba(frame.data);
    context.putImageData(frame, 0, 0);

    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Response(blob, {
      headers: {
        'content-type': 'image/png',
        // 底图不会变：长缓存，换机器/换网都能立刻复用。
        'cache-control': 'public, max-age=604800, immutable',
        'access-control-allow-origin': '*',
      },
    });
  } catch {
    return new Response('night tile failed', { status: 502 });
  }
}

export const onRequestGet = (context: { request: Request }): Promise<Response> =>
  handleAmapNightTiles(context.request);
