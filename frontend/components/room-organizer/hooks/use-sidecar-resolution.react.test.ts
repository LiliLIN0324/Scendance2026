// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveSidecarRef } from '@/lib/sidecar-records';
import { productionPlanSchema, type ProductionPlan } from '../../../../supabase/functions/_shared/production-plan-contract';
import { useSidecarResolution } from './use-sidecar-resolution';

vi.mock('@/lib/sidecar-records', () => ({ resolveSidecarRef: vi.fn() }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const legacy: ProductionPlan = productionPlanSchema.parse({});

describe('useSidecarResolution 读侧解析', () => {
  it('空 ref 同步回落旧整包，不调 IDB 解析', async () => {
    const { result } = renderHook(() => useSidecarResolution({
      projectId: 'p1', kind: 'plan', refId: undefined, legacyFallback: legacy,
    }));
    await waitFor(() => expect(result.current.status).toBe('fallback-legacy'));
    expect(result.current.data).toBe(legacy);
    expect(resolveSidecarRef).not.toHaveBeenCalled();
  });

  it('匿名项目（空编号）同样回落旧整包，不进 IDB', async () => {
    const { result } = renderHook(() => useSidecarResolution({
      projectId: '   ', kind: 'operations', refId: 'ref-1', legacyFallback: legacy,
    }));
    await waitFor(() => expect(result.current.status).toBe('fallback-legacy'));
    expect(result.current.data).toBe(legacy);
    expect(resolveSidecarRef).not.toHaveBeenCalled();
  });

  it('ref 命中独立记录：用记录 data，状态为 record', async () => {
    const recordData: ProductionPlan = structuredClone(legacy);
    vi.mocked(resolveSidecarRef).mockResolvedValue({ status: 'record', record: { id: 'ref-1', projectId: 'p1', kind: 'plan', data: recordData, savedAt: '2026-11-27' }, data: recordData });
    const { result } = renderHook(() => useSidecarResolution({
      projectId: 'p1', kind: 'plan', refId: 'ref-1', legacyFallback: legacy,
    }));
    await waitFor(() => expect(result.current.status).toBe('record'));
    expect(result.current.data).toBe(recordData);
  });

  it('missing：状态置缺失、data 置空，不用旧整包或最新记录顶替', async () => {
    vi.mocked(resolveSidecarRef).mockResolvedValue({ status: 'missing' });
    const { result } = renderHook(() => useSidecarResolution({
      projectId: 'p1', kind: 'plan', refId: 'ref-gone', legacyFallback: legacy,
    }));
    await waitFor(() => expect(result.current.status).toBe('missing'));
    expect(result.current.data).toBeUndefined();
  });

  it('读取异常时回落旧整包只读展示，不抛到组件外', async () => {
    vi.mocked(resolveSidecarRef).mockRejectedValue(new Error('IDB 不可用'));
    const { result } = renderHook(() => useSidecarResolution({
      projectId: 'p1', kind: 'plan', refId: 'ref-1', legacyFallback: legacy,
    }));
    await waitFor(() => expect(result.current.status).toBe('fallback-legacy'));
    expect(result.current.data).toBe(legacy);
  });

  it('切换 ref 时先回 pending，不把上一份记录当成新槽位的数据', async () => {
    const first: ProductionPlan = structuredClone(legacy);
    const second: ProductionPlan = structuredClone(legacy);
    vi.mocked(resolveSidecarRef).mockResolvedValueOnce({ status: 'record', record: { id: 'ref-a', projectId: 'p1', kind: 'plan', data: first, savedAt: '2026-11-27' }, data: first });
    const { result, rerender } = renderHook((props: { refId: string }) => useSidecarResolution({
      projectId: 'p1', kind: 'plan', refId: props.refId, legacyFallback: legacy,
    }), { initialProps: { refId: 'ref-a' } });
    await waitFor(() => expect(result.current.status).toBe('record'));
    expect(result.current.data).toBe(first);

    let release: (value: unknown) => void = () => {};
    vi.mocked(resolveSidecarRef).mockReturnValueOnce(new Promise(resolve => { release = resolve as (value: unknown) => void; }) as never);
    rerender({ refId: 'ref-b' });
    await waitFor(() => expect(result.current.status).toBe('pending'));
    // 关键：新槽位解析未回之前，不得继续展示 ref-a 的记录。
    expect(result.current.data).toBeUndefined();

    release({ status: 'record', record: { id: 'ref-b', projectId: 'p1', kind: 'plan', data: second, savedAt: '2026-11-28' }, data: second });
    await waitFor(() => expect(result.current.data).toBe(second));
    expect(resolveSidecarRef).toHaveBeenCalledTimes(2);
  });

  it('兜底整包每帧新建对象时不重复解析', async () => {
    const a: ProductionPlan = structuredClone(legacy);
    vi.mocked(resolveSidecarRef).mockResolvedValue({ status: 'record', record: { id: 'ref-1', projectId: 'p1', kind: 'plan', data: a, savedAt: '2026-11-27' }, data: a });
    const { result, rerender } = renderHook((props: { fallback: ProductionPlan }) => useSidecarResolution({
      projectId: 'p1', kind: 'plan', refId: 'ref-1', legacyFallback: props.fallback,
    }), { initialProps: { fallback: structuredClone(legacy) } });
    await waitFor(() => expect(result.current.status).toBe('record'));
    for (let frame = 0; frame < 3; frame += 1) rerender({ fallback: structuredClone(legacy) });
    await waitFor(() => expect(resolveSidecarRef).toHaveBeenCalledTimes(1));
    expect(result.current.data).toBe(a);
  });

  it('回落分支直接取最新兜底值，不为兜底更新重跑解析', async () => {
    const next: ProductionPlan = structuredClone(legacy);
    const { result, rerender } = renderHook((props: { fallback: ProductionPlan }) => useSidecarResolution({
      projectId: 'p1', kind: 'plan', refId: undefined, legacyFallback: props.fallback,
    }), { initialProps: { fallback: legacy } });
    await waitFor(() => expect(result.current.status).toBe('fallback-legacy'));
    rerender({ fallback: next });
    expect(result.current.data).toBe(next);
    expect(resolveSidecarRef).not.toHaveBeenCalled();
  });
});
