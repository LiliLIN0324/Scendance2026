// @vitest-environment jsdom
/**
 * 2026-12-05 C6：市集两策略比较的接线层验收。
 * 引擎侧用例在 lib/event-recipes/candidates.test.ts；这里验的是
 * 「配方布局 → 比较卡 → 两版真实不同 → 采用某一版走同基线事务」这条链。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import { boundaryKey, emptyOutdoorFlow, type OutdoorAgentBridge } from '../lib/outdoor-agent-contract';
import { OutdoorWorkflowCard } from '../components/outdoor-workflow-card';
import { useOutdoorAgentWorkflow } from './use-outdoor-agent-workflow';
import { proposeRecipeLayout } from '../lib/outdoor-recipe-planning';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

vi.mock('../lib/outdoor-recipe-planning', async original => ({
  ...await original<typeof import('../lib/outdoor-recipe-planning')>(),
  proposeRecipeLayout: vi.fn(),
}));
vi.mock('../lib/road-network', () => ({ fetchRoadNetwork: vi.fn(async () => ({ roads: [] })) }));
vi.mock('../three/glb-assets', () => ({ ensureGlbAsset: vi.fn(), getGlbAssetState: vi.fn(), listImportedGlbAssets: () => [] }));

let root: Root;
let host: HTMLDivElement;
let plan: SitePlanData;
let flow: ReturnType<typeof useOutdoorAgentWorkflow>;
let epoch = 0;
let bridge: OutdoorAgentBridge;
const apply = vi.fn();

function Harness() {
  flow = useOutdoorAgentWorkflow({ scope: 'market-compare', supervision: () => 'key-points', bridge: () => bridge,
    controller: () => null, provider: () => undefined, model: () => null, begin: () => ++epoch,
    current: value => value === epoch, status: vi.fn(), say: vi.fn(), search: vi.fn() });
  return <OutdoorWorkflowCard flow={flow} />;
}

beforeEach(() => {
  vi.clearAllMocks();
  const memory = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', memory);
  window.localStorage = memory;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  plan = { ...createStarterOutdoorPlan(), boundary: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }],
    nodes: [{ id: '99999999-9999-4999-8999-999999999999', kind: 'entry', name: '入口', position: { x: 30, y: 0 }, verification: 'user-confirmed', notes: '' }] };
  const state = emptyOutdoorFlow('market-compare');
  localStorage.setItem('scendance:outdoor-flow:market-compare', JSON.stringify({ ...state,
    brief: { ...state.brief, event: '集市' }, confirmedBoundary: boundaryKey(plan), stage: 'zones' }));
  apply.mockImplementation((next: SitePlanData) => { plan = next; return true; });
  bridge = { getPlan: () => plan, applyPlan: apply, applyVenue: () => true, beginVenueBoundary: () => true,
    applyRoutes: () => true, applyZoneProposal: () => true, inspectFacility: () => true, inspectZone: () => true,
    setView: () => {}, openGenerate: () => true, openUpload: () => true };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Harness />));
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const nextPlan = (): SitePlanData => ({
  ...plan,
  zones: [{ id: '11111111-1111-4111-8111-111111111111', name: '摊位区', semantic: 'audience' as const,
    purpose: 'market' as const, polygon: [{ x: 5, y: 5 }, { x: 35, y: 5 }, { x: 35, y: 30 }, { x: 5, y: 30 }], notes: '' }],
});

it('V26 市集配方布局后能比较两种排法：两版几何真的不同，口径是数量不是席位', async () => {
  vi.mocked(proposeRecipeLayout).mockResolvedValue({ plan: nextPlan(), rules: {}, report: { activityId: 'market', activityVersion: 1,
    zones: [{ zoneId: '11111111-1111-4111-8111-111111111111', zoneName: '摊位区', recipeId: 'zone-booths', recipeVersion: 1,
      shape: 'rect', target: null, actual: 12, capacityLabel: '摊位数量', unitCount: 12, components: [], areaM2: 750, coreAreaM2: 600,
      netAreaM2: 600, pavedM2: 0, access: 'connected', completion: 'complete', gaps: [] }],
    roads: [], crossings: [], assumptions: [], gaps: [], excluded: [], capacity: { target: null, actual: 12 } } });
  await act(async () => { await flow.action('zones'); });
  await act(async () => { await flow.openDesignCompare(); });
  const compare = flow.designResult?.compare;
  expect(compare?.candidates.length).toBe(2);
  const [first, second] = compare!.candidates;
  // 两版真的不同：通道净宽这类实算指标不一样（引擎侧另有用例比对实体坐标）。
  const metricsOf = (candidate: typeof first!) => JSON.stringify(candidate.summary.capacity.kind === 'market' ? candidate.summary.capacity.metrics : []);
  expect(metricsOf(first!)).not.toBe(metricsOf(second!));
  // 口径是数量通道，不是婚礼的观礼 / 宴席席位。
  expect(first!.summary.capacity.kind).toBe('market');
  expect((first!.summary.capacity as { ceremonySeats?: number }).ceremonySeats).toBeUndefined();
  // 卡片上显示的是数量口径，不出现婚礼席位字段。
  const marketBox = host.querySelector('[data-testid="oddrc-market-capacity"]');
  expect(marketBox).toBeTruthy();
  expect(marketBox?.textContent ?? '').not.toContain('观礼');
  expect(host.textContent ?? '').not.toContain('宴席');
});

it('V27 采用某一版只写一次画布，走同基线事务', async () => {
  vi.mocked(proposeRecipeLayout).mockResolvedValue({ plan: nextPlan(), rules: {}, report: { activityId: 'market', activityVersion: 1,
    zones: [], roads: [], crossings: [], assumptions: [], gaps: [], excluded: [], capacity: { target: null, actual: 0 } } });
  await act(async () => { await flow.action('zones'); });
  await act(async () => { await flow.openDesignCompare(); });
  expect(flow.designResult?.compare?.candidates.length).toBe(2);
  await act(async () => { flow.designActions.onAdoptCandidate?.(); });
  expect(apply).toHaveBeenCalledTimes(1);
});
