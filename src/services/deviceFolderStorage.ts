// Real Device Folder Persistence for "Sage Connect"
// Uses the File System Access API (with IndexedDB handle persistence) so files saved
// by Sage Connect live directly in a real "Sage Connect" folder on the user's phone/PC
// storage and remain intact even if browser data is cleared or the app is uninstalled.
// On browsers without directory picker support (e.g. iOS Safari or restricted WebView),
// falls back seamlessly to native file share / direct download.

export type SageSubfolder =
  | 'Documents'
  | 'Presentations'
  | 'Chats'
  | 'Finance'
  | 'Media'
  | 'Backups';

export const SAGE_FOLDER_NAME = 'Sage Connect';
export const SAGE_SUBFOLDERS: SageSubfolder[] = [
  'Documents',
  'Presentations',
  'Chats',
  'Finance',
  'Media',
  'Backups',
];

const IDB_NAME = 'sage_connect_fs_db';
const IDB_STORE = 'handles';
const IDB_KEY_ROOT = 'sage_connect_root_handle';
const LS_META_KEY = 'sage_connect_folder_meta_v1';

interface StoredFolderMeta {
  parentLabel?: string;
  folderName: string;
  connectedAt: string;
  lastSavedAt?: string;
  autoSync: boolean;
  totalSavedCount: number;
}

export interface SageFolderStatus {
  supported: boolean;
  connected: boolean;
  needsPermission: boolean;
  folderName: string;
  parentLabel?: string;
  autoSync: boolean;
  lastSavedAt?: string;
  totalSavedCount: number;
}

export interface SageFolderFileEntry {
  subfolder: SageSubfolder;
  name: string;
  size: number;
  lastModified: number;
}

export interface SaveToFolderResult {
  savedToDeviceFolder: boolean;
  usedFallbackDownload: boolean;
  pathLabel: string;
  message: string;
}

// Type augmentation helpers for File System Access API (not always in TS DOM lib)
type FsDirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
};

export function isFolderPickerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

function readMeta(): StoredFolderMeta {
  try {
    const raw = localStorage.getItem(LS_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredFolderMeta>;
      return {
        folderName: parsed.folderName || SAGE_FOLDER_NAME,
        parentLabel: parsed.parentLabel,
        connectedAt: parsed.connectedAt || new Date().toISOString(),
        lastSavedAt: parsed.lastSavedAt,
        autoSync: parsed.autoSync !== false,
        totalSavedCount: typeof parsed.totalSavedCount === 'number' ? parsed.totalSavedCount : 0,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    folderName: SAGE_FOLDER_NAME,
    connectedAt: '',
    autoSync: true,
    totalSavedCount: 0,
  };
}

function writeMeta(meta: StoredFolderMeta): void {
  try {
    localStorage.setItem(LS_META_KEY, JSON.stringify(meta));
    window.dispatchEvent(new CustomEvent('sage-folder-status-changed'));
  } catch {
    // ignore
  }
}

function openHandleDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function storeHandle(handle: FsDirectoryHandle | null): Promise<void> {
  const db = await openHandleDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (handle) store.put(handle, IDB_KEY_ROOT);
      else store.delete(IDB_KEY_ROOT);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function loadHandle(): Promise<FsDirectoryHandle | null> {
  const db = await openHandleDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY_ROOT);
      req.onsuccess = () => resolve((req.result as FsDirectoryHandle) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function ensureSubfolders(root: FsDirectoryHandle): Promise<void> {
  for (const sub of SAGE_SUBFOLDERS) {
    await root.getDirectoryHandle(sub, { create: true }).catch(() => undefined);
  }
}

export async function getConnectedFolderInfo(): Promise<SageFolderStatus> {
  const meta = readMeta();
  const supported = isFolderPickerSupported();
  if (!supported) {
    return {
      supported: false,
      connected: false,
      needsPermission: false,
      folderName: meta.folderName,
      parentLabel: meta.parentLabel,
      autoSync: meta.autoSync,
      lastSavedAt: meta.lastSavedAt,
      totalSavedCount: meta.totalSavedCount,
    };
  }
  const handle = await loadHandle();
  if (!handle) {
    return {
      supported: true,
      connected: false,
      needsPermission: false,
      folderName: meta.folderName || SAGE_FOLDER_NAME,
      autoSync: meta.autoSync,
      lastSavedAt: meta.lastSavedAt,
      totalSavedCount: meta.totalSavedCount,
    };
  }
  let state: PermissionState = 'granted';
  if (typeof handle.queryPermission === 'function') {
    state = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt');
  }
  return {
    supported: true,
    connected: state === 'granted',
    needsPermission: state !== 'granted',
    folderName: handle.name || meta.folderName || SAGE_FOLDER_NAME,
    parentLabel: meta.parentLabel,
    autoSync: meta.autoSync,
    lastSavedAt: meta.lastSavedAt,
    totalSavedCount: meta.totalSavedCount,
  };
}

export function setCustomFolderName(name: string): string {
  const safe = sanitizeFileName(name || SAGE_FOLDER_NAME).slice(0, 60) || SAGE_FOLDER_NAME;
  const meta = readMeta();
  writeMeta({ ...meta, folderName: safe });
  return safe;
}

export function setAutoSyncEnabled(autoSync: boolean): void {
  const meta = readMeta();
  writeMeta({ ...meta, autoSync });
}

export async function connectSageConnectFolder(customFolderName?: string): Promise<SageFolderStatus> {
  const metaBefore = readMeta();
  const desiredName =
    sanitizeFileName((customFolderName ?? metaBefore.folderName) || SAGE_FOLDER_NAME).slice(0, 60) ||
    SAGE_FOLDER_NAME;

  if (!isFolderPickerSupported()) {
    setCustomFolderName(desiredName);
    throw new Error('This browser uses direct file downloads to save into your device storage.');
  }
  const picker = (
    window as unknown as {
      showDirectoryPicker: (opts?: {
        id?: string;
        mode?: 'read' | 'readwrite';
        startIn?: string;
      }) => Promise<FsDirectoryHandle>;
    }
  ).showDirectoryPicker;

  const chosen = await picker({
    id: 'sage-connect-storage',
    mode: 'readwrite',
    startIn: 'documents',
  });

  // Always create/open the user's named folder inside the selected directory
  // unless they already picked a folder with that exact name.
  const root =
    chosen.name.trim().toLowerCase() === desiredName.toLowerCase()
      ? chosen
      : ((await chosen.getDirectoryHandle(desiredName, { create: true })) as FsDirectoryHandle);

  await ensureSubfolders(root);
  await storeHandle(root);

  const meta = readMeta();
  const nextMeta: StoredFolderMeta = {
    folderName: root.name || desiredName,
    parentLabel:
      chosen.name.trim().toLowerCase() === desiredName.toLowerCase()
        ? 'Device Storage'
        : chosen.name,
    connectedAt: new Date().toISOString(),
    lastSavedAt: meta.lastSavedAt,
    autoSync: true,
    totalSavedCount: meta.totalSavedCount,
  };
  writeMeta(nextMeta);

  // Drop a helpful README file inside the folder so users always recognize it
  try {
    const readmeHandle = await root.getFileHandle(`README - ${desiredName}.txt`, { create: true });
    const writable = await readmeHandle.createWritable();
    await writable.write(
      `${desiredName} — Sage Connect Device Storage\n` +
        `Created: ${new Date().toLocaleString()}\n\n` +
        `All files, exports, spreadsheets, documents, media, and reports downloaded\n` +
        `from Sage Connect are saved directly inside this folder on your device.\n` +
        `These files stay safe on your phone or PC even if you uninstall the app.\n`
    );
    await writable.close();
  } catch {
    // ignore readme error
  }

  return getConnectedFolderInfo();
}

export async function reconnectSageConnectFolder(): Promise<SageFolderStatus> {
  const handle = await loadHandle();
  if (!handle) {
    return connectSageConnectFolder();
  }
  if (typeof handle.requestPermission === 'function') {
    const res = await handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
    if (res !== 'granted') {
      throw new Error('Folder access permission was declined.');
    }
  }
  await ensureSubfolders(handle);
  window.dispatchEvent(new CustomEvent('sage-folder-status-changed'));
  return getConnectedFolderInfo();
}

export async function disconnectSageConnectFolder(): Promise<void> {
  await storeHandle(null);
  const meta = readMeta();
  writeMeta({ ...meta, connectedAt: '' });
}

export function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 120) || 'sage_connect_file';
}

export function downloadFallbackFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function shareFileIfSupported(blob: Blob, filename: string, title?: string): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
    const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return false;
    }
    await navigator.share({ title: title || filename, files: [file] });
    return true;
  } catch {
    return false;
  }
}

export async function saveFileToSageConnect(params: {
  subfolder: SageSubfolder;
  filename: string;
  content: Blob | string | ArrayBuffer | Uint8Array;
  mimeType?: string;
  fallbackDownload?: boolean;
  silentIfDisconnected?: boolean;
}): Promise<SaveToFolderResult> {
  const safeName = sanitizeFileName(params.filename);
  const blob =
    params.content instanceof Blob
      ? params.content
      : new Blob([params.content as BlobPart], {
          type: params.mimeType || 'application/octet-stream',
        });

  if (isFolderPickerSupported()) {
    const handle = await loadHandle();
    if (handle) {
      let perm: PermissionState = 'granted';
      if (typeof handle.queryPermission === 'function') {
        perm = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt');
      }
      if (perm !== 'granted' && !params.silentIfDisconnected && typeof handle.requestPermission === 'function') {
        perm = await handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
      }
      if (perm === 'granted') {
        const subHandle = await handle.getDirectoryHandle(params.subfolder, { create: true });
        const fileHandle = await subHandle.getFileHandle(safeName, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();

        const meta = readMeta();
        writeMeta({
          ...meta,
          lastSavedAt: new Date().toISOString(),
          totalSavedCount: meta.totalSavedCount + 1,
        });

        const pathLabel = `${handle.name || SAGE_FOLDER_NAME}/${params.subfolder}/${safeName}`;
        return {
          savedToDeviceFolder: true,
          usedFallbackDownload: false,
          pathLabel,
          message: `Saved directly to ${pathLabel}`,
        };
      }
    }
  }

  if (params.fallbackDownload !== false) {
    const folderLabel = readMeta().folderName || SAGE_FOLDER_NAME;
    const prefixed = safeName.startsWith(folderLabel) ? safeName : `${folderLabel} - ${safeName}`;
    downloadFallbackFile(blob, prefixed);
    return {
      savedToDeviceFolder: false,
      usedFallbackDownload: true,
      pathLabel: `Downloads/${prefixed}`,
      message: `Saved to device downloads as "${prefixed}"`,
    };
  }

  return {
    savedToDeviceFolder: false,
    usedFallbackDownload: false,
    pathLabel: '',
    message: 'Connect your device folder first to auto-save directly to phone storage.',
  };
}

export async function listSageConnectFiles(
  targetSubfolder?: SageSubfolder
): Promise<SageFolderFileEntry[]> {
  if (!isFolderPickerSupported()) return [];
  const handle = await loadHandle();
  if (!handle || typeof handle.entries !== 'function') return [];
  let perm: PermissionState = 'granted';
  if (typeof handle.queryPermission === 'function') {
    perm = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt');
  }
  if (perm !== 'granted') return [];

  const folders = targetSubfolder ? [targetSubfolder] : SAGE_SUBFOLDERS;
  const results: SageFolderFileEntry[] = [];

  for (const sub of folders) {
    try {
      const subHandle = (await handle.getDirectoryHandle(sub, { create: false })) as FsDirectoryHandle;
      if (typeof subHandle.entries !== 'function') continue;
      for await (const [name, entry] of subHandle.entries()) {
        if (entry.kind === 'file') {
          const file = await (entry as FileSystemFileHandle).getFile().catch(() => null);
          if (file) {
            results.push({
              subfolder: sub,
              name,
              size: file.size,
              lastModified: file.lastModified,
            });
          }
        }
      }
    } catch {
      // subfolder may not exist yet
    }
  }

  return results.sort((a, b) => b.lastModified - a.lastModified);
}

export async function readSageConnectFile(
  subfolder: SageSubfolder,
  filename: string
): Promise<File | null> {
  if (!isFolderPickerSupported()) return null;
  const handle = await loadHandle();
  if (!handle) return null;
  try {
    const subHandle = await handle.getDirectoryHandle(subfolder, { create: false });
    const fileHandle = await subHandle.getFileHandle(filename, { create: false });
    return await fileHandle.getFile();
  } catch {
    return null;
  }
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const resp = await fetch(dataUrl);
  return resp.blob();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function saveWorkspaceBackupToFolder(payload: unknown, companyName: string): Promise<SaveToFolderResult> {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const safeOrg = sanitizeFileName(companyName).replace(/\s+/g, '_');
  const json = JSON.stringify(
    {
      app: SAGE_FOLDER_NAME,
      exportedAt: new Date().toISOString(),
      data: payload,
    },
    null,
    2
  );
  return saveFileToSageConnect({
    subfolder: 'Backups',
    filename: `${safeOrg}_Backup_${dateStamp}.json`,
    content: json,
    mimeType: 'application/json',
    fallbackDownload: true,
  });
}
