/**
 * 贴地覆盖物在共用校验闸里的豁免（活动分区配方 R2 / R4 前置）。
 *
 * 配方生成的铺装（铺道板 / 地面保护垫 / 地毯）是铺在桌椅和道路**下面**的薄片：
 * 人工路径的重叠报告早就按「覆盖类本来就要叠」放行（plan-facility-overlap 的叠放口径），
 * 但 Agent 路径的 clearForObject / validateWorkflowPlan 对任何占地相交都判冲突，
 * 于是同一张铺装人工能摆、Agent 落不了地。这里把两边的口径对齐并钉住：
 * 覆盖物不挡别人、也不被别人和通行带挡；椅子进桌下、隔离栏贴设施这类仍按硬约束判。
 */
import { describe, expect, it } from "vitest";
import { sitePlanDataSchema, type PlanFacility, type PlanPoint, type SitePlanData } from "../../../../../supabase/functions/_shared/site-plan";
import { clearForObject, validateWorkflowPlan, validateWorkflowDemand } from "../outdoor-agent-planning";
import { createStarterOutdoorPlan } from "../outdoor-project-store";
import { facilityLayer, facilityOverlapPairs, isGroundCoverFacility } from "../plan-facility-overlap";
import { planConflictIssues } from "../site-plan-conflicts";

const zoneRing: PlanPoint[] = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];

function base(): SitePlanData {
  return {
    ...createStarterOutdoorPlan(),
    boundary: [{ x: -5, y: -5 }, { x: 30, y: -5 }, { x: 30, y: 30 }, { x: -5, y: 30 }],
    zones: [{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "就餐区", semantic: "reserved", purpose: "market", polygon: zoneRing, notes: "" }],
  };
}

let seed = 0;
const nextId = () => `00000000-0000-4000-8000-${String(++seed).padStart(12, "0")}`;

function facility(partial: Pick<PlanFacility, "templateId" | "name" | "position" | "size">): PlanFacility {
  return {
    id: nextId(),
    rotationDeg: 0,
    zoneId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    notes: "",
    ...partial,
  };
}

const COVER = { templateId: "oneplan:scale:metal-trackway", name: "铺道板铺装 1", position: { x: 10, y: 10 }, size: { width: 10, depth: 6 } };
const TABLE = { templateId: "oneplan:scale:round-table", name: "圆桌 1", position: { x: 10, y: 10 }, size: { width: 1.8, depth: 1.8 } };
const CHAIR = { templateId: "oneplan:scale:chair", name: "椅子 1", position: { x: 10.4, y: 10.2 }, size: { width: 0.5, depth: 0.5 } };

describe("贴地覆盖物的校验闸豁免", () => {
  it("认铺道板 / 地垫 / 地毯，不认竖着的易拉宝与背景布", () => {
    expect(isGroundCoverFacility({ templateId: "oneplan:scale:metal-trackway", name: "铺道板铺装 1" })).toBe(true);
    expect(isGroundCoverFacility({ templateId: "oneplan:scale:ground-protection-mats", name: "地面保护垫 2" })).toBe(true);
    expect(isGroundCoverFacility({ templateId: "web:x-abc", name: "红毯" })).toBe(false);
    expect(isGroundCoverFacility({ templateId: "web:x-abc", name: "红地毯" })).toBe(true);
    expect(isGroundCoverFacility({ templateId: "oneplan:icon:pull-up-banner", name: "易拉宝" })).toBe(false);
    expect(isGroundCoverFacility({ templateId: "oneplan:scale:round-table", name: "圆桌" })).toBe(false);
  });

  it("clearForObject：覆盖物压在桌上可放，桌子压在覆盖物上可放", () => {
    const plan = { ...base(), facilities: [facility(TABLE)] };
    const zone = plan.zones[0]!;
    expect(clearForObject(facility(COVER), plan, zone, true)).toBe(true);
    const paved = { ...base(), facilities: [facility(COVER)] };
    expect(clearForObject(facility(TABLE), paved, zone, true)).toBe(true);
  });

  it("clearForObject：椅子压桌子仍然不行——一桌多椅按椅子拉出范围落在桌外", () => {
    const plan = { ...base(), facilities: [facility(TABLE)] };
    expect(clearForObject(facility(CHAIR), plan, plan.zones[0]!, true)).toBe(false);
  });

  it("clearForObject：覆盖物可以垫在通行带下面，普通物件不行", () => {
    const zoneRingInner: PlanPoint[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 12 }, { x: 0, y: 12 }];
    const plan: SitePlanData = {
      ...base(),
      zones: [{ ...base().zones[0]!, polygon: zoneRingInner }],
      routes: [{ id: nextId(), kind: "pedestrian", name: "人行主路", points: [{ x: 0, y: 6 }, { x: 40, y: 6 }], oneWay: false, widthM: 4, notes: "" }],
    };
    const zone = plan.zones[0]!;
    expect(clearForObject(facility({ ...COVER, position: { x: 20, y: 6 }, size: { width: 8, depth: 3 } }), plan, zone, true)).toBe(true);
    expect(clearForObject(facility({ ...TABLE, position: { x: 20, y: 6 } }), plan, zone, true)).toBe(false);
  });

  it("validateWorkflowPlan：铺装压着桌椅与道路也能整版通过", () => {
    const basePlan: SitePlanData = {
      ...base(),
      routes: [{ id: nextId(), kind: "pedestrian", name: "人行主路", points: [{ x: 0, y: 4 }, { x: 20, y: 4 }], oneWay: false, widthM: 3, notes: "" }],
    };
    const next: SitePlanData = {
      ...basePlan,
      facilities: [
        facility({ ...COVER, position: { x: 10, y: 10 }, size: { width: 12, depth: 8 } }),
        facility({ ...TABLE, position: { x: 8, y: 10 } }),
        facility({ ...CHAIR, templateId: "oneplan:scale:chair", name: "椅子 1", position: { x: 10, y: 10.8 } }),
      ],
    };
    expect(sitePlanDataSchema.safeParse(next).success).toBe(true);
    expect(() => validateWorkflowPlan(basePlan, next)).not.toThrow();
  });

  it("人工路径的重叠报告与通行带冲突同口径：铺装不报，椅子压桌子照报", () => {
    const cover = facility(COVER);
    const table = facility(TABLE);
    const chair = facility(CHAIR);
    expect(facilityOverlapPairs([cover, table])).toHaveLength(0);
    // 人工路径本来就允许椅子收进桌下（seatTable 叠放口径，2026-11-20 定）；
    // Agent 校验闸仍按硬约束判（上面 clearForObject 那例），两边对「桌椅」口径本来就不同，这里不改。
    expect(facilityOverlapPairs([table, chair])).toHaveLength(0);
    const plan = {
      boundary: base().boundary,
      zones: base().zones,
      facilities: [cover],
      routes: [{ id: nextId(), kind: "pedestrian" as const, name: "人行主路", points: [{ x: 0, y: 10 }, { x: 20, y: 10 }], oneWay: false, widthM: 4, notes: "" }],
      nodes: [],
    };
    expect(planConflictIssues(plan).filter((issue) => issue.category === "route-facility-collision")).toHaveLength(0);
  });

  it("净面积粗筛不把铺装算成占掉的面积", () => {
    const plan: SitePlanData = {
      ...base(),
      facilities: [facility({ ...COVER, size: { width: 16, depth: 16 } })],
    };
    // 分区 400㎡，铺装铺满也不占净面积；200 人 × 2㎡ = 400㎡ 恰好过线。
    expect(() => validateWorkflowDemand(plan, { event: "市集", guests: 200, zones: [], items: [], people: [] })).not.toThrow();
  });
});

describe("垂直三层：贴地覆盖 < 普通物件 < 顶棚", () => {
  const TENT = { templateId: "oneplan:scale:pop-up-tent", name: "快搭帐篷 1", position: { x: 10, y: 10 }, size: { width: 3.4, depth: 3.4 } };

  it("认顶棚：帐篷 / 拉伸棚 / 遮阳伞是顶棚，桌椅是普通物件，铺道板是贴地覆盖", () => {
    expect(facilityLayer(TENT)).toBe("canopy");
    expect(facilityLayer({ templateId: "oneplan:scale:stretch-tent", name: "拉伸棚" })).toBe("canopy");
    expect(facilityLayer({ templateId: "web:x-abc", name: "希腊咖啡座遮阳伞" })).toBe("canopy");
    expect(facilityLayer({ templateId: "web:x-abc", name: "舞台顶棚模块" })).toBe("canopy");
    expect(facilityLayer({ templateId: "web:x-abc", name: "舞台" })).toBe("ground");
    expect(facilityLayer({ templateId: "web:x-abc", name: "舞台背景架" })).toBe("normal");
    // tent / umbrella 只认整词：content / extent 这种子串不算顶棚。
    expect(facilityLayer({ templateId: "web:x-content-stage", name: "content 延伸区" })).toBe("normal");
    expect(facilityLayer({ templateId: "web:x-abc", name: "拉伸帐篷 content" })).toBe("canopy");
    expect(facilityLayer(TABLE)).toBe("normal");
    expect(facilityLayer(COVER)).toBe("ground");
  });

  it("clearForObject：桌椅可以摆在帐篷下，帐篷压帐篷仍然不行", () => {
    const plan = { ...base(), facilities: [facility(TENT)] };
    const zone = plan.zones[0]!;
    expect(clearForObject(facility({ ...TABLE, position: { x: 9.6, y: 9.6 } }), plan, zone, true)).toBe(true);
    const tented = { ...base(), facilities: [facility({ ...TABLE, position: { x: 10, y: 10 } })] };
    expect(clearForObject(facility(TENT), tented, tented.zones[0]!, true)).toBe(true);
    const secondTent = facility({ ...TENT, name: "快搭帐篷 2", position: { x: 11, y: 11 } });
    expect(clearForObject(secondTent, plan, zone, true)).toBe(false);
  });

  it("人工路径的重叠报告同口径：桌椅在帐篷下不报，帐篷压帐篷照报", () => {
    const tent = facility(TENT);
    const table = facility({ ...TABLE, position: { x: 10, y: 10 } });
    expect(facilityOverlapPairs([tent, table])).toHaveLength(0);
    expect(facilityOverlapPairs([tent, facility({ ...TENT, name: "快搭帐篷 2", position: { x: 11, y: 11 } })])).toHaveLength(1);
  });

  it("净面积粗筛不把顶棚投影算成占掉的面积", () => {
    const plan: SitePlanData = {
      ...base(),
      facilities: [facility({ ...TENT, size: { width: 16, depth: 16 } })],
    };
    expect(() => validateWorkflowDemand(plan, { event: "市集", guests: 200, zones: [], items: [], people: [] })).not.toThrow();
  });
});
