import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, googleProvider, isFirebaseConfigured, testConnection } from '../firebase';
import {
  createOrganizationInFirestore,
  ensureUserProfileDocs,
  joinOrganizationInFirestore,
  listDirectoryOrgs,
  listUserOrgMemberships,
} from '../firestoreService';
import { CompanyInfo, MemberProfile, UserOrgMembership } from '../types';
import {
  loadRecentAccounts,
  rememberAccount,
  removeRecentAccount,
  type RecentAccountEntry,
} from '../storage';

interface AuthPortalProps {
  firebaseUser: User | null;
  onOrgSelected: (payload: {
    org: CompanyInfo;
    member: MemberProfile;
    allOrgs: UserOrgMembership[];
  }) => void;
  onEnterGuest: (guestName?: string) => void;
}

type AuthTab = 'signin' | 'register' | 'join';

const LAST_EMAIL_KEY = 'sage_connect_last_email_hint';

export default function AuthPortal({ firebaseUser, onOrgSelected, onEnterGuest }: AuthPortalProps) {
  const [tab, setTab] = useState<AuthTab>('signin');
  const [directoryOrgs, setDirectoryOrgs] = useState<CompanyInfo[]>([]);
  const [myOrgs, setMyOrgs] = useState<UserOrgMembership[]>([]);
  const [loadingOrgs, setLoadingOrgs] = useState(false);
  const [recentAccounts, setRecentAccounts] = useState<RecentAccountEntry[]>(() => loadRecentAccounts());
  const [guestNameInput, setGuestNameInput] = useState('');

  // Account fields
  const [email, setEmail] = useState(() => localStorage.getItem(LAST_EMAIL_KEY) || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');

  // Organization fields
  const [orgName, setOrgName] = useState('');
  const [industry, setIndustry] = useState('');
  const [position, setPosition] = useState('Organization Owner & CEO');
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [joinAsRole, setJoinAsRole] = useState<'Member' | 'Guest'>('Member');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'checking' | 'ok' | 'error'>('checking');

  useEffect(() => {
    void testConnection().then((res) => {
      setConnectionStatus(res.ok ? 'ok' : 'error');
    });
  }, [firebaseUser?.uid]);

  const refreshOrgs = async (u: User | null) => {
    if (!u) {
      setDirectoryOrgs([]);
      setMyOrgs([]);
      return;
    }
    setLoadingOrgs(true);
    try {
      const [dirList, userRefs] = await Promise.all([
        listDirectoryOrgs(),
        listUserOrgMemberships(u.uid).catch(() => []),
      ]);
      setDirectoryOrgs(dirList);
      setMyOrgs(userRefs);
      if (dirList.length > 0 && !selectedOrgId) {
        setSelectedOrgId(dirList[0].id);
      }
      if (userRefs.length > 0) {
        setTab('join');
      }
    } finally {
      setLoadingOrgs(false);
    }
  };

  useEffect(() => {
    if (firebaseUser) {
      setFullName((prev) => prev || firebaseUser.displayName || '');
      const verified =
        firebaseUser.emailVerified ||
        firebaseUser.providerData.some((p) => p.providerId === 'google.com');
      setNeedsVerification(!verified);
      void refreshOrgs(firebaseUser);
    } else {
      setNeedsVerification(false);
      setMyOrgs([]);
    }
  }, [firebaseUser]);

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfoMsg(null);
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
      setRecentAccounts(loadRecentAccounts());
      setNeedsVerification(false);
      await refreshOrgs(cred.user);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const raw = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (code === 'auth/popup-blocked' || raw.includes('popup-blocked')) {
        setError('Your browser blocked the Google sign-in popup. Allow popups for this site and tap Continue with Google again.');
      } else if (code === 'auth/popup-closed-by-user' || raw.includes('popup-closed-by-user')) {
        setError('Google sign-in window was closed before completing sign-in. Tap Continue with Google to try again.');
      } else if (code === 'auth/unauthorized-domain' || raw.includes('unauthorized-domain')) {
        setError(`Domain "${window.location.hostname}" is not authorized for Google Sign-In in this Firebase project.`);
      } else if (code === 'auth/operation-not-allowed' || raw.includes('operation-not-allowed')) {
        setError('Google Sign-In is not enabled in Firebase Authentication -> Sign-in method yet.');
      } else {
        setError(raw);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailAuthFirst = async (): Promise<User | null> => {
    if (firebaseUser) return firebaseUser;
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      throw new Error('Enter your email address and password.');
    }
    localStorage.setItem(LAST_EMAIL_KEY, cleanEmail);

    if (tab === 'signin') {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
      await ensureUserProfileDocs(cred.user);
      if (!cred.user.emailVerified) {
        setNeedsVerification(true);
        throw new Error('Please verify your email address first (check your inbox), then tap "Check Verification".');
      }
      return cred.user;
    } else {
      if (!fullName.trim()) {
        throw new Error('Enter your full name to register.');
      }
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      await updateProfile(cred.user, { displayName: fullName.trim() });
      await ensureUserProfileDocs(cred.user, {
        displayName: fullName.trim(),
        phone: phone.trim(),
      });
      await sendEmailVerification(cred.user);
      setNeedsVerification(true);
      setInfoMsg(`Verification link sent to ${cleanEmail}. Verify your email and click "I Verified My Email" below (or use Google Sign-In).`);
      return null;
    }
  };

  const handleCompleteAction = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setSubmitting(true);

    try {
      const u = await handleEmailAuthFirst();
      if (!u) {
        setSubmitting(false);
        return;
      }

      if (tab === 'signin') {
        const userRefs = await listUserOrgMemberships(u.uid);
        setMyOrgs(userRefs);
        if (userRefs.length === 1) {
          const joined = await joinOrganizationInFirestore(u, userRefs[0].orgId, {
            fullName: fullName.trim() || u.displayName || 'Member',
            phone: phone.trim(),
          });
          onOrgSelected({ org: joined.org, member: joined.member, allOrgs: userRefs });
          return;
        }
        setInfoMsg('Signed in! Pick one of your organizations below or register a new one.');
        setTab('join');
        return;
      }

      if (tab === 'register') {
        if (!orgName.trim()) {
          throw new Error('Enter your organization or company name.');
        }
        const created = await createOrganizationInFirestore(u, {
          name: orgName.trim(),
          industry: industry.trim() || 'Business',
          fullName: fullName.trim() || u.displayName || 'Owner',
          phone: phone.trim(),
          position: position.trim() || 'Organization Owner',
        });
        const refs = await listUserOrgMemberships(u.uid);
        onOrgSelected({ org: created.org, member: created.member, allOrgs: refs });
        return;
      }

      if (tab === 'join') {
        const targetId = selectedOrgId || directoryOrgs[0]?.id || myOrgs[0]?.orgId;
        if (!targetId) {
          throw new Error('Select an organization to open or join.');
        }
        const joined = await joinOrganizationInFirestore(u, targetId, {
          fullName: fullName.trim() || u.displayName || 'Member',
          phone: phone.trim(),
          requestedRole: joinAsRole,
        });
        const refs = await listUserOrgMemberships(u.uid);
        onOrgSelected({ org: joined.org, member: joined.member, allOrgs: refs });
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const raw = err instanceof Error ? err.message : 'Unable to complete sign-in.';
      if (code === 'auth/operation-not-allowed' || raw.includes('auth/operation-not-allowed')) {
        setError('Please tap "Continue with Google" at the top to sign in instantly (Email/Password login is not enabled on this project).');
      } else {
        setError(raw);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenMyOrg = async (orgId: string) => {
    if (!firebaseUser) return;
    setSubmitting(true);
    setError(null);
    try {
      const joined = await joinOrganizationInFirestore(firebaseUser, orgId, {
        fullName: fullName.trim() || firebaseUser.displayName || 'Member',
        phone: phone.trim(),
      });
      const refs = await listUserOrgMemberships(firebaseUser.uid);
      onOrgSelected({ org: joined.org, member: joined.member, allOrgs: refs });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to open organization.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckVerified = async () => {
    if (!auth.currentUser) return;
    setSubmitting(true);
    setError(null);
    try {
      await reload(auth.currentUser);
      if (auth.currentUser.emailVerified) {
        setNeedsVerification(false);
        setInfoMsg('Email verified! Finish registering or joining an organization below.');
        await refreshOrgs(auth.currentUser);
      } else {
        setError('Email is still unverified. Check your inbox/spam folder and click the link.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden flex items-center justify-center p-3 md:p-6 bg-[#071121]">
      <div className="w-full max-w-[420px] md:max-w-[880px] grid grid-cols-1 md:grid-cols-12 rounded-3xl overflow-hidden border border-slate-800 bg-[#0d182d] text-slate-100 shadow-2xl">
        {/* Left Brand Panel (compact on mobile, side column on PC) */}
        <div className="md:col-span-5 bg-gradient-to-br from-[#0b1730] via-[#13254b] to-[#1d1b4b] p-5 md:p-7 flex flex-col justify-between border-b md:border-b-0 md:border-r border-slate-800">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center shadow-lg">
                <i className="fa-solid fa-crown text-slate-950 text-lg" />
              </div>
              {!isFirebaseConfigured && (
                <span className="text-[11px] font-semibold text-amber-300">
                  Firebase Config Needed
                </span>
              )}
            </div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight mt-4">
              Sage Connect
            </h1>
            <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
              Simple organization workspace with private 1-on-1 messaging, teams, project boards, and calendar.
            </p>
          </div>

          <div className="hidden md:block space-y-2.5 mt-6 text-xs text-slate-300">
            <div className="flex items-center gap-2.5">
              <i className="fa-solid fa-lock text-amber-400 w-4 text-center" />
              <span>Private two-party chats only both users can read</span>
            </div>
            <div className="flex items-center gap-2.5">
              <i className="fa-solid fa-users-gear text-sky-400 w-4 text-center" />
              <span>Multi-organization roles & group permissions</span>
            </div>
            <div className="flex items-center gap-2.5">
              <i className="fa-solid fa-list-check text-emerald-400 w-4 text-center" />
              <span>Project boards, deadlines, reminders & calendar</span>
            </div>
          </div>
        </div>

        {/* Right Interactive Auth / Org Onboarding Panel */}
        <div className="md:col-span-7 p-4 sm:p-6 max-h-[84dvh] md:max-h-none overflow-y-auto">
          {/* Quick User Bar if already signed in */}
          {firebaseUser ? (
            <div className="mb-3 rounded-xl bg-slate-900/90 border border-slate-700 px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">
                  Signed in as {firebaseUser.displayName || firebaseUser.email}
                </div>
                <div className="text-[11px] text-slate-400 truncate">{firebaseUser.email}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  className="text-[11px] font-bold text-sky-400 hover:underline cursor-pointer"
                >
                  Google Switch
                </button>
                <button
                  type="button"
                  onClick={() => signOut(auth)}
                  className="text-[11px] font-bold text-amber-400 hover:underline cursor-pointer"
                >
                  Switch Account
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 mb-3">
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-white text-slate-900 font-bold text-xs flex items-center justify-center gap-2 shadow hover:bg-slate-100 cursor-pointer disabled:opacity-60"
              >
                <i className="fa-brands fa-google text-red-500 text-sm" />
                Continue with Google (Instant)
              </button>

              {recentAccounts.length > 0 && (
                <div className="bg-[#0a1324] border border-slate-800 rounded-xl p-2 space-y-1">
                  <div className="flex items-center justify-between">
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">
                      Quick Switch Account
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        localStorage.removeItem('sage_connect_recent_accounts_v1');
                        setRecentAccounts([]);
                      }}
                      className="text-[10px] font-bold text-slate-400 hover:text-rose-400 cursor-pointer"
                    >
                      Clear All
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {recentAccounts.map((acc) => (
                      <div
                        key={acc.uid}
                        className="inline-flex items-center bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (acc.provider === 'google') {
                              void handleGoogleSignIn();
                            } else {
                              setEmail(acc.email);
                              setTab('signin');
                            }
                          }}
                          className="text-[11px] font-semibold pl-2.5 pr-1.5 py-1 flex items-center gap-1.5 cursor-pointer"
                        >
                          <i className={`fa-solid ${acc.provider === 'google' ? 'fa-brands fa-google text-red-400' : 'fa-user text-amber-400'} text-[10px]`} />
                          <span className="truncate max-w-[130px]">{acc.displayName}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setRecentAccounts(removeRecentAccount(acc.uid))}
                          title="Remove from history"
                          aria-label={`Remove ${acc.displayName} from quick switch`}
                          className="px-1.5 py-1 text-[10px] text-slate-400 hover:text-rose-400 cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {needsVerification && firebaseUser && (
            <div className="mb-3 rounded-xl bg-amber-500/15 border border-amber-400/50 p-3 text-xs text-amber-200 space-y-2">
              <p className="font-bold">Email verification required before creating or joining organizations.</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCheckVerified}
                  className="bg-amber-400 text-slate-950 font-bold px-3 py-1.5 rounded-lg cursor-pointer"
                >
                  I Verified My Email
                </button>
                <button
                  type="button"
                  onClick={() => sendEmailVerification(firebaseUser)}
                  className="bg-slate-800 text-white font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
                >
                  Resend Link
                </button>
              </div>
            </div>
          )}

          {/* Simple 3-Tab Switcher */}
          <div className="grid grid-cols-3 gap-1.5 bg-[#0a1324] p-1 rounded-xl border border-slate-800 mb-3">
            <button
              type="button"
              onClick={() => {
                setTab('register');
                setError(null);
              }}
              className={`py-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                tab === 'register'
                  ? 'bg-[#1e293b] text-amber-400 shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Create Org
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('join');
                setError(null);
                if (firebaseUser) void refreshOrgs(firebaseUser);
              }}
              className={`py-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                tab === 'join'
                  ? 'bg-[#1e293b] text-amber-400 shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Join / My Orgs
            </button>
            {!firebaseUser && (
              <button
                type="button"
                onClick={() => {
                  setTab('signin');
                  setError(null);
                }}
                className={`py-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  tab === 'signin'
                    ? 'bg-[#1e293b] text-amber-400 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Sign In
              </button>
            )}
          </div>

          {/* Your Existing Multi-Organization Switcher */}
          {firebaseUser && myOrgs.length > 0 && tab === 'join' && (
            <div className="mb-3 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-300">
                Your Organizations (Tap to Open):
              </div>
              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {myOrgs.map((org) => (
                  <button
                    key={org.orgId}
                    type="button"
                    onClick={() => handleOpenMyOrg(org.orgId)}
                    className="w-full text-left px-3 py-2 rounded-xl border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 flex items-center justify-between cursor-pointer"
                  >
                    <div>
                      <div className="text-xs font-extrabold text-white">{org.orgName}</div>
                      <div className="text-[10px] text-amber-300">
                        {org.role} · {org.position}
                      </div>
                    </div>
                    <i className="fa-solid fa-arrow-right text-amber-400 text-xs" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleCompleteAction} className="space-y-2.5">
            {!firebaseUser && (
              <>
                {tab !== 'signin' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-300 mb-1">
                        Your Full Name
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Sarah K."
                        className="w-full rounded-xl bg-[#0a1324] border border-slate-700 px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-300 mb-1">
                        Phone (Private, Contact Match)
                      </label>
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+256 700 000000"
                        className="w-full rounded-xl bg-[#0a1324] border border-slate-700 px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-300 mb-1">Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@company.com"
                      className="w-full rounded-xl bg-[#0a1324] border border-slate-700 px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-300 mb-1">Password</label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min 6 characters"
                        className="w-full rounded-xl bg-[#0a1324] border border-slate-700 px-3 py-2 pr-8 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
                        aria-label="Toggle password visibility"
                      >
                        <i className={`fa-solid ${showPassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`} />
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}

            {tab === 'register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-300 mb-1">
                    Organization Name
                  </label>
                  <input
                    type="text"
                    required
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="e.g. Nexus Ventures"
                    className="w-full rounded-xl bg-[#0a1324] border border-slate-700 px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-300 mb-1">
                    Industry & Your Title
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={industry}
                      onChange={(e) => setIndustry(e.target.value)}
                      placeholder="Tech"
                      className="w-full rounded-xl bg-[#0a1324] border border-slate-700 px-2.5 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                    <input
                      type="text"
                      value={position}
                      onChange={(e) => setPosition(e.target.value)}
                      placeholder="Owner"
                      className="w-full rounded-xl bg-[#0a1324] border border-slate-700 px-2.5 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                  </div>
                </div>
              </div>
            )}

            {tab === 'join' && (
              <div className="space-y-2">
                <div className="text-[10px] font-bold text-slate-300">
                  Press an Organization Name to Join:
                </div>
                {!firebaseUser ? (
                  <p className="text-[11px] text-slate-400 bg-[#0a1324] border border-slate-800 rounded-xl p-2.5">
                    Sign in with Google or create your account above first to view & join directory organizations.
                  </p>
                ) : loadingOrgs ? (
                  <p className="text-xs text-slate-400">Loading organizations...</p>
                ) : directoryOrgs.length === 0 ? (
                  <p className="text-[11px] text-amber-300 bg-[#0a1324] border border-slate-800 rounded-xl p-2.5">
                    No directory organizations yet. Tap Create Org to register the first one!
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                    {directoryOrgs.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedOrgId(c.id)}
                        className={`w-full text-left px-3 py-2 rounded-xl border flex items-center justify-between cursor-pointer ${
                          selectedOrgId === c.id
                            ? 'bg-[#172542] border-amber-400 text-white'
                            : 'bg-[#0a1324] border-slate-700 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-bold">{c.name}</div>
                          <div className="text-[10px] text-slate-400">
                            {c.industry} · {c.memberCount ?? 1} members
                          </div>
                        </div>
                        {selectedOrgId === c.id && (
                          <i className="fa-solid fa-circle-check text-amber-400 text-xs" />
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {firebaseUser && directoryOrgs.length > 0 && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-slate-400 font-semibold">Join as:</span>
                    {(['Member', 'Guest'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setJoinAsRole(r)}
                        className={`px-2.5 py-1 rounded-lg font-bold border cursor-pointer ${
                          joinAsRole === r
                            ? 'bg-amber-400 text-slate-950 border-amber-400'
                            : 'bg-[#0a1324] text-slate-300 border-slate-700'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-red-500/15 border border-red-500/40 px-3 py-2 text-xs text-red-200 font-semibold">
                {error}
              </div>
            )}
            {infoMsg && (
              <div className="rounded-xl bg-sky-500/15 border border-sky-400/40 px-3 py-2 text-xs text-sky-200 font-semibold">
                {infoMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || (tab === 'join' && !!firebaseUser && directoryOrgs.length === 0)}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-slate-950 font-extrabold text-xs shadow-lg cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <i
                className={`fa-solid ${
                  tab === 'signin'
                    ? 'fa-right-to-bracket'
                    : tab === 'register'
                    ? 'fa-building'
                    : 'fa-user-plus'
                }`}
              />
              {submitting
                ? 'Please wait...'
                : tab === 'signin'
                ? 'Sign In'
                : tab === 'register'
                ? 'Register Organization'
                : 'Join Selected Organization'}
            </button>
          </form>

          {/* Guest Access Without Sign-In */}
          <div className="mt-3 pt-3 border-t border-slate-800 space-y-2">
            <div className="text-[10px] font-bold text-slate-400 text-center uppercase tracking-wide">
              Or Explore Without Signing In
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={guestNameInput}
                onChange={(e) => setGuestNameInput(e.target.value)}
                placeholder="Your display name (optional)"
                className="flex-1 min-w-0 rounded-xl bg-[#0a1324] border border-slate-700 px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
              />
              <button
                type="button"
                onClick={() => onEnterGuest(guestNameInput.trim() || 'Guest User')}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs cursor-pointer shrink-0 flex items-center gap-1.5"
              >
                <i className="fa-solid fa-user-secret" />
                <span>Use as Guest</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
