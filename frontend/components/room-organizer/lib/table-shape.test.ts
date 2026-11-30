import { describe, expect, it } from 'vitest';
import { isRoundTable, roundTableDiameter } from './table-shape';

describe('table-shape 圆桌判定', () => {
  it('显式 tableShape=round 判定为圆桌；rect 优先于旧名兜底', () => {
    expect(isRoundTable({ tableShape: 'round' })).toBe(true);
    // rect 是显式方桌，即便旧名带「圆桌」也不回退到圆桌判定。
    expect(isRoundTable({ tableShape: 'rect', name: '圆桌' })).toBe(false);
  });

  it('旧件无 shape 旗标：名「圆桌」且宽深近方（差 ≤ 0.02）才兜底为圆桌', () => {
    expect(isRoundTable({ name: '圆桌', width: 1.8, depth: 1.8 })).toBe(true);
    expect(isRoundTable({ name: '圆桌', width: 1.8, depth: 1.81 })).toBe(true);
    // 宽深拉开超过容差 → 是矩形长桌，不是圆桌。
    expect(isRoundTable({ name: '圆桌', width: 2.0, depth: 1.8 })).toBe(false);
    expect(isRoundTable({ name: '圆桌', width: 1.8, depth: 1.83 })).toBe(false);
  });

  it('旧件非圆桌名、或缺宽/深，不兜底为圆桌', () => {
    expect(isRoundTable({ name: '方桌', width: 1.8, depth: 1.8 })).toBe(false);
    expect(isRoundTable({ name: '圆桌', width: 1.8 })).toBe(false);
    expect(isRoundTable({ name: '圆桌', depth: 1.8 })).toBe(false);
    expect(isRoundTable({})).toBe(false);
  });

  it('roundTableDiameter 取桌面短边作为圆形直径', () => {
    expect(roundTableDiameter({ width: 1.8, depth: 2.0 })).toBe(1.8);
    expect(roundTableDiameter({ width: 1.8, depth: 1.8 })).toBe(1.8);
  });
});
