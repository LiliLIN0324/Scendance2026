'use client';

import { useEffect, useRef, useState } from 'react';
import { resolveSidecarRef, type SidecarKind } from '../../../lib/sidecar-records';

/**
 * D6-2 读侧解析：plan 引用 → 独立侧车记录，空 ref 回落旧整包（只读）。
 *
 * 三态（对齐 `resolveSidecarRef`）：
 * - `pending`：首次进入、异步解析尚未回；
 * - `record`：ref 命中独立记录，`data` 为记录资料；
 * - `fallback-legacy`：ref 为空 / 匿名项目，直接用传入的旧整包字段，**不碰 IDB、不回写**；
 * - `missing`：ref 存在但记录找不到 / 属别的项目；`data` 置空，由上层标待核，不拿当前最新记录顶替。
 *
 * 旧整包仅作打开时的展示兜底；回落分支不触发任何 layout 整包回写。
 */
export type SidecarResolutionStatus = 'pending' | 'record' | 'fallback-legacy' | 'missing';

export interface SidecarResolution<T> {
  status: SidecarResolutionStatus;
  data: T | undefined;
}

export function useSidecarResolution<T>(input: {
  projectId: string;
  kind: SidecarKind;
  refId?: string | undefined;
  legacyFallback?: T | undefined;
}): SidecarResolution<T> {
  const { projectId, kind, refId, legacyFallback } = input;
  // legacy 兜底不参与解析依赖：兜底值在每次渲染现取，避免对象引用抖动触发重复读 IDB。
  const legacyRef = useRef<T | undefined>(input.legacyFallback);
  legacyRef.current = input.legacyFallback;
  const [state, setState] = useState<SidecarResolution<T>>({ status: 'pending', data: input.legacyFallback as T | undefined });
  // 已解析的槽位键：键一变，先回 pending，不把上一份记录当成新槽位的数据展示。
  const resolvedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    const scopeId = projectId.trim();
    const reference = refId?.trim();
    // 匿名/空项目或空 ref：同步回落旧整包，不进 IDB。
    if (!scopeId || !reference) {
      resolvedKeyRef.current = null;
      setState({ status: 'fallback-legacy', data: legacyRef.current });
      return;
    }
    const key = `${scopeId}\u0000${kind}\u0000${reference}`;
    // 换了槽位：先清掉上一份记录，避免旧记录在新槽位名下短暂显示。
    if (resolvedKeyRef.current !== key) {
      resolvedKeyRef.current = key;
      setState({ status: 'pending', data: undefined });
    }
    void (async () => {
      try {
        const result = await resolveSidecarRef({
          projectId: scopeId,
          kind,
          refId: reference,
          // fallback-legacy 原样透传兜底值，类型由调用方泛型收窄。
          legacyFallback: legacyRef.current as never,
        });
        if (!alive) return;
        if (result.status === 'missing') setState({ status: 'missing', data: undefined });
        else setState({ status: result.status, data: result.data as T | undefined });
      } catch {
        // 读取异常不顶替当前记录，回落旧整包只读展示。
        if (alive) setState({ status: 'fallback-legacy', data: legacyRef.current });
      }
    })();
    return () => { alive = false; };
  }, [projectId, kind, refId]);

  // 回落分支的兜底值现取：调用方换了新整包就跟着变，不必为此重跑解析。
  if (state.status === 'fallback-legacy') return { status: 'fallback-legacy', data: legacyFallback };
  return state;
}
