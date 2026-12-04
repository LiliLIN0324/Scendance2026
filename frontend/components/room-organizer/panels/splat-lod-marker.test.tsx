// @vitest-environment jsdom
/**
 * 整景区锚点 POI 护栏（2026-12-05 第十七批）。
 *
 * 为什么补：点云退化成图标后，屏幕上只剩这一枚 POI——它是用户在这个视距下
 * 唯一能看到的场地标记。坏了的表现是「远景里找不到场地」或「读数不随运镜刷新」。
 * 钉住：不可见 / 相机没就绪 / 没锚点 / 相机拿不到 / 投影落在屏幕外时不渲染；
 * 位置与读数跟 toScreen 与真实米走；change 与 resize 触发刷新、500 ms 心跳兜底
 * 程序化运镜；值没变不重渲染；卸载摘监听并清心跳。
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SplatLodMarker } from './splat-lod-marker';

type Listener = () => void;

function makeControls() {
  const listeners = new Set<Listener>();
  return {
    addEventListener: (_type: 'change', listener: Listener) => { listeners.add(listener); },
    removeEventListener: (_type: 'change', listener: Listener) => { listeners.delete(listener); },
    emit: () => { for (const listener of [...listeners]) listener(); },
    size: () => listeners.size,
  };
}

const camera = { position: { x: 0, y: 0, z: 0 } };
let screen: { x: number; y: number } | null = { x: 100, y: 50 };
const toScreen = () => screen;

function setup(over: Partial<Parameters<typeof SplatLodMarker>[0]> = {}) {
  const controls = makeControls();
  const props = {
    visible: true,
    name: '场地',
    anchor: { x: 0, z: 0 },
    metersPerUnit: 1,
    cameraRef: { current: camera as never },
    controlsRef: { current: controls as never },
    toScreen,
    cameraReady: true,
    ...over,
  } as Parameters<typeof SplatLodMarker>[0];
  const view = render(<SplatLodMarker {...props} />);
  return { ...view, controls, props };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  screen = { x: 100, y: 50 };
  camera.position.x = 0;
  camera.position.y = 0;
  camera.position.z = 0;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SplatLodMarker 不该出现时不渲染', () => {
  it.each([
    ['不可见', { visible: false }],
    ['相机没就绪', { cameraReady: false }],
    ['没有锚点', { anchor: null }],
  ])('%s 时不渲染且不订阅', (_label, over) => {
    const { queryByTestId, controls } = setup(over);
    expect(queryByTestId('splat-lod-poi')).toBeNull();
    expect(controls.size()).toBe(0);
  });

  it('相机拿不到时不渲染（订阅照常挂上，卸载时摘掉）', () => {
    const { queryByTestId, controls, unmount } = setup({ cameraRef: { current: null } });
    expect(queryByTestId('splat-lod-poi')).toBeNull();
    expect(controls.size()).toBe(1);
    unmount();
    expect(controls.size()).toBe(0);
  });

  it('投影落在屏幕外时不渲染', () => {
    screen = null;
    const { queryByTestId } = setup();
    expect(queryByTestId('splat-lod-poi')).toBeNull();
  });
});

describe('SplatLodMarker 读数与位置', () => {
  it('按 toScreen 落位，读数按真实米取整', () => {
    camera.position.x = 250;
    const { getByTestId } = setup();
    const poi = getByTestId('splat-lod-poi');
    expect(poi.getAttribute('data-distance-m')).toBe('250');
    expect(poi.style.left).toBe('100px');
    expect(poi.style.top).toBe('50px');
    expect(poi.textContent).toBe('场地 · 250 m · 近到 100 m 显示点云');
  });

  it('距离按 metersPerUnit 换算，整景区视距用公里', () => {
    const { getByTestId } = setup({ anchor: { x: 2, z: 0 }, metersPerUnit: 1000 });
    const poi = getByTestId('splat-lod-poi');
    expect(poi.getAttribute('data-distance-m')).toBe('2000');
    expect(poi.textContent).toContain('2.0 km');
  });
});

describe('SplatLodMarker 刷新来源', () => {
  it('控件 change 触发重算：亚像素抖动不刷新，超过 0.5 才刷新', () => {
    const { getByTestId, controls } = setup();
    const poi = getByTestId('splat-lod-poi');
    expect(poi.style.left).toBe('100px');
    screen = { x: 100.4, y: 50 };
    act(() => { controls.emit(); });
    expect(poi.style.left).toBe('100px');
    screen = { x: 101, y: 50 };
    act(() => { controls.emit(); });
    expect(getByTestId('splat-lod-poi').style.left).toBe('101px');
  });

  it('窗口 resize 触发重算', () => {
    const { getByTestId } = setup();
    screen = { x: 10, y: 20 };
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(getByTestId('splat-lod-poi').style.left).toBe('10px');
  });

  it('500 ms 心跳兜底程序化运镜', () => {
    const { getByTestId } = setup();
    screen = { x: 300, y: 300 };
    act(() => { vi.advanceTimersByTime(500); });
    expect(getByTestId('splat-lod-poi').style.left).toBe('300px');
  });

  it('卸载时摘掉 change / resize 监听并清心跳', () => {
    const { unmount, controls } = setup();
    expect(controls.size()).toBe(1);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(controls.size()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('变成不可见后清掉标记并停掉心跳', () => {
    const controls = makeControls();
    const base = {
      visible: true,
      name: '场地',
      anchor: { x: 0, z: 0 },
      metersPerUnit: 1,
      cameraRef: { current: camera as never },
      controlsRef: { current: controls as never },
      toScreen,
      cameraReady: true,
    } as Parameters<typeof SplatLodMarker>[0];
    const { queryByTestId, rerender } = render(<SplatLodMarker {...base} />);
    expect(queryByTestId('splat-lod-poi')).not.toBeNull();
    rerender(<SplatLodMarker {...base} visible={false} />);
    expect(queryByTestId('splat-lod-poi')).toBeNull();
    expect(controls.size()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
