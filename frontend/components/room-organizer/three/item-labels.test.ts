// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearItemLabels, renderItemLabels } from './item-labels';
import type { FurnitureItem } from '../lib/types';

/**
 * 3D 物件标签此前零覆盖，而它直接进成图与导出：密集降级、选中展开、截断、
 * 纹理缓存与清场释放任一处坏掉，用户只会在导出图里看到「标签没了 / 糊成一片 / 残影」，
 * 界面上没有任何报错。这里把生产行为逐条钉住。
 */

// item-labels.ts 里的像素→世界换算（24px 字 ≈ 0.225 m，对齐 2D 的 10px 物件标签）。
const M_PER_PX = 0.009375;
// 名字纹理高度 = 字号 24 + 上下留白 6×2；圆点纹理固定 16×16。
const NAME_CANVAS_HEIGHT = 36;
const DOT_CANVAS_SIZE = 16;
const NAME_PAD_PX = 6;
const MAX_TEXT_WIDTH_PX = 220;

interface StubContext {
  font: string;
  textAlign: string;
  textBaseline: string;
  lineJoin: string;
  strokeStyle: string;
  fillStyle: string;
  lineWidth: number;
  ops: string[];
  measureText(text: string): { width: number };
  beginPath(): void;
  arc(...args: number[]): void;
  fill(): void;
  stroke(): void;
  strokeText(text: string, x: number, y: number): void;
  fillText(text: string, x: number, y: number): void;
}

type StubCanvas = HTMLCanvasElement & { __ctx?: StubContext };

let charWidth = 10;
let contextMode: 'record' | 'null' = 'record';
const originalGetContext = HTMLCanvasElement.prototype.getContext;

function installCanvasStub(): void {
  HTMLCanvasElement.prototype.getContext = function getContextStub(this: StubCanvas, kind: string) {
    if (kind !== '2d' || contextMode === 'null') return null;
    if (this.__ctx) return this.__ctx as unknown as CanvasRenderingContext2D;
    const ctx: StubContext = {
      font: '',
      textAlign: '',
      textBaseline: '',
      lineJoin: '',
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 0,
      ops: [],
      measureText: (text: string) => ({ width: text.length * charWidth }),
      beginPath: () => ctx.ops.push('beginPath'),
      arc: (...args: number[]) => ctx.ops.push(`arc:${args.join(',')}`),
      fill: () => ctx.ops.push('fill'),
      stroke: () => ctx.ops.push('stroke'),
      strokeText: (text: string, x: number, y: number) => ctx.ops.push(`strokeText:${text}@${x},${y}`),
      fillText: (text: string, x: number, y: number) => ctx.ops.push(`fillText:${text}@${x},${y}`),
    };
    this.__ctx = ctx;
    return ctx as unknown as CanvasRenderingContext2D;
  } as typeof originalGetContext;
}

function makeItem(overrides: Partial<FurnitureItem> = {}): FurnitureItem {
  return {
    id: 'item-1',
    type: 'chair',
    name: 'Chair',
    width: 0.5,
    depth: 0.5,
    height: 0.9,
    color: '#888888',
    icon: 'chair',
    position: { x: 1, z: 2 },
    rotation: 0,
    ...overrides,
  };
}

function labelsOf(scene: THREE.Scene): THREE.Sprite[] {
  return scene.children.filter(child => child.userData.type === 'item-label') as THREE.Sprite[];
}

function canvasOf(sprite: THREE.Sprite): StubCanvas {
  return (sprite.material as THREE.SpriteMaterial).map!.image as StubCanvas;
}

function isNamed(sprite: THREE.Sprite): boolean {
  return Math.abs(sprite.scale.y - NAME_CANVAS_HEIGHT * M_PER_PX) < 1e-9;
}

beforeEach(() => {
  charWidth = 10;
  contextMode = 'record';
  installCanvasStub();
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
});

describe('renderItemLabels', () => {
  it('没有位置的物件不出标签，也不影响其余物件', () => {
    const scene = new THREE.Scene();
    const withoutPosition = makeItem({ id: 'b', name: 'skip-position-b' });
    delete withoutPosition.position;
    renderItemLabels(THREE, scene, [makeItem({ id: 'a', name: 'skip-position-a' }), withoutPosition], 0);
    const labels = labelsOf(scene);
    expect(labels).toHaveLength(1);
    expect(labels[0].userData.itemId).toBe('a');
  });

  it('标签带齐元数据：类型标记、物件 id、置顶渲染且不参与深度', () => {
    const scene = new THREE.Scene();
    renderItemLabels(THREE, scene, [makeItem({ id: 'meta-1', name: 'meta-label' })], 0);
    const [sprite] = labelsOf(scene);
    expect(sprite.userData.type).toBe('item-label');
    expect(sprite.userData.itemId).toBe('meta-1');
    expect(sprite.renderOrder).toBe(10);
    const material = sprite.material as THREE.SpriteMaterial;
    expect(material.transparent).toBe(true);
    expect(material.depthTest).toBe(false);
    expect(material.depthWrite).toBe(false);
  });

  it('名字标签贴在物件顶面之上 0.3 m，并叠加 yOffset', () => {
    const scene = new THREE.Scene();
    renderItemLabels(THREE, scene, [makeItem({ id: 'y-1', name: 'y-label', height: 0.75, position: { x: 3, z: -4 } })], 1.25);
    const [sprite] = labelsOf(scene);
    expect(sprite.position.x).toBe(3);
    expect(sprite.position.z).toBe(-4);
    expect(sprite.position.y).toBeCloseTo(1.25 + 0.75 + 0.3, 10);
  });

  it('8 件以内全部带名字', () => {
    const scene = new THREE.Scene();
    const items = Array.from({ length: 8 }, (_, index) =>
      makeItem({ id: `sparse-${index}`, name: `sparse-label-${index}` })
    );
    renderItemLabels(THREE, scene, items, 0);
    expect(labelsOf(scene)).toHaveLength(8);
    expect(labelsOf(scene).every(isNamed)).toBe(true);
  });

  it('超过 8 件降级成圆点，只有点阵纹理', () => {
    const scene = new THREE.Scene();
    const items = Array.from({ length: 9 }, (_, index) =>
      makeItem({ id: `dense-${index}`, name: `dense-label-${index}` })
    );
    renderItemLabels(THREE, scene, items, 0);
    const labels = labelsOf(scene);
    expect(labels).toHaveLength(9);
    expect(labels.some(isNamed)).toBe(false);
    expect(canvasOf(labels[0]).width).toBe(DOT_CANVAS_SIZE);
    expect(canvasOf(labels[0]).height).toBe(DOT_CANVAS_SIZE);
  });

  it('密集场景里 emphasis 选中的物件仍展开名字，其余保持圆点', () => {
    const scene = new THREE.Scene();
    const items = Array.from({ length: 12 }, (_, index) =>
      makeItem({ id: `emph-${index}`, name: `emph-label-${index}` })
    );
    renderItemLabels(THREE, scene, items, 0, { emphasis: new Set(['emph-3', 'emph-9']) });
    const labels = labelsOf(scene);
    const named = labels.filter(isNamed).map(sprite => sprite.userData.itemId as string);
    expect(named.sort()).toEqual(['emph-3', 'emph-9']);
  });

  it('圆点贴到物件顶面之上 0.15 m，尺寸按 16px 纹理换算', () => {
    const scene = new THREE.Scene();
    const items = Array.from({ length: 9 }, (_, index) =>
      makeItem({ id: `dot-${index}`, name: `dot-label-${index}`, height: 1.5 })
    );
    renderItemLabels(THREE, scene, items, 0.5);
    const [sprite] = labelsOf(scene);
    expect(sprite.position.y).toBeCloseTo(0.5 + 1.5 + 0.15, 10);
    expect(sprite.scale.x).toBeCloseTo(DOT_CANVAS_SIZE * M_PER_PX, 10);
    expect(sprite.scale.y).toBeCloseTo(DOT_CANVAS_SIZE * M_PER_PX, 10);
  });

  it('名字纹理按字宽收紧：短名字不留大片空白', () => {
    const scene = new THREE.Scene();
    renderItemLabels(THREE, scene, [makeItem({ id: 'short-1', name: 'short' })], 0);
    const [sprite] = labelsOf(scene);
    const canvas = canvasOf(sprite);
    expect(canvas.width).toBe(5 * charWidth + NAME_PAD_PX * 2);
    expect(canvas.height).toBe(NAME_CANVAS_HEIGHT);
    expect(sprite.scale.x).toBeCloseTo(canvas.width * M_PER_PX, 10);
    expect(sprite.scale.y).toBeCloseTo(NAME_CANVAS_HEIGHT * M_PER_PX, 10);
  });

  it('超长名字截断成省略号，且截断后不超 220px', () => {
    const scene = new THREE.Scene();
    const longName = 'x'.repeat(30);
    renderItemLabels(THREE, scene, [makeItem({ id: 'long-1', name: longName })], 0);
    const [sprite] = labelsOf(scene);
    const canvas = canvasOf(sprite);
    // 30 字 × 10px = 300px 超限 -> 收到 21 字 + 「…」= 22 字 × 10px = 220px。
    expect(canvas.width).toBe(MAX_TEXT_WIDTH_PX + NAME_PAD_PX * 2);
    const drawn = canvas.__ctx?.ops.filter(op => op.startsWith('fillText:')) ?? [];
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toContain('…');
    expect(drawn[0]).not.toContain(longName);
  });

  it('拿不到 2D 上下文时回退：不截断、按字数估宽，仍能出标签', () => {
    contextMode = 'null';
    const scene = new THREE.Scene();
    const longName = 'y'.repeat(30);
    renderItemLabels(THREE, scene, [makeItem({ id: 'noctx-1', name: longName })], 0);
    const [sprite] = labelsOf(scene);
    const canvas = canvasOf(sprite);
    // 回退估宽 = 字数 × 24 × 0.6 = 432px，加留白 12px。
    expect(canvas.width).toBe(30 * 24 * 0.6 + NAME_PAD_PX * 2);
    expect(canvas.height).toBe(NAME_CANVAS_HEIGHT);
    expect(canvas.__ctx).toBeUndefined();
  });

  it('纹理按导出需要设置：sRGB、线性过滤、不建 mipmap、已标脏', () => {
    const scene = new THREE.Scene();
    renderItemLabels(THREE, scene, [makeItem({ id: 'tex-1', name: 'tex-label' })], 0);
    const texture = (labelsOf(scene)[0].material as THREE.SpriteMaterial).map!;
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(texture.minFilter).toBe(THREE.LinearFilter);
    expect(texture.magFilter).toBe(THREE.LinearFilter);
    expect(texture.generateMipmaps).toBe(false);
    expect(texture.version).toBeGreaterThan(0);
  });

  it('同名标签共用同一张底图，但各自持有可独立释放的纹理', () => {
    const scene = new THREE.Scene();
    renderItemLabels(
      THREE,
      scene,
      [makeItem({ id: 'share-a', name: 'shared-name' }), makeItem({ id: 'share-b', name: 'shared-name' })],
      0
    );
    const [first, second] = labelsOf(scene);
    const firstMap = (first.material as THREE.SpriteMaterial).map!;
    const secondMap = (second.material as THREE.SpriteMaterial).map!;
    expect(firstMap).not.toBe(secondMap);
    expect(firstMap.image).toBe(secondMap.image);
    expect(firstMap.source).toBe(secondMap.source);
  });

  it('重渲染先清场：标签不累积，旧标签的材质与纹理被释放', () => {
    const scene = new THREE.Scene();
    renderItemLabels(
      THREE,
      scene,
      [makeItem({ id: 'r-1', name: 'rerender-a' }), makeItem({ id: 'r-2', name: 'rerender-b' })],
      0
    );
    const stale = labelsOf(scene);
    const materialDisposed = stale.map(() => vi.fn());
    const textureDisposed = stale.map(() => vi.fn());
    stale.forEach((sprite, index) => {
      const material = sprite.material as THREE.SpriteMaterial;
      material.addEventListener('dispose', materialDisposed[index]);
      material.map!.addEventListener('dispose', textureDisposed[index]);
    });

    renderItemLabels(THREE, scene, [makeItem({ id: 'r-3', name: 'rerender-c' })], 0);
    expect(labelsOf(scene)).toHaveLength(1);
    expect(labelsOf(scene)[0].userData.itemId).toBe('r-3');
    for (const spy of [...materialDisposed, ...textureDisposed]) expect(spy).toHaveBeenCalledTimes(1);
  });

  it('名字先描白边再填墨字：font、居中、线宽与 2D 标签同一套语言', () => {
    const scene = new THREE.Scene();
    renderItemLabels(THREE, scene, [makeItem({ id: 'draw-1', name: 'draw-label' })], 0);
    const canvas = canvasOf(labelsOf(scene)[0]);
    const ctx = canvas.__ctx!;
    expect(ctx.font).toBe('600 24px -apple-system, BlinkMacSystemFont, sans-serif');
    expect(ctx.textAlign).toBe('center');
    expect(ctx.textBaseline).toBe('middle');
    expect(ctx.lineJoin).toBe('round');
    expect(ctx.lineWidth).toBe(5);
    expect(ctx.strokeStyle).toBe('rgba(255, 255, 255, 0.9)');
    expect(ctx.fillStyle).toBe('#333');
    const strokeIndex = ctx.ops.findIndex(op => op.startsWith('strokeText:'));
    const fillIndex = ctx.ops.findIndex(op => op.startsWith('fillText:'));
    expect(strokeIndex).toBeGreaterThanOrEqual(0);
    expect(fillIndex).toBeGreaterThan(strokeIndex);
    expect(ctx.ops[fillIndex]).toBe(`fillText:draw-label@${canvas.width / 2},${canvas.height / 2}`);
  });

  it('圆点是墨色实心 + 白环，半径留 2px 边', () => {
    const scene = new THREE.Scene();
    const items = Array.from({ length: 9 }, (_, index) =>
      makeItem({ id: `dotdraw-${index}`, name: `dotdraw-label-${index}` })
    );
    renderItemLabels(THREE, scene, items, 0);
    const ctx = canvasOf(labelsOf(scene)[0]).__ctx!;
    expect(ctx.ops).toContain(`arc:8,8,${DOT_CANVAS_SIZE / 2 - 2},0,${Math.PI * 2}`);
    expect(ctx.fillStyle).toBe('#333');
    expect(ctx.strokeStyle).toBe('rgba(255, 255, 255, 0.9)');
    expect(ctx.lineWidth).toBe(2);
    expect(ctx.ops.indexOf('fill')).toBeLessThan(ctx.ops.indexOf('stroke'));
  });
});

describe('clearItemLabels', () => {
  it('只清标签，不动场景里别的物体', () => {
    const scene = new THREE.Scene();
    const keepMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    const otherTag = new THREE.Group();
    otherTag.userData.type = 'not-a-label';
    scene.add(keepMesh, otherTag);
    renderItemLabels(THREE, scene, [makeItem({ id: 'clear-1', name: 'clear-label' })], 0);
    expect(labelsOf(scene)).toHaveLength(1);

    clearItemLabels(scene);
    expect(labelsOf(scene)).toHaveLength(0);
    expect(scene.children).toContain(keepMesh);
    expect(scene.children).toContain(otherTag);
  });

  it('空场景与重复清场都不抛错', () => {
    const scene = new THREE.Scene();
    expect(() => clearItemLabels(scene)).not.toThrow();
    renderItemLabels(THREE, scene, [makeItem({ id: 'clear-2', name: 'clear-label-2' })], 0);
    clearItemLabels(scene);
    expect(() => clearItemLabels(scene)).not.toThrow();
    expect(labelsOf(scene)).toHaveLength(0);
  });
});
