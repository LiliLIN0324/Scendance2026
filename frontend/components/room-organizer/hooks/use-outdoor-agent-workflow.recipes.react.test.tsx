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
  const rules = {};
  const next = { ...plan, zones: [{ id: '11111111-1111-4111-8111-111111111111', name: '手作区', semantic: 'audience' as const,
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
  // 2026-12-05 C0：写回画布的规则是「方案里已有的绑定 + 本轮规则」的合并结果，
  // 不是本轮那一个对象引用。原来断言引用相同（toBe）钉的是实现细节，不是契约：
  // 合并本身就是这次要的行为，不能为了引用相同取消合并。改为按内容断言，
  // 合并内容由下一条用例（已有绑定保留 + 新规则加入）钉住。
  expect(apply.mock.calls[0]?.[2]).toEqual(rules);
});

it('merges recipe rules by content: existing zone bindings survive, the new zone rule is added', async () => {
  const existingZoneId = '22222222-2222-4222-8222-222222222222';
  const newZoneId = '11111111-1111-4111-8111-111111111111';
  const existingBinding = { id: 'zone-booths', version: 1, params: { count: 12 }, seed: 7 };
  plan = {
    ...plan,
    zones: [
      ...plan.zones,
      {
        id: existingZoneId, name: '摊位区', semantic: 'audience' as const, purpose: 'market' as const,
        polygon: [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 15 }, { x: 5, y: 15 }], notes: '',
        recipe: { ...existingBinding, frontDeg: 90, managed: {} },
      },
    ],
  };
  const newRules = {
    [newZoneId]: {
      config: { pattern: 'recipe' as const, gapM: 0.5, rowGapM: 1, aisleM: 2.4, insetM: 0.5, rotationDeg: 90 },
      recipe: { id: 'zone-dining', version: 1, params: { count: 8 }, seed: 3 },
      managed: {},
    },
  };
  const next = {
    ...plan,
    zones: [...plan.zones, { id: newZoneId, name: '就餐区', semantic: 'audience' as const,
      purpose: 'audience' as const, polygon: [{ x: 20, y: 5 }, { x: 30, y: 5 }, { x: 30, y: 15 }, { x: 20, y: 15 }], notes: '' }],
  };
  vi.mocked(proposeRecipeLayout).mockResolvedValue({ plan: next, rules: newRules, report: { activityId: 'market', activityVersion: 1,
    zones: [], roads: [], crossings: [], assumptions: [], gaps: [], excluded: [], capacity: { target: null, actual: 0 } } });
  await act(async () => { await flow.action('zones'); });
  await act(async () => { await flow.action('confirm'); });
  expect(apply).toHaveBeenCalledOnce();
  const applied = apply.mock.calls[0]?.[2] as Record<string, { recipe?: { id: string; version: number; params: Record<string, number>; seed: number } }>;
  // 这一轮没动的分区：配方绑定与参数原样保留（不能被当成手动接管剥掉）。
  expect(applied[existingZoneId]?.recipe).toMatchObject(existingBinding);
  // 这一轮新加的分区：规则带上，并且参数是这一版算出来的值。
  expect(applied[newZoneId]?.recipe).toMatchObject({ id: 'zone-dining', version: 1, params: { count: 8 }, seed: 3 });
});

it('rejects a stale recipe proposal when the user changes the current plan', async () => {
  vi.mocked(proposeRecipeLayout).mockResolvedValue({ plan: { ...plan }, rules: {}, report: { activityId: 'market', activityVersion: 1,
    zones: [], roads: [], crossings: [], assumptions: [], gaps: [], excluded: [], capacity: { target: null, actual: 0 } } });
  await act(async () => { await flow.action('zones'); });
  plan = { ...plan, boundary: plan.boundary.map(p => ({ x: p.x + 1, y: p.y })) };
  await act(async () => { await flow.action('confirm'); });
  expect(apply).not.toHaveBeenCalled();
});
