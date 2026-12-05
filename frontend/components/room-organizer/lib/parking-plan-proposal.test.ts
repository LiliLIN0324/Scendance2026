import { describe, expect, it } from "vitest";
import { planRouteSchema, planVehicleSchema, type PlanVehicle } from "../../../../supabase/functions/_shared/site-plan";
import { autoParkingLayout, type AutoParkingResult } from "./parking-auto-layout";
import { PARKING_MAX_ROUTES, PARKING_MAX_VEHICLES, parkingPlanProposal } from "./parking-plan-proposal";

const area = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];

const source: PlanVehicle = {
  id: "11111111-1111-4111-8111-111111111111",
  type: "daily",
  count: 1,
  position: { x: 5, y: 5 },
  rotationDeg: 0,
  notes: "",
};

const layoutFor = (angleDeg = 90, setbackM = 0, entrance: { x: number; y: number } | null = null): AutoParkingResult =>
  autoParkingLayout({ area, stall: { widthM: 2.5, depthM: 5 }, aisleM: 6, angleDeg, setbackM, entrance });

const baseInput = (layout: AutoParkingResult) => ({
  layout,
  source,
  existingVehicleCount: 1,
  existingRouteCount: 0,
});

describe("停车落盘候选（车辆 + 道路一笔）", () => {
  it("车道与出入口接入车道都进正式方案，写成实体道路", () => {
    const layout = layoutFor(90, 0, { x: 0, y: 15 });
    const result = parkingPlanProposal(baseInput(layout));
    expect(result.ok).toBe(true);
    expect(result.vehicles.length).toBe(layout.stalls.length);
    expect(result.routes.length).toBe(layout.aisles.length + (layout.driveway ? 1 : 0));
    for (const route of result.routes) {
      expect(route.purpose).toBe("road");
      expect(route.kind).toBe("vehicle");
      expect(route.carrier).toBe("vehicle");
      expect(planRouteSchema.safeParse(route).success).toBe(true);
    }
    // 宽度与预览一致。
    layout.aisles.forEach((aisle, index) => {
      expect(result.routes[index]!.widthM).toBe(aisle.widthM);
    });
    const driveway = result.routes.find((route) => route.name === "停车场出入口连接");
    expect(driveway?.widthM).toBe(layout.driveway?.widthM);
  });

  it("车位不写 routeIds：停车位不该因为有归属就开始沿路行进", () => {
    const result = parkingPlanProposal(baseInput(layoutFor(90, 0, { x: 0, y: 15 })));
    expect(result.vehicles.length).toBeGreaterThan(0);
    for (const vehicle of result.vehicles) {
      expect(vehicle.routeIds).toBeUndefined();
      expect(planVehicleSchema.safeParse(vehicle).success).toBe(true);
    }
  });

  it("没有出入口依据就不造接入车道", () => {
    const result = parkingPlanProposal(baseInput(layoutFor(90)));
    expect(result.routes.some((route) => route.name === "停车场出入口连接")).toBe(false);
    expect(result.ok).toBe(true);
  });

  it("同一版重复应用得到同一条道路 id（幂等，不叠加）", () => {
    const layout = layoutFor(90, 0, { x: 0, y: 15 });
    const first = parkingPlanProposal(baseInput(layout));
    const second = parkingPlanProposal(baseInput(layout));
    expect(second.routeIds).toEqual(first.routeIds);
    expect(second.vehicles.map((vehicle) => vehicle.id)).toEqual(first.vehicles.map((vehicle) => vehicle.id));
  });

  it("同一台车改角度：道路 id 不变（换掉那一版，不叠加第二条路）", () => {
    const ninety = parkingPlanProposal(baseInput(layoutFor(90)));
    const sixty = parkingPlanProposal(baseInput(layoutFor(60)));
    expect(sixty.routeIds).toEqual(ninety.routeIds);
    // 几何确实变了：车道宽度与车位朝向跟着参数走。
    expect(sixty.routes[0]!.widthM).toBe(6);
    expect(sixty.vehicles[0]!.rotationDeg).not.toBe(ninety.vehicles[0]!.rotationDeg);
  });

  it("换一台来源车：道路 id 跟着换（两组的路不混用）", () => {
    const ninety = parkingPlanProposal(baseInput(layoutFor(90)));
    const other = parkingPlanProposal({
      ...baseInput(layoutFor(90)),
      source: { ...source, id: "22222222-2222-4222-8222-222222222222" },
    });
    expect(other.routeIds).not.toEqual(ninety.routeIds);
  });

  it("超过车辆上限：整笔不落盘，并说清真实差额", () => {
    const layout = layoutFor(90);
    const result = parkingPlanProposal({
      ...baseInput(layout),
      existingVehicleCount: PARKING_MAX_VEHICLES,
    });
    expect(result.ok).toBe(false);
    expect(result.gaps.join("")).toContain(String(PARKING_MAX_VEHICLES));
  });

  it("超过道路上限：整笔不落盘", () => {
    const layout = layoutFor(90, 0, { x: 0, y: 15 });
    const result = parkingPlanProposal({
      ...baseInput(layout),
      existingRouteCount: PARKING_MAX_ROUTES,
    });
    expect(result.ok).toBe(false);
    expect(result.gaps.join("")).toContain(String(PARKING_MAX_ROUTES));
  });

  it("一个车位都排不下：如实失败，不返回半成品", () => {
    const empty = layoutFor(90);
    const tiny = parkingPlanProposal({ ...baseInput(empty), layout: { ...empty, stalls: [] } });
    expect(tiny.ok).toBe(false);
    expect(tiny.vehicles).toHaveLength(0);
    expect(tiny.routes).toHaveLength(0);
    expect(tiny.gaps.join("")).toContain("排不下");
  });
});
