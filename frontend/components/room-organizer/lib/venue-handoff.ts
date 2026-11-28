import { sitePlanDataSchema, type SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import {
  clearOutdoorProjectRecord,
  createStarterOutdoorPlan,
  readOutdoorProjectRecord,
  samePlanContent,
  saveOutdoorProjectRecord,
  type KeyValueStorage,
} from './outdoor-project-store';

export interface VenueHandoffSnapshot {
  version: 1;
  sourceActivityId: string | null;
  plan: SitePlanData;
}

/** Only venue geometry crosses into a fresh activity, never its design contents. */
export function venueHandoffPlan(candidate: SitePlanData): SitePlanData {
  const checked = sitePlanDataSchema.parse(candidate);
  const starter = createStarterOutdoorPlan();
  const { anchor: _defaultAnchor, ...empty } = starter;
  return sitePlanDataSchema.parse({
    ...empty,
    ...(checked.anchor ? { anchor: checked.anchor } : {}),
    boundary: checked.boundary.map(point => ({ ...point })),
  });
}

export function createVenueHandoffSnapshot(candidate: SitePlanData, sourceActivityId?: string | null): VenueHandoffSnapshot {
  return { version: 1, sourceActivityId: sourceActivityId ?? null, plan: venueHandoffPlan(candidate) };
}

export function parseVenueHandoffSnapshot(value: unknown): VenueHandoffSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<VenueHandoffSnapshot>;
  if (raw.version !== 1 || !('plan' in raw)) return null;
  try {
    return { version: 1, sourceActivityId: typeof raw.sourceActivityId === 'string' ? raw.sourceActivityId : null, plan: venueHandoffPlan(raw.plan as SitePlanData) };
  } catch { return null; }
}

/**
 * 新活动的场地先落盘并读回核对，再允许提交活动切换。
 *
 * 为什么不是「切完再存」：活动身份一旦切过去，画布就是新活动的；这时场地没写上，
 * 用户看到的是一个没有场地的空白活动，刷新后更回不来（旧活动已归档）。
 * 写不进/读回不一致时抛错，调用方据此放弃本次新建，原活动与归档都不动。
 */
export function persistVenueHandoffPlan(
  projectId: string,
  name: string,
  candidate: SitePlanData,
  storage?: KeyValueStorage | null,
): SitePlanData {
  const plan = venueHandoffPlan(candidate);
  const now = new Date().toISOString();
  // 活动级规划不顶「最近项目」指针：与 commitFreshActivityLayout 的既有口径一致。
  const saved = saveOutdoorProjectRecord({ v: 1, projectId, name, createdAt: now, updatedAt: now, plan }, storage, false);
  if (!saved.ok) throw new Error('新活动的场地未能写入本机存储，原活动未改变。请释放存储空间后重试。');
  const back = readOutdoorProjectRecord(projectId, storage);
  if (!back?.plan || back.projectId !== projectId || !samePlanContent(back.plan, plan)) {
    throw new Error('新活动的场地写入后核对不一致，原活动未改变。请重试。');
  }
  return back.plan;
}

/**
 * 回滚本次新建写下的场地记录。只在盘上仍是「我自己写入的那一份」时删，
 * 不碰别处已经改过的记录（并发下宁可留下多余记录，也不删掉别人的内容）。
 */
export function discardVenueHandoffPlan(projectId: string, expected: SitePlanData, storage?: KeyValueStorage | null): void {
  const back = readOutdoorProjectRecord(projectId, storage);
  if (!back?.plan || !samePlanContent(back.plan, expected)) return;
  clearOutdoorProjectRecord(projectId, storage);
}
