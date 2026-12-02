'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { FileDown, FolderOpen, Image as ImageIcon, Plus, Upload, Video } from '@/components/solid-icons';
import { listStoredSources, type StoredSource } from '@/lib/source-storage';
import { deleteAssetFile, listAssetFiles, storeAssetFiles, type AssetFileRecord } from '../lib/asset-files';
import './file-browser.css';

type FileKind = 'image' | 'video' | 'document';
type FileRow = { id: string; name: string; mimeType: string; size: number | null; blob?: Blob; kind: FileKind; assetId?: string };

function kindOf(mimeType: string): FileKind {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  return 'document';
}

function sourceRow(source: StoredSource): FileRow {
  const mimeType = source.blob?.type || 'image/*';
  return { id: `source:${source.id}`, name: source.name, mimeType, size: source.blob?.size ?? null, ...(source.blob ? { blob: source.blob } : {}), kind: 'image' };
}

function assetRow(file: AssetFileRecord): FileRow {
  return { id: `file:${file.id}`, name: file.name, mimeType: file.mimeType, size: file.size, blob: file.blob, kind: kindOf(file.mimeType), assetId: file.id };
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
  const [notice, setNotice] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  /** 删除要两下：第一下只把按钮换成「确认删除」，避免手滑删掉传错的文件。 */
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const createRef = useRef<HTMLDivElement>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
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
    let alive = true;
    const load = async () => {
      setLoading(true);
      const [sources, files] = await Promise.all([
        listStoredSources(scope).catch(() => []),
        listAssetFiles(scope).catch(() => []),
      ]);
      if (alive) { setRows([...files.map(assetRow), ...sources.map(sourceRow)]); setLoading(false); }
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

  const visible = useMemo(() => filter === 'all' || filter === 'generated' ? rows : rows.filter(row => row.kind === filter), [filter, rows]);
  /** 两级内容同时在场（「全部」+ 生成库 + 上传文件）时加分组标头，否则读者分不清哪张来自哪边。 */
  const mixed = filter === 'all' && !!generated && visible.length > 0;

  const upload = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return;
    setNotice(null);
    try { await storeAssetFiles(scope, [...files]); }
    catch (error) { setNotice(error instanceof Error ? error.message : '文件未保存，请重试。'); }
  };

  const openRow = (row: FileRow): void => {
    if (!row.blob) return;
    const url = URL.createObjectURL(row.blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const removeRow = async (row: FileRow): Promise<void> => {
    if (!row.assetId) return;
    if (pendingDelete !== row.id) { setPendingDelete(row.id); return; }
    setPendingDelete(null);
    setNotice(null);
    try { await deleteAssetFile(scope, row.assetId); }
    catch (error) { setNotice(error instanceof Error ? error.message : '文件没删掉，稍后再试。'); }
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
    {notice && <p className="sc-file-notice" role="alert">{notice}</p>}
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
                    <button type="button" className="sc-file-preview" aria-label={`打开 ${row.name}`} disabled={!row.blob} onClick={() => openRow(row)}>
                      <FilePreview row={row}/>
                    </button>
                    <strong title={row.name}>{row.name}</strong>
                    <div className="sc-file-meta">
                      <span>{row.kind === 'image' ? '图片' : row.kind === 'video' ? '视频' : '文档'}{row.size === null ? '' : ` · ${Math.max(1, Math.round(row.size / 1024))} KB`}</span>
                      {row.assetId ? <button type="button" className={pendingDelete === row.id ? 'sc-file-remove is-confirming' : 'sc-file-remove'} aria-label={pendingDelete === row.id ? `确认删除 ${row.name}` : `删除 ${row.name}`} onClick={() => { void removeRow(row); }}>{pendingDelete === row.id ? '确认删除' : '删除'}</button> : null}
                    </div>
                  </li>)}</ul>
                  {/* 数据丢失必须有一句最短事实句：上传只落本机库，换设备/清缓存就没了。 */}
                  <p className="sc-file-hint">上传的文件只存本机，换设备或清缓存会丢。</p>
                </>
              : filter === 'all' && generated ? null
              : <div className="sc-file-empty"><FolderOpen size={28} aria-hidden="true"/><strong>暂无文件</strong><span>上传的图片、视频和文档会出现在这里。</span></div>}
          </>}
    </div>
  </section>;
}
