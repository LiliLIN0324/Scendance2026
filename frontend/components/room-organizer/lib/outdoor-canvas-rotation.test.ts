import { describe, expect, it } from 'vitest';
import { axisToScreen, screenToAxis } from './outdoor-canvas-rotation';

const viewport = { canvasW: 400, canvasH: 300, bearing: Math.PI / 2 };

describe('outdoor-canvas-rotation 屏幕旋转变换', () => {
  it('bearing 缺省为 0 时恒等返回原坐标', () => {
    const px = { x: 120, y: 80 };
    expect(axisToScreen(px, { canvasW: 400, canvasH: 300 })).toEqual(px);
    expect(screenToAxis(px, { canvasW: 400, canvasH: 300 })).toEqual(px);
  });

  it('画布中心任意角度都不移动', () => {
    const center = { x: 200, y: 150 };
    expect(axisToScreen(center, viewport)).toEqual(center);
    expect(screenToAxis(center, viewport)).toEqual(center);
  });

  it('90° 正变换：中心正上方的点绕中心转到正左方', () => {
    const above = { x: 200, y: 50 };
    const rotated = axisToScreen(above, viewport);
    expect(rotated.x).toBeCloseTo(100, 10);
    expect(rotated.y).toBeCloseTo(150, 10);
  });

  it('逆变换把正左方的点还原回正上方', () => {
    const left = { x: 100, y: 150 };
    expect(screenToAxis(left, viewport).x).toBeCloseTo(200, 10);
    expect(screenToAxis(left, viewport).y).toBeCloseTo(50, 10);
  });

  it('正逆往返数值回环：screenToAxis(axisToScreen(p)) 回到 p', () => {
    for (const px of [{ x: 60, y: 40 }, { x: 330, y: 260 }, { x: 200, y: 150 }]) {
      const back = screenToAxis(axisToScreen(px, viewport), viewport);
      expect(back.x).toBeCloseTo(px.x, 10);
      expect(back.y).toBeCloseTo(px.y, 10);
    }
  });
});
