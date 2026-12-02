'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FileDown, FolderOpen, Image as ImageIcon, Plus, Upload, Video } from '@/components/solid-icons';
import { listStoredSources, type StoredSource } from '@/lib/source-storage';
import { useDialogFocus } from '../hooks/use-dialog-focus';
import { deleteAssetFile, listAssetFiles, storeAssetFiles, type AssetFileRecord } from '../lib/asset-files';
import './file-browser.css';

type FileKind = 'image' | 'video' | 'document';
type FileRow = { id: string; name: string; mimeType: string; size: number | null; createdAt: number; blob?: Blob; kind: FileKind; assetId?: string };
type SortKey = 'newest' | 'name' | 'size';

function kindOf(mimeType: string): FileKind {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  return 'document';
}

/** 大小按量级换单位：2048 KB 这种读法没人能一下判断出是多大。 */
function formatSize(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

/** 从网页拖来的图片只有 URL；逐行取 http(s)，忽略 # 注释行。 */
function parseUriList(raw: string): string[] {
  return raw.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !line.startsWith('#') && /^https?:\/\//i.test(line));
}

function urlFileName(url: string, mimeType: string): string {
  const ext = (mimeType.split('/')[1] || 'png').split('+')[0];
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    if (name && name.includes('.')) return name;
    if (name) return `${name}.${ext}`;
  } catch {
    // 地址解析不了就用默认名。
  }
  return `拖入的图片.${ext}`;
}

function sourceRow(source: StoredSource): FileRow {
  const mimeType = source.blob?.type || 'image/*';
  return { id: `source:${source.id}`, name: source.name, mimeType, size: source.blob?.size ?? null, createdAt: 0, ...(source.blob ? { blob: source.blob } : {}), kind: 'image' };
}

function assetRow(file: AssetFileRecord): FileRow {
  return { id: `file:${file.id}`, name: file.name, mimeType: file.mimeType, size: file.size, createdAt: file.createdAt, blob: file.blob, kind: kindOf(file.mimeType), assetId: file.id };
}

function FilePreview({ row }: { row: FileRow }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (row.kind !== 'image' || !row.blob) { setUrl(null); return; }
    const next = URL.createObjectURL(row.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [row]);
  if (url) return <img src={url} alt="" />;
  const Icon = row.kind === 'video' ? Video : row.kind === 'image' ? ImageIcon : FileDown;
  return <Icon size={24} aria-hidden="true" />;
}

export function FileBrowser({ scope, generated }: { scope: string; generated?: ReactNode }): JSX.Element {
  const [filter, setFilter] = useState<'all' | FileKind | 'generated'>('all');
  const [rows, setRows] = useState<FileRow[]>([]);
  const [loading, setLoading] = useState(true);
  /** 错误进 alert；「跳过了同名的」这种回执进 status，不抢错误的位置。 */
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('newest');
  const [createOpen, setCreateOpen] = useState(false);
  /** 删除要两下：第一下只把按钮换成「确认删除」，避免手滑删掉传错的文件。 */
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [preview, setPreview] = useState<FileRow | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  /** 遮罩跟着要拖入的框走：能量到素材面板就贴面板，面板关着时退成一个底部小条。 */
  const [dropBox, setDropBox] = useState<{ left: number; top: number; width: number; height: number } | 'page' | null>(null);
  const dropTimer = useRef<number | null>(null);
  const uploadRef = useRef<(files: FileList | File[] | null) => Promise<void>>(async () => {});
  const grabUrlsRef = useRef<(urls: string[]) => Promise<void>>(async () => {});
  const input = useRef<HTMLInputElement>(null);
  const createRef = useRef<HTMLDivElement>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // 新建菜单：点外面收起；Esc 收起并把焦点还给触发器；打开时焦点落在第一项。
  useEffect(() => {
    if (!createOpen) return undefined;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (event: PointerEvent) => { if (!createRef.current?.contains(event.target as Node)) setCreateOpen(false); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setCreateOpen(false);
      createButtonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [createOpen]);

  // 「确认删除」挂着不动会误删：4 秒后自己退回。
  useEffect(() => {
    if (!pendingDelete) return undefined;
    const timer = window.setTimeout(() => setPendingDelete(null), 4000);
    return () => window.clearTimeout(timer);
  }, [pendingDelete]);
  useEffect(() => {
    if (!confirmBatch) return undefined;
    const timer = window.setTimeout(() => setConfirmBatch(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmBatch]);

  // 预览层：打开时才生成 blob 地址，关掉即回收；换一张就回到 100%。
  useEffect(() => {
    if (!preview?.blob) { setPreviewUrl(null); return undefined; }
    const url = URL.createObjectURL(preview.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [preview]);
  useEffect(() => { setZoom(1); }, [preview?.id]);
  useDialogFocus(!!preview, dialogRef, { initialFocusRef: closeRef, onEscape: () => setPreview(null), trap: true });

  // 拖拽上传不再只认「文件」页那一块：拖到画布或素材页时文件页可能是 hidden 的，
  // 原来的 onDrop 根本收不到；2026-12-02 用户从桌面拖图片进来「不行」就是这条路。
  // 现在整页接管，拖入即存进当前项目文件库，并把面板切到文件页。
  //
  // 遮罩只贴素材面板那块框，不再铺满视口；收起不看 dragenter/dragleave 配对
  // （跨子元素时经常少一次 leave，遮罩就永远挂在屏上），改为：离开窗口/松手/失焦立收，
  // 再用 dragover 心跳做兜底——拖着文件在页面里时它反复在响，一停 800ms 后自己收掉。
  useEffect(() => {
    const hasPayload = (types: readonly string[]): boolean => types.includes('Files') || types.includes('text/uri-list');
    const clearTimer = (): void => { if (dropTimer.current !== null) { window.clearTimeout(dropTimer.current); dropTimer.current = null; } };
    const show = (): void => {
      const rect = document.querySelector('.sc-asset-browser')?.getBoundingClientRect();
      if (!rect || rect.width < 40 || rect.height < 40) { setDropBox('page'); return; }
      const next = { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
      setDropBox(prev => prev !== 'page' && prev && prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.height === next.height ? prev : next);
    };
    const hide = (): void => { clearTimer(); setDropBox(null); };
    const onEnter = (event: DragEvent): void => { if (hasPayload(Array.from(event.dataTransfer?.types ?? []))) show(); };
    const onOver = (event: DragEvent): void => {
      if (!hasPayload(Array.from(event.dataTransfer?.types ?? []))) return;
      event.preventDefault();
      show();
      clearTimer();
      // 拖着不动时 dragover 仍有节拍，但频率不保证；留 800ms 余量，避免遮罩闪。
      dropTimer.current = window.setTimeout(() => setDropBox(null), 800);
    };
    const onLeave = (event: DragEvent): void => { if (!event.relatedTarget) hide(); };
    const onDrop = (event: DragEvent): void => {
      const transfer = event.dataTransfer;
      if (!transfer) return;
      const types = Array.from(transfer.types);
      const files = types.includes('Files') ? transfer.files : null;
      // 从网页拖图片只带 URL，没有 File；只处理 http(s)，其余（物件库的 text/plain）不接管。
      const rawUris = typeof transfer.getData === 'function' ? transfer.getData('text/uri-list') : '';
      const urls = files?.length ? [] : parseUriList(rawUris);
      if (!files?.length && !urls.length) return;
      event.preventDefault();
      hide();
      window.dispatchEvent(new Event('scendance:open-files-panel'));
      if (files?.length) void uploadRef.current(files);
      else void grabUrlsRef.current(urls);
    };
    document.addEventListener('dragenter', onEnter, true);
    document.addEventListener('dragover', onOver, true);
    document.addEventListener('dragleave', onLeave, true);
    document.addEventListener('drop', onDrop, true);
    document.addEventListener('dragend', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      clearTimer();
      document.removeEventListener('dragenter', onEnter, true);
      document.removeEventListener('dragover', onOver, true);
      document.removeEventListener('dragleave', onLeave, true);
      document.removeEventListener('drop', onDrop, true);
      document.removeEventListener('dragend', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setLoading(true);
      const [sources, files] = await Promise.all([
        listStoredSources(scope).catch(() => []),
        listAssetFiles(scope).catch(() => []),
      ]);
      if (!alive) return;
      const next = [...files.map(assetRow), ...sources.map(sourceRow)];
      setRows(next);
      // 刷新后把已经不存在的选中项剔掉，批量栏不会指着一批删掉的文件。
      setSelected(prev => {
        if (!prev.size) return prev;
        const ids = new Set(next.map(row => row.id));
        const kept = [...prev].filter(id => ids.has(id));
        return kept.length === prev.size ? prev : new Set(kept);
      });
      setLoading(false);
    };
    void load();
    const refresh = (event: Event) => {
      const changedScope = (event as CustomEvent<{ scope?: string }>).detail?.scope;
      if (!changedScope || changedScope === scope) void load();
    };
    window.addEventListener('scendance:asset-files-changed', refresh);
    window.addEventListener('focus', refresh);
    return () => { alive = false; window.removeEventListener('scendance:asset-files-changed', refresh); window.removeEventListener('focus', refresh); };
  }, [scope]);

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const list = filter === 'all' || filter === 'generated' ? rows : rows.filter(row => row.kind === filter);
    const matched = keyword ? list.filter(row => row.name.toLowerCase().includes(keyword)) : list;
    // 默认最新在前：刚传的就在第一格，不用往回找。
    return [...matched].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'zh-Hans-CN');
      if (sort === 'size') return (b.size ?? -1) - (a.size ?? -1);
      return b.createdAt - a.createdAt || a.name.localeCompare(b.name, 'zh-Hans-CN');
    });
  }, [filter, rows, query, sort]);
  /** 预览里能翻的只有真有内容的那几张。 */
  const previewables = useMemo(() => visible.filter(row => row.blob), [visible]);
  const previewIndex = preview ? previewables.findIndex(row => row.id === preview.id) : -1;
  /** 两级内容同时在场（「全部」+ 生成库 + 上传文件）时加分组标头，否则读者分不清哪张来自哪边。 */
  const mixed = filter === 'all' && !!generated && visible.length > 0;

  const upload = async (files: FileList | File[] | null): Promise<void> => {
    const list = files ? [...files] : [];
    if (!list.length) return;
    setError(null);
    setNotice(null);
    // 同一份文件反复拖进来会堆一串同名卡：名字 + 大小相同就跳过，不弹二次确认。
    const existing = new Set(rows.map(row => `${row.name}:${row.size ?? -1}`));
    const kept = list.filter(file => !existing.has(`${file.name}:${file.size}`));
    const skipped = list.length - kept.length;
    if (skipped) setNotice(`已跳过 ${skipped} 个同名文件。`);
    if (!kept.length) return;
    setUploading({ done: 0, total: kept.length });
    try {
      await storeAssetFiles(scope, kept, (done, total) => setUploading({ done, total }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '文件未保存，请重试。');
    } finally {
      setUploading(null);
    }
  };
  uploadRef.current = upload;

  // 网页里直接拖进来的图片没有 File：抓下来再走同一条上传。跨站不让读就给一句事实。
  const grabUrls = async (urls: string[]): Promise<void> => {
    setError(null);
    setNotice(null);
    const files: File[] = [];
    let blocked = 0;
    for (const url of urls.slice(0, 5)) {
      try {
        const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
        const blob = response.ok ? await response.blob() : null;
        if (!blob?.size) { blocked += 1; continue; }
        files.push(new File([blob], urlFileName(url, blob.type), { type: blob.type || 'image/png' }));
      } catch {
        blocked += 1;
      }
    }
    if (files.length) await upload(files);
    if (blocked) setError(`${blocked} 张图片读不到（站点限制跨域），先另存本地再拖入。`);
  };
  grabUrlsRef.current = grabUrls;

  const removeRow = async (row: FileRow): Promise<void> => {
    if (!row.assetId) return;
    if (pendingDelete !== row.id) { setPendingDelete(row.id); return; }
    setPendingDelete(null);
    setError(null);
    try { await deleteAssetFile(scope, row.assetId); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '文件没删掉，稍后再试。'); }
  };

  const toggleSelect = (id: string): void => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setConfirmBatch(false);
  };
  const selectAll = (): void => {
    setSelected(new Set(visible.filter(row => row.assetId).map(row => row.id)));
    setConfirmBatch(false);
  };
  const clearSelection = (): void => { setSelected(new Set()); setConfirmBatch(false); };

  const downloadRow = (row: FileRow): void => {
    if (!row.blob) return;
    const url = URL.createObjectURL(row.blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = row.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const downloadSelected = (): void => {
    const targets = rows.filter(row => row.assetId && selected.has(row.id));
    // 浏览器会拦同一帧里的连发下载，隔开一点。
    targets.forEach((row, index) => window.setTimeout(() => downloadRow(row), index * 150));
  };

  const removeSelected = async (): Promise<void> => {
    const targets = rows.filter(row => row.assetId && selected.has(row.id));
    if (!targets.length) return;
    setConfirmBatch(false);
    setError(null);
    try {
      for (const row of targets) await deleteAssetFile(scope, row.assetId!);
      setSelected(new Set());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '文件没删掉，稍后再试。');
    }
  };

  const goPreview = (delta: number): void => {
    if (previewIndex < 0 || previewables.length < 2) return;
    setPreview(previewables[(previewIndex + delta + previewables.length) % previewables.length]!);
  };
  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    goPreview(event.key === 'ArrowLeft' ? -1 : 1);
  };

  const choose = (action: () => void): void => {
    setCreateOpen(false);
    createButtonRef.current?.focus();
    action();
  };

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return <section className="sc-file-browser" aria-label="文件">
    <div className="sc-file-filter-row">
      <nav aria-label="文件类型">
        {([['all', '全部'], ['generated', '生成'], ['image', '图片'], ['video', '视频'], ['document', '文档']] as const).map(([id, label]) =>
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
      </nav>
      <input ref={input} hidden type="file" multiple aria-label="上传文件"
        accept="image/*,video/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv"
        onChange={event => { void upload(event.currentTarget.files); event.currentTarget.value = ''; }}/>
    </div>
    {/* 两个入口合并成一行「新建文件」：上传文件 / 高斯场景收进菜单。制式照搬素材页的
        .sc-asset-create-command（新建人物 / 新建物料那一行），不再并排两个同形按钮。 */}
    <div className="sc-file-create" ref={createRef}>
      <button ref={createButtonRef} type="button" className="sc-asset-create-command" aria-haspopup="menu" aria-expanded={createOpen} aria-controls={menuId} onClick={() => setCreateOpen(open => !open)}>
        <span className="sc-asset-create-icon"><Plus size={16} aria-hidden="true"/></span>
        <span>新建文件</span>
      </button>
      {createOpen && <div id={menuId} ref={menuRef} className="sc-file-create-menu" role="menu" aria-label="新建文件" onKeyDown={onMenuKeyDown}>
        <button type="button" role="menuitem" onClick={() => choose(() => input.current?.click())}><Upload size={15} aria-hidden="true"/>上传文件</button>
        <button type="button" role="menuitem" onClick={() => choose(() => window.dispatchEvent(new Event('scendance:upload-gaussian')))}><Upload size={15} aria-hidden="true"/>高斯场景</button>
      </div>}
    </div>
    {rows.length > 0 && <div className="sc-file-tools">
      <input className="sc-file-search" type="search" value={query} placeholder="搜索文件" aria-label="搜索文件" onChange={event => setQuery(event.currentTarget.value)}/>
      <select className="sc-file-sort" value={sort} aria-label="排序" onChange={event => setSort(event.currentTarget.value as SortKey)}>
        <option value="newest">最新</option>
        <option value="name">名称</option>
        <option value="size">大小</option>
      </select>
    </div>}
    {selected.size > 0 && <div className="sc-file-batch" role="group" aria-label="已选文件">
      <span>已选 {selected.size} 个</span>
      <button type="button" onClick={selectAll}>全选</button>
      <button type="button" onClick={downloadSelected}>下载</button>
      <button type="button" className={confirmBatch ? 'sc-file-batch-delete is-confirming' : 'sc-file-batch-delete'} onClick={() => { if (!confirmBatch) { setConfirmBatch(true); return; } void removeSelected(); }}>{confirmBatch ? '确认删除' : '删除'}</button>
      <button type="button" onClick={clearSelection}>取消</button>
    </div>}
    {uploading && <p className="sc-file-status" role="status">{uploading.total > 1 ? `正在保存 ${uploading.done}/${uploading.total} 个文件…` : '正在保存 1 个文件…'}</p>}
    {notice && <p className="sc-file-status" role="status">{notice}</p>}
    {error && <p className="sc-file-notice" role="alert">{error}</p>}
    {/* 全页只留这一个滚动容器：生成区和上传区各滚各的，滚轮会卡在上面那半。 */}
    <div className="sc-file-body">
      {filter === 'generated'
        ? (generated
            ? <div className="sc-file-generated">{generated}</div>
            : <div className="sc-file-empty"><FolderOpen size={28} aria-hidden="true"/><strong>暂无生成文件</strong><span>生成后的文件会出现在这里。</span></div>)
        : <>
            {filter === 'all' && generated ? <>
              {mixed && <h3 className="sc-file-group-title">生成</h3>}
              <div className="sc-file-generated">{generated}</div>
              {mixed && <h3 className="sc-file-group-title">上传</h3>}
            </> : null}
            {loading ? <p className="sc-file-empty" role="status">正在读取文件…</p>
              : visible.length ? <>
                  <ul className="sc-file-grid">{visible.map(row => <li key={row.id}>
                    <button type="button" className="sc-file-preview" aria-label={`打开 ${row.name}`} disabled={!row.blob} onClick={() => setPreview(row)}>
                      <FilePreview row={row}/>
                    </button>
                    <strong title={row.name}>{row.name}</strong>
                    <div className="sc-file-meta">
                      {row.assetId ? <input type="checkbox" className="sc-file-pick" aria-label={`选择 ${row.name}`} checked={selected.has(row.id)} onChange={() => toggleSelect(row.id)}/> : null}
                      <span>{row.kind === 'image' ? '图片' : row.kind === 'video' ? '视频' : '文档'}{formatSize(row.size) ? ` · ${formatSize(row.size)}` : ''}</span>
                      {row.assetId ? <button type="button" className={pendingDelete === row.id ? 'sc-file-remove is-confirming' : 'sc-file-remove'} aria-label={pendingDelete === row.id ? `确认删除 ${row.name}` : `删除 ${row.name}`} onClick={() => { void removeRow(row); }}>{pendingDelete === row.id ? '确认删除' : '删除'}</button> : null}
                    </div>
                  </li>)}</ul>
                  {/* 数据丢失必须有一句最短事实句：上传只落本机库，换设备/清缓存就没了。 */}
                  <p className="sc-file-hint">上传的文件只存本机，换设备或清缓存会丢。</p>
                </>
              : query.trim()
              ? <div className="sc-file-empty"><strong>没有匹配的文件</strong><span>换个关键词，或清空搜索。</span></div>
              : filter === 'all' && generated ? null
              : <div className="sc-file-empty"><FolderOpen size={28} aria-hidden="true"/><strong>暂无文件</strong><span>上传的图片、视频和文档会出现在这里。</span></div>}
          </>}
    </div>
    {/* 预览走面板内弹层：window.open 被拦截时原来什么都不会发生，现在至少看得见文件。 */}
    {preview && typeof document !== 'undefined' ? createPortal(
      <div className="sc-file-viewer-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) setPreview(null); }}>
        <div ref={dialogRef} className="sc-file-viewer" role="dialog" aria-modal="true" aria-label={preview.name} tabIndex={-1} onKeyDown={onDialogKeyDown}>
          <header>
            <strong title={preview.name}>{preview.name}</strong>
            <div className="sc-file-viewer-tools">
              {preview.kind === 'image' ? <>
                <button type="button" aria-label="缩小" onClick={() => setZoom(value => Math.max(0.5, Math.round((value - 0.25) * 100) / 100))}>−</button>
                <span aria-live="polite">{Math.round(zoom * 100)}%</span>
                <button type="button" aria-label="放大" onClick={() => setZoom(value => Math.min(4, Math.round((value + 0.25) * 100) / 100))}>＋</button>
              </> : null}
              {previewables.length > 1 ? <>
                <button type="button" aria-label="上一张" onClick={() => goPreview(-1)}>‹</button>
                <button type="button" aria-label="下一张" onClick={() => goPreview(1)}>›</button>
              </> : null}
              <button ref={closeRef} type="button" className="sc-file-viewer-close" onClick={() => setPreview(null)}>关闭</button>
            </div>
          </header>
          <div className="sc-file-viewer-body">
            {previewUrl && preview.kind === 'image' ? <img src={previewUrl} alt="" style={{ transform: `scale(${zoom})` }}/>
              : previewUrl && preview.kind === 'video' ? <video src={previewUrl} controls playsInline/>
              : previewUrl && preview.mimeType === 'application/pdf' ? <iframe src={previewUrl} title={preview.name}/>
              : previewUrl ? <p className="sc-file-viewer-missing">这个格式不能直接预览。<a href={previewUrl} download={preview.name}>下载文件</a></p>
              : <p className="sc-file-viewer-missing">这个文件没有可预览的内容。</p>}
          </div>
        </div>
      </div>, document.body) : null}
    {dropBox && typeof document !== 'undefined' ? createPortal(
      <div
        className={dropBox === 'page' ? 'sc-file-drop is-compact' : 'sc-file-drop'}
        style={dropBox === 'page' ? undefined : { left: dropBox.left, top: dropBox.top, width: dropBox.width, height: dropBox.height }}
        aria-hidden="true"
      >松开即可上传</div>, document.body) : null}
  </section>;
}
