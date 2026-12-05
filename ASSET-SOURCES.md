# 3D asset sources

Retrieved from the official 3DAssets.dev REST API on 2026-10-02. All GLB files are cached locally and are served from this project; runtime network access to the provider is unnecessary. Original files are unchanged.

The provider identifies these as AI-generated 3D models and licenses them under **CC0 1.0 Universal**. The API reports `attributionRequired: false`; no additional attribution text was returned. Source URLs and complete returned licence objects are retained in `assets/catalogue.json`.

| Role | Original asset | Local file | Bytes | Triangles | Size, X × Y × Z (m) |
| --- | --- | --- | ---: | ---: | --- |
| table | [Conference table module (Hotel and Resort Operations)](https://3dassets.dev/assets/hotel-and-resort-operations-conference-table-module-a6abb373) | `assets/models/table.glb` | 75548 | 1476 | 1.600 × 0.742 × 0.900 |
| chair | [Canteen stacking chair (Office Lobby and Building Facilities)](https://3dassets.dev/assets/office-lobby-and-facilities-canteen-stacking-chair-3440c7d8) | `assets/models/chair.glb` | 51616 | 1022 | 0.460 × 0.887 × 0.514 |
| laptop | [Convertible flip laptop (Computers and Desk Gadgets)](https://3dassets.dev/assets/computers-and-desk-gadgets-laptop-convertible-flip-068fe56f) | `assets/models/laptop.glb` | 75356 | 1692 | 0.329 × 0.213 × 0.255 |
| plant | [Studio Plant Pot (Tattoo and Piercing Studio)](https://3dassets.dev/assets/tattoo-and-piercing-studio-studio-plant-pot-7ee5b536) | `assets/models/plant.glb` | 40208 | 1036 | 0.810 × 1.672 × 0.854 |
| speaker | [PA Speaker on a Stand (Village Hall and Community Events)](https://3dassets.dev/assets/village-hall-and-community-events-pa-speaker-on-stand-7ffa787e) | `assets/models/speaker.glb` | 19788 | 412 | 0.724 × 1.809 × 0.693 |

Total download size: **262,516 bytes** (256.4 KiB); **5,638 triangles** across the five unique source models.

## Validation and placement

- Every file has a valid GLB 2.0 header with matching declared length, a JSON scene, and an embedded binary buffer.
- All accessors and buffer views were checked against byte ranges; index values were checked against vertex counts. All vertex components are finite, every primitive has a valid material, and triangle counts match the provider metadata.
- Bounds were recomputed from decoded quantized positions and the full default scene node transforms, and match the API within 1 mm.
- All assets use metres with **+Y up**. Their origin is at or within 0.02 mm of their base. Renderer code may subtract the actual Box3 minimum Y for exact placement.
- `KHR_mesh_quantization` is used. No Draco, meshopt, KTX2, remote image, or remote buffer dependency is required. Preserve the imported node transforms when cloning assets.
- The table contains open/close animations for its cable-box lid. The static default pose is suitable for this venue; animation playback is optional.

- **table**: 1.6 m 长边沿 X；桌面约 0.73 m，模型最高点 0.742 m 为线盒盖。保持默认闭合姿态；长桌建议沿 X 拼接。
- **chair**: 现代浅灰可叠椅，座面约 0.45 m；椅背位于 -Z，乘坐朝向 +Z。
- **laptop**: 银色机身、深色键盘与发光屏幕；屏幕位于 -Z，使用者侧在 +Z。放在桌面上方约 0.002 m。
- **plant**: 深色支架、白盆、绿色宽叶，含少量品红盆饰；叶片不需外部纹理。
- **speaker**: 含三脚支架，正面朝 +Z；舞台两侧布置时朝向观众区。

## Exact downloads

- **table**: [official metadata](https://3dassets.dev/api/v1/assets/hotel-and-resort-operations-conference-table-module-a6abb373) · [original GLB](https://cdn.3dassets.dev/assets/25917/v1/model.glb) · [license](https://creativecommons.org/publicdomain/zero/1.0/)
  - SHA-256: `85a08d3f62713c7c78df5a6974b2025b240fae163b795dd61ff1b7011c23f854`
- **chair**: [official metadata](https://3dassets.dev/api/v1/assets/office-lobby-and-facilities-canteen-stacking-chair-3440c7d8) · [original GLB](https://cdn.3dassets.dev/assets/26231/v1/model.glb) · [license](https://creativecommons.org/publicdomain/zero/1.0/)
  - SHA-256: `0ef21a9011a00e92766aa88fb434927ccbf85b47d4746c6e39228ca27e2f9813`
- **laptop**: [official metadata](https://3dassets.dev/api/v1/assets/computers-and-desk-gadgets-laptop-convertible-flip-068fe56f) · [original GLB](https://cdn.3dassets.dev/assets/38825/v1/model.glb) · [license](https://creativecommons.org/publicdomain/zero/1.0/)
  - SHA-256: `653437c34a05208daa868e46165843455099e01656d4da67c54183e67c78978a`
- **plant**: [official metadata](https://3dassets.dev/api/v1/assets/tattoo-and-piercing-studio-studio-plant-pot-7ee5b536) · [original GLB](https://cdn.3dassets.dev/assets/34557/v1/model.glb) · [license](https://creativecommons.org/publicdomain/zero/1.0/)
  - SHA-256: `a4ecf82c56717032ca0cb588d1664c3de7867971f2dce6a364a794a341b6df9a`
- **speaker**: [official metadata](https://3dassets.dev/api/v1/assets/village-hall-and-community-events-pa-speaker-on-stand-7ffa787e) · [original GLB](https://cdn.3dassets.dev/assets/35204/v1/model.glb) · [license](https://creativecommons.org/publicdomain/zero/1.0/)
  - SHA-256: `46083c231cbd4d24dd60ef7306f35577aea7c8b8f6b3f74b8fc4ea160b28106a`

## 2026-10-03 统一中文模型库

本次将原网站线上 234 项、精选本地 30 项、旧版样例 5 项及用户提供的 `model200` 279 项合并为 **529 个唯一模型**。同名项优先采用本次提供的文件；24 个截断文件从对应原站补齐，恢复后的开头与原文件逐字节一致。18 项新旧重叠模型恢复后哈希相同；旧线上库与旧版样例另有 1 项相同模型。

新模型逐项核对 `https://3dassets.dev/api/v1/assets/<slug>` 返回的 CC0 1.0 许可，记录于 [model200.json](assets/library/model200.json)。原始英文标题、原站链接、尺寸和 SHA-256 保留于 [merged.json](assets/library/merged.json)；中文名称和分类见 [labels.zh.json](assets/library/labels.zh.json)。完整对账与修复记录见 [merge-report.json](assets/library/merge-report.json)。

GLB 合计 48,104,156 字节。压缩包使用中文分类目录和文件名，附预览图、来源清单。复杂的巧克力工坊整场景保留文件，作为下载资源使用。新增 294 项可用模型已通过既有 RPC 登记，保留原有 234 项云资产身份；网页和 Agent 统一使用 528 项目录。超限整场景不进入可调用索引。实际发布与验证状态见 [整合验收](docs/archive/report/2026-10-09-中文模型库整合.md)。

## 2026-11-21 账户预设头像（Kenney Animal Pack）

账户中心的 10 张预设头像换为 Kenney 的 Animal Pack 动物头像，替换掉原先自绘的人物插画。矢量路径取自该包的 `Vector/round.svg`（5 列 × 2 行共 10 只），按表内网格逐只提取到 `frontend/public/assets/avatars/preset/01.svg`–`10.svg`：只做等比缩放、平移，并在 256×256 画布上补一层低饱和底色圆；Kenney 原始路径数据与配色未改动，不含位图，任意放大不糊。

- 来源：[Kenney Animal Pack](https://www.kenney.nl/assets/animal-pack)（作者 Kenney Vleugels，<https://www.kenney.nl>）
- 许可：**CC0 1.0 Universal**（公共领域奉献），允许商用、修改与再分发，署名非必需；随包 `License.txt` 原文见本地素材目录的 `animal-pack/License.txt`
- 溯源：本地原始素材来自用户桌面 `kenney/animal-pack/`；上述 10 个 ID 与动物的对应为 01 熊猫、02 兔子、03 企鹅、04 小猪、05 猴子、06 大象、07 长颈鹿、08 河马、09 鹦鹉、10 小蛇
- 未做的事：未改动 `Vector/` 里其余 7 个样式文件（square 与 round 的 outline / nodetails 变体），也未引入 UI 中尚未使用的第 11 张素材（该包 `PNG/` 下每套图形均为 10 只，已全部对应到预设）

## 2026-12-05 自然哑光铺地材质（ambientCG）

从 ambientCG 官方 API 取得 7 套 1K-JPG PBR 素材，整理为 8 款铺地表面：苔绿草地、暖灰方砖、浅灰混凝土、浅木色地板、细灰砾石、炭灰沥青、沙米地毯、炭灰地毯。两款地毯由同一 Carpet016 调色，共用法线与粗糙度，不引入第二套纹理风格。

- 原素材许可：[CC0 1.0 Universal](https://docs.ambientcg.com/license/)，允许商用、修改和将原文件随产品再分发；作者来源为 ambientCG，不代表其背书。
- 原素材 ID：`Grass001`、`Tiles038`、`Concrete034`、`WoodFloor051`、`Gravel043`、`Asphalt020S`、`Carpet016`。官方页面、下载地址、原包及原始通道 SHA-256、物理尺寸见 [sources.json](assets/ground-materials/sources.json)。
- 选材和风格参数见 [selection.json](assets/ground-materials/selection.json)；运行时静态资产、通道约定、逐文件尺寸与 SHA-256 见 [manifest.json](frontend/public/assets/ground/v1/manifest.json)。清单路径以自身目录为基准，不需要运行时连接素材供应商。
- 处理：色彩饱和度 0.78、对比度 0.88、偏移 15；地毯另做保留纹理的沙米/炭灰调色；粗糙度映射为 `0.72 + 0.28 × 原值`。贴图最长边 1024，保留原图宽高比；色图为 sRGB WebP，OpenGL 法线及粗糙度为无色彩空间数据、无损 WebP。材质为非金属、不透明，无几何位移。
- 尺度沿用源站厘米尺寸换算为米，方砖和混凝土保留 2:1 比例，不按分区大小拉伸纹理。[整套预览](frontend/public/assets/ground/v1/material-board.jpg)每格覆盖 4 × 4 m；[本地预览页](frontend/public/assets/ground/v1/index.html)需通过 HTTP 服务打开，可检查色彩/法线/粗糙度和 2/4/8 m 平铺范围。
- 接入状态：本地工作台分区已接入选材、90° 转向、恢复原地面及 2D/3D 米制平铺；本地保存与分享编解码覆盖可选 `groundSurface` 字段，2D/3D 画布截图与 2D 封面在贴图未就绪时拒绝生成。共享契约变更待人工 review，未部署、未验证真实云端保存与线上分享。贴图外观不证明现场已有铺装，也不定义平台厚度、承载、防滑或排水。
