import React, { useMemo, useState } from 'react';
import {
  AccountingCurrency,
  LedgerAccount,
  LedgerTransaction,
} from '../types';
import { BudgetUsageSummary, formatMoney, ProfitAndLossSummary } from '../sageCountService';

interface MoneyAnalysisPanelProps {
  transactions: LedgerTransaction[];
  accounts: LedgerAccount[];
  pnl: ProfitAndLossSummary;
  budgetUsages: BudgetUsageSummary[];
  currency: AccountingCurrency;
  onQuickAdd: (dir: 'in' | 'out') => void;
  onOpenSheet: () => void;
}

type TrendWindow = 'months' | 'days';

interface BucketPoint {
  label: string;
  income: number;
  expense: number;
}

interface CatRow {
  category: string;
  amount: number;
  count: number;
  pct: number;
}

const CAT_COLORS = [
  '#0f766e',
  '#0284c7',
  '#d97706',
  '#e11d48',
  '#4f46e5',
  '#059669',
  '#64748b',
];

function shortAmount(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(val / 1_000)}k`;
  return String(Math.round(val));
}

export default function MoneyAnalysisPanel({
  transactions,
  pnl,
  budgetUsages,
  currency,
  onQuickAdd,
  onOpenSheet,
}: MoneyAnalysisPanelProps) {
  const [trendWindow, setTrendWindow] = useState<TrendWindow>('months');
  const [breakdownMode, setBreakdownMode] = useState<'out' | 'in'>('out');
  const [cutPct, setCutPct] = useState(15);

  // Filter strictly to active cleared money-in and money-out entries (no voids, no reversals, no transfers)
  const activeCashflows = useMemo(
    () =>
      transactions.filter(
        (t) =>
          t.status === 'cleared' &&
          !t.isReversal &&
          (t.type === 'in' || t.type === 'out')
      ),
    [transactions]
  );

  const metrics = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    const outMap = new Map<string, { amount: number; count: number }>();
    const inMap = new Map<string, { amount: number; count: number }>();
    let earliestMs = Infinity;

    for (const tx of activeCashflows) {
      const amt = Number(tx.amount) || 0;
      const ms = new Date(tx.createdAt).getTime();
      if (!Number.isNaN(ms) && ms < earliestMs) earliestMs = ms;
      const cat = (tx.category || 'Uncategorized').trim();

      if (tx.type === 'in') {
        if (tx.inflowClass !== 'capital_equity' && tx.inflowClass !== 'loan_liability') {
          totalIn += amt;
        }
        const cur = inMap.get(cat) || { amount: 0, count: 0 };
        inMap.set(cat, { amount: cur.amount + amt, count: cur.count + 1 });
      } else {
        totalOut += amt;
        const cur = outMap.get(cat) || { amount: 0, count: 0 };
        outMap.set(cat, { amount: cur.amount + amt, count: cur.count + 1 });
      }
    }

    const net = totalIn - totalOut;
    const savingsRate = totalIn > 0 ? Math.round((net / totalIn) * 100) : totalOut > 0 ? -100 : 0;

    const daysSpan = Number.isFinite(earliestMs)
      ? Math.max(1, Math.min(30, Math.ceil((Date.now() - earliestMs) / (1000 * 60 * 60 * 24))))
      : 30;
    const dailyAvgSpend = totalOut / daysSpan;
    const monthlyRunRateOut = dailyAvgSpend * 30;
    const runwayDays = dailyAvgSpend > 0 ? Math.round(Math.max(0, pnl.totalAvailableToSpend) / dailyAvgSpend) : null;

    const buildRows = (map: Map<string, { amount: number; count: number }>, denom: number): CatRow[] =>
      Array.from(map.entries())
        .map(([category, v]) => ({
          category,
          amount: v.amount,
          count: v.count,
          pct: denom > 0 ? Math.round((v.amount / denom) * 100) : 0,
        }))
        .sort((a, b) => b.amount - a.amount);

    const outDenom = totalOut;
    const inDenom = Array.from(inMap.values()).reduce((s, v) => s + v.amount, 0);
    const expenseCats = buildRows(outMap, outDenom);
    const incomeCats = buildRows(inMap, inDenom);
    const topExpense = expenseCats[0] || null;
    const overBudgets = budgetUsages.filter((b) => b.alertState === 'over').length;
    const warnBudgets = budgetUsages.filter((b) => b.alertState === 'warning').length;

    // Health score (0 - 100)
    let score = 55;
    if (totalIn > 0) {
      if (savingsRate >= 30) score += 28;
      else if (savingsRate >= 15) score += 18;
      else if (savingsRate >= 5) score += 8;
      else if (savingsRate < 0) score -= 22;
    } else if (totalOut > 0) {
      score -= 20;
    }
    if (topExpense && topExpense.pct > 55) score -= 8;
    if (overBudgets > 0) score -= Math.min(18, overBudgets * 9);
    if (warnBudgets > 0) score -= Math.min(8, warnBudgets * 4);
    if (runwayDays !== null) {
      if (runwayDays >= 90) score += 14;
      else if (runwayDays >= 30) score += 6;
      else if (runwayDays < 14) score -= 10;
    }
    score = Math.max(0, Math.min(100, Math.round(score)));

    const insights: string[] = [];
    if (activeCashflows.length === 0) {
      insights.push('Add your first income or expense entry to unlock live spending trends and savings advice.');
    } else {
      if (net > 0) {
        insights.push(
          `You kept ${formatMoney(net, currency)} (${Math.max(0, savingsRate)}% of income). Strong positive cash flow.`
        );
      } else if (net < 0) {
        insights.push(
          `Expenses exceed income by ${formatMoney(Math.abs(net), currency)}. Consider trimming your top category below.`
        );
      }
      if (topExpense) {
        insights.push(
          `${topExpense.category} is your biggest expense at ${formatMoney(topExpense.amount, currency)} (${topExpense.pct}% of spending).`
        );
      }
      if (runwayDays !== null) {
        if (runwayDays >= 60) {
          insights.push(`At your current pace, available cash covers about ${Math.round(runwayDays / 30)} months of expenses.`);
        } else {
          insights.push(`At your current spending pace, available cash covers roughly ${runwayDays} days.`);
        }
      }
      if (overBudgets > 0) {
        insights.push(`${overBudgets} budget line${overBudgets > 1 ? 's are' : ' is'} over limit — review Budgets to tighten spending.`);
      }
    }

    return {
      totalIn,
      totalOut,
      net,
      savingsRate,
      dailyAvgSpend,
      monthlyRunRateOut,
      runwayDays,
      expenseCats,
      incomeCats,
      topExpense,
      score,
      insights,
    };
  }, [activeCashflows, budgetUsages, currency, pnl.totalAvailableToSpend]);

  // Build grouped chart series
  const trendData = useMemo<BucketPoint[]>(() => {
    const now = new Date();
    const buckets: { key: string; label: string; income: number; expense: number }[] = [];

    if (trendWindow === 'months') {
      for (let i = 5; i >= 0; i -= 1) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const label = d.toLocaleDateString(undefined, { month: 'short' });
        buckets.push({ key, label, income: 0, expense: 0 });
      }
      for (const tx of activeCashflows) {
        const key = tx.createdAt.slice(0, 7);
        const b = buckets.find((x) => x.key === key);
        if (!b) continue;
        if (tx.type === 'in') {
          if (tx.inflowClass !== 'capital_equity' && tx.inflowClass !== 'loan_liability') {
            b.income += tx.amount;
          }
        } else {
          b.expense += tx.amount;
        }
      }
    } else {
      for (let i = 6; i >= 0; i -= 1) {
        const d = new Date(now);
        d.setDate(now.getDate() - i);
        const key = d.toISOString().slice(0, 10);
        const label = d.toLocaleDateString(undefined, { weekday: 'short' });
        buckets.push({ key, label, income: 0, expense: 0 });
      }
      for (const tx of activeCashflows) {
        const key = tx.createdAt.slice(0, 10);
        const b = buckets.find((x) => x.key === key);
        if (!b) continue;
        if (tx.type === 'in') {
          if (tx.inflowClass !== 'capital_equity' && tx.inflowClass !== 'loan_liability') {
            b.income += tx.amount;
          }
        } else {
          b.expense += tx.amount;
        }
      }
    }

    return buckets.map(({ label, income, expense }) => ({ label, income, expense }));
  }, [activeCashflows, trendWindow]);

  const maxChartVal = useMemo(() => {
    const m = trendData.reduce((acc, p) => Math.max(acc, p.income, p.expense), 0);
    return m > 0 ? m * 1.15 : 100;
  }, [trendData]);

  const activeRows = breakdownMode === 'out' ? metrics.expenseCats : metrics.incomeCats;
  const simBase = metrics.topExpense ? metrics.topExpense.amount : metrics.monthlyRunRateOut;
  const simTargetName = metrics.topExpense ? metrics.topExpense.category : 'All Expenses';
  const simMonthlySave = (simBase * cutPct) / 100;
  const simYearlySave = simMonthlySave * 12;

  const scoreTone =
    metrics.score >= 75
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : metrics.score >= 50
      ? 'text-amber-700 bg-amber-50 border-amber-200'
      : 'text-rose-700 bg-rose-50 border-rose-200';

  const scoreBar =
    metrics.score >= 75 ? 'bg-emerald-600' : metrics.score >= 50 ? 'bg-amber-500' : 'bg-rose-600';

  const scoreLabel =
    metrics.score >= 75 ? 'Strong' : metrics.score >= 50 ? 'Steady' : 'Needs Attention';

  return (
    <div className="space-y-4">
      {/* Quick Entry CTA Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-900">Quick Money Log</div>
          <div className="text-[11px] text-slate-500">Tap to record income or spending — analysis updates instantly</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onQuickAdd('in')}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
          >
            + Money In
          </button>
          <button
            type="button"
            onClick={() => onQuickAdd('out')}
            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
          >
            − Expense
          </button>
          <button
            type="button"
            onClick={onOpenSheet}
            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
          >
            Sheet
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Total Income</div>
          <div className="text-sm sm:text-base font-bold text-emerald-700 font-mono tabular-nums mt-0.5">
            {formatMoney(metrics.totalIn, currency)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Cleared revenue &amp; earnings</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Total Expenses</div>
          <div className="text-sm sm:text-base font-bold text-rose-700 font-mono tabular-nums mt-0.5">
            {formatMoney(metrics.totalOut, currency)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Cleared spending</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Net Savings / Profit</div>
          <div
            className={`text-sm sm:text-base font-bold font-mono tabular-nums mt-0.5 ${
              metrics.net >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {formatMoney(metrics.net, currency)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Income minus expenses</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Savings Rate</div>
          <div
            className={`text-sm sm:text-base font-bold font-mono tabular-nums mt-0.5 ${
              metrics.savingsRate >= 20
                ? 'text-emerald-700'
                : metrics.savingsRate >= 0
                ? 'text-amber-700'
                : 'text-rose-700'
            }`}
          >
            {metrics.totalIn > 0 || metrics.totalOut > 0 ? `${metrics.savingsRate}%` : '—'}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Share of income kept</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Daily Avg Spend</div>
          <div className="text-sm sm:text-base font-bold text-slate-900 font-mono tabular-nums mt-0.5">
            {formatMoney(Math.round(metrics.dailyAvgSpend), currency)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Average spend per day</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Top Expense</div>
          <div className="text-sm font-bold text-slate-900 truncate mt-0.5">
            {metrics.topExpense ? metrics.topExpense.category : 'None yet'}
          </div>
          <div className="text-[10px] text-slate-400 font-mono tabular-nums mt-0.5">
            {metrics.topExpense
              ? `${formatMoney(metrics.topExpense.amount, currency)} (${metrics.topExpense.pct}%)`
              : 'Add an expense to track'}
          </div>
        </div>
      </div>

      {/* Income vs Expenses SVG Chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-slate-900">Income vs. Expenses Trend</div>
            <div className="flex items-center gap-3 text-[10px] text-slate-500 mt-0.5">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 inline-block" /> Income
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Expenses
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]">
            <button
              type="button"
              onClick={() => setTrendWindow('months')}
              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                trendWindow === 'months' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              6 Months
            </button>
            <button
              type="button"
              onClick={() => setTrendWindow('days')}
              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                trendWindow === 'days' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              7 Days
            </button>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <svg
            viewBox="0 0 560 190"
            className="w-full h-44 sm:h-48"
            role="img"
            aria-label="Income versus expenses bar chart"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = 152 - frac * 124;
              const tick = maxChartVal * frac;
              return (
                <g key={frac}>
                  <line
                    x1="44"
                    x2="548"
                    y1={y}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeDasharray={frac === 0 ? undefined : '3 3'}
                    strokeWidth="1"
                  />
                  <text
                    x="38"
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9"
                    fill="#64748b"
                    className="font-mono"
                  >
                    {shortAmount(tick)}
                  </text>
                </g>
              );
            })}

            {trendData.map((pt, i) => {
              const groupW = (548 - 48) / trendData.length;
              const cx = 48 + i * groupW + groupW / 2;
              const barW = Math.min(20, groupW * 0.28);
              const inH = Math.max(pt.income > 0 ? 3 : 0, (pt.income / maxChartVal) * 124);
              const outH = Math.max(pt.expense > 0 ? 3 : 0, (pt.expense / maxChartVal) * 124);
              return (
                <g key={pt.label}>
                  <rect
                    x={cx - barW - 2}
                    y={152 - inH}
                    width={barW}
                    height={inH}
                    rx="4"
                    fill="#059669"
                  >
                    <title>{`${pt.label} Income: ${formatMoney(pt.income, currency)}`}</title>
                  </rect>
                  <rect
                    x={cx + 2}
                    y={152 - outH}
                    width={barW}
                    height={outH}
                    rx="4"
                    fill="#f43f5e"
                  >
                    <title>{`${pt.label} Expenses: ${formatMoney(pt.expense, currency)}`}</title>
                  </rect>
                  <text
                    x={cx}
                    y="172"
                    textAnchor="middle"
                    fontSize="10"
                    fill="#475569"
                    fontWeight="600"
                  >
                    {pt.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Category Breakdown + Financial Health Side-by-Side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Ranked Category Breakdown */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-900">Category Breakdown</div>
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]">
              <button
                type="button"
                onClick={() => setBreakdownMode('out')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  breakdownMode === 'out' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Spending
              </button>
              <button
                type="button"
                onClick={() => setBreakdownMode('in')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  breakdownMode === 'in' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Income
              </button>
            </div>
          </div>

          {activeRows.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No {breakdownMode === 'out' ? 'expense' : 'income'} entries yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {activeRows.slice(0, 7).map((row, idx) => (
                <div key={row.category} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 truncate">
                      {row.category}{' '}
                      <span className="text-[10px] font-normal text-slate-400">
                        ({row.count})
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 shrink-0">
                      {formatMoney(row.amount, currency)}{' '}
                      <span className="text-slate-400 text-[10px]">{row.pct}%</span>
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.max(4, Math.min(100, row.pct))}%`,
                        backgroundColor: CAT_COLORS[idx % CAT_COLORS.length],
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Health Score + Insights */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900">Financial Health Score</div>
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${scoreTone}`}>
                {metrics.score}/100 · {scoreLabel}
              </span>
            </div>

            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${scoreBar}`}
                style={{ width: `${metrics.score}%` }}
              />
            </div>

            <ul className="space-y-2 text-xs text-slate-700 leading-relaxed pt-1">
              {metrics.insights.map((line, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-400 mt-1.5 shrink-0" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>Available Balance</span>
            <span className="font-mono font-bold text-slate-900">
              {formatMoney(pnl.totalAvailableToSpend, currency)}
            </span>
          </div>
        </div>
      </div>

      {/* Interactive "What-If" Savings Simulator */}
      <div className="bg-slate-900 text-white rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold">What-If Savings Simulator</div>
            <div className="text-[11px] text-slate-300">
              Trim <strong className="text-white">{simTargetName}</strong> to see how much extra cash you keep
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 font-mono text-xs font-bold">
            −{cutPct}%
          </span>
        </div>

        <input
          type="range"
          min="0"
          max="50"
          step="5"
          value={cutPct}
          onChange={(e) => setCutPct(Number(e.target.value))}
          aria-label="Percentage to reduce top expense"
          className="w-full accent-emerald-400 cursor-pointer"
        />

        <div className="grid grid-cols-2 gap-3 pt-1">
          <div className="bg-white/10 rounded-lg px-3 py-2">
            <div className="text-[10px] text-slate-300">Extra Saved / Period</div>
            <div className="text-sm font-bold font-mono tabular-nums text-emerald-300 mt-0.5">
              {formatMoney(Math.round(simMonthlySave), currency)}
            </div>
          </div>
          <div className="bg-white/10 rounded-lg px-3 py-2">
            <div className="text-[10px] text-slate-300">Projected / Year (×12)</div>
            <div className="text-sm font-bold font-mono tabular-nums text-white mt-0.5">
              {formatMoney(Math.round(simYearlySave), currency)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
