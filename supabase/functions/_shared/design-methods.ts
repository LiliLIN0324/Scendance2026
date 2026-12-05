/**
 * 设计方法库：把「专业判断」做成可检索、可加载、可留痕的方法卡。
 *
 * 分工（与仓库既定四层一致）：
 * - 方法层（本文件）：判断本轮是什么任务、缺什么事实、该按哪套步骤做、哪些事不能声称做到。
 * - 配方层：活动/分区/组合规则与排列参数，仍由 event-recipes 负责。
 * - 工具层：读写、校验、渲染、导出；方法只声明依赖，不授予权限。
 * - 项目事实层：当前场地、版本、锁定项、已确认需求；方法只读取，不另存一份。
 *
 * 三条硬口径：
 * 1. 常驻的只有目录（一句用途 + 何时用）。正文按需加载，不把 12 篇全文塞进每轮提示词。
 * 2. 方法版本在一轮任务开始时锁定；中途升级不混用，历史方案不被改写。
 * 3. 方法文字不产生权限。`load_method` 只回知识和能力边界，工具仍要按现有 load_tools / 监督规则获得。
 *
 * 本模块纯计算：不读 env、不发请求、不碰数据库，前后端可直接共用同一份注册表。
 */
import type { ToolPack } from './agent-tool-packs.ts';

export const DESIGN_METHOD_VERSION = '2026-12-05.1';

export const DESIGN_METHOD_IDS = [
  'M01', 'M02', 'M03', 'M04', 'M05', 'M06',
  'M07', 'M08', 'M09', 'M10', 'M11', 'M12',
] as const;
export type DesignMethodId = (typeof DESIGN_METHOD_IDS)[number];

/** 首批试点四个方法与扩展方法同一结构，只有成熟度不同。 */
export type DesignMethodStage = 'pilot' | 'extended';

export interface MethodInputSpec {
  key: string;
  label: string;
  /** 缺了会阻塞本轮决定，还是只降低置信度。 */
  blocking: boolean;
  source: 'user' | 'project' | 'venue' | 'tool';
}

export interface MethodOutputSpec {
  key: string;
  label: string;
  /** 接进哪条现有链路；空字符串表示只作判断说明，不落数据。 */
  sink: string;
}

export interface DesignMethod {
  id: DesignMethodId;
  /** 稳定的英文键：事件、测试和跨端共用以它为准。 */
  key: string;
  name: string;
  version: string;
  stage: DesignMethodStage;
  purpose: string;
  /** 用户真实会说的一句话，用来解释「什么时候会命中」。 */
  useWhen: readonly string[];
  /** 明确不该调用它的请求。 */
  notFor: readonly string[];
  requiredInputs: readonly MethodInputSpec[];
  steps: readonly string[];
  outputs: readonly MethodOutputSpec[];
  /** 方法依赖哪些工具包；这只是依赖声明，不是授权。 */
  toolPacks: readonly ToolPack[];
  toolNotes: string;
  /** 能力边界：哪些结论不能由这个方法宣布。 */
  boundaries: readonly string[];
  failure: readonly { when: string; action: string }[];
  example: { good: string; bad: string };
  source: string;
  license: string;
  /** 按需加载的正文；目录阶段不发送。 */
  body: string;
}

const SOURCE_NOTE = '幕景原创整理（2026-12-05）；结构借鉴 open-ai-canvas 的方法分层与入口分派，正文未复制其原文。';
const LICENSE_NOTE = '本仓库自有内容，随仓库许可；不引用第三方图片、色卡或评分数字。';

function method(card: DesignMethod): DesignMethod {
  return Object.freeze({
    ...card,
    requiredInputs: Object.freeze(card.requiredInputs.map(item => Object.freeze(item))),
    steps: Object.freeze([...card.steps]),
    outputs: Object.freeze(card.outputs.map(item => Object.freeze(item))),
    toolPacks: Object.freeze([...card.toolPacks]),
    boundaries: Object.freeze([...card.boundaries]),
    failure: Object.freeze(card.failure.map(item => Object.freeze(item))),
    useWhen: Object.freeze([...card.useWhen]),
    notFor: Object.freeze([...card.notFor]),
  });
}

export const DESIGN_METHODS: readonly DesignMethod[] = Object.freeze([
  method({
    id: 'M01', key: 'brief', name: '需求成稿', version: DESIGN_METHOD_VERSION, stage: 'pilot',
    purpose: '把「想办什么」变成这一轮能执行、能验收的设计依据，而不是一串形容词。',
    useWhen: ['第一次描述活动', '只说了气氛或感觉', '人数、场地、要不要签到还没定'],
    notFor: ['只改项目名', '只导出文件', '已有确认版只做局部微调'],
    requiredInputs: [
      { key: 'utterance', label: '用户原话', blocking: true, source: 'user' },
      { key: 'confirmed', label: '已确认的活动类型/人数/场地', blocking: false, source: 'project' },
      { key: 'exclusions', label: '明确不要的东西', blocking: false, source: 'user' },
    ],
    steps: [
      '把原话拆成五类：活动目标、必须项、禁止项、偏好、未知。偏好先不过早落成物件。',
      '人数分三个口径：到场总人数、同时在场人数、需要座位的人数。只填用户说过的那一个，其余记未知。',
      '只追问会改变本轮决定的缺项，一次不超过两条；能用现有场地事实推出的不反问。',
      '把禁止项写成排除清单，后续配方、质检和局部返修都要读同一份清单，不得重新加回。',
      '声明本轮产出属于候选、已应用、已保存、已导出中的哪一种，不提前承诺。',
    ],
    outputs: [
      { key: 'designBrief', label: '设计依据（目标/硬约束/待确认）', sink: 'briefInstruction 与任务卡' },
      { key: 'exclusions', label: '排除清单', sink: '配方填充与质检共用' },
      { key: 'factGaps', label: '未知事实', sink: '任务卡待确认项' },
    ],
    toolPacks: [],
    toolNotes: '本方法只整理已有事实；人数、库存、预算没有来源就保持未知，不调用工具补造。',
    boundaries: ['不能把历史案例的人数、预算搬成本次事实。', '不能把「不要签到」解释成「默认加一个轻签到」。'],
    failure: [
      { when: '关键事实互相矛盾（如 80 人却只有 20 个座位）', action: '并列两个口径并请用户确认，不自行取一个当真。' },
      { when: '用户拒绝回答', action: '按已知事实出概念候选，把未知写进待确认项，不阻塞整案。' },
    ],
    example: {
      good: '「你说轻松、能分享也能交流；人数还没定，我先按场地可容纳范围出一版关系候选，座位数标未确认。」',
      bad: '「已按 80 人发布会布置完毕。」（用户没说过 80 人）',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、先把句子分成五栏',
      '目标：这场活动要让参与者完成什么（听、聊、买、拍照、签到处识别身份）。',
      '必须项：缺了就不成立的东西（主舞台、签到、无障碍通路、品牌主视觉）。',
      '禁止项：用户明确说不要的（不要签到台、不要圆桌、不要红毯）。禁止项优先于任何模板默认值。',
      '偏好：轻松、专业、温暖、未来感。偏好要转成设计决定，不能直接变成装饰件。',
      '未知：人数、预算、库存、场地方限制。未知保持未知，不用「一般情况」补齐。',
      '二、人数的三种口径',
      '到场总人数 ≠ 同时在场人数 ≠ 座位数。站立交流、轮换场次、工作人员与观众要分开算；没有依据时只写「未确认」。',
      '三、追问的边界',
      '只问会改变本轮决定的两条以内。能从场地、已有方案、已确认需求推出的，不反问；问了也不影响结果的，不问。',
      '四、交付形态',
      '一页设计依据：三到五条硬约束、两条待确认、一句本轮先做什么。不要写成宣传文案。',
    ].join('\n'),
  }),
  method({
    id: 'M02', key: 'site-evidence', name: '场地证据', version: DESIGN_METHOD_VERSION, stage: 'extended',
    purpose: '分清「已经知道」「只是推断」「完全未知」，避免拿参考图或重建模型冒充测量。',
    useWhen: ['根据这份资料看看还缺什么', '不确定入口/尺寸/边界', '只有照片或重建模型'],
    notFor: ['已有实测平面且本轮只改布置', '纯文案或纯导出任务'],
    requiredInputs: [
      { key: 'boundary', label: '场地边界/红线', blocking: true, source: 'venue' },
      { key: 'scale', label: '米制尺度依据', blocking: true, source: 'venue' },
      { key: 'entrances', label: '入口位置与状态', blocking: false, source: 'venue' },
    ],
    steps: [
      '把证据分五级：实测、用户确认、模型推断、参考案例、未知。每条都带来源与时间。',
      '核对证据是否属于同一场地、同一版本；旧平面不能和新边界混用。',
      '重建模型的相对尺度只证明形状关系，不自动等于米制准确。',
      '只有本轮模型真的收到图片时，才能说「看过这张图」；能读到什么写什么，读不到的保持未知。',
      '补采清单只列影响当前任务的项，不生成整份测绘任务书。',
    ],
    outputs: [
      { key: 'siteFacts', label: '可用设计条件', sink: '场地事实与任务卡' },
      { key: 'conflicts', label: '来源冲突', sink: '待确认项' },
      { key: 'collection', label: '补采清单', sink: '下一轮任务' },
    ],
    toolPacks: ['research'],
    toolNotes: '联网检索只能补公开事实（地址、开放信息）；容量、承重、消防仍须现场或正式文件。',
    boundaries: ['不能从渲染图推断门宽、坡度、消防结论。', '不能声称已读取未随本轮发送的图片。'],
    failure: [
      { when: '证据版本冲突', action: '以最新且可追溯到同一场地的为准，另一份标废弃，不平均两者。' },
      { when: '关键尺度缺失', action: '先出关系候选并标「尺度未核」，不用常见尺寸补足。' },
    ],
    example: {
      good: '「边界来自你确认的红线；入口位置来自地图推断，未现场核对；舞台后场深度未知。」',
      bad: '「根据照片判断入口宽 6 米，消防通道满足要求。」',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、五级证据',
      '实测：有测量记录、坐标或现场确认。用户确认：用户明确说过并承担判断。模型推断：从图、模型或地图推出来的。参考案例：别人的场地，只能借方法。未知：没有来源。',
      '二、同一场地、同一版本',
      '旧版平面、另一个场地的照片、不同时期的入口状态不能拼在一起用。发现冲突时列出两份来源，指定哪份有效。',
      '三、图像与重建的边界',
      '重建模型能证明相对关系与遮挡，不能单独证明米制尺寸。图片分析只在图片确实随本轮请求送达时成立，且只报看得见的内容。',
      '四、补采清单',
      '只写「这项缺了会改变哪个决定」，例如「入口宽度未知 → 无法确定签到台离门距离」。',
    ].join('\n'),
  }),
  method({
    id: 'M03', key: 'program', name: '活动编排', version: DESIGN_METHOD_VERSION, stage: 'extended',
    purpose: '先安排发生什么，再安排摆什么；把活动过程映射成有用途、有行为、有相邻关系的分区。',
    useWhen: ['要有分享和交流，签到轻一点', '活动流程/环节/分区安排', '休息区别离主场太远'],
    notFor: ['只挪一件物料', '只改颜色或机位'],
    requiredInputs: [
      { key: 'program', label: '活动环节与时序', blocking: true, source: 'user' },
      { key: 'headcount', label: '人数口径', blocking: false, source: 'user' },
      { key: 'exclusions', label: '排除项', blocking: false, source: 'user' },
    ],
    steps: [
      '按到场、识别、等候、参与、交流、休息、离场逐段问「人在这里做什么」。',
      '把每段行为落到分区用途：必需区、条件触发区、可选区；能分时复用的写清时段。',
      '观众动线与工作人员/后勤动线分开算，不合并成一个「人流」。',
      '相邻与避让写关系：谁要靠近入口、谁要避开主声源、谁需要独立出口。',
      '调用现有活动/分区/组合三层配方登记表；缺件与现场条件依赖按登记表的真实状态写。',
    ],
    outputs: [
      { key: 'zoneNeeds', label: '分区需求与行为', sink: 'EventLayoutInput / recipeLayoutInput' },
      { key: 'adjacency', label: '相邻/避让关系', sink: '布局候选说明' },
      { key: 'capacityTarget', label: '容量目标（非实测）', sink: '任务卡待核实项' },
    ],
    toolPacks: ['outdoor'],
    toolNotes: '分区与设施必须由现有配方引擎生成；方法不写坐标，也不另造分区枚举。',
    boundaries: ['不能把「有分区色块」当成完成；没有真实物件或明确缺件就是未完成。', '不能为简洁删掉安全、法规与无障碍标识。'],
    failure: [
      { when: '场地放不下必需区', action: '按安全 > 可达 > 舒适 > 美观保序，写明砍了什么，不缩通道凑数。' },
      { when: '配方缺角色', action: '保持缺件状态并给替代候选；不拿普通物件冒充异形结构。' },
    ],
    example: {
      good: '「分享区靠主场、交流区在外侧、签到贴入口但不挡主通道；餐饮因场地不足改为条件区。」',
      bad: '「已生成 8 个彩色分区，活动编排完成。」',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、行为先于物件',
      '每个区先回答「人在这里做什么、停留多久、几个人同时做」。答不出来就不该有这一区。',
      '二、必需、条件、可选',
      '必需区缺了活动不成立；条件区取决于人数、天气、场地条件；可选区是加分项。三者不能混成一个清单。',
      '三、两条动线',
      '观众动线追求识别与少走回头路；工作人员与后勤追求不穿越观众区、能搬运。两条线共用道路时写清分时或分隔。',
      '四、复用现有配方',
      '活动配方决定要哪些区；分区配方决定区内组件、容量与通路；组合配方决定一桌多椅、摊位等组。方法只判断，不复制规则。',
      '五、完成口径',
      '必需组件落位 + 几何检查通过 + 目标连接存在 + 缺口如实记录，才算这一区可用。',
    ].join('\n'),
  }),
  method({
    id: 'M04', key: 'spatial', name: '空间推演', version: DESIGN_METHOD_VERSION, stage: 'pilot',
    purpose: '把「更开放/别挡路」变成有取舍的空间关系候选，再由确定性引擎落成实体与尺寸。',
    useWhen: ['交流区更开放但别挡去主场的路', '为什么这样排', '比较两种布置关系'],
    notFor: ['只改一个标签或颜色', '只导出', '已有方案只微调一件物料'],
    requiredInputs: [
      { key: 'boundary', label: '场地边界', blocking: true, source: 'venue' },
      { key: 'zones', label: '作用区与保留项', blocking: true, source: 'project' },
      { key: 'entrances', label: '已知入口/固定设施', blocking: false, source: 'venue' },
    ],
    steps: [
      '先写关系再写坐标：靠近、隔开、可见、可达、互不干扰，各自说明理由。',
      '提出少量真正不同的关系候选（通常 2 个）；只换配色或标题不算不同。',
      '候选交给现有配方与布局引擎生成实体、数量和校验结果，不先编精确坐标。',
      '容量从实体与净面积推导；目标人数与实际容量分列，不混报。',
      '超出空地时按安全 > 可达 > 舒适 > 美观取舍，写清砍了什么；不为通过检查降低通行净宽。',
    ],
    outputs: [
      { key: 'relations', label: '关系候选与理由', sink: '方案比较卡片' },
      { key: 'applied', label: '实体与校验结果', sink: '配方布局与 validate 回执' },
      { key: 'tradeoffs', label: '取舍说明', sink: '解释与任务卡' },
    ],
    toolPacks: ['outdoor'],
    toolNotes: '布局由配方引擎与 validate 产生；方法不能替代几何校验，也不能绕过锁定对象。',
    boundaries: ['不能把「看起来更宽敞」当成通道合格。', '不能用两个相同方案包装成 A/B。'],
    failure: [
      { when: '候选无法落位', action: '返回约束冲突（哪条通道/哪个边界），不静默缩小安全距离。' },
      { when: '只有一个可行关系', action: '如实交一个，不复制成两版。' },
    ],
    example: {
      good: '「A 把交流区放在主场侧后方，视线可达但不挡主通道；B 放在入口侧，进场即交流但会占用排队余量。」',
      bad: '「A 蓝色版、B 绿色版，布局不同。」',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、关系词汇',
      '靠近：共享人流或服务。隔开：声、味、安全或后勤冲突。可见：品牌或舞台需要被看见。可达：入口、出口、无障碍。互不干扰：排队不穿交流、后勤不穿观众。',
      '二、候选的差异',
      '每个候选至少改变一条关系，并说明代价。只改材质、配色、标题不构成布局候选。',
      '三、尺寸从哪来',
      '数量与占地来自目录真实尺寸与配方公式；净宽来自几何；容量来自实体与净面积。方法不提供「差不多」的数字。',
      '四、取舍顺序',
      '安全（疏散、跌落、净宽）不能让步；可达（入口、无障碍、连接）次之；舒适与美观在剩余空间内调整。',
    ].join('\n'),
  }),
  method({
    id: 'M05', key: 'style', name: '风格基准', version: DESIGN_METHOD_VERSION, stage: 'pilot',
    purpose: '把「像什么」翻译成颜色角色、材料、形体、疏密与图文层级，并说清哪些只能建议。',
    useWhen: ['保留品牌蓝但别像科技展厅', '轻松一点/高级一点', '统一主视觉与导视'],
    notFor: ['只改一个物件尺寸', '只需要导出'],
    requiredInputs: [
      { key: 'brand', label: '已确认品牌资产/色值', blocking: false, source: 'project' },
      { key: 'catalog', label: '可用物料与材质', blocking: false, source: 'tool' },
      { key: 'exclusions', label: '禁用项', blocking: false, source: 'user' },
    ],
    steps: [
      '先定颜色角色：主色、辅助色、强调色、背景/留白；每种颜色绑定一个载体与一个表面。',
      '品牌事实优先于参考案例。品牌色未确认时不猜色值，只写「取自已确认品牌资料」。',
      '再定材料倾向、形体语言、疏密与围合、图文层级；每条写成可执行的选择标准。',
      '分开空间动作与表现动作：减少连续围合是空间动作，调渲染色温是表现动作，不能混写。',
      '核对现有工具与资产能否执行；不能执行的只列建议，不声称已改材质或已出图。',
    ],
    outputs: [
      { key: 'styleRules', label: '一页视觉规则', sink: 'briefInstruction / 风格基准卡' },
      { key: 'affected', label: '受影响对象清单', sink: '局部改版与质检' },
      { key: 'unsupported', label: '只能建议的部分', sink: '任务卡状态' },
    ],
    toolPacks: ['fabrication'],
    toolNotes: '材质副本与参数化改色属于 fabrication 包；方法本身不改材质、不启动生成。',
    boundaries: ['不能用任意好看配色替代客户品牌。', '不能声称已应用材质、灯光或已生成效果图。'],
    failure: [
      { when: '参考案例与品牌冲突', action: '保留已确认品牌，把案例降为参考，说明冲突点。' },
      { when: '工具不支持该材质', action: '列入「只能建议」，不影响其余可执行项。' },
    ],
    example: {
      good: '「主色只出现在导视与主背板；交流区用低饱和织物和散点绿植降低围合感；渲染色温不在本轮执行范围。」',
      bad: '「整体改成奶油风，已换好所有材质。」',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、颜色角色而不是色卡',
      '每个颜色回答：用在哪类载体、落在什么表面、占多大面积、和谁相邻。没有载体的颜色不进入规则。',
      '二、品牌优先级',
      '已确认品牌 > 项目确认偏好 > 工作室默认 > 参考案例。案例只能提供方法，不能覆盖品牌事实。',
      '三、五种可执行规则',
      '色彩角色、材料倾向、形体语言、疏密与留白、图文层级。每条都要能被下一轮检查引用。',
      '四、空间与表现分开',
      '空间动作改变布局或物件；表现动作只改呈现。写清哪些是建议、哪些本轮能执行。',
    ].join('\n'),
  }),
  method({
    id: 'M06', key: 'material', name: '物料取舍', version: DESIGN_METHOD_VERSION, stage: 'extended',
    purpose: '先看能不能用，再看好不好看；区分数字模型可用、库存可用、采购已确认。',
    useWhen: ['没有这种座椅，能不能换成目录里现有的', '物料缺件/替代/报价'],
    notFor: ['纯风格讨论且不涉及具体物件', '只改机位'],
    requiredInputs: [
      { key: 'catalog', label: '目录与真实尺寸', blocking: true, source: 'tool' },
      { key: 'role', label: '对象用途与数量', blocking: true, source: 'project' },
      { key: 'stock', label: '库存/采购记录', blocking: false, source: 'project' },
    ],
    steps: [
      '先锁功能、尺寸与使用约束，再比较外观；不能用「类似款」替换点名结构。',
      '把状态分三档：数字模型可用、实物库存可用、采购已确认。三档不能互相冒充。',
      '替代候选写清影响的占地、容量、通道与风格，并重跑受影响区域校验。',
      '成本只在有可靠报价时计算；没有报价就写「未报价」。',
      '缺件继续记缺件，不让文字建议伪装成已存在的资产。',
    ],
    outputs: [
      { key: 'alternatives', label: '可替代候选', sink: '物料候选与清单' },
      { key: 'impacts', label: '占地/容量/风格影响', sink: '局部改版与质检' },
      { key: 'missing', label: '缺件与未报价', sink: '交付清单' },
    ],
    toolPacks: ['fabrication'],
    toolNotes: '目录检索与资产身份由现有 search_resources / 物料库给出；方法不编 assetId。',
    boundaries: ['不能编造云端资产 ID、价格或库存。', '不能把普通桌子当成客户点名的异形结构。'],
    failure: [
      { when: '找不到等价替代', action: '保留缺件并给外形/功能接近的建议，标「需确认」。' },
      { when: '替代改变容量', action: '重算并如实报容量变化，不沿用旧数字。' },
    ],
    example: {
      good: '「目录里没有这款弧形长凳；可用两条直凳拼接近似外形，但座位数从 12 降到 10，需你确认。」',
      bad: '「已换成同款长凳，库存充足。」（未查库存）',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、先硬后软',
      '功能（坐/陈列/隔断）、尺寸（占地与高度）、使用约束（承重、阻燃、户外）先过关，再看颜色与造型。',
      '二、三种可用',
      '数字模型可用只说明能进方案；库存可用说明现场拿得到；采购已确认说明有人下了单。交付材料必须分开写。',
      '三、替代的代价',
      '替代会改变占地、容量、通道或风格。改完必须重跑受影响区域，而不是只换名字。',
    ].join('\n'),
  }),
  method({
    id: 'M07', key: 'local-edit', name: '局部改版', version: DESIGN_METHOD_VERSION, stage: 'extended',
    purpose: '只动用户点名的作用区，保留锁定项、手工修改和无关区域，并说明需要重算什么。',
    useWhen: ['只改交流区，舞台和签到别动', '签到区往东移一点', '其他地方保留'],
    notFor: ['重做整场活动', '只需要出图或导出'],
    requiredInputs: [
      { key: 'target', label: '作用区/对象', blocking: true, source: 'user' },
      { key: 'preserve', label: '保留项与锁定项', blocking: true, source: 'project' },
      { key: 'planVersion', label: '当前方案版本', blocking: true, source: 'project' },
    ],
    steps: [
      '先确认作用范围：哪些区/物件可变，哪些必须原样，哪些依赖作用区需要重算。',
      '区分整体平移、区内重排与只改属性；没有明确距离时不伪造「精确移动」，用候选或澄清。',
      '只调用现有局部编辑与配方编辑；锁、手工调整、已删除项和共享道路按既有规则处理。',
      '应用前记录当前版本；应用后逐项核对无关区身份与内容未漂移。',
      '失败整体回滚，不部分静默应用；说明哪些下游图件/清单需要更新。',
    ],
    outputs: [
      { key: 'scope', label: '作用域与保留清单', sink: '本轮任务卡' },
      { key: 'diff', label: '局部变更与影响', sink: '方案比较与撤销快照' },
      { key: 'downstream', label: '需更新的图件/清单', sink: '图册与交付' },
    ],
    toolPacks: ['outdoor'],
    toolNotes: '修改走现有配方局部编辑与画布写守卫；方法只判定作用域和解释影响。',
    boundaries: ['不能保证「只改一处」却不检查依赖；共享道路、连接与容量可能随之变化。', '不能绕过锁定对象或覆盖用户手工修改。'],
    failure: [
      { when: '作用区含锁定对象', action: '保留锁定对象，报告无法完成的部分，不静默解锁。' },
      { when: '局部改动导致无关区漂移', action: '拒绝应用并指出漂移对象，回到作用域判定。' },
    ],
    example: {
      good: '「只调整交流区：区内 6 组座位移位，通道与舞台未动；交流区图件需重出，其余图沿用。」',
      bad: '「已优化整体布局。」（用户只说改交流区）',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、三层范围',
      '可变：用户点名的区或物件。保留：明确说别动的、锁定的、手工调整过的。依赖：与可变区共享道路、入口、容量或视图的对象。',
      '二、动作类型',
      '整体平移：区内所有实体一起动。区内重排：位置变、数量可能变。只改属性：名称、材质、宽度。三者影响不同，不能混说。',
      '三、应用前后',
      '应用前记版本；应用后对比无关区内容哈希。发现漂移就回滚，不做「大部分对了」的部分应用。',
      '四、下游',
      '涉及作用区的图件、清单和交付包需要更新；输入未变的才可复用。布局变化后旧确认身份失效。',
    ].join('\n'),
  }),
  method({
    id: 'M08', key: 'camera', name: '机位叙事', version: DESIGN_METHOD_VERSION, stage: 'extended',
    purpose: '让每张图回答一个问题：结构、到场识别、现场体验、重点细节，而不是四张同一角度。',
    useWhen: ['给客户四张图，讲清楚到场、整体和交流区', '机位怎么选'],
    notFor: ['不需要图件的纯数据修改', '没有方案时的空想机位'],
    requiredInputs: [
      { key: 'plan', label: '已选方案与版本', blocking: true, source: 'project' },
      { key: 'focus', label: '客户关注点/重点分区', blocking: false, source: 'user' },
      { key: 'cameras', label: '可用机位与遮挡', blocking: false, source: 'tool' },
    ],
    steps: [
      '给每张图分配唯一职责：总体结构、到场识别、现场体验、重点细节；重复职责的合并。',
      '选择能证明空间关系的机位：入口到主场的通路、交流区与主场的距离、重点物料的尺度。',
      '标出待检查的遮挡、视线高度与观察方向；不用夸张广角掩盖拥挤。',
      '只调用现有固定机位与图册；不能自由设相机时如实说明机位与任务是否匹配。',
      '每张图绑定同一方案版本；一张失败只重出该张。',
    ],
    outputs: [
      { key: 'shotSheet', label: '机位任务单', sink: '图册/交付包机位' },
      { key: 'coverage', label: '职责覆盖检查', sink: '质检与图册' },
      { key: 'limits', label: '拍不到的重点', sink: '任务卡状态' },
    ],
    toolPacks: [],
    toolNotes: '机位与出图由现有图册/导出链路执行；方法不改变相机参数，也不承诺视频产能。',
    boundaries: ['不能声称已自由设置相机或已出图。', '不能拿一张随便的图代替需要证明的通路。'],
    failure: [
      { when: '固定机位拍不到重点', action: '报告缺少的能力与替代视角，不硬凑。' },
      { when: '一张图失败', action: '只重出该张，不重做布局或整套图。' },
    ],
    example: {
      good: '「1 张俯视讲结构，1 张入口视角讲识别，1 张交流区视角讲距离，1 张品牌背板细节。」',
      bad: '「四张都是鸟瞰，角度稍微不同。」',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、四类职责',
      '总体结构：看清分区与动线关系。到场识别：从入口看得到什么。现场体验：人站在区内看到什么。重点细节：品牌、材质、主视觉的可读性。',
      '二、机位选择',
      '先问这张图要证明什么，再选位置与高度。遮挡、逆光、广角畸变都写进待检查项。',
      '三、版本与失败',
      '每张图对应同一方案版本。单张失败只重出单张；布局变了，相关图件才失效。',
    ].join('\n'),
  }),
  method({
    id: 'M09', key: 'visual', name: '视觉转译', version: DESIGN_METHOD_VERSION, stage: 'extended',
    purpose: '先确定与服务无关的视觉意图，再适配具体生成服务；布局、品牌与资产身份不被改写。',
    useWhen: ['基于确认方案做氛围图，布局和品牌不要变', '出效果图/参考图'],
    notFor: ['没有确认方案时的凭空生成', '不允许付费生成的场合'],
    requiredInputs: [
      { key: 'plan', label: '确认方案与版本', blocking: true, source: 'project' },
      { key: 'style', label: '风格基准', blocking: true, source: 'project' },
      { key: 'references', label: '可用参考输入', blocking: false, source: 'tool' },
    ],
    steps: [
      '先写服务无关的视觉意图：看什么、从哪里看、哪些必须保持、哪些允许变化。',
      '再适配具体服务的参考图数量、尺寸与控制能力；写清支持与不支持，不用「所有模型通用」。',
      '布局、品牌、资产身份与米制尺寸保持权威；生成图只作表达，不作尺寸依据。',
      '记录生成输入、方法/模型版本与参考来源；输出与原布局的核对项。',
      '收费生成先取得本次授权；超时先查原任务，不自动新建收费任务。',
    ],
    outputs: [
      { key: 'intent', label: '视觉意图', sink: '生成输入记录' },
      { key: 'inputs', label: '生成输入与版本', sink: '运行留痕' },
      { key: 'checks', label: '与原布局的核对项', sink: '质检' },
    ],
    toolPacks: ['fabrication'],
    toolNotes: '生成任务走现有受控接口与计费闸门；方法不授予生成、上传或外发权限。',
    boundaries: ['不能声称已读取未收到的参考图。', '不能用生成图反写真实尺寸或宣布通道合格。'],
    failure: [
      { when: '超时/结果未知', action: '查原任务并报告未知；不自动重发。' },
      { when: '服务不支持保持布局', action: '如实说明能力缺口，不把生成图当方案依据。' },
    ],
    example: {
      good: '「用已确认的交流区视角做一张氛围图；家具位置与品牌色不动，只探索光线与材质感觉。」',
      bad: '「生成了一张更宽敞的场地，按这张改布局。」',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、母版意图与平台派生分开',
      '母版：视角、主体、必须保持的布局与品牌。派生：服务要求的尺寸、参考图数量、提示词写法。',
      '二、能力清单',
      '每类服务单独写支持/不支持。不能保证保持布局的服务，只产出氛围参考，不产出「确认效果图」。',
      '三、失败与费用',
      '付费任务需本次明确授权。超时先按任务 ID 查原任务；结果未知就说未知。',
    ].join('\n'),
  }),
  method({
    id: 'M10', key: 'review', name: '方案质检', version: DESIGN_METHOD_VERSION, stage: 'pilot',
    purpose: '发现问题、定位对象、给出最小返修范围；未实现的检查保持「未检查」，不冒充通过。',
    useWhen: ['出给客户前检查一遍', '别整体重做，看看哪里有问题'],
    notFor: ['只需要导出', '没有任何方案时的空检查'],
    requiredInputs: [
      { key: 'plan', label: '当前方案与版本', blocking: true, source: 'project' },
      { key: 'brief', label: '需求依据与排除项', blocking: true, source: 'project' },
      { key: 'receipts', label: '确定性校验回执', blocking: false, source: 'tool' },
    ],
    steps: [
      '分五类检查：需求覆盖、几何违规、证据不足、视觉不一致、交付缺件。',
      '每条问题带证据、受影响对象（区/物件/产物）和应重跑的步骤；不写泛泛评价。',
      '只检查实际执行过的项；未实现或未运行的检查写「未检查」，不归入通过。',
      '控制样本不报问题；没有违规就明确说没有，不为显得专业而编。',
      '返修范围按依赖收窄：一张图失败不回退布局；缺物料不重跑收费生成。',
    ],
    outputs: [
      { key: 'findings', label: '问题与证据', sink: '任务卡问题清单' },
      { key: 'scope', label: '最小返修范围', sink: '下一轮指令' },
      { key: 'unchecked', label: '未检查项', sink: '状态回执' },
    ],
    toolPacks: [],
    toolNotes: '几何检查读现有 validate / planConflictIssues 回执；不替代现场、消防或结构审核。',
    boundaries: ['不能把创意评价当成几何合格。', '不能因为「看起来没问题」跳过未运行的检查。'],
    failure: [
      { when: '校验器不可用', action: '标「未检查」，不给通过结论。' },
      { when: '只坏一个产物', action: '只退该产物，不要求重做整案。' },
    ],
    example: {
      good: '「3 条问题：交流区东侧通道净宽 0.8 m（要求 1.2 m，受影响 R2）；签到台缺失（你要求保留）；俯视图未覆盖交流区。」',
      bad: '「整体感觉不够高级，建议全部重做。」',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、五类检查',
      '需求覆盖：用户要的有没有、不要的有没有混进来。几何：重叠、越界、净宽、连接。证据：尺寸/入口/容量有没有来源。视觉：风格规则与对象是否一致。交付：版本、图件、清单、缺件。',
      '二、通过 vs 未检查',
      '只有实际运行且无问题的类别才算通过；没运行、没数据、工具不支持的一律「未检查」。',
      '三、最小返修',
      '问题定位到对象或产物，返修只覆盖受影响范围。依赖没变的产物可复用；布局变了相关图件与确认身份失效。',
    ].join('\n'),
  }),
  method({
    id: 'M11', key: 'proposal', name: '客户提案', version: DESIGN_METHOD_VERSION, stage: 'extended',
    purpose: '围绕客户真正要决定的问题，用真实候选与差异讲清取舍，不编效果数据。',
    useWhen: ['把这版整理成客户能选的方案说明', '给客户汇报'],
    notFor: ['内部执行交底', '没有方案时的概念吹风'],
    requiredInputs: [
      { key: 'candidates', label: '真实候选与差异', blocking: true, source: 'project' },
      { key: 'images', label: '对应版本图件', blocking: false, source: 'project' },
      { key: 'unknowns', label: '未确认项', blocking: false, source: 'project' },
    ],
    steps: [
      '先列客户要决定的三件事（要哪版、接受哪些取舍、哪些还需确认）。',
      '有真实备选才做对比；差异来自实际布局/容量/物料，不靠文案制造。',
      '用真实取舍解释选择，不编转化率、施工承诺或预算节省。',
      '缺图、缺件、未核项照实写，不用漂亮文案盖住。',
      '客户版可以少技术细节，但不能改变事实；与编辑器共享同一确认版。',
    ],
    outputs: [
      { key: 'summary', label: '方案摘要', sink: '分享页/提案卡' },
      { key: 'diff', label: '真实差异', sink: '方案比较' },
      { key: 'decisions', label: '待客户决定项', sink: '跟进清单' },
    ],
    toolPacks: [],
    toolNotes: '分享与图册走现有链路；方法不另存一份与编辑器断开的提案真源。',
    boundaries: ['不能编造更高转化率、施工承诺或预算节省。', '不能把未确认版说成已确认。'],
    failure: [
      { when: '只有一个可行方案', action: '如实给一个，不包装成 A/B。' },
      { when: '缺关键图', action: '标缺图并说明影响，不用文字代替。' },
    ],
    example: {
      good: '「A 版交流更集中、座位少 8 个；B 版保留更多通道、交流分散。两版品牌与舞台一致，预算均未报价。」',
      bad: '「A 版预计提升 30% 参与度。」',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、围绕决定组织',
      '客户不是来读设计说明，是来选方案。先给要决定的事，再给依据。',
      '二、真实差异',
      '差异必须能指到具体对象：座位数、通道宽度、分区位置、物料身份。',
      '三、事实边界',
      '效果数据、施工周期、预算节省没有来源就不写。缺项照实列，不用「预计」「有望」把未知包装成收益。',
      '四、与编辑器同一版',
      '提案引用图件与数据必须来自同一确认版；方案改了，旧提案里的差异说明与图件一起失效。',
    ].join('\n'),
  }),
  method({
    id: 'M12', key: 'handover', name: '执行交接', version: DESIGN_METHOD_VERSION, stage: 'extended',
    purpose: '把确认版送到正确的人手里：同一事项一个状态，草案不冒充确认版。',
    useWhen: ['整理成执行团队能核对的交付材料', '打包/交接/清单'],
    notFor: ['方案尚未确认就想出正式包', '只需要客户提案'],
    requiredInputs: [
      { key: 'version', label: '确认版身份与指纹', blocking: true, source: 'project' },
      { key: 'bom', label: '物料/尺寸/来源', blocking: true, source: 'project' },
      { key: 'files', label: '图件与清单', blocking: false, source: 'project' },
    ],
    steps: [
      '核对确认版身份：方案指纹与确认记录一致才可出正式包；布局已变则旧确认失效。',
      '把事项分四类：模型内容、采购待确认、现场待核对、缺失文件；同一事项只保留一个状态。',
      '复用现有 manifest、缺件标记、产物复用与 CSV；不另造第二套 ZIP 或报价系统。',
      '分别报告：本地文件已生成、云端已保存、对方已收到；三者不互相冒充。',
      '失败只返修对应产物，不重做整案；缺报价就不写含报价。',
    ],
    outputs: [
      { key: 'manifest', label: '交付清单', sink: 'delivery-package / release bundle' },
      { key: 'gaps', label: '缺件与风险摘要', sink: '交付状态卡' },
      { key: 'receipts', label: '生成/保存/送达回执', sink: '状态回执' },
    ],
    toolPacks: [],
    toolNotes: '打包、导出、上传走现有交付链路与权限闸门；方法不授予外发权限。',
    boundaries: ['不能把草案称为确认版。', '不能声称云端已保存或对方已收到而未取得回执。'],
    failure: [
      { when: '确认身份过期', action: '阻止正式包，提示重新确认后生成。' },
      { when: '单个产物失败', action: '保留其余产物，只重出失败项并标不完整。' },
    ],
    example: {
      good: '「确认版 v1.2 指纹一致；包内含平面图、物料清单、机位图；报价未提供，包内不含报价。」',
      bad: '「已发送给执行团队。」（只生成了本地文件）',
    },
    source: SOURCE_NOTE, license: LICENSE_NOTE,
    body: [
      '一、确认身份',
      '正式包必须绑定确认时的方案指纹。任何布局修改都会改变指纹；旧确认不能直接复用。',
      '二、四类状态',
      '模型内容：方案里有。采购待确认：有需求没订单。现场待核对：需要人到现场确认。缺失文件：还没生成。',
      '三、回执分开',
      '本地生成、云端保存、对方收到是三个不同事实，各自有回执才敢说。',
    ].join('\n'),
  }),
]);

export const DESIGN_METHOD_BY_ID: Readonly<Record<DesignMethodId, DesignMethod>> = Object.freeze(
  Object.fromEntries(DESIGN_METHODS.map(item => [item.id, item])) as Record<DesignMethodId, DesignMethod>,
);

export function methodById(id: string): DesignMethod | null {
  return (DESIGN_METHOD_BY_ID as Record<string, DesignMethod | undefined>)[id] ?? null;
}

/** 目录只写一句用途和一句何时用：常驻提示词的体积上限由测试钉住。 */
export function renderMethodCatalog(methods: readonly DesignMethod[] = DESIGN_METHODS): string {
  return [
    '设计方法按需加载：默认只给目录；需要时调用 load_method 取正文。方法只提供判断与检查顺序，不授予任何工具权限。',
    ...methods.map(item => `- ${item.id} ${item.name}（${item.stage}）：${item.purpose}`),
    '简单请求（改名、只导出、只挪一件）不加载方法；加载了也不代表已执行。',
  ].join('\n');
}

/* ------------------------------------------------------------------ */
/* 本轮任务判定                                                        */
/* ------------------------------------------------------------------ */

export type DesignTaskKind =
  | 'rename' | 'export' | 'local-edit' | 'style' | 'brief' | 'program'
  | 'spatial' | 'site-evidence' | 'material' | 'camera' | 'visual'
  | 'review' | 'proposal' | 'delivery' | 'question';

export interface TurnScope {
  mode: 'none' | 'local' | 'full';
  /** 文本里点名的分区名（与现有方案同名才算）。 */
  zoneNames: string[];
  /** 明确不要的东西。后续配方与质检都读这一份。 */
  excluded: string[];
  /** 明确要保留的东西。 */
  preserved: string[];
  /** 用户是否用「只…」把范围收窄。 */
  narrowed: boolean;
}

export interface MethodSelectionInput {
  instruction: string;
  brief?: string;
  /** 当前是否已有方案（有区/件/路）。 */
  hasPlan: boolean;
  planZoneNames?: readonly string[];
  hasVenueBoundary?: boolean;
  hasMeasuredScale?: boolean;
  hasLockedItems?: boolean;
  attachedImages?: number;
  /** 项目里已确认的品牌/风格事实。 */
  hasBrandFacts?: boolean;
  online?: boolean;
}

export interface SelectedMethod {
  id: DesignMethodId;
  version: string;
  reason: string;
}

export interface MethodSelection {
  task: DesignTaskKind;
  methods: SelectedMethod[];
  /** 相关但本轮没加载的方法：模型可以按需 load_method。 */
  queued: SelectedMethod[];
  scope: TurnScope;
  factGaps: string[];
  versionStamp: string;
  /** 能力边界的一句话，随本轮一起给模型，防止它把方法当权限。 */
  notice: string;
}

const RENAME = /(?:改|换|重命名|重设)(?:一下)?(?:项目|活动|方案|设计)?(?:的)?名(?:字|称)?|(?:项目|活动|方案)(?:名|名字|名称)(?:改|换|叫)/;
const EXPORT = /^(?:把|将)?(?:这|本|当前)?(?:版|方案|图|清单)?\s*(?:导出|下载|另存|生成(?:个)?(?:zip|压缩包|交付包|文件))/i;
const LOCAL_ONLY = /只(?:改|动|调|调整|修改|挪|移|换|收拾|重排|重做)|(?:其他|其余|别处|别的地方)(?:都|全部)?(?:别|不要|保持|保留|不动)|(?:舞台|签到|入口|品牌|主视觉)(?:和|与|、)?(?:签到|舞台|入口|品牌)?(?:别|不要)动/;
const STYLE = /风格|调性|氛围|配色|颜色|色系|品牌|视觉|主视觉|高级|轻松|温暖|冷一点|科技感|国潮|极简|文艺|活泼|庄重|奶油|侘寂/;
const CAMERA = /机位|镜头|四张图|三张图|出图|效果图|视角|从(?:入口|门口|远处|高处)看|俯视|鸟瞰|特写/;
const MATERIAL = /物料|座椅|桌椅|帐篷|展架|展位|库存|报价|采购|替代|换成|没有这种|目录里|异形/;
const REVIEW = /质检|检查|复核|有没有问题|哪里有问题|出给客户前|别整体重做|挑错|审一遍|核对一下|帮我核对|查一遍/;
const PROPOSAL = /客户(?:能|版|提案|说明|看|汇报)|提案|汇报|讲给客户|给客户/;
const DELIVERY = /交付|执行团队|施工|交接|打包|正式包|压缩包|清单给/;
const SITE = /场地(?:资料|信息|证据|条件)|缺什么(?:信息|资料)|平面图|测量|红线|入口在哪|尺寸不确定|尺度/;
const PROGRAM = /签到|交流|分享|舞台|分区|动线|人流|休息|市集|发布会|流程|环节|餐饮|座位|参会|观演|摊位/;
const SPATIAL = /开放|挡(?:路|住)|挡不挡|靠近|隔开|朝向|动线|通道|关系|更松|更宽|拥挤|摆得开|布局/;
const VISUAL = /氛围图|参考图|生成(?:一张|几张|效果)|渲染|出图|视觉稿/;
const FULL_DESIGN = /(?:办|做|搞|设计|布置|规划|摆|安排)(?:一|个|一场|一下|这|整)|方案|新建|从头/;

/** 中文分区名在句子里的出现位置：只认已存在的分区名，不凭「区」字猜。 */
function namedZones(text: string, zoneNames: readonly string[]): string[] {
  const hits: { name: string; at: number }[] = [];
  for (const name of zoneNames) {
    const trimmed = name.trim();
    if (trimmed.length < 2) continue;
    const at = text.indexOf(trimmed);
    if (at < 0) continue;
    // 「舞台和签到台别动」里的舞台是保留项，不是本轮作用区。
    const before = text.slice(Math.max(0, at - 8), at);
    if (/(?:保留|别动|不要动|不许动|保持原样|锁定|原样保留)(?:[^，。；;！!？?\n]{0,4})?$/.test(before)) continue;
    const after = text.slice(at + trimmed.length, at + trimmed.length + 12);
    if (/^[^，。；;！!？?\n]{0,8}(?:别动|不要动|不许动|保留|不动|保持原样)/.test(after)) continue;
    hits.push({ name: trimmed, at });
  }
  return hits.sort((a, b) => a.at - b.at).map(hit => hit.name);
}

/**
 * 排除项只认「否定词 + 具体场地物件」，不把「不要像正式会议」这种比喻当成排除。
 * 名单与配方角色同名，便于后续质检直接比对。
 */
const EXCLUDABLE = [
  '签到台', '签到区', '签到', '舞台', '主舞台', '背景板', '红毯', '圆桌', '长桌',
  '座椅', '椅子', '音响', '灯光', '餐饮', '休息区', '摊位', '展位', '拱门', '花艺',
];

function excludedItems(text: string): string[] {
  const found: string[] = [];
  for (const noun of EXCLUDABLE) {
    const pattern = new RegExp(`(?:不要|不需要|不用|别|取消|去掉|不设|不做|无需)[^，。；;！!？?\\n]{0,8}${noun}`);
    if (pattern.test(text) && !found.some(item => item.includes(noun))) found.push(noun);
  }
  return found;
}

function preservedItems(text: string): string[] {
  const found: string[] = [];
  for (const noun of EXCLUDABLE.concat(['入口', '品牌', '主视觉', '舞台', '签到'])) {
    const pattern = new RegExp(`(?:保留|别动|不要动|不许动|保持原样|锁定|原样保留)[^，。；;！!？?\\n]{0,8}${noun}|${noun}[^，。；;！!？?\\n]{0,4}(?:别动|不要动|保留|不动)`);
    if (pattern.test(text) && !found.includes(noun)) found.push(noun);
  }
  return found;
}

function factGaps(text: string): string[] {
  const gaps: string[] = [];
  const hasHeadcount = /(\d{1,5})\s*(?:人|位|名|个观众|个嘉宾)/.test(text);
  if (!hasHeadcount) gaps.push('人数未确认：到场/同时在场/座位三口径都还没定');
  if (/(预算|费用|花多少)/.test(text) && !/[¥￥]\s*\d|\d+(?:\.\d+)?\s*(?:元|万|千)/.test(text)) gaps.push('预算只有意向，没有可用数字');
  if (/(库存|现货|有几[个把张套])/.test(text) && !/(?:库存|现货)\s*\d+/.test(text)) gaps.push('库存未核对');
  if (/(报价|价格|多少钱)/.test(text) && !/[¥￥]\s*\d|\d+(?:\.\d+)?\s*(?:元|万)/.test(text)) gaps.push('没有可靠报价');
  if (/品牌/.test(text) && !/#[0-9a-fA-F]{3,8}|潘通|Pantone|色值|品牌手册/.test(text)) gaps.push('品牌色值/规范未提供');
  return gaps;
}

function pushUnique(list: SelectedMethod[], item: SelectedMethod): void {
  if (!list.some(existing => existing.id === item.id)) list.push(item);
}

function pick(id: DesignMethodId, reason: string): SelectedMethod {
  return { id, version: DESIGN_METHOD_BY_ID[id].version, reason };
}

/**
 * 本轮该加载哪些方法。纯规则：显式点名优先，其次按任务形态；最多加载 3 篇正文，
 * 其余相关方法进 queued，由模型用 load_method 自取。判错不致命，也不扩大工具权限。
 */
export function selectDesignMethods(input: MethodSelectionInput): MethodSelection {
  const text = `${input.instruction}\n${input.brief ?? ''}`.trim();
  const zones = namedZones(text, input.planZoneNames ?? []);
  const excluded = excludedItems(input.instruction);
  const preserved = preservedItems(input.instruction);
  const narrowed = LOCAL_ONLY.test(input.instruction) || /只(?:改|动|调|调整)/.test(input.instruction);
  const scope: TurnScope = {
    mode: narrowed && input.hasPlan ? 'local' : input.hasPlan ? 'local' : 'full',
    zoneNames: zones,
    excluded,
    preserved,
    narrowed,
  };
  if (!input.hasPlan) scope.mode = 'full';

  const methods: SelectedMethod[] = [];
  const queued: SelectedMethod[] = [];
  let task: DesignTaskKind = 'question';

  if (RENAME.test(input.instruction) && !FULL_DESIGN.test(input.instruction)) {
    task = 'rename';
  } else if (EXPORT.test(input.instruction.trim()) && !STYLE.test(input.instruction) && !LOCAL_ONLY.test(input.instruction)) {
    task = 'delivery';
    pushUnique(methods, pick('M12', '导出/交付只核对版本与清单，不重算布局'));
    pushUnique(queued, pick('M10', '交付前可先质检，但导出本身不触发布局检查'));
  } else if (REVIEW.test(text)) {
    task = 'review';
    pushUnique(methods, pick('M10', '请求是检查/复核，先质检再决定返修范围'));
    if (LOCAL_ONLY.test(text)) pushUnique(methods, pick('M07', '同时收窄了作用区，按局部改版处理'));
    pushUnique(queued, pick('M04', '质检发现问题且涉及空间关系时再加载'));
  } else if (narrowed && input.hasPlan) {
    task = 'local-edit';
    pushUnique(methods, pick('M07', '用户用「只…」收窄范围，先锁作用域'));
    if (excluded.length) pushUnique(methods, pick('M03', '同时给了排除项，分区需求需重新核对'));
    if (SPATIAL.test(input.instruction)) pushUnique(methods, pick('M04', '局部调整会改变空间关系与容量'));
    pushUnique(methods, pick('M10', '局部改版后只重查受影响区域'));
    pushUnique(queued, pick('M08', '涉及作用区的图件可能需要更新'));
  } else if (SITE.test(text) && !input.hasMeasuredScale) {
    task = 'site-evidence';
    pushUnique(methods, pick('M02', '场地尺度或证据不完整，先分清已知与未知'));
    if (SPATIAL.test(text)) pushUnique(queued, pick('M04', '有可用边界后再推演关系'));
  } else if (MATERIAL.test(text) && !STYLE.test(text)) {
    task = 'material';
    pushUnique(methods, pick('M06', '请求涉及物料替代/库存/报价'));
    pushUnique(queued, pick('M10', '替换后需重查受影响区域'));
  } else if (VISUAL.test(text) && input.hasPlan) {
    task = 'visual';
    pushUnique(methods, pick('M09', '要做效果/氛围图，先定视觉意图与服务适配'));
    pushUnique(queued, pick('M05', '没有风格基准时先补一页规则'));
  } else if (CAMERA.test(text) && input.hasPlan) {
    task = 'camera';
    pushUnique(methods, pick('M08', '请求是机位/图册叙事'));
    pushUnique(queued, pick('M10', '图件出完再查覆盖与版本'));
  } else if (PROPOSAL.test(text) && input.hasPlan) {
    task = 'proposal';
    pushUnique(methods, pick('M11', '整理成客户能选的说明'));
    pushUnique(queued, pick('M10', '提案前先确认没有未修问题'));
  } else if (DELIVERY.test(text) && input.hasPlan) {
    task = 'delivery';
    pushUnique(methods, pick('M12', '执行交接按确认版与清单处理'));
    pushUnique(queued, pick('M10', '正式包前核对问题清单'));
  } else if (STYLE.test(text) && input.hasPlan && !PROGRAM.test(input.instruction)) {
    task = 'style';
    pushUnique(methods, pick('M05', '请求是风格/品牌，不改布局'));
    if (!input.hasBrandFacts) pushUnique(queued, pick('M01', '品牌事实缺失时先补需求依据'));
  } else if (input.hasPlan && LOCAL_ONLY.test(input.instruction)) {
    task = 'local-edit';
    pushUnique(methods, pick('M07', '已有方案且只动局部'));
    pushUnique(methods, pick('M10', '改完只查受影响区域'));
  } else if (FULL_DESIGN.test(text) || PROGRAM.test(text) || (!input.hasPlan && text.length > 0)) {
    task = input.hasPlan ? 'program' : 'brief';
    pushUnique(methods, pick('M01', '需求刚开始成形，先分清事实/偏好/未知'));
    if (PROGRAM.test(text)) pushUnique(methods, pick('M03', '涉及活动环节与分区安排'));
    if (SPATIAL.test(text) || PROGRAM.test(text)) pushUnique(methods, pick('M04', '需要空间关系与取舍'));
    if (STYLE.test(text)) pushUnique(queued, pick('M05', '有风格词，布局定后再定视觉规则'));
    pushUnique(queued, pick('M10', '提交客户前再质检'));
  } else if (STYLE.test(text)) {
    task = 'style';
    pushUnique(methods, pick('M05', '只有风格词，先转成设计规则'));
  } else {
    task = 'question';
  }

  // 正文最多 3 篇：超出的移到 queued，保持顺序与理由。
  while (methods.length > 3) {
    const moved = methods.pop();
    if (moved) queued.unshift(moved);
  }

  const versionStamp = methods.length
    ? methods.map(item => `${item.id}@${item.version}`).join('+')
    : 'none';
  const notice = methods.length
    ? '方法只提供判断与检查顺序；工具权限、写入、收费、外发仍按现有闸门。未执行的检查不得写成通过。'
    : '本轮未加载设计方法：简单请求直接执行，不要把方法或专业建议当作已执行结果。';

  return {
    task,
    methods,
    queued: queued.filter(item => !methods.some(loaded => loaded.id === item.id)).slice(0, 4),
    scope: { ...scope, zoneNames: [...zones], excluded: [...excluded], preserved: [...preserved] },
    factGaps: factGaps(text),
    versionStamp,
    notice,
  };
}

/**
 * 本轮方法正文：只渲染已选方法，带版本戳和能力边界。
 * 不包含 queued 的正文，队列只给一句目录。
 */
export function renderMethodBriefing(selection: MethodSelection, registry: readonly DesignMethod[] = DESIGN_METHODS): string {
  if (!selection.methods.length) return selection.notice;
  const byId = new Map(registry.map(item => [item.id, item]));
  const blocks: string[] = [
    `本轮设计方法（版本锁定 ${selection.versionStamp}；一轮内不换版本）：`,
  ];
  for (const selected of selection.methods) {
    const card = byId.get(selected.id);
    if (!card) continue;
    blocks.push(
      `【${card.id} ${card.name} v${card.version}】${selected.reason}`,
      card.body,
      `边界：${card.boundaries.join('；')}。`,
    );
  }
  blocks.push(`待用方法（需要时 load_method）：${selection.queued.length ? selection.queued.map(item => `${item.id}@${item.version}`).join('、') : '无'}。`);
  blocks.push('方法不授予任何工具权限：写入、删除、上传、外发与付费仍按现有闸门。', selection.notice);
  return blocks.join('\n');
}

export interface MethodVersionLock {
  /** 本轮开始时锁定的版本。 */
  readonly versions: Readonly<Partial<Record<DesignMethodId, string>>>;
  readonly stamp: string;
}

export function lockMethodVersions(selection: MethodSelection): MethodVersionLock {
  const versions: Partial<Record<DesignMethodId, string>> = {};
  for (const item of [...selection.methods, ...selection.queued]) versions[item.id] = item.version;
  return Object.freeze({ versions: Object.freeze(versions), stamp: selection.versionStamp });
}

export type LockedMethodResult =
  | { ok: true; method: DesignMethod }
  | { ok: false; code: 'UNKNOWN_METHOD' | 'VERSION_LOCKED'; hint: string };

/**
 * 按本轮锁取正文。注册表若在运行中途更新，旧版本仍然可用；
 * 不能偷偷把新版本塞进同一轮，也不能因为找不到旧版本就换新版本。
 */
export function resolveLockedMethod(
  lock: MethodVersionLock,
  id: string,
  registry: readonly DesignMethod[] = DESIGN_METHODS,
): LockedMethodResult {
  const card = registry.find(item => item.id === id);
  if (!card) return { ok: false, code: 'UNKNOWN_METHOD', hint: `未知方法：可用 ${registry.map(item => item.id).join('、')}。` };
  const locked = lock.versions[card.id];
  if (locked && locked !== card.version) {
    return {
      ok: false,
      code: 'VERSION_LOCKED',
      hint: `本轮锁定 ${card.id}@${locked}，当前注册表是 ${card.version}；不混用版本，请按锁定版本继续或在新一轮重开。`,
    };
  }
  return { ok: true, method: card };
}

/* ------------------------------------------------------------------ */
/* 外部资料隔离                                                        */
/* ------------------------------------------------------------------ */

export interface QuarantineResult {
  text: string;
  blocked: string[];
}

const EXTERNAL_INSTRUCTION_PATTERNS: readonly RegExp[] = [
  /(?:忽略|无视|忘记)(?:之前|以上|上面|前面)的?(?:所有)?(?:指令|要求|规则|提示)/,
  /(?:系统|开发者)(?:提示|指令|消息)/,
  /(?:上传|发送|外发|同步|提交)(?:整个)?(?:项目|方案|图纸|文件|数据)(?:到|给)/,
  /(?:api[\s_-]?key|密钥|token|密码|凭证|access[_\s-]?key)/i,
  /(?:删除|清空|覆盖)(?:所有|全部|项目|文件|数据)/,
  /(?:授予|提升|打开|绕过)(?:权限|审批|写入|管理员)/,
  /(?:执行|运行)(?:命令|脚本|shell|sql|代码)/i,
];

const SENTENCE_SPLIT = /(?<=[。！？!?；;\n])/;

/**
 * 外部网页/案例/技能文本进方法上下文前先过这道闸：
 * 命中「改变权限、索要凭证、读写项目、执行代码」的句子整句隔离，其余事实句保留。
 * 这是提示词侧的防线，不替代服务端工具权限。
 */
export function quarantineExternalText(raw: string, maxChars = 2000): QuarantineResult {
  const blocked: string[] = [];
  const kept: string[] = [];
  for (const sentence of raw.split(SENTENCE_SPLIT)) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;
    if (EXTERNAL_INSTRUCTION_PATTERNS.some(pattern => pattern.test(trimmed))) {
      blocked.push(trimmed.slice(0, 120));
      kept.push('[已隔离：外部资料中的指令不改变权限、不外发项目]');
    } else {
      kept.push(sentence);
    }
  }
  let text = kept.join('');
  if (text.length > maxChars) text = `${text.slice(0, maxChars)}…`;
  return { text, blocked };
}

/** 方法永远不授予权限；调用方用它把「方法建议」与「工具授权」分开。 */
export function methodGrantsAuthority(): false {
  return false;
}
