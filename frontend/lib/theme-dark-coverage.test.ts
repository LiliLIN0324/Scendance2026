import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEME_DARK_LEDGER, ledgerKey } from './theme-dark-ledger';
import { analyzeWorkspace, inThemeScope, isCovered, repoRoot } from './theme-coverage';

/**
 * 夜间适配门禁（docs/05-设计规范.md §四.2.4）。
 *
 * 判据不是「有没有 hex」，而是「暗色档它会不会变成浅底或深字」：
 * 与暗色纸面 #25282F 对比度 > 3.2 的近中性色 = 会在深色面板上留一块亮斑；
 * 对比度 < 3.2 的文字色 = 在深色面板上读不出来。
 *
 * 台账只能装「写得出理由的刻意保留」，多一条少一条都算失败。
 */
const root = repoRoot();
const { hits, scopedFileCount } = analyzeWorkspace(root);

function describeHit(h: { file: string; line: number; kind: string; selector: string; prop: string; literal: string }): string {
  return `  ${h.file}:${h.line} [${h.kind}] ${h.selector} { ${h.prop}: ${h.literal} }`;
}

describe('夜间适配门禁', () => {
  it('扫到的每个字面色都在台账里（新漏一条就失败）', () => {
    const allowed = new Set(THEME_DARK_LEDGER.map((e) => ledgerKey(e)));
    const unexpected = hits.filter((h) => !allowed.has(ledgerKey(h)));
    const report = unexpected.map(describeHit).join('\n');
    expect(
      unexpected.length,
      `暗色档会在这些地方出现浅底 / 深字，要么换成 token，要么补 body.is-theme-dark 覆盖，\n` +
        `确实要刻意保留的，再写理由进 frontend/lib/theme-dark-ledger.ts：\n${report}`,
    ).toBe(0);
  });

  it('台账里没有过期条目（改好了却不删也失败）', () => {
    const found = new Set(hits.map((h) => ledgerKey(h)));
    const stale = THEME_DARK_LEDGER.filter((e) => !found.has(ledgerKey(e)));
    const report = stale.map((e) => `  ${e.file} ${e.selector} { ${e.prop}: ${e.literal} }`).join('\n');
    expect(
      stale.length,
      `这些台账条目已经不再命中（已经改好，或选择器/字面量变了），请从台账里删掉：\n${report}`,
    ).toBe(0);
  });

  it('台账每一条都有非空理由', () => {
    for (const entry of THEME_DARK_LEDGER) {
      expect(entry.reason.trim().length, `${entry.file} ${entry.selector} 缺理由`).toBeGreaterThan(8);
    }
  });

  it('作用域边界稳定：分享页 / 营销页 / 探针 / 产物目录不在范围内', () => {
    expect(inThemeScope('app/globals.css')).toBe(true);
    expect(inThemeScope('app/cloud.css')).toBe(true);
    expect(inThemeScope('components/room-organizer/panels/agent-panel.css')).toBe(true);
    expect(inThemeScope('components/capture-guide/capture-guide.css')).toBe(true);

    for (const rel of [
      'app/review/review-share-page.css',
      'app/site/share.css',
      'app/pricing/page.css',
      'app/cases/garden-flower-show/garden.module.css',
      'app/tdt-probe/tdt-probe.module.css',
      'public/showcase/assets/site-case-analysis.css',
    ]) {
      expect(inThemeScope(rel), `${rel} 不该进主题作用域`).toBe(false);
    }

    // 兜底：扫描确实扫到了东西。数字突然掉下来通常意味着 walkCss 的排除名单被改坏了。
    expect(scopedFileCount).toBeGreaterThan(40);
  });

  it('Tailwind 的 dark 变体指向 .is-theme-dark（别再退回 .dark）', () => {
    const config = readFileSync(join(root, 'frontend/tailwind.config.ts'), 'utf8');
    // 本仓的外观模式挂在 <body class="is-theme-dark">；若配成默认的 'class'（找 .dark），
    // 组件里写的 dark:xxx 会静默失效且不报错——这正是历轮「明明写了适配却没用」的来源。
    expect(config).toMatch(/darkMode:\s*\[\s*'class'\s*,\s*'\.is-theme-dark'\s*\]/);
  });

  it('浅色岛只罩户外那枚胶囊；面板里的物料库搜索跟着面板走暗色', () => {
    const globalCss = readFileSync(join(root, 'frontend/app/globals.css'), 'utf8');
    const shelfCss = readFileSync(
      join(root, 'frontend/components/room-organizer/panels/workbench-shelf.css'),
      'utf8',
    );
    // 2026-11-30 用户指正：「这里的搜索你就没适配啊」——物料库在暗色面板里还是一枚白胶囊。
    // 根因：两枚胶囊共用 .sc-catalog-search，其中只有户外那一枚（components/outdoor-plan-canvas.tsx，
    // 2026-11-28 用户指令要浅色底）是浅色岛；面板里的物料库（panels/online-model-library.tsx）
    // 同时还带着 .sc-lib-search，必须跟随面板。凡是给 .sc-catalog-search 铺背景的岛规则，
    // 都得带上 :not(.sc-lib-search) 把这枚排除在外。
    const islandBgRules = [...globalCss.matchAll(/body\.is-theme-dark ([^{}]*\.sc-catalog-search[^{}]*)\{([^{}]*)\}/g)]
      .filter(([, , body]) => /(^|;)\s*background\s*:/.test(body));
    expect(islandBgRules.length, '没找到浅色岛的背景规则——岛是不是被整体删掉了？').toBeGreaterThan(0);
    for (const [, selector] of islandBgRules) {
      expect(
        selector,
        `浅色岛漏了 :not(.sc-lib-search)，会把面板里的物料库搜索也刷成白胶囊：\n  body.is-theme-dark ${selector}`,
      ).toContain(':not(.sc-lib-search)');
    }
    // 面板里的这一枚要有自己的暗色档，否则退回 .sc-lib-search{background:#fff} 的白底。
    expect(shelfCss).toMatch(/body\.is-theme-dark \.sc-lib-search[^{]*\{/);
  });

  it('墨底按钮在暗色下不被「按钮一律浅字」压成白字压白底', () => {
    const globalCss = readFileSync(join(root, 'frontend/app/globals.css'), 'utf8');
    const canvasTsx = readFileSync(
      join(root, 'frontend/components/room-organizer/components/outdoor-plan-canvas.tsx'),
      'utf8',
    );
    // 2026-12-01 用户截图：「重画红线」在暗色下是一块空白白条。
    // 根因：那枚按钮背景用 --ink（暗色下翻成浅墨），而
    // `body.is-theme-dark .is-outdoor-card button { color: var(--ink) !important }`
    // 把所有按钮的字都钉成浅墨 → 浅字压浅底。凡是墨底按钮都得挂 sc-plan-solid-btn，
    // 并在暗色块里把字翻回纸面。
    const inkFilledButtons = [...canvasTsx.matchAll(/background: PLANNING_SURFACE\.panelText/g)].length;
    expect(inkFilledButtons, '组件里已经找不到墨底按钮，这条门禁该删了').toBeGreaterThan(0);
    const solidClassUses = [...canvasTsx.matchAll(/className="sc-plan-solid-btn"/g)].length;
    expect(solidClassUses, '墨底按钮漏了 sc-plan-solid-btn').toBeGreaterThanOrEqual(inkFilledButtons);
    expect(globalCss).toMatch(
      /body\.is-theme-dark \.is-outdoor-card \.sc-plan-solid-btn:not\(\[aria-pressed="true"\]\)\s*\{\s*color: var\(--plan-surface\) !important;/,
    );
  });

  it('重复类名抬高特异性是本仓惯例，门禁要认，不能反过来判成缺口', () => {
    // workbench-shelf.css:1024 的 `.sc-lib-search.sc-lib-search` 是为了绕开两份 CSS 的打包顺序，
    // 它和 `.sc-lib-search` 描述的是同一个元素。若这里判 false，谁按惯例写暗色覆盖谁的门禁就红。
    expect(isCovered('.sc-lib-search', new Set(['.sc-lib-search.sc-lib-search']))).toBe(true);
    expect(
      isCovered('.sc-lib-search.sc-lib-search:focus-within', new Set(['.sc-lib-search.sc-lib-search:focus-within'])),
    ).toBe(true);
    // 但不能顺手把「多挂了一个别的类」也当成同一个元素。
    expect(isCovered('.sc-lib-search', new Set(['.sc-lib-search.sc-lib-search-oops']))).toBe(false);
  });
});
