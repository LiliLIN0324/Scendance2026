import { describe, expect, it } from 'vitest';
import { reviseZoneLayout } from './zone-layout-revision';
import type { OutdoorBrief } from './outdoor-agent-contract';
import type { PlanPoint, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

/**
 * 分区局部调整是「用户说一句『展览区小一点』」的落地器：它自己决定挪谁、
 * 挪不动时退回草案而不是假装成功。此前完全没有直接测试。
 * 这里按分支钉：不猜目标 / 锁定不挪 / 面积与宽深 / 平移带动物料 /
 * 整场重排 / 放不下只出草案 / 中断。
 */
const ZONE_A = '11111111-1111-4111-8111-111111111111';
const ZONE_B = '22222222-2222-4222-8222-222222222222';
const FACILITY = '33333333-3333-4333-8333-333333333333';
const WORKER = '44444444-4444-4444-8444-444444444444';

const ring = (w: number, s: number, e: number, n: number): PlanPoint[] => [
  { x: w, y: s }, { x: e, y: s }, { x: e, y: n }, { x: w, y: n },
];

function area(polygon: PlanPoint[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function box(polygon: PlanPoint[]) {
  return {
    w: Math.min(...polygon.map((p) => p.x)),
    e: Math.max(...polygon.map((p) => p.x)),
    s: Math.min(...polygon.map((p) => p.y)),
    n: Math.max(...polygon.map((p) => p.y)),
  };
}

function basePlan(overrides: Partial<SitePlanData> = {}): SitePlanData {
  return {
    schemaVersion: 1,
    anchor: { lng: 120.085, lat: 30.215, crs: 'gcj-02', source: 'preset' },
    boundary: ring(0, 0, 30, 20),
    zones: [
      { id: ZONE_A, semantic: 'reserved', name: '展览区', polygon: ring(0, 0, 4, 4), notes: '' },
      { id: ZONE_B, semantic: 'stage', name: '舞台区', polygon: ring(4, 0, 10, 4), notes: '' },
    ],
    facilities: [{
      id: FACILITY,
      templateId: 'oneplan:scale:tent',
      name: '桁架 1',
      position: { x: 2, y: 2 },
      rotationDeg: 0,
      size: { width: 1, depth: 1 },
      zoneId: ZONE_A,
      notes: '',
    }],
    routes: [],
    nodes: [],
    workers: [{
      id: WORKER,
      role: '舞台监督',
      count: 1,
      position: { x: 7, y: 2 },
      zoneId: ZONE_B,
      notes: '',
    }],
    ...overrides,
  };
}

const brief = (zones: OutdoorBrief['zones'] = []): OutdoorBrief => ({ zones, items: [], people: [] });

const call = (edit: Parameters<typeof reviseZoneLayout>[0]['edit'], plan = basePlan(), zones: OutdoorBrief['zones'] = []) =>
  reviseZoneLayout({ plan, edit, brief: brief(zones), hardBlocks: [], signal: new AbortController().signal });

describe('reviseZoneLayout · 不替用户猜目标', () => {
  it('没点名分区时直接拒绝，不做隐式选择', async () => {
    await expect(call({ areaScale: 0.25 })).rejects.toThrow(/要改哪个分区/);
  });

  it('同名分区有两个时拒绝，不挑其中一个', async () => {
    const plan = basePlan({
      zones: [
        { id: ZONE_A, semantic: 'reserved', name: '展览区', polygon: ring(0, 0, 4, 4), notes: '' },
        { id: ZONE_B, semantic: 'reserved', name: '展览区', polygon: ring(4, 0, 10, 4), notes: '' },
      ],
    });
    await expect(call({ targetName: '展览区', areaScale: 0.25 }, plan)).rejects.toThrow(/要改哪个分区/);
  });
});

describe('reviseZoneLayout · 锁定不动', () => {
  it('分区自身写明锁定时原样返回，并说明先去解除锁定', async () => {
    const plan = basePlan({
      zones: [
        { id: ZONE_A, semantic: 'reserved', name: '展览区', polygon: ring(0, 0, 4, 4), notes: '已锁定，不可移动' },
        ...basePlan().zones.slice(1),
      ],
    });
    const result = await call({ targetId: ZONE_A, areaScale: 4 }, plan);
    expect(result.plan.zones).toEqual(plan.zones);
    expect(result.notes[0]).toMatch(/锁定/);
  });

  it('分区内物件写明锁定时，整个分区也不动', async () => {
    const plan = basePlan();
    plan.facilities[0]!.notes = '固定位置';
    const result = await call({ targetId: ZONE_A, areaScale: 4 }, plan);
    expect(result.plan.zones).toEqual(plan.zones);
    expect(result.notes[0]).toMatch(/锁定/);
  });
});

describe('reviseZoneLayout · 面积与宽深', () => {
  it('areaScale 走面积比，中心点不漂', async () => {
    const result = await call({ targetName: '展览区', areaScale: 0.25 });
    const zone = result.plan.zones.find((z) => z.id === ZONE_A)!;
    expect(area(zone.polygon)).toBeCloseTo(4, 6);
    const b = box(zone.polygon);
    expect((b.w + b.e) / 2).toBeCloseTo(2, 6);
    expect((b.s + b.n) / 2).toBeCloseTo(2, 6);
    expect(result.notes.join('')).toMatch(/已联动安排 1 件/);
  });

  it('给了宽深就按米精确落，不再叠面积比', async () => {
    const result = await call({ targetName: '展览区', areaScale: 100, widthM: 2, depthM: 3 });
    const b = box(result.plan.zones.find((z) => z.id === ZONE_A)!.polygon);
    expect(b.e - b.w).toBeCloseTo(2, 6);
    expect(b.n - b.s).toBeCloseTo(3, 6);
  });

  it('其余分区一个顶点都不动', async () => {
    const plan = basePlan();
    const result = await call({ targetId: ZONE_A, areaScale: 0.25 }, plan);
    expect(result.plan.zones.find((z) => z.id === ZONE_B)!.polygon).toEqual(plan.zones[1]!.polygon);
  });
});

describe('reviseZoneLayout · 平移带动物料', () => {
  it('整区北移后物料跟着进新圈，未受影响分区的人员原地不动', async () => {
    const result = await call({ targetName: '展览区', shiftNorthM: 6 });
    const zone = result.plan.zones.find((z) => z.id === ZONE_A)!;
    expect(box(zone.polygon).s).toBeCloseTo(6, 6);
    const facility = result.plan.facilities.find((f) => f.id === FACILITY)!;
    expect(facility).toBeDefined();
    expect(facility.position.y).toBeGreaterThanOrEqual(6);
    expect(facility.position.y).toBeLessThanOrEqual(10);
    expect(facility.position.x).toBeGreaterThanOrEqual(0);
    expect(facility.position.x).toBeLessThanOrEqual(4);
    const worker = result.plan.workers.find((w) => w.id === WORKER)!;
    expect(worker.zoneId).toBe(ZONE_B);
    expect(worker.position).toEqual({ x: 7, y: 2 });
  });

  it('人员被移出改后的圈时回落到新圈中心', async () => {
    const plan = basePlan();
    plan.facilities[0]!.position = { x: 3.5, y: 0.5 };
    plan.workers[0] = { ...plan.workers[0]!, position: { x: 0.5, y: 0.5 }, zoneId: ZONE_A };
    const result = await call({ targetId: ZONE_A, shiftNorthM: 6 }, plan);
    const worker = result.plan.workers.find((w) => w.id === WORKER)!;
    expect(worker.position.x).toBeCloseTo(2, 6);
    expect(worker.position.y).toBeCloseTo(8, 6);
    expect(result.notes.join('')).toMatch(/已联动安排/);
  });

  it('回落点正好压在物料上时不硬塞：整条改动退回草案，原布置完整保留', async () => {
    const plan = basePlan();
    plan.workers[0] = { ...plan.workers[0]!, position: { x: 0.5, y: 0.5 }, zoneId: ZONE_A };
    const result = await call({ targetId: ZONE_A, shiftNorthM: 6 }, plan);
    // 物料落在新圈中心，人员回落点与它重合 → validateWorkflowPlan 拒绝留人在区外/压物
    expect(result.notes.join('')).toMatch(/目标范围/);
    expect(result.plan.zones).toEqual(plan.zones);
    expect(result.plan.facilities).toEqual(plan.facilities);
    expect(result.plan.workers).toEqual(plan.workers);
    expect(result.plan.annotations?.length).toBe(2);
  });
});

describe('reviseZoneLayout · 整场重排', () => {
  it('relayout 保住分区身份，按方位码放且互不重叠、不出边界', async () => {
    const result = await call({ relayout: true }, basePlan(), [
      { name: '展览区', purpose: 'exhibition', environment: 'outdoor', position: 'west', evidence: '展览区放西边' },
      { name: '舞台区', purpose: 'performance', environment: 'outdoor', position: 'east', evidence: '舞台区放东边' },
    ]);
    const zones = result.plan.zones;
    expect(zones.map((z) => z.id).sort()).toEqual([ZONE_A, ZONE_B].sort());
    const [a, b] = [box(zones.find((z) => z.id === ZONE_A)!.polygon), box(zones.find((z) => z.id === ZONE_B)!.polygon)];
    for (const bx of [a, b]) {
      expect(bx.w).toBeGreaterThanOrEqual(0);
      expect(bx.s).toBeGreaterThanOrEqual(0);
      expect(bx.e).toBeLessThanOrEqual(30);
      expect(bx.n).toBeLessThanOrEqual(20);
    }
    expect(a.e).toBeLessThan(b.w);
    expect(result.notes.join('')).toMatch(/重新分配整个活动范围/);
    const worker = result.plan.workers.find((w) => w.id === WORKER)!;
    expect(worker.position.x).toBeGreaterThan(15);
  });

  it('重排后人员落在新分区里就不再挪', async () => {
    const result = await call({ relayout: true }, basePlan(), [
      { name: '展览区', purpose: 'exhibition', environment: 'outdoor', position: 'west', evidence: '展览区放西边' },
      { name: '舞台区', purpose: 'performance', environment: 'outdoor', position: 'east', evidence: '舞台区放东边' },
    ]);
    const zoneB = result.plan.zones.find((z) => z.id === ZONE_B)!;
    const worker = result.plan.workers.find((w) => w.id === WORKER)!;
    const b = box(zoneB.polygon);
    expect(worker.position.x).toBeGreaterThanOrEqual(b.w);
    expect(worker.position.x).toBeLessThanOrEqual(b.e);
  });
});

describe('reviseZoneLayout · 放不下只出草案', () => {
  it('物料塞不进新圈时保留原布置，另画目标范围并如实说明', async () => {
    const plan = basePlan();
    plan.facilities[0]!.size = { width: 8, depth: 8 };
    const result = await call({ targetId: ZONE_A, widthM: 1, depthM: 1 }, plan);
    expect(result.notes.join('')).toMatch(/尚待重新安排/);
    expect(result.plan.facilities).toEqual(plan.facilities);
    expect(result.plan.annotations?.length).toBe(2);
    expect(result.plan.annotations!.every((a) => a.notes.includes('尚未') || a.notes.includes('待完善'))).toBe(true);
  });
});

describe('reviseZoneLayout · 中断', () => {
  it('信号已中断时不继续排，直接抛 AbortError', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(reviseZoneLayout({
      plan: basePlan(), edit: { relayout: true }, brief: brief(), hardBlocks: [], signal: controller.signal,
    })).rejects.toThrow(/abort/i);
  });
});
