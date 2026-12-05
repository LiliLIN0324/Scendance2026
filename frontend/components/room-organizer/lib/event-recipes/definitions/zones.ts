/**
 * 首批分区配方（R1）：Meetup 八区。
 *
 * 口径（计划 §3「什么叫分区完成」）：每种形态有自己的完成判据，不用「摆了件家具」冒充完成。
 * 面积预算（minM2 / m2PerUnit / maxShare）按 30×35 m ≈ 1,050 ㎡ 的草坪量级设，
 * 不是把 12-01 那个 11.5 万 ㎡ 的 AOI 均分。
 */

import type { ZoneRecipeDef } from '../types';

/** 签到接待：入口区，吞吐量口径，不按座位算。 */
const ZONE_CHECKIN: ZoneRecipeDef = {
  id: 'zone-checkin',
  version: 1,
  label: '签到接待',
  category: 'entry',
  semantic: 'checkin',
  purpose: 'service',
  shape: 'facility',
  aliases: ['签到', '签到处', '接待', '登记', 'checkin'],
  unit: {
    composition: 'comp-checkin-desk',
    count: { param: 'desks' },
    gapM: [1.2, 2.0],
  },
  layout: { strategy: 'rows', insetM: 0.6, facing: 'front' },
  ground: { kind: 'original' },
  access: { sides: 'front', minClearM: 2.4 },
  params: [
    {
      key: 'desks',
      label: '签到台数',
      unit: 'count',
      min: 1,
      max: 4,
      designDefault: 2,
      derivable: true,
      basis: '按同时到场峰值 ÷ 每台每小时 60 人估算；12-01 只摆了 1 台，签到 802 人明显不够',
    },
  ],
  capacity: { kind: 'units', perUnit: 20, label: '签到台吞吐' },
  area: { minM2: 12, m2PerUnit: 8, maxShare: 0.08 },
  minSideM: 4,
  note: '签到台面缺素材（counter），当前只会落展架；缺件不阻塞分区成立，但要在回执里写清',
};

/** 舞台表演：前后台分离，需要两侧接路。 */
const ZONE_STAGE: ZoneRecipeDef = {
  id: 'zone-stage',
  version: 1,
  label: '舞台表演',
  category: 'content',
  semantic: 'stage',
  purpose: 'performance',
  shape: 'facility',
  aliases: ['舞台', '主舞台', '分享', '演讲', 'stage'],
  unit: {
    composition: 'comp-stage-base',
    count: { param: 'stageUnits' },
    gapM: [2, 3],
  },
  components: [
    {
      // 背景框架：按台宽每 1.2 m 一面，最少 1 面。缺素材不影响舞台成立。
      role: 'backdrop',
      required: false,
      count: { max: [{ ceilDiv: [{ param: 'stageWidthM' }, 1.2] }, 1] },
      placement: 'back-edge',
      facing: 'front',
    },
  ],
  // inset 从 1 m 收到 0.5 m：舞台背后要留背框（1.1 m 深），台面本身就吃掉 5.6 m，
  // 按 1 m 内缩时背框必然被台面挤出去（2026-12-05 实测 7 面背框全被丢）。
  layout: { strategy: 'single', insetM: 0.5, facing: 'front' },
  ground: { kind: 'original' },
  access: { sides: 'front-back', minClearM: 6 },
  params: [
    {
      key: 'stageUnits',
      label: '舞台数量',
      unit: 'count',
      min: 1,
      max: 2,
      designDefault: 1,
      derivable: false,
      basis: 'Meetup 单舞台；双舞台只在多会场时开',
    },
    {
      key: 'stageWidthM',
      label: '台口宽度',
      unit: 'm',
      min: 4,
      max: 12,
      designDefault: 8,
      derivable: false,
      basis: '12-01 舞台平台实测 11.5×5.6 m；标准台口取 8 m，背景框架按台宽每 1.2 m 一面',
    },
  ],
  capacity: { kind: 'units', perUnit: 0, label: '舞台' },
  area: { minM2: 48, m2PerUnit: 60, maxShare: 0.18 },
  minSideM: 6,
};

/** 坐席观演：椅子按净面积极限排满，不按报名人数反推。 */
const ZONE_SEATING: ZoneRecipeDef = {
  id: 'zone-seating',
  version: 1,
  label: '坐席观演',
  category: 'visitor',
  semantic: 'audience',
  purpose: 'audience',
  shape: 'facility',
  aliases: ['观众区', '坐席', '观众席', 'seating'],
  unit: {
    composition: 'comp-chair',
    gapM: [0.1, 0.35],
    aisles: { centerWidthM: 1.2, crossWidthM: 0.9 },
  },
  layout: { strategy: 'units-grid', insetM: 0.8, facing: 'front' },
  ground: { kind: 'original' },
  access: { sides: 'front', minClearM: 2 },
  params: [],
  capacity: { kind: 'count', role: 'chair', label: '座位' },
  area: { minM2: 20, m2PerPerson: 0.6, maxShare: 0.35 },
  minSideM: 6,
  note: '12-01 只摆了 18 把椅子；本配方按净面积排满，不拿 802 报名反推座位',
};

/** 站立溢出：坐席不足时的开放麦 / 站立观众，按人均占地算容量。 */
const ZONE_STANDING: ZoneRecipeDef = {
  id: 'zone-standing',
  version: 1,
  label: '站立观众',
  category: 'visitor',
  semantic: 'audience',
  purpose: 'audience',
  shape: 'activity-surface',
  aliases: ['站立', '溢出', '开放麦', '站席', 'standing'],
  surface: { m2PerPerson: 1.2, label: '站立观众' },
  layout: { strategy: 'none', insetM: 0.5, facing: 'front' },
  ground: { kind: 'original' },
  access: { sides: 'front', minClearM: 2 },
  params: [],
  capacity: { kind: 'area-density', m2PerPerson: 1.2, label: '站立观众' },
  area: { minM2: 15, m2PerPerson: 1.2, maxShare: 0.3 },
  minSideM: 5,
  note: '开放麦 / 站立围观用；1.2 ㎡/人是宽松口径，不是安全下限',
};

/** 交流咨询：圆桌八椅，用于分享后的分组讨论。 */
const ZONE_LOUNGE: ZoneRecipeDef = {
  id: 'zone-lounge',
  version: 1,
  label: '交流咨询',
  category: 'visitor',
  semantic: 'reserved',
  purpose: 'service',
  shape: 'facility',
  aliases: ['交流', '咨询', '休息', 'networking', 'lounge'],
  unit: {
    composition: 'comp-round-table-8',
    count: { param: 'tables' },
    gapM: [1.5, 2.5],
    aisles: { centerWidthM: 1.2 },
  },
  layout: { strategy: 'scatter', insetM: 0.8, facing: 'center' },
  ground: { kind: 'original' },
  access: { sides: 'front', minClearM: 2 },
  params: [
    {
      key: 'tables',
      label: '交流圆桌数',
      unit: 'count',
      min: 1,
      max: 8,
      designDefault: 3,
      derivable: true,
      basis: '按同时在场人数的 1/8 分桌估算；每桌 8 座',
    },
  ],
  capacity: { kind: 'units', perUnit: 8, label: '交流座位' },
  area: { minM2: 20, m2PerUnit: 12, maxShare: 0.25 },
  minSideM: 5,
};

/** 品牌展示：标准摊位，展示完成 = 有摊位面 + 可停留。 */
const ZONE_BOOTH: ZoneRecipeDef = {
  id: 'zone-booth',
  version: 1,
  label: '品牌展示',
  category: 'commercial',
  semantic: 'reserved',
  purpose: 'exhibition',
  shape: 'display',
  aliases: ['摊位', '展示', '展位', '品牌', 'booth'],
  unit: {
    composition: 'comp-booth',
    count: { param: 'booths' },
    gapM: [1, 2],
  },
  layout: { strategy: 'rows', insetM: 0.6, facing: 'front' },
  ground: { kind: 'original' },
  access: { sides: 'front', minClearM: 2 },
  params: [
    {
      key: 'booths',
      label: '展位数',
      unit: 'count',
      min: 1,
      max: 6,
      designDefault: 2,
      derivable: false,
      basis: '12-01 摆了 2 个宣传册展架；品牌方数量按报名表确认后再调',
    },
  ],
  capacity: { kind: 'units', perUnit: 2, label: '展位接待' },
  area: { minM2: 12, m2PerUnit: 6, maxShare: 0.12 },
  minSideM: 4,
};

/** 合影打卡：展示形态，缺展件即未完成，但不摆假家具凑数。 */
const ZONE_PHOTO: ZoneRecipeDef = {
  id: 'zone-photo',
  version: 1,
  label: '合影打卡',
  category: 'content',
  semantic: 'reserved',
  purpose: 'service',
  shape: 'display',
  aliases: ['合影', '打卡', '拍照', 'photo'],
  components: [
    { role: 'backdrop', required: true, count: 1, placement: 'back-edge', facing: 'front' },
  ],
  layout: { strategy: 'single', insetM: 0.5, facing: 'front' },
  ground: { kind: 'original' },
  access: { sides: 'front', minClearM: 1.8 },
  params: [],
  capacity: { kind: 'units', perUnit: 0, label: '合影点' },
  area: { minM2: 8, maxShare: 0.06 },
  minSideM: 3,
  note: '只认背景框架一类真实展件；没有展件就报未完成，不摆椅子凑',
};

/** 后勤保障：垃圾点、发电机、工作人员落脚；人车共用的后勤通道在场地层，不在这里。 */
const ZONE_SERVICE: ZoneRecipeDef = {
  id: 'zone-service',
  version: 1,
  label: '后勤保障',
  category: 'logistics',
  semantic: 'loading',
  purpose: 'service',
  shape: 'keep-clear',
  aliases: ['后勤', '保障', '物料', '设备', '仓储', 'service'],
  components: [
    { role: 'bin', required: true, count: 2, placement: 'corners' },
    { role: 'generator', required: false, count: 1, placement: 'back-edge' },
    { role: 'bench', required: false, count: 1, placement: 'back-edge' },
  ],
  layout: { strategy: 'none', insetM: 0.5, facing: 'back' },
  ground: { kind: 'original' },
  access: { sides: 'front', minClearM: 2 },
  params: [],
  capacity: { kind: 'units', perUnit: 0, label: '后勤点' },
  area: { minM2: 10, maxShare: 0.06 },
  minSideM: 3,
  note: '保持畅通的分区：不相容设施不得侵入；不计座位',
};

export const ZONES: readonly ZoneRecipeDef[] = [
  ZONE_CHECKIN,
  ZONE_STAGE,
  ZONE_SEATING,
  ZONE_STANDING,
  ZONE_LOUNGE,
  ZONE_BOOTH,
  ZONE_PHOTO,
  ZONE_SERVICE,
];
