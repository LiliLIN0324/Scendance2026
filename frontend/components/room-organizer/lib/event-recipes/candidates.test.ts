import { describe, expect, it } from 'vitest';
import type { SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { proposeMarketCandidates, type MarketLayoutBuilder } from './candidates';

function plan(): SitePlanData {
  return {
    ...createStarterOutdoorPlan(),
    boundary: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 90 }, { x: 0, y: 90 }],
    zones: [],
    facilities: [],
    routes: [],
    workers: [],
    nodes: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'entry', name: '入口', position: { x: 60, y: 0 }, verification: 'user-confirmed', notes: '' }],
  };
}

const marketInput = () => ({
  plan: plan(),
  activity: { id: 'market', params: { exhibitors: 40 } },
  noPaving: true,
  limits: { maxFacilities: 600 },
});

describe('C6 市集两策略候选', () => {
  it('V26 同一目标与基线下，两版布局与通道宽度真实不同', async () => {
    const result = await proposeMarketCandidates(marketInput());
    expect(result.candidates).toHaveLength(2);
    const [quantity, aisle] = result.candidates;
    expect(quantity!.strategy).toBe('quantity-first');
    expect(aisle!.strategy).toBe('aisle-first');
    // 通道优先的通道更宽。
    expect(aisle!.metrics.channelM!).toBeGreaterThan(quantity!.metrics.channelM!);
    // 目标差额不会因为通道变宽而变小。
    expect(aisle!.metrics.targetGap).toBeGreaterThanOrEqual(quantity!.metrics.targetGap);
    expect(result.note).toContain('两版');
  });

  it('最多两次本地求解，不另起第二套求解器', async () => {
    let calls = 0;
    const builder: MarketLayoutBuilder = async input => {
      calls += 1;
      const { buildEventLayout } = await import('./event-layout');
      return buildEventLayout(input);
    };
    await proposeMarketCandidates(marketInput(), { builder });
    expect(calls).toBe(2);
  });

  it('V27 用户显式固定通道参数时两版相同：只报一版，不复制成 A/B', async () => {
    const result = await proposeMarketCandidates(marketInput(), { fixed: { rowGapM: 3.2, aisleM: 1.5 } });
    expect(result.candidates).toHaveLength(1);
    expect(result.note).toContain('同一份布局');
  });

  it('V27 全部不可行时如实说排不出来，不给候选', async () => {
    const result = await proposeMarketCandidates({ plan: plan(), activity: { id: null } });
    expect(result.candidates).toHaveLength(0);
    expect(result.note).toContain('排不出来');
  });

  it('既有实体（锁定 / 手改）在两版里都保留，不被候选吞掉', async () => {
    const base = plan();
    base.facilities = [{
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      templateId: 'oneplan:scale-fg:tent',
      name: '手画帐篷 1',
      position: { x: 10, y: 10 },
      size: { width: 3, depth: 3 },
      rotationDeg: 0,
      notes: '',
    } as never];
    const result = await proposeMarketCandidates({ ...marketInput(), plan: base });
    expect(result.candidates.length).toBeGreaterThan(0);
    for (const candidate of result.candidates) {
      expect(candidate.plan.facilities.some(item => item.id === 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')).toBe(true);
    }
  });
});
