'use client';

import { useEffect, useState } from 'react';
import { emptyBingoSnapshot, readBingoSnapshot, type BingoSnapshot } from '../lib/bingo-status';
import { REVIEW_MARK_CHANGED_EVENT } from '../lib/review-share';

/**
 * 面板头部与审校卡共用的本机评审记录读法。
 * 只读 localStorage；收到分享标记、窗口聚焦或回到页面时重读一次。
 */
export function useBingoSnapshot(): BingoSnapshot {
  const [snapshot, setSnapshot] = useState<BingoSnapshot>(emptyBingoSnapshot);

  useEffect(() => {
    let alive = true;
    const sync = () => {
      if (!alive) return;
      try {
        setSnapshot(readBingoSnapshot(window.localStorage));
      } catch {
        setSnapshot(emptyBingoSnapshot());
      }
    };
    sync();
    window.addEventListener('storage', sync);
    window.addEventListener(REVIEW_MARK_CHANGED_EVENT, sync);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      alive = false;
      window.removeEventListener('storage', sync);
      window.removeEventListener(REVIEW_MARK_CHANGED_EVENT, sync);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  return snapshot;
}