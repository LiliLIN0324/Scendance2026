/**
 * 配方注册表（R1）：注册即校验，按说法识别活动。
 *
 * 口径（规格真源 §5）：注册时校验版本与引用完整性；不合格直接抛错，
 * 不把半成品配方放进运行时。识别说法**先长后短**，避免「Grok 线下聚会（相亲市集）」落成更泛的那条。
 */

import { GROK_MEETUP } from '../definitions/grok-meetup';
import { COMPOSITIONS } from '../definitions/compositions';
import { ZONES } from '../definitions/zones';
import { assertValid, validateDefinitions, type Definitions, type ValidationResult } from './validate';
import type { ActivityRecipeDef, CompositionDef, ZoneRecipeDef } from '../types';

export const BUILTIN_DEFINITIONS: Definitions = {
  zones: ZONES,
  compositions: COMPOSITIONS,
  activities: [GROK_MEETUP],
};

export interface RecipeRegistry {
  zones: ReadonlyMap<string, ZoneRecipeDef>;
  compositions: ReadonlyMap<string, CompositionDef>;
  activities: ReadonlyMap<string, ActivityRecipeDef>;
  /** 注册时的校验结果：error 为空才允许构造成功；warning 记的是缺件与待补依据。 */
  validation: ValidationResult;
}

function buildMaps(definitions: Definitions) {
  return {
    zones: new Map(definitions.zones.map((zone) => [zone.id, zone])),
    compositions: new Map(definitions.compositions.map((composition) => [composition.id, composition])),
    activities: new Map(definitions.activities.map((activity) => [activity.id, activity])),
  };
}

/** 注册一组定义；有 error 就 throw（内容见 `assertValid`）。 */
export function createRegistry(definitions: Definitions): RecipeRegistry {
  const validation = validateDefinitions(definitions);
  assertValid(validation.issues, '配方注册');
  return { ...buildMaps(definitions), validation };
}

/** 内置注册表：模块加载时就校验一次；改了配方不通过会当场炸，而不是等生成时才发现。 */
export const builtinRegistry: RecipeRegistry = createRegistry(BUILTIN_DEFINITIONS);

export function resolveZoneRecipe(registry: RecipeRegistry, id: string): ZoneRecipeDef | null {
  return registry.zones.get(id) ?? null;
}

export function resolveComposition(registry: RecipeRegistry, id: string): CompositionDef | null {
  return registry.compositions.get(id) ?? null;
}

/**
 * 按原话识别活动：把每个活动的 match 按长度从长到短排，命中第一个即返回。
 * 长度比较用去空白后的字符数，「grok bot meetup」优先于「grok meetup」。
 */
export function matchActivity(registry: RecipeRegistry, rawText: string): ActivityRecipeDef | null {
  const text = rawText.toLowerCase().replace(/\s+/g, '');
  let best: { activity: ActivityRecipeDef; length: number } | null = null;
  for (const activity of registry.activities.values()) {
    for (const keyword of activity.match) {
      const needle = keyword.toLowerCase().replace(/\s+/g, '');
      if (!needle) continue;
      if (!text.includes(needle)) continue;
      if (!best || needle.length > best.length) best = { activity, length: needle.length };
    }
  }
  return best?.activity ?? null;
}

/** 列出某个活动按当前条件会纳入哪些分区（不含未知的现场条件）。 */
export function plannedZoneKeys(activity: ActivityRecipeDef, rawText: string, params: Record<string, number>): string[] {
  const text = rawText.toLowerCase();
  return activity.zones
    .filter((requirement) => requirement.requirement !== 'optional' || true)
    .filter((requirement) => {
      const when = requirement.when;
      if (!when) return true;
      if (when.paramAtLeast && (params[when.paramAtLeast.key] ?? 0) < when.paramAtLeast.min) return false;
      if (when.keywords) {
        const hit = when.keywords.some((keyword) => text.includes(keyword.toLowerCase()));
        const anyHit = when.anyOf?.some((nested) =>
          (nested.keywords ?? []).some((keyword) => text.includes(keyword.toLowerCase())),
        );
        if (!hit && !anyHit) return false;
      }
      return true;
    })
    .map((requirement) => requirement.key);
}
