import React, { useRef, useState } from 'react';
import {
  CanvasElement,
  STUDIO_THEMES,
  StudioSlide,
} from './types';

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface DragState {
  mode: 'move' | 'resize' | 'line-start' | 'line-end' | 'line-move' | 'sketch-move' | 'sketch-resize';
  id: string;
  handle?: ResizeHandle;
  startX: number;
  startY: number;
  origX: number;
  origY: number;
  origW: number;
  origH: number;
  origX2: number;
  origY2: number;
  origPoints?: { x: number; y: number }[];
  origBox?: { minX: number; minY: number; maxX: number; maxY: number };
  moved: boolean;
}

interface CollabCanvasStageProps {
  slide: StudioSlide;
  isVersus: boolean;
  myLabel: string;
  partnerLabel: string;
  partnerElements: CanvasElement[];
  partnerUpdated?: boolean;
  showGrid: boolean;
  sketchMode: boolean;
  sketchColor: string;
  sketchWidth: number;
  selectedId: string | null;
  onSelectElement: (id: string | null) => void;
  onCommitHistory: () => void;
  onUpdateElement: (id: string, patch: Partial<CanvasElement>, syncNow?: boolean) => void;
  onEditElement: (el: CanvasElement) => void;
  onDuplicateElement: (id: string) => void;
  onDeleteElement: (id: string) => void;
  onAddSketchPath: (pts: { x: number; y: number }[]) => void;
  onTapTitle: () => void;
  onTapSubtitle: () => void;
  onDoubleTapEmpty: (clientX: number, clientY: number) => void;
  onDoubleTapObject: (id: string, label: string, clientX: number, clientY: number) => void;
}

const CHART_PALETTE = ['#3b82f6', '#f97316', '#10b981', '#8b5cf6', '#ef4444', '#06b6d4'];

export function isLineElement(el: CanvasElement): boolean {
  return el.kind === 'shape' && (el.shapeType === 'line' || el.shapeType === 'arrow');
}

export function getLineEndpoints(el: CanvasElement): { x1: number; y1: number; x2: number; y2: number } {
  const x1 = el.x;
  const y1 = el.y;
  const x2 = typeof el.x2 === 'number' ? el.x2 : Math.min(96, el.x + (el.w || 34));
  const y2 = typeof el.y2 === 'number' ? el.y2 : el.y;
  return { x1, y1, x2, y2 };
}

export function getSketchBox(pts: { x: number; y: number }[]) {
  let minX = 100;
  let minY = 100;
  let maxX = 0;
  let maxY = 0;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const pad = 2;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(100, Math.max(minX + 6, maxX + pad));
  maxY = Math.min(100, Math.max(minY + 6, maxY + pad));
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

export function MiniSvgChart({ el }: { el: CanvasElement }) {
  const labels = el.chartLabels?.length ? el.chartLabels : ['Q1', 'Q2', 'Q3', 'Q4'];
  const values = el.chartValues?.length ? el.chartValues : [25, 45, 65, 85];
  const maxVal = Math.max(1, ...values.map((v) => Math.abs(v)));
  const kind = el.chartKind || 'bar';

  if (kind === 'pie') {
    const total = Math.max(1, values.reduce((a, b) => a + Math.max(0, b), 0));
    let acc = 0;
    const slices = values.map((v, i) => {
      const pct = Math.max(0, v) / total;
      const start = acc * 2 * Math.PI - Math.PI / 2;
      acc += pct;
      const end = acc * 2 * Math.PI - Math.PI / 2;
      const x1 = 50 + 38 * Math.cos(start);
      const y1 = 50 + 38 * Math.sin(start);
      const x2 = 50 + 38 * Math.cos(end);
      const y2 = 50 + 38 * Math.sin(end);
      const large = pct > 0.5 ? 1 : 0;
      const d = `M 50 50 L ${x1} ${y1} A 38 38 0 ${large} 1 ${x2} ${y2} Z`;
      return <path key={i} d={d} fill={CHART_PALETTE[i % CHART_PALETTE.length]} stroke="#fff" strokeWidth="1.2" />;
    });
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-1.5 bg-white/95 rounded-lg border border-slate-200/80 shadow-sm overflow-hidden">
        {el.chartTitle && <div className="text-[9px] font-extrabold text-slate-800 truncate w-full text-center shrink-0">{el.chartTitle}</div>}
        <svg viewBox="0 0 100 100" className="w-full flex-1 min-h-0" preserveAspectRatio="xMidYMid meet">
          {slices}
        </svg>
      </div>
    );
  }

  if (kind === 'line') {
    const stepX = values.length > 1 ? 84 / (values.length - 1) : 0;
    const pts = values.map((v, i) => `${8 + i * stepX},${72 - (Math.max(0, v) / maxVal) * 56}`).join(' ');
    return (
      <div className="w-full h-full flex flex-col p-1.5 bg-white/95 rounded-lg border border-slate-200/80 shadow-sm overflow-hidden">
        {el.chartTitle && <div className="text-[9px] font-extrabold text-slate-800 truncate shrink-0">{el.chartTitle}</div>}
        <svg viewBox="0 0 100 82" className="w-full flex-1 min-h-0" preserveAspectRatio="none">
          <line x1="6" y1="72" x2="94" y2="72" stroke="#cbd5e1" strokeWidth="1" />
          <polyline fill="none" stroke="#2563eb" strokeWidth="2.8" strokeLinejoin="round" points={pts} />
          {values.map((v, i) => (
            <circle
              key={i}
              cx={8 + i * stepX}
              cy={72 - (Math.max(0, v) / maxVal) * 56}
              r="3"
              fill="#f97316"
            />
          ))}
        </svg>
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col p-1.5 bg-white/95 rounded-lg border border-slate-200/80 shadow-sm overflow-hidden">
      {el.chartTitle && <div className="text-[9px] font-extrabold text-slate-800 truncate shrink-0">{el.chartTitle}</div>}
      <svg viewBox="0 0 100 80" className="w-full flex-1 min-h-0" preserveAspectRatio="none">
        {values.map((v, i) => {
          const bw = Math.max(8, 76 / values.length - 4);
          const x = 10 + i * (80 / values.length);
          const bh = Math.max(4, (Math.max(0, v) / maxVal) * 56);
          return (
            <g key={i}>
              <rect
                x={x}
                y={64 - bh}
                width={bw}
                height={bh}
                rx="2"
                fill={CHART_PALETTE[i % CHART_PALETTE.length]}
              />
              <text x={x + bw / 2} y="75" textAnchor="middle" fontSize="6" fill="#475569" fontWeight="700">
                {(labels[i] || '').slice(0, 4)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function defaultBoxHeight(el: CanvasElement): number {
  if (typeof el.h === 'number' && el.h > 0) return el.h;
  if (el.kind === 'chart') return 38;
  if (el.kind === 'photo') return 36;
  if (el.kind === 'shape') {
    if (el.shapeType === 'circle') return Math.max(14, el.w * 0.65);
    if (el.shapeType === 'triangle') return 26;
    if (el.shapeType === 'process') return 18;
    return 24;
  }
  if (el.kind === 'icon') return 18;
  if (el.kind === 'red_note') return 22;
  return 14;
}

function renderElementContent(el: CanvasElement) {
  if (el.kind === 'red_note') {
    return (
      <div
        className="w-full h-full rounded-lg border-2 border-red-500 bg-white/95 text-red-700 px-2 py-1.5 shadow-md leading-snug whitespace-pre-wrap break-words overflow-hidden"
        style={{ fontSize: el.fontSize || 11, fontWeight: 700, opacity: el.opacity ?? 1 }}
      >
        {el.text || 'Design note…'}
      </div>
    );
  }
  if (el.kind === 'text') {
    return (
      <div
        className="w-full h-full px-1.5 py-0.5 whitespace-pre-wrap break-words leading-tight overflow-hidden flex items-center"
        style={{
          color: el.color || '#0f172a',
          fontSize: el.fontSize || 13,
          fontWeight: el.bold ? 800 : 600,
          textAlign: el.align || 'left',
          justifyContent: el.align === 'center' ? 'center' : el.align === 'right' ? 'flex-end' : 'flex-start',
          opacity: el.opacity ?? 1,
        }}
      >
        {el.text || 'Text box'}
      </div>
    );
  }
  if (el.kind === 'shape') {
    const col = el.color || '#2563eb';
    if (el.shapeType === 'circle') {
      return (
        <div
          className="w-full h-full rounded-full border-2 shadow-sm"
          style={{ background: el.bgColor || col, borderColor: '#ffffff88', opacity: el.opacity ?? 0.95 }}
        />
      );
    }
    if (el.shapeType === 'triangle') {
      return (
        <svg viewBox="0 0 100 90" preserveAspectRatio="none" className="w-full h-full">
          <polygon
            points="50,4 96,86 4,86"
            fill={el.bgColor || col}
            stroke="#ffffff88"
            strokeWidth="2"
            opacity={el.opacity ?? 0.95}
          />
        </svg>
      );
    }
    return (
      <div
        className="w-full h-full rounded-lg border-2 border-white/60 shadow-sm px-2 py-1 flex items-center justify-center text-[10.5px] font-extrabold text-white overflow-hidden text-center"
        style={{ background: el.bgColor || col, opacity: el.opacity ?? 0.95 }}
      >
        {el.shapeType === 'process' ? el.text || 'Process Box' : el.text || ''}
      </div>
    );
  }
  if (el.kind === 'chart') {
    return <MiniSvgChart el={el} />;
  }
  if (el.kind === 'photo' && el.imageUrl) {
    return (
      <img
        src={el.imageUrl}
        alt={el.text || 'Uploaded asset'}
        draggable={false}
        className="w-full h-full object-fill rounded-lg border border-white/70 shadow-md"
        style={{ opacity: el.opacity ?? 1 }}
      />
    );
  }
  if (el.kind === 'icon') {
    return (
      <div
        className="w-full h-full rounded-xl flex items-center justify-center shadow-md overflow-hidden"
        style={{
          background: el.bgColor || 'rgba(37,99,235,0.14)',
          color: el.color || '#2563eb',
          opacity: el.opacity ?? 1,
        }}
      >
        <i
          className={`fa-solid ${el.iconClass || 'fa-star'}`}
          style={{ fontSize: `clamp(16px, ${Math.max(18, Math.min(72, Math.min(el.w, el.h || 18) * 1.9))}px, 76px)` }}
        />
      </div>
    );
  }
  return null;
}

const HANDLE_DEFS: { id: ResizeHandle; posClass: string; cursor: string; isCorner: boolean }[] = [
  { id: 'nw', posClass: '-top-2 -left-2', cursor: 'nwse-resize', isCorner: true },
  { id: 'ne', posClass: '-top-2 -right-2', cursor: 'nesw-resize', isCorner: true },
  { id: 'sw', posClass: '-bottom-2 -left-2', cursor: 'nesw-resize', isCorner: true },
  { id: 'se', posClass: '-bottom-2 -right-2', cursor: 'nwse-resize', isCorner: true },
  { id: 'n', posClass: '-top-2 left-1/2 -translate-x-1/2', cursor: 'ns-resize', isCorner: false },
  { id: 's', posClass: '-bottom-2 left-1/2 -translate-x-1/2', cursor: 'ns-resize', isCorner: false },
  { id: 'w', posClass: 'top-1/2 -left-2 -translate-y-1/2', cursor: 'ew-resize', isCorner: false },
  { id: 'e', posClass: 'top-1/2 -right-2 -translate-y-1/2', cursor: 'ew-resize', isCorner: false },
];

export default function CollabCanvasStage({
  slide,
  isVersus,
  myLabel,
  partnerLabel,
  partnerElements,
  partnerUpdated,
  showGrid,
  sketchMode,
  sketchColor,
  sketchWidth,
  selectedId,
  onSelectElement,
  onCommitHistory,
  onUpdateElement,
  onEditElement,
  onDuplicateElement,
  onDeleteElement,
  onAddSketchPath,
  onTapTitle,
  onTapSubtitle,
  onDoubleTapEmpty,
  onDoubleTapObject,
}: CollabCanvasStageProps) {
  const theme = STUDIO_THEMES[slide.theme] || STUDIO_THEMES.light;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const lastTapRef = useRef<{ time: number; id: string }>({ time: 0, id: '' });
  const dragRef = useRef<DragState | null>(null);
  const [liveStroke, setLiveStroke] = useState<{ x: number; y: number }[]>([]);
  const [activeSizeReadout, setActiveSizeReadout] = useState<string | null>(null);

  const gridStyle = showGrid
    ? {
        backgroundImage:
          'linear-gradient(to right, rgba(148,163,184,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.22) 1px, transparent 1px)',
        backgroundSize: '20px 20px',
      }
    : undefined;

  const getRelPct = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.min(99, Math.max(1, ((clientX - rect.left) / rect.width) * 100)),
      y: Math.min(99, Math.max(1, ((clientY - rect.top) / rect.height) * 100)),
    };
  };

  const checkDoubleTap = (targetId: string, label: string, clientX: number, clientY: number) => {
    const now = Date.now();
    if (lastTapRef.current.id === targetId && now - lastTapRef.current.time < 320) {
      lastTapRef.current = { time: 0, id: '' };
      if (targetId === '__empty__') onDoubleTapEmpty(clientX, clientY);
      else onDoubleTapObject(targetId, label, clientX, clientY);
      return true;
    }
    lastTapRef.current = { time: now, id: targetId };
    return false;
  };

  const startDrag = (e: React.PointerEvent, state: Omit<DragState, 'moved'>) => {
    e.stopPropagation();
    stageRef.current?.setPointerCapture?.(e.pointerId);
    dragRef.current = { ...state, moved: false };
  };

  const handlePointerDownStage = (e: React.PointerEvent<HTMLDivElement>) => {
    if (sketchMode) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setLiveStroke([getRelPct(e.clientX, e.clientY)]);
      return;
    }
    if (e.target === e.currentTarget) {
      onSelectElement(null);
      checkDoubleTap('__empty__', 'Canvas', e.clientX, e.clientY);
    }
  };

  const handlePointerMoveStage = (e: React.PointerEvent<HTMLDivElement>) => {
    if (sketchMode && liveStroke.length > 0) {
      setLiveStroke((prev) => [...prev, getRelPct(e.clientX, e.clientY)]);
      return;
    }
    const d = dragRef.current;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!d || !rect || rect.width === 0 || rect.height === 0) return;

    const dxPct = ((e.clientX - d.startX) / rect.width) * 100;
    const dyPct = ((e.clientY - d.startY) / rect.height) * 100;

    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 3) {
      d.moved = true;
      onCommitHistory();
    }
    if (!d.moved) return;

    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

    if (d.mode === 'move') {
      const nx = clamp(d.origX + dxPct, 0, Math.max(0, 100 - d.origW));
      const ny = clamp(d.origY + dyPct, 0, Math.max(0, 100 - d.origH));
      onUpdateElement(d.id, { x: nx, y: ny }, false);
      return;
    }

    if (d.mode === 'resize' && d.handle) {
      const minW = 6;
      const minH = 6;
      let left = d.origX;
      let top = d.origY;
      let right = d.origX + d.origW;
      let bottom = d.origY + d.origH;

      // Anchor opposite side/corner strictly!
      if (d.handle.includes('e')) right = clamp(d.origX + d.origW + dxPct, left + minW, 100);
      if (d.handle.includes('w')) left = clamp(d.origX + dxPct, 0, right - minW);
      if (d.handle.includes('s')) bottom = clamp(d.origY + d.origH + dyPct, top + minH, 100);
      if (d.handle.includes('n')) top = clamp(d.origY + dyPct, 0, bottom - minH);

      const nw = Math.round((right - left) * 10) / 10;
      const nh = Math.round((bottom - top) * 10) / 10;
      onUpdateElement(d.id, { x: left, y: top, w: nw, h: nh }, false);
      setActiveSizeReadout(`${Math.round(nw)}% × ${Math.round(nh)}%`);
      return;
    }

    if (d.mode === 'line-start') {
      const nx = clamp(d.origX + dxPct, 1, 99);
      const ny = clamp(d.origY + dyPct, 1, 99);
      const len = Math.round(Math.hypot(d.origX2 - nx, d.origY2 - ny));
      onUpdateElement(d.id, { x: nx, y: ny, x2: d.origX2, y2: d.origY2, w: Math.max(1, len) }, false);
      setActiveSizeReadout(`Length ${len}%`);
      return;
    }

    if (d.mode === 'line-end') {
      const nx2 = clamp(d.origX2 + dxPct, 1, 99);
      const ny2 = clamp(d.origY2 + dyPct, 1, 99);
      const len = Math.round(Math.hypot(nx2 - d.origX, ny2 - d.origY));
      onUpdateElement(d.id, { x: d.origX, y: d.origY, x2: nx2, y2: ny2, w: Math.max(1, len) }, false);
      setActiveSizeReadout(`Length ${len}%`);
      return;
    }

    if (d.mode === 'line-move') {
      const minDx = -Math.min(d.origX, d.origX2) + 1;
      const maxDx = 99 - Math.max(d.origX, d.origX2);
      const minDy = -Math.min(d.origY, d.origY2) + 1;
      const maxDy = 99 - Math.max(d.origY, d.origY2);
      const sx = clamp(dxPct, minDx, maxDx);
      const sy = clamp(dyPct, minDy, maxDy);
      onUpdateElement(
        d.id,
        { x: d.origX + sx, y: d.origY + sy, x2: d.origX2 + sx, y2: d.origY2 + sy },
        false
      );
      return;
    }

    if (d.mode === 'sketch-move' && d.origPoints && d.origBox) {
      const minDx = -d.origBox.minX;
      const maxDx = 100 - d.origBox.maxX;
      const minDy = -d.origBox.minY;
      const maxDy = 100 - d.origBox.maxY;
      const sx = clamp(dxPct, minDx, maxDx);
      const sy = clamp(dyPct, minDy, maxDy);
      onUpdateElement(
        d.id,
        { pathPoints: d.origPoints.map((p) => ({ x: p.x + sx, y: p.y + sy })) },
        false
      );
      return;
    }

    if (d.mode === 'sketch-resize' && d.handle && d.origPoints && d.origBox) {
      const { minX, minY, maxX, maxY } = d.origBox;
      let left = minX;
      let top = minY;
      let right = maxX;
      let bottom = maxY;
      if (d.handle.includes('e')) right = clamp(maxX + dxPct, left + 8, 100);
      if (d.handle.includes('w')) left = clamp(minX + dxPct, 0, right - 8);
      if (d.handle.includes('s')) bottom = clamp(maxY + dyPct, top + 8, 100);
      if (d.handle.includes('n')) top = clamp(minY + dyPct, 0, bottom - 8);

      const ow = Math.max(1, maxX - minX);
      const oh = Math.max(1, maxY - minY);
      const nw = right - left;
      const nh = bottom - top;
      const nextPts = d.origPoints.map((p) => ({
        x: left + ((p.x - minX) / ow) * nw,
        y: top + ((p.y - minY) / oh) * nh,
      }));
      onUpdateElement(d.id, { pathPoints: nextPts }, false);
      setActiveSizeReadout(`${Math.round(nw)}% × ${Math.round(nh)}%`);
    }
  };

  const handlePointerUpStage = () => {
    if (sketchMode && liveStroke.length > 1) {
      onAddSketchPath(liveStroke);
      setLiveStroke([]);
      return;
    }
    setLiveStroke([]);
    if (dragRef.current?.moved) {
      const finished = dragRef.current;
      dragRef.current = null;
      setActiveSizeReadout(null);
      // Sync final position/size/endpoint cleanly once drag ends
      onUpdateElement(finished.id, {}, true);
    } else {
      dragRef.current = null;
      setActiveSizeReadout(null);
    }
  };

  const sketchElements = slide.elements.filter((el) => el.kind === 'sketch' && el.pathPoints?.length);
  const lineElements = slide.elements.filter((el) => isLineElement(el));
  const boxElements = slide.elements.filter((el) => el.kind !== 'sketch' && !isLineElement(el));
  const selectedEl = slide.elements.find((el) => el.id === selectedId) || null;

  // Floating Edit / Duplicate / Delete action bar positioned near selected element
  const renderFloatingToolbar = (el: CanvasElement) => {
    let anchorX = 50;
    let anchorY = 12;
    if (isLineElement(el)) {
      const { x1, y1, x2, y2 } = getLineEndpoints(el);
      anchorX = (x1 + x2) / 2;
      anchorY = Math.min(y1, y2);
    } else if (el.kind === 'sketch' && el.pathPoints?.length) {
      const box = getSketchBox(el.pathPoints);
      anchorX = (box.minX + box.maxX) / 2;
      anchorY = box.minY;
    } else {
      anchorX = el.x + (el.w || 24) / 2;
      anchorY = el.y;
    }
    const clampedLeft = Math.min(72, Math.max(28, anchorX));
    const placeBelow = anchorY < 18;
    const clampedTop = placeBelow
      ? Math.min(82, isLineElement(el) ? Math.max(getLineEndpoints(el).y1, getLineEndpoints(el).y2) + 8 : anchorY + defaultBoxHeight(el) + 6)
      : Math.max(3, anchorY - 14);

    return (
      <div
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="absolute z-40 -translate-x-1/2 flex items-center gap-1 rounded-full bg-slate-950/95 border border-sky-400/50 px-2 py-1 shadow-[0_8px_24px_rgba(0,0,0,0.55)] backdrop-blur-sm"
        style={{ left: `${clampedLeft}%`, top: `${clampedTop}%` }}
      >
        <button
          type="button"
          onClick={() => onEditElement(el)}
          className="px-2 py-1 rounded-full bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-extrabold flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <i className="fa-solid fa-pen text-[9px]" />
          <span>Edit</span>
        </button>
        <button
          type="button"
          onClick={() => onDuplicateElement(el.id)}
          title="Duplicate"
          className="px-2 py-1 rounded-full bg-white/10 hover:bg-white/20 text-slate-100 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
        >
          <i className="fa-solid fa-copy text-[9px]" />
        </button>
        <button
          type="button"
          onClick={() => onDeleteElement(el.id)}
          className="px-2 py-1 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-extrabold flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <i className="fa-solid fa-trash text-[9px]" />
          <span>Delete</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectElement(null)}
          title="Done"
          className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center cursor-pointer"
        >
          <i className="fa-solid fa-check text-[9px]" />
        </button>
      </div>
    );
  };

  const primaryCanvas = (
    <div
      ref={stageRef}
      onPointerDown={handlePointerDownStage}
      onPointerMove={handlePointerMoveStage}
      onPointerUp={handlePointerUpStage}
      onPointerCancel={handlePointerUpStage}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) onDoubleTapEmpty(e.clientX, e.clientY);
      }}
      className={`relative w-full overflow-hidden rounded-2xl shadow-2xl border border-white/15 select-none ${
        sketchMode ? 'cursor-crosshair touch-none' : ''
      } ${isVersus ? 'h-full min-h-[250px]' : 'aspect-[16/10] max-h-[48dvh]'}`}
      style={{ background: theme.bg }}
    >
      {showGrid && <div className="absolute inset-0 pointer-events-none" style={gridStyle} />}

      {/* Versus corner badge */}
      {isVersus && (
        <div className="absolute top-2 left-2 z-20 px-2 py-0.5 rounded-md bg-slate-900/80 text-white text-[9.5px] font-extrabold pointer-events-none">
          {myLabel}
        </div>
      )}

      {/* Live Resize / Length readout */}
      {activeSizeReadout && (
        <div className="absolute top-2 right-2 z-50 px-2.5 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-black shadow-lg pointer-events-none">
          {activeSizeReadout}
        </div>
      )}

      {/* Freehand SVG Sketch layer with tap-to-select hit strokes */}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none z-10">
        {sketchElements.map((s) => {
          const ptsStr = (s.pathPoints || []).map((p) => `${p.x},${p.y}`).join(' ');
          return (
            <g key={s.id}>
              <polyline
                fill="none"
                stroke={s.color || '#2563eb'}
                strokeWidth={s.strokeWidth || 0.9}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={ptsStr}
              />
              {!sketchMode && (
                <polyline
                  fill="none"
                  stroke="transparent"
                  strokeWidth={Math.max(5, (s.strokeWidth || 1) + 4)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={ptsStr}
                  style={{ pointerEvents: 'stroke', cursor: 'move' }}
                  onPointerDown={(e) => {
                    onSelectElement(s.id);
                    const box = getSketchBox(s.pathPoints || []);
                    if (!checkDoubleTap(s.id, 'Sketch', e.clientX, e.clientY)) {
                      startDrag(e, {
                        mode: 'sketch-move',
                        id: s.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: box.minX,
                        origY: box.minY,
                        origW: box.w,
                        origH: box.h,
                        origX2: 0,
                        origY2: 0,
                        origPoints: s.pathPoints,
                        origBox: box,
                      });
                    }
                  }}
                />
              )}
            </g>
          );
        })}
        {liveStroke.length > 1 && (
          <polyline
            fill="none"
            stroke={sketchColor}
            strokeWidth={sketchWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            points={liveStroke.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        )}
      </svg>

      {/* Main Title & Subtitle Zones */}
      <div className="absolute inset-x-[7%] top-[12%] flex flex-col items-center gap-1.5 z-10 pointer-events-none">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!checkDoubleTap('__title__', 'Slide Title', e.clientX, e.clientY)) {
              onTapTitle();
            }
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onDoubleTapObject('__title__', 'Slide Title', e.clientX, e.clientY);
          }}
          className={`pointer-events-auto w-full px-3 py-1.5 rounded-lg border border-dashed text-center font-black leading-tight cursor-pointer transition-colors ${
            selectedId === '__title__' ? 'border-blue-500 ring-2 ring-blue-500/30' : 'border-slate-400/45 hover:border-blue-400'
          } ${isVersus ? 'text-sm sm:text-base' : 'text-lg sm:text-2xl'}`}
          style={{ color: theme.text }}
        >
          {slide.title || 'Tap to add title'}
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!checkDoubleTap('__subtitle__', 'Subtitle', e.clientX, e.clientY)) {
              onTapSubtitle();
            }
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onDoubleTapObject('__subtitle__', 'Subtitle', e.clientX, e.clientY);
          }}
          className={`pointer-events-auto w-[86%] px-2.5 py-1 rounded-lg border border-dashed text-center font-semibold leading-tight cursor-pointer transition-colors ${
            selectedId === '__subtitle__' ? 'border-blue-500 ring-2 ring-blue-500/30' : 'border-slate-400/35 hover:border-blue-400'
          } ${isVersus ? 'text-[10.5px]' : 'text-xs sm:text-sm'}`}
          style={{ color: theme.muted }}
        >
          {slide.subtitle || 'Tap to add subtitle'}
        </button>
      </div>

      {/* Dedicated Vector Lines & Arrows Layer (drag body to move, drag ends to resize/rotate!) */}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none z-20">
        {lineElements.map((el) => {
          const { x1, y1, x2, y2 } = getLineEndpoints(el);
          const col = el.color || '#2563eb';
          const sw = Math.max(0.5, (el.strokeWidth || 4) / 3.2);
          const isSelected = selectedId === el.id;
          const showArrow = el.shapeType === 'arrow' || el.arrowHead;
          const angle = Math.atan2(y2 - y1, x2 - x1);
          const headLen = Math.max(3.4, sw * 2.8);
          const p1x = x2 - headLen * Math.cos(angle - Math.PI / 6);
          const p1y = y2 - headLen * Math.sin(angle - Math.PI / 6);
          const p2x = x2 - headLen * Math.cos(angle + Math.PI / 6);
          const p2y = y2 - headLen * Math.sin(angle + Math.PI / 6);
          return (
            <g key={el.id} opacity={el.opacity ?? 1}>
              {isSelected && (
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="#3b82f6"
                  strokeWidth={sw + 1.4}
                  strokeLinecap="round"
                  opacity="0.35"
                />
              )}
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={col}
                strokeWidth={sw}
                strokeLinecap="round"
                strokeDasharray={el.lineStyle === 'dashed' ? '3,2' : undefined}
              />
              {showArrow && (
                <polygon points={`${x2},${y2} ${p1x},${p1y} ${p2x},${p2y}`} fill={col} />
              )}
              {!sketchMode && (
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="transparent"
                  strokeWidth="7"
                  strokeLinecap="round"
                  style={{ pointerEvents: 'stroke', cursor: 'move' }}
                  onPointerDown={(e) => {
                    onSelectElement(el.id);
                    if (!checkDoubleTap(el.id, el.shapeType === 'arrow' ? 'Arrow' : 'Line', e.clientX, e.clientY)) {
                      startDrag(e, {
                        mode: 'line-move',
                        id: el.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: x1,
                        origY: y1,
                        origW: Math.abs(x2 - x1),
                        origH: Math.abs(y2 - y1),
                        origX2: x2,
                        origY2: y2,
                      });
                    }
                  }}
                />
              )}
            </g>
          );
        })}
      </svg>

      {/* Selected Line / Arrow Interactive Endpoint Handles (HTML circles so they stay perfectly round & finger-friendly!) */}
      {selectedEl && isLineElement(selectedEl) && (() => {
        const { x1, y1, x2, y2 } = getLineEndpoints(selectedEl);
        return (
          <>
            <button
              type="button"
              aria-label="Drag line start"
              onPointerDown={(e) =>
                startDrag(e, {
                  mode: 'line-start',
                  id: selectedEl.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: x1,
                  origY: y1,
                  origW: Math.abs(x2 - x1),
                  origH: Math.abs(y2 - y1),
                  origX2: x2,
                  origY2: y2,
                })
              }
              className="absolute z-30 -translate-x-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
              style={{ left: `${x1}%`, top: `${y1}%` }}
            >
              <span className="w-3.5 h-3.5 rounded-full bg-white border-[2.5px] border-blue-600 shadow-md" />
            </button>
            <button
              type="button"
              aria-label="Drag line end"
              onPointerDown={(e) =>
                startDrag(e, {
                  mode: 'line-end',
                  id: selectedEl.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: x1,
                  origY: y1,
                  origW: Math.abs(x2 - x1),
                  origH: Math.abs(y2 - y1),
                  origX2: x2,
                  origY2: y2,
                })
              }
              className="absolute z-30 -translate-x-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
              style={{ left: `${x2}%`, top: `${y2}%` }}
            >
              <span className="w-3.5 h-3.5 rounded-full bg-sky-400 border-[2.5px] border-white shadow-md" />
            </button>
          </>
        );
      })()}

      {/* Selected Sketch Bounding Box + 8 Resize Handles */}
      {selectedEl && selectedEl.kind === 'sketch' && selectedEl.pathPoints?.length && (() => {
        const box = getSketchBox(selectedEl.pathPoints);
        return (
          <div
            onPointerDown={(e) => {
              startDrag(e, {
                mode: 'sketch-move',
                id: selectedEl.id,
                startX: e.clientX,
                startY: e.clientY,
                origX: box.minX,
                origY: box.minY,
                origW: box.w,
                origH: box.h,
                origX2: 0,
                origY2: 0,
                origPoints: selectedEl.pathPoints,
                origBox: box,
              });
            }}
            className="absolute z-30 border-2 border-dashed border-blue-500 rounded-lg cursor-move touch-none"
            style={{ left: `${box.minX}%`, top: `${box.minY}%`, width: `${box.w}%`, height: `${box.h}%` }}
          >
            {HANDLE_DEFS.map((h) => (
              <button
                key={h.id}
                type="button"
                aria-label={`Resize ${h.id}`}
                onPointerDown={(e) =>
                  startDrag(e, {
                    mode: 'sketch-resize',
                    id: selectedEl.id,
                    handle: h.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: box.minX,
                    origY: box.minY,
                    origW: box.w,
                    origH: box.h,
                    origX2: 0,
                    origY2: 0,
                    origPoints: selectedEl.pathPoints,
                    origBox: box,
                  })
                }
                className={`absolute ${h.posClass} w-6 h-6 flex items-center justify-center touch-none`}
                style={{ cursor: h.cursor }}
              >
                <span
                  className={
                    h.isCorner
                      ? 'w-3 h-3 rounded-full bg-white border-2 border-blue-600 shadow'
                      : h.id === 'n' || h.id === 's'
                      ? 'w-4 h-1.5 rounded-full bg-blue-600 border border-white shadow'
                      : 'w-1.5 h-4 rounded-full bg-blue-600 border border-white shadow'
                  }
                />
              </button>
            ))}
          </div>
        );
      })()}

      {/* Draggable & 8-Point Resizable Box Elements (Text, Red Notes, Shapes, Charts, Photos, Icons) */}
      {boxElements.map((el) => {
        const selected = selectedId === el.id;
        const boxH = defaultBoxHeight(el);
        return (
          <div
            key={el.id}
            onPointerDown={(e) => {
              if (sketchMode) return;
              onSelectElement(el.id);
              const didDouble = checkDoubleTap(el.id, el.kind.replace('_', ' '), e.clientX, e.clientY);
              if (!didDouble) {
                startDrag(e, {
                  mode: 'move',
                  id: el.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: el.x,
                  origY: el.y,
                  origW: el.w,
                  origH: boxH,
                  origX2: 0,
                  origY2: 0,
                });
              }
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onSelectElement(el.id);
              onDoubleTapObject(el.id, el.kind.replace('_', ' '), e.clientX, e.clientY);
            }}
            className={`absolute z-20 cursor-move touch-none ${
              selected ? 'z-30 ring-2 ring-blue-500 rounded-lg' : ''
            }`}
            style={{
              left: `${el.x}%`,
              top: `${el.y}%`,
              width: `${el.w}%`,
              height: `${boxH}%`,
            }}
          >
            {renderElementContent(el)}

            {/* 4 Corners (scale from opposite corner) + 4 Sides (shrink/grow one side only!) */}
            {selected &&
              HANDLE_DEFS.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  aria-label={`Resize ${h.id}`}
                  onPointerDown={(e) =>
                    startDrag(e, {
                      mode: 'resize',
                      id: el.id,
                      handle: h.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: el.x,
                      origY: el.y,
                      origW: el.w,
                      origH: boxH,
                      origX2: 0,
                      origY2: 0,
                    })
                  }
                  className={`absolute ${h.posClass} z-30 w-6 h-6 flex items-center justify-center touch-none`}
                  style={{ cursor: h.cursor }}
                >
                  <span
                    className={
                      h.isCorner
                        ? 'w-3 h-3 rounded-full bg-white border-2 border-blue-600 shadow-md'
                        : h.id === 'n' || h.id === 's'
                        ? 'w-4 h-1.5 rounded-full bg-blue-600 border border-white shadow-md'
                        : 'w-1.5 h-4 rounded-full bg-blue-600 border border-white shadow-md'
                    }
                  />
                </button>
              ))}
          </div>
        );
      })}

      {/* Floating Edit / Duplicate / Delete Toolbar for Selected Object */}
      {selectedEl && !sketchMode && renderFloatingToolbar(selectedEl)}
    </div>
  );

  if (!isVersus) {
    return (
      <div className="w-full h-full flex items-center justify-center p-2 sm:p-4">
        <div className="w-full max-w-[680px]">{primaryCanvas}</div>
      </div>
    );
  }

  return (
    <div className="w-full h-full grid grid-cols-2 gap-2 p-2 min-h-0">
      <div className="flex flex-col min-h-0">{primaryCanvas}</div>
      <div
        className="relative h-full min-h-[250px] overflow-hidden rounded-2xl border border-emerald-400/35 shadow-xl"
        style={{ background: theme.bg }}
      >
        <div className="absolute top-2 left-2 right-2 z-20 flex items-center justify-between gap-1">
          <span className="px-2 py-0.5 rounded-md bg-rose-600/85 text-white text-[9.5px] font-extrabold truncate">
            {partnerLabel}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded-md text-[9px] font-extrabold shrink-0 ${
              partnerUpdated ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800/80 text-slate-200'
            }`}
          >
            {partnerUpdated ? '✓ Shared' : 'Waiting'}
          </span>
        </div>

        {/* Partner's SVG sketches & lines */}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none z-10">
          {partnerElements
            .filter((el) => el.kind === 'sketch' && el.pathPoints?.length)
            .map((s) => (
              <polyline
                key={s.id}
                fill="none"
                stroke={s.color || '#ef4444'}
                strokeWidth={s.strokeWidth || 0.9}
                strokeLinecap="round"
                points={(s.pathPoints || []).map((p) => `${p.x},${p.y}`).join(' ')}
              />
            ))}
          {partnerElements
            .filter((el) => isLineElement(el))
            .map((el) => {
              const { x1, y1, x2, y2 } = getLineEndpoints(el);
              return (
                <line
                  key={el.id}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={el.color || '#ef4444'}
                  strokeWidth={Math.max(0.5, (el.strokeWidth || 4) / 3.2)}
                  strokeLinecap="round"
                  strokeDasharray={el.lineStyle === 'dashed' ? '3,2' : undefined}
                />
              );
            })}
        </svg>

        {partnerElements.length === 0 ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center text-slate-500">
            <i className="fa-solid fa-people-arrows text-xl mb-1.5 text-slate-400" />
            <div className="text-[10.5px] font-bold">Partner&apos;s Live Canvas</div>
            <div className="text-[9.5px] leading-snug mt-0.5">
              Share your invite code so a teammate can design side-by-side here.
            </div>
          </div>
        ) : (
          partnerElements
            .filter((el) => el.kind !== 'sketch' && !isLineElement(el))
            .map((el) => (
              <div
                key={el.id}
                className="absolute z-10 pointer-events-none"
                style={{
                  left: `${el.x}%`,
                  top: `${el.y}%`,
                  width: `${el.w}%`,
                  height: `${defaultBoxHeight(el)}%`,
                }}
              >
                {renderElementContent(el)}
              </div>
            ))
        )}
      </div>
    </div>
  );
}
