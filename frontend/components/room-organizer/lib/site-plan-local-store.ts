/**
 * SitePlan 版本化存储的本机落盘适配（F4-2a，2026-12-05）。
 *
 * 目标：给 `SitePlanPersistence`（H1-b 接口）一个**本机可用**的实现，让工作台里的
 * plan store 真的能 load / save，而不是只能跑内存版。云端子资源表将来替换掉本实现的
 * 注入点即可，接口不变。
 *
 * 口径（与 `lib/site-plan-store.ts` / `lib/plan-version-view.ts` 的护栏一致）：
 * - **本机不发号**：`planId` 必须由调用方给（云端回执 / 显式另存生成的副本），本实现
 *   不生成、不拿 projectId / house-id 凑 uuid；缺 planId 直接拒存。
 * - **不覆盖坏资料**：信封坏、快照不合契约、桶里是别的项目、planId 与已存不一致——
 *   一律抛错，盘上原样保留，绝不「读不出来就当空的再写一遍」。
 * - **版本单调**：`baseRevision` 必须等于盘上已确认 revision，否则抛 REVISION_CONFLICT。
 * - 每次保存 revision +1，写入的快照 revision 与已确认 revision 一致，因此本实现的
 *   load 结果恒为 `dirty: false`（本机没有「未确认草稿」这一层）。
 * - 与 scene 并存：`sceneRevision` 只做对齐记录，不参与冲突判定。
 *
 * 存储：`KeyValueStorage`（localStorage 形状，测试可注入 MemoryStorage）。
 * key 前缀带 v1，信封结构演进时换前缀迁移，不就地改字段含义。
 */

import {
  sitePlanSnapshotSchema,
  type SitePlanSnapshot,
} from '../../../../supabase/functions/_shared/site-plan';
import { SitePlanStoreError, type SitePlanPersistence, type SitePlanVersioned } from './site-plan-store';
import type { KeyValueStorage } from './outdoor-project-store';

export const SITE_PLAN_LOCAL_KEY_PREFIX = 'scendance-site-plan-v1';

/** 按项目隔离的 key。 */
export function sitePlanLocalStorageKey(projectId: string): string {
  return `${SITE_PLAN_LOCAL_KEY_PREFIX}:${projectId}`;
}

const EMPTY: SitePlanVersioned = { revision: 0, snapshot: undefined, dirty: false, sceneRevision: undefined };

interface EnvelopeV1 {
  v: 1;
  projectId: string;
  snapshot: SitePlanSnapshot;
  sceneRevision?: number;
  savedAt: string;
}

function defaultStorage(): KeyValueStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null; // 隐私模式 / 存储被禁
  }
}

function requireStorage(storage?: KeyValueStorage | null): KeyValueStorage {
  const store = storage ?? defaultStorage();
  if (!store) {
    throw new SitePlanStoreError('STORAGE_UNAVAILABLE', '浏览器没允许读写本机存储，方案版本无法读取或保存。');
  }
  return store;
}

function isQuotaError(error: unknown): boolean {
  const name = (error as { name?: unknown })?.name;
  const code = (error as { code?: unknown })?.code;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014;
}

/**
 * 读盘上的信封。桶里没有 → null；坏 JSON / 结构不符 / 快照不合契约 / 属于别的项目 → 抛错。
 * 「属于别的项目」不按不存在处理：说明 key 被污染，静默当空行会让下一次保存直接覆盖掉别人的资料。
 */
function readEnvelope(store: KeyValueStorage, projectId: string): { revision: number; snapshot: SitePlanSnapshot; sceneRevision: number | undefined } | null {
  let raw: string | null;
  try {
    raw = store.getItem(sitePlanLocalStorageKey(projectId));
  } catch {
    throw new SitePlanStoreError('STORAGE_UNAVAILABLE', '浏览器不允许读取本机存储，方案版本未知。');
  }
  if (raw == null || raw === '') return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SitePlanStoreError('INVALID_SNAPSHOT', '本机方案版本记录损坏（不是有效数据），原资料已保留，请先核对备份。');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SitePlanStoreError('INVALID_SNAPSHOT', '本机方案版本记录损坏，原资料已保留，请先核对备份。');
  }
  const envelope = parsed as Record<string, unknown>;
  if (envelope.v !== 1) {
    throw new SitePlanStoreError('INVALID_SNAPSHOT', '本机方案版本记录格式无法识别，原资料已保留，请先核对备份。');
  }
  if (envelope.projectId !== projectId) {
    throw new SitePlanStoreError('INVALID_SNAPSHOT', '本机方案版本记录属于别的项目，未并入。');
  }
  const checked = sitePlanSnapshotSchema.safeParse(envelope.snapshot);
  if (!checked.success) {
    throw new SitePlanStoreError('INVALID_SNAPSHOT', '本机方案版本记录里的方案数据无法完整读取，原资料已保留，请先核对备份。');
  }
  const sceneRevision =
    typeof envelope.sceneRevision === 'number' && Number.isFinite(envelope.sceneRevision)
      ? envelope.sceneRevision
      : undefined;
  return { revision: checked.data.revision, snapshot: checked.data, sceneRevision };
}

/**
 * 本机落盘的版本化 store。`storage` 可注入；缺省用 `window.localStorage`，
 * 不可用（隐私模式 / 无 window）时 load / save 都抛 STORAGE_UNAVAILABLE，不静默成功。
 */
export function createLocalStorageSitePlanStore(
  storage?: KeyValueStorage | null,
  now: () => Date = () => new Date(),
): SitePlanPersistence {
  return {
    async load(projectId: string, signal?: AbortSignal): Promise<SitePlanVersioned> {
      if (signal?.aborted) throw new Error('读取方案版本已取消');
      const store = requireStorage(storage);
      const row = readEnvelope(store, projectId);
      if (!row) return EMPTY;
      return { revision: row.revision, snapshot: row.snapshot, dirty: false, sceneRevision: row.sceneRevision };
    },

    async save(
      projectId: string,
      snapshot: SitePlanSnapshot,
      baseRevision: number,
      sceneRevision?: number,
      signal?: AbortSignal,
    ): Promise<{ revision: number; updatedAt: string }> {
      if (signal?.aborted) throw new Error('保存方案版本已取消');
      const store = requireStorage(storage);
      if (typeof projectId !== 'string' || !projectId.trim()) {
        throw new SitePlanStoreError('INVALID_SNAPSHOT', '缺少项目编号，方案版本未保存。');
      }
      const checked = sitePlanSnapshotSchema.safeParse(snapshot);
      if (!checked.success) {
        throw new SitePlanStoreError('INVALID_SNAPSHOT', '方案数据未通过契约校验，未保存。');
      }
      // 已存信封坏就别想着覆盖：让上层先处理坏资料。
      const prev = readEnvelope(store, projectId);
      if (prev && prev.snapshot.planId !== checked.data.planId) {
        throw new SitePlanStoreError(
          'INVALID_SNAPSHOT',
          '已存的是另一套方案（编号不同），未覆盖；要换方案请先另存为新方案。',
        );
      }
      const currentRevision = prev?.revision ?? 0;
      if (currentRevision !== baseRevision) {
        throw new SitePlanStoreError(
          'REVISION_CONFLICT',
          `方案已前进到第 ${currentRevision} 版，与本次基线第 ${baseRevision} 版不一致，未覆盖。`,
        );
      }
      const nextRevision = currentRevision + 1;
      const savedAt = now().toISOString();
      const envelope: EnvelopeV1 = {
        v: 1,
        projectId,
        snapshot: { ...checked.data, revision: nextRevision },
        savedAt,
        ...(sceneRevision !== undefined ? { sceneRevision } : {}),
      };
      try {
        store.setItem(sitePlanLocalStorageKey(projectId), JSON.stringify(envelope));
      } catch (error) {
        throw new SitePlanStoreError(
          'STORAGE_UNAVAILABLE',
          isQuotaError(error)
            ? '本机存储空间不够，方案版本未保存；旧版本仍保留。'
            : '浏览器没允许写入本机存储，方案版本未保存；旧版本仍保留。',
        );
      }
      return { revision: nextRevision, updatedAt: savedAt };
    },
  };
}
