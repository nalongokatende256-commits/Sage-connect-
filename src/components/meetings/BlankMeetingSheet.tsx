import React, { useEffect, useRef, useState } from 'react';
import { MeetingRole } from '../../types';
import { compressGalleryImage } from '../../storage';

export type SheetTool =
  | 'select'
  | 'text'
  | 'pen'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'circle'
  | 'sticky';

export type SheetBgStyle = 'blank' | 'dots' | 'ruled';

export interface SheetPoint {
  x: number;
  y: number;
}

export interface SheetItem {
  id: string;
  kind: 'pen' | 'line' | 'arrow' | 'rect' | 'circle' | 'text' | 'sticky' | 'stamp' | 'image';
  x: number; // % 0..100
  y: number; // % 0..100
  w?: number; // %
  h?: number; // %
  x2?: number; // % for line/arrow end
  y2?: number; // % for line/arrow end
  points?: SheetPoint[]; // for pen
  color: string;
  filled?: boolean;
  strokeWidth?: number;
  text?: string;
  src?: string;
}

const COLORS = ['#0f172a', '#2563eb', '#059669', '#e11d48', '#d97706', '#7c3aed'];
const STAMPS = [
  { label: 'APPROVED', color: '#059669' },
  { label: 'GREAT IDEA', color: '#d97706' },
  { label: 'ACTION ITEM', color: '#2563eb' },
  { label: 'IMPORTANT', color: '#e11d48' },
  { label: 'QUESTION', color: '#7c3aed' },
];

interface BlankMeetingSheetProps {
  storageKey: string;
  role: MeetingRole;
  ownerName: string;
  designOpen: boolean;
  onCloseDesign: () => void;
  onDoubleTap: (clientX: number, clientY: number) => void;
  speakingApprovedBanner?: boolean;
  onDismissSpeakingBanner?: () => void;
  activeNotice?: string | null;
}

export default function BlankMeetingSheet({
  storageKey,
  role,
  ownerName,
  designOpen,
  onCloseDesign,
  onDoubleTap,
  speakingApprovedBanner,
  onDismissSpeakingBanner,
  activeNotice,
}: BlankMeetingSheetProps) {
  const [items, setItems] = useState<SheetItem[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as SheetItem[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [bgStyle, setBgStyle] = useState<SheetBgStyle>('blank');
  const [tool, setTool] = useState<SheetTool>('select');
  const [color, setColor] = useState(
    role === 'chairperson' ? '#d97706' : role === 'secretary' ? '#2563eb' : '#059669'
  );
  const [filled, setFilled] = useState(false);
  const [strokeWidth, setStrokeWidth] = useState(2.5);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [showStamps, setShowStamps] = useState(false);

  // Drawing / dragging state
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const lastTapRef = useRef<{ t: number; x: number; y: number }>({ t: 0, x: 0, y: 0 });
  const drawDraftRef = useRef<SheetItem | null>(null);
  const [draftItem, setDraftItem] = useState<SheetItem | null>(null);
  const dragRef = useRef<{
    mode: 'move' | 'resize' | 'end1' | 'end2';
    id: string;
    startX: number;
    startY: number;
    orig: SheetItem;
  } | null>(null);

  // Reload items when storageKey changes (e.g. switching User / Chair / Secretary in Test mode)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      setItems(raw ? (JSON.parse(raw) as SheetItem[]) : []);
    } catch {
      setItems([]);
    }
    setSelectedId(null);
    setEditingTextId(null);
    setDraftItem(null);
    setShowStamps(false);
    setColor(role === 'chairperson' ? '#d97706' : role === 'secretary' ? '#2563eb' : '#059669');
  }, [storageKey, role]);

  // Persist items for this role's personal blank sheet
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
    } catch {
      // ignore
    }
  }, [storageKey, items]);

  const toPct = (clientX: number, clientY: number): SheetPoint => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 50, y: 50 };
    return {
      x: Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)),
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-sheet-ui="true"]')) return;

    // Double-tap anywhere on blank space sheet opens this person's personal Widget Wheel!
    if (!designOpen || tool === 'select') {
      const now = Date.now();
      const prev = lastTapRef.current;
      const dist = Math.hypot(e.clientX - prev.x, e.clientY - prev.y);
      if (now - prev.t < 330 && dist < 44) {
        lastTapRef.current = { t: 0, x: 0, y: 0 };
        setSelectedId(null);
        setEditingTextId(null);
        onDoubleTap(e.clientX, e.clientY);
        return;
      }
      lastTapRef.current = { t: now, x: e.clientX, y: e.clientY };
    }

    // Clicked empty space -> deselect
    if (!target.closest('[data-sheet-item="true"]')) {
      setSelectedId(null);
      setEditingTextId(null);
    } else {
      return;
    }

    const pt = toPct(e.clientX, e.clientY);

    // If user is in Design mode with a drawing/creation tool active
    if (designOpen && tool === 'text') {
      const newItem: SheetItem = {
        id: `txt-${Date.now()}`,
        kind: 'text',
        x: Math.min(72, Math.max(4, pt.x)),
        y: Math.min(86, Math.max(4, pt.y)),
        w: 38,
        h: 10,
        color,
        text: '',
      };
      setItems((p) => [...p, newItem]);
      setSelectedId(newItem.id);
      setEditingTextId(newItem.id);
      setTool('select');
      return;
    }

    if (designOpen && tool === 'sticky') {
      const newItem: SheetItem = {
        id: `stk-${Date.now()}`,
        kind: 'sticky',
        x: Math.min(64, Math.max(4, pt.x - 16)),
        y: Math.min(78, Math.max(4, pt.y - 6)),
        w: 34,
        h: 18,
        color: color === '#0f172a' ? '#d97706' : color,
        filled: true,
        text: '',
      };
      setItems((p) => [...p, newItem]);
      setSelectedId(newItem.id);
      setEditingTextId(newItem.id);
      setTool('select');
      return;
    }

    if (designOpen && (tool === 'pen' || tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'circle')) {
      e.currentTarget.setPointerCapture(e.pointerId);
      const draft: SheetItem =
        tool === 'pen'
          ? { id: `pen-${Date.now()}`, kind: 'pen', x: pt.x, y: pt.y, points: [pt], color, strokeWidth }
          : tool === 'line' || tool === 'arrow'
          ? {
              id: `${tool}-${Date.now()}`,
              kind: tool,
              x: pt.x,
              y: pt.y,
              x2: pt.x,
              y2: pt.y,
              color,
              strokeWidth,
            }
          : {
              id: `${tool}-${Date.now()}`,
              kind: tool,
              x: pt.x,
              y: pt.y,
              w: 1,
              h: 1,
              color,
              filled,
              strokeWidth,
            };
      drawDraftRef.current = draft;
      setDraftItem(draft);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // Handle dragging/resizing an existing item
    if (dragRef.current) {
      const pt = toPct(e.clientX, e.clientY);
      const { mode, id, startX, startY, orig } = dragRef.current;
      const dx = pt.x - startX;
      const dy = pt.y - startY;
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== id) return it;
          if (mode === 'move') {
            if (it.kind === 'line' || it.kind === 'arrow') {
              return {
                ...it,
                x: Math.max(0, Math.min(100, (orig.x || 0) + dx)),
                y: Math.max(0, Math.min(100, (orig.y || 0) + dy)),
                x2: Math.max(0, Math.min(100, (orig.x2 ?? orig.x) + dx)),
                y2: Math.max(0, Math.min(100, (orig.y2 ?? orig.y) + dy)),
              };
            }
            if (it.kind === 'pen' && orig.points) {
              return {
                ...it,
                x: orig.x + dx,
                y: orig.y + dy,
                points: orig.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
              };
            }
            return {
              ...it,
              x: Math.max(0, Math.min(92, orig.x + dx)),
              y: Math.max(0, Math.min(92, orig.y + dy)),
            };
          }
          if (mode === 'resize') {
            return {
              ...it,
              w: Math.max(8, Math.min(90, (orig.w || 22) + dx)),
              h: Math.max(6, Math.min(75, (orig.h || 14) + dy)),
            };
          }
          if (mode === 'end1') {
            return { ...it, x: pt.x, y: pt.y };
          }
          if (mode === 'end2') {
            return { ...it, x2: pt.x, y2: pt.y };
          }
          return it;
        })
      );
      return;
    }

    // Handle active drawing
    const draft = drawDraftRef.current;
    if (!draft) return;
    const pt = toPct(e.clientX, e.clientY);
    let updated: SheetItem;
    if (draft.kind === 'pen') {
      updated = { ...draft, points: [...(draft.points || []), pt] };
    } else if (draft.kind === 'line' || draft.kind === 'arrow') {
      updated = { ...draft, x2: pt.x, y2: pt.y };
    } else {
      updated = {
        ...draft,
        w: Math.max(2, Math.abs(pt.x - draft.x)),
        h: Math.max(2, Math.abs(pt.y - draft.y)),
      };
    }
    drawDraftRef.current = updated;
    setDraftItem(updated);
  };

  const handleCanvasPointerUp = () => {
    if (dragRef.current) {
      dragRef.current = null;
      return;
    }
    const draft = drawDraftRef.current;
    if (!draft) return;
    drawDraftRef.current = null;
    setDraftItem(null);

    // Avoid accidental 1px dot clicks
    const bigEnough =
      draft.kind === 'pen'
        ? (draft.points?.length || 0) >= 2
        : draft.kind === 'line' || draft.kind === 'arrow'
        ? Math.hypot((draft.x2 ?? draft.x) - draft.x, (draft.y2 ?? draft.y) - draft.y) >= 2.2
        : (draft.w || 0) >= 3 || (draft.h || 0) >= 3;

    if (bigEnough) {
      setItems((p) => [...p, draft]);
      setSelectedId(draft.id);
    }
  };

  const startDrag = (
    e: React.PointerEvent,
    item: SheetItem,
    mode: 'move' | 'resize' | 'end1' | 'end2'
  ) => {
    e.stopPropagation();
    const pt = toPct(e.clientX, e.clientY);
    setSelectedId(item.id);
    dragRef.current = { mode, id: item.id, startX: pt.x, startY: pt.y, orig: item };
    canvasRef.current?.setPointerCapture(e.pointerId);
  };

  const addQuickText = () => {
    const item: SheetItem = {
      id: `txt-${Date.now()}`,
      kind: 'text',
      x: 10,
      y: 18 + ((items.length * 6) % 45),
      w: 58,
      h: 10,
      color: '#0f172a',
      text: '',
    };
    setItems((p) => [...p, item]);
    setSelectedId(item.id);
    setEditingTextId(item.id);
  };

  const addStamp = (label: string, stampColor: string) => {
    const item: SheetItem = {
      id: `stp-${Date.now()}`,
      kind: 'stamp',
      x: 24 + ((items.length * 5) % 30),
      y: 22 + ((items.length * 6) % 40),
      w: 32,
      h: 9,
      color: stampColor,
      text: label,
    };
    setItems((p) => [...p, item]);
    setSelectedId(item.id);
    setShowStamps(false);
    setTool('select');
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await compressGalleryImage(file);
      const item: SheetItem = {
        id: `img-${Date.now()}`,
        kind: 'image',
        x: 18,
        y: 20,
        w: 44,
        h: 28,
        color: '#0f172a',
        src: url,
      };
      setItems((p) => [...p, item]);
      setSelectedId(item.id);
      setTool('select');
    } catch {
      // ignore invalid file
    } finally {
      e.target.value = '';
    }
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    setItems((p) => p.filter((x) => x.id !== selectedId));
    setSelectedId(null);
    setEditingTextId(null);
  };

  const toggleFillSelected = () => {
    if (!selectedId) return;
    setItems((p) =>
      p.map((it) => (it.id === selectedId ? { ...it, filled: !it.filled } : it))
    );
  };

  const selectedItem = items.find((i) => i.id === selectedId) || null;
  const allDrawable = draftItem ? [...items, draftItem] : items;

  const roleAccent =
    role === 'chairperson'
      ? { ring: 'border-amber-400', badge: 'bg-amber-100 text-amber-900', label: 'Chairperson Blank Sheet' }
      : role === 'secretary'
      ? { ring: 'border-sky-400', badge: 'bg-sky-100 text-sky-900', label: 'Secretary Blank Sheet' }
      : { ring: 'border-emerald-400', badge: 'bg-emerald-100 text-emerald-900', label: 'My Blank Sheet' };

  const bgClass =
    bgStyle === 'dots'
      ? 'bg-white [background-image:radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:20px_20px]'
      : bgStyle === 'ruled'
      ? 'bg-white [background-image:repeating-linear-gradient(to_bottom,transparent_0px,transparent_27px,#e2e8f0_28px)]'
      : 'bg-white';

  return (
    <div className="relative flex-1 min-h-0 w-full flex flex-col overflow-hidden bg-slate-100 p-2 sm:p-3">
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void handleImagePick(e)} />

      {/* Live Notifications Strip inside Sheet (only when something happens!) */}
      {speakingApprovedBanner && (
        <div
          data-sheet-ui="true"
          className="mb-2 rounded-2xl bg-amber-300 text-slate-950 px-3.5 py-2 text-xs font-black flex items-center justify-between gap-2 shadow-md shrink-0"
        >
          <span>
            <i className="fa-solid fa-microphone mr-1.5" />
            Chairperson approved you to speak!
          </span>
          {onDismissSpeakingBanner && (
            <button
              type="button"
              onClick={onDismissSpeakingBanner}
              className="px-2.5 py-1 rounded-xl bg-slate-950 text-white text-[10px] font-black cursor-pointer"
            >
              Done
            </button>
          )}
        </div>
      )}

      {activeNotice && !speakingApprovedBanner && (
        <div
          data-sheet-ui="true"
          className="mb-2 rounded-xl bg-slate-900/90 text-white px-3 py-1.5 text-[11px] font-bold flex items-center justify-between gap-2 shadow shrink-0"
        >
          <span className="truncate">{activeNotice}</span>
        </div>
      )}

      {/* THE BLANK SPACE SHEET CANVAS */}
      <div
        ref={canvasRef}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        className={`relative flex-1 min-h-0 w-full rounded-[24px] border border-slate-200 shadow-inner overflow-hidden touch-none select-none ${bgClass}`}
      >
        {/* Subtle Empty State Watermark — disappears once user adds notes or designs */}
        {items.length === 0 && !draftItem && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 pointer-events-none">
            <div className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider mb-3 ${roleAccent.badge}`}>
              {roleAccent.label} · {ownerName}
            </div>
            <div className="w-16 h-16 rounded-full border-2 border-dashed border-slate-300 flex items-center justify-center text-slate-300 mb-3">
              <i className="fa-solid fa-hand-pointer text-2xl" />
            </div>
            <p className="text-sm font-black text-slate-400">
              Double-tap anywhere for your Widget Wheel
            </p>
            <p className="text-[11.5px] font-medium text-slate-400/90 mt-1 max-w-[260px] leading-snug">
              Your wheel is your personal power to switch tabs, raise hand, send compliments, make designs &amp; view reports.
            </p>
          </div>
        )}

        {/* SVG Layer for Pen, Lines, Arrows, Rectangles, Circles */}
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            {COLORS.map((c) => (
              <marker
                key={c}
                id={`arr-${c.replace('#', '')}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="4.5"
                markerHeight="4.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill={c} />
              </marker>
            ))}
          </defs>
          {allDrawable.map((it) => {
            const isSel = it.id === selectedId;
            const sw = (it.strokeWidth || 2.5) * 0.35;
            if (it.kind === 'pen' && it.points && it.points.length >= 2) {
              const d = it.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
              return (
                <path
                  key={it.id}
                  d={d}
                  fill="none"
                  stroke={it.color}
                  strokeWidth={isSel ? sw + 0.6 : sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  data-sheet-item="true"
                  className="pointer-events-auto cursor-pointer"
                  onPointerDown={(e) => startDrag(e, it, 'move')}
                />
              );
            }
            if (it.kind === 'line' || it.kind === 'arrow') {
              const x2 = it.x2 ?? it.x;
              const y2 = it.y2 ?? it.y;
              return (
                <g key={it.id} data-sheet-item="true" className="pointer-events-auto cursor-pointer">
                  <line
                    x1={it.x}
                    y1={it.y}
                    x2={x2}
                    y2={y2}
                    stroke="transparent"
                    strokeWidth="4.5"
                    onPointerDown={(e) => startDrag(e, it, 'move')}
                  />
                  <line
                    x1={it.x}
                    y1={it.y}
                    x2={x2}
                    y2={y2}
                    stroke={it.color}
                    strokeWidth={isSel ? sw + 0.45 : sw}
                    strokeLinecap="round"
                    markerEnd={it.kind === 'arrow' ? `url(#arr-${it.color.replace('#', '')})` : undefined}
                    onPointerDown={(e) => startDrag(e, it, 'move')}
                  />
                </g>
              );
            }
            if (it.kind === 'rect') {
              return (
                <rect
                  key={it.id}
                  x={it.x}
                  y={it.y}
                  width={it.w || 18}
                  height={it.h || 12}
                  rx="1.2"
                  fill={it.filled ? it.color : 'transparent'}
                  fillOpacity={it.filled ? 0.92 : 0}
                  stroke={it.color}
                  strokeWidth={isSel ? sw + 0.45 : sw}
                  data-sheet-item="true"
                  className="pointer-events-auto cursor-move"
                  onPointerDown={(e) => startDrag(e, it, 'move')}
                />
              );
            }
            if (it.kind === 'circle') {
              const w = it.w || 18;
              const h = it.h || 18;
              return (
                <ellipse
                  key={it.id}
                  cx={it.x + w / 2}
                  cy={it.y + h / 2}
                  rx={w / 2}
                  ry={h / 2}
                  fill={it.filled ? it.color : 'transparent'}
                  fillOpacity={it.filled ? 0.92 : 0}
                  stroke={it.color}
                  strokeWidth={isSel ? sw + 0.45 : sw}
                  data-sheet-item="true"
                  className="pointer-events-auto cursor-move"
                  onPointerDown={(e) => startDrag(e, it, 'move')}
                />
              );
            }
            return null;
          })}
        </svg>

        {/* HTML Overlay Items: Text, Sticky Notes, Stamps, Images */}
        {items.map((it) => {
          const isSel = it.id === selectedId;
          const isEditing = it.id === editingTextId;

          if (it.kind === 'text') {
            return (
              <div
                key={it.id}
                data-sheet-item="true"
                onPointerDown={(e) => {
                  if (isEditing) return;
                  startDrag(e, it, 'move');
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setSelectedId(it.id);
                  setEditingTextId(it.id);
                }}
                className={`absolute rounded-xl px-2 py-1 ${
                  isSel ? 'ring-2 ring-blue-500 bg-blue-50/40' : 'hover:ring-1 hover:ring-slate-300'
                }`}
                style={{ left: `${it.x}%`, top: `${it.y}%`, width: `${it.w || 42}%`, minHeight: '28px' }}
              >
                {isEditing ? (
                  <textarea
                    autoFocus
                    rows={2}
                    value={it.text || ''}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((x) => (x.id === it.id ? { ...x, text: e.target.value } : x))
                      )
                    }
                    onBlur={() => setEditingTextId(null)}
                    placeholder="Type here..."
                    className="w-full bg-white/90 rounded-lg px-1.5 py-0.5 text-xs font-semibold outline-none resize-none border border-blue-300"
                    style={{ color: it.color }}
                  />
                ) : (
                  <div
                    className="text-xs font-bold whitespace-pre-wrap break-words cursor-move"
                    style={{ color: it.color }}
                  >
                    {it.text || 'Tap Edit to type…'}
                  </div>
                )}
              </div>
            );
          }

          if (it.kind === 'sticky') {
            return (
              <div
                key={it.id}
                data-sheet-item="true"
                onPointerDown={(e) => {
                  if (isEditing) return;
                  startDrag(e, it, 'move');
                }}
                className={`absolute rounded-2xl p-2.5 shadow-md flex flex-col ${
                  isSel ? 'ring-2 ring-slate-900' : ''
                }`}
                style={{
                  left: `${it.x}%`,
                  top: `${it.y}%`,
                  width: `${it.w || 34}%`,
                  height: `${it.h || 18}%`,
                  backgroundColor: `${it.color}22`,
                  borderLeft: `4px solid ${it.color}`,
                }}
              >
                {isEditing ? (
                  <textarea
                    autoFocus
                    value={it.text || ''}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((x) => (x.id === it.id ? { ...x, text: e.target.value } : x))
                      )
                    }
                    onBlur={() => setEditingTextId(null)}
                    placeholder="Write sticky note..."
                    className="w-full flex-1 bg-transparent text-[11px] font-bold text-slate-900 outline-none resize-none"
                  />
                ) : (
                  <div className="text-[11px] font-bold text-slate-900 whitespace-pre-wrap break-words overflow-hidden">
                    {it.text || 'Sticky note (tap Edit)'}
                  </div>
                )}
              </div>
            );
          }

          if (it.kind === 'stamp') {
            return (
              <div
                key={it.id}
                data-sheet-item="true"
                onPointerDown={(e) => startDrag(e, it, 'move')}
                className={`absolute rounded-xl border-2 px-3 py-1.5 flex items-center justify-center font-black text-[11px] tracking-wider -rotate-6 shadow-sm cursor-move ${
                  isSel ? 'ring-2 ring-blue-500' : ''
                }`}
                style={{
                  left: `${it.x}%`,
                  top: `${it.y}%`,
                  borderColor: it.color,
                  color: it.color,
                  backgroundColor: it.filled ? `${it.color}1f` : 'rgba(255,255,255,0.88)',
                }}
              >
                {it.text}
              </div>
            );
          }

          if (it.kind === 'image' && it.src) {
            return (
              <div
                key={it.id}
                data-sheet-item="true"
                onPointerDown={(e) => startDrag(e, it, 'move')}
                className={`absolute rounded-xl overflow-hidden shadow-md cursor-move ${
                  isSel ? 'ring-2 ring-blue-500' : ''
                }`}
                style={{
                  left: `${it.x}%`,
                  top: `${it.y}%`,
                  width: `${it.w || 42}%`,
                  height: `${it.h || 26}%`,
                }}
              >
                <img src={it.src} alt="Sheet design" className="w-full h-full object-cover pointer-events-none" />
              </div>
            );
          }
          return null;
        })}

        {/* Selection Handles: Resize corner for shapes/sticky/images & End handles for lines/arrows */}
        {selectedItem && (selectedItem.kind === 'line' || selectedItem.kind === 'arrow') && (
          <>
            <button
              type="button"
              data-sheet-item="true"
              aria-label="Drag line start"
              onPointerDown={(e) => startDrag(e, selectedItem, 'end1')}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-white border-2 border-blue-600 shadow-md cursor-grab"
              style={{ left: `${selectedItem.x}%`, top: `${selectedItem.y}%` }}
            />
            <button
              type="button"
              data-sheet-item="true"
              aria-label="Drag line end"
              onPointerDown={(e) => startDrag(e, selectedItem, 'end2')}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-blue-600 border-2 border-white shadow-md cursor-grab"
              style={{ left: `${selectedItem.x2 ?? selectedItem.x}%`, top: `${selectedItem.y2 ?? selectedItem.y}%` }}
            />
          </>
        )}

        {selectedItem &&
          (selectedItem.kind === 'rect' ||
            selectedItem.kind === 'circle' ||
            selectedItem.kind === 'sticky' ||
            selectedItem.kind === 'image') && (
            <button
              type="button"
              data-sheet-item="true"
              aria-label="Resize"
              onPointerDown={(e) => startDrag(e, selectedItem, 'resize')}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-blue-600 border-2 border-white text-white shadow-lg flex items-center justify-center cursor-nwse-resize"
              style={{
                left: `${selectedItem.x + (selectedItem.w || 20)}%`,
                top: `${selectedItem.y + (selectedItem.h || 14)}%`,
              }}
            >
              <i className="fa-solid fa-up-right-and-down-left-from-center text-[9px]" />
            </button>
          )}

        {/* Selected Item Floating Action Bar (Edit / Fill / Delete) */}
        {selectedItem && !editingTextId && (
          <div
            data-sheet-ui="true"
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-slate-900 text-white shadow-xl"
          >
            {(selectedItem.kind === 'text' || selectedItem.kind === 'sticky') && (
              <button
                type="button"
                onClick={() => setEditingTextId(selectedItem.id)}
                className="px-2.5 py-1 rounded-full bg-blue-600 text-[10.5px] font-black cursor-pointer"
              >
                Edit
              </button>
            )}
            {(selectedItem.kind === 'rect' || selectedItem.kind === 'circle' || selectedItem.kind === 'stamp') && (
              <button
                type="button"
                onClick={toggleFillSelected}
                className={`px-2.5 py-1 rounded-full text-[10.5px] font-black cursor-pointer ${
                  selectedItem.filled ? 'bg-amber-400 text-slate-950' : 'bg-white/20 text-white'
                }`}
              >
                {selectedItem.filled ? 'Unfill' : 'Fill'}
              </button>
            )}
            <button
              type="button"
              onClick={deleteSelected}
              className="px-2.5 py-1 rounded-full bg-rose-600 text-[10.5px] font-black cursor-pointer flex items-center gap-1"
            >
              <i className="fa-solid fa-trash text-[9px]" />
              <span>Delete</span>
            </button>
          </div>
        )}

        {/* Stamp Picker Drawer inside Design Mode */}
        {designOpen && showStamps && (
          <div
            data-sheet-ui="true"
            className="absolute bottom-3 left-3 right-3 z-30 rounded-2xl bg-white border border-slate-200 p-2.5 shadow-xl flex flex-wrap gap-1.5 justify-center"
          >
            {STAMPS.map((st) => (
              <button
                key={st.label}
                type="button"
                onClick={() => addStamp(st.label, st.color)}
                className="px-3 py-1.5 rounded-xl border-2 text-[10px] font-black cursor-pointer"
                style={{ borderColor: st.color, color: st.color }}
              >
                {st.label}
              </button>
            ))}
          </div>
        )}

        {/* Quick Text FAB (super lightweight, keeps blank sheet crisp) */}
        {!designOpen && items.length > 0 && (
          <button
            type="button"
            data-sheet-ui="true"
            onClick={addQuickText}
            className="absolute bottom-3 right-3 z-20 px-3 py-2 rounded-full bg-slate-900/85 hover:bg-slate-900 text-white text-[10.5px] font-black shadow-lg cursor-pointer flex items-center gap-1.5"
          >
            <i className="fa-solid fa-i-cursor text-[10px]" />
            <span>Type</span>
          </button>
        )}
      </div>

      {/* Collapsible Design Studio Dock (ONLY appears when opened from the Widget Wheel!) */}
      {designOpen && (
        <div
          data-sheet-ui="true"
          className="mt-2 rounded-2xl bg-white border border-slate-200 p-2.5 shadow-lg space-y-2 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-black text-slate-900 flex items-center gap-1.5">
              <i className="fa-solid fa-palette text-violet-600" />
              <span>Design Studio</span>
            </span>
            <div className="flex items-center gap-1.5">
              {(['blank', 'dots', 'ruled'] as SheetBgStyle[]).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setBgStyle(b)}
                  className={`px-2 py-0.5 rounded-lg text-[9.5px] font-extrabold capitalize cursor-pointer ${
                    bgStyle === b ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {b}
                </button>
              ))}
              <button
                type="button"
                onClick={onCloseDesign}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-black cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>

          <div className="flex gap-1 overflow-x-auto pb-0.5">
            {([
              { id: 'select', icon: 'fa-arrow-pointer', label: 'Move' },
              { id: 'text', icon: 'fa-font', label: 'Text' },
              { id: 'pen', icon: 'fa-pen', label: 'Pen' },
              { id: 'line', icon: 'fa-minus', label: 'Line' },
              { id: 'arrow', icon: 'fa-arrow-right', label: 'Arrow' },
              { id: 'rect', icon: 'fa-square', label: 'Box' },
              { id: 'circle', icon: 'fa-circle', label: 'Circle' },
              { id: 'sticky', icon: 'fa-note-sticky', label: 'Note' },
            ] as { id: SheetTool; icon: string; label: string }[]).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTool(t.id);
                  setShowStamps(false);
                }}
                className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black flex flex-col items-center gap-0.5 shrink-0 cursor-pointer ${
                  tool === t.id && !showStamps
                    ? 'bg-blue-600 text-white shadow'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                <i className={`fa-solid ${t.icon} text-[11px]`} />
                <span>{t.label}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowStamps((s) => !s)}
              className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black flex flex-col items-center gap-0.5 shrink-0 cursor-pointer ${
                showStamps ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 text-slate-700'
              }`}
            >
              <i className="fa-solid fa-stamp text-[11px]" />
              <span>Stamp</span>
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-[10px] font-black flex flex-col items-center gap-0.5 shrink-0 cursor-pointer"
            >
              <i className="fa-solid fa-image text-[11px]" />
              <span>Photo</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={`Color ${c}`}
                  className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                    color === c ? 'scale-110 ring-2 ring-offset-1 ring-slate-900' : ''
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <button
                type="button"
                onClick={() => setFilled((f) => !f)}
                className={`ml-1 px-2 py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                  filled ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {filled ? 'Filled' : 'Outline'}
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setStrokeWidth((w) => (w >= 5 ? 2 : w + 1.5))}
                className="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-black cursor-pointer"
                title="Stroke thickness"
              >
                {strokeWidth}px
              </button>
              <button
                type="button"
                disabled={items.length === 0}
                onClick={() => setItems((p) => p.slice(0, -1))}
                className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 disabled:opacity-30 cursor-pointer"
                aria-label="Undo"
              >
                <i className="fa-solid fa-rotate-left text-[10px]" />
              </button>
              <button
                type="button"
                disabled={items.length === 0}
                onClick={() => {
                  setItems([]);
                  setSelectedId(null);
                }}
                className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 disabled:opacity-30 cursor-pointer"
                aria-label="Clear Sheet"
              >
                <i className="fa-solid fa-trash text-[10px]" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
