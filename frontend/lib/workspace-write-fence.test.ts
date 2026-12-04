// @vitest-environment jsdom
/**
 * 工作台写入栅栏护栏（2026-12-05 第十二批）。
 *
 * 为什么补：`workspace-write-fence.ts` 是模块级单例栅栏，零直接测试。它守的是
 * 「绑定过一次本机写入会话后，绝不回落到旧写入」——回落就等于绕过租约直接写
 * localStorage/IDB，用户未保存的资料会被另一个窗口的旧快照盖掉。所以这里用**真租约**
 * （`createLocalWriteLeaseManager` + 假 navigator.locks）而不是桩掉凭证校验：
 * 桩掉就测不到「租约失效后 check 必须抛」这条最要紧的。
 *
 * 钉住的口径：
 * - 未绑定时完全保持旧行为（capture 返回 undefined、resolve 透传、不拦整包写）；
 * - 绑定前先验凭证仍在持有；重复绑定被拒；
 * - 绑定一旦发生，本 realm 内永不回落（解绑后 required 仍为 true）；
 * - 排队中的旧写入不能被「解绑再绑定」授权（代际护栏）；
 * - 旧会话的解绑函数重复调用不会清掉新会话；
 * - 传入凭证与绑定凭证不同 → 抛「请保留资料」，不静默换成绑定的那个。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from './test-support-memory-storage';

let mem: MemoryStorage;
let locks: LockManager;
let previousLocks: PropertyDescriptor | undefined;

beforeEach(() => {
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
  locks = {
    request(_name: string, _options: unknown, callback: (lock: unknown) => Promise<unknown>) {
      return Promise.resolve().then(() => callback({}));
    },
  } as unknown as LockManager;
  previousLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
});

afterEach(() => {
  if (previousLocks) Object.defineProperty(navigator, 'locks', previousLocks);
  else Reflect.deleteProperty(navigator, 'locks');
  vi.unstubAllGlobals();
  mem?.clear();
});

/** 栅栏是模块级单例：每个用例都要一份全新模块状态，且凭证必须由同一份租约模块签发。 */
async function freshFence() {
  vi.resetModules();
  const leases = await import('./local-write-lease');
  const fence = await import('./workspace-write-fence');
  const manager = leases.createLocalWriteLeaseManager({
    getLocks: () => locks,
    getStorage: () => window.localStorage,
  });
  return { fence, manager };
}

describe('未绑定时的旧行为', () => {
  it('不拦任何写入：capture 返回 undefined、整包写不抛、resolve 透传', async () => {
    const { fence } = await freshFence();
    expect(fence.isWorkspaceWriteFenceRequired()).toBe(false);
    expect(fence.captureWorkspaceWriteFence()).toBeUndefined();
    expect(fence.rejectUnprotectedWorkspaceWrite()).toBeUndefined();
    expect(fence.resolveWorkspaceWriteCapability()).toBeUndefined();
  });

  it('没绑定但传了凭证：只校验该凭证，不因此升级成必须绑定', async () => {
    const { fence, manager } = await freshFence();
    const lease = await manager.acquire();
    const check = fence.captureWorkspaceWriteFence(lease.capability);
    expect(check).toBeTypeOf('function');
    expect(() => check!()).not.toThrow();
    expect(fence.resolveWorkspaceWriteCapability(lease.capability)).toBe(lease.capability);

    await lease.release();
    // 租约没了，同一个 check 立刻失效——排队的写入不能拿过期凭证落盘。
    expect(() => check!()).toThrow('本机写入租约已失效');
    expect(fence.isWorkspaceWriteFenceRequired()).toBe(false);
  });
});

describe('绑定与解绑', () => {
  it('已失效的凭证不能绑定：绑定前先验仍在持有', async () => {
    const { fence, manager } = await freshFence();
    const lease = await manager.acquire();
    await lease.release();
    expect(() => fence.bindWorkspaceWriteFence(lease.capability)).toThrow('本机写入租约已失效');
    expect(fence.isWorkspaceWriteFenceRequired()).toBe(false);
  });

  it('同一 realm 只能有一个写入会话，重复绑定被拒', async () => {
    const { fence, manager } = await freshFence();
    const first = await manager.acquire();
    const second = await manager.acquire();
    fence.bindWorkspaceWriteFence(first.capability);
    expect(() => fence.bindWorkspaceWriteFence(second.capability)).toThrow('本机写入会话已存在。');
    await first.release();
    await second.release();
  });

  it('绑定一旦发生永不回落：解绑后仍然要求走栅栏，不再放行旧写入', async () => {
    const { fence, manager } = await freshFence();
    const lease = await manager.acquire();
    const unbind = fence.bindWorkspaceWriteFence(lease.capability);
    expect(fence.isWorkspaceWriteFenceRequired()).toBe(true);

    unbind();
    expect(fence.isWorkspaceWriteFenceRequired()).toBe(true);
    expect(() => fence.rejectUnprotectedWorkspaceWrite()).toThrow('当前编辑会话暂不支持此保存方式，请保留资料。');
    // 没有活动会话时 resolve 也不能悄悄放行，必须抛出来让调用方保留资料。
    expect(() => fence.resolveWorkspaceWriteCapability(lease.capability)).toThrow('本机写入会话已失效，请保留资料。');
    await lease.release();
  });

  it('解绑前拿到的 check 在解绑后失效；绑定期间 resolve 返回绑定的那本凭证', async () => {
    const { fence, manager } = await freshFence();
    const lease = await manager.acquire();
    const unbind = fence.bindWorkspaceWriteFence(lease.capability);
    const check = fence.captureWorkspaceWriteFence()!;
    expect(() => check()).not.toThrow();
    expect(fence.resolveWorkspaceWriteCapability()).toBe(lease.capability);
    expect(fence.resolveWorkspaceWriteCapability(lease.capability)).toBe(lease.capability);

    unbind();
    expect(() => check()).toThrow('本机写入会话已失效，请保留资料。');
    await lease.release();
  });
});

describe('代际护栏', () => {
  it('解绑再绑定后，排队中的旧写入不能被新会话授权', async () => {
    const { fence, manager } = await freshFence();
    const first = await manager.acquire();
    const second = await manager.acquire();
    const unbindFirst = fence.bindWorkspaceWriteFence(first.capability);
    const stale = fence.captureWorkspaceWriteFence()!;

    unbindFirst();
    const unbindSecond = fence.bindWorkspaceWriteFence(second.capability);
    expect(() => stale()).toThrow('本机写入会话已失效，请保留资料。');
    expect(() => fence.captureWorkspaceWriteFence()!()).not.toThrow();

    unbindSecond();
    await first.release();
    await second.release();
  });

  it('旧会话的解绑函数重复调用不会清掉新会话', async () => {
    const { fence, manager } = await freshFence();
    const first = await manager.acquire();
    const second = await manager.acquire();
    const unbindFirst = fence.bindWorkspaceWriteFence(first.capability);
    unbindFirst();
    const unbindSecond = fence.bindWorkspaceWriteFence(second.capability);
    const check = fence.captureWorkspaceWriteFence(second.capability)!;

    unbindFirst(); // 旧解绑再来一次：必须是无操作
    expect(() => check()).not.toThrow();
    expect(fence.resolveWorkspaceWriteCapability()).toBe(second.capability);

    unbindSecond();
    expect(() => check()).toThrow('本机写入会话已失效，请保留资料。');
    await first.release();
    await second.release();
  });

  it('传入凭证与绑定凭证不同就抛，不静默换成绑定的那本', async () => {
    const { fence, manager } = await freshFence();
    const bound = await manager.acquire();
    const other = await manager.acquire();
    const unbind = fence.bindWorkspaceWriteFence(bound.capability);

    const mismatch = fence.captureWorkspaceWriteFence(other.capability)!;
    expect(() => mismatch()).toThrow('本机写入会话已失效，请保留资料。');
    expect(() => fence.resolveWorkspaceWriteCapability(other.capability)).toThrow('本机写入会话已失效，请保留资料。');

    unbind();
    await bound.release();
    await other.release();
  });
});

describe('绑定期间租约失效', () => {
  it('租约释放后，绑定会话的 check 与 resolve 都要抛（不能拿过期租约落盘）', async () => {
    const { fence, manager } = await freshFence();
    const lease = await manager.acquire();
    const unbind = fence.bindWorkspaceWriteFence(lease.capability);
    const check = fence.captureWorkspaceWriteFence()!;
    const bound = fence.captureWorkspaceWriteFence(lease.capability)!;
    expect(() => check()).not.toThrow();

    await lease.release();
    expect(() => check()).toThrow('本机写入租约已失效');
    expect(() => bound()).toThrow('本机写入租约已失效');
    expect(() => fence.resolveWorkspaceWriteCapability()).toThrow('本机写入租约已失效');
    // 栅栏本身仍处于「必须走栅栏」状态，不因租约没了就回落到旧写入。
    expect(fence.isWorkspaceWriteFenceRequired()).toBe(true);
    unbind();
  });
});
