'use client';

import { ChevronDown, ClipboardList, Info, LayoutGrid, Loader2, Search, Sparkles, Star, Tag } from '@/components/solid-icons';
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { assetBytesLabel, assetLicenseLabel, assetSourceLabel, type CloudAsset } from '@/lib/assets-api';
import { AssetDetailModal } from '../components/asset-detail-modal';
import { useHorizontalRail } from '../hooks/use-horizontal-rail';
import { listAholoAssets } from '../lib/aholo-assets';
import { loadGeneratedCatalogItem, loadStoredAholoCatalogItem } from '../lib/aholo-model-placement';
import { CATALOG_DRAG_MIME } from '../lib/catalog-drag';
import { captureCatalogPlacement, captureCatalogPlacementBatch, type CatalogPlacementBatchGuard, type CatalogPlacementGuard, type CatalogPlacementResult } from '../lib/catalog-placement-guard';
import { layoutStore } from '../hooks/use-layout-store';
import { CROWD_TYPES, crowdTypeModelSlugs } from '../lib/crowd-types';
import { walkRoleCrowdType } from '../lib/walk-roles';
import { planningIcon } from '../components/outdoor-plan-icons';
import { CROWD_GROUP_LABEL, MATERIAL_GROUP_LABELS, materialGroupLabel } from '../lib/material-taxonomy';
import { extraBucket, infraBuckets, vehicleIconItems } from '../lib/oneplan-catalog';
import { ACTIVITY_BUCKETS, GARDEN_BUCKETS, LIBRARY_CARD_LABEL, LIBRARY_CARD_ORDER, cardForBucket, cardForInfraClass, type LibraryCard } from '../lib/library-cards';
import { indoorItems, withoutIndoor } from '../lib/indoor-catalog';
import { libraryEntries, libraryEntryColor, materialChipColor, materialPlateColor, packsToEntries, type LibraryEntry, type OneplanManifest, type OneplanPacksFile } from '../lib/oneplan-library';
import { oneplanStickerSrc, oneplanStickerUsesChip, type OneplanStickerDescriptor } from '../lib/oneplan-stickers';
import { planEntryForModel, planStickerForModel } from '../lib/plan-icon-for-model';
import {
  addCustomTag, emptyMaterialLibraryMeta, loadMaterialLibraryMeta, saveMaterialLibraryMeta, toggleAssignment, toggleFavorite,
  type MaterialLibraryMeta,
} from '../lib/material-library-meta';
import { loadOnlineCatalogItem } from '../lib/online-model-placement';
import { attachPlanCatalogDrag, clearPlanCatalogDrag, planCatalogDragFor } from '../lib/plan-catalog-drag';
import { usePendingMaterials } from '../lib/material-generate';
import { importLatestPendingMaterials, importPendingMaterial, LUX3D_TASK_POLL_MS } from '../lib/lux3d-import';
import { filterOnlineModels, loadOnlineModels } from '../lib/online-models';
import { findGeneratedFacilityModel, registerGeneratedFacilityModel } from '../lib/facility-generated-models';
import { generatedCardFootprint, generatedPlacementSlug, mergeCloudGeneratedCards, type GeneratedMaterialCard } from '../lib/generated-material-cards';
import { listShippedAssets, shippedImageUrl } from '../lib/shipped-assets';
import { buildStyleBundleItems, findStyleBundle, loadStyleRuns, saveStyleRun, type StyleBundle, type StyleRun } from '../lib/style-bundles';
import { assetCloudLabel, useAssetCloudRecords } from '../lib/asset-cloud';
import { MaterialCreateCell } from './material-create-cell';
import { openGenerationSheet } from '../lib/generation-sheet';
import { MaterialThumb, warmMaterialThumbs } from './material-thumb';
import type { OnlineModel, OnlineModelIndex } from '../lib/online-models';
import type { CatalogItem, FurnitureItem, RoomLayout } from '../lib/types';
import type { BackendSession, BackendSnapshot } from '@/lib/backend-session';

type GeneratedCard = GeneratedMaterialCard;
/**
 * 分类卡：口径集中在 `lib/library-cards.ts`（收藏 + 九个业务类，规划视图与 3D 库共用一套）。
 *
 * 2026-12-01 用户两轮口径：「把基础设施、活动与园艺稍微拆一下」→「基础设施这个分类本身
 * 没有意义，里面的东西都可以挪出来」。现在界面上没有「基础设施」：它原来的 17 类按用途
 * 分到「场地与后勤 / 交通与安全 / 设备与导视 / 家具与餐饮」，活动包与绿植也各自成卡。
 */
type LibraryCategory = LibraryCard;
const LIBRARY_CATEGORY_LABEL = LIBRARY_CARD_LABEL;
/**
 * 卡片网格的渲染顺序（收藏已在每处单独排第一，这里不含它）。
 * 2026-12-01 用户（素材截图「工作人员」卡带九个岗位名）：「工作人员去掉」。
 * 素材面板不再有这一卡：岗位与人数在规划档的「工作人员」段布，人物模型在「人群」页签。
 */
const LIBRARY_CARD_STACK: readonly LibraryCategory[] = LIBRARY_CARD_ORDER.filter(card => card !== 'fav' && card !== 'labor');
const OFFLINE_CLOUD = { user: null } as BackendSnapshot;
const offlineCloudSnapshot = () => OFFLINE_CLOUD;
const offlineCloudSubscribe = () => () => {};

/**
 * 最近用过：纯本地 localStorage，不上后端、不进项目文件。
 * 真正"用了"= addOnline 成功落盘（点击或拖拽都会走 loadOnlineCatalogItem；
 * 拖拽落盘在 room-organizer 三道门内，这里只钩子点击成功这一路径）。
 */
const ONLINE_RECENT_KEY = 'scendance.online-model.recent';
const ONLINE_RECENT_MAX = 14;
function loadRecentSlugs(store: Storage): string[] {
  try {
    const raw = store.getItem(ONLINE_RECENT_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string').slice(0, ONLINE_RECENT_MAX);
  } catch {
    return [];
  }
}
function pushRecentSlug(store: Storage, slug: string): string[] {
  const next = [slug, ...loadRecentSlugs(store).filter(s => s !== slug)].slice(0, ONLINE_RECENT_MAX);
  try { store.setItem(ONLINE_RECENT_KEY, JSON.stringify(next)); } catch { /* 隐私模式下静默 */ }
  return next;
}
function clearRecentSlugs(store: Storage): string[] {
  try { store.removeItem(ONLINE_RECENT_KEY); } catch { /* 隐私模式下静默 */ }
  return [];
}

function generatedMaterialCards(): GeneratedCard[] {
  const shipped = listShippedAssets('glb').map(asset => {
    const image = shippedImageUrl(asset);
    return { id: asset.assetId, name: asset.name, shipped: true, official: true, ...(image ? { image } : {}) };
  });
  const local = listAholoAssets().filter(asset => asset.kind === 'glb')
    .map(asset => ({ id: asset.assetId, name: asset.name, shipped: false, official: true }));
  return [...shipped, ...local];
}

function nameMatches(name: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return needle.split(/\s+/).every(word => name.toLowerCase().includes(word));
}

/**
 * The 线上模型 source inside the 物料库 panel: browse the shipped catalogue, then
 * place a piece from the registered cloud library (CDN for local previews).
 *
 * Drags carry only a catalogue slug; the viewport resolves the trusted catalogue.
 */

/** Tiles revealed per step; 234 thumbnails would otherwise all be requested at once. */
const PAGE_SIZE = 24;

/** The catalogue's names carry a trailing `(Collection)`; cards show the subject alone. */
export function onlineModelDisplayName(model: OnlineModel): string {
  const subject = model.name.replace(/\s*\([^()]*\)\s*$/, '').trim();
  return subject || model.name;
}

function PlanIconBadge({ sticker, color, dimmed = false }: { sticker: OneplanStickerDescriptor | null; color?: string | undefined; dimmed?: boolean }): JSX.Element | null {
  if (!sticker) return null;
  // 2026-11-19 用户：角标要跟物料自己的主题色，不要一律黑圆底。
  // 颜色走 CSS 变量：芯片（白字形）用 chip，真实尺度线稿用 plate（浅色底）。
  const theme = color
    ? ({ '--sc-lib-chip': materialChipColor(color), '--sc-lib-plate': materialPlateColor(color) } as CSSProperties)
    : undefined;
  return (
    <span className={`sc-lib-plan-icon${oneplanStickerUsesChip(sticker) ? ' is-chip' : ''}${dimmed ? ' is-dimmed' : ''}`} style={theme} aria-hidden="true">
      <img src={oneplanStickerSrc(sticker)} alt="" width={14} height={14} />
    </span>
  );
}

export interface OnlineModelLibraryProps {
  controller?: BackendSession;
  capturePlacement?: () => CatalogPlacementGuard;
  capturePlacementBatch?: () => CatalogPlacementBatchGuard;
  /** Layout rendered by the parent, used to avoid placing via an old React closure. */
  renderedLayout?: RoomLayout;
  /** True while the active floor is full, so tiles stop pretending to be clickable. */
  disabled?: boolean;
  limitMessage?: string;
  onAdd(item: CatalogItem): CatalogPlacementResult | void;
  /** 点一套风格：整组一次落进画布（位置与尺寸已算好，带 id/position/rotation）。 */
  onAddSet?(items: FurnitureItem[]): void;
  /**
   * 2026-11-12 统一放置流程（用户拍板）：提供了它，鼠标点物料就不再直接落正中，
   * 而是载入后进入「待放置」（同户外：点哪放哪， Esc/取消放置退出）；
   * 拖拽到画布仍是拖哪落哪。键盘 Enter 走 onAdd 的键盘放置会话，不受影响。
   */
  onArmCatalogItem?(item: CatalogItem, sourceSlug?: string, stickerSlug?: string): void;
  /** 画布场地尺寸：风格套按它缩放，小场地放不下就不放。 */
  roomSize?: { width: number; depth: number };
  /** 物料卡（三块并排）：我的生成 / 收藏 / 库。 */
  cardMode?: boolean;
  /** 本机 GLB 导入入口，跟着物料轨一起走，不另开一栏。 */
  importSlot?: ReactNode;
  walkRoleSlot?: ReactNode;
  /** 3D 接管态：物料卡左下角的规划小图标压淡，悬停/聚焦时恢复。 */
  dimPlanIcons?: boolean;
  /** 统一素材面板把人群提到顶层；同一实例切内容，保留物料搜索和滚动状态。 */
  assetKind?: 'material' | 'crowd' | 'files' | 'legacy';
  /** 按人群类型分组的可走动模型；和库内低模可以同时出现。 */
  walkRoles?: readonly {
    id: string;
    name: string;
    image: string;
    walkable: boolean;
    note?: string;
    crowdType?: string;
    selected: boolean;
    onSelect(): void;
  }[];
}

export function OnlineModelLibrary({ disabled = false, limitMessage, onAdd, onAddSet, onArmCatalogItem, roomSize, controller, capturePlacement, capturePlacementBatch, renderedLayout, cardMode = false, importSlot, walkRoleSlot, dimPlanIcons = false, assetKind = 'legacy', walkRoles = [] }: OnlineModelLibraryProps): JSX.Element {
  const [index, setIndex] = useState<OnlineModelIndex | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [placeError, setPlaceError] = useState('');
  const [query, setQuery] = useState('');
  // 顶层已经分成「物料 / 人群 / 文件」：官方库、角色、用户生成各自只在对应页面出现。
  const [legacyPane, setLegacyPane] = useState<'mine' | 'lib'>('lib');
  const pane: 'mine' | 'lib' | 'crowd' = assetKind === 'crowd' ? 'crowd' : assetKind === 'files' ? 'mine' : assetKind === 'material' ? 'lib' : legacyPane;
  // 物料库分类：一级卡与二级卡都在原位展开（2026-12-01 用户：「一二级的切换不太丝滑，
  // 是不是不要切页，在一级底下展开二级卡片」）。`openCard` = 当前展开的一级卡，
  // `openSub` = 它里面展开的二级类目；规划图标与 3D 共用一份，切视图不丢上下文。
  const [openCard, setOpenCard] = useState<LibraryCategory | null>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);
  const [crowdSection, setCrowdSection] = useState<string | null>(null);
  const [planEntries, setPlanEntries] = useState<LibraryEntry[]>([]);
  // 一张卡两种高度：收起只露一行素材，展开看完整网格；收起把高度还给下面 chat。
  const [bucket, setBucket] = useState('');
  const [visible, setVisible] = useState(PAGE_SIZE);
  /** 2026-11-18 用户：物料库要能「一行四张」平铺看，和户外目录同一个胶囊 + 右侧排布钮。 */
  const [libGrid, setLibGrid] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [bucketMore, setBucketMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [meta, setMeta] = useState<MaterialLibraryMeta>(emptyMaterialLibraryMeta);
  // 收藏/挂载写不进本机时留下的实情：只在真的写失败后出现一句，写成功不渲染。
  const [metaUnsaved, setMetaUnsaved] = useState(false);
  const [generated, setGenerated] = useState<GeneratedCard[]>([]);
  /** 工作台「我的生成」的物料详情；不存云端返回的短时签名地址，只存卡片已有字段。 */
  const [detailCard, setDetailCard] = useState<GeneratedCard | null>(null);
  const pending = usePendingMaterials();
  const cloudRecords = useAssetCloudRecords();
  const cloudSnapshot = useSyncExternalStore(
    controller ? controller.subscribe : offlineCloudSubscribe,
    controller ? controller.getSnapshot : offlineCloudSnapshot,
    controller ? controller.getSnapshot : offlineCloudSnapshot,
  );
  const signedInUserId = cloudSnapshot.user?.id;
  const [cloudAssets, setCloudAssets] = useState<CloudAsset[] | null>(null);
  const [cloudNote, setCloudNote] = useState('');
  const [tagDraft, setTagDraft] = useState(false);
  const [tagName, setTagName] = useState('');
  const [tagError, setTagError] = useState('');
  const [styleRuns, setStyleRuns] = useState<StyleRun[]>([]);
  const [armedTag, setArmedTag] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const bucketRail = useRef<HTMLDivElement>(null);
  const placementIdentity = useRef({ controller, apiUrl: controller?.config.apiUrl, epoch: 0 });
  if (placementIdentity.current.controller !== controller || placementIdentity.current.apiUrl !== controller?.config.apiUrl) {
    placementIdentity.current = { controller, apiUrl: controller?.config.apiUrl, epoch: placementIdentity.current.epoch + 1 };
  }
  const latest = useRef({ disabled, onAdd, onAddSet, onArmCatalogItem, roomSize, controller, capturePlacement, capturePlacementBatch, renderedLayout, busy });
  latest.current = { disabled, onAdd, onAddSet, onArmCatalogItem, roomSize, controller, capturePlacement, capturePlacementBatch, renderedLayout, busy };
  const placements = useRef(new Set<CatalogPlacementGuard>());
  const batchQueue = useRef<OnlineModel[]>([]);
  const batchGuard = useRef<CatalogPlacementBatchGuard | null>(null);
  const batchRunning = useRef(false);
  const [queuedCount,setQueuedCount] = useState(0);
  const renderWaiter = useRef<{target:RoomLayout;resolve:()=>void;reject:(error:Error)=>void;timer:number}|null>(null);
  const alive = useRef(true);
  /** 手动点「取回」和后台轮询不能同时下载同一个任务。 */
  const importing = useRef(false);
  useEffect(() => {
    setMeta(loadMaterialLibraryMeta(window.localStorage));
    setGenerated(generatedMaterialCards());
    setStyleRuns(loadStyleRuns(window.localStorage));
    setRecent(loadRecentSlugs(window.localStorage));
  }, []);
  // 账户「我的生成」走 /assets。登录后并进同一格；读不到就留本机/随包，不另存一份。
  useEffect(() => {
    if (!controller || !signedInUserId) {
      setCloudAssets(null);
      setCloudNote('');
      return undefined;
    }
    let cancelled = false;
    void controller.businessRequest<CloudAsset[]>('/assets').then(rows => {
      if (cancelled) return;
      if (!Array.isArray(rows)) {
        setCloudAssets(null);
        setCloudNote('云端生成物暂时没有读到，先显示本机已有的。');
        return;
      }
      setCloudAssets(rows);
      setCloudNote('');
    }).catch(() => {
      if (cancelled) return;
      setCloudAssets(null);
      setCloudNote('云端生成物暂时没有读到，先显示本机已有的。');
    });
    return () => { cancelled = true; };
  }, [controller, signedInUserId]);
  useEffect(() => {
    let cancelled = false;
    async function fetchJson<T>(path: string): Promise<T> {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`Could not load ${path}`);
      return response.json() as Promise<T>;
    }
    void Promise.allSettled([
      fetchJson<OneplanManifest>('/oneplan-icons/manifest.json')
        .then(manifest => libraryEntries(manifest.assets ?? [])),
      fetchJson<OneplanPacksFile>('/oneplan-icons/packs.json')
        .then(file => packsToEntries(file).filter(entry => entry.placeKind === 'facility')),
    ]).then(results => {
      if (!cancelled) setPlanEntries(results.flatMap(result => result.status === 'fulfilled' ? result.value : []));
    });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { const activePlacements = placements.current; alive.current = true; return () => {
    alive.current = false;
    batchQueue.current=[];batchGuard.current?.dispose();batchGuard.current=null;
    if(renderWaiter.current){window.clearTimeout(renderWaiter.current.timer);renderWaiter.current.reject(new Error('物料库已关闭，剩余物料未添加。'));renderWaiter.current=null;}
    for (const guard of activePlacements) guard.dispose();
    activePlacements.clear();
  }; }, []);

  useEffect(()=>{
    const waiter=renderWaiter.current;if(!waiter)return;
    try{batchGuard.current?.assertCurrent();}catch(error){window.clearTimeout(waiter.timer);renderWaiter.current=null;waiter.reject(error instanceof Error?error:new Error('场景已变化，剩余物料未添加。'));return;}
    if(renderedLayout===waiter.target){window.clearTimeout(waiter.timer);renderWaiter.current=null;waiter.resolve();}
  },[renderedLayout]);

  useEffect(() => {
    let alive = true;
    setLoadState('loading');
    loadOnlineModels()
      .then(next => { if (!alive) return; setIndex(next); setLoadState('ready'); })
      .catch((error: unknown) => {
        if (!alive) return;
        setLoadError(error instanceof Error ? error.message : '线上模型库载入失败。');
        setLoadState('error');
      });
    return () => { alive = false; };
  }, [attempt]);

  // A new filter restarts the reveal window, so results never open mid-list.
  useEffect(() => { setVisible(PAGE_SIZE); }, [query, bucket]);

  useEffect(() => {
    const rail = bucketRail.current;
    if (!rail) return undefined;
    const sync = () => setBucketMore(rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 4);
    sync();
    rail.addEventListener('scroll', sync, { passive: true });
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const max = rail.scrollWidth - rail.clientWidth;
      if (max <= 0) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rail.clientWidth : 1;
      const next = Math.max(0, Math.min(max, rail.scrollLeft + event.deltaY * unit));
      if (next === rail.scrollLeft) return;
      // A non-passive listener prevents the surrounding list from scrolling too.
      event.preventDefault();
      rail.scrollLeft = next;
    };
    rail.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      rail.removeEventListener('scroll', sync);
      rail.removeEventListener('wheel', onWheel);
    };
  }, [loadState]);

  // 旧生成任务没有活动归属：完成后先入库，由用户在当前活动中选择放置。
  useEffect(() => {
    if (!pending.length) return undefined;
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      if (importing.current) {
        if (!stopped) timer = window.setTimeout(() => void tick(), LUX3D_TASK_POLL_MS);
        return;
      }
      importing.current = true;
      try {
        const result = await importLatestPendingMaterials();
        // 入库会先清掉待取卡片；本 effect 随之卸载重启，这里不能因为 stopped 丢掉已经下载好的模型。
        if (result.state === 'imported') {
          if(!alive.current)return;
          setGenerated(generatedMaterialCards());
          setPlaceError('模型已存进「我的生成」，请选择后加入当前场景。');
        } else if (result.state === 'failed' && !result.retryable) {
          setGenerated(generatedMaterialCards());
          setPlaceError(result.message);
        }
      } catch {
        if(alive.current)setPlaceError('当前活动无法核对；生成模型会保留在「我的生成」供稍后查看。');
      } finally {
        importing.current = false;
      }
      if (!stopped) timer = window.setTimeout(() => void tick(), LUX3D_TASK_POLL_MS);
    };
    void tick();
    return () => { stopped = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [pending.length]);

  const catalogBucket = !query.trim() && bucket && bucket !== '__fav' && bucket !== '__generated' && !bucket.startsWith('tag:') ? bucket : '';
  const filtered = useMemo(() => {
    if (!index) return [];
    if (!query.trim() && bucket === '__generated') return [];
    if (!query.trim() && bucket === '__fav') return index.models.filter(model => meta.favorites.includes(model.slug));
    if (!query.trim() && bucket.startsWith('tag:')) {
      const tag = bucket.slice(4);
      return index.models.filter(model => (meta.assignments[model.slug] ?? []).includes(tag));
    }
    return filterOnlineModels(index.models, query, catalogBucket);
  }, [index, query, bucket, catalogBucket, meta.favorites, meta.assignments]);
  const shown = filtered.slice(0, visible);
  const accountGenerated = useMemo(() => mergeCloudGeneratedCards(generated, cloudAssets), [generated, cloudAssets]);
  const generatedShown = useMemo(() => {
    const rows = [...accountGenerated, ...pending];
    return rows.filter(card => {
      if (!nameMatches(card.name, query)) return false;
      if (query.trim()) return true;
      if (bucket === '__fav') return meta.favorites.includes(card.id);
      if (bucket === '__generated' || bucket === '') return true;
      if (bucket.startsWith('tag:')) return (meta.assignments[card.id] ?? []).includes(bucket.slice(4));
      return false;
    });
  }, [accountGenerated, pending, query, bucket, meta.favorites, meta.assignments]);
  const cards = useHorizontalRail<HTMLDivElement>();
  const reservedTags = MATERIAL_GROUP_LABELS as readonly string[];
  // 最近用过：把 slug 解析回 OnlineModel；库里已下架的条目直接丢。
  const recentModels = useMemo<OnlineModel[]>(() => {
    if (!index) return [];
    return recent
      .map(slug => index.models.find(model => model.slug === slug))
      .filter((model): model is OnlineModel => Boolean(model));
  }, [index, recent]);
  const writeMeta = (next: MaterialLibraryMeta) => {
    // 先改界面（这次点击立刻生效），再如实记账：写不进本机就留下声明，不假装已保存。
    setMeta(next);
    if (!saveMaterialLibraryMeta(window.localStorage, next)) setMetaUnsaved(true);
  };
  const favoriteCount = (index?.models.filter(model => meta.favorites.includes(model.slug)).length ?? 0)
    + [...accountGenerated, ...pending].filter(card => meta.favorites.includes(card.id)).length;
  const generatedCount = accountGenerated.length + pending.length;

  const waitForRenderedLayout = (target:RoomLayout):Promise<void> => {
    if(latest.current.renderedLayout===target)return Promise.resolve();
    if(!latest.current.renderedLayout)return Promise.reject(new Error('场景尚未刷新，剩余物料未添加。'));
    return new Promise((resolve,reject)=>{
      const timer=window.setTimeout(()=>{renderWaiter.current=null;reject(new Error('场景刷新超时，剩余物料未添加。'));},5000);
      renderWaiter.current={target,resolve,reject,timer};
    });
  };

  /** Each click is serialised; every model uses the latest verified scene. */
  const drainOnline = async () => {
    if(batchRunning.current)return;
    batchRunning.current=true;
    try{
      while(batchQueue.current.length){
        const batch=batchGuard.current;if(!batch)throw new Error('放置状态不可用，剩余物料未添加。');
        batch.assertCurrent();
        if(latest.current.renderedLayout)await waitForRenderedLayout(layoutStore.getState().layout);
        batch.assertCurrent();
        const model=batchQueue.current.shift()!;setQueuedCount(batchQueue.current.length);
        if(latest.current.disabled)throw new Error('当前场景物料已满，剩余物料未添加。');
        latest.current.busy=model.slug;setBusy(model.slug);
        const current=latest.current;
        const guard=current.capturePlacement?.()??captureCatalogPlacement(current.controller,()=>placementIdentity.current.epoch);
        placements.current.add(guard);
        try{
          const item=await loadOnlineCatalogItem(model,current.controller);
          if(!alive.current)return;
          guard.assertCurrent();batch.assertCurrent();
          if(latest.current.disabled)throw new Error('当前场景物料已满，剩余物料未添加。');
          const result=batch.runOwnMutation(()=>latest.current.onAdd(item));
          if(!result)throw new Error('未能确认本次是否放置，请查看画布；剩余物料未添加。');
          if(result.status==='pending')throw new Error('请先在场地中选择位置；其余物料尚未添加。');
          if(result.status==='failed')throw new Error(result.message||'这件物料未放置，剩余物料未添加。');
          setRecent(pushRecentSlug(window.localStorage,model.slug));
        }finally{if(placements.current.delete(guard))guard.dispose();}
      }
    }catch(error){
      batchQueue.current=[];setQueuedCount(0);
      if(alive.current)setPlaceError(error instanceof Error?error.message:'物料未能添加，请核对后重试。');
    }finally{
      batchRunning.current=false;batchGuard.current?.dispose();batchGuard.current=null;
      if(alive.current){latest.current.busy=null;setBusy(null);}
    }
  };
  const addOnline = (model: OnlineModel) => {
    if(latest.current.disabled){setPlaceError('当前场景物料已满，请先腾出位置。');return;}
    if(latest.current.busy&&!batchRunning.current){setPlaceError('正在处理其他物料，请稍后再试。');return;}
    if(batchQueue.current.length+(batchRunning.current?1:0)>=20){setPlaceError('待添加物料较多，请等当前请求处理完成。');return;}
    try{
      if(!batchGuard.current)batchGuard.current=latest.current.capturePlacementBatch?.()??captureCatalogPlacementBatch(latest.current.controller,()=>placementIdentity.current.epoch);
      batchGuard.current.assertCurrent();batchQueue.current.push(model);setQueuedCount(batchQueue.current.length);setPlaceError('');void drainOnline();
    }catch(error){if(alive.current)setPlaceError(error instanceof Error?error.message:'场景状态已变化，请重新添加。');}
  };

  /**
   * 2026-11-12 统一放置流程：点物料 = 载入后进入「待放置」，点哪放哪（同户外）；
   * 不再直接落正中。键盘 Enter 路径仍走 addOnline（正中 + 方向键微调会话）。
   */
  const armOnline = (model: OnlineModel) => {
    if (latest.current.disabled) { setPlaceError('当前场景物料已满，请先腾出位置。'); return; }
    if (latest.current.busy) { setPlaceError('正在处理其他物料，请稍后再试。'); return; }
    latest.current.busy = model.slug; setBusy(model.slug); setPlaceError('');
    void loadOnlineCatalogItem(model, latest.current.controller).then(item => {
      if (!alive.current) return;
      setRecent(pushRecentSlug(window.localStorage, model.slug));
      latest.current.onArmCatalogItem?.(item, model.slug, planStickerForModel(model, planEntries)?.slug);
    }).catch((error: unknown) => {
      if (alive.current) setPlaceError(error instanceof Error ? error.message : '该模型未能取回。');
    }).finally(() => { if (alive.current) { latest.current.busy = null; setBusy(null); } });
  };
  /** 本机/随包直接摆；只在云端的那一格先走现成的资产授权。 */
  const loadGeneratedCard = (card: GeneratedCard) => {
    if (!card.cloud) return loadStoredAholoCatalogItem(card.id);
    const session = latest.current.controller;
    if (!session) return Promise.reject(new Error('登录后才能取回云端生成的模型。'));
    return loadGeneratedCatalogItem(card.id, assetId => session.authorizeAsset(assetId));
  };
  /** 量完尺寸后登记给户外 3D。签名链接只留在本会话，不写进计划。 */
  const rememberGeneratedModel = (card: GeneratedCard, item: CatalogItem) => {
    const url = item.glbUrl;
    if (!url || !(item.width > 0) || !(item.depth > 0) || !(item.height > 0)) return;
    registerGeneratedFacilityModel({
      slug: generatedPlacementSlug(card.id),
      name: item.name,
      glbUrl: url,
      width: item.width,
      depth: item.depth,
      height: item.height,
      facilityId: `library-${card.id}`,
      facilityName: item.name,
      createdAt: Date.now(),
      sessionOnly: true,
    });
  };
  /** 拖起时先占住地图落点；GLB 授权在后台补登记，登记完成 3D 会换上真模型。 */
  const preloadGeneratedModel = (card: GeneratedCard) => {
    if (card.id.startsWith('pending:')) return;
    if (findGeneratedFacilityModel(generatedPlacementSlug(card.id))) return;
    void loadGeneratedCard(card).then(item => {
      if (!alive.current) return;
      rememberGeneratedModel(card, item);
    }).catch(() => { /* 点选会再试一次，并把原因写在卡片下面。 */ });
  };
  const beginGeneratedDrag = (event: { preventDefault(): void; dataTransfer: DataTransfer }, card: GeneratedCard) => {
    if (latest.current.disabled || latest.current.busy || card.id.startsWith('pending:')) {
      event.preventDefault();
      return;
    }
    const footprint = generatedCardFootprint(card);
    attachPlanCatalogDrag(event.dataTransfer, planCatalogDragFor({
      slug: generatedPlacementSlug(card.id),
      name: card.name,
      width: footprint.width,
      depth: footprint.depth,
      ...(typeof card.height === 'number' && Number.isFinite(card.height) && card.height > 0 ? { height: card.height } : {}),
    }));
    event.dataTransfer.setData(CATALOG_DRAG_MIME, `generated:${card.id}`);
    event.dataTransfer.effectAllowed = 'copy';
    preloadGeneratedModel(card);
  };
  /** 「我的生成」点选：载入后进「待放置」（同上）。云端 UUID 换成合法 slug，地图才肯收下。 */
  const armGenerated = (card: GeneratedCard) => {
    if (latest.current.disabled || latest.current.busy || importing.current) return;
    latest.current.busy = card.id; setBusy(card.id); setPlaceError('');
    void loadGeneratedCard(card).then(item => {
      if (!alive.current) return;
      rememberGeneratedModel(card, item);
      latest.current.onArmCatalogItem?.(item, generatedPlacementSlug(card.id));
    }).catch((error: unknown) => {
      if (alive.current) setPlaceError(error instanceof Error ? error.message : '该模型未能取回。');
    }).finally(() => { if (alive.current) { latest.current.busy = null; setBusy(null); } });
  };
  /** 点物料：宿主支持「待放置」就走 arm，否则回落旧的直接放置。 */
  const clickModel = (model: OnlineModel) => (latest.current.onArmCatalogItem ? armOnline(model) : addOnline(model));
  const clickGenerated = (card: GeneratedCard) => (latest.current.onArmCatalogItem && !card.id.startsWith('pending:') ? armGenerated(card) : placeGenerated(card));

  if (loadState === 'loading') {
    return <p className="sc-note" role="status">正在载入线上模型库…</p>;
  }

  if (loadState === 'error' || !index) {
    return <div className="sc-warning sc-material-load-state" role="alert">
      <p>{loadError}</p>
      <button type="button" className="sc-button sc-full" onClick={() => setAttempt(current => current + 1)}>重新载入</button>
    </div>;
  }

  const chip = (key: string, label: string, count: number | string, Icon?: typeof Star, showCount = true) => {
    const active = !query.trim() && bucket === key;
    return <button key={key || 'all'} type="button" aria-label={showCount ? `${label} ${count}` : label} aria-pressed={active} className={`sc-bucket-chip${active ? ' is-active' : ''}`} onClick={() => { setQuery(''); setBucket(key); setArmedTag(''); }}>
      {Icon && <Icon size={13} aria-hidden="true"/>}<span>{label}</span>{showCount && <b>{` ${count}`}</b>}
    </button>;
  };
  const createTag = () => {
    const result = addCustomTag(meta, tagName, reservedTags);
    setTagError(result.error);
    if (!result.tag) return;
    writeMeta(result.meta);
    setTagName('');
    setTagDraft(false);
    setArmedTag(result.tag);
    setBucket('');
    setQuery('');
  };

  const placeGenerated = (card: GeneratedCard) => {
    if (latest.current.disabled || latest.current.busy || importing.current) return;
    const pending = card.id.startsWith('pending:');
    importing.current = true;
    latest.current.busy = card.id;
    setBusy(card.id);
    setPlaceError('');
    let guard:CatalogPlacementGuard;
    try {const current=latest.current;guard=current.capturePlacement?.()??captureCatalogPlacement(current.controller,()=>placementIdentity.current.epoch);placements.current.add(guard);}
    catch {importing.current=false;latest.current.busy=null;setBusy(null);setPlaceError('当前活动无法核对，请重新选择后放置。');return;}
    const load = pending
      ? importPendingMaterial(card.id)
      : loadGeneratedCard(card).then(item => ({ state: 'imported' as const, item }));
    void load.then(result => {
      if (!alive.current) return;
      if (result.state === 'imported') {
        setGenerated(generatedMaterialCards());
        try{guard.assertCurrent();const placed=latest.current.onAdd(result.item);if(!placed||placed.status!=='placed')setPlaceError('模型已保存在「我的生成」；请核对画布或选择位置。');}
        catch{setPlaceError('模型已保存在「我的生成」；活动或场景已变化，请重新选择后放置。');}
      } else {
        setPlaceError(result.message);
      }
    }).catch((error: unknown) => {
      if (alive.current) setPlaceError(error instanceof Error ? error.message : '该模型未能取回。');
    }).finally(() => { if(placements.current.delete(guard))guard.dispose();importing.current = false; if (alive.current) { latest.current.busy = null; setBusy(null); } });
  };

  // 再放一套：入口已挪到 Bingo；「我的生成」里仍可点历史记录重放。
  const placeStyleBundle = (bundle: StyleBundle) => {
    if (latest.current.disabled || latest.current.busy) return;
    const built = buildStyleBundleItems(bundle, latest.current.roomSize);
    if (!built.ok) { setPlaceError(built.message); return; }
    const place = latest.current.onAddSet;
    if (!place) { setPlaceError('先在 Bingo 里配一套，或打开物料卡再重放。'); return; }
    setPlaceError('');
    place(built.items);
    setStyleRuns(saveStyleRun(bundle.key, window.localStorage));
  };

  // 物料卡三块并排：生成（去对话）/ 收藏 / 库。三块只是摘要入口，内容都在下面的结果区。
  const detailRows = detailCard ? [
    { label: '来源', value: detailCard.source ? assetSourceLabel(detailCard.source) : detailCard.shipped ? '随包物料' : '本机生成' },
    { label: '状态', value: detailCard.cloud ? '云端物料' : detailCard.shipped ? '随包物料' : '本机物料' },
    ...(detailCard.width && detailCard.depth ? [{
      label: '占地',
      value: `${detailCard.width} × ${detailCard.depth}${detailCard.height ? ` × ${detailCard.height}` : ''} 米`,
    }] : []),
    ...(detailCard.format ? [{
      label: '文件',
      value: `${detailCard.format.toUpperCase()}${detailCard.byteSize ? ` · ${assetBytesLabel(detailCard.byteSize)}` : ''}`,
    }] : []),
    ...(detailCard.createdAt ? [{
      label: '创建',
      value: Number.isNaN(Date.parse(detailCard.createdAt)) ? detailCard.createdAt : new Date(detailCard.createdAt).toLocaleString('zh-CN', { hour12: false }),
    }] : []),
    ...(detailCard.license ? [{ label: '授权', value: assetLicenseLabel({ license: detailCard.license }) }] : []),
  ] : [];
  const detailModal = <AssetDetailModal
    open={!!detailCard}
    title={detailCard?.name ?? ''}
    {...(detailCard?.image ? { image: detailCard.image } : {})}
    {...(detailCard?.description ? { description: detailCard.description } : {})}
    rows={detailRows}
    onClose={() => setDetailCard(null)}
    {...(!disabled && busy === null && detailCard && !detailCard.id.startsWith('pending:') ? {
      onPlace: () => { const card = detailCard; setDetailCard(null); clickGenerated(card); },
    } : {})}
  />;
  if (cardMode) {
    const officialGenerated = accountGenerated.filter(card => card.official);
    const userGenerated = [...accountGenerated.filter(card => !card.official), ...pending]
      .filter(card => nameMatches(card.name, query));
    const favoriteModels = index.models.filter(model => meta.favorites.includes(model.slug) && materialGroupLabel(model.bucket) !== CROWD_GROUP_LABEL);
    // 管理员生成并随产品发布的素材属于官方库，不能再在用户文件/“我的生成”重复出现。
    const mineGenerated = userGenerated;
    const favoriteGenerated = (assetKind === 'material' ? officialGenerated : [...generated, ...pending]).filter(card => meta.favorites.includes(card.id));
    const favoriteRows = favoriteModels.length + favoriteGenerated.length;
    // 「库」只装公共素材：收藏过的留给「收藏」，自己的生成物留给「我的生成」，三栏互斥。
    const libraryModels = index.models.filter(model => !meta.favorites.includes(model.slug) && materialGroupLabel(model.bucket) !== CROWD_GROUP_LABEL);
    // 「不同人群」页直接列素材库里的人物模型（可能一个设施对应多个模型，全部列出，不去重）。
    const peopleModels = index.models.filter(model => materialGroupLabel(model.bucket) === '不同人群');
    const libraryFiltered = (() => {
      if (!query.trim() && bucket === '__fav') return [];
      if (!query.trim() && bucket === '__generated') return [];
      if (!query.trim() && bucket.startsWith('tag:')) {
        const tag = bucket.slice(4);
        return libraryModels.filter(model => (meta.assignments[model.slug] ?? []).includes(tag));
      }
      return filterOnlineModels(libraryModels, query, catalogBucket);
    })();
    const libraryShown = libraryFiltered.slice(0, visible);
    const groups: { key: string; label: string; models: readonly OnlineModel[] }[] = [];
    if (query.trim() || bucket) {
      groups.push({ key: 'filtered', label: '', models: libraryShown });
    } else {
      // 最近用过：收藏过的留给「收藏」页，不在库里重复；下架的条目由 recentModels 自动丢。
      const recentInLib = recentModels.filter(model => !meta.favorites.includes(model.slug));
      if (recentInLib.length > 0) groups.push({ key: 'recent', label: '最近用过', models: recentInLib });
      // 按基础设施分类分组（物料库与户外规划同一套口径），类目内维持库里的顺序。
      const byGroup = new Map<string, OnlineModel[]>();
      for (const model of libraryShown) {
        const key = materialGroupLabel(model.bucket);
        const list = byGroup.get(key) ?? [];
        list.push(model); byGroup.set(key, list);
      }
      const order = new Map<string, number>(MATERIAL_GROUP_LABELS.map((label, index) => [label, index]));
      for (const [key, models] of [...byGroup.entries()].sort((a, b) => {
        const ai = order.get(a[0]) ?? Number.MAX_SAFE_INTEGER;
        const bi = order.get(b[0]) ?? Number.MAX_SAFE_INTEGER;
        return ai - bi;
      })) groups.push({ key, label: key, models });
    }
    const searching = Boolean(query.trim());
    const UsersIcon = planningIcon('users');
    /**
     * 2026-12-01 用户：「素材里面的所有都参考物料的视觉卡片去改。原来的那种下拉全都改了」——
     * 人群不再是一行行带箭头的折叠行，改成与 3D 物品/规划图标同一张分类卡：
     * 三张真缩略图（漫游角色全身照 + 该类模型）+ 名字 + 数量，点卡在原位展开网格。
     */
    const crowdCard = (opts: { id: string; name: string; count: number; open: boolean; preview: ReactNode; body?: ReactNode }) => opts.count === 0
      ? <div key={opts.id} data-crowd-type={opts.id} className="sc-lib-cat is-empty" aria-label={`${opts.name} 0`}>
        <span className="sc-lib-cat-prev is-icon" aria-hidden="true"><UsersIcon size={20} strokeWidth={1.5}/></span>
        <span className="sc-lib-cat-foot">
          <span className="sc-lib-tree-name">{opts.name}</span>
          <span className="sc-lib-cat-count">0</span>
        </span>
      </div>
      : <Fragment key={opts.id}>
        <button type="button" data-crowd-type={opts.id}
          className={`sc-lib-cat${opts.open ? ' is-open' : ''}`}
          aria-label={`${opts.name} ${opts.count}`} aria-expanded={opts.open}
          onClick={() => setCrowdSection(current => (current === opts.id ? null : opts.id))}>
          {opts.preview}
          {/* 2026-12-01 用户：「二级的这个备注删掉。我说过了」——人群卡只留名字与数量。 */}
          <span className="sc-lib-cat-foot">
            <span className="sc-lib-tree-name">{opts.name}</span>
            <span className="sc-lib-cat-count">{opts.count}</span>
          </span>
        </button>
        {opts.open && <div className="sc-lib-cat-drawer" role="group" aria-label={`${opts.name} 内容`}>{opts.body}</div>}
      </Fragment>;
    // 分类卡：一类一张，预览用该类最前面几件素材的真图（规划图标 = OnePlan 贴图，3D 库 = 模型缩略图）。
    // `compact` 是同一个卡片的子级尺寸；`open` 只做选中态与 aria-expanded，不换页。
    const catButton = (opts: { key?: string; compact?: boolean; open?: boolean; label: string; count: number; preview?: ReactNode; onOpen: () => void }) => (
      <button key={opts.key} type="button"
        className={`sc-lib-cat${opts.compact ? ' is-compact' : ''}${opts.open ? ' is-open' : ''}`}
        aria-label={`${opts.label} ${opts.count}`}
        aria-expanded={opts.open}
        onClick={opts.onOpen}>
        {opts.preview}
        <span className="sc-lib-cat-foot">
          <span className="sc-lib-tree-name">{opts.label}</span>
          <span className="sc-lib-cat-count">{opts.count}</span>
        </span>
      </button>
    );
    /** 点卡就在卡下方展开（再点收起），同时只开一张；换卡时二级自动收回。 */
    const toggleCard = (card: LibraryCategory) => {
      setOpenSub(null);
      setOpenCard(current => (current === card ? null : card));
    };
    const catBlock = (opts: { card: LibraryCategory; label: string; count: number; preview?: ReactNode; body: () => ReactNode }) => {
      const open = openCard === opts.card;
      return <Fragment key={opts.card}>
        {catButton({ label: opts.label, count: opts.count, preview: opts.preview, open, onOpen: () => toggleCard(opts.card) })}
        {open && <div className="sc-lib-cat-drawer" role="group" aria-label={`${opts.label} 内容`}>
          {opts.body()}
        </div>}
      </Fragment>;
    };
    // 卡片预览和网格里的缩略图用同一套渲染（同一张图、同一 contain、规划类同一色板）：
    // 预览改成该类最前面四件的真实缩略图拼的四格，不再另画一张代表图。
    const planThumb = (entry: LibraryEntry) => <img src={oneplanStickerSrc(entry.sticker)} alt="" loading="lazy"/>;
    const modelThumb = (model: OnlineModel) => <MaterialThumb src={model.thumb}/>;
    const catPreview = (cells: { node: ReactNode; bg?: string }[]) => (
      <span className="sc-lib-cat-prev" aria-hidden="true">
        {cells.map((cell, index) => (
          <span className="sc-lib-cat-cell" key={index} style={cell.bg ? { background: cell.bg } : undefined}>{cell.node}</span>
        ))}
      </span>
    );
    const planCells = (entries: readonly LibraryEntry[]) => entries.slice(0, 3).map(entry => ({ node: planThumb(entry), bg: libraryEntryColor(entry) }));
    const modelCells = (models: readonly OnlineModel[] | undefined) => (models ?? []).slice(0, 3).map(model => ({ node: modelThumb(model) }));
    /** 管理员素材的预览：拿得到图的才进四格，没有图就不占格。 */
    const officialCells = (cards: readonly GeneratedCard[]) => cards.flatMap(card => card.image ? [{ node: <MaterialThumb src={card.image}/> }] : []).slice(0, 3);
    // 一件都没有的类目不留空白格，回落到类目图标（例：收藏为空）。
    const catIcon = (icon: ReactNode) => <span className="sc-lib-cat-prev is-icon" aria-hidden="true">{icon}</span>;
    const catPreviewOr = (cells: { node: ReactNode; bg?: string }[], icon: ReactNode) => cells.length ? catPreview(cells) : catIcon(icon);
    const tile = (model: OnlineModel, withFavorite = false) => {
      const name = onlineModelDisplayName(model);
      const favorited = meta.favorites.includes(model.slug);
      const entry = planEntryForModel(model, planEntries);
      const sticker = entry?.sticker ?? null;
      return <li className="sc-lib-tile is-object" key={model.slug}>
        <button type="button" className="sc-lib-tile-btn" disabled={disabled || (busy !== null && !batchRunning.current)} aria-busy={busy === model.slug || undefined}
          draggable={!disabled && busy === null}
          onDragStart={event => {
            if (disabled || busy !== null) { event.preventDefault(); return; }
            const payload = planCatalogDragFor({ slug: model.slug, name, width: model.width, depth: model.depth, ...(Number.isFinite(model.height) && model.height > 0 ? { height: model.height } : {}), ...(sticker ? { stickerSlug: sticker.slug } : {}) });
            attachPlanCatalogDrag(event.dataTransfer, payload);
            event.dataTransfer.setData(CATALOG_DRAG_MIME, `online:${model.slug}`);
            event.dataTransfer.effectAllowed = 'copy';
          }}
          onDragEnd={() => clearPlanCatalogDrag()}
          onClick={() => clickModel(model)} aria-label={`添加${name}`} title={`${model.name}\n拖到场地落下，或点一下再点场地选位`}>
          <span className="sc-lib-tile-thumb"><span className="sc-lib-tile-photo">{model.thumb ? <MaterialThumb src={model.thumb}/> : <span className="sc-material-thumb-empty">▦</span>}</span><PlanIconBadge sticker={sticker} color={entry ? libraryEntryColor(entry) : undefined} dimmed={dimPlanIcons}/></span>
          <span className="sc-lib-tile-name">{name}</span>
        </button>
        {withFavorite && <button type="button" className={`sc-lib-star${favorited ? ' is-favorite' : ''}`} aria-label={`${favorited ? '取消收藏' : '收藏'}物料 ${name}`} aria-pressed={favorited} onClick={() => writeMeta(toggleFavorite(meta, model.slug))}><Star size={12} fill={favorited ? 'currentColor' : 'none'} aria-hidden="true"/></button>}
      </li>;
    };
    const generatedTile = (card: GeneratedCard, withFavorite = false) => {
      const pendingCard = card.id.startsWith('pending:');
      const favorited = meta.favorites.includes(card.id);
      // 本机生成的卡显示四态；云端队列产物（shipped）本来就有 asset_id，不重复标。
      const cloudRecord = !pendingCard && !card.shipped ? cloudRecords[card.id] : undefined;
      const cloudState = cloudRecord ? assetCloudLabel(cloudRecord.state, cloudRecord.progress) : '';
      // 没有预览图时名字必须常驻。旧占位只画一个「生」，叠层名字又要悬停才出现，折叠椅看起来是空卡。
      const noPreview = !card.image;
      return <li className={`sc-lib-tile is-object${noPreview ? ' is-no-preview' : ''}`} key={card.id}>
        <button type="button" className="sc-lib-tile-btn" disabled={disabled || busy !== null}
          draggable={!disabled && busy === null && !pendingCard}
          onDragStart={event => beginGeneratedDrag(event, card)}
          onDragEnd={() => clearPlanCatalogDrag()}
          onClick={() => clickGenerated(card)} aria-label={`${pendingCard ? `取回${card.name}` : `添加${card.name}`}${cloudState ? `（${cloudState}）` : ''}`} title={pendingCard ? `${card.name}\n生成中，点一下立即取回` : `${card.name}\n拖到场地落下，或点一下再点场地选位${cloudState ? `\n云端状态：${cloudState}` : ''}`}>
          <span className="sc-lib-tile-thumb"><span className="sc-lib-tile-photo">{card.image ? <MaterialThumb src={card.image}/> : <span className="sc-material-thumb-empty" aria-hidden="true">{pendingCard ? <Loader2 className="cr-spin" size={12}/> : null}</span>}</span></span>
          <span className="sc-lib-tile-name">{card.name}{cloudState && <small> · {cloudState}</small>}</span>
        </button>
        {withFavorite && <button type="button" className={`sc-lib-star${favorited ? ' is-favorite' : ''}`} aria-label={`${favorited ? '取消收藏' : '收藏'}物料 ${card.name}`} aria-pressed={favorited} onClick={() => writeMeta(toggleFavorite(meta, card.id))}><Star size={12} fill={favorited ? 'currentColor' : 'none'} aria-hidden="true"/></button>}
        {!pendingCard && <button type="button" className="sc-lib-info" aria-label={`查看${card.name}详情`} title="查看物料详情" onClick={() => setDetailCard(card)}><Info size={12} aria-hidden="true"/></button>}
      </li>;
    };
    const modelRow = (model: OnlineModel) => tile(model, true);
    const planningManifest = planEntries.filter(entry => !entry.packId);
    const planningPacks = planEntries.filter(entry => !!entry.packId);
    const planningVehicles = vehicleIconItems(planningManifest);
    const planningIndoor = indoorItems(planningManifest);
    const planningClasses = infraBuckets(withoutIndoor(planningManifest));
    const planningEvents = [...planningPacks, ...(extraBucket(planningManifest)[0]?.items ?? [])];
    /** 规划图标：17 类先按卡片归位，卡里再保留原类目名做二级。 */
    const planningCardClasses = new Map<LibraryCategory, { label: string; items: LibraryEntry[] }[]>();
    for (const bucket of planningClasses) {
      const card = cardForInfraClass(bucket.label);
      if (!card) continue;
      const list = planningCardClasses.get(card) ?? [];
      list.push({ label: bucket.label, items: [...bucket.items] });
      planningCardClasses.set(card, list);
    }
    const planningCardItems = (card: LibraryCategory): LibraryEntry[] => (planningCardClasses.get(card) ?? []).flatMap(group => group.items);
    const planningCardDefs: { card: LibraryCategory; items: LibraryEntry[]; classes: { label: string; items: LibraryEntry[] }[] }[] = [
      { card: 'vehicles', items: planningVehicles, classes: [] },
      { card: 'indoor', items: planningIndoor, classes: [] },
      { card: 'site', items: planningCardItems('site'), classes: planningCardClasses.get('site') ?? [] },
      { card: 'traffic', items: planningCardItems('traffic'), classes: planningCardClasses.get('traffic') ?? [] },
      { card: 'equipment', items: planningCardItems('equipment'), classes: planningCardClasses.get('equipment') ?? [] },
      { card: 'dining', items: planningCardItems('dining'), classes: planningCardClasses.get('dining') ?? [] },
    ];
    type UnifiedGroup = LibraryCategory;
    const vehicleSlugs = new Set(planningVehicles.map(entry => entry.slug));
    const indoorSlugs = new Set(planningIndoor.map(entry => entry.slug));
    const eventSlugs = new Set(planningEvents.map(entry => entry.slug));
    const unifiedGroupForModel = (model: OnlineModel): UnifiedGroup => {
      const entry = planEntryForModel(model, planEntries);
      if (entry && vehicleSlugs.has(entry.slug)) return 'vehicles';
      if (entry && indoorSlugs.has(entry.slug)) return 'indoor';
      // 绿植先于活动判定：同一张植物模型也可能挂着「景点」类规划图标（`eventSlugs`）。
      if (GARDEN_BUCKETS.includes(model.bucket)) return 'garden';
      if (entry && eventSlugs.has(entry.slug)) return 'events';
      const materialGroup = materialGroupLabel(model.bucket);
      if (materialGroup === '车辆') return 'vehicles';
      if (materialGroup === CROWD_GROUP_LABEL) return 'labor';
      if (ACTIVITY_BUCKETS.includes(model.bucket)) return 'events';
      return cardForBucket(model.bucket);
    };
    const unifiedGroupForOfficial = (card: GeneratedCard): UnifiedGroup => {
      const name = card.name.toLowerCase();
      if (/车|vehicle|truck|bus|van|taxi|bike/.test(name)) return 'vehicles';
      if (/人|角色|员工|工作人员|保安|警察|志愿者|person|worker|staff/.test(name)) return 'labor';
      if (/门|窗|墙|楼梯|电梯|door|window|wall|stair|elevator/.test(name)) return 'indoor';
      if (/花|绿植|园艺|植物|盆栽|garden|flower|plant|shrub/.test(name)) return 'garden';
      if (/婚礼|舞台|签到|节庆|装饰|活动|wedding|stage|event|decor/.test(name)) return 'events';
      if (/椅|桌|凳|沙发|柜|吧台|凳|餐|厨|chair|table|sofa|desk|cabinet|bar|counter/.test(name)) return 'dining';
      if (/灯|音响|音箱|麦克风|屏|投影|标识|导视|旗|light|screen|speaker|camera|sign/.test(name)) return 'equipment';
      if (/锥桶|停车|限速|路障|traffic|bollard/.test(name)) return 'traffic';
      return 'site';
    };
    // 「工作人员」卡已撤（2026-12-01）：人物与人员类素材仍归 labor 桶，只是不再渲染这张卡；
    // 它们照旧能从「我的生成」与收藏进入，布岗在规划档。
    const unifiedModels = new Map<UnifiedGroup, OnlineModel[]>(LIBRARY_CARD_ORDER.map(card => [card, []]));
    for (const model of libraryModels) unifiedModels.get(unifiedGroupForModel(model))!.push(model);
    const unifiedOfficial = new Map<UnifiedGroup, GeneratedCard[]>(LIBRARY_CARD_ORDER.map(card => [card, []]));
    for (const card of officialGenerated) {
      if (!meta.favorites.includes(card.id)) unifiedOfficial.get(unifiedGroupForOfficial(card))!.push(card);
    }
    const unifiedCount = (group: UnifiedGroup) => unifiedModels.get(group)!.length + unifiedOfficial.get(group)!.length;
    // 2026-11-30 用户指令（素材截图里「工作人员 0 / 这一类还没有可用物品」）：「这个去掉」——
    // 一件都没有的那一类不再占一行（3D 物品是异步载入的，载入完确实没有的也不该留一行 0）。
    const unifiedHas = (group: UnifiedGroup) => unifiedCount(group) > 0;
    const planningFavorites = favoriteModels.flatMap(model => {
      const entry = planEntryForModel(model, planEntries);
      return entry ? [entry] : [];
    });
    const modelByPlanSlug = new Map<string, OnlineModel>();
    for (const model of libraryModels) {
      const entry = planEntryForModel(model, planEntries);
      if (entry && !modelByPlanSlug.has(entry.slug)) modelByPlanSlug.set(entry.slug, model);
    }
    const planningTile = (entry: LibraryEntry) => {
      const model = modelByPlanSlug.get(entry.slug);
      return <li className="sc-lib-tile is-object" key={entry.id}>
        <button type="button" className="sc-lib-tile-btn" disabled={!model || disabled || busy !== null}
          onClick={() => { if (model) clickModel(model); }}
          aria-label={model ? `添加${entry.nameZh}` : `${entry.nameZh} 暂未关联 3D 物品`}
          title={model ? `${entry.nameZh}\n规划图标与 3D 物品已关联` : `${entry.nameZh}\n暂未关联 3D 物品`}>
          <span className="sc-lib-tile-thumb"><span className="sc-lib-tile-photo sc-lib-plan-photo" style={{ background: libraryEntryColor(entry) }}>
            {planThumb(entry)}
          </span></span>
          <span className="sc-lib-tile-name">{entry.nameZh}</span>
        </button>
      </li>;
    };
    const planningGrid = (entries: readonly LibraryEntry[], label: string) => entries.length
      ? <ul className="sc-lib-grid sc-lib-tree-panel" aria-label={label}>{entries.map(planningTile)}</ul>
      : <p className="sc-lib-empty"><span>这一类还没有可用物品</span></p>;
    const planningFavCount = planningFavorites.length + favoriteGenerated.length;
    const planningDrawer = (card: LibraryCategory): ReactNode => {
      if (card === 'fav') {
        return planningFavCount === 0
          ? <p className="sc-lib-empty"><Star size={14} aria-hidden="true"/><span>还没有收藏</span></p>
          : <ul className="sc-lib-grid sc-lib-tree-panel" aria-label="收藏">{planningFavorites.map(planningTile)}{favoriteGenerated.map(item => generatedTile(item, true))}</ul>;
      }
      if (card === 'events') return planningGrid(planningEvents, '活动');
      const def = planningCardDefs.find(item => item.card === card);
      if (!def) return null;
      if (def.classes.length < 2) return planningGrid(def.items, LIBRARY_CATEGORY_LABEL[card]);
      const active = def.classes.find(group => group.label === openSub) ?? null;
      return <>
        <div className="sc-lib-subcats">
          {def.classes.map(group => catButton({
            key: group.label, compact: true, open: openSub === group.label, label: group.label, count: group.items.length,
            preview: catPreview(planCells(group.items)),
            onOpen: () => setOpenSub(current => (current === group.label ? null : group.label)),
          }))}
        </div>
        {active && planningGrid(active.items, active.label)}
      </>;
    };
    const planningView = <div className="sc-lib-cats is-plan" aria-label="规划图标分类">
      {catBlock({ card: 'fav', label: '收藏', count: planningFavCount, preview: catPreviewOr(planCells(planningFavorites), <Star size={18} strokeWidth={1.75} aria-hidden="true"/>), body: () => planningDrawer('fav') })}
      {planningCardDefs.map(def => catBlock({
        card: def.card, label: LIBRARY_CATEGORY_LABEL[def.card], count: def.items.length,
        preview: catPreview(planCells(def.items)), body: () => planningDrawer(def.card),
      }))}
      {catBlock({ card: 'events', label: '活动', count: planningEvents.length, preview: catPreview(planCells(planningEvents)), body: () => planningDrawer('events') })}
    </div>;
    const unifiedGrid = (group: UnifiedGroup, label: string) => {
      const models = unifiedModels.get(group)!;
      const official = unifiedOfficial.get(group)!;
      return models.length + official.length > 0
        ? <ul className="sc-lib-grid sc-lib-tree-panel" aria-label={label}>{models.map(modelRow)}{official.map(card => generatedTile(card, true))}</ul>
        : <p className="sc-lib-empty"><span>这一类还没有可用物品</span></p>;
    };
    // 3D 库的二级：按物料库同一套 17 类口径（materialGroupLabel）再分。
    // 官方生成素材没有家族，归到物料库已有的「其他」桶；不足两类就不给这一层。
    const libSubEntries = (group: UnifiedGroup) => {
      const map = new Map<string, OnlineModel[]>();
      for (const model of unifiedModels.get(group) ?? []) {
        const label = materialGroupLabel(model.bucket);
        const list = map.get(label) ?? [];
        list.push(model); map.set(label, list);
      }
      const order = new Map<string, number>(MATERIAL_GROUP_LABELS.map((label, index) => [label, index]));
      const entries = [...map.entries()]
        .sort((a, b) => (order.get(a[0]) ?? Number.MAX_SAFE_INTEGER) - (order.get(b[0]) ?? Number.MAX_SAFE_INTEGER))
        .map(([label, models]) => ({ label, models, official: [] as GeneratedCard[] }));
      const official = unifiedOfficial.get(group) ?? [];
      if (official.length > 0) {
        const other = entries.find(entry => entry.label === '其他');
        if (other) other.official.push(...official);
        else entries.push({ label: '其他', models: [], official: [...official] });
      }
      return entries;
    };
    // 3D 库的二级：按物料库同一套 17 类口径（materialGroupLabel）再分；不足两类直接平铺。
    const unifiedDrawer = (card: LibraryCategory): ReactNode => {
      if (card === 'fav') {
        return favoriteRows === 0
          ? <p className="sc-lib-empty"><Star size={14} aria-hidden="true"/><span>还没有收藏</span></p>
          : <ul className="sc-lib-grid sc-lib-tree-panel" role="list" aria-label="收藏">{favoriteModels.map(model => tile(model, true))}{favoriteGenerated.map(item => generatedTile(item, true))}</ul>;
      }
      const subs = libSubEntries(card);
      const subLevel = subs.filter(entry => entry.label !== '其他').length >= 2;
      if (!subLevel) return unifiedGrid(card, LIBRARY_CATEGORY_LABEL[card]);
      const active = subs.find(entry => entry.label === openSub) ?? null;
      return <>
        <div className="sc-lib-subcats">
          {subs.map(entry => catButton({
            key: entry.label, compact: true, open: openSub === entry.label, label: entry.label,
            count: entry.models.length + entry.official.length,
            preview: catPreview([...modelCells(entry.models), ...officialCells(entry.official)].slice(0, 3)),
            onOpen: () => setOpenSub(current => (current === entry.label ? null : entry.label)),
          }))}
        </div>
        {active && <ul className="sc-lib-grid sc-lib-tree-panel" aria-label={active.label}>{active.models.map(modelRow)}{active.official.map(item => generatedTile(item, true))}</ul>}
      </>;
    };
    const unified3dView = <div className="sc-lib-cats" aria-label="3D 物品分类">
      {catBlock({ card: 'fav', label: '收藏', count: favoriteRows, preview: catPreviewOr(modelCells(favoriteModels), <Star size={18} strokeWidth={1.75} aria-hidden="true"/>), body: () => unifiedDrawer('fav') })}
      {LIBRARY_CARD_STACK.map(card => unifiedHas(card) && catBlock({
        card, label: LIBRARY_CATEGORY_LABEL[card], count: unifiedCount(card),
        preview: catPreview(modelCells(unifiedModels.get(card))),
        body: () => unifiedDrawer(card),
      }))}
    </div>;
    // 风格套的缩略图就是一格小色板：不生成图片，靠四块颜色认出这一套。
    const styleThumb = (bundle: StyleBundle, small = false) => <span className={`sc-lib-style-thumb${small ? ' is-small' : ''}`} aria-hidden="true">
      {bundle.swatches.map(color => <span className="sc-lib-style-swatch" key={color} style={{ background: color }}/>)}
    </span>;
    // 这一屏的缩略图提前预热（命中缓存的直接跳过）：切页/翻页后滚到哪一格都已经是图。
    warmMaterialThumbs(pane === 'mine'
      ? mineGenerated.map(card => card.image)
      : pane === 'crowd'
        ? peopleModels.map(model => model.thumb)
        : searching
          ? libraryShown.map(model => model.thumb)
          : [
            ...(openCard === 'fav' ? [...favoriteModels.map(model => model.thumb), ...favoriteGenerated.map(card => card.image)] : []),
            ...((openCard && openCard !== 'fav') ? unifiedModels.get(openCard)!.map(model => model.thumb) : []),
          ]);
    // 点哪一块就切到哪一页并展开：tabs 与素材同属一张卡，切换即看到完整内容。
    return <div className="sc-lib-wrap sc-lib-shell is-browse">
      {assetKind === 'legacy' && <nav className="sc-library-tabs-equal" aria-label="物料来源">
        <button type="button" aria-pressed={pane === 'lib'} onClick={() => setLegacyPane('lib')}>物料库</button>
        <button type="button" aria-pressed={pane === 'mine'} onClick={() => setLegacyPane('mine')}>我的生成</button>
      </nav>}
      <div className="sc-lib-results" aria-live="polite">
        {pane === 'crowd' ? <div className="sc-lib-cats is-crowd" aria-label="不同人群">
          {CROWD_TYPES.map(type => {
            const models = crowdTypeModelSlugs(type.id).flatMap(slug => {
              const model = peopleModels.find(entry => entry.slug === slug);
              return model ? [model] : [];
            });
            const roles = walkRoles.filter(role => walkRoleCrowdType(role) === type.id);
            const count = models.length + roles.length;
            const open = crowdSection === type.id;
            // 没模型的类目仍然占一格：以前整行消失，用户会以为类目丢了（2026-11-20）。
            // 2026-12-01 用户：「待补模型不用提醒。就是 0 呗」——只留数量，不写「待补模型」。
            if (count === 0) return crowdCard({ id: type.id, name: type.name, count, open, preview: null });
            return crowdCard({
              id: type.id, name: type.name, count, open,
              preview: catPreview([
                // eslint-disable-next-line @next/next/no-img-element
                ...roles.slice(0, 3).map(role => ({ node: <img src={role.image} alt="" loading="lazy"/> })),
                ...modelCells(models),
              ].slice(0, 3)),
              body: <ul className="sc-lib-grid sc-lib-tree-panel" aria-label={`${type.name}模型`}>
                {roles.map(role => <li className="sc-lib-tile" key={role.id}>
                  <button type="button" className={`sc-lib-tile-btn${role.selected ? ' is-selected' : ''}`}
                    aria-pressed={role.selected} disabled={!role.walkable}
                    aria-label={role.walkable ? `选用${role.name}漫游` : `${role.name}无法漫游`}
                    title={role.note ?? (role.selected ? '当前角色，右侧「进入漫游」用它' : `点一下换成${role.name}`)}
                    onClick={role.onSelect}>
                    <span className="sc-lib-tile-thumb">
                      <span className="sc-lib-tile-photo">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={role.image} alt={`${role.name}全身预览`} loading="lazy"/>
                      </span>
                      <span className="sc-lib-tile-badge">漫游</span>
                    </span>
                    <span className="sc-lib-tile-name">{role.name}</span>
                  </button>
                </li>)}
                {models.map(model => tile(model, true))}
              </ul>,
            });
          })}
          {walkRoles.length === 0 && walkRoleSlot && <div className="sc-lib-crowd-slot">{walkRoleSlot}</div>}
        </div> : pane === 'mine'
            ? <>
              {cloudNote ? <p className="sc-lib-empty" role="status">{cloudNote}</p> : null}
              {mineGenerated.length === 0 && styleRuns.length === 0 && !cloudNote && <p className="sc-lib-empty"><Sparkles size={14} aria-hidden="true"/><span>{assetKind === 'files' ? '暂无生成文件' : '还没有生成过'}</span></p>}
              {mineGenerated.length > 0 && <ul className="sc-lib-grid" aria-label={assetKind === 'files' ? '用户生成' : undefined}>{mineGenerated.map(card => generatedTile(card, true))}</ul>}
              {/* Bingo 配过的整套记在这里：一行一套，点一下再放一次。 */}
              {styleRuns.length > 0 && <ul className="sc-lib-style-list" aria-label="配过的风格套">
                {styleRuns.map(run => {
                  const bundle = findStyleBundle(run.style, window.localStorage);
                  if (!bundle) return null;
                  return <li className="sc-lib-style-row" key={run.style}>
                    <button type="button" className="sc-lib-style-btn" disabled={disabled || busy !== null} onClick={() => placeStyleBundle(bundle)} aria-label={`再放一套${bundle.name}`} title={`${bundle.name}\n点一下再放一套`}>
                      {styleThumb(bundle, true)}
                      <span className="sc-lib-style-body"><strong>{bundle.name}</strong><small>整套 · {bundle.note}</small></span>
                    </button>
                  </li>;
                })}
              </ul>}
            </>
            : <>
            {/* 库不再挂「按风格配一套」——入口在 Bingo。这里只按类目浏览单件。导入入口在卡片底栏。 */}
            {/* 2026-11-18 用户：搜索要对齐户外目录——胶囊（放大镜 + 输入 + 右侧圆钮）；
                圆钮切「一行四张」平铺浏览，再点回分类浏览。 */}
            <div className="sc-catalog-search sc-lib-search">
              <Search size={15} aria-hidden="true" className="sc-catalog-search-icon"/>
              <input
                aria-label="搜索全库线上模型"
                placeholder="搜索物料（中文 / English / slug）"
                value={query}
                onChange={event => setQuery(event.target.value)}
              />
              <button
                type="button"
                className="sc-catalog-search-toggle"
                data-testid="material-grid-toggle"
                aria-pressed={libGrid}
                aria-label={libGrid ? '切回 3D 物品分类' : '切换到规划图标分类'}
                title={libGrid ? '切回 3D 物品分类' : '切换到规划图标分类'}
                onClick={() => setLibGrid(open => !open)}
              >
                {libGrid ? <LayoutGrid size={16} aria-hidden="true"/> : <ClipboardList size={16} aria-hidden="true"/>}
              </button>
            </div>
            {libGrid ? planningView : searching ? <>
              <ul className="sc-lib-list">
                {groups.map(group => <li className="sc-lib-group" key={group.key}>
                  {group.label && <small><span>{group.label}</span></small>}
                  <ul className="sc-lib-grid">{group.models.map(modelRow)}</ul>
                </li>)}
                {officialGenerated.some(card => nameMatches(card.name, query)) && <li className="sc-lib-group">
                  <ul className="sc-lib-grid">{officialGenerated.filter(card => nameMatches(card.name, query)).map(card => generatedTile(card, true))}</ul>
                </li>}
              </ul>
              {libraryFiltered.length === 0 && !officialGenerated.some(card => nameMatches(card.name, query)) && <p className="sc-lib-empty"><LayoutGrid size={14} aria-hidden="true"/><span>没有匹配的模型</span></p>}
              {libraryFiltered.length > libraryShown.length && <button type="button" className="sc-lib-more" onClick={() => setVisible(current => current + PAGE_SIZE)}><span>加载更多</span><ChevronDown size={13} aria-hidden="true"/></button>}
            </> : libraryModels.length === 0 && favoriteRows === 0 && officialGenerated.length === 0 ? (
              <p className="sc-lib-empty"><LayoutGrid size={14} aria-hidden="true"/><span>库里没有可用的公共素材</span></p>
            ) : unified3dView}
          </>}
        {placeError && <p className="sc-warning sc-material-note" role="alert">{placeError}</p>}
        {metaUnsaved && <p className="sc-warning sc-material-note" role="status">收藏和挂载只在本次页面有效：浏览器没允许写本地存储，刷新后会丢。</p>}
        {queuedCount>0 && <p className="sc-material-note" role="status">还有 {queuedCount} 件等待添加。</p>}
        {limitMessage && <p className="sc-warning sc-material-note" role="status">{limitMessage}</p>}
      </div>
      {/* 2026-12-01 用户：删掉底栏的「拖到地图上放置」。底栏只留「我的物料」导入位，没有导入位就不占位。 */}
      {pane === 'lib' && importSlot ? <footer className="sc-lib-dock-foot">
        <section className="sc-my-materials" aria-label="我的物料">{importSlot}</section>
      </footer> : null}
      {detailModal}
    </div>;
  }

  // 抽屉形态同理：当前这一屏先预热，滚动时不再逐格从 ◇ 起。
  warmMaterialThumbs([...shown.map(model => model.thumb), ...recentModels.map(model => model.thumb), ...generatedShown.map(card => card.image)]);

  return <>
    <div className="sc-material-toolbar">
      <div ref={bucketRail} className="sc-bucket-rail" role="group" aria-label="线上模型分类" data-overflow={bucketMore ? 'more' : undefined}>
        {chip('', '全部', index.models.length, LayoutGrid, false)}
        {tagDraft
          ? <form className="sc-bucket-add-form" onSubmit={event => { event.preventDefault(); createTag(); }}>
            <input aria-label="新标签名称" value={tagName} maxLength={16} placeholder="新标签" onChange={event => setTagName(event.target.value)}/>
            <button type="submit" aria-label="确认新标签">添加</button>
          </form>
          : <button type="button" className="sc-bucket-add" aria-label="标签" title="标签" onClick={() => { setTagDraft(true); setTagError(''); }}><Tag size={13} aria-hidden="true"/></button>}
        {chip('__fav', '收藏', favoriteCount, Star)}
        {chip('__generated', '生成', generatedCount, Sparkles)}
        {index.buckets.map(entry => chip(entry.key, entry.label, entry.count))}
        {meta.customTags.map(tag => chip(`tag:${tag}`, tag, Object.values(meta.assignments).filter(tags => tags.includes(tag)).length))}
      </div>
      {/* 搜索框常驻：不再折叠成图标，也不依赖 focus 展开；对齐 shelf 形态。 */}
      <label className="sc-search-mini is-open">
        <Search size={16} aria-hidden="true"/>
        <input aria-label="搜索全库线上模型" placeholder="搜索" value={query} onChange={event => setQuery(event.target.value)}/>
      </label>
    </div>
    {tagError && <p className="sc-warning sc-material-note" role="alert">{tagError}</p>}
    {armedTag && <p className="sc-note sc-material-note" role="status">点物料角上的标签，把它挂到「{armedTag}」。<button type="button" className="sc-button" onClick={() => setArmedTag('')}>完成挂标签</button></p>}
    {placeError && <p className="sc-warning sc-material-note" role="alert">{placeError}</p>}
    {metaUnsaved && <p className="sc-warning sc-material-note" role="status">收藏和挂载只在本次页面有效：浏览器没允许写本地存储，刷新后会丢。</p>}
    {queuedCount>0 && <p className="sc-material-note" role="status">还有 {queuedCount} 件等待添加。</p>}
    {limitMessage && <p className="sc-warning sc-material-note" role="status">{limitMessage}</p>}
    {/* 最近用过：纯本地，浏览态才挂；搜索/选分类时让位给结果。 */}
    {recentModels.length > 0 && !query.trim() && !bucket && (
      <div className="sc-recent-strip" aria-label="最近用过">
        <span className="sc-recent-label">最近用过</span>
        <ul className="sc-recent-list">
          {recentModels.map(model => {
            const name = onlineModelDisplayName(model);
            return <li className="sc-recent-item" key={model.slug}>
              <button type="button" className="sc-recent-tile" disabled={disabled || (busy !== null && !batchRunning.current)} onClick={() => clickModel(model)} aria-label={`添加${name}`} title={`${model.name}\n拖到场地落下，或点一下再点场地选位`}>
                <span className="sc-recent-thumb">{model.thumb ? <MaterialThumb src={model.thumb}/> : <span className="sc-material-thumb-empty">▦</span>}</span>
                <span className="sc-recent-name">{name}</span>
              </button>
            </li>;
          })}
        </ul>
        <button type="button" className="sc-recent-clear" aria-label="清空最近用过" onClick={() => setRecent(clearRecentSlugs(window.localStorage))}>清空</button>
      </div>
    )}
    <div ref={cards.setRef} onKeyDown={cards.onKeyDown} className="sc-material-rail" role="group" aria-label="线上模型" tabIndex={0}>
      {importSlot}
      <MaterialCreateCell {...(controller ? { controller } : {})} disabled={disabled} variant="tile" onGenerate={() => openGenerationSheet({ task: 'model', scope: 'material' })}/>
      {shown.length === 0 && generatedShown.length === 0 && <p className="sc-muted sc-material-empty">{bucket.startsWith('tag:') ? '还没有物料挂上这个标签。' : '没有匹配的模型。'}</p>}
      {shown.map(model => {
        const name = onlineModelDisplayName(model);
        const favorite = meta.favorites.includes(model.slug);
        const tagged = armedTag ? (meta.assignments[model.slug] ?? []).includes(armedTag) : false;
        const entry = planEntryForModel(model, planEntries);
        const sticker = entry?.sticker ?? null;
        return <div className="sc-material-tile" key={model.slug}>
          <button type="button" className="sc-material-card" disabled={disabled || (busy !== null && !batchRunning.current)}
            draggable={!disabled && busy === null} onDragStart={event => {
              if (disabled || busy !== null) { event.preventDefault(); return; }
              event.dataTransfer.setData(CATALOG_DRAG_MIME, `online:${model.slug}`);
              const payload = planCatalogDragFor({ slug: model.slug, name, width: model.width, depth: model.depth, ...(Number.isFinite(model.height) && model.height > 0 ? { height: model.height } : {}), ...(sticker ? { stickerSlug: sticker.slug } : {}) });
              attachPlanCatalogDrag(event.dataTransfer, payload);
              event.dataTransfer.effectAllowed = 'copy';
              const thumb = event.currentTarget.querySelector('.sc-lib-tile-photo img');
              if (thumb) event.dataTransfer.setDragImage(thumb, thumb.clientWidth / 2, thumb.clientHeight / 2);
            }}
            onDragEnd={() => clearPlanCatalogDrag()}
            onClick={() => clickModel(model)} aria-label={`添加${name}`} title={`${model.name}\n拖到空间或直接点击添加`}>
            <span className="sc-material-preview">
              <span className="sc-lib-tile-photo">{model.thumb
                ? <MaterialThumb src={model.thumb}/>
                : <span className="sc-material-thumb-empty">暂无预览</span>}</span>
              <PlanIconBadge sticker={sticker} color={entry ? libraryEntryColor(entry) : undefined} dimmed={dimPlanIcons}/>
              {busy === model.slug && <span className="sc-material-add"><Loader2 className="cr-spin" size={12}/></span>}
            </span>
            <span className="sc-material-name">{name}</span>
          </button>
          <button type="button" className={`sc-material-star${favorite ? ' is-on' : ''}`} aria-pressed={favorite} aria-label={favorite ? `取消收藏物料 ${name}` : `收藏物料 ${name}`} onClick={() => writeMeta(toggleFavorite(meta, model.slug))}>
            <Star size={14} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true"/>
          </button>
          {armedTag && <button type="button" className={`sc-material-tagpin${tagged ? ' is-on' : ''}`} aria-pressed={tagged} aria-label={tagged ? `从${armedTag}卸下${name}` : `把${name}挂上${armedTag}`} onClick={() => writeMeta(toggleAssignment(meta, model.slug, armedTag))}>{tagged ? '已挂' : '挂上'}</button>}
        </div>;
      })}
      {generatedShown.map(card => {
        const favorite = meta.favorites.includes(card.id);
        const tagged = armedTag ? (meta.assignments[card.id] ?? []).includes(armedTag) : false;
        const pendingCard = card.id.startsWith('pending:');
        const cloudRecord = !pendingCard && !card.shipped ? cloudRecords[card.id] : undefined;
        const cloudState = cloudRecord ? assetCloudLabel(cloudRecord.state, cloudRecord.progress) : '';
        return <div className="sc-material-tile" key={card.id}>
          <button type="button" className="sc-material-card" disabled={disabled || busy !== null || pendingCard}
            draggable={!disabled && busy === null && !pendingCard}
            onDragStart={event => beginGeneratedDrag(event, card)}
            onDragEnd={() => clearPlanCatalogDrag()}
            onClick={() => clickGenerated(card)} aria-label={`${pendingCard ? `生成中 ${card.name}` : `添加${card.name}`}${cloudState ? `（${cloudState}）` : ''}`} title={`${card.name}\n拖到空间或直接点击添加${cloudState ? `\n云端状态：${cloudState}` : ''}`}>
            <span className="sc-material-preview">
              <span className="sc-lib-tile-photo">{card.image
                ? <MaterialThumb src={card.image}/>
                : <span className="sc-material-thumb-empty">{busy === card.id ? <Loader2 className="cr-spin" size={14}/> : '生成'}</span>}</span>
            </span>
            <span className="sc-material-name">{card.name}{cloudState && <small> · {cloudState}</small>}</span>
          </button>
          <button type="button" className={`sc-material-star${favorite ? ' is-on' : ''}`} aria-pressed={favorite} aria-label={favorite ? `取消收藏物料 ${card.name}` : `收藏物料 ${card.name}`} onClick={() => writeMeta(toggleFavorite(meta, card.id))}>
            <Star size={14} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true"/>
          </button>
          {!pendingCard && <button type="button" className="sc-lib-info" aria-label={`查看${card.name}详情`} title="查看物料详情" onClick={() => setDetailCard(card)}><Info size={12} aria-hidden="true"/></button>}
          {armedTag && !pendingCard && <button type="button" className={`sc-material-tagpin${tagged ? ' is-on' : ''}`} aria-pressed={tagged} aria-label={tagged ? `从${armedTag}卸下${card.name}` : `把${card.name}挂上${armedTag}`} onClick={() => writeMeta(toggleAssignment(meta, card.id, armedTag))}>{tagged ? '已挂' : '挂上'}</button>}
        </div>;
      })}
      {filtered.length > shown.length && <button type="button" className="sc-material-more" onClick={() => setVisible(current => current + PAGE_SIZE)}>
        再显示 {Math.min(PAGE_SIZE, filtered.length - shown.length)} 个
      </button>}
    </div>
    {detailModal}
  </>;
}
