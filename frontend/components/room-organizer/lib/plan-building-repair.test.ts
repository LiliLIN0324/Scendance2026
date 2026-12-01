import { expect, it } from 'vitest';
import { createStarterOutdoorPlan } from './outdoor-project-store';
import { repairOffVenueBuildings } from './plan-building-repair';

const square = (x: number, y: number, size: number) => [
  { x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size },
];

// 2026-12-02 用户实机：「换了一个地方，建筑分区跟着过来了」——已存盘的项目里留着旧场地的房屋环，
// 载入时只留与当前用地红线有面积交集的，其余整批丢掉。
it('只留与当前红线有交集的建筑：场内与跨线的留，旧场地位移出去的丢', () => {
  const plan = createStarterOutdoorPlan();
  plan.boundary = square(0, 0, 80);
  plan.buildings = [
    { id: 'in', points: square(20, 20, 10) },          // 整栋在场内
    { id: 'cross', points: square(75, 35, 10) },       // 跨红线：半栋在场内
    { id: 'stale', points: square(400, 400, 10) },     // 旧锚点错位留下的
  ];
  const repaired = repairOffVenueBuildings(plan);
  expect(repaired.buildings?.map(building => building.id)).toEqual(['in', 'cross']);
  // 纯函数：原方案不被就地改。
  expect(plan.buildings).toHaveLength(3);
});

it('没有合法红线时不猜：原样返回同一引用', () => {
  const plan = createStarterOutdoorPlan();
  plan.boundary = [];
  plan.buildings = [{ id: 'any', points: square(0, 0, 5) }];
  expect(repairOffVenueBuildings(plan)).toBe(plan);
});

it('一栋都不用丢时返回同一引用（幂等，不触发多一次落盘）', () => {
  const plan = createStarterOutdoorPlan();
  plan.boundary = square(0, 0, 80);
  plan.buildings = [{ id: 'in', points: square(10, 10, 6) }];
  const once = repairOffVenueBuildings(plan);
  expect(once).toBe(plan);
  expect(repairOffVenueBuildings(once)).toBe(once);
});

it('本来就没有建筑足迹：不动', () => {
  const plan = createStarterOutdoorPlan();
  plan.boundary = square(0, 0, 80);
  expect(repairOffVenueBuildings({ ...plan, buildings: undefined })).toEqual({ ...plan, buildings: undefined });
  expect(repairOffVenueBuildings({ ...plan, buildings: [] })).toEqual({ ...plan, buildings: [] });
});
