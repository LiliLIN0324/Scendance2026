/**
 * 团队默认缓存护栏（2026-12-05 第十二批）。
 *
 * 为什么补：`studio-settings-cache.ts` 零测试，而它守的是「新建活动时同步读取最近一次
 * 拉到的团队默认」。缓存是模块级单例，跨 studio 串台就等于把 A 团队的默认布置带进
 * B 团队的新活动——所以「传了 studioId 且不匹配就必须返回 null」这条必须钉住；
 * 同时「拉不到就当没有，不挡画布」也必须钉住（返回 null 而不是抛）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioSettings } from '../../../../supabase/functions/_shared/plan-editor';

type Cache = typeof import('./studio-settings-cache');

async function freshCache(): Promise<Cache> {
  vi.resetModules();
  return import('./studio-settings-cache');
}

const settings = (tag: string) => ({ tag } as unknown as StudioSettings);

beforeEach(() => {
  vi.resetModules();
});

describe('readStudioSettingsCache', () => {
  it('没缓存过就是 null：不挡新建活动的画布', async () => {
    const cache = await freshCache();
    expect(cache.readStudioSettingsCache()).toBeNull();
    expect(cache.readStudioSettingsCache('studio-a')).toBeNull();
  });

  it('记下之后原样读回', async () => {
    const cache = await freshCache();
    const value = settings('a');
    cache.rememberStudioSettings('studio-a', value);
    expect(cache.readStudioSettingsCache()).toBe(value);
    expect(cache.readStudioSettingsCache('studio-a')).toBe(value);
  });

  it('传了别的 studioId 就读不到：不把 A 团队默认带进 B 团队', async () => {
    const cache = await freshCache();
    cache.rememberStudioSettings('studio-a', settings('a'));
    expect(cache.readStudioSettingsCache('studio-b')).toBeNull();
    expect(cache.readStudioSettingsCache('studio-a')).not.toBeNull();
  });

  it('不传 studioId 时读最近一次缓存（兼容不区分团队的调用方）', async () => {
    const cache = await freshCache();
    cache.rememberStudioSettings('studio-a', settings('a'));
    expect(cache.readStudioSettingsCache()).not.toBeNull();
    expect(cache.readStudioSettingsCache(undefined)).not.toBeNull();
  });

  it('只保留最近一次：换团队后旧团队读不到，新团队读得到', async () => {
    const cache = await freshCache();
    cache.rememberStudioSettings('studio-a', settings('a'));
    const latest = settings('b');
    cache.rememberStudioSettings('studio-b', latest);
    expect(cache.readStudioSettingsCache()).toBe(latest);
    expect(cache.readStudioSettingsCache('studio-a')).toBeNull();
    expect(cache.readStudioSettingsCache('studio-b')).toBe(latest);
  });
});

describe('subscribeStudioSettings', () => {
  it('每次记住新默认都通知订阅者', async () => {
    const cache = await freshCache();
    const listener = vi.fn();
    cache.subscribeStudioSettings(listener);
    cache.rememberStudioSettings('studio-a', settings('a'));
    cache.rememberStudioSettings('studio-b', settings('b'));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('取消订阅后不再通知', async () => {
    const cache = await freshCache();
    const listener = vi.fn();
    const unsubscribe = cache.subscribeStudioSettings(listener);
    unsubscribe();
    cache.rememberStudioSettings('studio-a', settings('a'));
    expect(listener).not.toHaveBeenCalled();
  });

  it('只读不通知：读缓存不惊动订阅者', async () => {
    const cache = await freshCache();
    const listener = vi.fn();
    cache.subscribeStudioSettings(listener);
    cache.readStudioSettingsCache();
    cache.readStudioSettingsCache('studio-a');
    expect(listener).not.toHaveBeenCalled();
  });
});
