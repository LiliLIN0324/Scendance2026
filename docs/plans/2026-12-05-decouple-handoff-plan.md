# 幕景去室内化解耦主线 · 交接计划（2026-12-05）

> 用途：本会话已完成「解锁前置第一片」（F4-1 版本化 plan store 装配进工作台上下文）。**后面所有批次由其他 agent 按本文件执行。**
> 权威台账仍是 `docs/plans/2026-12-02-decouple-final-goal.md`（终线六条件 / 路径 P0–P4 / 红线 / 切片 S1–S6）；本文件只补「从今天起怎么往下做」的可执行细节。两者冲突时以台账为准，但**本文件里的闸门与纪律是硬要求**。

## 零、最新状态（2026-12-06，接手前先读这段）

- **已合流并发布**：远端配方线 16 提交已并入（merge `fa490ddf`，冲突三文件取远端），6 例红 + 「舞台被主通路穿过」回归修完（`800e42e1`），普通 push 到 `main`，Cloudflare Pages 生产部署 `516ea27a` 对应 commit `800e42e`、`deploy/success`，线上 buildId 与该部署一致。**生产已在跑最新代码**（此前远端 5 次构建全 failure，生产停在 `8b952530`）。
- **合流后布局仓读数（本次重采）**：围栏 `room-layout-baseline.json` **141 文件 / 760 处**；其中 `layoutStore` **169 处 / 18 生产文件**（原表 178 是合流前读数，以新读数为准）；`layout.id ??` 18 处。
- **远端带入的新实现**：活动/分区布局改走 `event-recipes/layout/{fill,geometry,place}.ts` 的矩形池分配（`largestInteriorRects` + `allocate`），旧「分带 + 等比缩宽」那套已不在仓内；本地那批 fix 的行为对应物见台账第五十八批末尾的「待复核」。
- **仍需人 review 的三件**：3 处 Edge 共享类型放宽（`agent-runner.ts` 等）、F4-2c `scene_plan_rpc` 契约、DB/Edge 部署窗口。

---

## 一、今天已经落地的第一片（F4-1，勿重做）

| 项 | 内容 |
| --- | --- |
| 登记 | `HANDOFF.md` 协作区变更登记新增 2026-12-05 一行（独占 `room-organizer.tsx` 三处触点 + 非独占配套 + 不做清单），用户已点名授权 |
| 非独占新增 | `frontend/components/room-organizer/contexts/plan-version-store.tsx`（只读槽）+ `plan-version-store.react.test.tsx`（7 例） |
| 非独占改 | `contexts/room-editor-context.tsx`：新增三个**可选**只读字段 `planStore` / `planStoreState` / `planStoreStatus`，并进 Provider memo 失效键 |
| 独占改 | `room-organizer.tsx`：① import 补 `versionViewFor` + `usePlanVersionStore`；② `planVersion` memo 改走 `versionViewFor(planStoreSlot.state, record)`；③ `roomEditorValue` 带出三字段并进依赖数组 |
| 组件级护栏 | `room-organizer-plan-version.react.test.tsx`（3 例）：store 已发号 → 走版本化视图；store 未发号 → 回落本机记录且 `planId` 为 null（不拿 projectId 凑 uuid）；未绑 plan → `planVersion` 仍 null 但 store 槽已装配 |
| 红证 | 只 stash `room-organizer.tsx` 后该组件测试 3 failed（`planStore` undefined / 版本视图走旧路径）；pop 后 3 passed |

**F4-1 明确没做（留给后续批次）**：不调 `save`、不落盘、不发 `planId`；`planId` 仍由云端子资源表闸门发号。

---

## 二、今天已完成的三片（勿重做）

| 批次 | 提交 | 内容 |
| --- | --- | --- |
| F4-1 | `469c43de` | plan store **只读**装进工作台上下文：新增 `contexts/plan-version-store.tsx`（换槽不残留、迟到丢弃、读错不崩），`room-organizer.tsx` 的 `planVersion` 改走 `versionViewFor`；护栏 7+3 例 |
| F4-2 | `d93eeee5` | 同上槽位改成**真读本机盘**：新增 `lib/site-plan-local-store.ts`（`createLocalStorageSitePlanStore` 实现 `SitePlanPersistence`，本机不发号、坏资料不覆盖、版本单调、冲突拒写），区间缺省单例浏览器侧走本机存储；护栏 12+1 例 |
| P0 | `1f4a230d` | `room-organizer-canvas-session` 那条「室内观察者」skip 换成**正向守卫**：工作台不得再出现 `#sc-viewport-3d`（S1/E2 退役结论可被回归钉住） |

**已核实、不必再做的**（本轮读码确认，省得接手时重查）：

- **D6-4 分享外发剥引用已实现且有测试**：`lib/layout-export.ts` 的 `layoutForExport(layout, stripHandoffs=true)` 会删 `eventOperations` / `productionPlan` / `eventProfile`、裁 `planSettings`，变体上删 `planRef` / `scan`（保留冻结摘要数字标签）；`layout-export.test.ts`（8 处）与 `share-snapshot.test.ts`（13 处）已覆盖这些字段。
- **E（`isOutdoorProject` / `seededPlanFromLayout`）仍是 0 命中**：二分路径没有回来，只差 share/delivery/manifest 套件与真机复验。

**F4-2 尚未接的那一半（写侧）**：本地 store 已能 save，但工作台**不会自动调**它——`planId` 必须由云端子资源表发号，本机不代发。所以要么等 F4-2c（云端发号，需 review），要么先拍板「本机快照 id 语义」（是否允许本机为一份**新**方案生成 uuid、且该 revision 不得冒充云端已确认版本）。这条是产品口径，不要在没拍板前自行发明。



## 三、当前残留基线（2026-12-05 二次重采，生产源码、排除 `*.test.*`）

> 同仓有并行会话在提交，**每批动手前必须自己重采**，不要照抄这里的数字。

| 维度 | 读数 | 说明 |
| --- | --- | --- |
| A 布局仓三链 `layoutStore` / `useLayoutStore` / `use-layout-state` | **178 处 / 18 文件** | `room-organizer.tsx` 80、`agent-panel.tsx` 27、`use-layout-store.ts` 16、`creative-studio.tsx` 11、`activity-task-workspace.tsx` 10、`catalog-placement-guard.ts` 9，其余 ≤3 |
| B `layout.id ??` 身份回落 | **18 处 / 12 文件** | `local-activities-panel.tsx` 5、`room-organizer.tsx` 3，其余各 1 |
| C 室内引擎候选（`sc-scene-viewport` / `drawWallMode` / `snapToWall` / `opening-snap`） | **41 处 / 19 文件** | **2026-12-05 拆解修正**：死符号实为 **0**（`sc-scene-viewport` 0、`drawWallMode` 0）；41 处全是**活代码**——`snapToWall` 25（墙吸附偏好链路）+ `opening-snap`/`isWallMounted` 36（门洞/挂墙几何助手，旧壳体仍在用）。随 S2/S3 一起退役，不可提前删；反向守卫见 `frontend/lib/no-indoor-engine.test.ts` |
| E `isOutdoorProject` / `seededPlanFromLayout` | **0** | 已达标 |
| 侧车读侧 hook 消费 | 8 文件 | `commercial-dossier-panel` 3、`design-history-panel` 3、`scene-delivery-panel` 3、`activity-task-workspace` 2、`variant-save-as` 2、`review-adoption-state` 1、`sidecar-slot-guard` 1、`use-sidecar-resolution` 1 |
| `versionViewFor` 生产调用 | **3**（F4-1 引入，`room-organizer.tsx`） | 之前为 0 |
| `createLocalStorageSitePlanStore` 生产引用 | **4**（`plan-version-store.tsx`，F4-2 引入） | 之前为 0 |
| 测试 `skip` 行次 | **112**（原 113，`canvas-session` 那条已转正向守卫） | P0 夹具债 |

**侧车旧整包剩余消费点（F2 的真实工作量，按文件）**：`production-plan-panel.tsx` 28、`local-project-backup.ts` 27、`activity-task-suggestions.ts` 25、`scene-delivery-panel.tsx` 23、`event-operations-panel.tsx` 22、`activity-task-workspace.tsx` 14、`layout-reducer.ts` 14、`room-organizer.tsx` 13、`creative-studio.tsx` 12。
**注意**：这些面板读的是 **`RoomLayout` 上的 `productionPlan` / `eventOperations`**（旧布局仓字段），不是 `SitePlanData` 上的 ref——所以「读点迁移」和「S3 布局仓收口」是同一件事，**不能先于 plan 正源接管摆放态**。


**冻结口径（不得绕过）**：`hooks/use-layout-store.ts` 仍是编辑器摆放态临时正源；plan 目前只接管地面/锚点/快照。整链退役前置＝plan 正源接管摆放/分区/碰撞/评分之后，再逐面板切走，最后删 store / `layout-reducer` / `use-layout-state`。**在此之前不得硬删**。消费点清单见 `docs/evidence/decouple-2026-11-26/s2-indoor-render-retirement.md` §11.18。

---

## 三、硬闸（授权不解除）

1. **独占五文件**（动前必须 `HANDOFF.md` 登记 + 先补成套测试 + 人确认）：
   `hooks/use-import-export.ts`、`hooks/use-splat-preview.ts`、`three/splat-preview.ts`、`room-organizer.tsx`、`panels/scendance-workspace.tsx`。
   其中 `use-import-export.ts` 的 `resolution` 分支（1920×1080 起算、导出改 `camera.aspect`/`pixelRatio` 再还原）**无单测覆盖**——要动先补测试。
2. **禁改几何基线**：`three/scan-placement.ts`、`three/furniture-builders.ts`（3° 斜场贴地残差 0.0 mm、69 件 0/69 超差）。新行为加在非基线 `lib/` 侧。
3. **不写 DB 迁移、不部署 Edge Functions、不改根依赖 / CI / 共享 zod**（`supabase/functions/_shared/site-plan.ts` 只读）。这些需要人 review。
4. **不丢用户数据、不覆盖旧整包**；旧整包只读兼容，显式另存才迁入。
5. **提交纪律**：只 `git add <明确路径>`，禁 `-A` / `.` / `-a`；不 force、不 tag、不发 release；推 main 即触发 Cloudflare Pages 生产构建，推完必须核验线上产物。

---

## 四、每批固定流程（照抄，勿自创）

```powershell
# 每个新 PowerShell 调用都要重拼 PATH
$env:Path="C:\Windows\System32;C:\Program Files\Git\cmd;C:\Program Files\nodejs;"+$env:Path
$env:HTTP_PROXY=$null; $env:HTTPS_PROXY=$null
```

1. **读码定位**：先 Read 目标文件与相关 `docs/`，确认触点行号。
2. **独占登记**：动独占文件前在 `HANDOFF.md` 表格加一行（日期 · 提出方 · 意图与涉及文件（独占/非独占分列 + **不做**清单）· 状态），等人确认。
3. **先补护栏**：测试先写、先红。
4. **红证**：`git stash push -- <生产文件路径>` → 跑定向测试确认红 → `git stash pop`。
5. **改码** → 定向绿。
6. **闸**（顺序与命令）：
   - 前端类型：`cd frontend; npx tsc --noEmit`
   - 根类型：`cd ..; npm run typecheck`
   - eslint（只跑改动文件）：`cd frontend; npx eslint <paths>`（0 error 即可，warning 多为既有）
   - 前端全量：`cd frontend; npx vitest run 2>&1 | Tee-Object -FilePath "$env:TEMP\scd-front-full<N>.log"`（7–16 分钟，放后台 + 轮询）
   - 后端基线（串行）：`npx vitest run --no-file-parallelism`（基线 2 failed / 2081 passed / 6 skipped，两红为既有 corpus 残留）
   - `npm run gate`：**跑前必须停 dev 3002 并删干净 `frontend\.next` 与 `frontend\public\showcase`**（共用 `.next` 会让 build 挂 `ENOENT pages-manifest.json`；中断 build 留半成品会让 `package-pages.mjs` 报 `EEXIST`）。日志换新文件名，`Tee-Object` 到旧文件会被残留句柄锁住。
   - 真机走查：改写 `%TEMP%\scd-walk39.mjs`（六页，参数 `[baseUrl] [outJson]`，过滤 `spz/splat` 与 `ERR_ABORTED`）。内置浏览器通道（`omni_device_use`）已两次失败，**不要重试**；用 `frontend/node_modules/playwright` + `C:/Program Files/Google/Chrome/Application/chrome.exe`。
7. **台账**：在 `docs/plans/2026-12-02-decouple-final-goal.md` 追加本批一节（插在 `## 七、附录` 之前），写清改了什么、闸读数、踩坑、刻意没做的事。
8. **提交**：提交说明贴命令与原始输出，写明哪些已验证、哪些没验证（模板参考 `%TEMP%\scd-commit-msg61.txt`）。
9. **推送 + 核验**：普通 push main → 查 GitHub check-run → 线上六页走查。Cloudflare 偶发瞬时构建失败（`0138c410` 连续两次 failure、同配置下一批 success）；匿名 API 会限流，Pages 构建日志需登录 `dash.cloudflare.com`。

**并行会话陷阱**：同仓另一会话会在你跑批期间 rebase/checkout 落盘提交，可能让你读到「测试已更新、实现未更新」的中间态而出现偶发红。判定方法：看全仓测试文件 mtime 是否统一、`git log` 是否有新提交；**树静止后复跑**再定性，不要直接改码。

---

## 五、后续批次清单（按依赖排序）

### 阶段 P1 剩余：解锁前置

#### 批次 F4-2：plan store 写侧（**F4-2a / F4-2b 已完成**，剩下 F4-2c 卡人 review）
- 已完成：`lib/site-plan-local-store.ts`（本机落盘 `SitePlanPersistence`，12 例）+ 槽位缺省单例改走本机存储（1 例）——见上面第二节。
- **剩下要拍板的一件事**：本地 store 已能 `save`，但工作台不自动调它，因为 `planId` 必须由云端发号。两条路二选一：
  - (a) **走云端**：F4-2c 出 `project_plans` 子表 DDL + Edge 读写函数 + 发号草稿，**只出草稿与回环测试，不写迁移、不部署**，等人 review 后上线；
  - (b) **本地先能发**：拍板「本机为一份新方案生成 uuid 是允许的」，且该 revision 一律标为**本机版本**（不得冒充云端已确认版本，`PlanVersionView.revision` 仍只认云端回执）。
  - 未拍板前不要自行发明第三种（例如拿 projectId 派生 uuid）。

#### 批次 F2：侧车正源接管台账接线（**实际上和 S3 绑在一起，见下**）
- 现状：纯层 `frontend/lib/sidecar-records.ts`（49 例）；写口 `lib/sidecar-ref-slot.ts` 的 `writeSidecarRefToPlan`（plan 只存 `operationsRef`/`planRef`）；读侧 `hooks/use-sidecar-resolution.ts` 四态 `pending|record|fallback-legacy|missing`；生产写口只在独占 `room-organizer.tsx`（约 1730 / 4253 行）。
- **关键事实（本轮读码确认）**：剩下的旧整包读点几乎都读 **`RoomLayout`** 上的 `productionPlan` / `eventOperations`（`production-plan-panel` 28、`local-project-backup` 27、`scene-delivery-panel` 23、`event-operations-panel` 22…）。这些字段是布局仓的，`SitePlanData` 上只有 ref。**所以 F2 的"读点清零"没法单独做完——它等 S3（布局仓收口）**。
- 本地能先做的：备份信封内嵌侧车副本的隔离/异 id 不并入/双读回落（`lib/backup-sidecar-collect.ts` 已有骨架，补异 projectId 与 id 冲突的护栏）；旧变体无 ref 回落内嵌副本只读的护栏；分享剥 ref **已验证完成**（不用重做）。
- 硬闸：动独占 `room-organizer.tsx` 先登记；不覆盖旧整包。

### 阶段 P2：接新切流
- 读点清零 → store facade 换 plan 写入口 → 双读回落逐个撤。
- 每撤一处都要有「无该回落条件时该位置不渲染 / 不写」的按位置断言（AGENTS.md §九：按位置断言，不按句子断言）。

### 阶段 P3：拆旧退役（顺序不能乱）
| 切片 | 内容 | 前置 |
| --- | --- | --- |
| S1 | 死引擎符号退役 | **2026-12-05 已实测判死 0**：`sc-scene-viewport` / `drawWallMode` 均为 0 命中，无需删码；完成度由 `frontend/lib/no-indoor-engine.test.ts` 反向守卫钉住（含 `isOutdoorProject` / `seededPlanFromLayout`） |
| S2 | 墙 / 门 / 楼层清理 | 保留白名单：户外围墙 walls、出入口节点 |
| S3 | 布局仓三链收口（A 178 处 / 18 文件） | **plan 正源接管摆放态**（F4 写侧 + 摆放态接管）之后才能删 store；在此之前只做非独占前置下沉 |
| S4 | 身份收尾（B 18 处 `layout.id ??`） | 与 S3 同步推进；`layout.id` 不再当身份用 |
| S5 | 补 share/delivery/manifest 套件 + 真机复验 | E 已 0 命中，只差验收 |
| S6 | 兜底块 / 文案清理 | 文案纪律见 AGENTS.md §九（五类默认不写；钱/计费、提交/重提、外发与撤回、删除与覆盖、核对与通过与否、数据丢失、格式与大小限制、状态回执必须保留一句最短事实句） |

### 阶段 P4：验收门
- 终线六条件（A 状态正源单一 / B 身份单一 / C 呈现只留地图侧 / D 通路 plan 化 / E 无二分无镜像 / F 验收门）逐条给证据路径。
- 保留白名单不得顺手删：户外围墙、出入口节点、lawn/market 预设、座位/桌排/群演/漫游/车流、宴会道具、D 层 `indoorOutdoor`/`venueIO`、活跃 AgentRunPanel 时间线、旧云项目「只读 + 复制为 plan 草稿」降级通路、人物/漫游线 8 文件、`replica-*` 案例伪 id 通路。

---

## 六、必须等人 / 外部窗口的三件事（不要自行推进）

1. **契约 review 放行**：Edge zod 可选字段（`sceneZoneSchema` 多边形契约、D6-1 facilities 可选字段）与 `project_plans` 子表 DDL——本地可改 + 测试，**不写迁移、不部署**。
2. **Edge/DB 部署窗口**：需 owner 在场。
3. **要登录云端的真机复验**：Cloudflare Pages 构建日志（`dash.cloudflare.com`）、线上产物核验、PNG/PDF 成图、送出评审链接生成云端快照（需登录 + PGlite 54329）。

其余挂账（不阻塞主线，按需处理）：
- `check:changelog` 三段历史条目红（`origin/main` 同样红，需人 review）；`check:config` 缺 7 项生产密钥（部署前检查）；`smoke:cloud` / `check:public-model` 本地不可达。
- 3002 console 恒含若干 `.spz`/`.glb` 404（本机缺点云样本）——是否补样本或把资产 404 排除出「console 0 error」口径，**需人拍板**。
- 是否把新增套件加入 `scripts/release-gate.mjs` 的 `CORE_TESTS`（治理改动，需 review）。
- 远端 3 个 Dependabot 提示（2 high / 1 moderate）——改根依赖按 §八需 review。
- 前端 lint warnings 2334 → 2368 的增量来源未定位。
- **后端 `tests/agent-corpus-cases.test.ts` / `tests/agent-corpus-venue-layouts.test.ts` 两条红是「本地有、仓库无」**：`deliverables/幕景中国研究资料包_2026-11-18/04_场地档案与演练/` 下 30 份场地档案 + 5 份 layouts 来源全部存在但**未被 git 跟踪**（`git ls-files` 逐个 exit 1）。两条测试钉的是「仓库为真」，故本地红、干净克隆绿。**不要为了消除本地红去改 pin**；要真绿就得把资料包入库（属大件资产提交，需人拍板）。
- **112 处 skip 里只有 ~62 处是 plain skip、48 处是 `skipIf(!localRestoreAvailable())`**：后者是产品闸门（本机备份恢复暂停）不是夹具债；主要 plain skip 集中在 `creative-studio`(42) 与 `agent-panel`(38) 两个壳体套件，要恢复需先有室内壳体夹具（与 S3 绑定）。

---

## 七、给接手 agent 的第一句话

> 先读 `HANDOFF.md` 与 `docs/plans/2026-12-02-decouple-final-goal.md`，再读本文件。
> **F4-1 / F4-2 / 一条 P0 守卫已完成（`469c43de` / `d93eeee5` / `1f4a230d`）**，别重做。
> 能立刻开工、不用等人拍板的顺序建议：
> 1. ~~F2 本机侧车护栏补齐~~ **2026-12-05 已核实不必再做**：`backup-sidecar-collect.ts` 四条语义齐（5 例）、`local-project-backup.ts` 的 `checkedSidecarRecord(s)` 已在信封层校验 projectId/kind、`variant-save-as.ts` 三态回落均只读待核。别重造。
> 2. ~~S5「E 两类二分不得回流」源码级守卫~~ **2026-12-05 已落**：`frontend/lib/no-indoor-engine.test.ts`（5 例，含红证）。载荷级（外发剥 ref）早已有测试。S5 只剩真机复验。
> 3. ~~S1 死引擎逐符号退役~~ **2026-12-05 已实测判死 0**：`sc-scene-viewport` 0、`drawWallMode` 0；C 剩 41 处全是活代码（墙吸附偏好 + 门洞/挂墙几何），随 S2/S3 退役，**不可提前删**。
> 4. ~~F4-2c 云端发号草稿~~ **2026-12-05 契约草稿已落**：`docs/contracts/2026-12-05-project-plans-rpc-draft.md`（RPC 表面 / 错误码映射 / 与本机 store 语义对齐表 / 回环测试计划 / 五个待拍板问题）。**下一步要先等人 review 这份契约**，再写 `site-plan-remote-store.ts` 与 fake RPC 回环；没人 review 前不要自己拍 RPC 名字和错误码。
> 5. 真到这里就剩**需要人**的三件事（§六）。别再自造纯层补桩批次，护栏已饱和。
> 动独占文件前先登记、先补测试；每批按第四节流程走完闸再提交推送。谁把 F2 的"读点清零"当成独立批次来做，会白做——那些读点读的是 `RoomLayout`，和 S3 是同一件事。
