# DB / Edge 闸门 G1–G4 review 复核结论（2026-12-01）

> 状态：**owner 已于 2026-12-01 在签字板 `2026-12-01-gate-signoff-board.md` 逐条签批 S1–S6 推荐口径**；口径已定，但执行迁移、线上库应用、Edge 发布仍属发布边界——本地先落迁移草稿 + PGlite 回环测试，不应用线上库、不部署 Pages。
> 对照：设计档 `../plans/2026-11-30-db-migration-design.md`、闸门工单 `2026-11-30-gate-landing-ticket.md`、评审档 `2026-11-30-plan-contract-review-and-cloud-table.md`。基线 HEAD `d4cb429c`。
> 测试基线：定向 `tests/agent-events.test.ts` 11 failed（G1 `AI_BUSY` 连锁 + G2 形状断言）；`agent-runs` / `agent-guard-readiness` 定向通过。红例全部落在 DB 函数层，Edge 本地改动无法消除。

## 一、复核总览

| 编号 | 事项 | 草稿复核 | 推荐口径 | 签批结论（S1–S6，2026-12-01 owner） |
| --- | --- | --- | --- | --- |
| G1 | 6.1 锁范围改 `(owner_id, project_id)` 二元 | 通过（两条链最终体归属已订正） | 放行；两链锁键 + 忙检同改二元 | **S1 改二元；S2 锁键与幂等键不合并**，锁键前缀 `agent-project-lock:` |
| G2 | 6.7 events RPC 合并双 frame | 通过 | 判定 hygiene 回退为重构疏漏，并回双 frame | **S3 采信疏漏判定，回并双 frame**；lease guard 保留只读版 |
| G3 | R5 plan 独立子表 + projectId 外键 + 独立 revision | 通过（取向 A） | 放行；沿用 `project_plans` 命名与字段 | **S4 表结构/并存不设退役日/先 Edge 后 DB 已签**；表名最终命名留 DB review 定稿 |
| G4 | R3 DB 兜底窄校验 | 通过 | 只保 object 兜底，不复制 schema 约束 | **S5 不加** DB `schemaVersion` 检查；结构非法走 Edge 400 `VALIDATION_ERROR` |

## 二、逐条复核

### G1 6.1 AI_BUSY 锁范围：账号全局 → 活动二元

**证据链（已实测行号）**

- Scene 链（input 无 `kind`，原 Scene 协议）：最终体 `public.agent_rpc_scene_unguarded_internal`，定义于 `20261116120001_agent_run_state_hygiene.sql` L98；全局 owner advisory L106、忙检 L115。
- Activity-task 链（`input.kind='activity_tasks'`）：最终体 `public.agent_rpc_activity_unguarded`（hygiene L60 rename，本体即 `20261010010000_activity_task_agent_runs.sql` L27）；锁 L129、忙检 L138。
- dispatcher `public.agent_rpc`（hygiene L69）与转发层 `public.agent_rpc_before_activity_tasks`（hygiene L262）只做路由，不持锁/忙检，本切片不改。

**复核要点**

- 两条链的 advisory 键与忙检都要改 `(owner_id, project_id)` 二元；请求级幂等键（Scene L107 / Activity L130）已带 project_id，保留；表 `unique(owner_id, project_id, request_key)` 不动。
- 新迁移需分别 `create or replace` 两个最终体；函数体基线取 PGlite / 线上 `pg_get_functiondef`，仅替换锁键与忙检两行，不要从 `20261003200000` 旧文件整段复制。

**推荐**：放行。**签批（S1/S2，2026-12-01 owner）**：锁改二元；advisory 锁键与既有 `agent:` 幂等键**不合并**，独立命名空间。

**第一性原理口径（S2 已签：不合并，锁键独立命名空间）**：advisory 锁是事务内瞬时互斥（防同活动并发双跑），生命周期止于事务结束；请求级幂等键是持久去重，镜像表 `unique(owner_id, project_id, request_key)` 约束，生命周期跨会话。两者职责不同：合并会让锁等待与去重冲突挤进同一键空间，排查时无法分流。锁键独立前缀 `agent-project-lock:`，键取 `(actor, project_id)`；请求级幂等键维持 `agent:` + actor + project + requestId，表唯一约束不动。

### G2 6.7 events RPC 合并双 frame

**证据**

- thoughts 双 frame 版 `20261116120000_agent_run_thoughts.sql` L48–106；列 `kind/round/thought` 与 frame/round/thought 约束 L20–46 在位。
- hygiene 回退版 `20261116120001_agent_run_state_hygiene.sql` L325–359：白名单 L338 仅 `tool/stage/outcome/errorCode/argsSummary/durationMs`，缺 `thought/round`；insert L343 不写 `kind`；list L351 不带 `kind/round/thought`。
- hygiene 有意改动（须保留，不可一并回退）：L308 `check_lease_current` 只读 lease/revision；L335 `lock_timeout 75ms`；L340 advisory 事件锁 `'agent-events:'||r.id`。

**疏漏判定（第一性原理）**

hygiene 文件头 L1–14 列的 4 个待修问题全是读路径加锁、deadline 续期、预算退款、事件 append 锁顺序，**没有一条提及退役 thought 帧**；`kind/round/thought` 列与 `agent_run_events_frame_check / round_check / thought_check` 约束均未被 drop。据此判定：hygiene 重写 events RPC 时基于 thoughts 之前的旧函数体、漏掉了帧分支，属**重构疏漏**，非有意产品回退。

**推荐**：放行并回。lease guard 保留 hygiene 只读版，不换回 thoughts 的 `require_lease` 项目行锁。**签批（S3，2026-12-01 owner）**：采信「hygiene 漏接 thought 帧」判定，回并双 frame；仅当后续翻出当初有意保留旧函数体的历史决策记录，才退回产品再拍板。

**证据分层（2026-12-01 复核）**：可由代码静态判定的部分——hygiene 文件头 L1–14 列的 4 个待修问题（读路径加锁、deadline 续期、预算退款、事件 append 锁顺序）无一提及退役 thought 帧；`kind/round/thought` 列与三项 frame/round/thought 约束均未被 drop。这两点支持「重构漏接帧分支」而非有意退役。不可由代码判定的部分——当初是否有口头/产品决策保留旧函数体，属历史意图归属；S3 已凭静态证据签批回并，历史意图兜底如上段注记。

### G3 R5 plan 独立子表 + projectId 外键 + 独立 revision

**证据**

- 旧项目表 `20261002060304_scene_core.sql` L16–26：`id uuid` 主键、`revision bigint`、`scene jsonb`，表级 check 仅 objects 数组与 `schemaVersion='1'`。
- 户外表 `20261117180000_outdoor_plans.sql` L8–18：主键 `(actor, activity_id)`，无 project_id 列；乐观锁 `baseRevision` 行内 `for update`。

**复核要点**

- 子表 `project_id` references `projects(id) on delete cascade`；plan 子资源 revision 独立单调，不复用 `projects.revision`；旧 `scene` / `outdoor_plans` 行只读，显式另存才迁入，不后台自动拆包、不覆盖旧整包。
- 字段注记：快照信封 `sitePlanSnapshotSchema` 的 `projectId` 为 optional（本地草稿无云端 projectId）；DB 子表行都有归属 project，列定 `not null`。`name` 是 `outdoor_plans` 兼容列，非信封字段，子表保留以维持找回与列表口径。

**推荐**：表名 `project_plans`；列 `plan_id / project_id / actor / name / data / revision / local_activity_id / created_at / updated_at`；索引 `(project_id, local_activity_id)` 部分唯一 + `(project_id, updated_at desc)`。**签批（S4，2026-12-01 owner）**：字段、`local_activity_id` 保留、并存节奏、迁移时机均已签；表名/列名/索引最终命名在进 `migrations/` 前由 DB review 定稿。

**第一性原理口径（S4 已签）**：
- **`local_activity_id` 随子表保留**：找回与列表口径需要本地活动标识，不随迁移丢弃。
- **并存周期不设固定退役日**：旧 `projects.scene` / `outdoor_plans` 行只读兼容，显式另存才迁入新子表；退役以旧读取路径 0 消费为准，与 S4-C 三链退役同批评估，不按时间硬切。
- **迁移时机**：Edge 窄校验先上线复核旧数据兼容，再上 DB 子表/索引；G3 与 G4 同批。先 Edge 后 DB，避免库内先收窄而 Edge 仍写残缺 plan。

### G4 R3 DB 层 plan 兜底检查

**证据**

- put 路径最终兜底体在叠加迁移 `20261117190000_outdoor_plans_force.sql` L45，入参字段名 **`plan`**（`data` 仅 G3 子表列名）；Edge 侧 `api.ts` L454 已跑 `plan: sitePlanDataSchema`。

**复核要点**

- DB 不复制 zod 字段/形状约束，避免两套真源漂移；只保 `jsonb_typeof(plan)='object'` 兜底。旧包无 `schemaVersion` 只在读取路径只读回落，不进入写入窄校验。

**推荐**：不补 DB 侧 `schemaVersion` 解析；结构非法以 Edge 既有 `z.ZodError → 400 VALIDATION_ERROR` 链为准（早期文字「422」为口径漂移，R3 落码复核已订正）。**签批（S5，2026-12-01 owner）**：DB 不加 `plan->>'schemaVersion'` 存在性轻量检查。

**第一性原理口径（S5 已签：不加）**：DB 兜底只保 `jsonb_typeof(plan)='object'`，不复制 zod 字段/形状/版本解析，避免 Edge 与 DB 两套真源随迭代漂移；旧包无 `schemaVersion` 只在读取路径只读回落，不进入写入窄校验。版本合法性由 Edge 窄校验把关，DB 只挡「非 object 直连写入」这一道底线。

## 三、本地已就位（Edge 侧，待上线复核，非本轮新增）

- R3 `api.ts` outdoor-plan.put 入参 `plan: sitePlanDataSchema`，ZodError 走既有 400 `VALIDATION_ERROR` 链。
- R4 `completeManifest.outdoor: sitePlanDataSchema.nullable()`；公开读取侧 `unknown().nullable()` 回落旧形状。
- R6 worker 产出 plan fail-closed 校验。
- shared schema：`sceneZoneSchema` polygon、D6-1 可选字段、facility 五可选 `heightM/locked/groupId/shape/finish`。

## 四、放行前置与解锁顺序

1. S1–S6 口径已由 owner 签批；进 `migrations/` 前仅剩表名/列名/索引命名由 DB review 定稿，上线与线上库应用须另行授权。
2. 放行后按设计档草稿落 `migrations/`，**先补回环测试再改函数体**：
   - G1：两链跨项目并行各一条均 accepted；同项目重复/并发仍 429 `AI_BUSY`；幂等复用、`IDEMPOTENCY_CONFLICT` 路径不变。
   - G2：thought frame append 成功、list 回 `kind='thought'`/`round`/`thought`；tool frame 回 `kind='tool'`；越界（thought 超长/空、round 越界、混工具列、未知键）`INVALID_AGENT_EVENT`；lease 只读 guard、seq 上限 128 不变。
   - G3：新建 plan 落 project_id、revision 从 1 起；跨项目读取不返回/不并入；`baseRevision` 不匹配冲突不落库；旧行读取照常、未另存不被改写。
   - G4：非 object 拒、库内无新行；合法 data 落库照常；既有乐观锁与 name/localActivityId 校验不变。
3. Edge 已落护栏随上线复核旧数据兼容；先 Edge 窄校验上线，再上 DB 子表/索引。

## 五、刻意未做

- 迁移脚本 `20261201130000_gate_g1g2g3.sql` 已落 `migrations/` 本地目录并经 PGlite 自测转绿；**未应用线上库、未部署 Edge Pages**、未改 shared zod / 根依赖 / CI。
- S1–S6 口径已由 owner 在签字板签批；代理未自行应用线上库、未部署 Pages。G3 表名/列名/索引已定稿 `scene_private.project_plans`；遗留仅上线灰度节奏待发布排期，以及 Edge plan 读写接口待 plan 正源接线（F2）。
- S4-C（#113）旧三链退役仍挂 follow-up：plan 正源未接管摆放态前不硬删 adapter/store/reducer。
- 遗留（非本轮迁移引入）：`tests/agent-runs.test.ts`「stops after 6 calls and replays a terminal failed request」一例终态错误码期望 `AGENT_NO_VALID_CANDIDATE`、实测 `AGENT_FAILED`。根因：远端整版落地提交把循环跑满后的收尾从 `finishCandidates(candidates)`（空候选直报无有效方案）改为 `finishCandidates(fallbackStash())`（捞回 validated 草稿走交付路径），草稿在交付链路抛非 ApiError 被兜底为 `AGENT_FAILED`。runner 与该测试体相对 `origin/main` 零 diff，属远端在途 agent 链路的归类/断言漂移；修法取舍（断言跟随新草稿交付策略，或跑满且无 submit 时回退 NO_VALID 归类）待该链路 owner 拍板，本轮未改 runner。
