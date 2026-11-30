// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { planPointToPixel } from '../lib/outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';

/**
 * 2026-11-30 用户报「手机上捏合缩放的是整个页面，地图没动」。
 *
 * 这一组用例盯两件事：
 *  - 底图 canvas 关掉浏览器原生手势（touch-action: none），捏合不再把页面放大；
 *  - 双指捏合真的接到既有视图链路上：拉开放大、合拢缩小、等距转动只平移、抬手不落成点击。
 *
 * 只断言视图与「方案有没有被动过」，不锁具体像素值；缩放档位是整数档，
 * 默认 zoom = 16（见组件 initialView 缺省），离 12/22 两端都够远。
 */

/** jsdom 没有 PointerEvent：补一个最小可用实现（鼠标事件 + 指针号/指针类型）。 */
if (typeof window !== 'undefined' && !('PointerEvent' in window)) {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, params: any = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
      this.pointerType = params.pointerType ?? 'mouse';
      this.isPrimary = params.isPrimary ?? true;
    }
  }
  (window as any).PointerEvent = PointerEventPolyfill;
  (globalThis as any).PointerEvent = PointerEventPolyfill;
}

const TENT = {
  id: '44444444-4444-4444-8444-444444444444',
  templateId: 'oneplan:scale:tent',
  name: '帐篷 1',
  position: { x: 4, y: 4 },
  rotationDeg: 0,
  size: { width: 3, depth: 3 },
  notes: '',
};

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  (Element.prototype as any).setPointerCapture = vi.fn();
  (Element.prototype as any).releasePointerCapture = vi.fn();
  (Element.prototype as any).hasPointerCapture = vi.fn(() => true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount() {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  const plan = { ...createStarterOutdoorPlan(), facilities: [TENT] };
  const { container } = render(<Canvas ref={ref} plan={plan} onPlanChange={commit} />);
  const canvas = container.querySelector('canvas[aria-label="底图瓦片层"]') as HTMLCanvasElement;
  return { ref, commit, canvas };
}

/** 触屏指针（pointerType: 'touch'）——捏合只认这一类。 */
function touch(
  canvas: HTMLCanvasElement,
  kind: 'down' | 'move' | 'up',
  pointerId: number,
  x: number,
  y: number,
) {
  const init = { pointerId, pointerType: 'touch', clientX: x, clientY: y, button: 0, buttons: kind === 'up' ? 0 : 1 };
  if (kind === 'down') fireEvent.pointerDown(canvas, init);
  else if (kind === 'move') fireEvent.pointerMove(canvas, init);
  else fireEvent.pointerUp(canvas, init);
}

it('底图 canvas 声明 touch-action: none：捏合不再缩整个页面', () => {
  const { canvas } = mount();
  expect(canvas.style.touchAction).toBe('none');
});

it('iOS 的 gesturestart / gesturechange 在底图 canvas 上被拦下：Safari 不放大页面', () => {
  const { canvas } = mount();
  for (const type of ['gesturestart', 'gesturechange']) {
    const gesture = new Event(type, { cancelable: true });
    canvas.dispatchEvent(gesture);
    expect(gesture.defaultPrevented).toBe(true);
  }
});

it('两指 touchmove 被拦下、单指 touchmove 照旧放行：面板与单指手势不受影响', () => {
  const { canvas } = mount();
  const twoFingers = new Event('touchmove', { cancelable: true });
  Object.defineProperty(twoFingers, 'touches', { value: [{}, {}] });
  canvas.dispatchEvent(twoFingers);
  expect(twoFingers.defaultPrevented).toBe(true);
  const oneFinger = new Event('touchmove', { cancelable: true });
  Object.defineProperty(oneFinger, 'touches', { value: [{}] });
  canvas.dispatchEvent(oneFinger);
  expect(oneFinger.defaultPrevented).toBe(false);
});

it('双指拉开：地图跟着放大一档', () => {
  const { ref, canvas } = mount();
  const before = ref.current!.getView().zoom;
  touch(canvas, 'down', 11, 200, 200);
  touch(canvas, 'down', 12, 240, 200);
  // 间距 40 → 48：log2(1.2) ≈ 0.263，够一档（PINCH_ZOOM_STEP = 0.25）。
  touch(canvas, 'move', 12, 248, 200);
  expect(ref.current!.getView().zoom).toBe(before + 1);
});

it('双指合拢：地图跟着缩小一档', () => {
  const { ref, canvas } = mount();
  const before = ref.current!.getView().zoom;
  touch(canvas, 'down', 11, 200, 200);
  touch(canvas, 'down', 12, 240, 200);
  // 间距 40 → 32：log2(0.8) ≈ -0.322，退一档。
  touch(canvas, 'move', 12, 232, 200);
  expect(ref.current!.getView().zoom).toBe(before - 1);
});

it('两指等距转动：只平移地图，缩放不动，方案一字未改', () => {
  const { ref, commit, canvas } = mount();
  const before = ref.current!.getView();
  commit.mockClear();
  touch(canvas, 'down', 11, 200, 200);
  touch(canvas, 'down', 12, 240, 200);
  // 11 绕 12 转到 (240,160)：间距恒为 40（不改缩放），两指中点从 (220,200) 移到 (240,180)。
  touch(canvas, 'move', 11, 240, 160);
  const after = ref.current!.getView();
  expect(after.zoom).toBe(before.zoom);
  expect(after.lng).not.toBe(before.lng);
  expect(commit).not.toHaveBeenCalled();
});

it('捏合抬手不落成点击/拖动：两根手指都松开也不改方案', () => {
  const { ref, commit, canvas } = mount();
  act(() => { ref.current!.setMode('select'); });
  const onTent = planPointToPixel({ x: TENT.position.x, y: TENT.position.y }, ref.current!.getView());
  commit.mockClear();
  // 第一根手指落在帐篷上（本来会起一次拖动），第二根手指落下即转为捏合 —— 拖动当场丢弃。
  touch(canvas, 'down', 21, onTent.x, onTent.y);
  touch(canvas, 'down', 22, onTent.x + 40, onTent.y);
  touch(canvas, 'move', 22, onTent.x + 88, onTent.y);
  touch(canvas, 'up', 22, onTent.x + 88, onTent.y);
  touch(canvas, 'up', 21, onTent.x, onTent.y);
  expect(commit).not.toHaveBeenCalled();
  // 手势确实发生过（不是整条链路没接上）：捏合放大过。
  expect(ref.current!.getView().zoom).toBeGreaterThan(16);
});

it('单指触屏照旧不是捏合：抬指不改变缩放', () => {
  const { ref, canvas } = mount();
  const before = ref.current!.getView().zoom;
  touch(canvas, 'down', 31, 200, 200);
  touch(canvas, 'move', 31, 260, 240);
  touch(canvas, 'up', 31, 260, 240);
  expect(ref.current!.getView().zoom).toBe(before);
});
