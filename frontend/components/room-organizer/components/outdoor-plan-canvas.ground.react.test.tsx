// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Canvas, { type OutdoorPlanCanvasHandle } from './outdoor-plan-canvas';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import { computeSmartZoneLayout, createRecipeZoneRule, defaultSmartZoneConfig, withRecipeZoneRules, type SmartZoneRule, type SmartZoneState } from '../lib/smart-zone-layout';
import * as ground from '../lib/ground-materials';
import { recipeAllocationKey } from '../lib/event-recipes/types';
import { planZoneSemantics, sitePlanDataSchema, type PlanFacility, type PlanGroundSurface, type PlanZone, type SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

const zoneId = '11111111-1111-4111-8111-111111111111';
const prototype: PlanFacility = {
  id: '22222222-2222-4222-8222-222222222222', templateId: 'booth-2x2', name: '展位样例',
  position: { x: 0, y: 0 }, size: { width: 1, depth: 1 }, rotationDeg: 0, notes: '',
};
const polygon = [{ x: -5, y: -4 }, { x: 5, y: -4 }, { x: 5, y: 4 }, { x: 0, y: 5 }, { x: -5, y: 4 }];
function fixture(recipe = false) {
  const plan: SitePlanData = {
    ...createStarterOutdoorPlan({ lng: 120, lat: 30, crs: 'gcj-02', source: 'manual' }),
    boundary: [{ x: -30, y: -30 }, { x: 30, y: -30 }, { x: 30, y: 30 }, { x: -30, y: 30 }],
    zones: [{ id: zoneId, semantic: 'audience', name: '观众区', polygon, notes: '保留备注', opacity: 0.35, environment: 'outdoor' }],
  };
  const rule: SmartZoneRule = { config: defaultSmartZoneConfig('seating'), prototype, managed: {} };
  const placed = computeSmartZoneLayout(plan, zoneId, polygon, rule);
  if (!recipe) return placed;
  const facilities = placed.plan.facilities.map((item, index) => ({ ...item, allocationKey: recipeAllocationKey(zoneId, `p${index}`) }));
  const managed = Object.fromEntries(facilities.map((item, index) => [`p${index}`, item]));
  const recipeRule = createRecipeZoneRule({ id: 'zone-standing', version: 1, params: { perPersonM2: 1 }, seed: 23 }, managed, 270);
  return { plan: withRecipeZoneRules({ ...placed.plan, facilities }, { [zoneId]: recipeRule }), rule: recipeRule };
}

const images: HTMLImageElement[] = [];
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('Image', class {
    constructor() {
      const image = document.createElement('img');
      images.push(image);
      return image;
    }
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Real parent feedback is essential: stale props must not mask undo/redo bugs. */
function mount(input = fixture(), readOnly = false, planning = false) {
  const ref = createRef<OutdoorPlanCanvasHandle>();
  const commit = vi.fn();
  const initialRules = { [zoneId]: input.rule };
  let setReadOnly!: (value: boolean) => void;
  function Host() {
    const [plan, setPlan] = useState(input.plan);
    const [smartZones, setSmartZones] = useState<SmartZoneState>(initialRules);
    const [readonly, updateReadOnly] = useState(readOnly);
    setReadOnly = updateReadOnly;
    return <Canvas ref={ref} plan={plan} smartZones={smartZones} generationProjectId="zone-ground-test"
      initialView={{ lng: 120, lat: 30, zoom: 20 }} libraryPanelMode={planning ? 'planning' : 'objects'}
      {...(!readonly ? { onPlanChange: (next: SitePlanData, rules?: SmartZoneState) => {
        commit(next, rules); setPlan(next); setSmartZones(rules ?? {});
      } } : {})} />;
  }
  const view = render(<Host />);
  act(() => { ref.current!.setSnapOn(false); ref.current!.inspectZone(zoneId); ref.current!.setMode('view'); });
  const plan = () => ref.current!.getEditVisuals().plan;
  const surface = () => plan().zones[0].groundSurface;
  return { ref, commit, initialRules, plan, surface, ...view, setReadOnly: (value: boolean) => act(() => setReadOnly(value)) };
}
const panel = (zoneName = '观众区') => screen.getByRole('region', { name: `分区「${zoneName}」铺地` });
const choose = (name: string, zoneName = '观众区') => fireEvent.click(within(panel(zoneName)).getByRole('button', { name }));
function expectSelection(name: string, zoneName = '观众区') {
  const selected = within(panel(zoneName)).getAllByRole('button', { pressed: true });
  expect(selected).toEqual([within(panel(zoneName)).getByRole('button', { name })]);
  const opacity = screen.queryByRole('slider', { name: `分区「${zoneName}」透明度` });
  if (name === '不填充') expect(opacity).not.toBeNull();
  else expect(opacity).toBeNull();
}
function expectNoRecommendation() {
  const placedToggle = screen.getByRole('button', { name: '已放置物件' });
  const headerButtons = Array.from(placedToggle.parentElement!.children).filter(element => element.tagName === 'BUTTON');
  expect(headerButtons).toEqual([placedToggle]);
  expect(screen.queryByRole('button', { name: /推荐.*铺地|铺地.*推荐/, hidden: true })).toBeNull();
}
const turn = () => fireEvent.click(within(panel()).getByRole('button', { name: /^转向 90°/ }));
function withoutGround(plan: SitePlanData) {
  return { ...plan, zones: plan.zones.map(({ groundSurface: _groundSurface, ...zone }) => zone) };
}

it.each([false, true])('真实属性卡选择/旋转/不填充每步可撤销重做，几何、物料与规则不变（recipe=%s）', recipe => {
  const input = fixture(recipe);
  const { ref, commit, surface, plan, initialRules } = mount(input);
  const baseline = structuredClone(input.plan);
  expectSelection('暖灰方砖');
  expect(surface()).toBeUndefined();
  expect(commit).not.toHaveBeenCalled();
  expect(ref.current!.canUndo()).toBe(false);
  choose('暖灰方砖');
  expect(commit).not.toHaveBeenCalled();
  choose('苔绿草地');
  expect(screen.queryByRole('slider', { name: '分区「观众区」透明度' })).toBeNull();
  expect(screen.getByLabelText('分区「观众区」颜色')).toBeTruthy();
  choose('苔绿草地');
  expect(commit).toHaveBeenCalledTimes(1);
  turn();
  choose('浅木色地板');
  turn(); turn(); turn();
  choose('不填充');
  const steps: (PlanGroundSurface | null | undefined)[] = [
    undefined,
    { materialId: 'grass-moss', rotationDeg: 0 },
    { materialId: 'grass-moss', rotationDeg: 90 },
    { materialId: 'wood-warm-oak', rotationDeg: 90 },
    { materialId: 'wood-warm-oak', rotationDeg: 180 },
    { materialId: 'wood-warm-oak', rotationDeg: 270 },
    { materialId: 'wood-warm-oak', rotationDeg: 0 },
    null,
  ];
  expect(commit).toHaveBeenCalledTimes(7);
  expect(surface()).toBeNull();
  expect(screen.getByRole('slider', { name: '分区「观众区」透明度' })).toBeTruthy();
  choose('不填充');
  expect(commit).toHaveBeenCalledTimes(7);
  function unchanged() {
    const current = surface();
    expectSelection(current === null ? '不填充' : ground.getGroundMaterial(current?.materialId ?? 'paving-warm-gray')!.name);
    expectNoRecommendation();
    expect(withoutGround(plan())).toEqual(baseline);
    expect(plan().zones[0].polygon).toEqual(polygon);
    expect(plan().facilities).toEqual(baseline.facilities);
    expect(ref.current!.getSmartZones()).toEqual(initialRules);
  }
  for (let index = steps.length - 2; index >= 0; index--) {
    act(() => { ref.current!.undo(); });
    expect(surface()).toEqual(steps[index]);
    unchanged();
  }
  expect(ref.current!.canUndo()).toBe(false);
  for (const expected of steps.slice(1)) {
    act(() => { ref.current!.redo(); });
    expect(surface()).toEqual(expected);
    unchanged();
  }
  expect(ref.current!.canRedo()).toBe(false);
  for (const [next, rules] of commit.mock.calls) {
    expect(withoutGround(next)).toEqual(baseline);
    expect(rules).toEqual(initialRules);
  }
  expect(input.plan).toEqual(baseline);
});

it('外观和布置分区显示，切回保留阵列草稿但撤掉候选，切换本身不写方案', () => {
  vi.useFakeTimers();
  try {
    const { ref, commit } = mount();
    expect(panel()).toBeTruthy();
    expect(screen.queryByRole('spinbutton', { name: '件距（m）' })).toBeNull();
    expect(screen.queryByRole('button', { name: '应用配方' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '布置' }));
    expect(screen.queryByRole('slider', { name: '填充大小' })).toBeNull();
    const gap = screen.getByRole('spinbutton', { name: '件距（m）' });
    fireEvent.change(gap, { target: { value: '1.7' } });
    act(() => vi.advanceTimersByTime(250));
    expect(screen.getByTestId('smart-zone-preview')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '外观' }));
    act(() => vi.advanceTimersByTime(250));
    expect(screen.queryByTestId('smart-zone-preview')).toBeNull();
    expect(commit).not.toHaveBeenCalled();
    expect(ref.current!.canUndo()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '布置' }));
    expect((screen.getByRole('spinbutton', { name: '件距（m）' }) as HTMLInputElement).value).toBe('1.7');
  } finally { vi.useRealTimers(); }
});

it('材质大小与不透明度可撤销重做，不改变分区或布置，切换材质不丢设置', () => {
  const input = fixture();
  const { ref, surface, plan } = mount(input);
  fireEvent.change(screen.getByRole('slider', { name: '填充大小' }), { target: { value: '4' } });
  fireEvent.change(screen.getByRole('slider', { name: '材质不透明度' }), { target: { value: '0.4' } });
  choose('浅木色地板');
  expect(surface()).toEqual({ materialId: 'wood-warm-oak', rotationDeg: 0, scale: 4, opacity: 0.4 });
  expect(withoutGround(plan())).toEqual(input.plan);
  expect(sitePlanDataSchema.parse(JSON.parse(JSON.stringify(plan()))).zones[0].groundSurface).toEqual(surface());
  act(() => ref.current!.undo());
  expect(surface()?.materialId).toBe('paving-warm-gray');
  act(() => ref.current!.undo());
  expect((screen.getByRole('slider', { name: '材质不透明度' }) as HTMLInputElement).value).toBe('1');
  act(() => ref.current!.undo());
  expect(surface()).toBeUndefined();
  expect((screen.getByRole('slider', { name: '填充大小' }) as HTMLInputElement).value).toBe('2');
  act(() => ref.current!.redo());
  act(() => ref.current!.redo());
  act(() => ref.current!.redo());
  expect(surface()).toEqual({ materialId: 'wood-warm-oak', rotationDeg: 0, scale: 4, opacity: 0.4 });
  expect(withoutGround(plan())).toEqual(input.plan);
});

it('8款均写入真实分区，设施层锁不阻挡铺地', () => {
  const input = fixture();
  const { ref, commit, surface, plan } = mount(input);
  fireEvent.click(screen.getByTestId('layer-lock-facility'));
  for (const material of ground.groundMaterials) {
    const tile = within(panel()).getByRole('button', { name: material.name });
    expect((tile as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(tile);
    expect(surface()).toEqual({ materialId: material.id, rotationDeg: 0 });
    expect(tile.getAttribute('aria-pressed')).toBe('true');
  }
  expect(commit).toHaveBeenCalledTimes(8);
  expect(plan().facilities).toEqual(input.plan.facilities);
  expect(ref.current!.getSmartZones()).toEqual({ [zoneId]: input.rule });
});

it.each(['locked', 'hidden'] as const)('分区层%s后旧控件不能写入；恢复后可正常选择', mode => {
  const { ref, commit, surface } = mount();
  expectSelection('暖灰方砖');
  expectNoRecommendation();
  expect(commit).not.toHaveBeenCalled();
  choose('沙米地毯');
  commit.mockClear();
  const oldTile = within(panel()).getByRole('button', { name: '苔绿草地' });
  const oldTurn = within(panel()).getByRole('button', { name: /^转向/ });
  const oldRestore = within(panel()).getByRole('button', { name: '不填充' });
  const layerControl = mode === 'locked'
    ? screen.getByTestId('layer-lock-zone')
    : screen.getByRole('checkbox', { name: '显示观众区图层' });
  fireEvent.click(layerControl);
  expectNoRecommendation();
  fireEvent.click(oldTile); fireEvent.click(oldTurn); fireEvent.click(oldRestore);
  act(() => { expect(ref.current!.inspectZone(zoneId)).toBe(false); });
  expect(commit).not.toHaveBeenCalled();
  expect(surface()).toEqual({ materialId: 'carpet-sand', rotationDeg: 0 });
  fireEvent.click(layerControl);
  act(() => { expect(ref.current!.inspectZone(zoneId)).toBe(true); });
  choose('苔绿草地');
  expect(surface()).toEqual({ materialId: 'grass-moss', rotationDeg: 0 });
  expect(commit).toHaveBeenCalledTimes(1);
});

it('只读入口不开放铺地；属性卡打开后失去写权限不能更改已有铺地', () => {
  const readonly = mount(fixture(), true);
  expect(screen.queryByRole('region', { name: '分区「观众区」铺地' })).toBeNull();
  expectNoRecommendation();
  expect(readonly.surface()).toBeUndefined();
  expect(readonly.commit).not.toHaveBeenCalled();
  expect(readonly.ref.current!.canUndo()).toBe(false);
  readonly.unmount();
  const { setReadOnly, commit, surface } = mount();
  choose('炭灰沥青');
  commit.mockClear();
  const oldButtons = within(panel()).getAllByRole('button');
  setReadOnly(true);
  expectNoRecommendation();
  expect(screen.queryByRole('region', { name: '分区「观众区」铺地' })).toBeNull();
  for (const button of oldButtons) fireEvent.click(button);
  expect(commit).not.toHaveBeenCalled();
  expect(surface()).toEqual({ materialId: 'asphalt-charcoal', rotationDeg: 0 });
});

it('旧方案undefined默认贴图未就绪时阻止截图和封面，真实加载后可截取且不改方案', () => {
  const ready = vi.spyOn(ground, 'groundSurfacesReady');
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,ground');
  const input = fixture();
  const baseline = structuredClone(input.plan);
  const { ref, commit, surface, plan } = mount(input);
  expect(surface()).toBeUndefined();
  expectSelection('暖灰方砖');
  const material = ground.getGroundMaterial('paving-warm-gray')!;
  const image = images.findLast(item => item.getAttribute('src') === ground.groundAssetUrl(material.maps.albedo.file))!;
  expect(image).toBeInstanceOf(HTMLImageElement);
  act(() => {
    expect(ref.current!.captureImage()).toBeNull();
    expect(ref.current!.captureStageImage()).toBeNull();
  });
  expect(ready.mock.calls).toEqual([
    [[{ materialId: 'paving-warm-gray', rotationDeg: 0 }], 'albedo'],
    [[{ materialId: 'paving-warm-gray', rotationDeg: 0 }], 'albedo'],
  ]);
  expect(encode).not.toHaveBeenCalled();
  Object.defineProperties(image, { naturalWidth: { value: 1024 }, naturalHeight: { value: 1024 } });
  fireEvent.load(image);
  act(() => { expect(ref.current!.captureImage()).toBe('data:image/png;base64,ground'); });
  expect(encode).toHaveBeenCalledOnce();
  expect(surface()).toBeUndefined();
  expect(plan()).toEqual(baseline);
  expect(input.plan).toEqual(baseline);
  expect(commit).not.toHaveBeenCalled();
  expect(ref.current!.canUndo()).toBe(false);
});

it('异步铺地图片完成触发2D重绘，不提交方案，卸载清理全部图片订阅', () => {
  const subscribe = ground.subscribeGroundImages;
  const cleanups: ReturnType<typeof vi.fn>[] = [];
  vi.spyOn(ground, 'subscribeGroundImages').mockImplementation(listener => {
    const unsubscribe = vi.fn(subscribe(listener));
    cleanups.push(unsubscribe);
    return unsubscribe;
  });
  const { commit, unmount } = mount();
  choose('细灰砾石');
  const material = ground.getGroundMaterial('gravel-fine-gray')!;
  const image = images.findLast(item => item.getAttribute('src') === ground.groundAssetUrl(material.maps.albedo.file))!;
  const getContext = vi.mocked(HTMLCanvasElement.prototype.getContext);
  getContext.mockClear();
  commit.mockClear();
  Object.defineProperties(image, { naturalWidth: { value: 1024 }, naturalHeight: { value: 1024 } });
  fireEvent.load(image);
  expect(getContext).toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
  expect(cleanups.length).toBeGreaterThanOrEqual(2);
  unmount();
  for (const unsubscribe of cleanups) expect(unsubscribe).toHaveBeenCalledTimes(1);
});

function legacyLevelsFixture() {
  const input = fixture();
  input.plan.levels = [
    { id: '33333333-3333-4333-8333-333333333333', name: '当前方案' },
    { id: '44444444-4444-4444-8444-444444444444', name: '另一方案' },
  ];
  for (const [index, semantic] of planZoneSemantics.filter(item => item !== 'audience').entries()) {
    const level = input.plan.levels[index % input.plan.levels.length];
    input.plan.zones.push({
      id: crypto.randomUUID(), name: `${level.name}·${semantic}`, semantic, polygon, notes: '', levelId: level.id,
    });
  }
  return input;
}

it('所有层旧分区立即选中实际默认材质，无需按钮，不改方案、规则或撤销历史', () => {
  const input = legacyLevelsFixture();
  const baseline = structuredClone(input.plan);
  const { ref, plan, commit, initialRules } = mount(input);
  const knownDefaults: Partial<Record<PlanZone['semantic'], PlanGroundSurface['materialId']>> = {
    audience: 'paving-warm-gray', reserved: 'concrete-soft-gray', indoor: 'wood-warm-oak',
    parking: 'asphalt-charcoal', stage: 'carpet-charcoal',
  };
  for (const level of input.plan.levels!) {
    act(() => { expect(ref.current!.setActiveLevel(level.id)).toBe(true); });
    for (const zone of input.plan.zones.filter(item => (item.levelId ?? input.plan.levels![0].id) === level.id)) {
      act(() => { expect(ref.current!.inspectZone(zone.id)).toBe(true); });
      const resolved = ground.resolveZoneGroundSurface(zone);
      expect(resolved).not.toBeNull();
      const knownDefault = knownDefaults[zone.semantic];
      if (knownDefault) expect(resolved).toEqual({ materialId: knownDefault, rotationDeg: 0 });
      expectSelection(ground.getGroundMaterial(resolved!.materialId)!.name, zone.name);
      expectNoRecommendation();
      expect(plan()).toEqual(baseline);
      expect(commit).not.toHaveBeenCalled();
      expect(ref.current!.canUndo()).toBe(false);
      expect(ref.current!.canRedo()).toBe(false);
    }
  }
  act(() => { ref.current!.undo(); ref.current!.redo(); });
  expect(plan()).toEqual(baseline);
  expect(commit).not.toHaveBeenCalled();
  expect(ref.current!.getSmartZones()).toEqual(initialRules);
  expect(input.plan).toEqual(baseline);
});

it('已放置列表展开、折叠及空层切换始终无推荐入口，也不写历史', () => {
  const input = legacyLevelsFixture();
  const [emptyLevel, populatedLevel] = input.plan.levels!;
  input.plan.zones = input.plan.zones.filter(zone => zone.levelId === populatedLevel.id);
  const baseline = structuredClone(input.plan);
  const { ref, plan, commit } = mount(input);
  for (const level of [emptyLevel, populatedLevel, emptyLevel]) {
    act(() => { ref.current!.setActiveLevel(level.id); });
    const placedToggle = screen.getByRole('button', { name: '已放置物件' });
    for (const expanded of [true, false]) {
      expect(placedToggle.getAttribute('aria-expanded')).toBe(String(expanded));
      expectNoRecommendation();
      fireEvent.click(placedToggle);
    }
    expect(plan()).toEqual(baseline);
    expect(commit).not.toHaveBeenCalled();
    expect(ref.current!.canUndo()).toBe(false);
    expect(ref.current!.canRedo()).toBe(false);
  }
});

const explicitSurfaces: { label: string; surface: PlanGroundSurface | null }[] = [
  { label: '不填充', surface: null },
  { label: '沙米地毯', surface: { materialId: 'carpet-sand', rotationDeg: 0 } },
];

it.each(explicitSurfaces)('手选$label经JSON与schema后重新打开仍保留，不被默认材质覆盖', ({ label, surface }) => {
  const input = fixture();
  const current = mount(input);
  choose(label);
  expect(current.surface()).toEqual(surface);
  expect(current.commit).toHaveBeenCalledOnce();
  expectSelection(label);
  const serialized = JSON.stringify(current.plan());
  current.unmount();
  const parsed = sitePlanDataSchema.parse(JSON.parse(serialized));
  expect(parsed.zones[0].groundSurface).toEqual(surface);
  expect(Object.hasOwn(parsed.zones[0], 'groundSurface')).toBe(true);
  const reopened = mount({ ...input, plan: parsed });
  expectSelection(label);
  expect(reopened.surface()).toEqual(surface);
  expect(reopened.plan()).toEqual(parsed);
  expect(reopened.commit).not.toHaveBeenCalled();
  expect(reopened.ref.current!.canUndo()).toBe(false);
  expectNoRecommendation();
  choose(label);
  expect(reopened.commit).not.toHaveBeenCalled();
});

it.each(explicitSurfaces)('手选$label后改名改色、切层及撤销重做不会自动铺回', ({ label, surface }) => {
  const input = legacyLevelsFixture();
  const baseline = structuredClone(input.plan);
  const { ref, plan, commit } = mount(input);
  choose(label);
  const selected = structuredClone(plan());
  const renamed = '公共餐区';
  const nameInput = screen.getByRole('textbox', { name: '分区「观众区」名称' });
  fireEvent.change(nameInput, { target: { value: renamed } });
  fireEvent.blur(nameInput);
  expect(plan().zones[0].name).toBe(renamed);
  expectSelection(label, renamed);
  fireEvent.change(screen.getByLabelText(`分区「${renamed}」颜色`), { target: { value: '#123456' } });
  expect(plan().zones[0].color).toBe('#123456');
  expect(plan().zones[0].groundSurface).toEqual(surface);
  expectSelection(label, renamed);
  expect(commit).toHaveBeenCalledTimes(3);
  const changed = structuredClone(plan());
  for (const level of input.plan.levels!) {
    act(() => { ref.current!.setActiveLevel(level.id); });
    expect(plan()).toEqual(changed);
    expectNoRecommendation();
    expect(commit).toHaveBeenCalledTimes(3);
  }
  act(() => { ref.current!.setActiveLevel(input.plan.levels![0].id); ref.current!.inspectZone(zoneId); });
  expectSelection(label, renamed);
  for (const expectedName of [renamed, '观众区']) {
    act(() => { ref.current!.undo(); });
    expect(plan().zones[0].name).toBe(expectedName);
    expect(plan().zones[0].groundSurface).toEqual(surface);
    act(() => { ref.current!.inspectZone(zoneId); });
    expectSelection(label, expectedName);
  }
  expect(plan()).toEqual(selected);
  act(() => { ref.current!.redo(); });
  expect(plan().zones[0].groundSurface).toEqual(surface);
  act(() => { ref.current!.inspectZone(zoneId); });
  expectSelection(label, renamed);
  act(() => { ref.current!.redo(); });
  expect(plan()).toEqual(changed);
  expect(ref.current!.canRedo()).toBe(false);
  expect(plan().zones.slice(1)).toEqual(baseline.zones.slice(1));
  expect(input.plan).toEqual(baseline);
});

it('手画舞台在创建时仍保存默认铺地对象，与分区一起撤销重做', () => {
  const { ref, plan, commit } = mount(fixture(), false, true);
  const baseline = structuredClone(plan());
  fireEvent.click(screen.getByTestId('catalog-zone-stage'));
  const points = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 }];
  points.forEach((pt, index) => act(() => {
    const hit = { px: { x: 120 + index * 90, y: 120 + index * 40 }, pt };
    ref.current!.pointerFromPlan('down', hit, { button: 0 });
    ref.current!.pointerFromPlan('up', hit, { button: 0 });
  }));
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(commit).toHaveBeenCalledOnce();
  expect(plan().zones.at(-1)?.groundSurface).toEqual({ materialId: 'carpet-charcoal', rotationDeg: 0 });
  const created = structuredClone(plan());
  act(() => { ref.current!.undo(); });
  expect(plan()).toEqual(baseline);
  expect(ref.current!.canUndo()).toBe(false);
  act(() => { ref.current!.redo(); });
  expect(plan()).toEqual(created);
});
