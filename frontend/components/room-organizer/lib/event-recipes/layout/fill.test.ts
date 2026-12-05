/**
 * 填充引擎对着校验闸验收（R2）。
 *
 * 计划 §13 R2 退出条件：「首批组合真实生成，凹形不越界，数量与容量一致」。
 * 每个用例的断言都落在真实实体上，不看名字：
 *  - 生成出来的整份方案过真正的校验闸（validateWorkflowPlan：逐件对照其余全部设施）；
 *  - 设施都在分区里、归属键 / id / 槽位稳定、尺寸就是目录里的真实尺寸；
 *  - 同种子重算逐位一致；手拖 / 删除 / 锁定后重排，用户的改动原样保留；
 *  - 排不下、缺目录的如实进回执，完成状态不冒充。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  sitePlanDataSchema,
  type PlanFacility,
  type PlanPoint,
  type PlanZone,
  type SitePlanData,
} from '../../../../../../supabase/functions/_shared/site-plan';
import { clearForObject, validateWorkflowPlan } from '../../outdoor-agent-planning';
import { createStarterOutdoorPlan } from '../../outdoor-project-store';
import { planPointInRing } from '../../site-plan-editing';
import { facilityFootprintRing } from '../../site-plan-facilities';
import { compositionById } from '../compositions';
import { loadRecipeCatalog } from '../registry';
import { RECIPE_SLOT_PATTERN, recipeSlotOf, type CatalogResolution, type FillZoneContext, type RecipeBinding, type ZoneRecipeDef } from '../types';
import { ZONE_RECIPES } from '../zone-recipes';
import { fillZone, recipeFacilityId, recipeOwnerKey } from './fill';
import { largestInteriorRects, localBasis, rectRing } from './geometry';
import { Occupancy, planUnitGrid } from './place';

const ZONE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let catalog: CatalogResolution;

beforeAll(async () => {
  catalog = await loadRecipeCatalog();
});

const rect = (x0: number, y0: number, x1: number, y1: number): PlanPoint[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const BOUNDARY = rect(-5, -5, 80, 60);
const recipeOf = (id: string): ZoneRecipeDef => ZONE_RECIPES.get(id)!;
const sizeOf = (role: string) => {
  const entry = catalog.get(role);
  if (!entry || entry.status === 'missing') throw new Error(`${role} 未解析`);
  return { width: entry.width, depth: entry.depth, templateId: entry.ref.templateId };
};

function emptyPlan(): SitePlanData {
  return { ...createStarterOutdoorPlan(), boundary: BOUNDARY, zones: [], facilities: [], routes: [], nodes: [], workers: [] };
}

function zoneStub(recipe: ZoneRecipeDef, polygon: PlanPoint[]): PlanZone {
  return { id: ZONE_ID, name: recipe.label, semantic: recipe.semantic, purpose: recipe.purpose, polygon, notes: '' };
}

function run(recipe: ZoneRecipeDef, polygon: PlanPoint[], extra: Partial<FillZoneContext> = {}, binding: Partial<RecipeBinding> = {}, plan = emptyPlan()) {
  return fillZone(
    recipe,
    { id: recipe.id, version: recipe.version, params: {}, seed: 7, ...binding },
    { plan, zone: zoneStub(recipe, polygon), polygon, frontDeg: 90, catalog, ...extra },
  );
}

/** 整份方案过真闸：每一件都对照其余全部设施 / 道路 / 节点判一次。 */
function expectGatePasses(recipe: ZoneRecipeDef, polygon: PlanPoint[], facilities: PlanFacility[], plan = emptyPlan()): void {
  const next: SitePlanData = { ...plan, zones: [...plan.zones, zoneStub(recipe, polygon)], facilities };
  expect(sitePlanDataSchema.safeParse(next).success).toBe(true);
  expect(() => validateWorkflowPlan(plan, next)).not.toThrow();
}

const slotsOf = (facilities: PlanFacility[]) => facilities.map(item => recipeSlotOf(item.allocationKey, ZONE_ID));
const byRole = (facilities: PlanFacility[], role: string) => facilities.filter(item => item.templateId === sizeOf(role).templateId);
/** 按槽位键数件（第 1 件 `c:<角色>`，第 n 件 `c:<角色>-<n>`）：同一个贴纸可能被两个角色共用，不能按模板数。 */
const byComponent = (facilities: PlanFacility[], role: string) => facilities.filter(item => {
  const slot = recipeSlotOf(item.allocationKey, ZONE_ID);
  return slot === `c:${role}` || (slot?.startsWith(`c:${role}-`) ?? false);
});
const groupOf = (item: PlanFacility): number | null => {
  const slot = recipeSlotOf(item.allocationKey, ZONE_ID);
  const match = slot ? /^g(\d+):/.exec(slot) : null;
  return match ? Number(match[1]) : null;
};

describe('几何：核心矩形', () => {
  it('矩形分区：扣掉内缩后一块核心', () => {
    const polygon = rect(0, 0, 20, 12);
    const rects = largestInteriorRects(localBasis(90, { x: 10, y: 6 }), polygon, [], { insetM: 1.5 });
    expect(rects).toHaveLength(1);
    expect(rects[0]!.x1 - rects[0]!.x0).toBeCloseTo(17, 0);
    expect(rects[0]!.y1 - rects[0]!.y0).toBeCloseTo(9, 0);
  });

  it('L 形分区：拿到两块核心，每块的四角都在分区里', () => {
    const l: PlanPoint[] = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 24 }, { x: 0, y: 24 }];
    const basis = localBasis(90, { x: 10, y: 10 });
    const rects = largestInteriorRects(basis, l, [], { insetM: 1, maxRects: 3 });
    expect(rects.length).toBeGreaterThanOrEqual(2);
    for (const item of rects) {
      for (const corner of rectRing(basis, item)) expect(planPointInRing(corner, l)).toBe(true);
    }
  });

  it('障碍把它所在的格子挖掉：核心避开障碍', () => {
    const polygon = rect(0, 0, 20, 12);
    const basis = localBasis(90, { x: 10, y: 6 });
    const blocker = rect(8, 4, 12, 8);
    const rects = largestInteriorRects(basis, polygon, [blocker], { insetM: 0, maxRects: 4 });
    expect(rects.length).toBeGreaterThan(0);
    for (const item of rects) {
      const world = rectRing(basis, item);
      const xs = world.map(point => point.x);
      const ys = world.map(point => point.y);
      const overlapsBlocker = Math.min(...xs) < 12 && Math.max(...xs) > 8 && Math.min(...ys) < 8 && Math.max(...ys) > 4;
      expect(overlapsBlocker).toBe(false);
    }
  });
});

describe('占位判定：与校验闸同口径', () => {
  const gate = new Occupancy({ facilities: [], routes: [], nodes: [], workers: [], containers: [BOUNDARY] });
  const at = (x: number, y: number) => facilityFootprintRing({ position: { x, y }, rotationDeg: 0, size: { width: 2, depth: 2 } });
  const probe = (ring: PlanPoint[], layer: 'ground' | 'normal' | 'canopy' = 'normal', x = 10, y = 10) => gate.isFree({ ring, layer, x, y, width: 2, depth: 2 });

  it('贴边算相交、留 5 cm 缝就放得下；不同层可以叠', () => {
    gate.addRing(at(10, 10), 'normal');
    expect(probe(at(12, 10))).toBe(false);
    expect(probe(at(12.05, 10))).toBe(true);
    expect(probe(at(10.5, 10.5), 'ground')).toBe(true);
    expect(probe(at(10.5, 10.5), 'canopy')).toBe(true);
  });

  it('出界不放（贴边允许，出界不行）', () => {
    expect(probe(at(79.5, 10))).toBe(false);
    expect(probe(at(79, 10))).toBe(true);
    expect(probe(at(78, 10))).toBe(true);
  });
});

describe('单元阵列', () => {
  const envelope = { width: 2, depth: 2 };

  it('单排朝正面：第一排贴着正面边，正面先满', () => {
    const slots = planUnitGrid({ envelope, area: { x0: 0, y0: 0, x1: 9, y1: 9 }, gapX: 0.5, gapY: 0.5, rows: 'single', facing: 'front', limit: 5 });
    expect(slots).toHaveLength(5);
    expect(slots[0]!.cy).toBeCloseTo(8, 6);
    expect(slots[0]!.row).toBe(0);
    expect(new Set(slots.map(slot => slot.rotationDeg))).toEqual(new Set([0]));
  });

  it('朝背面：第一排贴着背面边，朝向 180', () => {
    const slots = planUnitGrid({ envelope, area: { x0: 0, y0: 0, x1: 9, y1: 9 }, gapX: 0.5, gapY: 0.5, rows: 'single', facing: 'back', limit: 5 });
    expect(slots[0]!.cy).toBeCloseTo(1, 6);
    expect(slots.every(slot => slot.rotationDeg === 180)).toBe(true);
  });

  it('背靠背的一对放不下时退成单排：狭长场地不空着', () => {
    const slots = planUnitGrid({ envelope: { width: 2.6, depth: 2.1 }, area: { x0: 0, y0: 0, x1: 12, y1: 3.75 }, gapX: 0.4, gapY: 3.2, rows: 'back-to-back', facing: 'front' });
    expect(slots.length).toBeGreaterThanOrEqual(3);
    expect(new Set(slots.map(slot => slot.rotationDeg))).toEqual(new Set([0]));
    expect(slots.every(slot => slot.row === 0)).toBe(true);
  });

  it('背靠背按对填：limit 是奇数时留下的是整对加一个朝正面的', () => {
    const slots = planUnitGrid({ envelope, area: { x0: 0, y0: 0, x1: 9, y1: 20 }, gapX: 0.5, gapY: 3.2, rows: 'back-to-back', facing: 'front', limit: 5 });
    expect(slots.map(slot => slot.rotationDeg)).toEqual([0, 180, 0, 180, 0]);
  });

  it('背靠背：两排背面间距 0.5 m，第三排回到通道间距', () => {
    const slots = planUnitGrid({ envelope, area: { x0: 0, y0: 0, x1: 2.5, y1: 20 }, gapX: 0.5, gapY: 3.2, rows: 'back-to-back', facing: 'front' });
    expect(slots.length).toBeGreaterThanOrEqual(6);
    const ys = slots.map(slot => slot.cy);
    expect(ys[0]! - ys[1]!).toBeCloseTo(2.5, 3);
    expect(ys[1]! - ys[2]!).toBeCloseTo(5.2, 3);
    expect(slots[0]!.rotationDeg).toBe(0);
    expect(slots[1]!.rotationDeg).toBe(180);
  });

  it('中间纵向通道把阵列分成左右两簇', () => {
    const plain = planUnitGrid({ envelope, area: { x0: 0, y0: 0, x1: 12, y1: 2 }, gapX: 0.2, gapY: 0.2, rows: 'single', facing: 'front' });
    const aisled = planUnitGrid({ envelope, area: { x0: 0, y0: 0, x1: 12, y1: 2 }, gapX: 0.2, gapY: 0.2, rows: 'single', facing: 'front', aisles: { centerWidthM: 3 } });
    expect(plain.length).toBeGreaterThan(aisled.length);
    const left = aisled.filter(slot => slot.cx < 6).map(slot => slot.cx);
    const right = aisled.filter(slot => slot.cx > 6).map(slot => slot.cx);
    expect(Math.min(...right) - Math.max(...left) - 2).toBeGreaterThanOrEqual(2.9);
  });
});

describe('就餐区：一桌多椅真实生成', () => {
  const recipe = recipeOf('zone-dining');
  const polygon = rect(0, 0, 24, 16);

  it('圆桌 × 8 椅，容量 = 真实椅数，整份方案过校验闸', () => {
    const output = run(recipe, polygon);
    const tables = byRole(output.facilities, 'round-table');
    const chairs = byRole(output.facilities, 'chair');
    expect(tables.length).toBeGreaterThanOrEqual(12);
    expect(chairs).toHaveLength(tables.length * 8);
    expect(output.report.unitCount).toBe(tables.length);
    expect(output.report.actual).toBe(chairs.length);
    expect(output.report.capacityLabel).toBe('座位');
    expect(output.report.completion).toBe('complete');
    expect(output.report.netAreaM2).toBeLessThan(output.report.coreAreaM2);
    expectGatePasses(recipe, polygon, output.facilities);
  });

  it('每件的尺寸就是目录尺寸、归属到本区、槽位合规、id 唯一', () => {
    const output = run(recipe, polygon);
    const chair = sizeOf('chair');
    for (const item of byRole(output.facilities, 'chair')) {
      expect(item.size.width).toBe(chair.width);
      expect(item.size.depth).toBe(chair.depth);
    }
    expect(output.facilities.every(item => item.zoneId === ZONE_ID)).toBe(true);
    for (const slot of slotsOf(output.facilities)) expect(slot).toMatch(RECIPE_SLOT_PATTERN);
    expect(new Set(output.facilities.map(item => item.id)).size).toBe(output.facilities.length);
    expect(Object.keys(output.managed).sort()).toEqual([...slotsOf(output.facilities)].sort());
  });

  it('区域级组件也落了地：回收点（必需）在背面边距带里，不占桌位', () => {
    const output = run(recipe, polygon);
    const report = output.report.components.find(item => item.role === 'recycle-point')!;
    expect(report.status).toBe('placed');
    expect(report.placed).toBeGreaterThanOrEqual(1);
    const recycle = byComponent(output.facilities, 'recycle-point');
    expect(recycle.length).toBe(report.placed);
    expect(recycle.every(item => item.position.y < 3)).toBe(true);
    expect(output.report.components.every(item => item.status !== 'missing-catalog')).toBe(true);
    // 沿边「朝内」的件取整到直角，不是斜着摆。
    for (const bin of byComponent(output.facilities, 'bin')) expect(bin.rotationDeg % 90).toBe(0);
  });

  it('槽位号按网格位置编：排 × 1000 + 列 + 1，与哪一组先落无关', () => {
    const output = run(recipe, polygon);
    const tables = byRole(output.facilities, 'round-table').sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
    const rows = new Map<number, number[]>();
    for (const table of tables) {
      const key = Math.round(table.position.y * 100);
      rows.set(key, [...(rows.get(key) ?? []), groupOf(table)!]);
    }
    const ordered = [...rows.entries()].sort((a, b) => b[0] - a[0]);
    expect(ordered.map(([, groups]) => groups.sort((a, b) => a - b))).toEqual([[1, 2, 3, 4], [1001, 1002, 1003, 1004], [2001, 2002, 2003, 2004]]);
  });

  it('单元数变了，贴边组件件数跟着变：5 桌 → 1 个回收点，12 桌 → 2 个', () => {
    expect(run(recipe, polygon, {}, { params: { count: 5 } }).report.components.find(item => item.role === 'recycle-point')?.placed).toBe(1);
    expect(run(recipe, polygon).report.components.find(item => item.role === 'recycle-point')?.placed).toBe(2);
  });

  it('同种子重算逐位一致', () => {
    const first = run(recipe, polygon);
    const second = run(recipe, polygon);
    expect(JSON.stringify(second.facilities)).toBe(JSON.stringify(first.facilities));
    expect(JSON.stringify(second.report)).toBe(JSON.stringify(first.report));
  });

  it('指定 5 桌：正好 5 桌 40 椅', () => {
    const output = run(recipe, polygon, {}, { params: { count: 5 } });
    expect(output.report.unitCount).toBe(5);
    expect(byRole(output.facilities, 'chair')).toHaveLength(40);
  });

  it('空间不足：排得下多少算多少，目标与实际差额进回执', () => {
    const small = rect(0, 0, 11, 8);
    const output = run(recipe, small, { targetCapacity: 200 });
    expect(output.report.unitCount).toBeGreaterThanOrEqual(1);
    expect(output.report.unitCount).toBeLessThan(4);
    expect(output.report.target).toBe(200);
    expect(output.report.actual).toBe(output.report.unitCount * 8);
    expect(output.report.gaps.join(' ')).toContain('目标 200');
    expect(output.report.completion).toBe('partial');
    expectGatePasses(recipe, small, output.facilities);
  });

  /** 把一件拖到分区内一个真正空的位置（用校验闸自己的判定挑），而不是随手偏移——随手偏移会把桌子压到自己的椅子上。 */
  function dragToFreeSpot(item: PlanFacility, others: PlanFacility[], zone: PlanZone, boundary: PlanPoint[]): PlanFacility {
    const plan: SitePlanData = { ...emptyPlan(), boundary, zones: [zone], facilities: others };
    for (let y = zone.polygon[0]!.y + 1.2; y < 30; y += 0.4) {
      for (let x = zone.polygon[0]!.x + 1.2; x < 40; x += 0.4) {
        const moved: PlanFacility = { ...item, position: { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 } };
        if (moved.position.x === item.position.x && moved.position.y === item.position.y) continue;
        if (clearForObject(moved, plan, zone)) return moved;
      }
    }
    throw new Error('分区里找不到空位');
  }

  it('用户手拖过一张桌：那张桌原地不动，同槽位不重复', () => {
    const first = run(recipe, polygon);
    const movedTable = first.facilities.find(item => recipeSlotOf(item.allocationKey, ZONE_ID) === 'g1:table')!;
    const dragged = dragToFreeSpot(movedTable, first.facilities.filter(item => item.id !== movedTable.id), zoneStub(recipe, polygon), BOUNDARY);
    const plan: SitePlanData = { ...emptyPlan(), zones: [zoneStub(recipe, polygon)], facilities: first.facilities.map(item => item.id === movedTable.id ? dragged : item) };
    const second = run(recipe, polygon, { previous: first.managed }, {}, plan);
    expect(second.facilities.find(item => item.id === movedTable.id)?.position).toEqual(dragged.position);
    expect(slotsOf(second.facilities).filter(slot => slot === 'g1:table')).toHaveLength(1);
    // 被接管的那一组其余件（7 把椅子）跟着原地不动，不重排、不换 id。
    const oldChairs = first.facilities.filter(item => recipeSlotOf(item.allocationKey, ZONE_ID)?.startsWith('g1:chair'));
    for (const chair of oldChairs) expect(second.facilities.find(item => item.id === chair.id)).toEqual(chair);
    // 原来那一格不再生出新的一组；其余组照旧。
    expect(second.facilities.filter(item => groupOf(item) === 1)).toHaveLength(first.facilities.filter(item => groupOf(item) === 1).length);
    expect(second.report.unitCount).toBe(first.report.unitCount);
    expectGatePasses(recipe, polygon, second.facilities, { ...emptyPlan(), zones: [] });
  });

  it('拖走一张桌子后原来那一格空着，不被新组顶替', () => {
    const first = run(recipe, polygon);
    const movedTable = first.facilities.find(item => recipeSlotOf(item.allocationKey, ZONE_ID) === 'g2001:table')!;
    // 拖到场地另一头的一块空地上（不在任何网格位上）。
    const dragged: PlanFacility = { ...movedTable, position: { x: 23, y: 15 } };
    const plan: SitePlanData = { ...emptyPlan(), zones: [zoneStub(recipe, polygon)], facilities: first.facilities.map(item => item.id === movedTable.id ? dragged : item) };
    const second = run(recipe, polygon, { previous: first.managed }, {}, plan);
    expect(second.facilities.find(item => item.id === movedTable.id)).toBeDefined();
    // g2001 这一组（桌 + 8 椅）还是那 9 件、各一个槽位；原来那一格没有再生出一组。
    const movedGroupSlots = (items: PlanFacility[]) => slotsOf(items).filter(slot => slot?.startsWith('g2001:')).sort();
    expect(movedGroupSlots(second.facilities)).toEqual(movedGroupSlots(first.facilities));
    expect(movedGroupSlots(second.facilities)).toHaveLength(9);
    expect(byRole(second.facilities, 'round-table').length).toBe(byRole(first.facilities, 'round-table').length);
    expectGatePasses(recipe, polygon, second.facilities, { ...emptyPlan(), zones: [] });
  });

  it('用户拖动一个回收点：那一件留在他放的位置，不重复、不长出第二份', () => {
    const first = run(recipe, polygon);
    const point = byComponent(first.facilities, 'recycle-point')[0]!;
    const plan: SitePlanData = { ...emptyPlan(), zones: [zoneStub(recipe, polygon)], facilities: first.facilities.map(item => item.id === point.id ? { ...item, position: { x: 0.95, y: 12 }, locked: true } : item) };
    const second = run(recipe, polygon, { previous: first.managed }, {}, plan);
    expect(second.facilities.find(item => item.id === point.id)?.position).toEqual({ x: 0.95, y: 12 });
    expect(slotsOf(second.facilities).filter(slot => slot === 'c:recycle-point-recyclepoint')).toHaveLength(1);
    expect(byComponent(second.facilities, 'recycle-point')).toHaveLength(2);
    expect(second.report.components.find(item => item.role === 'recycle-point')?.status).toBe('placed');
    expectGatePasses(recipe, polygon, second.facilities, { ...emptyPlan(), zones: [] });
  });

  it('用户删掉一组桌椅：重排不长回来，回执记未完成', () => {
    const first = run(recipe, polygon);
    expect(slotsOf(first.facilities).filter(slot => slot?.startsWith('g2:'))).toHaveLength(9);
    const plan: SitePlanData = { ...emptyPlan(), zones: [zoneStub(recipe, polygon)], facilities: first.facilities.filter(item => !recipeSlotOf(item.allocationKey, ZONE_ID)?.startsWith('g2:')) };
    const second = run(recipe, polygon, { previous: first.managed }, {}, plan);
    expect(slotsOf(second.facilities).some(slot => slot?.startsWith('g2:'))).toBe(false);
    expect(second.report.unitCount).toBe(first.report.unitCount - 1);
    expect(second.report.completion).toBe('partial');
    expect(second.report.gaps.join(' ')).toContain('用户移除了 1 组重复单元');
    expectGatePasses(recipe, polygon, second.facilities, { ...emptyPlan(), zones: [] });
  });

  it('锁定的件不动、不重排，也不挡住别的件重排', () => {
    const first = run(recipe, polygon);
    const locked = first.facilities.find(item => recipeSlotOf(item.allocationKey, ZONE_ID) === 'g3:table')!;
    const plan: SitePlanData = { ...emptyPlan(), zones: [zoneStub(recipe, polygon)], facilities: first.facilities.map(item => item.id === locked.id ? { ...item, locked: true } : item) };
    const second = run(recipe, polygon, { previous: first.managed }, {}, plan);
    const kept = second.facilities.find(item => item.id === locked.id)!;
    expect(kept.locked).toBe(true);
    expect(kept.position).toEqual(locked.position);
    expect(slotsOf(second.facilities).filter(slot => slot === 'g3:table')).toHaveLength(1);
    // 锁一组里的桌 = 整组归用户，8 把椅子也原地不动。
    expect(second.facilities.filter(item => groupOf(item) === 3)).toHaveLength(9);
    expect(second.report.unitCount).toBe(first.report.unitCount);
    expect(second.report.completion).toBe('complete');
    expectGatePasses(recipe, polygon, second.facilities, { ...emptyPlan(), zones: [] });
  });

  it('重排时沿用没动过的件的 id 与商业字段', () => {
    const first = run(recipe, polygon);
    const vendor = first.facilities.find(item => recipeSlotOf(item.allocationKey, ZONE_ID) === 'g4:table')!;
    const plan: SitePlanData = { ...emptyPlan(), zones: [zoneStub(recipe, polygon)], facilities: first.facilities.map(item => item.id === vendor.id ? { ...item, vendorName: '张记棚业', electricKw: 2 } : item) };
    const second = run(recipe, polygon, { previous: first.managed }, {}, plan);
    const carried = second.facilities.find(item => item.id === vendor.id)!;
    expect(carried.vendorName).toBe('张记棚业');
    expect(carried.electricKw).toBe(2);
  });

  it('明确移除的组件不再生成：回收点记 excluded', () => {
    const output = run(recipe, polygon, { excludedSlots: ['c:recycle-point'] });
    expect(byRole(output.facilities, 'recycle-point')).toHaveLength(0);
    expect(output.report.components.find(item => item.role === 'recycle-point')?.status).toBe('excluded');
    expect(output.report.completion).toBe('partial');
  });
});

describe('摊位：背靠背双排', () => {
  const recipe = recipeOf('zone-booths');
  const polygon = rect(0, 0, 30, 18);

  it('两排背面相贴、各自朝外，整份方案过校验闸', () => {
    const output = run(recipe, polygon);
    const booths = byRole(output.facilities, 'booth');
    expect(booths.length).toBeGreaterThanOrEqual(12);
    expect(new Set(booths.map(item => Math.round(item.rotationDeg)))).toEqual(new Set([0, 180]));
    expectGatePasses(recipe, polygon, output.facilities);
    const depth = sizeOf('booth').depth;
    const facing0 = booths.filter(item => Math.round(item.rotationDeg) === 0);
    const facing180 = booths.filter(item => Math.round(item.rotationDeg) === 180);
    // 每个朝正面的摊位背后 0.5 m 处是一个朝背面的摊位。
    const paired = facing0.filter(item => facing180.some(other => Math.abs(other.position.x - item.position.x) < 0.01 && Math.abs(item.position.y - depth - 0.5 - other.position.y) < 0.01));
    expect(paired.length / facing0.length).toBeGreaterThan(0.85);
  });

  it('换条纹摊位变体：落的是条纹摊位的真实尺寸', () => {
    const output = run(recipe, polygon, {}, { variant: 'striped' });
    const striped = sizeOf('booth-striped');
    expect(output.facilities.filter(item => item.templateId === striped.templateId).length).toBeGreaterThanOrEqual(8);
    expect(output.facilities.filter(item => item.templateId === striped.templateId).every(item => typeof item.modelOverride === 'string')).toBe(true);
    expectGatePasses(recipe, polygon, output.facilities);
  });
});

describe('舞台、帐篷、餐饮：不同垂直层可以叠', () => {
  it('舞台：音箱站在舞台上（承托层 × 普通层），讲台可选', () => {
    const recipe = recipeOf('zone-stage');
    const polygon = rect(0, 0, 20, 12);
    const output = run(recipe, polygon);
    const stages = output.facilities.filter(item => item.name.startsWith(compositionById('stage-small')!.label));
    expect(stages.length).toBeGreaterThanOrEqual(2);
    const speakers = byComponent(output.facilities, 'speaker');
    expect(speakers).toHaveLength(2);
    expect(speakers.every(speaker => stages.some(stage => planPointInRing(speaker.position, facilityFootprintRing(stage))))).toBe(true);
    expect(byComponent(output.facilities, 'lectern').every(lectern => stages.some(stage => planPointInRing(lectern.position, facilityFootprintRing(stage))))).toBe(true);
    expect(output.report.completion).toBe('complete');
    expectGatePasses(recipe, polygon, output.facilities);
  });

  it('遮阳休息：长椅在帐篷下面，帐篷在整个核心里摊开', () => {
    const recipe = recipeOf('zone-rest');
    const polygon = rect(0, 0, 18, 14);
    const output = run(recipe, polygon);
    const tents = byRole(output.facilities, 'tent');
    const benches = byRole(output.facilities, 'bench');
    expect(tents.length).toBeGreaterThanOrEqual(2);
    expect(benches.length).toBe(tents.length * 2);
    const inside = benches.filter(bench => tents.some(tent => planPointInRing(bench.position, facilityFootprintRing(tent))));
    expect(inside).toHaveLength(benches.length);
    // 「摊开」：帐篷的 x / y 跨度都铺到核心两端附近，不是挤在正面一排。
    const xs = tents.map(tent => tent.position.x);
    const ys = tents.map(tent => tent.position.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(10);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(6);
    expectGatePasses(recipe, polygon, output.facilities);
  });

  it('餐饮摊位：出餐面在摊位前面铺真实地垫，垫在摊位与道路可达的位置上', () => {
    const recipe = recipeOf('zone-food-stalls');
    const polygon = rect(0, 0, 24, 12);
    const output = run(recipe, polygon);
    const mats = byRole(output.facilities, 'ground-mat');
    const stalls = byRole(output.facilities, 'food-stall');
    expect(stalls.length).toBeGreaterThan(3);
    expect(mats.length).toBeGreaterThan(4);
    expect(output.report.pavedM2).toBeGreaterThan(10);
    // 地垫全在第一排摊位的出餐面之前，不垫在摊位底下。
    const firstRowFront = Math.max(...stalls.map(stall => Math.max(...facilityFootprintRing(stall).map(point => point.y))));
    expect(Math.min(...mats.map(mat => mat.position.y - mat.size.depth / 2))).toBeGreaterThanOrEqual(firstRowFront - 0.06);
    expectGatePasses(recipe, polygon, output.facilities);
    const none = run(recipe, polygon, { noPaving: true });
    expect(byRole(none.facilities, 'ground-mat')).toHaveLength(0);
    expect(none.report.pavedM2).toBe(0);
  });

  it('分区带旋转（正面朝东北）：全部落在分区里，整份方案过校验闸', () => {
    const recipe = recipeOf('zone-dining');
    const polygon = rect(0, 0, 24, 16);
    const output = run(recipe, polygon, { frontDeg: 45 });
    const tables = byRole(output.facilities, 'round-table');
    expect(tables.length).toBeGreaterThanOrEqual(2);
    expect(byRole(output.facilities, 'chair')).toHaveLength(tables.length * 8);
    expect(output.report.completion).toBe('complete');
    expect(output.frame?.deg).toBeCloseTo(315, 6);
    expectGatePasses(recipe, polygon, output.facilities);
  });

  it('贴边组件贴着内容放：舞台的大屏紧贴台后（不跑到分区另一头）', () => {
    const recipe = recipeOf('zone-stage');
    const polygon = rect(0, 0, 20, 12);
    const output = run(recipe, polygon);
    const screen = byComponent(output.facilities, 'led-screen')[0]!;
    const stageBack = Math.min(...byRole(output.facilities, 'stage').map(stage => Math.min(...facilityFootprintRing(stage).map(point => point.y))));
    // 大屏在舞台后沿的正后方 0.5 m 内；舞台后排到分区边还有 6 m 多的空当，大屏不该贴着分区边。
    expect(stageBack - (screen.position.y + screen.size.depth / 2)).toBeGreaterThan(0);
    expect(stageBack - (screen.position.y + screen.size.depth / 2)).toBeLessThan(1);
    expect(screen.position.y).toBeGreaterThan(2);
  });

  it('论坛：背面留出讲台面，讲台离第一排 2.5 m、大屏在讲台后面，座位面向背面', () => {
    const recipe = recipeOf('zone-forum');
    const polygon = rect(0, 0, 26, 18);
    const output = run(recipe, polygon);
    expect(output.report.completion).toBe('complete');
    const firstRowFront = Math.min(...byRole(output.facilities, 'table').map(table => Math.min(...facilityFootprintRing(table).map(point => point.y))));
    const lectern = byComponent(output.facilities, 'lectern')[0]!;
    const screen = byComponent(output.facilities, 'led-screen')[0]!;
    expect(firstRowFront - lectern.position.y).toBeGreaterThanOrEqual(2.4);
    expect(firstRowFront - lectern.position.y).toBeLessThan(3.6);
    expect(screen.position.y).toBeLessThan(lectern.position.y);
    // 课堂式：座位全在桌子靠观众一侧，面向背面（讲台方向）；没有人背对讲台。
    const chairs = byRole(output.facilities, 'chair');
    expect(chairs).toHaveLength(output.report.unitCount * 8);
    expect(chairs.every(chair => Math.round(chair.rotationDeg) === 180)).toBe(true);
    expect(chairs.every(chair => byRole(output.facilities, 'table').some(table => table.position.y < chair.position.y))).toBe(true);
    expectGatePasses(recipe, polygon, output.facilities);
  });

  it('多件居中组件匀开成方阵：4 个拉伸棚各占一角、互不压', () => {
    const recipe = recipeOf('zone-beer-hall');
    const polygon = rect(0, 0, 26, 18);
    const output = run(recipe, polygon);
    const marquees = byRole(output.facilities, 'marquee');
    expect(marquees).toHaveLength(4);
    const xs = [...new Set(marquees.map(item => Math.round(item.position.x * 10) / 10))].sort((a, b) => a - b);
    const ys = [...new Set(marquees.map(item => Math.round(item.position.y * 10) / 10))].sort((a, b) => a - b);
    expect(xs).toHaveLength(2);
    expect(ys).toHaveLength(2);
    expect(output.report.completion).toBe('complete');
    expectGatePasses(recipe, polygon, output.facilities);
  });
});

describe('凹形与障碍', () => {
  const l: PlanPoint[] = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 24 }, { x: 0, y: 24 }];
  const inNotch = (item: PlanFacility) => facilityFootprintRing(item).some(point => point.x > 10 + 1e-6 && point.y > 10 + 1e-6);

  it('L 形就餐区：两块核心都排上桌，没有任何一件跨进凹口', () => {
    const recipe = recipeOf('zone-dining');
    const output = run(recipe, l);
    expect(output.report.unitCount).toBeGreaterThanOrEqual(4);
    expect(output.facilities.some(inNotch)).toBe(false);
    expectGatePasses(recipe, l, output.facilities);
  });

  it('狭长场地（沿街 40×6）：单排摊位排得开', () => {
    const recipe = recipeOf('zone-booths');
    const polygon = rect(0, 0, 40, 6);
    const output = run(recipe, polygon);
    expect(byRole(output.facilities, 'booth').length).toBeGreaterThanOrEqual(8);
    expectGatePasses(recipe, polygon, output.facilities);
  });

  it('锁定件在分区中间：重排避开它，它原地不动', () => {
    const recipe = recipeOf('zone-dining');
    const polygon = rect(0, 0, 20, 14);
    const generator = sizeOf('generator');
    const generatorModel = catalog.get('generator')!;
    const fixed: PlanFacility = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      templateId: generator.templateId,
      ...(generatorModel.status === 'missing' ? {} : { modelOverride: generatorModel.ref.modelSlug }),
      name: '发电机 1', position: { x: 10, y: 7 }, rotationDeg: 0, size: { width: generator.width, depth: generator.depth },
      zoneId: ZONE_ID, notes: '', locked: true,
    };
    const plan: SitePlanData = { ...emptyPlan(), zones: [zoneStub(recipe, polygon)], facilities: [fixed] };
    const output = run(recipe, polygon, {}, {}, plan);
    expect(output.facilities.find(item => item.id === fixed.id)).toBeDefined();
    for (const item of output.facilities.filter(item => item.id !== fixed.id)) {
      expect(clearForObject(item, { ...plan, facilities: output.facilities.filter(other => other.id !== item.id) }, zoneStub(recipe, polygon))).toBe(true);
    }
  });
});

describe('缺口如实', () => {
  it('艺术装置：必需件目录里没有 → 未完成，不拿别的东西冒充', () => {
    const recipe = recipeOf('zone-art');
    const output = run(recipe, rect(0, 0, 16, 12));
    const report = output.report.components.find(item => item.role === 'art-installation')!;
    expect(report.status).toBe('missing-catalog');
    expect(output.report.completion).toBe('incomplete');
    expect(output.report.gaps.join(' ')).toContain('art-installation');
    expect(output.facilities.some(item => /装置/.test(item.name))).toBe(false);
  });

  it('预算上限：件数不超过 maxFacilities，回执里有差额', () => {
    const polygon = rect(0, 0, 24, 16);
    const output = run(recipeOf('zone-dining'), polygon, { limits: { maxFacilities: 20 } });
    expect(output.facilities.length).toBeLessThanOrEqual(20);
    expect(output.facilities.length).toBeGreaterThan(0);
    expect(output.report.gaps.join(' ')).toContain('预算');
    expect(output.report.completion).toBe('partial');
    expectGatePasses(recipeOf('zone-dining'), polygon, output.facilities);
  });

  it('保持畅通区：不摆家具，状态为完成', () => {
    const output = run(recipeOf('zone-keepclear'), rect(0, 0, 12, 4));
    expect(output.facilities).toHaveLength(0);
    expect(output.report.completion).toBe('complete');
  });

  it('槽位归属键：单元按组、组件按「角色 + 第几件」、铺装按自己', () => {
    expect(recipeOwnerKey('g12:chair-f1', ['chair'])).toBe('g12');
    expect(recipeOwnerKey('c:recycle-point', ['recycle-point'])).toBe('c:recycle-point#1');
    expect(recipeOwnerKey('c:recycle-point-2-recyclepoint', ['recycle-point'])).toBe('c:recycle-point#2');
    expect(recipeOwnerKey('c:workstation-2-table', ['workstation', 'table'])).toBe('c:workstation#2');
    expect(recipeOwnerKey('c:food-stall-fest-3-sink', ['food-stall', 'food-stall-fest', 'sink'])).toBe('c:food-stall-fest#3');
    expect(recipeOwnerKey('p7')).toBe('p7');
    // 稳定 id 是合法 UUID（契约的 z.uuid() 认版本位与变体位），重算同一个。
    expect(recipeFacilityId(ZONE_ID, 'g1:table')).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
    expect(recipeFacilityId(ZONE_ID, 'g1:table')).toBe(recipeFacilityId(ZONE_ID, 'g1:table'));
    expect(recipeFacilityId(ZONE_ID, 'g1:table')).not.toBe(recipeFacilityId(ZONE_ID, 'g1:chair-f1'));
  });

  it('全部内置分区配方都能跑：不抛错、回执字段完整、落下的件都在分区里、整份方案过校验闸', () => {
    for (const recipe of ZONE_RECIPES.values()) {
      const polygon = rect(0, 0, 26, 18);
      const output = run(recipe, polygon);
      expect(Number.isFinite(output.report.areaM2), recipe.id).toBe(true);
      expect(output.report.recipeId).toBe(recipe.id);
      expect(Number.isFinite(output.report.netAreaM2), recipe.id).toBe(true);
      for (const item of output.facilities) {
        expect(facilityFootprintRing(item).every(point => planPointInRing(point, polygon)), `${recipe.id} ${item.name}`).toBe(true);
      }
      expectGatePasses(recipe, polygon, output.facilities);
    }
  });
});
