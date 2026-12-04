// @vitest-environment jsdom
/**
 * 复刻对比报告离屏出图护栏（2026-12-05 第十八批）。
 *
 * 为什么补：`capturePlan2D` / `captureOfficialPlan` / `make3DCapturer` 是国内案例报告页三幅图的唯一来源，
 * 之前零覆盖。它们的失败方式全是**静默**的——数据缺一点就 `return ''`，报告里那一幅直接空着，
 * 没人知道是数据问题还是出图坏了。所以这里把三类东西钉住：
 *
 * 1. **该空就空、该出图就出图**：拿不到 2D 上下文 / 没有实体 / 没有锚点 / 跨度为 0 / 官网平面为空，
 *    一律如实返回空串；正常数据必须出图。
 * 2. **取景口径可复现**：2D 按内容包围盒或按官网轮廓取景（左右两幅同口径），官网那幅把轮廓最长边
 *    铺满短边并居中、y 轴翻转；3D 按官网轮廓取景时相机中心落在场地框中心、距离只由轮廓边长决定。
 * 3. **不泄漏、不出坏坐标**：出图过程里所有画布坐标必须是有限值（NaN 会画出一片空白），
 *    3D 截完必须释放几何与材质，且多次截帧共享一个渲染器。
 *
 * jsdom 没有真 canvas：这里用记录型 2D 上下文替身（记录方法调用与样式赋值），
 * WebGL 用替身渲染器（记录 scene/camera，并给几何与材质套上 dispose 探针）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ringFrame } from '../three/plan-basemap-tiles';
import { enuToLngLat, type PlanViewport } from './outdoor-plan-canvas';
import { CN_REPLICA_CASES } from './replica-cases';
import { REPORT_H, REPORT_W, captureOfficialPlan, capturePlan2D, make3DCapturer } from './replica-report-capture';
import { reportFrameOf } from './replica-report-frame';
import type { ReplicaOfficialPlan } from './replica-kit';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import type * as THREE from 'three';

const STUB_2D = 'data:image/png;base64,STUB2D';
const STUB_3D = 'data:image/png;base64,STUB3D';

const state = vi.hoisted(() => ({
  drawCalls: [] as { layer: string; viewport: PlanViewport }[],
  renders: [] as { scene: unknown; camera: unknown }[],
  rendererCount: 0,
  disposables: [] as unknown[],
}));

vi.mock('./outdoor-plan-canvas', async importOriginal => {
  const actual = await importOriginal<typeof import('./outdoor-plan-canvas')>();
  const names = ['drawBoundaryLayer', 'drawZoneLayer', 'drawFacilityLayer', 'drawRouteLayer', 'drawAccessLayer'] as const;
  const wrapped: Record<string, unknown> = {};
  for (const name of names) {
    wrapped[name] = (c: { ctx: unknown; viewport: PlanViewport }, ...rest: unknown[]) => {
      state.drawCalls.push({ layer: name.replace(/^draw/, '').replace(/Layer$/, '').toLowerCase(), viewport: c.viewport });
      (actual[name] as (context: { ctx: unknown; viewport: PlanViewport }, ...args: unknown[]) => void)(c, ...rest);
    };
  }
  return { ...actual, ...wrapped };
});

vi.mock('three', async importOriginal => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    domElement = { toDataURL: () => STUB_3D };
    constructor() {
      state.rendererCount += 1;
    }
    setSize() {}
    setPixelRatio() {}
    render(scene: THREE.Scene, camera: THREE.Camera) {
      scene.traverse(obj => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) {
          mesh.geometry.dispose = vi.fn(mesh.geometry.dispose.bind(mesh.geometry));
          state.disposables.push(mesh.geometry);
        }
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        const list = Array.isArray(material) ? material : material ? [material] : [];
        for (const one of list) {
          one.dispose = vi.fn(one.dispose.bind(one));
          state.disposables.push(one);
        }
      });
      state.renders.push({ scene, camera });
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

type RecordedCall = [string, unknown[]];

const STYLE_PROPS = new Set([
  'direction', 'fillStyle', 'filter', 'font', 'globalAlpha', 'globalCompositeOperation', 'imageSmoothingEnabled',
  'lineCap', 'lineDashOffset', 'lineJoin', 'lineWidth', 'miterLimit', 'shadowBlur', 'shadowColor',
  'shadowOffsetX', 'shadowOffsetY', 'strokeStyle', 'textAlign', 'textBaseline',
]);

/** 记录型 2D 上下文：方法调用与样式赋值都进 `calls`，顺序与真实绘制一致。 */
function makeRecordingCtx(canvas: HTMLCanvasElement): { ctx: unknown; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const styles: Record<string, unknown> = {};
  const base: Record<string, unknown> = {
    canvas,
    measureText: (text: string) => ({ width: text.length * 6 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createPattern: () => ({}),
  };
  const ctx = new Proxy(base, {
    get(target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (prop in target) return target[prop];
      if (STYLE_PROPS.has(prop)) return styles[prop];
      return (...args: unknown[]) => {
        calls.push([prop, args]);
      };
    },
    set(_target, prop, value) {
      if (typeof prop === 'string') {
        styles[prop] = value;
        calls.push([`set:${prop}`, [value]]);
      }
      return true;
    },
  });
  return { ctx, calls };
}

/** 记录下来的画布调用里所有非有限数字（NaN 坐标 = 一片空白）。 */
function nonFiniteInCalls(calls: RecordedCall[]): string[] {
  const out: string[] = [];
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) out.push(`${path}=${value}`);
      return;
    }
    if (Array.isArray(value)) value.forEach((item, index) => walk(item, `${path}[${index}]`));
  };
  calls.forEach(([name, args], index) => args.forEach((arg, argIndex) => walk(arg, `${index}:${name}[${argIndex}]`)));
  return out;
}

const ctxByCanvas = new WeakMap<HTMLCanvasElement, { ctx: unknown; calls: RecordedCall[] }>();
const canvases: HTMLCanvasElement[] = [];
let contextAvailable = true;

beforeEach(() => {
  state.drawCalls.length = 0;
  state.renders.length = 0;
  state.rendererCount = 0;
  state.disposables.length = 0;
  canvases.length = 0;
  contextAvailable = true;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    if (kind !== '2d' || !contextAvailable) return null;
    const made = makeRecordingCtx(this);
    ctxByCanvas.set(this, made);
    canvases.push(this);
    return made.ctx;
  } as unknown as (this: HTMLCanvasElement, contextId: string, options?: unknown) => RenderingContext | null);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => STUB_2D);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const lastCanvas = (): HTMLCanvasElement => canvases[canvases.length - 1];
const callsOf = (canvas: HTMLCanvasElement): RecordedCall[] => ctxByCanvas.get(canvas)!.calls;
const callsNamed = (calls: RecordedCall[], name: string): unknown[][] => calls.filter(([method]) => method === name).map(([, args]) => args);

const emptyPlan = (): SitePlanData => ({
  schemaVersion: 1,
  boundary: [],
  zones: [],
  facilities: [],
  routes: [],
  nodes: [],
  workers: [],
} as unknown as SitePlanData);

const yuquan = (): (typeof CN_REPLICA_CASES)[number] => CN_REPLICA_CASES.find(replica => replica.id === 'cn-yuquan-chrysanthemum')!;

describe('capturePlan2D（我们的 2D 离线出图）', () => {
  it('拿不到 2D 上下文时如实返回空串（不抛、不出空白图）', () => {
    contextAvailable = false;
    expect(capturePlan2D(CN_REPLICA_CASES[0].buildPlan())).toBe('');
  });

  it('没有任何实体时返回空串', () => {
    expect(capturePlan2D(emptyPlan())).toBe('');
  });

  it('没有锚点时返回空串', () => {
    const { anchor: _anchor, ...rest } = CN_REPLICA_CASES[0].buildPlan();
    expect(capturePlan2D(rest as unknown as SitePlanData)).toBe('');
  });

  it('只有一个点（跨度为 0）时返回空串', () => {
    const plan = { ...emptyPlan(), boundary: [{ x: 3, y: 4 }] } as unknown as SitePlanData;
    expect(capturePlan2D(plan)).toBe('');
  });

  it('按内容包围盒取景：五层按 boundary→zone→facility→route→access 各画一次，缩放与中心可复现', () => {
    const plan = yuquan().buildPlan();
    expect(capturePlan2D(plan)).toBe(STUB_2D);
    expect(state.drawCalls.map(call => call.layer)).toEqual(['boundary', 'zone', 'facility', 'route', 'access']);

    const viewport = state.drawCalls[0].viewport;
    expect(viewport.canvasW).toBe(REPORT_W);
    expect(viewport.canvasH).toBe(REPORT_H);
    expect(viewport.anchorLng).toBe(plan.anchor!.lng);
    expect(viewport.anchorLat).toBe(plan.anchor!.lat);

    const pts = [
      ...plan.boundary,
      ...plan.zones.flatMap(zone => zone.polygon),
      ...plan.facilities.map(facility => facility.position),
      ...plan.nodes.map(node => node.position),
    ];
    const xs = pts.map(point => point.x);
    const ys = pts.map(point => point.y);
    const spanM = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.18;
    const mPerPx = spanM / Math.min(REPORT_W, REPORT_H);
    const zoom = Math.log2((40075016.686 * Math.cos((plan.anchor!.lat * Math.PI) / 180)) / (256 * mPerPx));
    const center = enuToLngLat((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, plan.anchor!.lng, plan.anchor!.lat);
    expect(viewport.zoom).toBeCloseTo(zoom, 9);
    expect(viewport.lng).toBeCloseTo(center.lng, 9);
    expect(viewport.lat).toBeCloseTo(center.lat, 9);

    const canvas = lastCanvas();
    expect([canvas.width, canvas.height]).toEqual([REPORT_W * 2, REPORT_H * 2]);
    expect(nonFiniteInCalls(callsOf(canvas))).toEqual([]);
  });

  it('给了官网轮廓就按轮廓取景（与左幅同口径），轮廓外多出来的内容自然出框', () => {
    const replica = yuquan();
    const plan = replica.buildPlan();
    const ring = replica.officialPlan!.areas[0].polygon;

    expect(capturePlan2D(plan)).toBe(STUB_2D);
    const contentViewport = state.drawCalls[0].viewport;
    state.drawCalls.length = 0;

    expect(capturePlan2D(plan, ring)).toBe(STUB_2D);
    const focusViewport = state.drawCalls[0].viewport;
    const frame = reportFrameOf(ring)!;
    const mPerPx = frame.spanM / Math.min(REPORT_W, REPORT_H);
    const zoom = Math.log2((40075016.686 * Math.cos((plan.anchor!.lat * Math.PI) / 180)) / (256 * mPerPx));
    const center = enuToLngLat(frame.cx, frame.cy, plan.anchor!.lng, plan.anchor!.lat);
    expect(focusViewport.zoom).toBeCloseTo(zoom, 9);
    expect(focusViewport.lng).toBeCloseTo(center.lng, 9);
    expect(focusViewport.lat).toBeCloseTo(center.lat, 9);
    // 杭州植物园：整套内容明显大于官网轮廓框，取景必须跟着变（否则两幅不同口径没法比）。
    expect(focusViewport.zoom).not.toBeCloseTo(contentViewport.zoom, 3);
  });

  it('国内案例逐案出图：两幅都出图，坐标全部有限', () => {
    for (const replica of CN_REPLICA_CASES) {
      const plan = replica.buildPlan();
      const ring = replica.officialPlan?.areas[0]?.polygon ?? replica.officialPlan?.seeds.flatMap(seed => seed.points) ?? null;
      expect(capturePlan2D(plan, ring), `${replica.id} 2D`).toBe(STUB_2D);
      expect(nonFiniteInCalls(callsOf(lastCanvas())), `${replica.id} 2D 坐标`).toEqual([]);
      expect(captureOfficialPlan(replica.officialPlan!), `${replica.id} 官网`).toBe(STUB_2D);
      expect(nonFiniteInCalls(callsOf(lastCanvas())), `${replica.id} 官网坐标`).toEqual([]);
    }
    expect(state.drawCalls).toHaveLength(CN_REPLICA_CASES.length * 5);
  });
});

describe('captureOfficialPlan（官网侧平面）', () => {
  const probe: ReplicaOfficialPlan = {
    caption: 'probe',
    areas: [{ name: 'outline', polygon: [[0, 0], [100, 0], [100, 60], [0, 60]] }],
    seeds: [
      { name: '单点线', kind: 'line', points: [[10, 10]] },
      { name: '拟设区块', kind: 'area', points: [[10, 10], [50, 10], [50, 40]] },
      { name: '拟设流线', kind: 'line', points: [[5, 5], [20, 20]] },
      { name: '拟设物料', kind: 'item', points: [[30, 30]] },
      { name: '拟设标签', kind: 'label', points: [[40, 40]] },
    ],
  };

  it('官网平面为空时返回空串', () => {
    expect(captureOfficialPlan({ caption: '空', areas: [], seeds: [] })).toBe('');
  });

  it('轮廓最长边铺满短边、整体居中、y 轴翻转', () => {
    expect(captureOfficialPlan(probe)).toBe(STUB_2D);
    const calls = callsOf(lastCanvas());
    const traced = callsNamed(calls, 'moveTo').concat(callsNamed(calls, 'lineTo'));
    const xs = traced.map(args => args[0] as number);
    const ys = traced.map(args => args[1] as number);
    // 轮廓 100×60，最长边 100 → 取景框 118；短边 340 px 铺满 → 100 m ≈ 340/1.18 px。
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo((REPORT_H / 1.18) * 1, 6);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(REPORT_W / 2, 6);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(REPORT_H / 2, 6);
    // y 轴翻转：图上更北（y 大）的点落在画布更上方。
    expect(Math.min(...ys)).toBeLessThan(REPORT_H / 2);
    expect(Math.max(...ys)).toBeGreaterThan(REPORT_H / 2);
    // 只有轮廓与区块走闭合路径；线种子不闭合。
    expect(callsNamed(calls, 'closePath')).toHaveLength(2);
  });

  it('只有一个点的种子被跳过，不会画出退化线段', () => {
    expect(captureOfficialPlan(probe)).toBe(STUB_2D);
    const calls = callsOf(lastCanvas());
    // 轮廓 1 条 + 区块种子 1 条 + 流线种子 1 条；单点种子不落笔。
    expect(callsNamed(calls, 'moveTo')).toHaveLength(3);
    // 轮廓 4 顶点 → 3 段；区块种子 3 顶点 → 2 段；流线种子 2 顶点 → 1 段。
    expect(callsNamed(calls, 'lineTo')).toHaveLength(3 + 2 + 1);
  });

  it('拟设区块画虚线并复位，虚线不会漏到后面的描边上', () => {
    expect(captureOfficialPlan(probe)).toBe(STUB_2D);
    const dashes = callsNamed(callsOf(lastCanvas()), 'setLineDash');
    expect(dashes).toEqual([[[5, 4]], [[]]]);
  });

  it('物料与标签画圆点，标签更大且带白描边', () => {
    expect(captureOfficialPlan(probe)).toBe(STUB_2D);
    const calls = callsOf(lastCanvas());
    expect(callsNamed(calls, 'arc').map(args => args[2])).toEqual([3.2, 5]);
    const styles = callsNamed(calls, 'set:fillStyle').map(args => args[0]);
    expect(styles).toContain('#4c5a50');
    expect(styles).toContain('#b4693d');
    expect(callsNamed(calls, 'set:strokeStyle').map(args => args[0])).toContain('#ffffff');
    expect(callsNamed(calls, 'set:strokeStyle').map(args => args[0])).toContain('#d9a12c');
  });
});

describe('make3DCapturer（3D 低模截帧）', () => {
  it('多次截帧共享一个渲染器（不反复建 WebGL 上下文）', () => {
    const capture = make3DCapturer();
    capture(CN_REPLICA_CASES[0].buildPlan());
    capture(CN_REPLICA_CASES[0].buildPlan());
    expect(state.rendererCount).toBe(1);
    expect(state.renders).toHaveLength(2);
  });

  it('按官网轮廓取景：相机中心落在场地框中心，距离只由轮廓边长决定', () => {
    const replica = yuquan();
    const plan = replica.buildPlan();
    const frame = reportFrameOf(replica.officialPlan!.areas[0].polygon)!;
    const siteFrame = ringFrame(plan.boundary);
    expect(make3DCapturer()(plan, frame)).toBe(STUB_3D);

    const { scene, camera } = state.renders[0] as { scene: THREE.Scene; camera: THREE.PerspectiveCamera };
    const distance = ((frame.spanM * 1.35) / 2) / Math.tan((45 / 2) * Math.PI / 180) * 1.5;
    expect(camera.position.x).toBeCloseTo(siteFrame.cx + distance * 0.62, 6);
    expect(camera.position.y).toBeCloseTo(distance * 0.72, 6);
    expect(camera.position.z).toBeCloseTo(-siteFrame.cy + distance * 0.62, 6);
    expect(camera.fov).toBe(45);
    expect(camera.aspect).toBeCloseTo(REPORT_W / REPORT_H, 9);
    expect(scene.getObjectByName('plan-footprint')).not.toBeNull();
  });

  it('截完即释放几何与材质（不泄漏 GPU 资源）', () => {
    make3DCapturer()(CN_REPLICA_CASES[0].buildPlan());
    expect(state.disposables.length).toBeGreaterThan(0);
    for (const disposable of state.disposables) {
      const spy = (disposable as { dispose: { mock: { calls: unknown[] } } }).dispose;
      // 共享材质/几何会被多个网格各释放一次，所以只钉「至少释放过」，不钉次数。
      expect(spy.mock.calls.length, 'dispose 未被调用').toBeGreaterThanOrEqual(1);
    }
  });

  it('boundary 不足三点时不建 footprint，退回整场景取景', () => {
    const full = CN_REPLICA_CASES[0].buildPlan();
    const plan = { ...full, boundary: full.boundary.slice(0, 2) } as SitePlanData;
    expect(make3DCapturer()(plan)).toBe(STUB_3D);
    const { scene } = state.renders[0] as { scene: THREE.Scene };
    expect(scene.getObjectByName('plan-footprint')).toBeUndefined();
  });
});
