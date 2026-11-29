// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { AVATAR_PRESETS, avatarForSeed, saveAvatar, useAvatarLookup } from './account-avatars';

const me = { userId: '10000000-0000-4000-8000-000000000001', displayName: '丽丽', role: 'owner' as const };
const peer = { userId: '10000000-0000-4000-8000-000000000002', displayName: '终树', role: 'editor' as const };

let mem: MemoryStorage;
beforeEach(() => {
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
  mem.clear();
});
afterEach(() => { cleanup(); mem?.clear(); });

/**
 * 2026-11-29 用户：「我整个项目都没有名字的设计了」——没有云端头像的同事
 * 也不能退回首字母圆片。这四条钉住取图顺序：成员行 → 本机（只给自己）→ 按账号派生，
 * 三条都必须出图，且派生结果对同一个账号稳定。
 */
describe('team avatars', () => {
  it('draws a teammate from their member row, so a change on their machine lands here', () => {
    const { result } = renderHook(() => useAvatarLookup([{ ...peer, avatar: '03' }], me.userId));
    expect(result.current(peer.userId).id).toBe('03');
  });

  it('never falls back to a letter: a teammate without a row avatar still gets a preset', () => {
    const { result } = renderHook(() => useAvatarLookup([me, { ...peer, avatar: null }], me.userId));
    const drawn = result.current(peer.userId);
    expect(AVATAR_PRESETS).toContain(drawn);
    expect(drawn.src).toBe(avatarForSeed(peer.userId).src);
    expect(result.current(me.userId).src).toMatch(/^\/assets\/avatars\/preset\/\d{2}\.svg$/);
  });

  it('keeps one face per account across devices, so two machines draw the same animal', () => {
    const first = renderHook(() => useAvatarLookup([{ ...peer, avatar: null }], null)).result.current(peer.userId);
    cleanup();
    const second = renderHook(() => useAvatarLookup([{ ...peer, avatar: null }], me.userId)).result.current(peer.userId);
    expect(second.src).toBe(first.src);
  });

  it('lets the member row win over this browser copy, and falls back to it before the cloud answers', () => {
    type HookProps = { members: { userId: string; avatar?: string | null }[] };
    saveAvatar(me.userId, '09');
    const { result, rerender } = renderHook(
      ({ members }: HookProps) => useAvatarLookup(members, me.userId),
      { initialProps: { members: [{ ...me, avatar: '08' }] } as HookProps },
    );
    expect(result.current(me.userId).id).toBe('08');
    rerender({ members: [{ ...me, avatar: null }] });
    expect(result.current(me.userId).id).toBe('09');
  });
});
