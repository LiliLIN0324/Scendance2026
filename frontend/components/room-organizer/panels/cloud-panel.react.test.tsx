// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { AssetsPanel } from '@/components/business/assets-panel';
import { BackendSession, SceneApiError, createBackendSession, getBackendConfig, type Scene } from '@/lib/backend-session';
import { readSourceRecord, registerSourceFlush } from '@/lib/source-storage';
import { materialCheckinLedgerSchema } from '../../../../supabase/functions/_shared/material-checkin-contract';
import {canonical,sha256} from '../../../../supabase/functions/_shared/domain';
import { backendSceneToLayout } from '../lib/backend-adapter';
import { subscribeNotices, type Notice } from '../lib/editor-notices';
import { LOCAL_CHECKIN_CLOUD_MESSAGE, LOCAL_HANDOFF_CLOUD_MESSAGE, LOCAL_RECORDS_READ_MESSAGE } from '../lib/handoff-cloud-guard';
import { addDesign } from '../lib/scene-layers';
import { ensureGlbAsset } from '../three/glb-assets';
import { CloudPanel, reviewRequiredNotice } from './cloud-panel';
import { OnboardingHost, closeHelpCenter, resetHelpCenterForTests } from '../onboarding/onboarding-host';
import {createActivitySessionTracker} from '../lib/activity-session-epoch';
import {createLayoutStore} from '../hooks/use-layout-store';
import type { RoomLayout } from '../lib/types';
import { makeZone } from '../lib/__testfixtures__/fixtures';

function watchNotices(): { next(match: RegExp | string): Promise<Notice>; stop(): void } {
  const pending: Notice[] = [];
  const waiters: Array<{ match: RegExp | string; resolve: (notice: Notice) => void }> = [];
  const matches = (match: RegExp | string, message: string) => typeof match === 'string' ? message === match : match.test(message);
  const stop = subscribeNotices(notice => {
    const waiter = waiters.find(entry => matches(entry.match, notice.message));
    if (waiter) { waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(notice); }
    else pending.push(notice);
  });
  return {
    next(match) {
      const hit = pending.find(notice => matches(match, notice.message));
      if (hit) { pending.splice(pending.indexOf(hit), 1); return Promise.resolve(hit); }
      return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(`notice not seen: ${match}`)), 4000);
        waiters.push({ match, resolve: notice => { window.clearTimeout(timer); resolve(notice); } });
      });
    },
    stop,
  };
}

vi.mock('@/lib/backend-session', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/backend-session')>();
  return { ...actual, createBackendSession: vi.fn() };
});
vi.mock('@/lib/source-storage', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/source-storage')>();
  return { ...actual, readSourceRecord: vi.fn() };
});
vi.mock('@/lib/material-checkin-storage',async original=>{const actual=await original<typeof import('@/lib/material-checkin-storage')>();return {...actual,readMaterialCheckins:async(id:string)=>actual.checkedMaterialCheckins(id,await readSourceRecord(actual.materialCheckinStorageKey(id)))};});
vi.mock('../three/glb-assets', () => ({ ensureGlbAsset: vi.fn() }));
const { push, replace } = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => ({ push, replace }) }));
vi.mock('@/components/business/assets-panel', () => ({ AssetsPanel: vi.fn(() => null) }));

const projectId = '10000000-0000-4000-8000-000000000001';
const otherId = '10000000-0000-4000-8000-000000000002';
const studioId = '20000000-0000-4000-8000-000000000001';
const scene: Scene = { schemaVersion: 1, venue: { width: 12, depth: 10, height: 3, shape: 'rectangle', entrances: [] }, objects: [], camera: 'overview', lighting: 'neutral' };
const original = { id: projectId, name: '原云项目', studio_id: studioId, revision: 2, scene };
const other = { ...original, id: otherId, name: '另一个云项目' };
const mockFetch = vi.fn<typeof fetch>();
const pointRecords = new Map<string, unknown>();
const unreadablePointScopes = new Set<string>();
let controller: BackendSession;
let mem: MemoryStorage;

function json(body: unknown) { return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }); }
function queue(body: unknown) { mockFetch.mockResolvedValueOnce(json(body)); }
/** 后端业务错误 Response：面板应把 code 翻成中文提示，而不是把码丢给用户。 */
function errorBody(code: string, status = 409) { return new Response(JSON.stringify({ error: { code, details: {} } }), { status, headers: { 'Content-Type': 'application/json' } }); }

function openAvatarMenu(): void {
  const button = screen.getByRole('button', { name: '账户菜单' });
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
}

function openAccount(section: '我的项目' | '物料' = '我的项目'): void {
  openAvatarMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: section === '物料' ? '物料' : '所有方案' }));
}

function openProjects(_container?: HTMLElement): void {
  openAccount('我的项目');
}

/** 项目卡改为双击进入；当前卡用「当前项目」标签。 */
function enterListedProject(): void {
  fireEvent.doubleClick(screen.getByRole('button', { name: /^打开 / }));
}
function enterCurrentProject(): void {
  fireEvent.doubleClick(screen.getByRole('button', { name: /^当前项目 / }));
}
function openProjectMenu(projectName: string): void {
  const summary = screen.getByLabelText(`${projectName} 更多操作`);
  const details = summary.closest('details');
  if (details && !details.open) fireEvent.click(summary);
}

beforeEach(async () => {
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  mockFetch.mockReset();
  push.mockReset();
  replace.mockReset();
  pointRecords.clear();unreadablePointScopes.clear();
  vi.mocked(readSourceRecord).mockReset().mockImplementation(async key => {
    if (typeof key === 'string' || key[0] !== 'material-checkins') return undefined;
    if (unreadablePointScopes.has(key[1])) throw new Error('演练点验读取失败');
    return pointRecords.get(key[1]);
  });
  vi.mocked(AssetsPanel).mockClear();
  vi.stubGlobal('fetch', mockFetch);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  // 窄屏走非模态 show()（2/3 上拉框）；jsdom 没实现它，按规范补上同名同效的桩。
  Object.defineProperty(HTMLDialogElement.prototype, 'show', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute('open'); } });
  controller = new BackendSession(getBackendConfig({ url: 'https://example.supabase.co', anonKey: 'sb_publishable_test' }));
  vi.mocked(createBackendSession).mockReturnValue(controller);
  queue({ access_token: 'access-test', refresh_token: 'refresh-test', expires_in: 3600, user: { id: 'user-a', email: 'test@example.com' } });
  await controller.signIn('test@example.com', 'password');
  queue(original);
  await controller.getProject(projectId);
});

describe('CloudPanel independent quantity ledger protection', () => {
  function points(id = projectId) { return materialCheckinLedgerSchema.parse({ projectId: id, dataKind: 'rehearsal', sheets: [] }); }
  async function editable(): Promise<void> {
    queue({ sessionId: controller.getSnapshot().sessionId, generation: 4, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() });
    await controller.acquireLease(projectId);
  }
  function projectLists(): void { queue([other]);queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]); }
  async function triggerAction(
    action: 'create' | 'open' | 'acquire' | 'save',
    view?: ReturnType<typeof render>,
    onLoadLayout: (layout: RoomLayout) => void = vi.fn<(layout: RoomLayout) => void>(),
  ): Promise<void> {
    if (action === 'create') {
      fireEvent.click(screen.getByRole('button', { name: '新方案' }));
      return;
    }
    if (action === 'open') { enterListedProject(); return; }
    if (action === 'acquire') { enterCurrentProject(); return; }
    // 自动保存依赖画布指纹与草稿一致，并 debounce 1.2s。
    const draft = { ...scene, lighting: 'warm' as const };
    await act(async () => { controller.setDraft(draft); });
    view!.rerender(<CloudPanel controller={controller} layout={backendSceneToLayout(draft, { projectId, name: original.name })} onLoadLayout={onLoadLayout} />);
  }

  it.each((['create', 'open', 'acquire', 'save'] as const).flatMap(action => (['ledger', 'corrupt', 'read failure'] as const).map(record => ({ action, record }))))('refuses $action before its cloud request for an independent $record', async ({ action, record }) => {
    if (action === 'save') await editable();
    if (record === 'read failure') unreadablePointScopes.add(projectId);
    else pointRecords.set(projectId, record === 'ledger' ? points() : { corrupt: true });
    const getProject = vi.spyOn(controller, 'getProject'), acquire = vi.spyOn(controller, 'acquireLease');
    const create = vi.spyOn(controller, 'createProject'), saveScene = vi.spyOn(controller, 'saveScene');
    const initial = backendSceneToLayout(scene, { projectId, name: original.name }), onLoadLayout = vi.fn();
    projectLists();
    queue(other); // 账户面板打开后 peek 卡片预览，不切换当前项目
    const view = render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout}/>);
    openAccount();
    await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(5));
    const requests = mockFetch.mock.calls.length;
    await triggerAction(action, view, onLoadLayout);
    expect(await screen.findByText(record === 'ledger' ? LOCAL_CHECKIN_CLOUD_MESSAGE : LOCAL_RECORDS_READ_MESSAGE, {}, { timeout: 3000 })).toBeTruthy();
    expect(readSourceRecord).toHaveBeenCalledWith(['material-checkins', projectId]);
    expect(getProject).not.toHaveBeenCalled();expect(acquire).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();expect(saveScene).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(requests);expect(onLoadLayout).not.toHaveBeenCalled();
    expect(initial.id).toBe(projectId);expect(controller.getSnapshot().project?.id).toBe(projectId);
  });

  it.each(['open','acquire','create'] as const)('does not issue %s cloud request when outgoing local save fails',async action=>{
    const initial=backendSceneToLayout(scene,{projectId,name:original.name}),onLoadLayout=vi.fn();
    const beforeSwitch=vi.fn(()=>{throw new Error('当前活动未保存，未切换。');});
    projectLists();queue(other);render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout} onBeforeActivitySwitch={beforeSwitch}/>);
    openAccount();await waitFor(()=>expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(5));
    const getProject=vi.spyOn(controller,'getProject'),acquire=vi.spyOn(controller,'acquireLease'),create=vi.spyOn(controller,'createProject');
    await triggerAction(action);
    expect((await screen.findAllByText('当前活动未保存，未切换。')).length).toBeGreaterThan(0);
    expect(beforeSwitch).toHaveBeenCalledWith(initial);expect(getProject).not.toHaveBeenCalled();expect(acquire).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();
    expect(onLoadLayout).not.toHaveBeenCalled();expect(controller.getSnapshot().project?.id).toBe(projectId);
  });
  it('rejects a delayed cloud project before selecting it when the outgoing activity changes',async()=>{
    const initial=backendSceneToLayout(scene,{projectId,name:original.name}),onLoadLayout=vi.fn();let current=true;
    const beforeSwitch=vi.fn(()=>()=>{if(!current)throw new Error('活动已变化，未切换。');});
    projectLists();queue(other);render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout} onBeforeActivitySwitch={beforeSwitch}/>);
    openAccount();await waitFor(()=>expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(5));
    let finish!:(value:Response)=>void;
    mockFetch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));enterListedProject();
    await waitFor(()=>expect(typeof finish).toBe('function'));current=false;
    await act(async()=>{finish(json(other));});
    expect((await screen.findAllByText('活动已变化，未切换。')).length).toBeGreaterThan(0);
    expect(onLoadLayout).not.toHaveBeenCalled();expect(controller.getSnapshot().project?.id).toBe(projectId);
  });
  it.each(['open','create'] as const)('captures the activity fence before waiting for source flush on %s',async action=>{
    const initial=backendSceneToLayout(scene,{projectId,name:original.name}),onLoadLayout=vi.fn();let epoch=0,finishFlush!:()=>void;
    const unregister=registerSourceFlush(projectId,()=>new Promise<void>(resolve=>{finishFlush=resolve;}));
    const beforeSwitch=vi.fn(()=>{const captured=epoch;return ()=>{if(epoch!==captured)throw new Error('活动已变化，未切换。');};});
    try{
      projectLists();queue(other);render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout} onBeforeActivitySwitch={beforeSwitch}/>);
      openAccount();await waitFor(()=>expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(5));
      const getProject=vi.spyOn(controller,'getProject'),create=vi.spyOn(controller,'createProject');
      await triggerAction(action);await waitFor(()=>expect(typeof finishFlush).toBe('function'));
      expect(beforeSwitch).toHaveBeenCalledOnce();epoch+=2;
      await act(async()=>{finishFlush();});
      expect((await screen.findAllByText('活动已变化，未切换。')).length).toBeGreaterThan(0);
      expect(getProject).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();expect(onLoadLayout).not.toHaveBeenCalled();
    }finally{unregister();}
  });
  it('loads another project exactly once after its lease is obtained and the outgoing draft remains current',async()=>{
    const initial=backendSceneToLayout(scene,{projectId,name:original.name});let current=initial;
    const onLoadLayout=vi.fn((next:RoomLayout)=>{current=next;});
    const beforeSwitch=vi.fn((expected?:RoomLayout)=>{expect(expected).toBe(initial);return ()=>{if(current!==initial)throw new Error('活动已变化');};});
    projectLists();queue(other);render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout} getCurrentLayout={()=>current} onBeforeActivitySwitch={beforeSwitch}/>);
    openAccount();await screen.findByRole('button',{name:/^打开 /});
    queue(other);queue({sessionId:controller.getSnapshot().sessionId,generation:4,revision:2,scene,expiresAt:new Date(Date.now()+90_000).toISOString()});
    enterListedProject();await waitFor(()=>expect(onLoadLayout).toHaveBeenCalledTimes(1));
    expect(current.id).toBe(otherId);expect(controller.getSnapshot().project?.id).toBe(otherId);expect(controller.getSnapshot().writeBlocked).toBe(false);
  });
  it('blocks cloud writes if the outgoing draft changes after the other project is selected',async()=>{
    const initial=backendSceneToLayout(scene,{projectId,name:original.name});let current=initial,valid=true;
    const onLoadLayout=vi.fn((next:RoomLayout)=>{current=next;});
    const beforeSwitch=vi.fn(()=>()=>{if(!valid)throw new Error('活动已变化，未切换。');});
    let finishAssets!:(value:{assetUrls:Record<string,string>;assetNames:Record<string,string>})=>void;
    vi.spyOn(controller,'authorizeAssets').mockImplementationOnce(()=>new Promise(resolve=>{finishAssets=resolve;}));
    projectLists();queue(other);render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout} getCurrentLayout={()=>current} onBeforeActivitySwitch={beforeSwitch}/>);
    openAccount();await screen.findByRole('button',{name:/^打开 /});
    queue(other);queue({sessionId:controller.getSnapshot().sessionId,generation:4,revision:2,scene,expiresAt:new Date(Date.now()+90_000).toISOString()});
    enterListedProject();await waitFor(()=>expect(typeof finishAssets).toBe('function'));valid=false;queue({});
    await act(async()=>{finishAssets({assetUrls:{},assetNames:{}});});
    expect((await screen.findAllByText(/云端项目与当前画布未完成匹配，云端写入已暂停/)).length).toBeGreaterThan(0);
    expect(onLoadLayout).not.toHaveBeenCalled();expect(current.id).toBe(projectId);
    expect(controller.getSnapshot()).toMatchObject({project:{id:otherId},writeBlocked:true,error:{code:'CANVAS_PROJECT_MISMATCH'}});
    const count=mockFetch.mock.calls.length;await expect(controller.businessRequest('/projects','POST',{})).rejects.toMatchObject({code:'CANVAS_PROJECT_MISMATCH'});
    expect(mockFetch).toHaveBeenCalledTimes(count);
  });

  it.each(['already recorded', 'during authorization'] as const)('keeps the original canvas when the target project has a ledger %s', async timing => {
    const initial = backendSceneToLayout(scene, { projectId, name: original.name }), onLoadLayout = vi.fn();
    let finishAssets!: (value: { assetUrls: Record<string, string>;assetNames: Record<string, string> }) => void;
    const authorize = vi.spyOn(controller, 'authorizeAssets');
    if (timing === 'already recorded') pointRecords.set(otherId, points(otherId));
    else authorize.mockImplementationOnce(() => new Promise(resolve => { finishAssets = resolve; }));
    projectLists();render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout}/>);
    openAccount();
    await screen.findByRole('button', { name: /^打开 / });queue(other);
    if(timing==='during authorization')queue({sessionId:controller.getSnapshot().sessionId,generation:4,revision:2,scene,expiresAt:new Date(Date.now()+90_000).toISOString()});
    enterListedProject();
    if (timing === 'during authorization') {
      await waitFor(() => expect(finishAssets).toBeTypeOf('function'));pointRecords.set(otherId, points(otherId));queue({});
      await act(async () => { finishAssets({ assetUrls: {}, assetNames: {} }); });
    }
    expect(await screen.findByText(LOCAL_CHECKIN_CLOUD_MESSAGE)).toBeTruthy();
    expect(readSourceRecord).toHaveBeenCalledWith(['material-checkins', otherId]);
    expect(onLoadLayout).not.toHaveBeenCalled();expect(initial.id).toBe(projectId);
    if (timing === 'already recorded') expect(authorize).not.toHaveBeenCalled();
    else expect(authorize).toHaveBeenCalledOnce();
    expect(screen.queryByText(/已打开云端方案|已打开项目/)).toBeNull();
  });

  it.each(['create', 'open', 'acquire', 'save'] as const)('keeps the original canvas when a ledger appears while the $0 cloud request is pending', async action => {
    if (action === 'save') await editable();
    const initial = backendSceneToLayout(scene, { projectId, name: original.name }), onLoadLayout = vi.fn();
    projectLists();
    if (action === 'open') queue(other);
    const view = render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout}/>);
    openAccount();
    await waitFor(() => expect(screen.getByRole('button', { name: action === 'create' ? '新方案' : action === 'open' ? /^打开 / : /^当前项目 / }).hasAttribute('disabled')).toBe(false));
    let finish!: (response: Response) => void;
    mockFetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await triggerAction(action, view, onLoadLayout);
    await waitFor(() => expect(finish).toBeTypeOf('function'), { timeout: 3000 });const currentPoints = points();pointRecords.set(projectId, currentPoints);
    const sessionId = controller.getSnapshot().sessionId;
    if (action === 'acquire') queue({ sessionId, generation: 4, revision: 2, expiresAt: new Date().toISOString() });
    await act(async () => {
      finish(json(action === 'acquire' ? { sessionId, generation: 4, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() }
        : action === 'save' ? { id: projectId, revision: 3, scene, updatedAt: new Date().toISOString(), warnings: [] } : other));
    });
    expect(await screen.findByText(action === 'create' ? /云端创建请求已返回，结果待核对；当前画布未替换/ : LOCAL_CHECKIN_CLOUD_MESSAGE)).toBeTruthy();
    expect(pointRecords.get(projectId)).toEqual(currentPoints);expect(onLoadLayout).not.toHaveBeenCalled();expect(initial.id).toBe(projectId);
    expect(screen.queryByText(/新项目已保存|已载入最新版本并获得编辑权|已打开项目|已保存云端版本/)).toBeNull();
    if (action === 'save') {
      expect(screen.queryByText('已保存')).toBeNull();
    }
    if (action === 'acquire') expect(String(mockFetch.mock.calls.at(-1)![0])).toContain(`/projects/${projectId}/lease/release`);
  });
});

describe('CloudPanel with a locally drawn zone', () => {
  const zone = makeZone({ id: 'rest', name: '休息区', color: '#4A7C59', rect: { x: -1, z: -1, w: 2, d: 2 } });
  const withZone = (base: RoomLayout): RoomLayout => ({ ...base, floors: [{ ...base.floors[0]!, zones: [zone] }] });

  it('no longer calls a zoned draft unsaveable, and keeps the zone on the canvas', async () => {
    queue({ sessionId: controller.getSnapshot().sessionId, generation: 4, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() });
    await controller.acquireLease(projectId);
    const local = withZone(backendSceneToLayout(scene, { projectId, name: original.name }));
    queue([other]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    render(<CloudPanel controller={controller} layout={local} onLoadLayout={vi.fn()}/>);
    openAccount();
    expect(await screen.findByRole('button', { name: /^打开 / })).toBeTruthy();
    expect(screen.queryByText(/暂不支持本机区域标注/)).toBeNull();
    expect(local.floors[0]!.zones).toEqual([zone]);
  });
});
afterEach(() => {
  cleanup();
  controller.dispose();
  mem?.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CloudPanel stale deep link', () => {
  it('深链指向已删除项目：清掉 URL 与会话错误，回到本机草稿', async () => {
    const fresh = new BackendSession(getBackendConfig({ url: 'https://example.supabase.co', anonKey: 'sb_publishable_test' }));
    try {
      queue({ access_token: 'access-test', refresh_token: 'refresh-test', expires_in: 3600, user: { id: 'user-b', email: 'b@example.com' } });
      await fresh.signIn('b@example.com', 'password');
      window.history.replaceState(null, '', `/editor/?project=${otherId}`);
      mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(`/projects/${otherId}`)) return new Response(JSON.stringify({ error: { code: 'PROJECT_NOT_FOUND', details: {} } }), { status: 404, headers: { 'Content-Type': 'application/json' } });
        return json([]);
      });
      render(<CloudPanel controller={fresh} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
      expect(await screen.findByText('链接中的项目已不存在或已被删除；当前画布仍是本机草稿，可继续编辑。')).toBeTruthy();
      await waitFor(() => expect(new URLSearchParams(window.location.search).get('project')).toBeNull());
      expect(fresh.getSnapshot().error).toBeNull();
      expect(fresh.getSnapshot().status).toBe('ready');
      expect(fresh.getSnapshot().project).toBeNull();
    } finally {
      fresh.dispose();
    }
  });
});

describe('CloudPanel delayed project replacement', () => {
  it.each(['url','button','acquire'] as const)('stops $0 before a replacement request when the original brief cannot flush', async entry => {
    const initial=backendSceneToLayout(scene,{projectId});
    const unregister=registerSourceFlush(projectId,async()=>{throw new Error('活动需求保存失败，原输入已保留。');});
    const getProject=vi.spyOn(controller,'getProject');
    const acquireLease=vi.spyOn(controller,'acquireLease');
    const onLoadLayout=vi.fn();
    queue([other]); queue([{id:studioId,name:'工作室',role:'owner',displayName:'A'}]);
    queue(other); // 失败后 showAccount / 手动打开面板时的卡片 peek
    if(entry==='url')window.history.replaceState(null,'',`/editor/?project=${otherId}`);
    try{
      render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout}/>);
      await waitFor(()=>expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(4));
      if(entry!=='url'){
        openAccount();
        await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(5));
        const requests = mockFetch.mock.calls.length;
        if (entry === 'button') enterListedProject();
        else enterCurrentProject();
        expect(await screen.findByText('活动需求保存失败，原输入已保留。')).toBeTruthy();
        expect(getProject).not.toHaveBeenCalled(); expect(acquireLease).not.toHaveBeenCalled(); expect(onLoadLayout).not.toHaveBeenCalled();
        expect(mockFetch).toHaveBeenCalledTimes(requests);
      } else {
        expect(await screen.findByText('活动需求保存失败，原输入已保留。')).toBeTruthy();
        expect(getProject).not.toHaveBeenCalled(); expect(acquireLease).not.toHaveBeenCalled(); expect(onLoadLayout).not.toHaveBeenCalled();
        await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(4));
      }
    }finally{unregister();}
  });

  it.each((['url', 'button'] as const).flatMap(entry => (['worksheet', 'activity', 'nested activity'] as const).map(kind => ({entry,kind}))))('does not read or replace a local $kind through a $entry', async ({entry,kind}) => {
    const local = backendSceneToLayout({ ...scene, objects: [{ id: '40000000-0000-4000-8000-000000000001', materialId: 'chair', position: { x: 2, z: 3 }, size: { width: 0.5, depth: 0.5, height: 0.9 }, rotation: 0, color: '#ffffff', locked: false, notes: '' }] });
    if(kind==='worksheet')local.floors[0]!.items[0]!.handoff = { ownerName: '布展负责人', dueDate: '2026-10-08', acceptance: '摆放完成并核对通道', status: 'todo', evidenceUrls: [], evidenceNote: '' };
    else if(kind==='activity')local.eventOperations={schemaVersion:1,dataKind:'unspecified',tasks:[]};
    // Test-only malformed nesting checks the cloud guard without widening the editor's design snapshot type.
    else local.designBook={activeId:'parent',variants:[{id:'parent',name:'方案',layout:{...backendSceneToLayout(scene),designBook:{activeId:'leaf',variants:[{id:'leaf',name:'活动',layout:{...backendSceneToLayout(scene),eventOperations:{schemaVersion:1,dataKind:'unspecified',tasks:[]}}}]}}}]} as unknown as NonNullable<RoomLayout['designBook']>;
    const getProject = vi.spyOn(controller, 'getProject');
    const onLoadLayout = vi.fn();
    queue([other]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    queue(other); // 打开账户面板时的卡片 peek
    if (entry === 'url') window.history.replaceState(null, '', `/editor/?project=${otherId}`);
    const notices = entry === 'url' ? watchNotices() : null;
    render(<CloudPanel controller={controller} layout={local} onLoadLayout={onLoadLayout}/>);
    await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(entry === 'url' ? 2 : 4));
    if (entry === 'button') {
      openAccount();
      await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(5));
      const requests = mockFetch.mock.calls.length;
      await act(async () => { enterListedProject(); });
      expect(screen.getByText(LOCAL_HANDOFF_CLOUD_MESSAGE)).toBeTruthy();
      expect(getProject).not.toHaveBeenCalled();
      expect(mockFetch).toHaveBeenCalledTimes(requests);
    } else {
      await notices!.next(LOCAL_HANDOFF_CLOUD_MESSAGE);
      notices!.stop();
      expect(document.querySelector('dialog.sc-account-dialog')?.hasAttribute('open')).toBe(false);
      expect(getProject).not.toHaveBeenCalled();
    }
    expect(onLoadLayout).not.toHaveBeenCalled();
    if(kind==='worksheet')expect(local.floors[0]!.items[0]!.handoff?.ownerName).toBe('布展负责人');
    else if(kind==='activity')expect(local.eventOperations?.tasks).toEqual([]);
    else expect((local.designBook?.variants[0]!.layout as RoomLayout | undefined)?.designBook?.variants[0]!.layout.eventOperations?.tasks).toEqual([]);
    expect(controller.getSnapshot().project?.id).toBe(projectId);
  });

  it('autosaves an externally bound Agent project without replacing its draft or creating another project', async () => {
    queue([original]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    const onLoadLayout = vi.fn();
    const rendered = render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene)} onLoadLayout={onLoadLayout} />);
    openAccount();
    await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(4));
    queue({ sessionId: controller.getSnapshot().sessionId, generation: 4, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() });
    const draft = { ...scene, lighting: 'warm' as const };
    await act(async () => { await controller.acquireLease(projectId); controller.setDraft(draft); });
    rendered.rerender(<CloudPanel controller={controller} layout={backendSceneToLayout(draft, { projectId })} onLoadLayout={onLoadLayout} />);
    expect(vi.mocked(AssetsPanel).mock.calls.at(-1)?.[0].bound).toBe(true);
    expect(controller.getSnapshot().draft).toEqual(draft);
    queue({ id: projectId, revision: 3, scene: draft, updatedAt: new Date().toISOString(), warnings: [] });
    await waitFor(() => expect(controller.getSnapshot().dirty).toBe(false), { timeout: 3000 });
    expect(controller.getSnapshot().draft).toEqual(draft);
    expect(onLoadLayout).not.toHaveBeenCalled();
    expect(mockFetch.mock.calls.filter(([url, init]) => String(url).endsWith('/projects') && init?.method === 'POST')).toHaveLength(0);
  });

  it('keeps activity information added while a cloud save is pending without reporting it saved', async () => {
    queue({ sessionId: controller.getSnapshot().sessionId, generation: 4, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() });
    await controller.acquireLease(projectId);
    queue([original]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    const initial=backendSceneToLayout(scene,{projectId});
    const onLoadLayout=vi.fn();
    const view=render(<CloudPanel controller={controller} layout={initial} onLoadLayout={onLoadLayout}/>);
    openAccount();
    await waitFor(()=>expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(4));
    let finish!:(response:Response)=>void;
    mockFetch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    await act(async () => { controller.setDraft({ ...scene, lighting: 'cool' }); });
    view.rerender(<CloudPanel controller={controller} layout={backendSceneToLayout({ ...scene, lighting: 'cool' }, { projectId })} onLoadLayout={onLoadLayout}/>);
    await waitFor(()=>expect(finish).toBeTypeOf('function'), { timeout: 3000 });
    const changed={...initial,eventOperations:{schemaVersion:1 as const,dataKind:'rehearsal' as const,tasks:[]}};
    view.rerender(<CloudPanel controller={controller} layout={changed} onLoadLayout={onLoadLayout}/>);
    await act(async()=>{finish(json({id:projectId,revision:3,scene,updatedAt:new Date().toISOString(),warnings:[]}));});
    expect(screen.getByText(LOCAL_HANDOFF_CLOUD_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(/已自动保存|已保存云端版本/)).toBeNull();
    expect(changed.eventOperations).toEqual({schemaVersion:1,dataKind:'rehearsal',tasks:[]});
    expect(onLoadLayout).not.toHaveBeenCalled();
  });

  it('does not bind a different local canvas to an existing Agent lease', async () => {
    queue({ sessionId: controller.getSnapshot().sessionId, generation: 4, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() });
    await controller.acquireLease(projectId);
    queue([original]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId: otherId })} onLoadLayout={vi.fn()} />);
    openAccount();
    await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(4));
    expect(vi.mocked(AssetsPanel).mock.calls.at(-1)?.[0].bound).toBe(false);
    expect(controller.getSnapshot().writeBlocked).toBe(false);
  });

  it('keeps local design history and layer names when reopening the same saved cloud scene', async () => {
    window.history.replaceState(null, '', `/editor/?project=${projectId}`);
    queue([original]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]); queue(original);
    const base = backendSceneToLayout(scene, { projectId, name: original.name });
    const layout = { ...addDesign(base, base), itemLayers: [{ id: 'custom', name: '交流区', itemIds: [] }] };
    const onLoadLayout = vi.fn();
    render(<CloudPanel layout={layout} onLoadLayout={onLoadLayout}/>);
    await waitFor(() => expect(onLoadLayout).toHaveBeenCalledOnce());
    expect(onLoadLayout.mock.calls[0]![0].designBook).toEqual(layout.designBook);
    expect(onLoadLayout.mock.calls[0]![0].itemLayers).toEqual(layout.itemLayers);
  });
  it('shows only projects in the selected studio and labels the save destination', async () => {
    queue([other, { ...other, id: 'foreign-project', studio_id: 'studio-b', name: '其他工作室的项目' }]);
    queue([{ id: studioId, name: '当前工作室', role: 'owner', displayName: 'A' }, { id: 'studio-b', name: '另一工作室', role: 'owner', displayName: 'A' }]);
    const rendered = render(<CloudPanel layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
    openProjects(rendered.container);
    await screen.findByText('另一个云项目');
    expect(screen.queryByText('其他工作室的项目')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '另一工作室' }));
    expect(screen.queryByText('另一个云项目')).toBeNull();
    expect(screen.getByText('其他工作室的项目')).toBeTruthy();

  });
  it('waits for live source inputs before sending the new project request', async () => {
    let finishFlush!:()=>void;
    const unregister=registerSourceFlush(projectId,()=>new Promise<void>(resolve=>{finishFlush=resolve;}));
    const create=vi.spyOn(controller,'createProject').mockRejectedValue(new Error('测试停止于创建请求'));
    queue([]);
    queue([{id:studioId,name:'工作室',role:'owner',displayName:'A'}]);
    const rendered=render(<CloudPanel layout={backendSceneToLayout(scene,{projectId})} onLoadLayout={vi.fn()}/>);
    openProjects(rendered.container);
    await waitFor(()=>expect(screen.getByRole('button',{name:'新方案'}).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button',{name:'新方案'}));
    await waitFor(()=>expect(finishFlush).toBeTypeOf('function'));
    expect(create).not.toHaveBeenCalled();
    await act(async()=>{finishFlush();});
    expect(create).toHaveBeenCalledOnce();
    expect(await screen.findByText('测试停止于创建请求')).toBeTruthy();
    unregister();
  });
  it('keeps the local canvas and avoids duplicate creation when the cloud result is a read-only projection',async()=>{
    vi.spyOn(controller,'listProjects').mockResolvedValue([]);vi.spyOn(controller,'listStudios').mockResolvedValue([{id:studioId,name:'工作室',role:'owner',displayName:'A'}]);
    let finish!:(project:typeof other & {projection:{status:string;changed:boolean;requiresOriginalSceneForWrite:boolean}})=>void;
    const create=vi.spyOn(controller,'createProject').mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const current=backendSceneToLayout(scene,{projectId}),onLoad=vi.fn();const view=render(<CloudPanel layout={current} onLoadLayout={onLoad}/>);
    openProjects(view.container);await waitFor(()=>expect(screen.getByRole('button',{name:'新方案'}).hasAttribute('disabled')).toBe(false));
    const before=onLoad.mock.calls.length;fireEvent.click(screen.getByRole('button',{name:'新方案'}));
    await waitFor(()=>expect(create).toHaveBeenCalledOnce());
    expect(onLoad).toHaveBeenCalledTimes(before);
    await act(async()=>finish({...other,projection:{status:'read_only',changed:true,requiresOriginalSceneForWrite:true}}));
    expect(await screen.findByText(new RegExp(`云端项目已创建（编号 ${otherId}）.*未核验原始记录`.replace('（','\\（').replace('）','\\）')))).toBeTruthy();expect(onLoad).toHaveBeenCalledTimes(before);expect(create).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button',{name:'新方案'}));await waitFor(()=>expect(screen.getByText(/云端项目已创建.*目前仅供只读核对/)).toBeTruthy());
    expect(create).toHaveBeenCalledOnce();expect(onLoad).toHaveBeenCalledTimes(before);
  });
  it('never duplicates a projected project from a cached thumbnail as if it were complete',async()=>{
    vi.spyOn(controller,'listProjects').mockResolvedValue([other]);vi.spyOn(controller,'listStudios').mockResolvedValue([{id:studioId,name:'工作室',role:'owner',displayName:'A'}]);
    const peek=vi.spyOn(controller,'peekProject').mockResolvedValue({...other,projection:{status:'read_only',changed:true,requiresOriginalSceneForWrite:true}});
    const request=vi.spyOn(controller,'businessRequest');const onLoad=vi.fn();const view=render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene,{projectId})} onLoadLayout={onLoad}/>);
    openProjects(view.container);await screen.findByText(other.name);openProjectMenu(other.name);const before=onLoad.mock.calls.length;
    fireEvent.click(within(screen.getByRole('group',{name:`${other.name} 操作`})).getByRole('button',{name:'复制'}));expect(await screen.findByText(/普通视图省略了未核验的原始记录/)).toBeTruthy();
    expect(peek).toHaveBeenCalled();expect(request.mock.calls.some(([path,method])=>path==='/projects'&&method==='POST')).toBe(false);expect(onLoad).toHaveBeenCalledTimes(before);
  });
  it('only fetches a restricted original on explicit request and drops a late A → B → A response',async()=>{
    vi.spyOn(controller,'listProjects').mockResolvedValue([other]);vi.spyOn(controller,'listStudios').mockResolvedValue([{id:studioId,name:'工作室',role:'owner',displayName:'A'}]);
    vi.spyOn(controller,'peekProject').mockResolvedValue({...other,projection:{status:'read_only',changed:true,requiresOriginalSceneForWrite:true}});
    let finish!:(value:{scene:unknown;revision:number;originalSceneHash:string})=>void;
    const read=vi.spyOn(controller,'readOriginalScene').mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    const current=backendSceneToLayout(scene,{projectId}),store=createLayoutStore({layout:current,activeFloorIndex:0}),tracker=createActivitySessionTracker(store);tracker.start();
    const tree=()=> <CloudPanel controller={controller} layout={current} sessionToken={tracker.capture()} isSessionCurrent={tracker.isCurrent} onLoadLayout={vi.fn()}/>;
    const view=render(tree());openProjects(view.container);await screen.findByText(other.name);openProjectMenu(other.name);
    const menu=screen.getByRole('group',{name:`${other.name} 操作`});await waitFor(()=>expect(within(menu).getByRole('button',{name:'核对原始记录'})).toBeTruthy());
    fireEvent.click(within(menu).getByRole('button',{name:'核对原始记录'}));expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'授权读取并查看原文'}));await waitFor(()=>expect(finish).toBeTypeOf('function'));
    act(()=>{store.setState({layout:{...current,id:'another-activity'}});store.setState({layout:current});});
    await act(async()=>{finish({scene:{...scene,objects:[{...scene.objects[0],notes:'不应显示旧原文'}]},revision:2,originalSceneHash:'a'.repeat(64)});});
    view.rerender(tree());expect(screen.queryByLabelText('授权查看的原始记录')).toBeNull();tracker.stop();
  });
  it('shows the authorized original only on request and keeps submission disabled',async()=>{
    vi.spyOn(controller,'listProjects').mockResolvedValue([other]);vi.spyOn(controller,'listStudios').mockResolvedValue([{id:studioId,name:'工作室',role:'owner',displayName:'A'}]);
    vi.spyOn(controller,'peekProject').mockResolvedValue({...other,projection:{status:'read_only',changed:true,requiresOriginalSceneForWrite:true}});
    const read=vi.spyOn(controller,'readOriginalScene').mockResolvedValue({scene:{...scene,objects:[{id:'private-note',notes:'授权原始记录'}]},revision:2,originalSceneHash:'a'.repeat(64)});
    const current=backendSceneToLayout(scene,{projectId}),store=createLayoutStore({layout:current,activeFloorIndex:0}),tracker=createActivitySessionTracker(store);tracker.start();const onLoad=vi.fn();
    const view=render(<CloudPanel controller={controller} layout={current} sessionToken={tracker.capture()} isSessionCurrent={tracker.isCurrent} onLoadLayout={onLoad}/>);
    openProjects(view.container);await screen.findByText(other.name);openProjectMenu(other.name);
    const menu=screen.getByRole('group',{name:`${other.name} 操作`});await waitFor(()=>expect(within(menu).getByRole('button',{name:'核对原始记录'})).toBeTruthy());
    fireEvent.click(within(menu).getByRole('button',{name:'核对原始记录'}));expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'授权读取并查看原文'}));expect((await screen.findByLabelText('授权查看的原始记录')).textContent).toContain('授权原始记录');
    expect(screen.getByRole('button',{name:'下载原始记录'})).toBeTruthy();expect((screen.getByRole('button',{name:'确认提交修改'}) as HTMLButtonElement).disabled).toBe(true);
    expect(onLoad).not.toHaveBeenCalled();tracker.stop();
  });
  it('offers local position preview from the restricted project menu without saving or loading a scene',async()=>{
    vi.spyOn(controller,'listProjects').mockResolvedValue([other]);vi.spyOn(controller,'listStudios').mockResolvedValue([{id:studioId,name:'工作室',role:'owner',displayName:'A'}]);
    vi.spyOn(controller,'peekProject').mockResolvedValue({...other,projection:{status:'read_only',changed:true,requiresOriginalSceneForWrite:true}});
    const id='50000000-0000-4000-8000-000000000001',raw:Scene={...scene,objects:[{id,materialId:'chair',position:{x:2,z:3},rotation:0,size:{width:.5,depth:.5,height:.85},color:'#ffffff',locked:false,notes:'原始备注'}]};
    vi.spyOn(controller,'readOriginalScene').mockResolvedValue({scene:raw,revision:2,originalSceneHash:await sha256(canonical(raw))});
    const request=vi.spyOn(controller,'businessRequest');const current=backendSceneToLayout(scene,{projectId}),store=createLayoutStore({layout:current,activeFloorIndex:0}),tracker=createActivitySessionTracker(store);tracker.start();const onLoad=vi.fn();
    const view=render(<CloudPanel controller={controller} layout={current} sessionToken={tracker.capture()} isSessionCurrent={tracker.isCurrent} onLoadLayout={onLoad}/>);
    openProjects(view.container);await screen.findByText(other.name);openProjectMenu(other.name);
    const menu=screen.getByRole('group',{name:`${other.name} 操作`});await waitFor(()=>expect(within(menu).getByRole('button',{name:'核对原始记录'})).toBeTruthy());
    fireEvent.click(within(menu).getByRole('button',{name:'核对原始记录'}));fireEvent.click(screen.getByRole('button',{name:'授权读取并查看原文'}));await screen.findByLabelText('授权查看的原始记录');
    fireEvent.change(screen.getByLabelText('选择物件'),{target:{value:id}});fireEvent.change(screen.getByLabelText('横向位置（米）'),{target:{value:'4'}});
    fireEvent.click(screen.getByRole('button',{name:'预览位置差异'}));expect((await screen.findByRole('list',{name:'位置差异列表'})).textContent).toContain('横向：2 → 4');
    expect(onLoad).not.toHaveBeenCalled();expect(request.mock.calls.some(([,method])=>method==='POST'||method==='PUT')).toBe(false);
    expect((screen.getByRole('button',{name:'确认提交修改'}) as HTMLButtonElement).disabled).toBe(true);tracker.stop();
  });
  it('does not display a late original record after the signed-in account changes',async()=>{
    vi.spyOn(controller,'listProjects').mockResolvedValue([other]);vi.spyOn(controller,'listStudios').mockResolvedValue([{id:studioId,name:'工作室',role:'owner',displayName:'A'}]);
    vi.spyOn(controller,'peekProject').mockResolvedValue({...other,projection:{status:'read_only',changed:true,requiresOriginalSceneForWrite:true}});
    let finish!:(value:{scene:unknown;revision:number;originalSceneHash:string})=>void;vi.spyOn(controller,'readOriginalScene').mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    let snapshot=controller.getSnapshot();vi.spyOn(controller,'getSnapshot').mockImplementation(()=>snapshot);
    const current=backendSceneToLayout(scene,{projectId}),store=createLayoutStore({layout:current,activeFloorIndex:0}),tracker=createActivitySessionTracker(store);tracker.start();
    const tree=()=> <CloudPanel controller={controller} layout={current} sessionToken={tracker.capture()} isSessionCurrent={tracker.isCurrent} onLoadLayout={vi.fn()}/>;
    const view=render(tree());openProjects(view.container);await screen.findByText(other.name);openProjectMenu(other.name);
    const menu=screen.getByRole('group',{name:`${other.name} 操作`});await waitFor(()=>expect(within(menu).getByRole('button',{name:'核对原始记录'})).toBeTruthy());
    fireEvent.click(within(menu).getByRole('button',{name:'核对原始记录'}));fireEvent.click(screen.getByRole('button',{name:'授权读取并查看原文'}));
    await waitFor(()=>expect(finish).toBeTypeOf('function'));snapshot={...snapshot,user:{id:'other-user'}};
    await act(async()=>{finish({scene:{secret:'原账户原文'},revision:2,originalSceneHash:'a'.repeat(64)});});view.rerender(tree());
    expect(screen.queryByText(/原账户原文/)).toBeNull();expect(screen.queryByLabelText('授权查看的原始记录')).toBeNull();tracker.stop();
  });

  it('opens a linked project and takes its editing lease without a manual release', async () => {
    const sessionId = controller.getSnapshot().sessionId;
    queue({ sessionId, generation: 4, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() });
    await controller.acquireLease(projectId);
    // 列表/工作室用返回值固定，队列里只剩「交还 → 读项目 → 拿编辑权」三步，免得与挂载时机抢队列。
    vi.spyOn(controller, 'listProjects').mockResolvedValue([original, other] as never);
    vi.spyOn(controller, 'listStudios').mockResolvedValue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }] as never);
    window.history.replaceState(null, '', `/editor/?project=${otherId}`);
    queue({}); // 交还旧项目的编辑权
    queue(other); // 读目标项目
    queue({ projectId: otherId, sessionId, generation: 5, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() }); // 顺手拿新项目编辑权
    const onLoadLayout = vi.fn();
    const notices = watchNotices();
    render(<CloudPanel layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={onLoadLayout} />);
    await notices.next(/已打开项目/);
    notices.stop();
    expect(onLoadLayout).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().project?.id).toBe(otherId);
    expect(controller.getSnapshot().writeBlocked).toBe(false);
    expect(document.querySelector('dialog.sc-account-dialog')?.hasAttribute('open')).toBe(false);
  });
  it('keeps the matching unsaved canvas when returning through an editor project link', async () => {
    const sessionId = controller.getSnapshot().sessionId;
    queue({ sessionId, generation: 4, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() });
    await controller.acquireLease(projectId);
    const draft = { ...scene, lighting: 'warm' as const };
    controller.setDraft(draft);
    window.history.replaceState(null, '', `/editor/?project=${projectId}`);
    queue([original]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    const onLoadLayout = vi.fn();
    const notices = watchNotices();
    render(<CloudPanel layout={backendSceneToLayout(draft, { projectId, name: original.name })} onLoadLayout={onLoadLayout} />);
    await notices.next(/已保留这个项目的本地未保存改动/);
    notices.stop();
    expect(document.querySelector('dialog.sc-account-dialog')?.hasAttribute('open')).toBe(false);
    expect(onLoadLayout).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ draft, dirty: true, writeBlocked: false });
  });

  it.each(['house-carnival', 'default-outdoor'])('keeps a local unpublished draft (%s) off the deleted-project alerts', async (localId) => {
    window.history.replaceState(null, '', `/editor/?project=${localId}&mode=outdoor`);
    const local = backendSceneToLayout(scene, { projectId: localId, name: '浙音第六届生涯嘉年华（试画）' });
    const getProject = vi.spyOn(controller, 'getProject');
    const opened = getProject.mock.calls.length;
    mockFetch.mockResolvedValueOnce(errorBody('PROJECT_NOT_FOUND', 404));
    await controller.businessRequest(`/projects/${otherId}`).catch(() => undefined);
    expect(controller.getSnapshot().error?.code).toBe('PROJECT_NOT_FOUND');
    vi.spyOn(controller, 'listProjects').mockResolvedValue([other] as never);
    vi.spyOn(controller, 'listStudios').mockResolvedValue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }] as never);
    vi.spyOn(controller, 'peekProject').mockResolvedValue(other as never);
    const seen: string[] = [];
    const stop = subscribeNotices(notice => seen.push(notice.message));
    const view = render(<CloudPanel controller={controller} layout={local} onLoadLayout={vi.fn()} />);
    openProjects(view.container);
    expect(await screen.findByText('本机 · 未上传')).toBeTruthy();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    expect(screen.queryByText('项目链接无效。')).toBeNull();
    expect(screen.queryByText('项目已不存在或已被删除，当前画布仍是本机草稿，可继续编辑。')).toBeNull();
    expect(screen.queryByText(/链接中的项目已不存在或已被删除/)).toBeNull();
    fireEvent.click(within(screen.getByRole('navigation', { name: '账户分区' })).getByRole('button', { name: '团队' }));
    expect(await screen.findByRole('region', { name: '团队成员' })).toBeTruthy();
    expect(screen.queryByText('项目链接无效。')).toBeNull();
    expect(screen.queryByText('项目已不存在或已被删除，当前画布仍是本机草稿，可继续编辑。')).toBeNull();
    expect(getProject.mock.calls.length).toBe(opened);
    expect(seen.some(message => message.includes('项目链接无效') || message.includes('已被删除'))).toBe(false);
    stop();
  });

  it('still says a real cloud project is missing when that project was opened and is gone', async () => {
    const local = backendSceneToLayout(scene, { projectId: 'house-carnival', name: '本机草稿' });
    vi.spyOn(controller, 'listProjects').mockResolvedValue([other] as never);
    vi.spyOn(controller, 'listStudios').mockResolvedValue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }] as never);
    vi.spyOn(controller, 'peekProject').mockResolvedValue(other as never);
    vi.spyOn(controller, 'getProject').mockRejectedValue(Object.assign(new Error('PROJECT_NOT_FOUND'), { code: 'PROJECT_NOT_FOUND' }));
    const view = render(<CloudPanel controller={controller} layout={local} onLoadLayout={vi.fn()} />);
    openProjects(view.container);
    await screen.findByText(other.name);
    enterListedProject();
    expect(await screen.findByText('项目已不存在或已被删除，当前画布仍是本机草稿，可继续编辑。')).toBeTruthy();
  });

  it('still rejects a project link that is neither local nor a cloud id', async () => {
    window.history.replaceState(null, '', '/editor/?project=not-a-project');
    queue([original]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    const notices = watchNotices();
    render(<CloudPanel layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    const notice = await notices.next(/项目链接无效/);
    notices.stop();
    expect(notice.message).toBe('项目链接无效。');
  });

  it('skips cloud binding for a classic-case (replica-) deep link without an invalid-link notice', async () => {
    // 经典案例在本机是合法项目（space-panel 用 replica- 伪 id 占住 ?project=），
    // 深链到这里只跳过云端绑定：不报「项目链接无效」，也不发任何打开项目的请求。
    window.history.replaceState(null, '', '/editor/?project=replica-banbury-town-council-coronation-events&mode=outdoor');
    queue([original]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    const getProject = vi.spyOn(controller, 'getProject');
    const onLoadLayout = vi.fn();
    const seen: string[] = [];
    const stop = subscribeNotices(notice => seen.push(notice.message));
    render(<CloudPanel layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={onLoadLayout} />);
    await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(4));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    stop();
    expect(seen.some(message => message.includes('项目链接无效'))).toBe(false);
    expect(getProject).not.toHaveBeenCalled();
    expect(onLoadLayout).not.toHaveBeenCalled();
  });

  it.each([
    'house-9f0d18c5-d595-481c-9245-4d4dba223419',
    'default-outdoor',
  ])('keeps a local unpublished draft (%s) out of cloud open', async (localId) => {
    window.history.replaceState(null, '', `/editor/?project=${localId}&mode=outdoor`);
    queue([original]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    const getProject = vi.spyOn(controller, 'getProject');
    const onLoadLayout = vi.fn();
    const seen: string[] = [];
    const stop = subscribeNotices(notice => seen.push(notice.message));
    render(<CloudPanel layout={backendSceneToLayout(scene, { projectId: localId, name: '浙音第六届生涯嘉年华（试画）' })} onLoadLayout={onLoadLayout} />);
    await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(4));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    stop();
    expect(seen.some(message => message.includes('项目链接无效') || message.includes('已被删除'))).toBe(false);
    expect(getProject).not.toHaveBeenCalled();
    expect(onLoadLayout).not.toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get('project')).toBe(localId);
  });

  it('reauthorizes restored private models without replacing unsaved placements', async () => {
    const assetId = '30000000-0000-4000-8000-000000000001';
    const draft: Scene = { ...scene, lighting: 'warm', objects: [{ id: '40000000-0000-4000-8000-000000000001', materialId: 'asset', assetId, position: { x: 2, z: 3 }, size: { width: 1, depth: 1, height: 1 }, rotation: 0, color: '#ffffff', locked: false, notes: '本地备注', noteSource: 'user' as const }] };
    window.history.replaceState(null, '', `/editor/?project=${projectId}`);
    queue([original]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    queue(original); queue({ id: assetId, format: 'glb', name: '道具', url: 'https://storage.example/fresh.glb', expiresIn: 300 });
    const onLoadLayout = vi.fn();
    const notices = watchNotices();
    render(<CloudPanel layout={backendSceneToLayout(draft, { projectId, name: original.name, assetUrls: { [assetId]: 'https://storage.example/expired.glb' } })} onLoadLayout={onLoadLayout} />);
    await notices.next(/已保留这个项目的本地未保存改动/);
    notices.stop();
    expect(document.querySelector('dialog.sc-account-dialog')?.hasAttribute('open')).toBe(false);
    expect(ensureGlbAsset).toHaveBeenCalledWith(assetId, 'https://storage.example/fresh.glb');
    expect(onLoadLayout).not.toHaveBeenCalled();
    expect(controller.getSnapshot().draft).toEqual(draft);
    expect(controller.getSnapshot().dirty).toBe(true);
  });

  it('updates the editor URL after opening another project', async () => {
    queue([other]); queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    queue(other); // peek preview
    const onLoadLayout = vi.fn();
    const rendered = render(<CloudPanel layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={onLoadLayout} />);
    openProjects(rendered.container);
    await waitFor(() => expect(screen.getByRole('button', { name: /^打开 / })).toBeTruthy());
    queue(other);
    queue({ sessionId: controller.getSnapshot().sessionId, generation: 4, revision: 2, scene: other.scene ?? scene, expiresAt: new Date(Date.now() + 90_000).toISOString() });
    enterListedProject();
    await waitFor(() => expect(onLoadLayout).toHaveBeenCalled());
    expect(new URLSearchParams(window.location.search).get('project')).toBe(otherId);
  });


  it('creates another team from the account rail and switches to it', async () => {
    const newStudioId = '70000000-0000-4000-8000-000000000001';
    vi.spyOn(controller, 'listProjects').mockResolvedValue([original] as never);
    vi.spyOn(controller, 'peekProject').mockResolvedValue(other as never);
    const listStudios = vi.spyOn(controller, 'listStudios').mockResolvedValue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }] as never);
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    openAccount();
    fireEvent.click(await screen.findByRole('button', { name: /新建团队/ }));
    fireEvent.change(screen.getByLabelText('新团队名称'), { target: { value: '第二团队' } });
    listStudios.mockResolvedValue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }, { id: newStudioId, name: '第二团队', role: 'owner', displayName: '第二团队' }] as never);
    queue({ id: newStudioId, name: '第二团队', displayName: '第二团队', role: 'owner' });
    // 表单只有一个输入框：回车即建，不再另放「创建」钮。
    fireEvent.submit(screen.getByRole('form', { name: '新建团队' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '第二团队' }).getAttribute('aria-pressed')).toBe('true'));
    const post = mockFetch.mock.calls.find(call => call[1]?.method === 'POST' && String(call[1]?.body).includes('第二团队'));
    expect(post).toBeTruthy();
    expect(JSON.parse(String(post![1]!.body))).toMatchObject({ name: '第二团队', displayName: '第二团队' });
  });

  it('deletes the current team from the team section danger zone and falls back to the remaining one', async () => {
    const secondStudioId = '20000000-0000-4000-8000-000000000002';
    let studiosNow = [
      { id: studioId, name: '工作室', role: 'owner', displayName: 'A' },
      { id: secondStudioId, name: '第二团队', role: 'owner', displayName: 'B' },
    ];
    vi.spyOn(controller, 'listProjects').mockResolvedValue([original] as never);
    vi.spyOn(controller, 'peekProject').mockResolvedValue(other as never);
    vi.spyOn(controller, 'listStudios').mockImplementation(async () => studiosNow as never);
    // 团队分区的取数顺序在父子 effect 间有竞态，队列式 stub 对顺序敏感；这里按地址路由，顺序无关。
    mockFetch.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'DELETE' && url.includes('/studios/')) return json({ removed: true });
      if (/\/studios\/[^/]+\/settings/.test(url)) return json({});
      if (/\/studios\/[^/]+\/members/.test(url)) return json([{ userId: 'user-a', role: 'owner', displayName: 'A' }]);
      return json({});
    });
    const notices = watchNotices();
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    openAccount();
    fireEvent.click(within(screen.getByRole('navigation', { name: '账户分区' })).getByRole('button', { name: '团队' }));
    const button = await screen.findByRole('button', { name: '删除团队工作室' });
    // 服务端删掉后，下一次 listStudios 就不该再返回它（测试里手动摹一份真实后端的收敛）。
    studiosNow = [studiosNow[1]];
    fireEvent.click(button);
    // 删除结果走面板内的 only 提示（不往画布发 notice），所以看面板文案。
    await screen.findByText('团队「工作室」已删除。');
    expect(screen.queryByRole('button', { name: '工作室' })).toBeNull();
    expect(screen.getByRole('button', { name: '第二团队' }).getAttribute('aria-pressed')).toBe('true');
    notices.stop();
  });

  it('keeps a non-empty team and explains why it cannot be deleted', async () => {
    vi.spyOn(controller, 'listProjects').mockResolvedValue([original] as never);
    vi.spyOn(controller, 'peekProject').mockResolvedValue(other as never);
    vi.spyOn(controller, 'listStudios').mockResolvedValue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }] as never);
    mockFetch.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'DELETE' && url.includes('/studios/')) return errorBody('STUDIO_NOT_EMPTY');
      if (/\/studios\/[^/]+\/settings/.test(url)) return json({});
      if (/\/studios\/[^/]+\/members/.test(url)) return json([{ userId: 'user-a', role: 'owner', displayName: 'A' }]);
      return json({});
    });
    const notices = watchNotices();
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    openAccount();
    fireEvent.click(within(screen.getByRole('navigation', { name: '账户分区' })).getByRole('button', { name: '团队' }));
    fireEvent.click(await screen.findByRole('button', { name: '删除团队工作室' }));
    await screen.findByText('工作室中仍有项目，请先处理其中的项目后再删除。');
    expect(screen.getByRole('button', { name: '工作室' })).toBeTruthy();
    notices.stop();
  });

  it('renames the current team from the team section header and refreshes both places', async () => {
    vi.spyOn(controller, 'listProjects').mockResolvedValue([original] as never);
    vi.spyOn(controller, 'peekProject').mockResolvedValue(other as never);
    // 改名成功后面板会经 notifyTeamChanged 重拉名单：spy 必须跟真实后端一样返回新名。
    let studiosNow = [{ id: studioId, name: '工作室', role: 'owner' as const, displayName: 'A' }];
    vi.spyOn(controller, 'listStudios').mockImplementation(async () => studiosNow as never);
    mockFetch.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PATCH' && url.includes('/studios/')) {
        const next = JSON.parse(String(init?.body)).name as string;
        studiosNow = [{ id: studioId, name: next, role: 'owner', displayName: 'A' }];
        return json({ id: studioId, name: next, role: 'owner', displayName: 'A' });
      }
      if (/\/studios\/[^/]+\/settings/.test(url)) return json({});
      if (/\/studios\/[^/]+\/members/.test(url)) return json([{ userId: 'user-a', role: 'owner', displayName: 'A' }]);
      return json({});
    });
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    openAccount();
    fireEvent.click(within(screen.getByRole('navigation', { name: '账户分区' })).getByRole('button', { name: '团队' }));
    fireEvent.click(await screen.findByRole('button', { name: '重命名团队工作室' }));
    const input = screen.getByLabelText('团队新名称') as HTMLInputElement;
    expect(input.value).toBe('工作室');
    fireEvent.change(input, { target: { value: '  幕景工作室  ' } });
    // 只有一个输入框：回车即提交，不另放确认钮。
    fireEvent.submit(input.closest('form')!);
    // onStudioRenamed 回填同一份 studios：侧栏按钮与面板头同时换名。
    expect(await screen.findByRole('button', { name: '重命名团队幕景工作室' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '幕景工作室' }).getAttribute('aria-pressed')).toBe('true');
    const patch = mockFetch.mock.calls.find(call => call[1]?.method === 'PATCH' && String(call[1]?.body).includes('幕景工作室'));
    expect(patch).toBeTruthy();
    // 前后空白在客户端先 trim，提交给服务端的只有名字本体。
    expect(JSON.parse(String(patch![1]!.body))).toEqual({ name: '幕景工作室' });
    expect(screen.getByText('团队名已更新。')).toBeTruthy();
    expect(screen.getByTitle('当前团队').textContent).toBe('幕景工作室');
  });

  it('never labels a local-only layout as saved to the cloud', async () => {
    queue([other]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    queue(other); // 卡片预览
    const layout = { ...backendSceneToLayout(scene), floorPlanImage: 'data:image/png;base64,AA==' };
    render(<CloudPanel layout={layout} onLoadLayout={vi.fn()} />);
    openAccount();
    expect(await screen.findByText('当前 · 本机')).toBeTruthy();
    expect(screen.queryByText(/已保存/)).toBeNull();
    await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(4));
    expect(controller.getSnapshot().draft).not.toEqual(layout);
  });
  it.each((['open', 'acquire', 'create'] as const).flatMap(action => (['geometry', 'activity', 'nested activity'] as const).map(change => ({action,change}))))('preserves $change edits made while the $action request is pending', async ({action,change}) => {
    const initialLayout = backendSceneToLayout(scene, { projectId, name: original.name });
    const onLoadLayout = vi.fn();
    queue([other]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    queue(other); // peek
    const rendered = render(<CloudPanel layout={initialLayout} onLoadLayout={onLoadLayout} />);
    openProjects(rendered.container);
    await waitFor(() => expect(screen.getByRole('button', { name: /^打开 / }).hasAttribute('disabled')).toBe(false));

    let finish!: (response: Response) => void;
    mockFetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    if (action === 'open') enterListedProject();
    else if (action === 'acquire') enterCurrentProject();
    else fireEvent.click(screen.getByRole('button', { name: '新方案' }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));

    // The dialog can be closed while busy, so edits on the canvas must remain safe.
    fireEvent.click(screen.getByRole('button', { name: '关闭账户面板' }));
    const changedLayout = change==='geometry' ? { ...initialLayout, width: 13 } : change==='activity' ? { ...initialLayout, eventOperations:{schemaVersion:1 as const,dataKind:'unspecified' as const,tasks:[]} } : {...initialLayout,designBook:{activeId:'parent',variants:[{id:'parent',name:'方案',layout:{...initialLayout,designBook:{activeId:'leaf',variants:[{id:'leaf',name:'活动',layout:{...initialLayout,eventOperations:{schemaVersion:1 as const,dataKind:'unspecified' as const,tasks:[]}}}]}}}]}};
    rendered.rerender(<CloudPanel layout={changedLayout} onLoadLayout={onLoadLayout} />);
    const sessionId = controller.getSnapshot().sessionId;
    if (action === 'acquire') {
      queue({ sessionId, generation: 4, revision: 2, expiresAt: new Date().toISOString() });
    }
    await act(async () => {
      finish(json(action === 'acquire'
        ? { sessionId, generation: 4, revision: 2, scene, expiresAt: new Date(Date.now() + 90_000).toISOString() }
        : other));
    });
    await waitFor(() => expect(screen.getByText(change==='geometry' ? /加载期间画布有新改动/ : LOCAL_HANDOFF_CLOUD_MESSAGE)).toBeTruthy());
    expect(onLoadLayout).not.toHaveBeenCalled();
    expect(controller.getSnapshot().writeBlocked).toBe(true);
    openProjects(rendered.container);
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull();
    expect(screen.queryByText(/已载入最新版本并获得编辑权|已打开云端方案|新项目已保存/)).toBeNull();
    if (action === 'acquire') {
      const lastRequest = mockFetch.mock.calls.at(-1)!;
      expect(String(lastRequest[0])).toContain(`/projects/${projectId}/lease/release`);
    }
  });
});


it('logs in inside the same account dialog and keeps the workspace behind it', async () => {
  queue({ access_token: 'login-access', refresh_token: 'login-refresh', expires_in: 3600, user: { id: 'login-user', email: 'login@example.com' } });
  queue([]);
  queue([]);
  const anonymous = new BackendSession(getBackendConfig({ url: 'https://example.supabase.co', anonKey: 'sb_publishable_test' }));
  render(<CloudPanel controller={anonymous} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
  openAvatarMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: '团队' }));
  expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(true);
  expect(screen.getByRole('heading', { name: '欢迎回来' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '登录' })).toBeNull();
  expect(push).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'login@example.com' } });
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'a-long-password' } });
  fireEvent.click(screen.getByRole('button', { name: '登录并进入工作台' }));
  await waitFor(() => expect(anonymous.getSnapshot().user?.email).toBe('login@example.com'));
  // 登录成功后浮窗就地变账户中心，不跳整页。
  expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(true);
  expect(screen.queryByLabelText('密码')).toBeNull();
  expect(push).not.toHaveBeenCalled();
  anonymous.dispose();
});

it('opens the login card when the workspace URL asks for login', () => {
  window.history.replaceState(null, '', '/?login=1');
  const anonymous = new BackendSession(getBackendConfig({ url: 'https://example.supabase.co', anonKey: 'sb_publishable_test' }));
  render(<CloudPanel controller={anonymous} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
  expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(true);
  expect(screen.getByRole('heading', { name: '欢迎回来' })).toBeTruthy();
  anonymous.dispose();
});

it('follows a safe next destination after signing in from the modal', async () => {
  window.history.replaceState(null, '', '/?login=1&next=%2Fprojects%3Fview%3Drecent%23saved');
  queue({ access_token: 'next-access', refresh_token: 'next-refresh', expires_in: 3600, user: { id: 'next-user', email: 'next@example.com' } });
  queue([]);
  queue([]);
  const anonymous = new BackendSession(getBackendConfig({ url: 'https://example.supabase.co', anonKey: 'sb_publishable_test' }));
  render(<CloudPanel controller={anonymous} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'next@example.com' } });
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'a-long-password' } });
  fireEvent.click(screen.getByRole('button', { name: '登录并进入工作台' }));
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/projects?view=recent#saved'));
  expect(push).not.toHaveBeenCalled();
  anonymous.dispose();
});

it('closes the account dialog when signing out', async () => {
  queue([]);
  queue([]);
  const rendered = render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
  openProjects(rendered.container);
  expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(true);
  // 打开账户面板会连着读「接口 + 成员 + 私信邮件提醒」，这里只要求那批读请求已落地；
  // 不按次数钉死，否则每加一条个人偏好都会让「退出登录关窗」这条判断误报。
  await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(4));
  queue({});
  openAvatarMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: '退出登录' }));
  await waitFor(() => expect(controller.getSnapshot().user).toBeNull());
  expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(false);
});

it('turns the direct-message mail reminder off from the account header', async () => {
  // 按地址路由，不吃队列：偏好读写和项目/成员列表各自拿自己的回包。
  mockFetch.mockImplementation(async input => {
    const url = String(input);
    if (url.includes('/message-mail-preference')) return json({ enabled: true });
    return json([]);
  });
  const rendered = render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
  openProjects(rendered.container);
  const toggle = await screen.findByRole('button', { name: '开' });
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  mockFetch.mockImplementation(async input => {
    const url = String(input);
    if (url.includes('/message-mail-preference')) return json({ enabled: false });
    return json([]);
  });
  fireEvent.click(toggle);
  await waitFor(() => expect(screen.getByRole('button', { name: '关' }).getAttribute('aria-pressed')).toBe('false'));
});

it('filters projects by name and studio and clears an empty search', async () => {
  const secondStudio = '20000000-0000-4000-8000-000000000002';
  queue([original, { ...other, studio_id: secondStudio }]);
  queue([{ id: studioId, name: '一号工作室', role: 'owner', displayName: 'A' }, { id: secondStudio, name: '二号工作室', role: 'editor', displayName: 'A' }]);
  render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
  openAccount();
  // 当前工作室里只有已打开的「原云项目」：卡片是当前态，没有「打开」入口。
  await waitFor(() => expect(screen.getByRole('button', { name: /^当前项目 / })).toBeTruthy());
  expect(screen.queryByRole('button', { name: /^打开 / })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '二号工作室' }));
  expect(screen.getAllByRole('button', { name: /^打开 / })).toHaveLength(1);
  expect(screen.getByText('另一个云项目')).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索项目' }), { target: { value: '不存在' } });
  expect(screen.queryByRole('button', { name: /^打开 / })).toBeNull();
  expect(screen.getByText('没有匹配的项目')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  expect(screen.getAllByRole('button', { name: /^打开 / })).toHaveLength(1);
});

it('returns to the project list when a sidebar team is clicked from 物料', async () => {
  const secondStudio = '20000000-0000-4000-8000-000000000002';
  queue([original, { ...other, studio_id: secondStudio }]);
  queue([{ id: studioId, name: '一号工作室', role: 'owner', displayName: 'A' }, { id: secondStudio, name: '二号工作室', role: 'editor', displayName: 'A' }]);
  render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
  openAccount('物料');
  expect(screen.getByRole('button', { name: '所有方案' })).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: '二号工作室' }));
  expect(screen.queryByRole('region', { name: '账户物料' })).toBeNull();
  expect(await screen.findByText('另一个云项目')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '团队与权限' })).toBeNull();
});

it('shows a local draft on 所有方案 before any login', () => {
  const signedOut = new BackendSession(getBackendConfig({ url: 'https://example.supabase.co', anonKey: 'sb_publishable_test' }));
  const layout = backendSceneToLayout(scene, { projectId: 'house-weekend', name: '旧示例活动' });
  render(<CloudPanel controller={signedOut} layout={layout} onLoadLayout={vi.fn()} />);
  openProjects();
  expect(screen.getByText('本机 · 未上传')).toBeTruthy();
  expect(screen.getByText('旧示例活动')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '欢迎回来' })).toBeNull();
  expect(screen.queryByRole('button', { name: '访客进入' })).toBeNull();
  expect(screen.queryByText('已登录。')).toBeNull();
  signedOut.dispose();
});

it('does not call a guest session 已登录', async () => {
  const guestUser = { id: 'guest-a', aud: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: '2026-11-30T00:00:00.000Z' };
  mockFetch.mockImplementation(async input => {
    const url = String(input);
    if (url.includes('/auth/v1/')) {
      return json({
        access_token: 'guest-access',
        refresh_token: 'guest-refresh',
        expires_in: 3600,
        token_type: 'bearer',
        user: guestUser,
      });
    }
    return json([]);
  });
  const guest = new BackendSession(getBackendConfig({ url: 'https://example.supabase.co', anonKey: 'sb_publishable_test' }));
  const layout = backendSceneToLayout(scene, { projectId: 'house-weekend', name: '旧示例活动' });
  render(<CloudPanel controller={guest} layout={layout} onLoadLayout={vi.fn()}
    preferences={{ lengthUnit: 'm', showMeasurements: true }}
    onPreferenceChange={vi.fn()} />);
  openAvatarMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: '团队' }));
  fireEvent.click(screen.getByRole('button', { name: '访客进入' }));
  await waitFor(() => expect(guest.getSnapshot().user).toMatchObject({ id: 'guest-a', is_anonymous: true }));
  expect(screen.queryByText('已登录。')).toBeNull();
  fireEvent.click(within(screen.getByRole('navigation', { name: '账户分区' })).getByRole('button', { name: '设置' }));
  expect(screen.getByText('未登录：只存在这台设备。')).toBeTruthy();
  fireEvent.click(within(screen.getByRole('navigation', { name: '账户分区' })).getByRole('button', { name: '团队' }));
  expect(screen.getByText('登录后可读写。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '邀请' })).toBeNull();
  expect(screen.queryByText('已登录。')).toBeNull();
  guest.dispose();
});

it('shows the login card instead of fake demo people when signed out', () => {
  const offline = new BackendSession(getBackendConfig({ url: '', anonKey: '' }));
  const load = vi.fn();
  const props = { controller: offline, layout: backendSceneToLayout(scene), onLoadLayout: load };
  const view = render(<CloudPanel {...props} />);
  view.rerender(<CloudPanel {...props} openRequest={{ serial: 1, section: 'team' }} />);
  expect(screen.getByRole('heading', { name: '欢迎回来' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '访客进入' })).toBeTruthy();
  ['林雨舟', '许知夏', '陈知远'].forEach(name => expect(screen.queryByText(name)).toBeNull());
  expect(screen.queryByRole('region', { name: '权限演示空间' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: '预览角色' })).toBeNull();
  expect(load).not.toHaveBeenCalled();
  expect(offline.getSnapshot().user).toBeNull();
  offline.dispose();
});

it('reports a failed project list without claiming the account is empty and allows retry', async () => {
  const list = vi.spyOn(controller, 'listProjects').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([other]);
  vi.spyOn(controller, 'listStudios').mockResolvedValue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
  render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
  openAccount();
  expect(await screen.findByText('项目加载失败，请点击刷新重试。')).toBeTruthy();
  expect(screen.queryByText('这个工作室还没有项目')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  expect(await screen.findByText('另一个云项目')).toBeTruthy();
  expect(list).toHaveBeenCalledTimes(2);
});

describe('CloudPanel source protection before leaving the workspace', () => {
  const message = '演练约定有未保存修改，请先保存或放弃修改。';
  const signOutControl = () => {
    openAvatarMenu();
    return screen.getByRole('menuitem', { name: '退出登录' });
  };

  it('keeps the dialog and live draft when 退出登录 cannot flush, then proceeds once after saving', async () => {
    const scope = 'house-navigation-draft';
    const flush = vi.fn();
    function Draft(): JSX.Element {
      const [value, setValue] = useState('');
      const [saved, setSaved] = useState('');
      useEffect(() => registerSourceFlush(scope, async () => {
        flush();
        if (value !== saved) throw new Error(message);
      }), [value, saved]);
      return <><input aria-label="演练约定名称" value={value} onChange={event => setValue(event.target.value)}/><button type="button" onClick={() => setSaved(value)}>保存演练输入</button></>;
    }
    const signOut = vi.spyOn(controller, 'signOut');
    queue([]); queue([]);
    const view = render(<><Draft/><CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId: scope })} onLoadLayout={vi.fn()}/></>);
    try {
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(4));
      fireEvent.change(screen.getByRole('textbox', { name: '演练约定名称' }), { target: { value: '演练：保留这份约定输入' } });
      openAccount();
      expect(fireEvent.click(signOutControl())).toBe(true);
      expect(await screen.findByText(message)).toBeTruthy();
      expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(true);
      expect((screen.getByRole('textbox', { name: '演练约定名称' }) as HTMLInputElement).value).toBe('演练：保留这份约定输入');
      expect(push).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
      expect(flush).toHaveBeenCalledOnce();
      fireEvent.click(screen.getByRole('button', { name: '保存演练输入' }));
      queue({});
      const control = signOutControl();
      fireEvent.click(control); fireEvent.click(control);
      await waitFor(() => expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(false));
      expect(flush).toHaveBeenCalledTimes(2);
      expect((screen.getByRole('textbox', { name: '演练约定名称' }) as HTMLInputElement).value).toBe('演练：保留这份约定输入');
      expect(signOut).toHaveBeenCalledOnce();
      expect(push).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled();
    } finally { view.unmount(); }
  });

  it('waits for the actual 退出登录 flush and ignores repeated clicks', async () => {
    const scope = 'house-navigation-pending';
    let finish!: () => void;
    const flush = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const unregister = registerSourceFlush(scope, flush);
    const signOut = vi.spyOn(controller, 'signOut');
    queue([]); queue([]);
    const view = render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId: scope })} onLoadLayout={vi.fn()}/>);
    try {
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(4));
      openAccount();
      const control = signOutControl();
      fireEvent.click(control); fireEvent.click(control);
      await waitFor(() => expect(flush).toHaveBeenCalledOnce());
      expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(true);
      expect(control.hasAttribute('disabled')).toBe(true);
      expect(push).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled(); expect(signOut).not.toHaveBeenCalled();
      queue({});
      await act(async () => { finish(); });
      await waitFor(() => expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(false));
      expect(flush).toHaveBeenCalledOnce();
      expect(signOut).toHaveBeenCalledOnce();
      expect(push).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled();
    } finally { unregister(); view.unmount(); }
  });
});

it('closes the login dialog from the backdrop and leaves clicks inside the card alone', () => {
  const offline = new BackendSession(getBackendConfig({ url: '', anonKey: '' }));
  const props = { controller: offline, layout: backendSceneToLayout(scene), onLoadLayout: vi.fn() };
  const view = render(<CloudPanel {...props} />);
  view.rerender(<CloudPanel {...props} openRequest={{ serial: 1, section: 'team' }} />);
  const dialog = document.querySelector('dialog') as HTMLDialogElement;
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
    x: 80, y: 40, top: 40, left: 80, bottom: 640, right: 1120, width: 1040, height: 600, toJSON() { return {}; },
  });
  fireEvent.click(screen.getByRole('heading', { name: '欢迎回来' }), { clientX: 240, clientY: 160 });
  expect(dialog.hasAttribute('open')).toBe(true);
  fireEvent.click(dialog, { clientX: 400, clientY: 200 });
  expect(dialog.hasAttribute('open')).toBe(true);
  fireEvent.click(dialog, { clientX: 12, clientY: 12 });
  expect(dialog.hasAttribute('open')).toBe(false);
  offline.dispose();
});

it('keeps account-panel keys away from canvas shortcuts while preserving native dialog defaults', () => {
  const offline = new BackendSession(getBackendConfig({ url: '', anonKey: '' }));
  render(<CloudPanel controller={offline} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
  openAccount();
  const canvasShortcut = vi.fn();
  window.addEventListener('keydown', canvasShortcut);
  const close = screen.getByRole('button', { name: '关闭账户面板' });
  expect(fireEvent.keyDown(close, { key: 'Escape' })).toBe(true);
  fireEvent.keyDown(close, { key: 'Delete' });
  fireEvent.keyDown(close, { key: 'z', ctrlKey: true });
  window.removeEventListener('keydown', canvasShortcut);
  expect(canvasShortcut).not.toHaveBeenCalled();
  offline.dispose();
});

it('keeps local activity controls available for a scene connection and does not offer whole-project publishing',async()=>{
  const localId='house-scene-connection',local=backendSceneToLayout(scene,{projectId:localId,name:'活动'});
  const state={...controller.getSnapshot(),geometryBinding:{version:1 as const,localActivityId:localId,cloudProjectId:projectId,userId:'user-a',apiUrl:controller.config.apiUrl}};
  vi.spyOn(controller,'getSnapshot').mockReturnValue(state);
  vi.spyOn(controller,'isGeometryBound').mockImplementation(id=>id===localId);
  vi.spyOn(controller,'listProjects').mockResolvedValue([original]);vi.spyOn(controller,'listStudios').mockResolvedValue([{id:studioId,name:'Test studio',role:'owner',displayName:'A'}]);
  const disconnect=vi.spyOn(controller,'disconnectGeometryWorkbench').mockResolvedValue(undefined);
  render(<CloudPanel controller={controller} layout={local} onLoadLayout={vi.fn()}/>);
  openAccount();
  expect(await screen.findByRole('region',{name:'当前活动的场景连接'})).toBeTruthy();
  expect(screen.queryByText('这个工作室还没有项目')).toBeNull();
  expect(screen.queryByText('这里还没有方案')).toBeNull();
  expect(screen.queryByRole('button',{name:'保存'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'断开场景服务'}));await waitFor(()=>expect(disconnect).toHaveBeenCalledOnce());
  expect(local.id).toBe(localId);
});

it('puts local draft actions in the card menu and keeps the basemap note muted', async () => {
  queue([]);
  queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
  const layout = { ...backendSceneToLayout(scene), floorPlanImage: 'data:image/png;base64,abc' };
  render(<CloudPanel controller={controller} layout={layout} onLoadLayout={vi.fn()} />);
  openAccount();
  const note = await screen.findByText(/底图只保留在本机/);
  expect(note.className).toContain('sc-account-footnote');
  expect(note.className).not.toContain('sc-cloud-message');
  expect(screen.queryByText('ROUTE_NOT_FOUND')).toBeNull();
  expect(document.querySelector('.sc-file-draft-save')).toBeNull();
  const save = screen.getByRole('button', { name: '存为方案' });
  const discard = screen.getByRole('button', { name: '删除活动' });
  expect(save.closest('.sc-file-more-menu')).toBeTruthy();
  expect(discard.closest('.sc-file-more-menu')).toBeTruthy();
  const menu = save.closest('details');
  fireEvent.click(menu?.querySelector('summary') as HTMLElement);
  expect(menu?.open).toBe(true);
});

describe('CloudPanel preferences section', () => {
  it('shows the active unit and measurement switch, forwarding changes', () => {
    const onPreferenceChange = vi.fn();
    const initial = backendSceneToLayout(scene, { projectId, name: original.name });
    render(<CloudPanel controller={controller} layout={initial} onLoadLayout={vi.fn()}
      preferences={{ lengthUnit: 'ft', showMeasurements: false }}
      onPreferenceChange={onPreferenceChange}
      onPlanSettingsChange={vi.fn()} />);
    openAvatarMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }));
    expect(screen.getByRole('dialog', { name: '个人' })).toBeTruthy();
    // 2026-11-22 分区化：设置只剩「个人 / 本方案」两页，团队是一级分区（弹窗导航里的「团队」钮）。
    const settingsNav = within(screen.getByRole('navigation', { name: '设置分区' }));
    expect(settingsNav.getByRole('button', { name: '个人' }).getAttribute('aria-pressed')).toBe('true');
    expect(settingsNav.queryByRole('button', { name: '团队' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '快捷键' })).toBeNull();
    expect(screen.queryByText('项目设置')).toBeNull();
    expect(screen.queryByText('换算示例')).toBeNull();
    expect(screen.getByRole('button', { name: '英尺' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '米' }).getAttribute('aria-pressed')).toBe('false');
    const checkbox = screen.getByRole('checkbox', { name: '尺寸标注' }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '米' }));
    expect(onPreferenceChange).toHaveBeenLastCalledWith({ lengthUnit: 'm' });
    fireEvent.click(checkbox);
    expect(onPreferenceChange).toHaveBeenLastCalledWith({ showMeasurements: true });
    expect(screen.getByRole('button', { name: '查看速查' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '建造画布 · 编辑' })).toBeNull();
    fireEvent.click(settingsNav.getByRole('button', { name: '本方案' }));
    expect(screen.getByRole('heading', { name: '本方案' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: '网格间距' })).toBeTruthy();
    // 报价抬头并入本方案：来源徽标 + 跟随团队回退都在这里。
    expect(screen.getByText('报价抬头')).toBeTruthy();
    expect(screen.getByLabelText('本方案公司名')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '团队与权限' })).toBeNull();
  });

  it('reaches team management as its own top-level section from the dialog nav', async () => {
    queue([]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
    openAccount();
    const accountNav = within(screen.getByRole('navigation', { name: '账户分区' }));
    // 一级「团队」钮：一点直达团队分区；两个一级钮的按下态就是 section 本身。
    fireEvent.click(accountNav.getByRole('button', { name: '团队' }));
    expect(screen.getByRole('dialog', { name: '团队' })).toBeTruthy();
    expect(accountNav.getByRole('button', { name: '团队' }).getAttribute('aria-pressed')).toBe('true');
    expect(accountNav.getByRole('button', { name: '设置' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('region', { name: '团队' })).toBeTruthy();
    expect(screen.getByRole('region', { name: '团队成员' })).toBeTruthy();
    fireEvent.click(accountNav.getByRole('button', { name: '设置' }));
    expect(screen.getByRole('dialog', { name: '个人' })).toBeTruthy();
    expect(accountNav.getByRole('button', { name: '团队' }).getAttribute('aria-pressed')).toBe('false');
    expect(accountNav.getByRole('button', { name: '设置' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('CloudPanel section entry points', () => {
  it('opens a short avatar menu, then the existing project wall and asset library', async () => {
    queue([]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    const initial = backendSceneToLayout(scene, { projectId, name: original.name });
    const props = { controller, layout: initial, onLoadLayout: vi.fn() };
    const { rerender } = render(<CloudPanel {...props}/>);
    openAvatarMenu();
    const menu = screen.getByRole('menu', { name: '账户菜单' });
    expect(await within(menu).findByText('工作室')).toBeTruthy();
    expect(within(menu).getByText('A')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: '团队与权限' })).toBeNull();
    expect(screen.queryByText('Esc')).toBeNull();
    expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    fireEvent.click(screen.getByRole('menuitem', { name: '所有方案' }));
    expect(screen.getByRole('region', { name: '我的项目' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: '团队切换' })).toBeTruthy();
    openAccount('物料');
    expect(screen.getByRole('region', { name: '账户物料' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '所有方案' })).toBeTruthy();
    rerender(<CloudPanel {...props} openRequest={{ serial: 1, section: 'projects' }}/>);
    expect(screen.getByRole('region', { name: '我的项目' })).toBeTruthy();
    rerender(<CloudPanel {...props} openRequest={{ serial: 2, section: 'team' }}/>);
    expect(screen.getByRole('dialog', { name: '团队' })).toBeTruthy();
    expect(screen.getByRole('region', { name: '团队' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '团队与权限' })).toBeNull();
  });

  it('opens team management from the avatar menu, one click like 所有方案 and 物料', async () => {
    queue([]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
    openAvatarMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: '团队' }));
    expect(screen.getByRole('dialog', { name: '团队' })).toBeTruthy();
    expect(screen.getByRole('region', { name: '团队' })).toBeTruthy();
    expect(screen.getByRole('region', { name: '团队成员' })).toBeTruthy();
  });

  it('lists the site and repository in support and keeps them on 关于', () => {
    queue([]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: '终树' }]);
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene)} onLoadLayout={vi.fn()} />);
    openAvatarMenu();
    expect(screen.queryByRole('menuitem', { name: '退出登录' })).toBeTruthy();
    const account = screen.getByRole('menu', { name: '账户菜单' });
    expect(within(account).queryByRole('menuitem', { name: '产品官网' })).toBeNull();
    expect(within(account).queryByRole('menuitem', { name: 'GitHub 仓库' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: '支持' }));
    const support = screen.getByRole('menu', { name: '支持' });
    const labels = within(support).getAllByRole('menuitem').map(item =>
      Array.from(item.childNodes).filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent ?? '').join('').trim(),
    );
    expect(labels).toEqual(['新手指引', '产品官网', 'GitHub 仓库', '键盘快捷键', '发送反馈', '关于']);
    expect(within(support).getByRole('menuitem', { name: '新手指引' }).getAttribute('href')).toBe('/guide');
    const home = within(support).getByRole('menuitem', { name: '产品官网' });
    expect(home.getAttribute('href')).toBe('/introduction');
    expect(home.getAttribute('target')).toBeNull();
    const repo = within(support).getByRole('menuitem', { name: 'GitHub 仓库' });
    expect(repo.getAttribute('href')).toBe('https://github.com/LiliLIN0324/Scendance2026');
    expect(repo.getAttribute('target')).toBe('_blank');
    expect(repo.getAttribute('rel')).toBe('noopener noreferrer');
    expect(within(support).getByRole('menuitem', { name: '键盘快捷键' })).toBeTruthy();
    expect(within(support).getByRole('menuitem', { name: '发送反馈' })).toBeTruthy();
    expect(within(support).getByRole('menuitem', { name: '关于' })).toBeTruthy();
    expect(within(support).queryByRole('menuitem', { name: 'GitHub' })).toBeNull();
    expect(within(support).queryByRole('link', { name: '切回官网' })).toBeNull();
    fireEvent.click(within(support).getByRole('menuitem', { name: '关于' }));
    expect(screen.getByRole('dialog', { name: 'Scendance' })).toBeTruthy();
    expect(screen.getByText('活动场地规划工作台')).toBeTruthy();
    expect(screen.getByText('幕景宇宙')).toBeTruthy();
    expect(screen.getByRole('link', { name: '产品官网' }).getAttribute('href')).toBe('/introduction');
    expect(screen.getByRole('link', { name: 'GitHub 仓库' }).getAttribute('href')).toBe('https://github.com/LiliLIN0324/Scendance2026');
    expect(screen.queryByRole('link', { name: '切回官网' })).toBeNull();
  });

  it('keeps routine draft notes off the project header and only surfaces save errors', async () => {
    queue([original]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    const initial = backendSceneToLayout(scene, { projectId, name: original.name });
    const props = { controller, layout: initial, onLoadLayout: vi.fn(), draftNote: { label: '已保存到本机', error: false } };
    const view = render(<CloudPanel {...props} />);
    openAccount();
    expect(screen.queryByText('已保存到本机')).toBeNull();
    expect(await screen.findByText('当前 · 草稿')).toBeTruthy();
    view.rerender(<CloudPanel {...props} draftNote={{ label: '本机草稿保存失败', error: true, title: '磁盘写入失败' }} />);
    expect(screen.getByText('本机草稿保存失败')).toBeTruthy();
    expect(screen.getByText('当前 · 草稿')).toBeTruthy();
  });
});

describe('B1：云卡回读失效隔离', () => {
  const brokenId = '10000000-0000-4000-8000-0000000000ba';
  const brokenProject = { ...original, id: brokenId, name: '失效云项目' };
  function listWithBroken(): void {
    vi.spyOn(controller, 'listProjects').mockResolvedValue([other, brokenProject] as never);
    vi.spyOn(controller, 'listStudios').mockResolvedValue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }] as never);
    mockFetch.mockImplementation(async input => {
      const url = String(input);
      if (/\/studios\/[^/]+\/members/.test(url)) return json([{ userId: 'user-a', role: 'owner', displayName: 'A' }]);
      return json({});
    });
  }

  it('回读 NOT_FOUND 的卡折进失效区并禁用进入，可达卡仍在活跃卡片墙', async () => {
    listWithBroken();
    vi.spyOn(controller, 'peekProject').mockImplementation(async (id: string) => {
      if (id === brokenId) throw new SceneApiError('PROJECT_NOT_FOUND', 404, null);
      return other as never;
    });
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    openAccount();
    // 可达卡照旧是可打开的云卡。
    expect(await screen.findByRole('button', { name: '打开 另一个云项目，双击进入' })).toBeTruthy();
    // 失效卡：不得再以「打开 …」的身份出现。
    const broken = await screen.findByRole('button', { name: '失效云项目 失效，无法访问' });
    expect(broken.hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: '打开 失效云项目，双击进入' })).toBeNull();
    // 双击不发打开请求（只看得见一个刚建的 spy 调用计数）。
    const getProject = vi.spyOn(controller, 'getProject');
    fireEvent.doubleClick(broken);
    await Promise.resolve();
    expect(getProject).not.toHaveBeenCalled();
  });

  it('回读全部成功时不渲染失效区', async () => {
    listWithBroken();
    vi.spyOn(controller, 'peekProject').mockResolvedValue(other as never);
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    openAccount();
    expect(await screen.findByRole('button', { name: '打开 失效云项目，双击进入' })).toBeTruthy();
    expect(screen.queryByText(/^失效（/)).toBeNull();
  });

  it('网络错误不把卡判成永久失效，保留在活跃卡片墙', async () => {
    listWithBroken();
    vi.spyOn(controller, 'peekProject').mockImplementation(async (id: string) => {
      if (id === brokenId) throw new SceneApiError('NETWORK_ERROR', 0, null);
      return other as never;
    });
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    openAccount();
    expect(await screen.findByRole('button', { name: '打开 失效云项目，双击进入' })).toBeTruthy();
    expect(screen.queryByText(/^失效（/)).toBeNull();
  });

  it('云端已失效的历史裸 uuid 槽：标失效移出活跃列表，本机备份原样保留', async () => {
    const orphanId = '10000000-0000-4000-8000-0000000000c1';
    const key = `scendance-outdoor-plan-v1:${orphanId}`;
    localStorage.setItem(key, JSON.stringify({ v: 1, projectId: orphanId, name: '历史裸槽',
      createdAt: '2026-11-19T00:00:00Z', updatedAt: '2026-11-19T00:00:00Z', plan: null }));
    listWithBroken();
    vi.spyOn(controller, 'peekProject').mockImplementation(async (id: string) => {
      if (id === brokenId || id === orphanId) throw new SceneApiError('PROJECT_NOT_FOUND', 404, null);
      return other as never;
    });
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    openAccount();
    const backup = await screen.findByRole('button', { name: '历史裸槽 失效，仅保留本机备份' });
    expect(backup.hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: '打开 历史裸槽，双击进入' })).toBeNull();
    // 只读保留：本机记录不动，id 不改、不删。
    expect(JSON.parse(localStorage.getItem(key)!).projectId).toBe(orphanId);
  });
});

it('Agent鉴权引导打开既有账户登录浮窗，不换页或使用访客身份',()=>{const anonymous=new BackendSession(getBackendConfig({url:'https://example.supabase.co',anonKey:'sb_publishable_test'}));const load=vi.fn();render(<CloudPanel controller={anonymous} layout={backendSceneToLayout(scene)} onLoadLayout={load}/>);act(()=>window.dispatchEvent(new Event('scendance:request-account-login')));expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(true);expect(screen.getByRole('button',{name:'登录并进入工作台'})).toBeTruthy();expect(push).not.toHaveBeenCalled();expect(load).not.toHaveBeenCalled();expect(anonymous.getSnapshot().user).toBeNull();anonymous.dispose();});

describe('窄屏 · 账户中心与底部栏其余每一格走同一枚上拉框（2026-11-30）', () => {
  /** 只回答窄屏那一问；其余媒体查询照旧不匹配。 */
  const narrowMedia = (query: string): MediaQueryList => ({
    matches: query.includes('max-width: 768px'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as MediaQueryList;

  it('点「账户」直接推开 2/3 框：非模态、不经头像短菜单、带抓手与遮罩', async () => {
    vi.stubGlobal('matchMedia', narrowMedia);
    queue([other]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }));

    const dialog = document.querySelector('dialog.sc-account-dialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute('data-mobile-sheet')).toBe('open');
    // 不经短菜单：手机上这一格与其余每一格一样，一次点按就到位。
    expect(screen.queryByRole('menu', { name: '账户菜单' })).toBeNull();
    // 抓手与只盖框以上区域的遮罩都在；遮罩不覆盖底部一级条。
    expect(screen.getByRole('button', { name: '收起面板' })).toBeTruthy();
    expect(document.querySelector('.sc-mobile-sheet-scrim')?.getAttribute('data-mobile-sheet-scrim')).toBe('open');
  });

  it('点抓手先播退场（closing）再关原生 dialog', async () => {
    vi.stubGlobal('matchMedia', narrowMedia);
    queue([other]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }));
    const dialog = document.querySelector('dialog.sc-account-dialog') as HTMLDialogElement;

    fireEvent.click(screen.getByRole('button', { name: '收起面板' }));
    expect(dialog.getAttribute('data-mobile-sheet')).toBe('closing');
    expect(dialog.open).toBe(true);
    await waitFor(() => expect(dialog.getAttribute('data-mobile-sheet')).toBe('closed'), { timeout: 2000 });
    expect(dialog.open).toBe(false);
  });

  it('桌面不受影响：仍是模态短菜单，dialog 不打开', () => {
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);
    openAvatarMenu();
    expect(screen.getByRole('menu', { name: '账户菜单' })).toBeTruthy();
    expect(document.querySelector('dialog.sc-account-dialog')?.hasAttribute('open')).toBe(false);
  });

  it('「?」已收进账户框：「帮助与上手」收账户、推开帮助中心', async () => {
    vi.stubGlobal('matchMedia', narrowMedia);
    resetHelpCenterForTests();
    queue([other]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    render(<>
      <CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />
      <OnboardingHost />
    </>);

    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }));
    const dialog = document.querySelector('dialog.sc-account-dialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '帮助与上手' }));
    // 帮助中心接手：上拉框互斥把账户框推到 closing，两枚框不并排。
    expect(screen.getByTestId('help-center').getAttribute('data-mobile-sheet')).toBe('open');
    expect(dialog.getAttribute('data-mobile-sheet')).toBe('closing');
    await waitFor(() => expect(dialog.open).toBe(false), { timeout: 2000 });
    closeHelpCenter();
    resetHelpCenterForTests();
  });

  it('账户框里补上了「会员与升级」：窄屏不经头像短菜单也能拉起升级弹窗', async () => {
    vi.stubGlobal('matchMedia', narrowMedia);
    queue([other]);
    queue([{ id: studioId, name: '工作室', role: 'owner', displayName: 'A' }]);
    render(<CloudPanel controller={controller} layout={backendSceneToLayout(scene, { projectId, name: original.name })} onLoadLayout={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }));
    const entry = screen.getByRole('button', { name: '会员与升级' });
    // 按位置断言：入口挂在左栏身份区（.sc-account-studio），不是分区导航里的一项。
    expect(entry.closest('.sc-account-studio')).toBeTruthy();

    fireEvent.click(entry);
    // 升级弹窗走全局事件（挂载点在 AccountMenu），这里断言它真的弹出来了。
    expect(await screen.findByRole('dialog', { name: '升级幕景会员' })).toBeTruthy();
  });

  it('409 按原因码分流：原始备注 / 模型待核验 / 缺省回退通用句', () => {
    expect(reviewRequiredNotice('original_note')).toBe('此项目含未核验原始备注，目前仅可只读核对；本机草稿未替换。');
    expect(reviewRequiredNotice('unverified_model_text')).toBe('模型识别的尺寸或说明待人工核验，暂不能保存；请先核对。');
    // 旧 Edge 未带 reason 或未知码时回退通用只读核对句，不套用另两条文案。
    const fallback = '此项目含未核验原始记录，目前仅可只读核对；本机草稿未替换。';
    expect(reviewRequiredNotice(null)).toBe(fallback);
    expect(reviewRequiredNotice(undefined)).toBe(fallback);
    expect(reviewRequiredNotice('unexpected')).toBe(fallback);
  });
});
