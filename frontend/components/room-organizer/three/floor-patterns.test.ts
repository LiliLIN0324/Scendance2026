// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFloorMaterial, FLOOR_PATTERN_LABELS } from './floor-patterns';
import { getMaxAnisotropy, setMaxAnisotropy } from './texture-settings';
import type { FloorPattern } from '../lib/types';

/**
 * 地面样式此前零覆盖。它决定用户看到的整片地面：木纹要逐通道算每块板的明暗，
 * 拿不到 2D 上下文要退回纯色，颜色写法算不出明暗时更不能把 `rgb(NaN, …)`
 * 交给 canvas——非法 fillStyle 会被浏览器忽略，木板会接着用上一条填充色
 * （接缝的 35% 黑）整块涂黑，地面直接出现黑条。
 */

interface StubGradient {
  addColorStop(offset: number, color: string): void;
}

class StubContext {
  ops: string[] = [];
  fillStyles: string[] = [];
  strokeStyles: string[] = [];
  lineWidth = 0;
  _fill = '';
  _stroke = '';

  get fillStyle(): string {
    return this._fill;
  }

  set fillStyle(value: string) {
    this._fill = value;
    this.fillStyles.push(typeof value === 'string' ? value : 'gradient');
  }

  get strokeStyle(): string {
    return this._stroke;
  }

  set strokeStyle(value: string) {
    this._stroke = value;
    this.strokeStyles.push(typeof value === 'string' ? value : 'gradient');
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    this.ops.push(`fillRect:${x},${y},${width},${height}`);
  }

  beginPath(): void {
    this.ops.push('beginPath');
  }

  moveTo(x: number, y: number): void {
    this.ops.push(`moveTo:${x},${y}`);
  }

  lineTo(x: number, y: number): void {
    this.ops.push(`lineTo:${x},${y}`);
  }

  bezierCurveTo(...args: number[]): void {
    this.ops.push(`bezierCurveTo:${args.join(',')}`);
  }

  arc(...args: number[]): void {
    this.ops.push(`arc:${args.join(',')}`);
  }

  fill(): void {
    this.ops.push('fill');
  }

  stroke(): void {
    this.ops.push('stroke');
  }

  createRadialGradient(...args: number[]): StubGradient {
    this.ops.push(`createRadialGradient:${args.join(',')}`);
    return {
      addColorStop: (offset: number, color: string) => {
        this.ops.push(`addColorStop:${offset},${color}`);
      },
    };
  }
}

type StubCanvas = HTMLCanvasElement & { __ctx?: StubContext };

let contextMode: 'record' | 'null' = 'record';
const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalAnisotropy = getMaxAnisotropy();

function installCanvasStub(): void {
  HTMLCanvasElement.prototype.getContext = function getContextStub(this: StubCanvas, kind: string) {
    if (kind !== '2d' || contextMode === 'null') return null;
    if (!this.__ctx) this.__ctx = new StubContext();
    return this.__ctx as unknown as CanvasRenderingContext2D;
  } as typeof originalGetContext;
}

function canvasOf(material: THREE.MeshStandardMaterial): StubCanvas {
  return material.map!.image as StubCanvas;
}

function build(pattern: FloorPattern, color: string, roomWidth = 8, roomDepth = 6): THREE.MeshStandardMaterial {
  return buildFloorMaterial(THREE, { pattern, color, roomWidth, roomDepth });
}

const ALL_PATTERNS: readonly FloorPattern[] = ['solid', 'wood', 'tile', 'carpet', 'concrete'];
const TEXTURED: readonly Exclude<FloorPattern, 'solid'>[] = ['wood', 'tile', 'carpet', 'concrete'];
const REPEAT_PER_METER: Record<Exclude<FloorPattern, 'solid'>, number> = {
  wood: 0.55,
  tile: 1,
  carpet: 2,
  concrete: 0.4,
};
/** 每种样式一个专属的 6 位十六进制底色（样式名本身不是十六进制，不能拼进颜色）。 */
const PATTERN_COLOR: Record<Exclude<FloorPattern, 'solid'>, string> = {
  wood: '#a1b2c3',
  tile: '#b1c2d3',
  carpet: '#c1d2e3',
  concrete: '#d1e2f3',
};

beforeEach(() => {
  contextMode = 'record';
  installCanvasStub();
  setMaxAnisotropy(8);
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  setMaxAnisotropy(originalAnisotropy);
});

describe('FLOOR_PATTERN_LABELS', () => {
  it('每种地面样式都有可读名字，没有多余键', () => {
    expect(Object.keys(FLOOR_PATTERN_LABELS).sort()).toEqual([...ALL_PATTERNS].sort());
    for (const pattern of ALL_PATTERNS) {
      expect(FLOOR_PATTERN_LABELS[pattern].length).toBeGreaterThan(0);
    }
  });
});

describe('buildFloorMaterial 纯色路径', () => {
  it('solid 不带贴图，粗糙度 0.8 / 金属度 0.2', () => {
    const material = build('solid', '#c9a57d');
    expect(material.map).toBeNull();
    expect(material.roughness).toBe(0.8);
    expect(material.metalness).toBe(0.2);
    expect(material.color.getHexString()).toBe('c9a57d');
  });

  it('未知样式（老数据）退回纯色而不是抛错', () => {
    const material = build('marble' as FloorPattern, '#c9a57d');
    expect(material.map).toBeNull();
    expect(material.roughness).toBe(0.8);
    expect(material.color.getHexString()).toBe('c9a57d');
  });

  it('拿不到 2D 上下文时退回纯色，不抛错也不画坏纹理', () => {
    contextMode = 'null';
    const material = build('wood', '#c9a57d');
    expect(material.map).toBeNull();
    expect(material.roughness).toBe(0.8);
    expect(material.color.getHexString()).toBe('c9a57d');
  });
});

describe('buildFloorMaterial 颜色写法', () => {
  it('6 位十六进制照旧逐通道算明暗', () => {
    const material = build('wood', '#c9a57d');
    const ctx = canvasOf(material).__ctx!;
    expect(ctx.fillStyles[0]).toBe('#c9a57d');
    expect(ctx.fillStyles.some(style => style.startsWith('rgb('))).toBe(true);
  });

  it('3 位缩写先展开成 6 位，木纹照常出明暗', () => {
    const material = build('wood', '#abc');
    const ctx = canvasOf(material).__ctx!;
    expect(ctx.fillStyles[0]).toBe('#aabbcc');
    expect(ctx.fillStyles.filter(style => style.startsWith('rgb(')).length).toBeGreaterThan(0);
  });

  it('3 位缩写与等价 6 位写法共用同一张底图（展开后再进缓存键）', () => {
    const short = build('wood', '#bcd');
    const long = build('wood', '#bbccdd');
    expect(short.map!.image).toBe(long.map!.image);
  });

  it('任何写法都不会把 NaN 交给 canvas', () => {
    for (const color of ['#c9a57d', '#abc', '#ABC', '#123456']) {
      const ctx = canvasOf(build('wood', color)).__ctx!;
      for (const style of [...ctx.fillStyles, ...ctx.strokeStyles]) {
        expect(style).not.toContain('NaN');
      }
    }
  });

  it('算不出明暗的写法（空串 / rgb() / 颜色名）退回纯色，且不创建画布', () => {
    for (const color of ['', 'red', 'rgb(1,2,3)', '#12', '#12345', 'not-a-color']) {
      const created = vi.spyOn(document, 'createElement');
      const material = build('wood', color);
      expect(material.map, color).toBeNull();
      expect(material.roughness, color).toBe(0.8);
      expect(created.mock.calls.filter(call => call[0] === 'canvas'), color).toHaveLength(0);
      created.mockRestore();
    }
  });
});

describe('buildFloorMaterial 贴图路径', () => {
  it('四种带纹理的样式都出 256×256 贴图，瓷砖更光滑', () => {
    for (const pattern of TEXTURED) {
      const material = build(pattern, PATTERN_COLOR[pattern]);
      expect(material.map, pattern).not.toBeNull();
      const image = material.map!.image as { width: number; height: number };
      expect(image.width, pattern).toBe(256);
      expect(image.height, pattern).toBe(256);
      expect(material.metalness, pattern).toBe(0.1);
      expect(material.roughness, pattern).toBe(pattern === 'tile' ? 0.5 : 0.85);
    }
  });

  it('贴图按平铺需要设置：双向 Repeat、sRGB、各向异性取渲染器上限', () => {
    const material = build('tile', '#101010');
    const texture = material.map!;
    expect(texture.wrapS).toBe(THREE.RepeatWrapping);
    expect(texture.wrapT).toBe(THREE.RepeatWrapping);
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(texture.anisotropy).toBe(8);
  });

  it('repeat 按房间尺寸 × 每米重复次数落在克隆上', () => {
    for (const pattern of TEXTURED) {
      const material = build(pattern, PATTERN_COLOR[pattern], 10, 4);
      expect(material.map!.repeat.x, pattern).toBeCloseTo(10 * REPEAT_PER_METER[pattern], 10);
      expect(material.map!.repeat.y, pattern).toBeCloseTo(4 * REPEAT_PER_METER[pattern], 10);
    }
  });

  it('同色同样式共用底图与 Source，但各自的 repeat 互不影响', () => {
    const first = build('wood', '#445566', 10, 4);
    const second = build('wood', '#445566', 2, 8);
    expect(first.map).not.toBe(second.map);
    expect(first.map!.image).toBe(second.map!.image);
    expect(first.map!.source).toBe(second.map!.source);
    expect(first.map!.repeat.x).toBeCloseTo(10 * 0.55, 10);
    expect(second.map!.repeat.x).toBeCloseTo(2 * 0.55, 10);
  });

  it('命中缓存时不再重画（地毯每张要画 1200 个斑点）', () => {
    const first = build('carpet', '#778899');
    const opsAfterFirst = canvasOf(first).__ctx!.ops.length;
    const second = build('carpet', '#778899');
    expect(canvasOf(second).__ctx!.ops.length).toBe(opsAfterFirst);
  });
});

describe('地面纹理的绘制口径', () => {
  it('木纹：5 块板、每块先铺色再压接缝阴影', () => {
    const ctx = canvasOf(build('wood', '#c9a57d')).__ctx!;
    const plankFills = ctx.ops.filter(op => op.startsWith('fillRect:0,'));
    // 底色 1 + 每块板 1 + 每块板接缝 1。
    expect(plankFills).toHaveLength(1 + 5 * 2);
    const shades = ctx.fillStyles.filter(style => style.startsWith('rgb('));
    expect(shades).toHaveLength(5);
    expect(new Set(shades).size).toBe(5);
    expect(ctx.fillStyles).toContain('rgba(0,0,0,0.35)');
  });

  it('瓷砖：4×4 格，画满 5 条竖线 + 5 条横线', () => {
    const ctx = canvasOf(build('tile', '#e8e8e8')).__ctx!;
    expect(ctx.ops.filter(op => op === 'stroke')).toHaveLength(10);
    expect(ctx.strokeStyles).toEqual(['rgba(0,0,0,0.35)']);
  });

  it('地毯：1200 个纤维斑点', () => {
    const ctx = canvasOf(build('carpet', '#556677')).__ctx!;
    expect(ctx.ops.filter(op => op.startsWith('fillRect:'))).toHaveLength(1 + 1200);
  });

  it('混凝土：35 块柔和污渍，每块一个径向渐变', () => {
    const ctx = canvasOf(build('concrete', '#99a0a8')).__ctx!;
    expect(ctx.ops.filter(op => op.startsWith('createRadialGradient:'))).toHaveLength(35);
    expect(ctx.ops.filter(op => op.startsWith('arc:'))).toHaveLength(35);
  });
});
