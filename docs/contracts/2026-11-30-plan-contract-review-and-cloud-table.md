# Plan 契约评审 R1–R6 与云端子资源表需求

> 复核基线：HEAD `4006a785`，与 `origin/main` 同步（ahead 0 / behind 0）。本文只整理代码实测现状与供人工 review 的决定项；**不写 DB 迁移、不部署 Edge、不改 shared zod / 根依赖 / CI**。行号以当前工作树为准。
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

### R2 分区写侧形状：plan polygon 与旧 Scene 矩形

**现状（实测）**

- 旧 Scene zone `sceneZoneSchema`：`domain.ts` L143–160。读侧已支持 `polygon`（L148，3–32 点）；旧矩形 `x / z / w / d`（L150–153）只读兼容，superRefine 把关形状互斥。
- plan zone `planZoneSchema`：`site-plan.ts` L63–83，几何只认 `polygon: planRingSchema`（L67），不带矩形 BBox 反解。
- 写侧形状产出策略：旧 Scene 线生成链路仍落矩形；plan 线落 polygon。

**缺口**：跨线往返时旧矩形 ↔ polygon 的映射口径（侧展环）未定发布策略。

**待 review 决定项**

- 旧矩形读侧兼容保留到哪个版本；写侧是否在 Edge / 前端统一产出 polygon。
- boundary ↔ legacy 多边形映射的误差与兜底口径（空环 / 缺角不反解矩形）。

### R3 `/outdoor-plans` 入参 plan 未跑窄校验

**现状（实测）**

- HTTP 入参：`supabase/functions/_shared/api.ts` L455–466，`plan: z.unknown()`（L463），只约束 `activityId / localActivityId / baseRevision / force / name`。
- DB 层：`supabase/migrations/20261117180000_outdoor_plans.sql` L64，仅 `jsonb_typeof(plan) = 'object'` 检查，不跑 `sitePlanDataSchema`。

**缺口**：服务端不校验 plan 结构，非法 / 残缺 plan 可落库；收紧属函数契约改动。

**待 review 决定项**

- 入库前 Edge 是否跑 `sitePlanDataSchema` 窄校验；入参收窄到 `data` 还是完整 `sitePlanSnapshotSchema` 信封。
- 校验失败返回 422 还是落库后标记待核；旧包无 schemaVersion 的兼容口径。

### R4 归档 manifest outdoor 槽为 opaque record

**现状（实测）**

- `supabase/functions/_shared/cloud-storage-contract.ts` L39（complete manifest）与 L105（草稿 manifest）：`outdoor: z.record(z.string(), z.unknown()).nullable()`，key → 不透明值，无服务端结构护栏。
- 对照：同 manifest 内 `scene: sceneSchema` 有结构校验。

**缺口**：归档包内 outdoor 槽可装任意结构，缺护栏。

**待 review 决定项**

- outdoor 槽是否套 `sitePlanSnapshotSchema`（或其 `data` 子集）；旧归档包只读兼容期。
- 分享长链剥离变体 ref、只带几何 + 摘要数字标签的口径（C2 / D6-4）是否在归档侧落同一份护栏。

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

### R6 generation / reconstruction worker 无独立 plan zod

**现状（实测）**

- `supabase/functions/generation-worker/index.ts`、`supabase/functions/reconstruction-worker/index.ts`：均未 import `site-plan.ts`，入参 / 产出无独立 plan 结构校验。
- 对照：`_shared/agent-contract.ts` L51、`plan-candidate.ts` L340 已复用 `sitePlanDataSchema`。

**缺口**：worker 产出的 plan 不经窄校验直接回写。

**待 review 决定项**

- 两 worker 是否复用 `sitePlanDataSchema` 做产出校验；还是为 worker 定义独立子集 schema。
- 校验失败的重试 / 降级口径（fail-closed，不静默落残缺 plan）。

## 三、已落未发布 schema（部署前复核）

以下 shared schema 与回环测试已在本地工作树在位，**发布前需复核线上环境兼容状态**：

- `sceneZoneSchema` 多边形形状（`domain.ts` L143–160）。
- D6-1 三可选字段：`scan / operationsRef / planRef`。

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
