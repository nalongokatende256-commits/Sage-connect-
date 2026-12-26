import React, { useMemo, useRef, useState } from 'react';
import {
  ActiveModalType,
  CallMode,
  CallSession,
  CompanyInfo,
  GroupItem,
  MemberPreferences,
  MemberProfile,
  PresenceStatus,
  StoryItem,
  UserOrgMembership,
} from '../types';
import { compressGalleryImage, playUiChime } from '../storage';
import { SageCircuitMark } from './HomeVisuals';

export type MessagesBottomTab = 'chats' | 'updates' | 'communities' | 'calls';
type ChatFilter = 'all' | 'unread' | 'groups' | 'people' | 'starred';

export interface DmThreadPreview {
  peer: MemberProfile;
  lastMessagePreview: string;
  updatedAt: string;
}

interface MessagesHomeViewProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  globalPeople: MemberProfile[];
  groups: GroupItem[];
  stories: StoryItem[];
  allOrgs: UserOrgMembership[];
  dmThreadsList: DmThreadPreview[];
  callHistory: CallSession[];
  callHistoryError: string | null;
  prefs: MemberPreferences;
  unreadCount: number;
  initialBottomTab?: MessagesBottomTab;
  onBack: () => void;
  onOpenModal: (modal: ActiveModalType, peerId?: string | null) => void;
  onOpenDm: (peerId: string) => void;
  onOpenGroup: (groupId: string) => void;
  onStartCall?: (peer: MemberProfile, mode: CallMode) => void;
  onDeleteCall: (callId: string) => Promise<void>;
  onClearCalls: () => void;
  onLookupPerson: (identifier: string) => Promise<MemberProfile | null>;
  onAddPersonToChats?: (person: MemberProfile) => void;
  onCreateGroup?: (group: GroupItem) => void;
  onAddStory?: (story: StoryItem) => void;
  onDeleteStory?: (storyId: string) => void;
  onLikeStory?: (storyId: string) => void;
  onMarkAllRead?: () => void;
  onSwitchOrg?: (orgId: string) => Promise<void>;
  onOpenContacts: () => void;
}

const PRESENCE_DOT_BG: Record<PresenceStatus, string> = {
  online: 'bg-emerald-500',
  away: 'bg-amber-500',
  busy: 'bg-rose-500',
  offline: 'bg-slate-400',
};

function formatCompactTime(raw?: string): string {
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw.length > 10 ? raw.slice(0, 10) : raw;
  const now = new Date();
  const sameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const diffDays = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return date.toLocaleDateString([], { weekday: 'short' });
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function SageAiMiniOrb() {
  return (
    <div className="relative w-12 h-12 rounded-full shrink-0 flex items-center justify-center bg-gradient-to-br from-[#3b82f6] via-[#0ea5e9] to-[#2dd4bf] shadow-[0_6px_16px_rgba(14,165,233,0.32)]">
      <svg width="36" height="36" viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <ellipse cx="32" cy="32" rx="22" ry="9" transform="rotate(-28 32 32)" stroke="#e0f2fe" strokeWidth="2.4" opacity="0.9" />
        <ellipse cx="32" cy="32" rx="22" ry="9" transform="rotate(28 32 32)" stroke="#99f6e4" strokeWidth="2.2" opacity="0.85" />
        <path
          d="M39 22.5C36.8 20.5 33.4 19.6 30 20.6C26 21.8 24.4 24.8 25.2 27.6C26 30.2 29.3 31.2 33 32C37 32.8 39.8 34.4 39.8 38C39.8 41.4 36.8 43.8 31.8 43.8C28 43.8 25 42.2 23.4 40"
          stroke="#FFFFFF"
          strokeWidth="3.8"
          strokeLinecap="round"
        />
      </svg>
      <span
        aria-hidden="true"
        className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-white flex items-center justify-center shadow-sm"
      >
        <i className="fa-solid fa-sparkles text-[9px] text-teal-500" />
      </span>
    </div>
  );
}

export default function MessagesHomeView({
  company,
  currentMember,
  members,
  globalPeople,
  groups,
  stories,
  allOrgs,
  dmThreadsList,
  callHistory,
  callHistoryError,
  prefs,
  unreadCount,
  initialBottomTab = 'chats',
  onBack,
  onOpenModal,
  onOpenDm,
  onOpenGroup,
  onStartCall,
  onDeleteCall,
  onClearCalls,
  onLookupPerson,
  onAddPersonToChats,
  onCreateGroup,
  onAddStory,
  onDeleteStory,
  onLikeStory,
  onMarkAllRead,
  onSwitchOrg,
  onOpenContacts,
}: MessagesHomeViewProps) {
  const [bottomTab, setBottomTab] = useState<MessagesBottomTab>(initialBottomTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [chatFilter, setChatFilter] = useState<ChatFilter>('all');
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Modals / Sheets
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [linkedDevicesOpen, setLinkedDevicesOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupTopic, setGroupTopic] = useState('');
  const [groupVisibility, setGroupVisibility] = useState<'public' | 'private'>('private');
  const [selectedGroupMemberIds, setSelectedGroupMemberIds] = useState<string[]>([]);

  // Lookup state inside search / new chat
  const [lookupInput, setLookupInput] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [foundLookupPerson, setFoundLookupPerson] = useState<MemberProfile | null>(null);
  const [lookupNotFoundMsg, setLookupNotFoundMsg] = useState<string | null>(null);
  const [inlineLookupBusy, setInlineLookupBusy] = useState(false);
  const [inlineFoundPerson, setInlineFoundPerson] = useState<MemberProfile | null>(null);

  // Updates (Stories) composer state
  const [storyText, setStoryText] = useState('');
  const [storyMediaUrl, setStoryMediaUrl] = useState<string | undefined>(undefined);
  const [showStoryComposer, setShowStoryComposer] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  // Call filter
  const [callFilter, setCallFilter] = useState<'all' | 'missed' | 'incoming' | 'outgoing'>('all');

  const showNotice = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 2400);
  };

  // Deduplicated directory of all real people (org members + global directory) excluding self
  const allRealPeople = useMemo(() => {
    const map = new Map<string, MemberProfile>();
    for (const m of members) {
      if (m.id && m.id !== currentMember.id) map.set(m.id, m);
    }
    for (const p of globalPeople) {
      if (p.id && p.id !== currentMember.id && !map.has(p.id)) map.set(p.id, p);
    }
    return Array.from(map.values());
  }, [members, globalPeople, currentMember.id]);

  // Unified real thread list (groups + DM threads + remaining real people)
  const dmByPeerId = useMemo(() => {
    const map = new Map<string, DmThreadPreview>();
    for (const t of dmThreadsList) {
      if (t.peer?.id) map.set(t.peer.id, t);
    }
    return map;
  }, [dmThreadsList]);

  const query = searchQuery.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    if (chatFilter === 'people' || chatFilter === 'starred') return [];
    if (chatFilter === 'unread') return [];
    return groups.filter((g) => {
      if (!query) return true;
      return (
        g.name.toLowerCase().includes(query) ||
        g.topic.toLowerCase().includes(query) ||
        (g.posts || []).some((p) => p.text.toLowerCase().includes(query))
      );
    });
  }, [groups, query, chatFilter]);

  const filteredPeopleThreads = useMemo(() => {
    if (chatFilter === 'groups' || chatFilter === 'starred') return [];
    const seen = new Set<string>();
    const combined: {
      peer: MemberProfile;
      preview: string;
      time: string;
      sortMs: number;
      hasThread: boolean;
    }[] = [];

    for (const t of dmThreadsList) {
      if (!t.peer?.id || t.peer.id === currentMember.id || seen.has(t.peer.id)) continue;
      seen.add(t.peer.id);
      combined.push({
        peer: t.peer,
        preview: t.lastMessagePreview || 'Tap to continue chatting',
        time: formatCompactTime(t.updatedAt),
        sortMs: new Date(t.updatedAt).getTime() || 0,
        hasThread: true,
      });
    }

    for (const p of allRealPeople) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const t = dmByPeerId.get(p.id);
      combined.push({
        peer: p,
        preview: t?.lastMessagePreview || p.position || p.role || 'Tap to message',
        time: t ? formatCompactTime(t.updatedAt) : '',
        sortMs: t ? new Date(t.updatedAt).getTime() || 0 : 0,
        hasThread: Boolean(t),
      });
    }

    combined.sort((a, b) => b.sortMs - a.sortMs || a.peer.fullName.localeCompare(b.peer.fullName));

    return combined.filter((item) => {
      if (chatFilter === 'unread') return false;
      if (!query) return true;
      return (
        item.peer.fullName.toLowerCase().includes(query) ||
        (item.peer.loginId || '').toLowerCase().includes(query) ||
        (item.peer.phone || '').toLowerCase().includes(query) ||
        item.preview.toLowerCase().includes(query)
      );
    });
  }, [dmThreadsList, allRealPeople, dmByPeerId, currentMember.id, query, chatFilter]);

  const savedMessages = useMemo(() => {
    const list = prefs.savedMessages || [];
    if (!query) return list;
    return list.filter(
      (s) =>
        s.text.toLowerCase().includes(query) ||
        s.sender.toLowerCase().includes(query)
    );
  }, [prefs.savedMessages, query]);

  const visibleCalls = useMemo(() => {
    const hiddenSet = new Set(prefs.hiddenCallIds || []);
    const clearedMs = prefs.clearedCallsBefore ? new Date(prefs.clearedCallsBefore).getTime() : 0;
    return callHistory.filter((c) => {
      if (hiddenSet.has(c.id)) return false;
      const cMs = new Date(c.createdAt).getTime() || 0;
      if (clearedMs && cMs <= clearedMs) return false;
      const isIncoming = c.calleeUid === currentMember.id;
      const isMissed = isIncoming && (c.status === 'missed' || c.status === 'declined' || c.status === 'ringing');
      if (callFilter === 'missed' && !isMissed) return false;
      if (callFilter === 'incoming' && !isIncoming) return false;
      if (callFilter === 'outgoing' && isIncoming) return false;
      if (query) {
        const peerName = isIncoming ? c.callerName : c.calleeName;
        if (!peerName.toLowerCase().includes(query)) return false;
      }
      return true;
    });
  }, [callHistory, prefs.hiddenCallIds, prefs.clearedCallsBefore, currentMember.id, callFilter, query]);

  const missedCallCount = useMemo(() => {
    const hiddenSet = new Set(prefs.hiddenCallIds || []);
    const clearedMs = prefs.clearedCallsBefore ? new Date(prefs.clearedCallsBefore).getTime() : 0;
    return callHistory.filter((c) => {
      if (hiddenSet.has(c.id)) return false;
      if (clearedMs && (new Date(c.createdAt).getTime() || 0) <= clearedMs) return false;
      return (
        c.calleeUid === currentMember.id &&
        (c.status === 'missed' || c.status === 'declined')
      );
    }).length;
  }, [callHistory, prefs.hiddenCallIds, prefs.clearedCallsBefore, currentMember.id]);

  const handleCameraPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressGalleryImage(file, 720, 0.78);
      setStoryMediaUrl(dataUrl);
      setBottomTab('updates');
      setShowStoryComposer(true);
    } catch {
      showNotice('Could not read that photo.');
    }
  };

  const handleCreateGroupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = groupName.trim();
    if (!cleanName || !onCreateGroup) return;
    const memberIds = Array.from(new Set([currentMember.id, ...selectedGroupMemberIds]));
    const created: GroupItem = {
      id: `grp-${Date.now()}`,
      name: cleanName,
      topic: groupTopic.trim() || `${company.name} group`,
      visibility: groupVisibility,
      canPost: 'all',
      canInvite: 'all',
      allowMedia: true,
      adminIds: [currentMember.id],
      memberIds,
      posts: [],
    };
    onCreateGroup(created);
    setGroupName('');
    setGroupTopic('');
    setSelectedGroupMemberIds([]);
    setNewGroupOpen(false);
    playUiChime(prefs.soundEnabled, 740);
    showNotice(`Created "${cleanName}"`);
    onOpenGroup(created.id);
  };

  const handlePostStory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddStory) return;
    if (!storyText.trim() && !storyMediaUrl) return;
    const gradients = [
      'linear-gradient(135deg,#0ea5e9,#14b8a6)',
      'linear-gradient(135deg,#6366f1,#ec4899)',
      'linear-gradient(135deg,#f59e0b,#ef4444)',
      'linear-gradient(135deg,#10b981,#06b6d4)',
    ];
    onAddStory({
      id: `st-${Date.now()}`,
      authorId: currentMember.id,
      author: currentMember.fullName,
      initials: currentMember.initials,
      gradient: gradients[stories.length % gradients.length],
      text: storyText.trim(),
      mediaUrl: storyMediaUrl,
      time: new Date().toISOString(),
      likedBy: [],
    });
    setStoryText('');
    setStoryMediaUrl(undefined);
    setShowStoryComposer(false);
    playUiChime(prefs.soundEnabled, 780);
    showNotice('Update posted');
  };

  const handleAddPersonToList = (person: MemberProfile) => {
    if (onAddPersonToChats) {
      onAddPersonToChats(person);
    } else {
      onOpenDm(person.id);
    }
    setFoundLookupPerson(null);
    setInlineFoundPerson(null);
    setLookupNotFoundMsg(null);
    setLookupInput('');
    setSearchQuery('');
    setNewChatOpen(false);
    setChatFilter('all');
    setBottomTab('chats');
    playUiChime(prefs.soundEnabled, 780);
    showNotice(`Added ${person.fullName} to Chats`);
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = lookupInput.trim();
    if (!id) return;
    setLookupBusy(true);
    setFoundLookupPerson(null);
    setLookupNotFoundMsg(null);
    try {
      const found = await onLookupPerson(id);
      if (found && found.id !== currentMember.id) {
        setFoundLookupPerson(found);
      } else {
        setLookupNotFoundMsg('No account found with that email or phone number.');
      }
    } finally {
      setLookupBusy(false);
    }
  };

  const handleInlineNumberLookup = async () => {
    const id = searchQuery.trim();
    if (!id) return;
    setInlineLookupBusy(true);
    setInlineFoundPerson(null);
    try {
      const found = await onLookupPerson(id);
      if (found && found.id !== currentMember.id) {
        setInlineFoundPerson(found);
      } else {
        showNotice('No account found with that email or phone.');
      }
    } finally {
      setInlineLookupBusy(false);
    }
  };

  const realDeviceInfo = useMemo(() => {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isAndroid = /Android/i.test(ua);
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    const browser = /Edg/i.test(ua)
      ? 'Edge'
      : /Chrome/i.test(ua)
      ? 'Chrome'
      : /Safari/i.test(ua)
      ? 'Safari'
      : /Firefox/i.test(ua)
      ? 'Firefox'
      : 'Web Browser';
    const os = isAndroid ? 'Android' : isIos ? 'iOS' : /Mac/i.test(ua) ? 'macOS' : /Win/i.test(ua) ? 'Windows' : 'Device';
    const screenText =
      typeof window !== 'undefined' ? `${window.screen.width} × ${window.screen.height}` : 'Active';
    return {
      label: `${browser} on ${os}`,
      screenText,
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    };
  }, []);

  return (
    <div className="relative flex flex-col h-full w-full bg-[#f8fbff] overflow-hidden select-none">
      {/* Hidden native camera picker */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void handleCameraPick(e)}
      />

      {/* Inline Toast */}
      {toast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[90] bg-slate-900/92 text-white text-xs font-bold px-3.5 py-2 rounded-full shadow-xl pointer-events-none">
          {toast}
        </div>
      )}

      {/* Top Brand Header matching reference screenshot */}
      <header className="relative z-30 flex items-center justify-between gap-2 px-3 pt-3 pb-2 bg-white/95 backdrop-blur-md shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Home"
            className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 active:scale-95 transition-transform cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-arrow-left text-base" />
          </button>
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <h2
              className="text-[18px] sm:text-[21px] font-extrabold tracking-tight leading-none truncate"
              style={{
                background: 'linear-gradient(90deg, #3c4be6 0%, #2d8fe8 60%, #17b8a8 100%)',
                WebkitBackgroundClip: 'text',
                backgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
              }}
            >
              Sage Connect
            </h2>
            <span className="shrink-0 flex items-center">
              <SageCircuitMark size={24} />
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            aria-label="Take photo update"
            title="Camera"
            className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 active:scale-95 transition-transform cursor-pointer"
          >
            <i className="fa-solid fa-camera text-[17px]" />
          </button>
          <button
            type="button"
            onClick={() => {
              setShowFilters((s) => !s);
              if (bottomTab !== 'chats') setBottomTab('chats');
            }}
            aria-label="Filter chats"
            title="Filter"
            className={`w-9 h-9 rounded-full flex items-center justify-center active:scale-95 transition-colors cursor-pointer ${
              showFilters || chatFilter !== 'all'
                ? 'bg-teal-50 text-teal-600'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <i className="fa-solid fa-sliders text-[16px]" />
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="More options"
              aria-expanded={menuOpen}
              title="More options"
              className={`w-9 h-9 rounded-full flex items-center justify-center active:scale-95 transition-colors cursor-pointer ${
                menuOpen ? 'bg-slate-200 text-slate-900' : 'bg-slate-100/80 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <i className="fa-solid fa-ellipsis-vertical text-[16px]" />
            </button>

            {/* Exact Overflow Dropdown matching reference screenshot */}
            {menuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setMenuOpen(false)}
                />
                <div
                  role="menu"
                  className="absolute right-0 top-11 z-50 w-56 bg-white rounded-2xl border border-slate-100 shadow-[0_18px_48px_rgba(15,23,42,0.18)] py-2 overflow-hidden"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setNewGroupOpen(true);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                  >
                    <i className="fa-solid fa-user-group w-5 text-slate-600 text-center" />
                    <span>New group</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenModal('teams');
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                  >
                    <i className="fa-solid fa-users w-5 text-slate-600 text-center" />
                    <span>New community</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenModal('broadcast');
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                  >
                    <i className="fa-solid fa-tower-broadcast w-5 text-slate-600 text-center" />
                    <span>Broadcast lists</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setLinkedDevicesOpen(true);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                  >
                    <i className="fa-solid fa-laptop w-5 text-slate-600 text-center" />
                    <span>Linked devices</span>
                  </button>

                  <div className="my-1.5 border-t border-slate-100" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setBottomTab('chats');
                      setShowFilters(true);
                      setChatFilter('starred');
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                  >
                    <i className="fa-solid fa-star w-5 text-amber-400 text-center" />
                    <span>Starred</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onMarkAllRead?.();
                      showNotice('All marked as read');
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                  >
                    <i className="fa-solid fa-check-double w-5 text-slate-600 text-center" />
                    <span>Read all</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenModal('calendar');
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                  >
                    <i className="fa-regular fa-calendar w-5 text-slate-600 text-center" />
                    <span>Events</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenModal('settings');
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                  >
                    <i className="fa-solid fa-gear w-5 text-slate-600 text-center" />
                    <span className="flex-1">Settings</span>
                    {prefs.systemActive && (
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Search Bar */}
      <div className="px-4 pb-2.5 pt-1 bg-white/95 shrink-0">
        <div className="flex items-center gap-2.5 bg-[#f1f5f9] border border-slate-200/80 rounded-full px-4 py-2.5">
          <i className="fa-solid fa-magnifying-glass text-slate-400 text-sm shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Ask Sage AI or search"
            aria-label="Ask Sage AI or search"
            className="flex-1 min-w-0 bg-transparent text-[14px] text-slate-800 placeholder:text-slate-500 outline-none select-text"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <i className="fa-solid fa-xmark text-sm" />
            </button>
          )}
        </div>

        {/* Optional Filter Chips */}
        {showFilters && bottomTab === 'chats' && (
          <div className="flex items-center gap-1.5 mt-2.5 overflow-x-auto pb-0.5">
            {([
              { id: 'all', label: 'All' },
              { id: 'groups', label: `Groups (${groups.length})` },
              { id: 'people', label: `People (${allRealPeople.length})` },
              { id: 'starred', label: `Starred (${(prefs.savedMessages || []).length})` },
              { id: 'unread', label: `Unread${unreadCount > 0 ? ` (${unreadCount})` : ''}` },
            ] as const).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setChatFilter(chip.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                  chatFilter === chip.id
                    ? 'bg-teal-500 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Main Scrollable Content Area */}
      <main className="relative flex-1 min-h-0 overflow-y-auto bg-white">
        {/* CHATS TAB */}
        {bottomTab === 'chats' && (
          <div className="divide-y divide-slate-100 pb-28">
            {/* Quick Ask Sage AI & Find Phone/Email banner when user types a query */}
            {query && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenModal('sage')}
                  className="w-full flex items-center gap-3 px-4 py-3 bg-sky-50/70 hover:bg-sky-50 text-left cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-500 to-teal-400 text-white flex items-center justify-center shrink-0">
                    <i className="fa-solid fa-sparkles text-sm" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-bold text-slate-900 truncate">
                      Ask Sage AI: &ldquo;{searchQuery}&rdquo;
                    </div>
                    <div className="text-xs text-sky-700">Tap to open instant AI chat</div>
                  </div>
                  <i className="fa-solid fa-chevron-right text-xs text-sky-500" />
                </button>

                {(searchQuery.includes('@') || /\d{5,}/.test(searchQuery)) && !inlineFoundPerson && (
                  <button
                    type="button"
                    disabled={inlineLookupBusy}
                    onClick={() => void handleInlineNumberLookup()}
                    className="w-full flex items-center gap-3 px-4 py-3 bg-teal-50/70 hover:bg-teal-50 text-left cursor-pointer"
                  >
                    <div className="w-10 h-10 rounded-full bg-teal-500 text-white flex items-center justify-center shrink-0">
                      <i className={`fa-solid ${inlineLookupBusy ? 'fa-spinner fa-spin' : 'fa-user-plus'} text-sm`} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-bold text-teal-950 truncate">
                        {inlineLookupBusy ? 'Searching directory…' : `Find person: "${searchQuery.trim()}"`}
                      </div>
                      <div className="text-xs text-teal-700">Tap to search by phone number or email</div>
                    </div>
                    <i className="fa-solid fa-magnifying-glass text-xs text-teal-600" />
                  </button>
                )}

                {inlineFoundPerson && (
                  <div className="flex items-center gap-3 px-4 py-3 bg-emerald-50 border-y border-emerald-200">
                    <button
                      type="button"
                      onClick={() => handleAddPersonToList(inlineFoundPerson)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <span
                        className="w-11 h-11 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: inlineFoundPerson.color || '#10b981' }}
                      >
                        {inlineFoundPerson.initials}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[14.5px] font-extrabold text-slate-900 truncate">
                          {inlineFoundPerson.fullName}
                        </div>
                        <div className="text-xs text-emerald-700 truncate">
                          {inlineFoundPerson.loginId || inlineFoundPerson.phone || 'Found on Sage Connect'}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddPersonToList(inlineFoundPerson)}
                      aria-label={`Add ${inlineFoundPerson.fullName} to Chats`}
                      title="Add to Chats"
                      className="w-10 h-10 rounded-full bg-teal-500 hover:bg-teal-600 text-white shadow-md flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform"
                    >
                      <i className="fa-solid fa-plus text-base" />
                    </button>
                  </div>
                )}
              </>
            )}

            {/* Pinned Sage AI Row (Always visible on All filter) */}
            {chatFilter === 'all' && (!query || 'sage ai'.includes(query)) && (
              <button
                type="button"
                onClick={() => onOpenModal('sage')}
                className="w-full flex items-center gap-3.5 px-4 py-3 hover:bg-slate-50 active:bg-slate-100 transition-colors text-left cursor-pointer"
              >
                <SageAiMiniOrb />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[15.5px] font-bold text-slate-900 truncate">Sage AI</span>
                      <i className="fa-solid fa-circle-check text-teal-500 text-[14px] shrink-0" />
                      <span className="text-[10px] font-bold text-slate-500 border border-slate-300 rounded px-1 py-px leading-none shrink-0">
                        AI
                      </span>
                    </div>
                  </div>
                  <p className="text-[13.5px] text-slate-500 truncate mt-0.5">
                    How can I help you today?
                  </p>
                </div>
              </button>
            )}

            {/* Starred Messages View */}
            {chatFilter === 'starred' && (
              <div className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-slate-900">Starred Messages</h3>
                  <button
                    type="button"
                    onClick={() => setChatFilter('all')}
                    className="text-xs font-bold text-teal-600 cursor-pointer"
                  >
                    Show All Chats
                  </button>
                </div>
                {savedMessages.length === 0 ? (
                  <div className="text-center py-10 text-sm text-slate-500">
                    No starred messages yet. Open any chat and star a message to keep it here.
                  </div>
                ) : (
                  savedMessages.map((msg) => (
                    <div key={msg.id} className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-3">
                      <div className="flex items-center justify-between text-xs font-bold text-amber-900 mb-1">
                        <span>{msg.sender}</span>
                        <span className="font-medium text-amber-700">{msg.savedAt}</span>
                      </div>
                      <p className="text-sm text-slate-800 whitespace-pre-wrap">{msg.text}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Unread Notice */}
            {chatFilter === 'unread' && (
              <div className="text-center py-12 px-6 space-y-2">
                <div className="w-12 h-12 rounded-full bg-teal-50 text-teal-600 flex items-center justify-center mx-auto text-lg">
                  <i className="fa-solid fa-check-double" />
                </div>
                <div className="text-sm font-bold text-slate-900">
                  {unreadCount > 0 ? `${unreadCount} unread notifications` : 'All caught up'}
                </div>
                <p className="text-xs text-slate-500">
                  {unreadCount > 0
                    ? 'Tap below to view unread alerts or clear them.'
                    : 'No unread chats right now.'}
                </p>
                <div className="flex justify-center gap-2 pt-2">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenModal('notifications')}
                      className="px-4 py-2 rounded-full bg-teal-500 text-white text-xs font-bold cursor-pointer"
                    >
                      Open Alerts
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setChatFilter('all')}
                    className="px-4 py-2 rounded-full bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    All Chats
                  </button>
                </div>
              </div>
            )}

            {/* REAL GROUPS */}
            {filteredGroups.map((g) => {
              const lastPost = g.posts?.[g.posts.length - 1];
              const preview = lastPost
                ? `${lastPost.author}: ${lastPost.text}`
                : g.topic || `${g.memberIds.length} member${g.memberIds.length === 1 ? '' : 's'}`;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onOpenGroup(g.id)}
                  className="w-full flex items-center gap-3.5 px-4 py-3 hover:bg-slate-50 active:bg-slate-100 transition-colors text-left cursor-pointer"
                >
                  <div className="relative w-12 h-12 rounded-full bg-gradient-to-br from-teal-500 to-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                    <i className="fa-solid fa-users text-lg" />
                    <span className="absolute -bottom-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-white border border-slate-200 text-[9.5px] font-extrabold text-teal-700 flex items-center justify-center tabular-nums">
                      {g.memberIds.length}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[15.5px] font-bold text-slate-900 truncate">
                        {g.name}
                      </span>
                      <span className="text-[11.5px] font-medium text-slate-400 shrink-0 tabular-nums">
                        {lastPost?.time ? formatCompactTime(lastPost.time) : 'Group'}
                      </span>
                    </div>
                    <p className="text-[13.5px] text-slate-500 truncate mt-0.5">{preview}</p>
                  </div>
                </button>
              );
            })}

            {/* REAL PEOPLE & DIRECT MESSAGE THREADS */}
            {filteredPeopleThreads.map(({ peer, preview, time, hasThread }) => {
              const dotClass = PRESENCE_DOT_BG[peer.presence || 'offline'];
              return (
                <button
                  key={peer.id}
                  type="button"
                  onClick={() => onOpenDm(peer.id)}
                  className="w-full flex items-center gap-3.5 px-4 py-3 hover:bg-slate-50 active:bg-slate-100 transition-colors text-left cursor-pointer"
                >
                  <div className="relative w-12 h-12 shrink-0">
                    <div
                      className="w-12 h-12 rounded-full text-white text-sm font-extrabold flex items-center justify-center overflow-hidden ring-2 ring-white shadow-sm"
                      style={{ backgroundColor: peer.color || '#2563eb' }}
                    >
                      {peer.initials}
                    </div>
                    <span
                      aria-hidden="true"
                      className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 border-white ${dotClass}`}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[15.5px] font-bold text-slate-900 truncate">
                        {peer.fullName}
                      </span>
                      <span className="text-[11.5px] font-medium text-slate-400 shrink-0 tabular-nums">
                        {hasThread ? time : peer.presence === 'online' ? 'Online' : ''}
                      </span>
                    </div>
                    <p className="text-[13.5px] text-slate-500 truncate mt-0.5 flex items-center gap-1.5">
                      {hasThread && (
                        <i className="fa-solid fa-check-double text-[11px] text-sky-500 shrink-0" />
                      )}
                      <span className="truncate">{preview}</span>
                    </p>
                  </div>
                </button>
              );
            })}

            {/* Helpful Real Empty State when no other members or groups match */}
            {chatFilter === 'all' &&
              filteredGroups.length === 0 &&
              filteredPeopleThreads.length === 0 && (
                <div className="px-6 py-10 text-center space-y-3">
                  <div className="text-sm font-bold text-slate-800">
                    {query ? `No matches for "${searchQuery}"` : 'Start a conversation'}
                  </div>
                  <p className="text-xs text-slate-500 max-w-[260px] mx-auto">
                    {query
                      ? 'Try searching another name, or tap the button below to find someone by email or phone.'
                      : 'Create a group or invite teammates so you can message and call anyone directly.'}
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setNewGroupOpen(true)}
                      className="px-4 py-2 rounded-full bg-teal-500 text-white text-xs font-bold cursor-pointer"
                    >
                      New group
                    </button>
                    <button
                      type="button"
                      onClick={onOpenContacts}
                      className="px-4 py-2 rounded-full bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                    >
                      Find people
                    </button>
                  </div>
                </div>
              )}
          </div>
        )}

        {/* UPDATES (REAL STORIES) TAB */}
        {bottomTab === 'updates' && (
          <div className="p-4 space-y-4 pb-24">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">Updates</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer flex items-center gap-1.5"
                >
                  <i className="fa-solid fa-camera" />
                  Photo
                </button>
                <button
                  type="button"
                  onClick={() => setShowStoryComposer((s) => !s)}
                  className="px-3 py-1.5 rounded-full bg-teal-500 hover:bg-teal-600 text-white text-xs font-bold cursor-pointer"
                >
                  {showStoryComposer ? 'Close' : '+ New update'}
                </button>
              </div>
            </div>

            {showStoryComposer && (
              <form
                onSubmit={handlePostStory}
                className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2.5"
              >
                {storyMediaUrl && (
                  <div className="relative rounded-xl overflow-hidden max-h-48">
                    <img src={storyMediaUrl} alt="Update preview" className="w-full h-44 object-cover" />
                    <button
                      type="button"
                      onClick={() => setStoryMediaUrl(undefined)}
                      className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/60 text-white text-xs flex items-center justify-center cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                )}
                <textarea
                  rows={2}
                  value={storyText}
                  onChange={(e) => setStoryText(e.target.value)}
                  placeholder="Share a real update with your team..."
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-teal-500 select-text"
                />
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-teal-500 text-white text-xs font-extrabold cursor-pointer"
                >
                  Post Update
                </button>
              </form>
            )}

            {stories.length === 0 ? (
              <div className="text-center py-12 space-y-2">
                <div className="w-14 h-14 rounded-full bg-teal-50 text-teal-600 flex items-center justify-center mx-auto text-xl">
                  <i className="fa-solid fa-circle-dot" />
                </div>
                <div className="text-sm font-bold text-slate-900">No updates yet</div>
                <p className="text-xs text-slate-500">
                  Post a quick note or snap a photo to share with {company.name}.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {stories.map((st) => {
                  const liked = st.likedBy.includes(currentMember.id);
                  const isMine = st.authorId === currentMember.id;
                  return (
                    <div
                      key={st.id}
                      className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-sm space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-10 h-10 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0 ring-2 ring-emerald-400 ring-offset-2"
                            style={{ background: st.gradient }}
                          >
                            {st.initials}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-900 truncate">{st.author}</div>
                            <div className="text-[11px] text-slate-500">{formatCompactTime(st.time)}</div>
                          </div>
                        </div>
                        {isMine && onDeleteStory && (
                          <button
                            type="button"
                            onClick={() => onDeleteStory(st.id)}
                            aria-label="Delete update"
                            className="w-8 h-8 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <i className="fa-solid fa-trash text-xs" />
                          </button>
                        )}
                      </div>
                      {st.mediaUrl && (
                        <img
                          src={st.mediaUrl}
                          alt={st.text || 'Update photo'}
                          className="w-full max-h-60 object-cover rounded-xl"
                        />
                      )}
                      {st.text && (
                        <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                          {st.text}
                        </p>
                      )}
                      {onLikeStory && (
                        <button
                          type="button"
                          onClick={() => onLikeStory(st.id)}
                          className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full cursor-pointer ${
                            liked
                              ? 'bg-rose-50 text-rose-600'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          <i className={`fa-${liked ? 'solid' : 'regular'} fa-heart`} />
                          <span>{st.likedBy.length}</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* COMMUNITIES (REAL GROUPS & WORKSPACES) TAB */}
        {bottomTab === 'communities' && (
          <div className="p-4 space-y-4 pb-24">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">Communities &amp; Groups</h3>
              <button
                type="button"
                onClick={() => setNewGroupOpen(true)}
                className="px-3.5 py-1.5 rounded-full bg-teal-500 text-white text-xs font-bold cursor-pointer"
              >
                + New group
              </button>
            </div>

            {/* Real Organizations */}
            {allOrgs.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                  Your Workspaces ({allOrgs.length})
                </div>
                {allOrgs.map((org) => {
                  const active = org.orgId === company.id;
                  return (
                    <button
                      key={org.orgId}
                      type="button"
                      onClick={() => {
                        if (!active && onSwitchOrg) void onSwitchOrg(org.orgId);
                        else onOpenModal('teams');
                      }}
                      className={`w-full flex items-center gap-3 p-3 rounded-2xl border text-left cursor-pointer ${
                        active
                          ? 'bg-teal-50/70 border-teal-200'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-500 to-teal-500 text-white flex items-center justify-center shrink-0">
                        <i className="fa-solid fa-building text-base" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900 truncate">{org.orgName}</div>
                        <div className="text-xs text-slate-500 truncate">
                          {org.industry} · {org.role}
                        </div>
                      </div>
                      {active && (
                        <span className="text-[10px] font-extrabold text-teal-700 bg-white px-2 py-0.5 rounded-full border border-teal-200">
                          Active
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Real Groups */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                  Groups ({groups.length})
                </span>
                <button
                  type="button"
                  onClick={() => onOpenModal('teams')}
                  className="text-xs font-bold text-teal-600 cursor-pointer"
                >
                  Manage Teams →
                </button>
              </div>
              {groups.length === 0 ? (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 text-center space-y-2">
                  <div className="text-sm font-bold text-slate-800">No groups yet</div>
                  <p className="text-xs text-slate-500">Create your first group to collaborate with teammates.</p>
                </div>
              ) : (
                groups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onOpenGroup(g.id)}
                    className="w-full flex items-center gap-3 p-3 rounded-2xl bg-white border border-slate-200 hover:border-teal-300 text-left cursor-pointer"
                  >
                    <span className="w-11 h-11 rounded-2xl bg-teal-50 text-teal-600 flex items-center justify-center shrink-0">
                      <i className="fa-solid fa-users text-base" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-slate-900 truncate">{g.name}</div>
                      <div className="text-xs text-slate-500 truncate">
                        {g.memberIds.length} member{g.memberIds.length === 1 ? '' : 's'} · {g.topic}
                      </div>
                    </div>
                    <i className="fa-solid fa-chevron-right text-xs text-slate-400" />
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* CALLS TAB (100% REAL FIRESTORE HISTORY) */}
        {bottomTab === 'calls' && (
          <div className="p-4 space-y-3 pb-24">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-slate-900">Calls</h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onOpenContacts}
                  className="px-3 py-1.5 rounded-full bg-teal-500 text-white text-xs font-bold cursor-pointer"
                >
                  Contacts
                </button>
                {visibleCalls.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearCalls();
                      showNotice('Call history cleared');
                    }}
                    className="px-3 py-1.5 rounded-full bg-rose-50 text-rose-600 text-xs font-bold cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="flex gap-1 bg-slate-100 p-1 rounded-full">
              {([
                { id: 'all', label: 'All' },
                { id: 'missed', label: `Missed${missedCallCount > 0 ? ` (${missedCallCount})` : ''}` },
                { id: 'incoming', label: 'Incoming' },
                { id: 'outgoing', label: 'Outgoing' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCallFilter(f.id)}
                  className={`flex-1 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                    callFilter === f.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {callHistoryError && (
              <div className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                {callHistoryError}
              </div>
            )}

            {visibleCalls.length === 0 ? (
              <div className="text-center py-10 space-y-2">
                <div className="w-12 h-12 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center mx-auto text-lg">
                  <i className="fa-solid fa-phone" />
                </div>
                <div className="text-sm font-bold text-slate-900">No calls recorded yet</div>
                <p className="text-xs text-slate-500">Tap any leader below to start a voice or video call.</p>
                {allRealPeople.slice(0, 4).length > 0 && onStartCall && (
                  <div className="pt-3 space-y-2 text-left max-w-sm mx-auto">
                    {allRealPeople.slice(0, 4).map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-3 py-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-9 h-9 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0"
                            style={{ backgroundColor: p.color || '#2563eb' }}
                          >
                            {p.initials}
                          </span>
                          <span className="text-sm font-bold text-slate-900 truncate">{p.fullName}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onStartCall(p, 'audio')}
                            aria-label={`Voice call ${p.fullName}`}
                            className="w-8 h-8 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center cursor-pointer"
                          >
                            <i className="fa-solid fa-phone text-xs" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onStartCall(p, 'video')}
                            aria-label={`Video call ${p.fullName}`}
                            className="w-8 h-8 rounded-full bg-teal-500 text-white flex items-center justify-center cursor-pointer"
                          >
                            <i className="fa-solid fa-video text-xs" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleCalls.map((c) => {
                  const isIncoming = c.calleeUid === currentMember.id;
                  const peerUid = isIncoming ? c.callerUid : c.calleeUid;
                  const peerName = isIncoming ? c.callerName : c.calleeName;
                  const matchedPeer = allRealPeople.find((p) => p.id === peerUid);
                  const fallbackInitials = peerName
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((w) => w[0]?.toUpperCase() || '')
                    .join('') || 'SC';
                  const peerInitials =
                    matchedPeer?.initials ||
                    (isIncoming ? c.callerInitials : fallbackInitials) ||
                    fallbackInitials;
                  const peerColor =
                    matchedPeer?.color || (isIncoming ? c.callerColor : '#2563eb') || '#2563eb';
                  const knownPeer: MemberProfile = matchedPeer || {
                    id: peerUid,
                    companyId: company.id,
                    fullName: peerName,
                    initials: peerInitials,
                    color: peerColor,
                    role: 'Member',
                    position: 'Member',
                    loginId: '',
                    createdAt: c.createdAt,
                  };
                  const isMissed = isIncoming && (c.status === 'missed' || c.status === 'declined');
                  return (
                    <div key={c.id} className="flex items-center justify-between gap-2.5 py-3">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          className="w-11 h-11 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0"
                          style={{ backgroundColor: peerColor }}
                        >
                          {peerInitials}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className={`text-[15px] font-bold truncate ${isMissed ? 'text-rose-600' : 'text-slate-900'}`}>
                            {peerName}
                          </div>
                          <div className="flex items-center gap-1.5 text-xs text-slate-500">
                            <i
                              className={`fa-solid ${isIncoming ? 'fa-arrow-down-left' : 'fa-arrow-up-right'} ${
                                isMissed ? 'text-rose-500' : 'text-teal-500'
                              }`}
                            />
                            <span className="capitalize">{c.status}</span>
                            <span>·</span>
                            <span>{formatCompactTime(c.createdAt)}</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onStartCall && (
                          <>
                            <button
                              type="button"
                              onClick={() => onStartCall(knownPeer, 'audio')}
                              aria-label={`Voice call ${peerName}`}
                              className="w-9 h-9 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center cursor-pointer"
                            >
                              <i className="fa-solid fa-phone text-sm" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onStartCall(knownPeer, 'video')}
                              aria-label={`Video call ${peerName}`}
                              className="w-9 h-9 rounded-full bg-teal-50 text-teal-600 flex items-center justify-center cursor-pointer"
                            >
                              <i className="fa-solid fa-video text-sm" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void onDeleteCall(c.id)}
                          aria-label={`Delete call with ${peerName}`}
                          className="w-8 h-8 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-trash text-xs" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Teal Floating New Chat / Group FAB matching reference screenshot */}
      <button
        type="button"
        onClick={() => {
          if (bottomTab === 'communities') {
            setNewGroupOpen(true);
          } else {
            setNewChatOpen(true);
          }
        }}
        aria-label={bottomTab === 'communities' ? 'Create new group' : 'Start new chat'}
        className="absolute right-4 bottom-[82px] z-30 w-14 h-14 rounded-2xl bg-gradient-to-br from-[#2dd4bf] to-[#10b981] text-white shadow-[0_12px_28px_rgba(16,185,129,0.42)] flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
      >
        <i className={`fa-solid ${bottomTab === 'communities' ? 'fa-users' : 'fa-comment-medical'} text-xl`} />
      </button>

      {/* Bottom 4-Tab Bar matching reference screenshot */}
      <nav
        aria-label="Messages navigation"
        className="relative z-30 grid grid-cols-4 bg-white border-t border-slate-200/80 min-h-[68px] shrink-0"
      >
        {([
          { id: 'chats', label: 'Chats', icon: 'fa-solid fa-comment-dots', dot: false },
          { id: 'updates', label: 'Updates', icon: 'fa-solid fa-circle-notch', dot: stories.length > 0 },
          { id: 'communities', label: 'Communities', icon: 'fa-solid fa-users', dot: false },
          { id: 'calls', label: 'Calls', icon: 'fa-solid fa-phone', dot: missedCallCount > 0 },
        ] as const).map((tab) => {
          const active = bottomTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setBottomTab(tab.id)}
              className={`relative min-w-0 px-0.5 flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                active ? 'text-teal-600' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 w-10 h-[3px] rounded-full bg-teal-500"
                />
              )}
              <span className="relative">
                <i className={`${tab.icon} text-[20px]`} />
                {tab.dot && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-1.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white"
                  />
                )}
              </span>
              <span className={`max-w-full truncate text-[10.5px] sm:text-[11.5px] leading-tight ${active ? 'font-bold' : 'font-medium'}`}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* NEW CHAT SHEET */}
      {newChatOpen && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px]">
          <div className="w-full max-w-[430px] max-h-[82dvh] bg-white rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 shrink-0">
              <h3 className="text-base font-extrabold text-slate-900">New Chat</h3>
              <button
                type="button"
                onClick={() => setNewChatOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-100 space-y-2 shrink-0">
              <form onSubmit={(e) => void handleLookup(e)} className="flex gap-2">
                <input
                  type="text"
                  value={lookupInput}
                  onChange={(e) => {
                    setLookupInput(e.target.value);
                    if (lookupNotFoundMsg) setLookupNotFoundMsg(null);
                  }}
                  placeholder="Find anyone by email or phone..."
                  className="flex-1 min-w-0 bg-slate-100 rounded-xl px-3 py-2 text-sm outline-none select-text"
                />
                <button
                  type="submit"
                  disabled={lookupBusy}
                  className="px-4 py-2 rounded-xl bg-teal-500 text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  {lookupBusy ? '...' : 'Find'}
                </button>
              </form>

              {lookupNotFoundMsg && (
                <div className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {lookupNotFoundMsg}
                </div>
              )}

              {/* Found Person Card with Prominent + Button to Add Straight to Message Tab */}
              {foundLookupPerson && (
                <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-emerald-50 border border-emerald-200 shadow-xs">
                  <span
                    className="w-11 h-11 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0"
                    style={{ backgroundColor: foundLookupPerson.color || '#10b981' }}
                  >
                    {foundLookupPerson.initials}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-extrabold text-slate-900 truncate">
                      {foundLookupPerson.fullName}
                    </div>
                    <div className="text-[11px] text-emerald-700 truncate">
                      {foundLookupPerson.loginId || foundLookupPerson.phone || 'Found — tap + to add to Chats'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAddPersonToList(foundLookupPerson)}
                    aria-label={`Add ${foundLookupPerson.fullName} to Message tab`}
                    title="Add to Message tab"
                    className="w-10 h-10 rounded-full bg-teal-500 hover:bg-teal-600 text-white shadow-md flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform"
                  >
                    <i className="fa-solid fa-plus text-base" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setNewChatOpen(false);
                  setNewGroupOpen(true);
                }}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-teal-50 text-teal-700 text-sm font-bold cursor-pointer text-left"
              >
                <span className="w-9 h-9 rounded-full bg-teal-500 text-white flex items-center justify-center">
                  <i className="fa-solid fa-user-group text-sm" />
                </span>
                <span>New group</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {allRealPeople.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No other members in your workspace yet. Search by email or phone above.
                </div>
              ) : (
                allRealPeople.map((p) => (
                  <div key={p.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50">
                    <button
                      type="button"
                      onClick={() => {
                        setNewChatOpen(false);
                        onOpenDm(p.id);
                      }}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <span
                        className="w-10 h-10 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: p.color || '#2563eb' }}
                      >
                        {p.initials}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 truncate">{p.fullName}</div>
                        <div className="text-xs text-slate-500 truncate">{p.position || p.role}</div>
                      </div>
                    </button>
                    {onStartCall && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setNewChatOpen(false);
                            onStartCall(p, 'audio');
                          }}
                          className="w-8 h-8 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-phone text-xs" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNewChatOpen(false);
                            onStartCall(p, 'video');
                          }}
                          className="w-8 h-8 rounded-full bg-teal-50 text-teal-600 flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-video text-xs" />
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* CREATE NEW GROUP MODAL */}
      {newGroupOpen && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px]">
          <form
            onSubmit={handleCreateGroupSubmit}
            className="w-full max-w-[430px] max-h-[85dvh] bg-white rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 shrink-0">
              <h3 className="text-base font-extrabold text-slate-900">New Group</h3>
              <button
                type="button"
                onClick={() => setNewGroupOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark" />
              </button>
            </div>
            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              <input
                type="text"
                required
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Group name"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-teal-500 select-text"
              />
              <input
                type="text"
                value={groupTopic}
                onChange={(e) => setGroupTopic(e.target.value)}
                placeholder="Topic or description (optional)"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-teal-500 select-text"
              />
              <div className="flex gap-2">
                {(['private', 'public'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setGroupVisibility(v)}
                    className={`flex-1 py-2 rounded-xl text-xs font-bold border capitalize cursor-pointer ${
                      groupVisibility === v
                        ? 'bg-teal-50 border-teal-500 text-teal-700'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    {v} group
                  </button>
                ))}
              </div>
              {allRealPeople.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-600">
                    Add members ({selectedGroupMemberIds.length})
                  </div>
                  <div className="max-h-44 overflow-y-auto space-y-1">
                    {allRealPeople.map((p) => {
                      const picked = selectedGroupMemberIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            setSelectedGroupMemberIds((prev) =>
                              picked ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                            )
                          }
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border text-left cursor-pointer ${
                            picked
                              ? 'bg-teal-50 border-teal-400'
                              : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-8 h-8 rounded-full text-white text-[11px] font-extrabold flex items-center justify-center shrink-0"
                              style={{ backgroundColor: p.color || '#2563eb' }}
                            >
                              {p.initials}
                            </span>
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {p.fullName}
                            </span>
                          </div>
                          <i
                            className={`fa-solid ${
                              picked ? 'fa-circle-check text-teal-600' : 'fa-circle text-slate-300'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="p-4 border-t border-slate-100 shrink-0">
              <button
                type="submit"
                disabled={!groupName.trim()}
                className="w-full py-3 rounded-xl bg-teal-500 hover:bg-teal-600 disabled:opacity-50 text-white text-sm font-extrabold cursor-pointer"
              >
                Create Group
              </button>
            </div>
          </form>
        </div>
      )}

      {/* LINKED DEVICES MODAL — 100% REAL CURRENT DEVICE INFO ONLY */}
      {linkedDevicesOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-4">
          <div className="w-full max-w-[380px] bg-white rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">Linked Devices</h3>
              <button
                type="button"
                onClick={() => setLinkedDevicesOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark" />
              </button>
            </div>
            <div className="flex items-center gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-3.5">
              <span className="w-11 h-11 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center text-lg shrink-0">
                <i className="fa-solid fa-laptop" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-slate-900 truncate">
                  {realDeviceInfo.label}
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {currentMember.fullName} · {realDeviceInfo.screenText}
                </div>
                <div className="flex items-center gap-1.5 mt-1 text-[11px] font-bold text-emerald-600">
                  <span className={`w-2 h-2 rounded-full ${realDeviceInfo.online ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                  {realDeviceInfo.online ? 'Active now (this device)' : 'Offline'}
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Sign in with the same Sage Connect account on another device to keep your chats, groups, and workspaces synced automatically.
            </p>
            <button
              type="button"
              onClick={() => setLinkedDevicesOpen(false)}
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-extrabold cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
