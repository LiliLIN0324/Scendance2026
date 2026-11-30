import { describe, expect, it } from 'vitest';
import { createStarterOutdoorPlan } from './outdoor-project-store';
import { proposeOutdoorStyle } from './outdoor-style-preview';
import type { StyleBundle } from './style-bundles';
import type { PlanFacility } from '../../../../supabase/functions/_shared/site-plan';

const bundle = (swatches: string[]): StyleBundle => ({
  key: 'test-bundle',
  name: '测试色板',
  note: '',
  prompt: '',
  setKey: '',
  swatches,
  colors: {},
});

const facility = (color?: string): PlanFacility => ({
  id: 'a0000000-0000-4000-8000-000000000001',
  templateId: 'booth-2x2',
  name: '展位',
  position: { x: 0, y: 0 },
  rotationDeg: 0,
  size: { width: 2, depth: 2 },
  notes: '',
  ...(color ? { color } : {}),
});

const planWith = (facilities: PlanFacility[]) => {
  const plan = createStarterOutdoorPlan();
  plan.facilities = facilities;
  return plan;
};

describe('proposeOutdoorStyle 配色预览', () => {
  it('成功把主色套到全部设施并归一为小写；原方案不被改写', () => {
    const plan = planWith([facility('#112233'), facility(undefined)]);
    const result = proposeOutdoorStyle(plan, bundle(['#A1B2C3']));
    expect(result.facilities.map(f => f.color)).toEqual(['#a1b2c3', '#a1b2c3']);
    // 不可变：入参方案仍保留原色。
    expect(plan.facilities[0]!.color).toBe('#112233');
  });

  it('色板没有合法 HEX 颜色时抛错，不修改规划', () => {
    const plan = planWith([facility('#112233')]);
    expect(() => proposeOutdoorStyle(plan, bundle(['nope', '#123']))).toThrow(/HEX/);
  });

  it('现有设施已经是这套主色时抛错，不重复改色', () => {
    const plan = planWith([facility('#a1b2c3'), facility('#a1b2c3')]);
    expect(() => proposeOutdoorStyle(plan, bundle(['#A1B2C3']))).toThrow(/已经使用这套主色/);
  });
});
