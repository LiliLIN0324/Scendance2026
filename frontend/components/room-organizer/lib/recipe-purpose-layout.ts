import { recipeThumbnail } from './event-recipes/thumbnail';
import type { CatalogResolution, ZoneRecipeDef } from './event-recipes/types';
import type { RecipeThumbPart, RecipeThumbPlan } from './recipe-purpose-thumbnail';

/**
 * 真实排布缩略图：复用 `event-recipes/thumbnail.ts` 用 `fillZone` 算出的一版示例布置，
 * 把设施外廓按真实米制缩到 64×48 的俯视小图里。
 *
 * 为什么两套图并存：真实排布要先加载物料目录、再逐配方试排（本机 52 个配方约 0.1 s），
 * 所以浮层先用示意小图立刻出图，目录算完后再原地换成真实排布；两套图都只帮人认用途，
 * 不写方案、不代表用户场地的实际尺寸。
 */

export interface LayoutThumbFacility {
  position: { x: number; y: number };
  rotationDeg: number;
  size: { width: number; depth: number };
}

export interface LayoutThumbSource {
  width: number;
  depth: number;
  facilities: readonly LayoutThumbFacility[];
}

const PADDING = 4;
const VIEW_WIDTH = 64;
const VIEW_HEIGHT = 48;

function normalRotation(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return ((value % 360) + 360) % 360;
}

export function layoutThumbPlan(source: LayoutThumbSource): RecipeThumbPlan {
  const width = Number.isFinite(source.width) && source.width > 0 ? source.width : 1;
  const depth = Number.isFinite(source.depth) && source.depth > 0 ? source.depth : 1;
  const scale = Math.min(
    (VIEW_WIDTH - PADDING * 2) / width,
    (VIEW_HEIGHT - PADDING * 2) / depth,
  );
  const zoneWidth = width * scale;
  const zoneDepth = depth * scale;
  const originX = (VIEW_WIDTH - zoneWidth) / 2;
  const originY = (VIEW_HEIGHT - zoneDepth) / 2;
  const parts: RecipeThumbPart[] = [];
  for (const facility of source.facilities) {
    const w = facility.size.width * scale;
    const h = facility.size.depth * scale;
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) continue;
    parts.push({
      x: originX + facility.position.x * scale - w / 2,
      y: originY + facility.position.y * scale - h / 2,
      w: Math.max(0.9, w),
      h: Math.max(0.9, h),
      shape: 'rect',
      // 大件（桌 / 展位 / 舞台）压深一点，小件（椅 / 桶 / 牌）轻一点，密排时不糊成一坨。
      tone: facility.size.width * facility.size.depth >= 1.2 ? 'strong' : 'soft',
      rotate: normalRotation(facility.rotationDeg),
    });
  }
  return {
    pattern: 'layout',
    parts,
    zone: { x: originX, y: originY, w: zoneWidth, h: zoneDepth },
  };
}

/** 目录已就绪时的一条捷径；失败由调用方回落示意小图，不让小图阻断控件。 */
export function recipeLayoutThumbPlan(recipe: ZoneRecipeDef, catalog: CatalogResolution): RecipeThumbPlan {
  return layoutThumbPlan(recipeThumbnail(recipe, catalog));
}
