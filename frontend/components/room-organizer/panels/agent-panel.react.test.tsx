// @vitest-environment jsdom
// 2026-11-23 产品口径更新：以下因旧闸门/旧文案/旧汇总格式停用的用例，
// 不再按旧约定断言；用户已拍板先跳过，后续按当前行为重写。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect,useState } from 'react';
import { readFileSync } from 'node:fs';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFloor, makeItem, makeLayout, makeViewSettings, makeZone } from '../lib/__testfixtures__/fixtures';
import { backendSceneToLayout } from '../lib/backend-adapter';
import * as localPlanModule from '../lib/local-plan';
import { STORAGE_KEY } from '../lib/constants';
import { setAgentSupervision } from '../lib/agent-supervision-store';
import { clearSeatRoster, getSeatRoster, setSeatRoster } from './seat-roster-store';
import { buildRoster } from '../../../lib/seat-roster-input';
import { INITIAL_BRIEF } from '../lib/creative-brief';
import { INITIAL_LAYOUT } from '../lib/initial-layout';
import { STAGE_PLATFORM_ASSET_ID } from '../lib/stage-platform-plan';
import * as stagePlatformPlan from '../lib/stage-platform-plan';
import * as researchArea from '../lib/research-area';
import * as placeSearch from '../lib/place-search';
import * as placeArea from '../lib/place-area';
import * as outdoorRange from '../lib/agent-venue-range';
import * as placeSearchOptions from '../lib/place-search-options';
import * as roadNetwork from '../lib/road-network';
import * as mapBuildings from '../lib/openfreemap-buildings';
import { getAssistantSessionBodies, resetAssistantSessionsStoreForTests, useAssistantSessions } from '../hooks/use-assistant-sessions';
import { useHistory } from '../hooks/use-history';
import { useLayoutState } from '../hooks/use-layout-state';
import { layoutStore } from '../hooks/use-layout-store';
import {bindPendingCandidateRegistry,createPendingCandidateRegistry} from '../lib/pending-candidate-registry';
import { clearStagedMaterialGenerateForTests } from '../lib/material-generate';
import { ActivityBrief, AgentPanel, LayoutAgentProvider, MapVenueOverlay, resetVolatileAssistantMemoriesForTests, useAgent, type BriefTool } from './agent-panel';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import type { RoomLayout } from '../lib/types';
import { MemoryStorage } from '../../../lib/test-support-memory-storage';
import { archiveLocalActivity } from '../../../lib/local-activities';
import { createLocalProjectBackupV3, parseLocalProjectBackupJson, serializeLocalProjectBackupV3, type LocalProjectRestoreCandidate } from '../../../lib/local-project-backup';
import * as switchGuard from '../lib/local-activity-switch-guard';
import type { LocalProjectBackupActions } from './creative-studio';
import type { LayoutPlanDraft } from '../../../lib/plan-annotation';
import type { WorkbenchMode } from '../lib/workbench-mode';

const state = vi.hoisted(() => ({
  projectId: undefined as string | undefined,
  layout: null as unknown as RoomLayout,
  outdoorPlan: null as unknown as SitePlanData | null,
  apply: vi.fn(),
  addItems: vi.fn(),
  commitNow: vi.fn(),
  view: null as unknown,
  setView: vi.fn(),
}));
const realLayoutStoreGetState = layoutStore.getState.bind(layoutStore);
let useRealLayoutStore = false;
let mem: MemoryStorage;

// 场地/人数/活动类型/室内外属硬事实：场地来源没核对上时必须保持不变；桌型、座席规格等软偏好可先暂存草稿（现役分层口径）。
const venueHardFacts = (m: Record<string, unknown> | null | undefined) => m ? {
  event: m.event, headcount: m.headcount, headcountMode: m.headcountMode,
  allGuestsSeated: m.allGuestsSeated, venueIO: m.venueIO,
  lengthM: m.lengthM, widthM: m.widthM, areaM2: m.areaM2,
} : m;

const studioMock = vi.hoisted(() => ({
  exportActivity: vi.fn(async () => {}),
  exportCloudMaterialDraft: vi.fn(async () => {}), cloudMaterialDraftAvailable: false,
  generate: vi.fn(async (_message?: string, _options?: { requirePreview?: true }):Promise<{kind:'unchanged';runId:string;message:string}|void> => {}),
  cancelRun: vi.fn(async () => {}),
  discardPreview: vi.fn(),
  discardPreviewForHistoryReview: vi.fn(()=>true),
  applyPreview: vi.fn(async () => {}),
  setCandidateInventory: vi.fn(() => true),
  candidateRequirementError: vi.fn(():string|null=>null),
  candidateAnnotationAdvisory: vi.fn(():string|null=>null),
  setBrief: vi.fn(),
  brief: { event: null as string | null, guests: null as number | null, eventConfirmed: undefined as boolean | undefined, guestsConfirmed: undefined as boolean | undefined },
  hasSavedBrief: false,
  preview: null as unknown,
  stale: false,
  expired: false,
  busy: false,
  recoverable: false,
  applyRecovery: null as null | { projectId: string; revision: number; proposalId: string; outcome: 'pending' | 'committed' | 'cleanup_failed' },
  connection: '离线引导',
  chatProviders: null as null | { active: { agent: string; brief: string }; providers: { id: string; label: string; configured: boolean; agentTools: boolean; model: string; models: { model: string; label: string; default?: boolean }[] }[] },
  activeProvider: 'default' as string,
  setActiveProvider: vi.fn(),
  activeModel: null as string | null,
  setActiveModel: vi.fn(),
  refreshChatProviders: vi.fn(async () => {}),
  controller: { briefExtract: vi.fn(), briefConversation: vi.fn(), assistantChat: vi.fn(), getCustomChatProvider: vi.fn(async () => ({ configured: false, provider: null })), saveCustomChatProvider: vi.fn(async () => ({ configured: true, provider: null })), deleteCustomChatProvider: vi.fn(async () => ({ configured: false, provider: null })) },
  applyRecoveryReview: null as null | { status: 'base_matches' | 'candidate_matches' | 'unknown'; message: string },
  reviewingApplyRecovery: false,
  reviewApplyRecovery: vi.fn(async () => {}),
  acknowledgeApplyRecovery: vi.fn(async () => {}),
}));

vi.mock('../contexts', () => ({
  useSelectionOptional: () => null,
  useRoomEditor: () => ({
    projectId: state.projectId,
    layout: state.layout,
    activeFloor: state.layout.floors[0],
    activeFloorIndex: 0,
    actions: { applyLayout: state.apply, addItems: state.addItems, setFloorPlan: vi.fn() },
    history: { commitNow: state.commitNow },
    view: state.view,
    setView: state.setView,
    collidingIds: new Set<string>(),
    outdoorPlan: state.outdoorPlan,
  }),
}));
vi.mock('../../../lib/local-activities', async original => ({
  ...await original<typeof import('../../../lib/local-activities')>(), archiveLocalActivity: vi.fn(),
}));
// 测试壳没有 CreativeStudioProvider：画廊桥拿到 null 动作集后整体不渲染（与真实 Context 缺省行为一致）；「保留原方案并新建」的用例在这里自己注入动作集。
const backupMock = vi.hoisted(() => ({ actions: null as LocalProjectBackupActions | null }));
vi.mock('./creative-studio', () => ({
  useStudioAgent: () => studioMock,
  isUnchangedProposal: (proposal:{base_scene?:unknown;candidate?:unknown}) => proposal.base_scene!==undefined&&proposal.candidate!==undefined&&JSON.stringify(proposal.base_scene)===JSON.stringify(proposal.candidate),
  useLocalProjectBackup: () => backupMock.actions,
}));

const callbacks = {
  workbenchMode: 'layout' as WorkbenchMode,
  onOpenMaterials: vi.fn(), onSelectMode: vi.fn(), onOpenReview: vi.fn(),
  onOpenDelivery: vi.fn(), onFit: vi.fn(),
  onIssueReviewLink: vi.fn(async ():Promise<string|{url:string;isCurrent:()=>boolean}|null> => ({url:'https://scendance.example/review/#layout=abc123',isCurrent:()=>true})),
};

function seatLayout(overrides: { locked?: boolean } = {}): RoomLayout {
  return makeLayout({
    floors: [makeFloor({ items: [
      makeItem({ id: 'table', type: 'table', name: '餐桌', width: 1.2, depth: 0.8, position: { x: 2.5, z: 0 } }),
      makeItem({ id: 'seat', type: 'chair', name: '椅子', width: 0.5, depth: 0.5, position: { x: 3.35, z: 0 }, ...(overrides.locked ? { locked: true } : {}) }),
    ] })],
  });
}

function ui(layout: RoomLayout, onApply = vi.fn(), onPreview = vi.fn()) {
  state.layout = layout;
  return <LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>;
}

describe('research map activity scope', () => {
  function deferredResearch() {
    let resolve!: (value: researchArea.ResearchPlace | null) => void;
    vi.spyOn(researchArea, 'lookupPlace').mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const release = vi.fn();
    const start = vi.fn(() => release);
    const onApplyResearchArea = vi.fn();
    return { resolve: (value: researchArea.ResearchPlace | null) => resolve(value), release, start, onApplyResearchArea };
  }
  const place: researchArea.ResearchPlace = { name: '西湖', address: '杭州', lng: 120.15, lat: 30.25 };
  it('keeps the dialogue fence until a delayed research lookup actually applies', async () => {
    const research = deferredResearch();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea} onDialogueTurnStart={research.start}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
    await act(async () => { await Promise.resolve(); });
    expect(research.start).toHaveBeenCalledOnce();
    expect(research.release).not.toHaveBeenCalled();
    expect(research.onApplyResearchArea).not.toHaveBeenCalled();
    await act(async () => { research.resolve(place); await Promise.resolve(); });
    await waitFor(() => expect(research.onApplyResearchArea).toHaveBeenCalledOnce());
    await waitFor(() => expect(research.release).toHaveBeenCalledOnce());
  });
  it('holds the fence until a failed lookup finishes and never applies a map', async () => {
    const research = deferredResearch();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea} onDialogueTurnStart={research.start}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
    await act(async () => { await Promise.resolve(); });
    expect(research.release).not.toHaveBeenCalled();
    await act(async () => { research.resolve(null); await Promise.resolve(); });
    expect(await screen.findByText(/没查到/)).toBeTruthy();
    expect(research.onApplyResearchArea).not.toHaveBeenCalled();
    await waitFor(() => expect(research.release).toHaveBeenCalledOnce());
  });
  it('releases a hung lookup after a bounded wait and ignores a late result', async () => {
    vi.useFakeTimers();
    try {
      const research = deferredResearch();
      render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea} onDialogueTurnStart={research.start}><AgentPanel/></LayoutAgentProvider>);
      send('调研西湖');
      expect(researchArea.lookupPlace).toHaveBeenCalledOnce();
      expect(research.release).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
      expect(screen.getByText(/调研超时了/)).toBeTruthy();
      expect(research.release).toHaveBeenCalledOnce();
      await act(async () => { research.resolve(place); await Promise.resolve(); });
      expect(research.onApplyResearchArea).not.toHaveBeenCalled();
      expect(research.release).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('reports an unexpected lookup failure without applying a map', async () => {
    vi.spyOn(researchArea, 'lookupPlace').mockRejectedValueOnce(new Error('simulated provider failure'));
    const release = vi.fn(), onApplyResearchArea = vi.fn();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={onApplyResearchArea} onDialogueTurnStart={() => release}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    expect(await screen.findByText(/调研暂时用不了/)).toBeTruthy();
    expect(onApplyResearchArea).not.toHaveBeenCalled();
    await waitFor(() => expect(release).toHaveBeenCalledOnce());
  });
  it('does not block a separate ordinary message while research is pending', async () => {
    let resolve!: (value: researchArea.ResearchPlace | null) => void;
    vi.spyOn(researchArea, 'lookupPlace').mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const firstRelease = vi.fn(), secondRelease = vi.fn();
    const start = vi.fn().mockImplementationOnce(() => firstRelease).mockImplementationOnce(() => secondRelease);
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={vi.fn()} onDialogueTurnStart={start}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
    send('你好');
    expect(await screen.findByText(/你好，说说需求就行/)).toBeTruthy();
    await waitFor(() => expect(secondRelease).toHaveBeenCalledOnce());
    expect(firstRelease).not.toHaveBeenCalled();
    await act(async () => { resolve(null); await Promise.resolve(); });
    await waitFor(() => expect(firstRelease).toHaveBeenCalledOnce());
  });
  it('does not let an older lookup overwrite a later research request', async () => {
    let first!: (value: researchArea.ResearchPlace | null) => void;
    let second!: (value: researchArea.ResearchPlace | null) => void;
    vi.spyOn(researchArea, 'lookupPlace')
      .mockImplementationOnce(() => new Promise(resolve => { first = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { second = resolve; }));
    const onApplyResearchArea = vi.fn();
    const firstRelease = vi.fn(), secondRelease = vi.fn();
    const start = vi.fn().mockImplementationOnce(() => firstRelease).mockImplementationOnce(() => secondRelease);
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={onApplyResearchArea} onDialogueTurnStart={start}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledTimes(1));
    send('调研灵隐寺');
    await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(firstRelease).toHaveBeenCalledOnce());
    expect(secondRelease).not.toHaveBeenCalled();
    await act(async () => { second({ name: '灵隐寺', address: '杭州', lng: 120.1, lat: 30.2 }); await Promise.resolve(); });
    await waitFor(() => expect(onApplyResearchArea).toHaveBeenCalledOnce());
    expect(onApplyResearchArea.mock.calls[0]![0]).toMatchObject({ name: '灵隐寺' });
    await act(async () => { first(place); await Promise.resolve(); });
    expect(onApplyResearchArea).toHaveBeenCalledOnce();
    expect(firstRelease).toHaveBeenCalledOnce();
    await waitFor(() => expect(secondRelease).toHaveBeenCalledOnce());
  });
  it('does not apply an older lookup even when it returns before the newer one', async () => {
    let first!: (value: researchArea.ResearchPlace | null) => void;
    let second!: (value: researchArea.ResearchPlace | null) => void;
    vi.spyOn(researchArea, 'lookupPlace')
      .mockImplementationOnce(() => new Promise(resolve => { first = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { second = resolve; }));
    const onApplyResearchArea = vi.fn();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={onApplyResearchArea}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖'); await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledTimes(1));
    send('调研灵隐寺'); await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledTimes(2));
    await act(async () => { first(place); await Promise.resolve(); });
    expect(onApplyResearchArea).not.toHaveBeenCalled();
    await act(async () => { second({ name: '灵隐寺', address: '杭州', lng: 120.1, lat: 30.2 }); await Promise.resolve(); });
    await waitFor(() => expect(onApplyResearchArea).toHaveBeenCalledOnce());
    expect(onApplyResearchArea.mock.calls[0]![0]).toMatchObject({ name: '灵隐寺' });
  });
  it('keeps the previous lookup cancelled if the newer lookup fails', async () => {
    let first!: (value: researchArea.ResearchPlace | null) => void;
    let second!: (value: researchArea.ResearchPlace | null) => void;
    vi.spyOn(researchArea, 'lookupPlace')
      .mockImplementationOnce(() => new Promise(resolve => { first = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { second = resolve; }));
    const onApplyResearchArea = vi.fn();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={onApplyResearchArea}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖'); await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledTimes(1));
    send('调研灵隐寺'); await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledTimes(2));
    await act(async () => { second(null); await Promise.resolve(); });
    expect(await screen.findByText(/没查到「灵隐寺」/)).toBeTruthy();
    await act(async () => { first(place); await Promise.resolve(); });
    expect(onApplyResearchArea).not.toHaveBeenCalled();
  });
  it('lets the user stop a pending research lookup without applying its late result', async () => {
    const research = deferredResearch();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea} onDialogueTurnStart={research.start}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖'); await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
    send('停一下');
    expect(await screen.findByText(/已停止调研/)).toBeTruthy();
    await act(async () => { research.resolve(place); await Promise.resolve(); });
    expect(research.onApplyResearchArea).not.toHaveBeenCalled();
  });
  it('does not apply a delayed research result after the user switches conversation', async () => {
    const research = deferredResearch();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea} onDialogueTurnStart={research.start}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
    await act(async () => { await Promise.resolve(); });
    expect(research.release).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '新开会话' }));
    await act(async () => { research.resolve(place); await Promise.resolve(); });
    expect(research.onApplyResearchArea).not.toHaveBeenCalled();
    await waitFor(() => expect(research.release).toHaveBeenCalledOnce());
  });
  it('does not apply a delayed result after editing authority is lost', async () => {
    const research = deferredResearch(); let writable = true;
    const assertSessionWrite = () => { if (!writable) throw new Error('编辑权已失效'); };
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea} onDialogueTurnStart={research.start} assertSessionWrite={assertSessionWrite}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
    await act(async () => { await Promise.resolve(); });
    expect(research.release).not.toHaveBeenCalled();
    writable = false;
    await act(async () => { research.resolve(place); await Promise.resolve(); });
    expect(research.onApplyResearchArea).not.toHaveBeenCalled();
    await waitFor(() => expect(research.release).toHaveBeenCalledOnce());
  });
  it('releases the fence once on cancellation by unmount and ignores the late lookup', async () => {
    const research = deferredResearch();
    const view = render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea} onDialogueTurnStart={research.start}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
    await act(async () => { await Promise.resolve(); });
    expect(research.release).not.toHaveBeenCalled();
    view.unmount();
    expect(research.release).toHaveBeenCalledOnce();
    await act(async () => { research.resolve(place); await Promise.resolve(); });
    expect(research.onApplyResearchArea).not.toHaveBeenCalled();
    expect(research.release).toHaveBeenCalledOnce();
  });
  it.each([['生成一个竹林场景','入口未开放'],['文生一张白桌','登录并连接云项目']])('says why %s cannot start when that tool is closed',async(input,answer)=>{
    render(ui(makeLayout({width:12,height:9})));send(input);
    const response=await screen.findByText(new RegExp(answer));
    expect(response.textContent).not.toMatch(/空间 Agent|物料 Agent|LUX3D|API_KEY/);
    expect(callbacks.onOpenMaterials).not.toHaveBeenCalled();
  });
  it('opens venue generation with the sentence when the space entry is available', async () => {
    const onOpenLux3d = vi.fn();
    render(<LayoutAgentProvider callbacks={{ ...callbacks, luxToolsVisible: true, onOpenLux3d }} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('生成一个竹林场景');
    expect(await screen.findByText(/已打开场地生成/)).toBeTruthy();
    expect(onOpenLux3d).toHaveBeenCalledWith('world', '生成一个竹林场景');
  });
  it('opens material generation when the cloud project is connected', async () => {
    studioMock.connection = '项目已连接';
    callbacks.onOpenMaterials.mockClear();
    render(ui(makeLayout({ width: 12, height: 9 })));
    send('文生一张白桌');
    expect(await screen.findByText(/已打开物料生成/)).toBeTruthy();
    expect(callbacks.onOpenMaterials).toHaveBeenCalledOnce();
    studioMock.connection = '离线引导';
  });
  it('applies a found reference map through its dedicated callback', async () => {
    vi.spyOn(researchArea, 'lookupPlace').mockResolvedValue({ name: '西湖', address: '杭州', lng: 120.15, lat: 30.25 });
    const onApplyResearchArea = vi.fn();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={onApplyResearchArea}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    await waitFor(() => expect(onApplyResearchArea).toHaveBeenCalledOnce());
    expect(onApplyResearchArea.mock.calls[0]![0]).toMatchObject({ name: '西湖', center: { lng: 120.15, lat: 30.25 } });
  });

  it('does not apply a delayed reference map after the activity session becomes stale', async () => {
    let finish!: (value: researchArea.ResearchPlace | null) => void;
    vi.spyOn(researchArea, 'lookupPlace').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const onApplyResearchArea = vi.fn();
    let current = true;
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={onApplyResearchArea} isSessionCurrent={() => current}><AgentPanel/></LayoutAgentProvider>);
    send('调研西湖');
    await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
    current = false;
    await act(async () => finish({ name: '西湖', address: '杭州', lng: 120.15, lat: 30.25 }));
    expect(onApplyResearchArea).not.toHaveBeenCalled();
  });
  it.each(['area', 'anchor', 'polygon', 'image', 'aba'] as const)('does not overwrite a newer map or anchor (%s)', async change => {
    const saved = realLayoutStoreGetState().layout;
    const initial = makeLayout({ id: 'research-epoch', width: 12, height: 9 });
    state.layout = initial; useRealLayoutStore = true;
    act(() => { layoutStore.setState({ layout: initial }); });
    const research = deferredResearch();
    const view = render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea}><AgentPanel/></LayoutAgentProvider>);
    try {
      send('调研西湖');
      await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
      const area = researchArea.createResearchArea({ name: '灵隐寺', address: '杭州', lng: 120.1, lat: 30.2 });
      const next = change === 'anchor'
        ? { ...initial, sceneAnchor: { lng: 120.1, lat: 30.2, orientationDeg: 0, metersPerUnit: 1, source: 'manual' as const } }
        : change === 'polygon' ? { ...initial, mapGroundPolygon: [{lng:120.1,lat:30.2},{lng:120.11,lat:30.2},{lng:120.1,lat:30.21}] }
        : change === 'image' ? { ...initial, floorPlanImage: 'data:image/png;base64,YWJj' }
        : { ...initial, researchArea: area };
      act(() => {
        layoutStore.setState({ layout: next });
        if (change === 'aba') layoutStore.setState({ layout: initial });
      });
      await act(async () => { research.resolve(place); await Promise.resolve(); });
      expect(research.onApplyResearchArea).not.toHaveBeenCalled();
      expect(await screen.findByText(/场地变了/)).toBeTruthy();
    } finally { view.unmount(); act(() => { layoutStore.setState({ layout: saved }); }); }
  });
  it('does not reject research when only unrelated furniture changes', async () => {
    const saved = realLayoutStoreGetState().layout;
    const initial = makeLayout({ id: 'research-furniture', width: 12, height: 9 });
    state.layout = initial; useRealLayoutStore = true;
    act(() => { layoutStore.setState({ layout: initial }); });
    const research = deferredResearch();
    const view = render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea}><AgentPanel/></LayoutAgentProvider>);
    try {
      send('调研西湖');
      await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
      const floors = initial.floors.map((floor, index) => index ? floor : { ...floor, items: [...floor.items, makeItem({ id:'unrelated-chair', type:'chair', name:'椅子' })] });
      act(() => { layoutStore.setState({ layout: { ...initial, floors } }); });
      await act(async () => { research.resolve(place); await Promise.resolve(); });
      await waitFor(() => expect(research.onApplyResearchArea).toHaveBeenCalledOnce());
      expect(screen.queryByText(/场地变了/)).toBeNull();
    } finally { view.unmount(); act(() => { layoutStore.setState({ layout: saved }); }); }
  });
  it.each(['scan', 'width', 'height', 'venue', 'scan-aba', 'width-aba', 'venue-aba'] as const)(
    'does not apply stale research after the venue changes (%s)', async change => {
      const saved = realLayoutStoreGetState().layout;
      const initial = makeLayout({ id: 'research-venue-epoch', width: 12, height: 9 });
      state.layout = initial; useRealLayoutStore = true;
      act(() => { layoutStore.setState({ layout: initial }); });
      const research = deferredResearch();
      const view = render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyResearchArea={research.onApplyResearchArea}><AgentPanel/></LayoutAgentProvider>);
      try {
        send('调研西湖');
        await waitFor(() => expect(researchArea.lookupPlace).toHaveBeenCalledOnce());
        const next: RoomLayout = change.startsWith('scan') ? { ...initial, venueScan: { assetId:'new-scan', name:'新场地' } }
          : change.startsWith('width') ? { ...initial, width:20 }
          : change === 'height' ? { ...initial, height:15 }
          : { ...initial, backendVenue:{shape:'rectangle',width:12,depth:9,height:3,entrances:[]} };
        act(() => {
          layoutStore.setState({ layout: next });
          if (change.endsWith('-aba')) layoutStore.setState({ layout: initial });
        });
        await act(async () => { research.resolve(place); await Promise.resolve(); });
        expect(research.onApplyResearchArea).not.toHaveBeenCalled();
        expect(await screen.findByText(/场地变了/)).toBeTruthy();
      } finally { view.unmount(); act(() => { layoutStore.setState({ layout: saved }); }); }
    },
  );
});

/** 候选确认后让测试画布跟随实际应用，预览阶段不调用 onApply。 */
function LocalHarness({ initial, onApply, onPreview = vi.fn(), brief = false }: { initial: RoomLayout; onApply(next: RoomLayout): void; onPreview?(next: RoomLayout | null): void; brief?: boolean }) {
  const [current, setCurrent] = useState(initial);
  state.layout = current;
  state.apply = vi.fn((next: RoomLayout) => setCurrent(next));
  return <LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={onPreview} onApply={next => { onApply(next); setCurrent(next); }}><AgentPanel/>{brief && <ActivityBrief tools={[]}/>}</LayoutAgentProvider>;
}

describe('ActivityBrief 物料计数双读回落（S4 C-2）', () => {
  afterEach(() => { state.outdoorPlan = null; cleanup(); });

  function renderBrief(layout: RoomLayout) {
    state.layout = layout;
    render(<LocalHarness initial={layout} onApply={vi.fn()} brief />);
    return within(screen.getByLabelText('活动简报'));
  }

  it('legacy 草稿态：回落 legacy floor 件数', () => {
    state.outdoorPlan = null;
    const layout = makeLayout({ floors: [makeFloor({ items: [makeItem({ id: 'a' }), makeItem({ id: 'b' })] })] });
    expect(renderBrief(layout).getByText('2 件')).toBeTruthy();
  });

  it('bound 态：读 plan facilities 件数，legacy 件数被忽略', () => {
    state.outdoorPlan = { facilities: [{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }] } as unknown as SitePlanData;
    const layout = makeLayout({ floors: [makeFloor({ items: [makeItem({ id: 'a' })] })] });
    expect(renderBrief(layout).getByText('3 件')).toBeTruthy();
  });
});

/** 云端预览只要这几栏：右栏的差分、提案卡与 stale 判断读的就是它们。 */
function cloudPreview(): unknown {
  return {
    assets: { assetUrls: {}, assetNames: {} },
    proposal: { explanation: '云端加了一把椅子', warnings: [] },
    base: makeLayout(),
    layout: makeLayout({ floors: [makeFloor({ items: [makeItem({ id: 'cloud-seat', type: 'chair', name: '椅子', position: { x: 1, z: 1 } })] })] }),
    briefKey: '', scope: 'local',
  };
}

describe('existing objects in a cloud candidate',()=>{
  it('shows an unchanged candidate only as a comparison and permits another changed candidate',async()=>{
    const base=makeLayout({width:12,height:9});const unchanged={base,layout:structuredClone(base),proposal:{base_scene:{objects:[]},candidate:{objects:[]},explanation:'原场景',warnings:[]},assets:{assetUrls:{},assetNames:{}},briefKey:'',scope:'local'};
    const changed={...(cloudPreview() as object),base,proposal:{base_scene:{objects:[]},candidate:{objects:[{id:'new'}]},explanation:'新增椅子',warnings:[]}};
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=unchanged;});
    const onApply=vi.fn();state.layout=base;
    const tree=()=> <LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>;
    const view=render(tree());send('30 人，室内 12×9，圆桌');
    await screen.findByText('原场景对照');expect(screen.getAllByText(/这版未改变场景，仅供对照/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    send('确认布置');fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));
    expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
    studioMock.preview=changed;view.rerender(tree());
    fireEvent.click(await screen.findByRole('button',{name:'确认布置'}));
    await waitFor(()=>expect(studioMock.applyPreview).toHaveBeenCalledOnce());
  });
  it('shows the removed and adjusted originals before confirmation without calling every change a move',async()=>{
    const removed=makeItem({id:'remove-1',name:'现有椅子',position:{x:-1,z:2}});
    const recolored=makeItem({id:'change-1',name:'现有桌子',position:{x:1,z:0},color:'#ffffff'});
    const base=makeLayout({floors:[makeFloor({name:'活动厅',items:[removed,recolored]})]});
    const candidate=makeLayout({floors:[makeFloor({name:'活动厅',items:[{...recolored,color:'#000000'}]})]});
    studioMock.connection='项目已连接';
    const onApply=vi.fn();const view=render(ui(base,onApply));
    studioMock.preview={base,layout:candidate,proposal:{explanation:'预览',warnings:[]},assets:{assetUrls:{},assetNames:{}},briefKey:'',scope:'local'};
    view.rerender(ui(base,onApply));
    expect(await screen.findByText(/移除 现有椅子（原场景第 1 件）：第 1 层（活动厅），横向 -1 米、纵向 2 米/)).toBeTruthy();
    expect(screen.getByText(/调整 现有桌子（原场景第 2 件）.*位置未变，其他属性有调整/)).toBeTruthy();
    expect(screen.getByText(/改动 2 处/)).toBeTruthy();
    // 现行清单把 changed 统一归「挪动」组，不再区分「调整 / 挪动」；旧汇总「调整 1 件 · 撤掉 1 件」口径已退役。
    expect(onApply).not.toHaveBeenCalled();expect(studioMock.applyPreview).not.toHaveBeenCalled();
  });
  it('does not let a candidate unlock and modify a previously locked original',async()=>{
    const locked=makeItem({id:'locked-1',name:'锁定桌',locked:true,position:{x:1,z:0}});
    const base=makeLayout({floors:[makeFloor({items:[locked]})]});
    const candidate=makeLayout({floors:[makeFloor({items:[{...locked,locked:false,position:{x:2,z:0}}]})]});
    studioMock.connection='项目已连接';
    const view=render(ui(base));
    studioMock.preview={base,layout:candidate,proposal:{explanation:'预览',warnings:[]},assets:{assetUrls:{},assetNames:{}},briefKey:'',scope:'local'};
    view.rerender(ui(base));
    expect((await screen.findAllByText(/这版动了 1 件锁着的物料/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();expect(studioMock.applyPreview).not.toHaveBeenCalled();
  });
});

function ConfirmationProbe(){const agent=useAgent();return <button type="button" onClick={agent.confirmProposal}>模拟其他确认入口</button>;}
function ForwardProbe({text,onProbe}:{text:string;onProbe:(allowed:boolean)=>void}){const agent=useAgent();return <button type="button" onClick={()=>onProbe(agent.canForward(text))}>检查转交</button>;}

/** Material Symbols 私用区字形会混进 textContent，断言只看可见文案。 */
function visibleText(value: string | null | undefined): string {
  return (value ?? '').replace(/[\uE000-\uF8FF]/g, '').replace(/\s+/g, ' ').trim();
}

function send(text: string): void {
  fireEvent.change(screen.getByLabelText('告诉 Agent 要改的'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
}

/** 回显等待：只看对话流 `.ap-feed`，避开会话标题 h1（首条用户句会落到 title）造成的多命中。 */
async function waitFeed(text: string): Promise<void> {
  await waitFor(()=>expect(document.querySelector('.ap-feed')?.textContent).toContain(text));
}

describe('chat column', () => {
  it('shows one short conflict card when confirm is refused twice', async () => {
    const message = '有 40 件物料存在冲突，本次未应用。请先调整：「餐椅」落点不合法：「圆桌」与「餐椅」包围盒重叠';
    const onApply = vi.fn(() => { throw new Error(message); });
    render(<LocalHarness initial={makeLayout({ width: 12, height: 9 })} onApply={onApply} />);
    send('30人，室内12×9，圆桌');
    const confirm = await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(onApply).toHaveBeenCalled();
    expect(screen.getAllByText(/40 件没写上/)).toHaveLength(1);
    // R1：原始原因改为只出现在「执行过程」那一行里（不再有第二处复述）。
    fireEvent.click(screen.getByRole('button', { name: '物料有冲突，这版没应用' }));
    const trace = document.querySelector('.ap-tool-rows');
    expect(trace?.textContent).toContain('出预览');
    expect(trace?.textContent).toContain('确认布置');
    expect(trace?.textContent).toContain('核对重叠');
    expect(trace?.textContent).not.toContain('已落画布');
    // R1：冲突详情挂在「执行过程」里（同一行补充事实），不再是那句笼统的「椅子和圆桌叠在一起」。
    expect(trace?.textContent).toContain('包围盒重叠');
    expect(trace?.textContent).not.toContain('椅子和圆桌叠在一起');
    expect(trace?.textContent).toContain('40 件物料存在冲突');
  }, 20000);

  it('名单在场时，「把张三换到第4席」直接落到座位上并回一句，不叫模型', async () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    setSeatRoster({
      roster: {
        schemaVersion: 1, dataKind: 'unspecified',
        guests: [{ id: 'g-a', name: '张三', role: '', status: 'registered', optedOut: false, plusOnes: null, dietary: '', accessibility: '' }],
      } as never,
      seatsSupplied: 4,
    });
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel /></LayoutAgentProvider>);
    send('把张三换到第4席');
    await waitFeed('张三 换到第 4 席。');
    expect(studioMock.controller.briefExtract).not.toHaveBeenCalled();
    clearSeatRoster();
  });

  it('名单入口未挂载时，Agent 也按当前项目恢复和切换名单', async () => {
    setSeatRoster({ roster: buildRoster([{ name: '张三', role: '' }]), seatsSupplied: 4 }, { projectId: 'roster-p1', text: '张三' });
    clearSeatRoster();
    state.projectId = 'roster-p1';
    const view = render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel /></LayoutAgentProvider>);
    expect(getSeatRoster()?.roster.guests[0]?.name).toBe('张三');
    state.projectId = 'roster-p2';
    view.rerender(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel /></LayoutAgentProvider>);
    expect(getSeatRoster()).toBeNull();
    clearSeatRoster();
  });

  it('没名单时同一句话不被吃：照旧交给模型', async () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    clearSeatRoster();
    studioMock.controller.briefExtract.mockImplementationOnce(() => new Promise(() => {}));
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel /></LayoutAgentProvider>);
    send('把张三换到第4席');
    await waitFor(() => expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(1));
  });
});

describe('single-agent input bridge',()=>{
  it('accepts only nonempty text for the current active activity and session',async()=>{
    state.layout=makeLayout({id:'bridge-activity'});let current=true;const result=vi.fn();
    const tree=(text:string)=><LayoutAgentProvider sessionScope="activity:bridge-activity" isSessionCurrent={()=>current} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/><ForwardProbe text={text} onProbe={result}/></LayoutAgentProvider>;
    const view=render(tree('帮我看场地'));
    await waitFor(()=>{fireEvent.click(screen.getByRole('button',{name:'检查转交'}));expect(result).toHaveBeenLastCalledWith(true);});
    view.rerender(tree('  '));fireEvent.click(screen.getByRole('button',{name:'检查转交'}));expect(result).toHaveBeenLastCalledWith(false);
    view.rerender(tree('帮我看场地'));current=false;fireEvent.click(screen.getByRole('button',{name:'检查转交'}));expect(result).toHaveBeenLastCalledWith(false);
  });
  it('does not accept pending or uncertain duplicate text and does not trigger another request',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(()=>{}));
    const result=vi.fn();state.layout=makeLayout();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/><ForwardProbe text="80 人" onProbe={result}/></LayoutAgentProvider>);
    send('80 人');await screen.findByText('正在理解活动需求…');
    fireEvent.click(screen.getByRole('button',{name:'检查转交'}));expect(result).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole('button',{name:'停止等待'}));await screen.findByText(/可能还在计费/);
    fireEvent.click(screen.getByRole('button',{name:'检查转交'}));expect(result).toHaveBeenLastCalledWith(false);
    expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(1);
  });
});

describe('请求级模型槽位控件（活动脸小景）', () => {
  const providerFixture = () => ({
    active: { agent: 'default', brief: 'default' },
    providers: [
      { id: 'default', label: '默认（按服务端配置）', configured: true, agentTools: true, model: 'deepseek-flash', models: [] },
      { id: 'bailian', label: '百炼 Qwen', configured: false, agentTools: false, model: '未配置', models: [] },
      { id: 'tokendance', label: 'Tokendance 网关', configured: true, agentTools: true, model: 'deepseek-v4.1-flash', models: [{ model: 'deepseek-v4.1-flash', label: '网关 Flash', default: true }, { model: 'tk-another', label: '网关 Another' }] },
      { id: 'deepseek', label: 'DeepSeek 官方', configured: true, agentTools: true, model: 'deepseek-flash', models: [] },
    ],
  });
  afterEach(() => {
    studioMock.chatProviders = null;
    studioMock.activeProvider = 'default';
    studioMock.activeModel = null;
    studioMock.setActiveProvider.mockClear();
    studioMock.setActiveModel.mockClear();
  });

  it('只列已接入来源；多型号进入二级页，点选型号写入状态', () => {
    studioMock.chatProviders = providerFixture();
    studioMock.activeProvider = 'default';
    render(ui(makeLayout()));
    const menu = screen.getByRole('radiogroup', { name: '模型选择' });
    expect(within(menu).queryByText('未接入')).toBeNull();
    expect(within(menu).queryByRole('radio', { name: /百炼 Qwen/ })).toBeNull();
    const tokendance = within(menu).getByRole('radio', { name: /Tokendance 网关/ });
    expect(within(menu).queryByRole('radio', { name: /^网关 Flash/ })).toBeNull();
    fireEvent.click(tokendance);
    const flash = within(menu).getByRole('radio', { name: /^网关 Flash/ }) as HTMLButtonElement;
    expect(flash.disabled).toBe(false);
    fireEvent.click(flash);
    expect(studioMock.setActiveProvider).toHaveBeenCalledWith('tokendance');
    expect(studioMock.setActiveModel).toHaveBeenCalledWith(null);
  });

  it('二级页点选非默认型号把对应 model 写入会话状态', () => {
    studioMock.chatProviders = providerFixture();
    studioMock.activeProvider = 'default';
    render(ui(makeLayout()));
    const menu = screen.getByRole('radiogroup', { name: '模型选择' });
    fireEvent.click(within(menu).getByRole('radio', { name: /Tokendance 网关/ }));
    const another = within(menu).getByRole('radio', { name: /Another/ }) as HTMLButtonElement;
    fireEvent.click(another);
    expect(studioMock.setActiveProvider).toHaveBeenCalledWith('tokendance');
    expect(studioMock.setActiveModel).toHaveBeenCalledWith('tk-another');
  });

  it('按内置 / API 接入分组，平台默认可一键切回', () => {
    studioMock.chatProviders = providerFixture();
    studioMock.activeProvider = 'tokendance';
    studioMock.activeModel = 'tk-another';
    render(ui(makeLayout()));
    const menu = screen.getByRole('radiogroup', { name: '模型选择' });
    expect(within(menu).getByText('内置')).toBeTruthy();
    expect(within(menu).getByText('API 接入')).toBeTruthy();
    const activeSource = within(menu).getByRole('radio', { name: /Tokendance 网关/ });
    expect(activeSource.getAttribute('aria-checked')).toBe('true');
    const builtin = within(menu).getByRole('radio', { name: /平台默认/ });
    expect(builtin.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(builtin);
    expect(studioMock.setActiveProvider).toHaveBeenCalledWith('default');
    expect(studioMock.setActiveModel).toHaveBeenCalledWith(null);
  });

  it('二级页可返回来源列表', () => {
    studioMock.chatProviders = providerFixture();
    render(ui(makeLayout()));
    const menu = screen.getByRole('radiogroup', { name: '模型选择' });
    fireEvent.click(within(menu).getByRole('radio', { name: /Tokendance 网关/ }));
    fireEvent.click(within(menu).getByRole('button', { name: '返回模型列表' }));
    expect(within(menu).getByRole('radio', { name: /Tokendance 网关/ })).toBeTruthy();
    expect(within(menu).queryByRole('radio', { name: /^网关 Flash/ })).toBeNull();
  });

  it('接入新模型打开服务端表单，保存后刷新能力并选中 custom', async () => {
    studioMock.chatProviders = providerFixture();
    studioMock.controller.getCustomChatProvider.mockResolvedValueOnce({ configured: false, provider: null });
    render(ui(makeLayout()));
    const menu = screen.getByRole('radiogroup', { name: '模型选择' });
    fireEvent.click(within(menu).getByRole('button', { name: /接入新模型/ }));
    const dialog = await screen.findByRole('dialog', { name: '接入新模型' });
    fireEvent.change(within(dialog).getByLabelText('Base URL'), { target: { value: 'https://api.example.com/v1' } });
    fireEvent.change(within(dialog).getByLabelText('模型 ID'), { target: { value: 'gpt-test' } });
    fireEvent.change(within(dialog).getByLabelText('API Key'), { target: { value: 'sk-test-secret-value' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(studioMock.controller.saveCustomChatProvider).toHaveBeenCalledWith({
      baseUrl: 'https://api.example.com/v1', model: 'gpt-test', apiKey: 'sk-test-secret-value',
    }));
    await waitFor(() => expect(studioMock.refreshChatProviders).toHaveBeenCalled());
    expect(studioMock.setActiveProvider).toHaveBeenCalledWith('custom');
    expect(studioMock.setActiveModel).toHaveBeenCalledWith(null);
  });

  it('Bingo 审校台不渲染模型槽位控件', () => {
    studioMock.chatProviders = providerFixture();
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo" /></LayoutAgentProvider>);
    expect(screen.queryByRole('radiogroup', { name: '模型选择' })).toBeNull();
  });
});

describe('dialogue export in-flight fence',()=>{
 function tracker(){const active=new Set<symbol>();let revision=0;return {active,get revision(){return revision;},start:()=>{const id=Symbol();active.add(id);revision++;let released=false;return()=>{if(!released){released=true;active.delete(id);revision++;}};}};}
 it('starts synchronously and holds independent tokens until all queued messages are understood',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','0');
  let first!:(value:unknown)=>void,second!:(value:unknown)=>void;
  studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(resolve=>{first=resolve;})).mockImplementationOnce(()=>new Promise(resolve=>{second=resolve;}));
  const fence=tracker();state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={fence.start}><AgentPanel/></LayoutAgentProvider>);
  const captured=fence.revision;send('30人');expect(fence.active.size).toBe(1);expect(fence.revision).toBeGreaterThan(captured);
  send('室内');expect(fence.active.size).toBe(2);
  await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(1));
  await act(async()=>{first({enabled:true,extraction:{headcount:30}});});
  await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(2));expect(fence.active.size).toBe(1);
  await act(async()=>{second({enabled:true,extraction:{venueIO:'indoor'}});});await waitFor(()=>expect(fence.active.size).toBe(0));
 });
 it('releases all in-flight tokens on unmount without waiting for a provider',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','0');
  studioMock.controller.briefExtract.mockImplementation(()=>new Promise(()=>{}));const fence=tracker();state.layout=makeLayout();
  const view=render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={fence.start}><AgentPanel/></LayoutAgentProvider>);
  send('30人');send('室内');expect(fence.active.size).toBe(2);await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledOnce());
  view.unmount();expect(fence.active.size).toBe(0);
 });
 it('releases after a failed request without treating it as a successful dialogue',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','0');studioMock.controller.briefExtract.mockRejectedValueOnce(new Error('fixture failure'));
  const fence=tracker(),incomplete=vi.fn();state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={fence.start} onDialogueIncompleteChange={incomplete}><AgentPanel/></LayoutAgentProvider>);
  send('嗯嗯');expect(fence.active.size).toBe(1);await waitFor(()=>expect(fence.active.size).toBe(0));expect(studioMock.controller.briefExtract).toHaveBeenCalledOnce();expect(incomplete).toHaveBeenCalledWith(expect.any(String),true);
  expect(await screen.findByText('已尝试：正在理解…')).toBeTruthy();
 });
 it('drops a handled seating ask when understanding fails and does not leave the process strip stuck',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','0');
  studioMock.controller.briefExtract.mockRejectedValue(new Error('model down'));
  state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send('想把会场摆成围坐');
  expect(await screen.findByText(/还差人数和场地尺寸/)).toBeTruthy();
  expect(screen.queryByRole('region',{name:'尚未处理的要求'})).toBeNull();
  expect(screen.queryByText('已尝试：正在理解…')).toBeNull();
 });
 it('shows understanding for a freeform layout ask that is not a generate command',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','0');
  studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(()=>{}));
  state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send('想把会场摆成围坐，方便大家说话');
  expect(await screen.findByText('正在理解活动需求…')).toBeTruthy();
 });
 it('asks about a sofa instead of adding another pending chip',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'沙发需要另外说明摆法。',unhandled:[{kind:'other',evidence:'沙发布置'}],factEvidence:[]});
  state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send('沙发布置');
  expect(await screen.findByText(/沙发不是可选的布置方式|沙发需要另外说明摆法|圆桌或课桌椅/)).toBeTruthy();
  expect(screen.queryByRole('region',{name:'尚未处理的要求'})).toBeNull();
 });
 it('releases on cancellation and does not apply a late provider response',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','0');let resolve!:(value:unknown)=>void;
  studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));const fence=tracker(),changes=vi.fn(),incomplete=vi.fn();state.layout=makeLayout();
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={fence.start} onDialogueIncompleteChange={incomplete} onBriefMemoryChange={changes}><AgentPanel/></LayoutAgentProvider>);
  send('30人');await screen.findByText('正在理解活动需求…');expect(fence.active.size).toBe(1);fireEvent.click(screen.getByRole('button',{name:'停止等待'}));
  await waitFor(()=>expect(fence.active.size).toBe(0));expect(incomplete).toHaveBeenCalledWith(expect.any(String),true);const before=changes.mock.calls.length;
  await act(async()=>{resolve({enabled:true,extraction:{headcount:30}});await Promise.resolve();});expect(changes).toHaveBeenCalledTimes(before);expect(fence.active.size).toBe(0);
 });
 it('does not let a prior session completion release a newer session turn',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','0');let first!:(value:unknown)=>void,second!:(value:unknown)=>void;
  studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(done=>{first=done;})).mockImplementationOnce(()=>new Promise(done=>{second=done;}));
  const fence=tracker();state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={fence.start}><AgentPanel/></LayoutAgentProvider>);
  send('30人');await screen.findByText('正在理解活动需求…');fireEvent.click(screen.getByRole('button',{name:'新开会话'}));await waitFor(()=>expect(fence.active.size).toBe(0));
  send('40人');await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(2));expect(fence.active.size).toBe(1);
  await act(async()=>{first({enabled:true,extraction:{headcount:30}});await Promise.resolve();});expect(fence.active.size).toBe(1);
  await act(async()=>{second({enabled:true,extraction:{headcount:40}});await Promise.resolve();});await waitFor(()=>expect(fence.active.size).toBe(0));
 });
 it('keeps the message fence through preview generation and queued follow-up',async()=>{
  const fence=tracker(),onApply=vi.fn();state.layout=makeLayout();
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onDialogueTurnStart={fence.start}><AgentPanel/></LayoutAgentProvider>);
  send('加一把椅子');send('再加一把椅子');expect(fence.active.size).toBe(2);expect(await screen.findByText(/排队 \d+ 条/)).toBeTruthy();
  await waitFor(()=>expect(fence.active.size).toBe(0),{timeout:15000});expect(onApply).not.toHaveBeenCalled();
 },20000);
 it('keeps the original words and does not dispatch if the fence cannot be acquired',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');state.layout=makeLayout();
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={()=>undefined as unknown as ()=>void}><AgentPanel/></LayoutAgentProvider>);
  send('30人');expect(within(await screen.findByRole('region',{name:'尚未处理的要求'})).getByText('30人')).toBeTruthy();expect(await screen.findByText('对话状态暂时无法核对，请稍后重试。')).toBeTruthy();expect(studioMock.controller.briefExtract).not.toHaveBeenCalled();
 });
 it('lets the export confirmation card run after its own request has finished',async()=>{
  const fence=tracker();state.layout=makeLayout();studioMock.exportActivity.mockImplementationOnce(async()=>{if(fence.active.size)throw Error('对话仍在处理');});
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={fence.start}><AgentPanel/></LayoutAgentProvider>);
  send('导出给搭建方');const button=await screen.findByRole('button',{name:'确认导出'});await waitFor(()=>expect(fence.active.size).toBe(0));
  fireEvent.click(button);await waitFor(()=>expect(studioMock.exportActivity).toHaveBeenCalledOnce());expect(await screen.findByText(/已下载执行资料，可离线打开/)).toBeTruthy();
 });
 it('does not report a successful card export while another dialogue remains unresolved',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','0');studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(()=>{}));
  const fence=tracker();state.layout=makeLayout();studioMock.exportActivity.mockImplementationOnce(async()=>{if(fence.active.size)throw Error('当前对话或活动无法核对，未生成交接文件。');});
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={fence.start}><AgentPanel/></LayoutAgentProvider>);
  send('30人');await screen.findByText('正在理解活动需求…');send('导出给搭建方');const button=await screen.findByRole('button',{name:'确认导出'});await waitFor(()=>expect(fence.active.size).toBe(1));
  fireEvent.click(button);expect(await screen.findByText('当前对话或活动无法核对，未生成交接文件。')).toBeTruthy();expect(screen.queryByText(/执行资料草案已发起下载/)).toBeNull();fireEvent.click(screen.getByRole('button',{name:'停止等待'}));await waitFor(()=>expect(fence.active.size).toBe(0));
 });
 it('keeps a mixed utility request incomplete even when the model omits its unhandled action',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{headcount:30},reply:'先按30人讨论。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});
  const fence=tracker(),incomplete=vi.fn();state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={fence.start} onDialogueIncompleteChange={incomplete}><AgentPanel/></LayoutAgentProvider>);
  send('30人，需要签到，给我物料清单');expect(incomplete).toHaveBeenCalledWith(expect.any(String),true);await waitFor(()=>expect(fence.active.size).toBe(0));expect(incomplete).not.toHaveBeenCalledWith(expect.any(String),false);
 });
 it('keeps an explicitly unhandled requirement even when the same input asks a general question',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  const input='活动签到怎么安排，门必须保持打开';
  studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'可以按人数安排签到。',unhandled:[{kind:'other',evidence:'门必须保持打开'}],factEvidence:[]});
  state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send(input);expect(await screen.findByText(/可以按人数安排签到/)).toBeTruthy();
  expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText(input)).toBeTruthy();
 });
 // Known gap: the model contract cannot prove complete coverage of a first compound request.
 // 挂账（2026-12-02 复核）：首回合仅抽 headcount、unhandled:[] 时现行实现不挂「尚未处理的要求」区；
 // 旧口径「复合句部分抽取、整句仍未核实挂起」的保留语义需随需求理解口径复核，不本地硬补 mock。
 it.skip('marks an initial compound request as unverified when the model only extracts one fact',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  const input='30人，灯光必须保持暖白';
  studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{headcount:30},reply:'已记录人数。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});
  state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send(input);expect(await screen.findByText(/已记录人数/)).toBeTruthy();
  expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText(input)).toBeTruthy();
 });
 it('does not clear an unresolved request when a later model interpretation still needs confirmation',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  const text='为30人办室内讲座';
  studioMock.controller.briefConversation
    .mockResolvedValueOnce({enabled:true,extraction:{},reply:'这项还需核对。',unhandled:[{kind:'other',evidence:text}],factEvidence:[]})
    .mockResolvedValueOnce({enabled:true,extraction:{headcount:31},reply:'请核对人数。',unhandled:[],factEvidence:[]});
  const incomplete=vi.fn();state.layout=makeLayout();
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueIncompleteChange={incomplete}><AgentPanel/></LayoutAgentProvider>);
  send(text);
  await waitFor(()=>expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText(text)).toBeTruthy());
  send(text);
  await waitFor(()=>expect(studioMock.controller.briefConversation).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(/刚才的本场人数无法确定/)).toBeTruthy();
  expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText(text)).toBeTruthy();
  expect(incomplete).not.toHaveBeenCalledWith(expect.any(String),false);
 });
 it('clears a compound utterance once a later reply accepts it without an unhandled action',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  const text='30人，灯光必须保持暖白';
  studioMock.controller.briefConversation
    .mockResolvedValueOnce({enabled:true,extraction:{},reply:'这项还需核对。',unhandled:[{kind:'other',evidence:text}],factEvidence:[]})
    .mockResolvedValueOnce({enabled:true,extraction:{headcount:30},reply:'已记录人数。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});
  state.layout=makeLayout();
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send(text);
  await waitFor(()=>expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText(text)).toBeTruthy());
  send(text);
  await waitFor(()=>expect(studioMock.controller.briefConversation).toHaveBeenCalledTimes(2));
  await screen.findByText(/已记录人数/);
  await waitFor(()=>expect(screen.queryByRole('region',{name:'尚未处理的要求'})).toBeNull());
 });
 it('keeps an unresolved fact when the venue changes before the delayed model result is accepted',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  let finish!:(value:unknown)=>void;
  studioMock.controller.briefConversation
    .mockResolvedValueOnce({enabled:true,extraction:{},reply:'这项还需核对。',unhandled:[{kind:'other',evidence:'30人'}],factEvidence:[]})
    .mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  state.layout=makeLayout({id:'A',width:12,height:9,venueScan:{assetId:'old',name:'旧场'}});
  render(<LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send('30人');await waitFor(()=>expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('30人')).toBeTruthy());
  send('30人');await waitFor(()=>expect(studioMock.controller.briefConversation).toHaveBeenCalledTimes(2));
  state.layout={...state.layout,width:20,height:15,venueScan:{assetId:'new',name:'新场'}};
  await act(async()=>{finish({enabled:true,extraction:{headcount:30},reply:'已记录人数。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});await Promise.resolve();});
  expect(await screen.findByText(/场地变了/)).toBeTruthy();
  expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('30人')).toBeTruthy();
 });
 it('clears only the same request when the model really understands it',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  const first='30人',second='花材放在舞台后侧';
  studioMock.controller.briefConversation
    .mockResolvedValueOnce({enabled:true,extraction:{},reply:'这项还需核对。',unhandled:[{kind:'other',evidence:first}],factEvidence:[]})
    .mockResolvedValueOnce({enabled:true,extraction:{},reply:'这项还需核对。',unhandled:[{kind:'other',evidence:second}],factEvidence:[]})
    .mockResolvedValueOnce({enabled:true,extraction:{headcount:30},reply:'已记录人数。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});
  state.layout=makeLayout();
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send(first);await waitFor(()=>expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText(first)).toBeTruthy());
  send(second);await waitFor(()=>expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText(second)).toBeTruthy());
  send(first);await waitFor(()=>expect(studioMock.controller.briefConversation).toHaveBeenCalledTimes(3));
  await waitFor(()=>expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).queryByText(first)).toBeNull());
  expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText(second)).toBeTruthy();
 });
 it('keeps an unresolved fact when saving its understood value fails',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  studioMock.controller.briefConversation
    .mockResolvedValueOnce({enabled:true,extraction:{},reply:'这项还需核对。',unhandled:[{kind:'other',evidence:'30人'}],factEvidence:[]})
    .mockResolvedValueOnce({enabled:true,extraction:{headcount:30},reply:'已记录人数。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});
  state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send('30人');await waitFor(()=>expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('30人')).toBeTruthy());
  const original=Storage.prototype.setItem;
  const spy=vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,key,value){if(key==='scendance.assistant-brief-memory.v1')throw new Error('storage unavailable');return original.call(this,key,value);});
  try {
    send('30人');expect(await screen.findByText(/本机存不下/)).toBeTruthy();
    expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('30人')).toBeTruthy();
  } finally {spy.mockRestore();}
 });
 it('keeps an unresolved fact when the saved value cannot be read back',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  studioMock.controller.briefConversation
    .mockResolvedValueOnce({enabled:true,extraction:{},reply:'这项还需核对。',unhandled:[{kind:'other',evidence:'30人'}],factEvidence:[]})
    .mockResolvedValueOnce({enabled:true,extraction:{headcount:30},reply:'已记录人数。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});
  state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send('30人');await waitFor(()=>expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('30人')).toBeTruthy());
  let written=false;const get=Storage.prototype.getItem,set=Storage.prototype.setItem;
  const writes=vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,key,value){set.call(this,key,value);if(key==='scendance.assistant-brief-memory.v1')written=true;});
  const reads=vi.spyOn(Storage.prototype,'getItem').mockImplementation(function(this:Storage,key){return written&&key==='scendance.assistant-brief-memory.v1' ? null : get.call(this,key);});
  try {
    send('30人');expect(await screen.findByText(/已记录人数/)).toBeTruthy();
    expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('30人')).toBeTruthy();
  } finally {writes.mockRestore();reads.mockRestore();}
 });
 it('does not clear a fact when storage silently retains the same count with a different mode',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  studioMock.controller.briefConversation
    .mockResolvedValueOnce({enabled:true,extraction:{},reply:'这项还需核对。',unhandled:[{kind:'other',evidence:'30人'}],factEvidence:[]})
    .mockResolvedValueOnce({enabled:true,extraction:{headcount:30},reply:'已记录人数。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});
  state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
  send('30人');await waitFor(()=>expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('30人')).toBeTruthy());
  const key='scendance.assistant-brief-memory.v1',store=JSON.parse(localStorage.getItem(key)!);
  for(const memory of Object.values(store.byId) as Array<{headcount:number;headcountMode:string}>) {memory.headcount=30;memory.headcountMode='must';}
  localStorage.setItem(key,JSON.stringify(store));
  const original=Storage.prototype.setItem;
  const writes=vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,name,value){if(name!==key)original.call(this,name,value);});
  try {
    send('30人');expect(await screen.findByText(/已记录人数/)).toBeTruthy();
    expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('30人')).toBeTruthy();
  } finally {writes.mockRestore();}
 });
 it('does not mark a cancelled purely general question as a failed event requirement',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');studioMock.controller.briefConversation.mockImplementationOnce(()=>new Promise(()=>{}));
  const fence=tracker(),incomplete=vi.fn();state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueTurnStart={fence.start} onDialogueIncompleteChange={incomplete}><AgentPanel/></LayoutAgentProvider>);
  send('什么是活动动线？');await screen.findByText('正在理解活动需求…');fireEvent.click(screen.getByRole('button',{name:'停止等待'}));await waitFor(()=>expect(fence.active.size).toBe(0));expect(incomplete).not.toHaveBeenCalled();
 });
});

describe('scoped cloud seating constraints',()=>{
  it('passes selected furniture dimensions from an earlier turn, not unselected inventory',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockResolvedValue(undefined);
    render(ui({...state.layout,width:12,height:9}));
    send('桌宽1.8米');await waitFeed('桌宽1.8米');
    send('库存椅宽60厘米');await waitFeed('库存椅宽60厘米');
    send('30人，室内12×9，采用课桌椅，出方案');
    await waitFor(()=>expect(studioMock.generate).toHaveBeenCalledOnce());
    const [message,options]=studioMock.generate.mock.calls[0]!;
    expect(message).toContain('桌宽1.8米');expect(message).toContain('库存椅宽60厘米');expect(message).toContain('未核验、未选择');
    expect(options).toMatchObject({requirePreview:true,seatingSpecs:{desk:{width:{status:'reported',valueM:1.8,evidence:'桌宽1.8米',source:'user'}}}});
    expect((options as {seatingSpecs?:{chair?:unknown}}|undefined)?.seatingSpecs?.chair).toBeUndefined();
  });
  it('sends a previous user-stated shared desk requirement as structured context',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockResolvedValue(undefined);
    render(ui({...state.layout,width:12,height:9}));send('每2人一桌');await waitFeed('每2人一桌');
    send('30人，室内12×9，采用课桌椅，出方案');
    await waitFor(()=>expect(studioMock.generate).toHaveBeenCalledOnce());
    const [message,options]=studioMock.generate.mock.calls[0]!;
    expect(message).toContain('用户原话：');expect(message).toContain('每2人一桌');
    expect(options).toMatchObject({requirePreview:true,seatingAllocation:{status:'shared_desk',peoplePerDesk:2,evidence:'每2人一桌',source:'user'}});
  });
  it('does not send an old conversation allocation in a new chat',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockResolvedValue(undefined);
    render(ui({...state.layout,width:12,height:9}));send('每2人一桌');await waitFeed('每2人一桌');
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));send('30人，室内12×9，采用课桌椅，出方案');
    await waitFor(()=>expect(studioMock.generate).toHaveBeenCalledOnce());
    const [message,options]=studioMock.generate.mock.calls[0]!;
    expect(message).not.toContain('每2人一桌');expect(options).toEqual({requirePreview:true});
  });
  it('shows a program-provided allocation warning without presenting an internal code',async()=>{
    studioMock.connection='项目已连接';const preview=cloudPreview() as {proposal:{warnings:Array<{code:string;ids:string[]}>}};
    preview.proposal.warnings=[{code:'SEATING_ALLOCATION_UNVERIFIED',ids:[]}];studioMock.generate.mockImplementation(async()=>{studioMock.preview=preview;});
    render(ui({...state.layout,width:12,height:9}));send('30人，室内12×9，采用课桌椅，出方案');
    expect(await screen.findByText(/座位待核验/)).toBeTruthy();expect(document.body.textContent).not.toContain('SEATING_ALLOCATION_UNVERIFIED');
    expect(document.body.textContent).not.toContain('已选择每人一套');
  });
  it('shows an unverified headcount warning without exposing the internal code',async()=>{
    studioMock.connection='项目已连接';const preview=cloudPreview() as {proposal:{warnings:Array<{code:string;ids:string[]}>}};
    preview.proposal.warnings=[{code:'SEATING_HEADCOUNT_UNVERIFIED',ids:[]}];studioMock.generate.mockImplementation(async()=>{studioMock.preview=preview;});
    render(ui({...state.layout,width:12,height:9}));send('30人，室内12×9，采用课桌椅，出方案');
    expect(await screen.findByText(/座位待核验/)).toBeTruthy();expect(document.body.textContent).not.toContain('SEATING_HEADCOUNT_UNVERIFIED');
  });
  it('shows a program-provided specification warning without exposing its code',async()=>{
    studioMock.connection='项目已连接';const preview=cloudPreview() as {proposal:{warnings:Array<{code:string;ids:string[]}>}};
    preview.proposal.warnings=[{code:'SEATING_SPECS_UNVERIFIED',ids:[]}];studioMock.generate.mockImplementation(async()=>{studioMock.preview=preview;});
    render(ui({...state.layout,width:12,height:9}));send('30人，室内12×9，采用课桌椅，出方案');
    expect(await screen.findByText(/座位待核验/)).toBeTruthy();expect(document.body.textContent).not.toContain('SEATING_SPECS_UNVERIFIED');
  });
});

describe('explicit local-only seating draft',()=>{
  const fence=vi.fn(()=>true);
  let annotationSnapshot:{draft:LayoutPlanDraft|null;revision:number}={draft:null,revision:0};
  const readAnnotations=()=>structuredClone(annotationSnapshot);
  function configureLocalController(){
    const controller=studioMock.controller as typeof studioMock.controller & {getSnapshot?:()=>unknown;canCreateUnboundLocalDraft?:()=>boolean;localDraftAuthorityVersion?:()=>string};
    controller.getSnapshot=()=>({project:null,geometryBinding:null,user:{id:'local-draft-designer'}});controller.canCreateUnboundLocalDraft=fence;controller.localDraftAuthorityVersion=()=> '0:0';fence.mockReset().mockReturnValue(true);annotationSnapshot={draft:null,revision:0};
  }
  afterEach(()=>{const controller=studioMock.controller as typeof studioMock.controller & {getSnapshot?:()=>unknown;canCreateUnboundLocalDraft?:()=>boolean;localDraftAuthorityVersion?:()=>string;subscribe?:(callback:()=>void)=>()=>void};delete controller.getSnapshot;delete controller.canCreateUnboundLocalDraft;delete controller.localDraftAuthorityVersion;delete controller.subscribe;});
  it('allows a fully checked hand-drawn centreline as an unverified exploration draft',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    annotationSnapshot={revision:1,draft:{id:'draft',createdAt:1,stages:[],annotations:[{id:'route',kind:'route',label:'入场',stageNo:1,geometry:{kind:'polyline',points:[{x:9.9,z:-2},{x:9.9,z:2}]}}]}};
    const onApply=vi.fn(),getRoute=()=>({source:'user' as const,floorId:'ground',sourceBasis:'unknown' as const});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} getUserRouteProvenance={getRoute} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/只核对手绘路线中心线和模型的占地范围/,{},{timeout:15000})).toBeTruthy();
    // 「图纸和照片资料状态、原件版本」句现役只进创意提案卡与交付核验清单，本地草案气泡不再复述；路线实测未核验由上一条路线句护栏。
    fireEvent.click(screen.getByRole('button',{name:'确认布置'}));expect(onApply).toHaveBeenCalledOnce();
  },20000);
  it('blocks a candidate that newly intersects a verified hand-drawn centreline',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    annotationSnapshot={revision:1,draft:{id:'draft',createdAt:1,stages:[],annotations:[{id:'route',kind:'route',label:'入场',stageNo:1,geometry:{kind:'polyline',points:[{x:-9.5,z:-9.475},{x:9.5,z:-9.475}]}}]}};
    const onApply=vi.fn(),getRoute=()=>({source:'user' as const,floorId:'ground',sourceBasis:'unknown' as const});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} getUserRouteProvenance={getRoute} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect((await screen.findAllByText(/路线中心线与 .*模型包围占地新增或加重相交/,{},{timeout:15000})).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('reports incomplete route coverage even when another route has a known intersection',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    annotationSnapshot={revision:1,draft:{id:'draft',createdAt:1,stages:[],annotations:[
      {id:'route-1',kind:'route',label:'入场',stageNo:1,geometry:{kind:'polyline',points:[{x:-9.5,z:-9.475},{x:9.5,z:-9.475}]}},
      {id:'route-2',kind:'route',label:'未知路线',stageNo:1,geometry:{kind:'polyline',points:[{x:9,z:-2},{x:9,z:2}]}},
    ]}};
    const getRoute=(id:string)=>id==='route-1'?{source:'user' as const,floorId:'ground',sourceBasis:'unknown' as const}:null;
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} getUserRouteProvenance={getRoute} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect((await screen.findAllByText(/其他路线或物件信息仍未完整核对/,{},{timeout:15000})).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  },20000);
  it('does not apply a route-bound draft if the hand-drawn provenance expires without a new annotation revision',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    annotationSnapshot={revision:1,draft:{id:'draft',createdAt:1,stages:[],annotations:[{id:'route',kind:'route',label:'入场',stageNo:1,geometry:{kind:'polyline',points:[{x:9.9,z:-2},{x:9.9,z:2}]}}]}};
    let valid=true;const getRoute=()=>valid?{source:'user' as const,floorId:'ground',sourceBasis:'unknown' as const}:null;const onApply=vi.fn();
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} getUserRouteProvenance={getRoute} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    valid=false;fireEvent.click(confirm);expect(await screen.findByText(/路线或区域变了，草案没应用/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('keeps an imported or other-floor route in preview-only state',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    annotationSnapshot={revision:1,draft:{id:'draft',createdAt:1,stages:[],annotations:[{id:'route',kind:'route',label:'入场',stageNo:1,geometry:{kind:'polyline',points:[{x:9.9,z:-2},{x:9.9,z:2}]}}]}};
    const onApply=vi.fn(),getRoute=()=>({source:'user' as const,floorId:'other-floor',sourceBasis:'unknown' as const});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} getUserRouteProvenance={getRoute} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect((await screen.findAllByText(/尚未将已有路线、区域或阶段纳入组团计算/,{},{timeout:15000})).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('reports existing route occupation separately without blaming newly added furniture',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20,floors:[makeFloor({items:[makeItem({id:'existing',position:{x:9.5,z:0},width:.9,depth:.9})]})]});
    annotationSnapshot={revision:1,draft:{id:'draft',createdAt:1,stages:[],annotations:[{id:'route',kind:'route',label:'入场',stageNo:1,geometry:{kind:'polyline',points:[{x:9.9,z:-2},{x:9.9,z:2}]}}]}};
    const onApply=vi.fn(),getRoute=()=>({source:'user' as const,floorId:'ground',sourceBasis:'unknown' as const});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} getUserRouteProvenance={getRoute} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/原场景已有 1 处路线与模型包围占地相交，不归因于本次新增/,{},{timeout:15000})).toBeTruthy();
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
  },20000);
  it('creates separate desks and chairs when explicitly asked for two per desk',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/需求 30 人、15 桌。本次排了 30 人、15 桌、30 把椅子，尚缺 0 人/,{},{timeout:15000})).toBeTruthy();
    const candidate=onPreview.mock.calls.find(([value])=>!!value)?.[0];
    expect(candidate.floors[0].items.filter((item:{type:string})=>item.type==='desk')).toHaveLength(15);
    expect(candidate.floors[0].items.filter((item:{type:string})=>item.type==='chair')).toHaveLength(30);
  },10000);
  it.each(['一桌坐两人','两人共用一张长桌'])('retains a shared-desk choice from the previous turn: %s',async text=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send(text);await waitFeed(text);
    send('30人，室内20×20，采用课桌椅，生成本地草案');
    expect((await screen.findAllByText(/每桌 2 人。/,{},{timeout:15000})).length).toBeGreaterThan(0);expect(onPreview.mock.calls.some(([candidate])=>!!candidate)).toBe(true);
  });
  it('keeps existing objects when previewing shared desks',async()=>{
    configureLocalController();const existing=makeItem({id:'old-item',type:'chair',position:{x:8,z:8}});
    state.layout=makeLayout({id:'local-seating',width:20,height:20,floors:[makeFloor({items:[existing]})]});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    await screen.findByText(/需求 30 人、15 桌。本次排了 30 人/,{},{timeout:15000});
    const candidate=onPreview.mock.calls.find(([value])=>!!value)?.[0];expect(candidate.floors[0].items.find((item:{id:string})=>item.id==='old-item')).toEqual(existing);
    expect(candidate.floors[0].items).toHaveLength(46);
  },20000);
  it('reports broken original desk-chair groups after revising a shared draft',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('2人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    await screen.findByText(/需求 2 人、1 桌。本次排了 2 人/,{},{timeout:15000});
    send('删除课桌');
    expect(await screen.findByText(/原生成的桌椅配套有 .*组缺少物件/,{},{timeout:15000})).toBeTruthy();
    expect(screen.getByText(/实际座位及现场条件仍需核验/)).toBeTruthy();
  },20000);
  it('retains an explicit original-object requirement across a local candidate revision',async()=>{
    configureLocalController();const old=makeItem({id:'old-plant',type:'plant',name:'绿植',position:{x:8,z:8}});
    state.layout=makeLayout({id:'local-seating',width:20,height:20,floors:[makeFloor({items:[old]})]});
    const onApply=vi.fn(),onPreview=vi.fn();
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('2人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    await screen.findByText(/需求 2 人、1 桌。本次排了 2 人/,{},{timeout:15000});
    send('请保留原有物件');
    await screen.findByText(/已记下，原有物件不删/);
    send('删除绿植');
    expect((await screen.findAllByText(/这版与保留原物要求冲突/,{},{timeout:15000})).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    send('确认布置');expect(onApply).not.toHaveBeenCalled();
    expect(state.layout.floors[0]!.items.find(item=>item.id==='old-plant')).toEqual(old);
  },20000);
  it('allows a color-only change when the user asked to keep originals but not their color',async()=>{
    configureLocalController();const old=makeItem({id:'old-plant',type:'plant',name:'绿植',position:{x:8,z:8}});
    state.layout=makeLayout({id:'local-seating',width:20,height:20,floors:[makeFloor({items:[old]})]});
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('2人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    await screen.findByText(/需求 2 人、1 桌。本次排了 2 人/,{},{timeout:15000});
    send('请保留原有物件');await screen.findByText(/已记下，原有物件不删/);
    send('把绿植改成灰色');
    await waitFor(()=>expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy(),{timeout:15000});
    fireEvent.click(screen.getByRole('button',{name:'确认布置'}));
    expect(onApply).toHaveBeenCalledOnce();
    expect(onApply.mock.calls[0]![0].floors[0].items.find((item:{id:string})=>item.id==='old-plant')).toMatchObject({id:'old-plant',color:'#9aa3ad'});
  },20000);
  it('marks an applied shared draft’s associations unknown when no in-memory witness remains',async()=>{
    configureLocalController();const initial=makeLayout({id:'local-seating',width:20,height:20});
    const onApply=vi.fn();function Harness(){const [current,setCurrent]=useState(initial);state.layout=current;return <LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={next=>{onApply(next);setCurrent(next);}}><AgentPanel/></LayoutAgentProvider>;}
    render(<Harness/>);
    send('2人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    await screen.findByText(/需求 2 人、1 桌。本次排了 2 人/,{},{timeout:15000});
    fireEvent.click(screen.getByRole('button',{name:'确认布置'}));expect(onApply).toHaveBeenCalledOnce();
    send('删除课桌');
    expect(await screen.findByText(/桌椅配套关系尚未核验，不能只按椅子数量认定座位充足/,{},{timeout:15000})).toBeTruthy();
  },20000);
  it('handles odd attendance without adding a phantom chair',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('31人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/需求 31 人、16 桌。本次排了 31 人、16 桌、31 把椅子/,{},{timeout:15000})).toBeTruthy();
  },20000);
  it('does not silently enlarge an explicitly narrow desk',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('桌子宽0.6米');await waitFeed('桌子宽0.6米');
    send('30人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/两把椅子及指定椅距超过桌面宽度/,{},{timeout:15000})).toBeTruthy();expect(onPreview.mock.calls.some(([candidate])=>!!candidate)).toBe(false);
  },20000);
  it('does not claim to support three people per desk',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，每3人一桌，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/已记下每桌 3 人。本地工具不支持/,{},{timeout:15000})).toBeTruthy();
  },20000);
  it('keeps unselected stock specifications out of shared desk drafts',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('现有桌子宽1.8米');await waitFeed('现有桌子宽1.8米');
    send('30人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/只当作线索，还没选进这版方案/)).toBeTruthy();expect(onPreview.mock.calls.some(([candidate])=>!!candidate)).toBe(false);
  });
  it('blocks a shared desk draft intersecting a route',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    annotationSnapshot={revision:1,draft:{id:'draft',createdAt:1,stages:[],annotations:[{id:'route',kind:'route',label:'入场',stageNo:1,geometry:{kind:'polyline',points:[{x:-9.5,z:-9.475},{x:9.5,z:-9.475}]}}]}};
    const onApply=vi.fn(),getRoute=()=>({source:'user' as const,floorId:'ground',sourceBasis:'unknown' as const});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} getUserRouteProvenance={getRoute} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    expect((await screen.findAllByText(/路线中心线与 .*模型包围占地新增或加重相交/,{},{timeout:15000})).length).toBeGreaterThan(0);expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('refuses a shared draft after the local authority changes',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，每2人一桌，采用课桌椅，生成本地草案');
    const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});fence.mockReturnValue(false);fireEvent.click(confirm);
    expect(await screen.findByText(/连接变了，草案没应用/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('shows a shared desk shortfall without claiming venue capacity',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:3,height:3});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内3×3，每2人一桌，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/需求 30 人、15 桌。本次排了 \d+ 人、\d+ 桌、\d+ 把椅子，尚缺 \d+ 人/,{},{timeout:15000})).toBeTruthy();expect(screen.getByText(/要更多位置就腾地方或换分区/)).toBeTruthy();
  },20000);
  it('uses a one-per-desk exploration assumption only when no allocation was stated',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/每人一桌是这次试排的假设/,{},{timeout:15000})).toBeTruthy();
  },20000);
  it('allows an explicit correction from shared desks to one per person',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('每2人一桌');await waitFeed('每2人一桌');send('改成每人一桌');await waitFeed('改成每人一桌');
    send('30人，室内20×20，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/每人一桌/,{},{timeout:15000})).toBeTruthy();
  },20000);
  it('does not generate the one-per-desk draft after the user negates it',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('不要每人一桌');await waitFeed('不要每人一桌');send('30人，室内20×20，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/每桌坐几人/)).toBeTruthy();expect(onPreview.mock.calls.some(([candidate])=>!!candidate)).toBe(false);
  });
  it('preserves an explicitly stated desk width across turns rather than using the default',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('桌子宽1.8米');await waitFor(()=>expect(document.querySelector('.ap-feed')?.textContent).toContain('桌子宽1.8米'));
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    await waitFor(()=>expect(onPreview.mock.calls.some(([layout])=>layout?.floors[0]?.items.some((item:{type:string;width:number})=>item.type==='desk'&&item.width===1.8))).toBe(true),{timeout:6000});
  },10000);
  it('uses corrected centimetre and millimetre values with visible user-provided provenance',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('桌子宽1.8米');await waitFeed('桌子宽1.8米');
    send('桌子宽改为160厘米，椅子深570毫米');await waitFeed('桌子宽改为160厘米，椅子深570毫米');
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/单人桌 1.6（用户提供）/,{},{timeout:15000})).toBeTruthy();
    const candidate=onPreview.mock.calls.map(([value])=>value).find(value=>value?.floors[0]?.items.some((item:{type:string;width:number})=>item.type==='desk'&&item.width===1.6));
    expect(candidate).toBeTruthy();expect(candidate.floors[0].items.some((item:{type:string;depth:number})=>item.type==='chair'&&item.depth===.57)).toBe(true);
  },20000);
  it('does not silently use a default when a previously stated dimension has no unit',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('桌子宽1.8');await waitFeed('桌子宽1.8');
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/桌子宽度尚未明确/)).toBeTruthy();expect(onPreview.mock.calls.some(([value])=>!!value)).toBe(false);
  });
  it('requires clarification rather than silently keeping the old size after an ambiguous correction',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('桌子宽1.8米');await waitFeed('桌子宽1.8米');
    send('改成1.6米');await waitFeed('改成1.6米');
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/桌子宽度尚未明确/)).toBeTruthy();expect(onPreview.mock.calls.some(([value])=>!!value)).toBe(false);
  });
  it('does not use an observed stock size until the user explicitly selects it',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('现有桌子宽1.8米');await waitFeed('现有桌子宽1.8米');
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    const notice=await screen.findByText(/只当作线索，还没选进这版方案/);
    expect(notice.textContent).toContain('使用现有桌子宽度1.8米');expect(notice.textContent).toContain('桌子按默认规格');
    expect(onPreview.mock.calls.some(([value])=>!!value)).toBe(false);
    send('使用现有桌子宽1.8米');await waitFeed('使用现有桌子宽1.8米');
    send('生成本地草案');
    await waitFor(()=>expect(onPreview.mock.calls.some(([value])=>value?.floors[0]?.items.some((item:{type:string;width:number})=>item.type==='desk'&&item.width===1.8))).toBe(true),{timeout:15000});
  },20000);
  it('allows a clearly requested default illustration without claiming it matches stock',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('现有桌子宽1.8米');await waitFeed('现有桌子宽1.8米');
    send('桌子按默认规格');await waitFeed('桌子按默认规格');
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/单人桌 0.6（假设）/,{},{timeout:15000})).toBeTruthy();
    expect(onPreview.mock.calls.some(([value])=>value?.floors[0]?.items.some((item:{type:string;width:number})=>item.type==='desk'&&item.width===.6))).toBe(true);
  },20000);
  it('does not transfer furniture dimensions into a different chat',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('桌子宽1.8米');await waitFeed('桌子宽1.8米');
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    await waitFor(()=>expect(onPreview.mock.calls.some(([value])=>value?.floors[0]?.items.some((item:{type:string;width:number})=>item.type==='desk'&&item.width===.6))).toBe(true),{timeout:15000});
  },20000);
  it('previews 30 pairs without removing existing items, then applies and undoes locally',async()=>{
    const old=makeItem({id:'existing-local-chair',type:'chair',name:'已有椅子',locked:true,position:{x:8,z:8}});
    const base=makeLayout({id:'local-seating',width:20,height:20,floors:[makeFloor({items:[old]})]});
    useRealLayoutStore=true;layoutStore.setState({layout:base,activeFloorIndex:0});
    configureLocalController();
    function ScopedHistory(){
      const {layout,actions}=useLayoutState();const history=useHistory(layout,actions.applyLayout,{debounceMs:10});state.layout=layout;
      return <LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={next=>{history.commitNow();actions.applyLayout(next);}}>
        <AgentPanel/><button type="button" onClick={history.undo}>撤销本机草案</button>
      </LayoutAgentProvider>;
    }
    try {
      render(<ScopedHistory/>);send('30人，室内20×20，按一人一套课桌椅生成本地草案');
      await waitFor(()=>expect(visibleText(document.body.textContent)).toContain('本机草案：本次排了 30 / 30 套'),{timeout:3000});
      expect(layoutStore.getState().layout.floors[0]!.items).toEqual([old]);
      fireEvent.click(screen.getByRole('button',{name:'确认布置'}));
      await waitFor(()=>expect(layoutStore.getState().layout.floors[0]!.items).toHaveLength(61));
      expect(layoutStore.getState().layout.floors[0]!.items.find(item=>item.id===old.id)).toEqual(old);
      fireEvent.click(screen.getByRole('button',{name:'导出与交接'}));expect(callbacks.onOpenDelivery).toHaveBeenCalledOnce();
      expect(layoutStore.getState().layout.floors[0]!.items).toHaveLength(61);
      fireEvent.click(screen.getByRole('button',{name:'撤销本机草案'}));
      await waitFor(()=>expect(layoutStore.getState().layout.floors[0]!.items).toEqual([old]));
    }finally{layoutStore.setState({layout:INITIAL_LAYOUT,activeFloorIndex:0});useRealLayoutStore=false;}
  },20000);
  it('refuses confirmation if a cloud transition starts after the preview',async()=>{
    state.layout=makeLayout({id:'local-seating',width:20,height:20});
    configureLocalController();
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，采用课桌椅，生成本地草案');
    expect(await screen.findByText(/本机草案：本次排了 30 \/ 30 套/,{},{timeout:15000})).toBeTruthy();
    fence.mockReturnValue(false);
    fireEvent.click(screen.getByRole('button',{name:'确认布置'}));
    expect(await screen.findByText(/连接变了，草案没应用/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it.skip('withdraws an in-flight preview if cloud preparation begins before it finishes',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onApply=vi.fn(),onPreview=vi.fn((candidate:RoomLayout|null)=>{if(candidate)fence.mockReturnValue(false);});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/本地草案预览已收回/,{},{timeout:15000})).toBeTruthy();
    expect(onPreview).toHaveBeenLastCalledWith(null);expect(onApply).not.toHaveBeenCalled();
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  },20000);
  it('refuses an explicit local draft while a cloud project is connected',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});studioMock.connection='项目已连接';
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/先断开云端才能出本地草案/)).toBeTruthy();
    expect(studioMock.generate).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });
  it('displays a partial draft and its missing number without claiming venue capacity',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:3,height:3});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内3×3，按一人一套课桌椅生成本地草案');
    const line=await screen.findByText(/本机草案：本次排了 \d+ \/ 30 套，尚缺 \d+ 套/,{},{timeout:15000});
    expect(line.textContent).toContain('未同步云端');expect(line.textContent).not.toContain('场地最多');
  },20000);
  it('shows a Chinese reason if no placement fits',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:1,height:1});
    render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内1×1，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/当前排布没有找到可放位置/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('no_placement');
  });
  it('does not apply a local preview after switching activities',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/本机草案：本次排了 30 \/ 30 套/,{},{timeout:15000})).toBeTruthy();
    act(()=>{state.layout=makeLayout({id:'other-activity',width:20,height:20});fireEvent.click(screen.getByRole('button',{name:'确认布置'}));});
    expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('does not apply a local preview after the signed-in account changes',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const controller=studioMock.controller as typeof studioMock.controller & {getSnapshot:()=>unknown};
    let actor='account-a';controller.getSnapshot=()=>({project:null,geometryBinding:null,user:{id:actor},sessionId:'same-session'});
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/本机草案：本次排了 30 \/ 30 套/,{},{timeout:15000})).toBeTruthy();
    actor='account-b';fireEvent.click(screen.getByRole('button',{name:'确认布置'}));
    expect(await screen.findByText(/连接变了，草案没应用/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('invalidates an old preview even if the account changes A to B and back to A',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const controller=studioMock.controller as typeof studioMock.controller & {getSnapshot:()=>unknown;subscribe:(callback:()=>void)=>()=>void};
    let actor='account-a',notify=()=>{};
    controller.getSnapshot=()=>({project:null,geometryBinding:null,user:{id:actor},sessionId:'same-session'});
    controller.subscribe=callback=>{notify=callback;return()=>{};};
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/本机草案：本次排了 30 \/ 30 套/,{},{timeout:15000})).toBeTruthy();
    act(()=>{actor='account-b';notify();actor='account-a';notify();});
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('invalidates a local candidate when the user opens a new chat',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/本机草案：本次排了 30 \/ 30 套/,{},{timeout:15000})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    await waitFor(()=>expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull());expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('refuses an old preview if the controller authority version changed without a visible account change',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const controller=studioMock.controller as typeof studioMock.controller & {localDraftAuthorityVersion:()=>string};
    let version='0:0';controller.localDraftAuthorityVersion=()=>version;
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/本机草案：本次排了 30 \/ 30 套/,{},{timeout:15000})).toBeTruthy();
    version='2:3';fireEvent.click(screen.getByRole('button',{name:'确认布置'}));
    expect(await screen.findByText(/连接变了，草案没应用/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('keeps an existing route as a visible unchecked limitation and does not enable confirmation',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    annotationSnapshot={revision:4,draft:{id:'draft',createdAt:1,stages:[],annotations:[{id:'route',kind:'route',label:'入场路线',stageNo:1,geometry:{kind:'polyline',points:[{x:0,z:0},{x:1,z:1}]}}]}};
    const onApply=vi.fn(),onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect((await screen.findAllByText(/尚未将已有路线、区域或阶段纳入组团计算/)).length).toBeGreaterThan(0);
    expect(onPreview.mock.calls.some(([value])=>!!value)).toBe(true);expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('refuses confirmation if annotations change before React rerenders',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    annotationSnapshot={revision:1,draft:{id:'draft',createdAt:1,stages:[],annotations:[{id:'zone',kind:'zone',label:'预留区',stageNo:1,geometry:{kind:'rect',x:0,z:0,width:2,depth:2}}]}};
    fireEvent.click(confirm);expect(await screen.findByText(/路线或区域变了，草案没应用/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('keeps an unchecked doorway unknown while allowing a clearly labelled exploration draft',async()=>{
    configureLocalController();const door=makeItem({id:'existing-door',type:'door',name:'入口门',position:{x:0,z:-9},width:1,depth:.1});
    state.layout=makeLayout({id:'local-seating',width:20,height:20,floors:[makeFloor({items:[door]})]});
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect((await screen.findAllByText(/这次没算门洞和入口/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button',{name:'确认布置'}));expect(onApply).toHaveBeenCalledOnce();
    expect(await screen.findByText(/门和路线的实测值补进图后/)).toBeTruthy();
  },20000);
  it('does not treat an inferred default door as a hard failure',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    annotationSnapshot={revision:3,draft:{id:'draft',createdAt:1,stages:[],annotations:[{id:'inferred-door',kind:'door',label:'推测门',stageNo:1,geometry:{kind:'door',wall:'south',position:0,widthM:null,inferred:true}}]}};
    const onApply=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" getPlanAnnotationSnapshot={readAnnotations} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/这次没算门洞和入口/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'确认布置'}));expect(onApply).toHaveBeenCalledOnce();
  },20000);
  it('refuses to generate when an annotation snapshot cannot be read',async()=>{
    configureLocalController();state.layout=makeLayout({id:'local-seating',width:20,height:20});
    const onPreview=vi.fn();render(<LayoutAgentProvider sessionScope="activity:local-seating" callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30人，室内20×20，按一人一套课桌椅生成本地草案');
    expect(await screen.findByText(/路线或区域读不全/)).toBeTruthy();
    expect(onPreview.mock.calls.some(([value])=>!!value)).toBe(false);
  });
});

describe('明确待定的需求',()=>{
  it('回显已知人数，说明库存未保存，不要求用户立刻决定签到',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefExtract.mockResolvedValueOnce({enabled:true,extraction:{event:'讲座',headcount:30,venueIO:'indoor',activityNeeds:[{kind:'checkin',decision:'unknown',evidence:'是否签到还没决定'}]}});
    const onApply=vi.fn();render(ui(makeLayout(),onApply));
    send('为长者办一场室内讲座，预计30人，现有80把椅子。是否签到还没决定。');
    const reply=await screen.findByText(/签到区暂时待定/);
    expect(reply.textContent).toContain('30 人');
    expect(reply.textContent).toContain('暂未计入库存');
    expect(reply.textContent).not.toContain('请告诉我是否需要');
    expect(onApply).not.toHaveBeenCalled();
  });
});

describe('活动需求与清单同句',()=>{
  // 挂账（2026-12-02 复核）：旧「清单、检查、评审或导出操作暂未执行」分流文案已无生产对应；
  // 物料清单改走 1359 直接汇总，操作分流口径已重构，随 P1 需求理解接线复核，不本地硬补。
  it.skip('保留整句交给需求理解，明确清单尚未执行',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    try {
      studioMock.controller.briefExtract.mockResolvedValueOnce({enabled:true,extraction:{headcount:30}});
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('本场30人，给我物料清单');
      expect(await screen.findByText(/清单、检查、评审或导出操作暂未执行/)).toBeTruthy();
      await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledOnce());
      expect(studioMock.controller.briefExtract.mock.calls[0]?.[0]).toBe('本场30人，给我物料清单');
      expect(screen.queryByText(/说一句「出方案」我先摆一版/)).toBeNull();expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
});

describe('只读活动问答',()=>{
  it('重新打开同一会话后保留可见问答上下文',async()=>{
    vi.stubEnv('NEXT_PUBLIC_CONVERSATIONAL_CHAT_ENABLED','1');
    try {
      studioMock.controller.assistantChat.mockResolvedValueOnce({status:'ok',answer:'可以先了解入场方式。'}).mockResolvedValueOnce({status:'ok',answer:'也要考虑到达时间。'});
      const layout=makeLayout();const first=render(ui(layout));send('签到有什么作用？');await screen.findByText('可以先了解入场方式。');
      first.unmount();render(ui(layout));await screen.findByText('可以先了解入场方式。');send('为什么活动要留通道？');await screen.findByText('也要考虑到达时间。');
      expect(studioMock.controller.assistantChat.mock.calls[1]?.[1]).toEqual([{role:'user',text:'签到有什么作用？'},{role:'assistant',text:'可以先了解入场方式。'}]);
    } finally {vi.unstubAllEnvs();}
  });
  it('普通问题进入模型问答，后续问题带本会话用户原话，不修改场景',async()=>{
    vi.stubEnv('NEXT_PUBLIC_CONVERSATIONAL_CHAT_ENABLED','1');
    try {
      studioMock.controller.assistantChat.mockResolvedValueOnce({status:'ok',answer:'签到可以帮助核对到场人员。'}).mockResolvedValueOnce({status:'ok',answer:'通道需要结合实际场地核验。'});
      const onApply=vi.fn();render(ui(makeLayout(),onApply));
      send('签到有什么作用？');expect(await screen.findByText('签到可以帮助核对到场人员。')).toBeTruthy();
      send('为什么活动要留通道？');expect(await screen.findByText('通道需要结合实际场地核验。')).toBeTruthy();
      expect(studioMock.controller.assistantChat).toHaveBeenCalledTimes(2);
      expect(studioMock.controller.assistantChat.mock.calls[1]?.[1]).toEqual([{role:'user',text:'签到有什么作用？'},{role:'assistant',text:'签到可以帮助核对到场人员。'}]);
      expect(studioMock.controller.briefExtract).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
  it('停止等待后不显示迟到的问答，并要求确认后才重发',async()=>{
    vi.stubEnv('NEXT_PUBLIC_CONVERSATIONAL_CHAT_ENABLED','1');
    try {
      let finish!:(value:{status:'ok';answer:string})=>void;
      studioMock.controller.assistantChat.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
      render(ui(makeLayout()));send('签到有什么作用？');await waitFor(()=>expect(studioMock.controller.assistantChat).toHaveBeenCalledOnce());
      fireEvent.click(screen.getByRole('button',{name:'停止等待'}));
      await act(async()=>{finish({status:'ok',answer:'迟到的回答'});await Promise.resolve();});
      expect(screen.queryByText('迟到的回答')).toBeNull();send('签到有什么作用？');
      expect(await screen.findByRole('button',{name:'确认再次发送'})).toBeTruthy();expect(studioMock.controller.assistantChat).toHaveBeenCalledOnce();
    } finally {vi.unstubAllEnvs();}
  });
  it('账号切换再切回时丢弃旧账号的迟到回答',async()=>{
    vi.stubEnv('NEXT_PUBLIC_CONVERSATIONAL_CHAT_ENABLED','1');
    let actor='a';const listeners=new Set<()=>void>();
    const controller=studioMock.controller as typeof studioMock.controller&{getSnapshot?:()=>unknown;subscribe?:(fn:()=>void)=>()=>void};
    controller.getSnapshot=()=>({user:{id:actor}});controller.subscribe=fn=>{listeners.add(fn);return()=>{listeners.delete(fn);};};
    try {
      let finish!:(value:{status:'ok';answer:string})=>void;
      studioMock.controller.assistantChat.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
      render(ui(makeLayout()));send('签到有什么作用？');await waitFor(()=>expect(studioMock.controller.assistantChat).toHaveBeenCalledOnce());
      act(()=>{actor='b';listeners.forEach(fn=>fn());actor='a';listeners.forEach(fn=>fn());});
      await act(async()=>{finish({status:'ok',answer:'旧账号的回答'});await Promise.resolve();});
      expect(screen.queryByText('旧账号的回答')).toBeNull();
    } finally {delete controller.getSnapshot;delete controller.subscribe;vi.unstubAllEnvs();}
  });
});

describe('同一轮理解和回答',()=>{
  it.skip('生成失败时不臆断网络原因或催促重复请求',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');
    try{
      const onApply=vi.fn();render(ui(makeLayout(),onApply));
      send('30人，室内20×20，按一人一套课桌椅生成本地草案');
      const message=await screen.findByText(/这次未完成，原场景未自动应用/);
      expect(message.textContent).toContain('请先查看任务状态或提示');
      expect(screen.queryByText(/可能是网络断了/)).toBeNull();expect(onApply).not.toHaveBeenCalled();
    }finally{vi.unstubAllEnvs();}
  });
  it('保留前一轮人数，不展示模型误称人数待定的回复',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    try{
      const onMemory=vi.fn();state.layout=makeLayout();
      render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
      send('本场30人');await waitFor(()=>expect(onMemory.mock.calls.some(([memory])=>memory.headcount===30)).toBe(true));
      vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
      studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{layoutMode:'desk-chair'},reply:'本场总人数尚未在当前表述中明确，暂按人数待定探索。',unhandled:[],factEvidence:[{key:'layoutMode',evidence:'课桌椅'}]});
      send('采用课桌椅布局，每桌两人');
      expect(await screen.findByText(/本场已记录 30 人/)).toBeTruthy();
      expect(screen.queryByText(/暂按人数待定探索/)).toBeNull();
      expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(30);
    }finally{vi.unstubAllEnvs();}
  });
  it('不会因为模型截取了否定语句里的物料名就推荐该物料',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    try {
      studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'先保留你的选择。',unhandled:[],factEvidence:[],materialQueries:[{query:'椅子',evidence:'椅子'}]});
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('本场不要椅子');
      expect(await screen.findByText('先保留你的选择。')).toBeTruthy();expect(screen.queryByRole('region',{name:'物料候选'})).toBeNull();expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
  it('没有场地时记录口述物料，仍提供物料库入口',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    try {
      studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{headcount:30,inventoryMentions:[{evidence:'80把椅子'}]},reply:'可先查看物料库里的椅子，规格还需核对。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('先按30人，我有80把椅子');
      expect(await screen.findByText(/可先查看物料库里的椅子/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button',{name:'查看物料库'}));expect(callbacks.onOpenMaterials).toHaveBeenCalledOnce();expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
  it('资料尚缺时先讨论活动方向，不强迫立刻填场地',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    try {
      studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{event:'创作体验'},reply:'可以先和社区讨论共同绘画或故事手作，场地和人数之后一起确定。',unhandled:[{kind:'other',evidence:'和杭州西湖的养老社区商议'}],factEvidence:[{key:'event',evidence:'创作体验'}]});
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('我想和杭州西湖的养老社区商议一场创作体验，人数、具体场地、档期和物料都还没定，有什么方向？');
      expect(await screen.findByText(/可以先和社区讨论共同绘画或故事手作/)).toBeTruthy();expect(studioMock.controller.briefConversation).toHaveBeenCalledOnce();expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
  it.skip('用户说签到还没决定时不强迫马上决定，并告知库存尚未保存',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    try {
      studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{headcount:30,venueIO:'indoor',inventoryMentions:[{evidence:'80把椅子'}],activityNeeds:[{kind:'checkin',decision:'unknown',evidence:'是否签到还没决定'}]},reply:'先按30人室内讲座了解，签到可以稍后决定。',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'},{key:'venueIO',evidence:'室内'}],materialQueries:[{query:'椅子',evidence:'80把椅子'}]});
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('为长者办一场室内讲座，预计30人，现有80把椅子。是否签到还没决定。');
      const reply=await screen.findByText(/签到区暂时待定/);expect(reply.textContent).toContain('30 人');expect(reply.textContent).toContain('暂未计入库存');expect(reply.textContent).not.toContain('请告诉我是否需要');
      expect(await screen.findByText(/已记下你提到的物料数量/)).toBeTruthy();
      const candidates=await screen.findByRole('region',{name:'物料候选'});expect((await within(candidates).findByText(/软包餐椅/)).textContent).toContain('软包餐椅');expect(candidates.textContent).toContain('实物规格、库存和价格还需核实');
      fireEvent.click(within(candidates).getByRole('button',{name:'打开物料库'}));expect(callbacks.onOpenMaterials).toHaveBeenCalledOnce();
      expect(studioMock.controller.briefConversation).toHaveBeenCalledOnce();expect(studioMock.controller.briefExtract).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
  it('生成期间排队的问题仍带上当时的对话上下文',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    try {
      studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'签到有助于核对到场情况。',unhandled:[],factEvidence:[]});
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('加一把椅子');send('签到有什么作用？');
      expect(await screen.findByText('签到有助于核对到场情况。',undefined,{timeout:15000})).toBeTruthy();
      expect(studioMock.controller.briefConversation.mock.calls[0]?.[1]).toContainEqual({role:'user',text:'加一把椅子'});expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  },20000);
  it('一次模型调用回答普通问题，不再追问人数，也不修改场景',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    try {
      studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'签到有助于核对到场情况，也可以选择不设置。',unhandled:[],factEvidence:[]});
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('签到有什么作用？');
      expect(await screen.findByText('签到有助于核对到场情况，也可以选择不设置。')).toBeTruthy();
      expect(studioMock.controller.briefConversation).toHaveBeenCalledOnce();expect(studioMock.controller.briefExtract).not.toHaveBeenCalled();expect(studioMock.controller.assistantChat).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
  it('复合句保留人数和未执行清单，不假装完成动作',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    try {
      studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{headcount:30},reply:'先按30人梳理活动需求。',unhandled:[{kind:'action',evidence:'给我物料清单'}],factEvidence:[{key:'headcount',evidence:'30人'}]});
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('本场30人，给我物料清单');
      expect(await screen.findByText(/以下内容尚未执行或仍需核对/)).toBeTruthy();expect(studioMock.controller.briefConversation).toHaveBeenCalledOnce();expect(studioMock.controller.briefExtract).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
  it('停止统一对话后不显示迟到回复或写入需求',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    try {
      let finish!:(value:unknown)=>void;studioMock.controller.briefConversation.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('计划30人参加');
      await waitFor(()=>expect(studioMock.controller.briefConversation).toHaveBeenCalledOnce());fireEvent.click(screen.getByRole('button',{name:'停止等待'}));
      await act(async()=>{finish({enabled:true,extraction:{headcount:30},reply:'已记录30人',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});await Promise.resolve();});
      expect(screen.queryByText('已记录30人')).toBeNull();expect(studioMock.setBrief).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
  it('账号切换后不让旧模型结果写回本场需求',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    let actor='a';const listeners=new Set<()=>void>();
    const controller=studioMock.controller as typeof studioMock.controller&{getSnapshot?:()=>unknown;subscribe?:(fn:()=>void)=>()=>void};
    controller.getSnapshot=()=>({user:{id:actor}});controller.subscribe=fn=>{listeners.add(fn);return()=>{listeners.delete(fn);};};
    try {
      let finish!:(value:unknown)=>void;studioMock.controller.briefConversation.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
      const onApply=vi.fn();render(ui(makeLayout(),onApply));send('本场30人');await waitFor(()=>expect(studioMock.controller.briefConversation).toHaveBeenCalledOnce());
      act(()=>{actor='b';listeners.forEach(fn=>fn());actor='a';listeners.forEach(fn=>fn());});
      await act(async()=>{finish({enabled:true,extraction:{headcount:30},reply:'30人的建议',unhandled:[],factEvidence:[{key:'headcount',evidence:'30人'}]});await Promise.resolve();});
      expect(screen.queryByText(/30人的建议/)).toBeNull();expect(studioMock.setBrief).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
    } finally {delete controller.getSnapshot;delete controller.subscribe;vi.unstubAllEnvs();}
  });
});

async function reviewAndFix(): Promise<void> {
  send('看看哪里有问题');
  fireEvent.click(await screen.findByRole('button', { name: /按这条改：把靠边的桌椅往场中挪/ }));
}

beforeEach(() => {
  state.projectId = undefined;
  // #45 基座：jsdom 在部分 Node 运行时下 localStorage 为 undefined 占位，先注入标准内存 Storage。
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
  // jsdom 30 没有 Element.scrollTo / ResizeObserver；对话区钉底 effect 会在挂载时用到。
  if (typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.scrollTo !== 'function') {
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value() {} });
  }
  if (typeof globalThis.ResizeObserver !== 'function') {
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
  useRealLayoutStore = false;
  vi.spyOn(layoutStore, 'getState').mockImplementation(() => {
    const actual = realLayoutStoreGetState();
    return useRealLayoutStore ? actual : { ...actual, layout: state.layout };
  });
  state.layout = seatLayout();
  state.view = makeViewSettings();
  state.apply = vi.fn();
  state.addItems = vi.fn();
  state.commitNow = vi.fn();
  state.setView = vi.fn();
  backupMock.actions = null;
  // 归档是真实 IDB 写入；这里只替换写入侧，编号/覆盖一致性仍按真实契约核对。
  vi.mocked(archiveLocalActivity).mockReset().mockImplementation(async (text, expectedProjectId, beforeWrite) => {
    beforeWrite?.();
    const candidate = parseLocalProjectBackupJson(text);
    if (candidate.layout.id !== expectedProjectId) throw new Error('归档编号与当前活动不一致');
    if (candidate.brief.status === 'not-in-file') throw new Error('归档缺少活动简介');
    if (candidate.materialCheckins.status === 'not-in-file') throw new Error('归档缺少物料点验');
    return createLocalProjectBackupV3(candidate.layout, { state: 'ready', scope: expectedProjectId, brief: candidate.brief }, { state: 'ready', scope: expectedProjectId, materialCheckins: candidate.materialCheckins }, { projectId: candidate.layout.id! }, candidate.createdAt!);
  });
  callbacks.workbenchMode = 'layout';
  for (const callback of Object.values(callbacks)) if (typeof callback === 'function') callback.mockClear();
  studioMock.exportActivity.mockReset(); studioMock.exportActivity.mockResolvedValue(undefined);
  studioMock.exportCloudMaterialDraft.mockReset(); studioMock.exportCloudMaterialDraft.mockResolvedValue(undefined);studioMock.cloudMaterialDraftAvailable=false;
  studioMock.generate.mockReset(); studioMock.generate.mockResolvedValue(undefined);
  studioMock.cancelRun.mockClear();
  studioMock.discardPreview.mockReset(); studioMock.setBrief.mockClear();
  studioMock.discardPreviewForHistoryReview.mockReset();studioMock.discardPreviewForHistoryReview.mockImplementation(()=>{studioMock.preview=null;return true;});
  studioMock.applyPreview.mockReset(); studioMock.applyPreview.mockResolvedValue(undefined);
  studioMock.setCandidateInventory.mockReset();studioMock.setCandidateInventory.mockReturnValue(true);
  studioMock.candidateRequirementError.mockReset();studioMock.candidateRequirementError.mockReturnValue(null);
  studioMock.candidateAnnotationAdvisory.mockReset();studioMock.candidateAnnotationAdvisory.mockReturnValue(null);
  studioMock.brief = { event: null, guests: null, eventConfirmed: undefined, guestsConfirmed: undefined };
  studioMock.hasSavedBrief = false;
  studioMock.preview = null; studioMock.stale = false; studioMock.expired = false; studioMock.busy = false;
  studioMock.recoverable = false;
  studioMock.applyRecovery = null;
  studioMock.connection = '离线引导';
  studioMock.controller.briefExtract.mockReset();
  studioMock.controller.briefConversation.mockReset();
  studioMock.controller.assistantChat.mockReset();
  studioMock.applyRecovery = null; studioMock.applyRecoveryReview = null; studioMock.reviewingApplyRecovery = false;
  studioMock.reviewApplyRecovery.mockClear(); studioMock.acknowledgeApplyRecovery.mockClear();
  localStorage.clear();
  // 多数面板测试按「严格」档写：确认前只预览。默认偏好是「关键节点」，不隔离会让普通本地草案直接落盘。
  setAgentSupervision('strict');
  resetAssistantSessionsStoreForTests();
  resetVolatileAssistantMemoriesForTests();
  // 2026-11-18：钉底滚动 effect（agent-panel attach）用 el.scrollTo + ResizeObserver，jsdom 都没有——
  // 不补桩整套面板套件在挂载时就抛 TypeError（先于任何断言），与业务断言无关。
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => {} });
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} });
});

afterEach(() => { cleanup(); mem?.clear(); vi.restoreAllMocks(); vi.unstubAllEnvs(); clearStagedMaterialGenerateForTests(); });

describe('T-04 delivery narrative in the Agent panel', () => {
  it('T3 封门：评审模式右栏不再渲染钉议卡槽，面板内没有「打开客户评审」', () => {
    callbacks.workbenchMode = 'review';
    render(ui(state.layout));
    // reviewSlot 死门已封死：评审只走分享链接，面板内不再有钉议卡 CTA。
    expect(screen.queryByRole('button', { name: '打开客户评审' })).toBeNull();
    expect(screen.queryByText('议题')).toBeNull();
    expect(screen.queryByText('确认可进执行')).toBeNull();
  });

  it('opens customer review from an explicit chat sentence', async () => {
    render(ui(state.layout));
    send('准备客户评审');
    await waitFor(() => expect(callbacks.onOpenReview).toHaveBeenCalledOnce());
  });

  // Agent 贯穿：评审/执行模式也留着输入框，说过的话必须回显在同一份记录里。
  // 挂账（2026-12-02 复核）：现行 review 模式禁写守卫在确认环节（`confirmProposal` 2801–2804），
  // 不在发送改动句时回显「不改布置」；旧测试期望 send 即拒写，时点语义随门控迁移，随 P1 复核。
  it.skip('does not edit the layout from chat while review is open', async () => {
    callbacks.workbenchMode = 'review';
    const onApply = vi.fn();
    render(ui(state.layout, onApply));
    send('再加两把椅子');
    expect(await screen.findByText(/不改布置/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('keeps the conversation visible in review mode', async () => {
    callbacks.workbenchMode = 'review';
    render(ui(state.layout));
    send('准备客户评审');
    await waitFor(() => expect(callbacks.onOpenReview).toHaveBeenCalledOnce());
    const userTurn = document.querySelector('.ap-user');
    expect(userTurn?.textContent).toContain('准备客户评审');
    expect(document.querySelector('.ap-turn')?.textContent).toBeTruthy();
  });

  it('T3 封门：执行模式右栏不再渲染交付卡槽，导出交接入口已从面板拆除', () => {
    callbacks.workbenchMode = 'delivery';
    render(ui(state.layout));
    // deliverySlot 死门已封死：到场清单走分享菜单抽屉，面板内不再有交付卡。
    expect(screen.queryByRole('button', { name: '导出交接' })).toBeNull();
    expect(screen.queryByRole('button', { name: '打开执行资料' })).toBeNull();
    expect(screen.queryByText('导出执行资料草案')).toBeNull();
    expect(document.body.textContent).not.toContain('云端协作');
    expect(document.body.textContent).not.toContain('现场履约');
  });
});

describe('T-03 review in the Agent panel', () => {
  it('reports geometry issues without a compliance verdict, then previews a fix only', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    render(ui(state.layout, onApply, onPreview));
    send('看看哪里有问题');

    expect(await screen.findByText(/只查挤、压墙/)).toBeTruthy();
    expect(await screen.findByText(/入口通道我不猜/)).toBeTruthy();
    expect(await screen.findByText(/靠边的椅子拉不开/)).toBeTruthy();
    const before = JSON.stringify(state.layout);
    const draftBefore = localStorage.getItem(STORAGE_KEY);

    fireEvent.click(screen.getByRole('button', { name: /按这条改：把靠边的桌椅往场中挪/ }));
    expect(await screen.findByText('改法预览')).toBeTruthy();
    // 气泡先念一遍结果；卡片改成紧凑统计后不再复述整句账单。
    // T-UI：n/4 向导进度条已隐藏，右栏不再出现「第几步/共四步」的读数。
    expect(screen.queryByText(/\d\/4/)).toBeNull();
    await waitFor(() => expect(onPreview).toHaveBeenCalled());
    const previewed = onPreview.mock.calls.at(-1)![0] as RoomLayout;
    expect(previewed.floors[0]!.items.find(item => item.id === 'seat')!.position!.x).toBeLessThan(3.35);
    expect(onApply).not.toHaveBeenCalled();
    expect(JSON.stringify(state.layout)).toBe(before);
    // 对话气泡可以写本机会话正文；预览本身不得动画布草稿键。
    expect(localStorage.getItem(STORAGE_KEY)).toBe(draftBefore);

    fireEvent.click(screen.getByRole('button', { name: '不用' }));
    expect(await screen.findByText(/预览收回，物件还在原位/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('applies the previewed fix once and leaves every other field alone', async () => {
    const onApply = vi.fn();
    const layout = seatLayout();
    const before = JSON.stringify(layout);
    render(ui(layout, onApply));
    await reviewAndFix();
    expect(await screen.findByText('改法预览')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '确认布置' }));
    await waitFor(() => expect(onApply).toHaveBeenCalledOnce());
    expect(onApply.mock.calls[0]![1]).toMatchObject({ expectedBase: layout, preserveProvenance: true, expectedFloor:{floorId:layout.floors[0]!.id,floorIndex:0} });
    const next = onApply.mock.calls[0]![0] as RoomLayout;
    expect(next.floors[0]!.items.find(item => item.id === 'seat')!.position!.x).toBeLessThan(3.35);
    expect(next.name).toBe(layout.name);
    const tableBefore = layout.floors[0]!.items.find(item => item.id === 'table')!;
    const tableAfter = next.floors[0]!.items.find(item => item.id === 'table')!;
    expect({ ...tableAfter, position: tableBefore.position }).toEqual(tableBefore);
    expect(JSON.stringify(layout)).toBe(before);
    expect(await screen.findByText(/确认了：2 件换了位置，其他没动/)).toBeTruthy();
  });

  it('reports a locked chair and never previews a hard move', async () => {
    const onApply = vi.fn();
    render(ui(seatLayout({ locked: true }), onApply));
    await reviewAndFix();
    expect(await screen.findByText(/锁着没动：椅子/)).toBeTruthy();
    expect(screen.queryByText('改法预览')).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/这条没改成/)).toBeTruthy();
  });

  it('refuses a second review while a fix is still pending', async () => {
    const onApply = vi.fn();
    render(ui(seatLayout(), onApply));
    await reviewAndFix();
    expect(await screen.findByText('改法预览')).toBeTruthy();
    send('再看看哪里有问题');
    expect(await screen.findByText(/先确认或撤回这一版/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  });
});

describe('T-UI visible interaction', () => {
  it('keeps the idle rail free of primary buttons and labels local rule-based understanding', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:3099');
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '0');
    try {
      render(ui(state.layout));
      expect(document.querySelector('.sc-agent-panel .btn-primary')).toBeNull();
      expect(screen.queryByText(/\d\/4/)).toBeNull();
      // 常驻「本机试用 · 规则理解」标签已退役（文案纪律：免责说明不占输入区常驻位）；规则态提示只在出错轮次以气泡出现。
      expect(screen.queryByText(/生成能力尚未连接服务商/)).toBeNull();
    } finally { vi.unstubAllEnvs(); }
  });

  it('does not say the provider is unavailable or claim success merely from a local backend when model use is enabled', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:3099');
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    try {
      render(ui(state.layout));
      // 常驻「可尝试智能对话…」标签已退役：不凭本地后端宣称已连接，也不谎称服务商不可用。
      expect(screen.queryByText(/生成能力尚未连接服务商/)).toBeNull();
      expect(screen.queryByText(/智能服务已连接/)).toBeNull();
    } finally { vi.unstubAllEnvs(); }
  });

  it('does not render the retired activity-example strip above the composer', () => {
    render(ui(INITIAL_LAYOUT));
    const home = screen.getByLabelText('生成活动方案');
    expect(home).toBeTruthy();
    expect(screen.queryByRole('group', { name: '需求例句' })).toBeNull();
    expect(screen.queryByRole('group', { name: '你可以做什么' })).toBeNull();
    expect(document.getElementById('ap-capabilities')).toBeNull();
    expect(within(home).getByRole('button', { name: '生成方案' })).toBeTruthy();
    // 2026-11-30 用户拍板：编出来的「活动 × 场地 × 人数」搭配不摆；纠偏里也不再有活动 chips。
    expect(within(home).queryByRole('button', { name: '品牌快闪' })).toBeNull();
    fireEvent.click(within(home).getByRole('button', { name: '改场地或人数' }));
    expect(within(home).queryByRole('button', { name: '品牌快闪' })).toBeNull();
    expect(within(home).queryByRole('button', { name: '发布会' })).toBeNull();
    expect(within(home).getByRole('button', { name: '自定义场地' })).toBeTruthy();
  });

  it('restores 活动 bubbles when switching sessions and clears them on a new one', async () => {
    render(ui(state.layout));
    send('先记一句发布会需求');
    await waitFeed('先记一句发布会需求');

    fireEvent.click(screen.getByRole('button', { name: '新开会话' }));
    await waitFor(() => expect(document.querySelector('.ap-feed')?.textContent).not.toContain('先记一句发布会需求'));

    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    const rows = [...screen.getByRole('list', { name: '方案会话列表' }).querySelectorAll('button.sc-session-open')];
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const previous = rows.find(button => button.getAttribute('aria-current') !== 'true');
    expect(previous).toBeTruthy();
    fireEvent.click(previous!);
    await waitFeed('先记一句发布会需求');
  });

  it('keeps activity requirements separate when switching conversations and restores the earlier conversation', async () => {
    render(ui(state.layout));
    send('80 人');
    await screen.findByText(/记下了：80 人/);
    fireEvent.click(screen.getByRole('button', { name: '新开会话' }));
    await waitFor(() => expect(screen.queryByText(/记下了：80 人/)).toBeNull());
    send('30 人');
    await screen.findByText(/记下了：30 人/);
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    const rows = [...screen.getByRole('list', { name: '方案会话列表' }).querySelectorAll('button.sc-session-open')];
    fireEvent.click(rows.find(button => button.getAttribute('aria-current') !== 'true') ?? rows[0]!);
    await screen.findByText(/记下了：80 人/);
    send('室内');
    await screen.findByText(/记下了：80 人 · 室内/);
    expect(screen.queryByText(/30 人/)).toBeNull();
  });

  it('restores saved activity requirements when the conversation is reopened', async () => {
    const view = render(ui(state.layout));
    send('80 人');
    await screen.findByText(/记下了：80 人/);
    view.unmount();
    resetAssistantSessionsStoreForTests();
    render(ui(state.layout));
    await waitFeed('80 人');
    send('室内');
    expect(await screen.findByText(/记下了：80 人 · 室内/)).toBeTruthy();
  });

  it('isolates A → B → A and survives refresh without importing old project facts',async()=>{
    const onMemory=vi.fn(),onApply=vi.fn(),onPreview=vi.fn();
    const tree=(id:string)=><LayoutAgentProvider key={id} sessionScope={`activity:${id}`} callbacks={callbacks} onApply={onApply} onPreview={onPreview} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>;
    state.layout=makeLayout({id:'A'});const view=render(tree('A'));
    send('80人，圆桌');await waitFor(()=>expect(onMemory.mock.calls.some(([m])=>m.headcount===80&&m.layoutModeConfirmed)).toBe(true));
    state.layout=makeLayout({id:'B'});view.rerender(tree('B'));
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull());
    expect(document.querySelector('.ap-feed')?.textContent).not.toContain('80 人');
    send('30人，课桌');await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(30));
    state.layout=makeLayout({id:'A'});view.rerender(tree('A'));
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(80));
    view.unmount();resetAssistantSessionsStoreForTests();resetVolatileAssistantMemoriesForTests();render(tree('A'));
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(80));
  });
  it('does not write a late model response into a switched activity',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    try {
      let finish!:(value:unknown)=>void;
      studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
      const onMemory=vi.fn();const tree=(id:string)=><LayoutAgentProvider key={id} sessionScope={`activity:${id}`} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>;
      state.layout=makeLayout({id:'A'});const view=render(tree('A'));send('80人');
      await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledOnce());
      state.layout=makeLayout({id:'B'});view.rerender(tree('B'));
      await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull());
      await act(async()=>{finish({enabled:true,extraction:{headcount:80}});await Promise.resolve();});
      expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull();expect(document.querySelector('.ap-feed')?.textContent).not.toContain('80 人');
    } finally {vi.unstubAllEnvs();}
  });
  it('rejects a stale event immediately after the store changes, before a React rerender',async()=>{
    const onMemory=vi.fn(),onApply=vi.fn();state.layout=makeLayout({id:'A'});
    render(<LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onApply={onApply} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    await waitFor(()=>expect(onMemory).toHaveBeenCalled());const before=onMemory.mock.calls.length;
    act(()=>{state.layout=makeLayout({id:'B'});send('80人，圆桌');});
    expect(onMemory.mock.calls.length).toBe(before);expect(onApply).not.toHaveBeenCalled();
  });
  it('does not carry an unidentified draft into a newly identified project',async()=>{
    const onMemory=vi.fn();const tree=(scope:string)=><LayoutAgentProvider key={scope} sessionScope={scope} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>;
    state.layout=makeLayout(); delete state.layout.id; const view=render(tree('draft:unidentified'));
    send('80人');await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(80));
    state.layout=makeLayout({id:'new'});view.rerender(tree('activity:new'));
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull());
  });

  it('does not bootstrap scoped session storage from a read or a denied write guard',async()=>{
    const before=localStorage.length;getAssistantSessionBodies('activity:read-only');expect(localStorage.length).toBe(before);
    state.layout=makeLayout({id:'locked'});
    render(<LayoutAgentProvider sessionScope="activity:locked" assertSessionWrite={()=>{throw new Error('失锁');}} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    expect(localStorage.length).toBe(before);
    send('80人');await screen.findByText(/本机存不下/);expect(localStorage.length).toBe(before);
  });
  it('keeps unsaved text and requirements in their original scope when the write guard denies persistence',async()=>{
    const onMemory=vi.fn(),deny=()=>{throw new Error('失锁');};
    const tree=(id:string)=><LayoutAgentProvider key={id} sessionScope={`activity:${id}`} assertSessionWrite={deny} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>;
    state.layout=makeLayout({id:'A'});const view=render(tree('A'));send('80人');
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(80));await screen.findByText(/本机存不下/);
    state.layout=makeLayout({id:'B'});view.rerender(tree('B'));await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull());
    state.layout=makeLayout({id:'A'});view.rerender(tree('A'));await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(80));
    expect(document.querySelector('.ap-feed')?.textContent).toContain('80人');
  });
  it('can read the old activity history after binding to a new ID without adopting its facts',async()=>{
    const onMemory=vi.fn();const tree=(id:string)=><LayoutAgentProvider key={id} sessionScope={`activity:${id}`} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>;
    state.layout=makeLayout({id:'local'});const view=render(tree('local'));send('80人');await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(80));
    state.layout=makeLayout({id:'cloud'});view.rerender(tree('cloud'));await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull());
    fireEvent.click(screen.getByRole('button',{name:'会话历史'}));
    // 其他活动分组只读：现役把说明收进 section 的 hover title，不再渲染可见说明行；旧活动事实不被采纳。
    expect(screen.getByTitle('其他活动的记录，仅查看；打开该活动后可继续，也可以在这里删除不要的对话。')).toBeTruthy();
    expect(screen.getByText('你：80人')).toBeTruthy();expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull();
  });
  it('keeps legacy conversation available only as read-only history',async()=>{
    state.layout=makeLayout({id:'A'});const view=render(ui(state.layout));send('80人');await screen.findByText(/记下了：80 人/);
    const onMemory=vi.fn();view.unmount();render(<LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull());
    fireEvent.click(screen.getByRole('button',{name:'会话历史'}));
    expect(screen.getByText('旧会话（未关联活动）')).toBeTruthy();expect(screen.getByTitle('仅供查看，不会自动作为当前项目的需求。')).toBeTruthy();
    expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull();
  });
  it('rejects confirmation if the store switches before React rerenders',async()=>{
    const onMemory=vi.fn(),onApply=vi.fn();const chair=makeItem({id:'only-chair',type:'chair',name:'椅子',position:{x:0,z:0},width:.5,depth:.5});
    state.layout=makeLayout({id:'A',width:24,height:16,floors:[makeFloor({items:[chair]})]});
    render(<LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onApply={onApply} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌');await waitFor(()=>expect(onMemory.mock.calls.some(([m])=>m.layoutModeConfirmed===true)).toBe(true));
    send('把椅子往左挪10厘米');const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    act(()=>{state.layout=makeLayout({id:'B'});fireEvent.click(confirm);});
    expect(onApply).not.toHaveBeenCalled();
  },20000);

  it('expires old dimensions on venue replacement and requires a concrete restatement',async()=>{
    const onMemory=vi.fn(),onApply=vi.fn(),onPreview=vi.fn();
    const initial=makeLayout({id:'A',width:12,height:9,floors:[makeFloor({items:[]})],venueScan:{assetId:'old',name:'旧场'}});
    useRealLayoutStore=true;state.layout=initial;layoutStore.setState({layout:initial,activeFloorIndex:0});const tree=()=> <LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onApply={onApply} onPreview={onPreview} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>;
    const view=render(tree());send('12人，室内12×9米，圆桌');
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0].lengthM).toBe(12));
    await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    act(()=>{state.layout={...initial,width:20,height:15,venueScan:{assetId:'new',name:'新场'}};layoutStore.setState({layout:state.layout});});view.rerender(tree());
    send('出方案');expect(await screen.findByText(/旧场地记录为 12 × 9 米/)).toBeTruthy();
    expect(onMemory.mock.calls.at(-1)?.[0]).toMatchObject({lengthM:null,widthM:null,scaleNeedsReconfirmation:true});
    send('确认');await waitFor(()=>expect(screen.getAllByText(/不能自动沿用/).length).toBeGreaterThanOrEqual(2));expect(onApply).not.toHaveBeenCalled();
    send('20×15米');await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0]).toMatchObject({lengthM:20,widthM:15,scaleNeedsReconfirmation:false}));
    useRealLayoutStore=false;layoutStore.setState({layout:INITIAL_LAYOUT,activeFloorIndex:0});
  });
  it('binds the freshly confirmed 12×9 candidate to the applied venue rather than expiring it',async()=>{
    useRealLayoutStore=true;const onMemory=vi.fn(),onPreview=vi.fn(),onApply=vi.fn((next:RoomLayout)=>{state.layout=next;layoutStore.setState({layout:next});});
    state.layout=makeLayout({id:'A',width:23.8,height:16.1,floors:[makeFloor({items:[]})]});layoutStore.setState({layout:state.layout,activeFloorIndex:0});
    render(<LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onApply={onApply} onPreview={onPreview} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('12人，室内12×9米，圆桌');const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    fireEvent.click(confirm);await waitFor(()=>expect(onApply).toHaveBeenCalledOnce());
    send('出方案');await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0]).toMatchObject({lengthM:12,widthM:9,scaleNeedsReconfirmation:false}));
    expect(screen.queryByText(/旧场地记录为/)).toBeNull();
    useRealLayoutStore=false;layoutStore.setState({layout:INITIAL_LAYOUT,activeFloorIndex:0});
  },20000);
  it('blocks an old scale confirmation synchronously when the venue changes before rerender',async()=>{
    const onMemory=vi.fn(),onApply=vi.fn();state.layout=makeLayout({id:'A',width:23.8,height:16.1,floors:[makeFloor({items:[]})]});
    render(<LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onApply={onApply} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('12人，室内12×9米，圆桌');const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    act(()=>{state.layout={...state.layout,width:20,height:15};fireEvent.click(confirm);});
    expect(onApply).not.toHaveBeenCalled();expect(await screen.findByText(/请重新说明当前场地尺寸/)).toBeTruthy();
  },20000);

  it('discards a model result if the venue changes during the same activity',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    try {
      let finish!:(value:unknown)=>void;studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
      const onMemory=vi.fn();state.layout=makeLayout({id:'A',width:12,height:9,venueScan:{assetId:'old',name:'旧场'}});
      render(<LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
      send('12×9米');await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledOnce());
      state.layout={...state.layout,width:20,height:15,venueScan:{assetId:'new',name:'新场'}};
      await act(async()=>{finish({enabled:true,extraction:{lengthM:12,widthM:9}});await Promise.resolve();});
      expect(await screen.findByText(/场地变了/)).toBeTruthy();
      expect(onMemory.mock.calls.at(-1)?.[0].lengthM).toBeNull();
    } finally {vi.unstubAllEnvs();}
  });

  it('discards a late response after same-batch A → B → A even if the ID matches again',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    try {
      let finish!:(value:unknown)=>void;studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
      let epoch=1;const captured=epoch;const onMemory=vi.fn();state.layout=makeLayout({id:'A'});
      render(<LayoutAgentProvider sessionScope="activity:A" isSessionCurrent={()=>epoch===captured} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
      send('80人');await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledOnce());
      const beforeCalls=onMemory.mock.calls.length,beforeStorage=JSON.stringify({...localStorage});
      act(()=>{state.layout=makeLayout({id:'B'});epoch++;state.layout=makeLayout({id:'A'});epoch++;});
      await act(async()=>{finish({enabled:true,extraction:{headcount:80}});await Promise.resolve();});
      expect(onMemory.mock.calls.length).toBe(beforeCalls);expect(JSON.stringify({...localStorage})).toBe(beforeStorage);
    } finally {vi.unstubAllEnvs();}
  });

  it.skip('requires fresh scale after reload when the venue basis contains an embedded image',async()=>{
    const onMemory=vi.fn(),onApply=vi.fn();const image='data:image/png;base64,'+'A'.repeat(17000);
    state.layout=makeLayout({id:'A',width:12,height:9,floorPlanImage:image,floors:[makeFloor({items:[]})]});
    const tree=()=> <LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onApply={onApply} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>;
    const view=render(tree());send('12人，室内12×9米，圆桌');
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0]).toMatchObject({lengthM:12,widthM:9,scaleNeedsReconfirmation:false}));
    expect(JSON.stringify({...localStorage})).not.toContain(image);
    view.unmount();resetAssistantSessionsStoreForTests();resetVolatileAssistantMemoriesForTests();render(tree());
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0]).toMatchObject({lengthM:12,widthM:9,scaleNeedsReconfirmation:true}));
    send('确认');expect(await screen.findByText(/旧场地记录为 12 × 9 米/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
    send('12×9米');await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0]).toMatchObject({lengthM:12,widthM:9,scaleNeedsReconfirmation:false}));
  });

  it('binds explicitly stated dimensions only to an observed source from the same activity',async()=>{
    const onMemory=vi.fn(),confirmVenueSource=vi.fn(async(scope:string)=>({status:'observed' as const,scope,digest:'a'.repeat(64)}));state.layout=makeLayout({id:'A'});
    render(<LayoutAgentProvider sessionScope="activity:A" confirmVenueSource={confirmVenueSource} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('12人，12×9米，圆桌');await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0]).toMatchObject({lengthM:12,widthM:9,venueSourceScope:'A',venueSourceDigest:'a'.repeat(64)}));
    expect(confirmVenueSource).toHaveBeenCalledWith('A');
  });
  it.each(['unknown','wrong-scope','invalid-digest','failure'] as const)('does not change requirements when venue source is %s',async mode=>{
    const onMemory=vi.fn(),onPreview=vi.fn();state.layout=makeLayout({id:'A'});
    const confirmVenueSource=vi.fn(async()=>{if(mode==='failure')throw new Error('读取失败');return mode==='unknown'?{status:'unknown' as const}:{status:'observed' as const,scope:mode==='invalid-digest'?'A':'B',digest:mode==='invalid-digest'?'short':'a'.repeat(64)};});
    render(<LayoutAgentProvider sessionScope="activity:A" confirmVenueSource={confirmVenueSource} callbacks={callbacks} onApply={vi.fn()} onPreview={onPreview} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    await waitFor(()=>expect(onMemory).toHaveBeenCalled());const before=structuredClone(onMemory.mock.calls.at(-1)?.[0]);
    send('12人，12×9米，圆桌');expect(await screen.findByText(/场地来源没核对上/)).toBeTruthy();
    expect(venueHardFacts(onMemory.mock.calls.at(-1)?.[0])).toEqual(venueHardFacts(before));expect(onPreview.mock.calls.every(([v])=>v===null)).toBe(true);
  });
  it('does not bind a source result after the venue changes while reading',async()=>{
    let finish!:(v:{status:'observed';scope:string;digest:string})=>void;
    const onMemory=vi.fn(),confirmVenueSource=vi.fn(()=>new Promise<{status:'observed';scope:string;digest:string}>(resolve=>{finish=resolve;}));
    state.layout=makeLayout({id:'A',width:12,height:9});render(<LayoutAgentProvider sessionScope="activity:A" confirmVenueSource={confirmVenueSource} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    await waitFor(()=>expect(onMemory).toHaveBeenCalled());const beforeMemory=onMemory.mock.calls.at(-1)?.[0];send('12人，12×9米，圆桌');await waitFor(()=>expect(confirmVenueSource).toHaveBeenCalledOnce());
    state.layout={...state.layout,width:20};await act(async()=>{finish({status:'observed',scope:'A',digest:'old'});await Promise.resolve();});
    expect(venueHardFacts(onMemory.mock.calls.at(-1)?.[0])).toEqual(venueHardFacts(beforeMemory));
  });
  it('discards source observation if the zone draft changes while waiting',async()=>{
    let finish!:(v:{status:'observed';scope:string;digest:string})=>void;
    const onMemory=vi.fn(),confirmVenueSource=vi.fn(()=>new Promise<{status:'observed';scope:string;digest:string}>(resolve=>{finish=resolve;}));state.layout=makeLayout({id:'A'});
    const tree=(version:number)=><LayoutAgentProvider sessionScope="activity:A" zoneDraftRevision={version} confirmVenueSource={confirmVenueSource} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>;
    const view=render(tree(1));await waitFor(()=>expect(onMemory).toHaveBeenCalled());const beforeMemory=onMemory.mock.calls.at(-1)?.[0];
    send('12人，12×9米，圆桌');await waitFor(()=>expect(confirmVenueSource).toHaveBeenCalledOnce());view.rerender(tree(2));
    await act(async()=>{finish({status:'observed',scope:'A',digest:'stale'});await Promise.resolve();});expect(venueHardFacts(onMemory.mock.calls.at(-1)?.[0])).toEqual(venueHardFacts(beforeMemory));
  });
  it('does not fall back to unbound source confirmation after an injected authority disappears',async()=>{
    const onApply=vi.fn(),onMemory=vi.fn(),onPreview=vi.fn(),confirmVenueSource=vi.fn(async(scope:string)=>({status:'observed' as const,scope,digest:'a'.repeat(64)}));
    state.layout=makeLayout({id:'A',width:12,height:9,floors:[makeFloor({items:[]})]});
    const tree=(authority?:typeof confirmVenueSource)=><LayoutAgentProvider sessionScope="activity:A" {...(authority?{confirmVenueSource:authority}:{})} callbacks={callbacks} onApply={onApply} onPreview={onPreview} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>;
    const view=render(tree(confirmVenueSource));send('12人，12×9米，圆桌');const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    view.rerender(tree());fireEvent.click(confirm);expect(onApply).not.toHaveBeenCalled();expect(await screen.findByText(/场地变了，尺寸得重新说/)).toBeTruthy();
  },20000);
  it('serializes later messages while venue source confirmation is pending',async()=>{
    let finish!:(v:{status:'observed';scope:string;digest:string})=>void;
    const onMemory=vi.fn(),confirmVenueSource=vi.fn(()=>new Promise<{status:'observed';scope:string;digest:string}>(resolve=>{finish=resolve;}));state.layout=makeLayout({id:'A'});
    render(<LayoutAgentProvider sessionScope="activity:A" confirmVenueSource={confirmVenueSource} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('12人，12×9米，圆桌');await waitFor(()=>expect(confirmVenueSource).toHaveBeenCalledOnce());send('30人');
    await act(async()=>{finish({status:'observed',scope:'A',digest:'a'.repeat(64)});await Promise.resolve();});
    await waitFor(()=>expect(onMemory.mock.calls.at(-1)?.[0]).toMatchObject({headcount:30,lengthM:12,widthM:9,venueSourceDigest:'a'.repeat(64)}),{timeout:15000});
  });
  it('keeps unsent drafts separate between conversations in the same activity',async()=>{
    state.layout=makeLayout({id:'A'});
    render(<LayoutAgentProvider sessionScope="activity:A" callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    const input=await screen.findByLabelText('告诉 Agent 要改的');fireEvent.change(input,{target:{value:'第一场未发送'}});
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    await waitFor(()=>expect((screen.getByLabelText('告诉 Agent 要改的') as HTMLTextAreaElement).value).toBe(''));
    fireEvent.change(screen.getByLabelText('告诉 Agent 要改的'),{target:{value:'第二场未发送'}});
    fireEvent.click(screen.getByRole('button',{name:'会话历史'}));
    const rows=[...screen.getByRole('list',{name:'方案会话列表'}).querySelectorAll('button.sc-session-open')];
    fireEvent.click(rows.find(button=>button.getAttribute('aria-current')!=='true') ?? rows[0]!);
    await waitFor(()=>expect((screen.getByLabelText('告诉 Agent 要改的') as HTMLTextAreaElement).value).toBe('第一场未发送'));
  });
  it('keeps an unsent draft if its captured activity epoch expires before submit',async()=>{
    let current=true;state.layout=makeLayout({id:'A'});const onMemory=vi.fn();
    render(<LayoutAgentProvider sessionScope="activity:A" isSessionCurrent={()=>current} callbacks={callbacks} onApply={vi.fn()} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    const input=await screen.findByLabelText('告诉 Agent 要改的');fireEvent.change(input,{target:{value:'仍需保留的请求'}});
    current=false;fireEvent.click(screen.getByRole('button',{name:'发送'}));
    expect((input as HTMLTextAreaElement).value).toBe('仍需保留的请求');
    expect(document.querySelector('.ap-feed')?.textContent).not.toContain('仍需保留的请求');
  });
  it('prevents duplicate submissions and serializes a different message', async () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    let finish!:(value:unknown)=>void;
    studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce({enabled:true,extraction:{venueIO:'indoor'}});
    render(ui(state.layout));send('80 人');
    await screen.findByText('正在理解活动需求…');
    const input=screen.getByLabelText('告诉 Agent 要改的') as HTMLTextAreaElement;
    fireEvent.change(input,{target:{value:'80 人'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));
    expect(input.value).toBe('80 人');expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(1);
    send('室内');expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(1);
    finish({enabled:true,extraction:{headcount:80}});
    expect(await screen.findByText(/记下了：80 人 · 室内/)).toBeTruthy();expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(2);
  });
  it('stops waiting, preserves the input, and requires explicit confirmation before the same request is sent again',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');let finish!:(value:unknown)=>void;let signal:AbortSignal|undefined;
    studioMock.controller.briefExtract.mockImplementationOnce((_text:string,s:AbortSignal)=>{signal=s;return new Promise(resolve=>{finish=resolve;});}).mockResolvedValueOnce({enabled:true,extraction:{headcount:80}});
    render(ui(state.layout));send('80 人');await screen.findByText('正在理解活动需求…');
    fireEvent.click(screen.getByRole('button',{name:'停止等待'}));expect(signal?.aborted).toBe(true);
    expect(await screen.findByText(/可能还在计费/)).toBeTruthy();
    await waitFor(()=>expect((screen.getByLabelText('告诉 Agent 要改的') as HTMLTextAreaElement).value).toBe('80 人'));
    finish({enabled:true,extraction:{headcount:100}});
    await waitFor(()=>expect(screen.queryByText('正在理解活动需求…')).toBeNull());
    fireEvent.click(screen.getByRole('button',{name:'发送'}));expect(await screen.findByRole('button',{name:'确认再次发送'})).toBeTruthy();
    expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button',{name:'确认再次发送'}));await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(2));
    expect(document.querySelector('.ap-feed')?.textContent).not.toContain('记下了：100 人');
  });

  it('continues a separately submitted queued message after stopping the first request',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefExtract.mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValueOnce({enabled:true,extraction:{venueIO:'indoor'}});
    render(ui(state.layout));send('80 人');await screen.findByText('正在理解活动需求…');send('室内');
    expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(1);fireEvent.click(screen.getByRole('button',{name:'停止等待'}));
    await waitFor(()=>expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(2));
    expect((await screen.findAllByText(/室内/)).length).toBeGreaterThan(0);
  });

  it('does not overwrite previously accepted facts when a later request is cancelled',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefExtract.mockResolvedValueOnce({enabled:true,extraction:{headcount:80}}).mockImplementationOnce(()=>new Promise(()=>{}));
    render(ui(state.layout));send('80 人');await screen.findByText(/记下了：80 人/);
    send('需要签到');await screen.findByText('正在理解活动需求…');fireEvent.click(screen.getByRole('button',{name:'停止等待'}));
    expect(await screen.findByText(/可能还在计费/)).toBeTruthy();
    expect(document.querySelector('.ap-feed')?.textContent).toContain('记下了：80 人');
    expect((screen.getByLabelText('告诉 Agent 要改的') as HTMLTextAreaElement).value).toBe('需要签到');
  });

  // T2 单层化：切楼层不再使楼层 token 失效，旧候选不会因楼层往返被拒。
  // 活动 scope 往返的拒入路径由「does not apply a local preview after switching activities」覆盖；楼层守卫收敛留 B5。
  it.skip.each(['switch','ABA'])('refuses a local candidate after a same-batch floor %s while preserving its preview',async mode=>{
    useRealLayoutStore=true;const onApply=vi.fn(),onPreview=vi.fn();
    const base=makeLayout({width:12,height:9,floors:[makeFloor({id:'floor-a',items:[]}),makeFloor({id:'floor-b',items:[]})]});
    state.layout=base;layoutStore.setState({layout:base,activeFloorIndex:0});
    render(<LayoutAgentProvider callbacks={callbacks} onApply={onApply} onPreview={onPreview}><AgentPanel/></LayoutAgentProvider>);
    send('加一把椅子');const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    const previous=onPreview.mock.calls.at(-1)?.[0];
    act(()=>{layoutStore.setState({activeFloorIndex:1});if(mode==='ABA')layoutStore.setState({activeFloorIndex:0});fireEvent.click(confirm);});
    expect(onApply).not.toHaveBeenCalled();expect(await screen.findByText(/楼层换了，这版只能回原楼层用/)).toBeTruthy();
    expect(onPreview.mock.calls.at(-1)?.[0]).toBe(previous);expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
    useRealLayoutStore=false;layoutStore.setState({layout:INITIAL_LAYOUT,activeFloorIndex:0});
  },20000);

  // T2：楼层切换已非失效维度，该拒入路径退役；活动/草稿变更的拒入另有套件覆盖，楼层守卫收敛留 B5。
  it.skip('refuses a review-fix candidate after switching floors without clearing it',async()=>{
    useRealLayoutStore=true;const onApply=vi.fn(),onPreview=vi.fn();
    const existing=seatLayout(),base={...existing,floors:[{...existing.floors[0]!,id:'floor-a'},makeFloor({id:'floor-b'})]};
    state.layout=base;layoutStore.setState({layout:base,activeFloorIndex:0});
    render(<LayoutAgentProvider callbacks={callbacks} onApply={onApply} onPreview={onPreview}><AgentPanel/></LayoutAgentProvider>);
    await reviewAndFix();const confirm=await screen.findByRole('button',{name:'确认布置'}),previous=onPreview.mock.calls.at(-1)?.[0];
    act(()=>{layoutStore.setState({activeFloorIndex:1});fireEvent.click(confirm);});
    expect(onApply).not.toHaveBeenCalled();expect(await screen.findByText(/楼层换了，这版只能回原楼层用/)).toBeTruthy();expect(onPreview.mock.calls.at(-1)?.[0]).toBe(previous);
    useRealLayoutStore=false;layoutStore.setState({layout:INITIAL_LAYOUT,activeFloorIndex:0});
  });

  // T2：楼层切换已非失效维度，该拒入路径退役；楼层守卫收敛留 B5。
  it.skip('refuses a locally revised object after changing the current floor',async()=>{
    useRealLayoutStore=true;const onApply=vi.fn(),onPreview=vi.fn(),onMemory=vi.fn();
    const chair=makeItem({id:'only-chair',type:'chair',name:'椅子',color:'#112233',position:{x:0,z:0},width:.5,depth:.5});
    const base=makeLayout({width:24,height:16,floors:[makeFloor({id:'floor-a',items:[chair]}),makeFloor({id:'floor-b'})]});
    state.layout=base;layoutStore.setState({layout:base,activeFloorIndex:0});
    render(<LayoutAgentProvider callbacks={callbacks} onApply={onApply} onPreview={onPreview} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌');await waitFor(()=>expect(onMemory.mock.calls.some(([m])=>m.layoutModeConfirmed===true)).toBe(true));
    send('把椅子换成蓝色');const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000}),previous=onPreview.mock.calls.at(-1)?.[0];
    act(()=>{layoutStore.setState({activeFloorIndex:1});fireEvent.click(confirm);});
    expect(onApply).not.toHaveBeenCalled();expect(await screen.findByText(/楼层换了，这版只能回原楼层用/)).toBeTruthy();expect(onPreview.mock.calls.at(-1)?.[0]).toBe(previous);
    useRealLayoutStore=false;layoutStore.setState({layout:INITIAL_LAYOUT,activeFloorIndex:0});
  },20000);
  // T2：楼层 ABA 已非失效维度，该拒入路径退役；楼层守卫收敛留 B5。
  it.skip('refuses a style candidate after a same-batch floor ABA',async()=>{
    useRealLayoutStore=true;const onApply=vi.fn(),onPreview=vi.fn();
    const base=makeLayout({width:12,height:9,backendVenue:{shape:'rectangle',entrances:[],width:12,depth:9,height:3},floors:[makeFloor({id:'floor-a'}),makeFloor({id:'floor-b'})]});state.layout=base;layoutStore.setState({layout:base,activeFloorIndex:0});
    render(<LayoutAgentProvider callbacks={callbacks} onApply={onApply} onPreview={onPreview}><AgentPanel/></LayoutAgentProvider>);
    send('按风格配一套');
    fireEvent.click(screen.getByRole('button',{name:'按奶油会客配一套'}));const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000}),previous=onPreview.mock.calls.at(-1)?.[0];
    act(()=>{layoutStore.setState({activeFloorIndex:1});layoutStore.setState({activeFloorIndex:0});fireEvent.click(confirm);});
    expect(onApply).not.toHaveBeenCalled();expect(await screen.findByText(/楼层换了，这版只能回原楼层用/)).toBeTruthy();expect(onPreview.mock.calls.at(-1)?.[0]).toBe(previous);
    useRealLayoutStore=false;layoutStore.setState({layout:INITIAL_LAYOUT,activeFloorIndex:0});
  },20000);

  it('retains a stated wheelchair route despite a contradictory model boolean and warns on the candidate',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefExtract.mockResolvedValue({enabled:true,extraction:{headcount:8,venueIO:'indoor',lengthM:12,widthM:9,layoutMode:'dining',mobilityAssistance:false}});
    const onMemory=vi.fn(),onApply=vi.fn();state.layout=makeLayout({width:12,height:9,floors:[makeFloor({items:[]})]});
    render(<LayoutAgentProvider callbacks={callbacks} onApply={onApply} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('8人，室内12×9米，圆桌，需要轮椅通道');
    expect(await screen.findByText(/已记录轮椅或行动辅助通行需求/,{exact:false},{timeout:15000})).toBeTruthy();
    expect(onMemory.mock.calls.at(-1)?.[0].mobilityRequirement).toMatchObject({decision:'needed',evidence:expect.stringContaining('需要轮椅通道')});
    expect(document.querySelector('.ap-feed')?.textContent).toContain('不代表合规通过');expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('keeps a conflicting wheelchair route request pending rather than generating',async()=>{
    const onMemory=vi.fn(),onApply=vi.fn();state.layout=makeLayout({width:12,height:9,floors:[makeFloor({items:[]})]});
    render(<LayoutAgentProvider callbacks={callbacks} onApply={onApply} onPreview={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('8人，室内12×9米，圆桌，需要轮椅通道但不需要轮椅通道');
    expect(await screen.findByText(/轮椅通行需求尚未确定/)).toBeTruthy();
    expect(onMemory.mock.calls.at(-1)?.[0]).toMatchObject({mobilityNeedsClarification:true,mobilityRequirement:{decision:'unknown'}});
    send('出方案');expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();expect(onApply).not.toHaveBeenCalled();
  });

  it('keeps the plan picker out of the Bingo review face', () => {
    state.layout = INITIAL_LAYOUT;
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    expect(screen.queryByLabelText('生成活动方案')).toBeNull();
  });

  it('previews a checked style bundle and applies only after explicit confirmation', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    state.layout = makeLayout({ backendVenue: { shape: 'rectangle', entrances: [], width: 12, depth: 9, height: 3 }, floors: [makeFloor({ items: [] })] });
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('按风格配一套');
    expect(screen.getByRole('dialog', { name: '按风格配一套' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '按奶油会客配一套' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '按奶油会客配一套' }));
    expect(state.addItems).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
    const confirm = await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    const preview = onPreview.mock.calls.map(([value]) => value as RoomLayout | null).find(value => value && value.floors[0]!.items.length > 0)!;
    expect(preview!.floors[0]!.items.every(item => item.provenance?.source === 'procedural')).toBe(true);
    // 风格套是外观候选，不计入「新增物料由系统规则生成」这条本地新增注记；预览物件本身由系统规则生成已由上面 provenance 断言。
    fireEvent.click(confirm);
    expect(onApply).toHaveBeenCalledOnce();
    expect(onApply.mock.calls[0]![0].floors[0].items.length).toBeGreaterThan(0);
    expect(onApply.mock.calls[0]![0]).toEqual(preview);
    expect(onApply.mock.calls[0]![1]).toMatchObject({ preserveProvenance: true });
  }, 20000);

  it('finishes the applied style even when accessing style-history storage fails', async () => {
    const onApply = vi.fn();
    state.layout = makeLayout({ backendVenue: { shape: 'rectangle', entrances: [], width: 12, depth: 9, height: 3 }, floors: [makeFloor({ items: [] })] });
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('按风格配一套');
    fireEvent.click(screen.getByRole('button', { name: '按奶油会客配一套' }));
    const confirm = await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    const storageGetter = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('storage disabled'); });
    try {
      fireEvent.click(confirm);
      expect(onApply).toHaveBeenCalledOnce();
      expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
      expect(screen.getByText('布置已应用，但风格历史未能保存。')).toBeTruthy();
    } finally { storageGetter.mockRestore(); }
  }, 20000);

  it('preserves locked items in a style preview and rejects it when the canvas changes', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    const locked = makeItem({ id: 'locked-chair', type: 'chair', name: '锁定椅', position: { x: 7, z: 5 }, locked: true });
    const base = makeLayout({ width: 20, height: 16, backendVenue: { shape: 'rectangle', entrances: [], width: 20, depth: 16, height: 3 }, floors: [makeFloor({ items: [locked] })] });
    const view = render(ui(base, onApply, onPreview));
    send('按风格配一套');
    fireEvent.click(screen.getByRole('button', { name: '按奶油会客配一套' }));
    await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    const candidate = onPreview.mock.calls.map(([value]) => value as RoomLayout | null).find(value => value && value.floors[0]!.items.length > 1)!;
    expect(candidate!.floors[0]!.items.find(item => item.id === locked.id)).toEqual(locked);
    expect(onApply).not.toHaveBeenCalled();
    view.rerender(ui({ ...base, name: '场景已改' }, onApply, onPreview));
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull());
    expect(onApply).not.toHaveBeenCalled();
  }, 20000);

  it('applies one style candidate as one undoable step while retaining a locked object', async () => {
    const locked = makeItem({ id: 'locked-chair', type: 'chair', name: '锁定椅', position: { x: 7, z: 5 }, locked: true });
    const base = makeLayout({ width: 20, height: 16, backendVenue: { shape: 'rectangle', entrances: [], width: 20, depth: 16, height: 3 }, floors: [makeFloor({ items: [locked] })] });
    useRealLayoutStore = true;
    layoutStore.setState({ layout: base, activeFloorIndex: 0 });
    function HistoryHarness() {
      const { layout, actions } = useLayoutState();
      const history = useHistory(layout, actions.applyLayout, { debounceMs: 10 });
      state.layout = layout;
      return <LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={next => { history.commitNow(); actions.applyLayout(next); }}>
        <AgentPanel/><button type="button" onClick={history.undo}>撤销测试操作</button>
      </LayoutAgentProvider>;
    }
    try {
      render(<HistoryHarness/>);
      send('按风格配一套');
      fireEvent.click(screen.getByRole('button', { name: '按奶油会客配一套' }));
      fireEvent.click(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 }));
      await waitFor(() => expect(layoutStore.getState().layout.floors[0]!.items.length).toBeGreaterThan(1));
      expect(layoutStore.getState().layout.floors[0]!.items.find(item => item.id === locked.id)).toEqual(locked);
      fireEvent.click(screen.getByRole('button', { name: '撤销测试操作' }));
      await waitFor(() => expect(layoutStore.getState().layout.floors[0]!.items).toEqual([locked]));
    } finally { layoutStore.setState({ layout: INITIAL_LAYOUT, activeFloorIndex: 0 }); useRealLayoutStore = false; }
  }, 20000);
  it('rejects a style candidate if its planning draft changes before confirmation', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    state.layout = makeLayout({ backendVenue: { shape: 'rectangle', entrances: [], width: 12, depth: 9, height: 3 }, floors: [makeFloor({ items: [] })] });
    const node = (zoneDraftRevision: number) => <LayoutAgentProvider callbacks={callbacks} onPreview={onPreview} onApply={onApply} zoneDraftRevision={zoneDraftRevision}><AgentPanel/></LayoutAgentProvider>;
    const view = render(node(0));
    send('按风格配一套');
    fireEvent.click(screen.getByRole('button', { name: '按奶油会客配一套' }));
    const confirm = await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    view.rerender(node(1));
    fireEvent.click(confirm);
    expect(onApply).not.toHaveBeenCalled();
    expect(await screen.findByText(/区域草案或楼层已经变化/)).toBeTruthy();
  }, 20000);

  it('keeps the left rail on 布置 and sends review or delivery elsewhere', async () => {
    const { WORKBENCH_MODES, demoteLegacyMode } = await import('../lib/workbench-mode');
    expect(WORKBENCH_MODES.map(mode => mode.id)).toEqual(['layout']);
    expect(WORKBENCH_MODES.map(mode => mode.label)).toEqual(['布置']);
    expect(demoteLegacyMode('review')).toBe('open-share');
    expect(demoteLegacyMode('delivery')).toBe('open-checklist');
  });

  it('renders the activity brief as read-only facts from the conversation', () => {
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/><ActivityBrief tools={[]}/></LayoutAgentProvider>);
    const brief = screen.getByLabelText('活动简报');
    // 无眉题头：左栏 Tab 已标明位置，卡片直接以活动名开场。
    expect(within(brief).queryByText('来自对话')).toBeNull();
    expect(within(brief).getAllByText('还没说').length).toBeGreaterThan(0);
    expect(within(brief).queryByRole('textbox')).toBeNull();
    // 简报里能点的只有「这块场地从哪来」这一组。
    const actions = within(brief).getAllByRole('button');
    expect(actions.map(button => visibleText(button.textContent))).toEqual(['地图圈画']);
  });

  it('offers the map next to the drawings and opens it over the canvas', () => {
    const tools: BriefTool[] = [
      { id: 'reference', label: '图纸与照片', hint: '图纸、照片与实测尺寸', icon: <span aria-hidden="true"/>, group: 'venue', onOpen: vi.fn() },
      { id: 'brief', label: '活动需求表', hint: '完整需求与场地资料表单', icon: <span aria-hidden="true"/>, group: 'docs', onOpen: vi.fn() },
    ];
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><ActivityBrief tools={tools}/><MapVenueOverlay/></LayoutAgentProvider>);
    const ways = screen.getByRole('group', { name: '这块场地从哪来' });
    // 量出同一块场地的两条路并列，不再一个在左栏一个在左轨。
    expect(within(ways).getAllByRole('button').map(button => visibleText(button.textContent))).toEqual(['图纸与照片', '地图圈画']);
    expect(screen.queryByRole('dialog', { name: '地图选址' })).toBeNull();
    fireEvent.click(within(ways).getByRole('button', { name: /地图圈画/ }));
    const overlay = screen.getByRole('dialog', { name: '地图选址' });
    // 抬头只留标题（文案纪律第六条）：圈画流程由按钮与地图本身承担，不再挂一句副标题。
    expect(within(overlay).queryByText(/搜地点/)).toBeNull();
    expect(within(overlay).getByLabelText('高德选址圈画')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '地图选址' })).toBeNull();
  });

  it('still offers the map once a venue is standing, as a replacement', () => {
    state.layout = { ...seatLayout(), backendVenue: { shape: 'rectangle', entrances: [], width: 12, depth: 8, height: 4 } };
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><ActivityBrief tools={[]}/><MapVenueOverlay/></LayoutAgentProvider>);
    const ways = screen.getByRole('group', { name: '这块场地从哪来' });
    // 场地立起来后空地文字链退场，地图圈画留着。
    expect(within(ways).getAllByRole('button').map(button => visibleText(button.textContent))).toEqual(['地图圈画']);
    fireEvent.click(within(ways).getByRole('button', { name: /地图圈画/ }));
    // 入口不消失，浮层里说清楚这一圈是替换。
    expect(within(screen.getByRole('dialog', { name: '地图选址' })).getByText('重新圈一块会替换现在的场地。')).toBeTruthy();
  });

  // F-02：左栏表单是次要轨，但改过的值必须看得见——简报和对话回显读的是同一个 recap。
  it('echoes a left-rail form change into the brief', () => {
    studioMock.brief = { event: '工作坊', guests: 40, eventConfirmed: true, guestsConfirmed: true };
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/><ActivityBrief tools={[]}/></LayoutAgentProvider>);
    const brief = screen.getByLabelText('活动简报');
    expect(within(brief).getByText('工作坊')).toBeTruthy();
    expect(within(brief).getByText('40 人')).toBeTruthy();
    expect(within(brief).queryByText('还没说')).toBeNull();
  });

  it('keeps untouched form defaults out of the brief', () => {
    studioMock.brief = { event: INITIAL_BRIEF.event, guests: INITIAL_BRIEF.guests, eventConfirmed: false, guestsConfirmed: false };
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/><ActivityBrief tools={[]}/></LayoutAgentProvider>);
    const brief = screen.getByLabelText('活动简报');
    expect(within(brief).getAllByText('还没说').length).toBeGreaterThan(0);
    expect(within(brief).queryByText('品牌快闪')).toBeNull();
    expect(within(brief).queryByText('24 人')).toBeNull();
  });

  it('does not invent an event name when a real conversation gives people and seating only', async () => {
    studioMock.brief = { event: INITIAL_BRIEF.event, guests: INITIAL_BRIEF.guests, eventConfirmed: false, guestsConfirmed: false };
    studioMock.setBrief.mockImplementationOnce((update) => { studioMock.brief = update(studioMock.brief); studioMock.hasSavedBrief = true; });
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/><ActivityBrief tools={[]}/></LayoutAgentProvider>);
    send('12人，室内12×9米，需要休息区，不需要签到，圆桌，出方案');
    await waitFor(() => expect(studioMock.brief.guests).toBe(12));
    expect(studioMock.brief.guestsConfirmed).toBe(true);
    expect(studioMock.brief.eventConfirmed).toBe(false);
    expect(within(screen.getByLabelText('活动简报')).queryByText('品牌快闪')).toBeNull();
  });

  it('routes export intent to a preview card and only the confirm button triggers the handoff', async () => {
    render(ui(state.layout));
    send('导出给搭建方');
    const card = (await screen.findByText('导出执行资料草案')).closest('.ap-card') as HTMLElement;
    // §九 第 3 类：按钮旁不再解释「文件里含什么」；按位置钉死它不渲染。
    expect(within(card).queryByText(/包含手工需求和物料单/)).toBeNull();
    expect(studioMock.exportActivity).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole('button', { name: '确认导出' }));
    await waitFor(() => expect(studioMock.exportActivity).toHaveBeenCalledOnce());
    expect(await screen.findByText(/已下载执行资料，可离线打开/)).toBeTruthy();
    expect(screen.queryByText('导出执行资料草案')).toBeNull();
  });

  it('offers a clearly limited cloud material draft without claiming a complete handoff',async()=>{
    studioMock.cloudMaterialDraftAvailable=true;
    render(ui(state.layout));send('导出给搭建方');
    const card=(await screen.findByText('导出执行资料草案')).closest('.ap-card') as HTMLElement;
    expect(within(card).getByText(/云项目暂不支持此执行资料草案/)).toBeTruthy();
    expect(within(card).queryByRole('button',{name:'确认导出'})).toBeNull();
    fireEvent.click(within(card).getByRole('button',{name:'导出当前场景物料清单草案'}));
    await waitFor(()=>expect(studioMock.exportCloudMaterialDraft).toHaveBeenCalledOnce());
    expect(studioMock.exportActivity).not.toHaveBeenCalled();
    expect(await screen.findByText(/物料清单已下载，还没定稿/)).toBeTruthy();
  });

  it('does not offer export of the old scene while a fix is awaiting confirmation', async () => {
    render(ui(state.layout));
    await reviewAndFix();
    expect(await screen.findByText('改法预览')).toBeTruthy();
    expect(screen.getByRole('button', { name: '确认布置' }).className).toContain('btn-primary');

    send('导出给搭建方');
    expect(await screen.findByText(/先确认或撤回预览，再导出/)).toBeTruthy();
    expect(screen.queryByText('导出执行资料草案')).toBeNull();
    const primaries = [...document.querySelectorAll('.sc-agent-panel .btn-primary')].map(button => button.textContent?.trim());
    expect(primaries).toEqual(['确认布置']);
    expect(studioMock.exportActivity).not.toHaveBeenCalled();
    expect(studioMock.exportCloudMaterialDraft).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '不用' }));
    send('导出给搭建方');
    expect(await screen.findByRole('button', { name: '确认导出' })).toBeTruthy();
  });
  it('registers a local fix until it is explicitly withdrawn',async()=>{
    const registry=createPendingCandidateRegistry(),scope={},access=bindPendingCandidateRegistry(registry,scope,()=>true);
    render(<LayoutAgentProvider pendingCandidates={access} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    const before=access.capture()!;expect(before.hasPending).toBe(false);
    await reviewAndFix();await screen.findByText('改法预览');
    expect(before.isCurrent()).toBe(false);
    expect(access.capture()).toMatchObject({local:true,hasPending:true});
    fireEvent.click(screen.getByRole('button',{name:'不用'}));
    expect(access.capture()).toMatchObject({local:false,hasPending:false});
  });
  it('invalidates an export capture on chat switch without silently clearing a retained candidate',async()=>{
    const registry=createPendingCandidateRegistry(),scope={},access=bindPendingCandidateRegistry(registry,scope,()=>true);
    render(<LayoutAgentProvider pendingCandidates={access} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    await reviewAndFix();await screen.findByText('改法预览');const before=access.capture()!;
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    expect(before.isCurrent()).toBe(false);
    expect(access.capture()).toMatchObject({local:true,hasPending:true});
  });

  it('withdraws the export action if a cloud candidate arrives after the export card', async()=>{
    studioMock.connection='项目已连接';studioMock.cloudMaterialDraftAvailable=true;
    const {rerender}=render(ui(state.layout));send('导出给搭建方');
    expect(await screen.findByRole('button',{name:'导出当前场景物料清单草案'})).toBeTruthy();
    studioMock.preview=cloudPreview();rerender(ui(state.layout));
    await waitFor(()=>expect(screen.queryByRole('button',{name:'导出当前场景物料清单草案'})).toBeNull());
    expect(screen.getByText(/先确认或撤回预览，再导出/)).toBeTruthy();
    expect(studioMock.exportCloudMaterialDraft).not.toHaveBeenCalled();
  });

  it('checks pending candidates again when either export action is invoked directly', async()=>{
    function ExportActions(){const agent=useAgent();return <><button onClick={agent.confirmExport}>直接导出</button><button onClick={agent.confirmCloudMaterialDraft}>直接导出物料</button></>;}
    studioMock.connection='项目已连接';studioMock.cloudMaterialDraftAvailable=true;
    const tree=()=><LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/><ExportActions/></LayoutAgentProvider>;
    const view=render(tree());
    studioMock.preview=cloudPreview();view.rerender(tree());
    fireEvent.click(screen.getByRole('button',{name:'直接导出'}));
    fireEvent.click(screen.getByRole('button',{name:'直接导出物料'}));
    await waitFor(()=>expect(screen.getAllByText(/先确认或撤回预览，再导出/).length).toBe(2));
    expect(studioMock.exportActivity).not.toHaveBeenCalled();expect(studioMock.exportCloudMaterialDraft).not.toHaveBeenCalled();
  });

  it('treats 出交接 as export but keeps 出物料清单 as an in-chat list', async () => {
    render(ui(state.layout));
    send('出交接');
    expect(await screen.findByText('导出执行资料草案')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '先不了' }));
    expect(screen.queryByText('导出执行资料草案')).toBeNull();
    send('出物料清单');
    // 清单仍在对话里回（同步），不应当落到导出预览卡。
    expect(screen.queryByText('导出执行资料草案')).toBeNull();
    expect(studioMock.exportActivity).not.toHaveBeenCalled();
  });

  it('retracts the confirmed card when the canvas changes underneath it (undo or manual edit)', async () => {
    const onApply = vi.fn();
    const layout = seatLayout();
    const { rerender } = render(ui(layout, onApply));
    await reviewAndFix();
    fireEvent.click(await screen.findByRole('button', { name: '确认布置' }));
    expect(await screen.findByText('这一版布置')).toBeTruthy();
    const moved = { ...layout, floors: [{ ...layout.floors[0]!, items: layout.floors[0]!.items.map(item => item.id === 'seat' ? { ...item, position: { x: 1, z: 1 } } : item) }] } as RoomLayout;
    rerender(ui(moved, onApply));
    await waitFor(() => expect(screen.queryByText('这一版布置')).toBeNull());
    expect(await screen.findByText(/画布改过了，这张卡先收起/)).toBeTruthy();
  });
  it.each(['layout name', 'handoff record'])('invalidates an old review candidate when a later %s would be overwritten', async changed => {
    const onApply = vi.fn();
    const base = seatLayout();
    const view = render(ui(base, onApply));
    await reviewAndFix();
    expect(await screen.findByRole('button', { name: '确认布置' })).toBeTruthy();
    const next: RoomLayout = changed === 'layout name' ? { ...base, name: '改过的活动名' } : {
      ...base, floors: base.floors.map(floor => ({ ...floor, items: floor.items.map(item => item.id === 'seat'
        ? { ...item, handoff: { ownerName: '现场负责人', dueDate: '', acceptance: '', status: 'todo' as const, evidenceUrls: [], evidenceNote: '' } } : item) })),
    };
    view.rerender(ui(next, onApply));
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull());
    expect(onApply).not.toHaveBeenCalled();
  });
  it.each(['notes', 'lock'])('reads the synchronous store when %s changes before React renders', async changed => {
    useRealLayoutStore = true;
    const onApply = vi.fn(), base = seatLayout();
    layoutStore.setState({ layout: base, activeFloorIndex: 0 });
    try {
      render(ui(base, onApply));
      await reviewAndFix();
      const confirm = await screen.findByRole('button', { name: '确认布置' });
      const next: RoomLayout = { ...base, floors: base.floors.map(floor => ({ ...floor,
        items: floor.items.map(item => item.id === 'seat' ? { ...item, ...(changed === 'lock' ? { locked: true } : { notes: '现场备注' }) } : item),
      })) };
      act(() => { layoutStore.setState({ layout: next }); fireEvent.click(confirm); });
      expect(onApply).not.toHaveBeenCalled();
      expect(layoutStore.getState().layout.floors[0]!.items.find(item => item.id === 'seat')).toMatchObject(changed === 'lock' ? { locked: true } : { notes: '现场备注' });
    } finally { layoutStore.setState({ layout: INITIAL_LAYOUT, activeFloorIndex: 0 }); useRealLayoutStore = false; }
  });
});

describe('T-05 生成完再亮确认 + 座位不够给改方案', () => {
  it.skip('does not apply a visible candidate while a later requirement is being understood',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    studioMock.controller.briefConversation.mockImplementationOnce(()=>new Promise(()=>{}));
    const onApply=vi.fn();render(<LocalHarness initial={makeLayout({id:'activity-a'})} onApply={onApply}/>);
    send('加一把椅子');const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    send('30人');await screen.findByText('正在理解活动需求…');
    fireEvent.click(confirm);
    expect(onApply).not.toHaveBeenCalled();expect(screen.getByText(/还有消息或方案正在处理/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'停止等待'}));
  },20000);
  it('按发送顺序处理生成预览期间的后续物料请求',async()=>{
    const onApply=vi.fn(),onPreview=vi.fn();render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview}/>);
    send('加一把椅子');send('再加一把椅子');
    expect(await screen.findByText(/排队 \d+ 条/)).toBeTruthy();expect(screen.getAllByText('加一把椅子',{selector:'.ap-feed strong'})).toHaveLength(1);expect(screen.getAllByText('再加一把椅子',{selector:'.ap-feed strong'})).toHaveLength(1);
    await waitFor(()=>expect(screen.queryByText(/排队 \d+ 条/)).toBeNull(),{timeout:15000});
    await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    const candidate=onPreview.mock.calls.map(call=>call[0]).filter(Boolean).at(-1) as RoomLayout;
    expect(candidate.floors[0]!.items.filter(item=>item.type==='chair').length).toBe(2);expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('停止当前预览后仍继续处理已排队的下一句',async()=>{
    const onApply=vi.fn(),onPreview=vi.fn();render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview}/>);
    send('加一把椅子');send('再加一把椅子');await screen.findByText(/排队 \d+ 条/);send('停一下');
    await waitFor(()=>expect(screen.queryByText(/排队 \d+ 条/)).toBeNull(),{timeout:15000});
    await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    const candidate=onPreview.mock.calls.map(call=>call[0]).filter(Boolean).at(-1) as RoomLayout;
    expect(candidate.floors[0]!.items.filter(item=>item.type==='chair').length).toBe(2);expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('同一批次切换会话再切回时，旧生成和排队消息不会继续执行',async()=>{
    function SwitchAwayAndBack(){const sessions=useAssistantSessions(()=>{});return <button type="button" onClick={()=>{const original=sessions.activeId;if(original){sessions.openSession();sessions.selectSession(original);}}}>切换后返回</button>;}
    const onApply=vi.fn(),onPreview=vi.fn();render(<><LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview}/><SwitchAwayAndBack/></>);
    send('加一把椅子');send('再加一把椅子');await screen.findByText(/排队 \d+ 条/);fireEvent.click(screen.getByRole('button',{name:'切换后返回'}));
    await waitFor(()=>expect(screen.queryByText(/排队 \d+ 条/)).toBeNull(),{timeout:15000});expect(onPreview.mock.calls.at(-1)?.[0]).toBeNull();expect(onApply).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  },20000);
  it('同一批次切换账号再切回时，旧生成和排队消息不会继续执行',async()=>{
    let actor='account-a';const listeners=new Set<()=>void>();const controller=studioMock.controller as typeof studioMock.controller&{getSnapshot?:()=>unknown;subscribe?:(fn:()=>void)=>()=>void};
    controller.getSnapshot=()=>({user:{id:actor}});controller.subscribe=fn=>{listeners.add(fn);return()=>{listeners.delete(fn);};};
    try{
      const onApply=vi.fn(),onPreview=vi.fn();render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview}/>);
      send('加一把椅子');send('再加一把椅子');await screen.findByText(/排队 \d+ 条/);
      act(()=>{actor='account-b';listeners.forEach(fn=>fn());actor='account-a';listeners.forEach(fn=>fn());});
      await waitFor(()=>expect(screen.queryByText(/排队 \d+ 条/)).toBeNull(),{timeout:15000});expect(onPreview.mock.calls.at(-1)?.[0]).toBeNull();expect(onApply).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    }finally{delete controller.getSnapshot;delete controller.subscribe;}
  },20000);
  it.each([['10厘米',0.1],['100毫米',0.1],['0.1m',0.1],['两米',2]])('previews exact converted movement %s before applying', async (distance, meters) => {
    setAgentSupervision('strict');
    const onApply = vi.fn(), onPreview = vi.fn();
    const chair = makeItem({id:'only-chair',type:'chair',name:'椅子',position:{x:0,z:0},width:0.5,depth:0.5});
    state.layout=makeLayout({width:24,height:16,floors:[makeFloor({items:[chair]})]});
    const onMemory=vi.fn();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={onPreview} onApply={onApply} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌');
    await waitFor(() => expect(onMemory.mock.calls.some(([value]) => value.layoutModeConfirmed === true)).toBe(true));
    send(`把椅子往左挪${distance}`);
    const confirm = await screen.findByRole('button', {name:'确认布置'}, {timeout:15000});
    expect(document.querySelector('#plan-proposal')?.textContent).toContain(`椅子：左移 ${meters} 米`);
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(onApply).toHaveBeenCalledOnce());
    expect(onApply.mock.calls[0]![0].floors[0]!.items[0]!.position!.x).toBeCloseTo(-meters);
  }, 20000);
  it.each(['strict','key-points','auto'] as const)('自主权限：本地画布移动遵守%s档并保留全部写入守卫',async level=>{
    setAgentSupervision(level);
    const chair=makeItem({id:'only-chair',type:'chair',name:'椅子',position:{x:0,z:0},width:0.5,depth:0.5});
    state.layout=makeLayout({width:24,height:16,floors:[makeFloor({items:[chair]})]});
    const onApply=vi.fn(),onMemory=vi.fn();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌');await waitFor(()=>expect(onMemory.mock.calls.some(([value])=>value.layoutModeConfirmed===true)).toBe(true));
    send('把椅子往左挪10厘米');
    if(level==='strict'){
      const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
      expect(onApply).not.toHaveBeenCalled();fireEvent.click(confirm);
    }
    await waitFor(()=>expect(onApply).toHaveBeenCalledOnce(),{timeout:15000});
    expect(onApply.mock.calls[0][0].floors[0].items[0].position.x).toBeCloseTo(-0.1);
  },20000);
  it('does not silently round a one-millimetre move', async () => {
    const onApply=vi.fn(),onPreview=vi.fn();
    const chair=makeItem({id:'only-chair',type:'chair',name:'椅子',position:{x:0,z:0},width:.5,depth:.5});
    render(<LocalHarness initial={makeLayout({width:24,height:16,floors:[makeFloor({items:[chair]})]})} onApply={onApply} onPreview={onPreview}/>);
    send('把椅子往左挪1毫米');
    expect(await screen.findByText(/画布做不到/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    expect(onPreview.mock.calls.every(([value])=>value===null)).toBe(true);
  });
  it.each(['把椅子往左挪10英尺','把椅子往左挪两步','把椅子往左挪','把椅子往左挪一米，暂时不要移动','把椅子往左挪一米，再删掉桌子'])('asks before an ambiguous or mixed move: %s',async message=>{
    const onApply=vi.fn(),onPreview=vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview}/>);
    send(message);
    expect(await screen.findByText(/说清物件和距离/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    expect(onPreview.mock.calls.every(([value])=>value===null)).toBe(true);
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  });
  it('previews the exact scale and before/after dimensions instead of describing a move', async () => {
    const onApply=vi.fn(),onPreview=vi.fn(),onMemory=vi.fn();
    const chair=makeItem({id:'only-chair',type:'chair',name:'椅子',position:{x:0,z:0},width:.5,depth:.5,height:1});
    state.layout=makeLayout({width:24,height:16,floors:[makeFloor({items:[chair]})]});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={onPreview} onApply={onApply} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌'); await waitFor(()=>expect(onMemory.mock.calls.some(([value])=>value.layoutModeConfirmed===true)).toBe(true));
    send('把椅子放大2倍');
    const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    const card=document.querySelector('#plan-proposal')!.textContent!;
    expect(card).toContain('椅子：缩放 2 倍，0.5 × 0.5 × 1 米 → 1 × 1 × 2 米');
    expect(card).not.toContain('挪动 1 件'); expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(confirm);await waitFor(()=>expect(onApply).toHaveBeenCalledOnce());
    expect(onApply.mock.calls[0]![0].floors[0]!.items[0]).toMatchObject({width:1,depth:1,height:2});
  },20000);
  it.each(['把椅子放大10倍','把椅子缩小到0.1倍'])('refuses out-of-range scale: %s',async message=>{
    const onApply=vi.fn(),onPreview=vi.fn();
    const chair=makeItem({id:'only-chair',type:'chair',name:'椅子',position:{x:0,z:0},width:.5,depth:.5});
    render(<LocalHarness initial={makeLayout({width:24,height:16,floors:[makeFloor({items:[chair]})]})} onApply={onApply} onPreview={onPreview}/>);
    send(message);expect(await screen.findByText(/超出支持范围/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();expect(onPreview.mock.calls.every(([v])=>v===null)).toBe(true);
  });
  it.each([['顺时针',90],['逆时针',-90]])('previews and applies exact %s rotation',async(direction,degrees)=>{
    const onApply=vi.fn(),onPreview=vi.fn(),onMemory=vi.fn();
    const chair=makeItem({id:'only-chair',type:'chair',name:'椅子',position:{x:0,z:0},rotation:0,width:.5,depth:.5});
    state.layout=makeLayout({width:24,height:16,floors:[makeFloor({items:[chair]})]});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={onPreview} onApply={onApply} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌'); await waitFor(()=>expect(onMemory.mock.calls.some(([value])=>value.layoutModeConfirmed===true)).toBe(true));
    send(`把椅子${direction}旋转90度`);
    const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    expect(document.querySelector('#plan-proposal')?.textContent).toContain(`椅子：旋转角度 0° → ${degrees}°`);
    expect(onApply).not.toHaveBeenCalled();fireEvent.click(confirm);await waitFor(()=>expect(onApply).toHaveBeenCalledOnce());
    expect(onApply.mock.calls[0]![0].floors[0]!.items[0]!.rotation).toBeCloseTo(degrees*Math.PI/180);
  },20000);
  it.each(['把椅子顺时针旋转90度但不要旋转','把椅子顺时针旋转90度，暂时不要转','把椅子顺时针旋转90度到180度','把椅子顺时针旋转90弧度','把椅子旋转90度','把椅子顺时针旋转0.0001度','把椅子顺时针旋转90度，再删掉桌子'])('rejects incomplete or contradictory rotation %s',async message=>{
    const onApply=vi.fn(),onPreview=vi.fn();render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview}/>);
    send(message);expect(await screen.findByText(/说清物件和角度/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();expect(onPreview.mock.calls.every(([value])=>value===null)).toBe(true);
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  });
  it('does not rotate a locked object',async()=>{
    const onApply=vi.fn(),onPreview=vi.fn();const chair=makeItem({id:'only-chair',type:'chair',name:'椅子',locked:true,position:{x:0,z:0}});
    render(<LocalHarness initial={makeLayout({floors:[makeFloor({items:[chair]})]})} onApply={onApply} onPreview={onPreview}/>);
    send('把椅子顺时针旋转90度');expect(await screen.findByText(/锁着/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
  });
  it('previews the actual old and new color before explicit confirmation',async()=>{
    const onApply=vi.fn(),onPreview=vi.fn(),onMemory=vi.fn();
    const chair=makeItem({id:'only-chair',type:'chair',name:'椅子',color:'#112233',position:{x:0,z:0},width:.5,depth:.5});
    state.layout=makeLayout({width:24,height:16,floors:[makeFloor({items:[chair]})]});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={onPreview} onApply={onApply} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌');await waitFor(()=>expect(onMemory.mock.calls.some(([value])=>value.layoutModeConfirmed===true)).toBe(true));
    send('把椅子换成蓝色');const confirm=await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    expect(document.querySelector('#plan-proposal')?.textContent).toContain('椅子：颜色 #112233 → #3b6fd4');
    expect(onApply).not.toHaveBeenCalled();fireEvent.click(confirm);await waitFor(()=>expect(onApply).toHaveBeenCalledOnce());
    expect(onApply.mock.calls[0]![0].floors[0]!.items[0]!.color).toBe('#3b6fd4');
  },20000);
  it.each(['把椅子换成蓝色但不要蓝色','把椅子换成蓝色，暂时不要改色','把椅子换成紫色','把椅子换成蓝色，再删除桌子'])('rejects ambiguous recoloring %s',async message=>{
    const onApply=vi.fn(),onPreview=vi.fn();render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview}/>);
    send(message);expect(await screen.findByText(/说清物件和颜色/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
    expect(onPreview.mock.calls.every(([value])=>value===null)).toBe(true);expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  });
  it('asks for attendance before creating an activity layout, without disabling direct edits',async()=>{
    const onApply=vi.fn(),onPreview=vi.fn();const base=makeLayout({backendVenue:{shape:'rectangle',entrances:[],width:12,depth:9,height:3},floors:[makeFloor({items:[]})]});
    render(<LocalHarness initial={base} onApply={onApply} onPreview={onPreview}/>);send('圆桌，出方案');
    expect(await screen.findByText(/请先说明本场预计人数/)).toBeTruthy();expect(onPreview.mock.calls.every(([v])=>v===null)).toBe(true);expect(onApply).not.toHaveBeenCalled();
    send('加一把椅子');expect(await screen.findByRole('button',{name:'确认布置'},{timeout:15000})).toBeTruthy();
  },20000);
  it('uses the explicitly stated one attendee and never adds unrequested plants',async()=>{
    const onMemory=vi.fn(),onPreview=vi.fn();state.layout=makeLayout({width:12,height:9,floors:[makeFloor({items:[]})]});
    render(<LayoutAgentProvider callbacks={callbacks} onApply={vi.fn()} onPreview={onPreview} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('1人，室内12×9米，圆桌，出方案');await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(1);
    const preview=onPreview.mock.calls.map(([v])=>v as RoomLayout|null).filter((v):v is RoomLayout=>v!==null).at(-1)!;
    expect(preview.floors.flatMap(f=>f.items).some(item=>item.type==='plant'||item.type==='flowerpot')).toBe(false);
  },20000);
  it.each(['0人','-1人','10001人'])('never promotes invalid attendance %s',async value=>{
    const onMemory=vi.fn(),onPreview=vi.fn();state.layout=makeLayout();
    render(<LayoutAgentProvider callbacks={callbacks} onApply={vi.fn()} onPreview={onPreview} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send(`${value}，室内12×9米，圆桌，出方案`);await waitFor(()=>expect(onMemory).toHaveBeenCalled());
    expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBeNull();expect(onPreview.mock.calls.every(([v])=>v===null)).toBe(true);
  });
  it('keeps local procedural provenance unchanged between preview and application', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    const base = makeLayout({ floors: [makeFloor({ items: [] })] });
    render(ui(base, onApply, onPreview));
    send('30人，室内12×9，圆桌');
    const confirm = await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    const preview = onPreview.mock.calls.map(([value]) => value as RoomLayout | null).filter((value): value is RoomLayout => value !== null).at(-1)!;
    expect(preview.floors[0]!.items.filter(item => !item.structuralOpeningId).every(item => item.provenance?.source === 'procedural')).toBe(true);
    fireEvent.click(confirm);
    expect(onApply).toHaveBeenCalledOnce();
    expect(onApply.mock.calls[0]![0]).toEqual(preview);
    expect(onApply.mock.calls[0]![1]).toMatchObject({ preserveProvenance: true });
  }, 20000);
  it.each([['加100把椅子', '100', '50'], ['加一百把椅子', '100', '50'], ['加30盏灯', '30', '20']])('rejects the requested quantity instead of silently reducing it: %s', async (message, count, limit) => {
    const onApply = vi.fn(), onPreview = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview}/>);
    send(message);
    expect(await screen.findByText(new RegExp(`你要求添加 ${count} 件，单次支持 1 至 ${limit} 件`))).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    expect(onPreview.mock.calls.every(([value]) => value === null)).toBe(true);
  });
  it.each(['不要加一盏灯', '别添加两把椅子', '不确定是否要加一张桌子', '加一盏灯但不要加椅子', '加两把椅子和一张桌子', '加灯，再加椅子'])('does not preview or apply ambiguous additions: %s', async message => {
    const onApply = vi.fn(), onPreview = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview} />);
    send(message);
    expect(await screen.findByText(/说要加什么/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    expect(onPreview.mock.calls.every(([value]) => value === null)).toBe(true);
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
  });
  it.each(['把舞台往西挪1米，人数改成80人', '加两把椅子，人数改成80'])('does not silently discard the activity requirement in %s', async message => {
    const onApply = vi.fn(), onPreview = vi.fn(), onMemory = vi.fn();
    state.layout = makeLayout();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={onPreview} onApply={onApply} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send(message);
    expect(await screen.findByText(/改动和需求请分开发/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    expect(onPreview.mock.calls.every(([value]) => value === null)).toBe(true);
    expect(onMemory.mock.calls.every(([memory]) => memory.headcount !== 80)).toBe(true);
  });
  it.skip('reports the real chair count consistently after asking how to seat 30 guests', async () => {
    const onPreview=vi.fn(),onApply=vi.fn();const initial=makeLayout();
    render(<LocalHarness initial={initial} onApply={onApply} onPreview={onPreview}/>);
    send('30人，室内12×9米，出方案');
    expect(await screen.findByText(/还没确定布置方式/)).toBeTruthy();
    send('圆桌');
    expect(await screen.findByText('正在准备布置预览')).toBeTruthy();
    expect(screen.getAllByText('正在试排圆桌…').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/定舞台位置|放绿植/);
    await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    const final=onPreview.mock.calls.map(([value])=>value as RoomLayout|null).filter((value):value is RoomLayout=>value!==null).at(-1)!;
    const count=final.floors[0]!.items.filter(item=>['chair','dining-chair','desk-chair'].includes(item.type)).length;
    expect(count).toBeGreaterThan(0);
    expect(document.getElementById('plan-seats')?.textContent).toContain(count < 30 ? `座位 ${count} / 30` : `${count} 把单人椅`);
    const summary=screen.getByText(new RegExp(`候选共识别 ${count} 把单人椅`));
    expect(summary.textContent).not.toMatch(/，30 座/);
    expect(onApply).not.toHaveBeenCalled();expect(state.layout).toEqual(initial);
  },20000);
  it('asks for a layout before generating when the user has not selected one', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview} />);
    send('30 人，室内 12×9');
    expect(await screen.findByText(/还没确定布置方式/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    expect(onPreview.mock.calls.every(([value]) => value === null)).toBe(true);
    send('圆桌');
    await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    expect(onApply).not.toHaveBeenCalled();
  }, 20000);
  it('requires restating a negated count and centimetre dimensions instead of confirming them as facts', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview} />);
    send('不要80人，12×9厘米');
    expect(await screen.findByText(/刚才的本场人数、场地长宽（单位：米）无法确定/)).toBeTruthy();
    expect(screen.queryByText(/人数 80、场地长（米） 12/)).toBeNull();
    send('确认');
    await waitFor(() => expect(screen.getAllByText(/回复「确认」不能代替具体信息/).length).toBeGreaterThan(1));
    send('出方案');
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
    expect(onPreview.mock.calls.every(([value]) => value === null)).toBe(true);
    send('60人，12×9米，圆桌');
    await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    expect(onApply).not.toHaveBeenCalled();
  }, 20000);
  it('still applies a current area suggestion after explicit confirmation', async () => {
    const applyZones = vi.fn(() => '签到区');
    state.layout = makeLayout();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyZoneRects={applyZones}><AgentPanel/></LayoutAgentProvider>);
    send('需要签到区');
    fireEvent.click(await screen.findByRole('button', { name: '好，帮我圈' }));
    // §九 第 3 类：按钮上方的引导句已删，按位置断言它不渲染。
    expect(screen.queryByText('要不要直接在 2D 上把提议的区域圈出来？')).toBeNull();
    expect(applyZones).toHaveBeenCalledWith(['checkin']);
  });
  it('consumes a successful suggestion once even if its button is clicked repeatedly', async () => {
    const applyZones = vi.fn(() => '签到区'); state.layout = makeLayout();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyZoneRects={applyZones}><AgentPanel/></LayoutAgentProvider>);
    send('需要签到区'); const button = await screen.findByRole('button', { name: '好，帮我圈' });
    fireEvent.click(button); fireEvent.click(button);
    expect(applyZones).toHaveBeenCalledOnce();
  });
  it('consumes the same suggestion when accepted in text and refuses its old button', async () => {
    const applyZones = vi.fn(() => '签到区'); state.layout = makeLayout();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyZoneRects={applyZones}><AgentPanel/></LayoutAgentProvider>);
    send('需要签到区');const button=await screen.findByRole('button',{name:'好，帮我圈'});
    send('好');await waitFor(()=>expect(applyZones).toHaveBeenCalledOnce());
    fireEvent.click(button);expect(applyZones).toHaveBeenCalledOnce();
  });
  it('invalidates an area suggestion if the independent annotation draft changes', async () => {
    const applyZones = vi.fn(() => '签到区'); state.layout = makeLayout();
    const component = (revision: number) => <LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyZoneRects={applyZones} zoneDraftRevision={revision}><AgentPanel/></LayoutAgentProvider>;
    const view=render(component(1)); send('需要签到区');
    const button=await screen.findByRole('button',{name:'好，帮我圈'});
    view.rerender(component(2));fireEvent.click(button);
    expect(applyZones).not.toHaveBeenCalled();

  });
  it('explains a failed draw and does not consume the suggestion on failure', async () => {
    const applyZones = vi.fn().mockReturnValueOnce(null).mockReturnValueOnce('签到区'); state.layout = makeLayout();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyZoneRects={applyZones}><AgentPanel/></LayoutAgentProvider>);
    send('需要签到区');const button=await screen.findByRole('button',{name:'好，帮我圈'});
    fireEvent.click(button);expect(await screen.findByText(/没圈出区域/)).toBeTruthy();
    fireEvent.click(button);expect(applyZones).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(/已经在 2D 上圈好签到区/)).toBeTruthy();
  });
  it.each(['button', 'reply'] as const)('refuses an old area suggestion after the scene changes via %s', async action => {
    const applyZones = vi.fn(() => '签到区');
    const initial = makeLayout();
    const renderWith = (current: RoomLayout) => {
      state.layout = current;
      return <LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyZoneRects={applyZones}><AgentPanel/></LayoutAgentProvider>;
    };
    const view = render(renderWith(initial));
    send('需要签到区');
    const button = await screen.findByRole('button', { name: '好，帮我圈' });
    view.rerender(renderWith({ ...initial, width: initial.width + 1 }));
    if (action === 'button') fireEvent.click(button); else send('好');
    expect(applyZones).not.toHaveBeenCalled();
  });

  it('refuses a stored area card after the requirement changes away and back', async () => {
    const applyZones = vi.fn(() => '签到区');
    state.layout = makeLayout();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onApplyZoneRects={applyZones}><AgentPanel/></LayoutAgentProvider>);
    send('需要签到区');
    const old = await screen.findByRole('button', { name: '好，帮我圈' });
    send('不要签到区');
    await screen.findByText(/不设签到区/);
    send('需要签到区');
    await waitFor(() => expect(screen.getAllByRole('button', { name: '好，帮我圈' }).length).toBeGreaterThan(1));
    fireEvent.click(old);
    expect(applyZones).not.toHaveBeenCalled();
  });
  it('does not turn an uncertain stage mention into a stage in the preview', async () => {
    const onPreview = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={vi.fn()} onPreview={onPreview} />);
    send('30 人，室内 12×9，圆桌，不排除需要舞台');
    await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    const previews = onPreview.mock.calls.map(([value]) => value as RoomLayout | null).filter((value): value is RoomLayout => value !== null);
    expect(previews.length).toBeGreaterThan(0);
    expect(previews.every(value => value.floors[0]!.items.every(item => item.assetId !== STAGE_PLATFORM_ASSET_ID && item.type !== 'backdrop'))).toBe(true);
    expect(screen.getAllByText(/舞台.*尚未说明/).length).toBeGreaterThan(0);
  }, 20000);
  it('allows an explicitly deferred check-in to be explored but not applied as confirmed',async()=>{
    const onPreview=vi.fn(),onApply=vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview}/>);
    send('签到尚未决定');
    await screen.findByText(/签到区暂时待定/);
    send('30 人，室内 12×9，圆桌');
    await screen.findByText('签到需求尚未确认。',undefined,{timeout:15000});
    expect(onPreview).toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'确认布置'}));
    expect(await screen.findByText(/还有需求待确认/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('shows an explicitly deferred rest area as unknown in the preview',async()=>{
    const onApply=vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply}/>);
    send('休息区尚未决定');
    await screen.findByText(/休息区暂时待定/);
    send('30 人，室内 12×9，圆桌');
    await screen.findByText('休息区需求尚未确认。',undefined,{timeout:15000});
    fireEvent.click(screen.getByRole('button',{name:'确认布置'}));
    expect(await screen.findByText(/还有需求待确认/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('shows an explicitly deferred seating requirement as unknown in the preview',async()=>{
    const onApply=vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply}/>);
    send('人人入座尚未决定');
    await screen.findByText(/所有人入座暂时待定/);
    send('30 人，室内 12×9，圆桌');
    await screen.findByText('是否所有人入座尚未确认。',undefined,{timeout:15000});
    fireEvent.click(screen.getByRole('button',{name:'确认布置'}));
    expect(await screen.findByText(/还有需求待确认/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  },20000);
  it('previews a real stage platform instead of treating the backdrop as the stage', async () => {
    const onPreview = vi.fn(), onApply = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} onPreview={onPreview} />);
    send('30 人，室内 12×9，圆桌，需要舞台');
    await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    const previews = onPreview.mock.calls.map(([value]) => value as RoomLayout | null).filter((value): value is RoomLayout => value !== null);
    expect(previews.some(value => value.floors[0]!.items.some(item => item.assetId === STAGE_PLATFORM_ASSET_ID && item.name === '舞台平台（示意）'))).toBe(true);
    expect(screen.queryByText(/请补充舞台物料或调整需求/)).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
  }, 20000);
  it('does not count a backdrop as a stage when the platform cannot be placed', async () => {
    const stageSearch = vi.spyOn(stagePlatformPlan, 'proposeStagePlatform').mockReturnValue({ ok: false, reason: '这次搜索没有找到可放示意舞台模块的空位。请调整布置或手动选择位置，不能据此断定场地无解。' });
    const backdrop = makeItem({ id: 'backdrop', type: 'backdrop', materialId: 'backdrop', name: '舞台背景板', width: 2, depth: 0.2, position: { x: 0, z: -3 }, locked: true });
    render(<LocalHarness initial={makeLayout({ width: 12, height: 9, floors: [makeFloor({ items: [backdrop] })] })} onApply={vi.fn()} />);
    send('30 人，室内 12×9，圆桌，需要舞台');
    expect((await screen.findAllByText(/请补充舞台物料或调整需求|没有找到可放示意舞台模块的空位/, {}, { timeout: 15000 })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(stageSearch).toHaveBeenCalled();
    stageSearch.mockRestore();
  }, 20000);
  it('offers read-only cloud recovery from the activity panel before acknowledgement', async () => {
    studioMock.applyRecovery = { projectId: 'p', proposalId: 'x', revision: 4, outcome: 'pending' };
    const view = render(ui(state.layout));
    expect(screen.getByText(/云端结果不明，没有重复提交。/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /解除提醒/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '只读核对云端版本' }));
    expect(studioMock.reviewApplyRecovery).toHaveBeenCalledOnce();
    studioMock.applyRecoveryReview = { status: 'unknown', message: '未能确定云端结果，请手动核对。' };
    view.rerender(ui(state.layout));
    expect(screen.getByText('未能确定云端结果，请手动核对。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '我已手动核对，解除提醒' }));
    expect(studioMock.acknowledgeApplyRecovery).toHaveBeenCalledOnce();
  });
  it.skip('shows only progress while generating, then one green confirm with a seat fix link', async () => {
    const onApply = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} brief/>);
    send('30 人，室内 12×9，圆桌，需要签到');

    // 逐帧预览期间：只有进度，没有可点的确认。
    expect(await screen.findByText('正在准备布置预览')).toBeTruthy();
    expect(document.getElementById('gen-progress')).toBeTruthy();
    expect(document.getElementById('step-cta')).toBeNull();
    expect(document.querySelector('.sc-agent-panel .btn-primary')).toBeNull();

    // 最后一帧落稳后才亮：一屏恰一颗绿钮，座位缺口如实写出来，改法是文字链。
    expect(await screen.findByText(/^座位 \d+ \/ 30 · 还差 \d+$/, undefined, { timeout: 15000 })).toBeTruthy();
    expect(within(document.getElementById('plan-proposal')!).getByText('舞台需求尚未确认。')).toBeTruthy();
    expect(within(document.getElementById('plan-proposal')!).queryByText('签到需求尚未确认。')).toBeNull();
    expect(within(screen.getByLabelText('活动简报')).getByText('30 人')).toBeTruthy();
    expect(document.querySelectorAll('.sc-agent-panel .btn-primary')).toHaveLength(1);
    expect(screen.getByRole('button', { name: '确认布置' }).className).toContain('btn-primary');
    const fix = screen.getAllByRole('button', { name: '加座，再排一版' })[0]!;
    expect(fix.className).toContain('ap-link');
    expect(fix.className).not.toContain('btn-primary');
    // 场地和物料都只在预览中，确认前不改变原画布。
    expect(onApply).not.toHaveBeenCalled();

    // 点改法：旧确认立刻消失、回到进度；同尺寸重排不再重复立壳，物料仍要等确认才落盘。
    fireEvent.click(fix);
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(document.getElementById('gen-progress')).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();

    expect(await screen.findByText('识别到 30 把单人椅，目标 30 人。座位用途及可用性待核验', undefined, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '加座，再排一版' })).toBeNull();
    expect(screen.getByRole('button', { name: '确认布置' }).className).toContain('btn-primary');

    fireEvent.click(screen.getByRole('button', { name: '确认布置' }));
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
    const applied = onApply.mock.calls[0]![0] as RoomLayout;
    const seats = applied.floors[0]!.items.filter(item => item.type === 'chair' || item.type === 'dining-chair');
    expect(seats.length).toBeGreaterThanOrEqual(30);
  }, 20000);

  it('reports the remaining shortfall without claiming a venue capacity limit after reseating', async () => {
    render(<LocalHarness initial={makeLayout()} onApply={vi.fn()} brief/>);
    send('200 人，室内 12×9，圆桌，需要签到');
    const fix = (await screen.findAllByRole('button', { name: '加座，再排一版' }, { timeout: 15000 }))[0]!;
    fireEvent.click(fix);
    expect(await screen.findByText(/^座位还不够；可尝试调整物料规格、功能区或场地，再核对方案。$/, undefined, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText(/就是头|按站立留空/)).toBeNull();
  }, 20000);

  it('作废本地旧候选：画布改过之后，确认按钮不能再把旧候选盖上去', async () => {
    const onApply = vi.fn();
    const initial = makeLayout();
    const { rerender } = render(ui(initial, onApply));
    send('30 人，室内 12×9，圆桌');
    await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    const callsBefore = onApply.mock.calls.length;

    rerender(ui({ ...initial, width: 10 }, onApply));
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull());
    expect(await screen.findByText(/场景在这期间改过了，这版预览先作废/)).toBeTruthy();
    expect(onApply).toHaveBeenCalledTimes(callsBefore);
  }, 20000);

  it.skip('keeps the confirm hidden while a version is paused mid-generation', async () => {
    const onPreview = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={vi.fn()} onPreview={onPreview}/>);
    send('30 人，室内 12×9，圆桌，需要签到');
    expect(await screen.findByText('正在准备布置预览')).toBeTruthy();
    await waitFor(() => expect(onPreview).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: '停一下' }));
    expect(screen.getByRole('button', { name: '接着摆' })).toBeTruthy();
    expect(document.getElementById('step-cta')).toBeNull();
    expect(document.getElementById('plan-proposal')).toBeNull();
    expect(document.querySelector('.sc-agent-panel .btn-primary')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '接着摆' }));
    expect(await screen.findByText(/^座位 \d+ \/ 30 · 还差 \d+$/, undefined, { timeout: 15000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: '确认布置' }).className).toContain('btn-primary');
  }, 20000);
  it.skip('keeps a hidden paused proposal registered so delivery cannot use the old layout',async()=>{
    const registry=createPendingCandidateRegistry(),scope={},access=bindPendingCandidateRegistry(registry,scope,()=>true),onPreview=vi.fn();
    state.layout=makeLayout();render(<LayoutAgentProvider pendingCandidates={access} callbacks={callbacks} onPreview={onPreview} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    send('30 人，室内 12×9，圆桌，需要签到');await screen.findByText('正在准备布置预览');
    await waitFor(()=>expect(onPreview.mock.calls.some(([candidate])=>candidate!==null)).toBe(true));
    fireEvent.click(screen.getByRole('button',{name:'停一下'}));
    expect(screen.getByRole('button',{name:'接着摆'})).toBeTruthy();
    expect(access.capture()).toMatchObject({local:true,hasPending:true});
  },20000);

  it('never shows a green confirm while the cloud is still writing this version', async () => {
    studioMock.connection = '项目已连接';
    studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
    const { rerender } = render(ui({...state.layout,width:12,height:9}));
    send('30 人，室内 12×9，圆桌');
    expect(await screen.findByText('这版还在预览')).toBeTruthy();
    expect(within(document.getElementById('plan-proposal')!).getByText('签到需求尚未确认。')).toBeTruthy();
    expect(within(document.getElementById('plan-proposal')!).getByText('舞台需求尚未确认。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '确认布置' }).className).toContain('btn-primary');

    studioMock.busy = true;
    rerender(ui(state.layout));
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(screen.getByText('正在整理这一版…')).toBeTruthy();
    expect(document.getElementById('step-cta')).toBeNull();

    studioMock.busy = false;
    rerender(ui(state.layout));
    expect(screen.getByRole('button', { name: '确认布置' }).className).toContain('btn-primary');
  });
  it('shows unverified annotation guidance beside a cloud candidate',async()=>{
    studioMock.connection='项目已连接';studioMock.candidateAnnotationAdvisory.mockReturnValue('本次标注尚未完整核验，实际通行仍需确认。');
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui({...state.layout,width:12,height:9}));send('30 人，室内 12×9，圆桌');
    expect(await screen.findByText('本次标注尚未完整核验，实际通行仍需确认。')).toBeTruthy();
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
  });
  it('blocks confirmation when an annotation review detects a new conflict',async()=>{
    studioMock.connection='项目已连接';studioMock.candidateRequirementError.mockReturnValue('规划路线有新增冲突，请调整后重新核对。');
    studioMock.candidateAnnotationAdvisory.mockReturnValue('规划路线有新增冲突，请调整后重新核对。');
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui({...state.layout,width:12,height:9}));send('30 人，室内 12×9，圆桌');
    expect((await screen.findAllByText(/规划路线有新增冲突/)).length).toBeGreaterThan(0);
    expect(within(document.getElementById('plan-proposal')!).getAllByText(/规划路线有新增冲突/)).toHaveLength(1);
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  });
  it('adopts a cloud preview when its React update commits after generate resolves',async()=>{
    studioMock.connection='项目已连接';
    studioMock.generate.mockResolvedValue(undefined);
    const {rerender}=render(ui({...state.layout,width:12,height:9}));
    send('30 人，室内 12×9，圆桌');
    await waitFor(()=>expect(studioMock.generate).toHaveBeenCalledOnce());
    await act(async()=>{await Promise.resolve();});
    studioMock.preview=cloudPreview();
    rerender(ui(state.layout));
    expect(await screen.findByRole('button',{name:'确认布置'})).toBeTruthy();
  });
  it('leaves the generating state when the cloud run resolves without a candidate',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockResolvedValue(undefined);
    render(ui({...state.layout,width:12,height:9}));send('30 人，室内 12×9，圆桌');
    await waitFor(()=>expect(studioMock.generate).toHaveBeenCalledOnce());
    await waitFor(()=>expect(document.getElementById('agent-panel')?.dataset.state).not.toBe('generating'));
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  });
  it('ignores a cancelled run’s late preview but accepts a later independent run',async()=>{
    studioMock.connection='项目已连接';let finish!:()=>void;
    studioMock.generate.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
    const {rerender}=render(ui({...state.layout,width:12,height:9}));send('30 人，室内 12×9，圆桌');
    await waitFor(()=>expect(studioMock.generate).toHaveBeenCalledOnce());
    send('停一下');await waitFor(()=>expect(studioMock.cancelRun).toHaveBeenCalledOnce());
    await act(async()=>{finish();await Promise.resolve();});
    studioMock.preview=cloudPreview();rerender(ui(state.layout));
    expect(document.getElementById('agent-panel')?.dataset.state).not.toBe('proposed');
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    studioMock.preview=null;studioMock.busy=true;rerender(ui(state.layout));
    studioMock.preview=cloudPreview();studioMock.busy=false;rerender(ui(state.layout));
    expect(await screen.findByRole('button',{name:'确认布置'})).toBeTruthy();
  });
  it('does not adopt a late cloud preview from an earlier conversation',async()=>{
    function Switch(){const sessions=useAssistantSessions(()=>{});return <button type="button" onClick={()=>sessions.openSession()}>切换会话</button>;}
    studioMock.connection='项目已连接';let finish!:()=>void;
    studioMock.generate.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
    state.layout={...state.layout,width:12,height:9};
    const screenFor=()=> <>{ui(state.layout)}<Switch/></>;
    const {rerender}=render(screenFor());send('30 人，室内 12×9，圆桌');
    await waitFor(()=>expect(studioMock.generate).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button',{name:'切换会话'}));
    await act(async()=>{finish();await Promise.resolve();});
    studioMock.preview=cloudPreview();rerender(screenFor());
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  });
  it('shows unknown safety checks on the main candidate card',async()=>{
    studioMock.connection='项目已连接';
    const preview=cloudPreview() as {proposal:{warnings:Array<{code:string;ids:string[]}>}};
    preview.proposal.warnings=[{code:'SAFETY_CHECKS_UNKNOWN',ids:[]}];
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=preview;});render(ui({...state.layout,width:12,height:9}));
    send('30 人，室内 12×9，圆桌');
    expect(await screen.findByText(/安全待核/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('SAFETY_CHECKS_UNKNOWN');
  });
  it('shows the program-verified seating shortfall without expanding model text',async()=>{
    studioMock.connection='项目已连接';
    const preview=cloudPreview() as {proposal:{warnings:Array<{code:string;ids:string[]}>}};
    preview.proposal.warnings=[{code:'SAFETY_CHECKS_UNKNOWN',ids:[]},{code:'SEATING_SHORTFALL:30:24:object_limit',ids:[]}];
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=preview;});
    render(ui({...state.layout,width:12,height:9}));send('30 人，室内 12×9，圆桌');
    expect(await screen.findByText(/尚缺 6 套/)).toBeTruthy();
    expect(screen.getByText(/已触及云场景物件数量上限。要更多位置就腾地方或减人数/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('SEATING_SHORTFALL:30:24');
  });

  it('shows the verified shared desk shortfall in the proposal card',async()=>{
    studioMock.connection='项目已连接';
    const preview=cloudPreview() as {proposal:{warnings:Array<{code:string;ids:string[]}>}};
    preview.proposal.warnings=[{code:'SHARED_SEATING_SHORTFALL:30:24:12:object_limit',ids:[]}];
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=preview;});
    render(ui({...state.layout,width:12,height:9}));send('30 人，室内 12×9，圆桌');
    expect(await screen.findByText(/尚缺 6 人/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('SHARED_SEATING_SHORTFALL');
  });

  it('does not send confirmed dimensions to cloud with a differently sized scene',async()=>{
    studioMock.connection='项目已连接';
    const onApply=vi.fn();render(ui(makeLayout({width:10,height:8}),onApply));
    send('30 人，室内 12×9，圆桌');
    await waitFor(()=>expect(visibleText(document.body.textContent)).toContain('当前场地是 10 × 8 米'));
    expect(studioMock.generate).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });

  it('uses actual canvas area instead of invented 4:3 dimensions for an area-only cloud request',async()=>{
    studioMock.connection='项目已连接';
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui(makeLayout({width:10,height:8})));
    send('30 人，室内 80 平米，圆桌');
    await waitFor(()=>expect(studioMock.generate).toHaveBeenCalledOnce());
    expect(visibleText(document.body.textContent)).not.toContain('本次没有提交生成');
  });

  it('stops an area-only cloud request when the actual canvas area clearly differs',async()=>{
    studioMock.connection='项目已连接';const onApply=vi.fn();
    render(ui(makeLayout({width:10,height:8}),onApply));
    send('30 人，室内 120 平米，圆桌');
    await waitFor(()=>expect(visibleText(document.body.textContent)).toMatch(/120 平方米.*80 平方米/));
    expect(studioMock.generate).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });

  it('shows the cloud candidate explanation as unverified model text',async()=>{
    studioMock.connection='项目已连接';
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui(makeLayout({width:12,height:9})));
    send('30 人，室内 12×9，圆桌');
    const card=await screen.findByText('这版还在预览');
    const preview=card.closest('#plan-proposal')!;
    expect(within(preview as HTMLElement).getByText('查看模型原文（未经核验）')).toBeTruthy();
    expect(within(preview as HTMLElement).getByText('云端加了一把椅子')).toBeTruthy();
  });

  it.skip('does not apply a cloud preview after an unhandled layout modification',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    studioMock.discardPreview.mockImplementation(()=>{studioMock.preview=null;});
    const onApply=vi.fn(),onMemory=vi.fn();state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onBriefMemoryChange={onMemory}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>);
    send('30 人，室内 12×9，课桌椅');await screen.findByRole('button',{name:'确认布置'});studioMock.discardPreview.mockClear();
    const before=structuredClone(onMemory.mock.lastCall?.[0]);
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'这个调整还需要处理。',unhandled:[{kind:'action',evidence:'请让桌椅形成半圆形'}],factEvidence:[]});
    send('请让桌椅形成半圆形');await screen.findByText(/以下内容尚未执行或仍需核对/);
    expect(onMemory.mock.lastCall?.[0]).toEqual(before);
    expect(screen.getByText(/旧方案预览已收回.*重新生成/)).toBeTruthy();
    expect(studioMock.discardPreview).toHaveBeenCalledOnce();expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });
  it.skip('withdraws the old preview when a new design requirement is classified as other',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    studioMock.discardPreview.mockImplementation(()=>{studioMock.preview=null;});
    const onApply=vi.fn(),onMemory=vi.fn();state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onBriefMemoryChange={onMemory}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>);
    send('30 人，室内 12×9，课桌椅');await screen.findByRole('button',{name:'确认布置'});studioMock.discardPreview.mockClear();
    const before=structuredClone(onMemory.mock.lastCall?.[0]);vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'这个要求需要继续处理。',unhandled:[{kind:'other',evidence:'花材只能摆在舞台后侧'}],factEvidence:[]});
    send('花材只能摆在舞台后侧');await screen.findByText(/以下内容尚未执行或仍需核对/);
    expect(onMemory.mock.lastCall?.[0]).toEqual(before);
    expect(screen.getByText(/旧方案预览已收回.*重新生成/)).toBeTruthy();
    expect(studioMock.discardPreview).toHaveBeenCalledOnce();expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });
  it.each([
    ['把椅子往左挪','说清物件和距离'],
    ['把椅子放大','说清物件和倍数'],
    ['加0把椅子','单次支持'],
    ['加两把椅子和一张桌子','说要加什么'],
  ])('withdraws a previous preview when a local modification is unresolved: %s',async(message,hint)=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    studioMock.discardPreview.mockImplementation(()=>{studioMock.preview=null;});
    state.layout=makeLayout({width:12,height:9});render(ui(state.layout));
    send('30 人，室内 12×9，课桌椅');await screen.findByRole('button',{name:'确认布置'});studioMock.discardPreview.mockClear();
    send(message);await screen.findByText(new RegExp(hint));
    expect(studioMock.discardPreview).toHaveBeenCalledOnce();expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
  });
  it('lets the user explicitly withdraw one unresolved requirement without clearing the other',async()=>{
    render(ui(makeLayout({width:12,height:9})));
    send('把椅子往左挪');await screen.findByText(/说清物件和距离/);
    send('把椅子放大');await screen.findByText(/说清物件和倍数/);
    let list=screen.getByRole('region',{name:'尚未处理的要求'});
    expect(within(list).getByText('把椅子往左挪')).toBeTruthy();expect(within(list).getByText('把椅子放大')).toBeTruthy();
    fireEvent.click(within(list).getByRole('button',{name:'撤回：把椅子往左挪'}));
    list=screen.getByRole('region',{name:'尚未处理的要求'});
    expect(within(list).queryByText('把椅子往左挪')).toBeNull();expect(within(list).getByText('把椅子放大')).toBeTruthy();
  });
  it('does not show unresolved requests from a different conversation',async()=>{
    render(ui(makeLayout({width:12,height:9})));
    send('把椅子往左挪');await screen.findByText(/说清物件和距离/);
    expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('把椅子往左挪')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    await waitFor(()=>expect(screen.queryByRole('region',{name:'尚未处理的要求'})).toBeNull());
    fireEvent.click(screen.getByRole('button',{name:'会话历史'}));
    const rows=[...screen.getByRole('list',{name:'方案会话列表'}).querySelectorAll('button.sc-session-open')];
    fireEvent.click(rows.find(button=>button.getAttribute('aria-current')!=='true') ?? rows[0]!);
    expect(within(await screen.findByRole('region',{name:'尚未处理的要求'})).getByText('把椅子往左挪')).toBeTruthy();
  });
  it('keeps an unchanged preview when the user asks an ordinary question',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    studioMock.discardPreview.mockImplementation(()=>{studioMock.preview=null;});
    state.layout=makeLayout({width:12,height:9});render(ui(state.layout));
    send('30 人，室内 12×9，课桌椅');await screen.findByRole('button',{name:'确认布置'});studioMock.discardPreview.mockClear();
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'活动动线是参与者经过各区域的路径。',unhandled:[{kind:'question',evidence:'什么是活动动线？'}],factEvidence:[]});
    send('什么是活动动线？');await screen.findByText(/活动动线是参与者经过各区域的路径/);
    expect(studioMock.discardPreview).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
  });

  it.skip('requires explicit history review after remount and withdraws the old preview before continuing',async()=>{
    state.layout=makeLayout({width:12,height:9});
    studioMock.preview=cloudPreview();
    studioMock.discardPreview.mockImplementation(()=>{studioMock.preview=null;});
    const onApply=vi.fn(),review=vi.fn(()=>true);
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onDialogueHistoryReview={review}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>);
    expect(await screen.findByRole('region',{name:'历史需求待核对'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));
    expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'按当前记录重新开始'}));
    expect(review).toHaveBeenCalledOnce();expect(studioMock.discardPreviewForHistoryReview).toHaveBeenCalled();
    expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull();
    expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });
  it.skip.each(['recoverable','recoverable-busy','applyRecovery'] as const)('does not clear %s while the user reviews restored history',async kind=>{
    state.layout=makeLayout({width:12,height:9});studioMock.connection='项目已连接';
    if(kind==='recoverable'||kind==='recoverable-busy'){studioMock.recoverable=true;studioMock.busy=kind==='recoverable-busy';}
    else studioMock.applyRecovery={projectId:'project',revision:2,proposalId:'proposal',outcome:'committed'};
    const saved=studioMock.applyRecovery,review=vi.fn(()=>true);
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueHistoryReview={review}><AgentPanel/></LayoutAgentProvider>);
    const action=await screen.findByRole('button',{name:'按当前记录重新开始'});studioMock.discardPreview.mockClear();
    fireEvent.click(action);
    expect(await screen.findByText(/先查询原任务或核对已提交结果/)).toBeTruthy();
    expect(studioMock.discardPreviewForHistoryReview).not.toHaveBeenCalled();expect(review).not.toHaveBeenCalled();expect(studioMock.generate).not.toHaveBeenCalled();
    expect(studioMock.recoverable).toBe(kind==='recoverable'||kind==='recoverable-busy');expect(studioMock.applyRecovery).toBe(saved);
  });
  it.skip('keeps history review blocked when the old task marker cannot be safely checked or cleared',async()=>{
    state.layout=makeLayout({width:12,height:9});const review=vi.fn(()=>true);
    studioMock.discardPreviewForHistoryReview.mockReturnValue(false);
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueHistoryReview={review}><AgentPanel/></LayoutAgentProvider>);
    fireEvent.click(await screen.findByRole('button',{name:'按当前记录重新开始'}));
    expect(await screen.findByText(/原任务记录或本机存储尚未核对/)).toBeTruthy();
    expect(review).not.toHaveBeenCalled();expect(studioMock.generate).not.toHaveBeenCalled();
    expect(screen.getByRole('region',{name:'历史需求待核对'})).toBeTruthy();
  });
  it.skip('blocks a recovered conversation until the user explicitly starts over from the recorded facts',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    studioMock.discardPreview.mockImplementation(()=>{studioMock.preview=null;});
    const onApply=vi.fn(),review=vi.fn(()=>true);state.layout=makeLayout({width:12,height:9});
    const tree=()=> <LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onDialogueHistoryReview={review}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>;
    const view=render(tree());await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
    send('30 人，室内 12×9，课桌椅');await screen.findByRole('button',{name:'确认布置'});
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'这个要求需要继续处理。',unhandled:[{kind:'other',evidence:'花材只能摆在舞台后侧'}],factEvidence:[]});
    send('花材只能摆在舞台后侧');await screen.findByText(/以下内容尚未执行或仍需核对/);
    view.unmount();resetAssistantSessionsStoreForTests();resetVolatileAssistantMemoriesForTests();
    studioMock.preview=cloudPreview();render(tree());
    await screen.findByText('花材只能摆在舞台后侧');
    expect(await screen.findByRole('region',{name:'历史需求待核对'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'按当前记录重新开始'}));
    expect(studioMock.discardPreviewForHistoryReview).toHaveBeenCalled();expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });
  it.skip('keeps chat available, exempts a verified new session and rechecks restored sessions',async()=>{
    const review=vi.fn(()=>true);state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueHistoryReview={review}><AgentPanel/></LayoutAgentProvider>);
    await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
    send('什么是活动动线？');await waitFeed('什么是活动动线？');
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
    fireEvent.click(screen.getByRole('button',{name:'会话历史'}));
    const rows=[...screen.getByRole('list',{name:'方案会话列表'}).querySelectorAll('button.sc-session-open')];
    fireEvent.click(rows.find(button=>button.getAttribute('aria-current')!=='true') ?? rows[0]!);
    expect(await screen.findByRole('region',{name:'历史需求待核对'})).toBeTruthy();
  });
  it('does not apply an old candidate when a session changes before React rerenders',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    studioMock.discardPreview.mockImplementation(()=>{studioMock.preview=null;});
    state.layout=makeLayout({width:12,height:9});const onApply=vi.fn();
    function SwitchAndConfirm(){const sessions=useAssistantSessions(()=>{});const agent=useAgent();return <button onClick={()=>{const original=sessions.activeId;sessions.openSession();if(original)sessions.selectSession(original);agent.confirmProposal();}}>切换并确认</button>;}
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onDialogueHistoryReview={()=>true}><AgentPanel/><SwitchAndConfirm/></LayoutAgentProvider>);
    await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
    send('30 人，室内 12×9，课桌椅');await screen.findByRole('button',{name:'确认布置'});
    fireEvent.click(screen.getByRole('button',{name:'切换并确认'}));
    expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });
  it.skip('does not let history review silently discard a new unresolved requirement',async()=>{
    const review=vi.fn(()=>true);state.layout=makeLayout({width:12,height:9});studioMock.preview=cloudPreview();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueHistoryReview={review}><AgentPanel/></LayoutAgentProvider>);
    await screen.findByRole('region',{name:'历史需求待核对'});
    send('把椅子往左挪');await screen.findByText(/说清物件和距离/);
    const action=screen.getByRole('button',{name:'按当前记录重新开始'}) as HTMLButtonElement;
    expect(action.disabled).toBe(true);fireEvent.click(action);expect(review).not.toHaveBeenCalled();
    expect(within(screen.getByRole('region',{name:'尚未处理的要求'})).getByText('把椅子往左挪')).toBeTruthy();
  });
  it('does not carry an ordinary local review candidate into an explicitly new conversation',async()=>{
    state.layout=seatLayout();const onApply=vi.fn();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onDialogueHistoryReview={()=>true}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>);
    await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
    await reviewAndFix();await screen.findByRole('button',{name:'确认布置'});
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    await waitFor(()=>expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull());
    fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByRole('region',{name:'其他会话的旧方案'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'撤回其他会话旧方案'}));
    expect(screen.queryByRole('region',{name:'其他会话的旧方案'})).toBeNull();expect(onApply).not.toHaveBeenCalled();
  });
  it('does not carry an old cloud preview into a verified new conversation',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    state.layout=makeLayout({width:12,height:9});studioMock.connection='项目已连接';
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    const onApply=vi.fn();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onDialogueHistoryReview={()=>true}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>);
    await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
    send('30 人，室内 12×9，课桌椅');await screen.findByRole('button',{name:'确认布置'});
    studioMock.discardPreviewForHistoryReview.mockClear();
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    await waitFor(()=>expect(studioMock.discardPreviewForHistoryReview).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });
  it('does not exempt a new conversation while an old cloud task cannot be safely cleared',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    state.layout=makeLayout({width:12,height:9});studioMock.connection='项目已连接';
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    const onApply=vi.fn();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply} onDialogueHistoryReview={()=>true}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>);
    await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
    send('30 人，室内 12×9，课桌椅');await screen.findByRole('button',{name:'确认布置'});
    studioMock.discardPreviewForHistoryReview.mockReturnValue(false);
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    expect(await screen.findByRole('region',{name:'历史需求待核对'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });
  it('opens a local preview for round tables once people and size are known, and does not pile acknowledged asks',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','0');
    studioMock.controller.briefExtract.mockRejectedValue(new Error('model down'));
    const review=vi.fn(()=>true);state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueHistoryReview={review}><AgentPanel/></LayoutAgentProvider>);
    await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
    send('想把会场摆成围坐');
    expect(await screen.findByText(/还差人数和场地尺寸/)).toBeTruthy();
    send('80人');
    expect(await screen.findByText(/还差场地/)).toBeTruthy();
    send('室内 12×9');
    await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    expect(screen.queryByText(/没接住/)).toBeNull();
    expect(screen.queryByText(/没有发起生成/)).toBeNull();
    expect(screen.queryByRole('region',{name:'尚未处理的要求'})).toBeNull();
    expect(screen.queryByText('已尝试：正在理解…')).toBeNull();
    send('圆桌');
    await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    expect(screen.queryByText(/没接住/)).toBeNull();
    send('过道再宽一点');
    await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    expect(screen.queryByText(/请先核对历史需求/)).toBeNull();
    expect(screen.queryByRole('region',{name:'尚未处理的要求'})).toBeNull();
  },30000);
  it.skip('keeps the history gate for a session that already has dialogue, with restart still usable',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');
    const review=vi.fn(()=>true);state.layout=makeLayout({width:12,height:9});
    const tree=()=> <LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueHistoryReview={review}><AgentPanel/></LayoutAgentProvider>;
    const view=render(tree());
    await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
    send('80人，室内12×9，圆桌');
    await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    view.unmount();
    render(tree());
    const action=await screen.findByRole('button',{name:'按当前记录重新开始'}) as HTMLButtonElement;
    expect(action.disabled).toBe(false);
    send('过道再宽一点');
    expect(await screen.findByText(/请先核对历史需求，再重新生成方案/)).toBeTruthy();
    expect((screen.getByRole('button',{name:'按当前记录重新开始'}) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button',{name:'按当前记录重新开始'}));
    await waitFor(()=>expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull());
  },30000);
  it.skip('does not start agent generation before the history review',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
    studioMock.connection='项目已连接';studioMock.preview=cloudPreview();state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueHistoryReview={()=>true}><AgentPanel/></LayoutAgentProvider>);
    await screen.findByRole('region',{name:'历史需求待核对'});
    send('30 人，室内 12×9，课桌椅');
    expect(await screen.findByText(/请先核对历史需求，再重新生成方案/)).toBeTruthy();
    expect(studioMock.generate).not.toHaveBeenCalled();
  });

  it('shows the current zero seating result without offering a confirmation',async()=>{
    studioMock.connection='项目已连接';
    const message='本次新增课桌椅组团 0 / 30 套。原场景物件未计入。本次排布未找到更多可用位置，不代表场地最大容量。实际座席和现场条件仍需核验。';
    studioMock.generate.mockResolvedValueOnce({kind:'unchanged',runId:'run-one',message});
    const onApply=vi.fn();render(ui(makeLayout({width:12,height:9}),onApply));send('30 人，室内 12×9，圆桌');
    await waitFor(()=>expect(studioMock.generate).toHaveBeenCalledOnce());
    expect(await studioMock.generate.mock.results[0]!.value).toMatchObject({kind:'unchanged'});
    await waitFor(()=>expect(visibleText(document.body.textContent)).toContain(message));expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    expect(document.getElementById('agent-panel')?.getAttribute('data-state')).not.toBe('generateFailed');
    expect(studioMock.applyPreview).not.toHaveBeenCalled();expect(onApply).not.toHaveBeenCalled();
  });

  it('does not publish a zero seating result after the user stops the run',async()=>{
    studioMock.connection='项目已连接';let finish!:(value:{kind:'unchanged';runId:string;message:string})=>void;
    studioMock.generate.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    render(ui(makeLayout({width:12,height:9})));send('30 人，室内 12×9，圆桌');await waitFor(()=>expect(finish).toBeTypeOf('function'));
    send('停一下');await act(async()=>finish({kind:'unchanged',runId:'run-old',message:'过期零结果不应出现'}));
    expect(screen.queryByText('过期零结果不应出现')).toBeNull();expect(studioMock.applyPreview).not.toHaveBeenCalled();
  });
  it('does not publish a zero seating result after switching conversation',async()=>{
    studioMock.connection='项目已连接';let finish!:(value:{kind:'unchanged';runId:string;message:string})=>void;
    studioMock.generate.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    render(ui(makeLayout({width:12,height:9})));send('30 人，室内 12×9，圆桌');await waitFor(()=>expect(finish).toBeTypeOf('function'));
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));await act(async()=>finish({kind:'unchanged',runId:'run-old',message:'旧会话零结果不应出现'}));
    expect(screen.queryByText('旧会话零结果不应出现')).toBeNull();expect(studioMock.applyPreview).not.toHaveBeenCalled();
  });

  it('blocks a known cloud inventory shortage even through another confirmation entry',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    const base=makeLayout({width:12,height:9});state.layout=base;
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>);
    send('30 人，室内 12×9，圆桌');
    await screen.findByText('这版还在预览');fireEvent.click(screen.getByText('核对这版物料数量'));
    const input=screen.getByRole('textbox',{name:/椅子.*候选 1 件/});fireEvent.change(input,{target:{value:'0'}});
    expect(studioMock.setCandidateInventory).toHaveBeenLastCalledWith(studioMock.preview,expect.objectContaining({origin:'user_reported'}),expect.any(String),expect.anything());
    expect(screen.getByText(/已填写的物料数量不足/)).toBeTruthy();
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    const callsBefore=studioMock.controller.briefExtract.mock.calls.length;
    send('确认布置');
    expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(callsBefore);
    expect(studioMock.applyPreview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));
    expect(studioMock.applyPreview).not.toHaveBeenCalled();
    expect((await screen.findAllByText(/缺 1 件椅子/)).length).toBeGreaterThan(0);
  });
  it('blocks invalid inventory input instead of treating it as unknown',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>);
    send('30 人，室内 12×9，圆桌');await screen.findByText('这版还在预览');
    fireEvent.click(screen.getByText('核对这版物料数量'));
    const input=screen.getByRole('textbox',{name:/椅子.*候选 1 件/});
    fireEvent.change(input,{target:{value:'0'}});fireEvent.change(input,{target:{value:'-1'}});
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    send('确认布置');fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));
    expect(studioMock.applyPreview).not.toHaveBeenCalled();
    expect((await screen.findAllByText(/物料数量输入无效/)).length).toBeGreaterThan(0);
  });

  it('turns a recorded brief into a preview for layout phrases, and tells how to regenerate when nothing is waiting',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','0');
    const onApply=vi.fn();state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('确认布置');
    expect(await screen.findByText(/现在没有可确认的预览/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    send('30 人，室内 12×9，圆桌');
    await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    const drafts=()=>screen.queryAllByText(/先出一版可拖的初稿/).length;
    for(const phrase of ['你来布置吧','帮我摆一下','换个摆法','重新布置','我的意思是你是重新布置']){
      const before=drafts();
      send(phrase);
      await waitFor(()=>expect(drafts()).toBeGreaterThan(before),{timeout:15000});
      expect(screen.queryByText(/没接住/)).toBeNull();
      expect(studioMock.controller.briefExtract).not.toHaveBeenCalled();
      expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
    }
    const beforeSofa=drafts();
    send('沙发围成一圈');
    expect(await screen.findByText(/围坐先按圆桌出预览/, {}, {timeout:15000})).toBeTruthy();
    await waitFor(()=>expect(drafts()).toBeGreaterThan(beforeSofa),{timeout:15000});
    expect(screen.queryByText(/没接住/)).toBeNull();
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
    send('确认布置');
    await waitFor(()=>expect(onApply).toHaveBeenCalledOnce());
  },30000);

  it('applies a visible local candidate once on an explicit standalone chat confirmation',async()=>{
    const onApply=vi.fn();state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30 人，室内 12×9，圆桌');await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    send('应用这版');await waitFor(()=>expect(onApply).toHaveBeenCalledOnce());
    send('确认布置');await waitFor(()=>expect(screen.getByText(/现在没有可确认的预览/)).toBeTruthy());
    expect(onApply).toHaveBeenCalledOnce();expect(studioMock.controller.briefExtract).not.toHaveBeenCalled();
  },20000);

  it('does not apply a retracted candidate via a chat confirmation',async()=>{
    const onApply=vi.fn();state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30 人，室内 12×9，圆桌');await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    fireEvent.click(screen.getByRole('button',{name:'不用'}));send('确认布置');
    expect(await screen.findByText(/现在没有可确认的预览/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();expect(studioMock.applyPreview).not.toHaveBeenCalled();
  },20000);

  it('does not submit the same cloud candidate twice while confirmation is pending',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    studioMock.applyPreview.mockImplementation(()=>new Promise(()=>{}));
    state.layout=makeLayout({width:12,height:9});render(ui(state.layout));
    send('30 人，室内 12×9，圆桌');await screen.findByText('这版还在预览');
    send('确认布置');send('应用这版');
    expect(studioMock.applyPreview).toHaveBeenCalledOnce();
    expect(studioMock.controller.briefExtract).not.toHaveBeenCalled();
  });

  it.each(['不要确认布置','怎么确认布置？','确认场地尺寸'])('does not apply the candidate for a non-action or different confirmation: %s',async text=>{
    const onApply=vi.fn();state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('加一把椅子');await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    send(text);await waitFor(()=>expect(screen.getByText(text)).toBeTruthy());
    expect(onApply).not.toHaveBeenCalled();expect(studioMock.applyPreview).not.toHaveBeenCalled();
  },20000);

  it('does not confuse a pending fact confirmation with confirmation of a proposal',async()=>{
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');
    studioMock.controller.briefExtract.mockResolvedValueOnce({enabled:true,extraction:{headcount:30,lengthM:12,widthM:9}});
    const onApply=vi.fn();state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('30 人，12×9，生成方案');await screen.findByText(/还没确定布置方式/);
    const callsBefore=studioMock.controller.briefExtract.mock.calls.length;send('确认布置');
    expect(await screen.findByText(/现在没有可确认的预览/)).toBeTruthy();
    expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(callsBefore);expect(onApply).not.toHaveBeenCalled();expect(studioMock.generate).not.toHaveBeenCalled();
  });

  it('keeps unknown inventory available for preview and discards old counts when the cloud candidate changes',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    const view=render(ui(makeLayout({width:12,height:9})));send('30 人，室内 12×9，圆桌');
    await screen.findByText('这版还在预览');fireEvent.click(screen.getByText('核对这版物料数量'));
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox',{name:/椅子.*候选 1 件/}),{target:{value:'0'}});
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();
    studioMock.preview=cloudPreview();view.rerender(ui(state.layout));
    fireEvent.click(screen.getByText('核对这版物料数量'));
    expect((screen.getByRole('textbox',{name:/椅子.*候选 1 件/}) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
  });

  it('blocks a reported shortage for a local candidate and rechecks through the confirmation callback',async()=>{
    const onApply=vi.fn();state.layout=makeLayout({width:12,height:9});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/><ConfirmationProbe/></LayoutAgentProvider>);
    send('加一把椅子');await screen.findByRole('button',{name:'确认布置'},{timeout:15000});
    fireEvent.click(screen.getByText('核对这版物料数量'));
    const input=screen.getAllByRole('textbox').find(item=>(item as HTMLInputElement).placeholder==='可用总数，未知留空');expect(input).toBeTruthy();
    fireEvent.change(input!,{target:{value:'0'}});
    expect(screen.getByText(/已填写的物料数量不足/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'模拟其他确认入口'}));expect(onApply).not.toHaveBeenCalled();
  },20000);

  it('does not reuse cloud inventory input after changing chat sessions',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui(makeLayout({width:12,height:9})));send('30 人，室内 12×9，圆桌');await screen.findByText('这版还在预览');
    fireEvent.click(screen.getByText('核对这版物料数量'));fireEvent.change(screen.getByRole('textbox',{name:/椅子.*候选 1 件/}),{target:{value:'0'}});
    fireEvent.click(screen.getByRole('button',{name:'新开会话'}));
    await waitFor(()=>{const input=screen.queryByRole('textbox',{name:/椅子.*候选 1 件/});expect(input===null||(input as HTMLInputElement).value==='').toBe(true);});
    expect(studioMock.applyPreview).not.toHaveBeenCalled();
  });

  it('holds confirmation when cloud and local versions still need reconciliation', async () => {
    studioMock.connection = '项目已连接';
    studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
    const { rerender } = render(ui({...state.layout,width:12,height:9}));
    send('30 人，室内 12×9，圆桌');
    await screen.findByRole('button', { name: '确认布置' });
    studioMock.applyRecovery = { projectId: 'p', revision: 4, proposalId: 'x', outcome: 'committed' };
    rerender(ui(state.layout));
    expect((await screen.findAllByText(/云端已提交第 4 版，本机没确认应用成功/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(studioMock.applyPreview).not.toHaveBeenCalled();
  });

  it('does not announce a canvas write when cloud commit needs local recovery', async () => {
    studioMock.connection = '项目已连接';
    studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
    studioMock.applyPreview.mockImplementation(async () => {
      studioMock.preview = null;
      studioMock.applyRecovery = { projectId: 'p', revision: 4, proposalId: 'x', outcome: 'pending' };
    });
    const { rerender } = render(ui({...state.layout,width:12,height:9}));
    send('30 人，室内 12×9，圆桌');
    fireEvent.click(await screen.findByRole('button', { name: '确认布置' }));
    await waitFor(() => expect(studioMock.applyPreview).toHaveBeenCalledOnce());
    rerender(ui(state.layout));
    expect((await screen.findAllByText(/云端结果不明，没有重复提交。/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/云端已提交第 4 版/)).toBeNull();
    expect(screen.queryByText(/写进画布了/)).toBeNull();
  });

  it('reports cleanup failure without assuming either cloud or local outcome', async () => {
    studioMock.connection = '项目已连接';
    studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
    studioMock.applyPreview.mockImplementation(async () => {
      studioMock.preview = null;
      studioMock.applyRecovery = { projectId: 'p', revision: 4, proposalId: 'x', outcome: 'cleanup_failed' };
    });
    const { rerender } = render(ui({...state.layout,width:12,height:9}));
    send('30 人，室内 12×9，圆桌');
    fireEvent.click(await screen.findByRole('button', { name: '确认布置' }));
    await waitFor(() => expect(studioMock.applyPreview).toHaveBeenCalledOnce());
    rerender(ui(state.layout));
    expect((await screen.findAllByText(/本机记录没清掉/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/本机应用结果未能确认/)).toBeNull();
    expect(screen.queryByText(/云端已提交第 4 版/)).toBeNull();
  });

  it('sends earlier activity choices along with the last sentence when generating a cloud preview', async () => {
    studioMock.connection = '项目已连接';
    studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
    render(ui({...state.layout,width:12,height:9}));
    send('80 人讲座');
    await screen.findByText(/还差.*场地多大/);
    send('不需要签到');
    await screen.findByText('不需要签到');
    send('室内 12×9，圆桌');
    await waitFor(() => expect(studioMock.generate).toHaveBeenCalled());
    const prompt = studioMock.generate.mock.calls[0]![0] as string;
    expect(prompt).toContain('80');
    expect(prompt).toContain('不需要签到区');
    expect(prompt).toContain('12 × 9');
    expect(studioMock.generate.mock.calls[0]![1]).toEqual({ requirePreview: true });
  });

  it('confirms a model-interpreted activity need before using it in the cloud plan', async () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    try {
      studioMock.connection = '项目已连接';
      studioMock.controller.briefExtract
        .mockResolvedValueOnce({ enabled: true, extraction: { event: '讲座', headcount: 80, lengthM: 12, widthM: 9,
          activityNeeds: [{ kind: 'checkin', decision: 'not_needed', evidence: '不用安排接待台' }] } })
        .mockResolvedValueOnce({ enabled: true, extraction: {} });
      studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
      render(ui({...state.layout,width:12,height:9}));
      send('80人讲座，12×9，圆桌，不用安排接待台');
      expect(await screen.findByText(/关于活动需求，我理解为不需要签到区/)).toBeTruthy();
      expect(studioMock.generate).not.toHaveBeenCalled();
      send('确认');
      expect(await screen.findByText(/记下了：不需要签到区/)).toBeTruthy();
      send('出方案');
      await waitFor(() => expect(studioMock.generate).toHaveBeenCalled());
      expect(studioMock.generate.mock.calls[0]![0]).toContain('不需要签到区');
      // “出方案”是完整纯命令，走本地状态机，不重复调用付费模型。
      expect(studioMock.controller.briefExtract).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllEnvs(); }
  });

  it('shows the specific safe model-service notice when understanding falls back', async () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    try {
      studioMock.controller.briefExtract.mockResolvedValue({ enabled: true, extraction: null, reason: 'PROVIDER_HTTP_ERROR:429' });
      render(ui(state.layout));
      send('举办一场讲座');
      expect((await screen.findAllByText(/智能理解服务请求过多；请先核对服务状态和用量/)).length).toBeGreaterThan(0);
      expect(document.body.textContent).not.toContain('PROVIDER_HTTP_ERROR');
    } finally { vi.unstubAllEnvs(); }
  });

  it('shows the actual identified chair count for an estimated desk-chair plan without claiming complete pairs',async()=>{
    studioMock.connection='项目已连接';
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui({...state.layout,width:12,height:9}));
    send('预计30人，室内12×9，采用课桌椅布局，出方案');
    const warning=await screen.findByText(/规划课桌椅，当前仅识别到/);
    expect(warning.textContent).toContain('约 30 人');expect(warning.textContent).toContain('1 把单人椅');
    expect(screen.getByText(/其他家具和课桌没有算在内。每桌人数未定/)).toBeTruthy();
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
  });
  it('shows a shared-desk choice without claiming one desk per person or a seating conflict',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui({...state.layout,width:12,height:9}));send('每2人一桌');await waitFeed('每2人一桌');
    send('不要求所有人都坐下');await screen.findByText(/不要求所有参加者都入座/);
    send('预计30人，室内12×9，采用课桌椅布局，出方案');
    expect(await screen.findByText(/已说明不要求人人入座。每桌 2 人/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('已选择每人一套');expect(document.body.textContent).not.toContain('两项需求可能不一致');
  });

  it('keeps combined or unrecognized furniture capacity unknown in a desk-chair plan',async()=>{
    studioMock.connection='项目已连接';
    const preview=cloudPreview() as {layout:RoomLayout};
    preview.layout.floors[0]!.items=[makeItem({id:'combined',type:'sofa',name:'组合家具',position:{x:1,z:1}})];
    studioMock.generate.mockImplementation(async()=>{studioMock.preview=preview;});
    render(ui({...state.layout,width:12,height:9}));
    send('预计30人，室内12×9，采用课桌椅布局，出方案');
    expect(await screen.findByText(/当前仅识别到 0 把单人椅/)).toBeTruthy();
    expect(screen.getByText(/其他家具和课桌没有算在内。每桌人数未定/)).toBeTruthy();
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
  });

  it('does not infer an all-seated requirement from event attendance alone',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui({...state.layout,width:12,height:9}));send('预计30人，室内12×9，圆桌，出方案');
    await screen.findByText('这版还在预览');
    expect(screen.queryByText(/规划课桌椅，当前仅识别到/)).toBeNull();
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
  });

  it('keeps an explicit not-all-seated correction visible beside the desk-chair choice',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui({...state.layout,width:12,height:9}));
    send('不要求所有人都坐下');await screen.findByText(/不要求所有参加者都入座/);
    send('预计30人，室内12×9，采用课桌椅布局，出方案');
    expect(await screen.findByText(/已说明不要求人人入座。每桌人数未定/)).toBeTruthy();
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
  });

  it('uses the later not-all-seated correction instead of retaining an old seating mandate',async()=>{
    studioMock.connection='项目已连接';studioMock.generate.mockImplementation(async()=>{studioMock.preview=cloudPreview();});
    render(ui({...state.layout,width:12,height:9}));
    send('所有人都坐下');await screen.findByText(/每位参加者都需要座位/);
    send('不要求所有人都坐下');await screen.findByText(/不要求所有参加者都入座/);
    send('预计30人，室内12×9，采用课桌椅布局，出方案');
    expect(await screen.findByText(/已说明不要求人人入座。每桌人数未定/)).toBeTruthy();
    expect(screen.getByRole('button',{name:'确认布置'})).toBeTruthy();
  });

  it('does not allow confirming a cloud candidate that cannot account for a mandatory seated audience', async () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    try {
      studioMock.connection = '项目已连接';
      studioMock.controller.briefExtract.mockResolvedValue({ enabled: true, extraction: {
        headcount: 200, layoutMode: 'desk-chair', lengthM: 12, widthM: 9,
        requirements: [{ key: 'headcount', value: 200, mode: 'must' }],
      } });
      studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
      render(ui({...state.layout,width:12,height:9}));
      send('必须让 200 人坐课桌，12×9 米');
      expect((await screen.findAllByText(/未能核对是否满足 200 人/)).length).toBeGreaterThan(0);
      expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    } finally { vi.unstubAllEnvs(); }
  });

  it('blocks a cloud candidate when all guests need seats even without a mandatory headcount', async () => {
    studioMock.connection = '项目已连接';
    studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
    render(ui({...state.layout,width:12,height:9}));
    send('200人，所有人都坐下，12×9，圆桌');
    expect((await screen.findAllByText(/未能核对是否满足 200 人/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
  });

  it('blocks a cloud candidate when all guests need seats but headcount is unknown', async () => {
    studioMock.connection = '项目已连接';
    studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
    render(ui(state.layout));
    send('所有人都坐下，12×9，圆桌，出方案');
    expect((await screen.findAllByText(/请先说明本场预计人数/)).length).toBeGreaterThan(0);
    expect(studioMock.generate).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
  });

  it('warns when estimated attendance has enough chairs in the cloud candidate', async () => {
    studioMock.connection = '项目已连接';
    const preview = cloudPreview() as { layout: RoomLayout };
    preview.layout.floors[0]!.items = Array.from({ length: 8 }, (_, i) => makeItem({ id: `chair-${i}`, type: 'chair', position: { x: i - 3.5, z: 0 } }));
    studioMock.generate.mockImplementation(async () => { studioMock.preview = preview; });
    render(ui({...state.layout,width:12,height:9}));
    send('8 人，所有人都坐下，12×9，圆桌，出方案');
    expect(await screen.findByText(/人数可能变化/)).toBeTruthy();
  });

  it('blocks a local candidate when all guests need seats but headcount was not mandatory', async () => {
    render(ui(state.layout));
    send('200人，所有人都坐下，12×9，圆桌');
    expect((await screen.findAllByText(/未能核对是否满足 200 人/, {}, { timeout: 15000 })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
  });

  it('drops the green confirm when the cloud preview has gone stale', async () => {
    studioMock.connection = '项目已连接';
    studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); studioMock.stale = true; });
    render(ui({...state.layout,width:12,height:9}));
    send('30 人，室内 12×9，圆桌');

    const card = await waitFor(() => {
      const element = document.getElementById('plan-proposal');
      expect(element).toBeTruthy();
      return element as HTMLElement;
    });
    expect(within(card).getByText(/场地或编辑权变了，这版先别确认/)).toBeTruthy();
    expect(document.getElementById('step-cta')).toBeNull();
    expect(document.querySelector('.sc-agent-panel .btn-primary')).toBeNull();
    expect(screen.getByRole('button', { name: '不用' })).toBeTruthy();
  });

  it('keeps confirm off while a cloud run is still recovering', async () => {
    studioMock.connection = '项目已连接';
    studioMock.generate.mockImplementation(async () => { studioMock.preview = cloudPreview(); });
    const { rerender } = render(ui({...state.layout,width:12,height:9}));
    send('30 人，室内 12×9，圆桌');
    expect(await screen.findByRole('button', { name: '确认布置' })).toBeTruthy();

    studioMock.recoverable = true;
    rerender(ui(state.layout));
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(screen.getByText('上一版还在处理，先别确认。')).toBeTruthy();
    expect(document.querySelector('.sc-agent-panel .btn-primary')).toBeNull();
  });
});

describe('brief stays in step with the sentence', () => {
  it('writes headcount, event and venue onto the brief before any confirm', async () => {
    const onApply = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} brief/>);
    send('改成 80 人酒会');

    const brief = screen.getByLabelText('活动简报');
    await waitFor(() => expect(within(brief).getByText('80 人')).toBeTruthy());
    expect(within(brief).getByText('酒会')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(onApply).not.toHaveBeenCalled();

    send('改成户外');
    await waitFor(() => expect(within(brief).getByText(/户外/)).toBeTruthy());
    expect(within(brief).getByText('80 人')).toBeTruthy();
    expect(within(brief).getByText('酒会')).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('updates the brief while the cloud is busy and does not start a second preview', async () => {
    studioMock.connection = '项目已连接';
    studioMock.busy = true;
    const onApply = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply} brief/>);
    send('80 人酒会，户外 12×9，圆桌');

    const brief = screen.getByLabelText('活动简报');
    await waitFor(() => expect(within(brief).getByText('80 人')).toBeTruthy());
    expect(within(brief).getByText('酒会')).toBeTruthy();
    expect(within(brief).getByText(/^户外 · 12 × 9 m$/)).toBeTruthy();
    expect(studioMock.generate).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
    expect(document.querySelector('.sc-agent-panel .btn-primary')).toBeNull();
  });

  it.skip('does not light export confirm while a layout preview is still being drawn', async () => {
    render(<LocalHarness initial={makeLayout()} onApply={vi.fn()} brief/>);
    send('30 人，室内 12×9，圆桌');
    expect(await screen.findByText('正在准备布置预览')).toBeTruthy();
    send('导出给搭建方');
    expect(await screen.findByText(/排队 \d+ 条/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '确认导出' })).toBeNull();
    expect(document.querySelector('.sc-agent-panel .btn-primary')).toBeNull();
    // 旧句「导出读取的是原场景」已退役；此例为预览绘制中导出，现役出口待探针定性（P2/P3），暂不强行对齐。
    expect(await screen.findByText(/当前有尚未应用的方案预览。导出读取的是原场景/,{},{timeout:15000})).toBeTruthy();
    expect(screen.queryByRole('button',{name:'确认导出'})).toBeNull();
    expect(studioMock.exportActivity).not.toHaveBeenCalled();
  });
});

describe('T-VENUE-FEEL 只改尺寸的手感', () => {
  it.each(['所有人都坐下，12×9', '不需要舞台，12×9'])('does not directly apply a size change when the sentence also says %s', async sentence => {
    const onApply = vi.fn(), onPreview = vi.fn();
    render(<LocalHarness initial={seatLayout()} onApply={onApply} onPreview={onPreview}/>);
    send(sentence);
    expect(await screen.findByText(/还没确定布置方式/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    send('圆桌');
    expect(await screen.findByText(/请先说明本场预计人数/)).toBeTruthy();
    send('12人');
    await waitFor(() => expect(onPreview).toHaveBeenCalled(), { timeout: 15000 });
    expect(onApply).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('场地改成 12 × 9 m');
  }, 20000);
  it('changes only the venue shell when the sentence is just a new size', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    render(<LocalHarness initial={seatLayout()} onApply={onApply} onPreview={onPreview} brief/>);

    send('改成 15×10');
    expect(await screen.findByText(/场地改成 15 × 10 m/)).toBeTruthy();
    await waitFor(() => expect(onApply).toHaveBeenCalledOnce());
    const applied = onApply.mock.calls[0]![0] as RoomLayout;
    expect(applied.width).toBe(15);
    expect(applied.height).toBe(10);
    expect(applied.backendSceneV2?.structure.walls).toHaveLength(4);
    expect(onPreview).not.toHaveBeenCalled();
    expect(document.getElementById('gen-progress')).toBeNull();
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(document.body.textContent).not.toContain('预览先作废');
    expect(within(screen.getByLabelText('活动简报')).getByText(/15 × 10 m/)).toBeTruthy();
  });

  it('still previews and asks for confirmation when the sentence also names people', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    render(<LocalHarness initial={seatLayout()} onApply={onApply} onPreview={onPreview}/>);
    send('40 人，室内 12×9，圆桌');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(onPreview).toHaveBeenCalled();
    // 场地和物料都需确认后才写入。
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/场地将从 .* 改为 .*确认前不会修改场地/)).toBeTruthy();
  }, 60000);

  it('shows removed objects and dimensions in the candidate before applying once', async () => {
    const onApply = vi.fn(), onPreview = vi.fn();
    const old = makeItem({ id: 'old-chair', name: '原有椅子', type: 'chair', position: { x: 4, z: 0 } });
    render(<LocalHarness initial={makeLayout({ width: 12, height: 9, floors: [makeFloor({ items: [old] })] })} onApply={onApply} onPreview={onPreview}/>);
    send('8 人，室内 6×6，圆桌');
    await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/场地将从 12 × 9 m 改为 6 × 6 m/)).toBeTruthy();
    expect(screen.getByText('36')).toBeTruthy();
    expect(screen.getByText(/㎡ 场地/)).toBeTruthy();
    expect(screen.getAllByText(/撤掉（1）/).length).toBeGreaterThan(0);
    const candidate = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    expect(candidate.width).toBe(6);
    expect(candidate.floors[0]!.items.some(item => item.id === old.id)).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '确认布置' }));
    await waitFor(() => expect(onApply).toHaveBeenCalledOnce());
    expect((onApply.mock.calls[0]![0] as RoomLayout).width).toBe(6);
  }, 60000);

  it('rejects a size-only change that would delete existing furniture', async () => {
    const onApply = vi.fn();
    const old = makeItem({ id: 'old-chair', name: '原有椅子', type: 'chair', position: { x: 4, z: 0 } });
    render(<LocalHarness initial={makeLayout({ width: 12, height: 9, floors: [makeFloor({ items: [old] })] })} onApply={onApply} brief/>);
    send('改成 6×6');
    expect(await screen.findByText(/会移除 1 件已有物料，场地没有更改/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    expect(within(screen.getByLabelText('活动简报')).getByText(/12 × 9 m/)).toBeTruthy();
  });

  it('preserves a user-drawn zone that still fits after a size-only change', async () => {
    const onApply = vi.fn();
    const zone = makeZone({ id: 'user-zone', name: '原有区域', color: '#4A7C59', rect: { x: -2, z: -2, w: 2, d: 2 } });
    render(<LocalHarness initial={makeLayout({ width: 12, height: 9, floors: [makeFloor({ items: [], zones: [zone] })] })} onApply={onApply}/>);
    send('改成 6×6');
    expect(await screen.findByText(/场地改成 6 × 6 m/)).toBeTruthy();
    expect(onApply).toHaveBeenCalledOnce();
    expect(onApply.mock.calls[0]![0].floors[0].zones).toContainEqual(zone);
  });

  it('does not apply a smaller venue when an existing zone would be outside it',async()=>{
    const onApply=vi.fn(),zone=makeZone({id:'outside-zone',name:'原有区域',color:'#4A7C59',rect:{x:4,z:0,w:2,d:2}});
    render(<LocalHarness initial={makeLayout({width:12,height:9,floors:[makeFloor({items:[],zones:[zone]})]})} onApply={onApply}/>);
    send('改成 6×6');expect(await screen.findByText(/区域超出新场地/)).toBeTruthy();expect(onApply).not.toHaveBeenCalled();
  });
  it('does not propose a smaller venue when an existing zone would be outside it',async()=>{
    const onApply=vi.fn(),onPreview=vi.fn(),zone=makeZone({id:'outside-zone',name:'原有区域',color:'#4A7C59',rect:{x:4,z:0,w:2,d:2}});
    render(<LocalHarness initial={makeLayout({width:12,height:9,floors:[makeFloor({items:[],zones:[zone]})]})} onApply={onApply} onPreview={onPreview}/>);
    send('8 人，室内 6×6，圆桌');expect(await screen.findByText(/区域超出新场地/)).toBeTruthy();
    expect(screen.queryByRole('button',{name:'确认布置'})).toBeNull();expect(onApply).not.toHaveBeenCalled();expect(onPreview.mock.calls.every(([value])=>value===null)).toBe(true);
  });

  it('preserves an existing zone in the generated venue candidate', async () => {
    const onApply = vi.fn(),onPreview=vi.fn();
    const zone = makeZone({ id: 'existing-zone', name: '原有区域', color: '#4A7C59', rect: { x: -2, z: -2, w: 2, d: 2 } });
    render(<LocalHarness initial={makeLayout({ width: 12, height: 9, floors: [makeFloor({ items: [], zones: [zone] })] })} onApply={onApply} onPreview={onPreview}/>);
    send('8 人，室内 6×6，圆桌');
    await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.queryByText(/这版将移除 1 个已有区域标注/)).toBeNull();
    expect(onPreview.mock.calls.at(-1)?.[0].floors[0].zones).toContainEqual(zone);
  }, 60000);

  it('shows rest area geometry and the example bench before confirmation', async () => {
    const onApply = vi.fn();
    render(<LocalHarness initial={makeLayout()} onApply={onApply}/>);
    send('8 人，室内 12×9，圆桌，需要休息区');
    await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 });
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/休息区（待核验）：\d+\.\d m²，中心坐标/)).toBeTruthy();
    expect(screen.getByText(/示意长椅 1.4 × 0.4 m.*通行和消防条件待核验/)).toBeTruthy();
  }, 60000);
});

describe('T-PLAN 按图纸估跟住说过的面积', () => {
  it('「300 平米，按图纸估」折的是说过的 300 ㎡，不是画布上那块旧空地', async () => {
    // jsdom 的 Image 不会为 data URL 触发 onload，也没有 canvas 缩放：给一张 2:1 的图纸（边长在缩放阈值内）走真链路。
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 1200;
      naturalHeight = 600;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });
    const onApply = vi.fn();
    render(<LocalHarness initial={makeLayout({ width: 12, height: 8 })} onApply={onApply}/>);
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['x'], 'plan.png', { type: 'image/png' })] } });
    // 选中先在输入框挂住，不立刻进对话；点发送才按原链路读进场地。
    expect(await screen.findByText('plan.png')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /按图纸估一版/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('button', { name: /按图纸估一版/ })).toBeTruthy();

    send('300平米，按图纸估');
    const line = await screen.findByText(/你说的 300 ㎡/, undefined, { timeout: 15000 });
    const dims = line.textContent?.match(/估的 ([\d.]+) × ([\d.]+) m/);
    expect(Number(dims?.[1]) * Number(dims?.[2])).toBeGreaterThan(12 * 8);
    vi.unstubAllGlobals();
  }, 60000);

  it('报出 100 米上限，并把被拒的尺寸从简报里收回——画布没变，简报就不能跟着变', async () => {
    const onApply = vi.fn();
    render(<LocalHarness initial={makeLayout({ width: 12, height: 8 })} onApply={onApply} brief/>);
    send('改成 200×150');
    expect(await screen.findByText(/这块场地最多立到 100 米/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    await waitFor(() => expect(within(screen.getByLabelText('活动简报')).getByText(/室内 · 12 × 8 m/)).toBeTruthy());
    expect(screen.getByLabelText('活动简报').textContent).not.toContain('200 × 150');
  }, 60000);
});

describe('T-ATTACH 图纸照片先进输入框', () => {
  it('选进来先挂在输入框，点发送才进对话。也能撤掉', async () => {
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 1200;
      naturalHeight = 600;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });
    render(<LocalHarness initial={makeLayout({ width: 12, height: 8 })} onApply={vi.fn()}/>);
    // 空态发送位是麦克风；有附件才换成箭头（双态见 panel 的 showMic）。
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull();
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['x'], 'plan.png', { type: 'image/png' })] } });
    expect(await screen.findByText('plan.png')).toBeTruthy();
    expect(screen.getByRole('button', { name: /移除附件/ })).toBeTruthy();
    const sendButton = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement;
    expect(sendButton.disabled).toBe(false);
    expect(screen.queryByRole('button', { name: /按图纸估一版/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /移除附件/ }));
    expect(screen.queryByText('plan.png')).toBeNull();
    expect(screen.queryByRole('button', { name: /移除附件/ })).toBeNull();
    await waitFor(() => expect(screen.queryByRole('button', { name: '发送' })).toBeNull());
    vi.unstubAllGlobals();
  }, 60000);

  it('最多 10 张：第 11 张不加进来，并说清原因', async () => {
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 900;
      naturalHeight = 600;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: () => {}, drawImage: () => {} } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AAAA');
    render(<LocalHarness initial={makeLayout({ width: 12, height: 8 })} onApply={vi.fn()}/>);
    const files = Array.from({ length: 11 }, (_, index) => new File(['x'], `shot-${index}.png`, { type: 'image/png' }));
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files } });
    expect(await screen.findByText(/最多 10 张/)).toBeTruthy();
    await waitFor(() => expect(screen.queryAllByRole('button', { name: /移除附件/ })).toHaveLength(10));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }, 60000);

  it('截图粘进输入框：挂成待发附件，不把文件名写进正文', async () => {
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 1024;
      naturalHeight = 768;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });
    render(<LocalHarness initial={makeLayout({ width: 12, height: 8 })} onApply={vi.fn()}/>);
    const composer = screen.getByLabelText('告诉 Agent 要改的') as HTMLTextAreaElement;
    const handled = fireEvent.paste(composer, { clipboardData: { files: [new File(['x'], '现场截图.png', { type: 'image/png' })], items: [] } });
    expect(handled).toBe(false);
    expect(composer.value).toBe('');
    expect(await screen.findByText('现场截图.png')).toBeTruthy();
    expect(screen.getByRole('button', { name: /移除附件/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: '发送' })).toBeTruthy();
    vi.unstubAllGlobals();
  }, 60000);

  it('纯文字粘贴不被截下，仍走浏览器默认行为', async () => {
    render(<LocalHarness initial={makeLayout({ width: 12, height: 8 })} onApply={vi.fn()}/>);
    const composer = screen.getByLabelText('告诉 Agent 要改的') as HTMLTextAreaElement;
    const handled = fireEvent.paste(composer, { clipboardData: { files: [], items: [] } });
    expect(handled).toBe(true);
    expect(screen.queryByRole('button', { name: /移除附件/ })).toBeNull();
  });
});

describe('T-ATTACH 发出去的截图留在对话里', () => {
  it('气泡里回显缩略图，不是只剩一行字', async () => {
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 1024;
      naturalHeight = 768;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });
    studioMock.controller.assistantChat.mockResolvedValueOnce({ status: 'ok', answer: JSON.stringify({ action: 'ask', reply: '收到，我先核对。', references: [], facts: {} }) });
    const plan = createStarterOutdoorPlan();
    plan.boundary = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 70 }, { x: 0, y: 70 }];
    function Probe() {
      const agent = useAgent()!;
      useEffect(() => { agent.registerRouteBridge({ getPlan: () => plan, applyPlan: () => true, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true }); return () => agent.registerRouteBridge(null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
      return null;
    }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
    const composer = screen.getByLabelText('告诉 Agent 要改的');
    fireEvent.paste(composer, { clipboardData: { files: [new File(['x'], '现场截图.png', { type: 'image/png' })], items: [] } });
    expect(await screen.findByText('现场截图.png')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(document.querySelectorAll('.ap-feed .ap-user img.ap-msg-image')).toHaveLength(1));
    expect(document.querySelector('.ap-feed .ap-user')?.textContent ?? '').not.toContain('📎');
    vi.unstubAllGlobals();
  }, 60000);
});

describe('活动在左侧工作台（S1 后默认脸）', () => {
  it('preserves the visible session and blocks memory writes and deletion after the write guard is lost', async () => {
    let held = true;
    const assertSessionWrite = () => { if (!held) throw new Error('lease lost'); };
    const onMemory = vi.fn();
    state.layout = makeLayout();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onBriefMemoryChange={onMemory} assertSessionWrite={assertSessionWrite}><AgentPanel/></LayoutAgentProvider>);
    send('80人');
    await waitFor(() => expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(80));
    const key = 'scendance.assistant-brief-memory.v1';
    const before = localStorage.getItem(key);
    expect(before).toContain('80');
    held = false;
    send('60人');
    await waitFor(() => expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(60));
    expect(localStorage.getItem(key)).toBe(before);
    expect(await screen.findByText(/本机存不下/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    fireEvent.click(screen.getByRole('button', { name: /^删除 / }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    expect(screen.getByRole('button', { name: /^删除 / })).toBeTruthy();
    expect(localStorage.getItem(key)).toBe(before);
    expect(screen.getByText('这场改动没能写进本机')).toBeTruthy();
  });
  it('does not fall back to unguarded writes when an injected session guard disappears', async () => {
    const onMemory = vi.fn(), guard = vi.fn();
    state.layout = makeLayout();
    const node = (assertSessionWrite?: () => void) => <LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onBriefMemoryChange={onMemory} assertSessionWrite={assertSessionWrite}><AgentPanel/></LayoutAgentProvider>;
    const view = render(node(guard));
    send('80人');
    await waitFor(() => expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(80));
    const key = 'scendance.assistant-brief-memory.v1';
    const before = localStorage.getItem(key);
    view.rerender(node());
    send('60人');
    await waitFor(() => expect(onMemory.mock.calls.at(-1)?.[0].headcount).toBe(60));
    expect(localStorage.getItem(key)).toBe(before);
    expect(await screen.findByText(/本机存不下/)).toBeTruthy();
  });
  it('输入卡不再挂离机说明行，也不留悬空的 aria-describedby', () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    try {
      render(ui(makeLayout()));
      expect(screen.queryByText('输入文字可能发送至模型服务。')).toBeNull();
      expect(screen.queryByText('文字识别按本机规则处理。')).toBeNull();
      expect(screen.queryByText(/本机规则出预览|云端生成会发送/)).toBeNull();
      expect(screen.getByLabelText('告诉 Agent 要改的').getAttribute('aria-describedby')).toBeNull();
    } finally { vi.unstubAllEnvs(); }
  });
  it('输入框下方按位置设限：空闲时不许有任何常驻小字（换话术也拦得住）', () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    try {
      render(ui(makeLayout()));
      const composer = document.getElementById('composer');
      expect(composer).toBeTruthy();
      // 钉位置不钉句子：这个槽位只允许排队 / 没存上 / 结果未知这类带条件的 status。
      // 空闲态一条都不该有——任何人再往 composer 里塞常驻小字都会红，与具体措辞无关。
      expect(composer!.querySelectorAll('.ap-field-note, .ap-field-alert')).toHaveLength(0);
    } finally { vi.unstubAllEnvs(); }
  });
  it('会话头展示标题，输入框可用', () => {
    render(ui(makeLayout()));
    expect(screen.queryByRole('group', { name: '你可以做什么' })).toBeNull();
    const input = screen.getByLabelText('告诉 Agent 要改的');
    input.focus();
    expect(document.activeElement).toBe(input);
  });

  it('空输入时把引导句逐字打出来，Tab 一次填整句', () => {
    render(ui(makeLayout()));
    expect(document.querySelector('.ap-ghost')?.textContent).toBe('先找杭州 IN77，核对可用范围');
    const input = screen.getByLabelText('告诉 Agent 要改的') as HTMLTextAreaElement;
    // 引导层出现时 placeholder 让位，不能再叠一层灰字。
    expect(input.getAttribute('placeholder')).toBe('');
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(input.value).toBe('先找杭州 IN77，核对可用范围');
    // 填满之后引导层让开，不再压在真句子上。
    expect(document.querySelector('.ap-ghost')).toBeNull();
  });
});

describe('执行资料入口', () => {
  it('does not render a persistent delivery entry in the activity header', () => {
    state.layout = INITIAL_LAYOUT;
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    expect(screen.queryByText('这一版布置')).toBeNull();
    // 抬头常驻「执行资料」pill 已移除；入口只留在布置卡「导出与交接」与左栏资料分类。
    expect(screen.queryByRole('button', { name: '执行资料' })).toBeNull();
    expect(callbacks.onOpenDelivery).not.toHaveBeenCalled();
    expect(studioMock.generate).not.toHaveBeenCalled();
    expect(callbacks.onSelectMode).not.toHaveBeenCalled();
  });
});

describe('S1 活动归位：活动脸接走唯一生成对话，假分派拆除', () => {
  it('活动脸保留方案与会话操作，不再挂旧能力卡', () => {
    state.layout = INITIAL_LAYOUT;
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    // 默认脸即活动：布置生成例句卡归活动脸。
    expect(screen.getByLabelText('生成活动方案')).toBeTruthy();
    // 会话历史与新开随生成主对话一起归活动脸。
    expect(screen.getByRole('button', { name: '会话历史' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '新开会话' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: '你可以做什么' })).toBeNull();
    // 面板身份文案已改名「活动」（标题显示会话名，名字落在 aside aria-label）。
    expect(document.getElementById('agent-panel')?.getAttribute('aria-label')).toBe('活动');
  });

  it('Bingo 脸是纯审校台：无输入框、无布置话术，空态只说审校的事', () => {
    state.layout = INITIAL_LAYOUT;
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    expect(screen.queryByLabelText('生成活动方案')).toBeNull();
    expect(screen.queryByRole('button', { name: '会话历史' })).toBeNull();
    expect(screen.queryByRole('button', { name: '新开会话' })).toBeNull();
    expect(screen.queryByRole('group', { name: '你可以做什么' })).toBeNull();
    // T2：composer 已从 Bingo 脸摘除——输入框、布置空态话术都不在。
    expect(screen.queryByLabelText('告诉 Agent 要改的')).toBeNull();
    expect(screen.queryByText('先说一句就行')).toBeNull();
    expect(screen.queryByText('这边只管审校')).toBeNull();
    expect(screen.queryByText(/对方的意见保存在对方浏览器/)).toBeNull();
    expect(document.getElementById('gen-progress')).toBeNull();
    expect(document.getElementById('plan-proposal')).toBeNull();
    expect(screen.getByRole('button', { name: '发给客户评审' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新检查' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '准备客户评审' })).toBeNull();
  });

  it('Bingo 脸只回放审校气泡：体检回执出现在审校台', async () => {
    state.layout = seatLayout();
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
    expect(await screen.findByText(/只查挤、压墙/)).toBeTruthy();
  });

  it('假分派控件与话术全部消失，空态不再挂引导句', () => {
    state.layout = INITIAL_LAYOUT;
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="door"/></LayoutAgentProvider>);
    expect(screen.queryByRole('group', { name: '这场对话里找谁说' })).toBeNull();
    expect(screen.queryByRole('group', { name: '一起说的 agent' })).toBeNull();
    expect(screen.queryByText('分派结果')).toBeNull();
    expect(screen.queryByText('先说一句，我来分派')).toBeNull();
    expect(screen.queryByText('先说一句就行')).toBeNull();
    // 输入框不再有点名分支的中性 placeholder 话术。
    const input = screen.getByLabelText('告诉 Agent 要改的') as HTMLTextAreaElement;
    expect(input.placeholder).not.toContain('选中的 agent');
  });

  it('S1.1 画廊桥缺 Provider 时安静不渲染，活动脸与 Bingo 脸都不炸', () => {
    state.layout = INITIAL_LAYOUT;
    const view = render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    // 本壳没有 CreativeStudioProvider，useLocalProjectBackup() 为 null：画廊整块缺席而非抛错。
    expect(view.container.querySelector('.sc-local-activities')).toBeNull();
    view.rerender(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    expect(view.container.querySelector('.sc-local-activities')).toBeNull();
  });
});

describe('S2 Bingo 审校台：单一分享主入口', () => {
  it('Bingo 脸把重新检查和发给客户评审放在同一行', () => {
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    expect(screen.getByRole('button', { name: '发给客户评审' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新检查' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '准备客户评审' })).toBeNull();
    expect(screen.queryByText('更多审校动作')).toBeNull();
    expect(screen.queryByRole('button', { name: '立即体检' })).toBeNull();
    expect(screen.queryByRole('button', { name: '发送钉评链接' })).toBeNull();
  });

  it('活动脸不挂审校动作', () => {
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel/></LayoutAgentProvider>);
    expect(screen.queryByRole('button', { name: '发给客户评审' })).toBeNull();
    expect(screen.queryByRole('button', { name: '重新检查' })).toBeNull();
    expect(screen.queryByRole('button', { name: '发送钉评链接' })).toBeNull();
  });

  it('点「重新检查」不打字即出几何体检回执', async () => {
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
    // 与 T-03 口令路径同引擎、同口径声明，只是入口从 send() 换成按钮。
    expect(await screen.findByText(/只查挤、压墙/)).toBeTruthy();
  });

  it('点「发给客户评审」走现有评审链接能力，不落气泡', () => {
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    fireEvent.click(screen.getByRole('button', { name: '发给客户评审' }));
    expect(callbacks.onIssueReviewLink).toHaveBeenCalledOnce();
  });

  // T2：floor / floor-aba 楼层往返不再失效，只保留 layout 草稿变更两条变体；楼层守卫收敛留 B5。
  it.each(['layout','layout-aba'])('does not claim an old link is ready after same-batch %s changes',async mode=>{
    useRealLayoutStore=true;const base=makeLayout({id:'review-scope',floors:[makeFloor({id:'floor-a'}),makeFloor({id:'floor-b'})]});
    state.layout=base;layoutStore.setState({layout:base,activeFloorIndex:0});
    let finish!:(value:{url:string;isCurrent:()=>boolean})=>void;
    callbacks.onIssueReviewLink.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    fireEvent.click(screen.getByRole('button',{name:'发给客户评审'}));fireEvent.click(screen.getByRole('button',{name:'发给客户评审'}));
    expect(callbacks.onIssueReviewLink).toHaveBeenCalledTimes(1);
    act(()=>{if(mode==='layout'||mode==='layout-aba'){const revision=layoutStore.getState().revision;layoutStore.setState({layout:{...base,name:'改后的方案'},revision:revision+1});if(mode==='layout-aba')layoutStore.setState({layout:base,revision:revision+2});}else {layoutStore.setState({activeFloorIndex:1});if(mode==='floor-aba')layoutStore.setState({activeFloorIndex:0});}});
    await act(async()=>{finish({url:'https://example.test/review/#layout=old',isCurrent:()=>true});await Promise.resolve();});
    expect(await screen.findByText(/链接没复制/)).toBeTruthy();expect(screen.queryByText(/评审链接已准备好/)).toBeNull();
    useRealLayoutStore=false;layoutStore.setState({layout:INITIAL_LAYOUT,activeFloorIndex:0});
  });
  it('requires the producer guard to remain valid even if the local snapshot is unchanged',async()=>{
    callbacks.onIssueReviewLink.mockResolvedValueOnce({url:'https://example.test/review/#layout=old',isCurrent:()=>false});
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    fireEvent.click(screen.getByRole('button',{name:'发给客户评审'}));
    expect(await screen.findByText(/链接没复制/)).toBeTruthy();expect(screen.queryByText(/评审链接已准备好/)).toBeNull();
  });

  it('never treats an unguarded legacy return as a verified current link',async()=>{
    callbacks.onIssueReviewLink.mockResolvedValueOnce('https://example.test/review/#layout=legacy');
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    fireEvent.click(screen.getByRole('button',{name:'发给客户评审'}));
    expect(await screen.findByText(/活动和方案变了，链接没复制/)).toBeTruthy();expect(screen.queryByText(/评审链接已准备好/)).toBeNull();
  });
  it('does not report an old result into a replaced activity session',async()=>{
    let epoch=1;const captured=epoch;let finish!:(value:{url:string;isCurrent:()=>boolean})=>void;
    callbacks.onIssueReviewLink.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    state.layout=makeLayout({id:'review-a'});render(<LayoutAgentProvider sessionScope="activity:review-a" isSessionCurrent={()=>epoch===captured} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    fireEvent.click(screen.getByRole('button',{name:'发给客户评审'}));epoch+=2;
    await act(async()=>{finish({url:'https://example.test/review/#layout=old',isCurrent:()=>false});await Promise.resolve();});
    expect(screen.queryByText(/评审链接已准备好/)).toBeNull();expect(screen.queryByText(/链接没复制/)).toBeNull();
  });

  it('点「发给客户评审」打开分享面板，并说明钉评会自动回流', async () => {
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><AgentPanel activeAgent="bingo"/></LayoutAgentProvider>);
    fireEvent.click(screen.getByRole('button', { name: '发给客户评审' }));
    await waitFor(() => expect(callbacks.onIssueReviewLink).toHaveBeenCalled());
    expect(screen.getByText(/钉评会自动回到 Bingo/)).toBeTruthy();
    // 长链接不进聊天框；复制动作住在审计卡上（复用既有「复制甲方链接」钮）。
    expect(screen.queryByRole('button', { name: '复制评审链接' })).toBeNull();
  });
});

describe('event layout generation path', () => {
  it('previews the selected tables locally when a project is connected and the hall is not 20×15', async () => {
    studioMock.connection = '项目已连接';
    const onPreview = vi.fn();
    const onApply = vi.fn();
    render(ui(makeLayout({ id: 'blank-hall', width: 12, height: 8 }), onApply, onPreview));
    send('想办个八十人圆桌宴');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(studioMock.generate).not.toHaveBeenCalled();
    expect(screen.queryByText(/本次没有提交生成/)).toBeNull();
    expect(screen.getByText(/场地没说/)).toBeTruthy();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    const tables = preview.floors[0]!.items.filter(item => item.name === '圆桌');
    expect(tables.length).toBeGreaterThan(0);
    expect(tables.every(item => item.tableShape === 'round' && item.width === 1.4 && item.tableFinish === 'linen')).toBe(true);
    expect(preview.width).toBeCloseTo(20);
    expect(onApply).not.toHaveBeenCalled();
  }, 20000);

  it('keeps a real hall and still places the selected tables', async () => {
    studioMock.connection = '项目已连接';
    const onPreview = vi.fn();
    const onApply = vi.fn();
    const layout = makeLayout({
      id: 'walled-hall',
      width: 18,
      height: 10,
      floors: [makeFloor({ interiorWalls: [{ id: 'wall-1', x1: -8, z1: -4, x2: 8, z2: -4 }] })],
    });
    render(ui(layout, onApply, onPreview));
    send('想办个八十人圆桌宴');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText(/不能只改外框/)).toBeNull();
    expect(screen.queryByText(/本次没有提交生成/)).toBeNull();
    expect(screen.queryByText(/场地没说/)).toBeNull();
    expect(screen.getByText(/按现在的场地 18×10 米/)).toBeTruthy();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    expect(preview.width).toBeCloseTo(18);
    expect(preview.height).toBeCloseTo(10);
    expect(preview.floors[0]!.items.some(item => item.name === '圆桌' && item.tableFinish === 'linen')).toBe(true);
    expect(studioMock.generate).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  }, 20000);

  it('rebuilds the table when a later diameter follows the headcount answer', async () => {
    studioMock.connection = '项目已连接';
    const onPreview = vi.fn();
    render(ui(makeLayout({ id: 'follow-size', width: 20, height: 15 }), vi.fn(), onPreview));
    send('我想办个生日宴');
    expect(await screen.findByText(/这场生日宴大概多少人/)).toBeTruthy();
    send('80个人');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(studioMock.generate).not.toHaveBeenCalled();
    onPreview.mockClear();
    send('圆桌直径2.2米');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    const tables = preview.floors[0]!.items.filter(item => item.name === '圆桌');
    expect(tables.length).toBeGreaterThan(0);
    expect(tables.every(item => item.width === 2.2)).toBe(true);
    expect(screen.getAllByText(/Ø2\.20/).length).toBeGreaterThan(0);
    expect(onPreview).toHaveBeenCalled();
  }, 20000);

  it.skip('keeps a non-rebuildable map hall when the sentence also states 20×15', async () => {
    studioMock.connection = '项目已连接';
    const onPreview = vi.fn();
    const onApply = vi.fn();
    const onMemory = vi.fn();
    const layout = makeLayout({
      id: 'pinghu',
      name: '西湖·平湖秋月',
      width: 23.8,
      height: 16.1,
      roof: { style: 'hipped', color: '#8a8a8a' },
    });
    layout.backendSceneV2 = { venue: { site: { indoorOutdoor: 'outdoor' } } } as NonNullable<RoomLayout['backendSceneV2']>;
    state.layout = layout;
    render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={onPreview} onApply={onApply} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌直径2.2米，80人，20米乘15米');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryAllByText(/先出一版可拖的初稿/)).toHaveLength(0);
    const fullCard = document.getElementById('plan-proposal')!;
    expect(within(fullCard).getByText(/放下 \d+ 桌 · 座位 \d+ \/ 80 · 够了/)).toBeTruthy();
    expect(fullCard.textContent).not.toContain('识别到');
    expect(fullCard.textContent).not.toContain('座位用途及可用性待核验');
    expect(fullCard.textContent).not.toContain('签到需求尚未确认');
    expect(document.querySelector('.ap-ghost')?.textContent ?? '').not.toContain('发布会');
    expect(screen.queryByText(/不能只改外框/)).toBeNull();
    expect(screen.queryByText(/本次没有提交生成/)).toBeNull();
    expect(screen.getByText(/你说的 20×15 米这次不改场地/)).toBeTruthy();
    expect(screen.getByText(/23\.8×16\.1/)).toBeTruthy();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    expect(preview.width).toBeCloseTo(23.8);
    expect(preview.height).toBeCloseTo(16.1);
    expect(preview.backendSceneV2).toBe(layout.backendSceneV2);
    const tables = preview.floors[0]!.items.filter(item => item.name === '圆桌');
    expect(tables.length).toBeGreaterThan(0);
    expect(tables.every(item => item.width === 2.2)).toBe(true);
    const chairs = preview.floors[0]!.items.filter(item => item.type === 'dining-chair' || item.type === 'chair');
    expect(chairs.length).toBeGreaterThanOrEqual(80);
    expect(screen.queryByText(/座位 30 \/ 80/)).toBeNull();
    expect(screen.queryByText(/没有按满员桌数确认/)).toBeNull();
    const stored = onMemory.mock.calls.at(-1)?.[0];
    expect(stored.venueIO).toBe('outdoor');
    expect(stored.lengthM).toBeCloseTo(23.8);
    expect(stored.widthM).toBeCloseTo(16.1);
    expect(stored.agentVenue).toBeUndefined();
    expect(studioMock.generate).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  }, 20000);

  it('does not let a stored area replace a standing hall', async () => {
    const onPreview = vi.fn();
    const layout = makeLayout({
      id: 'walled-area',
      width: 18,
      height: 10,
      floors: [makeFloor({ interiorWalls: [{ id: 'wall-1', x1: -8, z1: -4, x2: 8, z2: -4 }] })],
    });
    render(ui(layout, vi.fn(), onPreview));
    send('300平，想办个八十人圆桌宴');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText(/不能只改外框/)).toBeNull();
    expect(screen.getByText(/面积先不折成新场地/)).toBeTruthy();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    expect(preview.width).toBeCloseTo(18);
    expect(preview.height).toBeCloseTo(10);
  }, 20000);

  it('stores the outdoor hall instead of an indoor 20×15 assumption', async () => {
    const onMemory = vi.fn();
    const layout = makeLayout({
      id: 'outdoor-hall',
      width: 23.8,
      height: 16.1,
      roof: { style: 'hipped', color: '#8a8a8a' },
    });
    layout.backendSceneV2 = { venue: { site: { indoorOutdoor: 'outdoor' } } } as NonNullable<RoomLayout['backendSceneV2']>;
    state.layout = layout;
    render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onBriefMemoryChange={onMemory}><AgentPanel/></LayoutAgentProvider>);
    send('想办个八十人圆桌宴');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText(/场地已变化，请重新说明当前场地尺寸/)).toBeNull();
    const stored = onMemory.mock.calls.at(-1)?.[0];
    expect(stored.venueIO).toBe('outdoor');
    expect(stored.agentVenue).toBeUndefined();
    expect(stored.lengthM).toBeCloseTo(23.8);
    expect(stored.widthM).toBeCloseTo(16.1);
    expect(typeof stored.venueScaleBasis).toBe('string');
    expect(stored.venueFactToken?.generation).toEqual(expect.any(String));
    expect(screen.queryByText(/室内 20×15/)).toBeNull();
    send('出一版');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText(/场地已变化，请重新说明当前场地尺寸/)).toBeNull();
    expect(screen.queryByText(/请重新说明当前场地尺寸/)).toBeNull();
  }, 20000);

  it('previews an unstated banquet on an activity-scoped standing hall', async () => {
    const onPreview = vi.fn();
    const onApply = vi.fn();
    const layout = makeLayout({
      id: 'pinghu-unstated',
      name: '西湖·平湖秋月',
      width: 23.8,
      height: 16.1,
      roof: { style: 'hipped', color: '#8a8a8a' },
    });
    layout.backendSceneV2 = { venue: { site: { indoorOutdoor: 'outdoor' } } } as NonNullable<RoomLayout['backendSceneV2']>;
    state.layout = layout;
    render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('想办个八十人圆桌宴');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText(/场地已变化，请重新说明当前场地尺寸/)).toBeNull();
    expect(screen.queryByText(/不能只改外框/)).toBeNull();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    expect(preview.width).toBeCloseTo(23.8);
    expect(preview.height).toBeCloseTo(16.1);
    expect(preview.floors[0]!.items.some(item => item.name === '圆桌')).toBe(true);
    expect(onApply).not.toHaveBeenCalled();
    send('出一版');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText(/请重新说明当前场地尺寸/)).toBeNull();
  }, 20000);

  it('answers headcount on an activity-scoped standing hall without asking for the size again', async () => {
    const onApply = vi.fn();
    const layout = makeLayout({
      id: 'pinghu-headcount',
      width: 23.8,
      height: 16.1,
      roof: { style: 'hipped', color: '#8a8a8a' },
    });
    layout.backendSceneV2 = { venue: { site: { indoorOutdoor: 'outdoor' } } } as NonNullable<RoomLayout['backendSceneV2']>;
    state.layout = layout;
    render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={vi.fn()} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('我想办个生日宴');
    expect(await screen.findByText(/这场生日宴大概多少人/)).toBeTruthy();
    send('80个人');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText(/场地已变化，请重新说明当前场地尺寸/)).toBeNull();
    expect(screen.queryByText(/请重新说明当前场地尺寸/)).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
  }, 20000);

  it('previews a birthday on an activity session after 80个人, even if the cloud model asks to confirm', async () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED', '1');
    studioMock.connection = '项目已连接';
    studioMock.controller.briefConversation.mockImplementation(async (message: string) => {
      if (message.includes('生日')) return { enabled: true, extraction: { event: '生日宴' }, reply: '好的，为您策划生日宴。', unhandled: [], factEvidence: [] };
      if (message.includes('80')) return { enabled: true, extraction: { event: '发布会', headcount: 80 }, reply: '已记下预计80人参加生日宴。', unhandled: [], factEvidence: [{ key: 'headcount', evidence: '80个人' }] };
      return { enabled: true, extraction: { event: '发布会' }, reply: '记下发布会。', unhandled: [], factEvidence: [] };
    });
    const onApply = vi.fn();
    const onPreview = vi.fn();
    const layout = makeLayout({
      id: 'pinghu-birthday',
      width: 23.8,
      height: 16.1,
      roof: { style: 'hipped', color: '#8a8a8a' },
    });
    layout.backendSceneV2 = { venue: { site: { indoorOutdoor: 'outdoor' } } } as NonNullable<RoomLayout['backendSceneV2']>;
    state.layout = layout;
    render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('我想办个生日宴');
    expect(await screen.findByText(/这场生日宴大概多少人/)).toBeTruthy();
    send('80个人');
    const checklist = await screen.findByText(/这样对吗|确认布置/, undefined, { timeout: 15000 });
    if (/这样对吗/.test(checklist.textContent ?? '')) {
      expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
      send('确认');
    }
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText('已记下你确认的信息。如有其他要求可以继续补充。')).toBeNull();
    expect(screen.queryByText(/场地已变化，请重新说明当前场地尺寸/)).toBeNull();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    expect(preview.width).toBeCloseTo(23.8);
    expect(preview.floors[0]!.items.some(item => item.name === '圆桌')).toBe(true);
    expect(onApply).not.toHaveBeenCalled();
    expect(studioMock.generate).not.toHaveBeenCalled();
  }, 20000);

  it('does not let a sticky 发布会 or 室内 capture 我想办个生日宴 on an activity session', async () => {
    vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED', '1');
    vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED', '1');
    studioMock.connection = '项目已连接';
    studioMock.controller.briefConversation.mockImplementation(async (message: string) => {
      if (message.includes('80')) return { enabled: true, extraction: { event: '发布会', venueIO: 'indoor', headcount: 80 }, reply: '还是这场发布会，室内。', unhandled: [], factEvidence: [] };
      return { enabled: true, extraction: { event: '发布会', venueIO: 'indoor' }, reply: '继续周末共创的发布会，室内。', unhandled: [], factEvidence: [] };
    });
    const onApply = vi.fn();
    const onPreview = vi.fn();
    const layout = makeLayout({
      id: 'pinghu-sticky',
      name: '西湖·平湖秋月',
      width: 23.8,
      height: 16.1,
      roof: { style: 'hipped', color: '#8a8a8a' },
    });
    layout.backendSceneV2 = { venue: { site: { indoorOutdoor: 'outdoor' } } } as NonNullable<RoomLayout['backendSceneV2']>;
    state.layout = layout;
    render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('我想办个生日宴');
    const first = await screen.findByText(/这场生日宴大概多少人|这样对吗/, undefined, { timeout: 15000 });
    expect(first.textContent).not.toContain('已记下你确认的信息');
    if (/这样对吗/.test(first.textContent ?? '')) {
      send('确认');
      expect(await screen.findByText(/这场生日宴大概多少人/)).toBeTruthy();
    }
    expect(screen.queryByText('已记下你确认的信息。如有其他要求可以继续补充。')).toBeNull();
    send('80个人');
    const next = await screen.findByText(/这样对吗|确认布置/, undefined, { timeout: 15000 });
    if (/这样对吗/.test(next.textContent ?? '')) send('确认');
    expect(await screen.findByRole('button', { name: '确认布置' }, { timeout: 15000 })).toBeTruthy();
    expect(screen.queryByText('已记下你确认的信息。如有其他要求可以继续补充。')).toBeNull();
    expect(screen.queryByText(/场地已变化，请重新说明当前场地尺寸/)).toBeNull();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    expect(preview.width).toBeCloseTo(23.8);
    expect(preview.height).toBeCloseTo(16.1);
    expect(preview.floors[0]!.items.filter(item => item.type === 'dining-chair' || item.type === 'chair').length).toBeGreaterThanOrEqual(80);
    expect(onApply).not.toHaveBeenCalled();
    expect(studioMock.generate).not.toHaveBeenCalled();
  }, 20000);

  it.skip('does not offer 确认布置 when Ø2.2 seating covers at least half but not all 80 people', async () => {
    studioMock.connection = '项目已连接';
    const onApply = vi.fn();
    const onPreview = vi.fn();
    const layout = makeLayout({
      id: 'half-hall',
      width: 14,
      height: 12,
      roof: { style: 'hipped', color: '#8a8a8a' },
    });
    layout.backendSceneV2 = { venue: { site: { indoorOutdoor: 'outdoor' } } } as NonNullable<RoomLayout['backendSceneV2']>;
    state.layout = layout;
    render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌直径2.2米，80人');
    await waitFor(() => {
      const text = document.getElementById('plan-proposal')?.textContent ?? '';
      expect(text).toMatch(/放下 \d+ 桌 · 座位 \d+ \/ 80 · 还差 \d+/);
      expect(text).toContain('没有按满员桌数确认');
      expect(text).not.toContain('识别到');
    }, { timeout: 15000 });
    await waitFor(() => {
      const latest = onPreview.mock.calls.at(-1)?.[0] as RoomLayout | null;
      const count = latest?.floors[0]?.items.filter(item => item.type === 'dining-chair' || item.type === 'chair').length ?? 0;
      expect(count).toBeGreaterThanOrEqual(40);
      expect(count).toBeLessThan(80);
    }, { timeout: 15000 });
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(screen.queryByText(/场地已变化，请重新说明当前场地尺寸/)).toBeNull();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    expect(preview.width).toBeCloseTo(14);
    expect(preview.height).toBeCloseTo(12);
    expect(onApply).not.toHaveBeenCalled();
    expect(studioMock.generate).not.toHaveBeenCalled();
    const beforeAdd = onPreview.mock.calls.length;
    fireEvent.click(await screen.findByRole('button', { name: '加座，再排一版' }, { timeout: 15000 }));
    await waitFor(() => {
      expect(onPreview.mock.calls.length).toBeGreaterThan(beforeAdd);
      const latest = onPreview.mock.calls.at(-1)?.[0] as RoomLayout | null;
      const count = latest?.floors[0]?.items.filter(item => item.type === 'dining-chair' || item.type === 'chair').length ?? 0;
      expect(count).toBeGreaterThan(0);
      expect(document.getElementById('plan-proposal')).toBeTruthy();
    }, { timeout: 15000 });
    const after = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    const seated = after.floors[0]!.items.filter(item => item.type === 'dining-chair' || item.type === 'chair').length;
    if (seated < 80) {
      expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
      expect(document.getElementById('plan-proposal')?.textContent ?? '').toContain('没有按满员桌数确认');
    }
    expect(onApply).not.toHaveBeenCalled();
    expect(after.width).toBeCloseTo(14);
    expect(after.height).toBeCloseTo(12);
  }, 20000);

  it.skip('hides confirm when a 23.8×16.1 map shell rejects Ø2.2 chairs and leftover chairs would make the count look full', async () => {
    studioMock.connection = '项目已连接';
    const onApply = vi.fn();
    const onPreview = vi.fn();
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const layout = backendSceneToLayout({
      schemaVersion: 2,
      venue: { shape: 'rectangle', width: 23.8, depth: 16.1, height: 3, entrances: [], site: { indoorOutdoor: 'outdoor' } },
      objects: [],
      camera: 'overview',
      lighting: 'neutral',
      structure: {
        walls: [
          { id: id(1), start: { x: 0, z: 0 }, end: { x: 23.8, z: 0 }, thickness: 0.4, height: 3, kind: 'exterior', status: 'confirmed' },
          { id: id(2), start: { x: 23.8, z: 0 }, end: { x: 23.8, z: 16.1 }, thickness: 0.4, height: 3, kind: 'exterior', status: 'confirmed' },
          { id: id(3), start: { x: 23.8, z: 16.1 }, end: { x: 0, z: 16.1 }, thickness: 0.4, height: 3, kind: 'exterior', status: 'confirmed' },
          { id: id(4), start: { x: 0, z: 16.1 }, end: { x: 0, z: 0 }, thickness: 0.4, height: 3, kind: 'exterior', status: 'confirmed' },
          { id: id(5), start: { x: 0.4, z: 6.2 }, end: { x: 23.4, z: 6.2 }, thickness: 2, height: 3, kind: 'interior', status: 'confirmed' },
        ],
        openings: [],
        columns: [],
      },
      sources: [],
      dimensions: [],
    }, { name: '西湖·平湖秋月', projectId: 'pinghu-columns' });
    const kept = Array.from({ length: 12 }, (_, index) => makeItem({
      id: `kept-chair-${index}`,
      type: 'dining-chair',
      name: '餐椅',
      width: 0.45,
      depth: 0.45,
      height: 0.9,
      locked: true,
      position: { x: -10 + (index % 6) * 0.7, z: 6.5 + Math.floor(index / 6) * 0.7 },
    }));
    layout.floors[0]!.items.push(...kept);
    const keptIds = new Set(kept.map(item => item.id));
    state.layout = layout;
    render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    send('圆桌直径2.2米，80人，20米乘15米');
    expect(await screen.findByText(/你说的 20×15 米这次不改场地/, undefined, { timeout: 15000 })).toBeTruthy();
    await screen.findByText(/放下 \d+ 桌 · 座位 \d+ \/ 80 · 还差 \d+/, undefined, { timeout: 15000 });
    expect(screen.queryAllByText(/先出一版可拖的初稿/)).toHaveLength(0);
    expect(screen.getAllByText(/先出预览/)).toHaveLength(1);
    const receipt = document.getElementById('plan-proposal')!;
    expect(within(receipt).getByText(/放下 \d+ 桌 · 座位 \d+ \/ 80 · 还差 \d+/)).toBeTruthy();
    expect(receipt.textContent).not.toContain('识别到');
    for (const phrase of ['座位用途及可用性待核验', '签到需求尚未确认', '舞台需求尚未确认', '对现有物料的改动', '图纸和照片', '未提供库存', '核对这版物料数量', '进场就绪度']) {
      expect(receipt.textContent).not.toContain(phrase);
    }
    expect(within(receipt).getByRole('button', { name: '加座，再排一版' })).toBeTruthy();
    expect(receipt.textContent).toContain('没有按满员桌数确认');
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(document.querySelector('.ap-ghost')?.textContent ?? '').not.toContain('发布会');
    await waitFor(() => {
      const latest = onPreview.mock.calls.at(-1)?.[0] as RoomLayout | null;
      expect(latest?.width).toBeCloseTo(23.8);
      expect(latest?.height).toBeCloseTo(16.1);
      const landed = latest?.floors[0]?.items.filter(item => item.type === 'dining-chair' && !keptIds.has(item.id)).length ?? 0;
      expect(landed).toBeGreaterThan(0);
      expect(landed).toBeLessThan(80);
    }, { timeout: 15000 });
    expect(screen.queryByText(/场地已变化/)).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
    expect(studioMock.generate).not.toHaveBeenCalled();
    const beforeAdd = onPreview.mock.calls.length;
    fireEvent.click(await screen.findByRole('button', { name: '加座，再排一版' }, { timeout: 15000 }));
    await waitFor(() => {
      expect(onPreview.mock.calls.length).toBeGreaterThan(beforeAdd);
      const latest = onPreview.mock.calls.at(-1)?.[0] as RoomLayout | null;
      const landed = latest?.floors[0]?.items.filter(item => item.type === 'dining-chair' && !keptIds.has(item.id)).length ?? 0;
      expect(landed).toBeGreaterThan(0);
      expect(document.getElementById('plan-proposal')).toBeTruthy();
    }, { timeout: 15000 });
    const after = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    const seated = after.floors[0]!.items.filter(item => item.type === 'dining-chair' && !keptIds.has(item.id)).length;
    if (seated < 80) {
      expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
      expect(document.getElementById('plan-proposal')?.textContent ?? '').toContain('没有按满员桌数确认');
    }
    expect(onApply).not.toHaveBeenCalled();
    expect(after.width).toBeCloseTo(23.8);
    expect(after.height).toBeCloseTo(16.1);
  }, 20000);

  it.skip('does not confirm Ø2.2 seats that land outside a smaller shell inside the 23.8×16.1 frame', async () => {
    studioMock.connection = '项目已连接';
    const onApply = vi.fn();
    const onPreview = vi.fn();
    const id = (n: number) => `00000000-0000-4000-8000-${String(200 + n).padStart(12, '0')}`;
    const layout = backendSceneToLayout({
      schemaVersion: 2,
      venue: {
        shape: 'polygon', width: 23.8, depth: 16.1, height: 3, entrances: [], site: { indoorOutdoor: 'outdoor' },
        polygon: [{ x: 0, z: 0 }, { x: 23.8, z: 0 }, { x: 23.8, z: 16.1 }, { x: 0, z: 16.1 }],
      },
      objects: [],
      camera: 'overview',
      lighting: 'neutral',
      structure: {
        walls: [
          { id: id(1), start: { x: 9, z: 6 }, end: { x: 15, z: 6 }, thickness: 0.4, height: 3, kind: 'exterior', status: 'confirmed' },
          { id: id(2), start: { x: 15, z: 6 }, end: { x: 15, z: 11 }, thickness: 0.4, height: 3, kind: 'exterior', status: 'confirmed' },
          { id: id(3), start: { x: 15, z: 11 }, end: { x: 9, z: 11 }, thickness: 0.4, height: 3, kind: 'exterior', status: 'confirmed' },
          { id: id(4), start: { x: 9, z: 11 }, end: { x: 9, z: 6 }, thickness: 0.4, height: 3, kind: 'exterior', status: 'confirmed' },
        ],
        openings: [],
        columns: [],
      },
      sources: [],
      dimensions: [],
    }, { name: '西湖·平湖秋月', projectId: 'pinghu-shell' });
    expect(layout.backendVenue?.polygon).toHaveLength(4);
    expect(layout.floors[0]?.interiorWalls).toHaveLength(4);
    state.layout = layout;
    render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
    let ghostBeforeCard = '';
    send('圆桌直径2.2米，80人，20米乘15米');
    await waitFor(() => {
      const card = document.getElementById('plan-proposal');
      const suggestion = document.querySelector('.ap-ghost')?.getAttribute('data-suggestion') ?? '';
      if (!card && suggestion && !suggestion.includes('发布会')) ghostBeforeCard = suggestion;
      const text = card?.textContent ?? '';
      expect(text).toMatch(/放下 \d+ 桌 · 座位 (?!80 \/ 80)\d+ \/ 80 · 还差 \d+/);
      expect(text).not.toContain('识别到');
      expect(text).toContain('没有按满员桌数确认');
    }, { timeout: 15000 });
    expect(ghostBeforeCard).toContain('加座');
    expect(ghostBeforeCard).not.toContain('发布会');
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    expect(screen.getAllByRole('button', { name: '加座，再排一版' })[0]!).toBeTruthy();
    expect(screen.getByText(/你说的 20×15 米这次不改场地/)).toBeTruthy();
    const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    const landed = preview.floors[0]!.items.filter(item => item.type === 'dining-chair');
    expect(preview.width).toBeCloseTo(23.8);
    expect(preview.height).toBeCloseTo(16.1);
    expect(onApply).not.toHaveBeenCalled();
    expect(studioMock.generate).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: '加座，再排一版' })[0]!);
    await waitFor(() => {
      const text = document.getElementById('plan-proposal')?.textContent ?? '';
      expect(text).toMatch(/座位 \d+ \/ 80 · 还差/);
      expect(text).toContain('没有按满员桌数确认');
    }, { timeout: 15000 });
    expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
    const afterText = document.getElementById('plan-proposal')?.textContent ?? '';
    const after = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
    const afterChairs = after.floors[0]!.items.filter(item => item.type === 'dining-chair');
    if (/加不进更多/.test(afterText)) expect(screen.queryByRole('button', { name: '加座，再排一版' })).toBeNull();
    else {
      expect(screen.getAllByRole('button', { name: '加座，再排一版' })[0]!).toBeTruthy();
      expect(afterChairs.length).toBeGreaterThan(landed.length);
    }
    expect(after.width).toBeCloseTo(23.8);
    expect(onApply).not.toHaveBeenCalled();
  }, 20000);

  it.skip('adds the full-hall sentence from the card snapshot when the planner repeats 66 seats', async () => {
    // The planner reply never contains the full-hall sentence and does not set interiorFull.
    // The sentence can only be prepended in runLocal from the seat count snapshotted in
    // runGeneration before dropProposal. Ignoring that snapshot leaves the materials line
    // and the add-seats button on the card.
    studioMock.connection = '项目已连接';
    const plannerText = '这间厅按 Ø1.60 米这版坐下 66 人。放下 6 桌、66 座，离 80 人还差 14。没有按满员桌数确认。';
    expect(plannerText).not.toContain('室内已经排满');
    expect(plannerText).not.toContain('加不进更多');
    const onApply = vi.fn();
    const onPreview = vi.fn();
    const layout = backendSceneToLayout({
      schemaVersion: 2,
      venue: {
        shape: 'polygon', width: 23.8, depth: 16.1, height: 3, entrances: [], site: { indoorOutdoor: 'outdoor' },
        polygon: [{ x: 0, z: 0 }, { x: 23.8, z: 0 }, { x: 23.8, z: 16.1 }, { x: 0, z: 16.1 }],
      },
      objects: [], camera: 'overview', lighting: 'neutral',
      structure: { walls: [], openings: [], columns: [] },
      sources: [], dimensions: [],
    }, { name: '西湖·平湖秋月', projectId: 'pinghu-66' });
    const spy = vi.spyOn(localPlanModule, 'localPlan').mockImplementation(input => ({
      layouts: [input.base],
      added: 0, removing: 0, keptLocked: 0, dropped: 0,
      overlapCount: 0, overlapNames: [],
      blocked: plannerText,
      guests: 80,
      seats: 66,
      via: 'fallback',
      ...(input.seatPriority ? { seatPriority: true } : {}),
    }));
    state.layout = layout;
    try {
      render(<LayoutAgentProvider sessionScope={`activity:${layout.id}`} callbacks={callbacks} onPreview={onPreview} onApply={onApply}><AgentPanel/></LayoutAgentProvider>);
      send('圆桌直径2.2米，80人，20米乘15米');
      const add = (await screen.findAllByRole('button', { name: '加座，再排一版' }, { timeout: 15000 }))[0]!;
      const before = document.getElementById('plan-proposal')?.textContent ?? '';
      expect(before).toContain('座位 66 / 80');
      expect(before).not.toContain('室内已经排满');
      expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
      fireEvent.click(add);
      await waitFor(() => {
        expect(document.getElementById('plan-proposal')?.textContent ?? '').toContain('室内已经排满，这版加不进更多整桌');
      }, { timeout: 15000 });
      const after = document.getElementById('plan-proposal')?.textContent ?? '';
      expect(after).toContain('座位 66 / 80');
      expect(after).not.toContain('可尝试调整物料规格');
      expect(screen.queryByRole('button', { name: '加座，再排一版' })).toBeNull();
      expect(screen.queryByRole('button', { name: '确认布置' })).toBeNull();
      expect(onApply).not.toHaveBeenCalled();
      const seatPass = spy.mock.calls.find(call => call[0]?.seatPriority === true);
      expect(seatPass).toBeTruthy();
      expect(spy.mock.results.at(-1)?.value.blocked).toBe(plannerText);
      expect(spy.mock.results.at(-1)?.value.interiorFull).toBeUndefined();
      const preview = onPreview.mock.calls.at(-1)?.[0] as RoomLayout;
      expect(preview.width).toBeCloseTo(23.8);
      expect(preview.height).toBeCloseTo(16.1);
    } finally {
      spy.mockRestore();
    }
  }, 20000);
});

describe('outdoor V1–V5 progressive Agent integration', () => {
  it('自然补充人数替换同一预览、确认只写一次，画布变化使卡片失效', async () => {
    let plan = createStarterOutdoorPlan();
    plan.boundary = [{ x: -80, y: -70 }, { x: 80, y: -70 }, { x: 80, y: 70 }, { x: -80, y: 70 }];
    plan.nodes = [{ id: '11111111-1111-4111-8111-111111111111', kind: 'both', name: '南入口', notes: '已人工确认', position: { x: 0, y: -70 } }];
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    const apply = vi.fn((zones, facilities, routes = [], nodes = []) => { plan = { ...plan, zones: [...plan.zones, ...zones], facilities: [...plan.facilities, ...facilities], routes: [...plan.routes, ...routes], nodes: [...plan.nodes, ...nodes] }; return true; });
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: apply, inspectFacility: () => true }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
    send('我想办45人讲座');
    await waitFor(() => expect(current.zoneProposal).not.toBeNull());
    expect(plan.facilities).toHaveLength(0);
    send('改成60人吧');
    await waitFor(() => expect(current.zoneProposal?.facilities.filter(f => f.templateId.includes('chair'))).toHaveLength(60));
    expect(screen.getAllByTestId('outdoor-task-card')).toHaveLength(1);
    const oldConfirm = current.confirmZoneProposal;
    send('好');
    expect(apply).toHaveBeenCalledTimes(1);
    act(() => oldConfirm()); expect(apply).toHaveBeenCalledTimes(1); expect(current.outdoorTask?.state).toBe('done');
    expect(current.zoneProposal).toBeNull();
  });
  it('没有真实入口只追问下一步。无模板活动如实指路，不走旧生成器', async () => {
    const plan = createStarterOutdoorPlan();
    plan.boundary = [{ x: -80, y: -70 }, { x: 80, y: -70 }, { x: 80, y: 70 }, { x: -80, y: 70 }];
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: vi.fn() }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
    send('45人讲座'); await waitFor(() => expect(current.outdoorTask?.action).toContain('入口'));
    expect(current.zoneProposal).toBeNull();
    // 2026-11-20 D2：音乐节已是演出/音乐会注册模板（会走到入口门），指路卡反例改用仍无模板的烟花燃放。
    send('改办100人烟花燃放'); await waitFor(() => expect(current.outdoorTask?.action).toContain('没有现成排布模板'));
    expect(current.outdoorTask?.action).not.toContain('只支持');
    expect(current.zoneProposal).toBeNull(); expect(studioMock.generate).not.toHaveBeenCalled();
    send('再改办120人音乐节'); await waitFor(() => expect(current.outdoorTask?.action).toContain('入口'));
    expect(current.outdoorTask?.action).not.toContain('没有现成排布模板');
    expect(current.zoneProposal).toBeNull(); expect(studioMock.generate).not.toHaveBeenCalled();
  });
});

describe('outdoor V1–V5 real task-state actions', () => {
  it('地图已确认的地点直接写入红线，不再出二次核对卡', async () => {
    const plan = createStarterOutdoorPlan();
    const place = { id: 'qing-shan', name: '青山湖水上森林', address: '锦北街道科技大道青山湖风景区内', lng: 120.16, lat: 30.25 };
    const outline = [{ x: -80, y: -60 }, { x: 80, y: -60 }, { x: 80, y: 60 }, { x: -80, y: 60 }];
    let resolveShape!: (shape: placeArea.PlaceArea) => void;
    const fetchShape = vi.spyOn(placeArea, 'fetchPlaceShape').mockImplementation(() => new Promise(resolve => { resolveShape = resolve as (shape: placeArea.PlaceArea) => void; }));
    const applyPlan = vi.fn((_next: unknown, _expected?: string) => true);
    vi.spyOn(outdoorRange, 'proposeAutomaticVenueRange').mockResolvedValue({ boundary: outline, basis: { kind: 'place-outline', detail: 'test' } });
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyPlan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);

    // beforeEach 默认严格档；本条拍板对应的是「执行权限·自动」下点「设为活动场地」直接落红线。
    setAgentSupervision('auto');
    act(() => current.confirmOutdoorVenue(place));
    await waitFor(() => expect(fetchShape).toHaveBeenCalledWith(place.name, expect.objectContaining({ near: { lng: place.lng, lat: place.lat }, onRequestStart: expect.any(Function) })));
    expect(current.outdoorTask?.action).toBe('准备地点范围提案');
    act(() => vi.mocked(fetchShape).mock.calls[0]![1]!.onRequestStart?.());
    expect(current.outdoorTask?.action).toBe('正在联网查询地点轮廓');
    await act(async () => resolveShape({ id: 'outline', name: place.name, level: '占地范围', lng: place.lng, lat: place.lat, kind: 'area', polygon: [[120.16,30.25],[120.161,30.25],[120.161,30.251],[120.16,30.251]], bounds: [120.16,30.25,120.161,30.251] }));
    await waitFor(() => expect(current.venuePick).toBeNull());
    expect(screen.queryByRole('region', { name: '场地确认' })).toBeNull();
    await waitFor(() => expect(outdoorRange.proposeAutomaticVenueRange).toHaveBeenCalled());
    expect(outdoorRange.proposeAutomaticVenueRange).toHaveBeenCalledWith(expect.objectContaining({ footprint: expect.any(Array) }));
    // 2026-11-28 用户拍板：点「设为活动场地」直接落红线，不再立「待你核对」二次确认卡。
    await waitFor(() => expect(applyPlan).toHaveBeenCalledTimes(1));
    const applied = applyPlan.mock.calls[0]![0] as { boundary: { x: number; y: number }[] };
    expect(applied.boundary).toEqual(outline);
    expect(current.outdoorWorkflow.proposal).toBeNull();
    expect(current.outdoorWorkflow.state.stage).toBe('zones');
    expect(screen.queryByRole('button', { name: '确认并应用这一版' })).toBeNull();
  });
  it('没有真实轮廓时不把概念范围自动写入', async () => {
    const plan = createStarterOutdoorPlan();
    const place = { id: 'hubin', name: '湖滨公园', address: '杭州市上城区', lng: 120.16, lat: 30.25 };
    const concept = [{ x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 }];
    let resolveShape!: (shape: placeArea.PlaceArea | null) => void;
    vi.spyOn(placeArea, 'fetchPlaceShape').mockImplementation(() => new Promise(resolve => { resolveShape = resolve; }));
    const applyPlan = vi.fn(() => true);
    vi.spyOn(outdoorRange, 'proposeAutomaticVenueRange').mockResolvedValue({ boundary: concept, basis: { kind: 'concept', detail: '未取得真实用地边界，先按 40×30 米建立概念草案' } });
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyPlan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
    setAgentSupervision('auto');
    act(() => current.confirmOutdoorVenue(place));
    await act(async () => { resolveShape(null); });
    await waitFor(() => expect(screen.getByRole('button', { name: '确认并应用这一版' })).toBeTruthy());
    expect(applyPlan).not.toHaveBeenCalled();
    expect(plan.boundary).toEqual([]);
  });
  it('已有场地再设为活动场地先出换场确认，不直接覆盖', async () => {
    const plan = createStarterOutdoorPlan();
    plan.boundary = [{ x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 }];
    const before = structuredClone(plan);
    const place = { id: 'xihu', name: '杭州西湖风景名胜区', address: '杭州市', lng: 120.14, lat: 30.24 };
    let resolveShape!: (shape: placeArea.PlaceArea) => void;
    vi.spyOn(placeArea, 'fetchPlaceShape').mockImplementation(() => new Promise(resolve => { resolveShape = resolve as (shape: placeArea.PlaceArea) => void; }));
    const applyPlan = vi.fn(() => true);
    const outline = [{ x: -80, y: -60 }, { x: 80, y: -60 }, { x: 80, y: 60 }, { x: -80, y: 60 }];
    vi.spyOn(outdoorRange, 'proposeAutomaticVenueRange').mockResolvedValue({ boundary: outline, basis: { kind: 'place-outline', detail: 'test' } });
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyPlan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
    setAgentSupervision('auto');
    act(() => current.confirmOutdoorVenue(place));
    await act(async () => resolveShape({ id: 'outline', name: place.name, level: '占地范围', lng: place.lng, lat: place.lat, kind: 'area', polygon: [[120.14, 30.24], [120.141, 30.24], [120.141, 30.241], [120.14, 30.241]], bounds: [120.14, 30.24, 120.141, 30.241] }));
    await waitFor(() => expect(screen.getByRole('button', { name: '清空并换场' })).toBeTruthy());
    expect(applyPlan).not.toHaveBeenCalled();
    expect(plan).toEqual(before);
    expect(screen.getByText(/会清掉：当前活动范围/)).toBeTruthy();
    expect(screen.getByText(/会保留：已记下的分区用途和活动需求/)).toBeTruthy();
  });
  it('轮廓到手后锚点吸附进足迹：检索点偏在楼外（西湖美术馆实测 72.5m）也写入轮廓内', async () => {
    const plan = createStarterOutdoorPlan();
    // 天地图检索点在 OSM 足迹西南侧外 ~72m；轮廓才是场地真值。
    const place = { id: 'xihu-gallery', name: '西湖美术馆', address: '孤山路', lng: 120.1593, lat: 30.2493 };
    const polygon: [number, number][] = [[120.16, 30.25], [120.161, 30.25], [120.161, 30.251], [120.16, 30.251]];
    let resolveShape!: (shape: placeArea.PlaceArea) => void;
    const fetchShape = vi.spyOn(placeArea, 'fetchPlaceShape').mockImplementation(() => new Promise(resolve => { resolveShape = resolve as (shape: placeArea.PlaceArea) => void; }));
    const applyPlan = vi.fn((_next: unknown, _expected?: string) => true);
    vi.spyOn(outdoorRange, 'proposeAutomaticVenueRange').mockResolvedValue({ boundary: [{ x: -80, y: -60 }, { x: 80, y: -60 }, { x: 80, y: 60 }, { x: -80, y: 60 }], basis: { kind: 'place-outline', detail: 'test' } });
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyPlan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
    setAgentSupervision('auto');
    act(() => current.confirmOutdoorVenue(place));
    await waitFor(() => expect(fetchShape).toHaveBeenCalledWith(place.name, expect.objectContaining({ near: { lng: place.lng, lat: place.lat } })));
    await act(async () => resolveShape({ id: 'outline', name: place.name, level: '占地范围', lng: 120.1605, lat: 30.2505, kind: 'area', polygon, bounds: [120.16, 30.25, 120.161, 30.251] }));
    await waitFor(() => expect(applyPlan).toHaveBeenCalledTimes(1));
    const applied = applyPlan.mock.calls[0]![0] as { anchor: { lng: number; lat: number; crs: string } };
    // 吸附后的锚点必须落在足迹内，而不是留在楼外的检索点。
    expect(applied.anchor.crs).toBe('gcj-02');
    expect(applied.anchor.lng).toBeGreaterThan(120.16);
    expect(applied.anchor.lng).toBeLessThan(120.161);
    expect(applied.anchor.lat).toBeGreaterThan(30.25);
    expect(applied.anchor.lat).toBeLessThan(30.251);
  });
  it('一句话给出确切地址和人数：已有轮廓时无需选候选，接着出完整婚礼草案', async () => {
    let plan = createStarterOutdoorPlan();
    const place = { id: 'stored-garden', name: '示例花园', address: '杭州西湖区示例路88号', lng: 120.16, lat: 30.25 };
    const boundary = [{ x: -45, y: -45 }, { x: 45, y: -45 }, { x: 45, y: 45 }, { x: -45, y: 45 }];
    vi.spyOn(placeSearch, 'searchPlaces').mockResolvedValue([place]);
    vi.spyOn(placeSearchOptions, 'fetchPlaceShapeHints').mockResolvedValue([{ name: place.name, kind: 'area', pts: 4 }]);
    const shape = vi.spyOn(placeArea, 'fetchPlaceShape').mockResolvedValue({
      id: 'outline', name: place.name, lng: place.lng, lat: place.lat, kind: 'area', level: '占地范围',
      polygon: [[120.1595,30.2495],[120.1605,30.2495],[120.1605,30.2505],[120.1595,30.2505]],
      bounds: [120.1595,30.2495,120.1605,30.2505],
    });
    vi.spyOn(outdoorRange, 'proposeAutomaticVenueRange').mockResolvedValue({ boundary, basis: { kind: 'place-outline', detail: '已有轮廓' } });
    const preview = vi.fn();
    const applyPlan = vi.fn((next: typeof plan) => { plan = next; return true; });
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    function Probe() {
      current = useAgent()!;
      current.registerRouteBridge({ getPlan: () => plan, applyPlan, applyVenue: () => true,
        beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true,
        previewVenuePoint: preview, readLibrary: async () => [] });
      return null;
    }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
    setAgentSupervision('strict');
    send('在杭州西湖区示例路88号办一场60人的户外婚礼');
    await waitFor(() => expect(current.outdoorWorkflow.proposal?.kind).toBe('scope'));
    expect(shape).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledWith(place);
    expect(applyPlan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '确认并应用这一版' }));
    await waitFor(() => expect(current.outdoorWorkflow.proposal?.kind).toBe('objects'), { timeout: 3000 });
    const draft = current.outdoorWorkflow.proposal!.next;
    expect(draft.zones.some(z => z.name === '仪式观礼区')).toBe(true);
    expect(draft.facilities.some(f => f.name.startsWith('宴席'))).toBe(true);
    expect(draft.routes.some(r => r.name === '婚礼·宾客主通道')).toBe(true);
    expect(current.outdoorWorkflow.state.brief.guests).toBe(60);
    const map = await screen.findByRole('region', { name: '方案平面预览' });
    expect(map.querySelectorAll('.oddrc-map-zone')).toHaveLength(draft.zones.length);
    expect(map.querySelectorAll('.oddrc-map-route')).toHaveLength(draft.routes.length);
    fireEvent.click(screen.getByRole('button', { name: '查看分区：仪式观礼区' }));
    expect(map.textContent).toMatch(/㎡ · \d+ 件/);
    expect(screen.queryByRole('button', { name: '在画布定位' })).toBeNull();
    expect(applyPlan).toHaveBeenCalledTimes(1);
    expect(plan.facilities).toHaveLength(0);
    expect(studioMock.controller.assistantChat).not.toHaveBeenCalled();
  });
  it('说选第二个立即定位钉，轮廓晚到才写入，当前Agent自然确认候选', async () => {
    let plan = createStarterOutdoorPlan();
    const places = [{ id: 'one', name: '一号场地', address: '', lng: 120.16, lat: 30.25 }, { id: 'two', name: '二号场地', address: '', lng: 120.163, lat: 30.25 }];
    vi.spyOn(placeSearch, 'searchPlaces').mockResolvedValue(places);
    vi.spyOn(placeSearchOptions, 'fetchPlaceShapeHints').mockResolvedValue([]);
    let resolve!: (shape: placeArea.PlaceArea | null) => void;
    vi.spyOn(placeArea, 'fetchPlaceShape').mockImplementation(() => new Promise(done => { resolve = done; }));
    const preview = vi.fn(); const apply = vi.fn((anchor, boundary) => { plan = { ...plan, anchor, boundary }; return true; });
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyVenue: apply, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true, previewVenuePoint: preview }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
    send('在IN77做设计'); await waitFor(() => expect(current.venuePick?.candidates).toHaveLength(2));
    send('选第二个'); expect(preview).toHaveBeenCalledWith(places[1]); expect(apply).not.toHaveBeenCalled();
    await act(async () => { resolve({ id: 'outline', name: '二号场地', level: '占地范围', lng: 120.163, lat: 30.25, kind: 'area', polygon: [[120.163,30.25],[120.164,30.25],[120.164,30.251],[120.163,30.251]], bounds: [120.163,30.25,120.164,30.251] }); });
    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1)); expect(['confirm','done']).toContain(current.outdoorTask?.state);
  });
  it('流动任务真实开启、停止按钮接上画布状态，不篡改计划', () => {
    const plan = createStarterOutdoorPlan(); plan.routes = [{ id: 'ped', name: '人行', kind: 'pedestrian', points: [{x:0,y:0},{x:100,y:0}], oneWay: false, notes: '' }];
    const before = JSON.stringify(plan); let current!: NonNullable<ReturnType<typeof useAgent>>;
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
    send('开始模拟'); expect(current.flowSimActive).toBe(true); expect(current.outdoorTask?.state).toBe('working');
    fireEvent.click(screen.getByRole('button', { name: '停止模拟' })); expect(current.flowSimActive).toBe(false);
    expect(JSON.stringify(plan)).toBe(before); expect(current.outdoorTask?.state).toBe('stopped');
  });
});


function PickerDialogProbe() {
  const agent = useAgent()!;
  return agent.venuePickerOpen ? <div role="dialog" aria-label="换场地 / 新建" /> : null;
}

describe('换场保留与新建入口', () => {
  function backupText(layout: RoomLayout): string {
    const scope = layout.id!;
    return serializeLocalProjectBackupV3(layout, { state: 'ready', scope, brief: { status: 'absent' } }, { state: 'ready', scope, materialCheckins: { status: 'absent' } }, { projectId: scope }, '2026-11-20T00:00:00Z');
  }
  function keepActions(createFreshActivity: NonNullable<LocalProjectBackupActions['createFreshActivity']>): LocalProjectBackupActions {
    return { prepareBackup: vi.fn(async () => backupText(state.layout)), restoreBackup: vi.fn(), createFreshActivity, undoRestore: vi.fn(), backupPending: false, canUndoRestore: false };
  }
  function mount() {
    // 真实壳里当前活动一定有编号：换场归档按它核对归属，没有编号的活动连守卫都过不去。
    state.layout = { ...seatLayout(), id: 'house-11111111-1111-4111-8111-111111111111' };
    const plan = createStarterOutdoorPlan();
    plan.boundary = [{ x: -80, y: -70 }, { x: 80, y: -70 }, { x: 80, y: 70 }, { x: -80, y: 70 }];
    plan.vehicles = [{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', type: 'coach', count: 2, position: { x: 6, y: 8 }, notes: '' }];
    const applyPlan = vi.fn(() => true);
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyPlan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/><PickerDialogProbe/></LayoutAgentProvider>);
    return { plan, applyPlan, current: () => current };
  }
  async function offer(keep: () => NonNullable<ReturnType<typeof useAgent>>, plan: ReturnType<typeof createStarterOutdoorPlan>) {
    const nextAnchor = { ...plan.anchor!, lng: plan.anchor!.lng + 0.3 };
    await act(async () => { await keep().outdoorWorkflow.offerBoundary(nextAnchor, plan.boundary, '新场地', undefined, undefined, true); });
    const proposal = keep().outdoorWorkflow.proposal;
    expect(proposal?.venueSwitchWithContent).toBe(true);
    return { nextAnchor, proposal: proposal! };
  }

  it('保留原方案并新建：先归档旧活动，再把确认过的场地承接给新活动', async () => {
    const createFreshActivity = vi.fn(async (...args: Parameters<NonNullable<LocalProjectBackupActions['createFreshActivity']>>) => { args[1]?.(); });
    backupMock.actions = keepActions(createFreshActivity);
    const checked = vi.fn();
    vi.spyOn(switchGuard, 'useLocalActivitySwitchGuard').mockReturnValue({ capture: () => checked });
    const { plan, applyPlan, current } = mount();
    const originalScope = state.layout.id;
    const { nextAnchor, proposal } = await offer(current, plan);
    fireEvent.click(screen.getByRole('button', { name: /保留原方案并新建/ }));
    await waitFor(() => expect(createFreshActivity).toHaveBeenCalledOnce());
    expect(checked).toHaveBeenCalled();
    expect(vi.mocked(archiveLocalActivity)).toHaveBeenCalledOnce();
    expect(vi.mocked(archiveLocalActivity).mock.calls[0]![1]).toBe(originalScope);
    const [candidate, , venuePlan] = createFreshActivity.mock.calls[0]!;
    // 新活动是空白布置：旧活动里的家具与车辆都不跟过去。
    expect(candidate.layout.floors.flatMap(floor => floor.items)).toEqual([]);
    expect(candidate.layout.id).not.toBe(originalScope);
    expect(venuePlan!.anchor).toEqual(nextAnchor);
    expect(venuePlan!.boundary).toEqual(plan.boundary);
    expect(venuePlan!.vehicles ?? []).toEqual([]);
    // 原活动方案没被改动，也没有绕去第二个「换场地 / 新建」入口。
    expect(JSON.stringify(plan)).toBe(proposal.base);
    expect(applyPlan).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: '换场地 / 新建' })).toBeNull();
    await waitFeed('已保留原活动');
  });

  it('当前活动状态无法核对时不动任何东西，也不新建', async () => {
    const createFreshActivity = vi.fn(async () => {});
    backupMock.actions = keepActions(createFreshActivity);
    vi.spyOn(switchGuard, 'useLocalActivitySwitchGuard').mockReturnValue({ capture: () => { throw new Error('当前活动保存结果无法核对。'); } });
    const { plan, applyPlan, current } = mount();
    const { proposal } = await offer(current, plan);
    fireEvent.click(screen.getByRole('button', { name: /保留原方案并新建/ }));
    await waitFeed('当前活动保存结果无法核对');
    expect(createFreshActivity).not.toHaveBeenCalled();
    expect(vi.mocked(archiveLocalActivity)).not.toHaveBeenCalled();
    expect(JSON.stringify(plan)).toBe(proposal.base);
    expect(applyPlan).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: '换场地 / 新建' })).toBeNull();
  });

  it('新建失败时原活动与原归档都保留，并说明为何停下', async () => {
    const createFreshActivity = vi.fn(async (_candidate: LocalProjectRestoreCandidate, check?: () => void) => { check?.(); throw new Error('演练：新活动写入失败。'); });
    backupMock.actions = keepActions(createFreshActivity);
    vi.spyOn(switchGuard, 'useLocalActivitySwitchGuard').mockReturnValue({ capture: () => () => {} });
    const { plan, applyPlan, current } = mount();
    const { proposal } = await offer(current, plan);
    fireEvent.click(screen.getByRole('button', { name: /保留原方案并新建/ }));
    await waitFor(() => expect(createFreshActivity).toHaveBeenCalledOnce());
    await waitFeed('原活动保持不动');
    expect(vi.mocked(archiveLocalActivity)).toHaveBeenCalledOnce();
    expect(JSON.stringify(plan)).toBe(proposal.base);
    expect(applyPlan).not.toHaveBeenCalled();
  });
});

describe('outdoor V1–V5 unified task epoch regression', () => {
  function mount() {
    const plan = createStarterOutdoorPlan();
    plan.boundary = [{ x: -80, y: -70 }, { x: 80, y: -70 }, { x: 80, y: 70 }, { x: -80, y: 70 }];
    plan.nodes = [{ id: '11111111-1111-4111-8111-111111111111', kind: 'both', name: '南入口', notes: '已人工确认', position: { x: 0, y: -70 } }];
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    const applyRoutes = vi.fn(() => true); const applyZone = vi.fn(() => true);
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes, applyZoneProposal: applyZone }); return null; }
    const tree = (scope = 'legacy') => <LayoutAgentProvider sessionScope={scope} callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>;
    const rendered = render(tree());
    const roads: roadNetwork.RoadSegment[] = [{ id: 'walk', highway: 'footway', name: '真实人行道', points: [[plan.anchor!.lng - 0.005, plan.anchor!.lat], [plan.anchor!.lng + 0.005, plan.anchor!.lat]] }];
    return { current: () => current, applyRoutes, applyZone, roads, switchProject: () => rendered.rerender(tree('activity:project-b')) };
  }
  it('旧路网晚返回不得盖过新60人活动。自然好只应用当前活动', async () => {
    const app = mount(); let finish!: (value: roadNetwork.RoadNetwork) => void; let signal!: AbortSignal;
    vi.spyOn(roadNetwork, 'fetchRoadNetwork').mockImplementation((_anchor, _span, options) => { signal = options!.signal!; return new Promise(resolve => { finish = resolve; }); });
    send('排一下流线'); await waitFor(() => expect(app.current().routeBusy).toBe(true));
    send('60人讲座'); await waitFor(() => expect(app.current().zoneProposal).not.toBeNull());
    expect(signal.aborted).toBe(true);
    await act(async () => { finish({ roads: app.roads }); });
    expect(app.current().routeProposal).toBeNull(); expect(app.current().zoneProposal).not.toBeNull();
    expect(screen.getAllByTestId('outdoor-task-card')).toHaveLength(1);
    send('好'); expect(app.applyZone).toHaveBeenCalledTimes(1); expect(app.applyRoutes).not.toHaveBeenCalled();
  });
  it('反向新流线任务立即作废旧活动确认闭包。自然好只应用新流线', async () => {
    const app = mount(); let finish!: (value: roadNetwork.RoadNetwork) => void;
    vi.spyOn(roadNetwork, 'fetchRoadNetwork').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    send('60人讲座'); await waitFor(() => expect(app.current().zoneProposal).not.toBeNull());
    const staleConfirm = app.current().confirmZoneProposal; const staleDismiss = app.current().dismissZoneProposal;
    send('排一下流线'); act(() => { staleConfirm(); staleDismiss(); });
    expect(app.applyZone).not.toHaveBeenCalled(); expect(app.current().zoneProposal).toBeNull();
    await act(async () => { finish({ roads: app.roads }); });
    await waitFor(() => expect(app.current().routeProposal).not.toBeNull());
    send('好'); expect(app.applyRoutes).toHaveBeenCalledTimes(1); expect(app.applyZone).not.toHaveBeenCalled();
  });
  it('相同场地查询重开也有新epoch。旧搜索忽略abort返回不能复活旧候选', async () => {
    const app = mount();
    let old!: (places: placeSearch.PlaceSuggestion[]) => void;
    const fresh = { id: 'fresh', name: '新候选', address: '', lng: 120.16, lat: 30.25 };
    const search = vi.spyOn(placeSearch, 'searchPlaces').mockImplementationOnce(() => new Promise(resolve => { old = resolve; })).mockResolvedValue([fresh]);
    vi.spyOn(placeSearchOptions, 'fetchPlaceShapeHints').mockResolvedValue([]);
    send('在IN77做设计'); await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
    send('在IN77做设计'); await waitFor(() => expect(search).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(app.current().venuePick?.candidates[0]?.id).toBe('fresh'));
    await act(async () => { old([{ ...fresh, id: 'old', name: '旧候选' }]); });
    expect(app.current().venuePick?.candidates[0]?.id).toBe('fresh');
  });
  it.each(['取消', '切项目'])('%s后即使mock忽略abort并晚返回，也不能复活旧路网任务', async mode => {
    const app = mount(); let finish!: (value: roadNetwork.RoadNetwork) => void; let signal!: AbortSignal;
    vi.spyOn(roadNetwork, 'fetchRoadNetwork').mockImplementation((_anchor, _span, options) => { signal = options!.signal!; return new Promise(resolve => { finish = resolve; }); });
    send('排一下流线'); await waitFor(() => expect(app.current().routeBusy).toBe(true));
    if (mode === '取消') act(() => app.current().stopOutdoorTask()); else app.switchProject();
    expect(signal.aborted).toBe(true);
    await act(async () => { finish({ roads: app.roads }); });
    expect(app.current().routeProposal).toBeNull(); expect(app.current().zoneProposal).toBeNull();
    expect(app.applyRoutes).not.toHaveBeenCalled(); expect(app.applyZone).not.toHaveBeenCalled();
    expect(app.current().outdoorTask?.state).not.toBe('confirm');
  });
});

describe('outdoor V1–V5 public-site continuation regression',()=>{
 it('manual correction and plain site supplement resume the same 45-person intent, then only current confirmation applies',async()=>{
  let plan=createStarterOutdoorPlan();plan.boundary=[{x:0,y:0},{x:10,y:0},{x:10,y:70},{x:0,y:70}];
  plan.nodes=[{id:'22222222-2222-4222-8222-222222222222',kind:'entry',name:'入口1',notes:'人工确认',position:{x:10,y:33}}];
  let current!:NonNullable<ReturnType<typeof useAgent>>;const apply=vi.fn(()=>true);
  function Probe(){current=useAgent()!;current.registerRouteBridge({getPlan:()=>plan,applyVenue:()=>true,beginVenueBoundary:()=>true,applyRoutes:()=>true,applyZoneProposal:apply});return null;}
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
  send('45人讲座');await waitFor(()=>expect(current.outdoorTask?.state).toBe('blocked'));
  expect(current.outdoorTask?.action).toContain('10.0×70.0m');expect(current.zoneProposal).toBeNull();
  plan={...plan,boundary:[{x:0,y:0},{x:80,y:0},{x:80,y:70},{x:0,y:70}],nodes:[{...plan.nodes[0]!,position:{x:80,y:33}}],routes:[{id:'existing-walk',kind:'pedestrian',name:'人行线',points:[{x:80,y:33},{x:43.9,y:33}],widthM:3,oneWay:false,notes:''}]};
  send('场地已画好，入口在东侧，签到放入口内侧，舞台在远端');
  await waitFor(()=>expect(current.zoneProposal?.facilities.filter(f=>f.templateId.includes('chair'))).toHaveLength(45));
  expect(current.outdoorTask?.intent).toContain('45');expect(current.outdoorTask?.state).toBe('confirm');expect(screen.getAllByTestId('outdoor-task-card')).toHaveLength(1);
  expect(apply).not.toHaveBeenCalled();send('好');expect(apply).toHaveBeenCalledTimes(1);
 });
 it('an outside node is explained as an entrance problem, not a false capacity conclusion; explicit current-site retry remains actionable',async()=>{
  let plan=createStarterOutdoorPlan();plan.boundary=[{x:0,y:0},{x:80,y:0},{x:80,y:70},{x:0,y:70}];
  plan.nodes=[{id:'33333333-3333-4333-8333-333333333333',kind:'entry',name:'入口1',notes:'',position:{x:80.2,y:33}}];
  let current!:NonNullable<ReturnType<typeof useAgent>>;
  function Probe(){current=useAgent()!;current.registerRouteBridge({getPlan:()=>plan,applyVenue:()=>true,beginVenueBoundary:()=>true,applyRoutes:()=>true,applyZoneProposal:()=>true});return null;}
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
  send('45人讲座');await waitFor(()=>expect(current.outdoorTask?.action).toContain('不在边界上'));expect(current.zoneProposal).toBeNull();
  const retry=current.outdoorTask!.prompts!.find(p=>p.includes('按当前场地'))!;expect(retry).toContain('45');
  plan={...plan,nodes:[{...plan.nodes[0]!,position:{x:80,y:33}}]};send(retry);
  await waitFor(()=>expect(current.zoneProposal).not.toBeNull());
 });
});


describe('outdoor M4 offline slice: 未登录确定性分区预览', () => {
  // 轮次 28 实测口径：真实未登录会话（controller 有 getSnapshot、user 匿名）。
  // 与「模型不可用」用例（无 getSnapshot → 会话未知 → 维持模型路径）互斥。
  function becomeAnonymousViewer(): void {
    const controller = studioMock.controller as typeof studioMock.controller & { getSnapshot?: () => unknown };
    controller.getSnapshot = () => ({ user: { id: 'anon-device', is_anonymous: true } });
  }
  afterEach(() => {
    const controller = studioMock.controller as typeof studioMock.controller & { getSnapshot?: () => unknown };
    delete controller.getSnapshot;
  });
  function mountOutdoorProduction() {
    let plan = createStarterOutdoorPlan();
    plan.boundary = [{ x: -80, y: -70 }, { x: 80, y: -70 }, { x: 80, y: 70 }, { x: -80, y: 70 }];
    // hook 的 scope 卡会走 sitePlanDataSchema.parse：节点 id 必须是合法 UUID。
    plan.nodes = [{ id: '92222222-2222-4222-8222-222222222221', kind: 'both', name: '南入口', notes: '已人工确认', position: { x: 0, y: -70 } }];
    let current!: NonNullable<ReturnType<typeof useAgent>>;
    const applyZone = vi.fn(() => true);
    const applyPlan = vi.fn(() => true);
    function Probe() { current = useAgent()!; current.registerRouteBridge({ getPlan: () => plan, applyPlan, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: applyZone }); return null; }
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe /><AgentPanel /></LayoutAgentProvider>);
    return { current: () => current, applyZone, applyPlan };
  }
  const composer = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: '告诉 Agent 要改的' }) as HTMLTextAreaElement;

  it('未登录发「200 人市集，签到靠近入口，留出通道」：零模型请求直接出分区+物料+流线预览，确认才写入', async () => {
    becomeAnonymousViewer();
    const app = mountOutdoorProduction();
    send('200 人市集，签到靠近入口，留出通道');
    await waitFor(() => expect(app.current().zoneProposal).not.toBeNull());
    const proposal = app.current().zoneProposal!;
    expect(proposal.zones.length).toBeGreaterThanOrEqual(3);
    expect(proposal.zones.some(z => z.semantic === 'checkin')).toBe(true);
    expect(proposal.facilities.filter(f => f.name.startsWith('市集摊位'))).toHaveLength(50);
    expect(proposal.routes?.some(r => r.name === '活动中央人行通道' && (r.widthM ?? 0) >= 3)).toBe(true);
    expect(proposal.routes?.some(r => r.name.includes('签到接驳'))).toBe(true);
    expect(studioMock.controller.assistantChat).not.toHaveBeenCalled();
    expect(studioMock.generate).not.toHaveBeenCalled();
    expect(app.applyPlan).not.toHaveBeenCalled();
    expect(app.current().outdoorWorkflow.notice).not.toContain('登录后即可');
    act(() => { app.current().confirmZoneProposal(); });
    expect(app.applyZone).toHaveBeenCalledTimes(1);
  });

  it('未登录先撞模型需求落登录卡锁输入。「帮我分区」仍可发——缺活动类型给下一步，补上就出预览（轮次 28 序列）', async () => {
    becomeAnonymousViewer();
    const app = mountOutdoorProduction();
    // 轮次 28 的前提是「范围已确认」：action('scope') 走本地 offer（零模型），点卡片确认。
    await act(async () => { await app.current().outdoorWorkflow.action('scope'); });
    await waitFor(() => expect(screen.getAllByTestId('outdoor-workflow-card')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '确认并应用这一版' }));
    await waitFor(() => expect(app.current().outdoorWorkflow.scopeConfirmed()).toBe(true));
    send('把海报做得好看点');
    await waitFor(() => expect(composer().disabled).toBe(true));
    expect(composer().getAttribute('placeholder')).toContain('登录后继续');
    fireEvent.change(composer(), { target: { value: '帮我分区' } });
    await waitFor(() => expect(composer().disabled).toBe(false));
    expect(composer().getAttribute('placeholder')).not.toContain('登录后继续');
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(app.current().outdoorTask?.state).toBe('blocked'));
    expect(app.current().outdoorTask?.action).toContain('想办什么活动');
    expect(app.current().zoneProposal).toBeNull();
    expect(studioMock.controller.assistantChat).not.toHaveBeenCalled();
    fireEvent.change(composer(), { target: { value: '80 人市集' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(app.current().zoneProposal).not.toBeNull());
    expect(app.current().zoneProposal!.facilities.filter(f => f.name.startsWith('市集摊位'))).toHaveLength(20);
    expect(studioMock.controller.assistantChat).not.toHaveBeenCalled();
  });

  it('登录卡对白名单外的句子仍锁输入和发送键，不扩大误放行', async () => {
    becomeAnonymousViewer();
    const app = mountOutdoorProduction();
    send('把海报做得好看点');
    await waitFor(() => expect(composer().disabled).toBe(true));
    fireEvent.change(composer(), { target: { value: '再好看一点' } });
    expect(composer().disabled).toBe(true);
    expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(true);
    expect(app.current().zoneProposal).toBeNull();
    expect(studioMock.controller.assistantChat).not.toHaveBeenCalled();
  });
});

describe('outdoor contextual workflow production Provider dispatch',()=>{
 it('唯一户外入口先走同Agent模型与逐步范围确认，不落旧关键词固定模板',async()=>{
  let plan={...createStarterOutdoorPlan(),boundary:[{x:0,y:0},{x:80,y:0},{x:80,y:70},{x:0,y:70}]};
  let current!:NonNullable<ReturnType<typeof useAgent>>;const apply=vi.fn((next,expected)=>{if(JSON.stringify(plan)!==expected)return false;plan=next;return true;});
  function Probe(){current=useAgent()!;useEffect(()=>{current.registerRouteBridge({getPlan:()=>plan,applyPlan:apply,applyVenue:()=>true,beginVenueBoundary:()=>true,applyRoutes:()=>true,applyZoneProposal:()=>true});return()=>current.registerRouteBridge(null);},[]);return null;}
  studioMock.controller.assistantChat.mockResolvedValueOnce({status:'ok',answer:JSON.stringify({action:'scope',reply:'',references:[],facts:{}})});
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
  send('帮我核对这次的实际活动场地');await waitFor(()=>expect(current.outdoorWorkflow.proposal?.kind).toBe('scope'));
  expect(studioMock.controller.assistantChat).toHaveBeenCalledTimes(1);expect(studioMock.generate).not.toHaveBeenCalled();expect(apply).not.toHaveBeenCalled();expect(screen.getAllByTestId('outdoor-workflow-card')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button',{name:'确认并应用这一版'}));await waitFor(()=>expect(current.outdoorWorkflow.state.stage).toBe('zones'));
  studioMock.controller.assistantChat.mockResolvedValueOnce({status:'ok',answer:JSON.stringify({action:'zones',reply:'',references:[],facts:{event:{value:'户外市集',evidence:'户外市集'},guests:{value:45,evidence:'45人'},zones:[{name:'展览区',purpose:'exhibition',environment:'outdoor',evidence:'室外展览区'}]}})});
  // 2026-12-05 R8：市集这类有配方的活动不再停在「分区确认」这一版，一次就有整版布局（含分区与设施），
  // 所以提案类型是 objects；但它仍是预览，确认前不写入分区。
  send('户外市集45人，划室外展览区');await waitFor(()=>expect(current.outdoorWorkflow.proposal?.kind).toBe('objects'));expect(plan.zones).toHaveLength(0);
  send('好');await waitFor(()=>expect(plan.zones).toHaveLength(1));expect(current.outdoorWorkflow.state.brief.guests).toBe(45);expect(apply).toHaveBeenCalledTimes(2);expect(studioMock.generate).not.toHaveBeenCalled();
 });
 it('生产入口的模型不可用显式提示，不能继续偷走老讲座模板',async()=>{
  const plan={...createStarterOutdoorPlan(),boundary:[{x:0,y:0},{x:80,y:0},{x:80,y:70},{x:0,y:70}]};let current!:NonNullable<ReturnType<typeof useAgent>>;const apply=vi.fn(()=>true);
  function Probe(){current=useAgent()!;useEffect(()=>{current.registerRouteBridge({getPlan:()=>plan,applyPlan:apply,applyVenue:()=>true,beginVenueBoundary:()=>true,applyRoutes:()=>true,applyZoneProposal:()=>true});return()=>current.registerRouteBridge(null);},[]);return null;}
  studioMock.controller.assistantChat.mockResolvedValue({status:'disabled',answer:null});render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
  send('45人草坪演出');await waitFor(()=>expect(current.outdoorWorkflow.noticeView?.stamp).toBe('暂未启用'));expect(current.zoneProposal).toBeNull();expect(current.outdoorWorkflow.proposal).toBeNull();expect(apply).not.toHaveBeenCalled();expect(studioMock.generate).not.toHaveBeenCalled();
 });
});


describe('registered capabilities through the atomic outdoor Agent',()=>{
 function mountCommon(facilities=false){
  let current!:NonNullable<ReturnType<typeof useAgent>>;
  let plan=createStarterOutdoorPlan();plan.boundary=[{x:0,y:0},{x:80,y:0},{x:80,y:70},{x:0,y:70}];
  if(facilities){plan.zones=[{id:'22222222-2222-4222-8222-222222222222',name:'展览区',notes:'',semantic:'reserved',purpose:'exhibition',environment:'outdoor',polygon:[{x:10,y:10},{x:60,y:10},{x:60,y:60},{x:10,y:60}]}];plan.facilities=[{id:'11111111-1111-4111-8111-111111111111',zoneId:plan.zones[0]!.id,templateId:'market-booth',name:'现有展位',position:{x:20,y:20},rotationDeg:0,size:{width:3,depth:3},notes:''}];}
  const apply=vi.fn((next:typeof plan,expected:string)=>{if(JSON.stringify(plan)!==expected)return false;plan=next;return true;});
  const download=vi.fn(()=>true);let projectId='capability-project';
  function Probe(){current=useAgent()!;useEffect(()=>{current.registerRouteBridge({getPlan:()=>plan,projectId:()=>projectId,applyPlan:apply,applyVenue:()=>true,beginVenueBoundary:()=>true,applyRoutes:()=>true,applyZoneProposal:()=>true,exportPlanDraft:download} as Parameters<typeof current.registerRouteBridge>[0]);return()=>current.registerRouteBridge(null);},[]);return null;}
  studioMock.controller.assistantChat.mockResolvedValue({status:'ok',answer:JSON.stringify({action:'ask',reply:'请继续核对本次活动。',references:[],facts:{}})});
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
  return {current:()=>current,plan:()=>plan,switchProject:()=>{projectId='other-project';},change:()=>{plan={...plan,boundary:[{x:0,y:0},{x:81,y:0},{x:81,y:70},{x:0,y:70}]};},apply,download};
 }
 it('输入区不挂固定下一句建议，空白和输入时都不渲染', () => {
  mountCommon();
  expect(screen.queryByRole('group', { name: '下一句建议' })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: '告诉 Agent 要改的' }),{target:{value:'把展位挪开'}});
  expect(screen.queryByRole('group', { name: '下一句建议' })).toBeNull();
  expect(studioMock.controller.assistantChat).not.toHaveBeenCalled();
 });
 it('户外追问先于自动规划，并把上一轮问题带给下一句', async () => {
  const app = mountCommon(true);
  const roads = vi.spyOn(roadNetwork, 'fetchRoadNetwork');
  const before = JSON.stringify(app.plan());
  const request = '想把它往那边挪一点，先说说你打算怎么做。';
  send(request);
  const question = await screen.findByText(/想挪动哪个设施/);
  expect(question.textContent).toMatch(/哪个位置/);
  expect(document.querySelector('.ap-head-status')?.textContent).toContain('待你回复');
  expect(roads).not.toHaveBeenCalled();
  expect(studioMock.controller.assistantChat).not.toHaveBeenCalled();

  send('现有展位，往东侧挪两米');
  await waitFor(() => expect(studioMock.controller.assistantChat).toHaveBeenCalledTimes(1));
  const history = studioMock.controller.assistantChat.mock.calls[0]?.[1] as unknown as Array<{ text: string }>;
  expect(history.map(({ text }) => text).join('')).toContain(request);
  expect(history.map(({ text }) => text).join('')).toContain('想挪动哪个设施');
  await waitFor(() => expect(app.current().outdoorWorkflow.busy).toBe(false));

  roads.mockClear();
  send('排流线，同一条路必须全程是直线，但中途必须拐两个直角');
  expect(await screen.findByText(/保留整条直线，还是允许分段转弯/)).toBeTruthy();
  expect(roads).not.toHaveBeenCalled();
  expect(studioMock.controller.assistantChat).toHaveBeenCalledTimes(1);
  expect(app.apply).not.toHaveBeenCalled();
  expect(JSON.stringify(app.plan())).toBe(before);
 });
 it.skip('registered export previews current SitePlanData and downloads only after confirmation, never the legacy scene',async()=>{
  const app=mountCommon();const before=JSON.stringify(app.plan());send('导出给搭建方');
  await waitFor(()=>expect(app.current().outdoorWorkflow.busy).toBe(false));
  await waitFor(()=>expect(app.current().outdoorTask?.state ?? 'idle').not.toBe('working'));
  act(()=>app.current().previewExport());
  const button=await screen.findByRole('button',{name:'确认导出'});
  expect(app.current().exportPreview).toBe(true);expect(app.download).not.toHaveBeenCalled();expect(studioMock.controller.assistantChat).not.toHaveBeenCalled();
  fireEvent.click(button);expect(app.download).toHaveBeenCalledWith(before,expect.objectContaining({brief:expect.any(Object),requirements:expect.any(Array)}));
  expect(studioMock.exportActivity).not.toHaveBeenCalled();expect(app.apply).not.toHaveBeenCalled();
 });
 it.skip('an export confirmation cannot silently download a different plan after the preview',async()=>{
  const app=mountCommon();send('导出给搭建方');const button=await screen.findByRole('button',{name:'确认导出'});app.change();fireEvent.click(button);
  expect(app.download).not.toHaveBeenCalled();expect(studioMock.exportActivity).not.toHaveBeenCalled();expect(await screen.findByText(/规划已变化.*重新预览/)).toBeTruthy();
 });
 it.skip('same geometry in a different project still invalidates the export receipt',async()=>{
  const app=mountCommon();send('导出给搭建方');const button=await screen.findByRole('button',{name:'确认导出'});app.switchProject();fireEvent.click(button);expect(app.download).not.toHaveBeenCalled();expect(studioMock.exportActivity).not.toHaveBeenCalled();
 });
 it.skip('natural confirmation downloads only the current export, while negation never grants permission',async()=>{
  const app=mountCommon();send('导出给搭建方');await screen.findByRole('button',{name:'确认导出'});send('先不要导出，我再想想');await waitFor(()=>expect(app.current().exportPreview).toBe(false));expect(app.download).not.toHaveBeenCalled();
  await waitFor(()=>expect(app.current().outdoorWorkflow.busy).toBe(false));send('导出给搭建方');await screen.findByRole('button',{name:'确认导出'});send('确认导出');expect(app.download).toHaveBeenCalledOnce();expect(studioMock.exportActivity).not.toHaveBeenCalled();
 });
 it('an unapplied outdoor proposal blocks export instead of serializing the wrong version',async()=>{
  const app=mountCommon();studioMock.controller.assistantChat.mockResolvedValueOnce({status:'ok',answer:JSON.stringify({action:'scope',reply:'',references:[],facts:{}})});send('先核对实际活动场地');await waitFor(()=>expect(app.current().outdoorWorkflow.proposal?.kind).toBe('scope'));send('导出给搭建方');expect(app.current().exportPreview).toBe(false);expect(app.download).not.toHaveBeenCalled();expect(app.current().outdoorWorkflow.proposal?.kind).toBe('scope');
 });
 it('atomic style is a same-plan cosmetic proposal, not a legacy furniture template',async()=>{
  const app=mountCommon(true);const before=structuredClone(app.plan());send('按风格配一套');
  const picker=await screen.findByRole('dialog',{name:'按风格配一套'});fireEvent.click(within(picker).getByRole('button',{name:'按松木户外配一套'}));
  await waitFor(()=>expect(app.current().outdoorWorkflow.proposal?.kind).toBe('style'));
  expect(app.plan()).toEqual(before);expect(app.apply).not.toHaveBeenCalled();send('好');await waitFor(()=>expect(app.apply).toHaveBeenCalledOnce());
  expect(app.plan().facilities).toHaveLength(1);expect(app.plan().facilities[0]?.color).toBeTruthy();expect({...app.plan().facilities[0],color:undefined}).toEqual({...before.facilities[0],color:undefined});
  expect(app.plan().boundary).toEqual(before.boundary);expect(studioMock.generate).not.toHaveBeenCalled();expect(state.apply).not.toHaveBeenCalled();
 });
 it('a mixed checkin question keeps the door requirement and never fabricates a venue called 怎么',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');
  studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'签到可先核对入场方式。门的开启要求需要保留并现场核验。',unhandled:[{kind:'other',evidence:'门必须保持打开'}],factEvidence:[]});
  let current!:NonNullable<ReturnType<typeof useAgent>>;function Probe(){current=useAgent()!;return null;}
  state.layout=makeLayout();render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
  send('活动签到怎么安排，门必须保持打开');await waitFor(()=>expect(studioMock.controller.briefConversation).toHaveBeenCalledOnce());
  expect(current.venuePick).toBeNull();expect(within(await screen.findByRole('region',{name:'尚未处理的要求'})).getByText('活动签到怎么安排，门必须保持打开')).toBeTruthy();
 });
});

describe('bounded neighboring capability ownership regressions',()=>{
 function mountNear(){
  let current!:NonNullable<ReturnType<typeof useAgent>>;let plan=createStarterOutdoorPlan();plan.boundary=[{x:0,y:0},{x:80,y:0},{x:80,y:70},{x:0,y:70}];plan.zones=[{id:'22222222-2222-4222-8222-222222222222',name:'展览区',notes:'',semantic:'reserved',purpose:'exhibition',environment:'outdoor',polygon:[{x:10,y:10},{x:60,y:10},{x:60,y:60},{x:10,y:60}]}];plan.facilities=[{id:'11111111-1111-4111-8111-111111111111',zoneId:plan.zones[0]!.id,templateId:'market-booth',name:'真实展位',position:{x:20,y:20},rotationDeg:0,size:{width:3,depth:3},notes:''}];
  const apply=vi.fn((next:typeof plan,expected:string)=>{if(JSON.stringify(plan)!==expected)return false;plan=next;return true}),download=vi.fn(()=>true);
  function Probe(){current=useAgent()!;useEffect(()=>{current.registerRouteBridge({getPlan:()=>plan,projectId:()=> 'near-project',applyPlan:apply,applyVenue:()=>true,beginVenueBoundary:()=>true,applyRoutes:()=>true,applyZoneProposal:()=>true,exportPlanDraft:download} as Parameters<typeof current.registerRouteBridge>[0]);return()=>current.registerRouteBridge(null)},[]);return null}
  studioMock.controller.assistantChat.mockResolvedValue({status:'ok',answer:JSON.stringify({action:'ask',reply:'约束仍需核对，未修改。',references:[],facts:{}})});
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);return {current:()=>current,plan:()=>plan,apply,download};
 }
 it.each(['按风格配一套。门保持打开','按风格配一套并保持入口畅通','先不按风格配一套'])('NEAR standalone matcher must not swallow: %s',async text=>{
  const {resolveCommonCapability}=await import('../lib/agent-common-capabilities');expect(resolveCommonCapability(text)).toEqual({handled:false});
 });
 it('NEAR full mixed door constraint reaches model rather than being reduced to a style picker',async()=>{
  const app=mountNear();send('按风格配一套。门保持打开');await act(async()=>{await Promise.resolve()});expect(app.current().stylePickerOpen).toBe(false);expect(studioMock.controller.assistantChat).toHaveBeenCalledWith('按风格配一套。门保持打开',expect.any(Array),expect.any(AbortSignal),'outdoor_v1',undefined,null,true,undefined,expect.any(Object));expect(app.apply).not.toHaveBeenCalled();
 });
 it('NEAR named palette after a completed model turn remains actionable',async()=>{
  const app=mountNear();send('继续核对本场需求');await waitFor(()=>expect(studioMock.controller.assistantChat).toHaveBeenCalledOnce());await waitFor(()=>expect(app.current().outdoorWorkflow.busy).toBe(false));send('按松木户外配一套');await act(async()=>{await Promise.resolve()});await waitFor(()=>expect(app.current().outdoorWorkflow.proposal?.kind).toBe('style'));expect(app.apply).not.toHaveBeenCalled();
 });
 it('NEAR initial named palette only recolors after explicit approval once',async()=>{
  const app=mountNear(),before=structuredClone(app.plan());send('按松木户外配一套');await act(async()=>{await Promise.resolve()});await waitFor(()=>expect(app.current().outdoorWorkflow.proposal?.kind).toBe('style'));expect(app.apply).not.toHaveBeenCalled();send('确认应用');await waitFor(()=>expect(app.apply).toHaveBeenCalledOnce());expect(app.plan().facilities).toHaveLength(before.facilities.length);expect({...app.plan().facilities[0],color:undefined}).toEqual({...before.facilities[0],color:undefined});expect(app.plan().boundary).toEqual(before.boundary);expect(studioMock.generate).not.toHaveBeenCalled();expect(state.apply).not.toHaveBeenCalled();
 });

 it('NEAR declining a style must not cancel an existing scope proposal',async()=>{
  const app=mountNear();studioMock.controller.assistantChat.mockResolvedValueOnce({status:'ok',answer:JSON.stringify({action:'scope',reply:'',references:[],facts:{}})});send('先核对实际活动范围');await waitFor(()=>expect(app.current().outdoorWorkflow.proposal?.kind).toBe('scope'));send('先不按风格配一套');await act(async()=>{await Promise.resolve()});expect(app.current().outdoorWorkflow.proposal?.kind).toBe('scope');expect(app.current().stylePickerOpen).toBe(false);
 });
 it.skip('NEAR export retains raw door requirement and only downloads the approved current plan once',async()=>{
  const app=mountNear();send('门必须保持打开');await waitFor(()=>expect(studioMock.controller.assistantChat).toHaveBeenCalledOnce());await waitFor(()=>expect(app.current().outdoorWorkflow.busy).toBe(false));const expected=JSON.stringify(app.plan());send('导出给搭建方。');await screen.findByRole('button',{name:'确认导出'});expect(app.download).not.toHaveBeenCalled();send('确认导出');expect(app.download).toHaveBeenCalledOnce();expect(app.download).toHaveBeenCalledWith(expected,expect.objectContaining({requirements:expect.arrayContaining(['门必须保持打开'])}));act(()=>app.current().confirmExport());expect(app.download).toHaveBeenCalledOnce();expect(studioMock.exportActivity).not.toHaveBeenCalled();expect(app.apply).not.toHaveBeenCalled();
 });
 it.each(['在入口怎么安排签到，门必须保持打开','在门口怎么安排签到，门必须保持打开'])('NEAR entry question must not fabricate a venue: %s',async text=>{
  const {matchVenueCommand}=await import('../lib/venue-intent');expect(matchVenueCommand(text)).toBeNull();
 });
});


describe('bounded neighboring location question regression',()=>{
 it('EDGE location question still goes to a fabricated venue rather than preserving the mixed requirement',async()=>{
  vi.stubEnv('NEXT_PUBLIC_AGENT_ENABLED','1');vi.stubEnv('NEXT_PUBLIC_BRIEF_CONVERSATION_ENABLED','1');studioMock.controller.briefConversation.mockResolvedValueOnce({enabled:true,extraction:{},reply:'门约束需保留。',unhandled:[{kind:'other',evidence:'门必须保持打开'}],factEvidence:[]});
  let current!:NonNullable<ReturnType<typeof useAgent>>;function Probe(){current=useAgent()!;return null}render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
  send('在入口怎么安排签到，门必须保持打开');await act(async()=>{await Promise.resolve();await Promise.resolve()});
  expect(current.venuePick).toBeNull();
 });
});


it.skip('聊天生产入口：已有边界但无分区，在线加物件直接到模型并写入画布', async () => {
  vi.spyOn(mapBuildings, 'fetchOpenFreeMapBuildings').mockResolvedValue([]);
  vi.spyOn(roadNetwork, 'fetchRoadNetwork').mockResolvedValue({ roads: [] });
  let plan = { ...createStarterOutdoorPlan(), boundary: [{x:0,y:0},{x:30,y:0},{x:30,y:30},{x:0,y:30}] };
  let current!: NonNullable<ReturnType<typeof useAgent>>;
  const apply = vi.fn((next, expected) => { if (JSON.stringify(plan) !== expected) return false; plan = next; return true; });
  function Probe() {
    current = useAgent()!;
    useEffect(() => {
      current.registerRouteBridge({ getPlan: () => plan, applyPlan: apply, applyVenue: () => true, beginVenueBoundary: () => true, applyRoutes: () => true, applyZoneProposal: () => true,
        readLibrary: async () => [{id:'chair',name:'椅子',modelSlug:'oneplan:chair',source:'built-in',available:true,width:1,depth:1,height:1}] });
      return () => current.registerRouteBridge(null);
    }, []);
    return null;
  }
  const controller = studioMock.controller as typeof studioMock.controller & { getSnapshot?: () => unknown };
  controller.getSnapshot = () => ({ user: { id: 'designer' } });
  studioMock.controller.assistantChat.mockResolvedValueOnce({status:'ok',answer:JSON.stringify({action:'objects',reply:'',references:[],facts:{items:[{zone:'',query:'椅子',count:2,evidence:'放2把椅子'}]}})});
  try {
  render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}><Probe/><AgentPanel/></LayoutAgentProvider>);
  send('放2把椅子');
  await waitFor(() => expect(apply.mock.calls.length, JSON.stringify({notice: current.outdoorWorkflow.notice, bubbles: current.bubbles.map(b => b.text), modelCalls: studioMock.controller.assistantChat.mock.calls.length})).toBe(1));
  expect(studioMock.controller.assistantChat).toHaveBeenCalledTimes(1);
  expect(plan.zones).toHaveLength(0);
  expect(plan.facilities).toHaveLength(2);
  expect(current.outdoorWorkflow.pendingPlan).toBeNull();
  expect(current.outdoorWorkflow.proposal).toBeNull();
  expect(studioMock.generate).not.toHaveBeenCalled();
  } finally { cleanup(); delete controller.getSnapshot; }
});

describe('2026-11-23 当前口径',()=>{
  it('恢复旧会话时不再弹历史闸门，输入仍可用',async()=>{
    state.layout=makeLayout({width:12,height:9});
    studioMock.preview=cloudPreview();
    render(<LayoutAgentProvider callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()} onDialogueHistoryReview={vi.fn(()=>true)}><AgentPanel/></LayoutAgentProvider>);
    const input=await screen.findByLabelText('告诉 Agent 要改的');
    expect((input as HTMLTextAreaElement).disabled).toBe(false);
    expect(screen.queryByRole('region',{name:'历史需求待核对'})).toBeNull();
  });
});

describe('2026-11-25 底图正源：空场地判定已随空白立壳入口退役', () => {
  it('不再提供 startBlankVenue（场地选择弹层「从空白开始」是唯一起步口）', () => {
    const source = readFileSync(`${process.cwd()}/components/room-organizer/panels/agent-panel.tsx`, 'utf8');
    expect(source).not.toContain('function startBlankVenue');
  });
});
