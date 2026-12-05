import { describe, expect, it, vi } from 'vitest';
import { planRouteKinds, planZoneSemanticLabels, planZoneSemantics } from '../../../../supabase/functions/_shared/site-plan';
import * as recipeRegistry from './event-recipes/registry';
import { LABOR_ROLES } from './oneplan-catalog';
import {
  CUSTOM_ZONE_LABEL,
  PLANNING_BLOCK_KEYWORDS,
  PLANNING_CATALOG_BLOCK_LABEL,
  PLANNING_CATALOG_BLOCKS,
  PLANNING_LABOR_KEYWORDS,
  PLANNING_NODE_KIND_KEYWORDS,
  PLANNING_ROUTE_KEYWORDS,
  PLANNING_ZONE_KEYWORDS,
  filterPlanningEntries,
  groupPlanningEntries,
  nextCustomZoneName,
  normalizePlanningQuery,
  planningBlockAliasMatches,
  planningEntryMatches,
  planningNextToolMode,
  planningZoneEntries,
  suggestPlanningBlock,
  type PlanningCatalogBlock,
} from './planning-catalog-view';

/** 「分区」块里的一件：和面板里真实塞进去的形状一致。 */
const zone = (semantic: string, label: string, extra = '') => ({
  block: 'zone' as PlanningCatalogBlock,
  label,
  keywords: `${semantic} ${extra}`,
});

/** 和面板里一致：展示名 + `English slug` 当关键词。 */
const entry = (block: PlanningCatalogBlock, label: string, keywords = '') => ({ block, label, keywords });

const catalog = [
  entry('scope', '用地红线', PLANNING_BLOCK_KEYWORDS.scope),
  zone('stage', '舞台区', PLANNING_ZONE_KEYWORDS.stage!),
  zone('audience', '观众区', PLANNING_ZONE_KEYWORDS.audience!),
  zone('parking', '停车区', PLANNING_ZONE_KEYWORDS.parking!),
  entry('entrance', '入口', PLANNING_NODE_KIND_KEYWORDS.entry!),
  entry('entrance', '出口', PLANNING_NODE_KIND_KEYWORDS.exit!),
  entry('entrance', '公共卫生间', 'toilet wc 洗手间 slug-toilet'),
  entry('indoor', '楼梯', 'stairs slug-stairs 楼梯'),
  entry('indoor', '单开门', 'door slug-door 门'),
  entry('route', '人行', PLANNING_ROUTE_KEYWORDS.pedestrian!),
  entry('route', '车辆', PLANNING_ROUTE_KEYWORDS.vehicle!),
  entry('labor', '保安', PLANNING_LABOR_KEYWORDS['保安']!),
  entry('labor', '医务人员', PLANNING_LABOR_KEYWORDS['医务人员']!),
];

describe('planning zone entries', () => {
  it('覆盖全部 24 类活动，数据源包含必需、可选与带触发条件的候选', () => {
    expect(recipeRegistry.ACTIVITY_RECIPES.size).toBe(24);
    const requirements = [...recipeRegistry.ACTIVITY_RECIPES.values()].flatMap(activity => activity.zones);
    expect(requirements.some(zone => zone.requirement === 'required')).toBe(true);
    expect(requirements.some(zone => zone.requirement === 'optional')).toBe(true);
    expect(requirements.some(zone => zone.when)).toBe(true);
  });

  it.each([...recipeRegistry.ACTIVITY_RECIPES.values()])('$label：所有分区按数据源原顺序保留原名、语义、用途与独立键', activity => {
    const before = structuredClone(activity);
    const entries = planningZoneEntries(activity.id);
    expect(entries.map(({ key, label, semantic, purpose }) => ({ key, label, semantic, purpose }))).toEqual(activity.zones.map(requirement => {
      const recipe = recipeRegistry.zoneRecipeById(requirement.recipe);
      expect(recipe, `${activity.id}/${requirement.key} 的配方必须存在`).toBeDefined();
      return {
        key: `${activity.id}-${requirement.key}`,
        label: requirement.label ?? recipe!.label,
        semantic: recipe!.semantic,
        purpose: recipe!.purpose,
      };
    }));
    expect(new Set(entries.map(entry => entry.key)).size).toBe(activity.zones.length);
    expect(planningZoneEntries(activity.label)).toEqual(entries);
    expect(planningZoneEntries(`  ${activity.id}  `)).toEqual(entries);
    for (const [index, requirement] of activity.zones.entries()) {
      const recipe = recipeRegistry.zoneRecipeById(requirement.recipe)!;
      const entry = entries[index]!;
      for (const keyword of [recipe.id, ...recipe.aliases, recipe.semantic, ...PLANNING_ZONE_KEYWORDS[recipe.semantic]!.split(' '), activity.label]) {
        expect(planningEntryMatches(entry, keyword), `${entry.key} 应能搜索 ${keyword}`).toBe(true);
      }
    }
    expect(activity).toEqual(before);
  });

  it.each([undefined, null, '', '   \u3000', '未登记的活动类型'])('未识别活动 %s 时只返回契约通用分区，不编造名称或用途', activityText => {
    expect(planningZoneEntries(activityText)).toEqual(planZoneSemantics.map(semantic => ({
      key: semantic,
      label: planZoneSemanticLabels[semantic],
      semantic,
      keywords: `${semantic} ${PLANNING_ZONE_KEYWORDS[semantic] ?? ''}`,
    })));
  });

  it('科技大会沿用主会场舞台和科技展台；同配方不同 key 不合并，也不展开 count', () => {
    const entries = planningZoneEntries('筹备科技大会');
    expect(entries).toEqual(planningZoneEntries('tech-conference'));
    expect(entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'tech-conference-keynote-stage', label: '主会场舞台', semantic: 'stage', purpose: 'performance' }),
      expect.objectContaining({ key: 'tech-conference-forums', label: '平行论坛', semantic: 'functional', purpose: 'audience' }),
      expect.objectContaining({ key: 'tech-conference-roundtable', label: '圆桌', semantic: 'functional', purpose: 'audience' }),
      expect.objectContaining({ key: 'tech-conference-expo', label: '科技展台', semantic: 'functional', purpose: 'exhibition' }),
      expect.objectContaining({ key: 'tech-conference-poster', label: '海报展示', semantic: 'functional', purpose: 'exhibition' }),
    ]));
    expect(entries.filter(entry => entry.key === 'tech-conference-forums')).toHaveLength(1);
    expect(filterPlanningEntries(entries, 'zone-forum').map(entry => entry.label)).toEqual(['平行论坛', '圆桌']);
    expect(filterPlanningEntries(entries, 'zone-exhibition').map(entry => entry.label)).toEqual(['科技展台', '海报展示']);
    expect(filterPlanningEntries(entries, '主会场舞台').map(entry => entry.key)).toEqual(['tech-conference-keynote-stage']);
    expect(filterPlanningEntries(entries, '科技大会')).toEqual(entries);
    expect(filterPlanningEntries(entries, '不存在的分区')).toEqual([]);
    expect(filterPlanningEntries(entries, '')).toBe(entries);
    expect(filterPlanningEntries(planningZoneEntries(), 'PARKING').map(entry => entry.key)).toEqual(['parking']);
  });

  it('已识别活动的引用配方缺失时显式报错，不静默漏掉候选', () => {
    const lookup = vi.spyOn(recipeRegistry, 'zoneRecipeById').mockReturnValueOnce(undefined);
    try {
      expect(() => planningZoneEntries('tech-conference')).toThrow('活动 tech-conference 的分区 keynote-stage 缺少配方 zone-stage');
    } finally {
      lookup.mockRestore();
    }
  });
});

describe('planning catalog view model', () => {
  it('每个块都有标签和别名词，加块忘配文案会被这条挡下', () => {
    for (const block of PLANNING_CATALOG_BLOCKS) {
      expect(PLANNING_CATALOG_BLOCK_LABEL[block]).toBeTruthy();
      expect(PLANNING_BLOCK_KEYWORDS[block]).toBeTruthy();
    }
  });

  it('分区 / 动线别名表跟 site-plan 契约的枚举一一对齐', () => {
    for (const semantic of planZoneSemantics) expect(PLANNING_ZONE_KEYWORDS[semantic]).toBeTruthy();
    for (const kind of planRouteKinds) expect(PLANNING_ROUTE_KEYWORDS[kind]).toBeTruthy();
    for (const kind of ['entry', 'exit', 'both']) expect(PLANNING_NODE_KIND_KEYWORDS[kind]).toBeTruthy();
  });

  it('九个岗位每个都有别名词，加岗位忘配会被这条挡下', () => {
    for (const role of LABOR_ROLES) expect(PLANNING_LABOR_KEYWORDS[role]).toBeTruthy();
  });

  it('归一化抹平大小写与中英文空白', () => {
    expect(normalizePlanningQuery('  VIP 区 ')).toBe('vip区');
    expect(normalizePlanningQuery('舞台\u3000区')).toBe('舞台区');
    expect(normalizePlanningQuery('')).toBe('');
  });

  it('口语、中文名、English、slug 都能命中', () => {
    // 「门」同时打中出入口这一件和室内的单开门——两个块都该出，别再按块过滤。
    expect(filterPlanningEntries(catalog, '门').map(e => e.label)).toEqual(['入口', '单开门']);
    expect(filterPlanningEntries(catalog, '舞台').map(e => e.label)).toEqual(['舞台区']);
    expect(filterPlanningEntries(catalog, 'stage').map(e => e.label)).toEqual(['舞台区']);
    expect(filterPlanningEntries(catalog, 'PARKING').map(e => e.label)).toEqual(['停车区']);
    expect(filterPlanningEntries(catalog, '洗手间').map(e => e.label)).toEqual(['公共卫生间']);
    expect(filterPlanningEntries(catalog, 'slug-toilet').map(e => e.label)).toEqual(['公共卫生间']);
    expect(filterPlanningEntries(catalog, '红线').map(e => e.label)).toEqual(['用地红线']);
    // 室内构件：中文名、English、slug 三条路都要通（用户一会儿说「楼梯」一会儿说 stairs）。
    expect(filterPlanningEntries(catalog, '楼梯').map(e => e.label)).toEqual(['楼梯']);
    expect(filterPlanningEntries(catalog, 'stairs').map(e => e.label)).toEqual(['楼梯']);
    expect(filterPlanningEntries(catalog, 'door').map(e => e.label)).toEqual(['单开门']);
  });

  it('岗位按素材面板人群页的叫法也能找到（那边叫医护，这边叫医务人员）', () => {
    expect(filterPlanningEntries(catalog, '医护').map(e => e.label)).toEqual(['医务人员']);
    expect(filterPlanningEntries(catalog, '安保').map(e => e.label)).toEqual(['保安']);
    expect(filterPlanningEntries(catalog, '医务人员').map(e => e.label)).toEqual(['医务人员']);
  });

  it('整块的说法（动线 / 门 / 分区 / 岗位）命中整块，而不是只出字面那一件', () => {
    expect(planningBlockAliasMatches('route', '动线')).toBe(true);
    expect(planningBlockAliasMatches('route', '流线')).toBe(true);
    expect(planningBlockAliasMatches('route', '后勤')).toBe(false); // 后勤是服务动线这一件，不是整块
    expect(planningBlockAliasMatches('entrance', '门')).toBe(true);
    expect(planningBlockAliasMatches('indoor', '室内')).toBe(true);
    expect(planningBlockAliasMatches('indoor', '楼梯')).toBe(true);
    expect(planningBlockAliasMatches('indoor', '分区')).toBe(false);
    expect(planningBlockAliasMatches('labor', '岗位')).toBe(true);
    expect(planningBlockAliasMatches('labor', '工作人员')).toBe(true);
    expect(planningBlockAliasMatches('labor', '布岗')).toBe(true);
    expect(planningBlockAliasMatches('labor', '动线')).toBe(false);
    expect(planningBlockAliasMatches('zone', '分区')).toBe(true);
    expect(planningBlockAliasMatches('scope', '地界')).toBe(true);
    expect(planningBlockAliasMatches('zone', '路线')).toBe(false);
    expect(planningBlockAliasMatches('zone', '')).toBe(true); // 空查询 = 不筛
  });

  it('打不中就返回空，空查询原样返回（不复制）', () => {
    expect(filterPlanningEntries(catalog, '停机坪')).toEqual([]);
    expect(filterPlanningEntries(catalog, '   ')).toBe(catalog);
    expect(planningEntryMatches({ label: '入口' }, '')).toBe(true);
  });

  it('下一步建议按场地落地顺序推导，举着工具时不啰嗦', () => {
    const base = { toolMode: 'view', boundaryPoints: 4, zoneCount: 2, nodeCount: 1, routeCount: 1 };
    expect(suggestPlanningBlock({ ...base, boundaryPoints: 0 })).toBe('scope');
    expect(suggestPlanningBlock({ ...base, zoneCount: 0 })).toBe('zone');
    expect(suggestPlanningBlock({ ...base, nodeCount: 0 })).toBe('entrance');
    expect(suggestPlanningBlock({ ...base, routeCount: 0 })).toBe('route');
    expect(suggestPlanningBlock(base)).toBeNull();
    expect(suggestPlanningBlock({ ...base, boundaryPoints: 0, toolMode: 'boundary' })).toBeNull();
    expect(suggestPlanningBlock({ ...base, zoneCount: 0, toolMode: 'zone' })).toBeNull();
  });

  it('「下一步」块有对应的可执行工具档', () => {
    expect(planningNextToolMode('scope')).toBe('boundary');
    expect(planningNextToolMode('zone')).toBe('zone');
    expect(planningNextToolMode('entrance')).toBe('node');
    expect(planningNextToolMode('route')).toBe('route');
  });

  it('室内构件与工作人员不参与「下一步」：纯户外场地没门没楼梯、没人流也不用布岗', () => {
    // 四类场地要素都齐了、室内构件与岗位都没动，也不该指路。
    expect(suggestPlanningBlock({ toolMode: 'view', boundaryPoints: 4, zoneCount: 1, nodeCount: 1, routeCount: 1 })).toBeNull();
  });

  it('分组固定六块顺序、丢掉空块，入参乱序不影响输出', () => {
    const shuffled = [catalog[11]!, catalog[1]!, catalog[0]!, catalog[7]!, catalog[10]!];
    // 2026-12-01 用户「路线出现在出入口的上方」：路线块排在出入口块之前。
    expect(groupPlanningEntries(shuffled).map(g => g.block)).toEqual(['scope', 'zone', 'route', 'indoor', 'labor']);
    expect(groupPlanningEntries(catalog).map(g => g.block)).toEqual(['scope', 'zone', 'route', 'entrance', 'indoor', 'labor']);
    expect(groupPlanningEntries([catalog[1]!]).map(g => g.block)).toEqual(['zone']);
    expect(groupPlanningEntries([])).toEqual([]);
    expect(groupPlanningEntries(shuffled)[1]!.items.map(e => e.label)).toEqual(['舞台区']);
    expect(groupPlanningEntries(shuffled)[2]!.items.map(e => e.label)).toEqual(['车辆']);
    expect(groupPlanningEntries(shuffled)[3]!.items.map(e => e.label)).toEqual(['楼梯']);
    expect(groupPlanningEntries(shuffled)[4]!.items.map(e => e.label)).toEqual(['保安']);
  });

  it('自定义分区：默认名按已用名字顺延，删掉中间一片也不会撞名', () => {
    // 2026-12-01 用户：「很多分区会有自定义的名字」。
    expect(CUSTOM_ZONE_LABEL).toBe('自定义');
    expect(nextCustomZoneName([])).toBe('自定义区域 1');
    expect(nextCustomZoneName(['自定义区域 1', '自定义区域 2'])).toBe('自定义区域 3');
    expect(nextCustomZoneName(['自定义区域 1', '自定义区域 3'])).toBe('自定义区域 2');
    // 别人起的中文名不参与编号，只避开同名。
    expect(nextCustomZoneName(['舞台区', '宠物寄存'])).toBe('自定义区域 1');
    expect(nextCustomZoneName([' 自定义区域 1 '])).toBe('自定义区域 2');
  });
});
