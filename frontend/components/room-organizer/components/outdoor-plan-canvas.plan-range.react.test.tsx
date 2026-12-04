// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';
import type { PlanPoint } from '../../../../supabase/functions/_shared/site-plan';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount() {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={createStarterOutdoorPlan()} onPlanChange={commit} />);
  return { ref, commit };
}

/** 手点一个顶点：px 两两拉开，避免被当成「点回起点闭合」。 */
function clickVertex(ref: React.RefObject<OutdoorPlanCanvasHandle>, pt: PlanPoint, index: number) {
  act(() => {
    const hit = { px: { x: 120 + index * 90, y: 120 + index * 40 }, pt };
    ref.current!.pointerFromPlan('down', hit, { button: 0 });
    ref.current!.pointerFromPlan('up', hit, { button: 0 });
  });
}

const status = () => screen.getAllByRole('status').map(node => node.textContent).join(' ');

/**
 * 2026-12-05 dev 3002 真机走查：概览缩放下手点 4 个顶点再闭合 → saveOutdoorProjectRecord
 * 抛 ZodError、规划完全不落盘（用户画的红线静默丢失）。范围闸必须落在画布提交之前：
 * 越界就当场拒绝并说清「先放大地图」，坏 plan 一个字节都不许进 state。
 */
it('手点越界红线再闭合：拒绝提交并说明「先放大地图」，不产生坏 plan', () => {
  const { ref, commit } = mount();
  act(() => { ref.current!.setMode('boundary'); });
  const far = [{ x: -9000, y: -9000 }, { x: 9000, y: -9000 }, { x: 9000, y: 9000 }, { x: -9000, y: 9000 }];
  far.forEach((pt, index) => clickVertex(ref, pt, index));
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(commit).not.toHaveBeenCalled();
  expect(status()).toContain('±5000 m');
  expect(ref.current!.getMode()).toBe('boundary');
});

it('范围内的红线照常闭合提交（范围闸不误伤正常圈画）', () => {
  const { ref, commit } = mount();
  act(() => { ref.current!.setMode('boundary'); });
  const near = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }];
  near.forEach((pt, index) => clickVertex(ref, pt, index));
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(commit).toHaveBeenCalledOnce();
  expect(commit.mock.calls[0][0].boundary).toHaveLength(4);
  expect(commit.mock.calls[0][0].designScope).toHaveLength(4);
});

/**
 * 2026-12-05 真机走查第二处缺陷：拒绝原因原本只挂在「属性」卡里（selectionInspectorZone），
 * 而宿主模式（真实编辑器布局）下没选中物件时那张卡只渲染空状态引导 → 用户被拒了却什么都看不见。
 * 上面两条用例是无宿主布局，看得到文案，恰好掩盖了这个分叉；这条钉住宿主布局。
 */
it('宿主模式（编辑器布局）下拒绝原因显示在画布上，且同一句不出现两处', () => {
  const host = document.createElement('div');
  host.id = 'scd-measure-host';
  document.body.appendChild(host);
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={createStarterOutdoorPlan()} onPlanChange={commit} measureHostId="scd-measure-host" />);
  act(() => { ref.current!.setMode('boundary'); });
  const far = [{ x: -9000, y: -9000 }, { x: 9000, y: -9000 }, { x: 9000, y: 9000 }, { x: -9000, y: 9000 }];
  far.forEach((pt, index) => clickVertex(ref, pt, index));
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(commit).not.toHaveBeenCalled();
  const pill = screen.getByTestId('outdoor-edit-message');
  expect(pill.textContent).toContain('±5000 m');
  expect(screen.getAllByText(/±5000 m/)).toHaveLength(1);
  host.remove();
});
