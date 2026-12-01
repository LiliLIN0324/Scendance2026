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

## 六、产品口径待拍板

- 地面退役地图 §十一 三处：venue 卫星贴地能力去留；老方案 `ground.image` 只读保留还是随清理清掉；自动补图取消后新场地取底图走哪条路径。依据 `2026-11-25-ground-mirror-retirement-map.md`。
- B2 新建即时归属口径（见 #74）：后端即时发号 vs 本机草稿后换绑，定稿后再做云端建项走查。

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
- 本机未起模拟 auth 后端：`127.0.0.1:54329/auth/v1/token` REFUSED 为环境基线。
