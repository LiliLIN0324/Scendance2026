/**
 * R0 基线复现（活动分区配方计划 §17：先选集市代表复现）。
 *
 * 场景 = 验收矩阵 A01 的夹具：60×40 m 矩形场地、南侧已确认入口，300 人集市，
 * 需要摊位 / 餐饮 / 手作 / 休息 / 签到。这里走**配方系统落地之前**的既有链路，
 * 把「生成 → 修改 → 保存 → 刷新 → 撤销」每一步实际产出什么钉成事实：
 *
 * - 分区步（proposeUseZones）只产出带名字的分区面，零设施、零道路；
 * - 物件步（proposeInventoryObjects）要模型逐区逐件点名物料清单才会摆；
 * - 局部修改 reviseZoneLayout 在产品链路上没有调用方；
 * - 本机保存 / 刷新对分区与智能分区规则是完整的。
 *
 * R0 抓到并已修的第一个失败点：同用途分区完全叠在同一格位（`planRingsOverlap` 对
 * 完全重合的环判为不重叠），用例「同用途分区不再叠在同一格位」钉住修复。
 *
 * 夹具人数与尺寸只是测试输入，不是产品默认值。断言的是基线现状，不是目标行为；
 * 配方系统接通后由同目录的验收用例（acceptance.test.ts）覆盖目标行为，本文件保留作原始复现。
 */
import { describe, expect, it } from "vitest";
import {
  proposeInventoryObjects,
  proposeUseZones,
  validateWorkflowPlan,
} from "../outdoor-agent-planning";
import type { OutdoorBrief } from "../outdoor-agent-contract";
import { buildZoneEventProposal } from "../zone-event-proposal";
import { computeSmartZoneLayout, defaultSmartZoneConfig } from "../smart-zone-layout";
import { reviseZoneLayout } from "../zone-layout-revision";
import {
  createStarterOutdoorPlan,
  readOutdoorProjectRecord,
  saveOutdoorProjectRecord,
} from "../outdoor-project-store";
import { commitPlanHistory, undoPlanHistory } from "../plan-history";
import { planRingsOverlap } from "../site-plan-editing";
import type { PlanPoint, SitePlanData } from "../../../../../supabase/functions/_shared/site-plan";

const SITE_W = 60;
const SITE_D = 40;

/** 测试用 Map 存储：读写走同一份内存，等价于「刷新后再读」。 */
function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

function site(): SitePlanData {
  return {
    ...createStarterOutdoorPlan(),
    boundary: [
      { x: 0, y: 0 },
      { x: SITE_W, y: 0 },
      { x: SITE_W, y: SITE_D },
      { x: 0, y: SITE_D },
    ],
    nodes: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        kind: "both",
        name: "南门",
        position: { x: SITE_W / 2, y: 0 },
        verification: "user-confirmed",
        notes: "",
      },
    ],
  };
}

const marketBrief: OutdoorBrief = {
  event: "市集",
  guests: 300,
  zones: [
    { name: "摊位区", purpose: "market", environment: "outdoor", evidence: "摊位区" },
    { name: "餐饮区", purpose: "market", environment: "outdoor", evidence: "餐饮区" },
    { name: "手作区", purpose: "service", environment: "outdoor", evidence: "手作区" },
    { name: "休息区", purpose: "service", environment: "outdoor", evidence: "休息区" },
    { name: "签到区", purpose: "service", environment: "outdoor", evidence: "签到区" },
  ],
  items: [],
  people: [],
};

describe("R0 基线：集市代表复现（配方系统落地前）", () => {
  it("分区步只产出分区面：没有设施，也没有道路", () => {
    const next = proposeUseZones(site(), marketBrief);
    expect(next.zones.map((zone) => zone.name)).toEqual(["摊位区", "餐饮区", "手作区", "休息区", "签到区"]);
    expect(next.facilities).toHaveLength(0);
    expect(next.routes).toHaveLength(0);
    expect(() => validateWorkflowPlan(site(), next)).not.toThrow();
  });

  it("同用途分区不再叠在同一格位（R0 第一个失败点的回归）", () => {
    const next = proposeUseZones(site(), marketBrief);
    for (let i = 0; i < next.zones.length; i += 1)
      for (let j = i + 1; j < next.zones.length; j += 1)
        expect(planRingsOverlap(next.zones[i]!.polygon, next.zones[j]!.polygon), `${next.zones[i]!.name} × ${next.zones[j]!.name}`).toBe(false);
    expect(new Set(next.zones.map((zone) => JSON.stringify(zone.polygon))).size).toBe(next.zones.length);
  });

  it("物件步要模型逐区点名物料清单：清单为空直接追问，不摆任何东西", async () => {
    const zoned = proposeUseZones(site(), marketBrief);
    await expect(proposeInventoryObjects(zoned, marketBrief, [])).rejects.toThrow("各区需要哪些物件");
    expect(zoned.facilities).toHaveLength(0);
  });

  it("物件步点名后按数量摆真实库件，但槽位 / 朝向 / 内部通路不在这一步表达", async () => {
    const zoned = proposeUseZones(site(), marketBrief);
    const library = [
      { id: "scale:market-stall", name: "市集摊位", source: "built-in" as const, width: 3, depth: 3, height: 2.5, modelSlug: "market-stall", available: true },
      { id: "scale:round-table-and-chairs", name: "圆桌椅", source: "built-in" as const, width: 2, depth: 2, height: 0.8, modelSlug: "round-table-and-chairs", available: true },
    ];
    const { plan, capacityShortfall } = await proposeInventoryObjects(
      zoned,
      { ...marketBrief, items: [
        { zone: "摊位区", query: "市集摊位", count: 12, evidence: "12 个摊位" },
        { zone: "餐饮区", query: "圆桌椅", count: 6, evidence: "6 桌" },
      ] },
      library,
      () => crypto.randomUUID(),
      { packed: true, softDemand: true },
    );
    expect(plan.facilities).toHaveLength(18);
    expect(capacityShortfall).toHaveLength(0);
    // 设施只靠 zoneId 归属；槽位键只有「区名:物料名」一种粒度，没有哪一侧朝向观众路的表达。
    expect(new Set(plan.facilities.map((facility) => facility.allocationKey)).size).toBe(2);
    expect(plan.routes).toHaveLength(0);
  });

  it("旧模板路径：小人数出「签到 + 医疗 + 市集」三区；52 人起在 60×40 场地直接返回空", () => {
    let seed = 0;
    const id = () => `00000000-0000-4000-8000-${String(++seed).padStart(12, "0")}`;
    const build = (guests: number) => buildZoneEventProposal(
      { boundary: site().boundary, nodes: site().nodes, brief: { event: "市集", guests } },
      id,
    );
    const small = build(24);
    expect(small).not.toBeNull();
    expect(small!.zones.map((zone) => zone.name)).toEqual(["签到区", "医疗点", "市集区"]);
    // 6 个市集摊位 + 1 张签到台（同一模板 booth-2x2）；没有餐车、就餐、手作、后勤。
    expect(small!.facilities.filter((facility) => facility.name.startsWith("市集摊位"))).toHaveLength(6);
    expect(small!.facilities.map((facility) => facility.name)).toContain("签到台");
    // 通道是中心线 + 宽度（中央通道 + 入口接驳两条）；没有道路骨架，也没有就餐 / 手作 / 休息 / 后勤。
    expect(small!.routes).toHaveLength(2);
    expect((small!.summary.warnings ?? []).join("")).toContain("厕所、停车、后勤");
    // 「每 4 人一摊」→ 13 摊起模板深度 45 m，超过 40 m 场地：整版否决，什么都不出。
    expect(build(48)).not.toBeNull();
    expect(build(52)).toBeNull();
  });

  it("智能分区能在一个区里铺同一种物件，但一种规则只认一个原型", () => {
    const zoned = proposeUseZones(site(), marketBrief);
    const boothZone = zoned.zones.find((zone) => zone.name === "摊位区")!;
    const prototype = {
      id: "22222222-2222-4222-8222-222222222222",
      templateId: "oneplan:scale:market-stall",
      name: "市集摊位",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      size: { width: 3, depth: 3 },
      zoneId: boothZone.id,
      notes: "",
    };
    const { plan, stats } = computeSmartZoneLayout(zoned, boothZone.id, boothZone.polygon, {
      config: defaultSmartZoneConfig("booths"),
      prototype,
      managed: {},
    });
    expect(stats.count).toBeGreaterThan(0);
    expect(stats.outside).toBe(0);
    // 规则不进 SitePlan：刷新后靠本机信封里的 smartZones 找回。
    expect((plan as { smartZones?: unknown }).smartZones).toBeUndefined();
  });

  it("局部修改函数能按名字移动一个分区，但产品链路上没有调用方", async () => {
    const zoned = proposeUseZones(site(), marketBrief);
    const before = zoned.zones.find((zone) => zone.name === "餐饮区")!;
    const { plan } = await reviseZoneLayout({
      plan: zoned,
      edit: { targetName: "餐饮区", shiftEastM: 4 },
      brief: marketBrief,
      hardBlocks: [],
      signal: new AbortController().signal,
    });
    const after = plan.zones.find((zone) => zone.id === before.id)!;
    const centerX = (ring: PlanPoint[]) => ring.reduce((sum, point) => sum + point.x, 0) / ring.length;
    // 被别的区挡住时会退化成「只画目标范围注记」；这里钉的是两种结果之一，不替它挑。
    const moved = Math.abs(centerX(after.polygon) - centerX(before.polygon) - 4) < 0.01;
    const annotated = (plan.annotations ?? []).some((note) => note.name === "分区调整草案");
    expect(moved || annotated).toBe(true);
  });

  it("保存 → 刷新：分区、设施、智能分区规则都原样读回", () => {
    const zoned = proposeUseZones(site(), marketBrief);
    const boothZone = zoned.zones.find((zone) => zone.name === "摊位区")!;
    const rule = {
      config: defaultSmartZoneConfig("booths"),
      prototype: {
        id: "22222222-2222-4222-8222-222222222222",
        templateId: "oneplan:scale:market-stall",
        name: "市集摊位",
        position: { x: 0, y: 0 },
        rotationDeg: 0,
        size: { width: 3, depth: 3 },
        zoneId: boothZone.id,
        notes: "",
      },
      managed: {},
    };
    const { plan, rule: applied } = computeSmartZoneLayout(zoned, boothZone.id, boothZone.polygon, rule);
    const smartZones = { [boothZone.id]: applied };
    const storage = memoryStorage();
    const now = new Date().toISOString();
    const saved = saveOutdoorProjectRecord({
      v: 1,
      projectId: "r0-market",
      name: "R0 集市",
      createdAt: now,
      updatedAt: now,
      plan,
      smartZones,
    }, storage);
    expect(saved).toEqual({ ok: true });
    const restored = readOutdoorProjectRecord("r0-market", storage);
    expect(restored?.plan?.zones.map((zone) => zone.name)).toEqual(plan.zones.map((zone) => zone.name));
    expect(restored?.plan?.facilities).toHaveLength(plan.facilities.length);
    expect(Object.keys(restored?.smartZones ?? {})).toEqual([boothZone.id]);
  });

  it("撤销：整份方案快照回退，设施随之恢复", () => {
    const empty = site();
    const filled = { ...empty, facilities: [{
      id: "33333333-3333-4333-8333-333333333333",
      templateId: "booth-2x2",
      name: "市集摊位 1",
      position: { x: 10, y: 10 },
      rotationDeg: 0,
      size: { width: 2, depth: 2 },
      notes: "",
    }] };
    const history = commitPlanHistory({ past: [], future: [] }, empty, 30);
    const undone = undoPlanHistory(history, filled, 30);
    expect(undone.snapshot).toBe(empty);
    expect(undone.snapshot?.facilities).toHaveLength(0);
  });
});
