/**
 * 「场地范围」卡的轮廓缩略（纯函数，2026-12-01）。
 *
 * 背景：用户要的是「看见这块地」，不是一枚红色小方块。卡面只有 60×44，
 * 这里把米制多边形等比装进去（留内边距、居中、不拉伸），返回 SVG 用的
 * `points` 与每个顶点的像素坐标——面板只负责画，不做几何。
 *
 * 边界：不足 3 点（还没圈地）或退化（宽或高为 0）返回 null，由调用方画虚线空态。
 */

export type ThumbPoint = { x: number; y: number };

export type BoundaryThumb = {
  /** `"x,y x,y …"`，直接给 `<polygon points>`。 */
  points: string;
  /** 顶点像素坐标（与 points 同序），给顶点小圆点。 */
  vertices: ThumbPoint[];
};

export function boundaryThumb(
  ring: readonly ThumbPoint[],
  width = 60,
  height = 44,
  pad = 4,
): BoundaryThumb | null {
  if (ring.length < 3) return null;
  const xs = ring.map(p => p.x);
  const ys = ring.map(p => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  if (!(spanX > 0) || !(spanY > 0)) return null;
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  const vertices = ring.map(p => ({
    x: Number((offsetX + (p.x - minX) * scale).toFixed(2)),
    y: Number((offsetY + (p.y - minY) * scale).toFixed(2)),
  }));
  return { points: vertices.map(v => `${v.x},${v.y}`).join(' '), vertices };
}