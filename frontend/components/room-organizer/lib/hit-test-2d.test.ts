import { describe, expect, it } from 'vitest';
import { makeItem, makeUnplacedItem } from './__testfixtures__/fixtures';
import { hitTest2DItems } from './hit-test-2d';

describe('hit-test-2d 2D 命中判定', () => {
  it('点在 footprint 内命中，界外返回 null（轴对齐）', () => {
    const sofa = makeItem({ id: 'sofa', type: 'table', width: 2, depth: 2, height: 0.8 });
    expect(hitTest2DItems([sofa], 0, 0)?.id).toBe('sofa');
    expect(hitTest2DItems([sofa], 1.4, 0)).toBeNull();
  });

  it('90° 旋转后宽深轴互换：点沿旋转轴方向按对应半幅判定', () => {
    // width 2（宽）/ depth 1（深），rotation π/2：宽轴转到世界 -z，深轴转到世界 +x。
    const box = makeItem({ id: 'box', type: 'table', width: 2, depth: 1, height: 0.8, rotation: Math.PI / 2 });
    // 世界 z=0.8 落在旋转后的宽轴上（半幅 1）→ 命中。
    expect(hitTest2DItems([box], 0, 0.8)?.id).toBe('box');
    // 世界 x=0.8 落在旋转后的深轴上（半幅 0.5）→ 超出，不命中。
    expect(hitTest2DItems([box], 0.8, 0)).toBeNull();
  });

  it('同层重叠时取后绘制（数组靠后）的那件', () => {
    const first = makeItem({ id: 'first', type: 'chair', width: 1, depth: 1, height: 0.8 });
    const second = makeItem({ id: 'second', type: 'chair', width: 1, depth: 1, height: 0.8 });
    expect(hitTest2DItems([first, second], 0, 0)?.id).toBe('second');
  });

  it('slop 边距只放宽挂墙/小件；大件仍守精确 footprint', () => {
    // 大件：min 边 0.9 m > 0.3，非挂墙 → margin = 0，slop 不生效。
    const big = makeItem({ id: 'big', type: 'table', width: 1.6, depth: 0.9, height: 0.8 });
    expect(hitTest2DItems([big], 0, 0.48, 0.05)).toBeNull();
    // 挂墙相机：isWallMounted 命中且短边 0.12 < 0.3 → 放宽 slop 后边缘外 0.03 仍命中。
    const cam = makeItem({ id: 'cam', type: 'security-camera', width: 0.3, depth: 0.12, height: 0.2 });
    expect(hitTest2DItems([cam], 0, 0.08, 0.05)?.id).toBe('cam');
  });

  it('未摆放（无 position）的物件被跳过', () => {
    expect(hitTest2DItems([makeUnplacedItem({ id: 'loose' })], 0, 0)).toBeNull();
  });
});
