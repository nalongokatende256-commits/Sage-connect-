import React from 'react';

export type RadialWheelMode = 'space' | 'object';

export interface RadialWheelAction {
  id: string;
  label: string;
  icon: string;
  accent?: string;
}

const SPACE_WHEEL_ACTIONS: RadialWheelAction[] = [
  { id: 'sketch', label: 'New Sketch', icon: 'fa-pen-nib', accent: '#3b82f6' },
  { id: 'red_note', label: 'Add Note', icon: 'fa-note-sticky', accent: '#ef4444' },
  { id: 'text', label: 'Add Text', icon: 'fa-font', accent: '#0ea5e9' },
  { id: 'shape', label: 'Shape', icon: 'fa-shapes', accent: '#6366f1' },
  { id: 'chart', label: 'Chart', icon: 'fa-chart-column', accent: '#10b981' },
  { id: 'photo', label: 'Photo', icon: 'fa-image', accent: '#f59e0b' },
  { id: 'invite', label: 'Invite Team', icon: 'fa-user-plus', accent: '#14b8a6' },
  { id: 'grid', label: 'Grid View', icon: 'fa-border-all', accent: '#8b5cf6' },
];

const OBJECT_WHEEL_ACTIONS: RadialWheelAction[] = [
  { id: 'edit_text', label: 'Edit Text', icon: 'fa-pen', accent: '#3b82f6' },
  { id: 'style', label: 'Style', icon: 'fa-palette', accent: '#8b5cf6' },
  { id: 'red_note', label: 'Red Note', icon: 'fa-highlighter', accent: '#ef4444' },
  { id: 'duplicate', label: 'Duplicate', icon: 'fa-copy', accent: '#0ea5e9' },
  { id: 'sync', label: 'Upload/Sync', icon: 'fa-cloud-arrow-up', accent: '#10b981' },
  { id: 'propose', label: 'Propose Edit', icon: 'fa-code-pull-request', accent: '#f59e0b' },
  { id: 'export', label: 'Export', icon: 'fa-download', accent: '#14b8a6' },
  { id: 'delete', label: 'Delete', icon: 'fa-trash', accent: '#f43f5e' },
];

interface DualRadialWheelProps {
  open: boolean;
  mode: RadialWheelMode;
  x: number;
  y: number;
  objectLabel?: string;
  onSelect: (actionId: string) => void;
  onClose: () => void;
}

export default function DualRadialWheel({
  open,
  mode,
  x,
  y,
  objectLabel,
  onSelect,
  onClose,
}: DualRadialWheelProps) {
  if (!open) return null;

  const actions = mode === 'object' ? OBJECT_WHEEL_ACTIONS : SPACE_WHEEL_ACTIONS;
  const wheelSize = 264;
  const half = wheelSize / 2;
  const radius = 92;

  // Clamp wheel position safely inside viewport so no slice ever clips off phone edges
  const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 760;
  const cx = Math.min(vw - half - 10, Math.max(half + 10, x));
  const cy = Math.min(vh - half - 14, Math.max(half + 14, y));

  return (
    <div
      className="fixed inset-0 z-[3600] bg-slate-950/55 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-label={mode === 'object' ? 'Object radial toolbox' : 'Canvas radial toolbox'}
    >
      <div
        className="absolute"
        style={{
          left: cx - half,
          top: cy - half,
          width: wheelSize,
          height: wheelSize,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Outer glassmorphic ring */}
        <div
          className="absolute inset-0 rounded-full bg-[#0f172a]/92 border border-sky-400/35 shadow-[0_18px_50px_rgba(2,6,23,0.75)]"
          style={{
            boxShadow:
              mode === 'object'
                ? '0 0 0 1px rgba(239,68,68,0.25), 0 18px 50px rgba(2,6,23,0.8)'
                : '0 0 0 1px rgba(59,130,246,0.35), 0 18px 50px rgba(2,6,23,0.8)',
          }}
        />

        {/* Subtle ring guide */}
        <div className="absolute inset-[26px] rounded-full border border-white/10 pointer-events-none" />

        {/* 8 evenly spaced radial action buttons */}
        {actions.map((action, idx) => {
          const angleDeg = idx * (360 / actions.length) - 90;
          const rad = (angleDeg * Math.PI) / 180;
          const bx = half + Math.cos(rad) * radius;
          const by = half + Math.sin(rad) * radius;
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => {
                onSelect(action.id);
                onClose();
              }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-[58px] h-[58px] rounded-full bg-[#18243a]/95 hover:bg-[#2563eb] border border-white/15 hover:border-sky-300 flex flex-col items-center justify-center gap-0.5 text-white shadow-lg transition-transform active:scale-95 cursor-pointer"
              style={{ left: bx, top: by }}
            >
              <i
                className={`fa-solid ${action.icon} text-xs`}
                style={{ color: action.accent || '#60a5fa' }}
              />
              <span className="text-[8.5px] font-extrabold leading-tight text-center px-0.5 max-w-[52px] truncate text-slate-100">
                {action.label}
              </span>
            </button>
          );
        })}

        {/* Center Hub button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[76px] h-[76px] rounded-full bg-gradient-to-br from-[#1d4ed8] to-[#0f172a] border-2 border-sky-300/60 shadow-2xl flex flex-col items-center justify-center text-white cursor-pointer active:scale-95"
        >
          <span className="text-[9px] font-black uppercase tracking-wider text-sky-200 leading-tight text-center px-1">
            {mode === 'object' ? 'Object Hub' : 'Canvas Hub'}
          </span>
          <span className="text-[8px] font-semibold text-slate-300 truncate max-w-[64px]">
            {mode === 'object' && objectLabel ? objectLabel : 'Tap to close'}
          </span>
        </button>
      </div>
    </div>
  );
}
