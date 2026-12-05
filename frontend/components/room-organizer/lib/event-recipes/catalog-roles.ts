/**
 * 活动分区配方的物料角色表（R1）——配方与真实目录之间**唯一**的一张对照表。
 *
 * 计划：docs/plans/2026-12-05-event-zone-recipes-plan.md §4.1 / §8 R1。
 *
 * 口径：
 * - 配方只写角色名（booth / round-table / tent…），目录 id、贴纸 kind、手挑的变体模型都只在这里出现。
 * - 每个角色必须是仓库里**真实存在**的条目，尺寸取 `facilityFootprintSpec` 的权威外廓（模型优先），
 *   不手填数字；解析不到就如实记缺件（MissingComponent），不拿占位模型冒充。
 * - 贴纸 kind 必须与 manifest 登记一致：`scale` 是按米制占地拉伸的平面比例图（桌椅 / 摊位 / 帐篷 /
 *   车辆 / 铺道板），`icon` 是占地中心的符号（垃圾桶 / 洗手站 / AED / 易拉宝）。写反了 2D 会画不出图。
 * - 变体模型（`model`）必须是这枚贴纸的候选之一（icon-model-links 的 variants），否则 3D 会静默换成默认模型。
 * - 只在物料库 merged.json 里的模型（没有贴纸）走 `library`：2D 画普通占地框、3D 是真模型，
 *   尺寸取模型自身；它依赖异步索引，调用方先 `await loadRecipeLibrary()`。
 * - 内置 8 模板里有「看着有、其实不对」的：`food-truck-6x2.5` 挂的是卷帘门厢式货车，`tent-3x3` 是 1.58 m 高的
 *   圆顶帐篷，`stage-platform-8x6` 只是 2×1 的台面模块——配方一律不用它们，用物件库里的真货。
 *
 * 本文件是纯数据 + 纯函数，不读 store、不碰画布；catalog-roles.test.ts 逐条对着 manifest /
 * icon-model-links / merged.json 核对，目录变了这里立刻红。
 */

import { FACILITY_FOOTPRINT_BOUNDS, facilityFootprintSpec, facilitySizeFromModel } from '../facility-footprint-lock';
import { loadShippedOnlineModels, type OnlineModel } from '../online-models';
import { catalogFacilityTemplateId } from '../plan-catalog-drag';
import { resolveFacilityModels } from '../plan-facility-models';
import type { CatalogEntry, CatalogResolution, ResolvedComponent } from './types';

/** OnePlan 贴纸条目。 */
export interface StickerRole {
  kind: 'icon' | 'scale';
  slug: string;
  /** 手挑的变体模型 slug（必须是这枚贴纸的候选之一）；省略 = 贴纸默认模型。 */
  model?: string;
}

/** 只在物料库里的模型：没有贴纸，templateId 走 `web:<len36>-<hash>`，modelOverride 指向它自己。 */
export interface LibraryRole {
  library: string;
}

export type RoleSource = StickerRole | LibraryRole;

export interface RoleDef {
  source: RoleSource;
  /** 设施名前缀（「圆桌 3」）；省略用模型名。 */
  label?: string;
}

const sticker = (kind: 'icon' | 'scale', slug: string, model?: string): RoleSource =>
  ({ kind, slug, ...(model ? { model } : {}) });
const library = (slug: string): RoleSource => ({ library: slug });

function def(source: RoleSource, label?: string): RoleDef {
  return label ? { source, label } : { source };
}

/**
 * 角色表。键是配方里写的角色名；值只说「它是哪一条真目录条目」。
 * 分组只为人读，引擎不区分。
 */
export const ROLE_TABLE: Readonly<Record<string, RoleDef>> = {
  /* ------------------------------- 家具 ------------------------------- */
  table: def(sticker('scale', 'table'), '长桌'),
  'table-module': def(sticker('scale', 'table', 'hotel-and-resort-operations-conference-table-module-a6abb373'), '会议桌'),
  'table-cafe': def(sticker('scale', 'table', 'bakery-and-cafe-cafe-table-4-person-bf74a9a9'), '咖啡桌'),
  'table-folding': def(sticker('scale', 'table', 'indoor-market-hall-and-traders-folding-trader-table-c8986b1d'), '折叠桌'),
  'round-table': def(sticker('scale', 'round-table'), '圆桌'),
  'round-table-4': def(sticker('scale', 'round-table', 'downtown-office-interiors-meeting-table-round-4-f0e7c30f'), '四人圆桌'),
  chair: def(sticker('scale', 'chair'), '椅子'),
  'chair-stacking': def(sticker('scale', 'chair', 'office-lobby-and-facilities-canteen-stacking-chair-3440c7d8'), '可叠放座椅'),
  'folding-chair': def(sticker('scale', 'folding-chair'), '折叠椅'),
  bench: def(sticker('scale', 'bench'), '长椅'),
  'bench-single': def(sticker('scale', 'bench', 'public-aquarium-and-marine-centre-visitor-bench-teal-d3402427'), '单人长椅'),
  'picnic-table': def(sticker('scale', 'picnic-table'), '野餐桌'),
  'round-table-set': def(sticker('scale', 'round-table-and-chairs'), '圆桌椅组合'),
  'round-table-set-parasol': def(sticker('scale', 'round-table-and-chairs', 'scendance-plan-round-table-and-chairs-parasol'), '户外圆桌椅'),
  sofa: def(sticker('scale', 'sofa'), '沙发'),
  beanbag: def(sticker('scale', 'beanbag'), '懒人沙发'),
  'bar-table-set': def(sticker('scale', 'bar-table-and-bench'), '吧桌'),
  'lounge-set': def(sticker('icon', 'relax-zone', 'scendance-plan-relax-zone-lounge'), '遮阳休息区'),
  'bar-counter': def(sticker('icon', 'bar'), '吧台'),
  'bar-taps': def(sticker('icon', 'bar', 'street-food-market-and-food-trucks-bar-stall-with-taps-34a0fc7b'), '啤酒吧台'),
  'cocktail-bar': def(sticker('icon', 'cocktail-bar'), '鸡尾酒吧台'),
  'wine-bar': def(sticker('icon', 'wine-bar'), '品酒吧台'),
  'dj-booth': def(sticker('icon', 'dj-location'), '打碟台'),
  'cocktail-table': def(library('casino-floor-and-back-rooms-cocktail-table-329ca6f8'), '高脚桌'),

  /* --------------------------- 摊位 / 帐篷 / 建筑 --------------------------- */
  booth: def(sticker('scale', 'market-stall'), '展位'),
  'booth-striped': def(sticker('scale', 'market-stall', 'hero-shooter-harbour-payload-market-stall-awning-358921d2'), '条纹展位'),
  'booth-large': def(sticker('scale', 'market-stall', 'medieval-mmo-starter-realm-market-stall-blue-f5cbc408'), '大展位'),
  'booth-open': def(sticker('scale', 'market-stall', 'indoor-market-hall-and-traders-open-stall-unit-5124bc70'), '开放摊位'),
  chalet: def(sticker('scale', 'wooden-chalet'), '市集木屋'),
  'food-stall': def(sticker('icon', 'food-trader'), '小吃摊'),
  'food-stall-fest': def(sticker('icon', 'fast-food'), '餐饮摊位'),
  'food-kiosk': def(sticker('icon', 'food-trader', 'racecourse-and-parade-ring-bar-and-food-kiosk-7eefd7a3'), '售卖亭'),
  'hot-drinks': def(sticker('icon', 'hot-drinks'), '茶摊'),
  'hot-chocolate': def(sticker('icon', 'hot-chocolate'), '热可可摊位'),
  'food-truck': def(sticker('scale', 'food-trailer'), '餐车'),
  'coffee-truck': def(sticker('scale', 'food-trailer', 'scendance-plan-food-trailer-coffee'), '咖啡车'),
  'ice-cream-stall': def(sticker('icon', 'ice-cream'), '冰淇淋亭'),
  barbeque: def(sticker('icon', 'barbeque'), '烧烤炉'),
  tent: def(sticker('scale', 'pop-up-tent'), '快搭帐篷'),
  'tent-small': def(sticker('scale', 'pop-up-tent', 'endurance-and-gt-paddock-campsite-gazebo-52bc263d'), '遮阳帐篷'),
  'dome-tent': def(sticker('scale', 'tent'), '圆顶帐篷'),
  marquee: def(sticker('scale', 'stretch-tent'), '拉伸棚'),
  'bell-tent': def(sticker('scale', 'bell-tent'), '钟形帐篷'),
  yurt: def(sticker('scale', 'yurt'), '蒙古包'),
  'warming-dome': def(sticker('icon', 'warming-dome'), '取暖穹顶'),
  cabin: def(sticker('scale', 'portable-cabin'), '办公舱房'),
  office: def(sticker('icon', 'event-management-office'), '活动办公室'),
  'control-room': def(sticker('icon', 'event-control'), '指挥中心'),
  'changing-room': def(sticker('icon', 'changing-room'), '更衣室'),
  'multi-faith-room': def(sticker('icon', 'multi-faith-room'), '静室'),
  'info-booth': def(library('scendance-plan-information-point-booth'), '问询亭'),

  /* ------------------------------ 舞台 / 视听 ------------------------------ */
  stage: def(sticker('scale', 'stage'), '舞台'),
  'stage-deck': def(sticker('scale', 'stage', 'orchestra-and-band-instruments-stage-platform-module-6be1e985'), '舞台模块'),
  'stage-deck-low': def(sticker('scale', 'stage', 'village-hall-and-community-events-stage-platform-modul-208d60a2'), '舞台地台'),
  'stage-backdrop': def(sticker('scale', 'stage', 'live-music-venue-and-festival-stage-backdrop-banner-fr-7ebd4df6'), '舞台背景架'),
  'stage-small': def(sticker('scale', 'stage', 'cruise-ship-deck-and-lounge-cruise-ship-deck-and-loung-73390ffd'), '小舞台'),
  'led-screen': def(sticker('scale', 'large-screen', 'abandoned-cinema-and-projection-booth-abandoned-cinema-765a1a5b'), '大屏'),
  'screen-truck': def(sticker('scale', 'large-screen-truck'), '大屏车'),
  speaker: def(sticker('icon', 'pa-speakers'), '音箱'),
  'line-array': def(sticker('icon', 'pa-speakers', 'live-music-venue-and-festival-stage-line-array-speaker-7500d812'), '线阵列音箱'),
  'speaker-horn': def(sticker('icon', 'pa-speakers', 'indian-bazaar-street-and-temple-speaker-horn-on-pole-4788391b'), '号角音箱'),
  lectern: def(sticker('icon', 'podium', 'japanese-school-and-city-street-lectern-f8b909de'), '讲台'),
  podium: def(sticker('icon', 'podium'), '领奖台'),
  'light-tower': def(sticker('icon', 'temporary-lighting-tower', 'hot-air-balloon-festival-event-floodlight-mast-fcfa3f16'), '投光灯塔'),
  'light-tower-mobile': def(sticker('icon', 'temporary-lighting-tower'), '照明塔'),
  projector: def(library('university-lecture-hall-and-campus-ceiling-projector-m-3875de72'), '投影仪'),
  'truss-arch': def(sticker('scale', 'truss-arch'), '桁架拱门'),
  arch: def(sticker('scale', 'inflatable-arch'), '充气拱门'),
  'balloon-arch': def(sticker('icon', 'balloon-arch'), '气球拱门'),
  gantry: def(sticker('scale', 'gantry'), '龙门架'),
  camera: def(sticker('icon', 'camera-tripod'), '摄像机位'),
  'camera-platform': def(sticker('icon', 'camera-platform'), '摄像平台'),
  'ob-truck': def(sticker('scale', 'outside-broadcast-truck'), '转播车'),

  /* ----------------------------- 导视 / 品牌 ----------------------------- */
  sign: def(sticker('icon', 'sign'), '导视牌'),
  'info-totem': def(sticker('icon', 'sign', 'airport-terminal-and-ground-operations-information-tot-d38d78b4'), '导视柱'),
  'finger-post': def(sticker('icon', 'sign', 'hot-air-balloon-festival-blank-finger-post-5c68f83a'), '多向指示杆'),
  banner: def(sticker('icon', 'pull-up-banner'), '易拉宝'),
  'display-board': def(sticker('scale', 'signage-frame-2'), '展板'),
  'brochure-stand': def(sticker('scale', 'signage-frame-2', 'solar-system-and-astronauts-brochure-stand-167bd36f'), '资料架'),
  'feather-flag': def(sticker('icon', 'feather-flag'), '刀旗'),
  'lamp-banner': def(sticker('icon', 'lamp-post-banner'), '灯杆旗'),
  'photo-backdrop': def(sticker('icon', 'photo-point'), '打卡背景板'),
  'info-point': def(sticker('icon', 'information-point'), '问询点'),
  'evac-point': def(sticker('icon', 'evacuation-meeting-point'), '疏散集合点'),
  'lost-property': def(sticker('icon', 'lost-property'), '失物招领'),
  'missing-point': def(sticker('icon', 'missing-persons-point'), '走失人员点'),
  wristband: def(sticker('icon', 'wristband-collection'), '手环领取点'),
  merch: def(sticker('icon', 'merchandise'), '周边售卖架'),

  /* ---------------------------- 卫生 / 垃圾 / 给水 ---------------------------- */
  bin: def(sticker('icon', 'waste-container'), '垃圾桶'),
  'recycle-point': def(sticker('icon', 'waste-and-recycling-point'), '分类回收点'),
  dumpster: def(sticker('scale', 'large-waste-container'), '垃圾箱'),
  toilet: def(sticker('scale', 'portable-toilet'), '移动厕所'),
  'toilet-3': def(sticker('scale', 'portable-toilet', 'live-music-venue-and-festival-stage-portable-toilet-bl-309ed26a'), '三格移动厕所'),
  'toilet-accessible': def(sticker('scale', 'accessible-portable-toilet'), '无障碍厕所'),
  'toilet-trailer': def(sticker('scale', 'toilet-trailer'), '厕所拖车'),
  urinal: def(sticker('scale', 'mens-urinal-pod'), '小便舱'),
  handwash: def(sticker('icon', 'hand-wash-station'), '洗手站'),
  sink: def(sticker('icon', 'sink'), '水槽'),
  shower: def(sticker('icon', 'shower'), '淋浴柱'),
  'water-refill': def(sticker('icon', 'water-refill-point'), '补水点'),
  'water-fountain': def(sticker('icon', 'water-fountain'), '直饮水机'),
  'water-tank': def(sticker('icon', 'portable-static-tank'), '水箱'),
  'drinks-station': def(sticker('icon', 'drinks-station'), '饮水补给站'),
  'feed-station': def(sticker('icon', 'feed-station'), '补给站'),
  'baby-change': def(sticker('icon', 'baby-change'), '母婴台'),
  'stroller-parking': def(sticker('icon', 'stroller-storage'), '婴儿车存放'),

  /* -------------------------------- 电力 -------------------------------- */
  generator: def(sticker('scale', 'generator'), '发电机'),
  'generator-trailer': def(sticker('scale', 'generator', 'live-music-venue-and-festival-stage-generator-trailer-354a33e9'), '发电机拖车'),
  'generator-diesel': def(sticker('scale', 'generator', 'nuclear-power-station-and-control-room-diesel-backup-g-2bfffe1f'), '柴油发电机'),
  distro: def(sticker('scale', 'distribution-board'), '配电箱'),
  'battery-storage': def(sticker('scale', 'battery-energy-storage-system'), '储能电池'),
  'fuel-cube': def(sticker('scale', 'fuel-cube'), '油箱'),
  charging: def(sticker('icon', 'ev-charge-point'), '充电桩'),
  'cable-ramp': def(sticker('scale', 'cable-matting'), '过线板'),
  'ada-cable-mat': def(sticker('scale', 'ada-low-profile-cable-matting'), '无障碍过线垫'),

  /* ------------------------------ 医疗 / 安防 ------------------------------ */
  'first-aid-point': def(sticker('icon', 'first-aid-point'), '急救点'),
  'first-aid-compact': def(sticker('icon', 'first-aid-point', 'scendance-plan-first-aid-point-compact'), '便携急救站'),
  ambulance: def(sticker('scale', 'ambulance'), '救护车'),
  aed: def(sticker('icon', 'defibrillator'), 'AED'),
  'fire-extinguisher': def(sticker('icon', 'fire-extinguisher'), '灭火器'),
  'fire-hydrant': def(sticker('icon', 'fire-hydrant'), '消防栓'),
  'security-checkpoint': def(sticker('icon', 'security-checkpoint'), '安检点'),
  'security-dual': def(sticker('icon', 'security-checkpoint', 'scendance-plan-security-checkpoint-dual'), '双通道安检点'),
  stanchion: def(sticker('icon', 'stanchion'), '一米线'),
  'stanchion-retractable': def(sticker('icon', 'stanchion', 'laundrette-and-cleaning-caution-barrier-post-75cbf09d'), '伸缩隔离柱'),
  cone: def(sticker('icon', 'cone'), '锥桶'),
  'jersey-barrier': def(sticker('scale', 'concrete-block'), '混凝土墩'),
  bollard: def(sticker('icon', 'bollard'), '防撞柱'),
  'accessible-viewing': def(sticker('icon', 'accessible-viewing-platform'), '无障碍观演台'),
  'viewing-platform': def(sticker('scale', 'viewing-platform'), '观演平台'),
  bleacher: def(library('baseball-park-and-batting-cages-bleacher-stand-2ab80b42'), '观众看台'),
  'bleacher-tier': def(library('football-soccer-club-grounds-terrace-tier-d060e188'), '站席看台'),
  ramp: def(sticker('scale', 'ramp'), '坡道'),
  lifebuoy: def(sticker('icon', 'liferaft-ring'), '救生圈'),
  'crowd-barrier': def(library('airport-terminal-and-ground-operations-queue-barrier-r-0d620e5a'), '排队隔离栏'),
  'perimeter-fence': def(library('airport-terminal-and-ground-operations-perimeter-fence-f8a14e9f'), '周界围栏'),

  /* ----------------------------- 入口 / 票务 ----------------------------- */
  'ticket-office': def(sticker('icon', 'ticket-office'), '售票处'),
  'ticket-booth': def(sticker('icon', 'ticket-office', 'football-soccer-club-grounds-ticket-booth-e23acd9f'), '售票亭'),
  'ticket-check': def(sticker('icon', 'ticket-check'), '验票点'),
  turnstile: def(sticker('icon', 'turnstile'), '闸机'),
  'turnstile-gate': def(sticker('icon', 'turnstile', 'public-swimming-baths-and-poolside-entrance-turnstile-d81fae1c'), '入口闸机'),
  'accreditation-desk': def(sticker('icon', 'accreditation'), '签到台'),
  atm: def(sticker('icon', 'atm'), 'ATM'),
  lockers: def(sticker('icon', 'lockers'), '储物柜'),

  /* ----------------------------- 车辆 / 物流 ----------------------------- */
  car: def(sticker('scale', 'car'), '轿车'),
  coach: def(sticker('scale', 'coach'), '大巴'),
  van: def(sticker('scale', 'van'), '厢式货车'),
  // `truck` 贴纸键只是别名、manifest 里没有图；卷帘门厢式货车的真贴纸是 hgv（图标 + 平面比例图都有）。
  truck: def(sticker('scale', 'hgv'), '货车'),
  forklift: def(sticker('scale', 'forklift'), '叉车'),
  pickup: def(sticker('scale', 'pickup-truck'), '皮卡'),
  'golf-cart': def(sticker('scale', 'golf-cart'), '高尔夫球车'),
  pallet: def(sticker('scale', 'pallet'), '托盘'),
  container: def(sticker('scale', 'shipping-container'), '集装箱'),
  fridge: def(sticker('icon', 'fridge'), '冰箱'),
  freezer: def(sticker('icon', 'freezer'), '冷冻柜'),
  esky: def(sticker('icon', 'esky'), '保温箱'),
  'bike-rack': def(sticker('scale', 'bike-rack'), '自行车架'),
  'parking-bay': def(sticker('icon', 'parking'), '车位'),

  /* ----------------------------- 绿植 / 装饰 ----------------------------- */
  plant: def(sticker('icon', 'plant'), '盆栽'),
  'plant-group': def(sticker('icon', 'plant', 'indian-bazaar-street-and-temple-potted-plant-group-f4a7cda5'), '盆栽组合'),
  'hay-bale': def(sticker('scale', 'hay-bale'), '草捆'),
  'christmas-tree': def(sticker('icon', 'christmas-tree'), '圣诞树'),
  'flower-stall': def(sticker('icon', 'floriculture'), '花卉摊位'),
  'craft-stall': def(sticker('icon', 'arts-and-crafts'), '手工艺摊位'),
  'fire-pit': def(sticker('icon', 'fire-pit'), '篝火坑'),
  hedge: def(library('city-park-and-playground-hedge-section-c1ff730d'), '绿篱'),
  planter: def(library('greek-island-village-and-harbour-stone-planter-5303d8e8'), '石花箱'),

  /* -------------------------------- 地面 -------------------------------- */
  'ground-mat': def(sticker('scale', 'ground-protection-mats'), '地面保护垫'),
  trackway: def(sticker('scale', 'metal-trackway'), '铺道板'),
  'trackway-alu': def(sticker('scale', 'aluminum-trackway'), '铝制铺道板'),
  'trackway-plastic': def(sticker('scale', 'plastic-trackway'), '塑料铺道板'),
  carpet: def(library('medieval-mmo-starter-realm-rug-5064c4c7'), '地毯'),
  'deck-tile': def(library('village-hall-and-community-events-parquet-floor-tile-b-965c446f'), '地板模块'),

  /* -------------------------------- 游乐 -------------------------------- */
  'bouncy-castle': def(sticker('icon', 'bouncy-castle'), '充气城堡'),
  carousel: def(sticker('scale', 'carousel'), '旋转木马'),
  'mirror-maze': def(sticker('icon', 'mirror-maze'), '镜子迷宫'),
  slide: def(sticker('icon', 'slide'), '滑梯'),
  'ring-toss': def(sticker('icon', 'ring-toss'), '套圈摊'),
  'game-booth': def(sticker('icon', 'duck-pond-booth'), '游戏摊'),
  trampoline: def(sticker('scale', 'bungee-trampoline'), '蹦床'),
  'ice-rink': def(sticker('icon', 'ice-skating'), '滑冰场'),
  pool: def(sticker('icon', 'water-pool'), '水池'),

  /* ------------------------------ 中国节庆 ------------------------------ */
  // 中国节庆包的模型在物料库里带 `scendance-plan-cn-` 前缀，没有独立贴纸（活动包的图要等包索引加载）。
  'dragon-boat': def(library('scendance-plan-cn-dragon-boat'), '龙舟'),
  'palace-lantern': def(library('imperial-china-palace-and-garden-hanging-silk-lantern-24c01831'), '宫灯'),
  lantern: def(library('scendance-plan-cn-lantern'), '灯笼'),
  'opera-stage': def(library('scendance-plan-cn-opera-stage'), '戏台'),
};

/**
 * 目录里确实没有的角色。配方可以引用它们，但引用处必须 `required: false`，
 * 生成回执里如实记「缺目录条目」——这是素材缺口清单的代码化（计划 §8 R7）。
 * （担架 / 同传箱 / 污水罐 / 冷藏车 / 遮阳网逐个在 merged.json 里按中英文名搜过，2026-12-05。）
 */
export const MISSING_ROLES: Readonly<Record<string, string>> = {
  stretcher: '担架：物料库没有',
  'interpretation-booth': '同传箱：物料库没有',
  'greywater-tank': '污水收集罐：物料库没有',
  'refrigerated-truck': '冷藏车：物料库没有',
  'shade-sail': '遮阳网：物料库没有（可用快搭帐篷 / 拉伸棚替代）',
  'art-installation': '艺术装置：每件都不同，按实际装置补',
};

/** 这个角色是否依赖物料库异步索引（merged.json）。 */
export function isLibraryRole(role: string): boolean {
  const entry = ROLE_TABLE[role];
  return !!entry && 'library' in entry.source;
}

/** 这批角色用到的全部物料库模型 slug（给 `loadRecipeLibrary` 预热用）。 */
export function librarySlugsOf(roles: Iterable<string>): string[] {
  const out: string[] = [];
  for (const role of roles) {
    const entry = ROLE_TABLE[role];
    if (entry && 'library' in entry.source) out.push(entry.source.library);
  }
  return out;
}

function fromModel(
  role: string,
  label: string | undefined,
  templateId: string,
  modelSlug: string,
  model: { name: string; width: number; depth: number; height?: number },
): ResolvedComponent {
  // 与载入时的占地锁同口径：小于 0.5 m 的件（AED / 锥桶 / 一米线）等比放大到下界，
  // 否则 normalizeFacilitySize 会在打开方案时把 2D 框改写成另一个尺寸。
  // 留到毫米：0.471 × (0.5 / 0.471) 这类浮点结果会落成 0.49999…，又在锁的下界之下。
  const size = facilitySizeFromModel(model, FACILITY_FOOTPRINT_BOUNDS);
  const height = model.height;
  return {
    status: 'resolved',
    role,
    ref: { templateId, modelSlug },
    width: Math.round(size.width * 1000) / 1000,
    depth: Math.round(size.depth * 1000) / 1000,
    ...(typeof height === 'number' && Number.isFinite(height) && height > 0 ? { heightM: Math.min(20, height) } : {}),
    name: label ?? model.name,
  };
}

const SIZE_MATCH_TOLERANCE_M = 0.01;

/**
 * 解析一个角色。`libraryModels` 是 merged.json 的 slug → 模型索引（`loadRecipeLibrary()` 的结果）；
 * 没有它时，贴纸角色照常解析，物料库角色如实记「索引未加载」。
 */
export function resolveCatalogRole(role: string, libraryModels: ReadonlyMap<string, OnlineModel> = new Map()): CatalogEntry {
  const entry = ROLE_TABLE[role];
  if (!entry) {
    return { role, status: 'missing', reason: 'no-catalog', note: MISSING_ROLES[role] ?? '角色表里没有这个角色' };
  }
  const source = entry.source;
  if ('library' in source) {
    const model = libraryModels.get(source.library);
    if (!model) {
      return { role, status: 'missing', reason: 'unresolved', note: `物料库索引未加载，或库里没有模型 ${source.library}` };
    }
    return fromModel(role, entry.label, catalogFacilityTemplateId(model.slug), model.slug, model);
  }
  const templateId = `oneplan:${source.kind}:${source.slug}`;
  const candidates = resolveFacilityModels(templateId);
  const model = source.model ? candidates.find(candidate => candidate.slug === source.model) : candidates[0];
  if (!model) {
    return {
      role,
      status: 'missing',
      reason: 'unresolved',
      note: `贴纸 ${templateId} ${source.model ? `没有变体模型 ${source.model}` : '没有关联模型'}`,
    };
  }
  // 口径自检：权威外廓必须就是这颗模型的尺寸。对不上说明 links 表变了（变体被撤 / 换了默认模型），
  // 载入时占地锁会把 2D 框改写成别的模型的比例——宁可记缺件，也不静默换尺寸。
  const spec = facilityFootprintSpec(templateId, model.slug);
  if (
    !spec.hasModel
    || Math.abs(spec.width - model.width) > SIZE_MATCH_TOLERANCE_M
    || Math.abs(spec.depth - model.depth) > SIZE_MATCH_TOLERANCE_M
  ) {
    return { role, status: 'missing', reason: 'unresolved', note: `${templateId} 的权威外廓与模型 ${model.slug} 不一致` };
  }
  return fromModel(role, entry.label, templateId, model.slug, model);
}

/** 批量解析；同一角色只解析一次。 */
export function resolveCatalogRoles(
  roles: Iterable<string>,
  libraryModels: ReadonlyMap<string, OnlineModel> = new Map(),
): CatalogResolution {
  const out = new Map<string, CatalogEntry>();
  for (const role of roles) {
    if (!out.has(role)) out.set(role, resolveCatalogRole(role, libraryModels));
  }
  return out;
}

let libraryIndex: Promise<ReadonlyMap<string, OnlineModel>> | null = null;

/**
 * 物料库索引（slug → 模型）。自己留一份引用：online-models 的同步缓存在物料面板打开后会被换成
 * 「只含贴纸关联模型 + 人物」的可见子集，物料库角色（地毯 / 龙舟 / 围栏）不在其中。
 * 失败不缓存——下一次调用重试。拿到空索引也照常返回（对应角色记 unresolved）。
 */
export function loadRecipeLibrary(): Promise<ReadonlyMap<string, OnlineModel>> {
  libraryIndex ??= loadShippedOnlineModels()
    .then(index => new Map(index.models.map(model => [model.slug, model] as const)))
    .catch((error: unknown) => {
      libraryIndex = null;
      throw error;
    });
  return libraryIndex;
}

/** 测试接缝：清掉物料库索引缓存。 */
export function clearRecipeLibraryCache(): void {
  libraryIndex = null;
}
