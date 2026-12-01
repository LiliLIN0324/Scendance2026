# G1–G4 / R2 / R4 闸门签字板（2026-12-01）

> 用途：把 DB / Edge 契约硬闸的待签字决策逐条摆到 review 人面前。每条列现状证据、代理第一性原理推荐、放行后回环测试要点、风险与回滚，末尾留签字位。
> 边界：本板只做决策留痕。**签字前**：不写 `migrations/`、不应用线上库、不部署 Edge Pages、不改 shared zod 真源 / 根依赖 / CI。**签字后**：本地先落迁移草稿 + PGlite 回环测试；线上库应用与 Pages 发布仍属发布边界，另行授权。
> 对照：结论档 `2026-12-01-gate-review-conclusion.md`、工单 `2026-11-30-gate-landing-ticket.md`、设计档 `../plans/2026-11-30-db-migration-design.md`、评审档 `2026-11-30-plan-contract-review-and-cloud-table.md`。

## 一、已放行口径（无需再签，仅列备查）

| 编号 | 已定口径 | 依据 |
| --- | --- | --- |
| R1 | 旧 `Scene.objects` 只读 legacy，新业务事实只写 plan facilities，不回填旧线 | 评审档 R1 ✅ |
| R3 | Edge 入库前收 `sitePlanDataSchema`，入参只收 `data` 本体，信封 Edge 组装；旧包无 schemaVersion 只读回落 | 评审档 R3 ✅，已本地落码待上线复核 |
| R5 | 取向 A：独立 plan 子表 + projectId 外键；plan revision 独立单调，不复用 projects.revision；旧整包只读、显式另存才迁入 | 评审档 R5 ✅ |
| R6 | 两 worker 复用同一 `sitePlanDataSchema`，不另起子集；fail-closed 不静默落残缺 plan | 评审档 R6 ✅ |
| R4 写入槽 | manifest 写入槽 `sitePlanDataSchema.nullable()`，public 读取槽 `unknown()` 回落旧包 | 已本地分层护栏 |

## 二、待签字决策（6 条）

### S1 · G1 锁范围改二元 `(owner_id, project_id)`

- **现状**：两条最终体（Scene `agent_rpc_scene_unguarded_internal`、Activity `agent_rpc_activity_unguarded`）advisory 锁只按 owner 全局互斥，忙检 where 不带 project_id；同 owner 跨活动各开一个 run 被 429 `AI_BUSY` 连锁挡回。请求级幂等键已带 project_id，表 `unique(owner_id, project_id, request_key)` 不动。
- **代理推荐**：**同意改二元**。并发隔离边界是活动（项目），不是账号；两条链锁条件与 advisory 键同改 `(owner_id, project_id)`；同项目内重复/并发仍 429。
- **放行后回环测试**：同 owner 跨两项目各开 run 两条均 accepted（Scene / Activity 链各验一次）；同项目重复提交仍 429；幂等复用、`IDEMPOTENCY_CONFLICT` 路径不变。
- **风险 / 回滚**：旧在途行 owner/project_id 列本就非空，无需回填；xact 锁随事务结束释放，回滚即把键名与 where 改回全局 owner。

> 签字：☒ 同意推荐　☐ 改口径（写明）　☐ 挂起　Review：owner　日期：2026-12-01

### S2 · G1 advisory 锁键空间是否与 `agent:` 幂等键合并

- **现状**：事务锁键与请求级幂等键是两套键；工单悬置是否合并为同一命名空间。
- **代理推荐**：**不合并**。advisory 锁是事务内瞬时互斥，生命周期止于事务结束；幂等键是持久去重，镜像表 unique 约束，生命周期跨会话。合并会让锁等待与去重冲突挤进同一键空间，排查无法分流。锁键独立前缀 `agent-project-lock:`，取 `(actor, project_id)`；幂等键维持 `agent:` + actor + project + requestId。
- **风险**：两套键共存需在代码/日志里区分命名空间；键前缀改动不影响已持锁事务。

> 签字：☒ 同意推荐（不合并）　☐ 合并为同一套（写明键规则）　☐ 挂起　Review：owner　日期：2026-12-01

### S3 · G2 是否采信「hygiene 漏接 thought 帧分支」判定并回并双 frame

- **现状**：thoughts 双 frame 版列 `kind/round/thought` 与约束在位；hygiene 最终体白名单缺 `thought/round`、insert 不写 kind、list 不回三字段，但列与约束未 drop。hygiene 保留的有意改动（只读 lease guard、75ms lock_timeout、`agent-events:` 事件锁）不可一并回退。
- **代理推荐**：**采信疏漏判定，回并双 frame**。代码静态证据：hygiene 头注 4 个待修问题（读路径加锁 / deadline 续期 / 预算退款 / append 锁顺序）无一提及退役 thought 帧；列与约束未 drop，符合重写漏接而非有意退役。修法在 hygiene 函数体上并回 thoughts 帧分支，lease guard 保留 hygiene 只读版，不换回 thoughts 的 `require_lease` 行锁。
- **不可由代码判定**：当初是否有口头 / 产品决策保留旧函数体——此项须 review 人凭业务背景确认。若确认系有意保留，则双 frame 退回产品再拍板，不在本板默认回并。
- **放行后回环测试**：thought append 成功、list 回 `kind='thought'`/round/thought；tool frame 回 `kind='tool'`，旧工具列不变；越界（thought 超长/空、round 越界、混工具列、未知键）`INVALID_AGENT_EVENT`；lease 丢失/revision 冲突仍被只读 guard 拒；seq 上限 128 不变。
- **风险 / 回滚**：旧行 kind 默认 `'tool'`，旧客户端忽略新字段，不升级旧行；回滚即退回 hygiene 回退版函数体（列保留，不写不读）。

> 签字：☒ 采信疏漏并回并　☐ 判定为有意保留（双 frame 退回产品拍板）　☐ 挂起　Review：owner　日期：2026-12-01

### S4 · G3 plan 子表表结构 / 并存周期 / 迁移时机

- **现状**：旧 `projects.scene` 与 `outdoor_plans` 各持一套 revision，无同事务约束；plan 子资源未挂 project 外键。
- **代理推荐（草案，待 DB review 定稿命名）**：
  - 表 `scene_private.project_plans`；列 `plan_id uuid pk / project_id uuid not null references projects on delete cascade / actor uuid / name text / data jsonb / revision bigint≥1 独立单调 / local_activity_id text / created_at / updated_at`。
  - 索引：`(project_id, local_activity_id)` 部分唯一（非空时）+ `(project_id, updated_at desc)`。
  - `local_activity_id` **随子表保留**（找回与列表口径需要）。
  - **并存不设固定退役日**：旧 `projects.scene` / `outdoor_plans` 只读兼容，显式另存才迁入；退役以旧读取路径 0 消费为准，与 S4-C 三链退役同批评估，不按时间硬切。
  - **时机**：Edge 窄校验先上线复核旧数据兼容，再上 DB 子表/索引；G3 与 G4 同批。
- **放行后回环测试**：新建行挂 project_id、revision 从 1 起；跨 project 读取/写入隔离不并入；baseRevision 不匹配冲突不落库、匹配后 +1；旧行读取照常，未另存不被改写。
- **风险 / 回滚**：不并表加列、不共用版本号；子表为新增，旧表不动；回滚即停用新表读写，旧路径不受影响。

> 签字：☒ 同意草案　☐ 改表名/列名/索引（写明）　☐ 改并存/时机口径　☐ 挂起　Review：owner　日期：2026-12-01

### S5 · G4 DB 兜底是否补 `schemaVersion` 存在性检查

- **现状**：DB put 路径仅 `jsonb_typeof(plan)='object'` 兜底；Edge 已跑 `sitePlanDataSchema` 窄校验，ZodError 走既有 400 `VALIDATION_ERROR` 链不落库。
- **代理推荐**：**不加** DB schemaVersion 检查。DB 只保 object 兜底，不复制 zod 字段/形状/版本解析，避免 Edge 与 DB 两套真源随迭代漂移；旧包无 schemaVersion 只在读取路径只读回落，不进写入窄校验。版本合法性由 Edge 把关，DB 只挡「非 object 直连写入」这道底线。
- **风险**：绕过 Edge 的直连写入若含残缺结构，DB 不二次拦截；该风险由服务端直连权限收口控制。

> 签字：☒ 同意推荐（不加）　☐ 补 schemaVersion 存在性轻量检查　☐ 挂起　Review：owner　日期：2026-12-01

### S6 · R2 旧矩形读侧退役节奏 / R4 归档与分享剥 ref 复用

- **R2 现状**：plan zone 几何只认 polygon；旧 Scene 矩形 `x/z/w/d` 读侧只读兼容。
- **代理推荐 R2**：旧矩形读侧不设独立下线版本；随 polygon 写侧全量、旧 Scene 读取路径（提案 / 快照对比 / 归档旧包）在三链退役同批撤读；此前保留矩形只读解析，不反解、不回填 plan 业务槽。
- **R4 现状**：归档槽与分享长链的变体 ref 剥离口径未在归档侧落同份护栏。
- **代理推荐 R4**：归档写入槽与分享长链复用同一份「剥 ref 视图」纯层派生（几何 + 摘要数字标签），私有 `operationsRef / planRef` 不出网；归档 schema 只校验几何与标签。派生函数归纯层，两侧共用，避免两套剥离口径漂移。该项属 Edge shared 契约，发布前随 R4 复核落位。
- **风险**：R2 退役绑定三链进度；R4 剥 ref 纯层须先于归档写入接线就位。

> 签字 R2：☒ 同意推荐　☐ 挂起　　签字 R4：☒ 同意复用纯层　☐ 挂起　Review：owner　日期：2026-12-01

## 三、签字后落地顺序（仍受发布边界约束）

1. 已签字条目先补回环测试（PGlite 本地基座），再写迁移草稿进 `migrations/`；函数体基线取 `pg_get_functiondef`，不整段复制旧文件。
2. 先 Edge 窄校验上线复核旧数据兼容，再上 DB 子表 / 索引（G3/G4 同批）。
3. 线上库应用、Edge Pages 部署须另行授权；本板签字不构成部署授权。
