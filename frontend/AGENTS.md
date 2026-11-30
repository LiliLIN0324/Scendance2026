# Frontend ownership

This directory belongs to role A (Sandraddd). Read README.md before changing it.

- Use `../supabase/functions/_shared/domain.ts` and `../client/scene-client.ts` as the backend contract, not the older team draft. Do not fork a parallel wire schema.
- Backend work, database migrations, secrets and root dependency changes belong to B. Propose API changes through a reviewed PR.
- Keep the editor adapter responsible for origin, angle and dimension conversion. Do not silently drop unsupported fields or fabricate cloud asset IDs.
- Local save, mock validation and real cloud verification must be reported separately. No automatic fake account, generation or cloud-save fallback.
- Verify relevant tests, `npm run typecheck` and `npm run build` from this directory. Root `npm test` runs backend tests only.
- Preserve UPSTREAM-LICENSE and asset provenance. Do not commit `.env.local`, node_modules, `.next`, `out` or TypeScript build caches.

## 夜间适配（改任何 `.css` / inline style 前先读这一节）

完整规则见 `../docs/05-设计规范.md` §四.2.1–§四.2.4。这里只放最容易踩的几条：

- **写新样式时就要顺手做完暗色档**，不要等以后补。判据不是「有没有 hex」，而是「暗色下它会不会变成一块亮斑或读不出的字」。
- **不要写 `dark:` variant**。本仓外观模式挂在 `<body class="is-theme-dark">`，不是 `.dark`；Tailwind 已配成 `darkMode: ['class', '.is-theme-dark']`，写成别的选择器会静默失效且不报错。
- 选改法：浅色档差 ≤6 的换成 L1 token；语义浅底/浅边用 §四.6 的 `--tint-*` 组；品牌色或浅色档不能动的，在**组件自己的 CSS 文件末尾**加 `body.is-theme-dark <同一个选择器> { … }`（允许同文件就近覆盖，不要都塞回 `app/globals.css`——那是历轮找不到、只能手补的根因）。
- 暗色覆盖**必须点名同一个选择器**，中间加祖先会被「最后一跳」退化坑掉；焦点环、hover、`:disabled` 各态都要照顾到。
- 允许的例外只有四类，且**必须写进 `lib/theme-dark-ledger.ts` 并附理由**：作用域外（分享页 / 营销页 / 官网 showcase）、画布或底图浮层（底图恒亮）、恒白的几何装饰（分隔环、进度点）、浅色岛（浅色档刻意的白胶囊，2026-11-28 用户指令）。浅色岛的写法是把 `--sc-*` 局部变量钉在岛元素自己身上，见 `app/globals.css` 的 `.sc-catalog-search`。**岛要收窄到具体那一枚**：同名 class 的两枚胶囊可以是两种意图——坐在地图 / 画布上的那枚可以留浅色，坐在面板 / 抽屉里的一律跟随容器走暗色（2026-11-30 用户指正：物料库搜索被户外那枚的岛规则误罩成白胶囊），所以岛规则里每处 `background` 都要带 `:not(.sc-lib-search)` 这类排除，由 `lib/theme-dark-coverage.test.ts` 盯着。
- 新增 `:root` token 必须**同时在 `body.is-theme-dark` 块里给暗色值**（`var()` 在声明元素处冻结，漏了就永远是浅色值）。
- 原生控件（`select` / `input` / `option`）的白底要在容器上声明 `color-scheme`，只改 `background` 挡不住 UA 默认样式。
- 验收：`npm run test:theme`（本目录）。它会把每处未适配的字面色连 `文件:行 选择器 { 属性: 值 }` 一起打出来；确实要保留的，在 `lib/theme-dark-ledger.ts` 里补一条带理由的记录，**多一条少一条都会失败**。根目录可用 `npm run check:theme`。
- 已知盲点：门禁按「暗色纸面」推算对比度，**会整体翻转的反色板（`background: var(--ink)` 之类）内部写死的恒浅色字会被漏报**；改到这类容器时自己看一眼子元素（`.cg-walk` 就是实例）。
- 画布 2D/3D 渲染内容、导出产物（PDF / PNG / SVG / 镜头单）、分享查看页、官网与登录页**不在**暗色作用域内，不用改；这些文件里的字面量不要为了「保持一致」去动。
