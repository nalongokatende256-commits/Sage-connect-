import React, { useEffect, useMemo, useRef, useState } from 'react';
import Chart from 'chart.js/auto';
import {
  ActiveModalType,
  CompanyInfo,
  ExpenseEntry,
  MemberProfile,
} from '../types';
import { playUiChime } from '../storage';
import ConfirmDeleteModal from './ConfirmDeleteModal';

type FinanceView = 'dashboard' | 'wallet' | 'cash_in' | 'cash_out';
type CurrencyCode = 'USD' | 'UGX';

interface EntryMeta {
  channel?: string;
  client?: string;
  time?: string;
  currency?: CurrencyCode;
  note?: string;
}

interface ClientRecord {
  id: string;
  name: string;
  contact?: string;
  createdAt: string;
}

interface FinanceCapitalHubProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  expenses: ExpenseEntry[];
  localPhotoUrl?: string | null;
  soundEnabled: boolean;
  onBack: () => void;
  onOpenModal: (modal: ActiveModalType) => void;
  onAddEntry: (entry: ExpenseEntry) => void;
  onDeleteEntry: (id: string) => void;
  onUpdateEntry?: (entry: ExpenseEntry) => void;
  unreadNotifCount?: number;
}

const CASH_IN_CHANNELS = [
  { id: 'Bank Transfer', label: 'Bank Transfer', icon: 'fa-building-columns', color: 'text-sky-600 bg-sky-50' },
  { id: 'Mobile Money', label: 'Mobile Money', icon: 'fa-mobile-screen-button', color: 'text-emerald-600 bg-emerald-50' },
  { id: 'Crypto / Binance', label: 'Crypto / Binance', icon: 'fa-coins', color: 'text-amber-600 bg-amber-50' },
  { id: 'Invoice Paid', label: 'Invoice Paid', icon: 'fa-file-invoice-dollar', color: 'text-indigo-600 bg-indigo-50' },
] as const;

const CASH_OUT_CHANNELS = [
  { id: 'Bank Withdrawal', label: 'Bank Withdrawal', sub: 'Swift / ACH', icon: 'fa-building-columns', color: 'text-sky-600 bg-sky-50' },
  { id: 'Crypto Pay', label: 'Crypto Pay', sub: 'Binance / USDT', icon: 'fa-coins', color: 'text-amber-600 bg-amber-50' },
  { id: 'Mobile Money', label: 'Mobile Money', sub: 'MTN / Airtel', icon: 'fa-mobile-screen-button', color: 'text-emerald-600 bg-emerald-50' },
  { id: 'Supplier / Labor Payout', label: 'Supplier / Labor', sub: 'Direct Payout', icon: 'fa-users', color: 'text-teal-700 bg-teal-50' },
] as const;

const EXPENSE_TAGS = ['Labor', 'Operations', 'Materials', 'Comrades Payout', 'Electricity', 'Other'] as const;
const PIE_COLORS = ['#2f6c7c', '#69a2c9', '#99c4a1', '#e4b357', '#d97c6e', '#94a3b8'];

export default function FinanceCapitalHub({
  company,
  currentMember,
  expenses,
  localPhotoUrl,
  soundEnabled,
  onBack,
  onOpenModal,
  onAddEntry,
  onDeleteEntry,
  unreadNotifCount = 0,
}: FinanceCapitalHubProps) {
  const storageMetaKey = `sage_fin_meta_${company.id}_${currentMember.id}`;
  const storageClientsKey = `sage_fin_clients_${company.id}_${currentMember.id}`;
  const storageSettingsKey = `sage_fin_settings_${company.id}_${currentMember.id}`;

  const [view, setView] = useState<FinanceView>('dashboard');
  const [confirmDelete, setConfirmDelete] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);
  const [currency, setCurrency] = useState<CurrencyCode>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageSettingsKey) || '{}');
      return saved.currency === 'UGX' ? 'UGX' : 'USD';
    } catch {
      return 'USD';
    }
  });
  const [ugxRate, setUgxRate] = useState<number>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageSettingsKey) || '{}');
      return Number(saved.ugxRate) > 0 ? Number(saved.ugxRate) : 3700;
    } catch {
      return 3700;
    }
  });

  const [metaMap, setMetaMap] = useState<Record<string, EntryMeta>>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageMetaKey) || '{}');
    } catch {
      return {};
    }
  });

  const [clients, setClients] = useState<ClientRecord[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageClientsKey) || '[]');
    } catch {
      return [];
    }
  });

  // Search / filters
  const [cashInSearch, setCashInSearch] = useState('');
  const [cashInFilter, setCashInFilter] = useState<string>('All');
  const [showAllCashIn, setShowAllCashIn] = useState(false);
  const [walletSearchOpen, setWalletSearchOpen] = useState(false);
  const [walletSearch, setWalletSearch] = useState('');

  // Quick Entry modal (for + New, Cash In channels, New Job)
  const [entryModal, setEntryModal] = useState<{
    open: boolean;
    kind: 'income' | 'expense';
    channel?: string;
  }>({ open: false, kind: 'income' });
  const [entryLabel, setEntryLabel] = useState('');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryCategory, setEntryCategory] = useState('Bank Transfer');
  const [entryClient, setEntryClient] = useState('');
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Cash Out form
  const [outAmount, setOutAmount] = useState('');
  const [outTitle, setOutTitle] = useState('');
  const [outChannel, setOutChannel] = useState<string>('Bank Withdrawal');
  const [outTag, setOutTag] = useState<string>('Labor');

  // Clients & Top Clients sheets
  const [clientsOpen, setClientsOpen] = useState(false);
  const [topClientsOpen, setTopClientsOpen] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [newClientContact, setNewClientContact] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const pieCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lineCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pieChartRef = useRef<Chart | null>(null);
  const lineChartRef = useRef<Chart | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((p) => (p === msg ? null : p)), 2200);
  };

  useEffect(() => {
    try {
      localStorage.setItem(storageMetaKey, JSON.stringify(metaMap));
    } catch {
      // Ignore quota
    }
  }, [storageMetaKey, metaMap]);

  useEffect(() => {
    try {
      localStorage.setItem(storageClientsKey, JSON.stringify(clients));
    } catch {
      // Ignore quota
    }
  }, [storageClientsKey, clients]);

  useEffect(() => {
    try {
      localStorage.setItem(storageSettingsKey, JSON.stringify({ currency, ugxRate }));
    } catch {
      // Ignore quota
    }
  }, [storageSettingsKey, currency, ugxRate]);

  // All entries stored in USD base (or user-entered currency converted cleanly for display)
  const formatMoney = (usdOrRaw: number) => {
    const val = currency === 'UGX' ? Math.round(usdOrRaw * ugxRate) : usdOrRaw;
    if (currency === 'UGX') {
      return `UGX ${val.toLocaleString()}`;
    }
    return `$${val.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  };

  const toStoredAmount = (inputNum: number) => {
    if (!Number.isFinite(inputNum) || inputNum <= 0) return 0;
    return currency === 'UGX' ? Number((inputNum / ugxRate).toFixed(2)) : Number(inputNum.toFixed(2));
  };

  const cashInEntries = useMemo(
    () =>
      expenses
        .filter((e) => e.kind === 'income')
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [expenses]
  );

  const cashOutEntries = useMemo(
    () =>
      expenses
        .filter((e) => e.kind === 'expense')
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [expenses]
  );

  const totalCashIn = useMemo(
    () => cashInEntries.reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
    [cashInEntries]
  );

  const totalCashOut = useMemo(
    () => cashOutEntries.reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
    [cashOutEntries]
  );

  const balance = totalCashIn - totalCashOut;

  // Expense breakdown for Pie Chart
  const pieData = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of cashOutEntries) {
      const key = e.category || 'Other';
      map.set(key, (map.get(key) || 0) + (Number(e.amount) || 0));
    }
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [cashOutEntries]);

  // Monthly cumulative balance progress line chart
  const progressData = useMemo(() => {
    if (expenses.length === 0) return [];
    const sorted = [...expenses].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    let running = 0;
    const byMonth = new Map<string, number>();
    for (const e of sorted) {
      running += e.kind === 'income' ? Number(e.amount) || 0 : -(Number(e.amount) || 0);
      const monthKey = (e.date || new Date().toISOString().slice(0, 7)).slice(0, 7);
      byMonth.set(monthKey, running);
    }
    return Array.from(byMonth.entries()).map(([month, bal]) => {
      const [y, m] = month.split('-');
      const d = new Date(Number(y), Number(m) - 1, 1);
      const label = Number.isNaN(d.getTime())
        ? month
        : d.toLocaleDateString([], { month: 'short' });
      return { label, value: currency === 'UGX' ? Math.round(bal * ugxRate) : Number(bal.toFixed(2)) };
    });
  }, [expenses, currency, ugxRate]);

  // Render real Chart.js Pie Chart
  useEffect(() => {
    if (view !== 'dashboard') return;
    if (pieChartRef.current) {
      pieChartRef.current.destroy();
      pieChartRef.current = null;
    }
    if (!pieCanvasRef.current || pieData.length === 0) return;

    pieChartRef.current = new Chart(pieCanvasRef.current, {
      type: 'pie',
      data: {
        labels: pieData.map((d) => d.label),
        datasets: [
          {
            data: pieData.map((d) => d.value),
            backgroundColor: pieData.map((_, i) => PIE_COLORS[i % PIE_COLORS.length]),
            borderColor: '#ffffff',
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
        },
      },
    });

    return () => {
      pieChartRef.current?.destroy();
      pieChartRef.current = null;
    };
  }, [view, pieData]);

  // Render real Chart.js Progress Line Chart
  useEffect(() => {
    if (view !== 'dashboard') return;
    if (lineChartRef.current) {
      lineChartRef.current.destroy();
      lineChartRef.current = null;
    }
    if (!lineCanvasRef.current || progressData.length === 0) return;

    lineChartRef.current = new Chart(lineCanvasRef.current, {
      type: 'line',
      data: {
        labels: progressData.map((p) => p.label),
        datasets: [
          {
            label: 'Balance',
            data: progressData.map((p) => p.value),
            borderColor: '#2f6f7f',
            backgroundColor: 'rgba(47, 111, 127, 0.14)',
            fill: true,
            tension: 0.38,
            pointRadius: 4,
            pointBackgroundColor: '#ffffff',
            pointBorderColor: '#2f6f7f',
            pointBorderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 10 }, color: '#64748b' } },
          y: { grid: { color: '#e2e8f0' }, ticks: { font: { size: 10 }, color: '#64748b', maxTicksLimit: 4 } },
        },
      },
    });

    return () => {
      lineChartRef.current?.destroy();
      lineChartRef.current = null;
    };
  }, [view, progressData]);

  const firstName = (currentMember.fullName || 'Leader').split(/\s+/)[0];

  const openEntrySheet = (kind: 'income' | 'expense', channel?: string) => {
    setEntryModal({ open: true, kind, channel });
    setEntryCategory(channel || (kind === 'income' ? 'Bank Transfer' : 'Labor'));
    setEntryLabel('');
    setEntryAmount('');
    setEntryClient('');
    setEntryDate(new Date().toISOString().slice(0, 10));
  };

  const handleSaveEntryModal = (e: React.FormEvent) => {
    e.preventDefault();
    const rawNum = Number(entryAmount.replace(/,/g, ''));
    const storedAmt = toStoredAmount(rawNum);
    if (!storedAmt || !entryLabel.trim()) return;
    const id = `fin-${Date.now()}`;
    const timeStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    onAddEntry({
      id,
      label: entryLabel.trim(),
      amount: storedAmt,
      kind: entryModal.kind,
      category: entryCategory || 'Other',
      date: entryDate || new Date().toISOString().slice(0, 10),
    });
    setMetaMap((prev) => ({
      ...prev,
      [id]: {
        channel: entryCategory,
        client: entryClient.trim() || undefined,
        time: timeStr,
        currency,
      },
    }));
    playUiChime(soundEnabled, 780);
    setEntryModal({ open: false, kind: 'income' });
    showToast(entryModal.kind === 'income' ? 'Cash In recorded' : 'Cash Out recorded');
  };

  const handleConfirmCashOut = (e: React.FormEvent) => {
    e.preventDefault();
    const rawNum = Number(outAmount.replace(/,/g, ''));
    const storedAmt = toStoredAmount(rawNum);
    if (!storedAmt) {
      showToast('Enter a valid amount');
      return;
    }
    const id = `fin-${Date.now()}`;
    const label = outTitle.trim() || `${outTag} (${outChannel})`;
    onAddEntry({
      id,
      label,
      amount: storedAmt,
      kind: 'expense',
      category: outTag,
      date: new Date().toISOString().slice(0, 10),
    });
    setMetaMap((prev) => ({
      ...prev,
      [id]: {
        channel: outChannel,
        time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
        currency,
      },
    }));
    setOutAmount('');
    setOutTitle('');
    playUiChime(soundEnabled, 660);
    showToast('Cash Out confirmed');
  };

  const filteredCashIn = useMemo(() => {
    const q = cashInSearch.trim().toLowerCase();
    return cashInEntries.filter((e) => {
      if (cashInFilter !== 'All' && e.category !== cashInFilter) return false;
      if (!q) return true;
      const meta = metaMap[e.id];
      return (
        e.label.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        (meta?.client || '').toLowerCase().includes(q) ||
        e.date.includes(q)
      );
    });
  }, [cashInEntries, cashInFilter, cashInSearch, metaMap]);

  const displayedCashIn = showAllCashIn ? filteredCashIn : filteredCashIn.slice(0, 4);

  const ledgerRows = useMemo(() => {
    const q = walletSearch.trim().toLowerCase();
    return [...expenses]
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
      .filter((e) => {
        if (!q) return true;
        return e.label.toLowerCase().includes(q) || e.category.toLowerCase().includes(q) || e.date.includes(q);
      });
  }, [expenses, walletSearch]);

  const topClientsList = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of cashInEntries) {
      const clientName = metaMap[e.id]?.client || e.label;
      map.set(clientName, (map.get(clientName) || 0) + (Number(e.amount) || 0));
    }
    return Array.from(map.entries())
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total);
  }, [cashInEntries, metaMap]);

  const handleAddClient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientName.trim()) return;
    setClients((prev) => [
      {
        id: `cl-${Date.now()}`,
        name: newClientName.trim(),
        contact: newClientContact.trim() || undefined,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setNewClientName('');
    setNewClientContact('');
    showToast('Client added');
  };

  return (
    <div className="relative flex flex-col h-full w-full bg-[#f4f7f8] overflow-hidden text-slate-900">
      {/* Inline toast */}
      {toast && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-[90] bg-slate-900/92 text-white text-xs font-bold px-4 py-2 rounded-full shadow-xl pointer-events-none">
          {toast}
        </div>
      )}

      {/* Main Scrollable Screen Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-4 space-y-3.5">
        {/* 01 · DASHBOARD */}
        {view === 'dashboard' && (
          <>
            <header className="flex items-start justify-between gap-2 pt-0.5">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="Back to Home"
                  className="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-700 shrink-0 cursor-pointer active:scale-95 transition-transform"
                >
                  <i className="fa-solid fa-arrow-left text-sm" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-amber-600">
                    <span>Finance</span>
                    <span className="w-4 h-4 rounded-full bg-amber-400 text-amber-950 flex items-center justify-center text-[9px] font-black shrink-0">
                      $
                    </span>
                  </div>
                  <h2 className="text-[18px] sm:text-[20px] font-extrabold text-slate-900 leading-tight truncate">
                    Welcome back, {firstName}
                  </h2>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenModal('settings')}
                  aria-label="Settings"
                  className="w-9 h-9 rounded-full bg-white border border-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                >
                  <i className="fa-solid fa-gear text-sm" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenModal('notifications')}
                  aria-label="Notifications"
                  className="relative w-9 h-9 rounded-full bg-white border border-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                >
                  <i className="fa-regular fa-bell text-sm" />
                  {unreadNotifCount > 0 && (
                    <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500" />
                  )}
                </button>
              </div>
            </header>

            {/* 4 Quick Action Circles matching reference */}
            <div className="grid grid-cols-4 gap-2 pt-1">
              {([
                { label: 'New', icon: 'fa-plus', primary: true, action: () => openEntrySheet('income') },
                { label: 'Wallet', icon: 'fa-wallet', primary: false, action: () => setView('wallet') },
                { label: 'Clients', icon: 'fa-user-group', primary: false, action: () => setClientsOpen(true) },
                { label: 'Comrades', icon: 'fa-users', primary: false, action: () => onOpenModal('comrades') },
              ] as const).map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={item.action}
                  className="flex flex-col items-center gap-1.5 cursor-pointer group active:scale-95 transition-transform"
                >
                  <span
                    className={`w-12 h-12 rounded-full flex items-center justify-center text-lg shadow-sm ${
                      item.primary
                        ? 'bg-[#2f6f7f] text-white'
                        : 'bg-[#e3eef0] text-[#2f6f7f] group-hover:bg-[#d4e5e8]'
                    }`}
                  >
                    <i className={`fa-solid ${item.icon}`} />
                  </span>
                  <span className="text-[11.5px] font-bold text-slate-800">{item.label}</span>
                </button>
              ))}
            </div>

            {/* Balance Mini Pill */}
            <button
              type="button"
              onClick={() => setView('wallet')}
              className="w-full bg-white rounded-2xl border border-slate-200/80 px-4 py-3 shadow-xs flex items-center justify-between text-left cursor-pointer hover:border-[#2f6f7f]/40"
            >
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Net Balance ({currency})
                </div>
                <div className="text-xl font-extrabold text-[#b48a37] tabular-nums">
                  {formatMoney(balance)}
                </div>
              </div>
              <span className="text-xs font-bold text-[#2f6f7f] flex items-center gap-1">
                <span>Wallet</span>
                <i className="fa-solid fa-chevron-right text-[10px]" />
              </span>
            </button>

            {/* Expense Breakdown Pie Chart Card */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-extrabold text-slate-900">Expense Breakdown</h3>
                <button
                  type="button"
                  onClick={() => setView('cash_out')}
                  className="text-[11px] font-bold text-[#2f6f7f] cursor-pointer"
                >
                  + Log Expense
                </button>
              </div>
              {pieData.length === 0 ? (
                <div className="py-7 text-center space-y-2">
                  <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto text-lg">
                    <i className="fa-solid fa-chart-pie" />
                  </div>
                  <p className="text-xs text-slate-500">
                    No expenses logged yet. Add a Cash Out entry to see your real category breakdown.
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-4">
                  <div className="w-36 h-36 shrink-0 relative">
                    <canvas ref={pieCanvasRef} />
                  </div>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    {pieData.slice(0, 5).map((item, i) => {
                      const pct = totalCashOut > 0 ? Math.round((item.value / totalCashOut) * 100) : 0;
                      return (
                        <div key={item.label} className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: PIE_COLORS[i % PIE_COLORS.length] }}
                            />
                            <span className="font-semibold text-slate-700 truncate">{item.label}</span>
                          </div>
                          <span className="font-extrabold text-slate-900 tabular-nums shrink-0">{pct}%</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Progress Line Chart Card */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-extrabold text-slate-900">Progress</h3>
                <span className="text-[11px] font-semibold text-slate-500">
                  {expenses.length} {expenses.length === 1 ? 'record' : 'records'}
                </span>
              </div>
              {progressData.length === 0 ? (
                <div className="py-7 text-center space-y-2">
                  <p className="text-xs text-slate-500">
                    Your live cashflow curve appears here as soon as you record Cash In or Cash Out.
                  </p>
                  <button
                    type="button"
                    onClick={() => openEntrySheet('income')}
                    className="px-4 py-1.5 rounded-full bg-[#2f6f7f] text-white text-xs font-bold cursor-pointer"
                  >
                    + Add First Record
                  </button>
                </div>
              ) : (
                <div className="h-36 w-full relative">
                  <canvas ref={lineCanvasRef} />
                </div>
              )}
            </div>
          </>
        )}

        {/* 02 · WALLET HUB */}
        {view === 'wallet' && (
          <>
            <header className="flex items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setView('dashboard')}
                  aria-label="Back to Dashboard"
                  className="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
                >
                  <i className="fa-solid fa-arrow-left text-sm" />
                </button>
                <h2 className="text-[22px] font-extrabold text-slate-900">Wallet</h2>
              </div>
              <button
                type="button"
                onClick={() => setWalletSearchOpen((s) => !s)}
                aria-label="Search ledger"
                className="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
              >
                <i className="fa-solid fa-magnifying-glass text-sm" />
              </button>
            </header>

            {walletSearchOpen && (
              <input
                type="text"
                value={walletSearch}
                onChange={(e) => setWalletSearch(e.target.value)}
                placeholder="Search wallet transactions..."
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-[#2f6f7f] select-text"
              />
            )}

            {/* User Strip */}
            <div className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <i className="fa-regular fa-user text-slate-400" />
                <span className="text-sm font-bold text-slate-800 truncate">
                  {currentMember.fullName} ({currentMember.role})
                </span>
              </div>
              <div
                className="w-9 h-9 rounded-full text-white text-xs font-extrabold flex items-center justify-center overflow-hidden shrink-0"
                style={{ backgroundColor: currentMember.color || '#2563eb' }}
              >
                {localPhotoUrl ? (
                  <img src={localPhotoUrl} alt={currentMember.fullName} className="w-full h-full object-cover" />
                ) : (
                  currentMember.initials
                )}
              </div>
            </div>

            {/* Company Chip */}
            <div className="inline-flex items-center gap-2 bg-[#eaf1f4] border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-700">
              <i className="fa-solid fa-building text-[#2f6f7f]" />
              <span>Company: {company.name}</span>
            </div>

            {/* Hero Balance Card */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-5 text-center shadow-xs space-y-2">
              <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">Balance</div>
              <div className="text-3xl font-extrabold text-[#b48a37] tabular-nums tracking-tight">
                {formatMoney(balance)}
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                {(['USD', 'UGX'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setCurrency(code)}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${
                      currency === code
                        ? 'bg-[#2f6f7f] text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {code}
                  </button>
                ))}
                {currency === 'UGX' && (
                  <input
                    type="number"
                    min="1"
                    value={ugxRate}
                    onChange={(e) => setUgxRate(Math.max(1, Number(e.target.value) || 3700))}
                    aria-label="USD to UGX rate"
                    title="1 USD to UGX rate"
                    className="w-20 px-2 py-1 text-[11px] font-bold bg-slate-50 border border-slate-200 rounded-lg text-center outline-none"
                  />
                )}
              </div>
            </div>

            {/* Total Cash In & Total Cash Out Boxes */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setView('cash_in')}
                className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 text-center cursor-pointer active:scale-95 transition-transform"
              >
                <div className="text-[11px] font-bold text-emerald-800">Total Cash In</div>
                <div className="text-base font-extrabold text-emerald-700 tabular-nums mt-0.5 truncate">
                  {formatMoney(totalCashIn)}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setView('cash_out')}
                className="bg-rose-50 border border-rose-200 rounded-2xl p-3 text-center cursor-pointer active:scale-95 transition-transform"
              >
                <div className="text-[11px] font-bold text-rose-800">Total Cash Out</div>
                <div className="text-base font-extrabold text-rose-700 tabular-nums mt-0.5 truncate">
                  {formatMoney(totalCashOut)}
                </div>
              </button>
            </div>

            {/* Progress Ledger Table */}
            <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-slate-900">Progress Ledger</h3>
                <button
                  type="button"
                  onClick={() => openEntrySheet('income')}
                  className="text-xs font-bold text-[#2f6f7f] cursor-pointer"
                >
                  + Add
                </button>
              </div>
              {ledgerRows.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No entries yet. Use Cash In or Cash Out to build your ledger.
                </div>
              ) : (
                <div className="overflow-x-auto -mx-0.5 px-0.5">
                  <table className="w-full min-w-[320px] text-xs">
                    <thead className="bg-slate-50 text-slate-500 font-bold">
                      <tr>
                        <th className="text-left px-3 py-2">Date / Title</th>
                        <th className="text-right px-2 py-2">Money In</th>
                        <th className="text-right px-2 py-2">Money Out</th>
                        <th className="w-8 px-1" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ledgerRows.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5">
                            <div className="font-bold text-slate-800 truncate max-w-[140px]">{row.label}</div>
                            <div className="text-[10px] text-slate-500">{row.date} · {row.category}</div>
                          </td>
                          <td className="text-right px-2 py-2.5 font-extrabold text-emerald-700 tabular-nums whitespace-nowrap">
                            {row.kind === 'income' ? `+${formatMoney(row.amount)}` : '—'}
                          </td>
                          <td className="text-right px-2 py-2.5 font-extrabold text-rose-600 tabular-nums whitespace-nowrap">
                            {row.kind === 'expense' ? `-${formatMoney(row.amount)}` : '—'}
                          </td>
                          <td className="px-1 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDelete({
                                  title: 'Are you sure you want to delete this entry?',
                                  message: `“${row.label}” (${formatMoney(row.amount)}) will be permanently removed.`,
                                  onConfirm: () => {
                                    onDeleteEntry(row.id);
                                    setConfirmDelete(null);
                                    showToast('Entry removed');
                                  },
                                })
                              }
                              aria-label={`Delete ${row.label}`}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer p-1.5"
                            >
                              <i className="fa-solid fa-trash text-[11px]" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {/* 03 · CASH IN */}
        {view === 'cash_in' && (
          <>
            <header className="flex items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setView('dashboard')}
                  aria-label="Back to Dashboard"
                  className="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
                >
                  <i className="fa-solid fa-arrow-left text-sm" />
                </button>
                <h2 className="text-[22px] font-extrabold text-slate-900">Cash In</h2>
              </div>
              <button
                type="button"
                onClick={() => setView('wallet')}
                className="text-xs font-bold text-[#2f6f7f] bg-white border border-slate-200 px-3 py-1.5 rounded-full cursor-pointer"
              >
                {formatMoney(totalCashIn)}
              </button>
            </header>

            {/* Search + Filter */}
            <div className="flex gap-2">
              <div className="flex-1 flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2.5">
                <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs" />
                <input
                  type="text"
                  value={cashInSearch}
                  onChange={(e) => setCashInSearch(e.target.value)}
                  placeholder="Search cash in..."
                  className="flex-1 min-w-0 bg-transparent text-sm outline-none select-text"
                />
              </div>
              <select
                value={cashInFilter}
                onChange={(e) => setCashInFilter(e.target.value)}
                aria-label="Filter Cash In channel"
                className="bg-white border border-slate-200 rounded-xl px-2.5 text-xs font-bold text-slate-700 outline-none cursor-pointer"
              >
                <option value="All">All</option>
                {CASH_IN_CHANNELS.map((ch) => (
                  <option key={ch.id} value={ch.id}>{ch.label}</option>
                ))}
              </select>
            </div>

            {/* Recents */}
            <div className="space-y-2">
              <div className="text-xs font-extrabold text-slate-600">Recents</div>
              {displayedCashIn.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-500">
                  No Cash In records yet. Tap <strong>New Job</strong> or choose a deposit option below.
                </div>
              ) : (
                displayedCashIn.map((item) => {
                  const meta = metaMap[item.id];
                  return (
                    <div
                      key={item.id}
                      className="bg-white border border-slate-200/80 rounded-2xl px-4 py-3 flex items-center justify-between gap-2 shadow-xs"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 truncate">{item.label}</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {item.date}{meta?.time ? ` · ${meta.time}` : ''} · {item.category}
                          {meta?.client ? ` · ${meta.client}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-extrabold text-[#2e6f63] tabular-nums">
                          +{formatMoney(item.amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDelete({
                              title: 'Are you sure you want to delete this entry?',
                              message: `“${item.label}” (+${formatMoney(item.amount)}) will be permanently removed.`,
                              onConfirm: () => {
                                onDeleteEntry(item.id);
                                setConfirmDelete(null);
                                showToast('Removed');
                              },
                            })
                          }
                          aria-label={`Delete ${item.label}`}
                          className="text-slate-400 hover:text-rose-500 cursor-pointer p-1.5"
                        >
                          <i className="fa-solid fa-trash text-xs" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
              {filteredCashIn.length > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllCashIn((s) => !s)}
                  className="mx-auto block px-4 py-1.5 rounded-full bg-white border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  {showAllCashIn ? 'Show less' : `More (${filteredCashIn.length - 4})`}
                </button>
              )}
            </div>

            {/* New Job & Top Clients Action Cards */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => openEntrySheet('income', 'Invoice Paid')}
                className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col items-center gap-2 shadow-xs hover:border-[#2f6f7f] cursor-pointer active:scale-95 transition-transform"
              >
                <span className="w-10 h-10 rounded-full bg-[#2f6f7f] text-white flex items-center justify-center">
                  <i className="fa-solid fa-plus" />
                </span>
                <span className="text-xs font-extrabold text-slate-800">New Job</span>
              </button>
              <button
                type="button"
                onClick={() => setTopClientsOpen(true)}
                className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col items-center gap-2 shadow-xs hover:border-[#2f6f7f] cursor-pointer active:scale-95 transition-transform"
              >
                <span className="w-10 h-10 rounded-full bg-[#e3eef0] text-[#2f6f7f] flex items-center justify-center">
                  <i className="fa-solid fa-chart-simple" />
                </span>
                <span className="text-xs font-extrabold text-slate-800">Top Clients</span>
              </button>
            </div>

            {/* Clean Deposit Options 2x2 Grid */}
            <div className="space-y-2">
              <div className="text-xs font-extrabold text-slate-700">Clean deposit options</div>
              <div className="grid grid-cols-2 gap-2.5">
                {CASH_IN_CHANNELS.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => openEntrySheet('income', ch.id)}
                    className="bg-white border border-slate-200 rounded-2xl px-3 py-3 flex items-center gap-2.5 text-left hover:border-[#2f6f7f] cursor-pointer active:scale-95 transition-transform"
                  >
                    <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${ch.color}`}>
                      <i className={`fa-solid ${ch.icon} text-sm`} />
                    </span>
                    <span className="text-xs font-bold text-slate-800 leading-tight">{ch.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* 04 · CASH OUT */}
        {view === 'cash_out' && (
          <form onSubmit={handleConfirmCashOut} className="space-y-3.5">
            <header className="flex items-start justify-between gap-2 pt-0.5">
              <div className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => setView('dashboard')}
                  aria-label="Back to Dashboard"
                  className="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-700 cursor-pointer shrink-0"
                >
                  <i className="fa-solid fa-arrow-left text-sm" />
                </button>
                <div>
                  <h2 className="text-[22px] font-extrabold text-slate-900 leading-tight">Cash Out</h2>
                  <p className="text-xs font-semibold text-slate-600">
                    Available: <strong className="text-slate-900 tabular-nums">{formatMoney(balance)}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCurrency((c) => (c === 'USD' ? 'UGX' : 'USD'))}
                className="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[11px] font-extrabold text-[#2f6f7f] cursor-pointer"
              >
                {currency}
              </button>
            </header>

            {/* Amount Input Card */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 shadow-xs">
              <label className="block text-xs font-extrabold text-slate-800">
                Amount to Cash Out ({currency})
              </label>
              <div className="flex items-center gap-2 border border-slate-300 rounded-xl px-3 py-2.5 focus-within:border-[#2f6f7f]">
                <span className="text-sm font-extrabold text-slate-400">
                  {currency === 'USD' ? '$' : 'USh'}
                </span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={outAmount}
                  onChange={(e) => setOutAmount(e.target.value)}
                  placeholder="0.00"
                  className="flex-1 min-w-0 text-base font-extrabold text-slate-900 outline-none select-text tabular-nums"
                />
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {(currency === 'USD'
                  ? [
                      { label: '$100', val: '100' },
                      { label: '$500', val: '500' },
                      { label: '$1k', val: '1000' },
                      { label: 'Custom', val: '' },
                    ]
                  : [
                      { label: '50k', val: '50000' },
                      { label: '100k', val: '100000' },
                      { label: '500k', val: '500000' },
                      { label: 'Custom', val: '' },
                    ]
                ).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setOutAmount(preset.val)}
                    className="py-1.5 rounded-xl bg-slate-100 hover:bg-[#e3eef0] text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={outTitle}
                onChange={(e) => setOutTitle(e.target.value)}
                placeholder="Description (e.g., Team labor payout)"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#2f6f7f] select-text"
              />
            </div>

            {/* Destination / Channel Options */}
            <div className="space-y-2">
              <div className="text-xs font-extrabold text-slate-800">Destination / Channel options</div>
              <div className="grid grid-cols-2 gap-2">
                {CASH_OUT_CHANNELS.map((ch) => {
                  const selected = outChannel === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setOutChannel(ch.id)}
                      className={`min-w-0 p-2.5 rounded-2xl border text-left flex items-center gap-2 cursor-pointer transition-colors ${
                        selected
                          ? 'bg-[#e8f2f4] border-[#2f6f7f]'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${ch.color}`}>
                        <i className={`fa-solid ${ch.icon} text-xs`} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-extrabold text-slate-900 leading-tight break-words">{ch.label}</div>
                        <div className="text-[9.5px] text-slate-500 leading-tight truncate">{ch.sub}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Purpose / Expense Tag */}
            <div className="space-y-2">
              <div className="text-xs font-extrabold text-slate-800">Purpose / Expense Tag</div>
              <div className="flex flex-wrap gap-1.5">
                {EXPENSE_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setOutTag(tag)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold border cursor-pointer ${
                      outTag === tag
                        ? 'bg-[#2f6f7f] border-[#2f6f7f] text-white'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-3.5 rounded-2xl bg-[#2f6f7f] hover:bg-[#265c69] text-white text-sm font-extrabold shadow-md cursor-pointer active:scale-[0.99] transition-transform"
            >
              Confirm Cash Out (↑)
            </button>

            {/* Recents (Money Out) */}
            <div className="space-y-2 pt-1">
              <div className="text-xs font-extrabold text-slate-700">Recents (Money Out)</div>
              {cashOutEntries.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-4 text-center text-xs text-slate-500">
                  No Cash Out records yet.
                </div>
              ) : (
                cashOutEntries.slice(0, 5).map((item) => (
                  <div
                    key={item.id}
                    className="bg-white border border-slate-200/80 rounded-2xl px-4 py-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 truncate">{item.label}</div>
                      <div className="text-[11px] text-slate-500">{item.date} · {item.category}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm font-extrabold text-rose-600 tabular-nums">
                        -{formatMoney(item.amount)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            title: 'Are you sure you want to delete this entry?',
                            message: `“${item.label}” (-${formatMoney(item.amount)}) will be permanently removed.`,
                            onConfirm: () => {
                              onDeleteEntry(item.id);
                              setConfirmDelete(null);
                              showToast('Removed');
                            },
                          })
                        }
                        aria-label={`Delete ${item.label}`}
                        className="text-slate-400 hover:text-rose-500 cursor-pointer p-1.5"
                      >
                        <i className="fa-solid fa-trash text-xs" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </form>
        )}
      </div>

      {/* Bottom 3-Tab Navigation Bar matching reference diagram */}
      <nav
        aria-label="Finance navigation"
        className="grid grid-cols-3 bg-white border-t border-slate-200 min-h-[64px] shrink-0"
      >
        {([
          { id: 'dashboard', label: 'Dashboard', icon: 'fa-solid fa-table-cells-large' },
          { id: 'cash_in', label: 'Cash In', icon: 'fa-solid fa-circle-arrow-down' },
          { id: 'cash_out', label: 'Cash Out', icon: 'fa-solid fa-circle-arrow-up' },
        ] as const).map((tab) => {
          const active = view === tab.id || (tab.id === 'dashboard' && view === 'wallet');
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setView(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                active ? 'text-[#2f6f7f]' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {active && (
                <span aria-hidden="true" className="absolute top-0 w-12 h-[3px] rounded-full bg-[#2f6f7f]" />
              )}
              <i className={`${tab.icon} text-[19px]`} />
              <span className={`text-[11.5px] leading-none ${active ? 'font-extrabold' : 'font-semibold'}`}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* QUICK ADD CASH IN / OUT MODAL */}
      {entryModal.open && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-900/45 p-3">
          <form
            onSubmit={handleSaveEntryModal}
            className="w-full max-w-[400px] bg-white rounded-3xl p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">
                {entryModal.kind === 'income' ? 'Record Cash In' : 'Record Cash Out'}
              </h3>
              <button
                type="button"
                onClick={() => setEntryModal({ open: false, kind: 'income' })}
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex gap-2">
              {(['income', 'expense'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setEntryModal((m) => ({ ...m, kind: k }));
                    setEntryCategory(k === 'income' ? 'Bank Transfer' : 'Labor');
                  }}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                    entryModal.kind === k
                      ? k === 'income'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-rose-600 text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {k === 'income' ? '+ Cash In' : '− Cash Out'}
                </button>
              ))}
            </div>
            <input
              type="text"
              required
              value={entryLabel}
              onChange={(e) => setEntryLabel(e.target.value)}
              placeholder="Title (e.g., Enterprise Retainer, Project Deposit)"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2f6f7f] select-text"
            />
            <input
              type="number"
              required
              min="0"
              step="any"
              value={entryAmount}
              onChange={(e) => setEntryAmount(e.target.value)}
              placeholder={`Amount (${currency})`}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold outline-none focus:border-[#2f6f7f] select-text tabular-nums"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={entryCategory}
                onChange={(e) => setEntryCategory(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold outline-none"
              >
                {(entryModal.kind === 'income'
                  ? CASH_IN_CHANNELS.map((c) => c.id)
                  : [...EXPENSE_TAGS]
                ).map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold outline-none"
              />
            </div>
            {entryModal.kind === 'income' && (
              <input
                type="text"
                list="sage-fin-clients"
                value={entryClient}
                onChange={(e) => setEntryClient(e.target.value)}
                placeholder="Client name (optional)"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#2f6f7f] select-text"
              />
            )}
            <datalist id="sage-fin-clients">
              {clients.map((cl) => (
                <option key={cl.id} value={cl.name} />
              ))}
            </datalist>
            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-[#2f6f7f] text-white text-sm font-extrabold cursor-pointer"
            >
              Save Record
            </button>
          </form>
        </div>
      )}

      {/* CLIENTS SHEET */}
      {clientsOpen && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-900/45 p-3">
          <div className="w-full max-w-[400px] max-h-[80dvh] bg-white rounded-3xl p-5 shadow-2xl flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">Clients</h3>
              <button
                type="button"
                onClick={() => setClientsOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleAddClient} className="space-y-2">
              <input
                type="text"
                required
                value={newClientName}
                onChange={(e) => setNewClientName(e.target.value)}
                placeholder="Client name"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none select-text"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newClientContact}
                  onChange={(e) => setNewClientContact(e.target.value)}
                  placeholder="Phone or email (optional)"
                  className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs outline-none select-text"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#2f6f7f] text-white text-xs font-bold cursor-pointer"
                >
                  Add
                </button>
              </div>
            </form>
            <div className="flex-1 overflow-y-auto space-y-1.5">
              {clients.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">No clients saved yet.</div>
              ) : (
                clients.map((cl) => (
                  <div key={cl.id} className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{cl.name}</div>
                      {cl.contact && <div className="text-[11px] text-slate-500 truncate">{cl.contact}</div>}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDelete({
                          title: `Are you sure you want to delete “${cl.name}”?`,
                          message: 'This client will be removed from your saved clients list.',
                          onConfirm: () => {
                            setClients((prev) => prev.filter((x) => x.id !== cl.id));
                            setConfirmDelete(null);
                          },
                        })
                      }
                      aria-label={`Delete client ${cl.name}`}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer p-1.5"
                    >
                      <i className="fa-solid fa-trash text-xs" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TOP CLIENTS SHEET */}
      {topClientsOpen && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-900/45 p-3">
          <div className="w-full max-w-[400px] max-h-[80dvh] bg-white rounded-3xl p-5 shadow-2xl flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">Top Clients</h3>
              <button
                type="button"
                onClick={() => setTopClientsOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2">
              {topClientsList.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  Record Cash In entries with client names to see your top contributors here.
                </div>
              ) : (
                topClientsList.map((cl, idx) => (
                  <div key={cl.name} className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded-full bg-[#2f6f7f] text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="text-sm font-bold text-slate-900 truncate">{cl.name}</span>
                    </div>
                    <span className="text-sm font-extrabold text-emerald-700 tabular-nums shrink-0">
                      +{formatMoney(cl.total)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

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
