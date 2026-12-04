/**
 * 夜间适配台账（门禁白名单）。
 *
 * 门禁 `frontend/lib/theme-coverage.ts` 会扫出「主题作用域内、暗色档没有覆盖、
 * 且会在暗色下变成浅底或深字」的颜色字面量。这个文件是它唯一允许的例外清单。
 *
 * 纪律：
 * 1. **每一条都必须写得出理由**，理由只能是这几类：作用域外 / 浅色岛 / 画布浮层 /
 *    白环分隔 / 状态色点 / 反色板内部 / 原生控件。写不出理由的，就该去改，不该登记。
 * 2. **多一条会测试失败**（说明新引入了暗色下会失色的字面量）。
 * 3. **少一条也会测试失败**（说明台账过期了：那条已经改好或已经不适用，要删掉）。
 * 4. 键 = 文件 + 选择器 + 属性 + 字面量，所以同一个字面量在不同选择器下要各列一条。
 *
 * 相关规范：`docs/05-设计规范.md` §四.2.1~§四.2.4、§四.6。
 */
export interface LedgerEntry {
  /** 仓库根相对路径，正斜杠分隔 */
  file: string;
  /** 浅色档规则的选择器（与 LiteralHit.selector 完全一致） */
  selector: string;
  /** 触发判定的属性名（background / color / border …） */
  prop: string;
  /** 字面量写法（与 LiteralHit.literal 完全一致，rgba 的空格也不能改） */
  literal: string;
  /** 为什么它在暗色档是安全的 */
  reason: string;
}

/** 台账与扫描结果的比对键。 */
export function ledgerKey(x: { file: string; selector: string; prop: string; literal: string }): string {
  return [x.file, x.selector, x.prop, x.literal].join('\u0000');
}

export const THEME_DARK_LEDGER: LedgerEntry[] = [
  {
    file: 'frontend/app/globals.css',
    selector: '.pc-world .pc-glass',
    prop: 'border-color',
    literal: '#ffffffd9',
    reason:
      'PlotCraft 独立画布页的毛玻璃浮层：自带 --pc-glass-* 调色与 .pc-glass--dark 变体，不跟 is-theme-dark 走。工作台内的同名元素另有 token 规则（globals.css 的 .sc-workbench .pc-glass）。',
  },
  {
    file: 'frontend/app/globals.css',
    selector: '.pc-basemap-loading__spinner',
    prop: 'border-top-color',
    literal: 'rgba(255, 255, 255, 0.85)',
    reason:
      '户外画布顶部的「底图加载中」胶囊，设计口径本身就是深玻璃底 + 白描边转圈（见该规则上方的注释），底不随主题变。',
  },
  {
    file: 'frontend/app/globals.css',
    selector: '.sc-geo-scale-label',
    prop: 'color',
    literal: '#22262e',
    reason: '压在地图底图上的比例尺文字：底图恒浅色，且自带白色 text-shadow 托底，深字才有对比。',
  },
  {
    file: 'frontend/app/globals.css',
    selector: '.sc-color-swatches button',
    prop: 'border',
    literal: '#fff',
    reason: '色卡之间的白色分隔环，恒白才分得开相邻色块。',
  },
  {
    file: 'frontend/app/globals.css',
    selector: '.sc-rail-eye',
    prop: 'background',
    literal: '#fff',
    reason:
      'Bingo 飞入层的白点，压在手绘门厅脸上；已有测试钉住这条字面量（workbench-rail-head.react.test.tsx 断言 .sc-rail-eye 的背景是 #fff），换 token 会打破测试。',
  },
  {
    file: 'frontend/app/globals.css',
    selector: '.sc-workbench .sc-tool-column .oc-cluster.oc-gmaps .gm-rose:hover .gm-rose-disc',
    prop: 'fill',
    literal: '#2A2A2A',
    reason: '指北针的深色盘面（gm-compass.tsx 内联 fill="#1C1C1C"），hover 只做轻微抬升，深浅档一致。',
  },
  {
    file: 'frontend/components/pay/price-card.css',
    selector: '.pay-mode--sandbox',
    prop: 'border-color',
    literal: '#9dc3e6',
    reason: '定价营销页专用组件（app/pricing 不在编辑器主题作用域内），不随工作台主题变化。',
  },
  {
    file: 'frontend/components/pay/price-card.css',
    selector: '.pay-mode--sandbox',
    prop: 'background',
    literal: '#eef6fd',
    reason: '同上：定价营销页的沙箱标识底色，不在作用域内。',
  },
  {
    file: 'frontend/components/pay/price-card.css',
    selector: '.pay-mode--sandbox',
    prop: 'color',
    literal: '#2b5f8a',
    reason: '同上：定价营销页的沙箱标识文字色，不在作用域内。',
  },
  {
    file: 'frontend/components/room-organizer/panels/agent-panel.css',
    selector: '.ap-menu-check',
    prop: 'color',
    literal: '#0668e5',
    reason:
      '在线 / 忙碌状态色点。docs/plans/2026-11-19-editor-appearance-mode.md「遗留跟进」已登记为待人工复核的状态色，不是漏改；复核结论出来前不动。',
  },
  {
    file: 'frontend/components/room-organizer/panels/agent-panel.css',
    selector: '.ap-custom-actions button.ap-custom-save',
    prop: 'color',
    literal: '#12161A',
    reason:
      '自定义接入表单的保存键：实心绿底（var(--green)）深浅两档都不变，深字直接压在绿底上属于反色板内部；换成 --wk-ink 会在暗色档变成浅字压绿底。',
  },
  {
    file: 'frontend/components/room-organizer/panels/review-pin-layer.css',
    selector: '.sc-review-pins > button',
    prop: 'border',
    literal: '#fff',
    reason: '画布上的走查钉：压在照片 / 底图上，绿底 + 白环 + 白字是刻意的高对比标记。',
  },
];
