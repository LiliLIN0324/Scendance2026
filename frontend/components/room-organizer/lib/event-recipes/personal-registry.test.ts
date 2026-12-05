import { afterEach, describe, expect, it } from 'vitest';
import { findZoneRecipeByName, registerPersonalZoneRecipes, setPersonalZoneRecipes, zoneRecipeById } from './registry';
import type { ZoneRecipeDef } from './types';
import { quantityExprValid } from './formulas';
import { isZoneRecipeShape, validateZoneRecipe } from './validate';
import { referenceContext } from './registry';

const personal = (): ZoneRecipeDef => ({ ...JSON.parse(JSON.stringify(zoneRecipeById('zone-rest'))) as ZoneRecipeDef, id: 'personal-pets', label: '宠物休息区', aliases: ['宠物安置'], version: 1 });

afterEach(() => { setPersonalZoneRecipes([]); });

describe('个人配方登记', () => {
  it('登记与实例读取同一配方，较长个人用途不被内置短词抢走', () => {
    const recipe = personal();
    expect(registerPersonalZoneRecipes([recipe]).ok).toBe(true);
    expect(zoneRecipeById(recipe.id)?.label).toBe(recipe.label);
    expect(findZoneRecipeByName('给我加个宠物休息区')?.id).toBe(recipe.id);
    recipe.label = '外部修改';
    expect(zoneRecipeById(recipe.id)?.label).toBe('宠物休息区');
  });

  it('拒绝覆盖内置、模糊别名、未知角色且失败不修改原登记', () => {
    const recipe = personal();
    expect(registerPersonalZoneRecipes([recipe]).ok).toBe(true);
    expect(registerPersonalZoneRecipes([{ ...recipe, id: 'zone-rest' }]).ok).toBe(false);
    expect(registerPersonalZoneRecipes([{ ...recipe, aliases: ['签到'] }]).ok).toBe(false);
    expect(registerPersonalZoneRecipes([{ ...recipe, version: 2, components: [{ role: 'imaginary-material', count: 1, required: true }] }]).ok).toBe(false);
    expect(zoneRecipeById(recipe.id)?.version).toBe(1);
  });

  it('同版本不可换内容，版本升级后不可回退', () => {
    const recipe = personal();
    expect(registerPersonalZoneRecipes([recipe]).ok).toBe(true);
    expect(registerPersonalZoneRecipes([{ ...recipe, note: 'changed' }]).ok).toBe(false);
    expect(registerPersonalZoneRecipes([{ ...recipe, version: 2, note: 'changed' }]).ok).toBe(true);
    expect(registerPersonalZoneRecipes([recipe]).ok).toBe(false);
  });

  it('未知运算、坏子节点、过深或循环公式都安全拒绝，不进入引用遍历', () => {
    const broken = { ...personal(), components: [{ role: 'bin', count: { evil: 'fetch(secret)' }, required: true }] };
    expect(isZoneRecipeShape(broken)).toBe(false);
    expect(() => validateZoneRecipe(broken, referenceContext())).not.toThrow();
    expect(validateZoneRecipe(broken, referenceContext()).some(issue => issue.level === 'error')).toBe(true);
    expect(quantityExprValid({ mul: [2, null] })).toBe(false);
    const cyclic: { mul: unknown[] } = { mul: [] };
    cyclic.mul = [1, cyclic];
    expect(quantityExprValid(cyclic)).toBe(false);
    expect(() => validateZoneRecipe(null, referenceContext())).not.toThrow();
  });
});
