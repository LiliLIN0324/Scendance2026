// @vitest-environment jsdom
/**
 * 2D 设施 → 3D 物件对位护栏（2026-12-05 第二十一批）。
 *
 * 为什么补：`plan-props-builder.ts` 是 P2-g「2D 设施与 3D 物料对位」的唯一实现，零测试。
 * 它的承诺写在文件头：尺寸与朝向直接来自 2D 占地，所以两个视图里是同一个东西。
 * 坏掉的表现全是「看着有点不对」——物件比占地大出一截、贴地悬空、零件悄悄少一个、
 * 贴纸地贴永远不显示、或者释放后还在重绘（纹理泄漏）——不报错，所以只能靠护栏。
 *
 * 三个导出分别钉：
 *   1. `buildPlanPropObject`：七类建模的零件清单（数量/不透明/投影/贴地）、占地包络
 *      （不超出占地 + 确实铺满占地）、高度区间、尺寸夹紧（< 0.6 m 按 0.6 m 建）、
 *      两次构建结构一致，以及**贴纸优先于 kind** 的分支优先级。
 *   2. `buildPlanGroundSticker`：没有库模型时铺 2D 贴纸——未加载时先立隐藏地贴、
 *      加载完再贴纹理、二次重绘释放旧纹理、`planStickerDispose` 退订 + 释放 + 幂等、
 *      scale 铺满占地 / icon 画在中心、画布尺寸与 90° 转向、芯片底色（深色 vs 活动包主题色）。
 *   3. `buildGroundLabel`：地面文字的画布口径（1024×256、88px、居中、深色描边 14px）、
 *      贴地网格尺寸与落点，以及三条降级（空文本 / 无 document / 拿不到 2D 上下文）返回 null。
 *
 * 口径记录（非缺陷）：垃圾收集点（bin）的两只桶只占占地中心一带——半径按
 * `max(0.16, min(width, depth) * 0.26)` 算，4×3 的占地里只铺到 3.53×1.65 m，
 * 不像其余六类那样铺满占地；这是造型选择，护栏按「居中且不超出占地」断言。
 */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ONEOPLAN_CHIP_FILL, oneplanScaleSrcs, oneplanStickerSrc } from '../lib/oneplan-stickers';
import { buildGroundLabel, buildPlanGroundSticker, buildPlanPropObject } from './plan-props-builder';
import type { OneplanStickerDescriptor } from '../lib/oneplan-stickers';
import type { PlanPropKind, PlanPropShape } from '../lib/plan-footprint-geometry';

const stickerState = vi.hoisted(() => ({
  images: new Map<string, { width: number; height: number }>(),
  tinted: new Map<string, { width: number; height: number }>(),
  tintedCalls: [] as Array<{ src: string; color: string }>,
  preloaded: [] as unknown[][],
  listeners: new Set<() => void>(),
  library: new Map<string, unknown>(),
  pack: new Map<string, unknown>(),
}));

vi.mock('../lib/oneplan-stickers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/oneplan-stickers')>();
  return {
    ...actual,
    getOneplanStickerImage: (src: string) =>
      (stickerState.images.get(src) ?? null) as unknown as HTMLImageElement | null,
    getOneplanTintedStickerCanvas: (src: string, color: string) => {
      stickerState.tintedCalls.push({ src, color });
      return (stickerState.tinted.get(src) ?? null) as unknown as HTMLCanvasElement | null;
    },
    preloadOneplanStickers: (stickers: readonly unknown[]) => {
      stickerState.preloaded.push([...stickers]);
    },
    subscribeOneplanStickerLoads: (listener: () => void) => {
      stickerState.listeners.add(listener);
      return () => {
        stickerState.listeners.delete(listener);
      };
    },
  };
});

vi.mock('../lib/oneplan-library', () => ({
  libraryStickerFor: (templateId: string) => (stickerState.library.get(templateId) ?? null) as never,
  packStickerForTemplateId: (templateId: string) => (stickerState.pack.get(templateId) ?? null) as never,
}));

/** jsdom 没有 canvas 2d：记录型上下文替身，按调用顺序记下每一笔。 */
class RecordingContext {
  calls: Array<{ op: string; args: unknown[] }> = [];
  fillStyle: unknown = '#000000';
  strokeStyle: unknown = '#000000';
  lineWidth = 1;
  font = '';
  textAlign = 'start';
  textBaseline = 'alphabetic';
  globalAlpha = 1;
  globalCompositeOperation = 'source-over';

  private record(op: string, args: unknown[]): void {
    this.calls.push({ op, args });
  }
  clearRect(...args: number[]) { this.record('clearRect', args); }
  fillRect(...args: number[]) { this.record('fillRect', args); }
  drawImage(...args: unknown[]) { this.record('drawImage', args); }
  fillText(...args: unknown[]) { this.record('fillText', args); }
  strokeText(...args: unknown[]) { this.record('strokeText', args); }
  beginPath() { this.record('beginPath', []); }
  arc(...args: number[]) { this.record('arc', args); }
  fill() { this.record('fill', []); }
  save() { this.record('save', []); }
  restore() { this.record('restore', []); }
  translate(...args: number[]) { this.record('translate', args); }
  rotate(...args: number[]) { this.record('rotate', args); }

  ops(): string[] { return this.calls.map((call) => call.op); }
  find(op: string) { return this.calls.filter((call) => call.op === op); }
}

let canvases: Array<{ canvas: HTMLCanvasElement; ctx: RecordingContext }> = [];
let getContextReturnsNull = false;

function lastCanvas() {
  const entry = canvases.at(-1);
  if (!entry) throw new Error('没有创建任何画布');
  return entry;
}

function fireStickerLoad(): void {
  for (const listener of [...stickerState.listeners]) listener();
}

function resetStickerState(): void {
  stickerState.images.clear();
  stickerState.tinted.clear();
  stickerState.tintedCalls.length = 0;
  stickerState.preloaded.length = 0;
  stickerState.listeners.clear();
  stickerState.library.clear();
  stickerState.pack.clear();
}

beforeEach(() => {
  canvases = [];
  getContextReturnsNull = false;
  resetStickerState();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string,
  ) {
    if (kind !== '2d' || getContextReturnsNull) return null;
    const ctx = new RecordingContext();
    canvases.push({ canvas: this, ctx });
    return ctx as unknown as RenderingContext;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function prop(kind: PlanPropKind, width: number, depth: number, overrides: Partial<PlanPropShape> = {}): PlanPropShape {
  return {
    id: `prop-${kind}`,
    templateId: `tpl-${kind}`,
    kind,
    label: kind,
    center: { x: 0, z: 0 },
    width,
    depth,
    rotationDeg: 0,
    ...overrides,
  };
}

function meshes(group: THREE.Group): THREE.Mesh[] {
  return group.children.filter((child): child is THREE.Mesh => (child as THREE.Mesh).isMesh === true);
}

function bounds(group: THREE.Group) {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  return { min: box.min.toArray(), max: box.max.toArray() };
}

function round(value: number): number {
  return Math.round(value * 1e5) / 1e5;
}

/** 结构签名：零件清单 + 位置/旋转/几何参数 + 材质颜色 + 顶点（剥掉 three 的随机 uuid）。 */
function signature(group: THREE.Group): string {
  return JSON.stringify(
    group.children.map((child) => {
      const mesh = child as THREE.Mesh;
      const geometry = mesh.geometry as THREE.BufferGeometry & { parameters?: unknown };
      const material = mesh.material as THREE.MeshStandardMaterial;
      return {
        type: mesh.type,
        geometry: geometry.type,
        parameters: geometry.parameters ?? null,
        position: mesh.position.toArray().map(round),
        rotation: [mesh.rotation.x, mesh.rotation.y, mesh.rotation.z].map(round),
        scale: mesh.scale.toArray().map(round),
        color: material.color?.getHexString?.() ?? null,
        roughness: material.roughness ?? null,
        metalness: material.metalness ?? null,
        transparent: material.transparent ?? null,
        opacity: material.opacity ?? null,
        side: material.side ?? null,
        castShadow: mesh.castShadow,
        receiveShadow: mesh.receiveShadow,
        vertices: Array.from(geometry.getAttribute('position').array as ArrayLike<number>).map(round),
      };
    }),
  );
}

const MODELED_KINDS: Array<{
  kind: PlanPropKind;
  parts: number;
  minHeight: number;
  maxHeight: number;
  fillsFootprint: boolean;
}> = [
  { kind: 'tent', parts: 6, minHeight: 2.5, maxHeight: 3.5, fillsFootprint: true },
  { kind: 'stage', parts: 10, minHeight: 4, maxHeight: 5.5, fillsFootprint: true },
  { kind: 'kiosk', parts: 8, minHeight: 2, maxHeight: 3, fillsFootprint: true },
  { kind: 'foodTruck', parts: 9, minHeight: 2, maxHeight: 3, fillsFootprint: true },
  { kind: 'toilet', parts: 5, minHeight: 2, maxHeight: 3, fillsFootprint: true },
  { kind: 'post', parts: 4, minHeight: 2, maxHeight: 3, fillsFootprint: true },
  { kind: 'bin', parts: 4, minHeight: 0.8, maxHeight: 1.4, fillsFootprint: false },
];

describe('buildPlanPropObject 七类建模', () => {
  it.each(MODELED_KINDS)('$kind：零件数固定（少一个零件就是造型退化）', ({ kind, parts }) => {
    const group = buildPlanPropObject(THREE, prop(kind, 4, 3));
    expect(group.type).toBe('Group');
    expect(group.children).toHaveLength(parts);
    expect(meshes(group)).toHaveLength(parts);
  });

  it.each(MODELED_KINDS)('$kind：全部零件不透明且投射/接收阴影', ({ kind }) => {
    for (const mesh of meshes(buildPlanPropObject(THREE, prop(kind, 4, 3)))) {
      const material = mesh.material as THREE.MeshStandardMaterial;
      expect(material.type).toBe('MeshStandardMaterial');
      expect(material.transparent).toBe(false);
      expect(material.opacity).toBe(1);
      expect(mesh.castShadow).toBe(true);
      expect(mesh.receiveShadow).toBe(true);
    }
  });

  it.each(MODELED_KINDS)('$kind：贴地（最低点 y ≈ 0），顶点全部有限', ({ kind }) => {
    const group = buildPlanPropObject(THREE, prop(kind, 4, 3));
    const { min, max } = bounds(group);
    expect(min[1]).toBeCloseTo(0, 3);
    expect(max[1]).toBeGreaterThan(0.5);
    for (const mesh of meshes(group)) {
      for (const value of Array.from(mesh.geometry.getAttribute('position').array as ArrayLike<number>)) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it.each(MODELED_KINDS)('$kind：包络不超出占地（留出檐/顶棚/遮阳篷的出挑余量）', ({ kind }) => {
    const width = 4;
    const depth = 3;
    const { min, max } = bounds(buildPlanPropObject(THREE, prop(kind, width, depth)));
    expect(max[0]).toBeLessThanOrEqual(width / 2 + 0.3);
    expect(min[0]).toBeGreaterThanOrEqual(-(width / 2 + 0.3));
    expect(max[2]).toBeLessThanOrEqual(depth / 2 + 0.9);
    expect(min[2]).toBeGreaterThanOrEqual(-(depth / 2 + 0.3));
  });

  it.each(MODELED_KINDS.filter((entry) => entry.fillsFootprint))(
    '$kind：确实铺满占地宽度（2D 占地与 3D 物件对位）',
    ({ kind }) => {
      const { min, max } = bounds(buildPlanPropObject(THREE, prop(kind, 4, 3)));
      // 顶点是 float32，4 m 的墙会读回 3.9999999…，留 0.1 mm 容差。
      expect(max[0] - min[0]).toBeGreaterThanOrEqual(4 - 1e-4);
    },
  );

  it('bin：两只桶居中排在占地里，不铺满占地（造型选择）', () => {
    const { min, max } = bounds(buildPlanPropObject(THREE, prop('bin', 4, 3)));
    expect(min[0] + max[0]).toBeCloseTo(0, 3);
    expect(min[2] + max[2]).toBeCloseTo(0, 3);
    expect(max[0] - min[0]).toBeLessThan(4);
    expect(max[0] - min[0]).toBeGreaterThan(3);
  });

  it.each(MODELED_KINDS)('$kind：高度落在可辨认的区间内', ({ kind, minHeight, maxHeight }) => {
    const { max } = bounds(buildPlanPropObject(THREE, prop(kind, 4, 3)));
    expect(max[1]).toBeGreaterThanOrEqual(minHeight);
    expect(max[1]).toBeLessThanOrEqual(maxHeight);
  });

  it.each(MODELED_KINDS)('$kind：两次构建结构逐项一致', ({ kind }) => {
    const first = signature(buildPlanPropObject(THREE, prop(kind, 4, 3)));
    const second = signature(buildPlanPropObject(THREE, prop(kind, 4, 3)));
    expect(second).toBe(first);
  });

  it('尺寸小于 0.6 m 时按 0.6 m 建（不让占地 10 cm 的设施塌成看不见的小点）', () => {
    const tent = bounds(buildPlanPropObject(THREE, prop('tent', 0.1, 0.1)));
    // 0.6 m 宽 + 两侧各 0.18 m 檐口 = 0.96 m。
    expect(tent.max[0]).toBeCloseTo(0.48, 2);
    expect(tent.min[0]).toBeCloseTo(-0.48, 2);
    const bin = bounds(buildPlanPropObject(THREE, prop('bin', 0.1, 0.1)));
    // 桶半径下限 0.16 m，两只桶中心 ±0.192 m，桶盖半径 ×1.06。
    expect(bin.max[0]).toBeCloseTo(0.3616, 3);
  });

  it('尺寸变化会体现在包络上（不是写死的固定模型）', () => {
    const small = bounds(buildPlanPropObject(THREE, prop('toilet', 2, 1.5)));
    const large = bounds(buildPlanPropObject(THREE, prop('toilet', 6, 4)));
    expect(large.max[0] - large.min[0]).toBeGreaterThan(small.max[0] - small.min[0]);
    expect(large.max[2] - large.min[2]).toBeGreaterThan(small.max[2] - small.min[2]);
  });
});

describe('buildPlanPropObject 贴纸占位分支', () => {
  const scaleSticker: OneplanStickerDescriptor = { kind: 'scale', slug: 'market-stall', icon: 'tent' };
  const iconSticker: OneplanStickerDescriptor = { kind: 'icon', slug: 'first-aid-point', icon: 'user-plus' };

  it('物料库有贴纸时优先贴纸，即使 kind 是建模类目', () => {
    stickerState.library.set('tpl-tent', scaleSticker);
    const group = buildPlanPropObject(THREE, prop('tent', 4, 3));
    expect(group.children).toHaveLength(1);
    expect(group.children[0]!.name).toBe('plan-sticker');
    expect(group.children[0]!.visible).toBe(false);
  });

  it('活动包有贴纸时同样优先贴纸', () => {
    stickerState.pack.set('tpl-stage', iconSticker);
    const group = buildPlanPropObject(THREE, prop('stage', 8, 6));
    expect(group.children).toHaveLength(1);
    expect(group.children[0]!.name).toBe('plan-sticker');
  });

  it('活动包贴纸优先于物料库贴纸', () => {
    stickerState.library.set('tpl-tent', scaleSticker);
    stickerState.pack.set('tpl-tent', iconSticker);
    const group = buildPlanPropObject(THREE, prop('tent', 4, 3));
    const mesh = group.children[0] as THREE.Mesh;
    const parameters = (mesh.geometry as THREE.PlaneGeometry).parameters;
    // icon 贴纸画在中心（正方形），scale 贴纸铺满占地。
    expect(parameters.width).toBeCloseTo(parameters.height, 6);
    expect(parameters.width).toBeCloseTo(2.7, 6);
  });

  it('misc 类目落到设施贴纸表：已知 templateId 立一张隐藏地贴', () => {
    const group = buildPlanPropObject(THREE, prop('misc', 2, 2, { templateId: 'booth-2x2' }));
    expect(group.children).toHaveLength(1);
    expect(group.children[0]!.name).toBe('plan-sticker');
    expect(group.children[0]!.visible).toBe(false);
  });

  it('misc 类目 + 未知 templateId：返回空组，只保留地面色块', () => {
    const group = buildPlanPropObject(THREE, prop('misc', 2, 2, { templateId: 'zzz-unknown' }));
    expect(group.children).toHaveLength(0);
    expect(group.userData.planStickerDispose).toBeUndefined();
  });

  it('没有贴纸时不预加载、也不订阅加载事件', () => {
    buildPlanPropObject(THREE, prop('misc', 2, 2, { templateId: 'zzz-unknown' }));
    expect(stickerState.preloaded).toHaveLength(0);
    expect(stickerState.listeners.size).toBe(0);
  });
});

describe('buildPlanGroundSticker 地贴', () => {
  const scaleSticker: OneplanStickerDescriptor = { kind: 'scale', slug: 'tent', icon: 'tent' };
  const iconSticker: OneplanStickerDescriptor = { kind: 'icon', slug: 'first-aid-point', icon: 'user-plus' };

  function buildSticker(sticker: OneplanStickerDescriptor | null, width: number, depth: number, color?: string) {
    return buildPlanGroundSticker(THREE, sticker, color === undefined ? { width, depth } : { width, depth, color });
  }

  it('没有贴纸时返回空组，不建网格、不订阅', () => {
    const group = buildSticker(null, 4, 3);
    expect(group.children).toHaveLength(0);
    expect(group.userData.planStickerDispose).toBeUndefined();
    expect(stickerState.listeners.size).toBe(0);
  });

  it('scale 贴纸铺满占地：平面尺寸 = 占地尺寸', () => {
    const mesh = buildSticker(scaleSticker, 4, 3).children[0] as THREE.Mesh;
    const parameters = (mesh.geometry as THREE.PlaneGeometry).parameters;
    expect(parameters.width).toBeCloseTo(4, 6);
    expect(parameters.height).toBeCloseTo(3, 6);
  });

  it('icon 贴纸画在中心：正方形，边长 = max(0.35, min(宽, 深) × 0.9)', () => {
    const big = buildSticker(iconSticker, 4, 3).children[0] as THREE.Mesh;
    const bigParameters = (big.geometry as THREE.PlaneGeometry).parameters;
    expect(bigParameters.width).toBeCloseTo(2.7, 6);
    expect(bigParameters.height).toBeCloseTo(2.7, 6);
    const small = buildSticker(iconSticker, 0.3, 0.3).children[0] as THREE.Mesh;
    const smallParameters = (small.geometry as THREE.PlaneGeometry).parameters;
    expect(smallParameters.width).toBeCloseTo(0.35, 6);
    expect(smallParameters.height).toBeCloseTo(0.35, 6);
  });

  it('占地小于 0.2 m 时按 0.2 m 铺（scale 贴纸不塌成一条线）', () => {
    const mesh = buildSticker(scaleSticker, 0.05, 0.05).children[0] as THREE.Mesh;
    const parameters = (mesh.geometry as THREE.PlaneGeometry).parameters;
    expect(parameters.width).toBeCloseTo(0.2, 6);
    expect(parameters.height).toBeCloseTo(0.2, 6);
  });

  it('地贴网格的固定口径：贴地、压深度、不写深度、双面、renderOrder 4、先隐藏', () => {
    const mesh = buildSticker(scaleSticker, 4, 3).children[0] as THREE.Mesh;
    const material = mesh.material as THREE.MeshBasicMaterial;
    expect(mesh.name).toBe('plan-sticker');
    expect(mesh.visible).toBe(false);
    expect(mesh.rotation.x).toBeCloseTo(-Math.PI / 2, 6);
    expect(mesh.position.y).toBeCloseTo(0.08, 6);
    expect(mesh.renderOrder).toBe(4);
    expect(material.type).toBe('MeshBasicMaterial');
    expect(material.transparent).toBe(true);
    expect(material.opacity).toBe(0);
    expect(material.depthWrite).toBe(false);
    expect(material.side).toBe(THREE.DoubleSide);
    expect(material.polygonOffset).toBe(true);
    expect(material.polygonOffsetFactor).toBe(-2);
    expect(material.polygonOffsetUnits).toBe(-2);
    expect(material.map).toBeNull();
  });

  it('建的时候顺手预加载这张贴纸，并订阅加载事件', () => {
    buildSticker(scaleSticker, 4, 3);
    expect(stickerState.preloaded).toEqual([[scaleSticker]]);
    expect(stickerState.listeners.size).toBe(1);
  });

  it('图片未就绪时保持隐藏；加载完成后贴上纹理并显示', () => {
    const group = buildSticker(scaleSticker, 4, 3);
    const mesh = group.children[0] as THREE.Mesh;
    const material = mesh.material as THREE.MeshBasicMaterial;
    const versionBefore = material.version;
    expect(mesh.visible).toBe(false);

    const srcs = oneplanScaleSrcs(scaleSticker.slug);
    stickerState.images.set(srcs.fg, { width: 24, height: 9 });
    stickerState.images.set(srcs.bg, { width: 24, height: 9 });
    fireStickerLoad();

    expect(mesh.visible).toBe(true);
    expect(material.opacity).toBe(0.95);
    expect(material.map).toBeInstanceOf(THREE.CanvasTexture);
    expect(material.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(material.map!.anisotropy).toBe(4);
    // three 的 Material 只有 needsUpdate 的 setter，读回是 undefined；换纹理后看 version 递增。
    expect(material.version).toBeGreaterThan(versionBefore);
  });

  it('只有底形或只有前景时也能画（缺一张不放弃整张地贴）', () => {
    const group = buildSticker(scaleSticker, 4, 3);
    const mesh = group.children[0] as THREE.Mesh;
    const srcs = oneplanScaleSrcs(scaleSticker.slug);
    stickerState.images.set(srcs.fg, { width: 24, height: 9 });
    fireStickerLoad();
    expect(mesh.visible).toBe(true);
  });

  it('两张图都没有时继续隐藏，不贴空纹理', () => {
    const group = buildSticker(scaleSticker, 4, 3);
    const mesh = group.children[0] as THREE.Mesh;
    const material = mesh.material as THREE.MeshBasicMaterial;
    fireStickerLoad();
    expect(mesh.visible).toBe(false);
    expect(material.map).toBeNull();
    expect(material.opacity).toBe(0);
  });

  it('scale 画布尺寸：长边 512，短边按比例（最小 32）', () => {
    buildSticker(scaleSticker, 4, 3);
    const landscape = lastCanvas().canvas;
    expect(landscape.width).toBe(512);
    expect(landscape.height).toBe(384);

    canvases = [];
    buildSticker(scaleSticker, 3, 4);
    const portrait = lastCanvas().canvas;
    expect(portrait.width).toBe(384);
    expect(portrait.height).toBe(512);

    canvases = [];
    buildSticker(scaleSticker, 40, 0.2);
    const extreme = lastCanvas().canvas;
    expect(extreme.width).toBe(512);
    expect(extreme.height).toBe(32);
  });

  it('素材朝向与占地朝向不一致时整体转 90°（竖图不躺平）', () => {
    buildSticker(scaleSticker, 4, 3);
    const srcs = oneplanScaleSrcs(scaleSticker.slug);
    // 竖着画的素材（8×24）铺进横向画布（512×384）。
    stickerState.images.set(srcs.fg, { width: 8, height: 24 });
    fireStickerLoad();
    const { ctx } = lastCanvas();
    expect(ctx.ops()).toContain('rotate');
    expect(ctx.find('translate')[0]!.args).toEqual([256, 192]);
    expect(ctx.find('rotate')[0]!.args).toEqual([Math.PI / 2]);
    const draw = ctx.find('drawImage')[0]!.args;
    expect(draw.slice(1)).toEqual([-192, -256, 384, 512]);
  });

  it('朝向一致时不转，底形 0.55 透明、前景不透明', () => {
    buildSticker(scaleSticker, 4, 3);
    const srcs = oneplanScaleSrcs(scaleSticker.slug);
    stickerState.images.set(srcs.fg, { width: 24, height: 9 });
    stickerState.images.set(srcs.bg, { width: 24, height: 9 });
    fireStickerLoad();
    const { ctx } = lastCanvas();
    expect(ctx.ops()).not.toContain('rotate');
    expect(ctx.find('drawImage')).toHaveLength(2);
    expect(ctx.find('drawImage')[0]!.args.slice(1)).toEqual([0, 0, 512, 384]);
  });

  it('活动包主题色：scale 底形走染色画布', () => {
    const srcs = oneplanScaleSrcs(scaleSticker.slug);
    const tinted = { width: 24, height: 9 };
    stickerState.tinted.set(srcs.bg, tinted);
    stickerState.images.set(srcs.fg, { width: 24, height: 9 });
    buildSticker(scaleSticker, 4, 3, '#ff0000');
    expect(stickerState.tintedCalls).toEqual([{ src: srcs.bg, color: '#ff0000' }]);
    const { ctx } = lastCanvas();
    expect(ctx.find('drawImage')[0]!.args[0]).toBe(tinted);
  });

  it('icon 贴纸：深色芯片 + 图标；活动包主题色把芯片换成主题色', () => {
    const src = oneplanStickerSrc(iconSticker);
    stickerState.images.set(src, { width: 64, height: 64 });

    buildSticker(iconSticker, 4, 3);
    let ctx = lastCanvas().ctx;
    expect(ctx.ops()).toEqual(['clearRect', 'beginPath', 'arc', 'fill', 'drawImage']);
    expect(ctx.fillStyle).toBe(ONEOPLAN_CHIP_FILL);
    expect(ctx.find('arc')[0]!.args).toEqual([256, 256, 256, 0, Math.PI * 2]);

    canvases = [];
    buildSticker(iconSticker, 4, 3, '#22aa55');
    ctx = lastCanvas().ctx;
    expect(ctx.fillStyle).toBe('#22aa55');
  });

  it('不带芯片的 icon（circle / route-solid 等）不画圆底', () => {
    const circle: OneplanStickerDescriptor = { kind: 'icon', slug: 'circle', icon: 'shapes' };
    stickerState.images.set(oneplanStickerSrc(circle), { width: 64, height: 64 });
    buildSticker(circle, 4, 3);
    expect(lastCanvas().ctx.ops()).toEqual(['clearRect', 'drawImage']);
  });

  it('transparent 图标在活动包主题色下仍画主题色圆底（它本身就是那颗彩点）', () => {
    const transparent: OneplanStickerDescriptor = { kind: 'icon', slug: 'transparent', icon: 'shapes' };
    stickerState.images.set(oneplanStickerSrc(transparent), { width: 64, height: 64 });
    buildSticker(transparent, 4, 3, '#123456');
    const { ctx } = lastCanvas();
    expect(ctx.ops()).toContain('arc');
    expect(ctx.fillStyle).toBe('#123456');
  });

  it('二次重绘会释放上一张纹理（不泄漏）', () => {
    const group = buildSticker(scaleSticker, 4, 3);
    const mesh = group.children[0] as THREE.Mesh;
    const material = mesh.material as THREE.MeshBasicMaterial;
    const srcs = oneplanScaleSrcs(scaleSticker.slug);
    stickerState.images.set(srcs.fg, { width: 24, height: 9 });
    fireStickerLoad();
    const first = material.map!;
    const firstDispose = vi.spyOn(first, 'dispose');

    fireStickerLoad();
    expect(firstDispose).toHaveBeenCalledTimes(1);
    expect(material.map).not.toBe(first);
    expect(material.map).toBeInstanceOf(THREE.CanvasTexture);
  });

  it('planStickerDispose：退订 + 释放纹理 + 置空，重复调用幂等，之后加载不再重绘', () => {
    const group = buildSticker(scaleSticker, 4, 3);
    const mesh = group.children[0] as THREE.Mesh;
    const material = mesh.material as THREE.MeshBasicMaterial;
    const srcs = oneplanScaleSrcs(scaleSticker.slug);
    stickerState.images.set(srcs.fg, { width: 24, height: 9 });
    fireStickerLoad();
    const map = material.map!;
    const mapDispose = vi.spyOn(map, 'dispose');

    const dispose = group.userData.planStickerDispose as () => void;
    dispose();
    expect(mapDispose).toHaveBeenCalledTimes(1);
    expect(material.map).toBeNull();
    expect(stickerState.listeners.size).toBe(0);

    dispose();
    expect(mapDispose).toHaveBeenCalledTimes(1);

    fireStickerLoad();
    expect(material.map).toBeNull();
  });

  it('还没贴纹理就释放：只退订，不崩', () => {
    const group = buildSticker(scaleSticker, 4, 3);
    const dispose = group.userData.planStickerDispose as () => void;
    expect(() => dispose()).not.toThrow();
    expect(stickerState.listeners.size).toBe(0);
  });
});

describe('buildGroundLabel 地面文字', () => {
  const at = { x: 2, z: 3 };
  const metrics = { width: 20, depth: 10 };

  it('空文本与纯空白都返回 null（不建空网格）', () => {
    expect(buildGroundLabel(THREE, '', at, metrics)).toBeNull();
    expect(buildGroundLabel(THREE, '   \n\t ', at, metrics)).toBeNull();
  });

  it('没有 document（SSR / 静态预渲染）时返回 null', () => {
    vi.stubGlobal('document', undefined);
    expect(buildGroundLabel(THREE, '入口', at, metrics)).toBeNull();
  });

  it('拿不到 2D 上下文时返回 null', () => {
    getContextReturnsNull = true;
    expect(buildGroundLabel(THREE, '入口', at, metrics)).toBeNull();
  });

  it('画布 1024×256，文字居中，先描深色边再填字', () => {
    const mesh = buildGroundLabel(THREE, '  入口  ', at, metrics)!;
    const { canvas, ctx } = lastCanvas();
    expect(canvas.width).toBe(1024);
    expect(canvas.height).toBe(256);
    expect(ctx.ops()).toEqual(['clearRect', 'strokeText', 'fillText']);
    expect(ctx.textAlign).toBe('center');
    expect(ctx.textBaseline).toBe('middle');
    expect(ctx.font).toContain('88px');
    expect(ctx.font).toContain('500');
    expect(ctx.lineWidth).toBe(14);
    expect(ctx.strokeStyle).toBe('rgba(12, 16, 22, 0.72)');
    expect(ctx.fillStyle).toBe('#ffffff');
    // 文本被 trim 过，落在画布正中。
    expect(ctx.find('strokeText')[0]!.args).toEqual(['入口', 512, 128]);
    expect(ctx.find('fillText')[0]!.args).toEqual(['入口', 512, 128]);
    expect(mesh).toBeInstanceOf(THREE.Mesh);
  });

  it('bold 用 600 字重，color 覆盖默认白色', () => {
    buildGroundLabel(THREE, '舞台', at, metrics, { widthM: 4, y: 0.1, color: '#ffee00', bold: true });
    const { ctx } = lastCanvas();
    expect(ctx.font).toContain('600');
    expect(ctx.fillStyle).toBe('#ffee00');
  });

  it('网格贴地：宽度 = widthM，高度 = widthM × 1/4，落在场地左上角 + 偏移', () => {
    const mesh = buildGroundLabel(THREE, '入口', at, metrics, { widthM: 4, y: 0.06 })!;
    const parameters = (mesh.geometry as THREE.PlaneGeometry).parameters;
    expect(parameters.width).toBeCloseTo(4, 6);
    expect(parameters.height).toBeCloseTo(1, 6);
    expect(mesh.rotation.x).toBeCloseTo(-Math.PI / 2, 6);
    expect(mesh.position.x).toBeCloseTo(at.x - metrics.width / 2, 6);
    expect(mesh.position.y).toBeCloseTo(0.06, 6);
    expect(mesh.position.z).toBeCloseTo(at.z - metrics.depth / 2, 6);
    expect(mesh.renderOrder).toBe(3);
  });

  it('材质：纹理 sRGB + 各向异性 4，透明且不写深度', () => {
    const mesh = buildGroundLabel(THREE, '入口', at, metrics)!;
    const material = mesh.material as THREE.MeshBasicMaterial;
    expect(material.type).toBe('MeshBasicMaterial');
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.map).toBeInstanceOf(THREE.CanvasTexture);
    expect(material.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(material.map!.anisotropy).toBe(4);
  });

  it('默认参数：宽 3 m、离地 0.06 m', () => {
    const mesh = buildGroundLabel(THREE, '入口', at, metrics)!;
    const parameters = (mesh.geometry as THREE.PlaneGeometry).parameters;
    expect(parameters.width).toBeCloseTo(3, 6);
    expect(parameters.height).toBeCloseTo(0.75, 6);
    expect(mesh.position.y).toBeCloseTo(0.06, 6);
  });
});
