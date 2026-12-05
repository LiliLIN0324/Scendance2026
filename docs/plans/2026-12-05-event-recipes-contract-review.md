# 分区配方保存与道路角色契约审阅稿

日期：2026-12-05。状态：待用户 review，本稿没有修改共享契约或部署服务。

关联：[完整实施计划](2026-12-05-event-zone-recipes-plan.md) R3/R4。现有 SitePlan 是 strictObject，云端和分享统一解析它；只在本机保存配方会让跨端重排失去身份，notes 标记不能解决此问题。

## 拟修改文件与字段

`supabase/functions/_shared/site-plan.ts` 是唯一契约修改点；客户端和测试随后适配。无需新增数据库表、无需迁移，不增加根依赖。

1. `planZoneSemantics` 新增 `functional`，标签“功能区”。餐饮、手作等功能空间用此值，保持 `reserved` 的预留/保持畅通含义不变，不批量改历史数据。
2. `planRouteSchema` 新增可选 `purpose: 'road' | 'flow'`。`road` 是实体通路；`flow` 是分析路径。缺省严格保持旧路线行为，不推测旧路线已建成。
3. `planZoneSchema` 新增可选 `recipe`，固定如下结构；它是生成身份及上次自动布局基线，不是第二份业务设施列表。

```ts
{
  id: string;                 // 配方ID，1–100字符，kebab-case
  version: number;            // 正整数
  params: Record<string, number>; // 最多64项，有限值，绝对值<=1e6
  seed: number;               // 0–2147483647整数
  variant?: string;           // 1–100字符
  frontDeg: number;           // -360–360
  managed: Record<string, PlanFacility>; // 最多500槽，使用现有设施schema
  excludedSlots?: string[];   // 最多4000项，配方槽位语法
}
```

槽位正则：`/^(?:g\d+:[a-z][a-z0-9-]*|c:[a-z][a-z0-9-]*|p\d+)$/`。managed 中每项必须引用本区的 zoneId，allocationKey 必须等于 `recipe:v1:<zoneId>:<slot>`，实例ID不得在同一区基线里重复。引用已删除的设施允许留在基线，用于识别用户删除，不自动补回。

定义顺序通过独立 recipe 元数据 schema 与对现有 planFacilitySchema 的惰性引用解决，不从 frontend 导入类型到后端。设施仍只以 `facilities` 为正式业务实体；managed 只用于比对自动生成和手工接管，不计数/报价/导出。

## 客户端适配

- 本机 smartZones 规则与区内 recipe 元数据双向适配，写前统一从当前规则投影到方案，读回从 recipe 恢复规则。撤销与方案一起保存。
- 现有无 recipe 的智能分区规则仍沿用本机信封，旧方案不自动改写。
- 云端/分享返回带 recipe 时保留，不剥离；不能解析的配方版本保持实体可读并拒绝自动重排。
- 个人自定义定义仍默认本机私有；缺对应定义的设备可以看实体与身份，但不能悄悄换内置配方重排。个人定义同步另行实现权限能力。
- 旧客户端 strict 解析会拒绝新字段，因此新功能只在对应后端接受字段后启用云保存；旧客户端不允许先剥字段再覆盖方案。未部署时本地能力与真实云验证分别报告，不宣称已上线。

## 验证与兼容条件

实现后必须运行：旧SitePlan夹具无改动解析、新字段完整round-trip、未知字段拒绝、非法参数/版本/槽位/跨区归属拒绝、空基线与用户删除保留、读取云端/分享后规则恢复、一次撤销恢复元数据。再跑根类型检查、相关后端测试、前端类型检查与相关测试、Edge检查。

无需触及五处渲染/导出独占文件和两处禁改几何基线。若后续接线另需独占文件，另登记精确范围，本次review不覆盖。

本稿申请的是上述三个明确契约扩展及配套前后端适配/测试的实施，不包含部署、推送、公开资产或付费生成。生产旧客户端的兼容与发布验证不能由本地测试冒充。
