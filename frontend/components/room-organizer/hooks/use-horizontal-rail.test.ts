// @vitest-environment jsdom
/**
 * 横排轨道护栏（2026-12-05 第十五批）。
 *
 * 为什么补：`use-horizontal-rail.ts` 零测试。它把竖向滚轮变成横向滚动、用方向键翻页，
 * 并发布 `data-overflow` 让 CSS 画边缘淡出。坏了三处都很难查：手势被后面画布吃掉
 * （滚轮推不动轨道）、淡出标记不更新（用户以为右边没东西）、子元素冒泡的按键被误接管。
 *
 * jsdom 不做布局，滚动属性用 defineProperty 造出来。
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHorizontalRail } from './use-horizontal-rail';

type Rail = HTMLDivElement & { scrollLeft: number };

function makeRail(scrollWidth: number, clientWidth: number, scrollLeft = 0): Rail {
  const rail = document.createElement('div') as Rail;
  let left = scrollLeft;
  Object.defineProperty(rail, 'scrollWidth', { value: scrollWidth, configurable: true });
  Object.defineProperty(rail, 'clientWidth', { value: clientWidth, configurable: true });
  Object.defineProperty(rail, 'scrollLeft', {
    get: () => left,
    set: (value: number) => { left = value; },
    configurable: true,
  });
  document.body.append(rail);
  return rail;
}

const wheel = (init: WheelEventInit) => new WheelEvent('wheel', { cancelable: true, ...init });

/** `setRef` 的类型是 `Ref<T>`（回调 ref 与 RefObject 的联合），只有回调那一支能直接调用。 */
const attach = (handle: { setRef: unknown }, node: HTMLDivElement | null): void => {
  (handle.setRef as (next: HTMLDivElement | null) => void)(node);
};

const keyEvent = (key: string, target: EventTarget | null, currentTarget: EventTarget | null) => ({
  key,
  target,
  currentTarget,
  preventDefault: vi.fn(),
});

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  cleanup();
});

describe('useHorizontalRail 溢出标记', () => {
  it('内容不溢出时标 none', () => {
    const { result } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(400, 400);
    act(() => { attach(result.current, rail); });
    expect(rail.dataset.overflow).toBe('none');
  });

  it('起点标 more、中段标 both、末尾标 start', () => {
    const { result } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(1000, 400, 0);
    act(() => { attach(result.current, rail); });
    expect(rail.dataset.overflow).toBe('more');
    rail.scrollLeft = 200;
    rail.dispatchEvent(new Event('scroll'));
    expect(rail.dataset.overflow).toBe('both');
    rail.scrollLeft = 600;
    rail.dispatchEvent(new Event('scroll'));
    expect(rail.dataset.overflow).toBe('start');
  });

  it('内容变多但没触发 scroll 时，每次渲染也会重算', () => {
    const { result, rerender } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(400, 400);
    act(() => { attach(result.current, rail); });
    expect(rail.dataset.overflow).toBe('none');
    Object.defineProperty(rail, 'scrollWidth', { value: 900, configurable: true });
    rerender();
    expect(rail.dataset.overflow).toBe('more');
  });
});

describe('useHorizontalRail 滚轮', () => {
  it('竖向滚轮转成横向滚动，并拦住手势不让后面画布拿走', () => {
    const { result } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(1000, 400);
    act(() => { attach(result.current, rail); });
    const event = wheel({ deltaY: 120, deltaX: 0 });
    rail.dispatchEvent(event);
    expect(rail.scrollLeft).toBe(120);
    expect(event.defaultPrevented).toBe(true);
  });

  it('横向滚轮或带 ctrl 的手势不接管', () => {
    const { result } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(1000, 400);
    act(() => { attach(result.current, rail); });
    const horizontal = wheel({ deltaY: 10, deltaX: 40 });
    rail.dispatchEvent(horizontal);
    const pinch = wheel({ deltaY: 120, deltaX: 0, ctrlKey: true });
    rail.dispatchEvent(pinch);
    expect(rail.scrollLeft).toBe(0);
    expect(horizontal.defaultPrevented).toBe(false);
    expect(pinch.defaultPrevented).toBe(false);
  });

  it('不溢出时不接管', () => {
    const { result } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(400, 400);
    act(() => { attach(result.current, rail); });
    const event = wheel({ deltaY: 120, deltaX: 0 });
    rail.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('按行滚（deltaMode 1）乘 16、按页滚（deltaMode 2）乘可视宽度', () => {
    const { result } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(2000, 400);
    act(() => { attach(result.current, rail); });
    rail.dispatchEvent(wheel({ deltaY: 2, deltaX: 0, deltaMode: 1 }));
    expect(rail.scrollLeft).toBe(32);
    rail.scrollLeft = 0;
    rail.dispatchEvent(wheel({ deltaY: 1, deltaX: 0, deltaMode: 2 }));
    expect(rail.scrollLeft).toBe(400);
  });

  it('滚动量夹在 0 与可滚范围内', () => {
    const { result } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(1000, 400, 500);
    act(() => { attach(result.current, rail); });
    rail.dispatchEvent(wheel({ deltaY: 9999, deltaX: 0 }));
    expect(rail.scrollLeft).toBe(600);
    rail.dispatchEvent(wheel({ deltaY: -9999, deltaX: 0 }));
    expect(rail.scrollLeft).toBe(0);
  });
});

describe('useHorizontalRail 键盘', () => {
  it('方向键走 120、翻页键走八成可视宽度、Home/End 到两端', () => {
    const { result } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(1000, 400, 300);
    act(() => { attach(result.current, rail); });
    act(() => { result.current.onKeyDown(keyEvent('ArrowRight', rail, rail) as never); });
    expect(rail.scrollLeft).toBe(420);
    act(() => { result.current.onKeyDown(keyEvent('ArrowLeft', rail, rail) as never); });
    expect(rail.scrollLeft).toBe(300);
    act(() => { result.current.onKeyDown(keyEvent('PageDown', rail, rail) as never); });
    expect(rail.scrollLeft).toBe(620);
    act(() => { result.current.onKeyDown(keyEvent('PageUp', rail, rail) as never); });
    expect(rail.scrollLeft).toBe(300);
    act(() => { result.current.onKeyDown(keyEvent('Home', rail, rail) as never); });
    expect(rail.scrollLeft).toBe(0);
    act(() => { result.current.onKeyDown(keyEvent('End', rail, rail) as never); });
    expect(rail.scrollLeft).toBe(1000);
  });

  it('只接管轨道自身的按键，子元素冒泡上来的不抢', () => {
    const { result } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const rail = makeRail(1000, 400, 300);
    const child = document.createElement('button');
    rail.append(child);
    act(() => { attach(result.current, rail); });
    const bubbled = keyEvent('ArrowRight', child, rail);
    act(() => { result.current.onKeyDown(bubbled as never); });
    expect(rail.scrollLeft).toBe(300);
    expect(bubbled.preventDefault).not.toHaveBeenCalled();
  });

  it('换轨道或卸载时摘掉旧监听', () => {
    const { result, unmount } = renderHook(() => useHorizontalRail<HTMLDivElement>());
    const first = makeRail(1000, 400);
    const second = makeRail(1000, 400);
    act(() => { attach(result.current, first); });
    act(() => { attach(result.current, second); });
    const stale = wheel({ deltaY: 120, deltaX: 0 });
    first.dispatchEvent(stale);
    expect(first.scrollLeft).toBe(0);
    expect(stale.defaultPrevented).toBe(false);
    unmount();
    const afterUnmount = wheel({ deltaY: 120, deltaX: 0 });
    second.dispatchEvent(afterUnmount);
    expect(second.scrollLeft).toBe(0);
    expect(afterUnmount.defaultPrevented).toBe(false);
  });
});
