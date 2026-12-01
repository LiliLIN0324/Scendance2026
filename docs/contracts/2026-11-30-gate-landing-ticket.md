# DB / Edge 闸门落地工单（2026-11-30）

> 基线 HEAD `a7ee07cb`，与 `origin/main` 同步。本工单把评审档 §二 R3/R5、§六 6.1/6.7 四条纯闸门项整理为可交 DB/Edge review 与部署的落地清单。**本地不写迁移 SQL、不部署 Edge、不改根依赖/CI**；S1–S6 口径已于 2026-12-01 由 owner 在签字板 `2026-12-01-gate-signoff-board.md` 签批，仅剩表名/列名/索引命名在进 `migrations/` 前由 DB review 定稿，上线与线上库应用另行授权。每条列：现状（文件 + 行号）、放行口径、落地改点、回归清单、兼容边界、前置依赖。
>
> 关联：契约评审档 `2026-11-30-plan-contract-review-and-cloud-table.md`；交接清单 `../plans/2026-11-30-decouple-handover-checklist.md`。
>
> 2026-12-01 本地落地状态：迁移脚本 `supabase/migrations/20261201130000_gate_g1g2g3.sql` 已落 `migrations/` 目录，经 PGlite 基座自测转绿（后端全量 1936 passed / 6 skipped / 0 failed）。**仍未应用线上库、未部署 Edge Pages、未改根依赖/CI**；G3 表名定稿 `scene_private.project_plans`。线上库应用与 Pages 部署须另行授权，本落地不构成发布授权。

## 闸门总览（4 条）

| 编号 | 事项 | 闸门归属 | 本地状态 | 阻塞测试 |
| --- | --- | --- | --- | --- |
| G1 | 6.1 锁范围改二元 `(owner_id, project_id)` | DB 函数 + advisory 键迁移 | 本地迁移已落、PGlite 转绿；未上线 | 跨项目并行 accepted / 同项目仍 429（两链回环已钉） |
| G2 | 6.7 events RPC 合并双 frame | DB 函数新迁移 | 本地迁移已落、PGlite 转绿；未上线 | agent-events 12 例全绿（thought/tool 双 frame） |
| G3 | R5 plan 独立子表 + projectId 外键 + 独立 revision | DB 迁移 + Edge | 本地表 DDL + 索引已落；Edge 读写接口待 plan 正源接线（F2） | 表结构 / 外键 / 跨项目隔离 / 部分唯一索引回环已钉 |
| G4 | R3 DB 兜底窄校验 | DB 迁移 | 无需新迁移；既有 object 兜底满足 S5 | 无直接红例 |

---

## G1 6.1 AI_BUSY 锁范围：账号全局 → 活动二元

### 现状（实测）

- 迁移 `20261003200000_agent_runs.sql`
  - L39 `pg_advisory_xact_lock(hashtextextended('agent-owner:'||p_actor::text,0))`：键只含 actor，全局跨项目。
  - L48 活跃判定 `where owner_id=p_actor and state in ('queued','running') and deadline>clock_timestamp()`：不带 `project_id`。
  - L40 第二条 advisory 键 `'agent:'||p_actor||':'||p.id||':'||requestId` 已是项目 + 请求级幂等；表 L4 已有 `project_id` 列，L11 `unique(owner_id,project_id,request_key)`。
- 症状：同一 owner 在不同活动各开一个 run，后一个被全局锁 429 `AI_BUSY` 连锁挡回。

### 放行口径（2026-11-30 ✅）

并发隔离边界是活动（项目），不是账号：锁条件与 advisory 键都改 `(owner_id, project_id)` 二元；同一用户跨活动可并行各一个 run，同一活动内仍只允许一个活跃 run。

### 落地改点

1. L39 advisory 键去掉全局 owner 段，改为 actor + project 二元键（与 L40 项目级键同口径）。
2. L48 活跃判定补 `and project_id=p.id`，只在本项目内查 queued/running。
3. 不改动 L40 请求级幂等键、L49–50 insert 列、状态机与 deadline 释放口径。

### 回归清单

- 同 owner 跨两个项目各开 run：两条均 accepted，不互挡。
- 同一项目重复提交：仍 429 `AI_BUSY`（既有冲突口径）。
- 超时 / 终态释放口径不变；跨项目 lease、每日预算（text_daily_budgets）不被本切片改动。

### 兼容边界

- 旧活跃 run 行数据无需回填；锁键改动只影响 create 路径。
- 不放宽项目成员校验（L37 `is_member`）。

### 前置依赖

- 无；DB review 放行即可写迁移。

---

## G2 6.7 events RPC 合并双 frame（hygiene 回退函数体）

### 现状（实测，两版同名函数 `public.agent_run_events_rpc`）

- thoughts 双 frame 版 `20261116120000_agent_run_thoughts.sql`：
  - L20–25 加列 `kind/round/thought`；L34–46 frame/round/thought 约束在位。
  - L69 append 白名单含 `thought/round`；L73–85 thought 分支校验 round 1–6、thought 1–400，insert `kind='thought'`；L87–91 tool 分支 insert `kind='tool'`；L95–100 list 回 `kind/round/thought`。
- hygiene 回退版 `20261116120001_agent_run_state_hygiene.sql`（最后执行，覆盖前一版）：
  - L338 白名单仅 `tool/stage/outcome/errorCode/argsSummary/durationMs`，缺 `thought/round`。
  - L343 insert 不写 `kind`（落默认 `'tool'`），无 thought 分支。
  - L351 list 组装不带 `kind/round/thought`。
  - 表列未被 drop，结构仍在位；仅函数体回退。
- **hygiene 有意改动（须保留，不可一并回退）**：L308 `check_lease_current` 只读 lease/revision 校验（不锁项目行，telemetry 不阻塞工作 run）；L335 `lock_timeout 75ms`；L340 advisory 事件锁 `'agent-events:'||r.id`。

### 放行口径（2026-11-30 ✅，待 DB review 复核 hygiene 是否有意回退双 frame）

双 frame 是既定产品口径：`kind='tool'` 工具回执、`kind='thought'` 每轮可见自报，互不混装。修法是在 hygiene 函数体上**并回 thoughts 帧分支**，而非回退整个函数；lease guard 保留 hygiene 只读版。

### 落地改点（新迁移 `create or replace` 合并两版）

1. lease guard 沿用 hygiene L308 `check_lease_current`（只读），不换回 thoughts 的 `require_lease` 项目行锁。
2. 保留 hygiene L335 `lock_timeout 75ms`、L340 `pg_advisory_xact_lock('agent-events:'||r.id)`。
3. append 白名单并回 `thought/round`（对齐 thoughts L69）。
4. 并回 thought 分支：校验 thought 1–400、round 1–6，insert `kind='thought'`，工具列全 null；tool 分支 insert 带 `kind='tool'`。
5. list 组装补回 `kind/round/thought`（对齐 thoughts L95–100）。
6. declare 段补 `round_value`。

### 回归清单

- thought frame append 成功，list 回 `kind='thought'`/`round`/`thought`。
- tool frame 回 `kind='tool'`，旧工具列（tool/stage/outcome/errorCode/argsSummary/durationMs）不变。
- 越界：thought 超长 / 空、round 越界、thought 带工具列、未知键 → `INVALID_AGENT_EVENT`。
- lease 丢失 / revision 冲突仍被只读 guard 拒；advisory 事件锁与 seq 上限 128 不变。

### 兼容边界

- 旧行 `kind` 默认 `'tool'`，旧客户端忽略新字段，不升级旧行。
- 不新增表、不 drop 既有列。

### 签批状态（S3，2026-12-01 owner）

- 已采信「hygiene 漏接 thought 帧」判定，按 §落地改点合并出新迁移；lease guard 保留 hygiene 只读版。仅当后续翻出当初有意保留旧函数体的历史决策记录，双 frame 再退回产品拍板。

---

## G3 R5 plan 独立子表 + projectId 外键 + 独立 revision

### 现状（实测）

- 旧项目表 `20261002060304_scene_core.sql` L16–26：`scene jsonb not null, revision bigint default 0`；表级 check `objects` 数组 ≤50、`schemaVersion='1'`。
- 户外 plan 表 `20261117180000_outdoor_plans.sql` L8–18：主键 `(actor, activity_id)`，**无 project_id 外键列**；L13 `plan jsonb not null`；L75–93 `for update` + `revision` 比对 `baseRevision` 乐观锁，冲突不落库；L22–23 列表索引按 actor + updated_at desc。
- 两表各持一套 revision，无同事务一致性约束。

### 放行口径（2026-11-30 ✅，取向 A）

独立 plan 子表 + `projectId` 外键；plan 子资源 revision 独立单调递增，不与旧 `projects.scene` 共用版本号；旧 `scene` 行只读兼容、显式另存才迁入、不自动拆包不覆盖。**S4 已签（2026-12-01 owner）**：字段、`local_activity_id` 保留、并存不设固定退役日、先 Edge 后 DB 时机均已定；表名/列名/索引最终命名在进 `migrations/` 前由 DB review 定稿。

### 落地改点

1. 新建 plan 子表：`planId uuid` 主键候选、`projectId uuid` 外键 references projects on delete cascade、`revision int ≥1` 单调、`updatedAt` datetime、`data jsonb`（plan 本体）；字段对齐 `sitePlanSnapshotSchema`（`site-plan.ts` L636–643）。
2. 归属隔离：异 projectId 记录不并入；备份信封内嵌副本按 projectId 校验。
3. 并发：行级 `for update` + `baseRevision` 乐观锁，沿用 outdoor_plans 既有做法；列表索引按归属主体 + `updatedAt desc`，沿用 `outdoor_plans_actor_updated_idx` 模式。
4. 旧 `projects.scene`：保留只读；迁移入口走显式另存，不后台自动拆包、不覆盖旧整包。
5. Edge 侧快照信封组装与读写接口在 DB review 后对接（当前 R3 Edge 入参已收 `sitePlanDataSchema`，快照信封由 Edge 侧组装）。

### 回归清单

- 新建 plan：projectId 落库、revision 从 1 起单调；同 project 内 baseRevision 不匹配返回冲突、不落库。
- 跨项目读取：异 projectId 不返回、不并入；成员校验不变。
- 旧 scene 行读取照常；显式另存才生成新 plan 子表行；未触发另存的旧包不被拆包覆盖。
- data 内部上限（facilities ≤2000 / zones ≤200 / routes ≤200）沿用 schema，DB 不另造一套。

### 兼容边界

- 不并表加列、不共用版本号（取向 A）。
- 旧整包只读兼容期不回填业务槽（R1 口径）。

### 前置依赖

- G4 DB 仅保 object 兜底（S5 不加 schema/schemaVersion 结构检查）；G3 子表与 G4 兜底同批上 DB，Edge 窄校验先上线复核旧数据兼容。
- §三 已落 schema 部署前兼容复核通过。
- 旧整包只读兼容 / 显式另存迁入产品口径已由 S4 签批（评审档 §4.4）。

---

## G4 R3 DB 兜底窄校验

### 现状（实测）

- `20261117180000_outdoor_plans.sql` L64：仅 `jsonb_typeof(p_data->'plan') is distinct from 'object'` → `INVALID_PLAN`，不跑 `sitePlanDataSchema`。
- Edge 侧已本地收窄：`api.ts` L454 `plan: sitePlanDataSchema`，ZodError 走既有 400 `VALIDATION_ERROR` 链，不落库。

### 放行口径（S5，2026-12-01 owner：不加 DB schemaVersion 检查）

Edge 入库前窄校验已落；DB 层只保留 `jsonb_typeof(plan)='object'` 这道底线，防绕过 Edge 的直连写入落非 object plan。DB 不复制 zod 字段/形状/版本解析，避免 Edge 与 DB 两套真源漂移。

### 落地改点

1. DB 侧 put 路径（insert/update 前）保留既有 object 形态兜底；**不补** `schemaVersion` 存在性检查，不引入 `sitePlanDataSchema` 字段/上限副本约束。
2. 非 object 直连写入不落库，返回既有 `INVALID_PLAN` 口径。
3. 旧包无 `schemaVersion` 只在读取路径只读回落，不进入写入窄校验。

### 回归清单

- 非 object 直连写入 → DB 拒，库内无新行。
- 缺必填数组（zones）/ 越界 / strict 多余字段等结构非法 → 由 Edge 400 `VALIDATION_ERROR` 拒，不进 DB 写入路径；DB 不二次拦截。
- 合法 data 落库照常；既有乐观锁与 name/localActivityId 校验不变。

### 兼容边界

- DB 不另造一套 `sitePlanDataSchema` 字段口径，不新增前端不认识的字段约束。
- 旧包读取回落不被 DB 写入校验阻断。

### 前置依赖

- 与 G3 同批上 DB；检查实现方式 S5 已签（仅 object 兜底，不加 schemaVersion）。

---

## 发布前复核（非本工单四条，但上线前必过）

- **R7 已落未发布 schema**：`sceneZoneSchema` polygon、D6-1 `scan/operationsRef/planRef`、facility 五可选 `heightM/locked/groupId/shape/finish`——复核线上旧数据不带新字段能否照常解析、缺省读取兜底口径与本地一致。
- **R8 provider 兜底**：产品 opt-in 锁单槽、不回落旧通道；openai-next 并存优先级已被测试钉住，线上复核无静默回落。
- **6.2 迁移** `20261130120000_outdoor_history_text_project_id.sql` 未应用线上库、Pages 未部署；上线前复核旧文本槽记录读取正常、uuid 项目成员 / 权限校验不变、坏记录与空 projectId 仍被拒。

## 签批状态与剩余未决项

### 已由 S1–S6 签批（2026-12-01 owner，详见签字板）

- **G2（S3）**：采信「hygiene 漏接 thought 帧」判定，回并双 frame；历史意图兜底见 G2 段注记。
- **G3（S4）**：子表字段、`local_activity_id` 保留、并存不设固定退役日、先 Edge 后 DB 时机已定。
- **G1（S1/S2）**：锁改二元，锁键与幂等键不合并。
- **G4（S5）**：DB 只保 object 兜底，不加 schemaVersion 检查。

### 仍待 review / 发布排期（非口径决策）

- **G3 命名**：子表表名 / 列名 / 索引已定稿 `scene_private.project_plans`（owner 2026-12-01 拍板），列与索引见迁移文件；上线前 DB review 复核线上旧数据兼容。
- 四条迁移上线顺序与灰度、旧包只读兼容期长度，随发布节奏排期；线上库应用与 Pages 部署须另行授权。
