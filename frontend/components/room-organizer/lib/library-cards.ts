import { INFRA_CATEGORY_ORDER, type InfraCategory } from './oneplan-catalog';

/**
 * 物料库 / 规划图标库的顶层分类卡。
 *
 * 2026-12-01 用户两轮口径：
 *   1. 「把基础设施、活动与园艺稍微拆一下」——活动与园艺本来是两件不搭界的事（活动包/图元 vs 绿植）；
 *   2. 「基础设施这个分类本身没有意义，里面的东西都可以挪出来」。
 *
 * 所以这里不再有一个兜底大桶：原来的「基础设施」17 类按**拿来干什么**分到四张卡，
 * `基础设施` 这个词从界面上消失：
 *
 *   - 场地与后勤：建筑物、地面及轨道、屏障、卫生间、供水和卫生设施、废物处理、兴趣点（原「景点」贴纸）、
 *     以及 3D 里的建筑结构/摊位展陈/后勤设施/收纳容器/工具设备（垃圾桶、隔离柱、货架、工作台这些场地杂项）
 *   - 交通与安全：交通管理、运输、安全保障（停车、限速、锥桶、拖车、急救点）
 *   - 设备与导视：品牌标识、电气设备、视听设备、广播（导视牌、配电、音响灯光、转播摄像）
 *   - 家具与餐饮：家具、食品饮料（桌椅、吧台、售卖与备餐设备）
 *
 * 这张表是唯一真值：卡片顺序、名字、以及「某类去哪张卡」都从这里改，面板只消费它。
 */
export type LibraryCard =
  | 'fav' | 'vehicles' | 'indoor' | 'site' | 'traffic' | 'equipment' | 'dining' | 'labor' | 'events' | 'garden';

/** 卡片顺序：收藏排第一，其余按现场用到的先后（车 → 室内 → 场地 → 交通 → 设备 → 家具 → 人 → 活动 → 园艺）。 */
export const LIBRARY_CARD_ORDER: readonly LibraryCard[] = [
  'fav', 'vehicles', 'indoor', 'site', 'traffic', 'equipment', 'dining', 'labor', 'events', 'garden',
];

export const LIBRARY_CARD_LABEL: Record<LibraryCard, string> = {
  fav: '收藏',
  vehicles: '车',
  indoor: '室内',
  site: '场地与后勤',
  traffic: '交通与安全',
  equipment: '设备与导视',
  dining: '家具与餐饮',
  labor: '工作人员',
  events: '活动',
  garden: '园艺',
};

/** 原「基础设施」17 类各自的去处；车辆归「车」，不再留在设施里重复一份。 */
export const CARD_BY_INFRA_CLASS: Readonly<Record<InfraCategory, LibraryCard>> = {
  视听设备: 'equipment',
  屏障: 'site',
  品牌标识: 'equipment',
  广播: 'equipment',
  电气设备: 'equipment',
  食品饮料: 'dining',
  家具: 'dining',
  地面及轨道: 'site',
  // 「景点」这一类装的是兴趣点/功能点贴纸（急救点、问询处、售票处…），按场地服务点处理。
  景点: 'site',
  安全保障: 'traffic',
  建筑物: 'site',
  卫生间: 'site',
  交通管理: 'traffic',
  运输: 'traffic',
  车辆: 'vehicles',
  废物处理: 'site',
  供水和卫生设施: 'site',
};

/** 规划图标的一级类目 → 卡片；不是 17 类里的（活动包、图元、出入口图标）返回 null，由面板另归。 */
export function cardForInfraClass(label: string): LibraryCard | null {
  return (INFRA_CATEGORY_ORDER as readonly string[]).includes(label)
    ? CARD_BY_INFRA_CLASS[label as InfraCategory]
    : null;
}

/**
 * 素材家族（3D 模型 `bucket`）→ 卡片。
 *
 * 注意 `logistics` / `storage` / `tools` 在 3D 里是垃圾桶、隔离柱、货架、工作台这类场地杂项，
 * 名字虽然被物料表折成「运输」，但它们不是交通工具，所以落「场地与后勤」。
 */
export const CARD_BY_BUCKET: Readonly<Record<string, LibraryCard>> = {
  audio: 'equipment',
  lighting: 'equipment',
  digital: 'equipment',
  signage: 'equipment',
  food: 'dining',
  seating: 'dining',
  tables: 'dining',
  stage: 'events',
  sports: 'events',
  decor: 'events',
  scenes: 'events',
  rides: 'events',
  plants: 'garden',
  people: 'labor',
  vehicles: 'vehicles',
  structure: 'site',
  exhibition: 'site',
  logistics: 'site',
  storage: 'site',
  tools: 'site',
};

/** 活动氛围件：舞台、装饰、场景、游乐、运动器材。 */
export const ACTIVITY_BUCKETS: readonly string[] = ['stage', 'decor', 'scenes', 'rides', 'sports'];

/** 绿植景观。 */
export const GARDEN_BUCKETS: readonly string[] = ['plants'];

/**
 * 3D 模型落在哪张卡。没登记的家族按「场地与后勤」收口——它是现场实物的落脚处，
 * 但仍保留自己的二级类目名（不吞成一个大类）。
 */
export function cardForBucket(bucket: string): LibraryCard {
  return CARD_BY_BUCKET[bucket] ?? 'site';
}