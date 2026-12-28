import React, { useMemo, useState } from 'react';
import { CollectionDocument, CompanyPostDraft, DocBlock } from '../types';
import { saveFileToSageConnect, sanitizeFileName } from '../services/deviceFolderStorage';
import { playUiChime } from '../storage';
import ConfirmDeleteModal from './ConfirmDeleteModal';

interface ExcelStudioProps {
  documents: CollectionDocument[];
  initialDocId?: string | null;
  soundEnabled: boolean;
  onCreateDoc: (title?: string, initialHtml?: string, initialBlocks?: DocBlock[]) => CollectionDocument;
  onUpdateDoc: (updated: CollectionDocument) => void;
  onDeleteDoc: (docId: string) => void;
  onPostToCompany?: (draft: CompanyPostDraft) => void;
  onBack: () => void;
}

function colIndexToLetter(idx: number): string {
  let n = idx;
  let res = '';
  while (n >= 0) {
    res = String.fromCharCode((n % 26) + 65) + res;
    n = Math.floor(n / 26) - 1;
  }
  return res;
}

function colLetterToIndex(letters: string): number {
  let sum = 0;
  const up = letters.toUpperCase();
  for (let i = 0; i < up.length; i += 1) {
    sum = sum * 26 + (up.charCodeAt(i) - 64);
  }
  return sum - 1;
}

function parseCellRef(ref: string): { r: number; c: number } | null {
  const m = /^([A-Za-z]+)(\d+)$/.exec(ref.trim());
  if (!m) return null;
  const c = colLetterToIndex(m[1]);
  const r = Number(m[2]) - 1;
  if (r < 0 || c < 0) return null;
  return { r, c };
}

function toNumber(raw: string): number {
  const cleaned = String(raw ?? '').replace(/,/g, '').replace(/[^0-9.\-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function isNumericString(raw: string): boolean {
  const s = String(raw ?? '').trim().replace(/,/g, '');
  if (!s) return false;
  return /^-?\d+(?:\.\d+)?$/.test(s);
}

/**
 * Safe recursive formula evaluator (NO eval / NO new Function).
 * Supports =SUM(A1:A5), =AVG(A1:B3), =AVERAGE(...), =MIN(...), =MAX(...),
 * =COUNT(...), =PRODUCT(...), cell references (A1), parentheses, and + - * /.
 */
function evaluateFormula(raw: string, grid: string[][], depth = 0): string {
  if (depth > 8) return '#LOOP';
  const trimmed = String(raw ?? '').trim();
  if (!trimmed.startsWith('=')) return trimmed;

  const expr = trimmed.slice(1).trim();
  if (!expr) return '';

  const getCellNumeric = (r: number, c: number): number => {
    const val = grid[r]?.[c];
    if (val === undefined) return 0;
    const s = String(val).trim();
    if (s.startsWith('=')) return toNumber(evaluateFormula(s, grid, depth + 1));
    return toNumber(s);
  };

  const getCellRawResolved = (r: number, c: number): string => {
    const val = grid[r]?.[c];
    if (val === undefined) return '';
    const s = String(val).trim();
    if (s.startsWith('=')) return evaluateFormula(s, grid, depth + 1);
    return s;
  };

  const expandRangeValues = (arg: string): number[] => {
    const nums: number[] = [];
    const parts = arg.split(',').map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      if (part.includes(':')) {
        const [aRaw, bRaw] = part.split(':');
        const a = parseCellRef(aRaw);
        const b = parseCellRef(bRaw);
        if (!a || !b) continue;
        const r1 = Math.min(a.r, b.r);
        const r2 = Math.max(a.r, b.r);
        const c1 = Math.min(a.c, b.c);
        const c2 = Math.max(a.c, b.c);
        for (let r = r1; r <= r2; r += 1) {
          for (let c = c1; c <= c2; c += 1) {
            const rv = getCellRawResolved(r, c);
            if (isNumericString(rv)) nums.push(Number(rv.replace(/,/g, '')));
          }
        }
      } else {
        const ref = parseCellRef(part);
        if (ref) {
          const rv = getCellRawResolved(ref.r, ref.c);
          if (isNumericString(rv)) nums.push(Number(rv.replace(/,/g, '')));
        } else if (isNumericString(part)) {
          nums.push(Number(part.replace(/,/g, '')));
        }
      }
    }
    return nums;
  };

  // Replace aggregate functions first
  let replaced = expr.replace(
    /\b(SUM|AVG|AVERAGE|MIN|MAX|COUNT|PRODUCT)\s*\(([^()]*)\)/gi,
    (_match, fnRaw: string, args: string) => {
      const fn = fnRaw.toUpperCase();
      const vals = expandRangeValues(args);
      if (fn === 'SUM') return String(vals.reduce((a, b) => a + b, 0));
      if (fn === 'AVG' || fn === 'AVERAGE') return String(vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0);
      if (fn === 'MIN') return String(vals.length ? Math.min(...vals) : 0);
      if (fn === 'MAX') return String(vals.length ? Math.max(...vals) : 0);
      if (fn === 'COUNT') return String(vals.length);
      if (fn === 'PRODUCT') return String(vals.length ? vals.reduce((a, b) => a * b, 1) : 0);
      return '0';
    }
  );

  // Replace standalone cell references like A1, C12
  replaced = replaced.replace(/\b([A-Za-z]+\d+)\b/g, (ref) => {
    const parsed = parseCellRef(ref);
    if (!parsed) return '0';
    return String(getCellNumeric(parsed.r, parsed.c));
  });

  // Safe shunting-yard arithmetic evaluator
  const tokens = replaced.match(/(\d+(?:\.\d+)?|[+\-*/()])/g);
  if (!tokens || tokens.join('').length !== replaced.replace(/\s+/g, '').length) {
    return '#ERR';
  }

  try {
    const out: number[] = [];
    const ops: string[] = [];
    const prec: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2 };
    const apply = () => {
      const op = ops.pop();
      const b = out.pop() ?? 0;
      const a = out.pop() ?? 0;
      if (op === '+') out.push(a + b);
      else if (op === '-') out.push(a - b);
      else if (op === '*') out.push(a * b);
      else if (op === '/') out.push(b === 0 ? 0 : a / b);
    };

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok === '-' && (i === 0 || tokens[i - 1] === '(' || prec[tokens[i - 1]])) {
        out.push(0);
        ops.push('-');
        continue;
      }
      if (/^\d/.test(tok)) {
        out.push(Number(tok));
      } else if (tok === '(') {
        ops.push(tok);
      } else if (tok === ')') {
        while (ops.length && ops[ops.length - 1] !== '(') apply();
        ops.pop();
      } else if (prec[tok]) {
        while (ops.length && ops[ops.length - 1] !== '(' && prec[ops[ops.length - 1]] >= prec[tok]) {
          apply();
        }
        ops.push(tok);
      }
    }
    while (ops.length) apply();
    const num = out[0];
    if (!Number.isFinite(num)) return '#ERR';
    return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
  } catch {
    return '#ERR';
  }
}

function makeEmptyGrid(rows: number, cols: number): string[][] {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''));
}

function getSheetFromDoc(doc: CollectionDocument): { grid: string[][]; blockId: string } {
  const block = doc.blocks.find((b) => b.type === 'excel');
  if (block && Array.isArray(block.sheetData) && block.sheetData.length > 0) {
    const grid = block.sheetData.map((row) =>
      Array.isArray(row) ? row.map((c) => (c === null || c === undefined ? '' : String(c))) : ['']
    );
    return { grid, blockId: block.id };
  }
  return { grid: makeEmptyGrid(8, 5), blockId: `blk_${Date.now()}` };
}

function escapeCsvCell(val: string): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function escapeXml(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export default function ExcelStudio({
  documents,
  initialDocId = null,
  soundEnabled,
  onCreateDoc,
  onUpdateDoc,
  onDeleteDoc,
  onPostToCompany,
  onBack,
}: ExcelStudioProps) {
  const excelDocs = useMemo(
    () => documents.filter((d) => d.blocks.some((b) => b.type === 'excel')),
    [documents]
  );

  const [activeDocId, setActiveDocId] = useState<string | null>(() => {
    if (initialDocId && documents.some((d) => d.id === initialDocId)) return initialDocId;
    return null;
  });

  // Setup modal state (asks rows + columns before creating!)
  const [newTitle, setNewTitle] = useState('New Excel Sheet');
  const [newRows, setNewRows] = useState(10);
  const [newCols, setNewCols] = useState(5);

  const activeDoc = activeDocId ? documents.find((d) => d.id === activeDocId) || null : null;
  const { grid: initialGrid, blockId: initialBlockId } = useMemo(
    () => (activeDoc ? getSheetFromDoc(activeDoc) : { grid: makeEmptyGrid(10, 5), blockId: '' }),
    [activeDoc]
  );

  const [grid, setGrid] = useState<string[][]>(initialGrid);
  const [title, setTitle] = useState<string>(activeDoc?.title || 'New Excel Sheet');
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [extractedMode, setExtractedMode] = useState(false);
  const [showTableLines, setShowTableLines] = useState(true);
  const [headerRowBold, setHeaderRowBold] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CollectionDocument | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((p) => (p === msg ? null : p)), 2600);
  };

  const openExistingSheet = (doc: CollectionDocument) => {
    const parsed = getSheetFromDoc(doc);
    setActiveDocId(doc.id);
    setTitle(doc.title);
    setGrid(parsed.grid);
    setSelectedCell({ r: 0, c: 0 });
    setExtractedMode(false);
    playUiChime(soundEnabled, 700);
  };

  const persistGrid = (nextGrid: string[][], nextTitle = title) => {
    setGrid(nextGrid);
    if (!activeDoc) return;
    const otherBlocks = activeDoc.blocks.filter((b) => b.type !== 'excel');
    const excelBlock: DocBlock = {
      id: initialBlockId || `blk_${Date.now()}`,
      type: 'excel',
      title: nextTitle,
      sheetData: nextGrid,
      sheetFreezeHeader: headerRowBold,
    };
    onUpdateDoc({
      ...activeDoc,
      title: nextTitle,
      blocks: [excelBlock, ...otherBlocks],
      updatedAt: new Date().toISOString(),
    });
  };

  const handleCreateExcel = (e: React.FormEvent) => {
    e.preventDefault();
    const r = Math.min(100, Math.max(1, Math.floor(Number(newRows) || 10)));
    const c = Math.min(26, Math.max(1, Math.floor(Number(newCols) || 5)));
    const cleanTitle = newTitle.trim() || `Excel Sheet ${excelDocs.length + 1}`;
    const empty = makeEmptyGrid(r, c);
    const block: DocBlock = {
      id: `blk_${Date.now()}`,
      type: 'excel',
      title: cleanTitle,
      sheetData: empty,
      sheetFreezeHeader: true,
    };
    const created = onCreateDoc(cleanTitle, '', [block]);
    setActiveDocId(created.id);
    setTitle(cleanTitle);
    setGrid(empty);
    setSelectedCell({ r: 0, c: 0 });
    setExtractedMode(false);
    playUiChime(soundEnabled, 880);
    showToast(`Created ${r} rows × ${c} columns`);
  };

  const rowCount = grid.length;
  const colCount = Math.max(1, ...grid.map((row) => row.length));

  const updateCell = (r: number, c: number, value: string) => {
    const next = grid.map((row, ri) => {
      if (ri !== r) return row;
      const padded = [...row];
      while (padded.length < colCount) padded.push('');
      padded[c] = value;
      return padded;
    });
    persistGrid(next);
  };

  const addRow = () => {
    const next = [...grid, Array.from({ length: colCount }, () => '')];
    persistGrid(next);
    showToast(`Added Row ${next.length}`);
  };

  const deleteSelectedRow = () => {
    if (grid.length <= 1) {
      showToast('Keep at least 1 row.');
      return;
    }
    const next = grid.filter((_, i) => i !== selectedCell.r);
    setSelectedCell((prev) => ({ r: Math.max(0, Math.min(prev.r, next.length - 1)), c: prev.c }));
    persistGrid(next);
    showToast(`Deleted Row ${selectedCell.r + 1}`);
  };

  const addCol = () => {
    if (colCount >= 26) {
      showToast('Maximum 26 columns (A–Z).');
      return;
    }
    const next = grid.map((row) => [...row, '']);
    persistGrid(next);
    showToast(`Added Column ${colIndexToLetter(colCount)}`);
  };

  const deleteSelectedCol = () => {
    if (colCount <= 1) {
      showToast('Keep at least 1 column.');
      return;
    }
    const next = grid.map((row) => row.filter((_, i) => i !== selectedCell.c));
    setSelectedCell((prev) => ({ r: prev.r, c: Math.max(0, Math.min(prev.c, colCount - 2)) }));
    persistGrid(next);
    showToast(`Deleted Column ${colIndexToLetter(selectedCell.c)}`);
  };

  const insertFormula = (fn: 'SUM' | 'AVG' | 'MIN' | 'MAX' | 'COUNT') => {
    const colL = colIndexToLetter(selectedCell.c);
    const startRow = headerRowBold && selectedCell.r > 1 ? 2 : 1;
    const endRow = Math.max(startRow, selectedCell.r);
    if (selectedCell.r === 0) {
      // If user is on row 1, jump to last row + 1 and put formula there
      const lastData = Math.max(1, grid.length);
      const next = [...grid, Array.from({ length: colCount }, () => '')];
      next[lastData][selectedCell.c] = `=${fn}(${colL}${headerRowBold && lastData > 1 ? 2 : 1}:${colL}${lastData})`;
      persistGrid(next);
      setSelectedCell({ r: lastData, c: selectedCell.c });
      showToast(`Inserted ${fn} in ${colL}${lastData + 1}`);
      return;
    }
    updateCell(selectedCell.r, selectedCell.c, `=${fn}(${colL}${startRow}:${colL}${endRow})`);
    showToast(`Inserted ${fn}(${colL}${startRow}:${colL}${endRow})`);
  };

  const addTotalRow = () => {
    const lastIdx = grid.length;
    const newRow = Array.from({ length: colCount }, (_, ci) => {
      if (ci === 0) return 'TOTAL';
      const colL = colIndexToLetter(ci);
      const hasNumbers = grid.some((row, ri) => (headerRowBold ? ri > 0 : true) && isNumericString(evaluateFormula(row[ci] || '', grid)));
      return hasNumbers ? `=SUM(${colL}${headerRowBold ? 2 : 1}:${colL}${lastIdx})` : '';
    });
    const next = [...grid, newRow];
    persistGrid(next);
    setSelectedCell({ r: lastIdx, c: 0 });
    playUiChime(soundEnabled, 820);
    showToast('Added automatic TOTAL row');
  };

  const resolvedGrid = useMemo(
    () => grid.map((row) => row.map((cell) => evaluateFormula(cell, grid))),
    [grid]
  );

  const handleDownloadCsv = async (targetDocTitle = title, targetResolved = resolvedGrid) => {
    const csv = targetResolved.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
    const fname = `${sanitizeFileName(targetDocTitle || 'sage_excel')}.csv`;
    const res = await saveFileToSageConnect({
      subfolder: 'Documents',
      filename: fname,
      content: csv,
      mimeType: 'text/csv;charset=utf-8',
      fallbackDownload: true,
    });
    playUiChime(soundEnabled, 840);
    showToast(res.message || `Downloaded ${fname}`);
  };

  const handleDownloadXls = async () => {
    const rowsXml = resolvedGrid
      .map(
        (row) =>
          `<Row>${row
            .map((cell) => {
              const numeric = isNumericString(cell);
              const t = numeric ? 'Number' : 'String';
              const v = numeric ? cell.replace(/,/g, '') : cell;
              return `<Cell><Data ss:Type="${t}">${escapeXml(v)}</Data></Cell>`;
            })
            .join('')}</Row>`
      )
      .join('');
    const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="${escapeXml((title || 'Sheet1').slice(0, 28))}">
  <Table>${rowsXml}</Table>
 </Worksheet>
</Workbook>`;
    const fname = `${sanitizeFileName(title || 'sage_excel')}.xls`;
    const res = await saveFileToSageConnect({
      subfolder: 'Documents',
      filename: fname,
      content: xml,
      mimeType: 'application/vnd.ms-excel',
      fallbackDownload: true,
    });
    playUiChime(soundEnabled, 860);
    showToast(res.message || `Downloaded ${fname}`);
  };

  const activeCellRef = `${colIndexToLetter(selectedCell.c)}${selectedCell.r + 1}`;
  const activeRawVal = grid[selectedCell.r]?.[selectedCell.c] ?? '';

  // ── STEP 1: SETUP SCREEN (Ask Rows & Columns → Create Excel) ──────────────
  if (!activeDoc) {
    return (
      <div className="h-full w-full flex flex-col bg-gradient-to-b from-sky-50 via-white to-emerald-50/40 text-slate-900 overflow-hidden">
        <header className="px-3.5 py-3 bg-white border-b border-sky-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Go Back"
              className="w-9 h-9 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-blue-700 flex items-center justify-center cursor-pointer shrink-0"
            >
              <i className="fa-solid fa-arrow-left text-xs" />
            </button>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-slate-900 truncate">Excel Studio</h2>
              <p className="text-[10.5px] font-semibold text-slate-500 truncate">
                Create spreadsheets, do math &amp; download to phone
              </p>
            </div>
          </div>
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <i className="fa-solid fa-table-cells text-sm" />
          </span>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {toast && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-bold text-emerald-800">
              {toast}
            </div>
          )}

          <form
            onSubmit={handleCreateExcel}
            className="rounded-2xl bg-white border border-emerald-200 shadow-[0_8px_24px_rgba(16,185,129,0.09)] p-4 space-y-3.5"
          >
            <div>
              <h3 className="text-sm font-black text-slate-900">Create a New Excel Spreadsheet</h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Choose how many rows and columns you need, then tap Create Excel.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-extrabold text-slate-700">Spreadsheet Name</label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Monthly Budget, Sales Report..."
                maxLength={80}
                className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-emerald-500 focus:bg-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-extrabold text-slate-700">
                  How many Rows?
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={newRows}
                  onChange={(e) => setNewRows(Number(e.target.value))}
                  className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-sm font-black text-slate-900 outline-none focus:border-emerald-500 focus:bg-white text-center"
                />
                <div className="flex flex-wrap gap-1">
                  {[5, 10, 20, 30].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setNewRows(n)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold cursor-pointer border ${
                        newRows === n
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-extrabold text-slate-700">
                  How many Columns?
                </label>
                <input
                  type="number"
                  min={1}
                  max={26}
                  value={newCols}
                  onChange={(e) => setNewCols(Number(e.target.value))}
                  className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-sm font-black text-slate-900 outline-none focus:border-emerald-500 focus:bg-white text-center"
                />
                <div className="flex flex-wrap gap-1">
                  {[3, 5, 8, 12].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setNewCols(n)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold cursor-pointer border ${
                        newCols === n
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-xs font-black shadow-lg shadow-emerald-500/25 cursor-pointer flex items-center justify-center gap-2"
            >
              <i className="fa-solid fa-plus" />
              <span>Create Excel ({Math.max(1, Math.min(100, newRows || 10))} × {Math.max(1, Math.min(26, newCols || 5))})</span>
            </button>
          </form>

          {/* Saved Spreadsheets List */}
          <div className="space-y-2">
            <div className="text-xs font-black text-slate-700 px-1">
              My Saved Excel Sheets ({excelDocs.length})
            </div>
            {excelDocs.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200 p-5 text-center text-xs text-slate-500">
                No spreadsheets saved yet. Create your first Excel sheet above!
              </div>
            ) : (
              excelDocs.map((doc) => {
                const parsed = getSheetFromDoc(doc);
                const r = parsed.grid.length;
                const c = Math.max(1, ...parsed.grid.map((row) => row.length));
                return (
                  <div
                    key={doc.id}
                    className="rounded-2xl bg-white border border-slate-200 p-3 flex items-center justify-between gap-2 shadow-sm"
                  >
                    <button
                      type="button"
                      onClick={() => openExistingSheet(doc)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="text-xs font-black text-slate-900 truncate">{doc.title}</div>
                      <div className="text-[10.5px] text-slate-500">
                        {r} rows × {c} cols · {new Date(doc.updatedAt).toLocaleDateString()}
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openExistingSheet(doc)}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-bold cursor-pointer"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleDownloadCsv(
                            doc.title,
                            parsed.grid.map((row) => row.map((cell) => evaluateFormula(cell, parsed.grid)))
                          )
                        }
                        title="Download CSV"
                        className="px-2 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-bold cursor-pointer"
                      >
                        <i className="fa-solid fa-download" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(doc)}
                        title="Delete spreadsheet"
                        className="px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-[11px] font-bold cursor-pointer"
                      >
                        <i className="fa-regular fa-trash-can" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <ConfirmDeleteModal
          open={Boolean(deleteTarget)}
          title="Delete this Excel spreadsheet?"
          message={`"${deleteTarget?.title || 'Spreadsheet'}" will be permanently deleted.`}
          yesLabel="Delete"
          noLabel="Cancel"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            if (deleteTarget) {
              onDeleteDoc(deleteTarget.id);
              showToast('Spreadsheet deleted');
            }
            setDeleteTarget(null);
          }}
        />
      </div>
    );
  }

  // ── STEP 2A: EXTRACTED CLEAN TABLE VIEW (All extra lines & UI disappear!) ─
  if (extractedMode) {
    const nonEmptyRows = resolvedGrid.filter((row) => row.some((c) => String(c).trim() !== ''));
    const displayRows = nonEmptyRows.length > 0 ? nonEmptyRows : resolvedGrid;

    return (
      <div className="h-full w-full flex flex-col bg-white text-slate-900 overflow-hidden">
        <header className="px-3 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setExtractedMode(false)}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-extrabold cursor-pointer flex items-center gap-1.5"
            >
              <i className="fa-solid fa-pen" />
              <span>Edit Sheet</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTableLines((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold cursor-pointer"
            >
              {showTableLines ? 'Hide Borders' : 'Show Borders'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleDownloadXls()}
              className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-black cursor-pointer"
            >
              <i className="fa-solid fa-file-excel mr-1" />
              Download .xls
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadCsv()}
              className="px-2.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-white text-[11px] font-black cursor-pointer"
            >
              CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold cursor-pointer"
            >
              <i className="fa-solid fa-print" />
            </button>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-auto p-5 bg-white">
          <h2 className="text-lg font-black text-slate-900 mb-3">{title}</h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs text-slate-900">
              <tbody>
                {displayRows.map((row, ri) => (
                  <tr
                    key={ri}
                    className={
                      headerRowBold && ri === 0
                        ? 'bg-slate-900 text-white font-black'
                        : ri % 2 === 1
                        ? 'bg-slate-50/70'
                        : 'bg-white'
                    }
                  >
                    {row.map((val, ci) => (
                      <td
                        key={ci}
                        className={`px-3 py-2 whitespace-nowrap ${
                          showTableLines
                            ? headerRowBold && ri === 0
                              ? 'border border-slate-700'
                              : 'border border-slate-300'
                            : 'border-0'
                        } ${isNumericString(val) ? 'text-right tabular-nums' : 'text-left'}`}
                      >
                        {val}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ── STEP 2B: FULL STANDALONE EXCEL EDITOR ──────────────────────────────────
  return (
    <div className="h-full w-full flex flex-col bg-[#f8fafc] text-slate-900 overflow-hidden">
      {/* Header */}
      <header className="px-2.5 py-2 bg-gradient-to-r from-emerald-700 to-teal-700 text-white flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setActiveDocId(null)}
            aria-label="Back to Excel sheets"
            className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-arrow-left text-xs" />
          </button>
          <input
            type="text"
            value={title}
            onChange={(e) => {
              const v = e.target.value;
              setTitle(v);
              persistGrid(grid, v);
            }}
            className="bg-transparent text-xs font-black text-white outline-none border-b border-transparent focus:border-white/60 min-w-0 flex-1 truncate"
          />
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setExtractedMode(true)}
            className="px-2.5 py-1.5 rounded-lg bg-amber-300 hover:bg-amber-200 text-slate-950 text-[10.5px] font-black cursor-pointer whitespace-nowrap"
          >
            Extract Table
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadXls()}
            title="Download Excel (.xls)"
            className="w-8 h-8 rounded-lg bg-white/20 hover:bg-white/30 flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-download text-xs" />
          </button>
          <button
            type="button"
            onClick={() => setDeleteTarget(activeDoc)}
            title="Delete this sheet"
            className="w-8 h-8 rounded-lg bg-rose-500/80 hover:bg-rose-500 flex items-center justify-center cursor-pointer"
          >
            <i className="fa-regular fa-trash-can text-xs" />
          </button>
        </div>
      </header>

      {/* Formula Bar */}
      <div className="px-2.5 py-1.5 bg-white border-b border-slate-200 flex items-center gap-2 shrink-0">
        <span className="px-2 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-black font-mono shrink-0">
          {activeCellRef}
        </span>
        <span className="text-xs font-black text-emerald-700 shrink-0">fx</span>
        <input
          type="text"
          value={activeRawVal}
          onChange={(e) => updateCell(selectedCell.r, selectedCell.c, e.target.value)}
          placeholder="Type number, text, or formula (=SUM(A1:A5), =A1*B1)"
          className="flex-1 min-w-0 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-900 outline-none focus:border-emerald-500 focus:bg-white"
        />
      </div>

      {/* Quick Math & Structure Toolbar */}
      <div className="px-2 py-1.5 bg-slate-100 border-b border-slate-200 flex items-center gap-1 overflow-x-auto shrink-0">
        <button type="button" onClick={addRow} className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10.5px] font-extrabold text-slate-800 cursor-pointer shrink-0">
          + Row
        </button>
        <button type="button" onClick={deleteSelectedRow} className="px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[10.5px] font-bold text-rose-700 cursor-pointer shrink-0">
          − Row
        </button>
        <button type="button" onClick={addCol} className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10.5px] font-extrabold text-slate-800 cursor-pointer shrink-0">
          + Col
        </button>
        <button type="button" onClick={deleteSelectedCol} className="px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[10.5px] font-bold text-rose-700 cursor-pointer shrink-0">
          − Col
        </button>
        <span className="w-px h-5 bg-slate-300 mx-0.5 shrink-0" />
        {(['SUM', 'AVG', 'MIN', 'MAX', 'COUNT'] as const).map((fn) => (
          <button
            key={fn}
            type="button"
            onClick={() => insertFormula(fn)}
            className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-black cursor-pointer shrink-0"
          >
            {fn}
          </button>
        ))}
        <button
          type="button"
          onClick={addTotalRow}
          className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-black cursor-pointer shrink-0"
        >
          + Total Row
        </button>
        <button
          type="button"
          onClick={() => setHeaderRowBold((v) => !v)}
          className={`px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer shrink-0 ${
            headerRowBold ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
          }`}
        >
          Header
        </button>
        {onPostToCompany && (
          <button
            type="button"
            onClick={() => {
              const summary = resolvedGrid
                .slice(0, 12)
                .map((r) => r.join(' | '))
                .join('\n');
              onPostToCompany({
                title,
                body: `Excel spreadsheet (${rowCount} × ${colCount}):\n${summary}`,
                category: 'file',
                attachmentLabel: `Excel · ${title}`,
              });
            }}
            className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[10px] font-black cursor-pointer shrink-0"
          >
            Post
          </button>
        )}
      </div>

      {toast && (
        <div className="mx-2.5 mt-1.5 rounded-lg bg-emerald-600 text-white px-3 py-1 text-[11px] font-bold shrink-0">
          {toast}
        </div>
      )}

      {/* Spreadsheet Grid */}
      <div className="flex-1 min-h-0 overflow-auto bg-white">
        <table className="border-collapse text-xs min-w-full">
          <thead className="sticky top-0 z-20 bg-slate-100">
            <tr>
              <th className="w-10 min-w-[40px] border border-slate-300 bg-slate-200 text-[10px] font-black text-slate-500 p-1 sticky left-0 z-30">
                #
              </th>
              {Array.from({ length: colCount }, (_, ci) => (
                <th
                  key={ci}
                  className={`min-w-[106px] border border-slate-300 px-2 py-1.5 text-[10.5px] font-black ${
                    selectedCell.c === ci ? 'bg-emerald-100 text-emerald-900' : 'text-slate-600'
                  }`}
                >
                  {colIndexToLetter(ci)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.map((row, ri) => (
              <tr key={ri}>
                <td
                  className={`border border-slate-300 text-center text-[10.5px] font-black p-1 sticky left-0 z-10 ${
                    selectedCell.r === ri ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {ri + 1}
                </td>
                {Array.from({ length: colCount }, (_, ci) => {
                  const isActive = selectedCell.r === ri && selectedCell.c === ci;
                  const rawCell = row[ci] ?? '';
                  const displayVal = isActive ? rawCell : resolvedGrid[ri]?.[ci] ?? '';
                  const isFormula = rawCell.trim().startsWith('=');
                  return (
                    <td
                      key={ci}
                      className={`border p-0 ${
                        isActive ? 'border-2 border-emerald-600 bg-emerald-50/40' : 'border-slate-200'
                      } ${headerRowBold && ri === 0 ? 'bg-slate-50 font-black' : ''}`}
                    >
                      <input
                        type="text"
                        value={displayVal}
                        onFocus={() => setSelectedCell({ r: ri, c: ci })}
                        onChange={(e) => updateCell(ri, ci, e.target.value)}
                        className={`w-full h-9 px-2 text-xs bg-transparent outline-none ${
                          isFormula && !isActive ? 'text-emerald-800 font-extrabold' : 'text-slate-900'
                        } ${headerRowBold && ri === 0 ? 'font-black' : ''} ${
                          !isActive && isNumericString(displayVal) ? 'text-right tabular-nums' : 'text-left'
                        }`}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Bottom Download Bar */}
      <footer className="px-3 py-2 bg-white border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <span className="text-[10.5px] font-bold text-slate-500 truncate">
          {rowCount} rows × {colCount} cols · Auto-saved
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleDownloadCsv()}
            className="px-3 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-800 text-[11px] font-extrabold cursor-pointer"
          >
            Download CSV
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadXls()}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black cursor-pointer"
          >
            Download Excel
          </button>
        </div>
      </footer>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete this Excel spreadsheet?"
        message={`"${deleteTarget?.title || 'Spreadsheet'}" will be permanently deleted.`}
        yesLabel="Delete"
        noLabel="Cancel"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeleteDoc(deleteTarget.id);
            setActiveDocId(null);
            showToast('Spreadsheet deleted');
          }
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
