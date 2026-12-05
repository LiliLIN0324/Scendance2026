// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { planZoneSemanticLabels, planZoneSemantics, sitePlanDataSchema, type SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { ACTIVITY_RECIPES } from '../lib/event-recipes/registry';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import { CUSTOM_ZONE_LABEL, PLANNING_CATALOG_BLOCKS } from '../lib/planning-catalog-view';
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
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mountPlanningCatalog(activityType?: string | null, initialPlan = createStarterOutdoorPlan()) {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  // 使用真实父组件回传方案，不能让旧 props 掩盖创建 / 撤销后的持久化字段丢失。
  function Host({ activityType }: { activityType: string | null | undefined }) {
    const [plan, setPlan] = useState(initialPlan);
    return <Canvas ref={ref} plan={plan} activityType={activityType ?? null} libraryPanelMode="planning"
      initialView={{ lng: initialPlan.anchor!.lng, lat: initialPlan.anchor!.lat, zoom: 20 }}
      onPlanChange={(next: SitePlanData) => { commit(next); setPlan(next); }} />;
  }
  const view = render(<Host activityType={activityType} />);
  return {
    ref,
    commit,
    plan: () => ref.current!.getEditVisuals().plan,
    rerenderActivity: (next?: string | null) => view.rerender(<Host activityType={next} />),
    ...view,
  };
}

const activitySelect = () => screen.getByRole<HTMLSelectElement>('combobox', { name: '分区活动类型' });
const zoneGroup = () => within(screen.getByRole('group', { name: '分区' }));

function expectGenericZones() {
  expect(activitySelect().value).toBe('');
  expect(zoneGroup().getAllByRole('button').map(button => button.textContent?.replace(/^\+/, ''))).toEqual([
    ...planZoneSemantics.map(semantic => planZoneSemanticLabels[semantic]),
    CUSTOM_ZONE_LABEL,
  ]);
  for (const semantic of planZoneSemantics) {
    expect(screen.getByTestId(`catalog-zone-${semantic}`).textContent).toBe(planZoneSemanticLabels[semantic]);
  }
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

it('科技大会默认显示活动原名，活动选择器完整沿用配方目录', () => {
  const { commit, ref } = mountPlanningCatalog('科技大会');
  const select = activitySelect();
  expect(select.value).toBe('tech-conference');
  expect(Array.from(select.options, option => ({ value: option.value, label: option.label }))).toEqual([
    { value: '', label: '通用分区' },
    ...[...ACTIVITY_RECIPES.values()].map(activity => ({ value: activity.id, label: activity.label })),
  ]);
  for (const [key, label] of [
    ['keynote-stage', '主会场舞台'], ['keynote-seated', '主会场坐席'], ['forums', '平行论坛'],
    ['roundtable', '圆桌'], ['expo', '科技展台'], ['poster', '海报展示'],
  ]) {
    expect(screen.getByTestId(`catalog-zone-tech-conference-${key}`).textContent).toBe(label);
  }
  expect(screen.queryByTestId('catalog-zone-stage')).toBeNull();
  expect(commit).not.toHaveBeenCalled();
  expect(ref.current!.canUndo()).toBe(false);
});

it('同 semantic 与同配方候选按独立 key 互斥选中，再点同一项取消，不写方案', () => {
  const { commit, plan } = mountPlanningCatalog('科技大会');
  const baseline = structuredClone(plan());
  for (const key of ['keynote-stage', 'forums', 'roundtable', 'expo', 'poster']) {
    const tile = screen.getByTestId(`catalog-zone-tech-conference-${key}`);
    fireEvent.click(tile);
    expect(zoneGroup().getAllByRole('button', { pressed: true })).toEqual([tile]);
  }
  fireEvent.click(screen.getByTestId('catalog-zone-tech-conference-poster'));
  expect(zoneGroup().queryAllByRole('button', { pressed: true })).toEqual([]);
  expect(plan()).toEqual(baseline);
  expect(commit).not.toHaveBeenCalled();
});

it('手选音乐节只切候选目录，出现主舞台，不沿用科技大会的选中项或写方案', () => {
  const { commit, plan, ref } = mountPlanningCatalog('科技大会');
  const baseline = structuredClone(plan());
  fireEvent.click(screen.getByTestId('catalog-zone-tech-conference-expo'));
  fireEvent.change(activitySelect(), { target: { value: 'music-festival' } });
  expect(activitySelect().value).toBe('music-festival');
  expect(screen.getByTestId('catalog-zone-music-festival-main-stage').textContent).toBe('主舞台');
  expect(screen.queryByTestId('catalog-zone-tech-conference-expo')).toBeNull();
  expect(screen.queryByTestId('catalog-zone-tech-conference-keynote-stage')).toBeNull();
  expect(zoneGroup().queryAllByRole('button', { pressed: true })).toEqual([]);
  expect(plan()).toEqual(baseline);
  expect(commit).not.toHaveBeenCalled();
  expect(ref.current!.canUndo()).toBe(false);
});

it('未手选时 activityType 从科技大会 rerender 为音乐节，目录自动跟随且不写方案', () => {
  const { rerenderActivity, plan, commit } = mountPlanningCatalog('科技大会');
  const baseline = structuredClone(plan());
  expect(activitySelect().value).toBe('tech-conference');
  fireEvent.click(screen.getByTestId('catalog-zone-tech-conference-expo'));
  expect(zoneGroup().getAllByRole('button', { pressed: true })).toHaveLength(1);
  rerenderActivity('音乐节');
  expect(zoneGroup().queryAllByRole('button', { pressed: true })).toEqual([]);
  expect(activitySelect().value).toBe('music-festival');
  expect(screen.getByTestId('catalog-zone-music-festival-main-stage').textContent).toBe('主舞台');
  expect(screen.queryByTestId('catalog-zone-tech-conference-forums')).toBeNull();
  rerenderActivity(null);
  expectGenericZones();
  expect(plan()).toEqual(baseline);
  expect(commit).not.toHaveBeenCalled();
});

it('没有活动时默认通用，仍可手选科技大会，再切回通用，不写方案', () => {
  const { commit, plan } = mountPlanningCatalog();
  const baseline = structuredClone(plan());
  expectGenericZones();
  fireEvent.change(activitySelect(), { target: { value: 'tech-conference' } });
  expect(activitySelect().value).toBe('tech-conference');
  expect(screen.getByTestId('catalog-zone-tech-conference-forums').textContent).toBe('平行论坛');
  expect(screen.getByTestId('catalog-zone-tech-conference-expo').textContent).toBe('科技展台');
  expect(screen.queryByTestId('catalog-zone-stage')).toBeNull();
  fireEvent.change(activitySelect(), { target: { value: '' } });
  expectGenericZones();
  expect(screen.queryByTestId('catalog-zone-tech-conference-forums')).toBeNull();
  expect(plan()).toEqual(baseline);
  expect(commit).not.toHaveBeenCalled();
});

it.each([null, '', '   \u3000', '未登记的活动类型'])('空白或未知活动 %s 只展示通用候选，不编标签', activityType => {
  const { commit } = mountPlanningCatalog(activityType);
  expectGenericZones();
  expect(screen.queryByTestId('catalog-zone-tech-conference-keynote-stage')).toBeNull();
  expect(screen.queryByTestId('catalog-zone-music-festival-main-stage')).toBeNull();
  expect(commit).not.toHaveBeenCalled();
});

it.each([
  { key: 'forums', name: '平行论坛', purpose: 'audience', materialId: 'paving-warm-gray' },
  { key: 'expo', name: '科技展台', purpose: 'exhibition', materialId: 'wood-warm-oak' },
] as const)('手画$name保存原名、用途与铺地对象，不自动生成设施，JSON 往返与撤销重做不丢字段', ({ key, name, purpose, materialId }) => {
  const input: SitePlanData = {
    ...createStarterOutdoorPlan({ lng: 120, lat: 30, crs: 'gcj-02', source: 'manual' }),
    boundary: [{ x: -30, y: -30 }, { x: 30, y: -30 }, { x: 30, y: 30 }, { x: -30, y: 30 }],
  };
  const inputBefore = structuredClone(input);
  const { ref, plan, commit } = mountPlanningCatalog('科技大会', input);
  const baseline = structuredClone(plan());
  act(() => { ref.current!.setSnapOn(false); });
  fireEvent.click(screen.getByTestId(`catalog-zone-tech-conference-${key}`));
  expect(commit).not.toHaveBeenCalled();
  // 与 ground.react.test.tsx 相同的真实绘制入口：点选顶点后 Enter 完成，不直接调用建区函数。
  const points = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 }];
  points.forEach((pt, index) => act(() => {
    const hit = { px: { x: 120 + index * 90, y: 120 + index * 40 }, pt };
    ref.current!.pointerFromPlan('down', hit, { button: 0 });
    ref.current!.pointerFromPlan('up', hit, { button: 0 });
  }));
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(commit).toHaveBeenCalledOnce();
  expect(plan().zones).toHaveLength(1);
  const expected = {
    name,
    semantic: 'functional',
    purpose,
    polygon: points,
    groundSurface: { materialId, rotationDeg: 0 },
  };
  expect(plan().zones[0]).toMatchObject(expected);
  expect(commit.mock.calls[0]![0].zones[0]).toMatchObject(expected);
  expect(plan().zones[0]!.recipe).toBeUndefined();
  expect(plan().facilities).toEqual(baseline.facilities);
  expect(plan().routes).toEqual(baseline.routes);
  expect(plan().nodes).toEqual(baseline.nodes);
  const saved = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(plan())));
  expect(saved.zones[0]).toMatchObject(expected);
  const created = structuredClone(plan());
  act(() => { ref.current!.undo(); });
  expect(plan()).toEqual(baseline);
  act(() => { ref.current!.redo(); });
  expect(plan()).toEqual(created);
  expect(input).toEqual(inputBefore);
});