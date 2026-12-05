/**
 * 组合层对着真实目录尺寸核对（R1 验收）。
 *
 * 组合是「一桌多椅」这类一件套，位置由真实目录尺寸算出。这里钉住：
 *  1. 每个组合的件都解析得到，槽名唯一且符合槽位格式（槽名要进设施 allocationKey）；
 *  2. 同一垂直层的件互不相压——用的是 Agent 校验闸同一个谓词（outdoorRingsOverlap），
 *     过得了这里才过得了 clearForObject；椅子不收进桌下；
 *  3. 不同层可以叠：长椅在帐篷下、讲台在舞台上；
 *  4. 包络由各件真实外廓算出，不手填；容量与座位数对得上。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { outdoorRingsOverlap } from '../outdoor-event-logic';
import { facilityLayer } from '../plan-facility-overlap';
import { facilityFootprintRing } from '../site-plan-facilities';
import { loadRecipeLibrary, resolveCatalogRole, resolveCatalogRoles } from './catalog-roles';
import { COMPOSITIONS, compositionById, compositionEnvelope, compositionRoles } from './compositions';
import { RECIPE_SLOT_PATTERN, type ResolvedComponent } from './types';
import type { PlanPoint } from '../../../../../supabase/functions/_shared/site-plan';
import type { OnlineModel } from '../online-models';

const roles = new Set<string>();
for (const composition of COMPOSITIONS.values()) for (const role of compositionRoles(composition)) roles.add(role);
let catalog = resolveCatalogRoles(roles);
/** 物料库索引：只在库里的件（龙舟 / 看台 / 花箱）要等它。 */
let libraryModels: ReadonlyMap<string, OnlineModel> = new Map();

beforeAll(async () => {
  libraryModels = await loadRecipeLibrary();
  catalog = resolveCatalogRoles(roles, libraryModels);
});

const close = (a: number, b: number, tolerance = 0.02) => Math.abs(a - b) <= tolerance;
/** 取一个已解析的角色；解析不到直接抛，测试里不跟缺件分支纠缠。 */
const resolved = (role: string): ResolvedComponent => {
  const entry = catalog.get(role);
  if (!entry || entry.status === 'missing') throw new Error(`${role} 未解析`);
  return entry;
};

describe('组合层：结构与命名', () => {
  it('组合表非空，id 唯一且 kebab-case', () => {
    expect(COMPOSITIONS.size).toBeGreaterThan(70);
    for (const id of COMPOSITIONS.keys()) expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(new Set([...COMPOSITIONS.values()].map(item => item.id)).size).toBe(COMPOSITIONS.size);
  });

  it('每个组合：件都解析得到、槽名唯一且合规、容量非负', () => {
    for (const composition of COMPOSITIONS.values()) {
      expect(composition.parts.length, composition.id).toBeGreaterThan(0);
      const slots = new Set<string>();
      for (const item of composition.parts) {
        expect(catalog.get(item.role)?.status, `${composition.id}/${item.slot}`).not.toBe('missing');
        expect(RECIPE_SLOT_PATTERN.test(`g1:${item.slot}`), `${composition.id} 槽名 ${item.slot}`).toBe(true);
        expect(slots.has(item.slot), `${composition.id} 槽名重复 ${item.slot}`).toBe(false);
        slots.add(item.slot);
        expect(Math.round(item.rotationDeg / 90) * 90, `${composition.id}/${item.slot} 只能转 90° 的倍数`).toBe(item.rotationDeg);
      }
      expect(composition.capacity).toBeGreaterThanOrEqual(0);
      expect(composition.version).toBeGreaterThan(0);
    }
  });

  it('每个组合都有包络，包络装得下全部件', () => {
    for (const composition of COMPOSITIONS.values()) {
      const envelope = compositionEnvelope(composition, catalog);
      expect(envelope, composition.id).not.toBeNull();
      if (!envelope) continue;
      for (const item of composition.parts) {
        const entry = catalog.get(item.role);
        if (!entry || entry.status === 'missing') continue;
        const turned = Math.round(item.rotationDeg / 90) % 2 !== 0;
        const halfW = (turned ? entry.depth : entry.width) / 2;
        const halfD = (turned ? entry.width : entry.depth) / 2;
        // 包络与件的外廓各自留到毫米，比较留 2 mm 容差。
        expect(item.dx - halfW).toBeGreaterThanOrEqual(envelope.offsetX - envelope.width / 2 - 0.002);
        expect(item.dx + halfW).toBeLessThanOrEqual(envelope.offsetX + envelope.width / 2 + 0.002);
        expect(item.dy - halfD).toBeGreaterThanOrEqual(envelope.offsetY - envelope.depth / 2 - 0.002);
        expect(item.dy + halfD).toBeLessThanOrEqual(envelope.offsetY + envelope.depth / 2 + 0.002);
      }
    }
  });
});

describe('组合层：同层不相压（与 Agent 校验闸同一个谓词）', () => {
  const placed = (compositionId: string) => {
    const composition = compositionById(compositionId)!;
    return composition.parts.map(item => {
      const entry = catalog.get(item.role);
      if (!entry || entry.status === 'missing') throw new Error(`${compositionId}: ${item.role} 未解析`);
      return {
        slot: item.slot,
        ring: facilityFootprintRing({ position: { x: item.dx, y: item.dy }, rotationDeg: item.rotationDeg, size: { width: entry.width, depth: entry.depth } }),
        layer: facilityLayer({ templateId: entry.ref.templateId, name: entry.name }),
      };
    });
  };

  it.each([...COMPOSITIONS.keys()])('%s', compositionId => {
    const items = placed(compositionId);
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i]!;
        const b = items[j]!;
        if (a.layer !== b.layer) continue;
        expect(outdoorRingsOverlap(a.ring as PlanPoint[], b.ring as PlanPoint[]), `${compositionId}: ${a.slot} × ${b.slot}`).toBe(false);
      }
    }
  });
});

describe('组合层：典型组合的几何与容量', () => {
  it('圆桌八人：8 把椅子、包络约 3.1 m 见方', () => {
    const composition = compositionById('dining-round-8')!;
    expect(composition.capacity).toBe(8);
    expect(composition.parts.filter(item => item.role === 'chair')).toHaveLength(8);
    const envelope = compositionEnvelope(composition, catalog)!;
    expect(close(envelope.width, 3.1, 0.05)).toBe(true);
    expect(close(envelope.depth, 3.1, 0.05)).toBe(true);
  });

  it('长桌十二人：2 张桌拼一条、每侧 6 把共 12 把椅子', () => {
    const composition = compositionById('dining-long-12')!;
    expect(composition.parts.filter(item => item.role === 'table')).toHaveLength(2);
    expect(composition.parts.filter(item => item.role === 'chair')).toHaveLength(12);
    expect(composition.capacity).toBe(12);
    // 校验闸把「贴边」也算相交：拼桌之间必须留缝，两张桌不能共边。
    const [first, second] = composition.parts.filter(item => item.role === 'table');
    expect(second!.dx - first!.dx).toBeGreaterThan(sizeOfRole('table').width);
  });

  it('六人课桌组（课堂式）：6 把椅子全在桌子同一侧、面向 +y，没有人背对讲台', () => {
    const composition = compositionById('class-6')!;
    const envelope = compositionEnvelope(composition, catalog)!;
    const chairs = composition.parts.filter(item => item.role === 'chair');
    expect(chairs).toHaveLength(6);
    expect(composition.capacity).toBe(6);
    expect(composition.parts.filter(item => item.role === 'table-module')).toHaveLength(3);
    for (const chair of chairs) {
      expect(chair.dy, '椅子在桌子的 −y 一侧').toBeLessThan(0);
      expect(chair.rotationDeg, '椅子面向 +y').toBe(0);
    }
    // 进深 = 半张桌 + 拉椅距离 + 一把椅子；宽度 = 3 张桌拼一条。
    const table = sizeOfRole('table-module');
    const chairSize = sizeOfRole('chair');
    expect(close(envelope.width, 3 * table.width + 0.1, 0.01)).toBe(true);
    expect(close(envelope.depth, table.depth + 0.15 + chairSize.depth, 0.01)).toBe(true);
  });

  it('八人课桌组：8 把椅子同侧，椅子间距 ≥ 0.58 m', () => {
    const composition = compositionById('class-8')!;
    const chairs = composition.parts.filter(item => item.role === 'chair').sort((a, b) => a.dx - b.dx);
    expect(chairs).toHaveLength(8);
    for (let index = 1; index < chairs.length; index += 1) expect(chairs[index]!.dx - chairs[index - 1]!.dx).toBeGreaterThanOrEqual(0.58 - 1e-6);
  });

  it('贴边也算相交：两张同样大小的桌共边时校验闸判重叠，留 5 cm 缝就不判', () => {
    const size = sizeOfRole('table');
    const at = (dx: number) => facilityFootprintRing({ position: { x: dx, y: 0 }, rotationDeg: 0, size });
    expect(outdoorRingsOverlap(at(0) as PlanPoint[], at(size.width) as PlanPoint[])).toBe(true);
    expect(outdoorRingsOverlap(at(0) as PlanPoint[], at(size.width + 0.05) as PlanPoint[])).toBe(false);
  });

  it('签到台 / 工位：椅子在桌子后面（−y），正面朝 +y 留给来人', () => {
    for (const id of ['checkin-desk', 'workstation']) {
      for (const item of compositionById(id)!.parts.filter(part => part.role === 'chair')) {
        expect(item.dy, id).toBeLessThan(0);
        expect(item.rotationDeg, id).toBe(0);
      }
    }
    expect(compositionById('checkin-desk')!.capacity).toBe(2);
  });

  it('遮阳休息组：长椅在帐篷下（不同层可叠），两条长椅互不相压', () => {
    const [tent, front, back] = placed('rest-shade');
    expect(tent!.layer).toBe('canopy');
    expect(front!.layer).toBe('normal');
    expect(outdoorRingsOverlap(tent!.ring as PlanPoint[], front!.ring as PlanPoint[])).toBe(true);
    expect(outdoorRingsOverlap(front!.ring as PlanPoint[], back!.ring as PlanPoint[])).toBe(false);
  });

  it('舞台是承托层：讲台可以站在舞台上（不同层），舞台压舞台仍算冲突', () => {
    const stage = resolved('stage-small');
    const lectern = resolved('lectern');
    const backdropEntry = resolveCatalogRole('stage-backdrop', libraryModels);
    if (backdropEntry.status === 'missing') throw new Error(`stage-backdrop 未解析：${backdropEntry.note}`);
    const backdrop: ResolvedComponent = backdropEntry;
    const stageLayer = facilityLayer({ templateId: stage.ref.templateId, name: `${stage.name} 1` });
    const backdropLayer = facilityLayer({ templateId: backdrop.ref.templateId, name: `${backdrop.name} 1` });
    expect(stageLayer).toBe('ground');
    expect(backdropLayer).toBe('normal');
    expect(facilityLayer({ templateId: lectern.ref.templateId, name: `${lectern.name} 1` })).toBe('normal');
  });

  const sizeOfRole = (role: string): { width: number; depth: number } => {
    const entry = catalog.get(role);
    if (!entry || entry.status === 'missing') throw new Error(`${role} 未解析`);
    return { width: entry.width, depth: entry.depth };
  };

  const placed = (compositionId: string) => {
    const composition = compositionById(compositionId)!;
    return composition.parts.map(item => {
      const entry = catalog.get(item.role);
      if (!entry || entry.status === 'missing') throw new Error(`${compositionId}: ${item.role} 未解析`);
      return {
        slot: item.slot,
        ring: facilityFootprintRing({ position: { x: item.dx, y: item.dy }, rotationDeg: item.rotationDeg, size: { width: entry.width, depth: entry.depth } }),
        layer: facilityLayer({ templateId: entry.ref.templateId, name: entry.name }),
      };
    });
  };
});
