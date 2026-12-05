/**
 * C2 数量适配器：人数 / 摊位数 / 席位数从已确认事实到引擎参数的唯一入口。
 *
 * 计划：docs/plans/2026-12-05-parametric-layout-closure-plan.md §4.1、§7.2 V02 / V03 / V04 / V07。
 *
 * 口径：
 * - 分类看物件说法的语义，不看数字本身：40 位摊主不是 40 个摊位，40 张桌不是 40 席。
 * - 四种语义分开：未指定 / 明确数量 / 按面积排满 / 排除该用途。
 * - 增减量已由 mergeOutdoorFacts 折算过，适配器不二次相加。
 */
import { describe, expect, it } from 'vitest';
import { mergeOutdoorFacts, type OutdoorFlowState, type OutdoorTurn } from './outdoor-agent-contract';
import { allocateQuantityTargets, resolveQuantityDemands } from './outdoor-quantity-params';

const items = (list: Array<{ zone?: string; query: string; count?: number }>) => list;

type BriefItem = NonNullable<OutdoorFlowState['brief']['items']>[number];

function flowWith(item: BriefItem): OutdoorFlowState {
  return {
    scope: 'market',
    stage: 'objects',
    brief: { zones: [], items: [{ zone: '', query: '摊位', count: 40, evidence: '40 个摊位' }, item], people: [] },
    confirmedBoundary: null,
    completed: [],
  };
}

function turnWith(count: number, evidence: string): OutdoorTurn {
  return {
    action: 'objects',
    reply: '好',
    references: [],
    facts: { items: [{ zone: '', query: '摊位', count, evidence }] },
  } as unknown as OutdoorTurn;
}

describe('数量适配器（唯一入口）', () => {
  it('V02：摊位 / 席位 / 摊主 / 桌子四种说法各归各位，不互相折算', () => {
    const booths = resolveQuantityDemands({ brief: { items: items([{ query: '摊位', count: 40 }]) } });
    expect(booths.exhibitors).toBe(40);
    expect(booths.seats).toBeNull();
    expect(booths.guests).toBeNull();
    expect(booths.modes.exhibitors).toBe('explicit');

    const seats = resolveQuantityDemands({ brief: { items: items([{ query: '座位', count: 40 }]) } });
    expect(seats.seats).toBe(40);
    expect(seats.exhibitors).toBeNull();
    expect(seats.guests).toBeNull();
    expect(seats.modes.seats).toBe('explicit');

    // 40 位摊主是人，不是摊位单元，也不是席位。
    const vendors = resolveQuantityDemands({ brief: { items: items([{ query: '摊主', count: 40 }]) } });
    expect(vendors.exhibitors).toBeNull();
    expect(vendors.seats).toBeNull();
    expect(vendors.guests).toBeNull();
    expect(vendors.notes.join('')).toContain('摊主');
    expect(vendors.notes.join('')).toContain('40');

    // 40 张桌是家具，不是 40 席。
    const tables = resolveQuantityDemands({ brief: { items: items([{ query: '桌子', count: 40 }]) } });
    expect(tables.exhibitors).toBeNull();
    expect(tables.seats).toBeNull();
    expect(tables.notes.join('')).toContain('桌子');
    expect(tables.notes.join('')).toContain('40');
  });

  it('V02：说不清单位时不猜——留一条需要澄清的缺口', () => {
    const ambiguous = resolveQuantityDemands({ brief: { items: items([{ query: '位置', count: 40 }]) } });
    expect(ambiguous.exhibitors).toBeNull();
    expect(ambiguous.seats).toBeNull();
    expect(ambiguous.gaps.join('')).toContain('位置');
    expect(ambiguous.gaps.join('')).toContain('40');
  });

  it('人数只认已确认值：没给就保持未知，不补默认客人数', () => {
    expect(resolveQuantityDemands({ brief: { items: [] } }).guests).toBeNull();
    expect(resolveQuantityDemands({ brief: { guests: 120, items: [] } }).guests).toBe(120);
  });

  it('V03：本轮增减量已由 mergeOutdoorFacts 折算，适配器不二次相加', () => {
    const base = flowWith({ zone: '', query: '摊位', count: 40, evidence: '40 个摊位' });
    const grown = mergeOutdoorFacts(base, turnWith(10, '再加10个摊位'), '再加10个摊位');
    expect(grown.brief.items[0]!.count).toBe(50);
    const afterGrow = resolveQuantityDemands({ brief: grown.brief });
    expect(afterGrow.exhibitors).toBe(50);

    // 再改成 30：是绝对数，不是 50 − 30，也不是 50 + 30。
    const changed = mergeOutdoorFacts(grown, turnWith(30, '改成30个摊位'), '改成30个摊位');
    expect(changed.brief.items[0]!.count).toBe(30);
    const afterChange = resolveQuantityDemands({ brief: changed.brief });
    expect(afterChange.exhibitors).toBe(30);
  });

  it('V04：全场目标先扣具名目标，余数按面积确定性分给未指定区，合计不重不漏', () => {
    const resolution = resolveQuantityDemands({
      brief: { items: items([{ zone: '摊位区 A', query: '摊位', count: 15 }, { query: '摊位', count: 25 }]) },
    });
    expect(resolution.exhibitors).toBe(40);
    expect(resolution.zoneTargets).toEqual([{ zone: '摊位区 A', kind: 'exhibitors', count: 15, source: '摊位' }]);

    const allocation = allocateQuantityTargets(resolution, [
      { name: '摊位区 A', kind: 'exhibitors', availableM2: 300, explicit: 15 },
      { name: '摊位区 B', kind: 'exhibitors', availableM2: 300 },
    ]);
    expect(allocation.targets.get('摊位区 A')).toBe(15);
    expect(allocation.targets.get('摊位区 B')).toBe(25);
    expect([...allocation.targets.values()].reduce((sum, value) => sum + value, 0)).toBe(40);
    expect(allocation.gaps).toHaveLength(0);
  });

  it('V04：两个未指定区按可用面积分余数，分区顺序稳定', () => {
    const resolution = resolveQuantityDemands({ brief: { items: items([{ query: '摊位', count: 40 }]) } });
    const candidates = [
      { name: '摊位区 A', kind: 'exhibitors' as const, availableM2: 300 },
      { name: '摊位区 B', kind: 'exhibitors' as const, availableM2: 100 },
    ];
    const first = allocateQuantityTargets(resolution, candidates);
    expect(first.targets.get('摊位区 A')).toBe(30);
    expect(first.targets.get('摊位区 B')).toBe(10);
    const second = allocateQuantityTargets(resolution, candidates);
    expect([...second.targets.entries()]).toEqual([...first.targets.entries()]);
  });

  it('V04：明确分区之和超过全场目标时不静默改需求，产出澄清缺口', () => {
    const resolution = resolveQuantityDemands({ brief: { items: items([{ query: '摊位', count: 40 }]) } });
    const allocation = allocateQuantityTargets(resolution, [
      { name: '摊位区 A', kind: 'exhibitors', availableM2: 300, explicit: 45 },
      { name: '摊位区 B', kind: 'exhibitors', availableM2: 300 },
    ]);
    expect(allocation.targets.get('摊位区 A')).toBe(45);
    expect(allocation.gaps.join('')).toContain('45');
    expect(allocation.gaps.join('')).toContain('40');
  });

  it('V07：未指定 / 明确数量 / 按面积排满 / 排除该用途四种含义分离', () => {
    const unspecified = resolveQuantityDemands({ brief: { items: [] } });
    expect(unspecified.exhibitors).toBeNull();
    expect(unspecified.modes.exhibitors).toBe('unspecified');

    const explicit = resolveQuantityDemands({ brief: { items: items([{ query: '摊位', count: 40 }]) } });
    expect(explicit.modes.exhibitors).toBe('explicit');
    expect(explicit.exhibitors).toBe(40);

    const fillArea = resolveQuantityDemands({ brief: { items: [] }, message: '摊位区摆满' });
    expect(fillArea.modes.exhibitors).toBe('fill-area');
    expect(fillArea.exhibitors).toBeNull();

    // 「摊位都撤了」是排除该用途，不是 count=0（count=0 在配方里是按面积排满）。
    const excluded = resolveQuantityDemands({ brief: { items: items([{ query: '摊位', count: 0 }]) } });
    expect(excluded.excluded).toContain('摊位');
    expect(excluded.modes.exhibitors).toBe('excluded');
    expect(excluded.exhibitors).toBeNull();

    // 分区级的排除只撤掉那一区里的这一种用途。
    const zoneScoped = resolveQuantityDemands({ brief: { items: items([{ zone: '摊位区 A', query: '摊位', count: 0 }]) } });
    expect(zoneScoped.zoneExclusions).toEqual([{ zone: '摊位区 A', usage: '摊位' }]);
    expect(zoneScoped.excluded).toHaveLength(0);
  });

  it('具名目标指向没确认过的分区时说清楚，不默默丢掉', () => {
    const resolution = resolveQuantityDemands({
      brief: { zones: [{ name: '摊位区 A' }], items: items([{ zone: '摊位区 B', query: '摊位', count: 10 }]) },
    });
    expect(resolution.gaps.join('')).toContain('摊位区 B');
    expect(resolution.zoneTargets).toHaveLength(0);
  });
});
