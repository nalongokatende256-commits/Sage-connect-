import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { auth } from '../firebase';
import {
  AccountingConfig,
  AccountingCurrency,
  CompanyInfo,
  InvoiceRecord,
  isModeratorOrAboveRole,
  LedgerAccount,
  LedgerAccountType,
  LedgerInflowClass,
  LedgerTransaction,
  LedgerTxStatus,
  LedgerTxType,
  MemberProfile,
  SageCountSnapshot,
} from '../types';
import {
  approveLedgerTransactionInFirestore,
  buildLedgerSheetData,
  computeAccountBalances,
  computeBudgetUsage,
  computeProfitAndLoss,
  createBudgetLineInFirestore,
  createInvoiceInFirestore,
  createLedgerAccountInFirestore,
  createLedgerTransactionInFirestore,
  currentBudgetPeriod,
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INCOME_CATEGORIES,
  defaultAccountingConfig,
  formatMoney,
  loadGuestSageCount,
  loadSageCountSnapshot,
  recordInvoicePaymentInFirestore,
  recordReconciliationInFirestore,
  saveAccountingConfigInFirestore,
  saveGuestSageCount,
  seedStarterAccountsInFirestore,
  voidAndReverseTransactionInFirestore,
} from '../sageCountService';
import { SheetWorkbook } from '../types';
import { matrixToSheetTab } from '../sheetsEngine';
import SageSheetsEngine from './SageSheetsEngine';
import MoneyAnalysisPanel from './MoneyAnalysisPanel';

type SageTab = 'overview' | 'record' | 'ledger' | 'wallets' | 'budgets' | 'reconcile';

interface SageCountHubProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  isGuest?: boolean;
  onExportToSheets?: (title: string, sheetData: (string | number | null)[][], currency: string) => void;
}

const CURRENCIES: AccountingCurrency[] = ['UGX', 'USD', 'KES', 'TZS', 'EUR', 'GBP'];

const ACCOUNT_TYPE_LABELS: Record<LedgerAccountType, string> = {
  cash: 'Cash Drawer',
  bank: 'Bank Account',
  mobile_money: 'Mobile Money',
  vault: 'Reserved Vault',
};

const INFLOW_CLASS_LABELS: Record<LedgerInflowClass, string> = {
  sales: 'Sales Revenue',
  invoice_payment: 'Invoice Payment',
  capital_equity: 'Owner Capital / Equity',
  loan_liability: 'Loan / Liability',
  adjustment: 'Variance Adjustment',
  reversal: 'Audit Reversal',
};

const LEDGER_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];

function colHeader(colIdx: number): string {
  return LEDGER_COLS[colIdx] || String(colIdx + 1);
}

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export default function SageCountHub({
  company,
  currentMember,
  isGuest = false,
  onExportToSheets,
}: SageCountHubProps) {
  const [tab, setTab] = useState<SageTab>('overview');
  const [snap, setSnap] = useState<SageCountSnapshot>(() => ({
    config: defaultAccountingConfig(company.id),
    accounts: [],
    budgets: [],
    invoices: [],
    transactions: [],
    reconciliations: [],
  }));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Record Entry Form (simplified Money In / Money Out — no transfers)
  const [txType, setTxType] = useState<'in' | 'out'>('in');
  const [txAccountId, setTxAccountId] = useState('');
  const [txInflowClass, setTxInflowClass] = useState<LedgerInflowClass>('sales');
  const [txCategory, setTxCategory] = useState(DEFAULT_INCOME_CATEGORIES[0]);
  const [txBudgetId, setTxBudgetId] = useState('');
  const [txAmount, setTxAmount] = useState('');
  const [txReference, setTxReference] = useState('');
  const [txReceiptUrl, setTxReceiptUrl] = useState('');
  const [txNote, setTxNote] = useState('');
  const [txStatus, setTxStatus] = useState<'cleared' | 'pending'>('cleared');
  const [showMoreEntryFields, setShowMoreEntryFields] = useState(false);

  // Excel Ledger filter & active cell state
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<'all' | 'in' | 'out'>('all');
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState<'all' | LedgerTxStatus>('all');
  const [ledgerAccountFilter, setLedgerAccountFilter] = useState<string>('all');
  const [activeCell, setActiveCell] = useState<{ ref: string; value: string }>({
    ref: 'A1',
    value: 'Date',
  });
  const [ledgerFullScreen, setLedgerFullScreen] = useState(false);
  const [ledgerTheme, setLedgerTheme] = useState<'dark' | 'light'>('dark');

  // Void / Reversal modal state
  const [voidTarget, setVoidTarget] = useState<LedgerTransaction | null>(null);
  const [voidReason, setVoidReason] = useState('');

  // Wallets & Vaults form
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<LedgerAccountType>('cash');
  const [accOpening, setAccOpening] = useState('0');
  const [accParentId, setAccParentId] = useState('');
  const [accSplitPct, setAccSplitPct] = useState('');

  // Budgets form
  const [budCategory, setBudCategory] = useState(DEFAULT_EXPENSE_CATEGORIES[0]);
  const [budPeriod, setBudPeriod] = useState(currentBudgetPeriod());
  const [budLimit, setBudLimit] = useState('');
  const [budAlertPct, setBudAlertPct] = useState('80');

  // Invoices form + partial payment target
  const [invNumber, setInvNumber] = useState('');
  const [invCustomer, setInvCustomer] = useState('');
  const [invDesc, setInvDesc] = useState('');
  const [invAccountId, setInvAccountId] = useState('');
  const [invTotal, setInvTotal] = useState('');
  const [invDue, setInvDue] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return d.toISOString().slice(0, 10);
  });
  const [payInvoice, setPayInvoice] = useState<InvoiceRecord | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payAccountId, setPayAccountId] = useState('');
  const [payRef, setPayRef] = useState('');

  // Reconciliation form
  const [recAccountId, setRecAccountId] = useState('');
  const [recActual, setRecActual] = useState('');
  const [recNote, setRecNote] = useState('');

  // Accounting config form
  const [cfgCurrency, setCfgCurrency] = useState<AccountingCurrency>('UGX');
  const [cfgFiscalDay, setCfgFiscalDay] = useState('1');
  const [cfgThreshold, setCfgThreshold] = useState('500000');
  const [cfgAutoSplit, setCfgAutoSplit] = useState(true);

  const canApprove = isGuest || isModeratorOrAboveRole(currentMember.role);

  const showNotice = useCallback((msg: string) => {
    setNoticeMsg(msg);
    setErrorMsg(null);
    window.setTimeout(() => setNoticeMsg((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const refreshData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = isGuest ? loadGuestSageCount(company.id) : await loadSageCountSnapshot(company.id);
      setSnap(data);
      setCfgCurrency(data.config.baseCurrency);
      setCfgFiscalDay(String(data.config.fiscalStartDay));
      setCfgThreshold(String(data.config.approvalThreshold));
      setCfgAutoSplit(data.config.autoSplitEnabled);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load accounting books.');
    } finally {
      setLoading(false);
    }
  }, [company.id, isGuest]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Keep sensible default wallet selections when accounts load
  useEffect(() => {
    const active = snap.accounts.filter((a) => !a.archived);
    const real = active.filter((a) => a.type !== 'vault');
    if (!txAccountId && (real[0] || active[0])) {
      setTxAccountId((real[0] || active[0]).id);
    }
    if (!invAccountId && real[0]) {
      setInvAccountId(real[0].id);
    }
    if (!recAccountId && real[0]) {
      setRecAccountId(real[0].id);
    }
    if (!accParentId && real[0]) {
      setAccParentId(real[0].id);
    }
  }, [snap.accounts, txAccountId, invAccountId, recAccountId, accParentId]);

  const commitGuestSnap = useCallback(
    (updater: (prev: SageCountSnapshot) => SageCountSnapshot) => {
      setSnap((prev) => {
        const next = updater(prev);
        saveGuestSageCount(company.id, next);
        return next;
      });
    },
    [company.id]
  );

  const accountMap = useMemo(() => new Map(snap.accounts.map((a) => [a.id, a])), [snap.accounts]);
  const realWallets = useMemo(
    () => snap.accounts.filter((a) => !a.archived && a.type !== 'vault'),
    [snap.accounts]
  );
  const vaults = useMemo(
    () => snap.accounts.filter((a) => !a.archived && a.type === 'vault'),
    [snap.accounts]
  );
  const balances = useMemo(
    () => computeAccountBalances(snap.accounts, snap.transactions),
    [snap.accounts, snap.transactions]
  );
  const budgetUsages = useMemo(
    () => computeBudgetUsage(snap.budgets, snap.transactions),
    [snap.budgets, snap.transactions]
  );
  const pnl = useMemo(
    () => computeProfitAndLoss(snap.accounts, snap.transactions, snap.invoices),
    [snap.accounts, snap.transactions, snap.invoices]
  );

  const pendingApprovals = useMemo(
    () => snap.transactions.filter((t) => t.status === 'pending_approval'),
    [snap.transactions]
  );

  const filteredLedger = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return snap.transactions.filter((tx) => {
      if (tx.type === 'transfer') return false;
      if (ledgerTypeFilter !== 'all' && tx.type !== ledgerTypeFilter) return false;
      if (ledgerStatusFilter !== 'all' && tx.status !== ledgerStatusFilter) return false;
      if (ledgerAccountFilter !== 'all' && tx.accountId !== ledgerAccountFilter) {
        return false;
      }
      if (!q) return true;
      const srcName = accountMap.get(tx.accountId)?.name || '';
      return (
        tx.reference.toLowerCase().includes(q) ||
        tx.category.toLowerCase().includes(q) ||
        tx.createdByName.toLowerCase().includes(q) ||
        srcName.toLowerCase().includes(q) ||
        (tx.note || '').toLowerCase().includes(q) ||
        (tx.voidReason || '').toLowerCase().includes(q)
      );
    });
  }, [snap.transactions, ledgerSearch, ledgerTypeFilter, ledgerStatusFilter, ledgerAccountFilter, accountMap]);

  const ledgerTotals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const tx of filteredLedger) {
      if (tx.status !== 'cleared' || tx.isReversal) continue;
      if (tx.type === 'in') totalIn += tx.amount;
      else if (tx.type === 'out') totalOut += tx.amount;
    }
    return { totalIn, totalOut, net: totalIn - totalOut };
  }, [filteredLedger]);

  const currency = snap.config.baseCurrency;

  // Live 3-tab Material You workbook for Sage Count's Ledger & Money Analysis
  const ledgerWorkbook = useMemo<SheetWorkbook>(() => {
    const ledgerMatrix: (string | number | null)[][] = [
      ['Date', 'Ref', 'Type', 'Account', 'Category', 'Class', 'Status', `IN (${currency})`, `OUT (${currency})`, 'Note', 'Audit'],
      ...filteredLedger.map((tx) => {
        const srcName = accountMap.get(tx.accountId)?.name || 'Wallet';
        const classLabel = tx.inflowClass ? INFLOW_CLASS_LABELS[tx.inflowClass] : 'Expense';
        return [
          tx.createdAt.slice(0, 10),
          tx.reference,
          tx.type === 'in' ? 'MONEY IN' : 'EXPENSE',
          srcName,
          tx.voidReason ? `${tx.category} (VOID: ${tx.voidReason})` : tx.category,
          classLabel,
          tx.status.replace('_', ' '),
          tx.type === 'in' ? tx.amount : 0,
          tx.type === 'out' ? tx.amount : 0,
          tx.note || '',
          tx.isReversal ? 'Reversal' : tx.status === 'void' ? 'Voided' : 'Active',
        ];
      }),
      [
        'TOTALS',
        '',
        '',
        '',
        'Cleared Totals',
        '',
        `Net: ${ledgerTotals.net.toLocaleString()}`,
        `=SUM(H2:H${Math.max(2, filteredLedger.length + 1)})`,
        `=SUM(I2:I${Math.max(2, filteredLedger.length + 1)})`,
        '',
        'Append-only',
      ],
    ];

    const walletsMatrix: (string | number | null)[][] = [
      ['Account', 'Type', 'Opening', 'Pending In', 'Pending Out', 'Balance', 'Reserved', 'Available'],
      ...Object.values(balances).map((b) => [
        b.account.name,
        ACCOUNT_TYPE_LABELS[b.account.type],
        b.account.openingBalance,
        b.pendingIn,
        b.pendingOut,
        b.balance,
        b.reservedInVaults,
        b.availableToSpend,
      ]),
    ];

    const savingsRatePct =
      pnl.salesRevenue > 0 ? Math.round(((pnl.salesRevenue - pnl.operatingExpenses) / pnl.salesRevenue) * 100) : 0;

    const summaryMatrix: (string | number | null)[][] = [
      ['Money Analysis Metric', `Value (${currency})`, 'Meaning'],
      ['Available to Spend', pnl.totalAvailableToSpend, 'Wallet balance minus reserved vaults'],
      ['Total Sales / Income', pnl.salesRevenue, 'Cleared income and invoice payments'],
      ['Total Expenses', pnl.operatingExpenses, 'Approved & cleared spending'],
      ['Net Savings / Profit', '=B3-B4', 'Income minus expenses'],
      ['Savings Rate (%)', savingsRatePct, 'Share of income kept'],
      ['Owner Capital / Loans', pnl.fundingEquity, 'Non-profit funding received'],
      ['Reserved in Vaults', pnl.totalReservedVaults, 'Ring-fenced savings'],
      ['Unpaid Invoices', pnl.pendingReceivables, 'Remaining customer balances due'],
    ];

    return {
      id: `sage_count_ledger_${company.id}`,
      title: `${company.name} Analysis`,
      activeSheetId: 'sc_ledger',
      sheets: [
        matrixToSheetTab('sc_ledger', 'Ledger', ledgerMatrix, { freezeHeader: true, currency: `${currency} ` }),
        matrixToSheetTab('sc_wallets', 'Accounts', walletsMatrix, { freezeHeader: true, currency: `${currency} ` }),
        matrixToSheetTab('sc_summary', 'Analysis', summaryMatrix, { freezeHeader: true, currency: `${currency} ` }),
      ],
      comments: [],
      namedRanges: [],
      validations: [],
      conditionalRules: [],
      starred: false,
      availableOffline: true,
      theme: ledgerTheme,
      updatedAt: `${snap.transactions.length}_${filteredLedger.length}_${ledgerTotals.net}_${ledgerTheme}`,
    };
  }, [balances, company.id, company.name, currency, filteredLedger, ledgerTheme, ledgerTotals, pnl, accountMap, snap.transactions.length]);

  const selectedBudgetPreview = useMemo(() => {
    if (txType !== 'out') return null;
    if (txBudgetId) return budgetUsages.find((b) => b.budget.id === txBudgetId) || null;
    return (
      budgetUsages.find((b) => b.budget.category.toLowerCase() === txCategory.toLowerCase()) || null
    );
  }, [txType, txBudgetId, txCategory, budgetUsages]);

  const parsedTxAmt = Number(txAmount) || 0;
  const requiresApprovalGate =
    txType === 'out' &&
    !canApprove &&
    parsedTxAmt > 0 &&
    parsedTxAmt > snap.config.approvalThreshold;

  // ---------- ACTIONS ----------

  const handleLoadStarterSetup = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      if (isGuest) {
        const now = new Date().toISOString();
        const cashId = makeLocalId('acc_cash');
        const momoId = makeLocalId('acc_momo');
        const bankId = makeLocalId('acc_bank');
        const taxId = makeLocalId('acc_vault_tax');
        const stockId = makeLocalId('acc_vault_stock');
        commitGuestSnap((prev) => ({
          ...prev,
          accounts: [
            { id: cashId, orgId: company.id, name: 'Cash Drawer', type: 'cash', openingBalance: 0, archived: false, createdBy: currentMember.id, createdAt: now },
            { id: momoId, orgId: company.id, name: 'Mobile Money', type: 'mobile_money', openingBalance: 0, archived: false, createdBy: currentMember.id, createdAt: now },
            { id: bankId, orgId: company.id, name: 'Business Bank', type: 'bank', openingBalance: 0, archived: false, createdBy: currentMember.id, createdAt: now },
            { id: taxId, orgId: company.id, name: 'Tax Reserve Vault', type: 'vault', openingBalance: 0, parentAccountId: bankId, autoSplitPct: 10, archived: false, createdBy: currentMember.id, createdAt: now },
            { id: stockId, orgId: company.id, name: 'Restock Vault', type: 'vault', openingBalance: 0, parentAccountId: momoId, autoSplitPct: 50, archived: false, createdBy: currentMember.id, createdAt: now },
          ],
        }));
        showNotice('Starter wallets and vaults created locally.');
      } else {
        if (!auth.currentUser) throw new Error('Please sign in first.');
        await seedStarterAccountsInFirestore(auth.currentUser, company.id);
        await refreshData();
        showNotice('Starter accounts (Cash, MoMo, Bank) added.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create starter accounts.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txAccountId) {
      setErrorMsg('Choose an account first (or load starter accounts in Accounts).');
      return;
    }
    if (parsedTxAmt <= 0) {
      setErrorMsg('Enter an amount greater than 0.');
      return;
    }
    if (!txCategory.trim()) {
      setErrorMsg('Pick or type a category for this entry.');
      return;
    }

    const finalStatus: LedgerTxStatus = requiresApprovalGate ? 'pending_approval' : txStatus;
    const resolvedCategory = txCategory.trim();

    setBusy(true);
    setErrorMsg(null);
    try {
      if (isGuest) {
        const now = new Date().toISOString();
        const id = makeLocalId('tx');
        const newEntry: LedgerTransaction = {
          id,
          orgId: company.id,
          accountId: txAccountId,
          type: txType,
          inflowClass: txType === 'in' ? txInflowClass : undefined,
          amount: parsedTxAmt,
          category: resolvedCategory,
          budgetId: txType === 'out' && txBudgetId ? txBudgetId : undefined,
          status: finalStatus,
          reference: txReference.trim() || `REF-${id.slice(-5).toUpperCase()}`,
          receiptUrl: txReceiptUrl.trim() || undefined,
          note: txNote.trim() || undefined,
          createdBy: currentMember.id,
          createdByName: currentMember.fullName,
          createdAt: now,
        };
        commitGuestSnap((prev) => ({ ...prev, transactions: [newEntry, ...prev.transactions] }));
      } else {
        if (!auth.currentUser) throw new Error('Please sign in first.');
        await createLedgerTransactionInFirestore(
          auth.currentUser,
          currentMember.fullName,
          company.id,
          {
            accountId: txAccountId,
            type: txType,
            inflowClass: txType === 'in' ? txInflowClass : undefined,
            amount: parsedTxAmt,
            category: resolvedCategory,
            budgetId: txType === 'out' && txBudgetId ? txBudgetId : undefined,
            status: finalStatus,
            reference: txReference.trim(),
            receiptUrl: txReceiptUrl.trim(),
            note: txNote.trim(),
          }
        );
        await refreshData();
      }
      setTxAmount('');
      setTxReference('');
      setTxReceiptUrl('');
      setTxNote('');
      showNotice(
        finalStatus === 'pending_approval'
          ? 'Submitted for approval (above threshold).'
          : txType === 'in'
          ? 'Income added — your Money Analysis is updated!'
          : 'Expense added — your Money Analysis is updated!'
      );
      setTab('overview');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save entry.');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveTx = async (tx: LedgerTransaction) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      if (isGuest) {
        commitGuestSnap((prev) => ({
          ...prev,
          transactions: prev.transactions.map((t) =>
            t.id === tx.id
              ? { ...t, status: 'cleared', approvedBy: currentMember.id, approvedByName: currentMember.fullName }
              : t
          ),
        }));
      } else {
        if (!auth.currentUser) throw new Error('Please sign in first.');
        await approveLedgerTransactionInFirestore(auth.currentUser, currentMember.fullName, company.id, tx.id);
        await refreshData();
      }
      showNotice(`Approved and cleared ${tx.reference}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to approve transaction.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    if (!voidReason.trim()) {
      setErrorMsg('Enter an audit reason to void and reverse this entry.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      if (isGuest) {
        const revId = makeLocalId('tx_rev');
        const revType: LedgerTxType =
          voidTarget.type === 'in' ? 'out' : voidTarget.type === 'out' ? 'in' : 'transfer';
        const revEntry: LedgerTransaction = {
          id: revId,
          orgId: company.id,
          accountId: voidTarget.type === 'transfer' && voidTarget.toAccountId ? voidTarget.toAccountId : voidTarget.accountId,
          toAccountId: voidTarget.type === 'transfer' ? voidTarget.accountId : undefined,
          type: revType,
          inflowClass: revType === 'in' ? 'reversal' : undefined,
          amount: voidTarget.amount,
          category: `Reversal: ${voidTarget.category}`,
          status: 'cleared',
          reference: `REV-${voidTarget.reference}`,
          note: `Void/Reversal: ${voidReason.trim()}`,
          isReversal: true,
          reversesTxId: voidTarget.id,
          voidReason: voidReason.trim(),
          createdBy: currentMember.id,
          createdByName: currentMember.fullName,
          createdAt: new Date().toISOString(),
        };
        commitGuestSnap((prev) => ({
          ...prev,
          transactions: [
            revEntry,
            ...prev.transactions.map((t) =>
              t.id === voidTarget.id
                ? { ...t, status: 'void' as const, voidReason: voidReason.trim(), voidedBy: currentMember.id, voidedByTxId: revId }
                : t
            ),
          ],
        }));
      } else {
        if (!auth.currentUser) throw new Error('Please sign in first.');
        await voidAndReverseTransactionInFirestore(auth.currentUser, currentMember.fullName, company.id, voidTarget, voidReason.trim());
        await refreshData();
      }
      setVoidTarget(null);
      setVoidReason('');
      showNotice('Entry voided and offsetting reversal appended to audit history.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reverse entry.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accName.trim()) {
      setErrorMsg('Enter a wallet or vault name.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const opening = Math.max(0, Number(accOpening) || 0);
      const splitPct = accType === 'vault' && accSplitPct ? Math.min(100, Math.max(0, Number(accSplitPct))) : undefined;
      if (isGuest) {
        commitGuestSnap((prev) => ({
          ...prev,
          accounts: [
            ...prev.accounts,
            {
              id: makeLocalId('acc'),
              orgId: company.id,
              name: accName.trim(),
              type: accType,
              openingBalance: opening,
              parentAccountId: accType === 'vault' ? accParentId || undefined : undefined,
              autoSplitPct: splitPct,
              archived: false,
              createdBy: currentMember.id,
              createdAt: new Date().toISOString(),
            },
          ],
        }));
      } else {
        if (!auth.currentUser) throw new Error('Please sign in first.');
        await createLedgerAccountInFirestore(auth.currentUser, company.id, {
          name: accName.trim(),
          type: accType,
          openingBalance: opening,
          parentAccountId: accType === 'vault' ? accParentId || undefined : undefined,
          autoSplitPct: splitPct,
        });
        await refreshData();
      }
      setAccName('');
      setAccOpening('0');
      setAccSplitPct('');
      showNotice(`${ACCOUNT_TYPE_LABELS[accType]} created.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const limitNum = Number(budLimit) || 0;
    if (!budCategory.trim() || limitNum <= 0) {
      setErrorMsg('Enter a category and a budget limit above 0.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      if (isGuest) {
        commitGuestSnap((prev) => ({
          ...prev,
          budgets: [
            ...prev.budgets,
            {
              id: makeLocalId('bud'),
              orgId: company.id,
              category: budCategory.trim(),
              period: budPeriod.trim() || currentBudgetPeriod(),
              limitAmount: limitNum,
              alertPct: Math.min(100, Math.max(1, Number(budAlertPct) || 80)),
              createdBy: currentMember.id,
              createdAt: new Date().toISOString(),
            },
          ],
        }));
      } else {
        if (!auth.currentUser) throw new Error('Please sign in first.');
        await createBudgetLineInFirestore(auth.currentUser, company.id, {
          category: budCategory.trim(),
          period: budPeriod.trim() || currentBudgetPeriod(),
          limitAmount: limitNum,
          alertPct: Math.min(100, Math.max(1, Number(budAlertPct) || 80)),
        });
        await refreshData();
      }
      setBudLimit('');
      showNotice('Budget line saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create budget.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const totalNum = Number(invTotal) || 0;
    if (!invCustomer.trim() || totalNum <= 0 || !invAccountId) {
      setErrorMsg('Fill customer name, target wallet, and total amount.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      if (isGuest) {
        const id = makeLocalId('inv');
        commitGuestSnap((prev) => ({
          ...prev,
          invoices: [
            {
              id,
              orgId: company.id,
              invoiceNumber: invNumber.trim() || `INV-${id.slice(-5).toUpperCase()}`,
              customerName: invCustomer.trim(),
              description: invDesc.trim(),
              accountId: invAccountId,
              category: 'Sales Revenue',
              totalAmount: totalNum,
              paidAmount: 0,
              dueDate: invDue,
              status: 'unpaid',
              createdBy: currentMember.id,
              createdByName: currentMember.fullName,
              createdAt: new Date().toISOString(),
            },
            ...prev.invoices,
          ],
        }));
      } else {
        if (!auth.currentUser) throw new Error('Please sign in first.');
        await createInvoiceInFirestore(auth.currentUser, currentMember.fullName, company.id, {
          invoiceNumber: invNumber.trim(),
          customerName: invCustomer.trim(),
          description: invDesc.trim(),
          accountId: invAccountId,
          category: 'Sales Revenue',
          totalAmount: totalNum,
          dueDate: invDue,
        });
        await refreshData();
      }
      setInvNumber('');
      setInvCustomer('');
      setInvDesc('');
      setInvTotal('');
      showNotice('Credit invoice created (tracked as receivable until paid in full).');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create invoice.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordInvoicePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payInvoice) return;
    const amt = Number(payAmount) || 0;
    const due = Math.max(0, payInvoice.totalAmount - payInvoice.paidAmount);
    if (amt <= 0 || amt > due + 0.01) {
      setErrorMsg(`Enter a payment between 0 and ${formatMoney(due, currency)}.`);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const targetAcc = payAccountId || payInvoice.accountId;
      if (isGuest) {
        const nextPaid = Math.round((payInvoice.paidAmount + amt) * 100) / 100;
        const nextStatus = nextPaid + 0.01 >= payInvoice.totalAmount ? 'paid' : 'partial';
        const txId = makeLocalId('tx_pay');
        const newTx: LedgerTransaction = {
          id: txId,
          orgId: company.id,
          accountId: targetAcc,
          type: 'in',
          inflowClass: 'invoice_payment',
          amount: amt,
          category: payInvoice.category || 'Invoice Collection',
          invoiceId: payInvoice.id,
          status: 'cleared',
          reference: payRef.trim() || `PAY-${payInvoice.invoiceNumber}`,
          note: `Payment on ${payInvoice.invoiceNumber} (${payInvoice.customerName})`,
          createdBy: currentMember.id,
          createdByName: currentMember.fullName,
          createdAt: new Date().toISOString(),
        };
        commitGuestSnap((prev) => ({
          ...prev,
          invoices: prev.invoices.map((inv) =>
            inv.id === payInvoice.id ? { ...inv, paidAmount: nextPaid, status: nextStatus } : inv
          ),
          transactions: [newTx, ...prev.transactions],
        }));
      } else {
        if (!auth.currentUser) throw new Error('Please sign in first.');
        await recordInvoicePaymentInFirestore(
          auth.currentUser,
          currentMember.fullName,
          company.id,
          payInvoice,
          amt,
          targetAcc,
          payRef.trim()
        );
        await refreshData();
      }
      setPayInvoice(null);
      setPayAmount('');
      setPayRef('');
      showNotice('Payment recorded and linked to invoice.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to record payment.');
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    const account = accountMap.get(recAccountId);
    if (!account) {
      setErrorMsg('Choose a wallet to reconcile.');
      return;
    }
    if (recActual.trim() === '' || Number.isNaN(Number(recActual))) {
      setErrorMsg('Enter the actual physical cash / bank / MoMo statement balance.');
      return;
    }
    const bookBalance = balances[account.id]?.balance || 0;
    const actualBalance = Number(recActual);
    const variance = Math.round((actualBalance - bookBalance) * 100) / 100;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (isGuest) {
        const recId = makeLocalId('rec');
        const adjId = Math.abs(variance) >= 0.01 ? makeLocalId('tx_adj') : undefined;
        const adjTx: LedgerTransaction | null = adjId
          ? {
              id: adjId,
              orgId: company.id,
              accountId: account.id,
              type: variance > 0 ? 'in' : 'out',
              inflowClass: variance > 0 ? 'adjustment' : undefined,
              amount: Math.abs(variance),
              category: 'Reconciliation Variance',
              status: 'cleared',
              reference: `RECON-${recId.slice(-5).toUpperCase()}`,
              note: recNote.trim() || `Statement variance on ${account.name}`,
              createdBy: currentMember.id,
              createdByName: currentMember.fullName,
              createdAt: new Date().toISOString(),
            }
          : null;
        commitGuestSnap((prev) => ({
          ...prev,
          transactions: adjTx ? [adjTx, ...prev.transactions] : prev.transactions,
          reconciliations: [
            {
              id: recId,
              orgId: company.id,
              accountId: account.id,
              accountName: account.name,
              bookBalance,
              actualBalance,
              variance,
              adjustmentTxId: adjId,
              note: recNote.trim() || (variance === 0 ? 'Matched statement exactly' : 'Variance adjusted'),
              reconciledBy: currentMember.id,
              reconciledByName: currentMember.fullName,
              createdAt: new Date().toISOString(),
            },
            ...prev.reconciliations,
          ],
        }));
      } else {
        if (!auth.currentUser) throw new Error('Please sign in first.');
        await recordReconciliationInFirestore(auth.currentUser, currentMember.fullName, company.id, {
          account,
          bookBalance,
          actualBalance,
          note: recNote.trim(),
        });
        await refreshData();
      }
      setRecActual('');
      setRecNote('');
      showNotice(
        variance === 0
          ? `${account.name} matched statement exactly.`
          : `Variance of ${formatMoney(variance, currency)} logged as an adjustment entry.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save reconciliation.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextCfg: AccountingConfig = {
      orgId: company.id,
      baseCurrency: cfgCurrency,
      fiscalStartDay: Math.min(28, Math.max(1, Math.round(Number(cfgFiscalDay) || 1))),
      approvalThreshold: Math.max(0, Number(cfgThreshold) || 0),
      autoSplitEnabled: cfgAutoSplit,
    };
    setBusy(true);
    setErrorMsg(null);
    try {
      if (isGuest) {
        commitGuestSnap((prev) => ({ ...prev, config: nextCfg }));
      } else {
        await saveAccountingConfigInFirestore(company.id, nextCfg);
        await refreshData();
      }
      showNotice('Accounting rules updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save accounting rules.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsv = () => {
    const rows = buildLedgerSheetData(snap.accounts, filteredLedger, currency);
    const csv = rows
      .map((r) =>
        r
          .map((cell) => {
            const s = cell === null || cell === undefined ? '' : String(cell);
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          })
          .join(',')
      )
      .join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${company.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_sage_count_ledger.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('Excel-ready CSV ledger downloaded.');
  };

  const handleOpenInSheets = () => {
    if (!onExportToSheets) return;
    const rows = buildLedgerSheetData(snap.accounts, filteredLedger, currency);
    onExportToSheets(`${company.name} Ledger (${currency})`, rows, currency);
  };

  const recBookBal = recAccountId ? balances[recAccountId]?.balance || 0 : 0;
  const recVariancePreview =
    recActual.trim() !== '' && !Number.isNaN(Number(recActual)) ? Number(recActual) - recBookBal : null;

  return (
    <div className="space-y-3 text-slate-900">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
        <div className="min-w-0">
          <div className="text-sm font-bold text-slate-900 truncate">
            {company.name} · Accounting Ledger
          </div>
          <div className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
            <span>{currency}</span>
            <span aria-hidden="true">·</span>
            <span>{isGuest ? 'Local Guest Books' : 'Company-Isolated Books'}</span>
            <span aria-hidden="true">·</span>
            <span>{snap.transactions.length} entries</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void refreshData()}
          disabled={loading}
          className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
        >
          {loading ? 'Syncing...' : 'Refresh'}
        </button>
      </div>

      {/* Segmented Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto">
        {(
          [
            { id: 'overview', label: 'Money Analysis' },
            { id: 'record', label: 'Add Entry' },
            { id: 'ledger', label: 'Ledger Sheet' },
            { id: 'wallets', label: 'Accounts' },
            { id: 'budgets', label: 'Budgets & Invoices' },
            { id: 'reconcile', label: 'Reconcile' },
          ] as { id: SageTab; label: string }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setErrorMsg(null);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              tab === item.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
            {item.id === 'overview' && pendingApprovals.length > 0 ? ` (${pendingApprovals.length})` : ''}
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs px-3 py-2.5 rounded-lg flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="font-bold text-rose-700 cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {noticeMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium px-3 py-2.5 rounded-lg">
          {noticeMsg}
        </div>
      )}

      {/* First-run setup prompt */}
      {!loading && snap.accounts.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <div className="text-sm font-bold text-slate-900">Set up your money accounts</div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Add your Cash Drawer, Mobile Money, or Bank Account to start tracking income, expenses, and live money analysis in seconds.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleLoadStarterSetup()}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              Load Starter Accounts
            </button>
            <button
              type="button"
              onClick={() => setTab('wallets')}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Add Custom Account
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: MONEY ANALYSIS & INSIGHTS */}
      {tab === 'overview' && (
        <div className="space-y-4">
          <MoneyAnalysisPanel
            transactions={snap.transactions}
            accounts={snap.accounts}
            pnl={pnl}
            budgetUsages={budgetUsages}
            currency={currency}
            onQuickAdd={(dir) => {
              setTxType(dir);
              setTxCategory(
                dir === 'in' ? DEFAULT_INCOME_CATEGORIES[0] : DEFAULT_EXPENSE_CATEGORIES[0]
              );
              setTab('record');
            }}
            onOpenSheet={() => setTab('ledger')}
          />

          {/* Pending Approvals Queue */}
          {pendingApprovals.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-amber-950">
                  Pending Approval Gate ({pendingApprovals.length})
                </div>
                <span className="text-[11px] font-mono tabular-nums text-amber-800">
                  {formatMoney(pnl.pendingApprovalsTotal, currency)}
                </span>
              </div>
              <div className="space-y-2">
                {pendingApprovals.map((tx) => (
                  <div
                    key={tx.id}
                    className="bg-white border border-amber-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {tx.category} · {tx.reference}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {tx.createdByName} · {accountMap.get(tx.accountId)?.name || 'Wallet'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono tabular-nums font-bold text-slate-900">
                        {formatMoney(tx.amount, currency)}
                      </span>
                      {canApprove && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApproveTx(tx)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setVoidTarget(tx);
                              setVoidReason('');
                            }}
                            className="px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-md cursor-pointer"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Wallet Balances Table */}
          {snap.accounts.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">Account Balances</span>
                <button
                  type="button"
                  onClick={() => setTab('record')}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                >
                  Add Entry
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-[11px] text-slate-500">
                      <th className="py-2 px-3 font-semibold">Account</th>
                      <th className="py-2 px-3 font-semibold">Type</th>
                      <th className="py-2 px-3 font-semibold text-right">Balance</th>
                      <th className="py-2 px-3 font-semibold text-right">Reserved</th>
                      <th className="py-2 px-3 font-semibold text-right">Available</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {snap.accounts
                      .filter((a) => !a.archived)
                      .map((acc) => {
                        const s = balances[acc.id];
                        return (
                          <tr key={acc.id} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">
                              {acc.name}
                            </td>
                            <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                              {ACCOUNT_TYPE_LABELS[acc.type]}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-900 whitespace-nowrap">
                              {formatMoney(s?.balance || 0, currency)}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-500 whitespace-nowrap">
                              {acc.type === 'vault' ? 'Vault' : formatMoney(s?.reservedInVaults || 0, currency)}
                            </td>
                            <td
                              className={`py-2 px-3 font-mono tabular-nums font-semibold text-right whitespace-nowrap ${
                                (s?.availableToSpend || 0) < 0 ? 'text-rose-700' : 'text-emerald-700'
                              }`}
                            >
                              {formatMoney(s?.availableToSpend || 0, currency)}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: EASY ADD ENTRY FORM (FAST MONEY IN / MONEY OUT) */}
      {tab === 'record' && (
        <form onSubmit={handleRecordTx} className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setTxType('in');
                setTxCategory(DEFAULT_INCOME_CATEGORIES[0]);
              }}
              className={`py-2.5 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                txType === 'in'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              + Money In (Income)
            </button>
            <button
              type="button"
              onClick={() => {
                setTxType('out');
                setTxCategory(DEFAULT_EXPENSE_CATEGORIES[0]);
              }}
              className={`py-2.5 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                txType === 'out'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              − Money Out (Expense)
            </button>
          </div>

          {/* Big Friendly Amount Input + Quick-Add Chips */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-800">
              How much? ({currency})
            </label>
            <input
              type="number"
              step="any"
              min="0.01"
              required
              placeholder="0"
              value={txAmount}
              onChange={(e) => setTxAmount(e.target.value)}
              className="w-full text-xl font-bold font-mono tabular-nums border border-slate-300 rounded-xl px-3.5 py-3 outline-none focus:border-slate-900 bg-slate-50/50"
            />
            <div className="flex flex-wrap gap-1.5">
              {(currency === 'USD' || currency === 'EUR' || currency === 'GBP'
                ? [10, 50, 100, 500]
                : [5000, 10000, 50000, 100000]
              ).map((bump) => (
                <button
                  key={bump}
                  type="button"
                  onClick={() => setTxAmount(String((Number(txAmount) || 0) + bump))}
                  className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-mono font-semibold cursor-pointer"
                >
                  +{bump >= 1000 ? `${bump / 1000}k` : bump}
                </button>
              ))}
              {txAmount && (
                <button
                  type="button"
                  onClick={() => setTxAmount('')}
                  className="px-2.5 py-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* One-Tap Category Chips */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-800">
              What was it for?
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(txType === 'in' ? DEFAULT_INCOME_CATEGORIES : DEFAULT_EXPENSE_CATEGORIES).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setTxCategory(cat)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-semibold cursor-pointer border transition-colors ${
                      txCategory === cat
                        ? txType === 'in'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-rose-600 text-white border-rose-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {cat}
                  </button>
                )
              )}
            </div>
            <input
              type="text"
              value={txCategory}
              onChange={(e) => setTxCategory(e.target.value)}
              required
              placeholder="Or type a custom category..."
              className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 outline-none focus:border-slate-900"
            />
          </div>

          {/* Account + Short Note */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Account
              </label>
              <select
                value={txAccountId}
                onChange={(e) => setTxAccountId(e.target.value)}
                required
                className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2.5 bg-white"
              >
                <option value="">Choose account...</option>
                {snap.accounts
                  .filter((a) => !a.archived)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({formatMoney(balances[a.id]?.availableToSpend || 0, currency)})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Note / Who (Optional)
              </label>
              <input
                type="text"
                placeholder={txType === 'in' ? 'e.g. Client order, invoice...' : 'e.g. Shop supplies, lunch...'}
                value={txNote}
                onChange={(e) => setTxNote(e.target.value)}
                className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2.5 outline-none focus:border-slate-900"
              />
            </div>
          </div>

          {/* Live Budget Check Preview */}
          {txType === 'out' && selectedBudgetPreview && (
            <div
              className={`p-2.5 rounded-lg border text-xs ${
                selectedBudgetPreview.spent + parsedTxAmt > selectedBudgetPreview.budget.limitAmount
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <div className="flex justify-between font-semibold">
                <span>Budget Check: {selectedBudgetPreview.budget.category}</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(selectedBudgetPreview.spent + parsedTxAmt, currency)} /{' '}
                  {formatMoney(selectedBudgetPreview.budget.limitAmount, currency)}
                </span>
              </div>
            </div>
          )}

          {requiresApprovalGate && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs p-2.5 rounded-lg">
              Above the {formatMoney(snap.config.approvalThreshold, currency)} threshold — this entry will save as <strong>Pending Approval</strong> until a manager signs off.
            </div>
          )}

          {/* Collapsible Advanced / Receipt Details */}
          <div>
            <button
              type="button"
              onClick={() => setShowMoreEntryFields((s) => !s)}
              className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer flex items-center gap-1"
            >
              <span>{showMoreEntryFields ? '▾ Hide extra details' : '▸ Add receipt ID, status, or budget line (optional)'}</span>
            </button>

            {showMoreEntryFields && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5 mt-2 border-t border-slate-100">
                {txType === 'in' ? (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Income Type
                    </label>
                    <select
                      value={txInflowClass}
                      onChange={(e) => {
                        const next = e.target.value as LedgerInflowClass;
                        setTxInflowClass(next);
                        if (next === 'capital_equity') setTxCategory('Owner Capital / Equity');
                        else if (next === 'loan_liability') setTxCategory('Loan / Financing');
                        else if (next === 'sales') setTxCategory('Sales Revenue');
                      }}
                      className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                    >
                      <option value="sales">Customer Sale / Income</option>
                      <option value="capital_equity">Owner Capital / Equity (Not Profit)</option>
                      <option value="loan_liability">Loan / Liability (Not Profit)</option>
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Budget Line
                    </label>
                    <select
                      value={txBudgetId}
                      onChange={(e) => {
                        setTxBudgetId(e.target.value);
                        const b = snap.budgets.find((x) => x.id === e.target.value);
                        if (b) setTxCategory(b.category);
                      }}
                      className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                    >
                      <option value="">Auto-match by category</option>
                      {snap.budgets.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.category} ({b.period} · Limit {formatMoney(b.limitAmount, currency)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Status
                  </label>
                  <select
                    value={requiresApprovalGate ? 'pending_approval' : txStatus}
                    disabled={requiresApprovalGate}
                    onChange={(e) => setTxStatus(e.target.value as 'cleared' | 'pending')}
                    className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white disabled:opacity-60"
                  >
                    <option value="cleared">Cleared (Paid / Received)</option>
                    <option value="pending">Pending</option>
                    {requiresApprovalGate && <option value="pending_approval">Pending Approval</option>}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Reference / Receipt ID
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. MOMO-8421"
                    value={txReference}
                    onChange={(e) => setTxReference(e.target.value)}
                    className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Receipt Link
                  </label>
                  <input
                    type="text"
                    placeholder="Optional receipt ref or URL"
                    value={txReceiptUrl}
                    onChange={(e) => setTxReceiptUrl(e.target.value)}
                    className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={busy || snap.accounts.length === 0}
            className={`w-full py-3 text-xs font-bold text-white rounded-xl cursor-pointer disabled:opacity-50 transition-colors ${
              txType === 'in'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {busy
              ? 'Saving...'
              : requiresApprovalGate
              ? 'Submit for Approval'
              : txType === 'in'
              ? 'Save Money In'
              : 'Save Expense'}
          </button>
        </form>
      )}

      {/* TAB 3: EXCEL-STYLE LEDGER SHEET */}
      {tab === 'ledger' && (
        <div className="space-y-2.5">
          {/* Excel Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl p-2.5 flex flex-wrap items-center gap-2">
            <input
              type="search"
              placeholder="Filter ref, category, account..."
              value={ledgerSearch}
              onChange={(e) => setLedgerSearch(e.target.value)}
              className="flex-1 min-w-[150px] text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 outline-none"
            />
            <select
              value={ledgerTypeFilter}
              onChange={(e) => setLedgerTypeFilter(e.target.value as 'all' | 'in' | 'out')}
              className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
            >
              <option value="all">All Entries</option>
              <option value="in">Money In</option>
              <option value="out">Expenses</option>
            </select>
            <select
              value={ledgerStatusFilter}
              onChange={(e) => setLedgerStatusFilter(e.target.value as 'all' | LedgerTxStatus)}
              className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
            >
              <option value="all">All Status</option>
              <option value="cleared">Cleared</option>
              <option value="pending">Pending</option>
              <option value="pending_approval">Approval</option>
              <option value="void">Void</option>
            </select>
            <select
              value={ledgerAccountFilter}
              onChange={(e) => setLedgerAccountFilter(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
            >
              <option value="all">All Wallets</option>
              {snap.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap"
            >
              Export CSV
            </button>
            {onExportToSheets && (
              <button
                type="button"
                onClick={handleOpenInSheets}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer whitespace-nowrap"
              >
                Open in Sheets
              </button>
            )}
          </div>

          {/* Material You Virtualized Spreadsheet Engine (Matches Screen Recording Exactly) */}
          <SageSheetsEngine
            workbook={ledgerWorkbook}
            onChangeWorkbook={(nextWb) => {
              if (nextWb.theme && nextWb.theme !== ledgerTheme) {
                setLedgerTheme(nextWb.theme);
              }
            }}
            readOnly
            fullScreen={ledgerFullScreen}
            onRequestExpand={() => setLedgerFullScreen(true)}
            onCloseFullScreen={() => setLedgerFullScreen(false)}
            authorName={currentMember.fullName}
            defaultCurrency={`${currency} `}
            embeddedHeight={460}
            renderContextBar={({ activeSheet: sh, selectedRow }) => {
              if (sh.id !== 'sc_ledger') return null;
              const txIdx = selectedRow - 1;
              const tx = txIdx >= 0 && txIdx < filteredLedger.length ? filteredLedger[txIdx] : null;
              if (!tx) {
                return (
                  <div className="px-3 py-1.5 text-[11px] flex items-center justify-between border-b bg-[#2B211D] text-[#C7B6AC] border-[#3C302A]">
                    <span>Append-only ledger · Tap any transaction row to Approve or Void</span>
                    <span className="font-mono text-[#F2B8A0]">
                      Net {formatMoney(ledgerTotals.net, currency)}
                    </span>
                  </div>
                );
              }
              return (
                <div className="px-3 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2 border-b bg-[#2B211D] text-[#F3E6DE] border-[#3C302A]">
                  <span className="truncate">
                    <strong className="font-mono text-[#F2B8A0]">{tx.reference}</strong> · {tx.category} ({tx.status.replace('_', ' ')})
                  </span>
                  {tx.status !== 'void' && !tx.isReversal ? (
                    <div className="flex items-center gap-2 shrink-0">
                      {tx.status === 'pending_approval' && canApprove && (
                        <button
                          type="button"
                          onClick={() => void handleApproveTx(tx)}
                          className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F2B8A0] text-[#3A1F14] cursor-pointer"
                        >
                          Approve
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setVoidTarget(tx);
                          setVoidReason('');
                        }}
                        className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-900/70 text-rose-100 cursor-pointer"
                      >
                        Void / Reverse
                      </button>
                    </div>
                  ) : (
                    <span className="text-[10px] opacity-70">{tx.isReversal ? 'Reversal entry' : 'Voided'}</span>
                  )}
                </div>
              );
            }}
          />
        </div>
      )}

      {/* TAB 4: WALLETS & VIRTUAL VAULTS */}
      {tab === 'wallets' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateAccount} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="text-xs font-bold text-slate-900">Create Wallet or Reserved Vault</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                placeholder="Name (e.g. MTN MoMo, Tax Vault)"
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
              />
              <select
                value={accType}
                onChange={(e) => setAccType(e.target.value as LedgerAccountType)}
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
              >
                <option value="cash">Cash Drawer</option>
                <option value="mobile_money">Mobile Money</option>
                <option value="bank">Bank Account</option>
                <option value="vault">Virtual Vault / Envelope</option>
              </select>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="Opening balance"
                value={accOpening}
                onChange={(e) => setAccOpening(e.target.value)}
                className="text-xs font-mono tabular-nums border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
              />
            </div>

            {accType === 'vault' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={accParentId}
                  onChange={(e) => setAccParentId(e.target.value)}
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  <option value="">Standalone vault (no linked wallet)</option>
                  {realWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      Reserve inside: {w.name}
                    </option>
                  ))}
                </select>
                <div className="text-[11px] text-slate-500 flex items-center">
                  Linked savings reserve for this account
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                Add Account
              </button>
              {snap.accounts.length === 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLoadStarterSetup()}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Load Starter Set
                </button>
              )}
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {snap.accounts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No wallets configured yet.</div>
            ) : (
              snap.accounts.map((acc) => {
                const s = balances[acc.id];
                const parent = acc.parentAccountId ? accountMap.get(acc.parentAccountId) : undefined;
                return (
                  <div key={acc.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900">{acc.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {ACCOUNT_TYPE_LABELS[acc.type]}
                        {parent ? ` · Linked to ${parent.name}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="font-bold text-slate-900">{formatMoney(s?.balance || 0, currency)}</div>
                      {acc.type !== 'vault' && (s?.reservedInVaults || 0) > 0 && (
                        <div className="text-[10px] text-emerald-700">
                          {formatMoney(s?.availableToSpend || 0, currency)} available
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 5: BUDGETS & CREDIT INVOICES */}
      {tab === 'budgets' && (
        <div className="space-y-4">
          {/* Stamped Budgets */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="text-xs font-bold text-slate-900">Expense Budgets</div>
            <form onSubmit={handleCreateBudget} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input
                list="sage-bud-cats"
                required
                placeholder="Category"
                value={budCategory}
                onChange={(e) => setBudCategory(e.target.value)}
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
              />
              <datalist id="sage-bud-cats">
                {DEFAULT_EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              <input
                type="text"
                placeholder="Period (YYYY-MM)"
                value={budPeriod}
                onChange={(e) => setBudPeriod(e.target.value)}
                className="text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
              />
              <input
                type="number"
                required
                min="1"
                placeholder={`Limit (${currency})`}
                value={budLimit}
                onChange={(e) => setBudLimit(e.target.value)}
                className="text-xs font-mono tabular-nums border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                Save Budget
              </button>
            </form>

            {budgetUsages.length > 0 && (
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                {budgetUsages.map((u) => (
                  <div key={u.budget.id} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {u.budget.category} <span className="text-slate-400 font-normal">· {u.budget.period}</span>
                      </span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          u.alertState === 'over'
                            ? 'text-rose-700'
                            : u.alertState === 'warning'
                            ? 'text-amber-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {formatMoney(u.spent, currency)} / {formatMoney(u.budget.limitAmount, currency)} ({u.pctUsed}%)
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          u.alertState === 'over'
                            ? 'bg-rose-600'
                            : u.alertState === 'warning'
                            ? 'bg-amber-500'
                            : 'bg-emerald-600'
                        }`}
                        style={{ width: `${Math.min(100, u.pctUsed)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Credit Invoices & Partial Payments */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="text-xs font-bold text-slate-900">
              Credit Invoices &amp; Partial Payments (Balance Due = Total − Paid)
            </div>
            <form onSubmit={handleCreateInvoice} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                placeholder="Customer name"
                value={invCustomer}
                onChange={(e) => setInvCustomer(e.target.value)}
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
              />
              <input
                type="number"
                required
                min="1"
                step="any"
                placeholder={`Total (${currency})`}
                value={invTotal}
                onChange={(e) => setInvTotal(e.target.value)}
                className="text-xs font-mono tabular-nums border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
              />
              <select
                value={invAccountId}
                onChange={(e) => setInvAccountId(e.target.value)}
                required
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
              >
                <option value="">Target wallet...</option>
                {realWallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Invoice # (optional)"
                value={invNumber}
                onChange={(e) => setInvNumber(e.target.value)}
                className="text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
              />
              <input
                type="date"
                value={invDue}
                onChange={(e) => setInvDue(e.target.value)}
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
              />
              <button
                type="submit"
                disabled={busy || realWallets.length === 0}
                className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                Create Invoice
              </button>
            </form>

            {snap.invoices.length > 0 && (
              <div className="divide-y divide-slate-100 border-t border-slate-100 pt-1">
                {snap.invoices.map((inv) => {
                  const due = Math.max(0, inv.totalAmount - inv.paidAmount);
                  return (
                    <div key={inv.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {inv.invoiceNumber} · {inv.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Status: {inv.status.toUpperCase()} · Paid {formatMoney(inv.paidAmount, currency)} of{' '}
                          {formatMoney(inv.totalAmount, currency)} · Due {inv.dueDate || '—'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono tabular-nums font-bold text-slate-900">
                          Bal: {formatMoney(due, currency)}
                        </span>
                        {inv.status !== 'paid' && inv.status !== 'void' && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayInvoice(inv);
                              setPayAmount(String(due));
                              setPayAccountId(inv.accountId);
                              setPayRef('');
                            }}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                          >
                            Record Payment
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: RECONCILIATION & ACCOUNTING RULES */}
      {tab === 'reconcile' && (
        <div className="space-y-4">
          <form onSubmit={handleReconcile} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="text-xs font-bold text-slate-900">
              Reconciliation Checkpoint (App vs. Actual Cash / Bank / MoMo)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Wallet</label>
                <select
                  value={recAccountId}
                  onChange={(e) => setRecAccountId(e.target.value)}
                  required
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  <option value="">Choose wallet...</option>
                  {snap.accounts
                    .filter((a) => !a.archived)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} (Book: {formatMoney(balances[a.id]?.balance || 0, currency)})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Actual Counted / Statement Balance ({currency})
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="Actual balance"
                  value={recActual}
                  onChange={(e) => setRecActual(e.target.value)}
                  className="w-full text-xs font-mono tabular-nums border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
                />
              </div>
            </div>

            {recVariancePreview !== null && (
              <div
                className={`px-3 py-2 rounded-lg text-xs border font-mono tabular-nums ${
                  Math.abs(recVariancePreview) < 0.01
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                Book: {formatMoney(recBookBal, currency)} · Variance: {formatMoney(recVariancePreview, currency)}
                {Math.abs(recVariancePreview) >= 0.01 ? ' (Will post an Adjustment entry)' : ' (Exact match)'}
              </div>
            )}

            <input
              type="text"
              placeholder="Checkpoint note (e.g. Friday MoMo statement check)"
              value={recNote}
              onChange={(e) => setRecNote(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
            />
            <button
              type="submit"
              disabled={busy || !recAccountId || !canApprove}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {canApprove ? 'Save Reconciliation Checkpoint' : 'Admin / Manager Role Required'}
            </button>
          </form>

          {snap.reconciliations.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs">
              <div className="px-4 py-2.5 font-bold text-slate-900">Checkpoint History (Immutable)</div>
              {snap.reconciliations.map((rec) => (
                <div key={rec.id} className="px-4 py-2.5 flex flex-wrap justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {rec.accountName} · {rec.createdAt.slice(0, 10)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {rec.reconciledByName} · {rec.note}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums text-right">
                    <div className={rec.variance === 0 ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                      Var: {formatMoney(rec.variance, currency)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Actual {formatMoney(rec.actualBalance, currency)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Company Accounting Rules */}
          <form onSubmit={handleSaveConfig} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="text-xs font-bold text-slate-900">Company Accounting Rules</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Base Currency</label>
                <select
                  value={cfgCurrency}
                  onChange={(e) => setCfgCurrency(e.target.value as AccountingCurrency)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Approval Threshold ({cfgCurrency})
                </label>
                <input
                  type="number"
                  min="0"
                  value={cfgThreshold}
                  onChange={(e) => setCfgThreshold(e.target.value)}
                  className="w-full text-xs font-mono tabular-nums border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Fiscal Start Day</label>
                <input
                  type="number"
                  min="1"
                  max="28"
                  value={cfgFiscalDay}
                  onChange={(e) => setCfgFiscalDay(e.target.value)}
                  className="w-full text-xs font-mono tabular-nums border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
                />
              </div>
            </div>
            <div className="text-[11px] text-slate-500">
              All income and expense entries feed directly into Money Analysis and your Ledger Sheet.
            </div>
            <button
              type="submit"
              disabled={busy || !canApprove}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              Save Rules
            </button>
          </form>
        </div>
      )}

      {/* INLINE MODAL: VOID / REVERSE TRANSACTION */}
      {voidTarget && (
        <div className="fixed inset-0 z-[260] bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmVoid}
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-4 space-y-3"
          >
            <div className="text-sm font-bold text-slate-900">Void &amp; Reverse Entry</div>
            <p className="text-xs text-slate-600">
              Old ledger rows are never deleted. This marks <strong>{voidTarget.reference}</strong> ({formatMoney(voidTarget.amount, currency)}) as Void and appends an offsetting Reversal entry.
            </p>
            <textarea
              rows={2}
              required
              placeholder="Mandatory audit reason (e.g. duplicate receipt, wrong wallet)..."
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setVoidTarget(null);
                  setVoidReason('');
                }}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
              >
                Void &amp; Append Reversal
              </button>
            </div>
          </form>
        </div>
      )}

      {/* INLINE MODAL: RECORD PARTIAL / FULL INVOICE PAYMENT */}
      {payInvoice && (
        <div className="fixed inset-0 z-[260] bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordInvoicePayment}
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-4 space-y-3"
          >
            <div className="text-sm font-bold text-slate-900">
              Record Payment · {payInvoice.invoiceNumber}
            </div>
            <div className="text-xs text-slate-600">
              Customer: <strong>{payInvoice.customerName}</strong> · Balance Due:{' '}
              <span className="font-mono font-bold">
                {formatMoney(Math.max(0, payInvoice.totalAmount - payInvoice.paidAmount), currency)}
              </span>
            </div>
            <input
              type="number"
              required
              step="any"
              min="0.01"
              max={Math.max(0, payInvoice.totalAmount - payInvoice.paidAmount)}
              placeholder={`Payment amount (${currency})`}
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className="w-full text-xs font-mono tabular-nums border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
            />
            <select
              value={payAccountId}
              onChange={(e) => setPayAccountId(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
            >
              {realWallets.map((w) => (
                <option key={w.id} value={w.id}>
                  Deposit into: {w.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Payment reference (optional)"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayInvoice(null)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
              >
                Save Payment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
