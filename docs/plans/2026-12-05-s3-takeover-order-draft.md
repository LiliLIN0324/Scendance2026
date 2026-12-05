# S3 接管顺序草稿（2026-12-05）

> 状态：**方案草稿，待拍板**。不动代码，只把「怎么切」摆清楚。
> 事实基础：`docs/evidence/decouple-2026-12-05/acceptance-matrix.md`（`RoomLayout` 854 命中 / 839 行 / 173 文件，2026-12-05 首刀后）。

## 1. 三条硬约束（已拍板，不要绕）

1. **禁止新增 layout ↔ plan 互转层**（`lib/layout-plan-mirror.ts` 的冻结口径）：不能靠「先双写、后切读」推进，双写就是镜像。
2. **几何基线禁改**（`three/scan-placement.ts`、`three/furniture-builders.ts`）：这两处承载米制尺度与贴地/朝向真值。
3. **不能丢用户数据、不能覆盖旧整包**：旧包只读兼容 + 显式另存才迁入。

## 2. 三条可选路径

### 路径 A：只读展示文件先行（低风险，减文件不减正源）

- 做法：把「只用来画/导出/预览」的文件，从 `layout: RoomLayout` 换成它真正读的那几个字段的窄类型。
- 减多少：待逐个核实，估计 10–20 个文件能落到 ≤3 行改动。
- 代价：改动小、风险低；但不触碰编辑态，A 条件（状态正源单一）不推进。
- 适合：先让围栏的基线开始下降，证明机制可用。

### 路径 B：纯函数层窄接口（推荐主线，可规模化）

- 做法：在 `lib/` 定义一个**只读视图类型**（例如 `PlacementReadView = { width; height; floors/items/zones …}`，名字待定），放在已有的 plan 侧模块里（如 `lib/site-plan-*` 家族），**不新建并行 wire schema**——它是本地读视图，不是传输契约。
- 纯函数把参数从 `RoomLayout` 换成这个视图：`RoomLayout` 结构上天然满足它，调用方不用改；函数文件从此不 import `RoomLayout`，基线下降。
- 后续收口：等 plan 侧有同构字段，把该视图的提供方从 layout 换成 plan **一次换源**（不是双写，是换人喂数据）。
- 能推多少：头部 16 个文件里的纯函数部分（`layout-review.ts` 26、`render.ts` 22、`scene-delivery.ts` 14、`hit-test-2d`/`plan-order`/`walk-collision` 这类几何助手各 1–2）都属这一类，估计 60–80 个文件可达。
- 代价：要逐个定义视图字段（漏字段会编译报错，不会静默）；视图类型本身要写单元测试钉住字段集。

### 路径 C：编辑壳头部面板（最后做，必须等 plan 接管摆放态）

- `creative-studio.tsx`(29)、`agent-panel.tsx`(23)、`room-organizer.tsx`(24)、`use-layout-persistence.ts`(26)、`local-project-backup.ts`(21)、`schema.ts`(19)：这些要么是壳本体，要么是持久化入口。
- 这些文件只能在「plan 已能承载摆放态」之后切；提前切会造出第二份源数据。
- `schema.ts` 的 19 处是旧快照持久化校验——属旧包只读兼容路径，**随旧包兼容一起保留到最后**。

## 3. 建议顺序

1. **先走 A 的 3–5 个文件**：验证「换窄类型不改行为」这条路在仓库里跑得通（含 tsc + 全量）。
2. **再立路径 B 的视图类型 + 一批 6–10 个纯函数文件**：这是主力，每批基线下降 6–10。
3. **C 不启动**，直到 plan 摆放态接管有明确决定（那是 S3 的最后一刀，需要人拍板顺序与验收方式）。

## 4. 每批固定验收

- 前端 `npx tsc --noEmit` 0（类型是这轮唯一的安全网，必须每次 0）；
- `npx vitest run lib/layout-type-ratchet.test.ts` 绿（基线只降不升）；
- 改动文件的既有定向套件绿（纯函数大多已有 `.test.ts`）；
- 每批结束把基线文件数写进 `docs/plans/2026-12-02-decouple-final-goal.md` 新批次（例：173 → 167）。

## 5. 待拍板 → **已拍板（2026-12-05，用户「都定 你推荐」，全部采纳推荐）**

1. **视图类型的名字与归属**：采纳「独立读视图模块」——`frontend/lib/layout-frame-view.ts` 家族（`LayoutFrameView` / `LayoutSizeView`，逐个按需加），不硬套 `Pick<SitePlanData, …>`。理由：plan 侧此刻还没有同名字段（`floors` 之类），硬套会造出空壳类型；等 plan 接管后视图只是换提供方，不改签名。
2. **是否接受「先改签名、后换提供方」两步走**：**接受**。中间态是 layout 喂数据，不引入镜像、不双写，符合 `layout-plan-mirror.ts` 的冻结口径。
3. **`schema.ts` 旧包校验**：**列为围栏例外**，落到 `lib/layout-type-ratchet.test.ts` 的 `EXEMPT_OLD_PACKAGE_READERS`（`schema.ts` / `hooks/use-layout-persistence.ts` / `lib/local-project-backup.ts` / `panels/local-project-backup-panel.tsx`）；有反向断言钉住「例外文件没有被顺手清掉」。

> 执行口径：每批 4–6 个文件，改签名 + 收紧基线 + 双 tsc + 定向套件；撞到 `types.ts` 的并行改动先停手。
