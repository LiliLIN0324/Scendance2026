/**
 * 选址地图的底图切换（标准 / 卫星 / 卫星+注记 / 路况）。
 *
 * 为什么单独成文件：2026-12-05 用户看高德官方示例后要求「卫星图要能看到街道、店铺、交通」。
 * 注记是 `AMap.TileLayer.RoadNet` 这一层，必须叠在 `TileLayer.Satellite` 之上；
 * 之前选址地图只用 `mapStyle: whitesmoke`，从没接过这一层（2026-11-11 用户要求去掉默认卫星切片，
 * 当时去的是「纯卫星、无注记」那版；本次按新指令改为默认「卫星+注记」，标准仍可选）。
 *
 * 这里只管层的挂载/摘除与插件加载，不碰地图实例的创建，方便脱地图单测。
 */

export type AmapBaseMode = 'labels' | 'satellite' | 'traffic' | 'dark' | 'normal';

export type AmapTileLayerKind = 'Satellite' | 'RoadNet' | 'Traffic';

export const AMAP_BASE_MODES: readonly { value: AmapBaseMode; label: string }[] = [
  { value: 'labels', label: '卫星+注记' },
  { value: 'satellite', label: '卫星' },
  { value: 'traffic', label: '路况' },
  { value: 'dark', label: '夜间' },
  { value: 'normal', label: '标准' },
];

/** 底图样式跟着模式走：夜间用高德自己的暗色矢量样式（中文注记、楼块、路名层级都在）。 */
export function styleForMode(mode: AmapBaseMode): string {
  return mode === 'dark' ? 'amap://styles/dark' : 'amap://styles/whitesmoke';
}

/** 每种模式要挂的层，顺序即叠放顺序：卫星在下，注记在上。 */
export function layersForMode(mode: AmapBaseMode): AmapTileLayerKind[] {
  switch (mode) {
    case 'satellite':
      return ['Satellite'];
    case 'labels':
      return ['Satellite', 'RoadNet'];
    case 'traffic':
      return ['Traffic'];
    default:
      return [];
  }
}

export function pluginIdsForMode(mode: AmapBaseMode): string[] {
  return layersForMode(mode).map(kind => `AMap.TileLayer.${kind}`);
}

type AmapLike = {
  plugin?: (ids: string[], cb: () => void) => void;
  TileLayer?: Partial<Record<AmapTileLayerKind, new () => unknown>>;
};

type MapLike = Record<string, unknown>;

type LayerLike = { setMap?: (map: MapLike | null) => void };

/**
 * 把地图切到某个底图模式：先摘掉上一次挂的层，再按需加载插件、挂新层。
 * 返回本次挂上的层，调用方保存起来，下次切换时交回来摘除。
 */
export async function applyAmapBaseMode(options: {
  AMap: AmapLike | undefined;
  map: MapLike | null;
  mode: AmapBaseMode;
  mounted: unknown[];
}): Promise<unknown[]> {
  const { AMap, map, mode, mounted } = options;

  for (const layer of mounted) {
    try {
      (layer as LayerLike)?.setMap?.(null);
    } catch {
      // 摘层失败不该挡住换底图
    }
  }

  const wanted = layersForMode(mode);
  if (!AMap || !map) return [];

  try {
    (map as { setMapStyle?(style: string): void }).setMapStyle?.(styleForMode(mode));
  } catch {
    // 样式切不过来也能继续挂层
  }

  if (wanted.length === 0) return [];

  const ids = pluginIdsForMode(mode);
  if (typeof AMap.plugin === 'function') {
    await new Promise<void>(resolve => {
      try {
        AMap.plugin!(ids, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  const next: unknown[] = [];
  for (const kind of wanted) {
    const Ctor = AMap.TileLayer?.[kind];
    if (!Ctor) continue;
    try {
      const layer = new Ctor() as LayerLike;
      layer.setMap?.(map);
      next.push(layer);
    } catch {
      // 某一层不可用不影响其它层
    }
  }
  return next;
}
