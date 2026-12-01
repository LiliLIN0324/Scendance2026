# Plan 契约评审 R1–R6 与云端子资源表需求

> 复核基线：HEAD `2c8d1194`，与 `origin/main` 同步（ahead 0 / behind 0），2026-11-30 复核。本文只整理代码实测现状与供人工 review 的决定项；**不写 DB 迁移、不部署 Edge、不改 shared zod / 根依赖 / CI**。行号以当前工作树为准。
>
> review 状态（2026-11-30；2026-12-01 更新本地落地）：R1–R6 与 6.1 / 6.3 / 6.4 / 6.5 / 6.6 / 6.7 已逐条拍板放行，结论见各条目「review 结论」。**本地已落码、待线上发布前复核**：R3/R4 契约护栏、6.3 终态归类、6.4 开放闸与回执定位、6.5 brief fail-closed、6.6 归类夹具；**6.1 锁二元、6.7 events 函数合并、R5 plan 子表**已落本地迁移 `20261201130000_gate_g1g2g3.sql` 并经 PGlite 自测转绿，**未应用线上库、未部署 Pages**；R3 DB 兜底检查（G4）无需新迁移，既有 object 兜底满足 S5。6.2 已由 `09a6d929` 落地、待上线复核。
>
> 关联台账：`docs/evidence/decouple-2026-11-26/residual-ledger-2026-11-28.md` §B（R1–R6）、§E（解锁顺序）。

## 一、边界：哪些本地不落地

| 类别 | 不做的事 | 原因 |
| --- | --- | --- |
| DB 迁移 | 不写建表 / 加列 / 回填 SQL | 属闸门 review；本地只提需求清单 |
| Edge Functions | 不发布、不在函数里改校验真源 | 函数契约改动需人 review |
| shared zod | 不另起并行 wire schema、不改既有契约 | 前后端契约以 `_shared/domain.ts` / `client/scene-client.ts` 为准 |
| 旧整包 | 不自动拆包、不覆盖、不回填旧 Scene.objects | 旧包只读兼容；显式另存才迁入 |

## 二、R1–R6 逐条现状与评审决定项

### R1 旧 Scene.objects 无 facility 业务槽位

**现状（实测）**

- 旧 Scene 线协议 `objectSchema`：`supabase/functions/_shared/domain.ts` L40–57。槽位仅 `id / materialId / assetId / presetNode / position / rotation / size / color / locked / notes / elevation / wallId`。
- plan 线协议 `planFacilitySchema`：`supabase/functions/_shared/site-plan.ts` L87–148。业务槽已齐：`allocationKey / sourceAssetId / templateId / zoneId / opacity / levelId / vendorName / vendorZone / inDate / inTime / outDate / outTime / electricKw / strokeStyle / modelOverride / unitPrice / heightM / locked / groupId / shape / finish`（窗尺寸 `windowSillM / windowHeightM` 归 C6 follow-up，户外语义退役未清）。

**缺口**：供应商 / 进撤场 / 用电 / 单价 / 分组 / 形态 / 料面 / 高度 / 透明度 / 图层 / 分区归属 / modelOverride 等业务事实，不进旧 Scene.objects 线协议。

**待 review 决定项**

- 旧 `Scene.objects` 是否定为只读 legacy 线：新业务事实只写 plan facilities，不向旧线回填槽位。
- 旧线读取侧（提案 / 快照对比 / 归档旧包）回落路径维持现状只读，不做字段升级。

**review 结论（2026-11-30）**：✅ 放行——旧 `Scene.objects` 定为只读 legacy 线，新业务事实只写 plan facilities，不向旧线回填槽位；旧线读取侧回落路径维持只读，不做字段升级映射。

### R2 分区写侧形状：plan polygon 与旧 Scene 矩形

**现状（实测）**

- 旧 Scene zone `sceneZoneSchema`：`domain.ts` L143–160。读侧已支持 `polygon`（L148，3–32 点）；旧矩形 `x / z / w / d`（L150–153）只读兼容，superRefine 把关形状互斥。
- plan zone `planZoneSchema`：`site-plan.ts` L63–83，几何只认 `polygon: planRingSchema`（L67），不带矩形 BBox 反解。
- 写侧形状产出策略：旧 Scene 线生成链路仍落矩形；plan 线落 polygon。

**缺口**：跨线往返时旧矩形 ↔ polygon 的映射口径（侧展环）未定发布策略。

**待 review 决定项**

- 旧矩形读侧兼容保留到哪个版本；写侧是否在 Edge / 前端统一产出 polygon。
- boundary ↔ legacy 多边形映射的误差与兜底口径（空环 / 缺角不反解矩形）。

**review 结论（2026-11-30）**：✅ 放行——写侧统一产出 polygon，旧矩形只读兼容，不把 polygon 反解成矩形；空环 / 缺角不兜底反解。旧矩形读侧兼容保留到哪个版本，留待发布节奏排期再定。

**第一性原理推荐（2026-12-01，S6a 已签批 owner）**：旧矩形读侧不设独立下线版本；其退役随 plan polygon 写侧全量、旧 Scene 读取路径（提案 / 快照对比 / 归档旧包）在三链退役同批撤读。在此之前读侧保留矩形只读解析，不反解、不回填 plan 业务槽。

### R3 `/outdoor-plans` 入参 plan 未跑窄校验

**现状（实测）**

- 状态注记（2026-11-30）：本段为落码前实测快照。**Edge 入参已本地收窄**为 `sitePlanDataSchema`（现役 `api.ts` L454，见下方「本地落码复核」）；**DB 层仍仅 object 检查**，DB 侧窄校验归闸门未改。
- HTTP 入参：`supabase/functions/_shared/api.ts` L455–466，`plan: z.unknown()`（L463），只约束 `activityId / localActivityId / baseRevision / force / name`。
- DB 层：`supabase/migrations/20261117180000_outdoor_plans.sql` L64，仅 `jsonb_typeof(plan) = 'object'` 检查，不跑 `sitePlanDataSchema`。

**缺口**：服务端不校验 plan 结构，非法 / 残缺 plan 可落库；收紧属函数契约改动。

**待 review 决定项**

- 入库前 Edge 是否跑 `sitePlanDataSchema` 窄校验；入参收窄到 `data` 还是完整 `sitePlanSnapshotSchema` 信封。
- 校验失败返回 400 还是落库后标记待核；旧包无 schemaVersion 的兼容口径。（已决：400 `VALIDATION_ERROR` 拒收，不落库；旧包只读回落。）

**review 结论（2026-11-30）**：✅ 放行，取向 A——入库前 Edge 跑 `sitePlanDataSchema` 窄校验，非法 plan 由 ZodError 走既有 400 `VALIDATION_ERROR` 链拒收、不落库；入参收 plan 本体 `data`，快照信封由 Edge 侧组装；旧包无 `schemaVersion` 走只读兼容回落，不强行升级。

**落码方案（待 Edge 契约 review 放行；本轮未改 shared zod 真源，#186 备档）**：
- 改点：`api.ts` outdoor-plan.put 入参 schema，`plan: z.unknown()` → `plan: sitePlanDataSchema`（导入自 `site-plan.ts`）；入参只收 `data` 本体，`planId / projectId / revision / updatedAt` 快照信封由 Edge 侧组装后再交 `outdoor-plan.put`。
- 错误映射：`z.ZodError` 走既有 400 `VALIDATION_ERROR` 顶层 catch 链，不落库；不把残缺 plan 写进 `outdoor_plans.plan`。
- 兼容：旧包无 `schemaVersion` 只在**读取**路径只读回落，不进入写入窄校验，不就地升级。
- 回环测试要点：合法 `data` 200 落库；缺字段 / 越界 / 非 object / 多余 strict 字段 → 400 且库内无新行；旧 `schemaVersion` 包读取照常；`baseRevision / force / name` 既有乐观锁与校验不变。
- 边界：DB 层仅保留 `jsonb_typeof` object 检查；DB 侧窄校验归 #190 设计档，本轮不写迁移。

**本地落码复核（2026-11-30，发布仍标 review）**
- 实测前端 `outdoor-plan-sync.ts` 的 `pushOutdoorPlan` / `forcePushOutdoorPlan` 传入的 `plan` 已是 `SitePlanData` 本体（非 snapshot 信封），与收窄口径对齐，不打掉现役写入路径。
- 落码：`api.ts` outdoor-plan.put 入参 `plan: sitePlanDataSchema`（导入自 `site-plan.ts`）；`activityId / localActivityId / baseRevision / force / name` 既有约束不变。
- **口径纠偏**：评审档早期文字写「422 拒收」，实操沿用既有 `z.ZodError → 400 VALIDATION_ERROR` 顶层 catch 链，未另造 422 分支；残缺 / 越界 / 非 object / strict 多余字段均 400，不落库。
- 回环：`tests/api.test.ts` 合法最小 data 200 返回 `conflict:false / revision:1 / activityId`；缺必填数组（zones）→ 400；非对象 `'nope'` → 400；strict 多余字段 → 400；被拒三条在 list 中均不出现。
- 未验证：线上 Edge 发布后行为、DB 侧兜底检查（#190 设计档，未写迁移）。

### R4 归档 manifest outdoor 槽为 opaque record

**现状（实测）**

- 状态注记（2026-11-30）：本段为落码前实测快照。**现役已分层护栏**——写入槽 `completeManifestSchema.outdoor = sitePlanDataSchema.nullable()`（L42）；公开读取槽 `completeManifestPublicSchema.outdoor = z.unknown().nullable()`（L110），旧包旧形状/record 回落 unknown 只读视图，详见下方「本地落码复核」。
- `supabase/functions/_shared/cloud-storage-contract.ts` L39（complete manifest）与 L105（草稿 manifest）：`outdoor: z.record(z.string(), z.unknown()).nullable()`，key → 不透明值，无服务端结构护栏。
- 对照：同 manifest 内 `scene: sceneSchema` 有结构校验。

**缺口**：归档包内 outdoor 槽可装任意结构，缺护栏。

**待 review 决定项**

- outdoor 槽是否套 `sitePlanSnapshotSchema`（或其 `data` 子集）；旧归档包只读兼容期。
- 分享长链剥离变体 ref、只带几何 + 摘要数字标签的口径（C2 / D6-4）是否在归档侧落同一份护栏。

**review 结论（2026-11-30）**：✅ 放行——outdoor 槽套 `sitePlanSnapshotSchema`（或其 `data` 子集）结构护栏；旧归档包只读兼容、不强行升级；分享长链剥离变体 ref 的口径在归档侧落同一份护栏。

**落码方案（待 Edge 契约 review 放行；本轮未改 shared zod 真源，#187 备档）**：
- 改点：`cloud-storage-contract.ts` 两处 outdoor 记录值槽——`completeManifestSchema`（L39）与 `completeManifestPublicSchema`（L105），由 `z.record(z.string(), z.unknown()).nullable()` 收紧为 `z.record(z.string(), sitePlanSnapshotSchema).nullable()`（键仍为 activityId/planId；值套版本化快照信封）。
- public 槽与 complete 同形护栏；分享长链剥离变体 ref、只带几何 + 摘要数字标签的口径在归档侧落同一份校验，私有 ref 不出网。
- 兼容：旧归档包读取路径 parse 失败时回落 unknown 只读视图，不阻断载入、不就地拆包升级；写入 / 新归档走窄校验。
- 回环测试要点：合法 snapshot 进包通过；残缺 / 越界 outdoor 值被拒；旧包读取回落不崩；public manifest 不含私有 ref；同 manifest 内 `scene` 既有 `sceneSchema` 校验行为不变。
- 边界：不另起 worker 子集 schema（沿用 R6 复用同一 `sitePlanSnapshotSchema` / `sitePlanDataSchema`）。

**本地落码复核（2026-11-30，发布仍标 review）**
- **实测纠偏**：现役 outdoor 槽装的是**单值 `SitePlanData | null`**，不是 record、也不是 snapshot 信封。前端 `project-manifest.ts` 类型 `outdoor: SitePlanData | null`、写入 `outdoor: input.outdoorPlan ?? null`；读取侧 `share.ts` / `app/view/page.tsx` 均用 `sitePlanDataSchema.safeParse(...)` 二次把关。旧后端 schema 误写成 `z.record(z.string(), z.unknown())`，因 record 值 `unknown` 放行任意 object，单值对象才得以 parse 通过。
- 落码分层：写入槽 `completeManifestSchema.outdoor` 收窄为 `sitePlanDataSchema.nullable()`（对齐前端 project-manifest）；公开读取槽 `completeManifestPublicSchema.outdoor` 保持 `z.unknown().nullable()`，旧归档包旧形状 / record 回落 unknown 只读视图，不在公开读取链 parse 阻断；户外方案由前端读取层二次 `safeParse` 把关。
- `cloud-storage.ts` shares/read 与 case.read 回包直接组装 `outdoor: payload.outdoor ?? null`，不经 manifest schema parse，旧包回落天然宽松。
- 回环：`tests/cloud-storage.test.ts` 合法 data 与 `null` 写入通过；残缺 outdoor（缺必填数组）→ 抛；非对象 → 抛；public 槽旧 record 形状 / 宽松对象 `safeParse` 成功不崩；合法 data 在 public 槽同样通过。前端 `cloud-case-seed.integration.test.ts` 去掉旧 record 双层 cast，`outdoor: payload.plan`（本就经 `sitePlanDataSchema.parse` 校验）。
- 未验证：线上旧归档包读取回落真机表现；分享长链剥离变体 ref 的归档侧同份护栏（C2 / D6-4）另行落位。

**第一性原理推荐（2026-12-01，S6b 已签批 owner）**：归档写入槽与分享长链复用同一份「剥 ref 视图」派生（几何 + 摘要数字标签），私有 `operationsRef / planRef` 等记录引用不出网；归档 schema 只校验几何与标签，不嵌私有 ref。派生函数归纯层，分享与归档两侧共用，避免两套剥离口径漂移。该项属 Edge shared 契约，发布前随 R4 复核落位（plan 打包接线时一并落，孤立不先建）。

### R5 旧 projects.scene 与 outdoor_plans.plan 分表，无同事务一致性

**现状（实测）**

- 旧项目表 `scene_private.projects`：`migrations/20261002060304_scene_core.sql` L16–26。列 `scene jsonb not null, revision bigint default 0`；表级检查 `scene->'objects'` 为数组且长度 ≤ 50、`schemaVersion = '1'`（L25）。
- 户外 plan 表 `scene_private.outdoor_plans`：`migrations/20261117180000_outdoor_plans.sql` L8–23。列 `actor / activity_id / local_activity_id / name / plan jsonb / revision / created_at / updated_at`；乐观锁 `baseRevision` 行内 `for update`（L75–93），plan 仅 object 检查（L64）。
- 两表各持一套 revision，无同事务一致性约束。

**缺口**：plan 正源落地后，旧 `scene` 列与新 plan 子资源的归属、并发、历史回滚关系未定。

**待 review 决定项（DB 改动，本地不写）**

- 方案取舍：独立 plan 子表 + `projectId` 外键；或并表加列 / 迁移脚本。
- 旧 `projects.scene` 行的只读兼容、显式另存迁入、不自动拆包不覆盖（D6-4 口径）在 DB 侧如何兜底。
- revision 计数归属：plan 与旧 scene 是否共用一套版本号，还是 plan 子资源独立单调计数。

**review 结论（2026-11-30）**：✅ 放行，取向 A——独立 plan 子表 + `projectId` 外键；plan 子资源 revision 独立单调递增，不与旧 `projects.scene` 共用版本号；旧 `scene` 行只读兼容、显式另存才迁入、不自动拆包不覆盖。表名/列名/索引与迁移时机仍待 DB review 落迁移脚本。

### R6 generation / reconstruction worker 无独立 plan zod

**现状（实测）**

- `supabase/functions/generation-worker/index.ts`、`supabase/functions/reconstruction-worker/index.ts`：均未 import `site-plan.ts`，入参 / 产出无独立 plan 结构校验。
- 对照：`_shared/agent-contract.ts` L51、`plan-candidate.ts` L340 已复用 `sitePlanDataSchema`。

**缺口**：worker 产出的 plan 不经窄校验直接回写。

**待 review 决定项**

- 两 worker 是否复用 `sitePlanDataSchema` 做产出校验；还是为 worker 定义独立子集 schema。
- 校验失败的重试 / 降级口径（fail-closed，不静默落残缺 plan）。

**review 结论（2026-11-30）**：✅ 放行——两 worker 复用同一份 `sitePlanDataSchema` 做产出校验，不为 worker 另起独立子集；校验失败 fail-closed，不静默回写残缺 plan，走重试 / 降级路径。

**落地复核（2026-11-30）**：实测 `generation-worker/index.ts` → `worker.ts`（GLB 模型生成）、`reconstruction-worker/index.ts` → `reconstruction.ts`（SceneV2 候选）当前**均不产出 sitePlan 形态数据**，链路内无 `outdoor/sitePlanData/planCandidate` 引用，故本轮无 worker 生产码可改。户外 plan 候选唯一出口在 agent runner：`buildPlanCandidate()`（`plan-candidate.ts` L362）经 `agentPlanCandidateSchema.parse`，内嵌 `sitePlanDataSchema`，残缺 plan 在出口 fail-closed 抛错、不回写。留 follow-up：未来 worker 接 plan 产出时，复用同一 `sitePlanDataSchema` 窄校验，不另起子集。

## 三、已落未发布 schema（部署前复核）

以下 shared schema 与回环测试已在本地工作树在位，**发布前需复核线上环境兼容状态**：

- `sceneZoneSchema` 多边形形状（`domain.ts` L143–160）。
- D6-1 三可选字段：`scan / operationsRef / planRef`。
- facility 五可选字段：`heightM / locked / groupId / shape / finish`（`site-plan.ts` L139–147）。

复核点：线上旧数据不带新字段能否照常解析；新字段缺省读取层兜底口径是否与本地一致。

## 四、云端子资源表需求清单（供 DB / Edge review）

> 本节是需求与约束，不是迁移脚本。表名、列名、索引与迁移时机由 review 拍板。

### 4.1 版本化 plan 快照信封

对齐 `sitePlanSnapshotSchema`（`site-plan.ts` L636–643）：

| 字段 | 类型 / 约束 | 说明 |
| --- | --- | --- |
| `planId` | uuid，主键候选 | 稳定标识，不随保存变化 |
| `projectId` | uuid，可空 | 归属项目；与 `projects` 关联 |
| `revision` | int ≥ 1，单调递增 | 乐观并发基线；写入带 `baseRevision`，不匹配返回冲突、不落库 |
| `updatedAt` | ISO datetime | 最近保存时间，列表排序用 |
| `data` | `sitePlanDataSchema` | plan 本体（boundary / designScope / zones / facilities / routes / nodes / workers 等） |

约束：

- 入库前 Edge 跑 `sitePlanDataSchema` 窄校验（收口 R3）；非法 plan 不落库。
- `data` 内部 `facilities ≤ 2000 / zones ≤ 200 / routes ≤ 200` 等上限沿用 schema，不在 DB 另造一套。
- projectId 隔离：异 id 记录不并入；备份信封内嵌副本按 projectId 校验（C3）。

### 4.2 子资源（侧车记录）

台账 / 制作计划 / 物料变体为独立记录，按 id 引用，**不进 plan JSON**（D6-2 / D6-3 / D6-4 口径）：

- 独立子表存记录本体；plan 内只放 ref（uuid）。
- 先存记录、后挂 ref；双读回落旧包内嵌副本（只读）。
- ref 缺失：几何照常恢复，业务事实标待核，不偷换、不阻断载入。

### 4.3 并发与一致性

- 行级 `for update` + `baseRevision` 乐观锁，沿用 `outdoor_plans` 既有做法。
- plan 与旧 `projects.scene` 的一致性方案按 R5 决定项落地；本地不假设并表。
- 列表索引：按归属主体 + `updatedAt desc`，沿用 `outdoor_plans_actor_updated_idx` 模式。

### 4.4 迁移前置条件

1. R1–R6 契约边界 review 放行（§二决定项）。
2. `sitePlanSnapshotSchema` / `sitePlanDataSchema` 在 Edge 部署状态复核通过（§三）。
3. 旧整包只读兼容与显式另存迁入路径在产品口径上确认（不自动拆包、不覆盖）。

## 五、解锁顺序（引用台账 §E）

```
C 类决策拍板（试算口径 / 快照取舍 / 备份内嵌 / 混合态规则）
        ↓
R1–R6 契约 review 放行（adapter 往返边界、plan 窄校验、zones polygon 写侧）
        ↓
A2 前置：侧车正源接管台账 + IDB 信封族迁移原语 + 双读回落原语就位
        ↓
A1 读点清零 → store facade 换 plan 写入口 → reducer 最后整刀删
        ↓
D 片桶逐个并轨：云面板状态机 / IDB 族 / 参考图键 / 台账 / 建议会话 / 恢复点环 / epoch 源
```

## 六、稳定红待拍板项 · 第一性原理推荐口径（2026-11-30）

> 来源：`root-test-f26.log` 后端全量 51 failed，其中 29 例为并行负载 flake（串行已证绿，见台账 F26），6 簇 22 例为稳定红。下表逐条给推荐口径；**这些改动落在 DB 函数迁移或 Edge `_shared` 运行时对外行为，属硬闸门**。review 放行后按推荐落码并补回环测试。
>
> 复核进度（2026-11-30）：**6.2 已由远端提交 `09a6d929` 落地**（迁移 `20261130120000_outdoor_history_text_project_id.sql` + `tests/outdoor-card-history.test.ts`），本地定向 8/8 绿；未应用到线上库、未部署 Pages。其余 5 簇（6.1 / 6.3 / 6.4 / 6.5 / 6.6，共 19 例）仍在闸门内，本地未改生产码 / 迁移 / shared zod，亦未部署。

### 6.1 AI_BUSY 锁范围（agent-events 11 + agent-guard-readiness 4，共 15 例）

- **现状**：`20261003200000_agent_runs.sql` L48 行锁判定 `where owner_id=p_actor and state in ('queued','running') and deadline>clock_timestamp()`，**不带 `project_id`**；L39 `pg_advisory_xact_lock` 键也是 `'agent-owner:'||p_actor` 全局。同一 owner 在不同活动上各开一个 run，后一个被 429 `AI_BUSY` 连锁挡回。
- **第一性原理推荐**：一次 agent run 是「为某个活动场地出方案」的作业，并发隔离边界应是**活动（项目）**，不是账号。锁条件与 advisory 键都改为 `(owner_id, project_id)` 二元：同一用户在不同活动上可并行各自一个 run；同一活动内仍只允许一个活跃 run。
- **闸门归属**：DB 函数 + advisory 键改动，走迁移 review；不在本地改 SQL。
- **review 结论（2026-11-30）**：✅ 放行，同意推荐口径——锁条件与 advisory 键改为 `(owner_id, project_id)` 二元。待 DB 迁移落地后按回归要点补回环测试（同 owner 跨两项目各开 run 均 202；同项目重复提交仍 429；超时/终态释放口径不变）。
- **回归测试要点**：同 owner 跨两项目各开 run 均 202；同项目重复提交仍 429；超时/终态释放口径不变。
- **落地复核（2026-11-30）**：`agent-guard-readiness` 4 例定向复跑已转绿；`agent-events` 11 例中 10 例为 owner 全局锁连锁 429（本条），另 1 例事件形状断言归 6.7（events RPC 函数被覆盖回归），非锁问题。

### 6.2 户外引导卡历史 projectId 类型（outdoor-card-history 3 例）· 已落地待上线复核

- **病根（旧迁移）**：`outdoor_card_history.project_id` 列为 `text`，但旧分发器 `20261120150000_project_visibility.sql` L80 **无条件** `v_pid := (p_data->>'projectId')::uuid`，且在 L81 action 白名单判断之前 cast；text 短标识在 cast 阶段报 `22P02 invalid input syntax for type uuid`，动作白名单还没来得及豁免。
- **落地实现**（`09a6d929`，迁移 `supabase/migrations/20261130120000_outdoor_history_text_project_id.sql`）：采用推荐的前者口径——cast 收进 `v_writes / v_reads` 动作白名单，仅白名单内动作做 `::uuid` + `can_read_project` / `can_edit_project` 预检；text 标识槽动作（history put/get、草稿等）原样 `return public.scene_rpc_before_project_visibility(...)`，不参与 uuid 解析。白名单清单与旧迁移 L38–46 逐字一致，未漏云项目动作；`projects.set_visibility` 仍单独 cast。备选「统一收 uuid 迁旧数据」未采用。
- **本地复核**：`tests/outdoor-card-history.test.ts` 覆盖三类文本槽（`project:draft`、`project:house-…`、`project:<uuid>`）的 get 空列表、put 回读、outsider 隔离、未登录 UNAUTHENTICATED；定向 `outdoor-card-history` + `project-visibility` 2 文件 8/8 绿。
- **剩余闸门事项**：迁移未应用到线上库、Pages 未部署；上线前复核线上旧文本槽记录读取正常、uuid 项目成员/权限校验不变、坏记录与空 projectId 仍被拒。

### 6.3 末轮失败错误码归类（agent-runs 1 例）

- **现状**：`_shared/agent-runner.ts` L646 `finishCandidates` 零候选时 `throw lastError ?? new ApiError('AGENT_NO_VALID_CANDIDATE',422)`；整批工具参数无效耗尽 6 轮时 L785 置 `lastError=INVALID_TOOL_INPUT`，优先抛工具输入码。测试终态期望 `AGENT_NO_VALID_CANDIDATE`（state failed / callCount 6 / candidates 0 均符合，仅 errorCode 不符）。
- **第一性原理推荐**：对外终态应表达**最终结果**——没形成任何有效方案即 `AGENT_NO_VALID_CANDIDATE`；`INVALID_TOOL_INPUT` 属过程层工具错误，降级为 event trace / hint 明细保留，不顶到终态回执码。前端按终态码分流（无方案 vs 参数错），过程明细已在事件流可查。
- **闸门归属**：Edge 运行时回执码（函数契约回执），review 放行后改；不擅自把旧断言改成匹配现役 `INVALID_TOOL_INPUT`。
- **review 结论（2026-11-30）**：✅ 放行，同意推荐口径——终态优先 `AGENT_NO_VALID_CANDIDATE`，`INVALID_TOOL_INPUT` 降级事件流明细。待 Edge 落地后补回环测试（零候选末轮回无候选方案；事件流仍可查末轮工具错误码；可修复中途错误路径不变）。
- **回归测试要点**：零候选末轮回 `AGENT_NO_VALID_CANDIDATE`；事件流里仍能查到末轮工具错误码；参数可修复的中途错误路径不变。
- **落地复核（2026-11-30）**：`finishCandidates` 零候选终态固定抛 `AGENT_NO_VALID_CANDIDATE`（`agent-runner.ts` L650–653）；过程层 `lastError`（含 `INVALID_TOOL_INPUT`，L793）只降为 `detail.message` 留证，不顶终态回执码；可修复中途错误路径不变。回环 `tests/agent-runs.test.ts` **81 passed**。生产归类已符合拍板口径；Edge 未部署，线上行为待发布前复核。

### 6.4 改道人数回传（agent-steering 1 例）

- **现状（2026-11-30 临时探针运行时坐实，探针已删、产物已清）**：用户在运行中追加「人数改为 40 人」，测试（`agent-steering.test.ts` L94–107）从 `messages` 取最后一条 `tool` 消息，断言 `requestedPeople === 40` 且不产 `SEATING_HEADCOUNT_CONFLICT`，实测 `requestedPeople` 为 `undefined`（L106 `expected undefined to be 40`）。
  - 底层工具无误：`planSharedDesks` 返回 `requestedPeople = input.count`，`agent-shared-seating-tool.test.ts` L19 已绿（count 30 → requestedPeople 30）。
  - runner 座位分支：shared `prepare_shared_seating_candidate` 在 `agent-runner.ts` L992 赋值 `requestedPeople:plan.requestedPeople`；单人桌 `prepare_seating_candidate` 在 L955 用另一字段名 `requested`（两分支字段名不统一，记为隐患）。
  - **运行时根因（探针消息轨迹坐实）**：该轮 `pressure.forceSubmit=true`（时间压力闸），L705–710 `offered` 过滤在 forceSubmit 轮只留 `submit_candidates` / `submit_plan_candidates`，seating 被剔出本轮开放清单；mock 模型仍返回 seating call，L801 `offered.some(...)` 不命中 → 抛 `UNKNOWN_TOOL`，工具**未执行**，无 result 回写。探针落盘的 seating 那条 tool 回执为 `{"code":"UNKNOWN_TOOL","hint":"该工具未在本轮开放，本批未执行。"}`，`requestedPeople` 根本没有来源。
  - 两点已坐实：① seating 那轮**未执行成功**（UNKNOWN_TOOL 被开放闸拒，不是被 steering replan 丢弃）；② 末条 tool 消息之外，seating 回执本身就是 UNKNOWN_TOOL 错误。
  - 回执序列（次要隐患）：每轮工具结果统一在 L1142 回写 `tool` 消息；`submit_candidates` 分支 L1085 把 `result` 覆盖为 `{accepted, ranking, unvalidated}` 候选接受汇总，不含人数。
- **第一性原理推荐**：人数是试排工具的产物，submit 回执是候选接受汇总，职责应分离——`requestedPeople` 由 seating 工具结果承载；测试按 `tool_call_id` 定位 seating 那条结果，而非取 `at(-1)`。若产品需要在最终回执里带出最新试排人数，再在 submit 汇总回带摘要，并统一两分支字段名（`requested` / `requestedPeople`）。改道注入的明确人数进入座位计算、覆盖初始人数，座位规格随新人数重算，不被旧人数锁死。
- **闸门归属**：Edge runner / 座位工具运行时，review 后改。
- **review 结论（2026-11-30）**：✅ 放行，取向 A 的职责分离口径不变——`requestedPeople` 由 seating 工具结果承载，submit 回执不带人数摘要；测试按 `tool_call_id` 定位 seating 那条结果（不取 `at(-1)`）。**但本地探针证实：仅把测试取数改成按 tool_call_id 定位转不了绿**，定位到的仍是 UNKNOWN_TOOL 回执；主修复在 runner 侧——forceSubmit 时间压力闸下，已确认的 shared-desk 试排不应被剔出开放清单（或改道人数注入后不应在第 2 轮即进入 forceSubmit），属 Edge 运行时闸内。runner 放行后再落测试定位修正；`requested` / `requestedPeople` 两分支字段名统一列为 follow-up，若日后产品要最终回执带人数再走 B 取向（汇总回带 + 字段名统一）。
- **回归测试要点**：runner 侧——已确认 shared-desk 的改道人数轮，forceSubmit 闸不误剔 seating 开放清单；seating 结果 `requestedPeople=40`、不产 `SEATING_HEADCOUNT_CONFLICT`；未追加人数的用例回传初始人数不变。测试侧——按 `tool_call_id` 定位 seating 回执；两分支人数字段名口径统一。
- **落地复核（2026-11-30）**：取修法 A——`forceSubmit` 收口轮除两个 submit 外，放行本地组团试算 `prepare_seating_candidate / prepare_shared_seating_candidate / prepare_plan_zones / prepare_plan_facilities / prepare_plan_routes / prepare_plan_workers`（内存草稿试算，不调外部模型、不读场景、不校验），其 `preparedId` 供同批 submit 引用；读取/查找/建模/校验类工具仍剔出（`agent-runner.ts` 新增 `forceSubmitAllowed` 集合替换原二元过滤）。测试改为按 `tool_call_id` 定位 seating 回执，不再取 `at(-1)`。`agent-steering` 12/12、seating 两文件 36/36、runner 关联簇 107/107 绿，根 tsc 0 错。`requested` / `requestedPeople` 两分支字段名统一仍列 follow-up（本轮未改字段名）。

### 6.5 brief 提取 provider 回落通道（brief-extract-api 1 例）

- **现状**：`_shared/providers.ts` `chatRequest` L228–236，custom 配置走到尾部仍无条件回落旧 Tokendance 网关（`CHAT_API_KEY_ENV`）或 DeepSeek 官方（`DEEPSEEK_API_KEY`）。测试仅给 `AGENT_CHAT_BASE_URL` + `TOKENDANCE_API_KEY`、未配齐百炼键，期望报 `MODEL_PROVIDER_INCOMPLETE` 且 fetcher 0 调用，实际回落旧网关调了 1 次。
- **第一性原理推荐**：brief 用途按 2026-11-11 定档只走百炼；`purpose==='brief'` 下移除旧网关 / 官方通道回落链，配置不齐直接 `MODEL_PROVIDER_INCOMPLETE` fail-closed，不打任何供应商。agent 用途的网关/官方回落是否保留另行评估（不在本切片）。
- **闸门归属**：Edge provider 路由运行时，review 后改；与已定档「产品 opt-in 槽锁定、不回落旧通道」（台账 B 口径）一致。
- **review 结论（2026-11-30）**：✅ 放行，同意推荐口径——`purpose==='brief'` 移除旧网关/官方回落链，配置不齐 fail-closed `MODEL_PROVIDER_INCOMPLETE`、fetcher 0 调用；agent 用途回落不在本切片评估。待 Edge 落地后补回环测试（brief 不齐 0 调用且报错；百炼配齐路径不变；agent 用途行为不被本切片改动）。
- **回归测试要点**：brief 配置不齐 fetcher 0 调用、回执 `MODEL_PROVIDER_INCOMPLETE`；百炼配齐路径不变；agent 用途回落行为不被本切片改动。
- **落地复核（2026-11-30）**：初版闸断把「默认链静默回落」与「显式 pinned 旧槽」一并拦截，转红 `conversation-minimax-route` 2 例 + `brief-request-guard-draft` 1 例（基线 `ce5ec051` 对照 13/13 绿坐实为本切片引入）。按拍板方案 A 收窄：`chatRequest` options 新增 `legacySlot` 标记——未显式选槽的 brief 默认链仍 fail-closed `MODEL_PROVIDER_INCOMPLETE`、fetcher 0 调用；前端菜单显式选中 Tokendance 网关 / DeepSeek 官方槽时，`assistant-chat.ts` 按 slot 透传 `legacySlot:true`，旧槽作为用户显式指令仍可达上游。`brief/extract` 默认链、agent/proposal 回落链行为不变。`providers` 守护补 pinned 旧槽 brief 放行回环；guard-draft off 段 env 改配主力槽三件套，保留「guard off 放行到 provider」护栏。前端 `brief-http-integration` 集成夹具同口径补 `AGENT_CHAT_*` 主力槽 env override（本地模型桩不区分端点），否则默认链被闸断、桩打不到。定向 8 文件 236 绿；后端全量仅剩 `agent-events` 11 例 6.1 DB 锁基线红；前端全量 874 passed / 0 failed，无新增红。

### 6.6 重建私有图片人工确认状态（reconstruction 1 例）

- **现状**：`_shared/reconstruction.ts` L204 catch 把任何异常归为 `failed`；识别出带待核问题的私有图片场景时，流程在到 L183 `needs_review` 分支前抛错，被 catch 成 `failed`。测试期望 `needs_review`（人工确认前置，非流程失败）。
- **第一性原理推荐**：识别结果待人工核对（`reviewIssues` 非空、单位存疑、结构冲突等）落 `needs_review`；只有真实执行异常、结构非法、未知素材等不可恢复问题才落 `failed`。待核不是失败，不阻断后续人工确认。
- **闸门归属**：Edge worker 运行时状态归类，review 后改；先探针定位是哪一步抛错被误捕为 failed，再区分「待核」与「真失败」。
- **review 结论（2026-11-30）**：✅ 放行，同意推荐口径——`reviewIssues` 非空/单位存疑/结构冲突落 `needs_review`；仅真实执行异常、结构非法、未知素材落 `failed`。待 Edge 落地后先探针定位误捕点，再补回环测试（私有图识别 `needs_review`、proposal null、candidate 保留 detected 件；真非法结构仍 failed；已确认场景 ready 路径不变）。
- **回归测试要点**：私有图片识别结果 `needs_review`、proposal 为 null、candidate 保留 detected 件；真非法结构仍 `failed`；已确认场景 → ready 路径不变。
- **落地复核（2026-11-30）**：探针定位红例抛错为 `STORAGE_DOWNLOAD_FAILED`——测试夹具 `readSourceBytes` 从 objects Map 取字节，source 注册未写入，属**夹具缺桩**，非生产归类误捕。生产归类现状已符合口径：`issues`/单位存疑/结构冲突/重叠走 L183/L195/L198/L199 `needs_review`；`AI_UNKNOWN_ASSET`、`AI_MODIFIED_STRUCTURE`、`AI_MISSING_DESIGN`、Zod 非法结构走 catch `failed`。本次仅补测试桩（L155 用例显式返回测试字节，同 L187 做法），生产码未改；`reconstruction.test.ts` 28/28 绿。

### 6.7 events RPC 函数被 hygiene 迁移 replace 回退，thought frame 字段丢失（agent-events 1 例形状断言）

- **现状（2026-11-30 只读复核，未改迁移）**：`agent_run_events_rpc` 同名函数在迁移链被多次 `create or replace`：`20261108120000` → `20261111170000` → `20261116120000_agent_run_thoughts`（双 frame 版本）→ **`20261116120001_agent_run_state_hygiene` L325（最后执行，覆盖前一版）**。hygiene 版本函数体是 thoughts 之前的旧实现：
  - append 白名单 L338 仅 `tool/stage/outcome/errorCode/argsSummary/durationMs`，不含 `thought/round`；insert L343 不写 `kind` 列；
  - list L351 组装事件只回 `seq/tool/stage/outcome/errorCode/argsSummary/durationMs`，不带 `kind/round/thought`。
  - 表结构列 `kind/round/thought` 仍在位（thoughts 迁移 L21–25 `add column if not exists`），hygiene 未 drop；仅函数体回退。
- **症状**：`tests/agent-events.test.ts` 第一例 `fixed shape` 断言收到的事件缺 `kind:'tool'`、`round:null`、`thought:null`；thought frame 用例（L87–105）的 append 会被 L338 白名单拒为 `INVALID_AGENT_EVENT`，全量中被 6.1 锁连锁 429 掩盖，未走到该断言。同一文件其余 10 例属 6.1 owner 全局锁连锁（见 6.1），与此条无关。
- **hygiene 有意改动（须保留，不可一并回退）**：events append 的 lease 检查由 thoughts 版本的 `require_lease`（加项目行锁）换成 hygiene 新增的 `check_lease_current`（L308，只读 lease/revision 校验，不锁项目行，telemetry 不阻塞工作 run）；L335 `lock_timeout 75ms`、L340 advisory 事件锁同为 hygiene 改进。
- **第一性原理推荐**：双 frame 是既定产品口径（thoughts 迁移注释 L6–9：`kind='tool'` 工具回执、`kind='thought'` 每轮可见自报，互不混装）。修法是在 hygiene 的 events RPC 函数体上**并回 thoughts 帧分支**，而非回退整个函数：append 白名单并回 `thought/round`，thought 分支校验 round 1–6、thought 1–400 并 insert `kind='thought'`；tool 分支 insert 带 `kind='tool'`；list 组装补回 `kind/round/thought`。lease guard 保留 hygiene 的 `check_lease_current` 只读版。
- **闸门归属**：DB 函数迁移，本地不改 SQL；待 DB review 复核 hygiene 是否有意回退双 frame。若确认保留双 frame，按上述并回思路出新迁移（`create or replace` 合并两版），补回环：thought frame append 成功且 list 回 `kind='thought'/round/thought`；tool frame 回 `kind='tool'`；旧工具列与 lease 只读校验不变。
