import { describe, expect, it } from 'vitest';
import { ZONE_RECIPES, loadRecipeCatalog } from './event-recipes/registry';
import { layoutThumbPlan, recipeLayoutThumbPlan } from './recipe-purpose-layout';

const facility = (x: number, y: number, width: number, depth: number, rotationDeg = 0) => ({
  position: { x, y },
  rotationDeg,
  size: { width, depth },
});

describe('真实排布缩略图', () => {
  it('按米制外廓等比缩到 64×48，留边且居中：10×8 m 分区按短边铺满内框', () => {
    const plan = layoutThumbPlan({ width: 10, depth: 8, facilities: [facility(5, 4, 2, 2)] });
    expect(plan.zone).toEqual({ x: 7, y: 4, w: 50, h: 40 });
    expect(plan.parts).toHaveLength(1);
    const [part] = plan.parts;
    expect(part!.x + part!.w / 2).toBeCloseTo(32);
    expect(part!.y + part!.h / 2).toBeCloseTo(24);
    expect(part!.w).toBeCloseTo(10);
    expect(part!.h).toBeCloseTo(10);
  });

  it('大件压深、小件变浅；旋转角度归一到 0–360', () => {
    const plan = layoutThumbPlan({
      width: 20,
      depth: 20,
      facilities: [facility(5, 5, 3, 3, -90), facility(15, 15, 0.5, 0.5, 450)],
    });
    expect(plan.parts[0]).toMatchObject({ tone: 'strong', rotate: 270 });
    expect(plan.parts[1]).toMatchObject({ tone: 'soft', rotate: 90 });
  });

  it('退化尺寸不产生负宽高或 NaN；空排布只留分区框', () => {
    const plan = layoutThumbPlan({
      width: 0,
      depth: Number.NaN,
      facilities: [facility(0, 0, 0, 2), facility(0, 0, 1, -1)],
    });
    expect(plan.parts).toHaveLength(0);
    expect(plan.zone).toEqual({ x: 12, y: 4, w: 40, h: 40 });
    for (const part of plan.parts) {
      expect(Number.isFinite(part.x + part.y + part.w + part.h)).toBe(true);
    }
  });

  it('目录就绪时用 fillZone 的真实示例布置出图，不是示意排型', async () => {
    const catalog = await loadRecipeCatalog();
    expect(catalog.size).toBeGreaterThan(0);
    const booths = recipeLayoutThumbPlan(ZONE_RECIPES.get('zone-booths')!, catalog);
    expect(booths.pattern).toBe('layout');
    expect(booths.zone).toBeTruthy();
    expect(booths.parts.length).toBeGreaterThan(5);
    const dining = recipeLayoutThumbPlan(ZONE_RECIPES.get('zone-dining')!, catalog);
    expect(dining.parts.length).toBeGreaterThan(3);
  }, 30000);
});
