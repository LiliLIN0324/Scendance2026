// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';

/**
 * 2026-11-20 审计 K5/K11/F10：落位前的朝向与取消要有可点的入口（原来只有 R / Esc），
 * 3D 右键要回到 2D 同一份菜单逻辑（取消放置 / 撤草稿上一点 / 设施菜单），
 * 以及 Windows 习惯的 Ctrl+Y 也得能重做。
 */
const ARM = { slug: 'tent', name: '帐篷', width: 3, depth: 3, templateId: 'oneplan:scale:tent' };

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount() {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={createStarterOutdoorPlan()} onPlanChange={commit} />);
  act(() => { expect(ref.current!.armCatalogFacility(ARM)).toBe(true); });
  return { ref, commit };
}

// 2026-12-04：角度从只读文字改成可填的输入框（用户「旋转只能 15° 15° 加」），
// 断言随之改钉输入框的真实值，比断言文案更严格。
const angleValue = () => (screen.getByTestId('plan-placement-angle') as HTMLInputElement).value;

// 2026-12-04 用户「应该收束到属性卡里面」：浮条取消，参数进属性卡的「待放置」形态。
it('待放置参数在属性卡里，不在画布浮条上', () => {
  mount();
  const card = screen.getByTestId('plan-pending-card');
  expect(card.textContent).toContain('待放置');
  expect(card.textContent).toContain('帐篷');
  // 旧浮条必须彻底下线（同一句不再出现第二次，也不留第二个取消口）。
  expect(screen.queryByTestId('plan-placement-bar')).toBeNull();
  expect(screen.getAllByTestId('plan-placement-cancel')).toHaveLength(1);
});

it('属性卡里的 ±15° 按钮改的就是落位角度', () => {
  mount();
  expect(angleValue()).toBe('0');
  fireEvent.click(screen.getByTestId('plan-placement-rotate-right'));
  expect(angleValue()).toBe('15');
  fireEvent.click(screen.getByTestId('plan-placement-rotate-right'));
  expect(angleValue()).toBe('30');
  fireEvent.click(screen.getByTestId('plan-placement-rotate-left'));
  expect(angleValue()).toBe('15');
});

it('角度可以直接填任意度数，不再被 15° 卡住', () => {
  mount();
  fireEvent.change(screen.getByTestId('plan-placement-angle'), { target: { value: '37.5' } });
  expect(angleValue()).toBe('37.5');
  fireEvent.change(screen.getByTestId('plan-placement-angle'), { target: { value: '211' } });
  expect(angleValue()).toBe('211');
});

it('没有场地边时不假装对齐：浮条「对齐边」不报成功、角度不变', () => {
  mount();
  fireEvent.change(screen.getByTestId('plan-placement-angle'), { target: { value: '37' } });
  fireEvent.click(screen.getByTestId('plan-placement-align-edge'));
  expect(angleValue()).toBe('37');
});

it('属性卡里的取消钮回到浏览态，不写方案', () => {
  const { ref, commit } = mount();
  fireEvent.click(screen.getByTestId('plan-placement-cancel'));
  expect(ref.current!.getMode()).toBe('view');
  expect(screen.queryByTestId('plan-pending-card')).toBeNull();
  expect(commit).not.toHaveBeenCalled();
});

it('3D 右键桥能取消放置（与 Esc / 浮条同一下场）', () => {
  const { ref, commit } = mount();
  act(() => {
    ref.current!.pointerFromPlan('contextmenu', { px: { x: 120, y: 120 }, pt: { x: 4, y: 4 } }, { button: 2 });
  });
  expect(ref.current!.getMode()).toBe('view');
  expect(commit).not.toHaveBeenCalled();
});

it('3D 右键桥在浏览态把设施菜单打开到命中的物件上', () => {
  const { ref } = mount();
  act(() => {
    ref.current!.pointerFromPlan('contextmenu', { px: { x: 120, y: 120 }, pt: { x: 4, y: 4 } }, { button: 2 });
  });
  // 放置态已被取消；再放一件真设施，右键应能选中并弹菜单（菜单本体挂在 React 树里）。
  act(() => {
    ref.current!.addFacility({
      id: '22222222-2222-4222-8222-222222222222',
      templateId: 'oneplan:scale:tent',
      name: '帐篷 1',
      position: { x: 4, y: 4 },
      rotationDeg: 0,
      size: { width: 3, depth: 3 },
      notes: '',
    });
  });
  act(() => {
    ref.current!.pointerFromPlan('contextmenu', { px: { x: 120, y: 120 }, pt: { x: 4, y: 4 } }, { button: 2 });
  });
  expect(ref.current!.getSelectedIds()).toContain('22222222-2222-4222-8222-222222222222');
});

it('布车也用同一张待放置卡，角度控件与设施同一套', () => {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  render(<Canvas ref={ref} plan={createStarterOutdoorPlan()} onPlanChange={commit} />);
  act(() => { ref.current!.setMode('vehicle'); });
  expect(screen.queryByTestId('plan-placement-bar')).toBeNull();
  expect(screen.getByTestId('plan-pending-card').textContent).toContain('待放置');
  fireEvent.click(screen.getByTestId('plan-placement-rotate-right'));
  expect(angleValue()).toBe('15');
  fireEvent.change(screen.getByTestId('plan-placement-angle'), { target: { value: '90' } });
  expect(angleValue()).toBe('90');
});

it('Ctrl+Y 与 Ctrl+Shift+Z 一样能重做', () => {
  const { ref, commit } = mount();
  act(() => { ref.current!.cancelPendingPlacement(); });
  act(() => {
    ref.current!.addFacility({
      id: '33333333-3333-4333-8333-333333333333',
      templateId: 'oneplan:scale:tent',
      name: '帐篷 2',
      position: { x: 6, y: 6 },
      rotationDeg: 0,
      size: { width: 3, depth: 3 },
      notes: '',
    });
  });
  act(() => { ref.current!.undo(); });
  expect(commit.mock.calls.at(-1)![0].facilities).toHaveLength(0);
  fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
  expect(commit.mock.calls.at(-1)![0].facilities).toHaveLength(1);
});
