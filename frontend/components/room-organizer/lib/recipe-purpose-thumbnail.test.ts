import { describe, expect, it } from 'vitest';
import { ZONE_RECIPES } from './event-recipes/zone-recipes';
import { RECIPE_THUMB_VIEWBOX, recipeThumbPattern, recipeThumbPlan } from './recipe-purpose-thumbnail';

const recipe = (id: string) => {
  const found = ZONE_RECIPES.get(id);
  if (!found) throw new Error(`内置配方缺少 ${id}`);
  return found;
};

describe('用途俯视小图', () => {
  it('每个内置配方都有确定的小图：同配方两次结果一致，几何落在可视范围内', () => {
    for (const item of ZONE_RECIPES.values()) {
      const first = recipeThumbPlan(item);
      expect(recipeThumbPlan(item)).toEqual(first);
      expect(first.parts.length).toBeGreaterThan(0);
      for (const part of first.parts) {
        expect(part.w).toBeGreaterThan(0);
        expect(part.h).toBeGreaterThan(0);
        expect(part.x).toBeGreaterThanOrEqual(0);
        expect(part.y).toBeGreaterThanOrEqual(0);
        expect(part.x + part.w).toBeLessThanOrEqual(RECIPE_THUMB_VIEWBOX.width);
        expect(part.y + part.h).toBeLessThanOrEqual(RECIPE_THUMB_VIEWBOX.height);
      }
    }
  });

  it('用途不同，小图排型不同：摊位背靠背、圆桌、坐席、舞台、留空、水域、通道各自可辨', () => {
    const expected: Record<string, string> = {
      'zone-booths': 'booths',
      'zone-dining': 'rounds',
      'zone-seated': 'seats',
      'zone-stage': 'stage',
      'zone-keepclear': 'clear',
      'zone-water': 'water',
      'zone-queue': 'passage',
      'zone-standing': 'crowd',
      'zone-checkin': 'counter',
      'zone-demo': 'blocks',
    };
    for (const [id, pattern] of Object.entries(expected)) {
      expect([id, recipeThumbPattern(recipe(id))]).toEqual([id, pattern]);
    }
    // 座位是小方块、圆桌是圆：两者不能画成同一张图。
    const seats = recipeThumbPlan(recipe('zone-seated'));
    const rounds = recipeThumbPlan(recipe('zone-dining'));
    expect(seats.parts.some(part => part.shape === 'round')).toBe(false);
    expect(rounds.parts.some(part => part.shape === 'round')).toBe(true);
    // 背靠背摊位有一条中间接缝线，识别点不能丢。
    expect(recipeThumbPlan(recipe('zone-booths')).parts.some(part => part.shape === 'line')).toBe(true);
  });

  it('人群点按配方 id 播种：同 id 稳定，不同 id 分布不同', () => {
    const standing = recipeThumbPlan(recipe('zone-standing'));
    const assembly = recipeThumbPlan(recipe('zone-assembly'));
    expect(recipeThumbPlan(recipe('zone-standing'))).toEqual(standing);
    expect(standing.parts.map(part => part.x)).not.toEqual(assembly.parts.map(part => part.x));
  });
});
