import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * docs/67 窄屏收口（2026-11-29）：全站窄屏两档制——≤768 结构档、≤480 密度档、≥769 桌面。
 * 1. 按位置钉住本轮落下的关键窄屏规则（断言选择器与值，不钉旧句原文）。
 * 2. 钉住本轮触过的 CSS 文件的屏幕宽度断点白名单，防止 30 值断点失控回潮。
 *    非宽度查询（print / reduced-motion / hover / pointer / max-height）不计入。
 */
const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string =>
  readFileSync(join(here, rel), 'utf8').replace(/\r\n/g, '\n');

function widthQueries(css: string): { max: number[]; min: number[] } {
  const max = new Set<number>();
  const min = new Set<number>();
  for (const m of css.matchAll(/@media[^{]*\{/g)) {
    for (const w of m[0].matchAll(/max-width:\s*(\d+)px/g)) max.add(Number(w[1]));
    for (const w of m[0].matchAll(/min-width:\s*(\d+)px/g)) min.add(Number(w[1]));
  }
  return { max: [...max].sort((a, b) => a - b), min: [...min].sort((a, b) => a - b) };
}

/** 取含 marker 的那个 @media(max-width:threshold) 块体（花括号计数取完整块，允许嵌套规则）。 */
function narrowBlock(css: string, threshold: number, marker: string): string {
  for (const m of css.matchAll(/@media[^{]*\{/g)) {
    if (!new RegExp(`max-width:\\s*${threshold}px`).test(m[0])) continue;
    const start = (m.index ?? 0) + m[0].length;
    let depth = 1;
    let i = start;
    while (depth > 0 && i < css.length) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') depth -= 1;
      i += 1;
    }
    const body = css.slice(start, i - 1);
    if (body.includes(marker)) return body;
  }
  return '';
}

describe('docs/67 窄屏收口 · 工作台手机壳（mobile-shell.css）', () => {
  const css = read('../../../components/room-organizer/panels/mobile-shell.css');

  it('底部物料 shelf 压成 116px 横滚带，卡宽 96px', () => {
    expect(css).toContain('--sc-shelf-height: 116px');
    expect(css).toContain('--sc-shelf-card-width: 96px');
  });

  it('底部一级条单行自动铺格（高德式，格数跟随轨道结构）', () => {
    const railHead = narrowBlock(css, 768, '.sc-rail-head');
    expect(railHead).toContain('grid-template-columns: repeat(auto-fit, minmax(0, 1fr))');
  });

  it('六格同一节奏：账户格拿走 1/6，裸头头像，不再自成胶囊', () => {
    // 2026-12-01：实测前五格 60.4×48、账户 44×44，第六格与第五格之间空一道。
    // 现在 foot 定成 1/6，head 五格自动各 1/6；桌面那圈 999px 头像环在手机上去掉。
    expect(css).toContain('flex: 0 0 calc(100% / 6)');
    expect(css).toContain('border: 0 !important; /* 桌面那圈 999px 细环');
    // 2026-12-01 用户「下面的 icon 高高低低的」：旧的两条逐个 translateY 是偏差来源
    // （实测格心 801，图标中心 803 / 801 / 798 / 801 / 799，且图标尺寸 28/28/32/30 不一），
    // 改成六格共用同一个 24×24 图标槽、内容居中、不再逐个位移。
    expect(css).toContain('button span[data-rail-active] > svg,');
    expect(css).toContain('transform: none;');
    expect(css).toContain('button.sc-nav-brand > .sc-brand-mark > svg.sc-rail-hall,');
    expect(css).not.toContain('translateY(-3.5px)');
    expect(css).not.toContain('.sc-rail-messages span[data-rail-active] > svg');
  });

  it('带标签那一档（481–768）账户格也得有字，≤480 与桌面不显示', () => {
    // 600×900 实测：五格是「图标 + 10px 文字」，账户格只有头像，读起来像另一个部件。
    const panel = read('cloud-panel.tsx');
    expect(panel).toContain('sc-rail-label sc-rail-label-account');
    // 默认（桌面 / ≤480）不显示，只有 ≤768 那段把它放开。
    expect(css).toContain('.sc-mode-rail .sc-rail-label-account { display: none !important; }');
    expect(css).toContain('> .sc-rail-label-account {');
    expect(css).toContain('display: block !important; flex: none; color: var(--wk-ink-soft); font-size: 10px; line-height: 14px;');
    expect(css).toContain('height: 48px !important; min-height: 48px; }');
  });

  it('「?」收进账户：一级条不再单独一格，帮助与上手在账户框脚注', () => {
    // 2026-12-01 用户指令：把「?」收到「我的」里面。窄屏只隐藏这一枚入口，
    // 桌面左轨不变；入口改挂 cloud-panel 的 .sc-account-sheet-foot。
    expect(css).toContain('.sc-mode-rail-foot > .sc-rail-help { display: none !important; }');
    const panel = read('cloud-panel.tsx');
    expect(panel).toContain('sc-account-sheet-help');
    expect(panel).toContain('openHelpCenter');
  });

  it('FAB 与收起态输入胶囊退役；弹层常驻可见；草稿/团队列/引导圈仍隐藏', () => {
    expect(css).toContain('.sc-mobile-agent-entry { display: none !important; }');
    expect(css).toContain('.sc-mobile-dock { display: none !important; }');
    expect(css).toContain('opacity: 1 !important; visibility: visible !important; pointer-events: auto !important;');
    expect(css).toContain('.sc-rail-draft { display: none !important; }');
    expect(css).toContain('.sc-rail-team { display: none !important; }');
    expect(css).toContain('[data-testid="guide-bubble"] { display: none !important; }');
  });

  it('新建物料弹层左右钉满视口（G5），不按 240–320px 锚定', () => {
    const menu = narrowBlock(css, 768, '.sc-material-create-menu');
    expect(menu).toContain('left: 8px !important');
    expect(menu).toContain('min-width: 0 !important');
  });

  it('户外高德编排：右上 share→图层→缩放一族、右下胶囊壳、对话改上拉框（图1/图2/图3）', () => {
    expect(css).toContain('.oc-gm-zoom');
    expect(css).toContain('position: fixed !important');
    expect(css).toContain('.oc-layer-dock');
    // 2026-11-30 用户指令：对话卡不再全屏（原图2 特例删除），与其它底部入口共用同一枚
    // 「向上占屏 2/3 的拉动框」。这里按位置钉住：特例没了、框架与 2/3 高度在。
    expect(css).not.toContain(':has(> .sc-left-column > .sc-agent-panel) > .sc-left-column');
    expect(css).toContain('--sc-sheet-h: 66.667dvh');
    expect(css).toContain("[data-mobile-sheet='closed'] { display: none !important; }");
    expect(css).toContain('.sc-mobile-grip');
    const gmaps = narrowBlock(css, 768, '.oc-cluster.oc-br.oc-gmaps');
    expect(gmaps).toContain('border-radius: 22px');
    expect(gmaps).toContain('background: var(--wk-paper)');
  });

  it('蒙版铺满整屏且压深、底部条压在它之上；框只走位移，卡头 X 让位给抓手', () => {
    // 2026-12-01 用户报「弹出和蒙版的设计都不太对」：蒙版原来跟着框一起左右各缩 8px、
    // 下缘停在「条 + 8px」，屏幕上留了一圈没压暗的亮边；又拿 --ink 22% 当墨，
    // 而 --ink 在深色下是近白，暗色里那层「墨」成了白雾。这里按位置钉住三条。
    expect(css).toContain('position: fixed; inset: 0;\n    z-index: calc(var(--sc-sheet-z) - 1);');
    expect(css).toContain('background: rgb(12 14 17 / 34%)');
    expect(css).not.toContain('inset: 0 var(--sc-sheet-gap) var(--sc-sheet-bottom)');
    // 整屏压暗后底部一级条仍要能点格换框：它得在蒙版（79-1）之上，
    // 并且不能被 globals.css 的 `.sc-mode-rail { z-index: 46 }` / `.sc-left-column { z-index: 45 }` 抢走。
    expect(css).toContain('z-index: var(--sc-sheet-z) !important; overflow: visible;');
    expect(css).toMatch(/z-index: var\(--sc-sheet-z\) !important;\n    border: 1px solid/);
    // 框与蒙版必须分层：框在下时整张卡点不动（命中全落在 scrim 上）。
    expect(css).not.toContain('z-index: var(--sc-sheet-z);\n    border: 1px solid');
    // 进/出场只走位移：带 opacity 滑入会先透出一片后面的地图。
    expect(css).not.toContain('opacity: .6');
    // 收起只留抓手：规划/素材卡头的 X 与 44px 抓手重复了一次。
    expect(css).toContain('.sc-left-heading.is-oneplan-head .sc-left-close { display: none !important; }');
    // 桌面那条拉宽线在手机上是一条盖住滚动条的白条。
    expect(css).toContain('.sc-left-card-resizer { display: none !important; }');
    // 框内滚动条跟表面色走，深色下不再出现浅色轨道。
    expect(css).toContain('scrollbar-width: thin; scrollbar-color: var(--hair-strong) transparent;');
    // 2026-12-01：卡头不再留 46px 垫带——用户报「顶部有留空」。素材卡头本就空，
    // 直接藏掉；「素材 / 文件」从绝对定位回到普通流，自己占住那一行。
    expect(css).toContain('.sc-left-drawer.is-outdoor-card > .sc-left-heading {\n    display: none !important;');
    expect(css).toContain("position: static; flex: 0 0 auto; height: 34px;");
    // 抓手带 44 → 30，横杠仍在 8px。
    expect(css).toContain('height: 30px; min-height: 30px; }');
    // 深色下的白胶囊搜索是 globals.css 明写的灵动岛设计，框内不再另立一套。
    expect(css).not.toContain('[data-mobile-sheet] .sc-catalog-search');
  });

  it('手机壳宽度断点白名单：768 + 480 + 769–1000 横屏档', () => {
    // 2026-12-05 新增 769–1000 且高 ≤560 的横屏档（手机转横、小平板）。
    // 白名单只放这三档；再冒第四档就说明窄屏规则在长，先收口再加。
    expect(widthQueries(css)).toEqual({ max: [480, 768, 1000], min: [769] });
  });
});

describe('docs/67 窄屏收口 · Agent 面板密度（agent-panel.css）', () => {
  const css = read('../../../components/room-organizer/panels/agent-panel.css');

  it('≤768：ap-row 塌单列、审计四列塌两列', () => {
    const block = narrowBlock(css, 768, '.ap-row');
    expect(block).toContain('.ap-row { grid-template-columns: 1fr; }');
    expect(block).toContain('.ap-audit-score-breakdown { grid-template-columns: repeat(2, 1fr); }');
  });

  it('≤480：确认三选与入口三选塌单列（原 380px 断点已并档）', () => {
    const block = narrowBlock(css, 480, '.ap-confirm-choices');
    expect(block).toContain('.ap-confirm-choices { grid-template-columns: 1fr; }');
    expect(block).toContain('.ap-access-choices { grid-template-columns: 1fr; }');
    // 原断点已并档：宽度白名单（下一条）里不得再出现 380。
  });

  it('断点白名单：max ⊆ {480, 768}，桌面 min 仅 1081 浮动 brief 档', () => {
    expect(widthQueries(css)).toEqual({ max: [480, 768], min: [1081] });
  });
});

describe('docs/67 窄屏收口 · 文档流页断点归档', () => {
  it('share.css：600 并进 768，480 为密度档', () => {
    expect(widthQueries(read('../../../app/share.css'))).toEqual({ max: [480, 768], min: [] });
  });

  it('auth.css：700 并进 768', () => {
    expect(widthQueries(read('../../../app/auth.css'))).toEqual({ max: [768], min: [] });
  });

  it('review-share-page.css：980→768、600→480，桌面锁 769 起', () => {
    expect(widthQueries(read('../../../app/review/review-share-page.css'))).toEqual({ max: [480, 768], min: [769] });
  });

  it('price-card.css：SKU 折列 520→768', () => {
    expect(widthQueries(read('../../../components/pay/price-card.css'))).toEqual({ max: [768], min: [] });
  });

  it('site.module.css：600→768', () => {
    expect(widthQueries(read('../../../app/site/site.module.css'))).toEqual({ max: [768], min: [] });
  });

  it('案例页结构档归 768，960 桌面排版档保留', () => {
    expect(widthQueries(read('../../../app/cases/garden-flower-show/garden.module.css'))).toEqual({ max: [768, 960], min: [] });
    expect(widthQueries(read('../../../app/cases/garden-flower-show/yuquan/yuquan.module.css'))).toEqual({ max: [768, 960], min: [] });
  });
});

describe('docs/67 P2 断点大扫除（2026-11-30）· 编辑器外壳与云族', () => {
  it('globals.css：外壳只剩 480/768 两档 + 桌面保留值（960 窄态微调、1100/1200 桌面）+ 769 桌面补集', () => {
    expect(widthQueries(read('../../../app/globals.css'))).toEqual({ max: [480, 768, 960, 1100, 1200], min: [769] });
  });

  it('globals.css：可证被手机壳 !important 压制的死规则已删，仍在生效的抽屉定位族保留', () => {
    const css = read('../../../app/globals.css');
    // 删掉的竞争网格：一旦回来就会和 mobile-shell 的 display:block !important 打架（顺序敏感）。
    expect(css).not.toContain('grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,1fr); gap:8px');
    // 保留的抽屉定位：mobile-shell 覆盖不到 position/inset/z-index，删了会真改窄屏观感。
    expect(css).toContain('.sc-workbench .is-docked-layout .sc-left-drawer { bottom:48px; }');
    expect(css).toContain('.sc-workbench .is-docked-layout.has-conversation .sc-left-drawer { display:none; }');
  });

  it('cloud.css：600/640/680/700/720/800/880 归 768 或 480，1100 桌面保留', () => {
    expect(widthQueries(read('../../../app/cloud.css'))).toEqual({ max: [480, 768, 1100], min: [] });
  });

  it('upgrade-modal.css：860 并进 768', () => {
    expect(widthQueries(read('../../../components/pay/upgrade-modal.css'))).toEqual({ max: [768], min: [] });
  });

  it('panels 族：390/420/520/640 归 480，680 归 768；creative-studio 的桌面档 1080/900 保留', () => {
    const panel = (f: string) => read(`../../../components/room-organizer/panels/${f}`);
    expect(widthQueries(panel('event-operations-panel.css'))).toEqual({ max: [480], min: [] });
    expect(widthQueries(panel('activity-task-suggestion-view.css'))).toEqual({ max: [480], min: [] });
    expect(widthQueries(panel('workbench-shelf.css'))).toEqual({ max: [480], min: [] });
    expect(widthQueries(panel('floor-plan-ruler.css'))).toEqual({ max: [768], min: [] });
    expect(widthQueries(panel('reconstruction-panel.css'))).toEqual({ max: [768], min: [] });
    expect(widthQueries(panel('venue-photos-panel.css'))).toEqual({ max: [768], min: [] });
    expect(widthQueries(panel('creative-studio.css'))).toEqual({ max: [480, 768, 1080], min: [900] });
    // workbench-shelf.css 另有 4 个 @container（430/360）：容器查询不是视口断点，规格未覆盖，不在本测试范围。
  });
});

describe('docs/67 P2 断点大扫除（2026-11-30）· 静态页', () => {
  it('introduction.html：640/700 归 768；营销页桌面档 900/960/1080 按 §四.3 登记保留', () => {
    expect(widthQueries(read('../../../public/introduction.html'))).toEqual({ max: [480, 768, 900, 960, 1080], min: [769] });
  });

  it('guide.html：640 已归 768；820/1024 是 §四.3 点名保留的桌面档', () => {
    expect(widthQueries(read('../../../public/guide.html'))).toEqual({ max: [768, 820, 1024], min: [] });
  });

  it('salt 两页：620/650 归 768', () => {
    expect(widthQueries(read('../../../public/research/salt/salt-design-brief.html'))).toEqual({ max: [768], min: [] });
    expect(widthQueries(read('../../../public/research/salt/satellite-comparison.html'))).toEqual({ max: [768], min: [] });
  });
});
