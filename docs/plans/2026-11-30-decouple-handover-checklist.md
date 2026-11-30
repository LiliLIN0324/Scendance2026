# 去室内化解耦 · 剩余工作交接清单（2026-11-30）

> 基线 HEAD `03104b94`，与 `origin/main` 同步。本清单把本地已收口项、闸门项、前端接线项、素材项分开，便于评审/开发接手。技术现状与行号依据见 [契约评审档](../contracts/2026-11-30-plan-contract-review-and-cloud-table.md)、[素材规格清单](2026-11-30-outdoor-panorama-asset-spec.md)、台账 `docs/evidence/decouple-2026-11-26/residual-ledger-2026-11-28.md`。
>
> 状态注记（2026-11-30）：R3/R4 契约护栏、6.3 终态归类、6.4 开放闸、6.5 brief fail-closed、6.6 归类夹具已本地落码并回环测试通过，待 Edge 线上发布前复核；§二表内现状列已标注现役，落码前旧文字见契约评审档各「现状（实测）」段快照。
>
> 硬闸门：不写 DB 迁移、不部署 Edge、不改 shared zod / 根依赖 / CI；独占五文件先 HANDOFF 登记 + 成套测试；几何基线两文件禁改；不丢用户数据、不覆盖旧整包；新媒体走 Flowith 画布，本地不生图/视频/音频。

## 一、本地已收口（不用再动）

- 阶段 1 地基：版本视图纯层 `plan-version-view.ts`（9 例）+ `planVersion` 只读透出进上下文。
- pay token 套件补内存 Storage 基座；主线纯层定向 162 例全绿（sidecar-records 29 / local-project-backup 107 / backup-sidecar-collect 5 / plan-version-view 9 / site-plan-store 5 / plan-eval-placement-bridge 7）。
- R1–R6 现状评审 + 云表需求档；户外全景素材规格清单。
- 真机 3002 走查：JS 异常 0；console error 仅本机未起 auth 后端的 REFUSED（环境基线）。

## 二、闸门类（人工 review / 线上改动，本机不落地）

| # | 事项 | 当前现状 | 负责方 | 前置 | 依据 |
| --- | --- | --- | --- | --- | --- |
| R1 | 旧 `Scene.objects` 无 facility 业务槽 | 旧线仅几何槽；业务事实在 `planFacilitySchema` | 契约 review | 定旧线是否只读 legacy、不回填槽位 | 契约档 R1 |
| R2 | 分区写侧形状 | 读侧 polygon + 旧矩形兼容在位；写侧产出策略未定 | 契约 review / Edge | 矩形↔polygon 映射口径 | 契约档 R2 |
| R3 | `/outdoor-plans` 入参窄校验 | Edge 入参已本地收窄 `sitePlanDataSchema`；DB 仍仅 object 检查（DB 闸门未改） | Edge 函数契约 | 入参收窄到 data 还是完整 snapshot 信封 | 契约档 R3 |
| R4 | 归档 manifest outdoor 护栏 | 写入槽 `sitePlanDataSchema.nullable()`；public 读取槽 `unknown().nullable()` 回落旧包；已本地分层护栏 | Edge / 契约 | 是否套 `sitePlanSnapshotSchema` | 契约档 R4 |
| R5 | plan 子表与 `projects.scene` 一致性 | 两表分持一套 revision，无同事务约束 | DB 迁移 + Edge | 独立子表 + 外键 还是 并表加列；旧行只读兼容 | 契约档 §四 |
| R6 | generation / reconstruction worker plan 校验 | 两 worker 无独立 plan zod | Edge / worker | 复用 `sitePlanDataSchema` 还是独立子集；fail-closed | 契约档 R6 |
| R7 | 已落未发布 schema 复核 | `sceneZoneSchema` polygon、D6-1 三可选字段在位 | Edge 发布前复核 | 线上旧数据不带新字段能否照常解析 | 契约档 §三 |
| R8 | 提供者兜底策略 | 已拍板产品 opt-in 锁单槽、不回落旧通道；openai-next 并存优先级已被测试钉住 | 线上复核 | 无 | 台账 F10/F11/F15 |

## 三、前端接线类（前置未齐，不能硬删硬接）

| # | 事项 | 现状 | 解锁前置 |
| --- | --- | --- | --- |
| F1 | 旧布局仓三链退役（store / state / reducer / mirror） | 21 个生产文件仍消费旧链；硬删会崩工作台 | plan 正源接管摆放态后，按 adapter → store → reducer 顺序退役（台账 #113 S4-C） |
| F2 | 侧车正源接管台账 | 侧车记录解析/回落原语就位，正源接线未接 | 云端子资源表 + IDB 信封族迁移原语 |
| F3 | IDB 来源/表单族懒迁移接线 | `ensureSourceScopeMigrated` 生产调用点 0，仅单测引用 | 几何指纹与资料归属键解耦、身份域分桶 |
| F4 | 备份 planSnapshot 三件套接线 | 信封可选槽与校验就位；现有调用点拿不到 planId/revision/updatedAt | 版本化 plan store 进上下文 + 云表 |
| F5 | 选中桥接（legacy SelectionProvider ↔ facility uuid） | bound plan 态双条件不可达，不造常驻映射层 | 侧车正源与三链退役后再议 |
| F6 | 窗台/窗高字段移除（`windowSillM`/`windowHeightM`） | 字段仍被画布草稿 UI、footprint builder/geometry、actions 校验消费 | 先确认户外物料库窗模板是否退役；旧包只读解析保留字段 |
| F7 | agent-panel 47 skip | E 簇缺 plan/layout/venueIO/相位壳桩；B 簇断言滞后于现役文案；C/D 随上游与会话仓前置 | 成套补壳桩 / 按现役行为重写断言 / 上游前置到位 |

## 四、素材类（Flowith 画布 + 真采集，本地不生图）

| # | 事项 | 规格 | 备注 |
| --- | --- | --- | --- |
| M1 | 3 张户外全景预览图（路线甲） | ✅ 已生成落盘：21:9 · 3136×1344 · JPEG（平台无 2:1/4096 档，降级占位）；三条 prompt/禁区/复核结论见素材清单 §3.4 | 仅卡片观感，不进点云拾取；接天空盒前需重投影，不得直接贴背景 |
| M2 | 3D 点云本体（路线乙） | `.spz` 优先 / `.ply` 兜底，upAxis Z，米制；真采集 + 重建 | 文生不产可用点云；视频通道优先；自留尺度/位姿/许可元数据 |
| M3 | 落盘登记 | 预览图已本地留档（gitignore 目录，元数据入文档）；`manifest.json` 与 `shipped-assets.ts` 槽位**待 M2 出 spz 本体后回填** | 槽位仅 glb/spz，对账测试要求本体在位且字节一致；纯观感 jpg 不进货架；旧三件不就地覆盖 |

## 五、解锁顺序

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

## 六、环境基线红（非本片缺陷，本地不修）

- `gin_trgm_ops` 扩展缺失导致 PGlite 迁移引导级联（`database()` 返回 undefined）。
- pay-subscription 夹具 DB 冷启动超时；config / hunyuan 并行墙钟 flake；share deflate bomb 墙钟；app/page 冷起动超时——串行单跑复绿。
- 本机未起模拟 auth 后端：`127.0.0.1:54329/auth/v1/token` REFUSED 为环境基线。
