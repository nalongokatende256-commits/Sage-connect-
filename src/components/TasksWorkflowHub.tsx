import React, { useEffect, useMemo, useState } from 'react';
import { CompanyInfo, MemberProfile, TaskItem } from '../types';
import { playUiChime } from '../storage';

type TaskWorkflowView = 'list' | 'form' | 'view';
type PriorityLevel = 'high' | 'medium' | 'low';
type RepeatMode = 'daily' | 'currently';
type ConfirmAction =
  | { type: 'delete_one'; task: TaskItem }
  | { type: 'delete_done' }
  | { type: 'delete_undone' }
  | { type: 'delete_all' }
  | null;

interface TaskMeta {
  time?: string; // 12-hour display e.g. "06:00"
  ampm?: 'AM' | 'PM';
  alarm?: boolean;
  repeatOn?: boolean;
  repeatMode?: RepeatMode;
}

interface TasksWorkflowHubProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  tasks: TaskItem[];
  soundEnabled: boolean;
  onBack: () => void;
  onAddTask: (task: TaskItem) => void;
  onUpdateTask: (task: TaskItem) => void;
  onDeleteTask: (id: string) => void;
  onBulkUpdateTasks: (updater: (prev: TaskItem[]) => TaskItem[]) => void;
}

const PRIORITY_ORDER: PriorityLevel[] = ['high', 'medium', 'low'];

function formatDisplayDate(raw?: string): string {
  if (!raw) return 'No date';
  const parts = raw.split('-');
  if (parts.length === 3) {
    const [y, m, d] = parts;
    return `${d}/${m}/${y}`;
  }
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw;
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${dt.getFullYear()}`;
}

function getInitials(name: string): string {
  const words = (name || 'U').trim().split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] || ''}${words[words.length - 1][0] || ''}`.toUpperCase();
}

function format12HourInput(value24: string): { time12: string; ampm: 'AM' | 'PM' } {
  const [hStr, mStr] = (value24 || '09:00').split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) {
    return { time12: '09:00', ampm: 'AM' };
  }
  const ampm: 'AM' | 'PM' = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return {
    time12: `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    ampm,
  };
}

function to24HourValue(time12: string, ampm: 'AM' | 'PM'): string {
  const [hStr, mStr] = (time12 || '09:00').split(':');
  let h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '09:00';
  if (ampm === 'PM' && h < 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  return `${String(Math.max(0, Math.min(23, h))).padStart(2, '0')}:${String(Math.max(0, Math.min(59, m))).padStart(2, '0')}`;
}

export default function TasksWorkflowHub({
  company,
  currentMember,
  members,
  tasks,
  soundEnabled,
  onBack,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  onBulkUpdateTasks,
}: TasksWorkflowHubProps) {
  const metaStorageKey = `sage_task_meta_${company.id}_${currentMember.id}`;

  const [metaMap, setMetaMap] = useState<Record<string, TaskMeta>>(() => {
    try {
      return JSON.parse(localStorage.getItem(metaStorageKey) || '{}');
    } catch {
      return {};
    }
  });

  const [view, setView] = useState<TaskWorkflowView>('list');
  const [activeTab, setActiveTab] = useState<'done' | 'undone'>('undone');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dateFilter, setDateFilter] = useState<string>('');
  const [jumpDateOpen, setJumpDateOpen] = useState(false);
  const [jumpDateDraft, setJumpDateDraft] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Create / Edit Form State
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formPriority, setFormPriority] = useState<PriorityLevel>('medium');
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formTime24, setFormTime24] = useState('09:00');
  const [formAmPm, setFormAmPm] = useState<'AM' | 'PM'>('AM');
  const [formAlarm, setFormAlarm] = useState(false);
  const [formRepeatOn, setFormRepeatOn] = useState(false);
  const [formRepeatMode, setFormRepeatMode] = useState<RepeatMode>('daily');
  const [formDone, setFormDone] = useState(false);
  const [formAssigneeId, setFormAssigneeId] = useState<string>(currentMember.id);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(metaStorageKey, JSON.stringify(metaMap));
    } catch {
      // ignore storage quota errors
    }
  }, [metaStorageKey, metaMap]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 2200);
  };

  const memberById = useMemo(() => {
    const map = new Map<string, MemberProfile>();
    for (const m of members) {
      map.set(m.id, m);
    }
    return map;
  }, [members]);

  const doneCount = useMemo(() => tasks.filter((t) => t.done).length, [tasks]);
  const undoneCount = useMemo(() => tasks.filter((t) => !t.done).length, [tasks]);

  const visibleTasks = useMemo(() => {
    return tasks
      .filter((t) => (activeTab === 'done' ? t.done : !t.done))
      .filter((t) => (!dateFilter ? true : t.due === dateFilter))
      .sort((a, b) => {
        const dateCmp = (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99');
        if (dateCmp !== 0) return dateCmp;
        const pRank: Record<PriorityLevel, number> = { high: 0, medium: 1, low: 2 };
        return (pRank[a.priority] ?? 1) - (pRank[b.priority] ?? 1);
      });
  }, [tasks, activeTab, dateFilter]);

  const selectedTask = useMemo(() => {
    if (selectedTaskId) {
      const exact = tasks.find((t) => t.id === selectedTaskId);
      if (exact) return exact;
    }
    return visibleTasks[0] || null;
  }, [selectedTaskId, tasks, visibleTasks]);

  const openCreateForm = () => {
    setMenuOpen(false);
    setEditingTaskId(null);
    setFormTitle('');
    setFormDescription('');
    setFormPriority('medium');
    setFormDate(dateFilter || new Date().toISOString().slice(0, 10));
    setFormTime24('09:00');
    setFormAmPm('AM');
    setFormAlarm(false);
    setFormRepeatOn(false);
    setFormRepeatMode('daily');
    setFormDone(activeTab === 'done');
    setFormAssigneeId(currentMember.id);
    setFormError(null);
    setView('form');
  };

  const openEditForm = (task: TaskItem) => {
    const meta = metaMap[task.id] || {};
    setMenuOpen(false);
    setEditingTaskId(task.id);
    setSelectedTaskId(task.id);
    setFormTitle(task.title || '');
    setFormDescription(task.description || '');
    setFormPriority(task.priority || 'medium');
    setFormDate(task.due || new Date().toISOString().slice(0, 10));
    const ampm: 'AM' | 'PM' = meta.ampm || 'AM';
    setFormAmPm(ampm);
    setFormTime24(to24HourValue(meta.time || '09:00', ampm));
    setFormAlarm(Boolean(meta.alarm));
    setFormRepeatOn(Boolean(meta.repeatOn));
    setFormRepeatMode(meta.repeatMode || 'daily');
    setFormDone(Boolean(task.done));
    setFormAssigneeId(task.assigneeUid || currentMember.id);
    setFormError(null);
    setView('form');
  };

  const openViewTask = (task: TaskItem) => {
    setMenuOpen(false);
    setSelectedTaskId(task.id);
    setView('view');
  };

  const handleTimeChange = (next24: string) => {
    setFormTime24(next24);
    const { ampm } = format12HourInput(next24);
    setFormAmPm(ampm);
  };

  const handleToggleAmPm = () => {
    const nextAmPm: 'AM' | 'PM' = formAmPm === 'AM' ? 'PM' : 'AM';
    setFormAmPm(nextAmPm);
    const { time12 } = format12HourInput(formTime24);
    setFormTime24(to24HourValue(time12, nextAmPm));
  };

  const stepPriority = (delta: -1 | 1) => {
    const idx = PRIORITY_ORDER.indexOf(formPriority);
    const nextIdx = (idx + delta + PRIORITY_ORDER.length) % PRIORITY_ORDER.length;
    setFormPriority(PRIORITY_ORDER[nextIdx]);
  };

  const handleSaveForm = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanTitle = formTitle.trim();
    if (!cleanTitle) {
      setFormError('Please enter a subject title.');
      return;
    }

    const assignee =
      memberById.get(formAssigneeId) ||
      members.find((m) => m.id === currentMember.id) ||
      currentMember;

    const { time12, ampm } = format12HourInput(formTime24);
    const id = editingTaskId || `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const nextTask: TaskItem = {
      id,
      title: cleanTitle,
      description: formDescription.trim() || undefined,
      priority: formPriority,
      done: formDone,
      column: formDone ? 'done' : 'todo',
      progress: formDone ? 100 : 0,
      due: formDate || new Date().toISOString().slice(0, 10),
      reminderMinutes: formAlarm ? 15 : undefined,
      assigneeUid: assignee.id,
      assigneeName: assignee.fullName,
    };

    setMetaMap((prev) => ({
      ...prev,
      [id]: {
        time: time12,
        ampm,
        alarm: formAlarm,
        repeatOn: formRepeatOn,
        repeatMode: formRepeatMode,
      },
    }));

    if (editingTaskId) {
      onUpdateTask(nextTask);
      showToast('Task updated');
    } else {
      onAddTask(nextTask);
      showToast('Task created');
    }

    playUiChime(soundEnabled, 720);
    setSelectedTaskId(id);
    setActiveTab(formDone ? 'done' : 'undone');
    setView('list');
  };

  const handleToggleDoneQuick = (task: TaskItem) => {
    const nextDone = !task.done;
    onUpdateTask({
      ...task,
      done: nextDone,
      column: nextDone ? 'done' : 'todo',
      progress: nextDone ? 100 : 0,
    });
    playUiChime(soundEnabled, nextDone ? 820 : 520);
    showToast(nextDone ? 'Moved to Done' : 'Moved to Undone');
  };

  const executeConfirmAction = () => {
    if (!confirmAction) return;
    if (confirmAction.type === 'delete_one') {
      const targetId = confirmAction.task.id;
      onDeleteTask(targetId);
      setMetaMap((prev) => {
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      if (selectedTaskId === targetId) setSelectedTaskId(null);
      if (view === 'view' || view === 'form') setView('list');
      showToast('Task deleted');
    } else if (confirmAction.type === 'delete_done') {
      const keepIds = new Set(tasks.filter((t) => !t.done).map((t) => t.id));
      onBulkUpdateTasks((prev) => prev.filter((t) => !t.done));
      setMetaMap((prev) => {
        const next: Record<string, TaskMeta> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (keepIds.has(k)) next[k] = v;
        }
        return next;
      });
      showToast('All done tasks deleted');
    } else if (confirmAction.type === 'delete_undone') {
      const keepIds = new Set(tasks.filter((t) => t.done).map((t) => t.id));
      onBulkUpdateTasks((prev) => prev.filter((t) => t.done));
      setMetaMap((prev) => {
        const next: Record<string, TaskMeta> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (keepIds.has(k)) next[k] = v;
        }
        return next;
      });
      showToast('All undone tasks deleted');
    } else if (confirmAction.type === 'delete_all') {
      onBulkUpdateTasks(() => []);
      setMetaMap({});
      setSelectedTaskId(null);
      showToast('All tasks deleted');
    }
    setConfirmAction(null);
  };

  const handleMenuSave = () => {
    setMenuOpen(false);
    try {
      localStorage.setItem(metaStorageKey, JSON.stringify(metaMap));
    } catch {
      // ignore
    }
    playUiChime(soundEnabled, 760);
    showToast('Tasks saved');
  };

  const priorityBadgeClass = (p: PriorityLevel) => {
    if (p === 'high') return 'text-rose-700 bg-rose-50 border-rose-200';
    if (p === 'low') return 'text-emerald-700 bg-emerald-50 border-emerald-200';
    return 'text-amber-800 bg-amber-50 border-amber-200';
  };

  const priorityLabel = (p: PriorityLevel) =>
    p === 'high' ? 'High' : p === 'low' ? 'Low' : 'Medium';

  return (
    <div className="relative flex flex-col h-full w-full bg-[#f6f8fc] overflow-hidden select-none">
      {/* Inline Toast */}
      {toast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[90] bg-slate-900/92 text-white text-xs font-bold px-3.5 py-2 rounded-full shadow-lg pointer-events-none whitespace-nowrap">
          {toast}
        </div>
      )}

      {/* VIEW 02: TASK HUB & CURRENT LIST */}
      {view === 'list' && (
        <>
          <header className="relative z-30 flex items-center justify-between gap-2 px-3.5 pt-3 pb-2.5 bg-white border-b border-slate-100 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={onBack}
                aria-label="Back to Home"
                className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 active:scale-95 transition-transform cursor-pointer shrink-0"
              >
                <i className="fa-solid fa-chevron-left text-base" />
              </button>
              <h2 className="text-[22px] font-extrabold tracking-tight text-slate-900 truncate">
                Tasks
              </h2>
            </div>

            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Task options"
                aria-expanded={menuOpen}
                className={`w-10 h-10 rounded-full bg-white flex items-center justify-center text-slate-800 border-[1.5px] cursor-pointer active:scale-95 transition-all ${
                  menuOpen
                    ? 'border-amber-400 ring-4 ring-amber-200/70'
                    : 'border-[#f3c677] ring-2 ring-[#fef3c7]/80 hover:border-amber-400'
                }`}
              >
                <i className="fa-solid fa-bars text-[15px]" />
              </button>

              {/* VIEW 03: OPTIONS DROPDOWN MENU (9 working items) */}
              {menuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div
                    role="menu"
                    className="absolute right-0 top-12 z-50 w-56 bg-white rounded-2xl border border-slate-100 shadow-[0_18px_48px_rgba(15,23,42,0.18)] py-2 overflow-hidden"
                  >
                    <div className="px-4 py-1.5 text-[14px] font-extrabold text-slate-900 border-b border-slate-100">
                      Options
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        if (selectedTask) {
                          openViewTask(selectedTask);
                        } else {
                          setMenuOpen(false);
                          showToast('No task selected yet');
                        }
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <i className="fa-regular fa-eye w-4 text-slate-600 text-center" />
                      <span>View</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={openCreateForm}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <i className="fa-solid fa-plus w-4 text-slate-600 text-center" />
                      <span>New</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        if (selectedTask) {
                          openEditForm(selectedTask);
                        } else {
                          setMenuOpen(false);
                          showToast('Select a task to edit');
                        }
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <i className="fa-solid fa-pen w-4 text-slate-600 text-center" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        if (selectedTask) {
                          setConfirmAction({ type: 'delete_one', task: selectedTask });
                        } else {
                          showToast('Select a task to delete');
                        }
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-[13.5px] font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer text-left"
                    >
                      <i className="fa-regular fa-trash-can w-4 text-rose-600 text-center" />
                      <span>Delete</span>
                    </button>

                    <div className="my-1 border-t border-slate-100" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        if (doneCount === 0) {
                          showToast('No done tasks to delete');
                        } else {
                          setConfirmAction({ type: 'delete_done' });
                        }
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2 pl-11 text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <span>Delete all done</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        if (undoneCount === 0) {
                          showToast('No undone tasks to delete');
                        } else {
                          setConfirmAction({ type: 'delete_undone' });
                        }
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2 pl-11 text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <span>Delete all undone</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        if (tasks.length === 0) {
                          showToast('No tasks to delete');
                        } else {
                          setConfirmAction({ type: 'delete_all' });
                        }
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2 pl-11 text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <span>Delete all</span>
                    </button>

                    <div className="my-1 border-t border-slate-100" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setJumpDateDraft(dateFilter || new Date().toISOString().slice(0, 10));
                        setJumpDateOpen(true);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <i className="fa-regular fa-calendar-days w-4 text-slate-600 text-center" />
                      <span>Jump to date</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleMenuSave}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <i className="fa-regular fa-floppy-disk w-4 text-slate-600 text-center" />
                      <span>Save</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </header>

          {/* Optional Active Date Filter Pill */}
          {dateFilter && (
            <div className="px-4 pt-2.5 shrink-0 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900">
                <i className="fa-regular fa-calendar text-amber-600" />
                <span>Showing date: {formatDisplayDate(dateFilter)}</span>
              </span>
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="text-xs font-bold text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded-full bg-white border border-slate-200 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}

          {/* Task Cards List */}
          <main className="flex-1 min-h-0 overflow-y-auto px-3.5 pt-3 pb-28 space-y-2.5">
            {visibleTasks.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-8 text-center mt-4 space-y-3">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-500 text-2xl">
                  <i className={`fa-solid ${activeTab === 'done' ? 'fa-circle-check' : 'fa-clipboard-list'}`} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-[15px] font-extrabold text-slate-900">
                    {dateFilter
                      ? 'No tasks on this date'
                      : activeTab === 'done'
                      ? 'No completed tasks yet'
                      : 'No undone tasks yet'}
                  </h3>
                  <p className="text-xs text-slate-500 max-w-[240px] mx-auto leading-relaxed">
                    {dateFilter
                      ? 'Clear the date filter or tap + to add a task for this day.'
                      : 'Tap the + button below to create a real task for yourself or your team.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-amber-400 to-orange-400 text-white text-xs font-extrabold shadow-md active:scale-95 transition-transform cursor-pointer"
                >
                  <i className="fa-solid fa-plus" />
                  <span>New Task</span>
                </button>
              </div>
            ) : (
              visibleTasks.map((task) => {
                const meta = metaMap[task.id] || {};
                const assignee = task.assigneeUid ? memberById.get(task.assigneeUid) : undefined;
                const assigneeName = assignee?.fullName || task.assigneeName || currentMember.fullName;
                const assigneeColor = assignee?.color || '#3b82f6';
                const selected = selectedTask?.id === task.id;
                const timeText = meta.time ? `${meta.time} ${meta.ampm || 'AM'}`.toLowerCase() : '';

                return (
                  <div
                    key={task.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedTaskId(task.id)}
                    onDoubleClick={() => openViewTask(task)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') openViewTask(task);
                    }}
                    className={`w-full bg-white rounded-2xl border px-3.5 py-3 shadow-[0_3px_12px_rgba(15,23,42,0.04)] flex items-center justify-between gap-3 cursor-pointer transition-all ${
                      selected
                        ? 'border-amber-300 ring-2 ring-amber-200/80 bg-[#fffdf7]'
                        : 'border-slate-100 hover:border-slate-200'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleDoneQuick(task);
                        }}
                        aria-label={task.done ? `Mark ${task.title} undone` : `Mark ${task.title} done`}
                        className={`mt-0.5 w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                          task.done
                            ? 'bg-emerald-500 border-emerald-500 text-white'
                            : 'border-slate-300 bg-white hover:border-amber-400 text-transparent'
                        }`}
                      >
                        <i className="fa-solid fa-check text-[10px]" />
                      </button>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div
                          className={`text-[15px] font-extrabold leading-snug truncate ${
                            task.done ? 'line-through text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {task.title}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-slate-500 tabular-nums">
                          <span>{formatDisplayDate(task.due)}</span>
                          {timeText && (
                            <>
                              <span aria-hidden="true">•</span>
                              <span>{timeText}</span>
                            </>
                          )}
                          {meta.alarm && (
                            <i className="fa-solid fa-bell text-amber-500 text-[10px] ml-0.5" title="Alarm on" />
                          )}
                          {meta.repeatOn && (
                            <i className="fa-solid fa-rotate text-sky-500 text-[10px] ml-0.5" title="Repeating" />
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${priorityBadgeClass(
                              task.priority
                            )}`}
                          >
                            Priority: {priorityLabel(task.priority)}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500">
                            Status: {task.done ? 'Done' : 'Undone'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div
                        title={assigneeName}
                        className="w-9 h-9 rounded-full text-white text-xs font-extrabold flex items-center justify-center border-2 border-white shadow-sm shrink-0"
                        style={{ backgroundColor: assigneeColor }}
                      >
                        {getInitials(assigneeName)}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openViewTask(task);
                        }}
                        aria-label={`Open ${task.title}`}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                      >
                        <i className="fa-solid fa-chevron-right text-xs" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </main>

          {/* Bottom-Right White Circular + FAB with warm amber ring */}
          <button
            type="button"
            onClick={openCreateForm}
            aria-label="Create new task"
            className="absolute right-4 bottom-[74px] z-30 w-14 h-14 rounded-full bg-white text-slate-800 border-2 border-[#f3c677] shadow-[0_10px_26px_rgba(245,158,11,0.28)] flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
          >
            <i className="fa-solid fa-plus text-xl text-slate-800" />
          </button>

          {/* Bottom 2-Tab Bar (Done | Undone) */}
          <nav
            aria-label="Tasks status tabs"
            className="relative z-30 grid grid-cols-2 bg-white border-t border-slate-200 min-h-[58px] shrink-0"
          >
            <button
              type="button"
              onClick={() => setActiveTab('done')}
              className={`relative flex items-center justify-center gap-2 text-[14.5px] font-extrabold cursor-pointer transition-colors ${
                activeTab === 'done'
                  ? 'text-slate-900 bg-white'
                  : 'text-slate-500 bg-slate-100/80 hover:text-slate-800'
              }`}
            >
              <span>Done</span>
              <span
                className={`text-[11px] font-extrabold px-2 py-0.5 rounded-full tabular-nums ${
                  activeTab === 'done'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {doneCount}
              </span>
              {activeTab === 'done' && (
                <span className="absolute bottom-0 inset-x-6 h-[3px] rounded-full bg-emerald-500" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('undone')}
              className={`relative flex items-center justify-center gap-2 text-[14.5px] font-extrabold cursor-pointer transition-colors border-l border-slate-200 ${
                activeTab === 'undone'
                  ? 'text-slate-900 bg-white'
                  : 'text-slate-500 bg-slate-100/80 hover:text-slate-800'
              }`}
            >
              <span>Undone</span>
              <span
                className={`text-[11px] font-extrabold px-2 py-0.5 rounded-full tabular-nums ${
                  activeTab === 'undone'
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {undoneCount}
              </span>
              {activeTab === 'undone' && (
                <span className="absolute bottom-0 inset-x-6 h-[3px] rounded-full bg-amber-400" />
              )}
            </button>
          </nav>
        </>
      )}

      {/* VIEW 04: CREATE / EDIT TASK FORM */}
      {view === 'form' && (
        <>
          <header className="relative z-30 flex items-center justify-between gap-2 px-3.5 pt-3 pb-2.5 bg-white border-b border-slate-100 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setView('list')}
                aria-label="Back to Tasks"
                className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 active:scale-95 transition-transform cursor-pointer shrink-0"
              >
                <i className="fa-solid fa-chevron-left text-base" />
              </button>
              <h2 className="text-[20px] font-extrabold tracking-tight text-slate-900 truncate">
                {editingTaskId ? 'Edit Task' : 'Task'}
              </h2>
            </div>

            <button
              type="button"
              onClick={() => handleSaveForm()}
              className="px-4 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-amber-300 hover:bg-amber-50 text-slate-900 text-[13px] font-extrabold tracking-wide shadow-sm cursor-pointer active:scale-95 transition-all shrink-0"
            >
              SAVE
            </button>
          </header>

          <form
            onSubmit={handleSaveForm}
            className="flex-1 min-h-0 overflow-y-auto px-4 pt-4 pb-8 space-y-4 bg-white"
          >
            {formError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                {formError}
              </div>
            )}

            {/* Subject Title */}
            <div className="space-y-1.5">
              <label htmlFor="task-subject-title" className="block text-[13px] font-extrabold text-slate-900">
                Subject Title
              </label>
              <input
                id="task-subject-title"
                type="text"
                value={formTitle}
                onChange={(e) => {
                  setFormTitle(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="Enter task title"
                className="w-full rounded-xl border border-slate-200 bg-[#fbfcfe] px-3.5 py-2.5 text-[14px] text-slate-900 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100 select-text"
              />
            </div>

            {/* Subject Description */}
            <div className="space-y-1.5">
              <label htmlFor="task-subject-body" className="block text-[13px] font-extrabold text-slate-900">
                Subject
              </label>
              <textarea
                id="task-subject-body"
                rows={3}
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Add notes, details, or instructions"
                className="w-full rounded-xl border border-slate-200 bg-[#fbfcfe] px-3.5 py-2.5 text-[14px] text-slate-900 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100 resize-none select-text"
              />
            </div>

            {/* Priority Stepper matching reference */}
            <div className="space-y-1.5">
              <span className="block text-[13px] font-extrabold text-slate-900">Priority</span>
              <div className="flex items-center justify-between gap-1 rounded-2xl border border-slate-200 bg-[#fbfcfe] px-2 py-2">
                <button
                  type="button"
                  onClick={() => stepPriority(-1)}
                  aria-label="Previous priority"
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  <i className="fa-solid fa-chevron-left text-xs" />
                </button>

                <div className="flex-1 min-w-0 grid grid-cols-3 gap-1">
                  {PRIORITY_ORDER.map((lvl) => {
                    const active = formPriority === lvl;
                    const dotColor =
                      lvl === 'high' ? 'bg-rose-400' : lvl === 'low' ? 'bg-emerald-400' : 'bg-amber-400';
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setFormPriority(lvl)}
                        className={`flex items-center justify-center gap-1.5 py-2 px-1 rounded-xl text-[12.5px] font-bold transition-all cursor-pointer truncate ${
                          active
                            ? 'bg-amber-100 text-amber-950 border border-amber-300 shadow-[0_0_0_3px_rgba(251,191,36,0.28)] font-extrabold'
                            : 'text-slate-500 border border-transparent hover:bg-slate-100'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                        <span className="truncate">{priorityLabel(lvl)}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => stepPriority(1)}
                  aria-label="Next priority"
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  <i className="fa-solid fa-chevron-right text-xs" />
                </button>
              </div>
            </div>

            {/* Date */}
            <div className="space-y-1.5">
              <label htmlFor="task-date-input" className="block text-[13px] font-extrabold text-slate-900">
                Date
              </label>
              <input
                id="task-date-input"
                type="date"
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#fbfcfe] px-3.5 py-2.5 text-[14px] text-slate-900 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
              />
            </div>

            {/* Time + Am/Pm toggle */}
            <div className="space-y-1.5">
              <label htmlFor="task-time-input" className="block text-[13px] font-extrabold text-slate-900">
                Time
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="task-time-input"
                  type="time"
                  value={formTime24}
                  onChange={(e) => handleTimeChange(e.target.value)}
                  className="flex-1 min-w-0 rounded-xl border border-slate-200 bg-[#fbfcfe] px-3.5 py-2.5 text-[14px] text-slate-900 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
                />
                <button
                  type="button"
                  onClick={handleToggleAmPm}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-amber-50 hover:border-amber-300 text-[13.5px] font-extrabold text-slate-800 shrink-0 cursor-pointer"
                >
                  {formAmPm === 'PM' ? 'Pm' : 'Am'}
                </button>
              </div>
            </div>

            {/* Alarm & Repeat (wraps cleanly on narrow phones) */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="space-y-1.5 min-w-0">
                <span className="block text-[13px] font-extrabold text-slate-900">Alarm</span>
                <button
                  type="button"
                  onClick={() => setFormAlarm((a) => !a)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-[13px] font-bold cursor-pointer transition-colors ${
                    formAlarm
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-[#fbfcfe] border-slate-200 text-slate-600'
                  }`}
                >
                  <i className="fa-solid fa-angles-left text-[10px] opacity-60" />
                  <span>{formAlarm ? 'on' : 'off'}</span>
                  <i className="fa-solid fa-angles-right text-[10px] opacity-60" />
                </button>
              </div>

              <div className="space-y-1.5 min-w-0">
                <span className="block text-[13px] font-extrabold text-slate-900">Repeat</span>
                <button
                  type="button"
                  onClick={() => setFormRepeatOn((r) => !r)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-[13px] font-bold cursor-pointer transition-colors ${
                    formRepeatOn
                      ? 'bg-sky-50 border-sky-300 text-sky-900'
                      : 'bg-[#fbfcfe] border-slate-200 text-slate-600'
                  }`}
                >
                  <i className="fa-solid fa-angles-left text-[10px] opacity-60" />
                  <span>{formRepeatOn ? 'On' : 'Off'}</span>
                  <i className="fa-solid fa-angles-right text-[10px] opacity-60" />
                </button>
              </div>
            </div>

            {/* Repeat Mode Radios */}
            <div className="flex flex-wrap items-center gap-4 px-1">
              <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-slate-800 cursor-pointer">
                <input
                  type="radio"
                  name="task-repeat-mode"
                  checked={formRepeatMode === 'daily'}
                  onChange={() => {
                    setFormRepeatMode('daily');
                    setFormRepeatOn(true);
                  }}
                  className="accent-sky-600 w-4 h-4"
                />
                <span>All daily</span>
              </label>
              <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-slate-800 cursor-pointer">
                <input
                  type="radio"
                  name="task-repeat-mode"
                  checked={formRepeatMode === 'currently'}
                  onChange={() => setFormRepeatMode('currently')}
                  className="accent-sky-600 w-4 h-4"
                />
                <span>Currently</span>
              </label>
            </div>

            {/* Status Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3">
                <span className="text-[13px] font-extrabold text-slate-900">Status</span>
                <button
                  type="button"
                  onClick={() => setFormDone((d) => !d)}
                  className={`inline-flex items-center gap-3 px-3.5 py-2 rounded-xl border text-[13px] font-bold cursor-pointer transition-colors ${
                    formDone
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-[#fbfcfe] border-slate-200 text-slate-700'
                  }`}
                >
                  <i className="fa-solid fa-angles-left text-[10px] opacity-60" />
                  <span>{formDone ? 'Done' : 'Undone'}</span>
                  <i className="fa-solid fa-angles-right text-[10px] opacity-60" />
                </button>
              </div>

              <span
                className={`text-[11.5px] font-bold px-3 py-1 rounded-full ${
                  formDone
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {formDone ? 'Done' : 'Undone'}
              </span>
            </div>

            {/* Assignee Selector (Real Workspace Members) */}
            <div className="space-y-1.5">
              <label htmlFor="task-assignee-select" className="block text-[13px] font-extrabold text-slate-900">
                Assignee
              </label>
              <select
                id="task-assignee-select"
                value={formAssigneeId}
                onChange={(e) => setFormAssigneeId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#fbfcfe] px-3.5 py-2.5 text-[14px] text-slate-900 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
              >
                {members.length === 0 ? (
                  <option value={currentMember.id}>{currentMember.fullName}</option>
                ) : (
                  members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName} {m.id === currentMember.id ? '(You)' : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Bottom Actions */}
            <div className="pt-2 space-y-2">
              <button
                type="submit"
                className="w-full py-3 rounded-2xl bg-gradient-to-r from-amber-400 to-orange-400 text-white text-[14px] font-extrabold shadow-md active:scale-[0.99] transition-transform cursor-pointer"
              >
                {editingTaskId ? 'Save Changes' : 'Save Task'}
              </button>

              {editingTaskId && (
                <button
                  type="button"
                  onClick={() => {
                    const target = tasks.find((t) => t.id === editingTaskId);
                    if (target) setConfirmAction({ type: 'delete_one', task: target });
                  }}
                  className="w-full py-2.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 text-[13px] font-bold cursor-pointer"
                >
                  Delete Task
                </button>
              )}
            </div>
          </form>
        </>
      )}

      {/* VIEW DETAIL SCREEN */}
      {view === 'view' && selectedTask && (() => {
        const meta = metaMap[selectedTask.id] || {};
        const assignee = selectedTask.assigneeUid ? memberById.get(selectedTask.assigneeUid) : undefined;
        const assigneeName = assignee?.fullName || selectedTask.assigneeName || currentMember.fullName;
        const assigneeColor = assignee?.color || '#3b82f6';
        return (
          <>
            <header className="relative z-30 flex items-center justify-between gap-2 px-3.5 pt-3 pb-2.5 bg-white border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setView('list')}
                  aria-label="Back to Tasks"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 active:scale-95 transition-transform cursor-pointer shrink-0"
                >
                  <i className="fa-solid fa-chevron-left text-base" />
                </button>
                <h2 className="text-[19px] font-extrabold tracking-tight text-slate-900 truncate">
                  Task Details
                </h2>
              </div>

              <button
                type="button"
                onClick={() => openEditForm(selectedTask)}
                className="px-4 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-amber-300 hover:bg-amber-50 text-slate-900 text-[13px] font-extrabold cursor-pointer shrink-0"
              >
                Edit
              </button>
            </header>

            <main className="flex-1 min-h-0 overflow-y-auto px-4 pt-4 pb-8 space-y-4">
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-xs font-extrabold px-2.5 py-1 rounded-full border ${priorityBadgeClass(selectedTask.priority)}`}>
                    Priority: {priorityLabel(selectedTask.priority)}
                  </span>
                  <span
                    className={`text-xs font-extrabold px-2.5 py-1 rounded-full ${
                      selectedTask.done ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {selectedTask.done ? 'Done' : 'Undone'}
                  </span>
                </div>

                <h3 className="text-[20px] font-extrabold text-slate-900 leading-snug break-words">
                  {selectedTask.title}
                </h3>

                <p className="text-[14px] text-slate-600 leading-relaxed whitespace-pre-wrap break-words">
                  {selectedTask.description || 'No additional notes added for this task.'}
                </p>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
                  <div>
                    <div className="text-slate-400 font-bold mb-0.5">Date</div>
                    <div className="text-slate-900 font-extrabold">{formatDisplayDate(selectedTask.due)}</div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-bold mb-0.5">Time</div>
                    <div className="text-slate-900 font-extrabold">
                      {meta.time ? `${meta.time} ${meta.ampm || 'AM'}` : 'Not set'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-bold mb-0.5">Alarm</div>
                    <div className="text-slate-900 font-extrabold">{meta.alarm ? 'On' : 'Off'}</div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-bold mb-0.5">Repeat</div>
                    <div className="text-slate-900 font-extrabold">
                      {meta.repeatOn ? (meta.repeatMode === 'daily' ? 'All daily' : 'Currently') : 'Off'}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center gap-3">
                  <div
                    className="w-10 h-10 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0"
                    style={{ backgroundColor: assigneeColor }}
                  >
                    {getInitials(assigneeName)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-slate-400">Assigned to</div>
                    <div className="text-sm font-extrabold text-slate-900 truncate">{assigneeName}</div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => handleToggleDoneQuick(selectedTask)}
                  className={`w-full py-3 rounded-2xl text-sm font-extrabold cursor-pointer shadow-sm ${
                    selectedTask.done
                      ? 'bg-amber-100 text-amber-950 border border-amber-300'
                      : 'bg-emerald-600 text-white'
                  }`}
                >
                  {selectedTask.done ? 'Mark as Undone' : 'Mark as Done'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction({ type: 'delete_one', task: selectedTask })}
                  className="w-full py-2.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 text-xs font-bold cursor-pointer"
                >
                  Delete Task
                </button>
              </div>
            </main>
          </>
        );
      })()}

      {/* JUMP TO DATE MODAL */}
      {jumpDateOpen && (
        <div className="fixed inset-0 z-[80] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-[340px] bg-white rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">Jump to date</h3>
              <button
                type="button"
                onClick={() => setJumpDateOpen(false)}
                aria-label="Close date picker"
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-sm" />
              </button>
            </div>
            <input
              type="date"
              value={jumpDateDraft}
              onChange={(e) => setJumpDateDraft(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-amber-400"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setDateFilter('');
                  setJumpDateOpen(false);
                }}
                className="py-2.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Show all dates
              </button>
              <button
                type="button"
                onClick={() => {
                  setDateFilter(jumpDateDraft);
                  setJumpDateOpen(false);
                }}
                className="py-2.5 rounded-xl bg-amber-400 text-amber-950 text-xs font-extrabold cursor-pointer"
              >
                Filter date
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP CONFIRMATION MODAL (No window.confirm) */}
      {confirmAction && (
        <div className="fixed inset-0 z-[85] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-[340px] bg-white rounded-3xl p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-extrabold text-slate-900">
              {confirmAction.type === 'delete_one'
                ? 'Are you sure you want to delete this task?'
                : confirmAction.type === 'delete_done'
                ? 'Are you sure you want to delete all done tasks?'
                : confirmAction.type === 'delete_undone'
                ? 'Are you sure you want to delete all undone tasks?'
                : 'Are you sure you want to delete all tasks?'}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {confirmAction.type === 'delete_one'
                ? `“${confirmAction.task.title}” will be removed permanently.`
                : confirmAction.type === 'delete_done'
                ? `This will permanently delete ${doneCount} completed ${doneCount === 1 ? 'task' : 'tasks'}.`
                : confirmAction.type === 'delete_undone'
                ? `This will permanently delete ${undoneCount} undone ${undoneCount === 1 ? 'task' : 'tasks'}.`
                : `This will permanently delete all ${tasks.length} tasks in this workspace.`}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer"
              >
                No
              </button>
              <button
                type="button"
                onClick={executeConfirmAction}
                className="py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer"
              >
                Yes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
