import { z } from 'zod';
import { CURRENCIES, isLogoUrl, planEditorSchema } from './plan-editor.ts';
import { canonical, sha256 } from './domain.ts';

/**
 * 户外活动平面规划（SitePlan）——2D 规划的唯一数据契约。
 *
 * 坐标：局部米制 ENU 平面（x=东向米，y=北向米），场地锚点单独标注 GCJ-02，
 * 几何真值与投影解耦；室内物件的 {x,z} 约定在 3D 接线时映射，不在本契约内混用。
 * 派生量（面积/长度/清单/冲突）一律从几何现算，不落盘、不缓存进快照。
 */

/** 平面点：x 东向米、y 北向米。场地尺度 ±5 km，足够市集到环湖赛事。 */
export const planPointSchema = z.strictObject({
  x: z.number().min(-5000).max(5000),
  y: z.number().min(-5000).max(5000),
});
export type PlanPoint = z.infer<typeof planPointSchema>;

/**
 * 场地地理锚点：高德语义下的 GCJ-02，来源必须显式（天地图/OSM 为 CGCS2000/WGS-84，接线前先转换）。
 * 'preset' = 产品预置定位（2026-11-11 用户拍板：户外规划默认带锚点，缺省落「西湖 · 平湖秋月」，
 * 与 SceneAnchor 的 'preset' 词汇对齐；用户重新选址后会被 picker/lookup 覆盖）。
 */
export const planAnchorSchema = z.strictObject({
  lng: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
  crs: z.literal('gcj-02'),
  source: z.enum(['picker', 'lookup', 'manual', 'asset-geo', 'preset']),
});
export type PlanAnchor = z.infer<typeof planAnchorSchema>;

/** 闭合环：3–64 顶点，不重复存储首点（闭合由消费方补），相邻顶点不重合。 */
export const planRingSchema = z.array(planPointSchema).min(3).max(64);
export type PlanRing = z.infer<typeof planRingSchema>;

/**
 * 图层（2026-11-11 用户拍板：Level = 自定义独立「画布/设计方案」，不是楼层高度）：
 * 同一场地下可建多套方案各自编辑/比对；场地边界与锚点跨图层共享，实体各归各层。
 * 可选字段：旧数据不带 levels 照常解析——读取层合成单个默认层，不落盘（见 plan-levels 纯函数）。
 */
export const planLevelSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(60),
});
export type PlanLevel = z.infer<typeof planLevelSchema>;

/** 分区语义：户外活动 9 类 + 室内区域（2026-11-14 用户指令「建筑给室内分区，设计别做进室内」）。 */
export const planZoneSemantics = ['stage', 'audience', 'parking', 'loading', 'checkin', 'queue', 'medical', 'vip', 'reserved', 'indoor', 'functional'] as const;
export const planZoneSemanticLabels: Record<(typeof planZoneSemantics)[number], string> = {
  stage: '舞台区',
  audience: '观众区',
  parking: '停车区',
  loading: '装卸区',
  checkin: '签到区',
  queue: '排队区',
  medical: '医疗点',
  vip: 'VIP 区',
  reserved: '预留区',
  indoor: '室内区域',
  functional: '功能区',
};

const recipeSlotSchema = z.string().max(160).regex(/^(?:g\d+:[a-z][a-z0-9-]*|c:[a-z][a-z0-9-]*|p\d+)$/);
/** User-reviewed 2026-12-05: generation metadata travels with the zone, never in notes. */
export const planRecipeBindingSchema = z.strictObject({
  id: z.string().min(1).max(100).regex(/^[a-z][a-z0-9-]*$/),
  version: z.number().int().min(1).max(2147483647),
  params: z.record(z.string().regex(/^[a-z][a-zA-Z0-9_-]{0,63}$/), z.number().min(-1000000).max(1000000))
    .refine(value => Object.keys(value).length <= 64, 'Too many recipe parameters'),
  seed: z.number().int().min(0).max(2147483647),
  variant: z.string().min(1).max(100).optional(),
  frontDeg: z.number().min(-360).max(360),
  managed: z.record(recipeSlotSchema, z.lazy(() => planFacilitySchema))
    .refine(value => Object.keys(value).length <= 500, 'Too many managed recipe slots'),
  excludedSlots: z.array(recipeSlotSchema).max(4000).optional(),
});

export const planGroundMaterialIds = [
  'grass-moss', 'paving-warm-gray', 'concrete-soft-gray', 'wood-warm-oak',
  'gravel-fine-gray', 'asphalt-charcoal', 'carpet-sand', 'carpet-charcoal',
] as const;
export const planGroundSurfaceSchema = z.strictObject({
  materialId: z.enum(planGroundMaterialIds),
  rotationDeg: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  scale: z.number().min(0.25).max(8).optional(),
  opacity: z.number().min(0).max(1).optional(),
});
export type PlanGroundSurface = z.infer<typeof planGroundSurfaceSchema>;

export const planZoneSchema = z.strictObject({
  id: z.uuid(),
  semantic: z.enum(planZoneSemantics),
  name: z.string().min(1).max(60),
  polygon: planRingSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(s => s.toLowerCase()).optional(),
  /** 填充透明度 0–1（H2-b）：可选，缺省由渲染层取 tokens 默认 0.22；旧数据不带该字段照常解析。 */
  opacity: z.number().min(0).max(1).optional(),
  /**
   * V-3a（2026-11-13 用户拍板「事件挂 zone 加字段」）：这个分区承载的事件（如「潮乐之夜·舞台」）。
   * 可选——AI 区域提案（zone-event-proposal）写入、属性面板可改；旧数据缺字段照常解析（无需迁移）。
   */
  event: z.string().min(1).max(120).optional(),
  /** 同一活动可有室内外混合分区；unknown不能由地图补猜。 */
  environment: z.enum(['indoor','outdoor','unknown']).optional(),
  purpose: z.enum(['exhibition','performance','market','service','audience']).optional(),
  geometrySource: z.enum(['user-confirmed','user-drawing','map-unverified']).optional(),
  recipe: planRecipeBindingSchema.optional(),
  groundSurface: planGroundSurfaceSchema.nullable().optional(),
  /** 所属图层（可选）：缺省归第一层；levels 缺省时不得携带（superRefine 把关）。 */
  levelId: z.uuid().optional(),
  notes: z.string().max(500).default(''),
}).superRefine((zone, ctx) => {
  const seen = new Set<string>();
  for (const [slot, item] of Object.entries(zone.recipe?.managed ?? {})) {
    if (item.zoneId !== zone.id || item.allocationKey !== `recipe:v1:${zone.id}:${slot}` || seen.has(item.id)) {
      ctx.addIssue({ code: 'custom', path: ['recipe', 'managed', slot], message: 'Invalid recipe slot ownership' });
    }
    seen.add(item.id);
  }
});
export type PlanZone = z.infer<typeof planZoneSchema>;

/** 设施实例：模板放置后的独立实体（改名/改尺寸不影响模板默认值）。templateId 先放开为字符串，目录收敛归 H2。 */
export const planFacilitySchema = z.strictObject({
  allocationKey:z.string().min(1).max(200).optional(),
  id: z.uuid(),
  sourceAssetId: z.string().min(1).max(160).optional(),
  templateId: z.string().min(1).max(64),
  name: z.string().min(1).max(60),
  position: planPointSchema,
  rotationDeg: z.number().min(-360).max(360),
  size: z.strictObject({ width: z.number().positive().max(100), depth: z.number().positive().max(100) }),
  zoneId: z.uuid().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(s => s.toLowerCase()).optional(),
  /** 填充透明度 0–1（2026-11-11 OnePlan Bench Styling 同款）：可选，缺省 1；旧数据不带该字段照常解析。 */
  opacity: z.number().min(0).max(1).optional(),
  /** 所属图层（可选）：缺省归第一层。 */
  levelId: z.uuid().optional(),
  notes: z.string().max(500).default(''),
  /**
   * 2026-11-12 OnePlan「+ Object setup」镜像（用户拍板同名字段）：供应商/进撤场/用电。
   * date/time 存原生输入格式（YYYY-MM-DD / HH:MM），undefined=未填；旧数据缺字段照常解析（optional 直通）。
   */
  vendorName: z.string().max(120).optional(),
  vendorZone: z.string().max(120).optional(),
  inDate: z.string().max(10).optional(),
  inTime: z.string().max(5).optional(),
  outDate: z.string().max(10).optional(),
  outTime: z.string().max(5).optional(),
  electricKw: z.number().min(0).max(10000).optional(),
  /** 2026-11-12 描边样式（OnePlan 同款三态+无描边）：实线/虚线/点线/无，缺省实线；旧数据缺字段照常解析。 */
  strokeStyle: z.enum(['solid', 'dashed', 'dotted', 'none']).optional(),
  /**
   * V-5a（2026-11-13）3D 模型手动 override：物料库 slug（assets/library/merged.json 主键）。
   * 可选——缺省走 plan-facility-models 的自动挑选（selectFacilityModel），点属性卡候选缩略图写入、
   * 「自动」清回 undefined；与 opacity/color 同口径不写 default，旧数据缺字段照常解析（无需迁移）。
   */
  modelOverride: z.string().min(1).max(160).optional(),
  /**
   * 2026-11-17 单价（元/件）：人工按型号填写后写到这一件上。
   * 缺省 = 未定价，清单不按 0 元计；旧数据缺字段照常解析。
   */
  unitPrice: z.number().min(0).max(1_000_000).optional(),
  /**
   * 2026-11-18 窗的竖向尺寸：窗台高 / 洞口高（米）。
   * 缺省走 plan-indoor-walls 的 0.9 / 1.2；只对窗有意义，其他物件不写。
   * 与 opacity/color 同口径不写 default，旧数据缺字段照常解析（无需迁移）。
   */
  windowSillM: z.number().min(0).max(3).optional(),
  windowHeightM: z.number().min(0.2).max(3).optional(),
  /**
   * 2026-11-27 档2 摆放写侧：物件竖向高度（米），0–20。
   * 可选——缺省由读取层取模板目录默认高度，纯平面件按 0 兜底；不写 default 冒充真值，
   * 旧数据缺字段照常解析（无需迁移）。不补 `elevationM`：户外贴地，悬空挂放件以后再加。
   */
  heightM: z.number().min(0).max(20).optional(),
  /** 锁定状态：可选，缺省 false（读取层兜底）；仅锁定实例写 true，旧数据缺字段照常解析。 */
  locked: z.boolean().optional(),
  /** 持久分组号（1–60）：可选，`undefined` = 未分组；旧数据缺字段照常解析。 */
  groupId: z.string().min(1).max(60).optional(),
  /** 宴席桌形态：沿用目录 `tableShape` 取值（round 圆桌 / rect 方桌）；缺省标准方桌，读取层兜底。 */
  shape: z.enum(['round', 'rect']).optional(),
  /** 宴席桌面料：沿用目录 `tableFinish` 取值（linen 桌布 / bare 裸面）；缺省裸面，读取层兜底。 */
  finish: z.enum(['linen', 'bare']).optional(),
});
export type PlanFacility = z.infer<typeof planFacilitySchema>;

/**
 * 报价单抬头（2026-11-17）。项目名 / 客户 / 有效期 / 报价人由用户填写，
 * 未填的键不落盘，读取层不补默认客户或报价人。
 */
export const planQuoteSchema = z.strictObject({
  projectName: z.string().min(1).max(120).optional(),
  client: z.string().min(1).max(120).optional(),
  validUntil: z.string().min(1).max(40).optional(),
  preparedBy: z.string().min(1).max(120).optional(),
  /** 本方案对公司名的覆盖；缺省跟随团队。 */
  companyName: z.string().min(1).max(120).optional(),
  currency: z.enum(CURRENCIES).optional(),
  logoUrl: z.string().min(1).max(80_000).refine(isLogoUrl, 'logo').optional(),
});
export type PlanQuote = z.infer<typeof planQuoteSchema>;

/**
 * 墙体（M2 walls，2026-11-17 拍板落地）：一段墙 = 一条线段 + 可选厚度/高度/类型/状态。
 *
 * 口径：
 * - 折线由多段墙拼成，单条 `points` 恰 2 点；
 * - 厚度/高度保留壳体原值（0.05–5 m / 0.5–20 m），缺失就是「未量」，读取层不虚构；
 * - 墙体是参考几何：不参与设施越界/碰撞判定，不改变现有排布规则；
 * - 门/窗暂无独立数据结构，迁移器不凭空拆成 node；
 * - 旧数据不带该字段照常解析；上限 500 段。
 */
export const planWallKinds = ['exterior', 'interior'] as const;
export const planWallStatuses = ['detected', 'inferred', 'confirmed'] as const;
export const planWallSchema = z.strictObject({
  id: z.uuid(),
  points: z.array(planPointSchema).length(2),
  thicknessM: z.number().min(0.05).max(5).optional(),
  heightM: z.number().min(0.5).max(20).optional(),
  kind: z.enum(planWallKinds).optional(),
  status: z.enum(planWallStatuses).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(s => s.toLowerCase()).optional(),
  zoneId: z.uuid().optional(),
  /** 所属图层（可选，2026-11-17）：一期契约带上，迁移侧没有楼层映射时不写；旧数据缺省照常解析。 */
  levelId: z.uuid().optional(),
});
export type PlanWall = z.infer<typeof planWallSchema>;

/**
 * 场地边界：0 或 3–64 顶点。2026-11-11 用户拍板「新建项目先不要一上来就开一个场地边界」——
 * 新草稿 boundary = []（未画起步），画完闭合才写入 ≥3 点；0 点时全案不做越界判定、不渲染边界。
 * 旧数据 3–64 点照常解析（zone 的 polygon 仍用 planRingSchema 的 3–64 口径不变）。
 * 1–2 点是画到一半的退化中间态，不落盘（2026-11-12 补下界 refine，零边界语义与旧退化拒绝并存）。
 */
export const planBoundarySchema = z
  .array(planPointSchema)
  .max(64)
  .refine(points => points.length === 0 || points.length >= 3, {
    message: '场地边界要么为空（未画），要么至少 3 个顶点（闭合）。',
  });

/** 三类动线：人行 / 车辆 / 后勤。宽度可选——缺宽度就是「待处理问题」，不虚构。 */
export const planRouteKinds = ['pedestrian', 'vehicle', 'service'] as const;
export const planRouteKindLabels: Record<(typeof planRouteKinds)[number], string> = {
  pedestrian: '人行',
  vehicle: '车辆',
  service: '后勤',
};

/**
 * 动线载体（2026-11-16 用户）：kind 表达「目的」（人行 / 车辆 / 后勤），carrier 表达
 * 「靠什么在走」（步行 / 推车 / 机动车）。第四类「推车」就落在这里，不新增 kind。
 *
 * 存量数据不带该字段 → 步行（见 `routeCarrier`）；新写入一律补 `walk`。
 */
export const planRouteCarriers = ['walk', 'trolley', 'vehicle', 'mixed'] as const;
export type PlanRouteCarrier = (typeof planRouteCarriers)[number];
export const planRouteCarrierLabels: Record<PlanRouteCarrier, string> = {
  walk: '人行',
  trolley: '推车',
  vehicle: '车行',
  /** 2026-11-16 用户：「人车一起」——一条线上人与车共用。 */
  mixed: '人车一起',
};
export const planRouteSchema = z.strictObject({
  /** Absent preserves legacy route behavior; physical roads remain visible when flows are hidden. */
  purpose: z.enum(['road', 'flow']).optional(),
  audiences: z.array(z.enum(['visitors','staff','security','performers','service'])).min(1).max(5).optional(),
  id: z.uuid(),
  kind: z.enum(planRouteKinds),
  /** 载体（可选）：缺省 = 步行。旧数据不带该字段照常解析（存量默认走 routeCarrier）。 */
  carrier: z.enum(planRouteCarriers).optional(),
  name: z.string().min(1).max(60),
  points: z.array(planPointSchema).min(2).max(128),
  oneWay: z.boolean().default(false),
  widthM: z.number().positive().max(30).optional(),
  /** 线色（可选，2026-11-12 活动包赛道预设）：缺省按 kind 取 tokens 色；旧数据不带该字段照常解析。 */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(s => s.toLowerCase()).optional(),
  /** 起点引用的出入口节点（H2-d，可选）：节点是动线的唯一端点来源，旧数据不带该字段照常解析。 */
  startNodeId: z.uuid().optional(),
  /** 终点引用的出入口节点（H2-d，可选）：移动节点后引用路线端点随动（编辑层 movePlanNode）。 */
  endNodeId: z.uuid().optional(),
  /** 所属图层（可选）：缺省归第一层。 */
  levelId: z.uuid().optional(),
  notes: z.string().max(500).default(''),
});
export type PlanRoute = z.infer<typeof planRouteSchema>;

/**
 * 取动线载体：缺省按 kind 推——车辆 → 车行，后勤 → **人车一起**，人行 → 人行。
 *
 * 2026-11-16 用户拍板：「后勤应该是人车一起」。理由：后勤通道现场就是人与车/推车
 * 共用（货运、清运、送餐、布草），当纯人行会把交叉风险报漏，当纯车行又会把
 * 保洁维修当成占道。
 *
 * 布点、冲突判定、图例三处一律经此函数判断，不再按 kind 判断。
 * 想统一改口径，只改这一处即可——单一决策点。
 */
export function routeCarrier(route: Pick<PlanRoute, 'carrier' | 'kind'>): PlanRouteCarrier {
  if (route.carrier) return route.carrier;
  if (route.kind === 'vehicle') return 'vehicle';
  if (route.kind === 'service') return 'mixed';
  return 'walk';
}

/** 出入口节点：动线的唯一端点来源（入口/出口/两用）。 */
export const planNodeSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(['entry', 'exit', 'both']),
  name: z.string().min(1).max(60),
  position: planPointSchema,
  verification: z.enum(['unverified','user-confirmed','map-evidenced']).optional(),
  evidenceIds: z.array(z.string().max(160)).max(12).optional(),
  /** 归属分区（可选）：不传时按落点所在分区自动归属；与人员 zoneId 同一口径。 */
  zoneId: z.uuid().optional(),
  /** 所属图层（可选）：缺省归第一层。 */
  levelId: z.uuid().optional(),
  notes: z.string().max(500).default(''),
});
export type PlanNode = z.infer<typeof planNodeSchema>;

/** 人员点位：岗位、人数、颜色点位，按区汇总走 zoneId（可选）。 */
export const planWorkerSchema = z.strictObject({
  id: z.uuid(),
  allocationKey: z.string().max(500).optional(),
  role: z.string().min(1).max(60),
  audience: z.enum(['visitors','staff','security','performers','service']).optional(),
  routeIds: z.array(z.uuid()).max(20).optional(),
  activityZoneIds: z.array(z.uuid()).max(20).optional(),
  count: z.number().int().min(1).max(9999),
  position: planPointSchema,
  zoneId: z.uuid().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(s => s.toLowerCase()).optional(),
  /** 所属图层（可选）：缺省归第一层。 */
  levelId: z.uuid().optional(),
  notes: z.string().max(500).default(''),
  /** 绑定的漫游人物代号（可选）：固定到具体角色；不绑则按岗位归类取该类默认角色。旧快照不带照常解析。 */
  assetId: z.string().uuid().optional(),
});
export type PlanWorker = z.infer<typeof planWorkerSchema>;

/** 2026-11-16 #118 用户「把车从人群和基础设施里摘出来」：车型枚举，与前端 vehicle-types.ts 的 VEHICLE_TYPES.id 逐条对齐（前端测试锁顺序）。 */
export const planVehicleTypes = [
  'coach', 'business', 'daily', 'taxi', 'bus', 'bike', 'cleaning', 'garbage', 'truck',
] as const;
export type PlanVehicleType = (typeof planVehicleTypes)[number];

/**
 * 车辆实体（2026-11-16 #118，方案 B：独立集合）。
 *
 * 与 planWorkerSchema 并列，**不是**人员点位：
 * - `count` 是车数（台），不是人数——不进人员统计、不进容量估算、不进 3D 人群散布；
 * - `routeIds` 指向它跑的动线（缺省 = 停放/待命点，不挂动态对象）；
 * - `modelSlug` 是物料库主键（car-park-and-road-vehicle-fleet-*）；缺省 = 库内无该
 *   车型 GLB，只能画线 + 占位盒，不得借用近似车型（12m 大巴按 7.5m 箱货会算小
 *   落客区与转弯半径）；
 * - 尺寸不落库：渲染时按 modelSlug 从物料库现算（派生量一律现算，不落盘）。
 *
 * 仅用于 2D/3D 预览与现场走查；车数、车型与行进节奏**不代表**载客容量、通行能力、
 * 限速或合规核算。可选集合：旧快照不带 vehicles 照常解析（缺省 = 没有车，读取层
 * 不合成空数组、不落盘）。
 */
export const planVehicleSchema = z.strictObject({
  id: z.uuid(),
  type: z.enum(planVehicleTypes),
  count: z.number().int().min(1).max(99),
  position: planPointSchema,
  routeIds: z.array(z.uuid()).max(20).optional(),
  modelSlug: z.string().min(1).max(160).optional(),
  /**
   * 2026-12-04 用户「车辆也要能排停车位」：车头朝向（度，plan 数学角：0 = +x 东，逆时针为正，
   * 与设施 `rotationDeg` 同一口径）。缺省 = 未指定：挂动线时取切线朝向，否则正放。
   * 可选字段，旧快照不带照常解析。
   */
  rotationDeg: z.number().min(0).lt(360).optional(),
  zoneId: z.uuid().optional(),
  levelId: z.uuid().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(s => s.toLowerCase()).optional(),
  notes: z.string().max(500).default(''),
});
export type PlanVehicle = z.infer<typeof planVehicleSchema>;

/** 测量标注三类：距离（2 点段长）/ 面积（≥3 点闭合环）/ 路径（≥2 点折线）。 */
export const planMeasurementKinds = ['distance', 'area', 'path'] as const;
export const planMeasurementKindLabels: Record<(typeof planMeasurementKinds)[number], string> = {
  distance: '距离',
  area: '面积',
  path: '路径',
};
/**
 * 测量标注（H3-a）：固定测量是标注不是实体——不参与冲突判定，读数一律从几何现算。
 * 可选字段（与 opacity / startNodeId 同口径）：旧快照不带 measurements 照常解析，不虚构字段。
 */
export const planMeasurementSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(planMeasurementKinds),
  name: z.string().min(1).max(60),
  /** 距离恰好 2 点、面积 3–64 点、路径 2–64 点；几何约束见 superRefine。 */
  points: z.array(planPointSchema).min(2).max(64),
  /** 所属图层（可选）：缺省归第一层。 */
  levelId: z.uuid().optional(),
  notes: z.string().max(500).default(''),
});
export type PlanMeasurement = z.infer<typeof planMeasurementSchema>;

/** 2026-11-11 用户指令：自由标注五类——文本（note）+ 四种形状（矩形/圆形/三角形/线段）。 */
export const planAnnotationKinds = ['note', 'rect', 'circle', 'triangle', 'line'] as const;
export const planAnnotationKindLabels: Record<(typeof planAnnotationKinds)[number], string> = {
  note: '文本',
  rect: '矩形',
  circle: '圆形',
  triangle: '三角形',
  line: '线段',
};
/**
 * 自由标注（2026-11-11 用户指令，OnePlan 工具栏 T + 形状同款）：
 * 标注是标注不是实体——不参与冲突判定，图形一律从米制几何现算。
 * 点位口径：note/circle 恰好 1 点（文本锚点/圆心）；rect/line 恰好 2 点（对角/两端）；
 * triangle 恰好 3 点。可选字段（与 measurements 同口径）：旧快照不带 annotations 照常解析。
 */
export const planAnnotationSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(planAnnotationKinds),
  name: z.string().min(1).max(60),
  /** 各类型点位数口径见 superRefine。 */
  points: z.array(planPointSchema).min(1).max(3),
  /** circle 专用：半径（米），> 0。 */
  radiusM: z.number().positive().max(5000).optional(),
  /** note 专用：文本内容（就地输入提交）。 */
  text: z.string().max(200).default(''),
  /** 标注色（可选）：缺省取图层标注色。 */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(s => s.toLowerCase()).optional(),
  /** 描边档位（可选，2026-11-13）：thin 细线 / thick 粗线；形状上=线宽，note 上=字号档（2026-11-28：thin=小字 12px / thick=大字 18px）。旧数据不带字段按细线/小字渲染。 */
  strokeWidth: z.enum(['thin', 'thick']).optional(),
  /** 所属图层（可选）：缺省归第一层。 */
  levelId: z.uuid().optional(),
  notes: z.string().max(500).default(''),
});
export type PlanAnnotation = z.infer<typeof planAnnotationSchema>;

/** 经纬度点（GCJ-02）：只用于贴地底图的边框与中心，不参与米制几何。 */
export const planGeoPointSchema = z.strictObject({
  lng: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
});

/** 卫星 UV 对齐用的贴地框（旧 `mapGroundFrame` 的契约化版本）：lng0 西缘、lat0 壳体 z=0 纬度、latSign -1 表示 z 向南。 */
export const planMapGroundFrameSchema = z.strictObject({
  lng0: z.number().min(-180).max(180),
  lat0: z.number().min(-90).max(90),
  latMid: z.number().min(-90).max(90),
  scale: z.number().positive().max(1_000_000),
  latSign: z.union([z.literal(-1), z.literal(1)]).optional(),
});

/**
 * 贴地底图（2026-11-25 B4「底图落 plan」）：底图的正源从 layout 镜像迁到 plan。
 *
 * - `image` 是拼好的贴地截图（data URL 或同源地址）；分享链接导出时必剥掉（体积），
 *   由 `share.ts` 的 `stripGroundImage` 统一处理。
 * - `polygon` / `center` / `frame` 是地理定位，3D 卫星 UV 靠它们对齐；米制几何仍只认 `boundary`。
 * - 旧数据不带 `ground` 照常解析；缺省不等于「没有底图」，读取层可回退到 layout 视图缓存。
 */
export const planGroundSchema = z.strictObject({
  image: z.string().min(1).max(8_000_000).optional(),
  opacity: z.number().min(0).max(1).optional(),
  satelliteRef: z.boolean().optional(),
  polygon: z.array(planGeoPointSchema).min(3).max(64).optional(),
  center: planGeoPointSchema.optional(),
  frame: planMapGroundFrameSchema.optional(),
  source: z.enum(['osm', 'carto-light', 'carto-dark', 'amap-satellite', 'amap-streets', 'amap-streets-labels', 'amap-blank', 'amap-night', 'esri-satellite']).optional(),
  capturedAt: z.string().min(1).max(40).optional(),
});
export type PlanGround = z.infer<typeof planGroundSchema>;

/**
 * 场地扫描身份（D6-1，可选占位）：只登记扫描资产 id 与可选名称。
 * 缺省 = 无扫描；读取层不兜底旧场地。本批不迁 layout.venueScan 写源，消费方读取归后续切片。
 */
export const planVenueScanSchema = z.strictObject({
  assetId: z.string().min(1).max(160),
  name: z.string().max(80).optional(),
});
export type PlanVenueScan = z.infer<typeof planVenueScanSchema>;

/** 一份规划数据：边界 + 图层 + 五类实体 + 测量标注 + 自由标注，全部带 UUID。 */
export const sitePlanDataSchema = z.strictObject({
  schemaVersion: z.literal(1),
  anchor: planAnchorSchema.optional(),
  boundary: planBoundarySchema,
  /**
   * 设计范围「大陆」（2026-11-15 用户指令）。
   *
   * 为什么需要它：IN77 这类场地，场地壳只是其中一块，人流从地铁口、路口一路进来；
   * 那段流线在场地**外面**，却仍属于这次设计。所以设计范围必须独立于 boundary：
   * - 物料仍只落 boundary 内（越界判定不变）；
   * - 流线允许落在 boundary 外、designScope 内；
   * - designScope 外压暗当背景（蒙版由前端画，不入库）。
   *
   * 口径与 boundary 一致：0 或 3–64 点，空数组 = 用户明确「不设范围」，
   * 读取层不得自行补一个默认外框（不能把「没设」渲染成「设了」）。旧数据不带照常解析。
   */
  designScope: planBoundarySchema.optional(),
  /** 图层清单（可选）：旧数据缺省——读取层合成单个默认层，不落盘；至多 20 层。 */
  levels: z.array(planLevelSchema).max(20).optional(),
  zones: z.array(planZoneSchema).max(200),
  facilities: z.array(planFacilitySchema).max(2000),
  routes: z.array(planRouteSchema).max(200),
  nodes: z.array(planNodeSchema).max(100),
  workers: z.array(planWorkerSchema).max(500),
  /** 车辆集合（可选，2026-11-16 #118 方案 B）：旧数据不带照常解析；缺省 = 没有车，读取层不合成空数组、不落盘。 */
  vehicles: z.array(planVehicleSchema).max(200).optional(),
  /** 固定测量标注（H3-a，可选）：旧数据不带该字段照常解析。 */
  measurements: z.array(planMeasurementSchema).max(200).optional(),
  /** 2026-11-14 用户指令「建筑给室内分区，设计别做进室内」：边界内建筑足迹=室内禁区（可选）。
   *  从 OSM building 自动识别；排物件/排支线自动避开，2D 灰色块渲染。旧数据不带照常解析。 */
  buildings: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        name: z.string().max(60).optional(),
        points: z.array(planPointSchema).min(3).max(200),
      }),
    )
    .max(300)
    .optional(),
  /** 2026-11-11 用户指令：自由标注（文本 + 形状，可选）：旧数据不带该字段照常解析。 */
  annotations: z.array(planAnnotationSchema).max(500).optional(),
  /** 2026-11-17 M2：墙体集合（可选，单线段；旧数据不带照常解析；上限 500 段）。 */
  walls: z.array(planWallSchema).max(500).optional(),
  /**
   * 2026-11-17 项目级价格书：modelOverride slug → 单价（元）。
   * 一次定价后写入；之后新放置的同款只补空缺、不覆盖已手填的单价。旧数据不带照常解析。
   */
  priceBook: z.record(z.string().min(1).max(160), z.number().min(0).max(1_000_000)).optional(),
  /** 2026-11-17 报价单抬头。旧数据不带照常解析；空对象也不必落盘。 */
  quote: planQuoteSchema.optional(),
  /**
   * 本方案编辑设置（网格、吸附步进、微移、时区、通道与摊位）。
   * 旧数据不带照常解析；内部尺寸仍是米。
   */
  editor: planEditorSchema.optional(),
  /** 贴地底图正源（可选）：旧数据不带照常解析，读取层可回退 layout 视图缓存。 */
  ground: planGroundSchema.optional(),
  /**
   * 场地扫描身份（可选，D6-1 占位）：缺省 = 无扫描，读取层不兜底旧场地。
   * 只登记 `{ assetId, name? }`，不整包塞扫描副本；本批不迁 `layout.venueScan` 写源。
   */
  scan: planVenueScanSchema.optional(),
  /**
   * 活动安排独立契约记录 id（可选，D6-1 占位）。
   * 指向独立持久化记录，plan 正源不整包塞 eventOperations；字段本轮只占位，消费方读取归 D6-2。
   */
  operationsRef: z.string().min(1).max(160).optional(),
  /**
   * 制作计划独立契约记录 id（可选，D6-1 占位）。
   * 指向独立持久化记录，plan 正源不整包塞 productionPlan；字段本轮只占位，消费方读取归 D6-2。
   */
  planRef: z.string().min(1).max(160).optional(),
}).superRefine((plan, ctx) => {
  const collections: [keyof typeof plan, string][] = [
    ['levels', '图层'], ['zones', '分区'], ['facilities', '设施'], ['routes', '路线'], ['nodes', '出入口'], ['workers', '人员'], ['vehicles', '车辆'], ['measurements', '测量'], ['annotations', '标注'], ['walls', '墙体'],
  ];
  const seen = new Set<string>();
  for (const [key, label] of collections) {
    const items = (plan[key] as { id: string }[] | undefined) ?? [];
    for (const item of items) {
      const id = item.id.toLowerCase();
      if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `${label}实体 ID 与其他实体重复` });
      seen.add(id);
    }
  }
  // 图层引用：levelId 必须指向 levels 里的层（levels 缺省时任何实体都不得携带 levelId）。
  const levelIds = new Set((plan.levels ?? []).map(level => level.id.toLowerCase()));
  const levelRefs: [string, string | undefined][] = [
    ...plan.zones.map(item => [`分区 ${item.name}`, item.levelId] as [string, string | undefined]),
    ...plan.facilities.map(item => [`设施 ${item.name}`, item.levelId] as [string, string | undefined]),
    ...plan.routes.map(item => [`路线 ${item.name}`, item.levelId] as [string, string | undefined]),
    ...plan.nodes.map(item => [`出入口 ${item.name}`, item.levelId] as [string, string | undefined]),
    ...plan.workers.map(item => [`人员 ${item.role}`, item.levelId] as [string, string | undefined]),
    ...(plan.vehicles ?? []).map(item => [`车辆 ${item.type}`, item.levelId] as [string, string | undefined]),
    ...(plan.measurements ?? []).map(item => [`测量 ${item.name}`, item.levelId] as [string, string | undefined]),
    ...(plan.annotations ?? []).map(item => [`标注 ${item.name}`, item.levelId] as [string, string | undefined]),
    ...(plan.walls ?? []).map(item => [`墙体 ${item.id.slice(0, 8)} `, item.levelId] as [string, string | undefined]),
  ];
  for (const [label, levelId] of levelRefs) {
    if (levelId && !levelIds.has(levelId.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: `${label}引用的图层不存在` });
    }
  }
  const zoneIds = new Set(plan.zones.map(zone => zone.id.toLowerCase()));
  for (const facility of plan.facilities) {
    if (facility.zoneId && !zoneIds.has(facility.zoneId.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: `设施 ${facility.name} 的主归属分区不存在` });
    }
  }
  for (const worker of plan.workers) {
    if (worker.zoneId && !zoneIds.has(worker.zoneId.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: `人员 ${worker.role} 的归属分区不存在` });
    }
  }
  for (const vehicle of plan.vehicles ?? []) {
    if (vehicle.zoneId && !zoneIds.has(vehicle.zoneId.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: `车辆 ${vehicle.type} 的归属分区不存在` });
    }
    for (const routeId of vehicle.routeIds ?? []) {
      const route = plan.routes.find(item => item.id === routeId);
      if (!route) {
        ctx.addIssue({ code: 'custom', message: `车辆 ${vehicle.type} 引用的动线不存在` });
        continue;
      }
      // 车必须挂在车行动线上：冲突层按 carrier 判「载体不同才算一对」，若放行
      // 「大巴挂 carrier='walk' 的线」，图上会出现车在人群里走而冲突层不报。
      if (routeCarrier(route) !== 'vehicle') {
        ctx.addIssue({ code: 'custom', message: `车辆 ${vehicle.type} 只能挂在车行动线上` });
      }
    }
  }
  for (const node of plan.nodes) {
    if (node.zoneId && !zoneIds.has(node.zoneId.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: `出入口 ${node.name} 的归属分区不存在` });
    }
  }
  for (const wall of plan.walls ?? []) {
    if (wall.zoneId && !zoneIds.has(wall.zoneId.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: `墙体 ${wall.id.slice(0, 8)} 的归属分区不存在` });
    }
  }
  const nodeIds = new Set(plan.nodes.map(node => node.id.toLowerCase()));
  for (const route of plan.routes) {
    if (route.startNodeId && !nodeIds.has(route.startNodeId.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: `路线 ${route.name} 的起点节点引用不存在` });
    }
    if (route.endNodeId && !nodeIds.has(route.endNodeId.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: `路线 ${route.name} 的终点节点引用不存在` });
    }
    for (let i = 1; i < route.points.length; i++) {
      if (route.points[i].x === route.points[i - 1].x && route.points[i].y === route.points[i - 1].y) {
        ctx.addIssue({ code: 'custom', message: `路线 ${route.name} 存在相邻重复顶点` });
      }
    }
  }
  for (const measurement of plan.measurements ?? []) {
    if (measurement.kind === 'distance' && measurement.points.length !== 2) {
      ctx.addIssue({ code: 'custom', message: `测量 ${measurement.name} 的距离口径是恰好 2 个点` });
    }
    if (measurement.kind === 'area' && measurement.points.length < 3) {
      ctx.addIssue({ code: 'custom', message: `测量 ${measurement.name} 的面积口径是至少 3 个点闭合环` });
    }
    for (let i = 1; i < measurement.points.length; i++) {
      if (measurement.points[i].x === measurement.points[i - 1].x && measurement.points[i].y === measurement.points[i - 1].y) {
        ctx.addIssue({ code: 'custom', message: `测量 ${measurement.name} 存在相邻重复顶点` });
      }
    }
  }
  for (let i = 1; i < plan.boundary.length; i++) {
    if (plan.boundary[i].x === plan.boundary[i - 1].x && plan.boundary[i].y === plan.boundary[i - 1].y) {
      ctx.addIssue({ code: 'custom', message: '场地边界存在相邻重复顶点' });
    }
  }
  // 2026-11-11 用户指令：自由标注几何口径（点位数随类型、圆形必带半径、无相邻重复顶点）。
  for (const annotation of plan.annotations ?? []) {
    const need: Record<PlanAnnotation['kind'], number> = { note: 1, circle: 1, rect: 2, line: 2, triangle: 3 };
    if (annotation.points.length !== need[annotation.kind]) {
      ctx.addIssue({ code: 'custom', message: `标注 ${annotation.name} 的点位数与类型「${annotation.kind}」口径不符` });
    }
    if (annotation.kind === 'circle' && !(annotation.radiusM !== undefined && annotation.radiusM > 0)) {
      ctx.addIssue({ code: 'custom', message: `标注 ${annotation.name} 是圆形，必须带半径 radiusM` });
    }
    for (let i = 1; i < annotation.points.length; i++) {
      if (annotation.points[i].x === annotation.points[i - 1].x && annotation.points[i].y === annotation.points[i - 1].y) {
        ctx.addIssue({ code: 'custom', message: `标注 ${annotation.name} 存在相邻重复顶点` });
      }
    }
  }
});
export type SitePlanData = z.infer<typeof sitePlanDataSchema>;

/** 版本化快照信封：planId 稳定、revision 单调递增；存储接线（H1-b）沿用该信封。 */
export const sitePlanSnapshotSchema = z.strictObject({
  planId: z.uuid(),
  projectId: z.uuid().optional(),
  revision: z.number().int().min(1),
  updatedAt: z.iso.datetime(),
  data: sitePlanDataSchema,
});
export type SitePlanSnapshot = z.infer<typeof sitePlanSnapshotSchema>;

/** 派生几何一律现算：环面积（鞋带公式，未闭合按闭合处理）。 */
export function planRingAreaM2(ring: readonly PlanPoint[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** 派生几何一律现算：折线长度（局部米制直线段求和）。 */
export function planRouteLengthM(points: readonly PlanPoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return total;
}

/** 户外草稿固定未核验 notice：读取不代表已用于排布、容量核定或通过安全检查。 */
export const AGENT_PLAN_OBSERVATION_NOTICE='户外平面草稿为待核验快照；读取不代表已用于排布、容量核定或通过安全检查。';

/** 快照指纹：canonical JSON + sha256（与 sceneHash 同一套路），交付/版本对账共用。 */
export async function sitePlanHash(snapshot: SitePlanSnapshot): Promise<string> {
  return sha256(canonical({ planId: snapshot.planId, revision: snapshot.revision, data: snapshot.data }));
}
