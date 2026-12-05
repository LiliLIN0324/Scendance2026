import { describe, expect, it } from 'vitest';
import {
  planRouteKindLabels,
  planZoneSemanticLabels,
  planRouteLengthM,
  planRingAreaM2,
  routeCarrier,
  sitePlanDataSchema,
  sitePlanHash,
  sitePlanSnapshotSchema,
  type PlanNode,
  type SitePlanSnapshot,
} from '../supabase/functions/_shared/site-plan.ts';

function samplePlan() {
  return {
    schemaVersion: 1 as const,
    anchor: { lng: 120.1443, lat: 30.2459, crs: 'gcj-02' as const, source: 'picker' as const },
    boundary: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 120 },
      { x: 0, y: 120 },
    ],
    zones: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        semantic: 'audience' as const,
        name: '观众区',
        polygon: [
          { x: 10, y: 10 },
          { x: 90, y: 10 },
          { x: 90, y: 60 },
          { x: 10, y: 60 },
        ],
        color: '#aabbcc',
        notes: '',
      },
    ],
    facilities: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        templateId: 'tent-3x3',
        name: '摊位 A',
        position: { x: 120, y: 20 },
        rotationDeg: 0,
        size: { width: 3, depth: 3 },
        zoneId: '11111111-1111-4111-8111-111111111111',
        notes: '',
      },
    ],
    routes: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        kind: 'pedestrian' as const,
        name: '主入场动线',
        points: [
          { x: 0, y: 60 },
          { x: 60, y: 60 },
          { x: 60, y: 20 },
        ],
        oneWay: true,
        notes: '',
      },
    ],
    nodes: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        kind: 'entry' as const,
        name: '东门',
        position: { x: 0, y: 60 },
        notes: '',
      },
    ],
    workers: [
      {
        id: '55555555-5555-4555-8555-555555555555',
        role: '安保',
        count: 2,
        position: { x: 2, y: 58 },
        zoneId: '11111111-1111-4111-8111-111111111111',
        notes: '',
      },
    ],
  };
}

function sampleSnapshot(data = samplePlan()): SitePlanSnapshot {
  return {
    planId: '99999999-9999-4999-8999-999999999999',
    projectId: '88888888-8888-4888-8888-888888888888',
    revision: 3,
    updatedAt: '2026-11-10T05:10:00.000Z',
    data,
  };
}

describe('site plan contract', () => {
  it('round-trips a full snapshot through JSON without losing data', () => {
    const snapshot = sampleSnapshot();
    const restored = sitePlanSnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot)));
    expect(restored).toEqual(snapshot);
    expect(restored.data.zones[0].color).toBe('#aabbcc'); // 颜色统一小写
    expect(restored.data.routes[0].oneWay).toBe(true); // 默认值往返保留
    expect(restored.data.workers[0].notes).toBe('');
  });

  it('derives boundary area and route length from geometry', () => {
    const data = samplePlan();
    expect(planRingAreaM2(data.boundary)).toBeCloseTo(200 * 120, 9); // 24,000 m²
    expect(planRingAreaM2(data.zones[0].polygon)).toBeCloseTo(80 * 50, 9);
    expect(planRouteLengthM(data.routes[0].points)).toBeCloseTo(60 + 40, 9); // 60 m + 40 m
  });

  it('hashes the snapshot deterministically and distinguishes revisions', async () => {
    const a = await sitePlanHash(sampleSnapshot());
    const b = await sitePlanHash(sampleSnapshot());
    expect(a).toBe(b);
    expect(a).toHaveLength(64);
    const bumped = sampleSnapshot();
    bumped.revision = 4;
    expect(await sitePlanHash(bumped)).not.toBe(a);
    const moved = sampleSnapshot();
    moved.data.facilities[0].position = { x: 121, y: 20 };
    expect(await sitePlanHash(moved)).not.toBe(a);
  });

  it('rejects duplicate ids across entity collections', () => {
    const data = samplePlan();
    data.facilities.push({ ...data.facilities[0], id: data.zones[0].id });
    const result = sitePlanDataSchema.safeParse(data);
    expect(result.success).toBe(false);
  });

  it('rejects dangling zone references and degenerate geometry', () => {
    const dangling = samplePlan();
    dangling.workers[0].zoneId = '77777777-7777-4777-8777-777777777777';
    expect(sitePlanDataSchema.safeParse(dangling).success).toBe(false);

    const danglingNode = samplePlan();
    (danglingNode.nodes[0] as PlanNode).zoneId = '77777777-7777-4777-8777-777777777777';
    expect(sitePlanDataSchema.safeParse(danglingNode).success).toBe(false);

    const shortRoute = samplePlan();
    shortRoute.routes[0].points = [{ x: 0, y: 0 }];
    expect(sitePlanDataSchema.safeParse(shortRoute).success).toBe(false);

    const tinyBoundary = samplePlan();
    tinyBoundary.boundary = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    expect(sitePlanDataSchema.safeParse(tinyBoundary).success).toBe(false);

    const repeatedPoint = samplePlan();
    repeatedPoint.routes[0].points = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 5, y: 0 },
    ];
    expect(sitePlanDataSchema.safeParse(repeatedPoint).success).toBe(false);
  });

  it('rejects unknown semantics, kinds and anchor systems', () => {
    const badZone = samplePlan();
    (badZone.zones[0] as { semantic: string }).semantic = 'casino';
    expect(sitePlanDataSchema.safeParse(badZone).success).toBe(false);

    const badRoute = samplePlan();
    (badRoute.routes[0] as { kind: string }).kind = 'drone';
    expect(sitePlanDataSchema.safeParse(badRoute).success).toBe(false);

    const badAnchor = samplePlan();
    (badAnchor.anchor as { crs: string }).crs = 'wgs-84';
    expect(sitePlanDataSchema.safeParse(badAnchor).success).toBe(false);
  });

  it('accepts the preset anchor source (2026-11-11 默认锚点决策) and still rejects unknown sources', () => {
    const preset = samplePlan();
    (preset.anchor as { source: string }).source = 'preset';
    const parsed = sitePlanDataSchema.safeParse(preset);
    expect(parsed.success).toBe(true);

    const unknown = samplePlan();
    (unknown.anchor as { source: string }).source = 'guess';
    expect(sitePlanDataSchema.safeParse(unknown).success).toBe(false);
  });

  it('accepts out-of-Hangzhou global coordinates and rejects out-of-range lng/lat', () => {
    const remote = samplePlan();
    remote.anchor = { ...remote.anchor, lng: 119.79, lat: 28.65 }; // 浙西南异地，非杭州围栏
    expect(sitePlanDataSchema.safeParse(remote).success).toBe(true);

    const badLng = samplePlan();
    badLng.anchor = { ...badLng.anchor, lng: 181 };
    expect(sitePlanDataSchema.safeParse(badLng).success).toBe(false);

    const badLat = samplePlan();
    badLat.anchor = { ...badLat.anchor, lat: -91 };
    expect(sitePlanDataSchema.safeParse(badLat).success).toBe(false);
  });

  it('allows an empty boundary (2026-11-11 零边界起步：新草稿未画边界) and still rejects oversized rings', () => {
    const empty = samplePlan();
    (empty as { boundary: unknown }).boundary = [];
    const parsed = sitePlanDataSchema.safeParse(empty);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.boundary).toHaveLength(0);

    const oversize = samplePlan();
    (oversize as { boundary: unknown }).boundary = Array.from({ length: 65 }, (_, i) => ({ x: i, y: 0 }));
    expect(sitePlanDataSchema.safeParse(oversize).success).toBe(false);
  });

  it('keeps label dictionaries aligned with the enums', () => {
    const data = samplePlan();
    expect(Object.keys(planZoneSemanticLabels)).toContain(data.zones[0].semantic);
    expect(Object.keys(planRouteKindLabels)).toContain(data.routes[0].kind);
    expect(planZoneSemanticLabels.reserved).toBe('预留区');
    expect(planRouteKindLabels.service).toBe('后勤');
  });

  it('keeps zone opacity optional and round-trips it when present (H2-b)', () => {
    // 旧数据不带 opacity：解析成功且不虚构字段。
    const legacy = sitePlanDataSchema.parse(samplePlan());
    expect(legacy.zones[0].opacity).toBeUndefined();

    // 带透明度：往返逐字段保留（与颜色同一口径）。
    const styled = samplePlan();
    (styled.zones[0] as { opacity?: number }).opacity = 0.35;
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(styled)));
    expect(restored.zones[0].opacity).toBe(0.35);
  });

  it('keeps ground surfaces optional and round-trips material and orientation', () => {
    const legacy = sitePlanDataSchema.parse(samplePlan());
    expect(legacy.zones[0]).not.toHaveProperty('groundSurface');
    const plan = samplePlan();
    const groundSurface = { materialId: 'wood-warm-oak', rotationDeg: 90, scale: 4, opacity: 0.4 };
    const styled = { ...plan, zones: [{ ...plan.zones[0], groundSurface }] };
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(styled)));
    expect(restored.zones[0].groundSurface).toEqual(groundSurface);
    expect(restored.zones[0].polygon).toEqual(plan.zones[0].polygon);
    expect(restored.facilities).toEqual(plan.facilities);
  });

  it('round-trips explicit no-fill separately from automatic ground', () => {
    const plan = samplePlan();
    const cleared = { ...plan, zones: [{ ...plan.zones[0], groundSurface: null }] };
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(cleared)));
    expect(restored.zones[0]).toHaveProperty('groundSurface', null);
    expect(sitePlanDataSchema.parse(plan).zones[0]).not.toHaveProperty('groundSurface');
  });

  it.each([{ scale: 0.25, opacity: 0 }, { scale: 8, opacity: 1 }, {}])('accepts surface bounds and legacy omissions %j', values => {
    const plan = samplePlan();
    const groundSurface = { materialId: 'grass-moss', rotationDeg: 0, ...values };
    const parsed = sitePlanDataSchema.parse({ ...plan, zones: [{ ...plan.zones[0], groundSurface }] });
    expect(parsed.zones[0].groundSurface).toEqual(groundSurface);
  });

  it.each([
    ...[0, 0.24, 8.01, Infinity, NaN, '2'].map(scale => ({ materialId: 'grass-moss', rotationDeg: 0, scale })),
    ...[-0.01, 1.01, Infinity, NaN, '0.5'].map(opacity => ({ materialId: 'grass-moss', rotationDeg: 0, opacity })),
    { materialId: 'unknown', rotationDeg: 0 },
    { materialId: 'grass-moss', rotationDeg: 45 },
    { materialId: 'grass-moss', rotationDeg: 360 },
    { materialId: 'grass-moss' },
    { materialId: 'grass-moss', rotationDeg: 0, url: 'https://example.com/texture.webp' },
  ])('rejects unsupported ground surface values %j', groundSurface => {
    const plan = samplePlan();
    expect(sitePlanDataSchema.safeParse({
      ...plan, zones: [{ ...plan.zones[0], groundSurface }],
    }).success).toBe(false);
  });

  it('rejects zone opacity outside 0–1 (H2-b)', () => {
    const tooSolid = samplePlan();
    (tooSolid.zones[0] as { opacity?: number }).opacity = 1.5;
    expect(sitePlanDataSchema.safeParse(tooSolid).success).toBe(false);

    const negative = samplePlan();
    (negative.zones[0] as { opacity?: number }).opacity = -0.1;
    expect(sitePlanDataSchema.safeParse(negative).success).toBe(false);
  });

  it('keeps route node references optional and round-trips them when present (H2-d)', () => {
    // 旧数据不带端点引用：解析成功且不虚构字段（与 opacity 同口径）。
    const legacy = sitePlanDataSchema.parse(samplePlan());
    expect(legacy.routes[0].startNodeId).toBeUndefined();
    expect(legacy.routes[0].endNodeId).toBeUndefined();

    // 带端点引用且节点存在：往返逐字段保留。
    const linked = samplePlan();
    (linked.routes[0] as { startNodeId?: string }).startNodeId = '44444444-4444-4444-8444-444444444444';
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(linked)));
    expect(restored.routes[0].startNodeId).toBe('44444444-4444-4444-8444-444444444444');
    expect(restored.routes[0].endNodeId).toBeUndefined();
  });

  it('rejects route endpoint references to missing nodes (H2-d)', () => {
    const danglingStart = samplePlan();
    (danglingStart.routes[0] as { startNodeId?: string }).startNodeId = '66666666-6666-4666-8666-666666666666';
    expect(sitePlanDataSchema.safeParse(danglingStart).success).toBe(false);

    const danglingEnd = samplePlan();
    (danglingEnd.routes[0] as { endNodeId?: string }).endNodeId = '66666666-6666-4666-8666-666666666666';
    expect(sitePlanDataSchema.safeParse(danglingEnd).success).toBe(false);
  });

  it('keeps route color optional and round-trips it when present (2026-11-12 活动包赛道预设)', () => {
    // 旧数据不带 color：解析成功且不虚构字段（与 opacity / startNodeId 同口径）。
    const legacy = sitePlanDataSchema.parse(samplePlan());
    expect(legacy.routes[0].color).toBeUndefined();

    // 带主题色：小写化往返（与 zone/facility/worker 的 color 同口径）。
    const colored = samplePlan();
    (colored.routes[0] as { color?: string }).color = '#9E00FF';
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(colored)));
    expect(restored.routes[0].color).toBe('#9e00ff');

    // 非法色值照例拒绝。
    const badColor = samplePlan();
    (badColor.routes[0] as { color?: string }).color = 'purple';
    expect(sitePlanDataSchema.safeParse(badColor).success).toBe(false);
  });

  it('keeps measurements optional and round-trips them when present (H3-a)', () => {
    // 旧数据不带 measurements：解析成功且不虚构字段（与 opacity / startNodeId 同口径）。
    const legacy = sitePlanDataSchema.parse(samplePlan());
    expect(legacy.measurements).toBeUndefined();

    // 带固定测量：往返逐字段保留。
    const measured = samplePlan() as ReturnType<typeof samplePlan> & { measurements?: unknown };
    measured.measurements = [
      {
        id: '66666666-6666-4666-8666-666666666661',
        kind: 'distance',
        name: '距离 1',
        points: [{ x: 0, y: 0 }, { x: 3, y: 4 }],
        notes: '',
      },
      {
        id: '66666666-6666-4666-8666-666666666662',
        kind: 'area',
        name: '面积 1',
        points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
        notes: '',
      },
    ];
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(measured)));
    expect(restored.measurements).toHaveLength(2);
    expect(restored.measurements![0].points).toEqual([{ x: 0, y: 0 }, { x: 3, y: 4 }]);
    expect(restored.measurements![1].kind).toBe('area');
  });

  it('rejects malformed measurement geometry (H3-a)', () => {
    function withMeasurement(points: { x: number; y: number }[], kind: 'distance' | 'area' | 'path') {
      const data = samplePlan() as ReturnType<typeof samplePlan> & { measurements?: unknown };
      data.measurements = [{
        id: '66666666-6666-4666-8666-666666666663',
        kind,
        name: '测量 1',
        points,
        notes: '',
      }];
      return data;
    }

    // 距离口径是恰好 2 点。
    expect(sitePlanDataSchema.safeParse(withMeasurement([{ x: 0, y: 0 }], 'distance')).success).toBe(false);
    expect(sitePlanDataSchema.safeParse(withMeasurement(
      [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 6, y: 8 }],
      'distance',
    )).success).toBe(false);

    // 面积口径是至少 3 点闭合环。
    expect(sitePlanDataSchema.safeParse(withMeasurement([{ x: 0, y: 0 }, { x: 10, y: 0 }], 'area')).success).toBe(false);

    // 相邻重复顶点拒绝（与动线/边界同口径）。
    expect(sitePlanDataSchema.safeParse(withMeasurement(
      [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 0 }],
      'path',
    )).success).toBe(false);
  });
});

describe('vehicles（#118 方案 B 车辆集合）', () => {
  const vehicleId = '77777777-7777-4777-8777-777777777771';
  const vehicleRouteId = '88888888-8888-4888-8888-888888888881';

  function planWithVehicle(vehicle: Record<string, unknown>) {
    // Omit 掉 samplePlan 推断出的窄 kind 字面量类型，才能把 vehicle 路线混进同一条数组。
    const plan = samplePlan() as Omit<ReturnType<typeof samplePlan>, 'routes'> & {
      routes: { id: string; kind: string; name: string; points: { x: number; y: number }[]; oneWay: boolean; notes: string }[];
      vehicles?: unknown[];
    };
    plan.routes = [...plan.routes, {
      id: vehicleRouteId,
      kind: 'vehicle',
      name: '车行接驳线',
      points: [{ x: 0, y: 0 }, { x: 20, y: 0 }],
      oneWay: false,
      notes: '',
    }];
    plan.vehicles = [vehicle];
    return plan;
  }

  function sampleVehicle() {
    return {
      id: vehicleId,
      type: 'coach',
      count: 2,
      position: { x: 5, y: 5 },
      routeIds: [vehicleRouteId],
      modelSlug: 'car-park-and-road-vehicle-fleet-saloon-ad831b1f',
      color: '#AABBCC',
      notes: '',
    };
  }

  it('旧快照不带 vehicles：解析成功且不虚构字段（缺省 = 没有车）', () => {
    const legacy = sitePlanDataSchema.parse(samplePlan());
    expect(legacy.vehicles).toBeUndefined();
  });

  it('带 vehicles 往返逐字段保留，color 小写化与其它实体同口径', () => {
    const plan = planWithVehicle(sampleVehicle());
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(plan)));
    expect(restored.vehicles).toHaveLength(1);
    const vehicle = restored.vehicles![0];
    expect(vehicle.type).toBe('coach');
    expect(vehicle.count).toBe(2);
    expect(vehicle.routeIds).toEqual([vehicleRouteId]);
    expect(vehicle.modelSlug).toBe('car-park-and-road-vehicle-fleet-saloon-ad831b1f');
    expect(vehicle.color).toBe('#aabbcc');
  });

  it('车辆 id 与其它实体重复 → 拒（跨集合唯一）', () => {
    const plan = planWithVehicle({ ...sampleVehicle(), id: '11111111-1111-4111-8111-111111111111' });
    const result = sitePlanDataSchema.safeParse(plan);
    expect(result.success).toBe(false);
  });

  it('routeIds 指向人行线 → 拒（车只能挂车行线）；指向不存在的动线 → 拒', () => {
    const walkLine = planWithVehicle({ ...sampleVehicle(), routeIds: ['33333333-3333-4333-8333-333333333333'] });
    expect(sitePlanDataSchema.safeParse(walkLine).success).toBe(false);

    const missing = planWithVehicle({ ...sampleVehicle(), routeIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] });
    expect(sitePlanDataSchema.safeParse(missing).success).toBe(false);
  });

  it('count 0 / 100 → 拒（车数是 1–99 台，不占人数语义）', () => {
    expect(sitePlanDataSchema.safeParse(planWithVehicle({ ...sampleVehicle(), count: 0 })).success).toBe(false);
    expect(sitePlanDataSchema.safeParse(planWithVehicle({ ...sampleVehicle(), count: 100 })).success).toBe(false);
  });
});

describe('site plan price book and quote (2026-11-17)', () => {
  it('旧方案不带价格书和报价抬头，解析成功且不虚构字段', () => {
    const legacy = sitePlanDataSchema.parse(samplePlan());
    expect(legacy.priceBook).toBeUndefined();
    expect(legacy.quote).toBeUndefined();
    expect(legacy.facilities[0].unitPrice).toBeUndefined();
  });

  it('单价、价格书和报价抬头往返保留', () => {
    const plan = samplePlan();
    const priced = {
      ...plan,
      facilities: [{ ...plan.facilities[0], modelOverride: 'folding-chair', unitPrice: 88 }],
      priceBook: { 'folding-chair': 88 },
      quote: { projectName: '秋季发布会', client: '星河品牌部', validUntil: '2026-12-31', preparedBy: '幕景策划' },
    };
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(priced)));
    expect(restored.facilities[0].unitPrice).toBe(88);
    expect(restored.priceBook).toEqual({ 'folding-chair': 88 });
    expect(restored.quote).toEqual(priced.quote);
  });

  it('拒绝负单价、超长型号键和空报价字段', () => {
    const plan = samplePlan();
    expect(sitePlanDataSchema.safeParse({ ...plan, priceBook: { chair: -1 } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...plan, priceBook: { ['x'.repeat(161)]: 10 } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...plan, quote: { client: '' } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...plan, quote: { projectName: 'x'.repeat(121) } }).success).toBe(false);
  });
});

describe('site plan facility 档2/3 可选字段（2026-11-27）', () => {
  const facilityWith = (extra: Record<string, unknown>) => {
    const plan = samplePlan();
    return { ...plan, facilities: [{ ...plan.facilities[0], ...extra }] };
  };

  it('旧方案不带 heightM/locked/groupId/shape/finish，解析成功且不虚构字段', () => {
    const legacy = sitePlanDataSchema.parse(samplePlan());
    const f = legacy.facilities[0];
    expect(f.heightM).toBeUndefined();
    expect(f.locked).toBeUndefined();
    expect(f.groupId).toBeUndefined();
    expect(f.shape).toBeUndefined();
    expect(f.finish).toBeUndefined();
  });

  it('五字段往返保留', () => {
    const restored = sitePlanDataSchema.parse(
      JSON.parse(JSON.stringify(facilityWith({ heightM: 1.2, locked: true, groupId: 'A', shape: 'round', finish: 'linen' }))),
    );
    const f = restored.facilities[0];
    expect(f.heightM).toBeCloseTo(1.2, 9);
    expect(f.locked).toBe(true);
    expect(f.groupId).toBe('A');
    expect(f.shape).toBe('round');
    expect(f.finish).toBe('linen');
  });

  it('拒绝越界高度、非布尔锁定、空/超长分组号与非法枚举', () => {
    expect(sitePlanDataSchema.safeParse(facilityWith({ heightM: -1 })).success).toBe(false);
    expect(sitePlanDataSchema.safeParse(facilityWith({ heightM: 21 })).success).toBe(false);
    expect(sitePlanDataSchema.safeParse(facilityWith({ locked: 'yes' })).success).toBe(false);
    expect(sitePlanDataSchema.safeParse(facilityWith({ groupId: '' })).success).toBe(false);
    expect(sitePlanDataSchema.safeParse(facilityWith({ groupId: 'x'.repeat(61) })).success).toBe(false);
    expect(sitePlanDataSchema.safeParse(facilityWith({ shape: 'square' })).success).toBe(false);
    expect(sitePlanDataSchema.safeParse(facilityWith({ finish: 'wood' })).success).toBe(false);
  });
});

describe('site plan ground（B4 底图正源落 plan）', () => {
  const polygon = [
    { lng: 120.1413, lat: 30.2489 },
    { lng: 120.1433, lat: 30.2489 },
    { lng: 120.1433, lat: 30.2469 },
  ];
  const frame = { lng0: 120.1413, lat0: 30.2489, latMid: 30.2479, scale: 1, latSign: -1 as const };

  it('旧快照不带 ground：解析成功且不虚构字段', () => {
    const legacy = sitePlanDataSchema.parse(samplePlan());
    expect(legacy.ground).toBeUndefined();
  });

  it('带 ground 往返逐字段保留（图 / 透明度 / 定位 / 框 / 图源）', () => {
    const withGround = {
      ...samplePlan(),
      ground: {
        image: `data:image/png;base64,${'A'.repeat(64)}`,
        opacity: 0.94,
        satelliteRef: true,
        polygon,
        center: { lng: 120.1423, lat: 30.2479 },
        frame,
        source: 'amap-satellite' as const,
        capturedAt: '2026-11-25T06:00:00.000Z',
      },
    };
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(withGround)));
    expect(restored.ground).toEqual(withGround.ground);
  });

  it('只有定位没有图也合法（换设备重拼底图）', () => {
    const located = { ...samplePlan(), ground: { polygon, frame } };
    expect(sitePlanDataSchema.safeParse(located).success).toBe(true);
    expect(sitePlanDataSchema.parse(located).ground?.image).toBeUndefined();
  });

  it('拒绝越界透明度、过短环、未知图源和未知字段', () => {
    const base = { ...samplePlan() };
    expect(sitePlanDataSchema.safeParse({ ...base, ground: { opacity: 1.2 } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...base, ground: { polygon: polygon.slice(0, 2) } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...base, ground: { source: 'baidu' } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...base, ground: { imageUrl: 'https://x' } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...base, ground: { image: 'x'.repeat(8_000_001) } }).success).toBe(false);
  });
});

describe('site plan refs and scan（D6-1 顶层可选引用字段）', () => {
  it('旧快照不带 scan/operationsRef/planRef：解析成功且不虚构字段', () => {
    const legacy = sitePlanDataSchema.parse(samplePlan());
    expect(legacy.scan).toBeUndefined();
    expect(legacy.operationsRef).toBeUndefined();
    expect(legacy.planRef).toBeUndefined();
  });

  it('带三字段往返逐字段保留', () => {
    const withRefs = {
      ...samplePlan(),
      scan: { assetId: 'scan-asset-001', name: '入口广场实景' },
      operationsRef: 'op-record-001',
      planRef: 'plan-record-001',
    };
    const restored = sitePlanDataSchema.parse(JSON.parse(JSON.stringify(withRefs)));
    expect(restored.scan).toEqual(withRefs.scan);
    expect(restored.operationsRef).toBe(withRefs.operationsRef);
    expect(restored.planRef).toBe(withRefs.planRef);
  });

  it('scan 只有 assetId 也合法（name 可选）', () => {
    const withScan = { ...samplePlan(), scan: { assetId: 'scan-asset-002' } };
    const parsed = sitePlanDataSchema.parse(withScan);
    expect(parsed.scan?.name).toBeUndefined();
  });

  it('拒绝非法引用 id、扫描字段长度与未知字段', () => {
    const base = { ...samplePlan() };
    expect(sitePlanDataSchema.safeParse({ ...base, operationsRef: '' }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...base, planRef: 'x'.repeat(161) }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...base, scan: { assetId: '' } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...base, scan: { assetId: 'x'.repeat(161) } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...base, scan: { assetId: 'a', name: 'x'.repeat(81) } }).success).toBe(false);
    expect(sitePlanDataSchema.safeParse({ ...base, scan: { assetId: 'a', url: 'https://x' } }).success).toBe(false);
  });
});

describe('routeCarrier：载体单一决策点', () => {
  it('显式 carrier 优先于 kind 推断', () => {
    expect(routeCarrier({ carrier: 'trolley', kind: 'vehicle' })).toBe('trolley');
    expect(routeCarrier({ carrier: 'mixed', kind: 'pedestrian' })).toBe('mixed');
  });

  it('缺 carrier 时按 kind 推断：车辆、后勤混合、其余人行', () => {
    expect(routeCarrier({ kind: 'vehicle' })).toBe('vehicle');
    expect(routeCarrier({ kind: 'service' })).toBe('mixed');
    expect(routeCarrier({ kind: 'pedestrian' })).toBe('walk');
  });
});
