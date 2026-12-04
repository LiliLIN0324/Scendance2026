// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getMaxAnisotropy, setMaxAnisotropy } from './texture-settings';
import { buildWallMaterial, WALL_PATTERN_LABELS } from './wall-patterns';
import type { WallPattern } from '../lib/types';

/**
 * 墙面样式此前零覆盖。这个模块自己写着一条硬约定：「墙面必须不透明——剖视靠把前墙
 * `.visible` 关掉来隐藏，而不是靠半透明」。三条回退路径（solid / 未知样式 / 拿不到
 * 2D 上下文）必须给出同一种不透明纯色材质，否则墙会变成半透明白墙、丢掉用户选的墙色。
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

  strokeRect(x: number, y: number, width: number, height: number): void {
    this.ops.push(`strokeRect:${x},${y},${width},${height}`);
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
    return { addColorStop: (offset: number, color: string) => this.ops.push(`addColorStop:${offset},${color}`) };
  }

  createLinearGradient(...args: number[]): StubGradient {
    this.ops.push(`createLinearGradient:${args.join(',')}`);
    return { addColorStop: (offset: number, color: string) => this.ops.push(`addColorStop:${offset},${color}`) };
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

function build(pattern: WallPattern, color: string, width = 8, height = 3): THREE.MeshStandardMaterial {
  return buildWallMaterial(THREE, { pattern, color, width, height });
}

const ALL_PATTERNS: readonly WallPattern[] = ['solid', 'brick', 'wallpaper', 'panel', 'plaster', 'siding'];
const TEXTURED: readonly Exclude<WallPattern, 'solid'>[] = ['brick', 'wallpaper', 'panel', 'plaster', 'siding'];
const REPEAT_PER_METER: Record<Exclude<WallPattern, 'solid'>, number> = {
  brick: 0.8,
  wallpaper: 1.2,
  panel: 0.5,
  plaster: 0.3,
  siding: 0.5,
};
const PATTERN_COLOR: Record<Exclude<WallPattern, 'solid'>, string> = {
  brick: '#a1b2c3',
  wallpaper: '#b1c2d3',
  panel: '#c1d2e3',
  plaster: '#d1e2f3',
  siding: '#e1f2a3',
};

beforeEach(() => {
  contextMode = 'record';
  installCanvasStub();
  setMaxAnisotropy(4);
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  setMaxAnisotropy(originalAnisotropy);
});

describe('WALL_PATTERN_LABELS', () => {
  it('每种墙面样式都有可读名字，没有多余键', () => {
    expect(Object.keys(WALL_PATTERN_LABELS).sort()).toEqual([...ALL_PATTERNS].sort());
    for (const pattern of ALL_PATTERNS) {
      expect(WALL_PATTERN_LABELS[pattern].length).toBeGreaterThan(0);
    }
  });
});

describe('三条回退路径给出同一种不透明纯色墙', () => {
  it('solid：不带贴图、双面、粗糙度 0.85、不透明', () => {
    const material = build('solid', '#e8dcc4');
    expect(material.map).toBeNull();
    expect(material.side).toBe(THREE.DoubleSide);
    expect(material.roughness).toBe(0.85);
    expect(material.transparent).toBe(false);
    expect(material.color.getHexString()).toBe('e8dcc4');
  });

  it('未知样式（老数据）退回同一种纯色墙而不是抛错', () => {
    const material = build('stone' as WallPattern, '#e8dcc4');
    expect(material.map).toBeNull();
    expect(material.side).toBe(THREE.DoubleSide);
    expect(material.roughness).toBe(0.85);
    expect(material.transparent).toBe(false);
    expect(material.color.getHexString()).toBe('e8dcc4');
  });

  it('拿不到 2D 上下文时也退回不透明纯色墙，墙色不丢', () => {
    contextMode = 'null';
    const material = build('brick', '#e8dcc4');
    expect(material.map).toBeNull();
    expect(material.transparent).toBe(false);
    expect(material.side).toBe(THREE.DoubleSide);
    expect(material.roughness).toBe(0.85);
    expect(material.color.getHexString()).toBe('e8dcc4');
  });
});

describe('buildWallMaterial 贴图路径', () => {
  it('五种带纹理的样式都出 256×256 贴图，且墙面始终不透明', () => {
    for (const pattern of TEXTURED) {
      const material = build(pattern, PATTERN_COLOR[pattern]);
      expect(material.map, pattern).not.toBeNull();
      const image = material.map!.image as { width: number; height: number };
      expect(image.width, pattern).toBe(256);
      expect(image.height, pattern).toBe(256);
      expect(material.side, pattern).toBe(THREE.DoubleSide);
      expect(material.roughness, pattern).toBe(0.85);
      expect(material.transparent, pattern).toBe(false);
    }
  });

  it('贴图按平铺需要设置：双向 Repeat、sRGB、各向异性取渲染器上限', () => {
    const texture = build('brick', '#101010').map!;
    expect(texture.wrapS).toBe(THREE.RepeatWrapping);
    expect(texture.wrapT).toBe(THREE.RepeatWrapping);
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(texture.anisotropy).toBe(4);
  });

  it('repeat 按墙长 × 每米重复次数，竖向再压 0.6', () => {
    for (const pattern of TEXTURED) {
      const material = build(pattern, PATTERN_COLOR[pattern], 10, 4);
      expect(material.map!.repeat.x, pattern).toBeCloseTo(10 * REPEAT_PER_METER[pattern], 10);
      expect(material.map!.repeat.y, pattern).toBeCloseTo(4 * REPEAT_PER_METER[pattern] * 0.6, 10);
    }
  });

  it('同色同样式共用底图与 Source，但各自的 repeat 互不影响', () => {
    const first = build('panel', '#445566', 10, 4);
    const second = build('panel', '#445566', 2, 8);
    expect(first.map).not.toBe(second.map);
    expect(first.map!.image).toBe(second.map!.image);
    expect(first.map!.source).toBe(second.map!.source);
    expect(first.map!.repeat.x).toBeCloseTo(10 * 0.5, 10);
    expect(second.map!.repeat.x).toBeCloseTo(2 * 0.5, 10);
  });

  it('命中缓存时不再重画（抹灰每张要画 250 块污渍）', () => {
    const first = build('plaster', '#778899');
    const opsAfterFirst = canvasOf(first).__ctx!.ops.length;
    const second = build('plaster', '#778899');
    expect(canvasOf(second).__ctx!.ops.length).toBe(opsAfterFirst);
  });

  it('颜色写法不会影响墙面：木纹以外不逐通道算颜色，任何写法都不出 NaN', () => {
    for (const color of ['#c9a57d', '#abc', '', 'rgb(1,2,3)']) {
      const ctx = canvasOf(build('brick', color)).__ctx!;
      expect(ctx.fillStyles[0], color).toBe(color);
      for (const style of [...ctx.fillStyles, ...ctx.strokeStyles]) {
        expect(style, color).not.toContain('NaN');
      }
    }
  });
});

describe('墙面纹理的绘制口径', () => {
  it('砖墙：6 行 × 每行 6 块（含左右各多画一块），奇数行错半块', () => {
    const ctx = canvasOf(build('brick', '#b5524a')).__ctx!;
    const rects = ctx.ops.filter(op => op.startsWith('strokeRect:'));
    expect(rects).toHaveLength(36);
    // 第 0 行从 x=-64 起（多画一块），第 1 行错开半块从 x=-32 起。
    expect(rects[0]).toBe('strokeRect:-64,0,64,42.666666666666664');
    expect(rects[6]).toBe('strokeRect:-32,42.666666666666664,64,42.666666666666664');
    expect(ctx.strokeStyles).toEqual(['rgba(0,0,0,0.35)']);
  });

  it('墙纸：7×7 个圆点，隔列错半格', () => {
    const ctx = canvasOf(build('wallpaper', '#d8c9b0')).__ctx!;
    const arcs = ctx.ops.filter(op => op.startsWith('arc:'));
    expect(arcs).toHaveLength(49);
    expect(arcs[0]).toBe(`arc:${256 / 14},${256 / 14},4,0,${Math.PI * 2}`);
    expect(arcs[7]).toBe(`arc:${256 / 14 + 256 / 7},${256 / 14 + 256 / 14},4,0,${Math.PI * 2}`);
    expect(ctx.fillStyles).toContain('rgba(255,255,255,0.35)');
  });

  it('木饰面：4 块板，每块一条压缝 + 3 条木纹', () => {
    const ctx = canvasOf(build('panel', '#b98a5e')).__ctx!;
    // 4 条压缝 + 4×3 条木纹。
    expect(ctx.ops.filter(op => op === 'stroke')).toHaveLength(4 * 4);
    // 压缝色：循环前设一次 + 每块板末尾复位一次；木纹色：每块板设一次。
    expect(ctx.strokeStyles.filter(style => style === 'rgba(0,0,0,0.35)')).toHaveLength(1 + 4);
    expect(ctx.strokeStyles.filter(style => style === 'rgba(0,0,0,0.12)')).toHaveLength(4);
  });

  it('抹灰：250 块柔和污渍，每块一个径向渐变', () => {
    const ctx = canvasOf(build('plaster', '#e6e2da')).__ctx!;
    expect(ctx.ops.filter(op => op.startsWith('createRadialGradient:'))).toHaveLength(250);
    expect(ctx.ops.filter(op => op.startsWith('arc:'))).toHaveLength(250);
  });

  it('挂板：8 条横向板，每条一条线性渐变 + 一条搭接阴影', () => {
    const ctx = canvasOf(build('siding', '#f2f2f2')).__ctx!;
    expect(ctx.ops.filter(op => op.startsWith('createLinearGradient:'))).toHaveLength(8);
    // 底色 1 + 每条板渐变 1 + 每条板阴影 1。
    expect(ctx.ops.filter(op => op.startsWith('fillRect:'))).toHaveLength(1 + 8 * 2);
    expect(ctx.fillStyles).toContain('rgba(0,0,0,0.22)');
  });
});
