// @vitest-environment jsdom
/**
 * 外观 Provider 护栏（2026-12-05 第十六批）。
 *
 * 为什么补：`lib/appearance.ts` 的三档解析与存储读写已由 `appearance.test.ts` 覆盖，
 * 但 `appearance-context.tsx` 这层零测试，而它决定两件用户直接看得到的事：
 * - `<body>` 上的暗色 class——设置对话框 portal 到 body，漏挂就是「对话框浅色、画布深色」；
 * - 「跟随系统」档必须真的跟随 OS 明度变化，显式浅色 / 深色时又不能被系统变化带跑；
 * - 卸载必须摘掉 class 与监听，否则营销页 / 登录页残留暗色。
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { APPEARANCE_STORAGE_KEY } from '../lib/appearance';
import {
  APPEARANCE_BODY_DARK_CLASS,
  AppearanceProvider,
  useAppearance,
  useAppearanceOptional,
} from './appearance-context';
import type { ReactNode } from 'react';

type MediaListener = () => void;

function installMatchMedia(initialDark: boolean) {
  const listeners = new Set<MediaListener>();
  const media = {
    matches: initialDark,
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_type: string, listener: MediaListener) => { listeners.add(listener); },
    removeEventListener: (_type: string, listener: MediaListener) => { listeners.delete(listener); },
  };
  Object.defineProperty(window, 'matchMedia', {
    value: vi.fn(() => media as unknown as MediaQueryList),
    configurable: true,
    writable: true,
  });
  return {
    setDark(next: boolean) {
      media.matches = next;
      act(() => { for (const listener of [...listeners]) listener(); });
    },
    size: () => listeners.size,
  };
}

function installStorage() {
  const mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  Object.defineProperty(window, 'localStorage', { value: mem, configurable: true, writable: true });
  return mem;
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <AppearanceProvider>{children}</AppearanceProvider>
);

beforeEach(() => {
  document.body.classList.remove(APPEARANCE_BODY_DARK_CLASS);
});

afterEach(() => {
  cleanup();
  document.body.classList.remove(APPEARANCE_BODY_DARK_CLASS);
  vi.unstubAllGlobals();
});

describe('useAppearance 契约', () => {
  it('缺 Provider 时抛错，不静默降级', () => {
    expect(() => renderHook(() => useAppearance())).toThrow(
      'useAppearance must be used within an AppearanceProvider',
    );
  });

  it('缺 Provider 时 useAppearanceOptional 返回 null 供面板降级', () => {
    const { result } = renderHook(() => useAppearanceOptional());
    expect(result.current).toBeNull();
  });
});

describe('AppearanceProvider 明度落地', () => {
  it('存档为深色时首帧同步挂上 body 暗色 class', () => {
    installMatchMedia(false);
    const mem = installStorage();
    mem.setItem(APPEARANCE_STORAGE_KEY, 'dark');
    const { result } = renderHook(() => useAppearance(), { wrapper });
    expect(result.current.mode).toBe('dark');
    expect(result.current.resolved).toBe('dark');
    expect(result.current.isDark).toBe(true);
    expect(document.body.classList.contains(APPEARANCE_BODY_DARK_CLASS)).toBe(true);
  });

  it('切档位写本机并同步摘掉暗色 class', () => {
    installMatchMedia(true);
    const mem = installStorage();
    const { result } = renderHook(() => useAppearance(), { wrapper });
    expect(result.current.resolved).toBe('dark');
    act(() => { result.current.setMode('light'); });
    expect(result.current.mode).toBe('light');
    expect(result.current.resolved).toBe('light');
    expect(mem.getItem(APPEARANCE_STORAGE_KEY)).toBe('light');
    expect(document.body.classList.contains(APPEARANCE_BODY_DARK_CLASS)).toBe(false);
  });

  it('存档里的非法值回到跟随系统', () => {
    installMatchMedia(false);
    const mem = installStorage();
    mem.setItem(APPEARANCE_STORAGE_KEY, 'sepia');
    const { result } = renderHook(() => useAppearance(), { wrapper });
    expect(result.current.mode).toBe('system');
    expect(result.current.resolved).toBe('light');
  });

  it('卸载时摘掉 body 暗色 class，不给营销页 / 登录页留残留', () => {
    installMatchMedia(true);
    installStorage();
    const { unmount } = renderHook(() => useAppearance(), { wrapper });
    expect(document.body.classList.contains(APPEARANCE_BODY_DARK_CLASS)).toBe(true);
    unmount();
    expect(document.body.classList.contains(APPEARANCE_BODY_DARK_CLASS)).toBe(false);
  });
});

describe('AppearanceProvider 跟随系统', () => {
  it('跟随系统档随 OS 明度翻转', () => {
    const media = installMatchMedia(false);
    installStorage();
    const { result } = renderHook(() => useAppearance(), { wrapper });
    expect(result.current.mode).toBe('system');
    expect(result.current.resolved).toBe('light');
    media.setDark(true);
    expect(result.current.resolved).toBe('dark');
    expect(document.body.classList.contains(APPEARANCE_BODY_DARK_CLASS)).toBe(true);
    media.setDark(false);
    expect(result.current.resolved).toBe('light');
    expect(document.body.classList.contains(APPEARANCE_BODY_DARK_CLASS)).toBe(false);
  });

  it('显式浅色 / 深色不被系统变化带跑', () => {
    const media = installMatchMedia(false);
    const mem = installStorage();
    mem.setItem(APPEARANCE_STORAGE_KEY, 'light');
    const { result } = renderHook(() => useAppearance(), { wrapper });
    media.setDark(true);
    expect(result.current.resolved).toBe('light');
    act(() => { result.current.setMode('dark'); });
    media.setDark(false);
    expect(result.current.resolved).toBe('dark');
  });

  it('卸载时摘掉系统明度监听', () => {
    const media = installMatchMedia(false);
    installStorage();
    const { unmount } = renderHook(() => useAppearance(), { wrapper });
    expect(media.size()).toBe(1);
    unmount();
    expect(media.size()).toBe(0);
  });

  it('没有 matchMedia 的环境按浅色兜底且不抛', () => {
    installStorage();
    Object.defineProperty(window, 'matchMedia', { value: undefined, configurable: true, writable: true });
    const { result } = renderHook(() => useAppearance(), { wrapper });
    expect(result.current.resolved).toBe('light');
    expect(document.body.classList.contains(APPEARANCE_BODY_DARK_CLASS)).toBe(false);
  });
});
