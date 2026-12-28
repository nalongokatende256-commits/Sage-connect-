import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PptxGenJS from 'pptxgenjs';
import { CompanyInfo, EventItem, MemberProfile } from '../../types';
import { acquireMicrophoneOrCamera, playUiChime } from '../../storage';
import {
  sanitizeFileName,
  saveFileToSageConnect,
} from '../../services/deviceFolderStorage';
import ConfirmDeleteModal from '../ConfirmDeleteModal';
import DualRadialWheel, { RadialWheelMode } from './DualRadialWheel';
import WorkspaceSetupScreen from './WorkspaceSetupScreen';
import CollabCanvasStage, { MiniSvgChart } from './CollabCanvasStage';
import {
  CanvasElement,
  CanvasRulerState,
  CanvasType,
  CollabProposal,
  CollabRoom,
  CollabRoomSummary,
  createBlankSlide,
  createInitialSlides,
  SlideThemeId,
  SlideTransitionId,
  STUDIO_ICONS,
  STUDIO_THEMES,
  StudioSlide,
  SWATCH_COLORS,
  VersusInvite,
  WorkspaceMode,
} from './types';

interface WorkspaceStudioNewProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  events: EventItem[];
  soundEnabled: boolean;
  localPhotoUrl?: string | null;
  initialRoomId?: string | null;
  onClearInitialRoom?: () => void;
  getToken: () => Promise<string | null>;
  onBack: () => void;
  onOpenNotifications?: () => void;
  onPostToCompany?: (draft: {
    title: string;
    body: string;
    category: 'workspace';
    attachmentLabel: string;
  }) => void;
}

type StudioSheet =
  | null
  | 'toolbox'
  | 'text_edit'
  | 'shapes'
  | 'charts'
  | 'photos'
  | 'icons'
  | 'style'
  | 'slides'
  | 'collaborate'
  | 'export';

type ToolboxTab = 'shapes' | 'draw' | 'text' | 'layers' | 'assets' | 'sync' | 'export';

export default function WorkspaceStudioNew({
  company,
  currentMember,
  members,
  soundEnabled,
  localPhotoUrl,
  initialRoomId,
  onClearInitialRoom,
  getToken,
  onBack,
  onOpenNotifications,
  onPostToCompany,
}: WorkspaceStudioNewProps) {
  const [screen, setScreen] = useState<'setup' | 'studio' | 'present'>('setup');
  const [rooms, setRooms] = useState<CollabRoomSummary[]>([]);
  const [room, setRoom] = useState<CollabRoom | null>(null);
  const [activeVersusInvite, setActiveVersusInvite] = useState<VersusInvite | null>(null);
  const prevParticipantCountRef = useRef<number>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [syncLabel, setSyncLabel] = useState<'Synced' | 'Syncing…' | 'Local'>('Synced');

  // Slide & Canvas Editing State
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showOptions, setShowOptions] = useState(false);
  const [pendingInsert, setPendingInsert] = useState<
    | { kind: 'element'; element: CanvasElement; label: string }
    | { kind: 'ruler' }
    | null
  >(null);
  const [ruler, setRuler] = useState<CanvasRulerState | null>(null);
  const [rulerDraftLine, setRulerDraftLine] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const [hostRequestsOpen, setHostRequestsOpen] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [sketchMode, setSketchMode] = useState(false);
  const [typeMode, setTypeMode] = useState(false);
  const [typingDraft, setTypingDraft] = useState<{
    id: string | null;
    x: number;
    y: number;
    text: string;
    color: string;
    fontSize: number;
  } | null>(null);
  const [sketchColor, setSketchColor] = useState('#ef4444');
  const [sketchWidth, setSketchWidth] = useState(1.1);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [undoStack, setUndoStack] = useState<StudioSlide[][]>([]);
  const [redoStack, setRedoStack] = useState<StudioSlide[][]>([]);

  // Dual Radial Wheel state (double-tap empty canvas OR object)
  const [wheel, setWheel] = useState<{
    open: boolean;
    mode: RadialWheelMode;
    x: number;
    y: number;
    targetId: string | null;
    label?: string;
  }>({ open: false, mode: 'space', x: 180, y: 320, targetId: null });

  // Active Bottom Sheet / Drawer
  const [sheet, setSheet] = useState<StudioSheet>(null);
  const [toolboxTab, setToolboxTab] = useState<ToolboxTab>('shapes');
  const [collabTab, setCollabTab] = useState<'invite' | 'chat' | 'proposals' | 'history'>('invite');

  // Text / Element editing state
  const [editField, setEditField] = useState<'title' | 'subtitle' | 'element'>('title');
  const [editTargetId, setEditTargetId] = useState<string | null>(null);
  const [editTextVal, setEditTextVal] = useState('');
  const [editFontSize, setEditFontSize] = useState(14);
  const [editBold, setEditBold] = useState(false);
  const [editColor, setEditColor] = useState('#0f172a');
  const [editStrokeWidth, setEditStrokeWidth] = useState(4);
  const [editOpacity, setEditOpacity] = useState(1);
  const [editLineStyle, setEditLineStyle] = useState<'solid' | 'dashed'>('solid');
  const [editArrowHead, setEditArrowHead] = useState(false);
  const [editFilled, setEditFilled] = useState(false);
  const [editIconClass, setEditIconClass] = useState('fa-star');

  // Chart Builder state
  const [chartKind, setChartKind] = useState<'bar' | 'pie' | 'line'>('bar');
  const [chartTitle, setChartTitle] = useState('Key Metrics');
  const [chartLabels, setChartLabels] = useState('Q1, Q2, Q3, Q4');
  const [chartValues, setChartValues] = useState('28, 52, 71, 90');

  // Icons search
  const [iconSearch, setIconSearch] = useState('');

  // Collaborate Chat & Proposal inputs
  const [chatInput, setChatInput] = useState('');
  const [propField, setPropField] = useState<'title' | 'subtitle' | 'body' | 'add_note' | 'theme'>('title');
  const [propValue, setPropValue] = useState('');
  const [propAuthor, setPropAuthor] = useState('');

  // Live Microphone State (Participant Bar)
  const [micOn, setMicOn] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastSpokeSyncRef = useRef<{ ts: number; speaking: boolean }>({ ts: 0, speaking: false });

  // Delete Confirmation Modal
  const [confirmDelete, setConfirmDelete] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  // Presenter timer
  const [presentIdx, setPresentIdx] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 2800);
  }, []);

  const authFetch = useCallback(
    async <T,>(url: string, options: { method?: string; body?: unknown } = {}): Promise<T> => {
      const token = await getToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SageConnect',
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const resp = await fetch(url, {
        method: options.method || 'GET',
        credentials: 'include',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
      const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
      if (!resp.ok) throw new Error(data.error || `Request failed (${resp.status})`);
      return data;
    },
    [getToken]
  );

  // Load rooms list on setup
  const refreshRooms = useCallback(async () => {
    try {
      const data = await authFetch<{ rooms: CollabRoomSummary[] }>('/api/collab-rooms');
      setRooms(Array.isArray(data.rooms) ? data.rooms : []);
    } catch {
      // Keep local list silently
    }
  }, [authFetch]);

  useEffect(() => {
    if (screen === 'setup') {
      void refreshRooms();
    }
  }, [screen, refreshRooms]);

  // Poll active room & Versus invite status every 2.5s for live mic status, partner canvas, chat, proposals & opponent acceptance
  useEffect(() => {
    if (screen !== 'studio' || !room?.id || room.id.startsWith('local_')) return;
    let active = true;
    const id = window.setInterval(() => {
      void authFetch<{ room: CollabRoom }>(`/api/collab-rooms/${room.id}`)
        .then((res) => {
          if (!active || !res.room) return;
          if (res.room.participants.length > prevParticipantCountRef.current) {
            playUiChime(soundEnabled, 980);
            notify('Opponent joined — start designing!');
          }
          prevParticipantCountRef.current = res.room.participants.length;
          setRoom((prev) => {
            if (!prev) return res.room;
            const isHostHere =
              res.room.mode === 'solo' ||
              res.room.isHost === true ||
              (res.room.isHost !== false && prev.hostId === currentMember.id);
            return {
              ...res.room,
              slides: isHostHere && undoStack.length > 0 ? prev.slides : res.room.slides,
            };
          });
        })
        .catch(() => undefined);

      if (room.mode === 'versus' && room.participants.length < 2) {
        void authFetch<{ invite: VersusInvite | null }>(`/api/versus-invites/room/${room.id}`)
          .then((res) => {
            if (!active) return;
            setActiveVersusInvite(res.invite || null);
          })
          .catch(() => undefined);
      }
    }, 2200);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [screen, room?.id, room?.mode, room?.participants.length, currentMember.id, authFetch, undoStack.length, soundEnabled, notify]);

  // Clean up microphone stream on unmount
  const stopMic = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    void audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
    setMicOn(false);
    setIsSpeaking(false);
  }, []);

  useEffect(() => stopMic, [stopMic]);

  const toggleMyMic = async () => {
    setMicNotice(null);
    if (micOn) {
      stopMic();
      if (room && !room.id.startsWith('local_')) {
        void authFetch<{ room: CollabRoom }>(`/api/collab-rooms/${room.id}/mic`, {
          method: 'POST',
          body: { micOn: false, isSpeaking: false },
        }).then((r) => setRoom(r.room)).catch(() => undefined);
      }
      notify('Microphone muted');
      return;
    }

    const res = await acquireMicrophoneOrCamera({ needVideo: false });
    if (!res.stream) {
      setMicNotice(
        res.errorMsg ||
          'Microphone blocked. Tap the lock/sliders icon in Chrome → Permissions → Allow Microphone.'
      );
      return;
    }
    micStreamRef.current = res.stream;
    setMicOn(true);
    playUiChime(soundEnabled, 880);
    notify('Microphone live — talk to participate!');

    if (room && !room.id.startsWith('local_')) {
      void authFetch<{ room: CollabRoom }>(`/api/collab-rooms/${room.id}/mic`, {
        method: 'POST',
        body: { micOn: true, isSpeaking: false },
      }).then((r) => setRoom(r.room)).catch(() => undefined);
    }

    // Live speaking ring detection via Web Audio Analyser
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AC();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(res.stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        const speakingNow = avg > 14;
        setIsSpeaking(speakingNow);
        const now = Date.now();
        if (
          room &&
          !room.id.startsWith('local_') &&
          (speakingNow !== lastSpokeSyncRef.current.speaking || now - lastSpokeSyncRef.current.ts > 2200)
        ) {
          lastSpokeSyncRef.current = { ts: now, speaking: speakingNow };
          void authFetch<{ room: CollabRoom }>(`/api/collab-rooms/${room.id}/mic`, {
            method: 'POST',
            body: { micOn: true, isSpeaking: speakingNow },
          }).catch(() => undefined);
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Fallback: mic stays on without level meter
    }
  };

  // Create or Join room handlers
  const handleEnterWorkspace = async (cfg: {
    title: string;
    participants: number;
    mode: WorkspaceMode;
    canvasType: CanvasType;
    opponentUsername?: string;
  }) => {
    setBusy(true);
    setError(null);
    const initialSlides = createInitialSlides(cfg.canvasType);
    try {
      const res = await authFetch<{ room: CollabRoom }>('/api/collab-rooms', {
        method: 'POST',
        body: {
          title: cfg.title,
          mode: cfg.mode,
          maxParticipants: cfg.participants,
          canvasType: cfg.canvasType,
          slides: initialSlides,
          displayName: currentMember.fullName,
        },
      });
      // If Versus Mode with opponent @username, send real push/in-app invite immediately!
      if (cfg.mode === 'versus' && cfg.opponentUsername) {
        try {
          const invRes = await authFetch<{ invite: VersusInvite }>('/api/versus-invites', {
            method: 'POST',
            body: { roomId: res.room.id, targetUsername: cfg.opponentUsername },
          });
          setActiveVersusInvite(invRes.invite);
        } catch (invErr: unknown) {
          // Delete unused room so the user gets clean immediate feedback
          void authFetch(`/api/collab-rooms/${res.room.id}`, { method: 'DELETE' }).catch(() => undefined);
          setError(invErr instanceof Error ? invErr.message : 'Could not find that @username.');
          setBusy(false);
          return;
        }
      } else {
        setActiveVersusInvite(null);
      }
      prevParticipantCountRef.current = res.room.participants.length;
      setRoom(res.room);
      setActiveSlideIdx(0);
      setShowGrid(cfg.canvasType === 'grid');
      setSplitEnabled(cfg.mode === 'versus');
      setSyncLabel('Synced');
      setUndoStack([]);
      setRedoStack([]);
      setScreen('studio');
      playUiChime(soundEnabled, 740);
    } catch (err: unknown) {
      if (cfg.mode === 'versus' && cfg.opponentUsername) {
        setError(err instanceof Error ? err.message : 'Could not send Versus invite. Check connection and try again.');
        setBusy(false);
        return;
      }
      // Offline / local fallback so solo workspace still opens smoothly
      const localRoom: CollabRoom = {
        id: `local_${Date.now()}`,
        inviteCode: `WS-${String(Math.floor(100000 + Math.random() * 900000))}`,
        companyId: company.id,
        title: cfg.title,
        mode: cfg.mode,
        maxParticipants: cfg.participants,
        canvasType: cfg.canvasType,
        hostId: currentMember.id,
        hostName: currentMember.fullName,
        participants: [
          {
            id: currentMember.id,
            name: currentMember.fullName,
            initials: currentMember.initials,
            color: currentMember.color || '#2563eb',
            role: 'host',
            micOn: false,
            isSpeaking: false,
            lastSeenAt: Date.now(),
          },
        ],
        slides: initialSlides,
        partnerCanvases: {},
        proposals: [],
        chat: [],
        versions: [
          {
            id: `v_${Date.now()}`,
            label: 'Initial Version',
            authorName: currentMember.fullName,
            createdAt: new Date().toISOString(),
            slides: initialSlides,
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setRoom(localRoom);
      setActiveSlideIdx(0);
      setShowGrid(cfg.canvasType === 'grid');
      setSplitEnabled(cfg.mode === 'versus');
      setSyncLabel('Local');
      setScreen('studio');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinByCode = async (code: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch<{ room: CollabRoom }>('/api/collab-rooms/join', {
        method: 'POST',
        body: { inviteCode: code, displayName: currentMember.fullName },
      });
      setRoom(res.room);
      setActiveSlideIdx(0);
      setShowGrid(res.room.canvasType === 'grid');
      setSplitEnabled(res.room.mode === 'versus');
      setSyncLabel('Synced');
      setScreen('studio');
      notify(`Joined ${res.room.title}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not join that room.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenRoom = useCallback(async (roomId: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch<{ room: CollabRoom }>(`/api/collab-rooms/${roomId}`);
      prevParticipantCountRef.current = res.room.participants.length;
      setRoom(res.room);
      setActiveSlideIdx(0);
      setShowGrid(res.room.canvasType === 'grid');
      setSplitEnabled(res.room.mode === 'versus');
      setSyncLabel('Synced');
      setScreen('studio');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not open room.');
    } finally {
      setBusy(false);
    }
  }, [authFetch]);

  // Auto-open room when user taps Accept on a Versus invite notification
  useEffect(() => {
    if (!initialRoomId) return;
    void handleOpenRoom(initialRoomId).finally(() => {
      onClearInitialRoom?.();
    });
  }, [initialRoomId, handleOpenRoom, onClearInitialRoom]);

  // Slide mutation & sync helpers
  const activeSlide: StudioSlide =
    room?.slides[activeSlideIdx] || createBlankSlide({ title: 'Tap to add title' });
  const isSolo = room?.mode === 'solo';
  const isHost =
    !room ||
    room.id.startsWith('local_') ||
    room.mode === 'solo' ||
    room.isHost === true ||
    (room.isHost !== false && room.hostId === currentMember.id);
  const pendingProposals = useMemo(
    () => (isHost && !isSolo ? (room?.proposals || []).filter((p) => p.status === 'pending') : []),
    [room?.proposals, isHost, isSolo]
  );

  const syncSlidesToServer = useCallback(
    async (nextSlides: StudioSlide[], nextTitle?: string) => {
      if (!room || room.id.startsWith('local_')) return;
      setSyncLabel('Syncing…');
      try {
        const res = await authFetch<{ room: CollabRoom }>(`/api/collab-rooms/${room.id}/sync-canvas`, {
          method: 'POST',
          body: {
            title: nextTitle || room.title,
            slides: isHost ? nextSlides : undefined,
            myPartnerElements: !isHost ? nextSlides[activeSlideIdx]?.elements || [] : undefined,
          },
        });
        setRoom((prev) => (prev ? { ...res.room, slides: isHost ? nextSlides : res.room.slides } : res.room));
        setSyncLabel('Synced');
      } catch {
        setSyncLabel('Local');
      }
    },
    [room, isHost, activeSlideIdx, authFetch]
  );

  const mutateSlides = useCallback(
    (updater: (slides: StudioSlide[]) => StudioSlide[], pushUndo = true) => {
      if (!room) return;
      const prev = room.slides;
      const next = updater(prev);
      if (pushUndo) {
        setUndoStack((s) => [...s.slice(-19), prev]);
        setRedoStack([]);
      }
      setRoom((r) => (r ? { ...r, slides: next } : r));
      void syncSlidesToServer(next);
    },
    [room, syncSlidesToServer]
  );

  const updateActiveSlide = useCallback(
    (patch: Partial<StudioSlide>, pushUndo = true) => {
      mutateSlides(
        (slides) =>
          slides.map((s, i) => (i === activeSlideIdx ? { ...s, ...patch } : s)),
        pushUndo
      );
    },
    [mutateSlides, activeSlideIdx]
  );

  const addElementToSlide = useCallback(
    (el: CanvasElement) => {
      updateActiveSlide({ elements: [...activeSlide.elements, el] });
      setSelectedId(el.id);
      setShowOptions(false);
      playUiChime(soundEnabled, 700);
    },
    [updateActiveSlide, activeSlide.elements, soundEnabled]
  );

  // Tap-to-place: close picker sheet and wait for user to tap anywhere on canvas
  const queueInsert = useCallback(
    (element: CanvasElement, label: string) => {
      setSketchMode(false);
      setRuler(null);
      setRulerDraftLine(null);
      setSelectedId(null);
      setShowOptions(false);
      setPendingInsert({ kind: 'element', element, label });
      setSheet(null);
      notify(`Tap anywhere on the canvas to place ${label}`);
    },
    [notify]
  );

  const queueRuler = useCallback(() => {
    setSketchMode(false);
    setTypeMode(false);
    setTypingDraft(null);
    setSelectedId(null);
    setShowOptions(false);
    setRuler(null);
    setRulerDraftLine(null);
    setPendingInsert({ kind: 'ruler' });
    setSheet(null);
    notify('Tap anywhere on the canvas to place the Ruler');
  }, [notify]);

  // Tap-anywhere live cursor typing handlers
  const commitTypingDraft = useCallback(
    (draftToCommit = typingDraft) => {
      if (!draftToCommit) return;
      const clean = draftToCommit.text.trim();
      setTypingDraft(null);
      if (!clean) return;
      if (!isHost) {
        const newEl: CanvasElement = {
          id: `el_${Date.now()}`,
          kind: 'text',
          x: Math.max(2, Math.min(72, draftToCommit.x)),
          y: Math.max(4, Math.min(82, draftToCommit.y)),
          w: 44,
          h: 14,
          text: clean,
          color: draftToCommit.color,
          fontSize: draftToCommit.fontSize,
          bold: true,
        };
        void submitProposal('add_element', newEl, `Add text "${clean.slice(0, 40)}"`);
        return;
      }
      if (draftToCommit.id) {
        updateActiveSlide({
          elements: activeSlide.elements.map((el) =>
            el.id === draftToCommit.id ? { ...el, text: clean, x: draftToCommit.x, y: draftToCommit.y } : el
          ),
        });
      } else {
        const newEl: CanvasElement = {
          id: `el_${Date.now()}`,
          kind: 'text',
          x: Math.max(2, Math.min(72, draftToCommit.x)),
          y: Math.max(4, Math.min(82, draftToCommit.y)),
          w: Math.min(48, Math.max(24, Math.round(clean.length * 1.4 + 12))),
          h: Math.max(12, Math.min(34, clean.split('\n').length * 9 + 6)),
          text: clean,
          color: draftToCommit.color,
          fontSize: draftToCommit.fontSize,
          bold: true,
        };
        updateActiveSlide({ elements: [...activeSlide.elements, newEl] });
      }
      playUiChime(soundEnabled, 740);
    },
    [typingDraft, isHost, updateActiveSlide, activeSlide.elements, soundEnabled]
  );

  const handleTapToType = useCallback(
    (xPct: number, yPct: number) => {
      if (typingDraft && typingDraft.text.trim()) {
        commitTypingDraft(typingDraft);
      }
      const themeText = STUDIO_THEMES[activeSlide.theme]?.text || '#0f172a';
      setSelectedId(null);
      setShowOptions(false);
      setTypingDraft({
        id: null,
        x: Math.max(2, Math.min(72, xPct)),
        y: Math.max(4, Math.min(78, yPct)),
        text: '',
        color: themeText,
        fontSize: 13,
      });
    },
    [typingDraft, commitTypingDraft, activeSlide.theme]
  );

  const handlePlacePending = useCallback(
    (xPct: number, yPct: number) => {
      if (!pendingInsert) return;
      if (pendingInsert.kind === 'ruler') {
        const halfLen = 24;
        const x1 = Math.max(4, Math.min(82, xPct - halfLen));
        const x2 = Math.max(x1 + 14, Math.min(96, xPct + halfLen));
        const y = Math.max(10, Math.min(90, yPct));
        setRuler({ x1, y1: y, x2, y2: y, thickness: 6, phase: 'adjust' });
        setRulerDraftLine(null);
        setPendingInsert(null);
        playUiChime(soundEnabled, 660);
        notify('Adjust ruler ends, then tap empty space to draw');
        return;
      }
      const tpl = pendingInsert.element;
      const id = `el_${Date.now()}`;
      const isLine = tpl.kind === 'shape' && (tpl.shapeType === 'line' || tpl.shapeType === 'arrow');
      let placed: CanvasElement;
      if (isLine) {
        const half = Math.max(14, Math.min(28, (tpl.w || 46) / 2));
        const x1 = Math.max(4, Math.min(88, xPct - half));
        const x2 = Math.max(x1 + 8, Math.min(96, xPct + half));
        const y = Math.max(6, Math.min(94, yPct));
        placed = { ...tpl, id, x: x1, y, x2, y2: y, w: x2 - x1 };
      } else {
        const w = tpl.w || 26;
        const h = tpl.h || 20;
        placed = {
          ...tpl,
          id,
          x: Math.max(2, Math.min(96 - w, xPct - w / 2)),
          y: Math.max(4, Math.min(94 - h, yPct - h / 2)),
        };
      }
      if (!isHost) {
        const label = pendingInsert.label || 'item';
        void submitProposal(
          'add_element',
          placed,
          `Add ${label} on Slide ${activeSlideIdx + 1}`
        );
        setPendingInsert(null);
        setSelectedId(null);
        setShowOptions(false);
        return;
      }
      updateActiveSlide({ elements: [...activeSlide.elements, placed] });
      setSelectedId(placed.id);
      setShowOptions(false);
      setPendingInsert(null);
      playUiChime(soundEnabled, 700);
      notify('Drag corners to adjust or center dot to move. Tap empty space when done.');
    },
    [pendingInsert, isHost, activeSlideIdx, updateActiveSlide, activeSlide.elements, soundEnabled, notify]
  );

  const handleRulerConfirmLine = useCallback(() => {
    if (rulerDraftLine) {
      const dx = rulerDraftLine.x2 - rulerDraftLine.x1;
      const dy = rulerDraftLine.y2 - rulerDraftLine.y1;
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        const newLine: CanvasElement = {
          id: `el_${Date.now()}`,
          kind: 'shape',
          shapeType: 'line',
          x: rulerDraftLine.x1,
          y: rulerDraftLine.y1,
          x2: rulerDraftLine.x2,
          y2: rulerDraftLine.y2,
          w: Math.max(2, len),
          strokeWidth: 4,
          color: sketchColor,
          lineStyle: 'solid',
          arrowHead: false,
          filled: false,
        };
        updateActiveSlide({ elements: [...activeSlide.elements, newLine] });
        playUiChime(soundEnabled, 760);
        notify('Straight line kept! Tap it anytime to edit, move, or delete.');
      }
    }
    setRuler(null);
    setRulerDraftLine(null);
    setSelectedId(null);
    setShowOptions(false);
  }, [rulerDraftLine, sketchColor, updateActiveSlide, activeSlide.elements, soundEnabled, notify]);

  const handleUndo = () => {
    if (!room || undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, room.slides]);
    setUndoStack((u) => u.slice(0, -1));
    setRoom((r) => (r ? { ...r, slides: prev } : r));
    void syncSlidesToServer(prev);
    notify('Undid last change');
  };

  const handleRedo = () => {
    if (!room || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, room.slides]);
    setRedoStack((r) => r.slice(0, -1));
    setRoom((r) => (r ? { ...r, slides: next } : r));
    void syncSlidesToServer(next);
    notify('Redid change');
  };

  const commitUndoSnapshot = useCallback(() => {
    if (!room) return;
    setUndoStack((s) => [...s.slice(-19), room.slides]);
    setRedoStack([]);
  }, [room]);

  const handleUpdateElement = useCallback(
    (id: string, patch: Partial<CanvasElement>, syncNow = false) => {
      if (!room) return;
      const hasPatch = Object.keys(patch).length > 0;
      if (hasPatch) {
        setRoom((r) => {
          if (!r) return r;
          const nextSlides = r.slides.map((s, i) =>
            i === activeSlideIdx
              ? {
                  ...s,
                  elements: s.elements.map((el) => (el.id === id ? { ...el, ...patch } : el)),
                }
              : s
          );
          if (syncNow) {
            void syncSlidesToServer(nextSlides);
          }
          return { ...r, slides: nextSlides };
        });
      } else if (syncNow) {
        void syncSlidesToServer(room.slides);
      }
    },
    [room, activeSlideIdx, syncSlidesToServer]
  );

  const handleDuplicateElement = useCallback(
    (targetId: string) => {
      const el = activeSlide.elements.find((x) => x.id === targetId);
      if (!el) return;
      const isLine = el.kind === 'shape' && (el.shapeType === 'line' || el.shapeType === 'arrow');
      addElementToSlide({
        ...el,
        id: `el_${Date.now()}`,
        x: Math.min(82, el.x + 5),
        y: Math.min(82, el.y + 5),
        x2: isLine && typeof el.x2 === 'number' ? Math.min(96, el.x2 + 5) : el.x2,
        y2: isLine && typeof el.y2 === 'number' ? Math.min(96, el.y2 + 5) : el.y2,
        pathPoints: el.pathPoints?.map((p) => ({
          x: Math.min(98, p.x + 5),
          y: Math.min(98, p.y + 5),
        })),
      });
      notify('Duplicated object');
    },
    [activeSlide.elements, addElementToSlide, notify]
  );

  const requestDeleteElement = useCallback(
    (targetId: string) => {
      const el = activeSlide.elements.find((x) => x.id === targetId);
      const label = el ? el.kind.replace('_', ' ') : 'item';
      setConfirmDelete({
        title: isHost ? 'Are you sure you want to delete?' : 'Request Owner to Delete?',
        message: isHost
          ? `Remove this ${label} from the slide?`
          : `Send a private request to the owner asking to delete this ${label}?`,
        onConfirm: () => {
          if (!isHost) {
            void submitProposal(
              'delete_element',
              null,
              `Delete ${label}${el?.text ? ` ("${el.text.slice(0, 32)}")` : ''}`,
              undefined,
              targetId
            );
            setSelectedId((prev) => (prev === targetId ? null : prev));
            if (editTargetId === targetId) {
              setEditTargetId(null);
              setSheet(null);
            }
            setConfirmDelete(null);
            return;
          }
          updateActiveSlide({ elements: activeSlide.elements.filter((x) => x.id !== targetId) });
          setSelectedId((prev) => (prev === targetId ? null : prev));
          if (editTargetId === targetId) {
            setEditTargetId(null);
            setSheet(null);
          }
          setConfirmDelete(null);
          notify(`Deleted ${label}`);
        },
      });
    },
    [isHost, activeSlide.elements, updateActiveSlide, editTargetId, notify]
  );

  const openEditorFor = (field: 'title' | 'subtitle' | 'element', el?: CanvasElement) => {
    setEditField(field);
    if (field === 'title') {
      setEditTargetId(null);
      setEditTextVal(activeSlide.title);
      setEditFontSize(22);
      setEditBold(true);
    } else if (field === 'subtitle') {
      setEditTargetId(null);
      setEditTextVal(activeSlide.subtitle);
      setEditFontSize(14);
      setEditBold(false);
    } else if (el) {
      setEditTargetId(el.id);
      setSelectedId(el.id);
      setEditTextVal(el.text || '');
      setEditFontSize(el.fontSize || 13);
      setEditBold(Boolean(el.bold));
      setEditColor(el.color || el.bgColor || '#2563eb');
      setEditStrokeWidth(el.strokeWidth || (el.kind === 'sketch' ? 1.1 : 4));
      setEditOpacity(el.opacity ?? 1);
      setEditLineStyle(el.lineStyle || 'solid');
      setEditArrowHead(Boolean(el.arrowHead || el.shapeType === 'arrow'));
      setEditFilled(Boolean(el.filled));
      setEditIconClass(el.iconClass || 'fa-star');
      if (el.kind === 'chart') {
        setChartKind(el.chartKind || 'bar');
        setChartTitle(el.chartTitle || 'Chart');
        setChartLabels((el.chartLabels || ['Q1', 'Q2', 'Q3', 'Q4']).join(', '));
        setChartValues((el.chartValues || [25, 45, 65, 85]).join(', '));
      }
    }
    setSheet('text_edit');
  };

  const handleSaveTextEdit = () => {
    if (!isHost && (editField === 'title' || editField === 'subtitle')) {
      void submitProposal(editField, editTextVal, `Change ${editField} to "${editTextVal.slice(0, 60)}"`);
      setSheet(null);
      return;
    }
    if (editField === 'title') updateActiveSlide({ title: editTextVal });
    else if (editField === 'subtitle') updateActiveSlide({ subtitle: editTextVal });
    else if (editField === 'element' && (editTargetId || selectedId)) {
      const tid = editTargetId || selectedId!;
      const existing = activeSlide.elements.find((x) => x.id === tid);
      if (existing) {
        let patch: Partial<CanvasElement> = {
          text: editTextVal,
          fontSize: editFontSize,
          bold: editBold,
          color: editColor,
          opacity: editOpacity,
          filled: existing.kind === 'red_note' ? editFilled : existing.filled,
        };
        if (existing.kind === 'shape' && (existing.shapeType === 'line' || existing.shapeType === 'arrow')) {
          patch = {
            color: editColor,
            strokeWidth: editStrokeWidth,
            opacity: editOpacity,
            lineStyle: editLineStyle,
            arrowHead: editArrowHead,
            shapeType: editArrowHead ? 'arrow' : 'line',
          };
        } else if (existing.kind === 'shape') {
          patch = {
            text: editTextVal,
            color: editColor,
            bgColor: editColor,
            opacity: editOpacity,
            filled: editFilled,
          };
        } else if (existing.kind === 'chart') {
          patch = {
            chartKind,
            chartTitle,
            chartLabels: chartLabels.split(',').map((s) => s.trim()).filter(Boolean),
            chartValues: chartValues.split(',').map((s) => Number(s.trim()) || 0),
            opacity: editOpacity,
          };
        } else if (existing.kind === 'icon') {
          patch = {
            iconClass: editIconClass,
            color: editColor,
            opacity: editOpacity,
            filled: editFilled,
          };
        } else if (existing.kind === 'sketch') {
          patch = {
            color: editColor,
            strokeWidth: editStrokeWidth,
            opacity: editOpacity,
          };
        } else if (existing.kind === 'photo') {
          patch = { opacity: editOpacity, text: editTextVal };
        }
        if (!isHost) {
          const itemLabel = existing.kind.replace('_', ' ');
          const previewVal =
            existing.kind === 'chart'
              ? chartTitle || 'chart'
              : editTextVal.trim()
              ? `"${editTextVal.trim().slice(0, 60)}"`
              : `${itemLabel} style`;
          void submitProposal(
            'edit_element',
            patch,
            `Change ${itemLabel} to ${previewVal}`,
            undefined,
            tid
          );
          setSheet(null);
          return;
        }
        updateActiveSlide({
          elements: activeSlide.elements.map((el) => (el.id === tid ? { ...el, ...patch } : el)),
        });
      }
    }
    setSheet(null);
    notify('Saved changes');
  };

  // Proposals (Accept / Reject by Host!)
  const submitProposal = async (
    field: CollabProposal['field'],
    value: unknown,
    summary: string,
    customAuthor?: string,
    targetElementId?: string
  ) => {
    if (!room) return;
    if (room.id.startsWith('local_')) {
      const localProp: CollabProposal = {
        id: `prop_${Date.now()}`,
        slideIdx: activeSlideIdx,
        authorId: currentMember.id,
        authorName: customAuthor?.trim() || currentMember.fullName,
        field,
        targetElementId,
        summary,
        newValue: value,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      setRoom((r) => (r ? { ...r, proposals: [localProp, ...r.proposals] } : r));
      notify('Sent to workspace owner for approval');
      return;
    }
    try {
      const res = await authFetch<{ room: CollabRoom }>(`/api/collab-rooms/${room.id}/propose`, {
        method: 'POST',
        body: {
          slideIdx: activeSlideIdx,
          field,
          targetElementId,
          summary,
          newValue: value,
          authorLabel: customAuthor?.trim() || undefined,
        },
      });
      setRoom(res.room);
      notify('Sent to workspace owner for approval');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not send request');
    }
  };

  const handleDecideProposal = async (proposalId: string, decision: 'accept' | 'reject') => {
    if (!room) return;
    if (room.id.startsWith('local_')) {
      setRoom((prev) => {
        if (!prev) return prev;
        const prop = prev.proposals.find((p) => p.id === proposalId);
        if (!prop || prop.status !== 'pending') return prev;
        const nextSlides = [...prev.slides];
        if (decision === 'accept') {
          const idx = Math.min(prop.slideIdx, nextSlides.length - 1);
          const s = { ...nextSlides[idx] };
          if (prop.field === 'title' && typeof prop.newValue === 'string') s.title = prop.newValue;
          if (prop.field === 'subtitle' && typeof prop.newValue === 'string') s.subtitle = prop.newValue;
          if (prop.field === 'body' && typeof prop.newValue === 'string') s.body = prop.newValue;
          if (prop.field === 'theme' && typeof prop.newValue === 'string') s.theme = prop.newValue as SlideThemeId;
          if ((prop.field === 'add_note' || prop.field === 'add_element') && prop.newValue && typeof prop.newValue === 'object') {
            s.elements = [...s.elements, prop.newValue as CanvasElement];
          }
          if (prop.field === 'edit_element' && prop.targetElementId && prop.newValue && typeof prop.newValue === 'object') {
            const patch = prop.newValue as Partial<CanvasElement>;
            s.elements = s.elements.map((el) =>
              el.id === prop.targetElementId ? { ...el, ...patch, id: el.id } : el
            );
          }
          if (prop.field === 'delete_element' && prop.targetElementId) {
            s.elements = s.elements.filter((el) => el.id !== prop.targetElementId);
          }
          nextSlides[idx] = s;
        }
        return {
          ...prev,
          slides: nextSlides,
          proposals: prev.proposals.map((p) =>
            p.id === proposalId ? { ...p, status: decision === 'accept' ? 'accepted' : 'rejected' } : p
          ),
        };
      });
      notify(decision === 'accept' ? 'Change accepted & applied!' : 'Change rejected');
      return;
    }
    try {
      const res = await authFetch<{ room: CollabRoom }>(
        `/api/collab-rooms/${room.id}/proposals/${proposalId}/decide`,
        { method: 'POST', body: { decision } }
      );
      setRoom(res.room);
      playUiChime(soundEnabled, decision === 'accept' ? 920 : 380);
      notify(decision === 'accept' ? 'Change accepted & live!' : 'Change rejected');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleSendChat = async () => {
    const text = chatInput.trim();
    if (!text || !room) return;
    setChatInput('');
    if (room.id.startsWith('local_')) {
      setRoom((r) =>
        r
          ? {
              ...r,
              chat: [
                ...r.chat,
                {
                  id: `c_${Date.now()}`,
                  authorId: currentMember.id,
                  authorName: currentMember.fullName,
                  authorColor: currentMember.color || '#2563eb',
                  text,
                  kind: 'message',
                  createdAt: new Date().toISOString(),
                },
              ],
            }
          : r
      );
      return;
    }
    try {
      const res = await authFetch<{ room: CollabRoom }>(`/api/collab-rooms/${room.id}/chat`, {
        method: 'POST',
        body: { text },
      });
      setRoom(res.room);
    } catch {
      notify('Could not send message');
    }
  };

  // Export PPTX
  const handleExportPptx = async () => {
    if (!room) return;
    try {
      const pptx = new PptxGenJS();
      pptx.title = room.title;
      pptx.layout = 'LAYOUT_16x9';
      for (const s of room.slides) {
        const th = STUDIO_THEMES[s.theme] || STUDIO_THEMES.light;
        const slide = pptx.addSlide();
        slide.background = { color: th.pptxBg };
        slide.addText(s.title || 'Untitled', {
          x: 0.6,
          y: 0.5,
          w: 8.8,
          h: 1.0,
          fontSize: 30,
          bold: true,
          color: th.pptxText,
          align: 'center',
        });
        if (s.subtitle) {
          slide.addText(s.subtitle, {
            x: 0.8,
            y: 1.5,
            w: 8.4,
            h: 0.6,
            fontSize: 16,
            color: th.pptxAccent,
            align: 'center',
          });
        }
        s.elements.forEach((el, idx) => {
          if (el.kind === 'text' || el.kind === 'red_note') {
            slide.addText(el.text || '', {
              x: (el.x / 100) * 9.5 + 0.25,
              y: (el.y / 100) * 5.1 + 0.25,
              w: Math.max(2, (el.w / 100) * 9),
              h: 0.9,
              fontSize: el.kind === 'red_note' ? 12 : 14,
              color: el.kind === 'red_note' ? 'DC2626' : th.pptxText,
              line: el.kind === 'red_note' ? { color: 'DC2626', width: 1.5 } : undefined,
            });
          } else if (el.kind === 'photo' && el.imageUrl) {
            slide.addImage({
              data: el.imageUrl,
              x: (el.x / 100) * 9 + 0.3,
              y: (el.y / 100) * 5 + 0.25,
              w: Math.max(1.8, (el.w / 100) * 8.5),
              h: 2.2,
            });
          } else if (el.kind === 'chart' && el.chartValues?.length) {
            slide.addText(
              `${el.chartTitle || 'Chart'}: ${(el.chartLabels || [])
                .map((l, i) => `${l}=${el.chartValues?.[i] ?? 0}`)
                .join(', ')}`,
              { x: 0.7, y: 2.6 + idx * 0.4, w: 8.5, h: 0.45, fontSize: 12, color: th.pptxText }
            );
          }
        });
      }
      const fname = `${sanitizeFileName(room.title)}.pptx`;
      const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
      const saved = await saveFileToSageConnect({
        subfolder: 'Presentations',
        filename: fname,
        content: blob,
        mimeType: blob.type,
      });
      notify(saved.message || `Exported ${fname}`);
    } catch {
      notify('PowerPoint export failed.');
    }
  };

  // Real Photo Picker from phone gallery/files
  const handlePickPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notify('Please pick an image file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        if (sheet === 'text_edit' && editTargetId) {
          handleUpdateElement(editTargetId, { imageUrl: reader.result, text: file.name }, true);
          notify('Replaced photo');
          setSheet(null);
          return;
        }
        queueInsert(
          {
            id: `el_${Date.now()}`,
            kind: 'photo',
            x: 24,
            y: 42,
            w: 44,
            h: 40,
            imageUrl: reader.result,
            text: file.name,
          },
          'Photo'
        );
      }
    };
    reader.readAsDataURL(file);
  };

  // Handle Dual Radial Wheel actions (Wheel 1 Empty Canvas + Wheel 2 Object)
  const handleWheelAction = (actionId: string) => {
    if (wheel.mode === 'space') {
      if (actionId === 'sketch') {
        setSketchMode(true);
        notify('Sketch mode ON — draw anywhere on canvas!');
      } else if (actionId === 'red_note') {
        queueInsert(
          {
            id: `el_${Date.now()}`,
            kind: 'red_note',
            x: 16,
            y: 48,
            w: 38,
            h: 22,
            text: 'Design Note\n• Tap to edit',
            color: '#ef4444',
            fontSize: 11,
            filled: false,
          },
          'Red Note'
        );
      } else if (actionId === 'text') {
        queueInsert(
          {
            id: `el_${Date.now()}`,
            kind: 'text',
            x: 20,
            y: 52,
            w: 42,
            h: 14,
            text: 'New text box',
            color: STUDIO_THEMES[activeSlide.theme].text,
            fontSize: 14,
            bold: true,
          },
          'Text Box'
        );
      } else if (actionId === 'shape') setSheet('shapes');
      else if (actionId === 'chart') setSheet('charts');
      else if (actionId === 'photo') setSheet('photos');
      else if (actionId === 'invite') {
        setCollabTab('invite');
        setSheet('collaborate');
      } else if (actionId === 'grid') {
        setShowGrid((g) => !g);
        notify(!showGrid ? 'Grid View ON' : 'Grid View OFF');
      }
      return;
    }

    // Wheel 2: Object Hub
    const targetId = wheel.targetId;
    if (actionId === 'edit_text') {
      if (targetId === '__title__') openEditorFor('title');
      else if (targetId === '__subtitle__') openEditorFor('subtitle');
      else {
        const el = activeSlide.elements.find((x) => x.id === targetId);
        if (el) openEditorFor('element', el);
      }
    } else if (actionId === 'style') {
      setSheet('style');
    } else if (actionId === 'red_note') {
      queueInsert(
        {
          id: `el_${Date.now()}`,
          kind: 'red_note',
          x: 52,
          y: 48,
          w: 36,
          h: 22,
          text: `${wheel.label || 'Note'}\n• Review specs`,
          color: '#ef4444',
          fontSize: 11,
          filled: false,
        },
        'Red Note'
      );
    } else if (actionId === 'duplicate' && targetId) {
      const el = activeSlide.elements.find((x) => x.id === targetId);
      if (el) {
        addElementToSlide({
          ...el,
          id: `el_${Date.now()}`,
          x: Math.min(75, el.x + 6),
          y: Math.min(72, el.y + 6),
        });
      }
    } else if (actionId === 'sync') {
      void syncSlidesToServer(room?.slides || []);
      notify('Uploaded & synced live to workspace!');
    } else if (actionId === 'propose') {
      setCollabTab('proposals');
      setSheet('collaborate');
    } else if (actionId === 'export') {
      setSheet('export');
    } else if (actionId === 'delete' && targetId && targetId !== '__title__' && targetId !== '__subtitle__') {
      requestDeleteElement(targetId);
    }
  };

  // Screen-level Back navigation (steps back cleanly!)
  const handleBackPress = () => {
    if (sheet) {
      setSheet(null);
      return;
    }
    if (screen === 'present') {
      setScreen('studio');
      return;
    }
    if (screen === 'studio') {
      stopMic();
      setScreen('setup');
      return;
    }
    onBack();
  };

  // ── SETUP SCREEN (Image 4) ─────────────────────────────────────────────────
  if (screen === 'setup' || !room) {
    return (
      <WorkspaceSetupScreen
        memberName={currentMember.fullName}
        memberUsername={currentMember.username}
        memberInitials={currentMember.initials}
        memberColor={currentMember.color || '#2563eb'}
        localPhotoUrl={localPhotoUrl}
        rooms={rooms}
        busy={busy}
        error={error}
        getToken={getToken}
        onBack={onBack}
        onEnterWorkspace={(cfg) => void handleEnterWorkspace(cfg)}
        onJoinByCode={(code) => void handleJoinByCode(code)}
        onOpenRoom={(id) => void handleOpenRoom(id)}
        onOpenNotifications={onOpenNotifications}
      />
    );
  }

  // ── FULLSCREEN PRESENT MODE ────────────────────────────────────────────────
  if (screen === 'present') {
    const ps = room.slides[presentIdx] || activeSlide;
    const pth = STUDIO_THEMES[ps.theme] || STUDIO_THEMES.light;
    return (
      <div
        className="fixed inset-0 z-[4000] flex flex-col justify-between p-4 text-white"
        style={{ background: pth.bg }}
      >
        <div className="flex items-center justify-between">
          <span className="px-3 py-1 rounded-full bg-slate-900/75 text-[11px] font-bold">
            {room.title} · {presentIdx + 1}/{room.slides.length}
          </span>
          <button
            type="button"
            onClick={() => setScreen('studio')}
            className="px-3.5 py-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 text-xs font-extrabold cursor-pointer"
          >
            Exit Present
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col items-center justify-center relative overflow-hidden">
          <h1 className="text-3xl sm:text-5xl font-black text-center px-4" style={{ color: pth.text }}>
            {ps.title}
          </h1>
          {ps.subtitle && (
            <p className="mt-3 text-lg sm:text-2xl font-semibold text-center px-4" style={{ color: pth.muted }}>
              {ps.subtitle}
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
            {ps.elements.filter((e) => e.kind === 'chart').map((el) => (
              <div key={el.id} className="w-56 h-40">
                <MiniSvgChart el={el} />
              </div>
            ))}
            {ps.elements.filter((e) => e.kind === 'red_note').map((el) => (
              <div key={el.id} className="max-w-xs rounded-xl border-2 border-red-500 bg-white/95 text-red-700 p-3 text-sm font-bold whitespace-pre-wrap">
                {el.text}
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            disabled={presentIdx <= 0}
            onClick={() => setPresentIdx((i) => Math.max(0, i - 1))}
            className="px-5 py-2.5 rounded-xl bg-slate-900/80 disabled:opacity-40 text-xs font-extrabold cursor-pointer"
          >
            ← Prev
          </button>
          <button
            type="button"
            disabled={presentIdx >= room.slides.length - 1}
            onClick={() => setPresentIdx((i) => Math.min(room.slides.length - 1, i + 1))}
            className="px-5 py-2.5 rounded-xl bg-blue-600 disabled:opacity-40 text-xs font-extrabold cursor-pointer"
          >
            Next →
          </button>
        </div>
      </div>
    );
  }

  // Partner canvas lookup for Versus split-screen
  const otherParticipant = room.participants.find((p) => p.id !== currentMember.id);
  const partnerElements: CanvasElement[] = otherParticipant
    ? room.partnerCanvases[otherParticipant.id] || []
    : [];

  // ── MAIN DARK-NAVY STUDIO (Images 1, 2, 3, 5) ──────────────────────────────
  return (
    <div className="h-full w-full flex flex-col bg-[#0b1220] text-white overflow-hidden relative">
      {/* Top Studio Header */}
      <header className="px-3 py-2.5 bg-[#0e1729] border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={handleBackPress}
          aria-label="Go back"
          className="w-9 h-9 rounded-xl bg-white/[0.08] hover:bg-white/[0.16] flex items-center justify-center cursor-pointer shrink-0"
        >
          <i className="fa-solid fa-arrow-left text-xs" />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <div className="text-sm font-black truncate">{room.title}</div>
          <div className="flex items-center justify-center gap-2 text-[10px]">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(room.inviteCode).catch(() => undefined);
                setCopiedCode(true);
                window.setTimeout(() => setCopiedCode(false), 1800);
                notify(`Copied invite code ${room.inviteCode}`);
              }}
              className="px-2 py-0.5 rounded bg-blue-500/20 text-sky-300 font-mono font-bold cursor-pointer"
            >
              {copiedCode ? 'Copied!' : room.inviteCode}
            </button>
            <span className={syncLabel === 'Synced' ? 'text-emerald-400 font-bold' : 'text-amber-300 font-bold'}>
              {syncLabel === 'Synced' ? '✓ Synced' : syncLabel}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isHost && !isSolo && (
            <button
              type="button"
              onClick={() => setHostRequestsOpen((o) => !o)}
              aria-label="Host edit requests"
              className={`relative h-9 px-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer border transition-all ${
                hostRequestsOpen || pendingProposals.length > 0
                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                  : 'bg-white/[0.08] border-transparent text-sky-300 hover:bg-white/[0.16]'
              }`}
            >
              <i className="fa-solid fa-inbox text-xs" />
              <span className="text-[10.5px] font-extrabold hidden sm:inline">Requests</span>
              {pendingProposals.length > 0 && (
                <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-amber-400 text-slate-950 text-[9.5px] font-black flex items-center justify-center">
                  {pendingProposals.length}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              setWheel({
                open: true,
                mode: selectedId ? 'object' : 'space',
                x: typeof window !== 'undefined' ? window.innerWidth / 2 : 190,
                y: typeof window !== 'undefined' ? window.innerHeight * 0.45 : 320,
                targetId: selectedId,
                label: selectedId ? 'Selected' : 'Canvas',
              })
            }
            title="Open Radial Wheel (or double-tap canvas)"
            className="w-9 h-9 rounded-xl bg-blue-600 hover:bg-blue-500 flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-circle-dot text-xs" />
          </button>
        </div>
      </header>

      {/* LIVE PARTICIPANT BAR WITH REAL MICROPHONES (Image 1!) */}
      <div className="px-3 py-1.5 bg-[#101a2e] border-b border-white/[0.07] flex items-center gap-2 overflow-x-auto shrink-0">
        {room.participants.map((p) => {
          const isMe = p.id === currentMember.id;
          const activeMic = isMe ? micOn : p.micOn;
          const speaking = isMe ? isSpeaking : p.isSpeaking;
          return (
            <button
              key={p.id}
              type="button"
              onClick={isMe ? () => void toggleMyMic() : () => notify(`${p.name} ${activeMic ? 'mic is ON' : 'is muted'}`)}
              className={`flex items-center gap-2 px-2.5 py-1 rounded-full border shrink-0 transition-all cursor-pointer ${
                speaking
                  ? 'bg-emerald-500/20 border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.5)]'
                  : activeMic
                  ? 'bg-blue-500/20 border-sky-400/60'
                  : 'bg-white/[0.06] border-white/10'
              }`}
            >
              <span
                className={`w-6 h-6 rounded-full text-[9.5px] font-black text-white flex items-center justify-center ${
                  speaking ? 'ring-2 ring-emerald-400' : ''
                }`}
                style={{ background: p.color }}
              >
                {p.initials}
              </span>
              <span className="text-[11px] font-bold text-white max-w-[80px] truncate">
                {p.name}{isMe ? ' (You)' : ''}
              </span>
              <i
                className={`fa-solid ${
                  activeMic ? 'fa-microphone text-emerald-300' : 'fa-microphone-slash text-rose-400'
                } text-[10px]`}
              />
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setSplitEnabled((s) => !s)}
          className={`ml-auto px-2.5 py-1 rounded-full text-[10px] font-extrabold shrink-0 cursor-pointer border ${
            splitEnabled
              ? 'bg-blue-600/30 border-blue-400 text-sky-200'
              : 'bg-white/[0.06] border-white/10 text-slate-300'
          }`}
        >
          <i className="fa-solid fa-table-columns mr-1" />
          {splitEnabled ? 'Split ON' : 'Split'}
        </button>
      </div>

      {/* Mic Notice / Toast */}
      {micNotice && (
        <div className="mx-3 mt-1.5 rounded-xl bg-amber-500/20 border border-amber-400/40 px-3 py-1.5 text-[10.5px] font-semibold text-amber-100 flex items-center justify-between gap-2 shrink-0">
          <span>{micNotice}</span>
          <button type="button" onClick={() => setMicNotice(null)} className="text-amber-300 font-bold cursor-pointer">
            OK
          </button>
        </div>
      )}

      {/* WAITING FOR OPPONENT BANNER (Versus Mode until opponent accepts!) */}
      {room.mode === 'versus' && room.participants.length < 2 && (
        <div
          className={`mx-3 mt-1.5 rounded-xl border px-3 py-2 flex items-center justify-between gap-2 shrink-0 ${
            activeVersusInvite?.status === 'declined'
              ? 'bg-rose-500/20 border-rose-400/50 text-rose-100'
              : 'bg-blue-600/20 border-sky-400/55 text-sky-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <i
              className={`fa-solid ${
                activeVersusInvite?.status === 'declined'
                  ? 'fa-circle-xmark text-rose-300'
                  : 'fa-spinner fa-spin text-sky-300'
              } text-xs shrink-0`}
            />
            <div className="min-w-0">
              <div className="text-[11px] font-black truncate">
                {activeVersusInvite?.status === 'declined'
                  ? `@${activeVersusInvite.toUsername} declined your Versus invite`
                  : activeVersusInvite?.status === 'pending'
                  ? `Waiting for opponent @${activeVersusInvite.toUsername} to accept…`
                  : 'Waiting for opponent to join…'}
              </div>
              <div className="text-[9.5px] opacity-80 truncate">
                {activeVersusInvite?.status === 'declined'
                  ? 'Return to setup to invite another @username.'
                  : `Notification sent · Invite code ${room.inviteCode}`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {activeVersusInvite?.status === 'pending' && isHost && (
              <button
                type="button"
                onClick={() => {
                  void authFetch(`/api/versus-invites/${activeVersusInvite.id}/cancel`, { method: 'POST' })
                    .then(() => {
                      setActiveVersusInvite((inv) => (inv ? { ...inv, status: 'cancelled' } : null));
                      notify('Cancelled invite');
                    })
                    .catch(() => undefined);
                }}
                className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[10px] font-extrabold cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(room.inviteCode).catch(() => undefined);
                notify(`Copied ${room.inviteCode}`);
              }}
              className="px-2 py-1 rounded-lg bg-blue-600 text-[10px] font-extrabold cursor-pointer"
            >
              Copy Code
            </button>
          </div>
        </div>
      )}

      {/* HOST-ONLY PRIVATE REQUESTS TAB & POPOVER (Non-hosts never see this!) */}
      {isHost && !isSolo && (pendingProposals.length > 0 || hostRequestsOpen) && (
        <div className="relative z-40 mx-3 mt-1.5 shrink-0">
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={() => setHostRequestsOpen((o) => !o)}
              className="px-3 py-1 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/55 text-amber-100 text-[10.5px] font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-lock text-[9px] text-amber-300" />
              <span>
                {pendingProposals.length > 0
                  ? `Host Requests (${pendingProposals.length})`
                  : 'Host Requests'}
              </span>
              <i className={`fa-solid fa-chevron-${hostRequestsOpen ? 'up' : 'down'} text-[9px]`} />
            </button>
          </div>
          {hostRequestsOpen && (
            <div className="absolute right-0 top-8 w-full max-w-[340px] max-h-64 overflow-y-auto rounded-2xl bg-[#101a2e]/98 border border-amber-400/45 shadow-2xl p-2.5 space-y-2 backdrop-blur-md">
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                  Private — Only you see this
                </span>
                <button
                  type="button"
                  onClick={() => setHostRequestsOpen(false)}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer"
                >
                  <i className="fa-solid fa-xmark" />
                </button>
              </div>
              {pendingProposals.length === 0 ? (
                <div className="text-[11px] text-slate-400 text-center py-3">
                  No pending change requests.
                </div>
              ) : (
                pendingProposals.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl bg-[#18243a] border border-white/10 p-2.5 space-y-2"
                  >
                    <div className="text-[11px] text-white leading-snug">
                      <span className="font-black text-amber-200">{p.authorName}</span>:{' '}
                      <span className="text-slate-100 font-semibold">{p.summary}</span>
                      <span className="text-slate-400 text-[10px]"> · Slide {p.slideIdx + 1}</span>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleDecideProposal(p.id, 'accept')}
                        className="flex-1 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[10.5px] font-black cursor-pointer"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDecideProposal(p.id, 'reject')}
                        className="flex-1 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[10.5px] font-black cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* CENTER STAGE */}
      <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
        {pendingInsert && (
          <div className="mx-3 mt-1.5 px-3 py-1.5 rounded-xl bg-sky-500/20 border border-sky-400/50 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] font-extrabold text-sky-100 truncate">
              <i className="fa-solid fa-crosshairs mr-1.5 text-sky-300" />
              Tap anywhere on canvas to place {pendingInsert.kind === 'ruler' ? 'Ruler' : pendingInsert.label}
            </span>
            <button
              type="button"
              onClick={() => setPendingInsert(null)}
              className="px-2.5 py-0.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[10px] font-black cursor-pointer shrink-0"
            >
              Cancel
            </button>
          </div>
        )}

        {sketchMode && (
          <div className="mx-3 mt-1.5 px-3 py-1.5 rounded-xl bg-blue-600/25 border border-sky-400/40 flex items-center justify-between gap-2 shrink-0 flex-wrap">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[10.5px] font-extrabold text-sky-200 shrink-0">Sketch ON</span>
              <span className="hidden sm:inline text-[9.5px] text-sky-100/80 truncate">
                Tap Done, then tap any line to delete
              </span>
              {SWATCH_COLORS.slice(0, 6).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setSketchColor(c)}
                  className={`w-4 h-4 rounded-full border cursor-pointer shrink-0 ${
                    sketchColor === c ? 'border-white scale-110' : 'border-transparent'
                  }`}
                  style={{ background: c }}
                />
              ))}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleUndo}
                className="px-2 py-0.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[10px] font-bold cursor-pointer"
                title="Undo last line"
              >
                <i className="fa-solid fa-rotate-left mr-1" />
                Undo
              </button>
              <button
                type="button"
                onClick={() => {
                  setSketchMode(false);
                  notify('Tap any drawn line or object to edit or delete it.');
                }}
                className="px-2.5 py-0.5 rounded-lg bg-white text-slate-950 text-[10px] font-black cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-hidden">
          <CollabCanvasStage
            slide={activeSlide}
            isVersus={splitEnabled}
            myLabel={`${currentMember.fullName}'s Canvas`}
            partnerLabel={otherParticipant ? `${otherParticipant.name}'s Canvas` : "Partner's Canvas"}
            partnerElements={partnerElements}
            partnerUpdated={partnerElements.length > 0}
            showGrid={showGrid}
            sketchMode={sketchMode}
            sketchColor={sketchColor}
            sketchWidth={sketchWidth}
            selectedId={selectedId}
            showOptions={showOptions}
            pendingInsert={Boolean(pendingInsert)}
            pendingLabel={pendingInsert ? (pendingInsert.kind === 'ruler' ? 'Ruler' : pendingInsert.label) : undefined}
            ruler={ruler}
            rulerDraftLine={rulerDraftLine}
            onPlacePending={handlePlacePending}
            onSelectElement={(id, opts) => {
              setSelectedId(id);
              setShowOptions(Boolean(id && opts));
            }}
            onCommitHistory={commitUndoSnapshot}
            onUpdateElement={handleUpdateElement}
            onEditElement={(el) => openEditorFor('element', el)}
            onDuplicateElement={handleDuplicateElement}
            onDeleteElement={requestDeleteElement}
            onAddSketchPath={(pts) => {
              addElementToSlide({
                id: `sk_${Date.now()}`,
                kind: 'sketch',
                x: 0,
                y: 0,
                w: 100,
                color: sketchColor,
                strokeWidth: sketchWidth,
                pathPoints: pts,
              });
            }}
            onUpdateRuler={(patch) => setRuler((prev) => (prev ? { ...prev, ...patch } : prev))}
            onRulerLockToDraw={() => {
              setRuler((prev) => (prev ? { ...prev, phase: 'draw' } : prev));
              notify('Pencil ready! Drag along the ruler, then press ✓ to keep the line.');
            }}
            onRulerDraftChange={setRulerDraftLine}
            onRulerConfirmLine={handleRulerConfirmLine}
            onRulerCancel={() => {
              setRuler(null);
              setRulerDraftLine(null);
            }}
            onTapTitle={() => openEditorFor('title')}
            onTapSubtitle={() => openEditorFor('subtitle')}
            onDoubleTapEmpty={(x, y) =>
              setWheel({ open: true, mode: 'space', x, y, targetId: null, label: 'Canvas' })
            }
            onDoubleTapObject={(id, label, x, y) =>
              setWheel({ open: true, mode: 'object', x, y, targetId: id, label })
            }
            typeMode={typeMode}
            typingDraft={typingDraft}
            onTapToType={handleTapToType}
            onTypingDraftChange={(text) =>
              setTypingDraft((prev) => (prev ? { ...prev, text } : null))
            }
            onTypingDraftCommit={() => commitTypingDraft()}
            onTypingDraftCancel={() => setTypingDraft(null)}
          />
        </div>

        {/* Subtle toast */}
        {toast && (
          <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-slate-900/95 border border-sky-400/40 text-[11px] font-bold text-white shadow-xl z-30">
            {toast}
          </div>
        )}
      </div>

      {/* BOTTOM DOCKED TOOLBAR — Minimal & clean in Personal Solo Mode (powered by personal double-tap Widget Wheel), full controls in Collab/Versus rooms */}
      <footer className="bg-[#0e1729] border-t border-white/[0.09] px-2.5 pt-2 pb-2.5 space-y-2 shrink-0">
        {isSolo ? (
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setWheel({
                    open: true,
                    mode: selectedId ? 'object' : 'space',
                    x: typeof window !== 'undefined' ? window.innerWidth / 2 : 190,
                    y: typeof window !== 'undefined' ? window.innerHeight * 0.45 : 320,
                    targetId: selectedId,
                    label: selectedId ? 'Selected' : 'Personal Canvas',
                  })
                }
                className="px-3 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-[11px] font-black flex items-center gap-1.5 shadow-[0_6px_18px_rgba(37,99,235,0.4)] cursor-pointer shrink-0"
              >
                <i className="fa-solid fa-circle-dot text-xs" />
                <span>Wheel</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !typeMode;
                  if (!next && typingDraft) commitTypingDraft();
                  setTypeMode(next);
                  setSketchMode(false);
                  setPendingInsert(null);
                  if (next) notify('Tap anywhere on the slide to move cursor & type!');
                }}
                className={`px-3 py-2 rounded-xl text-[11px] font-black flex items-center gap-1.5 cursor-pointer shrink-0 border transition-colors ${
                  typeMode
                    ? 'bg-sky-500 text-slate-950 border-sky-300 shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                    : 'bg-white/[0.08] hover:bg-white/[0.16] text-sky-200 border-white/10'
                }`}
              >
                <i className="fa-solid fa-i-cursor text-[11px]" />
                <span>{typeMode ? 'Typing ON' : 'Type'}</span>
              </button>
            </div>

            <span className="hidden sm:inline text-[10px] font-semibold text-sky-200/80 truncate">
              {typeMode
                ? 'Tap anywhere to type · Done to place'
                : 'Double-tap canvas for tools · Tap any line to delete'}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {selectedId && selectedId !== '__title__' && selectedId !== '__subtitle__' && (
                <button
                  type="button"
                  onClick={() => requestDeleteElement(selectedId)}
                  className="px-2.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[10.5px] font-black cursor-pointer flex items-center gap-1"
                >
                  <i className="fa-solid fa-trash text-[10px]" />
                  <span>Delete</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleUndo}
                title="Undo"
                className="w-8 h-8 rounded-xl bg-white/[0.08] hover:bg-white/[0.16] text-slate-100 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-rotate-left text-xs" />
              </button>
              <button
                type="button"
                onClick={() => setSheet('export')}
                className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-black cursor-pointer flex items-center gap-1"
              >
                <i className="fa-solid fa-floppy-disk text-[10px]" />
                <span>Save / Post</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Quick-Add Bar */}
            <div className="flex items-center justify-between gap-1 bg-[#142038] rounded-xl px-2 py-1.5 border border-white/[0.06] overflow-x-auto">
              <button
                type="button"
                onClick={() => {
                  setToolboxTab('shapes');
                  setSheet('toolbox');
                }}
                className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[10.5px] font-black flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <i className="fa-solid fa-plus text-[9px]" />
                <span>ADD</span>
              </button>
              {[
                { label: 'Aa', title: 'Type Anywhere', onClick: () => { const next = !typeMode; if (!next && typingDraft) commitTypingDraft(); setTypeMode(next); setSketchMode(false); setPendingInsert(null); if (next) notify('Tap anywhere on canvas to move cursor & type!'); } },
                { icon: 'fa-shapes', title: 'Shapes', onClick: () => setSheet('shapes') },
                { icon: 'fa-ruler', title: 'Ruler', onClick: queueRuler },
                { icon: 'fa-image', title: 'Photo', onClick: () => setSheet('photos') },
                { icon: 'fa-chart-column', title: 'Charts', onClick: () => setSheet('charts') },
                { icon: 'fa-star', title: 'Icons', onClick: () => setSheet('icons') },
                { icon: 'fa-pen-nib', title: 'Sketch', onClick: () => { setTypeMode(false); setTypingDraft(null); setSketchMode((m) => !m); } },
                { icon: 'fa-rotate-left', title: 'Undo', onClick: handleUndo },
                { icon: 'fa-rotate-right', title: 'Redo', onClick: handleRedo },
              ].map((btn) => (
                <button
                  key={btn.title}
                  type="button"
                  onClick={btn.onClick}
                  title={btn.title}
                  className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-200 text-xs font-extrabold shrink-0 cursor-pointer"
                >
                  {btn.icon ? <i className={`fa-solid ${btn.icon}`} /> : btn.label}
                </button>
              ))}
            </div>

            {/* Category Cards Row */}
            <div className="grid grid-cols-4 gap-1.5">
              {[
                { icon: 'fa-palette', label: 'Design & Style', onClick: () => setSheet('style'), tint: 'text-sky-300' },
                { icon: 'fa-toolbox', label: 'Tools (24+)', onClick: () => { setToolboxTab('shapes'); setSheet('toolbox'); }, tint: 'text-indigo-300' },
                { icon: 'fa-users', label: 'Collaborate', onClick: () => { setCollabTab('chat'); setSheet('collaborate'); }, tint: 'text-emerald-300' },
                { icon: 'fa-floppy-disk', label: 'Save & Share', onClick: () => setSheet('export'), tint: 'text-amber-300' },
              ].map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={c.onClick}
                  className="rounded-xl bg-[#16223a] hover:bg-[#1e2f50] border border-white/[0.07] py-2 px-1 flex flex-col items-center gap-0.5 cursor-pointer"
                >
                  <i className={`fa-solid ${c.icon} text-xs ${c.tint}`} />
                  <span className="text-[9.5px] font-bold text-slate-100 truncate max-w-full">{c.label}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {/* Slide Strip */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          {room.slides.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setActiveSlideIdx(idx);
                setSelectedId(null);
                setShowOptions(false);
                setRuler(null);
                setRulerDraftLine(null);
              }}
              className={`shrink-0 px-3 py-1.5 rounded-lg border text-[10px] font-extrabold transition-all cursor-pointer ${
                idx === activeSlideIdx
                  ? 'bg-white text-slate-900 border-blue-500 ring-2 ring-blue-500/40'
                  : 'bg-[#1a263e] text-slate-300 border-white/10'
              }`}
            >
              Slide {idx + 1}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              const next = createBlankSlide({ title: `Slide ${room.slides.length + 1}`, subtitle: 'Tap to edit' });
              mutateSlides((slides) => [...slides, next]);
              setActiveSlideIdx(room.slides.length);
            }}
            className="shrink-0 px-3 py-1.5 rounded-lg border border-dashed border-sky-400/50 text-sky-300 text-[10px] font-extrabold cursor-pointer"
          >
            + Add Slide
          </button>
          <button
            type="button"
            onClick={() => setSheet('slides')}
            className="shrink-0 px-2.5 py-1.5 rounded-lg bg-white/[0.07] text-slate-300 text-[10px] font-bold cursor-pointer"
          >
            Manage
          </button>
        </div>
      </footer>

      {/* ── BOTTOM DRAWER SHEETS (ALL WORKING!) ── */}
      {sheet && (
        <div className="fixed inset-0 z-[3400] bg-slate-950/60 backdrop-blur-[2px] flex items-end justify-center" onClick={() => setSheet(null)}>
          <div
            className="w-full max-w-[540px] max-h-[68dvh] rounded-t-[24px] bg-[#101a2e] border-t border-white/15 text-white shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between shrink-0">
              <div className="text-sm font-black capitalize">
                {sheet === 'toolbox'
                  ? 'Toolbox (24+ Tools)'
                  : sheet === 'text_edit'
                  ? `Edit ${editField === 'element' ? 'Object Text' : editField}`
                  : sheet === 'collaborate'
                  ? 'Collaborate, Voice & Approvals'
                  : sheet === 'export'
                  ? 'Save & Export'
                  : sheet}
              </div>
              <button
                type="button"
                onClick={() => setSheet(null)}
                className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              {/* UNIVERSAL ELEMENT / TEXT EDITOR SHEET */}
              {sheet === 'text_edit' && (() => {
                const editingEl =
                  editField === 'element'
                    ? activeSlide.elements.find((x) => x.id === (editTargetId || selectedId)) || null
                    : null;
                const isLine = Boolean(
                  editingEl && editingEl.kind === 'shape' && (editingEl.shapeType === 'line' || editingEl.shapeType === 'arrow')
                );
                const isShape = Boolean(editingEl && editingEl.kind === 'shape' && !isLine);
                const isChart = editingEl?.kind === 'chart';
                const isPhoto = editingEl?.kind === 'photo';
                const isIcon = editingEl?.kind === 'icon';
                const isSketch = editingEl?.kind === 'sketch';
                const isTextLike = !editingEl || editingEl.kind === 'text' || editingEl.kind === 'red_note';

                return (
                  <div className="space-y-3">
                    {isTextLike && (
                      <textarea
                        rows={3}
                        value={editTextVal}
                        onChange={(e) => setEditTextVal(e.target.value)}
                        placeholder="Type text…"
                        className="w-full rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-sm text-white outline-none focus:border-blue-500"
                      />
                    )}

                    {isShape && (
                      <input
                        type="text"
                        value={editTextVal}
                        onChange={(e) => setEditTextVal(e.target.value)}
                        placeholder="Optional label inside shape…"
                        className="w-full rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs text-white"
                      />
                    )}

                    {isChart && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-3 gap-1.5">
                          {(['bar', 'pie', 'line'] as const).map((k) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => setChartKind(k)}
                              className={`py-2 rounded-xl text-xs font-extrabold capitalize cursor-pointer ${chartKind === k ? 'bg-blue-600' : 'bg-white/10'}`}
                            >
                              {k}
                            </button>
                          ))}
                        </div>
                        <input type="text" value={chartTitle} onChange={(e) => setChartTitle(e.target.value)} placeholder="Chart title" className="w-full rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs text-white" />
                        <input type="text" value={chartLabels} onChange={(e) => setChartLabels(e.target.value)} placeholder="Labels (Q1, Q2, Q3, Q4)" className="w-full rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs text-white" />
                        <input type="text" value={chartValues} onChange={(e) => setChartValues(e.target.value)} placeholder="Values (25, 45, 65, 85)" className="w-full rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs text-white" />
                      </div>
                    )}

                    {isPhoto && (
                      <label className="block rounded-xl border border-dashed border-sky-400/50 bg-[#18243a] p-4 text-center cursor-pointer">
                        <input type="file" accept="image/*" onChange={handlePickPhoto} className="hidden" />
                        <i className="fa-solid fa-image text-sky-300 mr-2" />
                        <span className="text-xs font-extrabold">Replace Photo from Phone</span>
                      </label>
                    )}

                    {isIcon && (
                      <div className="grid grid-cols-6 gap-1.5">
                        {STUDIO_ICONS.slice(0, 12).map((ic) => (
                          <button
                            key={ic.icon}
                            type="button"
                            onClick={() => setEditIconClass(ic.icon)}
                            className={`p-2 rounded-lg border cursor-pointer ${editIconClass === ic.icon ? 'bg-blue-600 border-white' : 'bg-white/10 border-transparent'}`}
                          >
                            <i className={`fa-solid ${ic.icon} text-sm`} />
                          </button>
                        ))}
                      </div>
                    )}

                    {isLine && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-bold text-sky-200">
                          Tip: Drag either glowing end of the line on the canvas to stretch, shorten, or rotate it freely.
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setEditLineStyle((s) => (s === 'solid' ? 'dashed' : 'solid'))}
                            className="py-2 rounded-xl bg-white/10 text-xs font-extrabold cursor-pointer"
                          >
                            Style: {editLineStyle === 'solid' ? 'Solid' : 'Dashed'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditArrowHead((a) => !a)}
                            className={`py-2 rounded-xl text-xs font-extrabold cursor-pointer ${editArrowHead ? 'bg-blue-600' : 'bg-white/10'}`}
                          >
                            Arrow Tip: {editArrowHead ? 'ON' : 'OFF'}
                          </button>
                        </div>
                      </div>
                    )}

                    {(isLine || isSketch) && (
                      <label className="block text-[11px] font-bold text-slate-200">
                        Thickness: {editStrokeWidth.toFixed(1)}
                        <input
                          type="range"
                          min={isSketch ? 0.4 : 1.5}
                          max={isSketch ? 3.5 : 14}
                          step={isSketch ? 0.2 : 0.5}
                          value={editStrokeWidth}
                          onChange={(e) => setEditStrokeWidth(Number(e.target.value))}
                          className="w-full mt-1"
                        />
                      </label>
                    )}

                    {(isShape || editingEl?.kind === 'red_note' || isIcon) && (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#0b1220] border border-white/10 px-3 py-2">
                        <div>
                          <div className="text-[11px] font-extrabold text-white">Background Fill</div>
                          <div className="text-[10px] text-slate-400">
                            {editFilled ? 'Filled — covers items behind it' : 'Transparent — see items behind it'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditFilled((f) => !f)}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                            editFilled
                              ? 'bg-blue-600 text-white'
                              : 'bg-white/10 text-slate-200 border border-white/20'
                          }`}
                        >
                          {editFilled ? 'Filled ✓' : 'Fill'}
                        </button>
                      </div>
                    )}

                    {editingEl && !isChart && !isPhoto && (
                      <div className="flex items-center gap-2 flex-wrap">
                        {editingEl.kind === 'text' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setEditBold((b) => !b)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer ${editBold ? 'bg-blue-600' : 'bg-white/10'}`}
                            >
                              B
                            </button>
                            <button type="button" onClick={() => setEditFontSize((s) => Math.max(9, s - 1))} className="px-2.5 py-1.5 rounded-lg bg-white/10 text-xs font-bold cursor-pointer">A-</button>
                            <span className="text-xs font-bold">{editFontSize}px</span>
                            <button type="button" onClick={() => setEditFontSize((s) => Math.min(36, s + 1))} className="px-2.5 py-1.5 rounded-lg bg-white/10 text-xs font-bold cursor-pointer">A+</button>
                          </>
                        )}
                        {SWATCH_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setEditColor(c)}
                            className={`w-6 h-6 rounded-full border cursor-pointer ${editColor === c ? 'border-white scale-110' : 'border-white/25'}`}
                            style={{ background: c }}
                          />
                        ))}
                      </div>
                    )}

                    {editingEl && (
                      <label className="block text-[11px] font-bold text-slate-200">
                        Opacity: {Math.round(editOpacity * 100)}%
                        <input
                          type="range"
                          min={0.2}
                          max={1}
                          step={0.05}
                          value={editOpacity}
                          onChange={(e) => setEditOpacity(Number(e.target.value))}
                          className="w-full mt-1"
                        />
                      </label>
                    )}

                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleSaveTextEdit}
                        className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-black cursor-pointer"
                      >
                        {!isHost ? 'Send for Owner Approval' : 'Save Changes'}
                      </button>
                      {editingEl && (
                        <button
                          type="button"
                          onClick={() => requestDeleteElement(editingEl.id)}
                          className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-black cursor-pointer"
                        >
                          <i className="fa-solid fa-trash mr-1" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* SHAPES SHEET */}
              {sheet === 'shapes' && (
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { type: 'square' as const, label: 'Square', icon: 'fa-square' },
                    { type: 'circle' as const, label: 'Circle', icon: 'fa-circle' },
                    { type: 'arrow' as const, label: 'Arrow', icon: 'fa-arrow-right-long' },
                    { type: 'triangle' as const, label: 'Triangle', icon: 'fa-play -rotate-90' },
                    { type: 'line' as const, label: 'Line', icon: 'fa-minus' },
                    { type: 'process' as const, label: 'Process Box', icon: 'fa-diagram-project' },
                  ].map((sh) => (
                    <button
                      key={sh.type}
                      type="button"
                      onClick={() => {
                        const isLine = sh.type === 'line' || sh.type === 'arrow';
                        queueInsert(
                          isLine
                            ? {
                                id: `el_${Date.now()}`,
                                kind: 'shape',
                                shapeType: sh.type,
                                x: 20,
                                y: 66,
                                x2: 76,
                                y2: 66,
                                w: 56,
                                strokeWidth: 4,
                                arrowHead: sh.type === 'arrow',
                                lineStyle: 'solid',
                                color: '#2563eb',
                                filled: false,
                              }
                            : {
                                id: `el_${Date.now()}`,
                                kind: 'shape',
                                shapeType: sh.type,
                                x: 28,
                                y: 48,
                                w: sh.type === 'circle' ? 20 : sh.type === 'process' ? 34 : 26,
                                h: sh.type === 'circle' ? 28 : sh.type === 'process' ? 18 : 26,
                                color: '#2563eb',
                                bgColor: '#2563eb',
                                text: sh.type === 'process' ? 'Step 1' : '',
                                filled: false,
                              },
                          sh.label
                        );
                      }}
                      className="rounded-xl bg-[#18243a] hover:bg-blue-600/40 border border-white/10 p-3 flex flex-col items-center gap-1.5 cursor-pointer"
                    >
                      <i className={`fa-solid ${sh.icon} text-lg text-sky-300`} />
                      <span className="text-[11px] font-bold">{sh.label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={queueRuler}
                    className="rounded-xl bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/45 p-3 flex flex-col items-center gap-1.5 cursor-pointer col-span-3"
                  >
                    <div className="flex items-center gap-2 text-amber-200">
                      <i className="fa-solid fa-ruler text-base" />
                      <span className="text-[11px] font-extrabold">Drafting Ruler (Draw Straight Lines)</span>
                    </div>
                  </button>
                </div>
              )}

              {/* CATEGORIZED TOOLBOX (24+ TOOLS) — Image 1 */}
              {sheet === 'toolbox' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {([
                      ['shapes', 'Shapes'],
                      ['draw', 'Draw'],
                      ['text', 'Text'],
                      ['layers', 'Layers'],
                      ['assets', 'Assets'],
                      ['sync', 'Upload & Sync'],
                      ['export', 'Grid & Export'],
                    ] as [ToolboxTab, string][]).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setToolboxTab(id)}
                        className={`px-3 py-1.5 rounded-lg text-[10.5px] font-extrabold shrink-0 cursor-pointer ${
                          toolboxTab === id ? 'bg-blue-600 text-white' : 'bg-white/10 text-slate-300'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  {toolboxTab === 'shapes' && (
                    <div className="grid grid-cols-3 gap-2">
                      {(['square', 'circle', 'arrow', 'triangle', 'line', 'process'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            const isLine = t === 'line' || t === 'arrow';
                            queueInsert(
                              isLine
                                ? {
                                    id: `el_${Date.now()}`,
                                    kind: 'shape',
                                    shapeType: t,
                                    x: 20,
                                    y: 66,
                                    x2: 76,
                                    y2: 66,
                                    w: 56,
                                    strokeWidth: 4,
                                    arrowHead: t === 'arrow',
                                    lineStyle: 'solid',
                                    color: '#3b82f6',
                                    filled: false,
                                  }
                                : {
                                    id: `el_${Date.now()}`,
                                    kind: 'shape',
                                    shapeType: t,
                                    x: 30,
                                    y: 48,
                                    w: t === 'circle' ? 20 : t === 'process' ? 34 : 26,
                                    h: t === 'circle' ? 28 : t === 'process' ? 18 : 26,
                                    color: '#3b82f6',
                                    bgColor: '#3b82f6',
                                    text: t === 'process' ? 'Process' : '',
                                    filled: false,
                                  },
                              t
                            );
                          }}
                          className="p-2.5 rounded-xl bg-[#18243a] border border-white/10 text-[11px] font-bold capitalize cursor-pointer"
                        >
                          {t}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={queueRuler}
                        className="p-2.5 rounded-xl bg-amber-500/20 border border-amber-400/45 text-amber-200 text-[11px] font-extrabold cursor-pointer col-span-3"
                      >
                        <i className="fa-solid fa-ruler mr-1.5" />
                        Drafting Ruler
                      </button>
                    </div>
                  )}

                  {toolboxTab === 'draw' && (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => {
                          setSketchMode(true);
                          setSheet(null);
                        }}
                        className="w-full py-2.5 rounded-xl bg-blue-600 text-xs font-extrabold cursor-pointer"
                      >
                        Start Freehand Pen Tool
                      </button>
                      <button
                        type="button"
                        onClick={queueRuler}
                        className="w-full py-2.5 rounded-xl bg-amber-500/20 border border-amber-400/45 text-amber-200 text-xs font-extrabold cursor-pointer"
                      >
                        <i className="fa-solid fa-ruler mr-1.5" />
                        Place Ruler (Straight Line)
                      </button>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold">Color:</span>
                        {SWATCH_COLORS.map((c) => (
                          <button key={c} type="button" onClick={() => setSketchColor(c)} className={`w-6 h-6 rounded-full border cursor-pointer ${sketchColor === c ? 'border-white scale-110' : 'border-transparent'}`} style={{ background: c }} />
                        ))}
                      </div>
                      <label className="block text-[11px] font-bold">
                        Stroke Width: {sketchWidth.toFixed(1)}
                        <input type="range" min={0.4} max={3} step={0.2} value={sketchWidth} onChange={(e) => setSketchWidth(Number(e.target.value))} className="w-full mt-1" />
                      </label>
                    </div>
                  )}

                  {toolboxTab === 'text' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => { openEditorFor('title'); }} className="p-3 rounded-xl bg-[#18243a] border border-white/10 text-xs font-bold cursor-pointer">Edit Main Title</button>
                      <button type="button" onClick={() => { openEditorFor('subtitle'); }} className="p-3 rounded-xl bg-[#18243a] border border-white/10 text-xs font-bold cursor-pointer">Edit Subtitle</button>
                      <button type="button" onClick={() => queueInsert({ id: `el_${Date.now()}`, kind: 'red_note', x: 18, y: 48, w: 38, h: 22, text: 'Auto-Expanding Red Note\n• Tap to edit', color: '#ef4444', fontSize: 11, filled: false }, 'Red Note')} className="p-3 rounded-xl bg-rose-500/20 border border-rose-400/50 text-xs font-bold text-rose-200 cursor-pointer">Red Outline Box</button>
                      <button type="button" onClick={() => queueInsert({ id: `el_${Date.now()}`, kind: 'text', x: 22, y: 52, w: 42, h: 16, text: '• Bullet 1\n• Bullet 2', color: STUDIO_THEMES[activeSlide.theme].text, fontSize: 12 }, 'Bullet List')} className="p-3 rounded-xl bg-[#18243a] border border-white/10 text-xs font-bold cursor-pointer">Bullet List</button>
                    </div>
                  )}

                  {toolboxTab === 'layers' && (
                    <div className="space-y-1.5">
                      {activeSlide.elements.length === 0 ? (
                        <div className="text-xs text-slate-400 text-center py-3">No layers added yet.</div>
                      ) : (
                        activeSlide.elements.map((el) => (
                          <div key={el.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#18243a] px-3 py-2">
                            <span className="text-xs font-bold capitalize truncate">
                              {el.kind.replace('_', ' ')} {el.text ? `· ${el.text.slice(0, 18)}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDelete({
                                  title: 'Are you sure you want to delete?',
                                  message: 'Remove this layer from the slide?',
                                  onConfirm: () => {
                                    updateActiveSlide({ elements: activeSlide.elements.filter((x) => x.id !== el.id) });
                                    setConfirmDelete(null);
                                  },
                                })
                              }
                              className="text-rose-400 text-xs cursor-pointer"
                            >
                              <i className="fa-solid fa-trash" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {toolboxTab === 'assets' && (
                    <div className="grid grid-cols-3 gap-2">
                      <button type="button" onClick={() => setSheet('photos')} className="p-3 rounded-xl bg-[#18243a] border border-white/10 text-xs font-bold cursor-pointer">Photos</button>
                      <button type="button" onClick={() => setSheet('charts')} className="p-3 rounded-xl bg-[#18243a] border border-white/10 text-xs font-bold cursor-pointer">Charts</button>
                      <button type="button" onClick={() => setSheet('icons')} className="p-3 rounded-xl bg-[#18243a] border border-white/10 text-xs font-bold cursor-pointer">Icons</button>
                    </div>
                  )}

                  {toolboxTab === 'sync' && (
                    <div className="space-y-2">
                      <button type="button" onClick={() => { void syncSlidesToServer(room.slides); notify('Synced live to workspace!'); setSheet(null); }} className="w-full py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-black cursor-pointer">
                        UPLOAD &amp; SYNC TO WORKSPACE
                      </button>
                      <button type="button" onClick={() => { setCollabTab('proposals'); setSheet('collaborate'); }} className="w-full py-2.5 rounded-xl bg-white/10 text-xs font-bold cursor-pointer">
                        {isHost ? `Review Host Requests (${pendingProposals.length})` : 'Send Private Request to Host'}
                      </button>
                    </div>
                  )}

                  {toolboxTab === 'export' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => { setShowGrid((g) => !g); setSheet(null); }} className="p-3 rounded-xl bg-[#18243a] border border-white/10 text-xs font-bold cursor-pointer">
                        Toggle Grid ({showGrid ? 'ON' : 'OFF'})
                      </button>
                      <button type="button" onClick={() => setSheet('export')} className="p-3 rounded-xl bg-blue-600 text-xs font-bold cursor-pointer">
                        Export / Save
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* CHARTS SHEET */}
              {sheet === 'charts' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    {(['bar', 'pie', 'line'] as const).map((k) => (
                      <button key={k} type="button" onClick={() => setChartKind(k)} className={`py-2 rounded-xl text-xs font-extrabold capitalize cursor-pointer ${chartKind === k ? 'bg-blue-600' : 'bg-white/10'}`}>
                        {k} Chart
                      </button>
                    ))}
                  </div>
                  <input type="text" value={chartTitle} onChange={(e) => setChartTitle(e.target.value)} placeholder="Chart title" className="w-full rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs text-white" />
                  <input type="text" value={chartLabels} onChange={(e) => setChartLabels(e.target.value)} placeholder="Labels (Q1, Q2, Q3, Q4)" className="w-full rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs text-white" />
                  <input type="text" value={chartValues} onChange={(e) => setChartValues(e.target.value)} placeholder="Values (25, 45, 65, 85)" className="w-full rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs text-white" />
                  <button
                    type="button"
                    onClick={() => {
                      queueInsert(
                        {
                          id: `el_${Date.now()}`,
                          kind: 'chart',
                          x: 16,
                          y: 42,
                          w: 50,
                          h: 44,
                          chartKind,
                          chartTitle,
                          chartLabels: chartLabels.split(',').map((s) => s.trim()).filter(Boolean),
                          chartValues: chartValues.split(',').map((s) => Number(s.trim()) || 0),
                        },
                        `${chartKind.toUpperCase()} Chart`
                      );
                    }}
                    className="w-full py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-black cursor-pointer"
                  >
                    Place Chart on Slide
                  </button>
                </div>
              )}

              {/* PHOTOS SHEET */}
              {sheet === 'photos' && (
                <label className="block rounded-2xl border-2 border-dashed border-sky-400/50 bg-[#18243a] hover:bg-[#1e2e4a] p-6 text-center cursor-pointer">
                  <input type="file" accept="image/*" onChange={handlePickPhoto} className="hidden" />
                  <i className="fa-solid fa-cloud-arrow-up text-2xl text-sky-300 mb-2" />
                  <div className="text-xs font-extrabold">Tap to Upload from Gallery or Files</div>
                  <div className="text-[10.5px] text-slate-400 mt-1">PNG, JPG, or WebP placed right onto your slide</div>
                </label>
              )}

              {/* ICONS SHEET */}
              {sheet === 'icons' && (
                <div className="space-y-3">
                  <input type="text" value={iconSearch} onChange={(e) => setIconSearch(e.target.value)} placeholder="Search icons…" className="w-full rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs text-white" />
                  <div className="grid grid-cols-4 gap-2">
                    {STUDIO_ICONS.filter((i) =>
                      !iconSearch.trim() ||
                      i.label.toLowerCase().includes(iconSearch.toLowerCase()) ||
                      i.tags.includes(iconSearch.toLowerCase())
                    ).map((ic) => (
                      <button
                        key={ic.icon}
                        type="button"
                        onClick={() => {
                          queueInsert(
                            {
                              id: `el_${Date.now()}`,
                              kind: 'icon',
                              x: 42,
                              y: 50,
                              w: 14,
                              h: 18,
                              iconClass: ic.icon,
                              color: '#2563eb',
                              filled: false,
                            },
                            ic.label
                          );
                        }}
                        className="rounded-xl bg-[#18243a] hover:bg-blue-600/35 border border-white/10 p-2.5 flex flex-col items-center gap-1 cursor-pointer"
                      >
                        <i className={`fa-solid ${ic.icon} text-lg text-sky-300`} />
                        <span className="text-[9.5px] font-bold truncate max-w-full">{ic.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* DESIGN, STYLE & TRANSITIONS SHEET */}
              {sheet === 'style' && (
                <div className="space-y-3">
                  <div className="text-[11px] font-extrabold text-slate-300">Slide Theme</div>
                  <div className="grid grid-cols-3 gap-2">
                    {(Object.keys(STUDIO_THEMES) as SlideThemeId[]).map((tid) => {
                      const t = STUDIO_THEMES[tid];
                      return (
                        <button
                          key={tid}
                          type="button"
                          onClick={() => updateActiveSlide({ theme: tid })}
                          className={`rounded-xl p-2 border cursor-pointer text-left ${activeSlide.theme === tid ? 'border-blue-400 ring-2 ring-blue-500/40' : 'border-white/10'}`}
                        >
                          <div className="h-8 rounded-lg mb-1" style={{ background: t.swatch }} />
                          <div className="text-[10px] font-bold truncate">{t.name}</div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[11px] font-extrabold text-slate-300 pt-1">Transitions</div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {(['none', 'fade', 'slide', 'push', 'zoom'] as SlideTransitionId[]).map((tr) => (
                      <button
                        key={tr}
                        type="button"
                        onClick={() => updateActiveSlide({ transition: tr })}
                        className={`py-2 rounded-lg text-[10px] font-extrabold capitalize cursor-pointer ${activeSlide.transition === tr ? 'bg-blue-600' : 'bg-white/10'}`}
                      >
                        {tr}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      mutateSlides((slides) =>
                        slides.map((s) => ({ ...s, theme: activeSlide.theme, transition: activeSlide.transition }))
                      );
                      notify('Applied style & transition to all slides!');
                      setSheet(null);
                    }}
                    className="w-full py-2.5 rounded-xl bg-blue-600 text-xs font-black cursor-pointer"
                  >
                    Apply to All Slides
                  </button>
                </div>
              )}

              {/* SLIDE MANAGER SHEET */}
              {sheet === 'slides' && (
                <div className="space-y-2">
                  {room.slides.map((s, idx) => (
                    <div key={s.id} className="rounded-xl bg-[#18243a] border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSlideIdx(idx);
                          setSheet(null);
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="text-xs font-extrabold truncate">Slide {idx + 1}: {s.title}</div>
                      </button>
                      {room.slides.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDelete({
                              title: 'Are you sure you want to delete?',
                              message: `Delete Slide ${idx + 1} from this workspace?`,
                              onConfirm: () => {
                                mutateSlides((slides) => slides.filter((_, i) => i !== idx));
                                setActiveSlideIdx((cur) => Math.max(0, Math.min(cur, room.slides.length - 2)));
                                setConfirmDelete(null);
                              },
                            })
                          }
                          className="text-rose-400 text-xs px-2 py-1 cursor-pointer"
                        >
                          <i className="fa-solid fa-trash" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* COLLABORATE SHEET (INVITE, CHAT, ACCEPT/REJECT PROPOSALS, HISTORY) */}
              {sheet === 'collaborate' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-1 bg-[#0b1220] p-1 rounded-xl">
                    {([
                      ['invite', 'Invite'],
                      ['chat', 'Discuss'],
                      ['proposals', isHost ? `Requests (${pendingProposals.length})` : 'Request'],
                      ['history', 'History'],
                    ] as const).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setCollabTab(id)}
                        className={`py-1.5 rounded-lg text-[10.5px] font-extrabold cursor-pointer ${collabTab === id ? 'bg-blue-600 text-white' : 'text-slate-400'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {collabTab === 'invite' && (
                    <div className="space-y-3">
                      <div className="rounded-xl bg-[#0b1220] border border-sky-400/35 p-3 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[10px] font-bold uppercase text-sky-300">Room Invite Code</div>
                          <div className="font-mono text-lg font-black text-white">{room.inviteCode}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(room.inviteCode).catch(() => undefined);
                            notify(`Copied ${room.inviteCode}!`);
                          }}
                          className="px-3 py-2 rounded-xl bg-blue-600 text-xs font-extrabold cursor-pointer"
                        >
                          Copy Code
                        </button>
                      </div>
                      <div className="text-[11px] font-bold text-slate-300">
                        Share this code with teammates in your company or friends — they paste it under &quot;Join a Teammate&apos;s Workspace&quot; to talk &amp; collaborate live.
                      </div>
                      {members.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[10px] font-extrabold uppercase text-slate-400">Company Team</div>
                          {members.slice(0, 6).map((m) => (
                            <div key={m.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#18243a] px-3 py-2">
                              <span className="text-xs font-bold truncate">{m.fullName}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(`Join my Sage Connect workspace "${room.title}" using code: ${room.inviteCode}`).catch(() => undefined);
                                  notify(`Invite message copied for ${m.fullName}`);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold cursor-pointer"
                              >
                                Copy Invite
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {collabTab === 'chat' && (
                    <div className="space-y-2.5">
                      <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                        {room.chat.length === 0 ? (
                          <div className="text-xs text-slate-400 text-center py-4">Start discussing your workspace here.</div>
                        ) : (
                          room.chat.map((c) => (
                            <div key={c.id} className={`rounded-xl px-3 py-1.5 text-xs ${c.kind === 'system' ? 'bg-white/[0.05] text-sky-200 italic' : 'bg-[#18243a] text-white'}`}>
                              <span className="font-extrabold mr-1.5" style={{ color: c.kind === 'system' ? '#7dd3fc' : c.authorColor }}>{c.authorName}:</span>
                              <span>{c.text}</span>
                            </div>
                          ))
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSendChat();
                          }}
                          placeholder="Discuss ideas with participants…"
                          className="flex-1 min-w-0 rounded-xl bg-[#0b1220] border border-white/15 px-3 py-2 text-xs text-white"
                        />
                        <button type="button" onClick={() => void handleSendChat()} className="px-3.5 py-2 rounded-xl bg-blue-600 text-xs font-extrabold cursor-pointer">
                          Send
                        </button>
                      </div>
                    </div>
                  )}

                  {collabTab === 'proposals' && (
                    <div className="space-y-3">
                      <div className="rounded-xl bg-[#0b1220] border border-white/10 p-3 space-y-2">
                        <div className="text-[11px] font-extrabold text-sky-300">Request a Change (Needs Host Accept / Reject)</div>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={propField}
                            onChange={(e) => setPropField(e.target.value as typeof propField)}
                            className="rounded-lg bg-[#18243a] border border-white/10 px-2 py-1.5 text-xs text-white"
                          >
                            <option value="title">Change Title</option>
                            <option value="subtitle">Change Subtitle</option>
                            <option value="add_note">Add Red Note</option>
                            <option value="theme">Change Theme</option>
                          </select>
                          <input
                            type="text"
                            value={propAuthor}
                            onChange={(e) => setPropAuthor(e.target.value)}
                            placeholder={isHost ? 'Requester name (optional)' : currentMember.fullName}
                            disabled={!isHost}
                            className="rounded-lg bg-[#18243a] border border-white/10 px-2 py-1.5 text-xs text-white disabled:opacity-60"
                          />
                        </div>
                        <input
                          type="text"
                          value={propValue}
                          onChange={(e) => setPropValue(e.target.value)}
                          placeholder={propField === 'theme' ? 'ocean, midnight, emerald, sunset, royal' : 'Proposed new text…'}
                          className="w-full rounded-lg bg-[#18243a] border border-white/10 px-3 py-1.5 text-xs text-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!propValue.trim()) return;
                            const val =
                              propField === 'add_note'
                                ? { id: `el_${Date.now()}`, kind: 'red_note', x: 20, y: 52, w: 40, text: propValue.trim(), color: '#ef4444', fontSize: 11 }
                                : propValue.trim();
                            const who = (isHost && propAuthor.trim()) || currentMember.fullName;
                            void submitProposal(propField, val, `${who} wants to update ${propField} → "${propValue.trim().slice(0, 48)}"`, isHost ? propAuthor : undefined);
                            setPropValue('');
                          }}
                          className="w-full py-2 rounded-lg bg-amber-400 text-slate-950 text-xs font-black cursor-pointer"
                        >
                          Submit Change Request
                        </button>
                      </div>

                      {isHost ? (
                        <div className="space-y-2">
                          {room.proposals.length === 0 ? (
                            <div className="text-xs text-slate-400 text-center py-2">No change requests yet.</div>
                          ) : (
                            room.proposals.map((p) => (
                              <div key={p.id} className="rounded-xl bg-[#18243a] border border-white/10 p-2.5 flex items-center justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-extrabold truncate">{p.authorName} · Slide {p.slideIdx + 1}</div>
                                  <div className="text-[11px] text-slate-300 truncate">{p.summary}</div>
                                </div>
                                {p.status === 'pending' ? (
                                  <div className="flex gap-1.5 shrink-0">
                                    <button type="button" onClick={() => void handleDecideProposal(p.id, 'accept')} className="px-2.5 py-1 rounded-lg bg-emerald-500 text-slate-950 text-[10px] font-black cursor-pointer">Accept</button>
                                    <button type="button" onClick={() => void handleDecideProposal(p.id, 'reject')} className="px-2.5 py-1 rounded-lg bg-rose-500 text-white text-[10px] font-black cursor-pointer">Reject</button>
                                  </div>
                                ) : (
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase shrink-0 ${
                                    p.status === 'accepted' ? 'bg-emerald-500/20 text-emerald-300' : p.status === 'rejected' ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-200'
                                  }`}>
                                    {p.status}
                                  </span>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                      ) : (
                        <div className="rounded-xl bg-[#18243a] border border-white/10 p-3 text-[11px] text-slate-300">
                          <i className="fa-solid fa-lock text-sky-300 mr-1.5" />
                          Requests you submit go privately to the room host for review.
                        </div>
                      )}
                    </div>
                  )}

                  {collabTab === 'history' && (
                    <div className="space-y-2">
                      {room.versions.map((v) => (
                        <div key={v.id} className="rounded-xl bg-[#18243a] border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">{v.label}</div>
                            <div className="text-[10px] text-slate-400">by {v.authorName} · {new Date(v.createdAt).toLocaleTimeString()}</div>
                          </div>
                          {isHost && (
                            <button
                              type="button"
                              onClick={() => {
                                mutateSlides(() => v.slides);
                                notify(`Restored "${v.label}"`);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-sky-500/20 text-sky-300 text-[10px] font-bold cursor-pointer"
                            >
                              Restore
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SAVE & EXPORT SHEET */}
              {sheet === 'export' && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      void syncSlidesToServer(room.slides);
                      notify('Saved to workspace!');
                    }}
                    className="w-full py-2.5 rounded-xl bg-blue-600 text-xs font-extrabold cursor-pointer"
                  >
                    Save &amp; Sync Now
                  </button>
                  {onPostToCompany && (
                    <button
                      type="button"
                      onClick={() => {
                        setSheet(null);
                        onPostToCompany({
                          title: room.title,
                          body: `${activeSlide.title}${activeSlide.subtitle ? ` — ${activeSlide.subtitle}` : ''}\n(${room.slides.length} ${room.slides.length === 1 ? 'slide' : 'slides'} · Invite code: ${room.inviteCode})`,
                          category: 'workspace',
                          attachmentLabel: room.title,
                        });
                      }}
                      className="w-full py-2.5 rounded-xl bg-[#f4ebd4] hover:bg-[#eadcb8] text-[#171a21] text-xs font-black cursor-pointer"
                    >
                      <i className="fa-solid fa-share-nodes mr-1.5" />
                      Post to {company.name}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleExportPptx()}
                    className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-xs font-extrabold cursor-pointer"
                  >
                    Export PowerPoint (.pptx)
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-extrabold cursor-pointer"
                  >
                    Export PDF / Print
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPresentIdx(activeSlideIdx);
                      setSheet(null);
                      setScreen('present');
                    }}
                    className="w-full py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-black cursor-pointer"
                  >
                    Present Fullscreen
                  </button>
                  {isHost && !room.id.startsWith('local_') && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDelete({
                          title: 'Are you sure you want to delete?',
                          message: `Close and delete workspace "${room.title}" for all participants?`,
                          onConfirm: () => {
                            void authFetch(`/api/collab-rooms/${room.id}`, { method: 'DELETE' }).catch(() => undefined);
                            stopMic();
                            setRoom(null);
                            setScreen('setup');
                            setConfirmDelete(null);
                          },
                        })
                      }
                      className="w-full py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/40 text-rose-300 text-xs font-extrabold cursor-pointer"
                    >
                      Close &amp; Delete Room
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DUAL RADIAL WHEEL (Double-Tap Empty Space vs Object!) */}
      <DualRadialWheel
        open={wheel.open}
        mode={wheel.mode}
        x={wheel.x}
        y={wheel.y}
        objectLabel={wheel.label}
        onSelect={handleWheelAction}
        onClose={() => setWheel((w) => ({ ...w, open: false }))}
      />

      <ConfirmDeleteModal
        open={Boolean(confirmDelete)}
        title={confirmDelete?.title || 'Are you sure you want to delete?'}
        message={confirmDelete?.message || ''}
        theme="dark"
        yesLabel="Yes"
        noLabel="No"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete?.onConfirm()}
      />
    </div>
  );
}
