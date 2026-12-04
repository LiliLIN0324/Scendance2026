import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startVisiblePolling } from './visible-polling';

/**
 * 可见性轮询是「页面隐藏就停表、回前台先补跑一次」的那层节流。
 * 它同时管着定时器与 visibilitychange 监听器的生命周期，漏释放就是常驻定时器。
 * node 环境没有 document，正好先锁「无 document 退化」分支。
 */
describe('startVisiblePolling · 无 document 退化', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('按间隔重复触发，停止后不再触发', () => {
    const run = vi.fn();
    const stop = startVisiblePolling(run, 1000);
    expect(run).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(run).toHaveBeenCalledTimes(4);
    stop();
    vi.advanceTimersByTime(5000);
    expect(run).toHaveBeenCalledTimes(4);
  });
});

describe('startVisiblePolling · 有 document', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  function fakeDocument(hidden: boolean) {
    const listeners = new Set<() => void>();
    const doc = {
      hidden,
      addEventListener: (_type: string, handler: () => void) => { listeners.add(handler); },
      removeEventListener: (_type: string, handler: () => void) => { listeners.delete(handler); },
    };
    return {
      doc,
      /** 模拟浏览器切前后台：改 hidden 再派发 visibilitychange。 */
      setHidden(next: boolean) {
        doc.hidden = next;
        for (const handler of [...listeners]) handler();
      },
      listenerCount: () => listeners.size,
    };
  }

  it('可见时按间隔触发，卸载后定时器与监听器都释放', () => {
    const dom = fakeDocument(false);
    vi.stubGlobal('document', dom.doc);
    const run = vi.fn();
    const stop = startVisiblePolling(run, 500);
    expect(dom.listenerCount()).toBe(1);
    vi.advanceTimersByTime(1500);
    expect(run).toHaveBeenCalledTimes(3);
    stop();
    expect(dom.listenerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('初始隐藏时不起表，时间过去也不跑', () => {
    const dom = fakeDocument(true);
    vi.stubGlobal('document', dom.doc);
    const run = vi.fn();
    const stop = startVisiblePolling(run, 500);
    vi.advanceTimersByTime(5000);
    expect(run).toHaveBeenCalledTimes(0);
    stop();
  });

  it('隐藏回落可见时立刻补跑一次，再按间隔继续', () => {
    const dom = fakeDocument(true);
    vi.stubGlobal('document', dom.doc);
    const run = vi.fn();
    const stop = startVisiblePolling(run, 500);
    dom.setHidden(false);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledTimes(3);
    stop();
  });

  it('切到后台即停表，再回前台只多一次补跑', () => {
    const dom = fakeDocument(false);
    vi.stubGlobal('document', dom.doc);
    const run = vi.fn();
    const stop = startVisiblePolling(run, 500);
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(1);
    dom.setHidden(true);
    vi.advanceTimersByTime(5000);
    expect(run).toHaveBeenCalledTimes(1);
    dom.setHidden(false);
    expect(run).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(3);
    stop();
  });

  it('重复「变可见」事件不叠加定时器', () => {
    const dom = fakeDocument(true);
    vi.stubGlobal('document', dom.doc);
    const run = vi.fn();
    const stop = startVisiblePolling(run, 500);
    dom.setHidden(false);
    dom.setHidden(false);
    dom.setHidden(false);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(2);
    stop();
  });
});
