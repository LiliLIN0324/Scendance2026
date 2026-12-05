# 参数化场地排布闭环：跨 AI 实施计划

日期：2026-12-05。状态：计划已成稿，C0–C7 未实施；可交接，不代表已完成产品验收。用户明确本轮不做 MCP。本次只编制计划及维护文档入口，不修改产品代码、不提交、不推送、不部署。

目标：让幕景已有的活动配方、智能分区、停车排布与候选比较，连成「说清需求 → 调整参数 → 看到真实布局与差额 → 采用 → 保存重开 → 继续修改」的一条可靠流程。不是重写引擎，也不是再做独立市集 Demo。

## 1. 接手须知与范围

### 1.1 工作区和证据边界

- 仓库：`C:/Users/13266/.dsh/bot/workspace/Scendance2026`；编制时分支 `main`，HEAD `a0ae6263`。
- 依据：本地源码、前一轮定向测试，以及 TestFit 官方 [Site Planning AI](https://www.testfit.io/product/site-planning-ai) 的参数联动思路。不是对 TestFit 算法或合规能力的独立验证。
- 前一轮本地定向测试：8 个文件，126 项，125 通过、1 失败；失败单跑复现。此次编制计划未重新跑产品测试，不能将这个数字当接手时基线。
- 浏览器、真实云保存、线上版本与现场安全：本次均未验。文档中「已有」表示源码已接线，不等于各环境已验收。
- 编制时已有其他工作：`docs/INDEX.md`、`use-outdoor-agent-workflow.ts`、`supabase/functions/_shared/agent-runner.ts` 被修改；另有设计方法相关未跟踪文件。它们不属于本计划产物，不得覆盖、删除或一并提交。接手时以新的 `git status` 为准。
- 文件定位的行号来自编制时源码；代码可能继续变化，实施前须按函数名复核。

### 1.2 必须先读

1. [根项目规范](../../agents.md)、[前端规范](../../frontend/AGENTS.md)、[前端说明](../../frontend/README.md)。历史说明与当前源码矛盾时，先核实，不把旧状态当现状。
2. [文档唯一入口](../README.md)、[设计规范](../05-设计规范.md)、[文案删改约束](2026-11-20-editor-copy-cut-review.md)。
3. [活动分区配方主计划](2026-12-05-event-zone-recipes-plan.md)及其实施台账。本计划是后续闭环补强，不重开 R0–R8，不改写它的历史验收。
4. [分区配方保存与道路角色契约审阅稿](2026-12-05-event-recipes-contract-review.md)。该稿抬头仍写待 review，但本地共享 schema 已有 recipe 和 purpose 字段；不能据此推断远程服务也已接受。
5. [设计方法与动态演示研究](../research/2026-12-05-open-ai-canvas技能体系与幕景能力拆分.md)。本计划只负责排布、参数、候选与校验，不负责方法包、世界引擎、关键帧或同机位导出。

### 1.3 本轮必须交付

- 人数、摊位数、席位数、分区目标与空间参数能够从输入到引擎保持同一含义。
- 改参数自动更新候选和指标，正式方案仍按一次明确应用落盘；拖边界保持原有松手一次提交。
- 配方预览、结果卡、正式实体统计一致，放不下时显示真实差额与原因。
- 候选不覆盖新手改；单件锁、图层锁、任务切换、取消、撤销均受保护。
- 停车车位、车道、入口连接作为同一笔变更保存、重开和撤销。
- 道路检查从「碰到一条路」提升为有依据入口到目标分区的几何可达检查。
- 复用现有婚礼比较流程，为市集增加两种有真实取舍、可复算的候选。
- 浏览器黄金路径、异常路径和保存读回都有证据。

### 1.4 明确不做

MCP；新聊天系统；另一个排布引擎；全活动全局最优求解；预算与库存预测；无限候选；模拟消防审批；车辆转弯包络、坡度/承载认证；真实计费生成；新数据库表或迁移；室内编辑器重构；渲染/导出改造；自动发布。

本计划不授权数据库、共享契约、根依赖、CI、权限或独占文件变更。碰到这些边界，先列精确字段/文件/影响，请用户 review；其他不依赖该审批的任务可以继续，不用占位实现冒充完成。

## 2. 已有能力与确认缺口

下列路径均相对仓库根。表中为源码事实；风险尚未浏览器复现的另行标明。

| 证据位置 | 当前事实 | 本轮处理 |
| --- | --- | --- |
| `frontend/components/room-organizer/lib/event-recipes/event-layout.ts:151`，`bindingsFor` | 支持 activity.params.exhibitors → 摊位 count、seats → 坐席 count | 保留；补入口映射、作用域和多分区总量分配 |
| `frontend/components/room-organizer/lib/outdoor-recipe-planning.ts:14`，`recipeLayoutInput` | 首版配方入口只把 brief.guests 传入 activity.params | C2 打通已确认 items 与数量需求，不能只在引擎单测里传 count |
| `frontend/components/room-organizer/lib/outdoor-agent-contract.ts:22`、`:175`、`:240` | brief 已有带数量的 items；有增减量处理及整区物料清单替换规则 | 复用证据与数量校验，不把完整配方数量误当逐件物料清单 |
| `frontend/components/room-organizer/components/smart-zone-controls.tsx:63`、`recipe-zone-controls.tsx:89` | 普通参数先存 draft，点按钮才应用；配方只显示自身声明参数 | C3 自动算预览，保持一次应用；C2 补受支持参数 |
| `frontend/components/room-organizer/lib/event-recipes/layout/fill.ts:906`、`smart-zone-layout.ts:236` | fill 有完整报告，智能分区返回结果压缩成 limited 等 stats | C3 透传完整报告，统一单位、版本和展示 |
| `frontend/components/room-organizer/components/outdoor-plan-canvas.tsx:3270`、`:5696` | 分区边界变化会重排；工作流写入进入现有画布历史 | 复用，不加第二份正式 scene store |
| `frontend/components/room-organizer/components/outdoor-plan-canvas.tsx:9039`、`:9071` | 停车提交只写车辆点位，aisles/driveway 仅在预览存在 | C4 原子写入道路与车辆，并检查路线图层写权限 |
| `frontend/components/room-organizer/hooks/use-outdoor-agent-workflow.ts:4057` | 婚礼 A/B 已接入；生成读 designInput 的原方案，比较基线却读开卡时当前方案 | C1 统一基线，补复现。当前属于源码风险，不声称已实测数据丢失 |
| 同文件 `:4196`，`tryLocalAdjust` | 快捷移动入口检查设施层锁；单件锁须沿执行器/桥接/校验器继续核实 | C1 用端到端回归确认，不能只看到 hook 没检查就断言全链路失守 |
| `frontend/components/room-organizer/lib/event-recipes/event-layout.ts:159` | connected 目前是区界与道路缓冲带相交判断 | C5 增加网络及目标接口检查，不拿相交当已通行 |
| `supabase/functions/_shared/site-plan.ts:254`、`:352` | PlanRoute 有 purpose/carrier/widthM/节点引用；车辆 routeIds 表示运行路线，没有停车组所有权字段 | C4 首次落盘可用现有字段；不可滥用 routeIds/notes 做生成组归属 |

## 3. 产品行为：这次具体变成什么

### 3.1 黄金路径

1. 用户在有真实米制边界的场地提出「市集，40 个摊位，不新增铺装」。入口把摊位目标与人数分开，生成真实物料与缺口；不编造人数。
2. 用户选中摊位区，修改排距或中央通道。候选自动重算，画布显示候选、卡片显示同一候选的实际摊位数与差额。
3. 若只能放下 34 个，显示「摊位 34/40」和具体受限原因；40 不会变成 34 来刷完成，也不压缩通道或挪动锁定物件。
4. 用户采用时，布局、配方参数、管理槽位与相关道路一次性写入；一次撤销恢复全部。取消只撤掉预览。
5. 手拖某摊位或删除某个组件，再次重排时保留接管与排除；保存重开仍有效。
6. 用户比较「数量优先／通道优先」，看到相同需求和同一场地下的真实差异，选择后继续编辑，不导入第二份场景。
7. 停车区同样先预览，应用后车道和入口连接不会消失；刷新和撤销结果一致。

### 3.2 预览与应用规则

- 数值输入先保留可编辑字符串，空白、负号和小数输入中间态不落盘、不被强行改成 0。合法值停止输入 200 ms 后启动有界计算；200 ms 为本计划交互目标，不是当前实测。
- 只显示最新一次计算结果。参数再次变化、选区/任务/账号/场地变化或取消后，旧异步结果不得回写。
- 面板改参：自动预览，沿用已有应用按钮；不新增多键审批卡。没有变化时不生成一条历史。
- 区界拖动：复用既有拖拽候选，松手一次提交；不在每一帧保存，不擅自改成另一套审批操作。
- Agent 操作：继续遵循现有监督档，不借本次工作全局改成强制确认或自动应用；采用候选的按钮本身就是该次选择，不能重复审批。
- 预览不能同步云端、污染正式清单或被当成已保存。切换上下文时撤销预览，保留已应用方案。
- 同一份候选上的数字、画布、错误和采用按钮必须对应同一个计算版本。输入无效或新版本仍在计算时，不得采用旧参数的候选；计算中只在该位置显示状态，不显示虚构百分比。
- 完整报告仍由计算器产生；组件负责显示，不在 UI 再算一套容量。

### 3.3 指标与状态口径

| 指标 | 真源和限制 |
| --- | --- |
| 摊位数量 | 完整摊位组合单元数；不能用设施件数代替，也不能一顶棚一张桌各算一摊 |
| 席位 | 实际有效座椅/组合席位；观礼与宴席分开，不能相加当全场容量 |
| 人数 | 用户确认目标与净面积设计估算分列；总到场与同时在场不混用 |
| 设施件数 | 正式 facilities 实体数，不含 managed 基线副本 |
| 面积 | 分区、可用净面积、铺装面积分列，不拿一个矩形面积替代全部 |
| 道路 | 宽度、长度、几何连通、交叉分开；没有入口依据不能写已接入 |
| 完成 | 必需组件/目标/几何满足情况决定；有缺口则部分完成；已填充不等于现场已核对 |
| 手工修改后 | 从当前实际实体重算可算指标；无法重算的旧报告标失效，不能继续显示生成时的完成回执 |

文案只在未满足目标、缺件、计算、失败、未保存或待核对时出现。没有条件时该位置不渲染。应用入口不旁挂重复说明，不新增常驻免责声明；浅暗色、窄屏按既有设计规范。

## 4. 数据和算法边界

### 4.1 数量需求：先分语义，再传参数

- `guests` 只表示已有 brief 语义中的人数；`exhibitors` 只映射明确的摊位单元目标；`seats` 只映射明确的座席目标。40 位摊主不自动等于 40 个摊位，40 张桌子不自动等于 40 席。
- 优先读取已经过 evidence/数量校验的 `brief.items`；本地明确指令解析必须进入同样校验流程。模型提取不新增平行事实库，不把未经核对的 rawText 数字覆盖已确认事实。
- 数量优先级：本轮明确修改 > 当前分区已应用参数 > 既有已确认需求 > 配方缺省。当前轮增减先经现有增量规则折算，适配器不能二次相加。
- 「未指定」「明确数量」「按面积排满」「排除该用途」必须区分。现有配方 count=0 代表按面积排满，不能把「不要摊位」映射成 count=0。取消/清空走现有排除或删除审批路径。
- 同用途多区：具名目标直接归该区；全场目标按未指定区可用面积确定性分配，先扣明确分区目标，再以稳定分区顺序处理余数，合计不得重复。明确分区之和大于全场目标时请求一次澄清，不静默改需求。
- 目标为空不补默认客人数；无法定位「多加十个」的对象时澄清，不把一条指令同时套到所有分区。
- 需求要参与面积预算，而不只是最后 fill 截断数量。使用真实组合包络和通道参数估算需求面积；空间不足保留目标并报告差额，不能增大红线。
- 应用后的分区参数落现有 `zone.recipe.params`，与 managed/excludedSlots 同步保存。该字段只接受有界数值，不能塞配置对象、来源文本或任意嵌套结构；来源继续走既有事实证据。不要把数字长期藏在聊天文案、notes 或新的 localStorage 键里。
- `withRecipeZoneRules` 当前序列化 binding.params 与 frontDeg，不会自动保存 config 的 gap/aisle：新增空间参数必须在 rule、binding.params 与 fill 之间显式映射，并做读回断言，不能只让当前控件看起来有效。
- `OutdoorBrief` 为前端类型，其 facts 来自共享 `outdoor-agent-response-contract`。本轮优先适配现有 items；若确需新增共享事实字段，列入 review 闸，不擅改 schema/提示词/服务端。

### 4.2 空间参数：同一来源，不静默改旧配方

首批覆盖普通 seating/banquet/booths，以及配方摊位、坐席、就餐类；其他不支持的配方不伪装成已支持。

| 参数 | 计划映射 | 要求 |
| --- | --- | --- |
| count | 已有数量参数 | 明确单位；排满与排除语义分离 |
| gapM | 单元横向净距 | 用真实包络计算，不缩放模型 |
| rowGapM | 排/组间净距 | 背靠背摊位需明确指组间观众通道，不误改背面接缝 |
| aisleM | 已有中央通道 centerWidthM | 不支持中央通道的排型不假接字段；与 rowGapM 含义分开 |
| insetM | 分区内部退距 | 不与场地退线/道路宽度混成一个参数 |
| rotationDeg/frontDeg | 现有朝向适配 | 沿用米制/角度真源，不改几何基线 |

在 `ParamDef`、配方定义与 fill 求值处接同一参数，普通与配方 UI 可以不同，但相同标签不能有不同计量意义。新增可选参数未提供时必须保持既有几何；如果必须改变默认或版本含义，先提供配方版本/旧实例处理方案，不能直接升版使所有旧实例无法重排，也不能静默迁移旧实例。

### 4.3 候选基线与写入

每轮从同一时点读取：当前 plan、当前规则、作用域/任务版本、编辑身份、所用物料与已确认约束。生成、差异、报告、采用必须引用这同一基线。

- 开比较前的手改必须包含在生成基线中；不要继续以最初 designInput.plan 生成、以最新 plan 作守卫。
- 当前方案中哪些物件受本次自动管理，沿用既有配方槽位/婚礼生成归属；只替换有依据的自动管理部分。不能按名称猜所有权，也不能把当前全部生成件都当障碍导致候选永远不变。
- 手工接管、锁定、删除排除必须跨候选保留；遇不可移动的约束直接报告候选不可行。
- 基线变化时拒绝采用并允许基于当前方案重算，不把过期候选的基线改成最新来绕过守卫。
- 请求取消与递增版本守卫一起使用；无法中止的同步计算也不能使迟到结果生效。
- 一次提交包括实体与规则；重试同一采用动作不重复增件；撤销不能用旧快照覆盖后续手改。

### 4.4 停车道路持久化与生命周期

已有 `ParkingAisle` 和 `ParkingDriveway` 是中心线端点加宽度，可映射到现有 `PlanRoute`：`purpose='road'`、`kind='vehicle'`、`carrier='vehicle'`、对应 points/widthM/levelId；确有节点来源才写端点引用。不要凭空造出入口，不能把任意人行入口自动认证为车辆出入口。

必须同时解决：

1. 在当前边界、障碍、已有道路和剩余车辆/路线数量上限内验证完整候选。检查全廊道及转角占地，不只中心点或四角；放不下则不原子提交。
2. `vehicles`、`routes` 和确需更新的引用一次提交，失败保持原样，一次撤销恢复原单车、道路与引用。
3. 应用前重新核对车辆层和道路层的写权限；只验车辆层不够。
4. 停车车辆不能为记录归属而写 `routeIds`：该字段会驱动车辆行进。道路存在不意味着停放车辆开始漫游。
5. 现有共享契约没有停车生成组身份。第一阶段只保证首次生成/保存/撤销与同操作幂等；刷新后不得按位置或名称猜旧路并自动删除，也不能宣称支持停车整组重排。
6. 若要支持刷新后识别并替换同一停车组，C4 必须先提出最小可选生成归属字段及 round-trip/旧客户端影响，取得人 review 后实施。不准塞 notes、UUID 文本暗号或另存本机 RoadStore 绕过契约。
7. 人工编辑过的道路不能被自动吞掉；退出条件须明确首次生成已验和组级再次编辑是否仍受 review 阻塞。没有完成整组生命周期不得把 C4 全部标通过。

### 4.5 道路可达检查的限度

复用已有 `reachablePedestrianRoutes`、婚礼 reachability、廊道几何工具，不再造第三套图算法。检验来源可信的入口节点、相连道路网络、分区入口侧及实际净宽；同层才能连，禁止靠过宽容差连接断开的路或穿越障碍。

- 仅 `purpose='road'` 的明确道路参与本轮实体道路完成判断；旧用途未声明路线维持旧语义，分析 flow 不自动升级成建成道路。
- 前后双侧接口的分区分别检查；道路贴到分区边缘但内部被物料封住，仍不算接通。
- 车辆/后勤与人行交叉作为独立问题保留。`mixed` 仍是混合载体，不能只算步行；没有时段数据就不报已分时解决。
- 结果至少能区分已做几何检查、几何断开、依据不足；不要把缺数据当通过。
- 本轮不证明消防合规、无障碍合规、车辆转弯或承载能力。声明只在相关检查结果中出现，不增加全局提示条。

## 5. 施工卡与依赖

C0 后先做 C1；C2 完成参数语义后再接 C3。C4/C5 可在各自纯函数范围并行，画布接线串行。C6 依赖 C1、C2、C3、C5；C7 汇总所有卡。每卡先写针对性失败测试，再实现，再浏览器验证受影响交互。

### C0：冻结接手基线，核清现有失败

**改动范围**：测试夹具/对应既有测试；本计划 §9 台账。不开功能。

- 记录 HEAD、工作树已有改动、使用端口、各文件当前负责方；确认现有设计方法层不会被覆盖。
- 复跑 §7.1 的 8 文件测试，再补参数适配与 round-trip 基线。
- 现有失败位于 `hooks/use-outdoor-agent-workflow.recipes.react.test.tsx:68`：测试 `toBe(rules)`，实际代码经 `mergeRecipeRules` 创建合并对象。不要为满足引用相同而取消合并。
- 先证明未修改区规则、当前区 recipe 元数据与新增规则均被保留，再将不合适的引用断言改成契约内容断言；增加非空规则用例，禁止只把断言变宽。
- 明确 C1 所述候选旧基线与单件锁问题哪些已复现、哪些被下层拦截；未复現不得写已修。

**退出条件**：测试原始输出、具体失败归属、文件所有权和后续改动白名单已回填；不是要求替别人修整个仓库。

### C1：候选、手改、锁定与取消保护

**主要文件**：`hooks/use-outdoor-agent-workflow.ts` 的 openDesignCompare/adoptDesignCandidate/tryLocalAdjust/commitDesignChange；`lib/outdoor-local-adjust.ts`、`lib/outdoor-agent-planning.ts`；既有 design 工作流与 local-adjust 测试。仅确需时动桥接接线。

- 按 §4.3 统一最新基线、差异和采用守卫，传递真实单件锁及手动接管信息。
- 整组移动遇任何单件锁默认拒绝该次整组变更，不能部分移动后报告全组成功；图层锁、编辑身份继续生效。
- 请求结束/取消/切任务后清理旧候选；旧异步响应不能打开已关闭的比较卡。
- 检查变化后报告失效与重新计算，不保留旧完成回执。
- 补仅参数/规则变化但设施坐标相同的事务用例。`outdoor-plan-canvas.tsx:5718` 在 plan 内容相同时提前返回，可能漏掉仅 rules 改动；无变化判断必须同时比较实际保存的 plan 和 rules，应用/撤销/重做都恢复同一版。

**验收**：V08–V13、V29。开卡前手改被保留、开卡后手改导致拒绝旧候选；原有婚礼比较/应用/撤销不回退。

### C2：数量与空间参数从入口到保存贯通

**主要文件**：`lib/outdoor-agent-contract.ts`、`lib/outdoor-event-turn.ts`、`lib/outdoor-recipe-planning.ts`、`lib/outdoor-recipe-edits.ts`、`lib/event-recipes/types.ts`、`activities.ts`、`zone-recipes.ts`、`event-layout.ts`、`layout/fill.ts`，以及对应现有测试。

- 依据 §4.1 实现唯一的参数适配，不在多个入口各写一套正则；复用既有事实验证和增减处理。
- 分区级参数覆盖必须进入正确 rule/binding；现有多轮清单替换不能清掉仍需要的配方目标。
- 把数量目标传入面积预算和 fill，处理同用途多区分配与设施上限，保留差额。
- 按 §4.2 为首批配方开放确实支持的间距/通道参数，消费端必须真的使用；参数不支持时不要显示可用假控件。
- 保存/重开恢复已应用参数，不把预览参数保存。

**验收**：V01–V07、V14、V18；既有旧配方默认布局不变。新增共享字段属于 review 依赖，不自动授权。

### C3：统一自动预览与真实结果反馈

**主要文件**：`components/smart-zone-controls.tsx`、`recipe-zone-controls.tsx`、`outdoor-plan-canvas.tsx`，`lib/smart-zone-layout.ts`、`lib/outdoor-recipe-planning.ts`，既有控件/画布测试；必要时在同目录补有界计算纯函数测试。

- 复用现有 parkingDraft、智能分区预览和提案机制，不把三条路径强塞进全局新 store。
- 参数合法后自动算候选；保留一次应用和取消，不改变现有监督档逻辑。
- 将 fill 完整报告透传到预览/结果显示；若扩本地返回类型，用原 ZoneReport，不再定义同名第二套报告。
- 数量、缺件、道路检查分别呈现；正式实体手改后可重算的重算，不可算的旧项失效。
- 200 ms 去抖、最新任务结果守卫、键盘操作和输入中间态必须有测试。
- 性能先测既有同步计算，不默认上 Web Worker/新依赖。若目标不达标，先做受影响区计算与无效重复计算消除；仍不达标再提交单独的性能改造范围。

**验收**：V05–V07、V14–V17、V25。预览不新增存盘/历史，应用一次只新增一个历史项。

### C4：停车完整落盘与道路归属

**主要文件**：`lib/parking-auto-layout.ts`、`lib/parking-auto-layout.test.ts`、`components/outdoor-plan-canvas.tsx` 停车预览/提交段；可新增同目录 `lib/parking-plan-proposal.ts` 纯转换器及测试，避免继续扩大画布算法。

- 首次提交按 §4.4 把实际预览结果转换为一个 plan 候选；保存前使用共享 schema 和同一几何验证。
- 传递完整 AutoParkingResult，不能仅传 stalls；应用按钮回执来源于实际落盘数据。
- 必须核对 max 200 车辆、max 200 路线及每路点数等真实限制，不只看算法 maxStalls。计算上限时扣掉已有实体。
- 组级再次编辑需要持久化归属：先审阅再实施。审阅必须覆盖稳定ID、人工接管、同组替换、共享道路引用和删除依赖；删车不能顺手删仍被别人使用的道路。此前只交付首次落盘子项，不用本地伪归属绕过。
- 对保存、刷新、隐藏流线、撤销、重复采用、人工改路做完整生命周期测试。

**验收**：V19–V23；首次落盘与组级重排分别记录状态。

### C5：道路网络、接口与占地验算

**主要文件**：`lib/event-recipes/event-layout.ts`、`lib/outdoor-agent-planning.ts` 的 reachablePedestrianRoutes、`lib/wedding-layout.ts` 的既有可达辅助、实际使用的廊道工具及对应测试；新增小型适配模块只在既有工具无法直接复用时允许。

- 将 event-layout 的简单 connected 替换为共享网络结果适配，不更改 wedding 语义来迎合新用例。
- 来源不明的节点不升级核对状态；几何校验与人工核对各自保留。
- 检验全段/转角、凹边界、不同层、障碍封口、前后接口和人车交叉。
- 已证实越界、碰撞等沿用阻断规则；缺口/未知现场状态保留部分方案和下一步，不假报完整，也不额外编造安全阈值。

**验收**：V24；正例和反例均通过；婚礼及已有道路流程无回退。

### C6：在现有比较器上接市集策略

**主要文件**：`lib/event-recipes/event-layout.ts`、`types.ts`、`lib/outdoor-design-summary.ts`、`components/outdoor-design-result-card.tsx`、`hooks/use-outdoor-agent-workflow.ts` 及其 design 测试；若有必要，新增本地 `lib/event-recipes/candidates.ts` 组织既有引擎调用，不写第二套求解器。

- 候选基于同一已确认目标、当前场地、物料、锁定/接管、入口依据和种子。
- A 数量优先：在用户通道下限及全部硬约束内提高目标达成；不能偷偷增加超过明确目标的摊位。
- B 通道优先：在相同场地与硬约束下尝试更宽通道/更少拥挤。用户显式固定值保持固定；可变化的设计参数作为候选差异明示，不能把用户要求当可随意修改的权重。
- 不宣称全局最优；首版最多两种策略、总计不超过四次本地求解。相同布局去重；只可行一版就只显示一版；没有可行版就报告原因。
- 排序先检查硬约束，再目标差额，再可达/路径/通道指标；未知依据不得排成「安全已通过」。不引入没有出处的美观分、置信百分比或成本数字。
- 比较卡使用实际几何和实体差异，采用仍走 C1 的同基线事务；保留婚礼原有专属指标，不塞进市集席位字段。

**验收**：V26–V28；婚礼旧用例继续通过。其他活动本轮仅回归，不宣传已支持多方案优化。

### C7：端到端验收与交接

**主要文件**：已有测试与相关新增测试；本计划 §9 唯一台账。证据按仓库约束放本机 `.temp/`，不提交生成截图/录像或 exports。

- 运行 §7 指定检查，启动开发服务，在浏览器实际完成黄金路径和异常路径。
- 本机保存、共享 schema 编解码、分享快照 round-trip、真实云读回分开列。未获真实云写入授权/环境未就绪时列待验，不伪造通过。
- 人工检查 2D/3D 同一方案、浅暗色、桌面/窄屏；仅查看现有渲染，不改保护链。
- 汇总改动路径、原始输出、未通过/未验项与刻意没做的事。未授权不提交、不推送。

**退出条件**：所有本地必需 AC 有证据；review/云端未完成项仍显式阻塞相应交付层级，不把本地完成写成可发布。

## 6. AI 分工与文件所有权

| 执行单元 | 可独立做的工作 | 不可并行写的文件 |
| --- | --- | --- |
| 集成负责人 A | C0/C1，工作流接线、候选事务、最终合并 | `use-outdoor-agent-workflow.ts` 只有 A 写；须与当前设计方法任务先约定边界 |
| 规则负责人 B | C2 引擎参数、预算、fill、报告类型与纯函数测试 | event-layout/types/fill 由 B 统一写；C5/C6 算法建议交 B 落地 |
| 交互负责人 C | C3 控件、预览、C4 停车接线 | `outdoor-plan-canvas.tsx` 只有 C 写；C1 所需桥接由 C 按确认接口接线 |
| 测试负责人 D | 只读审查、夹具、V01–V29、浏览器证据 | 不顺手修 A/B/C 正在写的产品文件；发现问题交回所有者 |

单 AI 可按顺序完成；多 AI 也不能各自复制共享文件后整文件覆盖。任何两个任务涉及同一路径，先交接再写；默认不启动新的 Team、Forge 或外部会话。现有设计方法层的质量检查可被读取/复用，但不要顺手把它纳入本轮重构。

五处渲染/导出独占文件不在本计划白名单：`hooks/use-import-export.ts`、`hooks/use-splat-preview.ts`、`three/splat-preview.ts`、`room-organizer.tsx`、`panels/scendance-workspace.tsx`。确需接线时先按根规范登记 [HANDOFF](../../HANDOFF.md) 并取得人确认。`three/scan-placement.ts`、`three/furniture-builders.ts` 两处几何基线禁改。

所有主要路径以上述 frontend/components/room-organizer 为根；共享 schema 只读，获得精确 review 后才可修改。实施时若发现白名单之外的必要文件，先在本计划登记理由和验收面，敏感文件仍需用户确认；不做顺手清理。

## 7. 验收矩阵与命令

### 7.1 已运行过的定向测试：接手必须重跑

在仓库根目录运行：

```bash
npm --prefix frontend run test -- components/room-organizer/lib/parking-auto-layout.test.ts components/room-organizer/lib/smart-zone-layout.test.ts components/room-organizer/components/smart-zone-controls.react.test.tsx components/room-organizer/components/outdoor-plan-canvas.smart-zones.react.test.tsx components/room-organizer/lib/event-recipes/event-layout.test.ts components/room-organizer/hooks/use-outdoor-agent-workflow.recipes.react.test.tsx components/room-organizer/hooks/use-outdoor-agent-workflow.design.react.test.tsx components/room-organizer/lib/outdoor-recipe-edits.test.ts --maxWorkers=2
```

前一轮原始摘要为 `Test Files 1 failed | 7 passed (8)`、`Tests 1 failed | 125 passed (126)`。失败单跑命令：

```bash
npm --prefix frontend run test -- components/room-organizer/hooks/use-outdoor-agent-workflow.recipes.react.test.tsx --maxWorkers=1
```

单跑结果 1 通过、1 失败；失败点是 C0 所列规则对象引用断言，不是已证明的布局丢失。不要用这个解释跳过后续内容验证。

### 7.2 具体 AC

以下均为待验，不是通过清单。数量夹具先保证真实组合足以放入，再钉实际值；示例 34/40 只是交互口径，不是预设测试结果。

| ID | 输入/操作 | 必须证明 |
| --- | --- | --- |
| V01 | 市集 40 摊，不提供人数 | 引擎收到摊位目标40，人数保持未知，足够场地下实际40个完整单元 |
| V02 | 40 位摊主、40 张桌、40 席分别输入 | 不混用人数、组件数和席位；有歧义不猜 |
| V03 | 40摊 → 再加10摊 → 改成30摊 | 50再30，不二次相加；参数与报告同步 |
| V04 | 两个摊位区，全场40；再指定A区15 | 分区目标合计40，A=15；冲突总量需澄清，未重复给每区40 |
| V05 | 改排距/通道/退距与角度 | 候选几何真实变化；指标对应同一候选；旧默认参数结果不漂移 |
| V06 | 缩小边界，目标放不下 | 目标不改，实际不足如实报告，不越界/缩水/删必需组件刷绿 |
| V07 | 未指定数量、按面积排满、不要摊位 | 三种含义分离；取消不会触发填满 |
| V08 | 生成后手改，再打开比较 | 新候选保留该手改或明确拒绝冲突，不回到首次输入 |
| V09 | 比较期间再手改/改参数 | 采用旧候选被拒绝；重新比较基于当前plan+rules |
| V10 | 层锁、单件锁、混合锁定选组 | 所有入口不偷偷移动锁定件；整组操作不部分成功冒充全部成功 |
| V11 | 预览中取消、切任务/账号/场地 | 迟到结果不显示、不落盘，不串到新活动 |
| V12 | 连点采用、操作重试 | 不重复插入设施或道路，不产生重复历史 |
| V13 | 应用→手改→整次撤销 | 不用旧快照吞掉后续手改；原有逐步撤销仍可用 |
| V14 | 配方生成→手拖/删件/锁件→重排 | 接管组和excludedSlots保留；不长回被删组件；不足状态诚实 |
| V15 | 参数输入为空、负号、小数中间态、超限 | 中间态不落盘；非法值不求解；不无声归零/截断 |
| V16 | 改参预览→取消；改参→应用→撤销 | 预览不变正式plan/本地存储/历史；应用和撤销各是一笔完整变更 |
| V17 | 多次快速改参后故意延迟较早计算 | 只显示最后参数的几何和数字；控制台无异步卸载错误 |
| V18 | 保存刷新/本地备份/分享快照编码读回 | params、managed、excludedSlots、实体ID、单位、道路含义一致；无损 |
| V19 | 停车角度90/60/45、不同退距后应用 | 车辆和预览道路都进入同一正式方案，宽度和方向一致 |
| V20 | 停车应用→刷新→隐藏流线→撤销 | 道路不会因预览清空/隐藏流线消失；撤销恢复完整原方案 |
| V21 | 没有入口依据/只给未核对节点 | 不造入口、不报车行已接入；几何候选与现场待核对分开 |
| V22 | 停车道路层锁定、凹边界、障碍、接近实体上限 | 不越权、不穿障碍、不产生半笔提交；保留原单车 |
| V23 | 停车组刷新后再编辑、人工改路 | 归属机制经review后才支持；不误删手画路、不借routeIds让停车车运动 |
| V24 | 孤立道路、伪连接、封口、不同层、前后接口、人车交叉 | 各有负例；真正接通正例也通过；未知依据不变合规通过 |
| V25 | 1440×900、390×844，浅/暗色，键盘编辑 | 控件不被遮挡、可触达、焦点可见；无条件时不挂重复提示 |
| V26 | 市集数量优先/通道优先 | 同一目标与基线，实际布局/指标有可解释差异，锁定手改均保留 |
| V27 | 两策略结果相同、仅一版可行、全部不可行 | 去重/单版/失败诚实呈现，不复制相同结果装成A/B |
| V28 | 婚礼原比较与其他活动配方回归 | 婚礼指标不丢，其他活动默认结果和保存不受市集扩展影响 |
| V29 | 仅修改参数/规则且实体坐标不变→应用→撤销→重做 | 不被plan相同提前返回吞掉；普通规则和配方参数都可保存/恢复，报告也对应同版 |

### 7.3 运行门禁

```bash
npm --prefix frontend run test -- components/room-organizer/lib/outdoor-recipe-planning.test.ts components/room-organizer/lib/event-recipes/round-trip.test.ts components/room-organizer/lib/outdoor-event-turn.test.ts components/room-organizer/lib/outdoor-local-adjust.test.ts --maxWorkers=2
npm --prefix frontend run typecheck
npm --prefix frontend run lint
npm --prefix frontend run test
npm --prefix frontend run build
```

修改样式还需 `npm --prefix frontend run test:theme`。经批准修改共享契约后，另跑根 `npm run typecheck`、`npm test`、`npm run check:edge` 和对应编解码/前后端契约测试；工具或环境缺失就记录未验，不绕过。

全量测试/构建应在没有其他任务同时写目标文件或占用同一构建目录时执行。失败先单跑和对照接手基线，不能全归咎并发，也不能为收口顺手修无关模块。

### 7.4 浏览器与性能

- 按 `npm --prefix frontend run dev` 启动本地开发服务；若已有服务先确认归属，不杀别的会话进程。端口与地图代理以实际启动输出为准。
- 用浏览器真正执行 §3.1，并覆盖 V08/V09/V11/V16/V20；不得只用注入状态或组件测试冒充真实操作。
- 外部模型返回可用固定合法 mock，真实物料与本地排布引擎必须运行。记录哪些响应被 mock；无授权不发起真实付费任务，不自动重试。
- 性能夹具：普通矩形及凹形两场地，100/250/500设施量级；超过当前契约上限的量级不得强塞，记录实际上限及实跑量。
- 同机、同浏览器、同渲染设置下，各至少20轮合法改参，分别记录去抖、求解、画面更新耗时；目标为250设施时求解P95≤500ms，合法输入稳定到预览P95≤800ms。它们是待验证目标，不是已达标结论。
- 性能不达标不得靠降低模型真实尺寸、吞掉必需物件或隐瞒缺口换数字；报告实际值并限制重复计算。
- 每条证据至少含：版本、场地夹具、输入、期望、实际、截图/日志路径、控制台错误、是否mock。截图前等待真实预览完成，不交加载态。

## 8. 交付层级、停止条件与回退

### 8.1 三层分别放行

1. **本地闭环完成**：C0–C7 对应本地 AC、浏览器、类型/测试/构建通过；不可用的停车组归属功能明确受review阻塞，不把未实现写成完成。
2. **真实云保存通过**：另获用户授权，用合法账号对指定可丢弃测试方案保存并读回，核对完整字段。失败即停，不剥字段降级覆盖旧方案。
3. **线上发布通过**：另获提交/推送/发布授权后执行既有发布流程并核对实际线上产物。本计划不预先授权。

### 8.2 必须停止对应卡的情况

- 需要改禁改几何基线，或绕过独占登记/人确认。
- 为存参数/停车归属需要未经review的共享字段；其余纯函数/首次落盘卡仍可推进。
- 发现重算会吞掉手改、锁定、删除排除或跨活动写入。
- 参数/配方版本不被现有解析器接受，却想通过删字段保存。
- 测试需要创建新计费任务、写生产方案、公开资产或推送main，而没有明确授权。

### 8.3 回退原则

- 预览失败：只清候选，不改正式方案。应用失败：不留半笔实体/规则。
- 本地已应用：用既有历史回退，包含设施、道路和recipe规则。
- 代码回退：只回退本轮明确路径与提交，不覆盖他人的未提交工作；未经授权不 reset/clean/强推。
- 不新增“暂时绕过锁定/校验”的开关；没有可用候选就如实失败。

## 9. 单一执行台账

执行 AI 直接更新本节，不再另写分散进度报告。状态只用：未开始 / 进行中 / 待review / 本地通过 / 真实云已验 / 阻塞。每次收口填证据，不能只勾完成。

| 卡 | 状态 | 负责人/认领文件 | 证据与未完成项 |
| --- | --- | --- | --- |
| C0 基线 | 本地通过 | 本会话 · 测试夹具与既有测试 | 基线复现并收口：见下「C0 明细」。原有失败已按契约断言修正，未取消规则合并 |
| C1 安全应用 | 本地通过（本轮范围内） | 本会话 · `hooks/use-outdoor-agent-workflow.ts`、`lib/outdoor-design-baseline.ts`（新）、`lib/outdoor-local-adjust.ts`、`components/outdoor-plan-canvas.tsx` | V08/V10/V11/V12/V29 有测试且做过「改回旧码即失败」的对照；V09 沿用既有用例。见下「C1 明细」。**婚礼引擎内「删掉的生成件会被补位」未解决**，见 C1 未完成项 |
| C2 参数贯通 | 本地通过 | 子 Agent 交付 · `lib/outdoor-quantity-params.ts`（新）、`lib/outdoor-recipe-planning.ts`、`lib/event-recipes/{types,formulas,zone-recipes,event-layout}.ts`、`lib/event-recipes/layout/fill.ts` | 数量需求（人数 / 摊位数 / 席位数）经**一个**适配器进引擎，首批配方真的消费间距参数，旧配方布局逐项不变；其范围内 17 文件 925 项通过。见下「C2 明细」 |
| C3 预览与报告 | 本地通过 | 本会话 · `components/smart-zone-controls.tsx`、`components/recipe-zone-controls.tsx`、`lib/smart-zone-autopreview.ts`（新）、`lib/smart-zone-layout.ts`、`components/outdoor-plan-canvas.tsx` | V05/V15/V16/V17 有本地测试；浏览器实测见「C7 明细」。不新增正式store |
| C4 停车持久化 | 本地通过（首次落盘子项）/ 组级再次编辑待review | 本会话 · `lib/parking-plan-proposal.ts`（新）、`components/outdoor-plan-canvas.tsx`、`components/outdoor-plan-canvas.parking.react.test.tsx`（新） | V19–V22 首次落盘/撤销/幂等已验；组级归属字段未提 review，**不得标全部通过** |
| C5 道路验算 | 本地通过 | 本会话 · `lib/event-recipes/road-reachability.ts`（新）+ 测试、`lib/event-recipes/event-layout.ts`、`lib/event-recipes/types.ts`、`lib/event-recipes/event-layout.road-access.test.ts`（新） | 引擎接入判定已换成共享验算（入口依据 → 路网 → 分区接口），三态如实进回执；接线层 6 例 + 模块 10 例 + 对照实验（改回旧 `connected` → 5 失败）。见「C5 明细」 |
| C6 市集比较 | 本地通过 | 本会话 · `lib/event-recipes/candidates.ts`（新）+ 测试、`lib/outdoor-design-summary.ts`、`components/outdoor-design-result-card.tsx`、`hooks/use-outdoor-agent-workflow.ts`、`hooks/use-outdoor-agent-workflow.market-compare.react.test.tsx`（新） | 比较卡已接市集两策略：容量口径拆成婚礼 / 市集两种，市集卡上不出现婚礼席位字段；V26/V27 引擎侧 + 接线层均有测试。见「C6 明细」 |
| C7 整体验收 | 进行中（本地 AC 基本补齐；2D/3D 同图与 Agent 主路径仍未验） | 本会话 · 计划 §9 唯一台账 | 浏览器黄金路径跑通 C3 段并抓出 1 个真实缺陷（已修并复验）；真实云「存为方案 → 云端项目 → 打开读回」逐项一致（见「C7 附」）；浅/暗色在 1440×900 与 390×844 四档实测通过；3D 通路在具备 WebGL 的 Chromium 实测可用；lint / 全量测试 / build 三项门禁均已归因（lint 与 build 卡在**另一会话在途文件**，全量测试 5 项失败为仓库既有）；**同一份有内容方案的 2D/3D 逐项人工比对、Agent 聊天主路径、excludedSlots 与道路 purpose 读回仍为未验**。见「C7 追加 2」 |

### C0 明细（2026-12-05）

- **接手时状态**：分支 `main`，HEAD `a0ae6263`。工作树已有他人未提交改动，本会话全程未覆盖、未提交、未推送：
  `docs/DOC-MAP.md`、`docs/INDEX.md`、`package.json`、`supabase/functions/_shared/agent-runner.ts`、`frontend/components/room-organizer/hooks/use-outdoor-agent-workflow.ts`（他人「设计方法层」批次，3 处 hunk，位置在 L3330–3530）、未跟踪 `frontend/components/room-organizer/lib/design-method-run.ts` 等 5 个新文件。
- **与他人同文件边界**：本会话在 `use-outdoor-agent-workflow.ts` 的改动位于 L52/L640 附近（designInput 与比较守卫）、L4057 附近（`openDesignCompare`）、L4196 附近（`tryLocalAdjust`）、L4666 附近（`onCloseCompare`），与他人 L3330–3530 的 hunk 不重叠；改后已核对他人三处 hunk 仍在（`git diff` 复核）。边界已登记进 `HANDOFF.md`《协作区变更登记》。
- **基线复跑命令与原始摘要**（§7.1 的 8 文件，仓库根）：
  ```bash
  npm --prefix frontend run test -- components/room-organizer/lib/parking-auto-layout.test.ts components/room-organizer/lib/smart-zone-layout.test.ts components/room-organizer/components/smart-zone-controls.react.test.tsx components/room-organizer/components/outdoor-plan-canvas.smart-zones.react.test.tsx components/room-organizer/lib/event-recipes/event-layout.test.ts components/room-organizer/hooks/use-outdoor-agent-workflow.recipes.react.test.tsx components/room-organizer/hooks/use-outdoor-agent-workflow.design.react.test.tsx components/room-organizer/lib/outdoor-recipe-edits.test.ts --maxWorkers=2
  ```
  原始摘要：`Test Files 1 failed | 7 passed (8)`、`Tests 1 failed | 125 passed (126)`，失败点 `use-outdoor-agent-workflow.recipes.react.test.tsx:68`（`toBe(rules)` 引用断言，实际是 `mergeRecipeRules` 的合并对象）。与计划 §7.1 记录一致，说明计划里的「历史基线」可复现、不是回归。
- **该失败的处置**（按 C0 要求）：没有为满足引用相同而取消合并。先补「已有分区绑定保留 + 本轮新规则加入」的非空用例证明合并语义，再把引用断言改成内容断言。改后同文件 `3 passed (3)`。
- **未做**：未动几何基线两文件、未动五处渲染/导出独占文件、未提交、未推送、未部署；未跑 `npm run build`（本卡只改测试断言与夹具）。
- **下一卡**：C1。

### C1 明细（2026-12-05）

**实际变更文件**

| 文件 | 改动 |
| --- | --- |
| `frontend/components/room-organizer/lib/outdoor-design-baseline.ts`（新） | 比较基线纯函数：按 id 比对生成前后两份方案得出「这一轮新建的对象」；基线 = 当前画布 − 仍原样的生成物；生成物被挪/改尺寸/锁定/删除，或所在分区边界被拖过 → 那一区算用户接管，整区留在基线里 |
| `frontend/components/room-organizer/lib/outdoor-design-baseline.test.ts`（新） | 10 例，钉住归属与接管口径 |
| `hooks/use-outdoor-agent-workflow.ts` | ① `designInput` 增记 `generated`（本轮生成归属）；② `openDesignCompare` 的基线从「最初生成时那版」改为「开卡这一刻的画布 − 仍原样的生成物」；③ 比较结果改与**当前画布**比差异（原来与首次输入比，与卡片字段自述的口径不符）；④ 加比较请求版本号 + `AbortController`：关卡 / 切任务 / 切场地后迟到结果丢弃，不重开比较卡；⑤ 连点采用只写一次；⑥ 局部调整遇单件锁整组拒绝 |
| `lib/outdoor-local-adjust.ts` | 执行器层补单件锁闸：组内任一件被锁 → 整组不移动，不部分移动 |
| `components/outdoor-plan-canvas.tsx` | `applyWorkflowPlan` 的「内容相同就返回」改为同时比较规则：实体没变但规则变了（只改配方参数）也是一次真实变更，必须落盘并可撤销/重做 |
| `hooks/use-outdoor-agent-workflow.design.react.test.tsx` | 新增 4 例（V08/V10/V11/V12） |
| `components/outdoor-plan-canvas.workflow-apply.react.test.tsx` | 新增 1 例（V29） |
| `hooks/use-outdoor-agent-workflow.recipes.react.test.tsx` | 引用断言改内容断言 + 补 1 例合并语义用例（C0 收口） |

**对应 V 编号与证据**

| V | 证据 | 状态 |
| --- | --- | --- |
| V08 开卡前手改被保留 | `use-outdoor-agent-workflow.design.react.test.tsx`「开比较前的手改进候选：采用后不回到生成时那一版」：生成后挪 `t1` 到 (7.5, 4) → 开比较 → 候选差异 `changed=0`（候选没动它）→ 采用后画布 `t1` 仍在 (7.5, 4)。**对照实验**：把 `plan: baseline` 改回 `plan: inputData.plan` 后该用例失败（`expected 1 to be +0`），改回即过 | 本地通过 |
| V09 开卡后手改拒绝旧候选 | 既有用例「采用候选前不改画布；画布有新修改时旧候选被拒绝」仍通过（守卫比对 `compare.base` 与当前画布） | 本地通过 |
| V10 单件锁整组拒绝 | 新用例「选中组里有单独锁定的件：整组都不动，也不进确认」：`c1` 锁定后移动请求 → `apply` 未调用、未进确认、`t1` 未动、回话含「锁定」。执行器层另有 `outdoor-local-adjust.ts` 闸 | 本地通过 |
| V11 迟到结果不重开卡 | 新用例「关掉比较卡后，迟到的结果不重开比较卡」：开比较 → 立刻关卡 → 等计算结束 → `compare` 仍为 `null` | 本地通过 |
| V12 连点采用不重复写 | 新用例「连点采用只写一次，不重复插入」：连续两次 `onAdoptCandidate` → `apply` 调用 ≤ 1 次 | 本地通过 |
| V29 仅规则变更不被吞 | 新用例「只改规则不改实体：参数变更必须落盘，撤销/重做恢复同一版」：实体坐标不变、只改规则 → 规则写回、撤销回空规则、重做回新规则。**对照实验**：去掉规则比较后该用例失败（`commit` 未被调用） | 本地通过 |

**命令与原始摘要**

```bash
npm --prefix frontend run test -- components/room-organizer/lib/outdoor-design-baseline.test.ts --maxWorkers=2
# Test Files 1 passed (1) / Tests 10 passed (10)

npm --prefix frontend run test -- components/room-organizer/hooks/use-outdoor-agent-workflow.design.react.test.tsx --maxWorkers=1
# Test Files 1 passed (1) / Tests 27 passed (27)

npm --prefix frontend run test -- components/room-organizer/components/outdoor-plan-canvas.workflow-apply.react.test.tsx --maxWorkers=1
# Test Files 1 passed (1) / Tests 6 passed (6)

npm --prefix frontend run test -- components/room-organizer/hooks/use-outdoor-agent-workflow.recipes.react.test.tsx --maxWorkers=1
# Test Files 1 passed (1) / Tests 3 passed (3)

npm --prefix frontend run test -- <§7.1 的 8 文件> + outdoor-design-baseline + outdoor-plan-canvas.workflow-apply + outdoor-local-adjust --maxWorkers=2
# Test Files 11 passed (11) / Tests 168 passed (168)

npm --prefix frontend run typecheck   # NODE_OPTIONS=--max-old-space-size=8192（默认堆在本机会 OOM，非代码错）
# exit 0
```

**mock 范围**：全部为本地定向测试与本地纯函数，**未调用任何付费生成、未写生产方案、未做真实云保存**；浏览器验收未做（属 C7）。

**未完成 / 已知限制（如实记录）**

1. **婚礼引擎里「用户删掉的生成件会被补位」**：婚礼排布按人数目标补齐座位，分区一旦被接管（用户动过其中一件）仍会补到目标数量。配方路径有 `excludedSlots` 能记删除，婚礼路径没有等价机制。V08 的「保留接管」已成立；「保留删除」在婚礼路径**未成立**，本轮未做（需要动婚礼引擎的归属机制，超出 C1 白名单且会改婚礼语义）。已登记为后续项。
2. **比较候选仍只覆盖婚礼**：市集比较属 C6，本轮未做。
3. **未跑 `npm run build`、`npm run lint`、全量 `npm run test`**：留到 C7 统一跑（避免与他人同批在途文件抢占构建目录）。
4. **浏览器未验**：本轮全部证据是本地测试与纯函数；C1 的交互部分要在 C7 用真实浏览器复核。

**下一卡**：C2（数量与空间参数从入口到保存贯通）。

### C3 明细（2026-12-05，本地通过）

**实际变更文件**

| 文件 | 改动 |
| --- | --- |
| `components/room-organizer/lib/smart-zone-autopreview.ts`（新） | 去抖调度器：`SMART_ZONE_PREVIEW_DEBOUNCE_MS = 200`；只认最后一次（连续改参旧版作废）；非法输入立刻撤预览且不送无意义回调；`cancel()` 不送；`flush()` 跳过去抖 |
| `components/room-organizer/lib/smart-zone-layout.ts` | `SmartZoneStats` 增可选 `report`（即 fill 的完整 `ZoneReport`）；配方分支原样透传 fill 的完整报告；`statsFor` 增可选 report 参数 |
| `components/room-organizer/components/smart-zone-controls.tsx` | 新增 `onPreview` / `preview` props；200 ms 去抖自动预览（只画不落盘）；三处渲染 `smart-zone-preview` / `smart-zone-preview-gaps` / `smart-zone-preview-cancel`；`touchedRef` 只在用户动过输入后才预览 |
| `components/room-organizer/components/recipe-zone-controls.tsx` | 同样接线；配方预览需先 `loadRecipeCatalog()`，用 `seqRef` 守卫迟到结果（迟到的旧参数不回写） |
| `components/room-organizer/components/outdoor-plan-canvas.tsx` | 新增 `smartZoneDraft` / `smartZoneDraftRef` 草稿态；`smartZonePreview()` 同时支持拖拽预览与参数预览；`previewSmartZone()` 只画不写；应用或转手动后撤掉草稿 |

**对应 V 与证据**

| V | 证据 | 状态 |
| --- | --- | --- |
| V05 改参几何真实变化 | `smart-zone-controls.react.test.tsx`「参数合法后停手 200 ms 自动出候选」：改件距 → 200 ms 后 `onPreview` 恰好 1 次，候选几何与原参数不同 | 本地通过 |
| V15 输入中间态 | `smart-zone-controls.react.test.tsx`「输入非法（空 / 负号中间态）：撤掉预览，不求解」：清空后不再求解、不落盘 | 本地通过 |
| V16 预览 ≠ 保存 | 同文件「取消预览：只撤预览，不写方案」：`onPreview` 最后收到 `null`，`onApply` 未被调用；浏览器实测见「C7 明细」 | 本地通过 |
| V17 只显示最后一版 | `lib/smart-zone-autopreview.test.ts` 6 例：连续改参只送最后一版；旧版被作废 | 本地通过 |

**命令与原始摘要**

```bash
npm --prefix frontend run test -- components/room-organizer/lib/smart-zone-autopreview.test.ts components/room-organizer/components/smart-zone-controls.react.test.tsx --maxWorkers=1
# Test Files 2 passed (2) / Tests 25 passed (25)
```

**mock 范围**：本地纯函数与组件测试，**未调用付费生成、未做真实云保存**。

**未完成**：C3 的真实浏览器证据在 C7 补（已完成，见下）；性能 P95 指标（§7.4）本轮未测。

---

### C4 明细（2026-12-05，首次落盘子项本地通过；组级再次编辑待 review）

**实际变更文件**

| 文件 | 改动 |
| --- | --- |
| `components/room-organizer/lib/parking-plan-proposal.ts`（新） | `AutoParkingResult` → 「车辆 + 道路」一笔候选；车道/接入车道写成 `purpose='road'`、`kind='vehicle'`、`carrier='vehicle'`；**不写 `routeIds`**（该字段会驱动车辆行进）；道路 id 由「来源车辆 id + 车道序号」派生（同版重复应用是覆盖不是叠加）；上限用共享契约核对（车辆 ≤200、路线 ≤200、路线点数 ≤128）；每条路线/车辆过 `planRouteSchema` / `planVehicleSchema` |
| `components/room-organizer/components/outdoor-plan-canvas.tsx` | `commitParkingStalls` 改签名收 `AutoParkingResult`，改为车辆 + 道路**一次 `commitPlan`**；同时校验车辆层与道路层写权限；超上限/放不下则整笔不落盘；用户自己画的 road 一律不动；为可测性新增句柄方法 `applyParkingLayout(vehicleId): boolean` |
| `components/room-organizer/components/outdoor-plan-canvas.parking.react.test.tsx`（新） | 2 例：车辆与道路同一笔进方案、撤销一次全部恢复、无 `routeIds`、原车被取代；道路层锁着时整笔不落盘、原车保留 |

**对应 V 与证据**

| V | 证据 | 状态 |
| --- | --- | --- |
| V19 车辆 + 道路同笔 | `outdoor-plan-canvas.parking.react.test.tsx`：应用后 `vehicles` 与 `routes` 同时增加，且 `route.purpose==='road'`、宽度与预览一致 | 本地通过 |
| V20 撤销恢复 | 同文件：一次撤销后车辆与道路全部回到原状（无半笔残留） | 本地通过 |
| V22 道路层锁定 | 同文件：道路层锁着时整笔不落盘，原单车保留 | 本地通过 |
| V23 组级再次编辑 | 共享契约没有停车生成组身份字段；§4.4.6 要求先审阅再实施。**本轮未实现**，刷新后不按位置/名称猜旧路并自动删除 | **待review / 未做** |

**命令与原始摘要**

```bash
npm --prefix frontend run test -- components/room-organizer/lib/parking-plan-proposal.test.ts --maxWorkers=2
# Test Files 1 passed (1) / Tests 9 passed (9)

npm --prefix frontend run test -- components/room-organizer/components/outdoor-plan-canvas.parking.react.test.tsx --maxWorkers=1
# Test Files 1 passed (1) / Tests 2 passed (2)
```

**mock 范围**：本地纯函数与组件测试；**未做真实云保存、刷新读回、隐藏流线**（V20 的浏览器段在 C7 仍待做）。

**未完成 / 阻塞**：§4.4.6 的组级归属字段**未提出 review、未实施**；按 §8.1 不得把 C4 整体写成完成。

---

### C5 明细（2026-12-05，引擎侧模块已落地；接线待 C2 收口）

**实际变更文件**

| 文件 | 改动 |
| --- | --- |
| `components/room-organizer/lib/event-recipes/road-reachability.ts`（新） | 道路可达验算：① **入口依据**——只有 `verification` 为 `user-confirmed` / `map-evidenced` 的入口/两用节点算可信依据（未核对节点不升级）；② **路网**——只有 `purpose='road'` 的路线参与，旧动线（`purpose` 缺省或 `flow`）不升级成建成道路；两条路共用端点节点或端点几何相接（容差 `ROAD_JOIN_TOLERANCE_M = 0.5`）才算同一条路网；③ **分区接口**——路线段必须真的碰到分区环，按前后侧分别记录，接口被物料占道则判封口；④ 同层才连。状态区分 `connected` / `disconnected`（做了几何检查但不通）/ `unknown-basis`（依据不足） |
| `components/room-organizer/lib/event-recipes/road-reachability.test.ts`（新） | 10 例：正例接通、伪连接（入口挂在不连通的路上）、无入口依据、只给未核对节点、只有动线没有实体道路、接口被物料封口、不同层、前后双侧接口分别报出、容差外不接、出口节点不算入口依据 |

**与旧口径的差别**：旧的 `connected`（`event-layout.ts:413`）只判「区界与道路缓冲带相交」——碰到一条路就算接通，既不问是不是声明过的实体道路，也不问能不能从入口走到，更不问接口有没有被封住。

**命令与原始摘要**

```bash
npm --prefix frontend run test -- components/room-organizer/lib/event-recipes/road-reachability.test.ts --maxWorkers=1
# Test Files 1 passed (1) / Tests 10 passed (10)
```

**接线（2026-12-05，C2 收口后补做）**

| 文件 | 改动 |
| --- | --- |
| `components/room-organizer/lib/event-recipes/event-layout.ts` | 删掉旧的 `connected(zone, plan)`（只判「区界与道路缓冲带相交」），`fillOne` 改用 `checkZoneRoadAccess(plan, zone)`；`unknown-basis` 写「道路可达依据不足——…」，`disconnected` 写「尚未接通实体道路——…」；两者都不再冒充「已接通」，且都会把 `complete` 降为 `partial`（旧口径同样降级，只是文案更准） |
| `components/room-organizer/lib/event-recipes/types.ts` | `ZoneReport.access` 扩成三态 `connected` / `unconnected` / `unknown-basis`——`unknown-basis` 是待核对，不是合规失败 |
| `components/room-organizer/lib/event-recipes/event-layout.road-access.test.ts`（新） | 接线层 6 例：接到已确认入口出发的实体道路 → `connected`；只有动线 → `unknown-basis`；入口未核对 → `unknown-basis`；道路不在入口路网 → `unconnected`；接口被物料封住 → `unconnected`；不同层 → `unconnected` |

**命令与原始摘要**

```bash
npm --prefix frontend run test -- components/room-organizer/lib/event-recipes/event-layout.road-access.test.ts components/room-organizer/lib/event-recipes/event-layout.test.ts components/room-organizer/lib/event-recipes/road-reachability.test.ts components/room-organizer/lib/event-recipes/activity-acceptance.test.ts components/room-organizer/lib/event-recipes/activity-evidence.test.ts components/room-organizer/lib/event-recipes/candidates.test.ts --maxWorkers=2
# Test Files 6 passed (6) / Tests 54 passed (54)
```

**对照实验**：把 `fillOne` 改回旧的 `connected()` 判定（自包含的旧实现），新接线用例 `5 failed | 1 passed (6)`——唯一通过的是正例（真接通时新旧一致）；失败的四条分别暴露旧口径把「不在入口路网」「接口被封住」「不同层」都判成已接通，以及没有 `unknown-basis` 这一态。对照后已复原。

**仍未做**：本模块只做几何可达，不代表消防 / 无障碍 / 车行合规；未做真实云验证。

**mock 范围**：本地纯函数测试；几何检查不等于消防 / 无障碍 / 车行合规，未做真实云验证。

---

### C6 明细（2026-12-05，引擎侧候选模块已落地；比较卡接线未做）

**实际变更文件**

| 文件 | 改动 |
| --- | --- |
| `components/room-organizer/lib/event-recipes/candidates.ts`（新） | 两策略候选：复用同一个 `buildEventLayout` 与同一份基线输入，只改这一版允许变的通道参数。A「数量优先」不动通道；B「通道优先」把通道加宽一档（用户显式固定的值不动）。通道语义按 §4.2 取自 `SPATIAL_PARAMS`：配方声明 `aisle-m` 时是中央通道，否则 `row-gap-m` 是背靠背摊位之间的组间观众通道。加宽值写进 `binding.params`（recipeKey），并同步写回 `zone.recipe.params` 与规则 `config`（configKey）——参数、几何、规则三处同一套数字。最多两次本地求解；两版布局指纹相同则去重只报一版；只有一版可行只报一版；都不行如实说排不出来。既有实体（锁定 / 手改）在两版里都保留 |
| `components/room-organizer/lib/event-recipes/candidates.test.ts`（新） | 5 例：V26 两版布局与通道宽度真实不同；求解次数 = 2（不另起第二套求解器）；V27 用户固定通道参数时两版相同只报一版；V27 全部不可行如实说排不出来；既有实体在两版里都保留 |

**命令与原始摘要**

```bash
npm --prefix frontend run test -- components/room-organizer/lib/event-recipes/candidates.test.ts --maxWorkers=1
# Test Files 1 passed (1) / Tests 5 passed (5)
```

**接线（2026-12-05）**

| 文件 | 改动 |
| --- | --- |
| `components/room-organizer/lib/outdoor-design-summary.ts` | 容量口径拆成联合类型：`DesignWeddingCapacity`（保留观礼 / 宴席 / 桌数）与 `DesignMarketCapacity`（数量通道名、目标、可解释指标）。新增 `buildMarketDesignSummary`：只转述候选实算出来的数；摘要多两个字段——`pending`（依据不足等待核对）与 `shortfalls`（还没达成的目标），与硬冲突 `issues` 分开（没排满也允许采用）。`seatedSummary` / `meetsTarget` 按口径分派 |
| `components/room-organizer/components/outdoor-design-result-card.tsx` | 卡片按口径渲染：婚礼显示观礼 / 宴席 / 目标，市集显示数量通道 / 目标 / 指标；新增「这一版还没达成」与「这些还待核对 · 不算已通过」两块。**市集卡上不出现婚礼席位字段** |
| `components/room-organizer/hooks/use-outdoor-agent-workflow.ts` | ① 市集比较输入单独存 `marketCompareInput`（婚礼那套输入没有数量通道，硬塞会显示错口径）；② `openDesignCompare` 先看市集输入：走 `proposeMarketCandidates`（同一份目标、场地、物料、种子），比较基线仍走 C1 的「开卡这一刻的画布 − 仍原样的生成物」；③ 配方布局成功后给出市集摘要结果卡，用户可从卡片打开比较；④ 候选类型与「口径说明」按 `isWeddingMetrics` 守卫分开——婚礼说观礼 / 宴席，市集说数量 / 通道 / 目标差额；⑤ 采用某一版仍走 C1 的同基线事务（`requestDesignChange`），标题用摘要自己的标题（市集不写「婚礼布置」） |
| `components/room-organizer/hooks/use-outdoor-agent-workflow.market-compare.react.test.tsx`（新） | 2 例：V26 配方布局后能比较两种排法——两版实算指标真的不同、口径是数量不是席位、卡片上不出现「观礼 / 宴席」；V27 采用某一版只写一次画布 |

**命令与原始摘要**

```bash
npm --prefix frontend run test -- components/room-organizer/lib/outdoor-design-summary.test.ts components/room-organizer/components/outdoor-design-result-card.react.test.tsx components/room-organizer/hooks/use-outdoor-agent-workflow.market-compare.react.test.tsx components/room-organizer/hooks/use-outdoor-agent-workflow.design.react.test.tsx components/room-organizer/hooks/use-outdoor-agent-workflow.recipes.react.test.tsx components/room-organizer/lib/event-recipes/candidates.test.ts --maxWorkers=2
# Test Files 5 passed (5) / Tests 54 passed (54)（接线前，先跑一遍确认婚礼路径没被带坏）
npm --prefix frontend run test -- components/room-organizer/hooks/use-outdoor-agent-workflow.market-compare.react.test.tsx --maxWorkers=1
# Test Files 1 passed (1) / Tests 2 passed (2)（新增接线用例）
```

**仍未做 / 未验**

1. **界面层的浏览器实测未做**：接线层有 jsdom 用例（两版可比的字段、采用一次写盘），但没有在真实浏览器里点开市集比较卡并采用某一版——浏览器实测见「C7 追加」。
2. 婚礼原比较流程与婚礼旧用例**未改动**，仍通过（`outdoor-design-result-card.react.test.tsx` 12 例、`use-outdoor-agent-workflow.design.react.test.tsx` 仍绿）。
3. 其它活动本轮只做回归，**未宣传已支持多方案优化**。

---

### C7 明细（2026-12-05，进行中）

**环境与夹具**

- 开发服务：`npm --prefix frontend run dev` → `http://localhost:3000`（Next.js 15.5.29，Ready in 2.8s），本机地图代理 `127.0.0.1:3199`。首页 `GET / 200`（首次编译 24.8s）。
- 浏览器：本会话内置 Browser（Electron FilePanel），**未登录**。
- 场地夹具：本机活动「新活动 12-05 16:50」；用地红线已闭合 4 个点 / 3500 m²；10 个分区 / 96 件设施 / 11 条动线（183.4 m）。分区含站立观演、主舞台、饮水补给、调音灯光控制、公共就餐、餐饮摊位等；场地有南门出入口与人行/车辆动线。
- 全部为本地物料与本地排布引擎真实跑；**未调用任何付费生成**。

**C3 段黄金路径实测（V05 / V16）**

操作路径：左侧「规划」面板 → 左侧「清单」→ 画布点选「站立观演」分区 → 右侧属性面板「分区配方」（用途=站立观演、人均净面积=1、朝向=270）→ 改「朝向（°）」→ 停手 → 看预览 → 取消 / 应用 / 撤销。
度量方式：对 2D 画布逐像素取校验和（`getImageData` 抽样哈希），并同时读「分区 / 设施」计数与「撤销」按钮可用态。

| 步骤 | 画布校验和 | 预览卡 | 分区 / 设施 | 撤销可用 |
| --- | --- | --- | --- | --- |
| 改参前（基线） | `725932834` | 无 | 10 / 96 | 否 |
| 朝向 270→180，停手 700 ms | `636273357` | 「候选 10 件」 | 10 / 96 | 否 |
| 点「取消预览」 | `725932834`（与基线逐位一致） | 无 | 10 / 96 | 否 |
| 朝向 270→90，停手 700 ms | `857605166` | 「候选 10 件」 | 10 / 96 | 否 |
| 点「更新配方布置」 | `723556715` | 「候选 10 件」 | 10 / 96 | **是** |
| 点「撤销」 | `725932834`（回到基线） | 「候选 10 件，保留 10 件」 | 10 / 96 | 否 |

结论：**预览只画不落盘**（设施计数不变、「撤销」始终不可用 → 没有产生历史项）；**取消预览把画布恢复到改参前**；**应用是一笔变更**（撤销转可用）；**撤销后画布逐位回到基线**。截图已留存本会话（预览时隔离栏旋转为纵向、撤销后回到原始横向排列）。

**浏览器抓出并修复的真实缺陷（1 个）**

- 现象：点「撤销」后，属性面板「朝向（°）」仍显示 90，而真实规则已回到 270（关闭属性面板重新选中后读到 270；「待处理问题」也从 5 回到 6）。
- 根因：`components/recipe-zone-controls.tsx` 的 `bindingKey = JSON.stringify(rule?.recipe ?? null)` 只盯 `rule.recipe`。撤销/重做只改 `rule.config.rotationDeg` 时该 key 不变 → 同步副作用不触发 → 控件显示旧值。兄弟文件 `smart-zone-controls.tsx` 的 `ruleKey` 本来就含 `rule.config`，两处口径不一致。
- 修复：改为 `JSON.stringify(rule ? [rule.recipe, rule.config] : null)`，与 `smart-zone-controls.tsx` 同口径。
- 回归测试：新增 `components/room-organizer/components/recipe-zone-controls.react.test.tsx` 2 例。**对照实验**：改回旧 key → `Test Files 1 failed (1) / Tests 1 failed | 1 passed (2)`；改回即过。

```bash
npm --prefix frontend run test -- components/room-organizer/components/recipe-zone-controls.react.test.tsx --maxWorkers=1
# Test Files 1 passed (1) / Tests 2 passed (2)
```

**本轮未验 / 未做（不冒充通过）**

1. **未做真实云保存与读回**：本机处于未登录态，未做云端写入；§8.1 第 2 层「真实云保存通过」未开始，需用户另行授权与可用账号。
2. **本机保存读回（localStorage / 分享快照 round-trip）未单独跑**：V18 只有代码侧证据，未在浏览器里读回。
3. **未跑** `npm --prefix frontend run build`、`lint`、`test:theme`、全量 `npm run test`、根 `npm run check`、`check:edge`（留到 C2/C6 收口后统一跑，避免与在途文件抢占构建目录）。
4. **部分完成**（V25）：浅/暗色已实测通过（见「C7 追加」）；2D/3D 同图因内置浏览器没有 WebGL **未能验**；1440×900 与 390×844 窄屏、键盘编辑仍未做。
5. **未跑 Agent 聊天主路径**（外部模型本轮不授权付费调用；计划允许固定合法 mock，但改 mock 属服务端接线，未做）。
6. **未做性能夹具**（§7.4 的 P95 目标未测）。
7. **控制台错误**：本轮浏览器操作未观察到新增 console error。
**修复复验（同一浏览器会话，改完后再跑一遍）**

| 步骤 | 朝向输入 | 撤销可用 | 待处理问题 | 预览卡 |
| --- | --- | --- | --- | --- |
| 应用后 | 90 | 是 | 5 | 无 |
| 点「撤销」 | **270**（修复前是 90，不同步） | 否 | **6**（修复前是 5） | 无 |

修复前：撤销后界面仍显示 90、问题数停在 5，与真实规则（270）不一致；修复后撤销即回到 270、问题数回到 6，与重新选中分区读到的真值一致。

**本轮收口的整体验证**

```bash
npm --prefix frontend run test -- <§7.1 的 8 文件> + outdoor-design-baseline + outdoor-plan-canvas.workflow-apply + outdoor-local-adjust + parking-plan-proposal + outdoor-plan-canvas.parking + smart-zone-autopreview + recipe-zone-controls + road-reachability + candidates --maxWorkers=2
# Test Files 17 passed (17) / Tests 213 passed (213)

NODE_OPTIONS=--max-old-space-size=8192 npm --prefix frontend run typecheck
# 无 error TS（默认堆在本机会 OOM，必须加堆）
```


### C7 附：真实云保存与读回（§8.1 第 2 层，2026-12-05）

**账号与环境**：未手动输入密码。本机 dev 构建由 `frontend/next.config.mjs` 的 `localAutoLoginEnv` 注入账号（只读根 `.env.local` 的 `Account_id` / `Account_pw`，`next build` 的静态产物里没有这段凭据），访问 `/?login=1` 自动登录。账户中心显示 `lily1326685527@gmail.com`（当前账户），团队「林丽丽的工作室」。后端为云端 Supabase（`https://wkhfvnzgopjdzxlmycks.supabase.co`）。

**云端写入（真实产品链路）**：本机草稿卡 → 更多操作 → **存为方案** → 云端真实新建项目。项目列表由 2 张变 4 张，新增「新活动 12-05 16:50（2 分钟前更新）」与「当前 · 草稿 / 新活动 12-05 16:50」；当前卡片状态为「**当前 · 场景已保存 · v0**」（服务器已确认版本）。浏览器控制台无 error / warn。

**云端读回**：从项目列表双击打开该云端项目，确认框「打开云端版本会替换当前画布。当前草稿将保留为本地恢复点。继续吗？」已确认（只替换画布，不外发、不发布）。读回结果与本机撤销后的真值**逐项一致**：

| 项 | 本机真值 | 云端读回 | 结论 |
| --- | --- | --- | --- |
| 场地面积 | 3500 m² | 3500 m² | 一致 |
| 分区 / 设施 | 10 / 96 | 10 / 96 | 一致 |
| 动线 | 11 条 · 183.4 m | 11 条 · 183.4 m | 一致 |
| 待处理问题 | 6 | 6 | 一致 |
| 清单行数 | 118 行 / 本层 118 行 | 118 行 / 本层 118 行 | 一致 |
| 分区名称与面积 | 站立观演 497.5 / 主舞台 238.8 / 调音灯光控制 119.4 / 餐饮摊位 119.4 / 公共就餐 119.4 / 周边 119.4 / 艺人接待 119.4 / 更衣 76.5 / 饮水补给 50 / 卫生间 50 | 同左 | 一致 |
| 实体 ID 与归属键 | 排队隔离栏 1–8 归属键 `web:1r-1ld19ch` | 同左 | 一致 |
| 单位尺寸 | 排队隔离栏 5.9 × 0.5 m、垃圾桶 73 × 68 cm、大屏 6 × 0.55 m、讲台 74 × 50 cm、音箱 76 × 86 cm | 同左 | 一致 |
| 配方规则（params） | 用途=站立观演（`zone-standing`）、人均净面积 1、朝向 270 | 同左 | 一致 |

**这一层仍未验的项（如实记录，不算通过）**

1. **`excludedSlots` 没有可读回的对象**：本轮没有删除过被管理的槽位，规则里本就没有排除项，这一项**未验**（不是「通过」）。
2. **单条道路的 `purpose` / `widthM` 没在界面层读回**：界面只给出「11 条 · 183.4 m」的整体统计；私有表在 `scene_private` schema，PostgREST 只暴露 `public`，无法绕开产品直接查表——因此道路语义仍按「动线统计一致」记，不按「字段逐项一致」记。
3. **云端副本已按用户授权清理**（2026-12-05 晚，见「C7 追加」）：本轮验收产生的 2 个同名副本已删除，回收站保留 7 天可恢复；用户原有的项目与他人产物**未动**。

---

### C2 明细（子 Agent 交付，2026-12-05）

- **交付范围**：数量需求（人数 / 摊位数 / 席位数）从已确认需求经**一个**适配器进排布引擎；首批配方真的消费间距参数；旧配方的布局逐项不变。
- **主要文件**：`lib/outdoor-quantity-params.ts`（新，适配器 + 9 例）、`lib/outdoor-recipe-planning.ts`（+4 例）、`lib/event-recipes/types.ts`（`SPATIAL_PARAMS` 成为 recipeKey ↔ configKey 的唯一换算处）、`lib/event-recipes/formulas.ts`（`effectiveSpatialParams` / `effectiveAisles`）、`lib/event-recipes/zone-recipes.ts`（首批配方声明数量通道与间距参数）、`lib/event-recipes/layout/fill.ts`（gapX ← gapM、gapY ← rowGapM、中央通道 ← aisleM、内缩 ← insetM）、`lib/event-recipes/event-layout.ts`（引擎消费数量通道、按面积分配、写回规则 config）。
- **子 Agent 自报证据**：`npm --prefix frontend run test -- components/room-organizer/lib/event-recipes components/room-organizer/lib/outdoor-quantity-params.test.ts components/room-organizer/lib/outdoor-recipe-planning.test.ts --maxWorkers=2` → `Test Files 17 passed (17) / Tests 925 passed (925)`。
- **本会话复核**：合并 C5 接线后复跑 21 个定向文件 → `Test Files 21 passed (21) / Tests 254 passed (254)`；`NODE_OPTIONS=--max-old-space-size=8192 npm --prefix frontend run typecheck` 无 error TS。
- **边界**：C2 在途期间本会话只读、不写 `lib/event-recipes/**`；C2 收口后才在其文件上做 C5 接线（未并行改同一文件）。

---

### C7 追加（2026-12-05 晚：浅/暗色、3D 限制、云端副本清理）

**浅色 / 深色（V25 的一部分，已验）**

- 入口：左上账户按钮 → 「外观 ›」→「深色 / 浅色」（`account-menu.tsx` 的 `role="menu"` 飞层，`role="menuitemradio"` 三档：跟随系统 / 浅色 / 深色）。
- 实测：深色档 body 背景由 `rgb(255, 255, 255)` → `rgb(32, 34, 40)`，左栏与账户菜单随之换色；方案图层（2D 画布）在两档下**逐像素校验和相同**（`[2569104123, 4254002634, 0, 2922423239]`），即方案本身没有被主题改写。测完已恢复原来的「浅色」档。
- 结论：**通过**（控件不被遮挡、可触达；浅暗两档都渲染正常）。

**2D / 3D 同图：未能验（环境限制，不记通过）**

- 点「3D」切换后，应用给出明确兜底：「这台设备暂时打不开 3D 画面（浏览器没给 WebGL）。布置和保存都不受影响，切回 2D 继续也行。」
- 原因是本会话内置 Browser（Electron FilePanel）没有 WebGL 上下文，不是产品缺陷。切回 2D 后画布校验和回到切换前的值，说明 2D 画布未被破坏。

**窄屏（390×844）与 1440×900：方案已定，本轮未跑**

- 本会话 Browser 的视口固定 1280×720，`page.setViewportSize` 被运行时明确拒绝（「The viewport is fixed.」）。
- 可行方案：把应用放进同源 iframe（宽 390 / 高 844 与 1440×900），让页面按 iframe 尺寸走响应式断点，再截图核对控件是否被遮挡、是否可点、焦点是否可见。
- **未执行**，窄屏这一项仍是未验。

**云端副本清理（用户授权，已做）**

- 用户授权删除本轮验收产生的 2 个同名副本。
- 第 1 个：点删除 → 回执「已删除「新活动 12-05 16:50」，7 天内可在「最近删除」恢复。」
- 第 2 个：删除按钮被右侧卡片标题元素覆盖（`NotActionable: another element (strong ...) covers its center`），改用真实键盘触发（`locator.press('Enter')`）后删除成功，回执同上。
- 删除后项目列表：本机草稿（当前 · 本机 · 未上传）+ 用户原有的那张（「5 小时前更新」）+ 失效区里**非本会话**的「失效 · 本机备份 音乐节（配方验收）」。用户原有项目与他人产物**未动**。
- 注：删除前需 `page.evaluate(() => { window.confirm = () => true; })` 放行应用自己的确认框——运行时默认静默挡掉 confirm，点删除不生效。

**本轮仍未验的项（如实记录，不算通过）**

1. 市集比较卡的**浏览器实测**（C6 接线目前只有 jsdom 用例）。
2. 窄屏 390×844 与 1440×900。
3. 2D/3D 同图（内置浏览器没有 WebGL）。
4. Agent 聊天主路径（外部模型未授权付费调用）。
5. 性能夹具（§7.4 的 P95 目标）。
6. `excludedSlots` 读回；单条道路 `purpose` / `widthM` 读回（私有表不暴露）。
7. `npm run build` / `npm --prefix frontend run lint` / 全量 `test` / `test:theme` 的门禁结果（跑完回填）。

4. 界面弹出「另一台设备已保存这份活动（版本 13）。选一版，另一版会被丢掉。」——**没有点**「用我这版 / 用服务器那版」，保持两个版本都在。
5. 未做发布 / 外发 / 线上部署（§8.1 第 3 层未授权）。
**本轮改动的文件清单**（均未提交、未推送、未部署）

新增：`lib/event-recipes/road-reachability.ts`、`lib/event-recipes/road-reachability.test.ts`、`lib/event-recipes/candidates.ts`、`lib/event-recipes/candidates.test.ts`、`components/recipe-zone-controls.react.test.tsx`。
修改：`components/recipe-zone-controls.tsx`（撤销后控件不同步的缺陷修复）。本会话早前的 C0–C4 改动见各自明细。
他人未提交改动全程保留、未覆盖、未提交：`docs/DOC-MAP.md`、`docs/INDEX.md`、`package.json`、`AGENTS.md`、`docs/plans/2026-12-05-agent-context-packs-research-memory.md`、`supabase/functions/_shared/agent-runner.ts`、`lib/design-method-run.ts` 等。
未动：五处渲染/导出独占文件、两处几何基线文件、共享 schema、数据库迁移、根依赖。


---

### C7 追加 2（2026-12-05 晚 2：门禁三项归因、窄屏/桌面四档实测、WebGL 3D 通路）

**方法变更（先记，避免下轮又走弯路）**

- 上一轮记的「内置 Browser 视口固定 1280×720、同源 iframe 内应用不渲染」这条窄屏方案**走不通**（iframe 内 0 按钮 / 0 canvas / title 空）。
- 改用**仓库自带的 Playwright**（`frontend/package.json` devDependency `playwright@^1.64.1`，本机 `ms-playwright/chromium-1248`）起真实 Chromium：视口直接设 1440×900 / 390×844，`colorScheme` 切浅/暗，量的是应用自己的 DOM 与画布。夹具与脚本在 `frontend/.temp/v25/`（`narrow-probe.cjs`、`round4/5/6.cjs`、`report.json`、截图），不提交。
- 顺带解决 WebGL：Chromium 加 `--use-angle=swiftshader --enable-unsafe-swiftshader` 即可拿到 WebGL 上下文。

**V25 窄屏 / 桌面 × 浅暗色四档（已验）**

| 档位 | 视口 | 横向溢出 | 可见按钮 | 关键控件（可见 + 在视口内 + 未被遮挡） | body 背景 |
| --- | --- | --- | --- | --- | --- |
| 浅色 | 1440×900 | 无（bodyScrollW 1440 = clientW） | 71 | 账户中心 / 方案 / 2D-3D 切换 | `rgb(255, 255, 255)` |
| 深色 | 1440×900 | 无 | 62 | 同上 | `rgb(32, 34, 40)` |
| 浅色 | 390×844 | 无（bodyScrollW 390 = clientW，溢出元素 0 个） | 24 | 底部导航 总控/规划/素材/消息/账户 全部在视口内未被遮挡；3D 切换按钮在 (328, 562)、可见未被遮挡 | `rgb(255, 255, 255)` |
| 深色 | 390×844 | 无 | 24 | 同上 | `rgb(32, 34, 40)` |

- 结论：**窄屏与桌面在浅/暗两档下都无横向溢出，底部导航与 3D 切换可达**，V25 的「控件不被遮挡、可触达」成立。
- 键盘编辑：连续 12 次 `Tab`，桌面 **12/12** 焦点目标都在视口内且有可见焦点环（`outline: solid 2px`）；手机 12 个焦点目标里 **11 个**有焦点环，1 个是「搜地点」`input` 自身 `outline`/`box-shadow` 均为 none —— 该输入框**自身**没有焦点指示（外层是否另有焦点样式本轮未单独取证，记为**待查**，不算通过也不记缺陷）。

**2D / 3D 通路（部分通过）**

- 「内置 Browser 没有 WebGL」这一结论**成立且只是环境问题**：换到有 WebGL 的 Chromium 后，编辑器 3D 画布 `#sc-outdoor-viewport-3d` 拿到活着的上下文（`isContextLost()=false`），切换后按钮 `aria-pressed=true`、文案变「当前 3D 场景，点击切回 2D 平面」，**没有**出现「这台设备暂时打不开 3D 画面（浏览器没给 WebGL）」兜底。
- 只读 3D 查看器（`/view#s1=…`，应用自带「生成只读 3D 链接」产出）同样拿到 WebGL 上下文，**无控制台错误**，页面自述「只读 · 不可编辑」。
- **仍未验**：同一份「有内容方案」在 2D 与 3D 的逐项人工比对。原因如实记：① 有内容的那份活动只在内置 Browser（无 WebGL）；② 在 Playwright 里本机草稿为空，云端那张卡片显示「**他人编辑中**」（另有会话在编辑），按纪律**不抢占、不覆盖他人版本**（应用同时提示「另一台设备已保存这份活动（版本 13）」，**未点**「用我这版 / 用服务器那版」）；③ 用应用自带「生成只读 3D 链接」对当前活动编码出的是**空方案**（查看器显示「0 件物件 / 10 × 8 米」），不足以做同图比对。
- 顺带确认**没有产生外发副作用**：点「送出评审链接」被应用自身拒绝（「这份编号在账户里对不上已打开的项目，评审链接未生成。」），未生成任何评审链接；「生成只读 3D 链接」因 Electron 禁止写剪贴板，改为页面内展示链接文本，未发往任何地方。

**门禁三项（本轮新跑，逐项归因）**

1. **lint**
   - 当前工作树：`npm --prefix frontend run lint` → `✖ 2461 problems (4 errors, 2457 warnings)`（退出码 1），原始输出 `frontend/.temp/lint-out2.txt`。
   - HEAD 基线对照：`git worktree add .temp-baseline HEAD`（d44eabb7）+ node_modules junction，同一条命令 → `✖ 2423 problems (0 errors, 2423 warnings)`，原始输出 `frontend/.temp/lint-base.txt`。
   - 4 个 error **全部**落在 `frontend/components/room-organizer/lib/ground-materials.test.ts`（84/103/118/130 行，`@next/next/no-assign-module-variable`，写法是 `const module = await imageFixture();`）。该文件是**地面材质**那一摊（另一个会话）新增的**未跟踪**文件，与本轮 C0–C7 无关。
   - warning 规则分布（当前）：`import/order` 2195、`react-hooks/exhaustive-deps` 130、`@next/next/no-img-element` 52、`@typescript-eslint/no-floating-promises` 43、`no-console` 26、`@typescript-eslint/consistent-type-imports` 6。
   - 结论：**lint 门禁因他人在途文件未通过，不是本轮引入**；本轮不替他人改他的文件，也不为了刷绿去动全仓 import 顺序。
2. **build（静态导出）**
   - 当前工作树：`npm --prefix frontend run build`（先停 dev 服务避免 `.next` 抢占）→ **Failed to compile**，卡在 lint 阶段，同样是 4 个 `no-assign-module-variable`（当次落在 `app/global-error.react.test.tsx`，该文件随后被那个会话改写，现为 42 行；当前复跑 lint，错误落在 `ground-materials.test.ts`）。原始输出 `frontend/.temp/build-out.txt`。
   - HEAD 基线（同一台机器、同一命令、工作树切到 ce61a96b）→ `✓ Compiled successfully in 46s`，随后在「Linting and checking validity of types …」阶段 **build worker exited with code: 134（OOM）**——并行会话占内存导致的环境问题，不是代码问题。原始输出 `frontend/.temp/build-base.txt`。
   - 当前工作树**跳过 lint** 复跑（`npx next build --no-lint`，堆 4096 MB）→ **成功**：`✓ Compiled successfully in 15.4s` → `Checking validity of types` 通过 → `✓ Generating static pages (19/19)` → 静态导出完成，`frontend/out/index.html` 已产出，退出码 0（原始输出 `frontend/.temp/build-nolint.txt`）。**即：类型检查与静态导出链路本身是通的，`npm run build` 唯一被卡住的就是 lint 阶段那个他人在途文件。**
   - 结论：**build 门禁未按标准入口跑通**（标准入口会被 lint 阶段的他人在途 error 挡住）；跳过 lint 后编译、类型检查、静态导出全绿。卡点不指向本轮改动——本轮未改任何构建配置、依赖或 `next.config`，也未碰那 4 个 error 所在的文件（他人未跟踪文件，不替他改）。
3. **全量测试**
   - 前端：`npm --prefix frontend run test -- --maxWorkers=2` → `Test Files 5 failed | 1076 passed | 6 skipped (1087)`；`Tests 5 failed | 14460 passed | 141 skipped (14606)`，耗时 639 s。
   - 归因：在 HEAD 基线工作树上跑同样 5 个文件 → **全部同样失败**（`Test Files 3 failed (3) / Tests 3 failed | 80 passed (83)`，另两例同样 FAIL）。**这 5 项是仓库既有失败，与本轮改动无关。**
   - 主题测试：`npm --prefix frontend run test:theme` → `Test Files 1 passed (1) / Tests 8 passed (8)`（本轮未改样式，但门禁补跑）。
   - 根 `npm test` / `npm run test:serial`：本机**反复 OOM**（`FATAL ERROR: Committing semi space failed. Allocation failed - JavaScript heap out of memory`），与并行会话抢内存有关；本轮**未改**共享契约 / 数据库迁移 / Edge Function（根门禁按计划只在改共享契约后才必须跑），故不作为本轮结论，另开会话已在放宽根测试超时。

**性能夹具（§7.4，补记）**

- `frontend/components/room-organizer/lib/event-recipes/layout-perf.test.ts`：矩形 120×90 与凹形场地 × 100/250/500 摊位，真实 `fillExistingRecipeZones` 同步计算，每档 8 次，报 p50/p95/max，落盘 `frontend/.temp/perf-fixture.txt`。
- 实测（2026-12-05）：矩形 100→实跑 123 件 p50 66 ms / p95 73 ms；矩形 250→301 件 p50 156 / p95 165 ms；矩形 500→478 件 p50 168 / p95 188 ms；凹形 100→122 件 p50 188 / p95 227 ms；凹形 250→300 件 p50 225 / p95 236 ms；凹形 500→477 件 p50 260 / p95 276 ms。契约上限（facilities ≤ 2000）未被突破，**没有靠缩尺寸或吞件换数字**。
- 口径说明：§7.4 的「250 设施求解 P95 ≤ 500 ms」在**引擎求解侧**达标（250 档 p95 ≤ 236 ms）；「合法输入稳定到预览 P95 ≤ 800 ms」是**去抖 + 画面更新**的端到端值，**本轮未在浏览器里跑 20 轮改参计时**，不算通过。

**本轮仍未验 / 未做（如实记录，不冒充通过）**

1. 同一份**有内容**方案在 2D 与 3D 的逐项人工比对（原因见上；不抢占他人云端编辑权是刻意的选择）。
2. 市集比较卡与 Agent 聊天主路径的**浏览器实测**（外部模型本轮未授权付费调用；接线层只有 jsdom 用例）。
3. 「搜地点」输入框的焦点指示是否由外层承担。
4. §7.4 端到端「去抖 + 画面更新 P95」的浏览器计时。
5. `excludedSlots` 读回；单条道路 `purpose` / `widthM` 读回（私有表在 `scene_private`，PostgREST 只暴露 `public`）。
6. build 门禁整体通过、lint 门禁整体通过（受他人在途文件与环境 OOM 阻塞，非本轮引入）。
7. 根 `npm run check` / `npm test` / `npm run check:edge`：本轮未改共享契约 / 数据库 / Edge Function，按计划不在本轮必需范围；本机跑根测试因并发 OOM 未跑通，如实记未验。

**本轮新增证据文件（均在本机 `.temp/`，不提交）**

`frontend/.temp/v25/`（窄屏/3D 夹具、脚本、report.json、截图）、`frontend/.temp/lint-out.txt`、`lint-out2.txt`、`lint-base.txt`、`build-out.txt`、`build-base.txt`、`theme-out.txt`、`root-test-out.txt`、`root-test-serial.txt`、`perf-fixture.txt`。基线工作树 `.temp-baseline`（已切到 ce61a96b）用完清理。

回填格式：卡号、实际变更文件、对应V编号、命令与原始摘要、浏览器证据、mock范围、失败/未验、下一卡。不要写无证据完成百分比。

## 10. 可直接复制给实施 AI 的任务说明

```text
请接手《docs/plans/2026-12-05-parametric-layout-closure-plan.md》，先完整阅读，再按 C0→C1→C2→C3→C4/C5→C6→C7 实施并回填该文档 §9。

工作区 C:/Users/13266/.dsh/bot/workspace/Scendance2026。目标是完善已有排布引擎的参数、预览、报告、停车保存、手改保护和市集方案比较，不从零另写Demo。MCP明确不做。

先 git status 核对他人改动，尤其 use-outdoor-agent-workflow.ts 的设计方法工作。只改认领范围，同一文件串行；不覆盖未提交内容。复跑C0现有失败，不为通过测试取消规则合并。

预览不等于保存；几何通过不等于现场合规；本地mock不等于真实云验证。必须实际启动服务并在浏览器验收主路径、边界和保存读回。任何未完成项如实记录。

本任务说明不构成共享契约、数据库、独占文件、付费服务、提交、推送或部署授权。遇这些边界列出精确变更请求并等待确认，继续不受阻的卡；不能靠notes、本机旁路或删字段绕过。几何基线禁改。

完成后给出改动范围、测试原始输出、浏览器证据、未验项和下一步；更新同一份台账，不另起多份报告。未经我另行明确授权，不提交、不推送、不部署。
```
