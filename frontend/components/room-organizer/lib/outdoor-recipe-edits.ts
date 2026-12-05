import type { PlanPoint, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { loadRecipeCatalog, zoneRecipeById } from './event-recipes/registry';
import { computeSmartZoneLayout, type SmartZoneState } from './smart-zone-layout';
import { validateWorkflowPlan } from './outdoor-agent-planning';
import { buildSiteFrame } from './event-recipes/site-frame';
import { recipeFacilityId } from './event-recipes/layout/fill';
import { connectRecipeZones, recipeRoadDependents, recipeZoneConnectorId } from './recipe-road-layout';

export interface RecipeZoneEdit {
  zoneId: string;
  shiftEastM?: number;
  shiftNorthM?: number;
  areaScale?: number;
  variant?: string;
  reflow?: boolean;
}

/** Only explicit, named, metric commands are resolved locally. Ambiguous directions stay with the agent. */
export function readRecipeZoneEdit(plan: SitePlanData, rules: SmartZoneState, text: string): RecipeZoneEdit | null {
  const targets = plan.zones.filter(zone => rules[zone.id]?.recipe && text.includes(zone.name));
  if (targets.length !== 1) return null;
  const zoneId = targets[0]!.id;
  const shift = text.match(/(?:往|向)(东|西|南|北)(?:侧|边)?(?:移动|挪动|挪|移)?\s*(\d+(?:\.\d+)?)\s*(?:米|m)(?![a-z])/iu);
  if (shift) {
    const distance = Number(shift[2]);
    if (!(distance > 0 && distance <= 1000)) throw new Error('分区位移必须在 0–1000 米之间，未修改。');
    return { zoneId, ...(['东', '西'].includes(shift[1]!)
      ? { shiftEastM: distance * (shift[1] === '东' ? 1 : -1) }
      : { shiftNorthM: distance * (shift[1] === '北' ? 1 : -1) }) };
  }
  const scale = text.match(/(?:面积)?\s*(缩小|扩大|增加|减少)\s*(\d+(?:\.\d+)?)\s*[%％]/u);
  if (scale) {
    const amount = Number(scale[2]) / 100;
    const areaScale = ['缩小', '减少'].includes(scale[1]!) ? 1 - amount : 1 + amount;
    if (!(areaScale > 0 && areaScale <= 10)) throw new Error('面积变化超出可用范围，未修改。');
    return { zoneId, areaScale };
  }
  if (/(?:换成|改成|改为|换为).{0,4}长桌/u.test(text)) {
    const recipe = zoneRecipeById(rules[zoneId]!.recipe!.id);
    const variant = Object.entries(recipe?.unit?.variants ?? {}).find(([key, value]) => key === 'long' || /长桌/.test(value.label));
    if (!variant) throw new Error('这个分区配方没有长桌变体，未替换其他物件。');
    return { zoneId, variant: variant[0] };
  }
  return /重新排|重排|重新布置/u.test(text) ? { zoneId, reflow: true } : null;
}

export async function applyRecipeZoneEdit(plan: SitePlanData, rules: SmartZoneState, edit: RecipeZoneEdit): Promise<{ plan: SitePlanData; rules: SmartZoneState; notes: string[] }> {
  const zone = plan.zones.find(item => item.id === edit.zoneId);
  const rule = rules[edit.zoneId];
  if (!zone || !rule?.recipe) throw new Error('当前分区没有可用配方绑定，未修改。');
  const moving = Boolean(edit.shiftEastM || edit.shiftNorthM || edit.areaScale);
  if (moving && (/(?:锁定|不可移动|固定位置|保留原位)/u.test(zone.notes)
    || plan.facilities.some(item => item.zoneId === zone.id && (item.locked || /(?:锁定|不可移动|固定位置|保留原位)/u.test(item.notes))))) {
    throw new Error('目标分区包含锁定的位置或物件，未移动或缩放。');
  }
  await loadRecipeCatalog();
  const center = { x: (Math.min(...zone.polygon.map(p => p.x)) + Math.max(...zone.polygon.map(p => p.x))) / 2,
    y: (Math.min(...zone.polygon.map(p => p.y)) + Math.max(...zone.polygon.map(p => p.y))) / 2 };
  const scale = Math.sqrt(edit.areaScale ?? 1);
  const mapPoint = (p: PlanPoint): PlanPoint => ({ x: center.x + (p.x - center.x) * scale + (edit.shiftEastM ?? 0),
    y: center.y + (p.y - center.y) * scale + (edit.shiftNorthM ?? 0) });
  const polygon = zone.polygon.map(mapPoint);
  // A move carries all contents; a resize reflows automatic items while preserving hand edits.
  const translate = <T extends { position: PlanPoint }>(item: T): T => ({ ...item, position: {
    x: item.position.x + (edit.shiftEastM ?? 0), y: item.position.y + (edit.shiftNorthM ?? 0) } });
  const working = { ...plan, zones: plan.zones.map(item => item.id === zone.id ? { ...item, polygon } : item),
    facilities: plan.facilities.map(item => item.zoneId === zone.id ? translate(item) : item),
    workers: plan.workers.map(item => item.zoneId === zone.id ? translate(item) : item) };
  const nextRule = { ...rule, recipe: { ...rule.recipe, ...(edit.variant ? { variant: edit.variant } : {}) },
    managed: Object.fromEntries(Object.entries(rule.managed).map(([slot, item]) => [slot, translate(item)])) };
  const result = computeSmartZoneLayout(working, zone.id, polygon, nextRule);
  let next = result.plan;
  const roadNotes: string[] = [];
  if (moving) {
    const ownedId = recipeZoneConnectorId(zone.id);
    const owned = plan.routes.find(route => route.id === ownedId);
    const dependents = owned ? recipeRoadDependents(plan, owned.id) : { routeIds: [], nodeIds: [] };
    const shared = dependents.routeIds.length > 0 || dependents.nodeIds.length > 0;
    const roadBase = { ...next, routes: next.routes.filter(route => route.id !== ownedId || shared) };
    const connections = connectRecipeZones(roadBase, [zone.id], buildSiteFrame(roadBase));
    // An existing working connection cannot silently disappear during a local edit.
    if (owned && connections.gaps.length) throw new Error(`分区修改会断开现有连接，未应用：${connections.gaps.join('；')}`);
    const routes = connections.routes.map(route => shared && route.id === ownedId
      ? { ...route, id: recipeFacilityId(`recipe-zone-road-${JSON.stringify(polygon)}`, zone.id) } : route);
    next = { ...roadBase, routes: [...roadBase.routes, ...routes] };
    roadNotes.push(...connections.gaps);
    if (shared) roadNotes.push('共用支路保持原位，目标分区另接通路。');
  }
  validateWorkflowPlan(plan, next);
  return { plan: next, rules: { ...rules, [zone.id]: result.rule },
    notes: [`${zone.name}已按指定参数重排；其他分区保持不变。`, ...roadNotes,
      ...(result.stats.limited ? ['目标分区仍有未满足的配方内容，请核对实际落位。'] : [])] };
}
