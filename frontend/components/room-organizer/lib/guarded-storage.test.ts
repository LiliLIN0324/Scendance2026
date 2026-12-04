/**
 * 写入守卫代理护栏（2026-12-05 第十二批）。
 *
 * 为什么补：`guarded-storage.ts` 零测试，而它是「每次真实写入前同步过闸」的最后一道。
 * 坏掉的两种方式都会丢资料：闸漏了（写进过期会话）、闸太宽（读操作也被拦，
 * 或者方法丢了 this 写不进去）。栅栏本身在 `lib/workspace-write-fence.test.ts` 里
 * 用真租约测过；这里只测代理这一层，所以把 `captureWorkspaceWriteFence` 桩掉。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';

const capture = vi.fn<() => (() => void) | undefined>();

vi.mock('@/lib/workspace-write-fence', () => ({
  captureWorkspaceWriteFence: () => capture(),
}));

const { withStorageWriteGuard } = await import('./guarded-storage');

beforeEach(() => {
  capture.mockReset();
  capture.mockReturnValue(undefined);
});

describe('不包代理的条件', () => {
  it('既没有 assertWrite 也没有栅栏时原样返回同一个对象（不引入 Proxy 开销）', () => {
    const storage = new MemoryStorage();
    expect(withStorageWriteGuard(storage)).toBe(storage);
  });
});

describe('写操作过闸', () => {
  it('setItem 前先过 assertWrite，值照常落盘', () => {
    const storage = new MemoryStorage();
    const assertWrite = vi.fn();
    const guarded = withStorageWriteGuard(storage, assertWrite);
    guarded.setItem('k', 'v');
    expect(assertWrite).toHaveBeenCalledTimes(1);
    expect(storage.getItem('k')).toBe('v');
  });

  it('removeItem 与 clear 同样过闸', () => {
    const storage = new MemoryStorage();
    storage.setItem('a', '1');
    storage.setItem('b', '2');
    const assertWrite = vi.fn();
    const guarded = withStorageWriteGuard(storage, assertWrite);
    guarded.removeItem('a');
    guarded.clear();
    expect(assertWrite).toHaveBeenCalledTimes(2);
    expect(storage.length).toBe(0);
  });

  it('assertWrite 抛错时写不进去：闸在真实写入之前', () => {
    const storage = new MemoryStorage();
    storage.setItem('k', '原值');
    const guarded = withStorageWriteGuard(storage, () => { throw new Error('保存已暂停'); });
    expect(() => guarded.setItem('k', '新值')).toThrow('保存已暂停');
    expect(() => guarded.removeItem('k')).toThrow('保存已暂停');
    expect(() => guarded.clear()).toThrow('保存已暂停');
    expect(storage.getItem('k')).toBe('原值');
    expect(storage.length).toBe(1);
  });

  it('栅栏存在时先过栅栏再过 assertWrite，栅栏抛错就不落盘', () => {
    const storage = new MemoryStorage();
    const assertWrite = vi.fn();
    capture.mockReturnValue(() => { throw new Error('本机写入会话已失效，请保留资料。'); });
    const guarded = withStorageWriteGuard(storage, assertWrite);
    expect(() => guarded.setItem('k', 'v')).toThrow('本机写入会话已失效，请保留资料。');
    expect(assertWrite).not.toHaveBeenCalled();
    expect(storage.getItem('k')).toBeNull();
  });

  it('两道闸都通过时按栅栏 → assertWrite 的顺序各过一次', () => {
    const storage = new MemoryStorage();
    const order: string[] = [];
    capture.mockReturnValue(() => { order.push('fence'); });
    const guarded = withStorageWriteGuard(storage, () => { order.push('assert'); });
    guarded.setItem('k', 'v');
    expect(order).toEqual(['fence', 'assert']);
    expect(storage.getItem('k')).toBe('v');
  });
});

describe('读操作不过闸', () => {
  it('getItem / key / length 不触发任何闸', () => {
    const storage = new MemoryStorage();
    storage.setItem('a', '1');
    const assertWrite = vi.fn();
    const fence = vi.fn();
    capture.mockReturnValue(fence);
    const guarded = withStorageWriteGuard(storage, assertWrite);
    expect(guarded.getItem('a')).toBe('1');
    expect(guarded.key(0)).toBe('a');
    expect(guarded.length).toBe(1);
    expect(assertWrite).not.toHaveBeenCalled();
    expect(fence).not.toHaveBeenCalled();
  });

  it('读方法保留原始 receiver：方法被摘出来单独调用也能读到数据', () => {
    const storage = new MemoryStorage();
    storage.setItem('a', '1');
    const guarded = withStorageWriteGuard(storage, vi.fn());
    const read = guarded.getItem;
    expect(read('a')).toBe('1');
  });

  it('非函数属性原样透传', () => {
    const storage = new MemoryStorage();
    storage.setItem('a', '1');
    const guarded = withStorageWriteGuard(storage, vi.fn());
    expect(guarded.length).toBe(1);
  });
});
