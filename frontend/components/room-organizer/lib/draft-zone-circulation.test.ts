/**
 * Agent 草案接驳护栏（2026-12-05 第十三批）。
 *
 * 为什么补：`draft-zone-circulation.ts` 零直接测试，而它是唯一会**改用户方案**
 * 的 Agent 纯层模块——它既新增通路、又可能挪动物料，还负责把「这只是草案」
 * 说清楚。钉四件事：
 * 1. 通路是草案，不是结论：每条 route 的备注必须写明「不代表实测或通行认证」；
 *    走不通时只能留「连接意图」说明线，并写明「不是可行走路线」。
 * 2. 宽度不够不许硬报 2 米：按 1.5 / 1.2 回落时必须说「目标 2 米尚未满足」。
 * 3. 不该动的物料绝不动：fixedFacilityIds、备注含「固定/锁定/不可移动/保留原位/所属桌号」、
 *    banquet 桌都不挪；挪动数如实写进 notes。
 * 4. 不污染输入方案、不重复生成、已取消就整批抛。
 *
 * 已知未覆盖（留 follow-up）：挪动分支的**正向**路径。走廊类夹具里
 * `clearForObject` 找不到合规落位（临时预留通路正好穿过候选位置），因此本套件只钉
 * 「不该动的不动」；要钉「该动的会动」需要一份真实可挪动夹具。
 */
import { describe, expect, it } from 'vitest';
import { draftZoneCirculation } from './draft-zone-circulation';
import type { PlanFacility, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

const square = (x: number, y: number, w: number, d: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + d },
  { x, y: y + d },
];

const zone = (id: string, name: string, polygon: ReturnType<typeof square>, over: Record<string, unknown> = {}) => ({
  id,
  name,
  semantic: 'audience',
  notes: '',
  polygon,
  ...over,
});

const basePlan = (over: Partial<SitePlanData> = {}): SitePlanData =>
  ({
    schemaVersion: 1,
    boundary: square(0, 0, 40, 30),
    zones: [
      zone('z-checkin', '签到迎宾区', square(2, 2, 6, 4), { semantic: 'checkin' }),
      zone('z-guest', '宾客席位区', square(30, 12, 8, 6)),
    ],
    facilities: [],
    routes: [],
    nodes: [],
    workers: [],
    annotations: [],
    ...over,
  }) as unknown as SitePlanData;

type Input = Parameters<typeof draftZoneCirculation>[0];
const run = (over: Partial<Input> = {}) =>
  draftZoneCirculation({
    plan: basePlan(),
    hardBlocks: [],
    signal: new AbortController().signal,
    ...over,
  } as Input);

const facility = (over: Record<string, unknown> = {}): PlanFacility =>
  ({
    id: 'f-1',
    name: '签到桌',
    kind: 'table',
    position: { x: 15, y: 1.5 },
    rotationDeg: 0,
    size: { width: 2, depth: 2, height: 1 },
    zoneId: 'z-guest',
    allocationKey: 'table-1',
    notes: '',
    ...over,
  }) as unknown as PlanFacility;

/** 窄走廊夹具：场地只有 3 米进深，物料正堵在唯一通路上。 */
const corridorPlan = (facilityOver: Record<string, unknown> = {}): SitePlanData =>
  basePlan({
    boundary: square(0, 0, 30, 3),
    zones: [
      zone('z-checkin', '签到迎宾区', square(1, 0.5, 4, 2), { semantic: 'checkin' }),
      zone('z-guest', '宾客席位区', square(24, 0.5, 4, 2)),
    ],
    facilities: [facility(facilityOver)],
  } as Partial<SitePlanData>);

describe('draftZoneCirculation 通路线', () => {
  it('签到→宾客直连：一条草案通路，备注写明不是实测也不是通行认证', async () => {
    const result = await run();
    expect(result.plan.routes).toHaveLength(1);
    expect(result.plan.routes[0]).toMatchObject({
      name: '草案接驳：签到迎宾区→宾客席位区',
      kind: 'pedestrian',
      carrier: 'walk',
      widthM: 2,
      oneWay: false,
      audiences: ['visitors', 'staff', 'security'],
    });
    expect(result.plan.routes[0]!.notes).toContain('不代表实测或通行认证');
    expect(result.notes[0]).toBe('先给出本版连接方案：新增 1 条通路，调整 0 件可移动物料。');
    expect(result.plan.annotations ?? []).toEqual([]);
  });

  it('没有分区时保留现有布局，并说清下一步', async () => {
    const result = await run({ plan: basePlan({ zones: [] }) });
    expect(result.plan.routes).toEqual([]);
    expect(result.notes).toContain('当前没有两处可连接的分区，保留现有布局；可直接说需要连接哪些区域。');
  });

  it('室内分区不参与户外接驳', async () => {
    const result = await run({
      plan: basePlan({
        zones: [
          zone('z-a', '签到迎宾区', square(2, 2, 6, 4), { environment: 'indoor' }),
          zone('z-b', '宾客席位区', square(30, 12, 8, 6), { environment: 'indoor' }),
        ],
      } as Partial<SitePlanData>),
    });
    expect(result.plan.routes).toEqual([]);
    expect(result.notes).toContain('当前没有两处可连接的分区，保留现有布局；可直接说需要连接哪些区域。');
  });

  it('已有同名通路时不重复生成', async () => {
    const existing = {
      id: 'r-existing',
      name: '草案接驳：签到迎宾区→宾客席位区',
      kind: 'pedestrian',
      points: [{ x: 5, y: 4 }, { x: 34, y: 15 }],
      widthM: 2,
      oneWay: false,
      notes: '',
    };
    const result = await run({ plan: basePlan({ routes: [existing] } as Partial<SitePlanData>) });
    expect(result.plan.routes).toHaveLength(1);
    expect(result.plan.routes[0]!.id).toBe('r-existing');
    expect(result.notes[0]).toBe('先给出本版连接方案：新增 0 条通路，调整 0 件可移动物料。');
  });

  it('宾客区后面还有仪式区时接力接驳', async () => {
    const result = await run({
      plan: basePlan({
        zones: [
          zone('z-welcome', '签到迎宾区', square(2, 2, 6, 4), { semantic: 'checkin' }),
          zone('z-guests', '宾客席位区', square(20, 10, 8, 6)),
          zone('z-ceremony', '证婚仪式区', square(30, 2, 6, 5), { semantic: 'stage' }),
        ],
      } as Partial<SitePlanData>),
    });
    expect(result.plan.routes.map((route) => route.name)).toEqual([
      '草案接驳：签到迎宾区→宾客席位区',
      '草案接驳：宾客席位区→证婚仪式区',
    ]);
  });

  it('服务型分区走 service 通路与后勤受众，普通分区走访客', async () => {
    const result = await run({
      plan: basePlan({
        zones: [
          zone('z-checkin', '签到迎宾区', square(2, 2, 6, 4), { semantic: 'checkin' }),
          zone('z-guest', '宾客席位区', square(20, 10, 8, 6)),
          zone('z-food', '餐饮区', square(32, 20, 6, 5), { purpose: 'service' }),
        ],
      } as Partial<SitePlanData>),
    });
    const byName = new Map(result.plan.routes.map((route) => [route.name, route]));
    expect(byName.get('草案接驳：签到迎宾区→宾客席位区')).toMatchObject({
      kind: 'pedestrian',
      audiences: ['visitors', 'staff', 'security'],
    });
    expect(byName.get('草案接驳：宾客席位区→餐饮区')).toMatchObject({
      kind: 'service',
      audiences: ['service', 'staff', 'security'],
    });
  });

  it('没被点名配对的分区自动接最近的一处', async () => {
    const result = await run({
      plan: basePlan({
        zones: [
          zone('z-checkin', '签到迎宾区', square(2, 2, 6, 4), { semantic: 'checkin' }),
          zone('z-guest', '宾客席位区', square(20, 10, 8, 6)),
          zone('z-storage', '储物区', square(28, 2, 5, 4)),
        ],
      } as Partial<SitePlanData>),
    });
    expect(result.plan.routes.map((route) => route.name)).toContain('草案接驳：宾客席位区→储物区');
  });
});

describe('draftZoneCirculation 宽度与堵死', () => {
  it('通道不足 2 米时按更窄宽度给草案，并写明目标 2 米尚未满足', async () => {
    const result = await run({ hardBlocks: [square(18, 0, 2, 13), square(18, 15.7, 2, 14.3)] });
    expect(result.plan.routes).toHaveLength(1);
    const route = result.plan.routes[0]!;
    expect(route.widthM).toBeLessThan(2);
    expect(route.notes).toContain(`${route.widthM}米为本版设计宽度`);
    expect(result.notes).toContain('签到迎宾区→宾客席位区先按 1.2 米给出可调整草案，目标 2 米尚未满足。');
  });

  it('完全堵死时不新增通路，只留连接意图，并写明不是可行走路线', async () => {
    const result = await run({ hardBlocks: [square(18, 0, 2, 30)] });
    expect(result.plan.routes).toEqual([]);
    const annotations = result.plan.annotations ?? [];
    expect(annotations).toHaveLength(2);
    expect(annotations[0]).toMatchObject({ kind: 'line', name: '待调整连接：签到迎宾区→宾客席位区', color: '#96651f' });
    expect(annotations[0]!.notes).toContain('不是可行走路线，不用于人群和岗位路径');
    expect(annotations[1]).toMatchObject({ kind: 'note', name: '连接意图说明' });
    expect(annotations[1]!.notes).toContain('不是通行结论');
    expect(result.notes).toContain('1 处暂未贯通，已用说明线标在画布上；这些线不是可行走路线，其余可用部分保留，可继续用聊天修改。');
  });
});

describe('draftZoneCirculation 不该动的物料', () => {
  it('fixedFacilityIds 里的物料原地不动，挪动数如实报 0', async () => {
    const plan = corridorPlan();
    const result = await draftZoneCirculation({
      plan,
      hardBlocks: [],
      signal: new AbortController().signal,
      fixedFacilityIds: new Set(['f-1']),
    });
    expect(result.plan.facilities[0]!.position).toEqual({ x: 15, y: 1.5 });
    expect(result.notes[0]).toContain('调整 0 件可移动物料');
  });

  it('备注里写了「固定」的物料不挪', async () => {
    const plan = corridorPlan({ notes: '固定在原地' });
    const result = await draftZoneCirculation({ plan, hardBlocks: [], signal: new AbortController().signal });
    expect(result.plan.facilities[0]!.position).toEqual({ x: 15, y: 1.5 });
    expect(result.notes[0]).toContain('调整 0 件可移动物料');
  });

  it('宴席桌（banquet 分配键）不挪', async () => {
    const plan = corridorPlan({ allocationKey: 'banquet-3' });
    const result = await draftZoneCirculation({ plan, hardBlocks: [], signal: new AbortController().signal });
    expect(result.plan.facilities[0]!.position).toEqual({ x: 15, y: 1.5 });
    expect(result.notes[0]).toContain('调整 0 件可移动物料');
  });

  it('没有分配键也不是复用物料的物件不算可移动', async () => {
    const plan = corridorPlan({ allocationKey: undefined, notes: '现场既有' });
    const result = await draftZoneCirculation({ plan, hardBlocks: [], signal: new AbortController().signal });
    expect(result.plan.facilities[0]!.position).toEqual({ x: 15, y: 1.5 });
    expect(result.notes[0]).toContain('调整 0 件可移动物料');
  });
});

describe('draftZoneCirculation 输入安全', () => {
  it('已取消的信号直接抛，不产出半截方案', async () => {
    const controller = new AbortController();
    controller.abort();
    const plan = basePlan();
    const before = JSON.stringify(plan);
    await expect(run({ plan, signal: controller.signal })).rejects.toThrow();
    expect(JSON.stringify(plan)).toBe(before);
  });

  it('不污染输入方案：原 plan 不变，新增通路落在返回的新对象上', async () => {
    const plan = basePlan();
    const before = JSON.stringify(plan);
    const result = await run({ plan });
    expect(JSON.stringify(plan)).toBe(before);
    expect(plan.routes).toHaveLength(0);
    expect(result.plan.routes).toHaveLength(1);
    expect(result.plan).not.toBe(plan);
    expect(result.plan.routes).not.toBe(plan.routes);
  });
});
