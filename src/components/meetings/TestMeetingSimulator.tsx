import React, { useEffect, useRef, useState } from 'react';
import { MeetingRole, MeetingSectionKey, MemberProfile } from '../../types';
import { playUiChime } from '../../storage';
import { saveFileToSageConnect } from '../../services/deviceFolderStorage';
import BlankMeetingSheet from './BlankMeetingSheet';
import MeetingRoleWheel from './MeetingRoleWheel';

type SimRole = 'user' | 'chairperson' | 'secretary';
type SimPage =
  | 'sheet'
  | 'agenda'
  | 'attendance'
  | 'discussion'
  | 'proposal'
  | 'decisions'
  | 'hands'
  | 'vote'
  | 'actions'
  | 'compliments'
  | 'my_notes'
  | 'overall';

interface SimAgendaItem {
  id: string;
  title: string;
  notes: string;
  durationMins: number;
  done: boolean;
}

interface SimAttendee {
  id: string;
  name: string;
  role: string;
  present: boolean;
  handRaised: boolean;
  speakingApproved: boolean;
}

interface SimDiscussion {
  id: string;
  speaker: string;
  text: string;
  time: string;
}

interface SimProposal {
  id: string;
  topic: string;
  details: string;
  proposedBy: string;
  status: 'pending' | 'approved' | 'rejected';
  chairComment?: string;
  votes: { yes: number; no: number; myVote?: 'yes' | 'no' };
}

interface SimAction {
  id: string;
  title: string;
  owner: string;
  dueDate: string;
  done: boolean;
}

interface SimCompliment {
  id: string;
  fromName: string;
  fromRole: SimRole;
  badge: string;
  message: string;
  time: string;
}

interface SimState {
  meetingTitle: string;
  agendaLocked: boolean;
  agenda: SimAgendaItem[];
  attendees: SimAttendee[];
  discussions: SimDiscussion[];
  proposals: SimProposal[];
  actions: SimAction[];
  compliments: SimCompliment[];
  sectionOrder: MeetingSectionKey[];
  privateNotes: string;
  chairCode: string;
  secCode: string;
  codeIssuedAt: number;
}

const STORAGE_KEY = 'sage_test_meeting_v2';
const SHEET_PREFIX = 'sage_test_sheet_v2_';

const SECTION_META: Record<MeetingSectionKey, { title: string; icon: string; card: string; heading: string }> = {
  agenda: { title: 'Agenda', icon: 'fa-calendar-check', card: 'bg-blue-50 border-blue-200', heading: 'text-blue-800' },
  attendance: { title: 'Attendance', icon: 'fa-users', card: 'bg-emerald-50 border-emerald-200', heading: 'text-emerald-800' },
  discussion: { title: 'Discussion & Minutes', icon: 'fa-comments', card: 'bg-sky-50 border-sky-200', heading: 'text-sky-800' },
  proposals: { title: 'Approvals & Proposals', icon: 'fa-file-signature', card: 'bg-amber-50 border-amber-200', heading: 'text-amber-800' },
  decisions: { title: 'Decisions', icon: 'fa-gavel', card: 'bg-violet-50 border-violet-200', heading: 'text-violet-800' },
  actions: { title: 'Action Plan', icon: 'fa-list-check', card: 'bg-teal-50 border-teal-200', heading: 'text-teal-800' },
};

const QUICK_COMPLIMENTS = [
  { label: 'Bravo', icon: 'fa-hands-clapping', color: 'bg-amber-100 text-amber-800 border-amber-300' },
  { label: 'Great Idea', icon: 'fa-lightbulb', color: 'bg-yellow-100 text-yellow-800 border-yellow-300' },
  { label: 'Well Said', icon: 'fa-star', color: 'bg-sky-100 text-sky-800 border-sky-300' },
  { label: 'Support', icon: 'fa-heart', color: 'bg-rose-100 text-rose-800 border-rose-300' },
  { label: 'Teamwork', icon: 'fa-people-group', color: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  { label: 'Question', icon: 'fa-circle-question', color: 'bg-violet-100 text-violet-800 border-violet-300' },
];

function genSix(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function makeInitialState(memberName: string): SimState {
  return {
    meetingTitle: 'Test Meeting',
    agendaLocked: false,
    agenda: [
      {
        id: 'ag-1',
        title: 'Opening & Welcome',
        notes: 'Check attendance and confirm today’s meeting goals.',
        durationMins: 5,
        done: false,
      },
    ],
    attendees: [
      {
        id: 'me',
        name: memberName || 'You',
        role: 'User / Participant',
        present: true,
        handRaised: false,
        speakingApproved: false,
      },
    ],
    discussions: [],
    proposals: [],
    actions: [],
    compliments: [],
    sectionOrder: ['agenda', 'attendance', 'discussion', 'proposals', 'decisions', 'actions'],
    privateNotes: '',
    chairCode: genSix(),
    secCode: genSix(),
    codeIssuedAt: Date.now(),
  };
}

interface TestMeetingSimulatorProps {
  currentMember: MemberProfile;
  soundEnabled: boolean;
  onBack: () => void;
}

export default function TestMeetingSimulator({
  currentMember,
  soundEnabled,
  onBack,
}: TestMeetingSimulatorProps) {
  const [role, setRole] = useState<SimRole>('user');
  const [pageByRole, setPageByRole] = useState<Record<SimRole, SimPage>>({
    user: 'sheet',
    chairperson: 'sheet',
    secretary: 'sheet',
  });
  const [designOpenByRole, setDesignOpenByRole] = useState<Record<SimRole, boolean>>({
    user: false,
    chairperson: false,
    secretary: false,
  });
  const [wheel, setWheel] = useState<{ open: boolean; x: number; y: number }>({
    open: false,
    x: 200,
    y: 360,
  });
  const [toast, setToast] = useState<string | null>(null);
  const [seenComplimentsCount, setSeenComplimentsCount] = useState(0);

  const [state, setState] = useState<SimState>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SimState;
        if (parsed && Array.isArray(parsed.agenda)) {
          return {
            ...makeInitialState(currentMember.fullName),
            ...parsed,
            compliments: Array.isArray(parsed.compliments) ? parsed.compliments : [],
          };
        }
      }
    } catch {
      // ignore
    }
    return makeInitialState(currentMember.fullName);
  });

  // Form states for individual dedicated pages
  const [agTitle, setAgTitle] = useState('');
  const [agNotes, setAgNotes] = useState('');
  const [agDuration, setAgDuration] = useState('10');
  const [editingAgId, setEditingAgId] = useState<string | null>(null);
  const [guestName, setGuestName] = useState('');
  const [discSpeaker, setDiscSpeaker] = useState(currentMember.fullName || 'You');
  const [discText, setDiscText] = useState('');
  const [propTopic, setPropTopic] = useState('');
  const [propDetails, setPropDetails] = useState('');
  const [chairComments, setChairComments] = useState<Record<string, string>>({});
  const [actTitle, setActTitle] = useState('');
  const [actOwner, setActOwner] = useState(currentMember.fullName || 'You');
  const [actDue, setActDue] = useState('');
  const [compText, setCompText] = useState('');
  const [compBadge, setCompBadge] = useState('Bravo');

  // Overall long-press drag reordering
  const [draggingKey, setDraggingKey] = useState<MeetingSectionKey | null>(null);
  const [dragOverKey, setDragOverKey] = useState<MeetingSectionKey | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pageDoubleTapRef = useRef<number>(0);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore
    }
  }, [state]);

  const currentPage = pageByRole[role];
  const isDesignOpen = designOpenByRole[role];
  const wheelRole: MeetingRole = role === 'user' ? 'participant' : role;

  const setCurrentPage = (p: SimPage) => {
    setPageByRole((prev) => ({ ...prev, [role]: p }));
    if (p === 'compliments') {
      setSeenComplimentsCount(state.compliments.length);
    }
  };

  const setDesignOpen = (open: boolean) => {
    setDesignOpenByRole((prev) => ({ ...prev, [role]: open }));
  };

  const notify = (msg: string) => {
    setToast(msg);
    playUiChime(soundEnabled, 780);
    window.setTimeout(() => setToast((p) => (p === msg ? null : p)), 2800);
  };

  const me = state.attendees.find((a) => a.id === 'me') || state.attendees[0];
  const raisedHands = state.attendees.filter((a) => a.handRaised);
  const pendingProps = state.proposals.filter((p) => p.status === 'pending');
  const decidedProps = state.proposals.filter((p) => p.status !== 'pending');
  const unreadCompliments = Math.max(0, state.compliments.length - seenComplimentsCount);
  const chairAlertCount = raisedHands.length + pendingProps.length;

  const wheelBadges: Record<string, number> =
    role === 'chairperson'
      ? {
          hands: raisedHands.length,
          decisions: pendingProps.length,
          compliments: unreadCompliments,
        }
      : {
          compliments: unreadCompliments,
        };

  const openWheelAt = (x: number, y: number) => {
    playUiChime(soundEnabled, 740);
    setWheel({ open: true, x, y });
  };

  const handlePageDoubleTap = (e: React.PointerEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
    if (['input', 'textarea', 'button', 'select', 'label'].includes(tag)) return;
    const now = Date.now();
    if (now - pageDoubleTapRef.current < 320) {
      pageDoubleTapRef.current = 0;
      openWheelAt(e.clientX, e.clientY);
    } else {
      pageDoubleTapRef.current = now;
    }
  };

  const handleToggleMyHand = () => {
    if (!me) return;
    const raising = !me.handRaised;
    setState((prev) => ({
      ...prev,
      attendees: prev.attendees.map((a) =>
        a.id === me.id
          ? { ...a, handRaised: raising, speakingApproved: raising ? false : a.speakingApproved }
          : a
      ),
    }));
    notify(
      raising
        ? 'Hand raised! Tap Chairperson above & double-tap for your wheel to approve it.'
        : 'Hand lowered.'
    );
  };

  const handleWheelSelect = (actionId: string) => {
    if (actionId === 'sheet') {
      setCurrentPage('sheet');
      return;
    }
    if (actionId === 'design') {
      setCurrentPage('sheet');
      setDesignOpen(true);
      notify('Design Studio opened on your personal blank sheet.');
      return;
    }
    if (actionId === 'raise_hand') {
      handleToggleMyHand();
      return;
    }
    if (actionId === 'call_vote') {
      setCurrentPage('vote');
      return;
    }
    if (actionId === 'agenda') setCurrentPage('agenda');
    else if (actionId === 'attendance') setCurrentPage('attendance');
    else if (actionId === 'discussion') setCurrentPage('discussion');
    else if (actionId === 'proposal') setCurrentPage('proposal');
    else if (actionId === 'decisions') setCurrentPage('decisions');
    else if (actionId === 'hands') setCurrentPage('hands');
    else if (actionId === 'actions') setCurrentPage('actions');
    else if (actionId === 'compliments') setCurrentPage('compliments');
    else if (actionId === 'my_notes') setCurrentPage('my_notes');
    else if (actionId === 'overall') setCurrentPage('overall');
  };

  const handleSendCompliment = (badgeOverride?: string, msgOverride?: string) => {
    const badge = badgeOverride || compBadge;
    const message = (msgOverride ?? compText).trim() || `${badge}! Great contribution to the meeting.`;
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setState((prev) => ({
      ...prev,
      compliments: [
        {
          id: `cmp-${Date.now()}`,
          fromName: currentMember.fullName || 'You',
          fromRole: role,
          badge,
          message,
          time: now,
        },
        ...prev.compliments,
      ],
    }));
    setCompText('');
    setSeenComplimentsCount((c) => c + 1);
    notify(`Sent compliment: ${badge}!`);
  };

  const handleReset = () => {
    (['user', 'chairperson', 'secretary'] as SimRole[]).forEach((r) => {
      try {
        localStorage.removeItem(`${SHEET_PREFIX}${r}`);
      } catch {
        // ignore
      }
    });
    const fresh = makeInitialState(currentMember.fullName);
    setState(fresh);
    setPageByRole({ user: 'sheet', chairperson: 'sheet', secretary: 'sheet' });
    setDesignOpenByRole({ user: false, chairperson: false, secretary: false });
    setRole('user');
    setSeenComplimentsCount(0);
    notify('All 3 blank sheets & test meeting reset.');
  };

  const buildSectionText = (key: MeetingSectionKey): string => {
    if (key === 'agenda') {
      return state.agenda.length === 0
        ? 'No agenda items yet.'
        : state.agenda
            .map((a, i) => `${i + 1}. ${a.title} (${a.durationMins}m)${a.notes ? `\n   ${a.notes}` : ''}`)
            .join('\n');
    }
    if (key === 'attendance') {
      return state.attendees.map((a) => `- ${a.name} (${a.role}): ${a.present ? 'Present' : 'Absent'}`).join('\n');
    }
    if (key === 'discussion') {
      return state.discussions.length === 0
        ? 'No discussion notes recorded yet.'
        : state.discussions.map((d) => `[${d.time}] ${d.speaker}: ${d.text}`).join('\n');
    }
    if (key === 'proposals') {
      return state.proposals.length === 0
        ? 'No proposals submitted yet.'
        : state.proposals
            .map((p) => `- ${p.topic} (by ${p.proposedBy}) · Yes ${p.votes.yes} / No ${p.votes.no} · ${p.status.toUpperCase()}`)
            .join('\n');
    }
    if (key === 'decisions') {
      return decidedProps.length === 0
        ? 'No Chairperson decisions recorded yet.'
        : decidedProps
            .map((p) => `- ${p.topic}: ${p.status.toUpperCase()}${p.chairComment ? ` (${p.chairComment})` : ''}`)
            .join('\n');
    }
    return state.actions.length === 0
      ? 'No action items recorded yet.'
      : state.actions
          .map((a) => `- [${a.done ? 'x' : ' '}] ${a.title} · Owner: ${a.owner}${a.dueDate ? ` (Due ${a.dueDate})` : ''}`)
          .join('\n');
  };

  const buildOverallReport = () => {
    const header = `${state.meetingTitle} — OVERALL REPORT\nGenerated: ${new Date().toLocaleString()}\n${'='.repeat(40)}\n\n`;
    return (
      header +
      state.sectionOrder
        .map((key, idx) => `${idx + 1}. ${SECTION_META[key].title.toUpperCase()}\n${'-'.repeat(30)}\n${buildSectionText(key)}`)
        .join('\n\n')
    );
  };

  const downloadSection = async (filename: string, content: string) => {
    const res = await saveFileToSageConnect({
      subfolder: 'Documents',
      filename,
      content,
      mimeType: 'text/plain;charset=utf-8',
      fallbackDownload: true,
    });
    notify(res.message);
  };

  const moveSection = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= state.sectionOrder.length) return;
    setState((prev) => {
      const next = [...prev.sectionOrder];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...prev, sectionOrder: next };
    });
    notify('Report order updated.');
  };

  const handleLongPressStart = (key: MeetingSectionKey) => {
    if (role !== 'secretary' && role !== 'chairperson') return;
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setDraggingKey(key);
      setDragOverKey(key);
      playUiChime(soundEnabled, 820);
      notify(`Dragging ${SECTION_META[key].title} — drop on target box!`);
    }, 260);
  };

  const handleLongPressMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingKey) return;
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const card = el?.closest('[data-section-key]') as HTMLElement | null;
    const targetKey = card?.getAttribute('data-section-key') as MeetingSectionKey | null;
    if (targetKey && targetKey !== dragOverKey) setDragOverKey(targetKey);
  };

  const handleLongPressEnd = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (draggingKey && dragOverKey && draggingKey !== dragOverKey) {
      moveSection(state.sectionOrder.indexOf(draggingKey), state.sectionOrder.indexOf(dragOverKey));
    }
    setDraggingKey(null);
    setDragOverKey(null);
  };

  const canManage = role === 'secretary' || role === 'chairperson';
  const pageTitleMap: Record<SimPage, string> = {
    sheet: 'Blank Space Sheet',
    agenda: 'Agenda',
    attendance: 'Attendance',
    discussion: 'Discussion & Minutes',
    proposal: role === 'user' ? 'Submit Proposal' : 'Approvals & Proposals',
    decisions: role === 'chairperson' ? 'Chairperson Approvals' : 'Decisions',
    hands: 'Raised Hands Queue',
    vote: 'Live Voting',
    actions: 'Action Plan',
    compliments: 'Compliments & Reactions',
    my_notes: 'My Private Notes',
    overall: 'Overall Meeting Report',
  };

  return (
    <div className="h-full w-full flex flex-col bg-slate-100 text-slate-900 overflow-hidden">
      {/* Ultra-Clean Minimal Header */}
      <header className="px-2.5 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0 shadow-sm">
        <button
          type="button"
          onClick={() => {
            if (currentPage !== 'sheet') setCurrentPage('sheet');
            else onBack();
          }}
          className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer shrink-0"
          aria-label="Back"
        >
          <i className="fa-solid fa-arrow-left text-xs" />
        </button>

        {/* Compact 3-Role Switcher (User / Chair / Secretary) — each owns their own sheet + wheel */}
        <div className="flex-1 max-w-[260px] grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setRole('user')}
            className={`relative py-1 px-1 rounded-lg text-[10px] font-black cursor-pointer transition-all ${
              role === 'user' ? 'bg-emerald-600 text-white shadow' : 'text-slate-600'
            }`}
          >
            User
            {me?.speakingApproved && (
              <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-amber-400 border border-white" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setRole('chairperson')}
            className={`relative py-1 px-1 rounded-lg text-[10px] font-black cursor-pointer transition-all ${
              role === 'chairperson' ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-600'
            }`}
          >
            Chair
            {chairAlertCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-0.5 rounded-full bg-rose-600 text-white text-[8.5px] font-black flex items-center justify-center border border-white">
                {chairAlertCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setRole('secretary')}
            className={`relative py-1 px-1 rounded-lg text-[10px] font-black cursor-pointer transition-all ${
              role === 'secretary' ? 'bg-sky-600 text-white shadow' : 'text-slate-600'
            }`}
          >
            Secretary
          </button>
        </div>

        {/* Single Wheel Button (mirrors double-tap) + tiny Reset */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => openWheelAt(e.clientX - 40, e.clientY + 140)}
            className={`w-8 h-8 rounded-xl text-white flex items-center justify-center shadow cursor-pointer ${
              role === 'chairperson'
                ? 'bg-amber-500 text-slate-950'
                : role === 'secretary'
                ? 'bg-sky-600'
                : 'bg-emerald-600'
            }`}
            aria-label="Open My Widget Wheel"
            title="Open My Widget Wheel"
          >
            <i className="fa-solid fa-circle-dot text-xs" />
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
            aria-label="Reset test meeting"
            title="Reset test meeting"
          >
            <i className="fa-solid fa-rotate-right text-[11px]" />
          </button>
        </div>
      </header>

      {/* Subtle Toast Feedback */}
      {toast && (
        <div className="mx-3 mt-2 rounded-xl bg-slate-900 text-white px-3 py-2 text-[11px] font-bold shadow-md flex items-center justify-between gap-2 shrink-0 z-20">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} className="font-black cursor-pointer">×</button>
        </div>
      )}

      {/* ═══ DEFAULT VIEW FOR EVERY ROLE: FULL-SCREEN BLANK SPACE SHEET ═══ */}
      {currentPage === 'sheet' && (
        <BlankMeetingSheet
          storageKey={`${SHEET_PREFIX}${role}`}
          role={wheelRole}
          ownerName={currentMember.fullName || 'You'}
          designOpen={isDesignOpen}
          onCloseDesign={() => setDesignOpen(false)}
          onDoubleTap={(x, y) => openWheelAt(x, y)}
          speakingApprovedBanner={role === 'user' && Boolean(me?.speakingApproved)}
          onDismissSpeakingBanner={() => {
            setState((prev) => ({
              ...prev,
              attendees: prev.attendees.map((a) =>
                a.id === 'me' ? { ...a, speakingApproved: false, handRaised: false } : a
              ),
            }));
          }}
          activeNotice={
            role === 'chairperson' && chairAlertCount > 0
              ? `${raisedHands.length} hand(s) raised · ${pendingProps.length} proposal(s) waiting — Double-tap for Chair Wheel`
              : role === 'user' && me?.handRaised
              ? 'Your hand is raised — switch to Chair & open Chair Wheel to approve'
              : null
          }
        />
      )}

      {/* ═══ DEDICATED SEPARATE TAB PAGES (Opened strictly from Personal Widget Wheel!) ═══ */}
      {currentPage !== 'sheet' && (
        <div
          className="flex-1 min-h-0 flex flex-col bg-gradient-to-b from-slate-50 to-white overflow-hidden"
          onPointerDown={handlePageDoubleTap}
        >
          {/* Dedicated Page Subheader */}
          <div className="px-3.5 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <div className="text-xs font-black text-slate-900 truncate">{pageTitleMap[currentPage]}</div>
              <div className="text-[10px] font-bold text-slate-400">
                {role === 'chairperson' ? 'Chairperson' : role === 'secretary' ? 'Secretary' : 'User'} view · Double-tap empty space for wheel
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCurrentPage('sheet')}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-[10.5px] font-black cursor-pointer shrink-0 flex items-center gap-1"
            >
              <i className="fa-solid fa-file text-[10px]" />
              <span>Blank Sheet</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3 pb-10">
            {/* ── AGENDA (Separate Page) ── */}
            {currentPage === 'agenda' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-700">
                    Items ({state.agenda.length}) {state.agendaLocked ? '· Locked by Chair' : ''}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {role === 'chairperson' && (
                      <button
                        type="button"
                        onClick={() => setState((prev) => ({ ...prev, agendaLocked: !prev.agendaLocked }))}
                        className="px-2.5 py-1.5 rounded-xl bg-amber-500 text-slate-950 text-[10.5px] font-black cursor-pointer"
                      >
                        {state.agendaLocked ? 'Unlock' : 'Lock'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void downloadSection('Agenda.txt', buildSectionText('agenda'))}
                      className="px-2.5 py-1.5 rounded-xl bg-blue-600 text-white text-[10.5px] font-black cursor-pointer"
                    >
                      <i className="fa-solid fa-download mr-1" />
                      Download
                    </button>
                  </div>
                </div>

                {role === 'secretary' && (
                  <div className="rounded-2xl bg-white border border-sky-200 p-3.5 space-y-2 shadow-sm">
                    <input
                      type="text"
                      value={agTitle}
                      onChange={(e) => setAgTitle(e.target.value)}
                      placeholder="Type agenda item..."
                      className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-semibold outline-none"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={agNotes}
                        onChange={(e) => setAgNotes(e.target.value)}
                        placeholder="Details / note..."
                        className="flex-1 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none"
                      />
                      <input
                        type="number"
                        value={agDuration}
                        onChange={(e) => setAgDuration(e.target.value)}
                        className="w-16 rounded-xl bg-slate-50 border border-slate-200 px-2 py-2 text-xs text-center font-bold"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (!agTitle.trim()) return;
                        if (editingAgId) {
                          setState((prev) => ({
                            ...prev,
                            agenda: prev.agenda.map((a) =>
                              a.id === editingAgId
                                ? { ...a, title: agTitle.trim(), notes: agNotes.trim(), durationMins: Number(agDuration) || 10 }
                                : a
                            ),
                          }));
                          setEditingAgId(null);
                        } else {
                          setState((prev) => ({
                            ...prev,
                            agenda: [
                              ...prev.agenda,
                              { id: `ag-${Date.now()}`, title: agTitle.trim(), notes: agNotes.trim(), durationMins: Number(agDuration) || 10, done: false },
                            ],
                          }));
                        }
                        setAgTitle('');
                        setAgNotes('');
                        notify('Agenda saved.');
                      }}
                      className="w-full py-2 rounded-xl bg-sky-600 text-white text-xs font-black cursor-pointer"
                    >
                      {editingAgId ? 'Save Changes' : 'Add to Agenda'}
                    </button>
                  </div>
                )}

                {state.agenda.map((a, idx) => (
                  <div key={a.id} className="rounded-2xl bg-white border border-slate-200 p-3 flex items-start justify-between gap-2 shadow-sm">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-black text-slate-900">
                        {idx + 1}. {a.title} <span className="text-[10px] text-slate-500">({a.durationMins}m)</span>
                      </div>
                      {a.notes && <div className="text-[11px] text-slate-600 mt-0.5">{a.notes}</div>}
                    </div>
                    {role === 'secretary' && (
                      <div className="flex gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAgId(a.id);
                            setAgTitle(a.title);
                            setAgNotes(a.notes);
                            setAgDuration(String(a.durationMins));
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-100 text-[10px] font-bold cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setState((prev) => ({ ...prev, agenda: prev.agenda.filter((x) => x.id !== a.id) }))}
                          className="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 text-[10px] font-bold cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}

            {/* ── ATTENDANCE (Separate Page) ── */}
            {currentPage === 'attendance' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-700">
                    Present: {state.attendees.filter((a) => a.present).length} / {state.attendees.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => void downloadSection('Attendance.txt', buildSectionText('attendance'))}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-600 text-white text-[10.5px] font-black cursor-pointer"
                  >
                    <i className="fa-solid fa-download mr-1" />
                    Download
                  </button>
                </div>

                {role === 'secretary' && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="Add attendee name..."
                      className="flex-1 rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!guestName.trim()) return;
                        setState((prev) => ({
                          ...prev,
                          attendees: [
                            ...prev.attendees,
                            {
                              id: `g-${Date.now()}`,
                              name: guestName.trim(),
                              role: 'Participant',
                              present: true,
                              handRaised: false,
                              speakingApproved: false,
                            },
                          ],
                        }));
                        setGuestName('');
                      }}
                      className="px-4 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                )}

                {state.attendees.map((a) => (
                  <div key={a.id} className="rounded-2xl bg-white border border-slate-200 p-3 flex items-center justify-between gap-2 shadow-sm">
                    <div>
                      <div className="text-xs font-black text-slate-900">{a.name}</div>
                      <div className="text-[10px] text-slate-500">{a.role}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setState((prev) => ({
                          ...prev,
                          attendees: prev.attendees.map((x) =>
                            x.id === a.id ? { ...x, present: !x.present } : x
                          ),
                        }))
                      }
                      className={`px-3 py-1 rounded-xl text-[10.5px] font-black cursor-pointer ${
                        a.present ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {a.present ? 'Present' : 'Absent'}
                    </button>
                  </div>
                ))}
              </>
            )}

            {/* ── DISCUSSION & MINUTES (Separate Page) ── */}
            {currentPage === 'discussion' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-700">Minutes ({state.discussions.length})</span>
                  <button
                    type="button"
                    onClick={() => void downloadSection('Minutes.txt', buildSectionText('discussion'))}
                    className="px-2.5 py-1.5 rounded-xl bg-sky-600 text-white text-[10.5px] font-black cursor-pointer"
                  >
                    <i className="fa-solid fa-download mr-1" />
                    Download
                  </button>
                </div>

                <div className="rounded-2xl bg-white border border-sky-200 p-3.5 space-y-2 shadow-sm">
                  <input
                    type="text"
                    value={discSpeaker}
                    onChange={(e) => setDiscSpeaker(e.target.value)}
                    placeholder="Speaker name"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none"
                  />
                  <textarea
                    rows={3}
                    value={discText}
                    onChange={(e) => setDiscText(e.target.value)}
                    placeholder="Type discussion notes / minutes..."
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!discText.trim()) return;
                      const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                      setState((prev) => ({
                        ...prev,
                        discussions: [
                          { id: `d-${Date.now()}`, speaker: discSpeaker.trim() || 'You', text: discText.trim(), time: t },
                          ...prev.discussions,
                        ],
                      }));
                      setDiscText('');
                      notify('Discussion recorded.');
                    }}
                    className="w-full py-2 rounded-xl bg-sky-600 text-white text-xs font-black cursor-pointer"
                  >
                    Record Note
                  </button>
                </div>

                {state.discussions.map((d) => (
                  <div key={d.id} className="rounded-2xl bg-white border border-slate-200 p-3 flex items-start justify-between gap-2 shadow-sm">
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-black text-slate-900">
                        {d.speaker} <span className="text-[10px] text-slate-400">· {d.time}</span>
                      </div>
                      <div className="text-xs text-slate-700 mt-0.5">{d.text}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setState((prev) => ({ ...prev, discussions: prev.discussions.filter((x) => x.id !== d.id) }))}
                      className="text-rose-500 text-xs font-black cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </>
            )}

            {/* ── RAISED HANDS QUEUE (Chairperson Only) ── */}
            {currentPage === 'hands' && (
              <>
                {raisedHands.length === 0 ? (
                  <div className="rounded-2xl bg-amber-50 border border-dashed border-amber-300 p-6 text-center text-xs text-amber-900 space-y-1">
                    <i className="fa-solid fa-hand text-2xl text-amber-400 mb-1" />
                    <div className="font-black">No hands raised yet</div>
                    <div>Switch to <strong>User</strong> → double-tap → <strong>Raise Hand</strong>, then return here!</div>
                  </div>
                ) : (
                  raisedHands.map((a) => (
                    <div key={a.id} className="rounded-2xl bg-amber-50 border-2 border-amber-300 p-4 flex items-center justify-between gap-2 shadow-sm">
                      <div>
                        <div className="text-sm font-black text-slate-900">{a.name}</div>
                        <div className="text-[11px] font-bold text-amber-800">Asking to speak</div>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setState((prev) => ({
                              ...prev,
                              attendees: prev.attendees.map((x) =>
                                x.id === a.id ? { ...x, handRaised: false, speakingApproved: true } : x
                              ),
                            }));
                            notify(`Approved ${a.name} to speak! Switch to User tab to see it.`);
                          }}
                          className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setState((prev) => ({
                              ...prev,
                              attendees: prev.attendees.map((x) =>
                                x.id === a.id ? { ...x, handRaised: false, speakingApproved: false } : x
                              ),
                            }));
                            notify(`Lowered ${a.name}'s hand.`);
                          }}
                          className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-black cursor-pointer"
                        >
                          Lower
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {/* ── PROPOSAL / APPROVAL SUBMISSION (Separate Page) ── */}
            {currentPage === 'proposal' && (
              <>
                <div className="rounded-2xl bg-white border border-amber-200 p-3.5 space-y-2 shadow-sm">
                  <div className="text-xs font-black text-slate-900">New Proposal / Approval Request</div>
                  <input
                    type="text"
                    value={propTopic}
                    onChange={(e) => setPropTopic(e.target.value)}
                    placeholder="Topic (e.g. Approve event budget)"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-semibold outline-none"
                  />
                  <textarea
                    rows={3}
                    value={propDetails}
                    onChange={(e) => setPropDetails(e.target.value)}
                    placeholder="Details..."
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!propTopic.trim()) return;
                      setState((prev) => ({
                        ...prev,
                        proposals: [
                          {
                            id: `pr-${Date.now()}`,
                            topic: propTopic.trim(),
                            details: propDetails.trim(),
                            proposedBy: currentMember.fullName || 'You',
                            status: 'pending',
                            votes: { yes: 1, no: 0, myVote: 'yes' },
                          },
                          ...prev.proposals,
                        ],
                      }));
                      setPropTopic('');
                      setPropDetails('');
                      notify('Proposal sent to Chairperson! Check Chair wheel → Approvals.');
                    }}
                    className="w-full py-2.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-black cursor-pointer"
                  >
                    Submit for Approval
                  </button>
                </div>

                {state.proposals.map((p) => (
                  <div key={p.id} className="rounded-2xl bg-white border border-slate-200 p-3 space-y-1 shadow-sm">
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-xs font-black text-slate-900">{p.topic}</span>
                      <span className="text-[9.5px] font-black uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                        {p.status}
                      </span>
                    </div>
                    {p.details && <div className="text-[11px] text-slate-600">{p.details}</div>}
                    {p.chairComment && <div className="text-[10.5px] font-bold text-indigo-700">Chair: {p.chairComment}</div>}
                  </div>
                ))}
              </>
            )}

            {/* ── DECISIONS & CHAIRPERSON APPROVALS (Separate Page) ── */}
            {currentPage === 'decisions' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-700">
                    {role === 'chairperson' ? `Pending (${pendingProps.length})` : `Decided (${decidedProps.length})`}
                  </span>
                  <button
                    type="button"
                    onClick={() => void downloadSection('Decisions.txt', buildSectionText('decisions'))}
                    className="px-2.5 py-1.5 rounded-xl bg-violet-600 text-white text-[10.5px] font-black cursor-pointer"
                  >
                    <i className="fa-solid fa-download mr-1" />
                    Download
                  </button>
                </div>

                {state.proposals.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                    No proposals submitted yet.
                  </div>
                ) : (
                  state.proposals.map((p) => (
                    <div key={p.id} className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2 shadow-sm">
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <div className="text-xs font-black text-slate-900">{p.topic}</div>
                          {p.details && <div className="text-[11px] text-slate-600">{p.details}</div>}
                        </div>
                        <span
                          className={`text-[9.5px] font-black uppercase px-2 py-0.5 rounded-full shrink-0 ${
                            p.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-800'
                              : p.status === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {p.status}
                        </span>
                      </div>
                      {role === 'chairperson' && p.status === 'pending' && (
                        <>
                          <input
                            type="text"
                            value={chairComments[p.id] || ''}
                            onChange={(e) => setChairComments((prev) => ({ ...prev, [p.id]: e.target.value }))}
                            placeholder="Optional Chairperson note..."
                            className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 text-[11px] outline-none"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setState((prev) => ({
                                  ...prev,
                                  proposals: prev.proposals.map((x) =>
                                    x.id === p.id ? { ...x, status: 'approved', chairComment: chairComments[p.id] || undefined } : x
                                  ),
                                }));
                                notify('Proposal approved!');
                              }}
                              className="py-2 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setState((prev) => ({
                                  ...prev,
                                  proposals: prev.proposals.map((x) =>
                                    x.id === p.id ? { ...x, status: 'rejected', chairComment: chairComments[p.id] || undefined } : x
                                  ),
                                }));
                                notify('Proposal rejected.');
                              }}
                              className="py-2 rounded-xl bg-rose-600 text-white text-xs font-black cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))
                )}
              </>
            )}

            {/* ── LIVE VOTING (Separate Page) ── */}
            {currentPage === 'vote' && (
              <>
                {state.proposals.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                    No active votes yet. Submit a proposal from your wheel first!
                  </div>
                ) : (
                  state.proposals.map((p) => (
                    <div key={p.id} className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2 shadow-sm">
                      <div className="text-xs font-black text-slate-900">{p.topic}</div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              proposals: prev.proposals.map((x) => {
                                if (x.id !== p.id) return x;
                                let yes = x.votes.yes;
                                let no = x.votes.no;
                                if (x.votes.myVote === 'yes') yes = Math.max(0, yes - 1);
                                if (x.votes.myVote === 'no') no = Math.max(0, no - 1);
                                return { ...x, votes: { yes: yes + 1, no, myVote: 'yes' } };
                              }),
                            }))
                          }
                          className={`py-2 rounded-xl text-xs font-black cursor-pointer ${
                            p.votes.myVote === 'yes' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          Yes ({p.votes.yes})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              proposals: prev.proposals.map((x) => {
                                if (x.id !== p.id) return x;
                                let yes = x.votes.yes;
                                let no = x.votes.no;
                                if (x.votes.myVote === 'yes') yes = Math.max(0, yes - 1);
                                if (x.votes.myVote === 'no') no = Math.max(0, no - 1);
                                return { ...x, votes: { yes, no: no + 1, myVote: 'no' } };
                              }),
                            }))
                          }
                          className={`py-2 rounded-xl text-xs font-black cursor-pointer ${
                            p.votes.myVote === 'no' ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          No ({p.votes.no})
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {/* ── COMPLIMENTS & REACTIONS (Every Role Owns This!) ── */}
            {currentPage === 'compliments' && (
              <>
                <div className="rounded-2xl bg-gradient-to-br from-pink-500 to-rose-600 text-white p-3.5 space-y-2.5 shadow-md">
                  <div className="text-xs font-black">Send a Live Compliment</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {QUICK_COMPLIMENTS.map((c) => (
                      <button
                        key={c.label}
                        type="button"
                        onClick={() => {
                          setCompBadge(c.label);
                          handleSendCompliment(c.label);
                        }}
                        className="py-2 px-1 rounded-xl bg-white/20 hover:bg-white/30 text-[10px] font-black flex flex-col items-center gap-0.5 cursor-pointer"
                      >
                        <i className={`fa-solid ${c.icon} text-sm`} />
                        <span>{c.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={compText}
                      onChange={(e) => setCompText(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSendCompliment()}
                      placeholder="Write a personal compliment..."
                      className="flex-1 rounded-xl bg-white text-slate-900 px-3 py-2 text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleSendCompliment()}
                      className="px-3.5 rounded-xl bg-slate-950 text-white text-xs font-black cursor-pointer"
                    >
                      Send
                    </button>
                  </div>
                </div>

                {state.compliments.length === 0 ? (
                  <div className="text-center text-xs text-slate-400 py-6">
                    No compliments sent yet — tap any badge above!
                  </div>
                ) : (
                  state.compliments.map((c) => (
                    <div key={c.id} className="rounded-2xl bg-white border border-pink-200 p-3 flex items-start justify-between gap-2 shadow-sm">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-pink-100 text-pink-800">
                            {c.badge}
                          </span>
                          <span className="text-[11px] font-black text-slate-900">{c.fromName}</span>
                          <span className="text-[10px] text-slate-400 capitalize">({c.fromRole}) · {c.time}</span>
                        </div>
                        <div className="text-xs text-slate-700 mt-1">{c.message}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setState((prev) => ({ ...prev, compliments: prev.compliments.filter((x) => x.id !== c.id) }))}
                        className="text-slate-400 hover:text-rose-600 text-xs font-black cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  ))
                )}
              </>
            )}

            {/* ── ACTION PLAN (Separate Page) ── */}
            {currentPage === 'actions' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-700">Action Plan ({state.actions.length})</span>
                  <button
                    type="button"
                    onClick={() => void downloadSection('Action_Plan.txt', buildSectionText('actions'))}
                    className="px-2.5 py-1.5 rounded-xl bg-teal-600 text-white text-[10.5px] font-black cursor-pointer"
                  >
                    <i className="fa-solid fa-download mr-1" />
                    Download
                  </button>
                </div>

                {canManage && (
                  <div className="rounded-2xl bg-white border border-teal-200 p-3.5 space-y-2 shadow-sm">
                    <input
                      type="text"
                      value={actTitle}
                      onChange={(e) => setActTitle(e.target.value)}
                      placeholder="Task / follow-up action..."
                      className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={actOwner}
                        onChange={(e) => setActOwner(e.target.value)}
                        placeholder="Owner"
                        className="flex-1 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none"
                      />
                      <input
                        type="date"
                        value={actDue}
                        onChange={(e) => setActDue(e.target.value)}
                        className="rounded-xl bg-slate-50 border border-slate-200 px-2 py-2 text-xs outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (!actTitle.trim()) return;
                        setState((prev) => ({
                          ...prev,
                          actions: [
                            ...prev.actions,
                            { id: `act-${Date.now()}`, title: actTitle.trim(), owner: actOwner.trim() || 'You', dueDate: actDue, done: false },
                          ],
                        }));
                        setActTitle('');
                        notify('Action added.');
                      }}
                      className="w-full py-2 rounded-xl bg-teal-600 text-white text-xs font-black cursor-pointer"
                    >
                      Add Action
                    </button>
                  </div>
                )}

                {state.actions.map((a) => (
                  <div key={a.id} className="rounded-2xl bg-white border border-slate-200 p-3 flex items-center gap-2.5 shadow-sm">
                    <input
                      type="checkbox"
                      checked={a.done}
                      onChange={() =>
                        setState((prev) => ({
                          ...prev,
                          actions: prev.actions.map((x) => (x.id === a.id ? { ...x, done: !x.done } : x)),
                        }))
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className={`text-xs font-bold ${a.done ? 'line-through text-slate-400' : 'text-slate-900'}`}>{a.title}</div>
                      <div className="text-[10px] text-slate-500">{a.owner}{a.dueDate ? ` · Due ${a.dueDate}` : ''}</div>
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* ── MY PRIVATE NOTES (User Only) ── */}
            {currentPage === 'my_notes' && (
              <div className="rounded-2xl bg-white border border-sky-200 p-3.5 shadow-sm space-y-2 h-full flex flex-col">
                <div className="text-xs font-black text-sky-900">Only You Can See These Notes</div>
                <textarea
                  rows={12}
                  value={state.privateNotes}
                  onChange={(e) => setState((prev) => ({ ...prev, privateNotes: e.target.value }))}
                  placeholder="Write your private notes here..."
                  className="w-full flex-1 rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs outline-none resize-none"
                />
              </div>
            )}

            {/* ── OVERALL ORGANIZED REPORT (LONG-PRESS & DRAG TO REORDER!) ── */}
            {currentPage === 'overall' && (
              <div
                className="space-y-2.5"
                onPointerMove={handleLongPressMove}
                onPointerUp={handleLongPressEnd}
                onPointerCancel={handleLongPressEnd}
              >
                <div className="rounded-2xl bg-gradient-to-br from-slate-900 to-indigo-900 text-white p-3.5 flex items-center justify-between gap-2 shadow-md">
                  <div className="min-w-0">
                    <div className="text-xs font-black">Overall Meeting Report</div>
                    <div className="text-[10px] text-sky-200">
                      {canManage ? 'Long-press any box & drag up/down (or tap ↑/↓) to reorder!' : 'Everything collected & organized.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void downloadSection('Overall_Meeting_Report.txt', buildOverallReport())}
                    className="px-3 py-2 rounded-xl bg-amber-400 text-slate-950 text-[10.5px] font-black cursor-pointer shrink-0"
                  >
                    <i className="fa-solid fa-download mr-1" />
                    Download
                  </button>
                </div>

                {state.sectionOrder.map((key, idx) => {
                  const meta = SECTION_META[key];
                  const isDragging = draggingKey === key;
                  const isTarget = dragOverKey === key && draggingKey && draggingKey !== key;
                  return (
                    <div
                      key={key}
                      data-section-key={key}
                      onPointerDown={() => handleLongPressStart(key)}
                      className={`rounded-2xl border-2 p-3 shadow-sm transition-all ${meta.card} ${
                        isDragging ? 'scale-[1.03] shadow-2xl ring-4 ring-blue-500/40' : ''
                      } ${isTarget ? 'border-blue-600 ring-2 ring-blue-300' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className={`text-xs font-black flex items-center gap-2 ${meta.heading}`}>
                          <span className="w-5 h-5 rounded-md bg-white text-slate-900 text-[10px] font-black flex items-center justify-center shadow-sm">
                            {idx + 1}
                          </span>
                          <i className={`fa-solid ${meta.icon}`} />
                          <span>{meta.title}</span>
                        </div>
                        {canManage && (
                          <div className="flex gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={() => moveSection(idx, idx - 1)}
                              className="w-7 h-7 rounded-lg bg-white text-slate-700 disabled:opacity-30 text-[10px] cursor-pointer shadow-sm"
                              aria-label="Move up"
                            >
                              <i className="fa-solid fa-arrow-up" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === state.sectionOrder.length - 1}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={() => moveSection(idx, idx + 1)}
                              className="w-7 h-7 rounded-lg bg-white text-slate-700 disabled:opacity-30 text-[10px] cursor-pointer shadow-sm"
                              aria-label="Move down"
                            >
                              <i className="fa-solid fa-arrow-down" />
                            </button>
                          </div>
                        )}
                      </div>
                      <pre className="text-[11px] text-slate-800 whitespace-pre-wrap font-sans leading-relaxed bg-white/75 rounded-xl p-2">
                        {buildSectionText(key)}
                      </pre>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Personal Role-Specific Widget Wheel (Double-Tap Anywhere!) */}
      <MeetingRoleWheel
        open={wheel.open}
        role={wheelRole}
        x={wheel.x}
        y={wheel.y}
        badges={wheelBadges}
        onSelect={handleWheelSelect}
        onClose={() => setWheel((w) => ({ ...w, open: false }))}
      />
    </div>
  );
}
