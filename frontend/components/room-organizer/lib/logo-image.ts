/**
 * 报价单标志的本地压缩（2026-11-29）。
 *
 * 标志不走文件存储：FileReader 转成 base64 data URL 直接写进 studio_settings / plan.quote，
 * 后端与 jsonb 的硬上限都是 80,000 字符（settings_scopes.sql:107、plan-editor.ts:132）。
 * 此前前端按「文件 ≤ 60KB」拦——60,000 字节 base64 后正好 80,000 字符，加上前缀 22 字符
 * 反而越过上限；而用户手里多是设计稿原图，界面只丢一句「小于 60KB」，没人知道下一步。
 *
 * 改为按显示尺寸收：标志在报价单里最大 48×180 px（quote-document.ts:118），
 * 收到 480 的框内够 4 倍屏，体积通常落在 15–40KB，限制对用户不再可见。
 */

/** 压缩后的最长边。48px 显示位 × 4 倍屏 = 192，480 留足余量。 */
export const LOGO_SOURCE_BOX = 480;

/** 落库硬上限：整个 data URL 的字符数，含 `data:image/webp;base64,` 前缀。 */
export const LOGO_URL_MAX = 80_000;

/** 按最长边收进 LOGO_SOURCE_BOX，不放大、不裁边；尺寸不可用时返回 0 让调用方判失败。 */
export function logoTargetSize(width: number, height: number): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  const longest = Math.max(width, height);
  if (longest <= LOGO_SOURCE_BOX) return { width: Math.round(width), height: Math.round(height) };
  const scale = LOGO_SOURCE_BOX / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('logo-decode-failed'));
    image.src = url;
  });
}

/**
 * 读进文件并返回可直接落库的 data URL；编码不出来回 null，由调用方给一句提示。
 * 这里不抛错：调用点在 onChange 里，抛出去会变成未处理的 rejection。
 */
export async function compressedLogoUrl(file: File): Promise<string | null> {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const target = logoTargetSize(image.naturalWidth || image.width, image.naturalHeight || image.height);
    if (!target.width || !target.height) return null;
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, target.width, target.height);
    // 优先 webp：带透明底的标志也能压得动；浏览器编不出来再退回 png。
    for (const type of ['image/webp', 'image/png'] as const) {
      const url = canvas.toDataURL(type, 0.9);
      if (url.startsWith(`data:${type};`) && url.length <= LOGO_URL_MAX) return url;
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
