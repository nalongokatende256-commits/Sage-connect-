import React, { useEffect, useMemo, useRef, useState } from 'react';
import { signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import {
  createOrganizationInFirestore,
  ensureUserProfileDocs,
  joinOrganizationInFirestore,
  listDirectoryOrgs,
  listUserOrgMemberships,
} from '../firestoreService';
import { CompanyInfo, MemberProfile, UserOrgMembership } from '../types';
import { rememberAccount } from '../storage';
import {
  removeSavedSecretAccount,
  readSavedSecretAccounts,
  saveActiveSecretSession,
  SavedSecretAccount,
  storeBrowserPasswordCredential,
  upsertSavedSecretAccount,
} from '../services/savedSessions';
import { SageCircuitMark } from './HomeVisuals';

export interface SecretIdSessionPayload {
  token: string;
  secretId: string;
  companyCode?: string;
  org: CompanyInfo;
  member: MemberProfile;
}

// Saved non-password credentials stored locally on this device so typing your name brings up your 15-digit code
const SAVED_SECRET_PROFILES_KEY = 'sage_saved_secret_profiles_v1';

interface SavedSecretProfile {
  fullName: string;
  companyName: string;
  companyCode?: string;
  secretId: string;
  savedAt: string;
}

function readSavedSecretProfiles(): SavedSecretProfile[] {
  try {
    const raw = localStorage.getItem(SAVED_SECRET_PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is SavedSecretProfile =>
        Boolean(x) &&
        typeof x === 'object' &&
        typeof (x as SavedSecretProfile).fullName === 'string' &&
        typeof (x as SavedSecretProfile).secretId === 'string'
    );
  } catch {
    return [];
  }
}

function saveSecretProfileLocally(profile: Omit<SavedSecretProfile, 'savedAt'>): SavedSecretProfile[] {
  const existing = readSavedSecretProfiles();
  const nextEntry: SavedSecretProfile = {
    fullName: profile.fullName.trim(),
    companyName: profile.companyName.trim(),
    companyCode: profile.companyCode,
    secretId: profile.secretId.trim(),
    savedAt: new Date().toISOString(),
  };
  const deduped = existing.filter(
    (p) =>
      p.secretId.replace(/[\s-]+/g, '').toUpperCase() !==
      nextEntry.secretId.replace(/[\s-]+/g, '').toUpperCase()
  );
  const updated = [nextEntry, ...deduped].slice(0, 12);
  try {
    localStorage.setItem(SAVED_SECRET_PROFILES_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage quota errors
  }
  return updated;
}

function removeSavedSecretProfile(secretId: string): SavedSecretProfile[] {
  const norm = secretId.replace(/[\s-]+/g, '').toUpperCase();
  const updated = readSavedSecretProfiles().filter(
    (p) => p.secretId.replace(/[\s-]+/g, '').toUpperCase() !== norm
  );
  try {
    localStorage.setItem(SAVED_SECRET_PROFILES_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

interface PublicDirectoryCompany {
  id: string;
  companyCode?: string;
  name: string;
  industry: string;
  location?: string;
  description?: string;
  logoDataUrl?: string;
  memberCount: number;
}

interface AuthPortalProps {
  firebaseUser: User | null;
  preferAccountsView?: boolean;
  onOrgSelected: (payload: {
    org: CompanyInfo;
    member: MemberProfile;
    allOrgs: UserOrgMembership[];
  }) => void;
  onSecretIdSession: (payload: SecretIdSessionPayload) => void;
  onEnterGuest: (guestName?: string) => void;
}

type PortalView =
  | 'accounts'
  | 'welcome'
  | 'login'
  | 'create1'
  | 'create2'
  | 'confirm_code'
  | 'company_success'
  | 'apply'
  | 'apply_success'
  | 'firebase_orgs';

const COMPANY_TYPES = [
  'Technology & Software',
  'Finance & Accounting',
  'Trade & Logistics',
  'Construction & Real Estate',
  'Healthcare & Wellness',
  'Education & Training',
  'Agriculture & Agribusiness',
  'Media & Creative',
  'Non-Profit & Community',
  'General Business',
];

const VACANCY_POSITIONS = [
  'Secretary & Administration',
  'Accountant / Finance Officer',
  'Project Manager',
  'Sales & Marketing Lead',
  'Operations Coordinator',
  'Software / IT Specialist',
  'Customer Support Representative',
  'Team Member',
];

function passwordStrength(pw: string): { label: string; pct: number; barColor: string } {
  if (!pw) return { label: '', pct: 0, barColor: 'bg-slate-200' };
  let score = 0;
  if (pw.length >= 6) score += 1;
  if (pw.length >= 10) score += 1;
  if (/[0-9]/.test(pw)) score += 1;
  if (/[A-Z]/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score += 1;
  if (score <= 1) return { label: 'Weak', pct: 25, barColor: 'bg-rose-500' };
  if (score === 2) return { label: 'Fair', pct: 50, barColor: 'bg-amber-500' };
  if (score === 3) return { label: 'Good', pct: 75, barColor: 'bg-sky-500' };
  return { label: 'Strong', pct: 100, barColor: 'bg-emerald-500' };
}

function downloadIdCardFile(params: {
  title: string;
  companyName: string;
  companyCode?: string;
  secretId: string;
  applicationRef?: string;
  memberName: string;
}) {
  const lines = [
    '================================================',
    '  SAGE CONNECT — PRIVATE ACCESS CREDENTIAL CARD',
    '================================================',
    `Type:            ${params.title}`,
    `Member Name:     ${params.memberName}`,
    `Company:         ${params.companyName}`,
    ...(params.companyCode ? [`Company Code:    ${params.companyCode}`] : []),
    `Secret Login ID: ${params.secretId}`,
    ...(params.applicationRef ? [`Application Ref: ${params.applicationRef}`] : []),
    `Issued At:       ${new Date().toISOString()}`,
    '------------------------------------------------',
    'IMPORTANT SAFETY NOTICE:',
    'Keep your Secret Login ID and Secret Password',
    'private. Never share your password with anyone.',
    'Email and phone are optional on Sage Connect.',
    '================================================',
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sage-connect-id-${params.secretId.toLowerCase()}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export default function AuthPortal({
  firebaseUser,
  preferAccountsView = false,
  onOrgSelected,
  onSecretIdSession,
  onEnterGuest,
}: AuthPortalProps) {
  const [savedAccounts, setSavedAccounts] = useState<SavedSecretAccount[]>(() =>
    readSavedSecretAccounts()
  );
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null);
  const [view, setView] = useState<PortalView>(() => {
    if (firebaseUser) return 'firebase_orgs';
    const existing = readSavedSecretAccounts();
    if (existing.length > 0 && (preferAccountsView || existing.length > 0)) return 'accounts';
    return 'welcome';
  });
  const [loginNameInput, setLoginNameInput] = useState('');
  const [secretIdInput, setSecretIdInput] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [savedProfiles, setSavedProfiles] = useState<SavedSecretProfile[]>(() => readSavedSecretProfiles());
  const [savedBannerMsg, setSavedBannerMsg] = useState<string | null>(null);
  const [browserAutofillSaved, setBrowserAutofillSaved] = useState(false);
  const loginPwRef = useRef<HTMLInputElement | null>(null);

  // Create Company (2-step wizard)
  const [companyName, setCompanyName] = useState('');
  const [companyType, setCompanyType] = useState(COMPANY_TYPES[0]);
  const [companyLocation, setCompanyLocation] = useState('');
  const [companyDesc, setCompanyDesc] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [optionalEmail, setOptionalEmail] = useState('');
  const [ownerFullName, setOwnerFullName] = useState('');
  const [ownerUsername, setOwnerUsername] = useState('');
  const [ownerPosition, setOwnerPosition] = useState('Founder & CEO');
  const [createPassword, setCreatePassword] = useState('');
  const [showCreatePw, setShowCreatePw] = useState(false);
  const [logoDataUrl, setLogoDataUrl] = useState<string | undefined>(undefined);

  // Apply / Join Company
  const [publicCompanies, setPublicCompanies] = useState<PublicDirectoryCompany[]>([]);
  const [applyCompanyId, setApplyCompanyId] = useState('');
  const [applyPosition, setApplyPosition] = useState(VACANCY_POSITIONS[0]);
  const [applyFullName, setApplyFullName] = useState('');
  const [applyUsername, setApplyUsername] = useState('');
  const [usernameStatus, setUsernameStatus] = useState<{
    checked: string;
    valid: boolean;
    available: boolean;
    message: string;
  } | null>(null);
  const [applyPhone, setApplyPhone] = useState('');
  const [applyEmail, setApplyEmail] = useState('');
  const [applyCover, setApplyCover] = useState('');
  const [applyPassword, setApplyPassword] = useState('');
  const [showApplyPw, setShowApplyPw] = useState(false);

  // 3-Second Issued 15-Digit Secret Code challenge
  const [pendingCodeMode, setPendingCodeMode] = useState<'company' | 'apply'>('company');
  const [issuedCode, setIssuedCode] = useState<{
    ticket: string;
    secretId: string;
    expiresInMs: number;
    localDeadline: number;
  } | null>(null);
  const [codeRemainingMs, setCodeRemainingMs] = useState(0);
  const [requestingCode, setRequestingCode] = useState(false);

  // Guest quick bar
  const [guestName, setGuestName] = useState('');
  const [showGuestPrompt, setShowGuestPrompt] = useState(false);

  // Pending issued Secret ID session (held strictly in React memory until user enters dashboard)
  const [pendingSession, setPendingSession] = useState<SecretIdSessionPayload | null>(null);
  const [pendingAppRef, setPendingAppRef] = useState<string | null>(null);
  const [credentialsSavedOnSuccess, setCredentialsSavedOnSuccess] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Firebase org switcher (when already signed in with Google)
  const [fbDirectoryOrgs, setFbDirectoryOrgs] = useState<CompanyInfo[]>([]);
  const [fbMyOrgs, setFbMyOrgs] = useState<UserOrgMembership[]>([]);
  const [fbSelectedOrgId, setFbSelectedOrgId] = useState('');
  const [fbOrgName, setFbOrgName] = useState('');
  const [fbIndustry, setFbIndustry] = useState('Technology & Software');
  const [loadingOrgs, setLoadingOrgs] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live 3-second countdown timer for newly issued 15-digit secret code
  useEffect(() => {
    if (view !== 'confirm_code' || !issuedCode) {
      return;
    }
    const tick = () => {
      const left = Math.max(0, issuedCode.localDeadline - Date.now());
      setCodeRemainingMs(left);
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [view, issuedCode]);

  // Filter saved device profiles matching typed Secret ID or Full Name
  const matchingSavedProfiles = useMemo(() => {
    const q = (secretIdInput || loginNameInput).trim().toLowerCase();
    const qNorm = q.replace(/[\s-]+/g, '');
    if (!q) return savedProfiles.slice(0, 4);
    return savedProfiles.filter(
      (p) =>
        p.secretId.replace(/[\s-]+/g, '').toLowerCase().includes(qNorm) ||
        p.fullName.toLowerCase().includes(q) ||
        p.companyName.toLowerCase().includes(q)
    );
  }, [secretIdInput, loginNameInput, savedProfiles]);

  // Live uniqueness check for whichever registration username field is active
  const activeSignupUsername = view === 'create2' ? ownerUsername : view === 'apply' ? applyUsername : '';
  useEffect(() => {
    const clean = activeSignupUsername.trim().replace(/^@+/, '').toLowerCase();
    if (!clean) {
      setUsernameStatus(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void fetch(`/api/usernames/check?username=${encodeURIComponent(clean)}`)
        .then((r) => r.json())
        .then((d: { valid: boolean; available: boolean; normalized: string; message: string }) => {
          setUsernameStatus({
            checked: clean,
            valid: d.valid,
            available: d.available,
            message: d.message,
          });
        })
        .catch(() => setUsernameStatus(null));
    }, 280);
    return () => window.clearTimeout(timer);
  }, [activeSignupUsername]);

  useEffect(() => {
    if (firebaseUser) {
      setView('firebase_orgs');
      setLoadingOrgs(true);
      void Promise.all([
        listDirectoryOrgs().catch(() => []),
        listUserOrgMemberships(firebaseUser.uid).catch(() => []),
      ])
        .then(([dirList, userRefs]) => {
          setFbDirectoryOrgs(dirList);
          setFbMyOrgs(userRefs);
          if (dirList.length > 0) setFbSelectedOrgId(dirList[0].id);
        })
        .finally(() => setLoadingOrgs(false));
    }
  }, [firebaseUser]);

  const loadPublicCompanies = async () => {
    try {
      const resp = await fetch('/api/auth/secret-companies');
      if (!resp.ok) return;
      const data = (await resp.json()) as { companies?: PublicDirectoryCompany[] };
      const list = Array.isArray(data.companies) ? data.companies : [];
      setPublicCompanies(list);
      if (list.length > 0 && !applyCompanyId) {
        setApplyCompanyId(list[0].id);
      }
    } catch {
      // Leave directory empty if offline
    }
  };

  useEffect(() => {
    if (view === 'apply') {
      void loadPublicCompanies();
    }
  }, [view]);

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2200);
    } catch {
      setCopiedKey(null);
    }
  };

  const handleLogoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Please pick a JPG, PNG, or WebP logo image.');
      return;
    }
    if (file.size > 340 * 1024) {
      setError('Please choose a logo image under 340 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoDataUrl(reader.result);
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const requestFreshSecretCode = async (mode: 'company' | 'apply') => {
    setError(null);
    setRequestingCode(true);
    setPendingCodeMode(mode);
    try {
      const resp = await fetch('/api/auth/issue-secret-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ticket?: string;
        secretId?: string;
        expiresInMs?: number;
        error?: string;
      };
      if (!resp.ok || !data.ticket || !data.secretId) {
        throw new Error(data.error || 'Could not generate a secret code right now.');
      }
      const ttl = Number(data.expiresInMs) || 3 * 60 * 1000;
      setIssuedCode({
        ticket: data.ticket,
        secretId: data.secretId,
        expiresInMs: ttl,
        localDeadline: Date.now() + ttl,
      });
      setCodeRemainingMs(ttl);
      setView('confirm_code');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to issue secret code.');
    } finally {
      setRequestingCode(false);
    }
  };

  const handleQuickEnterAccount = async (acct: SavedSecretAccount) => {
    setError(null);
    setSwitchingAccountId(acct.memberId);
    try {
      const resp = await fetch('/api/auth/me', {
        method: 'GET',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'SageConnect',
          Authorization: `Bearer ${acct.token}`,
        },
      });
      if (resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as {
          token?: string;
          secretId?: string;
          companyCode?: string;
          company?: CompanyInfo;
          member?: MemberProfile;
        };
        if (data.token && data.company && data.member) {
          const payload: SecretIdSessionPayload = {
            token: data.token,
            secretId: data.secretId || acct.secretId || data.member.loginId || '',
            companyCode: data.companyCode ?? acct.companyCode,
            org: data.company,
            member: data.member,
          };
          setSavedAccounts(upsertSavedSecretAccount(payload));
          onSecretIdSession(payload);
          return;
        }
      }
      if (resp.status === 401) {
        setSavedAccounts(removeSavedSecretAccount(acct.memberId));
        setSecretIdInput(acct.secretId);
        setLoginNameInput(acct.fullName);
        setError(`Saved sign-in for ${acct.companyName} expired. Please enter your secret password once.`);
        setView('login');
        return;
      }
      // Temporary server issue — enter with saved session seamlessly
      onSecretIdSession({
        token: acct.token,
        secretId: acct.secretId,
        companyCode: acct.companyCode,
        org: acct.org,
        member: acct.member,
      });
    } catch {
      // Offline — enter seamlessly with cached session
      onSecretIdSession({
        token: acct.token,
        secretId: acct.secretId,
        companyCode: acct.companyCode,
        org: acct.org,
        member: acct.member,
      });
    } finally {
      setSwitchingAccountId(null);
    }
  };

  const handleSecretLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedBannerMsg(null);
    if (!secretIdInput.trim()) {
      setError('Enter your 15-digit secret number.');
      return;
    }
    if (!loginPassword) {
      setError('Enter your secret password.');
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch('/api/auth/secret-login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SageConnect' },
        body: JSON.stringify({
          fullName: loginNameInput.trim() || undefined,
          secretId: secretIdInput.trim(),
          password: loginPassword,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        token?: string;
        secretId?: string;
        companyCode?: string;
        company?: CompanyInfo;
        member?: MemberProfile;
        error?: string;
      };
      if (!resp.ok || !data.token || !data.company || !data.member || !data.secretId) {
        throw new Error(data.error || 'Secret number or password did not match.');
      }
      // Save profile + ask browser password manager to save Secret Key for keyboard autofill
      setSavedProfiles(
        saveSecretProfileLocally({
          fullName: data.member.fullName,
          companyName: data.company.name,
          companyCode: data.companyCode,
          secretId: data.secretId,
        })
      );
      void storeBrowserPasswordCredential({
        secretId: data.secretId,
        password: loginPassword,
        fullName: data.member.fullName,
      });
      const payload: SecretIdSessionPayload = {
        token: data.token,
        secretId: data.secretId,
        companyCode: data.companyCode,
        org: data.company,
        member: data.member,
      };
      setSavedAccounts(upsertSavedSecretAccount(payload));
      onSecretIdSession(payload);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to sign in right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateStep1Next = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (companyName.trim().length < 2) {
      setError('Please enter your company name.');
      return;
    }
    setView('create2');
  };

  const handleCreateCompanySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (ownerFullName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (ownerUsername.trim() && usernameStatus && (!usernameStatus.valid || !usernameStatus.available)) {
      setError(usernameStatus.message || 'Username already used. Please choose another.');
      return;
    }
    if (createPassword.length < 6) {
      setError('Choose a secret password with at least 6 characters.');
      return;
    }
    await requestFreshSecretCode('company');
  };

  const handleApplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!applyCompanyId.trim()) {
      setError('Select a company or paste its Company Code first.');
      return;
    }
    if (applyFullName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (applyUsername.trim() && usernameStatus && (!usernameStatus.valid || !usernameStatus.available)) {
      setError(usernameStatus.message || 'Username already used. Please choose another.');
      return;
    }
    if (applyPassword.length < 6) {
      setError('Create a secret password (at least 6 characters).');
      return;
    }
    await requestFreshSecretCode('apply');
  };

  const handleConfirmRegistrationWithCode = async () => {
    if (!issuedCode || codeRemainingMs <= 0) {
      setError('That 15-digit secret code expired after 3 minutes. Request a new code.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (pendingCodeMode === 'company') {
        const resp = await fetch('/api/auth/secret-register-company', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SageConnect' },
          body: JSON.stringify({
            companyName: companyName.trim(),
            companyType,
            location: companyLocation.trim(),
            description: companyDesc.trim(),
            contactPhone: contactPhone.trim(),
            website: website.trim(),
            email: optionalEmail.trim(),
            logoDataUrl,
            fullName: ownerFullName.trim(),
            username: ownerUsername.trim().replace(/^@+/, '').toLowerCase(),
            position: ownerPosition.trim() || 'Founder & CEO',
            password: createPassword,
            issuedTicket: issuedCode.ticket,
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          token?: string;
          secretId?: string;
          companyCode?: string;
          company?: CompanyInfo;
          member?: MemberProfile;
          error?: string;
          codeExpired?: boolean;
        };
        if (resp.status === 410 || data.codeExpired) {
          setCodeRemainingMs(0);
          throw new Error(data.error || 'That code expired after 3 minutes. Request a new code.');
        }
        if (!resp.ok || !data.token || !data.secretId || !data.company || !data.member) {
          throw new Error(data.error || 'Could not register your company.');
        }
        setCredentialsSavedOnSuccess(false);
        setBrowserAutofillSaved(false);
        const createdSession: SecretIdSessionPayload = {
          token: data.token,
          secretId: data.secretId,
          companyCode: data.companyCode,
          org: data.company,
          member: data.member,
        };
        // Persist immediately so refreshing the page never forgets the newly registered company!
        saveActiveSecretSession(createdSession);
        setSavedAccounts(upsertSavedSecretAccount(createdSession));
        setSavedProfiles(
          saveSecretProfileLocally({
            fullName: data.member.fullName,
            companyName: data.company.name,
            companyCode: data.companyCode,
            secretId: data.secretId,
          })
        );
        setPendingSession(createdSession);
        setPendingAppRef(null);
        setIssuedCode(null);
        setView('company_success');
      } else {
        const resp = await fetch('/api/auth/secret-apply', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SageConnect' },
          body: JSON.stringify({
            companyId: applyCompanyId.trim(),
            positionApplied: applyPosition.trim(),
            fullName: applyFullName.trim(),
            username: applyUsername.trim().replace(/^@+/, '').toLowerCase(),
            phone: applyPhone.trim(),
            email: applyEmail.trim(),
            coverLetter: applyCover.trim(),
            password: applyPassword,
            issuedTicket: issuedCode.ticket,
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          token?: string;
          applicationRef?: string;
          secretId?: string;
          companyCode?: string;
          company?: CompanyInfo;
          member?: MemberProfile;
          error?: string;
          codeExpired?: boolean;
        };
        if (resp.status === 410 || data.codeExpired) {
          setCodeRemainingMs(0);
          throw new Error(data.error || 'That code expired after 3 minutes. Request a new code.');
        }
        if (!resp.ok || !data.token || !data.secretId || !data.company || !data.member) {
          throw new Error(data.error || 'Could not submit application.');
        }
        setCredentialsSavedOnSuccess(false);
        setBrowserAutofillSaved(false);
        const appliedSession: SecretIdSessionPayload = {
          token: data.token,
          secretId: data.secretId,
          companyCode: data.companyCode,
          org: data.company,
          member: data.member,
        };
        saveActiveSecretSession(appliedSession);
        setSavedAccounts(upsertSavedSecretAccount(appliedSession));
        setSavedProfiles(
          saveSecretProfileLocally({
            fullName: data.member.fullName,
            companyName: data.company.name,
            companyCode: data.companyCode,
            secretId: data.secretId,
          })
        );
        setPendingSession(appliedSession);
        setPendingAppRef(data.applicationRef || null);
        setIssuedCode(null);
        setView('apply_success');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await ensureUserProfileDocs(cred.user);
      rememberAccount({
        uid: cred.user.uid,
        displayName: cred.user.displayName || cred.user.email || 'Google User',
        email: cred.user.email || '',
        provider: 'google',
        lastUsedAt: new Date().toISOString(),
      });
      setView('firebase_orgs');
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : 'Google sign-in failed.';
      setError(raw.includes('popup-closed-by-user') ? 'Sign-in window was closed.' : raw);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenFbOrg = async (orgId: string) => {
    if (!firebaseUser) return;
    setSubmitting(true);
    setError(null);
    try {
      const joined = await joinOrganizationInFirestore(firebaseUser, orgId, {
        fullName: firebaseUser.displayName || 'Member',
      });
      const refs = await listUserOrgMemberships(firebaseUser.uid);
      onOrgSelected({ org: joined.org, member: joined.member, allOrgs: refs });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not open organization.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateFbOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || fbOrgName.trim().length < 2) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await createOrganizationInFirestore(firebaseUser, {
        name: fbOrgName.trim(),
        industry: fbIndustry,
        fullName: firebaseUser.displayName || 'Owner',
        position: 'Founder & CEO',
      });
      const refs = await listUserOrgMemberships(firebaseUser.uid);
      onOrgSelected({ org: created.org, member: created.member, allOrgs: refs });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create organization.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeTopTab =
    view === 'login'
      ? 'login'
      : view === 'create1' || view === 'create2'
      ? 'create'
      : view === 'apply'
      ? 'apply'
      : null;

  const pwStrength = passwordStrength(view === 'apply' ? applyPassword : createPassword);

  // ── 0. SAVED ACCOUNTS SWITCHER (Shown on Logout or Returning Device) ────────
  if (view === 'accounts') {
    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center p-3 sm:p-6 bg-gradient-to-br from-[#e8f1fb] via-[#f4f8ff] to-[#e4f7f5]">
        <div className="w-full max-w-[440px] rounded-[28px] overflow-hidden shadow-2xl border border-white/20 bg-gradient-to-b from-[#08152e] via-[#102956] to-[#0a3c4d] text-white flex flex-col max-h-[94dvh]">
          <div className="px-6 pt-6 pb-4 text-center space-y-2 shrink-0">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-white/10 backdrop-blur border border-white/20 flex items-center justify-center shadow-xl">
              <SageCircuitMark size={34} />
            </div>
            <div>
              <h1 className="text-2xl font-black tracking-tight text-white">Your Accounts</h1>
              <p className="text-xs text-sky-200/85 mt-0.5">
                Tap any saved company to jump right back in.
              </p>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-3 space-y-2.5">
            {error && (
              <div className="rounded-xl bg-rose-500/20 border border-rose-300/40 px-3 py-2 text-xs font-semibold text-rose-100 flex items-start gap-2">
                <i className="fa-solid fa-circle-exclamation mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {savedAccounts.length === 0 ? (
              <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-5 text-center text-xs text-sky-100/80">
                No saved accounts on this device yet. Add a company or sign in below.
              </div>
            ) : (
              savedAccounts.map((acct) => {
                const isLoading = switchingAccountId === acct.memberId;
                return (
                  <div
                    key={acct.memberId}
                    className="flex items-center gap-2 rounded-2xl bg-white/[0.09] hover:bg-white/[0.14] border border-white/15 hover:border-teal-300/50 p-2.5 transition-all"
                  >
                    <button
                      type="button"
                      disabled={Boolean(switchingAccountId)}
                      onClick={() => void handleQuickEnterAccount(acct)}
                      className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer disabled:opacity-70"
                    >
                      <div
                        className="w-11 h-11 rounded-xl flex items-center justify-center font-black text-sm text-white shadow-md shrink-0"
                        style={{ backgroundColor: acct.color || '#2563eb' }}
                      >
                        {isLoading ? (
                          <i className="fa-solid fa-spinner fa-spin text-xs" />
                        ) : (
                          acct.initials
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-black text-white truncate">
                          {acct.companyName}
                        </div>
                        <div className="text-[11.5px] font-semibold text-sky-200 truncate">
                          {acct.fullName}
                          {acct.username ? ` · @${acct.username}` : ''}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[10px] font-bold text-teal-300 truncate">
                            {acct.position || acct.role}
                          </span>
                          {acct.secretId && (
                            <span className="text-[10px] font-mono text-slate-300/80 truncate">
                              • {acct.secretId}
                            </span>
                          )}
                        </div>
                      </div>
                      <i className="fa-solid fa-chevron-right text-xs text-sky-300/80 shrink-0 mr-1" />
                    </button>

                    <button
                      type="button"
                      aria-label={`Remove ${acct.companyName} from this device`}
                      onClick={() => {
                        const updated = removeSavedSecretAccount(acct.memberId);
                        setSavedAccounts(updated);
                        if (updated.length === 0) setView('welcome');
                      }}
                      className="w-8 h-8 rounded-xl bg-white/5 hover:bg-rose-500/30 text-slate-300 hover:text-rose-100 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <i className="fa-solid fa-xmark text-xs" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="px-5 pt-3 pb-6 space-y-2.5 border-t border-white/10 bg-[#07142c]/70 shrink-0">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setView('create1');
              }}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] hover:brightness-110 text-white font-extrabold text-sm shadow-lg cursor-pointer flex items-center justify-center gap-2"
            >
              <i className="fa-solid fa-plus text-xs" />
              <span>Add Company</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setView('login');
                }}
                className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white cursor-pointer"
              >
                Use Secret Key
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setView('apply');
                }}
                className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white cursor-pointer"
              >
                Apply / Join
              </button>
            </div>

            <button
              type="button"
              onClick={() => onEnterGuest('Guest User')}
              className="w-full py-1.5 text-[11px] font-semibold text-sky-200/80 hover:text-white cursor-pointer"
            >
              Explore as Guest →
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── 1. WELCOME HERO SCREEN (Sage Connect Brand Colors) ─────────────────────
  if (view === 'welcome') {
    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center p-3 sm:p-6 bg-gradient-to-br from-[#e8f1fb] via-[#f4f8ff] to-[#e4f7f5]">
        <div className="w-full max-w-[440px] rounded-[28px] overflow-hidden shadow-2xl border border-white/20 bg-gradient-to-b from-[#08152e] via-[#102956] to-[#0a3c4d] text-white relative">
          <div
            className="absolute inset-x-0 top-0 h-56 pointer-events-none opacity-65"
            style={{
              background:
                'radial-gradient(circle at 20% 25%, rgba(60,75,230,0.55), transparent 60%), radial-gradient(circle at 82% 20%, rgba(27,196,182,0.45), transparent 58%)',
            }}
          />
          <div className="relative p-6 sm:p-8 flex flex-col items-center text-center space-y-5">
            <div className="w-16 h-16 rounded-2xl bg-white/10 backdrop-blur border border-white/20 flex items-center justify-center shadow-xl">
              <SageCircuitMark size={40} />
            </div>

            <div className="space-y-1.5">
              <h1 className="text-3xl font-black tracking-tight bg-gradient-to-r from-white via-sky-200 to-teal-300 bg-clip-text text-transparent">
                Sage Connect
              </h1>
              <p className="text-xs font-semibold tracking-wider uppercase text-sky-200/90">
                Connect · Work · Grow Together
              </p>
              <p className="text-xs text-slate-200/85 pt-1 leading-relaxed max-w-xs mx-auto">
                One private workspace for companies &amp; teams across Uganda, Africa, and worldwide — no email or phone required.
              </p>
            </div>

            <div className="w-full space-y-2.5 text-left">
              {[
                { icon: 'fa-shield-halved', tint: 'bg-teal-400/20 text-teal-300', text: 'Sign in safely with your Secret Account ID' },
                { icon: 'fa-building-circle-check', tint: 'bg-sky-400/20 text-sky-300', text: 'Register your company or apply in seconds' },
                { icon: 'fa-comments', tint: 'bg-indigo-400/20 text-indigo-200', text: 'Private AI, team chat, calls, tasks & finance' },
              ].map((item) => (
                <div
                  key={item.text}
                  className="flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-white/[0.07] border border-white/10"
                >
                  <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${item.tint}`}>
                    <i className={`fa-solid ${item.icon} text-xs`} />
                  </span>
                  <span className="text-xs font-semibold text-slate-100">{item.text}</span>
                </div>
              ))}
            </div>

            <div className="w-full space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setView('login');
                }}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] hover:brightness-110 text-white font-extrabold text-sm shadow-lg shadow-sky-900/40 cursor-pointer flex items-center justify-center gap-2 transition-all"
              >
                <span>Get Started</span>
                <i className="fa-solid fa-arrow-right text-xs" />
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setView('create1');
                  }}
                  className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white cursor-pointer"
                >
                  Create Company
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setView('apply');
                  }}
                  className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white cursor-pointer"
                >
                  Apply / Join
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowGuestPrompt((p) => !p)}
                className="w-full py-2 text-[11.5px] font-semibold text-sky-200/90 hover:text-white cursor-pointer"
              >
                Explore first as Guest →
              </button>

              {showGuestPrompt && (
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="Display name (optional)"
                    className="flex-1 min-w-0 rounded-xl bg-white/10 border border-white/20 px-3 py-2 text-xs text-white placeholder:text-slate-300 outline-none focus:border-teal-300"
                  />
                  <button
                    type="button"
                    onClick={() => onEnterGuest(guestName.trim() || 'Guest User')}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer shrink-0"
                  >
                    Enter
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── 1B. 3-MINUTE SECRET CODE CONFIRMATION CARD ──────────────────────────────
  if (view === 'confirm_code' && issuedCode) {
    const expired = codeRemainingMs <= 0;
    const pct = Math.min(100, Math.max(0, (codeRemainingMs / issuedCode.expiresInMs) * 100));
    const totalSecs = Math.ceil(codeRemainingMs / 1000);
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    const timeLabel = `${mins}:${String(secs).padStart(2, '0')}`;
    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center p-3 sm:p-6 bg-gradient-to-br from-[#e8f1fb] via-[#f4f8ff] to-[#e4f7f5]">
        <div className="w-full max-w-[440px] rounded-[28px] overflow-hidden shadow-2xl border border-white/20 bg-gradient-to-b from-[#08152e] via-[#102956] to-[#0a3c4d] text-white p-6 sm:p-8 text-center space-y-5">
          <div
            className={`w-16 h-16 mx-auto rounded-2xl flex items-center justify-center shadow-xl ${
              expired ? 'bg-rose-500/25 border border-rose-400/50' : 'bg-teal-400/20 border border-teal-300/50'
            }`}
          >
            <i
              className={`fa-solid ${expired ? 'fa-hourglass-end text-rose-300' : 'fa-shield-halved text-teal-300'} text-2xl`}
            />
          </div>

          <div className="space-y-1">
            <h2 className="text-xl font-black tracking-tight">
              {expired ? 'Secret Code Expired (3 min)' : 'Your 15-Digit Secret Code'}
            </h2>
            <p className="text-xs text-sky-200/90 leading-relaxed">
              {expired
                ? 'Unused codes expire in 3 minutes to keep your app locked down. Request a new code to register.'
                : pendingCodeMode === 'company'
                ? `Tap Confirm within ${timeLabel} to lock this code to ${companyName}.`
                : `Tap Confirm within ${timeLabel} to lock this code to your application.`}
            </p>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-500/20 border border-rose-400/40 px-3 py-2 text-xs font-semibold text-rose-100">
              {error}
            </div>
          )}

          <div
            className={`rounded-2xl p-4 border space-y-3 ${
              expired ? 'bg-rose-950/40 border-rose-400/40' : 'bg-[#071121]/80 border-teal-300/40'
            }`}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-sky-200">
              15-Digit Private Login Number
            </div>
            <div
              className={`font-mono text-lg sm:text-xl font-black tracking-wider ${
                expired ? 'text-rose-300 line-through opacity-60' : 'text-teal-300'
              }`}
            >
              {issuedCode.secretId}
            </div>

            <div className="space-y-1">
              <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    expired ? 'bg-rose-500' : pct < 20 ? 'bg-amber-400' : 'bg-gradient-to-r from-teal-400 to-sky-400'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="text-[11px] font-extrabold tracking-wide text-slate-200">
                {expired ? 'EXPIRED — 0:00 remaining' : `Expires in ${timeLabel}`}
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            {!expired ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmRegistrationWithCode()}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] hover:brightness-110 disabled:opacity-60 text-white font-extrabold text-sm shadow-lg cursor-pointer flex items-center justify-center gap-2"
              >
                <i className={`fa-solid ${submitting ? 'fa-spinner fa-spin' : 'fa-lock'}`} />
                <span>{submitting ? 'Locking Your Code…' : 'Confirm & Register Now'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={requestingCode}
                onClick={() => void requestFreshSecretCode(pendingCodeMode)}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-amber-400 to-emerald-400 hover:brightness-105 disabled:opacity-60 text-slate-950 font-extrabold text-sm shadow-lg cursor-pointer flex items-center justify-center gap-2"
              >
                <i className={`fa-solid ${requestingCode ? 'fa-spinner fa-spin' : 'fa-rotate-right'}`} />
                <span>{requestingCode ? 'Generating…' : 'Request New 15-Digit Code'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setError(null);
                setIssuedCode(null);
                setView(pendingCodeMode === 'company' ? 'create2' : 'apply');
              }}
              className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white cursor-pointer"
            >
              Back to Details
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── 2. SUCCESS CONFIRMATION CARDS (Company Registered / Application Submitted) ─
  if ((view === 'company_success' || view === 'apply_success') && pendingSession) {
    const isCompany = view === 'company_success';
    const handleSaveCredentials = async () => {
      const updated = saveSecretProfileLocally({
        fullName: pendingSession.member.fullName,
        companyName: pendingSession.org.name,
        companyCode: pendingSession.companyCode,
        secretId: pendingSession.secretId,
      });
      setSavedProfiles(updated);
      saveActiveSecretSession(pendingSession);
      setSavedAccounts(upsertSavedSecretAccount(pendingSession));
      const pw = isCompany ? createPassword : applyPassword;
      const storedInBrowser = await storeBrowserPasswordCredential({
        secretId: pendingSession.secretId,
        password: pw,
        fullName: pendingSession.member.fullName,
      });
      setBrowserAutofillSaved(storedInBrowser);
      setCredentialsSavedOnSuccess(true);
    };
    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center p-3 sm:p-6 bg-gradient-to-br from-[#e8f1fb] via-[#f4f8ff] to-[#e4f7f5]">
        <div className="w-full max-w-[440px] rounded-[28px] overflow-hidden shadow-2xl border border-white/20 bg-gradient-to-b from-[#08152e] via-[#102956] to-[#0a3c4d] text-white p-6 sm:p-8 text-center space-y-5">
          <div className="w-20 h-20 mx-auto rounded-full bg-gradient-to-br from-emerald-400 to-teal-500 flex items-center justify-center shadow-xl shadow-emerald-900/40 ring-8 ring-emerald-400/15">
            <i className="fa-solid fa-check text-3xl text-slate-950" />
          </div>

          <div className="space-y-1">
            <h2 className="text-2xl font-black tracking-tight">
              {isCompany ? 'Company Registered!' : 'Application Submitted!'}
            </h2>
            <p className="text-xs text-slate-200/85">
              {isCompany
                ? `${pendingSession.org.name} is permanently locked to your 15-digit secret code.`
                : `Your application to ${pendingSession.org.name} has been received.`}
            </p>
          </div>

          {/* Primary 15-Digit Secret Account Number Card */}
          <div className="rounded-2xl bg-white/[0.08] border border-sky-300/30 p-4 space-y-3">
            <div>
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-sky-200">
                Your 15-Digit Secret Number (Keep Safe)
              </div>
              <div className="mt-1.5 flex items-center justify-center gap-2 bg-[#071121]/70 border border-white/15 rounded-xl px-3 py-3">
                <span className="font-mono text-base sm:text-lg font-black tracking-wider text-teal-300 select-all">
                  {pendingSession.secretId}
                </span>
                <button
                  type="button"
                  onClick={() => void copyValue('secretId', pendingSession.secretId)}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer shrink-0"
                >
                  {copiedKey === 'secretId' ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-white/[0.06] border border-white/10 px-3 py-2 text-left text-[11px] flex items-center justify-between gap-2">
              <span className="text-slate-300 font-semibold">Account Name</span>
              <span className="font-extrabold text-white truncate">{pendingSession.member.fullName}</span>
            </div>

            {(pendingSession.companyCode || pendingAppRef) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
                {pendingSession.companyCode && (
                  <div className="rounded-xl bg-white/[0.06] border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[9.5px] font-bold uppercase text-slate-300">Company Code</div>
                      <div className="font-mono text-xs font-extrabold text-white truncate">
                        {pendingSession.companyCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyValue('comp', pendingSession.companyCode!)}
                      className="text-[10px] font-bold text-sky-300 cursor-pointer shrink-0"
                    >
                      {copiedKey === 'comp' ? '✓' : 'Copy'}
                    </button>
                  </div>
                )}
                {pendingAppRef && (
                  <div className="rounded-xl bg-white/[0.06] border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[9.5px] font-bold uppercase text-slate-300">Application Ref</div>
                      <div className="font-mono text-xs font-extrabold text-amber-300 truncate">
                        {pendingAppRef}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyValue('app', pendingAppRef)}
                      className="text-[10px] font-bold text-sky-300 cursor-pointer shrink-0"
                    >
                      {copiedKey === 'app' ? '✓' : 'Copy'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleSaveCredentials()}
              className={`w-full py-3 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                credentialsSavedOnSuccess
                  ? 'bg-emerald-500/25 border border-emerald-400/50 text-emerald-200'
                  : 'bg-gradient-to-r from-amber-400 to-emerald-400 hover:brightness-105 text-slate-950 shadow-md'
              }`}
            >
              <i className={`fa-solid ${credentialsSavedOnSuccess ? 'fa-circle-check' : 'fa-floppy-disk'}`} />
              <span>
                {credentialsSavedOnSuccess
                  ? 'Saved! Secret Key Ready for Next Login'
                  : 'Save Secret Key'}
              </span>
            </button>

            <p className="text-[10.5px] text-amber-200/95 leading-relaxed">
              {credentialsSavedOnSuccess
                ? browserAutofillSaved
                  ? 'Saved to your browser & device! Next time tap the 15-Digit Secret Number box and choose it above your keyboard.'
                  : 'Saved on this device! Next time tap the 15-Digit Secret Number box or pick your company from Your Accounts.'
                : 'You will stay logged in until you log out. Tap Save Secret Key so your key appears above your keyboard if you ever log in manually.'}
            </p>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => onSecretIdSession(pendingSession)}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] text-white font-extrabold text-sm shadow-lg cursor-pointer flex items-center justify-center gap-2"
            >
              <span>Go to Dashboard</span>
              <i className="fa-solid fa-arrow-right text-xs" />
            </button>

            <button
              type="button"
              onClick={() =>
                downloadIdCardFile({
                  title: isCompany ? 'Company Founder Account' : 'Member / Applicant Account',
                  companyName: pendingSession.org.name,
                  companyCode: pendingSession.companyCode,
                  secretId: pendingSession.secretId,
                  applicationRef: pendingAppRef || undefined,
                  memberName: pendingSession.member.fullName,
                })
              }
              className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white cursor-pointer flex items-center justify-center gap-2"
            >
              <i className="fa-solid fa-download" />
              <span>Download ID Card</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── 3. MAIN AUTH SHELL (Login / Create Company 2-Step / Apply / Firebase Orgs) ─
  return (
    <div className="min-h-[100dvh] w-full flex items-center justify-center p-2.5 sm:p-5 bg-gradient-to-br from-[#e8f1fb] via-[#f4f8ff] to-[#e4f7f5]">
      <div className="w-full max-w-[460px] md:max-w-[520px] rounded-[26px] overflow-hidden bg-white shadow-2xl border border-slate-200/80 flex flex-col max-h-[96dvh]">
        {/* Signature Sage Connect Dark Header */}
        <div className="bg-gradient-to-r from-[#0a1a3a] via-[#122e66] to-[#0b4b5c] px-5 pt-4 pb-4 text-white shrink-0 relative">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setView(view === 'create2' ? 'create1' : savedAccounts.length > 0 ? 'accounts' : 'welcome');
              }}
              aria-label="Go back"
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0"
            >
              <i className="fa-solid fa-arrow-left text-xs" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <SageCircuitMark size={28} />
              <div className="text-left leading-tight">
                <div className="text-base font-black tracking-tight text-white">Sage Connect</div>
                <div className="text-[10px] font-semibold text-sky-200/90">
                  Private · Secure · Global
                </div>
              </div>
            </div>
            <div className="w-9 shrink-0" />
          </div>
        </div>

        {/* 3-Tab Switcher (Login / Create Company / Apply) */}
        {activeTopTab && (
          <div className="grid grid-cols-3 gap-1.5 p-2 bg-[#f1f6fd] border-b border-slate-200/80 shrink-0">
            {[
              { key: 'login' as const, label: 'Login', icon: 'fa-lock', target: 'login' as PortalView },
              { key: 'create' as const, label: 'Create Company', icon: 'fa-building', target: 'create1' as PortalView },
              { key: 'apply' as const, label: 'Apply / Join', icon: 'fa-briefcase', target: 'apply' as PortalView },
            ].map((t) => {
              const active = activeTopTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setError(null);
                    setView(t.target);
                  }}
                  className={`py-2.5 px-2 rounded-xl text-[11px] font-extrabold flex flex-col items-center justify-center gap-1 cursor-pointer transition-all ${
                    active
                      ? 'bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] text-white shadow-md'
                      : 'bg-white text-slate-600 border border-slate-200/80 hover:border-sky-300'
                  }`}
                >
                  <i className={`fa-solid ${t.icon} text-xs`} />
                  <span className="truncate max-w-full">{t.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700 flex items-start gap-2">
              <i className="fa-solid fa-circle-exclamation mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* ── LOGIN WITH 15-DIGIT SECRET NUMBER + PASSWORD (Keyboard Autofill Ready) ── */}
          {view === 'login' && (
            <form onSubmit={handleSecretLogin} autoComplete="on" className="space-y-3.5">
              <div className="text-center space-y-1">
                <h2 className="text-lg font-black text-slate-900">Sign In Privately</h2>
                <p className="text-[11.5px] text-slate-500">
                  Tap the <span className="font-bold text-slate-700">15-Digit Secret Number</span> box to choose a saved key above your keyboard.
                </p>
              </div>

              {savedBannerMsg && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] font-semibold text-emerald-800 flex items-center gap-2">
                  <i className="fa-solid fa-circle-check text-emerald-600 shrink-0" />
                  <span>{savedBannerMsg}</span>
                </div>
              )}

              <div className="space-y-2.5">
                <div>
                  <label htmlFor="sage-secret-id" className="block text-[11px] font-bold text-slate-700 mb-1">
                    15-Digit Secret Number
                  </label>
                  <div className="relative">
                    <i className="fa-solid fa-id-card text-slate-400 text-xs absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="sage-secret-id"
                      name="username"
                      type="text"
                      required
                      autoComplete="username"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      value={secretIdInput}
                      onChange={(e) => {
                        setSecretIdInput(e.target.value.toUpperCase());
                        setSavedBannerMsg(null);
                      }}
                      placeholder="12345-67890-12345"
                      className="w-full rounded-xl bg-slate-50 border border-slate-200 pl-9 pr-3 py-2.5 text-sm font-mono font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                    />
                  </div>

                  {/* Tappable Saved Secret Keys strip (plus 1-tap Enter when a saved session exists) */}
                  {matchingSavedProfiles.length > 0 && (
                    <div className="mt-1.5 space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400 px-1">
                        Saved secret keys — tap to paste
                      </div>
                      {matchingSavedProfiles.map((prof) => {
                        const matchedAccount = savedAccounts.find(
                          (a) =>
                            a.secretId.replace(/[\s-]+/g, '').toUpperCase() ===
                            prof.secretId.replace(/[\s-]+/g, '').toUpperCase()
                        );
                        return (
                          <div
                            key={prof.secretId}
                            className="flex items-center gap-1.5 rounded-xl bg-sky-50 border border-sky-200 hover:border-blue-400 px-2.5 py-2 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSecretIdInput(prof.secretId);
                                setLoginNameInput(prof.fullName);
                                setSavedBannerMsg(`Pasted ${prof.secretId} — enter your password to sign in.`);
                                window.setTimeout(() => loginPwRef.current?.focus(), 60);
                              }}
                              className="flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <div className="text-xs font-mono font-black text-blue-700 truncate">
                                {prof.secretId}
                              </div>
                              <div className="text-[10.5px] font-semibold text-slate-700 truncate">
                                {prof.fullName}
                                {prof.companyName ? ` · ${prof.companyName}` : ''}
                              </div>
                            </button>
                            {matchedAccount && (
                              <button
                                type="button"
                                onClick={() => void handleQuickEnterAccount(matchedAccount)}
                                className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-extrabold cursor-pointer shrink-0"
                              >
                                Open
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Remove saved key ${prof.secretId}`}
                              onClick={() => setSavedProfiles(removeSavedSecretProfile(prof.secretId))}
                              className="w-6 h-6 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center cursor-pointer shrink-0"
                            >
                              <i className="fa-solid fa-xmark text-[10px]" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="sage-secret-password" className="block text-[11px] font-bold text-slate-700 mb-1">
                    Secret Password
                  </label>
                  <div className="relative">
                    <i className="fa-solid fa-lock text-slate-400 text-xs absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="sage-secret-password"
                      name="password"
                      ref={loginPwRef}
                      type={showLoginPw ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your secret password"
                      className="w-full rounded-xl bg-slate-50 border border-slate-200 pl-9 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPw((s) => !s)}
                      aria-label="Toggle password visibility"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <i className={`fa-solid ${showLoginPw ? 'fa-eye-slash' : 'fa-eye'} text-xs`} />
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="sage-login-name" className="block text-[11px] font-bold text-slate-500 mb-1">
                    Your Full Name <span className="font-normal text-slate-400">(Optional)</span>
                  </label>
                  <div className="relative">
                    <i className="fa-solid fa-user text-slate-400 text-xs absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="sage-login-name"
                      type="text"
                      autoComplete="name"
                      value={loginNameInput}
                      onChange={(e) => setLoginNameInput(e.target.value)}
                      placeholder="Optional — speeds up verification"
                      className="w-full rounded-xl bg-slate-50 border border-slate-200 pl-9 pr-3 py-2 text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex items-center gap-2 text-[10.5px] text-slate-600">
                <i className="fa-solid fa-shield-halved text-sky-600 shrink-0" />
                <span>
                  Protected with 15-digit codes, encrypted password check, and auto-lock after 5 wrong tries.
                </span>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] hover:brightness-105 disabled:opacity-60 text-white font-extrabold text-sm shadow-lg cursor-pointer flex items-center justify-center gap-2"
              >
                <i className={`fa-solid ${submitting ? 'fa-spinner fa-spin' : 'fa-right-to-bracket'}`} />
                <span>{submitting ? 'Verifying…' : 'Enter My Account'}</span>
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setShowForgotHelp((f) => !f)}
                  className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                >
                  Forgot your Secret ID or password?
                </button>
                {showForgotHelp && (
                  <p className="mt-2 rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-[11px] text-slate-600 leading-relaxed text-left">
                    Because email and phone are optional, check your downloaded{' '}
                    <strong>Sage Connect ID Card (.txt)</strong> file. If you added a recovery email or joined a company, ask your company owner/admin for help issuing a new account.
                  </p>
                )}
              </div>

              <div className="relative flex items-center py-1">
                <div className="flex-1 border-t border-slate-200" />
                <span className="px-2.5 text-[10px] font-bold uppercase text-slate-400">or</span>
                <div className="flex-1 border-t border-slate-200" />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleGoogleSignIn()}
                  className="py-2.5 px-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-brands fa-google text-red-500 text-xs" />
                  <span>Google Sign-In</span>
                </button>
                <button
                  type="button"
                  onClick={() => onEnterGuest('Guest User')}
                  className="py-2.5 px-3 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-compass text-xs" />
                  <span>Try as Guest</span>
                </button>
              </div>
            </form>
          )}

          {/* ── CREATE COMPANY: STEP 1 (BASIC INFO) ── */}
          {view === 'create1' && (
            <form onSubmit={handleCreateStep1Next} className="space-y-3">
              <div className="rounded-xl bg-gradient-to-r from-[#eff4ff] to-[#e9fbf8] border border-sky-200/80 px-3.5 py-2.5 flex items-center gap-3">
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#3c4be6] to-[#1bc4b6] text-white flex items-center justify-center shrink-0">
                  <i className="fa-solid fa-building text-sm" />
                </span>
                <div>
                  <div className="text-xs font-extrabold text-slate-900">Register Your Company (Step 1 of 2)</div>
                  <div className="text-[11px] text-slate-500">Phone number &amp; website are optional.</div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Company Name *</label>
                <input
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g. Nile Horizon Ltd"
                  className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Company Type *</label>
                  <select
                    value={companyType}
                    onChange={(e) => setCompanyType(e.target.value)}
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  >
                    {COMPANY_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Location *</label>
                  <input
                    type="text"
                    required
                    value={companyLocation}
                    onChange={(e) => setCompanyLocation(e.target.value)}
                    placeholder="e.g. Kampala, Uganda"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Description *</label>
                <textarea
                  rows={2}
                  required
                  value={companyDesc}
                  onChange={(e) => setCompanyDesc(e.target.value)}
                  placeholder="Tell teammates what your company does…"
                  className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Contact Phone <span className="text-slate-400 font-medium">(Optional)</span>
                  </label>
                  <input
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="+256 700 000000"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Website <span className="text-slate-400 font-medium">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="https://example.com"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] text-white font-extrabold text-sm shadow-lg cursor-pointer flex items-center justify-center gap-2"
              >
                <span>Continue</span>
                <i className="fa-solid fa-arrow-right text-xs" />
              </button>
            </form>
          )}

          {/* ── CREATE COMPANY: STEP 2 (OWNER & SECRET ID PASSWORD) ── */}
          {view === 'create2' && (
            <form onSubmit={handleCreateCompanySubmit} className="space-y-3">
              <div className="rounded-xl bg-gradient-to-r from-[#eff4ff] to-[#e9fbf8] border border-sky-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-extrabold text-slate-900">Account &amp; Details (Step 2 of 2)</div>
                  <div className="text-[11px] text-slate-500 truncate">For: {companyName}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setView('create1')}
                  className="text-[11px] font-bold text-blue-600 cursor-pointer shrink-0"
                >
                  Edit Info
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Your Full Name *</label>
                  <input
                    type="text"
                    required
                    value={ownerFullName}
                    onChange={(e) => setOwnerFullName(e.target.value)}
                    placeholder="e.g. Sarah K."
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Your Title *</label>
                  <input
                    type="text"
                    required
                    value={ownerPosition}
                    onChange={(e) => setOwnerPosition(e.target.value)}
                    placeholder="Founder & CEO"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Unique Username (@handle) <span className="text-slate-400 font-medium">(For search &amp; Versus invites)</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-slate-400">@</span>
                  <input
                    type="text"
                    value={ownerUsername}
                    onChange={(e) => setOwnerUsername(e.target.value.replace(/^@+/, '').toLowerCase())}
                    placeholder="e.g. sarah_design"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 pl-7 pr-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
                {ownerUsername.trim() && usernameStatus && (
                  <p className={`mt-1 text-[10.5px] font-bold ${usernameStatus.valid && usernameStatus.available ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {usernameStatus.valid && usernameStatus.available ? '✓ ' : '✕ '}
                    {usernameStatus.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Email Address <span className="text-slate-400 font-medium">(Optional)</span>
                </label>
                <input
                  type="email"
                  value={optionalEmail}
                  onChange={(e) => setOptionalEmail(e.target.value)}
                  placeholder="Leave blank if you prefer Secret ID only"
                  className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Create Secret Password *</label>
                <div className="relative">
                  <input
                    type={showCreatePw ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={createPassword}
                    onChange={(e) => setCreatePassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 pr-10 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreatePw((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
                  >
                    <i className={`fa-solid ${showCreatePw ? 'fa-eye-slash' : 'fa-eye'} text-xs`} />
                  </button>
                </div>
                {createPassword && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div className={`h-full transition-all ${pwStrength.barColor}`} style={{ width: `${pwStrength.pct}%` }} />
                    </div>
                    <span className="text-[10px] font-bold text-slate-500">{pwStrength.label}</span>
                  </div>
                )}
              </div>

              {/* Optional Company Logo Upload */}
              <label className="block rounded-xl border border-dashed border-sky-300 bg-sky-50/60 hover:bg-sky-50 px-3 py-3 text-center cursor-pointer transition-colors">
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleLogoPick} className="hidden" />
                {logoDataUrl ? (
                  <div className="flex items-center justify-center gap-2.5">
                    <img src={logoDataUrl} alt="Company logo preview" className="w-9 h-9 rounded-lg object-cover border border-slate-200" />
                    <span className="text-xs font-bold text-slate-700">Logo ready · Tap to change</span>
                  </div>
                ) : (
                  <div className="text-[11px] font-semibold text-sky-800">
                    <i className="fa-solid fa-cloud-arrow-up mr-1.5" />
                    Upload Company Logo (Optional · JPG/PNG)
                  </div>
                )}
              </label>

              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] font-semibold text-emerald-800 flex items-center gap-2">
                <i className="fa-solid fa-clock text-emerald-600 shrink-0" />
                <span>Next step issues a 15-digit secret code valid for 3 minutes to confirm registration.</span>
              </div>

              <button
                type="submit"
                disabled={requestingCode}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] disabled:opacity-60 text-white font-extrabold text-sm shadow-lg cursor-pointer flex items-center justify-center gap-2"
              >
                <i className={`fa-solid ${requestingCode ? 'fa-spinner fa-spin' : 'fa-key'}`} />
                <span>{requestingCode ? 'Generating 15-Digit Code…' : 'Get 15-Digit Secret Code'}</span>
              </button>
            </form>
          )}

          {/* ── APPLY FOR A VACANCY / JOIN COMPANY ── */}
          {view === 'apply' && (
            <form onSubmit={handleApplySubmit} className="space-y-3">
              <div className="rounded-xl bg-gradient-to-r from-[#eff4ff] to-[#e9fbf8] border border-sky-200/80 px-3.5 py-2.5 flex items-center gap-3">
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#3c4be6] to-[#1bc4b6] text-white flex items-center justify-center shrink-0">
                  <i className="fa-solid fa-briefcase text-sm" />
                </span>
                <div>
                  <div className="text-xs font-extrabold text-slate-900">Apply for a Vacancy / Join Team</div>
                  <div className="text-[11px] text-slate-500">Email &amp; phone are optional — you get a Secret ID.</div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Select Company *</label>
                {publicCompanies.length > 0 ? (
                  <select
                    value={applyCompanyId}
                    onChange={(e) => setApplyCompanyId(e.target.value)}
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  >
                    {publicCompanies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}{c.companyCode ? ` (${c.companyCode})` : ''} — {c.industry}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    value={applyCompanyId}
                    onChange={(e) => setApplyCompanyId(e.target.value)}
                    placeholder="Enter Company Code (e.g. SCB-2026-4593)"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Position Applied For *</label>
                  <select
                    value={applyPosition}
                    onChange={(e) => setApplyPosition(e.target.value)}
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  >
                    {VACANCY_POSITIONS.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Your Full Name *</label>
                  <input
                    type="text"
                    required
                    value={applyFullName}
                    onChange={(e) => setApplyFullName(e.target.value)}
                    placeholder="e.g. David O."
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Unique Username (@handle) <span className="text-slate-400 font-medium">(For search &amp; Versus invites)</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-slate-400">@</span>
                  <input
                    type="text"
                    value={applyUsername}
                    onChange={(e) => setApplyUsername(e.target.value.replace(/^@+/, '').toLowerCase())}
                    placeholder="e.g. david_k"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 pl-7 pr-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
                {applyUsername.trim() && usernameStatus && (
                  <p className={`mt-1 text-[10.5px] font-bold ${usernameStatus.valid && usernameStatus.available ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {usernameStatus.valid && usernameStatus.available ? '✓ ' : '✕ '}
                    {usernameStatus.message}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Phone <span className="text-slate-400 font-medium">(Optional)</span>
                  </label>
                  <input
                    type="tel"
                    value={applyPhone}
                    onChange={(e) => setApplyPhone(e.target.value)}
                    placeholder="+256 700 000000"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Email <span className="text-slate-400 font-medium">(Optional)</span>
                  </label>
                  <input
                    type="email"
                    value={applyEmail}
                    onChange={(e) => setApplyEmail(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Create Secret Password *</label>
                <div className="relative">
                  <input
                    type={showApplyPw ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={applyPassword}
                    onChange={(e) => setApplyPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 pr-10 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApplyPw((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
                  >
                    <i className={`fa-solid ${showApplyPw ? 'fa-eye-slash' : 'fa-eye'} text-xs`} />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Short Cover Letter <span className="text-slate-400 font-medium">(Optional)</span>
                </label>
                <textarea
                  rows={2}
                  value={applyCover}
                  onChange={(e) => setApplyCover(e.target.value)}
                  placeholder="Tell us why you are a good fit…"
                  className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={requestingCode}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] disabled:opacity-60 text-white font-extrabold text-sm shadow-lg cursor-pointer flex items-center justify-center gap-2"
              >
                <i className={`fa-solid ${requestingCode ? 'fa-spinner fa-spin' : 'fa-key'}`} />
                <span>{requestingCode ? 'Generating 15-Digit Code…' : 'Get 15-Digit Code & Apply'}</span>
              </button>
            </form>
          )}

          {/* ── EXISTING GOOGLE / FIREBASE ORGANIZATION PICKER ── */}
          {view === 'firebase_orgs' && firebaseUser && (
            <div className="space-y-3.5">
              <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 truncate">
                    {firebaseUser.displayName || firebaseUser.email}
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">{firebaseUser.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void signOut(auth);
                    setView('login');
                  }}
                  className="text-[11px] font-bold text-rose-600 cursor-pointer shrink-0"
                >
                  Switch
                </button>
              </div>

              {loadingOrgs ? (
                <div className="text-xs text-slate-500 text-center py-4">Loading your companies…</div>
              ) : (
                <>
                  {fbMyOrgs.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-extrabold text-slate-700">Your Companies</div>
                      {fbMyOrgs.map((o) => (
                        <button
                          key={o.orgId}
                          type="button"
                          onClick={() => void handleOpenFbOrg(o.orgId)}
                          className="w-full text-left px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-[#eff4ff] to-[#e9fbf8] border border-sky-300/70 flex items-center justify-between cursor-pointer"
                        >
                          <div>
                            <div className="text-xs font-extrabold text-slate-900">{o.orgName}</div>
                            <div className="text-[10.5px] text-slate-500">{o.role} · {o.position}</div>
                          </div>
                          <i className="fa-solid fa-arrow-right text-blue-600 text-xs" />
                        </button>
                      ))}
                    </div>
                  )}

                  {fbDirectoryOrgs.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-extrabold text-slate-700">Join a Company</div>
                      <select
                        value={fbSelectedOrgId}
                        onChange={(e) => setFbSelectedOrgId(e.target.value)}
                        className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900"
                      >
                        {fbDirectoryOrgs.map((c) => (
                          <option key={c.id} value={c.id}>{c.name} — {c.industry}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={submitting || !fbSelectedOrgId}
                        onClick={() => void handleOpenFbOrg(fbSelectedOrgId)}
                        className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                      >
                        Join Selected Company
                      </button>
                    </div>
                  )}

                  <form onSubmit={handleCreateFbOrg} className="pt-2 border-t border-slate-200 space-y-2">
                    <div className="text-[11px] font-extrabold text-slate-700">Or Create New Company</div>
                    <input
                      type="text"
                      required
                      value={fbOrgName}
                      onChange={(e) => setFbOrgName(e.target.value)}
                      placeholder="Company name"
                      className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900"
                    />
                    <select
                      value={fbIndustry}
                      onChange={(e) => setFbIndustry(e.target.value)}
                      className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900"
                    >
                      {COMPANY_TYPES.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] text-white text-xs font-extrabold cursor-pointer"
                    >
                      Create &amp; Enter Dashboard
                    </button>
                  </form>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
