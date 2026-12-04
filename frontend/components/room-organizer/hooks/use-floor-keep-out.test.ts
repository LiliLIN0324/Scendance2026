// @vitest-environment jsdom
/**
 * 单层禁摆区 hook 护栏（2026-12-05 第二十批）。
 *
 * 为什么补：`use-floor-keep-out.ts` 是 `floorKeepOut`（门廊退让 #285 + 下层楼梯井 #372）
 * 的记忆化包装，本身零测试。它坏掉有两种后果：
 *   1. 依赖数组漏掉某个字段 → 布局改了禁摆区不更新，家具能摆进楼梯井/门廊；
 *   2. 依赖数组过宽或每次渲染都新建数组 → 引用不稳定。它的返回值会被下游
 *      `useMemo` / `useEffect` 当依赖用，引用每次都变会直接让下游的碰撞计算
 *      每帧重跑（重则死循环）。
 * 所以这里不去重测 `floorKeepOut` 的几何（它自己有护栏），而是钉这个 hook 的
 * **契约**：只把 width/height/terrain/entrance/floors 交给底层、floorIndex 走第二参、
 * 无关字段（方案名、屋顶）变化不重算、相关字段任一变化必须重算、未重算时返回
 * **同一个数组引用**。
 */
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeFloor, makeLayout } from '../lib/__testfixtures__/fixtures';
import { useFloorKeepOut } from './use-floor-keep-out';
import type { KeepOutRect } from '../lib/geometry';
import type { RoomLayout } from '../lib/types';

const mocked = vi.hoisted(() => ({
  calls: [] as Array<{ building: unknown; floorIndex: number }>,
  state: { nextResult: [{ x0: 0, x1: 1, z0: 0, z1: 1 }] as KeepOutRect[] },
}));

vi.mock('../lib/floor-keep-out', () => ({
  floorKeepOut: (building: unknown, floorIndex: number) => {
    mocked.calls.push({ building, floorIndex });
    return mocked.state.nextResult;
  },
}));

const calls = mocked.calls;
const setResult = (rects: KeepOutRect[]) => { mocked.state.nextResult = rects; };

function layoutWith(overrides: Partial<RoomLayout> = {}): RoomLayout {
  return makeLayout({
    width: 8,
    height: 8,
    floors: [makeFloor(), makeFloor({ id: 'first', name: 'First Floor' })],
    terrain: { frontY: 0, backY: -0.4 },
    entrance: { width: 1.6, depth: 1.2, offset: 0 },
    ...overrides,
  } as Partial<RoomLayout>);
}

afterEach(() => {
  cleanup();
  calls.length = 0;
  setResult([{ x0: 0, x1: 1, z0: 0, z1: 1 }]);
});

describe('useFloorKeepOut', () => {
  it('只把决定禁摆区的五个字段交给底层，floorIndex 走第二参', () => {
    const layout = layoutWith();
    renderHook(() => useFloorKeepOut(layout, 1));
    expect(calls).toHaveLength(1);
    expect(calls[0].floorIndex).toBe(1);
    expect(calls[0].building).toEqual({
      width: 8,
      height: 8,
      terrain: { frontY: 0, backY: -0.4 },
      entrance: { width: 1.6, depth: 1.2, offset: 0 },
      floors: layout.floors,
    });
    // 没有把整份布局（name / roof / 视图设置…）漏给底层。
    expect(Object.keys(calls[0].building as object).sort()).toEqual(
      ['entrance', 'floors', 'height', 'terrain', 'width'],
    );
  });

  it('返回底层算出的禁摆区本身', () => {
    const rects: KeepOutRect[] = [
      { x0: -1, x1: 1, z0: 2, z1: 3 },
      { x0: 3, x1: 4, z0: 0, z1: 1, hole: true },
    ];
    setResult(rects);
    const { result } = renderHook(() => useFloorKeepOut(layoutWith(), 1));
    expect(result.current).toBe(rects);
  });

  it('同一份布局重复渲染不重算，返回同一个数组引用', () => {
    const layout = layoutWith();
    const { result, rerender } = renderHook(() => useFloorKeepOut(layout, 1));
    const first = result.current;
    rerender();
    rerender();
    expect(calls).toHaveLength(1);
    expect(result.current).toBe(first);
  });

  it('无关字段变化（方案名 / 屋顶）不重算', () => {
    const layout = layoutWith();
    const { result, rerender } = renderHook(
      ({ value }: { value: RoomLayout }) => useFloorKeepOut(value, 1),
      { initialProps: { value: layout } },
    );
    const first = result.current;
    rerender({ value: { ...layout, name: '改了个名', roof: { style: 'flat', color: '#000000' } } });
    expect(calls).toHaveLength(1);
    expect(result.current).toBe(first);
  });

  it('五个字段与 floorIndex 任一变化都必须重算', () => {
    const base = layoutWith();
    const cases: Array<[string, Partial<RoomLayout>, number]> = [
      ['width', { width: 9 }, 1],
      ['height', { height: 9 }, 1],
      ['terrain', { terrain: { frontY: 0, backY: -0.8 } }, 1],
      ['entrance', { entrance: { width: 2, depth: 1.2 } }, 1],
      ['floors', { floors: [makeFloor(), makeFloor({ id: 'first' }), makeFloor({ id: 'second' })] }, 1],
      ['floorIndex', {}, 0],
    ];
    for (const [label, overrides, floorIndex] of cases) {
      calls.length = 0;
      const { result, rerender } = renderHook(
        ({ value, index }: { value: RoomLayout; index: number }) => useFloorKeepOut(value, index),
        { initialProps: { value: base, index: 1 } },
      );
      expect(calls).toHaveLength(1);
      rerender({ value: { ...base, ...overrides } as RoomLayout, index: floorIndex });
      expect(calls, `${label} 变化后应重算`).toHaveLength(2);
      expect(calls[1].floorIndex, label).toBe(floorIndex);
      // 重算后引用可以变（底层每次返回新数组），但内容仍来自底层。
      expect(result.current).toBe(mocked.state.nextResult);
      cleanup();
    }
  });

  it('字段被清空（terrain / entrance 整个字段删掉）同样重算，不沿用旧值', () => {
    const base = layoutWith();
    const { rerender } = renderHook(
      ({ value }: { value: RoomLayout }) => useFloorKeepOut(value, 1),
      { initialProps: { value: base } },
    );
    const { terrain: _terrain, entrance: _entrance, ...cleared } = base;
    rerender({ value: cleared as RoomLayout });
    expect(calls).toHaveLength(2);
    expect((calls[1].building as { terrain?: unknown }).terrain).toBeUndefined();
    expect((calls[1].building as { entrance?: unknown }).entrance).toBeUndefined();
  });

  it('floorIndex 变化时底层收到新下标（楼梯井禁摆区按楼层错位）', () => {
    const layout = layoutWith();
    const { rerender } = renderHook(
      ({ index }: { index: number }) => useFloorKeepOut(layout, index),
      { initialProps: { index: 0 } },
    );
    rerender({ index: 1 });
    rerender({ index: 2 });
    expect(calls.map((call) => call.floorIndex)).toEqual([0, 1, 2]);
  });
});
