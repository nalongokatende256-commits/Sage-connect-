import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  AccountingConfig,
  AccountingCurrency,
  BudgetLine,
  InvoiceRecord,
  InvoiceStatus,
  LedgerAccount,
  LedgerAccountType,
  LedgerInflowClass,
  LedgerTransaction,
  LedgerTxStatus,
  LedgerTxType,
  ReconciliationCheckpoint,
  SageCountSnapshot,
} from './types';

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
}

function stripUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function tsToIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
}

export const DEFAULT_EXPENSE_CATEGORIES = [
  'Stock / Inventory',
  'Transport & Fuel',
  'Rent & Utilities',
  'Payroll & Wages',
  'Marketing & Ads',
  'Office & Supplies',
  'Taxes & Compliance',
  'Maintenance',
  'Bank / MoMo Fees',
  'Other Expense',
];

export const DEFAULT_INCOME_CATEGORIES = [
  'Sales Revenue',
  'Service Income',
  'Invoice Collection',
  'Owner Capital / Equity',
  'Loan / Financing',
  'Other Income',
];

export function defaultAccountingConfig(orgId: string): AccountingConfig {
  return {
    orgId,
    baseCurrency: 'UGX',
    fiscalStartDay: 1,
    approvalThreshold: 500000,
    autoSplitEnabled: true,
  };
}

export function formatMoney(amount: number, currency: AccountingCurrency = 'UGX'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const zeroDec = currency === 'UGX' || currency === 'TZS' || currency === 'KES';
  const formatted = Math.abs(safe).toLocaleString(undefined, {
    minimumFractionDigits: zeroDec ? 0 : 2,
    maximumFractionDigits: zeroDec ? 0 : 2,
  });
  return `${safe < 0 ? '-' : ''}${currency} ${formatted}`;
}

export function currentBudgetPeriod(): string {
  return new Date().toISOString().slice(0, 7); // YYYY-MM
}

// ---------- PURE ACCOUNTING MATH ENGINE (ONE SOURCE OF TRUTH) ----------

export interface AccountBalanceSummary {
  account: LedgerAccount;
  balance: number; // Opening + cleared IN - cleared OUT - transfers out + transfers in
  pendingIn: number;
  pendingOut: number;
  reservedInVaults: number; // Sum of child virtual vaults tied to this real wallet
  availableToSpend: number; // balance - reservedInVaults (for real wallets)
}

export function computeAccountBalances(
  accounts: LedgerAccount[],
  transactions: LedgerTransaction[]
): Record<string, AccountBalanceSummary> {
  const map: Record<string, AccountBalanceSummary> = {};
  for (const acc of accounts) {
    map[acc.id] = {
      account: acc,
      balance: Number(acc.openingBalance) || 0,
      pendingIn: 0,
      pendingOut: 0,
      reservedInVaults: 0,
      availableToSpend: Number(acc.openingBalance) || 0,
    };
  }

  for (const tx of transactions) {
    // Only cleared transactions affect real balance; reversals are cleared entries that offset voided ones
    // Voided originals still remain cleared-reversed? NO — when we void a cleared tx we mark original 'void' AND post a reversal tx OR keep original out of cleared?
    // CAREFUL: To prevent double-reversing, voided transactions with status === 'void' are EXCLUDED from balance,
    // while standalone reversal entries (isReversal === true) are logged as an explicit audit record with status === 'cleared'
    // ONLY IF we kept original in balance — wait! Let's make sure the math is 100% EXACT:
    // Approach: Keep the original tx status='void' (audit stamped) AND do NOT count voided tx OR its reversal tx in net balance,
    // OR count BOTH original + reversal (which sum to 0). Excluding both (tx.status === 'void' || tx.isReversal) guarantees
    // exact balance even if a reversal is later inspected, AND handles voiding pending items cleanly!
    if (tx.status === 'void' || tx.isReversal) continue;

    const amt = Number(tx.amount) || 0;
    const src = map[tx.accountId];
    const dst = tx.toAccountId ? map[tx.toAccountId] : undefined;

    if (tx.status === 'cleared') {
      if (tx.type === 'in') {
        if (src) src.balance += amt;
      } else if (tx.type === 'out') {
        if (src) src.balance -= amt;
      } else if (tx.type === 'transfer') {
        if (src) src.balance -= amt;
        if (dst) dst.balance += amt;
      }
    } else if (tx.status === 'pending' || tx.status === 'pending_approval') {
      if (tx.type === 'in' && src) src.pendingIn += amt;
      if (tx.type === 'out' && src) src.pendingOut += amt;
      if (tx.type === 'transfer') {
        if (src) src.pendingOut += amt;
        if (dst) dst.pendingIn += amt;
      }
    }
  }

  // Reserve virtual vault balances against their linked real wallet
  for (const acc of accounts) {
    if (acc.type === 'vault' && acc.parentAccountId && map[acc.parentAccountId]) {
      const vaultBal = Math.max(0, map[acc.id]?.balance || 0);
      map[acc.parentAccountId].reservedInVaults += vaultBal;
    }
  }

  for (const id of Object.keys(map)) {
    const s = map[id];
    s.availableToSpend =
      s.account.type === 'vault' ? s.balance : s.balance - s.reservedInVaults;
  }

  return map;
}

export interface BudgetUsageSummary {
  budget: BudgetLine;
  spent: number;
  pending: number;
  remaining: number;
  pctUsed: number;
  alertState: 'ok' | 'warning' | 'over';
}

export function computeBudgetUsage(
  budgets: BudgetLine[],
  transactions: LedgerTransaction[]
): BudgetUsageSummary[] {
  return budgets.map((budget) => {
    let spent = 0;
    let pending = 0;
    for (const tx of transactions) {
      if (tx.status === 'void' || tx.isReversal) continue;
      if (tx.type !== 'out') continue; // Transfers NEVER count as expense!
      const matchesBudget =
        tx.budgetId === budget.id ||
        (!tx.budgetId && tx.category.toLowerCase() === budget.category.toLowerCase());
      if (!matchesBudget) continue;
      const amt = Number(tx.amount) || 0;
      if (tx.status === 'cleared') spent += amt;
      else if (tx.status === 'pending' || tx.status === 'pending_approval') pending += amt;
    }
    const limitAmt = Math.max(0.01, Number(budget.limitAmount) || 0.01);
    const pctUsed = Math.round((spent / limitAmt) * 100);
    const remaining = budget.limitAmount - spent;
    const alertState = pctUsed >= 100 ? 'over' : pctUsed >= budget.alertPct ? 'warning' : 'ok';
    return { budget, spent, pending, remaining, pctUsed, alertState };
  });
}

export interface ProfitAndLossSummary {
  salesRevenue: number; // ONLY sales + invoice_payment (never loans, never capital, never transfers!)
  fundingEquity: number; // capital_equity + loan_liability
  otherInflows: number; // adjustment inflows
  operatingExpenses: number; // ONLY cleared 'out' transactions (never transfers!)
  netProfit: number; // salesRevenue - operatingExpenses
  pendingReceivables: number; // Unpaid portion of active invoices
  pendingApprovalsCount: number;
  pendingApprovalsTotal: number;
  totalCashOnHand: number; // Sum of non-vault wallet balances
  totalReservedVaults: number; // Sum of vault balances
  totalAvailableToSpend: number;
  internalTransfersTotal: number; // Audit info only — excluded from P&L
}

export function computeProfitAndLoss(
  accounts: LedgerAccount[],
  transactions: LedgerTransaction[],
  invoices: InvoiceRecord[]
): ProfitAndLossSummary {
  let salesRevenue = 0;
  let fundingEquity = 0;
  let otherInflows = 0;
  let operatingExpenses = 0;
  let internalTransfersTotal = 0;
  let pendingApprovalsCount = 0;
  let pendingApprovalsTotal = 0;

  for (const tx of transactions) {
    if (tx.status === 'void' || tx.isReversal) continue;
    const amt = Number(tx.amount) || 0;

    if (tx.status === 'pending_approval') {
      pendingApprovalsCount += 1;
      pendingApprovalsTotal += amt;
      continue;
    }
    if (tx.status !== 'cleared') continue;

    if (tx.type === 'transfer') {
      internalTransfersTotal += amt;
      continue; // GOLDEN RULE: transfers NEVER affect revenue or expense!
    }

    if (tx.type === 'in') {
      if (tx.inflowClass === 'capital_equity' || tx.inflowClass === 'loan_liability') {
        fundingEquity += amt;
      } else if (tx.inflowClass === 'adjustment') {
        otherInflows += amt;
      } else {
        salesRevenue += amt;
      }
    } else if (tx.type === 'out') {
      operatingExpenses += amt;
    }
  }

  let pendingReceivables = 0;
  for (const inv of invoices) {
    if (inv.status === 'void' || inv.status === 'paid') continue;
    pendingReceivables += Math.max(0, (Number(inv.totalAmount) || 0) - (Number(inv.paidAmount) || 0));
  }

  const balMap = computeAccountBalances(accounts, transactions);
  let totalCashOnHand = 0;
  let totalReservedVaults = 0;
  for (const acc of accounts) {
    if (acc.archived) continue;
    const b = balMap[acc.id]?.balance || 0;
    if (acc.type === 'vault') totalReservedVaults += b;
    else totalCashOnHand += b;
  }

  return {
    salesRevenue,
    fundingEquity,
    otherInflows,
    operatingExpenses,
    netProfit: salesRevenue - operatingExpenses,
    pendingReceivables,
    pendingApprovalsCount,
    pendingApprovalsTotal,
    totalCashOnHand,
    totalReservedVaults,
    totalAvailableToSpend: totalCashOnHand - totalReservedVaults,
    internalTransfersTotal,
  };
}

// ---------- LOCAL GUEST STORAGE FALLBACK ----------

function guestStorageKey(orgId: string): string {
  return `sage_count_guest_${orgId}`;
}

export function loadGuestSageCount(orgId: string): SageCountSnapshot {
  try {
    const raw = localStorage.getItem(guestStorageKey(orgId));
    if (raw) {
      const parsed = JSON.parse(raw) as SageCountSnapshot;
      if (parsed && Array.isArray(parsed.accounts) && Array.isArray(parsed.transactions)) {
        return {
          config: parsed.config || defaultAccountingConfig(orgId),
          accounts: parsed.accounts,
          budgets: Array.isArray(parsed.budgets) ? parsed.budgets : [],
          invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
          transactions: parsed.transactions,
          reconciliations: Array.isArray(parsed.reconciliations) ? parsed.reconciliations : [],
        };
      }
    }
  } catch {
    // fallback below
  }
  return {
    config: defaultAccountingConfig(orgId),
    accounts: [],
    budgets: [],
    invoices: [],
    transactions: [],
    reconciliations: [],
  };
}

export function saveGuestSageCount(orgId: string, snap: SageCountSnapshot): void {
  try {
    localStorage.setItem(guestStorageKey(orgId), JSON.stringify(snap));
  } catch {
    // ignore storage quota errors
  }
}

// ---------- FIRESTORE MULTI-TENANT OPERATIONS ----------

export async function loadSageCountSnapshot(orgId: string): Promise<SageCountSnapshot> {
  if (!orgId) {
    return {
      config: defaultAccountingConfig('local'),
      accounts: [],
      budgets: [],
      invoices: [],
      transactions: [],
      reconciliations: [],
    };
  }
  const basePath = `orgs/${orgId}`;
  try {
    const [cfgSnap, accSnap, budSnap, invSnap, txSnap, recSnap] = await Promise.all([
      getDoc(doc(db, 'orgs', orgId, 'accountingConfig', 'settings')),
      getDocs(query(collection(db, 'orgs', orgId, 'accounts'), limit(100))),
      getDocs(query(collection(db, 'orgs', orgId, 'budgets'), limit(100))),
      getDocs(query(collection(db, 'orgs', orgId, 'invoices'), orderBy('createdAt', 'desc'), limit(150))),
      getDocs(query(collection(db, 'orgs', orgId, 'transactions'), orderBy('createdAt', 'desc'), limit(300))),
      getDocs(query(collection(db, 'orgs', orgId, 'reconciliations'), orderBy('createdAt', 'desc'), limit(100))),
    ]);

    const config: AccountingConfig = cfgSnap.exists()
      ? {
          orgId,
          baseCurrency: (cfgSnap.data().baseCurrency as AccountingCurrency) || 'UGX',
          fiscalStartDay: Number(cfgSnap.data().fiscalStartDay || 1),
          approvalThreshold: Number(cfgSnap.data().approvalThreshold ?? 500000),
          autoSplitEnabled: Boolean(cfgSnap.data().autoSplitEnabled ?? true),
          updatedAt: tsToIso(cfgSnap.data().updatedAt),
        }
      : defaultAccountingConfig(orgId);

    const accounts: LedgerAccount[] = accSnap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        orgId: String(x.orgId || orgId),
        name: String(x.name || 'Account'),
        type: (x.type as LedgerAccountType) || 'cash',
        openingBalance: Number(x.openingBalance || 0),
        parentAccountId: x.parentAccountId ? String(x.parentAccountId) : undefined,
        autoSplitPct: x.autoSplitPct !== undefined ? Number(x.autoSplitPct) : undefined,
        archived: Boolean(x.archived),
        createdBy: String(x.createdBy || ''),
        createdAt: tsToIso(x.createdAt),
        updatedAt: x.updatedAt ? tsToIso(x.updatedAt) : undefined,
      };
    });

    const budgets: BudgetLine[] = budSnap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        orgId: String(x.orgId || orgId),
        category: String(x.category || 'General'),
        period: String(x.period || currentBudgetPeriod()),
        limitAmount: Number(x.limitAmount || 0),
        alertPct: Number(x.alertPct || 80),
        createdBy: String(x.createdBy || ''),
        createdAt: tsToIso(x.createdAt),
        updatedAt: x.updatedAt ? tsToIso(x.updatedAt) : undefined,
      };
    });

    const invoices: InvoiceRecord[] = invSnap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        orgId: String(x.orgId || orgId),
        invoiceNumber: String(x.invoiceNumber || d.id),
        customerName: String(x.customerName || 'Customer'),
        description: String(x.description || ''),
        accountId: String(x.accountId || ''),
        category: String(x.category || 'Sales Revenue'),
        totalAmount: Number(x.totalAmount || 0),
        paidAmount: Number(x.paidAmount || 0),
        dueDate: String(x.dueDate || ''),
        status: (x.status as InvoiceStatus) || 'unpaid',
        voidReason: x.voidReason ? String(x.voidReason) : undefined,
        voidedBy: x.voidedBy ? String(x.voidedBy) : undefined,
        createdBy: String(x.createdBy || ''),
        createdByName: String(x.createdByName || 'Member'),
        createdAt: tsToIso(x.createdAt),
        updatedAt: x.updatedAt ? tsToIso(x.updatedAt) : undefined,
      };
    });

    const transactions: LedgerTransaction[] = txSnap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        orgId: String(x.orgId || orgId),
        accountId: String(x.accountId || ''),
        toAccountId: x.toAccountId ? String(x.toAccountId) : undefined,
        type: (x.type as LedgerTxType) || 'out',
        inflowClass: x.inflowClass as LedgerInflowClass | undefined,
        amount: Number(x.amount || 0),
        category: String(x.category || 'General'),
        budgetId: x.budgetId ? String(x.budgetId) : undefined,
        invoiceId: x.invoiceId ? String(x.invoiceId) : undefined,
        status: (x.status as LedgerTxStatus) || 'cleared',
        reference: String(x.reference || ''),
        receiptUrl: x.receiptUrl ? String(x.receiptUrl) : undefined,
        note: x.note ? String(x.note) : undefined,
        isReversal: Boolean(x.isReversal),
        reversesTxId: x.reversesTxId ? String(x.reversesTxId) : undefined,
        voidedByTxId: x.voidedByTxId ? String(x.voidedByTxId) : undefined,
        voidReason: x.voidReason ? String(x.voidReason) : undefined,
        voidedBy: x.voidedBy ? String(x.voidedBy) : undefined,
        approvedBy: x.approvedBy ? String(x.approvedBy) : undefined,
        approvedByName: x.approvedByName ? String(x.approvedByName) : undefined,
        createdBy: String(x.createdBy || ''),
        createdByName: String(x.createdByName || 'Member'),
        createdAt: tsToIso(x.createdAt),
        updatedAt: x.updatedAt ? tsToIso(x.updatedAt) : undefined,
      };
    });

    const reconciliations: ReconciliationCheckpoint[] = recSnap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        orgId: String(x.orgId || orgId),
        accountId: String(x.accountId || ''),
        accountName: String(x.accountName || 'Account'),
        bookBalance: Number(x.bookBalance || 0),
        actualBalance: Number(x.actualBalance || 0),
        variance: Number(x.variance || 0),
        adjustmentTxId: x.adjustmentTxId ? String(x.adjustmentTxId) : undefined,
        note: String(x.note || ''),
        reconciledBy: String(x.reconciledBy || ''),
        reconciledByName: String(x.reconciledByName || 'Member'),
        createdAt: tsToIso(x.createdAt),
      };
    });

    return { config, accounts, budgets, invoices, transactions, reconciliations };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, basePath);
  }
}

export async function saveAccountingConfigInFirestore(
  orgId: string,
  config: Pick<AccountingConfig, 'baseCurrency' | 'fiscalStartDay' | 'approvalThreshold' | 'autoSplitEnabled'>
): Promise<void> {
  const path = `orgs/${orgId}/accountingConfig/settings`;
  try {
    await setDoc(doc(db, 'orgs', orgId, 'accountingConfig', 'settings'), {
      orgId,
      baseCurrency: config.baseCurrency,
      fiscalStartDay: Math.min(28, Math.max(1, Math.round(config.fiscalStartDay))),
      approvalThreshold: Math.max(0, Number(config.approvalThreshold) || 0),
      autoSplitEnabled: Boolean(config.autoSplitEnabled),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createLedgerAccountInFirestore(
  user: User,
  orgId: string,
  input: {
    name: string;
    type: LedgerAccountType;
    openingBalance: number;
    parentAccountId?: string;
    autoSplitPct?: number;
  }
): Promise<string> {
  const id = makeSafeId('acc');
  const path = `orgs/${orgId}/accounts/${id}`;
  try {
    const payload = stripUndefined({
      id,
      orgId,
      name: input.name.trim().slice(0, 80),
      type: input.type,
      openingBalance: Math.max(0, Number(input.openingBalance) || 0),
      parentAccountId: input.type === 'vault' && input.parentAccountId ? input.parentAccountId : undefined,
      autoSplitPct:
        input.type === 'vault' && input.autoSplitPct !== undefined
          ? Math.min(100, Math.max(0, Number(input.autoSplitPct) || 0))
          : undefined,
      archived: false,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'orgs', orgId, 'accounts', id), payload);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function seedStarterAccountsInFirestore(user: User, orgId: string): Promise<void> {
  const cashId = makeSafeId('acc_cash');
  const momoId = makeSafeId('acc_momo');
  const bankId = makeSafeId('acc_bank');
  const taxId = makeSafeId('acc_vault_tax');
  const restockId = makeSafeId('acc_vault_stock');
  const batch = writeBatch(db);
  const path = `orgs/${orgId}/accounts`;
  const rows: Record<string, unknown>[] = [
    { id: cashId, orgId, name: 'Cash Drawer', type: 'cash', openingBalance: 0, archived: false, createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
    { id: momoId, orgId, name: 'Mobile Money', type: 'mobile_money', openingBalance: 0, archived: false, createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
    { id: bankId, orgId, name: 'Business Bank', type: 'bank', openingBalance: 0, archived: false, createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
    { id: taxId, orgId, name: 'Tax Reserve Vault', type: 'vault', openingBalance: 0, parentAccountId: bankId, autoSplitPct: 10, archived: false, createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
    { id: restockId, orgId, name: 'Restock Vault', type: 'vault', openingBalance: 0, parentAccountId: momoId, autoSplitPct: 50, archived: false, createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
  ];
  for (const r of rows) {
    batch.set(doc(db, 'orgs', orgId, 'accounts', String(r.id)), r);
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createBudgetLineInFirestore(
  user: User,
  orgId: string,
  input: { category: string; period: string; limitAmount: number; alertPct: number }
): Promise<string> {
  const id = makeSafeId('bud');
  const path = `orgs/${orgId}/budgets/${id}`;
  try {
    await setDoc(doc(db, 'orgs', orgId, 'budgets', id), {
      id,
      orgId,
      category: input.category.trim().slice(0, 60),
      period: (input.period.trim() || currentBudgetPeriod()).slice(0, 24),
      limitAmount: Math.max(1, Number(input.limitAmount) || 1),
      alertPct: Math.min(100, Math.max(1, Math.round(input.alertPct || 80))),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createLedgerTransactionInFirestore(
  user: User,
  userName: string,
  orgId: string,
  input: {
    accountId: string;
    toAccountId?: string;
    type: LedgerTxType;
    inflowClass?: LedgerInflowClass;
    amount: number;
    category: string;
    budgetId?: string;
    invoiceId?: string;
    status: LedgerTxStatus;
    reference: string;
    receiptUrl?: string;
    note?: string;
  },
  autoSplitVaults?: LedgerAccount[]
): Promise<string> {
  const id = makeSafeId('tx');
  const path = `orgs/${orgId}/transactions/${id}`;
  const amount = Number(input.amount);
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'orgs', orgId, 'transactions', id),
    stripUndefined({
      id,
      orgId,
      accountId: input.accountId,
      toAccountId: input.type === 'transfer' ? input.toAccountId : undefined,
      type: input.type,
      inflowClass: input.type === 'in' ? input.inflowClass || 'sales' : undefined,
      amount,
      category: input.category.trim().slice(0, 60) || 'General',
      budgetId: input.budgetId || undefined,
      invoiceId: input.invoiceId || undefined,
      status: input.status,
      reference: (input.reference.trim() || `REF-${id.slice(-6).toUpperCase()}`).slice(0, 80),
      receiptUrl: input.receiptUrl?.trim().slice(0, 500) || undefined,
      note: input.note?.trim().slice(0, 300) || undefined,
      createdBy: user.uid,
      createdByName: userName.slice(0, 80) || 'Member',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Automatic vault allocation (envelope split) when a real customer sale clears!
  if (
    autoSplitVaults &&
    autoSplitVaults.length > 0 &&
    input.type === 'in' &&
    input.status === 'cleared' &&
    (input.inflowClass === 'sales' || input.inflowClass === 'invoice_payment')
  ) {
    let pctSum = 0;
    for (const vault of autoSplitVaults) {
      if (vault.archived || vault.type !== 'vault' || !vault.autoSplitPct || vault.autoSplitPct <= 0) continue;
      if (vault.id === input.accountId) continue;
      if (pctSum + vault.autoSplitPct > 100) continue;
      pctSum += vault.autoSplitPct;
      const alloc = Math.round(((amount * vault.autoSplitPct) / 100) * 100) / 100;
      if (alloc <= 0) continue;
      const splitId = makeSafeId('tx_split');
      batch.set(doc(db, 'orgs', orgId, 'transactions', splitId), {
        id: splitId,
        orgId,
        accountId: input.accountId,
        toAccountId: vault.id,
        type: 'transfer',
        amount: alloc,
        category: `Auto-Split (${vault.autoSplitPct}%)`,
        status: 'cleared',
        reference: `SPLIT-${id.slice(-6).toUpperCase()}`,
        note: `Auto-allocated ${vault.autoSplitPct}% from sale into ${vault.name}`,
        createdBy: user.uid,
        createdByName: userName.slice(0, 80) || 'Member',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function approveLedgerTransactionInFirestore(
  user: User,
  userName: string,
  orgId: string,
  txId: string
): Promise<void> {
  const path = `orgs/${orgId}/transactions/${txId}`;
  try {
    await updateDoc(doc(db, 'orgs', orgId, 'transactions', txId), {
      status: 'cleared',
      approvedBy: user.uid,
      approvedByName: userName.slice(0, 80) || 'Admin',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function voidAndReverseTransactionInFirestore(
  user: User,
  userName: string,
  orgId: string,
  original: LedgerTransaction,
  reason: string
): Promise<string> {
  const cleanReason = reason.trim().slice(0, 240);
  if (!cleanReason) throw new Error('A reason is required to void or reverse a transaction.');
  const revId = makeSafeId('tx_rev');
  const path = `orgs/${orgId}/transactions/${original.id}`;
  const batch = writeBatch(db);

  // 1. Mark original as void with audit reason (append-only, never deleted!)
  batch.update(doc(db, 'orgs', orgId, 'transactions', original.id), {
    status: 'void',
    voidReason: cleanReason,
    voidedBy: user.uid,
    voidedByTxId: revId,
    updatedAt: serverTimestamp(),
  });

  // 2. Append explicit offsetting reversal entry so the audit ledger tells the complete story
  const reversedType: LedgerTxType =
    original.type === 'in' ? 'out' : original.type === 'out' ? 'in' : 'transfer';
  const reversedAccountId =
    original.type === 'transfer' && original.toAccountId ? original.toAccountId : original.accountId;
  const reversedToAccountId =
    original.type === 'transfer' ? original.accountId : undefined;

  batch.set(
    doc(db, 'orgs', orgId, 'transactions', revId),
    stripUndefined({
      id: revId,
      orgId,
      accountId: reversedAccountId,
      toAccountId: reversedToAccountId,
      type: reversedType,
      inflowClass: reversedType === 'in' ? 'reversal' : undefined,
      amount: original.amount,
      category: `Reversal: ${original.category}`.slice(0, 60),
      status: 'cleared',
      reference: `REV-${original.reference}`.slice(0, 80),
      note: `Void/Reversal of ${original.reference}: ${cleanReason}`.slice(0, 300),
      isReversal: true,
      reversesTxId: original.id,
      voidReason: cleanReason,
      createdBy: user.uid,
      createdByName: userName.slice(0, 80) || 'Member',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  try {
    await batch.commit();
    return revId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createInvoiceInFirestore(
  user: User,
  userName: string,
  orgId: string,
  input: {
    invoiceNumber: string;
    customerName: string;
    description: string;
    accountId: string;
    category: string;
    totalAmount: number;
    dueDate: string;
  }
): Promise<string> {
  const id = makeSafeId('inv');
  const path = `orgs/${orgId}/invoices/${id}`;
  try {
    await setDoc(doc(db, 'orgs', orgId, 'invoices', id), {
      id,
      orgId,
      invoiceNumber: (input.invoiceNumber.trim() || `INV-${id.slice(-5).toUpperCase()}`).slice(0, 40),
      customerName: input.customerName.trim().slice(0, 80),
      description: input.description.trim().slice(0, 240),
      accountId: input.accountId,
      category: input.category.trim().slice(0, 60) || 'Sales Revenue',
      totalAmount: Math.max(0.01, Number(input.totalAmount) || 0.01),
      paidAmount: 0,
      dueDate: input.dueDate.trim().slice(0, 32),
      status: 'unpaid',
      createdBy: user.uid,
      createdByName: userName.slice(0, 80) || 'Member',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function recordInvoicePaymentInFirestore(
  user: User,
  userName: string,
  orgId: string,
  invoice: InvoiceRecord,
  amount: number,
  targetAccountId: string,
  reference: string,
  autoSplitVaults?: LedgerAccount[]
): Promise<string> {
  const remaining = Math.max(0, invoice.totalAmount - invoice.paidAmount);
  const payAmt = Math.min(remaining, Math.max(0.01, Number(amount) || 0));
  const nextPaid = Math.round((invoice.paidAmount + payAmt) * 100) / 100;
  const nextStatus: InvoiceStatus = nextPaid + 0.01 >= invoice.totalAmount ? 'paid' : 'partial';
  const txId = makeSafeId('tx_pay');
  const batch = writeBatch(db);
  const path = `orgs/${orgId}/invoices/${invoice.id}`;

  batch.set(doc(db, 'orgs', orgId, 'transactions', txId), {
    id: txId,
    orgId,
    accountId: targetAccountId || invoice.accountId,
    type: 'in',
    inflowClass: 'invoice_payment',
    amount: payAmt,
    category: invoice.category || 'Invoice Collection',
    invoiceId: invoice.id,
    status: 'cleared',
    reference: (reference.trim() || `PAY-${invoice.invoiceNumber}`).slice(0, 80),
    note: `Payment on ${invoice.invoiceNumber} (${invoice.customerName})`.slice(0, 300),
    createdBy: user.uid,
    createdByName: userName.slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'orgs', orgId, 'invoices', invoice.id), {
    paidAmount: nextPaid,
    status: nextStatus,
    updatedAt: serverTimestamp(),
  });

  if (autoSplitVaults && autoSplitVaults.length > 0) {
    let pctSum = 0;
    for (const vault of autoSplitVaults) {
      if (vault.archived || vault.type !== 'vault' || !vault.autoSplitPct || vault.autoSplitPct <= 0) continue;
      if (vault.id === targetAccountId) continue;
      if (pctSum + vault.autoSplitPct > 100) continue;
      pctSum += vault.autoSplitPct;
      const alloc = Math.round(((payAmt * vault.autoSplitPct) / 100) * 100) / 100;
      if (alloc <= 0) continue;
      const splitId = makeSafeId('tx_split');
      batch.set(doc(db, 'orgs', orgId, 'transactions', splitId), {
        id: splitId,
        orgId,
        accountId: targetAccountId || invoice.accountId,
        toAccountId: vault.id,
        type: 'transfer',
        amount: alloc,
        category: `Auto-Split (${vault.autoSplitPct}%)`,
        status: 'cleared',
        reference: `SPLIT-${txId.slice(-6).toUpperCase()}`,
        note: `Auto-allocated ${vault.autoSplitPct}% from ${invoice.invoiceNumber} into ${vault.name}`,
        createdBy: user.uid,
        createdByName: userName.slice(0, 80) || 'Member',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
    return txId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function recordReconciliationInFirestore(
  user: User,
  userName: string,
  orgId: string,
  input: {
    account: LedgerAccount;
    bookBalance: number;
    actualBalance: number;
    note: string;
  }
): Promise<{ recId: string; adjustmentTxId?: string }> {
  const recId = makeSafeId('rec');
  const variance = Math.round((input.actualBalance - input.bookBalance) * 100) / 100;
  const batch = writeBatch(db);
  const path = `orgs/${orgId}/reconciliations/${recId}`;
  let adjustmentTxId: string | undefined;

  if (Math.abs(variance) >= 0.01) {
    adjustmentTxId = makeSafeId('tx_adj');
    batch.set(doc(db, 'orgs', orgId, 'transactions', adjustmentTxId), {
      id: adjustmentTxId,
      orgId,
      accountId: input.account.id,
      type: variance > 0 ? 'in' : 'out',
      inflowClass: variance > 0 ? 'adjustment' : undefined,
      amount: Math.abs(variance),
      category: 'Reconciliation Variance',
      status: 'cleared',
      reference: `RECON-${recId.slice(-5).toUpperCase()}`,
      note: (input.note.trim() || `Statement reconciliation variance on ${input.account.name}`).slice(0, 300),
      createdBy: user.uid,
      createdByName: userName.slice(0, 80) || 'Member',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(
    doc(db, 'orgs', orgId, 'reconciliations', recId),
    stripUndefined({
      id: recId,
      orgId,
      accountId: input.account.id,
      accountName: input.account.name.slice(0, 80),
      bookBalance: input.bookBalance,
      actualBalance: input.actualBalance,
      variance,
      adjustmentTxId,
      note: (input.note.trim() || (variance === 0 ? 'Matched statement exactly' : 'Variance adjusted')).slice(0, 300),
      reconciledBy: user.uid,
      reconciledByName: userName.slice(0, 80) || 'Member',
      createdAt: serverTimestamp(),
    })
  );

  try {
    await batch.commit();
    return { recId, adjustmentTxId };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function buildLedgerSheetData(
  accounts: LedgerAccount[],
  transactions: LedgerTransaction[],
  currency: AccountingCurrency
): (string | number | null)[][] {
  const accMap = new Map(accounts.map((a) => [a.id, a.name]));
  const headers: (string | number | null)[] = [
    'Date',
    'Ref',
    'Direction',
    'Source Account',
    'To Account',
    'Category / Stamp',
    'Class',
    'Status',
    `Money IN (${currency})`,
    `Money OUT (${currency})`,
    `Transfer (${currency})`,
    'Recorded By',
    'Note / Void Reason',
  ];

  const rows: (string | number | null)[][] = [headers];
  const sorted = [...transactions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const tx of sorted) {
    const active = tx.status === 'cleared' && !tx.isReversal;
    rows.push([
      tx.createdAt.slice(0, 10),
      tx.reference,
      tx.type.toUpperCase(),
      accMap.get(tx.accountId) || tx.accountId,
      tx.toAccountId ? accMap.get(tx.toAccountId) || tx.toAccountId : '',
      tx.category,
      tx.inflowClass || (tx.type === 'out' ? 'expense' : 'internal'),
      tx.status.toUpperCase(),
      active && tx.type === 'in' ? tx.amount : 0,
      active && tx.type === 'out' ? tx.amount : 0,
      active && tx.type === 'transfer' ? tx.amount : 0,
      tx.createdByName,
      tx.voidReason ? `VOID: ${tx.voidReason}` : tx.note || '',
    ]);
  }

  const lastDataRow = Math.max(2, rows.length);
  rows.push([
    'TOTALS',
    `${sorted.length} entries`,
    'CLEARED ONLY',
    '',
    '',
    'Net Profit = IN - OUT (excl. Transfer)',
    '',
    '',
    `=SUM(I2:I${lastDataRow})`,
    `=SUM(J2:J${lastDataRow})`,
    `=SUM(K2:K${lastDataRow})`,
    '',
    `=I${lastDataRow + 1}-J${lastDataRow + 1}`,
  ]);
  return rows;
}
