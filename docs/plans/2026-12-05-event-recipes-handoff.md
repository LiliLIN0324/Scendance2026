# 活动配方布局（event-recipes）交接说明 · 给 Agent 线

> 日期：2026-12-05 ｜ 状态：引擎与规则层已在本地 main 落地（未推送）
> 这份文档是**参考材料**，不是评审请求。Agent 编排归你，我不动你的链路；
> 下面写清楚「现在有什么、怎么调、你接的时候会撞到什么」。
> 详细卡序看 `docs/plans/2026-12-05-grok-meetup-replication-execution-plan.md`（派工版，含台账与踩坑清单）。

## 一、为什么做这一段

12-01 那次真实导出是 4 个分区、26 件设施，「所属分区」一列全空，还有两个同名「折叠椅 1」。
也就是说产品能画红线、能摆散件，但没有「按活动需求把一块地切成区、再往区里成组摆件」的能力。
这一段补的是场地 → 可交付布局之间的空缺，与底图 / 地块识别无关，不碰 `lib/amap-base-layers.ts`。

## 二、现在有什么（都在 `frontend/components/room-organizer/lib/event-recipes/`）

| 文件 | 作用 |
| --- | --- |
| `types.ts`（R0 已有） | 类型契约：配方 / 组合 / 活动 / 实例 / 回执 |
| `catalog-roles.ts` | 角色 → 真实目录 id 唯一映射（21 个有件角色 + 8 个缺件） |
| `formulas.ts` | 有界公式求值（单键二元元组，深度 / 节点 / 取值都有上限） |
| `validate.ts` / `registry.ts` | 注册校验 + 内置注册表 + 活动识别（先长后短） |
| `definitions/` | 6 个组合、8 个分区配方、1 个活动（grok-meetup） |
| `recipe-layout.ts` | 组合填充：包络判位、槽位身份稳定、排除槽留洞、`recipeEnvelope` |
| `recipe-instance.ts` | 配方实例规则：序列化 / 刷新 / 手改接管 / 换配方退场 |
| `event-layout.ts` | 活动级布局：一句话 → 分区 + 设施 + 道路 + 回执 |

## 三、你会用到的三个入口

```ts
// 1）整场生成（你在 Agent 工具里最可能需要包的）
buildEventLayout({ plan, text, params?, excludedZones?, frontDeg? })
  => { plan, rules, report }
//   plan:  新的 SitePlanData（已含分区、设施、道路）
//   rules: Record<zoneId, SmartZoneRule>，pattern='recipe'，必须和 plan 一起落地
//   report: { activityId, zones[], roads[], assumptions[], gaps[], excluded[], capacity }

// 2）单区重算（用户改完一个区想重排时用）
computeRecipeZoneLayout(plan, zoneId, polygon, link, { previousRule?, maxFacilities? })
  => { plan, rule, stats, gaps }

// 3）规则清洗（从本机信封读回来时用，别自己再写一套）
parseRecipeRuleLink(value) / parseSmartZoneState(value, plan)   // 后者在 lib/smart-zone-layout.ts
```

`RecipeRuleLink` = `{ activityId, recipeId, frontDeg, binding: { id, version, params, variant?, seed } }`。
设施归属键是 `recipe:v1:<zoneId>:<slot>`，槽名符合 `RECIPE_SLOT_PATTERN`；`smart-zone-layout.ts`
已按 pattern 分派，`'recipe'` 已放行。

## 四、接的时候会撞到的四个坑（都是实测过的）

1. **`SitePlanData` 是 `zod.strictObject`**：新增顶层键会被本地读、`PUT /outdoor-plans`、分享编解码三处硬拒。
   所以规则**只能走 `smartZones` 本机信封**，不要往 plan 里塞新字段。
2. **别另建解析器**：`parseSmartZoneState` 对槽名 / 归属键 / 条件都做硬校验，我已经放了 `recipe`。
   你要是在 Agent 侧另写一份解析，刷新时会静默丢规则、且不报错。
3. **设施尺寸会被 `normalizePlanFacilityFootprints` 吸附到模型宽高比**：非等比写入第一次能看，
   刷新一次就漂。填充器按权威外廓生成，别手改尺寸比例。
4. **`frontDeg` 现在是全局假设 270°（朝内侧主道路）**，没有逐区推断人流方向。
   如果 Agent 侧本来就知道入口方位，传进来比默认值准。

## 五、我刻意没做的（避免越界，也避免假装完成）

- **没有接工作台的 Agent 工具入口**：`bridge.applyPlan` 目前只吃 plan，rules 得另走 canvas 的
  `smartZones` 通道；这条接线在你那条线上做更合适，我没动 `use-outdoor-agent-workflow.ts`。
- **铺装没落真材料**：道路只有中心线 + 宽度 + 回执，垫板 / 铺道板还没按矩形逐块落。
- **真机红线核对没做**：115,431 ㎡ 的 AOI → 30×35 m 草坪 这一步没在 3002 上走过。
  这件事跟你相关：场地边界现在是整场生成的输入真源，尺度错会放大成整套方案错。

## 六、如果你只要代码不要文档

本地 main 上四个提交：`7dc627dc`（R1+R2）、`10b65eb4`（R3）、`afb5a072`（R5）、`797b9f30`（台账）。
要独立分支比对，说一声，我把这四个提交摘成 `feat/event-recipes` 分支给你看 diff，不动 main。

## 七、验证状态

`event-recipes` 49 passed；`smart-zone-layout` + `outdoor-smart-zone-persistence` +
`outdoor-plan-canvas.smart-zones` 48 passed；前端 `tsc --noEmit` 0 错。
40×30 草坪 +「grok bot meetup 120 人」→ 6 分区 / 61 件 / 2 条道路，件全在区内、跨区零重叠、
分区互不重叠且都在边界内；缺件 `counter`、车辆入口缺依据都如实进 `gaps`。
