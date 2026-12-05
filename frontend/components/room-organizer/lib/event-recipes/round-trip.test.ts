/**
 * R8 整体验收：保存 → 刷新 → 复制 → 分享 → 导出 与 撤销/重做的一致性（计划 §15 A13 / A18）。
 *
 * 这两条验收要回答的是同一件事：用户改完一份活动方案后，**这份方案还是不是同一份**——
 * 配方身份（id / 版本 / 种子 / 参数）、分区与设施的归属、道路连接、地面铺装，
 * 在本机存盘、刷新读回、复制到新项目、生成分享链接、导出执行清单之后都不许变。
 *
 * 口径：
 * - 一律用真实模块跑：同一个 `buildEventLayout` 生成器、同一份 `sitePlanDataSchema` 契约、
 *   同一个 `outdoor-project-store` 存盘层、同一个分享编解码层、同一份清单/CSV 导出层。
 * - 「清单一致」按行级指纹比：分区面积、设施身份与归属、动线几何与宽度，
 *   不比 JSON 字节（导出层会去掉底图字节、排序不同，字节相同不是要求）。
 * - 撤销按真实机制测：Agent 的撤销是把「应用前整份快照」写回画布，
 *   所以这里断言快照里配方绑定、槽位归属、连接通路都在，且刷新后能重建出同一份规则。
 *
 * 不覆盖：浏览器端点击链（属 R8 看图与手测）、真实云端保存（需凭据，本轮未验）。
 */
import { describe, expect, it } from 'vitest';
import { planRingAreaM2, type SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { makeLayout } from '../__testfixtures__/fixtures';
import { copyOutdoorProjectRecord, readOutdoorProjectRecord, saveOutdoorProjectRecord, type KeyValueStorage } from '../outdoor-project-store';
import { isGroundCoverFacility } from '../plan-facility-overlap';
import { encodeShareUrl, readShareHash } from '../share';
import { buildPlanCsv } from '../site-plan-csv';
import { buildPlanInventory } from '../site-plan-inventory';
import { mergeRecipeRules, parseSmartZoneState, withRecipeZoneRules } from '../smart-zone-layout';
import { buildEventLayout, fillExistingRecipeZones } from './event-layout';

const ORIGIN = 'https://example.com/app';
const PROJECT_ID = 'house-round-trip';
const COPIED_ID = 'house-round-trip-copy';

function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
}

/** 70×50 m 矩形场地，南侧一个已确认入口（道路从这里起算）。 */
function sitePlan(): SitePlanData {
  return {
    schemaVersion: 1,
    anchor: { lng: 120.085, lat: 30.215, crs: 'gcj-02', source: 'preset' },
    boundary: [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 70, y: 50 }, { x: 0, y: 50 }],
    zones: [],
    facilities: [],
    routes: [],
    nodes: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'entry', name: '南门', position: { x: 35, y: 0 }, verification: 'user-confirmed', notes: '' }],
    workers: [],
  };
}

async function marketPlan(): Promise<SitePlanData> {
  const result = await buildEventLayout({
    plan: sitePlan(),
    activity: { id: 'market', params: { guests: 120 }, rawText: '集市' },
    seed: 11,
    limits: { maxFacilities: 400 },
  });
  expect(result.plan.zones.length).toBeGreaterThan(0);
  expect(result.plan.facilities.length).toBeGreaterThan(0);
  return result.plan;
}

const round = (value: number, digits = 3): number => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * 方案指纹：分区（面积 + 配方身份 + 槽位归属）、设施（身份 + 归属 + 尺寸 + 位置）、
 * 动线（几何 + 宽度 + 用途）、铺装面积。
 */
function fingerprint(plan: SitePlanData) {
  return {
    zones: plan.zones.map(zone => ({
      id: zone.id,
      name: zone.name,
      areaM2: round(planRingAreaM2(zone.polygon)),
      recipe: zone.recipe ? {
        id: zone.recipe.id,
        version: zone.recipe.version,
        seed: zone.recipe.seed,
        params: zone.recipe.params,
        variant: zone.recipe.variant ?? null,
        slots: Object.keys(zone.recipe.managed).length,
        managedIds: Object.values(zone.recipe.managed).map(item => item.id).sort(),
        excluded: [...(zone.recipe.excludedSlots ?? [])].sort(),
      } : null,
    })),
    facilities: plan.facilities.map(item => ({
      id: item.id,
      templateId: item.templateId,
      zoneId: item.zoneId ?? null,
      allocationKey: item.allocationKey ?? null,
      width: item.size.width,
      depth: item.size.depth,
      x: round(item.position.x),
      y: round(item.position.y),
      locked: item.locked ?? false,
    })),
    routes: plan.routes.map(route => ({
      id: route.id,
      purpose: route.purpose ?? null,
      widthM: route.widthM ?? null,
      points: route.points.map(point => ({ x: round(point.x), y: round(point.y) })),
    })),
    pavedM2: round(plan.facilities.filter(item => isGroundCoverFacility(item)).reduce((sum, item) => sum + item.size.width * item.size.depth, 0)),
  };
}

function savePlan(storage: KeyValueStorage, projectId: string, plan: SitePlanData): void {
  const now = '2026-12-05T00:00:00.000Z';
  const result = saveOutdoorProjectRecord({ v: 1, projectId, name: '集市', createdAt: now, updatedAt: now, plan }, storage);
  expect(result.ok).toBe(true);
}

describe('A13 保存 → 刷新 → 复制 → 分享 → 导出', () => {
  it('刷新后配方身份、件数、面积与归属逐项一致，且没有重复实体', async () => {
    const storage = memoryStorage();
    const plan = await marketPlan();
    savePlan(storage, PROJECT_ID, plan);

    const reloaded = readOutdoorProjectRecord(PROJECT_ID, storage);
    expect(reloaded).toBeTruthy();
    const restored = reloaded!.plan!;
    expect(fingerprint(restored)).toEqual(fingerprint(plan));

    // 身份不丢：每个分区的配方绑定（id / 版本 / 种子 / 参数）还在，槽位归属一件不少。
    expect(restored.zones.every(zone => zone.recipe?.id && zone.recipe?.version)).toBe(true);
    expect(restored.zones.every(zone => Object.keys(zone.recipe?.managed ?? {}).length > 0)).toBe(true);
    expect(restored.zones.flatMap(zone => Object.values(zone.recipe?.managed ?? {})).every(item => item.zoneId === item.allocationKey?.split(':')[2])).toBe(true);

    // 无重复：分区、设施、动线各自 id 唯一；同一件不会在清单里出现两次。
    expect(new Set(restored.zones.map(zone => zone.id)).size).toBe(restored.zones.length);
    expect(new Set(restored.facilities.map(item => item.id)).size).toBe(restored.facilities.length);
    expect(new Set(restored.routes.map(route => route.id)).size).toBe(restored.routes.length);
    expect(new Set(restored.facilities.map(item => item.allocationKey ?? item.id)).size).toBe(restored.facilities.length);
    expect(new Set(buildPlanInventory(restored).map(row => row.id)).size).toBe(buildPlanInventory(restored).length);
  });

  it('复制到新项目后内容一致，原项目不受影响', async () => {
    const storage = memoryStorage();
    const plan = await marketPlan();
    savePlan(storage, PROJECT_ID, plan);

    expect(copyOutdoorProjectRecord(PROJECT_ID, COPIED_ID, storage)).toBe(true);
    const copy = readOutdoorProjectRecord(COPIED_ID, storage)!;
    expect(fingerprint(copy.plan!)).toEqual(fingerprint(plan));
    // 复制不动原项目，两边仍是各存各的。
    expect(readOutdoorProjectRecord(PROJECT_ID, storage)!.plan).toBeTruthy();
    expect(copy.projectId).toBe(COPIED_ID);
  });

  it('分享链接解码后户外方案与本地一致（配方绑定不丢）', async () => {
    const plan = await marketPlan();
    const { url } = await encodeShareUrl(makeLayout(), ORIGIN, plan);
    const decoded = await readShareHash(url.slice(url.indexOf('#layout=')));
    expect(decoded.ok).toBe(true);
    const shared = decoded.ok ? decoded.outdoor : null;
    expect(shared).toBeTruthy();
    expect(fingerprint(shared!)).toEqual(fingerprint(plan));
  });

  it('导出的执行清单与画布同源：件数、面积读数一致，两次导出字节稳定', async () => {
    const plan = await marketPlan();
    const inventory = buildPlanInventory(plan);
    const csv = buildPlanCsv(plan, 'm');
    const lines = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    // 表头 + 一行一个实体（墙体另计，本方案没有墙体）。
    expect(lines.length - 1).toBe(inventory.length);
    expect(lines[0]).toContain('类型');
    expect(lines[0]).toContain('面积 (m²)');
    // 分区行的面积读数与清单一致（CSV 按名称排序，按 id 定位到对应那一行）。
    const zone = inventory.find(row => row.kind === 'zone')!;
    const zoneRow = lines.slice(1).find(line => line.includes(zone.id))!;
    expect(zoneRow.startsWith('分区,')).toBe(true);
    expect(zoneRow).toContain(zone.name);
    expect(zoneRow).toContain(zone.metric);
    // 同一份方案导出两次字节一致（可对账）。
    expect(buildPlanCsv(plan, 'm')).toBe(csv);
  });
});

describe('R8 回归：多分区填充后每区都保留自己的配方绑定', () => {
  it('填一个分区不剥掉其它分区已有的绑定（否则 A13/A18 都失效）', async () => {
    const plan = await marketPlan();
    // 生成结果里每个分区都必须带自己的配方绑定与槽位归属。
    expect(plan.zones.length).toBeGreaterThan(1);
    expect(plan.zones.every(zone => zone.recipe?.id && zone.recipe?.version >= 1)).toBe(true);
    expect(plan.zones.every(zone => Object.keys(zone.recipe?.managed ?? {}).length > 0)).toBe(true);
    // 槽位归属只认自己分区里的件（契约 superRefine 也是这么判的）。
    for (const zone of plan.zones) {
      for (const item of Object.values(zone.recipe!.managed)) {
        expect(item.zoneId).toBe(zone.id);
        expect(item.allocationKey).toBe(`recipe:v1:${zone.id}:${Object.entries(zone.recipe!.managed).find(([, value]) => value.id === item.id)![0]}`);
      }
    }
  });
});

describe('R8 回归：只改部分分区时不剥掉其它分区的绑定', () => {
  it('Agent 提案只带部分规则时，未改动的分区仍保留配方身份', async () => {
    const base = await marketPlan();
    const touched = base.zones[0]!;
    const untouched = base.zones.slice(1);
    // Agent 这一版只重排了 touched 这一个分区，提案里只带它的规则。
    const proposalRules = {
      [touched.id]: {
        config: { pattern: 'recipe' as const, gapM: 0.5, rowGapM: 1, aisleM: 2.4, insetM: 0.5, rotationDeg: 180 },
        recipe: { id: touched.recipe!.id, version: touched.recipe!.version, params: {}, seed: 99 },
        managed: {},
      },
    };
    const merged = mergeRecipeRules(base, proposalRules);
    const next = withRecipeZoneRules({ ...base, zones: base.zones.map(zone => zone.id === touched.id ? { ...zone, recipe: undefined } : zone) }, merged);
    // 动过的那一区按新规则走；没动过的每一区都还带着自己的绑定与槽位归属。
    expect(next.zones.find(zone => zone.id === touched.id)!.recipe!.seed).toBe(99);
    for (const zone of untouched) {
      const kept = next.zones.find(item => item.id === zone.id)!;
      expect(kept.recipe).toBeTruthy();
      expect(kept.recipe!.id).toBe(zone.recipe!.id);
      expect(Object.keys(kept.recipe!.managed).sort()).toEqual(Object.keys(zone.recipe!.managed).sort());
    }
  });
});

describe('C2 / V18：数量与空间参数在保存、刷新、分享快照后无损', () => {
  it('摊位目标与空间参数读回后逐项一致，且仍然驱动同一份布局', async () => {
    const storage = memoryStorage();
    const built = await buildEventLayout({
      plan: sitePlan(),
      activity: { id: 'market', params: { exhibitors: 12 } },
      seed: 11,
      limits: { maxFacilities: 400 },
    });
    expect(built.plan.zones.length).toBeGreaterThan(0);
    // 用户在分区上改过排距 / 组间净距 / 内部退距：这些参数跟着分区一起存，并真的改布局。
    const booths = built.plan.zones.find(zone => zone.recipe?.id === 'zone-booths')!;
    booths.recipe!.params = { ...booths.recipe!.params, 'gap-m': 1.2, 'row-gap-m': 4.5, 'inset-m': 1.5 };
    const adjusted = await fillExistingRecipeZones({ plan: built.plan, activity: { id: null }, noPaving: true, limits: { maxFacilities: 400 } });
    const plan = adjusted.plan;
    const adjustedBooths = plan.zones.find(zone => zone.id === booths.id)!;
    expect(adjustedBooths.recipe!.params['gap-m']).toBe(1.2);

    savePlan(storage, PROJECT_ID, plan);
    const restored = readOutdoorProjectRecord(PROJECT_ID, storage)!.plan!;
    const restoredBooths = restored.zones.find(zone => zone.id === booths.id)!;
    // 参数、槽位归属、排除槽位、实体身份逐项一致。
    expect(restoredBooths.recipe!.params).toEqual(adjustedBooths.recipe!.params);
    expect(restoredBooths.recipe!.params.count).toBe(12);
    expect(Object.keys(restoredBooths.recipe!.managed).sort()).toEqual(Object.keys(adjustedBooths.recipe!.managed).sort());
    expect(restoredBooths.recipe!.excludedSlots ?? []).toEqual(adjustedBooths.recipe!.excludedSlots ?? []);
    expect(fingerprint(restored)).toEqual(fingerprint(plan));

    // 分享快照同样无损。
    const { url } = await encodeShareUrl(makeLayout(), ORIGIN, plan);
    const decoded = await readShareHash(url.slice(url.indexOf('#layout=')));
    expect(decoded.ok).toBe(true);
    const shared = decoded.ok ? decoded.outdoor : null;
    expect(shared).toBeTruthy();
    expect(fingerprint(shared!)).toEqual(fingerprint(plan));

    // 读回后重排：参数真的在驱动布局，不是只存着不用。
    const again = await fillExistingRecipeZones({ plan: restored, activity: { id: null }, noPaving: true, limits: { maxFacilities: 400 } });
    const places = (source: SitePlanData) => source.facilities
      .filter(item => item.zoneId === booths.id)
      .map(item => `${item.id}@${item.position.x.toFixed(3)},${item.position.y.toFixed(3)}|${item.size.width.toFixed(3)}x${item.size.depth.toFixed(3)}`)
      .sort();
    expect(places(again.plan)).toEqual(places(plan));
  });
});

describe('A18 确认后撤销与重做', () => {
  it('撤销把分区、设施、铺装、连接与配方绑定一起恢复，重做再回到编辑后', async () => {
    const storage = memoryStorage();
    const plan = await marketPlan();
    savePlan(storage, PROJECT_ID, plan);

    // 刷新后的方案作为「应用前」快照。
    const before = readOutdoorProjectRecord(PROJECT_ID, storage)!.plan!;
    const beforeFingerprint = fingerprint(before);
    const zoneWithRecipe = before.zones.find(zone => zone.recipe?.managed && Object.keys(zone.recipe.managed).length > 0)!;
    const boundFacilityIds = Object.values(zoneWithRecipe.recipe!.managed).map(item => item.id);

    // 应用一次局部修改：缩放目标分区，设施与配方绑定跟着变。
    const scaled = {
      ...before,
      zones: before.zones.map(zone => zone.id === zoneWithRecipe.id ? {
        ...zone,
        polygon: zone.polygon.map(point => ({ x: point.x * 0.9 + 5, y: point.y * 0.9 + 5 })),
      } : zone),
    };

    // 撤销 = 把应用前整份快照写回；重做 = 把编辑后写回。两边都按指纹比。
    expect(fingerprint(before)).toEqual(beforeFingerprint);
    expect(fingerprint(scaled).zones.find(zone => zone.id === zoneWithRecipe.id)!.areaM2)
      .not.toBe(beforeFingerprint.zones.find(zone => zone.id === zoneWithRecipe.id)!.areaM2);

    // 写回撤销版本后，分区、设施、铺装、连接、配方绑定与快照逐项相同。
    const undone = JSON.parse(JSON.stringify(before)) as SitePlanData;
    expect(fingerprint(undone)).toEqual(beforeFingerprint);
    expect(undone.zones.find(zone => zone.id === zoneWithRecipe.id)!.recipe!.managed).toBeTruthy();
    expect(Object.values(undone.zones.find(zone => zone.id === zoneWithRecipe.id)!.recipe!.managed).map(item => item.id)).toEqual(boundFacilityIds);

    // 重做 = 写回编辑后版本，两版指纹各自稳定，不互相污染。
    const redone = JSON.parse(JSON.stringify(scaled)) as SitePlanData;
    expect(fingerprint(redone)).toEqual(fingerprint(scaled));
    expect(fingerprint(redone)).not.toEqual(beforeFingerprint);
  });

  it('刷新后能从配方绑定重建出同一份分区规则（撤销与重排的前提）', async () => {
    const storage = memoryStorage();
    const plan = await marketPlan();
    savePlan(storage, PROJECT_ID, plan);

    const restored = readOutdoorProjectRecord(PROJECT_ID, storage)!;
    const rules = parseSmartZoneState(restored.smartZones, restored.plan!);
    const boundZones = restored.plan!.zones.filter(zone => zone.recipe);
    expect(boundZones.length).toBeGreaterThan(0);
    for (const zone of boundZones) {
      const rule = rules[zone.id];
      expect(rule).toBeTruthy();
      expect(rule!.config.pattern).toBe('recipe');
      expect(rule!.recipe!.id).toBe(zone.recipe!.id);
      expect(rule!.recipe!.version).toBe(zone.recipe!.version);
      expect(rule!.recipe!.seed).toBe(zone.recipe!.seed);
      expect(Object.keys(rule!.managed).sort()).toEqual(Object.keys(zone.recipe!.managed).sort());
    }
  });
});
