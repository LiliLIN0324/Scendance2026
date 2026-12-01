# Agent 对齐框架 + 联网能力 + 交互重构 优化计划（2026-11-30）

- 对标框架：`docs/plans/2026-11-19-chat-first-event-agent-execution.md`（下称「框架」）
- 配套收敛卡：`docs/49-Agent工具循环与双交付形态-对标收敛卡-20261121.md`（下称 docs/49，F1–F5）
- 审计基线：`HEAD c13f2532`，根 `package.json` `4.18.3`，工作树仅新增未跟踪 `数据库/`
- 审计产物（本计划的证据来源）：
  - `.temp/agent-audit/frontend-interaction.md`（前端交互与流程闸门）
  - `.temp/agent-audit/backend-tool-loop.md`（后端工具循环）
  - `.temp/agent-audit/web-retrieval-design.md`（联网与检索）
  - `.temp/agent-audit/framework-conformance.md`（框架逐条对齐）
- 本计划不含任何产品代码改动；唯一已修改的仓库文件是测试夹具 `frontend/scripts/local-agent-browser-probe.cjs`（见 §1.3，未提交）。

---

## 0. 结论三句话

1. **Agent 的自动化面是健康的、可以放心改的**：Agent 相关前端用例 39 文件 / 1179 项全绿，离线回归基线 6/6 全绿，后端 Edge 三入口 `deno check` 干净。真正的问题不在「有没有坏」，而在「能力边界离框架要求还差多远」。
2. **最大的两个缺口**：①**联网检索不在工具循环里**——模型自己无法上网，是否联网由前端一条正则决定（`frontend/components/room-organizer/lib/venue-research.ts:11-17`），21 个后端工具里没有任何 `search_web`；②**个人级名册与座次根本不存在**——只有桌数级安排，模型自己在 `supabase/functions/_shared/outdoor-agent-response-contract.ts:182` 承认「尚未接个人名册排位」。这两条分别对应框架 §4.2 与 §4.4/§5-T5，也分别对应框架 §8 的第 6 条与第 4 条完成条件。
3. **本次「深度使用」撞出一个必须先修的基建事实**：2026-11-30 的提交 `7e70c8b2` 让 brief 默认链 fail-closed（`supabase/functions/_shared/providers.ts:233`），而本地隔离夹具 `tests/local-server.ts:108-111` 仍只注入 legacy 槽密钥，导致**本仓唯一的端到端 Agent 夹具 `npm run dev:agent` 在 brief 环节失效**、前端静默降级成「本地规则理解」。我补齐夹具环境后已复现真实的「需求理解 → 确认」两段（原文见 §1.2），但这说明：**没有这条夹具，任何 Agent 改动都无法做端到端验证**。所以 P0 先修基建。

---

## 1. 本次深度使用与测试的实测证据

### 1.1 我亲自跑的命令与结果

| # | 命令 | 退出码 | 原始结果 |
|---|---|---|---|
| 1 | `npm --prefix frontend run test -- agent` | 0 | `Test Files 39 passed (39)`；`Tests 1179 passed \| 50 skipped (1229)`；`Duration 174.78s` |
| 2 | `node frontend/scripts/evaluate-agent-baseline.cjs` | 0 | `mode:"offline-synthetic"`、`model:"fixed-fixture-not-real-model"`、`externalRequests:"not-performed-by-selected-fixtures"`、`passed:6 / total:6`、`durationMs:6526`、`suites:[{frontend:passed},{backend:passed}]` |
| 3 | `node scripts/run-ts.mjs frontend/evals/brief/run.ts` | 1 | `total:13 passed:12 failed:1`；唯一失败 `elderly_context`，`failures:["未触发追问"]` |
| 4 | `node scripts/run-ts.mjs frontend/evals/brief/run-coverage.ts` | 1（预期非零） | `compound_light` → `missing:lighting`（`coverage` 与 `systemCoverage` 两处都丢）；`single_count`/`chairs_vs_guests`/`explicit_no_checkin` → `delivery:"not_verified"`；`checkin_undecided` → `not_ready` |
| 5 | `node frontend/scripts/local-agent-browser-probe.cjs` | 1 | 修复夹具前：esbuild 5 个构建错误（§1.3）；修复后：第 1、2 段通过，第 3 段 25s 超时（§1.2） |
| 6 | `npm run check:edge`（由 be-loop 代跑） | 1 → 0 | 首次 exit 1 非类型错：Deno 缓存 ACL `failed to create directory ...\deno\npm\...tslib\2.8.1.tmp: os error 5`；换 `DENO_DIR=.temp/agent-audit/deno-cache` 重跑 exit 0（`Check scene-api / generation-worker / reconstruction-worker`） |
| 7 | `npm run check:theme`（前端暗色门禁） | 未跑 | 本次未改任何 `.css`/inline style，故未跑 |

**已验证**：1–6 的退出码与计数。
**未验证**：真实模型行为、真实线上部署版本、生产环境联网检索、刷新恢复 E2E（本会话无生产凭据、无部署权限）。

### 1.2 真实浏览器里的 Agent（修好夹具后）

夹具：`node scripts/run-ts.mjs .temp/agent-audit/local-agent-run-env.ts`（内容 = `scripts/local-agent-run.ts` + brief 槽环境），PGlite 在 `127.0.0.1:54329`，模型为确定性桩 `scripts/local-agent-model.ts`，**不是真实模型**。

面板实际渲染的原文：

```
【输入】8人，室内12×9米，圆桌，宾客先在入口登记，台上要有供演讲者使用的高台
【回复】已记录（待核对）：8 人 · 室内 · 12 × 9 m。关于活动需求，我理解为需要签到区、需要舞台。这样对吗？回复「确认」或「不对」。
【输入】确认
【回复】记下了：需要签到区、需要舞台。可以继续补充需求，或说「出方案」。
【输入】出方案
【结果】25s 内没有出现「确认布置」按钮 → 探针第 3 段断言超时（exit 1）
```

结论：**「自然语言需求 → 结构化理解 → 逐条回读 → 用户确认」这条链在真实浏览器里是通的**，且证据引文（`宾客先在入口登记`、`台上要有供演讲者使用的高台`）与桩模型输出一致。断点在第 3 段「出方案 → 确认布置」：`studioStub.generate` 写成 no-op 是原因之一，但更直接的是监督档位——默认「关键节点」档对 14 件非破坏类写入不提问，直接落盘（`.../lib/agent-supervision.ts:126-129`，`affectedCount` 未超 100 的 `write` 返回 `required:false`），因此面板根本没有「确认布置」这一态。P0-2 已按此修正（探针显式设为「严格」档），三段全过。

### 1.3 夹具失效的根因（已验证，两处独立缺陷）

**缺陷 A：探针内联 stub 随产品代码漂移**
`frontend/scripts/local-agent-browser-probe.cjs` 用 esbuild 把 `../contexts`、`./creative-studio` 替换成内联 stub 模块（`probe:` namespace）。产品代码已新增被导入的导出，stub 未跟进，导致 **5 个构建错误**：

- `No matching export in "probe:editor-context" for import "useSelectionOptional"` @ `frontend/components/room-organizer/panels/agent-proposal-card.tsx:9:24`
- `No matching export in "probe:editor-context" for import "useRoomEditorOptional"` @ `frontend/components/room-organizer/panels/design-history-panel.tsx:4:9`、`.../event-operations-panel.tsx:15:9`、`.../reconstruction-panel.tsx:21:9`
- `No matching export in "probe:studio-context" for import "isUnchangedProposal"` @ `frontend/components/room-organizer/panels/agent-panel.tsx:153:9`

补齐后再跑，`LayoutAgentProvider` 渲染崩：`browser error: studioRef.current.discardPreviewForHistoryReview is not a function`——`window.studioStub` 也缺该成员（真实签名在 `frontend/components/room-organizer/panels/creative-studio.tsx:248`：`discardPreviewForHistoryReview(): boolean`）。我已按 `agent-panel.react.test.tsx:62-93` 的 `studioMock` 形状把 stub 补齐。

**缺陷 B：brief 默认链 fail-closed 后夹具没跟上（2026-11-30 提交 `7e70c8b2`）**
`supabase/functions/_shared/providers.ts:233`：

```ts
if (options?.purpose === 'brief' && !options?.legacySlot) throw new ApiError('MODEL_PROVIDER_INCOMPLETE', 503);
```

而 `tests/local-server.ts:108-111` 的夹具环境只给：

```ts
...(aiFetcher ? { DEEPSEEK_API_KEY: 'test-provider-only', TOKENDANCE_API_KEY: 'test-provider-only', AI_MAX_REQUEST_CENTS: '40' } : {}),
```

这两个正是被 fail-closed 屏蔽掉的 legacy 槽。于是 `scripts/local-agent-model.ts` 里那段 brief 分支（返回 `activityNeeds`）**在本地夹具里永远不可达**，前端按 `frontend/lib/agent-resolver.ts:85` 显示「智能理解服务配置不完整或地址无效，请联系管理员检查。 本次使用本地规则理解，请核对结果。」，并按 `:293` 回「已按本地规则记录可识别的信息；本次没有发起生成，请核对后重新提出。」

我注入 `AGENT_CHAT_BASE_URL=http://127.0.0.1:54329/v1` + `AGENT_CHAT_KEY` + `AGENT_CHAT_MODEL` 后，brief 立刻走通（§1.2 两段原文即修复后的证据）。**这条修复目前只存在于 `.temp/` 的诊断夹具里，尚未落到 `scripts/local-agent-run.ts`。**

---

## 2. 与框架的对齐度总表

| 框架条款 | 状态 | 一句话依据 |
|---|---|---|
| §2#1 同一版本 | PARTIAL | 交付清单吃 `activeFloor.items`（`frontend/components/room-organizer/room-organizer.tsx:5117`），计数吃 `outdoorPlan.facilities`（`.../lib/plan-facility-display.ts:53`）——双真值 |
| §2#2 模型理解/提议/调工具 | PARTIAL | 主干在（`.../lib/outdoor-agent-understanding.ts` 解 `outdoorTurnSchema`，28 个 action），但**仍有 12 处关键词决策点**，且是否联网由一条正则决定 |
| §2#3 可跳阶段 | PARTIAL | 分阶段观感仍在（见 §3 卡片 #1） |
| §2#4 分级监督 | CONFORMANT | 非破坏类自动档直落确认（`.../use-outdoor-agent-workflow.ts:1210-1216`）；破坏类必停 |
| §2#5 信息不足先起稿 | CONFORMANT | `ambiguous_checkin` 等用例通过 |
| §2#6 事实/假设/来源分离 | PARTIAL | 有确认状态的事实存储**在生产不可达**：`venue-facts-panel.tsx` 在 `room-organizer.tsx` 内 0 命中 |
| §2#7 概念稿 ≠ 实测 | CONFORMANT | — |
| §3 六条删除 | 2/6 | #1 闯关卡仍在（`.../panels/outdoor-workflow-card.tsx:562-573/601-620/739`）、#6 固定推荐芯片仍在（`.../panels/outdoor-task-card.tsx:58`，硬编码 13 处） |
| §3 八张新增卡 | 3 齐 / 5 半 | **人员与座次 MISSING**；场地推荐、场地范围、方案预览 EXISTS |
| §4.1 事实+附件 | PARTIAL | 正文真提取在 `.../lib/agent-documents.ts:37`（逐页/段/行溯源）；但确认状态不可达 |
| §4.2 联网调研 | PARTIAL → **工具循环已接入** | 保留产品端点预取（`functions/api/venue-research.ts`），并新增 `search_web` / `fetch_page` 进模型工具循环（`_shared/agent-web-search.ts`）。仍缺：本机 `TAVILY_API_KEY` 为空 ⇒ 运行期 `not-configured`；工具结果的来源未回传前端（见 §4 P1 落地结果）。 |
| §4.3 自动边界 | PARTIAL | 四类分层依据 + 自动提案 + 水/水道排除有；入口/建筑/树/不可用区未找到，分时复用未找到 |
| §4.4 人员/物料/动线 | PARTIAL（「人」这半 VIOLATED） | 见 §3 缺口 1 |
| §5 T0–T8 | T0 达成；T1/T2/T3/T4/T6 PARTIAL；**T5/T8 NOT STARTED**；T7 已取消 | — |
| docs/49 F1 | **NOT STARTED** | 无 `query_area/find_flat/place_zone/place_facility/lay_path/clear_area`；循环上限只有 6 轮（`_shared/agent-runner.ts:692`） |
| docs/49 F2 | **NOT STARTED** | 后端只有意图分类（`_shared/agent-runner.ts:238-247`），`executionMode` 无人消费；F2 无 wire 位 |
| docs/49 F3 | **NOT STARTED** | `_shared/agent-contract.ts` 无 deliverable 模式 |
| docs/49 F4 | PARTIAL | catalog 有注入（`_shared/agent-runner.ts:564`），无按活动类型裁剪 |
| docs/49 F5 | PARTIAL | 逐轮思考 ≤400 字 / 6 轮（`_shared/agent-events.ts:17-18`），不是逐步 |
| §8 八条完成条件 | 达成 1 / 部分 3 / **未达成 3** / 推定未达成 1 | 未达成：#1 手画关卡、#4 名册、#6 阶段截图；推定未达成 #8（`docs/49 §八` 明写 `placeSteps` 需 Edge Functions 重新部署） |

---

## 3. 差距清单（按影响排序）

1. **个人级名册与座次不存在**（框架 §4.4 / §5-T5 / §8#4）。只有桌数级 `_shared/agent-contract.ts:12/22` 与程序化人群；模型自陈见 `_shared/outdoor-agent-response-contract.ts:182`。T5、§4.4、§8#4 全部挂在这一条上。
2. **联网不在工具循环里**（§2#2 / §4.2 / §8#6 的一半）。21 个工具无一联网检索（`_shared/agent-runner.ts:91-110`，我已复核）；触发与否由 `frontend/components/room-organizer/lib/venue-research.ts:11-17` 的正则决定；正则外的话术永远走不到联网。→ **P1 已补上工具循环（`search_web`/`fetch_page`），正则降为预取快捷方式**；剩余缺口是「工具结果的来源要回传前端」（无 wire 位）。
3. **双真值 12 处 legacy 回落**（§2#1）。交付清单与计数读不同的数据结构，且没有任何条目负责发现不一致。
4. **有确认状态的事实存储不可达**（§4.1）。`venue-facts-panel.tsx` 未挂载，生产只剩失效门 `.../lib/venue-fact-epoch.ts`。
5. **应用自己注入硬编码推荐**（§2#2 / §4.2 的自相矛盾）。提示词严禁凭记忆写场地名（`_shared/outdoor-agent-response-contract.ts:180`），但应用注入 6 家固定场地（`.../lib/wedding-venue-catalog.ts:123` → `.../lib/outdoor-agent-understanding.ts:168`）与 3 条固定小红书笔记（`.../lib/venue-research.ts:5-9`）。
6. **落位被拒无恢复路径**。`frontend/components/room-organizer/lib/wedding-layout.ts:1205` 拒了不重试，前端静默跳过空 `placeSteps`。
7. **交互面重复与死胡同**（§3、§九）。见 §6。
8. **循环上限与框架志向不匹配**：6 轮 / 每轮 ≤12 次工具调用，而 docs/49 F1 的目标是「一句婚礼需求 ≥20 步连续施工」。
9. **成本闸门未生效**：`supabase/functions/_shared/provider-cost-bound.ts` 与 `minimax-tool-rehearsal.ts` 仅有测试引用（`tests/provider-cost-bound.test.ts:2`、`tests/minimax-tool-rehearsal.test.ts:2`），live 路径不强制。
10. **`turn-brief.ts` 只认 21 个工具里的 14 个**（`_shared/turn-brief.ts:23-38`），7 个 `*_plan_*` 工具回落成 `'write'`，导致停滞检测与预算提示误判整个户外工具族。

---

## 4. 优化计划（P0–P5）

写范围一律列在每批；**除 P3-R10 外，没有任何一条触及 `AGENTS.md` §六 的 5 个独占文件与 2 个禁改几何基线文件。**

### P0 · 证据基建：让 Agent 改动可以被端到端验证（0.5–1 天，最先做）

| 编号 | 改动点 | 验收 |
|---|---|---|
| P0-1 | `scripts/local-agent-run.ts`：给 `startLocalServer` 传 `env`，注入 `AGENT_CHAT_BASE_URL` / `AGENT_CHAT_KEY` / `AGENT_CHAT_MODEL`（本地环回即可） | `npm run dev:agent` 后 brief 不再回落「本地规则理解」；探针第 1–2 段通过 |
| P0-2 | `frontend/scripts/local-agent-browser-probe.cjs`：把内联 stub 抽成与 `agent-panel.react.test.tsx:62-93` 的 `studioMock` 同形的共享夹具，并让 `studioStub.generate` 走通「出方案 → 确认布置」；加 `package.json` 脚本（如 `agent:probe`） | 探针 exit 0，三段全过 |
| P0-3 | 新增探针的 CI 入口（或并入现有前端验证脚本），防止再次漂移 | 探针进 CI 后，删除 stub 里任一导出必须让 CI 变红 |
| P0-4 | 联网/模型 smoke 用例：无 key 必须 **skip** 而非 pass（web-design §6） | 无 key 时报告显式 `skipped` |
| P0-5 | `package.json` 的 `check:edge` 补上 `conversation-api/index.ts` | `npm run check:edge` 覆盖 Agent 自己的入口 |

> 为什么排第一：P1–P5 每一条都需要「跑起来看」的验证手段，而现在这条手段是坏的。

### P0 落地结果（2026-11-30，已提交）

| 编号 | 实际改动 | 验收证据 |
|---|---|---|
| P0-1 | `scripts/local-agent-run.ts` 注入 `AGENT_CHAT_BASE_URL/KEY/MODEL`（环回 54329，请求由注入 fetch 桩接管） | 探针第 1–2 段原文「已记录（待核对）…需要签到区、需要舞台」+「记下了…」 |
| P0-2 | 内联 stub 抽成 **`__testfixtures__/studio-agent-fixture.ts`**（类型 = `ReturnType<typeof useStudioAgent>`）；esbuild 入口抽成 `frontend/scripts/local-agent-probe-entry.cjs`；探针显式 `setAgentSupervision('strict')` | `npm run probe:agent` 退出码 0，三段 + stale A→B→A 全过（`count:14, modelCalls:1`） |
| P0-3 | 新增 `tests/agent-probe-bundle.test.ts`（进根 `npm test`） | 故意删掉 stub 的 `useSelectionOptional` → `No matching export` → 用例红（已实测，随后还原） |
| P0-4 | 新增 `tests/venue-research-live.test.ts`，`describe.skipIf(!TAVILY_API_KEY)` | 无 key：`Test Files 1 skipped | 1`，不计为通过 |
| P0-5 | `check:edge` 增补 `conversation-api/index.ts` | 四个入口 `deno check` 全过（`DENO_DIR=.temp/agent-audit/deno-cache`，exit 0） |

**实测更正**：第 3 段的直接原因不是 `generate` no-op，而是默认「关键节点」档下 14 件 `write` 不触发确认（见 §1.2）。`generate` 仍是空实现，但本探针走的是本地草案路径（`connection:'离线引导'`），不经过它。

**未验证**：真实模型行为、线上部署、真实联网检索（无 `TAVILY_API_KEY`，smoke 恒 skipped）。

### P1 · 联网进工具循环（框架 §4.2，3–5 天）

| 编号 | 改动点 |
|---|---|
| P1-1 | 新增 `supabase/functions/_shared/agent-web-search.ts`（照 `_shared/agent-place-search.ts` 形状）。**需人 review：新增 `_shared/` 契约文件** |
| P1-2 | 工具 `search_web`：`z.strictObject({ query: 2–120 字，禁 URL 与控制符 })`；输出 `{ providerId, retrievedAt, results:[{ id:'W1', title, url, snippet, excerpt?, publishedAt?, sourceType, contentStatus }], missingEvidence, notice }`，`id` 沿用既有 `W{n}` 约定 |
| P1-3 | 工具 `fetch_page`：只能抓 `search_web` 返回过的 URL（模型永不直接给 URL）；复用并加强 `frontend/components/room-organizer/lib/venue-research.ts` 侧的 `publicResearchUrl` 校验（**已知缺口：只校验字面 host，不防 DNS rebinding**）；`redirect:'error'`、≤500KB、≤8s、先取 robots 再判、拒 PDF、拒内网 |
| P1-4 | 9 处插桩点（漏一处编译不过，天然护栏）：schemas `_shared/agent-runner.ts:91-110`、descriptions `:111`、`summarizeToolArgs` `:131`、`progressLabels` `:167`、`phaseOfTool` `:173-178`、`placeReady` 旁加 `webReady` `:588`、offered 过滤 `:713-715`、二次闸门 `:810`、分派 `:901` |
| P1-5 | 摘掉前端正则的独断权：`frontend/components/room-organizer/lib/venue-research.ts:11-17` 的 `isVenueResearchRequest` 降级为「快捷触发」，不再是联网的唯一入口 |
| P1-6 | 结果回灌前 `JSON.stringify` 并剥 URL（对齐 `frontend/components/room-organizer/lib/venue-research.ts:64` 的既有做法）；抓取文本恒为**不可信数据**（先例：`_shared/assistant-chat.ts:9`、`_shared/ai.ts:10`） |
| P1-7 | 去重需去 tracking 参数（现状仅 `seen.has(url)`）；实体 key 区分酒店 vs 其草坪；容纳/承租/价格/档期四类 claim 各自 `sourceId`；**schema 结构上不提供匹配率字段**，排序用 `rankReason[]` |
| P1-8 | 预算与降级：每回合 3 / 每 run 8 / 服务端日上限；三态 `not-configured` / `unavailable` / `empty` 一律保留本地路径并给 `missingEvidence`，超限降级不报错 |
| P1-9 | 前端宿主：扩 `frontend/components/room-organizer/panels/agent-research-sources.tsx`；新建候选比较卡 `agent-venue-candidates.tsx` |
| P1-10 | 测试：照 `tests/agent-place-search.test.ts` 四个 it 骨架加 8 条（未配置不发请求且 `fetcher` 未被调用、空结果不编造、robots/MIME/超字节拒绝、去重、实体不串、结构上无匹配率字段）；扩 `tests/venue-web-research.test.ts`；跑 `check:edge` + 根/前端 test + typecheck |

### P1 落地结果（2026-11-30）

| 编号 | 实际改动 | 验收 |
|---|---|---|
| P1-1 | 新增 `_shared/web-evidence.ts`（URL 归一化/实体键/逐条取证，纯函数）与 `_shared/agent-web-search.ts`（工具契约+预算+受限抓取） | `deno check` 两文件 + 四入口 exit 0 |
| P1-2/3 | `search_web`（2–120 字、禁 URL/控制符）；`fetch_page` 只认 `W{n}`（服务端映射回 URL），robots 取不到即拒、PDF/非文本/超 500KB/超 8s/重定向一律拒 | `tests/agent-web-search.test.ts` 12 条全过 |
| P1-4 | `agent-runner.ts` 十处：import、schemas、descriptions、summarizeToolArgs、progressLabels、phaseOfTool、webReady+offered、二次闸门、分派、回执净化 | `tests/agent-web-loop.test.ts` 3 条（可见性/降级/不泄漏）全过 |
| P1-5 | `isVenueResearchRequest` 降为「预取快捷方式」，注释写明正则外仍可由模型工具循环联网 | — |
| P1-6 | 回执先 `JSON.stringify` 再剥外链；删 `entityKey`；notice 标注「不可信数据」 | 模型可见副本不含域名/密钥（断言） |
| P1-7 | tracking 参数先删再去重；同实体只留首条；四类 claim 各自 `sourceId`；**schema 无匹配率字段**，排序只给 `rankReason`（可回指或 `local-only`） | 单测按结构断言 |
| P1-8 | 每轮 3 / 每 run 8（`WEB_SEARCH_MAX_PER_TURN`、`WEB_SEARCH_MAX_QUERIES_PER_RUN`），超限返回 `budget-exhausted` 不抛错；三态保留本地路径并给 `missingEvidence` | 单测覆盖预算用尽 |
| P1-9 | `agent-research-sources.tsx` 扩：`publishedAt`/`sourceType`/逐条 claim（`未取证`）/`missingEvidence`；Pages 端点同步填同形字段 | 前端 `venue-web-research` + `outdoor-agent-venue-research` 8 条全过 |
| P1-10 | 新增 15 条单测 | 根 typecheck / 前端 typecheck / `check:edge` 均 0 |

**未做（写清原因）**：
- **候选比较卡 `agent-venue-candidates.tsx` 未新建**：后端工具结果的来源目前只回给模型，没有 wire 字段带回前端；先建一张没数据的卡等于假 UI。需要 `_shared/agent-contract.ts` 加可选 `researchSources` 并打通前端（需人 review）。
- **服务端日上限/持久缓存**：按审计 §4.5 保守建议，本版只做同轮/同 run 内存计数，不引入迁移或 KV。
- **DNS rebinding 防护**：只校验字面 host（沿用既有口径并在代码里写明）。
- **隐私项未定**：`researchVenues` 仍把用户消息前 160 字出网，脱敏方案待人拍板。
- 真实检索未验证：本机 `TAVILY_API_KEY` 为空，`tests/venue-research-live.test.ts` 恒 skipped。

**隐私项（需人拍板）**：`frontend/components/room-organizer/lib/venue-research.ts:64` 现在把用户消息前 160 字原样出网，P1 落地前需评估脱敏。

### P2 · 监督闸按后果分级（docs/49 F2，2–3 天）

| 编号 | 改动点 |
|---|---|
| P2-1 | 后端 `_shared/agent-runner.ts:238-247` 的意图分类之外，真正消费 `executionMode`；`_shared/agent-contract.ts:105-118` 的 `agentRunSchema` 只增**可选**字段承载审批请求/回执（`strictObject` add-only） |
| P2-2 | 分级：建设类（空地放分区/设施/动线）默认自动档直落；**破坏类（clear、覆盖既有实体、改已确认边界）无论档位一律停下等批准**；批准卡三键「批准 / 不用（跳过该步继续）/ 取消任务」+ 自由文本，并记录用户原话 |
| P2-3 | **不改** `docs/44` 的确认门语义，只在 `frontend/components/room-organizer/lib/agent-action-risk.ts:18` 与 `agent-supervision.ts:91` 上加「破坏既有实体」档 |
| P2-4 | 去掉「计划先行」闸（框架 §3 删除项 #4 的残留） |

### P2 落地结果（2026-12-01）

| 编号 | 实际改动 | 验收 |
|---|---|---|
| P2-1 | `agent-contract.ts` 增可选 `approval`（`approve`/`skip`/`cancel` + 用户原话 `note`），旧客户端不发即无审批语义；`agent-runner.ts` 新增导出纯函数 `destructiveCandidateApproval`，`cancel` 直接收尾不调模型，direct 档破坏性候选把「先确认」写进回话 | `tests/agent-approval-contract.test.ts` 7 passed |
| P2-2 | 破坏类在 `gateAction` 中**先于档位判定**：自动档不再放行删除/覆盖；理由句带影响件数（「会覆盖或删除现有 14 件」）；确认卡沿用既有三动作（确认 / 撤回 / 取消任务） | `agent-supervision` 18 passed |
| P2-3 | 户外 `outdoorActionRisk` 补「改已确认分区边界」= 破坏既有实体（原先只覆盖边界/锚点与设施模板替换）；`docs/44` 确认门零改动 | `agent-action-risk` 5 passed（含新增边界变更→自动档仍 required） |
| P2-4 | **未删**，理由见下 | — |

**P2-4 未做（证据）**：全仓 grep 只命中本计划与 `docs/49`；现码中唯一的「计划先行」是 `use-outdoor-agent-workflow.ts:3281` 的 `先给/列/拟/出/看…计划` 分支——**由用户显式索取触发**，不是对普通请求的闸（普通请求根本不进这个分支）。删掉会让「我先看看计划」变成「它直接动手」，属回归。框架 §3 原文不在仓内（`.temp/agent-audit/` 已清空），需补齐原文后再判；本条保持待定。

**未验证**：`approval` 的持久化回传（`scene_private.agent_view()` 是显式白名单，结构化字段要加列/迁移，本批禁止动迁移）；真实模型在 direct 档下的实际取舍。


### P3 · 交互流程重构（框架 §3 + §九，3–7 天）

**已落地（2026-12-01）**：D1（耗时印两遍）、D2（流线/分区两卡的事实句去重）、D3（座位不足句两条分支合一）、⑤（图注随每条归档运行重复）——见提交 `86eb001d`；R5（两个「停止」合一：本机与云端共用一本账，停止只写一次请求）——见提交 `2698402e`。
**待做**：R2（面板内旧提案 store）与 R1 的收尾（过程渲染四套合一只做了云 run 那一半）。R9 见 `aa896c16`；R6 见 `6401ddc9`；R4 见 `4ba08aa4`；A4 首批见 `c43b6624`。R10 仍需先登记 `HANDOFF.md`。

**R1/R2 评估结论（2026-12-01 第四轮，接手者请先读）**：两条都不是「最小切片」量级——R2 要拆掉 `agent-panel.tsx` 的 `setLocalProposal`/`proposal` 本地副本（约 862–880、2235、5121 一带）改读共享提案状态，会动确认主链；R1 剩的是本地 ToolCallTrace 与 AgentRunPanel 的并排渲染（`:5045`/`:5046`），要先证「本地跑时 AgentRunPanel 是否也为空」才能判定是并排还是已让位。无人值守的半小时轮次不适合推这两条，建议给人带完整一轮时间做。

**R1 本地一半的查证（2026-12-01 第十七轮，接手者请先读）**：试过把「让位」条件从「只看回执」扩到「回执或步骤」（`layout` 层一记账就让聊天清单让位给 AgentRunPanel），`agent-panel.react.test.tsx` 立刻红 1 例——「shows one short conflict card when confirm is refused twice」点的是 `.ap-tool-rows` 里的「椅子和圆桌叠在一起」（418 passed / 1 failed，`:544`）。即本地冲突链的**可点细节入口只长在 ToolCallTrace 上**，不能按「一个面板」直接合；合之前得先定「冲突详情挂谁」，属人工一整轮的量。该试验已整体回退（`lib/tool-trace.ts`、`agent-panel.tsx` 与 HEAD 逐字一致，未留死代码）。R2 仍是九处写点（`:891` `setLocalProposal` 定义 + `:1477/:1516/:1550/:1615/:2246/:2252/:2429/:2679/:2747`），会动确认主链。

见 §6 的逐条清单。要点：重复态渲染合并、两套停止语义合一、队列去轮询、死代码清理。**仅 R10 触及独占文件，须先登记 `HANDOFF.md`。**

### P4 · 个人级名册与座次（框架 §5-T5，5–8 天，最大缺口）

- 稳定人员 id + 称谓/姓名；家庭与同行关系；出席状态；照料需求；分环节角色与点位（仪式座次 / 宴席桌次 / 合影位置 / 时间动线）。
- 名册合计与申报人数**并列显示差异，不静默覆盖**；**不推断亲属关系**；现有 staff/post 模型不能替代具名宾客名册。
- 硬约束与优化偏好分开；冲突必须点名对象并给出取舍，不做「清空重来」。
- 动线至少区分：普通宾客 / 婚礼主角与仪式 VIP / 服务人员。
- 验收：每位出席者都有安排或明确的未安排原因；人数与物料数量一致。

### P5 · 双交付形态与过程留痕（docs/49 F1/F3/F5，5–10 天）

- F1：把 6 轮上限放到 >20 步的施工循环（画布工具集 + 每步读数回灌），超限走 docs/47 E1 三级降级话术，绝不静默截断。
- F3：请求语义分类 `proposal` / `execution`，proposal 在草稿层可见可拖，确认后**一张撤销票**转正。
- F5：逐步思考（1–3 句）进任务卡，卡片显示步数/改动数，步链进卡历史。

**明确不做**：T7（公益 / 跨活动类型迁移，用户已取消）；不删不改 `UPSTREAM-LICENSE` 与素材溯源；不擅自改迁移、Edge 契约、根依赖、CI。

### 4.9 总清单（2026-12-01 按用户方向重排）

用户 2026-12-01 拍板的三句话是本清单的排序依据：**权限尽量给 AI；新增直接做；破坏类一颗确认按钮，点了就执行；文本引导少一点；Agent 要能联网、能看图片、能在地图上快速做场地设计。**

#### 已完成（可复查）

| 编号 | 内容 | 提交 / 证据 |
|---|---|---|
| P0 | 探针夹具、stub 抽取、探针进根测试、live smoke 无 key 即 skip、`check:edge` 补 `conversation-api` | `dad94a75` |
| P1 | `search_web` / `fetch_page` 进工具循环；三态降级；预算；逐条取证；无匹配率字段 | `12702290`，15 条单测 |
| P2-1 | `approval` 契约（add-only）＋服务端第二道破坏判定＋`cancel` 收尾 | `d78f5afd`，7 条单测 |
| P2-2（新形态） | **破坏既有实体 = 一颗「确认并应用」，点完即执行**；不再设三键审批卡 | `d78f5afd` |
| P2-3 | 破坏性判定先于档位：三档都停；户外改分区边界算破坏 | `d78f5afd`，23 条单测；**2026-12-01 去重（`9c2b51a1`）**：这条判定在 `agent-action-risk.ts` 里原样写了两遍，收成一处并补「按 id 对位而不是按数组顺序」的用例，规则本身未改 |
| P2-5 | **默认监督档改为自动**：新增、调整、大范围新增（含 101 件）直接落盘并留痕 | `fb507060`、`3ea4c42b` |
| P3 D1/D2/D3/⑤ | 四处重复文案收敛 | `86eb001d` |
| P3 R5 | 两个「停止」合为一个语义（本机与云端共用一本账） | `2698402e` |
| P3 R1（部分） | 云端 run 在跑时只留一套执行过程；`cancel` 加 try/finally 与 `cancelRef` | `3ea4c42b` |
| P3 R9 | 删 `AgentReopenCard` / `mascotOf` 死代码：全仓无调用面，连专用 import 与 `MASCOT_DIR` 一并收走（111 行删除） | `aa896c16`，15 文件 497 passed |
| P3 R6 | 撤掉任务卡上应用自塞的示例芯片（10 处整键删除 + 1 处只留回显），保留 `:2006`/`:2016` 回显用户原话的重试芯片 | `6401ddc9`，2 文件 417 passed |
| P3 R4 | 户外卡收场（confirmed/withdrawn）写进同一本 `agent-decision-log`；`replaced` 不记（系统顶替，不伪造用户否决） | `4ba08aa4`，新增 5 例 + 175 passed |
| A4（首批） | 导出卡不再解释「文件里含什么」（§九 第 3 类），保留「只是候选，还没发送」状态回执；测试改按位置断言不渲染 | `c43b6624`，415 passed |
| R4 联动护栏 | 户外卡确认/撤回进 `agent-decision-log` 的钩子层用例（未做决定不记、approved/rejected 各归位） | `ed3805c0`，141 passed |
| R9 收尾 | 删零调用导出 `bingoHeaderStatus`（`FAILED_STATES` 仍在用，保留） | `704b5848`，556 passed |
| **P2-4（判定）** | 「计划先行」闸**保留**：框架 §3 原文针对的是「普通动作都要求批准计划」，不是用户自己索取计划；判定条件抽为 `wantsPlanFirst` 并钉两组用例 | `ec1ca7b7`，143 passed |
| A4（第二批） | 教程卡删免责尾注「非室内场景 Beta，质量可能不稳」（§九 第 2 类）；重建卡能力边界句保留；新用例按位置断言「世界卡卡底无 foot」 | `d13f38a5`，2 passed |
| P4（第一片） | 名册→座次/人数纯函数 `planRosterSeats`：每人要么有位、要么带原因（declined / opted-out / no-show / waitlisted / no-seat）；随行整体占位；空座与未座人数如实计数 | `32736687`，8 passed |
| P4（第二片） | 人数与座位供给对账 `checkSeatSupply`：供给数归一（负数/小数/NaN→0）；gap 三态 matched/short/idle；收紧时 `seatsToAdd` 恒等于 `headsUnseated`（有用例钉住两口径同源） | `0bbeae58`，14 passed |
| P4（第三片） | 纯函数层改吃真实 `Roster`（`noShow`/`role`/ optedOut），补 `seatStart` 与 `notAttending` 归组；新增名单卡 `event-profile/roster-card.tsx`：名单上传后自动排座，缺座/空座/缺席按原因显示且只在真出现时渲染 | `ab180094`，纯层 15 + 卡片 7 passed；build 0 |
| P4（第四片） | 对话改座地基 `applySeatAssignments`：改座只挪被点名的人、不踢人；四类冲突各有原因（unknown-guest / not-attending / out-of-range / occupied）；卡片标「（改）」并成句说清没成的原因 | `652c99a1`，纯层 21 + 卡片 10 passed；build 0 |
| P4（第五片） | 对话改座落地：`parseSeatMove`（人+第 N 席，中/阿拉伯数字）→ `resolveSeatGuest`（精确再包含，多个不猜）→ `applySeatMoveCommand`（复用 `applySeatAssignments`）；**成功才写 `agent-decision-log`**（label「座位：张三 第 5 席」，reason 存原话），没换成不伪造否决 | `9404977d`，17 passed |
| P4（第六片） | 接进发送口：`send()` 开头先判改座（名单在场且能解析才拦），回执直接 `say` 进对话流、不叫模型；新增 `panels/seat-roster-store.ts` 做名单快照（`setSeatRoster`/`clearSeatRoster`/`takeSeatMoveReply`），换名单清掉人工改座 | `feb3c22c`，store 6 passed / 面板 417 passed |
| P4（第七片） | 两人对调：`parseSeatSwap`（两个名字都点名才认，带「第 N 席」的句子仍归单人改座）→ `applySeatSwap`（原子：越界/被第三方占着/有人没座/同一人，一侧不成两侧都不动）→ `replaySeatChanges` 按发生顺序重放单人改座与对调，同一个发送口拦住；换成才留痕（「座位：张三 ↔ 李四」）。**共同契约 `RosterSeatConflict` 未动**：对调多出的 `not-seated`/`same-guest` 走单独 `RosterSeatSwapRefusal`，名单卡与既有 4 类冲突读点零改动 | `283984a8`，纯层 28 + 指令 26 + store 8 passed；面板与名单卡 427 passed \| 47 skipped |
| P4（第九片） | 名单文件入口：`parseRosterFile({name,text})` 读 CSV / TSV / TXT（`.csv` 逗号、`.tsv`/`.tab` 制表符、其他按首行内容判断，判不出就退回「每行一人」）；去 BOM、跳过「姓名/角色」表头、引号内的逗号与 `""` 转义、空文件报错不返回假成功；贴文本与读文件共用一套 `acceptEntry`（必填 / 80 字 / 重名 / 2000 上限），行号按文件物理行 | `0793d9d9`，`seat-roster-file` 8 + 入口 14 + 卡片 13 + 纯层 9 + 持久化 7 + store 10 = 61 passed；双 tsc 0；改动 6 文件定向 eslint 0。全仓 lint 报 457 errors 但均不在本片文件内（他人进行中改动），未跑 build |
| P4（第八片） | 名单卡把「对调没成」的原因也说出来：`replay.refusals` 与单人改座 `conflicts` 并进同一冲突区块，六类拒绝（occupied / out-of-range / not-attending / not-seated / same-guest / unknown-guest）各一句最短事实句；对调生效时两人各标「（改）」、座位互换且不报冲突；两者都为空时该区块根本不渲染。**共用契约 `RosterSeatConflict` 未动** | `9e32779d`，卡片 13 + 入口 12 + 改座指令 26 + 纯层 28 = 79 passed；双 tsc 0。**lint 未验**：本机 `frontend/node_modules` 缺 `ansi-regex`、eslint bin 也不在，属依赖树损坏（未重装，避免踩另一会话在改的 `frontend/package-lock.json`） |
| P4（第七片） | 名单入口：新增 `lib/seat-roster-input.ts`（贴名单 → 姓名/角色切行：制表符、中英文逗号、竖线、两空格；单空格不切；重名报行号；上限 2000 与 `rosterSchema` 同值）与 `lib/seat-roster-persist.ts`（按项目 scope 落本机草稿，读写一律不抛）；`event-profile/roster-intake.tsx` 贴名单 + 现场座位数 → `setSeatRoster` 落快照并渲染名单卡（清空同步清草稿）；挂进 `event-operations-panel.tsx` 的 compact 门面「名单与座次」折与完整模式。**不碰**独占五文件、几何基线、Edge/DB/迁移/根依赖/CI | 本轮提交，纯层 9 + 入口 9 + 面板 35 passed；验证与未验证项见提交说明 |
| A4（第三批） | 运行卡 0 轮时不印「已进行 0 轮模型调用」（当前卡 + 归档条各自按位置加条件）；新用例锚 `.ap-run` 断言副行不渲染 | `ffbf1188`，35 passed / 面板 415 passed |
| A1（看图进工具循环） | 契约 add-only 增 `images`（`data:image`/https，≤4 张、单张 ≤2M）；`agentUserMessage` 纯函数：无图时首条 user 消息逐字保持字符串、有图时文字在前 `image_url` 在后；附图时请求体预算单列 1.8MB；室内生成按 `lib/agent-vision` 与需求提取共用同一份预算送图 | `486cab50`，`tests/agent-image-loop.test.ts` 5 passed；根/前端 typecheck 0；`check:edge` 0。**未验证：真实模型端到端看图**（本机无可用 key），只验了契约、消息形状与编译 |
| A4（第六批·收口） | `generated-model-library.tsx` 两处未登录副行不再复述 H2「历史模型」：无会话 → 「登录后可见。」，未登录云项目 → 「登录云项目后可见。」；该组件原有 23 例全保，另增 2 例位置断言（无会话提示不含「历史模型」；未登录副行只写条件、旧句不出现） | `cc3b15ca`，25 passed；前端 typecheck 0；改动 2 文件 eslint 0 errors |
| A4（第五批·扫查） | 全站扫查两个脚本（同文件同一句中文出现 ≥2 次、`<h2>/<h3>` 标题被正文整句复述）跑遍 `frontend/components`：命中的真违反只有云端案例目录未接通句（同一句写 3 遍 + 写的是后端实现原因）→ 提成 `CATALOG_UNAVAILABLE` 常量、改为「一句现状 + 一句下一步」；`cloud-case-catalog.react.test.tsx` 原 4 例保留，只补 2 处位置断言（未接通行出现且不含「这套后端」、空状态行互斥） | `93edbc73`，目录 5 passed、`cloud` 16 文件 240 passed；双 tsc 0；改动文件 eslint 0 errors。**过程更正**：首次提交误将该测试文件当不存在而整文件覆盖，同轮内按 `^` 原文恢复后才 amend（未推送，未改写远端） |
| A4（第四批） | 圈区域气泡删按钮上方引导句「要不要直接在 2D 上把提议的区域圈出来？」（§九 第 3 类）；案例管理未接通空状态由「现状 + 能力实现理由」压成「一句现状 + 一句下一步」（§九 第 4 类）；两处均按位置断言不渲染 | `f5ebb563`，case-admin 13 passed、agent-panel 415 passed \| 47 skipped；前端 typecheck 0 |

#### 待做（按新方向重排，上面的先做）

| 编号 | 内容 | 验收口径 | 依赖 / 备注 |
|---|---|---|---|
| **A1** | **看图**：把本轮图片接进 Agent 工具循环（现在只进 brief 提取模型），模型能边看边在地图上画 | 模型回复能引用图片里的可见内容；无图时行为不变 | **已落（`486cab50`）**：契约 add-only `images` + `agentUserMessage` 多模态首条消息 + 附图预算 1.8MB + 前端送图。**真实模型已验证（§8：MiniMax-M3.1-Flash 工具循环 4 次请求完成 get_scene / find_free_areas / submit_candidates，候选解释引用颜色、形状与 K7）**；室内附件 UI 未改（沿用已有入口）；未冒充生产画布 E2E |
| **A2** | **联网默认可用**：线上配 `TAVILY_API_KEY`，未配置时的降级话术与本地路径不变 | 配 key 后 live smoke 由 skipped 转通过 | **已落（`c99aa6de`，详见 §9）**：Cloudflare Pages production secret 与 Supabase 均已配 `TAVILY_API_KEY`（Supabase 另配 `AGENT_WEB_SEARCH_ENABLED=1`），`scene-api` v89 / `conversation-api` v73 已发布；正式域名 `/api/venue-research` HTTP 200 / status=ok / sources=5 / read=5 / keyLeaked=false；`tests/venue-research-live.test.ts` 1 passed。边界：未验登录后的生产 Agent 完整工具循环，不把本机函数验证当生产 E2E |
| **A3** | **地图一步成版**：`design-event` 单轮成稿，分区/物料/动线一次给全，中途不再逐步确认 | 一句「做一场 80 人发布会」到可确认的一版，最多停 1 次（破坏类除外） | 默认自动档已就位；缺的是单轮生成的完整性 |
| **A4** | **文案瘦身**：按 §九 只留会改变决定的信息（空状态两行内、删按钮旁提示、删复述副标题） | 常驻提示都有条件，无条件时不渲染（按位置断言） | **已落四批**：首批 `c43b6624`（导出卡侧注）、第二批 `d13f38a5`（教程卡免责尾注「非室内场景 Beta，质量可能不稳」删，重建卡能力边界句保留）、第三批 `ffbf1188`（运行卡 0 轮副行）、第四批 `f5ebb563`（按钮旁引导句、空状态能力解释）。**已收口（`93edbc73` 扫查 + `cc3b15ca` 最后一处）**：全站两份扫查脚本跑过、命中的违规全部改完且每个改动都带位置断言，A4 无剩余 |
| P3 R1（剩余一半·已落） | 冲突详情挂 `ToolCallTrace`（「执行过程」行内多一行真实原因），不挂 `AgentRunPanel` | 本地无云端 run 时点冲突行能看到真实原因；云端 run 时不出现第二份 | **已落（`114bef51`）**：`AgentStepLogEntry`/`ToolTraceStep`/`ToolTraceRow` 增 `detail`，`pushLocalLayoutStep` 第 4 参数携带 `raw`；`agent-panel.tsx:2831` 话术改为「物料有冲突，这版没应用」。`agent-panel` 419 passed \| 46 skipped、`tool-trace` 4 passed、双 tsc 0、改动 6 文件 eslint 0 errors |
| P3 R2 | 旧提案 store（R9/R6/R4 已落地） | 各文件用例全绿；面板不留第二套提案状态 | **已落（详见 §8 P3 R2 行）**：路线/分区的旧兼容预览合并为互斥 union 槽，现代 `applyPlan` 桥仍由同一 workflow 持有预览，`beginOutdoorTask` 清兼容槽；没有删仍被旧桥使用的确认/取消能力，Agent 整组回归覆盖旧桥晚到与任务互斥 |
| P2-4 | 「计划先行」闸 | —— | **已判（2026-12-01）：保留**。框架 §3「删除或收起」原文是「每个普通动作都要求『批准计划』→ 按监督档位与实际修改风险呈现，普通可撤销布置不逐步弹审批」——指普通动作不弹审批，不等于删用户索取计划的路；该分支只由 `wantsPlanFirst()` 命中才进，普通请求不走。口径见 `ec1ca7b7` |
| P4 | 个人级名册与座次 | 每位出席者有安排或明确未安排原因；人数与物料一致 | 已落：纯函数层（`32736687`、`0bbeae58`）、名单卡（`ab180094`）、改座计算（`652c99a1`）、对话改座与留痕（`9404977d`）、接进发送口（`feb3c22c`）、**名单入口（本轮，贴名单 → 排座 → `setSeatRoster`，按项目存本机草稿）**。剩下：① **已落（`0793d9d9`）：CSV/TSV/TXT 文件读入，先回填输入框再排座**；② 名单未上云（属 DB 迁移，超本任务权限，需人 review），换设备或清缓存即失效——入口已按 §九「数据丢失」类补一句事实句：「名单只存在这台设备，换设备或清缓存要重新贴一次。」，有名单且确实存下才出现，存不下时只说「未保存」（2026-12-01 补，见提交）；③ 两人换座已落（`283984a8`：对称对调，两个名字都点名才认，不需要先定「谁让谁」）；④ 已由 `6b63904a` 收口（对调按顺序进名单卡、切项目隔离、名单 ID 与改座持久化），本片 `9e32779d` 再补「对调没成」的原因行——卡片不再只靠聊天回执 |
| P5 | F1 步数上限（>20 步施工循环）/ F3 双形态 / F5 过程留痕 | 超限走 docs/47 E1 三级降级，不静默截断 | F1 与本轮「少引导」方向一致，可提前 |

#### 与本轮方向冲突、已作废的旧条目

| 旧条目 | 处置 |
|---|---|
| docs/49 F2「审批卡三键：批准 / 不用 / 取消任务」 | **作废**：用户改为「破坏类一颗确认按钮，取消删除就去做」。三键只保留在既有路线/分区卡（那是另一种卡），不再新建 |
| 「默认关键节点档」 | **作废**：默认自动档；`key-points` 仍可由用户自选 |
| 「自动档大范围也不打断 / 101 件要预览」 | **作废**：新增不再因件数停；`key-points` 档下仍预览（测试已钉两档差异） |
| 文案纪律「五类默认不写」 | **保留并加严**：本轮把「少引导」升级为方向，A4 专门清一轮 |

---

## 6. 交互重构清单（P3 展开）

> 来源：`.temp/agent-audit/frontend-interaction.md`（静态阅读 + `file:line`）。以下条目**我尚未逐条在浏览器里复核**，落地前每条先按锚点自证一遍。

### 6.1 挂载结构（改之前先看这张图）

`frontend/components/room-organizer/room-organizer.tsx:4588` `LayoutAgentProvider` → `:4951` `AgentPanel`（7 个闸门）→ `:4962` chatSlot；`:4893`/`:4913` space/material 的 AgentChat；`:4727` `MobileAgentDock`；`:5102` `AgentCanvasOverlay`。
**不要动**：模型越权闸 `frontend/components/room-organizer/panels/agent-panel.tsx:3273-3290`（三重证据，安全关键）。

### 6.2 重复态渲染（§九「同一句出现两次」）

| 编号 | 现象 | 位置 |
|---|---|---|
| D1 | 同一耗时印两遍 | `agent-run-panel.tsx:411` vs `:417` |
| D2 | 「虚线是预览…Ctrl+Z 可整批撤销」四份 | `agent-confirm-cards.tsx:104` + `:134`，气泡再说 `agent-panel.tsx:1952` + `:2029` |
| D3 | 同一句两个分支各渲染一次 | `agent-proposal-card.tsx:167` vs `:183` |
| D4 | `RouteConfirmCard` 两个挂载位，decision 回调逐字重复 | `agent-panel.tsx:5004`/`:5008-5009` 与 `:5024`/`:5028-5029` |
| D5/D6 | 「Agent 在做什么」四套渲染 | `agent-panel.tsx:5041`(ToolCallTrace) + `:5045`(AgentRunPanel) + `outdoor-workflow-card.tsx:241` + `:441`；回显亦有两段 `agent-panel.tsx:4981` vs `:4998-5000` |
| D8 | 两套决策留痕 | `agent-decision-log` 只由旧卡写（`agent-panel.tsx:5008-5037`），户外主路径只写 `recordCard`（`use-outdoor-agent-workflow.ts:1454`） |

### 6.3 死胡同与竞态（用户会卡住的地方）

| 编号 | 现象 | 位置 |
|---|---|---|
| E1 | `send` 对话锁失败**吞异常且不派发**，用户看到「发了但没反应」 | `agent-panel.tsx:3997-4003` |
| E2 | 排队发送 600ms 轮询；`loginBlocked` 常真时队列永不发出且无回执 | `agent-panel.tsx:4652-4664`、`:5227` |
| E3 | `pendingFreshSendRef` 无超时 | `agent-panel.tsx:4641-4651` |
| E4 | 同一 Enter 语义分裂（云 run 改道 vs 忙时排队） | `agent-panel.tsx:4613-4619` vs `:4622-4628` |
| E5 | **两个「停止」** | `use-outdoor-agent-workflow.ts:768 cancel()` vs `agent-run-panel.tsx:563 requestAgentStop()` |
| E6 | 画布漂移**静默 return 无提示** | `use-outdoor-agent-workflow.ts:3254-3258` |

### 6.4 §九 文案纪律命中项

- ③ 空状态长解释：`agent-confirm-cards.tsx:49-50`
- ③ 发送键旁提示：`agent-chat.tsx:62`（`kbd`）
- ③ 文件选择器旁「包含手工需求和物料单。」：`agent-panel.tsx:5161`
- ⑤ 同一图注每轮各印一次：`agent-run-panel.tsx:254`
- **不需要改**：免责声明类 grep 命中 9 处全在导出文档/注释里，Agent UI 内 0 条。

### 6.5 重构候选与顺序

| 编号 | 内容 | 依赖 |
|---|---|---|
| R1 | 合并过程渲染（D5/D6 四套 → 一套） | — |
| R2 | 去面板内旧提案 store（`agent-panel.tsx:866,871,5012-5040`） | R1 |
| R3 | 去「计划先行」闸 | = P2-4 |
| R4 | 决策留痕单一化（D8） | R1 |
| R5 | 停止语义合一（E5） | — |
| R6 | 删固定推荐芯片（`outdoor-task-card.tsx:58`；硬编码 13 处，如 `agent-panel.tsx:1972`） | P1 落地后 |
| R7 | 修 §九 重复（D1–D4） | — |
| R8 | 队列去轮询（E2） | — |
| R9 | 删死代码 `AgentReopenCard`（`agent-panel.tsx:5367`；三处测试断言「不含」） | — |
| **R10** | 改 AgentPanel 挂载闸门 `room-organizer.tsx:4951` | **必须先登记 `HANDOFF.md` 协作区变更，人确认后动手** |

**未验证（UNVERIFIED，落地前先证）**：`isPlanHome` 实现、`resolveSessionStatus` 四态渲染覆盖、云端 run 晚到回调护栏、`preserveOriginal` 是否覆盖「换场且有内容」、tour 锚点冷启动是否落空、阶段截图采集点。

---

## 7. 经验教训（写给下一位改 Agent 的人）

1. **探针不进 CI 就一定会烂**：本次 5 个构建错误 + 1 个运行期崩溃，全因内联 stub 没跟产品代码一起改。
2. **后端 fail-closed 会静默打死本地夹具**：`providers.ts:233` 是正确决策（避免把摘要流量打到未签约通道），但夹具环境必须同步注入合法槽，否则前端只显示一句「配置不完整」而看不出是夹具问题。
3. **grep 只能证「没这些词」**：`docs/49` 的 T0 基线只扫了 `_shared/`，漏掉 `functions/api/venue-research.ts` 这条真实 Tavily 通道。
4. **dev-only ≠ 已接入**：`frontend/next.config.mjs:121` 只在 next dev 把 9 个 `/api/*` 重写到 `127.0.0.1:3199`；`supabase/functions/.env.example` 里**没有** `TAVILY_API_KEY`。本机跑通不代表生产可用。


## 8. 2026-12-01 本轮收口与真实边界

本节优先于前文历史审计的完成状态；前文保留为过程依据。优化收口时未部署；随后用户提供 Tavily 密钥并要求完成配置，检索发布与验证见 §9。

| 项 | 本轮结果 | 证据与边界 |
|---|---|---|
| A1 看图 | 真实 MiniMax-M3.1-Flash 识别绿色圆形与 K7；进一步走真实模型工具循环，4 次请求完成 get_scene / find_free_areas / submit_candidates，交一把绿色椅子的候选 | 隔离 PGlite + 真实模型；候选解释引用颜色、形状与 K7，原项目 objects=0 且 sourceUnchanged=true。未冒充真实生产画布 E2E |
| A2 联网 | search_web / fetch_page 仍由产品后端执行；现在检索来源的真实链接随最终回执返回，模型侧仍只有来源编号 | 固定供应商响应的工具循环测试通过；最初线上为 not-configured，随后已完成密钥配置、发布与真实检索，详见 §9。尚未验证登录后的生产 Agent 完整工具循环 |
| A3 一步成版 | 非婚礼整场需求在草稿中计算分区、物料、内部通路后仅写一次；严格档仅确认完整一版；明确“先设计”时零净写入；支持“按这个方案开工” | 自动、严格、明确预览、换排法、失败、取消、模型误把“只做分区”分类为整场均有回归。内部通路保留一米净空；不可贯通的连接只标成待调整意图，不充当可行路线 |
| A4 / P3 交互 | 空白会话不挂阶段闯关卡；去掉示意地图和正常阶段推进按钮；手动圈画保留为展开工具；输入区去掉固定下一句轮播；正常方案不塞固定靠窗示例或重复换版 chip；来源实现解释句删除 | 按位置断言无条件时不渲染。保留未应用、删除/覆盖、数量缺口、库存、费用、待核对与失败回执。真实浏览器可见空白会话只有输入与既有工具 |
| P3 R2 | 路线/分区的旧兼容预览合并为互斥 union 槽；现代 applyPlan 桥仍由同一 workflow 持有预览，beginOutdoorTask 负责清兼容槽 | 没有删除仍被旧桥使用的确认/取消能力，不把搬走业务能力当作删状态；Agent 整组回归覆盖旧桥晚到与任务互斥 |
| P5 F1 | 现有六轮允许每轮多工具；实测四轮连续24次 prepare_plan_facilities，最终 plan 与 added 均包含24件 | 修复此前 added 只剩最后一批、户外提交不收尾、输出套额外壳而不符合既有 agentRunSchema 三处缺陷；改道会丢弃旧草稿/句柄；上限或无效收尾时保留真实部分稿并明说未完成 |
| P5 F3 | 显式只预览/只分区的请求保留草稿，普通建设性请求仍按用户12-01方向直接做；确认一版只产生一次 applyPlan | 不增加并行 wire schema，不改默认权限；“只做分区”不会自动继续摆物料 |
| P5 F5 | 本机过程从仅存最后10条改为保留150条以内的整链，到上限明说；只渲染一份过程，卡片决策历史保留过程链 | 云端完整思考/户外工具回执仍需下面的数据库修复，不能把本机过程当作云端已恢复 |

### 数据库审阅稿（尚未作为迁移落地）

[`../contracts/2026-12-01-agent-observation-whitelist-review.sql`](../contracts/2026-12-01-agent-observation-whitelist-review.sql) 已在隔离 PGlite 验证：补齐工具/错误白名单，恢复被后续 state_hygiene 覆盖的 kind/round/thought 读写；保留权限、租约、期限、128帧、6轮与75ms锁超时。仅审阅稿，未经人 review 不加入 `supabase/migrations`，未执行生产。

当前原始数据库迁移上的 `tests/agent-events.test.ts` 第一条缺 kind/round/thought，未收尾的 run 又触发后续 AI_BUSY：11条失败不是11个独立新缺陷。对审阅稿运行同一组测试全部通过（`tests/agent-observation-review.test.ts`，12/12）。连续24步测试分别覆盖原始迁移的候选交付与拟议迁移的真实持久回执，明确区分。

### 验证记录

- `npm --prefix frontend run test -- agent --maxWorkers=2`：42 files passed；1250 passed / 49 skipped。
- 工作流与交互定向：5 files passed；177 passed / 3 skipped。
- 手机上拉框、名单入口与确认卡：4 files passed；39 passed。
- 根 Agent 定向（含明确标名的SQL审阅测试）：10 files passed；65 passed；新增改道回归后长任务文件4 passed。
- 根、前端 `typecheck` 退出0；`check:edge` 四入口退出0。
- `build` 退出0，3468个静态产物文件 / 违规0；保留现有 lint 与静态导出 rewrites 警告。
- `npm run probe:agent`：真实浏览器 + 环回HTTP + 固定模型夹具；三段确认与跨会话过期结果拒绝通过，count=14/modelCalls=1。它不是线上真实模型，也不是完整工作台的替身。
- 未改独占渲染/导出五文件、几何基线、根依赖或CI；保留他人未提交的 HANDOFF / turn-brief / 根测试 / 未跟踪资料。

## 9. 2026-12-01 Tavily 配置与发布

用户提供根 `.env.local` 中的密钥并要求完成后续工作。按 [Tavily setup skill](https://www.tavily.com/agent-setup/SKILL.md) 的产品集成路径，复用现有 REST 接口。密钥通过 stdin / 临时私密文件写入平台，未进入提交、前端公开环境变量或验证输出；临时密钥文件已删除。

- Cloudflare Pages 项目 `scendance-scene-planner` 的 production secret `TAVILY_API_KEY` 已配置；重新构建并部署提交 `d6c29597c28c6ca2c081638628e806361579b143`，部署 `c7d2d8ce-8819-4afa-af52-d6676071f06f` 的 build / deploy 均为 success。
- Supabase 项目 `wkhfvnzgopjdzxlmycks` 已配置 `TAVILY_API_KEY` 与 `AGENT_WEB_SEARCH_ENABLED=1`。从上述提交的干净快照发布 `scene-api` / `conversation-api`，管理 API 返回 ACTIVE，版本分别为 89 / 73；没有发布他人未提交的 `turn-brief.ts`。
- 实际产品函数直连 Tavily：场地检索与 Agent `search_web` 均 HTTP 200 / status=ok / 5 条结果；这是本机执行产品函数的真实供应商验证，不是生产 Agent E2E。
- 正式域名 `https://scendance.lilicoding.space` 和 `https://scendance-scene-planner-ewz.pages.dev` 的 `/api/venue-research?q=杭州 草坪 婚礼 场地` 均 HTTP 200 / status=ok / sources=5 / read=5 / keyLeaked=false。
- `node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/venue-research-live.test.ts --maxWorkers=1` 原始结果：`Test Files 1 passed (1)`、`Tests 1 passed (1)`；检查至少一条真实可读正文、检索时间与响应不含密钥。
- 干净快照的 `deno check`（scene-api / conversation-api，使用其 deno.json）退出 0。

边界：未执行数据库迁移；§8 的数据库审阅稿仍待人 review。未冒充登录后的生产 Agent 工具循环、完整思考回执持久化或工作台端到端验收已通过。
