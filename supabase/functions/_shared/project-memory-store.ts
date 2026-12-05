/**
 * 项目记忆的读写适配层：把纯函数与 RPC 接起来。
 *
 * 只做三件事：读、追加、把失败翻译成模型能看懂的提示。
 * 读取失败一律降级为空记忆——记忆是增强项，不能因为它让整次运行起不来。
 * 写入失败不静默：调用方必须把 code 回给模型，避免「以为记住了其实没存」。
 */

import type { Backend } from './backend.ts';
import { ApiError } from './domain.ts';
import {
  MEMORY_MAX_FACTS,
  mergeMemory,
  normalizeMemory,
  type MemoryFact,
} from './project-memory.ts';

export interface ProjectMemorySnapshot {
  project: MemoryFact[];
  studio: MemoryFact[];
}

export const EMPTY_MEMORY: ProjectMemorySnapshot = { project: [], studio: [] };

export type MemoryWriteResult =
  | { ok: true; facts: MemoryFact[]; added: number }
  | { ok: false; code: 'MEMORY_UNAVAILABLE' | 'MEMORY_LIMIT' | 'MEMORY_INVALID'; message: string };

/** 读项目 + 工作室偏好。没有 RPC、缺少权限、数据库报错，都按空记忆处理。 */
export async function readProjectMemory(
  backend: Backend,
  actor: string,
  projectId: string,
): Promise<ProjectMemorySnapshot> {
  if (!backend.memory) return EMPTY_MEMORY;
  try {
    const raw = await backend.memory(actor, 'get', { projectId });
    return {
      project: normalizeMemory((raw as Record<string, unknown> | null)?.project),
      studio: normalizeMemory((raw as Record<string, unknown> | null)?.studio),
    };
  } catch {
    return EMPTY_MEMORY;
  }
}

function messageFor(code: string): string {
  if (code === 'MEMORY_LIMIT') {
    return `最多保留 ${MEMORY_MAX_FACTS} 条、总长 1200 字；这次没有写入。请先删掉旧偏好再试。`;
  }
  if (code === 'MEMORY_UNAVAILABLE') return '记忆功能当前不可用；这次没有写入。';
  if (code === 'PROJECT_NOT_FOUND' || code === 'UNAUTHENTICATED') return '没有权限写入这个项目的偏好。';
  return '偏好内容不合法；这次没有写入。';
}

/**
 * 追加到项目记忆。
 *
 * 先在本地整批校验（长度、条数、字符），再交给数据库做原子合并与上限复核。
 * 数据库是最终口径：本地校验只负责把明显不合法的请求挡在网络之前。
 */
export async function appendProjectFacts(
  backend: Backend,
  actor: string,
  projectId: string,
  additions: Array<{ text: string; source?: 'user' | 'agent' }>,
): Promise<MemoryWriteResult> {
  if (!backend.memory) {
    return { ok: false, code: 'MEMORY_UNAVAILABLE', message: messageFor('MEMORY_UNAVAILABLE') };
  }
  const validated = mergeMemory([], additions, new Date().toISOString());
  if (!validated.ok) {
    return { ok: false, code: validated.code, message: validated.message };
  }
  try {
    const raw = await backend.memory(actor, 'put', { projectId, additions });
    return {
      ok: true,
      facts: normalizeMemory((raw as Record<string, unknown> | null)?.project),
      added: validated.added,
    };
  } catch (error) {
    const code = error instanceof ApiError ? error.code
      : /^[A-Z_]+$/.test((error as Error)?.message ?? '') ? (error as Error).message
      : 'MEMORY_INVALID';
    const normalized = code === 'MEMORY_LIMIT' ? 'MEMORY_LIMIT'
      : code === 'PROJECT_NOT_FOUND' || code === 'UNAUTHENTICATED' ? 'MEMORY_UNAVAILABLE'
      : 'MEMORY_INVALID';
    return { ok: false, code: normalized, message: messageFor(code) };
  }
}
