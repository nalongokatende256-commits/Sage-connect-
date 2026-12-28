import {
  CompanyInfo,
  CompanyWorkspace,
  ContactEntry,
  DirectMessage,
  MemberPreferences,
  MemberProfile,
  SageContextPayload,
} from './types';

export const GUEST_SESSION_KEY = 'sage_connect_guest_session_v1';
export const GUEST_WORKSPACE_KEY = 'sage_connect_guest_workspace_v1';
export const RECENT_ACCOUNTS_KEY = 'sage_connect_recent_accounts_v1';
export const WIDGET_MEDIA_PERM_KEY = 'sage_connect_widget_media_perm_v1';

export interface RecentAccountEntry {
  uid: string;
  displayName: string;
  email: string;
  provider: 'google' | 'password' | 'guest';
  lastUsedAt: string;
}

export function loadRecentAccounts(): RecentAccountEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function rememberAccount(entry: RecentAccountEntry): void {
  try {
    const current = loadRecentAccounts().filter((a) => a.uid !== entry.uid);
    const next = [entry, ...current].slice(0, 6);
    localStorage.setItem(RECENT_ACCOUNTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
}

export function removeRecentAccount(uid: string): RecentAccountEntry[] {
  try {
    const next = loadRecentAccounts().filter((a) => a.uid !== uid);
    localStorage.setItem(RECENT_ACCOUNTS_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

export function emptyWorkspace(): CompanyWorkspace {
  return {
    documents: [],
    learnModules: [],
    quizQuestions: [],
    quizBestScores: {},
    stories: [],
    groups: [],
    tasks: [],
    marketplace: [],
    helpPosts: [],
    announcements: [],
    jobOpenings: [],
    expenses: [],
    habits: [],
    flashcards: [],
    events: [],
    healthLogs: {},
    memberSettings: {},
    memberContacts: {},
  };
}

export interface GuestSessionState {
  guestName: string;
  company: CompanyInfo;
  member: MemberProfile;
  prefs: MemberPreferences;
}

export function createOrLoadGuestWorkspace(guestName = 'Guest User'): {
  session: GuestSessionState;
  workspace: CompanyWorkspace;
} {
  try {
    const rawSess = localStorage.getItem(GUEST_SESSION_KEY);
    const rawWs = localStorage.getItem(GUEST_WORKSPACE_KEY);
    if (rawSess && rawWs) {
      return {
        session: JSON.parse(rawSess) as GuestSessionState,
        workspace: { ...emptyWorkspace(), ...(JSON.parse(rawWs) as Partial<CompanyWorkspace>) },
      };
    }
  } catch {
    // Reset corrupted guest cache
  }

  const cleanName = guestName.trim() || 'Guest User';
  const initials =
    cleanName
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join('')
      .toUpperCase()
      .slice(0, 2) || 'GU';

  const guestId = `guest_${Date.now().toString(36)}`;
  const orgId = 'guest_local_workspace';
  const session: GuestSessionState = {
    guestName: cleanName,
    company: {
      id: orgId,
      name: 'Personal Guest Workspace',
      industry: 'Personal & Productivity',
      description: 'Offline & guest workspace stored on this device',
      visibility: 'private',
      createdAt: new Date().toISOString(),
      createdByMemberId: guestId,
      memberCount: 1,
    },
    member: {
      id: guestId,
      companyId: orgId,
      fullName: cleanName,
      loginId: 'guest@local',
      phone: '',
      bio: 'Exploring Sage Connect as a Guest',
      role: 'Member',
      position: 'Guest Explorer',
      presence: 'online',
      initials,
      color: '#3b82f6',
      createdAt: new Date().toISOString(),
    },
    prefs: {
      systemActive: true,
      soundEnabled: true,
      compactMode: false,
      showPresence: true,
      presenceStatus: 'online',
    },
  };

  const ws = emptyWorkspace();
  ws.documents = [
    {
      id: `doc-guest-welcome`,
      title: 'Guest Quickstart Doc',
      contentHtml:
        '<h2>Welcome to Sage Connect (Guest Mode)</h2><p>Double-tap anywhere inside this white page or click <strong>Widget Wheel</strong> above to open Pro Spreadsheets, Charts, Calendar, Phone Gallery Photos, Videos, Audio, and Files.</p>',
      blocks: [],
      updatedAt: new Date().toISOString(),
    },
  ];

  saveGuestWorkspace(session, ws);
  return { session, workspace: ws };
}

export function saveGuestWorkspace(session: GuestSessionState, workspace: CompanyWorkspace): void {
  try {
    localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify(session));
    localStorage.setItem(GUEST_WORKSPACE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore quota issues
  }
}

export const GUEST_TOKEN_KEY = 'sage_connect_guest_token';

export function clearGuestSession(): void {
  try {
    localStorage.removeItem(GUEST_SESSION_KEY);
    localStorage.removeItem(GUEST_TOKEN_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Resize and compress a phone gallery/camera image using Canvas so it loads fast and stays under doc limits.
 */
export async function compressGalleryImage(
  file: File,
  maxDim = 960,
  quality = 0.78
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image from gallery.'));
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        reject(new Error('Empty image file.'));
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(dataUrl);
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        try {
          const compressed = canvas.toDataURL('image/jpeg', quality);
          resolve(compressed);
        } catch {
          resolve(dataUrl);
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

// IndexedDB helper for large widget videos, audio recordings, and document files
const IDB_NAME = 'sage_connect_media_db';
const IDB_STORE = 'media_blobs';

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
  });
}

export async function saveLocalMediaBlob(key: string, dataUrl: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(dataUrl, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fallback if IndexedDB blocked
  }
}

export async function loadLocalMediaBlob(key: string): Promise<string | null> {
  try {
    const db = await openMediaDb();
    return await new Promise<string | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function requestBrowserNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export interface BrowserNotifMeta {
  tag?: string;
  peerId?: string;
  threadId?: string;
}

export function sendBrowserNotification(
  title: string,
  body: string,
  meta?: BrowserNotifMeta
): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  const tag = meta?.tag || `sage-connect-${title.slice(0, 24)}`;

  const showDesktopFallback = () => {
    try {
      const notif = new Notification(title, {
        body,
        icon: '/favicon.ico',
        tag,
      });
      window.setTimeout(() => notif.close(), 7000);
    } catch {
      // Notification constructor may be restricted in some iFrame/WebView environments
    }
  };

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.ready
      .then((reg) => {
        if (reg.active) {
          reg.active.postMessage({
            type: 'SHOW_MESSAGE_NOTIFICATION',
            title,
            body,
            tag,
            peerId: meta?.peerId || '',
            threadId: meta?.threadId || '',
          });
        } else if (typeof reg.showNotification === 'function') {
          return reg.showNotification(title, {
            body,
            icon: '/favicon.ico',
            badge: '/favicon.ico',
            tag,
            data: { kind: 'message', peerId: meta?.peerId || '', threadId: meta?.threadId || '' },
          });
        } else {
          showDesktopFallback();
        }
        return undefined;
      })
      .catch(() => showDesktopFallback());
    return;
  }

  showDesktopFallback();
}

export async function apiRequest<T>(
  url: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function isTokenStillValid(token: string): boolean {
  try {
    const part = token.split('.')[0];
    if (!part) return false;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(b64)) as { exp?: number };
    return typeof json.exp === 'number' && json.exp > Date.now() + 60_000;
  } catch {
    return false;
  }
}

export async function fetchGuestApiToken(guestName: string): Promise<string> {
  try {
    const cached = localStorage.getItem(GUEST_TOKEN_KEY);
    if (cached && isTokenStillValid(cached)) {
      return cached;
    }
  } catch {
    // Ignore storage read error
  }
  const res = await apiRequest<{ token: string }>('/api/auth/guest', {
    method: 'POST',
    body: { guestName },
  });
  try {
    localStorage.setItem(GUEST_TOKEN_KEY, res.token);
  } catch {
    // Ignore storage write error
  }
  return res.token;
}

export async function streamSageReply(
  token: string,
  prompt: string,
  history: { role: 'user' | 'model'; text: string }[],
  onDelta: (accumulated: string) => void,
  context?: SageContextPayload
): Promise<string> {
  const res = await fetch('/api/sage/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      prompt,
      history,
      contextCompanyName: context?.companyName,
      contextMemberName: context?.memberName,
      contextDetails: context,
    }),
  });

  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errData.error || `Sage AI error (${res.status})`);
  }

  if (!res.body) {
    const fallback = await apiRequest<{ reply: string }>('/api/sage', {
      method: 'POST',
      token,
      body: {
        prompt,
        history,
        contextCompanyName: context?.companyName,
        contextMemberName: context?.memberName,
        contextDetails: context,
      },
    });
    onDelta(fallback.reply);
    return fallback.reply;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonPart = trimmed.slice(5).trim();
      if (!jsonPart) continue;
      const parsed = JSON.parse(jsonPart) as { delta?: string; done?: boolean; error?: string };
      if (parsed.error) {
        throw new Error(parsed.error);
      }
      if (parsed.delta) {
        fullText += parsed.delta;
        onDelta(fullText);
      }
    }
  }

  return fullText;
}

export function parseVCardContacts(vcfText: string): ContactEntry[] {
  const blocks = vcfText.split(/BEGIN:VCARD/i).slice(1);
  const parsed: ContactEntry[] = [];

  for (const block of blocks) {
    const fnMatch = block.match(/^FN[^:]*:(.+)$/im);
    const nMatch = block.match(/^N[^:]*:([^;]*);([^;]*)/im);
    const telMatch = block.match(/^TEL[^:]*:(.+)$/im);
    const emailMatch = block.match(/^EMAIL[^:]*:(.+)$/im);

    const name =
      (fnMatch?.[1] || '').trim() ||
      [nMatch?.[2], nMatch?.[1]].filter(Boolean).join(' ').trim();
    const phone = (telMatch?.[1] || '').trim();
    const email = (emailMatch?.[1] || '').trim();

    if (name && (phone || email)) {
      parsed.push({
        id: `ct-${Date.now()}-${parsed.length}`,
        name,
        phone,
        email,
      });
    }
  }

  return parsed;
}

export function buildSmsInviteHref(phone: string, contactName: string, companyName: string): string {
  const cleanPhone = phone.replace(/[^\d+]/g, '');
  const appUrl = window.location.origin;
  const msg = `Hi ${contactName}, join me and ${companyName} on Sage Connect! Open it here: ${appUrl}`;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const sep = isIOS ? '&' : '?';
  return `sms:${cleanPhone}${sep}body=${encodeURIComponent(msg)}`;
}

export interface WorkspacePayload {
  company: CompanyInfo;
  members: MemberProfile[];
  messages: DirectMessage[];
  workspace: CompanyWorkspace;
}

export function playUiChime(enabled: boolean, freq = 660): void {
  if (!enabled) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.16);
  } catch {
    // Optional sound feedback
  }
}

export function isAndroidWebViewHost(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /\bwv\b/i.test(ua) || /AppsGeyser/i.test(ua) || (/Android/i.test(ua) && /Version\/[\d.]+/i.test(ua));
}

function getLegacyUserMedia():
  | ((
      constraints: MediaStreamConstraints,
      success: (stream: MediaStream) => void,
      failure: (err: unknown) => void
    ) => void)
  | null {
  const nav = navigator as unknown as {
    getUserMedia?: (c: MediaStreamConstraints, s: (st: MediaStream) => void, f: (e: unknown) => void) => void;
    webkitGetUserMedia?: (c: MediaStreamConstraints, s: (st: MediaStream) => void, f: (e: unknown) => void) => void;
    mozGetUserMedia?: (c: MediaStreamConstraints, s: (st: MediaStream) => void, f: (e: unknown) => void) => void;
  };
  return nav.getUserMedia || nav.webkitGetUserMedia || nav.mozGetUserMedia || null;
}

async function getUserMediaWithFallback(constraints: MediaStreamConstraints): Promise<MediaStream> {
  if (navigator.mediaDevices?.getUserMedia) {
    return navigator.mediaDevices.getUserMedia(constraints);
  }
  const legacy = getLegacyUserMedia();
  if (legacy) {
    return new Promise<MediaStream>((resolve, reject) => {
      legacy.call(navigator, constraints, resolve, reject);
    });
  }
  throw new DOMException('MediaDevices API is unavailable in this environment.', 'NotSupportedError');
}

export interface MediaAcquireResult {
  stream: MediaStream | null;
  errorMsg: string | null;
  audioOnlyFallback: boolean;
  videoOnlyFallback: boolean;
  isBlocked: boolean;
  isWebViewRestricted: boolean;
}

export async function acquireMicrophoneOrCamera(options: {
  needVideo: boolean;
  facingMode?: 'user' | 'environment';
}): Promise<MediaAcquireResult> {
  const { needVideo, facingMode = 'user' } = options;
  const inWebView = isAndroidWebViewHost();

  const formatError = (err: unknown): { errorMsg: string; isBlocked: boolean; isWebViewRestricted: boolean } => {
    const errName = err instanceof DOMException ? err.name : '';
    if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
      return {
        errorMsg:
          'Microphone permission was denied on this device. Allow Microphone in your phone/app permissions, or join in Listen & Live Chat mode below.',
        isBlocked: true,
        isWebViewRestricted: inWebView,
      };
    }
    if (errName === 'NotReadableError' || errName === 'TrackStartError') {
      return {
        errorMsg:
          'Microphone is busy or unavailable in this container. Tap Retry or join in Listen & Live Chat mode below.',
        isBlocked: false,
        isWebViewRestricted: inWebView,
      };
    }
    if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
      return {
        errorMsg:
          'No microphone was detected on this device. Connect a headset or join in Listen & Live Chat mode below.',
        isBlocked: false,
        isWebViewRestricted: inWebView,
      };
    }
    if (errName === 'SecurityError' || errName === 'NotSupportedError') {
      return {
        errorMsg:
          'Audio recording is unavailable here. You can still join the call to hear the other person and send live messages.',
        isBlocked: false,
        isWebViewRestricted: inWebView,
      };
    }
    return {
      errorMsg:
        'Could not start microphone on this device. Tap Retry or join in Listen & Live Chat mode right inside the app.',
      isBlocked: false,
      isWebViewRestricted: inWebView,
    };
  };

  if (needVideo) {
    // 1. Try preferred combined audio + video
    try {
      const stream = await getUserMediaWithFallback({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      return {
        stream,
        errorMsg: null,
        audioOnlyFallback: false,
        videoOnlyFallback: false,
        isBlocked: false,
        isWebViewRestricted: false,
      };
    } catch {
      // 2. Try simple combined audio + video constraints (prevents OverconstrainedError)
      try {
        const simpleBoth = await getUserMediaWithFallback({
          audio: true,
          video: { facingMode },
        });
        return {
          stream: simpleBoth,
          errorMsg: null,
          audioOnlyFallback: false,
          videoOnlyFallback: false,
          isBlocked: false,
          isWebViewRestricted: false,
        };
      } catch {
        try {
          const bareBoth = await getUserMediaWithFallback({ audio: true, video: true });
          return {
            stream: bareBoth,
            errorMsg: null,
            audioOnlyFallback: false,
            videoOnlyFallback: false,
            isBlocked: false,
            isWebViewRestricted: false,
          };
        } catch {
          // 3. Acquire audio and video separately so a single device hiccup never drops the mic!
          let audioStream: MediaStream | null = null;
          let videoStream: MediaStream | null = null;
          try {
            audioStream = await getUserMediaWithFallback({ audio: true, video: false });
          } catch {
            audioStream = null;
          }
          try {
            videoStream = await getUserMediaWithFallback({
              audio: false,
              video: { facingMode },
            });
          } catch {
            try {
              videoStream = await getUserMediaWithFallback({ audio: false, video: true });
            } catch {
              videoStream = null;
            }
          }

          if (audioStream && videoStream) {
            const merged = new MediaStream([
              ...audioStream.getAudioTracks(),
              ...videoStream.getVideoTracks(),
            ]);
            return {
              stream: merged,
              errorMsg: null,
              audioOnlyFallback: false,
              videoOnlyFallback: false,
              isBlocked: false,
              isWebViewRestricted: false,
            };
          }
          if (audioStream) {
            return {
              stream: audioStream,
              errorMsg: null,
              audioOnlyFallback: true,
              videoOnlyFallback: false,
              isBlocked: false,
              isWebViewRestricted: false,
            };
          }
          if (videoStream) {
            return {
              stream: videoStream,
              errorMsg: null,
              audioOnlyFallback: false,
              videoOnlyFallback: true,
              isBlocked: false,
              isWebViewRestricted: false,
            };
          }
        }
      }
    }
  }

  // Audio-only: try echo cancellation first, then bare { audio: true }
  try {
    const audioPref = await getUserMediaWithFallback({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    return {
      stream: audioPref,
      errorMsg: null,
      audioOnlyFallback: needVideo,
      videoOnlyFallback: false,
      isBlocked: false,
      isWebViewRestricted: false,
    };
  } catch {
    try {
      const audioBasic = await getUserMediaWithFallback({ audio: true, video: false });
      return {
        stream: audioBasic,
        errorMsg: null,
        audioOnlyFallback: needVideo,
        videoOnlyFallback: false,
        isBlocked: false,
        isWebViewRestricted: false,
      };
    } catch (finalErr) {
      const info = formatError(finalErr);
      return {
        stream: null,
        errorMsg: info.errorMsg,
        audioOnlyFallback: false,
        videoOnlyFallback: false,
        isBlocked: info.isBlocked,
        isWebViewRestricted: info.isWebViewRestricted,
      };
    }
  }
}

