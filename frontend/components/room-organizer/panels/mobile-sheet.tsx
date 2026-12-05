'use client';

import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject, PointerEvent as ReactPointerEvent } from 'react';

/**
 * 窄屏「上拉框」（sheet）的唯一原语。
 *
 * 手机底部一级条上每个按钮推开的面板都是同一种形态：从底边往上滑出、占屏 2/3、
 * 落在一级条之上、抓着顶部横杠可以往下拖走。它既不是全屏，也不是居中弹窗——
 * 几何与动效由 `panels/mobile-shell.css` 里的 `[data-mobile-sheet]` 一份定义，
 * 这里只管「开关三态」和「拖拽 / 点按」两类行为，宿主不得自己再写一套。
 *
 * 宿主约定（缺一不可）：
 *   1. 面板根元素带 `data-mobile-sheet={phase}`，phase 来自 `useMobileSheetPresence`；
 *   2. 面板内第一个子元素放 `<MobileSheetGrip phase={phase} onDismiss={…} />`；
 *   3. 打开期间用 `useMobileSheetExclusive` 声明「打开的是我」，后开的自动顶掉先开的。
 */

export const MOBILE_SHEET_MAX_WIDTH = 768;
export const MOBILE_SHEET_ENTER_MS = 320;
export const MOBILE_SHEET_EXIT_MS = 220;

/** 拖拽位移超过自身高度这个比例就认作「拖走」。 */
const DISMISS_RATIO = 0.25;
/** 快甩判定（px/ms）：距离不够但甩得够快，同样算拖走。 */
const DISMISS_VELOCITY = 0.55;
/** 快甩至少要拖出这么多像素才算数：时间戳粒度粗时，1~2px 的抖动不该被读成甩。 */
const DISMISS_MIN_FLING = 24;
/** 位移不超过这个值算点按，交给 click 收口，避免拖拽与点按各收起一次。 */
const TAP_SLOP = 6;

export type MobileSheetPhase = 'open' | 'closing' | 'closed';
export type MobileSheetId = 'rail' | 'help' | 'account';

/** 当前视口是否是窄屏（手机壳）。SSR 与没有 matchMedia 的环境一律按非窄屏。 */
export function isMobileSheetViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(`(max-width: ${MOBILE_SHEET_MAX_WIDTH}px)`).matches;
}

/**
 * 从面板内部收起当前上拉框。给「点进画布工具」这类需要让出画布的动作使用：
 * 桌面没有上拉框时返回 false，行为不变。
 */
export function dismissContainingMobileSheet(): boolean {
  if (typeof document === 'undefined') return false;
  const grip = document.querySelector<HTMLElement>('[data-mobile-sheet="open"] .sc-mobile-grip');
  if (!grip) return false;
  grip.click();
  return true;
}

/** 系统是否要求减弱动效；是的话拖拽整个让位给浏览器原生行为。 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 开关三态：`open` → `closing`（还留在 DOM 里，把「落下去」播完）→ `closed`（可卸载）。
 * 宿主直接把它写到根元素的 `data-mobile-sheet` 上即可，样式按三态分别给进出场。
 */
export function useMobileSheetPresence(open: boolean, durationMs = MOBILE_SHEET_EXIT_MS): MobileSheetPhase {
  const [phase, setPhase] = useState<MobileSheetPhase>(open ? 'open' : 'closed');
  const phaseRef = useRef(phase);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if (open) {
      setPhase('open');
      return;
    }
    if (phaseRef.current === 'closed') return;
    setPhase('closing');
    const timer = window.setTimeout(() => setPhase('closed'), durationMs);
    return () => window.clearTimeout(timer);
  }, [open, durationMs]);

  return phase;
}

const openSheetListeners = new Set<(id: MobileSheetId) => void>();

/** 广播「现在打开的是我」，其余宿主收到后自行收起。 */
export function announceMobileSheet(id: MobileSheetId): void {
  openSheetListeners.forEach(listener => listener(id));
}

/** 订阅别人打开的事件；返回退订函数。 */
export function subscribeMobileSheet(listener: (id: MobileSheetId) => void): () => void {
  openSheetListeners.add(listener);
  return () => {
    openSheetListeners.delete(listener);
  };
}

/** 只给测试用：清掉跨用例残留的订阅。 */
export function resetMobileSheetsForTests(): void {
  openSheetListeners.clear();
}

/**
 * 同一时刻只留一个上拉框：打开时广播自己，收到别人的广播就收起。
 * 顺带解决「底部条上点另一格，旧框先收、指向新卡」的交叉状态。
 */
export function useMobileSheetExclusive(id: MobileSheetId, active: boolean, onSuperseded: () => void): void {
  const latest = useRef(onSuperseded);

  useEffect(() => {
    latest.current = onSuperseded;
  });

  useEffect(() => {
    if (!active) return;
    announceMobileSheet(id);
    return subscribeMobileSheet(openId => {
      if (openId !== id) latest.current();
    });
  }, [id, active]);
}

function sheetFrom(node: HTMLElement | null): HTMLElement | null {
  return node?.closest<HTMLElement>('[data-mobile-sheet]') ?? null;
}

export interface MobileSheetDragApi {
  ref: MutableRefObject<HTMLButtonElement | null>;
  handlers: {
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    onClick: () => void;
  };
}

/**
 * 抓手的拖拽：跟手（抬手前不用 CSS 过渡）、松手后按「位移 1/4 或速度」判定拖走。
 * 判定成立时先把框推到屏外，等退场动效播完再回调宿主收起——中间不做第二套动画。
 */
export function useMobileSheetDrag(onDismiss: () => void, phase: MobileSheetPhase = 'open'): MobileSheetDragApi {
  const ref = useRef<HTMLButtonElement | null>(null);
  const drag = useRef<{ pointerId: number; startY: number; startAt: number; dy: number } | null>(null);
  const dismissed = useRef<number | null>(null);
  const dragged = useRef(false);

  // 每次重新打开都把上一轮留下的位移清掉，否则新框会停在上次拖到的位置。
  useEffect(() => {
    if (phase !== 'open') return;
    sheetFrom(ref.current)?.style.removeProperty('--sc-sheet-drag');
  }, [phase]);

  useEffect(
    () => () => {
      if (dismissed.current !== null) window.clearTimeout(dismissed.current);
    },
    [],
  );

  const release = (target: HTMLElement, pointerId: number) => {
    try {
      target.releasePointerCapture(pointerId);
    } catch {
      /* 未捕获过（或已被浏览器释放）时忽略 */
    }
  };

  return {
    ref,
    handlers: {
      onPointerDown: event => {
        if (prefersReducedMotion()) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const sheet = sheetFrom(event.currentTarget);
        if (!sheet) return;
        drag.current = {
          pointerId: event.pointerId,
          startY: event.clientY,
          startAt: event.timeStamp,
          dy: 0,
        };
        dragged.current = false;
        sheet.dataset.sheetDragging = 'true';
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          /* 捕获失败就退回普通事件流，拖拽仍然可用 */
        }
      },
      onPointerMove: event => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const dy = Math.max(0, event.clientY - current.startY);
        current.dy = dy;
        sheetFrom(event.currentTarget)?.style.setProperty('--sc-sheet-drag', `${dy}px`);
      },
      onPointerUp: event => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        drag.current = null;
        const sheet = sheetFrom(event.currentTarget);
        release(event.currentTarget, event.pointerId);
        if (!sheet) return;
        delete sheet.dataset.sheetDragging;

        const dy = current.dy;
        const elapsed = Math.max(1, event.timeStamp - current.startAt);
        const flung = dy > DISMISS_MIN_FLING && dy / elapsed > DISMISS_VELOCITY;
        const passed = dy > sheet.offsetHeight * DISMISS_RATIO || flung;

        if (passed) {
          dragged.current = true;
          sheet.style.setProperty('--sc-sheet-drag', `${sheet.offsetHeight}px`);
          dismissed.current = window.setTimeout(() => {
            dismissed.current = null;
            onDismiss();
          }, MOBILE_SHEET_EXIT_MS);
          return;
        }
        if (dy > TAP_SLOP) {
          // 拖了但没够：弹回去，并让紧随其后的 click 不要当成点按。
          dragged.current = true;
          sheet.style.setProperty('--sc-sheet-drag', '0px');
        }
      },
      onPointerCancel: event => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        drag.current = null;
        const sheet = sheetFrom(event.currentTarget);
        release(event.currentTarget, event.pointerId);
        if (!sheet) return;
        delete sheet.dataset.sheetDragging;
        sheet.style.setProperty('--sc-sheet-drag', '0px');
      },
      onClick: () => {
        if (dragged.current) {
          dragged.current = false;
          return;
        }
        onDismiss();
      },
    },
  };
}

export interface MobileSheetGripProps {
  phase?: MobileSheetPhase;
  onDismiss: () => void;
  /** 无障碍名；视觉上只有一条横杠，不写任何可见文案。 */
  label?: string;
}

/** 顶部抓手：往下拖或点一下都收起。视觉只有中间一条 36×4 的横杠。 */
export function MobileSheetGrip({ phase = 'open', onDismiss, label = '收起面板' }: MobileSheetGripProps): JSX.Element {
  const { ref, handlers } = useMobileSheetDrag(onDismiss, phase);

  return (
    <button
      type="button"
      ref={ref}
      className="sc-mobile-grip"
      data-mobile-sheet-grip=""
      aria-label={label}
      {...handlers}
    />
  );
}
