import React, { useEffect, useState } from 'react';
import {
  ActiveModalType,
  CompanyInfo,
  MemberPreferences,
  MemberProfile,
  UserOrgMembership,
} from '../types';
import { playUiChime } from '../storage';
import {
  getConnectedFolderInfo,
  SAGE_FOLDER_NAME,
} from '../services/deviceFolderStorage';
import SageDeviceStorageCard from './SageDeviceStorageCard';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import DevicePermissionsSheet from './DevicePermissionsSheet';

interface SettingsDarkViewProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  isGuest: boolean;
  localPhotoUrl?: string | null;
  allOrgs: UserOrgMembership[];
  prefs: MemberPreferences;
  notifPermission: NotificationPermission | 'unsupported';
  micPerm: 'granted' | 'denied' | 'prompt' | 'unknown';
  micChecking: boolean;
  micFeedback: string | null;
  gpsPermission: 'granted' | 'denied' | 'prompt' | 'unknown' | 'unsupported';
  gpsError: string | null;
  onBack: () => void;
  onOpenModal: (modal: ActiveModalType) => void;
  onUpdatePrefs: (patch: Partial<MemberPreferences>) => void;
  onSwitchOrg: (orgId: string) => void;
  onSwitchAccount: () => void;
  onSwitchGoogleAccount: () => void;
  onSignOut: () => void;
  onEnableBrowserNotifs: () => void;
  onTestMic: () => void;
  onRequestLocation: () => void;
  getBackupPayload: () => unknown;
  onRestoreBackup?: (restored: unknown) => void;
  getToken?: () => Promise<string | null>;
  onUpdateUsername?: (username: string) => void;
}

const WS_PREFS_KEY = 'sage_workspace_prefs_v1';

interface WorkspacePrefs {
  autoConvertNotes: boolean;
  defaultFormat: '16:9' | '4:3';
  livePresenterMode: boolean;
  exportFormat: 'pptx' | 'html' | 'json';
}

function readWsPrefs(): WorkspacePrefs {
  try {
    const raw = localStorage.getItem(WS_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<WorkspacePrefs>;
      return {
        autoConvertNotes: p.autoConvertNotes !== false,
        defaultFormat: p.defaultFormat === '4:3' ? '4:3' : '16:9',
        livePresenterMode: p.livePresenterMode !== false,
        exportFormat: p.exportFormat === 'html' || p.exportFormat === 'json' ? p.exportFormat : 'pptx',
      };
    }
  } catch {
    // ignore
  }
  return {
    autoConvertNotes: true,
    defaultFormat: '16:9',
    livePresenterMode: true,
    exportFormat: 'pptx',
  };
}

export default function SettingsDarkView({
  company,
  currentMember,
  isGuest,
  localPhotoUrl,
  allOrgs,
  prefs,
  notifPermission,
  micPerm,
  micChecking,
  micFeedback,
  gpsPermission,
  gpsError,
  onBack,
  onOpenModal,
  onUpdatePrefs,
  onSwitchOrg,
  onSwitchAccount,
  onSwitchGoogleAccount,
  onSignOut,
  onEnableBrowserNotifs,
  onTestMic,
  onRequestLocation,
  getBackupPayload,
  onRestoreBackup,
  getToken,
  onUpdateUsername,
}: SettingsDarkViewProps) {
  const [usernameDraft, setUsernameDraft] = useState(currentMember.username || '');
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [usernameFeedback, setUsernameFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    setUsernameDraft(currentMember.username || '');
  }, [currentMember.username]);

  const handleSaveUsername = async () => {
    const clean = usernameDraft.trim().replace(/^@+/, '').toLowerCase();
    if (!clean || !getToken) return;
    setUsernameSaving(true);
    setUsernameFeedback(null);
    try {
      const token = await getToken();
      const resp = await fetch('/api/usernames/claim', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SageConnect',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ username: clean }),
      });
      const data = (await resp.json().catch(() => ({}))) as { username?: string; error?: string };
      if (!resp.ok || !data.username) {
        setUsernameFeedback({
          ok: false,
          msg: data.error || 'Username already used. Please choose another username.',
        });
        return;
      }
      setUsernameDraft(data.username);
      onUpdateUsername?.(data.username);
      setUsernameFeedback({ ok: true, msg: `Saved! People can now find you as @${data.username}` });
    } catch {
      setUsernameFeedback({ ok: false, msg: 'Could not verify username right now.' });
    } finally {
      setUsernameSaving(false);
    }
  };
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [wsPrefs, setWsPrefs] = useState<WorkspacePrefs>(readWsPrefs);
  const [expandedPanel, setExpandedPanel] = useState<
    null | 'storage' | 'shortcuts' | 'orgs' | 'ai' | 'notifications' | 'wheel'
  >(null);
  const [toast, setToast] = useState<string | null>(null);
  const [folderConnected, setFolderConnected] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [showPermSheet, setShowPermSheet] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  };

  useEffect(() => {
    const sync = () => {
      void getConnectedFolderInfo().then((i) => setFolderConnected(i.connected));
    };
    sync();
    window.addEventListener('sage-folder-status-changed', sync);
    return () => window.removeEventListener('sage-folder-status-changed', sync);
  }, []);

  const updateWsPref = <K extends keyof WorkspacePrefs>(key: K, value: WorkspacePrefs[K]) => {
    setWsPrefs((prev) => {
      const next = { ...prev, [key]: value };
      try {
        localStorage.setItem(WS_PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    playUiChime(prefs.soundEnabled, 700);
  };

  const q = query.trim().toLowerCase();
  const match = (...terms: string[]) => !q || terms.some((t) => t.toLowerCase().includes(q));

  const Toggle = ({ checked, onChange, label, color = 'blue' }: { checked: boolean; onChange: (v: boolean) => void; label: string; color?: 'blue' | 'emerald' }) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={`w-12 h-7 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 flex items-center ${
        checked ? (color === 'emerald' ? 'bg-emerald-500 justify-end' : 'bg-blue-500 justify-end') : 'bg-[#2a3441] justify-start'
      }`}
    >
      <span className="w-6 h-6 rounded-full bg-white shadow-sm block" />
    </button>
  );

  const Row = ({
    icon,
    iconColor = 'text-sky-400',
    title,
    sub,
    right,
    onClick,
  }: {
    icon: string;
    iconColor?: string;
    title: string;
    sub?: string;
    right?: React.ReactNode;
    onClick?: () => void;
  }) => (
    <div
      onClick={onClick}
      className={`flex items-center justify-between gap-3 px-4 py-3.5 ${
        onClick ? 'hover:bg-white/[0.04] active:bg-white/[0.07] cursor-pointer' : ''
      } transition-colors`}
    >
      <div className="flex items-center gap-3.5 min-w-0 flex-1">
        <i className={`fa-solid ${icon} w-5 text-center text-[15px] ${iconColor} shrink-0`} />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-bold text-slate-100 leading-snug break-words">{title}</div>
          {sub && <div className="text-[11.5px] text-slate-400 leading-snug mt-0.5 break-words">{sub}</div>}
        </div>
      </div>
      <div className="shrink-0 flex items-center gap-2">
        {right ?? <i className="fa-solid fa-chevron-right text-slate-500 text-xs" />}
      </div>
    </div>
  );

  return (
    <div className="relative flex flex-col h-full w-full bg-[#0f1621] text-white overflow-hidden">
      {/* Toast */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[120] max-w-[90vw] text-center bg-slate-900 border border-sky-400/30 text-white text-xs font-bold px-4 py-2 rounded-full shadow-2xl">
          {toast}
        </div>
      )}

      {/* TOP BAR matching attached dark Settings screenshot */}
      <header className="flex items-center justify-between gap-2 px-4 py-3 bg-[#0f1621] border-b border-white/[0.06] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="w-9 h-9 rounded-full hover:bg-white/10 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-arrow-left text-base" />
          </button>
          <h2 className="text-lg font-extrabold text-white tracking-tight truncate">Settings</h2>
        </div>

        <button
          type="button"
          onClick={() => {
            setSearchOpen((v) => !v);
            if (searchOpen) setQuery('');
          }}
          aria-label="Search settings"
          className="w-9 h-9 rounded-full hover:bg-white/10 text-slate-200 flex items-center justify-center cursor-pointer shrink-0"
        >
          <i className={`fa-solid ${searchOpen ? 'fa-xmark' : 'fa-magnifying-glass'} text-sm`} />
        </button>
      </header>

      {searchOpen && (
        <div className="px-4 py-2 bg-[#141d2b] border-b border-white/[0.07] shrink-0">
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search settings, folder, notifications, microphone..."
            className="w-full bg-[#0b111a] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-slate-400 outline-none focus:border-sky-400/60"
          />
        </div>
      )}

      {/* MAIN SCROLL AREA */}
      <main className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-5 pb-8">
        {/* PROFILE CARD (real user info only — zero false badges) */}
        <button
          type="button"
          onClick={() => onOpenModal('profile')}
          className="w-full text-left rounded-2xl bg-[#182230] hover:bg-[#1e2a3b] border border-white/[0.08] p-4 flex items-center justify-between gap-3 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            {localPhotoUrl ? (
              <img
                src={localPhotoUrl}
                alt={currentMember.fullName}
                className="w-13 h-13 rounded-full object-cover ring-2 ring-sky-400/40 shrink-0"
              />
            ) : (
              <span
                className="w-13 h-13 rounded-full flex items-center justify-center text-base font-black text-white shrink-0 ring-2 ring-white/20"
                style={{ backgroundColor: currentMember.color }}
              >
                {currentMember.initials}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[15.5px] font-extrabold text-white truncate">
                {currentMember.fullName}
              </div>
              <div className="text-xs text-slate-400 truncate">
                {currentMember.position} · {company.name}
              </div>
              <span className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-500/20 border border-blue-400/30 text-blue-300 text-[10.5px] font-bold">
                <i className={`fa-solid ${isGuest ? 'fa-user' : 'fa-shield-halved'} text-[9px]`} />
                <span>{isGuest ? 'Guest Mode' : currentMember.role}</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 text-xs font-semibold text-slate-300 shrink-0">
            <span className="hidden sm:inline">Manage Account</span>
            <i className="fa-solid fa-chevron-right text-slate-400 text-xs" />
          </div>
        </button>

        {/* UNIQUE USERNAME (@handle) — Globally Unique Search ID */}
        {!isGuest && getToken && (
          <div className="rounded-2xl bg-[#182230] border border-white/[0.08] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-white flex items-center gap-1.5">
                <i className="fa-solid fa-at text-sky-400" />
                <span>Your Unique Username</span>
              </div>
              {currentMember.username && (
                <span className="text-[10.5px] font-bold text-emerald-300">
                  @{currentMember.username}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-slate-400">@</span>
                <input
                  type="text"
                  value={usernameDraft}
                  onChange={(e) => {
                    setUsernameDraft(e.target.value.replace(/^@+/, '').toLowerCase());
                    setUsernameFeedback(null);
                  }}
                  placeholder="pick_unique_name"
                  className="w-full rounded-xl bg-[#0b111a] border border-white/15 pl-7 pr-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                />
              </div>
              <button
                type="button"
                disabled={usernameSaving || usernameDraft.trim().length < 3}
                onClick={() => void handleSaveUsername()}
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer shrink-0"
              >
                {usernameSaving ? 'Checking…' : 'Save'}
              </button>
            </div>
            {usernameFeedback && (
              <div className={`text-[10.5px] font-bold ${usernameFeedback.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                {usernameFeedback.msg}
              </div>
            )}
          </div>
        )}

        {/* PRESENTATION & WORKSPACE */}
        {match('auto-convert', 'slide', 'format', 'templates', 'branding', 'ai assistance', 'presentation', 'workspace') && (
          <section className="space-y-1.5">
            <div className="px-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Presentation &amp; Workspace
            </div>
            <div className="rounded-2xl bg-[#182230] border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
              {match('auto-convert', 'notes', 'slides') && (
                <Row
                  icon="fa-arrows-rotate"
                  title="Auto-Convert Settings"
                  sub="Quick-transform notes into slides"
                  right={
                    <Toggle
                      checked={wsPrefs.autoConvertNotes}
                      onChange={(v) => updateWsPref('autoConvertNotes', v)}
                      label="Auto-convert notes into slides"
                    />
                  }
                />
              )}
              {match('default slide format', 'format', '16:9', '4:3') && (
                <Row
                  icon="fa-display"
                  title="Default Slide Format"
                  sub={wsPrefs.defaultFormat === '16:9' ? '16:9 Widescreen (Landscape)' : '4:3 Standard'}
                  right={
                    <button
                      type="button"
                      onClick={() =>
                        updateWsPref('defaultFormat', wsPrefs.defaultFormat === '16:9' ? '4:3' : '16:9')
                      }
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold text-sky-200 cursor-pointer"
                    >
                      {wsPrefs.defaultFormat}
                    </button>
                  }
                />
              )}
              {match('templates', 'branding', 'palettes', 'fonts') && (
                <Row
                  icon="fa-table-cells"
                  title="Templates & Branding"
                  sub="Open Workspace Studio to choose palettes, layouts & fonts"
                  onClick={() => onOpenModal('workspace')}
                />
              )}
              {match('ai assistance', 'ai', 'dictation', 'privacy', 'sage ai') && (
                <Row
                  icon="fa-sparkles"
                  title="AI Assistance & Privacy"
                  sub="Private company AI · General knowledge + voice & vector art"
                  onClick={() => setExpandedPanel(expandedPanel === 'ai' ? null : 'ai')}
                />
              )}
              {expandedPanel === 'ai' && (
                <div className="px-4 py-3 bg-[#111924] text-xs text-slate-300 space-y-2">
                  <p className="leading-relaxed">
                    Your Sage AI belongs strictly to <strong className="text-white">{company.name}</strong>. It knows this company’s roles, tasks, events, finances, and recorded calls—never another company’s private data.
                  </p>
                  <button
                    type="button"
                    onClick={() => onOpenModal('sage')}
                    className="px-3 py-1.5 rounded-lg bg-sky-500/20 text-sky-200 font-bold cursor-pointer"
                  >
                    Open Sage AI →
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {/* BROADCAST & COLLABORATION */}
        {match('broadcast', 'presenter', 'team', 'permissions', 'status', 'stories', 'collaboration') && (
          <section className="space-y-1.5">
            <div className="px-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Broadcast &amp; Collaboration
            </div>
            <div className="rounded-2xl bg-[#182230] border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
              {match('broadcast') && (
                <Row
                  icon="fa-tower-broadcast"
                  title="Broadcast Preferences"
                  sub="Open Broadcast hub"
                  onClick={() => onOpenModal('broadcast')}
                />
              )}
              {match('presenter', 'live presenter') && (
                <Row
                  icon="fa-tv"
                  title="Live Presenter Mode"
                  sub="Show speaker notes & slide controls during presentations"
                  right={
                    <Toggle
                      checked={wsPrefs.livePresenterMode}
                      onChange={(v) => updateWsPref('livePresenterMode', v)}
                      label="Live Presenter Mode"
                      color="emerald"
                    />
                  }
                />
              )}
              {match('team', 'permissions', 'roles') && (
                <Row
                  icon="fa-users"
                  title="Team Permissions"
                  sub={`Manage members & roles in ${company.name}`}
                  onClick={() => onOpenModal('teams')}
                />
              )}
              {match('status', 'stories') && (
                <Row
                  icon="fa-circle-play"
                  title="Status Updates"
                  sub="Manage team updates and story sharing"
                  onClick={() => onOpenModal('stories')}
                />
              )}
            </div>
          </section>
        )}

        {/* WIDGET WHEEL & TOOLS */}
        {match('wheel', 'radial', 'keyboard', 'shortcuts', 'export', 'pptx', 'pdf', 'tools') && (
          <section className="space-y-1.5">
            <div className="px-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Widget Wheel &amp; Tools
            </div>
            <div className="rounded-2xl bg-[#182230] border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
              {match('radial', 'wheel', 'widget') && (
                <Row
                  icon="fa-circle-nodes"
                  title="Radial Widget Wheel"
                  sub="Image, Excel Table, Graphs & Calendar Timeline inserts"
                  onClick={() => setExpandedPanel(expandedPanel === 'wheel' ? null : 'wheel')}
                />
              )}
              {expandedPanel === 'wheel' && (
                <div className="px-4 py-3 bg-[#111924] text-xs text-slate-300 space-y-1.5">
                  <div>• Top-left: <strong className="text-amber-300">Calendar Timeline</strong> (imports real events)</div>
                  <div>• Top-right: <strong className="text-orange-300">Image</strong> (device photo upload)</div>
                  <div>• Bottom-left: <strong className="text-emerald-300">Graphs</strong> (Bar, Line &amp; Pie charts)</div>
                  <div>• Bottom-right: <strong className="text-sky-300">Excel</strong> (CSV import or editable table)</div>
                </div>
              )}
              {match('keyboard', 'shortcuts') && (
                <Row
                  icon="fa-keyboard"
                  title="Keyboard Shortcuts"
                  sub="Presentation controls & fast navigation"
                  onClick={() => setExpandedPanel(expandedPanel === 'shortcuts' ? null : 'shortcuts')}
                />
              )}
              {expandedPanel === 'shortcuts' && (
                <div className="px-4 py-3 bg-[#111924] text-xs text-slate-300 grid grid-cols-2 gap-2">
                  <div className="bg-white/5 rounded-lg px-2.5 py-1.5"><strong className="text-white">→ / Space</strong> · Next slide</div>
                  <div className="bg-white/5 rounded-lg px-2.5 py-1.5"><strong className="text-white">←</strong> · Previous slide</div>
                  <div className="bg-white/5 rounded-lg px-2.5 py-1.5"><strong className="text-white">Esc</strong> · Exit / Close</div>
                  <div className="bg-white/5 rounded-lg px-2.5 py-1.5"><strong className="text-white">Enter</strong> · Send message</div>
                </div>
              )}
              {match('export', 'pptx', 'pdf', 'html') && (
                <Row
                  icon="fa-file-export"
                  title="Export Settings"
                  sub="Preferred default deck export format"
                  right={
                    <select
                      value={wsPrefs.exportFormat}
                      onChange={(e) => updateWsPref('exportFormat', e.target.value as 'pptx' | 'html' | 'json')}
                      onClick={(e) => e.stopPropagation()}
                      aria-label="Default export format"
                      className="bg-[#0f1621] border border-white/15 rounded-lg px-2.5 py-1 text-xs font-bold text-white outline-none cursor-pointer"
                    >
                      <option value="pptx">PPTX</option>
                      <option value="html">HTML / PDF</option>
                      <option value="json">JSON Backup</option>
                    </select>
                  }
                />
              )}
            </div>
          </section>
        )}

        {/* PREFERENCES & SYSTEM */}
        {match('theme', 'dark', 'light', 'storage', 'sync', 'folder', 'notifications', 'sound', 'microphone', 'gps', 'account', 'switch') && (
          <section className="space-y-1.5">
            <div className="px-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Preferences &amp; System
            </div>
            <div className="rounded-2xl bg-[#182230] border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
              {match('sound', 'chimes', 'audio') && (
                <Row
                  icon="fa-volume-high"
                  title="App Sound Effects"
                  sub="Subtle UI chimes on actions & messages"
                  right={
                    <Toggle
                      checked={prefs.soundEnabled}
                      onChange={(v) => onUpdatePrefs({ soundEnabled: v })}
                      label="App sound effects"
                    />
                  }
                />
              )}
              {match('storage', 'sync', 'folder', 'device') && (
                <Row
                  icon="fa-hard-drive"
                  title="Storage & Sync"
                  sub={
                    folderConnected
                      ? `Connected to ${SAGE_FOLDER_NAME} device folder`
                      : `Set up your ${SAGE_FOLDER_NAME} device folder`
                  }
                  onClick={() => setExpandedPanel(expandedPanel === 'storage' ? null : 'storage')}
                />
              )}
              {expandedPanel === 'storage' && (
                <div className="p-3 bg-[#111924] space-y-2.5">
                  <SageDeviceStorageCard
                    companyName={company.name}
                    getBackupPayload={getBackupPayload}
                    onRestoreBackup={onRestoreBackup}
                  />
                </div>
              )}
              {match('notifications', 'alerts') && (
                <Row
                  icon="fa-bell"
                  title="Notifications"
                  sub={`Browser alerts: ${notifPermission === 'granted' ? 'Enabled' : notifPermission === 'denied' ? 'Blocked' : 'Not enabled'}`}
                  onClick={() => setExpandedPanel(expandedPanel === 'notifications' ? null : 'notifications')}
                />
              )}
              {expandedPanel === 'notifications' && (
                <div className="px-4 py-3 bg-[#111924] flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-300">Allow desktop/phone notifications for messages &amp; calls</span>
                  <button
                    type="button"
                    onClick={onEnableBrowserNotifs}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-bold cursor-pointer shrink-0"
                  >
                    {notifPermission === 'granted' ? 'Active' : 'Enable'}
                  </button>
                </div>
              )}
              {match('microphone', 'camera', 'files', 'gallery', 'mic', 'gps', 'location', 'permissions') && (
                <Row
                  icon="fa-shield-halved"
                  iconColor="text-teal-300"
                  title="All Phone Permissions"
                  sub="Camera, Microphone, Files, Gallery, Alerts & Location"
                  right={
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowPermSheet(true);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-teal-500/20 text-teal-200 text-xs font-bold cursor-pointer"
                    >
                      Manage
                    </button>
                  }
                  onClick={() => setShowPermSheet(true)}
                />
              )}
              {match('microphone', 'mic', 'gps', 'location', 'permissions') && (
                <Row
                  icon="fa-microphone"
                  iconColor="text-emerald-400"
                  title="Microphone Permission"
                  sub={micFeedback || `Status: ${micPerm}`}
                  right={
                    <button
                      type="button"
                      disabled={micChecking}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTestMic();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 text-xs font-bold cursor-pointer"
                    >
                      {micChecking ? 'Checking…' : 'Test'}
                    </button>
                  }
                />
              )}
              {match('gps', 'location', 'permissions') && (
                <Row
                  icon="fa-location-dot"
                  iconColor="text-amber-400"
                  title="Location (GPS)"
                  sub={gpsError || `Status: ${gpsPermission}`}
                  right={
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRequestLocation();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-500/20 text-amber-200 text-xs font-bold cursor-pointer"
                    >
                      Allow
                    </button>
                  }
                />
              )}
              {allOrgs.length > 1 && match('switch', 'company', 'organization') && (
                <Row
                  icon="fa-building"
                  title="Switch Company"
                  sub={`Current: ${company.name}`}
                  onClick={() => setExpandedPanel(expandedPanel === 'orgs' ? null : 'orgs')}
                />
              )}
              {expandedPanel === 'orgs' && allOrgs.length > 1 && (
                <div className="p-3 bg-[#111924] space-y-1.5">
                  {allOrgs.map((org) => (
                    <button
                      key={org.orgId}
                      type="button"
                      onClick={() => onSwitchOrg(org.orgId)}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer ${
                        org.orgId === company.id ? 'bg-blue-600 text-white' : 'bg-white/5 text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="truncate">{org.orgName}</span>
                      <span className="text-[10px] opacity-80 shrink-0">{org.role}</span>
                    </button>
                  ))}
                </div>
              )}
              {match('switch account', 'google', 'email') && (
                <Row
                  icon="fa-user-group"
                  title="Switch Account"
                  sub="Change Google or email login"
                  right={
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSwitchGoogleAccount();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-bold text-white cursor-pointer"
                      >
                        Google
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSwitchAccount();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-bold text-white cursor-pointer"
                      >
                        Email
                      </button>
                    </div>
                  }
                />
              )}
            </div>
          </section>
        )}

        {/* HELP & FEEDBACK */}
        {match('help', 'manual', 'guide', 'feedback') && (
          <div className="rounded-2xl bg-[#182230] border border-white/[0.07] overflow-hidden">
            <Row
              icon="fa-circle-question"
              iconColor="text-sky-300"
              title="Help & User Manual"
              sub="Illustrated step-by-step guide to every button inside Sage Connect"
              onClick={() => onOpenModal('guide')}
            />
          </div>
        )}

        {/* FOOTER: REAL VERSION & SIGN OUT */}
        <div className="flex items-center justify-between gap-3 pt-1 px-1">
          <span className="text-[11.5px] font-semibold text-slate-500">Sage Connect Web App</span>
          <button
            type="button"
            onClick={() => setConfirmSignOut(true)}
            className="px-5 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-rose-400 text-xs font-extrabold cursor-pointer transition-colors"
          >
            Sign Out
          </button>
        </div>
      </main>

      <DevicePermissionsSheet
        isOpen={showPermSheet}
        onClose={() => setShowPermSheet(false)}
        soundEnabled={prefs.soundEnabled}
        notifPermission={notifPermission}
        gpsPermission={gpsPermission}
        onEnableNotifications={onEnableBrowserNotifs}
        onRequestLocation={onRequestLocation}
      />

      <ConfirmDeleteModal
        open={confirmSignOut}
        title="Are you sure you want to sign out?"
        message="You can sign right back in anytime. Files saved in your Sage Connect device folder stay safe."
        theme="dark"
        yesLabel="Yes"
        noLabel="No"
        onCancel={() => setConfirmSignOut(false)}
        onConfirm={() => {
          setConfirmSignOut(false);
          onSignOut();
        }}
      />
    </div>
  );
}
