/**
 * 物料卡上的收藏和自建标签。分类（舞台、空间…）仍来自目录；
 * 这里只记用户后来加上的，存在本机，之后可以换成账户里的物料字段。
 */

export interface MaterialLibraryMeta {
  favorites: string[];
  customTags: string[];
  /** 物料 slug 或资产号 → 挂上的自建标签。 */
  assignments: Record<string, string[]>;
}

export const MATERIAL_LIBRARY_META_KEY = 'scendance:material-library-meta';

const TAG_MAX = 16;
const TAG_LIMIT = 24;

export function emptyMaterialLibraryMeta(): MaterialLibraryMeta {
  return { favorites: [], customTags: [], assignments: {} };
}

function cleanTag(value: string): string {
  return value.trim().replace(/\s+/g, ' ').slice(0, TAG_MAX);
}

/** 收藏项是物料 slug / 资产号，长度远超标签上限，不能按标签截断，否则刷新后匹配不上。 */
function idList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const next: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || id.length > 160 || seen.has(id)) continue;
    seen.add(id);
    next.push(id);
    if (next.length >= limit) break;
  }
  return next;
}

function stringList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const next: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const text = cleanTag(item);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    next.push(text);
    if (next.length >= limit) break;
  }
  return next;
}

export function parseMaterialLibraryMeta(raw: string | null): MaterialLibraryMeta {
  if (!raw) return emptyMaterialLibraryMeta();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return emptyMaterialLibraryMeta();
    const row = parsed as { favorites?: unknown; customTags?: unknown; assignments?: unknown };
    const customTags = stringList(row.customTags, TAG_LIMIT);
    const allowed = new Set(customTags);
    const assignments: Record<string, string[]> = {};
    if (row.assignments && typeof row.assignments === 'object') {
      for (const [id, tags] of Object.entries(row.assignments as Record<string, unknown>)) {
        if (!id || id.length > 160) continue;
        const kept = stringList(tags, 8).filter(tag => allowed.has(tag));
        if (kept.length) assignments[id] = kept;
      }
    }
    return { favorites: idList(row.favorites, 400), customTags, assignments };
  } catch {
    return emptyMaterialLibraryMeta();
  }
}

export function loadMaterialLibraryMeta(storage: Pick<Storage, 'getItem'> | null): MaterialLibraryMeta {
  if (!storage) return emptyMaterialLibraryMeta();
  try {
    return parseMaterialLibraryMeta(storage.getItem(MATERIAL_LIBRARY_META_KEY));
  } catch {
    return emptyMaterialLibraryMeta();
  }
}

/** 写不进就不写、也不抛：返回 false 让调用方承认「这次没存到本机」。 */
export function saveMaterialLibraryMeta(storage: Pick<Storage, 'setItem'> | null, meta: MaterialLibraryMeta): boolean {
  if (!storage) return false;
  try {
    storage.setItem(MATERIAL_LIBRARY_META_KEY, JSON.stringify(meta));
    return true;
  } catch {
    /* 隐私模式/配额满：只在这一页生效，由界面如实说明。 */
    return false;
  }
}

export function toggleFavorite(meta: MaterialLibraryMeta, id: string): MaterialLibraryMeta {
  if (!id) return meta;
  const favorites = meta.favorites.includes(id)
    ? meta.favorites.filter(item => item !== id)
    : [...meta.favorites, id].slice(-400);
  return { ...meta, favorites };
}

/** 目录里已有的分类名不能再当成一条新标签。 */
export function addCustomTag(meta: MaterialLibraryMeta, name: string, reserved: readonly string[] = []): { meta: MaterialLibraryMeta; tag: string | null; error: string } {
  const tag = cleanTag(name);
  if (!tag) return { meta, tag: null, error: '标签不能是空的。' };
  if (reserved.includes(tag) || meta.customTags.includes(tag) || tag === '全部' || tag === '收藏' || tag === '生成') {
    return { meta, tag: null, error: '这个标签已经有了。' };
  }
  if (meta.customTags.length >= TAG_LIMIT) return { meta, tag: null, error: '自建标签已满。' };
  return { meta: { ...meta, customTags: [...meta.customTags, tag] }, tag, error: '' };
}

export function toggleAssignment(meta: MaterialLibraryMeta, id: string, tag: string): MaterialLibraryMeta {
  if (!id || !meta.customTags.includes(tag)) return meta;
  const current = meta.assignments[id] ?? [];
  const next = current.includes(tag) ? current.filter(item => item !== tag) : [...current, tag];
  const assignments = { ...meta.assignments };
  if (next.length) assignments[id] = next;
  else delete assignments[id];
  return { ...meta, assignments };
}
