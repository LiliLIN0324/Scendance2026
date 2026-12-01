# DB 迁移设计草案（2026-11-30）· 6.1 锁二元 / 6.7 events 双 frame / R5 plan 子表 / R3 DB 兜底检查

> 状态（2026-12-01 更新）：迁移脚本已落 `supabase/migrations/20261201130000_gate_g1g2g3.sql`，经 PGlite 基座自测转绿；**未应用线上库、未部署 Edge Pages**，属本地 scaffold。函数体基线取自 PGlite `pg_get_functiondef`，仅套签批口径改动。表名定稿 `scene_private.project_plans`；线上库应用与部署仍须另行授权。
> 口径来源：契约评审档 `docs/contracts/2026-11-30-plan-contract-review-and-cloud-table.md` R3 / R5 / 6.1 / 6.7；闸门工单 `docs/contracts/2026-11-30-gate-landing-ticket.md` G1–G4；回环测试要求见该档各条目「回归测试要点」。
> 边界：DB 侧不复制一份 zod 字段约束；结构合法性以 Edge `sitePlanDataSchema` 窄校验为准（ZodError 走既有 400 `VALIDATION_ERROR` 链，fail-closed 拒收），DB 只做轻量兜底。

## 一、6.1 AI_BUSY 锁范围收紧到 `(owner_id, project_id)` 二元

### 现状（实测）

初始实现 `supabase/migrations/20261003200000_agent_runs.sql`：L39 全局 owner advisory、L40 项目+请求级幂等键、L48 忙检只按 owner。但后续迁移把 `public.agent_rpc` 层层 rename / 包装，**锁与忙检的最终执行体分属两条链**，新迁移 `create or replace` 时必须落在下面两个最终体上，不能照抄 20261003200000 旧函数：

- **Scene 链**（input 无 `kind` 区分器，原 Scene 协议）：最终体 `public.agent_rpc_scene_unguarded_internal`，定义于 `20261116120001_agent_run_state_hygiene.sql` L98。
  - L106 全局 owner advisory：`'agent-owner:'||p_actor::text` —— 同一 owner 跨任意项目互斥。
  - L107 requestId 幂等键：`'agent:'||p_actor||':'||p.id||':'||requestId`，已带 project_id，保留。
  - L115 忙检：`where owner_id=p_actor and state in ('queued','running') and deadline>clock_timestamp()` —— **不带 project_id**，同 owner 在 A 项目的在途 run 会把 B 项目的新提交也判 `AI_BUSY`。
- **Activity-task 链**（`input.kind='activity_tasks'`）：最终体 `public.agent_rpc_activity_unguarded`（hygiene L60 把旧 `public.agent_rpc` rename 而来，本体即 `20261010010000_activity_task_agent_runs.sql` L27 函数体）。
  - L129 全局 owner advisory（同 Scene 链 L106 口径）。
  - L130 requestId 幂等键已带 project_id，保留。
  - L138 忙检同样只按 owner_id、不带 project_id。
- dispatcher `public.agent_rpc`（hygiene L69）与转发层 `public.agent_rpc_before_activity_tasks`（hygiene L262）只做路由，不持有锁/忙检，本切片不改。

### 目标口径（已签批 S1 / S2，2026-12-01 owner）

- 锁条件与 advisory 键改 `(owner_id, project_id)` 二元：同 owner 跨两个项目各开一条 run 互不阻塞；同一项目内重复/并发提交仍 `AI_BUSY`（429）。两条链同口径。
- requestId 幂等唯一键维持 `(owner_id, project_id, request_key)` 不变。
- **键空间不合并（S2）**：advisory 事务锁与请求级幂等键保持两套独立命名空间。事务锁是瞬时互斥、生命周期止于事务结束；幂等键是持久去重、镜像表 unique 约束、跨会话。锁键独立前缀 `agent-project-lock:`，取 `(actor, project_id)`；幂等键维持 `agent:` + actor + project + requestId。合并会让锁等待与去重冲突挤进同一键空间，排查无法分流。

### 迁移草案（待 review，不执行）

两条链各改一处 advisory 键、一处忙检；键名与 where 条件两链一致。

```sql
-- 1) advisory 键由全局 owner 改为 owner + project 二元（Scene 链 L106 / Activity 链 L129 同款）
-- 原：pg_advisory_xact_lock(hashtextextended('agent-owner:'||p_actor::text,0));
-- 草案（S2 独立前缀 agent-project-lock:，不与 agent: 幂等键合并）：
perform pg_advisory_xact_lock(hashtextextended('agent-project-lock:'||p_actor::text||':'||p.id::text,0));

-- 2) 忙检补 project_id 条件（Scene 链 L115 / Activity 链 L138 同款）
-- 原：
--   if exists(select 1 from scene_private.agent_runs
--     where owner_id=p_actor and state in ('queued','running') and deadline>clock_timestamp())
--     then raise exception 'AI_BUSY'; end if;
-- 草案：
if exists(select 1 from scene_private.agent_runs
  where owner_id=p_actor and project_id=p.id
    and state in ('queued','running') and deadline>clock_timestamp())
then raise exception 'AI_BUSY'; end if;
```

> 落地提醒：新迁移需分别 `create or replace` 上述两个最终体（Scene 内部函数、Activity unguarded），函数体其余部分照当前最终定义照搬，仅替换锁键与忙检两行；基线函数体须以 PGlite / 线上 `pg_get_functiondef` 为准，不要从 20261003200000 旧文件整段复制。

### 兼容与回滚

- 旧在途 run 的 `owner_id/project_id` 列本就非空，无需回填。
- advisory 键名变化不影响已持锁事务（xact 锁随事务结束释放）；回滚即把键名与 where 条件改回全局 owner。
- 不改动 `unique(owner_id, project_id, request_key)` 与 claim/lease 逻辑。

### 回环测试要点

- 同 owner：项目 A 有 queued/running 未过期 run，项目 B 新提交 → 允许创建（不再 429）；Scene 链与 Activity-task 链各验一次。
- 同项目重复提交 / 并发第二条 → 仍 `AI_BUSY` 429（两条链同口径）。
- requestId 幂等复用、fingerprint 冲突 `IDEMPOTENCY_CONFLICT` 路径不变。

## 二、6.7 events RPC 合并双 frame（G2）

### 现状（实测，两版同名函数 `public.agent_run_events_rpc`）

- thoughts 双 frame 版 `20261116120000_agent_run_thoughts.sql`：L20–25 加列 `kind/round/thought`；L34–46 frame/round/thought 约束在位；L69 append 白名单含 `thought/round`；L73–85 thought 分支校验 round 1–6、thought 1–400，insert `kind='thought'`、工具列全 null；L87–91 tool 分支 insert `kind='tool'`；L95–100 list 回 `kind/round/thought`。
- hygiene 回退版 `20261116120001_agent_run_state_hygiene.sql` L325（最后执行，覆盖前一版）：L338 白名单仅 `tool/stage/outcome/errorCode/argsSummary/durationMs`，缺 `thought/round`；L343 insert 不写 `kind`（落默认 `'tool'`），无 thought 分支；L351 list 组装不带 `kind/round/thought`。表列与约束未被 drop，结构仍在位，仅函数体回退。
- **hygiene 有意改动（须保留，不可一并回退）**：L308 `check_lease_current` 只读 lease/revision 校验（不锁项目行，telemetry 不阻塞工作 run）；L335 `lock_timeout 75ms`；L340 advisory 事件锁 `'agent-events:'||r.id`。

### 目标口径（已签批 S3，2026-12-01 owner：采信疏漏判定，回并双 frame）

双 frame 是既定产品口径：`kind='tool'` 工具回执、`kind='thought'` 每轮可见自报，互不混装。修法是在 hygiene 函数体上**并回 thoughts 帧分支**，而非回退整个函数；lease guard 保留 hygiene 只读版，不换回 thoughts 的 `require_lease` 项目行锁。

> 签批留痕：静态证据（hygiene 头注 4 个待修问题无一提及退役 thought 帧、列与约束未 drop）支持「重写漏接」而非「有意退役」；S3 已据此拍板回并。若后续发现当初有口头/产品决策保留旧函数体，双 frame 再退回产品拍板，不在本草案默认口径内。

### 迁移草案（待 review，不执行）

新迁移 `create or replace public.agent_run_events_rpc`，以 hygiene L325 最终体为基线，仅套下列并回改动；函数体其余部分照 hygiene 最终定义照搬，基线以 PGlite / 线上 `pg_get_functiondef` 为准。

```sql
-- declare 段补：round_value integer;
-- lease guard 沿用 hygiene check_lease_current（只读）；保留 lock_timeout 75ms 与 advisory 事件锁。

-- 1) append 白名单并回 thought/round（hygiene L338 原白名单缺这两项）
if jsonb_typeof(p_data->'event') <> 'object'
   or ((p_data->'event') - array['tool','stage','outcome','errorCode','argsSummary','durationMs','thought','round']) <> '{}'::jsonb
then raise exception 'INVALID_AGENT_EVENT'; end if;

-- 2) thought 分支（先于 tool 分支）：仅 round + thought，工具列全 null
if p_data->'event' ? 'thought' then
  if ((p_data->'event') - array['thought','round']) <> '{}'::jsonb
     or jsonb_typeof(p_data->'event'->'thought') <> 'string'
     or char_length(p_data->'event'->>'thought') not between 1 and 400
  then raise exception 'INVALID_AGENT_EVENT'; end if;
  begin round_value:=(p_data->'event'->>'round')::integer;
  exception when others then raise exception 'INVALID_AGENT_EVENT'; end;
  if round_value is null or round_value<1 or round_value>6 then raise exception 'INVALID_AGENT_EVENT'; end if;
  insert into scene_private.agent_run_events(run_id,seq,kind,round,thought,tool,stage,outcome,error_code)
    values(r.id,next_seq,'thought',round_value,p_data->'event'->>'thought',null,null,null,null);
  return jsonb_build_object('seq',next_seq);
end if;

-- 3) tool 分支 insert 带 kind='tool'（hygiene L343 原 insert 未写 kind）
insert into scene_private.agent_run_events(run_id,seq,kind,tool,stage,outcome,error_code,args_summary,duration_ms)
  values(r.id,next_seq,'tool',p_data->'event'->>'tool',p_data->'event'->>'stage',p_data->'event'->>'outcome',
    p_data->'event'->>'errorCode',p_data->'event'->>'argsSummary',
    case when p_data->'event'->'durationMs' is null then null else (p_data->'event'->>'durationMs')::integer end);

-- 4) list 组装补回 kind/round/thought（hygiene L351 原组装缺这三项）
jsonb_build_object('seq',seq,'kind',kind,'tool',tool,'stage',stage,'outcome',outcome,'errorCode',error_code,
  'argsSummary',args_summary,'durationMs',duration_ms,'round',round,'thought',thought)
```

### 兼容与回滚

- 旧行 `kind` 默认 `'tool'`，旧客户端忽略新字段，不升级旧行；不新增表、不 drop 既有列。
- 回滚即把事件 RPC 函数体退回 hygiene 回退版（`kind/round/thought` 列保留，只是不再写入/回读）。

### 回环测试要点

- thought frame append 成功，list 回 `kind='thought'`/`round`/`thought`；tool frame 回 `kind='tool'`，旧工具列（tool/stage/outcome/errorCode/argsSummary/durationMs）不变。
- 越界：thought 超长/空、round 越界、thought 带工具列、未知键 → `INVALID_AGENT_EVENT`。
- lease 丢失 / revision 冲突仍被只读 guard 拒；advisory 事件锁与 seq 上限 128 不变。

### 签批状态（S3 已决）

hygiene replace 是否为有意回退双 frame：S3（2026-12-01 owner）已采信「重写漏接」判定，按 §二并回双 frame。仅当后续翻出当初口头/产品保留旧函数体的决策记录时，才把双 frame 退回产品再拍板。

## 三、R5 独立 plan 子表 + `projectId` 外键，revision 独立单调

### 现状（实测）

- 旧项目表 `scene_private.projects`：`scene jsonb not null, revision bigint default 0`，表级检查仅 `objects` 数组与 `schemaVersion='1'`（`20261002060304_scene_core.sql` L16–26）。
- 户外 plan 表 `scene_private.outdoor_plans`：主键 `(actor, activity_id)`，列 `actor / activity_id / local_activity_id / name / plan jsonb / revision / created_at / updated_at`；乐观锁 `baseRevision` 行内 `for update`（`20261117180000_outdoor_plans.sql` L8–23、L75–93）。
- 两表各持一套 revision，无同事务一致性约束；plan 子资源尚未挂 project 外键。

### 目标口径（已拍板，取向 A）

- 独立 plan 子表存记录本体；plan 内只放 ref（uuid）。
- plan 子资源 `revision` 独立单调递增，**不与旧 `projects.scene` 共用版本号**。
- 旧 `scene` 行只读兼容；显式另存才迁入，**不自动拆包、不覆盖旧整包**。
- 对齐快照信封 `sitePlanSnapshotSchema`（`site-plan.ts` L636–643）：`planId / projectId / revision / updatedAt / data`。

### 表结构草案（待 review，不执行）

```sql
-- 新 plan 子表；projectId 外键指向 projects，行内 for update + baseRevision 乐观锁沿用既有做法。
create table if not exists scene_private.project_plans (
  plan_id      uuid primary key default gen_random_uuid(),
  project_id   uuid not null references scene_private.projects on delete cascade,
  actor        uuid not null references auth.users on delete cascade,
  name         text not null check (length(name) between 1 and 120),
  data         jsonb not null,                 -- sitePlanDataSchema 本体；结构合法性由 Edge 窄校验兜底
  revision     bigint not null default 1,      -- 独立单调，不复用 projects.revision
  local_activity_id text check (local_activity_id is null or length(local_activity_id) between 1 and 200),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists project_plans_project_local_idx
  on scene_private.project_plans (project_id, local_activity_id)
  where local_activity_id is not null;
create index if not exists project_plans_project_updated_idx
  on scene_private.project_plans (project_id, updated_at desc);

grant select, insert, update, delete on scene_private.project_plans to service_role;
```

### 一致性与迁移口径

- 行级 `for update` + `baseRevision` 乐观锁沿用 `outdoor_plans` 既有模式；冲突返回服务器当前 revision，不落库。
- 旧 `projects.scene` 行与旧 `outdoor_plans` 行保持只读；迁入入口在历史面板逐变体/逐方案「另存」时触发，回读路径不做后台迁移。
- 异 `projectId` 记录不并入；备份信封内嵌副本按 projectId 隔离校验。
- 同事务一致性（plan 子资源与 scene 列）的归属范围待 review：本轮不假设并表、不写同事务触发器。

### 回环测试要点

- 新建 plan 行挂 project_id；跨 project 读取/写入隔离。
- `baseRevision` 不匹配 → 冲突、不落库；匹配后 revision +1。
- 旧包无新字段、旧 `schemaVersion` 读取照常；未显式另存的旧行不被改写。
- ref 缺失：几何照常恢复，业务事实标待核，不偷换、不阻断载入。

## 四、R3 DB 层 plan 兜底检查（G4）

### 现状（实测）

- 初始 `outdoor_plans.sql` L64：`if jsonb_typeof(p_data->'plan') is distinct from 'object' then raise exception 'INVALID_PLAN'; end if;` —— 仅判 object，不跑 `sitePlanDataSchema`。
- put 路径最终体在叠加迁移 `20261117190000_outdoor_plans_force.sql` L45（`scene_rpc` 被 force 再包一层，校验走这一层）；入参字段名是 **`plan`**（不是 `data`；`data` 仅 G3 新子表的列名）。后续 card-history / trash / settings / visibility 等迁移只在更外层转发，不改 put 校验。
- Edge 侧已本地收窄：`api.ts` L454 `plan: sitePlanDataSchema`，ZodError 走既有 400 `VALIDATION_ERROR` 链，不落库。

### 目标口径（已签批 S5，2026-12-01 owner：不加 DB schemaVersion 检查）

- 结构窄校验在 Edge 入库前跑 `sitePlanDataSchema`，非法 plan 由 ZodError 走既有 400 `VALIDATION_ERROR` 链拒收、不落库（R3 Edge 方案见契约档；本轮备档未改 shared zod 真源）。
- DB 层不复制 zod 字段/形状约束，避免两套真源漂移；只保留轻量类型兜底。**DB 不补 `schemaVersion` 存在性检查**；旧包无 schemaVersion 只在读取路径只读回落，不进写入窄校验。版本合法性由 Edge 把关，DB 只挡「非 object 直连写入」这道底线。

### DB 草案（待 review，不执行）

```sql
-- 落在 force 最终体 put 路径（force 迁移 L45）；入参字段名 plan。
-- 仅保留既有 jsonb_typeof object 兜底；不补 schemaVersion 存在性检查，不引入 sitePlanDataSchema 副本约束。
-- 结构非法以 Edge 400 VALIDATION_ERROR 为准。
if jsonb_typeof(p_data->'plan') is distinct from 'object' then raise exception 'INVALID_PLAN'; end if;
```

### 回环测试要点

- Edge 拒收的残缺 plan 不会到达 DB 写入路径；直连 DB 兜底仅挡非 object。
- 旧包读取路径不要求 `schemaVersion`，不强行升级。

## 五、签批状态与剩余未决项

### 已由 S1–S6 签批（2026-12-01 owner，详见签字板 `2026-12-01-gate-signoff-board.md`）

- **G1（S1/S2）**：两条链最终体锁条件与 advisory 键都改 `(owner_id, project_id)` 二元；锁键独立前缀 `agent-project-lock:`，**不与** `agent:` 幂等键合并；幂等唯一键 `unique(owner_id, project_id, request_key)` 不动。
- **G2（S3）**：采信「hygiene 漏接 thought 帧」判定，回并双 frame；lease guard 保留 hygiene 只读版，不换回 `require_lease` 行锁。
- **G3（S4）**：表 `scene_private.project_plans`，`local_activity_id` 随子表保留；旧 `projects.scene` / `outdoor_plans` 只读兼容、显式另存才迁入，**并存不设固定退役日**，退役以旧读取路径 0 消费为准、与三链退役同批评估。
- **G4（S5）**：DB **不加** `schemaVersion` 检查，只保 object 兜底；结构非法走 Edge 400 `VALIDATION_ERROR`。

### 仍待 review / 发布排期（非口径决策）

- G3 表名、列名、索引名已定稿 `scene_private.project_plans`（owner 2026-12-01 拍板），列结构以 §三 为准；上线前 DB review 复核线上旧数据兼容。
- 四条迁移的上线顺序与灰度：先 Edge 窄校验上线复核旧数据兼容，再上 DB 子表/索引（G3/G4 同批）；旧包只读兼容期长度随发布节奏排期。
- 线上库应用与 Edge Pages 发布仍属发布边界，须另行授权；本档与签字板不构成部署授权。
