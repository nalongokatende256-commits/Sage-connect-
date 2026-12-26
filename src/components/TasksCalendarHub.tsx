import React, { useMemo, useState } from 'react';
import {
  CompanyInfo,
  CompanyWorkspace,
  EventItem,
  MemberProfile,
  ProjectBoardItem,
  TaskItem,
} from '../types';
import {
  createBoardInFirestore,
  createEventInFirestore,
  createTaskInFirestore,
  deleteTaskInFirestore,
  updateEventRsvpInFirestore,
  updateTaskInFirestore,
} from '../firestoreService';
import { auth } from '../firebase';

interface TasksCalendarHubProps {
  mode: 'tasks' | 'calendar';
  company: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  workspace: CompanyWorkspace;
  onRefresh: () => Promise<void>;
}

const COLUMNS: { id: NonNullable<TaskItem['column']>; label: string }[] = [
  { id: 'todo', label: 'To Do' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'review', label: 'Review' },
  { id: 'done', label: 'Done' },
];

export default function TasksCalendarHub({
  mode,
  company,
  currentMember,
  members,
  workspace,
  onRefresh,
}: TasksCalendarHubProps) {
  const [view, setView] = useState<'tasks' | 'calendar'>(mode);
  const boards: ProjectBoardItem[] = workspace.boards || [];
  const [selectedBoardId, setSelectedBoardId] = useState<string>(boards[0]?.id || '');

  // New board
  const [boardName, setBoardName] = useState('');
  const [showNewBoard, setShowNewBoard] = useState(false);

  // New task
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskPriority, setTaskPriority] = useState<'high' | 'medium' | 'low'>('medium');
  const [taskAssigneeUid, setTaskAssigneeUid] = useState(currentMember.id);
  const [taskDue, setTaskDue] = useState(() => new Date().toISOString().slice(0, 10));
  const [taskReminderMin, setTaskReminderMin] = useState(60);

  // Calendar state
  const todayStr = new Date().toISOString().slice(0, 10);
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [calMonthOffset, setCalMonthOffset] = useState(0);
  const [evtTitle, setEvtTitle] = useState('');
  const [evtTime, setEvtTime] = useState('10:00');
  const [evtLocation, setEvtLocation] = useState('');
  const [evtCat, setEvtCat] = useState<NonNullable<EventItem['category']>>('meeting');

  const [errMsg, setErrMsg] = useState<string | null>(null);

  const activeBoardId = selectedBoardId || boards[0]?.id || '';
  const boardTasks = useMemo(
    () =>
      activeBoardId
        ? workspace.tasks.filter((t) => !t.boardId || t.boardId === activeBoardId)
        : workspace.tasks,
    [workspace.tasks, activeBoardId]
  );

  const completionPct = useMemo(() => {
    if (boardTasks.length === 0) return 0;
    const sum = boardTasks.reduce((acc, t) => acc + (t.done ? 100 : t.progress ?? 0), 0);
    return Math.round(sum / boardTasks.length);
  }, [boardTasks]);

  // Deadline reminders (tasks due today, tomorrow, or overdue and not done)
  const deadlineReminders = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return workspace.tasks.filter((t) => {
      if (t.done || !t.due) return false;
      const d = new Date(`${t.due}T00:00:00`);
      const diffDays = Math.ceil((d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      return diffDays <= 2;
    });
  }, [workspace.tasks]);

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !boardName.trim()) return;
    try {
      const b = await createBoardInFirestore(auth.currentUser, company.id, { name: boardName.trim() });
      setBoardName('');
      setShowNewBoard(false);
      setSelectedBoardId(b.id);
      await onRefresh();
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to create board.');
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !taskTitle.trim()) return;
    setErrMsg(null);
    let boardId = activeBoardId;
    if (!boardId) {
      const b = await createBoardInFirestore(auth.currentUser, company.id, { name: 'Main Operations Board' });
      boardId = b.id;
      setSelectedBoardId(b.id);
    }
    const assignee = members.find((m) => m.id === taskAssigneeUid);
    await createTaskInFirestore(auth.currentUser, company.id, {
      boardId,
      column: 'todo',
      title: taskTitle.trim(),
      description: taskDesc.trim(),
      priority: taskPriority,
      done: false,
      progress: 0,
      due: taskDue,
      reminderMinutes: taskReminderMin,
      assigneeUid: assignee?.id || currentMember.id,
      assigneeName: assignee?.fullName || currentMember.fullName,
    });
    setTaskTitle('');
    setTaskDesc('');
    await onRefresh();
  };

  const handleMoveOrCompleteTask = async (
    task: TaskItem,
    patch: { column?: TaskItem['column']; done?: boolean; progress?: number }
  ) => {
    const nextDone = patch.done ?? patch.column === 'done';
    const nextCol = patch.column ?? (nextDone ? 'done' : task.column === 'done' ? 'todo' : task.column);
    const nextProg =
      patch.progress ?? (nextDone ? 100 : nextCol === 'in_progress' ? 50 : nextCol === 'review' ? 80 : 0);
    await updateTaskInFirestore(company.id, task.id, {
      column: nextCol,
      done: nextDone,
      progress: nextProg,
    });
    await onRefresh();
  };

  // Calendar grid helper
  const baseDate = new Date();
  const displayMonthDate = new Date(baseDate.getFullYear(), baseDate.getMonth() + calMonthOffset, 1);
  const year = displayMonthDate.getFullYear();
  const month = displayMonthDate.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = displayMonthDate.getDay();

  const dayItems = useMemo(() => {
    const events = workspace.events.filter((ev) => ev.date === selectedDate);
    const tasks = workspace.tasks.filter((t) => t.due === selectedDate);
    return { events, tasks };
  }, [workspace.events, workspace.tasks, selectedDate]);

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !evtTitle.trim()) return;
    await createEventInFirestore(auth.currentUser, company.id, {
      title: evtTitle.trim(),
      date: selectedDate,
      startTime: evtTime,
      location: evtLocation.trim() || 'Team Workspace',
      category: evtCat,
      reminderMinutes: 30,
      rsvpMemberIds: [currentMember.id],
    });
    setEvtTitle('');
    setEvtLocation('');
    await onRefresh();
  };

  return (
    <div className="space-y-3">
      {/* Mode Switcher */}
      <div className="flex gap-1 bg-slate-200/80 p-1 rounded-2xl">
        <button
          type="button"
          onClick={() => setView('tasks')}
          className={`flex-1 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
            view === 'tasks' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Tasks & Project Boards
        </button>
        <button
          type="button"
          onClick={() => setView('calendar')}
          className={`flex-1 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
            view === 'calendar' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Calendar & Deadlines
        </button>
      </div>

      {/* Deadline Reminder Alert */}
      {deadlineReminders.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-2.5 text-xs text-amber-950 space-y-1">
          <div className="font-extrabold flex items-center gap-1.5">
            <i className="fa-solid fa-bell text-amber-600" />
            Deadline Reminders ({deadlineReminders.length})
          </div>
          {deadlineReminders.slice(0, 3).map((t) => (
            <div key={t.id} className="text-[11px] flex justify-between">
              <span className="font-semibold truncate">{t.title}</span>
              <span className="font-bold text-amber-800 shrink-0 ml-2">Due {t.due}</span>
            </div>
          ))}
        </div>
      )}

      {errMsg && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-xs text-red-700">
          {errMsg}
        </div>
      )}

      {view === 'tasks' ? (
        <div className="space-y-3">
          {/* Board Switcher & Progress Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <select
                value={activeBoardId}
                onChange={(e) => setSelectedBoardId(e.target.value)}
                aria-label="Select Project Board"
                className="flex-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold bg-slate-50"
              >
                {boards.length === 0 ? (
                  <option value="">Main Operations Board</option>
                ) : (
                  boards.map((b) => (
                    <option key={b.id} value={b.id}>
                      Board: {b.name}
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                onClick={() => setShowNewBoard((s) => !s)}
                className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold cursor-pointer shrink-0"
              >
                + New Board
              </button>
            </div>

            {showNewBoard && (
              <form onSubmit={handleCreateBoard} className="flex gap-1.5 pt-1">
                <input
                  type="text"
                  required
                  value={boardName}
                  onChange={(e) => setBoardName(e.target.value)}
                  placeholder="Project board name..."
                  className="flex-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
                />
                <button type="submit" className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">
                  Create
                </button>
              </form>
            )}

            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-bold text-slate-600">
                <span>Project Board Progress</span>
                <span className="tabular-nums text-slate-900">{completionPct}% Complete</span>
              </div>
              <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-blue-600 transition-all"
                  style={{ width: `${completionPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Add Task Form */}
          {currentMember.role !== 'Guest' && (
            <form onSubmit={handleCreateTask} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">Assign New Task</div>
              <input
                type="text"
                required
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Task title..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
                <select
                  value={taskAssigneeUid}
                  onChange={(e) => setTaskAssigneeUid(e.target.value)}
                  className="rounded-xl border border-slate-200 px-2 py-1.5 bg-white"
                >
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      Assign: {m.fullName}
                    </option>
                  ))}
                </select>
                <select
                  value={taskPriority}
                  onChange={(e) => setTaskPriority(e.target.value as 'high' | 'medium' | 'low')}
                  className="rounded-xl border border-slate-200 px-2 py-1.5 bg-white"
                >
                  <option value="high">High Priority</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <input
                  type="date"
                  value={taskDue}
                  onChange={(e) => setTaskDue(e.target.value)}
                  aria-label="Deadline date"
                  className="rounded-xl border border-slate-200 px-2 py-1.5 bg-white"
                />
                <select
                  value={taskReminderMin}
                  onChange={(e) => setTaskReminderMin(Number(e.target.value))}
                  aria-label="Reminder timing"
                  className="rounded-xl border border-slate-200 px-2 py-1.5 bg-white"
                >
                  <option value={15}>Remind 15m</option>
                  <option value={60}>Remind 1h</option>
                  <option value={1440}>Remind 1 day</option>
                </select>
              </div>
              <button type="submit" className="w-full py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">
                Add Task to Board
              </button>
            </form>
          )}

          {/* Kanban Columns (stacked on Phone, 4 columns on PC) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {COLUMNS.map((col) => {
              const items = boardTasks.filter(
                (t) => (t.column || (t.done ? 'done' : 'todo')) === col.id
              );
              return (
                <div key={col.id} className="bg-white border border-slate-200 rounded-2xl p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-xs font-extrabold text-slate-900">
                    <span>{col.label}</span>
                    <span className="text-[10px] font-bold text-slate-500">{items.length}</span>
                  </div>
                  {items.length === 0 ? (
                    <div className="text-[11px] text-slate-400 py-3 text-center">Empty column</div>
                  ) : (
                    items.map((t) => (
                      <div key={t.id} className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 cursor-pointer text-xs font-bold text-slate-900">
                            <input
                              type="checkbox"
                              checked={t.done}
                              onChange={() =>
                                handleMoveOrCompleteTask(t, {
                                  done: !t.done,
                                  column: !t.done ? 'done' : 'todo',
                                })
                              }
                              className="mt-0.5"
                            />
                            <span className={t.done ? 'line-through text-slate-400' : ''}>{t.title}</span>
                          </label>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteTaskInFirestore(company.id, t.id);
                              await onRefresh();
                            }}
                            aria-label="Delete task"
                            className="text-slate-400 hover:text-red-600 text-xs cursor-pointer"
                          >
                            ✕
                          </button>
                        </div>

                        <div className="flex flex-wrap justify-between text-[10px] text-slate-500">
                          <span>Assignee: {t.assigneeName}</span>
                          <span>Due: {t.due || 'None'} · {t.priority}</span>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={10}
                            value={t.progress ?? (t.done ? 100 : 0)}
                            aria-label={`Progress for ${t.title}`}
                            onChange={(e) => {
                              const pct = Number(e.target.value);
                              void handleMoveOrCompleteTask(t, {
                                progress: pct,
                                done: pct === 100,
                                column: pct === 100 ? 'done' : pct > 0 ? 'in_progress' : 'todo',
                              });
                            }}
                            className="flex-1"
                          />
                          <span className="text-[10px] font-bold tabular-nums w-8 text-right">
                            {t.progress ?? (t.done ? 100 : 0)}%
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* INTERACTIVE CALENDAR */
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setCalMonthOffset((o) => o - 1)}
                aria-label="Previous month"
                className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer font-bold"
              >
                ‹
              </button>
              <div className="text-xs font-extrabold text-slate-900">
                {displayMonthDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </div>
              <button
                type="button"
                onClick={() => setCalMonthOffset((o) => o + 1)}
                aria-label="Next month"
                className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer font-bold"
              >
                ›
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-400">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: firstWeekday }).map((_, i) => (
                <div key={`blank-${i}`} />
              ))}
              {Array.from({ length: daysInMonth }).map((_, idx) => {
                const dayNum = idx + 1;
                const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
                const hasEvents = workspace.events.some((e) => e.date === iso);
                const hasTasks = workspace.tasks.some((t) => t.due === iso);
                const isSelected = selectedDate === iso;
                const isToday = todayStr === iso;
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelectedDate(iso)}
                    className={`h-9 rounded-xl text-xs font-bold flex flex-col items-center justify-center border cursor-pointer ${
                      isSelected
                        ? 'bg-blue-600 text-white border-blue-600'
                        : isToday
                        ? 'bg-amber-50 text-amber-900 border-amber-400'
                        : 'bg-slate-50 text-slate-800 border-slate-100 hover:border-slate-300'
                    }`}
                  >
                    <span>{dayNum}</span>
                    {(hasEvents || hasTasks) && (
                      <span className="flex gap-0.5 mt-0.5">
                        {hasEvents && <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-white' : 'bg-blue-500'}`} />}
                        {hasTasks && <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-amber-200' : 'bg-amber-500'}`} />}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Date Agenda */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
            <div className="text-xs font-extrabold text-slate-900">
              Schedule for {selectedDate}
            </div>
            {dayItems.events.length === 0 && dayItems.tasks.length === 0 ? (
              <div className="text-xs text-slate-400 py-2">No events or task deadlines on this date.</div>
            ) : (
              <div className="space-y-1.5">
                {dayItems.events.map((ev) => {
                  const going = ev.rsvpMemberIds.includes(currentMember.id);
                  return (
                    <div key={ev.id} className="bg-blue-50 border border-blue-200 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-bold text-blue-950">
                          {ev.startTime || 'All day'} · {ev.title}
                        </div>
                        <div className="text-[10px] text-blue-700">
                          {ev.category || 'meeting'} · {ev.location} · {ev.rsvpMemberIds.length} going
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const next = going
                            ? ev.rsvpMemberIds.filter((id) => id !== currentMember.id)
                            : [...ev.rsvpMemberIds, currentMember.id];
                          await updateEventRsvpInFirestore(company.id, ev.id, next);
                          await onRefresh();
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                          going ? 'bg-emerald-600 text-white' : 'bg-white text-blue-700 border border-blue-300'
                        }`}
                      >
                        {going ? 'Going' : 'RSVP'}
                      </button>
                    </div>
                  );
                })}
                {dayItems.tasks.map((t) => (
                  <div key={t.id} className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-amber-950">Deadline: {t.title}</div>
                      <div className="text-[10px] text-amber-800">
                        Assignee: {t.assigneeName} · {t.done ? 'Completed' : `${t.progress ?? 0}% done`}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {currentMember.role !== 'Guest' && (
              <form onSubmit={handleAddEvent} className="pt-2 border-t border-slate-100 space-y-2">
                <div className="text-[11px] font-bold text-slate-700">Add Event to {selectedDate}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    required
                    value={evtTitle}
                    onChange={(e) => setEvtTitle(e.target.value)}
                    placeholder="Event or meeting title"
                    className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs"
                  />
                  <div className="grid grid-cols-3 gap-1">
                    <input
                      type="time"
                      value={evtTime}
                      onChange={(e) => setEvtTime(e.target.value)}
                      className="rounded-xl border border-slate-200 px-2 py-1.5 text-xs"
                    />
                    <select
                      value={evtCat}
                      onChange={(e) => setEvtCat(e.target.value as NonNullable<EventItem['category']>)}
                      className="rounded-xl border border-slate-200 px-1.5 py-1.5 text-[11px] bg-white"
                    >
                      <option value="meeting">Meeting</option>
                      <option value="deadline">Deadline</option>
                      <option value="milestone">Milestone</option>
                      <option value="reminder">Reminder</option>
                    </select>
                    <input
                      type="text"
                      value={evtLocation}
                      onChange={(e) => setEvtLocation(e.target.value)}
                      placeholder="Room/Link"
                      className="rounded-xl border border-slate-200 px-2 py-1.5 text-xs"
                    />
                  </div>
                </div>
                <button type="submit" className="w-full py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">
                  Save Calendar Event
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
