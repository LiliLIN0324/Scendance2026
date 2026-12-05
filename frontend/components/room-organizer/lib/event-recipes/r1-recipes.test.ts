/**
 * R1 验收：目录角色、公式边界、注册校验、活动识别。
 *
 * 口径（派工版 §5 R1 退出条件）：ID / 版本 / 单位明确；引用无环；公式有界；
 * 角色解析不到真实目录条目即注册失败并给原因；缺件如实记，不编造。
 */
import { describe, expect, it } from 'vitest';
import { ROLE_CATALOG, ROLE_MISSING, catalogRoleNames, resolveCatalogRole, resolveCatalogRoles } from './r1/catalog-roles';
import { FORMULA_LIMITS, RecipeFormulaError, evaluateCapacity, evaluateQuantity, probeScope } from './r1/formulas';
import { BUILTIN_DEFINITIONS, builtinRegistry, createRegistry, matchActivity, plannedZoneKeys } from './r1/registry';
import { validateDefinitions, validateZoneRecipe } from './r1/validate';
import type { CompositionDef, QuantityExpr, ZoneRecipeDef } from './types';

describe('目录角色：只认真实条目，缺件如实记', () => {
	it('折叠椅、舞台解析到权威外廓（模型优先），不是 2×2 占位', () => {
		const chair = resolveCatalogRole('chair');
		expect(chair && 'ref' in chair).toBe(true);
		if (!chair || !('ref' in chair)) throw new Error('椅子应解析成功');
		expect(chair.width).toBeGreaterThan(0.4);
		expect(chair.width).toBeLessThan(0.8);
		expect(chair.name).toContain('折叠椅');

		const stage = resolveCatalogRole('stage-platform');
		if (!stage || !('ref' in stage)) throw new Error('舞台应解析成功');
		// 模型优先：真实 GLB「音乐会舞台平台」11.5 m 长边压过贴纸默认 8 m，
		// 这正是 facilityFootprintSpec 的口径（2D 是唯一真源，模型只提供「默认多大」）。
		expect(Math.max(stage.width, stage.depth)).toBeGreaterThan(8);
		expect(stage.width).toBeGreaterThan(0);
		expect(stage.depth).toBeGreaterThan(0);
	});

	it('已知缺件的三个 Meetup 角色记为 missing，且不带 id', () => {
		for (const role of ['counter', 'table-long', 'barrier']) {
			const entry = resolveCatalogRole(role);
			expect(entry && 'ref' in entry).toBe(false);
			expect(entry && 'status' in entry ? entry.status : null).toBe('missing');
		}
	});

	it('未登记的角色返回 null，批量解析时落成 unresolved 而不是消失', () => {
		expect(resolveCatalogRole('made-up-role')).toBeNull();
		const batch = resolveCatalogRoles(['chair', 'made-up-role']);
		const chair = batch.get('chair');
		expect(chair && 'ref' in chair).toBe(true);
		const ghost = batch.get('made-up-role');
		expect(ghost && 'status' in ghost ? ghost.status : null).toBe('missing');
	});

	it('角色表里没有重复登记到两边', () => {
		const overlap = catalogRoleNames().filter((role) => role in ROLE_CATALOG && role in ROLE_MISSING);
		expect(overlap).toEqual([]);
	});
});

describe('公式：有界白名单', () => {
	const scope = probeScope({ headcount: 120, seats: 96 });

	it('基本运算与叶子', () => {
		expect(evaluateQuantity({ param: 'headcount' }, scope)).toBe(120);
		expect(evaluateQuantity({ ceilDiv: [{ param: 'seats' }, 8] }, scope)).toBe(12);
		expect(evaluateQuantity({ mul: [{ param: 'headcount' }, 0.3] }, scope)).toBeCloseTo(36);
		expect(evaluateQuantity({ max: [{ add: [1, 2] }, 5] }, scope)).toBe(5);
		expect(evaluateQuantity({ area: 'net' }, scope)).toBe(70);
	});

	it('未知参数 / 未知件数抛结构化错误，不静默当 0', () => {
		expect(() => evaluateQuantity({ param: 'nobody' }, scope)).toThrow(RecipeFormulaError);
		try {
			evaluateQuantity({ param: 'nobody' }, scope);
		} catch (error) {
			expect((error as RecipeFormulaError).code).toBe('unknown-param');
		}
		expect(() => evaluateQuantity({ count: 'unknown' }, scope)).toThrow(RecipeFormulaError);
	});

	it('除零、超深、超节点、超范围都被拒', () => {
		expect(() => evaluateQuantity({ ceilDiv: [1, 0] }, scope)).toThrow(/除数/);
		expect(() => evaluateQuantity({ mul: [FORMULA_LIMITS.maxValue, 2] }, scope)).toThrow(/超出/);
		// 深度 7 的嵌套：max(max(…(1, 1)…))，每层都是二元元组
		let deep: QuantityExpr = 1;
		for (let index = 0; index < FORMULA_LIMITS.maxDepth + 1; index += 1) deep = { max: [deep, 1] };
		expect(() => evaluateQuantity(deep, scope)).toThrow(/深度/);
	});

	it('容量口径三种都能算，且不按报名总数反推座位', () => {
		const seating = evaluateCapacity({ kind: 'count', role: 'seats', label: '座位' }, { ...scope, counts: { seats: 96 } });
		expect(seating).toEqual({ value: 96, label: '座位' });
		const standing = evaluateCapacity({ kind: 'area-density', m2PerPerson: 1.2, label: '站立观众' }, scope);
		expect(standing.value).toBe(Math.floor(70 / 1.2));
		const units = evaluateCapacity({ kind: 'units', perUnit: 8, label: '交流座位' }, { ...scope, counts: { units: 3 } });
		expect(units.value).toBe(24);
	});
});

describe('注册校验：不合格不许注册', () => {
	it('内置定义注册通过且没有 error（缺件只记 warning）', () => {
		expect(builtinRegistry.validation.errors).toEqual([]);
		expect(builtinRegistry.zones.size).toBe(8);
		expect(builtinRegistry.activities.size).toBe(1);
		const missingWarnings = builtinRegistry.validation.warnings.filter((item) => item.code === 'missing-role-catalog');
		expect(missingWarnings.length).toBeGreaterThan(0);
	});

	it('引用不存在的组合 / 角色 / 参数都被拒', () => {
		const base: ZoneRecipeDef = {
			...BUILTIN_DEFINITIONS.zones[0]!,
			id: 'zone-bad',
			unit: { composition: 'comp-does-not-exist', count: { param: 'ghost' }, gapM: [1, 2] },
		};
		const issues = validateZoneRecipe(base, BUILTIN_DEFINITIONS.compositions);
		const codes = issues.filter((item) => item.severity === 'error').map((item) => item.code);
		expect(codes).toContain('unknown-composition');
		expect(codes).toContain('bad-formula');
	});

	it('重复 id 被判为跨对象冲突', () => {
		const duplicate: CompositionDef = { ...BUILTIN_DEFINITIONS.compositions[0]!, id: BUILTIN_DEFINITIONS.zones[0]!.id };
		const result = validateDefinitions({
			zones: BUILTIN_DEFINITIONS.zones,
			compositions: [...BUILTIN_DEFINITIONS.compositions, duplicate],
			activities: BUILTIN_DEFINITIONS.activities,
		});
		expect(result.errors.some((item) => item.code === 'duplicate-id')).toBe(true);
		expect(result.ok).toBe(false);
	});

	it('createRegistry 对不合格定义直接抛错并列出原因', () => {
		const broken = {
			...BUILTIN_DEFINITIONS,
			activities: [{ ...BUILTIN_DEFINITIONS.activities[0]!, zones: [{ ...BUILTIN_DEFINITIONS.activities[0]!.zones[0]!, recipe: 'zone-ghost' }] }],
		};
		expect(() => createRegistry(broken)).toThrow(/校验未通过/);
	});
});

describe('活动识别', () => {
	it('Grok Bot Meetup 多种说法都能认出来', () => {
		for (const text of ['Grok Bot Meetup 杭州站', '周末 grok meetup', 'Grok Bot 见面会报名']) {
			expect(matchActivity(builtinRegistry, text)?.id).toBe('grok-meetup');
		}
		expect(matchActivity(builtinRegistry, '公司年会')).toBeNull();
	});

	it('条件分区按原话与参数决定是否纳入', () => {
		const activity = builtinRegistry.activities.get('grok-meetup')!;
		const params = Object.fromEntries(activity.params.map((param) => [param.key, param.designDefault]));
		// 只提分享交流：签到 / 舞台 / 坐席 / 交流 纳入；站立、合影、品牌不自动进来
		const keys = plannedZoneKeys(activity, 'Grok Bot Meetup，有分享和交流环节', params);
		expect(keys).toContain('checkin');
		expect(keys).toContain('stage');
		expect(keys).toContain('seating');
		expect(keys).toContain('lounge');
		expect(keys).not.toContain('standing');
		// 到场 802 ≥ 150：后勤分区随参数触发
		expect(keys).toContain('service');
		// 说「开放麦」才把站立区拉进来
		expect(plannedZoneKeys(activity, 'Grok Bot Meetup 开放麦', params)).toContain('standing');
	});
});
