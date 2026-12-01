import {isWorkspaceWriteFenceRequired} from '@/lib/workspace-write-fence';
/**
 * Bingo 方案会话的气泡正文：按 sessionId 分袋，与标题索引分键存放。
 * 不进 layout reducer / 画布撤销栈。气泡上的 action 回调不可序列化，落盘时丢掉。
 */

import { safeGetItem, safeSetItem } from './safe-storage';

export const ASSISTANT_SESSION_BODIES_STORAGE_KEY = 'scendance.assistant-session-bodies.v1';
export const ASSISTANT_SESSION_BODIES_VERSION = 1;
/** 单场会话最多留这么多条，与对话区 slice(-30) 对齐。 */
export const ASSISTANT_SESSION_BODY_BUBBLE_MAX = 30;

export type StoredAssistantBubble = {
  readonly id: string;
  readonly role: 'user' | 'agent';
  readonly text: string;
  readonly meta?: string;
  readonly warn?: string;
  readonly amber?: boolean;
  readonly long?: boolean;
  readonly image?: string;
  /** 一条消息带的现场截图缩略图（Chat 区回显用，不参与上传）。 */
  readonly images?: readonly string[];
  /** Only a model-authored reply, never a tool/system status. */
  readonly modelConversation?: boolean;
  readonly outdoorQuestion?: true;
  readonly materialQueries?: readonly string[];
  /** 失败/未启用卡片标签；仅 agent 警示气泡落盘，回放时恢复卡片外壳。 */
  readonly alertStamp?: string;
  readonly alertTone?: 'warn' | 'muted';
};

export type AssistantSessionBodies = {
  readonly version: typeof ASSISTANT_SESSION_BODIES_VERSION;
  readonly byId: Readonly<Record<string, readonly StoredAssistantBubble[]>>;
};

export function emptyAssistantSessionBodies(): AssistantSessionBodies {
  return { version: ASSISTANT_SESSION_BODIES_VERSION, byId: {} };
}

export function readSessionBubbles(
  bodies: AssistantSessionBodies,
  sessionId: string,
): readonly StoredAssistantBubble[] {
  return bodies.byId[sessionId] ?? [];
}

export function writeSessionBubbles(
  bodies: AssistantSessionBodies,
  sessionId: string,
  bubbles: readonly StoredAssistantBubble[],
): AssistantSessionBodies {
  const id = sessionId.trim();
  if (!id) return bodies;
  const clipped = bubbles.slice(-ASSISTANT_SESSION_BODY_BUBBLE_MAX).map(normalizeStoredBubble).filter((row): row is StoredAssistantBubble => row !== null);
  if (clipped.length === 0) {
    if (!(id in bodies.byId)) return bodies;
    const { [id]: _removed, ...rest } = bodies.byId;
    return { version: ASSISTANT_SESSION_BODIES_VERSION, byId: rest };
  }
  return {
    version: ASSISTANT_SESSION_BODIES_VERSION,
    byId: { ...bodies.byId, [id]: clipped },
  };
}

export function deleteSessionBubbles(bodies: AssistantSessionBodies, sessionId: string): AssistantSessionBodies {
  if (!(sessionId in bodies.byId)) return bodies;
  const { [sessionId]: _removed, ...rest } = bodies.byId;
  return { version: ASSISTANT_SESSION_BODIES_VERSION, byId: rest };
}

/** 索引裁掉的场次，正文也一并丢掉，避免孤儿袋堆满本机。 */
export function pruneSessionBodies(
  bodies: AssistantSessionBodies,
  keepIds: ReadonlySet<string> | readonly string[],
): AssistantSessionBodies {
  const keep = keepIds instanceof Set ? keepIds : new Set(keepIds);
  let changed = false;
  const next: Record<string, readonly StoredAssistantBubble[]> = {};
  for (const [id, bubbles] of Object.entries(bodies.byId)) {
    if (!keep.has(id)) {
      changed = true;
      continue;
    }
    next[id] = bubbles;
  }
  return changed ? { version: ASSISTANT_SESSION_BODIES_VERSION, byId: next } : bodies;
}

export function parseAssistantSessionBodies(raw: string): AssistantSessionBodies | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (record.version !== ASSISTANT_SESSION_BODIES_VERSION || !record.byId || typeof record.byId !== 'object') return null;
  const byId: Record<string, StoredAssistantBubble[]> = {};
  for (const [id, rows] of Object.entries(record.byId as Record<string, unknown>)) {
    if (!id.trim() || !Array.isArray(rows)) continue;
    const bubbles = rows.map(normalizeStoredBubble).filter((row): row is StoredAssistantBubble => row !== null);
    if (bubbles.length) byId[id] = bubbles.slice(-ASSISTANT_SESSION_BODY_BUBBLE_MAX);
  }
  return { version: ASSISTANT_SESSION_BODIES_VERSION, byId };
}

export function readAssistantSessionBodies(storage?: Storage): AssistantSessionBodies {
  const raw = storage === undefined
    ? safeGetItem(ASSISTANT_SESSION_BODIES_STORAGE_KEY)
    : safeGetItem(ASSISTANT_SESSION_BODIES_STORAGE_KEY, storage);
  if (raw == null) return emptyAssistantSessionBodies();
  return parseAssistantSessionBodies(raw) ?? emptyAssistantSessionBodies();
}

export function writeAssistantSessionBodies(bodies: AssistantSessionBodies, storage?: Storage): boolean {
  if(isWorkspaceWriteFenceRequired())return false;
  const payload = JSON.stringify({ version: bodies.version, byId: bodies.byId });
  return storage === undefined
    ? safeSetItem(ASSISTANT_SESSION_BODIES_STORAGE_KEY, payload)
    : safeSetItem(ASSISTANT_SESSION_BODIES_STORAGE_KEY, payload, storage);
}

/** 一条气泡最多回显这么多张截图，与现场截图上限一致。 */
const MAX_BUBBLE_IMAGES = 10;
/** 单张缩略图的数据上限：云端会话对 image 也是 200000，缩略图不该超它。 */
const MAX_BUBBLE_IMAGE_CHARS = 200_000;

function storedImages(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const images = value
    .filter((item): item is string => typeof item === 'string' && item.startsWith('data:image/') && item.length <= MAX_BUBBLE_IMAGE_CHARS)
    .slice(0, MAX_BUBBLE_IMAGES);
  return images.length ? images : null;
}

function normalizeStoredBubble(row: unknown): StoredAssistantBubble | null {
  if (!row || typeof row !== 'object') return null;
  const record = row as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id.trim()) return null;
  if (record.role !== 'user' && record.role !== 'agent') return null;
  if (typeof record.text !== 'string') return null;
  const images = storedImages(record.images);
  const bubble = {
    id: record.id,
    role: record.role,
    text: record.text,
    ...(typeof record.meta === 'string' ? { meta: record.meta } : {}),
    ...(typeof record.warn === 'string' ? { warn: record.warn } : {}),
    ...(record.amber === true ? { amber: true } : {}),
    ...(record.long === true ? { long: true } : {}),
    ...(typeof record.image === 'string' ? { image: record.image } : {}),
    ...(images ? { images } : {}),
    ...(record.role === 'agent' && record.modelConversation === true ? { modelConversation: true } : {}),
    ...(record.role === 'agent' && record.outdoorQuestion === true ? { outdoorQuestion: true as const } : {}),
    ...(record.role === 'agent' && Array.isArray(record.materialQueries) && record.materialQueries.length<=3 && record.materialQueries.every(value=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=40&&!/[\u0000-\u001f\u007f]/.test(value)) ? {materialQueries:record.materialQueries as string[]} : {}),
    ...(typeof record.alertStamp === 'string' && record.alertStamp.trim() ? { alertStamp: record.alertStamp } : {}),
    ...(record.alertTone === 'warn' || record.alertTone === 'muted' ? { alertTone: record.alertTone } : {}),
  } satisfies StoredAssistantBubble;
  return bubble;
}
