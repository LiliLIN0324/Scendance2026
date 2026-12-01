import { describe, expect, it } from 'vitest';
import { boundaryThumb } from './plan-boundary-thumb';

const square = [
  { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
];

describe('场地范围卡的轮廓缩略', () => {
  it('不足 3 点画不出轮廓，交给空态', () => {
    expect(boundaryThumb([])).toBeNull();
    expect(boundaryThumb([{ x: 0, y: 0 }, { x: 4, y: 0 }])).toBeNull();
  });

  it('退化图形（宽或高为 0）也返回 null，不画一条线冒充场地', () => {
    expect(boundaryThumb([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }])).toBeNull();
    expect(boundaryThumb([{ x: 3, y: 0 }, { x: 3, y: 9 }, { x: 3, y: 18 }])).toBeNull();
  });

  it('每个点都落在 60×44 之内，且首尾闭合由 polygon 负责（点数不变）', () => {
    const thumb = boundaryThumb(square)!;
    expect(thumb.vertices).toHaveLength(4);
    for (const v of thumb.vertices) {
      expect(v.x).toBeGreaterThanOrEqual(0);
      expect(v.x).toBeLessThanOrEqual(60);
      expect(v.y).toBeGreaterThanOrEqual(0);
      expect(v.y).toBeLessThanOrEqual(44);
    }
    expect(thumb.points.split(' ')).toHaveLength(4);
  });

  it('等比：正方形仍画成正方形，居中而不是贴左上角', () => {
    const thumb = boundaryThumb(square)!;
    const [a, b, c, d] = thumb.vertices as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
    expect(Math.abs((b.x - a.x) - (d.y - a.y))).toBeLessThanOrEqual(0.01);
    // 36×36 居中：左右各留 12，上下各留 4。
    expect(a.x).toBeCloseTo(12, 1);
    expect(a.y).toBeCloseTo(4, 1);
    expect(c.x).toBeCloseTo(48, 1);
    expect(c.y).toBeCloseTo(40, 1);
  });

  it('细长场地按长边装，短边留白而不是被拉宽', () => {
    const thumb = boundaryThumb([
      { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 10 }, { x: 0, y: 10 },
    ])!;
    const xs = thumb.vertices.map(v => v.x);
    const ys = thumb.vertices.map(v => v.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(52, 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(5.2, 1);
  });
});