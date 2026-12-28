import React, { useEffect, useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../firebase';
import {
  deleteMyContactInFirestore,
  saveMyContactInFirestore,
  subscribeCallHistory,
  updateMemberProfileInFirestore,
} from '../firestoreService';
import {
  ActiveModalType,
  AppNotificationItem,
  CallMode,
  CallSession,
  CollectionDocument,
  CompanyInfo,
  CompanyPostDraft,
  CompanyWorkspace,
  ContactEntry,
  DocBlock,
  isAdminOrOwnerRole,
  MemberPreferences,
  MemberProfile,
  PresenceStatus,
  QuizQuestion,
  SageContextPayload,
  UserOrgMembership,
} from '../types';
import {
  acquireMicrophoneOrCamera,
  apiRequest,
  compressGalleryImage,
  playUiChime,
  streamSageReply,
} from '../storage';
import MessagingHub from './MessagingHub';
import TeamsHub from './TeamsHub';
import TasksCalendarHub from './TasksCalendarHub';
import LiveMapsHub from './LiveMapsHub';
import SageCountHub from './SageCountHub';
import SageVoiceCallOverlay from './SageVoiceCallOverlay';
import FinanceCapitalHub from './FinanceCapitalHub';
import TasksWorkflowHub from './TasksWorkflowHub';
import SageAiChatView, { SageChatMessage, SageImageAspectRatio } from './SageAiChatView';
import WorkspaceStudioNew from './workspace/WorkspaceStudioNew';
import SageDeviceStorageCard from './SageDeviceStorageCard';
import UserManualHub from './UserManualHub';
import SettingsDarkView from './SettingsDarkView';
import CompanyPostsHub from './CompanyPostsHub';
import MeetingsHub from './meetings/MeetingsHub';
import ExcelStudio from './ExcelStudio';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import { saveFileToSageConnect, sanitizeFileName } from '../services/deviceFolderStorage';

interface DashboardModalsProps {
  activeModal: ActiveModalType;
  onOpenModal: (modal: ActiveModalType) => void;
  onClose: () => void;
  getToken: () => Promise<string | null>;
  isGuest?: boolean;
  company: CompanyInfo;
  currentMember: MemberProfile;
  allOrgs: UserOrgMembership[];
  onSwitchOrg: (orgId: string) => Promise<void>;
  onSwitchAccount: () => void;
  onSwitchGoogleAccount: () => Promise<void>;
  onUpdateCurrentMember: (m: MemberProfile) => void;
  members: MemberProfile[];
  workspace: CompanyWorkspace;
  updateWorkspace: (updater: (prev: CompanyWorkspace) => CompanyWorkspace) => void;
  onRefreshWorkspace: () => Promise<void>;
  onCreateDoc: (title?: string, initialHtml?: string, initialBlocks?: DocBlock[]) => CollectionDocument;
  onSignOut: () => void;
  prefs: MemberPreferences;
  onUpdatePrefs: (patch: Partial<MemberPreferences>) => void;
  initialChatPeerId?: string | null;
  initialWorkspaceRoomId?: string | null;
  onClearInitialWorkspaceRoom?: () => void;
  onStartCall?: (peer: MemberProfile, mode: CallMode) => void;
  localPhotoUrl?: string | null;
  onUpdateLocalPhoto?: (url: string | null) => void;
  notifications?: AppNotificationItem[];
  onMarkAllNotificationsRead?: () => void;
  onClearNotifications?: () => void;
  onDeleteNotification?: (id: string) => void;
  notifPermission?: NotificationPermission | 'unsupported';
  onEnableBrowserNotifs?: () => Promise<void>;
  onToggleSystemSwitch?: () => void;
  myCoords?: { lat: number; lng: number; accuracy?: number } | null;
  gpsPermission?: 'granted' | 'denied' | 'prompt' | 'unknown';
  gpsError?: string | null;
  onRequestPhoneLocation?: () => Promise<void>;
}

const MODAL_TITLES: Record<Exclude<ActiveModalType, null>, string> = {
  learn: 'Company Knowledge & Learn',
  sage: 'Sage AI',
  sagecount: 'Sage Count · Accounting',
  comrades: 'Comrades & Contacts',
  quiz: 'Company Quiz',
  stories: 'Team Stories',
  teams: 'Organizations, Teams & Roles',
  groups: 'Teams & Groups',
  messages: 'Messages, Calls & Contacts',
  calls: 'Call History & Sage Contacts',
  tasks: 'Tasks & Project Boards',
  calendar: 'Calendar & Deadlines',
  insights: 'Live Insights',
  quicknote: 'Quick Note',
  calculator: 'Financial Calculator',
  planner: 'Company Planner',
  charts: 'Charts Builder',
  maps: 'Live Maps & Nearby People',
  files: 'My Files',
  guide: 'User Guide',
  binance: 'Finance & Capital',
  broadcast: 'Company Posts',
  posts: 'Company Posts',
  notifications: 'Notifications',
  profile: 'My Profile',
  settings: 'Settings',
  workspace: 'Workspace Studio',
  meetings: 'Meetings & Governance',
  excel: 'Excel Studio',
};

const AVATAR_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#0f172a'];

export default function DashboardModals({
  activeModal,
  onOpenModal,
  onClose,
  getToken,
  isGuest = false,
  company,
  currentMember,
  allOrgs,
  onSwitchOrg,
  onSwitchAccount,
  onSwitchGoogleAccount,
  onUpdateCurrentMember,
  members,
  workspace,
  updateWorkspace,
  onRefreshWorkspace,
  onCreateDoc,
  onSignOut,
  prefs,
  onUpdatePrefs,
  initialChatPeerId,
  initialWorkspaceRoomId,
  onClearInitialWorkspaceRoom,
  onStartCall,
  localPhotoUrl,
  onUpdateLocalPhoto,
  notifications = [],
  onMarkAllNotificationsRead,
  onClearNotifications,
  onDeleteNotification,
  notifPermission = 'default',
  onEnableBrowserNotifs,
  onToggleSystemSwitch,
  myCoords = null,
  gpsPermission = 'prompt',
  gpsError = null,
  onRequestPhoneLocation,
}: DashboardModalsProps) {
  // Sage AI state (persisted per member locally so users can review or delete history anytime)
  const sageHistoryKey = `sage_ai_history_${currentMember.id}`;
  const [sageChat, setSageChat] = useState<SageChatMessage[]>(() => {
    try {
      const raw = localStorage.getItem(`sage_ai_history_${currentMember.id}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [sageInput, setSageInput] = useState('');
  const [postDraft, setPostDraft] = useState<CompanyPostDraft | null>(null);
  const [excelInitialDocId, setExcelInitialDocId] = useState<string | null>(null);
  const [fileDeleteTarget, setFileDeleteTarget] = useState<CollectionDocument | null>(null);
  const [fileToast, setFileToast] = useState<string | null>(null);
  const [sageLoading, setSageLoading] = useState(false);
  const [sageError, setSageError] = useState<string | null>(null);
  const [sageImageMode, setSageImageMode] = useState(false);
  const [sageImageAspectRatio, setSageImageAspectRatio] = useState<SageImageAspectRatio>('1:1');
  const [voiceCallOpen, setVoiceCallOpen] = useState(false);
  const [speakingMsgIdx, setSpeakingMsgIdx] = useState<number | null>(null);
  const ttsAudioRef = React.useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(sageHistoryKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setSageChat(Array.isArray(parsed) ? parsed : []);
    } catch {
      setSageChat([]);
    }
  }, [sageHistoryKey]);

  useEffect(() => {
    try {
      if (sageChat.length === 0) {
        localStorage.removeItem(sageHistoryKey);
      } else {
        const cleanList = sageChat
          .filter((m) => !m.isGeneratingImage)
          .slice(-80);
        try {
          localStorage.setItem(sageHistoryKey, JSON.stringify(cleanList));
        } catch {
          // If storage quota is tight, strip oldest SVG payloads and retry once
          const compact = cleanList.map((m, i) =>
            i < cleanList.length - 4 && (m.imageSvg || m.imageUrl)
              ? { role: m.role, text: m.text || `[Image: ${m.imageTitle || 'Artwork'}]` }
              : m
          );
          localStorage.setItem(sageHistoryKey, JSON.stringify(compact));
        }
      }
    } catch {
      // ignore storage quota errors
    }
  }, [sageChat, sageHistoryKey]);

  // Learn state
  const [learnTitle, setLearnTitle] = useState('');
  const [learnCategory, setLearnCategory] = useState('Operations');
  const [learnSummary, setLearnSummary] = useState('');
  const [learnTakeaways, setLearnTakeaways] = useState('');
  const [expandedLearnId, setExpandedLearnId] = useState<string | null>(null);

  // Messaging deep-link state
  const [chatInitialPeerId, setChatInitialPeerId] = useState<string | null>(null);
  const [chatInitialGroupId, setChatInitialGroupId] = useState<string | null>(null);

  // Profile state
  const [profName, setProfName] = useState(currentMember.fullName);
  const [profPhone, setProfPhone] = useState(currentMember.phone || '');
  const [profBio, setProfBio] = useState(currentMember.bio || '');
  const [profColor, setProfColor] = useState(currentMember.color);
  const [profPresence, setProfPresence] = useState<PresenceStatus>(
    currentMember.presence || prefs.presenceStatus || 'online'
  );
  const [profSaved, setProfSaved] = useState<string | null>(null);
  const [profErr, setProfErr] = useState<string | null>(null);
  const [profSaving, setProfSaving] = useState(false);

  // Password reset state (Firebase Auth)
  const [pwdMsg, setPwdMsg] = useState<string | null>(null);
  const [pwdErr, setPwdErr] = useState<string | null>(null);

  // Quiz state
  const [quizTopic, setQuizTopic] = useState('');
  const [quizGenerating, setQuizGenerating] = useState(false);
  const [quizGenError, setQuizGenError] = useState<string | null>(null);
  const [customQ, setCustomQ] = useState('');
  const [customOpts, setCustomOpts] = useState(['', '', '', '']);
  const [customCorrect, setCustomCorrect] = useState(0);
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizSelected, setQuizSelected] = useState<number | null>(null);
  const [quizScore, setQuizScore] = useState(0);
  const [quizFinished, setQuizFinished] = useState(false);

  // Stories
  const [newStoryText, setNewStoryText] = useState('');
  const [newStoryMediaUrl, setNewStoryMediaUrl] = useState<string | null>(null);
  const [switchingAccount, setSwitchingAccount] = useState(false);

  // Quick Note
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteSavedMsg, setNoteSavedMsg] = useState(false);

  // Calculator
  const [calcExpr, setCalcExpr] = useState('0');
  const [calcMode, setCalcMode] = useState<'standard' | 'compound'>('standard');
  const [monthlySave, setMonthlySave] = useState('1000');
  const [annualRate, setAnnualRate] = useState('10');
  const [yearsGrow, setYearsGrow] = useState('10');

  // Device Permissions (Microphone & GPS)
  const [micPerm, setMicPerm] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('prompt');
  const [micChecking, setMicChecking] = useState(false);
  const [micFeedback, setMicFeedback] = useState<string | null>(null);
  const [rawCallHistory, setRawCallHistory] = useState<CallSession[]>([]);

  const isAdmin = isAdminOrOwnerRole(currentMember.role);

  useEffect(() => {
    if (isGuest || !currentMember.id || activeModal !== 'sage') {
      if (isGuest || !currentMember.id) setRawCallHistory([]);
      return;
    }
    return subscribeCallHistory(
      currentMember.id,
      (calls) => setRawCallHistory(calls),
      () => {
        // Leave empty silently if call history cannot be read right now
      }
    );
  }, [currentMember.id, isGuest, activeModal]);

  useEffect(() => {
    let active = true;
    let statusObj: PermissionStatus | null = null;
    const sync = () => {
      if (active && statusObj) setMicPerm(statusObj.state);
    };
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((st) => {
          if (!active) return;
          statusObj = st;
          setMicPerm(st.state);
          st.addEventListener?.('change', sync);
        })
        .catch(() => {
          if (active) setMicPerm('unknown');
        });
    } else {
      setMicPerm('unknown');
    }
    return () => {
      active = false;
      statusObj?.removeEventListener?.('change', sync);
    };
  }, []);

  const handleRequestMicPermission = async () => {
    setMicChecking(true);
    setMicFeedback(null);
    try {
      const res = await acquireMicrophoneOrCamera({ needVideo: false });
      if (res.stream) {
        res.stream.getTracks().forEach((t) => t.stop());
        setMicPerm('granted');
        setMicFeedback('Microphone permission is active for calls and voice notes.');
        playUiChime(prefs.soundEnabled, 840);
      } else {
        if (res.isBlocked) setMicPerm('denied');
        setMicFeedback(res.errorMsg || 'Unable to access microphone.');
      }
    } finally {
      setMicChecking(false);
    }
  };

  useEffect(() => {
    setProfName(currentMember.fullName);
    setProfPhone(currentMember.phone || '');
    setProfBio(currentMember.bio || '');
    setProfColor(currentMember.color);
    setProfPresence(currentMember.presence || prefs.presenceStatus || 'online');
  }, [currentMember, prefs.presenceStatus]);

  useEffect(() => {
    if (initialChatPeerId) {
      setChatInitialGroupId(null);
      setChatInitialPeerId(initialChatPeerId);
    }
  }, [initialChatPeerId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeModal) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeModal, onClose]);

  if (!activeModal) return null;

  const isImageGenerationPrompt = (text: string): boolean => {
    return /^(?:please\s+|can you\s+|could you\s+)?(?:create|generate|draw|make|design|paint|sketch|illustrate)\s+(?:me\s+)?(?:an?\s+)?(?:image|picture|photo|illustration|art|artwork|logo|icon|poster|banner|graphic|drawing)\b/i.test(
      text.trim()
    );
  };

  const generateSageImage = async (promptRaw: string, ratio: SageImageAspectRatio = sageImageAspectRatio) => {
    const promptText = promptRaw.trim();
    if (!promptText || sageLoading) return;

    setSageError(null);
    setSageInput('');
    const priorHistory = sageChat;
    setSageChat([
      ...priorHistory,
      { role: 'user', text: promptText },
      {
        role: 'model',
        text: '',
        imagePrompt: promptText,
        imageAspectRatio: ratio,
        isGeneratingImage: true,
      },
    ]);
    setSageLoading(true);

    try {
      const idToken = await getToken();
      if (!idToken) throw new Error('Please sign in or enter Guest Mode to create images.');

      const resp = await fetch('/api/sage/image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ prompt: promptText, aspectRatio: ratio }),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        svg?: string;
        title?: string;
        width?: number;
        height?: number;
        aspectRatio?: SageImageAspectRatio;
        error?: string;
      };

      if (!resp.ok || !data.svg) {
        throw new Error(data.error || 'Could not generate image.');
      }

      const safeDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data.svg)}`;
      setSageChat([
        ...priorHistory,
        { role: 'user', text: promptText },
        {
          role: 'model',
          text: `Created vector artwork for "${data.title || promptText}". Tap Save PNG to store it in your Sage Connect Media folder.`,
          imageUrl: safeDataUrl,
          imageSvg: data.svg,
          imageTitle: data.title || promptText.slice(0, 48),
          imagePrompt: promptText,
          imageWidth: data.width || 1024,
          imageHeight: data.height || 1024,
          imageAspectRatio: data.aspectRatio || ratio,
        },
      ]);
      playUiChime(prefs.soundEnabled, 820);
    } catch (err: unknown) {
      setSageChat([...priorHistory, { role: 'user', text: promptText }]);
      setSageError(err instanceof Error ? err.message : 'Image generation failed.');
    } finally {
      setSageLoading(false);
    }
  };

  const askSage = async (customPrompt?: string) => {
    const promptText = (customPrompt ?? sageInput).trim();
    if (!promptText || sageLoading) return;

    if (sageImageMode || isImageGenerationPrompt(promptText)) {
      await generateSageImage(promptText, sageImageAspectRatio);
      return;
    }

    setSageError(null);
    if (!customPrompt) setSageInput('');
    const priorHistory = sageChat;
    const textHistory = priorHistory.map((m) => ({
      role: m.role,
      text: m.text || (m.imageTitle ? `[Generated image: ${m.imageTitle}]` : ''),
    }));
    setSageChat([...priorHistory, { role: 'user', text: promptText }, { role: 'model', text: '' }]);
    setSageLoading(true);

    try {
      const idToken = await getToken();
      if (!idToken) throw new Error('Please sign in or enter Guest Mode to use Sage AI.');
      const contextPayload = buildSageContextPayload();

      await streamSageReply(
        idToken,
        promptText,
        textHistory,
        (accumulated) => {
          setSageChat([...priorHistory, { role: 'user', text: promptText }, { role: 'model', text: accumulated }]);
        },
        contextPayload
      );
      playUiChime(prefs.soundEnabled, 780);
    } catch (err: unknown) {
      setSageChat([...priorHistory, { role: 'user', text: promptText }]);
      setSageError(err instanceof Error ? err.message : 'Sage AI request failed.');
    } finally {
      setSageLoading(false);
    }
  };

  const buildSageContextPayload = (): SageContextPayload => {
    const memberIdSet = new Set(members.map((m) => m.id));
    const perfMap = new Map<
      string,
      { name: string; completedCount: number; openCount: number; highPriorityOpen: number }
    >();

    for (const m of members) {
      perfMap.set(m.id, {
        name: m.fullName,
        completedCount: 0,
        openCount: 0,
        highPriorityOpen: 0,
      });
    }

    for (const t of workspace.tasks) {
      const matched =
        (t.assigneeUid && perfMap.has(t.assigneeUid) && t.assigneeUid) ||
        members.find(
          (m) => m.fullName.trim().toLowerCase() === (t.assigneeName || '').trim().toLowerCase()
        )?.id;
      const key = matched || `name:${(t.assigneeName || 'Unassigned').trim()}`;
      const existing = perfMap.get(key) || {
        name: t.assigneeName || 'Unassigned',
        completedCount: 0,
        openCount: 0,
        highPriorityOpen: 0,
      };
      if (t.done) {
        existing.completedCount += 1;
      } else {
        existing.openCount += 1;
        if (t.priority === 'high') existing.highPriorityOpen += 1;
      }
      perfMap.set(key, existing);
    }

    const taskPerformance = Array.from(perfMap.values())
      .filter((p) => p.completedCount > 0 || p.openCount > 0)
      .sort((a, b) => b.completedCount - a.completedCount || a.openCount - b.openCount)
      .slice(0, 20);

    let totalIncome = 0;
    let totalExpense = 0;
    const catTotals = new Map<string, number>();
    for (const e of workspace.expenses) {
      const amt = Number(e.amount) || 0;
      if (e.kind === 'income') totalIncome += amt;
      else totalExpense += amt;
      const cat = e.category?.trim() || 'General';
      catTotals.set(cat, (catTotals.get(cat) || 0) + amt);
    }
    const topCategories = Array.from(catTotals.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([cat]) => cat);

    // STRICT SINGLE-COMPANY PRIVACY: only include calls where BOTH peers belong to this company
    const companyCalls = rawCallHistory
      .filter((c) => memberIdSet.has(c.callerUid) && memberIdSet.has(c.calleeUid))
      .slice(0, 20);

    return {
      companyName: company.name,
      industry: company.industry,
      memberName: currentMember.fullName,
      memberRole: currentMember.role,
      memberPosition: currentMember.position,
      memberPhone: currentMember.phone || undefined,
      memberBio: currentMember.bio || undefined,
      memberPresence: currentMember.presence || prefs.presenceStatus || 'online',
      isGuest,
      memberCount: members.length,
      groups: workspace.groups.map((g) => g.name).slice(0, 12),
      membersDirectory: members.slice(0, 40).map((m) => ({
        fullName: m.fullName,
        role: m.role,
        position: m.position,
        presence: m.presence || undefined,
        phone: m.phone || undefined,
      })),
      taskPerformance,
      financeSummary: {
        totalIncome,
        totalExpense,
        netBalance: totalIncome - totalExpense,
        topCategories,
        entryCount: workspace.expenses.length,
      },
      callAttendance: {
        note:
          companyCalls.length > 0
            ? 'Showing only calls recorded between members of this company where you participated. Calls involving other companies or private rooms you did not join are excluded.'
            : 'No voice or video calls between members of this company are recorded in your call log yet. Do not guess or invent absent members.',
        totalRecorded: companyCalls.length,
        recentCalls: companyCalls.map((c) => ({
          mode: c.mode,
          status: c.status,
          participants: [c.callerName, c.calleeName].filter(Boolean),
          when: c.createdAt,
        })),
      },
      openTasks: workspace.tasks
        .filter((t) => !t.done)
        .slice(0, 12)
        .map((t) => ({
          title: t.title,
          due: t.due,
          priority: t.priority,
          assigneeName: t.assigneeName,
        })),
      upcomingEvents: workspace.events.slice(0, 8).map((e) => ({
        title: e.title,
        date: e.date,
        startTime: e.startTime,
        location: e.location,
      })),
      recentAnnouncements: workspace.announcements.slice(0, 6).map((a) => ({
        title: a.title,
        message: a.message,
        author: a.author,
      })),
      documentsCount: workspace.documents.length,
    };
  };

  const handleListenSageMessage = async (idx: number, text: string) => {
    if (speakingMsgIdx === idx) {
      ttsAudioRef.current?.pause();
      setSpeakingMsgIdx(null);
      return;
    }
    try {
      ttsAudioRef.current?.pause();
      setSpeakingMsgIdx(idx);
      setSageError(null);
      const token = await getToken();
      if (!token) throw new Error('Please sign in or enter Guest Mode to play voice.');
      let chosenVoice = 'Zephyr';
      try {
        chosenVoice = localStorage.getItem('sage_ai_preferred_voice') || 'Zephyr';
      } catch {
        // ignore
      }
      const resp = await fetch('/api/sage/tts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text, voice: chosenVoice }),
      });
      const data = (await resp.json()) as { audioBase64?: string; mimeType?: string; error?: string };
      if (!resp.ok || !data.audioBase64) {
        throw new Error(data.error || 'Voice playback failed.');
      }
      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      ttsAudioRef.current = audio;
      audio.onended = () => setSpeakingMsgIdx(null);
      audio.onerror = () => setSpeakingMsgIdx(null);
      await audio.play();
    } catch (err: unknown) {
      setSpeakingMsgIdx(null);
      setSageError(err instanceof Error ? err.message : 'Could not play voice reply.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfErr(null);
    setProfSaved(null);
    setProfSaving(true);
    try {
      const cleanName = profName.trim() || currentMember.fullName;
      if (!isGuest && auth.currentUser) {
        await updateMemberProfileInFirestore(auth.currentUser, company.id, {
          fullName: cleanName,
          phone: profPhone.trim(),
          bio: profBio.trim(),
          color: profColor,
          presence: profPresence,
        });
      }
      const initials =
        cleanName
          .split(/\s+/)
          .filter(Boolean)
          .map((p) => p[0])
          .join('')
          .toUpperCase()
          .slice(0, 2) || currentMember.initials;
      onUpdateCurrentMember({
        ...currentMember,
        fullName: cleanName,
        phone: profPhone.trim(),
        bio: profBio.trim(),
        color: profColor,
        presence: profPresence,
        initials,
      });
      onUpdatePrefs({ presenceStatus: profPresence });
      setProfSaved(isGuest ? 'Guest profile updated locally!' : 'Profile saved!');
      if (!isGuest) await onRefreshWorkspace();
      playUiChime(prefs.soundEnabled, 800);
      setTimeout(() => setProfSaved(null), 2200);
    } catch (err: unknown) {
      setProfErr(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setProfSaving(false);
    }
  };

  const handleSendResetPassword = async () => {
    setPwdErr(null);
    setPwdMsg(null);
    const email = auth.currentUser?.email;
    if (!email) {
      setPwdErr('No email address linked to this account.');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      setPwdMsg(`Password reset email sent to ${email}.`);
      playUiChime(prefs.soundEnabled, 840);
    } catch (err: unknown) {
      setPwdErr(err instanceof Error ? err.message : 'Unable to send reset email.');
    }
  };

  const handlePresenceQuickChange = async (status: PresenceStatus) => {
    onUpdatePrefs({ presenceStatus: status });
    onUpdateCurrentMember({ ...currentMember, presence: status });
    if (auth.currentUser) {
      await updateMemberProfileInFirestore(auth.currentUser, company.id, {
        fullName: currentMember.fullName,
        phone: currentMember.phone || '',
        bio: currentMember.bio || '',
        color: currentMember.color,
        presence: status,
      }).catch(() => undefined);
    }
    playUiChime(prefs.soundEnabled, 740);
  };

  const generateQuizWithSage = async () => {
    const topic = quizTopic.trim() || `${company.industry} Strategy & Operations`;
    setQuizGenError(null);
    setQuizGenerating(true);
    try {
      const idToken = await getToken();
      if (!idToken) throw new Error('Please sign in again.');
      const res = await apiRequest<{ questions: QuizQuestion[] }>('/api/sage/quiz', {
        method: 'POST',
        token: idToken,
        body: { topic, count: 4 },
      });
      if (res.questions.length > 0) {
        updateWorkspace((w) => ({
          ...w,
          quizQuestions: [...w.quizQuestions, ...res.questions],
        }));
        setQuizTopic('');
        playUiChime(prefs.soundEnabled, 820);
      }
    } catch (err: unknown) {
      setQuizGenError(err instanceof Error ? err.message : 'Unable to generate quiz.');
    } finally {
      setQuizGenerating(false);
    }
  };

  const evaluateCalc = (expr: string): string => {
    const cleaned = expr.replace(/[^0-9+\-*/.()]/g, '');
    if (!cleaned) return '0';
    try {
      const tokens = cleaned.match(/(\d+\.?\d*|[+\-*/()])/g);
      if (!tokens) return '0';
      const out: number[] = [];
      const ops: string[] = [];
      const prec: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2 };
      const applyOp = () => {
        const op = ops.pop();
        const b = out.pop() ?? 0;
        const a = out.pop() ?? 0;
        if (op === '+') out.push(a + b);
        else if (op === '-') out.push(a - b);
        else if (op === '*') out.push(a * b);
        else if (op === '/') out.push(b === 0 ? 0 : a / b);
      };
      for (const tok of tokens) {
        if (!Number.isNaN(Number(tok))) out.push(Number(tok));
        else if (tok === '(') ops.push(tok);
        else if (tok === ')') {
          while (ops.length && ops[ops.length - 1] !== '(') applyOp();
          ops.pop();
        } else if (prec[tok]) {
          while (ops.length && ops[ops.length - 1] !== '(' && prec[ops[ops.length - 1]] >= prec[tok]) {
            applyOp();
          }
          ops.push(tok);
        }
      }
      while (ops.length) applyOp();
      const res = out[0] ?? 0;
      return Number.isFinite(res) ? String(Number(res.toFixed(6))) : '0';
    } catch {
      return '0';
    }
  };

  const compoundPreview = (() => {
    const pmt = Math.max(0, Number(monthlySave) || 0);
    const r = Math.max(0, Number(annualRate) || 0) / 100 / 12;
    const n = Math.max(1, Number(yearsGrow) || 1) * 12;
    if (r === 0) return pmt * n;
    return pmt * ((Math.pow(1 + r, n) - 1) / r);
  })();

  const openPrivateChat = (peerId: string) => {
    setChatInitialGroupId(null);
    setChatInitialPeerId(peerId);
    onOpenModal('messages');
  };

  const openGroupChat = (groupId: string) => {
    setChatInitialPeerId(null);
    setChatInitialGroupId(groupId);
    onOpenModal('messages');
  };

  const isFullBleedMessaging =
    activeModal === 'messages' ||
    activeModal === 'calls' ||
    activeModal === 'binance' ||
    activeModal === 'tasks' ||
    activeModal === 'sage' ||
    activeModal === 'workspace' ||
    activeModal === 'meetings' ||
    activeModal === 'excel' ||
    activeModal === 'settings' ||
    activeModal === 'guide';

  return (
    <div
      className="app-subpanel"
      role="dialog"
      aria-modal="true"
      aria-label={MODAL_TITLES[activeModal]}
    >
      {!isFullBleedMessaging && (
        <div className="subpanel-header">
          <button
            type="button"
            className="subpanel-back"
            aria-label="Go Back"
            onClick={onClose}
          >
            <i className="fa-solid fa-arrow-left" />
          </button>
          <h3 className="text-sm font-extrabold text-slate-900 truncate px-2">
            {MODAL_TITLES[activeModal]}
          </h3>
          <button
            type="button"
            className="subpanel-back"
            aria-label="Close Panel"
            onClick={onClose}
          >
            <i className="fa-solid fa-xmark" />
          </button>
        </div>
      )}

      <div
        className={
          isFullBleedMessaging
            ? 'flex-1 min-h-0 flex flex-col overflow-hidden p-0'
            : 'subpanel-body space-y-3'
        }
      >
        {/* WORKSPACE STUDIO (Setup, Versus Split-Screen, Dual Radial Wheel, Live Mic & Accept/Reject Proposals) */}
        {activeModal === 'workspace' && (
          <WorkspaceStudioNew
            company={company}
            currentMember={currentMember}
            members={members}
            events={workspace.events || []}
            soundEnabled={prefs.soundEnabled}
            localPhotoUrl={localPhotoUrl}
            initialRoomId={initialWorkspaceRoomId}
            onClearInitialRoom={onClearInitialWorkspaceRoom}
            getToken={getToken}
            onBack={onClose}
            onOpenNotifications={() => onOpenModal('notifications')}
            onPostToCompany={(draft) => {
              setPostDraft(draft);
              onOpenModal('posts');
            }}
          />
        )}

        {/* MEETINGS & GOVERNANCE (Code Rules, Role Wheels, Agenda/Attendance/Discussion/Proposals/Overall) */}
        {activeModal === 'meetings' && (
          <MeetingsHub
            company={company}
            currentMember={currentMember}
            members={members}
            soundEnabled={prefs.soundEnabled}
            getToken={getToken}
            onBack={onClose}
            onPostToCompany={(draft) => {
              setPostDraft(draft);
              onOpenModal('posts');
            }}
          />
        )}

        {/* STANDALONE EXCEL STUDIO (Ask Rows & Columns → Create Excel → Math Formulas, Extract Table, Download & Delete) */}
        {activeModal === 'excel' && (
          <ExcelStudio
            documents={workspace.documents}
            initialDocId={excelInitialDocId}
            soundEnabled={prefs.soundEnabled}
            onCreateDoc={onCreateDoc}
            onUpdateDoc={(updated) => {
              updateWorkspace((w) => ({
                ...w,
                documents: w.documents.map((d) => (d.id === updated.id ? updated : d)),
              }));
            }}
            onDeleteDoc={(docId) => {
              updateWorkspace((w) => ({
                ...w,
                documents: w.documents.filter((d) => d.id !== docId),
              }));
              setExcelInitialDocId((prev) => (prev === docId ? null : prev));
            }}
            onPostToCompany={(draft) => {
              setPostDraft(draft);
              onOpenModal('posts');
            }}
            onBack={() => {
              setExcelInitialDocId(null);
              onClose();
            }}
          />
        )}

        {/* SAGE AI (FULL-BLEED SLEEK DARK CHAT) */}
        {activeModal === 'sage' && (
          <div className="relative h-full w-full flex flex-col bg-black overflow-hidden">
            <SageAiChatView
              companyName={company.name}
              memberName={currentMember.fullName}
              messages={sageChat}
              inputValue={sageInput}
              loading={sageLoading}
              error={sageError}
              speakingMsgIdx={speakingMsgIdx}
              soundEnabled={prefs.soundEnabled}
              imageMode={sageImageMode}
              imageAspectRatio={sageImageAspectRatio}
              onChangeImageMode={setSageImageMode}
              onChangeImageAspectRatio={setSageImageAspectRatio}
              onChangeInput={setSageInput}
              onSend={(promptText) => void askSage(promptText)}
              onGenerateImage={(promptText, ratio) => void generateSageImage(promptText, ratio)}
              onClearChat={() => setSageChat([])}
              onDeleteMessage={(idx) =>
                setSageChat((prev) => prev.filter((_, i) => i !== idx))
              }
              onListenMessage={(idx, text) => void handleListenSageMessage(idx, text)}
              onSaveToDoc={(text) => {
                onCreateDoc(
                  `Sage AI Note (${new Date().toLocaleDateString()})`,
                  `<h2>Sage AI Advisory</h2><p>${text.replace(/\n/g, '<br/>')}</p>`
                );
                onOpenModal('files');
              }}
              onOpenVoiceCall={() => setVoiceCallOpen(true)}
              onBack={onClose}
              getToken={getToken}
            />

            <SageVoiceCallOverlay
              isOpen={voiceCallOpen}
              onClose={() => setVoiceCallOpen(false)}
              getToken={getToken}
              memberName={currentMember.fullName}
              companyName={company.name}
              history={sageChat}
              contextPayload={buildSageContextPayload()}
              onAppendTurn={(userText, modelText) => {
                setSageChat((prev) => [
                  ...prev,
                  { role: 'user', text: userText },
                  { role: 'model', text: modelText },
                ]);
              }}
            />
          </div>
        )}

        {/* SAGE COUNT (ACCOUNTANT LEDGER, WALLETS, VAULTS, BUDGETS, INVOICES & RECONCILIATION) */}
        {activeModal === 'sagecount' && (
          <SageCountHub
            company={company}
            currentMember={currentMember}
            isGuest={isGuest}
            onExportToSheets={(title, sheetData, currency) => {
              const block: DocBlock = {
                id: `blk_${Date.now()}`,
                type: 'excel',
                title,
                sheetData,
                sheetFreezeHeader: true,
                sheetCurrency: currency,
              };
              const doc = onCreateDoc(title, `<p>${title} exported from Sage Count.</p>`, [block]);
              setExcelInitialDocId(doc.id);
              onOpenModal('excel');
            }}
          />
        )}

        {/* PRIVATE 1-TO-1, GROUP MESSAGING, CALL HISTORY & SAGE CONTACTS HUB */}
        {(activeModal === 'messages' || activeModal === 'calls') && (() => {
          const handlePersistContact = (entry: ContactEntry) => {
            updateWorkspace((w) => {
              const prevMap = w.memberContacts || {};
              const list = (prevMap[currentMember.id] || []) as ContactEntry[];
              const normPhone = entry.phone.replace(/\s+/g, '');
              const existingIdx = list.findIndex(
                (c) =>
                  c.id === entry.id ||
                  (normPhone && c.phone.replace(/\s+/g, '') === normPhone)
              );
              const nextList =
                existingIdx >= 0
                  ? list.map((c, idx) => (idx === existingIdx ? entry : c))
                  : [entry, ...list];
              return {
                ...w,
                memberContacts: {
                  ...prevMap,
                  [currentMember.id]: nextList,
                },
              };
            });
            if (!isGuest && auth.currentUser) {
              void saveMyContactInFirestore(auth.currentUser.uid, entry).catch(() => undefined);
            }
          };
          const handleRemoveContact = (contactId: string) => {
            updateWorkspace((w) => {
              const prevMap = w.memberContacts || {};
              const list = (prevMap[currentMember.id] || []) as ContactEntry[];
              return {
                ...w,
                memberContacts: {
                  ...prevMap,
                  [currentMember.id]: list.filter((c) => c.id !== contactId),
                },
              };
            });
            if (!isGuest && auth.currentUser) {
              void deleteMyContactInFirestore(auth.currentUser.uid, contactId).catch(() => undefined);
            }
          };
          return (
            <MessagingHub
              key={activeModal}
              initialTab={activeModal === 'calls' ? 'calls' : 'dm'}
              company={company}
              currentMember={currentMember}
              members={members}
              groups={workspace.groups}
              stories={workspace.stories}
              allOrgs={allOrgs}
              getToken={getToken}
              unreadCount={notifications.filter((n) => !n.read).length}
              onRefresh={onRefreshWorkspace}
              prefs={prefs}
              onUpdatePrefs={onUpdatePrefs}
              initialPeerId={activeModal === 'calls' ? null : chatInitialPeerId}
              initialGroupId={activeModal === 'calls' ? null : chatInitialGroupId}
              onBack={onClose}
              onOpenModal={onOpenModal}
              onOpenContacts={() => onOpenModal('comrades')}
              onStartCall={onStartCall}
              onSwitchOrg={onSwitchOrg}
              onMarkAllRead={onMarkAllNotificationsRead}
              onCreateGroup={(group) => {
                updateWorkspace((w) => ({
                  ...w,
                  groups: [group, ...w.groups],
                }));
              }}
              onAddStory={(story) => {
                updateWorkspace((w) => ({
                  ...w,
                  stories: [story, ...w.stories],
                }));
              }}
              onDeleteStory={(storyId) => {
                updateWorkspace((w) => ({
                  ...w,
                  stories: w.stories.filter((s) => s.id !== storyId),
                }));
              }}
              onLikeStory={(storyId) => {
                updateWorkspace((w) => ({
                  ...w,
                  stories: w.stories.map((s) => {
                    if (s.id !== storyId) return s;
                    const liked = s.likedBy.includes(currentMember.id);
                    return {
                      ...s,
                      likedBy: liked
                        ? s.likedBy.filter((id) => id !== currentMember.id)
                        : [...s.likedBy, currentMember.id],
                    };
                  }),
                }));
              }}
              isGuest={isGuest}
              onSwitchAccount={onSwitchAccount}
              savedContacts={(workspace.memberContacts?.[currentMember.id] || []) as ContactEntry[]}
              onSaveContact={handlePersistContact}
              onDeleteContact={handleRemoveContact}
            />
          );
        })()}

        {/* TEAMS, ORGANIZATIONS, DEPARTMENTS, GROUPS, COMRADES & CONTACTS */}
        {(activeModal === 'teams' || activeModal === 'groups' || activeModal === 'comrades') && (
          <TeamsHub
            key={activeModal}
            initialTab={
              activeModal === 'comrades'
                ? 'contacts'
                : activeModal === 'teams'
                ? 'orgs'
                : 'groups'
            }
            company={company}
            currentMember={currentMember}
            members={members}
            allOrgs={allOrgs}
            workspace={workspace}
            onRefresh={onRefreshWorkspace}
            onSwitchOrg={onSwitchOrg}
            onOpenPrivateChat={openPrivateChat}
            onOpenGroupChat={openGroupChat}
            onStartCall={onStartCall}
            onSaveContact={(entry) => {
              updateWorkspace((w) => {
                const prevMap = w.memberContacts || {};
                const list = (prevMap[currentMember.id] || []) as ContactEntry[];
                const normPhone = entry.phone.replace(/\s+/g, '');
                const existingIdx = list.findIndex(
                  (c) =>
                    c.id === entry.id ||
                    (normPhone && c.phone.replace(/\s+/g, '') === normPhone)
                );
                const nextList =
                  existingIdx >= 0
                    ? list.map((c, idx) => (idx === existingIdx ? entry : c))
                    : [entry, ...list];
                return {
                  ...w,
                  memberContacts: {
                    ...prevMap,
                    [currentMember.id]: nextList,
                  },
                };
              });
              if (!isGuest && auth.currentUser) {
                void saveMyContactInFirestore(auth.currentUser.uid, entry).catch(() => undefined);
              }
            }}
            onDeleteContact={(contactId) => {
              updateWorkspace((w) => {
                const prevMap = w.memberContacts || {};
                const list = (prevMap[currentMember.id] || []) as ContactEntry[];
                return {
                  ...w,
                  memberContacts: {
                    ...prevMap,
                    [currentMember.id]: list.filter((c) => c.id !== contactId),
                  },
                };
              });
              if (!isGuest && auth.currentUser) {
                void deleteMyContactInFirestore(auth.currentUser.uid, contactId).catch(() => undefined);
              }
            }}
            onOpenCalls={() => onOpenModal('calls')}
            updateWorkspace={updateWorkspace}
          />
        )}

        {/* TASKS WORKFLOW HUB (UPGRADED) */}
        {activeModal === 'tasks' && (
          <TasksWorkflowHub
            company={company}
            currentMember={currentMember}
            members={members}
            tasks={workspace.tasks || []}
            soundEnabled={prefs.soundEnabled}
            onBack={onClose}
            onAddTask={(task) =>
              updateWorkspace((w) => ({
                ...w,
                tasks: [task, ...(w.tasks || [])],
              }))
            }
            onUpdateTask={(task) =>
              updateWorkspace((w) => ({
                ...w,
                tasks: (w.tasks || []).map((t) => (t.id === task.id ? task : t)),
              }))
            }
            onDeleteTask={(id) =>
              updateWorkspace((w) => ({
                ...w,
                tasks: (w.tasks || []).filter((t) => t.id !== id),
              }))
            }
            onBulkUpdateTasks={(updater) =>
              updateWorkspace((w) => ({
                ...w,
                tasks: updater(w.tasks || []),
              }))
            }
          />
        )}

        {/* CALENDAR & DEADLINES */}
        {activeModal === 'calendar' && (
          <TasksCalendarHub
            key="calendar"
            mode="calendar"
            company={company}
            currentMember={currentMember}
            members={members}
            workspace={workspace}
            onRefresh={onRefreshWorkspace}
          />
        )}

        {/* LIVE MAPS & NEARBY PEOPLE */}
        {activeModal === 'maps' && (
          <LiveMapsHub
            company={company}
            currentMember={currentMember}
            members={members}
            prefs={prefs}
            onUpdatePrefs={onUpdatePrefs}
            onToggleSystemSwitch={onToggleSystemSwitch || (() => onUpdatePrefs({ systemActive: !prefs.systemActive }))}
            isGuest={isGuest}
            myCoords={myCoords}
            gpsPermission={gpsPermission}
            gpsError={gpsError}
            onRequestPhoneLocation={onRequestPhoneLocation || (async () => undefined)}
            onOpenPrivateChat={openPrivateChat}
            onStartCall={onStartCall}
            onSwitchAccount={onSwitchAccount}
          />
        )}

        {/* NOTIFICATIONS CENTER */}
        {activeModal === 'notifications' && (
          <div className="space-y-3">
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-slate-900">Device &amp; Push Notifications</div>
                <div className="text-[11px] text-slate-500">
                  {notifPermission === 'granted'
                    ? 'Active: Receive live alerts for messages, calls & deadlines.'
                    : notifPermission === 'denied'
                    ? 'Blocked in browser settings. Enable notifications in site settings.'
                    : 'Allow notifications to get alerts even while working.'}
                </div>
              </div>
              {notifPermission !== 'granted' && onEnableBrowserNotifs && (
                <button
                  type="button"
                  onClick={() => void onEnableBrowserNotifs()}
                  className="bg-blue-600 text-white text-xs font-bold px-3 py-2 rounded-xl cursor-pointer shrink-0"
                >
                  Enable Alerts
                </button>
              )}
            </div>

            {notifications.length > 0 && (
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-bold text-slate-600">
                  {notifications.filter((n) => !n.read).length} Unread
                </span>
                <div className="flex gap-2">
                  {onMarkAllNotificationsRead && (
                    <button
                      type="button"
                      onClick={onMarkAllNotificationsRead}
                      className="text-[11px] font-bold text-blue-600 cursor-pointer"
                    >
                      Mark All Read
                    </button>
                  )}
                  {onClearNotifications && (
                    <button
                      type="button"
                      onClick={onClearNotifications}
                      className="text-[11px] font-bold text-slate-500 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            )}

            {notifications.length === 0 ? (
              <div className="bg-white p-8 rounded-2xl border border-slate-200 text-center space-y-2">
                <i className="fa-solid fa-bell-slash text-2xl text-slate-300" />
                <div className="text-xs font-bold text-slate-600">No notifications right now</div>
                <div className="text-[11px] text-slate-400">
                  Incoming messages, video calls, task deadlines, and announcements appear here.
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {notifications.map((item) => (
                  <div
                    key={item.id}
                    className={`w-full p-3.5 rounded-2xl border transition flex items-start gap-2.5 ${
                      item.read
                        ? 'bg-white border-slate-200'
                        : 'bg-blue-50 border-blue-200 shadow-sm'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (item.targetModal) {
                          if (item.peerId) {
                            setChatInitialGroupId(null);
                            setChatInitialPeerId(item.peerId);
                          }
                          onOpenModal(item.targetModal);
                        }
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer flex items-start gap-3"
                    >
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-xs shrink-0 ${
                          item.kind === 'call'
                            ? 'bg-emerald-100 text-emerald-700'
                            : item.kind === 'deadline'
                            ? 'bg-amber-100 text-amber-700'
                            : item.kind === 'announcement'
                            ? 'bg-purple-100 text-purple-700'
                            : 'bg-blue-100 text-blue-700'
                        }`}
                      >
                        <i
                          className={`fa-solid ${
                            item.kind === 'call'
                              ? 'fa-video'
                              : item.kind === 'deadline'
                              ? 'fa-clock'
                              : item.kind === 'announcement'
                              ? 'fa-bullhorn'
                              : 'fa-comment-dots'
                          }`}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {item.title}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {new Date(item.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{item.body}</p>
                      </div>
                    </button>
                    {onDeleteNotification && (
                      <button
                        type="button"
                        onClick={() => onDeleteNotification(item.id)}
                        title="Delete notification"
                        aria-label={`Delete notification ${item.title}`}
                        className="w-6 h-6 shrink-0 rounded-full hover:bg-rose-100 text-slate-400 hover:text-rose-600 text-sm font-bold flex items-center justify-center cursor-pointer"
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* PROFILE SCREEN */}
        {activeModal === 'profile' && (
          <div className="space-y-3">
            <div className="bg-gradient-to-br from-slate-900 to-indigo-950 text-white p-5 rounded-2xl flex items-center gap-4">
              {localPhotoUrl ? (
                <img
                  src={localPhotoUrl}
                  alt={currentMember.fullName}
                  className="w-16 h-16 rounded-full object-cover shrink-0 border-2 border-white/60"
                />
              ) : (
                <div
                  className="w-16 h-16 rounded-full flex items-center justify-center text-lg font-extrabold shrink-0 border-2 border-white/40"
                  style={{ backgroundColor: profColor }}
                >
                  {currentMember.initials}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-base font-extrabold truncate">{currentMember.fullName}</div>
                <div className="text-xs text-amber-300 font-bold truncate">
                  {currentMember.position} · {currentMember.role}
                </div>
                <div className="text-[11px] text-slate-300 mt-0.5 truncate">
                  {company.name} · {isGuest ? 'Guest Mode (Local)' : currentMember.loginId}
                </div>
              </div>
            </div>

            {/* Direct Picture Load from Phone Gallery */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">
                Profile Picture from Phone Gallery
              </div>
              <div className="flex flex-wrap gap-2">
                <label className="flex-1 min-w-[140px] flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold py-2.5 px-3 rounded-xl cursor-pointer">
                  <i className="fa-solid fa-images" />
                  <span>Load from Phone Gallery</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const url = await compressGalleryImage(file, 360, 0.8).catch(() => null);
                      if (url && onUpdateLocalPhoto) {
                        onUpdateLocalPhoto(url);
                        setProfSaved('Profile picture updated from gallery!');
                        setTimeout(() => setProfSaved(null), 2200);
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
                {localPhotoUrl && onUpdateLocalPhoto && (
                  <button
                    type="button"
                    onClick={() => onUpdateLocalPhoto(null)}
                    className="bg-slate-100 text-slate-700 text-xs font-bold px-3 py-2.5 rounded-xl cursor-pointer"
                  >
                    Remove Photo
                  </button>
                )}
              </div>
            </div>

            <form
              onSubmit={handleSaveProfile}
              className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3"
            >
              <div>
                <label className="text-[11px] font-bold text-slate-600">Full Name</label>
                <input
                  type="text"
                  required
                  value={profName}
                  onChange={(e) => setProfName(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 mt-1 outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-600">
                  Phone Number (Private — used only for Comrades Contact matching)
                </label>
                <input
                  type="tel"
                  placeholder="+256..."
                  value={profPhone}
                  onChange={(e) => setProfPhone(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 mt-1 outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-600">Status</label>
                <div className="grid grid-cols-4 gap-1.5 mt-1">
                  {(['online', 'away', 'busy', 'offline'] as PresenceStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setProfPresence(st)}
                      className={`py-1.5 rounded-xl text-[11px] font-bold capitalize border cursor-pointer ${
                        profPresence === st
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-600">Bio / Personal Details for AI</label>
                <textarea
                  rows={2}
                  placeholder="Write a short bio, goals, or department focus..."
                  value={profBio}
                  onChange={(e) => setProfBio(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 mt-1 outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1.5">
                  Avatar Accent Color
                </label>
                <div className="flex gap-2">
                  {AVATAR_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Select color ${c}`}
                      onClick={() => setProfColor(c)}
                      className={`w-7 h-7 rounded-full cursor-pointer border-2 ${
                        profColor === c ? 'border-slate-900 scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              {profErr && <div className="text-xs text-rose-600">{profErr}</div>}
              {profSaved && <div className="text-xs text-emerald-600 font-bold">{profSaved}</div>}

              <button
                type="submit"
                disabled={profSaving}
                className="w-full bg-blue-600 text-white text-xs font-extrabold py-2.5 rounded-xl cursor-pointer disabled:opacity-60"
              >
                {profSaving ? 'Saving...' : 'Save Profile'}
              </button>
            </form>

            {/* Switch Account directly from Profile */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">Switch Account</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={switchingAccount}
                  onClick={async () => {
                    setSwitchingAccount(true);
                    try {
                      await onSwitchGoogleAccount();
                    } finally {
                      setSwitchingAccount(false);
                    }
                  }}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold py-2.5 px-2 rounded-xl cursor-pointer"
                >
                  <i className="fa-brands fa-google mr-1.5" />
                  Switch Google
                </button>
                <button
                  type="button"
                  onClick={onSwitchAccount}
                  className="bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold py-2.5 px-2 rounded-xl cursor-pointer"
                >
                  <i className="fa-solid fa-repeat mr-1.5" />
                  {isGuest ? 'Sign In / Switch' : 'Other Account'}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenModal('settings')}
              className="w-full bg-slate-200 text-slate-800 text-xs font-bold py-2.5 rounded-xl cursor-pointer"
            >
              Open Account &amp; Organization Settings
            </button>
          </div>
        )}

        {/* DARK SETTINGS VIEW */}
        {activeModal === 'settings' && (
          <SettingsDarkView
            company={company}
            currentMember={currentMember}
            isGuest={isGuest}
            localPhotoUrl={localPhotoUrl}
            allOrgs={allOrgs}
            prefs={prefs}
            notifPermission={notifPermission}
            micPerm={micPerm}
            micChecking={micChecking}
            micFeedback={micFeedback}
            gpsPermission={gpsPermission}
            gpsError={gpsError}
            onBack={onClose}
            onOpenModal={onOpenModal}
            onUpdatePrefs={onUpdatePrefs}
            onSwitchOrg={(orgId) => {
              void onSwitchOrg(orgId);
            }}
            onSwitchAccount={onSwitchAccount}
            onSwitchGoogleAccount={() => {
              void onSwitchGoogleAccount();
            }}
            onSignOut={onSignOut}
            onEnableBrowserNotifs={() => {
              if (onEnableBrowserNotifs) void onEnableBrowserNotifs();
            }}
            onTestMic={() => {
              void handleRequestMicPermission();
            }}
            onRequestLocation={() => {
              if (onRequestPhoneLocation) void onRequestPhoneLocation();
            }}
            getBackupPayload={() => ({ company, members, workspace })}
            onRestoreBackup={(restored) => {
              const payload = restored as { workspace?: CompanyWorkspace };
              if (payload?.workspace) {
                updateWorkspace(() => payload.workspace!);
              }
            }}
            getToken={getToken}
            onUpdateUsername={(uname) => {
              onUpdateCurrentMember({ ...currentMember, username: uname });
            }}
          />
        )}

        {/* LEARN */}
        {activeModal === 'learn' && (
          <>
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">
                Add Company Training Module / Playbook
              </div>
              <input
                type="text"
                placeholder="Module title"
                value={learnTitle}
                onChange={(e) => setLearnTitle(e.target.value)}
                className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
              />
              <input
                type="text"
                placeholder="Category"
                value={learnCategory}
                onChange={(e) => setLearnCategory(e.target.value)}
                className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
              />
              <textarea
                rows={2}
                placeholder="Summary..."
                value={learnSummary}
                onChange={(e) => setLearnSummary(e.target.value)}
                className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
              />
              <input
                type="text"
                placeholder="Key points (comma separated)"
                value={learnTakeaways}
                onChange={(e) => setLearnTakeaways(e.target.value)}
                className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!learnTitle.trim()) return;
                  updateWorkspace((w) => ({
                    ...w,
                    learnModules: [
                      {
                        id: `l-${Date.now()}`,
                        title: learnTitle.trim(),
                        category: learnCategory.trim() || 'General',
                        duration: '5 min',
                        summary: learnSummary.trim() || 'Company module.',
                        keyTakeaways: learnTakeaways
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                        completedBy: [],
                        authorName: currentMember.fullName,
                      },
                      ...w.learnModules,
                    ],
                  }));
                  setLearnTitle('');
                  setLearnSummary('');
                  setLearnTakeaways('');
                }}
                className="w-full bg-emerald-600 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
              >
                Publish Module
              </button>
            </div>

            {workspace.learnModules.map((mod) => {
              const isOpen = expandedLearnId === mod.id;
              const isDone = mod.completedBy.includes(currentMember.id);
              return (
                <div key={mod.id} className="bg-white p-3.5 rounded-2xl border border-slate-200">
                  <div
                    onClick={() => setExpandedLearnId(isOpen ? null : mod.id)}
                    className="flex items-center justify-between cursor-pointer"
                  >
                    <div>
                      <span className="text-[10px] font-bold uppercase text-emerald-600">
                        {mod.category} · By {mod.authorName}
                      </span>
                      <div className="text-xs font-extrabold text-slate-900">{mod.title}</div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateWorkspace((w) => ({
                          ...w,
                          learnModules: w.learnModules.map((m) =>
                            m.id === mod.id
                              ? {
                                  ...m,
                                  completedBy: isDone
                                    ? m.completedBy.filter((id) => id !== currentMember.id)
                                    : [...m.completedBy, currentMember.id],
                                }
                              : m
                          ),
                        }));
                      }}
                      className={`px-2.5 py-1 rounded-xl text-[10px] font-bold cursor-pointer ${
                        isDone ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {isDone ? 'Completed' : 'Mark Done'}
                    </button>
                  </div>
                  {isOpen && (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-100 text-xs text-slate-600 space-y-1.5">
                      <p>{mod.summary}</p>
                      {mod.keyTakeaways.length > 0 && (
                        <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-700">
                          {mod.keyTakeaways.map((kt, idx) => (
                            <li key={idx}>{kt}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}

        {/* QUIZ */}
        {activeModal === 'quiz' && (
          <div className="space-y-3">
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">
                Generate Quiz with Sage AI
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder={`Topic (e.g. ${company.industry} KPIs)`}
                  value={quizTopic}
                  onChange={(e) => setQuizTopic(e.target.value)}
                  className="flex-1 text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
                />
                <button
                  type="button"
                  disabled={quizGenerating}
                  onClick={() => void generateQuizWithSage()}
                  className="bg-pink-600 text-white text-xs font-bold px-3.5 rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {quizGenerating ? '...' : 'AI Generate'}
                </button>
              </div>
              {quizGenError && <div className="text-[11px] text-rose-600">{quizGenError}</div>}
            </div>

            {workspace.quizQuestions.length === 0 ? (
              <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-2">
                <div className="text-xs font-extrabold text-slate-900">Or Add Question Manually</div>
                <input
                  type="text"
                  placeholder="Question..."
                  value={customQ}
                  onChange={(e) => setCustomQ(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
                />
                {customOpts.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="correctOpt"
                      checked={customCorrect === idx}
                      onChange={() => setCustomCorrect(idx)}
                    />
                    <input
                      type="text"
                      placeholder={`Option ${idx + 1}`}
                      value={opt}
                      onChange={(e) => {
                        const next = [...customOpts];
                        next[idx] = e.target.value;
                        setCustomOpts(next);
                      }}
                      className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 outline-none"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    if (!customQ.trim() || customOpts.some((o) => !o.trim())) return;
                    updateWorkspace((w) => ({
                      ...w,
                      quizQuestions: [
                        ...w.quizQuestions,
                        {
                          id: `q-${Date.now()}`,
                          category: company.name,
                          question: customQ.trim(),
                          options: customOpts.map((o) => o.trim()),
                          correctIndex: customCorrect,
                          explanation: 'Added by company member.',
                        },
                      ],
                    }));
                    setCustomQ('');
                    setCustomOpts(['', '', '', '']);
                  }}
                  className="w-full bg-slate-900 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                >
                  Add Question
                </button>
              </div>
            ) : !quizFinished ? (
              (() => {
                const q = workspace.quizQuestions[quizIdx % workspace.quizQuestions.length];
                return (
                  <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex justify-between text-[11px] font-bold text-pink-600">
                      <span>{q.category}</span>
                      <span>
                        {quizIdx + 1} / {workspace.quizQuestions.length}
                      </span>
                    </div>
                    <h4 className="text-sm font-extrabold text-slate-900">{q.question}</h4>
                    <div className="space-y-2">
                      {q.options.map((opt, idx) => {
                        const isPicked = quizSelected === idx;
                        const isCorrect = idx === q.correctIndex;
                        let style = 'bg-slate-50 border-slate-200 text-slate-800';
                        if (quizSelected !== null) {
                          if (isCorrect) style = 'bg-emerald-50 border-emerald-500 text-emerald-900 font-bold';
                          else if (isPicked) style = 'bg-rose-50 border-rose-500 text-rose-900';
                        }
                        return (
                          <button
                            key={idx}
                            type="button"
                            disabled={quizSelected !== null}
                            onClick={() => {
                              setQuizSelected(idx);
                              if (idx === q.correctIndex) setQuizScore((sc) => sc + 1);
                            }}
                            className={`w-full text-left text-xs p-3 rounded-xl border cursor-pointer ${style}`}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                    {quizSelected !== null && (
                      <div className="bg-slate-50 p-3 rounded-xl text-xs text-slate-700 space-y-2">
                        <div>{q.explanation}</div>
                        <button
                          type="button"
                          onClick={() => {
                            if (quizIdx + 1 < workspace.quizQuestions.length) {
                              setQuizIdx((i) => i + 1);
                              setQuizSelected(null);
                            } else {
                              setQuizFinished(true);
                              updateWorkspace((w) => ({
                                ...w,
                                quizBestScores: {
                                  ...w.quizBestScores,
                                  [currentMember.id]: Math.max(
                                    w.quizBestScores[currentMember.id] || 0,
                                    quizScore
                                  ),
                                },
                              }));
                            }
                          }}
                          className="w-full bg-pink-600 text-white font-bold py-2 rounded-xl cursor-pointer"
                        >
                          {quizIdx + 1 < workspace.quizQuestions.length ? 'Next Question' : 'Finish'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()
            ) : (
              <div className="bg-white p-5 rounded-2xl border border-slate-200 text-center space-y-3">
                <i className="fa-solid fa-trophy text-3xl text-amber-500" />
                <div className="text-base font-extrabold text-slate-900">
                  Score: {quizScore} / {workspace.quizQuestions.length}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQuizIdx(0);
                    setQuizSelected(null);
                    setQuizScore(0);
                    setQuizFinished(false);
                  }}
                  className="w-full bg-pink-600 text-white text-xs font-bold py-2.5 rounded-xl cursor-pointer"
                >
                  Retake Quiz
                </button>
              </div>
            )}
          </div>
        )}

        {/* STORIES WITH DIRECT PHONE GALLERY PHOTO */}
        {activeModal === 'stories' && (
          <div className="space-y-3">
            <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
              <textarea
                rows={2}
                placeholder={`Post an update or photo for ${company.name}...`}
                value={newStoryText}
                onChange={(e) => setNewStoryText(e.target.value)}
                className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
              />
              {newStoryMediaUrl && (
                <div className="relative inline-block">
                  <img
                    src={newStoryMediaUrl}
                    alt="Story attachment"
                    className="max-h-36 rounded-xl border border-slate-200 object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => setNewStoryMediaUrl(null)}
                    className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              )}
              <div className="flex gap-2">
                <label className="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold py-2 px-3 rounded-xl cursor-pointer flex items-center gap-1.5">
                  <i className="fa-solid fa-images text-blue-600" />
                  <span>Gallery Photo</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const url = await compressGalleryImage(file, 720, 0.76).catch(() => null);
                      if (url) setNewStoryMediaUrl(url);
                      e.target.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (!newStoryText.trim() && !newStoryMediaUrl) return;
                    updateWorkspace((w) => ({
                      ...w,
                      stories: [
                        {
                          id: `st-${Date.now()}`,
                          authorId: currentMember.id,
                          author: currentMember.fullName,
                          initials: currentMember.initials,
                          gradient: 'linear-gradient(135deg, #3b82f6, #8b5cf6)',
                          text: newStoryText.trim(),
                          mediaUrl: newStoryMediaUrl || undefined,
                          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                          likedBy: [],
                        },
                        ...w.stories,
                      ],
                    }));
                    setNewStoryText('');
                    setNewStoryMediaUrl(null);
                  }}
                  className="flex-1 bg-indigo-600 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                >
                  Post Story
                </button>
              </div>
            </div>
            {workspace.stories.map((st) => {
              const liked = st.likedBy.includes(currentMember.id);
              return (
                <div key={st.id} className="p-4 rounded-2xl text-white shadow space-y-2" style={{ background: st.gradient }}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-full bg-white/25 flex items-center justify-center text-xs font-extrabold">
                        {st.initials}
                      </span>
                      <div>
                        <div className="text-xs font-extrabold">{st.author}</div>
                        <div className="text-[10px] opacity-80">{st.time}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          updateWorkspace((w) => ({
                            ...w,
                            stories: w.stories.map((x) =>
                              x.id === st.id
                                ? {
                                    ...x,
                                    likedBy: liked
                                      ? x.likedBy.filter((id) => id !== currentMember.id)
                                      : [...x.likedBy, currentMember.id],
                                  }
                                : x
                            ),
                          }))
                        }
                        className="bg-white/20 px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer"
                      >
                        <i className="fa-solid fa-heart mr-1" />
                        {st.likedBy.length}
                      </button>
                      {(st.authorId === currentMember.id || isAdmin) && (
                        <button
                          type="button"
                          onClick={() =>
                            updateWorkspace((w) => ({
                              ...w,
                              stories: w.stories.filter((x) => x.id !== st.id),
                            }))
                          }
                          title="Delete story"
                          aria-label={`Delete story by ${st.author}`}
                          className="bg-white/20 hover:bg-rose-500/80 w-7 h-7 rounded-full text-[11px] flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-trash" />
                        </button>
                      )}
                    </div>
                  </div>
                  {st.text && <p className="text-xs leading-relaxed">{st.text}</p>}
                  {st.mediaUrl && (
                    <img
                      src={st.mediaUrl}
                      alt="Story media"
                      className="w-full max-h-60 rounded-xl object-cover border border-white/30"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* INSIGHTS */}
        {activeModal === 'insights' && (
          <div className="grid grid-cols-2 gap-2.5">
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200">
              <div className="text-[11px] text-slate-500">Organization Members</div>
              <div className="text-xl font-extrabold text-blue-600">{members.length}</div>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200">
              <div className="text-[11px] text-slate-500">Groups &amp; Departments</div>
              <div className="text-xl font-extrabold text-indigo-600">
                {workspace.groups.length + (workspace.departments?.length || 0)}
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200">
              <div className="text-[11px] text-slate-500">Tasks Completed</div>
              <div className="text-xl font-extrabold text-emerald-600">
                {workspace.tasks.filter((t) => t.done).length}/{workspace.tasks.length}
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200">
              <div className="text-[11px] text-slate-500">Net Ledger Balance</div>
              <div className="text-xl font-extrabold text-amber-600">
                $
                {workspace.expenses
                  .reduce((acc, e) => (e.kind === 'income' ? acc + e.amount : acc - e.amount), 0)
                  .toLocaleString()}
              </div>
            </div>
          </div>
        )}

        {/* QUICK NOTE */}
        {activeModal === 'quicknote' && (
          <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-2.5">
            <input
              type="text"
              placeholder="Note Title"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
            />
            <textarea
              rows={5}
              placeholder="Write your note..."
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
            />
            {noteSavedMsg && <div className="text-xs font-bold text-emerald-600">Saved to Files!</div>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!noteTitle.trim() && !noteBody.trim()) return;
                  onCreateDoc(
                    noteTitle.trim() || 'Quick Note',
                    `<h2>${noteTitle.trim() || 'Quick Note'}</h2><p>${noteBody.trim().replace(/\n/g, '<br/>')}</p>`
                  );
                  setNoteSavedMsg(true);
                  setNoteTitle('');
                  setNoteBody('');
                  setTimeout(() => setNoteSavedMsg(false), 2000);
                }}
                className="flex-1 bg-emerald-600 text-white text-xs font-bold py-2.5 rounded-xl cursor-pointer"
              >
                Save to Files
              </button>
              <button
                type="button"
                onClick={() => {
                  onCreateDoc(
                    noteTitle.trim() || 'Quick Note',
                    `<h2>${noteTitle.trim() || 'Quick Note'}</h2><p>${noteBody.trim().replace(/\n/g, '<br/>')}</p>`
                  );
                  onOpenModal('files');
                }}
                className="flex-1 bg-slate-900 text-white text-xs font-bold py-2.5 rounded-xl cursor-pointer"
              >
                Save &amp; View Files
              </button>
            </div>
          </div>
        )}

        {/* CALCULATOR */}
        {activeModal === 'calculator' && (
          <div className="space-y-3">
            <div className="flex gap-2 bg-white p-1.5 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setCalcMode('standard')}
                className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  calcMode === 'standard' ? 'bg-slate-900 text-white' : 'text-slate-600'
                }`}
              >
                Standard
              </button>
              <button
                type="button"
                onClick={() => setCalcMode('compound')}
                className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  calcMode === 'compound' ? 'bg-blue-600 text-white' : 'text-slate-600'
                }`}
              >
                Compound Growth
              </button>
            </div>
            {calcMode === 'standard' ? (
              <div className="bg-slate-900 p-4 rounded-2xl text-white space-y-3">
                <div className="bg-slate-800 p-3 rounded-xl text-right font-mono text-2xl font-bold overflow-x-auto">
                  {calcExpr}
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', 'C', '+'].map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        if (key === 'C') setCalcExpr('0');
                        else setCalcExpr((prev) => (prev === '0' && key !== '.' ? key : prev + key));
                      }}
                      className={`py-3 rounded-xl font-bold text-sm cursor-pointer ${
                        ['/', '*', '-', '+'].includes(key)
                          ? 'bg-sky-600 text-white'
                          : key === 'C'
                          ? 'bg-rose-600 text-white'
                          : 'bg-slate-800 text-white'
                      }`}
                    >
                      {key}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCalcExpr((prev) => (prev.length > 1 ? prev.slice(0, -1) : '0'))}
                    className="col-span-2 py-3 rounded-xl bg-slate-700 font-bold text-xs cursor-pointer"
                  >
                    DEL
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalcExpr(evaluateCalc(calcExpr))}
                    className="col-span-2 py-3 rounded-xl bg-emerald-500 font-bold text-sm cursor-pointer"
                  >
                    =
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-2.5 text-xs">
                <input
                  type="number"
                  value={monthlySave}
                  onChange={(e) => setMonthlySave(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
                  placeholder="Monthly Investment ($)"
                />
                <input
                  type="number"
                  value={annualRate}
                  onChange={(e) => setAnnualRate(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
                  placeholder="Annual Return (%)"
                />
                <input
                  type="number"
                  value={yearsGrow}
                  onChange={(e) => setYearsGrow(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
                  placeholder="Years"
                />
                <div className="bg-emerald-50 p-3 rounded-xl flex justify-between items-center">
                  <span className="font-bold text-emerald-900">Future Value</span>
                  <span className="text-lg font-extrabold text-emerald-700">
                    ${Math.round(compoundPreview).toLocaleString()}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* PLANNER */}
        {activeModal === 'planner' && (
          <div className="space-y-3">
            <div className="bg-amber-50 border border-amber-200 p-3.5 rounded-2xl flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-amber-900">Interactive Calendar &amp; Deadlines</div>
                <div className="text-[11px] text-amber-700">Schedule team events &amp; view task deadlines</div>
              </div>
              <button
                type="button"
                onClick={() => onOpenModal('calendar')}
                className="bg-amber-500 text-white text-xs font-bold px-3 py-2 rounded-xl cursor-pointer shrink-0"
              >
                Open Calendar
              </button>
            </div>
            <div className="bg-blue-50 border border-blue-200 p-3.5 rounded-2xl flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-blue-900">Excel Spreadsheet Planner</div>
                <div className="text-[11px] text-blue-700">Create rows &amp; columns with formulas</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setExcelInitialDocId(null);
                  onOpenModal('excel');
                }}
                className="bg-blue-600 text-white text-xs font-bold px-3 py-2 rounded-xl cursor-pointer shrink-0"
              >
                New Excel
              </button>
            </div>
          </div>
        )}

        {/* CHARTS */}
        {activeModal === 'charts' && (
          <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl text-center space-y-2">
            <i className="fa-solid fa-chart-pie text-3xl text-emerald-600" />
            <div className="text-xs font-extrabold text-emerald-900">Interactive Charts Builder</div>
            <p className="text-[11px] text-emerald-700">
              Design bar, line, and pie charts inside the Workspace Studio canvas.
            </p>
            <button
              type="button"
              onClick={() => onOpenModal('workspace')}
              className="w-full bg-emerald-600 text-white text-xs font-bold py-2.5 rounded-xl cursor-pointer"
            >
              Open Workspace Studio
            </button>
          </div>
        )}

        {/* FILES — Device Backup, Excel Studio & Workspace Studio launchers + full file list with Open / Download / Delete */}
        {activeModal === 'files' && (
          <div className="space-y-3">
            {fileToast && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold px-3 py-2 rounded-xl">
                {fileToast}
              </div>
            )}
            <SageDeviceStorageCard
              companyName={company.name}
              getBackupPayload={() => ({ company, members, workspace })}
              onRestoreBackup={(restored) => {
                const payload = restored as { workspace?: CompanyWorkspace };
                if (payload?.workspace) {
                  updateWorkspace(() => payload.workspace!);
                }
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onOpenModal('workspace')}
                className="bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-xs font-black py-3 px-2 rounded-2xl shadow-md shadow-emerald-500/20 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <i className="fa-solid fa-layer-group" />
                <span>Workspace Studio</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExcelInitialDocId(null);
                  onOpenModal('excel');
                }}
                className="bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white text-xs font-black py-3 px-2 rounded-2xl shadow-md shadow-sky-500/20 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <i className="fa-solid fa-table-cells" />
                <span>New Excel Sheet</span>
              </button>
            </div>

            <div className="space-y-2 pt-1">
              <div className="text-[11px] font-black uppercase tracking-wider text-slate-500 px-1">
                Saved Files &amp; Spreadsheets ({workspace.documents.length})
              </div>
              {workspace.documents.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 text-center text-xs text-slate-500">
                  No saved files or spreadsheets yet. Tap <strong>New Excel Sheet</strong> or save a note from Sage AI.
                </div>
              ) : (
                workspace.documents.map((doc) => {
                  const isExcel = doc.blocks.some((b) => b.type === 'excel');
                  return (
                    <div
                      key={doc.id}
                      className="bg-white p-3.5 rounded-2xl border border-slate-200 flex flex-col gap-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              isExcel ? 'bg-emerald-50 text-emerald-600' : 'bg-blue-50 text-blue-600'
                            }`}
                          >
                            <i className={`fa-solid ${isExcel ? 'fa-file-excel' : 'fa-file-lines'} text-sm`} />
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-slate-900 truncate">{doc.title}</div>
                            <div className="text-[10px] text-slate-500">
                              {isExcel ? 'Excel spreadsheet' : 'Saved note'} · {new Date(doc.updatedAt).toLocaleDateString()}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5 justify-end">
                        {isExcel && (
                          <button
                            type="button"
                            onClick={() => {
                              setExcelInitialDocId(doc.id);
                              onOpenModal('excel');
                            }}
                            className="bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-bold px-2.5 py-1.5 rounded-lg cursor-pointer flex items-center gap-1"
                          >
                            <i className="fa-solid fa-folder-open text-[10px]" />
                            <span>Open</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const plain = doc.contentHtml
                              ? doc.contentHtml.replace(/<[^>]+>/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
                              : '';
                            const excelBlock = doc.blocks.find((b) => b.type === 'excel' && b.sheetData);
                            const content = excelBlock?.sheetData
                              ? excelBlock.sheetData
                                  .map((row) =>
                                    row
                                      .map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`)
                                      .join(',')
                                  )
                                  .join('\n')
                              : plain || doc.title;
                            const ext = isExcel ? 'csv' : 'txt';
                            const mime = isExcel ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
                            void saveFileToSageConnect({
                              subfolder: 'Documents',
                              filename: `${sanitizeFileName(doc.title)}.${ext}`,
                              content,
                              mimeType: mime,
                              fallbackDownload: true,
                            }).then((res) => {
                              setFileToast(res.message);
                              window.setTimeout(() => setFileToast(null), 3000);
                            });
                          }}
                          className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-bold px-2.5 py-1.5 rounded-lg cursor-pointer flex items-center gap-1"
                        >
                          <i className="fa-solid fa-download text-[10px]" />
                          <span>Download</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setFileDeleteTarget(doc)}
                          className="bg-rose-50 hover:bg-rose-100 text-rose-600 text-[11px] font-bold px-2.5 py-1.5 rounded-lg cursor-pointer flex items-center gap-1"
                        >
                          <i className="fa-solid fa-trash text-[10px]" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <ConfirmDeleteModal
              open={Boolean(fileDeleteTarget)}
              title={`Delete "${fileDeleteTarget?.title || 'file'}"?`}
              message="This saved file will be permanently removed from your workspace."
              onCancel={() => setFileDeleteTarget(null)}
              onConfirm={() => {
                if (fileDeleteTarget) {
                  const id = fileDeleteTarget.id;
                  updateWorkspace((w) => ({
                    ...w,
                    documents: w.documents.filter((d) => d.id !== id),
                  }));
                  setFileDeleteTarget(null);
                  setFileToast('File deleted.');
                  window.setTimeout(() => setFileToast(null), 2500);
                }
              }}
            />
          </div>
        )}

        {/* ILLUSTRATED USER MANUAL */}
        {activeModal === 'guide' && (
          <UserManualHub onBack={onClose} onOpenModal={onOpenModal} />
        )}

        {/* FINANCE & CAPITAL SUITE (Dashboard, Wallet Hub, Cash In, Cash Out) */}
        {activeModal === 'binance' && (
          <FinanceCapitalHub
            company={company}
            currentMember={currentMember}
            expenses={workspace.expenses}
            localPhotoUrl={localPhotoUrl}
            soundEnabled={prefs.soundEnabled}
            unreadNotifCount={notifications.filter((n) => !n.read).length}
            onBack={onClose}
            onOpenModal={onOpenModal}
            onAddEntry={(entry) => {
              updateWorkspace((w) => ({
                ...w,
                expenses: [entry, ...w.expenses],
              }));
            }}
            onDeleteEntry={(id) => {
              updateWorkspace((w) => ({
                ...w,
                expenses: w.expenses.filter((e) => e.id !== id),
              }));
            }}
          />
        )}

        {/* COMPANY POSTS FEED (same-company sharing, like ONCE per user, comments) */}
        {(activeModal === 'posts' || activeModal === 'broadcast') && (
          <CompanyPostsHub
            company={company}
            currentMember={currentMember}
            soundEnabled={prefs.soundEnabled}
            getToken={getToken}
            initialDraft={postDraft}
            onClearInitialDraft={() => setPostDraft(null)}
          />
        )}
      </div>
    </div>
  );
}
