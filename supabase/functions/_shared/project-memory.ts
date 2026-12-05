/**
 * 项目记忆与工作室默认偏好：纯函数，无 IO、无数据库、无网络。
 *
 * 为什么单独成模块：记忆会被拼进每一次模型请求，任何一条脏数据都会污染之后所有方案。
 * 所以写入是「整批要么全收、要么全拒」，不做静默截断；读取是「宽松清洗、严格上限」——
 * 历史数据可能来自旧版本或被手工改过，读的时候能救则救，救不了就丢，不让它进上下文。
 *
 * 存储不在这里：表结构与 RLS 见 docs/contracts/2026-12-05-project-memory-migration-review.sql
 * （审阅稿，未执行）。本模块只负责「存什么算合法」和「给模型看什么」。
 */

export type MemoryFact = {
  id: string;
  text: string;
  source: 'user' | 'agent';
  createdAt: string;
};

/** 条数上限。超过就不是「偏好」，是台账。 */
export const MEMORY_MAX_FACTS = 20;
/** 总字符上限：拼进请求的硬预算，和 220KB 正文闸同一类约束。 */
export const MEMORY_MAX_CHARS = 1200;
/** 单条上限：一条偏好写成一段说明书，模型反而抓不住重点。 */
export const MEMORY_MAX_FACT_CHARS = 200;

/** 冲突口径必须在给模型的同一段文本里说清，不能指望提示词别处再声明一次。 */
export const MEMORY_HEADER = '以下偏好来自历史记录；与本次用户明确指令冲突时，以本次指令为准。';

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * 旧数据/手工数据的稳定兜底 id。
 *
 * 不用随机值：同一条文本每次读出不同 id，前端列表会整片重渲染，删除也会指错行。
 * FNV-1a 足够短且稳定，碰撞概率在 20 条上限下可以忽略。
 */
function stableId(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `legacy-${hash.toString(16)}`;
}

/** 统一空白：全角空格、换行、连续空格都压成一个半角空格，避免「同义不同串」绕过去重。 */
function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function validText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = cleanText(value);
  if (!text || text.length > MEMORY_MAX_FACT_CHARS || CONTROL_CHARS.test(text)) return null;
  return text;
}

/**
 * 读取时清洗 jsonb：丢弃非法项、去重、保留顺序、截到上限。
 *
 * 这里「丢」而不是「拒绝」——读取路径没有用户可对话，报错只会让整次运行起不来；
 * 写入路径（mergeMemory）才做整批拒绝。
 */
export function normalizeMemory(input: unknown): MemoryFact[] {
  if (!Array.isArray(input)) return [];
  const facts: MemoryFact[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const text = validText(raw.text);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : stableId(text);
    const createdAt = typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt))
      ? new Date(raw.createdAt).toISOString()
      : new Date(0).toISOString();
    facts.push({ id, text, source: raw.source === 'agent' ? 'agent' : 'user', createdAt });
    if (facts.length >= MEMORY_MAX_FACTS) break;
  }
  return facts;
}

/** 记忆占用的字符数 = 正文长度之和；不含 id 与来源等元数据。 */
export function memoryChars(facts: readonly MemoryFact[]): number {
  return facts.reduce((total, fact) => total + fact.text.length, 0);
}

export type MemoryMergeInput = { text: string; source?: 'user' | 'agent' };

export type MemoryMergeResult =
  | { ok: true; facts: MemoryFact[]; added: number }
  | { ok: false; code: 'MEMORY_LIMIT' | 'MEMORY_INVALID'; message: string };

/**
 * 写入：整批校验通过才落，任何一条不合法都整批拒绝。
 *
 * 为什么不做「能收几条收几条」：用户一次勾了三条偏好，只存进去两条而不告诉他，
 * 下次方案少一条约束，比直接说「这次没存上」更难发现。
 */
export function mergeMemory(
  existing: readonly MemoryFact[],
  additions: readonly MemoryMergeInput[],
  now: string,
  newId: () => string = () => crypto.randomUUID(),
): MemoryMergeResult {
  const base = normalizeMemory(existing);
  const prepared: Array<{ text: string; source: 'user' | 'agent' }> = [];
  for (const addition of additions) {
    if (!addition || typeof addition.text !== 'string') {
      return { ok: false, code: 'MEMORY_INVALID', message: '偏好内容必须是文本。' };
    }
    const text = cleanText(addition.text);
    if (!text) return { ok: false, code: 'MEMORY_INVALID', message: '偏好内容不能为空。' };
    if (CONTROL_CHARS.test(text)) return { ok: false, code: 'MEMORY_INVALID', message: '偏好内容含控制字符。' };
    if (text.length > MEMORY_MAX_FACT_CHARS) {
      return { ok: false, code: 'MEMORY_INVALID', message: `单条偏好最多 ${MEMORY_MAX_FACT_CHARS} 字。` };
    }
    prepared.push({ text, source: addition.source === 'agent' ? 'agent' : 'user' });
  }

  const seen = new Set(base.map(fact => fact.text));
  const merged = [...base];
  let added = 0;
  for (const item of prepared) {
    if (seen.has(item.text)) continue;
    seen.add(item.text);
    merged.push({ id: newId(), text: item.text, source: item.source, createdAt: now });
    added += 1;
  }

  if (merged.length > MEMORY_MAX_FACTS) {
    return { ok: false, code: 'MEMORY_LIMIT', message: `最多保留 ${MEMORY_MAX_FACTS} 条偏好；本次未写入。` };
  }
  if (memoryChars(merged) > MEMORY_MAX_CHARS) {
    return { ok: false, code: 'MEMORY_LIMIT', message: `偏好总长最多 ${MEMORY_MAX_CHARS} 字；本次未写入。` };
  }
  return { ok: true, facts: merged, added };
}

/**
 * 渲染给模型的记忆段。
 *
 * 顺序固定「项目偏好 → 工作室默认」：项目更具体，预算不够时先保项目。
 * 逐行加入、超预算即停，但绝不在句子中间截断——半句偏好比没有更危险。
 * 没有任何一条能放下时返回空串，让调用方干脆不加这一段。
 */
export function renderMemorySection(project: readonly MemoryFact[], studio: readonly MemoryFact[]): string {
  const groups: Array<[string, MemoryFact[]]> = [
    ['项目偏好', normalizeMemory(project)],
    ['工作室默认', normalizeMemory(studio)],
  ];
  let text = MEMORY_HEADER;
  let lines = 0;
  for (const [label, facts] of groups) {
    if (!facts.length) continue;
    const head = `\n${label}：`;
    if (text.length + head.length > MEMORY_MAX_CHARS) break;
    text += head;
    for (const fact of facts) {
      const line = `\n- ${fact.text}`;
      if (text.length + line.length > MEMORY_MAX_CHARS) break;
      text += line;
      lines += 1;
    }
  }
  return lines > 0 ? text : '';
}
