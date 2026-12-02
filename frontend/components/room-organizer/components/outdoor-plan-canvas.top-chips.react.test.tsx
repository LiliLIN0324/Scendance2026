// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Canvas from './outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';

/**
 * 2026-12-02 用户截图：「暂未取得真实范围，可在地图上手画」与「底图加载中…」同时出现时叠成一团，
 * 两行字互相盖住。根因是每枚胶囊各自 absolute + top 硬偏移（底图胶囊 14、范围胶囊也 14）。
 * 这里钉住结构：顶中状态只有一列，范围胶囊作为槽位进列，槽位自己不再定位。
 */
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('顶中状态胶囊排成一列，范围胶囊进列而不是各自定位', () => {
  render(
    <Canvas
      plan={createStarterOutdoorPlan()}
      topCenterSlot={<div data-testid="outdoor-shape-loading">暂未取得真实范围，可在地图上手画</div>}
    />,
  );
  const stack = screen.getByTestId('outdoor-top-chips');
  expect(stack.style.display).toBe('flex');
  expect(stack.style.flexDirection).toBe('column');
  expect(parseFloat(stack.style.top)).toBe(14);
  const pill = screen.getByTestId('outdoor-shape-loading');
  // 槽位是列的直接子节点：与底图/越界/重叠胶囊同列，靠列排先后，不靠 top 相加让位。
  expect(pill.parentElement).toBe(stack);
  expect(pill.style.position).toBe('');
});

it('没有顶中状态时不挂空列', () => {
  render(<Canvas plan={createStarterOutdoorPlan()} />);
  expect(screen.queryByTestId('outdoor-top-chips')).toBeNull();
});
