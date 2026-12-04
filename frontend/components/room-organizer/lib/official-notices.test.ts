// @vitest-environment jsdom
/**
 * 官方通知两个 hook 的护栏（2026-12-05 第十三批）。
 *
 * 为什么补：`official-notices.ts` 零测试，而它守的是「红点数字可不可信」：
 * - 未登录不给数据（不拿空列表冒充「没有通知」）；
 * - 过期响应必须丢弃（切账号/刷新后旧请求回来不能盖掉新数据）；
 * - 拉不到就保留旧未读，**不能清零冒充已读**；
 * - 未读扣减不许出现负数；
 * - 已读时间只补一次，不覆盖服务端已给的 readAt。
 *
 * 轮询走 `startVisiblePolling`（第十一批已覆盖），这里用假定时器，不真等 20/60 秒。
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendSession } from '@/lib/backend-session';
import type { OfficialNotice } from '@/lib/workspace-api';

const listOfficialNotices = vi.fn();
const listOfficialUnread = vi.fn();
const markOfficialNoticeRead = vi.fn();

vi.mock('@/lib/workspace-api', () => ({
  listOfficialNotices: (...args: unknown[]) => listOfficialNotices(...args),
  listOfficialUnread: (...args: unknown[]) => listOfficialUnread(...args),
  markOfficialNoticeRead: (...args: unknown[]) => markOfficialNoticeRead(...args),
}));

const controller = {} as BackendSession;

const notice = (id: string, readAt: string | null = null): OfficialNotice => ({
  id,
  kind: 'announcement',
  title: `通知 ${id}`,
  body: '正文',
  link: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  readAt,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

type Notices = typeof import('./official-notices');

async function fresh(): Promise<Notices> {
  vi.resetModules();
  return import('./official-notices');
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  listOfficialNotices.mockReset();
  listOfficialUnread.mockReset();
  markOfficialNoticeRead.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useOfficialNotices', () => {
  it('未登录不给数据，也不去打接口', async () => {
    const { useOfficialNotices } = await fresh();
    const { result } = renderHook(() => useOfficialNotices(controller, ''));
    expect(result.current.notices).toEqual([]);
    expect(result.current.unread).toBe(0);
    expect(result.current.error).toBe('');
    expect(result.current.loading).toBe(false);
    expect(listOfficialNotices).not.toHaveBeenCalled();
    expect(listOfficialUnread).not.toHaveBeenCalled();
  });

  it('登录后拉一次列表与未读数，拉完 loading 归零', async () => {
    const { useOfficialNotices } = await fresh();
    listOfficialNotices.mockResolvedValue([notice('n1'), notice('n2')]);
    listOfficialUnread.mockResolvedValue({ count: 2 });
    const { result } = renderHook(() => useOfficialNotices(controller, 'u1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.notices.map((item) => item.id)).toEqual(['n1', 'n2']);
    expect(result.current.unread).toBe(2);
    expect(result.current.error).toBe('');
    expect(listOfficialNotices).toHaveBeenCalledTimes(1);
  });

  it('拉失败时把错误如实显示出来，不拿空列表冒充没有通知', async () => {
    const { useOfficialNotices } = await fresh();
    listOfficialNotices.mockRejectedValue(new Error('通知拉不下来'));
    listOfficialUnread.mockResolvedValue({ count: 0 });
    const { result } = renderHook(() => useOfficialNotices(controller, 'u1'));
    await waitFor(() => expect(result.current.error).toBe('通知拉不下来'));
    expect(result.current.loading).toBe(false);
  });

  it('切账号后旧请求回来不覆盖新数据（过期响应丢弃）', async () => {
    const { useOfficialNotices } = await fresh();
    const stale = deferred<OfficialNotice[]>();
    const freshList = deferred<OfficialNotice[]>();
    listOfficialNotices
      .mockImplementationOnce(() => stale.promise)
      .mockImplementationOnce(() => freshList.promise);
    listOfficialUnread.mockResolvedValue({ count: 1 });

    const { result, rerender } = renderHook(({ userId }) => useOfficialNotices(controller, userId), {
      initialProps: { userId: 'u1' },
    });
    rerender({ userId: 'u2' });

    await act(async () => { freshList.resolve([notice('new')]); });
    await waitFor(() => expect(result.current.notices.map((item) => item.id)).toEqual(['new']));

    await act(async () => { stale.resolve([notice('old')]); });
    expect(result.current.notices.map((item) => item.id)).toEqual(['new']);
  });

  it('refresh() 触发一次重拉', async () => {
    const { useOfficialNotices } = await fresh();
    listOfficialNotices.mockResolvedValue([notice('n1')]);
    listOfficialUnread.mockResolvedValue({ count: 1 });
    const { result } = renderHook(() => useOfficialNotices(controller, 'u1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(listOfficialNotices).toHaveBeenCalledTimes(1);

    act(() => result.current.refresh());
    await waitFor(() => expect(listOfficialNotices).toHaveBeenCalledTimes(2));
  });
});

describe('useOfficialNotices 的已读动作', () => {
  it('点开一条当场记已读：本地补 readAt、未读减一，并通知徽标刷新', async () => {
    const { useOfficialNotices, useOfficialUnread } = await fresh();
    listOfficialNotices.mockResolvedValue([notice('n1'), notice('n2')]);
    listOfficialUnread.mockResolvedValue({ count: 2 });
    markOfficialNoticeRead.mockResolvedValue({ marked: 1 });

    const noticesHook = renderHook(() => useOfficialNotices(controller, 'u1'));
    const unreadHook = renderHook(() => useOfficialUnread(controller, 'u1'));
    await waitFor(() => expect(noticesHook.result.current.notices).toHaveLength(2));
    await waitFor(() => expect(unreadHook.result.current).toBe(2));
    listOfficialUnread.mockClear();

    act(() => noticesHook.result.current.read('n1'));
    await waitFor(() => expect(noticesHook.result.current.notices[0]!.readAt).not.toBeNull());
    expect(noticesHook.result.current.unread).toBe(1);
    expect(noticesHook.result.current.notices[1]!.readAt).toBeNull();
    // 徽标被通知后自己重拉一次，而不是由列表 hook 替它改数。
    await waitFor(() => expect(listOfficialUnread).toHaveBeenCalled());
  });

  it('已有 readAt 的通知不覆盖服务端给的时间', async () => {
    const { useOfficialNotices } = await fresh();
    listOfficialNotices.mockResolvedValue([notice('n1', '2026-11-30T08:00:00.000Z')]);
    listOfficialUnread.mockResolvedValue({ count: 1 });
    markOfficialNoticeRead.mockResolvedValue({ marked: 1 });
    const { result } = renderHook(() => useOfficialNotices(controller, 'u1'));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));

    act(() => result.current.read('n1'));
    await waitFor(() => expect(markOfficialNoticeRead).toHaveBeenCalledWith(controller, 'n1'));
    expect(result.current.notices[0]!.readAt).toBe('2026-11-30T08:00:00.000Z');
  });

  it('未读数不会扣成负数', async () => {
    const { useOfficialNotices } = await fresh();
    listOfficialNotices.mockResolvedValue([notice('n1')]);
    listOfficialUnread.mockResolvedValue({ count: 0 });
    markOfficialNoticeRead.mockResolvedValue({ marked: 1 });
    const { result } = renderHook(() => useOfficialNotices(controller, 'u1'));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));

    act(() => result.current.read('n1'));
    await waitFor(() => expect(result.current.notices[0]!.readAt).not.toBeNull());
    expect(result.current.unread).toBe(0);
  });

  it('记已读失败时本地不动（不假装已读）', async () => {
    const { useOfficialNotices } = await fresh();
    listOfficialNotices.mockResolvedValue([notice('n1')]);
    listOfficialUnread.mockResolvedValue({ count: 1 });
    markOfficialNoticeRead.mockRejectedValue(new Error('网络失败'));
    const { result } = renderHook(() => useOfficialNotices(controller, 'u1'));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));

    act(() => result.current.read('n1'));
    await waitFor(() => expect(markOfficialNoticeRead).toHaveBeenCalled());
    expect(result.current.notices[0]!.readAt).toBeNull();
    expect(result.current.unread).toBe(1);
  });

  it('已经读过的通知再点开一次：未读不再多扣', async () => {
    const { useOfficialNotices } = await fresh();
    listOfficialNotices.mockResolvedValue([notice('n1', '2026-11-30T08:00:00.000Z'), notice('n2')]);
    listOfficialUnread.mockResolvedValue({ count: 1 });
    markOfficialNoticeRead.mockResolvedValue({ marked: 1 });
    const { result } = renderHook(() => useOfficialNotices(controller, 'u1'));
    await waitFor(() => expect(result.current.notices).toHaveLength(2));

    act(() => result.current.read('n1'));
    await waitFor(() => expect(markOfficialNoticeRead).toHaveBeenCalledWith(controller, 'n1'));
    expect(result.current.unread).toBe(1);
    expect(result.current.notices[0]!.readAt).toBe('2026-11-30T08:00:00.000Z');
  });

  it('同一条连点两次：未读只扣一次', async () => {
    const { useOfficialNotices } = await fresh();
    listOfficialNotices.mockResolvedValue([notice('n1'), notice('n2')]);
    listOfficialUnread.mockResolvedValue({ count: 2 });
    markOfficialNoticeRead.mockResolvedValue({ marked: 1 });
    const { result } = renderHook(() => useOfficialNotices(controller, 'u1'));
    await waitFor(() => expect(result.current.notices).toHaveLength(2));

    act(() => {
      result.current.read('n1');
      result.current.read('n1');
    });
    await waitFor(() => expect(markOfficialNoticeRead).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.notices[0]!.readAt).not.toBeNull());
    expect(result.current.unread).toBe(1);
  });

  it('本地列表里没有这条 id（过期条目）：未读不扣', async () => {
    const { useOfficialNotices } = await fresh();
    listOfficialNotices.mockResolvedValue([notice('n1')]);
    listOfficialUnread.mockResolvedValue({ count: 1 });
    markOfficialNoticeRead.mockResolvedValue({ marked: 1 });
    const { result } = renderHook(() => useOfficialNotices(controller, 'u1'));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));

    act(() => result.current.read('gone'));
    await waitFor(() => expect(markOfficialNoticeRead).toHaveBeenCalledWith(controller, 'gone'));
    expect(result.current.unread).toBe(1);
    expect(result.current.notices).toHaveLength(1);
  });
});

describe('useOfficialUnread', () => {
  it('未登录就是 0，且不去打接口', async () => {
    const { useOfficialUnread } = await fresh();
    const { result } = renderHook(() => useOfficialUnread(controller, ''));
    expect(result.current).toBe(0);
    expect(listOfficialUnread).not.toHaveBeenCalled();
  });

  it('拉不到就保留旧未读，不清零冒充已读', async () => {
    const { useOfficialUnread } = await fresh();
    listOfficialUnread.mockResolvedValueOnce({ count: 3 });
    const { result, rerender } = renderHook(({ userId }) => useOfficialUnread(controller, userId), {
      initialProps: { userId: 'u1' },
    });
    await waitFor(() => expect(result.current).toBe(3));

    // 换账号触发重拉，这次失败：旧值必须留着。
    listOfficialUnread.mockRejectedValueOnce(new Error('拉不到'));
    rerender({ userId: 'u2' });
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBe(3);
  });

  it('notifyOfficialChanged 后徽标自己重拉一次', async () => {
    const { useOfficialUnread, notifyOfficialChanged } = await fresh();
    listOfficialUnread.mockResolvedValue({ count: 1 });
    const { result } = renderHook(() => useOfficialUnread(controller, 'u1'));
    await waitFor(() => expect(result.current).toBe(1));
    expect(listOfficialUnread).toHaveBeenCalledTimes(1);

    listOfficialUnread.mockResolvedValue({ count: 4 });
    act(() => notifyOfficialChanged());
    await waitFor(() => expect(result.current).toBe(4));
  });
});
