export interface AssetFileRecord {
  key: string;
  id: string;
  scope: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
  blob: Blob;
}

const DATABASE = 'scendance-asset-files-v1';
const STORE = 'files';
const VERSION = 1;

/** 单个文件上限：超过就不落库，先把话说清楚，不要让浏览器配额报错替我开口。 */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

/** IndexedDB 的 DOMException 是英文技术词，翻成用户能懂的一句；其余错误原样透传。 */
function storeError(error: unknown): Error {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'QuotaExceededError') return new Error('本机空间不足，文件未保存。删掉一些文件再试。');
  return error instanceof Error ? error : new Error('文件未保存，请重试。');
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (db.objectStoreNames.contains(STORE)) return;
      const store = db.createObjectStore(STORE, { keyPath: 'key' });
      store.createIndex('scope', 'scope');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('文件库未能打开。'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('文件库读取失败。'));
  });
}

export async function listAssetFiles(scope: string): Promise<AssetFileRecord[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE, 'readonly');
    const rows = await requestResult(tx.objectStore(STORE).index('scope').getAll(scope) as IDBRequest<AssetFileRecord[]>);
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    db.close();
  }
}

export async function storeAssetFiles(scope: string, files: readonly File[], onProgress?: (done: number, total: number) => void): Promise<AssetFileRecord[]> {
  if (!scope.trim()) throw new Error('当前项目尚未准备好，文件未保存。');
  const oversized = files.find(file => file.size > MAX_FILE_BYTES);
  if (oversized) throw new Error(`${oversized.name} 超过 100 MB，未保存。`);
  const db = await openDatabase();
  const records = files.map(file => {
    const id = crypto.randomUUID();
    return {
      key: `${scope}:${id}`,
      id,
      scope,
      name: file.name || '未命名文件',
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      createdAt: Date.now(),
      blob: file.slice(0, file.size, file.type),
    } satisfies AssetFileRecord;
  });
  try {
    // 一张一张写，写一张报一次进度：100 MB 的文件写进 IndexedDB 不是瞬间完成的，
    // 只报总数的话用户看不出到底动没动。
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    let done = 0;
    for (const record of records) {
      await requestResult(store.put(record));
      done += 1;
      onProgress?.(done, records.length);
    }
  } catch (error) {
    throw storeError(error);
  } finally {
    db.close();
  }
  window.dispatchEvent(new CustomEvent('scendance:asset-files-changed', { detail: { scope } }));
  return records;
}

/** 删掉一张上传的文件（本机库）。删完发同一条变更事件，文件页自己刷新。 */
export async function deleteAssetFile(scope: string, id: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    await requestResult(tx.objectStore(STORE).delete(`${scope}:${id}`));
  } catch (error) {
    throw storeError(error);
  } finally {
    db.close();
  }
  window.dispatchEvent(new CustomEvent('scendance:asset-files-changed', { detail: { scope } }));
}
