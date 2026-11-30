/**
 * plan 批次放置差集守卫纯函数层（阶段 2 铺垫；对齐 legacy `catalog-placement-guard`
 * `runOwnMutation` 的内容差集校验）。
 *
 * 设计红线：
 * - 纯函数、不可变；不接 React/store/context/网络；不碰 legacy 三链；入参不被改写。
 * - 本层只回答「after 相对 before 这份 plan 的内容差集是否恰好新增一件实体」；
 *   身份基线（projectId / epoch / session / 选中图层）由壳通道另判，不在本层。
 * - 内容相等复用 `planSnapshotsEqual`（键序无关、数组顺序有关），不依赖对象引用相等。
 * - 旧包缺省集合按空数组处理；不补默认外框、不编字段。
 */

import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { planSnapshotsEqual } from './plan-history';

/**
 * 参与「新增一件」判定的摆放实体集合（对齐 `sitePlanDataSchema` 的实体清单）。
 * `levels`（图层定义）与 `buildings`（OSM 足迹）不是放置物料：其变化不记为 single-add，
 * 由剥离后整份全等比对捕获为 `mutated-existing`。
 */
const ENTITY_COLLECTIONS = [
  'zones',
  'facilities',
  'routes',
  'nodes',
  'workers',
  'vehicles',
  'measurements',
  'annotations',
  'walls',
] as const;

type EntityCollectionKey = (typeof ENTITY_COLLECTIONS)[number];

interface EntityLike {
  id: string;
}

export type PlanPlacementDiff =
  | { kind: 'unchanged' }
  | { kind: 'single-add'; id: string }
  | {
      kind: 'other-change';
      reason:
        | 'removed-entity'
        | 'no-add'
        | 'multiple-adds'
        | 'id-mismatch'
        | 'mutated-existing';
    };

function collectionOf(plan: SitePlanData, key: EntityCollectionKey): readonly EntityLike[] {
  const value = plan[key] as readonly EntityLike[] | undefined;
  return value ?? [];
}

function stripId(plan: SitePlanData, key: EntityCollectionKey, id: string): EntityLike[] {
  return collectionOf(plan, key).filter(item => item.id !== id);
}

/**
 * 判别一次放置动作前后的两份 plan：
 *
 * - `unchanged`：内容全等（没有任何改动）；
 * - `single-add`：after 恰好比 before 多一件实体（id 唯一），剥离该 id 后两份全等；
 * - `other-change`：有移除、没有新增、多件新增、指定 id 不匹配，或既有实体 / 非集合字段被改动。
 *
 * `placedId` 可选：动作声称放下的实体 id；给定时新增 id 必须与之相等，否则 `id-mismatch`。
 * `reason` 只作调试判别，界面文案由壳层按既有口径产出，本层不生成 UI 提示。
 */
export function classifyPlanPlacementDiff(
  before: SitePlanData,
  after: SitePlanData,
  placedId?: string,
): PlanPlacementDiff {
  if (planSnapshotsEqual(before, after)) return { kind: 'unchanged' };

  const added: { key: EntityCollectionKey; id: string }[] = [];
  let removedCount = 0;

  for (const key of ENTITY_COLLECTIONS) {
    const beforeItems = collectionOf(before, key);
    const afterItems = collectionOf(after, key);
    const beforeIds = new Set(beforeItems.map(item => item.id));
    const afterIds = new Set(afterItems.map(item => item.id));
    for (const item of afterItems) {
      if (!beforeIds.has(item.id)) added.push({ key, id: item.id });
    }
    for (const item of beforeItems) {
      if (!afterIds.has(item.id)) removedCount += 1;
    }
  }

  if (removedCount > 0) return { kind: 'other-change', reason: 'removed-entity' };
  if (added.length === 0) return { kind: 'other-change', reason: 'no-add' };
  if (added.length > 1) return { kind: 'other-change', reason: 'multiple-adds' };

  const addedEntry = added[0]!;
  if (placedId !== undefined && placedId !== addedEntry.id) {
    return { kind: 'other-change', reason: 'id-mismatch' };
  }

  // 剥离新增件后，其余实体与非集合字段必须与 before 全等；否则既有件被改动或字段漂移。
  // 原集合缺省（undefined）的可选集合保持 undefined，不补空数组——否则与旧包形态不一致。
  const stripped = { ...after } as Record<EntityCollectionKey, EntityLike[] | undefined>;
  for (const key of ENTITY_COLLECTIONS) {
    stripped[key] = collectionOf(after, key).length === 0 && after[key] === undefined
      ? undefined
      : stripId(after, key, addedEntry.id);
  }
  if (!planSnapshotsEqual(before, stripped)) {
    return { kind: 'other-change', reason: 'mutated-existing' };
  }
  return { kind: 'single-add', id: addedEntry.id };
}
