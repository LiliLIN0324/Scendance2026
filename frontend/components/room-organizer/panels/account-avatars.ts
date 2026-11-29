import { useCallback, useMemo, useSyncExternalStore } from 'react';

export interface AvatarPreset {
  id: string;
  name: string;
  src: string;
}

/** 统一规格：256×256 圆形底色 + 圆内动物脸，纯矢量（Kenney Animal Pack，CC0 1.0）。
 *  脸宽按 176/256 缩放；兔子耳朵、长颈鹿角特别高，按圆内收窄到 147 / 166，避免被容器圆裁掉。 */
export const AVATAR_PRESETS: AvatarPreset[] = [
  { id: '01', name: '熊猫', src: '/assets/avatars/preset/01.svg' },
  { id: '02', name: '兔子', src: '/assets/avatars/preset/02.svg' },
  { id: '03', name: '企鹅', src: '/assets/avatars/preset/03.svg' },
  { id: '04', name: '小猪', src: '/assets/avatars/preset/04.svg' },
  { id: '05', name: '猴子', src: '/assets/avatars/preset/05.svg' },
  { id: '06', name: '大象', src: '/assets/avatars/preset/06.svg' },
  { id: '07', name: '长颈鹿', src: '/assets/avatars/preset/07.svg' },
  { id: '08', name: '河马', src: '/assets/avatars/preset/08.svg' },
  { id: '09', name: '鹦鹉', src: '/assets/avatars/preset/09.svg' },
  { id: '10', name: '小蛇', src: '/assets/avatars/preset/10.svg' },
];

const STORAGE_PREFIX = 'scendance.avatar.v1:';

function seedHash(seed: string): number {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  return hash;
}

export function avatarForSeed(seed: string): AvatarPreset {
  return AVATAR_PRESETS[seedHash(seed) % AVATAR_PRESETS.length];
}

export function loadAvatar(userId: string | null | undefined): AvatarPreset {
  const seed = userId || 'guest';
  if (typeof window === 'undefined') return avatarForSeed(seed);
  try {
    const stored = window.localStorage.getItem(STORAGE_PREFIX + seed);
    return AVATAR_PRESETS.find(item => item.id === stored) ?? avatarForSeed(seed);
  } catch {
    return avatarForSeed(seed);
  }
}

export function saveAvatar(userId: string | null | undefined, id: string): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(STORAGE_PREFIX + (userId || 'guest'), id); } catch { /* 本地存储不可用时只影响下次打开的默认值。 */ }
  for (const listener of [...avatarListeners]) listener();
}

const avatarListeners = new Set<() => void>();

/** 成员行只需要 userId 与云端头像 id；其余字段（名字、角色）不参与取图。 */
export interface AvatarSource { userId: string; avatar?: string | null }

/**
 * 取图顺序：成员行上的云端头像 → 本机这一份（只可能是自己）→ 按 userId 派生。
 *
 * 2026-11-29 用户：「我整个项目都没有名字的设计了」——不再用首字母圆片兜底。
 * 没同步过头像的同事按账号 ID 派生一只固定动物，所以同一个人在左轨、成员表、
 * 消息列表、对话顶栏、换一台设备看到的都是同一张脸，也永远不会退化成文字。
 */
export function useAvatarLookup(
  members: readonly AvatarSource[],
  currentUserId: string | null | undefined,
): (userId: string) => AvatarPreset {
  const subscribe = useCallback((listener: () => void) => {
    avatarListeners.add(listener);
    return () => { avatarListeners.delete(listener); };
  }, []);
  const stored = useSyncExternalStore(subscribe, () => {
    if (typeof window === 'undefined') return null;
    try { return window.localStorage.getItem(STORAGE_PREFIX + (currentUserId || 'guest')); } catch { return null; }
  }, () => null);
  const presets = useMemo(() => {
    const map = new Map<string, AvatarPreset>();
    for (const member of members) {
      const remote = AVATAR_PRESETS.find(item => item.id === member.avatar);
      if (remote) { map.set(member.userId, remote); continue; }
      if (member.userId === currentUserId) {
        const local = AVATAR_PRESETS.find(item => item.id === stored);
        if (local) { map.set(member.userId, local); continue; }
      }
      map.set(member.userId, avatarForSeed(member.userId));
    }
    return map;
  }, [members, currentUserId, stored]);
  return useCallback((userId: string) => presets.get(userId) ?? avatarForSeed(userId), [presets]);
}
