import {
  SheetCellStyle,
  SheetConditionalRule,
  SheetNamedRange,
  SheetTabData,
  SheetWorkbook,
} from './types';

export const DEFAULT_ROW_COUNT = 100;
export const DEFAULT_COL_COUNT = 26;
export const DEFAULT_COL_WIDTH = 96;
export const DEFAULT_ROW_HEIGHT = 28;
export const DEFAULT_HEADER_HEIGHT = 28;
export const DEFAULT_ROW_HEADER_WIDTH = 44;

export const SHEET_FONT_FAMILIES = [
  'Arial',
  'Roboto',
  'Inter',
  'Georgia',
  'Courier New',
  'Verdana',
  'Times New Roman',
];

export const MATERIAL_PALETTE = [
  '#000000', '#38302B', '#6B5E56', '#9E9087', '#D6CCC5', '#FFFFFF',
  '#F2B8A0', '#E07A5F', '#D64045', '#F4A261', '#E9C46A', '#2A9D8F',
  '#10B981', '#06B6D4', '#3B82F6', '#6366F1', '#8B5CF6', '#EC4899',
  '#3A1F14', '#5C2B29', '#1F3A34', '#1E3250', '#3B2854', '#4A3F1A',
];

export const FORMULA_SUGGESTIONS: { name: string; template: string; desc: string }[] = [
  { name: 'SUM', template: '=SUM(A1:A10)', desc: 'Sum of values' },
  { name: 'AVERAGE', template: '=AVERAGE(A1:A10)', desc: 'Mean value' },
  { name: 'COUNT', template: '=COUNT(A1:A10)', desc: 'Count numbers' },
  { name: 'MIN', template: '=MIN(A1:A10)', desc: 'Smallest number' },
  { name: 'MAX', template: '=MAX(A1:A10)', desc: 'Largest number' },
  { name: 'IF', template: '=IF(A1>0,"Yes","No")', desc: 'Conditional test' },
  { name: 'ROUND', template: '=ROUND(A1,2)', desc: 'Round decimals' },
  { name: 'ABS', template: '=ABS(A1)', desc: 'Absolute value' },
  { name: 'CONCAT', template: '=CONCAT(A1," ",B1)', desc: 'Join text' },
  { name: 'LEN', template: '=LEN(A1)', desc: 'Text length' },
  { name: 'UPPER', template: '=UPPER(A1)', desc: 'Uppercase text' },
  { name: 'LOWER', template: '=LOWER(A1)', desc: 'Lowercase text' },
  { name: 'TODAY', template: '=TODAY()', desc: 'Current date' },
];

export function colToLetter(col: number): string {
  let n = col;
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

export function letterToCol(letters: string): number {
  let res = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    res = res * 26 + (upper.charCodeAt(i) - 64);
  }
  return res - 1;
}

export function cellKey(r: number, c: number): string {
  return `${r}:${c}`;
}

export function parseKey(key: string): { r: number; c: number } {
  const idx = key.indexOf(':');
  return { r: Number(key.slice(0, idx)), c: Number(key.slice(idx + 1)) };
}

export function refFromRC(r: number, c: number): string {
  return `${colToLetter(c)}${r + 1}`;
}

export function parseCellRef(ref: string): { r: number; c: number } | null {
  const m = ref.trim().toUpperCase().match(/^\$?([A-Z]+)\$?(\d+)$/);
  if (!m) return null;
  const c = letterToCol(m[1]);
  const r = Number(m[2]) - 1;
  if (r < 0 || c < 0 || !Number.isFinite(r) || !Number.isFinite(c)) return null;
  return { r, c };
}

export function parseRange(
  rangeStr: string
): { r1: number; c1: number; r2: number; c2: number } | null {
  const cleaned = rangeStr.trim();
  if (!cleaned) return null;
  const parts = cleaned.split(':');
  if (parts.length === 1) {
    const p = parseCellRef(parts[0]);
    if (!p) return null;
    return { r1: p.r, c1: p.c, r2: p.r, c2: p.c };
  }
  const a = parseCellRef(parts[0]);
  const b = parseCellRef(parts[1]);
  if (!a || !b) return null;
  return {
    r1: Math.min(a.r, b.r),
    c1: Math.min(a.c, b.c),
    r2: Math.max(a.r, b.r),
    c2: Math.max(a.c, b.c),
  };
}

export function isCellInRange(
  r: number,
  c: number,
  range: { r1: number; c1: number; r2: number; c2: number }
): boolean {
  return r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2;
}

export function formatRange(r1: number, c1: number, r2: number, c2: number): string {
  const minR = Math.min(r1, r2);
  const maxR = Math.max(r1, r2);
  const minC = Math.min(c1, c2);
  const maxC = Math.max(c1, c2);
  if (minR === maxR && minC === maxC) return refFromRC(minR, minC);
  return `${refFromRC(minR, minC)}:${refFromRC(maxR, maxC)}`;
}

function evalArithmetic(expr: string): number | string {
  const cleaned = expr.replace(/[^0-9+\-*/.^()]/g, '');
  if (!cleaned) return '';
  const tokens = cleaned.match(/(\d+\.?\d*|\.\d+|[+\-*/.^()])/g);
  if (!tokens) return '';
  const out: number[] = [];
  const ops: string[] = [];
  const prec: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
  const apply = () => {
    const op = ops.pop();
    const b = out.pop() ?? 0;
    const a = out.pop() ?? 0;
    if (op === '+') out.push(a + b);
    else if (op === '-') out.push(a - b);
    else if (op === '*') out.push(a * b);
    else if (op === '/') out.push(b === 0 ? NaN : a / b);
    else if (op === '^') out.push(Math.pow(a, b));
  };
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!Number.isNaN(Number(tok))) {
      out.push(Number(tok));
    } else if (tok === '(') {
      ops.push(tok);
    } else if (tok === ')') {
      while (ops.length && ops[ops.length - 1] !== '(') apply();
      ops.pop();
    } else if (prec[tok]) {
      const prev = tokens[i - 1];
      if ((tok === '-' || tok === '+') && (i === 0 || prev === '(' || prec[prev])) {
        out.push(0);
      }
      while (ops.length && ops[ops.length - 1] !== '(' && prec[ops[ops.length - 1]] >= prec[tok]) {
        apply();
      }
      ops.push(tok);
    }
  }
  while (ops.length) apply();
  const res = out[0];
  if (typeof res !== 'number') return '#ERR';
  if (Number.isNaN(res)) return '#DIV/0!';
  if (!Number.isFinite(res)) return '#NUM!';
  return Number(res.toFixed(8));
}

function splitTopLevelArgs(argStr: string): string[] {
  const args: string[] = [];
  let cur = '';
  let depth = 0;
  let inQuotes = false;
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (ch === '"' && argStr[i - 1] !== '\\') {
      inQuotes = !inQuotes;
      cur += ch;
    } else if (!inQuotes && ch === '(') {
      depth++;
      cur += ch;
    } else if (!inQuotes && ch === ')') {
      depth--;
      cur += ch;
    } else if (!inQuotes && depth === 0 && ch === ',') {
      args.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim().length > 0 || args.length > 0) args.push(cur.trim());
  return args;
}

/**
 * Evaluates all populated cells in a SheetTabData in a memoized pass.
 * Only touches populated cells so even a 100x26 grid evaluates in <1ms.
 */
export function evaluateSheet(
  sheet: SheetTabData,
  namedRanges: SheetNamedRange[] = []
): Map<string, string | number> {
  const cache = new Map<string, string | number>();
  const visiting = new Set<string>();
  const nameMap = new Map<string, string>();
  for (const nr of namedRanges) {
    if (nr.sheetId === sheet.id) {
      nameMap.set(nr.name.toUpperCase(), nr.range);
    }
  }

  const expandNamed = (expr: string): string => {
    if (nameMap.size === 0) return expr;
    return expr.replace(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g, (tok) => {
      const hit = nameMap.get(tok.toUpperCase());
      return hit || tok;
    });
  };

  const evalCell = (r: number, c: number): string | number => {
    const k = cellKey(r, c);
    if (cache.has(k)) return cache.get(k)!;
    const raw = sheet.cells[k];
    if (raw === undefined || raw === null || raw === '') return '';
    if (typeof raw === 'number') {
      cache.set(k, raw);
      return raw;
    }
    const trimmed = String(raw).trim();
    if (!trimmed.startsWith('=')) {
      cache.set(k, raw);
      return raw;
    }
    if (visiting.has(k)) return '#CYCLE!';
    visiting.add(k);
    const val = evalFormula(trimmed.slice(1).trim(), r, c);
    visiting.delete(k);
    cache.set(k, val);
    return val;
  };

  const collectArgValues = (arg: string): (string | number)[] => {
    const exp = expandNamed(arg.trim());
    if (exp.startsWith('"') && exp.endsWith('"')) return [exp.slice(1, -1)];
    if (exp.includes(':')) {
      const rg = parseRange(exp);
      if (rg) {
        const vals: (string | number)[] = [];
        for (let rr = rg.r1; rr <= rg.r2; rr++) {
          for (let cc = rg.c1; cc <= rg.c2; cc++) {
            const v = evalCell(rr, cc);
            if (v !== '') vals.push(v);
          }
        }
        return vals;
      }
    }
    const ref = parseCellRef(exp);
    if (ref) {
      const v = evalCell(ref.r, ref.c);
      return v === '' ? [] : [v];
    }
    if (exp.includes('(') || /[+\-*/^]/.test(exp)) {
      return [evalFormula(exp, 0, 0)];
    }
    const n = Number(exp);
    return !Number.isNaN(n) && exp !== '' ? [n] : [exp];
  };

  const collectNumbers = (args: string[]): number[] => {
    const nums: number[] = [];
    for (const a of args) {
      for (const v of collectArgValues(a)) {
        const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
        if (v !== '' && !Number.isNaN(n) && Number.isFinite(n)) nums.push(n);
      }
    }
    return nums;
  };

  const evalFormula = (rawExpr: string, r: number, c: number): string | number => {
    const expr = expandNamed(rawExpr.trim());
    if (!expr) return '';
    if (expr.startsWith('"') && expr.endsWith('"')) return expr.slice(1, -1);

    // Match top-level function call e.g. SUM(...)
    const fnMatch = expr.match(/^([A-Z_]+)\(([\s\S]*)\)$/i);
    if (fnMatch) {
      // Confirm matching parens wrap whole expression
      let depth = 0;
      let wrapsWhole = true;
      const openIdx = expr.indexOf('(');
      for (let i = openIdx; i < expr.length; i++) {
        if (expr[i] === '(') depth++;
        else if (expr[i] === ')') depth--;
        if (depth === 0 && i < expr.length - 1) {
          wrapsWhole = false;
          break;
        }
      }
      if (wrapsWhole) {
        const fn = fnMatch[1].toUpperCase();
        const args = fnMatch[2].trim() === '' ? [] : splitTopLevelArgs(fnMatch[2]);
        if (fn === 'SUM') return Number(collectNumbers(args).reduce((a, b) => a + b, 0).toFixed(8));
        if (fn === 'AVERAGE' || fn === 'AVG') {
          const ns = collectNumbers(args);
          return ns.length ? Number((ns.reduce((a, b) => a + b, 0) / ns.length).toFixed(8)) : 0;
        }
        if (fn === 'MIN') {
          const ns = collectNumbers(args);
          return ns.length ? Math.min(...ns) : 0;
        }
        if (fn === 'MAX') {
          const ns = collectNumbers(args);
          return ns.length ? Math.max(...ns) : 0;
        }
        if (fn === 'COUNT') return collectNumbers(args).length;
        if (fn === 'COUNTA') return args.flatMap(collectArgValues).filter((v) => String(v) !== '').length;
        if (fn === 'ABS') {
          const ns = collectNumbers(args);
          return ns.length ? Math.abs(ns[0]) : 0;
        }
        if (fn === 'ROUND') {
          const v = Number(evalFormula(args[0] || '0', r, c));
          const d = Math.max(0, Math.min(8, Number(args[1] || '0')));
          return Number.isNaN(v) ? '#ERR' : Number(v.toFixed(d));
        }
        if (fn === 'SQRT') {
          const v = Number(evalFormula(args[0] || '0', r, c));
          return v < 0 || Number.isNaN(v) ? '#NUM!' : Number(Math.sqrt(v).toFixed(8));
        }
        if (fn === 'CONCAT' || fn === 'CONCATENATE') {
          return args.flatMap(collectArgValues).map(String).join('');
        }
        if (fn === 'LEN') {
          const v = evalFormula(args[0] || '""', r, c);
          return String(v).length;
        }
        if (fn === 'UPPER') return String(evalFormula(args[0] || '""', r, c)).toUpperCase();
        if (fn === 'LOWER') return String(evalFormula(args[0] || '""', r, c)).toLowerCase();
        if (fn === 'TODAY') return new Date().toISOString().slice(0, 10);
        if (fn === 'NOW') return new Date().toLocaleString();
        if (fn === 'IF' && args.length >= 2) {
          const cond = args[0];
          const cmp = cond.match(/^(.+?)(>=|<=|<>|!=|=|>|<)(.+)$/);
          let ok = false;
          if (cmp) {
            const lv = evalFormula(cmp[1].trim(), r, c);
            const rv = evalFormula(cmp[3].trim(), r, c);
            const ln = Number(lv);
            const rn = Number(rv);
            const op = cmp[2];
            if (!Number.isNaN(ln) && !Number.isNaN(rn) && String(lv) !== '' && String(rv) !== '') {
              if (op === '>') ok = ln > rn;
              else if (op === '<') ok = ln < rn;
              else if (op === '>=') ok = ln >= rn;
              else if (op === '<=') ok = ln <= rn;
              else if (op === '=') ok = ln === rn;
              else ok = ln !== rn;
            } else {
              ok = op === '=' ? String(lv) === String(rv) : String(lv) !== String(rv);
            }
          } else {
            const cv = evalFormula(cond, r, c);
            ok = Boolean(cv && cv !== '0' && String(cv).toLowerCase() !== 'false');
          }
          const branch = ok ? args[1] : args[2] ?? '';
          return evalFormula(branch, r, c);
        }
      }
    }

    // Inline nested function calls (e.g. B2 - SUM(B3:B5))
    let expanded = expr;
    let guard = 0;
    while (guard < 6 && /\b([A-Z_]+)\(([^()]+)\)/i.test(expanded)) {
      expanded = expanded.replace(/\b([A-Z_]+)\(([^()]+)\)/gi, (_m, fnName: string, inner: string) => {
        const res = evalFormula(`${fnName}(${inner})`, r, c);
        return typeof res === 'number' ? String(res) : '0';
      });
      guard++;
    }

    // Replace cell references with numeric values
    expanded = expanded.replace(/\$?[A-Z]{1,3}\$?\d+/gi, (refTok) => {
      const ref = parseCellRef(refTok);
      if (!ref) return '0';
      const v = evalCell(ref.r, ref.c);
      const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
      return v !== '' && !Number.isNaN(n) && Number.isFinite(n) ? String(n) : '0';
    });

    const out = evalArithmetic(expanded);
    return out === '' ? '#ERR' : out;
  };

  for (const k of Object.keys(sheet.cells)) {
    const { r, c } = parseKey(k);
    if (!cache.has(k)) {
      cache.set(k, evalCell(r, c));
    }
  }
  return cache;
}

export function formatCellValue(
  val: string | number | undefined,
  style?: SheetCellStyle,
  fallbackCurrency = '$'
): string {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'string') {
    if (val.startsWith('#')) return val;
    const maybeNum = Number(val);
    if (style?.numberFormat && style.numberFormat !== 'auto' && style.numberFormat !== 'text' && val.trim() !== '' && !Number.isNaN(maybeNum)) {
      return formatNumeric(maybeNum, style, fallbackCurrency);
    }
    return val;
  }
  return formatNumeric(val, style, fallbackCurrency);
}

function formatNumeric(
  n: number,
  style?: SheetCellStyle,
  fallbackCurrency = '$'
): string {
  const fmt = style?.numberFormat || 'auto';
  const dec = style?.decimals;
  const cur = style?.currency ?? fallbackCurrency;
  if (fmt === 'percent') {
    return `${(n * 100).toFixed(dec ?? 1)}%`;
  }
  if (fmt === 'currency') {
    return `${cur}${n.toLocaleString(undefined, {
      minimumFractionDigits: dec ?? 2,
      maximumFractionDigits: dec ?? 2,
    })}`;
  }
  if (fmt === 'accounting') {
    const abs = Math.abs(n).toLocaleString(undefined, {
      minimumFractionDigits: dec ?? 2,
      maximumFractionDigits: dec ?? 2,
    });
    return n < 0 ? `(${cur}${abs})` : `${cur}${abs}`;
  }
  if (fmt === 'number') {
    return n.toLocaleString(undefined, {
      minimumFractionDigits: dec ?? 2,
      maximumFractionDigits: dec ?? 2,
    });
  }
  if (dec !== undefined) {
    return n.toLocaleString(undefined, {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    });
  }
  return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

export function matchConditionalStyle(
  r: number,
  c: number,
  rawVal: string | number | undefined,
  evalVal: string | number | undefined,
  rules: SheetConditionalRule[]
): { fillColor?: string; textColor?: string } | null {
  if (!rules || rules.length === 0) return null;
  const strVal = evalVal === undefined || evalVal === null ? '' : String(evalVal);
  const numVal = typeof evalVal === 'number' ? evalVal : Number(strVal.replace(/,/g, ''));
  for (const rule of rules) {
    const rg = parseRange(rule.range);
    if (!rg || !isCellInRange(r, c, rg)) continue;
    const ruleNum = Number(rule.value);
    let hit = false;
    if (rule.op === 'not_empty') hit = strVal.trim() !== '' && rawVal !== undefined && rawVal !== '';
    else if (rule.op === 'contains') hit = strVal.toLowerCase().includes(rule.value.toLowerCase());
    else if (rule.op === 'eq') hit = strVal === rule.value || (!Number.isNaN(numVal) && !Number.isNaN(ruleNum) && numVal === ruleNum);
    else if (rule.op === 'neq') hit = strVal !== rule.value;
    else if (rule.op === 'gt') hit = !Number.isNaN(numVal) && !Number.isNaN(ruleNum) && numVal > ruleNum;
    else if (rule.op === 'lt') hit = !Number.isNaN(numVal) && !Number.isNaN(ruleNum) && numVal < ruleNum;
    if (hit) {
      return { fillColor: rule.fillColor, textColor: rule.textColor };
    }
  }
  return null;
}

export function matrixToSheetTab(
  id: string,
  name: string,
  matrix: (string | number | null)[][],
  options?: {
    freezeHeader?: boolean;
    currency?: string;
    colFormats?: Record<number, 'general' | 'currency' | 'percent' | 'bold'>;
    rowCount?: number;
    colCount?: number;
  }
): SheetTabData {
  const cells: Record<string, string | number> = {};
  const styles: Record<string, SheetCellStyle> = {};
  const maxDataCols = matrix.reduce((m, r) => Math.max(m, r.length), 0);
  const rowCount = Math.max(DEFAULT_ROW_COUNT, matrix.length + 20, options?.rowCount || 0);
  const colCount = Math.max(DEFAULT_COL_COUNT, maxDataCols + 6, options?.colCount || 0);

  for (let r = 0; r < matrix.length; r++) {
    const row = matrix[r] || [];
    for (let c = 0; c < row.length; c++) {
      const v = row[c];
      if (v !== null && v !== undefined && v !== '') {
        cells[cellKey(r, c)] = v;
      }
      const cf = options?.colFormats?.[c];
      if (r === 0 && options?.freezeHeader) {
        styles[cellKey(r, c)] = { bold: true };
      } else if (cf === 'currency') {
        styles[cellKey(r, c)] = { numberFormat: 'currency', currency: options?.currency ?? '$' };
      } else if (cf === 'percent') {
        styles[cellKey(r, c)] = { numberFormat: 'percent' };
      } else if (cf === 'bold') {
        styles[cellKey(r, c)] = { bold: true };
      }
    }
  }

  return {
    id,
    name,
    cells,
    styles,
    rowCount,
    colCount,
    frozenRows: options?.freezeHeader ? 1 : 0,
    frozenCols: 0,
    colWidths: {},
    rowHeights: {},
    merges: [],
    links: {},
    images: {},
    filterEnabled: false,
  };
}

export function sheetTabToMatrix(sheet: SheetTabData): (string | number | null)[][] {
  let maxR = -1;
  let maxC = -1;
  for (const k of Object.keys(sheet.cells)) {
    const { r, c } = parseKey(k);
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  if (maxR < 0 || maxC < 0) return [['', '', '', '']];
  const out: (string | number | null)[][] = [];
  for (let r = 0; r <= maxR; r++) {
    const row: (string | number | null)[] = [];
    for (let c = 0; c <= maxC; c++) {
      row.push(sheet.cells[cellKey(r, c)] ?? '');
    }
    out.push(row);
  }
  return out;
}

export function createEmptyWorkbook(
  id: string,
  title = 'Untitled spreadsheet',
  matrix?: (string | number | null)[][],
  options?: {
    freezeHeader?: boolean;
    currency?: string;
    colFormats?: Record<number, 'general' | 'currency' | 'percent' | 'bold'>;
    theme?: 'dark' | 'light';
  }
): SheetWorkbook {
  const sheetId = `sh_${Date.now()}`;
  const sheet: SheetTabData = matrix && matrix.length > 0
    ? matrixToSheetTab(sheetId, 'Sheet1', matrix, options)
    : {
        id: sheetId,
        name: 'Sheet1',
        cells: {},
        styles: {},
        rowCount: DEFAULT_ROW_COUNT,
        colCount: DEFAULT_COL_COUNT,
        frozenRows: 0,
        frozenCols: 0,
        colWidths: {},
        rowHeights: {},
        merges: [],
        links: {},
        images: {},
        filterEnabled: false,
      };
  return {
    id,
    title,
    sheets: [sheet],
    activeSheetId: sheetId,
    comments: [],
    namedRanges: [],
    validations: [],
    conditionalRules: [],
    starred: false,
    availableOffline: true,
    theme: options?.theme ?? 'dark',
    updatedAt: new Date().toISOString(),
    accessibility: {
      readFormattingProps: true,
      textFormatting: false,
      cellFormatting: true,
      numberFormatting: false,
      readFonts: false,
      readCollabChanges: false,
    },
  };
}

export function exportSheetToCsv(
  sheet: SheetTabData,
  namedRanges: SheetNamedRange[] = []
): string {
  const evalMap = evaluateSheet(sheet, namedRanges);
  let maxR = -1;
  let maxC = -1;
  for (const k of Object.keys(sheet.cells)) {
    const { r, c } = parseKey(k);
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  if (maxR < 0) return '';
  const lines: string[] = [];
  for (let r = 0; r <= maxR; r++) {
    const cols: string[] = [];
    for (let c = 0; c <= maxC; c++) {
      const k = cellKey(r, c);
      const val = String(evalMap.get(k) ?? sheet.cells[k] ?? '');
      cols.push(
        val.includes(',') || val.includes('"') || val.includes('\n')
          ? `"${val.replace(/"/g, '""')}"`
          : val
      );
    }
    lines.push(cols.join(','));
  }
  return lines.join('\n');
}

export function parseCsvText(csvText: string): (string | number)[][] {
  const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.length > 0);
  return lines.map((line) => {
    const cols: (string | number)[] = [];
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
        const trimmed = cur.trim();
        cols.push(trimmed !== '' && !trimmed.startsWith('=') && !Number.isNaN(Number(trimmed)) ? Number(trimmed) : cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    const trimmed = cur.trim();
    cols.push(trimmed !== '' && !trimmed.startsWith('=') && !Number.isNaN(Number(trimmed)) ? Number(trimmed) : cur);
    return cols;
  });
}

export function getSelectionStats(
  range: { r1: number; c1: number; r2: number; c2: number },
  evalMap: Map<string, string | number>
): { count: number; sum: number; avg: number; min: number; max: number } {
  const nums: number[] = [];
  for (let r = range.r1; r <= range.r2; r++) {
    for (let c = range.c1; c <= range.c2; c++) {
      const v = evalMap.get(cellKey(r, c));
      if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
      else if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) nums.push(Number(v));
    }
  }
  const sum = nums.reduce((a, b) => a + b, 0);
  return {
    count: nums.length,
    sum,
    avg: nums.length ? sum / nums.length : 0,
    min: nums.length ? Math.min(...nums) : 0,
    max: nums.length ? Math.max(...nums) : 0,
  };
}
