import { describe, expect, it } from "vitest";
import { designCompareBaseline, generatedObjects } from "./outdoor-design-baseline";
import type { PlanFacility, PlanZone, SitePlanData } from "../../../../supabase/functions/_shared/site-plan";

const boundary = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];

const zone = (id: string, name: string): PlanZone => ({
  id, name, semantic: "audience", purpose: "audience", environment: "outdoor",
  polygon: [{ x: 2, y: 2 }, { x: 20, y: 2 }, { x: 20, y: 20 }, { x: 2, y: 20 }], notes: "",
});

const facility = (id: string, x: number, extra: Partial<PlanFacility> = {}): PlanFacility => ({
  id, templateId: "oneplan:chair", name: `椅 ${id}`, zoneId: "z1",
  position: { x, y: 5 }, rotationDeg: 0, size: { width: 0.5, depth: 0.55 }, notes: "",
  allocationKey: `wedding:z1:ceremony-chair:${id}`, ...extra,
});

const basePlan = (): SitePlanData => ({
  schemaVersion: 1,
  boundary,
  zones: [],
  facilities: [],
  routes: [],
  nodes: [],
  workers: [],
  annotations: [],
  measurements: [],
});

describe("生成归属（按 id 比对，不按名字猜）", () => {
  it("只有这一轮新建的对象算生成物，原有的不算", () => {
    const before = basePlan();
    before.zones = [zone("z-user", "用户区")];
    before.facilities = [facility("f-user", 1)];
    const after: SitePlanData = {
      ...before,
      zones: [...before.zones, zone("z1", "仪式观礼区")],
      facilities: [...before.facilities, facility("f1", 5)],
    };
    const generated = generatedObjects(before, after);
    expect(generated.zoneIds).toEqual(["z1"]);
    expect(generated.facilityIds).toEqual(["f1"]);
    // 生成物快照只含新建物：用户原有物件不在其中。
    expect(generated.facilities.map((item) => item.id)).toEqual(["f1"]);
  });

  it("删掉又加回同名对象不算生成物（id 变了就是新对象，但原对象仍在基线里）", () => {
    const before = basePlan();
    before.facilities = [facility("f1", 5)];
    const after: SitePlanData = { ...before, facilities: [facility("f1", 5), facility("f2", 7)] };
    const generated = generatedObjects(before, after);
    expect(generated.facilityIds).toEqual(["f2"]);
  });
});

describe("比较基线（当前画布 − 仍原样的生成物）", () => {
  it("没被动过的生成物从基线摘掉，让规划器按同一场地重排", () => {
    const before = basePlan();
    const after: SitePlanData = { ...before, zones: [zone("z1", "仪式观礼区")], facilities: [facility("f1", 5)] };
    const generated = generatedObjects(before, after);
    const result = designCompareBaseline(after, generated);
    expect(result.baseline.zones).toHaveLength(0);
    expect(result.baseline.facilities).toHaveLength(0);
    expect(result.takenOverZoneIds).toEqual([]);
  });

  it("用户在手改后加的物件留在基线里，不被候选删掉", () => {
    const before = basePlan();
    const after: SitePlanData = { ...before, zones: [zone("z1", "仪式观礼区")], facilities: [facility("f1", 5)] };
    const generated = generatedObjects(before, after);
    const current: SitePlanData = { ...after, facilities: [...after.facilities, facility("f-manual", 25)] };
    const result = designCompareBaseline(current, generated);
    expect(result.baseline.facilities.map((item) => item.id)).toEqual(["f-manual"]);
  });

  it("生成物被挪过：那一区算用户接管，整区留在基线里", () => {
    const before = basePlan();
    const after: SitePlanData = { ...before, zones: [zone("z1", "仪式观礼区")], facilities: [facility("f1", 5)] };
    const generated = generatedObjects(before, after);
    const current: SitePlanData = {
      ...after,
      facilities: [facility("f1", 9)],
    };
    const result = designCompareBaseline(current, generated);
    expect(result.takenOverZoneIds).toEqual(["z1"]);
    expect(result.baseline.zones.map((item) => item.id)).toEqual(["z1"]);
    expect(result.baseline.facilities.map((item) => item.id)).toEqual(["f1"]);
    // 挪过的位置要原样保留，不能被生成时的位置盖回去。
    expect(result.baseline.facilities[0]!.position.x).toBe(9);
  });

  it("生成物被锁定也算接管：锁住的件留在基线里", () => {
    const before = basePlan();
    const after: SitePlanData = { ...before, zones: [zone("z1", "仪式观礼区")], facilities: [facility("f1", 5)] };
    const generated = generatedObjects(before, after);
    const current: SitePlanData = { ...after, facilities: [facility("f1", 5, { locked: true })] };
    const result = designCompareBaseline(current, generated);
    expect(result.takenOverZoneIds).toEqual(["z1"]);
    expect(result.baseline.facilities).toHaveLength(1);
  });

  it("用户删掉一件生成物：那一区整区接管，删除被记下来", () => {
    const before = basePlan();
    const after: SitePlanData = {
      ...before,
      zones: [zone("z1", "仪式观礼区")],
      facilities: [facility("f1", 5), facility("f2", 7)],
    };
    const generated = generatedObjects(before, after);
    const current: SitePlanData = { ...after, facilities: [facility("f1", 5)] };
    const result = designCompareBaseline(current, generated);
    expect(result.deletedGeneratedIds).toEqual(["f2"]);
    expect(result.takenOverZoneIds).toEqual(["z1"]);
    expect(result.baseline.zones.map((item) => item.id)).toEqual(["z1"]);
  });

  it("生成区的边界被拖过：整区留下，不被规划器重划", () => {
    const before = basePlan();
    const after: SitePlanData = { ...before, zones: [zone("z1", "仪式观礼区")], facilities: [facility("f1", 5)] };
    const generated = generatedObjects(before, after);
    const dragged: PlanZone = { ...after.zones[0]!, polygon: [{ x: 3, y: 3 }, { x: 25, y: 3 }, { x: 25, y: 22 }, { x: 3, y: 22 }] };
    const current: SitePlanData = { ...after, zones: [dragged] };
    const result = designCompareBaseline(current, generated);
    expect(result.takenOverZoneIds).toEqual(["z1"]);
    expect(result.baseline.zones[0]!.polygon[1]!.x).toBe(25);
  });

  it("生成的道路：没动过的摘掉，手改过的留下", () => {
    const before = basePlan();
    const after: SitePlanData = {
      ...before,
      routes: [{ id: "r1", kind: "pedestrian", name: "婚礼·宾客主通道", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], oneWay: false, notes: "" }],
    };
    const generated = generatedObjects(before, after);
    expect(designCompareBaseline(after, generated).baseline.routes).toHaveLength(0);
    const edited: SitePlanData = {
      ...after,
      routes: [{ ...after.routes[0]!, points: [{ x: 0, y: 0 }, { x: 12, y: 0 }] }],
    };
    expect(designCompareBaseline(edited, generated).baseline.routes).toHaveLength(1);
  });

  it("用户自己画的路线不是生成物，永远留在基线里", () => {
    // 生成之前就在画布上的路线：前后两份方案都有它 → 不属这一轮 → 基线里原样保留。
    const userRoute = { id: "r-user", kind: "vehicle" as const, name: "场地道路 · 主路", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], oneWay: false, notes: "" };
    const before: SitePlanData = { ...basePlan(), routes: [userRoute] };
    const after: SitePlanData = {
      ...before,
      routes: [...before.routes, { id: "r-gen", kind: "pedestrian", name: "婚礼·宾客主通道", points: [{ x: 0, y: 1 }, { x: 10, y: 1 }], oneWay: false, notes: "" }],
    };
    const generated = generatedObjects(before, after);
    expect(generated.routeIds).toEqual(["r-gen"]);
    const result = designCompareBaseline(after, generated);
    expect(result.baseline.routes.map((route) => route.id)).toEqual(["r-user"]);
  });
});
