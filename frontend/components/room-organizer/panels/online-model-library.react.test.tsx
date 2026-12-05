// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { BackendSession, getBackendConfig } from '@/lib/backend-session';
import { RoomEditorProvider, SelectionProvider, useRoomEditor, useSelection, type RoomEditorContextValue } from '../contexts';
import { layoutStore, useActiveFloor, useActiveFloorIndex, useLayout } from '../hooks/use-layout-store';
import { makeLayout, makeViewSettings } from '../lib/__testfixtures__/fixtures';
import { CATALOG_DRAG_MIME } from '../lib/catalog-drag';
import { clearGeneratedFacilityModelsForTests, findGeneratedFacilityModel } from '../lib/facility-generated-models';
import { buildOnlineModelIndex, loadOnlineModels } from '../lib/online-models';
import { MATERIAL_LIBRARY_META_KEY } from '../lib/material-library-meta';
import { getGenerationSheetState, resetGenerationSheetForTests } from '../lib/generation-sheet';
import { PLAN_CATALOG_DRAG_MIME, parsePlanCatalogDrag } from '../lib/plan-catalog-drag';
import { STYLE_RUNS_KEY } from '../lib/style-bundles';
import { listShippedAssets } from '../lib/shipped-assets';
import { ensureGlbAsset } from '../three/glb-assets';
import * as glbAssets from '../three/glb-assets';
import * as aholoAssets from '../lib/aholo-assets';
import * as aholoPlacement from '../lib/aholo-model-placement';
import * as materialGenerate from '../lib/material-generate';
import * as lux3dImport from '../lib/lux3d-import';
import { selectablePeople } from '../lib/people-registry';
import { OnlineModelLibrary, onlineModelDisplayName } from './online-model-library';
import type { OnlineModel } from '../lib/online-models';
import type { CatalogItem, FurnitureItem } from '../lib/types';

// Only the network boundary is stubbed: `createGlbCatalogItem` stays real so these
// specs pin the actual catalogue item the library hands to the scene. Vitest hoists
// `vi.mock` above the imports, so the factories still replace the real modules.
vi.mock('../three/glb-assets', async importOriginal => ({
  ...(await importOriginal<typeof import('../three/glb-assets')>()),
  ensureGlbAsset: vi.fn(),
}));
vi.mock('../lib/online-models', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/online-models')>()),
  loadOnlineModels: vi.fn(),
}));

function model(slug: string, name: string, bucket: string): OnlineModel {
  return {
    slug,
    name,
    bucket,
    subcategory: '测试',
    width: 0.5,
    depth: 0.6,
    height: 0.9,
    bytes: 2048,
    triangles: 120,
    downloads: 1,
    thumb: `https://cdn.3dassets.dev/${slug}/thumb.webp`,
    glb: `https://cdn.3dassets.dev/${slug}/model.glb`,
    page: `https://3dassets.dev/${slug}`,
  };
}

const CATALOGUE = [
  model('seating-chaise', 'Lounge Chaise (Airport Lounge)', 'seating'),
  model('stage-tower', 'Lighting Tower', 'stage'),
  model('plants-hedge', 'Box Hedge', 'plants'),
];
const INDEX = buildOnlineModelIndex(CATALOGUE);
const originalLayoutState = layoutStore.getState();

function PlacementConsumer() {
  const { actions,layout } = useRoomEditor();
  const { selectOnly, selectedItemId } = useSelection();
  return <><OnlineModelLibrary renderedLayout={layout} onAdd={item => {const id=actions.addCatalogItem(item);selectOnly(id);return {status:'placed',id};}}/><output aria-label="选中物料编号">{selectedItemId}</output></>;
}

function PlacementWorkspace({ hidden = false }: { hidden?: boolean }) {
  const layout = useLayout(), activeFloor = useActiveFloor(), activeFloorIndex = useActiveFloorIndex();
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [extraSelectedIds, setExtraSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [view, setView] = useState(makeViewSettings());
  const [catalogQuery, setCatalogQuery] = useState('');
  const [gameMode, setGameMode] = useState<RoomEditorContextValue['gameMode']>('build');
  const [autoCycleLighting, setAutoCycleLighting] = useState(false);
  const editor: RoomEditorContextValue = { projectId: layout.id ?? 'test-project', layout, activeFloor, activeFloorIndex, actions: layoutStore.getState().actions, outdoorPlan: null, commitSidecarRef: () => {}, planActions: null, planRevision: 0, planVersion: null,
    view, setView, toggle: key => setView(current => ({ ...current, [key]: !current[key] })),
    collidingIds: new Set(), highlightedIds: new Set(), catalogQuery, setCatalogQuery,
    recentColors: [], pushColor: () => {}, playCue: () => {},
    history: { canUndo: false, canRedo: false, undo: () => {}, redo: () => {}, clear: () => {}, commitNow: () => {}, truncateTo: () => {} },
    isReady: true, error: null, gameMode, setGameMode, autoCycleLighting, setAutoCycleLighting };
  const allSelectedIds = new Set(extraSelectedIds); if (selectedItemId) allSelectedIds.add(selectedItemId);
  return <RoomEditorProvider value={editor}><SelectionProvider value={{ selectedItemId, setSelectedItemId,
    selectedItem: activeFloor.items.find(item => item.id === selectedItemId) ?? null,
    extraSelectedIds, setExtraSelectedIds, allSelectedIds, selectOnly: id => { setSelectedItemId(id); setExtraSelectedIds(new Set()); } }}>
    <div hidden={hidden}><PlacementConsumer/></div>
  </SelectionProvider></RoomEditorProvider>;
}

function setup({ disabled = false } = {}) {
  const onAdd = vi.fn();
  render(<OnlineModelLibrary disabled={disabled} onAdd={onAdd} />);
  return { onAdd };
}

const tiles = (): HTMLElement[] => screen.getAllByRole('button', { name: /^添加/ });

let mem: MemoryStorage;
beforeEach(() => {
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
  // 最近用过 / 收藏 / 风格套都走 localStorage；每个用例从干净状态起，避免上一条用例的落盘记录串到下一条。
  localStorage.clear();
  layoutStore.setState({ layout: makeLayout({ id: 'rehearsal-activity-a' }), activeFloorIndex: 0 });
  vi.mocked(loadOnlineModels).mockResolvedValue(INDEX);
  vi.mocked(ensureGlbAsset).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  layoutStore.setState(originalLayoutState);
  mem?.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(loadOnlineModels).mockReset();
  vi.mocked(ensureGlbAsset).mockReset();
});

describe('onlineModelDisplayName', () => {
  it('shows the subject without the trailing collection, and never a blank label', () => {
    expect(onlineModelDisplayName(model('a', 'Lounge Chaise (Airport Lounge)', 'seating'))).toBe('Lounge Chaise');
    expect(onlineModelDisplayName(model('b', 'Lighting Tower', 'stage'))).toBe('Lighting Tower');
    expect(onlineModelDisplayName(model('c', '(Only Parens)', 'decor'))).toBe('(Only Parens)');
  });
});

describe('OnlineModelLibrary', () => {
  it('queues rapid repeated clicks and places each against the freshly rendered scene',async()=>{
    let release!:()=>void;
    vi.mocked(ensureGlbAsset).mockImplementationOnce(()=>new Promise<void>(resolve=>{release=resolve;})).mockResolvedValue(undefined);
    render(<PlacementWorkspace/>);
    const tile=await screen.findByRole('button',{name:'添加Lounge Chaise'});
    fireEvent.click(tile);fireEvent.click(tile);fireEvent.click(tile);
    expect((tile as HTMLButtonElement).disabled).toBe(false);
    await waitFor(()=>expect(ensureGlbAsset).toHaveBeenCalledOnce());
    await act(async()=>{release();});
    await waitFor(()=>expect(layoutStore.getState().layout.floors[0]!.items).toHaveLength(3));
    const ids=layoutStore.getState().layout.floors[0]!.items.map(item=>item.id);
    expect(new Set(ids).size).toBe(3);
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('stops an entire pending batch after an external edit and never places a late model',async()=>{
    let release!:()=>void;vi.mocked(ensureGlbAsset).mockImplementation(()=>new Promise<void>(resolve=>{release=resolve;}));
    render(<PlacementWorkspace/>);const tile=await screen.findByRole('button',{name:'添加Lounge Chaise'});
    fireEvent.click(tile);fireEvent.click(tile);await waitFor(()=>expect(ensureGlbAsset).toHaveBeenCalledOnce());
    act(()=>layoutStore.getState().actions.setWidth(layoutStore.getState().layout.width+1));
    await act(async()=>{release();});
    expect(layoutStore.getState().layout.floors[0]!.items).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/变化/);
  });
  it('keeps the first completed item but rejects a queued late item after floor A→B→A',async()=>{
    const layout=makeLayout({id:'rehearsal-activity-a',floors:[makeLayout().floors[0]!,{...makeLayout().floors[0]!,id:'upper'}]});
    layoutStore.setState({layout,activeFloorIndex:0});let release!:()=>void;
    vi.mocked(ensureGlbAsset).mockResolvedValueOnce(undefined).mockImplementationOnce(()=>new Promise<void>(resolve=>{release=resolve;}));
    render(<PlacementWorkspace/>);const tile=await screen.findByRole('button',{name:'添加Lounge Chaise'});fireEvent.click(tile);fireEvent.click(tile);
    await waitFor(()=>expect(ensureGlbAsset).toHaveBeenCalledTimes(2));
    expect(layoutStore.getState().layout.floors[0]!.items).toHaveLength(1);
    act(()=>{layoutStore.getState().actions.setActiveFloorIndex(1);layoutStore.getState().actions.setActiveFloorIndex(0);});
    await act(async()=>{release();});
    expect(layoutStore.getState().layout.floors[0]!.items).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toMatch(/变化/);
  });
  it('stops queued additions when the first item needs a manually chosen location',async()=>{
    let release!:()=>void;vi.mocked(ensureGlbAsset).mockImplementationOnce(()=>new Promise<void>(resolve=>{release=resolve;}));
    const onAdd=vi.fn(()=>({status:'pending' as const}));render(<OnlineModelLibrary onAdd={onAdd}/>);
    const tile=await screen.findByRole('button',{name:'添加Lounge Chaise'});fireEvent.click(tile);fireEvent.click(tile);
    await waitFor(()=>expect(ensureGlbAsset).toHaveBeenCalledOnce());await act(async()=>{release();});
    await waitFor(()=>expect(onAdd).toHaveBeenCalledOnce());
    expect(screen.getByRole('alert').textContent).toContain('请先在场地中选择位置');
    expect(localStorage.getItem('scendance.online-model.recent')).toBeNull();
  });
  it('keeps an administrator-generated model in the categorized library when the activity changes while it loads',async()=>{
    const asset={assetId:'10000000-0000-4000-8000-000000000019',kind:'glb',name:'合成生成模型'} as ReturnType<typeof aholoAssets.listAholoAssets>[number];
    const listing=vi.spyOn(aholoAssets,'listAholoAssets').mockReturnValue([asset]);
    let release!:(item:CatalogItem)=>void;
    const loading=vi.spyOn(aholoPlacement,'loadStoredAholoCatalogItem').mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
    try{
      const onAdd=vi.fn();render(<OnlineModelLibrary cardMode onAdd={onAdd}/>);
      // 分类现在是卡入口：先进「场地与后勤」才看得到该类（名字里没有家具/设备关键词）的官方生成素材。
      fireEvent.click(await screen.findByRole('button',{name:/^场地与后勤 \d+$/}));
      fireEvent.click(await screen.findByRole('button',{name:'添加合成生成模型'}));
      const original=layoutStore.getState().layout;
      act(()=>{layoutStore.getState().actions.applyLayout(makeLayout({id:'rehearsal-activity-b'}));layoutStore.getState().actions.applyLayout(original);});
      await act(async()=>{release({type:'chair',name:'合成椅',width:.5,depth:.5,height:.8,color:'#fff',icon:'椅'} as CatalogItem);});
      expect(onAdd).not.toHaveBeenCalled();expect((await screen.findByRole('alert')).textContent).toContain('活动或场景已变化');
    }finally{listing.mockRestore();loading.mockRestore();}
  });
  it('does not auto-place a completed generation after the activity changes',async()=>{
    const pending=vi.spyOn(materialGenerate,'usePendingMaterials').mockReturnValue([{id:'pending:fixture',name:'模拟生成',shipped:false}]);
    let release!:(result:{state:'imported';item:CatalogItem})=>void;
    const loading=vi.spyOn(lux3dImport,'importLatestPendingMaterials').mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
    try{
      const onAdd=vi.fn();render(<OnlineModelLibrary cardMode onAdd={onAdd}/>);
      await waitFor(()=>expect(loading).toHaveBeenCalledOnce());
      const original=layoutStore.getState().layout;
      act(()=>{layoutStore.getState().actions.applyLayout(makeLayout({id:'rehearsal-activity-b'}));layoutStore.getState().actions.applyLayout(original);});
      await act(async()=>{release({state:'imported',item:{type:'chair',name:'合成椅',width:.5,depth:.5,height:.8,color:'#fff',icon:'椅'} as CatalogItem});});
      expect(onAdd).not.toHaveBeenCalled();expect((await screen.findByRole('alert')).textContent).toContain('请选择后加入当前场景');
    }finally{pending.mockRestore();loading.mockRestore();}
  });
  it('does not place a late download after local A → B → A in one act, without an intermediate React render', async () => {
    let release!: () => void;
    vi.mocked(ensureGlbAsset).mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    render(<PlacementWorkspace/>);
    fireEvent.click(await screen.findByRole('button', { name: '添加Lounge Chaise' }));
    await waitFor(() => expect(ensureGlbAsset).toHaveBeenCalledOnce());
    const original = layoutStore.getState().layout;
    act(() => {
      layoutStore.getState().actions.applyLayout(makeLayout({ id: 'rehearsal-activity-b' }));
      layoutStore.getState().actions.applyLayout(original);
    });
    await act(async () => { release(); });
    expect(layoutStore.getState().layout.floors[0]!.items).toHaveLength(0);
    expect(screen.getByLabelText('选中物料编号').textContent).toBe('');
    expect(screen.getByRole('alert').textContent).toMatch(/变化.*重新添加/);
  });

  it('keeps a pending placement through ordinary filters and a hidden shelf, then adds and selects exactly once', async () => {
    let release!: () => void;
    vi.mocked(ensureGlbAsset).mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    const page = render(<PlacementWorkspace/>);
    fireEvent.click(await screen.findByRole('button', { name: '添加Lounge Chaise' }));
    await waitFor(() => expect(ensureGlbAsset).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: /^景点/ }));
    fireEvent.change(screen.getByLabelText('搜索全库线上模型'), { target: { value: 'hedge' } });
    page.rerender(<PlacementWorkspace hidden/>);
    page.rerender(<PlacementWorkspace/>);
    await act(async () => { release(); });
    const items = layoutStore.getState().layout.floors[0]!.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'glb-asset', name: CATALOGUE[0]!.name, source: 'public_library', glbUrl: CATALOGUE[0]!.glb });
    expect(screen.getByLabelText('选中物料编号').textContent).toBe(items[0]!.id);
    expect((screen.getByLabelText('搜索全库线上模型') as HTMLInputElement).value).toBe('hedge');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(ensureGlbAsset).toHaveBeenCalledOnce();
  });

  it('does not place or select after switching the floor away and back while the same layout object stays active', async () => {
    const layout = makeLayout({ id: 'rehearsal-activity-a', floors: [makeLayout().floors[0]!, { ...makeLayout().floors[0]!, id: 'upper' }] });
    layoutStore.setState({ layout, activeFloorIndex: 0 });
    let release!: () => void;
    vi.mocked(ensureGlbAsset).mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    render(<PlacementWorkspace/>);
    fireEvent.click(await screen.findByRole('button', { name: '添加Lounge Chaise' }));
    await waitFor(() => expect(ensureGlbAsset).toHaveBeenCalledOnce());
    act(() => { layoutStore.getState().actions.setActiveFloorIndex(1); layoutStore.getState().actions.setActiveFloorIndex(0); });
    expect(layoutStore.getState().layout).toBe(layout);
    await act(async () => { release(); });
    expect(layoutStore.getState().layout.floors.every(floor => floor.items.length === 0)).toBe(true);
    expect(screen.getByLabelText('选中物料编号').textContent).toBe('');
    expect(screen.getByRole('alert').textContent).toMatch(/楼层.*变化/);
  });

  it('disposes the request guard on unmount and never places a completed abandoned download', async () => {
    let release!: () => void;
    vi.mocked(ensureGlbAsset).mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    const guard = { assertCurrent: vi.fn(), dispose: vi.fn() }, onAdd = vi.fn();
    const page = render(<OnlineModelLibrary onAdd={onAdd} capturePlacement={() => guard}/>);
    fireEvent.click(await screen.findByRole('button', { name: '添加Lounge Chaise' }));
    await waitFor(() => expect(ensureGlbAsset).toHaveBeenCalledOnce());
    page.unmount();
    expect(guard.dispose).toHaveBeenCalledOnce();
    await act(async () => { release(); });
    expect(guard.assertCurrent).not.toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
    expect(guard.dispose).toHaveBeenCalledOnce();
  });

  it('rejects a controller switch back after rendered identity changes even when no root factory was supplied', async () => {
    const first = new BackendSession(getBackendConfig({ url: '', anonKey: '' }));
    const second = new BackendSession(getBackendConfig({ url: '', anonKey: '' }));
    let release!: () => void;
    vi.mocked(ensureGlbAsset).mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    const onAdd = vi.fn(), page = render(<OnlineModelLibrary controller={first} onAdd={onAdd}/>);
    fireEvent.click(await screen.findByRole('button', { name: '添加Lounge Chaise' }));
    await waitFor(() => expect(ensureGlbAsset).toHaveBeenCalledOnce());
    page.rerender(<OnlineModelLibrary controller={second} onAdd={onAdd}/>);
    page.rerender(<OnlineModelLibrary controller={first} onAdd={onAdd}/>);
    await act(async () => { release(); });
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/变化.*重新添加/);
    first.dispose(); second.dispose();
  });

  it('uses the current placement callback and floor-full state when a download finishes', async () => {
    let release!: () => void;
    vi.mocked(ensureGlbAsset).mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    const oldAdd = vi.fn(), newAdd = vi.fn();
    const page = render(<OnlineModelLibrary onAdd={oldAdd}/>);
    fireEvent.click(await screen.findByRole('button', { name: '添加Lounge Chaise' }));
    await waitFor(() => expect(ensureGlbAsset).toHaveBeenCalledOnce());
    page.rerender(<OnlineModelLibrary onAdd={newAdd}/>);
    await act(async () => { release(); });
    expect(oldAdd).not.toHaveBeenCalled();
    expect(newAdd).toHaveBeenCalledOnce();
    // 成功添加后「最近用过」条带会出现同名钮，点库内那个（非 recent-item）。
    const libraryTile = screen.getAllByRole('button', { name: '添加Lounge Chaise' })
      .find(btn => !btn.closest('.sc-recent-item'));
    fireEvent.click(libraryTile!);
    page.rerender(<OnlineModelLibrary onAdd={newAdd} disabled/>);
    await act(async () => { release(); });
    expect(newAdd).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toContain('物料已满');
  });
  it('starts a catalogue drag using a known model identity without placing it', async () => {
    const { onAdd } = setup();
    const tile = await screen.findByRole('button', { name: '添加Lounge Chaise' });
    const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '' };
    expect(tile.draggable).toBe(true);
    fireEvent.dragStart(tile, { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalledWith(CATALOG_DRAG_MIME, 'online:seating-chaise');
    // 拖拽跟随图像是物料缩略图本身，而不是整张卡片。
    expect(dataTransfer.setDragImage).toHaveBeenCalledWith(tile.querySelector('.sc-lib-tile-photo img'), expect.any(Number), expect.any(Number));
    expect(onAdd).not.toHaveBeenCalled();
  });
  it('scrolls categories horizontally with a mouse wheel without changing the filter', async () => {
    await act(async () => { setup(); });
    const rail = screen.getByRole('group', { name: '线上模型分类' });
    Object.defineProperties(rail, { scrollWidth: { value: 900 }, clientWidth: { value: 240 } });
    expect(fireEvent.wheel(rail, { deltaY: 100 })).toBe(false);
    expect(rail.scrollLeft).toBe(100);
    expect(fireEvent.wheel(rail, { deltaY: -40 })).toBe(false);
    expect(rail.scrollLeft).toBe(60);
    expect(screen.getByRole('button', { name: /^全部/ }).getAttribute('aria-pressed')).toBe('true');
    expect(tiles()).toHaveLength(5);
  });

  it('leaves horizontal trackpad scrolling and browser zoom to the browser', async () => {
    await act(async () => { setup(); });
    const rail = screen.getByRole('group', { name: '线上模型分类' });
    Object.defineProperties(rail, { scrollWidth: { value: 900 }, clientWidth: { value: 240 } });
    expect(fireEvent.wheel(rail, { deltaX: 80, deltaY: 10 })).toBe(true);
    expect(fireEvent.wheel(rail, { deltaY: 100, ctrlKey: true })).toBe(true);
    expect(rail.scrollLeft).toBe(0);
  });

  it('normalizes line and page wheels and releases scrolling at either end', async () => {
    await act(async () => { setup(); });
    const rail = screen.getByRole('group', { name: '线上模型分类' });
    Object.defineProperties(rail, { scrollWidth: { value: 900 }, clientWidth: { value: 240 } });
    expect(fireEvent.wheel(rail, { deltaY: -100 })).toBe(true);
    fireEvent.wheel(rail, { deltaY: 3, deltaMode: 1 });
    expect(rail.scrollLeft).toBe(48);
    fireEvent.wheel(rail, { deltaY: 1, deltaMode: 2 });
    expect(rail.scrollLeft).toBe(288);
    fireEvent.wheel(rail, { deltaY: 1000 });
    expect(rail.scrollLeft).toBe(660);
    expect(fireEvent.wheel(rail, { deltaY: 100 })).toBe(true);
  });

  it('does not intercept the wheel when all categories fit', async () => {
    await act(async () => { setup(); });
    const rail = screen.getByRole('group', { name: '线上模型分类' });
    Object.defineProperties(rail, { scrollWidth: { value: 240 }, clientWidth: { value: 240 } });
    expect(fireEvent.wheel(rail, { deltaY: 100 })).toBe(true);
    expect(rail.scrollLeft).toBe(0);
  });

  it('scrolls the card rail sideways with the keyboard, without adding', async () => {
    const { onAdd } = setup();
    await screen.findByRole('button', { name: '添加Lounge Chaise' });
    const grid = screen.getByRole('group', { name: '线上模型' });
    Object.defineProperties(grid, { scrollWidth: { value: 900 }, clientWidth: { value: 240 } });
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(grid.scrollLeft).toBe(120);
    fireEvent.keyDown(grid, { key: 'PageDown' });
    expect(grid.scrollLeft).toBe(312);
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    expect(grid.scrollLeft).toBe(192);
    fireEvent.keyDown(grid, { key: 'Home' });
    expect(grid.scrollLeft).toBe(0);
    fireEvent.keyDown(grid, { key: 'End' });
    expect(grid.scrollLeft).toBe(900);
    fireEvent.keyDown(screen.getByRole('button', { name: '添加Lounge Chaise' }), { key: 'ArrowRight' });
    expect(grid.scrollLeft).toBe(900);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('signals that more categories wait off-screen, then drops the hint at the end of the rail', async () => {
    await act(async () => { setup(); });
    const rail = screen.getByRole('group', { name: '线上模型分类' });
    Object.defineProperties(rail, { scrollWidth: { value: 900 }, clientWidth: { value: 240 } });
    fireEvent.scroll(rail);
    await waitFor(() => expect(rail.getAttribute('data-overflow')).toBe('more'));
    rail.scrollLeft = 660;
    fireEvent.scroll(rail);
    await waitFor(() => expect(rail.getAttribute('data-overflow')).toBeNull());
  });

  it('authorizes a registered model for a signed-in user and passes its real ID into the scene', async () => {
    const assetId = '10000000-0000-4000-8000-000000000001';
    vi.mocked(loadOnlineModels).mockResolvedValue(buildOnlineModelIndex([{ ...CATALOGUE[0]!, assetId }]));
    const controller = new BackendSession(getBackendConfig({ url: '', anonKey: '' }));
    vi.spyOn(controller, 'getSnapshot').mockReturnValue({ ...controller.getSnapshot(), user: { id: 'member' } });
    const authorize = vi.spyOn(controller, 'authorizeAsset').mockResolvedValue({ id: assetId, name: 'Chair', url: 'https://storage.example/chair.glb?token=short' });
    const onAdd = vi.fn();
    render(<OnlineModelLibrary controller={controller} onAdd={onAdd} />);
    fireEvent.click(await screen.findByRole('button', { name: '添加Lounge Chaise' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(authorize).toHaveBeenCalledWith(assetId);
    expect(ensureGlbAsset).toHaveBeenCalledWith(assetId, 'https://storage.example/chair.glb?token=short');
    expect(onAdd.mock.calls[0]![0]).toMatchObject({ assetId, materialId: 'asset', source: 'public_library' });
    controller.dispose();
  });
  it('reports the load, then lists the catalogue', async () => {
    setup();
    expect(screen.getByRole('status').textContent).toContain('正在载入');
    expect(await screen.findByRole('button', { name: '添加Lounge Chaise' })).toBeTruthy();
    expect(tiles()).toHaveLength(5);
  });

  it('shows only the model name on the tile, with the full name on hover', async () => {
    setup();
    const tile = await screen.findByRole('button', { name: '添加Lounge Chaise' });
    expect(tile.textContent).not.toContain('0.5 × 0.6 × 0.9 m');
    expect(tile.textContent).not.toContain('2 KB');
    expect(tile.getAttribute('title')).toContain('Lounge Chaise (Airport Lounge)');
  });

  it('reports a failed preview while keeping the original model available to place', async () => {
    const { onAdd } = setup();
    const tile = await screen.findByRole('button', { name: '添加Lounge Chaise' });
    const thumbnail = tile.querySelector('img')!;
    expect(thumbnail.getAttribute('src')).toBe(CATALOGUE[0]!.thumb);
    fireEvent.error(thumbnail);
    expect(tile.textContent).toContain('预览未载入');
    expect(tile.querySelector('.sc-lib-tile-photo img')).toBeNull();
    expect(tile.draggable).toBe(true);
    fireEvent.click(tile);
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(onAdd.mock.calls[0]![0]).toMatchObject({ name: CATALOGUE[0]!.name, glbUrl: CATALOGUE[0]!.glb });
  });

  it('downloads the GLB first, then places it as an online-library asset', async () => {
    const { onAdd } = setup();
    fireEvent.click(await screen.findByRole('button', { name: '添加Lounge Chaise' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(vi.mocked(ensureGlbAsset).mock.calls[0]).toEqual([
      'https://cdn.3dassets.dev/seating-chaise/model.glb',
      'https://cdn.3dassets.dev/seating-chaise/model.glb',
    ]);
    expect(onAdd.mock.calls[0]![0]).toMatchObject({
      type: 'glb-asset',
      name: 'Lounge Chaise (Airport Lounge)',
      glbUrl: 'https://cdn.3dassets.dev/seating-chaise/model.glb',
      source: 'public_library',
      width: 0.5,
      depth: 0.6,
      height: 0.9,
    });
  });

  it('says so when the download fails, and places nothing', async () => {
    vi.mocked(ensureGlbAsset).mockRejectedValue(new Error('网络不可达'));
    const { onAdd } = setup();
    const tile = await screen.findByRole('button', { name: '添加Lounge Chaise' });
    fireEvent.click(tile);
    expect((await screen.findByRole('alert')).textContent).toContain('网络不可达');
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('offers a retry when the catalogue itself will not load', async () => {
    vi.mocked(loadOnlineModels).mockRejectedValueOnce(new Error('索引损坏'));
    setup();
    expect((await screen.findByRole('alert')).textContent).toContain('索引损坏');
    fireEvent.click(screen.getByRole('button', { name: '重新载入' }));
    expect(await screen.findByRole('button', { name: '添加Lounge Chaise' })).toBeTruthy();
    expect(vi.mocked(loadOnlineModels)).toHaveBeenCalledTimes(2);
  });

  it('narrows the grid to the infra category whose chip was pressed', async () => {
    setup();
    await screen.findByRole('button', { name: '添加Lounge Chaise' });
    // 家具 = seating；舞台设施与绿植都归到「景点」，所以按 景点 点会同时留下两件。
    fireEvent.click(screen.getByRole('button', { name: /^家具/ }));
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(tiles()[0]!.getAttribute('aria-label')).toBe('添加Lounge Chaise');
  });

  it('searches the catalogue as you type, and says when nothing matches', async () => {
    setup();
    await screen.findByRole('button', { name: '添加Lounge Chaise' });
    fireEvent.change(screen.getByLabelText('搜索全库线上模型'), { target: { value: 'hedge' } });
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(tiles()[0]!.getAttribute('aria-label')).toBe('添加Box Hedge');
    fireEvent.change(screen.getByLabelText('搜索全库线上模型'), { target: { value: 'zzz' } });
    expect(await screen.findByText(/没有匹配的模型/)).toBeTruthy();
  });

  it('searches across a previously chosen family, then a category click clears the query', async () => {
    setup();
    await screen.findByRole('button', { name: '添加Lounge Chaise' });
    fireEvent.click(screen.getByRole('button', { name: /^景点/ }));
    fireEvent.change(screen.getByLabelText('搜索全库线上模型'), { target: { value: 'hedge' } });
    expect(await screen.findByRole('button', { name: '添加Box Hedge' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加Lighting Tower' })).toBeNull();
    expect(screen.getByRole('button', { name: /^景点/ }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: /^家具/ }));
    expect((screen.getByLabelText('搜索全库线上模型') as HTMLInputElement).value).toBe('');
    expect(await screen.findByRole('button', { name: '添加Lounge Chaise' })).toBeTruthy();
    expect(tiles()).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('搜索全库线上模型'), { target: { value: 'tower' } });
    fireEvent.click(screen.getByRole('button', { name: /^全部/ }));
    expect((screen.getByLabelText('搜索全库线上模型') as HTMLInputElement).value).toBe('');
    expect(tiles()).toHaveLength(5);
  });

  it('refuses to place anything while the active floor is full', async () => {
    const { onAdd } = setup({ disabled: true });
    const tile = await screen.findByRole('button', { name: '添加Lounge Chaise' });
    expect((tile as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(tile);
    expect(onAdd).not.toHaveBeenCalled();
    expect(vi.mocked(ensureGlbAsset)).not.toHaveBeenCalled();
  });

  it('reveals the catalogue in bounded steps instead of requesting every thumbnail at once', async () => {
    const many = Array.from({ length: 30 }, (_, index) => model(`bulk-${index}`, `Model ${index}`, 'seating'));
    vi.mocked(loadOnlineModels).mockResolvedValue(buildOnlineModelIndex(many));
    setup();
    await screen.findByRole('button', { name: '添加Model 0' });
    const shipped = listShippedAssets('glb').length;
    expect(tiles()).toHaveLength(24 + shipped);
    fireEvent.click(screen.getByRole('button', { name: /^再显示/ }));
    await waitFor(() => expect(tiles()).toHaveLength(30 + shipped));
  });

  it('puts the reveal control at the end of the rail and retires it once everything shows', async () => {
    const many = Array.from({ length: 30 }, (_, index) => model(`bulk-${index}`, `Model ${index}`, 'seating'));
    vi.mocked(loadOnlineModels).mockResolvedValue(buildOnlineModelIndex(many));
    setup();
    await screen.findByRole('button', { name: '添加Model 0' });
    const grid = screen.getByRole('group', { name: '线上模型' });
    const more = screen.getByRole('button', { name: /^再显示/ });
    expect(grid.lastElementChild).toBe(more);
    fireEvent.click(more);
    await waitFor(() => expect(tiles()).toHaveLength(30 + listShippedAssets('glb').length));
    expect(screen.queryByRole('button', { name: /^再显示/ })).toBeNull();
  });

  it('opens the unified generation sheet from the leading plus, then stars and a custom tag', async () => {
    localStorage.removeItem(MATERIAL_LIBRARY_META_KEY);
    setup();
    await screen.findByRole('button', { name: '添加Lounge Chaise' });
    const rail = screen.getByRole('group', { name: '线上模型' });
    expect(rail.firstElementChild?.querySelector('[aria-label="生成物料"]')).toBeTruthy();
    // 2026-11-15：物料栏这颗星改由统一生成面板接手，目标是模型库，不再弹本地两项菜单。
    fireEvent.click(screen.getByRole('button', { name: '生成物料' }));
    expect(getGenerationSheetState()).toMatchObject({ open: true, task: 'model', facility: null });
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
    act(() => resetGenerationSheetForTests());
    fireEvent.click(screen.getByRole('button', { name: '收藏物料 Lounge Chaise' }));
    expect(screen.getByRole('button', { name: '取消收藏物料 Lounge Chaise' }).getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(localStorage.getItem(MATERIAL_LIBRARY_META_KEY) ?? '{}').favorites).toContain('seating-chaise');
    const tags = screen.getByRole('group', { name: '线上模型分类' });
    const tagText = (node: Element | null) => (node?.textContent ?? '').replace(/[\uE000-\uF8FF]/g, '').replace(/\s+/g, '');
    expect(tagText(tags.children[0])).toMatch(/^全部/);
    expect(tags.children[1]?.getAttribute('aria-label')).toBe('标签');
    expect(tagText(tags.children[2])).toMatch(/^收藏/);
    fireEvent.click(screen.getByRole('button', { name: '标签' }));
    expect(tags.children[1]?.classList.contains('sc-bucket-add-form')).toBe(true);
    expect(tagText(tags.children[0])).toMatch(/^全部/);
    expect(tagText(tags.children[2])).toMatch(/^收藏/);
    fireEvent.change(screen.getByRole('textbox', { name: '新标签名称' }), { target: { value: '沙滩' } });
    fireEvent.click(screen.getByRole('button', { name: '确认新标签' }));
    expect(screen.getByRole('button', { name: /^沙滩/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '把Lounge Chaise挂上沙滩' }));
    expect(screen.getByRole('button', { name: '从沙滩卸下Lounge Chaise' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the star lit in this page but admits it will not survive a reload when the browser refuses to write', async () => {
    localStorage.removeItem(MATERIAL_LIBRARY_META_KEY);
    setup();
    await screen.findByRole('button', { name: '添加Lounge Chaise' });
    vi.spyOn(mem, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    fireEvent.click(screen.getByRole('button', { name: '收藏物料 Lounge Chaise' }));
    // 这次页面里仍然生效：星是亮的，不假装点了没反应。
    expect(screen.getByRole('button', { name: '取消收藏物料 Lounge Chaise' }).getAttribute('aria-pressed')).toBe('true');
    // 但必须承认没进本机：一句事实句，不写免责声明。
    const note = await screen.findByText(/刷新后会丢/);
    expect(note.textContent).toMatch(/本地存储/);
    expect(note.textContent).not.toMatch(/可能|仅供参考/);
  });

  it('shows no loss note when the favourite write actually lands', async () => {
    localStorage.removeItem(MATERIAL_LIBRARY_META_KEY);
    setup();
    await screen.findByRole('button', { name: '添加Lounge Chaise' });
    fireEvent.click(screen.getByRole('button', { name: '收藏物料 Lounge Chaise' }));
    expect(JSON.parse(localStorage.getItem(MATERIAL_LIBRARY_META_KEY) ?? '{}').favorites).toContain('seating-chaise');
    expect(screen.queryByText(/刷新后会丢/)).toBeNull();
  });
});

describe('物料卡两栏互斥', () => {
  it('switches the material page to the preserved planning taxonomy', async () => {
    render(<OnlineModelLibrary cardMode assetKind="material" roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()}/>);
    await screen.findByLabelText('搜索全库线上模型');
    fireEvent.click(screen.getByRole('button', { name: '切换到规划图标分类' }));
    for (const label of ['车', '室内', '场地与后勤', '交通与安全', '设备与导视', '家具与餐饮', '活动']) {
      expect(screen.getByRole('button', { name: new RegExp(`^${label} \\d+$`) })).toBeTruthy();
    }
    // 2026-12-01 用户（截图里「工作人员 9」那张卡）：「工作人员去掉」。
    // 按位置断言：这张卡与它的九个岗位名都不在原位，而不只是旧句消失。
    expect(screen.queryByRole('button', { name: /^工作人员/ })).toBeNull();
    expect(screen.queryByText('自定义点')).toBeNull();
    expect(screen.getByRole('button', { name: '切回 3D 物品分类' })).toBeTruthy();
  });

  it('uses the page-level new-person entry instead of a second character-design button', async () => {
    render(<OnlineModelLibrary cardMode assetKind="crowd" roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()}/>);
    await waitFor(() => expect(screen.queryByText('设计新角色')).toBeNull());
  });

  it('does not repeat the extracted people category inside materials', async () => {
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()}/>);
    await screen.findByRole('button', { name: '物料库' });
    expect(screen.queryByRole('button', { name: '不同人群' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^人物低模/ })).toBeNull();
    expect(screen.getByRole('navigation', { name: '物料来源' }).children).toHaveLength(2);
  });

  it('收藏过的公共物料只留在收藏，库与我的生成都不再重复出现', async () => {
    localStorage.setItem(MATERIAL_LIBRARY_META_KEY, JSON.stringify({ favorites: ['seating-chaise'] }));
    const onAdd = vi.fn();
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={onAdd}/>);
    await screen.findByRole('button', { name: '物料库' });
    const tabButton = (label: string) => [...screen.getByRole('navigation', { name: '物料来源' }).querySelectorAll('button')]
      .find(button => button.textContent?.includes(label))!;
    expect(tabButton('库').getAttribute('aria-pressed')).toBe('true');
    // 收藏的 Lounge Chaise 不在分类里；管理员生成的官方素材直接归入分类。
    expect(screen.queryByRole('button', { name: '添加Lounge Chaise' })).toBeNull();
    // 卡入口下官方素材在本类里：两张出厂 GLB（扶手臂 / 圆桌）现在归「家具与餐饮」。
    fireEvent.click(screen.getByRole('button', { name: /^家具与餐饮 \d+$/ }));
    expect(screen.getByRole('button', { name: `添加${listShippedAssets('glb')[0]!.name}` })).toBeTruthy();
    // 展开是原位的：直接点「活动」，抽屉换到那张卡，不用先返回。
    fireEvent.click(screen.getByRole('button', { name: /^活动 / }));
    expect(screen.getByRole('button', { name: '添加Lighting Tower' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: `添加${listShippedAssets('glb')[0]!.name}` })).toBeNull();
    // 管理员生成的素材不再重复出现在“我的生成”。
    fireEvent.click(tabButton('我的生成'));
    expect(screen.queryByRole('button', { name: `添加${listShippedAssets('glb')[0]!.name}` })).toBeNull();
    // 2026-11-19：收藏不再是页签，改成物料库的第一张卡。
    fireEvent.click(tabButton('库'));
    fireEvent.click(screen.getByRole('button', { name: /^收藏 \d+$/ }));
    expect(screen.getByRole('button', { name: '添加Lounge Chaise' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加Lighting Tower' })).toBeNull();
  });

  it('导入 GLB 出现在物料库的「我的物料」，我的生成里没有这个入口', async () => {
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()} importSlot={<button type="button">导入 GLB</button>} />);
    await screen.findByRole('button', { name: '物料库' });
    const mine = screen.getByRole('region', { name: '我的物料' });
    expect(mine.textContent).toContain('导入 GLB');
    fireEvent.click(screen.getByRole('button', { name: '我的生成' }));
    expect(screen.queryByRole('region', { name: '我的物料' })).toBeNull();
    expect(screen.queryByRole('button', { name: '导入 GLB' })).toBeNull();
  });

  it('登录后我的生成包含账户里的折叠椅，同一资产号不重复，点一下能摆进画布', async () => {
    const chairId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const snapshot = { user: { id: 'member' } };
    const authorizeAsset = vi.fn().mockResolvedValue({
      id: chairId, url: 'https://cdn.example.test/chair.glb', name: '户外折叠椅 1',
    });
    const businessRequest = vi.fn().mockResolvedValue([
      { id: chairId, name: '户外折叠椅 1', source: 'aholo', format: 'glb', byte_size: 10_380_902 },
      { id: 'shipped-chinese-wood-armchair', name: '中式木扶手椅', source: 'aholo', format: 'glb', byte_size: 1 },
      { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: '公共石凳', source: 'polyhaven', format: 'glb', byte_size: 1 },
      { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: '宴会厅点云', source: 'aholo', format: 'spz', byte_size: 1 },
    ]);
    const controller = {
      config: { apiUrl: 'https://example.test' },
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      businessRequest,
      authorizeAsset,
    } as unknown as BackendSession;
    const dimensions = vi.spyOn(glbAssets, 'getGlbAssetState').mockReturnValue({
      status: 'ready', dimensions: { width: 0.5, depth: 0.5, height: 0.88 },
    });
    try {
      const onAdd = vi.fn((_item: CatalogItem) => ({ status: 'placed' as const, id: 'placed-1' }));
      render(<OnlineModelLibrary cardMode controller={controller} onAdd={onAdd} />);
      fireEvent.click(await screen.findByRole('button', { name: '我的生成' }));
      expect(await screen.findByRole('button', { name: '添加户外折叠椅 1' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: '添加中式木扶手椅' })).toBeNull();
      expect(screen.queryByRole('button', { name: '添加白色圆桌' })).toBeNull();
      expect(screen.queryByRole('button', { name: '添加公共石凳' })).toBeNull();
      expect(screen.queryByRole('button', { name: '添加宴会厅点云' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '添加户外折叠椅 1' }));
      await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
      expect(authorizeAsset).toHaveBeenCalledWith(chairId);
      expect(onAdd.mock.calls[0]?.[0]).toMatchObject({
        assetId: chairId, name: '户外折叠椅 1', source: 'generated', width: 0.5, depth: 0.5, height: 0.88,
      });
      expect(businessRequest).toHaveBeenCalledWith('/assets');
    } finally {
      dimensions.mockRestore();
    }
  });

  it('详情按钮打开物料护照：完整描述、来源、尺寸和文件都在，不误触发摆放', async () => {
    const chairId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const prompt = '户外折叠椅 1：铝合金折叠框架，藏青色厚棉布坐垫靠背，座高 45 厘米';
    const snapshot = { user: { id: 'member' } };
    const businessRequest = vi.fn().mockResolvedValue([{
      id: chairId, name: '户外折叠椅', source: 'aholo', format: 'glb', byte_size: 10_380_902,
      created_at: '2026-11-18T10:00:00.000Z',
      license: { type: 'provider-terms' },
      metadata: {
        sourceSize: { width: 0.45, depth: 0.5, height: 0.88 },
        backfill: { originalName: prompt },
      },
    }]);
    const controller = {
      config: { apiUrl: 'https://example.test' },
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      businessRequest,
      authorizeAsset: vi.fn(),
    } as unknown as BackendSession;
    const onAdd = vi.fn();
    render(<OnlineModelLibrary cardMode controller={controller} onAdd={onAdd} />);
    fireEvent.click(await screen.findByRole('button', { name: '我的生成' }));
    fireEvent.click(await screen.findByRole('button', { name: '查看户外折叠椅详情' }));

    const dialog = screen.getByRole('dialog', { name: '户外折叠椅详情' });
    expect(dialog.textContent).toContain(prompt);
    expect(dialog.textContent).toContain('Aholo Lux3D');
    expect(dialog.textContent).toContain('0.45 × 0.5 × 0.88 米');
    expect(dialog.textContent).toContain('GLB · 9.9 MB');
    expect(dialog.textContent).toContain('服务商条款');
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('没有预览的云端折叠椅名字可读，拖进地图用合法 slug，点一下会登记模型', async () => {
    const chairId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const slug = `generated:library-${chairId}`;
    const snapshot = { user: { id: 'member' } };
    const authorizeAsset = vi.fn().mockResolvedValue({
      id: chairId, url: 'https://cdn.example.test/folding-chair.glb', name: '折叠椅',
    });
    const businessRequest = vi.fn().mockResolvedValue([
      {
        id: chairId, name: '折叠椅', source: 'hunyuan', format: 'glb', byte_size: 10_380_902,
        metadata: { sourceSize: { width: 0.55, depth: 0.48, height: 0.9 } },
      },
    ]);
    const controller = {
      config: { apiUrl: 'https://example.test' },
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      businessRequest,
      authorizeAsset,
    } as unknown as BackendSession;
    const dimensions = vi.spyOn(glbAssets, 'getGlbAssetState').mockReturnValue({
      status: 'ready', dimensions: { width: 0.55, depth: 0.48, height: 0.9 },
    });
    try {
      const onAdd = vi.fn();
      const onArmCatalogItem = vi.fn();
      render(<OnlineModelLibrary cardMode controller={controller} onAdd={onAdd} onArmCatalogItem={onArmCatalogItem} />);
      fireEvent.click(await screen.findByRole('button', { name: '我的生成' }));
      const tile = await screen.findByRole('button', { name: '添加折叠椅' });
      expect(tile.closest('li')?.classList.contains('is-no-preview')).toBe(true);
      expect(tile.querySelector('.sc-lib-tile-name')?.textContent).toBe('折叠椅');
      expect(tile.querySelector('.sc-material-thumb-empty')?.textContent).toBe('');
      expect(tile.textContent).not.toContain('生');
      expect(tile.hasAttribute('disabled')).toBe(false);
      expect(tile.draggable).toBe(true);

      const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
      fireEvent.dragStart(tile, { dataTransfer });
      expect(dataTransfer.setData).toHaveBeenCalledWith(CATALOG_DRAG_MIME, `generated:${chairId}`);
      const planPayload = dataTransfer.setData.mock.calls.find(call => call[0] === PLAN_CATALOG_DRAG_MIME)?.[1] as string;
      expect(parsePlanCatalogDrag(planPayload)).toMatchObject({
        slug, name: '折叠椅', width: 0.55, depth: 0.48,
      });
      expect(onAdd).not.toHaveBeenCalled();
      expect(onArmCatalogItem).not.toHaveBeenCalled();

      fireEvent.click(tile);
      await waitFor(() => expect(onArmCatalogItem).toHaveBeenCalledOnce());
      expect(onArmCatalogItem.mock.calls[0]?.[1]).toBe(slug);
      expect(onArmCatalogItem.mock.calls[0]?.[0]).toMatchObject({
        assetId: chairId, name: '折叠椅', source: 'generated', width: 0.55, depth: 0.48, height: 0.9,
      });
      expect(findGeneratedFacilityModel(slug)).toMatchObject({
        slug, name: '折叠椅', glbUrl: 'https://cdn.example.test/folding-chair.glb', sessionOnly: true,
      });
      expect(onAdd).not.toHaveBeenCalled();
    } finally {
      dimensions.mockRestore();
      clearGeneratedFacilityModelsForTests();
    }
  });

  it('预览图失败时折叠椅名字仍在，卡片还能点、还能拖', async () => {
    const chairId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const snapshot = { user: { id: 'member' } };
    const authorizeAsset = vi.fn().mockResolvedValue({
      id: chairId, url: 'https://cdn.example.test/folding-chair.glb', name: '折叠椅',
    });
    const controller = {
      config: { apiUrl: 'https://example.test' },
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      businessRequest: vi.fn().mockResolvedValue([
        {
          id: chairId, name: '折叠椅', source: 'hunyuan', format: 'glb', byte_size: 1024,
          metadata: { previewUrl: 'https://cdn.example.test/missing-chair.png' },
        },
      ]),
      authorizeAsset,
    } as unknown as BackendSession;
    const dimensions = vi.spyOn(glbAssets, 'getGlbAssetState').mockReturnValue({
      status: 'ready', dimensions: { width: 0.5, depth: 0.5, height: 0.88 },
    });
    try {
      const onArmCatalogItem = vi.fn();
      render(<OnlineModelLibrary cardMode controller={controller} onAdd={vi.fn()} onArmCatalogItem={onArmCatalogItem} />);
      fireEvent.click(await screen.findByRole('button', { name: '我的生成' }));
      const tile = await screen.findByRole('button', { name: '添加折叠椅' });
      fireEvent.error(tile.querySelector('img')!);
      expect(tile.textContent).toContain('折叠椅');
      expect(tile.textContent).toContain('预览未载入');
      expect(tile.hasAttribute('disabled')).toBe(false);
      const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
      fireEvent.dragStart(tile, { dataTransfer });
      expect(dataTransfer.setData).toHaveBeenCalledWith(CATALOG_DRAG_MIME, `generated:${chairId}`);
      fireEvent.click(tile);
      await waitFor(() => expect(onArmCatalogItem).toHaveBeenCalledOnce());
      expect(onArmCatalogItem.mock.calls[0]?.[1]).toBe(`generated:library-${chairId}`);
    } finally {
      dimensions.mockRestore();
      clearGeneratedFacilityModelsForTests();
    }
  });

  it('公共物料全被收藏时，管理员素材仍留在对应分类', async () => {
    localStorage.setItem(MATERIAL_LIBRARY_META_KEY, JSON.stringify({ favorites: CATALOGUE.map(item => item.slug) }));
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()}/>);
    await screen.findByRole('button', { name: '物料库' });
    // 收藏入口保留，管理员生成的素材不另设“官方素材”，仍归入对应类别。
    expect(screen.getByRole('button', { name: /^收藏 \d+$/ })).toBeTruthy();
    expect(screen.queryByText('官方素材')).toBeNull();
    // 管理员素材按名称归入对应类目（扶手臂 → 家具与餐饮）；卡入口下要先进该类才看得到。
    fireEvent.click(screen.getByRole('button', { name: /^家具与餐饮 \d+$/ }));
    expect(screen.getByRole('button', { name: `添加${listShippedAssets('glb')[0]!.name}` })).toBeTruthy();
  });
});

describe('物料卡的按风格配一套', () => {
  it('keeps style entry out of the library pane; history under 我的生成 can still re-place', async () => {
    localStorage.setItem(STYLE_RUNS_KEY, JSON.stringify([{ style: 'cream-lounge', at: Date.now() }]));
    const onAdd = vi.fn(), onAddSet = vi.fn();
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={onAdd} onAddSet={onAddSet}/>);
    await screen.findByRole('button', { name: '物料库' });
    expect(screen.getByRole('navigation', { name: '物料来源' }).children).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /按风格配一套/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^我的生成/ }));
    fireEvent.click(screen.getByRole('button', { name: '再放一套奶油会客' }));
    expect(onAddSet).toHaveBeenCalledOnce();
    const items = onAddSet.mock.calls[0]![0] as FurnitureItem[];
    expect(items.length).toBeGreaterThanOrEqual(4);
    expect(items.some(item => item.type === 'sofa' && item.color === '#E8DCC8')).toBe(true);
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe('最近用过', () => {
  it('records a model only after it actually lands on the floor', async () => {
    const onAdd = vi.fn((item:CatalogItem)=>{const id=layoutStore.getState().actions.addCatalogItem(item);return {status:'placed' as const,id};});
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={onAdd}/>);
    await screen.findByRole('button', { name: '物料库' });
    // 落盘之前：没有「最近用过」分组，localStorage 也是空的。
    expect(screen.queryByRole('list', { name: '最近用过' })).toBeNull();
    expect(screen.queryByText('最近用过')).toBeNull();
    expect(localStorage.getItem('scendance.online-model.recent')).toBeNull();
    // 点一张卡 → 下载成功 → onAdd 被调用 → slug 进最近用过。
    fireEvent.click(screen.getByRole('button', { name: /^活动 / }));
    fireEvent.click(await screen.findByRole('button', { name: '添加Lighting Tower' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(JSON.parse(localStorage.getItem('scendance.online-model.recent') ?? '[]')).toEqual(['stage-tower']);
    // 2D 分类口径只保留收藏和五个业务分类，不再插入“最近用过”。
    expect(screen.queryByText('最近用过')).toBeNull();
  });

  it('does not record when the download fails or the floor is full', async () => {
    vi.mocked(ensureGlbAsset).mockRejectedValueOnce(new Error('网络不可达'));
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()}/>);
    await screen.findByRole('button', { name: '物料库' });
    fireEvent.click(screen.getByRole('button', { name: /^活动 / }));
    fireEvent.click(await screen.findByRole('button', { name: '添加Lighting Tower' }));
    await screen.findByRole('alert');
    expect(localStorage.getItem('scendance.online-model.recent')).toBeNull();
  });
});

describe('物料库与 2D 目录对齐', () => {
  it('3D 物品视图不列空分类、规划图标视图固定八类，两个视图都不出现官方素材组', async () => {
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()}/>);
    await screen.findByRole('button', { name: '物料库' });
    const categoryNames = ['收藏', '车', '室内', '场地与后勤', '交通与安全', '设备与导视', '家具与餐饮', '活动'];
    const labels = (name: string) => [...screen.getByLabelText(name).querySelectorAll(':scope > button .sc-lib-tree-name')]
      .map(node => node.textContent);
    // 2026-11-30 用户指令（素材截图「工作人员 0」+「这一类还没有可用物品」：「这个去掉」）：
    // 3D 物品视图不再给一件都没有的分类留一行——留着的话点开就是一片空白，比没有这一行更糟。
    // 这里只断言本 fixture 里有物件的分类；规划图标视图的计数来自 OnePlan 清单（恒非 0），固定九类。
    expect(labels('3D 物品分类')).toEqual(['收藏', '家具与餐饮', '活动', '园艺']);
    // 2026-12-01 用户：「工作人员去掉」——3D 视图也没有这张卡（这个 fixture 本来就没有人物模型，
    // 以前靠计数为 0 而不显示；现在即便有人员素材，卡也不存在）。
    expect(labels('3D 物品分类')).not.toContain('工作人员');
    expect(screen.queryByText('这一类还没有可用物品')).toBeNull();
    expect(screen.queryByText('官方素材')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^家具与餐饮 \d+$/ }));
    const chaise = screen.getByRole('button', { name: '添加Lounge Chaise' });
    expect(chaise.querySelector('.sc-lib-plan-icon img')).toBeNull();
    expect(screen.queryByRole('button', { name: '添加Lighting Tower' })).toBeNull();
    // 同一层卡：点另一张就直接换抽屉，一级卡始终都在。
    fireEvent.click(screen.getByRole('button', { name: /^活动 / }));
    const tower = screen.getByRole('button', { name: '添加Lighting Tower' });
    expect(tower.querySelector('.sc-lib-plan-icon img')).toBeNull();
    expect(screen.queryByRole('button', { name: '添加Lounge Chaise' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '切换到规划图标分类' }));
    expect(labels('规划图标分类')).toEqual(categoryNames);
    expect(screen.queryByText('官方素材')).toBeNull();
    // 按位置断言：这张卡与它的九个岗位名都不在原位。
    expect(screen.queryByRole('button', { name: /^工作人员/ })).toBeNull();
    expect(screen.queryByText('自定义点')).toBeNull();
  });

  it('园艺从活动里拆开：绿植自己一类，舞台留在活动', async () => {
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()}/>);
    await screen.findByRole('button', { name: '物料库' });
    fireEvent.click(screen.getByRole('button', { name: /^园艺 \d+$/ }));
    expect(screen.getByRole('button', { name: '添加Box Hedge' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加Lighting Tower' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^活动 \d+$/ }));
    expect(screen.getByRole('button', { name: '添加Lighting Tower' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加Box Hedge' })).toBeNull();
  });

  it('3D 库的二级子类按物料库同一套口径再分一层，都在一级卡下面展开', async () => {
    // 同一个卡片里两个真实物料子类（导视 / 视听）+ 官方素材（无家族，归「其他」）：才给二级这一层。
    vi.mocked(loadOnlineModels).mockResolvedValue(buildOnlineModelIndex([
      model('signage-board', 'Board', 'signage'),
      model('audio-speaker', 'Speaker', 'audio'),
    ]));
    render(<OnlineModelLibrary cardMode roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()}/>);
    await screen.findByRole('button', { name: '物料库' });
    fireEvent.click(screen.getByRole('button', { name: /^设备与导视 \d+$/ }));
    // 二级：先看见子类，不直接铺整卡的平铺网格。
    expect(screen.getByRole('button', { name: /^品牌标识 \d+$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^视听设备 \d+$/ })).toBeTruthy();
    // 二级是一张紧凑卡片（缩略图 + 名字 + 数量），不是一行文字胶囊。
    const audioCard = screen.getByRole('button', { name: /^视听设备 \d+$/ });
    expect(audioCard.classList.contains('sc-lib-cat')).toBe(true);
    expect(audioCard.classList.contains('is-compact')).toBe(true);
    expect(audioCard.querySelector('.sc-lib-cat-prev .sc-lib-cat-cell')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加Speaker' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^视听设备 \d+$/ }));
    expect(screen.getByRole('button', { name: '添加Speaker' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加Board' })).toBeNull();
    // 二级在原位展开：子类卡和素材都落在「设备与导视」下面，一级卡不消失。
    fireEvent.click(screen.getByRole('button', { name: /^品牌标识 \d+$/ }));
    expect(screen.getByRole('button', { name: '添加Board' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加Speaker' })).toBeNull();
    // 再点一级卡收起抽屉；卡片仍在原位。
    const categoryButton = screen.getByRole('button', { name: /^设备与导视 \d+$/ });
    expect(categoryButton.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(categoryButton);
    expect(screen.queryByRole('button', { name: '添加Board' })).toBeNull();
    expect(screen.getByRole('button', { name: /^设备与导视 \d+$/ }).getAttribute('aria-expanded')).toBe('false');
  });
});

describe('不同人群（2026-11-20 去重）', () => {
  const crowdRoles = () => selectablePeople()
    .filter(slot => Boolean(slot.assetId))
    .map(slot => ({
      id: slot.id,
      name: slot.name,
      image: slot.image,
      walkable: slot.walkable,
      ...(slot.note ? { note: slot.note } : {}),
      crowdType: slot.crowdType,
      selected: false,
      onSelect: () => {},
    }));

  it('保安只出男、女两张卡，旧单模不再出现在选择器', async () => {
    render(<OnlineModelLibrary cardMode assetKind="crowd" roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()} walkRoles={crowdRoles()}/>);
    expect(screen.queryByRole('navigation', { name: '物料来源' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: '保安 2' }));
    expect(screen.getByRole('button', { name: '选用保安男漫游' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '选用保安女漫游' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '选用保安漫游' })).toBeNull();
  });

  it('人群类型用物料同款分类卡：缩略图 + 名字 + 数量，点卡在原位展开', async () => {
    render(<OnlineModelLibrary cardMode assetKind="crowd" roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()} walkRoles={crowdRoles()}/>);
    const security = await screen.findByRole('button', { name: '保安 2' });
    // 2026-12-01 用户：「素材里面的所有都参考物料的视觉卡片去改」——人群不再是折叠行。
    expect(security.classList.contains('sc-lib-cat')).toBe(true);
    expect(security.querySelectorAll('.sc-lib-cat-prev .sc-lib-cat-cell img').length).toBeGreaterThan(0);
    expect(document.querySelector('.sc-lib-tree-row')).toBeNull();
    fireEvent.click(security);
    expect(screen.getByRole('button', { name: '保安 2' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: '选用保安男漫游' })).toBeTruthy();
  });

  it('没有模型的人群也占一行，行尾只写 0', async () => {
    render(<OnlineModelLibrary cardMode assetKind="crowd" roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()} walkRoles={crowdRoles()}/>);
    expect(await screen.findByLabelText('演员 0')).toBeTruthy();
    expect(screen.getByLabelText('观众 0')).toBeTruthy();
    // 2026-12-01 用户：「待补模型不用提醒。就是 0 呗。」行尾退回统一的数量读数。
    expect(screen.queryByText('待补模型')).toBeNull();
  });

  it('人群卡只有名字与数量，不再挂说明小字', async () => {
    render(<OnlineModelLibrary cardMode assetKind="crowd" roomSize={{ width: 8, depth: 8 }} onAdd={vi.fn()} walkRoles={crowdRoles()}/>);
    // 按位置断言（AGENTS.md §九）：卡里没有说明小字，而不是只断言旧句消失。
    const security = await screen.findByRole('button', { name: '保安 2' });
    expect(security.querySelector('.sc-lib-tree-hint')).toBeNull();
    expect(screen.queryByText('秩序与安保')).toBeNull();
    // 2026-12-01 追问：工作人员的「布场、检票、引导」也删，13 行都不带小字。
    expect(screen.getByLabelText('工作人员 0').querySelector('.sc-lib-tree-hint')).toBeNull();
    expect(screen.queryByText('布场、检票、引导')).toBeNull();
    // 2026-12-01 用户：「二级的这个备注删掉。我说过了」——「汉服/唐服/明服等古装角色」也删。
    const visitor = screen.getByRole('button', { name: /^游客 \d+$/ });
    expect(visitor.querySelector('.sc-lib-tree-hint')).toBeNull();
    expect(screen.queryByText('汉服/唐服/明服等古装角色')).toBeNull();
  });
});
