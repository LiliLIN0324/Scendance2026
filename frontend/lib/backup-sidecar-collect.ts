import { readSidecarRecord, type SidecarRecord } from './sidecar-records';
import type { BackupSidecarRecords } from './local-project-backup';

/**
 * 备份写侧：按当前 plan 的侧车 ref 收集要内嵌进信封的冻结记录副本（D6-4-2）。
 *
 * 口径与读侧 `resolveBackupSidecar` 对齐：
 * - ref 为空/空白：该槽位不收集，旧整包字段仍随 layout 进备份；
 * - 记录找不到 / 属别项目：`readSidecarRecord` 回落 undefined，槽位省略，不塞空壳；
 * - 信封/资料损坏：读取抛错，按该槽位省略处理，不能因为一条坏记录让整份备份失败；
 * - 绝不拿当前最新记录顶替缺失的 ref 记录。
 *
 * 返回 undefined 表示两个槽位都没有可内嵌的副本；调用方照旧走旧信封只读兼容。
 */
export interface BackupSidecarRefs {
  operationsRef?: string | undefined;
  planRef?: string | undefined;
}

async function collectSlot(
  scope: string,
  kind: SidecarRecord['kind'],
  refId: string | undefined,
): Promise<SidecarRecord | undefined> {
  const ref = refId?.trim();
  if (!ref) return undefined;
  try {
    return await readSidecarRecord(scope, kind, ref);
  } catch {
    // 损坏信封/资料：视同缺失，不阻断整份备份，也不并入当前草稿。
    return undefined;
  }
}

export async function collectBackupSidecarRecords(
  scope: string,
  refs: BackupSidecarRefs,
): Promise<BackupSidecarRecords | undefined> {
  const operations = await collectSlot(scope, 'operations', refs.operationsRef);
  const plan = await collectSlot(scope, 'plan', refs.planRef);
  const collected: BackupSidecarRecords = {};
  if (operations) collected.operations = operations;
  if (plan) collected.plan = plan;
  return collected.operations || collected.plan ? collected : undefined;
}
