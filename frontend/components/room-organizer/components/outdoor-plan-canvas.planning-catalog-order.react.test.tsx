// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import { PLANNING_CATALOG_BLOCKS } from '../lib/planning-catalog-view';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';

/**
 * 2026-12-01 用户：「我希望路线出现在出入口的上方」。
 *
 * 这条锁的是面板里的**实际渲染顺序**，不是视图模型的常量：六块的顺序在
 * renderPlanningCatalog() 的 blocks 字面量里又写了一遍，只改常量、忘了挪字面量时，
 * typecheck 与视图模型测试都照过，面板上却仍是出入口在前——用户看不到改动。
 */
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mountPlanningCatalog() {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  render(<Canvas ref={ref} plan={createStarterOutdoorPlan()} libraryPanelMode="planning" onPlanChange={vi.fn()} />);
  return ref;
}

/** a 在文档里排在 b 前面。 */
function isBefore(a: Element, b: Element): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

it('规划档里路线块压在出入口块上方', () => {
  mountPlanningCatalog();
  const routePedestrian = screen.getByTestId('catalog-route-pedestrian');
  const entranceEntry = screen.getByTestId('catalog-node-entry');
  // 岗位瓦片是静态列表；室内构件要等物料库异步就绪，jsdom 里不一定有，所以用岗位当「下游」锚点。
  const laborGuard = screen.getByTestId('catalog-labor-保安');
  expect(isBefore(routePedestrian, entranceEntry)).toBe(true);
  // 只挪了路线这一块：出入口仍在工作人员之上。
  expect(isBefore(entranceEntry, laborGuard)).toBe(true);
});

it('视图模型常量与面板同序：路线排在出入口之前', () => {
  expect(PLANNING_CATALOG_BLOCKS.indexOf('route')).toBeLessThan(PLANNING_CATALOG_BLOCKS.indexOf('entrance'));
  expect(PLANNING_CATALOG_BLOCKS).toEqual(['scope', 'zone', 'route', 'entrance', 'indoor', 'labor']);
});