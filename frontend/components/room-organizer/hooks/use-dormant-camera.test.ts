// @vitest-environment jsdom
/**
 * 相机休眠壳护栏（2026-12-05 第十五批）。
 *
 * 为什么补：`use-dormant-camera.ts` 是 2026-11-25 S1-b 留下的休眠壳——编辑器已不把
 * canvas 交给 three，`cameraRef` / `controlsRef` 恒为 null，任何取景、推近、钳制都不生效。
 * 它零测试，而消费点（导出机位、地图取景、场景点推近）仍按原签名编译调用。
 * 这层护栏钉两件事：这些 API **必须继续什么也不做**（有人误复活会让导出机位与
 * 画布表现分叉）；三个推近常量必须保持导出机位与动画一致的那组值。
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  SCENE_ZOOM_CLOSER_RATIO,
  SCENE_ZOOM_ELEVATION_DEG,
  SCENE_ZOOM_MS,
  useCameraPresets,
  useSceneZoom,
} from './use-dormant-camera';

describe('useCameraPresets 休眠壳', () => {
  it('五个取景方法都什么也不做，且不碰传入的选项', () => {
    const options = { cameraRef: { current: null }, controlsRef: { current: null } };
    const snapshot = JSON.stringify(options);
    const { result } = renderHook(() => useCameraPresets(options));
    expect(() => {
      result.current.applyPreset({ id: 'p1', name: '正面', position: [0, 1, 2], target: [0, 0, 0] } as never);
      result.current.focusOn({ x: 1, z: 2 }, 5, 0);
      result.current.fitToRoom();
      result.current.ensureRoomInView();
      result.current.setSceneFocus({ width: 10, depth: 8, centerX: 0, centerZ: 0 });
      result.current.setSceneFocus(null);
    }).not.toThrow();
    expect(JSON.stringify(options)).toBe(snapshot);
  });

  it('选项缺省或为 null 也不抛错', () => {
    expect(() => renderHook(() => useCameraPresets(null))).not.toThrow();
    expect(() => renderHook(() => useCameraPresets(undefined))).not.toThrow();
  });
});

describe('useSceneZoom 休眠壳', () => {
  it('推近与取消推近都什么也不做', () => {
    const { result } = renderHook(() => useSceneZoom({}));
    expect(() => {
      result.current.zoomToScene({ target: { x: 0, y: 0, z: 0 }, distance: 12 });
      result.current.zoomToScene({ target: { x: 1, y: 2, z: 3 }, distance: 4, clamp: { minDistance: 1, maxDistance: 20 } });
      result.current.cancelSceneZoom();
    }).not.toThrow();
  });
});

describe('推近常量', () => {
  it('保持导出机位与动画共用的那组值', () => {
    expect(SCENE_ZOOM_MS).toBe(600);
    expect(SCENE_ZOOM_ELEVATION_DEG).toBe(42.5);
    expect(SCENE_ZOOM_CLOSER_RATIO).toBe(0.75);
  });
});
