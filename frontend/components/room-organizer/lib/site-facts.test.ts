import { describe, expect, it } from 'vitest';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { describeSiteFacts, readSiteFacts } from './site-facts';

const ring = (w: number, s: number, e: number, n: number) => [{ x: w, y: s }, { x: e, y: s }, { x: e, y: n }, { x: w, y: n }];
const plan = (extra: Partial<SitePlanData> = {}): SitePlanData => ({
  schemaVersion: 1, boundary: ring(0, 0, 80, 80), zones: [], facilities: [], routes: [], nodes: [], workers: [], ...extra,
});

describe('场地事实：道路与建筑先进入场地', () => {
  it('建筑以 plan 为准，再补地图里 plan 没有的那几栋', () => {
    const facts = readSiteFacts({
      plan: plan({ buildings: [{ id: 'b1', points: ring(0, 0, 10, 10) }] }),
      map: { buildingAreas: () => [ring(0, 0, 10, 10), ring(20, 20, 30, 30)] },
    });
    expect(facts.buildings).toHaveLength(2);
    expect(facts.blocked).toHaveLength(2);
  });

  it('道路按 3 m 缓冲成走廊并进禁区，摘要说清是按宽度计的', () => {
    const facts = readSiteFacts({
      plan: plan(),
      map: { roadLines: () => [{ id: 'r1', name: '主路', points: [{ x: 0, y: 40 }, { x: 80, y: 40 }] }] },
    });
    expect(facts.roads).toHaveLength(1);
    expect(facts.corridors).toHaveLength(1);
    expect(facts.blocked).toHaveLength(1);
    // 道路在画布上就是路线（plan.routes），不是另开图层。
    expect(facts.roadRoutes).toHaveLength(1);
    expect(facts.roadRoutes[0]!.name.startsWith('场地道路 · ')).toBe(true);
    expect(facts.roadRoutes[0]!.kind).toBe('vehicle');
    expect(facts.roadRoutes[0]!.widthM).toBe(3);
    expect(describeSiteFacts(facts)).toContain('场内道路 1 条（按 3 m 宽计）');
    expect(describeSiteFacts(facts)).toContain('分区与物件排在这些之外');
  });

  it('取不到道路时点名「压路未核对」，不写成已避开', () => {
    const facts = readSiteFacts({
      plan: plan({ buildings: [{ id: 'b1', points: ring(0, 0, 10, 10) }] }),
      map: null,
    });
    const text = describeSiteFacts(facts);
    expect(text).toContain('建筑 1 处');
    expect(text).toContain('道路线未取得，压路未核对');
  });

  it('线状水道不当作面禁区，闭合水面才算', () => {
    const facts = readSiteFacts({
      plan: plan(),
      map: {
        water: () => [
          { points: ring(10, 10, 20, 20), closed: true },
          { points: [{ x: 0, y: 0 }, { x: 30, y: 30 }], closed: false },
        ],
      },
    });
    expect(facts.water).toHaveLength(1);
  });

  it('场地什么也没取到：摘要直说是空白场地排的，压路压建筑都没核对', () => {
    expect(describeSiteFacts(readSiteFacts({ plan: plan(), map: null }))).toBe(
      '本轮未取得建筑与道路线：分区与物件按空白场地排，压路/压建筑未核对。',
    );
  });
});