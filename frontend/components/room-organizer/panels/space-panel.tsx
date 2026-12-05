'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Box, Camera, Loader2, Scan, TriangleAlert, Upload } from '@/components/solid-icons';
import { useCloudArchive } from '../hooks/use-cloud-archive';
import { detectCloudCaseSession, ensureCloudCaseCopyRecord } from '../lib/cloud-cases';
import { legacyGroundOf } from '../lib/legacy-ground';
import { forgetRemovedScans, registerCloudScans, registerLocalScans, repairStaleScans } from '../lib/local-scans';
import { planWriteErrorMessage, readOutdoorProjectRecord, saveOutdoorProjectRecord } from '../lib/outdoor-project-store';
import { requestOutdoorProjectSwitch } from '../lib/outdoor-project-switch';
import { CN_REPLICA_CASES, REPLICA_CASES, type ReplicaCase } from '../lib/replica-cases';
import { findScanLodUrl, probeUploadedScan, uploadScanFile } from '../lib/scan-upload';
import { listShippedAssets, shippedImageUrl } from '../lib/shipped-assets';
import { listScannedVenues, type ScannedVenue } from '../lib/venue-scans';
import { CaseCards } from './case-cards';
import { CaseThumb } from './case-thumb';
import { CloudCaseCatalog } from './cloud-case-catalog';
import { EnvironmentPreview } from './environment-preview';
import { ShelfGrip } from './scendance-workspace';
import type { SplatPreviewState } from '../hooks/use-splat-preview';
import type { StoredEnvironment } from '../lib/environment-preference';
import type { RoomLayout } from '../lib/types';
import type { BackendSession } from '@/lib/backend-session';
import './space-browser.css';

/**
 * 空间是独立的一页：场景模板和本场环境从物料库搬到这里。
 * 新建空间进这一页上的空白壳体；空间可以是一间房，也可以是一栋建筑。
 */
export function SpacePanel({
  layout,
  environment,
  currentScanId,
  failedScanIds,
  onPlaceScan,
  onShowScanContext,
  onOpenCapture,
  onAddSampleScene,
  onMoveScan,
  onTryHanfuWalk,
  hanfuWalkDisabledReason,
  workflow,
  controller,
  view = 'all',
  showUploadAction = true,
  variant = 'shelf',
}: {
  layout: RoomLayout;
  environment?: {
    preview: SplatPreviewState;
    current: StoredEnvironment | null;
    environments: readonly StoredEnvironment[];
    floors: readonly Readonly<{ id: string; name: string }>[];
    onSelect(assetId: string, name: string): void;
    onRemove(assetId: string): void;
    onSetFloor(assetId: string, floorIndex: number): void;
    onClear(): void;
    thumbnails?: Readonly<Record<string, string>>;
    onPreview?(assetId: string, name: string): void;
  };
  /** 当前正在使用的真实场地（扫描库 assetId），只用于列表里的「使用中」。 */
  currentScanId?: string;
  /**
   * 2026-11-19 用户：「到底文件好没好？」——曾经加载失败的场次（本机缺文件/损坏）。
   * 只有这一组能把「从没打开过」和「文件已经不在」分开，两种空态长得一样就会看糊涂。
   */
  failedScanIds?: readonly string[];
  /**
   * 2026-11-19 用户：「实景扫描就是点击，然后放在特定的场地位置而已」。
   * 卡片主点击 = 把这一套落到当前场地上（默认朝向，落完可拖动/调坐标），不再整场替换。
   */
  onPlaceScan?(venue: ScannedVenue): void;
  onShowScanContext?(): void;
  onOpenCapture?(): void;
  onAddSampleScene?(assetId: string): void;
  /** 把当前场景切进 3D 对齐模式，场景是环境而不是 item，不能靠普通拖动。 */
  onMoveScan?(assetId: string): void;
  onTryHanfuWalk?(): void;
  /** 实景还没就绪时说明为什么不能进汉服漫游。 */
  hanfuWalkDisabledReason?: string;
  /** 可由工作台托管，切换到其他 Agent 后也记住本次选择。 */
  workflow?: 'aholo' | 'traditional';
  /**
   * 后端会话（任务 C，2026-11-20）：云端案例目录/另存走它的能力探测方法。
   * 没传（单独渲染/旧宿主）就不显示云端段，静态案例照旧；传了但服务端未接通
   * 时目录段会明确显示「不可用」，不用本机数据冒充云端目录。
   */
  controller?: BackendSession | null;
  /** 素材总面板把设计案例与高斯场景拆成并列入口；旧宿主仍可用 all。 */
  view?: 'cases' | 'gaussian' | 'all';
  /** 素材页不露上传；文件页通过全局请求唤起这一个真实上传控件。 */
  showUploadAction?: boolean;
  /** shelf = 画布底部抽屉；card = 嵌进 Agent 面板，不要拖拽条。 */
  variant?: 'shelf' | 'card';
}): JSX.Element {
  const hostRef = useRef<HTMLElement>(null);
  // 2026-11-16 用户：「我现在分成了四类，场地上的、那种高斯场景啊⋯我感觉没有必要」——
  // 场景库不再当分栏用（本活动 / 示例 / 模板 / 实景扫描 四个互斥标签，点一个就把别的藏起来），
  // 改成和物料库一样的连续列表：本活动 → 实景扫描（示例并入其中）→ 场景模板。
  // 2026-11-17 分类行重排后不再需要「首展开哪一段」的互斥状态，每段自己管展开。
  const moreRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (workflow !== 'traditional') return;
    if (variant !== 'card' && moreRef.current) moreRef.current.open = true;
  }, [variant, workflow]);
  const card = variant === 'card';
  // 2026-11-20 集成接通（任务 B 的补传队列）：扫描上传成功后，原件同时进私有云归档队列。
  // userId 跟随会话快照订阅；未登录/未接通时队列只在本机积累，不冒充云端成功（C03/C04）。
  const [archiveUser, setArchiveUser] = useState<{ id: string; anonymous: boolean } | null>(null);
  useEffect(() => {
    // 旧宿主/测试可能传不完整的会话替身（没有 getSnapshot/subscribe）：按未登录处理，不崩。
    if (!controller || typeof controller.getSnapshot !== 'function' || typeof controller.subscribe !== 'function') {
      setArchiveUser(null);
      return undefined;
    }
    const update = (): void => {
      const user = controller.getSnapshot().user ?? null;
      setArchiveUser(user ? { id: user.id, anonymous: !!user.is_anonymous } : null);
    };
    update();
    return controller.subscribe(update);
  }, [controller]);
  const scanArchive = useCloudArchive({
    controller: controller ?? null,
    userId: archiveUser?.id ?? null,
    enabled: !!archiveUser && !archiveUser.anonymous,
  });
  // 扫描登记在浏览器的来源隔离存储里（127.0.0.1 与 localhost 各存各的），换来源就丢；
  // 文件才是事实，所以每次开面板先登记本机文件、再用云端副本补缺，两边都不漏。
  const [, refreshScanList] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // 清单里已删的资产先退掉（墓碑同步，本机与部署站都要执行），
      // 再按磁盘事实登记本机副本（文件不在就不登记），用云端副本补缺，
      // 最后把「登记还指着本机、文件已经不在了」的历史条目改回云端来源。
      const removed = forgetRemovedScans();
      // 退墓碑是同步的，刷一次列表让已删卡片当场消失；登记/修补的增量之后再补刷，
      // 不把列表刷新押在探活请求上——代理没响应时卡片会停在旧数据。
      if (!cancelled && removed > 0) refreshScanList(value => value + 1);
      const local = await registerLocalScans();
      const cloud = registerCloudScans();
      const repaired = await repairStaleScans();
      if (!cancelled && local + cloud + repaired + removed > 0) refreshScanList(value => value + 1);
    })();
    return () => { cancelled = true; };
  }, []);
  // 真实场地 = 扫描库里已重建好的这一场；每次渲染重读，刚重建完的场立刻出现。
  const scans = listScannedVenues();
  // 2026-11-19 用户：「我的实景扫描上传不到我的平台……图二这里应该新增一个上传功能」。
  // 手上已有的 .spz/.ply 直传本机资产代理落盘（POST /asset/upload），登记后立刻进这一段列表。
  const scanInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (view === 'cases') return undefined;
    const request = () => scanInputRef.current?.click();
    window.addEventListener('scendance:upload-gaussian', request);
    return () => window.removeEventListener('scendance:upload-gaussian', request);
  }, [view]);
  const [upload, setUpload] = useState<{ status: 'idle' | 'uploading' | 'done' | 'error'; percent: number; message: string }>({ status: 'idle', percent: 0, message: '' });
  // 2026-11-22：上传后探活失败的资产号——落盘成功但浏览器取不到（代理重启/文件被清）。
  // 与 room-organizer 的 failedScanIds 合并判红，两种来源在卡片上同一个读法。
  const [probeFailures, setProbeFailures] = useState<string[]>([]);
  const uploading = upload.status === 'uploading';
  const submitScanFile = async (file: File): Promise<void> => {
    setUpload({ status: 'uploading', percent: 0, message: '' });
    try {
      // 先探同名的本地 LOD（make-lod.mjs 的产物目录）：有就随记录登记，预览按距离换档。
      const lodUrl = await findScanLodUrl(file.name);
      const asset = await uploadScanFile(file, {
        name: file.name,
        ...(lodUrl ? { lodUrl } : {}),
        onProgress: (loaded, total) => setUpload({ status: 'uploading', percent: total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0, message: '' }),
      });
      refreshScanList(value => value + 1);
      // 回执先说结论：探得到才算「能点开看」，探不到当场标失败，不让人落位后才发现。
      const reachable = await probeUploadedScan(asset);
      setProbeFailures(current => reachable
        ? current.filter(id => id !== asset.assetId)
        : (current.includes(asset.assetId) ? current : [...current, asset.assetId]));
      setUpload(reachable
        ? { status: 'done', percent: 100, message: `已加入「${asset.name}」${asset.lodUrl ? '（多档 LOD）' : ''}，点它就能在 3D 里看。` }
        : { status: 'error', percent: 100, message: `「${asset.name}」已落盘，但本机代理取不到这个文件。先确认 npm run dev 起的 3199 代理在跑，再重传一次。` });
      // 私有云归档（2026-11-20 集成接通）：代理落盘 ≠ 云端归档，原件补进归档队列；
      // 已登录且通道接通时自动续传，状态在账户面板「归档」页如实展示。
      void scanArchive.enqueueFile({ localId: asset.assetId, name: file.name, kind: 'scan', file })
        .then(() => {
          setUpload(current => current.status === 'done'
            ? { ...current, message: `${current.message}；原件已进入云端归档队列。` }
            : current);
        })
        .catch(() => { /* 未登录或入队失败不打断本机上传结论；原件与代理登记都还在 */ });
    } catch (error) {
      setUpload({ status: 'error', percent: 0, message: error instanceof Error ? error.message : '上传失败，请重试。' });
    }
  };
  const scanUploadButton = <button type="button" className="sc-scan-upload-btn" data-testid="scan-upload-button"
    title="上传从 Aholo Reality 下载的 .spz / .ply 实景包" disabled={uploading}
    onClick={event => { event.preventDefault(); event.stopPropagation(); scanInputRef.current?.click(); }}>
    {uploading
      ? <Loader2 className="cr-spin" size={13} aria-hidden="true"/>
      : <Upload size={13} aria-hidden="true"/>}
    <span>{uploading ? `上传 ${upload.percent}%` : '上传'}</span>
  </button>;
  const scanUploadNote = upload.message ? <p className={`sc-scan-upload-note is-${upload.status}`}
    role={upload.status === 'error' ? 'alert' : 'status'}>{upload.message}</p> : null;
  // 打开过的场会留下浏览器里的止帧；有止帧的排大图，没有的收成索引行。
  const venueThumb = (venue: ScannedVenue) => environment?.thumbnails?.[venue.assetId];
  const venueSize = (venue: ScannedVenue) => venue.meters
    ? `${venue.meters.width.toFixed(1)} × ${venue.meters.depth.toFixed(1)} m`
    : '';
  const venueDay = (venue: ScannedVenue) => venue.savedAt
    ? new Date(venue.savedAt).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
    : '';
  // 圈画本体已进 `plan.ground`（B4）；这里只判「场地范围有没有落成」，迁完之后看壳体轮廓。
  const hasBoundary = (legacyGroundOf(layout).mapGroundPolygon?.length ?? 0) >= 3
    || (layout.backendVenue?.polygon?.length ?? 0) >= 3;
  const samples = onAddSampleScene ? listShippedAssets('spz') : [];
  const pickScan = (venue: ScannedVenue) => {
    // 2026-11-19 用户拍板删掉「只看这一场」：卡片只剩一件事——落到场地上；
    // 没有宿主接落位（单独渲染/测试）时退回环境切换。
    if (onPlaceScan) onPlaceScan(venue);
    else environment?.onSelect(venue.assetId, venue.name);
  };
  // 案例首次打开创建个人副本；重复打开只续载，不能用官方初始方案覆盖个人修改。
  // 2026-11-17 用户拍板「按不换页改」：先写本机记录，再请工作台外壳就地换 project id
  // （重挂画布、replaceState 跟 URL），文档不重载、不白屏；没有宿主接住才退回整页跳。
  const [caseNotice, setCaseNotice] = useState('');
  const openReplicaCase = (replica: ReplicaCase): void => {
    setCaseNotice('');
    try {
      const projectId = `replica-${replica.id}`;
      const now = new Date().toISOString();
      const existing = readOutdoorProjectRecord(projectId);
      if (!existing) saveOutdoorProjectRecord({
        v: 1,
        projectId,
        name: `${replica.origin === 'cn' ? '国内案例' : '经典案例'} · ${replica.title}`.slice(0, 60),
        createdAt: now,
        updatedAt: now,
        plan: replica.buildPlan(),
      });
      if (!readOutdoorProjectRecord(projectId)) throw new Error('浏览器未能保存案例副本，请检查存储空间后重试。');
      if (!requestOutdoorProjectSwitch(projectId)) {
        window.location.assign(`/editor/?project=${encodeURIComponent(projectId)}&mode=outdoor`);
      }
    } catch (error) {
      setCaseNotice(planWriteErrorMessage(error, '这个案例没能打开，请重试。'));
    }
  };
  // 云端案例（2026-11-20）：目录与另存走 backendSession 的能力探测方法；
  // 「使用此案例」= 读公开 manifest 落一份独立个人副本（replica-<稳定ID>），
  // 已有副本原样续用——官方更新、重复点击都不覆盖个人修改（验收 V11）。
  const caseSession = useMemo(() => detectCloudCaseSession(controller), [controller]);
  const openCloudCase = (stableId: string): void => {
    setCaseNotice('');
    void ensureCloudCaseCopyRecord(caseSession, stableId)
      .then(({ projectId }) => {
        if (!requestOutdoorProjectSwitch(projectId)) {
          window.location.assign(`/editor/?project=${encodeURIComponent(projectId)}&mode=outdoor`);
        }
      })
      .catch((error: unknown) => {
        setCaseNotice(error instanceof Error ? error.message : '这个案例没能另存，请重试。');
      });
  };

  // 2026-11-17 用户：「我的实景扫描也要是和上面一样的卡片」；2026-11-19 用户又说
  // 「实景扫描的卡片也做成多个卡片的形式」。不再按「有没有止帧」分成大图与索引行两种读法：
  // 一律排 2 列 16:10 卡片，没打开过的用一枚安静的点云图标占位；尺寸与日期并成一行元信息，
  // 状态交给描边和左上角那颗标签。
  const scanCards = <>
    {scans.length === 0 && <p className="sc-note">还没有高斯场景。请到「文件」上传 .spz / .ply，或新建场景。</p>}
    {scans.length > 0 && <ul className="sc-space-samples sc-scan-cards" aria-label="实景扫描">
      {scans.map(venue => {
        const thumb = venueThumb(venue);
        const active = venue.assetId === currentScanId;
        const preview = active && environment?.preview.assetId === venue.assetId ? environment.preview : undefined;
        // 实时报错和「以前失败过」都算坏文件；后者让没被选中的卡也能一眼看出问题。
        const failed = (!!active && preview?.status === 'error') || !!failedScanIds?.includes(venue.assetId)
          || probeFailures.includes(venue.assetId);
        const loading = !!active && preview?.status === 'loading';
        const inProject = environment?.environments.some(entry => entry.assetId === venue.assetId);
        // 空态分两种：没打开过（只是没图）对坏文件（加载失败）。有图的卡不再标注。
        const state = failed ? '加载失败' : loading ? '加载中' : !thumb ? '未打开过' : '';
        const meta = [state, venueSize(venue), venueDay(venue)].filter(Boolean).join(' · ');
        return <li key={venue.assetId}>
          <button type="button" className={`sc-space-sample sc-scan-card${active ? ' is-current' : ''}${failed ? ' is-missing' : ''}`}
            title={failed ? '上次没加载成功，点一下重试（本机可能缺这个文件）' : onPlaceScan ? '选择后在地图上点击放置位置' : '打开这一场的 3D 实景'}
            aria-label={failed ? `重试加载真实场地 ${venue.name}` : onPlaceScan ? `放置真实场地 ${venue.name}` : `应用真实场地 ${venue.name}`}
            aria-pressed={active} onClick={() => pickScan(venue)}>
            <span className="sc-scan-card-shot">
              {thumb
                ? <img src={thumb} alt="" loading="lazy"/>
                : failed
                  ? <TriangleAlert size={22} className="sc-scan-card-blank is-missing" aria-hidden="true"/>
                  : <Scan size={22} className="sc-scan-card-blank" aria-hidden="true"/>}
              {loading && !failed && <span className="sc-scan-card-loading"><Loader2 className="cr-spin" size={16} aria-hidden="true"/></span>}
              {failed
                ? <span className="sc-scan-card-tag is-missing">加载失败</span>
                : (active || inProject) && <span className="sc-scan-card-tag">{active ? '当前' : '已加入'}</span>}
            </span>
            <strong title={venue.name}>{venue.name}</strong>
            {meta && <span className="sc-scan-card-meta">{meta}</span>}
          </button>
          {inProject && <div className="sc-scan-card-actions">
            {onMoveScan && <button type="button" className="sc-button" aria-label={`编辑实景扫描 ${venue.name}`}
              onClick={() => onMoveScan(venue.assetId)}>编辑</button>}
            {onPlaceScan && <button type="button" className="sc-button" aria-label={`重新落位实景扫描 ${venue.name}`}
              onClick={() => onPlaceScan(venue)}>重新落位</button>}
          </div>}
        </li>;
      })}
    </ul>}
  </>;

  // 2026-11-16：示例场景不再单开一栏，收进实景扫描这一段末尾——
  // 自己还没扫的时候拿它顶上先看效果，它不是本场场地。
  // 2026-11-17：分类行重排后单列一段，计数直接读出来。
  const sampleTiles = samples.length > 0 ? <ul className="sc-space-samples">
    {samples.map(asset => <li key={asset.assetId}>
      <button type="button" className="sc-space-sample" onClick={() => onAddSampleScene?.(asset.assetId)}
        aria-label={`加入示例场景 ${asset.name}`}>
        {asset.image && <img src={shippedImageUrl(asset)} alt="" loading="lazy" />}
        <strong>{asset.name}</strong>
        {asset.estimatedHeightMeters && <small>比例基准 {asset.estimatedHeightMeters} 米</small>}
      </button>
    </li>)}
  </ul> : null;

  const [openCaseGroup, setOpenCaseGroup] = useState<'cn' | 'classic' | null>(null);
  // 预览只算三张：案例库 44 案全算一遍要过 schema，卡面只要看得懂是哪一类。
  const cnCasePreview = useMemo(() => CN_REPLICA_CASES.slice(0, 3).map(replica => replica.buildPlan()), []);
  const classicCasePreview = useMemo(() => REPLICA_CASES.slice(0, 3).map(replica => replica.buildPlan()), []);

  /**
   * 2026-12-01 用户：「素材里面的所有都参考物料的视觉卡片去改。原来的那种下拉全都改了」——
   * 案例不再用折叠行（▸ 国内案例 / ▸ 经典案例），改成物料库同款分类卡：三张缩略图 + 名字 + 数量，
   * 点开在原位展开一整个抽屉。收起时不建卡（44 案各自要算一遍方案，懒挂载）。
   */
  const caseGroupCard = (opts: { id: 'cn' | 'classic'; label: string; count: number; preview: readonly ReturnType<ReplicaCase['buildPlan']>[]; testId: string; body: ReactNode }) => {
    const open = openCaseGroup === opts.id;
    return <Fragment key={opts.id}>
      <button type="button" className={`sc-lib-cat${open ? ' is-open' : ''}`}
        aria-label={`${opts.label} ${opts.count}`} aria-expanded={open}
        onClick={() => setOpenCaseGroup(current => (current === opts.id ? null : opts.id))}>
        <span className="sc-lib-cat-prev" aria-hidden="true">
          {opts.preview.map((plan, index) => <span className="sc-lib-cat-cell" key={index}><CaseThumb plan={plan} basemap={false}/></span>)}
        </span>
        <span className="sc-lib-cat-foot">
          <span className="sc-lib-tree-name">{opts.label}</span>
          <span className="sc-lib-cat-count">{opts.count}</span>
        </span>
      </button>
      {open && <div className="sc-lib-cat-drawer" data-testid={opts.testId} role="group" aria-label={`${opts.label} 内容`}>{opts.body}</div>}
    </Fragment>;
  };

  const currentScene = environment?.current ?? null;
  const projectScenes = environment ? <section aria-label="项目中的场景">
    <div className="sc-space-section-head">
      <Box size={15} aria-hidden="true"/><h3>项目中的场景</h3>
      <small>{environment.environments.length}</small>
    </div>
    <EnvironmentPreview {...environment} gallery={card}/>
  </section> : null;

  const moreOptions = <details className={card ? 'sc-space-library-menu' : 'sc-space-library-details'} ref={moreRef}>
    <summary>更多场地选项</summary>
    <div className="sc-space-library-menu-content">
      {!card && projectScenes}
    </div>
  </details>;

  const contextualActions = <>
    {onTryHanfuWalk && <button className="sc-button" type="button" disabled={!!hanfuWalkDisabledReason}
      title={hanfuWalkDisabledReason} onClick={onTryHanfuWalk}>穿汉服漫游</button>}
    {onTryHanfuWalk && hanfuWalkDisabledReason && <p className="sc-note">{hanfuWalkDisabledReason}</p>}
    {onShowScanContext && <button className="sc-button" type="button" onClick={onShowScanContext}>{hasBoundary || layout.researchArea ? '返回地图' : '显示其他场景'}</button>}
  </>;

  const cardLibrary = <>
    {/* 卡片宿主本身已经提供页面层级；这里直接放分类行，不再套 sc-space-card。 */}
    {currentScene && (
      <div className="sc-space-current-scene" aria-label="当前场景">
        <div>
          <small>当前场景</small>
          <strong>{currentScene.name || '示例场景'}</strong>
        </div>
        <div className="sc-space-current-scene-actions">
          {onMoveScan && (
            <button type="button" className="sc-button" onClick={() => onMoveScan(currentScene.assetId)}>移动</button>
          )}
          <button type="button" className="sc-button" onClick={() => environment?.onRemove(currentScene.assetId)}>移除</button>
        </div>
      </div>
    )}
    {view !== 'gaussian' && <div className="sc-lib-cats sc-space-cats" aria-label="案例分类">
      {CN_REPLICA_CASES.length > 0 && caseGroupCard({
        id: 'cn', label: '国内案例', count: CN_REPLICA_CASES.length, preview: cnCasePreview, testId: 'space-group-cn-cases',
        body: <>
          <CaseCards cases={CN_REPLICA_CASES} onOpen={openReplicaCase}/>
          {/* 云端案例目录：controller 没传（单独渲染/测试）不占位；传了但服务端没接通时明确显示不可用。 */}
          {controller != null && <CloudCaseCatalog session={caseSession} onUseCase={openCloudCase} useLabel="使用此案例"/>}
          {caseNotice && <p className="sc-note" role="status">{caseNotice}</p>}
        </>,
      })}
      {caseGroupCard({
        id: 'classic', label: '经典案例', count: REPLICA_CASES.length, preview: classicCasePreview, testId: 'space-group-cases',
        body: <>
          <CaseCards onOpen={openReplicaCase}/>
          {caseNotice && CN_REPLICA_CASES.length === 0 && <p className="sc-note" role="status">{caseNotice}</p>}
        </>,
      })}
    </div>}
    {view !== 'cases' && <div className="sc-space-scan-home">
      {showUploadAction ? <div className="sc-space-scan-tools">{scanUploadButton}</div> : null}
      {scanUploadNote}
      {sampleTiles}
      {scanCards}
    </div>}
    {contextualActions}
  </>;

  const shelfLibrary = <div className="sc-space-card is-aholo">
    <section className="sc-space-block" aria-label="真实场地">
      <div className="sc-space-section-head">
        <Scan size={15} aria-hidden="true"/><h3>真实场地</h3>
        <small>{scans.length ? `${scans.length} 套已扫描` : '实拍重建'}</small>
      </div>
      {hasBoundary && !currentScanId && (
        <p className="sc-note">场地范围已保存。可以先放物料或试走。需要核对现场障碍时，先拍摄或选择本场扫描，再对齐地图并核验碰撞边界。</p>
      )}
      {scans.length === 0 && <div className="sc-space-venue-hint">
        <Camera size={13} aria-hidden="true"/><span>用手机拍一段场地</span>
        {onOpenCapture
          ? <button type="button" className="sc-button" onClick={onOpenCapture}>拍摄场地</button>
          : <a className="sc-button" href="/guide/capture">拍摄场地</a>}
      </div>}
    </section>
    <div className="sc-scan-options">
      {showUploadAction && <div className="sc-scan-upload">
        {scanUploadButton}
        <span className="sc-scan-upload-hint">从 Aholo Reality 下载的 .spz / .ply</span>
      </div>}
      {scanUploadNote}
      {scans.length > 0 && scanCards}
    </div>
    {moreOptions}
    {contextualActions}
  </div>;

  return (
    <aside ref={hostRef} className={`sc-library sc-compact-shelf sc-space-panel${card ? ' is-card' : ''}`} aria-label="空间">
      {/* 选文件框整页只挂一份：分类行与列表两处的「上传」按钮都点它。 */}
      <input ref={scanInputRef} type="file" accept=".spz,.ply" hidden data-testid="scan-upload-input" aria-label="选择实景包"
        onChange={event => {
          const file = event.currentTarget.files?.[0] ?? null;
          event.currentTarget.value = '';
          if (file) void submitScanFile(file);
        }}/>
      {!card && <ShelfGrip shelfRef={hostRef} label="调整空间面板高度"/>}
      <div className="sc-space-body">
        {card ? cardLibrary : shelfLibrary}
      </div>
    </aside>
  );
}
