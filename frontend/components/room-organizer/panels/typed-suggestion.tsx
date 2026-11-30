'use client';

import { useEffect, useState } from 'react';
import type { ChatAgent } from './agent-chat-store';

/** 系统开了「减少动效」就一次显示整句，不再逐字打。 */
function prefersStill(): boolean {
  if (typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches !== false;
}

/**
 * 三格输入框共用这一份引导句：活动、空间、物料。
 * 每格只说它自己那一层的事，句子短到一行放得下；生成条另有自己的清单。
 * Bingo 脸没有引导句：不留空槽，也不再渲染一个点不动的空按钮。
 */
/** Once this session is a banquet, the composer must not keep offering the launch-party example. */
export const BANQUET_INPUT_SUGGESTIONS = ['加座，再排一版', '圆桌再小一号', '换一版'] as const;

/**
 * 地图优先：地点还没定时的引导句。只教人把地点说出来，
 * 不给「80 人发布会，室内 12×9」这种无地点的设计句。
 */
export const PLACE_INPUT_SUGGESTIONS = [
  '先找杭州 IN77，核对可用范围',
  '在杭州西湖文化广场找一块能办周末市集的场地',
  '杭州国际博览中心，核对可用范围',
] as const;

export const AGENT_INPUT_SUGGESTIONS: Record<Exclude<ChatAgent, 'bingo'>, readonly string[]> = {
  door: ['这场活动的目标和限制是……'],
  space: ['用 Aholo 世界模型生成一个户外婚礼花园', '用现场照片或视频重建这座真实场地', '切换到传统空间模板'],
  material: ['生成 20 把适合户外的折叠椅', '把主桌模型换成圆桌', '再加一张茶几'],
};

/** Bingo 脸没有引导句；取不到就是空，由调用方决定不渲染。 */
export function agentInputSuggestions(agent: ChatAgent): readonly string[] | undefined {
  return agent === 'bingo' ? undefined : AGENT_INPUT_SUGGESTIONS[agent];
}

/**
 * 空输入时框里那句引导句：逐字打出来，轮换几条；按 Tab 一次填整句。
 * 「布置」「生成」共用这一套，别各写一份打字逻辑。
 */
const EMPTY_SUGGESTIONS: readonly string[] = [];

export function useSuggestion(list: readonly string[] | undefined): { full: string; shown: string } {
  const safe = list ?? EMPTY_SUGGESTIONS;
  const [index, setIndex] = useState(0);
  const [count, setCount] = useState(() => (prefersStill() ? safe[0]?.length ?? 0 : 0));
  const key = safe.join('|');
  useEffect(() => { setIndex(0); setCount(prefersStill() ? (safe[0]?.length ?? 0) : 0); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (prefersStill()) return;
    const full = safe[index] ?? safe[0] ?? '';
    if (count < full.length) {
      const timer = window.setTimeout(() => setCount(value => value + 1), 72);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      setIndex(value => (safe.length ? (value + 1) % safe.length : 0));
      setCount(0);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [safe, index, count]);
  const full = safe[index] ?? safe[0] ?? '';
  return { full, shown: prefersStill() ? full : full.slice(0, count) };
}

/**
 * 引导句本体：不挡无障碍树，也不出现在 Tab 序列里。
 * 给了 onPick 就是可点的提示——点一下只把整句填进输入框，不替人发送。
 */
export function SuggestionGhost({ full, shown, className, onPick }: { full: string; shown: string; className: string; onPick?(text: string): void }): JSX.Element {
  if (onPick) {
    return <button type="button" className={`${className} is-pickable`} aria-hidden="true" tabIndex={-1} data-suggestion={full} onClick={() => onPick(full)}>{shown}</button>;
  }
  return <span className={className} aria-hidden="true" data-suggestion={full}>{shown}</span>;
}
