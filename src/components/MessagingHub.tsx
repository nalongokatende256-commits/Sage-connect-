import React, { useEffect, useMemo, useRef, useState } from 'react';
import { auth, buildDmThreadId } from '../firebase';
import {
  addMemberToGroupInFirestore,
  deleteCallSessionInFirestore,
  deleteDirectMessageInFirestore,
  deleteGroupPostInFirestore,
  ensureDirectThread,
  listDirectoryPeople,
  listMyDirectThreads,
  lookupUserByIdentifier,
  matchContactsInFirestore,
  postToGroupInFirestore,
  fileMessageReportInFirestore,
  sendPrivateDirectMessage,
  setDmTyping,
  subscribeCallHistory,
  subscribeDirectThread,
  subscribeGroupMembers,
  subscribeGroupPosts,
  updateDirectMessageFields,
  updateGroupPostInFirestore,
} from '../firestoreService';
import {
  ActiveModalType,
  CallMode,
  CallSession,
  CompanyInfo,
  ContactEntry,
  DirectMessage,
  GroupItem,
  GroupPost,
  isAdminOrOwnerRole,
  isModeratorOrAboveRole,
  MatchedContactResult,
  MemberPreferences,
  MemberProfile,
  MessageAttachment,
  PresenceStatus,
  StoryItem,
  UserOrgMembership,
} from '../types';
import {
  acquireMicrophoneOrCamera,
  buildSmsInviteHref,
  compressGalleryImage,
  parseVCardContacts,
  playUiChime,
} from '../storage';
import MessagesHomeView from './MessagesHomeView';
import DarkChatThreadView from './DarkChatThreadView';

interface MessagingHubProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  groups: GroupItem[];
  onRefresh: () => Promise<void>;
  prefs: MemberPreferences;
  onUpdatePrefs: (patch: Partial<MemberPreferences>) => void;
  initialTab?: 'dm' | 'group' | 'calls' | 'contacts';
  initialPeerId?: string | null;
  initialGroupId?: string | null;
  onOpenContacts: () => void;
  onStartCall?: (peer: MemberProfile, mode: CallMode) => void;
  savedContacts?: ContactEntry[];
  onSaveContact?: (contact: ContactEntry) => void;
  onDeleteContact?: (contactId: string) => void;
  isGuest?: boolean;
  onSwitchAccount?: () => void;
  stories?: StoryItem[];
  allOrgs?: UserOrgMembership[];
  unreadCount?: number;
  onBack?: () => void;
  onOpenModal?: (modal: ActiveModalType, peerId?: string | null) => void;
  onCreateGroup?: (group: GroupItem) => void;
  onAddStory?: (story: StoryItem) => void;
  onDeleteStory?: (storyId: string) => void;
  onLikeStory?: (storyId: string) => void;
  onMarkAllRead?: () => void;
  onSwitchOrg?: (orgId: string) => Promise<void>;
  getToken?: () => Promise<string | null>;
}

const PRESENCE_DOT: Record<PresenceStatus, string> = {
  online: 'bg-emerald-500',
  away: 'bg-amber-500',
  busy: 'bg-rose-500',
  offline: 'bg-slate-400',
};

const QUICK_EMOJIS = ['👍', '❤️', '😂', '🔥', '🎉', '👏', '🙏', '✅'];
const STICKERS = ['🚀 Let’s Ship!', '🏆 Top Work!', '💡 Great Idea', '☕ Quick Sync?', '🎯 On Target', '👏 Bravo!'];
const GIF_CARDS = [
  { label: 'High Five 🙌', url: '🙌 High Five!' },
  { label: 'Rocket Launch 🚀', url: '🚀 Launch Mode!' },
  { label: 'Deal Closed 🤝', url: '🤝 Deal Closed!' },
];

export default function MessagingHub({
  company,
  currentMember,
  members,
  groups,
  onRefresh,
  prefs,
  onUpdatePrefs,
  initialTab,
  initialPeerId,
  initialGroupId,
  onOpenContacts,
  onStartCall,
  savedContacts = [],
  onSaveContact,
  onDeleteContact,
  isGuest,
  onSwitchAccount,
  stories = [],
  allOrgs = [],
  unreadCount = 0,
  onBack,
  onOpenModal,
  onCreateGroup,
  onAddStory,
  onDeleteStory,
  onLikeStory,
  onMarkAllRead,
  onSwitchOrg,
  getToken,
}: MessagingHubProps) {
  const [viewMode, setViewMode] = useState<'home' | 'thread'>(() =>
    initialPeerId || initialGroupId ? 'thread' : 'home'
  );
  const [channelType, setChannelType] = useState<'dm' | 'group' | 'calls' | 'contacts'>(() =>
    initialPeerId ? 'dm' : initialGroupId ? 'group' : initialTab || 'dm'
  );
  const [selectedPeerId, setSelectedPeerId] = useState<string>(() => {
    if (initialPeerId && initialPeerId !== currentMember.id) return initialPeerId;
    return members.find((m) => m.id !== currentMember.id)?.id || '';
  });
  const [selectedGroupId, setSelectedGroupId] = useState<string>(
    () => initialGroupId || groups[0]?.id || ''
  );

  // Global cross-organization people discovery + recent threads
  const [globalPeople, setGlobalPeople] = useState<MemberProfile[]>([]);
  const [dmThreadsList, setDmThreadsList] = useState<
    { peer: MemberProfile; lastMessagePreview: string; updatedAt: string }[]
  >([]);
  const [lookupInput, setLookupInput] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);

  // Call History & Sage Contacts state
  const [callHistory, setCallHistory] = useState<CallSession[]>([]);
  const [callHistoryError, setCallHistoryError] = useState<string | null>(null);
  const [callFilter, setCallFilter] = useState<'all' | 'missed' | 'incoming' | 'outgoing'>('all');
  const [contactMatches, setContactMatches] = useState<MatchedContactResult[]>([]);
  const [matchingContactsBusy, setMatchingContactsBusy] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [callUsernameInput, setCallUsernameInput] = useState('');
  const [callUsernameBusy, setCallUsernameBusy] = useState(false);
  const [callUsernameResults, setCallUsernameResults] = useState<MemberProfile[]>([]);
  const [callUsernameMsg, setCallUsernameMsg] = useState<string | null>(null);
  const [showAddContactForm, setShowAddContactForm] = useState(false);
  const [newCtName, setNewCtName] = useState('');
  const [newCtPhone, setNewCtPhone] = useState('');
  const [newCtEmail, setNewCtEmail] = useState('');

  // Active 1-to-1 DM state + optimistic queue for instant display
  const [dmMessages, setDmMessages] = useState<DirectMessage[]>([]);
  const [pendingDms, setPendingDms] = useState<DirectMessage[]>([]);
  const [peerTyping, setPeerTyping] = useState(false);
  const [dmError, setDmError] = useState<string | null>(null);

  // Group chat live state
  const [liveGroupPosts, setLiveGroupPosts] = useState<GroupPost[]>([]);
  const [liveGroupMembers, setLiveGroupMembers] = useState<
    { uid: string; displayName: string; role: 'admin' | 'member' }[]
  >([]);
  const [showAddMembers, setShowAddMembers] = useState(false);

  // Composer state
  const [composerText, setComposerText] = useState('');
  const [replyTarget, setReplyTarget] = useState<{ id: string; preview: string; threadParentId?: string } | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<MessageAttachment | null>(null);
  const [editingMsg, setEditingMsg] = useState<{ id: string; text: string } | null>(null);
  const [forwardMsg, setForwardMsg] = useState<{ text: string; sender: string } | null>(null);
  const [showEmojiBar, setShowEmojiBar] = useState(false);
  const [showSavedDrawer, setShowSavedDrawer] = useState(false);
  const [threadFilterId, setThreadFilterId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sending, setSending] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  // Save phone number directly from 1-on-1 chat
  const [showSaveContactCard, setShowSaveContactCard] = useState(false);
  const [saveContactName, setSaveContactName] = useState('');
  const [saveContactPhone, setSaveContactPhone] = useState('');
  const [saveContactEmail, setSaveContactEmail] = useState('');

  // Voice note recorder & live microphone permission state
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [micPermission, setMicPermission] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('prompt');
  const [micRequesting, setMicRequesting] = useState(false);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recStartRef = useRef<number>(0);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    let permStatus: PermissionStatus | null = null;
    const syncPerm = () => {
      if (active && permStatus) {
        setMicPermission(permStatus.state);
      }
    };
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          if (!active) return;
          permStatus = status;
          setMicPermission(status.state);
          status.addEventListener?.('change', syncPerm);
        })
        .catch(() => {
          if (active) setMicPermission('unknown');
        });
    } else {
      setMicPermission('unknown');
    }
    return () => {
      active = false;
      permStatus?.removeEventListener?.('change', syncPerm);
    };
  }, []);

  // Sync incoming deep-link props
  useEffect(() => {
    if (initialPeerId && initialPeerId !== currentMember.id) {
      setChannelType('dm');
      setSelectedPeerId(initialPeerId);
      setViewMode('thread');
    } else if (initialGroupId) {
      setChannelType('group');
      setSelectedGroupId(initialGroupId);
      setViewMode('thread');
    } else if (initialTab) {
      setChannelType(initialTab);
      setViewMode('home');
    }
  }, [initialTab, initialPeerId, initialGroupId, currentMember.id]);

  // Load cross-org people directory and recent DM threads
  useEffect(() => {
    if (isGuest) return;
    let mounted = true;
    void Promise.all([
      listDirectoryPeople(currentMember.id).catch(() => []),
      listMyDirectThreads(currentMember.id).catch(() => []),
    ]).then(([people, threads]) => {
      if (!mounted) return;
      setGlobalPeople(people);
      setDmThreadsList(threads);
    });
    return () => {
      mounted = false;
    };
  }, [currentMember.id, isGuest]);

  // Live Call History subscription
  useEffect(() => {
    if (isGuest) {
      setCallHistory([]);
      return;
    }
    setCallHistoryError(null);
    return subscribeCallHistory(
      currentMember.id,
      setCallHistory,
      setCallHistoryError
    );
  }, [currentMember.id, isGuest]);

  // Auto-match saved contacts against Sage Connect directory
  useEffect(() => {
    if (isGuest || savedContacts.length === 0) {
      setContactMatches([]);
      return;
    }
    let active = true;
    setMatchingContactsBusy(true);
    void matchContactsInFirestore(savedContacts)
      .then((res) => {
        if (active) setContactMatches(res);
      })
      .finally(() => {
        if (active) setMatchingContactsBusy(false);
      });
    return () => {
      active = false;
    };
  }, [isGuest, savedContacts]);

  const knownPeople = useMemo(() => {
    const map = new Map<string, MemberProfile>();
    for (const m of members) {
      if (m.id !== currentMember.id) map.set(m.id, m);
    }
    for (const t of dmThreadsList) {
      if (t.peer.id !== currentMember.id && !map.has(t.peer.id)) map.set(t.peer.id, t.peer);
    }
    for (const p of globalPeople) {
      if (p.id !== currentMember.id && !map.has(p.id)) map.set(p.id, p);
    }
    return Array.from(map.values());
  }, [members, dmThreadsList, globalPeople, currentMember.id]);

  const selectedPeer = useMemo(
    () => knownPeople.find((p) => p.id === selectedPeerId) || null,
    [knownPeople, selectedPeerId]
  );

  const savedPeerContact = useMemo(() => {
    if (!selectedPeer) return null;
    const byId = savedContacts.find((c) => c.id === `ct_${selectedPeer.id}`);
    if (byId) return byId;
    const peerLogin = (selectedPeer.loginId || '').toLowerCase();
    return (
      savedContacts.find(
        (c) =>
          (peerLogin && c.email?.toLowerCase() === peerLogin) ||
          c.name.toLowerCase() === selectedPeer.fullName.toLowerCase()
      ) || null
    );
  }, [savedContacts, selectedPeer]);

  useEffect(() => {
    setShowSaveContactCard(false);
    if (!selectedPeer) return;
    setSaveContactName(savedPeerContact?.name || selectedPeer.fullName);
    setSaveContactPhone(savedPeerContact?.phone || selectedPeer.phone || '');
    setSaveContactEmail(
      savedPeerContact?.email ||
        (selectedPeer.loginId && selectedPeer.loginId.includes('@') ? selectedPeer.loginId : '')
    );
  }, [selectedPeer?.id]);

  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || groups[0] || null,
    [groups, selectedGroupId]
  );

  const threadId = useMemo(() => {
    if (channelType === 'dm' && selectedPeer) {
      return buildDmThreadId(currentMember.id, selectedPeer.id);
    }
    return selectedGroup?.id || '';
  }, [channelType, selectedPeer, currentMember.id, selectedGroup?.id]);

  const isMuted = Boolean(threadId && prefs.mutedThreadIds?.includes(threadId));
  const isPeerBlocked = Boolean(
    channelType === 'dm' && selectedPeer && prefs.blockedMemberIds?.includes(selectedPeer.id)
  );

  // Subscribe to active 1-to-1 private thread
  useEffect(() => {
    if (isGuest || channelType !== 'dm' || !selectedPeer) {
      setDmMessages([]);
      setPendingDms([]);
      setPeerTyping(false);
      return;
    }
    setDmError(null);
    const unsub = subscribeDirectThread(
      currentMember.id,
      selectedPeer.id,
      (msgs) => {
        setDmMessages(msgs);
        // Remove any optimistic messages once real messages arrive matching text/recent timestamp
        setPendingDms((prev) =>
          prev.filter(
            (p) =>
              !msgs.some(
                (m) =>
                  m.fromMemberId === currentMember.id &&
                  m.text === p.text &&
                  Math.abs(new Date(m.createdAt).getTime() - new Date(p.createdAt).getTime()) < 20_000
              )
          )
        );
        const unread = msgs.filter(
          (m) => m.toMemberId === currentMember.id && !m.readBy?.includes(currentMember.id)
        );
        unread.slice(0, 8).forEach((m) => {
          void updateDirectMessageFields(currentMember.id, selectedPeer.id, m.id, {
            readBy: [...(m.readBy || []), currentMember.id],
          }).catch(() => undefined);
        });
      },
      setPeerTyping,
      setDmError
    );
    return unsub;
  }, [isGuest, channelType, selectedPeer, currentMember.id]);

  // Subscribe to active group posts & members only when permitted
  useEffect(() => {
    if (isGuest || channelType !== 'group' || !selectedGroup) {
      setLiveGroupPosts([]);
      setLiveGroupMembers([]);
      return;
    }
    const canReadGroup =
      selectedGroup.visibility !== 'private' ||
      isAdminOrOwnerRole(currentMember.role) ||
      (selectedGroup.memberIds || []).includes(currentMember.id);
    if (!canReadGroup) {
      setLiveGroupPosts([]);
      setLiveGroupMembers([]);
      return;
    }
    const unsubPosts = subscribeGroupPosts(
      company.id,
      selectedGroup.id,
      setLiveGroupPosts,
      (msg) => setDmError(msg)
    );
    const unsubMembers = subscribeGroupMembers(
      company.id,
      selectedGroup.id,
      (res) => {
        setLiveGroupMembers(res.memberList);
      },
      (msg) => setDmError(msg)
    );
    return () => {
      unsubPosts();
      unsubMembers();
    };
  }, [isGuest, channelType, company.id, selectedGroup, currentMember.id, currentMember.role]);

  // Combine confirmed DMs + instant optimistic DMs
  const combinedDmMessages = useMemo(() => {
    if (pendingDms.length === 0) return dmMessages;
    return [...dmMessages, ...pendingDms];
  }, [dmMessages, pendingDms]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [combinedDmMessages.length, liveGroupPosts.length, channelType]);

  const searchUsersByUsername = async (rawQuery: string): Promise<MemberProfile[]> => {
    const clean = rawQuery.trim().replace(/^@+/, '').toLowerCase();
    if (!clean) return [];
    const results: MemberProfile[] = [];
    const seen = new Set<string>();
    for (const p of knownPeople) {
      if (p.id === currentMember.id) continue;
      if (
        (p.username && p.username.toLowerCase().includes(clean)) ||
        p.fullName.toLowerCase().includes(clean) ||
        p.loginId.toLowerCase() === clean
      ) {
        seen.add(p.id);
        results.push(p);
      }
    }
    try {
      const token = getToken ? await getToken().catch(() => null) : null;
      const resp = await fetch(`/api/usernames/search?q=${encodeURIComponent(clean)}`, {
        method: 'GET',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          users?: { userId: string; username: string; displayName: string; initials: string; color: string }[];
        };
        for (const u of data.users || []) {
          if (u.userId === currentMember.id || seen.has(u.userId)) continue;
          seen.add(u.userId);
          results.push({
            id: u.userId,
            companyId: '',
            fullName: u.displayName,
            username: u.username,
            loginId: `@${u.username}`,
            role: 'Member',
            position: 'Sage Connect User',
            initials: u.initials || u.displayName.slice(0, 2).toUpperCase(),
            color: u.color || '#2563eb',
            createdAt: new Date().toISOString(),
          });
        }
      }
    } catch {
      // Fall back to local + Firestore lookup
    }
    return results;
  };

  const handleSearchCallUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = callUsernameInput.trim();
    if (!q) return;
    setCallUsernameBusy(true);
    setCallUsernameMsg(null);
    try {
      const found = await searchUsersByUsername(q);
      if (found.length > 0) {
        setCallUsernameResults(found);
        setGlobalPeople((prev) => {
          const ids = new Set(prev.map((x) => x.id));
          return [...found.filter((x) => !ids.has(x.id)), ...prev];
        });
      } else {
        const fsUser = await lookupUserByIdentifier(q.replace(/^@+/, ''));
        if (fsUser && fsUser.id !== currentMember.id) {
          setCallUsernameResults([fsUser]);
          setGlobalPeople((prev) => (prev.some((x) => x.id === fsUser.id) ? prev : [fsUser, ...prev]));
        } else {
          setCallUsernameResults([]);
          setCallUsernameMsg(`No user found matching "@${q.replace(/^@+/, '')}". Check the exact username and try again.`);
        }
      }
    } finally {
      setCallUsernameBusy(false);
    }
  };

  const handleFindPerson = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = lookupInput.trim();
    if (!q || isGuest) return;
    setLookupBusy(true);
    setDmError(null);
    try {
      const matches = await searchUsersByUsername(q);
      if (matches.length > 0) {
        const picked = matches[0];
        setGlobalPeople((prev) => (prev.some((x) => x.id === picked.id) ? prev : [picked, ...prev]));
        setChannelType('dm');
        setSelectedPeerId(picked.id);
        setLookupInput('');
        setStatusFeedback(`Opened private chat with ${picked.fullName}${picked.username ? ` (@${picked.username})` : ''}.`);
        return;
      }
      const found = await lookupUserByIdentifier(q.replace(/^@+/, ''));
      if (found && found.id !== currentMember.id) {
        setGlobalPeople((prev) => (prev.some((x) => x.id === found.id) ? prev : [found, ...prev]));
        setChannelType('dm');
        setSelectedPeerId(found.id);
        setLookupInput('');
        setStatusFeedback(`Found ${found.fullName}! You can message or call now.`);
      } else {
        setDmError('No user matched that @username, email, or phone number yet.');
      }
    } finally {
      setLookupBusy(false);
    }
  };

  const handleAddPersonToChats = (person: MemberProfile) => {
    if (!person || person.id === currentMember.id) return;
    setGlobalPeople((prev) => (prev.some((x) => x.id === person.id) ? prev : [person, ...prev]));
    const nowIso = new Date().toISOString();
    setDmThreadsList((prev) => {
      const existing = prev.find((t) => t.peer.id === person.id);
      if (existing) {
        return [
          { ...existing, updatedAt: nowIso },
          ...prev.filter((t) => t.peer.id !== person.id),
        ];
      }
      return [
        {
          peer: person,
          lastMessagePreview: 'Tap to start chatting',
          updatedAt: nowIso,
        },
        ...prev,
      ];
    });
    setSelectedPeerId(person.id);
    if (onSaveContact && (person.phone || person.loginId)) {
      const isEmail = (person.loginId || '').includes('@');
      onSaveContact({
        id: `ct-${person.id}`,
        name: person.fullName,
        phone: person.phone || (!isEmail ? person.loginId : ''),
        email: isEmail ? person.loginId : undefined,
        matchedUid: person.id,
      });
    }
    if (!isGuest && auth.currentUser) {
      void ensureDirectThread(currentMember.id, person.id, 'Tap to start chatting').catch(
        () => undefined
      );
    }
    setStatusFeedback(`Added ${person.fullName} to Chats — tap their name anytime to chat.`);
    setViewMode('home');
  };

  const handlePickFileOrPhoto = async (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'video' | 'document' | 'audio'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (kind === 'image') {
        const compressed = await compressGalleryImage(file, 900, 0.78);
        setPendingAttachment({
          kind: 'image',
          name: file.name || 'gallery_photo.jpg',
          mimeType: 'image/jpeg',
          url: compressed,
        });
        setStatusFeedback('Gallery photo attached!');
      } else {
        if (file.size > 650_000) {
          setDmError('For fast chat delivery, keep direct chat audio/videos/documents under 650 KB (use Collections for large phone files).');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setPendingAttachment({
              kind,
              name: file.name,
              mimeType: file.type || 'application/octet-stream',
              url: reader.result,
            });
            setStatusFeedback(`Attached ${file.name}`);
          }
        };
        reader.readAsDataURL(file);
      }
    } catch {
      setDmError('Unable to load file from device.');
    }
  };

  const requestMicrophoneAccess = async (): Promise<boolean> => {
    setMicRequesting(true);
    setDmError(null);
    try {
      const res = await acquireMicrophoneOrCamera({ needVideo: false });
      if (res.stream) {
        res.stream.getTracks().forEach((t) => t.stop());
        setMicPermission('granted');
        setStatusFeedback('Microphone permission granted! Voice notes & calls are ready.');
        playUiChime(prefs.soundEnabled, 840);
        return true;
      }
      if (res.isBlocked) setMicPermission('denied');
      setDmError(res.errorMsg || 'Unable to access microphone.');
      return false;
    } finally {
      setMicRequesting(false);
    }
  };

  const toggleVoiceRecording = async () => {
    if (recordingAudio) {
      mediaRecRef.current?.stop();
      setRecordingAudio(false);
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setDmError('Voice recording is not supported in this browser.');
      return;
    }
    setDmError(null);
    try {
      const res = await acquireMicrophoneOrCamera({ needVideo: false });
      if (!res.stream) {
        if (res.isBlocked) setMicPermission('denied');
        setDmError(res.errorMsg || 'Microphone permission is required to record voice notes.');
        return;
      }
      const stream = res.stream;
      setMicPermission('granted');
      const rec = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recStartRef.current = Date.now();
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const durSec = Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000));
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setPendingAttachment({
              kind: 'audio',
              name: `Voice Note (${durSec}s)`,
              mimeType: blob.type || 'audio/webm',
              url: reader.result,
              durationSec: durSec,
            });
            setStatusFeedback(`Voice note ready (${durSec}s). Press Send!`);
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecRef.current = rec;
      rec.start();
      setRecordingAudio(true);
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setMicPermission('denied');
      }
      setDmError('Microphone permission needed. Press "Allow Microphone" below to enable it.');
    }
  };

  const handleSend = async () => {
    if (isGuest) {
      setDmError('Sign in to send 1-on-1 cloud messages or post in company groups.');
      return;
    }
    const cleanText = composerText.trim();
    if (!cleanText && !pendingAttachment) return;
    setDmError(null);

    // Edit existing message flow
    if (editingMsg) {
      setSending(true);
      try {
        if (channelType === 'dm' && selectedPeer) {
          await updateDirectMessageFields(currentMember.id, selectedPeer.id, editingMsg.id, {
            text: cleanText,
            editedAt: new Date().toISOString(),
          });
        } else if (channelType === 'group' && selectedGroup) {
          await updateGroupPostInFirestore(company.id, selectedGroup.id, editingMsg.id, {
            text: cleanText,
            editedAt: new Date().toISOString(),
          });
        }
        setEditingMsg(null);
        setComposerText('');
      } catch (err: unknown) {
        setDmError(err instanceof Error ? err.message : 'Unable to edit message.');
      } finally {
        setSending(false);
      }
      return;
    }

    if (channelType === 'dm') {
      if (!selectedPeer) {
        setDmError('Choose a person to message.');
        return;
      }
      if (isPeerBlocked) {
        setDmError('Unblock this user first before sending messages.');
        return;
      }

      // Instant Optimistic UI insertion (<5ms perceived latency!)
      const optimisticId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const optimisticMsg: DirectMessage = {
        id: optimisticId,
        companyId: company.id,
        threadId,
        fromMemberId: currentMember.id,
        toMemberId: selectedPeer.id,
        fromName: currentMember.fullName,
        text: cleanText,
        attachment: pendingAttachment || undefined,
        replyToId: replyTarget?.id,
        replyPreview: replyTarget?.preview,
        threadParentId: replyTarget?.threadParentId || replyTarget?.id,
        reactions: {},
        readBy: [currentMember.id],
        deliveredTo: [],
        createdAt: new Date().toISOString(),
      };

      const attachSnapshot = pendingAttachment || undefined;
      const replySnapshot = replyTarget;
      setPendingDms((prev) => [...prev, optimisticMsg]);
      setComposerText('');
      setPendingAttachment(null);
      setReplyTarget(null);
      playUiChime(prefs.soundEnabled, 820);
      void setDmTyping(currentMember.id, selectedPeer.id, false);

      try {
        await sendPrivateDirectMessage(currentMember.id, currentMember.fullName, selectedPeer.id, {
          text: cleanText,
          attachment: attachSnapshot,
          replyToId: replySnapshot?.id,
          replyPreview: replySnapshot?.preview,
          threadParentId: replySnapshot?.threadParentId || replySnapshot?.id,
        });
      } catch (err: unknown) {
        setPendingDms((prev) => prev.filter((m) => m.id !== optimisticId));
        setDmError(err instanceof Error ? err.message : 'Unable to deliver message.');
      }
    } else if (channelType === 'group' && selectedGroup && auth.currentUser) {
      if (selectedGroup.canPost === 'admins_only' && !selectedGroup.adminIds?.includes(currentMember.id) && !isAdminOrOwnerRole(currentMember.role)) {
        setDmError('Only group admins can post in this channel.');
        return;
      }
      setSending(true);
      try {
        await postToGroupInFirestore(auth.currentUser, company.id, selectedGroup.id, currentMember.fullName, {
          text: cleanText,
          attachment: pendingAttachment || undefined,
          replyToId: replyTarget?.id,
          replyPreview: replyTarget?.preview,
          threadParentId: replyTarget?.threadParentId || replyTarget?.id,
        });
        setComposerText('');
        setPendingAttachment(null);
        setReplyTarget(null);
        playUiChime(prefs.soundEnabled, 820);
      } catch (err: unknown) {
        setDmError(err instanceof Error ? err.message : 'Unable to post to group.');
      } finally {
        setSending(false);
      }
    }
  };

  const handleQuickStickerOrGif = async (text: string) => {
    if (isGuest) return;
    if (channelType === 'dm' && selectedPeer && !isPeerBlocked) {
      playUiChime(prefs.soundEnabled, 860);
      await sendPrivateDirectMessage(currentMember.id, currentMember.fullName, selectedPeer.id, {
        text: '',
        sticker: text,
      }).catch((e) => setDmError(e instanceof Error ? e.message : 'Failed to send sticker.'));
    } else if (channelType === 'group' && selectedGroup && auth.currentUser) {
      playUiChime(prefs.soundEnabled, 860);
      await postToGroupInFirestore(auth.currentUser, company.id, selectedGroup.id, currentMember.fullName, {
        text: '',
        sticker: text,
      }).catch((e) => setDmError(e instanceof Error ? e.message : 'Failed to post sticker.'));
    }
    setShowEmojiBar(false);
  };

  const handleToggleReaction = async (msgId: string, emoji: string, currentReactions: Record<string, string[]> = {}) => {
    const existingList = currentReactions[emoji] || [];
    const hasReacted = existingList.includes(currentMember.id);
    const nextList = hasReacted
      ? existingList.filter((u) => u !== currentMember.id)
      : [...existingList, currentMember.id];
    const nextReactions = { ...currentReactions, [emoji]: nextList };
    if (channelType === 'dm' && selectedPeer) {
      await updateDirectMessageFields(currentMember.id, selectedPeer.id, msgId, { reactions: nextReactions });
    } else if (channelType === 'group' && selectedGroup) {
      await updateGroupPostInFirestore(company.id, selectedGroup.id, msgId, { reactions: nextReactions });
    }
  };

  const hideMessageLocally = (msgId: string) => {
    const prev = prefs.hiddenMessageIds || [];
    if (prev.includes(msgId)) return;
    onUpdatePrefs({ hiddenMessageIds: [...prev, msgId].slice(-400) });
  };

  const handleDeleteMessage = async (msgId: string, isMine: boolean) => {
    setDmError(null);
    if (channelType === 'dm' && selectedPeer) {
      if (isMine && !msgId.startsWith('opt_')) {
        try {
          await deleteDirectMessageInFirestore(currentMember.id, selectedPeer.id, msgId);
          hideMessageLocally(msgId);
          setStatusFeedback('Message deleted.');
        } catch {
          // Always allow user to clear it from their own history without getting blocked
          await updateDirectMessageFields(currentMember.id, selectedPeer.id, msgId, {
            deleted: true,
            text: 'Message removed',
          }).catch(() => undefined);
          hideMessageLocally(msgId);
          setStatusFeedback('Message removed from your history.');
        }
      } else {
        hideMessageLocally(msgId);
        setStatusFeedback('Message deleted from your history.');
      }
    } else if (channelType === 'group' && selectedGroup) {
      const canModGroup =
        isMine ||
        selectedGroup.adminIds?.includes(currentMember.id) ||
        isModeratorOrAboveRole(currentMember.role);
      if (canModGroup) {
        try {
          await deleteGroupPostInFirestore(company.id, selectedGroup.id, msgId);
          hideMessageLocally(msgId);
          setStatusFeedback('Group post deleted.');
        } catch {
          hideMessageLocally(msgId);
          setStatusFeedback('Post removed from your history.');
        }
      } else {
        hideMessageLocally(msgId);
        setStatusFeedback('Post removed from your history.');
      }
    }
  };

  const handleClearCurrentChatHistory = () => {
    if (!threadId) return;
    const prevMap = prefs.clearedThreadsBefore || {};
    onUpdatePrefs({
      clearedThreadsBefore: {
        ...prevMap,
        [threadId]: new Date().toISOString(),
      },
    });
    setStatusFeedback(
      channelType === 'dm' ? 'Chat history cleared for you.' : 'Group history cleared from your view.'
    );
  };

  const handleDeleteCallEntry = async (callId: string) => {
    const prev = prefs.hiddenCallIds || [];
    if (!prev.includes(callId)) {
      onUpdatePrefs({ hiddenCallIds: [...prev, callId].slice(-400) });
    }
    setCallHistory((list) => list.filter((c) => c.id !== callId));
    await deleteCallSessionInFirestore(callId).catch(() => undefined);
    setStatusFeedback('Call deleted from history.');
  };

  const handleTogglePin = async (msgId: string, currentlyPinned: boolean) => {
    try {
      if (channelType === 'dm' && selectedPeer) {
        await updateDirectMessageFields(currentMember.id, selectedPeer.id, msgId, {
          pinned: !currentlyPinned,
        });
      } else if (channelType === 'group' && selectedGroup) {
        await updateGroupPostInFirestore(company.id, selectedGroup.id, msgId, {
          pinned: !currentlyPinned,
        });
      }
    } catch (err: unknown) {
      setDmError(err instanceof Error ? err.message : 'Only admins can pin group posts.');
    }
  };

  const handleSaveMessage = (sender: string, text: string, id: string) => {
    const saved = prefs.savedMessages || [];
    if (saved.some((s) => s.id === id)) return;
    onUpdatePrefs({
      savedMessages: [{ id, sender, text, savedAt: new Date().toLocaleDateString() }, ...saved].slice(0, 60),
    });
    setStatusFeedback('Saved message to bookmarks!');
  };

  const handleReportMessage = async (msgId: string, excerpt: string, reportedUid: string) => {
    if (!auth.currentUser) return;
    await fileMessageReportInFirestore(auth.currentUser, company.id, {
      contextType: channelType === 'group' ? 'group' : 'dm',
      contextId: threadId,
      messageId: msgId,
      excerpt,
      reportedMemberId: reportedUid,
      reporterName: currentMember.fullName,
      reason: 'Reported by team member',
    }).catch(() => undefined);
    setStatusFeedback('Message reported to moderators.');
  };

  // Displayed message stream
  const displayedDms = useMemo(() => {
    const hiddenSet = new Set(prefs.hiddenMessageIds || []);
    const clearIso = threadId ? prefs.clearedThreadsBefore?.[threadId] : undefined;
    const clearMs = clearIso ? new Date(clearIso).getTime() : 0;
    return combinedDmMessages.filter((m) => {
      if (hiddenSet.has(m.id)) return false;
      if (clearMs && !Number.isNaN(clearMs)) {
        const ts = new Date(m.createdAt).getTime();
        if (!Number.isNaN(ts) && ts <= clearMs) return false;
      }
      if (threadFilterId && m.id !== threadFilterId && m.threadParentId !== threadFilterId) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return m.text.toLowerCase().includes(q) || (m.sticker || '').toLowerCase().includes(q);
      }
      return true;
    });
  }, [combinedDmMessages, prefs.hiddenMessageIds, prefs.clearedThreadsBefore, threadId, threadFilterId, searchQuery]);

  const displayedGroupPosts = useMemo(() => {
    const hiddenSet = new Set(prefs.hiddenMessageIds || []);
    const clearIso = selectedGroup?.id ? prefs.clearedThreadsBefore?.[selectedGroup.id] : undefined;
    const clearMs = clearIso ? new Date(clearIso).getTime() : 0;
    const base = liveGroupPosts.length > 0 ? liveGroupPosts : selectedGroup?.posts || [];
    return base.filter((p) => {
      if (hiddenSet.has(p.id)) return false;
      if (clearMs && !Number.isNaN(clearMs)) {
        const ts = new Date(p.time).getTime();
        if (!Number.isNaN(ts) && ts <= clearMs) return false;
      }
      if (threadFilterId && p.id !== threadFilterId && p.threadParentId !== threadFilterId) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return p.text.toLowerCase().includes(q) || p.author.toLowerCase().includes(q);
      }
      return true;
    });
  }, [liveGroupPosts, selectedGroup?.posts, selectedGroup?.id, prefs.hiddenMessageIds, prefs.clearedThreadsBefore, threadFilterId, searchQuery]);

  const visibleCalls = useMemo(() => {
    const hiddenSet = new Set(prefs.hiddenCallIds || []);
    const cutoff = prefs.clearedCallsBefore ? new Date(prefs.clearedCallsBefore).getTime() : 0;
    return callHistory.filter((c) => {
      if (hiddenSet.has(c.id)) return false;
      if (cutoff && !Number.isNaN(cutoff)) {
        const ts = new Date(c.createdAt).getTime();
        if (!Number.isNaN(ts) && ts <= cutoff) return false;
      }
      const isIncoming = c.calleeUid === currentMember.id;
      const isMissed =
        c.status === 'missed' ||
        (c.status === 'ended' && !c.wasAnswered && isIncoming);
      if (callFilter === 'missed') return isMissed;
      if (callFilter === 'incoming') return isIncoming;
      if (callFilter === 'outgoing') return c.callerUid === currentMember.id;
      return true;
    });
  }, [callHistory, prefs.clearedCallsBefore, prefs.hiddenCallIds, currentMember.id, callFilter]);

  const missedCallCount = useMemo(() => {
    const hiddenSet = new Set(prefs.hiddenCallIds || []);
    const cutoff = prefs.clearedCallsBefore ? new Date(prefs.clearedCallsBefore).getTime() : 0;
    return callHistory.filter((c) => {
      if (hiddenSet.has(c.id)) return false;
      if (cutoff && !Number.isNaN(cutoff)) {
        const ts = new Date(c.createdAt).getTime();
        if (!Number.isNaN(ts) && ts <= cutoff) return false;
      }
      const isIncoming = c.calleeUid === currentMember.id;
      return isIncoming && (c.status === 'missed' || (c.status === 'ended' && !c.wasAnswered));
    }).length;
  }, [callHistory, prefs.clearedCallsBefore, prefs.hiddenCallIds, currentMember.id]);

  const pinnedMessages = useMemo(() => {
    if (channelType === 'dm') return combinedDmMessages.filter((m) => m.pinned && !m.deleted);
    if (channelType === 'group') {
      return (liveGroupPosts.length > 0 ? liveGroupPosts : selectedGroup?.posts || []).filter((p) => p.pinned && !p.deleted);
    }
    return [];
  }, [channelType, combinedDmMessages, liveGroupPosts, selectedGroup?.posts]);

  if (isGuest) {
    return (
      <div className="flex flex-col h-full bg-[#f8fbff] p-4">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Home"
            className="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-700 mb-3 cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-arrow-left" />
          </button>
        )}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 text-center space-y-3 my-auto">
          <div className="w-12 h-12 rounded-full bg-teal-50 text-teal-600 flex items-center justify-center mx-auto text-xl">
            <i className="fa-solid fa-comments" />
          </div>
          <div className="text-sm font-extrabold text-slate-900">Sign In to Unlock Cloud Messaging &amp; Video Calls</div>
          <p className="text-xs text-slate-600 leading-relaxed">
            You are currently browsing in Guest Mode. Sign in with Google or email to send private 1-to-1 messages, create team groups, and start live video calls.
          </p>
          {onSwitchAccount && (
            <button
              type="button"
              onClick={onSwitchAccount}
              className="bg-teal-500 text-white text-xs font-extrabold px-5 py-2.5 rounded-xl cursor-pointer"
            >
              Sign In / Switch Account
            </button>
          )}
        </div>
      </div>
    );
  }

  if (viewMode === 'home') {
    return (
      <MessagesHomeView
        company={company}
        currentMember={currentMember}
        members={members}
        globalPeople={globalPeople}
        groups={groups}
        stories={stories}
        allOrgs={allOrgs}
        dmThreadsList={dmThreadsList}
        callHistory={callHistory}
        callHistoryError={callHistoryError}
        prefs={prefs}
        unreadCount={unreadCount}
        initialBottomTab={
          initialTab === 'calls'
            ? 'calls'
            : initialTab === 'group'
            ? 'communities'
            : 'chats'
        }
        onBack={() => onBack?.()}
        onOpenModal={(modal, peerId) => onOpenModal?.(modal, peerId)}
        onOpenDm={(peerId) => {
          setSelectedPeerId(peerId);
          setChannelType('dm');
          setThreadFilterId(null);
          setViewMode('thread');
        }}
        onOpenGroup={(groupId) => {
          setSelectedGroupId(groupId);
          setChannelType('group');
          setThreadFilterId(null);
          setViewMode('thread');
        }}
        onStartCall={onStartCall}
        onDeleteCall={handleDeleteCallEntry}
        onClearCalls={() => {
          onUpdatePrefs({
            clearedCallsBefore: new Date().toISOString(),
            hiddenCallIds: [],
          });
        }}
        onLookupPerson={async (identifier) => {
          const found = await lookupUserByIdentifier(identifier);
          if (found && found.id !== currentMember.id) {
            setGlobalPeople((prev) =>
              prev.some((x) => x.id === found.id) ? prev : [found, ...prev]
            );
          }
          return found;
        }}
        onAddPersonToChats={handleAddPersonToChats}
        onCreateGroup={onCreateGroup}
        onAddStory={onAddStory}
        onDeleteStory={onDeleteStory}
        onLikeStory={onLikeStory}
        onMarkAllRead={onMarkAllRead}
        onSwitchOrg={onSwitchOrg}
        onOpenContacts={() => {
          setChannelType('contacts');
          setViewMode('thread');
        }}
      />
    );
  }

  if (viewMode === 'thread' && (channelType === 'dm' || channelType === 'group')) {
    return (
      <div className="relative flex flex-col flex-1 min-h-0 h-full w-full overflow-hidden bg-[#0b141a]">
        <DarkChatThreadView
          channelType={channelType}
          selectedPeer={selectedPeer}
          selectedGroup={selectedGroup}
          groupMemberCount={liveGroupMembers.length || selectedGroup?.memberIds.length || 0}
          currentMember={currentMember}
          peerTyping={peerTyping}
          isMuted={isMuted}
          isPeerBlocked={isPeerBlocked}
          savedPeerPhone={savedPeerContact?.phone}
          dmMessages={displayedDms}
          groupPosts={displayedGroupPosts}
          prefs={prefs}
          searchQuery={searchQuery}
          onChangeSearch={setSearchQuery}
          composerText={composerText}
          onChangeComposerText={(val) => {
            setComposerText(val);
            if (channelType === 'dm' && selectedPeer) {
              void setDmTyping(currentMember.id, selectedPeer.id, val.length > 0);
              if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
              typingTimeoutRef.current = window.setTimeout(() => {
                void setDmTyping(currentMember.id, selectedPeer.id, false);
              }, 2500);
            }
          }}
          replyTarget={replyTarget}
          onClearReply={() => setReplyTarget(null)}
          onSetReply={(target) => setReplyTarget(target)}
          pendingAttachment={pendingAttachment}
          onClearAttachment={() => setPendingAttachment(null)}
          editingMsg={editingMsg}
          onStartEdit={(msg) => {
            setEditingMsg(msg);
            setComposerText(msg.text);
          }}
          onCancelEdit={() => {
            setEditingMsg(null);
            setComposerText('');
          }}
          sending={sending}
          recordingAudio={recordingAudio}
          micPermission={micPermission}
          micRequesting={micRequesting}
          dmError={dmError}
          statusFeedback={statusFeedback}
          onClearFeedback={() => setStatusFeedback(null)}
          onBack={() => setViewMode('home')}
          onStartCall={onStartCall}
          onSend={() => void handleSend()}
          onToggleVoiceRecording={() => void toggleVoiceRecording()}
          onRequestMic={() => void requestMicrophoneAccess()}
          onPickFile={(e, k) => void handlePickFileOrPhoto(e, k)}
          onToggleReaction={(id, emoji, reactions) => void handleToggleReaction(id, emoji, reactions)}
          onDeleteMessage={(id, mine) => void handleDeleteMessage(id, mine)}
          onTogglePin={(id, pinned) => void handleTogglePin(id, pinned)}
          onSaveBookmark={handleSaveMessage}
          onReportMessage={(id, excerpt, uid) => void handleReportMessage(id, excerpt, uid)}
          onForwardMessage={(msg) => setForwardMsg(msg)}
          onToggleMute={() => {
            const muted = prefs.mutedThreadIds || [];
            onUpdatePrefs({
              mutedThreadIds: isMuted ? muted.filter((id) => id !== threadId) : [...muted, threadId],
            });
          }}
          onToggleBlock={() => {
            if (!selectedPeer) return;
            const blocked = prefs.blockedMemberIds || [];
            onUpdatePrefs({
              blockedMemberIds: isPeerBlocked
                ? blocked.filter((id) => id !== selectedPeer.id)
                : [...blocked, selectedPeer.id],
            });
          }}
          onClearChat={handleClearCurrentChatHistory}
          onOpenSaveContact={
            onSaveContact && selectedPeer
              ? () => {
                  setSaveContactName(savedPeerContact?.name || selectedPeer.fullName);
                  setSaveContactPhone(savedPeerContact?.phone || selectedPeer.phone || '');
                  setSaveContactEmail(
                    savedPeerContact?.email ||
                      (selectedPeer.loginId && selectedPeer.loginId.includes('@')
                        ? selectedPeer.loginId
                        : '')
                  );
                  setShowSaveContactCard((s) => !s);
                }
              : undefined
          }
          onOpenAddMembers={
            channelType === 'group' && selectedGroup
              ? () => setShowAddMembers((s) => !s)
              : undefined
          }
          onOpenSavedDrawer={() => setShowSavedDrawer((s) => !s)}
          onQuickSticker={(st) => void handleQuickStickerOrGif(st)}
        />

        {/* Save Contact Drawer */}
        {channelType === 'dm' && selectedPeer && showSaveContactCard && onSaveContact && (
          <div onClick={() => setShowSaveContactCard(false)} className="absolute inset-0 z-50 bg-black/65 flex items-end">
            <form
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                const cleanPhone = saveContactPhone.trim();
                if (!cleanPhone) return;
                const entry: ContactEntry = {
                  id: savedPeerContact?.id || `ct_${selectedPeer.id}`,
                  name: saveContactName.trim() || selectedPeer.fullName,
                  phone: cleanPhone,
                  email: saveContactEmail.trim() || undefined,
                };
                onSaveContact(entry);
                setShowSaveContactCard(false);
                setStatusFeedback(`Saved ${entry.name}'s number`);
              }}
              className="w-full bg-[#1f2c34] text-white rounded-t-3xl p-4 space-y-2.5 border-t border-white/10"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold">Save Contact Number</span>
                <button type="button" onClick={() => setShowSaveContactCard(false)} className="font-bold cursor-pointer">×</button>
              </div>
              <input
                type="text"
                value={saveContactName}
                onChange={(e) => setSaveContactName(e.target.value)}
                placeholder="Name"
                className="w-full bg-[#2a3942] rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
              <input
                type="tel"
                required
                value={saveContactPhone}
                onChange={(e) => setSaveContactPhone(e.target.value)}
                placeholder="Phone number (+256...)"
                className="w-full bg-[#2a3942] rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
              <input
                type="email"
                value={saveContactEmail}
                onChange={(e) => setSaveContactEmail(e.target.value)}
                placeholder="Email (optional)"
                className="w-full bg-[#2a3942] rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
              <button type="submit" className="w-full py-2.5 rounded-xl bg-[#21c063] text-[#0b141a] text-xs font-extrabold cursor-pointer">
                Save Number
              </button>
            </form>
          </div>
        )}

        {/* Add Group Members Drawer */}
        {channelType === 'group' && selectedGroup && showAddMembers && (
          <div onClick={() => setShowAddMembers(false)} className="absolute inset-0 z-50 bg-black/65 flex items-end">
            <div onClick={(e) => e.stopPropagation()} className="w-full bg-[#1f2c34] text-white rounded-t-3xl p-4 space-y-2 max-h-[60%] overflow-y-auto">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold">Add People to {selectedGroup.name}</span>
                <button type="button" onClick={() => setShowAddMembers(false)} className="font-bold cursor-pointer">×</button>
              </div>
              {members
                .filter((m) => !liveGroupMembers.some((gm) => gm.uid === m.id))
                .map((m) => (
                  <div key={m.id} className="flex items-center justify-between bg-[#2a3942] px-3 py-2 rounded-xl text-xs">
                    <span className="font-bold truncate">{m.fullName}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await addMemberToGroupInFirestore(
                          currentMember.id,
                          company.id,
                          selectedGroup.id,
                          m.id,
                          m.fullName,
                          'member'
                        );
                        await onRefresh();
                        setStatusFeedback(`Added ${m.fullName}`);
                      }}
                      className="bg-[#21c063] text-[#0b141a] text-[10px] font-extrabold px-2.5 py-1 rounded-lg cursor-pointer"
                    >
                      + Add
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* Saved Bookmarks Drawer */}
        {showSavedDrawer && (
          <div onClick={() => setShowSavedDrawer(false)} className="absolute inset-0 z-50 bg-black/65 flex items-end">
            <div onClick={(e) => e.stopPropagation()} className="w-full bg-[#1f2c34] text-white rounded-t-3xl p-4 space-y-2 max-h-[60%] overflow-y-auto">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold">Saved Bookmarks</span>
                <button type="button" onClick={() => setShowSavedDrawer(false)} className="font-bold cursor-pointer">×</button>
              </div>
              {(prefs.savedMessages || []).length === 0 ? (
                <div className="text-xs text-slate-400 py-4 text-center">No bookmarked messages yet.</div>
              ) : (
                (prefs.savedMessages || []).map((s) => (
                  <div key={s.id} className="bg-[#2a3942] rounded-xl p-2.5 text-xs">
                    <div className="font-bold text-emerald-300">{s.sender} · {s.savedAt}</div>
                    <div className="text-slate-200 mt-0.5">{s.text}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Forward Picker */}
        {forwardMsg && (
          <div onClick={() => setForwardMsg(null)} className="absolute inset-0 z-50 bg-black/65 flex items-end">
            <div onClick={(e) => e.stopPropagation()} className="w-full bg-[#1f2c34] text-white rounded-t-3xl p-4 space-y-2 max-h-[55%] overflow-y-auto">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold">Forward message to</span>
                <button type="button" onClick={() => setForwardMsg(null)} className="font-bold cursor-pointer">×</button>
              </div>
              {knownPeople.slice(0, 12).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={async () => {
                    await sendPrivateDirectMessage(currentMember.id, currentMember.fullName, p.id, {
                      text: forwardMsg.text,
                      forwardedFrom: forwardMsg.sender,
                    });
                    setForwardMsg(null);
                    setStatusFeedback(`Forwarded to ${p.fullName}`);
                  }}
                  className="w-full text-left bg-[#2a3942] hover:bg-[#374852] px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                >
                  <span className="w-7 h-7 rounded-full flex items-center justify-center text-[10px]" style={{ backgroundColor: p.color || '#00a884' }}>
                    {p.initials}
                  </span>
                  <span className="truncate">{p.fullName}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full overflow-y-auto bg-[#f1f5f9] p-3 gap-2.5 min-w-0 max-w-full overflow-x-hidden">
      {/* Compact Back-to-Chats Header */}
      <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl px-2.5 py-2 shrink-0 shadow-xs">
        <button
          type="button"
          onClick={() => setViewMode('home')}
          className="inline-flex items-center gap-1.5 text-xs font-extrabold text-teal-700 hover:text-teal-800 px-2 py-1 rounded-xl hover:bg-teal-50 cursor-pointer"
        >
          <i className="fa-solid fa-arrow-left" />
          <span>Chats</span>
        </button>
        <div className="text-xs font-extrabold text-slate-900 truncate px-1">
          {channelType === 'group'
            ? selectedGroup?.name || 'Group Chat'
            : channelType === 'contacts'
            ? 'Contacts'
            : channelType === 'calls'
            ? 'Call History'
            : selectedPeer?.fullName || 'Direct Message'}
        </div>
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label="Close Messages"
            className="w-7 h-7 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-xmark text-xs" />
          </button>
        ) : (
          <span className="w-7" />
        )}
      </div>

      {/* Global Feedback Banner */}
      {statusFeedback && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-3 py-2 text-[11px] text-blue-900 font-semibold flex justify-between items-center gap-2">
          <span className="truncate">{statusFeedback}</span>
          <button
            type="button"
            onClick={() => setStatusFeedback(null)}
            className="cursor-pointer font-bold shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* Channel Switcher + Call History + Sage Contacts */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 bg-slate-200/80 p-1 rounded-2xl">
        <div className="grid grid-cols-4 gap-1 flex-1 min-w-0">
          <button
            type="button"
            onClick={() => {
              setChannelType('dm');
              setThreadFilterId(null);
            }}
            className={`py-1.5 px-1.5 rounded-xl text-[11px] font-bold cursor-pointer truncate ${
              channelType === 'dm' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Chats ({knownPeople.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setChannelType('group');
              setThreadFilterId(null);
            }}
            className={`py-1.5 px-1.5 rounded-xl text-[11px] font-bold cursor-pointer truncate ${
              channelType === 'group' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Groups ({groups.length})
          </button>
          <button
            type="button"
            onClick={() => setChannelType('calls')}
            className={`py-1.5 px-1.5 rounded-xl text-[11px] font-bold cursor-pointer truncate flex items-center justify-center gap-1 ${
              channelType === 'calls' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <span>Calls</span>
            {missedCallCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[9px] font-extrabold">
                {missedCallCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setChannelType('contacts')}
            className={`py-1.5 px-1.5 rounded-xl text-[11px] font-bold cursor-pointer truncate ${
              channelType === 'contacts' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Contacts
          </button>
        </div>
        <button
          type="button"
          onClick={() => setShowSavedDrawer((s) => !s)}
          className="px-2 py-1.5 rounded-xl bg-white text-slate-700 text-[10px] font-bold cursor-pointer shrink-0"
          title="Saved Messages"
        >
          <i className="fa-solid fa-bookmark text-amber-500 mr-1" />
          {prefs.savedMessages?.length || 0}
        </button>
      </div>

      {showSavedDrawer && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 space-y-1.5 max-h-40 overflow-y-auto">
          <div className="flex justify-between items-center text-xs font-extrabold text-amber-950">
            <span>Saved Messages</span>
            <button type="button" onClick={() => setShowSavedDrawer(false)} className="cursor-pointer">✕</button>
          </div>
          {(prefs.savedMessages || []).length === 0 ? (
            <div className="text-[11px] text-amber-800">No saved messages yet.</div>
          ) : (
            (prefs.savedMessages || []).map((s) => (
              <div key={s.id} className="bg-white rounded-xl p-2 text-[11px] border border-amber-100">
                <div className="font-bold text-slate-900">{s.sender} · {s.savedAt}</div>
                <div className="text-slate-700">{s.text}</div>
              </div>
            ))
          )}
        </div>
      )}

      {/* CALL HISTORY VIEW */}
      {channelType === 'calls' && (
        <div className="space-y-2.5">
          {/* Quick Call by @username */}
          <form
            onSubmit={(e) => void handleSearchCallUsername(e)}
            className="bg-gradient-to-br from-slate-900 to-indigo-950 text-white rounded-2xl p-3.5 space-y-2 shadow-sm"
          >
            <div className="text-xs font-black flex items-center gap-1.5">
              <i className="fa-solid fa-at text-sky-400" />
              <span>Call Someone by Username</span>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={callUsernameInput}
                onChange={(e) => setCallUsernameInput(e.target.value)}
                placeholder="Enter @username (e.g. alex_ceo)"
                className="flex-1 min-w-0 rounded-xl bg-white/10 border border-white/20 px-3 py-2 text-xs font-semibold text-white placeholder:text-slate-300 outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                disabled={callUsernameBusy}
                className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black cursor-pointer shrink-0 disabled:opacity-50"
              >
                {callUsernameBusy ? '…' : 'Find'}
              </button>
            </div>
            {callUsernameMsg && (
              <div className="text-[11px] text-amber-300 font-semibold">{callUsernameMsg}</div>
            )}
            {callUsernameResults.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {callUsernameResults.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-white/10 border border-white/15 px-2.5 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-black text-white shrink-0"
                        style={{ backgroundColor: p.color || '#2563eb' }}
                      >
                        {p.initials}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold truncate">{p.fullName}</div>
                        <div className="text-[10px] text-sky-300 font-bold truncate">
                          {p.username ? `@${p.username}` : p.loginId}
                        </div>
                      </div>
                    </div>
                    {onStartCall && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onStartCall(p, 'audio')}
                          className="px-2.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[10.5px] font-black cursor-pointer flex items-center gap-1"
                        >
                          <i className="fa-solid fa-phone" />
                          <span>Voice</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartCall(p, 'video')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[10.5px] font-black cursor-pointer flex items-center gap-1"
                        >
                          <i className="fa-solid fa-video" />
                          <span>Video</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-slate-900">Call History</div>
                <div className="text-[10px] text-slate-500">
                  All incoming, outgoing &amp; missed Sage Connect video and voice calls
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setChannelType('contacts')}
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-600 text-white text-[10px] font-extrabold cursor-pointer"
                >
                  <i className="fa-solid fa-address-book mr-1" />
                  Sage Contacts
                </button>
                {visibleCalls.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdatePrefs({
                        clearedCallsBefore: new Date().toISOString(),
                        hiddenCallIds: [],
                      });
                      setStatusFeedback('Call history cleared.');
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold cursor-pointer"
                  >
                    Clear All
                  </button>
                )}
              </div>
            </div>

            <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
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
                  className={`flex-1 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                    callFilter === f.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {callHistoryError && (
              <div className="text-[11px] text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-2">
                {callHistoryError}
              </div>
            )}

            {visibleCalls.length === 0 ? (
              <div className="text-center py-8 space-y-2">
                <i className="fa-solid fa-phone-slash text-2xl text-slate-300" />
                <div className="text-xs font-bold text-slate-600">No calls in {callFilter === 'all' ? 'history' : `${callFilter} filter`}</div>
                <p className="text-[11px] text-slate-400">
                  Start a voice or video call from Sage Contacts or any 1-on-1 chat.
                </p>
                <button
                  type="button"
                  onClick={() => setChannelType('contacts')}
                  className="bg-blue-600 text-white text-[11px] font-bold px-3.5 py-1.5 rounded-xl cursor-pointer"
                >
                  Browse Contacts in Sage
                </button>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[380px] overflow-y-auto">
                {visibleCalls.map((c) => {
                  const isIncoming = c.calleeUid === currentMember.id;
                  const peerUid = isIncoming ? c.callerUid : c.calleeUid;
                  const knownPeer = knownPeople.find((p) => p.id === peerUid);
                  const peerDisplayName = isIncoming ? c.callerName : c.calleeName;
                  const peerObj: MemberProfile = knownPeer || {
                    id: peerUid,
                    companyId: '',
                    fullName: peerDisplayName,
                    loginId: peerUid,
                    role: 'Member',
                    position: 'Sage Connect User',
                    initials: isIncoming ? c.callerInitials : peerDisplayName.slice(0, 2).toUpperCase(),
                    color: isIncoming ? c.callerColor : '#3b82f6',
                    createdAt: c.createdAt,
                  };
                  const isMissed =
                    c.status === 'missed' ||
                    (c.status === 'ended' && !c.wasAnswered && isIncoming);
                  const isDeclined = c.status === 'declined';
                  const isRinging = c.status === 'ringing' || c.status === 'active';
                  const startMs = new Date(c.createdAt).getTime();
                  const endMs = c.updatedAt ? new Date(c.updatedAt).getTime() : startMs;
                  const durSec = c.wasAnswered && endMs > startMs ? Math.round((endMs - startMs) / 1000) : 0;
                  const durLabel =
                    durSec >= 60
                      ? `${Math.floor(durSec / 60)}m ${durSec % 60}s`
                      : durSec > 0
                      ? `${durSec}s`
                      : '';
                  const statusText = isRinging
                    ? 'Active / Ringing'
                    : isMissed
                    ? 'Missed Call'
                    : isDeclined
                    ? isIncoming
                      ? 'Declined'
                      : 'No Answer / Declined'
                    : c.wasAnswered
                    ? `${isIncoming ? 'Incoming' : 'Outgoing'}${durLabel ? ` · ${durLabel}` : ''}`
                    : isIncoming
                    ? 'Missed'
                    : 'Cancelled';

                  const alreadySaved = savedContacts.some(
                    (ct) => ct.matchedUid === peerUid || ct.id === `ct_${peerUid}`
                  );

                  return (
                    <div
                      key={c.id}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border ${
                        isMissed
                          ? 'bg-rose-50/70 border-rose-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0"
                          style={{ backgroundColor: peerObj.color || '#3b82f6' }}
                        >
                          {peerObj.initials}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-slate-900 truncate">
                            {peerDisplayName}
                          </div>
                          <div className="text-[10px] flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`font-bold flex items-center gap-1 ${
                                isMissed || isDeclined
                                  ? 'text-rose-600'
                                  : isRinging
                                  ? 'text-emerald-600'
                                  : 'text-slate-600'
                              }`}
                            >
                              <i
                                className={`fa-solid ${
                                  isIncoming ? 'fa-arrow-down-left' : 'fa-arrow-up-right'
                                }`}
                              />
                              <i className={`fa-solid ${c.mode === 'video' ? 'fa-video' : 'fa-phone'}`} />
                              <span>{statusText}</span>
                            </span>
                            <span className="text-slate-400">
                              · {new Date(c.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {onStartCall && (
                          <>
                            <button
                              type="button"
                              onClick={() => onStartCall(peerObj, 'video')}
                              title="Video Call Back"
                              aria-label={`Video call ${peerDisplayName}`}
                              className="w-7 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] flex items-center justify-center cursor-pointer"
                            >
                              <i className="fa-solid fa-video" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onStartCall(peerObj, 'audio')}
                              title="Voice Call Back"
                              aria-label={`Voice call ${peerDisplayName}`}
                              className="w-7 h-7 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] flex items-center justify-center cursor-pointer"
                            >
                              <i className="fa-solid fa-phone" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPeerId(peerUid);
                            setChannelType('dm');
                          }}
                          title="Message"
                          aria-label={`Message ${peerDisplayName}`}
                          className="w-7 h-7 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-comment-dots" />
                        </button>
                        {onSaveContact && !alreadySaved && (
                          <button
                            type="button"
                            onClick={() => {
                              onSaveContact({
                                id: `ct_${peerUid}`,
                                name: peerDisplayName,
                                phone: knownPeer?.phone || '',
                                email: knownPeer?.loginId?.includes('@') ? knownPeer.loginId : undefined,
                                matchedUid: peerUid,
                              });
                              setStatusFeedback(`Saved ${peerDisplayName} to Sage Contacts!`);
                            }}
                            title="Save to Sage Contacts"
                            aria-label={`Save ${peerDisplayName} to contacts`}
                            className="w-7 h-7 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-[11px] flex items-center justify-center cursor-pointer"
                          >
                            <i className="fa-solid fa-user-plus" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteCallEntry(c.id)}
                          title="Delete call from history"
                          aria-label={`Delete call with ${peerDisplayName}`}
                          className="w-7 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-[11px] flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-trash" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* DEDICATED PLACE FOR CONTACTS THAT ARE IN SAGE AI / SAGE CONNECT */}
      {channelType === 'contacts' && (
        <div className="space-y-2.5">
          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-slate-900">
                  Contacts in Sage Connect
                </div>
                <div className="text-[10px] text-slate-500">
                  Saved phone contacts on Sage &amp; people you can message or call anytime
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {onSaveContact && (
                  <button
                    type="button"
                    onClick={() => setShowAddContactForm((s) => !s)}
                    className="px-2.5 py-1.5 rounded-xl bg-blue-600 text-white text-[10px] font-extrabold cursor-pointer"
                  >
                    {showAddContactForm ? 'Close' : '+ Add Contact'}
                  </button>
                )}
                <label className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-800 text-[10px] font-bold cursor-pointer">
                  Import .vcf
                  <input
                    type="file"
                    accept=".vcf,text/vcard"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file || !onSaveContact) return;
                      const parsed = parseVCardContacts(await file.text());
                      parsed.forEach((ct) => onSaveContact(ct));
                      setStatusFeedback(`Imported ${parsed.length} contacts!`);
                    }}
                  />
                </label>
              </div>
            </div>

            {/* Add / Save Contact Form */}
            {showAddContactForm && onSaveContact && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newCtName.trim() || (!newCtPhone.trim() && !newCtEmail.trim())) return;
                  onSaveContact({
                    id: `ct_${Date.now()}`,
                    name: newCtName.trim(),
                    phone: newCtPhone.trim(),
                    email: newCtEmail.trim() || undefined,
                  });
                  setNewCtName('');
                  setNewCtPhone('');
                  setNewCtEmail('');
                  setShowAddContactForm(false);
                  setStatusFeedback('Contact saved & checking Sage Connect!');
                }}
                className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  <input
                    type="text"
                    required
                    value={newCtName}
                    onChange={(e) => setNewCtName(e.target.value)}
                    placeholder="Full Name"
                    className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                  />
                  <input
                    type="tel"
                    value={newCtPhone}
                    onChange={(e) => setNewCtPhone(e.target.value)}
                    placeholder="Phone Number"
                    className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                  />
                  <input
                    type="email"
                    value={newCtEmail}
                    onChange={(e) => setNewCtEmail(e.target.value)}
                    placeholder="Email (optional)"
                    className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-extrabold cursor-pointer"
                >
                  Save &amp; Check if on Sage Connect
                </button>
              </form>
            )}

            {/* Search or Find by Email / Phone */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const q = contactSearch.trim();
                if (!q) return;
                setLookupBusy(true);
                try {
                  const found = await lookupUserByIdentifier(q);
                  if (found && found.id !== currentMember.id) {
                    setGlobalPeople((prev) => (prev.some((x) => x.id === found.id) ? prev : [found, ...prev]));
                    setStatusFeedback(`Found ${found.fullName} — tap + to add them to Chats!`);
                  }
                } finally {
                  setLookupBusy(false);
                }
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                value={contactSearch}
                onChange={(e) => setContactSearch(e.target.value)}
                placeholder="Search contacts or find anyone by email / phone..."
                className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={lookupBusy}
                className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer shrink-0"
              >
                {lookupBusy ? '...' : 'Find'}
              </button>
            </form>

            {/* Section 1: Saved Contacts Matched on Sage Connect */}
            {(() => {
              const q = contactSearch.trim().toLowerCase();
              const matchedItems = (contactMatches.length > 0
                ? contactMatches
                : savedContacts.map((c) => ({
                    contact: c,
                    matchedMember: c.matchedUid
                      ? knownPeople.find((p) => p.id === c.matchedUid) || {
                          id: c.matchedUid,
                          companyId: '',
                          fullName: c.name,
                          loginId: c.email || c.phone || c.matchedUid,
                          phone: c.phone || undefined,
                          role: 'Member' as const,
                          position: 'Sage Connect Contact',
                          initials: c.name.slice(0, 2).toUpperCase(),
                          color: '#10b981',
                          createdAt: new Date().toISOString(),
                        }
                      : null,
                  }))
              ).filter((item) =>
                !q ||
                item.contact.name.toLowerCase().includes(q) ||
                item.contact.phone.toLowerCase().includes(q) ||
                (item.contact.email || '').toLowerCase().includes(q)
              );

              const onSageContacts = matchedItems.filter((x) => Boolean(x.matchedMember));
              const notOnSageContacts = matchedItems.filter((x) => !x.matchedMember);
              const filteredPeople = knownPeople.filter(
                (p) =>
                  !q ||
                  p.fullName.toLowerCase().includes(q) ||
                  (p.phone || '').toLowerCase().includes(q) ||
                  p.loginId.toLowerCase().includes(q) ||
                  p.position.toLowerCase().includes(q)
              );

              return (
                <div className="space-y-3 max-h-[380px] overflow-y-auto pr-0.5">
                  <div>
                    <div className="text-[11px] font-extrabold text-emerald-800 mb-1.5 flex items-center justify-between">
                      <span>
                        <i className="fa-solid fa-circle-check text-emerald-600 mr-1" />
                        Your Saved Contacts on Sage ({onSageContacts.length})
                      </span>
                      {matchingContactsBusy && <span className="text-[10px] text-slate-400">Syncing...</span>}
                    </div>
                    {onSageContacts.length === 0 ? (
                      <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                        No saved contacts matched yet. Tap <strong>+ Save</strong> on any person below or add a phone number.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {onSageContacts.map(({ contact, matchedMember }) => {
                          if (!matchedMember) return null;
                          return (
                            <div
                              key={contact.id}
                              className="flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-2.5 py-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0"
                                  style={{ backgroundColor: matchedMember.color || '#10b981' }}
                                >
                                  {matchedMember.initials}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-extrabold text-emerald-950 truncate">{contact.name}</div>
                                  <div className="text-[10px] text-emerald-700 truncate">
                                    {contact.phone || contact.email || 'On Sage Connect'}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleAddPersonToChats(matchedMember)}
                                  title="Add to Message tab"
                                  aria-label={`Add ${matchedMember.fullName} to Chats`}
                                  className="w-7 h-7 rounded-lg bg-teal-500 hover:bg-teal-600 text-white text-xs font-bold flex items-center justify-center cursor-pointer"
                                >
                                  <i className="fa-solid fa-plus" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setGlobalPeople((prev) =>
                                      prev.some((x) => x.id === matchedMember.id) ? prev : [matchedMember, ...prev]
                                    );
                                    setSelectedPeerId(matchedMember.id);
                                    setChannelType('dm');
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  Chat
                                </button>
                                {onStartCall && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => onStartCall(matchedMember, 'audio')}
                                      className="w-7 h-7 rounded-lg bg-sky-600 text-white text-[10px] flex items-center justify-center cursor-pointer"
                                      title="Voice Call"
                                    >
                                      <i className="fa-solid fa-phone" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onStartCall(matchedMember, 'video')}
                                      className="w-7 h-7 rounded-lg bg-emerald-600 text-white text-[10px] flex items-center justify-center cursor-pointer"
                                      title="Video Call"
                                    >
                                      <i className="fa-solid fa-video" />
                                    </button>
                                  </>
                                )}
                                {onDeleteContact && (
                                  <button
                                    type="button"
                                    onClick={() => onDeleteContact(contact.id)}
                                    className="w-7 h-7 rounded-lg bg-white text-rose-600 border border-rose-200 text-[10px] flex items-center justify-center cursor-pointer"
                                    title="Remove Contact"
                                  >
                                    <i className="fa-solid fa-trash" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Section 2: All People Currently in Sage Connect */}
                  <div>
                    <div className="text-[11px] font-extrabold text-slate-800 mb-1.5">
                      People in Sage Connect ({filteredPeople.length})
                    </div>
                    {filteredPeople.length === 0 ? (
                      <div className="text-[11px] text-slate-400 py-2">No other Sage users matched.</div>
                    ) : (
                      <div className="space-y-1.5">
                        {filteredPeople.map((p) => {
                          const isSaved = savedContacts.some(
                            (ct) => ct.matchedUid === p.id || ct.id === `ct_${p.id}`
                          );
                          return (
                            <div
                              key={p.id}
                              className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="relative shrink-0">
                                  <span
                                    className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold text-white"
                                    style={{ backgroundColor: p.color || '#3b82f6' }}
                                  >
                                    {p.initials}
                                  </span>
                                  <span
                                    className={`w-2.5 h-2.5 rounded-full border-2 border-white absolute -bottom-0.5 -right-0.5 ${
                                      PRESENCE_DOT[p.presence || 'online']
                                    }`}
                                  />
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-extrabold text-slate-900 truncate">{p.fullName}</div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {p.username ? `@${p.username} · ` : ''}{p.presence || 'online'} · {p.position}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedPeerId(p.id);
                                    setChannelType('dm');
                                  }}
                                  className="px-2 py-1 rounded-lg bg-blue-600 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  Chat
                                </button>
                                {onStartCall && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => onStartCall(p, 'audio')}
                                      className="w-7 h-7 rounded-lg bg-sky-600 text-white text-[10px] flex items-center justify-center cursor-pointer"
                                      title="Voice Call"
                                    >
                                      <i className="fa-solid fa-phone" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onStartCall(p, 'video')}
                                      className="w-7 h-7 rounded-lg bg-emerald-600 text-white text-[10px] flex items-center justify-center cursor-pointer"
                                      title="Video Call"
                                    >
                                      <i className="fa-solid fa-video" />
                                    </button>
                                  </>
                                )}
                                {onSaveContact && !isSaved && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onSaveContact({
                                        id: `ct_${p.id}`,
                                        name: p.fullName,
                                        phone: p.phone || '',
                                        email: p.loginId?.includes('@') ? p.loginId : undefined,
                                        matchedUid: p.id,
                                      });
                                      setStatusFeedback(`Added ${p.fullName} to Saved Sage Contacts!`);
                                    }}
                                    className="px-2 py-1 rounded-lg bg-amber-100 text-amber-900 text-[10px] font-extrabold cursor-pointer"
                                    title="Save Contact"
                                  >
                                    + Save
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Section 3: Saved Phone Contacts Not Yet on Sage */}
                  {notOnSageContacts.length > 0 && (
                    <div>
                      <div className="text-[11px] font-bold text-slate-600 mb-1.5">
                        Invite to Sage Connect ({notOnSageContacts.length})
                      </div>
                      <div className="space-y-1.5">
                        {notOnSageContacts.map(({ contact }) => (
                          <div
                            key={contact.id}
                            className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-2.5 py-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 truncate">{contact.name}</div>
                              <div className="text-[10px] text-slate-500 truncate">{contact.phone || contact.email}</div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <a
                                href={buildSmsInviteHref(contact.phone, contact.name, company.name)}
                                className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-bold"
                              >
                                Invite SMS
                              </a>
                              {onDeleteContact && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteContact(contact.id)}
                                  className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 text-[10px] flex items-center justify-center cursor-pointer"
                                  title="Delete"
                                >
                                  <i className="fa-solid fa-trash" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Find Any User Across Companies (Email / Phone / Name) */}
      {channelType === 'dm' && (
        <form onSubmit={handleFindPerson} className="flex gap-1.5 min-w-0">
          <input
            type="text"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="Find anyone by email, phone, or name..."
            className="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={lookupBusy}
            className="bg-slate-900 text-white text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer shrink-0"
          >
            {lookupBusy ? '...' : 'Find'}
          </button>
          <button
            type="button"
            onClick={onOpenContacts}
            className="bg-amber-500 text-slate-950 text-xs font-bold px-2.5 py-1.5 rounded-xl cursor-pointer shrink-0"
            title="Contacts & Invites"
          >
            <i className="fa-solid fa-address-book" />
          </button>
        </form>
      )}

      {(channelType === 'dm' || channelType === 'group') && (
        <>
          {/* Horizontal Scroll-Contained Selector Strip (Contacts OR Groups) with Direct Video Call Buttons */}
          {channelType === 'dm' ? (
        <div className="flex gap-2 overflow-x-auto pb-1 max-w-full">
          {knownPeople.length === 0 ? (
            <div className="text-xs text-slate-500 py-2">
              No contacts found yet. Search by email/phone above or check Comrades.
            </div>
          ) : (
            knownPeople.map((p) => {
              const active = p.id === selectedPeer?.id;
              return (
                <div
                  key={p.id}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl border shrink-0 transition-all ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : 'bg-white text-slate-800 border-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPeerId(p.id);
                      setThreadFilterId(null);
                    }}
                    className="flex items-center gap-2 text-left cursor-pointer"
                  >
                    <span className="relative">
                      <span
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-extrabold text-white"
                        style={{ backgroundColor: p.color || '#3b82f6' }}
                      >
                        {p.initials}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full border border-white absolute -bottom-0.5 -right-0.5 ${
                          PRESENCE_DOT[p.presence || 'online']
                        }`}
                      />
                    </span>
                    <span className="text-xs font-bold max-w-[110px] truncate">{p.fullName}</span>
                  </button>
                  {onStartCall && (
                    <button
                      type="button"
                      onClick={() => onStartCall(p, 'video')}
                      aria-label={`Video call ${p.fullName}`}
                      title={`Video Call ${p.fullName}`}
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] cursor-pointer ${
                        active ? 'bg-white/20 text-white' : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      <i className="fa-solid fa-video" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-1 max-w-full">
          {groups.length === 0 ? (
            <div className="text-xs text-slate-500 py-2">
              No groups yet. Open Teams &amp; Groups to create one.
            </div>
          ) : (
            groups.map((g) => {
              const active = g.id === selectedGroup?.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setSelectedGroupId(g.id);
                    setThreadFilterId(null);
                  }}
                  className={`px-3 py-1.5 rounded-2xl border text-xs font-bold shrink-0 cursor-pointer flex items-center gap-1.5 ${
                    active ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-800 border-slate-200'
                  }`}
                >
                  <i className={`fa-solid ${g.visibility === 'private' ? 'fa-lock' : 'fa-hashtag'} text-[10px]`} />
                  <span>{g.name}</span>
                </button>
              );
            })
          )}
        </div>
      )}

      {/* Active Conversation Card */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col min-w-0">
        {/* Conversation Header with Search, Video Call, Voice Call, Mute/Block */}
        <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          {channelType === 'dm' && selectedPeer ? (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0"
                  style={{ backgroundColor: selectedPeer.color || '#3b82f6' }}
                >
                  {selectedPeer.initials}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 truncate">{selectedPeer.fullName}</div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {peerTyping ? (
                      <span className="text-emerald-600 font-bold">Typing...</span>
                    ) : (
                      <>
                        {selectedPeer.presence || 'online'} · Private 1-to-1
                        {savedPeerContact?.phone ? ` · ${savedPeerContact.phone}` : ''}
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {onSaveContact && (
                  <button
                    type="button"
                    onClick={() => {
                      setSaveContactName(savedPeerContact?.name || selectedPeer.fullName);
                      setSaveContactPhone(savedPeerContact?.phone || selectedPeer.phone || '');
                      setSaveContactEmail(
                        savedPeerContact?.email ||
                          (selectedPeer.loginId && selectedPeer.loginId.includes('@')
                            ? selectedPeer.loginId
                            : '')
                      );
                      setShowSaveContactCard((s) => !s);
                    }}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer flex items-center gap-1 ${
                      savedPeerContact?.phone
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                    }`}
                    title={savedPeerContact?.phone ? 'Edit Saved Number' : 'Save Phone Number'}
                  >
                    <i className={`fa-solid ${savedPeerContact?.phone ? 'fa-address-book' : 'fa-user-plus'}`} />
                    <span className="hidden sm:inline">
                      {savedPeerContact?.phone ? 'Saved #' : 'Save #'}
                    </span>
                  </button>
                )}
                {onStartCall && (
                  <>
                    <button
                      type="button"
                      onClick={() => onStartCall(selectedPeer, 'video')}
                      className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold cursor-pointer flex items-center gap-1"
                      title="Start Video Call"
                    >
                      <i className="fa-solid fa-video" />
                      <span className="hidden sm:inline">Video</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(selectedPeer, 'audio')}
                      className="px-2.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-extrabold cursor-pointer flex items-center gap-1"
                      title="Start Voice Call"
                    >
                      <i className="fa-solid fa-phone" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const muted = prefs.mutedThreadIds || [];
                    onUpdatePrefs({
                      mutedThreadIds: isMuted ? muted.filter((id) => id !== threadId) : [...muted, threadId],
                    });
                  }}
                  className={`px-2 py-1.5 rounded-xl text-[10px] font-bold cursor-pointer ${
                    isMuted ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-700'
                  }`}
                  title={isMuted ? 'Unmute notifications' : 'Mute thread'}
                >
                  <i className={`fa-solid ${isMuted ? 'fa-bell-slash' : 'fa-bell'}`} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const blocked = prefs.blockedMemberIds || [];
                    onUpdatePrefs({
                      blockedMemberIds: isPeerBlocked
                        ? blocked.filter((id) => id !== selectedPeer.id)
                        : [...blocked, selectedPeer.id],
                    });
                  }}
                  className={`px-2 py-1.5 rounded-xl text-[10px] font-bold cursor-pointer ${
                    isPeerBlocked ? 'bg-rose-600 text-white' : 'bg-slate-200 text-slate-700'
                  }`}
                  title={isPeerBlocked ? 'Unblock user' : 'Block user'}
                >
                  <i className="fa-solid fa-ban" />
                </button>
                <button
                  type="button"
                  onClick={handleClearCurrentChatHistory}
                  className="px-2 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-[10px] font-bold cursor-pointer"
                  title="Clear chat history"
                  aria-label="Clear chat history"
                >
                  <i className="fa-solid fa-trash" />
                </button>
              </div>
            </>
          ) : channelType === 'group' && selectedGroup ? (
            <>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-slate-900 truncate">
                  {selectedGroup.name}
                </div>
                <div className="text-[10px] text-slate-500">
                  {liveGroupMembers.length || selectedGroup.memberIds.length} members · {selectedGroup.topic || 'Group Channel'}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAddMembers((s) => !s)}
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-bold cursor-pointer"
                >
                  {showAddMembers ? 'Hide People' : '+ Add People'}
                </button>
                <button
                  type="button"
                  onClick={handleClearCurrentChatHistory}
                  className="px-2 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-[10px] font-bold cursor-pointer"
                  title="Clear group history from my view"
                  aria-label="Clear group history"
                >
                  <i className="fa-solid fa-trash" />
                </button>
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500">Select a conversation above</div>
          )}
        </div>

        {/* Save Person Phone Number Drawer inside 1-to-1 Chat */}
        {channelType === 'dm' && selectedPeer && showSaveContactCard && onSaveContact && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cleanPhone = saveContactPhone.trim();
              if (!cleanPhone) return;
              const entry: ContactEntry = {
                id: savedPeerContact?.id || `ct_${selectedPeer.id}`,
                name: saveContactName.trim() || selectedPeer.fullName,
                phone: cleanPhone,
                email: saveContactEmail.trim() || undefined,
              };
              onSaveContact(entry);
              setShowSaveContactCard(false);
              setStatusFeedback(`Saved ${entry.name}'s number (${entry.phone})`);
            }}
            className="p-3 bg-amber-50 border-b border-amber-200 space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold text-amber-950 flex items-center gap-1.5">
                <i className="fa-solid fa-address-card text-amber-700" />
                Save Phone Number for {selectedPeer.fullName}
              </span>
              <button
                type="button"
                onClick={() => setShowSaveContactCard(false)}
                className="text-xs text-amber-900 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <input
                type="text"
                placeholder="Contact Name"
                value={saveContactName}
                onChange={(e) => setSaveContactName(e.target.value)}
                className="bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-xs outline-none"
              />
              <input
                type="tel"
                required
                placeholder="Phone number (e.g. +256...)"
                value={saveContactPhone}
                onChange={(e) => setSaveContactPhone(e.target.value)}
                className="bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-xs outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="email"
                placeholder="Email (optional)"
                value={saveContactEmail}
                onChange={(e) => setSaveContactEmail(e.target.value)}
                className="flex-1 min-w-[140px] bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-xs outline-none"
              />
              <button
                type="submit"
                className="bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-extrabold px-3 py-1.5 rounded-lg cursor-pointer"
              >
                Save Number
              </button>
              {saveContactPhone.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    const name = saveContactName.trim() || selectedPeer.fullName;
                    const phone = saveContactPhone.trim();
                    const email = saveContactEmail.trim();
                    const vcf = [
                      'BEGIN:VCARD',
                      'VERSION:3.0',
                      `FN:${name}`,
                      `TEL;TYPE=CELL:${phone}`,
                      email ? `EMAIL:${email}` : '',
                      'END:VCARD',
                    ]
                      .filter(Boolean)
                      .join('\n');
                    const blob = new Blob([vcf], { type: 'text/vcard;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${name.replace(/[^a-z0-9_-]/gi, '_')}.vcf`;
                    a.click();
                    URL.revokeObjectURL(url);
                    setStatusFeedback(`Exported ${name}.vcf for phone contacts`);
                  }}
                  className="bg-white border border-amber-300 text-amber-950 text-[11px] font-bold px-2.5 py-1.5 rounded-lg cursor-pointer"
                  title="Download vCard for Phone Contacts"
                >
                  <i className="fa-solid fa-mobile-screen mr-1" />
                  Phone (.vcf)
                </button>
              )}
            </div>
          </form>
        )}

        {/* Add People Quick Drawer Inside Group */}
        {channelType === 'group' && selectedGroup && showAddMembers && (
          <div className="p-2.5 bg-emerald-50 border-b border-emerald-200 space-y-1.5 max-h-36 overflow-y-auto">
            <div className="text-[11px] font-extrabold text-emerald-950">Add Members to {selectedGroup.name}</div>
            {members
              .filter((m) => !liveGroupMembers.some((gm) => gm.uid === m.id))
              .map((m) => (
                <div key={m.id} className="flex items-center justify-between bg-white px-2.5 py-1 rounded-lg border border-emerald-100 text-xs">
                  <span className="font-bold truncate">{m.fullName}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await addMemberToGroupInFirestore(
                        currentMember.id,
                        company.id,
                        selectedGroup.id,
                        m.id,
                        m.fullName,
                        'member'
                      );
                      await onRefresh();
                      setStatusFeedback(`Added ${m.fullName} to ${selectedGroup.name}`);
                    }}
                    className="bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5 rounded cursor-pointer"
                  >
                    + Add
                  </button>
                </div>
              ))}
          </div>
        )}

        {/* Search & Pinned Bar */}
        <div className="px-3 py-1.5 border-b border-slate-100 flex items-center gap-2 bg-white">
          <i className="fa-solid fa-magnifying-glass text-slate-400 text-[11px]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search messages..."
            className="flex-1 min-w-0 text-[11px] outline-none bg-transparent"
          />
          {threadFilterId && (
            <button
              type="button"
              onClick={() => setThreadFilterId(null)}
              className="text-[10px] font-bold bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full cursor-pointer"
            >
              Exit Thread ✕
            </button>
          )}
        </div>

        {pinnedMessages.length > 0 && (
          <div className="px-3 py-1.5 bg-amber-50 border-b border-amber-100 text-[11px] text-amber-900 flex items-center gap-1.5">
            <i className="fa-solid fa-thumbtack text-amber-600 shrink-0" />
            <span className="truncate font-semibold">Pinned: {pinnedMessages[0].text || pinnedMessages[0].sticker}</span>
          </div>
        )}

        {/* Message List */}
        <div className="p-3 space-y-2.5 h-[260px] overflow-y-auto bg-slate-50/50">
          {channelType === 'dm' ? (
            displayedDms.length === 0 ? (
              <div className="text-center text-xs text-slate-400 py-10">
                No private messages yet. Say hello to start this 1-to-1 conversation!
              </div>
            ) : (
              displayedDms.map((m) => {
                const mine = m.fromMemberId === currentMember.id;
                const isOptimistic = m.id.startsWith('opt_');
                const isRead = selectedPeer && m.readBy?.includes(selectedPeer.id);
                return (
                  <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs shadow-sm space-y-1 ${
                        mine ? 'bg-blue-600 text-white' : 'bg-white text-slate-900 border border-slate-200'
                      }`}
                    >
                      {m.replyPreview && (
                        <div className={`text-[10px] px-2 py-1 rounded-lg border-l-2 ${mine ? 'bg-blue-700/60 border-white/60 text-blue-100' : 'bg-slate-100 border-blue-500 text-slate-600'}`}>
                          {m.replyPreview}
                        </div>
                      )}
                      {m.forwardedFrom && (
                        <div className="text-[10px] italic opacity-75">Forwarded from {m.forwardedFrom}</div>
                      )}
                      {m.sticker && <div className="text-base font-extrabold">{m.sticker}</div>}
                      {m.attachment?.kind === 'image' && (
                        <img
                          src={m.attachment.url}
                          alt={m.attachment.name}
                          className="rounded-xl max-h-48 max-w-full object-cover border border-white/20"
                        />
                      )}
                      {m.attachment?.kind === 'video' && (
                        <video src={m.attachment.url} controls className="rounded-xl max-h-48 max-w-full" />
                      )}
                      {m.attachment?.kind === 'audio' && (
                        <audio src={m.attachment.url} controls className="max-w-full h-8" />
                      )}
                      {m.attachment?.kind === 'document' && (
                        <a
                          href={m.attachment.url}
                          download={m.attachment.name}
                          className={`inline-flex items-center gap-1.5 underline font-bold ${mine ? 'text-white' : 'text-blue-700'}`}
                        >
                          <i className="fa-solid fa-file-arrow-down" />
                          <span>{m.attachment.name}</span>
                        </a>
                      )}
                      {m.text && (
                        <div className={`whitespace-pre-wrap break-words ${m.deleted ? 'italic opacity-70' : ''}`}>
                          {m.text}
                        </div>
                      )}
                      <div className={`text-[9px] flex items-center justify-end gap-1.5 ${mine ? 'text-blue-100' : 'text-slate-400'}`}>
                        {m.editedAt && <span>edited</span>}
                        <span>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        {mine && (
                          <span>
                            {isOptimistic ? 'Sending...' : isRead ? '✓✓ Read' : '✓ Sent'}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Reactions & Actions */}
                    <div className="flex flex-wrap items-center gap-1 mt-1 px-1">
                      {Object.entries(m.reactions || {}).map(([emoji, users]) =>
                        users.length > 0 ? (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void handleToggleReaction(m.id, emoji, m.reactions)}
                            className="text-[10px] bg-white border border-slate-200 px-1.5 py-0.5 rounded-full cursor-pointer"
                          >
                            {emoji} {users.length}
                          </button>
                        ) : null
                      )}
                      {!isOptimistic && !m.deleted && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleToggleReaction(m.id, '👍', m.reactions)}
                            className="text-[10px] text-slate-400 hover:text-slate-700 px-1 cursor-pointer"
                            title="React 👍"
                          >
                            👍
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyTarget({
                                id: m.id,
                                preview: m.text.slice(0, 60) || m.sticker || 'Media',
                                threadParentId: m.threadParentId || m.id,
                              })
                            }
                            className="text-[10px] text-slate-400 hover:text-blue-600 px-1 cursor-pointer"
                          >
                            Reply
                          </button>
                          <button
                            type="button"
                            onClick={() => setThreadFilterId(m.threadParentId || m.id)}
                            className="text-[10px] text-slate-400 hover:text-indigo-600 px-1 cursor-pointer"
                          >
                            Thread
                          </button>
                          <button
                            type="button"
                            onClick={() => setForwardMsg({ text: m.text || m.sticker || '', sender: m.fromName || 'Member' })}
                            className="text-[10px] text-slate-400 hover:text-slate-700 px-1 cursor-pointer"
                          >
                            Forward
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTogglePin(m.id, Boolean(m.pinned))}
                            className="text-[10px] text-slate-400 hover:text-amber-600 px-1 cursor-pointer"
                          >
                            {m.pinned ? 'Unpin' : 'Pin'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveMessage(m.fromName || 'Member', m.text || m.sticker || '', m.id)}
                            className="text-[10px] text-slate-400 hover:text-emerald-600 px-1 cursor-pointer"
                          >
                            Save
                          </button>
                          {mine ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsg({ id: m.id, text: m.text });
                                  setComposerText(m.text);
                                }}
                                className="text-[10px] text-slate-400 hover:text-blue-600 px-1 cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteMessage(m.id, true)}
                                className="text-[10px] text-rose-500 hover:text-rose-700 px-1 cursor-pointer"
                              >
                                Delete
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleDeleteMessage(m.id, false)}
                                className="text-[10px] text-rose-500 hover:text-rose-700 px-1 cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleReportMessage(m.id, m.text, m.fromMemberId)}
                                className="text-[10px] text-slate-400 hover:text-rose-600 px-1 cursor-pointer"
                              >
                                Report
                              </button>
                            </>
                          )}
                        </>
                      )}
                      {!isOptimistic && m.deleted && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMessage(m.id, mine)}
                          className="text-[10px] text-rose-500 hover:text-rose-700 px-1 cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )
          ) : displayedGroupPosts.length === 0 ? (
            <div className="text-center text-xs text-slate-400 py-10">
              No messages in this group yet. Write the first post below!
            </div>
          ) : (
            displayedGroupPosts.map((p) => {
              const mine = p.authorUid === currentMember.id;
              return (
                <div key={p.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs shadow-sm space-y-1 ${
                      mine ? 'bg-indigo-600 text-white' : 'bg-white text-slate-900 border border-slate-200'
                    }`}
                  >
                    {!mine && <div className="text-[10px] font-extrabold text-indigo-700">{p.author}</div>}
                    {p.replyPreview && (
                      <div className="text-[10px] bg-black/10 px-2 py-1 rounded-lg">{p.replyPreview}</div>
                    )}
                    {p.sticker && <div className="text-base font-extrabold">{p.sticker}</div>}
                    {p.attachment?.kind === 'image' && (
                      <img src={p.attachment.url} alt={p.attachment.name} className="rounded-xl max-h-48 max-w-full object-cover" />
                    )}
                    {p.attachment?.kind === 'video' && (
                      <video src={p.attachment.url} controls className="rounded-xl max-h-48 max-w-full" />
                    )}
                    {p.attachment?.kind === 'audio' && (
                      <audio src={p.attachment.url} controls className="max-w-full h-8" />
                    )}
                    {p.attachment?.kind === 'document' && (
                      <a href={p.attachment.url} download={p.attachment.name} className="underline font-bold">
                        {p.attachment.name}
                      </a>
                    )}
                    {p.text && <div className={p.deleted ? 'italic opacity-70' : 'whitespace-pre-wrap break-words'}>{p.text}</div>}
                    <div className={`text-[9px] text-right ${mine ? 'text-indigo-200' : 'text-slate-400'}`}>
                      {new Date(p.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1 px-1">
                    {!p.deleted && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleToggleReaction(p.id, '❤️', p.reactions)}
                          className="text-[10px] text-slate-400 hover:text-rose-500 px-1 cursor-pointer"
                        >
                          ❤️ {(p.reactions?.['❤️'] || []).length || ''}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setReplyTarget({
                              id: p.id,
                              preview: `${p.author}: ${p.text.slice(0, 45)}`,
                              threadParentId: p.threadParentId || p.id,
                            })
                          }
                          className="text-[10px] text-slate-400 hover:text-blue-600 px-1 cursor-pointer"
                        >
                          Reply
                        </button>
                        {((selectedGroup?.adminIds || []).includes(currentMember.id) ||
                          isModeratorOrAboveRole(currentMember.role)) && (
                          <button
                            type="button"
                            onClick={() => void handleTogglePin(p.id, Boolean(p.pinned))}
                            className="text-[10px] text-slate-400 hover:text-amber-600 px-1 cursor-pointer"
                          >
                            {p.pinned ? 'Unpin' : 'Pin'}
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteMessage(p.id, mine)}
                      className="text-[10px] text-rose-500 hover:text-rose-700 px-1 cursor-pointer"
                    >
                      {p.deleted ? 'Remove' : 'Delete'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
          <div ref={listEndRef} />
        </div>

        {/* Forward Picker */}
        {forwardMsg && (
          <div className="p-2.5 bg-indigo-50 border-t border-indigo-200 text-xs flex items-center justify-between gap-2">
            <span className="font-bold text-indigo-950 truncate">Forward to:</span>
            <div className="flex gap-1 overflow-x-auto">
              {knownPeople.slice(0, 5).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={async () => {
                    await sendPrivateDirectMessage(currentMember.id, currentMember.fullName, p.id, {
                      text: forwardMsg.text,
                      forwardedFrom: forwardMsg.sender,
                    });
                    setForwardMsg(null);
                    setStatusFeedback(`Forwarded to ${p.fullName}`);
                  }}
                  className="bg-indigo-600 text-white text-[10px] font-bold px-2 py-1 rounded-lg shrink-0 cursor-pointer"
                >
                  {p.fullName}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setForwardMsg(null)} className="cursor-pointer font-bold">✕</button>
          </div>
        )}

        {/* Composer Notices */}
        {dmError && (
          <div className="px-3 py-1.5 bg-rose-50 border-t border-rose-200 text-[11px] text-rose-700 font-semibold flex items-center justify-between gap-2">
            <span>{dmError}</span>
            {micPermission !== 'granted' && (
              <button
                type="button"
                disabled={micRequesting}
                onClick={() => void requestMicrophoneAccess()}
                className="bg-rose-600 text-white text-[10px] font-extrabold px-2.5 py-1 rounded-lg shrink-0 cursor-pointer"
              >
                Allow Mic
              </button>
            )}
          </div>
        )}
        {micPermission !== 'granted' && (
          <div className="px-3 py-2 bg-amber-50 border-t border-amber-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <i className="fa-solid fa-microphone text-amber-600 text-xs shrink-0" />
              <span className="text-[11px] font-bold text-amber-950 truncate">
                {micPermission === 'denied'
                  ? 'Microphone blocked — unlock in browser & tap Allow'
                  : 'Microphone permission needed for Voice Notes & Calls'}
              </span>
            </div>
            <button
              type="button"
              disabled={micRequesting}
              onClick={() => void requestMicrophoneAccess()}
              className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-extrabold px-3 py-1.5 rounded-xl shrink-0 cursor-pointer shadow-sm"
            >
              {micRequesting ? 'Checking...' : 'Allow Microphone'}
            </button>
          </div>
        )}
        {replyTarget && (
          <div className="px-3 py-1.5 bg-blue-50 border-t border-blue-200 text-[11px] flex justify-between items-center">
            <span className="truncate text-blue-900">Replying to: <strong>{replyTarget.preview}</strong></span>
            <button type="button" onClick={() => setReplyTarget(null)} className="cursor-pointer font-bold ml-2">✕</button>
          </div>
        )}
        {pendingAttachment && (
          <div className="px-3 py-1.5 bg-emerald-50 border-t border-emerald-200 text-[11px] flex justify-between items-center">
            <span className="truncate font-bold text-emerald-900">
              Attached ({pendingAttachment.kind}): {pendingAttachment.name}
            </span>
            <button type="button" onClick={() => setPendingAttachment(null)} className="cursor-pointer font-bold ml-2">✕</button>
          </div>
        )}

        {/* Emoji / Stickers / GIF Bar */}
        {showEmojiBar && (
          <div className="p-2.5 border-t border-slate-200 bg-slate-50 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setComposerText((t) => `${t}${em}`)}
                  className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-sm cursor-pointer"
                >
                  {em}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STICKERS.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => void handleQuickStickerOrGif(st)}
                  className="bg-indigo-50 text-indigo-800 text-[11px] font-bold px-2.5 py-1 rounded-lg cursor-pointer"
                >
                  {st}
                </button>
              ))}
              {GIF_CARDS.map((g) => (
                <button
                  key={g.label}
                  type="button"
                  onClick={() => void handleQuickStickerOrGif(g.url)}
                  className="bg-amber-50 text-amber-800 text-[11px] font-bold px-2.5 py-1 rounded-lg cursor-pointer"
                >
                  GIF: {g.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Bottom Composer */}
        <div className="p-2.5 border-t border-slate-200 bg-white space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowEmojiBar((s) => !s)}
              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              title="Emoji, Stickers & GIFs"
            >
              😀
            </button>
            <label className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer flex items-center gap-1" title="Load Picture from Phone Gallery">
              <i className="fa-solid fa-images text-blue-600" />
              <span>Gallery</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handlePickFileOrPhoto(e, 'image')}
              />
            </label>
            <label className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer flex items-center gap-1" title="Attach Video, Audio, or File">
              <i className="fa-solid fa-paperclip text-indigo-600" />
              <span>File/Audio</span>
              <input
                type="file"
                accept="video/*,audio/*,.mp3,.m4a,.wav,.ogg,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const k = file.type.startsWith('video/')
                    ? 'video'
                    : file.type.startsWith('audio/')
                    ? 'audio'
                    : 'document';
                  void handlePickFileOrPhoto(e, k);
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => void toggleVoiceRecording()}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer flex items-center gap-1 ${
                recordingAudio
                  ? 'bg-rose-600 text-white animate-pulse'
                  : micPermission === 'granted'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-slate-100 text-slate-700'
              }`}
              title="Record Voice Note"
            >
              <i className="fa-solid fa-microphone" />
              <span>{recordingAudio ? 'Stop' : 'Voice'}</span>
            </button>
            <button
              type="button"
              disabled={micRequesting}
              onClick={() => void requestMicrophoneAccess()}
              className={`px-2 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer flex items-center gap-1 ${
                micPermission === 'granted'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
              }`}
              title="Press to give Microphone Permission"
            >
              <i className={`fa-solid ${micPermission === 'granted' ? 'fa-check-circle' : 'fa-microphone-lines'}`} />
              <span>{micPermission === 'granted' ? 'Mic On' : 'Give Mic Access'}</span>
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={composerText}
              onChange={(e) => {
                setComposerText(e.target.value);
                if (channelType === 'dm' && selectedPeer) {
                  void setDmTyping(currentMember.id, selectedPeer.id, e.target.value.length > 0);
                  if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
                  typingTimeoutRef.current = window.setTimeout(() => {
                    void setDmTyping(currentMember.id, selectedPeer.id, false);
                  }, 2500);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={editingMsg ? 'Edit message...' : 'Write a message...'}
              className="flex-1 min-w-0 border border-slate-300 rounded-xl px-3 py-2 text-xs outline-none focus:border-blue-500"
            />
            {editingMsg && (
              <button
                type="button"
                onClick={() => {
                  setEditingMsg(null);
                  setComposerText('');
                }}
                className="px-2.5 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              disabled={sending}
              onClick={() => void handleSend()}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer shrink-0"
            >
              {editingMsg ? 'Save' : 'Send'}
            </button>
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
}