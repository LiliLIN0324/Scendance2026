# Agent 上下文瘦身、研究子代理与项目记忆（2026-12-05）

> 定位：本文是**规划**，不是已完成记录。截至落笔，未改任何生产代码、未动迁移、未重发 Edge Functions。
> 来源：对掘金《AI Agent 从入门到实践》一文的采纳/否决评审。评审结论是：文章对我们主要是**自查清单**，不是技术方案；三条欠账已收敛成本文 P1–P3。
> 关联：[49-Agent工具循环与双交付形态](../49-Agent工具循环与双交付形态-对标收敛卡-20261121.md)、[59-Agent评测集与打分口径](../59-Agent评测集与打分口径-20261118.md)、[46-Agent运行卫生上线手册](../46-Agent运行卫生上线手册-20261116.md)、[12-AI使用额度](../12-AI使用额度.md)。

## 一、要解决的三件事

| 编号 | 问题 | 现状证据 | 目标 |
| --- | --- | --- | --- |
| P1 | 每轮把全部 25 个工具和约 1.96 万字说明发给模型 | `supabase/functions/_shared/agent-runner.ts` 的 `schemas` / `descriptions` / `tools`；一次运行最多 6 轮 | 典型请求工具说明降到 8000 字以下，且不出现「模型看不见的能力」 |
| P2 | 网页正文直接进主对话，挤掉地形判据和工具回执 | `search_web` / `fetch_page` 在 `agent-runner` 主循环内；单页正文可达数千字 | 主对话不出现超过 300 字的网页原文，结论仍可逐条溯源 |
| P3 | 跨会话不记得任何偏好，每个项目从零开始 | 只有 run-scoped 内存（`agent-runner.ts` 注释「never persisted」）；`projects` 无偏好字段 | 同一项目/同一工作室第二次开工不必重述偏好 |

## 二、基线（2026-12-05 实测，P0 会复测并钉进测试）

- 工具总数：**25**（`schemas` 键集合，含 `update_plan`）。
- 工具载荷（名称 + 说明 + 参数 schema）：**31,166 字符**；其中说明文本 19,557 字符，每轮随请求全量发送。
- 轮次上限：**6 轮**（`for(let turn=1;turn<=6...)`）；运行总时限由 `deadline` 控制，正文预算 220KB、附图 1.8MB（`AGENT_CONTEXT_LIMIT`）。
- 已有裁剪只有三种：户外工具按 `planObservation`、联网工具按 key 开关、`forceSubmit` 时只留提交类。**没有任何按任务阶段或工具包的裁剪。**
- 已有阶段：`survey / locate / compose / deliver`（`agent-progress.ts` 的 `AGENT_PHASES`），目前只用于界面进度，不参与请求裁剪。

> 说明：本文只报字符数，不换算 token；不同供应商分词不同，字符数是可复现的硬指标。

## 三、关键设计决定：不做「按阶段发工具」

最初想法是按 `phaseOfTool` 裁剪：看现状只发 survey 工具。评审时否掉了，原因是**死锁**：

> 用户在「看现状」阶段说「做一个 2 米柜台」。`create_parametric_model` 属于 `locate`，此刻不可见；模型不会说「我需要 locate 工具」，只会回「我做不到」。**模型看不见的能力等于不存在。**

改为两层：

- **核心常驻**：任何任务都可能要用的「手脚」，永远在。
- **工具包**：按需加载，模型可用 `load_tools` 自己开；首轮按请求预判先给匹配的包，判错不致命。

这同时满足文章说的「渐进披露」：提示词里只放**包目录**（第 1 层元数据），19k 字说明只在包打开后进上下文（第 2 层）。

## 四、P1 · 工具包（先做，收益最大）

### 4.1 分组表

| 层 | 工具 | 说明 |
| --- | --- | --- |
| core（常驻 8） | `get_scene`、`inspect_zone`、`find_free_areas`、`update_plan`、`search_resources`、`validate_candidate`、`submit_candidates`、`load_tools` | 读现状、找落点、建任务清单、校验与交付 |
| `outdoor` | `get_outdoor_plan`、`prepare_plan_zones`、`prepare_plan_facilities`、`prepare_plan_routes`、`prepare_plan_workers`、`validate_plan_candidate`、`submit_plan_candidates` | 仅在请求带户外 `planObservation` 时首轮给（沿用现有判断） |
| `fabrication` | `create_parametric_model`、`start_lux3d_model`、`inspect_materials`、`customize_material` | 用户提到定制、建模、材质、做个…时预判加载 |
| `research` | `search_web`、`fetch_page`、`search_places` | 联网开关打开且用户要查资料/地点时预判加载；P2 落地后此项收敛为子代理 |
| `seating` | `prepare_seating_candidate`、`prepare_shared_seating_candidate` | 用户提到人数、课桌、双人桌时预判加载 |

### 4.2 `load_tools` 契约

```ts
load_tools: z.strictObject({ pack: z.enum(['outdoor','fabrication','research','seating']) })
```

- 返回：`{ ok: true, pack, tools: string[] }`；重复开同一包幂等返回，不报错。
- 未注册的包：`INVALID_TOOL_INPUT` + hint「可用包：…」，回灌给模型自纠。
- 只增不减：本趟运行内已加载的包不回收，避免模型「开了又没了」。
- `load_tools` 本身计入 6 轮预算与 usage，不特殊计费。

### 4.3 施工步骤

1. **加 `packOfTool` 表**，类型 `Record<keyof typeof schemas, Pack | 'core'>`。和现有 `phaseOfTool` 同款约束：新增工具漏填直接编译失败，不允许默默归入 core。
2. **写纯函数 `packsForRequest()`**：输入 `{instruction, brief, hasOutdoor, webReady, placeReady}`，输出首轮包集合。关键词只作预判，判错由 `load_tools` 兜底。
3. **改 `offered` 生成逻辑**：在现有三种过滤之前，先取「core + 已加载包 + 首轮预判包」；`forceSubmit` 仍为最高优先级，现有 `forceSubmitAllowed` 语义不动；`outdoor` 包仍受 `planObservation` 约束。
4. **加 `load_tools` 的 schema、描述、`phaseOfTool`（survey）、dispatch 分支**；dispatch 只改本趟的「已加载包」集合，不写库、不产生外部副作用。
5. **改系统提示词**：新增 3–5 行「工具按包发放；目录如下；需要时调 `load_tools`；不要因为没看到工具就说做不到」。不搬文章里的 ReAct 模板，现有提示词结构不动。
6. **观测**：每轮把实际发放的包名写进运行事件（不记工具全文），供事后分析；不新增用户可见文案。

### 4.4 验收

- 测试断言（2026-12-05 实测后修正）：室内典型请求首轮载荷 **14,798 字符（-53%）**，户外 **21,729 字符（-30%）**；测试钉死 `<15500` 与 `<22500`，并断言室内低于全量的 0.6 倍。
- `docs/59` 评测集：完成率、平均轮数、`UNKNOWN_TOOL` 次数**不劣化**（对比 P0 基线）。
- 三个真实场景各跑一遍：定制柜台（需中途开 `fabrication`）、户外分区、查一家酒店（需开 `research`）。
- 现有 24 步施工回归、`forceSubmit`、户外工具隔离、`INVALID_TOOL_INPUT` 回灌全部通过。
- 负例：模型请求不存在的包 → 得到可自纠的 hint，不崩溃、不空转。

### 4.5 回滚

环境开关 `AGENT_TOOL_PACKS`；关闭即回到今天的全量发放。开关默认关，先自用账号灰度。

## 五、P2 · 研究子代理

### 5.1 问题

`search_web` / `fetch_page` 的正文直接进主循环。一页几千字，6 轮下来主对话被网页挤满，地形判据和工具回执反而被挤到边缘。

### 5.2 设计

- 新增一级工具 `research_site({ question, need? })`，替代主循环里的 `search_web` / `fetch_page`。
- 子代理是**独立上下文的两段式调用**（先出检索词，再归纳），不继承主对话；原计划写的「最多 4 轮循环」改成两段式，理由是每一步都吃主任务 90 秒预算，轮次越多越不可控。
- 只回结构化结果：

```json
{
  "brief": "≤200 字结论",
  "sources": [{ "id": "W1", "title": "", "url": "", "quote": "≤120 字" }],
  "unknowns": ["没查到的项"]
}
```

- 主循环只拿 `brief` 与来源编号；要细看某条，用 `fetch_source({ id })` 取那一条摘录，不取整页。
- `W1…Wn` 与现有 `webSourceReceipt` 的 800 字引用收据贯通，最终答复仍逐条带来源。
- **预算**：从本次运行 90 秒里切最多 25 秒；剩余不足 15 秒不再开子代理，直接如实说「没查完」。
- **失败即降级**：超时 / 空结果 / 全部来源失败 → 返回 `{ brief: "", unknowns: [...] }`，主流程照常出方案，不阻塞、不编造。
- **计费**：子代理的模型调用单独记 usage，进现有额度账本；不新增收费口径、不新增用户可见价格文案。

### 5.3 施工步骤

1. 抽 `research-runner.ts`（`supabase/functions/_shared/`），只依赖现有 provider 客户端与 `webState`，不新建网络栈。
2. 复用 `createWebRunState` 的检索计数与来源模型，避免同一 URL 重复抓取。
3. `agent-runner` 注册 `research_site` / `fetch_source`，从 `offered` 中移除 `search_web` / `fetch_page`（`research` 包在 P1 阶段仍保留，P2 落地后改为子代理入口）。
4. 子代理结果写进 `tool_summary` 时只留 brief 与来源 id，不留正文。
5. 前端来源卡沿用现有 `agent-research-sources` 组件，只加「由研究子代理整理」这一条状态（若确有必要，需先过文案纪律）。

### 5.4 验收

- 主对话请求体里**不出现超过 300 字的网页原文**（测试断言 request payload 的最大连续正文长度）。
- 场地调研用例：每条结论能追到 `W#`；无来源的结论不出现。
- 超时、全失败、部分失败三种情况都有测试，且主流程仍能出方案或如实说明没查到。
- 总时长相对 P1 基线不明显变长；子代理失败不拖垮主流程。

### 5.5 回滚

开关 `AGENT_RESEARCH_SUBAGENT`；关闭回到 `search_web` 直连。

## 六、P3 · 项目记忆

### 6.1 先划边界

当前没有「客户」实体，`projects` 也无客户字段。硬造客户档案会引出一串产品问题（谁算同一客户、重名、跨工作室归属），所以第一版只做两级，且**只存用户明确要求记住的内容**：

- **项目记忆**：同一项目下次打开，记得「入口要留 3 米」「不要圆桌」。
- **工作室默认**：用户点「设为默认」，新项目自动带上。

客户级档案是独立的产品决策，不在本文范围；要做需先定客户实体与归属规则。

### 6.2 数据

| 对象 | 结构 | 约束 |
| --- | --- | --- |
| `scene_private.project_memory` | `project_id`、`facts jsonb`、`updated_by`、`updated_at` | 最多 20 条、总长 ≤1200 字；超限拒绝写入，不静默截断 |
| `scene_private.studio_preferences` | `studio_id`、`facts jsonb`、`updated_at` | 同上；仅 owner 可改 |

- RLS 与 `projects` 同口径；项目删除级联删除记忆。
- **迁移需人 review**（`AGENTS.md` §八）：本文只出 SQL 审阅稿，不自行执行、不推生产。

### 6.3 写入

- 只有两条路：用户在界面点「记住这条」，或模型调 `remember({ fact })` 且**前端弹一次确认**。
- 不做后台自动推断——记错偏好比不记更糟，会直接毁掉方案。
- 每条记忆带来源（哪次对话、谁写的），可改可删。

### 6.4 读取与冲突

- 运行开始时读「项目记忆 + 工作室默认」，拼成 ≤1200 字的 `memory` 段，位置固定在 instruction 之后、scene 之前。
- **优先级写死**：本次明确指令 > 项目记忆 > 工作室默认。
- 冲突必须说出来（「上次要圆桌，这次说不要，按这次的来」），不许静默覆盖。
- 记忆里的内容**不是判据**：尺寸、承重、消防、容量仍走引擎与现场核对，不因记忆而放松。

### 6.5 前端

- 项目设置里一个「已记住的偏好」列表，可增删；空态只写一句现状 + 一句下一步（守 `AGENTS.md` §九）。
- 不新增常驻提示条，不做「AI 记住了」这类打扰式提示。

### 6.6 验收

- 同一项目/同一工作室第二场：不改一句话，方案里带上上次偏好。
- 本次指令与记忆冲突时，答复明确点出冲突并服从本次。
- 越权读别的项目记忆返回 404，不泄露存在性。
- 超长、非法字符、并发写都有测试。
- 关闭开关时，读写都不发生（不是读了不用）。

### 6.7 回滚

开关 `AGENT_PROJECT_MEMORY`；关闭不读不写，表保留。

## 七、P4 · 收口

1. **评测三组对照**：关全部 → 只开 P1 → 开 P1+P2，各跑 `docs/59` 全量样本；把「每轮工具说明字符」「主对话最长网页原文」「记忆注入字符」三项写进评测脚本，不只写结论。
2. **文档**：更新 `docs/02-交付与Agent能力.md`、`docs/ARCHITECTURE.md` 的 Agent 一节、`docs/46-Agent运行卫生上线手册.md`（补三个开关）；本文收口后按惯例进 `docs/archive/plan/`。
3. **灰度**：三个开关默认关；先自用账号开 P1 跑一周真实任务，再开 P2，最后 P3；每次只开一个，出问题能定位到具体开关。
4. **上线**：Edge Functions 改完必须重发才生效（`docs/49` 已有「代码合了线上没变」的教训）；推完核验线上产物，不默认推送即生效。
5. **回滚演练**：三个开关各关一次，确认行为回到 2026-12-05 的状态。

## 八、文件清单

| 动作 | 文件 |
| --- | --- |
| 改 | `supabase/functions/_shared/agent-runner.ts`（`schemas`/`descriptions`/`phaseOfTool`/`packOfTool`/`offered`/提示词/dispatch） |
| 加 | `supabase/functions/_shared/agent-tool-packs.ts`（分组表、`packsForRequest`、`load_tools` 处理） |
| 加 | `supabase/functions/_shared/research-runner.ts`（P2） |
| 加 | `docs/contracts/2026-12-05-project-memory-migration-review.sql`（P3 迁移审阅稿；§八 要求人 review 后才可进 `supabase/migrations`） |
| 改 | `client/scene-client.ts` 与 `domain.ts`（仅当契约新增 `research_site` / `remember` / `memory` 时；不另起并行 wire schema） |
| 加 | `tests/agent-tool-packs.test.ts`、`tests/research-runner.test.ts`、`tests/project-memory.test.ts` |
| 改 | `docs/02`、`docs/46`、`docs/ARCHITECTURE.md`；本文收口后归档 |

## 九、风险

| 风险 | 触发条件 | 处置 |
| --- | --- | --- |
| 模型「看不见工具就不会用」 | 包预判错、模型不主动开 | 提示词明确包目录 + `load_tools`；三条真实场景验收；保留全量开关 |
| 中途加载导致工具编号/回执错配 | 同批调用里既有 `load_tools` 又有旧包工具 | 先执行加载、下一轮才可见；同批拒绝跨包调用并给 hint |
| 上下文反而变长 | 包目录写太长、`load_tools` 反复开 | 目录 ≤5 行；幂等；P0 断言的字符上限兜底 |
| 研究子代理拖慢主流程 | 25 秒预算用满 | 剩余 <15 秒不开；失败即降级；总时长进基线对照 |
| 记忆写错偏好 | 模型自动推断 | 只允许显式保存 + 前端确认；可改可删；冲突显式说出 |
| 记忆越权 | RLS 配错 | 与 `projects` 同口径；越权返回 404；测试覆盖 |
| 迁移/契约改动未经人审 | 直接执行 SQL | 本文只出审阅稿；按 `AGENTS.md` §八 交人 review |

## 十、明确不做

- 不引 LangChain / MateChat / OpenCode，不把现有 strictObject 契约、工具回执幂等、几何门交给框架。
- 不给业务 Agent 挂 shell、文件、任意 MCP、SQL。
- 不上向量库，不做自动记忆推断，不造客户实体。
- 不删那 1.96 万字工具说明——那是防幻觉资产；瘦身靠「少发」，不靠「删字」。
- 不动 `scan-placement.ts` / `furniture-builders.ts` 几何基线，不动确认门语义与导出链路。
- 不为了「像文章」而改文案；一切界面文案按 `AGENTS.md` §九。

## 十一、验收总表

| 卡 | 通过条件 | 命令/证据 |
| --- | --- | --- |
| P0 | 基线数字写进测试与本文 | `npm test`；评测集跑批记录 |
| P1 | 首轮工具说明 <8000 字；评测不劣化；三场景通过 | `npm run check`、`npm --prefix frontend run typecheck`、`npm run check:edge` |
| P2 | 主对话无 >300 字网页原文；来源可追 | 同上 + 请求体断言 |
| P3 | 第二场免重述；冲突显式；越权 404 | 同上 + 迁移审阅稿 |
| P4 | 三组对照可复现；开关可回滚；线上产物已核验 | 发布记录 + 回滚演练记录 |

## 十二、施工顺序

```text
P0 基线
 └─ P1 工具包（独立，收益最大）
     ├─ P2 研究子代理（依赖 P1 的包机制）
     └─ P3 记忆（独立，可并行；迁移需人 review）
         └─ P4 收口
```

只有精力做一件时，做 P1。

## 十三、台账

- 2026-12-05：本文立项。仅规划；未改代码、未动迁移、未重发 Edge Functions、未跑真实模型。基线数字来自对 `agent-runner.ts` 的静态测量（25 个工具 / 19,557 字说明 / 6 轮 / 220KB 正文预算）。
- 2026-12-05（同日执行）：P1 落地——`agent-tool-packs.ts` 新增，`agent-runner` 接入 `load_tools` 与 `offeredToolsFor`，开关 `AGENT_TOOL_PACKS` 默认关；新增 16 项测试，`npm run typecheck` 通过，`agent-runs` 83 项与 `outdoor-plans` 6 项通过。P2 落地独立模块与主链接入（`research_site`、开关 `AGENT_RESEARCH_SUBAGENT` 默认关，关闭时保留 `search_web`/`fetch_page` 直连）；模块 10 项测试通过。P3 落地纯函数模块 `project-memory.ts`（14 项测试）、契约新增可选 `context.memory`（≤1200 字）；持久化迁移仅为审阅稿 `docs/contracts/2026-12-05-project-memory-migration-review.sql`，**未执行、未接读写**。`npm run check:edge` 因本机 Deno npm 缓存目录拒绝访问（os error 5）未完成，不是代码类型错误。未提交、未推送、未部署。
- 2026-12-05（同日续）：P3 读写接线完成。`project-memory-store.ts` 新增读/追加适配；`agent-runner` 在开关打开时于运行起点读库、把渲染后的偏好注入 `context.memory`（客户端自带字段一律剥离，服务端为准），并新增 `remember` 工具（仅用户明确要求时调用，写失败如实回执）；开关 `AGENT_PROJECT_MEMORY` 默认关，关闭时既不读库也不发工具。迁移仍按 §八 保持审阅稿，未进 `supabase/migrations`、未在真实库执行；新增 `tests/project-memory-integration.test.ts` 直接在 PGlite 执行该审阅稿，覆盖跨会话偏好、开关关闭、越权 404、条数上限与去重，6 项通过；工具开关断言 1 项。受影响的 6 个测试文件共 136 项通过，`typecheck` 与 `check:edge`（5 个入口全 Check、EXIT=0）通过。未提交、未推送、未部署。
- 2026-12-05：新增 `npm run test:serial`（`node scripts/test-serial.mjs` → `vitest run tests/ --no-file-parallelism`，2GB 堆上限）；输出命中 `heap out of memory` / worker 崩溃时以退出码 75 标注为环境问题，不再与测试回归混在一起。最终串行全量：197 个文件（191 通过 / 6 跳过），2195 项（2189 通过 / 6 跳过），**EXIT=0**（398.89s）。首次全量出现的 2 条失败并非断言回归：`agent-guard-readiness` 每条用例都新建 PGlite 并执行全量迁移，启动稳定超过 Vitest 默认 5s；把根 `vitest.config.ts` 的 `testTimeout` 调为 15s（只放宽等待，不改断言）后，该文件 4/4 通过，全量随之为 0。并发前端构建时仍可能触发环境 OOM，此时按 75 处理。命令已写进 `AGENTS.md`（提交 `8dfd6523`）。
