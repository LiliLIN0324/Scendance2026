// @vitest-environment jsdom
/**
 * 评审记录读法护栏（2026-12-05 第十四批）。
 *
 * 为什么补：`use-bingo-snapshot.ts` 零测试。面板头部与审校卡共用这一份本机评审记录，
 * 它坏了两处会一起错：漏监听就看不到别人刚标的分享记号（以为还没送审），
 * 读崩了不回落就会让整块面板白屏。解析逻辑已由 `bingo-status.test.ts` 覆盖，
 * 这里钉编排：挂载读一次、四类事件各重读一次、读抛错回落空快照、卸载后不再响应。
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBingoSnapshot, type BingoSnapshot } from '../lib/bingo-status';
import { REVIEW_MARK_CHANGED_EVENT } from '../lib/review-share';
import { useBingoSnapshot } from './use-bingo-snapshot';

const readBingoSnapshot = vi.fn();

vi.mock('../lib/bingo-status', async () => {
  const actual = await vi.importActual<typeof import('../lib/bingo-status')>('../lib/bingo-status');
  return { ...actual, readBingoSnapshot: (...args: unknown[]) => readBingoSnapshot(...(args as [])) };
});

const marked: BingoSnapshot = {
  phase: 'awaiting',
  plans: [{ key: 'share-1' } as never],
  receipt: null,
};

beforeEach(() => {
  readBingoSnapshot.mockReset();
  readBingoSnapshot.mockReturnValue(marked);
});

afterEach(() => {
  cleanup();
});

describe('useBingoSnapshot', () => {
  it('挂载即读一次本机记录，并把 window.localStorage 交给解析器', () => {
    const { result } = renderHook(() => useBingoSnapshot());
    expect(readBingoSnapshot).toHaveBeenCalledTimes(1);
    expect(readBingoSnapshot).toHaveBeenCalledWith(window.localStorage);
    expect(result.current).toEqual(marked);
  });

  it('收到 storage、分享标记、窗口聚焦、页面可见四类事件各重读一次', () => {
    renderHook(() => useBingoSnapshot());
    expect(readBingoSnapshot).toHaveBeenCalledTimes(1);
    act(() => { window.dispatchEvent(new Event('storage')); });
    expect(readBingoSnapshot).toHaveBeenCalledTimes(2);
    act(() => { window.dispatchEvent(new Event(REVIEW_MARK_CHANGED_EVENT)); });
    expect(readBingoSnapshot).toHaveBeenCalledTimes(3);
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(readBingoSnapshot).toHaveBeenCalledTimes(4);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(readBingoSnapshot).toHaveBeenCalledTimes(5);
  });

  it('读崩了回落空快照，不让面板白屏', () => {
    readBingoSnapshot.mockImplementation(() => { throw new Error('storage 坏了'); });
    const { result } = renderHook(() => useBingoSnapshot());
    expect(result.current).toEqual(emptyBingoSnapshot());
  });

  it('卸载后不再响应事件', () => {
    const { unmount } = renderHook(() => useBingoSnapshot());
    expect(readBingoSnapshot).toHaveBeenCalledTimes(1);
    unmount();
    act(() => { window.dispatchEvent(new Event('storage')); });
    act(() => { window.dispatchEvent(new Event(REVIEW_MARK_CHANGED_EVENT)); });
    act(() => { window.dispatchEvent(new Event('focus')); });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(readBingoSnapshot).toHaveBeenCalledTimes(1);
  });
});
