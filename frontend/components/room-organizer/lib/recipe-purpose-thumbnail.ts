import type { ZoneRecipeDef } from './event-recipes/types';

/**
 * 2026-12-06 用户拍板（分区铺地材质优化对话）：用途不再用下拉框选，
 * 改成三列「对应布置的俯视小图 + 用途名称」的贴边浮层。
 *
 * 这里只算几何：从配方自己的 shape / unit / layout 推出 64×48 的俯视示意，
 * 不渲染、不读 DOM，也不声称是真实排布结果——小图只帮人认用途，真实几何仍由引擎算。
 * 同一份配方永远得到同一张小图（人群点的伪随机按 id 播种），否则同一格会在重渲染时跳变。
 */

export type RecipeThumbPattern =
  | 'booths'
  | 'rounds'
  | 'seats'
  | 'class'
  | 'counter'
  | 'stage'
  | 'crowd'
  | 'clear'
  | 'water'
  | 'passage'
  | 'grid'
  | 'blocks'
  /** 真实排布（`fillZone` 示例）而非示意排型。 */
  | 'layout';

export interface RecipeThumbPart {
  x: number;
  y: number;
  w: number;
  h: number;
  shape: 'rect' | 'round' | 'line';
  tone: 'strong' | 'soft' | 'accent';
  /** 只对 line 生效：绕自身中心旋转的角度（示意用斜线 / 箭头）。 */
  rotate?: number;
}

export interface RecipeThumbPlan {
  pattern: RecipeThumbPattern;
  parts: RecipeThumbPart[];
  /** 真实排布时按米制外廓画出的分区框；示意小图省略 = 铺满 64×48。 */
  zone?: { x: number; y: number; w: number; h: number };
}

export const RECIPE_THUMB_VIEWBOX = { width: 64, height: 48 } as const;

const rect = (x: number, y: number, w: number, h: number, tone: RecipeThumbPart['tone'] = 'strong'): RecipeThumbPart => ({
  x, y, w, h, shape: 'rect', tone,
});
const line = (x: number, y: number, w: number, tone: RecipeThumbPart['tone'] = 'soft', rotate?: number): RecipeThumbPart => ({
  x, y, w, h: 1.2, shape: 'line', tone, ...(rotate === undefined ? {} : { rotate }),
});
const round = (x: number, y: number, d: number, tone: RecipeThumbPart['tone'] = 'strong'): RecipeThumbPart => ({
  x, y, w: d, h: d, shape: 'round', tone,
});

/** 32-bit LCG（Numerical Recipes 参数）：同 id 同序列，页面重渲染不会让小图闪。 */
function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    h = Math.imul(h ^ seed.charCodeAt(index), 16777619) >>> 0;
  }
  let state = h || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function recipeThumbPattern(
  recipe: Pick<ZoneRecipeDef, 'shape' | 'semantic' | 'unit'>,
): RecipeThumbPattern {
  const composition = recipe.unit?.composition ?? '';
  if (recipe.shape === 'activity-surface') return 'crowd';
  if (recipe.shape === 'site-dependent') return 'water';
  if (recipe.shape === 'passage') return 'passage';
  if (recipe.shape === 'keep-clear') return 'clear';
  if (recipe.semantic === 'stage' || composition.includes('stage') || composition.includes('screen')) return 'stage';
  if (recipe.unit?.rows === 'back-to-back') return 'booths';
  if (composition.includes('dining')) return 'rounds';
  if (composition.includes('class-seat') || composition.includes('chair') || composition.startsWith('seat')) return 'seats';
  if (composition.includes('class')) return 'class';
  if (composition.includes('seat')) return 'seats';
  if (/checkin|check-in|ticket|security|toilet|window|gate/.test(composition)) return 'counter';
  if (recipe.unit) return 'grid';
  return 'blocks';
}

export function recipeThumbPlan(
  recipe: Pick<ZoneRecipeDef, 'id' | 'shape' | 'semantic' | 'unit'>,
): RecipeThumbPlan {
  const pattern = recipeThumbPattern(recipe);
  switch (pattern) {
    case 'booths': {
      const parts: RecipeThumbPart[] = [];
      for (let column = 0; column < 4; column += 1) {
        parts.push(rect(8 + column * 13, 12, 9, 8));
        parts.push(rect(8 + column * 13, 26, 9, 8));
      }
      // 背靠背两排之间的缝：这条线是摊位排法的识别点。
      parts.push(line(8, 23.4, 47));
      return { pattern, parts };
    }
    case 'rounds': {
      const parts: RecipeThumbPart[] = [rect(26, 22, 0.9, 0.9, 'soft')];
      for (const y of [10, 27]) for (const x of [11, 27, 43]) parts.push(round(x, y, 9));
      return { pattern, parts };
    }
    case 'seats': {
      const parts: RecipeThumbPart[] = [];
      for (let row = 0; row < 3; row += 1) for (let column = 0; column < 7; column += 1) {
        parts.push(rect(8 + column * 7.3, 10 + row * 9.4, 5.2, 4.4, 'strong'));
      }
      parts.push(line(6, 39.4, 52, 'accent'));
      return { pattern, parts };
    }
    case 'class': {
      const parts: RecipeThumbPart[] = [rect(30, 9, 1.4, 30, 'accent')];
      for (let row = 0; row < 2; row += 1) for (let column = 0; column < 3; column += 1) {
        parts.push(rect(6 + column * 17, 12 + row * 14, 11, 7));
      }
      return { pattern, parts };
    }
    case 'counter': {
      const parts: RecipeThumbPart[] = [];
      for (let column = 0; column < 5; column += 1) parts.push(rect(8 + column * 10.4, 12, 5, 13));
      parts.push(line(8, 30, 44, 'accent'));
      return { pattern, parts };
    }
    case 'stage': {
      return {
        pattern,
        parts: [
          rect(12, 6, 40, 9),
          round(8, 19, 5, 'soft'),
          round(51, 19, 5, 'soft'),
          line(18, 33, 28, 'accent'),
          line(18, 38, 20, 'soft'),
        ],
      };
    }
    case 'crowd': {
      const parts: RecipeThumbPart[] = [];
      const random = seededRandom(recipe.id);
      for (let index = 0; index < 30; index += 1) {
        parts.push(round(7 + random() * 48, 8 + random() * 30, 2.6, index % 4 === 0 ? 'accent' : 'strong'));
      }
      return { pattern, parts };
    }
    case 'clear': {
      const parts: RecipeThumbPart[] = [
        line(6, 8, 52, 'soft'), line(6, 38, 52, 'soft'),
        line(6, 8, 1.4, 'soft'), line(58, 8, 1.4, 'soft'),
      ];
      for (let index = 0; index < 4; index += 1) {
        parts.push(line(10 + index * 12, 18 + index * 4, 12, 'soft', -28));
      }
      return { pattern, parts };
    }
    case 'water': {
      return {
        pattern,
        parts: [
          line(8, 14, 46, 'strong'), line(12, 24, 40, 'strong'), line(7, 34, 44, 'strong'),
          line(16, 19, 26, 'accent'), line(22, 29, 20, 'accent'),
        ],
      };
    }
    case 'passage': {
      return {
        pattern,
        parts: [
          line(7, 12, 50, 'soft'), line(7, 36, 50, 'soft'),
          line(22, 19, 18, 'accent', 25), line(22, 26, 18, 'accent', -25),
        ],
      };
    }
    case 'grid': {
      const parts: RecipeThumbPart[] = [];
      for (let row = 0; row < 2; row += 1) for (let column = 0; column < 3; column += 1) {
        parts.push(rect(7 + column * 17, 13 + row * 13, 12, 9));
      }
      return { pattern, parts };
    }
    case 'blocks':
    default:
      return {
        pattern: 'blocks',
        parts: [rect(9, 12, 16, 12), rect(38, 10, 15, 10, 'soft'), rect(12, 29, 12, 9, 'soft'), round(38, 28, 10, 'accent')],
      };
  }
}
