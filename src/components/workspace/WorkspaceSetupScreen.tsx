import React, { useEffect, useState } from 'react';
import { CanvasType, CollabRoomSummary, UsernameSearchResult, WorkspaceMode } from './types';

interface WorkspaceSetupScreenProps {
  memberName: string;
  memberUsername?: string;
  memberInitials: string;
  memberColor: string;
  localPhotoUrl?: string | null;
  rooms: CollabRoomSummary[];
  busy: boolean;
  error: string | null;
  getToken: () => Promise<string | null>;
  onBack: () => void;
  onEnterWorkspace: (cfg: {
    title: string;
    participants: number;
    mode: WorkspaceMode;
    canvasType: CanvasType;
    opponentUsername?: string;
  }) => void;
  onJoinByCode: (code: string) => void;
  onOpenRoom: (roomId: string) => void;
  onOpenNotifications?: () => void;
}

const PARTICIPANT_PRESETS = [
  { label: 'Solo', value: 1 },
  { label: '2', value: 2 },
  { label: '3', value: 3 },
  { label: '4', value: 4 },
  { label: '5+', value: 6 },
];

const MODES: {
  id: WorkspaceMode;
  title: string;
  desc: string;
  icon: string;
  badge?: string;
}[] = [
  {
    id: 'versus',
    title: 'Versus Mode',
    desc: 'Invite a player by @username — live split-screen & voice',
    icon: 'fa-people-arrows',
    badge: 'Recommended',
  },
  {
    id: 'solo',
    title: 'Solo User',
    desc: 'Work independently on your presentation or project',
    icon: 'fa-user-pen',
  },
  {
    id: 'private',
    title: 'Private Room',
    desc: 'Invite specific friends or team members via private code',
    icon: 'fa-lock',
  },
  {
    id: 'public',
    title: 'Public Room',
    desc: 'Open workspace for everyone to join and collaborate',
    icon: 'fa-globe',
  },
];

const CANVAS_TYPES: { id: CanvasType; label: string; icon: string }[] = [
  { id: 'blank', label: 'Blank Canvas', icon: 'fa-file' },
  { id: 'grid', label: 'Grid View', icon: 'fa-border-all' },
  { id: 'template', label: 'Templates', icon: 'fa-table-cells-large' },
];

export default function WorkspaceSetupScreen({
  memberName,
  memberUsername,
  memberInitials,
  memberColor,
  localPhotoUrl,
  rooms,
  busy,
  error,
  getToken,
  onBack,
  onEnterWorkspace,
  onJoinByCode,
  onOpenRoom,
  onOpenNotifications,
}: WorkspaceSetupScreenProps) {
  const [participants, setParticipants] = useState(2);
  const [mode, setMode] = useState<WorkspaceMode>('versus');
  const [canvasType, setCanvasType] = useState<CanvasType>('blank');
  const [roomTitle, setRoomTitle] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [opponentUsername, setOpponentUsername] = useState('');
  const [searchResults, setSearchResults] = useState<UsernameSearchResult[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  // Live @username search when Versus Mode is selected
  useEffect(() => {
    if (mode !== 'versus') return;
    const q = opponentUsername.trim().replace(/^@+/, '');
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const token = await getToken();
          const resp = await fetch(`/api/usernames/search?q=${encodeURIComponent(q)}`, {
            credentials: 'include',
            headers: {
              'X-Requested-With': 'SageConnect',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
          });
          if (!resp.ok) return;
          const data = (await resp.json().catch(() => ({}))) as { users?: UsernameSearchResult[] };
          setSearchResults(Array.isArray(data.users) ? data.users : []);
        } catch {
          setSearchResults([]);
        }
      })();
    }, 220);
    return () => window.clearTimeout(timer);
  }, [mode, opponentUsername, getToken]);

  const handleStep = (delta: number) => {
    setParticipants((p) => {
      const next = Math.min(12, Math.max(1, p + delta));
      if (next === 1) setMode('solo');
      else if (mode === 'solo') setMode('versus');
      return next;
    });
  };

  const handlePrimaryClick = () => {
    setLocalError(null);
    const cleanOpp = opponentUsername.trim().replace(/^@+/, '').toLowerCase();
    if (mode === 'versus' && !cleanOpp) {
      setLocalError('Enter the other person’s @username to send a Versus invite.');
      return;
    }
    onEnterWorkspace({
      title:
        roomTitle.trim() ||
        (mode === 'versus' ? `Versus: @${cleanOpp}` : 'New Presentation v1'),
      participants,
      mode,
      canvasType,
      opponentUsername: mode === 'versus' ? cleanOpp : undefined,
    });
  };

  const displayError = localError || error;

  return (
    <div className="h-full w-full flex flex-col bg-[#0b1220] text-white overflow-hidden">
      {/* Top Header */}
      <header className="px-4 py-3 flex items-center justify-between gap-2 bg-[#0e1729] border-b border-white/[0.08] shrink-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Go back"
          className="w-9 h-9 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] flex items-center justify-center cursor-pointer shrink-0"
        >
          <i className="fa-solid fa-arrow-left text-sm" />
        </button>

        <div className="text-center min-w-0">
          <h2 className="text-base sm:text-lg font-black tracking-tight text-white truncate">
            Work Space
          </h2>
          <p className="text-[10.5px] text-slate-400 truncate">
            {memberUsername ? `Signed in as @${memberUsername}` : 'Choose your workspace setup to begin'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className="w-8 h-8 rounded-full overflow-hidden flex items-center justify-center text-[11px] font-extrabold text-white border border-white/25"
            style={{ background: memberColor || '#2563eb' }}
            title={memberName}
          >
            {localPhotoUrl ? (
              <img src={localPhotoUrl} alt={memberName} className="w-full h-full object-cover" />
            ) : (
              memberInitials
            )}
          </div>
          {onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              aria-label="Notifications"
              className="w-8 h-8 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] flex items-center justify-center cursor-pointer"
            >
              <i className="fa-solid fa-bell text-xs text-sky-200" />
            </button>
          )}
        </div>
      </header>

      {/* Main Scrollable Setup Body */}
      <main className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4 max-w-[680px] w-full mx-auto">
        {displayError && (
          <div className="rounded-xl bg-rose-500/20 border border-rose-400/40 px-3.5 py-2.5 text-xs font-semibold text-rose-100 flex items-center gap-2">
            <i className="fa-solid fa-circle-exclamation shrink-0" />
            <span>{displayError}</span>
          </div>
        )}

        {/* 1. SELECT NUMBER OF PARTICIPANTS */}
        <section className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            1. Select Number of Participants
          </div>
          <div className="rounded-2xl bg-[#131d31] border border-white/[0.09] px-4 py-3 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-extrabold text-white">Participants</div>
              <div className="text-[11px] text-slate-400">
                Choose how many people will design &amp; talk together
              </div>
            </div>
            <div className="flex flex-col items-center gap-1 shrink-0">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleStep(-1)}
                  aria-label="Decrease participants"
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <i className="fa-solid fa-chevron-left text-xs" />
                </button>
                <span className="min-w-[28px] text-center text-lg font-black text-white">
                  {participants}
                </span>
                <button
                  type="button"
                  onClick={() => handleStep(1)}
                  aria-label="Increase participants"
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <i className="fa-solid fa-chevron-right text-xs" />
                </button>
              </div>
              <div className="flex items-center gap-2 text-[9.5px] font-bold">
                {PARTICIPANT_PRESETS.map((p) => {
                  const active =
                    (p.value === 6 && participants >= 5) || participants === p.value;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setParticipants(p.value);
                        if (p.value === 1) setMode('solo');
                        else if (mode === 'solo') setMode('versus');
                      }}
                      className={`cursor-pointer ${active ? 'text-sky-400 underline' : 'text-slate-500 hover:text-slate-300'}`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 2. SELECT WORKSPACE MODE */}
        <section className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            2. Select Workspace Mode
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {MODES.map((m) => {
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMode(m.id);
                    setLocalError(null);
                    if (m.id === 'solo') setParticipants(1);
                    else if (participants === 1) setParticipants(2);
                  }}
                  className={`text-left rounded-2xl p-3.5 border transition-all cursor-pointer flex flex-col gap-1.5 ${
                    active
                      ? 'bg-[#172848] border-[#3b82f6] shadow-[0_0_0_1px_rgba(59,130,246,0.4),0_10px_24px_rgba(37,99,235,0.22)]'
                      : 'bg-[#131d31] border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                        active ? 'bg-blue-500/25 text-sky-300' : 'bg-white/[0.07] text-slate-300'
                      }`}
                    >
                      <i className={`fa-solid ${m.icon} text-sm`} />
                    </span>
                    {m.badge && (
                      <span className="px-2 py-0.5 rounded-md bg-blue-600 text-white text-[9px] font-extrabold">
                        {m.badge}
                      </span>
                    )}
                  </div>
                  <div className="text-xs sm:text-[13px] font-extrabold text-white leading-tight">
                    {m.title}
                  </div>
                  <div className="text-[10.5px] text-slate-400 leading-snug">{m.desc}</div>
                </button>
              );
            })}
          </div>
        </section>

        {/* VERSUS MODE: PROMPT FOR OPPONENT'S @USERNAME & SEND INVITE */}
        {mode === 'versus' && (
          <section className="rounded-2xl bg-[#162544] border-2 border-blue-500/60 p-3.5 space-y-2.5 shadow-[0_10px_28px_rgba(37,99,235,0.2)]">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-sky-200 flex items-center gap-1.5">
                <i className="fa-solid fa-user-plus" />
                <span>Invite Your Opponent by Username</span>
              </div>
              <span className="text-[9.5px] font-bold text-slate-300">Required for Versus</span>
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-black text-sky-300">@</span>
              <input
                type="text"
                value={opponentUsername}
                onChange={(e) => {
                  setOpponentUsername(e.target.value.replace(/^@+/, '').toLowerCase());
                  setLocalError(null);
                }}
                placeholder="Type opponent's unique username…"
                className="w-full rounded-xl bg-[#0b1220] border border-blue-400/50 pl-8 pr-3 py-2.5 text-xs font-bold text-white placeholder:text-slate-500 outline-none focus:border-sky-300"
              />
            </div>

            {searchResults.length > 0 && (
              <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                  Tap a matching user
                </div>
                {searchResults.map((u) => {
                  const selected = opponentUsername === u.username;
                  return (
                    <button
                      key={u.userId}
                      type="button"
                      onClick={() => {
                        setOpponentUsername(u.username);
                        setLocalError(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 border text-left cursor-pointer ${
                        selected
                          ? 'bg-blue-600/35 border-sky-300'
                          : 'bg-[#0b1220]/70 border-white/10 hover:border-sky-400/50'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-black text-white shrink-0"
                          style={{ background: u.color || '#2563eb' }}
                        >
                          {u.initials}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[11px] font-extrabold text-white truncate">@{u.username}</div>
                          <div className="text-[9.5px] text-slate-400 truncate">{u.displayName}</div>
                        </div>
                      </div>
                      <span className="text-[10px] font-extrabold text-sky-300 shrink-0">
                        {selected ? 'Selected ✓' : 'Select'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <p className="text-[10px] text-slate-300 leading-snug">
              When you press <strong>Invite</strong>, your opponent receives a live notification with <strong>Accept / Decline</strong>. You&apos;ll see <strong>Waiting for opponent</strong> until they accept and join!
            </p>
          </section>
        )}

        {/* 3. CHOOSE CANVAS TYPE */}
        <section className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            3. Choose Canvas Type
          </div>
          <div className="grid grid-cols-3 gap-2">
            {CANVAS_TYPES.map((c) => {
              const active = canvasType === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCanvasType(c.id)}
                  className={`rounded-2xl py-3 px-2 border flex flex-col items-center gap-1.5 cursor-pointer transition-all ${
                    active
                      ? 'bg-[#172848] border-[#3b82f6] text-white'
                      : 'bg-[#131d31] border-white/[0.08] text-slate-300 hover:border-white/20'
                  }`}
                >
                  <i className={`fa-solid ${c.icon} text-sm ${active ? 'text-sky-300' : 'text-slate-400'}`} />
                  <span className="text-[11px] font-bold truncate max-w-full">{c.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Optional Room Title */}
        <input
          type="text"
          value={roomTitle}
          onChange={(e) => setRoomTitle(e.target.value)}
          placeholder="Workspace name (optional, e.g. Cup Design Challenge)"
          className="w-full rounded-xl bg-[#131d31] border border-white/[0.1] px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
        />

        {/* Primary CTA */}
        <div className="space-y-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={handlePrimaryClick}
            className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#2563eb] to-[#3b82f6] hover:brightness-110 disabled:opacity-60 text-white text-sm font-black tracking-wide shadow-[0_10px_28px_rgba(37,99,235,0.38)] cursor-pointer flex items-center justify-center gap-2"
          >
            <span>
              {busy
                ? 'Sending Invite…'
                : mode === 'versus'
                ? 'INVITE OPPONENT & ENTER'
                : 'ENTER WORKSPACE'}
            </span>
            <i className={`fa-solid ${busy ? 'fa-spinner fa-spin' : mode === 'versus' ? 'fa-paper-plane' : 'fa-arrow-right'}`} />
          </button>
          <p className="text-center text-[10.5px] text-slate-400">
            {mode === 'versus'
              ? 'Sends a live invite notification to your opponent & opens your split-screen room'
              : 'Invite code & live voice room setup will be generated upon entering'}
          </p>
        </div>

        {/* Join Existing Room by Code */}
        <section className="rounded-2xl bg-[#131d31] border border-white/[0.08] p-3.5 space-y-2">
          <div className="text-[11px] font-extrabold text-sky-200 flex items-center gap-1.5">
            <i className="fa-solid fa-right-to-bracket text-xs" />
            <span>Join a Teammate&apos;s Workspace</span>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="Enter invite code (WS-123456)"
              className="flex-1 min-w-0 rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs font-mono font-bold text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
            />
            <button
              type="button"
              disabled={busy || !joinCode.trim()}
              onClick={() => onJoinByCode(joinCode.trim())}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold cursor-pointer shrink-0"
            >
              Join
            </button>
          </div>
        </section>

        {/* Active / Recent Collaborative Rooms */}
        {rooms.length > 0 && (
          <section className="space-y-2 pb-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Your Active Rooms
            </div>
            <div className="space-y-2">
              {rooms.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onOpenRoom(r.id)}
                  className="w-full text-left rounded-2xl bg-[#131d31] hover:bg-[#1a2742] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-extrabold text-white truncate">{r.title}</span>
                      <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-sky-300 text-[9px] font-bold uppercase shrink-0">
                        {r.mode}
                      </span>
                      {r.pendingProposals > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 text-[9px] font-extrabold shrink-0">
                          {r.pendingProposals} pending
                        </span>
                      )}
                    </div>
                    <div className="text-[10.5px] text-slate-400 truncate">
                      Host: {r.hostName} · {r.participantCount} joined · Code: {r.inviteCode}
                    </div>
                  </div>
                  <i className="fa-solid fa-chevron-right text-slate-400 text-xs shrink-0" />
                </button>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
