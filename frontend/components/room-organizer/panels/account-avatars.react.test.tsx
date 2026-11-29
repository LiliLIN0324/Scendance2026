// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { saveAvatar, useAvatarPresetsFor } from './account-avatars';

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
 * 头像的云端真值是成员行上的 avatar 列（2026-11-29 起）。
 * 这三条钉住取图顺序：成员行 → 本机这一份 → 派生图只给本人。
 */
describe('team avatars', () => {
  it('draws a teammate from their member row, so a change on their machine lands here', () => {
    const { result } = renderHook(() => useAvatarPresetsFor([{ ...peer, avatar: '03' }], me.userId));
    expect(result.current.get(peer.userId)?.id).toBe('03');
  });

  it('leaves a teammate who never picked one as the letter circle, and keeps my own face', () => {
    const { result } = renderHook(() => useAvatarPresetsFor([me, { ...peer, avatar: null }], me.userId));
    expect(result.current.has(peer.userId)).toBe(false);
    expect(result.current.get(me.userId)).toBeTruthy();
  });

  it('lets the member row win over this browser copy, and falls back to it before the cloud answers', () => {
    type HookProps = { members: { userId: string; avatar?: string | null }[] };
    saveAvatar(me.userId, '09');
    const initial: HookProps = { members: [{ ...me, avatar: '08' }] };
    const { result, rerender } = renderHook(
      ({ members }: HookProps) => useAvatarPresetsFor(members, me.userId),
      { initialProps: initial },
    );
    expect(result.current.get(me.userId)?.id).toBe('08');
    rerender({ members: [{ ...me, avatar: null }] });
    expect(result.current.get(me.userId)?.id).toBe('09');
  });
});
