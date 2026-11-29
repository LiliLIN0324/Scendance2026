import { useCallback, useMemo, useSyncExternalStore, type CSSProperties } from 'react';

export interface AvatarPreset {
  id: string;
  name: string;
  src: string;
}

export interface AvatarTone {
  id: string;
  name: string;
  bg: string;
  ink: string;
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

/** 首字母圆片的十档色，沿用原十档人物插画的衣服配色；沙金太亮，字用墨色，其余用纸白。 */
export const AVATAR_TONES: AvatarTone[] = [
  { id: '01', name: '陶土', bg: '#B25B44', ink: '#FFFFFF' },
  { id: '02', name: '雾蓝', bg: '#46657A', ink: '#FFFFFF' },
  { id: '03', name: '沙金', bg: '#C29C5C', ink: '#141416' },
  { id: '04', name: '石墨', bg: '#3D4148', ink: '#FFFFFF' },
  { id: '05', name: '梅子', bg: '#8A5F72', ink: '#FFFFFF' },
  { id: '06', name: '橄榄', bg: '#6D7252', ink: '#FFFFFF' },
  { id: '07', name: '砖红', bg: '#9C4A3C', ink: '#FFFFFF' },
  { id: '08', name: '松烟', bg: '#39434A', ink: '#FFFFFF' },
  { id: '09', name: '赭石', bg: '#A66E3F', ink: '#FFFFFF' },
  { id: '10', name: '麦色', bg: '#7A6045', ink: '#FFFFFF' },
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

/**
 * 按账号 ID 分档，所以同一个人换设备、刷新都不会变；同团队撞色时按名单顺序顺延到下一档，
 * 名单顺序由云端固定，因此左轨和成员表算出来的必然是同一套。
 */
export function avatarTonesFor(members: readonly { userId: string }[]): Map<string, AvatarTone> {
  const taken = new Set<string>();
  const tones = new Map<string, AvatarTone>();
  for (const member of members) {
    let index = seedHash(member.userId) % AVATAR_TONES.length;
    for (let step = 0; step < AVATAR_TONES.length; step += 1) {
      if (!taken.has(AVATAR_TONES[index].id)) break;
      index = (index + 1) % AVATAR_TONES.length;
    }
    taken.add(AVATAR_TONES[index].id);
    tones.set(member.userId, AVATAR_TONES[index]);
  }
  return tones;
}

export function avatarToneStyle(tone: AvatarTone | undefined): CSSProperties | undefined {
  return tone ? { '--sc-avatar-bg': tone.bg, '--sc-avatar-ink': tone.ink } as CSSProperties : undefined;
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
 * 取图顺序：成员行上的云端头像 → 本机 localStorage（只可能是自己）→ 按 userId 派生（只给自己）。
 * 云端那张是 2026-11-29 起成员表的 avatar 列：同事换头像后，我这边的左轨、成员表、对话顶栏一起换。
 * 还没同步过的同事仍显示字母圆片——派生图只给本人，免得把别人也画成一只随机动物。
 * 本机这一张留着是给「刚点完、云端还没回写」那一下垫底；订阅存储变化，所以不等刷新。
 */
export function useAvatarPresetsFor(members: readonly AvatarSource[], currentUserId: string | null | undefined): Map<string, AvatarPreset> {
  const subscribe = useCallback((listener: () => void) => {
    avatarListeners.add(listener);
    return () => { avatarListeners.delete(listener); };
  }, []);
  const stored = useSyncExternalStore(subscribe, () => {
    if (typeof window === 'undefined') return null;
    try { return window.localStorage.getItem(STORAGE_PREFIX + (currentUserId || 'guest')); } catch { return null; }
  }, () => null);
  return useMemo(() => {
    const presets = new Map<string, AvatarPreset>();
    for (const member of members) {
      const remote = AVATAR_PRESETS.find(item => item.id === member.avatar);
      if (remote) presets.set(member.userId, remote);
    }
    if (currentUserId && members.some(member => member.userId === currentUserId) && !presets.has(currentUserId)) {
      presets.set(currentUserId, AVATAR_PRESETS.find(item => item.id === stored) ?? avatarForSeed(currentUserId));
    }
    return presets;
  }, [members, currentUserId, stored]);
}
