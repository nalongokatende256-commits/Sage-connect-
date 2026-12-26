import React, { useEffect } from 'react';

interface ConfirmDeleteModalProps {
  open: boolean;
  title?: string;
  message: string;
  theme?: 'light' | 'dark';
  yesLabel?: string;
  noLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDeleteModal({
  open,
  title = 'Are you sure you want to delete this?',
  message,
  theme = 'light',
  yesLabel = 'Yes',
  noLabel = 'No',
  onConfirm,
  onCancel,
}: ConfirmDeleteModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  const isDark = theme === 'dark';

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="sage-confirm-delete-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[340px] rounded-3xl p-5 shadow-2xl space-y-4 border ${
          isDark
            ? 'bg-[#18181b] border-white/15 text-white'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
              isDark ? 'bg-rose-500/20 text-rose-400' : 'bg-rose-50 text-rose-600'
            }`}
          >
            <i className="fa-solid fa-trash-can text-base" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h3
              id="sage-confirm-delete-title"
              className="text-sm sm:text-[15px] font-extrabold leading-snug break-words"
            >
              {title}
            </h3>
            <p
              className={`text-xs leading-relaxed break-words ${
                isDark ? 'text-zinc-300' : 'text-slate-600'
              }`}
            >
              {message}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className={`py-2.5 px-4 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
              isDark
                ? 'bg-white/10 hover:bg-white/15 text-white'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
            }`}
          >
            {noLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer transition-colors shadow-sm"
          >
            {yesLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
