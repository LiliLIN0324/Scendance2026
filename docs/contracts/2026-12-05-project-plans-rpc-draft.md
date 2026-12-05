# F4-2c 草稿：`project_plans` 云端发号与读写契约（2026-12-05）

> 状态：**草稿，待 review**。本文件只写契约，不写迁移、不改 Edge 源码、不部署。
> 依据：`supabase/migrations/20261201130000_gate_g1g2g3.sql` 的 G3 段已建表；前端侧适配层
> `frontend/components/room-organizer/lib/site-plan-store.ts` 已定型（`SitePlanPersistence` 两方法）。
> 需要人拍板的问题集中在 §7。

## 1. 为什么需要这份契约

F4-2 之后本机已经能读能写版本化 plan（`site-plan-local-store.ts`），但**本机不发号**：
`sitePlanSnapshotSchema` 要求 `planId` 是 uuid，本机拿不到云端分配的 planId 就不能构造合法快照，
所以工作台至今不自动保存。发号只能由服务端做——这是 F4 写侧唯一缺口。

## 2. 表面（RPC）

沿用现有 Edge 的 RPC 风格（`scene-api` 里 `agent_rpc_*` 的入参形态），新增一个：

```
scene_plan_rpc(p_actor uuid, p_action text, p_data jsonb) returns jsonb
```

- 只授 `service_role`（`revoke all ... from anon, authenticated`），Edge 函数负责把登录用户解析成 `p_actor`。
- 权限：`p_actor` 必须是 `project_id` 所属 studio 的成员（复用 `scene_private.is_member`），否则 `PROJECT_NOT_FOUND`。
- 表：已存在的 `scene_private.project_plans`（`plan_id / project_id / actor / name / data / revision / local_activity_id / created_at / updated_at`）。**不新增列、不改表结构**；若 review 认为需要 `scene_revision` 对齐列，单列一迁移再议。

### 2.1 动作与载荷

| action | 入参 `p_data` | 返回 |
| --- | --- | --- |
| `create` | `{ projectId, name, data, localActivityId? , requestId }` | `{ planId, revision: 1, updatedAt }` |
| `load` | `{ projectId, planId }` | `{ planId, revision, data, updatedAt, sceneRevision? }` |
| `save` | `{ projectId, planId, data, baseRevision, sceneRevision?, requestId }` | `{ planId, revision, updatedAt }` |
| `list` | `{ projectId }` | `{ plans: [{ planId, name, revision, updatedAt }] }` |
| `rename` | `{ projectId, planId, name }` | `{ planId, name, updatedAt }` |
| `delete` | `{ projectId, planId }` | `{ deleted: true }` |

约定：

- **planId 只由 `create` 发**（`gen_random_uuid()` 默认值）。前端永远不自己造 planId，也不拿 `projectId` 派生。
- `data` 必须过 `sitePlanDataSchema`（共享 zod，只读引用，不改）。`revision` 由服务端递增，**客户端传进来的 revision 一律忽略**。
- `save` 的 `baseRevision` 必须等于表上当前 `revision`，否则 `REVISION_CONFLICT`，不写盘一字节。
- 并发：同一 `planId` 的 `save` 走行锁（`select ... for update`）或 `pg_advisory_xact_lock`，与现有 `agent_rpc_*` 的锁法保持一致即可。
- 幂等：`create` 用 `local_activity_id` 唯一索引（项目内）做天然去重；`save` 用 `requestId` 记录在 Edge 侧短期去重（表内不落 requestId，若 review 要求持久幂等再补列）。

### 2.2 错误码（全部 `raise exception 'CODE'`，Edge 原样透传）

| 码 | 触发 | 前端映射到 `SitePlanStoreError` |
| --- | --- | --- |
| `PROJECT_NOT_FOUND` | 项目不存在 / 非成员 | `NOT_FOUND` |
| `PLAN_NOT_FOUND` | `planId` 不存在于该项目 | `NOT_FOUND` |
| `REVISION_CONFLICT` | `baseRevision` ≠ 表上 revision | `REVISION_CONFLICT` |
| `INVALID_SNAPSHOT` | `data` 不过 `sitePlanDataSchema` | `INVALID_SNAPSHOT` |
| `NAME_INVALID` | 名称长度不在 1–120 | `INVALID_SNAPSHOT`（前端在提交前就该挡） |
| `PLAN_LIMIT` | 单项目方案数超上限（建议 50，见 §7） | `STORAGE_UNAVAILABLE`（提示「方案数已满，先删旧方案」） |
| `SERVICE_UNAVAILABLE` | 网络 / 5xx / 超时 | `STORAGE_UNAVAILABLE`（提示保留草稿，稍后重试） |

前端适配层的原则不变：**不吞错、不降级冒充成功**。云端失败时本机草稿保留，界面必须说「未保存到云端」。

## 3. 与已有本机 store 的语义对齐

`SitePlanPersistence` 只有两个方法，映射是直接的：

```
load(projectId)               → list/load(取该项目最近一套 plan)  → SitePlanVersioned
save(projectId, snapshot, baseRevision, sceneRevision) → save(...)  → { revision, updatedAt }
```

必须逐条对齐的行为（本机 store 已有测试，云端实现不能更松）：

| 行为 | 本机 `createLocalStorageSitePlanStore` | 云端应一致的点 |
| --- | --- | --- |
| 空项目 | `revision: 0, snapshot: undefined, dirty: false` | `list` 为空时同样返回 0 / undefined |
| 坏资料 | 抛 `INVALID_SNAPSHOT`，盘上原样保留 | `data` 不过 schema 时抛错且不写 |
| 版本冲突 | 抛 `REVISION_CONFLICT`，一字节不动 | 行锁内校验 `baseRevision` |
| 版本单调 | +1，写入快照 revision = 已确认 revision | 服务端 `revision = revision + 1` 后回填到 data |
| `dirty` | 恒 `false`（load 只读已确认版本） | 一致 |
| 身份 | 无 planId 拒存 | `create` 是唯一发号口 |

## 4. 客户端适配层（草案形状，本批不落码）

```ts
// frontend/components/room-organizer/lib/site-plan-remote-store.ts（待 review 后再写）
export function createRemoteSitePlanStore(
  call: (action: string, data: unknown, signal?: AbortSignal) => Promise<unknown>,
  now: () => Date = () => new Date(),
): SitePlanPersistence
```

- `call` 由调用方注入（Edge client / scene-client 的新方法），本层不直接碰网络，便于用假 RPC 做回环测试。
- 错误码 → `SitePlanStoreError.code` 的映射按 §2.2；未知码一律 `STORAGE_UNAVAILABLE` 并保留原始 message。
- 不在本层做本地缓存写入（缓存归 `plan-version-store` 槽，避免双写）。

## 5. 回环测试计划（review 通过后第一批）

1. 写一个 `fakePlanRpc()`：内存表 + 同一套规则（发号、baseRevision、schema 校验、错误码），签名与 §2.1 相同。
2. 抽一份**共享断言表**（`sitePlanPersistenceSpec(makeStore)`），把现有本机 store 的 12 例里与传输无关的部分参数化，分别跑在「本机 store」「远端 store + fake RPC」两套实现上，要求读数一致。
3. 专测跨层：`create` → `load` → `save(baseRevision=1)` → 第二次 `save(baseRevision=1)` 必须 `REVISION_CONFLICT`；`save` 后回读 revision 与 data.revision 相同；坏 data 不进表。

## 6. 明确不做（本批）

- 不写迁移（G3 建表已在 `20261201130000_gate_g1g2g3.sql`，本契约不需要新 DDL）。
- 不改 `supabase/functions/_shared/site-plan.ts`（共享 zod 只读）。
- 不部署 Edge、不改 Edge 现有函数、不动 `scene-api` 的其它 action。
- 不接工作台自动保存（等工作台答辩面定稿，见 §7 Q1）。

## 7. 需要人拍板（按建议排序）

1. **自动保存的触发**：本契约落地后是否让工作台在「编辑结束 3 s 防抖」时自动 `save`？建议**否**，先保留显式「保存方案」按钮一版，观察一次真实使用再开放自动保存（丢数据风险与云端配额都更可控）。
2. **一个项目几套方案**：G3 表允许一个项目多行。建议 `PLAN_LIMIT = 50`，超出时前端在新建处提示并阻止，不静默删旧。
3. **`list` 的取用口径**：工作台 `load(projectId)` 取「最近 updated 的一套」，还是显式记住上次打开的 `planId`（本机存 planId 指针）？建议**后者**，本机只存指针，不存内容。
4. **幂等**：`save` 是否要持久 `requestId`（加列）？建议**本轮不加**，靠行锁 + baseRevision 已能防重放造成的版本跳跃。
5. **schema 归属**：继续用 `scene_private`，还是暴露到 `public`。建议**继续 `scene_private`**，只经 Edge 访问，前端不直连 PostgREST。
