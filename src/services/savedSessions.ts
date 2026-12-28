import { CompanyInfo, MemberProfile } from '../types';

export interface ActiveSecretSession {
  token: string;
  secretId: string;
  companyCode?: string;
  org: CompanyInfo;
  member: MemberProfile;
  savedAt: string;
}

export interface SavedSecretAccount {
  memberId: string;
  companyId: string;
  companyName: string;
  companyCode?: string;
  industry?: string;
  fullName: string;
  username?: string;
  role: MemberProfile['role'];
  position: string;
  color: string;
  initials: string;
  secretId: string;
  token: string;
  org: CompanyInfo;
  member: MemberProfile;
  lastUsedAt: string;
}

const ACTIVE_SECRET_SESSION_KEY = 'sage_active_secret_session_v1';
const SAVED_ACCOUNTS_KEY = 'sage_saved_secret_accounts_v2';

function makeInitials(fullName: string): string {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'SC';
  return parts
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

export function normalizeSecretKey(val: string): string {
  return String(val || '').replace(/[\s-]+/g, '').toUpperCase();
}

export function saveActiveSecretSession(session: {
  token: string;
  secretId: string;
  companyCode?: string;
  org: CompanyInfo;
  member: MemberProfile;
}): ActiveSecretSession {
  const record: ActiveSecretSession = {
    token: session.token,
    secretId: session.secretId,
    companyCode: session.companyCode,
    org: session.org,
    member: session.member,
    savedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(ACTIVE_SECRET_SESSION_KEY, JSON.stringify(record));
  } catch {
    // ignore storage quota errors
  }
  return record;
}

export function readActiveSecretSession(): ActiveSecretSession | null {
  try {
    const raw = localStorage.getItem(ACTIVE_SECRET_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveSecretSession>;
    if (
      parsed &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      parsed.org &&
      parsed.org.id &&
      parsed.member &&
      parsed.member.id
    ) {
      return {
        token: parsed.token,
        secretId: parsed.secretId || parsed.member.loginId || '',
        companyCode: parsed.companyCode,
        org: parsed.org,
        member: parsed.member,
        savedAt: parsed.savedAt || new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearActiveSecretSession(): void {
  try {
    localStorage.removeItem(ACTIVE_SECRET_SESSION_KEY);
  } catch {
    // ignore
  }
}

export function readSavedSecretAccounts(): SavedSecretAccount[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is SavedSecretAccount =>
          Boolean(x) &&
          typeof x === 'object' &&
          typeof (x as SavedSecretAccount).memberId === 'string' &&
          typeof (x as SavedSecretAccount).companyId === 'string' &&
          typeof (x as SavedSecretAccount).token === 'string' &&
          Boolean((x as SavedSecretAccount).org?.id) &&
          Boolean((x as SavedSecretAccount).member?.id)
      )
      .sort((a, b) => (b.lastUsedAt || '').localeCompare(a.lastUsedAt || ''));
  } catch {
    return [];
  }
}

export function upsertSavedSecretAccount(session: {
  token: string;
  secretId: string;
  companyCode?: string;
  org: CompanyInfo;
  member: MemberProfile;
}): SavedSecretAccount[] {
  const existing = readSavedSecretAccounts();
  const next: SavedSecretAccount = {
    memberId: session.member.id,
    companyId: session.org.id,
    companyName: session.org.name,
    companyCode: session.companyCode,
    industry: session.org.industry,
    fullName: session.member.fullName,
    username: session.member.username,
    role: session.member.role,
    position: session.member.position,
    color: session.member.color || '#2563eb',
    initials: makeInitials(session.member.fullName),
    secretId: session.secretId || session.member.loginId || '',
    token: session.token,
    org: session.org,
    member: session.member,
    lastUsedAt: new Date().toISOString(),
  };
  const deduped = existing.filter(
    (a) => a.memberId !== next.memberId && !(next.secretId && normalizeSecretKey(a.secretId) === normalizeSecretKey(next.secretId))
  );
  const updated = [next, ...deduped].slice(0, 20);
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage quota errors
  }
  return updated;
}

export function removeSavedSecretAccount(memberId: string): SavedSecretAccount[] {
  const updated = readSavedSecretAccounts().filter((a) => a.memberId !== memberId);
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

/**
 * Triggers the browser's built-in Credential Management API (PasswordCredential)
 * so Chrome / Android keyboard autofill stores the 15-digit secret key & password
 * securely in the browser password manager and suggests it above the keyboard on login.
 * Never writes raw passwords to localStorage.
 */
export async function storeBrowserPasswordCredential(params: {
  secretId: string;
  password: string;
  fullName?: string;
}): Promise<boolean> {
  const id = params.secretId.trim();
  const password = params.password;
  if (!id || !password) return false;
  try {
    const win = window as unknown as {
      PasswordCredential?: new (data: { id: string; password: string; name?: string }) => Credential;
    };
    if (
      typeof navigator !== 'undefined' &&
      navigator.credentials &&
      typeof navigator.credentials.store === 'function' &&
      typeof win.PasswordCredential === 'function'
    ) {
      const cred = new win.PasswordCredential({
        id,
        password,
        name: params.fullName?.trim() || id,
      });
      await navigator.credentials.store(cred);
      return true;
    }
  } catch {
    // Browser declined or Credential Management API unavailable in this context
  }
  return false;
}
