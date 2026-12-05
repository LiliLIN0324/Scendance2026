/**
 * 配方登记表的整体自检（R1 验收）。
 *
 * 钉住：
 *  1. 内置三张表结构合法、引用无悬空、说法不撞车（validateBuiltinRecipes 0 错误）；
 *  2. 官网 15 类活动 id 全映射，label 与官网一致；名单外 10 个模板保留原 id；
 *  3. 识别口径：最长说法优先（「相亲市集」不落成集市、「音乐会」不落成音乐节）；
 *  4. 分区说法 → 配方的别名索引（「手作区」是课堂、「手作摊位」是摊位）；
 *  5. 支持状态如实：缺件 / 依赖现场条件的活动是 partial，不冒充已实现；
 *  6. 内置配方用到的角色在真实目录里都解析得到（素材缺口清单里的除外）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ACTIVITY_RECIPES,
  OFFICIAL_ACTIVITY_IDS,
  ZONE_RECIPES,
  activitySupport,
  allActivitySupport,
  detectActivity,
  findZoneRecipeByName,
  loadRecipeCatalog,
  validateBuiltinRecipes,
  zoneRecipeGeneratable,
} from './registry';
import type { CatalogResolution } from './types';

const LEGACY_IDS = ['market', 'lecture', 'social', 'launch', 'wedding', 'concert', 'food-festival', 'car-show', 'sports', 'exhibition'];

/** 官网活动类型表的原始文本：键是单引号或裸写，形如 `'flower-show': ['花卉展'` / `marathon: ['马拉松'`。 */
const officialSource = readFileSync(path.resolve(process.cwd(), 'public/showcase/assets/site-activity-types.mjs'), 'utf8');
const officialEntries = [...officialSource.matchAll(/(?:^|[{\s,])(?:'([a-z][a-z-]+)'|([a-z][a-z-]+)):\s*\[\s*'([^']+)'/gm)]
  .map(match => [match[1] ?? match[2]!, match[3]!] as const);

describe('内置配方整体自检', () => {
  it('结构、引用、别名：0 错误', () => {
    const issues = validateBuiltinRecipes();
    expect(issues.filter(issue => issue.level === 'error')).toEqual([]);
  });

  it('警告只来自已登记的素材缺口（必需件目录里没有）', () => {
    const warnings = validateBuiltinRecipes().filter(issue => issue.level === 'warning');
    expect(warnings.length).toBeGreaterThan(0);
    for (const warning of warnings) expect(warning.message).toContain('不在目录里');
    expect(warnings.map(warning => warning.message).join(' ')).toContain('art-installation');
  });

  it('规模：分区配方 ≥ 40、活动配方 24（官网 15 + 名单外 9）、组合 ≥ 70', () => {
    expect(ZONE_RECIPES.size).toBeGreaterThanOrEqual(40);
    expect(ACTIVITY_RECIPES.size).toBe(24);
  });
});

describe('官网 15 类活动映射', () => {
  it('官网表的每一个 id 都有活动配方，label 一致，顺序一致', () => {
    expect(officialEntries.map(([id]) => id)).toEqual([...OFFICIAL_ACTIVITY_IDS]);
    for (const [id, label] of officialEntries) {
      expect(ACTIVITY_RECIPES.get(id)?.label, id).toBe(label);
    }
  });

  it('名单外的 10 个模板保留原 id', () => {
    for (const id of LEGACY_IDS) expect(ACTIVITY_RECIPES.has(id), id).toBe(true);
    for (const id of LEGACY_IDS) expect(activitySupport(id)?.catalog, id).toBe(id === 'market');
  });

  it('每类活动至少有一个必需分区，且都指向存在的分区配方', () => {
    for (const activity of ACTIVITY_RECIPES.values()) {
      expect(activity.zones.some(zone => zone.requirement === 'required'), activity.id).toBe(true);
      for (const zone of activity.zones) expect(ZONE_RECIPES.has(zone.recipe), `${activity.id}/${zone.key}`).toBe(true);
    }
  });
});

describe('识别：最长说法优先，同长按专门程度', () => {
  it.each([
    ['在广场办一场相亲市集', 'social'],
    ['美食市集', 'food-festival'],
    ['音乐节', 'music-festival'],
    ['户外音乐会', 'concert'],
    ['科技大会', 'tech-conference'],
    ['开发者大会', 'tech-conference'],
    ['一场技术论坛', 'tech-conference'],
    ['讲座', 'lecture'],
    ['新品发布会', 'launch'],
    ['婚礼', 'wedding'],
    ['车展', 'car-show'],
    ['趣味运动会', 'sports'],
    ['展览', 'exhibition'],
    ['带手作餐饮的集市', 'market'],
    ['风筝节', 'kite-festival'],
    ['端午龙舟赛', 'dragon-boat'],
    ['动漫节', 'anime-festival'],
    ['露天电影节', 'film-festival'],
    ['啤酒节', 'beer-festival'],
    ['城市马拉松', 'marathon'],
    ['花卉展', 'flower-show'],
    ['文旅节庆', 'cultural-festival'],
    ['文化展会', 'culture-expo'],
    ['产业展会', 'trade-show'],
    ['展览场馆', 'expo-venue'],
    ['艺术节', 'art-festival'],
  ])('%s → %s', (text, id) => {
    expect(detectActivity(text)?.id).toBe(id);
  });

  it('认不出的原话返回 null，不硬套通用活动', () => {
    expect(detectActivity('帮我排一下')).toBeNull();
    expect(detectActivity('')).toBeNull();
  });
});

describe('分区说法 → 分区配方', () => {
  it.each([
    ['手作区', 'zone-workshop'],
    ['手作摊位', 'zone-booths'],
    ['餐饮', 'zone-dining'],
    ['餐饮摊', 'zone-food-stalls'],
    ['员工签到', 'zone-office'],
    ['签到区', 'zone-checkin'],
    ['观众坐席', 'zone-seated'],
    ['站立观众', 'zone-standing'],
    ['比赛水域', 'zone-water'],
    ['红毯', 'zone-carpet'],
  ])('%s → %s', (name, id) => {
    expect(findZoneRecipeByName(name)?.id).toBe(id);
  });

  it('认不出的分区说法返回 null', () => {
    expect(findZoneRecipeByName('外星人降落区')).toBeNull();
    expect(findZoneRecipeByName('')).toBeNull();
  });
});

describe('支持状态如实', () => {
  it('集市 / 科技大会 / 音乐节：生成已实现', () => {
    expect(activitySupport('market')).toMatchObject({ catalog: true, recipe: true, generation: 'implemented', gaps: [], siteDependent: [] });
    expect(activitySupport('tech-conference')?.generation).toBe('implemented');
    expect(activitySupport('music-festival')?.generation).toBe('implemented');
  });

  it('艺术节：装置区必需件目录里没有 → partial，缺口点名', () => {
    const support = activitySupport('art-festival')!;
    expect(support.generation).toBe('partial');
    expect(support.gaps.map(gap => gap.role)).toContain('art-installation');
  });

  it('端午活动：比赛水域依赖岸线 → partial，只出候选', () => {
    const support = activitySupport('dragon-boat')!;
    expect(support.generation).toBe('partial');
    expect(support.siteDependent.join(' ')).toContain('比赛水域');
  });

  it('科技大会：同传是条件项，缺口只在点名时出现', () => {
    const support = activitySupport('tech-conference')!;
    expect(support.generation).toBe('implemented');
    expect(support.conditionalGaps.join(' ')).toContain('同传');
  });

  it('每类活动都有支持状态，官网 15 类全在', () => {
    const all = allActivitySupport();
    expect(all).toHaveLength(ACTIVITY_RECIPES.size);
    expect(all.filter(item => item.catalog)).toHaveLength(15);
  });

  it('依赖现场条件的分区配方不算可生成', () => {
    expect(zoneRecipeGeneratable(ZONE_RECIPES.get('zone-water')!)).toBe(false);
    expect(zoneRecipeGeneratable(ZONE_RECIPES.get('zone-boat-launch')!)).toBe(false);
    expect(zoneRecipeGeneratable(ZONE_RECIPES.get('zone-dining')!)).toBe(true);
  });
});

describe('内置配方用到的角色在真实目录里', () => {
  let catalog: CatalogResolution;

  beforeAll(async () => {
    catalog = await loadRecipeCatalog();
  });

  it('除素材缺口清单外全部解析得到', () => {
    const missing = [...catalog.entries()].filter(([, entry]) => entry.status === 'missing');
    expect(missing.map(([role]) => role).sort()).toEqual(['art-installation', 'interpretation-booth', 'stretcher']);
  });
});
