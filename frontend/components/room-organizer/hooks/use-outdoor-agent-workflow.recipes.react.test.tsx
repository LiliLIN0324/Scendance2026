// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { createStarterOutdoorPlan } from '../lib/outdoor-project-store';
import { boundaryKey, emptyOutdoorFlow, type OutdoorAgentBridge } from '../lib/outdoor-agent-contract';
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
  flow = useOutdoorAgentWorkflow({ scope: 'recipe-test', supervision: () => 'strict', bridge: () => bridge,
    controller: () => null, provider: () => undefined, model: () => null, begin: () => ++epoch,
    current: value => value === epoch, status: vi.fn(), say: vi.fn(), search: vi.fn() });
  return null;
}
beforeEach(() => {
  vi.clearAllMocks();
  const memory = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', memory);
  window.localStorage = memory;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  plan = { ...createStarterOutdoorPlan(), boundary: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }] };
  const state = emptyOutdoorFlow('recipe-test');
  localStorage.setItem('scendance:outdoor-flow:recipe-test', JSON.stringify({ ...state,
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

it('keeps generated recipe rules with the proposal and sends them in one confirmed application', async () => {
  const zoneId = '11111111-1111-4111-8111-111111111111';
  // 一份真的规则：应用时必须原样带到 applyPlan，不能被画布拿「方案现有规则」冲掉。
  const rules = { [zoneId]: {
    config: { pattern: 'recipe' as const, gapM: 1, rowGapM: 1, aisleM: 0.8, insetM: 0.2, rotationDeg: 0 },
    managed: {},
  } };
  const next = { ...plan, zones: [{ id: zoneId, name: '手作区', semantic: 'audience' as const,
    purpose: 'service' as const, polygon: [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 15 }, { x: 5, y: 15 }], notes: '' }] };
  vi.mocked(proposeRecipeLayout).mockResolvedValue({ plan: next, rules, report: { activityId: 'market', activityVersion: 1,
    zones: [], roads: [], crossings: [], assumptions: [], gaps: ['缺少材料架'], excluded: [], capacity: { target: null, actual: 0 } } });
  await act(async () => { await flow.action('zones'); });
  expect(proposeRecipeLayout).toHaveBeenCalledOnce();
  expect(flow.proposal?.next).toEqual(next);
  expect(flow.proposal?.rules).toBe(rules);
  expect(flow.proposal?.warnings).toContain('缺少材料架');
  expect(apply).not.toHaveBeenCalled();
  await act(async () => { await flow.action('confirm'); });
  expect(apply).toHaveBeenCalledOnce();
  // 2026-12-05 R8：应用的是「方案已有规则 + 提案规则」的并集，故不再同一引用；
  // 但提案带来的那条规则必须在里面（只覆盖它动过的分区，其余沿用原绑定）。
  expect(apply.mock.calls[0]?.[2]).toMatchObject(rules);
});

it('rejects a stale recipe proposal when the user changes the current plan', async () => {
  vi.mocked(proposeRecipeLayout).mockResolvedValue({ plan: { ...plan }, rules: {}, report: { activityId: 'market', activityVersion: 1,
    zones: [], roads: [], crossings: [], assumptions: [], gaps: [], excluded: [], capacity: { target: null, actual: 0 } } });
  await act(async () => { await flow.action('zones'); });
  plan = { ...plan, boundary: plan.boundary.map(p => ({ x: p.x + 1, y: p.y })) };
  await act(async () => { await flow.action('confirm'); });
  expect(apply).not.toHaveBeenCalled();
});
