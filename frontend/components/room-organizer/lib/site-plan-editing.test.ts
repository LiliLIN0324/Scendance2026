import { describe, expect, it } from 'vitest';
import { PLANNING_ZONE_COLORS } from '@/lib/outdoor-plan-tokens';
import { planPointSchema, planZoneSemantics } from '../../../../supabase/functions/_shared/site-plan';
import { createStarterOutdoorPlan } from './outdoor-project-store';
import {
  PLAN_COORDINATE_LIMIT_M,
  PLAN_MIN_BOUNDARY_AREA_M2,
  PLAN_MIN_ZONE_AREA_M2,
  PLAN_RING_MAX_VERTICES,
  buildZone,
  checkBoundaryRing,
  checkPlanRing,
  defaultZoneColor,
  insertRingVertex,
  moveRingVertex,
  planCoordinateRangeIssue,
  planZoneFillAlpha,
  planZoneIssues,
  planZonesOverlap,
  removeRingVertex,
  zoneOutsideBoundaryIssue,
  zoneSemanticsAlignedWithContract,
} from './site-plan-editing';
import type { PlanFacility, PlanPoint, PlanWall, PlanWorker } from '../../../../supabase/functions/_shared/site-plan';

const rect = (x0: number, y0: number, w: number, h: number): PlanPoint[] => [
  { x: x0, y: y0 },
  { x: x0 + w, y: y0 },
  { x: x0 + w, y: y0 + h },
  { x: x0, y: y0 + h },
];
const BOUNDARY = rect(0, 0, 200, 120); // 24,000 m²

describe('site plan editing: boundary ring (H2-b)', () => {
  it('accepts the 200×120 m boundary and keeps 24,000 m²', () => {
    const check = checkBoundaryRing(BOUNDARY);
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.areaM2).toBeCloseTo(24000, 6);
  });

  it('rejects fewer than 3 vertices', () => {
    const check = checkBoundaryRing([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.issue.code).toBe('too-few-vertices');
  });

  it('rejects coincident adjacent vertices', () => {
    const check = checkBoundaryRing([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.issue.code).toBe('duplicate-vertex');
  });

  it('rejects a self-intersecting bowtie', () => {
    const bowtie: PlanPoint[] = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    ];
    const check = checkBoundaryRing(bowtie);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.issue.code).toBe('self-intersection');
  });

  it('小场地（约 38.7 m²）可以直接提交，不再被老下限挡住', () => {
    // 2026-11-15 用户实测：约 38.7 m² 的场地一点就报「面积太小，下限 100 m²」，边界根本没发改。
    const userSite = rect(0, 0, 6.2, 6.24); // ≈ 38.7 m²
    const check = checkBoundaryRing(userSite);
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.areaM2).toBeCloseTo(38.7, 1);
  });

  it('只挡真正的退化形状（2 m × 2 m 以下）', () => {
    const tiny = rect(0, 0, 1, 1); // 1 m²
    const check = checkBoundaryRing(tiny);
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.issue.code).toBe('area-below-min');
      expect(check.issue.message).toContain('下限 4 m²');
    }
    expect(PLAN_MIN_BOUNDARY_AREA_M2).toBe(4);
  });

  it('rejects rings above the 64-vertex contract limit', () => {
    // 65 顶点凸圆环：间距约 9.7 m（不触发重合），不自交，面积足够大——只卡顶点数。
    const circle: PlanPoint[] = [];
    for (let i = 0; i < PLAN_RING_MAX_VERTICES + 1; i++) {
      const angle = (i / (PLAN_RING_MAX_VERTICES + 1)) * Math.PI * 2;
      circle.push({ x: Math.cos(angle) * 100, y: Math.sin(angle) * 100 });
    }
    const check = checkPlanRing(circle, PLAN_MIN_BOUNDARY_AREA_M2, '场地边界');
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.issue.code).toBe('too-many-vertices');
  });
});

describe('site plan editing: vertex editing (H2-b)', () => {
  it('moves a vertex and recomputes the area', () => {
    const moved = moveRingVertex(BOUNDARY, 0, { x: -50, y: -50 });
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.value[0]).toEqual({ x: -50, y: -50 });
      // 梯形：(250+200)/2 * (120+50)... 直接用鞋带复算——面积只增不减。
      let sum = 0;
      for (let i = 0; i < moved.value.length; i++) {
        const a = moved.value[i]!;
        const b = moved.value[(i + 1) % moved.value.length]!;
        sum += a.x * b.y - b.x * a.y;
      }
      expect(Math.abs(sum) / 2).toBeGreaterThan(24000);
    }
  });

  it('rejects a move that collapses onto a neighbour', () => {
    const moved = moveRingVertex(BOUNDARY, 0, { x: 200, y: 0 });
    expect(moved.ok).toBe(false);
    if (!moved.ok) expect(moved.issue.code).toBe('duplicate-vertex');
  });

  it('rejects a move that makes the ring self-intersect', () => {
    // (0,0) 拖到 (300,-10)：边 (0,120)-(300,-10) 穿过右边界 (200,0)-(200,120)。
    const moved = moveRingVertex(BOUNDARY, 0, { x: 300, y: -10 });
    expect(moved.ok).toBe(false);
    if (!moved.ok) expect(moved.issue.code).toBe('self-intersection');
  });

  it('rejects out-of-range vertex index and non-finite coordinates', () => {
    expect(moveRingVertex(BOUNDARY, 4, { x: 1, y: 1 }).ok).toBe(false);
    expect(moveRingVertex(BOUNDARY, 0, { x: Number.NaN, y: 1 }).ok).toBe(false);
  });

  it('inserts a midpoint on an edge without changing the area', () => {
    const inserted = insertRingVertex(BOUNDARY, 0, { x: 100, y: 0 });
    expect(inserted.ok).toBe(true);
    if (inserted.ok) {
      expect(inserted.value).toHaveLength(5);
      let sum = 0;
      for (let i = 0; i < inserted.value.length; i++) {
        const a = inserted.value[i]!;
        const b = inserted.value[(i + 1) % inserted.value.length]!;
        sum += a.x * b.y - b.x * a.y;
      }
      expect(Math.abs(sum) / 2).toBeCloseTo(24000, 6);
    }
  });

  it('rejects insertion beyond the vertex limit and bad edge index', () => {
    expect(insertRingVertex(BOUNDARY, 7, { x: 0, y: 0 }).ok).toBe(false);
    expect(insertRingVertex(BOUNDARY, -1, { x: 0, y: 0 }).ok).toBe(false);
  });

  it('removes a vertex from a 4-ring and refuses to go below 3', () => {
    const removed = removeRingVertex(BOUNDARY, 0);
    expect(removed.ok).toBe(true);
    if (removed.ok) expect(removed.value).toHaveLength(3);
    const triangle = removed.ok ? removed.value : [];
    expect(removeRingVertex(triangle, 0).ok).toBe(false);
  });

  it('rejects removal with a bad index', () => {
    expect(removeRingVertex(BOUNDARY, -1).ok).toBe(false);
    expect(removeRingVertex(BOUNDARY, 9).ok).toBe(false);
  });
});

describe('site plan editing: zone boundary containment (H2-b)', () => {
  // 带凹口的 L 形边界：底条 y∈[0,40] 全宽 + 左塔 x∈[0,60]；凹口 [80,120]×[15,40] 为场外。
  const NOTCHED: PlanPoint[] = [
    { x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 40 }, { x: 120, y: 40 },
    { x: 120, y: 15 }, { x: 80, y: 15 }, { x: 80, y: 40 }, { x: 0, y: 40 },
  ];

  it('passes a fully contained zone and a zone touching the boundary edge', () => {
    expect(zoneOutsideBoundaryIssue(rect(10, 10, 50, 20), BOUNDARY)).toBeNull();
    // 贴边内沿：分区底边与场地底边共线——不算越界。
    expect(zoneOutsideBoundaryIssue(rect(0, 0, 40, 30), BOUNDARY)).toBeNull();
  });

  it('flags a zone vertex outside the boundary', () => {
    const issue = zoneOutsideBoundaryIssue(rect(180, 100, 40, 30), BOUNDARY);
    expect(issue?.code).toBe('out-of-boundary');
    expect(issue?.at).toBeDefined();
  });

  it('flags a zone whose edge pokes into an outside notch while all vertices stay inside', () => {
    const zone = rect(60, 10, 80, 10); // y∈[10,20]，横边穿过凹口
    const issue = zoneOutsideBoundaryIssue(zone, NOTCHED);
    expect(issue?.code).toBe('out-of-boundary');
  });
});

describe('site plan editing: zone overlap (H2-b)', () => {
  it('detects overlapping, contained zones; accepts separated and edge-adjacent ones', () => {
    expect(planZonesOverlap(rect(0, 0, 40, 30), rect(20, 10, 40, 30))).toBe(true);
    expect(planZonesOverlap(rect(0, 0, 40, 30), rect(10, 10, 10, 10))).toBe(true); // 包含
    expect(planZonesOverlap(rect(0, 0, 40, 30), rect(100, 100, 20, 10))).toBe(false); // 分离
    expect(planZonesOverlap(rect(0, 0, 40, 30), rect(40, 0, 20, 30))).toBe(false); // 共边相邻
  });

  it('flags coincident and inscribed rings that the vertex probes cannot see', () => {
    // 完全重合：顶点全落在对方边上，顶点探针与严格穿越都看不到。
    // R0 复现（活动分区配方计划）：同用途分区因此叠在同一格位，摊位区与餐饮区逐位相同。
    expect(planZonesOverlap(rect(10, 10, 20, 15), rect(10, 10, 20, 15))).toBe(true);
    // 顶点顺序与起点不同、同一块地：仍是重合。
    expect(planZonesOverlap(rect(0, 0, 20, 10), [{ x: 20, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }, { x: 20, y: 0 }])).toBe(true);
    // 内接：方块里的菱形，四个顶点都在方块边上。
    expect(planZonesOverlap(rect(0, 0, 20, 20), [{ x: 10, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 20 }, { x: 0, y: 10 }])).toBe(true);
    // 等大但贴边错开两格（共边相邻）：包围盒不同，不算重合。
    expect(planZonesOverlap(rect(0, 0, 20, 20), rect(20, 0, 20, 20))).toBe(false);
    // 包围盒相套但小环伸到大环凹口里（L 形与其补角）：面积不等、大环非凸，不算重叠。
    const lShape = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 20 }, { x: 0, y: 20 }];
    const notch = rect(10, 10, 10, 10);
    expect(planZonesOverlap(lShape, notch)).toBe(false);
    expect(planZonesOverlap(notch, lShape)).toBe(false);
  });
});

describe('site plan editing: plan zone issues (H2-b)', () => {
  it('lists out-of-boundary and pairwise overlaps with zone names, in stable order', () => {
    const issues = planZoneIssues({
      boundary: BOUNDARY,
      zones: [
        { id: 'z1', name: '越界区', polygon: rect(180, 100, 40, 30) },
        { id: 'z2', name: '甲', polygon: rect(0, 0, 40, 30) },
        { id: 'z3', name: '乙', polygon: rect(20, 10, 40, 30) },
      ],
    });
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatchObject({ zoneId: 'z1', zoneName: '越界区' });
    expect(issues[0]!.issue.code).toBe('out-of-boundary');
    expect(issues[1]).toMatchObject({ zoneId: 'z2', zoneName: '甲', otherZoneName: '乙' });
    expect(issues[1]!.issue.code).toBe('zones-overlap');
  });

  it('returns nothing for a clean plan', () => {
    expect(planZoneIssues({
      boundary: BOUNDARY,
      zones: [{ id: 'z1', name: '观众区', polygon: rect(10, 10, 50, 20) }],
    })).toEqual([]);
  });
});

describe('site plan editing: buildZone (H2-b)', () => {
  it('builds a zone with the semantic default colour and empty notes', () => {
    const result = buildZone({ semantic: 'medical', name: '医疗点', polygon: rect(10, 10, 20, 15) }, BOUNDARY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.color).toBe(PLANNING_ZONE_COLORS.medical);
      expect(result.value.notes).toBe('');
      expect(result.value.opacity).toBeUndefined();
      expect(result.issues ?? []).toEqual([]);
    }
  });

  it('keeps an explicit opacity and id when provided', () => {
    const result = buildZone(
      { semantic: 'vip', name: 'VIP 区', polygon: rect(10, 10, 20, 15), opacity: 0.4, id: '00000000-0000-4000-8000-0000000000ff' },
      BOUNDARY,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.opacity).toBe(0.4);
      expect(result.value.id).toBe('00000000-0000-4000-8000-0000000000ff');
    }
  });

  it('blocks degenerate and self-intersecting submissions', () => {
    const tiny = buildZone({ semantic: 'queue', name: '排队区', polygon: rect(0, 0, 0.5, 0.5) }, BOUNDARY);
    expect(tiny.ok).toBe(false);
    if (!tiny.ok) expect(tiny.issue.code).toBe('area-below-min');

    const bowtie = buildZone({
      semantic: 'queue',
      name: '排队区',
      polygon: [{ x: 0, y: 0 }, { x: 30, y: 30 }, { x: 30, y: 0 }, { x: 0, y: 30 }],
    }, BOUNDARY);
    expect(bowtie.ok).toBe(false);
    if (!bowtie.ok) expect(bowtie.issue.code).toBe('self-intersection');
  });

  it('allows out-of-boundary submission but reports the issue (蓝图口径)', () => {
    const result = buildZone({ semantic: 'parking', name: '停车区', polygon: rect(180, 100, 40, 30) }, BOUNDARY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.issues?.some(i => i.code === 'out-of-boundary')).toBe(true);
    }
  });

  it('reports overlap with existing zones', () => {
    const existing = [{ id: 'z1', name: '观众区', polygon: rect(0, 0, 40, 30) }];
    const result = buildZone({ semantic: 'queue', name: '排队区', polygon: rect(20, 10, 40, 30) }, BOUNDARY, existing);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.issues?.some(i => i.code === 'zones-overlap')).toBe(true);
    }
  });
});

describe('site plan editing: zone styling helpers (H2-b)', () => {
  it('fills alpha from explicit opacity or the token default, clamped to the band', () => {
    expect(planZoneFillAlpha({})).toBe(0.22);
    expect(planZoneFillAlpha({ opacity: 0.35 })).toBe(0.35);
    expect(planZoneFillAlpha({ opacity: 0.01 })).toBe(0.05);
    expect(planZoneFillAlpha({ opacity: 0.9 })).toBe(0.6);
  });

  it('covers every contract semantic with a colour (tokens ↔ 契约不漂移)', () => {
    expect(zoneSemanticsAlignedWithContract(planZoneSemantics)).toBe(true);
    expect(zoneSemanticsAlignedWithContract(['stage', 'audience'])).toBe(false);
    for (const semantic of planZoneSemantics) {
      expect(defaultZoneColor(semantic)).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});

describe('site plan editing: 坐标系范围闸（±5000 m，2026-12-05 真机走查缺陷）', () => {
  it('本层上限与契约 planPointSchema 同口径（±5000 可落盘，±5001 被契约拒绝）', () => {
    expect(PLAN_COORDINATE_LIMIT_M).toBe(5000);
    expect(planPointSchema.safeParse({ x: PLAN_COORDINATE_LIMIT_M, y: -PLAN_COORDINATE_LIMIT_M }).success).toBe(true);
    expect(planPointSchema.safeParse({ x: PLAN_COORDINATE_LIMIT_M + 1, y: 0 }).success).toBe(false);
    expect(planPointSchema.safeParse({ x: 0, y: -PLAN_COORDINATE_LIMIT_M - 1 }).success).toBe(false);
  });

  it('概览缩放下圈出的越界红线：拒绝提交并指出越界点，不再让坏 plan 流到保存层', () => {
    const ring = rect(-9000, -9000, 18000, 18000);
    const check = checkBoundaryRing(ring);
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.issue.code).toBe('out-of-range');
      expect(check.issue.at).toEqual(ring[0]);
      expect(check.issue.message).toContain('±5000 m');
    }
  });

  it('整环刚好贴住上限仍可提交；分区环同样受范围约束', () => {
    expect(checkBoundaryRing(rect(-5000, -5000, 200, 120)).ok).toBe(true);
    const zone = checkPlanRing(rect(4900, 0, 200, 100), PLAN_MIN_ZONE_AREA_M2, '分区');
    expect(zone.ok).toBe(false);
    if (!zone.ok) expect(zone.issue.code).toBe('out-of-range');
  });

  it('顶点拖出/插入出范围同样被拒（移动、插入、删除都走整环复验）', () => {
    const moved = moveRingVertex(BOUNDARY, 0, { x: -6000, y: 0 });
    expect(moved.ok).toBe(false);
    if (!moved.ok) expect(moved.issue.code).toBe('out-of-range');
    const inserted = insertRingVertex(BOUNDARY, 0, { x: 0, y: 7000 });
    expect(inserted.ok).toBe(false);
    if (!inserted.ok) expect(inserted.issue.code).toBe('out-of-range');
  });

  it('NaN / Infinity 顶点按越界处理（契约只收有限数，落盘同样会抛）', () => {
    const nan = checkBoundaryRing([{ x: Number.NaN, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }]);
    expect(nan.ok).toBe(false);
    if (!nan.ok) expect(nan.issue.code).toBe('out-of-range');
    const infinite = checkBoundaryRing([{ x: 0, y: 0 }, { x: Number.POSITIVE_INFINITY, y: 0 }, { x: 0, y: 100 }]);
    expect(infinite.ok).toBe(false);
    if (!infinite.ok) expect(infinite.issue.code).toBe('out-of-range');
  });

  it('整份 plan 的范围闸：红线在范围内但自动外扩的设计范围越界也能拦住', () => {
    const base = createStarterOutdoorPlan();
    expect(planCoordinateRangeIssue(base)).toBeNull();
    const inRange = { ...base, boundary: rect(4800, 0, 100, 100), designScope: rect(4700, -100, 300, 300) };
    expect(planCoordinateRangeIssue(inRange)).toBeNull();
    const scopeOut = { ...base, boundary: rect(4950, 0, 40, 40), designScope: rect(4850, -100, 300, 300) };
    const issue = planCoordinateRangeIssue(scopeOut);
    expect(issue?.code).toBe('out-of-range');
    expect(issue?.message).toContain('设计范围');
  });

  it('整份 plan 的范围闸：设施/人员/墙体越界都点名报出', () => {
    const base = createStarterOutdoorPlan();
    const facility: PlanFacility = {
      id: '11111111-1111-4111-8111-111111111111',
      templateId: 'ticket-office',
      name: '售票处',
      position: { x: 0, y: 9000 },
      rotationDeg: 0,
      size: { width: 3, depth: 2 },
      notes: '',
    };
    expect(planCoordinateRangeIssue({ ...base, facilities: [facility] })?.message).toContain('设施');
    const worker: PlanWorker = {
      id: '22222222-2222-4222-8222-222222222222',
      role: '安保',
      count: 2,
      position: { x: -9000, y: 0 },
      notes: '',
    };
    expect(planCoordinateRangeIssue({ ...base, workers: [worker] })?.message).toContain('人员');
    const wall: PlanWall = {
      id: '33333333-3333-4333-8333-333333333333',
      points: [{ x: 0, y: 0 }, { x: 9000, y: 0 }],
    };
    expect(planCoordinateRangeIssue({ ...base, walls: [wall] })?.message).toContain('墙体');
  });
});
