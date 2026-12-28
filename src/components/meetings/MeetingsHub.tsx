import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CompanyInfo,
  CompanyPostDraft,
  MeetingRecord,
  MeetingRole,
  MeetingSectionKey,
  MeetingSummary,
  MemberProfile,
} from '../../types';
import { compressGalleryImage, playUiChime } from '../../storage';
import MeetingRoleWheel from './MeetingRoleWheel';
import BlankMeetingSheet from './BlankMeetingSheet';
import TestMeetingSimulator from './TestMeetingSimulator';

interface MeetingsHubProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  soundEnabled: boolean;
  getToken: () => Promise<string | null>;
  onBack: () => void;
  onPostToCompany: (draft: CompanyPostDraft) => void;
}

type MeetingPage =
  | 'entry'
  | 'test'
  | 'sheet'
  | 'recovery'
  | 'agenda'
  | 'attendance'
  | 'discussion'
  | 'proposal'
  | 'decisions'
  | 'hands'
  | 'compliments'
  | 'actions'
  | 'overall'
  | 'participants';

interface ReceivedRoleCodeInvite {
  id: string;
  meetingId: string;
  meetingTitle: string;
  meetingCode: string;
  fromName: string;
  role: 'chairperson' | 'secretary';
  code: string;
  expiresAt: number;
  expiresInSeconds: number;
  createdAt: string;
  status: 'active' | 'used' | 'expired';
}

interface GeneratedCodesBundle {
  meetingCode: string;
  chairpersonCode: string;
  secretaryCode: string;
  expiresInSeconds: number;
}

interface DrawStroke {
  id: string;
  color: string;
  points: { x: number; y: number }[];
  kind: 'line' | 'rect' | 'circle' | 'arrow';
}

const SECTION_META: Record<MeetingSectionKey, { title: string; icon: string; color: string; bg: string }> = {
  agenda: { title: 'Agenda', icon: 'fa-calendar-check', color: 'text-blue-700', bg: 'bg-blue-50 border-blue-200' },
  attendance: { title: 'Attendance', icon: 'fa-users', color: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200' },
  discussion: { title: 'Discussion Notes', icon: 'fa-comments', color: 'text-sky-700', bg: 'bg-sky-50 border-sky-200' },
  proposals: { title: 'Proposals & Voting', icon: 'fa-file-signature', color: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' },
  decisions: { title: 'Approvals & Decisions', icon: 'fa-gavel', color: 'text-violet-700', bg: 'bg-violet-50 border-violet-200' },
  actions: { title: 'Action Plan', icon: 'fa-list-check', color: 'text-teal-700', bg: 'bg-teal-50 border-teal-200' },
};

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatCode(code: string) {
  const d = code.replace(/\D+/g, '').slice(0, 6);
  if (d.length <= 3) return d;
  return `${d.slice(0, 3)}-${d.slice(3)}`;
}

export default function MeetingsHub({
  company,
  currentMember,
  members,
  soundEnabled,
  getToken,
  onBack,
  onPostToCompany,
}: MeetingsHubProps) {
  const [page, setPage] = useState<MeetingPage>('entry');
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [activeMeeting, setActiveMeeting] = useState<MeetingRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Entry & Create Form State
  const [codeDigits, setCodeDigits] = useState('');
  const [selectedRole, setSelectedRole] = useState<MeetingRole>('participant');
  const [roleCode, setRoleCode] = useState('');
  const [chairRealNumInput, setChairRealNumInput] = useState('');
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newRealChairNum, setNewRealChairNum] = useState('');
  const [newCreatorRole, setNewCreatorRole] = useState<MeetingRole>('chairperson');
  const [issuedCodes, setIssuedCodes] = useState<GeneratedCodesBundle | null>(null);
  const [reclaimNum, setReclaimNum] = useState('');
  const [receivedCodes, setReceivedCodes] = useState<ReceivedRoleCodeInvite[]>([]);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const [sendCodeRole, setSendCodeRole] = useState<'secretary' | 'chairperson'>('secretary');
  const [sendCodeMemberId, setSendCodeMemberId] = useState('');
  const [sendCodeUsername, setSendCodeUsername] = useState('');
  const [sendCodeBusy, setSendCodeBusy] = useState(false);

  // Floating Role-Isolated Widget Wheel State
  const [wheel, setWheel] = useState<{ open: boolean; x: number; y: number }>({
    open: false,
    x: 200,
    y: 360,
  });
  const lastTapRef = useRef<number>(0);

  // Sub-palettes for Secretary/Chairperson Tools & Insert
  const [showToolsPalette, setShowToolsPalette] = useState(false);
  const [showInsertPalette, setShowInsertPalette] = useState(false);
  const [showReactions, setShowReactions] = useState(false);
  const [showMyNotes, setShowMyNotes] = useState(false);
  const [designOpen, setDesignOpen] = useState(false);
  const [compInput, setCompInput] = useState('');
  const [compliments, setCompliments] = useState<{ id: string; from: string; badge: string; message: string; time: string }[]>([]);
  const [myPrivateNotes, setMyPrivateNotes] = useState(() => {
    try {
      return localStorage.getItem(`sage_meeting_notes_${currentMember.id}`) || '';
    } catch {
      return '';
    }
  });

  // Agenda Form
  const [agTitle, setAgTitle] = useState('');
  const [agNotes, setAgNotes] = useState('');
  const [agDuration, setAgDuration] = useState('15');
  const [editingAgId, setEditingAgId] = useState<string | null>(null);

  // Attendance Form
  const [guestAttendee, setGuestAttendee] = useState('');

  // Discussion Form + Drawing Pad with tap-to-delete lines!
  const [discSpeaker, setDiscSpeaker] = useState(currentMember.fullName);
  const [discText, setDiscText] = useState('');
  const [drawColor, setDrawColor] = useState('#e11d48');
  const [drawKind, setDrawKind] = useState<DrawStroke['kind']>('line');
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [livePts, setLivePts] = useState<{ x: number; y: number }[]>([]);
  const [selectedStrokeId, setSelectedStrokeId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // Proposal Form (Screen 2)
  const [propTopic, setPropTopic] = useState('');
  const [propBy, setPropBy] = useState(currentMember.fullName);
  const [propDetails, setPropDetails] = useState('');
  const [propActions, setPropActions] = useState('');
  const [propOwner, setPropOwner] = useState(currentMember.fullName);
  const [propDate, setPropDate] = useState('');
  const [propFileName, setPropFileName] = useState<string | undefined>(undefined);
  const [propAudioUrl, setPropAudioUrl] = useState<string | undefined>(undefined);
  const [propAlsoPost, setPropAlsoPost] = useState(true);

  // Chairperson Decision & Appointment (Screen 3)
  const [chairComments, setChairComments] = useState<Record<string, string>>({});
  const [appointSecId, setAppointSecId] = useState('');

  // Action Plan Form
  const [actTitle, setActTitle] = useState('');
  const [actOwner, setActOwner] = useState(currentMember.fullName);
  const [actDue, setActDue] = useState('');

  // Overall Long-Press Drag Reordering State
  const [draggingKey, setDraggingKey] = useState<MeetingSectionKey | null>(null);
  const [dragOverKey, setDragOverKey] = useState<MeetingSectionKey | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((p) => (p === msg ? null : p)), 2800);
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

  const loadMeetings = useCallback(async () => {
    try {
      const res = await authFetch<{ meetings: MeetingSummary[] }>('/api/meetings');
      setMeetings(Array.isArray(res.meetings) ? res.meetings : []);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load meetings.');
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  const loadReceivedCodes = useCallback(async () => {
    try {
      const res = await authFetch<{ invites: ReceivedRoleCodeInvite[] }>('/api/meetings/my-role-codes');
      setReceivedCodes(Array.isArray(res.invites) ? res.invites : []);
    } catch {
      // silent
    }
  }, [authFetch]);

  useEffect(() => {
    void loadMeetings();
    void loadReceivedCodes();
  }, [loadMeetings, loadReceivedCodes]);

  // Refresh received role codes every 6s when on Entry screen + tick countdown every 1s
  useEffect(() => {
    if (page !== 'entry') return;
    const pollId = window.setInterval(() => {
      void loadReceivedCodes();
    }, 6000);
    const tickId = window.setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => {
      window.clearInterval(pollId);
      window.clearInterval(tickId);
    };
  }, [page, loadReceivedCodes]);

  const handleSendRoleCode = async (targetMeetingId?: string) => {
    const mtgId = targetMeetingId || activeMeeting?.id || selectedMeetingId;
    if (!mtgId) {
      setError('Open or select a meeting first before sending a role code.');
      return;
    }
    const cleanUser = sendCodeUsername.trim().replace(/^@+/, '');
    if (!sendCodeMemberId && !cleanUser) {
      setError('Pick a member or type a @username to send the code to.');
      return;
    }
    setSendCodeBusy(true);
    setError(null);
    try {
      const res = await authFetch<{
        meeting: MeetingRecord;
        sentTo: { name: string; username?: string; role: 'secretary' | 'chairperson'; code: string; expiresInSeconds: number };
      }>(`/api/meetings/${mtgId}/send-role-code`, {
        method: 'POST',
        body: {
          role: sendCodeRole,
          targetUserId: sendCodeMemberId || undefined,
          targetUsername: cleanUser || undefined,
        },
      });
      if (res.meeting) setActiveMeeting(res.meeting);
      setSendCodeUsername('');
      setSendCodeMemberId('');
      playUiChime(soundEnabled, 880);
      notify(
        `Sent ${res.sentTo.role} code ${formatCode(res.sentTo.code)} directly to ${res.sentTo.name}${
          res.sentTo.username ? ` (@${res.sentTo.username})` : ''
        }! They can see it in Meetings → My Role Codes.`
      );
      void loadReceivedCodes();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not send role code.');
    } finally {
      setSendCodeBusy(false);
    }
  };

  // Poll active meeting every 4s for live votes, appointments, reclaims & discussions
  useEffect(() => {
    if (!activeMeeting?.id) return;
    const id = window.setInterval(() => {
      void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}`)
        .then((res) => {
          if (res.meeting) setActiveMeeting(res.meeting);
        })
        .catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(id);
  }, [activeMeeting?.id, authFetch]);

  // Restore saved proposal draft
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`sage_proposal_draft_${currentMember.id}`);
      if (raw) {
        const d = JSON.parse(raw) as Partial<{
          topic: string;
          details: string;
          keyActions: string;
          owner: string;
          date: string;
        }>;
        if (d.topic) setPropTopic(d.topic);
        if (d.details) setPropDetails(d.details);
        if (d.keyActions) setPropActions(d.keyActions);
        if (d.owner) setPropOwner(d.owner);
        if (d.date) setPropDate(d.date);
      }
    } catch {
      // ignore
    }
  }, [currentMember.id]);

  // Save strokes per meeting in localStorage
  useEffect(() => {
    if (!activeMeeting?.id) return;
    try {
      const raw = localStorage.getItem(`sage_mtg_strokes_${activeMeeting.id}`);
      setStrokes(raw ? (JSON.parse(raw) as DrawStroke[]) : []);
    } catch {
      setStrokes([]);
    }
  }, [activeMeeting?.id]);

  const persistStrokes = (next: DrawStroke[]) => {
    setStrokes(next);
    if (activeMeeting?.id) {
      try {
        localStorage.setItem(`sage_mtg_strokes_${activeMeeting.id}`, JSON.stringify(next));
      } catch {
        // ignore
      }
    }
  };

  const myRole: MeetingRole = activeMeeting?.myRole || 'participant';
  const canManage = myRole === 'secretary' || myRole === 'chairperson';
  const isChair = myRole === 'chairperson';

  const handleOpenWheelAt = (x: number, y: number) => {
    if (!activeMeeting) return;
    playUiChime(soundEnabled, 740);
    setWheel({ open: true, x, y });
  };

  const handleDoubleTapSurface = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activeMeeting || page === 'entry') return;
    const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'button' || tag === 'select' || tag === 'label') return;
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      lastTapRef.current = 0;
      handleOpenWheelAt(e.clientX, e.clientY);
    } else {
      lastTapRef.current = now;
    }
  };

  const handleWheelAction = (actionId: string) => {
    if (!activeMeeting) return;
    if (actionId === 'sheet') setPage('sheet');
    else if (actionId === 'design') {
      setPage('sheet');
      setDesignOpen(true);
    } else if (actionId === 'compliments') setPage('compliments');
    else if (actionId === 'hands') setPage('hands');
    else if (actionId === 'agenda') setPage('agenda');
    else if (actionId === 'attendance') setPage('attendance');
    else if (actionId === 'discussion') setPage('discussion');
    else if (actionId === 'proposal') setPage('proposal');
    else if (actionId === 'decisions') setPage('decisions');
    else if (actionId === 'actions') setPage('actions');
    else if (actionId === 'overall') setPage('overall');
    else if (actionId === 'participants') setPage('participants');
    else if (actionId === 'call_vote') setPage('decisions');
    else if (actionId === 'tools') {
      setPage('sheet');
      setDesignOpen(true);
    } else if (actionId === 'insert') {
      setPage('discussion');
      setShowInsertPalette(true);
      setShowToolsPalette(false);
    } else if (actionId === 'raise_hand') {
      void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/hand-raise`, {
        method: 'POST',
      })
        .then((res) => {
          setActiveMeeting(res.meeting);
          notify('Hand status updated');
        })
        .catch(() => undefined);
    } else if (actionId === 'my_notes') {
      setShowMyNotes(true);
    } else if (actionId === 'react') {
      setShowReactions(true);
    }
  };

  const handleCreateMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch<{
        meeting: MeetingRecord;
        generatedCodes: GeneratedCodesBundle;
      }>('/api/meetings', {
        method: 'POST',
        body: {
          title: newTitle.trim() || `${company.name} Meeting`,
          realChairpersonNumber: newRealChairNum.trim() || undefined,
          joinAs: newCreatorRole,
        },
      });
      setActiveMeeting(res.meeting);
      setIssuedCodes(res.generatedCodes);
      setNewTitle('');
      setNewRealChairNum('');
      setShowCreateForm(false);
      await loadMeetings();
      setDesignOpen(false);
      setPage('sheet');
      playUiChime(soundEnabled, 880);
      notify('Meeting created! Double-tap your blank sheet for your Widget Wheel.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create meeting.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinMeeting = async (targetMeetingId?: string, overrideRole?: MeetingRole) => {
    const roleToUse = overrideRole || selectedRole;
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch<{ meeting: MeetingRecord }>('/api/meetings/join', {
        method: 'POST',
        body: {
          meetingId: targetMeetingId || selectedMeetingId || undefined,
          meetingCode: codeDigits.replace(/\D+/g, ''),
          role: roleToUse,
          roleCode: roleCode.replace(/\D+/g, ''),
          realChairpersonNumber: chairRealNumInput.trim() || undefined,
        },
      });
      setActiveMeeting(res.meeting);
      setRoleCode('');
      setChairRealNumInput('');
      setDesignOpen(false);
      setPage('sheet');
      playUiChime(soundEnabled, 860);
      notify(`Entered as ${res.meeting.myRole === 'chairperson' ? 'Chairperson' : res.meeting.myRole === 'secretary' ? 'Secretary' : 'Participant'} — Double-tap your blank sheet for your wheel!`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not join meeting.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecoveryAction = async (
    action: 'claim_chairperson' | 'step_in_secretary' | 'start_election' | 'vote_election' | 'reclaim_chairperson',
    extra?: { targetRole?: 'chairperson' | 'secretary'; vote?: 'yes' | 'no'; realChairpersonNumber?: string }
  ) => {
    const targetId = activeMeeting?.id || selectedMeetingId || meetings[0]?.id;
    if (!targetId) {
      setError('Create or select a meeting first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${targetId}/recovery`, {
        method: 'POST',
        body: { action, ...extra },
      });
      setActiveMeeting(res.meeting);
      await loadMeetings();
      if (action === 'claim_chairperson' || action === 'reclaim_chairperson') {
        setReclaimNum('');
        setPage('decisions');
        notify(
          action === 'reclaim_chairperson'
            ? 'Real Chairperson reclaimed seat! Temporary holder removed.'
            : 'You temporarily hold Chairperson role.'
        );
      } else if (action === 'step_in_secretary') {
        setPage('agenda');
        notify('Secretary Widget Wheel activated!');
      } else {
        notify('Election updated.');
      }
      playUiChime(soundEnabled, 880);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Recovery action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateCodes = async () => {
    if (!activeMeeting) return;
    setBusy(true);
    try {
      const res = await authFetch<{ meeting: MeetingRecord; generatedCodes: GeneratedCodesBundle }>(
        `/api/meetings/${activeMeeting.id}/regenerate-codes`,
        { method: 'POST' }
      );
      setActiveMeeting(res.meeting);
      setIssuedCodes(res.generatedCodes);
      notify('Fresh 3-minute Secretary & Chairperson codes issued!');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not regenerate codes.');
    } finally {
      setBusy(false);
    }
  };

  const startVoiceRecording = async (onDataUrl: (url: string) => void) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') onDataUrl(reader.result);
        };
        reader.readAsDataURL(blob);
      };
      rec.start();
      mediaRecRef.current = rec;
      setIsRecording(true);
      notify('Recording audio… Tap Stop when finished.');
    } catch {
      notify('Allow microphone permission to record audio.');
    }
  };

  const stopVoiceRecording = () => {
    mediaRecRef.current?.stop();
    mediaRecRef.current = null;
    setIsRecording(false);
  };

  // Build clean plain-text exports for every section + Overall in custom order
  const buildSectionText = (m: MeetingRecord, key: MeetingSectionKey): string => {
    if (key === 'agenda') {
      return `AGENDA\n${'-'.repeat(30)}\n${
        m.agenda.length
          ? m.agenda.map((a, i) => `${i + 1}. [${a.status.toUpperCase()}] ${a.title} (${a.durationMins}m)\n   ${a.notes || '—'}`).join('\n')
          : 'No agenda items.'
      }`;
    }
    if (key === 'attendance') {
      return `ATTENDANCE\n${'-'.repeat(30)}\n${
        m.attendance.length
          ? m.attendance.map((a) => `• ${a.name} — ${a.status.toUpperCase()}`).join('\n')
          : 'No attendance marked.'
      }`;
    }
    if (key === 'discussion') {
      return `DISCUSSION NOTES\n${'-'.repeat(30)}\n${
        m.discussions.length
          ? m.discussions.map((d) => `• ${d.speaker}: ${d.text || `[${d.kind}]`}`).join('\n')
          : 'No discussion entries yet.'
      }`;
    }
    if (key === 'proposals') {
      return `PROPOSALS & VOTING\n${'-'.repeat(30)}\n${
        m.proposals.length
          ? m.proposals
              .map((p) => {
                const agree = Object.values(p.votes).filter((v) => v === 'agree').length;
                const disagree = Object.values(p.votes).filter((v) => v === 'disagree').length;
                return `• ${p.topic} (by ${p.proposedByName}) — ${agree} Agree / ${disagree} Disagree\n  ${p.details}`;
              })
              .join('\n')
          : 'No proposals yet.'
      }`;
    }
    if (key === 'decisions') {
      const decided = m.proposals.filter((p) => p.status !== 'pending');
      return `APPROVALS & DECISIONS\n${'-'.repeat(30)}\n${
        decided.length
          ? decided.map((p) => `• [${p.status.toUpperCase()}] ${p.topic} (by ${p.decidedByName || 'Chairperson'})${p.chairComment ? ` — ${p.chairComment}` : ''}`).join('\n')
          : 'No final decisions recorded yet.'
      }`;
    }
    return `ACTION PLAN\n${'-'.repeat(30)}\n${
      m.actions.length
        ? m.actions.map((a) => `[${a.done ? 'x' : ' '}] ${a.title} — ${a.ownerName}${a.dueDate ? ` (Due: ${a.dueDate})` : ''}`).join('\n')
        : 'No action items yet.'
    }`;
  };

  const buildOverallText = (m: MeetingRecord): string => {
    const header = [
      `SAGE CONNECT — OVERALL MEETING REPORT`,
      `Meeting: ${m.title}`,
      `Company: ${company.name}`,
      `Meeting Code: ${formatCode(m.meetingCode)}`,
      `Chairperson: ${m.chairpersonName || 'Vacant'}${m.chairpersonIsTemporary ? ' (Temporary)' : ''}`,
      `Secretary: ${m.secretaryName || 'Vacant'}${m.secretaryIsTemporary ? ' (Temporary)' : ''}`,
      `Generated: ${new Date().toLocaleString()}`,
      '='.repeat(40),
    ].join('\n');
    return `${header}\n\n${m.sectionOrder.map((k) => buildSectionText(m, k)).join('\n\n')}`;
  };

  // Reorder Overall sections (supports both mobile long-press drag AND ↑/↓ tap!)
  const moveSection = async (fromIdx: number, toIdx: number) => {
    if (!activeMeeting || fromIdx === toIdx || toIdx < 0 || toIdx >= activeMeeting.sectionOrder.length) return;
    const next = [...activeMeeting.sectionOrder];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setActiveMeeting({ ...activeMeeting, sectionOrder: next });
    if (canManage) {
      try {
        const res = await authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/section-order`, {
          method: 'POST',
          body: { sectionOrder: next },
        });
        setActiveMeeting(res.meeting);
        notify('Overall order saved!');
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not save order.');
      }
    }
  };

  const handleLongPressStart = (key: MeetingSectionKey) => {
    if (!canManage) return;
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setDraggingKey(key);
      setDragOverKey(key);
      playUiChime(soundEnabled, 820);
      notify(`Dragging ${SECTION_META[key].title} — drop on target section!`);
    }, 260);
  };

  const handleLongPressMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingKey) return;
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const card = el?.closest('[data-section-key]') as HTMLElement | null;
    const targetKey = card?.getAttribute('data-section-key') as MeetingSectionKey | null;
    if (targetKey && targetKey !== dragOverKey) {
      setDragOverKey(targetKey);
    }
  };

  const handleLongPressEnd = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (draggingKey && dragOverKey && draggingKey !== dragOverKey && activeMeeting) {
      const fromIdx = activeMeeting.sectionOrder.indexOf(draggingKey);
      const toIdx = activeMeeting.sectionOrder.indexOf(dragOverKey);
      void moveSection(fromIdx, toIdx);
    }
    setDraggingKey(null);
    setDragOverKey(null);
  };

  // Drawing Pad Handlers (with tap-to-delete for EVERY drawn line/shape!)
  const handlePadDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as SVGElement).dataset?.strokeId) return;
    setSelectedStrokeId(null);
    const rect = e.currentTarget.getBoundingClientRect();
    const pt = { x: ((e.clientX - rect.left) / rect.width) * 100, y: ((e.clientY - rect.top) / rect.height) * 100 };
    e.currentTarget.setPointerCapture(e.pointerId);
    setLivePts([pt]);
  };

  const handlePadMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (livePts.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pt = { x: ((e.clientX - rect.left) / rect.width) * 100, y: ((e.clientY - rect.top) / rect.height) * 100 };
    setLivePts((p) => (drawKind === 'line' ? [...p, pt] : [p[0], pt]));
  };

  const handlePadUp = () => {
    if (livePts.length >= 2) {
      persistStrokes([
        ...strokes,
        { id: `st_${Date.now()}`, color: drawColor, points: livePts, kind: drawKind },
      ]);
    }
    setLivePts([]);
  };

  if (page === 'test') {
    return (
      <TestMeetingSimulator
        currentMember={currentMember}
        soundEnabled={soundEnabled}
        onBack={() => setPage('entry')}
      />
    );
  }

  return (
    <div
      className="h-full w-full flex flex-col bg-gradient-to-b from-sky-50 via-white to-indigo-50/40 text-slate-900 overflow-hidden select-none"
      onPointerDown={handleDoubleTapSurface}
    >
      {/* Clean Top Bar */}
      <header className="px-3.5 py-2.5 bg-white/95 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0 shadow-sm">
        <button
          type="button"
          onClick={() => {
            if (page !== 'entry' && activeMeeting) setPage('entry');
            else onBack();
          }}
          className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer shrink-0"
          aria-label="Back"
        >
          <i className="fa-solid fa-arrow-left text-sm" />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <div className="text-[13px] font-black text-slate-900 truncate">
            {activeMeeting && page !== 'entry' ? activeMeeting.title : 'Meetings & Governance'}
          </div>
          {activeMeeting && page !== 'entry' && (
            <div className="text-[10px] font-bold flex items-center justify-center gap-1.5 text-slate-600">
              <span className={`inline-block w-2 h-2 rounded-full ${myRole === 'chairperson' ? 'bg-amber-500' : myRole === 'secretary' ? 'bg-sky-600' : 'bg-emerald-500'}`} />
              <span className="capitalize">
                {myRole === 'participant' ? 'Participant / User' : myRole} Mode
              </span>
              <span>·</span>
              <span>ID {formatCode(activeMeeting.meetingCode)}</span>
            </div>
          )}
        </div>

        {activeMeeting && page !== 'entry' ? (
          <button
            type="button"
            onClick={(e) => handleOpenWheelAt(e.clientX, e.clientY + 120)}
            className={`px-2.5 py-1.5 rounded-xl text-[10.5px] font-black text-white shadow cursor-pointer shrink-0 flex items-center gap-1 ${
              myRole === 'chairperson'
                ? 'bg-gradient-to-r from-amber-500 to-orange-500'
                : myRole === 'secretary'
                ? 'bg-gradient-to-r from-sky-600 to-indigo-600'
                : 'bg-gradient-to-r from-emerald-500 to-teal-600'
            }`}
          >
            <i className="fa-solid fa-circle-dot text-[11px]" />
            <span>Wheel</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="px-2.5 py-1.5 rounded-xl bg-blue-600 text-white text-[10.5px] font-black cursor-pointer shrink-0"
          >
            + New
          </button>
        )}
      </header>

      {/* Banners */}
      {toast && (
        <div className="mx-3 mt-2 rounded-xl bg-emerald-600 text-white px-3 py-2 text-[11px] font-bold shadow shrink-0">
          {toast}
        </div>
      )}
      {error && (
        <div className="mx-3 mt-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 px-3 py-2 text-[11px] font-semibold flex items-center justify-between gap-2 shrink-0">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="font-black cursor-pointer">×</button>
        </div>
      )}

      {/* Fresh Generated Codes Card (shown once right after creation/regeneration!) */}
      {issuedCodes && (
        <div className="mx-3 mt-2 rounded-2xl bg-gradient-to-br from-slate-900 to-indigo-950 text-white p-3.5 shadow-lg space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <div className="text-[11px] font-black uppercase tracking-wider text-amber-300">
              Meeting Codes Issued (3-Min Expiry)
            </div>
            <button type="button" onClick={() => setIssuedCodes(null)} className="text-slate-300 hover:text-white text-xs cursor-pointer">
              Hide ×
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-white/10 p-2">
              <div className="text-[9px] text-sky-200 font-bold">Meeting ID (Users)</div>
              <div className="font-mono text-sm font-black">{formatCode(issuedCodes.meetingCode)}</div>
            </div>
            <div className="rounded-xl bg-sky-500/25 border border-sky-400/40 p-2">
              <div className="text-[9px] text-sky-200 font-bold">Secretary Code</div>
              <div className="font-mono text-sm font-black">{formatCode(issuedCodes.secretaryCode)}</div>
            </div>
            <div className="rounded-xl bg-amber-500/25 border border-amber-400/40 p-2">
              <div className="text-[9px] text-amber-200 font-bold">Chairperson Code</div>
              <div className="font-mono text-sm font-black">{formatCode(issuedCodes.chairpersonCode)}</div>
            </div>
          </div>
          <p className="text-[10px] text-slate-300">
            Regular users do NOT need a code. Send a Secretary or Chairperson code directly to a member below so they receive it inside their Meetings screen (3-minute expiry).
          </p>
          <div className="pt-2 border-t border-white/15 space-y-1.5">
            <div className="text-[10px] font-black text-amber-300 uppercase tracking-wider">
              Send Role Code Directly to Someone
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setSendCodeRole('secretary')}
                className={`py-1.5 rounded-lg text-[10px] font-black cursor-pointer ${
                  sendCodeRole === 'secretary' ? 'bg-sky-500 text-slate-950' : 'bg-white/10 text-white'
                }`}
              >
                Secretary Code
              </button>
              <button
                type="button"
                onClick={() => setSendCodeRole('chairperson')}
                className={`py-1.5 rounded-lg text-[10px] font-black cursor-pointer ${
                  sendCodeRole === 'chairperson' ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-white'
                }`}
              >
                Chairperson Code
              </button>
            </div>
            <select
              value={sendCodeMemberId}
              onChange={(e) => setSendCodeMemberId(e.target.value)}
              className="w-full rounded-lg bg-slate-800 border border-white/20 px-2.5 py-1.5 text-[11px] text-white outline-none"
            >
              <option value="">Choose company member (optional)</option>
              {members
                .filter((m) => m.id !== currentMember.id)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName}{m.username ? ` (@${m.username})` : ''}
                  </option>
                ))}
            </select>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={sendCodeUsername}
                onChange={(e) => setSendCodeUsername(e.target.value)}
                placeholder="Or type @username"
                className="flex-1 min-w-0 rounded-lg bg-slate-800 border border-white/20 px-2.5 py-1.5 text-[11px] text-white placeholder:text-slate-400 outline-none"
              />
              <button
                type="button"
                disabled={sendCodeBusy}
                onClick={() => void handleSendRoleCode()}
                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[10.5px] font-black cursor-pointer shrink-0 disabled:opacity-50"
              >
                {sendCodeBusy ? 'Sending…' : 'Send'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Personal Blank Space Sheet (Default inside every live meeting!) */}
      {page === 'sheet' && activeMeeting && (
        <BlankMeetingSheet
          storageKey={`sage_mtg_sheet_${activeMeeting.id}_${currentMember.id}_${myRole}`}
          role={myRole}
          ownerName={currentMember.fullName}
          designOpen={designOpen}
          onCloseDesign={() => setDesignOpen(false)}
          onDoubleTap={(x, y) => handleOpenWheelAt(x, y)}
        />
      )}

      {/* Main Scrollable Content (when NOT on Blank Space Sheet) */}
      {page !== 'sheet' && (
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3.5 pb-10">
        {/* ═══ SCREEN 1: ENTRY & ROLE GATE ═══ */}
        {page === 'entry' && (
          <>
            {/* Create New Meeting Drawer */}
            {showCreateForm && (
              <form
                onSubmit={(e) => void handleCreateMeeting(e)}
                className="rounded-2xl bg-white border-2 border-blue-200 p-4 shadow-md space-y-2.5"
              >
                <div className="text-sm font-black text-slate-900">Create New Company Meeting</div>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Meeting title (e.g. Monthly Strategy Review)"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold outline-none focus:border-blue-500"
                />
                <input
                  type="password"
                  value={newRealChairNum}
                  onChange={(e) => setNewRealChairNum(e.target.value)}
                  placeholder="Real Chairperson Secret Number (optional — lets real Chair reclaim anytime)"
                  className="w-full rounded-xl border border-amber-200 bg-amber-50/50 px-3 py-2 text-xs outline-none focus:border-amber-500"
                />
                <div className="grid grid-cols-3 gap-1.5">
                  {(['chairperson', 'secretary', 'participant'] as MeetingRole[]).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setNewCreatorRole(r)}
                      className={`py-2 rounded-xl text-[10.5px] font-extrabold capitalize border cursor-pointer ${
                        newCreatorRole === r
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      Start as {r === 'participant' ? 'User' : r}
                    </button>
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  {busy ? 'Creating…' : 'Create Meeting & Generate Codes'}
                </button>
              </form>
            )}

            {/* Solo Practice Simulator — "Test" */}
            <button
              type="button"
              onClick={() => {
                playUiChime(soundEnabled, 780);
                setPage('test');
              }}
              className="w-full text-left rounded-2xl bg-gradient-to-r from-violet-600 via-indigo-600 to-blue-600 text-white p-4 shadow-md flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-11 h-11 rounded-2xl bg-white/20 flex items-center justify-center shrink-0 text-lg">
                  <i className="fa-solid fa-flask" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-black tracking-tight">Test</div>
                  <div className="text-[11px] text-indigo-100 leading-snug">
                    Each role (<strong>User</strong>, <strong>Chair</strong>, <strong>Secretary</strong>) gets a <strong>Blank Space Sheet</strong> — double-tap for your personal Widget Wheel, designs, compliments &amp; reports.
                  </div>
                </div>
              </div>
              <span className="px-2.5 py-1.5 rounded-xl bg-white text-indigo-700 text-[10.5px] font-black shrink-0">
                Open →
              </span>
            </button>

            {/* Received Secretary & Chairperson Role Codes Inbox */}
            {receivedCodes.filter((c) => c.status === 'active' && c.expiresAt > nowTickMs).length > 0 && (
              <div className="rounded-2xl bg-gradient-to-br from-amber-50 to-orange-50 border-2 border-amber-400 p-3.5 shadow-sm space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                    <i className="fa-solid fa-key text-amber-600" />
                    <span>My Received Role Codes</span>
                  </div>
                  <span className="text-[10px] font-black text-amber-800">Active</span>
                </div>
                {receivedCodes
                  .filter((c) => c.status === 'active' && c.expiresAt > nowTickMs)
                  .map((inv) => {
                    const secsLeft = Math.max(0, Math.round((inv.expiresAt - nowTickMs) / 1000));
                    return (
                      <div
                        key={inv.id}
                        className="rounded-xl bg-white border border-amber-300 p-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-black text-slate-900 truncate">
                            {inv.role === 'chairperson' ? 'Chairperson' : 'Secretary'} Code · {inv.meetingTitle}
                          </div>
                          <div className="text-[10.5px] text-slate-600">
                            From <strong>{inv.fromName}</strong> · ID <span className="font-mono font-bold">{formatCode(inv.meetingCode)}</span>
                          </div>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="font-mono text-sm font-black text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-lg">
                              {formatCode(inv.code)}
                            </span>
                            <span className="text-[10px] font-black text-rose-600">
                              {Math.floor(secsLeft / 60)}:{String(secsLeft % 60).padStart(2, '0')} left
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedMeetingId(inv.meetingId);
                            setCodeDigits(inv.meetingCode);
                            setSelectedRole(inv.role);
                            setRoleCode(inv.code);
                            void authFetch<{ meeting: MeetingRecord }>('/api/meetings/join', {
                              method: 'POST',
                              body: {
                                meetingId: inv.meetingId,
                                meetingCode: inv.meetingCode,
                                role: inv.role,
                                roleCode: inv.code,
                              },
                            })
                              .then((res) => {
                                setActiveMeeting(res.meeting);
                                setPage(inv.role === 'secretary' ? 'agenda' : 'decisions');
                                playUiChime(soundEnabled, 880);
                                notify(`Entered "${inv.meetingTitle}" as ${inv.role === 'chairperson' ? 'Chairperson' : 'Secretary'}!`);
                                void loadReceivedCodes();
                              })
                              .catch((e) => setError(e instanceof Error ? e.message : 'Could not redeem code.'));
                          }}
                          className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10.5px] font-black cursor-pointer shrink-0"
                        >
                          Use &amp; Enter
                        </button>
                      </div>
                    );
                  })}
              </div>
            )}

            {/* NB Rule Banner */}
            <div className="rounded-2xl bg-gradient-to-r from-blue-600 to-cyan-600 text-white p-3.5 shadow-md space-y-1">
              <div className="text-xs font-black flex items-center gap-1.5">
                <i className="fa-solid fa-shield-halved" />
                <span>How Meeting Access Codes Work</span>
              </div>
              <p className="text-[11px] leading-snug text-blue-50">
                <strong>Only the Secretary and Chairperson need a 6-digit code.</strong> Regular users enter directly with no code. The meeting creator or Chairperson can send codes directly to a member by <strong>@username</strong>, and they appear right above under <strong>My Received Role Codes</strong> (3-minute expiry).
              </p>
            </div>

            {/* Step 1: 6-Digit Meeting Code Entry */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm space-y-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">1. Meeting Entry &amp; Access</h3>
                <p className="text-[11px] text-slate-500">
                  Enter a 6-digit meeting code or pick a live meeting below.
                </p>
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={7}
                value={codeDigits}
                onChange={(e) => setCodeDigits(e.target.value.replace(/[^\d-]/g, '').slice(0, 7))}
                placeholder="248-910"
                className="w-full text-center font-mono text-2xl font-black tracking-[0.28em] py-3 rounded-xl bg-slate-50 border-2 border-slate-200 focus:border-blue-500 outline-none"
              />

              {/* Select Role Cards */}
              <div className="space-y-2">
                <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                  2. Select Your Access Role
                </div>
                {([
                  {
                    role: 'secretary' as MeetingRole,
                    title: 'Secretary',
                    desc: 'Manage Agenda, Attendance, Discussion, Tools, Insert & Overall Report (Needs 6-digit Secretary Code)',
                    icon: 'fa-book-open',
                    tint: 'bg-sky-100 text-sky-700',
                    badge: 'Code Required',
                  },
                  {
                    role: 'chairperson' as MeetingRole,
                    title: 'Chairperson',
                    desc: 'Approve Proposals, Call Votes, Appoint Secretary & Control Meeting (Needs Code or Real Chair Number)',
                    icon: 'fa-gavel',
                    tint: 'bg-amber-100 text-amber-700',
                    badge: 'Code / Secret #',
                  },
                  {
                    role: 'participant' as MeetingRole,
                    title: 'Participant / User',
                    desc: 'Enter directly — listen, view agenda, raise hand, submit proposals & vote',
                    icon: 'fa-users',
                    tint: 'bg-emerald-100 text-emerald-700',
                    badge: 'No Code Needed',
                  },
                ]).map((c) => {
                  const active = selectedRole === c.role;
                  return (
                    <button
                      key={c.role}
                      type="button"
                      onClick={() => setSelectedRole(c.role)}
                      className={`w-full text-left rounded-2xl border-2 p-3 flex items-start gap-3 transition-all cursor-pointer ${
                        active ? 'border-blue-600 bg-blue-50/70 shadow-sm' : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${c.tint}`}>
                        <i className={`fa-solid ${c.icon} text-base`} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-slate-900">{c.title}</span>
                          <span className={`text-[9.5px] font-extrabold px-2 py-0.5 rounded-full ${c.role === 'participant' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                            {c.badge}
                          </span>
                        </div>
                        <p className="text-[10.5px] text-slate-600 leading-snug mt-0.5">{c.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedRole === 'secretary' && (
                <input
                  type="text"
                  inputMode="numeric"
                  value={roleCode}
                  onChange={(e) => setRoleCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                  placeholder="Enter 6-digit Secretary Access Code"
                  className="w-full rounded-xl border-2 border-sky-300 bg-sky-50 px-3 py-2.5 text-center font-mono text-sm font-black tracking-widest outline-none"
                />
              )}

              {selectedRole === 'chairperson' && (
                <div className="space-y-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={roleCode}
                    onChange={(e) => setRoleCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                    placeholder="Enter 6-digit Chairperson Code"
                    className="w-full rounded-xl border-2 border-amber-300 bg-amber-50 px-3 py-2.5 text-center font-mono text-sm font-black tracking-widest outline-none"
                  />
                  <input
                    type="password"
                    value={chairRealNumInput}
                    onChange={(e) => setChairRealNumInput(e.target.value)}
                    placeholder="OR enter your Real Chairperson Secret Number"
                    className="w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-semibold outline-none"
                  />
                </div>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleJoinMeeting()}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:opacity-95 text-white text-xs font-black shadow-md cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Entering…' : 'Enter Meeting Workspace'}
              </button>

              {/* Emergency Recovery Banner (Screen 4 link) */}
              <button
                type="button"
                onClick={() => setPage('recovery')}
                className="w-full text-left rounded-xl bg-amber-50 border border-amber-300 hover:bg-amber-100 p-3 space-y-0.5 cursor-pointer"
              >
                <div className="text-[11px] font-black text-amber-900">
                  <i className="fa-solid fa-triangle-exclamation mr-1.5" />
                  No Chairperson or Secretary Present?
                </div>
                <div className="text-[10.5px] text-amber-800">
                  Tap here to claim Chairperson, elect a temporary leader, step in as Secretary, or reclaim with Real Chairperson Number →
                </div>
              </button>
            </div>

            {/* Live Company Meetings List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-black text-slate-800">Live Meetings in {company.name}</span>
                <button
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                  className="text-[11px] font-extrabold text-blue-600 cursor-pointer"
                >
                  + Create Meeting
                </button>
              </div>
              {loading ? (
                <div className="rounded-2xl bg-white border border-slate-200 p-5 text-center text-xs text-slate-500">
                  Loading meetings…
                </div>
              ) : meetings.length === 0 ? (
                <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-6 text-center space-y-1.5">
                  <div className="text-xs font-black text-slate-800">No meetings yet</div>
                  <p className="text-[11px] text-slate-500">
                    Tap <strong>+ Create Meeting</strong> to start one and get your 6-digit codes.
                  </p>
                </div>
              ) : (
                meetings.map((m) => (
                  <div
                    key={m.id}
                    onClick={() => {
                      setSelectedMeetingId(m.id);
                      setCodeDigits(m.meetingCode);
                    }}
                    className={`rounded-2xl bg-white border-2 p-3.5 shadow-sm space-y-2 cursor-pointer transition-all ${
                      selectedMeetingId === m.id ? 'border-blue-500 bg-blue-50/40' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-slate-900 truncate">{m.title}</div>
                        <div className="text-[10.5px] text-slate-500">
                          ID <span className="font-mono font-bold text-slate-800">{formatCode(m.meetingCode)}</span> · {m.participantCount} attending
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedMeetingId(m.id);
                          setCodeDigits(m.meetingCode);
                          void handleJoinMeeting(m.id, m.myRole || 'participant');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-[10.5px] font-black cursor-pointer shrink-0"
                      >
                        Enter
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[9.5px] font-bold">
                      <span className={`px-2 py-0.5 rounded-full ${m.hasChairperson ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-700'}`}>
                        {m.hasChairperson ? (m.chairpersonIsTemporary ? 'Temp Chair' : 'Chair Active') : 'Chair Missing'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full ${m.hasSecretary ? 'bg-sky-100 text-sky-800' : 'bg-rose-100 text-rose-700'}`}>
                        {m.hasSecretary ? (m.secretaryIsTemporary ? 'Temp Secretary' : 'Secretary Active') : 'Secretary Missing'}
                      </span>
                      {m.pendingProposalCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-violet-100 text-violet-800">
                          {m.pendingProposalCount} Pending Proposals
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Explicit Interactive "Where Each Press Takes You" Guide */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2 shadow-sm">
              <div className="text-xs font-black text-slate-900">Where Every Button Takes You</div>
              <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                {([
                  ['No Chair / Sec?', 'Opens Emergency Recovery', 'recovery'],
                  ['Enter as User', 'Direct entry (no code)', 'agenda'],
                  ['Secretary Wheel → Agenda', 'Dedicated Agenda page', 'agenda'],
                  ['Secretary Wheel → Attendance', 'Dedicated Attendance page', 'attendance'],
                  ['Submit Proposal', 'Posts to Meeting & Posts', 'proposal'],
                  ['Chair Wheel → Decisions', 'Approve & Appoint Sec', 'decisions'],
                  ['Wheel → Overall', 'All sections (long-press sort)', 'overall'],
                  ['Wheel → Discussion', 'Notes, Draw, Audio & Cam', 'discussion'],
                ] as [string, string, MeetingPage][]).map(([btn, dest, target]) => (
                  <button
                    key={btn}
                    type="button"
                    onClick={() => {
                      if (target === 'recovery' || activeMeeting) setPage(target);
                      else notify('Tap Enter on a meeting above first!');
                    }}
                    className="text-left rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200 p-2 cursor-pointer"
                  >
                    <div className="font-black text-slate-900 truncate">{btn}</div>
                    <div className="text-[9.5px] text-slate-500 truncate">→ {dest}</div>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* ═══ SCREEN 4: ROLE EMERGENCY RECOVERY MODE ═══ */}
        {page === 'recovery' && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2 shadow-sm">
              <div className="text-sm font-black text-slate-900">Role Emergency Recovery Mode</div>
              <p className="text-[11px] text-slate-600">
                Meeting in progress without a Chairperson or Secretary? Any attendee can temporarily step in or start a 60-second election.
              </p>
            </div>

            {/* CRITICAL EXPLICIT REAL CHAIRPERSON RECLAIM NOTE */}
            <div className="rounded-2xl bg-gradient-to-br from-amber-50 to-orange-50 border-2 border-amber-400 p-4 space-y-2.5 shadow-sm">
              <div className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                <i className="fa-solid fa-crown text-amber-600" />
                <span>Important Rule: Real Chairperson Reclaim</span>
              </div>
              <p className="text-[11px] font-semibold text-amber-900 leading-relaxed">
                If you press <strong>Claim Chairperson Role</strong> temporarily and the <strong>real registered Chairperson</strong> joins later and enters their <strong>Chairperson Secret Number</strong>, you are <strong>automatically removed</strong> back to Participant and the real Chairperson immediately reclaims their space and Chairperson Widget Wheel.
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={reclaimNum}
                  onChange={(e) => setReclaimNum(e.target.value)}
                  placeholder="Real Chairperson Secret Number"
                  className="flex-1 min-w-0 rounded-xl bg-white border border-amber-300 px-3 py-2 text-xs font-semibold outline-none"
                />
                <button
                  type="button"
                  disabled={busy || !reclaimNum.trim()}
                  onClick={() => void handleRecoveryAction('reclaim_chairperson', { realChairpersonNumber: reclaimNum.trim() })}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-[11px] font-black cursor-pointer shrink-0"
                >
                  Reclaim Seat
                </button>
              </div>
            </div>

            {/* No Chairperson Card */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5 shadow-sm">
              <div className="text-xs font-black text-slate-900">NO CHAIRPERSON ASSIGNED?</div>
              <p className="text-[11px] text-slate-500">
                {activeMeeting?.chairpersonName
                  ? `Currently held by ${activeMeeting.chairpersonName}${activeMeeting.chairpersonIsTemporary ? ' (Temporary)' : ''}.`
                  : 'No Chairperson currently active in this meeting.'}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRecoveryAction('claim_chairperson')}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-xs font-black cursor-pointer"
              >
                <i className="fa-solid fa-gavel mr-1.5" />
                CLAIM CHAIRPERSON ROLE
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRecoveryAction('start_election', { targetRole: 'chairperson' })}
                className="w-full py-2.5 rounded-xl bg-white border-2 border-indigo-200 text-indigo-700 text-xs font-extrabold cursor-pointer"
              >
                <i className="fa-solid fa-check-to-slot mr-1.5" />
                NOMINATE / ELECT CHAIRPERSON (60s Vote)
              </button>
            </div>

            {/* No Secretary Card */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5 shadow-sm">
              <div className="text-xs font-black text-slate-900">NO SECRETARY ASSIGNED?</div>
              <p className="text-[11px] text-slate-500">
                {activeMeeting?.secretaryName
                  ? `Currently held by ${activeMeeting.secretaryName}${activeMeeting.secretaryIsTemporary ? ' (Temporary)' : ''}.`
                  : 'No Secretary currently recording or managing tools.'}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRecoveryAction('step_in_secretary')}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-sky-600 to-blue-600 text-white text-xs font-black cursor-pointer"
              >
                <i className="fa-solid fa-pen-to-square mr-1.5" />
                STEP IN AS SECRETARY
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRecoveryAction('start_election', { targetRole: 'secretary' })}
                className="w-full py-2.5 rounded-xl bg-white border-2 border-sky-200 text-sky-700 text-xs font-extrabold cursor-pointer"
              >
                <i className="fa-solid fa-hand mr-1.5" />
                APPOINT / ELECT SECRETARY (Vote)
              </button>
            </div>

            {/* Active 60s Election Banner */}
            {activeMeeting?.activeElection && activeMeeting.activeElection.status === 'active' && (
              <div className="rounded-2xl bg-emerald-50 border-2 border-emerald-400 p-4 space-y-2">
                <div className="text-xs font-black text-emerald-950">
                  Live Vote: Elect {activeMeeting.activeElection.candidateName} as {activeMeeting.activeElection.targetRole}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRecoveryAction('vote_election', { vote: 'yes' })}
                    className="flex-1 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer"
                  >
                    Vote YES
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRecoveryAction('vote_election', { vote: 'no' })}
                    className="flex-1 py-2 rounded-xl bg-rose-600 text-white text-xs font-black cursor-pointer"
                  >
                    Vote NO
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ═══ DEDICATED PAGE: AGENDA ONLY ═══ */}
        {page === 'agenda' && activeMeeting && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white border border-blue-200 p-3.5 flex items-center justify-between gap-2 shadow-sm">
              <div>
                <h3 className="text-sm font-black text-blue-900">Agenda</h3>
                <p className="text-[10.5px] text-slate-500">
                  Double-tap screen for your wheel to jump to Attendance, Discussion or Overall.
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    downloadTextFile(`${activeMeeting.title.replace(/\s+/g, '_')}_Agenda.txt`, buildSectionText(activeMeeting, 'agenda'));
                    notify('Agenda downloaded!');
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-blue-600 text-white text-[10.5px] font-black cursor-pointer"
                >
                  <i className="fa-solid fa-download mr-1" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onPostToCompany({
                      title: `Agenda: ${activeMeeting.title}`,
                      body: buildSectionText(activeMeeting, 'agenda'),
                      category: 'meeting',
                      attachmentLabel: `Meeting ${formatCode(activeMeeting.meetingCode)}`,
                    })
                  }
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-[10.5px] font-black cursor-pointer"
                >
                  Post
                </button>
              </div>
            </div>

            {canManage && (
              <div className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2 shadow-sm">
                <input
                  type="text"
                  value={agTitle}
                  onChange={(e) => setAgTitle(e.target.value)}
                  placeholder="Agenda item title…"
                  className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-bold outline-none"
                />
                <textarea
                  rows={2}
                  value={agNotes}
                  onChange={(e) => setAgNotes(e.target.value)}
                  placeholder="Notes or talking points…"
                  className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none resize-none"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={agDuration}
                    onChange={(e) => setAgDuration(e.target.value)}
                    className="w-20 rounded-xl bg-slate-50 border border-slate-200 px-2.5 py-2 text-xs font-bold"
                  />
                  <span className="text-[11px] font-bold text-slate-500">min</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (!agTitle.trim()) return;
                      void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/agenda`, {
                        method: 'POST',
                        body: editingAgId
                          ? { op: 'update', id: editingAgId, title: agTitle, notes: agNotes, durationMins: Number(agDuration) || 10 }
                          : { op: 'add', title: agTitle, notes: agNotes, durationMins: Number(agDuration) || 10 },
                      })
                        .then((r) => {
                          setActiveMeeting(r.meeting);
                          setAgTitle('');
                          setAgNotes('');
                          setEditingAgId(null);
                          notify(editingAgId ? 'Agenda item updated' : 'Agenda item added');
                        })
                        .catch((e) => setError(e.message));
                    }}
                    className="ml-auto px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-black cursor-pointer"
                  >
                    {editingAgId ? 'Save Edit' : 'Add Item'}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {activeMeeting.agenda.map((item, idx) => (
                <div key={item.id} className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-sm space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-black text-slate-900">
                        {idx + 1}. {item.title}{' '}
                        <span className="text-slate-400 font-semibold">· {item.durationMins}m</span>
                      </div>
                      {item.notes && <p className="text-[11px] text-slate-600 mt-0.5">{item.notes}</p>}
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAgId(item.id);
                            setAgTitle(item.title);
                            setAgNotes(item.notes);
                            setAgDuration(String(item.durationMins));
                          }}
                          className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 text-[10px] cursor-pointer"
                        >
                          <i className="fa-solid fa-pen" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/agenda`, {
                              method: 'POST',
                              body: { op: 'delete', id: item.id },
                            })
                              .then((r) => setActiveMeeting(r.meeting))
                              .catch((e) => setError(e.message))
                          }
                          className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 text-[10px] cursor-pointer"
                        >
                          <i className="fa-solid fa-trash" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ═══ DEDICATED PAGE: ATTENDANCE ONLY (NO AGENDA!) ═══ */}
        {page === 'attendance' && activeMeeting && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white border border-emerald-200 p-3.5 flex items-center justify-between gap-2 shadow-sm">
              <div>
                <h3 className="text-sm font-black text-emerald-900">Attendance</h3>
                <p className="text-[10.5px] text-slate-500">
                  {activeMeeting.attendance.filter((a) => a.status === 'present').length} Present ·{' '}
                  {activeMeeting.attendance.filter((a) => a.status === 'late').length} Late ·{' '}
                  {activeMeeting.attendance.filter((a) => a.status === 'absent').length} Absent
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    downloadTextFile(`${activeMeeting.title.replace(/\s+/g, '_')}_Attendance.txt`, buildSectionText(activeMeeting, 'attendance'));
                    notify('Attendance downloaded!');
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-600 text-white text-[10.5px] font-black cursor-pointer"
                >
                  <i className="fa-solid fa-download mr-1" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onPostToCompany({
                      title: `Attendance: ${activeMeeting.title}`,
                      body: buildSectionText(activeMeeting, 'attendance'),
                      category: 'meeting',
                      attachmentLabel: `Meeting ${formatCode(activeMeeting.meetingCode)}`,
                    })
                  }
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-[10.5px] font-black cursor-pointer"
                >
                  Post
                </button>
              </div>
            </div>

            {canManage && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={guestAttendee}
                  onChange={(e) => setGuestAttendee(e.target.value)}
                  placeholder="Add attendee name…"
                  className="flex-1 rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-semibold outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!guestAttendee.trim()) return;
                    void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/attendance`, {
                      method: 'POST',
                      body: { op: 'upsert', name: guestAttendee.trim(), status: 'present' },
                    })
                      .then((r) => {
                        setActiveMeeting(r.meeting);
                        setGuestAttendee('');
                      })
                      .catch((e) => setError(e.message));
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer"
                >
                  Add
                </button>
              </div>
            )}

            <div className="space-y-2">
              {activeMeeting.attendance.map((att) => (
                <div key={att.id} className="rounded-2xl bg-white border border-slate-200 p-3 flex items-center justify-between gap-2 shadow-sm">
                  <span className="text-xs font-extrabold text-slate-900 truncate">{att.name}</span>
                  {canManage ? (
                    <div className="flex gap-1 shrink-0">
                      {(['present', 'late', 'absent', 'excused'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() =>
                            void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/attendance`, {
                              method: 'POST',
                              body: { op: 'upsert', id: att.id, name: att.name, status: st },
                            })
                              .then((r) => setActiveMeeting(r.meeting))
                              .catch((e) => setError(e.message))
                          }
                          className={`px-2 py-1 rounded-lg text-[9.5px] font-black capitalize cursor-pointer ${
                            att.status === st
                              ? st === 'present'
                                ? 'bg-emerald-600 text-white'
                                : st === 'late'
                                ? 'bg-amber-500 text-white'
                                : st === 'absent'
                                ? 'bg-rose-600 text-white'
                                : 'bg-slate-700 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700">
                      {att.status}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ═══ DEDICATED PAGE: DISCUSSION + TOOLS SUB-PALETTE + INSERT SUB-PALETTE ═══ */}
        {page === 'discussion' && activeMeeting && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white border border-sky-200 p-3.5 flex items-center justify-between gap-2 shadow-sm">
              <div>
                <h3 className="text-sm font-black text-sky-900">Discussion &amp; Notes</h3>
                <p className="text-[10.5px] text-slate-500">Live discussion log, drawing highlights &amp; audio clips.</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    downloadTextFile(`${activeMeeting.title.replace(/\s+/g, '_')}_Discussion.txt`, buildSectionText(activeMeeting, 'discussion'));
                    notify('Discussion downloaded!');
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-sky-600 text-white text-[10.5px] font-black cursor-pointer"
                >
                  Download
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onPostToCompany({
                      title: `Discussion: ${activeMeeting.title}`,
                      body: buildSectionText(activeMeeting, 'discussion'),
                      category: 'meeting',
                      attachmentLabel: `Meeting ${formatCode(activeMeeting.meetingCode)}`,
                    })
                  }
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-[10.5px] font-black cursor-pointer"
                >
                  Post
                </button>
              </div>
            </div>

            {canManage && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => { setShowToolsPalette((v) => !v); setShowInsertPalette(false); }}
                  className={`flex-1 py-2 rounded-xl text-xs font-black border cursor-pointer ${showToolsPalette ? 'bg-rose-600 text-white border-rose-600' : 'bg-white border-slate-200 text-slate-800'}`}
                >
                  <i className="fa-solid fa-screwdriver-wrench mr-1.5" />
                  Tools Palette
                </button>
                <button
                  type="button"
                  onClick={() => { setShowInsertPalette((v) => !v); setShowToolsPalette(false); }}
                  className={`flex-1 py-2 rounded-xl text-xs font-black border cursor-pointer ${showInsertPalette ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white border-slate-200 text-slate-800'}`}
                >
                  <i className="fa-solid fa-arrow-up-from-bracket mr-1.5" />
                  Insert Palette
                </button>
              </div>
            )}

            {/* TOOLS SUB-PALETTE (Shapes & Lines + Tap-to-Delete!) */}
            {showToolsPalette && (
              <div className="rounded-2xl bg-white border-2 border-rose-200 p-3 space-y-2.5 shadow-md">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-900">Tools Sub-Palette · Tap any line to delete</span>
                  {selectedStrokeId && (
                    <button
                      type="button"
                      onClick={() => {
                        persistStrokes(strokes.filter((s) => s.id !== selectedStrokeId));
                        setSelectedStrokeId(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[10.5px] font-black cursor-pointer"
                    >
                      <i className="fa-solid fa-trash mr-1" /> Delete Line
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {([
                    ['line', 'Pen'],
                    ['arrow', 'Arrow'],
                    ['rect', 'Box'],
                    ['circle', 'Circle'],
                  ] as const).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setDrawKind(k)}
                      className={`px-3 py-1.5 rounded-lg text-[10.5px] font-black cursor-pointer ${drawKind === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
                    >
                      {lbl}
                    </button>
                  ))}
                  {['#e11d48', '#2563eb', '#059669', '#f59e0b', '#0f172a'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setDrawColor(c)}
                      className={`w-6 h-6 rounded-full border-2 cursor-pointer ${drawColor === c ? 'border-slate-900 scale-110' : 'border-white'}`}
                      style={{ background: c }}
                    />
                  ))}
                </div>
                <svg
                  viewBox="0 0 100 60"
                  className="w-full h-44 rounded-xl bg-amber-50/40 border border-dashed border-slate-300 touch-none cursor-crosshair"
                  onPointerDown={handlePadDown}
                  onPointerMove={handlePadMove}
                  onPointerUp={handlePadUp}
                >
                  {strokes.map((st) => {
                    const isSel = selectedStrokeId === st.id;
                    const p0 = st.points[0];
                    const p1 = st.points[st.points.length - 1];
                    if (st.kind === 'rect') {
                      return (
                        <rect
                          key={st.id}
                          data-stroke-id={st.id}
                          x={Math.min(p0.x, p1.x)}
                          y={Math.min(p0.y, p1.y)}
                          width={Math.abs(p1.x - p0.x)}
                          height={Math.abs(p1.y - p0.y)}
                          fill="transparent"
                          stroke={isSel ? '#0ea5e9' : st.color}
                          strokeWidth={isSel ? 1.8 : 1.1}
                          onClick={() => setSelectedStrokeId(st.id)}
                          className="cursor-pointer"
                        />
                      );
                    }
                    if (st.kind === 'circle') {
                      const cx = (p0.x + p1.x) / 2;
                      const cy = (p0.y + p1.y) / 2;
                      const r = Math.max(2, Math.hypot(p1.x - p0.x, p1.y - p0.y) / 2);
                      return (
                        <circle
                          key={st.id}
                          data-stroke-id={st.id}
                          cx={cx}
                          cy={cy}
                          r={r}
                          fill="transparent"
                          stroke={isSel ? '#0ea5e9' : st.color}
                          strokeWidth={isSel ? 1.8 : 1.1}
                          onClick={() => setSelectedStrokeId(st.id)}
                          className="cursor-pointer"
                        />
                      );
                    }
                    const pts = st.kind === 'arrow' ? `${p0.x},${p0.y} ${p1.x},${p1.y}` : st.points.map((p) => `${p.x},${p.y}`).join(' ');
                    return (
                      <g key={st.id}>
                        <polyline fill="none" stroke={isSel ? '#0ea5e9' : st.color} strokeWidth={isSel ? 1.8 : 1.1} strokeLinecap="round" strokeLinejoin="round" points={pts} />
                        <polyline
                          data-stroke-id={st.id}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={6}
                          points={pts}
                          onClick={() => setSelectedStrokeId(st.id)}
                          className="cursor-pointer"
                        />
                      </g>
                    );
                  })}
                  {livePts.length > 1 && (
                    <polyline fill="none" stroke={drawColor} strokeWidth={1.1} points={livePts.map((p) => `${p.x},${p.y}`).join(' ')} />
                  )}
                </svg>
              </div>
            )}

            {/* INSERT SUB-PALETTE (Matching Screenshot 5!) */}
            {showInsertPalette && (
              <div className="rounded-2xl bg-white border-2 border-indigo-200 p-3 space-y-2 shadow-md">
                <div className="text-xs font-black text-slate-900">Insert Sub-Palette</div>
                <label className="w-full py-2.5 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold flex items-center gap-2.5 cursor-pointer">
                  <i className="fa-regular fa-image text-indigo-600" />
                  <span>Pick photos from gallery</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      void compressGalleryImage(f).then((url) =>
                        authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/discussions`, {
                          method: 'POST',
                          body: { speaker: discSpeaker, text: `Photo: ${f.name}`, photoDataUrl: url, kind: 'photo' },
                        }).then((r) => setActiveMeeting(r.meeting))
                      );
                    }}
                  />
                </label>
                <label className="w-full py-2.5 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold flex items-center gap-2.5 cursor-pointer">
                  <i className="fa-solid fa-camera text-emerald-600" />
                  <span>Take immediate picture</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      void compressGalleryImage(f).then((url) =>
                        authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/discussions`, {
                          method: 'POST',
                          body: { speaker: discSpeaker, text: 'Camera snapshot', photoDataUrl: url, kind: 'photo' },
                        }).then((r) => setActiveMeeting(r.meeting))
                      );
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    isRecording
                      ? stopVoiceRecording()
                      : void startVoiceRecording((audioUrl) => {
                          void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/discussions`, {
                            method: 'POST',
                            body: { speaker: discSpeaker, text: 'Recorded live audio clip', audioDataUrl: audioUrl, kind: 'voice' },
                          }).then((r) => setActiveMeeting(r.meeting));
                        })
                  }
                  className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold flex items-center gap-2.5 cursor-pointer ${isRecording ? 'bg-rose-600 text-white' : 'bg-slate-50 border border-slate-200 text-slate-900'}`}
                >
                  <i className={`fa-solid ${isRecording ? 'fa-stop' : 'fa-microphone text-rose-600'}`} />
                  <span>{isRecording ? 'Stop Recording Audio Clip' : 'Record live audio clip'}</span>
                </button>
              </div>
            )}

            {/* Add Discussion Note */}
            <div className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2 shadow-sm">
              <input
                type="text"
                value={discSpeaker}
                onChange={(e) => setDiscSpeaker(e.target.value)}
                placeholder="Speaker name"
                className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs font-bold outline-none"
              />
              <textarea
                rows={2}
                value={discText}
                onChange={(e) => setDiscText(e.target.value)}
                placeholder="Record discussion note…"
                className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none resize-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!discText.trim()) return;
                  void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/discussions`, {
                    method: 'POST',
                    body: { speaker: discSpeaker || currentMember.fullName, text: discText.trim(), kind: 'note' },
                  })
                    .then((r) => {
                      setActiveMeeting(r.meeting);
                      setDiscText('');
                    })
                    .catch((e) => setError(e.message));
                }}
                className="w-full py-2 rounded-xl bg-sky-600 text-white text-xs font-black cursor-pointer"
              >
                Add Discussion Note
              </button>
            </div>

            <div className="space-y-2">
              {activeMeeting.discussions.map((d) => (
                <div key={d.id} className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-sky-800">{d.speaker}</span>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() =>
                          void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/discussions`, {
                            method: 'POST',
                            body: { op: 'delete', id: d.id },
                          }).then((r) => setActiveMeeting(r.meeting))
                        }
                        className="text-rose-500 text-xs cursor-pointer"
                      >
                        <i className="fa-solid fa-trash" />
                      </button>
                    )}
                  </div>
                  {d.text && <p className="text-xs text-slate-700 whitespace-pre-wrap">{d.text}</p>}
                  {d.photoDataUrl && <img src={d.photoDataUrl} alt={d.text} className="w-full max-h-56 object-cover rounded-xl" />}
                  {d.audioDataUrl && <audio controls src={d.audioDataUrl} className="w-full h-9" />}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ═══ SCREEN 2: PROPOSAL SUBMISSION — OPEN TO ANYONE ═══ */}
        {page === 'proposal' && activeMeeting && (
          <div className="rounded-2xl bg-white border border-amber-200 p-4 space-y-3 shadow-sm">
            <div>
              <h3 className="text-sm font-black text-slate-900">PROPOSAL SUBMISSION</h3>
              <p className="text-[11px] text-slate-500">Any participant can create &amp; post for voting &amp; approval.</p>
            </div>
            <input type="text" value={propTopic} onChange={(e) => setPropTopic(e.target.value)} placeholder="Topic (e.g. Community Awareness Proposal)" className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-bold outline-none" />
            <input type="text" value={propBy} onChange={(e) => setPropBy(e.target.value)} placeholder="Proposed By" className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none" />
            <textarea rows={3} value={propDetails} onChange={(e) => setPropDetails(e.target.value)} placeholder="Proposal Details…" className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none resize-none" />
            <textarea rows={2} value={propActions} onChange={(e) => setPropActions(e.target.value)} placeholder="Follow up / Key Actions…" className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none resize-none" />
            <div className="grid grid-cols-2 gap-2">
              <select value={propOwner} onChange={(e) => setPropOwner(e.target.value)} className="rounded-xl bg-slate-50 border border-slate-200 px-2.5 py-2 text-xs font-semibold outline-none">
                <option value={currentMember.fullName}>{currentMember.fullName}</option>
                {members.filter((m) => m.id !== currentMember.id).map((m) => (
                  <option key={m.id} value={m.fullName}>{m.fullName}</option>
                ))}
              </select>
              <input type="date" value={propDate} onChange={(e) => setPropDate(e.target.value)} className="rounded-xl bg-slate-50 border border-slate-200 px-2.5 py-2 text-xs outline-none" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer">
                <i className="fa-solid fa-paperclip text-rose-500" />
                <span className="truncate max-w-[100px]">{propFileName || 'Attach File'}</span>
                <input type="file" className="hidden" onChange={(e) => setPropFileName(e.target.files?.[0]?.name)} />
              </label>
              <button
                type="button"
                onClick={() =>
                  isRecording ? stopVoiceRecording() : void startVoiceRecording((url) => setPropAudioUrl(url))
                }
                className={`py-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer ${isRecording ? 'bg-rose-600 text-white' : 'bg-slate-50 border border-slate-200 text-slate-700'}`}
              >
                <i className={`fa-solid ${isRecording ? 'fa-stop' : 'fa-microphone text-sky-600'}`} />
                <span>{isRecording ? 'Stop Memo' : propAudioUrl ? 'Memo Ready ✓' : 'Voice Memo'}</span>
              </button>
            </div>
            <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700">
              <input type="checkbox" checked={propAlsoPost} onChange={(e) => setPropAlsoPost(e.target.checked)} />
              <span>Also publish to Company <strong>Posts</strong> so everyone in {company.name} sees it</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  localStorage.setItem(
                    `sage_proposal_draft_${currentMember.id}`,
                    JSON.stringify({ topic: propTopic, details: propDetails, keyActions: propActions, owner: propOwner, date: propDate })
                  );
                  notify('Draft saved privately!');
                }}
                className="py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-black cursor-pointer"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={busy || !propTopic.trim()}
                onClick={() => {
                  setBusy(true);
                  void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/proposals`, {
                    method: 'POST',
                    body: {
                      topic: propTopic.trim(),
                      proposedByName: propBy.trim() || currentMember.fullName,
                      details: propDetails.trim(),
                      keyActions: propActions.trim(),
                      responsiblePerson: propOwner,
                      targetDate: propDate,
                      attachmentName: propFileName,
                      audioMemoDataUrl: propAudioUrl,
                      alsoPostToCompany: propAlsoPost,
                    },
                  })
                    .then((r) => {
                      setActiveMeeting(r.meeting);
                      setPropTopic('');
                      setPropDetails('');
                      setPropActions('');
                      setPropFileName(undefined);
                      setPropAudioUrl(undefined);
                      localStorage.removeItem(`sage_proposal_draft_${currentMember.id}`);
                      setPage('decisions');
                      notify(propAlsoPost ? 'Posted for voting & shared to Company Posts!' : 'Posted for meeting voting!');
                    })
                    .catch((e) => setError(e.message))
                    .finally(() => setBusy(false));
                }}
                className="py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-[11px] font-black cursor-pointer disabled:opacity-40"
              >
                POST FOR APPROVAL
              </button>
            </div>
          </div>
        )}

        {/* ═══ SCREEN 3: CHAIRPERSON APPROVAL & SECRETARY APPOINTMENT ═══ */}
        {page === 'decisions' && activeMeeting && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white border border-violet-200 p-3.5 flex items-center justify-between gap-2 shadow-sm">
              <div>
                <h3 className="text-sm font-black text-violet-900">Proposals &amp; Approvals</h3>
                <p className="text-[10.5px] text-slate-500">Vote Agree/Disagree. Chairperson approves &amp; appoints Secretary.</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  downloadTextFile(`${activeMeeting.title.replace(/\s+/g, '_')}_Decisions.txt`, buildSectionText(activeMeeting, 'decisions'));
                  notify('Decisions downloaded!');
                }}
                className="px-2.5 py-1.5 rounded-xl bg-violet-600 text-white text-[10.5px] font-black cursor-pointer shrink-0"
              >
                Download
              </button>
            </div>

            {activeMeeting.proposals.length === 0 ? (
              <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-6 text-center space-y-2">
                <div className="text-xs font-black text-slate-700">No proposals submitted yet</div>
                <button
                  type="button"
                  onClick={() => setPage('proposal')}
                  className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-black cursor-pointer"
                >
                  + Submit a Proposal
                </button>
              </div>
            ) : (
              activeMeeting.proposals.map((p) => {
                const vals = Object.values(p.votes);
                const agree = vals.filter((v) => v === 'agree').length;
                const disagree = vals.filter((v) => v === 'disagree').length;
                const neutral = vals.filter((v) => v === 'neutral').length;
                const pct = vals.length > 0 ? Math.round((agree / vals.length) * 100) : 0;
                return (
                  <div key={p.id} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-black text-slate-900">{p.topic}</div>
                        <div className="text-[10.5px] text-slate-500">By {p.proposedByName} · Lead: {p.responsiblePerson}</div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase ${
                        p.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : p.status === 'declined' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                      }`}>
                        {p.status}
                      </span>
                    </div>
                    {p.details && <p className="text-xs text-slate-700">{p.details}</p>}
                    <div className="text-[11px] font-bold text-emerald-700">
                      Community Voting: {pct}% Agree ({agree} agree, {disagree} against, {neutral} neutral)
                    </div>
                    {/* Voting buttons for everyone */}
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['agree', 'neutral', 'disagree'] as const).map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() =>
                            void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/proposals/${p.id}/vote`, {
                              method: 'POST',
                              body: { vote: v },
                            }).then((r) => setActiveMeeting(r.meeting))
                          }
                          className={`py-1.5 rounded-xl text-[10.5px] font-black capitalize cursor-pointer border ${
                            p.votes[currentMember.id] === v
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                        >
                          {v}
                        </button>
                      ))}
                    </div>

                    {/* Chairperson Approve / Decline Controls */}
                    {isChair && p.status === 'pending' && (
                      <div className="pt-2 border-t border-slate-100 space-y-2">
                        <input
                          type="text"
                          value={chairComments[p.id] || ''}
                          onChange={(e) => setChairComments((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          placeholder="Optional Chairperson comment / revision note…"
                          className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs outline-none"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/proposals/${p.id}/decide`, {
                                method: 'POST',
                                body: { decision: 'declined', comment: chairComments[p.id] || '' },
                              }).then((r) => { setActiveMeeting(r.meeting); notify('Proposal declined for revision.'); })
                            }
                            className="py-2 rounded-xl bg-rose-50 border border-rose-300 text-rose-700 text-xs font-black cursor-pointer"
                          >
                            Decline / Revise
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/proposals/${p.id}/decide`, {
                                method: 'POST',
                                body: { decision: 'approved', comment: chairComments[p.id] || '' },
                              }).then((r) => { setActiveMeeting(r.meeting); notify('Proposal APPROVED!'); })
                            }
                            className="py-2 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer"
                          >
                            APPROVE PROPOSAL
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Appoint Secretary Card (Screenshot 3!) */}
            {isChair && (
              <div className="rounded-2xl bg-sky-50 border-2 border-sky-200 p-4 space-y-2.5">
                <div className="text-xs font-black text-sky-950">APPOINT SECRETARY FOR THIS MEETING</div>
                <select
                  value={appointSecId}
                  onChange={(e) => setAppointSecId(e.target.value)}
                  className="w-full rounded-xl bg-white border border-sky-300 px-3 py-2 text-xs font-bold"
                >
                  <option value="">Select Secretary…</option>
                  {activeMeeting.participants.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.role})</option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const candidate = activeMeeting.participants.find((p) => p.id !== currentMember.id) || activeMeeting.participants[0];
                      if (candidate) setAppointSecId(candidate.id);
                    }}
                    className="px-3 py-2 rounded-xl bg-white border border-sky-300 text-sky-800 text-[11px] font-black cursor-pointer"
                  >
                    Auto-nominate
                  </button>
                  <button
                    type="button"
                    disabled={!appointSecId}
                    onClick={() =>
                      void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/appoint-secretary`, {
                        method: 'POST',
                        body: { memberId: appointSecId },
                      })
                        .then((r) => { setActiveMeeting(r.meeting); notify('Secretary appointed!'); })
                        .catch((e) => setError(e.message))
                    }
                    className="flex-1 py-2 rounded-xl bg-sky-600 text-white text-[11px] font-black cursor-pointer disabled:opacity-40"
                  >
                    Confirm Secretary Appointment
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ═══ DEDICATED PAGE: ACTION PLAN ONLY ═══ */}
        {page === 'actions' && activeMeeting && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white border border-teal-200 p-3.5 flex items-center justify-between gap-2 shadow-sm">
              <h3 className="text-sm font-black text-teal-900">Action Plan</h3>
              <button
                type="button"
                onClick={() => downloadTextFile(`${activeMeeting.title.replace(/\s+/g, '_')}_ActionPlan.txt`, buildSectionText(activeMeeting, 'actions'))}
                className="px-2.5 py-1.5 rounded-xl bg-teal-600 text-white text-[10.5px] font-black cursor-pointer"
              >
                Download
              </button>
            </div>
            {canManage && (
              <div className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2 shadow-sm">
                <input type="text" value={actTitle} onChange={(e) => setActTitle(e.target.value)} placeholder="Action task…" className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-bold" />
                <div className="flex gap-2">
                  <input type="text" value={actOwner} onChange={(e) => setActOwner(e.target.value)} placeholder="Owner" className="flex-1 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs" />
                  <input type="date" value={actDue} onChange={(e) => setActDue(e.target.value)} className="rounded-xl bg-slate-50 border border-slate-200 px-2 py-2 text-xs" />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!actTitle.trim()) return;
                    void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/actions`, {
                      method: 'POST',
                      body: { op: 'add', title: actTitle.trim(), ownerName: actOwner.trim() || currentMember.fullName, dueDate: actDue },
                    }).then((r) => { setActiveMeeting(r.meeting); setActTitle(''); });
                  }}
                  className="w-full py-2 rounded-xl bg-teal-600 text-white text-xs font-black cursor-pointer"
                >
                  Add Action Item
                </button>
              </div>
            )}
            <div className="space-y-2">
              {activeMeeting.actions.map((a) => (
                <div key={a.id} className="rounded-2xl bg-white border border-slate-200 p-3 flex items-center gap-2.5 shadow-sm">
                  <input
                    type="checkbox"
                    checked={a.done}
                    disabled={!canManage}
                    onChange={() =>
                      void authFetch<{ meeting: MeetingRecord }>(`/api/meetings/${activeMeeting.id}/actions`, {
                        method: 'POST',
                        body: { op: 'toggle', id: a.id },
                      }).then((r) => setActiveMeeting(r.meeting))
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className={`text-xs font-bold ${a.done ? 'line-through text-slate-400' : 'text-slate-900'}`}>{a.title}</div>
                    <div className="text-[10px] text-slate-500">{a.ownerName}{a.dueDate ? ` · Due ${a.dueDate}` : ''}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ═══ OVERALL COMPILED REPORT (LONG-PRESS & DRAG TO REORDER!) ═══ */}
        {page === 'overall' && activeMeeting && (
          <div className="space-y-3" onPointerMove={handleLongPressMove} onPointerUp={handleLongPressEnd} onPointerCancel={handleLongPressEnd}>
            <div className="rounded-2xl bg-gradient-to-br from-slate-900 to-indigo-900 text-white p-4 space-y-2 shadow-lg">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black">Overall Meeting Report</h3>
                  <p className="text-[10.5px] text-sky-200">
                    {canManage
                      ? 'Long-press any section box and drag up/down (or use ↑/↓) to choose what comes first!'
                      : 'Complete organized summary of everything recorded in this meeting.'}
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    downloadTextFile(`${activeMeeting.title.replace(/\s+/g, '_')}_OVERALL.txt`, buildOverallText(activeMeeting));
                    notify('Overall Report downloaded!');
                  }}
                  className="flex-1 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-black cursor-pointer"
                >
                  <i className="fa-solid fa-download mr-1" />
                  Download Overall
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onPostToCompany({
                      title: `Overall Report: ${activeMeeting.title}`,
                      body: buildOverallText(activeMeeting).slice(0, 1950),
                      category: 'meeting',
                      attachmentLabel: `Meeting ${formatCode(activeMeeting.meetingCode)}`,
                    })
                  }
                  className="flex-1 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-black cursor-pointer"
                >
                  Post to Company
                </button>
              </div>
            </div>

            {activeMeeting.sectionOrder.map((key, idx) => {
              const meta = SECTION_META[key];
              const isDragging = draggingKey === key;
              const isTarget = dragOverKey === key && draggingKey && draggingKey !== key;
              return (
                <div
                  key={key}
                  data-section-key={key}
                  onPointerDown={() => handleLongPressStart(key)}
                  className={`rounded-2xl border-2 p-3.5 shadow-sm transition-all ${meta.bg} ${
                    isDragging ? 'scale-[1.03] shadow-2xl ring-4 ring-blue-500/40 opacity-95' : ''
                  } ${isTarget ? 'border-blue-600 ring-2 ring-blue-300' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className={`text-xs font-black flex items-center gap-2 ${meta.color}`}>
                      <span className="w-5 h-5 rounded-md bg-white text-slate-900 text-[10px] font-black flex items-center justify-center shadow-sm">
                        {idx + 1}
                      </span>
                      <i className={`fa-solid ${meta.icon}`} />
                      <span>{meta.title}</span>
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => void moveSection(idx, idx - 1)}
                          className="w-7 h-7 rounded-lg bg-white text-slate-700 disabled:opacity-30 text-[10px] cursor-pointer shadow-sm"
                          aria-label="Move up"
                        >
                          <i className="fa-solid fa-arrow-up" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeMeeting.sectionOrder.length - 1}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => void moveSection(idx, idx + 1)}
                          className="w-7 h-7 rounded-lg bg-white text-slate-700 disabled:opacity-30 text-[10px] cursor-pointer shadow-sm"
                          aria-label="Move down"
                        >
                          <i className="fa-solid fa-arrow-down" />
                        </button>
                      </div>
                    )}
                  </div>
                  <pre className="text-[11px] text-slate-800 whitespace-pre-wrap font-sans leading-relaxed bg-white/70 rounded-xl p-2.5">
                    {buildSectionText(activeMeeting, key).split('\n').slice(2).join('\n')}
                  </pre>
                </div>
              );
            })}
          </div>
        )}

        {/* ═══ PARTICIPANTS & CODE MANAGER ═══ */}
        {page === 'participants' && activeMeeting && (
          <div className="space-y-3">
            {(isChair || activeMeeting.creatorId === currentMember.id) && (
              <div className="rounded-2xl bg-slate-900 text-white p-4 space-y-2.5">
                <div className="text-xs font-black text-amber-300">Secretary &amp; Chairperson Code Manager</div>
                <p className="text-[11px] text-slate-300">
                  Send a fresh 6-digit access code (3-minute expiry) directly to any member by selecting them or typing their <strong>@username</strong>. They receive it immediately inside Meetings.
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSendCodeRole('secretary')}
                    className={`py-1.5 rounded-lg text-[10.5px] font-black cursor-pointer ${
                      sendCodeRole === 'secretary' ? 'bg-sky-500 text-slate-950' : 'bg-white/10 text-white'
                    }`}
                  >
                    Secretary Code
                  </button>
                  <button
                    type="button"
                    onClick={() => setSendCodeRole('chairperson')}
                    className={`py-1.5 rounded-lg text-[10.5px] font-black cursor-pointer ${
                      sendCodeRole === 'chairperson' ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-white'
                    }`}
                  >
                    Chairperson Code
                  </button>
                </div>
                <select
                  value={sendCodeMemberId}
                  onChange={(e) => setSendCodeMemberId(e.target.value)}
                  className="w-full rounded-xl bg-slate-800 border border-white/20 px-3 py-2 text-xs text-white outline-none"
                >
                  <option value="">Choose company member (optional)</option>
                  {members
                    .filter((m) => m.id !== currentMember.id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName}{m.username ? ` (@${m.username})` : ''}
                      </option>
                    ))}
                </select>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={sendCodeUsername}
                    onChange={(e) => setSendCodeUsername(e.target.value)}
                    placeholder="Or type @username"
                    className="flex-1 min-w-0 rounded-xl bg-slate-800 border border-white/20 px-3 py-2 text-xs text-white placeholder:text-slate-400 outline-none"
                  />
                  <button
                    type="button"
                    disabled={sendCodeBusy}
                    onClick={() => void handleSendRoleCode(activeMeeting.id)}
                    className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {sendCodeBusy ? 'Sending…' : 'Send Code'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRegenerateCodes()}
                  className="w-full py-2.5 rounded-xl bg-amber-400 text-slate-950 text-xs font-black cursor-pointer"
                >
                  Issue New 3-Min Codes
                </button>
              </div>
            )}
            <div className="space-y-2">
              {activeMeeting.participants.map((p) => (
                <div key={p.id} className="rounded-2xl bg-white border border-slate-200 p-3 flex items-center justify-between gap-2 shadow-sm">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-full text-white text-xs font-black flex items-center justify-center shrink-0" style={{ background: p.color }}>
                      {p.initials}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-black text-slate-900 truncate">{p.name}</div>
                      <div className="text-[10px] font-bold text-slate-500 capitalize">
                        {p.role === 'participant' ? 'User / Participant' : `${p.isTemporaryRole ? 'Temp ' : ''}${p.role}`}
                      </div>
                    </div>
                  </div>
                  {p.handRaised && (
                    <span className="px-2 py-1 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black">
                      Hand Raised
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
        {/* ═══ RAISED HANDS QUEUE (From Chair Wheel) ═══ */}
        {page === 'hands' && activeMeeting && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white border border-amber-200 p-3.5 flex items-center justify-between shadow-sm">
              <h3 className="text-sm font-black text-amber-900">Raised Hands Queue</h3>
              <button type="button" onClick={() => setPage('sheet')} className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-[10px] font-black cursor-pointer">
                Blank Sheet
              </button>
            </div>
            {activeMeeting.participants.filter((p) => p.handRaised).length === 0 ? (
              <div className="rounded-2xl bg-amber-50 border border-dashed border-amber-300 p-5 text-center text-xs text-amber-900">
                No participants have raised their hand right now.
              </div>
            ) : (
              activeMeeting.participants
                .filter((p) => p.handRaised)
                .map((p) => (
                  <div key={p.id} className="rounded-2xl bg-amber-50 border-2 border-amber-300 p-3.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-black text-slate-900">{p.name}</div>
                      <div className="text-[10.5px] font-bold text-amber-800">Hand raised — asking to speak</div>
                    </div>
                    <span className="px-2.5 py-1 rounded-xl bg-amber-400 text-slate-950 text-[10px] font-black">
                      Raised
                    </span>
                  </div>
                ))
            )}
          </div>
        )}

        {/* ═══ COMPLIMENTS & REACTIONS (From Any Personal Wheel) ═══ */}
        {page === 'compliments' && activeMeeting && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-gradient-to-br from-pink-500 to-rose-600 text-white p-3.5 space-y-2 shadow-md">
              <div className="flex items-center justify-between">
                <div className="text-xs font-black">Live Compliments &amp; Reactions</div>
                <button type="button" onClick={() => setPage('sheet')} className="px-2 py-1 rounded-lg bg-white/20 text-[10px] font-black cursor-pointer">
                  Sheet
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {['Bravo', 'Great Idea', 'Well Said', 'Support', 'Teamwork', 'Question'].map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => {
                      const entry = {
                        id: `cmp-${Date.now()}`,
                        from: currentMember.fullName,
                        badge: b,
                        message: `${b}! Great contribution.`,
                        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                      };
                      setCompliments((p) => [entry, ...p]);
                      notify(`Sent compliment: ${b}!`);
                    }}
                    className="py-2 rounded-xl bg-white/20 hover:bg-white/30 text-[10.5px] font-black cursor-pointer"
                  >
                    {b}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={compInput}
                  onChange={(e) => setCompInput(e.target.value)}
                  placeholder="Write a personal compliment..."
                  className="flex-1 rounded-xl bg-white text-slate-900 px-3 py-2 text-xs outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!compInput.trim()) return;
                    setCompliments((p) => [
                      {
                        id: `cmp-${Date.now()}`,
                        from: currentMember.fullName,
                        badge: 'Compliment',
                        message: compInput.trim(),
                        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                      },
                      ...p,
                    ]);
                    setCompInput('');
                    notify('Compliment sent!');
                  }}
                  className="px-3.5 rounded-xl bg-slate-950 text-white text-xs font-black cursor-pointer"
                >
                  Send
                </button>
              </div>
            </div>
            {compliments.map((c) => (
              <div key={c.id} className="rounded-2xl bg-white border border-pink-200 p-3 shadow-sm">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-pink-100 text-pink-800">{c.badge}</span>
                  <span className="text-[11px] font-black text-slate-900">{c.from}</span>
                  <span className="text-[10px] text-slate-400">· {c.time}</span>
                </div>
                <div className="text-xs text-slate-700 mt-1">{c.message}</div>
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* Private Notes Modal for Participants */}
      {showMyNotes && (
        <div className="fixed inset-0 z-[4300] bg-slate-950/60 flex items-center justify-center p-4" onClick={() => setShowMyNotes(false)}>
          <div className="w-full max-w-[380px] rounded-2xl bg-white p-4 space-y-2.5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center">
              <div className="text-sm font-black text-slate-900">My Private Meeting Notes</div>
              <button type="button" onClick={() => setShowMyNotes(false)} className="text-slate-500 font-black cursor-pointer">×</button>
            </div>
            <textarea
              rows={6}
              value={myPrivateNotes}
              onChange={(e) => {
                setMyPrivateNotes(e.target.value);
                try { localStorage.setItem(`sage_meeting_notes_${currentMember.id}`, e.target.value); } catch {}
              }}
              placeholder="Only you can see these notes…"
              className="w-full rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs outline-none resize-none"
            />
          </div>
        </div>
      )}

      {/* Quick Reaction Sheet */}
      {showReactions && (
        <div className="fixed inset-0 z-[4300] bg-slate-950/40 flex items-end justify-center p-4" onClick={() => setShowReactions(false)}>
          <div className="rounded-2xl bg-white p-3.5 flex gap-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            {['Agreed', 'Clap', 'Question', 'Important'].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setShowReactions(false);
                  notify(`Reaction sent: ${r}`);
                }}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-blue-100 text-xs font-black cursor-pointer"
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Personal Role-Isolated Widget Wheel (Double-Tap Screen!) */}
      <MeetingRoleWheel
        open={wheel.open}
        role={myRole}
        x={wheel.x}
        y={wheel.y}
        badges={
          activeMeeting
            ? {
                hands: activeMeeting.participants.filter((p) => p.handRaised).length,
                decisions: activeMeeting.proposals.filter((p) => p.status === 'pending').length,
              }
            : undefined
        }
        onSelect={handleWheelAction}
        onClose={() => setWheel((w) => ({ ...w, open: false }))}
      />
    </div>
  );
}
