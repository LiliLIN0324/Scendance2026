# 设计方法库落地台账

- 对象：幕景设计方法库 12 个方法（M01–M12）
- 截至：2026-12-05
- 口径：只有本轮实际运行过、有测试/构建/浏览器证据的，才记为“已验证”；未接入的检查写“未检查”，不按通过处理。方法正文不授予写、删、上传、支付权限。
- 关联设计：`docs/research/2026-12-05-open-ai-canvas技能体系与幕景能力拆分.md` §4
- 飞书文档（任务实施方案与验收台账）：https://ncnnomwj08p8.feishu.cn/docx/Oxh2d12cSoQkpCxm6pGcRCVcnec

## 一、总体状态

| 项 | 状态 | 说明 |
|---|---|---|
| 12 个方法入库 | 已验证 | 正文、适用/不适用、必填输入、步骤、产物、验收、来源、版本齐全 |
| 按请求选择方法 | 已验证 | 纯规则选择；每轮最多 3 个正文，其余排队；可用 `load_method` 按需取全文 |
| 版本锁定 | 已验证 | 本轮开始锁版本，中途升级不混用，不重写历史 |
| 4 个试点可走通 | 已验证（代码与测试） | M01 需求成稿、M04 空间推演、M05 风格基准、M10 方案质检 |
| 8 个扩展方法 | 部分可用 | 已能判断、进简报、按需加载；不等于各自专用执行器全部完成，边界见下表 |
| 浏览器复核 | **未完成** | 修复后浏览器 MCP 打开/快照连续超时；修复前有真实浏览器实测，修复后有 jsdom 回归 |
| M12 交付身份 | 已验证（复用现有交付包） | `scene-delivery-panel` 只允许确认版打包；`buildDeliveryPackage` 比对当前内容指纹与确认版指纹，错身份在渲染前拒绝 |

结论：方法层已经能在聊天/工作流里“选方法、锁版本、按需读正文、按方法做只读质检、局部改版和交付身份校验”；浏览器最终复核仍是唯一未关闭的验证项。8 个扩展方法已能判断和进简报，专用执行器仍按现有能力边界工作。

## 二、12 个方法逐项状态

| 方法 | 层级 | 当前可做到 | 未做到 / 边界 | 本轮证据 |
|---|---|---|---|---|
| M01 需求成稿 | 试点 | 从“想办什么”提取事件、人数、风格、排除项和未知项；缺人数/尺寸进待确认 | 没有把未知数字自动补成事实；不替代用户确认 | `tests/design-methods.test.ts` 试点列表、全量设计请求命中 M01、`factGaps` 断言 |
| M02 场地证据 | 扩展 | 场地请求缺米制依据时命中；区分已知边界与未知尺寸 | 不产生测量值；不能从相对尺度宣布米制准确 | 同文件“信息不足的场地请求先补证据”用例 |
| M03 活动编排 | 扩展 | 有排除项/分区需求时命中；复用现有活动分区与配方规划 | 没有独立编排器；现场条件相关分区仍依赖现有配方能力 | 全量设计用例中 M01/M03/M04 组合命中 |
| M04 空间推演 | 试点 | 复用现有配方布局、碰撞与几何检查；失败可指出返修方法 | 未新增几何算法；容量/消防等专业结论不在本方法内自动给出 | `tests/agent-design-methods.test.ts` 碰撞后 `retry === 'M04'`；配方布局复用 |
| M05 风格基准 | 试点 | 风格/配色/氛围请求命中；可加载风格规则并排队补充 | 没有新的风格板渲染器；品牌事实缺失时只标未检查 | `tests/design-methods.test.ts` 的 M05 选择与正文断言 |
| M06 物料取舍 | 扩展 | 物料替代/库存/报价请求命中；未知库存与价格进待确认 | 没有真实库存/报价数据源；不编造资产 ID、价格、库存 | 同文件“没有这种座椅”命中 M06 用例 |
| M07 局部改版 | 扩展 | “只…”收窄作用区时命中；配方局部改版路径有作用域闸，越界拒绝并保留原方案 | 闸只覆盖已接入的配方局部改版路径；其它编辑路径仍依赖既有合并逻辑 | `checkEditScope` 接入 hook；单测通过；越界分支未做 jsdom 端到端 |
| M08 机位叙事 | 扩展 | 机位/四张图/图册请求命中；复用现有图册与相机路径 | 未新增渲染器；拍不到的重点仍应报告缺少能力 | “给客户四张图”命中 M08 用例 |
| M09 视觉转译 | 扩展 | 氛围图/参考图请求命中；先定视觉意图与服务适配，布局和品牌不被改写 | 不直接调用生图；无付费生成调用，也没有把生成图当尺寸依据 | `tests/design-methods.test.ts` 新增 M09 命中与 M05 排队断言 |
| M10 方案质检 | 试点 | 只读质检：不调模型、不改画布；列已检查/未检查/需返修；容量按真实人数给上限 | 消防疏散、标识导向、无障碍未接入核验规则，固定写“未检查” | `design-method-run.test.ts` 20 项；hook 只读回归；修复前真实浏览器实测 |
| M11 客户提案 | 扩展 | 提案请求命中；整理客户可选说明，事实不被文案改写 | 未新增 PPT/导出器；缺图缺件不能靠文案掩盖 | “整理成客户能选的方案说明”命中 M11 用例 |
| M12 执行交接 | 扩展 | 交付请求命中；复用现有确认版与交付包：只打确认版，打包前比对内容指纹 | 不新建第二套 ZIP 或报价；草案、缺件、未送达分别报告 | `delivery-package.test.ts` 18 项通过，F10 拒绝错身份且渲染次数为 0；`scene-delivery-panel` 只对 confirmed 状态开放打包 |

## 三、本轮关键修复

1. **M10 不再把未检查冒充通过**：消防/疏散、标识/导向、无障碍固定列入未检查；容量检查改用本轮 brief 的真实人数，面积不足时给“面积可能不够，容量待核实”，不编造可容纳人数。
2. **质检状态不再误报 ready**：有未检查项时状态为 `confirm`；有硬冲突为 `blocked`；全部检查通过才是 `ready`。
3. **“检查并顺手改”不被只读路径截断**：新增 `wantsPlanMutation`，先摘除“不要改图/别动舞台”等否定句，再判断是否仍有改动动词；纯质检走只读，检查+新增/调整继续走修改路径。
4. **M07 越界拒绝**：局部配方改版生成后，用 `checkEditScope` 比对前后方案；越界时不应用，保留原方案并说明原因。

## 四、验证证据

### 已通过

| 命令 | 结果 |
|---|---|
| `npx vitest run tests/design-methods.test.ts tests/agent-tool-packs.test.ts tests/agent-design-methods.test.ts` | 3 文件 / 41 通过 |
| `npx vitest run frontend/components/room-organizer/lib/design-method-run.test.ts frontend/components/room-organizer/lib/delivery-package.test.ts frontend/components/room-organizer/hooks/use-outdoor-agent-workflow.react.test.tsx` | 3 文件 / 201 通过，2 跳过 |
| `npm run typecheck` | 退出 0，无输出 |
| `npm --prefix frontend exec tsc --noEmit`（`NODE_OPTIONS=--max-old-space-size=4096`） | 本批文件无报错；全量命令退出 1，仅 2 个并行会话新增测试文件报 4 处类型错误：`use-outdoor-agent-workflow.market-compare.react.test.tsx`、`event-recipes/layout-perf.test.ts` |
| `npm --prefix frontend run build` | 上一轮在同类改动前通过：Compiled successfully in 15.8s；19 个静态页；oneplan 扫描 3488 个产物、违规 0；postbuild 剥除内部学习目录成功。当前全量构建被上述 2 个外部测试文件的类型错误阻断，未重跑成功 |
| `npm run check:edge` | 5 个 Edge 函数检查通过，无报错 |
| `npm --prefix frontend run lint` / 构建内 ESLint | 仅 `import/order` 警告，无 error |

### 浏览器

- 修复前：在真实内置浏览器打开工作台和已保存项目，发送“帮我质检这版方案，按 M10 检查动线、容量、消防和标识，不要改图”，实际暴露出两个缺陷：未检查项没有如实列出、容量用了空 brief。该轮为真实浏览器证据。
- 修复后：用 jsdom 渲染真实 hook，验证只读质检不调模型、不改画布、未检查项可见；另验证“检查并顺手改”不会被截断。
- **未完成**：修复后再次打开浏览器复核时，浏览器 MCP 的 `open`/`snapshot` 连续超时，未取得最终截图或页面文本。因此不能写成“修复后已浏览器验收”。

## 五、未关闭项与风险

| 项 | 影响 | 当前处理 | 下一步 |
|---|---|---|---|
| 浏览器复核未完成 | 修复后的真实页面表现缺少最终视觉证据 | 已有修复前浏览器实测与修复后 jsdom 回归 | 浏览器服务恢复后，重跑同一 M10 请求并截图；不改代码即可复核 |
| M06 无库存/报价真值 | 物料替代只能给判断，不能给可用库存或价格 | 未知项保持未确认 | 接入真实库存/报价来源后再升级状态 |
| M09 不直接生图 | 只能定视觉意图与适配约束，不能产出效果图 | 未调用付费生成 | 用户明确授权并确认方案版本后，再接生成服务 |
| 构建/类型检查被外部并行改动阻断 | 当前全量前端构建不能作为本批可复现证据 | 本批文件无类型错误；上述 2 个文件属其它会话在途改动 | 对应会话修复后重跑 `npm --prefix frontend run build` |

## 六、刻意未做

- 未改数据库迁移、Edge Functions 契约字段、根依赖、CI/治理配置。
- 未新增 12 个角色、12 个按钮或技能市场。
- 未改渲染/导出独占区，未改两个几何基线文件。
- 未提交、未推送、未部署，未调用付费生成，未向外部发送项目数据。
- 工作区存在其它并行会话的在途改动；本台账只记录本次方法库相关文件，不回退、不代为提交其它改动。

## 七、本轮涉及文件

新增：

- `frontend/components/room-organizer/lib/design-method-run.ts`
- `frontend/components/room-organizer/lib/design-method-run.test.ts`
- `tests/agent-design-methods.test.ts`

修改：

- `frontend/components/room-organizer/hooks/use-outdoor-agent-workflow.ts`
- `frontend/components/room-organizer/hooks/use-outdoor-agent-workflow.react.test.tsx`
- `tests/design-methods.test.ts`

复用（已在 HEAD）：

- `supabase/functions/_shared/design-methods.ts`（12 方法、选择、版本锁、简报、`load_method` 权限边界）
- `supabase/functions/_shared/agent-runner.ts` 的方法接线
