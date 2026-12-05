/**
 * 活动分区配方的组合层（R1）：一桌多椅、签到台、遮阳休息组这类可复用的「一件套」。
 *
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §4.3。
 *
 * 口径：
 * - 局部米制坐标，原点 = 组合中心，**+y = 正面**（顾客 / 观众来的方向），rotationDeg 0 = 该件正面朝 +y；
 * - 每一件的位置由**真实目录尺寸**在加载时算出（椅子拉出 0.15 m、台前留 0.2 m），不手填魔法数——
 *   目录换了模型，组合自动跟着变；compositions.test.ts 再逐件核对「同层不相压」与包络；
 * - 占地包络（compositionEnvelope）由各件旋转后的外廓求包围盒，不手填；
 * - 椅子不收进桌下：Agent 校验闸把「椅子压桌子」当硬约束，这里按拉出距离整体落在桌外。
 */

import { resolveCatalogRole } from './catalog-roles';
import type { CatalogResolution, CompositionDef, CompositionPart } from './types';

/** 椅子拉出距离：座面前沿到桌边的间隙，人能起身。 */
const CHAIR_PULL_OUT_M = 0.15;
/** 相邻两把椅子之间至少留的缝。 */
const CHAIR_GAP_M = 0.06;
/**
 * 拼桌 / 拼台之间留的缝（米）。Agent 校验闸的占地谓词（outdoorRingsOverlap）把「贴边」也算相交——
 * 两张桌的首尾完全共边会被判重叠，所以同层物件之间一律留 5 cm。
 */
export const JOINT_GAP_M = 0.05;
const MM = 1000;

const round = (value: number): number => Math.round(value * MM) / MM;

/** 角色的权威外廓（组合只用贴纸角色，加载时同步可得）。 */
function sizeOf(role: string): { width: number; depth: number } {
  const entry = resolveCatalogRole(role);
  if (entry.status === 'missing') throw new Error(`组合用到解析不到的角色 ${role}：${entry.note}`);
  return { width: entry.width, depth: entry.depth };
}

function part(role: string, slot: string, dx = 0, dy = 0, rotationDeg = 0): CompositionPart {
  return {
    role,
    slot,
    dx: round(dx),
    dy: round(dy),
    rotationDeg: ((Math.round(rotationDeg) % 360) + 360) % 360,
    required: true,
  };
}

/** 角色外廓转过 90° 的奇数倍时宽深互换。 */
export function partExtent(role: string, rotationDeg: number, catalog: CatalogResolution): { width: number; depth: number } | null {
  const entry = catalog.get(role);
  if (!entry || entry.status === 'missing') return null;
  return Math.round(rotationDeg / 90) % 2 === 0
    ? { width: entry.width, depth: entry.depth }
    : { width: entry.depth, depth: entry.width };
}

/** 圆桌：上下各 perSide 把，左右各 1 把；沿边等距摆，外侧椅超出桌面一点没关系，只要彼此不相压。 */
function diningRound(id: string, label: string, perSide: number): CompositionDef {
  const table = sizeOf('round-table');
  const chair = sizeOf('chair');
  const parts = [part('round-table', 'table')];
  const across = Math.max(table.width / 2, (perSide * (chair.width + CHAIR_GAP_M)) / 2) - chair.width / 2;
  for (let index = 0; index < perSide; index += 1) {
    const dx = perSide === 1 ? 0 : -across + (2 * across * index) / (perSide - 1);
    const dy = table.depth / 2 + CHAIR_PULL_OUT_M + chair.depth / 2;
    parts.push(part('chair', `chair-b${index + 1}`, dx, dy, 180));
    parts.push(part('chair', `chair-f${index + 1}`, dx, -dy, 0));
  }
  const sideX = table.width / 2 + CHAIR_PULL_OUT_M + chair.depth / 2;
  parts.push(part('chair', 'chair-l', -sideX, 0, 270));
  parts.push(part('chair', 'chair-r', sideX, 0, 90));
  return { id, version: 1, label, parts, capacity: perSide * 2 + 2 };
}

/** 长桌拼桌：tables 张桌首尾相接成一条，前后各 perSide 把椅子。 */
function diningLong(id: string, label: string, tables: number, perSide: number): CompositionDef {
  const table = sizeOf('table');
  const chair = sizeOf('chair');
  const parts: CompositionPart[] = [];
  for (let index = 0; index < tables; index += 1) {
    parts.push(part('table', `table-${index + 1}`, (index - (tables - 1) / 2) * (table.width + JOINT_GAP_M), 0));
  }
  const dy = table.depth / 2 + CHAIR_PULL_OUT_M + chair.depth / 2;
  const length = tables * table.width + (tables - 1) * JOINT_GAP_M;
  const pitch = Math.max(chair.width + CHAIR_GAP_M, length / perSide);
  for (let index = 0; index < perSide; index += 1) {
    const dx = (index - (perSide - 1) / 2) * pitch;
    parts.push(part('chair', `chair-b${index + 1}`, dx, dy, 180));
    parts.push(part('chair', `chair-f${index + 1}`, dx, -dy, 0));
  }
  return { id, version: 1, label, parts, capacity: perSide * 2 };
}

/**
 * 课堂 / 工作坊组（课堂式）：会议桌首尾相接成一条，seats 把椅子全坐在桌子的同一侧（−y）、面向 +y。
 * 分区正面朝讲台（layout.facing = back）时，学员全部面向讲台，没有背对讲台的人。
 * 桌子张数按「每把椅子至少 0.6 m」算：6 座、8 座都是 3 张桌（约 4.85 m）。围坐用 diningRound / diningLong。
 */
function classGroup(id: string, label: string, seats: number): CompositionDef {
  const table = sizeOf('table-module');
  const chair = sizeOf('chair');
  const pitchMin = chair.width + CHAIR_GAP_M;
  const tables = Math.max(1, Math.ceil((seats * pitchMin) / table.width));
  const parts: CompositionPart[] = [];
  for (let index = 0; index < tables; index += 1) {
    parts.push(part('table-module', `table-${index + 1}`, (index - (tables - 1) / 2) * (table.width + JOINT_GAP_M), 0));
  }
  const dy = table.depth / 2 + CHAIR_PULL_OUT_M + chair.depth / 2;
  const length = tables * table.width + (tables - 1) * JOINT_GAP_M;
  const pitch = Math.max(pitchMin, seats > 1 ? (length - chair.width) / (seats - 1) : 0);
  for (let index = 0; index < seats; index += 1) {
    parts.push(part('chair', `chair-${index + 1}`, (index - (seats - 1) / 2) * pitch, -dy, 0));
  }
  return { id, version: 1, label, parts, capacity: seats };
}

/**
 * 单件组合：摊位 / 餐车 / 帐篷这类本身就是「一件套」的东西，统一走组合口径。
 * 这里不解析尺寸：单件组合的件在原点，包络到用时按目录算——件可以是只在物料库里的模型（龙舟 / 看台），
 * 它的尺寸要等异步索引，不能在模块加载时取。
 */
function single(id: string, role: string, label: string, capacity: number, note?: string): CompositionDef {
  return { id, version: 1, label, parts: [part(role, role.replace(/-/g, ''))], capacity, ...(note ? { note } : {}) };
}

/** 一桌一椅：工位 / 办公席。桌子正面朝 +y（对外），椅子在桌后。 */
function deskWithChair(id: string, role: 'table' | 'table-module', label: string): CompositionDef {
  const desk = sizeOf(role);
  const chair = sizeOf('chair');
  const dy = desk.depth / 2 + 0.1 + chair.depth / 2;
  return {
    id,
    version: 1,
    label,
    capacity: 1,
    parts: [part(role, 'desk'), part('chair', 'chair', 0, -dy, 0)],
  };
}

/** 咖啡桌四人座：方桌四边各一把椅子。 */
function cafeTable(): CompositionDef {
  const table = sizeOf('table-cafe');
  const chair = sizeOf('chair');
  const dy = table.depth / 2 + CHAIR_PULL_OUT_M + chair.depth / 2;
  const dx = table.width / 2 + CHAIR_PULL_OUT_M + chair.depth / 2;
  return {
    id: 'dining-cafe',
    version: 1,
    label: '咖啡桌四人座',
    capacity: 4,
    parts: [
      part('table-cafe', 'table'),
      part('chair', 'chair-f', 0, -dy, 0),
      part('chair', 'chair-b', 0, dy, 180),
      part('chair', 'chair-l', -dx, 0, 270),
      part('chair', 'chair-r', dx, 0, 90),
    ],
  };
}

/**
 * 组合登记表。分区配方按 id 引用；id 稳定不随文案改。
 * capacity = 可容纳人数（座位数或使用位数），无座位语义给 0。
 */
export const COMPOSITIONS: ReadonlyMap<string, CompositionDef> = new Map(
  [
    /* ------------------------------- 就餐 ------------------------------- */
    diningRound('dining-round-8', '圆桌八人', 3),
    diningRound('dining-round-10', '圆桌十人', 4),
    diningLong('dining-long-8', '长桌八人', 1, 4),
    diningLong('dining-long-12', '长桌十二人', 2, 6),
    cafeTable(),
    { ...single('dining-table-set', 'round-table-set', '圆桌椅组合', 4, '座位数按四把椅子估，模型未逐把核对。') },
    { ...single('dining-table-parasol', 'round-table-set-parasol', '户外圆桌椅（带伞）', 4, '座位数按四把椅子估，模型未逐把核对。') },
    single('dining-picnic', 'picnic-table', '野餐桌', 6),
    single('bar-seat', 'bar-table-set', '吧桌', 4),
    single('bar-lounge', 'lounge-set', '遮阳休息座', 6),

    /* ------------------------------- 课堂 / 会议 ------------------------------- */
    classGroup('class-6', '六人课桌组', 6),
    classGroup('class-8', '八人课桌组', 8),
    single('class-seat', 'chair', '座位', 1),
    single('seat-row', 'bleacher', '观众看台', 12, '座位数是设计假设（每米看台约 2 座），模型未逐座核对。'),
    single('seat-tier', 'bleacher-tier', '站席看台', 8, '站席数是设计假设（每米站席约 2 人），模型未逐位核对。'),
    deskWithChair('workstation', 'table-module', '工位'),

    /* ------------------------------- 签到 / 接待 ------------------------------- */
    {
      id: 'checkin-desk',
      version: 1,
      label: '签到台',
      capacity: 2,
      parts: (() => {
        const desk = sizeOf('table');
        const chair = sizeOf('chair');
        const dy = desk.depth / 2 + 0.1 + chair.depth / 2;
        return [
          part('table', 'desk'),
          part('chair', 'chair-l', -desk.width / 4, -dy, 0),
          part('chair', 'chair-r', desk.width / 4, -dy, 0),
        ];
      })(),
    },
    single('accreditation-desk', 'accreditation-desk', '证件核验台', 2),
    single('work-table', 'table', '工作台', 0),
    single('prep-counter', 'table-folding', '备餐台', 0),
    single('planter-box', 'planter', '石花箱', 0),
    single('plant-group', 'plant-group', '盆栽组合', 0),
    single('queue-post', 'stanchion-retractable', '伸缩隔离柱', 0),
    single('info-booth', 'info-booth', '问询亭', 1),
    single('ticket-window', 'ticket-booth', '售票亭', 1),
    single('ticket-lane', 'turnstile', '闸机通道', 0),
    single('ticket-gate', 'turnstile-gate', '入口闸机', 0),

    /* ------------------------------- 市集 / 餐饮 ------------------------------- */
    single('booth-standard', 'booth', '标准摊位', 0),
    single('booth-striped', 'booth-striped', '条纹摊位', 0),
    single('booth-large', 'booth-large', '大展位', 0),
    single('booth-open', 'booth-open', '开放摊位', 0),
    single('chalet', 'chalet', '市集木屋', 0),
    single('food-stall', 'food-stall', '小吃摊', 0),
    single('food-stall-fest', 'food-stall-fest', '餐饮摊位', 0),
    single('food-kiosk', 'food-kiosk', '售卖亭', 0),
    single('drinks-stall', 'hot-drinks', '茶摊', 0),
    single('food-truck', 'food-truck', '餐车', 0),
    single('coffee-truck', 'coffee-truck', '咖啡车', 0),
    single('ice-cream-stall', 'ice-cream-stall', '冰淇淋亭', 0),
    single('bar-counter', 'bar-counter', '吧台', 0),
    single('beer-bar', 'bar-taps', '啤酒吧台', 0),
    single('cocktail-bar', 'cocktail-bar', '鸡尾酒吧台', 0),
    single('flower-stall', 'flower-stall', '花卉摊位', 0),
    single('craft-stall', 'craft-stall', '手工艺摊位', 0),
    single('merch-stand', 'merch', '周边售卖架', 0),
    single('game-booth', 'game-booth', '游戏摊', 0),

    /* ------------------------------- 舞台 / 会务 ------------------------------- */
    single('stage-festival', 'stage', '主舞台', 0),
    single('stage-small', 'stage-small', '小舞台', 0),
    single('stage-deck', 'stage-deck', '舞台模块', 0),
    single('lectern', 'lectern', '讲台', 1),
    single('podium', 'podium', '领奖台', 3),
    single('led-screen', 'led-screen', '大屏', 0),
    single('speaker', 'speaker', '音箱', 0),
    single('line-array', 'line-array', '线阵列音箱', 0),
    single('dj-booth', 'dj-booth', '打碟台', 1),
    single('truss-arch', 'truss-arch', '桁架拱门', 0),
    single('inflatable-arch', 'arch', '充气拱门', 0),
    single('balloon-arch', 'balloon-arch', '气球拱门', 0),
    single('camera', 'camera', '摄像机位', 0),
    single('ob-truck', 'ob-truck', '转播车', 0),

    /* ------------------------------- 帐篷 / 建筑 ------------------------------- */
    single('tent', 'tent', '快搭帐篷', 0),
    single('tent-small', 'tent-small', '遮阳帐篷', 0),
    single('dome-tent', 'dome-tent', '圆顶帐篷', 0),
    single('marquee', 'marquee', '拉伸棚', 0),
    single('bell-tent', 'bell-tent', '钟形帐篷', 2),
    single('yurt', 'yurt', '蒙古包', 4, '床位数是设计假设。'),
    single('warming-dome', 'warming-dome', '取暖穹顶', 0),
    single('cabin', 'cabin', '办公舱房', 0),
    single('office', 'office', '活动办公室', 0),
    single('control-room', 'control-room', '指挥中心', 0),
    single('changing-room', 'changing-room', '更衣室', 0),
    single('quiet-room', 'multi-faith-room', '静室', 0),

    /* ------------------------------- 服务 / 保障 ------------------------------- */
    single('first-aid-point', 'first-aid-point', '急救点', 0),
    single('first-aid-compact', 'first-aid-compact', '便携急救站', 0),
    single('medical-tent', 'tent', '医疗帐篷', 0),
    single('security-point', 'security-checkpoint', '安检点', 0),
    single('security-gate', 'security-dual', '双通道安检点', 0),
    single('toilet-unit', 'toilet', '移动厕所', 2),
    single('toilet-triple', 'toilet-3', '三格移动厕所', 3),
    single('toilet-trailer', 'toilet-trailer', '厕所拖车', 6, '厕位数是设计假设（拖车型号而异）。'),
    single('toilet-accessible', 'toilet-accessible', '无障碍厕所', 1),
    single('urinal', 'urinal', '小便舱', 1),
    single('recycle-point', 'recycle-point', '分类回收点', 0),
    single('dumpster', 'dumpster', '垃圾箱', 0),
    single('generator', 'generator', '发电机', 0),
    single('generator-trailer', 'generator-trailer', '发电机拖车', 0),
    single('distro', 'distro', '配电箱', 0),
    single('water-tank', 'water-tank', '水箱', 0),
    single('locker-bank', 'lockers', '储物柜', 6),
    single('pallet-stack', 'pallet', '托盘', 0),
    single('storage-container', 'container', '集装箱', 0),
    single('bike-rack', 'bike-rack', '自行车架', 5),
    single('parking-bay', 'parking-bay', '车位', 1),

    /* ------------------------------- 车辆 ------------------------------- */
    single('van', 'van', '厢式货车', 0),
    single('truck', 'truck', '货车', 0),
    single('coach', 'coach', '大巴', 0),
    single('ambulance', 'ambulance', '救护车', 0),
    single('forklift', 'forklift', '叉车', 0),

    /* ------------------------------- 休息 ------------------------------- */
    single('rest-bench', 'bench', '长椅', 6),
    single('rest-bench-single', 'bench-single', '单人长椅', 3),
    single('rest-beanbag', 'beanbag', '懒人沙发', 1),
    single('rest-sofa', 'sofa', '沙发', 3),
    {
      id: 'rest-shade',
      version: 1,
      label: '遮阳休息组',
      capacity: 12,
      // 长椅在帐篷下面：帐篷是顶棚层、长椅是普通层，不同层可以叠。
      parts: (() => {
        const canopy = sizeOf('tent');
        const bench = sizeOf('bench');
        const dy = bench.depth / 2 + 0.3;
        if (dy + bench.depth / 2 > canopy.depth / 2) throw new Error('遮阳休息组：帐篷放不下两条长椅');
        return [part('tent', 'tent'), part('bench', 'bench-f', 0, -dy), part('bench', 'bench-b', 0, dy)];
      })(),
    },

    /* ------------------------------- 中国节庆 ------------------------------- */
    /* -------------------------------- 游乐 -------------------------------- */
    single('bouncy-castle', 'bouncy-castle', '充气城堡', 0),
    single('carousel', 'carousel', '旋转木马', 0),
    single('mirror-maze', 'mirror-maze', '镜子迷宫', 0),
    single('slide', 'slide', '滑梯', 0),
    single('ring-toss', 'ring-toss', '套圈摊', 0),
    single('trampoline', 'trampoline', '蹦床', 0),
    single('ice-rink', 'ice-rink', '滑冰场', 0),
    single('pool', 'pool', '水池', 0),

    single('dragon-boat', 'dragon-boat', '龙舟', 10, '乘员数按 7.7 m 小龙舟估（划手 + 鼓手），是设计假设。'),
    single('opera-stage', 'opera-stage', '戏台', 0),
    single('lantern', 'lantern', '灯笼', 0),
    single('palace-lantern', 'palace-lantern', '宫灯', 0),
  ].map(composition => [composition.id, composition] as const),
);

export function compositionById(id: string): CompositionDef | undefined {
  return COMPOSITIONS.get(id);
}

export interface CompositionEnvelope {
  width: number;
  depth: number;
  /** 包络中心相对组合原点的偏移（不对称组合不为 0）。 */
  offsetX: number;
  offsetY: number;
}

/**
 * 组合占地包络：全部件按真实尺寸旋转后的包围盒（留到毫米）。
 * 有件解析不到返回 null——调用方记缺件，不拿残缺包络去排版。
 */
export function compositionEnvelope(composition: CompositionDef, catalog: CatalogResolution): CompositionEnvelope | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of composition.parts) {
    const extent = partExtent(item.role, item.rotationDeg, catalog);
    if (!extent) return null;
    minX = Math.min(minX, item.dx - extent.width / 2);
    maxX = Math.max(maxX, item.dx + extent.width / 2);
    minY = Math.min(minY, item.dy - extent.depth / 2);
    maxY = Math.max(maxY, item.dy + extent.depth / 2);
  }
  if (!Number.isFinite(minX)) return null;
  return {
    width: round(maxX - minX),
    depth: round(maxY - minY),
    offsetX: round((minX + maxX) / 2),
    offsetY: round((minY + maxY) / 2),
  };
}

/** 一个组合用到的全部角色。 */
export function compositionRoles(composition: CompositionDef): string[] {
  return composition.parts.map(item => item.role);
}
