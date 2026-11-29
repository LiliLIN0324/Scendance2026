/**
 * 方案版本信封视图（阶段 1 地基前端侧）。
 *
 * 把两种已存在的运行态 / 草稿态派生为统一的「版本视图」，供上下文与将来备份快照接线读取。
 *
 * 护栏口径（2026-11-29 复核，接线时不得绕过）：
 * - `planId` 是方案快照稳定 uuid；本机草稿当前没有独立快照 id 槽，这里回落 null，
 *   绝不拿 `projectId` / house-id / `remoteActivityId` 凑 uuid。持久发号归云端子资源表闸门。
 * - `revision` 是已确认的持久版本号；本机草稿只认云端回执 `remoteRevision`，未同步为 null。
 *   编辑器内 `planRevision` 是结论失效计数，不进本视图、不冒充持久版本。
 * - `updatedAt` 取已确认快照 / 本机记录时间戳；`dirty` 表示盘上有未被云端确认的改动。
 * - 本层只做现状派生，不造数据、不另起第二套持久计数。
 */

import type { SitePlanVersioned } from './site-plan-store';
import type { OutdoorProjectRecord } from './outdoor-project-store';

export interface PlanVersionView {
  /** 方案快照稳定 uuid；本机草稿未发号时为 null。 */
  readonly planId: string | null;
  /** 已确认持久版本号；无云端回执 / 内存空行为 null。 */
  readonly revision: number | null;
  readonly updatedAt: string | null;
  /** 是否存在未提交 / 未确认改动。 */
  readonly dirty: boolean;
}

const EMPTY: PlanVersionView = { planId: null, revision: null, updatedAt: null, dirty: false };

/** 从版本化内存 store 状态派生视图。空行（从未保存）回落全 null。 */
export function versionFromStore(state: SitePlanVersioned | null): PlanVersionView {
  if (!state) return EMPTY;
  const snapshot = state.snapshot;
  if (!snapshot) return { ...EMPTY, dirty: state.dirty };
  return {
    planId: snapshot.planId,
    revision: state.revision,
    updatedAt: snapshot.updatedAt,
    dirty: state.dirty,
  };
}

/** 从本机草稿记录派生视图。无独立快照 id 槽；revision 只取云端回执 remoteRevision。 */
export function versionFromRecord(record: OutdoorProjectRecord | null): PlanVersionView {
  if (!record) return EMPTY;
  const revision =
    typeof record.remoteRevision === 'number' && Number.isFinite(record.remoteRevision)
      ? record.remoteRevision
      : null;
  const updatedAt =
    typeof record.updatedAt === 'string' && record.updatedAt ? record.updatedAt : null;
  return {
    planId: null,
    revision,
    updatedAt,
    dirty: Boolean(record.unsyncedPlan),
  };
}
