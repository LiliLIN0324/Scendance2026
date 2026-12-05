/**
 * 底图「滤色档」：白模与夜间都用高德街道那一张瓦片，差别只在绘制时过一道 CSS 滤色。
 *
 * 为什么这么绕：高德没有这两档栅格瓦片（style 5 是 404、style 9 是带薰衣草楼块的浅色图，
 * 都不是参考站那种白模）；`amap://styles/light|dark` 只存在于它的 JS API 画布里，拿不出来。
 * 而服务端代拉高德在 Cloudflare 边缘走不通（实测每个瓦片 8s 超时后 502，连既有的
 * `/api/amap-static` 也是 502）。所以唯一的做法是：浏览器直接取街道瓦片，在本地给它上色。
 *
 * 档位靠瓦片 URL 的 `#tone=` 片段带过来：片段不会发给上游，但会跟着 URL 进缓存键，
 * 于是「同一张图、两种滤色」在缓存里互不串味，绘制层也不必知道当前是哪个图源。
 */

export type BasemapTone = 'white' | 'night';

/** 哪些图源要上色。 */
export function basemapTone(source: string): BasemapTone | null {
  if (source === 'amap-blank') return 'white';
  if (source === 'amap-night') return 'night';
  return null;
}

/** 档位对应的 CSS filter；undefined 表示原样画。 */
export function toneFilter(tone: BasemapTone | null): string | undefined {
  switch (tone) {
    // 白模：去色 + 提亮 + 压对比 → 白底、浅灰楼块、深灰字。
    case 'white':
      return 'grayscale(1) brightness(1.16) contrast(0.86)';
    // 夜间：去色 + 反相 → 深底、白字。亮度抬到 1.25、对比压到 0.78：
    // 反相后路面是黑的、底色也接近黑，压对比才把路面从底色里「抬」出来。
    case 'night':
      return 'grayscale(1) invert(1) brightness(1.25) contrast(0.78)';
    default:
      return undefined;
  }
}

/** 图源 → CSS filter。 */
export function basemapToneFilter(source: string): string | undefined {
  return toneFilter(basemapTone(source));
}

/** 瓦片 URL 的 `#tone=` → CSS filter（绘制层用它，不必知道当前图源）。 */
export function tileToneFilter(url: string): string | undefined {
  const at = url.indexOf('#tone=');
  if (at < 0) return undefined;
  const tone = url.slice(at + '#tone='.length).split('&')[0];
  if (tone === 'white' || tone === 'night') return toneFilter(tone);
  return undefined;
}
