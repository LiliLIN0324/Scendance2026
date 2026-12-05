/**
 * 配方角色 → 真实目录条目（唯一的映射表）。
 *
 * 口径（派工版 §5 R1 / 规格真源 §5、§12）：
 * - 配方只按「角色」引用物料；本表是角色解析到目录 id 的**唯一**入口，别处不得再写 id。
 * - 只允许写仓库里真实存在的 id：内置 8 模板（`booth-2x2` 等）或 `oneplan:<kind>:<slug>`
 *   （取自 `frontend/public/oneplan-icons/manifest.json` 549 条）。
 * - 解析不到的按 `MissingComponent` 记录（no-catalog / unresolved），**不编造 id、不用占位模型冒充完成**。
 * - 尺寸取 `facilityFootprintSpec` 的权威外廓（模型优先），不是手填数字。
 *
 * 2026-12-05 与 R0 结论的一处更正：R0 记「地毯 / 地垫 / 铺地模块」无贴纸也无模型，
 * 实测清单里有 `ground-protection-mats` / `cable-matting` / `*-trackway`，
 * 铺装类可用；真正缺的是**软质地毯**（本表叫 `mat-carpet`，仍记缺件）。
 */

import { facilityFootprintSpec } from '../../facility-footprint-lock';
import { facilityTypeLabel } from '../../plan-facility-catalog';
import type { CatalogEntry, CatalogRef, CatalogResolution, MissingComponent } from '../types';

interface RoleRefDef {
  ref: CatalogRef;
  /** 人读名。目录按「物件类型」只给到「其他物件」这种粗名，配方这里按真实条目给具体名（manifest 的 name_zh）。 */
  name?: string;
  /** 人读备注：为什么选这一条 / 它替代了哪件缺料。 */
  note?: string;
}

/** 有真实目录条目的角色。 */
export const ROLE_CATALOG: Readonly<Record<string, RoleRefDef>> = {
  /* 座椅与桌 */
  chair: { ref: { templateId: 'oneplan:scale:folding-chair' }, name: '折叠椅', note: '长边 0.55 m' },
  bench: { ref: { templateId: 'oneplan:scale:bench' }, name: '长凳', note: '长边 1.8 m' },
  'table-round': { ref: { templateId: 'oneplan:scale:round-table' }, name: '圆桌', note: '长边 1.6 m' },
  'table-and-chairs': { ref: { templateId: 'oneplan:scale:table-and-chairs' }, name: '桌椅组合', note: '长边 2.2 m' },
  'table-picnic': { ref: { templateId: 'oneplan:scale:picnic-table' }, name: '野餐桌', note: '长边 2.2 m' },

  /* 舞台与视听 */
  'stage-platform': { ref: { templateId: 'oneplan:scale:stage' }, name: '舞台', note: '长边 8 m' },
  backdrop: { ref: { templateId: 'oneplan:scale:signage-frame-4' }, name: '指示牌架·四面（背景框架）', note: '暂代背景框架，1.2 m 一面' },
  speaker: { ref: { templateId: 'oneplan:icon:pa-speakers' }, name: '扩声音箱', note: '0.7 m，仅符号类' },

  /* 摊位与签到 */
  'market-stall': { ref: { templateId: 'oneplan:scale:market-stall' }, name: '市集摊位', note: '长边 3 m' },
  booth: { ref: { templateId: 'booth-2x2' }, name: '标准摊位', note: '内置 2×2 m' },

  /* 遮阳与围护 */
  canopy: { ref: { templateId: 'oneplan:scale:pop-up-tent' }, name: '快搭帐篷', note: '长边 3 m' },
  tent: { ref: { templateId: 'tent-3x3' }, name: '帐篷', note: '内置 3×3 m' },
  'barrier-post': { ref: { templateId: 'oneplan:icon:stanchion' }, name: '一米线立柱', note: '0.4 m，符号类' },

  /* 导视 */
  'banner-stand': { ref: { templateId: 'oneplan:scale:signage-frame-2' }, name: '指示牌架·双面', note: '1.2 m' },

  /* 铺装与地面 */
  'mat-floor': { ref: { templateId: 'oneplan:scale:ground-protection-mats' }, name: '地面保护垫' },
  'trackway': { ref: { templateId: 'oneplan:scale:plastic-trackway' }, name: '塑料铺道板' },

  /* 后勤与保障 */
  bin: { ref: { templateId: 'trash-point-1.2x1.2' }, name: '垃圾点', note: '内置 1.2×1.2 m' },
  toilet: { ref: { templateId: 'toilet-2.4x1.2' }, name: '移动厕所', note: '内置 2.4×1.2 m' },
  'medical-tent': { ref: { templateId: 'medical-tent-4x3' }, name: '医疗帐篷', note: '内置 4×3 m' },
  'security-post': { ref: { templateId: 'security-post-1.5x1.5' }, name: '岗亭', note: '内置 1.5×1.5 m' },
  generator: { ref: { templateId: 'oneplan:scale:generator' }, name: '发电机', note: '2.4 m' },
};

/** 目录里确实没有的角色：如实记缺件，注册时不报错，但生成时不得落位。 */
export const ROLE_MISSING: Readonly<Record<string, MissingComponent>> = {
  counter: {
    role: 'counter',
    status: 'missing',
    reason: 'no-catalog',
    note: '签到 / 服务台：库内只有 icon:transport-desk 符号，无真实尺度台面',
  },
  'table-long': {
    role: 'table-long',
    status: 'missing',
    reason: 'no-catalog',
    note: '宴会长桌：库内 table 长边 1.6 m，不是长桌；需补素材',
  },
  'table-high': {
    role: 'table-high',
    status: 'missing',
    reason: 'no-catalog',
    note: '高脚桌：清单无此条目',
  },
  barrier: {
    role: 'barrier',
    status: 'missing',
    reason: 'no-catalog',
    note: '铁马 / 围栏：库内只有 icon:stanchion 立柱，无连续围栏段',
  },
  'light-truss': {
    role: 'light-truss',
    status: 'missing',
    reason: 'no-catalog',
    note: '灯架桁架：清单无桁架塔；用 scaffold-tower 需另立角色，不静默替代',
  },
  parasol: {
    role: 'parasol',
    status: 'missing',
    reason: 'no-catalog',
    note: '遮阳伞：清单无伞类；帐篷 / 天幕已有替代角色 canopy',
  },
  'mat-carpet': {
    role: 'mat-carpet',
    status: 'missing',
    reason: 'no-catalog',
    note: '软质地毯：清单只有硬质保护垫与铺道板（mat-floor / trackway）',
  },
  planter: {
    role: 'planter',
    status: 'missing',
    reason: 'no-catalog',
    note: '花箱 / 绿篱：清单无此条目',
  },
};

/** 解析一个角色：有目录 → ResolvedComponent；已知缺件 → MissingComponent；未定义 → null。 */
export function resolveCatalogRole(role: string): CatalogEntry | null {
  const missing = ROLE_MISSING[role];
  if (missing) return missing;
  const def = ROLE_CATALOG[role];
  if (!def) return null;
  const spec = facilityFootprintSpec(def.ref.templateId, def.ref.modelSlug);
  const width = spec.width;
  const depth = spec.depth;
  // 目录给不出可信尺寸时按 unresolved 记缺件，而不是塞一个 2×2 占位当成完成。
  if (!(width > 0) || !(depth > 0)) {
    return {
      role,
      status: 'missing',
      reason: 'unresolved',
      note: `目录条目 ${def.ref.templateId} 取不到可信外廓`,
    };
  }
  return {
    status: 'resolved',
    role,
    ref: def.ref,
    width,
    depth,
    name: def.name ?? (facilityTypeLabel(def.ref.templateId) || def.ref.templateId),
  };
}

/**
 * 解析一批角色。未定义的 role 也放进 map 里（unresolved），
 * 让 validate 能把「配方引用了不存在的角色」报成硬错误，而不是悄悄少一件。
 */
export function resolveCatalogRoles(roles: readonly string[]): CatalogResolution {
  const map = new Map<string, CatalogEntry>();
  for (const role of roles) {
    const entry = resolveCatalogRole(role) ?? {
      role,
      status: 'missing' as const,
      reason: 'unresolved' as const,
      note: '角色未在本表登记',
    };
    map.set(role, entry);
  }
  return map;
}

/** 全部已登记角色名（含缺件），给校验与自检用。 */
export function catalogRoleNames(): string[] {
  return [...Object.keys(ROLE_CATALOG), ...Object.keys(ROLE_MISSING)];
}
