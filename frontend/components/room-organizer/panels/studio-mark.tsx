'use client';

import type { CSSProperties } from 'react';

/**
 * 团队标记（2026-11-29 用户要求）：「我的团队」列表原本用团队名首字（林 / 幕 / 1 / 5），
 * 和人物头像混在一起像同一种东西。现在改成按团队 id 派生的几何标记：
 * 人 = 动物头像，团队 = 几何块，同一条左栏里一眼能分开，且换设备、刷新都不变。
 *
 * 只依赖 teamId，不读名字：团队改名后标记不动，编号式的团队名也不会退化成「1」。
 */

export type StudioMarkShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'hexagon' | 'ring' | 'bars' | 'arc';

/** 八个形状 × 六档色，都取低饱和的双色（底 / 线），暗色主题下也不刺眼。 */
const SHAPES: StudioMarkShape[] = ['circle', 'square', 'triangle', 'diamond', 'hexagon', 'ring', 'bars', 'arc'];
const TONES: { bg: string; ink: string }[] = [
  { bg: '#E6EBEF', ink: '#4A5D6B' }, // 雾蓝
  { bg: '#EFE6E2', ink: '#8A5A48' }, // 陶土
  { bg: '#E9EDE4', ink: '#5E6B4E' }, // 橄榄
  { bg: '#EDE7F0', ink: '#6B5478' }, // 梅子
  { bg: '#F0EAE1', ink: '#7A6142' }, // 麦色
  { bg: '#E4EAEA', ink: '#45605E' }, // 松烟
];

function seedHash(seed: string): number {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  return hash;
}

export function studioMarkFor(teamId: string): { shape: StudioMarkShape; bg: string; ink: string } {
  const seed = seedHash(teamId || 'team');
  return { shape: SHAPES[seed % SHAPES.length], bg: TONES[(seed >>> 3) % TONES.length].bg, ink: TONES[(seed >>> 3) % TONES.length].ink };
}

function MarkShape({ shape }: { shape: StudioMarkShape }) {
  switch (shape) {
    case 'circle': return <circle cx="12" cy="12" r="6.5" fill="currentColor"/>;
    case 'square': return <rect x="5.5" y="5.5" width="13" height="13" rx="3" fill="currentColor"/>;
    case 'triangle': return <path d="M12 5.5l7 13H5z" fill="currentColor"/>;
    case 'diamond': return <path d="M12 4.5l7.5 7.5-7.5 7.5L4.5 12z" fill="currentColor"/>;
    case 'hexagon': return <path d="M12 4.5l6.5 3.75v7.5L12 19.5l-6.5-3.75v-7.5z" fill="currentColor"/>;
    case 'ring': return <circle cx="12" cy="12" r="5.6" fill="none" stroke="currentColor" strokeWidth="3.4"/>;
    case 'bars': return <g fill="currentColor"><rect x="5.6" y="9" width="3.2" height="9" rx="1"/><rect x="10.4" y="6" width="3.2" height="12" rx="1"/><rect x="15.2" y="11" width="3.2" height="7" rx="1"/></g>;
    case 'arc': return <path d="M5.2 16.5a6.8 6.8 0 0 1 13.6 0" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round"/>;
  }
}

export function StudioMark({ teamId, className = 'sc-account-team-mark' }: { teamId: string; className?: string }): JSX.Element {
  const mark = studioMarkFor(teamId);
  const style: CSSProperties = { background: mark.bg, color: mark.ink };
  return (
    <span className={`${className} sc-studio-mark`} style={style} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="12" height="12" focusable="false"><MarkShape shape={mark.shape}/></svg>
    </span>
  );
}
