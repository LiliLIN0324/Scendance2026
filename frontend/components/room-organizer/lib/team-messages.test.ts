// @vitest-environment jsdom
/**
 * 团队消息两个 hook 的护栏（2026-12-05 第十四批）。
 *
 * 为什么补：`team-messages.ts` 零测试，而它守的是「红点数字可不可信」与「草稿会不会丢」：
 * - 未登录 / 没团队不给红点（不拿空 Map 冒充「没人找你」）；
 * - 未读拉不到要保留旧值，**不能清零冒充已读**；
 * - 同一团队同一人的多个组件共用一份未读，只拉一次、不各挂一个定时器；
 * - 公开频道的广播信号要节流，否则会被灌成无限请求；
 * - 频道连上后轮询降到兜底频率，断开回落；
 * - 私信里收到对方消息当场标已读，并喊一声让头像红点一起重拉；
 * - 切对话对象后旧请求回来不能盖掉新对话；
 * - 发送失败要留下草稿（返回 false），成功才重拉。
 *
 * 轮询（`startVisiblePolling`，第十一批已覆盖）与广播（`realtime-signal`）都桩掉，
 * 这里只验编排；模块级共享状态用 `vi.resetModules()` + 动态 import 逐用例重置。
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendSession } from '@/lib/backend-session';
import type { TeamMessage } from '@/lib/workspace-api';

const listTeamMessages = vi.fn();
const listTeamUnread = vi.fn();
const markTeamMessagesRead = vi.fn();
const sendTeamMessage = vi.fn();

vi.mock('@/lib/workspace-api', () => ({
  listTeamMessages: (...args: unknown[]) => listTeamMessages(...(args as [])),
  listTeamUnread: (...args: unknown[]) => listTeamUnread(...(args as [])),
  markTeamMessagesRead: (...args: unknown[]) => markTeamMessagesRead(...(args as [])),
  sendTeamMessage: (...args: unknown[]) => sendTeamMessage(...(args as [])),
}));

type SignalHandler = (event: string, payload: Record<string, unknown>) => void;
const signalHandlers = new Map<string, Set<SignalHandler>>();
let live = false;

vi.mock('./realtime-signal', () => ({
  subscribeUserSignals: (userId: string, handler: SignalHandler) => {
    const handlers = signalHandlers.get(userId) ?? new Set<SignalHandler>();
    handlers.add(handler);
    signalHandlers.set(userId, handlers);
    return () => { handlers.delete(handler); };
  },
  useSignalsLive: () => live,
}));

const polls: Array<{ cb: () => void; ms: number; stopped: boolean }> = [];
vi.mock('./visible-polling', () => ({
  startVisiblePolling: (cb: () => void, ms: number) => {
    const record = { cb, ms, stopped: false };
    polls.push(record);
    return () => { record.stopped = true; };
  },
}));

const controller = {} as BackendSession;

const message = (over: Partial<TeamMessage> = {}): TeamMessage => ({
  id: 'm1',
  fromUserId: 'peer',
  toUserId: 'me',
  body: '你好',
  createdAt: '2026-12-01T00:00:00.000Z',
  readAt: null,
  ...over,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

type TeamMessages = typeof import('./team-messages');

async function fresh(): Promise<TeamMessages> {
  vi.resetModules();
  return import('./team-messages');
}

function fireSignal(userId: string, event: string, payload: Record<string, unknown> = {}): void {
  for (const handler of [...(signalHandlers.get(userId) ?? [])]) handler(event, payload);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(1_000_000);
  listTeamMessages.mockReset();
  listTeamUnread.mockReset();
  markTeamMessagesRead.mockReset();
  sendTeamMessage.mockReset();
  signalHandlers.clear();
  polls.length = 0;
  live = false;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useTeamUnread', () => {
  it('没登录或没团队时不打接口，也没有红点', async () => {
    const { useTeamUnread } = await fresh();
    const anonymous = renderHook(() => useTeamUnread(controller, 'studio-1', ''));
    const noStudio = renderHook(() => useTeamUnread(controller, '', 'me'));
    expect(anonymous.result.current.size).toBe(0);
    expect(noStudio.result.current.size).toBe(0);
    expect(listTeamUnread).not.toHaveBeenCalled();
    expect(polls).toHaveLength(0);
  });

  it('登录后拉一次未读，红点按人给到订阅者，轮询 20 秒', async () => {
    const { useTeamUnread } = await fresh();
    listTeamUnread.mockResolvedValue([{ userId: 'peer', count: 3 }]);
    const { result } = renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    await waitFor(() => expect(result.current.get('peer')).toBe(3));
    expect(listTeamUnread).toHaveBeenCalledTimes(1);
    expect(polls.at(-1)?.ms).toBe(20_000);
  });

  it('未读拉不到时保留旧红点，不清零冒充已读', async () => {
    const { useTeamUnread, notifyUnreadChanged } = await fresh();
    listTeamUnread
      .mockResolvedValueOnce([{ userId: 'peer', count: 2 }])
      .mockRejectedValueOnce(new Error('500'));
    const { result } = renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    await waitFor(() => expect(result.current.get('peer')).toBe(2));
    await act(async () => { notifyUnreadChanged(); });
    await waitFor(() => expect(listTeamUnread).toHaveBeenCalledTimes(2));
    expect(result.current.get('peer')).toBe(2);
  });

  it('同一团队同一人的两个组件共用一份未读，只拉一次', async () => {
    const { useTeamUnread } = await fresh();
    listTeamUnread.mockResolvedValue([{ userId: 'peer', count: 1 }]);
    const first = renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    const second = renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    await waitFor(() => expect(first.result.current.get('peer')).toBe(1));
    expect(second.result.current.get('peer')).toBe(1);
    expect(listTeamUnread).toHaveBeenCalledTimes(1);
  });

  it('不同团队互不串台', async () => {
    const { useTeamUnread } = await fresh();
    listTeamUnread.mockImplementation(async (_session: unknown, studioId: string) =>
      studioId === 'studio-1' ? [{ userId: 'p1', count: 1 }] : [{ userId: 'p2', count: 9 }]);
    const first = renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    const second = renderHook(() => useTeamUnread(controller, 'studio-2', 'me'));
    await waitFor(() => {
      expect(first.result.current.get('p1')).toBe(1);
      expect(second.result.current.get('p2')).toBe(9);
    });
    expect(first.result.current.get('p2')).toBeUndefined();
  });

  it('收到别人发来的消息重拉；2 秒内连发被节流', async () => {
    const { useTeamUnread } = await fresh();
    listTeamUnread.mockResolvedValue([{ userId: 'peer', count: 1 }]);
    renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    await waitFor(() => expect(listTeamUnread).toHaveBeenCalledTimes(1));
    act(() => fireSignal('me', 'message', { studioId: 'studio-1' }));
    await waitFor(() => expect(listTeamUnread).toHaveBeenCalledTimes(2));
    act(() => fireSignal('me', 'message', { studioId: 'studio-1' }));
    expect(listTeamUnread).toHaveBeenCalledTimes(2);
    act(() => { vi.advanceTimersByTime(2_500); });
    act(() => fireSignal('me', 'message', { studioId: 'studio-1' }));
    await waitFor(() => expect(listTeamUnread).toHaveBeenCalledTimes(3));
  });

  it('别的团队、别人的私信与非消息信号都不触发重拉', async () => {
    const { useTeamUnread } = await fresh();
    listTeamUnread.mockResolvedValue([]);
    renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    await waitFor(() => expect(listTeamUnread).toHaveBeenCalledTimes(1));
    act(() => fireSignal('me', 'message', { studioId: 'other' }));
    act(() => fireSignal('me', 'message', { studioId: 'studio-1', toUserId: 'someone-else' }));
    act(() => fireSignal('me', 'message-read', { studioId: 'studio-1', byUserId: 'peer' }));
    expect(listTeamUnread).toHaveBeenCalledTimes(1);
  });

  it('频道连上后轮询降到 60 秒兜底，断开回落 20 秒', async () => {
    const { useTeamUnread } = await fresh();
    listTeamUnread.mockResolvedValue([]);
    const { rerender } = renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    await waitFor(() => expect(polls).toHaveLength(1));
    expect(polls[0]!.ms).toBe(20_000);
    live = true;
    rerender();
    await waitFor(() => expect(polls).toHaveLength(2));
    expect(polls[1]!.ms).toBe(60_000);
    expect(polls[0]!.stopped).toBe(true);
    live = false;
    rerender();
    await waitFor(() => expect(polls).toHaveLength(3));
    expect(polls[2]!.ms).toBe(20_000);
  });

  it('全部卸载后停掉轮询，不留后台定时器', async () => {
    const { useTeamUnread } = await fresh();
    listTeamUnread.mockResolvedValue([]);
    const { unmount } = renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    await waitFor(() => expect(polls).toHaveLength(1));
    unmount();
    expect(polls[0]!.stopped).toBe(true);
  });
});

describe('useTeamThread', () => {
  it('团队 / 对端 / 自己三缺一就不拉，消息清空', async () => {
    const { useTeamThread } = await fresh();
    const { result } = renderHook(() => useTeamThread(controller, '', 'peer', 'me'));
    expect(result.current.messages).toEqual([]);
    expect(result.current.error).toBe('');
    expect(listTeamMessages).not.toHaveBeenCalled();
  });

  it('打开拉一次；有发给自己的未读就当场标已读，并让头像红点一起重拉', async () => {
    const { useTeamThread, useTeamUnread } = await fresh();
    listTeamUnread.mockResolvedValue([{ userId: 'peer', count: 1 }]);
    listTeamMessages.mockResolvedValue([message()]);
    markTeamMessagesRead.mockResolvedValue(undefined);
    const unread = renderHook(() => useTeamUnread(controller, 'studio-1', 'me'));
    await waitFor(() => expect(unread.result.current.get('peer')).toBe(1));
    const thread = renderHook(() => useTeamThread(controller, 'studio-1', 'peer', 'me'));
    await waitFor(() => expect(thread.result.current.messages).toHaveLength(1));
    expect(markTeamMessagesRead).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(listTeamUnread).toHaveBeenCalledTimes(2));
  });

  it('没有发给自己的未读就不标已读', async () => {
    const { useTeamThread } = await fresh();
    listTeamMessages.mockResolvedValue([
      message({ id: 'mine', toUserId: 'peer' }),
      message({ id: 'read', readAt: '2026-12-01T01:00:00.000Z' }),
    ]);
    const { result } = renderHook(() => useTeamThread(controller, 'studio-1', 'peer', 'me'));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    expect(markTeamMessagesRead).not.toHaveBeenCalled();
  });

  it('拉失败如实显示 error，不拿空列表冒充「没有消息」', async () => {
    const { useTeamThread } = await fresh();
    listTeamMessages.mockRejectedValue(new Error('消息拉不下来'));
    const { result } = renderHook(() => useTeamThread(controller, 'studio-1', 'peer', 'me'));
    await waitFor(() => expect(result.current.error).toBe('消息拉不下来'));
    expect(result.current.messages).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it('切对话对象后旧请求回来不覆盖新对话', async () => {
    const { useTeamThread } = await fresh();
    const first = deferred<TeamMessage[]>();
    const second = deferred<TeamMessage[]>();
    listTeamMessages.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const { result, rerender } = renderHook(
      ({ peer }: { peer: string }) => useTeamThread(controller, 'studio-1', peer, 'me'),
      { initialProps: { peer: 'peer-a' } },
    );
    rerender({ peer: 'peer-b' });
    await act(async () => { second.resolve([message({ id: 'm-new', fromUserId: 'peer-b' })]); });
    await waitFor(() => expect(result.current.messages[0]?.id).toBe('m-new'));
    await act(async () => { first.resolve([message({ id: 'm-old', fromUserId: 'peer-a' })]); });
    expect(result.current.messages.map((item) => item.id)).toEqual(['m-new']);
  });

  it('发送成功：返回 true、去首尾空白、重拉列表', async () => {
    const { useTeamThread } = await fresh();
    listTeamMessages.mockResolvedValue([message()]);
    sendTeamMessage.mockResolvedValue(undefined);
    const { result } = renderHook(() => useTeamThread(controller, 'studio-1', 'peer', 'me'));
    await waitFor(() => expect(listTeamMessages).toHaveBeenCalledTimes(1));
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.send('  你好  '); });
    expect(ok).toBe(true);
    expect(sendTeamMessage).toHaveBeenCalledWith(
      controller,
      'studio-1',
      expect.objectContaining({ peerId: 'peer', body: '你好' }),
    );
    expect(listTeamMessages).toHaveBeenCalledTimes(2);
    expect(result.current.sending).toBe(false);
  });

  it('发送失败：返回 false、error 落地、原消息留着好让人改了再发', async () => {
    const { useTeamThread } = await fresh();
    listTeamMessages.mockResolvedValue([message()]);
    sendTeamMessage.mockRejectedValue(new Error('这条没发出去'));
    const { result } = renderHook(() => useTeamThread(controller, 'studio-1', 'peer', 'me'));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.send('你好'); });
    expect(ok).toBe(false);
    expect(result.current.error).toBe('这条没发出去');
    expect(result.current.messages).toHaveLength(1);
  });

  it('空白内容不发送', async () => {
    const { useTeamThread } = await fresh();
    listTeamMessages.mockResolvedValue([]);
    const { result } = renderHook(() => useTeamThread(controller, 'studio-1', 'peer', 'me'));
    await waitFor(() => expect(listTeamMessages).toHaveBeenCalledTimes(1));
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.send('   '); });
    expect(ok).toBe(false);
    expect(sendTeamMessage).not.toHaveBeenCalled();
  });

  it('refresh() 触发重拉', async () => {
    const { useTeamThread } = await fresh();
    listTeamMessages.mockResolvedValue([]);
    const { result } = renderHook(() => useTeamThread(controller, 'studio-1', 'peer', 'me'));
    await waitFor(() => expect(listTeamMessages).toHaveBeenCalledTimes(1));
    act(() => { result.current.refresh(); });
    await waitFor(() => expect(listTeamMessages).toHaveBeenCalledTimes(2));
  });

  it('对端发来消息或对方已读时提前重拉；别的团队信号不重拉', async () => {
    const { useTeamThread } = await fresh();
    listTeamMessages.mockResolvedValue([]);
    renderHook(() => useTeamThread(controller, 'studio-1', 'peer', 'me'));
    await waitFor(() => expect(listTeamMessages).toHaveBeenCalledTimes(1));
    act(() => fireSignal('me', 'message', { studioId: 'studio-1', fromUserId: 'peer' }));
    await waitFor(() => expect(listTeamMessages).toHaveBeenCalledTimes(2));
    act(() => fireSignal('me', 'message-read', { studioId: 'studio-1', byUserId: 'peer' }));
    await waitFor(() => expect(listTeamMessages).toHaveBeenCalledTimes(3));
    act(() => fireSignal('me', 'message', { studioId: 'other', fromUserId: 'peer' }));
    act(() => fireSignal('me', 'message', { studioId: 'studio-1', fromUserId: 'someone-else' }));
    expect(listTeamMessages).toHaveBeenCalledTimes(3);
  });

  it('开着对话时每 5 秒补一次', async () => {
    const { useTeamThread } = await fresh();
    listTeamMessages.mockResolvedValue([]);
    renderHook(() => useTeamThread(controller, 'studio-1', 'peer', 'me'));
    await waitFor(() => expect(polls.length).toBeGreaterThan(0));
    expect(polls.at(-1)?.ms).toBe(5_000);
  });
});
