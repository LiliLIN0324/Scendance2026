/**
 * R2 验收：组合填充落在分区里、凹形不越界、缺件如实、身份稳定、上限可查。
 *
 * 口径（派工版 §5 R2 退出条件）：首批组合真实生成；凹形不越界；数量与容量一致；不修改输入 plan。
 */
import { describe, expect, it } from 'vitest';
import type { PlanPoint, PlanZone, SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { planPointInRing, planRingsOverlap } from '../site-plan-editing';
import { resolveCatalogRoles } from './r1/catalog-roles';
import { recipeFiller } from './r1/recipe-layout';
import { builtinRegistry, resolveComposition, resolveZoneRecipe } from './r1/registry';
import { recipeSlotOf } from './types';
import type { FillZoneContext, ZoneRecipeDef } from './types';
import type { RecipeBinding } from './types';

const ZONE_IDS = {
  seating: '44444444-4444-4444-8444-444444444444',
  checkin: '55555555-5555-4555-8555-555555555555',
  service: '66666666-6666-4666-8666-666666666666',
};

function rectRing(x: number, y: number, width: number, depth: number): PlanPoint[] {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + depth },
    { x, y: y + depth },
  ];
}

/** L 形（凹形）分区：12×12 去掉右下 6×6。 */
function lShapeRing(): PlanPoint[] {
  return [
    { x: 0, y: 0 },
    { x: 12, y: 0 },
    { x: 12, y: 6 },
    { x: 6, y: 6 },
    { x: 6, y: 12 },
    { x: 0, y: 12 },
  ];
}

function makeZone(id: string, name: string, polygon: PlanPoint[]): PlanZone {
  return {
    id,
    semantic: 'audience',
    name,
    polygon,
    event: 'Grok Bot Meetup',
    environment: 'outdoor',
    purpose: 'audience',
    geometrySource: 'user-drawing',
    notes: '',
  };
}

function ctxFor(zone: PlanZone, recipe: ZoneRecipeDef, overrides: Partial<FillZoneContext> = {}): FillZoneContext {
  const roles = new Set<string>();
  const composition = recipe.unit ? resolveComposition(builtinRegistry, recipe.unit.composition) : null;
  for (const part of composition?.parts ?? []) roles.add(part.role);
  for (const component of recipe.components ?? []) roles.add(component.role);
  if (recipe.ground?.role) roles.add(recipe.ground.role);
  return {
    plan: { ...createStarterOutdoorPlan(), zones: [zone] } as SitePlanData,
    zone,
    polygon: zone.polygon,
    frontDeg: 90,
    catalog: resolveCatalogRoles([...roles]),
    ...overrides,
  };
}

function binding(params: Record<string, number> = {}): RecipeBinding {
  return { id: 'binding-1', version: 1, params, seed: 0 };
}

const seating = resolveZoneRecipe(builtinRegistry, 'zone-seating')!;

describe('R2 组合填充', () => {
	it('坐席区按净面积排满椅子，全部落在分区内、互不重叠', () => {
		const zone = makeZone(ZONE_IDS.seating, '坐席观演', rectRing(0, 0, 10, 8));
		const out = recipeFiller(seating, binding(), ctxFor(zone, seating));

		expect(out.facilities.length).toBeGreaterThan(20);
		expect(out.report.unitCount).toBe(out.facilities.length);
		expect(out.report.actual).toBe(out.facilities.length);
		expect(out.report.capacityLabel).toBe('座位');

		for (const facility of out.facilities) {
			// 四角全部在分区内（整个占地合格，不是中心点）
			const corners = rectCorners(facility.position.x, facility.position.y, facility.size.width, facility.size.depth, facility.rotationDeg);
			for (const corner of corners) expect(planPointInRing(corner, zone.polygon)).toBe(true);
			expect(facility.zoneId).toBe(zone.id);
			expect(facility.allocationKey).toMatch(/^recipe:v1:/);
		}

		// 两两不重叠
		const rings = out.facilities.map((facility) => rectCorners(facility.position.x, facility.position.y, facility.size.width, facility.size.depth, facility.rotationDeg));
		for (let i = 0; i < rings.length; i += 1) {
			for (let j = i + 1; j < rings.length; j += 1) {
				expect(planRingsOverlap(rings[i]!, rings[j]!)).toBe(false);
			}
		}
	});

	it('凹形（L 形）分区：一件都不越界，也不落进缺口', () => {
		const zone = makeZone(ZONE_IDS.seating, '坐席观演', lShapeRing());
		const out = recipeFiller(seating, binding(), ctxFor(zone, seating));

		expect(out.facilities.length).toBeGreaterThan(0);
		for (const facility of out.facilities) {
			const corners = rectCorners(facility.position.x, facility.position.y, facility.size.width, facility.size.depth, facility.rotationDeg);
			for (const corner of corners) expect(planPointInRing(corner, zone.polygon)).toBe(true);
		}
	});

	it('缺件（签到台 counter）记为 missing-catalog，分区判 partial 且 gaps 写明', () => {
		const checkin = resolveZoneRecipe(builtinRegistry, 'zone-checkin')!;
		const zone = makeZone(ZONE_IDS.checkin, '签到接待', rectRing(0, 0, 8, 6));
		const out = recipeFiller(checkin, binding(), ctxFor(zone, checkin));

		const counterReport = out.report.components.find((item) => item.role === 'counter');
		expect(counterReport?.status).toBe('missing-catalog');
		expect(out.report.completion).toBe('partial');
		expect(out.report.gaps.join('')).toContain('缺件');
		// 只落展架，绝不落一个占位台面
		expect(out.facilities.every((facility) => !facility.templateId.includes('counter'))).toBe(true);
	});

	it('同参数重算：槽位身份稳定，设施 id 不重复', () => {
		const zone = makeZone(ZONE_IDS.seating, '坐席观演', rectRing(0, 0, 10, 8));
		const first = recipeFiller(seating, binding(), ctxFor(zone, seating));
		const second = recipeFiller(seating, binding(), ctxFor(zone, seating));

		const slots = (out: typeof first) =>
			out.facilities.map((facility) => recipeSlotOf(facility.allocationKey, zone.id)).sort();
		expect(slots(first)).toEqual(slots(second));
		const ids = new Set([...first.facilities, ...second.facilities].map((facility) => facility.id));
		expect(ids.size).toBe(first.facilities.length + second.facilities.length);
	});

	it('被排除的槽不再长回来，之前的设施原样保留在 managed 里但不重复落位', () => {
		const zone = makeZone(ZONE_IDS.seating, '坐席观演', rectRing(0, 0, 10, 8));
		const base = recipeFiller(seating, binding(), ctxFor(zone, seating));
		const victimSlot = recipeSlotOf(base.facilities[3]!.allocationKey, zone.id)!;
		const next = recipeFiller(seating, binding(), ctxFor(zone, seating, {
			excludedSlots: [victimSlot],
			previous: base.managed,
		}));

		expect(recipeSlotOf(next.facilities[3]!.allocationKey, zone.id)).not.toBe(victimSlot);
		expect(next.facilities.map((facility) => recipeSlotOf(facility.allocationKey, zone.id))).not.toContain(victimSlot);
		// 排除的槽不会再长回来；腾出的那格允许邻格补位，所以件数不会多于原数、也不会少超过一件。
		expect(next.facilities.length).toBeLessThanOrEqual(base.facilities.length);
		expect(next.facilities.length).toBeGreaterThanOrEqual(base.facilities.length - 1);
		// 没有重复槽、没有重复 id
		const slots = next.facilities.map((facility) => recipeSlotOf(facility.allocationKey, zone.id));
		expect(new Set(slots).size).toBe(slots.length);
		expect(new Set(next.facilities.map((facility) => facility.id)).size).toBe(next.facilities.length);
		// 沿用上一轮的件保留原 id（身份稳定）
		const shared = next.facilities.filter((facility) => base.managed[recipeSlotOf(facility.allocationKey, zone.id) ?? '']);
		expect(shared.every((facility) => base.managed[recipeSlotOf(facility.allocationKey, zone.id) ?? '']?.id === facility.id)).toBe(true);
	});

	it('件数上限触发时给部分结果并写进 gaps，不静默截断', () => {
		const zone = makeZone(ZONE_IDS.seating, '坐席观演', rectRing(0, 0, 10, 8));
		const out = recipeFiller(seating, binding(), ctxFor(zone, seating, { limits: { maxFacilities: 12 } }));
		expect(out.facilities.length).toBe(12);
		expect(out.report.gaps.join('')).toContain('上限');
	});

	it('后勤区只摆真实目录件（垃圾点 ×2），keep-clear 形态按净面积判完成', () => {
		const service = resolveZoneRecipe(builtinRegistry, 'zone-service')!;
		const zone = makeZone(ZONE_IDS.service, '后勤保障', rectRing(0, 0, 6, 4));
		const out = recipeFiller(service, binding(), ctxFor(zone, service));

		expect(out.facilities.filter((facility) => facility.templateId === 'trash-point-1.2x1.2')).toHaveLength(2);
		expect(out.report.completion).toBe('complete');
		expect(out.report.capacityLabel).toBe('后勤点');
	});

	it('不修改输入 plan（纯函数）', () => {
		const zone = makeZone(ZONE_IDS.seating, '坐席观演', rectRing(0, 0, 10, 8));
		const context = ctxFor(zone, seating);
		const before = JSON.stringify(context.plan);
		recipeFiller(seating, binding(), context);
		expect(JSON.stringify(context.plan)).toBe(before);
		expect(context.plan.facilities).toHaveLength(0);
	});

	it('Meetup 冒烟：30×35 草坪上六个分区一起落位，各自越界零、归属齐、跨区不压', () => {
		// 真实草坪量级（30×35 m），不是 12-01 那个 11.5 万 ㎡ 的 AOI。
		const zones = [
			{ id: 'aaa11111-1111-4111-8111-111111111111', recipe: 'zone-stage', name: '舞台表演', ring: rectRing(3, 24, 16, 10), front: -90 },
			{ id: 'bbb22222-2222-4222-8222-222222222222', recipe: 'zone-seating', name: '坐席观演', ring: rectRing(2, 6, 18, 17), front: -90 },
			{ id: 'ccc33333-3333-4333-8333-333333333333', recipe: 'zone-checkin', name: '签到接待', ring: rectRing(24, 0, 6, 6), front: -90 },
			{ id: 'ddd44444-4444-4444-8444-444444444444', recipe: 'zone-lounge', name: '交流咨询', ring: rectRing(22, 8, 8, 12), front: -90 },
			{ id: 'eee55555-5555-4555-8555-555555555555', recipe: 'zone-booth', name: '品牌展示', ring: rectRing(22, 22, 8, 8), front: -90 },
			{ id: 'fff66666-6666-4666-8666-666666666666', recipe: 'zone-service', name: '后勤保障', ring: rectRing(0, 30, 4, 5), front: -90 },
		];

		const all = zones.flatMap((entry) => {
			const recipe = resolveZoneRecipe(builtinRegistry, entry.recipe)!;
			const zone = makeZone(entry.id, entry.name, entry.ring);
			const out = recipeFiller(recipe, binding(), ctxFor(zone, recipe, { frontDeg: entry.front, polygon: entry.ring }));
			// 每件都整个落在自己分区里
			for (const facility of out.facilities) {
				expect(facility.zoneId).toBe(entry.id);
				const corners = rectCorners(facility.position.x, facility.position.y, facility.size.width, facility.size.depth, facility.rotationDeg);
				for (const corner of corners) expect(planPointInRing(corner, entry.ring)).toBe(true);
			}
			expect(out.report.completion === 'incomplete').toBe(false);
			return out.facilities;
		});

		expect(all.length).toBeGreaterThan(120);
		// 分区之间不重叠时，跨区设施也不应相压
		const rings = all.map((facility) => rectCorners(facility.position.x, facility.position.y, facility.size.width, facility.size.depth, facility.rotationDeg));
		for (let i = 0; i < rings.length; i += 1) {
			for (let j = i + 1; j < rings.length; j += 1) {
				expect(planRingsOverlap(rings[i]!, rings[j]!)).toBe(false);
			}
		}
	});
});

/** 设施占地四角（按 rotationDeg 旋转；rotationDeg 是数学角）。 */
function rectCorners(cx: number, cy: number, width: number, depth: number, rotationDeg: number): PlanPoint[] {
	const rad = (rotationDeg * Math.PI) / 180;
	const cos = Math.cos(rad);
	const sin = Math.sin(rad);
	const halfW = width / 2;
	const halfD = depth / 2;
	return [
		[-halfW, -halfD],
		[halfW, -halfD],
		[halfW, halfD],
		[-halfW, halfD],
	].map(([x, y]) => ({ x: cx + (x! * cos - y! * sin), y: cy + (x! * sin + y! * cos) }));
}
