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

export async function storeAssetFiles(scope: string, files: readonly File[]): Promise<AssetFileRecord[]> {
  if (!scope.trim()) throw new Error('当前项目尚未准备好，文件未保存。');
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
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    await Promise.all(records.map(record => requestResult(store.put(record))));
  } finally {
    db.close();
  }
  window.dispatchEvent(new CustomEvent('scendance:asset-files-changed', { detail: { scope } }));
  return records;
}
