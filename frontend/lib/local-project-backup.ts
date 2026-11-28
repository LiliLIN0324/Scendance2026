import { z } from 'zod';
import { materialCheckinLedgerSchema, type MaterialCheckinLedger } from '../../supabase/functions/_shared/material-checkin-contract';
import { productionPlanSchema, type ProductionPlan } from '../../supabase/functions/_shared/production-plan-contract';
import { eventOperationsSchema, type EventOperations } from '../../supabase/functions/_shared/event-operations-contract';
import { sitePlanSnapshotSchema, type SitePlanSnapshot } from '../../supabase/functions/_shared/site-plan';
import {
  projectSidecarDraft, resolveBackupSidecar,
  type SidecarDraftProjection, type SidecarRecord,
} from './sidecar-records';
import { eventProfileSchema } from './event-profile';
import { MAX_LAYOUT_JSON_BYTES, parseStoredLayout } from '../components/room-organizer/lib/schema';
import { layoutForExport } from './layout-export';
import { LEGACY_LOCAL_SCOPE } from './project-scope';
import { encodeSourceDocuments, sourceDocumentsSchema, type SourceBackupSnapshot, type SourceDocuments, type RestoredSourceDocuments } from './source-backup';
import type { CreativeBrief } from '../components/room-organizer/lib/creative-brief';
import type { RoomLayout } from '../components/room-organizer/lib/types';

export const LOCAL_PROJECT_BACKUP_FORMAT = 'scendance-local-project-backup';
export const LOCAL_PROJECT_BACKUP_VERSION = 2;
export const LOCAL_PROJECT_BACKUP_V3_VERSION = 3;
export const LOCAL_PROJECT_BACKUP_V4_VERSION = 4;
export const LOCAL_PROJECT_BACKUP_V5_VERSION = 5;
export const LOCAL_PROJECT_BACKUP_V6_VERSION = 6;
export const MAX_LOCAL_PROJECT_BACKUP_BYTES = MAX_LAYOUT_JSON_BYTES;
export const MAX_LOCAL_PROJECT_BACKUP_V4_BYTES = 96 * 1024 * 1024;

/** Coverage describes editable records, not packaged external resources. */
export const LOCAL_PROJECT_BACKUP_V1_COVERAGE = {
  layout: true, creativeBrief: true, eventOperations: true, materialHandoffs: true,
  reviewedBasis: true, attachments: false, modelFiles: false,
} as const;
export const LOCAL_PROJECT_BACKUP_COVERAGE = { ...LOCAL_PROJECT_BACKUP_V1_COVERAGE, productionPlan: true } as const;
export const LOCAL_PROJECT_BACKUP_V3_COVERAGE = { ...LOCAL_PROJECT_BACKUP_COVERAGE, materialCheckins: true } as const;
export const LOCAL_PROJECT_BACKUP_V4_COVERAGE = { ...LOCAL_PROJECT_BACKUP_V3_COVERAGE, attachments: true, sourceDocuments: true } as const;
export const LOCAL_PROJECT_BACKUP_V5_COVERAGE = { ...LOCAL_PROJECT_BACKUP_V4_COVERAGE, eventProfile: true } as const;
/** V6 = 本机归档格式：V3 点验 + 活动档案，不含图片；与 V5 完整备份并列，互不冒充。 */
export const LOCAL_PROJECT_BACKUP_V6_COVERAGE = { ...LOCAL_PROJECT_BACKUP_V3_COVERAGE, eventProfile: true } as const;

// Local forms can save empty text, 0, fractions and counts beyond the AI service's
// limit. Preserve these values; generation validation belongs to briefInstruction.
const briefShape = {
  legacyBriefRecord: z.strictObject({event:z.string().optional(),guests:z.number().finite().optional(),allowIdeas:z.boolean().optional()}).optional(),
  unconfirmedSavedBrief: z.strictObject({event:z.string().optional(),guests:z.number().finite().optional(),allowIdeas:z.boolean().optional()}).optional(),
  event: z.string(), eventConfirmed: z.boolean().optional(), guests: z.number(), guestsConfirmed: z.boolean().optional(), description: z.string(), mustHave: z.string(),
  allowIdeas: z.boolean(), ideasConfirmed: z.boolean().optional(), hasFloorplan: z.boolean().optional(),
  venueConditions: z.string().optional(), style: z.string().optional(),
  palette: z.string().optional(), atmosphere: z.string().optional(),
} satisfies Record<keyof CreativeBrief, z.ZodType>;
export const briefSchema = z.strictObject(briefShape);
const backupBriefSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('present'), value: briefSchema }),
  z.strictObject({ status: z.literal('absent') }),
]);

export type BackupBrief = { status: 'present'; value: CreativeBrief } | { status: 'absent' };
export type BackupMaterialCheckins = { status: 'present'; value: MaterialCheckinLedger } | { status: 'absent' };
export type RestoredMaterialCheckins = BackupMaterialCheckins | { status: 'not-in-file' };

/**
 * 备份信封内嵌的侧车记录副本（D6-4-2，拍板 4.1 = A）：离线/换机恢复时先读包内冻结副本，
 * 再回落本机 IDB；副本按信封 `projectId` 隔离，异 id 不并入当前草稿。无副本的旧信封照常可读。
 */
export interface BackupSidecarRecords {
  operations?: SidecarRecord;
  plan?: SidecarRecord;
}
export type RestoredSidecarRecords = BackupSidecarRecords | undefined;
export type BackupMaterialCheckinSnapshot =
  | { state: 'ready'; scope: string; materialCheckins: BackupMaterialCheckins }
  | { state: 'loading' | 'saving' | 'error'; scope: string };
const materialCheckinsSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('present'), value: materialCheckinLedgerSchema }),
  z.strictObject({ status: z.literal('absent') }),
]);
const notInFileSchema = z.strictObject({ status: z.literal('not-in-file') });

/** Sidecar record envelope carried inside a backup; data is re-validated against its kind contract. */
const sidecarRecordEnvelopeSchema = z.strictObject({
  id: z.string().uuid(),
  projectId: z.string().min(1).max(160),
  kind: z.union([z.literal('operations'), z.literal('plan')]),
  data: z.unknown(),
  savedAt: z.string().min(1),
});

/** Write-side: a copied sidecar record must match the envelope project, slot kind and its contract. */
function checkedSidecarRecord(raw: unknown, expectedProjectId: string, expectedKind: 'operations' | 'plan'): SidecarRecord {
  const parsed = sidecarRecordEnvelopeSchema.safeParse(raw);
  if (!parsed.success) throw new Error('备份内嵌的侧车记录格式无效，当前项目未改变。');
  const record = parsed.data;
  if (record.projectId !== expectedProjectId) throw new Error('备份侧车记录与场景项目编号不一致，当前记录未改变。');
  if (record.kind !== expectedKind) throw new Error('备份侧车记录类型与槽位不一致，当前记录未改变。');
  const dataSchema = expectedKind === 'operations' ? eventOperationsSchema : productionPlanSchema;
  const data = dataSchema.safeParse(record.data);
  if (!data.success) throw new Error('备份侧车记录资料无效，当前项目未改变。');
  return { ...record, data: data.data };
}

/** Write-side: validate the optional sidecar copies before they enter the envelope. */
function checkedSidecarRecords(input: BackupSidecarRecords | undefined, projectId: string): BackupSidecarRecords | undefined {
  if (!input) return undefined;
  const out: BackupSidecarRecords = {};
  if (input.operations !== undefined) out.operations = checkedSidecarRecord(input.operations, projectId, 'operations');
  if (input.plan !== undefined) out.plan = checkedSidecarRecord(input.plan, projectId, 'plan');
  return out;
}

/** Read-side: keep only same-project copies; foreign-id or corrupt entries drop out instead of merging. */
function restoreSidecarRecords(raw: unknown, projectId: string | undefined): RestoredSidecarRecords {
  if (!isRecord(raw)) return undefined;
  const scope = projectId?.trim() || '';
  const out: BackupSidecarRecords = {};
  for (const kind of ['operations', 'plan'] as const) {
    const entry = raw[kind];
    if (entry === undefined) continue;
    try {
      out[kind] = checkedSidecarRecord(entry, scope, kind);
    } catch {
      // Foreign project / corrupt copy: treat as absent, never merge into the current draft.
    }
  }
  return out.operations || out.plan ? out : undefined;
}

/**
 * Write-side: an embedded frozen SitePlan snapshot must pass the shared snapshot contract;
 * a carried `projectId` (uuid) must match the envelope project. Corrupt or foreign-project
 * copies are rejected before they enter the envelope — never silently relabeled.
 */
function checkedPlanCopy(raw: unknown, expectedProjectId: string): SitePlanSnapshot {
  const parsed = sitePlanSnapshotSchema.safeParse(raw);
  if (!parsed.success) throw new Error('备份内嵌的场地规划快照格式无效，当前项目未改变。');
  const snapshot = parsed.data;
  if (snapshot.projectId !== undefined && snapshot.projectId !== expectedProjectId) {
    throw new Error('备份规划快照与场景项目编号不一致，当前项目未改变。');
  }
  return snapshot;
}

/** Read-side: a foreign-id, corrupt or non-object snapshot drops out instead of merging into the current draft. */
function restorePlanCopy(raw: unknown, projectId: string | undefined): SitePlanSnapshot | undefined {
  if (!isRecord(raw)) return undefined;
  const scope = projectId?.trim() || '';
  try {
    return checkedPlanCopy(raw, scope);
  } catch {
    // Foreign project / corrupt snapshot: treat as absent, never merge into the current draft.
    return undefined;
  }
}
/** Only a completed read/save for this layout scope can be exported. */
export type BackupBriefSnapshot =
  | { state: 'ready'; scope: string; brief: BackupBrief }
  | { state: 'loading' | 'saving' | 'error'; scope: string };

export interface LocalProjectBackup {
  format: typeof LOCAL_PROJECT_BACKUP_FORMAT;
  version: typeof LOCAL_PROJECT_BACKUP_VERSION;
  createdAt: string;
  coverage: typeof LOCAL_PROJECT_BACKUP_COVERAGE;
  /** 信封所属项目正源 id（写新信封时写入）。旧信封缺该字段，走显式旧键读取分支。 */
  projectId: string;
  layout: RoomLayout;
  brief: BackupBrief;
  /** 内嵌侧车记录冻结副本（D6-4-2）；旧信封无此字段，回读为 undefined。 */
  sidecarRecords?: BackupSidecarRecords;
  /** 内嵌场地规划冻结快照（D6-4-4）；旧信封无此字段，回读为 undefined，只读兼容。 */
  plan?: SitePlanSnapshot | undefined;
}

export interface LocalProjectRestoreCandidate {
  source: 'backup' | 'legacy-layout';
  /** V1 has no production-plan coverage; V1/V2 and legacy have no checkin coverage; V5 = full backup with images, V6 = local archive without images. */
  backupVersion?: 1 | 2 | 3 | 4 | 5 | 6;
  /** Parser/validator always return a status. Optional only for old programmatic callers. */
  materialCheckins?: RestoredMaterialCheckins;
  sourceDocuments?: RestoredSourceDocuments;
  /** 包内侧车副本（同项目）；异项目/损坏条目不并入。 */
  sidecarRecords?: RestoredSidecarRecords;
  /** 包内场地规划冻结快照（同项目）；异项目/损坏条目不并入。 */
  plan?: SitePlanSnapshot | undefined;
  createdAt: string | null;
  layout: RoomLayout;
  /** A legacy layout says nothing about the browser's current or former brief. */
  brief: BackupBrief | { status: 'not-in-file' };
  /** Existing legacy geometry repair must be shown before applying a candidate. */
  layoutWasRepaired: boolean;
}

export interface LocalProjectBackupV3 extends Omit<LocalProjectBackup, 'version' | 'coverage'> {
  version: typeof LOCAL_PROJECT_BACKUP_V3_VERSION;
  coverage: typeof LOCAL_PROJECT_BACKUP_V3_COVERAGE;
  materialCheckins: BackupMaterialCheckins;
}
export interface LocalProjectBackupV4 extends Omit<LocalProjectBackupV3, 'version' | 'coverage'> {
  version: typeof LOCAL_PROJECT_BACKUP_V4_VERSION;
  coverage: typeof LOCAL_PROJECT_BACKUP_V4_COVERAGE;
  sourceDocuments: SourceDocuments;
}
/** V5 = V4 plus the local event profile sidecar inside the layout; no new top-level field. */
export interface LocalProjectBackupV5 extends Omit<LocalProjectBackupV4, 'version' | 'coverage'> {
  version: typeof LOCAL_PROJECT_BACKUP_V5_VERSION;
  coverage: typeof LOCAL_PROJECT_BACKUP_V5_COVERAGE;
}
/** V6 = V3 plus the local event profile; archives never carry image documents. */
export interface LocalProjectBackupV6 extends Omit<LocalProjectBackupV3, 'version' | 'coverage'> {
  version: typeof LOCAL_PROJECT_BACKUP_V6_VERSION;
  coverage: typeof LOCAL_PROJECT_BACKUP_V6_COVERAGE;
}
export type ValidatedLocalProjectRestoreCandidate = LocalProjectRestoreCandidate & {
  materialCheckins: RestoredMaterialCheckins; sourceDocuments: RestoredSourceDocuments;
};

const envelopeFields = {
  format: z.literal(LOCAL_PROJECT_BACKUP_FORMAT),
  createdAt: z.iso.datetime({ offset: true }).max(32).refine(value =>
    !value.startsWith('0000-') && !value.endsWith('-00:00') &&
    !/\.\d{4,}/.test(value) && Number.isFinite(Date.parse(value))),
  // 写新信封时写入；旧信封缺该字段，由读侧走显式旧键读取分支并记命中计数。
  projectId: z.string().min(1).optional(),
  layout: z.unknown(), brief: backupBriefSchema,
  // 内嵌侧车冻结副本；结构与契约在写侧 checkedSidecarRecords / 读侧 restoreSidecarRecords 二次校验。
  sidecarRecords: z.unknown().optional(),
  // 内嵌场地规划冻结快照；契约在写侧 checkedPlanCopy / 读侧 restorePlanCopy 二次校验。
  plan: z.unknown().optional(),
};
const coverageFields = {
  layout: z.literal(true), creativeBrief: z.literal(true), eventOperations: z.literal(true),
  materialHandoffs: z.literal(true), reviewedBasis: z.literal(true),
  attachments: z.literal(false), modelFiles: z.literal(false),
};
const backupV1Schema = z.strictObject({
  ...envelopeFields, version: z.literal(1), coverage: z.strictObject(coverageFields),
});
const backupSchema = z.strictObject({
  ...envelopeFields, version: z.literal(LOCAL_PROJECT_BACKUP_VERSION),
  coverage: z.strictObject({ ...coverageFields, productionPlan: z.literal(true) }),
});
const backupV3Schema = z.strictObject({
  ...envelopeFields, version: z.literal(LOCAL_PROJECT_BACKUP_V3_VERSION),
  coverage: z.strictObject({ ...coverageFields, productionPlan: z.literal(true), materialCheckins: z.literal(true) }),
  materialCheckins: z.unknown(),
});
const backupV4Schema = backupV3Schema.extend({ version: z.literal(LOCAL_PROJECT_BACKUP_V4_VERSION),
  coverage: z.strictObject({ ...coverageFields, attachments: z.literal(true), productionPlan: z.literal(true), materialCheckins: z.literal(true), sourceDocuments: z.literal(true) }),
  sourceDocuments: sourceDocumentsSchema,
});
const backupV5Schema = backupV4Schema.extend({ version: z.literal(LOCAL_PROJECT_BACKUP_V5_VERSION),
  coverage: z.strictObject({ ...coverageFields, attachments: z.literal(true), productionPlan: z.literal(true),
    materialCheckins: z.literal(true), sourceDocuments: z.literal(true), eventProfile: z.literal(true) }),
});
const backupV6Schema = backupV3Schema.extend({ version: z.literal(LOCAL_PROJECT_BACKUP_V6_VERSION),
  coverage: z.strictObject({ ...coverageFields, productionPlan: z.literal(true), materialCheckins: z.literal(true),
    eventProfile: z.literal(true) }),
});
const candidateFields = { layout: z.unknown(), layoutWasRepaired: z.boolean(), materialCheckins: z.unknown().optional(), sourceDocuments: z.unknown().optional(), sidecarRecords: z.unknown().optional(), plan: z.unknown().optional() };
const candidateSchema = z.discriminatedUnion('source', [
  z.strictObject({ ...candidateFields, source: z.literal('backup'),
    backupVersion: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]).optional(),
    createdAt: envelopeFields.createdAt, brief: backupBriefSchema }),
  z.strictObject({ ...candidateFields, source: z.literal('legacy-layout'),
    backupVersion: z.undefined().optional(), createdAt: z.null(),
    brief: z.strictObject({ status: z.literal('not-in-file') }) }),
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 旧信封命中记录：哪条链、哪份信封（版本/编号/名称/时间），供回答「还有多少旧信封在服役」。 */
export interface LegacyEnvelopeHit {
  chain: 'parse-candidate' | 'validate-candidate';
  backupVersion: number | undefined;
  layoutId: string | undefined;
  layoutName: string | undefined;
  createdAt: string | null;
  hitAt: string;
}

const legacyEnvelopeHits: LegacyEnvelopeHit[] = [];

/** 只读计数；不抛错、不弹 UI、不阻塞读取。 */
export function listLegacyEnvelopeHits(): readonly LegacyEnvelopeHit[] {
  return legacyEnvelopeHits;
}

/** 新信封在顶层写 `projectId`；旧信封缺该字段即判旧，记录一次命中。 */
function recordLegacyEnvelopeIfAbsent(chain: LegacyEnvelopeHit['chain'], value: unknown): void {
  if (!isRecord(value)) return;
  if (typeof value.projectId === 'string' && value.projectId.trim()) return;
  const layout = isRecord(value.layout) ? value.layout : {};
  legacyEnvelopeHits.push({
    chain,
    backupVersion: typeof value.version === 'number' ? value.version : undefined,
    layoutId: typeof layout.id === 'string' ? layout.id : undefined,
    layoutName: typeof layout.name === 'string' ? layout.name : undefined,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : null,
    hitAt: new Date().toISOString(),
  });
}

/** Only visit actual layout/variant slots; do not invent a parallel layout schema. */
function layoutRecords(value: unknown): Record<string, unknown>[] {
  const pending = [value], records: Record<string, unknown>[] = [], seen = new Set<object>();
  while (pending.length) {
    const next = pending.pop();
    if (!isRecord(next) || seen.has(next)) continue;
    seen.add(next); records.push(next);
    if (isRecord(next.designBook) && Array.isArray(next.designBook.variants)) {
      for (const variant of next.designBook.variants) if (isRecord(variant)) pending.push(variant.layout);
    }
  }
  return records;
}

function validateProductionPlans(value: unknown, forbid = false): void {
  for (const layout of layoutRecords(value)) {
    if (forbid && Object.prototype.hasOwnProperty.call(layout, 'productionPlan')) {
      throw new Error('V1 备份未覆盖制作计划，不能在旧版本中混入新资料，请使用 V2 备份。');
    }
    if (layout.productionPlan !== undefined && !productionPlanSchema.safeParse(layout.productionPlan).success) {
      throw new Error('制作计划字段或金额无效，当前项目未改变。');
    }
  }
}

function validateEventProfiles(value: unknown, forbid: boolean): void {
  layoutRecords(value).forEach((layout, index) => {
    if (!Object.prototype.hasOwnProperty.call(layout, 'eventProfile')) return;
    if (forbid) throw new Error('V1–V4 备份未覆盖活动档案，不能在旧版本中混入新资料，请使用 V5（完整备份）或 V6（本机归档）。');
    if (index > 0) throw new Error('活动档案属于整场活动，不能放进某个设计变体，当前项目未改变。');
    const parsed = eventProfileSchema.safeParse(layout.eventProfile);
    if (!parsed.success) throw new Error('活动档案字段无效，当前项目未改变。');
    if (!retainsJson(layout.eventProfile, parsed.data)) throw new Error('活动档案需要改写，不能作为完整备份。');
  });
}

function objectIdsInLayout(layout: Record<string, unknown>): unknown[] {
  const items = Array.isArray(layout.floors) ? layout.floors.flatMap(floor =>
    isRecord(floor) && Array.isArray(floor.items) ? floor.items : []) : layout.items;
  return Array.isArray(items) ? items.map(item => isRecord(item) ? item.id : undefined) : [];
}

function taskIdsInLayout(layout: Record<string, unknown>): unknown[] {
  return isRecord(layout.eventOperations) && Array.isArray(layout.eventOperations.tasks)
    ? layout.eventOperations.tasks.map(task => isRecord(task) ? task.id : undefined) : [];
}

/** Legacy repair must not drop plans or turn a missing reference into a new association. */
function assertProductionPlansRetained(input: unknown, output: RoomLayout): void {
  const source = layoutRecords(input), restored = layoutRecords(output);
  for (let index = 0; index < source.length; index++) {
    const before = source[index]!, after = restored[index];
    if (!after) throw new Error('制作计划所在方案未完整保留，当前项目未改变。');
    const hasPlan = before.productionPlan !== undefined;
    if (hasPlan !== (after.productionPlan !== undefined) ||
        (hasPlan && (!retainsJson(before.productionPlan, after.productionPlan) || before.id !== after.id ||
          !sameJson(objectIdsInLayout(before), objectIdsInLayout(after)) ||
          !sameJson(taskIdsInLayout(before), taskIdsInLayout(after)) ||
          (Array.isArray(before.floors) && !sameJson(before.floors.map(floor => isRecord(floor) ? floor.id : undefined),
            Array.isArray(after.floors) ? after.floors.map(floor => isRecord(floor) ? floor.id : undefined) : []))))) {
      throw new Error('制作计划或关联编号需要修复，无法保证完整恢复。');
    }
  }
}

/** Compare JSON values without treating object-key order as a data change. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, index) => sameJson(value, b[index]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key =>
    Object.prototype.hasOwnProperty.call(b, key) && sameJson(a[key], b[key]));
}

/** Shared execution schemas may fill missing defaults, but no supplied value may disappear or change. */
function retainsJson(input: unknown, output: unknown): boolean {
  if (input === output) return true;
  if (Array.isArray(input) && Array.isArray(output)) {
    return input.length === output.length && input.every((value, index) => retainsJson(value, output[index]));
  }
  if (!isRecord(input) || !isRecord(output)) return false;
  return Object.keys(input).every(key => Object.prototype.hasOwnProperty.call(output, key) &&
    retainsJson(input[key], output[key]));
}

/** Facts are a project-bound append-only ledger, never an editable layout field. */
function checkedMaterialCheckins(value: unknown, projectId: string | undefined): BackupMaterialCheckins {
  if (typeof projectId !== 'string' || !projectId.trim()) throw new Error('V3 点验备份需要真实项目编号，不能使用无编号草稿的 local 回退。');
  assertJsonValues(value);
  const parsed = materialCheckinsSchema.safeParse(value);
  if (!parsed.success) throw new Error('点验账本或存在状态无效，当前记录未改变。');
  if (!retainsJson(value, parsed.data)) throw new Error('点验账本需要改写，不能作为完整事实备份。');
  if (parsed.data.status === 'present' && parsed.data.value.projectId !== projectId) {
    throw new Error('点验账本与场景项目编号不一致，当前记录未改变。');
  }
  return parsed.data;
}

/** Reject values JSON would omit/coerce and custom serializers before they can change a scope or record. */
function assertJsonValues(value: unknown, ancestors = new Set<object>(), depth = 0): void {
  // Legal layout/brief records are shallow; bound malformed in-memory input before recursive checks.
  if (depth > 128) throw new Error('备份资料嵌套过深，不能生成备份。');
  if (value === undefined || value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (!isRecord(value) && !Array.isArray(value)) throw new Error('备份资料包含不支持的 JSON 值。');
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
    throw new Error('备份资料包含不支持的 JSON 对象。');
  }
  if (ancestors.has(value)) throw new Error('备份资料包含循环引用。');
  if (Object.getOwnPropertySymbols(value).length) throw new Error('备份资料包含不支持的 JSON 字段。');
  const keys = Object.keys(value);
  if (array && (keys.length !== value.length || keys.some((key, index) => key !== String(index)))) {
    throw new Error('备份资料包含不支持的 JSON 数组。');
  }
  ancestors.add(value);
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (array && key === 'length') continue;
    if (!descriptor.enumerable || !('value' in descriptor) || (array && descriptor.value === undefined)) {
      throw new Error('备份资料包含不支持的 JSON 字段。');
    }
    assertJsonValues(descriptor.value, ancestors, depth + 1);
  }
  ancestors.delete(value);
}

function checkedText(text: string): string {
  if (new TextEncoder().encode(text).byteLength > MAX_LOCAL_PROJECT_BACKUP_BYTES) {
    throw new Error('场景与活动备份超过 8 MiB，未读取或生成文件。');
  }
  return text;
}

function encodeJson(value: unknown): string {
  try {
    return checkedText(JSON.stringify(value, null, 2));
  } catch (error) {
    if (error instanceof TypeError) throw new Error('备份资料无法保存为 JSON，请检查循环引用或不支持的值。');
    throw error;
  }
}

function parseJson(text: string): unknown {
  checkedText(text);
  try { return JSON.parse(text); }
  catch { throw new Error('文件不是有效的 JSON，当前项目未改变。'); }
}

/** Reuse the sole editor parser, but refuse lossy repairs in the new format. */
function checkedLayout(value: unknown, strict: boolean, allowEventProfile = false): { layout: RoomLayout; repaired: boolean } {
  const pending = [value], seen = new Set<object>();
  while (pending.length) {
    const record = pending.pop();
    if (typeof record !== 'object' || record === null || seen.has(record)) continue;
    seen.add(record);
    if (Object.prototype.hasOwnProperty.call(record, 'materialCheckins')) {
      throw new Error('点验事实不能放入布局或设计快照，请使用独立的 V3 备份字段。');
    }
    for (const child of Object.values(record)) pending.push(child);
  }
  validateProductionPlans(value);
  validateEventProfiles(value, !allowEventProfile);
  const layout = parseStoredLayout(value);
  if (!layout) throw new Error('场景布局或执行资料无效，当前项目未改变。');
  assertProductionPlansRetained(value, layout);
  const repaired = !sameJson(value, layout);
  if (strict && !retainsJson(value, layout)) {
    throw new Error('备份布局包含未知字段或需要修复的数据，无法保证完整恢复。');
  }
  return { layout: layoutForExport(layout), repaired };
}

/** Write-chain options. `projectId` is required: a missing identity must fail at compile time,
 *  not fall back to a silent `'local'` bucket. */
export interface LocalProjectBackupOptions {
  projectId: string;
  allowEventProfile?: boolean;
  /** 内嵌进信封的侧车冻结副本；缺省（旧调用方）不带，旧信封照常可读。 */
  sidecarRecords?: BackupSidecarRecords;
  /** 内嵌进信封的场地规划冻结快照；缺省（旧调用方）不带，旧信封照常可读。 */
  planSnapshot?: SitePlanSnapshot;
}

/** Caller supplies a successfully flushed/read snapshot; this never reads storage. */
export function createLocalProjectBackup(
  layout: RoomLayout, snapshot: BackupBriefSnapshot, options: LocalProjectBackupOptions,
  createdAt = new Date().toISOString(),
): LocalProjectBackup {
  if (snapshot.state !== 'ready') throw new Error('活动需求尚未完成读取或保存，不能生成备份。');
  const projectId = options.projectId.trim();
  if (!projectId) throw new Error('缺少项目编号，不能生成备份。');
  if (snapshot.scope !== projectId) throw new Error('活动需求与场景项目不一致，不能生成备份。');
  const parsed = backupSchema.safeParse({
    format: LOCAL_PROJECT_BACKUP_FORMAT, version: LOCAL_PROJECT_BACKUP_VERSION, createdAt,
    coverage: LOCAL_PROJECT_BACKUP_COVERAGE, projectId, layout, brief: snapshot.brief,
  });
  if (!parsed.success) throw new Error('备份信息或活动需求字段无效，不能生成备份。');
  // Validate the live values before JSON can omit functions or call toJSON.
  assertJsonValues(parsed.data.layout);
  const checked = checkedLayout(parsed.data.layout, true, options.allowEventProfile === true);
  const sidecarRecords = checkedSidecarRecords(options.sidecarRecords, projectId);
  if (sidecarRecords) assertJsonValues(sidecarRecords);
  const planSnapshot = options.planSnapshot === undefined ? undefined : checkedPlanCopy(options.planSnapshot, projectId);
  if (planSnapshot) assertJsonValues(planSnapshot);
  const backup: LocalProjectBackup = {
    format: parsed.data.format, version: parsed.data.version, createdAt: parsed.data.createdAt,
    coverage: parsed.data.coverage, projectId, layout: checked.layout, brief: parsed.data.brief as BackupBrief,
    ...(sidecarRecords ? { sidecarRecords } : {}),
    ...(planSnapshot ? { plan: planSnapshot } : {}),
  };
  // The returned copy is detached and matches the actual file representation.
  return parseJson(encodeJson(backup)) as LocalProjectBackup;
}

/** UTF-8 JSON for the caller's existing download flow. No DOM or storage effects. */
export function serializeLocalProjectBackup(
  layout: RoomLayout, snapshot: BackupBriefSnapshot, options: LocalProjectBackupOptions,
  createdAt?: string,
): string {
  return encodeJson(createLocalProjectBackup(layout, snapshot, options, createdAt));
}

/** Explicit transition API: existing V2 callers do not silently claim checkin coverage. */
export function createLocalProjectBackupV3(
  layout: RoomLayout, briefSnapshot: BackupBriefSnapshot, checkinSnapshot: BackupMaterialCheckinSnapshot,
  options: LocalProjectBackupOptions, createdAt?: string,
): LocalProjectBackupV3 {
  if (checkinSnapshot.state !== 'ready') throw new Error('点验资料尚未完成读取或保存，不能生成 V3 备份。');
  const projectId = options.projectId.trim();
  if (!projectId) throw new Error('缺少项目编号，不能生成 V3 备份。');
  if (typeof layout.id !== 'string' || !layout.id.trim() || layout.id !== projectId ||
      checkinSnapshot.scope !== projectId) throw new Error('点验快照与真实场景项目不一致，不能生成 V3 备份。');
  const base = createLocalProjectBackup(layout, briefSnapshot, options, createdAt);
  const materialCheckins = checkedMaterialCheckins(checkinSnapshot.materialCheckins, projectId);
  return parseJson(encodeJson({ ...base, version: LOCAL_PROJECT_BACKUP_V3_VERSION,
    coverage: LOCAL_PROJECT_BACKUP_V3_COVERAGE, materialCheckins })) as LocalProjectBackupV3;
}

export function serializeLocalProjectBackupV3(
  layout: RoomLayout, briefSnapshot: BackupBriefSnapshot, checkinSnapshot: BackupMaterialCheckinSnapshot,
  options: LocalProjectBackupOptions, createdAt?: string,
): string {
  return encodeJson(createLocalProjectBackupV3(layout, briefSnapshot, checkinSnapshot, options, createdAt));
}

/** V6 = V3 archive plus the local event profile; no image documents, so it stays within the 8 MiB archive budget. */
export function createLocalProjectBackupV6(
  layout: RoomLayout, briefSnapshot: BackupBriefSnapshot, checkinSnapshot: BackupMaterialCheckinSnapshot,
  options: LocalProjectBackupOptions, createdAt?: string,
): LocalProjectBackupV6 {
  const base = createLocalProjectBackupV3(layout, briefSnapshot, checkinSnapshot,
    { ...options, allowEventProfile: true }, createdAt);
  return parseJson(encodeJson({ ...base, version: LOCAL_PROJECT_BACKUP_V6_VERSION,
    coverage: LOCAL_PROJECT_BACKUP_V6_COVERAGE })) as LocalProjectBackupV6;
}

export function serializeLocalProjectBackupV6(
  layout: RoomLayout, briefSnapshot: BackupBriefSnapshot, checkinSnapshot: BackupMaterialCheckinSnapshot,
  options: LocalProjectBackupOptions, createdAt?: string,
): string {
  return encodeJson(createLocalProjectBackupV6(layout, briefSnapshot, checkinSnapshot, options, createdAt));
}

function checkedV4Size(value: { sourceDocuments: SourceDocuments } & Record<string, unknown>): string {
  // Count the layout, ledger, form and image metadata against the original limit; only image bytes get the larger budget.
  checkedText(JSON.stringify({ ...value, sourceDocuments: { ...value.sourceDocuments,
    sources: value.sourceDocuments.sources.map(({ base64: _bytes, ...metadata }) => metadata) } }));
  const text = JSON.stringify(value, null, 2);
  if (new TextEncoder().encode(text).byteLength > MAX_LOCAL_PROJECT_BACKUP_V4_BYTES) throw new Error('完整备份超过 96 MiB，未读取或生成文件。');
  return text;
}

export async function serializeLocalProjectBackupV4(
  layout: RoomLayout, briefSnapshot: BackupBriefSnapshot, checkinSnapshot: BackupMaterialCheckinSnapshot,
  sourceSnapshot: SourceBackupSnapshot, options: LocalProjectBackupOptions, createdAt?: string,
): Promise<string> {
  const base = createLocalProjectBackupV3(layout, briefSnapshot, checkinSnapshot, options, createdAt);
  if (sourceSnapshot.scope !== base.projectId) throw new Error('图片快照与场景项目范围不一致，未生成完整备份。');
  const sourceDocuments = await encodeSourceDocuments(sourceSnapshot);
  return checkedV4Size({ ...base, version: LOCAL_PROJECT_BACKUP_V4_VERSION, coverage: LOCAL_PROJECT_BACKUP_V4_COVERAGE, sourceDocuments });
}

/** V5 with already-validated documents: archives rebuild the same bytes without re-encoding blobs. */
export function createLocalProjectBackupV5WithDocuments(
  layout: RoomLayout, briefSnapshot: BackupBriefSnapshot, checkinSnapshot: BackupMaterialCheckinSnapshot,
  sourceDocuments: SourceDocuments, options: LocalProjectBackupOptions, createdAt?: string,
): LocalProjectBackupV5 {
  const base = createLocalProjectBackupV3(layout, briefSnapshot, checkinSnapshot,
    { ...options, allowEventProfile: true }, createdAt);
  const documents = sourceDocumentsSchema.parse(sourceDocuments);
  if (!retainsJson(sourceDocuments, documents)) throw new Error('图片附件需要改写，不能作为完整备份。');
  return parseJson(encodeJson({ ...base, version: LOCAL_PROJECT_BACKUP_V5_VERSION,
    coverage: LOCAL_PROJECT_BACKUP_V5_COVERAGE, sourceDocuments: documents })) as LocalProjectBackupV5;
}

/** V5 = V4 plus the local event profile; source images still need the V4-sized budget. */
export async function serializeLocalProjectBackupV5(
  layout: RoomLayout, briefSnapshot: BackupBriefSnapshot, checkinSnapshot: BackupMaterialCheckinSnapshot,
  sourceSnapshot: SourceBackupSnapshot, options: LocalProjectBackupOptions, createdAt?: string,
): Promise<string> {
  const base = createLocalProjectBackupV3(layout, briefSnapshot, checkinSnapshot,
    { ...options, allowEventProfile: true }, createdAt);
  if (sourceSnapshot.scope !== base.projectId) throw new Error('图片快照与场景项目范围不一致，未生成完整备份。');
  const sourceDocuments = await encodeSourceDocuments(sourceSnapshot);
  return checkedV4Size({ ...createLocalProjectBackupV5WithDocuments(layout, briefSnapshot, checkinSnapshot,
    sourceDocuments, options, createdAt) });
}

/** Revalidate mutable/direct candidates without silently upgrading an explicitly declared V1 source. */
export function validateLocalProjectRestoreCandidate(candidate: unknown): ValidatedLocalProjectRestoreCandidate {
  if (isRecord(candidate) && candidate.backupVersion !== undefined &&
      candidate.backupVersion !== 1 && candidate.backupVersion !== 2 && candidate.backupVersion !== 3 &&
      candidate.backupVersion !== 4 && candidate.backupVersion !== 5 && candidate.backupVersion !== 6) {
    throw new Error('不支持此恢复候选的备份版本。');
  }
  const parsed = candidateSchema.safeParse(candidate);
  if (!parsed.success || !isRecord(parsed.data.layout)) {
    throw new Error('备份候选格式无效，请重新选择文件。');
  }
  recordLegacyEnvelopeIfAbsent('validate-candidate', candidate);
  const candidateLayout = parsed.data.layout;
  const input = parsed.data;
  if (input.backupVersion === 4 || input.backupVersion === 5) checkedText(JSON.stringify(candidateLayout));
  if (input.backupVersion !== 3 && input.backupVersion !== 4 && input.backupVersion !== 5 && input.backupVersion !== 6 &&
      input.materialCheckins !== undefined && !notInFileSchema.safeParse(input.materialCheckins).success) {
    throw new Error('旧候选未覆盖点验事实，请使用明确的 V3 备份候选。');
  }
  if (input.backupVersion !== 4 && input.backupVersion !== 5 &&
      input.sourceDocuments !== undefined && !notInFileSchema.safeParse(input.sourceDocuments).success) {
    throw new Error('旧候选未覆盖图片附件，请使用明确的 V4 备份候选。');
  }
  // 声明 V5 却沿用旧候选的“文件里没有”占位，属于版本冒充。
  if (input.backupVersion === 5 && (input.materialCheckins === undefined ||
      notInFileSchema.safeParse(input.materialCheckins).success || input.sourceDocuments === undefined ||
      notInFileSchema.safeParse(input.sourceDocuments).success)) {
    throw new Error('V5 候选缺少点验或图片字段，请重新生成备份。');
  }
  // V6 是归档格式：必须有真实点验状态，且不携带图片。
  if (input.backupVersion === 6 && (input.materialCheckins === undefined ||
      notInFileSchema.safeParse(input.materialCheckins).success)) {
    throw new Error('V6 候选缺少点验字段，请重新生成归档。');
  }
  // Old callers may omit provenance. Validate current complete data, but do not fabricate a source version.
  // 读旧信封：身份只能从文件内 layout.id 读；空号属 legacy 旧键槽（只读隔离，不并入当前草稿）。
  const scope = typeof candidateLayout.id === 'string' && candidateLayout.id.trim()
    ? candidateLayout.id : LEGACY_LOCAL_SCOPE;
  const briefSnapshot: BackupBriefSnapshot = {
    state: 'ready', scope,
    brief: input.brief.status === 'present' ? input.brief as BackupBrief : { status: 'absent' },
  };
  const backup = input.backupVersion === 6
    ? createLocalProjectBackupV6(candidateLayout as unknown as RoomLayout, briefSnapshot, {
      state: 'ready', scope, materialCheckins: input.materialCheckins as BackupMaterialCheckins,
    }, { projectId: scope, allowEventProfile: true }, input.createdAt ?? undefined)
    : input.backupVersion === 3 || input.backupVersion === 4 || input.backupVersion === 5
      ? createLocalProjectBackupV3(candidateLayout as unknown as RoomLayout, briefSnapshot, {
        state: 'ready', scope, materialCheckins: input.materialCheckins as BackupMaterialCheckins,
      }, { projectId: scope, allowEventProfile: input.backupVersion === 5 }, input.createdAt ?? undefined)
      : createLocalProjectBackup(candidateLayout as unknown as RoomLayout, briefSnapshot,
        { projectId: scope }, input.createdAt ?? undefined);
  let sourceDocuments: RestoredSourceDocuments = { status: 'not-in-file' };
  if (input.backupVersion === 4 || input.backupVersion === 5) {
    assertJsonValues(input.sourceDocuments);
    const documents = sourceDocumentsSchema.safeParse(input.sourceDocuments);
    if (!documents.success || !('materialCheckins' in backup)) throw new Error('V4/V5 图片附件或恢复表单无效。');
    sourceDocuments = documents.data;
    if (input.backupVersion === 5) {
      checkedV4Size({ ...backup, version: LOCAL_PROJECT_BACKUP_V5_VERSION,
        coverage: LOCAL_PROJECT_BACKUP_V5_COVERAGE, sourceDocuments });
    } else {
      checkedV4Size({ ...backup, version: LOCAL_PROJECT_BACKUP_V4_VERSION,
        coverage: LOCAL_PROJECT_BACKUP_V4_COVERAGE, sourceDocuments });
    }
  }
  if (input.source === 'legacy-layout') {
    return { source: input.source, createdAt: null, layout: backup.layout,
      brief: { status: 'not-in-file' }, materialCheckins: { status: 'not-in-file' }, sourceDocuments, layoutWasRepaired: input.layoutWasRepaired };
  }
  if (input.backupVersion === 1) validateProductionPlans(backup.layout, true);
  const materialCheckins: RestoredMaterialCheckins = 'materialCheckins' in backup
    ? backup.materialCheckins : { status: 'not-in-file' };
  const sidecarRecords = restoreSidecarRecords(input.sidecarRecords, scope);
  const plan = restorePlanCopy(input.plan, scope);
  return { source: input.source, ...(input.backupVersion === undefined ? {} : { backupVersion: input.backupVersion }),
    createdAt: backup.createdAt, layout: backup.layout, brief: backup.brief, materialCheckins, sourceDocuments,
    sidecarRecords, plan, layoutWasRepaired: input.layoutWasRepaired };
}

/** Validate everything before returning a detached candidate; do not apply it here. */
export function parseLocalProjectBackupJson(text: string): ValidatedLocalProjectRestoreCandidate {
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes > MAX_LOCAL_PROJECT_BACKUP_V4_BYTES) throw new Error('完整备份超过 96 MiB，未读取文件。');
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { checkedText(text); throw new Error('文件不是有效的 JSON，当前项目未改变。'); }
  if (!isRecord(value) || (value.version !== 4 && value.version !== 5 && value.version !== 6)) checkedText(text);
  if (isRecord(value) && value.format === 'scendance-scene-delivery') {
    throw new Error('这是交付文件，缺少可恢复布局和完整核对依据；请使用场景与活动备份。');
  }
  if (isRecord(value) && ('format' in value || 'version' in value)) {
    if (value.format !== LOCAL_PROJECT_BACKUP_FORMAT) throw new Error('不支持此备份文件格式。');
    if (value.version !== 1 && value.version !== LOCAL_PROJECT_BACKUP_VERSION && value.version !== LOCAL_PROJECT_BACKUP_V3_VERSION &&
        value.version !== LOCAL_PROJECT_BACKUP_V4_VERSION && value.version !== LOCAL_PROJECT_BACKUP_V5_VERSION &&
        value.version !== LOCAL_PROJECT_BACKUP_V6_VERSION) throw new Error('不支持此备份文件版本。');
    if ((value.version === 3 || value.version === 4 || value.version === 5 || value.version === 6) &&
        !Object.prototype.hasOwnProperty.call(value, 'materialCheckins')) {
      throw new Error('V3 备份缺少点验账本的明确存在状态，当前记录未改变。');
    }
    const parsed = value.version === 1 ? backupV1Schema.safeParse(value)
      : value.version === 6 ? backupV6Schema.safeParse(value)
      : value.version === 5 ? backupV5Schema.safeParse(value)
      : value.version === 4 ? backupV4Schema.safeParse(value) : value.version === 3 ? backupV3Schema.safeParse(value) : backupSchema.safeParse(value);
    if (!parsed.success) throw new Error('备份信息或活动需求字段无效，当前项目未改变。');
    recordLegacyEnvelopeIfAbsent('parse-candidate', value);
    if (parsed.data.version === 1) validateProductionPlans(parsed.data.layout, true);
    const checked = checkedLayout(parsed.data.layout, true, parsed.data.version === 5 || parsed.data.version === 6);
    const materialCheckins: RestoredMaterialCheckins = parsed.data.version === 3 || parsed.data.version === 4 ||
        parsed.data.version === 5 || parsed.data.version === 6
      ? checkedMaterialCheckins(value.materialCheckins, parsed.data.projectId?.trim() || checked.layout.id) : { status: 'not-in-file' };
    const sourceDocuments: RestoredSourceDocuments = parsed.data.version === 4 || parsed.data.version === 5
      ? parsed.data.sourceDocuments : { status: 'not-in-file' };
    const sidecarScope = parsed.data.projectId?.trim() || checked.layout.id;
    const sidecarRecords = restoreSidecarRecords(parsed.data.sidecarRecords, sidecarScope);
    const plan = restorePlanCopy(parsed.data.plan, sidecarScope);
    if ((parsed.data.version === 4 || parsed.data.version === 5) && materialCheckins.status !== 'not-in-file') {
      checkedV4Size({ ...parsed.data, layout: parsed.data.layout as RoomLayout,
        brief: parsed.data.brief as BackupBrief, materialCheckins });
    }
    return { source: 'backup', backupVersion: parsed.data.version, createdAt: parsed.data.createdAt, layout: checked.layout,
      brief: parsed.data.brief as BackupBrief, materialCheckins, sourceDocuments, sidecarRecords, plan, layoutWasRepaired: false };
  }
  const checked = checkedLayout(value, false);
  return { source: 'legacy-layout', createdAt: null, layout: checked.layout,
    brief: { status: 'not-in-file' }, materialCheckins: { status: 'not-in-file' }, sourceDocuments: { status: 'not-in-file' }, layoutWasRepaired: checked.repaired };
}

/** Size is checked before reading, then actual UTF-8 size is checked again. */
export async function readLocalProjectBackupFile(
  file: Pick<File, 'size' | 'text'>,
  options?: { allowSourceDocuments: true },
): Promise<ValidatedLocalProjectRestoreCandidate> {
  const limit = options?.allowSourceDocuments ? MAX_LOCAL_PROJECT_BACKUP_V4_BYTES : MAX_LOCAL_PROJECT_BACKUP_BYTES;
  if (!Number.isFinite(file.size) || file.size < 0 || file.size > limit) {
    throw new Error(`场景与活动备份文件大小无效或超过 ${options?.allowSourceDocuments ? '96' : '8'} MiB，未读取文件。`);
  }
  const text = await file.text();
  if (!options?.allowSourceDocuments) checkedText(text);
  return parseLocalProjectBackupJson(text);
}

/**
 * E2 备份冻结副本注入草稿（T3）：纯函数、不碰存储、不 async。
 *
 * 输入恢复草稿 layout + 两槽位（活动安排 / 制作计划）lookup + 项目正源 id；
 * 双读回落（本机 IDB > 包内冻结副本 > 旧整包只读）与三态投影复用 `sidecar-records`。
 * - `record`：业务事实取独立记录，写回草稿槽位；
 * - `fallback-legacy`：取旧整包内嵌副本并标 `legacyUsed`（只读）；
 * - `missing`：进 `missingKinds` 上报待核，不塞空壳、不粗算条数、不拿当前草稿 / 最新记录顶替；
 * - 异 projectId / 异 id / 异槽位记录由 `resolveBackupSidecar` 视同缺失，不并入当前草稿。
 * 输出 detached 草稿 layout 与投影；输入 layout 不被 mutate。
 */
export interface BackupDraftSlotLookup {
  /** 侧车记录引用 id（包内副本 id 或变体 ref；缺省走旧整包回落）。 */
  refId?: string | undefined;
  /** 本机 IDB 已读出的同槽记录（或 undefined）。 */
  localRecord?: SidecarRecord | undefined;
  /** 备份信封内嵌冻结副本（或 undefined）。 */
  packetRecord?: SidecarRecord | undefined;
  /** 旧整包内嵌业务字段（只读回落）。 */
  legacyFallback?: EventOperations | ProductionPlan | undefined;
}

export interface InjectedBackupDraft {
  layout: RoomLayout;
  projection: SidecarDraftProjection;
}

export function injectBackupSidecarDraft(input: {
  layout: RoomLayout;
  projectId: string;
  operations?: BackupDraftSlotLookup;
  plan?: BackupDraftSlotLookup;
}): InjectedBackupDraft {
  const scopeId = input.projectId.trim();
  const operations = input.operations
    ? resolveBackupSidecar({
        projectId: scopeId, kind: 'operations', refId: input.operations.refId,
        localRecord: input.operations.localRecord, packetRecord: input.operations.packetRecord,
        legacyFallback: input.operations.legacyFallback,
      })
    : undefined;
  const plan = input.plan
    ? resolveBackupSidecar({
        projectId: scopeId, kind: 'plan', refId: input.plan.refId,
        localRecord: input.plan.localRecord, packetRecord: input.plan.packetRecord,
        legacyFallback: input.plan.legacyFallback,
      })
    : undefined;
  const projection = projectSidecarDraft({
    ...(operations ? { operations } : {}),
    ...(plan ? { plan } : {}),
  });
  const next: RoomLayout = { ...input.layout };
  if (projection.operations !== undefined) next.eventOperations = projection.operations;
  if (projection.plan !== undefined) next.productionPlan = projection.plan;
  return { layout: next, projection };
}
