/**
 * 活动分区配方的分区层（R1）：一种用途由什么组成、怎么摆、地面怎么处理、从哪侧接道路。
 *
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §4.2 / §6.1 / §7。
 *
 * 口径：
 * - 一份分区配方只写「规则」：重复单元（组合）+ 区域级组件 + 排布 + 地面 + 接口 + 参数；
 *   不是一张固定坐标图——同一配方在矩形、凹形、狭长场地上都要能落（R2/R5 验证）。
 * - 通用配方只维护一份（签到、就餐、摊位……），各活动配方按 id 引用，不复制几十份签到区。
 * - 数量关系只走白名单公式（QuantityExpr）；尺寸全部来自真实目录，这里不写任何物料尺寸。
 * - 面积、密度、容量系数都是**可调设计假设**，写在 basis / note 里，不当行业标准。
 * - semantic 沿用既有约定（outdoor-agent-planning.proposeUseZones）：表演 → stage、观众 → audience、
 *   其余 → functional + purpose。有真实座位数的区（就餐 / 课堂）不用 audience——那会触发
 *   「按面积 ÷ 2㎡ 估容量」的存量提示，和实际椅数对不上。
 */

import {
  SPATIAL_PARAMS,
  type ActivityCondition,
  type CapacityExpr,
  type ComponentFacing,
  type ComponentPlacement,
  type ComponentSpec,
  type GroundSpec,
  type LayoutStrategy,
  type ParamDef,
  type QuantityChannel,
  type QuantityExpr,
  type RecipeCategory,
  type SpatialParamKey,
  type ZoneRecipeDef,
  type ZoneShape,
} from './types';
import type { PlanZone } from '../../../../../supabase/functions/_shared/site-plan';

/* ------------------------------- 小工具 ------------------------------- */

const c = (
  role: string,
  required: boolean,
  count: QuantityExpr,
  placement?: ComponentPlacement,
  facing?: ComponentFacing,
  gapM?: number,
): ComponentSpec => ({
  role,
  required,
  count,
  ...(placement ? { placement } : {}),
  ...(facing ? { facing } : {}),
  ...(gapM !== undefined ? { gapM } : {}),
});
/** 每 n 个单元配 1 件，至少 1 件。 */
const perUnit = (n: number): QuantityExpr => ({ max: [1, { ceilDiv: [{ count: 'units' }, n] }] });
/** 每 n 平方米净面积配 1 件，至少 1 件。 */
const perNetM2 = (n: number): QuantityExpr => ({ max: [1, { ceilDiv: [{ area: 'net' }, n] }] });
const atLeast = (min: number, expr: QuantityExpr): QuantityExpr => ({ max: [min, expr] });

/** 「件数」参数：0 = 按面积排满；>0 = 指定件数（排不下时如实报差额）。 */
const countParam = (max: number, basis: string, label = '数量'): ParamDef => ({
  key: 'count', label, unit: 'count', min: 0, max, designDefault: 0, derivable: true, basis,
});
/**
 * 空间参数：标签与单位取自 SPATIAL_PARAMS（普通智能分区那一侧同一套含义）。
 * 设计默认值就是配方原本写死的那个值——不提供参数时几何一点不变。
 */
const spatialParam = (key: SpatialParamKey, designDefault: number, basis: string): ParamDef => {
  const spec = SPATIAL_PARAMS.find(item => item.configKey === key)!;
  return { key: spec.recipeKey, label: spec.label, unit: 'm', min: 0, max: 20, designDefault, derivable: false, basis };
};
/** 「人均净面积」参数：站立 / 集结类活动面的密度。 */
const densityParam = (designDefault: number, min: number, basis: string): ParamDef => ({
  key: 'density', label: '人均净面积', unit: 'm2', min, max: 10, designDefault, derivable: true, basis,
});

interface ZoneInput {
  id: string;
  label: string;
  category: RecipeCategory;
  semantic: PlanZone['semantic'];
  purpose: NonNullable<PlanZone['purpose']>;
  aliases: string[];
  shape?: ZoneShape;
  unit?: NonNullable<ZoneRecipeDef['unit']>;
  components?: ComponentSpec[];
  strategy?: LayoutStrategy;
  insetM?: number;
  facing?: 'front' | 'center' | 'back';
  /** 背面预留（米）：讲台 / 演示台站的那一条，单元从它后面开始排。 */
  reserveBackM?: number;
  surface?: { m2PerPerson: number; label: string };
  ground?: GroundSpec;
  access?: Partial<ZoneRecipeDef['access']>;
  params?: ParamDef[];
  capacity: CapacityExpr;
  minM2: number;
  m2PerUnit?: number;
  m2PerPerson?: number;
  maxShare?: number;
  minSideM?: number;
  /** 这个分区消费哪一种数量目标。 */
  quantity?: QuantityChannel;
  note?: string;
}

function zone(input: ZoneInput): ZoneRecipeDef {
  const hasContent = !!input.unit || (input.components?.length ?? 0) > 0;
  return {
    id: input.id,
    version: 1,
    label: input.label,
    category: input.category,
    semantic: input.semantic,
    purpose: input.purpose,
    shape: input.shape ?? (hasContent ? 'facility' : 'keep-clear'),
    aliases: input.aliases,
    ...(input.unit ? { unit: input.unit } : {}),
    ...(input.components?.length ? { components: input.components } : {}),
    layout: {
      strategy: input.strategy ?? (input.unit ? 'units-grid' : hasContent ? 'rows' : 'none'),
      insetM: input.insetM ?? (input.unit ? 1.5 : 1),
      facing: input.facing ?? 'front',
      ...(input.reserveBackM !== undefined ? { reserveBackM: input.reserveBackM } : {}),
    },
    ...(input.surface ? { surface: input.surface } : {}),
    ...(input.ground ? { ground: input.ground } : {}),
    access: {
      sides: input.access?.sides ?? 'front',
      minClearM: input.access?.minClearM ?? 3,
    },
    params: input.params ?? [],
    capacity: input.capacity,
    area: {
      minM2: input.minM2,
      ...(input.m2PerUnit !== undefined ? { m2PerUnit: input.m2PerUnit } : {}),
      ...(input.m2PerPerson !== undefined ? { m2PerPerson: input.m2PerPerson } : {}),
      ...(input.maxShare !== undefined ? { maxShare: input.maxShare } : {}),
    },
    minSideM: input.minSideM ?? 3,
    ...(input.quantity ? { quantity: input.quantity } : {}),
    ...(input.note ? { note: input.note } : {}),
  };
}

const unit = (
  composition: string,
  gapM: [number, number],
  extra: Partial<NonNullable<ZoneRecipeDef['unit']>> = {},
): NonNullable<ZoneRecipeDef['unit']> => ({ composition, gapM, ...extra });

const SERVICE = { semantic: 'functional', purpose: 'service' } as const;
const PEOPLE = { semantic: 'functional', purpose: 'audience' } as const;
const COMMERCE = { semantic: 'functional', purpose: 'market' } as const;
const SHOW = { semantic: 'functional', purpose: 'exhibition' } as const;

/** 摊位排型的两排背面间距（米）：背靠背一组，背面之间只留拉绳与补货的缝。 */
export const BACK_TO_BACK_GAP_M = 0.5;

const LIST: readonly ZoneRecipeDef[] = [
  /* ------------------------------- 入场接待 ------------------------------- */
  zone({
    id: 'zone-checkin', label: '签到接待', category: 'entry', semantic: 'checkin', purpose: 'service',
    aliases: ['签到', '登记', '报到', '证件领取', '证件认证', '领物', '号码布', '手环', '主题入口'],
    unit: unit('checkin-desk', [0.6, 2.2], { variants: { accreditation: { composition: 'accreditation-desk', label: '证件核验台' } } }),
    components: [
      c('banner', false, 1, 'near-front-left', 'front'),
      c('sign', false, 1, 'near-front-right', 'front'),
    ],
    strategy: 'rows', insetM: 1, params: [countParam(40, '台数按同时在座人数与到达集中度可调；每台 2 个工位是设计假设。')],
    capacity: { kind: 'units', perUnit: 2, label: '签到工位' },
    minM2: 8, m2PerUnit: 9, minSideM: 2.5,
    access: { minClearM: 3 },
    note: '台数与目标处理量分列：实际台数 × 2 工位是设计假设，不是核定的通行能力。',
  }),
  zone({
    id: 'zone-queue', label: '排队等候', category: 'entry', semantic: 'queue', purpose: 'service', shape: 'passage',
    aliases: ['排队', '等候', '队列', '候场入场', '检票等候', '入场等候', '摄影等候'],
    components: [
      c('stanchion-retractable', false, { max: [2, { ceilDiv: [{ area: 'net' }, 12] }] }, 'perimeter', 'along-edge', 2),
      c('tent-small', false, 1, 'center'),
    ],
    insetM: 0.5, surface: { m2PerPerson: 1.5, label: '排队人数' },
    params: [densityParam(1.5, 0.8, '单列排队每人约 1.5 m 净面积是设计假设；蛇形围栏会更紧。')],
    capacity: { kind: 'area-density', m2PerPerson: 1.5, label: '排队人数' },
    minM2: 10, m2PerPerson: 1.5, minSideM: 2, access: { minClearM: 2.5 },
    note: '队尾不得侵入主路；不拿椅子填满排队面。',
  }),
  zone({
    id: 'zone-ticketing', label: '售票检票', category: 'entry', semantic: 'checkin', purpose: 'service',
    aliases: ['售票', '取票', '票务', '检票', '验票', '闸机', '售票处', '售票亭'],
    unit: unit('ticket-window', [1.2, 3], { variants: { lane: { composition: 'ticket-lane', label: '闸机通道' }, gate: { composition: 'ticket-gate', label: '入口闸机' } } }),
    components: [c('ticket-check', false, { max: [1, { ceilDiv: [{ count: 'units' }, 2] }] }, 'front-edge', 'front'), c('sign', false, 1, 'near-front-left', 'front')],
    strategy: 'rows', insetM: 1, params: [countParam(30, '窗口数按到场人数的到达集中度可调。')],
    capacity: { kind: 'units', perUnit: 1, label: '窗口 / 通道' },
    minM2: 10, m2PerUnit: 12, minSideM: 2.8,
  }),
  zone({
    id: 'zone-security', label: '安检', category: 'entry', semantic: 'checkin', purpose: 'service',
    aliases: ['安检', '安保检查', '安保入口', '安检通道', '身份核验'],
    unit: unit('security-point', [1.2, 3.5], { variants: { dual: { composition: 'security-gate', label: '双通道安检点' } } }),
    components: [c('stanchion-retractable', false, atLeast(2, { mul: [{ count: 'units' }, 3] }), 'perimeter', 'along-edge', 1.5)],
    strategy: 'rows', insetM: 1, params: [countParam(20, '通道数按到场人数的到达集中度可调；通行能力未核定。')],
    capacity: { kind: 'units', perUnit: 1, label: '安检通道' },
    minM2: 16, m2PerUnit: 14, minSideM: 3.5,
    note: '只落安检点实体与排队隔离；通行能力与设备配置未核实。',
  }),
  zone({
    id: 'zone-info', label: '咨询寄存', category: 'entry', ...SERVICE,
    aliases: ['问询', '咨询', '咨询处', '寄存', '存包', '存取包', '失物招领', '信息', '导览', '旅行咨询'],
    components: [
      c('info-booth', true, 1, 'center', 'front'),
      c('lockers', false, perNetM2(25), 'back-edge', 'front'),
      c('lost-property', false, 1, 'near-front-right', 'front'),
    ],
    strategy: 'rows', insetM: 1,
    capacity: { kind: 'count', role: 'lockers', label: '储物格组' },
    minM2: 8, minSideM: 2.5,
  }),
  zone({
    id: 'zone-care', label: '关怀服务', category: 'entry', ...SERVICE,
    aliases: ['母婴', '亲子照护', '无障碍服务', '关怀', '福利', '婴儿车', '母婴室', '特殊需求'],
    components: [
      c('toilet-accessible', true, 1),
      c('baby-change', true, 1),
      c('stroller-parking', false, 1),
      c('info-booth', true, 1),
      c('sign', true, 1, 'near-front-left', 'front'),
    ],
    strategy: 'rows', insetM: 1,
    capacity: { kind: 'count', role: 'baby-change', label: '母婴台' },
    minM2: 16, minSideM: 4,
  }),

  /* ------------------------------- 观众服务 ------------------------------- */
  zone({
    id: 'zone-dining', label: '公共就餐', category: 'visitor', ...PEOPLE,
    aliases: ['就餐', '公共就餐', '用餐', '吃饭', '餐饮', '餐桌', '长桌', '宴席', '宴会', '餐位', '茶歇座'],
    unit: unit('dining-round-8', [1.2, 1.2], {
      variants: {
        round: { composition: 'dining-table-set', label: '圆桌椅组合' },
        round10: { composition: 'dining-round-10', label: '圆桌十人' },
        long: { composition: 'dining-long-8', label: '长桌八人' },
        long12: { composition: 'dining-long-12', label: '长桌十二人' },
        cafe: { composition: 'dining-cafe', label: '咖啡桌四人座' },
        picnic: { composition: 'dining-picnic', label: '野餐桌' },
        parasol: { composition: 'dining-table-parasol', label: '户外圆桌椅（带伞）' },
      },
      aisles: { centerWidthM: 3, crossWidthM: 2.4, crossEveryRows: 4 },
    }),
    components: [
      c('recycle-point', true, perUnit(10), 'back-edge', 'front'),
      c('bin', false, perUnit(6), 'perimeter', 'inward'),
      c('handwash', false, perUnit(12), 'back-edge', 'front'),
      c('water-refill', false, 1, 'near-front-right', 'front'),
    ],
    insetM: 1.5, params: [
      countParam(300, '桌数按同时在座人数可调；每桌座位数以组合里的真实椅数为准。', '桌数'),
      spatialParam('gapM', 1.2, '相邻餐桌左右之间的净距（米）。'),
      spatialParam('rowGapM', 1.2, '前后两排餐桌之间的净距（米）。'),
      spatialParam('aisleM', 3, '餐桌阵列中间那条纵向通道的净宽（米）。'),
      spatialParam('insetM', 1.5, '就餐内容离分区边的内部退距（米）。'),
    ],
    capacity: { kind: 'units', perUnit: 8, label: '座位' },
    minM2: 20, m2PerUnit: 14, m2PerPerson: 1.6, minSideM: 3.5,
    note: '容量按组合里的真实椅数计；perUnit 是缺省变体的座位数，换变体后以该组合的座位数为准。',
  }),
  zone({
    id: 'zone-rest', label: '遮阳休息', category: 'visitor', ...PEOPLE,
    aliases: ['休息', '休息区', '遮阳', '避雨', '乘凉', '休闲', '公共休息', '放松', '取暖'],
    unit: unit('rest-shade', [2, 2], {
      variants: {
        bench: { composition: 'rest-bench', label: '长椅' },
        beanbag: { composition: 'rest-beanbag', label: '懒人沙发' },
        lounge: { composition: 'bar-lounge', label: '遮阳休息座' },
        dome: { composition: 'warming-dome', label: '取暖穹顶' },
      },
    }),
    components: [c('bin', false, perUnit(4), 'perimeter', 'inward'), c('water-refill', false, 1, 'near-front-right', 'front')],
    strategy: 'scatter', insetM: 1, params: [countParam(120, '组数按同时在休人数可调。')],
    capacity: { kind: 'units', perUnit: 12, label: '座位' },
    minM2: 16, m2PerUnit: 20, minSideM: 3.5,
  }),
  zone({
    id: 'zone-drinking-water', label: '饮水补给', category: 'visitor', ...SERVICE,
    aliases: ['饮水', '补水', '直饮', '给水', '补水站', '饮水点', '供水'],
    components: [
      c('water-refill', true, atLeast(1, { ceilDiv: [{ area: 'net' }, 30] }), 'center', 'front'),
      c('drinks-station', false, 1, 'near-front-right', 'front'),
      c('bin', false, 1, 'near-front-left', 'front'),
    ],
    strategy: 'rows', insetM: 0.5,
    capacity: { kind: 'count', role: 'water-refill', label: '补水位' },
    minM2: 4, minSideM: 2, access: { minClearM: 2 },
  }),
  zone({
    id: 'zone-toilets', label: '卫生间', category: 'visitor', ...SERVICE,
    aliases: ['厕所', '卫生间', '洗手间', '厕位', '移动厕所', '小便', '淋浴'],
    unit: unit('toilet-unit', [0.4, 2.5], { rows: 'back-to-back', variants: { triple: { composition: 'toilet-triple', label: '三格移动厕所' }, trailer: { composition: 'toilet-trailer', label: '厕所拖车' } } }),
    components: [
      c('handwash', true, perUnit(4), 'front-edge', 'front'),
      c('toilet-accessible', true, 1, 'near-front-right', 'front'),
      c('bin', false, 1, 'near-front-left', 'front'),
    ],
    insetM: 1, params: [countParam(120, '厕位数按同时在场人数可调；每人每 2–3 小时使用率未核定。')],
    capacity: { kind: 'units', perUnit: 2, label: '厕位' },
    minM2: 20, m2PerUnit: 9, minSideM: 3.5, access: { minClearM: 2.5 },
  }),
  zone({
    id: 'zone-medical', label: '医疗点', category: 'emergency', semantic: 'medical', purpose: 'service',
    aliases: ['医疗', '急救', '救护', '医务', '急救点', '医疗站', '沿途医疗'],
    unit: unit('first-aid-point', [2, 2], { variants: { compact: { composition: 'first-aid-compact', label: '便携急救站' }, tent: { composition: 'medical-tent', label: '医疗帐篷' } } }),
    components: [c('aed', true, 1), c('sign', true, 1, 'near-front-left', 'front'), c('ambulance', false, 1, 'near-front-right'), c('stretcher', false, 1)],
    strategy: 'single', insetM: 1.5,
    capacity: { kind: 'units', perUnit: 1, label: '急救点' },
    minM2: 25, m2PerUnit: 30, minSideM: 5.5, access: { minClearM: 4 },
    note: '救援侧 4 m 净宽是设计假设；人员与设备配置未核实，回执里保持待核对。',
  }),

  /* ------------------------------- 商业传播 ------------------------------- */
  zone({
    id: 'zone-booths', label: '摊位', category: 'commercial', ...COMMERCE,
    aliases: ['摊位', '摆摊', '市集', '售卖', '展销', '文创摊', '文创售卖', '手作摊', '农产品', '二手', '商品', '同人摊', '特色商品', '作品售卖', '花卉售卖', '夜市', '端午市集', '艺术市集', '摊位区'],
    unit: unit('booth-standard', [0.4, 3.2], {
      rows: 'back-to-back',
      variants: {
        striped: { composition: 'booth-striped', label: '条纹摊位' },
        large: { composition: 'booth-large', label: '大展位' },
        open: { composition: 'booth-open', label: '开放摊位' },
        chalet: { composition: 'chalet', label: '市集木屋' },
        craft: { composition: 'craft-stall', label: '手工艺摊位' },
        game: { composition: 'game-booth', label: '游戏摊' },
        flower: { composition: 'flower-stall', label: '花卉摊位' },
      },
    }),
    components: [
      c('bin', false, perUnit(8), 'perimeter', 'inward'),
      c('recycle-point', true, atLeast(1, { ceilDiv: [{ count: 'units' }, 16] }), 'back-edge', 'front'),
      c('sign', true, 1, 'near-front-left', 'front'),
      c('light-tower', false, atLeast(1, { ceilDiv: [{ area: 'core' }, 800] })),
    ],
    insetM: 1, params: [
      countParam(400, '摊位数按展商数可调；排距 3.2 m 是观众通道的设计假设。', '摊位数量'),
      spatialParam('gapM', 0.4, '相邻摊位左右之间的净距（米）；缺省 0.4 m 是摊位框架之间的设计假设。'),
      spatialParam('rowGapM', 3.2, '背靠背两组之间的观众通道净宽（米）；背面接缝 0.5 m 是固定值，不随本参数变化。'),
      spatialParam('insetM', 1, '摊位内容离分区边的内部退距（米）；与场地退线、道路宽度无关。'),
    ],
    capacity: { kind: 'count', role: 'booth', label: '摊位' },
    quantity: 'exhibitors',
    minM2: 12, m2PerUnit: 15, minSideM: 3.6,
    note: '两排背靠背成组、各自朝外的观众通道；灯架只在夜间活动（原话含「夜」）时触发。',
  }),
  zone({
    id: 'zone-food-stalls', label: '餐饮摊位', category: 'commercial', ...COMMERCE,
    aliases: ['小吃', '美食', '餐车', '食品', '即食', '烧烤', '餐饮摊', '美食摊', '美食摊位', '饮品', '咖啡', '冰淇淋', '出餐', '食品制作', '餐饮制作', '地方美食', '试吃'],
    unit: unit('food-stall', [1, 4], {
      variants: {
        fest: { composition: 'food-stall-fest', label: '餐饮摊位' },
        kiosk: { composition: 'food-kiosk', label: '售卖亭' },
        drinks: { composition: 'drinks-stall', label: '茶摊' },
        truck: { composition: 'food-truck', label: '餐车' },
        coffee: { composition: 'coffee-truck', label: '咖啡车' },
        icecream: { composition: 'ice-cream-stall', label: '冰淇淋亭' },
      },
    }),
    components: [
      c('handwash', true, perUnit(4), 'back-edge', 'front'),
      c('recycle-point', true, atLeast(1, { ceilDiv: [{ count: 'units' }, 8] }), 'front-edge', 'front'),
      c('bin', false, perUnit(4), 'perimeter', 'inward'),
      c('sink', false, 1, 'back-edge', 'front'),
      c('fridge', false, 1, 'back-edge', 'front'),
    ],
    ground: { kind: 'modules', role: 'ground-mat', scope: 'front', stripM: 3 },
    insetM: 1, params: [
      countParam(120, '摊数按就餐需求可调；排距 4 m = 3 m 顾客排队面 + 1 m 作业面，设计假设。', '餐饮摊数量'),
      spatialParam('gapM', 1, '相邻餐饮摊左右之间的净距（米）。'),
      spatialParam('rowGapM', 4, '前后两排餐饮摊之间的净距（米）；缺省 4 m = 3 m 顾客排队面 + 1 m 作业面。'),
      spatialParam('insetM', 1, '餐饮摊内容离分区边的内部退距（米）。'),
    ],
    capacity: { kind: 'count', role: 'food-stall', label: '餐饮摊' },
    minM2: 20, m2PerUnit: 14, minSideM: 5.5,
    note: '顾客排队面与作业面分开；水电与火源条件未给，不编造接驳，回执里列缺口。',
  }),
  zone({
    id: 'zone-exhibition', label: '展示展位', category: 'commercial', ...SHOW,
    aliases: ['展位', '展台', '展架', '展陈', '展示', '展览', '展会', '博览', '标准展位', '光地展位', '特展', '特装', '序厅', '专题展陈', '机构展位', '企业展位', '企业标展', '科技展台', '海报', '展板', '设备展示'],
    unit: unit('booth-large', [0.6, 3.5], {
      variants: {
        standard: { composition: 'booth-standard', label: '标准展位' },
        open: { composition: 'booth-open', label: '开放摊位' },
        chalet: { composition: 'chalet', label: '市集木屋' },
      },
    }),
    components: [
      c('display-board', false, perUnit(3), 'perimeter', 'inward'),
      c('table-module', false, perUnit(6), 'back-edge', 'front'),
    ],
    ground: { kind: 'modules', role: 'ground-mat', scope: 'front', stripM: 2.5 },
    insetM: 1.2, params: [countParam(300, '展位数按展商数可调。')],
    capacity: { kind: 'count', role: 'booth-large', label: '展位' },
    minM2: 16, m2PerUnit: 20, minSideM: 4,
  }),
  zone({
    id: 'zone-brand', label: '品牌互动', category: 'commercial', ...SHOW,
    aliases: ['品牌', '品牌展示', '品牌互动', '赞助', '互动', '路演', '发布', '体验区'],
    unit: unit('booth-open', [2, 5], { variants: { large: { composition: 'booth-large', label: '大展位' }, tent: { composition: 'tent', label: '快搭帐篷' } } }),
    components: [c('photo-backdrop', false, 1, 'back-edge', 'front'), c('banner', false, 2, 'near-front-left', 'front'), c('sign', true, 1, 'near-front-right', 'front')],
    strategy: 'scatter', insetM: 1.5, params: [countParam(40, '展位组数按赞助商数可调。')],
    capacity: { kind: 'count', role: 'booth-open', label: '展位' },
    minM2: 25, m2PerUnit: 40, minSideM: 6,
  }),
  zone({
    id: 'zone-photo', label: '合影打卡', category: 'commercial', ...SHOW,
    aliases: ['合影', '打卡', '拍照', '照相', '摄影', '网红', '拍摄', '签名', '见面'],
    components: [
      c('photo-backdrop', true, 1, 'back-edge', 'front'),
      c('stanchion-retractable', false, 4, 'perimeter', 'along-edge', 1.5),
      c('sign', false, 1, 'near-front-left', 'front'),
    ],
    strategy: 'single', insetM: 0.5,
    capacity: { kind: 'count', role: 'photo-backdrop', label: '打卡点' },
    minM2: 12, minSideM: 3.5,
    note: '背景板前留 3 m 拍摄距离，等候位在侧面、不穿镜头。',
  }),
  zone({
    id: 'zone-merch', label: '周边售卖', category: 'commercial', ...COMMERCE,
    aliases: ['周边', '纪念品', '礼品', '商品售卖', '完赛物资', '奖牌领取'],
    unit: unit('merch-stand', [0.6, 3], { variants: { booth: { composition: 'booth-standard', label: '标准摊位' } } }),
    components: [c('sign', true, 1, 'near-front-left', 'front'), c('stanchion-retractable', false, 2, 'front-edge', 'along-edge', 2)],
    strategy: 'rows', insetM: 1, params: [countParam(30, '售卖架数按人流可调。')],
    capacity: { kind: 'count', role: 'merch', label: '售卖架' },
    minM2: 6, m2PerUnit: 8, minSideM: 3,
  }),
  zone({
    id: 'zone-media', label: '媒体直播', category: 'commercial', ...SERVICE,
    aliases: ['媒体', '采访', '直播', '转播', '新闻', '摄像', '机位'],
    components: [
      c('tent', false, 1, 'center'),
      c('workstation', true, atLeast(2, { ceilDiv: [{ area: 'net' }, 40] }), 'back-edge', 'front'),
      c('camera', true, 2, 'perimeter', 'inward'),
      c('sign', true, 1, 'near-front-left', 'front'),
    ],
    strategy: 'rows', insetM: 1,
    capacity: { kind: 'count', role: 'workstation', label: '工位' },
    minM2: 20, minSideM: 4.5,
  }),

  /* ------------------------------- 活动后台 ------------------------------- */
  zone({
    id: 'zone-backstage', label: '嘉宾接待', category: 'backstage', semantic: 'vip', purpose: 'service',
    aliases: ['后台', '嘉宾', '艺人接待', 'VIP', '贵宾', '主讲人休息', '讲者准备', '评委交流', '主创准备', '国际接待', '制作后台', '排练'],
    components: [
      c('tent', false, atLeast(1, { ceilDiv: [{ area: 'core' }, 60] }), 'center'),
      c('lounge-set', true, atLeast(1, { ceilDiv: [{ area: 'net' }, 40] })),
      c('workstation', false, 2, 'back-edge', 'front'),
      c('sign', true, 1, 'near-front-left', 'front'),
      c('podium', false, 1),
    ],
    strategy: 'rows', insetM: 1.5,
    capacity: { kind: 'count', role: 'lounge-set', label: '接待座组' },
    minM2: 24, minSideM: 5,
    note: '与公众分离，接后台道路；领奖台只在活动含颁奖时触发。',
  }),
  zone({
    id: 'zone-changing', label: '更衣化妆', category: 'backstage', semantic: 'vip', purpose: 'service',
    aliases: ['更衣', '化妆', '服装', '道具', 'Cosplay', '演职准备', '乐器存放', '服装挂架'],
    unit: unit('changing-room', [0.5, 2.5], { variants: { tent: { composition: 'tent', label: '快搭帐篷' }, quiet: { composition: 'quiet-room', label: '静室' } } }),
    components: [c('workstation', false, perUnit(2), 'back-edge', 'front'), c('locker-bank', false, perUnit(2), 'back-edge', 'front'), c('pallet-stack', false, 1, 'back-edge')],
    insetM: 1, params: [countParam(30, '更衣间数按演职人数可调。')],
    capacity: { kind: 'units', perUnit: 1, label: '更衣间' },
    minM2: 16, m2PerUnit: 18, minSideM: 4.5,
  }),
  zone({
    id: 'zone-interpretation', label: '同传', category: 'backstage', ...SERVICE,
    aliases: ['同传', '同声传译', '翻译'],
    components: [c('interpretation-booth', true, { ceilDiv: [{ area: 'core' }, 12] }), c('workstation', true, 1, 'back-edge', 'front')],
    strategy: 'rows', insetM: 1,
    capacity: { kind: 'count', role: 'interpretation-booth', label: '同传间' },
    minM2: 12, minSideM: 3.5,
    note: '同传箱目录里没有：这一区在补上真实设备前如实记「未完成」，不拿普通桌子冒充。',
  }),
  zone({
    id: 'zone-office', label: '办公指挥', category: 'backstage', ...SERVICE,
    aliases: ['办公', '办公室', '主办服务', '展商服务', '摊主服务', '员工签到', '指挥', '活动指挥', '导播', '控制', '放映控制', '裁判计时', '灯光控制', '调音台', '管理', '工作人员', '员工休息', '志愿者', '活动管理'],
    components: [
      c('office', true, 1),
      c('control-room', false, 1),
      c('workstation', true, 3, 'front-edge', 'front'),
      c('distro', false, 1, 'back-edge', 'front'),
      c('golf-cart', false, 1, 'near-front-right'),
    ],
    strategy: 'rows', insetM: 1.5,
    capacity: { kind: 'count', role: 'workstation', label: '工位' },
    minM2: 45, minSideM: 7, access: { sides: 'front-back', minClearM: 4 },
  }),
  zone({
    id: 'zone-foh', label: '调音控制', category: 'backstage', ...SERVICE,
    aliases: ['调音', '灯光', '音控', 'FOH', '舞台控制', '控台', '延时音响'],
    components: [
      c('tent', false, 1, 'center'),
      c('workstation', true, 3, 'back-edge', 'front'),
      c('speaker', false, 2, 'back-edge', 'front'),
      c('distro', false, 1, 'back-edge', 'front'),
      c('jersey-barrier', false, 2, 'front-edge', 'along-edge'),
    ],
    strategy: 'rows', insetM: 1,
    capacity: { kind: 'count', role: 'workstation', label: '工位' },
    minM2: 25, minSideM: 5,
  }),

  /* ------------------------------- 后勤保障 ------------------------------- */
  zone({
    id: 'zone-logistics', label: '仓储装卸', category: 'logistics', semantic: 'loading', purpose: 'service',
    aliases: ['后勤', '仓储', '货运', '装卸', '收货', '补货', '物资', '仓库', '空箱', '包装', '样品存放', '器材存放', '布撤展', '货运交接', '舞台装卸', '龙舟停放', '器材检查', '苗木暂存', '补花养护', '浇灌', '藏品交接', '安装调试', '安装维护', '酒桶更换', '组装'],
    components: [
      c('storage-container', false, atLeast(1, { ceilDiv: [{ area: 'core' }, 150] }), 'back-edge', 'front'),
      c('pallet-stack', true, atLeast(2, { ceilDiv: [{ area: 'net' }, 25] })),
      c('forklift', false, 1, 'near-front-right'),
      c('van', false, 1, 'near-front-left'),
      c('sign', true, 1, 'near-front-left', 'front'),
    ],
    strategy: 'rows', insetM: 1.5,
    capacity: { kind: 'count', role: 'pallet', label: '托盘位' },
    minM2: 40, minSideM: 7, access: { sides: 'front-back', minClearM: 5 },
    note: '门口留 5 m 操作面接后勤道路；与公众区分离。',
  }),
  zone({
    id: 'zone-catering', label: '备餐清洗', category: 'logistics', ...SERVICE,
    aliases: ['备餐', '清洗', '冷藏', '厨房', '杯具清洗', '酒桶冷藏', '污水收集'],
    components: [
      c('prep-counter', true, atLeast(2, { ceilDiv: [{ area: 'net' }, 15] })),
      c('sink', true, 1),
      c('fridge', false, 1, 'back-edge', 'front'),
      c('freezer', false, 1, 'back-edge', 'front'),
      c('handwash', true, 1, 'front-edge', 'front'),
      c('water-tank', false, 1, 'back-edge', 'front'),
    ],
    strategy: 'rows', insetM: 1,
    capacity: { kind: 'count', role: 'table-folding', label: '备餐台' },
    minM2: 16, minSideM: 4,
    note: '给排水接驳未给；污水收集罐目录里没有，回执里列缺口。',
  }),
  zone({
    id: 'zone-waste', label: '垃圾分类', category: 'logistics', ...SERVICE,
    aliases: ['垃圾', '回收', '分类', '废弃物', '空桶', '厨余', '保洁'],
    components: [c('dumpster', true, atLeast(1, { ceilDiv: [{ area: 'core' }, 40] })), c('recycle-point', true, atLeast(2, { ceilDiv: [{ area: 'net' }, 20] })), c('water-tank', false, 1)],
    strategy: 'rows', insetM: 1,
    capacity: { kind: 'count', role: 'dumpster', label: '垃圾箱' },
    minM2: 12, minSideM: 3.5, access: { minClearM: 3.5 },
  }),
  zone({
    id: 'zone-power', label: '供电保障', category: 'logistics', ...SERVICE,
    aliases: ['发电', '供电', '配电', '电力', '检修', '电源', '储能', '充电'],
    components: [
      c('generator', true, atLeast(1, { ceilDiv: [{ area: 'core' }, 60] })),
      c('generator-trailer', false, 1),
      c('distro', true, atLeast(2, { mul: [{ count: 'generator' }, 2] }), 'front-edge', 'front'),
      c('fuel-cube', false, 1, 'back-edge', 'front'),
      c('jersey-barrier', false, 2, 'front-edge', 'along-edge'),
    ],
    strategy: 'rows', insetM: 1.5,
    capacity: { kind: 'count', role: 'generator', label: '发电机组' },
    minM2: 20, minSideM: 4.5,
    note: '用电负荷未给，机组数按面积估是设计假设。',
  }),

  /* ------------------------------- 交通连接 ------------------------------- */
  zone({
    id: 'zone-parking', label: '停车', category: 'traffic', semantic: 'parking', purpose: 'service', shape: 'facility',
    aliases: ['停车', '车位', '停车场', '大巴停放', '车辆停放'],
    unit: unit('parking-bay', [0.2, 5.5]),
    components: [c('sign', false, 1, 'near-front-left', 'front')],
    insetM: 0.5, params: [countParam(300, '车位数按车辆需求可调；每车位 3×3 m 含 5.5 m 通道是设计假设。')],
    capacity: { kind: 'units', perUnit: 1, label: '车位' },
    minM2: 30, m2PerUnit: 13, minSideM: 9, access: { minClearM: 6 },
    note: '只排车位与通道；车辆转弯包络与承载未实现，不报车辆通行通过。',
  }),
  zone({
    id: 'zone-bike', label: '自行车停放', category: 'traffic', semantic: 'parking', purpose: 'service',
    aliases: ['自行车', '非机动车', '单车', '停车换乘'],
    unit: unit('bike-rack', [0.6, 1.8]),
    components: [c('sign', false, 1, 'near-front-left', 'front')],
    insetM: 0.5, params: [countParam(100, '车架数按需求可调；每架 5 位取自「五环自行车架」。')],
    capacity: { kind: 'units', perUnit: 5, label: '自行车位' },
    minM2: 8, m2PerUnit: 4.5, minSideM: 3,
  }),
  zone({
    id: 'zone-dropoff', label: '上下客', category: 'traffic', semantic: 'loading', purpose: 'service', shape: 'keep-clear',
    aliases: ['上下客', '落客', '接驳', '退赛接驳', '出租车', '落车', '上客'],
    components: [c('sign', true, 1, 'near-front-left', 'front'), c('jersey-barrier', false, 2, 'back-edge', 'along-edge')],
    insetM: 0, surface: { m2PerPerson: 1, label: '候车人数' },
    capacity: { kind: 'area-density', m2PerPerson: 1, label: '候车人数' },
    minM2: 30, m2PerPerson: 1, minSideM: 6, access: { sides: 'front-back', minClearM: 6 },
    note: '保持畅通的上下客面，不摆家具；接车辆道路。',
  }),

  zone({
    id: 'zone-coffee-break', label: '茶歇酒会', category: 'visitor', ...PEOPLE,
    aliases: ['茶歇', '酒会', '茶歇酒会', '交流酒会', '洽谈酒会', '招待'],
    unit: unit('bar-seat', [1.5, 2.5], { variants: { cafe: { composition: 'dining-cafe', label: '咖啡桌四人座' }, lounge: { composition: 'bar-lounge', label: '遮阳休息座' } } }),
    components: [
      c('bar-counter', true, atLeast(1, { ceilDiv: [{ count: 'units' }, 4] }), 'back-edge', 'front'),
      c('cocktail-bar', false, 1, 'back-edge', 'front'),
      c('recycle-point', true, 1, 'near-front-right', 'front'),
      c('bin', false, 1, 'near-front-left', 'front'),
    ],
    strategy: 'scatter', insetM: 1.5, params: [countParam(60, '吧桌数按同时在场人数可调；站立容量按每桌 4 位估，是设计假设。')],
    capacity: { kind: 'units', perUnit: 4, label: '站位' },
    minM2: 30, m2PerUnit: 10, m2PerPerson: 1.4, minSideM: 5,
    note: '排队取餐面与交谈面分开；吧台在背面、朝向交谈区。',
  }),

  /* ------------------------------- 应急隔离 ------------------------------- */
  zone({
    id: 'zone-evac', label: '疏散集结', category: 'emergency', shape: 'keep-clear', ...SERVICE,
    aliases: ['疏散', '集结点', '集合点', '应急', '应急通行', '紧急疏散'],
    components: [c('evac-point', true, 1, 'near-front-left', 'front')],
    insetM: 0, surface: { m2PerPerson: 0.8, label: '集结人数' },
    params: [densityParam(0.8, 0.5, '集结密度每人 0.8 m² 是设计假设，不是疏散认证口径。')],
    capacity: { kind: 'area-density', m2PerPerson: 0.8, label: '集结人数' },
    minM2: 20, m2PerPerson: 0.8, minSideM: 4.5,
    note: '只落集合点标识；范围保持畅通，不相容设施不得侵入。',
  }),
  zone({
    id: 'zone-keepclear', label: '保持畅通', category: 'emergency', shape: 'keep-clear', ...SERVICE,
    aliases: ['操作隔离', '隔离', '禁入', '警戒', '缓冲', '台前缓冲', '保持畅通', '消防通道'],
    insetM: 0,
    capacity: { kind: 'none', label: '不设容量' },
    minM2: 6, minSideM: 2,
  }),

  /* ------------------------------- 内容：舞台与观演 ------------------------------- */
  zone({
    id: 'zone-stage', label: '舞台', category: 'content', semantic: 'stage', purpose: 'performance',
    aliases: ['舞台', '演出', '表演', '主舞台', '副舞台', '演艺舞台', '发布舞台', '中心舞台', '嘉宾舞台', '戏台', '主演出', 'T台', '小型演出', '映前介绍'],
    unit: unit('stage-small', [0.2, 3], { variants: { festival: { composition: 'stage-festival', label: '主舞台' }, deck: { composition: 'stage-deck', label: '舞台模块' }, opera: { composition: 'opera-stage', label: '戏台' } } }),
    components: [
      c('lectern', false, 1),
      c('led-screen', false, 1, 'back-edge', 'front'),
      c('speaker', true, 2),
      c('line-array', false, 2),
      c('dj-booth', false, 1),
    ],
    strategy: 'rows', insetM: 0.5,
    params: [countParam(4, '舞台组数：缺省变体每组 6 m 宽，两组并排约 12 m。')],
    capacity: { kind: 'count', role: 'stage-small', label: '舞台' },
    minM2: 40, m2PerUnit: 48, minSideM: 6.8, access: { sides: 'front-back', minClearM: 3 },
    note: '舞台台面是承托层，讲台 / 大屏 / 音箱站在台上；台前与后台分离，后台接后勤道路。',
  }),
  zone({
    id: 'zone-screen', label: '露天银幕', category: 'content', semantic: 'stage', purpose: 'performance',
    aliases: ['露天银幕', '放映', '放映区', '露天电影', '观影银幕'],
    components: [c('led-screen', true, 1, 'back-edge', 'front'), c('speaker', true, 2), c('projector', false, 1, 'near-front-left'), c('screen-truck', false, 1)],
    strategy: 'single', insetM: 0.5,
    capacity: { kind: 'count', role: 'led-screen', label: '银幕' },
    minM2: 20, m2PerUnit: 30, minSideM: 7, access: { sides: 'front-back', minClearM: 3 },
    note: '只落银幕、音箱与放映位，不搭舞台；观众坐席另由「坐席观演」配方排在正面。',
  }),
  zone({
    id: 'zone-seated', label: '坐席观演', category: 'content', semantic: 'audience', purpose: 'audience',
    aliases: ['坐席', '座椅', '观众坐席', '观演坐席', '看台', '观众坐席区', '坐席观演', '观影', '观众'],
    unit: unit('class-seat', [0.43, 0.7], {
      variants: { bleacher: { composition: 'seat-row', label: '观众看台' }, tier: { composition: 'seat-tier', label: '站席看台' } },
      aisles: { centerWidthM: 1.5, crossWidthM: 1.2, crossEveryRows: 10 },
    }),
    components: [c('accessible-viewing', false, 1, 'near-front-left'), c('bin', false, perUnit(40), 'perimeter', 'inward')],
    insetM: 1.5, facing: 'back', params: [
      countParam(2000, '座位数 = 同时观演人数；每张椅子的占地按目录里的真实尺寸算。', '座位数量'),
      spatialParam('gapM', 0.43, '相邻座位左右之间的净距（米）。'),
      spatialParam('rowGapM', 0.7, '前后两排座位之间的净距（米）。'),
      spatialParam('aisleM', 1.5, '观众席中间那条纵向通道的净宽（米）。'),
      spatialParam('insetM', 1.5, '座位区内容离分区边的内部退距（米）。'),
    ],
    capacity: { kind: 'count', role: 'chair', label: '座位' },
    quantity: 'seats',
    minM2: 20, m2PerUnit: 1.4, m2PerPerson: 1.4, minSideM: 4.5,
    note: '面向舞台（舞台在 seating 区背面一侧）；最后一排也接入道路；无障碍观演台可选。',
  }),
  zone({
    id: 'zone-standing', label: '站立观演', category: 'content', semantic: 'audience', purpose: 'audience', shape: 'activity-surface',
    aliases: ['站立', '站席', '站立观演', '站立观众', '观演', '观赛', '观看', '台前', '前场', '沿线观演', '岸上观赛'],
    components: [c('crowd-barrier', false, { ceilDiv: [{ area: 'core' }, 60] }, 'front-edge', 'along-edge'), c('bin', false, atLeast(1, { ceilDiv: [{ area: 'net' }, 300] }), 'perimeter', 'inward')],
    insetM: 0.5, surface: { m2PerPerson: 1, label: '站立人数' },
    params: [densityParam(1, 0.5, '站立观演每人 1 m² 净面积是设计假设；密集时可到 0.5。')],
    capacity: { kind: 'area-density', m2PerPerson: 1, label: '站立人数' },
    minM2: 40, m2PerPerson: 1.1, minSideM: 6,
    note: '净活动面扣掉障碍和通路后按密度算容量；不放虚构人群实体冒充容量。',
  }),
  zone({
    id: 'zone-assembly', label: '集结候场', category: 'content', ...PEOPLE, shape: 'activity-surface',
    aliases: ['集结', '分区集结', '检录', '热身', '候场', '集合', '队伍检录', '布展集结', '巡游集结', '准备'],
    components: [c('sign', true, 1, 'near-front-left', 'front'), c('stanchion-retractable', false, atLeast(2, { ceilDiv: [{ area: 'net' }, 40] }), 'perimeter', 'along-edge', 2)],
    insetM: 0.5, surface: { m2PerPerson: 1, label: '集结人数' },
    params: [densityParam(1, 0.5, '集结密度每人 1 m² 净面积是设计假设。')],
    capacity: { kind: 'area-density', m2PerPerson: 1, label: '集结人数' },
    minM2: 30, m2PerPerson: 1.1, minSideM: 5,
  }),
  zone({
    id: 'zone-forum', label: '论坛会议', category: 'content', ...PEOPLE,
    aliases: ['论坛', '圆桌', '分论坛', '平行论坛', '研讨', '沙龙', '会议', '会场', '峰会', '讲座', '学术交流', '技术论坛', '投资洽谈', '商务会谈', '签约', '洽谈', '对接', '社团交流', '艺术家交流', '项目创投', '映后交流'],
    unit: unit('class-8', [1, 1.2], {
      variants: {
        group6: { composition: 'class-6', label: '六人课桌组' },
        theatre: { composition: 'class-seat', label: '座位' },
        boardroom: { composition: 'dining-round-10', label: '圆桌十人' },
      },
    }),
    components: [
      { ...c('lectern', false, 1, 'back-edge', 'front'), standoffM: 2.5 },
      { ...c('led-screen', false, 1, 'back-edge', 'front'), standoffM: 3.6 },
      c('sign', true, 1, 'near-front-left', 'front'),
      c('water-refill', false, 1, 'near-front-right', 'front'),
    ],
    insetM: 1.5, facing: 'back', reserveBackM: 3, params: [countParam(120, '组数按参会人数可调；课堂式每组 8 座，圆桌变体每组 10 座。')],
    capacity: { kind: 'units', perUnit: 8, label: '座位' },
    minM2: 30, m2PerUnit: 12, m2PerPerson: 1.8, minSideM: 5,
  }),
  zone({
    id: 'zone-workshop', label: '手作课堂', category: 'content', ...PEOPLE,
    aliases: ['手作', '课堂', '工作坊', '体验课', '培训', '教学', '亲子种植', '花艺课堂', '非遗工坊', '非遗演示', '手作体验', '创作工坊', '科普', '亲子互动', '包粽', '香囊', '制作'],
    unit: unit('class-6', [1.2, 1.6], { variants: { group8: { composition: 'class-8', label: '八人课桌组' } } }),
    components: [
      { ...c('prep-counter', true, 1, 'back-edge', 'front'), standoffM: 1.2 },
      { ...c('lectern', false, 1, 'back-edge', 'front'), standoffM: 1.2 },
      c('pallet-stack', true, 2, 'right-edge', 'inward'),
      c('recycle-point', true, 1, 'left-edge', 'inward'),
      c('sign', true, 1, 'near-front-left', 'front'),
    ],
    insetM: 1.5, facing: 'back', reserveBackM: 2.5, params: [countParam(60, '组数按同时上课人数可调；每组 6–8 人。')],
    capacity: { kind: 'units', perUnit: 6, label: '座位' },
    minM2: 24, m2PerUnit: 10, m2PerPerson: 2, minSideM: 5.5,
    note: '演示台在背面、面向学员；材料从侧后补给。',
  }),
  zone({
    id: 'zone-demo', label: '演示体验', category: 'content', ...SHOW,
    aliases: ['演示', '体验', '开发者体验', '数字互动', '沉浸', '设备演示', '互动体验', '试玩', '游戏试玩', '电竞', '桌游', '民俗体验'],
    components: [c('tent', false, 1, 'center'), c('workstation', true, atLeast(2, { ceilDiv: [{ area: 'net' }, 30] })), c('sign', true, 1, 'near-front-left', 'front'), c('bin', false, 1)],
    strategy: 'scatter', insetM: 1,
    capacity: { kind: 'count', role: 'workstation', label: '体验位' },
    minM2: 20, minSideM: 4.5,
  }),
  zone({
    id: 'zone-flower', label: '花卉展示', category: 'content', ...SHOW, shape: 'display',
    aliases: ['花境', '花园', '主题花园', '花卉', '花艺', '盆景', '苗木', '温室', '园艺', '绿植', '品种展示', '花艺装置', '科普花园'],
    unit: unit('planter-box', [0.8, 1.6], { variants: { group: { composition: 'plant-group', label: '盆栽组合' } } }),
    components: [c('display-board', false, perUnit(4), 'perimeter', 'inward'), c('hedge', false, { ceilDiv: [{ area: 'core' }, 80] }, 'perimeter', 'along-edge'), c('water-tank', false, 1, 'back-edge', 'front')],
    insetM: 1, params: [countParam(200, '花箱数按展示规模可调；养护通道 1.6 m 是设计假设。')],
    capacity: { kind: 'count', role: 'planter', label: '花箱' },
    minM2: 20, m2PerUnit: 5, minSideM: 3.5,
    note: '缺植物不得只铺色块结案：花箱 / 盆栽是必需件。',
  }),
  zone({
    id: 'zone-art', label: '艺术装置', category: 'content', ...SHOW, shape: 'display',
    aliases: ['装置', '公共艺术', '影像艺术', '夜游装置', '主题布景', '沉浸体验'],
    components: [c('art-installation', true, { ceilDiv: [{ area: 'core' }, 150] }), c('display-board', true, 1, 'near-front-left', 'front'), c('crowd-barrier', false, { ceilDiv: [{ area: 'core' }, 60] }, 'perimeter', 'along-edge')],
    strategy: 'scatter', insetM: 1,
    capacity: { kind: 'count', role: 'display-board', label: '展签' },
    minM2: 20, minSideM: 4.5,
    note: '艺术装置每件都不同，物料库没有现成件——这一区在用户补上实际装置前如实记「未完成」。',
  }),
  zone({
    id: 'zone-camping', label: '露营', category: 'content', ...PEOPLE,
    aliases: ['露营', '营地', '帐篷区', '住宿'],
    unit: unit('bell-tent', [2, 1.5], { variants: { yurt: { composition: 'yurt', label: '蒙古包' }, dome: { composition: 'dome-tent', label: '圆顶帐篷' } } }),
    components: [c('bin', false, perUnit(6), 'perimeter', 'inward'), c('water-refill', false, 1, 'near-front-right', 'front')],
    insetM: 1.5, params: [countParam(80, '帐篷数按露营人数可调。')],
    capacity: { kind: 'units', perUnit: 2, label: '床位' },
    minM2: 50, m2PerUnit: 36, minSideM: 7,
  }),
  zone({
    id: 'zone-rides', label: '游艺设施', category: 'content', ...PEOPLE,
    aliases: ['游艺', '亲子游艺', '充气城堡', '旋转木马', '嘉年华', '游乐', '滑梯', '镜子迷宫', '蹦床', '套圈', '互动游戏'],
    unit: unit('bouncy-castle', [3, 3], { variants: { carousel: { composition: 'carousel', label: '旋转木马' }, maze: { composition: 'mirror-maze', label: '镜子迷宫' }, trampoline: { composition: 'trampoline', label: '蹦床' } } }),
    components: [c('stanchion-retractable', false, 4, 'perimeter', 'along-edge', 2), c('sign', true, 1, 'near-front-left', 'front'), c('bin', false, 1)],
    strategy: 'scatter', insetM: 2, params: [countParam(10, '设施数按亲子游艺规模可调。')],
    capacity: { kind: 'count', role: 'bouncy-castle', label: '游艺设施' },
    minM2: 30, m2PerUnit: 45, minSideM: 7,
  }),

  /* ------------------------------- 沿线 / 专项 ------------------------------- */
  zone({
    id: 'zone-aid', label: '沿线补给', category: 'logistics', ...SERVICE,
    aliases: ['补给', '沿线补给', '食品补给', '补给站', '降温', '恢复', '换轮站', '维修'],
    components: [
      c('feed-station', true, atLeast(1, { ceilDiv: [{ area: 'net' }, 30] }), 'center', 'front'),
      c('water-refill', true, atLeast(1, { ceilDiv: [{ area: 'net' }, 20] }), 'center', 'front'),
      c('table-folding', false, 1, 'back-edge', 'front'),
      c('recycle-point', true, 1, 'near-front-right', 'front'),
      c('bin', false, 1, 'near-front-left', 'front'),
    ],
    strategy: 'rows', insetM: 1,
    capacity: { kind: 'count', role: 'feed-station', label: '补给位' },
    minM2: 12, minSideM: 3.5,
    note: '沿路线侧放，不压通行廊道；数量对应赛段需求。',
  }),
  zone({
    id: 'zone-race-gate', label: '起终点', category: 'content', ...PEOPLE, shape: 'activity-surface',
    aliases: ['起跑', '起点', '终点', '冲线', '起终点', '计时', '评审计分', '颁奖'],
    components: [
      c('gantry', true, 1, 'back-edge', 'front'),
      c('sign', true, 1, 'near-front-right', 'front'),
      c('crowd-barrier', false, atLeast(4, { ceilDiv: [{ area: 'core' }, 40] }), 'perimeter', 'along-edge'),
      c('podium', false, 1, 'near-front-right'),
      c('speaker', true, 2),
    ],
    insetM: 0.5, surface: { m2PerPerson: 1, label: '集结人数' },
    capacity: { kind: 'area-density', m2PerPerson: 1, label: '集结人数' },
    minM2: 60, m2PerPerson: 1.2, minSideM: 9, access: { sides: 'front-back', minClearM: 4 },
  }),
  zone({
    id: 'zone-boat-launch', label: '登舟点', category: 'content', semantic: 'loading', purpose: 'service', shape: 'site-dependent',
    aliases: ['登舟', '下水', '上岸', '离舟', '码头', '登舟点', '下水登舟', '上岸离舟', '救援作业'],
    components: [c('dragon-boat', true, { ceilDiv: [{ area: 'core' }, 60] }), c('crowd-barrier', false, atLeast(2, { ceilDiv: [{ area: 'core' }, 30] }), 'perimeter', 'along-edge'), c('sign', true, 1, 'near-front-left', 'front'), c('lifebuoy', false, 2)],
    strategy: 'rows', insetM: 1,
    capacity: { kind: 'count', role: 'dragon-boat', label: '龙舟' },
    minM2: 40, minSideM: 9, access: { sides: 'front-back', minClearM: 4 },
    note: '依赖岸线位置：岸线未确认时保持待核对，只出候选。',
  }),
  zone({
    id: 'zone-water', label: '比赛水域', category: 'content', shape: 'site-dependent', ...SERVICE,
    aliases: ['水域', '比赛水域', '赛道水域', '游泳', '水面', '涉水'],
    insetM: 0,
    capacity: { kind: 'none', label: '不设容量' },
    minM2: 100, minSideM: 10,
    note: '水面范围独立，通用路由不得跨水走捷径；条件未确认保持待核对。',
  }),
  zone({
    id: 'zone-kite', label: '放飞区', category: 'content', ...PEOPLE, shape: 'activity-surface',
    aliases: ['放飞', '风筝放飞', '专业放飞', '大型风筝', '竞技比赛', '群众放飞', '亲子放飞', '夜光放飞', '风筝组装'],
    components: [c('sign', true, 1, 'near-front-left', 'front'), c('crowd-barrier', false, { ceilDiv: [{ area: 'core' }, 50] }, 'front-edge', 'along-edge')],
    insetM: 1, surface: { m2PerPerson: 4, label: '放飞人数' },
    params: [densityParam(4, 1.5, '放飞区每人 4 m² 是设计假设；大型风筝另加操作隔离。')],
    capacity: { kind: 'area-density', m2PerPerson: 4, label: '放飞人数' },
    minM2: 150, m2PerPerson: 4, minSideM: 12,
  }),
  zone({
    id: 'zone-beer-hall', label: '品牌大篷', category: 'commercial', ...PEOPLE,
    aliases: ['大篷', '品牌大篷', '啤酒大篷', '精酿品鉴', '酒水', '酒吧', '啤酒售卖'],
    unit: unit('dining-long-8', [1.2, 1.6], { variants: { long12: { composition: 'dining-long-12', label: '长桌十二人' }, round: { composition: 'dining-round-8', label: '圆桌八人' } } }),
    components: [
      c('marquee', false, { ceilDiv: [{ area: 'core' }, 110] }, 'center'),
      c('bar-taps', true, atLeast(1, { ceilDiv: [{ area: 'core' }, 150] }), 'back-edge', 'front'),
      c('recycle-point', true, 1, 'near-front-left', 'front'),
      c('fridge', false, 1, 'back-edge', 'front'),
    ],
    insetM: 1.5, params: [countParam(60, '桌数按同时在座人数可调。')],
    capacity: { kind: 'units', perUnit: 8, label: '座位' },
    minM2: 60, m2PerUnit: 10, m2PerPerson: 1.4, minSideM: 9,
    note: '拉伸棚罩在长桌上方（顶棚层，不同层可叠）；污水收集罐目录里没有，回执里列缺口。',
  }),
  zone({
    id: 'zone-carpet', label: '红毯通道', category: 'traffic', shape: 'passage', ...PEOPLE,
    aliases: ['红毯', '地毯', '红地毯', '迎宾'],
    components: [c('stanchion', false, { ceilDiv: [{ area: 'core' }, 6] }, 'perimeter', 'along-edge', 2), c('photo-backdrop', false, 1, 'back-edge', 'front')],
    insetM: 0, ground: { kind: 'modules', role: 'carpet', scope: 'core' },
    surface: { m2PerPerson: 1.5, label: '通行人数' },
    capacity: { kind: 'area-density', m2PerPerson: 1.5, label: '通行人数' },
    minM2: 12, m2PerPerson: 1.5, minSideM: 2,
  }),
];

/* ------------------------------- 登记 ------------------------------- */

export const ZONE_RECIPES: ReadonlyMap<string, ZoneRecipeDef> = new Map(LIST.map(recipe => [recipe.id, recipe]));

export function zoneRecipeById(id: string): ZoneRecipeDef | undefined {
  return ZONE_RECIPES.get(id);
}

/** 分区配方用到的全部角色（单元 + 组件），给目录解析与校验用。 */
export function zoneRecipeRoles(recipe: ZoneRecipeDef): string[] {
  const roles = new Set<string>();
  for (const spec of recipe.components ?? []) roles.add(spec.role);
  return [...roles];
}

interface AliasIndexEntry { alias: string; recipeId: string }

/** 别名索引：长别名优先，避免「排队就餐」被「就餐」先认走。 */
const ALIAS_INDEX: readonly AliasIndexEntry[] = LIST
  .flatMap(recipe => [recipe.label, ...recipe.aliases].map(alias => ({ alias, recipeId: recipe.id })))
  .sort((a, b) => b.alias.length - a.alias.length);

/**
 * 把一个分区说法（「手作区」「餐饮」「签到」）认成分区配方。
 * 最长别名优先；认不出返回 null——调用方如实问，不硬套通用矩形。
 */
export function findZoneRecipeByName(name: string): ZoneRecipeDef | null {
  const text = name.trim();
  if (!text) return null;
  for (const entry of ALIAS_INDEX) {
    if (text.includes(entry.alias)) return ZONE_RECIPES.get(entry.recipeId)!;
  }
  return null;
}

/** 条件触发：满足任一条件即纳入。 */
export function conditionMet(condition: ActivityCondition | undefined, context: { rawText: string; params: Record<string, number> }): boolean {
  if (!condition) return true;
  if (condition.keywords?.some(keyword => context.rawText.includes(keyword))) return true;
  if (condition.paramAtLeast && (context.params[condition.paramAtLeast.key] ?? 0) >= condition.paramAtLeast.min) return true;
  if (condition.anyOf?.some(inner => conditionMet(inner, context))) return true;
  return false;
}
