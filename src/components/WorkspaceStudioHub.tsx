import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PptxGenJS from 'pptxgenjs';
import {
  CompanyInfo,
  EventItem,
  MemberProfile,
  SageContextPayload,
} from '../types';
import { playUiChime, streamSageReply } from '../storage';
import {
  getConnectedFolderInfo,
  SAGE_FOLDER_NAME,
  sanitizeFileName,
  saveFileToSageConnect,
  shareFileIfSupported,
} from '../services/deviceFolderStorage';
import ConfirmDeleteModal from './ConfirmDeleteModal';

export type SlideLayout =
  | 'title_data'
  | 'two_column'
  | 'key_metric'
  | 'vs_compare'
  | 'timeline'
  | 'chart_focus';

export type SlideThemeId =
  | 'ocean'
  | 'midnight'
  | 'ivory_gold'
  | 'emerald'
  | 'sunset'
  | 'royal';

export type SlideFontId = 'sans' | 'serif' | 'bold' | 'mono';
export type SlideAnimationId = 'none' | 'fade' | 'slide' | 'zoom';
export type SlideChartKind = 'bar' | 'line' | 'pie';

export interface SlideChartData {
  kind: SlideChartKind;
  title: string;
  labels: string[];
  values: number[];
}

export interface SlideTimelineItem {
  date: string;
  label: string;
}

export interface WorkspaceSlide {
  id: string;
  title: string;
  subtitle?: string;
  body: string;
  leftColumn?: string;
  rightColumn?: string;
  metricValue?: string;
  metricLabel?: string;
  speakerNotes?: string;
  layout: SlideLayout;
  theme: SlideThemeId;
  font: SlideFontId;
  animation: SlideAnimationId;
  accentIcon?: string;
  imageUrl?: string;
  tableRows?: string[][];
  chart?: SlideChartData;
  timeline?: SlideTimelineItem[];
}

export interface WorkspacePresentationDeck {
  id: string;
  title: string;
  updatedAt: string;
  targetMinutes: number;
  aspectRatio: '16:9' | '4:3';
  autoAdvanceSec: number;
  loopSlides: boolean;
  showSlideNumbers: boolean;
  slides: WorkspaceSlide[];
}

interface WorkspaceStudioHubProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  events: EventItem[];
  soundEnabled: boolean;
  getToken: () => Promise<string | null>;
  onBack: () => void;
  onOpenTeams?: () => void;
}

const SLIDE_THEMES: Record<
  SlideThemeId,
  {
    name: string;
    bg: string;
    surface: string;
    text: string;
    muted: string;
    accent: string;
    pptxBg: string;
    pptxText: string;
    pptxAccent: string;
    preview: string;
  }
> = {
  ocean: {
    name: 'Ocean Slate',
    bg: 'linear-gradient(135deg, #f8fbff 0%, #e0f2fe 100%)',
    surface: 'rgba(255,255,255,0.88)',
    text: '#0f172a',
    muted: '#475569',
    accent: '#2563eb',
    pptxBg: 'F1F7FE',
    pptxText: '0F172A',
    pptxAccent: '2563EB',
    preview: 'linear-gradient(135deg, #2563eb, #06b6d4)',
  },
  midnight: {
    name: 'Midnight Onyx',
    bg: 'linear-gradient(135deg, #0b1120 0%, #1e293b 100%)',
    surface: 'rgba(255,255,255,0.08)',
    text: '#f8fafc',
    muted: '#94a3b8',
    accent: '#38bdf8',
    pptxBg: '0F172A',
    pptxText: 'F8FAFC',
    pptxAccent: '38BDF8',
    preview: 'linear-gradient(135deg, #0f172a, #334155)',
  },
  ivory_gold: {
    name: 'Ivory Gold',
    bg: 'linear-gradient(135deg, #fffdf7 0%, #fef3c7 100%)',
    surface: 'rgba(255,255,255,0.88)',
    text: '#1c1917',
    muted: '#78716c',
    accent: '#d97706',
    pptxBg: 'FFFBF0',
    pptxText: '1C1917',
    pptxAccent: 'D97706',
    preview: 'linear-gradient(135deg, #d97706, #f59e0b)',
  },
  emerald: {
    name: 'Emerald Exec',
    bg: 'linear-gradient(135deg, #f0fdf4 0%, #d1fae5 100%)',
    surface: 'rgba(255,255,255,0.86)',
    text: '#064e3b',
    muted: '#047857',
    accent: '#059669',
    pptxBg: 'ECFDF5',
    pptxText: '064E3B',
    pptxAccent: '059669',
    preview: 'linear-gradient(135deg, #059669, #10b981)',
  },
  sunset: {
    name: 'Sunset Coral',
    bg: 'linear-gradient(135deg, #fff7ed 0%, #ffe4e6 100%)',
    surface: 'rgba(255,255,255,0.86)',
    text: '#431407',
    muted: '#9a3412',
    accent: '#ea580c',
    pptxBg: 'FFF4ED',
    pptxText: '431407',
    pptxAccent: 'EA580C',
    preview: 'linear-gradient(135deg, #f97316, #ec4899)',
  },
  royal: {
    name: 'Royal Indigo',
    bg: 'linear-gradient(135deg, #312e81 0%, #4c1d95 100%)',
    surface: 'rgba(255,255,255,0.1)',
    text: '#f5f3ff',
    muted: '#c4b5fd',
    accent: '#a78bfa',
    pptxBg: '312E81',
    pptxText: 'F5F3FF',
    pptxAccent: 'A78BFA',
    preview: 'linear-gradient(135deg, #4f46e5, #9333ea)',
  },
};

const FONT_CLASSES: Record<SlideFontId, { label: string; className: string; pptxFont: string }> = {
  sans: { label: 'Modern Sans', className: 'font-sans', pptxFont: 'Arial' },
  serif: { label: 'Editorial Serif', className: 'font-serif', pptxFont: 'Georgia' },
  bold: { label: 'Impact Bold', className: 'font-sans tracking-tight font-black', pptxFont: 'Calibri' },
  mono: { label: 'Tech Mono', className: 'font-mono', pptxFont: 'Courier New' },
};

const LAYOUT_META: { id: SlideLayout; label: string }[] = [
  { id: 'title_data', label: 'Title + Data' },
  { id: 'two_column', label: '2 Columns' },
  { id: 'key_metric', label: 'Key Metric' },
  { id: 'vs_compare', label: 'VS Compare' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'chart_focus', label: 'Chart Focus' },
];

const ICON_BADGES = [
  'fa-rocket',
  'fa-lightbulb',
  'fa-chart-line',
  'fa-shield-halved',
  'fa-users',
  'fa-bullseye',
  'fa-trophy',
  'fa-globe',
  'fa-coins',
  'fa-handshake',
  'fa-bolt',
  'fa-compass',
];

const CHART_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4'];

function makeSlide(partial?: Partial<WorkspaceSlide>): WorkspaceSlide {
  return {
    id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: partial?.title ?? 'Untitled Slide',
    subtitle: partial?.subtitle ?? '',
    body: partial?.body ?? '',
    leftColumn: partial?.leftColumn ?? '',
    rightColumn: partial?.rightColumn ?? '',
    metricValue: partial?.metricValue ?? '',
    metricLabel: partial?.metricLabel ?? '',
    speakerNotes: partial?.speakerNotes ?? '',
    layout: partial?.layout ?? 'title_data',
    theme: partial?.theme ?? 'ocean',
    font: partial?.font ?? 'sans',
    animation: partial?.animation ?? 'fade',
    accentIcon: partial?.accentIcon,
    imageUrl: partial?.imageUrl,
    tableRows: partial?.tableRows,
    chart: partial?.chart,
    timeline: partial?.timeline,
  };
}

function makeDeck(title: string, initialSlides?: WorkspaceSlide[]): WorkspacePresentationDeck {
  return {
    id: `deck_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    updatedAt: new Date().toISOString(),
    targetMinutes: 5,
    aspectRatio: '16:9',
    autoAdvanceSec: 0,
    loopSlides: false,
    showSlideNumbers: true,
    slides:
      initialSlides && initialSlides.length > 0
        ? initialSlides
        : [
            makeSlide({
              title,
              subtitle: 'Executive Presentation',
              body: 'Tap anywhere to add your key points, or press + to insert images, Excel tables, charts, or calendar timelines.',
              layout: 'title_data',
              theme: 'ocean',
            }),
          ],
  };
}

function parseCsvSimple(text: string): string[][] {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((line) =>
      line
        .split(',')
        .slice(0, 6)
        .map((c) => c.trim().replace(/^"|"$/g, ''))
    );
}

function SlideChartVisual({ chart, textColor }: { chart: SlideChartData; textColor: string }) {
  const maxVal = Math.max(1, ...chart.values.map((v) => Math.abs(v)));
  const total = Math.max(1, chart.values.reduce((a, b) => a + Math.max(0, b), 0));

  if (chart.kind === 'pie') {
    let acc = 0;
    const radius = 38;
    const cx = 50;
    const cy = 50;
    const slices = chart.values.map((val, idx) => {
      const pct = Math.max(0, val) / total;
      const startAngle = acc * 2 * Math.PI - Math.PI / 2;
      acc += pct;
      const endAngle = acc * 2 * Math.PI - Math.PI / 2;
      const x1 = cx + radius * Math.cos(startAngle);
      const y1 = cy + radius * Math.sin(startAngle);
      const x2 = cx + radius * Math.cos(endAngle);
      const y2 = cy + radius * Math.sin(endAngle);
      const largeArc = pct > 0.5 ? 1 : 0;
      const d = `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
      return { d, color: CHART_COLORS[idx % CHART_COLORS.length], label: chart.labels[idx] || `#${idx + 1}`, val };
    });
    return (
      <div className="flex items-center justify-center gap-3 w-full h-full">
        <svg viewBox="0 0 100 100" className="w-24 h-24 sm:w-28 sm:h-28 shrink-0">
          {slices.map((s, idx) => (
            <path key={idx} d={s.d} fill={s.color} opacity={0.92} />
          ))}
        </svg>
        <div className="space-y-1 text-[10px] min-w-0">
          {slices.map((s, idx) => (
            <div key={idx} className="flex items-center gap-1.5" style={{ color: textColor }}>
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: s.color }} />
              <span className="truncate font-semibold">{s.label}</span>
              <span className="font-extrabold opacity-80">{s.val}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (chart.kind === 'line') {
    const pts = chart.values.map((v, idx) => {
      const x = chart.values.length === 1 ? 50 : 10 + (idx / (chart.values.length - 1)) * 80;
      const y = 76 - (Math.max(0, v) / maxVal) * 58;
      return { x, y, v, label: chart.labels[idx] || `#${idx + 1}` };
    });
    const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    return (
      <div className="w-full flex flex-col items-center">
        <svg viewBox="0 0 100 90" className="w-full max-h-32">
          <line x1="8" y1="76" x2="92" y2="76" stroke={textColor} strokeOpacity="0.2" strokeWidth="0.8" />
          <path d={pathD} fill="none" stroke="#2563eb" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          {pts.map((p, idx) => (
            <g key={idx}>
              <circle cx={p.x} cy={p.y} r="3" fill={CHART_COLORS[idx % CHART_COLORS.length]} />
              <text x={p.x} y={p.y - 6} fontSize="6" textAnchor="middle" fill={textColor} fontWeight="bold">
                {p.v}
              </text>
              <text x={p.x} y="85" fontSize="5.5" textAnchor="middle" fill={textColor} opacity="0.75">
                {p.label.slice(0, 8)}
              </text>
            </g>
          ))}
        </svg>
      </div>
    );
  }

  return (
    <div className="w-full flex items-end justify-around gap-2 h-28 px-2 pt-3">
      {chart.values.map((val, idx) => {
        const hPct = Math.max(8, (Math.max(0, val) / maxVal) * 100);
        return (
          <div key={idx} className="flex flex-col items-center justify-end flex-1 h-full min-w-0">
            <span className="text-[9px] font-extrabold mb-0.5" style={{ color: textColor }}>
              {val}
            </span>
            <div
              className="w-full max-w-[34px] rounded-t-md transition-all"
              style={{
                height: `${hPct}%`,
                backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
              }}
            />
            <span className="text-[8.5px] font-semibold truncate max-w-full mt-1 opacity-80" style={{ color: textColor }}>
              {chart.labels[idx] || `#${idx + 1}`}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function SlideCanvas({
  slide,
  slideNumber,
  showNumber,
  compact = false,
  animate = false,
}: {
  slide: WorkspaceSlide;
  slideNumber: number;
  showNumber: boolean;
  compact?: boolean;
  animate?: boolean;
}) {
  const th = SLIDE_THEMES[slide.theme] || SLIDE_THEMES.ocean;
  const fnt = FONT_CLASSES[slide.font] || FONT_CLASSES.sans;
  const animClass =
    animate && slide.animation === 'fade'
      ? 'sage-slide-fade'
      : animate && slide.animation === 'slide'
      ? 'sage-slide-in'
      : animate && slide.animation === 'zoom'
      ? 'sage-slide-zoom'
      : '';

  const bullets = slide.body
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <div
      className={`relative w-full aspect-video rounded-xl overflow-hidden flex flex-col justify-between shadow-inner border border-slate-200/70 ${fnt.className} ${animClass} ${
        compact ? 'p-2.5 text-[7.5px]' : 'p-4 sm:p-6'
      }`}
      style={{ background: th.bg, color: th.text }}
    >
      {/* Top accent bar */}
      <div
        className="absolute top-0 left-0 right-0 h-1"
        style={{ backgroundColor: th.accent }}
      />

      <div className="flex items-start justify-between gap-2 min-w-0">
        <div className="min-w-0 flex-1">
          {slide.subtitle && !compact && (
            <div
              className="text-[10px] font-extrabold uppercase tracking-wider mb-0.5 truncate"
              style={{ color: th.accent }}
            >
              {slide.subtitle}
            </div>
          )}
          <h3
            className={`${compact ? 'text-[9px]' : 'text-base sm:text-xl'} font-extrabold leading-tight break-words line-clamp-2`}
          >
            {slide.title || 'Untitled Slide'}
          </h3>
        </div>
        {slide.accentIcon && (
          <div
            className={`${compact ? 'w-5 h-5 text-[9px]' : 'w-9 h-9 text-sm'} rounded-xl flex items-center justify-center shrink-0 text-white shadow-sm`}
            style={{ backgroundColor: th.accent }}
          >
            <i className={`fa-solid ${slide.accentIcon}`} />
          </div>
        )}
      </div>

      {/* Main Layout Area */}
      <div className={`flex-1 flex flex-col justify-center min-h-0 ${compact ? 'mt-1 gap-1' : 'mt-3 gap-2.5'}`}>
        {slide.layout === 'key_metric' && (
          <div className="flex flex-col items-center justify-center text-center my-auto">
            <div
              className={`${compact ? 'text-base' : 'text-3xl sm:text-5xl'} font-black leading-none`}
              style={{ color: th.accent }}
            >
              {slide.metricValue || '—'}
            </div>
            <div className={`${compact ? 'text-[7px]' : 'text-xs sm:text-sm'} font-bold mt-1`} style={{ color: th.muted }}>
              {slide.metricLabel || slide.body || 'Key metric description'}
            </div>
          </div>
        )}

        {slide.layout === 'vs_compare' && (
          <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-1.5 sm:gap-3 flex-1 min-h-0">
            <div className="rounded-lg p-2 overflow-hidden" style={{ background: th.surface }}>
              <div className={`${compact ? 'text-[6.5px]' : 'text-[10px]'} font-extrabold uppercase mb-1`} style={{ color: th.muted }}>
                Current / A
              </div>
              <div className={`${compact ? 'text-[6.5px]' : 'text-xs'} whitespace-pre-wrap leading-snug line-clamp-5`}>
                {slide.leftColumn || 'Add option A details...'}
              </div>
            </div>
            <div
              className={`self-center ${compact ? 'text-[7px] px-1 py-0.5' : 'text-[11px] px-2 py-1'} rounded-full font-black text-white shrink-0`}
              style={{ backgroundColor: th.accent }}
            >
              VS
            </div>
            <div className="rounded-lg p-2 overflow-hidden" style={{ background: th.surface }}>
              <div className={`${compact ? 'text-[6.5px]' : 'text-[10px]'} font-extrabold uppercase mb-1`} style={{ color: th.accent }}>
                Proposed / B
              </div>
              <div className={`${compact ? 'text-[6.5px]' : 'text-xs'} whitespace-pre-wrap leading-snug line-clamp-5`}>
                {slide.rightColumn || 'Add option B details...'}
              </div>
            </div>
          </div>
        )}

        {slide.layout === 'two_column' && (
          <div className="grid grid-cols-2 gap-2 flex-1 min-h-0">
            <div className="rounded-lg p-2 overflow-hidden" style={{ background: th.surface }}>
              <div className={`${compact ? 'text-[6.5px]' : 'text-xs'} whitespace-pre-wrap leading-snug line-clamp-6`}>
                {slide.leftColumn || bullets.slice(0, Math.ceil(bullets.length / 2)).join('\n') || 'Column 1 content'}
              </div>
            </div>
            <div className="rounded-lg p-2 overflow-hidden flex flex-col justify-center" style={{ background: th.surface }}>
              {slide.imageUrl ? (
                <img src={slide.imageUrl} alt={slide.title} className="w-full h-full object-cover rounded-md" />
              ) : slide.chart && !compact ? (
                <SlideChartVisual chart={slide.chart} textColor={th.text} />
              ) : (
                <div className={`${compact ? 'text-[6.5px]' : 'text-xs'} whitespace-pre-wrap leading-snug line-clamp-6`}>
                  {slide.rightColumn || bullets.slice(Math.ceil(bullets.length / 2)).join('\n') || 'Column 2 content'}
                </div>
              )}
            </div>
          </div>
        )}

        {slide.layout === 'timeline' && (
          <div className="flex flex-col justify-center gap-1.5">
            {(slide.timeline && slide.timeline.length > 0
              ? slide.timeline
              : [{ date: 'Step 1', label: slide.body || 'Add timeline milestones' }]
            )
              .slice(0, compact ? 3 : 5)
              .map((ev, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span
                    className={`${compact ? 'w-2 h-2' : 'w-3 h-3'} rounded-full shrink-0`}
                    style={{ backgroundColor: th.accent }}
                  />
                  <span
                    className={`${compact ? 'text-[6px]' : 'text-[10px]'} font-extrabold shrink-0`}
                    style={{ color: th.accent }}
                  >
                    {ev.date}
                  </span>
                  <span className={`${compact ? 'text-[6.5px]' : 'text-xs'} truncate font-semibold`}>
                    {ev.label}
                  </span>
                </div>
              ))}
          </div>
        )}

        {slide.layout === 'chart_focus' && (
          <div className="flex-1 flex flex-col items-center justify-center min-h-0 rounded-lg p-2" style={{ background: th.surface }}>
            {slide.chart ? (
              compact ? (
                <div className="flex items-end gap-1 h-8">
                  {slide.chart.values.slice(0, 5).map((v, idx) => (
                    <div
                      key={idx}
                      className="w-2 rounded-t"
                      style={{
                        height: `${Math.max(20, (v / Math.max(1, ...slide.chart!.values)) * 100)}%`,
                        backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
                      }}
                    />
                  ))}
                </div>
              ) : (
                <SlideChartVisual chart={slide.chart} textColor={th.text} />
              )
            ) : (
              <div className={`${compact ? 'text-[6.5px]' : 'text-xs'} opacity-70`}>
                Insert a Graph from the + wheel
              </div>
            )}
          </div>
        )}

        {slide.layout === 'title_data' && (
          <div className={`grid ${slide.imageUrl || slide.chart || slide.tableRows ? 'grid-cols-2' : 'grid-cols-1'} gap-2.5 flex-1 min-h-0 items-center`}>
            <div className="space-y-1 min-w-0 overflow-hidden">
              {bullets.slice(0, compact ? 3 : 6).map((b, idx) => (
                <div key={idx} className={`flex items-start gap-1.5 ${compact ? 'text-[6.5px]' : 'text-xs sm:text-[13px]'} leading-snug`}>
                  <span className="mt-1 w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: th.accent }} />
                  <span className="break-words line-clamp-2">{b.replace(/^[-•*]\s*/, '')}</span>
                </div>
              ))}
            </div>
            {(slide.imageUrl || slide.chart || slide.tableRows) && !compact && (
              <div className="rounded-lg p-2 h-full flex items-center justify-center overflow-hidden" style={{ background: th.surface }}>
                {slide.imageUrl ? (
                  <img src={slide.imageUrl} alt={slide.title} className="max-h-36 w-full object-cover rounded-md" />
                ) : slide.chart ? (
                  <SlideChartVisual chart={slide.chart} textColor={th.text} />
                ) : slide.tableRows ? (
                  <div className="w-full overflow-auto">
                    <table className="w-full text-[9px] border-collapse">
                      <tbody>
                        {slide.tableRows.slice(0, 5).map((row, ri) => (
                          <tr key={ri} className={ri === 0 ? 'font-extrabold' : ''}>
                            {row.slice(0, 4).map((cell, ci) => (
                              <td key={ci} className="border border-slate-400/30 px-1 py-0.5 truncate max-w-[60px]">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      {!compact && (
        <div className="flex items-center justify-between text-[9.5px] mt-2 pt-1.5 border-t border-slate-400/20" style={{ color: th.muted }}>
          <span className="truncate font-semibold">Sage Connect Studio</span>
          {showNumber && <span className="font-extrabold tabular-nums">{String(slideNumber).padStart(2, '0')}</span>}
        </div>
      )}
    </div>
  );
}

export default function WorkspaceStudioHub({
  company,
  currentMember,
  events,
  soundEnabled,
  getToken,
  onBack,
  onOpenTeams,
}: WorkspaceStudioHubProps) {
  const storageKey = `sage_workspace_decks_${company.id}`;

  const [decks, setDecks] = useState<WorkspacePresentationDeck[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      const parsed = raw ? (JSON.parse(raw) as WorkspacePresentationDeck[]) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [activeDeckId, setActiveDeckId] = useState<string | null>(() => decks[0]?.id || null);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [studioTab, setStudioTab] = useState<'notes' | 'editor' | 'design' | 'deck'>('notes');
  const [navHistory, setNavHistory] = useState<
    { studioTab: 'notes' | 'editor' | 'design' | 'deck'; activeDeckId: string | null; activeSlideIdx: number }[]
  >([]);
  const [confirmDelete, setConfirmDelete] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);
  const [wheelOpen, setWheelOpen] = useState(false);
  const [designDrawer, setDesignDrawer] = useState<
    null | 'palette' | 'fonts' | 'photos' | 'charts' | 'icons' | 'animation' | 'excel' | 'timeline' | 'themes' | 'layouts'
  >(null);
  const [showTemplateSheet, setShowTemplateSheet] = useState(false);
  const [showExportSheet, setShowExportSheet] = useState(false);
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);
  const [rehearseOpen, setRehearseOpen] = useState(false);
  const [rehearseNotes, setRehearseNotes] = useState('');
  const [rehearseElapsed, setRehearseElapsed] = useState(0);
  const [rehearseFeedback, setRehearseFeedback] = useState<string | null>(null);
  const [rehearseBusy, setRehearseBusy] = useState(false);

  const [presenting, setPresenting] = useState(false);
  const [presentIdx, setPresentIdx] = useState(0);
  const [presentElapsed, setPresentElapsed] = useState(0);
  const [presentShowNotes, setPresentShowNotes] = useState(false);
  const [laserEnabled, setLaserEnabled] = useState(false);
  const [laserPos, setLaserPos] = useState<{ x: number; y: number } | null>(null);

  const [aiBusy, setAiBusy] = useState(false);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [folderConnected, setFolderConnected] = useState(false);

  // Undo / Redo snapshots
  const [undoStack, setUndoStack] = useState<WorkspacePresentationDeck[]>([]);
  const [redoStack, setRedoStack] = useState<WorkspacePresentationDeck[]>([]);

  // New chart editor state
  const [chartKindInput, setChartKindInput] = useState<SlideChartKind>('bar');
  const [chartTitleInput, setChartTitleInput] = useState('Key Metrics');
  const [chartLabelsInput, setChartLabelsInput] = useState('Q1, Q2, Q3, Q4');
  const [chartValuesInput, setChartValuesInput] = useState('25, 45, 62, 84');

  // New timeline item input
  const [tlDateInput, setTlDateInput] = useState('');
  const [tlLabelInput, setTlLabelInput] = useState('');

  // Long press timer for summoning Radial Wheel
  const longPressTimerRef = useRef<number | null>(null);
  const presentContainerRef = useRef<HTMLDivElement | null>(null);

  const notify = useCallback((msg: string) => {
    setStatusToast(msg);
    window.setTimeout(() => {
      setStatusToast((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  // Persist decks to localStorage immediately
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(decks));
    } catch {
      // ignore quota error
    }
  }, [decks, storageKey]);

  // Monitor Sage Connect device folder connection
  useEffect(() => {
    const sync = () => {
      void getConnectedFolderInfo().then((info) => setFolderConnected(info.connected));
    };
    sync();
    window.addEventListener('sage-folder-status-changed', sync);
    return () => window.removeEventListener('sage-folder-status-changed', sync);
  }, []);

  const activeDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId) || null,
    [decks, activeDeckId]
  );

  const activeSlide = activeDeck ? activeDeck.slides[activeSlideIdx] || activeDeck.slides[0] || null : null;

  const pushCurrentNav = useCallback(() => {
    setNavHistory((prev) => {
      const top = prev[prev.length - 1];
      if (
        top &&
        top.studioTab === studioTab &&
        top.activeDeckId === activeDeckId &&
        top.activeSlideIdx === activeSlideIdx
      ) {
        return prev;
      }
      return [...prev.slice(-24), { studioTab, activeDeckId, activeSlideIdx }];
    });
  }, [studioTab, activeDeckId, activeSlideIdx]);

  const navigateTab = useCallback(
    (nextTab: 'notes' | 'editor' | 'design' | 'deck') => {
      if (nextTab === studioTab && !designDrawer && !wheelOpen) return;
      pushCurrentNav();
      setDesignDrawer(null);
      setWheelOpen(false);
      setStudioTab(nextTab);
    },
    [studioTab, designDrawer, wheelOpen, pushCurrentNav]
  );

  const navigateSlide = useCallback(
    (nextIdx: number, nextTab?: 'notes' | 'editor' | 'design' | 'deck') => {
      if (nextIdx === activeSlideIdx && (!nextTab || nextTab === studioTab)) return;
      pushCurrentNav();
      setActiveSlideIdx(nextIdx);
      if (nextTab) {
        setDesignDrawer(null);
        setWheelOpen(false);
        setStudioTab(nextTab);
      }
    },
    [activeSlideIdx, studioTab, pushCurrentNav]
  );

  const navigateDeck = useCallback(
    (nextDeckId: string) => {
      if (nextDeckId !== activeDeckId) {
        pushCurrentNav();
        setActiveDeckId(nextDeckId);
        setActiveSlideIdx(0);
      }
      setShowTemplateSheet(false);
    },
    [activeDeckId, pushCurrentNav]
  );

  const hasSubOverlay = Boolean(
    presenting ||
      rehearseOpen ||
      wheelOpen ||
      designDrawer ||
      showTemplateSheet ||
      showExportSheet ||
      showSettingsSheet
  );
  const canGoBackInternally = hasSubOverlay || navHistory.length > 0;

  const handleSmartBack = useCallback(() => {
    if (confirmDelete) {
      setConfirmDelete(null);
      return;
    }
    if (presenting) {
      setPresenting(false);
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
      return;
    }
    if (rehearseOpen) {
      setRehearseOpen(false);
      return;
    }
    if (wheelOpen) {
      setWheelOpen(false);
      return;
    }
    if (designDrawer) {
      setDesignDrawer(null);
      return;
    }
    if (showTemplateSheet) {
      setShowTemplateSheet(false);
      return;
    }
    if (showExportSheet) {
      setShowExportSheet(false);
      return;
    }
    if (showSettingsSheet) {
      setShowSettingsSheet(false);
      return;
    }
    if (navHistory.length > 0) {
      const prev = navHistory[navHistory.length - 1];
      setNavHistory((h) => h.slice(0, -1));
      if (prev.activeDeckId && decks.some((d) => d.id === prev.activeDeckId)) {
        setActiveDeckId(prev.activeDeckId);
      }
      setStudioTab(prev.studioTab);
      setActiveSlideIdx(Math.max(0, prev.activeSlideIdx));
      return;
    }
    onBack();
  }, [
    confirmDelete,
    presenting,
    rehearseOpen,
    wheelOpen,
    designDrawer,
    showTemplateSheet,
    showExportSheet,
    showSettingsSheet,
    navHistory,
    decks,
    onBack,
  ]);

  const commitDeckUpdate = useCallback(
    (updater: (deck: WorkspacePresentationDeck) => WorkspacePresentationDeck, recordUndo = true) => {
      if (!activeDeckId) return;
      setDecks((prev) =>
        prev.map((d) => {
          if (d.id !== activeDeckId) return d;
          if (recordUndo) {
            setUndoStack((u) => [...u.slice(-19), d]);
            setRedoStack([]);
          }
          return {
            ...updater(d),
            updatedAt: new Date().toISOString(),
          };
        })
      );
    },
    [activeDeckId]
  );

  const updateActiveSlide = useCallback(
    (patch: Partial<WorkspaceSlide>, recordUndo = true) => {
      commitDeckUpdate((deck) => {
        const idx = Math.min(activeSlideIdx, deck.slides.length - 1);
        return {
          ...deck,
          slides: deck.slides.map((sl, i) => (i === idx ? { ...sl, ...patch } : sl)),
        };
      }, recordUndo);
    },
    [commitDeckUpdate, activeSlideIdx]
  );

  const handleUndo = () => {
    if (!activeDeck || undoStack.length === 0) return;
    const prevDeck = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, activeDeck]);
    setDecks((list) => list.map((d) => (d.id === prevDeck.id ? prevDeck : d)));
    playUiChime(soundEnabled, 520);
  };

  const handleRedo = () => {
    if (!activeDeck || redoStack.length === 0) return;
    const nextDeck = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, activeDeck]);
    setDecks((list) => list.map((d) => (d.id === nextDeck.id ? nextDeck : d)));
    playUiChime(soundEnabled, 640);
  };

  // Presentation timer & auto-advance
  useEffect(() => {
    if (!presenting || !activeDeck) return;
    const timer = window.setInterval(() => {
      setPresentElapsed((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [presenting, activeDeck]);

  useEffect(() => {
    if (!presenting || !activeDeck || !activeDeck.autoAdvanceSec) return;
    const adv = window.setInterval(() => {
      setPresentIdx((i) => {
        if (i + 1 < activeDeck.slides.length) return i + 1;
        return activeDeck.loopSlides ? 0 : i;
      });
    }, activeDeck.autoAdvanceSec * 1000);
    return () => window.clearInterval(adv);
  }, [presenting, activeDeck]);

  // Keyboard navigation while presenting
  useEffect(() => {
    if (!presenting || !activeDeck) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setPresentIdx((i) => Math.min(activeDeck.slides.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPresentIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Escape') {
        setPresenting(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => undefined);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presenting, activeDeck]);

  // Rehearsal timer
  useEffect(() => {
    if (!rehearseOpen) return;
    const timer = window.setInterval(() => setRehearseElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [rehearseOpen]);

  const handleSaveDeckToDevice = async (silent = false) => {
    if (!activeDeck) return;
    const res = await saveFileToSageConnect({
      subfolder: 'Presentations',
      filename: `${sanitizeFileName(activeDeck.title)}.sage-deck.json`,
      content: JSON.stringify(activeDeck, null, 2),
      mimeType: 'application/json',
      fallbackDownload: !silent,
      silentIfDisconnected: silent,
    });
    if (!silent || res.savedToDeviceFolder) {
      notify(res.message);
    }
  };

  const handleExportPptx = async () => {
    if (!activeDeck) return;
    try {
      const pptx = new PptxGenJS();
      pptx.title = activeDeck.title;
      pptx.author = currentMember.fullName;
      pptx.layout = activeDeck.aspectRatio === '4:3' ? 'LAYOUT_4x3' : 'LAYOUT_16x9';

      for (const sl of activeDeck.slides) {
        const th = SLIDE_THEMES[sl.theme] || SLIDE_THEMES.ocean;
        const fnt = FONT_CLASSES[sl.font] || FONT_CLASSES.sans;
        const slide = pptx.addSlide();
        slide.background = { color: th.pptxBg };
        slide.addText(sl.title || 'Untitled Slide', {
          x: 0.6,
          y: 0.45,
          w: 8.8,
          h: 0.7,
          fontSize: 28,
          bold: true,
          fontFace: fnt.pptxFont,
          color: th.pptxText,
        });
        if (sl.layout === 'key_metric') {
          slide.addText(sl.metricValue || '—', {
            x: 0.6,
            y: 1.9,
            w: 8.8,
            h: 1.3,
            fontSize: 52,
            bold: true,
            align: 'center',
            color: th.pptxAccent,
          });
          slide.addText(sl.metricLabel || sl.body || '', {
            x: 0.8,
            y: 3.3,
            w: 8.4,
            h: 0.9,
            fontSize: 18,
            align: 'center',
            color: th.pptxText,
          });
        } else if (sl.layout === 'vs_compare' || sl.layout === 'two_column') {
          slide.addText(sl.leftColumn || sl.body || '', {
            x: 0.6,
            y: 1.5,
            w: 4.1,
            h: 3.4,
            fontSize: 15,
            color: th.pptxText,
          });
          slide.addText(sl.rightColumn || '', {
            x: 5.2,
            y: 1.5,
            w: 4.1,
            h: 3.4,
            fontSize: 15,
            color: th.pptxText,
          });
        } else {
          const lines = sl.body
            .split('\n')
            .map((l) => l.trim().replace(/^[-•*]\s*/, ''))
            .filter(Boolean);
          if (lines.length > 0) {
            slide.addText(
              lines.map((t) => ({ text: t, options: { bullet: true } })),
              {
                x: 0.6,
                y: 1.45,
                w: sl.imageUrl || sl.tableRows ? 4.8 : 8.6,
                h: 3.4,
                fontSize: 16,
                fontFace: fnt.pptxFont,
                color: th.pptxText,
                paraSpaceAfter: 8,
              }
            );
          }
        }
        if (sl.tableRows && sl.tableRows.length > 0) {
          slide.addTable(
            sl.tableRows.map((row) => row.map((cell) => ({ text: cell }))),
            {
              x: 5.4,
              y: 1.5,
              w: 4.0,
              fontSize: 11,
              color: th.pptxText,
              border: { type: 'solid', color: th.pptxAccent, pt: 0.5 },
            }
          );
        }
        if (sl.imageUrl && sl.imageUrl.startsWith('data:image')) {
          slide.addImage({
            data: sl.imageUrl,
            x: 5.5,
            y: 1.5,
            w: 3.8,
            h: 2.8,
          });
        }
        if (sl.speakerNotes) {
          slide.addNotes(sl.speakerNotes);
        }
      }

      const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
      const fileName = `${sanitizeFileName(activeDeck.title)}.pptx`;
      const res = await saveFileToSageConnect({
        subfolder: 'Presentations',
        filename: fileName,
        content: blob,
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        fallbackDownload: true,
      });
      notify(res.message);
      setShowExportSheet(false);
    } catch {
      notify('Could not export PPTX file.');
    }
  };

  const handleExportHtmlDeck = async () => {
    if (!activeDeck) return;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${activeDeck.title}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;padding:24px;background:#f1f5f9;color:#0f172a}
.slide{background:#fff;border-radius:16px;padding:32px;margin:0 auto 24px;max-width:960px;box-shadow:0 8px 24px rgba(0,0,0,.08);page-break-after:always}
h1{margin:0 0 12px;color:#1d4ed8}p,li{font-size:16px;line-height:1.5}</style></head><body>
${activeDeck.slides
  .map(
    (s, i) => `<section class="slide"><h1>${i + 1}. ${s.title}</h1>
${s.metricValue ? `<div style="font-size:48px;font-weight:900;color:#2563eb">${s.metricValue}</div>` : ''}
<ul>${s.body
      .split('\n')
      .filter((x) => x.trim())
      .map((x) => `<li>${x.replace(/^[-•*]\s*/, '')}</li>`)
      .join('')}</ul>
${s.speakerNotes ? `<p style="font-size:13px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:12px"><strong>Notes:</strong> ${s.speakerNotes}</p>` : ''}</section>`
  )
  .join('')}</body></html>`;

    const res = await saveFileToSageConnect({
      subfolder: 'Presentations',
      filename: `${sanitizeFileName(activeDeck.title)}.html`,
      content: html,
      mimeType: 'text/html',
      fallbackDownload: true,
    });
    notify(res.message);
    setShowExportSheet(false);
  };

  const handleShareDeck = async () => {
    if (!activeDeck) return;
    const summary = `${activeDeck.title} (${activeDeck.slides.length} slides)\n\n${activeDeck.slides
      .map((s, i) => `${i + 1}. ${s.title}`)
      .join('\n')}`;
    const blob = new Blob([summary], { type: 'text/plain' });
    const shared = await shareFileIfSupported(blob, `${sanitizeFileName(activeDeck.title)}.txt`, activeDeck.title);
    if (shared) return;
    try {
      await navigator.clipboard.writeText(summary);
      notify('Presentation outline copied to clipboard.');
    } catch {
      notify('Ready to share — use Export to save a file.');
    }
  };

  const handleAiRethinkSlide = async () => {
    if (!activeSlide || aiBusy) return;
    setAiBusy(true);
    try {
      const token = await getToken();
      if (!token) {
        notify('Sign in first to use AI Rethink.');
        return;
      }
      const prompt = `Rewrite and sharpen this presentation slide for an executive audience.
Return ONLY valid JSON with keys "title", "body" (3-4 short bullet lines separated by \\n), and "speakerNotes" (2 concise sentences).
Current title: ${activeSlide.title}
Current notes: ${activeSlide.body}`;
      let full = '';
      const ctx: SageContextPayload = {
        companyName: company.name,
        memberName: currentMember.fullName,
      };
      await streamSageReply(token, prompt, [], (acc) => {
        full = acc;
      }, ctx);
      const match = full.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]) as {
          title?: string;
          body?: string;
          speakerNotes?: string;
        };
        updateActiveSlide({
          title: parsed.title?.trim() || activeSlide.title,
          body: parsed.body?.trim() || activeSlide.body,
          speakerNotes: parsed.speakerNotes?.trim() || activeSlide.speakerNotes,
        });
        notify('Slide sharpened with Sage AI!');
      } else {
        updateActiveSlide({ body: full.trim().slice(0, 600) });
        notify('Updated slide content with Sage AI.');
      }
      playUiChime(soundEnabled, 860);
    } catch {
      notify('AI Rethink could not respond right now.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleAiRehearseFeedback = async () => {
    if (!activeDeck || rehearseBusy) return;
    setRehearseBusy(true);
    setRehearseFeedback(null);
    try {
      const token = await getToken();
      if (!token) {
        setRehearseFeedback('Sign in first to receive AI coaching feedback.');
        return;
      }
      const prompt = `You are an executive presentation coach. Give concise 3-bullet feedback on this rehearsal:
Deck: ${activeDeck.title} (${activeDeck.slides.length} slides)
Target duration: ${activeDeck.targetMinutes} min, Actual elapsed: ${Math.floor(rehearseElapsed / 60)}m ${rehearseElapsed % 60}s.
Presenter notes / draft speech: ${rehearseNotes || 'No spoken notes entered — evaluate deck pacing and slide clarity.'}
Slides: ${activeDeck.slides.map((s, i) => `${i + 1}. ${s.title}`).join('; ')}`;
      let full = '';
      await streamSageReply(
        token,
        prompt,
        [],
        (acc) => {
          full = acc;
          setRehearseFeedback(acc);
        },
        { companyName: company.name, memberName: currentMember.fullName }
      );
      if (!full) setRehearseFeedback('Keep each slide to 1 clear headline and aim for steady pacing.');
    } catch {
      setRehearseFeedback('Could not reach Sage AI coaching right now.');
    } finally {
      setRehearseBusy(false);
    }
  };

  const handleStartPresent = () => {
    if (!activeDeck) return;
    setPresentIdx(activeSlideIdx);
    setPresentElapsed(0);
    setPresenting(true);
    playUiChime(soundEnabled, 800);
    window.setTimeout(() => {
      void presentContainerRef.current?.requestFullscreen?.().catch(() => undefined);
    }, 60);
  };

  const createNewDeckFromTemplate = (tpl: 'blank' | 'pitch' | 'team' | 'finance') => {
    let deck: WorkspacePresentationDeck;
    if (tpl === 'pitch') {
      deck = makeDeck('New Pitch Deck', [
        makeSlide({
          title: 'The Problem',
          subtitle: 'Overview',
          body: 'Describe the core challenge your audience faces today.\nShow why solving it matters now.',
          layout: 'vs_compare',
          leftColumn: 'Current workflow:\nSlow & fragmented',
          rightColumn: 'With your solution:\nFast & unified',
          theme: 'ocean',
          accentIcon: 'fa-bolt',
        }),
        makeSlide({
          title: 'Key Result',
          subtitle: 'Impact',
          metricValue: '—',
          metricLabel: 'Enter your headline metric here',
          layout: 'key_metric',
          theme: 'emerald',
          accentIcon: 'fa-chart-line',
        }),
        makeSlide({
          title: 'Roadmap & Next Steps',
          subtitle: 'Timeline',
          layout: 'timeline',
          timeline: [
            { date: 'Phase 1', label: 'Finalize scope & priorities' },
            { date: 'Phase 2', label: 'Launch pilot rollout' },
          ],
          theme: 'midnight',
        }),
      ]);
    } else if (tpl === 'team') {
      deck = makeDeck('Team Update', [
        makeSlide({
          title: 'Weekly Update',
          subtitle: company.name,
          body: 'Key wins completed this period\nTop priorities for next week\nBlockers needing support',
          layout: 'title_data',
          theme: 'emerald',
          accentIcon: 'fa-users',
        }),
        makeSlide({
          title: 'Milestones',
          layout: 'timeline',
          timeline: events.slice(0, 4).map((e) => ({ date: e.date, label: e.title })),
          theme: 'ocean',
        }),
      ]);
    } else if (tpl === 'finance') {
      deck = makeDeck('Financial Review', [
        makeSlide({
          title: 'Revenue & Cost Snapshot',
          subtitle: 'Executive Summary',
          layout: 'chart_focus',
          chart: {
            kind: 'bar',
            title: 'Monthly Summary',
            labels: ['M1', 'M2', 'M3', 'M4'],
            values: [0, 0, 0, 0],
          },
          theme: 'ivory_gold',
          accentIcon: 'fa-coins',
        }),
      ]);
    } else {
      deck = makeDeck(`Workspace ${decks.length + 1}`);
    }
    setDecks((prev) => [deck, ...prev]);
    setActiveDeckId(deck.id);
    setActiveSlideIdx(0);
    setStudioTab('notes');
    setShowTemplateSheet(false);
    playUiChime(soundEnabled, 740);
  };

  const handleUploadSlideImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateActiveSlide({ imageUrl: reader.result });
        setWheelOpen(false);
        setDesignDrawer(null);
        notify('Image added to slide.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleImportCsvToSlide = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const rows = parseCsvSimple(reader.result);
        if (rows.length > 0) {
          updateActiveSlide({ tableRows: rows, layout: 'title_data' });
          setWheelOpen(false);
          setDesignDrawer(null);
          notify(`Imported table (${rows.length} rows) from ${file.name}.`);
        }
      }
    };
    reader.readAsText(file);
  };

  const handleAddBlankTable = () => {
    updateActiveSlide({
      tableRows: [
        ['Item', 'Q1', 'Q2', 'Status'],
        ['Item 1', '0', '0', 'Active'],
        ['Item 2', '0', '0', 'Planned'],
      ],
      layout: 'title_data',
    });
    setWheelOpen(false);
    setDesignDrawer(null);
    notify('Editable Excel table inserted on slide.');
  };

  const applyChartToSlide = () => {
    const labels = chartLabelsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const values = chartValuesInput
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    if (values.length === 0) return;
    updateActiveSlide({
      chart: {
        kind: chartKindInput,
        title: chartTitleInput.trim() || 'Chart',
        labels: labels.length ? labels : values.map((_, i) => `Item ${i + 1}`),
        values,
      },
      layout: 'chart_focus',
    });
    setDesignDrawer(null);
    setWheelOpen(false);
    notify('Graph added to slide.');
  };

  const applyBoldOrBullet = (mode: 'bullet' | 'heading' | 'bold') => {
    if (!activeSlide) return;
    if (mode === 'bullet') {
      updateActiveSlide({ body: `${activeSlide.body}${activeSlide.body ? '\n' : ''}• ` });
    } else if (mode === 'heading') {
      updateActiveSlide({ body: `${activeSlide.body}${activeSlide.body ? '\n' : ''}Key Point: ` });
    } else {
      updateActiveSlide({ body: `${activeSlide.body} **highlight**` });
    }
  };

  const startLongPress = () => {
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setWheelOpen(true);
      playUiChime(soundEnabled, 780);
    }, 520);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  // Full-Screen Presenter Mode
  if (presenting && activeDeck) {
    const curSlide = activeDeck.slides[presentIdx] || activeDeck.slides[0];
    const mins = String(Math.floor(presentElapsed / 60)).padStart(2, '0');
    const secs = String(presentElapsed % 60).padStart(2, '0');
    return (
      <div
        ref={presentContainerRef}
        onMouseMove={(e) => {
          if (laserEnabled) setLaserPos({ x: e.clientX, y: e.clientY });
        }}
        className={`fixed inset-0 z-[100] bg-slate-950 flex flex-col justify-between p-3 sm:p-6 ${
          laserEnabled ? 'cursor-none' : ''
        }`}
      >
        {laserEnabled && laserPos && (
          <div
            className="fixed w-3.5 h-3.5 rounded-full bg-rose-500 shadow-[0_0_16px_6px_rgba(244,63,94,0.85)] pointer-events-none z-[110] -translate-x-1/2 -translate-y-1/2"
            style={{ left: laserPos.x, top: laserPos.y }}
          />
        )}

        <div className="flex items-center justify-between text-white gap-2 shrink-0">
          <div className="text-xs font-bold truncate">
            {activeDeck.title} · {presentIdx + 1}/{activeDeck.slides.length} ·{' '}
            <span className="tabular-nums text-sky-400">
              {mins}:{secs}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setLaserEnabled((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                laserEnabled ? 'bg-rose-600 text-white' : 'bg-white/15 text-white'
              }`}
            >
              Laser
            </button>
            <button
              type="button"
              onClick={() => setPresentShowNotes((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                presentShowNotes ? 'bg-amber-500 text-slate-950' : 'bg-white/15 text-white'
              }`}
            >
              Notes
            </button>
            <button
              type="button"
              onClick={() => {
                setPresenting(false);
                if (document.fullscreenElement) {
                  void document.exitFullscreen().catch(() => undefined);
                }
              }}
              className="px-3 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
            >
              Exit
            </button>
          </div>
        </div>

        <div className="flex-1 flex items-center justify-center my-3 min-h-0">
          <div className="w-full max-w-4xl">
            <SlideCanvas
              slide={curSlide}
              slideNumber={presentIdx + 1}
              showNumber={activeDeck.showSlideNumbers}
              animate
            />
          </div>
        </div>

        {presentShowNotes && (
          <div className="bg-slate-900/95 border border-slate-700 text-slate-200 text-xs rounded-xl p-3 mb-2 max-h-24 overflow-y-auto">
            <strong className="text-amber-400">Speaker Notes:</strong>{' '}
            {curSlide.speakerNotes || 'No speaker notes for this slide.'}
          </div>
        )}

        <div className="flex items-center justify-center gap-4 shrink-0">
          <button
            type="button"
            disabled={presentIdx === 0}
            onClick={() => setPresentIdx((i) => Math.max(0, i - 1))}
            className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
          >
            ← Prev
          </button>
          <span className="text-xs font-extrabold text-slate-300 tabular-nums">
            {presentIdx + 1} / {activeDeck.slides.length}
          </span>
          <button
            type="button"
            disabled={presentIdx + 1 >= activeDeck.slides.length && !activeDeck.loopSlides}
            onClick={() =>
              setPresentIdx((i) =>
                i + 1 < activeDeck.slides.length ? i + 1 : activeDeck.loopSlides ? 0 : i
              )
            }
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
          >
            Next →
          </button>
        </div>
      </div>
    );
  }

  // Empty State (no fake decks!)
  if (!activeDeck) {
    return (
      <div className="flex flex-col h-full bg-[#f8fbff]">
        <div className="flex items-center justify-between px-3 py-2.5 bg-white border-b border-slate-200 shrink-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Home"
            className="w-9 h-9 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-arrow-left text-sm" />
          </button>
          <div className="text-center min-w-0">
            <h2 className="text-sm font-extrabold text-slate-900">Workspace Studio</h2>
            <p className="text-[10px] text-slate-500">Notes, Slides, Charts &amp; Presentations</p>
          </div>
          {onOpenTeams ? (
            <button
              type="button"
              onClick={onOpenTeams}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer"
            >
              Teams
            </button>
          ) : (
            <span className="w-9" />
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center justify-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-500 text-white flex items-center justify-center text-2xl shadow-lg">
            <i className="fa-solid fa-person-chalkboard" />
          </div>
          <div className="text-center space-y-1 max-w-xs">
            <h3 className="text-base font-extrabold text-slate-900">Create Your First Workspace Deck</h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Write quick notes, summon the radial insert wheel for images, Excel tables, graphs &amp; calendar timelines, design slides, rehearse with AI feedback, and save straight to your {SAGE_FOLDER_NAME} folder.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 w-full max-w-sm">
            {[
              { id: 'blank' as const, label: 'Blank Deck', icon: 'fa-file-circle-plus', color: 'bg-blue-600 text-white' },
              { id: 'pitch' as const, label: 'Project Pitch', icon: 'fa-rocket', color: 'bg-white text-slate-900 border border-slate-200' },
              { id: 'team' as const, label: 'Team Update', icon: 'fa-users', color: 'bg-white text-slate-900 border border-slate-200' },
              { id: 'finance' as const, label: 'Finance Review', icon: 'fa-chart-pie', color: 'bg-white text-slate-900 border border-slate-200' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => createNewDeckFromTemplate(item.id)}
                className={`p-3.5 rounded-2xl flex flex-col items-center gap-1.5 text-xs font-extrabold cursor-pointer shadow-xs active:scale-95 transition-transform ${item.color}`}
              >
                <i className={`fa-solid ${item.icon} text-lg`} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col h-full bg-[#f4f7fb] overflow-hidden">
      {/* Status Toast */}
      {statusToast && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 text-white text-[11px] font-bold px-3.5 py-1.5 rounded-full shadow-lg whitespace-nowrap max-w-[90vw] truncate">
          {statusToast}
        </div>
      )}

      {/* TOP HEADER: steady, spacious, zero overlap */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-white border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={handleSmartBack}
          aria-label={canGoBackInternally ? 'Back to previous screen' : 'Back to Home'}
          className="h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 flex items-center gap-1.5 text-xs font-extrabold cursor-pointer shrink-0 transition-colors"
        >
          <i className="fa-solid fa-arrow-left text-xs" />
          <span>{canGoBackInternally ? 'Back' : 'Home'}</span>
        </button>

        <div className="flex-1 min-w-0 px-1 text-center">
          {studioTab === 'design' ? (
            <>
              <div className="text-[13px] font-extrabold text-slate-900 truncate">
                Slide {activeSlideIdx + 1} Design
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                Edit layout, colors &amp; media
              </div>
            </>
          ) : studioTab === 'deck' ? (
            <>
              <div className="text-[13px] font-extrabold text-slate-900 truncate">Presentation Deck</div>
              <div className="text-[11px] text-slate-500 truncate">
                {activeDeck.slides.length} {activeDeck.slides.length === 1 ? 'slide' : 'slides'} · {activeDeck.targetMinutes} min
              </div>
            </>
          ) : (
            <>
              <input
                type="text"
                value={activeDeck.title}
                onChange={(e) => commitDeckUpdate((d) => ({ ...d, title: e.target.value }), false)}
                aria-label="Presentation title"
                className="w-full text-[13px] font-extrabold text-slate-900 bg-transparent outline-none text-center truncate"
              />
              <div className="text-[11px] text-slate-500 truncate">
                {activeDeck.slides.length} {activeDeck.slides.length === 1 ? 'slide' : 'slides'} ·{' '}
                <span className={folderConnected ? 'text-emerald-600 font-bold' : ''}>
                  {folderConnected ? `Saved in ${SAGE_FOLDER_NAME}` : 'Auto-saved'}
                </span>
              </div>
            </>
          )}
        </div>

        <div className="shrink-0">
          {studioTab === 'design' ? (
            <button
              type="button"
              onClick={() => {
                void handleSaveDeckToDevice(true);
                navigateTab('editor');
                notify('Slide design saved.');
              }}
              className="h-9 bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold px-3.5 rounded-xl cursor-pointer flex items-center gap-1.5 shadow-xs"
            >
              <i className="fa-solid fa-check text-[11px]" />
              <span>Save</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartPresent}
              className="h-9 bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold px-3.5 rounded-xl cursor-pointer flex items-center gap-1.5 shadow-xs"
            >
              <i className="fa-solid fa-play text-[10px]" />
              <span>Present</span>
            </button>
          )}
        </div>
      </div>

      {/* Steady 4-Column Step Navigation Tabs — zero clipping, zero overlap */}
      <div className="grid grid-cols-4 gap-1.5 px-3 py-2 bg-white border-b border-slate-200 shrink-0">
        {([
          { id: 'notes' as const, label: 'Notes', icon: 'fa-note-sticky' },
          { id: 'editor' as const, label: 'Editor', icon: 'fa-table-columns' },
          { id: 'design' as const, label: 'Design', icon: 'fa-palette' },
          { id: 'deck' as const, label: 'Deck', icon: 'fa-layer-group' },
        ]).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => navigateTab(tab.id)}
            className={`py-2 px-1 rounded-xl text-[11.5px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              studioTab === tab.id
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200/70'
            }`}
          >
            <i className={`fa-solid ${tab.icon} text-[11px] shrink-0`} />
            <span className="truncate">{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Dedicated Steady Action Bar (Undo / Redo / Save / Decks / Home) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-50 border-b border-slate-200/80 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-35 text-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <i className="fa-solid fa-rotate-left text-[10px]" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-35 text-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <i className="fa-solid fa-rotate-right text-[10px]" />
            <span>Redo</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSaveDeckToDevice(false)}
            className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <i className="fa-solid fa-floppy-disk text-[10px]" />
            <span>Save</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowTemplateSheet(true)}
            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
          >
            <i className="fa-solid fa-folder-open text-[10px] text-blue-600" />
            <span>Decks</span>
          </button>
          {canGoBackInternally && (
            <button
              type="button"
              onClick={onBack}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <i className="fa-solid fa-house text-[10px]" />
              <span>Home</span>
            </button>
          )}
        </div>
      </div>

      {/* BODY CONTENT */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {/* STEP 1: QUICK NOTES & RADIAL INSERT WHEEL */}
        {studioTab === 'notes' && activeSlide && (
          <div
            onPointerDown={startLongPress}
            onPointerUp={cancelLongPress}
            onPointerLeave={cancelLongPress}
            className="space-y-3 pb-16"
          >
            {/* Quick Slide Picker Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {activeDeck.slides.map((sl, idx) => (
                <button
                  key={sl.id}
                  type="button"
                  onClick={() => navigateSlide(idx)}
                  className={`px-3 py-1.5 rounded-full text-[11.5px] font-bold whitespace-nowrap shrink-0 cursor-pointer border ${
                    idx === activeSlideIdx
                      ? 'bg-blue-50 border-blue-500 text-blue-700'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  Slide {idx + 1}: {sl.title.slice(0, 16) || 'Untitled'}
                </button>
              ))}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-600">
                  Quick Notes · Slide {activeSlideIdx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => void handleAiRethinkSlide()}
                  disabled={aiBusy}
                  className="text-xs font-extrabold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-xl cursor-pointer shrink-0"
                >
                  {aiBusy ? 'Polishing...' : '✦ AI Polish'}
                </button>
              </div>
              <input
                type="text"
                value={activeSlide.title}
                onChange={(e) => updateActiveSlide({ title: e.target.value }, false)}
                placeholder="Slide headline..."
                className="w-full text-sm font-extrabold text-slate-900 border-b border-slate-200 pb-2 outline-none focus:border-blue-500"
              />
              <textarea
                rows={5}
                value={activeSlide.body}
                onChange={(e) => updateActiveSlide({ body: e.target.value }, false)}
                placeholder="Type your outline, bullets, or notes here. Tap Insert Wheel below to add images, Excel tables, charts, or timeline milestones."
                className="w-full text-[13px] text-slate-800 leading-relaxed outline-none resize-none bg-transparent"
              />

              {/* Attached Media / Chart / Table chips — with Yes/No confirmation before removal */}
              {(activeSlide.imageUrl || activeSlide.tableRows || activeSlide.chart || activeSlide.timeline?.length) && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                  {activeSlide.imageUrl && (
                    <span className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold">
                      <i className="fa-solid fa-image" /> Image attached
                      <button
                        type="button"
                        aria-label="Remove image"
                        onClick={() =>
                          setConfirmDelete({
                            title: 'Are you sure you want to delete this image?',
                            message: `The attached image will be removed from Slide ${activeSlideIdx + 1}.`,
                            onConfirm: () => {
                              updateActiveSlide({ imageUrl: undefined });
                              setConfirmDelete(null);
                              notify('Image removed.');
                            },
                          })
                        }
                        className="w-5 h-5 rounded-full hover:bg-amber-200 flex items-center justify-center cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {activeSlide.tableRows && (
                    <span className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-bold">
                      <i className="fa-solid fa-table" /> Table ({activeSlide.tableRows.length} rows)
                      <button
                        type="button"
                        aria-label="Remove table"
                        onClick={() =>
                          setConfirmDelete({
                            title: 'Are you sure you want to delete this table?',
                            message: `The table will be removed from Slide ${activeSlideIdx + 1}.`,
                            onConfirm: () => {
                              updateActiveSlide({ tableRows: undefined });
                              setConfirmDelete(null);
                              notify('Table removed.');
                            },
                          })
                        }
                        className="w-5 h-5 rounded-full hover:bg-blue-200 flex items-center justify-center cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {activeSlide.chart && (
                    <span className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-bold">
                      <i className="fa-solid fa-chart-column" /> {activeSlide.chart.kind.toUpperCase()} Chart
                      <button
                        type="button"
                        aria-label="Remove chart"
                        onClick={() =>
                          setConfirmDelete({
                            title: 'Are you sure you want to delete this chart?',
                            message: `The ${activeSlide.chart?.kind.toUpperCase()} chart will be removed from Slide ${activeSlideIdx + 1}.`,
                            onConfirm: () => {
                              updateActiveSlide({ chart: undefined });
                              setConfirmDelete(null);
                              notify('Chart removed.');
                            },
                          })
                        }
                        className="w-5 h-5 rounded-full hover:bg-emerald-200 flex items-center justify-center cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {activeSlide.timeline && activeSlide.timeline.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-900 text-[11px] font-bold">
                      <i className="fa-solid fa-calendar-days" /> Timeline ({activeSlide.timeline.length})
                      <button
                        type="button"
                        aria-label="Remove timeline"
                        onClick={() =>
                          setConfirmDelete({
                            title: 'Are you sure you want to delete this timeline?',
                            message: `All ${activeSlide.timeline?.length || 0} timeline milestones will be removed from Slide ${activeSlideIdx + 1}.`,
                            onConfirm: () => {
                              updateActiveSlide({ timeline: undefined });
                              setConfirmDelete(null);
                              notify('Timeline removed.');
                            },
                          })
                        }
                        className="w-5 h-5 rounded-full hover:bg-rose-200 flex items-center justify-center cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  const newSl = makeSlide({ title: `Slide ${activeDeck.slides.length + 1}`, theme: activeSlide.theme });
                  commitDeckUpdate((d) => ({ ...d, slides: [...d.slides, newSl] }));
                  navigateSlide(activeDeck.slides.length);
                  playUiChime(soundEnabled, 740);
                }}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-1.5"
              >
                <i className="fa-solid fa-plus" />
                <span>Add New Slide</span>
              </button>
            </div>

            {/* Steady Formatting Bar — zero overlap */}
            <div className="bg-white rounded-2xl border border-slate-200 p-2 grid grid-cols-5 gap-1.5">
              <button type="button" onClick={() => applyBoldOrBullet('bold')} className="py-2 px-1 rounded-xl bg-slate-50 hover:bg-slate-100 text-xs font-black text-slate-800 cursor-pointer flex flex-col items-center gap-0.5">
                <span>B</span>
                <span className="text-[10px] font-semibold text-slate-500">Bold</span>
              </button>
              <button type="button" onClick={() => applyBoldOrBullet('heading')} className="py-2 px-1 rounded-xl bg-slate-50 hover:bg-slate-100 text-xs font-black text-slate-800 cursor-pointer flex flex-col items-center gap-0.5">
                <span>H</span>
                <span className="text-[10px] font-semibold text-slate-500">Title</span>
              </button>
              <button type="button" onClick={() => applyBoldOrBullet('bullet')} className="py-2 px-1 rounded-xl bg-slate-50 hover:bg-slate-100 text-xs text-slate-800 cursor-pointer flex flex-col items-center gap-0.5">
                <i className="fa-solid fa-list-ul" />
                <span className="text-[10px] font-semibold text-slate-500">List</span>
              </button>
              <button type="button" onClick={() => setWheelOpen(true)} className="py-2 px-1 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-extrabold cursor-pointer flex flex-col items-center gap-0.5">
                <i className="fa-solid fa-circle-plus" />
                <span className="text-[10px] font-bold">Insert</span>
              </button>
              <button type="button" onClick={() => navigateTab('design')} className="py-2 px-1 rounded-xl bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer flex flex-col items-center gap-0.5">
                <i className="fa-solid fa-palette text-indigo-600" />
                <span className="text-[10px] font-semibold text-slate-500">Design</span>
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: SPLIT-VIEW EDITOR & QUICK WHEEL */}
        {studioTab === 'editor' && activeSlide && (
          <div className="space-y-3 pb-16">
            {/* Horizontal Slide Thumbnail Strip */}
            <div className="flex gap-2 overflow-x-auto pb-1">
              {activeDeck.slides.map((sl, idx) => (
                <button
                  key={sl.id}
                  type="button"
                  onClick={() => navigateSlide(idx)}
                  className={`w-28 shrink-0 rounded-xl p-1 cursor-pointer border-2 transition ${
                    idx === activeSlideIdx ? 'border-blue-600 bg-blue-50' : 'border-transparent bg-white'
                  }`}
                >
                  <SlideCanvas slide={sl} slideNumber={idx + 1} showNumber={false} compact />
                  <div className="text-[11px] font-bold text-slate-700 mt-1 text-center">Slide {idx + 1}</div>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  const newSl = makeSlide({ title: `Slide ${activeDeck.slides.length + 1}`, theme: activeSlide.theme });
                  commitDeckUpdate((d) => ({ ...d, slides: [...d.slides, newSl] }));
                  setActiveSlideIdx(activeDeck.slides.length);
                }}
                className="w-20 shrink-0 rounded-xl border-2 border-dashed border-slate-300 hover:border-blue-500 flex flex-col items-center justify-center gap-1 text-slate-500 hover:text-blue-600 cursor-pointer bg-white/70"
              >
                <i className="fa-solid fa-plus text-sm" />
                <span className="text-[10px] font-bold">Add</span>
              </button>
            </div>

            {/* Summon Quick Wheel Card */}
            <button
              type="button"
              onClick={() => setWheelOpen(true)}
              className="w-full bg-white border border-blue-200 rounded-2xl p-2.5 flex items-center justify-between gap-2 cursor-pointer hover:bg-blue-50/50 shadow-xs"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-blue-600 via-emerald-500 to-amber-400 p-0.5 shrink-0">
                  <div className="w-full h-full rounded-full bg-white flex items-center justify-center text-slate-800 text-xs font-black">
                    +
                  </div>
                </div>
                <div className="text-left min-w-0">
                  <div className="text-xs font-extrabold text-slate-900">Quick Insert Radial Wheel</div>
                  <div className="text-[10px] text-slate-500 truncate">Image · Excel Table · Graphs · Calendar Timeline</div>
                </div>
              </div>
              <span className="text-xs font-extrabold text-blue-600 shrink-0">Open →</span>
            </button>

            {/* Full Power Toolbelt / Quick Access 2x3 Grid */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5 shadow-xs">
              <div className="text-xs font-extrabold text-slate-900">Quick Editing Tools</div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: 'Themes', icon: 'fa-swatchbook', color: 'text-indigo-600 bg-indigo-50', action: () => setDesignDrawer('themes') },
                  { label: 'Layouts', icon: 'fa-table-cells-large', color: 'text-blue-600 bg-blue-50', action: () => setDesignDrawer('layouts') },
                  { label: 'Graphs', icon: 'fa-chart-pie', color: 'text-emerald-600 bg-emerald-50', action: () => setDesignDrawer('charts') },
                  { label: 'Icons', icon: 'fa-icons', color: 'text-amber-600 bg-amber-50', action: () => setDesignDrawer('icons') },
                  { label: aiBusy ? 'Polishing…' : 'AI Polish', icon: 'fa-wand-magic-sparkles', color: 'text-purple-600 bg-purple-50', action: () => void handleAiRethinkSlide() },
                  { label: 'Timeline', icon: 'fa-calendar-days', color: 'text-rose-600 bg-rose-50', action: () => setDesignDrawer('timeline') },
                ].map((tool) => (
                  <button
                    key={tool.label}
                    type="button"
                    onClick={tool.action}
                    className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border border-slate-200/80 hover:border-blue-400 bg-slate-50/70 cursor-pointer transition-colors"
                  >
                    <span className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm ${tool.color}`}>
                      <i className={`fa-solid ${tool.icon}`} />
                    </span>
                    <span className="text-[11.5px] font-bold text-slate-800 text-center leading-tight">{tool.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Live Slide Title & Content Editor */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2 shadow-xs">
              <div className="text-[11px] font-extrabold text-slate-800">Slide {activeSlideIdx + 1} Content</div>
              <input
                type="text"
                value={activeSlide.title}
                onChange={(e) => updateActiveSlide({ title: e.target.value }, false)}
                placeholder="Slide Title"
                className="w-full text-xs font-extrabold border border-slate-200 rounded-xl px-3 py-2 outline-none focus:border-blue-500"
              />
              {activeSlide.layout === 'key_metric' && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={activeSlide.metricValue || ''}
                    onChange={(e) => updateActiveSlide({ metricValue: e.target.value }, false)}
                    placeholder="Metric (e.g. $45K or 94%)"
                    className="text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
                  />
                  <input
                    type="text"
                    value={activeSlide.metricLabel || ''}
                    onChange={(e) => updateActiveSlide({ metricLabel: e.target.value }, false)}
                    placeholder="Metric Label"
                    className="text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
                  />
                </div>
              )}
              {(activeSlide.layout === 'vs_compare' || activeSlide.layout === 'two_column') ? (
                <div className="grid grid-cols-2 gap-2">
                  <textarea
                    rows={3}
                    value={activeSlide.leftColumn || ''}
                    onChange={(e) => updateActiveSlide({ leftColumn: e.target.value }, false)}
                    placeholder="Left column..."
                    className="text-xs border border-slate-200 rounded-xl p-2.5 outline-none"
                  />
                  <textarea
                    rows={3}
                    value={activeSlide.rightColumn || ''}
                    onChange={(e) => updateActiveSlide({ rightColumn: e.target.value }, false)}
                    placeholder="Right column..."
                    className="text-xs border border-slate-200 rounded-xl p-2.5 outline-none"
                  />
                </div>
              ) : (
                <textarea
                  rows={3}
                  value={activeSlide.body}
                  onChange={(e) => updateActiveSlide({ body: e.target.value }, false)}
                  placeholder="Bullet points (one per line)..."
                  className="w-full text-xs border border-slate-200 rounded-xl p-2.5 outline-none"
                />
              )}
              <textarea
                rows={2}
                value={activeSlide.speakerNotes || ''}
                onChange={(e) => updateActiveSlide({ speakerNotes: e.target.value }, false)}
                placeholder="Speaker notes (visible only to you when presenting)..."
                className="w-full text-[11px] bg-amber-50/60 border border-amber-200 rounded-xl p-2 outline-none"
              />
            </div>

            {/* Steady bottom navigation row */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => navigateTab('design')}
                className="py-2.5 px-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-extrabold text-slate-800 cursor-pointer"
              >
                Slide Design
              </button>
              <button
                type="button"
                onClick={() => navigateTab('notes')}
                className="py-2.5 px-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-extrabold text-slate-800 cursor-pointer"
              >
                Notes Outline
              </button>
              <button
                type="button"
                onClick={() => setShowTemplateSheet(true)}
                className="py-2.5 px-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-extrabold text-slate-800 cursor-pointer"
              >
                Templates
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: SLIDE DESIGN & MEDIA (LAYOUT EDITOR) */}
        {studioTab === 'design' && activeSlide && (
          <div className="space-y-3 pb-16">
            <SlideCanvas
              slide={activeSlide}
              slideNumber={activeSlideIdx + 1}
              showNumber={activeDeck.showSlideNumbers}
            />

            {/* Quick Layouts Strip */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2">
              <div className="text-[11px] font-extrabold text-slate-800">Quick Layouts</div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {LAYOUT_META.map((lay) => (
                  <button
                    key={lay.id}
                    type="button"
                    onClick={() => updateActiveSlide({ layout: lay.id })}
                    className={`px-3 py-2 rounded-xl text-[11px] font-bold shrink-0 border cursor-pointer ${
                      activeSlide.layout === lay.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    {lay.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Spacious 3x2 Design Tools Grid — zero overlap on small phones */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">Design &amp; Media Tools</div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: 'Palette', icon: 'fa-palette', drawer: 'palette' as const },
                  { label: 'Fonts', icon: 'fa-font', drawer: 'fonts' as const },
                  { label: 'Photos', icon: 'fa-image', drawer: 'photos' as const },
                  { label: 'Charts', icon: 'fa-chart-bar', drawer: 'charts' as const },
                  { label: 'Icons', icon: 'fa-shapes', drawer: 'icons' as const },
                  { label: 'Motion', icon: 'fa-bolt', drawer: 'animation' as const },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setDesignDrawer(designDrawer === item.drawer ? null : item.drawer)}
                    className={`flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                      designDrawer === item.drawer
                        ? 'bg-blue-50 border-blue-500 text-blue-700'
                        : 'bg-slate-50 border-slate-200/80 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <i className={`fa-solid ${item.icon} text-base`} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: PRESENT, REHEARSE & EXPORT (DECK OVERVIEW) */}
        {studioTab === 'deck' && (
          <div className="space-y-3 pb-6">
            <div className="grid grid-cols-2 gap-2.5">
              {activeDeck.slides.map((sl, idx) => (
                <div
                  key={sl.id}
                  className={`bg-white rounded-2xl border p-2 space-y-1.5 shadow-xs ${
                    idx === activeSlideIdx ? 'border-blue-500' : 'border-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => navigateSlide(idx, 'design')}
                    className="w-full cursor-pointer text-left"
                  >
                    <SlideCanvas slide={sl} slideNumber={idx + 1} showNumber compact />
                  </button>
                  <div className="flex items-center justify-between gap-2 pt-0.5 px-0.5">
                    <span className="text-[11px] font-extrabold text-slate-700 tabular-nums shrink-0">
                      Slide {idx + 1}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => {
                          commitDeckUpdate((d) => {
                            const copy = [...d.slides];
                            [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                            return { ...d, slides: copy };
                          });
                        }}
                        className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] disabled:opacity-30 cursor-pointer flex items-center justify-center"
                        title="Move left"
                        aria-label={`Move slide ${idx + 1} left`}
                      >
                        ◀
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const dup = makeSlide({ ...sl, id: undefined });
                          commitDeckUpdate((d) => ({
                            ...d,
                            slides: [...d.slides.slice(0, idx + 1), dup, ...d.slides.slice(idx + 1)],
                          }));
                          notify('Slide duplicated.');
                        }}
                        className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] cursor-pointer flex items-center justify-center"
                        title="Duplicate slide"
                        aria-label={`Duplicate slide ${idx + 1}`}
                      >
                        <i className="fa-regular fa-copy" />
                      </button>
                      {activeDeck.slides.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDelete({
                              title: `Are you sure you want to delete Slide ${idx + 1}?`,
                              message: `“${sl.title || 'Untitled Slide'}” will be permanently removed from this deck.`,
                              onConfirm: () => {
                                commitDeckUpdate((d) => ({
                                  ...d,
                                  slides: d.slides.filter((_, i) => i !== idx),
                                }));
                                setActiveSlideIdx((prev) =>
                                  Math.max(0, Math.min(prev, activeDeck.slides.length - 2))
                                );
                                setConfirmDelete(null);
                                notify(`Deleted Slide ${idx + 1}.`);
                              },
                            })
                          }
                          className="w-7 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-[11px] cursor-pointer flex items-center justify-center"
                          title="Delete slide"
                          aria-label={`Delete slide ${idx + 1}`}
                        >
                          <i className="fa-solid fa-trash" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Performance Tools */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
              <div className="text-[11px] font-extrabold text-slate-800">Presentation Performance Tools</div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 font-semibold flex items-center gap-1.5">
                  <i className="fa-regular fa-clock text-blue-600" /> Target Duration
                </span>
                <select
                  value={activeDeck.targetMinutes}
                  onChange={(e) => commitDeckUpdate((d) => ({ ...d, targetMinutes: Number(e.target.value) }), false)}
                  className="text-xs font-bold border border-slate-200 rounded-lg px-2 py-1 outline-none"
                >
                  {[3, 5, 10, 15, 20, 30].map((m) => (
                    <option key={m} value={m}>
                      {m} min (~{Math.round((m * 60) / Math.max(1, activeDeck.slides.length))}s/slide)
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRehearseElapsed(0);
                  setRehearseFeedback(null);
                  setRehearseOpen(true);
                }}
                className="w-full py-2.5 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-extrabold cursor-pointer flex items-center justify-center gap-2"
              >
                <i className="fa-solid fa-microphone-lines" />
                <span>Rehearse with AI Feedback</span>
              </button>
              <button
                type="button"
                onClick={handleStartPresent}
                className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-2 shadow-sm"
              >
                <i className="fa-solid fa-display" />
                <span>Present to External Screen / TV</span>
              </button>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowExportSheet(true)}
                  className="py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10.5px] font-bold cursor-pointer flex flex-col items-center gap-1"
                >
                  <i className="fa-solid fa-file-export text-blue-600" />
                  <span>Export</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareDeck()}
                  className="py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10.5px] font-bold cursor-pointer flex flex-col items-center gap-1"
                >
                  <i className="fa-solid fa-share-nodes text-emerald-600" />
                  <span>Share</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSettingsSheet(true)}
                  className="py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10.5px] font-bold cursor-pointer flex flex-col items-center gap-1"
                >
                  <i className="fa-solid fa-sliders text-slate-700" />
                  <span>Settings</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* FLOATING RADIAL WHEEL TRIGGER (Step 1 & 2) */}
      {(studioTab === 'notes' || studioTab === 'editor') && (
        <button
          type="button"
          onClick={() => setWheelOpen(true)}
          aria-label="Summon Radial Insert Wheel"
          className="absolute bottom-5 right-4 z-30 w-12 h-12 rounded-full bg-gradient-to-tr from-blue-600 via-cyan-500 to-amber-400 p-[2.5px] shadow-xl cursor-pointer active:scale-95 transition-transform"
        >
          <span className="w-full h-full rounded-full bg-white flex items-center justify-center text-slate-900 text-lg font-black">
            +
          </span>
        </button>
      )}

      {/* RADIAL INSERT WHEEL OVERLAY */}
      {wheelOpen && (
        <div
          onClick={() => setWheelOpen(false)}
          className="absolute inset-0 z-40 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-72 h-72 max-w-[86vw] aspect-square rounded-full bg-white shadow-2xl p-2.5 flex items-center justify-center"
          >
            <div className="grid grid-cols-2 grid-rows-2 gap-2.5 w-full h-full">
              {/* Top-left: Calendar */}
              <button
                type="button"
                onClick={() => {
                  setWheelOpen(false);
                  setDesignDrawer('timeline');
                }}
                className="rounded-tl-full bg-amber-400 hover:bg-amber-300 text-slate-950 flex flex-col items-center justify-center pr-3 pb-3 pl-5 pt-5 gap-1 cursor-pointer font-extrabold text-xs"
              >
                <i className="fa-solid fa-calendar-days text-base" />
                <span>Calendar</span>
              </button>

              {/* Top-right: Image */}
              <label className="rounded-tr-full bg-orange-500 hover:bg-orange-400 text-white flex flex-col items-center justify-center pl-3 pb-3 pr-5 pt-5 gap-1 cursor-pointer font-extrabold text-xs">
                <i className="fa-solid fa-image text-base" />
                <span>Image</span>
                <input type="file" accept="image/*" className="hidden" onChange={handleUploadSlideImage} />
              </label>

              {/* Bottom-left: Graphs */}
              <button
                type="button"
                onClick={() => {
                  setWheelOpen(false);
                  setDesignDrawer('charts');
                }}
                className="rounded-bl-full bg-emerald-500 hover:bg-emerald-400 text-white flex flex-col items-center justify-center pr-3 pt-3 pl-5 pb-5 gap-1 cursor-pointer font-extrabold text-xs"
              >
                <i className="fa-solid fa-chart-pie text-base" />
                <span>Graphs</span>
              </button>

              {/* Bottom-right: Excel */}
              <button
                type="button"
                onClick={() => {
                  setWheelOpen(false);
                  setDesignDrawer('excel');
                }}
                className="rounded-br-full bg-blue-600 hover:bg-blue-500 text-white flex flex-col items-center justify-center pl-3 pt-3 pr-5 pb-5 gap-1 cursor-pointer font-extrabold text-xs"
              >
                <i className="fa-solid fa-table text-base" />
                <span>Excel</span>
              </button>
            </div>

            {/* Central close button */}
            <button
              type="button"
              onClick={() => setWheelOpen(false)}
              aria-label="Close wheel"
              className="absolute w-14 h-14 rounded-full bg-white shadow-lg border-4 border-slate-100 text-slate-800 font-black text-xl flex items-center justify-center cursor-pointer"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* TOOL DRAWERS (Palette / Themes / Layouts / Fonts / Photos / Charts / Icons / Animation / Excel / Timeline) */}
      {designDrawer && activeSlide && (
        <div
          onClick={() => setDesignDrawer(null)}
          className="absolute inset-0 z-40 bg-black/40 flex items-end"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-white rounded-t-3xl p-4 space-y-3 max-h-[65%] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-extrabold text-slate-900 capitalize">{designDrawer}</h4>
              <button type="button" onClick={() => setDesignDrawer(null)} className="w-7 h-7 rounded-full bg-slate-100 text-slate-600 font-bold cursor-pointer">
                ×
              </button>
            </div>

            {(designDrawer === 'palette' || designDrawer === 'themes') && (
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(SLIDE_THEMES) as SlideThemeId[]).map((tid) => {
                  const t = SLIDE_THEMES[tid];
                  return (
                    <button
                      key={tid}
                      type="button"
                      onClick={() => {
                        updateActiveSlide({ theme: tid });
                        setDesignDrawer(null);
                      }}
                      className={`p-2.5 rounded-xl border text-left cursor-pointer flex items-center gap-2 ${
                        activeSlide.theme === tid ? 'border-blue-600 bg-blue-50' : 'border-slate-200'
                      }`}
                    >
                      <span className="w-8 h-8 rounded-lg shrink-0" style={{ background: t.preview }} />
                      <span className="text-xs font-bold text-slate-800">{t.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {designDrawer === 'layouts' && (
              <div className="grid grid-cols-2 gap-2">
                {LAYOUT_META.map((lay) => (
                  <button
                    key={lay.id}
                    type="button"
                    onClick={() => {
                      updateActiveSlide({ layout: lay.id });
                      setDesignDrawer(null);
                    }}
                    className={`p-3 rounded-xl border text-xs font-bold cursor-pointer ${
                      activeSlide.layout === lay.id ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-800'
                    }`}
                  >
                    {lay.label}
                  </button>
                ))}
              </div>
            )}

            {designDrawer === 'fonts' && (
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(FONT_CLASSES) as SlideFontId[]).map((fid) => (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => {
                      updateActiveSlide({ font: fid });
                      setDesignDrawer(null);
                    }}
                    className={`p-3 rounded-xl border text-xs cursor-pointer ${FONT_CLASSES[fid].className} ${
                      activeSlide.font === fid ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200'
                    }`}
                  >
                    {FONT_CLASSES[fid].label}
                  </button>
                ))}
              </div>
            )}

            {designDrawer === 'animation' && (
              <div className="grid grid-cols-4 gap-2">
                {(['none', 'fade', 'slide', 'zoom'] as SlideAnimationId[]).map((anim) => (
                  <button
                    key={anim}
                    type="button"
                    onClick={() => {
                      updateActiveSlide({ animation: anim });
                      setDesignDrawer(null);
                    }}
                    className={`py-2.5 rounded-xl border text-xs font-bold capitalize cursor-pointer ${
                      activeSlide.animation === anim ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200'
                    }`}
                  >
                    {anim}
                  </button>
                ))}
              </div>
            )}

            {designDrawer === 'icons' && (
              <div className="grid grid-cols-6 gap-2">
                {ICON_BADGES.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => {
                      updateActiveSlide({ accentIcon: ic });
                      setDesignDrawer(null);
                    }}
                    className={`h-10 rounded-xl border flex items-center justify-center cursor-pointer ${
                      activeSlide.accentIcon === ic ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-700'
                    }`}
                  >
                    <i className={`fa-solid ${ic}`} />
                  </button>
                ))}
              </div>
            )}

            {designDrawer === 'photos' && (
              <div className="space-y-2">
                <label className="w-full py-3 rounded-xl bg-blue-600 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer">
                  <i className="fa-solid fa-images" />
                  <span>Choose Photo from Device</span>
                  <input type="file" accept="image/*" className="hidden" onChange={handleUploadSlideImage} />
                </label>
                <label className="w-full py-3 rounded-xl bg-slate-900 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer">
                  <i className="fa-solid fa-camera" />
                  <span>Take Photo with Camera</span>
                  <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleUploadSlideImage} />
                </label>
              </div>
            )}

            {designDrawer === 'excel' && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleAddBlankTable}
                  className="w-full py-3 rounded-xl bg-blue-600 text-white text-xs font-extrabold cursor-pointer"
                >
                  Insert Editable Spreadsheet Table
                </button>
                <label className="w-full py-3 rounded-xl bg-emerald-600 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer">
                  <i className="fa-solid fa-file-csv" />
                  <span>Import CSV File from Device</span>
                  <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleImportCsvToSlide} />
                </label>
              </div>
            )}

            {designDrawer === 'charts' && (
              <div className="space-y-2.5 text-xs">
                <div className="grid grid-cols-3 gap-1.5">
                  {(['bar', 'line', 'pie'] as SlideChartKind[]).map((ck) => (
                    <button
                      key={ck}
                      type="button"
                      onClick={() => setChartKindInput(ck)}
                      className={`py-2 rounded-xl border font-bold uppercase cursor-pointer ${
                        chartKindInput === ck ? 'bg-emerald-600 text-white border-emerald-600' : 'border-slate-200'
                      }`}
                    >
                      {ck}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={chartTitleInput}
                  onChange={(e) => setChartTitleInput(e.target.value)}
                  placeholder="Chart Title"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 outline-none"
                />
                <input
                  type="text"
                  value={chartLabelsInput}
                  onChange={(e) => setChartLabelsInput(e.target.value)}
                  placeholder="Labels (comma separated)"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 outline-none"
                />
                <input
                  type="text"
                  value={chartValuesInput}
                  onChange={(e) => setChartValuesInput(e.target.value)}
                  placeholder="Numbers (comma separated)"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 outline-none"
                />
                <button
                  type="button"
                  onClick={applyChartToSlide}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-extrabold cursor-pointer"
                >
                  Insert Graph onto Slide
                </button>
              </div>
            )}

            {designDrawer === 'timeline' && (
              <div className="space-y-2.5 text-xs">
                {events.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      updateActiveSlide({
                        timeline: events.slice(0, 5).map((ev) => ({ date: ev.date, label: ev.title })),
                        layout: 'timeline',
                      });
                      setDesignDrawer(null);
                      notify('Imported real events from your Calendar.');
                    }}
                    className="w-full py-2.5 rounded-xl bg-amber-100 text-amber-900 font-extrabold cursor-pointer"
                  >
                    Import {Math.min(5, events.length)} Events from My Calendar
                  </button>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={tlDateInput}
                    onChange={(e) => setTlDateInput(e.target.value)}
                    placeholder="Date / Step"
                    className="w-28 border border-slate-200 rounded-xl px-2.5 py-2 outline-none"
                  />
                  <input
                    type="text"
                    value={tlLabelInput}
                    onChange={(e) => setTlLabelInput(e.target.value)}
                    placeholder="Milestone label"
                    className="flex-1 border border-slate-200 rounded-xl px-2.5 py-2 outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!tlLabelInput.trim()) return;
                    const next = [
                      ...(activeSlide.timeline || []),
                      { date: tlDateInput.trim() || 'Step', label: tlLabelInput.trim() },
                    ];
                    updateActiveSlide({ timeline: next, layout: 'timeline' });
                    setTlDateInput('');
                    setTlLabelInput('');
                    notify('Milestone added.');
                  }}
                  className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-extrabold cursor-pointer"
                >
                  + Add Milestone to Timeline
                </button>
                {activeSlide.timeline && activeSlide.timeline.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    {activeSlide.timeline.map((item, mi) => (
                      <div
                        key={mi}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-extrabold text-blue-700 truncate">{item.date}</div>
                          <div className="text-xs font-semibold text-slate-800 truncate">{item.label}</div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Delete milestone ${item.label}`}
                          onClick={() =>
                            setConfirmDelete({
                              title: 'Are you sure you want to delete this milestone?',
                              message: `“${item.label}” will be removed from the timeline.`,
                              onConfirm: () => {
                                const next = (activeSlide.timeline || []).filter((_, i) => i !== mi);
                                updateActiveSlide({ timeline: next.length ? next : undefined });
                                setConfirmDelete(null);
                                notify('Milestone deleted.');
                              },
                            })
                          }
                          className="w-7 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <i className="fa-solid fa-trash text-[11px]" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TEMPLATES & DECK SWITCHER */}
      {showTemplateSheet && (
        <div onClick={() => setShowTemplateSheet(false)} className="absolute inset-0 z-40 bg-black/45 flex items-end">
          <div onClick={(e) => e.stopPropagation()} className="w-full bg-white rounded-t-3xl p-4 space-y-3 max-h-[78%] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900">Your Decks &amp; Templates</h4>
              <button type="button" onClick={() => setShowTemplateSheet(false)} className="w-8 h-8 rounded-full bg-slate-100 font-bold cursor-pointer">×</button>
            </div>
            <div className="space-y-2">
              {decks.map((d) => (
                <div
                  key={d.id}
                  className={`w-full p-2.5 rounded-xl border flex justify-between items-center gap-2 ${
                    d.id === activeDeck.id ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => navigateDeck(d.id)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="text-xs font-extrabold text-slate-900 truncate">{d.title}</div>
                    <div className="text-[11px] text-slate-500">{d.slides.length} {d.slides.length === 1 ? 'slide' : 'slides'}</div>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete deck ${d.title}`}
                    onClick={() =>
                      setConfirmDelete({
                        title: `Are you sure you want to delete “${d.title}”?`,
                        message: `All ${d.slides.length} ${d.slides.length === 1 ? 'slide' : 'slides'} in this deck will be deleted permanently.`,
                        onConfirm: () => {
                          setDecks((prev) => {
                            const next = prev.filter((item) => item.id !== d.id);
                            if (activeDeckId === d.id) {
                              setActiveDeckId(next[0]?.id || null);
                              setActiveSlideIdx(0);
                            }
                            return next;
                          });
                          setConfirmDelete(null);
                          notify(`Deleted deck “${d.title}”.`);
                        },
                      })
                    }
                    className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <i className="fa-solid fa-trash text-xs" />
                  </button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => createNewDeckFromTemplate('blank')} className="py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">+ Blank Deck</button>
              <button type="button" onClick={() => createNewDeckFromTemplate('pitch')} className="py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer">+ Pitch Deck</button>
              <button type="button" onClick={() => createNewDeckFromTemplate('team')} className="py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer">+ Team Update</button>
              <button type="button" onClick={() => createNewDeckFromTemplate('finance')} className="py-2.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer">+ Finance Review</button>
            </div>
          </div>
        </div>
      )}

      {/* EXPORT SHEET */}
      {showExportSheet && (
        <div onClick={() => setShowExportSheet(false)} className="absolute inset-0 z-40 bg-black/45 flex items-end">
          <div onClick={(e) => e.stopPropagation()} className="w-full bg-white rounded-t-3xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900">Export &amp; Save to {SAGE_FOLDER_NAME}</h4>
              <button type="button" onClick={() => setShowExportSheet(false)} className="w-7 h-7 rounded-full bg-slate-100 font-bold cursor-pointer">×</button>
            </div>
            <button
              type="button"
              onClick={() => void handleExportPptx()}
              className="w-full py-3 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-2"
            >
              <i className="fa-solid fa-file-powerpoint" />
              <span>Export Real PowerPoint (.pptx)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportHtmlDeck()}
              className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-2"
            >
              <i className="fa-solid fa-file-pdf" />
              <span>Export Printable PDF / Web Slides (.html)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void handleSaveDeckToDevice(false);
                setShowExportSheet(false);
              }}
              className="w-full py-3 rounded-xl bg-slate-900 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-2"
            >
              <i className="fa-solid fa-folder-open text-amber-400" />
              <span>Save Deck Backup to {SAGE_FOLDER_NAME} Folder</span>
            </button>
          </div>
        </div>
      )}

      {/* SETTINGS SHEET */}
      {showSettingsSheet && (
        <div onClick={() => setShowSettingsSheet(false)} className="absolute inset-0 z-40 bg-black/45 flex items-end">
          <div onClick={(e) => e.stopPropagation()} className="w-full bg-white rounded-t-3xl p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900">Presentation Settings</h4>
              <button type="button" onClick={() => setShowSettingsSheet(false)} className="w-7 h-7 rounded-full bg-slate-100 font-bold cursor-pointer">×</button>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-700">Aspect Ratio</span>
              <select
                value={activeDeck.aspectRatio}
                onChange={(e) => commitDeckUpdate((d) => ({ ...d, aspectRatio: e.target.value as '16:9' | '4:3' }), false)}
                className="border border-slate-200 rounded-lg px-2 py-1 font-bold"
              >
                <option value="16:9">16:9 Widescreen</option>
                <option value="4:3">4:3 Standard</option>
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-700">Auto-Advance</span>
              <select
                value={activeDeck.autoAdvanceSec}
                onChange={(e) => commitDeckUpdate((d) => ({ ...d, autoAdvanceSec: Number(e.target.value) }), false)}
                className="border border-slate-200 rounded-lg px-2 py-1 font-bold"
              >
                <option value={0}>Off (Manual)</option>
                <option value={5}>Every 5 seconds</option>
                <option value={10}>Every 10 seconds</option>
                <option value={15}>Every 15 seconds</option>
                <option value={30}>Every 30 seconds</option>
              </select>
            </div>
            <label className="flex items-center justify-between font-bold text-slate-700">
              <span>Loop Slides</span>
              <input
                type="checkbox"
                checked={activeDeck.loopSlides}
                onChange={(e) => commitDeckUpdate((d) => ({ ...d, loopSlides: e.target.checked }), false)}
                className="accent-blue-600"
              />
            </label>
            <label className="flex items-center justify-between font-bold text-slate-700">
              <span>Show Slide Numbers</span>
              <input
                type="checkbox"
                checked={activeDeck.showSlideNumbers}
                onChange={(e) => commitDeckUpdate((d) => ({ ...d, showSlideNumbers: e.target.checked }), false)}
                className="accent-blue-600"
              />
            </label>
          </div>
        </div>
      )}

      {/* REHEARSE WITH AI FEEDBACK MODAL */}
      {rehearseOpen && (
        <div onClick={() => setRehearseOpen(false)} className="absolute inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-3">
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-white rounded-2xl p-4 space-y-3 max-h-[90%] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">Rehearse with AI Feedback</h4>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  Elapsed: {Math.floor(rehearseElapsed / 60)}m {rehearseElapsed % 60}s / Target: {activeDeck.targetMinutes}m
                </div>
              </div>
              <button type="button" onClick={() => setRehearseOpen(false)} className="w-7 h-7 rounded-full bg-slate-100 font-bold cursor-pointer">×</button>
            </div>

            <textarea
              rows={4}
              value={rehearseNotes}
              onChange={(e) => setRehearseNotes(e.target.value)}
              placeholder="Paste or type what you plan to say while presenting. Tap Get Coaching for real AI feedback on clarity, structure, and pacing..."
              className="w-full text-xs border border-slate-200 rounded-xl p-2.5 outline-none"
            />
            <button
              type="button"
              disabled={rehearseBusy}
              onClick={() => void handleAiRehearseFeedback()}
              className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
            >
              {rehearseBusy ? 'Analyzing Rehearsal...' : 'Get AI Coaching Feedback'}
            </button>

            {rehearseFeedback && (
              <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 text-xs text-indigo-950 whitespace-pre-wrap leading-relaxed">
                {rehearseFeedback}
              </div>
            )}
          </div>
        </div>
      )}

      {/* REUSABLE YES / NO DELETE CONFIRMATION */}
      <ConfirmDeleteModal
        open={Boolean(confirmDelete)}
        title={confirmDelete?.title}
        message={confirmDelete?.message || ''}
        theme="light"
        yesLabel="Yes"
        noLabel="No"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete?.onConfirm()}
      />
    </div>
  );
}
