/**
 * 2026-12-01 A1（看图进工具循环）：本轮图片的预算闸。
 *
 * 为什么单独一份：需求提取和 Agent 工具循环共用同一条预算口径，
 * 两边各写一遍迟早一边松一边紧——松的那边会把整条请求撑爆，紧的那边会静默少送图。
 * 只送预算内的图；超出的张数由调用方如实说明，不静默丢弃。
 */
export const VISION_PAYLOAD_BUDGET = 3_900_000;

export function visionImagesWithinBudget(urls: string[]): { images: string[]; skipped: number } {
  const images: string[] = [];
  let total = 0;
  let skipped = 0;
  for (const url of urls) {
    if (!url.startsWith("data:image/")) continue;
    if (total + url.length > VISION_PAYLOAD_BUDGET) {
      skipped++;
      continue;
    }
    total += url.length;
    images.push(url);
  }
  return { images, skipped };
}
