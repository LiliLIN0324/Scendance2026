import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { footprintEdges } from './footprint-outline';

/**
 * 俯视足迹轮廓：圆桌要走圆柱边线（顶视图是圆），其余一律走碰撞盒。
 * 判形不靠调用方传参，靠 isRoundTable 的 tableShape / 名称 / 方宽深兜底，
 * 所以这里的用例按三种判形来源各钉一条。
 */
function sizeOf(geometry: THREE.BufferGeometry) {
  geometry.computeBoundingBox();
  const size = new THREE.Vector3();
  geometry.boundingBox!.getSize(size);
  return { x: size.x, y: size.y, z: size.z };
}

describe('footprintEdges · 圆桌走圆柱边线', () => {
  it('tableShape=round 时轮廓宽深等于直径，高度沿用传入值', () => {
    const edges = footprintEdges(THREE, { tableShape: 'round', name: '桌子', width: 1.2, depth: 1.2 }, 1.2, 0.75, 1.2);
    const size = sizeOf(edges);
    expect(size.x).toBeCloseTo(1.2, 3);
    expect(size.z).toBeCloseTo(1.2, 3);
    expect(size.y).toBeCloseTo(0.75, 3);
    edges.dispose();
  });

  it('宽深不等时半径取较小边，不外扩成矩形', () => {
    const edges = footprintEdges(THREE, { tableShape: 'round', name: '圆桌', width: 1.2, depth: 2 }, 1.2, 0.75, 2);
    const size = sizeOf(edges);
    expect(size.x).toBeCloseTo(1.2, 3);
    expect(size.z).toBeCloseTo(1.2, 3);
    edges.dispose();
  });

  it('老数据没有 tableShape、名为圆桌且宽深相等，仍判圆桌', () => {
    const edges = footprintEdges(THREE, { name: '圆桌', width: 1.5, depth: 1.5 }, 1.5, 0.75, 1.5);
    const size = sizeOf(edges);
    expect(size.x).toBeCloseTo(1.5, 3);
    expect(size.z).toBeCloseTo(1.5, 3);
    edges.dispose();
  });
});

describe('footprintEdges · 其余走碰撞盒', () => {
  it('长条桌（名为圆桌但宽深不等）保留矩形足迹', () => {
    const edges = footprintEdges(THREE, { name: '圆桌', width: 1.5, depth: 3 }, 1.5, 0.75, 3);
    const size = sizeOf(edges);
    expect(size.x).toBeCloseTo(1.5, 3);
    expect(size.z).toBeCloseTo(3, 3);
    expect(size.y).toBeCloseTo(0.75, 3);
    edges.dispose();
  });

  it('显式 tableShape=rect 优先于名称，即使名为圆桌也不画圆', () => {
    const edges = footprintEdges(THREE, { tableShape: 'rect', name: '圆桌', width: 2, depth: 2 }, 2, 1, 2);
    const size = sizeOf(edges);
    expect(size.x).toBeCloseTo(2, 3);
    expect(size.z).toBeCloseTo(2, 3);
    edges.dispose();
  });

  it('无形状标记的普通物件直接按宽高深出盒', () => {
    const edges = footprintEdges(THREE, { name: '讲台', width: 3, depth: 0.2 }, 3, 2.4, 0.2);
    const size = sizeOf(edges);
    expect(size.x).toBeCloseTo(3, 3);
    expect(size.y).toBeCloseTo(2.4, 3);
    expect(size.z).toBeCloseTo(0.2, 3);
    edges.dispose();
  });
});
