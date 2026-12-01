# tools/geo · 高德地图基础服务调用层

把地址、坐标、地点检索、路线、IP 定位收在一个可测试的客户端里，给离线脚本与作业工具用。
**不是** Pages Function 的对外契约：浏览器侧仍走已有的 `functions/api/amap-geocode.ts`、`amap-place.ts`。
Key 取值顺序复用 `functions/api/amap-env.ts` 的 `amapKeyFromEnv`，没有第二套环境变量名。

## 覆盖情况

| 命令 | 服务 | 高德接口 | 状态 |
| --- | --- | --- | --- |
| `geocode` | 地理编码 | `v3/geocode/geo` | ✅ 路径与字段已实测（真 Key） |
| `regeocode` | 逆地理编码（含 AOI 属性） | `v3/geocode/regeo` | ✅ 路径与字段已实测（**不含面**） |
| `search` | 关键词地点搜索 | `v3/place/text` | ✅ 路径与字段已实测（真 Key） |
| `direction` | 路线规划（步行 / 驾车 / 骑行） | `v3/direction/{mode}` | ✅ 路径与字段已实测（真 Key，步行） |
| `ip` | IP 定位 | `v3/ip` | ✅ 路径与字段已实测（真 Key） |
| — | 公交路线 | `v3/direction/transit/integrated` | ❌ 要城市等额外参数、响应结构不同，未验证不落码 |
| — | 等时圈 / 单地点客群画像 / 多地点合并画像 / 个人地图 / 任务查询 | 高德空间分析那套 | ❌ 不在 Web 服务 v3 路径上，契约未确认，不落码 |

坐标：高德全线 **GCJ-02**，顺序 **`lng,lat`**（和百度的 `lat,lng` 相反）。

**AOI 面取不到**：2026-12-02 真 Key 实测，`regeocode` 的 `aois` 只回 `id` / `name` / `area`（米²）/ `type`，
`polygon` 三条全空——高德逆地理编码不给面。场地真实边界仍走百度那条链（`functions/api/baidu-aoi.ts`），
不要据这里的 `area` 反推形状。

## 用法

```bash
# 没 Key 时立刻报配置错误，不发请求
node tools/geo/cli.mjs geocode "杭州花家山庄"

# 配好 Key 再跑（Key 不回显）
node --env-file-if-exists=.env.local tools/geo/cli.mjs check
node --env-file-if-exists=.env.local tools/geo/cli.mjs geocode "杭州花家山庄" --city 杭州
node --env-file-if-exists=.env.local tools/geo/cli.mjs regeocode --lng 120.132272 --lat 30.223908 --aoi
node --env-file-if-exists=.env.local tools/geo/cli.mjs search "会展中心" --city 杭州 --offset 5
node --env-file-if-exists=.env.local tools/geo/cli.mjs direction --mode walking --from 120.13,30.22 --to 120.14,30.23
node --env-file-if-exists=.env.local tools/geo/cli.mjs ip --ip 1.1.1.1
```

代码里：

```ts
import { createAmapClient } from '../../tools/geo/amap-web.ts';

const amap = createAmapClient({ env: process.env });
const [hit] = await amap.geocode('杭州花家山庄', { city: '杭州' });
if (hit) console.log(hit.lng, hit.lat);
```

## 已验证 / 未验证

- **已验证（2026-12-02）**：五条路径用假 Key 实测，均返回
  `{"status":"0","info":"INVALID_USER_KEY","infocode":"10001"}` —— 路由存在、Key 在服务端校验；
  换成真 Key 后又逐条核过字段：
  - `ip`：`province`/`city` 字符串、`adcode` `"330100"`、`rectangle` `"左下;右上"`
  - `geocode`：`location` 是 `"lng,lat"`，`level` 回中文层级（实测 `"兴趣点"`），命中 `count: 1`
  - `regeocode`：`formatted_address`、`adcode`、`aois[].area` 与 `type` 正常；**`polygon` 恒空**
  - `search`：`count` 是字符串（`"57"`），`pois[].location` 顺序正确，`type`/`typecode` 齐全
  - `direction`：`route.paths[].distance`/`duration` 是字符串，`steps` 12 步，步行 4.81 km / 3,848 s 合理
  单测 19 项全绿，`npm run typecheck` 通过。
- **未验证**：`driving` / `bicycling` 两条路径（只有 walking 跑过）；`search` 翻页与 `types` 过滤；
  `regeocode` 的 `pois` 结构与 `streetNumber` 对象形态（本次样本没给街道）。
- **核字段的办法**：`--raw` 直接打印上游原始 JSON，不经过本地映射，例如
  `regeocode --lng 120.132272 --lat 30.223908 --raw`。
- **失败口径**：高德用 `status` 字符串表示成败（成功 `"1"`）。`status !== "1"`、缺 `status`、
  HTTP 非 2xx、非 JSON 网关页、超时，一律抛 `AmapApiError`，保留 `infocode`/`info`；
  只有成功响应才可能返回空列表（那才是真的「没搜到」）。

## 测试

```bash
npx vitest run tests/amap-geo.test.ts
```

全部用注入的 `fetchImpl`，不联网、不烧配额。
