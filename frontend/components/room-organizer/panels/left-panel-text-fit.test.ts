import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 2026-12-01 用户截图两处显示 bug：
 * 1. 左栏「清单」页的统计标签被挤成一字一行（场地 / 面积 / 分区 / 设 / 施）。
 * 2. 切到「文件」页后，上面那排素材分类图标还在，和文件页筛选行挤在一起。
 *
 * 这两处都是纯 CSS 层的问题：jsdom 不跑级联，组件测试全绿也照样在真浏览器里坏。
 * 所以这里按选择器 + 关键值钉住规则本身，而不是钉某句旧文案。
 */
const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(join(here, rel), 'utf8').replace(/\r\n/g, '\n');

/** 取单条规则的声明块（第一个 `{` 到配对的 `}`），供逐条断言。 */
function ruleBody(css: string, selector: string): string {
  const index = css.indexOf(selector);
  if (index < 0) return '';
  const open = css.indexOf('{', index);
  const end = css.indexOf('}', open);
  if (open < 0 || end < 0) return '';
  return css.slice(open + 1, end);
}

describe('左栏素材卡 · 文件页不被素材分类条挤占', () => {
  const css = read('./asset-browser.css');

  it('分类图标条带 [hidden] 规则，切到文件页时真的 display:none', () => {
    // 只挂 hidden 属性不够：.sc-asset-categories 自己的 display:grid 会压过 UA 的 [hidden]。
    const body = ruleBody(css, '.sc-asset-categories[hidden]');
    expect(body).toContain('display: none');
  });

  it('清单宿主里的规划卡吃满面板宽度，不再退回 min-content', () => {
    const body = ruleBody(css, '.sc-asset-portal-scroll > .sc-plan-sheet');
    expect(body).toContain('width: 100%');
  });
});

describe('左栏素材卡 · 文件页筛选行不逐字断行', () => {
  const css = read('./file-browser.css');

  it('筛选行允许换行，放不下时换行而不是把每个按钮压窄', () => {
    expect(ruleBody(css, '.sc-file-filter-row {')).toContain('flex-wrap');
    expect(ruleBody(css, '.sc-file-filter-row nav {')).toContain('flex-wrap');
  });

  it('类型筛与新建命令都是不可压缩、不逐字断行的按钮', () => {
    const filter = ruleBody(css, '.sc-file-filter-row nav button {');
    expect(filter).toContain('flex:0 0 auto');
    expect(filter).toContain('white-space:nowrap');
    // 2026-12-01：上传文件 / 高斯场景并成一行「新建文件」，不再并排两枚 .sc-file-upload。
    expect(css).not.toContain('.sc-file-upload');
    const menu = ruleBody(css, '.sc-file-create-menu button {');
    expect(menu).toContain('white-space:nowrap');
  });
});

describe('文件页 · 栅格与滚动', () => {
  const css = read('./file-browser.css');

  it('图片墙按列自动填充，不再固定两列把卡撑到 600px', () => {
    expect(ruleBody(css, '.sc-file-grid {')).toContain('auto-fill');
    expect(css).not.toContain('repeat(2,minmax(0,1fr))');
  });

  it('整页只留一个滚动容器：生成区自己不再滚', () => {
    expect(ruleBody(css, '.sc-file-body {')).toContain('overflow-y:auto');
    expect(ruleBody(css, '.sc-file-generated {')).not.toContain('overflow');
    expect(ruleBody(css, '.sc-file-grid {')).not.toContain('overflow');
  });
});

describe('户外清单统计行 · 标签不再一字一行', () => {
  const css = read('../../../app/globals.css');

  it('清单统计用带 inventory 前缀的类名，不再占着通用的 .sc-plan-stats', () => {
    // 2026-12-01 线上实测：方案概览板也用 .sc-plan-stats 做三列网格，
    // 同名规则把清单的 dl 压到 232px，标签就被拆成一字一行。
    expect(css).toContain('.sc-plan-inventory-stats dl > div {');
    expect(css).not.toContain('.sc-plan-stats dl > div {');
    expect(css).not.toContain('.sc-plan-stats dt {');
  });

  it('标签整词不换行、不参与收缩', () => {
    const term = ruleBody(css, '.sc-plan-inventory-stats dt {');
    expect(term).toContain('white-space: nowrap');
    expect(term).toContain('flex: 0 0 auto');
  });

  it('数值列吃剩余宽度并靠右，超宽时只在数值列自己换行', () => {
    const value = ruleBody(css, '.sc-plan-inventory-stats dd {');
    expect(value).toContain('min-width: 0');
    expect(value).toContain('text-align: right');
  });
});
