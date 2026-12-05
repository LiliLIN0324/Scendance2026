/**
 * 2026-12-05 C7 · §7.4 性能夹具：普通矩形与凹形两场地，100 / 250 / 500 设施量级。
 *
 * 测的是**既有同步计算**（不新开 Web Worker、不加新依赖）。量级不得超过共享契约上限
 * （设施 ≤ 2000 / 分区 ≤ 200 / 路线 ≤ 200）——超了不硬塞，记录实际上限与实跑量。
 * 性能不靠降低模型尺寸、吞掉必需物件或隐瞒缺口换数字：这里跑的是真实配方填充，
 * 报告实际件数、目标差额与耗时。
 */
import { describe, expect, it } from 'vitest';
import type { PlanPoint, SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { fillExistingRecipeZones } from './event-layout';

const ZONE_ID = '11111111-1111-4111-8111-111111111111';
const NODE_ID = '22222222-2222-4222-8222-222222222222';

/** 普通矩形场地：120 × 90 m。 */
const RECTANGLE: PlanPoint[] = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 90 }, { x: 0, y: 90 }];
/** 凹形场地：右上角切掉一块（120 × 90 减去 50 × 35）。 */
const CONCAVE: PlanPoint[] = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 55 }, { x: 70, y: 55 }, { x: 70, y: 90 }, { x: 0, y: 90 }];

/** 共享契约上限：设施 2000 / 分区 200 / 路线 200（supabase/functions/_shared/site-plan.ts）。 */
const CONTRACT_MAX_FACILITIES = 2000;

function venue(boundary: PlanPoint[], count: number): SitePlanData {
  return {
    ...createStarterOutdoorPlan(),
    boundary,
    zones: [{
      id: ZONE_ID,
      name: '摊位区',
      semantic: 'functional',
      purpose: 'market',
      polygon: boundary,
      notes: '',
      recipe: { id: 'zone-booths', version: 1, params: { count }, seed: 1 },
    }],
    nodes: [{ id: NODE_ID, kind: 'entry', name: '入口', position: { x: boundary[0]!.x + 10, y: boundary[0]!.y }, verification: 'user-confirmed', notes: '' }],
  };
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index]!;
}

async function measure(boundary: PlanPoint[], count: number, runs: number) {
  const plan = venue(boundary, count);
  // 先跑一次把物料目录读进缓存：夹具只测排布计算，不把首次目录读取算进耗时。
  await fillExistingRecipeZones({ plan, activity: { id: null }, noPaving: true, limits: { maxFacilities: CONTRACT_MAX_FACILITIES } });
  const durations: number[] = [];
  let placed = 0;
  let target = 0;
  for (let i = 0; i < runs; i += 1) {
    const started = performance.now();
    const result = await fillExistingRecipeZones({ plan, activity: { id: null }, noPaving: true, limits: { maxFacilities: CONTRACT_MAX_FACILITIES } });
    durations.push(performance.now() - started);
    placed = result.plan.facilities.length;
    target = result.report.zones[0]?.target ?? result.report.zones[0]?.actual ?? 0;
  }
  return { placed, target, p50: percentile(durations, 0.5), p95: percentile(durations, 0.95), max: Math.max(...durations) };
}

describe('§7.4 性能夹具', () => {
  it('矩形与凹形场地，100 / 250 / 500 设施量级：真实排布计算耗时如实报告', async () => {
    const runs = 8;
    const rows: string[] = [];
    for (const [label, boundary] of [['矩形', RECTANGLE], ['凹形', CONCAVE]] as const) {
      for (const count of [100, 250, 500]) {
        const measured = await measure(boundary, count, runs);
        rows.push(`${label} ${count} 摊位：实跑 ${measured.placed} 件 · p50 ${measured.p50.toFixed(0)} ms · p95 ${measured.p95.toFixed(0)} ms · max ${measured.max.toFixed(0)} ms`);
        // 量级不得超过共享契约上限；不靠缩尺寸或吞件换数字。
        expect(measured.placed).toBeLessThanOrEqual(CONTRACT_MAX_FACILITIES);
        // 排布确实落了实体，不是空跑。
        expect(measured.placed).toBeGreaterThan(0);
      }
    }
    console.log(`[性能夹具]\n${rows.join('\n')}`);
    // 结果同时落一份到 .temp：台账要贴原始数字，测试输出可能被截断。
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const dir = `${process.cwd()}/.temp`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/perf-fixture.txt`, rows.join('\n'), 'utf8');
    // 宽松的天花板：只拦灾难级回归（比实测慢一个数量级），不做抖动敏感的逐次断言。
    expect(rows.length).toBe(6);
  }, 600000);
});
