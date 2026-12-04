// @vitest-environment jsdom
/**
 * 云端归档接线护栏（2026-12-05 第十六批）。
 *
 * 为什么补：这是唯一会把用户原件搬上云的路，零测试。铁律写在源码头：
 * 「transport 为 null 时不发起任何上传，也不报告成功；队列任务只在本机积累，
 * 原件留在原处，等通道接通后由 drain 续传」。破了就是丢资料或谎报已归档。
 * 护栏覆盖：通道未上线 / 未登录 / 面板未开启时一律不上传；账号切换立刻停旧 drain
 * 且旧账号的上传不得继承到新账号；能力探测失败不把后端 code 贴到面板；
 * 入队的空文件与未登录必须如实抛错；counts 与保存状态上报不得串台。
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCloudArchive } from './use-cloud-archive';
import type { ArchiveJob, ArchiveScope } from '../lib/archive-queue';
import type { CloudArchiveTransport, CloudCapabilities } from '../lib/cloud-archive';

const mocks = vi.hoisted(() => ({
  backendFailureText: vi.fn(),
  findAholoAsset: vi.fn(),
  aholoAssetUrl: vi.fn(),
  resolveCloudArchiveTransport: vi.fn(),
  createDirectArchiveUpload: vi.fn(),
  reportUploads: vi.fn(),
  queue: {
    inventory: vi.fn(),
    subscribe: vi.fn(),
    stop: vi.fn(),
    drain: vi.fn(),
    enqueue: vi.fn(),
  },
}));

vi.mock('@/lib/backend-session', () => ({ backendFailureText: mocks.backendFailureText }));
vi.mock('../lib/aholo-assets', () => ({
  findAholoAsset: mocks.findAholoAsset,
  aholoAssetUrl: mocks.aholoAssetUrl,
}));
vi.mock('../lib/archive-queue', () => ({ sharedArchiveQueue: mocks.queue }));
vi.mock('../lib/cloud-archive', () => ({
  CLOUD_ARCHIVE_UNAVAILABLE_MESSAGE: '云端归档通道尚未上线，素材只留在本机。',
  resolveCloudArchiveTransport: mocks.resolveCloudArchiveTransport,
  createDirectArchiveUpload: mocks.createDirectArchiveUpload,
}));
vi.mock('../lib/save-status', () => ({ reportUploads: mocks.reportUploads }));


const upload = vi.fn();
const getCloudCapabilities = vi.fn();
const transport = { getCloudCapabilities } as unknown as CloudArchiveTransport;

function job(state: ArchiveJob['state'], over: Partial<ArchiveJob> = {}): ArchiveJob {
  return {
    key: `key-${state}-${over.localId ?? ''}`,
    scope: { userId: 'u1' },
    localId: `local-${state}`,
    requestId: 'request-1',
    name: '原图.png',
    kind: 'photo',
    bytes: 12,
    state,
    progress: 0,
    attempts: 0,
    ...over,
  };
}

let queueListener: (() => void) | null = null;
const unsubscribe = vi.fn();

function render(options: Partial<Parameters<typeof useCloudArchive>[0]> = {}) {
  return renderHook((props: Parameters<typeof useCloudArchive>[0]) => useCloudArchive(props), {
    initialProps: {
      controller: {} as never,
      userId: 'u1',
      enabled: true,
      ...options,
    } as Parameters<typeof useCloudArchive>[0],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  queueListener = null;
  mocks.resolveCloudArchiveTransport.mockReturnValue(transport);
  mocks.createDirectArchiveUpload.mockReturnValue(upload);
  mocks.backendFailureText.mockImplementation((error: unknown) => `人话：${(error as Error).message}`);
  mocks.queue.inventory.mockResolvedValue([]);
  mocks.queue.subscribe.mockImplementation((listener: () => void) => { queueListener = listener; return unsubscribe; });
  mocks.queue.drain.mockResolvedValue(undefined);
  mocks.queue.enqueue.mockImplementation(async (input: Record<string, unknown>) => job('pending', input as Partial<ArchiveJob>));
  mocks.findAholoAsset.mockReturnValue(undefined);
  mocks.aholoAssetUrl.mockReturnValue('');
});

afterEach(() => {
  cleanup();
});

describe('通道未上线 / 未登录时不上传', () => {
  it('transport 为 null：给出不可用文案、仍读本机队列、绝不 drain', async () => {
    mocks.resolveCloudArchiveTransport.mockReturnValue(null);
    mocks.queue.inventory.mockResolvedValue([job('pending')]);
    const { result } = render();
    await waitFor(() => expect(result.current.jobs).toHaveLength(1));
    expect(result.current.transport).toBeNull();
    expect(result.current.unavailableMessage).toBe('云端归档通道尚未上线，素材只留在本机。');
    expect(result.current.capabilities).toBeNull();
    expect(mocks.queue.drain).not.toHaveBeenCalled();
    expect(mocks.createDirectArchiveUpload).not.toHaveBeenCalled();
  });

  it('未登录：scope 为空、不读队列、不 drain', async () => {
    const { result } = render({ userId: null });
    await waitFor(() => expect(result.current.scope).toBeNull());
    expect(result.current.jobs).toEqual([]);
    expect(mocks.queue.inventory).not.toHaveBeenCalled();
    expect(mocks.queue.drain).not.toHaveBeenCalled();
    expect(result.current.unavailableMessage).toBeNull();
  });

  it('未登录时入队如实抛错，本机原件保留', async () => {
    const { result } = render({ userId: null });
    await expect(result.current.enqueueFile({
      localId: 'l1', name: '原图.png', kind: 'photo', file: new Blob(['x']),
    })).rejects.toThrow('未登录，云端归档不可用；本机原件保留。');
    expect(mocks.queue.enqueue).not.toHaveBeenCalled();
  });
});

describe('能力探测是惰性的', () => {
  it('挂载时不偷偷发请求', async () => {
    render();
    await waitFor(() => expect(mocks.queue.inventory).toHaveBeenCalled());
    expect(getCloudCapabilities).not.toHaveBeenCalled();
  });

  it('通道未上线 / 未登录 / 面板未开启时查询也不发请求', async () => {
    mocks.resolveCloudArchiveTransport.mockReturnValue(null);
    const off = render();
    await act(async () => { await off.result.current.queryCapabilities(); });
    expect(getCloudCapabilities).not.toHaveBeenCalled();

    cleanup();
    const loggedOut = render({ userId: null });
    await act(async () => { await loggedOut.result.current.queryCapabilities(); });
    expect(getCloudCapabilities).not.toHaveBeenCalled();

    cleanup();
    const disabled = render({ enabled: false });
    await act(async () => { await disabled.result.current.queryCapabilities(); });
    expect(getCloudCapabilities).not.toHaveBeenCalled();
  });

  it('成功时写入 capabilities 并清掉旧错误', async () => {
    const capabilities = { archive: true } as unknown as CloudCapabilities;
    getCloudCapabilities.mockResolvedValue(capabilities);
    const { result } = render();
    await act(async () => { await result.current.queryCapabilities(); });
    expect(result.current.capabilities).toBe(capabilities);
    expect(result.current.capabilityError).toBeNull();
  });

  it('失败时清空 capabilities，错误转人话、不贴后端 code', async () => {
    getCloudCapabilities.mockRejectedValue(new Error('ARCHIVE_FORBIDDEN'));
    const { result } = render();
    await act(async () => { await result.current.queryCapabilities(); });
    expect(result.current.capabilities).toBeNull();
    expect(result.current.capabilityError).toBe('人话：ARCHIVE_FORBIDDEN');
    expect(mocks.backendFailureText).toHaveBeenCalled();
  });
});

describe('账号 / 工作室切换', () => {
  it('切换时立刻停旧 drain、清空旧视图并重读新 scope', async () => {
    mocks.queue.inventory.mockImplementation(async (scope: ArchiveScope) => (
      scope.userId === 'u1' ? [job('pending')] : [job('uploaded', { localId: 'other' })]
    ));
    const { result, rerender } = render({ enabled: false });
    await waitFor(() => expect(result.current.jobs).toHaveLength(1));
    mocks.queue.stop.mockClear();
    rerender({ controller: {} as never, userId: 'u2', enabled: false });
    await waitFor(() => expect(result.current.jobs[0]?.state).toBe('uploaded'));
    expect(mocks.queue.stop).toHaveBeenCalled();
    expect(result.current.scope).toEqual({ userId: 'u2' });
    expect(mocks.queue.inventory).toHaveBeenLastCalledWith({ userId: 'u2' });
  });

  it('旧账号的 drain 续传判定在切换后失效', async () => {
    mocks.queue.inventory.mockResolvedValue([job('pending')]);
    mocks.queue.drain.mockReturnValue(new Promise<void>(() => {}));
    const { rerender } = render();
    await waitFor(() => expect(mocks.queue.drain).toHaveBeenCalled());
    const current = mocks.queue.drain.mock.calls[0][2] as () => boolean;
    expect(current()).toBe(true);
    rerender({ controller: {} as never, userId: 'u2', enabled: true });
    expect(current()).toBe(false);
  });
});

describe('自动补传', () => {
  it('面板未开启时不 drain', async () => {
    mocks.queue.inventory.mockResolvedValue([job('pending')]);
    const { result } = render({ enabled: false });
    await waitFor(() => expect(result.current.jobs).toHaveLength(1));
    expect(mocks.queue.drain).not.toHaveBeenCalled();
    expect(result.current.draining).toBe(false);
  });

  it('有未完成任务且通道可用时 drain 一次，结束后 draining 归零', async () => {
    mocks.queue.inventory.mockResolvedValue([job('pending')]);
    const { result } = render();
    await waitFor(() => expect(mocks.queue.drain).toHaveBeenCalledTimes(1));
    expect(mocks.queue.drain.mock.calls[0][0]).toEqual({ userId: 'u1' });
    expect(mocks.queue.drain.mock.calls[0][1]).toBe(upload);
    await waitFor(() => expect(result.current.draining).toBe(false));
  });

  it('全部已上传时不 drain', async () => {
    mocks.queue.inventory.mockResolvedValue([job('uploaded')]);
    const { result } = render();
    await waitFor(() => expect(result.current.jobs).toHaveLength(1));
    expect(mocks.queue.drain).not.toHaveBeenCalled();
  });

  it('队列广播触发重读，卸载后退订', async () => {
    mocks.queue.inventory.mockResolvedValue([job('pending')]);
    const { result, unmount } = render({ enabled: false });
    await waitFor(() => expect(result.current.jobs).toHaveLength(1));
    mocks.queue.inventory.mockResolvedValue([job('pending'), job('failed', { localId: 'b' })]);
    await act(async () => { queueListener?.(); });
    await waitFor(() => expect(result.current.jobs).toHaveLength(2));
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });
});

describe('counts 与保存状态上报', () => {
  it('五种状态各自计数', async () => {
    mocks.queue.inventory.mockResolvedValue([
      job('pending'), job('pending', { localId: 'b' }), job('uploading'),
      job('failed'), job('needs-file'), job('uploaded'), job('uploaded', { localId: 'c' }),
    ]);
    const { result } = render({ enabled: false });
    await waitFor(() => expect(result.current.jobs).toHaveLength(7));
    expect(result.current.counts).toEqual({ pending: 2, uploading: 1, failed: 1, needsFile: 1, uploaded: 2 });
  });

  it('有 statusScope 时上报未完成数；上传中才报活动数', async () => {
    mocks.queue.inventory.mockResolvedValue([job('pending'), job('pending', { localId: 'b' }), job('uploaded')]);
    mocks.queue.drain.mockReturnValue(new Promise<void>(() => {}));
    const { result } = render({ statusScope: 'project-1' });
    await waitFor(() => expect(result.current.draining).toBe(true));
    expect(mocks.reportUploads).toHaveBeenLastCalledWith('project-1', 1, 2);
  });

  it('没有 statusScope 时不上报', async () => {
    mocks.queue.inventory.mockResolvedValue([job('pending')]);
    const { result } = render({ enabled: false });
    await waitFor(() => expect(result.current.jobs).toHaveLength(1));
    expect(mocks.reportUploads).not.toHaveBeenCalled();
  });
});

describe('入队', () => {
  it('空文件如实抛错，不入队', async () => {
    const { result } = render();
    await expect(result.current.enqueueFile({
      localId: 'l1', name: '空.png', kind: 'photo', file: new Blob([]),
    })).rejects.toThrow('这个文件是空的，没有归档任何内容。');
    expect(mocks.queue.enqueue).not.toHaveBeenCalled();
  });

  it('入队带本机字节与 blob，目标工作室以调用方优先', async () => {
    const { result } = render({ archiveStudioId: 'studio-archive' });
    const file = new Blob(['abcdef']);
    await act(async () => {
      await result.current.enqueueFile({ localId: 'l1', name: '原图.png', kind: 'photo', file, studioId: 'studio-input' });
    });
    expect(mocks.queue.enqueue).toHaveBeenLastCalledWith({
      scope: { userId: 'u1' },
      localId: 'l1',
      name: '原图.png',
      kind: 'photo',
      bytes: file.size,
      blob: file,
      studioId: 'studio-input',
    });
  });

  it('调用方没指定时落到归档工作室；都没有则不带工作室', async () => {
    const withArchive = render({ archiveStudioId: 'studio-archive' });
    await act(async () => {
      await withArchive.result.current.enqueueFile({
        localId: 'l1', name: '原图.png', kind: 'photo', file: new Blob(['abc']),
      });
    });
    expect(mocks.queue.enqueue.mock.calls.at(-1)?.[0]).toMatchObject({ studioId: 'studio-archive' });

    cleanup();
    const personal = render();
    await act(async () => {
      await personal.result.current.enqueueFile({
        localId: 'l1', name: '原图.png', kind: 'photo', file: new Blob(['abc']),
      });
    });
    expect(mocks.queue.enqueue.mock.calls.at(-1)?.[0]).not.toHaveProperty('studioId');
  });

  it('素材库资产缺地址或缺字节时返回 null，不入队', async () => {
    const { result } = render();
    await expect(result.current.enqueueAholoAsset('asset-1')).resolves.toBeNull();
    expect(mocks.queue.enqueue).not.toHaveBeenCalled();

    mocks.findAholoAsset.mockReturnValue({ assetId: 'asset-1', name: '椅.glb', kind: 'glb', bytes: 100 });
    mocks.aholoAssetUrl.mockReturnValue('');
    await expect(result.current.enqueueAholoAsset('asset-1')).resolves.toBeNull();
    expect(mocks.queue.enqueue).not.toHaveBeenCalled();
  });

  it('素材库资产按类型入队：glb 记模型，其余记扫描', async () => {
    mocks.findAholoAsset.mockReturnValue({ assetId: 'asset-1', name: '椅.glb', kind: 'glb', bytes: 100 });
    mocks.aholoAssetUrl.mockReturnValue('https://assets.local/chair.glb');
    const { result } = render({ archiveStudioId: 'studio-archive' });
    await act(async () => { await result.current.enqueueAholoAsset('asset-1'); });
    expect(mocks.queue.enqueue).toHaveBeenLastCalledWith({
      scope: { userId: 'u1' },
      localId: 'asset-1',
      name: '椅.glb',
      kind: 'model',
      bytes: 100,
      localUrl: 'https://assets.local/chair.glb',
      studioId: 'studio-archive',
    });

    mocks.findAholoAsset.mockReturnValue({ assetId: 'asset-2', name: '场地.spz', kind: 'spz', bytes: 200 });
    await act(async () => { await result.current.enqueueAholoAsset('asset-2'); });
    expect(mocks.queue.enqueue.mock.calls.at(-1)?.[0]).toMatchObject({ kind: 'scan' });
  });

  it('入队失败不冒泡，返回 null', async () => {
    mocks.findAholoAsset.mockReturnValue({ assetId: 'asset-1', name: '椅.glb', kind: 'glb', bytes: 100 });
    mocks.aholoAssetUrl.mockReturnValue('https://assets.local/chair.glb');
    mocks.queue.enqueue.mockRejectedValue(new Error('本机登记写不进去'));
    const { result } = render();
    await expect(result.current.enqueueAholoAsset('asset-1')).resolves.toBeNull();
  });
});

describe('手动补传', () => {
  it('通道未上线或面板未开启时不 drain', async () => {
    mocks.resolveCloudArchiveTransport.mockReturnValue(null);
    const off = render();
    await act(async () => { await off.result.current.retry(); });
    expect(mocks.queue.drain).not.toHaveBeenCalled();

    cleanup();
    const disabled = render({ enabled: false });
    await act(async () => { await disabled.result.current.retry(); });
    expect(mocks.queue.drain).not.toHaveBeenCalled();
  });

  it('手动补传 drain 当前 scope，结束后 draining 归零', async () => {
    // 面板开启但队列为空：自动补传不触发，只剩手动这一条 drain。
    const { result } = render();
    await act(async () => { await result.current.retry(); });
    expect(mocks.queue.drain).toHaveBeenCalledTimes(1);
    expect(mocks.queue.drain.mock.calls[0][0]).toEqual({ userId: 'u1' });
    expect(result.current.draining).toBe(false);
  });
});
