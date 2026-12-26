import React, { useMemo, useState } from 'react';
import {
  SheetAccessibilitySettings,
  SheetCellStyle,
  SheetConditionalRule,
  SheetDataValidation,
  SheetNamedRange,
  SheetNumberFormat,
  SheetTabData,
  SheetWorkbook,
} from '../types';
import {
  colToLetter,
  evaluateSheet,
  formatRange,
  MATERIAL_PALETTE,
  SHEET_FONT_FAMILIES,
} from '../sheetsEngine';

export interface SheetThemeTokens {
  isDark: boolean;
  bg: string;
  surface: string;
  surfaceHigh: string;
  surfaceHighest: string;
  headerBg: string;
  headerActive: string;
  gridLine: string;
  text: string;
  muted: string;
  accent: string;
  accentText: string;
  border: string;
}

export function getSheetTheme(theme: 'dark' | 'light'): SheetThemeTokens {
  if (theme === 'light') {
    return {
      isDark: false,
      bg: '#FFFFFF',
      surface: '#F6F1EE',
      surfaceHigh: '#EFE8E4',
      surfaceHighest: '#E5DCD7',
      headerBg: '#F1EBE7',
      headerActive: '#E9CFC2',
      gridLine: '#D9D1CC',
      text: '#1D1714',
      muted: '#655851',
      accent: '#F2B8A0',
      accentText: '#3A1F14',
      border: '#D6CBC5',
    };
  }
  return {
    isDark: true,
    bg: '#000000',
    surface: '#211916',
    surfaceHigh: '#2B211D',
    surfaceHighest: '#382B26',
    headerBg: '#1A1412',
    headerActive: '#4E3931',
    gridLine: '#38302B',
    text: '#F3E6DE',
    muted: '#B8A89E',
    accent: '#F2B8A0',
    accentText: '#3A1F14',
    border: '#3C302A',
  };
}

export function MaterialToggle({
  checked,
  onChange,
  t,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  t: SheetThemeTokens;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0"
      style={{
        backgroundColor: checked ? t.accent : t.surfaceHighest,
        border: `1.5px solid ${checked ? t.accent : t.muted}`,
      }}
    >
      <span
        className="absolute top-1/2 -translate-y-1/2 rounded-full transition-all"
        style={{
          width: checked ? 16 : 12,
          height: checked ? 16 : 12,
          left: checked ? 22 : 4,
          backgroundColor: checked ? t.accentText : t.muted,
        }}
      />
    </button>
  );
}

/* ── COMMENTS BOTTOM SHEET (Exact Match to Video) ── */
export function CommentsSheet({
  open,
  onClose,
  workbook,
  activeCellRef,
  authorName,
  onAddComment,
  onToggleResolve,
  onDeleteComment,
  onJumpToRef,
  t,
}: {
  open: boolean;
  onClose: () => void;
  workbook: SheetWorkbook;
  activeCellRef: string;
  authorName: string;
  onAddComment: (cellRef: string, text: string) => void;
  onToggleResolve: (id: string) => void;
  onDeleteComment: (id: string) => void;
  onJumpToRef: (cellRef: string) => void;
  t: SheetThemeTokens;
}) {
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState('');

  if (!open) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onAddComment(activeCellRef, draft.trim());
    setDraft('');
    setComposing(false);
  };

  return (
    <div className="fixed inset-0 z-[1400] flex items-end justify-center bg-black/50" onClick={onClose}>
      <div
        className="w-full max-w-xl rounded-t-3xl shadow-2xl max-h-[72vh] flex flex-col overflow-hidden"
        style={{ backgroundColor: t.surface, color: t.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full" style={{ backgroundColor: t.muted, opacity: 0.5 }} />
        </div>
        <div className="flex items-center justify-between px-5 py-2.5 border-b" style={{ borderColor: t.border }}>
          <span className="text-base font-medium">Comments</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setComposing((v) => !v)}
              className="w-8 h-8 rounded-full flex items-center justify-center hover:opacity-80 cursor-pointer"
              title={`Comment on ${activeCellRef}`}
            >
              <i className="fa-regular fa-square-plus text-base" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center hover:opacity-80 cursor-pointer"
            >
              <i className="fa-solid fa-xmark text-base" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {composing && (
            <form onSubmit={submit} className="rounded-2xl p-3 space-y-2.5" style={{ backgroundColor: t.surfaceHigh }}>
              <div className="text-xs font-semibold" style={{ color: t.accent }}>
                New comment on {activeCellRef} ({authorName})
              </div>
              <textarea
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Write a comment or note..."
                autoFocus
                className="w-full rounded-xl px-3 py-2 text-sm outline-none resize-none"
                style={{ backgroundColor: t.surfaceHighest, color: t.text }}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setComposing(false)}
                  className="px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                  style={{ color: t.muted }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer"
                  style={{ backgroundColor: t.accent, color: t.accentText }}
                >
                  Post
                </button>
              </div>
            </form>
          )}

          {workbook.comments.length === 0 && !composing ? (
            <div className="py-8 flex flex-col items-center justify-center text-center gap-3">
              {/* Friendly geometric discussion illustration matching video */}
              <svg width="160" height="110" viewBox="0 0 160 110" fill="none" aria-hidden="true">
                <rect x="20" y="18" width="52" height="32" rx="14" fill="#EFE4DE" />
                <polygon points="34,48 44,48 32,58" fill="#EFE4DE" />
                <rect x="86" y="34" width="54" height="32" rx="14" fill="#EFE4DE" />
                <polygon points="116,64 126,64 128,74" fill="#EFE4DE" />
                <polygon points="122,18 134,30 120,38" fill="#F2B800" />
                <circle cx="48" cy="76" r="14" fill="#34A853" />
                <circle cx="114" cy="84" r="10" fill="#7EA6E0" />
                <circle cx="80" cy="76" r="9" fill="#D97A5C" />
                <rect x="68" y="88" width="24" height="14" rx="7" fill="#D97A5C" />
              </svg>
              <div className="text-sm font-medium" style={{ color: t.text }}>
                Start a discussion
              </div>
              <button
                type="button"
                onClick={() => setComposing(true)}
                className="px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer"
                style={{ backgroundColor: t.accent, color: t.accentText }}
              >
                Add comment on {activeCellRef}
              </button>
            </div>
          ) : (
            workbook.comments.map((cm) => (
              <div
                key={cm.id}
                className="rounded-2xl p-3.5 space-y-1.5 border"
                style={{
                  backgroundColor: t.surfaceHigh,
                  borderColor: cm.resolved ? t.border : t.accent + '44',
                  opacity: cm.resolved ? 0.65 : 1,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToRef(cm.cellRef);
                        onClose();
                      }}
                      className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full cursor-pointer"
                      style={{ backgroundColor: t.accent, color: t.accentText }}
                    >
                      {cm.cellRef}
                    </button>
                    <span className="text-xs font-semibold">{cm.author}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => onToggleResolve(cm.id)}
                      className="cursor-pointer font-medium"
                      style={{ color: cm.resolved ? t.accent : t.muted }}
                    >
                      {cm.resolved ? 'Reopen' : 'Resolve'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteComment(cm.id)}
                      className="cursor-pointer text-rose-400"
                    >
                      <i className="fa-solid fa-trash text-[11px]" />
                    </button>
                  </div>
                </div>
                <p className={`text-sm ${cm.resolved ? 'line-through' : ''}`}>{cm.text}</p>
                <div className="text-[10px]" style={{ color: t.muted }}>
                  {new Date(cm.createdAt).toLocaleString()}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/* ── FORMAT BOTTOM SHEET (Exact Layout from Video) ── */
export function FormatSheet({
  open,
  onClose,
  style,
  onPatchStyle,
  onClearStyle,
  onToggleMerge,
  isMerged,
  onOpenConditional,
  conditionalCount,
  t,
}: {
  open: boolean;
  onClose: () => void;
  style: SheetCellStyle;
  onPatchStyle: (patch: Partial<SheetCellStyle>) => void;
  onClearStyle: () => void;
  onToggleMerge: () => void;
  isMerged: boolean;
  onOpenConditional: () => void;
  conditionalCount: number;
  t: SheetThemeTokens;
}) {
  const [colorTarget, setColorTarget] = useState<'text' | 'fill' | null>(null);
  const [showNumMenu, setShowNumMenu] = useState(false);
  const [showBorders, setShowBorders] = useState(false);

  if (!open) return null;

  const fontSize = style.fontSize || 10;
  const numFmtOptions: { id: SheetNumberFormat; label: string }[] = [
    { id: 'auto', label: 'Automatic' },
    { id: 'text', label: 'Plain text' },
    { id: 'number', label: 'Number' },
    { id: 'percent', label: 'Percent' },
    { id: 'currency', label: 'Currency' },
    { id: 'accounting', label: 'Accounting' },
    { id: 'date', label: 'Date' },
  ];

  const iconBtnStyle = (active: boolean) => ({
    backgroundColor: active ? t.accent : 'transparent',
    color: active ? t.accentText : t.text,
  });

  return (
    <div className="fixed inset-0 z-[1400] flex items-end justify-center bg-black/45" onClick={onClose}>
      <div
        className="w-full max-w-xl rounded-t-3xl shadow-2xl max-h-[68vh] flex flex-col overflow-hidden"
        style={{ backgroundColor: t.surface, color: t.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full" style={{ backgroundColor: t.muted, opacity: 0.5 }} />
        </div>
        <div className="flex items-center justify-between px-5 py-2 border-b" style={{ borderColor: t.border }}>
          <span className="text-base font-medium">Format</span>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-base" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-sm">
          {/* Font Family & Size */}
          <div className="flex items-center justify-between gap-3">
            <select
              value={style.fontFamily || 'Arial'}
              onChange={(e) => onPatchStyle({ fontFamily: e.target.value })}
              className="flex-1 rounded-xl px-3 py-2 text-sm outline-none cursor-pointer"
              style={{ backgroundColor: t.surfaceHigh, color: t.text }}
            >
              {SHEET_FONT_FAMILIES.map((f) => (
                <option key={f} value={f} style={{ fontFamily: f }}>
                  {f}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onPatchStyle({ fontSize: Math.max(7, fontSize - 1) })}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer font-bold"
                style={{ backgroundColor: t.surfaceHigh }}
              >
                −
              </button>
              <span className="w-6 text-center font-mono text-sm">{fontSize}</span>
              <button
                type="button"
                onClick={() => onPatchStyle({ fontSize: Math.min(36, fontSize + 1) })}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer font-bold"
                style={{ backgroundColor: t.surfaceHigh }}
              >
                +
              </button>
            </div>
          </div>

          {/* B I U S Row */}
          <div className="grid grid-cols-4 gap-2">
            <button
              type="button"
              onClick={() => onPatchStyle({ bold: !style.bold })}
              className="py-2 rounded-xl font-black text-base cursor-pointer"
              style={iconBtnStyle(Boolean(style.bold))}
            >
              B
            </button>
            <button
              type="button"
              onClick={() => onPatchStyle({ italic: !style.italic })}
              className="py-2 rounded-xl italic font-serif text-base cursor-pointer"
              style={iconBtnStyle(Boolean(style.italic))}
            >
              I
            </button>
            <button
              type="button"
              onClick={() => onPatchStyle({ underline: !style.underline })}
              className="py-2 rounded-xl underline text-base cursor-pointer"
              style={iconBtnStyle(Boolean(style.underline))}
            >
              U
            </button>
            <button
              type="button"
              onClick={() => onPatchStyle({ strikethrough: !style.strikethrough })}
              className="py-2 rounded-xl line-through text-base cursor-pointer"
              style={iconBtnStyle(Boolean(style.strikethrough))}
            >
              S
            </button>
          </div>

          {/* Text & Fill Color Swatch Pills (Matches Video Exactly) */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setColorTarget((c) => (c === 'text' ? null : 'text'))}
              className="flex items-center justify-between px-4 py-2 rounded-full cursor-pointer border"
              style={{
                backgroundColor: t.surfaceHigh,
                borderColor: colorTarget === 'text' ? t.accent : t.border,
              }}
            >
              <span className="text-xs font-medium">Text</span>
              <span
                className="w-6 h-4 rounded-full border"
                style={{
                  backgroundColor: style.textColor || (t.isDark ? '#F3E6DE' : '#1D1714'),
                  borderColor: t.border,
                }}
              />
            </button>
            <button
              type="button"
              onClick={() => setColorTarget((c) => (c === 'fill' ? null : 'fill'))}
              className="flex items-center justify-between px-4 py-2 rounded-full cursor-pointer border"
              style={{
                backgroundColor: t.surfaceHigh,
                borderColor: colorTarget === 'fill' ? t.accent : t.border,
              }}
            >
              <span className="text-xs font-medium">Fill</span>
              <span
                className="w-6 h-4 rounded-full border"
                style={{
                  backgroundColor: style.fillColor || (t.isDark ? '#000000' : '#FFFFFF'),
                  borderColor: t.border,
                }}
              />
            </button>
          </div>

          {colorTarget && (
            <div className="p-3 rounded-2xl space-y-2" style={{ backgroundColor: t.surfaceHigh }}>
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: t.muted }}>
                  Choose {colorTarget === 'text' ? 'text' : 'fill'} color
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onPatchStyle(colorTarget === 'text' ? { textColor: undefined } : { fillColor: undefined });
                    setColorTarget(null);
                  }}
                  className="font-semibold cursor-pointer"
                  style={{ color: t.accent }}
                >
                  Reset
                </button>
              </div>
              <div className="grid grid-cols-6 gap-2">
                {MATERIAL_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => {
                      onPatchStyle(colorTarget === 'text' ? { textColor: hex } : { fillColor: hex });
                      setColorTarget(null);
                    }}
                    className="h-7 rounded-lg border cursor-pointer"
                    style={{ backgroundColor: hex, borderColor: t.border }}
                    title={hex}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Horizontal & Vertical Alignment */}
          <div className="grid grid-cols-6 gap-1.5">
            {([
              { id: 'left', icon: 'fa-align-left' },
              { id: 'center', icon: 'fa-align-center' },
              { id: 'right', icon: 'fa-align-right' },
            ] as const).map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => onPatchStyle({ align: a.id })}
                className="py-2 rounded-xl cursor-pointer"
                style={iconBtnStyle((style.align || 'left') === a.id)}
              >
                <i className={`fa-solid ${a.icon} text-xs`} />
              </button>
            ))}
            {([
              { id: 'top', label: 'Top' },
              { id: 'middle', label: 'Mid' },
              { id: 'bottom', label: 'Bot' },
            ] as const).map((va) => (
              <button
                key={va.id}
                type="button"
                onClick={() => onPatchStyle({ vAlign: va.id })}
                className="py-2 rounded-xl text-[11px] font-semibold cursor-pointer"
                style={iconBtnStyle((style.vAlign || 'middle') === va.id)}
              >
                {va.label}
              </button>
            ))}
          </div>

          {/* Wrap / Merge / Borders */}
          <div className="grid grid-cols-5 gap-1.5">
            {([
              { id: 'overflow', label: 'Flow' },
              { id: 'wrap', label: 'Wrap' },
              { id: 'clip', label: 'Clip' },
            ] as const).map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => onPatchStyle({ wrap: w.id })}
                className="py-2 rounded-xl text-[11px] font-semibold cursor-pointer"
                style={iconBtnStyle((style.wrap || 'clip') === w.id)}
              >
                {w.label}
              </button>
            ))}
            <button
              type="button"
              onClick={onToggleMerge}
              className="py-2 rounded-xl text-[11px] font-semibold cursor-pointer"
              style={iconBtnStyle(isMerged)}
              title="Merge / Unmerge selected cells"
            >
              {isMerged ? 'Unmerge' : 'Merge'}
            </button>
            <button
              type="button"
              onClick={() => setShowBorders((v) => !v)}
              className="py-2 rounded-xl text-[11px] font-semibold cursor-pointer"
              style={iconBtnStyle(Boolean(style.border && style.border !== 'none'))}
            >
              Borders
            </button>
          </div>

          {showBorders && (
            <div className="grid grid-cols-4 gap-1.5 p-2 rounded-xl" style={{ backgroundColor: t.surfaceHigh }}>
              {(['none', 'all', 'outer', 'top', 'bottom', 'left', 'right'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    onPatchStyle({ border: b });
                    setShowBorders(false);
                  }}
                  className="py-1.5 rounded-lg text-[11px] capitalize font-semibold cursor-pointer"
                  style={iconBtnStyle((style.border || 'none') === b)}
                >
                  {b}
                </button>
              ))}
            </div>
          )}

          {/* Number Format Strip: $  %  .0  .00  123 */}
          <div className="grid grid-cols-5 gap-1.5 pt-1 border-t" style={{ borderColor: t.border }}>
            <button
              type="button"
              onClick={() => onPatchStyle({ numberFormat: 'currency' })}
              className="py-2 rounded-xl font-bold text-sm cursor-pointer"
              style={iconBtnStyle(style.numberFormat === 'currency')}
            >
              $
            </button>
            <button
              type="button"
              onClick={() => onPatchStyle({ numberFormat: 'percent' })}
              className="py-2 rounded-xl font-bold text-sm cursor-pointer"
              style={iconBtnStyle(style.numberFormat === 'percent')}
            >
              %
            </button>
            <button
              type="button"
              onClick={() =>
                onPatchStyle({
                  decimals: Math.max(0, (style.decimals ?? 2) - 1),
                })
              }
              className="py-2 rounded-xl font-mono text-xs cursor-pointer"
              style={{ color: t.text }}
              title="Decrease decimals"
            >
              .0←
            </button>
            <button
              type="button"
              onClick={() =>
                onPatchStyle({
                  decimals: Math.min(6, (style.decimals ?? 2) + 1),
                })
              }
              className="py-2 rounded-xl font-mono text-xs cursor-pointer"
              style={{ color: t.text }}
              title="Increase decimals"
            >
              .00→
            </button>
            <button
              type="button"
              onClick={() => setShowNumMenu((v) => !v)}
              className="py-2 rounded-xl font-mono text-xs font-bold cursor-pointer"
              style={iconBtnStyle(showNumMenu)}
            >
              123
            </button>
          </div>

          {showNumMenu && (
            <div className="grid grid-cols-2 gap-1.5 p-2 rounded-xl" style={{ backgroundColor: t.surfaceHigh }}>
              {numFmtOptions.map((nf) => (
                <button
                  key={nf.id}
                  type="button"
                  onClick={() => {
                    onPatchStyle({ numberFormat: nf.id });
                    setShowNumMenu(false);
                  }}
                  className="py-1.5 px-3 rounded-lg text-left text-xs font-semibold cursor-pointer"
                  style={iconBtnStyle((style.numberFormat || 'auto') === nf.id)}
                >
                  {nf.label}
                </button>
              ))}
            </div>
          )}

          {/* Conditional Formatting row */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenConditional();
            }}
            className="w-full flex items-center justify-between py-2.5 px-1 border-t cursor-pointer"
            style={{ borderColor: t.border }}
          >
            <span className="text-sm">Conditional formatting</span>
            <span className="text-xs flex items-center gap-2" style={{ color: t.muted }}>
              {conditionalCount} {conditionalCount === 1 ? 'rule' : 'rules'}
              <i className="fa-solid fa-chevron-right text-[10px]" />
            </span>
          </button>

          {/* Clear formatting */}
          <button
            type="button"
            onClick={() => {
              onClearStyle();
              onClose();
            }}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-full text-xs font-semibold border cursor-pointer"
            style={{ borderColor: t.border, color: t.accent }}
          >
            <i className="fa-solid fa-eraser" />
            Clear formatting
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── INSERT BOTTOM SHEET (Exact Items from Video) ── */
export function InsertSheet({
  open,
  onClose,
  onAction,
  t,
}: {
  open: boolean;
  onClose: () => void;
  onAction: (
    action: 'comment' | 'link' | 'chart' | 'image' | 'row_above' | 'row_below' | 'col_left' | 'col_right' | 'del_row' | 'del_col'
  ) => void;
  t: SheetThemeTokens;
}) {
  if (!open) return null;

  const items: { id: Parameters<typeof onAction>[0]; icon: string; label: string }[] = [
    { id: 'comment', icon: 'fa-regular fa-comment-dots', label: 'Comment' },
    { id: 'link', icon: 'fa-solid fa-link', label: 'Link' },
    { id: 'chart', icon: 'fa-solid fa-chart-column', label: 'Chart' },
    { id: 'image', icon: 'fa-regular fa-image', label: 'Image' },
    { id: 'row_above', icon: 'fa-solid fa-arrow-up-from-bracket', label: 'Insert 1 row above' },
    { id: 'row_below', icon: 'fa-solid fa-arrow-down-short-wide', label: 'Insert 1 row below' },
    { id: 'col_left', icon: 'fa-solid fa-arrow-left-long', label: 'Insert 1 column left' },
    { id: 'col_right', icon: 'fa-solid fa-arrow-right-long', label: 'Insert 1 column right' },
    { id: 'del_row', icon: 'fa-solid fa-trash-can', label: 'Delete row' },
    { id: 'del_col', icon: 'fa-solid fa-table-columns', label: 'Delete column' },
  ];

  return (
    <div className="fixed inset-0 z-[1400] flex items-end justify-center bg-black/45" onClick={onClose}>
      <div
        className="w-full max-w-xl rounded-t-3xl shadow-2xl max-h-[65vh] flex flex-col overflow-hidden"
        style={{ backgroundColor: t.surface, color: t.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full" style={{ backgroundColor: t.muted, opacity: 0.5 }} />
        </div>
        <div className="px-5 py-2.5 text-base font-medium border-b" style={{ borderColor: t.border }}>
          Insert
        </div>
        <div className="flex-1 overflow-y-auto py-1">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onAction(item.id);
                onClose();
              }}
              className="w-full flex items-center gap-4 px-5 py-3 text-sm text-left hover:opacity-80 cursor-pointer"
              style={{ color: item.id.startsWith('del_') ? '#F08A8A' : t.text }}
            >
              <i className={`${item.icon} w-5 text-center`} style={{ color: item.id.startsWith('del_') ? '#F08A8A' : t.muted }} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── NAMED RANGES BOTTOM SHEET ── */
export function NamedRangesSheet({
  open,
  onClose,
  workbook,
  activeSheetId,
  selectionRange,
  onAdd,
  onDelete,
  onJump,
  t,
}: {
  open: boolean;
  onClose: () => void;
  workbook: SheetWorkbook;
  activeSheetId: string;
  selectionRange: string;
  onAdd: (name: string, range: string) => void;
  onDelete: (id: string) => void;
  onJump: (nr: SheetNamedRange) => void;
  t: SheetThemeTokens;
}) {
  const [name, setName] = useState('');
  const [range, setRange] = useState(selectionRange);

  if (!open) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = name.trim().replace(/[^A-Za-z0-9_]/g, '_');
    if (!cleaned || !range.trim()) return;
    onAdd(cleaned, range.trim().toUpperCase());
    setName('');
  };

  return (
    <div className="fixed inset-0 z-[1400] flex items-end justify-center bg-black/45" onClick={onClose}>
      <div
        className="w-full max-w-xl rounded-t-3xl shadow-2xl max-h-[60vh] flex flex-col overflow-hidden"
        style={{ backgroundColor: t.surface, color: t.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: t.border }}>
          <div className="flex items-center gap-3">
            <button type="button" onClick={onClose} className="cursor-pointer">
              <i className="fa-solid fa-xmark" />
            </button>
            <span className="text-base font-medium">Named ranges</span>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Range name (e.g. SalesQ1)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="flex-1 min-w-[130px] rounded-xl px-3 py-2 text-xs outline-none"
              style={{ backgroundColor: t.surfaceHigh, color: t.text }}
            />
            <input
              type="text"
              placeholder="A1:D10"
              value={range || selectionRange}
              onChange={(e) => setRange(e.target.value)}
              className="w-24 rounded-xl px-3 py-2 text-xs font-mono outline-none"
              style={{ backgroundColor: t.surfaceHigh, color: t.text }}
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-full text-xs font-bold cursor-pointer"
              style={{ backgroundColor: t.accent, color: t.accentText }}
            >
              Add
            </button>
          </form>

          {workbook.namedRanges.length === 0 ? (
            <div className="py-8 text-center text-sm" style={{ color: t.muted }}>
              No named ranges in this document
            </div>
          ) : (
            <div className="space-y-2">
              {workbook.namedRanges.map((nr) => (
                <div
                  key={nr.id}
                  className="flex items-center justify-between px-3.5 py-2.5 rounded-xl"
                  style={{ backgroundColor: t.surfaceHigh }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onJump(nr);
                      onClose();
                    }}
                    className="text-left flex-1 cursor-pointer"
                  >
                    <div className="text-sm font-semibold">{nr.name}</div>
                    <div className="text-xs font-mono" style={{ color: t.muted }}>
                      {nr.range} {nr.sheetId === activeSheetId ? '' : '(other sheet)'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(nr.id)}
                    className="text-rose-400 p-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-trash text-xs" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── ACCESSIBILITY SETTINGS FULL MODAL (Exact Match to Video) ── */
export function AccessibilityModal({
  open,
  onClose,
  settings,
  onChange,
  t,
}: {
  open: boolean;
  onClose: () => void;
  settings: SheetAccessibilitySettings;
  onChange: (next: SheetAccessibilitySettings) => void;
  t: SheetThemeTokens;
}) {
  if (!open) return null;

  const toggle = (key: keyof SheetAccessibilitySettings) =>
    onChange({ ...settings, [key]: !settings[key] });

  return (
    <div className="fixed inset-0 z-[1450] flex flex-col" style={{ backgroundColor: t.bg, color: t.text }}>
      <div className="flex items-center gap-4 px-4 py-3.5 border-b" style={{ backgroundColor: t.surface, borderColor: t.border }}>
        <button type="button" onClick={onClose} className="w-8 h-8 flex items-center justify-center cursor-pointer">
          <i className="fa-solid fa-xmark text-lg" />
        </button>
        <span className="text-base font-medium">Accessibility settings</span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5 max-w-xl w-full mx-auto">
        <div
          className="flex items-center justify-between px-4 py-3.5 rounded-full"
          style={{ backgroundColor: t.surfaceHigh }}
        >
          <span className="text-sm font-medium">Read formatting properties</span>
          <MaterialToggle
            checked={settings.readFormattingProps}
            onChange={() => toggle('readFormattingProps')}
            t={t}
            label="Read formatting properties"
          />
        </div>

        <div className="space-y-4 px-2">
          <div className="text-xs font-medium" style={{ color: t.accent }}>
            Choose which properties are announced:
          </div>
          {([
            ['textFormatting', 'Text formatting'],
            ['cellFormatting', 'Cell formatting'],
            ['numberFormatting', 'Number formatting'],
            ['readFonts', 'Read fonts'],
          ] as const).map(([key, label]) => (
            <div key={key} className="flex items-center justify-between py-1">
              <span className="text-sm">{label}</span>
              <MaterialToggle
                checked={settings[key]}
                onChange={() => toggle(key)}
                t={t}
                label={label}
              />
            </div>
          ))}
        </div>

        <div className="pt-3 border-t space-y-2 px-2" style={{ borderColor: t.border }}>
          <div className="flex items-center justify-between py-1">
            <span className="text-sm">Read collaborator changes</span>
            <MaterialToggle
              checked={settings.readCollabChanges}
              onChange={() => toggle('readCollabChanges')}
              t={t}
              label="Read collaborator changes"
            />
          </div>
          <p className="text-xs leading-relaxed" style={{ color: t.muted }}>
            Turn on collaborator announcements to read out content changes made by other editors.
          </p>
        </div>
      </div>
    </div>
  );
}

/* ── DATA VALIDATION MODAL ── */
export function DataValidationModal({
  open,
  onClose,
  rangeDefault,
  validations,
  onAdd,
  onDelete,
  t,
}: {
  open: boolean;
  onClose: () => void;
  rangeDefault: string;
  validations: SheetDataValidation[];
  onAdd: (v: Omit<SheetDataValidation, 'id'>) => void;
  onDelete: (id: string) => void;
  t: SheetThemeTokens;
}) {
  const [range, setRange] = useState(rangeDefault);
  const [type, setType] = useState<SheetDataValidation['type']>('list');
  const [optionsText, setOptionsText] = useState('Approved, Pending, Rejected');
  const [minVal, setMinVal] = useState('0');
  const [maxVal, setMaxVal] = useState('1000');

  if (!open) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onAdd({
      range: (range || rangeDefault).toUpperCase(),
      type,
      options: type === 'list' ? optionsText.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      min: type === 'number' ? Number(minVal) : undefined,
      max: type === 'number' ? Number(maxVal) : undefined,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[1450] flex items-center justify-center bg-black/55 p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-3xl p-5 space-y-4 shadow-2xl"
        style={{ backgroundColor: t.surface, color: t.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-base font-medium">Data validation</div>
        <form onSubmit={submit} className="space-y-3 text-xs">
          <div>
            <label className="block mb-1" style={{ color: t.muted }}>Cell or range</label>
            <input
              type="text"
              value={range}
              onChange={(e) => setRange(e.target.value)}
              placeholder={rangeDefault}
              className="w-full rounded-xl px-3 py-2 font-mono outline-none"
              style={{ backgroundColor: t.surfaceHigh, color: t.text }}
            />
          </div>
          <div>
            <label className="block mb-1" style={{ color: t.muted }}>Criteria</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as SheetDataValidation['type'])}
              className="w-full rounded-xl px-3 py-2 outline-none"
              style={{ backgroundColor: t.surfaceHigh, color: t.text }}
            >
              <option value="list">List of items (dropdown)</option>
              <option value="number">Number range</option>
              <option value="checkbox">Checkbox (TRUE/FALSE)</option>
              <option value="not_empty">Must not be empty</option>
            </select>
          </div>
          {type === 'list' && (
            <input
              type="text"
              value={optionsText}
              onChange={(e) => setOptionsText(e.target.value)}
              placeholder="Item 1, Item 2, Item 3"
              className="w-full rounded-xl px-3 py-2 outline-none"
              style={{ backgroundColor: t.surfaceHigh, color: t.text }}
            />
          )}
          {type === 'number' && (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                value={minVal}
                onChange={(e) => setMinVal(e.target.value)}
                placeholder="Min"
                className="rounded-xl px-3 py-2 outline-none"
                style={{ backgroundColor: t.surfaceHigh, color: t.text }}
              />
              <input
                type="number"
                value={maxVal}
                onChange={(e) => setMaxVal(e.target.value)}
                placeholder="Max"
                className="rounded-xl px-3 py-2 outline-none"
                style={{ backgroundColor: t.surfaceHigh, color: t.text }}
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-full cursor-pointer" style={{ color: t.muted }}>
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-full font-bold cursor-pointer"
              style={{ backgroundColor: t.accent, color: t.accentText }}
            >
              Save rule
            </button>
          </div>
        </form>

        {validations.length > 0 && (
          <div className="pt-3 border-t space-y-1.5 max-h-32 overflow-y-auto" style={{ borderColor: t.border }}>
            {validations.map((v) => (
              <div key={v.id} className="flex items-center justify-between text-xs px-2 py-1.5 rounded-lg" style={{ backgroundColor: t.surfaceHigh }}>
                <span>
                  <strong className="font-mono">{v.range}</strong> · {v.type}
                </span>
                <button type="button" onClick={() => onDelete(v.id)} className="text-rose-400 cursor-pointer">
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── CONDITIONAL FORMATTING MODAL ── */
export function ConditionalFormatModal({
  open,
  onClose,
  rangeDefault,
  rules,
  onAdd,
  onDelete,
  t,
}: {
  open: boolean;
  onClose: () => void;
  rangeDefault: string;
  rules: SheetConditionalRule[];
  onAdd: (r: Omit<SheetConditionalRule, 'id'>) => void;
  onDelete: (id: string) => void;
  t: SheetThemeTokens;
}) {
  const [range, setRange] = useState(rangeDefault);
  const [op, setOp] = useState<SheetConditionalRule['op']>('gt');
  const [value, setValue] = useState('0');
  const [fillColor, setFillColor] = useState('#1F3A34');
  const [textColor, setTextColor] = useState('#6EE7B7');

  if (!open) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onAdd({ range: (range || rangeDefault).toUpperCase(), op, value, fillColor, textColor });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[1450] flex items-center justify-center bg-black/55 p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-3xl p-5 space-y-4 shadow-2xl"
        style={{ backgroundColor: t.surface, color: t.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-base font-medium">Conditional formatting</div>
        <form onSubmit={submit} className="space-y-3 text-xs">
          <input
            type="text"
            value={range}
            onChange={(e) => setRange(e.target.value)}
            placeholder="Range e.g. B2:B20"
            className="w-full rounded-xl px-3 py-2 font-mono outline-none"
            style={{ backgroundColor: t.surfaceHigh, color: t.text }}
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={op}
              onChange={(e) => setOp(e.target.value as SheetConditionalRule['op'])}
              className="rounded-xl px-3 py-2 outline-none"
              style={{ backgroundColor: t.surfaceHigh, color: t.text }}
            >
              <option value="gt">Greater than</option>
              <option value="lt">Less than</option>
              <option value="eq">Equals</option>
              <option value="neq">Not equal to</option>
              <option value="contains">Text contains</option>
              <option value="not_empty">Is not empty</option>
            </select>
            {op !== 'not_empty' && (
              <input
                type="text"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="Value"
                className="rounded-xl px-3 py-2 outline-none"
                style={{ backgroundColor: t.surfaceHigh, color: t.text }}
              />
            )}
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2">
              <span style={{ color: t.muted }}>Fill</span>
              <input type="color" value={fillColor} onChange={(e) => setFillColor(e.target.value)} />
            </label>
            <label className="flex items-center gap-2">
              <span style={{ color: t.muted }}>Text</span>
              <input type="color" value={textColor} onChange={(e) => setTextColor(e.target.value)} />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-full cursor-pointer" style={{ color: t.muted }}>
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-full font-bold cursor-pointer"
              style={{ backgroundColor: t.accent, color: t.accentText }}
            >
              Add rule
            </button>
          </div>
        </form>

        {rules.length > 0 && (
          <div className="pt-2 border-t space-y-1.5 max-h-32 overflow-y-auto" style={{ borderColor: t.border }}>
            {rules.map((r) => (
              <div key={r.id} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg" style={{ backgroundColor: r.fillColor, color: r.textColor }}>
                <span className="font-mono">{r.range}: {r.op} {r.value}</span>
                <button type="button" onClick={() => onDelete(r.id)} className="font-bold cursor-pointer">×</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── INSTANT SVG CHART PREVIEW MODAL ── */
export function QuickChartModal({
  open,
  onClose,
  sheet,
  workbook,
  t,
}: {
  open: boolean;
  onClose: () => void;
  sheet: SheetTabData;
  workbook: SheetWorkbook;
  t: SheetThemeTokens;
}) {
  const [chartKind, setChartKind] = useState<'bar' | 'line' | 'pie'>('bar');

  const chartData = useMemo(() => {
    const evalMap = evaluateSheet(sheet, workbook.namedRanges);
    const items: { label: string; value: number }[] = [];
    for (let r = 1; r < Math.min(sheet.rowCount, 40); r++) {
      const lbl = String(evalMap.get(`${r}:0`) ?? sheet.cells[`${r}:0`] ?? '').trim();
      const rawV = evalMap.get(`${r}:1`) ?? sheet.cells[`${r}:1`];
      const num = typeof rawV === 'number' ? rawV : Number(String(rawV ?? '').replace(/,/g, ''));
      if (lbl && !Number.isNaN(num) && Number.isFinite(num)) {
        items.push({ label: lbl.slice(0, 12), value: num });
      } else {
        // Fallback: try last numeric cell in row
        for (let c = 2; c < Math.min(sheet.colCount, 12); c++) {
          const rv = evalMap.get(`${r}:${c}`) ?? sheet.cells[`${r}:${c}`];
          const nv = typeof rv === 'number' ? rv : Number(String(rv ?? '').replace(/,/g, ''));
          if (lbl && rv !== undefined && rv !== '' && !Number.isNaN(nv) && Number.isFinite(nv)) {
            items.push({ label: lbl.slice(0, 12), value: nv });
            break;
          }
        }
      }
      if (items.length >= 12) break;
    }
    return items;
  }, [sheet, workbook.namedRanges]);

  if (!open) return null;

  const maxVal = Math.max(1, ...chartData.map((d) => Math.abs(d.value)));
  const colors = ['#F2B8A0', '#10B981', '#3B82F6', '#E9C46A', '#EC4899', '#8B5CF6', '#06B6D4', '#E07A5F'];

  return (
    <div className="fixed inset-0 z-[1450] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-3xl p-5 space-y-4 shadow-2xl"
        style={{ backgroundColor: t.surface, color: t.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="text-base font-medium">Chart · {sheet.name}</div>
          <div className="flex items-center gap-1.5">
            {(['bar', 'line', 'pie'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setChartKind(k)}
                className="px-3 py-1 rounded-full text-xs capitalize font-semibold cursor-pointer"
                style={{
                  backgroundColor: chartKind === k ? t.accent : t.surfaceHigh,
                  color: chartKind === k ? t.accentText : t.text,
                }}
              >
                {k}
              </button>
            ))}
            <button type="button" onClick={onClose} className="ml-2 cursor-pointer">
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
        </div>

        {chartData.length === 0 ? (
          <div className="py-12 text-center text-sm" style={{ color: t.muted }}>
            Add labels in column A and numbers in column B (starting row 2) to generate a live chart.
          </div>
        ) : chartKind === 'bar' ? (
          <div className="h-56 flex items-end justify-around gap-2 pt-4 pb-2 px-2 rounded-2xl" style={{ backgroundColor: t.bg }}>
            {chartData.map((d, idx) => (
              <div key={idx} className="flex-1 flex flex-col items-center justify-end h-full gap-1 min-w-0">
                <span className="text-[9px] font-mono" style={{ color: t.muted }}>
                  {d.value.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                </span>
                <div
                  className="w-full max-w-[34px] rounded-t-lg transition-all"
                  style={{
                    height: `${Math.max(4, (Math.abs(d.value) / maxVal) * 78)}%`,
                    backgroundColor: colors[idx % colors.length],
                  }}
                />
                <span className="text-[9px] truncate max-w-full" style={{ color: t.text }}>
                  {d.label}
                </span>
              </div>
            ))}
          </div>
        ) : chartKind === 'line' ? (
          <div className="p-3 rounded-2xl" style={{ backgroundColor: t.bg }}>
            <svg viewBox="0 0 360 180" className="w-full h-52">
              <polyline
                fill="none"
                stroke={t.accent}
                strokeWidth="3"
                points={chartData
                  .map((d, i) => {
                    const x = chartData.length === 1 ? 180 : 24 + (i / (chartData.length - 1)) * 312;
                    const y = 148 - (Math.abs(d.value) / maxVal) * 120;
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
              {chartData.map((d, i) => {
                const x = chartData.length === 1 ? 180 : 24 + (i / (chartData.length - 1)) * 312;
                const y = 148 - (Math.abs(d.value) / maxVal) * 120;
                return (
                  <g key={i}>
                    <circle cx={x} cy={y} r="4" fill={colors[i % colors.length]} />
                    <text x={x} y={170} fontSize="9" fill={t.muted} textAnchor="middle">
                      {d.label.slice(0, 6)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-4 p-4 rounded-2xl" style={{ backgroundColor: t.bg }}>
            <svg viewBox="0 0 120 120" className="w-40 h-40">
              {(() => {
                const total = Math.max(1, chartData.reduce((s, d) => s + Math.abs(d.value), 0));
                let acc = 0;
                return chartData.map((d, i) => {
                  const pct = Math.abs(d.value) / total;
                  const a1 = acc * Math.PI * 2 - Math.PI / 2;
                  acc += pct;
                  const a2 = acc * Math.PI * 2 - Math.PI / 2;
                  const x1 = 60 + 50 * Math.cos(a1);
                  const y1 = 60 + 50 * Math.sin(a1);
                  const x2 = 60 + 50 * Math.cos(a2);
                  const y2 = 60 + 50 * Math.sin(a2);
                  const large = pct > 0.5 ? 1 : 0;
                  return (
                    <path
                      key={i}
                      d={`M60,60 L${x1},${y1} A50,50 0 ${large},1 ${x2},${y2} Z`}
                      fill={colors[i % colors.length]}
                    />
                  );
                });
              })()}
            </svg>
            <div className="space-y-1 text-xs">
              {chartData.map((d, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: colors[i % colors.length] }} />
                  <span>{d.label}: <strong>{d.value.toLocaleString()}</strong></span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── SELECT CELL OR RANGE DIALOG (Exact Match to Video) ── */
export function SelectRangeDialog({
  open,
  defaultValue,
  onClose,
  onConfirm,
  t,
}: {
  open: boolean;
  defaultValue: string;
  onClose: () => void;
  onConfirm: (rangeStr: string) => void;
  t: SheetThemeTokens;
}) {
  const [val, setVal] = useState(defaultValue);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[1450] flex items-center justify-center bg-black/55 p-4" onClick={onClose}>
      <div
        className="w-full max-w-xs rounded-3xl p-5 space-y-4 shadow-2xl"
        style={{ backgroundColor: t.surface, color: t.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-lg font-normal">Select cell or range</div>
        <div>
          <label className="text-[11px] block mb-1" style={{ color: t.accent }}>
            Enter a cell or range
          </label>
          <input
            type="text"
            autoFocus
            value={val}
            onChange={(e) => setVal(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onConfirm(val || defaultValue);
                onClose();
              }
            }}
            placeholder={formatRange(0, 0, 0, 0)}
            className="w-full rounded-lg px-3 py-2.5 text-sm font-mono outline-none border-2"
            style={{ backgroundColor: t.surfaceHigh, color: t.text, borderColor: t.accent }}
          />
        </div>
        <div className="flex justify-end gap-4 text-sm font-medium" style={{ color: t.accent }}>
          <button type="button" onClick={onClose} className="cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm(val || defaultValue);
              onClose();
            }}
            className="cursor-pointer"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── DETAILS MODAL ── */
export function SheetDetailsModal({
  open,
  onClose,
  workbook,
  activeSheet,
  t,
}: {
  open: boolean;
  onClose: () => void;
  workbook: SheetWorkbook;
  activeSheet: SheetTabData;
  t: SheetThemeTokens;
}) {
  if (!open) return null;
  const filled = Object.keys(activeSheet.cells).length;
  const formulas = Object.values(activeSheet.cells).filter(
    (v) => typeof v === 'string' && v.trim().startsWith('=')
  ).length;

  return (
    <div className="fixed inset-0 z-[1450] flex items-center justify-center bg-black/55 p-4" onClick={onClose}>
      <div
        className="w-full max-w-sm rounded-3xl p-5 space-y-3 shadow-2xl"
        style={{ backgroundColor: t.surface, color: t.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <span className="text-base font-medium">Details</span>
          <button type="button" onClick={onClose} className="cursor-pointer">
            <i className="fa-solid fa-xmark" />
          </button>
        </div>
        <div className="space-y-2 text-xs">
          <div className="flex justify-between py-1.5 border-b" style={{ borderColor: t.border }}>
            <span style={{ color: t.muted }}>Title</span>
            <span className="font-semibold truncate max-w-[180px]">{workbook.title}</span>
          </div>
          <div className="flex justify-between py-1.5 border-b" style={{ borderColor: t.border }}>
            <span style={{ color: t.muted }}>Sheets</span>
            <span>{workbook.sheets.length}</span>
          </div>
          <div className="flex justify-between py-1.5 border-b" style={{ borderColor: t.border }}>
            <span style={{ color: t.muted }}>Grid size ({activeSheet.name})</span>
            <span>{activeSheet.rowCount} rows × {colToLetter(activeSheet.colCount - 1)} ({activeSheet.colCount} cols)</span>
          </div>
          <div className="flex justify-between py-1.5 border-b" style={{ borderColor: t.border }}>
            <span style={{ color: t.muted }}>Populated cells</span>
            <span>{filled}</span>
          </div>
          <div className="flex justify-between py-1.5 border-b" style={{ borderColor: t.border }}>
            <span style={{ color: t.muted }}>Formulas</span>
            <span>{formulas}</span>
          </div>
          <div className="flex justify-between py-1.5 border-b" style={{ borderColor: t.border }}>
            <span style={{ color: t.muted }}>Named ranges</span>
            <span>{workbook.namedRanges.length}</span>
          </div>
          <div className="flex justify-between py-1.5 border-b" style={{ borderColor: t.border }}>
            <span style={{ color: t.muted }}>Comments</span>
            <span>{workbook.comments.length}</span>
          </div>
          <div className="flex justify-between py-1.5">
            <span style={{ color: t.muted }}>Last modified</span>
            <span>{new Date(workbook.updatedAt).toLocaleString()}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
