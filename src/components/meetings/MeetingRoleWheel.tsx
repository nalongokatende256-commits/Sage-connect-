import React from 'react';
import { MeetingRole } from '../../types';

export interface MeetingWheelSlice {
  id: string;
  label: string;
  icon: string;
  accent: string;
}

const SECRETARY_SLICES: MeetingWheelSlice[] = [
  { id: 'agenda', label: 'Agenda', icon: 'fa-calendar-check', accent: '#2563eb' },
  { id: 'attendance', label: 'Attendance', icon: 'fa-users', accent: '#059669' },
  { id: 'discussion', label: 'Discussion', icon: 'fa-comments', accent: '#0284c7' },
  { id: 'proposal', label: 'Approval', icon: 'fa-file-signature', accent: '#d97706' },
  { id: 'decisions', label: 'Decision', icon: 'fa-gavel', accent: '#7c3aed' },
  { id: 'design', label: 'Design', icon: 'fa-palette', accent: '#e11d48' },
  { id: 'compliments', label: 'Compliments', icon: 'fa-heart', accent: '#db2777' },
  { id: 'overall', label: 'Overall', icon: 'fa-layer-group', accent: '#4f46e5' },
];

const CHAIRPERSON_SLICES: MeetingWheelSlice[] = [
  { id: 'agenda', label: 'Agenda', icon: 'fa-calendar-check', accent: '#2563eb' },
  { id: 'hands', label: 'Hands', icon: 'fa-hand', accent: '#f59e0b' },
  { id: 'decisions', label: 'Approvals', icon: 'fa-clipboard-check', accent: '#d97706' },
  { id: 'call_vote', label: 'Vote', icon: 'fa-check-to-slot', accent: '#059669' },
  { id: 'attendance', label: 'Attendance', icon: 'fa-users', accent: '#0284c7' },
  { id: 'design', label: 'Design', icon: 'fa-palette', accent: '#e11d48' },
  { id: 'compliments', label: 'Compliments', icon: 'fa-heart', accent: '#db2777' },
  { id: 'overall', label: 'Overall', icon: 'fa-layer-group', accent: '#4f46e5' },
];

const PARTICIPANT_SLICES: MeetingWheelSlice[] = [
  { id: 'agenda', label: 'Agenda', icon: 'fa-calendar-days', accent: '#2563eb' },
  { id: 'raise_hand', label: 'Raise Hand', icon: 'fa-hand', accent: '#f59e0b' },
  { id: 'proposal', label: 'Propose', icon: 'fa-file-signature', accent: '#059669' },
  { id: 'call_vote', label: 'Vote', icon: 'fa-check-to-slot', accent: '#7c3aed' },
  { id: 'my_notes', label: 'My Notes', icon: 'fa-note-sticky', accent: '#0284c7' },
  { id: 'design', label: 'Design', icon: 'fa-palette', accent: '#e11d48' },
  { id: 'compliments', label: 'Compliments', icon: 'fa-heart', accent: '#db2777' },
  { id: 'overall', label: 'Overall', icon: 'fa-layer-group', accent: '#4f46e5' },
];

interface MeetingRoleWheelProps {
  open: boolean;
  role: MeetingRole;
  x: number;
  y: number;
  badges?: Record<string, number>;
  onSelect: (actionId: string) => void;
  onClose: () => void;
}

export default function MeetingRoleWheel({
  open,
  role,
  x,
  y,
  badges,
  onSelect,
  onClose,
}: MeetingRoleWheelProps) {
  if (!open) return null;

  const slices =
    role === 'secretary'
      ? SECRETARY_SLICES
      : role === 'chairperson'
      ? CHAIRPERSON_SLICES
      : PARTICIPANT_SLICES;

  const hubTitle =
    role === 'secretary'
      ? 'Secretary Wheel'
      : role === 'chairperson'
      ? 'Chair Wheel'
      : 'My User Wheel';

  const wheelColor =
    role === 'secretary'
      ? 'from-sky-600 to-indigo-700'
      : role === 'chairperson'
      ? 'from-amber-500 to-orange-600'
      : 'from-emerald-500 to-teal-600';

  const size = 294;
  const half = size / 2;
  const radius = 107;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 760;
  const cx = Math.min(vw - half - 10, Math.max(half + 10, x));
  const cy = Math.min(vh - half - 56, Math.max(half + 20, y));

  return (
    <div
      className="fixed inset-0 z-[4200] bg-slate-950/55 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-label={hubTitle}
    >
      <div
        className="absolute"
        style={{ left: cx - half, top: cy - half, width: size, height: size }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Outer Ring */}
        <div className="absolute inset-0 rounded-full bg-white/95 border-2 border-sky-200 shadow-[0_24px_60px_rgba(15,23,42,0.42)]" />
        <div className="absolute inset-[26px] rounded-full border border-dashed border-slate-200 pointer-events-none" />

        {/* Close X Button on Top-Right of Wheel */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Widget Wheel"
          className="absolute -top-2 -right-2 z-30 w-9 h-9 rounded-full bg-slate-900 hover:bg-rose-600 text-white border-2 border-white shadow-lg flex items-center justify-center cursor-pointer"
        >
          <i className="fa-solid fa-xmark text-sm" />
        </button>

        {/* 8 Personal Role Slices */}
        {slices.map((s, idx) => {
          const deg = idx * (360 / slices.length) - 90;
          const rad = (deg * Math.PI) / 180;
          const bx = half + Math.cos(rad) * radius;
          const by = half + Math.sin(rad) * radius;
          const badgeCount = badges?.[s.id] || 0;
          return (
            <button
              key={`${s.id}-${idx}`}
              type="button"
              onClick={() => {
                onSelect(s.id);
                onClose();
              }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-[66px] h-[66px] rounded-full bg-white hover:bg-sky-50 border-2 border-slate-200 hover:border-sky-400 shadow-md flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer"
              style={{ left: bx, top: by }}
            >
              {badgeCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[20px] h-[20px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center shadow border border-white">
                  {badgeCount}
                </span>
              )}
              <i className={`fa-solid ${s.icon} text-[14px]`} style={{ color: s.accent }} />
              <span className="text-[8.5px] font-extrabold text-slate-800 leading-tight text-center px-0.5 max-w-[60px] truncate">
                {s.label}
              </span>
            </button>
          );
        })}

        {/* Center Hub — taps straight back to Blank Space Sheet */}
        <button
          type="button"
          onClick={() => {
            onSelect('sheet');
            onClose();
          }}
          className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[90px] h-[90px] rounded-full bg-gradient-to-br ${wheelColor} border-4 border-white shadow-xl flex flex-col items-center justify-center text-white cursor-pointer active:scale-95 px-1.5`}
        >
          <span className="text-[9.5px] font-black leading-tight text-center">{hubTitle}</span>
          <span className="text-[8px] font-semibold text-white/90 mt-0.5">Blank Sheet</span>
        </button>

        {/* Bottom Dock Chip: Quick Back to Blank Sheet OR Action Plan */}
        <button
          type="button"
          onClick={() => {
            onSelect(role === 'participant' ? 'sheet' : 'actions');
            onClose();
          }}
          className="absolute left-1/2 -translate-x-1/2 -bottom-11 px-4 py-2 rounded-full bg-slate-900 hover:bg-blue-600 text-white border-2 border-white shadow-xl text-[11px] font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <i className={`fa-solid ${role === 'participant' ? 'fa-file' : 'fa-list-check'} text-amber-300`} />
          <span>{role === 'participant' ? 'My Blank Space Sheet' : 'Action Plan & Roles'}</span>
        </button>
      </div>
    </div>
  );
}
