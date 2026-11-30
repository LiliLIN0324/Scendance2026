# DB 迁移设计草案（2026-11-30）· 6.1 锁二元 / R5 plan 子表 / R3 DB 兜底检查

> 状态：**仅设计档，未落迁移脚本、未应用线上库**。按 AGENTS.md §八，DB 迁移属硬闸门，表名/列名/索引/迁移时机待 DB review 拍板后再写 `supabase/migrations/`。
> 口径来源：契约评审档 `docs/contracts/2026-11-30-plan-contract-review-and-cloud-table.md` R3 / R5 / 6.1；回环测试要求见该档各条目「回归测试要点」。
> 边界：DB 侧不复制一份 zod 字段约束；结构合法性以 Edge `sitePlanDataSchema` 窄校验为准（fail-closed 422 拒收），DB 只做轻量兜底。

## 一、6.1 AI_BUSY 锁范围收紧到 `(owner_id, project_id)` 二元

### 现状（实测）

迁移 `supabase/migrations/20261003200000_agent_runs.sql`：

- L39 创建幂等前先拿全局 owner advisory：`pg_advisory_xact_lock(hashtextextended('agent-owner:'||p_actor::text,0))` —— 同一 owner 跨任意项目互斥。
- L40 requestId 幂等键：`'agent:'||p_actor||':'||p.id||':'||requestId`，已带 project_id，保留。
- L48 忙检：`where owner_id=p_actor and state in ('queued','running') and deadline>clock_timestamp()` —— **不带 project_id**，同 owner 在 A 项目的在途 run 会把 B 项目的新提交也判 `AI_BUSY`。

### 目标口径（已拍板）

- 锁条件与 advisory 键改 `(owner_id, project_id)` 二元：同 owner 跨两个项目各开一条 run 互不阻塞；同一项目内重复/并发提交仍 `AI_BUSY`（429）。
- requestId 幂等唯一键维持 `(owner_id, project_id, request_key)` 不变。

### 迁移草案（待 review，不执行）

```sql
-- 1) advisory 键由全局 owner 改为 owner + project 二元
-- L39 原：pg_advisory_xact_lock(hashtextextended('agent-owner:'||p_actor::text,0));
-- 草案：
perform pg_advisory_xact_lock(hashtextextended('agent-owner-project:'||p_actor::text||':'||p.id::text,0));

-- 2) 忙检补 project_id 条件
-- L48 原：
--   if exists(select 1 from scene_private.agent_runs
--     where owner_id=p_actor and state in ('queued','running') and deadline>clock_timestamp())
--     then raise exception 'AI_BUSY'; end if;
-- 草案：
if exists(select 1 from scene_private.agent_runs
  where owner_id=p_actor and project_id=p.id
    and state in ('queued','running') and deadline>clock_timestamp())
then raise exception 'AI_BUSY'; end if;
```

### 兼容与回滚

- 旧在途 run 的 `owner_id/project_id` 列本就非空，无需回填。
- advisory 键名变化不影响已持锁事务（xact 锁随事务结束释放）；回滚即把键名与 where 条件改回全局 owner。
- 不改动 `unique(owner_id, project_id, request_key)` 与 claim/lease 逻辑。

### 回环测试要点

- 同 owner：项目 A 有 queued/running 未过期 run，项目 B 新提交 → 允许创建（不再 429）。
- 同项目重复提交 / 并发第二条 → 仍 `AI_BUSY` 429。
- requestId 幂等复用、fingerprint 冲突 `IDEMPOTENCY_CONFLICT` 路径不变。

## 二、R5 独立 plan 子表 + `projectId` 外键，revision 独立单调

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

## 三、R3 DB 层 plan 兜底检查

### 现状（实测）

`outdoor_plans.sql` L64：`if jsonb_typeof(p_data->'plan') is distinct from 'object' then raise exception 'INVALID_PLAN'; end if;` —— 仅判 object，不跑 `sitePlanDataSchema`。

### 目标口径（已拍板）

- 结构窄校验在 Edge 入库前跑 `sitePlanDataSchema`，非法 plan 返回 422 拒收、不落库（R3 Edge 方案见契约档；本轮备档未改 shared zod 真源）。
- DB 层不复制 zod 字段/形状约束，避免两套真源漂移；只保留轻量类型兜底。

### DB 草案（待 review，不执行）

```sql
-- 保留既有 jsonb_typeof object 兜底；可选补 schemaVersion 存在性轻量检查（不校验字段形状）。
-- 结构非法以 Edge 422 为准；DB 不引入 sitePlanDataSchema 的副本约束。
if jsonb_typeof(p_data->'data') is distinct from 'object' then raise exception 'INVALID_PLAN'; end if;
```

### 回环测试要点

- Edge 拒收的残缺 plan 不会到达 DB 写入路径；直连 DB 兜底仅挡非 object。
- 旧包读取路径不要求 `schemaVersion`，不强行升级。

## 四、未决 / 待 review 项

- 6.1：advisory 键哈希命名空间与既有 `agent:` 幂等键是否合并为同一套，由 DB review 定。
- R5：新表名 `project_plans` 与旧 `outdoor_plans` 的并存周期、退役顺序；`local_activity_id` 是否随子表一并迁移。
- R3：是否在 DB 加 `data->>'schemaVersion'` 轻量检查，还是完全依赖 Edge 校验。
- 三条迁移的上线顺序与灰度：先 Edge 窄校验上线，再上 DB 子表/索引；旧包只读兼容期长度待发布节奏排期。
