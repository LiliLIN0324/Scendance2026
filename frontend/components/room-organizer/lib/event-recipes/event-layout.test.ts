import { describe, expect, it } from 'vitest';
import { sitePlanDataSchema, type PlanPoint, type SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { validateWorkflowPlan } from '../outdoor-agent-planning';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { resolveQuantityDemands } from '../outdoor-quantity-params';
import { planPointInRing } from '../site-plan-editing';
import { OFFICIAL_ACTIVITY_IDS } from './activities';
import { buildEventLayout, fillExistingRecipeZones } from './event-layout';
import { buildSiteFrame } from './site-frame';

function plan(): SitePlanData {
  return { ...createStarterOutdoorPlan(), boundary: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 90 }, { x: 0, y: 90 }], zones: [], facilities: [], routes: [], workers: [], nodes: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'entry', name: '入口', position: { x: 60, y: 0 }, verification: 'user-confirmed', notes: '' }] };
}

/** 设施占地四角（按 rotationDeg 旋转；rotationDeg 是数学角）。 */
function rectCorners(cx: number, cy: number, width: number, depth: number, rotationDeg: number): PlanPoint[] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const halfW = width / 2;
  const halfD = depth / 2;
  return [[-halfW, -halfD], [halfW, -halfD], [halfW, halfD], [-halfW, halfD]]
    .map(([x, y]) => ({ x: cx + (x! * cos - y! * sin), y: cy + (x! * sin + y! * cos) }));
}

function zoneOf(result: { plan: SitePlanData }, name: string) {
  return result.plan.zones.find(zone => zone.name === name);
}

function reportZone(result: { report: { zones: Array<{ zoneName: string; target: number | null; actual: number; completion: string; gaps: string[]; unitCount: number }> } }, name: string) {
  return result.report.zones.find(zone => zone.zoneName === name);
}

describe('完整活动配方', () => {
  it.each(OFFICIAL_ACTIVITY_IDS)('%s 产生真实实体与逐区缺口，不修改原方案', async id => {
    const base = plan();
    const frozen = JSON.stringify(base);
    const result = await buildEventLayout({ plan: base, activity: { id, params: { guests: 120 }, rawText: '带手作和休息' }, noPaving: true, limits: { maxFacilities: 250 } });
    expect(result.plan.zones.length).toBeGreaterThan(0);
    expect(result.plan.facilities.length).toBeGreaterThan(0);
    expect(sitePlanDataSchema.safeParse(result.plan).success).toBe(true);
    expect(new Set(result.plan.facilities.map(item => item.id)).size).toBe(result.plan.facilities.length);
    expect(() => validateWorkflowPlan(base, result.plan)).not.toThrow();
    expect(JSON.stringify(base)).toBe(frozen);
    expect(result.report.zones.every(zone => zone.access === 'connected' || zone.completion !== 'complete')).toBe(true);
  });

  it('用户排除项覆盖活动默认分区，未知需求不降级为通用区', async () => {
    const result = await buildEventLayout({ plan: plan(), activity: { id: 'market' }, excluded: ['不要医疗', '不要卫生间'], noPaving: true });
    expect(result.plan.zones.some(zone => /医疗|卫生间/.test(zone.name))).toBe(false);
    const unknown = await buildEventLayout({ plan: plan(), activity: { id: null }, zoneRequests: [{ name: '未知航天操作区' }] });
    expect(unknown.plan.zones).toHaveLength(0);
    expect(unknown.report.gaps.join()).toContain('未找到');
  });

  it('只分区不擅自增加设施；同输入种子返回稳定身份', async () => {
    const input = { plan: plan(), activity: { id: 'market' }, zoneOnly: true, seed: 7 };
    const first = await buildEventLayout(input);
    const second = await buildEventLayout(input);
    expect(first.plan).toEqual(second.plan);
    expect(first.plan.facilities).toHaveLength(0);
    expect(first.rules).toEqual({});
  });

  it.each([
    ['调音区', 'zone-foh', 'carpet-charcoal'],
    ['用餐区', 'zone-dining', 'wood-warm-oak'],
    ['通道区', 'zone-queue', 'paving-warm-gray'],
    ['室外休闲区', 'zone-rest', 'grass-moss'],
  ])('配方新建%s的实际返回值带推荐铺地', async (name, recipe, materialId) => {
    const base = plan();
    const before = structuredClone(base);
    const result = await buildEventLayout({ plan: base, activity: { id: null }, zoneRequests: [{ name, recipe }], zoneOnly: true, seed: 19 });
    expect(result.plan.zones).toHaveLength(1);
    expect(result.plan.zones[0]!.groundSurface).toEqual({ materialId, rotationDeg: 0 });
    expect(result.plan.facilities).toEqual(base.facilities);
    expect(base).toEqual(before);
  });

  it('明确不铺地的新分区不再获得自动材质', async () => {
    const result = await buildEventLayout({ plan: plan(), activity: { id: null }, zoneRequests: [{ name: '用餐区', recipe: 'zone-dining' }], zoneOnly: true, noPaving: true, seed: 19 });
    expect(result.plan.zones).toHaveLength(1);
    expect(result.plan.zones[0]!.groundSurface).toBeNull();
  });

  it.each([
    { materialId: 'carpet-charcoal' as const, rotationDeg: 90 as const },
    null,
    undefined,
  ])('重复生成不覆盖旧地面，填充几何物料不受铺地影响：%j', async groundSurface => {
    const request = { activity: { id: null }, zoneRequests: [{ name: '用餐区', recipe: 'zone-dining' }], seed: 19 };
    const first = await buildEventLayout({ ...request, plan: plan(), zoneOnly: true });
    expect(first.plan.zones).toHaveLength(1);
    first.plan.zones[0]!.groundSurface = groundSurface;
    const before = structuredClone(first.plan);
    const repeated = await buildEventLayout({ ...request, plan: first.plan, zoneOnly: true });
    expect(repeated.plan).toEqual(before);
    expect(repeated.report.gaps.join()).toContain('该实例已经存在');
    const filled = await fillExistingRecipeZones({ ...request, plan: first.plan, noPaving: true, limits: { maxFacilities: 60 } });
    const barePlan = { ...first.plan, zones: first.plan.zones.map(zone => ({ ...zone, groundSurface: undefined })) };
    const bare = await fillExistingRecipeZones({ ...request, plan: barePlan, noPaving: true, limits: { maxFacilities: 60 } });
    expect(filled.plan.facilities.length).toBeGreaterThan(0);
    expect(filled.plan.facilities).toEqual(bare.plan.facilities);
    expect(filled.plan.routes).toEqual(bare.plan.routes);
    expect(filled.plan.zones.map(({ groundSurface: _surface, ...zone }) => zone)).toEqual(bare.plan.zones.map(({ groundSurface: _surface, ...zone }) => zone));
    expect(filled.plan.zones[0]!.groundSurface).toEqual(groundSurface);
    expect(first.plan).toEqual(before);
  });

  it('保留既有设施与非目标分区，仅填点名分区', async () => {
    const base = plan();
    base.zones.push({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: '手作区', semantic: 'reserved', purpose: 'service', polygon: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 35 }, { x: 10, y: 35 }], notes: '' });
    base.zones.push({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: '未选分区', semantic: 'reserved', polygon: [{ x: 60, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 35 }, { x: 60, y: 35 }], notes: '' });
    const result = await fillExistingRecipeZones({ plan: base, activity: { id: null }, zoneRequests: [{ name: '手作区' }], noPaving: true });
    // 只填点名区：其它区的每个字段都不动，点名区除新增的 recipe 生成身份外也不动。
    const withoutRecipe = result.plan.zones.map(({ recipe: _recipe, ...zone }) => zone);
    expect(withoutRecipe).toEqual(base.zones);
    expect(result.plan.zones.filter(zone => zone.recipe).map(zone => zone.id)).toEqual([base.zones[0]!.id]);
    expect(result.plan.facilities.length).toBeGreaterThan(0);
    expect(result.plan.facilities.every(item => item.zoneId === base.zones[0]!.id)).toBe(true);
  });

  it('保存的配方基线在刷新后仍保护用户删除与锁定', async () => {
    const first = await buildEventLayout({ plan: plan(), activity: { id: null }, zoneRequests: [{ name: '手作区' }], noPaving: true, limits: { maxFacilities: 80 } });
    const encoded = JSON.parse(JSON.stringify(first.plan)) as SitePlanData;
    expect(encoded.zones[0]!.recipe?.managed).toBeTruthy();
    const removed = encoded.facilities.find(item => item.allocationKey?.includes(':g'))!;
    expect(removed).toBeTruthy();
    encoded.facilities = encoded.facilities.filter(item => item.id !== removed.id);
    const locked = encoded.facilities.find(item => item.allocationKey?.includes(':g'))!;
    locked.locked = true;
    const lockedBefore = JSON.parse(JSON.stringify(locked));
    const result = await fillExistingRecipeZones({ plan: encoded, activity: { id: null }, noPaving: true, limits: { maxFacilities: 80 } });
    expect(result.plan.facilities.some(item => item.id === removed.id)).toBe(false);
    expect(result.plan.facilities.find(item => item.id === locked.id)).toEqual(lockedBefore);
  });

  it('道路与支路有真实宽度，不把所有区都标成已连接', async () => {
    const result = await buildEventLayout({ plan: plan(), activity: { id: 'market' }, noPaving: true, limits: { maxFacilities: 100 } });
    expect(result.plan.routes.some(route => route.purpose === 'road')).toBe(true);
    expect(result.report.roads.every(road => road.widthM > 0 && road.areaM2 > 0)).toBe(true);
    for (const zone of result.report.zones.filter(zone => zone.access === 'unconnected')) expect(zone.completion).not.toBe('complete');
  });

  it('凹形场地和硬障碍不由包围盒填平', async () => {
    const base = plan();
    base.boundary = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 30 }, { x: 40, y: 30 }, { x: 40, y: 80 }, { x: 0, y: 80 }];
    base.nodes[0]!.position = { x: 20, y: 0 };
    const result = await buildEventLayout({ plan: base, activity: { id: 'market' }, noPaving: true, limits: { maxFacilities: 100 }, hardBlocks: [[{ x: 10, y: 10 }, { x: 25, y: 10 }, { x: 25, y: 20 }, { x: 10, y: 20 }]] });
    expect(() => validateWorkflowPlan(base, result.plan)).not.toThrow();
    expect(sitePlanDataSchema.safeParse(result.plan).success).toBe(true);
  });

  it('没有核对入口时只记录候选朝向，不制造入口', () => {
    const base = { ...plan(), nodes: [] };
    const frame = buildSiteFrame(base);
    expect(frame.entrances[0]!.evidence).toBe('assumed');
    expect(frame.vehicleEntrances).toHaveLength(0);
    expect(frame.assumptions.length).toBeGreaterThan(0);
    expect(base.nodes).toHaveLength(0);
  });
});

describe('C2 数量目标：摊位数从入口到引擎', () => {
  it('V01：市集 40 摊、不给人数 → 引擎收到摊位目标 40，人数保持未知，实际生成 40 个完整摊位', async () => {
    const result = await buildEventLayout({
      plan: plan(),
      activity: { id: 'market', params: { exhibitors: 40 } },
      noPaving: true,
      limits: { maxFacilities: 600 },
    });
    const booths = result.report.zones.find(zone => zone.recipeId === 'zone-booths');
    expect(booths).toBeTruthy();
    expect(booths!.target).toBe(40);
    expect(booths!.actual).toBe(40);
    // 人数保持未知：不补默认客人数。
    expect(result.report.capacity.target).toBeNull();
    // 真的落成 40 个完整摊位单元（每个单元一件，不是设施件数充数）。
    const zone = zoneOf(result, booths!.zoneName)!;
    const units = result.plan.facilities.filter(item => item.zoneId === zone.id && item.allocationKey?.includes(':g'));
    expect(units).toHaveLength(40);
    expect(new Set(units.map(item => item.templateId)).size).toBe(1);
    // 参数与报告同步：分区绑定里存的就是 40。
    expect(zone.recipe?.params.count).toBe(40);
  });

  it('V03：数量改了，参数与报告同步，件数不二次相加', async () => {
    const first = await buildEventLayout({ plan: plan(), activity: { id: 'market', params: { exhibitors: 40 } }, noPaving: true, limits: { maxFacilities: 600 } });
    expect(reportZone(first, '摊位')!.target).toBe(40);
    expect(zoneOf(first, '摊位')!.recipe?.params.count).toBe(40);
    const second = await buildEventLayout({ plan: plan(), activity: { id: 'market', params: { exhibitors: 30 } }, noPaving: true, limits: { maxFacilities: 600 } });
    expect(reportZone(second, '摊位')!.target).toBe(30);
    expect(reportZone(second, '摊位')!.actual).toBe(30);
    expect(zoneOf(second, '摊位')!.recipe?.params.count).toBe(30);
  });

  it('V04：两个摊位区，全场 40，A 区 15 → 合计 40，A=15；不给每区都 40', async () => {
    const result = await buildEventLayout({
      plan: plan(),
      activity: { id: 'market', params: { exhibitors: 40 } },
      zoneRequests: [
        { name: '摊位区 A', recipe: 'zone-booths', count: 15 },
        { name: '摊位区 B', recipe: 'zone-booths' },
      ],
      noPaving: true,
      limits: { maxFacilities: 600 },
    });
    const a = reportZone(result, '摊位区 A')!;
    const b = reportZone(result, '摊位区 B')!;
    expect(a.target).toBe(15);
    expect(a.actual).toBe(15);
    expect(b.target).toBe(25);
    expect(b.actual).toBe(25);
    expect(a.actual + b.actual).toBe(40);
    expect(zoneOf(result, '摊位区 A')!.recipe?.params.count).toBe(15);
    expect(zoneOf(result, '摊位区 B')!.recipe?.params.count).toBe(25);
  });

  it('V04：明确分区之和超过全场目标时不静默改需求，产出澄清缺口', async () => {
    const result = await buildEventLayout({
      plan: plan(),
      activity: { id: 'market', params: { exhibitors: 40 } },
      zoneRequests: [
        { name: '摊位区 A', recipe: 'zone-booths', count: 45 },
        { name: '摊位区 B', recipe: 'zone-booths' },
      ],
      noPaving: true,
      limits: { maxFacilities: 600 },
    });
    expect(reportZone(result, '摊位区 A')!.target).toBe(45);
    expect(result.report.gaps.join('')).toContain('45');
    expect(result.report.gaps.join('')).toContain('40');
    // 冲突时未指定区不接手：不能偷偷按面积排满把总数撑大。
    expect(reportZone(result, '摊位区 B')).toBeUndefined();
  });

  it('V06：场地缩小放不下 40 个摊位 → 目标不改、实际如实报少、不越界不缩水', async () => {
    const small: SitePlanData = {
      ...plan(),
      boundary: [{ x: 0, y: 0 }, { x: 46, y: 0 }, { x: 46, y: 34 }, { x: 0, y: 34 }],
      nodes: [],
    };
    const result = await buildEventLayout({
      plan: small,
      activity: { id: 'market', params: { exhibitors: 40 } },
      noPaving: true,
      limits: { maxFacilities: 600 },
    });
    const booths = result.report.zones.find(zone => zone.recipeId === 'zone-booths');
    expect(booths).toBeTruthy();
    expect(booths!.target).toBe(40);
    expect(booths!.actual).toBeLessThan(40);
    expect(booths!.completion).not.toBe('complete');
    expect(booths!.gaps.join('')).toMatch(/目标|放不下|不足/);
    // 不越界：每件都整个落在自己分区内。
    const zone = zoneOf(result, booths!.zoneName)!;
    for (const facility of result.plan.facilities.filter(item => item.zoneId === zone.id)) {
      for (const corner of rectCorners(facility.position.x, facility.position.y, facility.size.width, facility.size.depth, facility.rotationDeg)) {
        expect(planPointInRing(corner, zone.polygon)).toBe(true);
      }
    }
    // 不缩水：摊位尺寸都还是目录里的真实尺寸，没有被压缩刷绿。
    const units = result.plan.facilities.filter(item => item.zoneId === zone.id && item.allocationKey?.includes(':g'));
    expect(new Set(units.map(item => `${item.size.width}x${item.size.depth}`)).size).toBe(1);
    // 必需组件没有为了刷绿被删掉。
    const required = booths!.components.filter(component => component.required);
    expect(required.length).toBeGreaterThan(0);
    for (const component of required) expect(component.status).not.toBe('missing-catalog');
  });

  it('V07：未指定 / 按面积排满 / 排除该用途三种含义在引擎里分开', async () => {
    // 未指定数量：不写 count 参数（配方缺省 = 按面积排满），也不当成「0 个」。
    const unspecified = await buildEventLayout({ plan: plan(), activity: { id: 'market' }, noPaving: true, limits: { maxFacilities: 200 } });
    expect(zoneOf(unspecified, '摊位')!.recipe?.params.count).toBeUndefined();
    expect(reportZone(unspecified, '摊位')!.target).toBeNull();

    // 明确要求按面积排满：写 count=0（配方里的「排满」语义），与「不要摊位」不是一回事。
    const fillArea = await buildEventLayout({
      plan: plan(),
      activity: { id: 'market' },
      quantity: resolveQuantityDemands({ brief: { items: [] }, message: '摊位区摆满' }),
      noPaving: true,
      limits: { maxFacilities: 200 },
    });
    expect(zoneOf(fillArea, '摊位')!.recipe?.params.count).toBe(0);
    expect(reportZone(fillArea, '摊位')!.target).toBeNull();

    // 排除该用途：摊位区不生成，绝不折成 count=0。
    const excluded = await buildEventLayout({ plan: plan(), activity: { id: 'market' }, excluded: ['不要摊位'], noPaving: true, limits: { maxFacilities: 200 } });
    expect(zoneOf(excluded, '摊位')).toBeUndefined();
    expect(excluded.report.excluded.join('')).toContain('booths');
    for (const zone of excluded.plan.zones) expect(zone.recipe?.params.count).not.toBe(0);
  });
});
