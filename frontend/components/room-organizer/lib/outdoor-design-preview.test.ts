/**
 * Agent 方案预览的纯函数护栏（2026-12-05 第十二批）。
 *
 * 为什么补：`buildDesignPlanPreview` / `designPreviewProjection` 是远端 8538f16d
 * 「show interactive plans before applying an Agent draft」新加的，零直接测试——
 * `outdoor-design-summary.test.ts` 8 例里没有一条断言 `summary.preview`，结果卡片的
 * React 套件也只渲染不校验数值。这个模块决定「用户点应用之前看到的那张图」：
 * 分区面积/设施数、动线长度与颜色、节点是否已核验、障碍要不要画，全在这里算。
 *
 * 钉住的口径（都是会让用户误判的）：
 * - 跨图层的两套方案绝不叠画成一张（返回 null，而不是画一张错的）；
 * - 节点「已核验」只认 `user-confirmed`，`map-evidenced` 不算；
 * - 动线颜色跟载体走（后勤 = 人车一起 = 金），自带色优先；
 * - 设施数只数落在本层、且 zoneId 命中该分区的；
 * - 障碍只在边界成形（≥3 点）时才画。
 */
import { describe, expect, it } from 'vitest';
import { PLANNING_ROUTE_KIND_COLORS, PLANNING_ZONE_COLORS } from '@/lib/outdoor-plan-tokens';
import type { PlanPoint, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import {
  DESIGN_PREVIEW_HEIGHT,
  DESIGN_PREVIEW_WIDTH,
  buildDesignPlanPreview,
  designPreviewProjection,
} from './outdoor-design-preview';

const square = (x: number, y: number, size: number): PlanPoint[] => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
];

const zone = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  semantic: 'audience' as const,
  notes: '',
  polygon: square(0, 0, 4),
  ...over,
});

const facility = (id: string, zoneId: string | undefined, over: Record<string, unknown> = {}) => ({
  id,
  templateId: 'oneplan:chair',
  name: `物料 ${id}`,
  position: { x: 1, y: 1 },
  rotationDeg: 0,
  size: { width: 0.5, depth: 0.55 },
  notes: '',
  ...(zoneId ? { zoneId } : {}),
  ...over,
});

const route = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'pedestrian' as const,
  name: `动线 ${id}`,
  points: [{ x: 0, y: 0 }, { x: 3, y: 4 }],
  oneWay: false,
  notes: '',
  ...over,
});

const node = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'entry' as const,
  name: `节点 ${id}`,
  position: { x: 2, y: 2 },
  notes: '',
  ...over,
});

const plan = (over: Partial<SitePlanData> = {}): SitePlanData => ({
  schemaVersion: 1,
  boundary: square(0, 0, 20),
  zones: [zone('z-1', '仪式观礼区')],
  facilities: [],
  routes: [],
  nodes: [],
  workers: [],
  ...over,
} as SitePlanData);

describe('buildDesignPlanPreview', () => {
  it('没有分区就不出预览——空方案不该画成一张空图', () => {
    expect(buildDesignPlanPreview(plan({ zones: [] }))).toBeNull();
  });

  it('分区跨图层时返回 null：两套独立方案不能叠画成一张', () => {
    const twoLevels = plan({
      levels: [
        { id: '00000000-0000-4000-8000-000000000000', name: '图层 1' },
        { id: '00000000-0000-4000-8000-000000000001', name: '图层 2' },
      ],
      zones: [
        zone('z-1', 'A 方案', { levelId: '00000000-0000-4000-8000-000000000000' }),
        zone('z-2', 'B 方案', { levelId: '00000000-0000-4000-8000-000000000001' }),
      ],
    });
    expect(buildDesignPlanPreview(twoLevels)).toBeNull();
  });

  it('按第一个分区所在图层过滤：别的图层的设施/动线/节点不进这张预览', () => {
    const other = '00000000-0000-4000-8000-000000000001';
    const mixed = plan({
      levels: [
        { id: '00000000-0000-4000-8000-000000000000', name: '图层 1' },
        { id: other, name: '图层 2' },
      ],
      zones: [zone('z-1', '本层区')],
      facilities: [facility('f-here', 'z-1'), facility('f-there', 'z-1', { levelId: other })],
      routes: [route('r-here'), route('r-there', { levelId: other })],
      nodes: [node('n-here'), node('n-there', { levelId: other })],
    });
    const preview = buildDesignPlanPreview(mixed)!;
    expect(preview.zones.map((item) => item.id)).toEqual(['z-1']);
    expect(preview.zones[0]!.facilityCount).toBe(1);
    expect(preview.routes.map((item) => item.id)).toEqual(['r-here']);
    expect(preview.nodes.map((item) => item.id)).toEqual(['n-here']);
  });

  it('分区面积现算，设施数只数 zoneId 命中该分区的（没归属的不摊给任何区）', () => {
    const preview = buildDesignPlanPreview(plan({
      zones: [zone('z-1', '仪式观礼区'), zone('z-2', '宴席区', { polygon: square(10, 0, 2) })],
      facilities: [
        facility('f1', 'z-1'),
        facility('f2', 'z-1'),
        facility('f3', 'z-2'),
        facility('f4', undefined),
        facility('f5', 'z-gone'),
      ],
    }))!;
    expect(preview.zones.map((item) => item.areaM2)).toEqual([16, 4]);
    expect(preview.zones.map((item) => item.facilityCount)).toEqual([2, 1]);
  });

  it('分区颜色：自带色优先，缺省回落 semantic 的规划色', () => {
    const preview = buildDesignPlanPreview(plan({
      zones: [
        zone('z-1', '自带色', { color: '#123456' }),
        zone('z-2', '缺省色', { semantic: 'stage' as const }),
      ],
    }))!;
    expect(preview.zones[0]!.color).toBe('#123456');
    expect(preview.zones[1]!.color).toBe(PLANNING_ZONE_COLORS.stage);
  });

  it('动线长度按折线现算，颜色跟载体走：后勤 = 人车一起 = 服务金，自带色优先', () => {
    const preview = buildDesignPlanPreview(plan({
      routes: [
        route('r-walk', { kind: 'pedestrian' as const, points: [{ x: 0, y: 0 }, { x: 3, y: 4 }] }),
        route('r-service', { kind: 'service' as const }),
        route('r-vehicle', { kind: 'vehicle' as const }),
        route('r-own', { kind: 'pedestrian' as const, color: '#abcdef' }),
      ],
    }))!;
    expect(preview.routes[0]!.lengthM).toBe(5);
    expect(preview.routes[0]!.color).toBe(PLANNING_ROUTE_KIND_COLORS.pedestrian);
    expect(preview.routes[1]!.color).toBe(PLANNING_ROUTE_KIND_COLORS.service);
    expect(preview.routes[2]!.color).toBe(PLANNING_ROUTE_KIND_COLORS.vehicle);
    expect(preview.routes[3]!.color).toBe('#abcdef');
  });

  it('节点「已核验」只认 user-confirmed：map-evidenced 与未标都不算', () => {
    const preview = buildDesignPlanPreview(plan({
      nodes: [
        node('n-confirmed', { verification: 'user-confirmed' }),
        node('n-map', { verification: 'map-evidenced' }),
        node('n-unverified', { verification: 'unverified' }),
        node('n-none'),
      ],
    }))!;
    expect(preview.nodes.map((item) => item.verified)).toEqual([true, false, false, false]);
  });

  it('障碍只在边界成形（≥3 点）且确实给了障碍时才画', () => {
    const obstacles = [square(2, 2, 1)];
    const withBoundary = buildDesignPlanPreview(plan(), obstacles)!;
    expect(withBoundary.routeObstacles).toEqual(obstacles);

    // 边界不足 3 点 = 还没围出场地，画障碍没有参照。
    expect(buildDesignPlanPreview(plan({ boundary: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }), obstacles)!.routeObstacles)
      .toBeUndefined();
    // 空障碍数组不写字段（保持可选字段缺省，而不是写一个空数组）。
    expect(buildDesignPlanPreview(plan(), [])!.routeObstacles).toBeUndefined();
    expect(buildDesignPlanPreview(plan())!.routeObstacles).toBeUndefined();
  });

  it('设计范围缺省为空数组，不把 undefined 漏给渲染层', () => {
    expect(buildDesignPlanPreview(plan())!.scope).toEqual([]);
    const scoped = buildDesignPlanPreview(plan({ designScope: square(1, 1, 2) }))!;
    expect(scoped.scope).toEqual(square(1, 1, 2));
  });

  it('边界原样透传，不因图层过滤被裁掉（边界跨层共享）', () => {
    const boundary = square(-5, -5, 30);
    expect(buildDesignPlanPreview(plan({ boundary }))!.boundary).toEqual(boundary);
  });
});

describe('designPreviewProjection', () => {
  it('一个点都没有时返回 null，不返回会把所有点投到 NaN 的函数', () => {
    expect(designPreviewProjection([])).toBeNull();
    expect(designPreviewProjection([
      { boundary: [], scope: [], zones: [], routes: [], nodes: [] },
    ])).toBeNull();
  });

  it('单方案：整体居中，y 轴翻转（北在上），四周留 16 padding', () => {
    const preview = buildDesignPlanPreview(plan({ boundary: square(0, 0, 20) }))!;
    const project = designPreviewProjection([preview])!;
    const topLeft = project({ x: 0, y: 0 });
    const bottomRight = project({ x: 20, y: 20 });
    // 宽高相等 → scale 由高度受限决定：(174 - 32) / 20 = 7.1
    expect(DESIGN_PREVIEW_WIDTH).toBe(320);
    expect(DESIGN_PREVIEW_HEIGHT).toBe(174);
    expect(topLeft.x).toBeCloseTo(DESIGN_PREVIEW_WIDTH / 2 - 10 * 7.1, 6);
    expect(topLeft.y).toBeCloseTo(DESIGN_PREVIEW_HEIGHT / 2 + 10 * 7.1, 6);
    // 北（y 大）在上：y 越大屏幕坐标越小。
    expect(bottomRight.y).toBeLessThan(topLeft.y);
    expect(bottomRight.x).toBeGreaterThan(topLeft.x);
  });

  it('A/B 两方案取并集外接框：两套方案共用一个投影，切换候选时画面不跳', () => {
    const a = buildDesignPlanPreview(plan({ boundary: square(0, 0, 10) }))!;
    const b = buildDesignPlanPreview(plan({ boundary: square(40, 0, 10) }))!;
    const both = designPreviewProjection([a, b])!;
    const onlyA = designPreviewProjection([a])!;
    const pxPerMeter = (project: (p: PlanPoint) => { x: number; y: number }, span: number) =>
      (project({ x: span, y: 0 }).x - project({ x: 0, y: 0 }).x) / span;

    // 合并外接框只能让比例变小（把 B 拉进画面），不能放大 A。
    expect(pxPerMeter(both, 50)).toBeLessThan(pxPerMeter(onlyA, 10));

    // 两套方案保持相对位置：各自中心不都被重新居中到画布中点——否则切换 A/B 画面会跳。
    expect(both({ x: 5, y: 5 }).x).not.toBeCloseTo(both({ x: 45, y: 5 }).x, 3);
    // 并集正好贴满 padding：最西点 = 16，最东点 = 320 - 16。
    expect(both({ x: 0, y: 0 }).x).toBeCloseTo(16, 6);
    expect(both({ x: 50, y: 0 }).x).toBeCloseTo(DESIGN_PREVIEW_WIDTH - 16, 6);

    // 同一个投影下 A 与 B 的每个角都落在画布内。
    for (const point of [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 40, y: 0 }, { x: 50, y: 10 }]) {
      const projected = both(point);
      expect(projected.x).toBeGreaterThanOrEqual(0);
      expect(projected.x).toBeLessThanOrEqual(DESIGN_PREVIEW_WIDTH);
      expect(projected.y).toBeGreaterThanOrEqual(0);
      expect(projected.y).toBeLessThanOrEqual(DESIGN_PREVIEW_HEIGHT);
    }
  });

  it('分区、动线、节点与设计范围都参与外接框，不只是边界', () => {
    const base = buildDesignPlanPreview(plan({ boundary: square(0, 0, 4) }))!;
    const withFarRoute = {
      ...base,
      routes: [{ id: 'r', name: '远端动线', points: [{ x: 100, y: 0 }, { x: 100, y: 1 }], color: '#000000', kind: 'pedestrian' as const, lengthM: 1 }],
    };
    const project = designPreviewProjection([withFarRoute])!;
    // 远端动线把外接框拉到 x=100，投影后仍在画布内（说明它被计入了）。
    const far = project({ x: 100, y: 0 });
    expect(far.x).toBeGreaterThan(project({ x: 4, y: 0 }).x);
    expect(far.x).toBeLessThanOrEqual(DESIGN_PREVIEW_WIDTH);
  });

  it('退化范围（只有一个点）不除零：比例由 max(extent,1) 兜住', () => {
    const single = {
      boundary: [] as PlanPoint[],
      scope: [] as PlanPoint[],
      zones: [],
      routes: [],
      nodes: [{ id: 'n', position: { x: 5, y: 5 }, name: '孤点', verified: false }],
    };
    const project = designPreviewProjection([single])!;
    const projected = project({ x: 5, y: 5 });
    expect(Number.isFinite(projected.x)).toBe(true);
    expect(Number.isFinite(projected.y)).toBe(true);
    expect(projected.x).toBeCloseTo(DESIGN_PREVIEW_WIDTH / 2, 6);
    expect(projected.y).toBeCloseTo(DESIGN_PREVIEW_HEIGHT / 2, 6);
  });
});
