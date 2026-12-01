/**
 * 「不同人群」清单（用户 m02574 / m02594）。
 *
 * 以前物料库里这一页叫「漫游角色」，只放 6 个古装漫游演员，跟 2D 规划里的劳动力
 * 岗位是两回事。现在合并成一页：先按人群类型列清楚现场有哪些人，再由素材库的
 * 人物模型 / 漫游演员补模型。没模型的类型先占位（后期生成或找公开模型）。
 *
 * 与户外规划的劳动力岗位对齐（lib/oneplan-catalog.ts 的 LABOR_ROLES），另外多出
 * 工作人员 / 演员 / 游客 / 观众几类——规划和 3D 都常用，但不算「岗位」。
 */
import { peopleOfType, selectablePeople } from './people-registry';

export interface CrowdType {
  id: string;
  name: string;
  /**
   * 只写岗位名推不出来的事实；复述岗位名的说明不写（AGENTS.md §九）。
   *
   * 2026-12-01 用户：「这个里面的提示性文字是不是可以去掉？」——11 条复述型
   * （秩序与安保 / 现场执勤 / 医疗点值守 / 消防值守 / 问询与协助 / 现场调度 /
   * 活动统筹与决策 / 场地管理 / 表演与漫游角色 / 摊位值守 / 人流示意）全删；
   * 留下的两条是读名字读不出来的：工作人员的具体活儿、古装角色归游客的口径。
   */
  note?: string;
}

export const CROWD_TYPES: readonly CrowdType[] = [
  { id: 'staff', name: '工作人员', note: '布场、检票、引导' },
  { id: 'security', name: '保安' },
  { id: 'police', name: '警察' },
  { id: 'medical', name: '医护' },
  { id: 'fire', name: '消防' },
  { id: 'volunteer', name: '志愿者' },
  { id: 'manager', name: '主管' },
  { id: 'executive', name: '经理' },
  { id: 'admin', name: '管理员' },
  { id: 'performer', name: '演员' },
  // 汉服/唐服/明服的人物算游客不算演员（2026-11-16 用户），这条口径名字里读不出来。
  { id: 'visitor', name: '游客', note: '汉服/唐服/明服等古装角色' },
  { id: 'exhibitor', name: '展商' },
  { id: 'audience', name: '观众' },
] as const;

export type CrowdTypeId = (typeof CROWD_TYPES)[number]['id'];

export type CrowdTypeModelStatus = 'walk' | 'lowpoly' | 'todo';

/**
 * 有漫游模型的类型：由漫游角色登记（lib/walk-roles.ts）反推，未标注的角色归游客。
 * 2026-11-16 用户：「传统服饰的（汉服/唐服/明服），把他们当作游客，不要当演员」——
 * 所以古装漫游角色归 visitor，performer 留给真正的演出人员。
 * 这样「哪些类型有 walk 模型」只有 walk-roles 一处声明，避免与这里的硬编码清单漂移。
 * 低模清单仍独立挂在 CROWD_TYPE_MODELS，两者可以同时存在。
 */
export const CROWD_TYPES_WITH_WALK_MODELS = new Set<string>(selectablePeople().map(slot => slot.crowdType));

/**
 * 库内低模人物按类型挂上。每个 slug 只属于一类，避免同一模型在多处重复出现。
 *
 * 2026-11-15 口径：本期不启用本地低模人物占位——无 walk 角色的类别直接出人位标记，
 * 等对应可漫游角色补齐后再上模型。清单暂留空结构，GLB 文件仍在公共库，未删除。
 */
export const CROWD_TYPE_MODELS: Readonly<Record<string, readonly string[]>> = {};

export function crowdTypeModelSlugs(id: string): readonly string[] {
  return CROWD_TYPE_MODELS[id] ?? [];
}

export function crowdTypeIdForModelSlug(slug: string): CrowdTypeId | null {
  for (const [id, slugs] of Object.entries(CROWD_TYPE_MODELS)) {
    if (slugs.includes(slug)) return id as CrowdTypeId;
  }
  return null;
}

export function crowdTypeModelStatus(id: string): CrowdTypeModelStatus {
  if (CROWD_TYPES_WITH_WALK_MODELS.has(id)) return 'walk';
  if (crowdTypeModelSlugs(id).length > 0) return 'lowpoly';
  return 'todo';
}

export function crowdTypeStatusLabel(id: string): string {
  switch (crowdTypeModelStatus(id)) {
    case 'walk':
      return '有漫游模型';
    case 'lowpoly':
      return '有低模';
    default:
      return '待补模型';
  }
}

export function crowdTypeName(id: string): string {
  return CROWD_TYPES.find(type => type.id === id)?.name ?? id;
}

/** 一类人群在素材目录里的完整登记：漫游角色 + 低模 + 状态，一处分组，面板不再内联拼。 */
export interface CrowdDirectoryEntry {
  id: CrowdTypeId;
  name: string;
  note?: string;
  status: CrowdTypeModelStatus;
  statusLabel: string;
  /** 该类下的漫游角色 assetId（已绑骨上云）。 */
  walkAssetIds: string[];
  /** 该类下的本地低模 slug。 */
  slugs: readonly string[];
}

/** 统一目录：按人群类型合并 walk 角色与低模清单，计数与状态都从登记层派生。 */
export function crowdDirectory(): CrowdDirectoryEntry[] {
  return CROWD_TYPES.map(type => ({
    id: type.id,
    name: type.name,
    ...(type.note ? { note: type.note } : {}),
    status: crowdTypeModelStatus(type.id),
    statusLabel: crowdTypeStatusLabel(type.id),
    walkAssetIds: peopleOfType(type.id)
      .filter(slot => slot.walkable && Boolean(slot.assetId))
      .map(slot => slot.assetId as string),
    slugs: crowdTypeModelSlugs(type.id),
  }));
}
