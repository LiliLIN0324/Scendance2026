/**
 * 2026-12-02 线 A（视觉辅助选址）：把当前贴地底图转成可随本轮 Agent 请求送出的快照。
 *
 * 背景：A1 多模态通道已落，但贴地底图正源 `plan.ground.image` 要么是同源代理地址、
 * 要么是 data URL；预算闸只认 `data:image/`，代理地址被跳过，模型因此看不到场地底图。
 *
 * 口径：
 * - 只读图，不碰渲染/导出链，也不重拉瓦片；离屏 canvas 只用于把图压成 jpeg。
 * - 没有可用底图 / SVG 占位 / 境外高德灰图 → null（不带图，请求与加图前一致）。
 * - 已是 png/jpeg data URL → 原样返回；webp data URL、同源或 http(s) 地址 → 离屏解码后压缩成 jpeg。
 * - 跨域瓦片未返 CORS 头导致 canvas 被污染时，toDataURL 抛错，这里回落 null，不硬送。
 */

import { isOverseasAmapStaticUrl, isPlaceholderSatellite } from './amap-venue';
import type { ResolvedGround } from './plan-ground';

/** 快照边长上限：512 px 够模型辨认湖/球场/建筑/空地，再大只是把请求体撑大。 */
const GROUND_VISION_MAX_EDGE = 512;
const GROUND_VISION_JPEG_QUALITY = 0.8;
const IMAGE_LOAD_TIMEOUT_MS = 9000;

function usableUrl(url: string | undefined | null): url is string {
  if (!url || !url.trim()) return false;
  if (isPlaceholderSatellite(url)) return false;
  if (isOverseasAmapStaticUrl(url)) return false;
  if (url.startsWith('data:image/svg')) return false;
  return true;
}

function directDataUrl(url: string): string | null {
  // 后端图像 schema 只收 png/jpeg；webp 不在此直出，交给栅格化分支解码压 jpeg。
  return /^data:image\/(png|jpeg);base64,/i.test(url) ? url : null;
}

function resolvableRemoteUrl(url: string): boolean {
  // webp data URL 与 http(s)/同源代理地址同走离屏解码；同源 data URL 不会污染画布。
  return /^https?:\/\//i.test(url) || url.startsWith('/') || /^data:image\/webp/i.test(url);
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    let settled = false;
    const done = (image: HTMLImageElement | null): void => {
      if (settled) return;
      settled = true;
      resolve(image);
    };
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    const timer = setTimeout(() => done(null), IMAGE_LOAD_TIMEOUT_MS);
    image.onload = () => { clearTimeout(timer); done(image); };
    image.onerror = () => { clearTimeout(timer); done(null); };
    image.src = url;
  });
}

async function rasterizeToDataUrl(url: string): Promise<string | null> {
  const image = await loadImage(url);
  if (!image || image.naturalWidth === 0 || image.naturalHeight === 0) return null;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  let canvas: HTMLCanvasElement;
  try {
    canvas = document.createElement('canvas');
  } catch {
    return null;
  }
  const scale = Math.min(1, GROUND_VISION_MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', GROUND_VISION_JPEG_QUALITY);
  } catch {
    // 跨域资源污染画布：读不出像素就不带图，不编造一张空图。
    return null;
  }
}

/**
 * 取一张可随本轮请求送出的底图 data URL；取不到返回 null。
 * 调用方再过 `visionImagesWithinBudget` 做体积闸；这里不决定张数。
 */
export async function groundVisionDataUrl(ground: ResolvedGround | null | undefined): Promise<string | null> {
  const url = ground?.image;
  if (!usableUrl(url)) return null;
  const direct = directDataUrl(url);
  if (direct) return direct;
  if (!resolvableRemoteUrl(url)) return null;
  return rasterizeToDataUrl(url);
}
