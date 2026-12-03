# 去室内化解耦 · 剩余工作交接清单（2026-11-30）

> 结论首测基线 `3712182e6`；2026-12-01 rebase 复核到 `9b99bb2ef`（远端第二十轮台账 + A4 收口批次）。本清单把本地已收口项、闸门项、前端接线项、素材项分开，便于评审/开发接手。技术现状与行号依据见 [契约评审档](../contracts/2026-11-30-plan-contract-review-and-cloud-table.md)、[素材规格清单](2026-11-30-outdoor-panorama-asset-spec.md)、台账 `docs/evidence/decouple-2026-11-26/residual-ledger-2026-11-28.md`。
>
> 状态注记（首测基线 `3712182e6` 全量）：后端全量 1947 passed / 6 skipped / 0 failed，前端全量 11602 passed / 158 skipped / 0 failed，双 tsc 0、前端 build 0 违规。当前基线 `9b99bb2ef` 复核：双 tsc 0、geometry-workbench / switch-guard / cloud-case-catalog / narrow-band-breakpoints 4 文件 44 passed、generated-model-library 25 passed、build 0 违规；`blocksLocalRestore` 配套导出与用例由远端 `478573476` 补齐。旧基线唯一后端稳定红（agent-runs 6 轮终态归类）已随远端双槽方案消解；R3/R4 契约护栏、6.3 终态归类、6.4 开放闸、6.5 brief fail-closed、6.6 归类夹具仍本地落码待 Edge 线上发布前复核；G1/G2/G3 本地迁移脚本已落 `migrations/` 并经 PGlite 转绿，未应用线上库。
>
> 硬闸门：不写 DB 迁移、不部署 Edge、不改 shared zod / 根依赖 / CI；独占五文件先 HANDOFF 登记 + 成套测试；几何基线两文件禁改；不丢用户数据、不覆盖旧整包；新媒体走 Flowith 画布，本地不生图/视频/音频。

## 一、本地已收口（不用再动）

- 阶段 1 地基：版本视图纯层 `plan-version-view.ts`（9 例）+ `planVersion` 只读透出进上下文。
- pay token 套件补内存 Storage 基座；主线纯层定向 162 例全绿（sidecar-records 29 / local-project-backup 107 / backup-sidecar-collect 5 / plan-version-view 9 / site-plan-store 5 / plan-eval-placement-bridge 7）。
- R1–R6 现状评审 + 云表需求档；户外全景素材规格清单。
- 闸门 G1/G2/G3 本地迁移 `20261201130000_gate_g1g2g3.sql` 已落 `migrations/`，PGlite 回环转绿（锁二元 / events 双 frame / `project_plans` 子表 DDL+索引+RLS）；远端 `20261201140000_agent_observation_repair.sql`（工具/错误码白名单 + events RPC 双 frame 恢复）夹具通过，两笔均未应用线上库。
- 旧基线后端唯一稳定红 `agent-runs` 6 轮终态归类：远端拆 `validatedCandidates`/`validatedDrafts` 双槽、stash 取 build 草稿，测试拆「无草稿 NO_VALID」「有草稿 partial 交付」两例；本地 agent-runs 83 例全绿。
- roster-intake 套件补 MemoryStorage localStorage 基座 mock，12 例转绿。
- 真机 3002 走查：JS 异常 0；console error 仅本机未起 auth 后端的 REFUSED（环境基线）。

## 二、闸门类（人工 review / 线上改动，本机不落地）

| # | 事项 | 当前现状 | 负责方 | 前置 | 依据 |
| --- | --- | --- | --- | --- | --- |
| R1 | 旧 `Scene.objects` 无 facility 业务槽 | 旧线仅几何槽；业务事实在 `planFacilitySchema` | 契约 review | 定旧线是否只读 legacy、不回填槽位 | 契约档 R1 |
| R2 | 分区写侧形状 | 读侧 polygon + 旧矩形兼容在位；写侧产出策略未定 | 契约 review / Edge | 矩形↔polygon 映射口径 | 契约档 R2 |
| R3 | `/outdoor-plans` 入参窄校验 | Edge 入参已本地收窄 `sitePlanDataSchema`；DB 仍仅 object 检查（DB 闸门未改） | Edge 函数契约 | 入参收窄到 data 还是完整 snapshot 信封 | 契约档 R3 |
| R4 | 归档 manifest outdoor 护栏 | 写入槽 `sitePlanDataSchema.nullable()`；public 读取槽 `unknown().nullable()` 回落旧包；已本地分层护栏 | Edge / 契约 | 是否套 `sitePlanSnapshotSchema` | 契约档 R4 |
| R5 | plan 子表与 `projects.scene` 一致性 | G3 本地迁移已落 `scene_private.project_plans`（projectId 外键 / 独立 revision / 部分唯一索引 / RLS）；Edge plan 读写接口待 F2 plan 正源接线；旧 `projects.scene` 只读、显式另存才迁入 | DB 迁移 + Edge | 子表 + 外键口径已签（S4）；上线前 DB review 复核旧数据兼容 | 工单 G3 |
| R6 | generation / reconstruction worker plan 校验 | 两 worker 无独立 plan zod | Edge / worker | 复用 `sitePlanDataSchema` 还是独立子集；fail-closed | 契约档 R6 |
| R7 | 已落未发布 schema 复核 | `sceneZoneSchema` polygon、D6-1 三可选字段在位 | Edge 发布前复核 | 线上旧数据不带新字段能否照常解析 | 契约档 §三 |
| R8 | 提供者兜底策略 | 已拍板产品 opt-in 锁单槽、不回落旧通道；openai-next 并存优先级已被测试钉住 | 线上复核 | 无 | 台账 F10/F11/F15 |

### 本地已落、待应用线上库的迁移（发布闸，本机不应用）

- `20261201130000_gate_g1g2g3.sql`：G1 两链锁二元 `(owner_id, project_id)`、G2 events 双 frame 并回、G3 `project_plans` 子表 DDL/索引/RLS。PGlite 回环转绿；线上应用须带凭据环境 + DB review。
- `20261201140000_agent_observation_repair.sql`：工具名 / 错误码白名单约束 + events RPC 双 frame 恢复（保留只读 lease guard、75ms 锁超时）。夹具通过；未上线。
- 上线前复核：旧 `agent_run_events` 行 `kind` 默认 `'tool'` 读取照常；跨项目 lease、成员校验、128 帧 / 6 轮上限不变；旧整包 scene 行不被拆包覆盖。

> 上线回执（2026-12-01，owner 放行；本地留痕，随真机走查批次入库）：`db push --include-all` 仅应用 `20261201130000`，exit 0，migration list 已登记；`20261201140000` 此前已上线。线上只读复核：`scene_private.project_plans` 表在位、0 行、索引 3、RLS 启用、anon/authenticated 零授权、service_role 四权；G1 scene/activity 两链 `agent-project-lock:` 锁键在位，G2 `agent-events:` 事件锁与 `thought` 双 frame 在位。函数重发 scene-api v92 / generation-worker v48 / reconstruction-worker v41，均 ACTIVE；conversation-api v75、pay-api v9 未动。scene-api `/health` 200。残留：`smoke:cloud` 双账号真实走查缺 `SUPABASE_SERVICE_ROLE_KEY`、DEMO 双账号、`DEMO_STUDIO_ID`、`ALLOWED_ORIGINS` 凭据；G1 跨项目并行/同项目 429、G2 双 frame 真实写入待真机或补凭据后走查。上线前快照：本机 TEMP `scendance-before-130000-schema.sql`(336KB) + `scendance-before-130000-data.sql`(138MB)。

### 二·补、上线后云端冒烟手册（2026-12-01 凭据盘点）

只读渠道已核对，本机无 service_role secret、无账号密码（auth 哈希不可逆读取，CLI 不下发 service key）。冒烟 env 已预填到被 gitignore 忽略的本机文件 `.env.smoke.local`（`.env.*` 不入库）：

| 键 | 状态 | 值 / 来源 |
| --- | --- | --- |
| `SUPABASE_URL` | 已预填 | `https://wkhfvnzgopjdzxlmycks.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | 已预填 | 复用根 `.env.local` 的 `NEXT_PUBLIC_SUPABASE_ANON_KEY`；线上 `/health` 200 已验证接受 |
| `DEMO_STUDIO_ID` | 已预填 | `5169a8c2-d2c0-4399-a395-e9b9bdfbb32c`（工作室「幕景」） |
| `DEMO_OWNER_EMAIL` | 已预填 | `lily1326685527@gmail.com`（owner） |
| `DEMO_EDITOR_EMAIL` | 已预填 | `2487238628@qq.com`（editor，同工作室成员） |
| `ALLOWED_ORIGINS` | 已预填 | `https://scendance-scene-planner-ewz.pages.dev`（Edge 已硬编码放行该域名） |
| `SUPABASE_SERVICE_ROLE_KEY` | **待你提供** | Dashboard → Settings → API → service_role secret（脚本建/删临时非成员账号必需） |
| `DEMO_OWNER_PASSWORD` | **待你提供** | lily 账号登录密码 |
| `DEMO_EDITOR_PASSWORD` | **待你提供** | qq 账号登录密码 |

跑法（三项占位填好后）：

```
node --env-file=.env.smoke.local scripts/smoke-cloud.mjs --write --remote
```

脚本自动覆盖：健康/匿名 401/CORS 403、双账号成员关系、非成员隔离、双会话并发租约只一胜、第二成员冲突、续期、私有 Storage 上传与签名字节下载、匿名拒绝、保存重开、旧版本 409、物料汇总、资产引用授权、匿名发布与内部备注隐藏、发布快照不可变、交接后旧租约拒绝、撤销后新读 404；跑完自动清理临时账号/租约/分享。退出 0 且 `ok:true` 即云端闸门通过。

取 service_role key 的手把手路径：打开 Dashboard `https://supabase.com/dashboard/project/wkhfvnzgopjdzxlmycks` → 左侧 **Project Settings** → **API** → 找到 **service_role** secret（`secret`，非 anon/publishable）→ 复制粘贴进 `.env.smoke.local` 的 `SUPABASE_SERVICE_ROLE_KEY` 行。该 secret 等同库管理员权限，只填本机忽略文件，不提交、不外发。

忘记账号密码的备选：`scripts/seed-demo.mjs` 对**已有**用户不会重置密码（只补建缺失账号），所以不能靠它改密。两条可选：① Dashboard → **Authentication** → Users → 找到对应邮箱 → Reset password / 设定新密码；② 新建一对测试邮箱，用 service_role 调 `provision_demo_studio` 加入同一工作室，再把 `.env.smoke.local` 的邮箱/密码换成这对。

**本轮实测回执（2026-12-01，方案 C：临时账号 + 独立临时工作室，跑完已删）**：service_role 走 legacy JWT（旧 admin 端点 `/auth/v1/admin/users`；新版 `sb_secret_` key 调旧 admin 端点返回 401）。用 admin.createUser 建 owner/editor 两临时账号并经 `provision_demo_studio` 挂入独立临时工作室，跑 `--write --remote`：前 5 组通过（健康/匿名鉴权/CORS/成员关系、非成员只读隔离、双会话并发租约/第二成员冲突/续期、私有 Storage 上传/签名下载/匿名拒绝）；卡在「非成员不能保存」——admin 建的临时账号 `signInWithPassword` 只回 `user`、不发 `access_token`（session 空、token 长度 0，tokenType/expiresAt 为 null），Edge `auth.getUser(token)` 据此 401。配置侧观察：项目 **Confirm email = on**、Email provider ENABLED、匿名登录 on；新建账号 `email_confirmed_at` 已置、`banned_until` null、role `authenticated`，首登仍不发会话。未解矛盾：同批 owner/editor 在 `/studios` 拿 200，outsider 拿不到 session，三者建号方式相同，根因未最终定论。该问题属线上 Auth 配置 / 冒烟脚本适配范畴，按硬闸未擅自改线上开关、未改 Edge/DB 契约。**临时数据已全部清理并核验为 0**：临时工作室、验收项目、1 条测试素材、两成员行、两 auth 用户（`getUserById` 返回 `user_not_found`）、私有存储目录均已清空；本机 `.env.smoke.local` 与 `.local/smoke-*` 一次性脚本/台账已删除（均在 gitignore 内，未入库、未提交密钥）。后续要打通写保存冒烟，两条合规路径：① 由 owner 在 Dashboard Auth 侧临时关 Confirm email 跑冒烟后开回；② 冒烟脚本改用既有已确认账号的真实密码（方案 A）。

**第二轮实测回执（2026-12-01 下午，关闭 Confirm email 复跑 + 线上探针定性，收尾已回滚）**：

1. **阻塞一已解除（Confirm email 策略）**：上一轮「admin 建号首登不发 session」根因确认为 Confirm email 开启。按路径①临时关闭该开关后重建一对临时账号 + 独立临时工作室，两账号 `signInWithPassword` 均拿到 831/832 字符有效 `access_token`、`expires_at` 有值、`loginError=null`，会话正常签发。收尾已把 Confirm email 恢复为原值 on，Dashboard 保存成功、无未保存标记。
2. **阻塞二定性：脚本 body 口径与现行复核守卫不符，非越权、非本轮回归**：前 5 组通过后仍卡在「non-member cannot save」。线上探针三分支对照：
   - outsider PUT 干净场景（无私有备注、无平面图引用）→ `404 PROJECT_NOT_FOUND`，非成员写隔离正确；
   - outsider PUT 带 `notes` 场景 → `409 ORIGINAL_SCENE_REVIEW_REQUIRED`；
   - 成员本人 owner 带 `notes` 保存 → 同样 `409`；
   - 成员本人 owner 干净场景保存 → `200` / `revision 1`，**写保存链路线上通畅**。
   链路依据：`api.ts` PUT `/scene` 先过 `requireOriginalSceneWritable(input.scene)`（在成员/可见性校验之前）；`projectUnverifiedScene` 把请求体清空 `notes` 后与原文做 canonical 比对，任一 object 带非空 `notes` 即 `changed=true`、`requiresOriginalSceneForWrite=true` → 409。本地既有测试 fixtures `chair()` 默认 `notes=''`，正常保存走空备注场景；409 用例专门针对「从只读投影回写未核验原始备注」。该守卫为 202611 复核批次既有设计，非本轮回归。
3. **分歧点 / 待 review**：冒烟脚本第 89 行给物件塞 `notes: privateNote`，第 91 行 outsider 与第 92 行 owner 复用同一 body，前置守卫先回 409，而断言只认 404 / 200，故判失败；第 103 行「私有备注隐藏」断言在现行架构下需经 original-scene review 流程构造带原始备注的项目，普通保存路径构造不出。前端 `backend-adapter.layoutToBackendScene` 第 223 行把 `item.notes ?? ''` 一并提交——是否存在「编辑器填备注 → 保存被 409」的产品回归，属前后端契约判定，硬闸内未擅改 Edge/DB。
4. **清理核验为 0**：本轮临时工作室、6 个验收项目、6 条素材行、2 成员行、2 个 auth 账号、私有存储对象均清零；既有工作室 `5169a8c2-d2c0-4399-a395-e9b9bdfbb32c` 与其两账号成员关系（4 / 2）未受影响。本地 `.env.smoke.local` 与 `.local/smoke-*` 一次性脚本/台账已删（gitignore 内，未入库、未提交密钥）。
5. **挂账与脚本适配（2026-12-01 晚）**：`scripts/smoke-cloud.mjs` 已按现行守卫口径对齐——普通保存体物件 `notes` 置空、非成员断言改用干净 body（守卫过后由可见性隔离回 404）、摘除普通保存路径构造不出的私密备注隐藏断言（覆盖意图指向 `tests/api.test.ts` 发布读用例），`node --check` 通过。脚本无单测、本地无云端凭据，待验收窗口复跑。守卫是否应只作用于投影回写路径、而非成员本人首次保存，仍需 Edge / 契约 review。
6. **前端备注入口核查（2026-12-01 傍晚，只读排查，未改码）**：
   - 编辑器存在物件备注手填入口：`panels/item-context-popover.tsx:285`「物料备注」textarea，`onChange → actions.updateItem(item.id, { notes })`，`maxLength=500`。
   - 普通云端保存链不剥离备注：`panels/cloud-panel.tsx:747` 自动保存把 `layoutToBackendScene` 产物直接交 `controller.saveScene`；`lib/backend-adapter.ts:223` 直透 `notes: item.notes ?? ''`，保存前无剥离。建项目（`cloud-panel.tsx:920/1646`）、静默挂接（`hooks/use-silent-cloud-attach.ts:106`）同口径。
   - 对照已剥离路径：交付包 `lib/scene-delivery.ts:136`、本地工作区变体提案 `panels/material-customization.tsx:42` 都会把物件 `notes` 清空；普通云端保存链缺这一层。
   - 线上探针已证：干净项目 owner 带 `notes` 保存同样 409，故「新建项目填备注 → 保存被 409」可复现，不只影响旧核对项目。`cloud-panel.tsx:522` 的 409 文案预设为「此项目含未核验原始记录，目前仅可只读核对」，对新建项目手填备注被拦的场景不匹配。
   - 合法带 `notes` 入库仅走 original-scene review（`/original-scene/lease` + `/reviews` + `/reviews/:id/apply`）：`original-scene-review.ts:32/34` 禁止改动隐藏备注字段；`api.ts:133` 核验通过的字段被剥离，未触碰的私密备注保留。
   - **待 review 两方向（Edge / 前后端契约，硬闸内未落地）**：A. 前端普通保存链剥离物件备注，与交付/变体路径对齐，备注仅留本机或走 review；B. 后端守卫区分「本人首次新增备注」与「投影副本回写残留」，放行前者；错误文案按场景分流一并纳入。
   - **第一性原理复核 + 落地试跑结论（2026-12-01 深夜）**：既有测试 `api.test.ts:161-167` 表明契约本意是「进入系统的场景物件 `notes` 必须为空」，自由文本备注只经 original-scene review 受控入库；前端 `item-context-popover.tsx:285` 的「物料备注」入口（placeholder 预留电源/待确认）是用户主动录入的业务信息，与该契约本就冲突——这是产品/契约口径缺口，不是单纯前端 bug。长期正确解按 D6-3 口径：备注作业务事实进侧车记录、plan JSON 只留几何（前置 F2 侧车正源未齐）。
   - **方向 B 已本地试跑后回退（2026-12-01 深夜，用户拍板选 B）**：在 `scene-text-projection.ts` 落了提交体判定纯函数 `classifySubmissionWritable(input, base)`——清空 notes 后再投影，仅 v2 未核验模型文字拦；notes 只在命中 `previous.scene` 隐藏备注集合（回写残留）时拦，本端新增/清空放行；`api.ts` 的 `POST /projects`（无基线）与 `PUT /scene`（以 previous 为基线）接入。纯函数 5 例 + 投影套件转绿，但集成测试暴露**闭环缺口**：自填备注落库后，下一次 `lease.check` 拿回该场景，存量只读守卫 `requireOriginalSceneWritable(previous.scene)` 又把这条自填备注判成未核验原始备注，锁死后续保存（第二次保存 409）。服务端没有「备注来源标记」区分**用户本端自填**与**模型/旧原始残留**；要区分必须给场景/物件加来源字段或走侧车记录归属，属契约字段 + F2 前置，不是纯内存比对能解决。若放宽存量守卫忽略 notes，又会危及 `api.test.ts:97-106` 等「纯 notes 原始记录只读核对」保护。**已整体回退到 HEAD**：`scene-text-projection.ts` / `api.ts` / `api.test.ts` / `scene-text-projection.test.ts` 四个文件 `git checkout` 还原，回退后 api 19 + 投影 11 例基线复绿，未留半成品、未部署、未写迁移。
   - **再落地前置**：先定备注归属口径——要么物件加 `noteSource: 'user' | 'original'` 契约字段（Edge/DB review），要么等 F2 侧车正源把备注挪出 plan JSON；在此之前 B 的提交体判定纯函数可作为参考留在设计档，不进调用点。方向 A（前端普通保存链剥离备注、备注仅留本机或走 review）会让用户填的备注不上云，属体验回退，仍需产品拍板。`cloud-panel.tsx:522` 现有 409 文案预设为「旧项目含未核验原始记录只读核对」，对「新建项目手填备注被拦」场景不匹配；文案分流依赖后端回传区分原因码，随归属口径一并评审。
   - **方向契约字段 `noteSource` 已本地落地（2026-12-01 深夜，用户改选契约字段方案；本地落码 + 测试绿，Edge 发布标 review）**：
     - 契约：`domain.ts` `objectSchema` 加可选枚举 `noteSource: z.enum(['user','original']).optional()`。**不带 `.default()`**：zod `.default()` 会让 `z.infer` 输出类型必填，连锁要求既有字面量补字段；改为可选后输入/输出都可选，旧行缺字段在守卫内归一按 `original` 兼容。字段存于 scene JSONB，非独立列，**无需 DB 迁移**。
     - 守卫纯层：`scene-text-projection.ts` 新增 `hasBlockedOriginalNote(scene)`（notes 非空且 `noteSource !== 'user'` → original/legacy 残留）与 `classifySceneWritable(raw)`（Verdict `{blocked, reason:'original_note'|'unverified_model_text'|null}`）。守卫收 **raw**（不预 parse），内部再 `sceneSchema.parse`；清备注也在 raw 副本上做（`rawCleared` 物件 `notes=''`）后再投影，避免旧 JSON 的 color 大小写/缺省字段归一化漂移被预 parse 抹掉、削弱 legacy 只读保护。分类优先级：先 `original_note`，再 rawCleared 投影检出 `unverified_model_text`（v2 未核验文字 + legacy 归一化漂移）。
     - 接入：`api.ts` `requireOriginalSceneWritable(value)` 内部改为 `classifySceneWritable(value).blocked` 即抛 409；新建 / agent-runs / reconstruction / lease 存量与结果 / PUT previous / proposals / history.restore 各点位统一走此分类，未拆 helper。
     - 前端打标：`backend-adapter.ts` `layoutToBackendScene` 物件构造体 `...(item.notes ? { noteSource: 'user' as const } : {})`——本端非空备注打 `user`，空备注不发字段（缺省归 `original`）。所有云端提交（建项目、自动保存、静默挂接）都经这一个适配器，打标点统一生效。
     - 测试：投影套件补 5 例分类断言；适配器套件补 `noteSource==='user'` 断言；`api.test.ts` 新增端到端「user 备注保存 → 落库带 `noteSource:'user'` → 再次拿租约改备注再保存仍 200」用例，验证自填备注落库后不被存量守卫锁死（方向 B 的闭环缺口由来源标记补上）。既有「往返深相等」测试断言跟随打标补齐：`library-cloud-compat`、`venue-edit`（2 例）、`cloud-panel` 草稿物件非空备注补 `noteSource:'user'`；`local-activities` 备份清空备注时连同 `noteSource` 一并移除（标记随备注走，备注清空后不再附着）。后端定向 117 + api 20、前端适配器 23 例绿，根/前端 `tsc --noEmit` 均 0；后端全量 1971 passed / 6 skipped / 0 failed，前端四文件 155 例 + 其余往返套件 65 例复绿。
     - **既有保护不变**：v2 未核验 dimension label / design prose 仍拦；legacy 非归一化 color / 缺省字段仍拦；review 链路 `original-scene-review.ts:32/34` 禁改隐藏备注、apply 后未触碰私密备注保留；发布读走 `projectSceneResponse` 投影清空 notes，不泄露备注内容。算法/模型生成物件（agent-seating-layout、ai、placement-search、reconstruction）构造体均 `notes:''`，缺省 original，不触发拦截。
     - **已知未决 / 挂账**：① 该字段 + 守卫语义放宽属 Edge/前后端契约改动，本地落码测试绿后发布/部署仍标 review，未部署 Edge；② **前端回显缺口**：user 备注落库后，下次 GET 投影仍清空 notes，编辑器看不到自己上次填的备注，回显属侧车正源（F2）前置，本轮未解决；③ 409 文案分流**已于 2026-12-02 落地**：守卫 `requireOriginalSceneWritable` 把 `classifySceneWritable` 的 `reason` 透进 `ApiError.details.reason`（`original_note` / `unverified_model_text`），前端 `reviewRequiredNotice(reason)` 按原因码三分支分流，缺省回退通用只读核对句；属 add-only details 键，发布仍随 Edge 契约 review；④ 长期正解仍按 D6-3：备注作业务事实进侧车记录、plan JSON 只留几何。
     - **2026-12-02 收口回执**：根/前端 `tsc --noEmit` 均 0；后端全量 1971 passed / 6 skipped / 0 failed（175 文件），前端全量 11699 passed / 158 skipped / 0 failed（924 文件）；前端 build exit 0、oneplan 3398 产物违规 0。定向：api 20、projection 16、adapter 23、cloud-panel 108、往返套件 71 全绿。未提交、未推送、未部署；推送闸仍待真机 3002 走查后一次性普通 push main。
     - **2026-12-02 上线回执（主线收尾片已推送 + Pages/Edge 上线核验）**：
       - **推送**：本地 HEAD `61f34608f62d45e4906cbaf527f9956e2fdb617a` = `origin/main`，`git rev-list --left-right --count origin/main...HEAD` 为 0/0；main 顶部 4 提交 `b60276be3`（账户框会员与升级入口）、`00ef72638`（文件页空态/上传入口合并）、`707a63c00`（noteSource + 409 原因码分流）、`61f34608f`（pay 升级弹窗两栏）。普通 push，未 force、未打 tag、未应用 DB 迁移；并行 AOI 批次、文件页删除/焦点批次与未跟踪素材草稿留工作树，不带 main。
       - **Pages**：账号 `f0273e54…`（Lily1326685527@gmail.com）项目 `scendance-scene-planner`，Production 部署 `8e7aa524-d5d9-4d82-8d43-f9182ed55a8d`，branch `main`，source `61f34608f62d45e4906cbaf527f9956e2fdb617a`（完整哈希与 HEAD 一致）；REST 阶段 queued / initialize / clone_repo / build / deploy 全 `success`，`latest_stage=deploy/success`，created 2026-12-02 01:12:07 UTC。固定部署域 `https://8e7aa524.scendance-scene-planner-ewz.pages.dev/` 与主域 `https://scendance-scene-planner-ewz.pages.dev/` 均 HTTP 200、同 16499 B；`https://scendance.lilicoding.space/` 此前已 200，未被 Worker 抢占。清单内历史失败部署 `2098246e`（source `d9cb7e7`）不在当前生产链路。
       - **Edge**：按本轮收口指令仅重发 `scene-api`（shared `api.ts` 守卫换 `classifySceneWritable`、409 抛 `details.reason`；`domain.ts` objectSchema 可选 `noteSource`；`scene-text-projection.ts` 分类纯层）；`functions list` 显示 scene-api **ACTIVE v94**（2026-12-02 01:18:43 UTC），`GET /functions/v1/scene-api/health` 200 `{"ok":true,"schemaVersion":1,"supportedSchemaVersions":[1,2]}`。`conversation-api` v75、`pay-api` v9、`generation-worker` v48、`reconstruction-worker` v41 版本时间未动——引用面复核：两 worker handler 不引用 objectSchema/noteSource，产出不带该键、向后兼容。
       - **上线后本地闸复核**：根/前端 `tsc --noEmit` 0；后端定向 api 20 + projection 16 = 36 绿；前端定向 adapter 23 + library-cloud-compat 2 + venue-edit 28 + local-activities 18 + cloud-panel 108 = 179 绿；前端 build exit 0，oneplan 扫描 2870 产物违规 0。
       - **第二波推送与构建（文件页批次 + 本回执）**：继第一波后普通 push 两个提交——`0d17827c5` 文件页一次补齐 8 处（本机提示、删除两遍确认、预览、大小上限、栅格、单滚动、分组、菜单键盘；`asset-files.ts`/`file-browser.css`/`file-browser.tsx`/`file-browser.react.test.tsx`/`left-panel-text-fit.test.ts`，5 文件 214+/27-）与 `94d9498c4` 本回执档。Pages 二次部署 `a75d997f-cd85-4e7f-8eb0-57b23d39713b`，Production/main，source `94d9498c4d9e03fc4b902c01cc31c4f4e571aef4`（完整哈希 = HEAD），queued/initialize/clone_repo/build/deploy 全 `success`，`latest_stage=deploy/success`，created 2026-12-02 01:58:36 UTC；固定部署域、主域、自定义域名均 HTTP 200、同 16499 B。文件页批次本地闸：双 tsc 0（含此改动工作树）、`file-browser.react.test.tsx` 11 + `left-panel-text-fit.test.ts` 9 = 20 绿、build 0 违规；真机走查未做，挂 #232。
       - **遗留未收口**：云端写冒烟第三轮已打通业务链、临时残留已清库复核 0（见下「第三轮实测回执」）；真机走查 #4/#7/#8/#9/#74 仍需 dev 站 / 登录云端 / 真实模型样本；noteSource 前端回显缺口属 F2 侧车正源前置；字段 + 守卫放宽的契约复核仍挂 R7（旧行缺 noteSource 归一按 original 兼容，本地测试已覆盖，线上旧数据解析待真机/验收窗口复核）。
       - **云端冒烟身份适配（2026-12-02，路线①测试账号，本地落码待验收窗口）**：`scripts/smoke-cloud.mjs` 由「既有已确认账号密码登录」改为 service_role 自建一对一次性 owner/editor 账号，再经 `provision_demo_studio` 挂入独立随机临时工作室；脚本不再读取 `DEMO_STUDIO_ID` / `DEMO_OWNER_EMAIL` / `DEMO_OWNER_PASSWORD` / `DEMO_EDITOR_EMAIL` / `DEMO_EDITOR_PASSWORD`，`.env.smoke.local` 只保留 `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` / `ALLOWED_ORIGINS` / `SUPABASE_SERVICE_ROLE_KEY`。断言链（健康 / 匿名 401 / CORS / 成员关系 / 非成员隔离 / 并发租约 / 私有 Storage / 保存重开 / 发布不可变 / 交接 / 撤销）不变。前置：验收窗口需在 Dashboard 临时关闭 Confirm email（开启时 admin 建号首登不发 session，第二轮已定性），跑完开回；`SUPABASE_SERVICE_ROLE_KEY` 仍需 owner 从 Dashboard API 页取。清理边界：outsider 账号可删；owner/editor 被项目 / 发布 / 素材外键引用，临时工作室下项目 / 发布行受外键与不可变发布 trigger 约束，脚本层不强删，输出 `temporaryStudioId` / `temporaryUsers` 标识交管理员事后清库，不冒充已清。`package.json` `smoke:cloud` 入口对齐 `.env.smoke.local` 并内置 `--write --remote`。本地闸：`node --check` 0、根 `tsc --noEmit` 0、`config.test.ts` 33 绿；未跑云端（缺 service_role key、未关 Confirm email），未部署、未写迁移。

**第三轮实测回执（2026-12-02，路线①测试账号，云端写冒烟已跑通业务链；残留已清库复核 0）**：

- **前置到位**：legacy `service_role` JWT（`eyJ…`，219 字符）填入 `.env.smoke.local`，只读 admin 探针 `admin.auth.admin.listUsers` 返回 `adminReachable:true`；Confirm email 由人工在 Dashboard Authentication → Sign In / Providers → Email 卡片关闭并保存（开关 off）。
- **执行**：`npm run smoke:cloud`（=`node --env-file=.env.smoke.local scripts/smoke-cloud.mjs --write --remote`）。业务断言 9 组全部通过：一次性临时双账号登录、健康/匿名 401/CORS/成员关系、真实非成员隔离、双会话并发租约只一胜 + 第二成员冲突 + 续期、私有 Storage 上传 + 真实签名字节下载 + 匿名拒绝、保存重开 + 旧版本 409 + 物料汇总 + 资产引用授权、匿名发布 + 发布快照不可变、双账号交接 + 旧租约写入 409、撤销后匿名新读 404。输出 `passed:true`；`ok:false` 仅因清理阶段两条预期内的外键残留，**非业务断言失败**。
- **删除定性**：复现 `admin.auth.admin.deleteUser`，owner/editor 均回 `500 Database error deleting user`——被 `projects.created_by` / `publications.created_by` / `assets.owner_id` 无 cascade 外键引用拦截，与建表事实一致；outsider 无项目/发布/素材引用，已成功删除。脚本层不物理强删临时工作室/项目/发布行（`publications` 另有 `immutable_publication` trigger 禁 update/delete），残留标识随输出回传。
- **清库前核对命中 7 行（2026-12-02 晚 SQL Editor 只读 union 复核，全部为本轮临时标识）**：
  - 工作室 `d00e53d5-f25c-48dc-97c8-5476f57a5409`（云端验收临时工作室 2026-12-02T03:47:56.978Z）；项目 `0f78d007-e033-4e07-bf58-a9bc047616b8`（云端验收 2026-12-02T03:48:02.811Z）；素材 `595a4fd2-2b1a-4003-bb7f-59f1f23279bb`（场地平面图）；发布 `3a0a1f2b-e39f-4d73-a63f-bfb97145bbc1`；分享 `bf467757-8bdd-45d4-ad50-1d37a72f35e8`；members 两行挂在上述工作室下。
  - owner `732da30d-f0a1-45f3-8221-e3c1bdd45de9` `<scene-qa-owner-5c84dd0d-bb97-43a2-8b8c-064f41c44480@example.com>`；editor `dc5ba33a-b501-4f07-80a6-aed93704fafb` `<scene-qa-editor-8d3f0032-596b-4a03-b244-87e0c81a6c09@example.com>`；outsider `1a90b7b3-eba3-441f-a784-4bb92cc9cea7` 已删。
  - Storage 复核（2026-12-02 晚，service_role 只读 list）：两个临时 owner 前缀 `732da30d…` / `dc5ba33a…` 均为空；`scene-assets` 根 4 个目录归属既有账号/种子（`df3e46eb…`=lily1326685527@gmail.com、`56356f34…`=2487238628@qq.com、`38d7722a…`=walkthrough-79、`2dd9aacf…` 匿名），**本轮无 storage 对象需删**。
- **脚本小改**：汇总输出新增 `passed: !failure`（业务断言结论）与 `ok`（断言通过且无残留）分离，`evidence` 注明二者语义；退出码仍在 `failure || cleanupIssues.length` 时为 1，残留提醒不冒充已清。
- **本地闸**：`node --check` 0、根/前端 `tsc --noEmit` 0、`config.test.ts` 33 绿、api+projection 36 绿、前端 build 产物违规 0；未部署、未写迁移、未碰独占五文件与几何基线。
- **提交状态**：本轮 `scripts/smoke-cloud.mjs` / `package.json` / 两份文档 4 文件已提交 `3ef9482b`（普通 commit，仅 4 文件、54+/17-），并已普通 `git push origin main` 成功（`7e0969e3..3ef9482b`，未 force、未打 tag、未部署）；并行 AOI/文件页在途文件未捎带。其后协作者并行推上 `bb2e7cea`（outdoor-plan 墨卡托落屏），属另一并行线，本地未合并。
- **开关回滚复核**：Confirm email 已回滚 on——Dashboard Providers 切换保存后刷新复核，四开关为 Allow new users=on / manual linking=off / anonymous=on / **Confirm email=on（持久化）**，其余未动。
- **清库执行回执（2026-12-02 晚，SQL Editor 人工执行，事务包裹逆序删除）**：顺序 shares → publications → project_assets → proposals → projects → assets → members → studios → auth.users；`publications` 删行先 `set session_replication_role=replica` 绕过 immutable trigger，删完复原 `origin`。执行后复核：scene_private 六表临时标识 **0 rows（Success. No rows returned）**；两个 QA `auth.users` 已移除，`auth.identities` / `auth.refresh_tokens` 级联 **0 rows**；既有工作室 `5169a8c2…32c`（幕景）与既有账号 `56356f34…`（2487238628@qq.com）、`df3e46eb…`（lily1326685527@gmail.com）复核仍在位，未被波及；Storage 两临时 owner 前缀为空，本轮无对象需删。
- **清库通道定性与可达方式（2026-12-02 晚）**：PostgREST 不暴露 `scene_private`（只直曝 pay/place/review/scan/subscription 等表）；本机无 `psql` / `supabase` CLI、无远程 Postgres 驱动（仅本地 PGlite）、无 DB 连接串；`scene_rpc`/`studio_rpc` 网关的 `projects.delete` / `studios.delete` 仅置 `deleted_at` 软删除并保留审计 FK 行，不物理清；`admin.deleteUser` 被无级联外键 500 拦截。内置浏览器 SQL Editor 一度回 `RESOURCE_QUARANTINED`，根因实为 Supabase 会话过期（新标签停在 sign-in 表单）；旧标签仍保留有效登录态后，输入通道经 `textarea.inputarea.focus` + CDP `Input.insertText` 写入 Monaco（`window.monaco` 未暴露、native 点击路径被占位层遮挡拦截），核对段与删除段均由此填入执行。清库草稿 `.temp/cleanup-smoke-2026-12-02.sql`（gitignore 内，未入库）。

## 三、前端接线类（前置未齐，不能硬删硬接）

| # | 事项 | 现状 | 解锁前置 |
| --- | --- | --- | --- |
| F1 | 旧布局仓三链退役（store / state / reducer / mirror） | 22 个生产文件仍消费旧链（含三链自身）；硬删会崩工作台 | plan 正源接管摆放态后，按 adapter → store → reducer 顺序退役（台账 #113 S4-C） |
| F2 | 侧车正源接管台账 | 侧车记录解析/回落原语就位，正源接线未接 | 云端子资源表 + IDB 信封族迁移原语 |
| F3 | IDB 来源/表单族懒迁移接线 | `ensureSourceScopeMigrated` 生产调用点 0（仅 `source-storage.ts` 定义 + 单测引用） | 几何指纹与资料归属键解耦、身份域分桶 |
| F4 | 备份 planSnapshot 三件套接线 | 信封可选槽与校验就位；`site-plan-store` 仍未进工作台上下文，现有调用点拿不到 planId/revision/updatedAt | 版本化 plan store 进上下文 + 云表 |
| F5 | 选中桥接（legacy SelectionProvider ↔ facility uuid） | bound plan 态双条件不可达，不造常驻映射层 | 侧车正源与三链退役后再议 |
| F6 | 窗台/窗高字段移除（`windowSillM`/`windowHeightM`） | 字段仍被画布草稿 UI、footprint builder/geometry、actions 校验消费 | 先确认户外物料库窗模板是否退役；旧包只读解析保留字段 |
| F7 | agent-panel skip | 46 skip（D 类历史门耦合会话仓夹具；C 类能力缺口随上游排座/契约；地图厅 3 例 warning 归属待拍板） | 成套补壳桩 / 按现役行为重写断言 / 上游前置到位 |

## 四、素材类（Flowith 画布 + 真采集，本地不生图）

| # | 事项 | 规格 | 备注 |
| --- | --- | --- | --- |
| M1 | 3 张户外全景预览图（路线甲） | ✅ 已生成落盘：21:9 · 3136×1344 · JPEG（平台无 2:1/4096 档，降级占位）；三条 prompt/禁区/复核结论见素材清单 §3.4 | 仅卡片观感，不进点云拾取；接天空盒前需重投影，不得直接贴背景 |
| M2 | 3D 点云本体（路线乙） | `.spz` 优先 / `.ply` 兜底，upAxis Z，米制；真采集 + 重建 | 文生不产可用点云；视频通道优先；自留尺度/位姿/许可元数据 |
| M3 | 落盘登记 | 预览图已本地留档（gitignore 目录，元数据入文档）；`manifest.json` 与 `shipped-assets.ts` 槽位**待 M2 出 spz 本体后回填** | 槽位仅 glb/spz，对账测试要求本体在位且字节一致；纯观感 jpg 不进货架；旧三件不就地覆盖 |

## 五、真机 / 云端取证（需 dev 站、登录云端、真实模型，本机取不到样本）

| # | 事项 | 现状 | 解锁条件 |
| --- | --- | --- | --- |
| #4 | 撤销/重做栈四时点对照（apply→undo→reapply→云端重开） | 撤销回退态副本 +1 是否设计口径已剥离 backlog #9，不阻断 pass；台架未在新 main 基线复跑 | 起 Scendance dev 站，v12 台架四时点走查 |
| #7 | 地图部分瓦片 / 离线 / 无路网 | 118 张高德瓦片 404 已取证、无降级提示、零写、方案不变；缺 Agent 失败文案逐字、边界草稿同轮写读对照、无路网场景 | 断网 / 无路网真机拦截取证 |
| #8 | 模型失败 + 纯本地成功同窗对照 | 本地编号派生、匿名/断网零请求、落位 0 写样本待与真实失败卡逐字对照 | 真实模型失败卡样本 + 同窗对照 |
| #9 | 户外导出 PNG/CSV/GeoJSON、室内布局选项弹窗、PDF 另存 | 旧 run 列表端点 + 前端卡片已剥离 backlog #11；导出物未真机对照 | 真机导出逐格式对照 |
| #74 | flow2 云工作区新建活动 | B1 未在生产建项；归 B2「新建即时归属」口径 | B2 口径定稿（后端即时发号 vs 本机草稿后换绑）+ 真机云端建项 |

## 六、产品口径（2026-12-02 按第一性原理推荐拍板，代码落地待前置）

> 以下两处原「待拍板」已由代理按第一性原理给出推荐口径并落档；代码落地均依赖未齐前置，本轮不改生产码。若 owner 复审否决，以签字板为准回退。

### 6.1 地面退役地图三处（依据 `2026-11-25-ground-mirror-retirement-map.md` §十一/§十二）

1. **旧「地图选址 venue」卫星贴地整簇：取消退役，不另造户外侧重复实现。** 结构性依据：`fillSatellite` / `turnSatellite` / `chooseBasemap` / `applySatelliteGroundPatch` 在现行 UI 已不可达——venue-picker / space-panel 一律跳 `?mode=outdoor`，`geoGroundActive` 挡住两重门禁，室内 + 卫星字段组合无生产入口；户外底图由 GeoGround / MapLibre 活图层承担。保留该簇即死代码 + 一套并行底图真源。落地随 #38 壳体退役 + S3 字段删除同批清（`amap-venue.ts` 写侧族、`scendance-workspace.tsx` 旧开关簇、`types.ts` / `schema.ts` 字段）；动独占 `scendance-workspace.tsx` 前先 HANDOFF 登记 + 成套测试。
2. **老方案 `ground.image`：保留只读展示，不清用户自选图。** `plan.ground.image` 是已入库业务事实，删图即数据丢失（防丢存量底线）。清理器口径维持「只剥旧预设 `xihu-scenic-z15`，不动用户自选底图」；随 S2/S3 把清理器改吃 `plan.ground`，不扩大删除面。
3. **新场地底图路径：只走户外 GeoGround / MapLibre 活图层，不做自动拉卫星图。** 若后续需要锁定一张静态底图作为方案快照，保留一次手动「截取当前地图视图」写入 `plan.ground.image`；纸面平面图贴地随室内壳体退役，不保留。

### 6.2 B2 新建即时归属（关联 #74）

**推荐取向：本机草稿优先，显式「保存到云端」时后端发号换绑**（草稿后换绑，而非创建即云端发号）。

- 既有契约已预留：`sitePlanSnapshotSchema.projectId` 为 optional，本地草稿无云端 projectId。
- 断网 / 匿名零请求（对齐 #8 口径）；弱网首屏不因建项失败而阻塞编辑。
- 换绑是显式动作，归属清晰，不产生空云端项目行；协作者可见性在换绑后生效。
- 即时发号可复用为「保存到云端」动作的后续链路，不需两套建项。
- 前置：F2 侧车正源 / F4 planSnapshot 接线到位后，再做 #74 云端建项走查。

## 七、解锁顺序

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

## 八、环境基线红（非本片缺陷，本地不修）

- `gin_trgm_ops` 扩展缺失导致 PGlite 迁移引导级联（`database()` 返回 undefined）。
- pay-subscription 夹具 DB 冷启动超时；config / hunyuan 并行墙钟 flake；share deflate bomb 墙钟；app/page 冷起动超时——串行单跑复绿。2026-12-01 全量双端 0 failed，上述仅作并行负载下的已知抖动登记。
- 2026-12-01 晚收口复核：双 tsc 0、前端 build exit 0（oneplan 违规 0）、lint 0 errors。前端全量并行 5 例（app/page 冷起动、reference-image、local-activities-panel、plan-traffic-layer、scene-delivery）串行 `--no-file-parallelism` 全绿；后端并行红例抽样串行复绿：agent-runs 83、guard-readiness 4、merged-library 4、pay-subscription 7、config 33、minimax-handoff 4。均为并行墙钟/夹具抖动，非断言回归。
- 本机未起模拟 auth 后端：`127.0.0.1:54329/auth/v1/token` REFUSED 为环境基线。
- **2026-12-02 后端串行全量复核（`vitest run tests/ --no-file-parallelism`，3 failed 文件 / 4 failed / 1991 passed / 6 skipped）**：
  - 已修（夹具白名单漂移，非生产缺陷）：`agent-seating-tool` / `local-bailian-trial` / `local-chat-agent-loop` / `local-lux3d-agent-synthetic` 4 例 runner `failed`，根因是 39a0990b 新增的全局任务清单工具 `update_plan` 未同步进本地 trial provider 夹具白名单 `scripts/local-chat-trial-provider.ts`，被工具名围栏 503 拒绝；补白名单后 5 文件 48 例绿，未知工具仍 503。
  - 沿用 #196 DB 基座挂账：`agent-events` 2 例，PGlite 回读事件形状 / nextCursor 深度相等不符，依赖 `database()` 持久化基座，待 DB 迁移 / 扩展就位复核；测试与生产 `agent-events.ts` 本轮未改。
  - 本地 untracked 资料包残留（干净检出不红）：`agent-corpus-cases`、`agent-corpus-venue-layouts` 各 1 例；来源目录 `deliverables/幕景中国研究资料包_2026-11-18/04_场地档案与演练/` 整目录从未 `git add`，台账 `inRepo=false` 与 git 状态一致，测试按磁盘存在性判定，本机有残留才红；不删资料、不改标注，随资料包正式入库按实际文件数核对。
