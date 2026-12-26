import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SheetAccessibilitySettings,
  SheetCellStyle,
  SheetConditionalRule,
  SheetDataValidation,
  SheetNamedRange,
  SheetTabData,
  SheetWorkbook,
} from '../types';
import {
  cellKey,
  colToLetter,
  createEmptyWorkbook,
  DEFAULT_COL_WIDTH,
  DEFAULT_HEADER_HEIGHT,
  DEFAULT_ROW_HEADER_WIDTH,
  DEFAULT_ROW_HEIGHT,
  evaluateSheet,
  exportSheetToCsv,
  formatCellValue,
  formatRange,
  FORMULA_SUGGESTIONS,
  getSelectionStats,
  isCellInRange,
  matchConditionalStyle,
  parseCsvText,
  parseKey,
  parseRange,
  refFromRC,
} from '../sheetsEngine';
import {
  AccessibilityModal,
  CommentsSheet,
  ConditionalFormatModal,
  DataValidationModal,
  FormatSheet,
  getSheetTheme,
  InsertSheet,
  MaterialToggle,
  NamedRangesSheet,
  QuickChartModal,
  SelectRangeDialog,
  SheetDetailsModal,
} from './SageSheetsDrawers';
import { compressGalleryImage } from '../storage';

export interface SageSheetsEngineProps {
  workbook: SheetWorkbook;
  onChangeWorkbook: (next: SheetWorkbook) => void;
  fullScreen?: boolean;
  onCloseFullScreen?: () => void;
  onRequestExpand?: () => void;
  authorName?: string;
  readOnly?: boolean;
  /** Optional custom banner/bar inside Sage Count ledger mode (e.g. Approve / Void selected row) */
  renderContextBar?: (info: {
    activeSheet: SheetTabData;
    selectedRow: number;
    selectedCol: number;
    selectedCellRef: string;
  }) => React.ReactNode;
  embeddedHeight?: number;
  defaultCurrency?: string;
}

const DEFAULT_A11Y: SheetAccessibilitySettings = {
  readFormattingProps: true,
  textFormatting: false,
  cellFormatting: true,
  numberFormatting: false,
  readFonts: false,
  readCollabChanges: false,
};

const ROW_OVERSCAN = 6;
const COL_OVERSCAN = 3;

export default function SageSheetsEngine({
  workbook,
  onChangeWorkbook,
  fullScreen = false,
  onCloseFullScreen,
  onRequestExpand,
  authorName = 'You',
  readOnly = false,
  renderContextBar,
  embeddedHeight = 420,
  defaultCurrency = '$',
}: SageSheetsEngineProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const lastEmitTimerRef = useRef<number | null>(null);

  // Instant local workbook copy for zero-lag typing & scrolling
  const [wb, setWb] = useState<SheetWorkbook>(workbook);
  const wbRef = useRef(wb);
  wbRef.current = wb;

  // Keep local state in sync when parent switches to a different workbook ID
  useEffect(() => {
    if (workbook.id !== wbRef.current.id) {
      setWb(workbook);
      setUndoStack([]);
      setRedoStack([]);
      setSelection({ r1: 0, c1: 0, r2: 0, c2: 0 });
      setCellActive(false);
      setEditing(false);
    }
  }, [workbook.id, workbook]);

  // Also sync when readOnly external data updates (e.g. Sage Count ledger refreshes)
  useEffect(() => {
    if (readOnly && workbook.updatedAt !== wbRef.current.updatedAt) {
      setWb(workbook);
    }
  }, [readOnly, workbook]);

  const emitWorkbook = useCallback(
    (next: SheetWorkbook, immediate = false) => {
      wbRef.current = next;
      setWb(next);
      if (next.availableOffline) {
        try {
          localStorage.setItem(`sage_sheet_offline_${next.id}`, JSON.stringify(next));
        } catch {
          // ignore quota error
        }
      }
      if (lastEmitTimerRef.current) {
        window.clearTimeout(lastEmitTimerRef.current);
      }
      if (immediate) {
        onChangeWorkbook(next);
      } else {
        lastEmitTimerRef.current = window.setTimeout(() => {
          onChangeWorkbook(wbRef.current);
        }, 160);
      }
    },
    [onChangeWorkbook]
  );

  useEffect(() => {
    return () => {
      if (lastEmitTimerRef.current) window.clearTimeout(lastEmitTimerRef.current);
    };
  }, []);

  const [undoStack, setUndoStack] = useState<SheetWorkbook[]>([]);
  const [redoStack, setRedoStack] = useState<SheetWorkbook[]>([]);

  const pushHistoryAndCommit = useCallback(
    (updater: (cur: SheetWorkbook) => SheetWorkbook, immediate = false) => {
      const cur = wbRef.current;
      const next = { ...updater(cur), updatedAt: new Date().toISOString() };
      setUndoStack((prev) => [cur, ...prev].slice(0, 30));
      setRedoStack([]);
      emitWorkbook(next, immediate);
    },
    [emitWorkbook]
  );

  const activeSheet = useMemo(
    () => wb.sheets.find((s) => s.id === wb.activeSheetId) || wb.sheets[0],
    [wb.sheets, wb.activeSheetId]
  );

  const theme = wb.theme || 'dark';
  const t = useMemo(() => getSheetTheme(theme), [theme]);

  // Selection & editing state
  const [selection, setSelection] = useState<{ r1: number; c1: number; r2: number; c2: number }>({
    r1: 0,
    c1: 0,
    r2: 0,
    c2: 0,
  });
  const [cellActive, setCellActive] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftValue, setDraftValue] = useState('');
  const [showFxChips, setShowFxChips] = useState(false);

  // Smooth Zoom + Viewport Virtualization
  const [zoom, setZoom] = useState(1);
  const [viewport, setViewport] = useState({ scrollTop: 0, scrollLeft: 0, width: 420, height: 600 });

  // Drawers & menus
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuSub, setMenuSub] = useState<'main' | 'share'>('main');
  const [renamingTitle, setRenamingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(wb.title);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [namedRangesOpen, setNamedRangesOpen] = useState(false);
  const [a11yOpen, setA11yOpen] = useState(false);
  const [validationOpen, setValidationOpen] = useState(false);
  const [conditionalOpen, setConditionalOpen] = useState(false);
  const [chartOpen, setChartOpen] = useState(false);
  const [selectRangeOpen, setSelectRangeOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [sheetListOpen, setSheetListOpen] = useState(false);
  const [tabMenuSheetId, setTabMenuSheetId] = useState<string | null>(null);
  const [snackbar, setSnackbar] = useState<string | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkUrlDraft, setLinkUrlDraft] = useState('');
  const [linkLabelDraft, setLinkLabelDraft] = useState('');

  // Find & Replace bar (matches video top peach/brown find bar)
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [showReplaceField, setShowReplaceField] = useState(false);
  const [findIdx, setFindIdx] = useState(0);

  // Filter popover for column header
  const [filterCol, setFilterCol] = useState<number | null>(null);
  const [colValueFilters, setColValueFilters] = useState<Record<number, string>>({});

  // Measure scroll viewport
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setViewport((v) => ({
        ...v,
        width: el.clientWidth || 420,
        height: el.clientHeight || 500,
      }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fullScreen]);

  const showToast = useCallback((msg: string) => {
    setSnackbar(msg);
    window.setTimeout(() => {
      setSnackbar((cur) => (cur === msg ? null : cur));
    }, 2400);
  }, []);

  // Memoized formula evaluation across populated cells only (<1ms)
  const evalMap = useMemo(
    () => evaluateSheet(activeSheet, wb.namedRanges),
    [activeSheet, wb.namedRanges]
  );

  // Filtered row indices (only if a column filter value is active)
  const filteredRows = useMemo(() => {
    const entries = Object.entries(colValueFilters).filter(([, val]) => val.trim() !== '');
    if (entries.length === 0) return null;
    const rows: number[] = [0]; // keep header row 1
    for (let r = 1; r < activeSheet.rowCount; r++) {
      let ok = true;
      for (const [colStr, q] of entries) {
        const c = Number(colStr);
        const k = cellKey(r, c);
        const v = String(evalMap.get(k) ?? activeSheet.cells[k] ?? '').toLowerCase();
        if (!v.includes(q.toLowerCase())) {
          ok = false;
          break;
        }
      }
      if (ok) rows.push(r);
    }
    return rows;
  }, [activeSheet, colValueFilters, evalMap]);

  const displayRowCount = filteredRows ? filteredRows.length : activeSheet.rowCount;

  // Find matches
  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [] as { r: number; c: number; key: string }[];
    const hits: { r: number; c: number; key: string }[] = [];
    for (const k of Object.keys(activeSheet.cells)) {
      const raw = String(activeSheet.cells[k] ?? '');
      const ev = String(evalMap.get(k) ?? '');
      if (raw.toLowerCase().includes(q) || ev.toLowerCase().includes(q)) {
        const { r, c } = parseKey(k);
        hits.push({ r, c, key: k });
      }
    }
    hits.sort((a, b) => a.r - b.r || a.c - b.c);
    return hits;
  }, [findQuery, activeSheet.cells, evalMap]);

  // Sync draft when selection changes
  const activeKey = cellKey(selection.r1, selection.c1);
  const activeCellRef = refFromRC(selection.r1, selection.c1);
  const selectionRangeStr = formatRange(selection.r1, selection.c1, selection.r2, selection.c2);
  const activeRaw = activeSheet.cells[activeKey];
  const activeStyle: SheetCellStyle = activeSheet.styles[activeKey] || {};

  useEffect(() => {
    if (!editing) {
      setDraftValue(activeRaw === undefined || activeRaw === null ? '' : String(activeRaw));
    }
  }, [activeKey, activeRaw, editing]);

  const selectionStats = useMemo(
    () => getSelectionStats(selection, evalMap),
    [selection, evalMap]
  );

  // Scaled geometry
  const rowH = Math.max(14, Math.round(DEFAULT_ROW_HEIGHT * zoom));
  const colW = Math.max(44, Math.round(DEFAULT_COL_WIDTH * zoom));
  const hdrH = Math.max(18, Math.round(DEFAULT_HEADER_HEIGHT * zoom));
  const rowHdrW = Math.max(28, Math.round(DEFAULT_ROW_HEADER_WIDTH * zoom));
  const fontSizePx = Math.max(7, Math.round(12 * zoom));

  const totalWidth = activeSheet.colCount * colW;
  const totalHeight = displayRowCount * rowH;

  const startRow = Math.max(0, Math.floor(viewport.scrollTop / rowH) - ROW_OVERSCAN);
  const endRow = Math.min(
    displayRowCount - 1,
    Math.ceil((viewport.scrollTop + viewport.height) / rowH) + ROW_OVERSCAN
  );
  const startCol = Math.max(0, Math.floor(viewport.scrollLeft / colW) - COL_OVERSCAN);
  const endCol = Math.min(
    activeSheet.colCount - 1,
    Math.ceil((viewport.scrollLeft + viewport.width) / colW) + COL_OVERSCAN
  );

  const visibleRowSlots = useMemo(() => {
    const arr: number[] = [];
    for (let i = startRow; i <= endRow; i++) arr.push(i);
    return arr;
  }, [startRow, endRow]);

  const visibleCols = useMemo(() => {
    const arr: number[] = [];
    for (let c = startCol; c <= endCol; c++) arr.push(c);
    return arr;
  }, [startCol, endCol]);

  // Smooth scroll to a cell
  const scrollToCell = useCallback(
    (r: number, c: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const top = r * rowH;
      const left = c * colW;
      el.scrollTo({
        top: Math.max(0, top - el.clientHeight * 0.3),
        left: Math.max(0, left - el.clientWidth * 0.25),
        behavior: 'smooth',
      });
    },
    [rowH, colW]
  );

  const updateActiveSheet = useCallback(
    (updater: (sh: SheetTabData) => SheetTabData, immediate = false) => {
      pushHistoryAndCommit(
        (cur) => ({
          ...cur,
          sheets: cur.sheets.map((s) => (s.id === cur.activeSheetId ? updater(s) : s)),
        }),
        immediate
      );
    },
    [pushHistoryAndCommit]
  );

  const commitCellDraft = useCallback(
    (r: number, c: number, rawText: string) => {
      if (readOnly) return;
      const k = cellKey(r, c);
      const trimmed = rawText.trim();

      // Check data validation
      for (const val of wbRef.current.validations) {
        const rg = parseRange(val.range);
        if (!rg || !isCellInRange(r, c, rg)) continue;
        if (val.type === 'number' && trimmed !== '') {
          const num = Number(trimmed);
          if (Number.isNaN(num) || (val.min !== undefined && num < val.min) || (val.max !== undefined && num > val.max)) {
            showToast(`Must be a number between ${val.min ?? '-∞'} and ${val.max ?? '∞'}`);
            return;
          }
        }
        if (val.type === 'not_empty' && trimmed === '') {
          showToast('This cell cannot be empty');
          return;
        }
      }

      const parsed: string | number =
        trimmed !== '' && !trimmed.startsWith('=') && !Number.isNaN(Number(trimmed))
          ? Number(trimmed)
          : rawText;

      if (activeSheet.cells[k] === parsed || (activeSheet.cells[k] === undefined && parsed === '')) {
        return;
      }
      updateActiveSheet((sh) => {
        const nextCells = { ...sh.cells };
        if (parsed === '') delete nextCells[k];
        else nextCells[k] = parsed;
        return { ...sh, cells: nextCells };
      });
    },
    [activeSheet.cells, readOnly, showToast, updateActiveSheet]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const [prev, ...rest] = undoStack;
    setRedoStack((r) => [wbRef.current, ...r].slice(0, 30));
    setUndoStack(rest);
    emitWorkbook(prev, true);
  }, [emitWorkbook, undoStack]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const [next, ...rest] = redoStack;
    setUndoStack((u) => [wbRef.current, ...u].slice(0, 30));
    setRedoStack(rest);
    emitWorkbook(next, true);
  }, [emitWorkbook, redoStack]);

  const confirmActiveInput = () => {
    commitCellDraft(selection.r1, selection.c1, draftValue);
    setEditing(false);
    setCellActive(false);
    setShowFxChips(false);
  };

  const patchSelectionStyle = (patch: Partial<SheetCellStyle>) => {
    if (readOnly) return;
    updateActiveSheet((sh) => {
      const nextStyles = { ...sh.styles };
      for (let r = selection.r1; r <= selection.r2; r++) {
        for (let c = selection.c1; c <= selection.c2; c++) {
          const k = cellKey(r, c);
          nextStyles[k] = { ...(nextStyles[k] || {}), ...patch };
        }
      }
      return { ...sh, styles: nextStyles };
    });
  };

  const clearSelectionStyle = () => {
    if (readOnly) return;
    updateActiveSheet((sh) => {
      const nextStyles = { ...sh.styles };
      for (let r = selection.r1; r <= selection.r2; r++) {
        for (let c = selection.c1; c <= selection.c2; c++) {
          delete nextStyles[cellKey(r, c)];
        }
      }
      return { ...sh, styles: nextStyles };
    });
  };

  const isSelectionMerged = useMemo(
    () =>
      (activeSheet.merges || []).some(
        (m) =>
          m.r1 === selection.r1 &&
          m.c1 === selection.c1 &&
          m.r2 === selection.r2 &&
          m.c2 === selection.c2
      ),
    [activeSheet.merges, selection]
  );

  const toggleMergeSelection = () => {
    if (readOnly) return;
    if (selection.r1 === selection.r2 && selection.c1 === selection.c2) {
      showToast('Select 2 or more cells to merge');
      return;
    }
    updateActiveSheet((sh) => {
      const merges = sh.merges || [];
      if (isSelectionMerged) {
        return {
          ...sh,
          merges: merges.filter(
            (m) =>
              !(
                m.r1 === selection.r1 &&
                m.c1 === selection.c1 &&
                m.r2 === selection.r2 &&
                m.c2 === selection.c2
              )
          ),
        };
      }
      return {
        ...sh,
        merges: [...merges, { ...selection }],
      };
    });
  };

  // Shift rows/cols helper for Insert/Delete
  const shiftRows = (atRow: number, delta: number) => {
    if (readOnly) return;
    updateActiveSheet((sh) => {
      const nextCells: Record<string, string | number> = {};
      const nextStyles: Record<string, SheetCellStyle> = {};
      for (const [k, v] of Object.entries(sh.cells)) {
        const { r, c } = parseKey(k);
        if (delta < 0 && r === atRow) continue;
        const nr = r >= atRow ? r + delta : r;
        if (nr >= 0) nextCells[cellKey(nr, c)] = v;
      }
      for (const [k, s] of Object.entries(sh.styles)) {
        const { r, c } = parseKey(k);
        if (delta < 0 && r === atRow) continue;
        const nr = r >= atRow ? r + delta : r;
        if (nr >= 0) nextStyles[cellKey(nr, c)] = s;
      }
      return {
        ...sh,
        cells: nextCells,
        styles: nextStyles,
        rowCount: Math.max(20, sh.rowCount + delta),
      };
    });
  };

  const shiftCols = (atCol: number, delta: number) => {
    if (readOnly) return;
    updateActiveSheet((sh) => {
      const nextCells: Record<string, string | number> = {};
      const nextStyles: Record<string, SheetCellStyle> = {};
      for (const [k, v] of Object.entries(sh.cells)) {
        const { r, c } = parseKey(k);
        if (delta < 0 && c === atCol) continue;
        const nc = c >= atCol ? c + delta : c;
        if (nc >= 0) nextCells[cellKey(r, nc)] = v;
      }
      for (const [k, s] of Object.entries(sh.styles)) {
        const { r, c } = parseKey(k);
        if (delta < 0 && c === atCol) continue;
        const nc = c >= atCol ? c + delta : c;
        if (nc >= 0) nextStyles[cellKey(r, nc)] = s;
      }
      return {
        ...sh,
        cells: nextCells,
        styles: nextStyles,
        colCount: Math.max(10, sh.colCount + delta),
      };
    });
  };

  const sortByColumn = (col: number, dir: 'asc' | 'desc') => {
    if (readOnly) return;
    updateActiveSheet((sh) => {
      let maxR = 0;
      for (const k of Object.keys(sh.cells)) {
        const { r } = parseKey(k);
        if (r > maxR) maxR = r;
      }
      if (maxR < 2) return sh;
      const ev = evaluateSheet(sh, wbRef.current.namedRanges);
      const rows = Array.from({ length: maxR }, (_, i) => i + 1);
      rows.sort((ra, rb) => {
        const av = ev.get(cellKey(ra, col)) ?? sh.cells[cellKey(ra, col)] ?? '';
        const bv = ev.get(cellKey(rb, col)) ?? sh.cells[cellKey(rb, col)] ?? '';
        const an = Number(av);
        const bn = Number(bv);
        const cmp =
          av !== '' && bv !== '' && !Number.isNaN(an) && !Number.isNaN(bn)
            ? an - bn
            : String(av).localeCompare(String(bv));
        return dir === 'asc' ? cmp : -cmp;
      });
      const nextCells: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(sh.cells)) {
        const { r, c } = parseKey(k);
        if (r === 0 || r > maxR) nextCells[k] = v;
      }
      rows.forEach((oldR, idx) => {
        const newR = idx + 1;
        for (let c = 0; c < sh.colCount; c++) {
          const val = sh.cells[cellKey(oldR, c)];
          if (val !== undefined) nextCells[cellKey(newR, c)] = val;
        }
      });
      return { ...sh, cells: nextCells };
    });
    showToast(`Sorted col ${colToLetter(col)} ${dir === 'asc' ? 'A→Z' : 'Z→A'}`);
  };

  // Sheet tab CRUD
  const addSheetTab = () => {
    const num = wb.sheets.length + 1;
    const newSheet: SheetTabData = {
      id: `sh_${Date.now()}`,
      name: `Sheet${num}`,
      cells: {},
      styles: {},
      rowCount: 100,
      colCount: 26,
      colWidths: {},
      rowHeights: {},
      merges: [],
      links: {},
      images: {},
      filterEnabled: false,
    };
    pushHistoryAndCommit(
      (cur) => ({
        ...cur,
        sheets: [...cur.sheets, newSheet],
        activeSheetId: newSheet.id,
      }),
      true
    );
    showToast(`Added ${newSheet.name}`);
  };

  const duplicateSheetTab = (sheetId: string) => {
    const src = wb.sheets.find((s) => s.id === sheetId);
    if (!src) return;
    const copy: SheetTabData = {
      ...src,
      id: `sh_${Date.now()}`,
      name: `${src.name} copy`,
      cells: { ...src.cells },
      styles: { ...src.styles },
      merges: [...(src.merges || [])],
      links: { ...(src.links || {}) },
      images: { ...(src.images || {}) },
    };
    pushHistoryAndCommit(
      (cur) => ({
        ...cur,
        sheets: [...cur.sheets, copy],
        activeSheetId: copy.id,
      }),
      true
    );
  };

  const renameSheetTab = (sheetId: string, nextName: string) => {
    if (!nextName.trim()) return;
    pushHistoryAndCommit(
      (cur) => ({
        ...cur,
        sheets: cur.sheets.map((s) => (s.id === sheetId ? { ...s, name: nextName.trim() } : s)),
      }),
      true
    );
  };

  const deleteSheetTab = (sheetId: string) => {
    if (wb.sheets.length <= 1) {
      showToast('Cannot delete the only sheet');
      return;
    }
    pushHistoryAndCommit((cur) => {
      const rest = cur.sheets.filter((s) => s.id !== sheetId);
      return {
        ...cur,
        sheets: rest,
        activeSheetId: cur.activeSheetId === sheetId ? rest[0].id : cur.activeSheetId,
      };
    }, true);
  };

  // Share & Export helpers (strictly in-app / browser download, zero external redirects)
  const handleExportCsv = () => {
    const csv = exportSheetToCsv(activeSheet, wb.namedRanges);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wb.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_${activeSheet.name}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported CSV');
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(wb, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wb.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Saved workbook JSON');
  };

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const rows = parseCsvText(reader.result);
      if (rows.length === 0) return;
      updateActiveSheet((sh) => {
        const nextCells: Record<string, string | number> = {};
        rows.forEach((row, r) => {
          row.forEach((val, c) => {
            if (val !== '') nextCells[cellKey(r, c)] = val;
          });
        });
        return {
          ...sh,
          cells: nextCells,
          rowCount: Math.max(sh.rowCount, rows.length + 20),
          colCount: Math.max(sh.colCount, Math.max(...rows.map((r) => r.length)) + 6),
        };
      }, true);
      showToast(`Imported ${rows.length} rows`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleGalleryImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressGalleryImage(file);
      updateActiveSheet((sh) => ({
        ...sh,
        images: { ...(sh.images || {}), [activeKey]: { name: file.name, dataUrl } },
        cells: { ...sh.cells, [activeKey]: sh.cells[activeKey] || `[Image: ${file.name}]` },
      }));
      showToast(`Image attached to ${activeCellRef}`);
    } catch {
      showToast('Could not read image');
    }
    e.target.value = '';
  };

  const handleCopyShareLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}#sheet=${wb.id}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('Link copied');
    } catch {
      showToast('Link ready inside Sage Connect');
    }
  };

  const handleMakeCopy = () => {
    const copy = createEmptyWorkbook(`${wb.id}_copy_${Date.now()}`, `Copy of ${wb.title}`);
    copy.sheets = wb.sheets.map((s) => ({
      ...s,
      id: `${s.id}_c_${Date.now()}`,
      cells: { ...s.cells },
      styles: { ...s.styles },
    }));
    copy.activeSheetId = copy.sheets[0].id;
    copy.theme = wb.theme;
    emitWorkbook(copy, true);
    showToast('Created a copy');
  };

  // Find & Replace actions
  const jumpFind = (dir: 1 | -1) => {
    if (findMatches.length === 0) return;
    const next = (findIdx + dir + findMatches.length) % findMatches.length;
    setFindIdx(next);
    const m = findMatches[next];
    setSelection({ r1: m.r, c1: m.c, r2: m.r, c2: m.c });
    scrollToCell(m.r, m.c);
  };

  const replaceCurrent = () => {
    if (findMatches.length === 0 || readOnly) return;
    const m = findMatches[findIdx % findMatches.length];
    const oldVal = String(activeSheet.cells[m.key] ?? '');
    const regex = new RegExp(findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    commitCellDraft(m.r, m.c, oldVal.replace(regex, replaceQuery));
  };

  const replaceAll = () => {
    if (findMatches.length === 0 || readOnly) return;
    const regex = new RegExp(findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    updateActiveSheet((sh) => {
      const nextCells = { ...sh.cells };
      for (const m of findMatches) {
        const oldVal = String(nextCells[m.key] ?? '');
        const replaced = oldVal.replace(regex, replaceQuery);
        nextCells[m.key] = replaced;
      }
      return { ...sh, cells: nextCells };
    }, true);
    showToast(`Replaced ${findMatches.length} matches`);
  };

  // Touch pinch-to-zoom handlers
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = zoom;
    }
  };
  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const scale = dist / pinchStartDistRef.current;
      setZoom(Math.max(0.42, Math.min(2.2, Number((pinchStartZoomRef.current * scale).toFixed(2)))));
    }
  };
  const handleTouchEnd = () => {
    pinchStartDistRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setZoom((z) => Math.max(0.42, Math.min(2.2, Number((z + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2)))));
    }
  };

  // Scroll tracking (lightweight RAF)
  const rafScrollRef = useRef<number | null>(null);
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    if (rafScrollRef.current) return;
    rafScrollRef.current = window.requestAnimationFrame(() => {
      rafScrollRef.current = null;
      setViewport({
        scrollTop: target.scrollTop,
        scrollLeft: target.scrollLeft,
        width: target.clientWidth,
        height: target.clientHeight,
      });
    });
  };

  // Keyboard shortcuts on grid
  const handleGridKeyDown = (e: React.KeyboardEvent) => {
    if (editing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      handleUndo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      handleRedo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setFindOpen(true);
      return;
    }
    if (!cellActive && e.key !== 'ArrowDown' && e.key !== 'ArrowRight') return;
    const { r1, c1 } = selection;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nr = Math.min(activeSheet.rowCount - 1, r1 + 1);
      setSelection({ r1: nr, c1, r2: nr, c2: c1 });
      setCellActive(true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nr = Math.max(0, r1 - 1);
      setSelection({ r1: nr, c1, r2: nr, c2: c1 });
      setCellActive(true);
    } else if (e.key === 'ArrowRight' || e.key === 'Tab') {
      e.preventDefault();
      const nc = Math.min(activeSheet.colCount - 1, c1 + 1);
      setSelection({ r1, c1: nc, r2: r1, c2: nc });
      setCellActive(true);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const nc = Math.max(0, c1 - 1);
      setSelection({ r1, c1: nc, r2: r1, c2: nc });
      setCellActive(true);
    } else if (e.key === 'Enter' || e.key === 'F2') {
      if (readOnly) return;
      e.preventDefault();
      setEditing(true);
      window.setTimeout(() => inlineInputRef.current?.focus(), 0);
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && !readOnly) {
      e.preventDefault();
      commitCellDraft(r1, c1, '');
    } else if (!readOnly && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      setDraftValue(e.key);
      setEditing(true);
      window.setTimeout(() => inlineInputRef.current?.focus(), 0);
    }
  };

  // Check if selected cell has a dropdown list validation
  const activeListValidation = useMemo(() => {
    for (const v of wb.validations) {
      if (v.type !== 'list' || !v.options?.length) continue;
      const rg = parseRange(v.range);
      if (rg && isCellInRange(selection.r1, selection.c1, rg)) return v;
    }
    return null;
  }, [wb.validations, selection.r1, selection.c1]);

  const wrapperClass = fullScreen
    ? 'fixed inset-0 z-[1300] flex flex-col overflow-hidden select-none'
    : 'w-full rounded-2xl overflow-hidden flex flex-col border select-none';

  return (
    <div
      className={wrapperClass}
      style={{
        backgroundColor: t.bg,
        color: t.text,
        borderColor: fullScreen ? undefined : t.border,
        height: fullScreen ? '100dvh' : embeddedHeight,
      }}
    >
      {/* Hidden native pickers (zero Chrome redirects) */}
      <input ref={csvInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={handleImportCsv} />
      <input ref={imgInputRef} type="file" accept="image/*" className="hidden" onChange={handleGalleryImage} />

      {/* ── TOP APP BAR (Exact Match to Video) ── */}
      {findOpen ? (
        <div
          className="shrink-0 flex flex-col gap-1.5 px-3 py-2 border-b"
          style={{ backgroundColor: t.surface, borderColor: t.border }}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setFindOpen(false);
                setFindQuery('');
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
              style={{ backgroundColor: t.accent, color: t.accentText }}
              title="Done"
            >
              <i className="fa-solid fa-check text-sm" />
            </button>
            <input
              type="text"
              autoFocus
              value={findQuery}
              onChange={(e) => {
                setFindQuery(e.target.value);
                setFindIdx(0);
              }}
              placeholder="Find..."
              className="flex-1 min-w-0 bg-transparent border-b pb-1 text-sm outline-none"
              style={{ borderColor: t.accent, color: t.text }}
            />
            {findQuery && (
              <span className="text-[11px] font-mono shrink-0" style={{ color: t.muted }}>
                {findMatches.length === 0 ? '0/0' : `${(findIdx % findMatches.length) + 1}/${findMatches.length}`}
              </span>
            )}
            <button type="button" onClick={() => jumpFind(-1)} className="w-7 h-7 flex items-center justify-center cursor-pointer" title="Previous">
              <i className="fa-solid fa-chevron-up text-xs" />
            </button>
            <button type="button" onClick={() => jumpFind(1)} className="w-7 h-7 flex items-center justify-center cursor-pointer" title="Next">
              <i className="fa-solid fa-chevron-down text-xs" />
            </button>
            {!readOnly && (
              <button
                type="button"
                onClick={() => setShowReplaceField((v) => !v)}
                className="text-xs font-semibold px-2 py-1 rounded-full cursor-pointer"
                style={{ color: t.accent }}
              >
                Replace
              </button>
            )}
          </div>
          {showReplaceField && !readOnly && (
            <div className="flex items-center gap-2 pl-11">
              <input
                type="text"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                placeholder="Replace with..."
                className="flex-1 min-w-0 rounded-lg px-2.5 py-1 text-xs outline-none"
                style={{ backgroundColor: t.surfaceHigh, color: t.text }}
              />
              <button type="button" onClick={replaceCurrent} className="px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer" style={{ backgroundColor: t.surfaceHigh }}>
                One
              </button>
              <button type="button" onClick={replaceAll} className="px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer" style={{ backgroundColor: t.accent, color: t.accentText }}>
                All
              </button>
            </div>
          )}
        </div>
      ) : (
        <div
          className="shrink-0 h-14 px-2.5 flex items-center justify-between gap-1 border-b"
          style={{ backgroundColor: t.surface, borderColor: t.border }}
        >
          {/* Left side: Back Arrow (browse) OR Peach Checkmark (active/editing) */}
          <div className="flex items-center gap-1 min-w-0">
            {cellActive ? (
              <button
                type="button"
                onClick={confirmActiveInput}
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
                style={{ backgroundColor: t.accent, color: t.accentText }}
                title="Confirm cell"
              >
                <i className="fa-solid fa-check text-base" />
              </button>
            ) : fullScreen && onCloseFullScreen ? (
              <button
                type="button"
                onClick={() => {
                  emitWorkbook(wbRef.current, true);
                  onCloseFullScreen();
                }}
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
                style={{ color: t.text }}
                title="Back"
              >
                <i className="fa-solid fa-arrow-left text-base" />
              </button>
            ) : (
              <span className="text-xs font-bold px-2 truncate max-w-[120px]" style={{ color: t.text }}>
                {wb.title}
              </span>
            )}
          </div>

          {/* Right icons */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-35 cursor-pointer"
              title="Undo"
            >
              <i className="fa-solid fa-rotate-left text-sm" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              className="w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-35 cursor-pointer"
              title="Redo"
            >
              <i className="fa-solid fa-rotate-right text-sm" />
            </button>

            {cellActive && !readOnly ? (
              <>
                <button
                  type="button"
                  onClick={() => setInsertOpen(true)}
                  className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
                  title="Insert"
                >
                  <i className="fa-solid fa-plus text-base" />
                </button>
                <button
                  type="button"
                  onClick={() => setFormatOpen(true)}
                  className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer font-serif font-bold text-sm"
                  title="Format"
                >
                  A<span className="text-[10px] ml-0.5">≡</span>
                </button>
              </>
            ) : null}

            <button
              type="button"
              onClick={() => setCommentsOpen(true)}
              className="relative w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
              title="Comments"
            >
              <i className="fa-regular fa-comment-dots text-sm" />
              {wb.comments.filter((c) => !c.resolved).length > 0 && (
                <span
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full"
                  style={{ backgroundColor: t.accent }}
                />
              )}
            </button>

            {!cellActive && (
              <button
                type="button"
                onClick={() => {
                  setMenuSub('share');
                  setMenuOpen(true);
                }}
                className="h-9 px-3 rounded-full flex items-center justify-center cursor-pointer mx-0.5"
                style={{ backgroundColor: t.surfaceHighest, color: t.text }}
                title="Share & export"
              >
                <i className="fa-solid fa-user-plus text-xs" />
              </button>
            )}

            {!fullScreen && onRequestExpand && (
              <button
                type="button"
                onClick={onRequestExpand}
                className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
                style={{ color: t.accent }}
                title="Open full-screen Sheet"
              >
                <i className="fa-solid fa-expand text-sm" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMenuSub('main');
                setMenuOpen(true);
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
              title="More options"
            >
              <i className="fa-solid fa-ellipsis-vertical text-sm" />
            </button>
          </div>
        </div>
      )}

      {/* Optional Sage Count context bar (e.g. Approve / Void buttons) */}
      {renderContextBar &&
        renderContextBar({
          activeSheet,
          selectedRow: selection.r1,
          selectedCol: selection.c1,
          selectedCellRef: activeCellRef,
        })}

      {/* ── VIRTUALIZED SPREADSHEET GRID ── */}
      <div
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        onScroll={handleScroll}
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="flex-1 min-h-0 overflow-auto relative outline-none"
        style={{
          backgroundColor: t.bg,
          WebkitOverflowScrolling: 'touch',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: rowHdrW + totalWidth,
            height: hdrH + totalHeight,
          }}
        >
          {/* Sticky Top-Left Corner */}
          <button
            type="button"
            onClick={() => {
              setSelection({
                r1: 0,
                c1: 0,
                r2: Math.min(activeSheet.rowCount - 1, 99),
                c2: activeSheet.colCount - 1,
              });
              setCellActive(true);
            }}
            style={{
              position: 'sticky',
              top: 0,
              left: 0,
              zIndex: 40,
              width: rowHdrW,
              height: hdrH,
              backgroundColor: t.headerBg,
              borderRight: `1px solid ${t.gridLine}`,
              borderBottom: `1px solid ${t.gridLine}`,
              color: t.muted,
              float: 'left',
            }}
            className="flex items-center justify-center text-[10px] cursor-pointer"
            title="Select all"
          >
            {zoom !== 1 ? `${Math.round(zoom * 100)}%` : ''}
          </button>

          {/* Sticky Column Header Strip */}
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 30,
              height: hdrH,
              marginLeft: rowHdrW,
              width: totalWidth,
              backgroundColor: t.headerBg,
            }}
          >
            {visibleCols.map((c) => {
              const isColSel = c >= selection.c1 && c <= selection.c2;
              return (
                <div
                  key={c}
                  onClick={() => {
                    if (activeSheet.filterEnabled) {
                      setFilterCol((cur) => (cur === c ? null : c));
                    } else {
                      setSelection({ r1: 0, c1: c, r2: Math.min(activeSheet.rowCount - 1, 50), c2: c });
                      setCellActive(true);
                    }
                  }}
                  style={{
                    position: 'absolute',
                    left: c * colW,
                    top: 0,
                    width: colW,
                    height: hdrH,
                    backgroundColor: isColSel ? t.headerActive : t.headerBg,
                    color: isColSel ? t.accent : t.text,
                    borderRight: `1px solid ${t.gridLine}`,
                    borderBottom: `1px solid ${t.gridLine}`,
                    fontSize: Math.max(8, Math.round(11 * zoom)),
                  }}
                  className="flex items-center justify-center font-medium cursor-pointer gap-1"
                >
                  <span>{colToLetter(c)}</span>
                  {activeSheet.filterEnabled && (
                    <i
                      className="fa-solid fa-filter text-[8px]"
                      style={{ color: colValueFilters[c] ? t.accent : t.muted }}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {/* Sticky Row Header Strip */}
          <div
            style={{
              position: 'sticky',
              left: 0,
              zIndex: 25,
              width: rowHdrW,
              height: totalHeight,
              backgroundColor: t.headerBg,
            }}
          >
            {visibleRowSlots.map((slotIdx) => {
              const realRow = filteredRows ? filteredRows[slotIdx] : slotIdx;
              const isRowSel = realRow >= selection.r1 && realRow <= selection.r2;
              return (
                <div
                  key={slotIdx}
                  onClick={() => {
                    setSelection({ r1: realRow, c1: 0, r2: realRow, c2: activeSheet.colCount - 1 });
                    setCellActive(true);
                  }}
                  style={{
                    position: 'absolute',
                    top: slotIdx * rowH,
                    left: 0,
                    width: rowHdrW,
                    height: rowH,
                    backgroundColor: isRowSel ? t.headerActive : t.headerBg,
                    color: isRowSel ? t.accent : t.text,
                    borderRight: `1px solid ${t.gridLine}`,
                    borderBottom: `1px solid ${t.gridLine}`,
                    fontSize: Math.max(7, Math.round(11 * zoom)),
                  }}
                  className="flex items-center justify-center font-medium cursor-pointer tabular-nums"
                >
                  {realRow + 1}
                </div>
              );
            })}
          </div>

          {/* Virtualized Cell Viewport Layer */}
          <div
            style={{
              position: 'absolute',
              top: hdrH,
              left: rowHdrW,
              width: totalWidth,
              height: totalHeight,
            }}
          >
            {visibleRowSlots.map((slotIdx) => {
              const realRow = filteredRows ? filteredRows[slotIdx] : slotIdx;
              return visibleCols.map((c) => {
                const k = cellKey(realRow, c);
                const rawVal = activeSheet.cells[k];
                const evalVal = evalMap.get(k);
                const st = activeSheet.styles[k];
                const cond = matchConditionalStyle(realRow, c, rawVal, evalVal, wb.conditionalRules);
                const isSelected = realRow === selection.r1 && c === selection.c1;
                const inRange = isCellInRange(realRow, c, selection);
                const isFindHit = findQuery.trim() !== '' && findMatches.some((m) => m.key === k);
                const display = formatCellValue(evalVal ?? rawVal, st, defaultCurrency);
                const isNum =
                  typeof evalVal === 'number' ||
                  (typeof rawVal === 'number' && !Number.isNaN(rawVal));
                const link = activeSheet.links?.[k];
                const hasImg = Boolean(activeSheet.images?.[k]);
                const hasComment = wb.comments.some((cm) => cm.cellRef === refFromRC(realRow, c) && !cm.resolved);
                const borderColor = t.accent;

                return (
                  <div
                    key={k}
                    onClick={() => {
                      if (isSelected && cellActive && !readOnly) {
                        setEditing(true);
                        window.setTimeout(() => inlineInputRef.current?.focus(), 0);
                      } else {
                        if (editing) commitCellDraft(selection.r1, selection.c1, draftValue);
                        setEditing(false);
                        setSelection({ r1: realRow, c1: c, r2: realRow, c2: c });
                        setCellActive(true);
                      }
                    }}
                    onDoubleClick={() => {
                      if (readOnly) return;
                      setSelection({ r1: realRow, c1: c, r2: realRow, c2: c });
                      setCellActive(true);
                      setEditing(true);
                      window.setTimeout(() => inlineInputRef.current?.focus(), 0);
                    }}
                    style={{
                      position: 'absolute',
                      top: slotIdx * rowH,
                      left: c * colW,
                      width: colW,
                      height: rowH,
                      backgroundColor: isFindHit
                        ? '#7C4F28'
                        : cond?.fillColor || st?.fillColor || (inRange && !isSelected ? `${t.accent}22` : t.bg),
                      color: cond?.textColor || st?.textColor || (link ? '#7EA6E0' : t.text),
                      borderRight:
                        st?.border === 'all' || st?.border === 'right' || st?.border === 'outer'
                          ? `1.5px solid ${t.text}`
                          : `1px solid ${t.gridLine}`,
                      borderBottom:
                        st?.border === 'all' || st?.border === 'bottom' || st?.border === 'outer'
                          ? `1.5px solid ${t.text}`
                          : `1px solid ${t.gridLine}`,
                      borderTop:
                        st?.border === 'top' || st?.border === 'outer' ? `1.5px solid ${t.text}` : undefined,
                      borderLeft:
                        st?.border === 'left' || st?.border === 'outer' ? `1.5px solid ${t.text}` : undefined,
                      fontFamily: st?.fontFamily || undefined,
                      fontSize: st?.fontSize ? Math.max(7, Math.round(st.fontSize * zoom * 1.15)) : fontSizePx,
                      fontWeight: st?.bold ? 700 : 400,
                      fontStyle: st?.italic ? 'italic' : 'normal',
                      textDecoration: [
                        st?.underline || link ? 'underline' : '',
                        st?.strikethrough ? 'line-through' : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || undefined,
                      justifyContent:
                        st?.align === 'center'
                          ? 'center'
                          : st?.align === 'right' || (!st?.align && isNum)
                          ? 'flex-end'
                          : 'flex-start',
                      alignItems:
                        st?.vAlign === 'top'
                          ? 'flex-start'
                          : st?.vAlign === 'bottom'
                          ? 'flex-end'
                          : 'center',
                      boxShadow: isSelected ? `inset 0 0 0 2px ${borderColor}` : undefined,
                      zIndex: isSelected ? 10 : 1,
                    }}
                    className={`flex px-1.5 cursor-cell ${
                      st?.wrap === 'wrap' ? 'whitespace-normal leading-tight' : 'whitespace-nowrap overflow-hidden'
                    } ${isNum ? 'tabular-nums' : ''}`}
                  >
                    {isSelected && editing && !readOnly ? (
                      <input
                        ref={inlineInputRef}
                        type="text"
                        value={draftValue}
                        onChange={(e) => setDraftValue(e.target.value)}
                        onBlur={() => {
                          commitCellDraft(realRow, c, draftValue);
                          setEditing(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitCellDraft(realRow, c, draftValue);
                            setEditing(false);
                            const nr = Math.min(activeSheet.rowCount - 1, realRow + 1);
                            setSelection({ r1: nr, c1: c, r2: nr, c2: c });
                          } else if (e.key === 'Tab') {
                            e.preventDefault();
                            commitCellDraft(realRow, c, draftValue);
                            setEditing(false);
                            const nc = Math.min(activeSheet.colCount - 1, c + 1);
                            setSelection({ r1: realRow, c1: nc, r2: realRow, c2: nc });
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setEditing(false);
                            setDraftValue(rawVal === undefined ? '' : String(rawVal));
                          }
                        }}
                        className="w-full h-full bg-transparent outline-none font-mono"
                        style={{ color: t.text, fontSize: fontSizePx }}
                      />
                    ) : (
                      <span className={st?.wrap === 'wrap' ? 'break-words' : 'truncate'}>
                        {display}
                      </span>
                    )}

                    {/* Subtle corner comment triangle indicator */}
                    {hasComment && (
                      <span
                        style={{
                          position: 'absolute',
                          top: 0,
                          right: 0,
                          width: 0,
                          height: 0,
                          borderTop: `7px solid ${t.accent}`,
                          borderLeft: '7px solid transparent',
                        }}
                      />
                    )}
                    {/* Subtle image badge */}
                    {hasImg && (
                      <i
                        className="fa-regular fa-image text-[9px] ml-1 shrink-0"
                        style={{ color: t.accent }}
                      />
                    )}

                    {/* Corner selection dots matching video */}
                    {isSelected && (
                      <>
                        <span
                          style={{
                            position: 'absolute',
                            top: -3.5,
                            left: -3.5,
                            width: 7,
                            height: 7,
                            borderRadius: '999px',
                            backgroundColor: borderColor,
                          }}
                        />
                        <span
                          style={{
                            position: 'absolute',
                            bottom: -3.5,
                            right: -3.5,
                            width: 7,
                            height: 7,
                            borderRadius: '999px',
                            backgroundColor: borderColor,
                          }}
                        />
                      </>
                    )}
                  </div>
                );
              });
            })}
          </div>
        </div>
      </div>

      {/* ── COLUMN FILTER POPOVER ── */}
      {filterCol !== null && (
        <div
          className="shrink-0 px-3 py-2 flex flex-wrap items-center gap-2 border-t text-xs"
          style={{ backgroundColor: t.surfaceHigh, borderColor: t.border }}
        >
          <span className="font-semibold" style={{ color: t.accent }}>
            Filter Col {colToLetter(filterCol)}
          </span>
          <input
            type="text"
            value={colValueFilters[filterCol] || ''}
            onChange={(e) =>
              setColValueFilters((prev) => ({ ...prev, [filterCol]: e.target.value }))
            }
            placeholder="Contains text..."
            className="flex-1 min-w-[120px] rounded-full px-3 py-1 outline-none"
            style={{ backgroundColor: t.surfaceHighest, color: t.text }}
          />
          <button
            type="button"
            onClick={() => sortByColumn(filterCol, 'asc')}
            className="px-2.5 py-1 rounded-full font-semibold cursor-pointer"
            style={{ backgroundColor: t.surfaceHighest }}
          >
            A→Z
          </button>
          <button
            type="button"
            onClick={() => sortByColumn(filterCol, 'desc')}
            className="px-2.5 py-1 rounded-full font-semibold cursor-pointer"
            style={{ backgroundColor: t.surfaceHighest }}
          >
            Z→A
          </button>
          <button
            type="button"
            onClick={() => {
              setColValueFilters((p) => {
                const n = { ...p };
                delete n[filterCol];
                return n;
              });
              setFilterCol(null);
            }}
            className="px-2.5 py-1 rounded-full cursor-pointer"
            style={{ color: t.muted }}
          >
            Clear
          </button>
        </div>
      )}

      {/* ── BOTTOM BAR: Browse (Sheet Tabs) vs Active Cell (fx Formula + Format Strip) ── */}
      {cellActive ? (
        <div className="shrink-0 border-t" style={{ backgroundColor: t.surface, borderColor: t.border }}>
          {/* Formula autocomplete chips */}
          {showFxChips && !readOnly && (
            <div className="flex items-center gap-1.5 overflow-x-auto px-3 py-1.5 border-b" style={{ borderColor: t.border }}>
              {FORMULA_SUGGESTIONS.map((fn) => (
                <button
                  key={fn.name}
                  type="button"
                  onClick={() => {
                    setDraftValue(fn.template);
                    setEditing(true);
                    window.setTimeout(() => inlineInputRef.current?.focus(), 0);
                  }}
                  className="px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold whitespace-nowrap cursor-pointer shrink-0"
                  style={{ backgroundColor: t.surfaceHigh, color: t.accent }}
                  title={fn.desc}
                >
                  ={fn.name}
                </button>
              ))}
            </div>
          )}

          {/* Dropdown validation quick picker */}
          {activeListValidation && !readOnly && (
            <div className="flex items-center gap-1.5 overflow-x-auto px-3 py-1.5 border-b" style={{ borderColor: t.border }}>
              <span className="text-[10px]" style={{ color: t.muted }}>Select:</span>
              {activeListValidation.options?.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    setDraftValue(opt);
                    commitCellDraft(selection.r1, selection.c1, opt);
                  }}
                  className="px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  style={{ backgroundColor: t.surfaceHigh, color: t.text }}
                >
                  {opt}
                </button>
              ))}
            </div>
          )}

          {/* fx Formula Bar Pill (Exact match to video) */}
          <div className="px-3 pt-2 pb-1.5 flex items-center gap-2">
            <div
              className="flex-1 flex items-center gap-2 px-3.5 py-2 rounded-full"
              style={{ backgroundColor: t.surfaceHigh }}
            >
              <button
                type="button"
                onClick={() => setShowFxChips((v) => !v)}
                className="font-serif italic font-bold text-sm cursor-pointer shrink-0"
                style={{ color: showFxChips ? t.accent : t.text }}
                title="Show formula suggestions"
              >
                fx
              </button>
              <input
                type="text"
                readOnly={readOnly}
                value={draftValue}
                onChange={(e) => {
                  setDraftValue(e.target.value);
                  if (e.target.value.startsWith('=')) setShowFxChips(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitCellDraft(selection.r1, selection.c1, draftValue);
                    setShowFxChips(false);
                  }
                }}
                placeholder="Enter text or formula"
                className="flex-1 min-w-0 bg-transparent text-xs outline-none font-mono"
                style={{ color: t.text }}
              />
              {selectionStats.count > 1 && (
                <span className="text-[10px] font-mono shrink-0" style={{ color: t.accent }}>
                  Σ {selectionStats.sum.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </span>
              )}
              {selectionStats.count <= 1 && (
                <span className="text-[10px] font-mono shrink-0" style={{ color: t.muted }}>
                  {selectionRangeStr}
                </span>
              )}
            </div>
          </div>

          {/* Quick Horizontal Format Toolbar (Exact match to video) */}
          <div className="px-2 pb-2 flex items-center justify-between gap-1 overflow-x-auto">
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                disabled={readOnly}
                onClick={() => patchSelectionStyle({ bold: !activeStyle.bold })}
                className="w-9 h-8 rounded-lg font-black text-sm cursor-pointer disabled:opacity-40"
                style={{
                  backgroundColor: activeStyle.bold ? t.accent : 'transparent',
                  color: activeStyle.bold ? t.accentText : t.text,
                }}
              >
                B
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => patchSelectionStyle({ italic: !activeStyle.italic })}
                className="w-9 h-8 rounded-lg italic font-serif text-sm cursor-pointer disabled:opacity-40"
                style={{
                  backgroundColor: activeStyle.italic ? t.accent : 'transparent',
                  color: activeStyle.italic ? t.accentText : t.text,
                }}
              >
                I
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => patchSelectionStyle({ strikethrough: !activeStyle.strikethrough })}
                className="w-9 h-8 rounded-lg line-through text-sm cursor-pointer disabled:opacity-40"
                style={{
                  backgroundColor: activeStyle.strikethrough ? t.accent : 'transparent',
                  color: activeStyle.strikethrough ? t.accentText : t.text,
                }}
              >
                S
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() =>
                  patchSelectionStyle({
                    align:
                      activeStyle.align === 'center'
                        ? 'right'
                        : activeStyle.align === 'right'
                        ? 'left'
                        : 'center',
                  })
                }
                className="w-9 h-8 rounded-lg flex items-center justify-center cursor-pointer disabled:opacity-40"
                title="Cycle alignment"
              >
                <i className={`fa-solid fa-align-${activeStyle.align || 'left'} text-xs`} />
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() =>
                  patchSelectionStyle({
                    wrap: activeStyle.wrap === 'wrap' ? 'clip' : 'wrap',
                  })
                }
                className="w-9 h-8 rounded-lg flex items-center justify-center cursor-pointer text-[10px] font-bold disabled:opacity-40"
                style={{
                  color: activeStyle.wrap === 'wrap' ? t.accent : t.text,
                }}
                title="Toggle wrap"
              >
                Wrap
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() =>
                  patchSelectionStyle({
                    numberFormat: activeStyle.numberFormat === 'currency' ? 'auto' : 'currency',
                  })
                }
                className="w-8 h-8 rounded-lg font-bold text-xs cursor-pointer disabled:opacity-40"
                style={{ color: activeStyle.numberFormat === 'currency' ? t.accent : t.text }}
              >
                $
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() =>
                  patchSelectionStyle({
                    numberFormat: activeStyle.numberFormat === 'percent' ? 'auto' : 'percent',
                  })
                }
                className="w-8 h-8 rounded-lg font-bold text-xs cursor-pointer disabled:opacity-40"
                style={{ color: activeStyle.numberFormat === 'percent' ? t.accent : t.text }}
              >
                %
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))))}
                className="w-8 h-8 rounded-lg text-xs cursor-pointer"
                title="Zoom out"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
                className="w-8 h-8 rounded-lg text-xs cursor-pointer"
                title="Zoom in"
              >
                +
              </button>
            </div>
            {!readOnly && (
              <button
                type="button"
                onClick={() => setFormatOpen(true)}
                className="h-9 px-3 rounded-xl flex items-center justify-center font-serif font-bold text-sm shrink-0 cursor-pointer"
                style={{ backgroundColor: t.surfaceHighest, color: t.accent }}
                title="Open Format drawer"
              >
                A<span className="text-[10px] ml-0.5">≡</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          className="shrink-0 h-14 px-3 flex items-center justify-between gap-2 border-t"
          style={{ backgroundColor: t.surface, borderColor: t.border }}
        >
          <div className="flex items-center gap-2 overflow-x-auto min-w-0">
            <button
              type="button"
              onClick={() => setSheetListOpen(true)}
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
              title="All sheets"
            >
              <i className="fa-solid fa-bars text-base" />
            </button>
            {wb.sheets.map((s) => {
              const isAct = s.id === activeSheet.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    if (isAct) {
                      setTabMenuSheetId(s.id);
                    } else {
                      emitWorkbook({ ...wb, activeSheetId: s.id }, true);
                      setSelection({ r1: 0, c1: 0, r2: 0, c2: 0 });
                    }
                  }}
                  className="px-4 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 transition-colors"
                  style={{
                    backgroundColor: isAct ? t.accent : t.surfaceHigh,
                    color: isAct ? t.accentText : t.text,
                  }}
                >
                  <span>{s.name}</span>
                  {isAct && <i className="fa-solid fa-caret-down text-[10px]" />}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={addSheetTab}
            className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
            style={{ backgroundColor: t.surfaceHighest, color: t.text }}
            title="Add sheet"
          >
            <i className="fa-solid fa-plus text-base" />
          </button>
        </div>
      )}

      {/* ── ⋮ OVERFLOW MENU (Exact Match to Video) ── */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-[1380] flex items-start justify-end p-2 bg-black/35"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="w-[290px] max-h-[88vh] overflow-y-auto rounded-2xl shadow-2xl py-2"
            style={{ backgroundColor: t.surface, color: t.text, border: `1px solid ${t.border}` }}
            onClick={(e) => e.stopPropagation()}
          >
            {menuSub === 'share' ? (
              <>
                <button
                  type="button"
                  onClick={() => setMenuSub('main')}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium border-b cursor-pointer"
                  style={{ borderColor: t.border }}
                >
                  <i className="fa-solid fa-arrow-left text-xs" />
                  <span>Share &amp; export</span>
                </button>
                {[
                  { label: 'Share', icon: 'fa-solid fa-user-plus', action: () => handleCopyShareLink() },
                  { label: 'Manage access', icon: 'fa-solid fa-users', action: () => showToast('Scoped to your workspace members') },
                  { label: 'Copy link', icon: 'fa-solid fa-link', action: () => handleCopyShareLink() },
                  { label: 'Send a copy (CSV)', icon: 'fa-solid fa-share-from-square', action: () => handleExportCsv() },
                  { label: 'Save As (JSON)', icon: 'fa-solid fa-floppy-disk', action: () => handleExportJson() },
                  { label: 'Import CSV', icon: 'fa-solid fa-file-import', action: () => csvInputRef.current?.click() },
                  { label: 'Print', icon: 'fa-solid fa-print', action: () => window.print() },
                ].map((it) => (
                  <button
                    key={it.label}
                    type="button"
                    onClick={() => {
                      it.action();
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-4 px-4 py-3 text-sm hover:opacity-80 cursor-pointer text-left"
                  >
                    <i className={`${it.icon} w-4 text-center`} style={{ color: t.muted }} />
                    <span>{it.label}</span>
                  </button>
                ))}
              </>
            ) : (
              <>
                {/* Title + rename pencil */}
                <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: t.border }}>
                  {renamingTitle ? (
                    <form
                      className="flex-1 flex items-center gap-1.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (titleDraft.trim()) {
                          pushHistoryAndCommit((c) => ({ ...c, title: titleDraft.trim() }), true);
                        }
                        setRenamingTitle(false);
                      }}
                    >
                      <input
                        autoFocus
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        className="flex-1 min-w-0 bg-transparent border-b text-sm outline-none"
                        style={{ borderColor: t.accent, color: t.text }}
                      />
                      <button type="submit" className="text-xs font-bold cursor-pointer" style={{ color: t.accent }}>
                        OK
                      </button>
                    </form>
                  ) : (
                    <>
                      <span className="text-sm font-medium truncate pr-2">{wb.title}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setTitleDraft(wb.title);
                          setRenamingTitle(true);
                        }}
                        className="cursor-pointer"
                        style={{ color: t.muted }}
                        title="Rename spreadsheet"
                      >
                        <i className="fa-solid fa-pen text-xs" />
                      </button>
                    </>
                  )}
                </div>

                {[
                  { label: 'Comments', icon: 'fa-regular fa-comment-dots', action: () => setCommentsOpen(true) },
                  {
                    label: theme === 'dark' ? 'View in light theme' : 'View in dark theme',
                    icon: theme === 'dark' ? 'fa-regular fa-sun' : 'fa-regular fa-moon',
                    action: () =>
                      emitWorkbook({ ...wb, theme: theme === 'dark' ? 'light' : 'dark' }, true),
                  },
                  { label: 'Find and replace', icon: 'fa-solid fa-magnifying-glass', action: () => setFindOpen(true) },
                  {
                    label: activeSheet.filterEnabled ? 'Remove filter' : 'Create a filter',
                    icon: 'fa-solid fa-filter',
                    action: () => {
                      updateActiveSheet((sh) => ({ ...sh, filterEnabled: !sh.filterEnabled }), true);
                      setFilterCol(null);
                      showToast(activeSheet.filterEnabled ? 'Filter removed' : 'Tap any column letter to filter');
                    },
                  },
                  { label: 'Data validation', icon: 'fa-solid fa-list-check', action: () => setValidationOpen(true) },
                  { label: 'Named ranges', icon: 'fa-solid fa-bookmark', action: () => setNamedRangesOpen(true) },
                  { label: 'Accessibility settings', icon: 'fa-solid fa-universal-access', action: () => setA11yOpen(true) },
                  { label: 'Select cell or range', icon: 'fa-solid fa-crosshairs', action: () => setSelectRangeOpen(true) },
                  { label: 'Make a copy', icon: 'fa-regular fa-copy', action: () => handleMakeCopy() },
                ].map((it) => (
                  <button
                    key={it.label}
                    type="button"
                    onClick={() => {
                      it.action();
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-4 px-4 py-2.5 text-sm hover:opacity-80 cursor-pointer text-left"
                  >
                    <i className={`${it.icon} w-4 text-center`} style={{ color: t.muted }} />
                    <span>{it.label}</span>
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => setMenuSub('share')}
                  className="w-full flex items-center justify-between px-4 py-2.5 text-sm hover:opacity-80 cursor-pointer"
                >
                  <span className="flex items-center gap-4">
                    <i className="fa-solid fa-share-nodes w-4 text-center" style={{ color: t.muted }} />
                    <span>Share &amp; export</span>
                  </span>
                  <i className="fa-solid fa-chevron-right text-[10px]" style={{ color: t.muted }} />
                </button>

                <div className="flex items-center justify-between px-4 py-2.5 text-sm">
                  <span className="flex items-center gap-4">
                    <i className="fa-solid fa-cloud-arrow-down w-4 text-center" style={{ color: t.muted }} />
                    <span>Available offline</span>
                  </span>
                  <MaterialToggle
                    checked={Boolean(wb.availableOffline)}
                    onChange={(next) => {
                      emitWorkbook({ ...wb, availableOffline: next }, true);
                      showToast(next ? 'Saved for offline use' : 'Offline copy disabled');
                    }}
                    t={t}
                    label="Available offline"
                  />
                </div>

                <div className="flex items-center justify-between px-4 py-2.5 text-sm">
                  <span className="flex items-center gap-4">
                    <i
                      className={`${wb.starred ? 'fa-solid' : 'fa-regular'} fa-star w-4 text-center`}
                      style={{ color: wb.starred ? t.accent : t.muted }}
                    />
                    <span>Star</span>
                  </span>
                  <MaterialToggle
                    checked={Boolean(wb.starred)}
                    onChange={(next) => {
                      emitWorkbook({ ...wb, starred: next }, true);
                      showToast(next ? 'Item starred' : 'Item unstarred');
                    }}
                    t={t}
                    label="Star"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setDetailsOpen(true);
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-4 px-4 py-2.5 text-sm hover:opacity-80 cursor-pointer text-left"
                >
                  <i className="fa-solid fa-circle-info w-4 text-center" style={{ color: t.muted }} />
                  <span>Details</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── SHEET LIST DRAWER (≡ button) ── */}
      {sheetListOpen && (
        <div
          className="fixed inset-0 z-[1400] flex items-end justify-center bg-black/50"
          onClick={() => setSheetListOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-t-3xl p-5 space-y-3"
            style={{ backgroundColor: t.surface, color: t.text }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-base font-medium">Sheets</span>
              <button
                type="button"
                onClick={() => {
                  addSheetTab();
                  setSheetListOpen(false);
                }}
                className="px-3 py-1 rounded-full text-xs font-bold cursor-pointer"
                style={{ backgroundColor: t.accent, color: t.accentText }}
              >
                + New sheet
              </button>
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {wb.sheets.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    emitWorkbook({ ...wb, activeSheetId: s.id }, true);
                    setSheetListOpen(false);
                  }}
                  className="w-full flex items-center justify-between px-4 py-2.5 rounded-2xl text-sm cursor-pointer"
                  style={{
                    backgroundColor: s.id === activeSheet.id ? t.accent : t.surfaceHigh,
                    color: s.id === activeSheet.id ? t.accentText : t.text,
                  }}
                >
                  <span className="font-medium">{s.name}</span>
                  <span className="text-xs opacity-70">{Object.keys(s.cells).length} cells</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── TAB DROPDOWN MENU (Sheet1 ▾) ── */}
      {tabMenuSheetId && (() => {
        const sh = wb.sheets.find((x) => x.id === tabMenuSheetId);
        if (!sh) return null;
        return (
          <div
            className="fixed inset-0 z-[1400] flex items-end justify-center bg-black/50"
            onClick={() => setTabMenuSheetId(null)}
          >
            <div
              className="w-full max-w-xl rounded-t-3xl p-4 space-y-2"
              style={{ backgroundColor: t.surface, color: t.text }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-sm font-semibold px-2 pb-1">{sh.name}</div>
              <form
                className="flex gap-2 px-1 pb-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const inp = (e.currentTarget.elements.namedItem('tabName') as HTMLInputElement);
                  renameSheetTab(sh.id, inp.value);
                  setTabMenuSheetId(null);
                }}
              >
                <input
                  name="tabName"
                  defaultValue={sh.name}
                  className="flex-1 rounded-xl px-3 py-2 text-xs outline-none"
                  style={{ backgroundColor: t.surfaceHigh, color: t.text }}
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-full text-xs font-bold cursor-pointer"
                  style={{ backgroundColor: t.accent, color: t.accentText }}
                >
                  Rename
                </button>
              </form>
              <button
                type="button"
                onClick={() => {
                  duplicateSheetTab(sh.id);
                  setTabMenuSheetId(null);
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl text-sm hover:opacity-80 cursor-pointer"
                style={{ backgroundColor: t.surfaceHigh }}
              >
                Duplicate sheet
              </button>
              <button
                type="button"
                onClick={() => {
                  updateActiveSheet((s) => ({ ...s, cells: {} }), true);
                  setTabMenuSheetId(null);
                  showToast('Sheet cleared');
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl text-sm hover:opacity-80 cursor-pointer"
                style={{ backgroundColor: t.surfaceHigh }}
              >
                Clear contents
              </button>
              {wb.sheets.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    deleteSheetTab(sh.id);
                    setTabMenuSheetId(null);
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm text-rose-400 hover:opacity-80 cursor-pointer"
                  style={{ backgroundColor: t.surfaceHigh }}
                >
                  Delete sheet
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── LINK MODAL ── */}
      {linkModalOpen && (
        <div
          className="fixed inset-0 z-[1450] flex items-center justify-center bg-black/55 p-4"
          onClick={() => setLinkModalOpen(false)}
        >
          <form
            className="w-full max-w-sm rounded-3xl p-5 space-y-3"
            style={{ backgroundColor: t.surface, color: t.text }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!linkUrlDraft.trim()) return;
              const label = linkLabelDraft.trim() || linkUrlDraft.trim();
              updateActiveSheet((sh) => ({
                ...sh,
                cells: { ...sh.cells, [activeKey]: label },
                links: { ...(sh.links || {}), [activeKey]: { label, url: linkUrlDraft.trim() } },
              }));
              setLinkModalOpen(false);
              setLinkUrlDraft('');
              setLinkLabelDraft('');
              showToast(`Link attached to ${activeCellRef}`);
            }}
          >
            <div className="text-base font-medium">Insert link in {activeCellRef}</div>
            <input
              type="text"
              placeholder="Display text"
              value={linkLabelDraft}
              onChange={(e) => setLinkLabelDraft(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-xs outline-none"
              style={{ backgroundColor: t.surfaceHigh, color: t.text }}
            />
            <input
              type="text"
              placeholder="https://example.com"
              value={linkUrlDraft}
              onChange={(e) => setLinkUrlDraft(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-xs outline-none"
              style={{ backgroundColor: t.surfaceHigh, color: t.text }}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setLinkModalOpen(false)} className="px-3 py-1.5 text-xs cursor-pointer" style={{ color: t.muted }}>
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer" style={{ backgroundColor: t.accent, color: t.accentText }}>
                Insert
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── SNACKBAR (Exact Match to Video: "Item starred") ── */}
      {snackbar && (
        <div
          className="fixed bottom-16 left-4 right-4 max-w-sm mx-auto z-[1500] px-4 py-3 rounded-xl text-sm shadow-2xl"
          style={{
            backgroundColor: t.isDark ? '#EFE6E0' : '#211916',
            color: t.isDark ? '#211916' : '#F3E6DE',
          }}
        >
          {snackbar}
        </div>
      )}

      {/* ── DRAWERS & MODALS ── */}
      <CommentsSheet
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        workbook={wb}
        activeCellRef={activeCellRef}
        authorName={authorName}
        onAddComment={(cellRef, text) => {
          pushHistoryAndCommit(
            (cur) => ({
              ...cur,
              comments: [
                {
                  id: `cm_${Date.now()}`,
                  cellRef,
                  author: authorName,
                  text,
                  createdAt: new Date().toISOString(),
                },
                ...cur.comments,
              ],
            }),
            true
          );
          showToast('Comment added');
        }}
        onToggleResolve={(id) =>
          pushHistoryAndCommit(
            (cur) => ({
              ...cur,
              comments: cur.comments.map((c) => (c.id === id ? { ...c, resolved: !c.resolved } : c)),
            }),
            true
          )
        }
        onDeleteComment={(id) =>
          pushHistoryAndCommit(
            (cur) => ({ ...cur, comments: cur.comments.filter((c) => c.id !== id) }),
            true
          )
        }
        onJumpToRef={(ref) => {
          const rg = parseRange(ref);
          if (rg) {
            setSelection(rg);
            setCellActive(true);
            scrollToCell(rg.r1, rg.c1);
          }
        }}
        t={t}
      />

      <FormatSheet
        open={formatOpen}
        onClose={() => setFormatOpen(false)}
        style={activeStyle}
        onPatchStyle={patchSelectionStyle}
        onClearStyle={clearSelectionStyle}
        onToggleMerge={toggleMergeSelection}
        isMerged={isSelectionMerged}
        onOpenConditional={() => setConditionalOpen(true)}
        conditionalCount={wb.conditionalRules.length}
        t={t}
      />

      <InsertSheet
        open={insertOpen}
        onClose={() => setInsertOpen(false)}
        onAction={(action) => {
          if (action === 'comment') setCommentsOpen(true);
          else if (action === 'link') setLinkModalOpen(true);
          else if (action === 'chart') setChartOpen(true);
          else if (action === 'image') imgInputRef.current?.click();
          else if (action === 'row_above') shiftRows(selection.r1, 1);
          else if (action === 'row_below') shiftRows(selection.r1 + 1, 1);
          else if (action === 'col_left') shiftCols(selection.c1, 1);
          else if (action === 'col_right') shiftCols(selection.c1 + 1, 1);
          else if (action === 'del_row') shiftRows(selection.r1, -1);
          else if (action === 'del_col') shiftCols(selection.c1, -1);
        }}
        t={t}
      />

      <NamedRangesSheet
        open={namedRangesOpen}
        onClose={() => setNamedRangesOpen(false)}
        workbook={wb}
        activeSheetId={activeSheet.id}
        selectionRange={selectionRangeStr}
        onAdd={(name, range) => {
          pushHistoryAndCommit(
            (cur) => ({
              ...cur,
              namedRanges: [
                ...cur.namedRanges,
                { id: `nr_${Date.now()}`, name, sheetId: activeSheet.id, range },
              ],
            }),
            true
          );
          showToast(`Saved range ${name}`);
        }}
        onDelete={(id) =>
          pushHistoryAndCommit(
            (cur) => ({ ...cur, namedRanges: cur.namedRanges.filter((n) => n.id !== id) }),
            true
          )
        }
        onJump={(nr: SheetNamedRange) => {
          const rg = parseRange(nr.range);
          if (nr.sheetId !== activeSheet.id) {
            emitWorkbook({ ...wb, activeSheetId: nr.sheetId }, true);
          }
          if (rg) {
            setSelection(rg);
            setCellActive(true);
            scrollToCell(rg.r1, rg.c1);
          }
        }}
        t={t}
      />

      <AccessibilityModal
        open={a11yOpen}
        onClose={() => setA11yOpen(false)}
        settings={wb.accessibility || DEFAULT_A11Y}
        onChange={(next) => emitWorkbook({ ...wb, accessibility: next }, true)}
        t={t}
      />

      <DataValidationModal
        open={validationOpen}
        onClose={() => setValidationOpen(false)}
        rangeDefault={selectionRangeStr}
        validations={wb.validations}
        onAdd={(v: Omit<SheetDataValidation, 'id'>) => {
          pushHistoryAndCommit(
            (cur) => ({ ...cur, validations: [...cur.validations, { ...v, id: `dv_${Date.now()}` }] }),
            true
          );
          showToast('Validation saved');
        }}
        onDelete={(id) =>
          pushHistoryAndCommit(
            (cur) => ({ ...cur, validations: cur.validations.filter((v) => v.id !== id) }),
            true
          )
        }
        t={t}
      />

      <ConditionalFormatModal
        open={conditionalOpen}
        onClose={() => setConditionalOpen(false)}
        rangeDefault={selectionRangeStr}
        rules={wb.conditionalRules}
        onAdd={(r: Omit<SheetConditionalRule, 'id'>) => {
          pushHistoryAndCommit(
            (cur) => ({
              ...cur,
              conditionalRules: [...cur.conditionalRules, { ...r, id: `cf_${Date.now()}` }],
            }),
            true
          );
          showToast('Rule added');
        }}
        onDelete={(id) =>
          pushHistoryAndCommit(
            (cur) => ({ ...cur, conditionalRules: cur.conditionalRules.filter((r) => r.id !== id) }),
            true
          )
        }
        t={t}
      />

      <QuickChartModal
        open={chartOpen}
        onClose={() => setChartOpen(false)}
        sheet={activeSheet}
        workbook={wb}
        t={t}
      />

      <SelectRangeDialog
        open={selectRangeOpen}
        defaultValue={selectionRangeStr}
        onClose={() => setSelectRangeOpen(false)}
        onConfirm={(rangeStr) => {
          const rg = parseRange(rangeStr);
          if (!rg) {
            showToast('Invalid range (use e.g. H8 or A1:D10)');
            return;
          }
          setSelection({
            r1: Math.min(activeSheet.rowCount - 1, rg.r1),
            c1: Math.min(activeSheet.colCount - 1, rg.c1),
            r2: Math.min(activeSheet.rowCount - 1, rg.r2),
            c2: Math.min(activeSheet.colCount - 1, rg.c2),
          });
          setCellActive(true);
          scrollToCell(rg.r1, rg.c1);
        }}
        t={t}
      />

      <SheetDetailsModal
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        workbook={wb}
        activeSheet={activeSheet}
        t={t}
      />
    </div>
  );
}
