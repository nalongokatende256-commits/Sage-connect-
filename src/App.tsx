import React, {
  Component,
  ErrorInfo,
  lazy,
  ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, googleProvider } from './firebase';
import {
  clearMyLiveLocation,
  currentFirebaseToken,
  ensureUserProfileDocs,
  listUserOrgMemberships,
  loadOrganizationWorkspace,
  saveSharedWorkspaceData,
  saveUserPrivatePrefs,
  subscribeIncomingCalls,
  subscribeMyDirectThreadUpdates,
  updateMemberProfileInFirestore,
  updateMyPresenceHeartbeat,
  upsertMyLiveLocation,
} from './firestoreService';
import {
  ActiveModalType,
  AppNotificationItem,
  CallMode,
  CallSession,
  CollectionDocument,
  CompanyInfo,
  CompanyWorkspace,
  DocBlock,
  MemberPreferences,
  MemberProfile,
  PresenceStatus,
  UserOrgMembership,
} from './types';
import {
  clearGuestSession,
  createOrLoadGuestWorkspace,
  emptyWorkspace,
  fetchGuestApiToken,
  GUEST_SESSION_KEY,
  playUiChime,
  rememberAccount,
  requestBrowserNotifications,
  saveGuestWorkspace,
  sendBrowserNotification,
} from './storage';
import AuthPortal from './components/AuthPortal';
import BoardOverlay from './components/BoardOverlay';
import DashboardModals from './components/DashboardModals';
import VideoCallOverlay from './components/VideoCallOverlay';
import {
  BinanceTileIcon,
  DockBroadcastIcon,
  DockExcelIcon,
  DockFilesIcon,
  DockHomeIcon,
  DockMessageIcon,
  GearGradientIcon,
  HomeWaveBackground,
  MailGradientIcon,
  MenuGradientIcon,
  NetworkTileIcon,
  SageAiTileIcon,
  SageCircuitMark,
  ShareGradientIcon,
  TasksTileIcon,
  UserGuideTileIcon,
  WorkspaceTileIcon,
} from './components/HomeVisuals';

const CollectionsSpace = lazy(() => import('./components/CollectionsSpace'));

const PRESENCE_DOT_COLORS: Record<PresenceStatus, string> = {
  online: '#10b981',
  away: '#f59e0b',
  busy: '#ef4444',
  offline: '#94a3b8',
};

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected error' };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Handled cleanly by fallback screen
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="app-screen justify-center items-center text-center gap-4">
          <h2 className="text-lg font-extrabold text-slate-900">Something went wrong</h2>
          <p className="text-xs text-slate-600 px-4">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="bg-blue-600 text-white text-xs font-bold px-5 py-2.5 rounded-xl cursor-pointer"
          >
            Reload App
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [secretSessionToken, setSecretSessionToken] = useState<string | null>(null);
  const [isGuest, setIsGuest] = useState(false);
  const [company, setCompany] = useState<CompanyInfo | null>(null);
  const [currentMember, setCurrentMember] = useState<MemberProfile | null>(null);
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [allOrgs, setAllOrgs] = useState<UserOrgMembership[]>([]);
  const [workspace, setWorkspace] = useState<CompanyWorkspace>(() => emptyWorkspace());
  const [myPrefs, setMyPrefs] = useState<MemberPreferences>({
    systemActive: true,
    soundEnabled: true,
    compactMode: false,
    showPresence: true,
    presenceStatus: 'online',
  });
  const [activeDocId, setActiveDocId] = useState<string>('');
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  // Local profile avatar picture from phone gallery
  const [localPhotoUrl, setLocalPhotoUrl] = useState<string | null>(null);

  // Notifications
  const [notifications, setNotifications] = useState<AppNotificationItem[]>([]);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [notifBannerDismissed, setNotifBannerDismissed] = useState(false);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const dmTimestampMapRef = useRef<Record<string, number>>({});
  const notifiedVersusIdsRef = useRef<Set<string>>(new Set());
  const [incomingVersusInvites, setIncomingVersusInvites] = useState<
    {
      id: string;
      roomId: string;
      roomTitle: string;
      inviteCode: string;
      fromUserId: string;
      fromName: string;
      fromUsername: string;
      fromColor: string;
      toUsername: string;
    }[]
  >([]);
  const [pendingWorkspaceRoomId, setPendingWorkspaceRoomId] = useState<string | null>(null);
  const [versusRespondingId, setVersusRespondingId] = useState<string | null>(null);

  // UI overlays
  const [boardOpen, setBoardOpen] = useState(false);
  const [activeBoardId, setActiveBoardId] = useState<number | null>(null);
  const [activeModal, setActiveModal] = useState<ActiveModalType>(null);
  const [modalHistory, setModalHistory] = useState<{ modal: ActiveModalType; peerId: string | null }[]>([]);
  const [quickChatPeerId, setQuickChatPeerId] = useState<string | null>(null);
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const [widgetTrigger, setWidgetTrigger] = useState<'excel' | 'chart' | 'calendar' | null>(null);
  const [shareToast, setShareToast] = useState<string | null>(null);
  const [outgoingCallTarget, setOutgoingCallTarget] = useState<{
    peer: MemberProfile;
    mode: CallMode;
  } | null>(null);
  const [incomingCall, setIncomingCall] = useState<CallSession | null>(null);
  const [swCallAction, setSwCallAction] = useState<{
    callId: string;
    action: 'answer' | 'decline';
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const callAction = params.get('callAction');
    const callId = params.get('callId');
    if ((callAction === 'answer' || callAction === 'decline') && callId) {
      return { callId, action: callAction };
    }
    return null;
  });

  // Google Maps quota / GPS live location state
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [myCoords, setMyCoords] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const [gpsPermission, setGpsPermission] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('prompt');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const lastLocPublishRef = useRef<{ ts: number; lat: number; lng: number } | null>(null);

  const lastSwNotifCallIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const activeModalRef = useRef<ActiveModalType>(null);
  activeModalRef.current = activeModal;

  useEffect(() => {
    const onQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    let active = true;
    let permStatus: PermissionStatus | null = null;
    const sync = () => {
      if (active && permStatus) {
        setGpsPermission(permStatus.state);
      }
    };
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((status) => {
          if (!active) return;
          permStatus = status;
          setGpsPermission(status.state);
          status.addEventListener?.('change', sync);
        })
        .catch(() => {
          if (active) setGpsPermission('unknown');
        });
    } else {
      setGpsPermission('unknown');
    }
    return () => {
      active = false;
      permStatus?.removeEventListener?.('change', sync);
    };
  }, []);

  const pushNotification = useCallback(
    (item: Omit<AppNotificationItem, 'createdAt' | 'read'>, triggerDesktop = true) => {
      if (notifiedIdsRef.current.has(item.id)) return;
      notifiedIdsRef.current.add(item.id);
      const entry: AppNotificationItem = {
        ...item,
        createdAt: new Date().toISOString(),
        read: false,
      };
      setNotifications((prev) => [entry, ...prev].slice(0, 40));
      if (triggerDesktop) {
        sendBrowserNotification(item.title, item.body, {
          tag: item.peerId ? `sage-dm-${item.peerId}` : `sage-notif-${item.kind}`,
          peerId: item.peerId,
        });
        playUiChime(myPrefs.soundEnabled, 880);
      }
    },
    [myPrefs.soundEnabled]
  );

  // Sync local profile avatar from phone gallery when currentMember changes
  useEffect(() => {
    if (!currentMember?.id) {
      setLocalPhotoUrl(null);
      return;
    }
    try {
      setLocalPhotoUrl(localStorage.getItem(`sage_connect_avatar_${currentMember.id}`));
    } catch {
      setLocalPhotoUrl(null);
    }
  }, [currentMember?.id]);

  const handleUpdateLocalPhoto = useCallback(
    (url: string | null) => {
      if (!currentMember?.id) return;
      try {
        if (url) {
          localStorage.setItem(`sage_connect_avatar_${currentMember.id}`, url);
        } else {
          localStorage.removeItem(`sage_connect_avatar_${currentMember.id}`);
        }
      } catch {
        // Ignore storage quota issues
      }
      setLocalPhotoUrl(url);
    },
    [currentMember?.id]
  );

  const loadWorkspace = useCallback(async (orgId: string, user: User) => {
    setLoadingWorkspace(true);
    try {
      const [data, orgRefs] = await Promise.all([
        loadOrganizationWorkspace(orgId, user),
        listUserOrgMemberships(user.uid).catch(() => []),
      ]);
      setIsGuest(false);
      setCompany(data.org);
      setCurrentMember(data.currentMember);
      setMembers(data.members);
      setWorkspace(data.workspace);
      setMyPrefs(data.myPrefs);
      if (orgRefs.length > 0) setAllOrgs(orgRefs);
      setActiveDocId((prev) => {
        if (prev && data.workspace.documents.some((d) => d.id === prev)) return prev;
        return data.workspace.documents[0]?.id || '';
      });
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  const enterGuestWorkspace = useCallback((guestName?: string) => {
    const { session, workspace: guestWs } = createOrLoadGuestWorkspace(guestName);
    setIsGuest(true);
    setCompany(session.company);
    setCurrentMember(session.member);
    setMembers([session.member]);
    setAllOrgs([
      {
        orgId: session.company.id,
        orgName: session.company.name,
        industry: session.company.industry,
        role: 'Member',
        position: session.member.position,
      },
    ]);
    setWorkspace(guestWs);
    setMyPrefs(session.prefs);
    setActiveDocId(guestWs.documents[0]?.id || '');
    setAuthReady(true);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        // Restore persistent Secret ID / company session cookie automatically until explicit logout
        try {
          const resp = await fetch('/api/auth/me', {
            method: 'GET',
            credentials: 'include',
            headers: { 'X-Requested-With': 'SageConnect' },
          });
          if (resp.ok) {
            const data = (await resp.json().catch(() => ({}))) as {
              token?: string;
              company?: CompanyInfo;
              member?: MemberProfile;
              members?: MemberProfile[];
            };
            if (data.token && data.company && data.member) {
              clearGuestSession();
              setIsGuest(false);
              setSecretSessionToken(data.token);
              setCompany(data.company);
              setCurrentMember(data.member);
              setMembers(Array.isArray(data.members) && data.members.length > 0 ? data.members : [data.member]);
              setAllOrgs([
                {
                  orgId: data.company.id,
                  orgName: data.company.name,
                  industry: data.company.industry,
                  role: data.member.role,
                  position: data.member.position,
                },
              ]);
              setAuthReady(true);
              return;
            }
          }
        } catch {
          // Offline or no persistent cookie session; fall through to guest check
        }
        // Resume existing guest session automatically if one is active in localStorage
        const hasSavedGuest = Boolean(localStorage.getItem(GUEST_SESSION_KEY));
        if (hasSavedGuest) {
          enterGuestWorkspace();
          return;
        }
        setIsGuest(false);
        setSecretSessionToken(null);
        setCompany(null);
        setCurrentMember(null);
        setMembers([]);
        setAllOrgs([]);
        setWorkspace(emptyWorkspace());
        setAuthReady(true);
        return;
      }

      clearGuestSession();
      setIsGuest(false);
      rememberAccount({
        uid: user.uid,
        displayName: user.displayName || user.email?.split('@')[0] || 'Member',
        email: user.email || '',
        provider: user.providerData.some((p) => p.providerId === 'google.com') ? 'google' : 'password',
        lastUsedAt: new Date().toISOString(),
      });

      try {
        const [orgRefs, userSnap] = await Promise.all([
          listUserOrgMemberships(user.uid).catch(() => []),
          getDoc(doc(db, 'users', user.uid)).catch(() => null),
        ]);
        setAllOrgs(orgRefs);
        const preferredOrgId = userSnap?.exists() ? String(userSnap.data()?.activeOrgId || '') : '';
        const targetOrgId =
          orgRefs.find((o) => o.orgId === preferredOrgId)?.orgId || orgRefs[0]?.orgId || '';

        if (targetOrgId && (user.emailVerified || user.providerData.some((p) => p.providerId === 'google.com'))) {
          await loadWorkspace(targetOrgId, user);
        }
      } catch {
        // User will pick/create org in AuthPortal
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, [enterGuestWorkspace, loadWorkspace]);

  // Load caller's global @username and poll incoming Versus Mode invite notifications everywhere
  useEffect(() => {
    if (!currentMember || !company || isGuest) return;
    let active = true;
    const syncUsernameAndInbox = async () => {
      try {
        const token = await getEffectiveToken();
        const headers: Record<string, string> = {
          'X-Requested-With': 'SageConnect',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        };
        if (!currentMember.username) {
          const uResp = await fetch('/api/usernames/me', { credentials: 'include', headers });
          if (uResp.ok) {
            const uData = (await uResp.json().catch(() => ({}))) as { username?: string | null };
            if (active && uData.username) {
              setCurrentMember((prev) => (prev ? { ...prev, username: uData.username! } : prev));
            }
          }
        }
        const resp = await fetch('/api/versus-invites/inbox', { credentials: 'include', headers });
        if (!resp.ok || !active) return;
        const data = (await resp.json().catch(() => ({}))) as {
          invites?: {
            id: string;
            roomId: string;
            roomTitle: string;
            inviteCode: string;
            fromUserId: string;
            fromName: string;
            fromUsername: string;
            fromColor: string;
            toUsername: string;
          }[];
        };
        const list = Array.isArray(data.invites) ? data.invites : [];
        setIncomingVersusInvites(list);
        for (const inv of list) {
          if (!notifiedVersusIdsRef.current.has(inv.id)) {
            notifiedVersusIdsRef.current.add(inv.id);
            playUiChime(myPrefs.soundEnabled, 920);
            sendBrowserNotification(
              `Versus Invite from @${inv.fromUsername}`,
              `${inv.fromName} invited you to "${inv.roomTitle}". Tap to accept and enter!`
            );
            setNotifications((prev) => [
              {
                id: `vi_${inv.id}`,
                kind: 'message',
                title: `Versus Invite from @${inv.fromUsername}`,
                body: `Invited you to "${inv.roomTitle}"`,
                createdAt: new Date().toISOString(),
                read: false,
              },
              ...prev.slice(0, 39),
            ]);
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    };
    void syncUsernameAndInbox();
    const id = window.setInterval(() => void syncUsernameAndInbox(), 4000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [currentMember?.id, currentMember?.username, company?.id, isGuest, myPrefs.soundEnabled]);

  const handleRespondVersusInvite = async (inviteId: string, decision: 'accept' | 'decline') => {
    setVersusRespondingId(inviteId);
    try {
      const token = await getEffectiveToken();
      const resp = await fetch(`/api/versus-invites/${inviteId}/respond`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SageConnect',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ decision }),
      });
      const data = (await resp.json().catch(() => ({}))) as { room?: { id: string } };
      setIncomingVersusInvites((prev) => prev.filter((x) => x.id !== inviteId));
      if (resp.ok && decision === 'accept' && data.room?.id) {
        setPendingWorkspaceRoomId(data.room.id);
        setActiveModal('workspace');
        playUiChime(myPrefs.soundEnabled, 980);
      }
    } catch {
      // Leave user in app gracefully
    } finally {
      setVersusRespondingId(null);
    }
  };

  // Receive Answer / Decline events from background Service Worker notifications
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; action?: string; callId?: string; peerId?: string }
        | undefined;
      if (
        data?.type === 'SAGE_CALL_ACTION' &&
        (data.action === 'answer' || data.action === 'decline') &&
        data.callId
      ) {
        setSwCallAction({ callId: data.callId, action: data.action });
      } else if (data?.type === 'SAGE_OPEN_CHAT') {
        setQuickChatPeerId(data.peerId || null);
        setActiveModal('messages');
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const openChatPeer = params.get('openChat');
      if (openChatPeer !== null) {
        setQuickChatPeerId(openChatPeer || null);
        setActiveModal('messages');
      }
    }
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  // Keep live online/away/offline presence updated so callers know if recipient is offline
  useEffect(() => {
    if (isGuest || !firebaseUser || !company) return;
    const uid = firebaseUser.uid;
    const orgId = company.id;
    const setVisiblePresence = () => {
      const nextStatus: PresenceStatus = document.hidden
        ? 'away'
        : myPrefs.systemActive
        ? 'online'
        : 'away';
      void updateMyPresenceHeartbeat(uid, orgId, nextStatus);
    };
    const setOfflinePresence = () => {
      void updateMyPresenceHeartbeat(uid, orgId, 'offline');
    };

    setVisiblePresence();
    const intervalId = window.setInterval(setVisiblePresence, 120_000);
    document.addEventListener('visibilitychange', setVisiblePresence);
    window.addEventListener('pagehide', setOfflinePresence);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', setVisiblePresence);
      window.removeEventListener('pagehide', setOfflinePresence);
    };
  }, [isGuest, firebaseUser, company, myPrefs.systemActive]);

  const publishCoords = useCallback(
    (lat: number, lng: number, accuracy?: number, force = false) => {
      setMyCoords({ lat, lng, accuracy });
      if (
        isGuest ||
        !firebaseUser ||
        !company ||
        !currentMember ||
        !myPrefs.systemActive ||
        myPrefs.locationSharingEnabled === false
      ) {
        return;
      }
      const now = Date.now();
      const prev = lastLocPublishRef.current;
      const movedEnough =
        !prev ||
        Math.abs(prev.lat - lat) > 0.0001 ||
        Math.abs(prev.lng - lng) > 0.0001;
      if (!force && prev && !movedEnough && now - prev.ts < 8000) {
        return;
      }
      lastLocPublishRef.current = { ts: now, lat, lng };
      void upsertMyLiveLocation(firebaseUser, {
        displayName: currentMember.fullName,
        initials: currentMember.initials,
        color: currentMember.color || '#3b82f6',
        orgId: company.id,
        lat,
        lng,
        accuracy,
      }).catch(() => undefined);
    },
    [isGuest, firebaseUser, company, currentMember, myPrefs.systemActive, myPrefs.locationSharingEnabled]
  );

  const requestPhoneLocation = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Phone location (GPS) is not supported on this browser.');
      return;
    }
    setGpsError(null);
    await new Promise<void>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGpsPermission('granted');
          setGpsError(null);
          publishCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, true);
          resolve();
        },
        (err) => {
          if (err.code === 1) {
            setGpsPermission('denied');
            setGpsError('Location permission blocked. Allow Location in your browser site settings, then tap Allow Phone Location.');
          } else {
            setGpsError(err.message || 'Unable to read phone GPS location right now.');
          }
          resolve();
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 }
      );
    });
  }, [publishCoords]);

  // Live GPS watch synced strictly to System On + Location Sharing; removes Firestore pin immediately when turned off
  useEffect(() => {
    const sharingWanted = Boolean(myPrefs.systemActive && (myPrefs.locationSharingEnabled ?? true));

    if (!isGuest && firebaseUser && !sharingWanted) {
      lastLocPublishRef.current = null;
      void clearMyLiveLocation(firebaseUser.uid);
      return;
    }

    if (!sharingWanted || gpsPermission !== 'granted') {
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError(null);
        publishCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      (err) => {
        if (err.code === 1) {
          setGpsPermission('denied');
          if (!isGuest && firebaseUser) {
            void clearMyLiveLocation(firebaseUser.uid);
          }
        }
      },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 15000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [
    isGuest,
    firebaseUser,
    myPrefs.systemActive,
    myPrefs.locationSharingEnabled,
    gpsPermission,
    publishCoords,
  ]);

  // Listen globally for incoming 1-to-1 video/voice calls across any organization
  useEffect(() => {
    if (isGuest || !firebaseUser || !company) {
      setIncomingCall(null);
      document.title = 'Sage Connect';
      return;
    }
    const unsub = subscribeIncomingCalls(firebaseUser.uid, (calls) => {
      const nextCall = calls[0] || null;
      setIncomingCall(nextCall);
      if (nextCall) {
        document.title = `Incoming Call · ${nextCall.callerName} | Sage Connect`;
        pushNotification(
          {
            id: `call-${nextCall.id}`,
            title: `Incoming ${nextCall.mode === 'video' ? 'Video' : 'Voice'} Call`,
            body: `${nextCall.callerName} is calling you on Sage Connect`,
            kind: 'call',
            targetModal: 'messages',
            peerId: nextCall.callerUid,
          },
          false
        );
        if (lastSwNotifCallIdRef.current !== nextCall.id) {
          lastSwNotifCallIdRef.current = nextCall.id;
          if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && Notification.permission === 'granted') {
            void navigator.serviceWorker.ready
              .then((reg) => {
                reg.active?.postMessage({
                  type: 'SHOW_CALL_NOTIFICATION',
                  callId: nextCall.id,
                  title: `${nextCall.callerName} is calling...`,
                  body: `Sage Connect · Incoming ${nextCall.mode === 'video' ? 'Video' : 'Voice'} Call`,
                  mode: nextCall.mode,
                  callerUid: nextCall.callerUid,
                });
              })
              .catch(() => {
                sendBrowserNotification(
                  `Incoming ${nextCall.mode === 'video' ? 'Video' : 'Voice'} Call`,
                  `${nextCall.callerName} is calling you on Sage Connect`
                );
              });
          } else {
            sendBrowserNotification(
              `Incoming ${nextCall.mode === 'video' ? 'Video' : 'Voice'} Call`,
              `${nextCall.callerName} is calling you on Sage Connect`
            );
          }
        }
      } else {
        document.title = 'Sage Connect';
        const prevId = lastSwNotifCallIdRef.current;
        if (prevId) {
          lastSwNotifCallIdRef.current = null;
          if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            void navigator.serviceWorker.ready
              .then((reg) => {
                reg.active?.postMessage({
                  type: 'CLOSE_CALL_NOTIFICATION',
                  callId: prevId,
                });
              })
              .catch(() => undefined);
          }
        }
      }
    });
    return unsub;
  }, [isGuest, firebaseUser, company, pushNotification]);

  // Listen globally for new DM thread activity -> fire real notifications
  useEffect(() => {
    if (isGuest || !firebaseUser || !company) {
      dmTimestampMapRef.current = {};
      return;
    }
    let initialized = false;
    const unsub = subscribeMyDirectThreadUpdates(firebaseUser.uid, (threads) => {
      if (!initialized) {
        for (const t of threads) {
          dmTimestampMapRef.current[t.threadId] = t.updatedAtMs;
        }
        initialized = true;
        return;
      }
      for (const t of threads) {
        const prevMs = dmTimestampMapRef.current[t.threadId] || 0;
        if (t.updatedAtMs > prevMs) {
          dmTimestampMapRef.current[t.threadId] = t.updatedAtMs;
          const peer = members.find((m) => m.id === t.peerUid);
          if (activeModalRef.current !== 'messages' || document.hidden) {
            pushNotification({
              id: `dm-${t.threadId}-${t.updatedAtMs}`,
              title: `${peer?.fullName || 'New Message'}`,
              body: t.lastMessagePreview || 'Sent you a message',
              kind: 'message',
              targetModal: 'messages',
              peerId: t.peerUid,
            });
          }
        }
      }
    });
    return unsub;
  }, [isGuest, firebaseUser, company, members, pushNotification]);

  // Surface task deadlines due today/tomorrow & recent announcements in Notification Center
  useEffect(() => {
    if (!company) return;
    const todayStr = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = tomorrow.toISOString().slice(0, 10);

    for (const t of workspace.tasks) {
      if (!t.done && t.due && t.due <= tomorrowStr) {
        pushNotification(
          {
            id: `due-task-${t.id}-${t.due}`,
            title: t.due < todayStr ? 'Overdue Task' : 'Upcoming Task Deadline',
            body: `${t.title} (${t.due}) · Assigned to ${t.assigneeName}`,
            kind: 'deadline',
            targetModal: 'tasks',
          },
          false
        );
      }
    }
    for (const ev of workspace.events) {
      if (ev.date && ev.date >= todayStr && ev.date <= tomorrowStr) {
        pushNotification(
          {
            id: `ev-${ev.id}-${ev.date}`,
            title: ev.date === todayStr ? 'Event Today' : 'Event Tomorrow',
            body: `${ev.title}${ev.startTime ? ` at ${ev.startTime}` : ''}${ev.location ? ` · ${ev.location}` : ''}`,
            kind: 'deadline',
            targetModal: 'calendar',
          },
          false
        );
      }
    }
    for (const ann of workspace.announcements.slice(0, 3)) {
      pushNotification(
        {
          id: `ann-${ann.id}`,
          title: `Announcement: ${ann.title}`,
          body: `${ann.author}: ${ann.message}`,
          kind: 'announcement',
          targetModal: 'teams',
        },
        false
      );
    }
  }, [company, workspace.tasks, workspace.events, workspace.announcements, pushNotification]);

  const scheduleSharedSave = useCallback((orgId: string, next: CompanyWorkspace) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void saveSharedWorkspaceData(orgId, next).catch(() => undefined);
    }, 350);
  }, []);

  const updateWorkspace = useCallback(
    (updater: (prev: CompanyWorkspace) => CompanyWorkspace) => {
      setWorkspace((prev) => {
        const next = updater(prev);
        if (isGuest && company && currentMember) {
          saveGuestWorkspace(
            {
              guestName: currentMember.fullName,
              company,
              member: currentMember,
              prefs: myPrefs,
            },
            next
          );
        } else if (company?.id) {
          scheduleSharedSave(company.id, next);
        }
        return next;
      });
    },
    [isGuest, company, currentMember, myPrefs, scheduleSharedSave]
  );

  const handleRefreshWorkspace = useCallback(async () => {
    if (!isGuest && company?.id && firebaseUser) {
      await loadWorkspace(company.id, firebaseUser);
    }
  }, [isGuest, company?.id, firebaseUser, loadWorkspace]);

  const handleSwitchOrg = useCallback(
    async (orgId: string) => {
      if (isGuest || !firebaseUser) return;
      await loadWorkspace(orgId, firebaseUser);
      playUiChime(myPrefs.soundEnabled, 740);
    },
    [isGuest, firebaseUser, loadWorkspace, myPrefs.soundEnabled]
  );

  const getEffectiveToken = useCallback(async (): Promise<string | null> => {
    if (secretSessionToken) {
      return secretSessionToken;
    }
    if (isGuest) {
      return fetchGuestApiToken(currentMember?.fullName || 'Guest User');
    }
    return currentFirebaseToken();
  }, [secretSessionToken, isGuest, currentMember?.fullName]);

  const handleEnableBrowserNotifs = useCallback(async () => {
    const res = await requestBrowserNotifications();
    setNotifPermission(res);
    if (res === 'granted') {
      sendBrowserNotification('Sage Connect Notifications Active', 'You will receive alerts for messages, calls & deadlines.');
    }
  }, []);

  const upcomingDeadlines = useMemo(() => {
    const taskItems = workspace.tasks
      .filter((t) => !t.done && t.due)
      .map((t) => ({
        id: `t-${t.id}`,
        title: t.title,
        date: t.due,
        kind: 'deadline' as const,
      }));
    const eventItems = workspace.events.map((e) => ({
      id: `e-${e.id}`,
      title: e.title,
      date: e.date,
      kind: 'event' as const,
    }));
    return [...taskItems, ...eventItems].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  }, [workspace.tasks, workspace.events]);

  if (!authReady) {
    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center text-white text-sm font-bold">
        Loading Workspace...
      </div>
    );
  }

  if ((!firebaseUser && !isGuest && !secretSessionToken) || !company || !currentMember) {
    return (
      <AppErrorBoundary>
        <AuthPortal
          firebaseUser={firebaseUser}
          onEnterGuest={(guestName) => enterGuestWorkspace(guestName)}
          onSecretIdSession={({ token, org, member }) => {
            clearGuestSession();
            setIsGuest(false);
            setSecretSessionToken(token);
            setCompany(org);
            setCurrentMember(member);
            setMembers([member]);
            setAllOrgs([
              {
                orgId: org.id,
                orgName: org.name,
                industry: org.industry,
                role: member.role,
                position: member.position,
              },
            ]);
            setWorkspace(emptyWorkspace());
          }}
          onOrgSelected={async ({ org, member, allOrgs: orgList }) => {
            clearGuestSession();
            setIsGuest(false);
            setSecretSessionToken(null);
            setCompany(org);
            setCurrentMember(member);
            setAllOrgs(orgList);
            if (auth.currentUser) {
              await loadWorkspace(org.id, auth.currentUser).catch(() => undefined);
            }
          }}
        />
      </AppErrorBoundary>
    );
  }

  const updatePrefs = (patch: Partial<MemberPreferences>) => {
    if (typeof patch.systemActive === 'boolean') {
      playUiChime(myPrefs.soundEnabled, patch.systemActive ? 820 : 440);
    }
    setMyPrefs((prev) => {
      const next = { ...prev, ...patch };
      if (isGuest && company && currentMember) {
        saveGuestWorkspace(
          { guestName: currentMember.fullName, company, member: currentMember, prefs: next },
          workspace
        );
      } else if (firebaseUser) {
        void saveUserPrivatePrefs(firebaseUser.uid, patch).catch(() => undefined);
      }
      return next;
    });
  };

  const openModal = (modal: ActiveModalType, peerId: string | null = null) => {
    playUiChime(myPrefs.soundEnabled, 640);
    if (activeModal && activeModal !== modal) {
      setModalHistory((prev) => [...prev.slice(-15), { modal: activeModal, peerId: quickChatPeerId }]);
    } else if (!activeModal) {
      setModalHistory([]);
    }
    setQuickChatPeerId(peerId);
    setActiveModal(modal);
    if (modal === 'notifications') {
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    }
  };

  const createDocument = (
    title = 'Untitled Document',
    initialHtml = '',
    initialBlocks: DocBlock[] = []
  ): CollectionDocument => {
    const created: CollectionDocument = {
      id: `doc-${Date.now()}`,
      title,
      contentHtml: initialHtml,
      blocks: initialBlocks,
      updatedAt: new Date().toISOString(),
    };
    updateWorkspace((w) => ({
      ...w,
      documents: [created, ...w.documents],
    }));
    setActiveDocId(created.id);
    return created;
  };

  const openCollections = (
    docId?: string,
    trigger: 'excel' | 'chart' | 'calendar' | null = null
  ) => {
    playUiChime(myPrefs.soundEnabled, 740);
    if (docId) {
      setActiveDocId(docId);
    } else if (workspace.documents.length === 0) {
      createDocument(`${company.name} Workspace Doc`);
    } else if (!activeDocId) {
      setActiveDocId(workspace.documents[0].id);
    }
    setWidgetTrigger(trigger);
    setCollectionsOpen(true);
  };

  const updateDocument = (updated: CollectionDocument) => {
    updateWorkspace((w) => ({
      ...w,
      documents: w.documents.map((d) => (d.id === updated.id ? updated : d)),
    }));
  };

  const toggleSystemSwitch = () => {
    const nextActive = !myPrefs.systemActive;
    const nextPresence: PresenceStatus = nextActive ? 'online' : 'away';
    updatePrefs({ systemActive: nextActive, presenceStatus: nextPresence });
    if (!isGuest && firebaseUser) {
      if (!nextActive) {
        lastLocPublishRef.current = null;
        void clearMyLiveLocation(firebaseUser.uid);
      }
      void updateMemberProfileInFirestore(firebaseUser, company.id, {
        fullName: currentMember.fullName,
        phone: currentMember.phone || '',
        bio: currentMember.bio || '',
        color: currentMember.color,
        presence: nextPresence,
      }).catch(() => undefined);
    }
  };

  const signOut = async () => {
    if (!isGuest && firebaseUser) {
      await clearMyLiveLocation(firebaseUser.uid).catch(() => undefined);
      await updateMyPresenceHeartbeat(firebaseUser.uid, company?.id, 'offline').catch(() => undefined);
    }
    clearGuestSession();
    setIsGuest(false);
    setSecretSessionToken(null);
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'SageConnect' },
    }).catch(() => undefined);
    await firebaseSignOut(auth).catch(() => undefined);
    setCompany(null);
    setCurrentMember(null);
    setMembers([]);
    setAllOrgs([]);
    setWorkspace(emptyWorkspace());
    setActiveModal(null);
    setBoardOpen(false);
    setActiveBoardId(null);
    setCollectionsOpen(false);
  };

  const handleSwitchGoogleAccount = async () => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      clearGuestSession();
      setIsGuest(false);
      await ensureUserProfileDocs(cred.user);
      const orgRefs = await listUserOrgMemberships(cred.user.uid).catch(() => []);
      setAllOrgs(orgRefs);
      if (orgRefs.length > 0) {
        await loadWorkspace(orgRefs[0].orgId, cred.user);
      } else {
        setCompany(null);
        setCurrentMember(null);
      }
      setActiveModal(null);
    } catch {
      // Cancelled popup or network error
    }
  };

  const unreadNotifCount = notifications.filter((n) => !n.read).length;
  const doneTasksCount = workspace.tasks.filter((t) => t.done).length;
  const taskProgressPct =
    workspace.tasks.length > 0 ? Math.round((doneTasksCount / workspace.tasks.length) * 100) : 0;

  const handleShareApp = async () => {
    playUiChime(myPrefs.soundEnabled, 660);
    const shareUrl = window.location.origin;
    const shareData = {
      title: 'Sage Connect',
      text: `Join ${company.name} on Sage Connect`,
      url: shareUrl,
    };
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share(shareData);
        return;
      }
    } catch {
      // User cancelled share sheet or browser declined native share
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareToast('Link copied');
    } catch {
      setShareToast('Ready to share');
    }
    window.setTimeout(() => setShareToast(null), 2000);
  };

  return (
    <AppErrorBoundary>
      <div className="app-screen">
        <HomeWaveBackground />

        {shareToast && (
          <div className="absolute top-16 right-4 z-50 bg-slate-900/90 text-white text-[11px] font-bold px-3 py-1.5 rounded-full shadow-lg pointer-events-none">
            {shareToast}
          </div>
        )}

        {/* GLOBAL FLOATING VERSUS INVITE NOTIFICATION BANNER */}
        {incomingVersusInvites.length > 0 && (
          <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[5000] w-[calc(100%-24px)] max-w-[440px] rounded-2xl bg-[#0f172a]/98 border-2 border-blue-500 shadow-[0_14px_40px_rgba(37,99,235,0.45)] p-3.5 text-white flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span
                className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-black text-white shrink-0 ring-2 ring-sky-400"
                style={{ background: incomingVersusInvites[0].fromColor || '#2563eb' }}
              >
                <i className="fa-solid fa-people-arrows" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-black text-sky-300 truncate">
                  Versus Invite from @{incomingVersusInvites[0].fromUsername}
                </div>
                <div className="text-[11px] font-bold text-white truncate">
                  {incomingVersusInvites[0].roomTitle}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={versusRespondingId === incomingVersusInvites[0].id}
                onClick={() => void handleRespondVersusInvite(incomingVersusInvites[0].id, 'accept')}
                className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-black cursor-pointer"
              >
                Accept
              </button>
              <button
                type="button"
                disabled={versusRespondingId === incomingVersusInvites[0].id}
                onClick={() => void handleRespondVersusInvite(incomingVersusInvites[0].id, 'decline')}
                className="px-2.5 py-2 rounded-xl bg-rose-600/85 hover:bg-rose-500 text-white text-[11px] font-extrabold cursor-pointer"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        {gmpQuotaExceeded && (
          <div className="relative z-40 mb-1.5 bg-amber-50 border border-amber-300 text-amber-950 px-3 py-2 rounded-xl text-[11px] flex items-center justify-between gap-2 shrink-0">
            <span className="font-semibold">
              Maps Preview Limit Reached — refresh shortly or set your own Google Maps API key.
            </span>
            <button
              type="button"
              onClick={() => setGmpQuotaExceeded(false)}
              className="font-extrabold text-amber-900 cursor-pointer shrink-0"
            >
              ✕
            </button>
          </div>
        )}
        <BoardOverlay
          boardOpen={boardOpen}
          onCloseBoard={() => setBoardOpen(false)}
          activeBoardId={activeBoardId}
          onSelectBoardItem={setActiveBoardId}
          getToken={getEffectiveToken}
          company={company}
          currentMember={currentMember}
          members={members}
          workspace={workspace}
          updateWorkspace={updateWorkspace}
          soundEnabled={myPrefs.soundEnabled}
          onOpenModal={(m) => openModal(m, null)}
          onOpenCollections={openCollections}
        />

        <VideoCallOverlay
          currentMember={currentMember}
          outgoingTarget={outgoingCallTarget}
          incomingCall={incomingCall}
          soundEnabled={myPrefs.soundEnabled}
          externalAction={swCallAction}
          onClearExternalAction={() => {
            setSwCallAction(null);
            if (window.location.search.includes('callAction=')) {
              window.history.replaceState({}, '', window.location.pathname);
            }
          }}
          onSwitchToMessage={(peerId) => {
            setOutgoingCallTarget(null);
            openModal('messages', peerId);
          }}
          onClearCall={() => {
            setOutgoingCallTarget(null);
            setIncomingCall(null);
          }}
        />

        <DashboardModals
          activeModal={activeModal}
          onOpenModal={(m) => openModal(m, null)}
          onClose={() => {
            if (modalHistory.length > 0) {
              const prev = modalHistory[modalHistory.length - 1];
              setModalHistory((h) => h.slice(0, -1));
              setActiveModal(prev.modal);
              setQuickChatPeerId(prev.peerId);
            } else {
              setActiveModal(null);
              setQuickChatPeerId(null);
            }
          }}
          getToken={getEffectiveToken}
          isGuest={isGuest}
          company={company}
          currentMember={currentMember}
          allOrgs={allOrgs}
          onSwitchOrg={handleSwitchOrg}
          onSwitchAccount={() => void signOut()}
          onSwitchGoogleAccount={handleSwitchGoogleAccount}
          onUpdateCurrentMember={(updated) => {
            setCurrentMember(updated);
            setMembers((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
            if (isGuest && company) {
              saveGuestWorkspace(
                { guestName: updated.fullName, company, member: updated, prefs: myPrefs },
                workspace
              );
            }
          }}
          members={members}
          workspace={workspace}
          updateWorkspace={updateWorkspace}
          onRefreshWorkspace={handleRefreshWorkspace}
          onOpenCollections={openCollections}
          onCreateDoc={createDocument}
          onSignOut={() => void signOut()}
          prefs={myPrefs}
          onUpdatePrefs={updatePrefs}
          initialChatPeerId={quickChatPeerId}
          initialWorkspaceRoomId={pendingWorkspaceRoomId}
          onClearInitialWorkspaceRoom={() => setPendingWorkspaceRoomId(null)}
          onStartCall={(peer, mode) => {
            if (notifPermission === 'default') {
              void handleEnableBrowserNotifs();
            }
            setOutgoingCallTarget({ peer, mode });
          }}
          localPhotoUrl={localPhotoUrl}
          onUpdateLocalPhoto={handleUpdateLocalPhoto}
          notifications={notifications}
          onMarkAllNotificationsRead={() =>
            setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
          }
          onClearNotifications={() => setNotifications([])}
          onDeleteNotification={(id) =>
            setNotifications((prev) => prev.filter((n) => n.id !== id))
          }
          notifPermission={notifPermission}
          onEnableBrowserNotifs={handleEnableBrowserNotifs}
          onToggleSystemSwitch={toggleSystemSwitch}
          myCoords={myCoords}
          gpsPermission={gpsPermission}
          gpsError={gpsError}
          onRequestPhoneLocation={requestPhoneLocation}
        />

        {/* Top Utility Header Row matching reference design */}
        <header className="relative z-20 flex items-center justify-between gap-3 shrink-0 pt-1">
          <button
            type="button"
            className="sage-top-icon-btn"
            aria-label="Open menu"
            title="All Tools & Organization Board"
            onClick={() => {
              playUiChime(myPrefs.soundEnabled, 600);
              setBoardOpen((o) => !o);
            }}
          >
            <MenuGradientIcon />
          </button>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              className="sage-top-icon-btn relative"
              aria-label="Notifications and Inbox"
              title="Notifications"
              onClick={() => openModal('notifications')}
            >
              <MailGradientIcon />
              {unreadNotifCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 border-2 border-white shadow-sm"
                />
              )}
            </button>

            <button
              type="button"
              className="sage-top-icon-btn"
              aria-label="Share Sage Connect"
              title="Share App"
              onClick={() => void handleShareApp()}
            >
              <ShareGradientIcon />
            </button>

            <button
              type="button"
              className="sage-top-icon-btn"
              aria-label="Settings"
              title="Settings"
              onClick={() => openModal('settings')}
            >
              <GearGradientIcon />
            </button>

            <button
              type="button"
              onClick={() => openModal('profile')}
              aria-label="Open My Profile"
              title={currentMember.fullName}
              className="relative w-[clamp(38px,5.4dvh,44px)] h-[clamp(38px,5.4dvh,44px)] rounded-full text-white text-sm font-extrabold flex items-center justify-center cursor-pointer border-[2.5px] border-white shrink-0 overflow-hidden shadow-[0_0_0_2px_rgba(45,196,196,0.35),0_8px_20px_rgba(30,58,138,0.12)] active:scale-95 transition-transform"
              style={{ background: currentMember.color || '#2563eb' }}
            >
              {localPhotoUrl ? (
                <img
                  src={localPhotoUrl}
                  alt={currentMember.fullName}
                  className="w-full h-full object-cover"
                />
              ) : (
                currentMember.initials
              )}
            </button>
          </div>
        </header>

        {/* WhatsApp-style Phone Notifications prompt banner (shows once permission is unset) */}
        {notifPermission === 'default' && !notifBannerDismissed && !activeModal && (
          <div className="relative z-20 mt-1.5 rounded-2xl bg-gradient-to-r from-[#0f2957] to-[#0b5263] border border-sky-300/35 px-3 py-2 flex items-center justify-between gap-2.5 text-white shadow-lg shrink-0">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span className="w-8 h-8 rounded-xl bg-emerald-400/20 text-emerald-300 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-bell text-xs" />
              </span>
              <div className="min-w-0 leading-tight">
                <div className="text-[11px] font-extrabold truncate">Turn on Phone Notifications</div>
                <div className="text-[10px] text-sky-200/90 truncate">Get message &amp; call alerts like WhatsApp</div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleEnableBrowserNotifs()}
                className="px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-[10.5px] font-extrabold cursor-pointer"
              >
                Allow
              </button>
              <button
                type="button"
                aria-label="Dismiss notification prompt"
                onClick={() => setNotifBannerDismissed(true)}
                className="w-6 h-6 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[10px] flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark" />
              </button>
            </div>
          </div>
        )}

        {/* Responsive Phone (polished sleek grid + real-data cards + large dock) + PC (2-column workspace) */}
        <div className="relative z-10 desktop-workspace-grid flex-1 min-h-0 flex flex-col">
          <div className="flex flex-col flex-1 min-h-0 min-w-0 justify-between gap-2">
          <div className="home-main-stack">
            {/* Hero Brand Lockup */}
            <div className="flex flex-col items-center justify-center text-center shrink-0">
              <div className="flex items-center justify-center gap-2">
                <SageCircuitMark size={36} />
                <h1 className="sage-wordmark">Sage Connect</h1>
              </div>

              <p className="mt-1 text-[clamp(10.5px,1.55dvh,12.5px)] font-semibold text-[#165b86] leading-tight max-w-[320px] text-balance">
                Empowering Leaders · Connecting Visionaries · Building Futures.
              </p>

              <div className="mt-1.5 sage-stats-strip">
                <span>
                  {members.length} Active {members.length === 1 ? 'Leader' : 'Leaders'}
                </span>
                <span aria-hidden="true" className="text-sky-400">
                  ·
                </span>
                <span>
                  {Math.max(1, allOrgs.length)} Live {allOrgs.length === 1 ? 'Workspace' : 'Workspaces'}
                </span>
              </div>
            </div>

            {/* Middle Content: Sleek 2 x 3 Tiles + Real Quick Tools + Live Snapshot */}
            <div className="flex flex-col justify-start gap-[clamp(6px,1.3dvh,12px)] shrink-0">
              <div className="grid grid-cols-3 gap-[clamp(6px,1.8vw,10px)]">
                <button
                  type="button"
                  className="sage-tile"
                  style={{
                    background: 'linear-gradient(160deg, #0b97f8 0%, #0a58cc 55%, #073ba3 100%)',
                    boxShadow: '0 10px 20px -7px rgba(10, 88, 204, 0.45)',
                  }}
                  onClick={() => openModal('sage')}
                >
                  <div className="flex-1 flex items-center justify-center relative z-[1]">
                    <SageAiTileIcon size={46} />
                  </div>
                  <span className="sage-tile-label">Sage AI</span>
                </button>

                <button
                  type="button"
                  className="sage-tile"
                  style={{
                    background: 'linear-gradient(160deg, #fdc14d 0%, #ff8b56 56%, #f8675c 100%)',
                    boxShadow: '0 10px 20px -7px rgba(248, 103, 92, 0.44)',
                  }}
                  onClick={() => openModal('tasks')}
                >
                  <div className="flex-1 flex items-center justify-center relative z-[1]">
                    <TasksTileIcon size={44} />
                  </div>
                  <span className="sage-tile-label">Tasks</span>
                </button>

                <button
                  type="button"
                  className="sage-tile"
                  style={{
                    background: 'linear-gradient(160deg, #17c8f4 0%, #10b8b0 55%, #0bc489 100%)',
                    boxShadow: '0 10px 20px -7px rgba(16, 184, 176, 0.44)',
                  }}
                  onClick={() => openModal('workspace')}
                >
                  <div className="flex-1 flex items-center justify-center relative z-[1]">
                    <WorkspaceTileIcon size={46} />
                  </div>
                  <span className="sage-tile-label">Workspace</span>
                </button>

                <button
                  type="button"
                  className="sage-tile"
                  style={{
                    background: 'linear-gradient(160deg, #5d8af8 0%, #6f5be8 55%, #7e4bdf 100%)',
                    boxShadow: '0 10px 20px -7px rgba(111, 91, 232, 0.44)',
                  }}
                  onClick={() => openModal('guide')}
                >
                  <div className="flex-1 flex items-center justify-center relative z-[1]">
                    <UserGuideTileIcon size={44} />
                  </div>
                  <span className="sage-tile-label">User Guide</span>
                </button>

                <button
                  type="button"
                  className="sage-tile"
                  style={{
                    background: 'linear-gradient(160deg, #fae24b 0%, #f4ba2b 56%, #e59d19 100%)',
                    boxShadow: '0 10px 20px -7px rgba(229, 157, 25, 0.44)',
                  }}
                  onClick={() => openModal('binance')}
                >
                  <div className="flex-1 flex items-center justify-center relative z-[1]">
                    <BinanceTileIcon size={46} />
                  </div>
                  <span className="sage-tile-label">Finance</span>
                </button>

                <button
                  type="button"
                  className="sage-tile"
                  style={{
                    background: 'linear-gradient(160deg, #c461e2 0%, #eb5e9b 56%, #fb6d6d 100%)',
                    boxShadow: '0 10px 20px -7px rgba(235, 94, 155, 0.44)',
                  }}
                  onClick={() => openModal('groups')}
                >
                  <div className="flex-1 flex items-center justify-center relative z-[1]">
                    <NetworkTileIcon size={46} />
                  </div>
                  <span className="sage-tile-label">Network</span>
                </button>
              </div>

              {/* Quick Tools Strip — 100% real modules */}
              <div className="grid grid-cols-4 gap-2">
                {([
                  {
                    label: 'Sage Count',
                    icon: 'fa-chart-line',
                    bg: 'bg-emerald-50 text-emerald-600 border-emerald-100',
                    action: () => openModal('sagecount'),
                  },
                  {
                    label: 'Calls',
                    icon: 'fa-phone-volume',
                    bg: 'bg-sky-50 text-sky-600 border-sky-100',
                    action: () => openModal('calls'),
                  },
                  {
                    label: 'Maps',
                    icon: 'fa-location-dot',
                    bg: 'bg-indigo-50 text-indigo-600 border-indigo-100',
                    action: () => openModal('maps'),
                  },
                  {
                    label: 'Calendar',
                    icon: 'fa-calendar-days',
                    bg: 'bg-amber-50 text-amber-600 border-amber-100',
                    action: () => openModal('calendar'),
                  },
                ] as const).map((tool) => (
                  <button
                    key={tool.label}
                    type="button"
                    onClick={tool.action}
                    className="min-w-0 flex flex-col items-center gap-1 py-[clamp(5px,1dvh,9px)] px-1 rounded-2xl bg-white/90 hover:bg-white border border-white shadow-[0_6px_18px_rgba(30,58,138,0.06)] active:scale-95 transition-transform cursor-pointer"
                  >
                    <span className={`w-[clamp(28px,4.2dvh,36px)] h-[clamp(28px,4.2dvh,36px)] rounded-xl border flex items-center justify-center text-[clamp(12px,1.7dvh,14px)] shrink-0 ${tool.bg}`}>
                      <i className={`fa-solid ${tool.icon}`} />
                    </span>
                    <span className="max-w-full truncate text-[clamp(9.5px,1.3dvh,10.5px)] font-bold text-slate-700 leading-tight text-center">
                      {tool.label}
                    </span>
                  </button>
                ))}
              </div>

              {/* Compact Live Workspace Snapshot — real counts only */}
              <div className="bg-white/90 backdrop-blur-md border border-white rounded-2xl px-3 py-[clamp(6px,1.1dvh,10px)] shadow-[0_8px_24px_rgba(30,58,138,0.07)]">
                <div className="flex items-center justify-between mb-[clamp(3px,0.6dvh,8px)]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        myPrefs.systemActive ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                    <span className="text-[11px] font-extrabold text-slate-800 truncate">
                      {company.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openModal('messages')}
                    className="text-[10.5px] font-bold text-teal-600 hover:text-teal-700 cursor-pointer shrink-0"
                  >
                    Open Chats →
                  </button>
                </div>
                <div className="grid grid-cols-3 divide-x divide-slate-200/70">
                  <button
                    type="button"
                    onClick={() => openModal('tasks')}
                    className="flex flex-col items-center py-0.5 cursor-pointer hover:bg-slate-50/70 rounded-l-lg"
                  >
                    <span className="text-base font-extrabold text-slate-900 tabular-nums leading-tight">
                      {workspace.tasks.filter((t) => !t.done).length}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500">Open Tasks</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openModal('groups')}
                    className="flex flex-col items-center py-0.5 cursor-pointer hover:bg-slate-50/70"
                  >
                    <span className="text-base font-extrabold text-slate-900 tabular-nums leading-tight">
                      {workspace.groups.length}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500">Groups</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openModal('files')}
                    className="flex flex-col items-center py-0.5 cursor-pointer hover:bg-slate-50/70 rounded-r-lg"
                  >
                    <span className="text-base font-extrabold text-slate-900 tabular-nums leading-tight">
                      {workspace.documents.length}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500">Files</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Floating Navigation Dock — Pinned at bottom, Home first on bottom-left */}
          <nav className="sage-dock" aria-label="Primary navigation">
              <button
                type="button"
                className="sage-dock-btn active"
                onClick={() => {
                  playUiChime(myPrefs.soundEnabled, 600);
                  setActiveModal(null);
                  setBoardOpen(false);
                }}
              >
                <DockHomeIcon size={31} />
                <span>Home</span>
                <span className="sage-dock-indicator" aria-hidden="true" />
              </button>

              <button
                type="button"
                className="sage-dock-btn"
                onClick={() => openModal('broadcast')}
              >
                <DockBroadcastIcon size={31} />
                <span>Broadcast</span>
              </button>

              <button
                type="button"
                className="sage-dock-btn"
                onClick={() => openModal('files')}
              >
                <DockFilesIcon size={31} />
                <span>My Files</span>
              </button>

              <button
                type="button"
                className="sage-dock-btn"
                onClick={() => openCollections(undefined, 'excel')}
              >
                <DockExcelIcon size={31} />
                <span>Excel</span>
              </button>

              <button
                type="button"
                className="sage-dock-btn"
                onClick={() => openModal('messages')}
              >
                <div className="relative">
                  <DockMessageIcon size={31} />
                  {unreadNotifCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 -right-1 w-3 h-3 rounded-full bg-rose-500 border-2 border-white"
                    />
                  )}
                </div>
                <span>Message</span>
              </button>
            </nav>
          </div>

          {/* PC / Tablet Right-Hand Workspace Overview (Fits cleanly inside 100dvh with zero scroll) */}
          <div className="hidden md:flex flex-col gap-3 min-h-0 min-w-0 overflow-hidden">
            {/* Organization & Quick Switch Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-extrabold text-slate-900">
                    {company.name} ({company.industry})
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Signed in as <strong>{currentMember.fullName}</strong> · {currentMember.role}
                    {loadingWorkspace ? ' · Syncing' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openModal('sagecount')}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
                  >
                    Sage Count
                  </button>
                  <button
                    type="button"
                    onClick={() => openModal('teams')}
                    className="bg-blue-600 text-white text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
                  >
                    Teams &amp; Orgs
                  </button>
                </div>
              </div>
              {allOrgs.length > 1 && (
                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                  {allOrgs.map((o) => (
                    <button
                      key={o.orgId}
                      type="button"
                      onClick={() => void handleSwitchOrg(o.orgId)}
                      className={`text-[11px] font-bold px-2.5 py-1 rounded-lg cursor-pointer ${
                        o.orgId === company.id
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {o.orgName} ({o.role})
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Tasks & Project Boards Summary */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm space-y-2 shrink-0">
              <div className="flex items-center justify-between">
                <div className="text-xs font-extrabold text-slate-900">
                  Project Boards &amp; Tasks ({taskProgressPct}% Complete)
                </div>
                <button
                  type="button"
                  onClick={() => openModal('tasks')}
                  className="text-xs font-bold text-amber-600 cursor-pointer"
                >
                  Open Boards →
                </button>
              </div>
              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-blue-600 transition-all"
                  style={{ width: `${taskProgressPct}%` }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                {workspace.tasks.slice(0, 4).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => openModal('tasks')}
                    className="text-left p-2.5 rounded-xl bg-slate-50 border border-slate-100 hover:border-amber-300 cursor-pointer"
                  >
                    <div className={`text-xs font-bold truncate ${t.done ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                      {t.title}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                      {t.assigneeName} · {t.due || 'No deadline'}
                    </div>
                  </button>
                ))}
                {workspace.tasks.length === 0 && (
                  <div className="col-span-2 text-xs text-slate-400 py-2">
                    No tasks yet. Click Open Boards to assign tasks and track progress.
                  </div>
                )}
              </div>
            </div>

            {/* Calendar Deadlines & Events + Quick Chat */}
            <div className="grid grid-cols-2 gap-3 flex-1 min-h-0 overflow-hidden">
              <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm flex flex-col justify-between space-y-2 min-h-0 overflow-hidden">
                <div className="flex items-center justify-between shrink-0">
                  <div className="text-xs font-extrabold text-slate-900">Calendar &amp; Deadlines</div>
                  <button
                    type="button"
                    onClick={() => openModal('calendar')}
                    className="text-xs font-bold text-blue-600 cursor-pointer"
                  >
                    Open →
                  </button>
                </div>
                <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto">
                  {upcomingDeadlines.length === 0 ? (
                    <div className="text-xs text-slate-400 py-2">No upcoming events.</div>
                  ) : (
                    upcomingDeadlines.slice(0, 5).map((item) => (
                      <div key={item.id} className="flex items-center justify-between text-xs bg-slate-50 px-2.5 py-1.5 rounded-lg">
                        <span className="font-semibold text-slate-800 truncate pr-2">{item.title}</span>
                        <span className="text-[10px] font-bold text-slate-500 shrink-0">{item.date}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm flex flex-col justify-between space-y-2 min-h-0 overflow-hidden">
                <div className="flex items-center justify-between gap-2 shrink-0">
                  <div className="text-xs font-extrabold text-slate-900">Private Chats &amp; Team</div>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => openModal('calls')}
                      className="text-xs font-bold text-slate-700 hover:text-slate-900 cursor-pointer"
                    >
                      Call History
                    </button>
                    <button
                      type="button"
                      onClick={() => openModal('messages')}
                      className="text-xs font-bold text-emerald-600 cursor-pointer"
                    >
                      Open Chat →
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5 flex-1">
                  {members
                    .filter((m) => m.id !== currentMember.id)
                    .slice(0, 4)
                    .map((m) => (
                      <div
                        key={m.id}
                        className="w-full flex items-center gap-1.5 bg-slate-50 hover:bg-blue-50 px-2.5 py-1.5 rounded-lg"
                      >
                        <button
                          type="button"
                          onClick={() => openModal('messages', m.id)}
                          className="flex items-center gap-2 text-left flex-1 min-w-0 cursor-pointer"
                        >
                          <span
                            className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-extrabold text-white shrink-0"
                            style={{ backgroundColor: m.color }}
                          >
                            {m.initials}
                          </span>
                          <span className="text-xs font-bold text-slate-800 truncate flex-1">{m.fullName}</span>
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: PRESENCE_DOT_COLORS[m.presence || 'online'] }}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => setOutgoingCallTarget({ peer: m, mode: 'video' })}
                          aria-label={`Video call ${m.fullName}`}
                          title="Start Video Call"
                          className="w-6 h-6 rounded-md bg-emerald-600 text-white text-[10px] flex items-center justify-center cursor-pointer shrink-0"
                        >
                          <i className="fa-solid fa-video" />
                        </button>
                      </div>
                    ))}
                  {members.length <= 1 && (
                    <div className="text-xs text-slate-400 py-2">
                      Invite members via Comrades or Teams to start private 1-on-1 chats.
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {collectionsOpen && (
        <Suspense
          fallback={
            <div className="collections-space active justify-center items-center text-white text-sm font-bold">
              Loading Collections Workspace...
            </div>
          }
        >
          <CollectionsSpace
            isOpen={collectionsOpen}
            onClose={() => setCollectionsOpen(false)}
            documents={workspace.documents}
            activeDocId={activeDocId}
            onSelectDoc={setActiveDocId}
            onUpdateDoc={updateDocument}
            onCreateDoc={createDocument}
            soundEnabled={myPrefs.soundEnabled}
            initialWidgetTrigger={widgetTrigger}
            onClearWidgetTrigger={() => setWidgetTrigger(null)}
          />
        </Suspense>
      )}
    </AppErrorBoundary>
  );
}
