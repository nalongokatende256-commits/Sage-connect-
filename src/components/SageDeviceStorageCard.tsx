import React, { useCallback, useEffect, useState } from 'react';
import {
  connectSageConnectFolder,
  disconnectSageConnectFolder,
  formatBytes,
  getConnectedFolderInfo,
  listSageConnectFiles,
  readSageConnectFile,
  reconnectSageConnectFolder,
  SAGE_FOLDER_NAME,
  SageFolderFileEntry,
  SageFolderStatus,
  saveWorkspaceBackupToFolder,
  setAutoSyncEnabled,
} from '../services/deviceFolderStorage';

interface SageDeviceStorageCardProps {
  companyName: string;
  getBackupPayload: () => unknown;
  onRestoreBackup?: (parsed: unknown) => void;
  compact?: boolean;
}

export default function SageDeviceStorageCard({
  companyName,
  getBackupPayload,
  onRestoreBackup,
  compact = false,
}: SageDeviceStorageCardProps) {
  const [status, setStatus] = useState<SageFolderStatus | null>(null);
  const [files, setFiles] = useState<SageFolderFileEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const info = await getConnectedFolderInfo();
    setStatus(info);
    if (info.connected) {
      const list = await listSageConnectFiles();
      setFiles(list);
    } else {
      setFiles([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const handler = () => void refresh();
    window.addEventListener('sage-folder-status-changed', handler);
    return () => window.removeEventListener('sage-folder-status-changed', handler);
  }, [refresh]);

  const handleConnect = async () => {
    setBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const next = await connectSageConnectFolder();
      setStatus(next);
      setFeedback(`Connected to "${next.folderName}" folder on your device storage.`);
      await refresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg && !/abort|cancel/i.test(msg)) {
        setErrorMsg(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReconnect = async () => {
    setBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const next = await reconnectSageConnectFolder();
      setStatus(next);
      setFeedback(`Reconnected to "${next.folderName}" folder.`);
      await refresh();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reopen folder.');
    } finally {
      setBusy(false);
    }
  };

  const handleBackupNow = async () => {
    setBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await saveWorkspaceBackupToFolder(getBackupPayload(), companyName);
      setFeedback(res.message);
      await refresh();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Backup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreFromFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onRestoreBackup) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      onRestoreBackup(parsed?.data ?? parsed);
      setFeedback(`Restored data from ${file.name}.`);
    } catch {
      setErrorMsg('That file is not a valid Sage Connect backup JSON.');
    }
  };

  const handleRestoreFolderEntry = async (entry: SageFolderFileEntry) => {
    if (!onRestoreBackup) return;
    try {
      const file = await readSageConnectFile(entry.subfolder, entry.name);
      if (!file) throw new Error('File unavailable.');
      const text = await file.text();
      const parsed = JSON.parse(text);
      onRestoreBackup(parsed?.data ?? parsed);
      setFeedback(`Restored ${entry.name} from ${SAGE_FOLDER_NAME} folder.`);
    } catch {
      setErrorMsg('Unable to restore that backup file.');
    }
  };

  if (!status) return null;

  return (
    <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 text-white rounded-2xl p-4 space-y-3 border border-slate-700/60 shadow-sm">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-300/40 text-amber-300 flex items-center justify-center shrink-0 text-base">
            <i className="fa-solid fa-folder-open" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h4 className="text-xs font-extrabold text-white tracking-tight">
                {SAGE_FOLDER_NAME} Device Folder
              </h4>
              <span
                className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-full uppercase ${
                  status.connected
                    ? 'bg-emerald-500/25 text-emerald-300'
                    : status.needsPermission
                    ? 'bg-amber-500/25 text-amber-200'
                    : 'bg-slate-600/60 text-slate-200'
                }`}
              >
                {status.connected
                  ? 'Connected'
                  : status.needsPermission
                  ? 'Tap Reconnect'
                  : status.supported
                  ? 'Not Linked'
                  : 'Download Mode'}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-snug mt-0.5">
              {status.connected
                ? `Saving directly to "${status.folderName}" (${files.length} files stored on your device). Files stay safe even if you uninstall the app.`
                : status.supported
                ? 'Choose a location on your phone or PC to create your permanent "Sage Connect" folder. Everything saved remains even after uninstall.'
                : 'Files you save download straight to your device storage under "Sage Connect - ..." and remain even after uninstall.'}
            </p>
          </div>
        </div>
      </div>

      {feedback && (
        <div className="bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold px-3 py-1.5 rounded-xl flex items-center justify-between gap-2">
          <span className="truncate">{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer font-bold shrink-0">
            ✕
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-500/15 border border-rose-400/40 text-rose-200 text-[11px] font-semibold px-3 py-1.5 rounded-xl flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer font-bold shrink-0">
            ✕
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {status.supported && !status.connected && !status.needsPermission && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConnect()}
            className="flex-1 min-w-[140px] bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold py-2 px-3 rounded-xl cursor-pointer flex items-center justify-center gap-1.5"
          >
            <i className="fa-solid fa-folder-plus" />
            <span>{busy ? 'Opening...' : 'Create Sage Connect Folder'}</span>
          </button>
        )}

        {status.needsPermission && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReconnect()}
            className="flex-1 min-w-[140px] bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold py-2 px-3 rounded-xl cursor-pointer flex items-center justify-center gap-1.5"
          >
            <i className="fa-solid fa-rotate" />
            <span>Reconnect Folder</span>
          </button>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleBackupNow()}
          className="flex-1 min-w-[120px] bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold py-2 px-3 rounded-xl cursor-pointer flex items-center justify-center gap-1.5"
        >
          <i className="fa-solid fa-floppy-disk" />
          <span>Save Backup</span>
        </button>

        {onRestoreBackup && (
          <label className="bg-white/10 hover:bg-white/20 text-white text-xs font-bold py-2 px-3 rounded-xl cursor-pointer flex items-center justify-center gap-1.5">
            <i className="fa-solid fa-upload" />
            <span>Restore</span>
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => void handleRestoreFromFile(e)}
            />
          </label>
        )}
      </div>

      {!compact && status.connected && (
        <div className="pt-2 border-t border-white/10 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <label className="flex items-center gap-2 cursor-pointer text-slate-200 font-semibold">
              <input
                type="checkbox"
                checked={status.autoSync}
                onChange={(e) => {
                  setAutoSyncEnabled(e.target.checked);
                  setStatus((prev) => (prev ? { ...prev, autoSync: e.target.checked } : prev));
                }}
                className="accent-emerald-400"
              />
              <span>Auto-save new files to {SAGE_FOLDER_NAME} folder</span>
            </label>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowFiles((s) => !s)}
                className="text-amber-300 font-bold hover:underline cursor-pointer"
              >
                {showFiles ? 'Hide Files' : `Browse (${files.length})`}
              </button>
              <button
                type="button"
                onClick={() => void disconnectSageConnectFolder()}
                className="text-slate-400 hover:text-rose-300 font-semibold cursor-pointer"
                title="Unlink folder (files stay safe on device)"
              >
                Unlink
              </button>
            </div>
          </div>

          {showFiles && (
            <div className="bg-black/30 rounded-xl p-2 max-h-44 overflow-y-auto space-y-1">
              {files.length === 0 ? (
                <div className="text-[11px] text-slate-400 text-center py-3">
                  Folder created and ready with subfolders: Documents, Presentations, Chats, Finance, Media, Backups.
                </div>
              ) : (
                files.map((f) => (
                  <div
                    key={`${f.subfolder}/${f.name}`}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-white/5 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-100 truncate">{f.name}</div>
                      <div className="text-[10px] text-slate-400">
                        {f.subfolder} · {formatBytes(f.size)} · {new Date(f.lastModified).toLocaleDateString()}
                      </div>
                    </div>
                    {onRestoreBackup && f.subfolder === 'Backups' && f.name.endsWith('.json') && (
                      <button
                        type="button"
                        onClick={() => void handleRestoreFolderEntry(f)}
                        className="text-[10px] font-bold px-2 py-1 rounded-lg bg-emerald-600 text-white cursor-pointer shrink-0"
                      >
                        Restore
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
