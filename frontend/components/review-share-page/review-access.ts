/**
 * 发给客户评审时定下的权限。
 *
 * 三枚开关默认都开。关掉「可切换图层 / 可切换底图」时，评审页锁在发出时的
 * 图层和底图上。关掉「可落钉意见」与链接上的 `?view=1` 一样，只能看。
 * 权限跟短链载荷走，不改方案哈希，长短链仍对齐同一组钉。
 */

/**
 * 评审页可切换的四档，与工作台左下快捷条同一套：地图 / 卫星 / 深色 / 纸面。
 * 图源 id 见 REVIEW_QUICK_SOURCE。已发出的链接里单色档曾经写成 `light`
 * （Carto 浅色）；那个值仍能读，但不再作为新的选项。
 */
export const REVIEW_BASEMAPS = ['map', 'satellite', 'dark', 'paper'] as const;
export type ReviewBasemap = (typeof REVIEW_BASEMAPS)[number];
/** 含旧链接里的 `light`。新链接只写 REVIEW_BASEMAPS。 */
export type ReviewBasemapStyle = ReviewBasemap | 'light';

export interface ReviewPermissions {
  pins: boolean;
  levels: boolean;
  basemap: boolean;
}

export interface ReviewAccess extends ReviewPermissions {
  /** 发出时正在看的图层。不可切换时评审页停在这一层。 */
  levelId: string | null;
  basemapStyle: ReviewBasemapStyle;
}

export const DEFAULT_REVIEW_ACCESS: ReviewAccess = {
  pins: true,
  levels: true,
  basemap: true,
  levelId: null,
  basemapStyle: 'map',
};

export const REVIEW_BASEMAP_LABEL: Record<ReviewBasemapStyle, string> = {
  map: '地图',
  satellite: '卫星',
  dark: '深色',
  /** 旧链接。快捷条与新评审页不再提供这一档。 */
  light: '浅色',
  paper: '纸面',
};

/**
 * 工作台快捷条点下去的图源。评审页同一档走同一张瓦片：
 * 卫星是高德卫星（不是 Esri）；深色是 Carto 深色（不是浅色）。
 * 境外仍由 sourceForLocation 换全球源，这里不另写一套。
 */
export const REVIEW_QUICK_SOURCE = {
  map: 'amap-streets',
  satellite: 'amap-satellite',
  dark: 'carto-dark',
} as const;

/** 旧链接 `basemapStyle=light` 铺的图。新分享不再写入这个值。 */
export const REVIEW_LEGACY_LIGHT_SOURCE = 'carto-light' as const;

export function parseReviewAccess(value: unknown): ReviewAccess {
  if (!value || typeof value !== 'object') return { ...DEFAULT_REVIEW_ACCESS };
  const record = value as Record<string, unknown>;
  const raw = record.basemapStyle;
  const style: ReviewBasemapStyle = raw === 'light'
    ? 'light'
    : (REVIEW_BASEMAPS.find(item => item === raw) ?? 'map');
  const levelId = typeof record.levelId === 'string' && record.levelId.trim().length > 0 && record.levelId.length <= 80
    ? record.levelId
    : null;
  return {
    pins: record.pins !== false,
    levels: record.levels !== false,
    basemap: record.basemap !== false,
    levelId,
    basemapStyle: style,
  };
}

/** 工作台当前地面：纸面优先，其余按图源归到评审页的档。快捷条「深色」记成 dark，不再掉进地图档。 */
export function reviewBasemapFromGround(mode: string | null | undefined, source: string | null | undefined): ReviewBasemapStyle {
  if (mode === 'paper') return 'paper';
  if (source === 'amap-satellite' || source === 'esri-satellite' || source === 'img') return 'satellite';
  if (source === 'carto-dark') return 'dark';
  if (source === 'carto-light') return 'light';
  return 'map';
}

export function reviewLinkFailureCopy(reason: string): string {
  switch (reason) {
    case 'signed-out':
      return '登录后才能生成短评审链接。这次没有改发一条很长的链接。';
    case 'disabled':
      return '评审短链服务还没接上。这次没有生成链接。';
    case 'network':
      return '评审短链暂时连不上。这次没有生成链接，请稍后再试。';
    case 'too-large':
      return '这份方案太大，短链放不下。这次没有生成链接。';
    default:
      return '评审短链没有被收下。这次没有生成链接。';
  }
}

export function reviewLinkRevokeFailureCopy(reason: string): string {
  switch (reason) {
    case 'signed-out':
      return '登录后才能作废评审链接。';
    case 'disabled':
      return '评审短链服务还没接上，暂时没法作废。';
    case 'network':
      return '评审短链暂时连不上，稍后再试。';
    default:
      return '这条评审链接没有被作废，请稍后再试。';
  }
}
