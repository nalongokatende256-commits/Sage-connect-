import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chart, registerables } from 'chart.js';
import { ChartTypeOption, CollectionDocument, DocBlock, SheetWorkbook } from '../types';
import {
  compressGalleryImage,
  loadLocalMediaBlob,
  playUiChime,
  saveLocalMediaBlob,
  WIDGET_MEDIA_PERM_KEY,
} from '../storage';
import { createEmptyWorkbook, sheetTabToMatrix } from '../sheetsEngine';
import SageSheetsEngine from './SageSheetsEngine';

Chart.register(...registerables);

interface CollectionsSpaceProps {
  isOpen: boolean;
  onClose: () => void;
  documents: CollectionDocument[];
  activeDocId: string;
  onSelectDoc: (id: string) => void;
  onUpdateDoc: (doc: CollectionDocument) => void;
  onCreateDoc: (title?: string) => CollectionDocument;
  soundEnabled: boolean;
  initialWidgetTrigger?: 'excel' | 'chart' | 'calendar' | null;
  onClearWidgetTrigger?: () => void;
}

const CHART_COLORS = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#ef4444',
  '#84cc16',
];

function colIndexToLetter(col: number): string {
  let n = col;
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

function letterToColIndex(letters: string): number {
  let res = 0;
  for (let i = 0; i < letters.length; i++) {
    res = res * 26 + (letters.charCodeAt(i) - 64);
  }
  return res - 1;
}

function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  const col = letterToColIndex(m[1]);
  const row = Number(m[2]) - 1;
  if (row < 0 || col < 0) return null;
  return { row, col };
}

function evalSafeArithmetic(expr: string): number | string {
  const cleaned = expr.replace(/[^0-9+\-*/.()]/g, '');
  if (!cleaned) return '';
  try {
    const tokens = cleaned.match(/(\d+\.?\d*|[+\-*/()])/g);
    if (!tokens) return '';
    const out: number[] = [];
    const ops: string[] = [];
    const prec: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2 };
    const applyOp = () => {
      const op = ops.pop();
      const b = out.pop() ?? 0;
      const a = out.pop() ?? 0;
      if (op === '+') out.push(a + b);
      else if (op === '-') out.push(a - b);
      else if (op === '*') out.push(a * b);
      else if (op === '/') out.push(b === 0 ? 0 : a / b);
    };
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!Number.isNaN(Number(tok))) {
        out.push(Number(tok));
      } else if (tok === '(') {
        ops.push(tok);
      } else if (tok === ')') {
        while (ops.length && ops[ops.length - 1] !== '(') applyOp();
        ops.pop();
      } else if (prec[tok]) {
        // Handle unary minus cleanly
        const prev = tokens[i - 1];
        if (tok === '-' && (i === 0 || prev === '(' || prec[prev])) {
          out.push(0);
        }
        while (ops.length && ops[ops.length - 1] !== '(' && prec[ops[ops.length - 1]] >= prec[tok]) {
          applyOp();
        }
        ops.push(tok);
      }
    }
    while (ops.length) applyOp();
    const res = out[0];
    return typeof res === 'number' && Number.isFinite(res) ? Number(res.toFixed(6)) : '#ERR';
  } catch {
    return '#ERR';
  }
}

function evaluateSpreadsheetCell(
  raw: string | number | null | undefined,
  grid: (string | number | null)[][],
  r: number,
  c: number,
  visited = new Set<string>()
): string | number {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') return raw;
  const trimmed = String(raw).trim();
  if (!trimmed.startsWith('=')) return trimmed;

  const key = `${r}:${c}`;
  if (visited.has(key)) return '#CYCLE!';
  const nextVisited = new Set(visited);
  nextVisited.add(key);

  const formula = trimmed.slice(1).trim();

  const getNumericValuesInArg = (arg: string): number[] => {
    const parts = arg.split(',').map((s) => s.trim()).filter(Boolean);
    const nums: number[] = [];
    for (const part of parts) {
      if (part.includes(':')) {
        const [startStr, endStr] = part.split(':');
        const start = parseCellRef(startStr);
        const end = parseCellRef(endStr);
        if (start && end) {
          const rMin = Math.min(start.row, end.row);
          const rMax = Math.max(start.row, end.row);
          const cMin = Math.min(start.col, end.col);
          const cMax = Math.max(start.col, end.col);
          for (let rr = rMin; rr <= rMax; rr++) {
            for (let cc = cMin; cc <= cMax; cc++) {
              const val = evaluateSpreadsheetCell(grid[rr]?.[cc], grid, rr, cc, nextVisited);
              const n = typeof val === 'number' ? val : Number(val);
              if (val !== '' && !Number.isNaN(n)) nums.push(n);
            }
          }
        }
      } else {
        const ref = parseCellRef(part);
        if (ref) {
          const val = evaluateSpreadsheetCell(grid[ref.row]?.[ref.col], grid, ref.row, ref.col, nextVisited);
          const n = typeof val === 'number' ? val : Number(val);
          if (val !== '' && !Number.isNaN(n)) nums.push(n);
        } else {
          const ev = evalSafeArithmetic(part);
          if (typeof ev === 'number' && !Number.isNaN(ev)) nums.push(ev);
        }
      }
    }
    return nums;
  };

  // Evaluate IF(cond, trueVal, falseVal)
  const ifMatch = formula.match(/^IF\((.+)\)$/i);
  if (ifMatch) {
    const args = ifMatch[1].split(',').map((s) => s.trim());
    if (args.length >= 3) {
      const condMatch = args[0].match(/^(.+?)(>=|<=|<>|!=|=|>|<)(.+)$/);
      if (condMatch) {
        const leftRaw = evaluateSpreadsheetCell(`=${condMatch[1].trim()}`, grid, r, c, nextVisited);
        const rightRaw = evaluateSpreadsheetCell(`=${condMatch[3].trim()}`, grid, r, c, nextVisited);
        const l = Number(leftRaw);
        const rNum = Number(rightRaw);
        const op = condMatch[2];
        let pass = false;
        if (!Number.isNaN(l) && !Number.isNaN(rNum)) {
          if (op === '>') pass = l > rNum;
          else if (op === '<') pass = l < rNum;
          else if (op === '>=') pass = l >= rNum;
          else if (op === '<=') pass = l <= rNum;
          else if (op === '=') pass = l === rNum;
          else pass = l !== rNum;
        } else {
          pass = op === '=' ? String(leftRaw) === String(rightRaw) : String(leftRaw) !== String(rightRaw);
        }
        return (pass ? args[1] : args[2]).replace(/^["']|["']$/g, '');
      }
    }
  }

  // Evaluate nested SUM / AVERAGE / AVG / MIN / MAX / COUNT / ROUND functions
  let expanded = formula.replace(
    /\b(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\(([^()]+)\)/gi,
    (_m, fnName: string, args: string) => {
      const vals = getNumericValuesInArg(args);
      const upper = fnName.toUpperCase();
      if (upper === 'SUM') return String(vals.reduce((a, b) => a + b, 0));
      if (upper === 'AVERAGE' || upper === 'AVG') {
        return vals.length ? String(vals.reduce((a, b) => a + b, 0) / vals.length) : '0';
      }
      if (upper === 'MIN') return vals.length ? String(Math.min(...vals)) : '0';
      if (upper === 'MAX') return vals.length ? String(Math.max(...vals)) : '0';
      if (upper === 'COUNT') return String(vals.length);
      return '0';
    }
  );

  // Replace remaining cell references (e.g. A1, B12) with evaluated numbers
  expanded = expanded.replace(/\b([A-Z]{1,3}\d+)\b/gi, (refStr) => {
    const ref = parseCellRef(refStr);
    if (!ref) return '0';
    const val = evaluateSpreadsheetCell(grid[ref.row]?.[ref.col], grid, ref.row, ref.col, nextVisited);
    const num = typeof val === 'number' ? val : Number(val);
    return val !== '' && !Number.isNaN(num) ? String(num) : '0';
  });

  // Evaluate ROUND(x, digits)
  expanded = expanded.replace(/\bROUND\(([^,()]+),\s*(\d+)\)/gi, (_m, valStr: string, digitsStr: string) => {
    const val = evalSafeArithmetic(valStr);
    const digits = Math.min(6, Math.max(0, Number(digitsStr) || 0));
    if (typeof val !== 'number') return '0';
    return val.toFixed(digits);
  });

  const result = evalSafeArithmetic(expanded);
  return result === '' ? '#ERR' : result;
}

function parseCsvRows(csvText: string): string[][] {
  const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.length > 0);
  return lines.map((line) => {
    const cols: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur);
    return cols;
  });
}

const SHEET_TEMPLATES: Record<string, { title: string; data: (string | number | null)[][] }> = {
  budget: {
    title: 'Budget & Profit Tracker',
    data: [
      ['Category', 'Q1', 'Q2', 'Total'],
      ['Revenue', 4500, 5800, '=SUM(B2:C2)'],
      ['Operations', 1400, 1650, '=SUM(B3:C3)'],
      ['Marketing', 850, 950, '=SUM(B4:C4)'],
      ['Net Profit', '=B2-SUM(B3:B4)', '=C2-SUM(C3:C4)', '=SUM(B5:C5)'],
    ],
  },
  inventory: {
    title: 'Sales & Inventory Sheet',
    data: [
      ['Product', 'Units Sold', 'Unit Price', 'Total Sales'],
      ['Item A', 45, 25, '=B2*C2'],
      ['Item B', 30, 60, '=B3*C3'],
      ['Item C', 18, 110, '=B4*C4'],
      ['Grand Total', '=SUM(B2:B4)', '=AVG(C2:C4)', '=SUM(D2:D4)'],
    ],
  },
  payroll: {
    title: 'Team Payroll Sheet',
    data: [
      ['Team Member', 'Base Pay', 'Bonus', 'Net Pay'],
      ['Staff 1', 1200, 200, '=B2+C2'],
      ['Staff 2', 1500, 300, '=B3+C3'],
      ['Total Payroll', '=SUM(B2:B3)', '=SUM(C2:C3)', '=SUM(D2:D3)'],
    ],
  },
  blank: {
    title: 'Blank Spreadsheet',
    data: [
      ['Column A', 'Column B', 'Column C', 'Column D'],
      ['', '', '', ''],
      ['', '', '', ''],
      ['', '', '', ''],
      ['', '', '', ''],
    ],
  },
};

function getBlockWorkbook(block: DocBlock): SheetWorkbook {
  if (block.sheetWorkbook && block.sheetWorkbook.sheets.length > 0) {
    return block.sheetWorkbook;
  }
  const initialMatrix =
    block.sheetData && block.sheetData.length > 0
      ? block.sheetData
      : [
          ['Category', 'Q1', 'Q2', 'Total'],
          ['Revenue', 2400, 3100, '=SUM(B2:C2)'],
          ['Expenses', 950, 1100, '=SUM(B3:C3)'],
          ['Net Balance', '=B2-B3', '=C2-C3', '=SUM(D2)-D3'],
        ];
  return createEmptyWorkbook(block.id, block.title || 'Untitled spreadsheet', initialMatrix, {
    freezeHeader: block.sheetFreezeHeader ?? true,
    currency: block.sheetCurrency ?? '$',
    colFormats: block.sheetColFormats,
    theme: 'dark',
  });
}

function ExcelBlockView({
  block,
  onChange,
  onExpand,
}: {
  block: DocBlock;
  onChange: (updated: DocBlock) => void;
  onExpand: () => void;
}) {
  const wb = useMemo(() => getBlockWorkbook(block), [block]);

  const handleChangeWorkbook = (nextWb: SheetWorkbook) => {
    const active = nextWb.sheets.find((s) => s.id === nextWb.activeSheetId) || nextWb.sheets[0];
    onChange({
      ...block,
      title: nextWb.title,
      sheetWorkbook: nextWb,
      sheetData: active ? sheetTabToMatrix(active) : block.sheetData,
    });
  };

  return (
    <div className="w-full max-w-full overflow-hidden">
      <SageSheetsEngine
        workbook={wb}
        onChangeWorkbook={handleChangeWorkbook}
        onRequestExpand={onExpand}
        embeddedHeight={420}
        defaultCurrency={block.sheetCurrency ?? '$'}
      />
    </div>
  );
}

function ChartBlockView({
  block,
  onEdit,
}: {
  block: DocBlock;
  onEdit: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartInstanceRef = useRef<Chart | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    if (chartInstanceRef.current) {
      chartInstanceRef.current.destroy();
      chartInstanceRef.current = null;
    }

    const type = block.chartType || 'bar';
    const labels = block.chartLabels || ['Q1', 'Q2', 'Q3', 'Q4'];
    const values = block.chartValues || [10, 25, 40, 65];

    chartInstanceRef.current = new Chart(canvasRef.current, {
      type,
      data: {
        labels,
        datasets: [
          {
            label: block.title || 'Metrics',
            data: values,
            backgroundColor: labels.map((_, idx) => CHART_COLORS[idx % CHART_COLORS.length]),
            borderColor: type === 'line' ? '#2563eb' : '#ffffff',
            borderWidth: type === 'line' ? 3 : 1.5,
            tension: 0.35,
            fill: type === 'line',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            display: type === 'pie' || type === 'doughnut' || type === 'polarArea',
            position: 'bottom',
          },
        },
      },
    });

    return () => {
      if (chartInstanceRef.current) {
        chartInstanceRef.current.destroy();
        chartInstanceRef.current = null;
      }
    };
  }, [block.chartType, block.chartLabels, block.chartValues, block.title]);

  return (
    <div>
      <div className="flex items-center justify-between mb-3 pr-20">
        <div className="font-bold text-sm text-slate-800">
          <i className="fa-solid fa-chart-simple text-emerald-600 mr-2" />
          {block.title || 'Data Chart'}
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="text-xs px-2.5 py-1 rounded bg-blue-50 text-blue-700 font-semibold hover:bg-blue-100 cursor-pointer"
        >
          Edit Data
        </button>
      </div>
      <div className="h-60 w-full bg-white p-2 rounded border border-slate-200">
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
}

function CalendarBlockView({
  block,
  onChange,
}: {
  block: DocBlock;
  onChange: (updated: DocBlock) => void;
}) {
  const now = new Date();
  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth());
  const [selectedDay, setSelectedDay] = useState(now.getDate());
  const [noteInput, setNoteInput] = useState('');

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const notesMap = block.calendarNotes || {};
  const selectedKey = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(selectedDay).padStart(2, '0')}`;
  const selectedNotes = notesMap[selectedKey] || [];

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
    setSelectedDay(1);
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
    setSelectedDay(1);
  };

  const addNote = () => {
    if (!noteInput.trim()) return;
    const nextNotes = {
      ...notesMap,
      [selectedKey]: [...selectedNotes, noteInput.trim()],
    };
    onChange({ ...block, calendarNotes: nextNotes });
    setNoteInput('');
  };

  const removeNote = (idx: number) => {
    const filtered = selectedNotes.filter((_, i) => i !== idx);
    const nextNotes = { ...notesMap, [selectedKey]: filtered };
    onChange({ ...block, calendarNotes: nextNotes });
  };

  return (
    <div className="flex flex-col md:flex-row gap-4 items-start justify-center pt-4">
      <div className="calendar-widget">
        <div className="cal-header">
          <button
            type="button"
            onClick={prevMonth}
            className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
          >
            <i className="fa-solid fa-chevron-left" />
          </button>
          <span>
            {monthNames[viewMonth]} {viewYear}
          </span>
          <button
            type="button"
            onClick={nextMonth}
            className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
          >
            <i className="fa-solid fa-chevron-right" />
          </button>
        </div>
        <div className="cal-grid font-semibold text-slate-500 mb-1">
          {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
            <div key={d} className="text-[11px] py-1">
              {d}
            </div>
          ))}
        </div>
        <div className="cal-grid">
          {Array.from({ length: firstDayOfMonth }).map((_, idx) => (
            <div key={`empty-${idx}`} />
          ))}
          {Array.from({ length: daysInMonth }).map((_, idx) => {
            const day = idx + 1;
            const dateKey = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const isToday =
              day === now.getDate() &&
              viewMonth === now.getMonth() &&
              viewYear === now.getFullYear();
            const isSelected = day === selectedDay;
            const hasNotes = (notesMap[dateKey] || []).length > 0;

            return (
              <span
                key={day}
                onClick={() => setSelectedDay(day)}
                className={`${isToday ? 'today' : ''} ${
                  isSelected && !isToday ? '!bg-sky-200 !text-sky-900 font-bold' : ''
                } relative`}
              >
                {day}
                {hasNotes && (
                  <b className="block w-1.5 h-1.5 rounded-full bg-amber-500 mx-auto mt-0.5" />
                )}
              </span>
            );
          })}
        </div>
      </div>

      <div className="flex-1 w-full bg-white p-3 rounded-lg border border-slate-200">
        <div className="text-xs font-bold text-slate-700 mb-2">
          Notes for {selectedKey}
        </div>
        <div className="flex gap-2 mb-2">
          <input
            type="text"
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addNote()}
            placeholder="Add milestone or event..."
            className="flex-1 text-xs border border-slate-300 rounded px-2.5 py-1.5 outline-none focus:border-blue-500"
          />
          <button
            type="button"
            onClick={addNote}
            className="bg-sky-600 text-white text-xs font-bold px-3 py-1.5 rounded cursor-pointer hover:bg-sky-700"
          >
            Add
          </button>
        </div>
        {selectedNotes.length === 0 ? (
          <p className="text-xs text-slate-400">No notes on this date yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {selectedNotes.map((note, idx) => (
              <li
                key={idx}
                className="flex items-center justify-between text-xs bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200"
              >
                <span>{note}</span>
                <button
                  type="button"
                  onClick={() => removeNote(idx)}
                  className="text-rose-500 hover:text-rose-700 cursor-pointer ml-2"
                >
                  <i className="fa-solid fa-trash" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function LocalMediaBlockRenderer({ block }: { block: DocBlock }) {
  const [resolvedUrl, setResolvedUrl] = useState<string>(block.mediaUrl || '');

  useEffect(() => {
    let active = true;
    if (block.mediaUrl) {
      setResolvedUrl(block.mediaUrl);
      return;
    }
    if (block.localMediaKey) {
      void loadLocalMediaBlob(block.localMediaKey).then((blobUrl) => {
        if (active && blobUrl) setResolvedUrl(blobUrl);
      });
    }
    return () => {
      active = false;
    };
  }, [block.mediaUrl, block.localMediaKey]);

  if (block.mediaKind === 'image') {
    return (
      <div className="pt-4 text-center">
        {resolvedUrl ? (
          <img
            src={resolvedUrl}
            alt={block.caption || block.mediaName || 'Document photo'}
            className="resizable-media max-h-80 object-contain border border-slate-200"
          />
        ) : (
          <div className="text-xs text-slate-400 py-4">Loading photo...</div>
        )}
        {block.caption && (
          <div className="text-xs text-slate-500 mt-2 font-medium">{block.caption}</div>
        )}
      </div>
    );
  }

  if (block.mediaKind === 'video') {
    return (
      <div className="pt-4 space-y-2">
        <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <i className="fa-solid fa-film text-indigo-600" />
          <span>{block.mediaName || 'Video Attachment'}</span>
        </div>
        {resolvedUrl ? (
          <video controls playsInline src={resolvedUrl} className="w-full max-h-80 rounded-lg bg-black" />
        ) : (
          <div className="text-xs text-slate-400 py-4">Loading local video...</div>
        )}
        {block.caption && <div className="text-xs text-slate-500">{block.caption}</div>}
      </div>
    );
  }

  if (block.mediaKind === 'audio') {
    return (
      <div className="pt-4 space-y-2 pr-16">
        <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <i className="fa-solid fa-headphones text-emerald-600" />
          <span>{block.mediaName || 'Audio Recording'}</span>
        </div>
        {resolvedUrl ? (
          <audio controls src={resolvedUrl} className="w-full" />
        ) : (
          <div className="text-xs text-slate-400 py-2">Loading audio...</div>
        )}
        {block.caption && <div className="text-xs text-slate-500">{block.caption}</div>}
      </div>
    );
  }

  if (block.mediaKind === 'file') {
    return (
      <div className="pt-3 pr-16">
        <div className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <i className="fa-solid fa-file-lines" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">
                {block.mediaName || 'Attached File'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {block.mimeType || 'Document'} {block.caption ? `· ${block.caption}` : ''}
              </div>
            </div>
          </div>
          {resolvedUrl && (
            <a
              href={resolvedUrl}
              download={block.mediaName || 'file'}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shrink-0"
            >
              Open / Save
            </a>
          )}
        </div>
      </div>
    );
  }

  return null;
}

export default function CollectionsSpace({
  isOpen,
  onClose,
  documents,
  activeDocId,
  onSelectDoc,
  onUpdateDoc,
  onCreateDoc,
  soundEnabled,
  initialWidgetTrigger,
  onClearWidgetTrigger,
}: CollectionsSpaceProps) {
  const activeDoc = documents.find((d) => d.id === activeDocId) || documents[0];
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastTapRef = useRef<number>(0);

  const [wheelOpen, setWheelOpen] = useState(false);
  const [wheelPos, setWheelPos] = useState({ x: 220, y: 260 });
  const [saveBanner, setSaveBanner] = useState<string | null>(null);

  // Device Media & Files Permissions state (persisted per browser)
  const [mediaPermGranted, setMediaPermGranted] = useState<boolean>(() => {
    try {
      return localStorage.getItem(WIDGET_MEDIA_PERM_KEY) === 'granted';
    } catch {
      return false;
    }
  });
  const [permStepPending, setPermStepPending] = useState(false);
  const [permError, setPermError] = useState<string | null>(null);

  // Sub-modals inside Collections Space
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [mediaKind, setMediaKind] = useState<'image' | 'video' | 'audio' | 'file' | 'note' | 'checklist'>('image');
  const [mediaUrlInput, setMediaUrlInput] = useState('');
  const [mediaFileName, setMediaFileName] = useState('');
  const [mediaMimeType, setMediaMimeType] = useState('');
  const [mediaCaptionInput, setMediaCaptionInput] = useState('');
  const [checklistTextInput, setChecklistTextInput] = useState('Define target metric\nAudit expenses\nShip weekly deliverable');
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const [chartModalOpen, setChartModalOpen] = useState(false);
  const [editingChartBlockId, setEditingChartBlockId] = useState<string | null>(null);
  const [chartTitle, setChartTitle] = useState('Revenue vs Target');
  const [chartType, setChartType] = useState<ChartTypeOption>('bar');
  const [chartLabelsText, setChartLabelsText] = useState('Jan, Feb, Mar, Apr, May');
  const [chartValuesText, setChartValuesText] = useState('120, 190, 240, 310, 420');
  const [fullScreenSheetBlockId, setFullScreenSheetBlockId] = useState<string | null>(null);

  // Sync contentEditable HTML only when switching documents
  useEffect(() => {
    if (editorRef.current && activeDoc) {
      if (editorRef.current.innerHTML !== activeDoc.contentHtml) {
        editorRef.current.innerHTML = activeDoc.contentHtml;
      }
    }
  }, [activeDoc?.id, isOpen]);

  // Handle direct launcher triggers from main screen ("Spreadsheets", "Charts", "Planner")
  useEffect(() => {
    if (!isOpen || !initialWidgetTrigger || !activeDoc) return;
    if (initialWidgetTrigger === 'excel') {
      insertExcelBlock();
    } else if (initialWidgetTrigger === 'calendar') {
      insertCalendarBlock();
    } else if (initialWidgetTrigger === 'chart') {
      setEditingChartBlockId(null);
      setChartModalOpen(true);
    }
    onClearWidgetTrigger?.();
  }, [isOpen, initialWidgetTrigger]);

  if (!isOpen || !activeDoc) return null;

  const showNotice = (msg: string) => {
    setSaveBanner(msg);
    setTimeout(() => setSaveBanner(null), 2400);
  };

  const syncEditorContent = () => {
    if (!editorRef.current) return;
    onUpdateDoc({
      ...activeDoc,
      contentHtml: editorRef.current.innerHTML,
      updatedAt: new Date().toISOString(),
    });
  };

  const execFormat = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    syncEditorContent();
    playUiChime(soundEnabled, 580);
  };

  const openWheelAt = (clientX: number, clientY: number) => {
    const pad = 155;
    const x = Math.max(pad, Math.min(window.innerWidth - pad, clientX));
    const y = Math.max(pad, Math.min(window.innerHeight - pad, clientY));
    setWheelPos({ x, y });
    setWheelOpen(true);
    playUiChime(soundEnabled, 740);
  };

  const handlePageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('.doc-block') || target.closest('.widget') || target.closest('.modal-card')) {
      return;
    }
    openWheelAt(e.clientX, e.clientY);
  };

  const handlePageTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('.doc-block') || target.closest('.widget')) return;
    const now = Date.now();
    if (now - lastTapRef.current < 320 && e.changedTouches[0]) {
      openWheelAt(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
      lastTapRef.current = 0;
    } else {
      lastTapRef.current = now;
    }
  };

  const insertExcelBlock = () => {
    const id = `blk-${Date.now()}`;
    const newWorkbook = createEmptyWorkbook(id, 'Untitled spreadsheet', undefined, {
      theme: 'dark',
    });
    const newBlock: DocBlock = {
      id,
      type: 'excel',
      title: 'Untitled spreadsheet',
      sheetFreezeHeader: false,
      sheetCurrency: '$',
      sheetWorkbook: newWorkbook,
      sheetData: [['', '', '', '']],
    };
    onUpdateDoc({
      ...activeDoc,
      blocks: [...activeDoc.blocks, newBlock],
      updatedAt: new Date().toISOString(),
    });
    setWheelOpen(false);
    setFullScreenSheetBlockId(id);
    playUiChime(soundEnabled, 820);
  };

  const insertCalendarBlock = () => {
    const newBlock: DocBlock = {
      id: `blk-${Date.now()}`,
      type: 'calendar',
      title: 'Schedule Calendar',
      calendarNotes: {},
    };
    onUpdateDoc({
      ...activeDoc,
      blocks: [...activeDoc.blocks, newBlock],
      updatedAt: new Date().toISOString(),
    });
    setWheelOpen(false);
    playUiChime(soundEnabled, 820);
    showNotice('Calendar widget added!');
  };

  const handleOpenAddModalWithPermissions = () => {
    setWheelOpen(false);
    setPermError(null);
    if (!mediaPermGranted) {
      setPermStepPending(true);
    } else {
      setPermStepPending(false);
    }
    setAddModalOpen(true);
  };

  const handleGrantAllPhonePermissions = async () => {
    setPermError(null);
    try {
      // Request audio/camera device permission upfront if supported so recording & camera work immediately
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }).catch(async () =>
          navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null)
        );
        stream?.getTracks().forEach((t) => t.stop());
      }
      localStorage.setItem(WIDGET_MEDIA_PERM_KEY, 'granted');
      setMediaPermGranted(true);
      setPermStepPending(false);
      playUiChime(soundEnabled, 820);
      showNotice('Phone photos, videos, audio & file permissions enabled!');
    } catch {
      // Still allow file picker access on desktop/devices without camera/mic hardware
      localStorage.setItem(WIDGET_MEDIA_PERM_KEY, 'granted');
      setMediaPermGranted(true);
      setPermStepPending(false);
    }
  };

  const handleUploadImageFromGallery = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressGalleryImage(file, 960, 0.8);
      setMediaUrlInput(compressed);
      setMediaFileName(file.name);
      setMediaMimeType('image/jpeg');
    } catch {
      showNotice('Could not read photo from gallery.');
    }
  };

  const handleUploadGenericMedia = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      showNotice('Please pick a file under 25 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setMediaUrlInput(reader.result);
        setMediaFileName(file.name);
        setMediaMimeType(file.type || 'application/octet-stream');
      }
    };
    reader.readAsDataURL(file);
  };

  const toggleAudioRecording = async () => {
    if (isRecordingAudio) {
      mediaRecorderRef.current?.stop();
      setIsRecordingAudio(false);
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showNotice('Microphone recording is unavailable on this browser. You can upload an audio file instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordChunksRef.current = [];
      const mr = new MediaRecorder(stream);
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordChunksRef.current, { type: mr.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setMediaUrlInput(reader.result);
            setMediaFileName(`Voice_Note_${new Date().toLocaleTimeString().replace(/[:\s]/g, '_')}.webm`);
            setMediaMimeType(mr.mimeType || 'audio/webm');
          }
        };
        reader.readAsDataURL(blob);
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setRecordSeconds(0);
      setIsRecordingAudio(true);
      recordTimerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch {
      showNotice('Microphone permission was denied. Check browser permissions or upload an audio file.');
    }
  };

  const handleInsertMediaOrNote = async () => {
    let newBlock: DocBlock;
    if (mediaKind === 'image') {
      const url = mediaUrlInput.trim();
      const safe =
        url.startsWith('https://') ||
        url.startsWith('http://') ||
        url.startsWith('data:image/');
      if (!safe) {
        showNotice('Please pick a photo from your phone gallery or enter a valid https:// URL.');
        return;
      }
      newBlock = {
        id: `blk-${Date.now()}`,
        type: 'media',
        mediaKind: 'image',
        mediaUrl: url,
        mediaName: mediaFileName || 'Gallery Photo',
        caption: mediaCaptionInput.trim() || '',
      };
    } else if (mediaKind === 'video' || mediaKind === 'audio' || mediaKind === 'file') {
      const dataUrl = mediaUrlInput.trim();
      if (!dataUrl) {
        showNotice(`Please select a ${mediaKind} from your phone first.`);
        return;
      }
      const isLarge = dataUrl.length > 140_000;
      const localKey = isLarge ? `media_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` : undefined;
      if (localKey) {
        await saveLocalMediaBlob(localKey, dataUrl);
      }
      newBlock = {
        id: `blk-${Date.now()}`,
        type: 'media',
        mediaKind,
        mediaUrl: isLarge ? undefined : dataUrl,
        localMediaKey: localKey,
        mediaName: mediaFileName || `${mediaKind.toUpperCase()} Attachment`,
        mimeType: mediaMimeType || undefined,
        caption: mediaCaptionInput.trim() || '',
      };
    } else if (mediaKind === 'note') {
      if (!mediaUrlInput.trim() && !mediaCaptionInput.trim()) return;
      newBlock = {
        id: `blk-${Date.now()}`,
        type: 'media',
        mediaKind: 'note',
        title: mediaCaptionInput.trim() || 'Note',
        caption: mediaUrlInput.trim(),
      };
    } else {
      const lines = checklistTextInput
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      newBlock = {
        id: `blk-${Date.now()}`,
        type: 'checklist',
        title: mediaCaptionInput.trim() || 'Action Checklist',
        checklistItems: lines.map((text, idx) => ({
          id: `chk-${Date.now()}-${idx}`,
          text,
          done: false,
        })),
      };
    }

    onUpdateDoc({
      ...activeDoc,
      blocks: [...activeDoc.blocks, newBlock],
      updatedAt: new Date().toISOString(),
    });
    setAddModalOpen(false);
    setMediaUrlInput('');
    setMediaFileName('');
    setMediaMimeType('');
    setMediaCaptionInput('');
    playUiChime(soundEnabled, 780);
    showNotice('Added to your document!');
  };

  const handleSaveChart = () => {
    const labels = chartLabelsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const values = chartValuesText
      .split(',')
      .map((s) => Number(s.trim()))
      .map((n) => (Number.isNaN(n) ? 0 : n));

    if (editingChartBlockId) {
      onUpdateDoc({
        ...activeDoc,
        blocks: activeDoc.blocks.map((b) =>
          b.id === editingChartBlockId
            ? {
                ...b,
                title: chartTitle.trim() || 'Chart',
                chartType,
                chartLabels: labels,
                chartValues: values,
              }
            : b
        ),
        updatedAt: new Date().toISOString(),
      });
    } else {
      const newBlock: DocBlock = {
        id: `blk-${Date.now()}`,
        type: 'chart',
        title: chartTitle.trim() || 'Chart',
        chartType,
        chartLabels: labels.length ? labels : ['A', 'B', 'C'],
        chartValues: values.length ? values : [10, 20, 30],
      };
      onUpdateDoc({
        ...activeDoc,
        blocks: [...activeDoc.blocks, newBlock],
        updatedAt: new Date().toISOString(),
      });
    }

    setChartModalOpen(false);
    setEditingChartBlockId(null);
    playUiChime(soundEnabled, 820);
    showNotice('Chart updated!');
  };

  const updateBlock = (updated: DocBlock) => {
    onUpdateDoc({
      ...activeDoc,
      blocks: activeDoc.blocks.map((b) => (b.id === updated.id ? updated : b)),
      updatedAt: new Date().toISOString(),
    });
  };

  const deleteBlock = (id: string) => {
    onUpdateDoc({
      ...activeDoc,
      blocks: activeDoc.blocks.filter((b) => b.id !== id),
      updatedAt: new Date().toISOString(),
    });
    playUiChime(soundEnabled, 420);
  };

  const moveBlock = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= activeDoc.blocks.length) return;
    const next = [...activeDoc.blocks];
    [next[index], next[target]] = [next[target], next[index]];
    onUpdateDoc({ ...activeDoc, blocks: next, updatedAt: new Date().toISOString() });
  };

  const handleExportHtml = () => {
    const htmlContent = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${activeDoc.title}</title></head><body style="font-family:sans-serif;max-width:800px;margin:40px auto;padding:20px;"><h1>${activeDoc.title}</h1>${activeDoc.contentHtml}<hr/><p>Blocks attached: ${activeDoc.blocks.length}</p></body></html>`;
    const blob = new Blob([htmlContent], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeDoc.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.html`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('Exported HTML file!');
  };

  return (
    <div className={`collections-space ${isOpen ? 'active' : ''}`}>
      {/* Top Close & Document Switcher Bar */}
      <div className="space-close-bar">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <select
            value={activeDoc.id}
            onChange={(e) => onSelectDoc(e.target.value)}
            className="bg-slate-800 text-white border border-slate-600 rounded-lg px-3 py-1.5 text-sm font-semibold outline-none"
          >
            {documents.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.title}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={activeDoc.title}
            onChange={(e) =>
              onUpdateDoc({
                ...activeDoc,
                title: e.target.value,
                updatedAt: new Date().toISOString(),
              })
            }
            placeholder="Document Title"
            className="bg-slate-800 text-sky-300 border border-slate-700 rounded-lg px-3 py-1.5 text-sm font-bold outline-none focus:border-sky-400"
          />
          <button
            type="button"
            onClick={() => {
              const created = onCreateDoc(`Untitled Doc ${documents.length + 1}`);
              onSelectDoc(created.id);
              showNotice('New document created');
            }}
            className="bg-sky-600 hover:bg-sky-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
          >
            + New Doc
          </button>
        </div>

        <button type="button" className="space-close-btn" onClick={onClose}>
          <i className="fa-solid fa-xmark mr-1" /> Close
        </button>
      </div>

      {/* Document Formatting & Widget Toolbar */}
      <div className="app-toolbar">
        <button type="button" onClick={() => execFormat('bold')} title="Bold">
          <i className="fa-solid fa-bold" />
        </button>
        <button type="button" onClick={() => execFormat('italic')} title="Italic">
          <i className="fa-solid fa-italic" />
        </button>
        <button type="button" onClick={() => execFormat('underline')} title="Underline">
          <i className="fa-solid fa-underline" />
        </button>
        <button type="button" onClick={() => execFormat('insertUnorderedList')} title="Bullet List">
          <i className="fa-solid fa-list-ul" />
        </button>
        <select
          defaultValue="p"
          onChange={(e) => execFormat('formatBlock', e.target.value)}
          title="Heading Style"
        >
          <option value="p">Normal</option>
          <option value="h1">Heading 1</option>
          <option value="h2">Heading 2</option>
          <option value="blockquote">Quote</option>
        </select>
        <select
          defaultValue="#0f172a"
          onChange={(e) => execFormat('foreColor', e.target.value)}
          title="Text Color"
        >
          <option value="#0f172a">Ink Black</option>
          <option value="#2563eb">Royal Blue</option>
          <option value="#059669">Emerald</option>
          <option value="#d97706">Amber</option>
          <option value="#be185d">Rose</option>
        </select>
        <button
          type="button"
          onClick={() => openWheelAt(window.innerWidth / 2, window.innerHeight / 2)}
          className="!bg-indigo-600 !border-indigo-500"
        >
          <i className="fa-solid fa-dharmachakra mr-1" /> Widget Wheel
        </button>
        <button type="button" onClick={handleExportHtml}>
          <i className="fa-solid fa-download mr-1" /> Export
        </button>
        <button
          type="button"
          className="save-btn ml-auto"
          onClick={() => {
            syncEditorContent();
            playUiChime(soundEnabled, 880);
            showNotice('Saved to Collections & Files!');
          }}
        >
          <i className="fa-solid fa-floppy-disk mr-1" /> Save
        </button>
      </div>

      {saveBanner && (
        <div className="w-[min(900px,100%)] bg-emerald-600 text-white text-xs font-bold px-4 py-2 text-center">
          <i className="fa-solid fa-circle-check mr-1.5" />
          {saveBanner}
        </div>
      )}

      {/* White Document Page */}
      <div
        className="document-page"
        onClick={(e) => {
          const target = e.target as HTMLElement;
          if (wheelOpen && !target.closest('.widget')) {
            setWheelOpen(false);
          }
          if (!target.closest('.doc-block') && !target.closest('.widget')) {
            editorRef.current?.focus();
          }
        }}
        onDoubleClick={handlePageDoubleClick}
        onTouchEnd={handlePageTouchEnd}
      >
        <div
          ref={editorRef}
          className="doc-editable-area"
          contentEditable
          suppressContentEditableWarning
          onInput={syncEditorContent}
        />

        {/* Embedded Interactive Document Blocks */}
        {activeDoc.blocks.map((block, index) => (
          <div key={block.id} className="doc-block">
            <div className="doc-block-toolbar">
              <button
                type="button"
                title="Move Up"
                onClick={() => moveBlock(index, -1)}
              >
                <i className="fa-solid fa-arrow-up" />
              </button>
              <button
                type="button"
                title="Move Down"
                onClick={() => moveBlock(index, 1)}
              >
                <i className="fa-solid fa-arrow-down" />
              </button>
              <button
                type="button"
                title="Delete Block"
                onClick={() => deleteBlock(block.id)}
                className="!text-rose-600"
              >
                <i className="fa-solid fa-trash" />
              </button>
            </div>

            {block.type === 'excel' && (
              <ExcelBlockView
                block={block}
                onChange={updateBlock}
                onExpand={() => setFullScreenSheetBlockId(block.id)}
              />
            )}

            {block.type === 'chart' && (
              <ChartBlockView
                block={block}
                onEdit={() => {
                  setEditingChartBlockId(block.id);
                  setChartTitle(block.title || 'Data Chart');
                  setChartType(block.chartType || 'bar');
                  setChartLabelsText((block.chartLabels || []).join(', '));
                  setChartValuesText((block.chartValues || []).join(', '));
                  setChartModalOpen(true);
                }}
              />
            )}

            {block.type === 'calendar' && (
              <CalendarBlockView block={block} onChange={updateBlock} />
            )}

            {block.type === 'media' &&
              (block.mediaKind === 'image' ||
                block.mediaKind === 'video' ||
                block.mediaKind === 'audio' ||
                block.mediaKind === 'file') && <LocalMediaBlockRenderer block={block} />}

            {block.type === 'media' && block.mediaKind === 'note' && (
              <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-r pr-20">
                <div className="font-bold text-amber-900 text-sm mb-1">
                  <i className="fa-solid fa-lightbulb mr-1.5 text-amber-500" />
                  {block.title}
                </div>
                <p className="text-sm text-amber-800">{block.caption}</p>
              </div>
            )}

            {block.type === 'checklist' && (
              <div className="pr-20">
                <div className="font-bold text-sm text-slate-800 mb-2">
                  <i className="fa-solid fa-list-check text-blue-600 mr-2" />
                  {block.title || 'Checklist'}
                </div>
                <div className="space-y-1.5">
                  {(block.checklistItems || []).map((item) => (
                    <label
                      key={item.id}
                      className="flex items-center gap-2 text-sm cursor-pointer bg-white px-3 py-2 rounded border border-slate-200"
                    >
                      <input
                        type="checkbox"
                        checked={item.done}
                        onChange={() =>
                          updateBlock({
                            ...block,
                            checklistItems: (block.checklistItems || []).map((ci) =>
                              ci.id === item.id ? { ...ci, done: !ci.done } : ci
                            ),
                          })
                        }
                      />
                      <span className={item.done ? 'line-through text-slate-400' : 'text-slate-800'}>
                        {item.text}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* RADIAL WHEEL WIDGET */}
      <div
        className={`widget ${wheelOpen ? 'active' : ''}`}
        style={{ left: `${wheelPos.x}px`, top: `${wheelPos.y}px` }}
      >
        <div className="outer-ring" />
        <div className="inner-ring" />
        <div className="line l1" />
        <div className="line l2" />
        <div className="line l3" />
        <div className="line l4" />

        <button
          type="button"
          className="wheel-btn btn-add"
          onClick={handleOpenAddModalWithPermissions}
        >
          <i className="fa-solid fa-plus mr-1" /> Add
        </button>

        <button type="button" className="wheel-btn btn-excel" onClick={insertExcelBlock}>
          <i className="fa-solid fa-table mr-1" /> Excel
        </button>

        <button
          type="button"
          className="wheel-btn btn-graphs"
          onClick={() => {
            setWheelOpen(false);
            setEditingChartBlockId(null);
            setChartModalOpen(true);
          }}
        >
          <i className="fa-solid fa-chart-pie mr-1" /> Graphs
        </button>

        <button type="button" className="wheel-btn btn-calendar" onClick={insertCalendarBlock}>
          <i className="fa-solid fa-calendar mr-1" /> Calendar
        </button>

        <button
          type="button"
          className="center"
          onClick={() => setWheelOpen(false)}
        >
          CLOSE
        </button>
      </div>

      {/* ADD MEDIA / NOTE / CHECKLIST MODAL WITH PHONE PERMISSIONS */}
      <div className={`modal-overlay ${addModalOpen ? 'active' : ''}`}>
        <div className="modal-card max-h-[88dvh] overflow-y-auto">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-base">
              {permStepPending ? 'Device Media & File Permissions' : 'Add to Widget Document'}
            </h3>
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              className="text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>

          {permStepPending ? (
            <div className="space-y-3">
              <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3.5 text-xs text-indigo-950 space-y-2">
                <div className="font-extrabold text-sm flex items-center gap-2">
                  <i className="fa-solid fa-shield-halved text-indigo-600" />
                  <span>Allow Access to Phone Media &amp; Files</span>
                </div>
                <p className="text-indigo-900 leading-relaxed">
                  To let you add anything directly from your device into Sage Connect widgets, allow access to:
                </p>
                <div className="grid grid-cols-2 gap-1.5 text-[11px] font-bold">
                  <div className="bg-white/90 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5">
                    <i className="fa-solid fa-image text-blue-600" /> Phone Photos &amp; Gallery
                  </div>
                  <div className="bg-white/90 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5">
                    <i className="fa-solid fa-film text-purple-600" /> Phone Videos
                  </div>
                  <div className="bg-white/90 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5">
                    <i className="fa-solid fa-microphone text-emerald-600" /> Audio &amp; Mic
                  </div>
                  <div className="bg-white/90 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5">
                    <i className="fa-solid fa-folder-open text-amber-600" /> Device Files &amp; Docs
                  </div>
                </div>
              </div>

              {permError && <div className="text-xs text-rose-600 font-semibold">{permError}</div>}

              <button
                type="button"
                onClick={() => void handleGrantAllPhonePermissions()}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold py-3 rounded-xl cursor-pointer"
              >
                Allow All (Photos, Videos, Audio &amp; Files)
              </button>
              <button
                type="button"
                onClick={() => setPermStepPending(false)}
                className="w-full bg-slate-100 text-slate-700 text-xs font-bold py-2 rounded-xl cursor-pointer"
              >
                Pick Manually (Notes / Files Only)
              </button>
            </div>
          ) : (
            <>
              <label className="text-xs font-bold text-slate-600">What would you like to add?</label>
              <select
                value={mediaKind}
                onChange={(e) => {
                  setMediaKind(
                    e.target.value as 'image' | 'video' | 'audio' | 'file' | 'note' | 'checklist'
                  );
                  setMediaUrlInput('');
                  setMediaFileName('');
                }}
              >
                <option value="image">Photo (Phone Gallery / Camera / URL)</option>
                <option value="video">Video (From Phone Videos)</option>
                <option value="audio">Audio / Live Voice Recording</option>
                <option value="file">Document / File (PDF, Word, Excel, CSV...)</option>
                <option value="note">Highlighted Callout Note</option>
                <option value="checklist">Interactive Checklist</option>
              </select>

              {mediaKind === 'image' && (
                <div className="space-y-2 mt-2">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center justify-center gap-1.5 bg-blue-50 border border-blue-200 text-blue-800 text-xs font-bold py-2.5 px-2 rounded-xl cursor-pointer hover:bg-blue-100">
                      <i className="fa-solid fa-images" />
                      <span>Phone Gallery</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handleUploadImageFromGallery(e)}
                        className="hidden"
                      />
                    </label>
                    <label className="flex items-center justify-center gap-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold py-2.5 px-2 rounded-xl cursor-pointer hover:bg-emerald-100">
                      <i className="fa-solid fa-camera" />
                      <span>Take Photo</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={(e) => void handleUploadImageFromGallery(e)}
                        className="hidden"
                      />
                    </label>
                  </div>
                  {mediaUrlInput.startsWith('data:image/') && (
                    <img
                      src={mediaUrlInput}
                      alt="Preview"
                      className="max-h-36 mx-auto rounded-lg border border-slate-200 object-contain"
                    />
                  )}
                  <label className="text-xs font-bold text-slate-600 block">Or Paste Image URL</label>
                  <input
                    type="text"
                    placeholder="https://..."
                    value={mediaUrlInput.startsWith('data:') ? '' : mediaUrlInput}
                    onChange={(e) => setMediaUrlInput(e.target.value)}
                  />
                  <label className="text-xs font-bold text-slate-600 block">Caption</label>
                  <input
                    type="text"
                    placeholder="Photo caption"
                    value={mediaCaptionInput}
                    onChange={(e) => setMediaCaptionInput(e.target.value)}
                  />
                </div>
              )}

              {mediaKind === 'video' && (
                <div className="space-y-2 mt-2">
                  <label className="flex items-center justify-center gap-2 bg-purple-50 border border-purple-200 text-purple-900 text-xs font-bold py-3 px-3 rounded-xl cursor-pointer hover:bg-purple-100">
                    <i className="fa-solid fa-film" />
                    <span>{mediaFileName || 'Choose Video from Phone'}</span>
                    <input
                      type="file"
                      accept="video/*"
                      onChange={handleUploadGenericMedia}
                      className="hidden"
                    />
                  </label>
                  <label className="text-xs font-bold text-slate-600 block">Caption (Optional)</label>
                  <input
                    type="text"
                    placeholder="Video description"
                    value={mediaCaptionInput}
                    onChange={(e) => setMediaCaptionInput(e.target.value)}
                  />
                </div>
              )}

              {mediaKind === 'audio' && (
                <div className="space-y-2 mt-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void toggleAudioRecording()}
                      className={`flex items-center justify-center gap-1.5 text-xs font-bold py-2.5 px-2 rounded-xl cursor-pointer ${
                        isRecordingAudio
                          ? 'bg-rose-600 text-white animate-pulse'
                          : 'bg-emerald-600 text-white hover:bg-emerald-700'
                      }`}
                    >
                      <i className={`fa-solid ${isRecordingAudio ? 'fa-stop' : 'fa-microphone'}`} />
                      <span>{isRecordingAudio ? `Stop (${recordSeconds}s)` : 'Record Audio'}</span>
                    </button>
                    <label className="flex items-center justify-center gap-1.5 bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold py-2.5 px-2 rounded-xl cursor-pointer hover:bg-slate-200">
                      <i className="fa-solid fa-file-audio" />
                      <span>Pick Audio File</span>
                      <input
                        type="file"
                        accept="audio/*"
                        onChange={handleUploadGenericMedia}
                        className="hidden"
                      />
                    </label>
                  </div>
                  {mediaUrlInput && mediaKind === 'audio' && (
                    <audio controls src={mediaUrlInput} className="w-full" />
                  )}
                  <input
                    type="text"
                    placeholder="Title or caption"
                    value={mediaCaptionInput}
                    onChange={(e) => setMediaCaptionInput(e.target.value)}
                  />
                </div>
              )}

              {mediaKind === 'file' && (
                <div className="space-y-2 mt-2">
                  <label className="flex items-center justify-center gap-2 bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold py-3 px-3 rounded-xl cursor-pointer hover:bg-amber-100">
                    <i className="fa-solid fa-folder-open" />
                    <span>{mediaFileName || 'Browse Phone Files & Documents'}</span>
                    <input
                      type="file"
                      accept="*/*"
                      onChange={handleUploadGenericMedia}
                      className="hidden"
                    />
                  </label>
                  <input
                    type="text"
                    placeholder="File notes (optional)"
                    value={mediaCaptionInput}
                    onChange={(e) => setMediaCaptionInput(e.target.value)}
                  />
                </div>
              )}

              {mediaKind === 'note' && (
                <>
                  <label className="text-xs font-bold text-slate-600">Callout Heading</label>
                  <input
                    type="text"
                    placeholder="Key Takeaway"
                    value={mediaCaptionInput}
                    onChange={(e) => setMediaCaptionInput(e.target.value)}
                  />
                  <label className="text-xs font-bold text-slate-600">Note Body</label>
                  <textarea
                    rows={3}
                    placeholder="Write your note..."
                    value={mediaUrlInput}
                    onChange={(e) => setMediaUrlInput(e.target.value)}
                  />
                </>
              )}

              {mediaKind === 'checklist' && (
                <>
                  <label className="text-xs font-bold text-slate-600">Checklist Title</label>
                  <input
                    type="text"
                    placeholder="Sprint Checklist"
                    value={mediaCaptionInput}
                    onChange={(e) => setMediaCaptionInput(e.target.value)}
                  />
                  <label className="text-xs font-bold text-slate-600">Items (one per line)</label>
                  <textarea
                    rows={4}
                    value={checklistTextInput}
                    onChange={(e) => setChecklistTextInput(e.target.value)}
                  />
                </>
              )}

              <button
                type="button"
                className="primary-modal-btn"
                onClick={() => void handleInsertMediaOrNote()}
              >
                Insert into Document
              </button>
            </>
          )}
        </div>
      </div>

      {/* CHART BUILDER MODAL */}
      <div className={`modal-overlay ${chartModalOpen ? 'active' : ''}`}>
        <div className="modal-card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-base">
              {editingChartBlockId ? 'Edit Chart' : 'Create Chart.js Graph'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setChartModalOpen(false);
                setEditingChartBlockId(null);
              }}
              className="text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
          <label className="text-xs font-bold text-slate-600">Chart Title</label>
          <input
            type="text"
            value={chartTitle}
            onChange={(e) => setChartTitle(e.target.value)}
          />
          <label className="text-xs font-bold text-slate-600">Chart Type</label>
          <select
            value={chartType}
            onChange={(e) => setChartType(e.target.value as ChartTypeOption)}
          >
            <option value="bar">Bar Chart</option>
            <option value="line">Line Chart</option>
            <option value="pie">Pie Chart</option>
            <option value="doughnut">Doughnut Chart</option>
            <option value="polarArea">Polar Area Chart</option>
          </select>
          <label className="text-xs font-bold text-slate-600">Labels (comma separated)</label>
          <input
            type="text"
            value={chartLabelsText}
            onChange={(e) => setChartLabelsText(e.target.value)}
          />
          <label className="text-xs font-bold text-slate-600">Values (comma separated numbers)</label>
          <input
            type="text"
            value={chartValuesText}
            onChange={(e) => setChartValuesText(e.target.value)}
          />
          <button type="button" className="primary-modal-btn" onClick={handleSaveChart}>
            {editingChartBlockId ? 'Update Graph' : 'Insert Graph'}
          </button>
        </div>
      </div>

      {/* Full-Screen Material You Spreadsheet Experience */}
      {fullScreenSheetBlockId && (() => {
        const targetBlock = activeDoc.blocks.find(
          (b) => b.id === fullScreenSheetBlockId && b.type === 'excel'
        );
        if (!targetBlock) return null;
        return (
          <SageSheetsEngine
            workbook={getBlockWorkbook(targetBlock)}
            fullScreen
            onCloseFullScreen={() => setFullScreenSheetBlockId(null)}
            onChangeWorkbook={(nextWb) => {
              const active =
                nextWb.sheets.find((s) => s.id === nextWb.activeSheetId) || nextWb.sheets[0];
              updateBlock({
                ...targetBlock,
                title: nextWb.title,
                sheetWorkbook: nextWb,
                sheetData: active ? sheetTabToMatrix(active) : targetBlock.sheetData,
              });
            }}
            defaultCurrency={targetBlock.sheetCurrency ?? '$'}
          />
        );
      })()}
    </div>
  );
}
