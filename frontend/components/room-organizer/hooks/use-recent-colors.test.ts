// @vitest-environment jsdom
/**
 * 最近用色护栏（2026-12-05 第十五批）。
 *
 * 为什么补：`use-recent-colors.ts` 零测试。它是自由取色输入的持久化 LRU，
 * 坏了两种表现都很难查：重复色不断堆积把真正的最近色挤掉；存档写坏一次后
 * 整个面板取不到历史色。钉住：最近在前、大小写归一后去重、按 max 截断、
 * 存档脏数据（坏 JSON / 非数组 / 非字符串项）一律回落空而不是崩、落盘失败不抛。
 *
 * 本机 jsdom 只注入 sessionStorage（`window.localStorage` 是 undefined 占位），
 * 用仓库自带的 `MemoryStorage` 基座顶上。
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../../../lib/test-support-memory-storage';
import { useRecentColors } from './use-recent-colors';

const STORAGE_KEY = 'standalone-room-organizer-recent-colors';
let mem: MemoryStorage;

beforeEach(() => {
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  Object.defineProperty(window, 'localStorage', { value: mem, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useRecentColors', () => {
  it('没有存档时从空开始', () => {
    const { result } = renderHook(() => useRecentColors());
    expect(result.current.recent).toEqual([]);
  });

  it('推入的颜色最近在前，并落到本机存档', () => {
    const { result } = renderHook(() => useRecentColors());
    act(() => { result.current.pushColor('#ff0000'); });
    act(() => { result.current.pushColor('#00ff00'); });
    expect(result.current.recent).toEqual(['#00ff00', '#ff0000']);
    expect(JSON.parse(mem.getItem(STORAGE_KEY)!)).toEqual(['#00ff00', '#ff0000']);
  });

  it('重复颜色去重（不分大小写）并提到最前', () => {
    const { result } = renderHook(() => useRecentColors());
    act(() => { result.current.pushColor('#aabbcc'); });
    act(() => { result.current.pushColor('#112233'); });
    act(() => { result.current.pushColor('#AABBCC'); });
    expect(result.current.recent).toEqual(['#aabbcc', '#112233']);
  });

  it('超过上限截断，默认留 8 个', () => {
    const { result } = renderHook(() => useRecentColors());
    for (let index = 0; index < 10; index += 1) act(() => { result.current.pushColor(`#00000${index}`); });
    expect(result.current.recent).toHaveLength(8);
    expect(result.current.recent[0]).toBe('#000009');
    const custom = renderHook(() => useRecentColors({ max: 2 }));
    act(() => { custom.result.current.pushColor('#111111'); });
    act(() => { custom.result.current.pushColor('#222222'); });
    act(() => { custom.result.current.pushColor('#333333'); });
    expect(custom.result.current.recent).toEqual(['#333333', '#222222']);
  });

  it('存档里的脏数据一律回落空：坏 JSON、非数组、非字符串项', () => {
    mem.setItem(STORAGE_KEY, '{ not json');
    expect(renderHook(() => useRecentColors()).result.current.recent).toEqual([]);
    cleanup();
    mem.setItem(STORAGE_KEY, JSON.stringify({ nope: true }));
    expect(renderHook(() => useRecentColors()).result.current.recent).toEqual([]);
    cleanup();
    mem.setItem(STORAGE_KEY, JSON.stringify(['#ffffff', 42, null, '#000000']));
    expect(renderHook(() => useRecentColors()).result.current.recent).toEqual(['#ffffff', '#000000']);
  });

  it('存档比上限长时读回按上限截断', () => {
    mem.setItem(STORAGE_KEY, JSON.stringify(['#1', '#2', '#3', '#4']));
    expect(renderHook(() => useRecentColors({ max: 2 })).result.current.recent).toEqual(['#1', '#2']);
  });

  it('落盘失败（配额满）不抛错，界面照常用', () => {
    vi.spyOn(MemoryStorage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    const { result } = renderHook(() => useRecentColors());
    expect(() => act(() => { result.current.pushColor('#abcdef'); })).not.toThrow();
    expect(result.current.recent).toEqual(['#abcdef']);
  });
});
