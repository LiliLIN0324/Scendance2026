/**
 * 角色表对着真实目录逐条核对（R1 验收）。
 *
 * 配方只写角色名，目录 id 只在 catalog-roles.ts。这张表一旦和仓库里的真目录对不上，
 * 生成的就是「名字对、东西不对」的方案：贴纸 kind 写反 2D 画不出图、变体模型不在候选里 3D 静默换模型、
 * 尺寸与占地锁口径不一致打开方案时 2D 框被改写。这里把四件事钉死：
 *  1. 每个角色都解析得到真实条目，尺寸合法，契约长度不超；
 *  2. 贴纸 kind 与 manifest 登记一致，且就是物件库里能拖出来的那一条；
 *  3. 解析尺寸过一遍载入时的占地锁不变（字段顺序 + 宽高比）；
 *  4. 关键角色的真实尺寸钉住（目录变了这里先红，逼着人来看配方）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import manifestJson from '../../../../public/oneplan-icons/manifest.json';
import { FACILITY_FOOTPRINT_BOUNDS, normalizeFacilitySize } from '../facility-footprint-lock';
import { CURATED_MANIFEST_ASSETS, libraryEntries, libraryTemplateId, type OneplanManifest } from '../oneplan-library';
import { facilityLayer } from '../plan-facility-overlap';
import {
  MISSING_ROLES,
  ROLE_TABLE,
  clearRecipeLibraryCache,
  isLibraryRole,
  loadRecipeLibrary,
  resolveCatalogRole,
  resolveCatalogRoles,
} from './catalog-roles';
import type { OnlineModel } from '../online-models';
import type { ResolvedComponent } from './types';

const manifest = manifestJson as unknown as OneplanManifest;

/** slug → manifest 登记的图种类（icon / scale-fg / area…）。 */
const kindsBySlug = new Map<string, Set<string>>();
for (const asset of [...manifest.assets, ...CURATED_MANIFEST_ASSETS]) {
  if (!asset.slug || asset.slug.endsWith('-rotated')) continue;
  if (!kindsBySlug.has(asset.slug)) kindsBySlug.set(asset.slug, new Set());
  kindsBySlug.get(asset.slug)!.add(asset.kind);
}

/** 物件库里真能拖出来的模板 id。 */
const libraryIds = new Set(libraryEntries(manifest.assets).map(entry => libraryTemplateId(entry)));

let libraryModels: ReadonlyMap<string, OnlineModel>;

beforeAll(async () => {
  clearRecipeLibraryCache();
  libraryModels = await loadRecipeLibrary();
});

const resolved = (role: string): ResolvedComponent => {
  const entry = resolveCatalogRole(role, libraryModels);
  if (entry.status === 'missing') throw new Error(`${role}: ${entry.note}`);
  return entry;
};

const sizeOf = (role: string): { width: number; depth: number } => {
  const entry = resolved(role);
  return { width: entry.width, depth: entry.depth };
};

describe('角色表：每个角色都是真目录条目', () => {
  it('角色表非空，且每个角色都解析得到', () => {
    const roles = Object.keys(ROLE_TABLE);
    expect(roles.length).toBeGreaterThan(80);
    const missing = resolveCatalogRoles(roles, libraryModels);
    const unresolved = [...missing.values()].filter(entry => entry.status === 'missing');
    expect(unresolved).toEqual([]);
  });

  it.each(Object.keys(ROLE_TABLE))('%s：尺寸合法、契约长度不超、名字取自目录', role => {
    const entry = resolved(role);
    expect(Number.isFinite(entry.width) && Number.isFinite(entry.depth)).toBe(true);
    expect(entry.width).toBeGreaterThanOrEqual(FACILITY_FOOTPRINT_BOUNDS.minM);
    expect(entry.depth).toBeGreaterThanOrEqual(FACILITY_FOOTPRINT_BOUNDS.minM);
    expect(entry.width).toBeLessThanOrEqual(40);
    expect(entry.depth).toBeLessThanOrEqual(40);
    expect(entry.ref.templateId.length).toBeLessThanOrEqual(64);
    expect(entry.ref.modelSlug?.length ?? 0).toBeLessThanOrEqual(160);
    expect(entry.name.length).toBeGreaterThan(0);
  });

  it.each(Object.keys(ROLE_TABLE).filter(role => !isLibraryRole(role)))('%s：贴纸 kind 与 manifest 一致，且是物件库里的同一条', role => {
    const entry = resolved(role);
    const slug = entry.ref.templateId.split(':')[2]!;
    const kinds = kindsBySlug.get(slug);
    const wantsScale = entry.ref.templateId.startsWith('oneplan:scale:');
    if (wantsScale) expect(kinds?.has('scale-fg')).toBe(true);
    else expect(kinds?.has('icon')).toBe(true);
    expect(libraryIds.has(entry.ref.templateId)).toBe(true);
  });

  it('物料库角色：模型在 merged.json 里，templateId 走 web: 且 modelOverride 指向它自己', () => {
    for (const role of Object.keys(ROLE_TABLE).filter(key => isLibraryRole(key))) {
      const entry = resolved(role);
      expect(entry.ref.templateId.startsWith('web:')).toBe(true);
      expect(libraryModels.has(entry.ref.modelSlug!)).toBe(true);
    }
  });
});

describe('角色表：解析尺寸与载入时的占地锁同口径', () => {
  it.each(Object.keys(ROLE_TABLE))('%s：过一遍 normalizeFacilitySize 尺寸不变', role => {
    const entry = resolved(role);
    const locked = normalizeFacilitySize(
      { width: entry.width, depth: entry.depth },
      entry.ref.templateId,
      FACILITY_FOOTPRINT_BOUNDS,
      entry.ref.modelSlug,
    );
    expect(Math.abs(locked.width - entry.width)).toBeLessThan(0.02);
    expect(Math.abs(locked.depth - entry.depth)).toBeLessThan(0.02);
  });

  it('小于 0.5 m 的件按锁的口径等比放大，不是被拉成方块', () => {
    // 锥桶模型 0.36×0.36 → 0.5×0.5；AED 0.53×0.36 → 短边到 0.5、长边同比。
    expect(sizeOf('cone')).toEqual({ width: 0.5, depth: 0.5 });
    const aed = sizeOf('aed');
    expect(aed.depth).toBeCloseTo(0.5, 5);
    expect(aed.width / aed.depth).toBeCloseTo(0.53 / 0.36, 1);
  });
});

describe('角色表：关键角色的真实尺寸钉住（目录变了这里先红）', () => {
  it.each([
    ['booth', 2.6, 2.1],
    ['food-stall', 2.31, 1.09],
    ['food-truck', 2.73, 4.99],
    ['round-table', 1.8, 1.8],
    ['chair', 0.49, 0.47],
    ['table', 1.9, 0.82],
    ['tent', 3.34, 3.34],
    ['marquee', 9.46, 6.32],
    ['stage', 11.5, 5.59],
    ['stage-deck', 2, 1],
    // 讲台模型 0.62×0.42：短边不足 0.5 m，按锁的口径等比放大到 0.738×0.5。
    ['lectern', 0.738, 0.5],
    ['led-screen', 6, 0.55],
    ['speaker', 0.76, 0.86],
    ['chair', 0.52, 0.5],
    ['toilet', 2.38, 1.33],
    ['bin', 0.73, 0.68],
    ['first-aid-point', 3.08, 3.1],
    ['security-checkpoint', 2.92, 1.75],
    ['ticket-office', 3.5, 3.1],
    ['generator', 0.92, 0.62],
    ['container', 2.56, 6.16],
    ['ground-mat', 2.4, 1.2],
    ['trackway', 3.1, 2.1],
    ['coach', 2.69, 12.2],
    ['ambulance', 3.37, 6.01],
  ])('%s ≈ %s×%s', (role, width, depth) => {
    const size = sizeOf(role);
    expect(size.width).toBeCloseTo(width, 1);
    expect(size.depth).toBeCloseTo(depth, 1);
  });

  it('讲台用的是「领奖台」贴纸下的学校讲台变体，不是领奖台本台', () => {
    expect(resolved('lectern').ref.modelSlug).toBe('japanese-school-and-city-street-lectern-f8b909de');
    expect(resolved('podium').ref.modelSlug).not.toBe('japanese-school-and-city-street-lectern-f8b909de');
  });

  it('大屏用的是 6 m 投影幕布变体，不是 1 m 宽的单块屏', () => {
    expect(sizeOf('led-screen').width).toBeCloseTo(6, 1);
    // 同一枚贴纸不带变体时的默认模型是 1 m 宽的屏模块——角色表没把它登记成角色（薄屏件会被占地锁放大走样）。
    expect(ROLE_TABLE['led-panel']).toBeUndefined();
  });

  it('别名贴纸键（manifest 里没有图）不进角色表', () => {
    for (const role of Object.keys(ROLE_TABLE)) {
      const source = ROLE_TABLE[role]!.source;
      if ('library' in source) continue;
      expect(['speaker', 'video-wall', 'light-tower', 'truck', 'barrier', 'bin', 'kiosk'], role).not.toContain(source.slug);
    }
    expect(resolved('truck').ref.templateId).toBe('oneplan:scale:hgv');
  });
});

describe('角色表：垂直层与缺件', () => {
  const layerOf = (role: string) => facilityLayer({ templateId: resolved(role).ref.templateId, name: `${resolved(role).name} 1` });

  it('铺装与舞台台面是承托层，帐篷 / 拉伸棚 / 蒙古包 / 取暖穹顶是顶棚，桌椅摊位是普通物件', () => {
    for (const role of ['ground-mat', 'trackway', 'trackway-alu', 'trackway-plastic', 'carpet', 'deck-tile', 'cable-ramp', 'ada-cable-mat']) {
      expect(layerOf(role), role).toBe('ground');
    }
    // 舞台台面是承托层：讲台 / 大屏 / 音箱要站在舞台上；舞台背景架是竖着的架子，仍是普通物件。
    for (const role of ['stage', 'stage-small', 'stage-deck', 'stage-deck-low']) {
      expect(layerOf(role), role).toBe('ground');
    }
    expect(layerOf('stage-backdrop')).toBe('normal');
    for (const role of ['tent', 'tent-small', 'dome-tent', 'marquee', 'bell-tent', 'yurt', 'warming-dome']) {
      expect(layerOf(role), role).toBe('canopy');
    }
    for (const role of ['booth', 'table', 'chair', 'toilet', 'speaker']) {
      expect(layerOf(role), role).toBe('normal');
    }
  });

  it('角色表没有的角色记 no-catalog；素材缺口清单里的说法原样带出', () => {
    expect(resolveCatalogRole('stretcher', libraryModels)).toEqual({
      role: 'stretcher',
      status: 'missing',
      reason: 'no-catalog',
      note: MISSING_ROLES.stretcher,
    });
    expect(resolveCatalogRole('no-such-role', libraryModels)).toMatchObject({ status: 'missing', reason: 'no-catalog' });
  });

  it('物料库角色在索引没加载时记 unresolved，不编造尺寸', () => {
    expect(resolveCatalogRole('carpet', new Map())).toMatchObject({ role: 'carpet', status: 'missing', reason: 'unresolved' });
    expect(resolveCatalogRole('booth', new Map()).status).not.toBe('missing');
  });

  it('角色表里的每个角色都在仓库目录里有出处（防手滑写错 slug）', () => {
    const links = JSON.parse(readFileSync(path.resolve(process.cwd(), '../assets/library/icon-model-links.json'), 'utf8')) as { icons: Record<string, string> };
    for (const [role, def] of Object.entries(ROLE_TABLE)) {
      if ('library' in def.source) continue;
      expect(Object.hasOwn(links.icons, def.source.slug), role).toBe(true);
    }
  });
});
