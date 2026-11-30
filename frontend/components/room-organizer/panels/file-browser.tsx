'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FileDown, FolderOpen, Image as ImageIcon, Upload, Video } from '@/components/solid-icons';
import { listStoredSources, type StoredSource } from '@/lib/source-storage';
import { listAssetFiles, storeAssetFiles, type AssetFileRecord } from '../lib/asset-files';
import './file-browser.css';

type FileKind = 'image' | 'video' | 'document';
type FileRow = { id: string; name: string; mimeType: string; size: number | null; blob?: Blob; kind: FileKind };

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
  return { id: `file:${file.id}`, name: file.name, mimeType: file.mimeType, size: file.size, blob: file.blob, kind: kindOf(file.mimeType) };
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
  const input = useRef<HTMLInputElement>(null);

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
  const upload = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return;
    setNotice(null);
    try { await storeAssetFiles(scope, [...files]); }
    catch (error) { setNotice(error instanceof Error ? error.message : '文件未保存，请重试。'); }
  };

  return <section className="sc-file-browser" aria-label="文件">
    <div className="sc-file-filter-row">
      <nav aria-label="文件类型">
        {([['all', '全部'], ['generated', '生成'], ['image', '图片'], ['video', '视频'], ['document', '文档']] as const).map(([id, label]) =>
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
      </nav>
      <button type="button" className="sc-file-upload" onClick={() => input.current?.click()}><Upload size={16} aria-hidden="true"/>上传文件</button>
      <button type="button" className="sc-file-upload" onClick={() => window.dispatchEvent(new Event('scendance:upload-gaussian'))}><Upload size={16} aria-hidden="true"/>高斯场景</button>
      <input ref={input} hidden type="file" multiple aria-label="上传文件"
        accept="image/*,video/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv"
        onChange={event => { void upload(event.currentTarget.files); event.currentTarget.value = ''; }}/>
    </div>
    {notice && <p className="sc-file-notice" role="alert">{notice}</p>}
    {(filter === 'all' || filter === 'generated') && generated ? <div className="sc-file-generated">{generated}</div> : null}
    {filter === 'generated' ? null : loading ? <p className="sc-file-empty" role="status">正在读取文件…</p>
      : visible.length ? <ul className="sc-file-grid">{visible.map(row => <li key={row.id}>
          <div className="sc-file-preview"><FilePreview row={row}/></div>
          <strong title={row.name}>{row.name}</strong>
          <span>{row.kind === 'image' ? '图片' : row.kind === 'video' ? '视频' : '文档'}{row.size === null ? '' : ` · ${Math.max(1, Math.round(row.size / 1024))} KB`}</span>
        </li>)}</ul>
      : <div className="sc-file-empty"><FolderOpen size={28} aria-hidden="true"/><strong>暂无文件</strong><span>上传的图片、视频和文档会出现在这里。</span></div>}
  </section>;
}
