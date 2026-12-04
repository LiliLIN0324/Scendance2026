// @vitest-environment jsdom
/**
 * 点云 LOD 切换护栏（2026-12-05 第十六批）。
 *
 * 为什么补：`lib/splat-lod.ts` 的阈值与滞回已由 `splat-lod.test.ts` 覆盖，但
 * `use-splat-lod.ts` 这层 React 编排零测试，而它决定用户看到的是点云还是锚点 POI：
 * - 相机还没就绪时不能误判成近景（`measured` 必须等真的量过一次距离）；
 * - 关掉整景区预设时一律按近景，不改既有行为；
 * - 阈值带滞回（<100 m 切近景、>200 m 切远景、中间保持），不能在临界处来回跳；
 * - 只在模式翻转时 setState，拖动控件不能带着整棵树重渲染；
 * - 卸载必须摘掉 change 监听。
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSplatLod } from './use-splat-lod';
import type { UseSplatLodDeps } from './use-splat-lod';

function makeControls() {
  const listeners = new Set<() => void>();
  return {
    addEventListener: (_type: 'change', listener: () => void) => { listeners.add(listener); },
    removeEventListener: (_type: 'change', listener: () => void) => { listeners.delete(listener); },
    emit: () => { for (const listener of [...listeners]) listener(); },
    size: () => listeners.size,
  };
}

const camera = { position: { x: 0, y: 0, z: 0 } };

function makeDeps(over: Partial<UseSplatLodDeps> = {}) {
  const controls = makeControls();
  const deps: UseSplatLodDeps = {
    isReady: true,
    cameraRef: { current: camera as never },
    controlsRef: { current: controls },
    anchor: { x: 0, z: 0 },
    metersPerUnit: 1,
    enabled: true,
    ...over,
  };
  return { deps, controls };
}

afterEach(() => {
  cleanup();
});

describe('useSplatLod 挂载条件', () => {
  it('没就绪时不订阅、不量距离，停在点云', () => {
    const { deps, controls } = makeDeps({ isReady: false });
    const { result } = renderHook(() => useSplatLod(deps));
    expect(result.current).toEqual({ mode: 'splat', measured: false });
    expect(controls.size()).toBe(0);
  });

  it('控件或相机拿不到时不订阅', () => {
    const noControls = makeDeps({ controlsRef: { current: null } });
    expect(renderHook(() => useSplatLod(noControls.deps)).result.current.measured).toBe(false);
    expect(noControls.controls.size()).toBe(0);
    const noCamera = makeDeps({ cameraRef: { current: null } });
    expect(renderHook(() => useSplatLod(noCamera.deps)).result.current.measured).toBe(false);
    expect(noCamera.controls.size()).toBe(0);
  });

  it('挂载即量一次距离，measured 变 true', () => {
    const { deps } = makeDeps();
    const { result } = renderHook(() => useSplatLod(deps));
    expect(result.current.measured).toBe(true);
  });
});

describe('useSplatLod 模式切换', () => {
  it('关掉整景区预设时一律按近景，不改既有行为', () => {
    const { deps } = makeDeps({ enabled: false, anchor: { x: 9999, z: 0 } });
    const { result } = renderHook(() => useSplatLod(deps));
    expect(result.current.mode).toBe('splat');
  });

  it('没有锚点时按近景', () => {
    const { deps } = makeDeps({ anchor: null });
    const { result } = renderHook(() => useSplatLod(deps));
    expect(result.current.mode).toBe('splat');
    expect(result.current.measured).toBe(true);
  });

  it('超过 200 米切 POI、进到 100 米内切回点云、中间滞回保持', () => {
    const { deps, controls } = makeDeps();
    const { result } = renderHook(() => useSplatLod(deps));
    expect(result.current.mode).toBe('splat');
    camera.position.x = 250;
    act(() => { controls.emit(); });
    expect(result.current.mode).toBe('poi');
    camera.position.x = 150;
    act(() => { controls.emit(); });
    expect(result.current.mode).toBe('poi');
    camera.position.x = 99;
    act(() => { controls.emit(); });
    expect(result.current.mode).toBe('splat');
    camera.position.x = 150;
    act(() => { controls.emit(); });
    expect(result.current.mode).toBe('splat');
  });

  it('距离按真实米算：世界单位乘 metersPerUnit', () => {
    const { deps } = makeDeps({ metersPerUnit: 30, anchor: { x: 10, z: 0 } });
    const { result } = renderHook(() => useSplatLod(deps));
    expect(result.current.mode).toBe('poi');
  });

  it('只比水平距离：相机高度不参与阈值', () => {
    const { deps } = makeDeps();
    camera.position.x = 50;
    camera.position.y = 5000;
    const { result } = renderHook(() => useSplatLod(deps));
    expect(result.current.mode).toBe('splat');
    camera.position.y = 0;
  });
});

describe('useSplatLod 渲染与清理', () => {
  it('模式没翻转时不重渲染，拖动控件不带着整棵树刷新', () => {
    const { deps, controls } = makeDeps();
    let renders = 0;
    renderHook(() => { renders += 1; return useSplatLod(deps); });
    const before = renders;
    camera.position.x = 10;
    act(() => { controls.emit(); });
    camera.position.x = 20;
    act(() => { controls.emit(); });
    expect(renders).toBe(before);
    camera.position.x = 250;
    act(() => { controls.emit(); });
    expect(renders).toBeGreaterThan(before);
    camera.position.x = 0;
  });

  it('卸载时摘掉 change 监听', () => {
    const { deps, controls } = makeDeps();
    const { unmount } = renderHook(() => useSplatLod(deps));
    expect(controls.size()).toBe(1);
    unmount();
    expect(controls.size()).toBe(0);
  });
});
