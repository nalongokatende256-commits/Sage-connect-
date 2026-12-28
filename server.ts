import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let serverSupabaseClient: SupabaseClient | null = null;
function getServerSupabase(): SupabaseClient | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (
    !url ||
    !serviceKey ||
    !url.startsWith('https://') ||
    url.includes('YOUR_PROJECT_REF') ||
    serviceKey.includes('MY_SUPABASE_')
  ) {
    return null;
  }
  if (!serverSupabaseClient) {
    serverSupabaseClient = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return serverSupabaseClient;
}

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = path.join(DATA_DIR, 'company-db.json');
const SESSION_SECRET_FILE = path.join(DATA_DIR, 'session-secret');
function loadOrCreateSessionSecret(): string {
  const fromEnv = (process.env.SESSION_SECRET || '').trim();
  if (fromEnv) return fromEnv;
  try {
    if (fs.existsSync(SESSION_SECRET_FILE)) {
      const existing = fs.readFileSync(SESSION_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SESSION_SECRET_FILE, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}
const SESSION_SECRET = loadOrCreateSessionSecret();
const SESSION_COOKIE_NAME = 'sage_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 365 * 10; // 10 years — stays logged in until explicit logout

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for TTS (gemini-3.8-flash-lite-tts) and transcription (gemini-3.5-transcribe)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const ALLOWED_SAGE_VOICES = new Set(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir']);
function sanitizeVoice(raw?: string): string {
  return raw && ALLOWED_SAGE_VOICES.has(raw) ? raw : 'Zephyr';
}
function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
}

interface StoredCompany {
  id: string;
  companyCode?: string;
  name: string;
  industry: string;
  location?: string;
  description?: string;
  website?: string;
  contactPhone?: string;
  email?: string;
  logoDataUrl?: string;
  createdAt: string;
  createdByMemberId: string;
}

interface StoredMember {
  id: string;
  companyId: string;
  fullName: string;
  loginId: string;
  username?: string;
  secretId?: string;
  email?: string;
  phone?: string;
  bio?: string;
  role: 'Founder' | 'Executive' | 'Manager' | 'Member';
  position?: string;
  passwordHash: string;
  color: string;
  createdAt: string;
}

interface StoredApplication {
  id: string;
  companyId: string;
  companyName: string;
  applicantMemberId: string;
  applicantSecretId: string;
  fullName: string;
  positionApplied: string;
  phone?: string;
  email?: string;
  coverLetter?: string;
  status: 'pending' | 'reviewing' | 'accepted' | 'declined';
  createdAt: string;
}

interface DirectMessage {
  id: string;
  companyId: string;
  fromMemberId: string;
  toMemberId: string;
  text: string;
  createdAt: string;
}

interface CompanyWorkspaceData {
  documents: unknown[];
  learnModules: unknown[];
  quizQuestions: unknown[];
  quizBestScores: Record<string, number>;
  stories: unknown[];
  groups: unknown[];
  tasks: unknown[];
  marketplace: unknown[];
  helpPosts: unknown[];
  announcements: unknown[];
  jobOpenings: unknown[];
  expenses: unknown[];
  habits: unknown[];
  flashcards: unknown[];
  events: unknown[];
  healthLogs: Record<string, { waterGlasses: number; steps: number; workoutMins: number }>;
  memberSettings: Record<
    string,
    { systemActive: boolean; soundEnabled: boolean; compactMode?: boolean; showPresence?: boolean }
  >;
  memberContacts: Record<string, { id: string; name: string; phone: string; email?: string }[]>;
}

interface StoredGlobalUsername {
  userId: string;
  username: string;
  displayName: string;
  initials: string;
  color: string;
  updatedAt: string;
}

interface StoredVersusInvite {
  id: string;
  roomId: string;
  roomTitle: string;
  inviteCode: string;
  fromUserId: string;
  fromName: string;
  fromUsername: string;
  fromColor: string;
  toUserId: string;
  toUsername: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  createdAt: string;
  respondedAt?: string;
}

interface StoredCompanyPostComment {
  id: string;
  authorId: string;
  authorName: string;
  authorInitials: string;
  authorColor: string;
  text: string;
  createdAt: string;
}

interface StoredCompanyPost {
  id: string;
  companyId: string;
  authorId: string;
  authorName: string;
  authorInitials: string;
  authorColor: string;
  authorRole?: string;
  title: string;
  body: string;
  category: 'update' | 'workspace' | 'file' | 'finance' | 'task' | 'photo' | 'proposal' | 'meeting';
  imageUrl?: string;
  attachmentLabel?: string;
  meetingId?: string;
  meetingProposalId?: string;
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  approvalNote?: string;
  approvedByName?: string;
  likedBy: string[];
  comments: StoredCompanyPostComment[];
  createdAt: string;
}

type StoredMeetingRole = 'participant' | 'secretary' | 'chairperson';
type StoredMeetingSectionKey = 'agenda' | 'attendance' | 'discussion' | 'proposals' | 'decisions' | 'actions';

interface StoredMeeting {
  id: string;
  companyId: string;
  title: string;
  meetingCode: string;
  creatorId: string;
  creatorName: string;
  chairpersonId: string | null;
  chairpersonName: string | null;
  chairpersonIsTemporary: boolean;
  realChairpersonHash: string | null;
  secretaryId: string | null;
  secretaryName: string | null;
  secretaryIsTemporary: boolean;
  chairCodeHash: string | null;
  chairCodeExpiresAt: number | null;
  secCodeHash: string | null;
  secCodeExpiresAt: number | null;
  agendaLocked: boolean;
  participants: {
    id: string;
    name: string;
    initials: string;
    color: string;
    role: StoredMeetingRole;
    isTemporaryRole?: boolean;
    isRealChairperson?: boolean;
    joinedAt: string;
    lastSeenAt: number;
    handRaised?: boolean;
  }[];
  agenda: {
    id: string;
    title: string;
    notes: string;
    durationMins: number;
    status: 'upcoming' | 'discussing' | 'done';
    addedBy: string;
  }[];
  attendance: {
    id: string;
    name: string;
    status: 'present' | 'late' | 'absent' | 'excused';
    note?: string;
    markedAt: string;
  }[];
  discussions: {
    id: string;
    speaker: string;
    text: string;
    audioDataUrl?: string;
    photoDataUrl?: string;
    kind: 'note' | 'voice' | 'photo' | 'transcript';
    createdAt: string;
  }[];
  proposals: {
    id: string;
    topic: string;
    proposedById: string;
    proposedByName: string;
    details: string;
    keyActions: string;
    responsiblePerson: string;
    targetDate: string;
    attachmentName?: string;
    audioMemoDataUrl?: string;
    votes: Record<string, 'agree' | 'disagree' | 'neutral'>;
    status: 'pending' | 'approved' | 'declined';
    chairComment?: string;
    decidedByName?: string;
    decidedAt?: string;
    appointedSecretaryId?: string;
    appointedSecretaryName?: string;
    createdAt: string;
  }[];
  actions: {
    id: string;
    title: string;
    ownerName: string;
    dueDate: string;
    done: boolean;
    sourceProposalId?: string;
  }[];
  sectionOrder: StoredMeetingSectionKey[];
  activeElection: {
    id: string;
    targetRole: 'chairperson' | 'secretary';
    candidateId: string;
    candidateName: string;
    startedAt: number;
    endsAt: number;
    votes: Record<string, 'yes' | 'no'>;
    status: 'active' | 'passed' | 'expired';
  } | null;
  logs: { id: string; text: string; createdAt: string }[];
  createdAt: string;
}

interface StoredMeetingRoleCodeInvite {
  id: string;
  companyId: string;
  meetingId: string;
  meetingTitle: string;
  meetingCode: string;
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toUsername?: string;
  toName: string;
  role: 'chairperson' | 'secretary';
  code: string;
  expiresAt: number;
  createdAt: string;
  usedAt?: string;
  status: 'active' | 'used' | 'expired';
}

interface DatabaseSchema {
  companies: StoredCompany[];
  members: StoredMember[];
  messages: DirectMessage[];
  workspaces: Record<string, CompanyWorkspaceData>;
  applications?: StoredApplication[];
  collabRooms?: StoredCollabRoom[];
  globalUsernames?: Record<string, StoredGlobalUsername>;
  versusInvites?: StoredVersusInvite[];
  companyPosts?: StoredCompanyPost[];
  meetings?: StoredMeeting[];
  meetingCodeInvites?: StoredMeetingRoleCodeInvite[];
}

interface StoredCollabRoom {
  id: string;
  inviteCode: string;
  companyId: string;
  title: string;
  mode: 'versus' | 'solo' | 'private' | 'public';
  maxParticipants: number;
  canvasType: 'blank' | 'grid' | 'template';
  hostId: string;
  hostName: string;
  participants: {
    id: string;
    name: string;
    initials: string;
    color: string;
    role: 'host' | 'participant';
    micOn: boolean;
    isSpeaking: boolean;
    lastSeenAt: number;
  }[];
  slides: Record<string, unknown>[];
  partnerCanvases: Record<string, Record<string, unknown>[]>;
  proposals: {
    id: string;
    slideIdx: number;
    authorId: string;
    authorName: string;
    field:
      | 'title'
      | 'subtitle'
      | 'body'
      | 'theme'
      | 'add_note'
      | 'add_element'
      | 'edit_element'
      | 'delete_element'
      | 'slide_add';
    targetElementId?: string;
    summary: string;
    newValue: unknown;
    previousValue?: unknown;
    status: 'pending' | 'accepted' | 'rejected';
    createdAt: string;
    decidedAt?: string;
    decidedBy?: string;
  }[];
  chat: {
    id: string;
    authorId: string;
    authorName: string;
    authorColor: string;
    text: string;
    kind: 'message' | 'system';
    createdAt: string;
  }[];
  versions: {
    id: string;
    label: string;
    authorName: string;
    createdAt: string;
    slides: Record<string, unknown>[];
  }[];
  createdAt: string;
  updatedAt: string;
}

function emptyWorkspace(): CompanyWorkspaceData {
  return {
    documents: [],
    learnModules: [],
    quizQuestions: [],
    quizBestScores: {},
    stories: [],
    groups: [],
    tasks: [],
    marketplace: [],
    helpPosts: [],
    announcements: [],
    jobOpenings: [],
    expenses: [],
    habits: [],
    flashcards: [],
    events: [],
    healthLogs: {},
    memberSettings: {},
    memberContacts: {},
  };
}

function readDb(): DatabaseSchema {
  try {
    if (!fs.existsSync(DB_FILE)) {
      return { companies: [], members: [], messages: [], workspaces: {} };
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    return {
      companies: Array.isArray(parsed.companies) ? parsed.companies : [],
      members: Array.isArray(parsed.members) ? parsed.members : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      workspaces: parsed.workspaces && typeof parsed.workspaces === 'object' ? parsed.workspaces : {},
      applications: Array.isArray(parsed.applications) ? parsed.applications : [],
      collabRooms: Array.isArray(parsed.collabRooms) ? parsed.collabRooms : [],
      globalUsernames:
        parsed.globalUsernames && typeof parsed.globalUsernames === 'object'
          ? parsed.globalUsernames
          : {},
      versusInvites: Array.isArray(parsed.versusInvites) ? parsed.versusInvites : [],
      companyPosts: Array.isArray(parsed.companyPosts) ? parsed.companyPosts : [],
      meetings: Array.isArray(parsed.meetings) ? parsed.meetings : [],
    };
  } catch {
    return {
      companies: [],
      members: [],
      messages: [],
      workspaces: {},
      applications: [],
      collabRooms: [],
      globalUsernames: {},
      versusInvites: [],
      companyPosts: [],
      meetings: [],
    };
  }
}

function writeDb(db: DatabaseSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

// Cryptographically random, collision-checked 15-digit Secret Numbers (formatted XXXXX-XXXXX-XXXXX)
const SECRET_CODE_TTL_MS = 3 * 60 * 1000;

function normalizeSecretId(raw?: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

function normalizeFullName(raw?: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function format15DigitCode(digits: string): string {
  const clean = digits.replace(/\D/g, '');
  if (clean.length !== 15) return digits;
  return `${clean.slice(0, 5)}-${clean.slice(5, 10)}-${clean.slice(10, 15)}`;
}

function generate15DigitRaw(): string {
  // First digit 1-9 so leading zeros never get lost when users write/type it
  let out = String(crypto.randomInt(1, 10));
  for (let i = 1; i < 15; i++) {
    out += String(crypto.randomInt(0, 10));
  }
  return out;
}

function generateUniqueSecretId(existingIds: Set<string>): string {
  const normalizedExisting = new Set<string>();
  existingIds.forEach((id) => normalizedExisting.add(normalizeSecretId(id)));
  for (let i = 0; i < 60; i++) {
    const raw = generate15DigitRaw();
    if (!normalizedExisting.has(raw) && !pendingRawCodes.has(raw)) {
      return format15DigitCode(raw);
    }
  }
  return format15DigitCode(generate15DigitRaw());
}

interface PendingSecretCode {
  ticket: string;
  secretId: string;
  rawDigits: string;
  issuedAt: number;
  expiresAt: number;
  ip: string;
}

const pendingIssuedCodes = new Map<string, PendingSecretCode>();
const pendingRawCodes = new Set<string>();

function pruneExpiredIssuedCodes(now = Date.now()): void {
  for (const [ticket, entry] of pendingIssuedCodes.entries()) {
    if (now > entry.expiresAt) {
      pendingIssuedCodes.delete(ticket);
      pendingRawCodes.delete(entry.rawDigits);
    }
  }
}

function issueNewSecretCode(ip: string, existingIds: Set<string>): PendingSecretCode {
  const now = Date.now();
  pruneExpiredIssuedCodes(now);
  const secretId = generateUniqueSecretId(existingIds);
  const rawDigits = normalizeSecretId(secretId);
  const ticket = crypto.randomBytes(24).toString('base64url');
  const entry: PendingSecretCode = {
    ticket,
    secretId,
    rawDigits,
    issuedAt: now,
    expiresAt: now + SECRET_CODE_TTL_MS,
    ip,
  };
  pendingIssuedCodes.set(ticket, entry);
  pendingRawCodes.add(rawDigits);
  return entry;
}

function consumeIssuedCodeTicket(
  ticket: string
): { ok: true; secretId: string } | { ok: false; error: string } {
  const cleanTicket = String(ticket || '').trim();
  const now = Date.now();
  const entry = pendingIssuedCodes.get(cleanTicket);
  if (!cleanTicket || !entry) {
    pruneExpiredIssuedCodes(now);
    return {
      ok: false,
      error: 'Your 15-digit secret code expired after 3 minutes. Please request a new code.',
    };
  }
  pendingIssuedCodes.delete(cleanTicket);
  pendingRawCodes.delete(entry.rawDigits);
  if (now > entry.expiresAt) {
    return {
      ok: false,
      error: 'Your 15-digit secret code expired after 3 minutes. Please request a new code.',
    };
  }
  return { ok: true, secretId: entry.secretId };
}

// Per-IP limiter for code issuance (prevent spamming the in-memory map)
const codeIssueHistory = new Map<string, number[]>();
function canIssueSecretCode(ip: string): boolean {
  const now = Date.now();
  const recent = (codeIssueHistory.get(ip) || []).filter((t) => now - t < 60_000);
  if (recent.length >= 25) {
    codeIssueHistory.set(ip, recent);
    return false;
  }
  recent.push(now);
  codeIssueHistory.set(ip, recent);
  return true;
}

function generateCompanyCode(existingCodes: Set<string>): string {
  const year = new Date().getFullYear();
  for (let i = 0; i < 30; i++) {
    const digits = crypto.randomInt(1000, 10000);
    const candidate = `SCB-${year}-${digits}`;
    if (!existingCodes.has(candidate)) return candidate;
  }
  return `SCB-${year}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function generateApplicationRef(): string {
  const year = new Date().getFullYear();
  return `APP-${year}-${crypto.randomInt(1000, 10000)}`;
}

// Brute-force lockout limiter for Secret ID sign-in (5 failed attempts / 15 minutes)
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_FAILURES = 5;
const authFailureMap = new Map<string, { count: number; firstAt: number }>();

function getAuthFailureState(key: string): { locked: boolean; retryMinutes: number } {
  const entry = authFailureMap.get(key);
  if (!entry) return { locked: false, retryMinutes: 0 };
  if (Date.now() - entry.firstAt > AUTH_WINDOW_MS) {
    authFailureMap.delete(key);
    return { locked: false, retryMinutes: 0 };
  }
  if (entry.count >= AUTH_MAX_FAILURES) {
    const retryMs = AUTH_WINDOW_MS - (Date.now() - entry.firstAt);
    return { locked: true, retryMinutes: Math.max(1, Math.ceil(retryMs / 60000)) };
  }
  return { locked: false, retryMinutes: 0 };
}

function recordAuthFailure(key: string): void {
  const now = Date.now();
  const entry = authFailureMap.get(key);
  if (!entry || now - entry.firstAt > AUTH_WINDOW_MS) {
    authFailureMap.set(key, { count: 1, firstAt: now });
  } else {
    entry.count += 1;
  }
}

function clearAuthFailures(key: string): void {
  authFailureMap.delete(key);
}

function sanitizeLogoDataUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return undefined;
  if (trimmed.length > 480_000) return undefined; // ~350 KB decoded limit
  return trimmed;
}

function normalizePhone(raw?: string): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 9) return digits.slice(-9);
  return digits;
}

const FIREBASE_PROJECT_ID = (() => {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (cfg.projectId) return cfg.projectId;
    }
  } catch {
    // Fallback below
  }
  return process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || '';
})();

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase public keys.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedGoogleCerts = {
    certs,
    expiresAt: Date.now() + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

interface SessionPayload {
  memberId: string;
  companyId: string;
  exp: number;
  firebaseName?: string;
}

function signToken(payload: SessionPayload): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.memberId || !parsed.companyId || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function verifyFirebaseIdToken(idToken: string): Promise<SessionPayload | null> {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      name?: string;
      email?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (!payload.sub || !payload.exp || payload.exp * 1000 <= Date.now()) return null;

    const certs = await getGoogleCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const ok = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8'),
      cert,
      Buffer.from(parts[2], 'base64url')
    );
    if (!ok) return null;
    return {
      memberId: payload.sub,
      companyId: 'firebase',
      exp: payload.exp * 1000,
      firebaseName: payload.name || payload.email || 'Member',
    };
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  auth?: SessionPayload;
}

function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || xfProto === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const attrs = isHttpsRequest(req)
    ? `Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
    : `Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax`;
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${attrs}`);
}

function clearSessionCookie(req: Request, res: Response): void {
  const attrs = isHttpsRequest(req)
    ? `Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
    : `Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${attrs}`);
}

function hasValidCsrfProof(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if (req.headers['x-requested-with']) return true;
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    const host = String(req.headers.host || '').trim().toLowerCase();
    return Boolean(originHost && (originHost === forwardedHost || originHost === host));
  } catch {
    return false;
  }
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    const localPayload = verifyToken(token);
    if (localPayload) {
      req.auth = localPayload;
      next();
      return;
    }
    const fbPayload = await verifyFirebaseIdToken(token);
    if (fbPayload) {
      req.auth = fbPayload;
      next();
      return;
    }
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const cookiePayload = verifyToken(cookieToken);
    if (cookiePayload) {
      if (!hasValidCsrfProof(req)) {
        res.status(403).json({ error: 'Cross-site request blocked.' });
        return;
      }
      req.auth = cookiePayload;
      next();
      return;
    }
  }
  if (!header.startsWith('Bearer ') && !cookieToken) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
}

const MEMBER_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4'];

function publicMember(m: StoredMember) {
  const initials =
    m.fullName
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 2) || 'MB';

  return {
    id: m.id,
    companyId: m.companyId,
    fullName: m.fullName,
    loginId: m.loginId,
    username: m.username || '',
    phone: m.phone || '',
    bio: m.bio || '',
    role: m.role,
    position: m.position || (m.role === 'Founder' ? 'Founder & CEO' : m.role),
    initials,
    color: m.color,
    createdAt: m.createdAt,
  };
}

function normalizeUsername(raw?: string): string {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
}

function isValidUsernameFormat(clean: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{2,23}$/.test(clean);
}

function isUsernameTaken(db: DatabaseSchema, cleanUsername: string, excludeUserId?: string): boolean {
  const key = normalizeUsername(cleanUsername);
  if (!key) return false;
  const globalEntry = db.globalUsernames?.[key];
  if (globalEntry && globalEntry.userId !== excludeUserId) return true;
  return db.members.some(
    (m) => m.id !== excludeUserId && normalizeUsername(m.username || '') === key
  );
}

function reserveGlobalUsername(
  db: DatabaseSchema,
  user: { id: string; username: string; displayName: string; initials: string; color: string }
): void {
  if (!db.globalUsernames || typeof db.globalUsernames !== 'object') {
    db.globalUsernames = {};
  }
  const key = normalizeUsername(user.username);
  // Release any previous username owned by this userId
  for (const existingKey of Object.keys(db.globalUsernames)) {
    if (db.globalUsernames[existingKey]?.userId === user.id && existingKey !== key) {
      delete db.globalUsernames[existingKey];
    }
  }
  db.globalUsernames[key] = {
    userId: user.id,
    username: key,
    displayName: user.displayName,
    initials: user.initials,
    color: user.color,
    updatedAt: new Date().toISOString(),
  };
}

function isCompanyFounder(company: StoredCompany, member: StoredMember): boolean {
  return company.createdByMemberId === member.id || member.role === 'Founder';
}

interface SageContextDetails {
  companyName?: string;
  industry?: string;
  memberName?: string;
  memberRole?: string;
  memberPosition?: string;
  memberPhone?: string;
  memberBio?: string;
  memberPresence?: string;
  isGuest?: boolean;
  memberCount?: number;
  groups?: string[];
  membersDirectory?: {
    fullName: string;
    role: string;
    position: string;
    presence?: string;
    phone?: string;
  }[];
  taskPerformance?: {
    name: string;
    completedCount: number;
    openCount: number;
    highPriorityOpen: number;
  }[];
  financeSummary?: {
    totalIncome: number;
    totalExpense: number;
    netBalance: number;
    topCategories: string[];
    entryCount: number;
  };
  callAttendance?: {
    note: string;
    totalRecorded: number;
    recentCalls: {
      mode: string;
      status: string;
      participants: string[];
      when: string;
    }[];
  };
  openTasks?: { title: string; due: string; priority: string; assigneeName: string }[];
  upcomingEvents?: { title: string; date: string; startTime?: string; location?: string }[];
  recentAnnouncements?: { title: string; message: string; author: string }[];
  documentsCount?: number;
}

function buildSageSystemPrompt(
  company?: StoredCompany,
  member?: StoredMember,
  details?: SageContextDetails
): string {
  const orgName = details?.companyName || company?.name || 'this private workspace';
  const orgIndustry = details?.industry || company?.industry;
  const lines: string[] = [
    'Your name is Sage AI. You were made by Katende Abdallah.',
    'IMPORTANT RULE: Only mention Katende Abdallah if the user explicitly asks who made you, created you, or built you. Never bring up your creator name unprompted.',
    'DUAL KNOWLEDGE MODE: (1) You know everything an advanced general-purpose AI knows about the outside world (science, business, history, coding, math, writing, leadership, news concepts). (2) You ALSO have live private visibility into THIS company workspace ONLY.',
    `STRICT COMPANY PRIVACY WALL: You may ONLY use internal records belonging to "${orgName}". You do NOT have access to, and MUST NEVER reveal, guess, or fabricate information about any other company or organization. If a user asks about another company's private members, calls, tasks, finances, or files, refuse politely and clearly explain that each company's workspace data is strictly private.`,
    'ZERO FALSE INFORMATION: Only report member names, roles (e.g. secretary, manager, founder), task counts, call attendance/absences, and finances that appear in the verified company snapshot below. If no call attendance record exists yet, state that honestly instead of guessing who was absent.',
    'Respond immediately with fast, crisp, practical answers. Keep replies focused and concise unless the user explicitly asks for deep detail.',
  ];

  lines.push(
    `Current Private Company: "${orgName}"${orgIndustry ? ` (Industry: ${orgIndustry})` : ''}${
      typeof details?.memberCount === 'number' ? `, ${details.memberCount} member(s)` : ''
    }${details?.isGuest ? ' [Guest Workspace]' : ''}.`
  );

  const personName = details?.memberName || member?.fullName;
  if (personName) {
    const profileParts = [
      `Name: ${personName}`,
      details?.memberRole ? `Role: ${details.memberRole}` : member?.role ? `Role: ${member.role}` : '',
      details?.memberPosition || member?.position ? `Position: ${details?.memberPosition || member?.position}` : '',
      details?.memberPresence ? `Status: ${details.memberPresence}` : '',
      details?.memberPhone || member?.phone ? `Phone: ${details?.memberPhone || member?.phone}` : '',
      details?.memberBio || member?.bio ? `Bio: ${details?.memberBio || member?.bio}` : '',
    ].filter(Boolean);
    lines.push(`Personal Profile of the User -> ${profileParts.join(' | ')}.`);
  }

  if (details?.membersDirectory && details.membersDirectory.length > 0) {
    const dirLines = details.membersDirectory
      .slice(0, 60)
      .map(
        (m) =>
          `${m.fullName} (Role: ${m.role}, Position: ${m.position}${m.presence ? `, Status: ${m.presence}` : ''})`
      );
    lines.push(`Company Members & Roles Directory (USE FOR secretary/role/team questions): ${dirLines.join('; ')}.`);
  }
  if (details?.taskPerformance && details.taskPerformance.length > 0) {
    const perfLines = details.taskPerformance
      .slice(0, 30)
      .map(
        (p) =>
          `${p.name}: ${p.completedCount} completed, ${p.openCount} open (${p.highPriorityOpen} high-priority)`
      );
    lines.push(
      `Real Task Performance Leaderboard (USE FOR hardworking/productivity questions): ${perfLines.join('; ')}.`
    );
  }
  if (details?.callAttendance) {
    const ca = details.callAttendance;
    if (ca.recentCalls && ca.recentCalls.length > 0) {
      const callLines = ca.recentCalls
        .slice(0, 15)
        .map(
          (c) =>
            `${c.mode} call (${c.status}) on ${c.when} with [${c.participants.join(', ')}]`
        );
      lines.push(`Voice/Video Call Attendance Logs (${ca.totalRecorded} recorded): ${callLines.join('; ')}. Note: ${ca.note}`);
    } else {
      lines.push(`Voice/Video Call Attendance Logs: ${ca.note || 'No call attendance records logged yet in this company.'}`);
    }
  }
  if (details?.financeSummary) {
    const fs = details.financeSummary;
    lines.push(
      `Company Finance Summary (${fs.entryCount} entries): Total Income ${fs.totalIncome}, Total Expense ${fs.totalExpense}, Net Balance ${fs.netBalance}${
        fs.topCategories.length ? `, Top Categories: ${fs.topCategories.join(', ')}` : ''
      }.`
    );
  }
  if (details?.groups && details.groups.length > 0) {
    lines.push(`Teams/Groups: ${details.groups.slice(0, 15).join(', ')}.`);
  }
  if (typeof details?.documentsCount === 'number') {
    lines.push(`Collections Documents count: ${details.documentsCount}.`);
  }
  if (details?.openTasks && details.openTasks.length > 0) {
    const taskLines = details.openTasks
      .slice(0, 12)
      .map((t) => `"${t.title}" (${t.priority}, due ${t.due || 'unset'}, assigned to ${t.assigneeName})`);
    lines.push(`Open Tasks: ${taskLines.join('; ')}.`);
  }
  if (details?.upcomingEvents && details.upcomingEvents.length > 0) {
    const evtLines = details.upcomingEvents
      .slice(0, 8)
      .map((e) => `"${e.title}" on ${e.date}${e.startTime ? ` at ${e.startTime}` : ''}${e.location ? ` (${e.location})` : ''}`);
    lines.push(`Upcoming Calendar Events: ${evtLines.join('; ')}.`);
  }
  if (details?.recentAnnouncements && details.recentAnnouncements.length > 0) {
    const annLines = details.recentAnnouncements
      .slice(0, 5)
      .map((a) => `"${a.title}": ${a.message.slice(0, 120)} (by ${a.author})`);
    lines.push(`Recent Announcements: ${annLines.join('; ')}.`);
  }

  return lines.join('\n');
}

async function startServer() {
  const app = express();
  app.use((_req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'microphone=*, camera=*, geolocation=*, autoplay=*, speaker-selection=*, display-capture=*'
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // ---------- SUPABASE POSTGRESQL BACKEND (OPTIONAL — STRICTLY COMPANY-ISOLATED) ----------
  app.get('/api/supabase/health', (_req, res) => {
    res.json({ configured: Boolean(getServerSupabase()), provider: 'supabase' });
  });

  const VALID_ORG_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

  app.get('/api/supabase/orgs/:orgId/summary', requireAuth, async (req: AuthedRequest, res) => {
    const supabase = getServerSupabase();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase is not configured on the server yet.' });
      return;
    }
    const orgId = String(req.params.orgId || '').trim();
    const uid = req.auth?.memberId || '';
    if (!VALID_ORG_ID_RE.test(orgId) || !uid) {
      res.status(400).json({ error: 'Invalid organization ID.' });
      return;
    }
    try {
      // Strictly verify the caller belongs to this exact company before returning any data
      const { data: membership, error: memErr } = await supabase
        .from('org_members')
        .select('role, position')
        .eq('org_id', orgId)
        .eq('user_uid', uid)
        .maybeSingle();

      if (memErr || !membership) {
        res.status(403).json({ error: 'Access denied: you are not a member of this company.' });
        return;
      }

      const [membersRes, tasksRes, financeRes, callsRes] = await Promise.all([
        supabase
          .from('org_members')
          .select('user_uid, role, position, department, profiles(full_name, initials, color, presence)')
          .eq('org_id', orgId)
          .limit(100),
        supabase
          .from('org_tasks')
          .select('id, title, priority, done, due, assignee_name, assignee_uid')
          .eq('org_id', orgId)
          .order('updated_at', { ascending: false })
          .limit(200),
        supabase
          .from('org_finance_entries')
          .select('amount, kind, category, entry_date')
          .eq('org_id', orgId)
          .limit(500),
        supabase
          .from('call_sessions')
          .select('id, mode, status, caller_name, callee_name, started_at, was_answered')
          .eq('org_id', orgId)
          .order('started_at', { ascending: false })
          .limit(30),
      ]);

      let totalIncome = 0;
      let totalExpense = 0;
      for (const row of financeRes.data || []) {
        const amt = Number(row.amount) || 0;
        if (row.kind === 'income') totalIncome += amt;
        else totalExpense += amt;
      }

      res.json({
        orgId,
        members: membersRes.data || [],
        tasks: tasksRes.data || [],
        financeSummary: {
          totalIncome,
          totalExpense,
          netBalance: totalIncome - totalExpense,
          entryCount: (financeRes.data || []).length,
        },
        recentCalls: callsRes.data || [],
      });
    } catch {
      res.status(500).json({ error: 'Could not load company summary from Supabase.' });
    }
  });

  app.post('/api/supabase/orgs/:orgId/tasks', requireAuth, async (req: AuthedRequest, res) => {
    const supabase = getServerSupabase();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase is not configured on the server yet.' });
      return;
    }
    const orgId = String(req.params.orgId || '').trim();
    const uid = req.auth?.memberId || '';
    const body = (req.body || {}) as {
      id?: string;
      title?: string;
      description?: string;
      priority?: string;
      done?: boolean;
      due?: string;
      assigneeName?: string;
    };
    const title = String(body.title || '').trim().slice(0, 180);
    if (!VALID_ORG_ID_RE.test(orgId) || !uid || !title) {
      res.status(400).json({ error: 'Organization ID and task title are required.' });
      return;
    }
    try {
      const { data: membership } = await supabase
        .from('org_members')
        .select('role')
        .eq('org_id', orgId)
        .eq('user_uid', uid)
        .maybeSingle();
      if (!membership) {
        res.status(403).json({ error: 'Access denied: you are not a member of this company.' });
        return;
      }

      const priority =
        body.priority === 'high' || body.priority === 'low' ? body.priority : 'medium';

      const payload = {
        ...(body.id ? { id: String(body.id).slice(0, 80) } : {}),
        org_id: orgId,
        title,
        description: String(body.description || '').slice(0, 2000),
        priority,
        done: Boolean(body.done),
        due: String(body.due || '').slice(0, 60),
        assignee_name: String(body.assigneeName || 'Unassigned').slice(0, 120),
        created_by: uid,
      };

      const { data, error } = await supabase
        .from('org_tasks')
        .upsert(payload)
        .select('id, title, priority, done, due, assignee_name')
        .single();

      if (error) {
        res.status(500).json({ error: 'Could not save task in Supabase.' });
        return;
      }
      res.json({ task: data });
    } catch {
      res.status(500).json({ error: 'Could not save task in Supabase.' });
    }
  });

  // ---------- REAL-TIME HYBRID CALL RELAY (FALLBACK FOR SYMMETRIC 4G/CGNAT) ----------
  interface RelayRoom {
    callId: string;
    participants: Set<string>;
    streams: Map<string, Response>;
    lastActivity: number;
    createdAt: number;
  }
  const relayRooms = new Map<string, RelayRoom>();
  const VALID_CALL_ID_RE = /^[a-zA-Z0-9_-]{6,80}$/;
  const MAX_RELAY_ROOMS = 120;
  const RELAY_IDLE_TTL_MS = 20 * 60 * 1000;

  const pruneRelayRooms = () => {
    const now = Date.now();
    for (const [id, room] of relayRooms.entries()) {
      if (now - room.lastActivity > RELAY_IDLE_TTL_MS || (room.streams.size === 0 && now - room.lastActivity > 90_000)) {
        for (const streamRes of room.streams.values()) {
          try {
            streamRes.end();
          } catch {
            // Ignore
          }
        }
        relayRooms.delete(id);
      }
    }
    if (relayRooms.size > MAX_RELAY_ROOMS) {
      const oldest = [...relayRooms.values()].sort((a, b) => a.lastActivity - b.lastActivity);
      while (relayRooms.size > MAX_RELAY_ROOMS && oldest.length > 0) {
        const drop = oldest.shift();
        if (drop) relayRooms.delete(drop.callId);
      }
    }
  };
  const relayPruneTimer = setInterval(pruneRelayRooms, 60_000);
  if (typeof relayPruneTimer.unref === 'function') relayPruneTimer.unref();

  const writeSse = (res: Response, payload: Record<string, unknown>) => {
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // Connection already closing
    }
  };

  app.get('/api/call-relay/:callId/stream', requireAuth, (req: AuthedRequest, res: Response) => {
    const callId = String(req.params.callId || '').trim();
    const uid = req.auth?.memberId || '';
    const peerUid = typeof req.query.peerUid === 'string' ? req.query.peerUid.trim().slice(0, 128) : '';

    if (!uid || !VALID_CALL_ID_RE.test(callId)) {
      res.status(400).json({ error: 'Invalid call ID.' });
      return;
    }

    let room = relayRooms.get(callId);
    if (!room) {
      pruneRelayRooms();
      room = {
        callId,
        participants: new Set<string>([uid]),
        streams: new Map<string, Response>(),
        lastActivity: Date.now(),
        createdAt: Date.now(),
      };
      if (peerUid && peerUid !== uid) {
        room.participants.add(peerUid);
      }
      relayRooms.set(callId, room);
    } else if (!room.participants.has(uid)) {
      if (room.participants.size >= 2) {
        res.status(403).json({ error: 'Not authorized for this call.' });
        return;
      }
      room.participants.add(uid);
    } else if (peerUid && peerUid !== uid && room.participants.size < 2) {
      room.participants.add(peerUid);
    }

    const prevStream = room.streams.get(uid);
    if (prevStream && prevStream !== res) {
      try {
        prevStream.end();
      } catch {
        // Ignore stale stream close
      }
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    room.streams.set(uid, res);
    room.lastActivity = Date.now();

    const otherOnline = [...room.streams.keys()].some((id) => id !== uid);
    writeSse(res, { type: 'connected', callId, peerOnline: otherOnline });

    for (const [otherUid, otherRes] of room.streams.entries()) {
      if (otherUid !== uid) {
        writeSse(otherRes, { type: 'peer_joined', from: uid });
      }
    }

    const pingId = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(pingId);
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(pingId);
      const currentRoom = relayRooms.get(callId);
      if (!currentRoom) return;
      if (currentRoom.streams.get(uid) === res) {
        currentRoom.streams.delete(uid);
        currentRoom.lastActivity = Date.now();
        for (const [otherUid, otherRes] of currentRoom.streams.entries()) {
          if (otherUid !== uid) {
            writeSse(otherRes, { type: 'peer_left', from: uid });
          }
        }
      }
    });
  });

  app.post('/api/call-relay/:callId/media', requireAuth, (req: AuthedRequest, res: Response) => {
    const callId = String(req.params.callId || '').trim();
    const uid = req.auth?.memberId || '';
    if (!uid || !VALID_CALL_ID_RE.test(callId)) {
      res.status(400).json({ error: 'Invalid call ID.' });
      return;
    }
    const room = relayRooms.get(callId);
    if (!room) {
      res.status(200).json({ ok: true, peerOnline: false, delivered: false });
      return;
    }
    if (!room.participants.has(uid)) {
      if (room.participants.size >= 2) {
        res.status(403).json({ error: 'Not authorized for this call.' });
        return;
      }
      room.participants.add(uid);
    }

    const body = (req.body || {}) as {
      kind?: string;
      data?: string;
      sampleRate?: number;
      mime?: string;
      peerUid?: string;
    };
    const kind = body.kind;
    if (kind !== 'audio' && kind !== 'video' && kind !== 'ping' && kind !== 'bye') {
      res.status(400).json({ error: 'Invalid media kind.' });
      return;
    }
    const rawData = typeof body.data === 'string' ? body.data : '';
    const maxLen = kind === 'video' ? 240_000 : 120_000;
    if (rawData.length > maxLen) {
      res.status(413).json({ error: 'Frame too large.' });
      return;
    }

    room.lastActivity = Date.now();
    let delivered = false;
    let peerOnline = false;
    const sampleRate =
      typeof body.sampleRate === 'number' && Number.isFinite(body.sampleRate)
        ? Math.min(48_000, Math.max(8_000, Math.round(body.sampleRate)))
        : 16_000;
    const mime = typeof body.mime === 'string' ? body.mime.slice(0, 40) : undefined;

    for (const [otherUid, otherRes] of room.streams.entries()) {
      if (otherUid === uid) continue;
      peerOnline = true;
      writeSse(otherRes, {
        type: kind === 'bye' ? 'bye' : 'media',
        from: uid,
        kind,
        data: rawData,
        sampleRate,
        mime,
        ts: Date.now(),
      });
      delivered = true;
    }

    res.json({ ok: true, peerOnline, delivered });
  });

  app.post('/api/call-relay/:callId/leave', requireAuth, (req: AuthedRequest, res: Response) => {
    const callId = String(req.params.callId || '').trim();
    const uid = req.auth?.memberId || '';
    const room = relayRooms.get(callId);
    if (room && room.participants.has(uid)) {
      const ownStream = room.streams.get(uid);
      if (ownStream) {
        room.streams.delete(uid);
        try {
          ownStream.end();
        } catch {
          // Ignore
        }
      }
      for (const [otherUid, otherRes] of room.streams.entries()) {
        if (otherUid !== uid) {
          writeSse(otherRes, { type: 'peer_left', from: uid });
        }
      }
      room.lastActivity = Date.now();
      if (room.streams.size === 0) {
        relayRooms.delete(callId);
      }
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/guest', (req, res) => {
    const { guestName } = (req.body || {}) as { guestName?: string };
    const cleanName = (guestName || 'Guest User').trim().slice(0, 60) || 'Guest User';
    const token = signToken({
      memberId: `guest-${crypto.randomUUID().slice(0, 8)}`,
      companyId: 'guest_local_workspace',
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
      firebaseName: cleanName,
    });
    res.json({ token });
  });

  app.get('/api/companies', (_req, res) => {
    const db = readDb();
    const list = db.companies.map((c) => ({
      id: c.id,
      name: c.name,
      industry: c.industry,
      createdAt: c.createdAt,
      createdByMemberId: c.createdByMemberId,
      memberCount: db.members.filter((m) => m.companyId === c.id).length,
    }));
    res.json({ companies: list });
  });

  app.post('/api/auth/register-company', (req, res) => {
    const { companyName, industry, fullName, loginId, phone, password } = req.body as {
      companyName?: string;
      industry?: string;
      fullName?: string;
      loginId?: string;
      phone?: string;
      password?: string;
    };

    const cleanCompany = (companyName || '').trim();
    const cleanName = (fullName || '').trim();
    const cleanLogin = (loginId || '').trim().toLowerCase();
    const cleanPhone = (phone || '').trim();
    const cleanPassword = password || '';

    if (cleanCompany.length < 2) {
      res.status(400).json({ error: 'Please enter a valid company name (at least 2 characters).' });
      return;
    }
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (cleanLogin.length < 3) {
      res.status(400).json({ error: 'Please enter a Member ID or Email (at least 3 characters).' });
      return;
    }
    if (cleanPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const db = readDb();
    if (db.companies.some((c) => c.name.toLowerCase() === cleanCompany.toLowerCase())) {
      res.status(409).json({ error: 'A company with that name is already registered. Use Join Company to join it.' });
      return;
    }

    const companyId = `comp-${crypto.randomUUID().slice(0, 8)}`;
    const memberId = `mem-${crypto.randomUUID().slice(0, 8)}`;

    const company: StoredCompany = {
      id: companyId,
      name: cleanCompany,
      industry: (industry || '').trim() || 'General Business',
      createdAt: new Date().toISOString(),
      createdByMemberId: memberId,
    };

    const member: StoredMember = {
      id: memberId,
      companyId,
      fullName: cleanName,
      loginId: cleanLogin,
      phone: cleanPhone,
      bio: '',
      role: 'Founder',
      position: 'Founder & CEO',
      passwordHash: hashPassword(cleanPassword),
      color: MEMBER_COLORS[0],
      createdAt: new Date().toISOString(),
    };

    db.companies.push(company);
    db.members.push(member);
    db.workspaces[companyId] = emptyWorkspace();
    writeDb(db);

    const token = signToken({
      memberId,
      companyId,
      exp: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      company,
      member: publicMember(member),
    });
  });

  app.post('/api/auth/join-company', (req, res) => {
    const { companyId, fullName, loginId, phone, password, role } = req.body as {
      companyId?: string;
      fullName?: string;
      loginId?: string;
      phone?: string;
      password?: string;
      role?: string;
    };

    const cleanName = (fullName || '').trim();
    const cleanLogin = (loginId || '').trim().toLowerCase();
    const cleanPhone = (phone || '').trim();
    const cleanPassword = password || '';

    if (!companyId) {
      res.status(400).json({ error: 'Please press a company name to select the company you want to join.' });
      return;
    }
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (cleanLogin.length < 3) {
      res.status(400).json({ error: 'Please enter a Member ID or Email (at least 3 characters).' });
      return;
    }
    if (cleanPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const db = readDb();
    const company = db.companies.find((c) => c.id === companyId);
    if (!company) {
      res.status(404).json({ error: 'Selected company was not found.' });
      return;
    }

    if (
      db.members.some(
        (m) => m.companyId === company.id && m.loginId.toLowerCase() === cleanLogin
      )
    ) {
      res.status(409).json({ error: 'That Member ID / Email is already registered in this company. Use Sign In.' });
      return;
    }

    const allowedRoles = new Set(['Executive', 'Manager', 'Member']);
    const chosenRole = allowedRoles.has(role || '') ? (role as 'Executive' | 'Manager' | 'Member') : 'Member';

    const memberId = `mem-${crypto.randomUUID().slice(0, 8)}`;
    const memberCount = db.members.filter((m) => m.companyId === company.id).length;
    const member: StoredMember = {
      id: memberId,
      companyId: company.id,
      fullName: cleanName,
      loginId: cleanLogin,
      phone: cleanPhone,
      bio: '',
      role: chosenRole,
      position: chosenRole,
      passwordHash: hashPassword(cleanPassword),
      color: MEMBER_COLORS[memberCount % MEMBER_COLORS.length],
      createdAt: new Date().toISOString(),
    };

    db.members.push(member);
    writeDb(db);

    const token = signToken({
      memberId,
      companyId: company.id,
      exp: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      company,
      member: publicMember(member),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { companyId, loginId, password } = req.body as {
      companyId?: string;
      loginId?: string;
      password?: string;
    };

    const cleanLogin = (loginId || '').trim().toLowerCase();
    const cleanPassword = password || '';

    if (!cleanLogin || !cleanPassword) {
      res.status(400).json({ error: 'Member ID / Email and password are required.' });
      return;
    }

    const db = readDb();
    const candidates = db.members.filter(
      (m) =>
        m.loginId.toLowerCase() === cleanLogin &&
        (!companyId || m.companyId === companyId)
    );

    if (candidates.length === 0) {
      res.status(401).json({ error: 'Invalid Member ID / Email or password.' });
      return;
    }

    if (candidates.length > 1 && !companyId) {
      res.status(400).json({ error: 'Multiple companies match this login ID. Please press your company name first.' });
      return;
    }

    const member = candidates[0];
    if (!verifyPassword(cleanPassword, member.passwordHash)) {
      res.status(401).json({ error: 'Invalid Member ID / Email or password.' });
      return;
    }

    const company = db.companies.find((c) => c.id === member.companyId);
    if (!company) {
      res.status(404).json({ error: 'Company record not found.' });
      return;
    }

    const token = signToken({
      memberId: member.id,
      companyId: company.id,
      exp: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);

    res.json({
      token,
      company,
      member: publicMember(member),
    });
  });

  app.get('/api/auth/secret-companies', (_req, res) => {
    const db = readDb();
    const list = db.companies.map((c) => ({
      id: c.id,
      companyCode: c.companyCode || '',
      name: c.name,
      industry: c.industry,
      location: c.location || '',
      description: c.description || '',
      logoDataUrl: c.logoDataUrl || undefined,
      createdAt: c.createdAt,
      memberCount: db.members.filter((m) => m.companyId === c.id).length,
    }));
    res.json({ companies: list });
  });

  // Issue a cryptographically random 15-digit secret code that expires in 3 minutes
  app.post('/api/auth/issue-secret-code', (req, res) => {
    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    if (!canIssueSecretCode(clientIp)) {
      res.status(429).json({ error: 'Too many code requests. Please wait a moment and try again.' });
      return;
    }
    const db = readDb();
    const existingIds = new Set(db.members.map((m) => m.secretId || m.loginId));
    const issued = issueNewSecretCode(clientIp, existingIds);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ticket: issued.ticket,
      secretId: issued.secretId,
      expiresInMs: SECRET_CODE_TTL_MS,
      expiresAt: issued.expiresAt,
      serverNow: issued.issuedAt,
    });
  });

  app.post('/api/auth/secret-register-company', (req, res) => {
    const body = (req.body || {}) as {
      companyName?: string;
      companyType?: string;
      location?: string;
      description?: string;
      contactPhone?: string;
      website?: string;
      email?: string;
      logoDataUrl?: string;
      fullName?: string;
      username?: string;
      position?: string;
      password?: string;
      issuedTicket?: string;
    };

    const cleanCompany = String(body.companyName || '').trim().slice(0, 120);
    const cleanType = String(body.companyType || '').trim().slice(0, 80) || 'General Business';
    const cleanLocation = String(body.location || '').trim().slice(0, 120);
    const cleanDescription = String(body.description || '').trim().slice(0, 500);
    const cleanPhone = String(body.contactPhone || '').trim().slice(0, 40);
    const cleanWebsite = String(body.website || '').trim().slice(0, 160);
    const cleanEmail = String(body.email || '').trim().toLowerCase().slice(0, 140);
    const cleanName = String(body.fullName || '').trim().slice(0, 100);
    const cleanUsername = normalizeUsername(body.username);
    const cleanPosition = String(body.position || '').trim().slice(0, 80) || 'Founder & CEO';
    const cleanPassword = String(body.password || '');
    const safeLogo = sanitizeLogoDataUrl(body.logoDataUrl);

    if (cleanWebsite && !/^https?:\/\//i.test(cleanWebsite) && !/^[a-z0-9.-]+\.[a-z]{2,}/i.test(cleanWebsite)) {
      res.status(400).json({ error: 'Please enter a valid website URL or leave it blank.' });
      return;
    }
    if (cleanCompany.length < 2) {
      res.status(400).json({ error: 'Please enter a valid company name (at least 2 characters).' });
      return;
    }
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (body.username !== undefined && body.username.trim() !== '' && !isValidUsernameFormat(cleanUsername)) {
      res.status(400).json({ error: 'Username must be 3–24 characters using letters, numbers, dot, dash, or underscore.' });
      return;
    }
    if (cleanPassword.length < 6) {
      res.status(400).json({ error: 'Secret password must be at least 6 characters.' });
      return;
    }

    const db = readDb();
    if (cleanUsername && isUsernameTaken(db, cleanUsername)) {
      res.status(409).json({ error: 'Username already used. Please choose another unique username.' });
      return;
    }
    if (db.companies.some((c) => c.name.toLowerCase() === cleanCompany.toLowerCase())) {
      res.status(409).json({
        error: 'A company with that name already exists. Use Apply / Join to request access.',
      });
      return;
    }

    const consumed = consumeIssuedCodeTicket(body.issuedTicket || '');
    if (!consumed.ok) {
      res.status(410).json({ error: consumed.error, codeExpired: true });
      return;
    }

    const existingCodes = new Set(db.companies.map((c) => (c.companyCode || '').toUpperCase()));
    const secretId = consumed.secretId;
    const companyCode = generateCompanyCode(existingCodes);
    const companyId = `comp-${crypto.randomUUID().slice(0, 8)}`;
    const memberId = `mem-${crypto.randomUUID().slice(0, 8)}`;

    const company: StoredCompany = {
      id: companyId,
      companyCode,
      name: cleanCompany,
      industry: cleanType,
      location: cleanLocation,
      description: cleanDescription,
      website: cleanWebsite || undefined,
      contactPhone: cleanPhone || undefined,
      email: cleanEmail || undefined,
      logoDataUrl: safeLogo,
      createdAt: new Date().toISOString(),
      createdByMemberId: memberId,
    };

    const member: StoredMember = {
      id: memberId,
      companyId,
      fullName: cleanName,
      loginId: secretId,
      username: cleanUsername || undefined,
      secretId,
      email: cleanEmail || undefined,
      phone: cleanPhone || undefined,
      bio: '',
      role: 'Founder',
      position: cleanPosition,
      passwordHash: hashPassword(cleanPassword),
      color: MEMBER_COLORS[0],
      createdAt: new Date().toISOString(),
    };

    if (cleanUsername) {
      reserveGlobalUsername(db, {
        id: memberId,
        username: cleanUsername,
        displayName: cleanName,
        initials: cleanName.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 2) || 'MB',
        color: MEMBER_COLORS[0],
      });
    }
    db.companies.push(company);
    db.members.push(member);
    db.workspaces[companyId] = emptyWorkspace();
    writeDb(db);

    const token = signToken({
      memberId,
      companyId,
      exp: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      secretId,
      companyCode,
      company,
      member: publicMember(member),
    });
  });

  app.post('/api/auth/secret-login', (req, res) => {
    const body = (req.body || {}) as {
      fullName?: string;
      secretId?: string;
      password?: string;
    };
    const cleanName = normalizeFullName(body.fullName);
    const cleanId = normalizeSecretId(body.secretId);
    const cleanPassword = String(body.password || '');

    if (!cleanId || !cleanPassword) {
      res.status(400).json({ error: 'Enter your 15-digit secret number and password.' });
      return;
    }

    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    const idKey = `id:${cleanId}`;
    const ipKey = `ip:${clientIp}`;

    const idLimit = getAuthFailureState(idKey);
    const ipLimit = getAuthFailureState(ipKey);
    if (idLimit.locked || ipLimit.locked) {
      const wait = Math.max(idLimit.retryMinutes, ipLimit.retryMinutes);
      res.status(429).json({
        error: `Too many failed attempts. Please wait ${wait} minute${wait === 1 ? '' : 's'} and try again.`,
      });
      return;
    }

    const db = readDb();
    const member = db.members.find((m) => {
      const storedSecret = normalizeSecretId(m.secretId || '');
      const storedLogin = normalizeSecretId(m.loginId || '');
      return storedSecret === cleanId || storedLogin === cleanId;
    });

    const nameMatches = !cleanName || (member ? normalizeFullName(member.fullName) === cleanName : false);
    const passwordMatches = member ? verifyPassword(cleanPassword, member.passwordHash) : false;

    if (!member || !nameMatches || !passwordMatches) {
      recordAuthFailure(idKey);
      recordAuthFailure(ipKey);
      res.status(401).json({
        error: 'Secret number or password did not match. Please check and try again.',
      });
      return;
    }

    clearAuthFailures(idKey);
    clearAuthFailures(ipKey);

    const company = db.companies.find((c) => c.id === member.companyId);
    if (!company) {
      res.status(404).json({ error: 'Account organization could not be loaded.' });
      return;
    }

    const token = signToken({
      memberId: member.id,
      companyId: company.id,
      exp: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);

    res.json({
      token,
      secretId: member.secretId || member.loginId,
      companyCode: company.companyCode || '',
      company,
      member: publicMember(member),
    });
  });

  app.post('/api/auth/secret-apply', (req, res) => {
    const body = (req.body || {}) as {
      companyId?: string;
      positionApplied?: string;
      fullName?: string;
      phone?: string;
      email?: string;
      coverLetter?: string;
      password?: string;
      issuedTicket?: string;
    };

    const companyId = String(body.companyId || '').trim();
    const positionApplied = String(body.positionApplied || '').trim().slice(0, 100);
    const fullName = String(body.fullName || '').trim().slice(0, 100);
    const phone = String(body.phone || '').trim().slice(0, 40);
    const email = String(body.email || '').trim().toLowerCase().slice(0, 140);
    const coverLetter = String(body.coverLetter || '').trim().slice(0, 1200);
    const password = String(body.password || '');

    if (!companyId) {
      res.status(400).json({ error: 'Please select a company to apply to.' });
      return;
    }
    if (!positionApplied) {
      res.status(400).json({ error: 'Please enter or select the position you are applying for.' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Create a secret password (at least 6 characters).' });
      return;
    }

    const db = readDb();
    const company = db.companies.find(
      (c) => c.id === companyId || (c.companyCode || '').toUpperCase() === companyId.toUpperCase()
    );
    if (!company) {
      res.status(404).json({ error: 'Selected company was not found.' });
      return;
    }

    const consumed = consumeIssuedCodeTicket(body.issuedTicket || '');
    if (!consumed.ok) {
      res.status(410).json({ error: consumed.error, codeExpired: true });
      return;
    }

    const secretId = consumed.secretId;
    const memberId = `mem-${crypto.randomUUID().slice(0, 8)}`;
    const memberCount = db.members.filter((m) => m.companyId === company.id).length;

    const member: StoredMember = {
      id: memberId,
      companyId: company.id,
      fullName,
      loginId: secretId,
      secretId,
      email: email || undefined,
      phone: phone || undefined,
      bio: coverLetter,
      role: 'Member',
      position: positionApplied,
      passwordHash: hashPassword(password),
      color: MEMBER_COLORS[memberCount % MEMBER_COLORS.length],
      createdAt: new Date().toISOString(),
    };

    const applicationRef = generateApplicationRef();
    const application: StoredApplication = {
      id: applicationRef,
      companyId: company.id,
      companyName: company.name,
      applicantMemberId: memberId,
      applicantSecretId: secretId,
      fullName,
      positionApplied,
      phone: phone || undefined,
      email: email || undefined,
      coverLetter: coverLetter || undefined,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    const cleanApplyUsername = normalizeUsername((body as { username?: string }).username);
    if (cleanApplyUsername && !isValidUsernameFormat(cleanApplyUsername)) {
      res.status(400).json({ error: 'Username must be 3–24 characters (letters, numbers, dot, dash, underscore).' });
      return;
    }
    if (cleanApplyUsername && isUsernameTaken(db, cleanApplyUsername)) {
      res.status(409).json({ error: 'Username already used. Please choose another unique username.' });
      return;
    }
    member.username = cleanApplyUsername || undefined;
    if (cleanApplyUsername) {
      reserveGlobalUsername(db, {
        id: memberId,
        username: cleanApplyUsername,
        displayName: fullName,
        initials: fullName.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 2) || 'MB',
        color: member.color,
      });
    }
    db.members.push(member);
    if (!Array.isArray(db.applications)) db.applications = [];
    db.applications.push(application);
    writeDb(db);

    const token = signToken({
      memberId,
      companyId: company.id,
      exp: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      applicationRef,
      secretId,
      companyCode: company.companyCode || '',
      company,
      member: publicMember(member),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const member = db.members.find((m) => m.id === req.auth!.memberId);
    const company = db.companies.find((c) => c.id === req.auth!.companyId);
    if (!member || !company) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    const freshToken = signToken({
      memberId: member.id,
      companyId: company.id,
      exp: Date.now() + SESSION_TTL_MS,
    });
    const companyMembers = db.members
      .filter((m) => m.companyId === company.id)
      .map(publicMember);
    res.json({
      token: freshToken,
      secretId: member.secretId || member.loginId || '',
      companyCode: company.companyCode || '',
      company,
      member: publicMember(member),
      members: companyMembers,
    });
  });

  // Update logged-in member's profile (enforcing globally unique username)
  app.put('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const { fullName, username, phone, bio, color } = req.body as {
      fullName?: string;
      username?: string;
      phone?: string;
      bio?: string;
      color?: string;
    };
    const db = readDb();
    const idx = db.members.findIndex((m) => m.id === req.auth!.memberId);
    if (idx === -1) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }

    const existing = db.members[idx];
    const cleanName = (fullName || '').trim();
    if (cleanName && cleanName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }

    let nextUsername = existing.username;
    if (username !== undefined && username.trim() !== '') {
      const cleanUser = normalizeUsername(username);
      if (!isValidUsernameFormat(cleanUser)) {
        res.status(400).json({ error: 'Username must be 3–24 characters using letters, numbers, dot, dash, or underscore.' });
        return;
      }
      if (isUsernameTaken(db, cleanUser, existing.id)) {
        res.status(409).json({ error: 'Username already used. Please choose another unique username.' });
        return;
      }
      nextUsername = cleanUser;
      reserveGlobalUsername(db, {
        id: existing.id,
        username: cleanUser,
        displayName: cleanName || existing.fullName,
        initials: (cleanName || existing.fullName).split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 2) || 'MB',
        color: color || existing.color,
      });
    }

    db.members[idx] = {
      ...existing,
      fullName: cleanName || existing.fullName,
      username: nextUsername,
      phone: phone !== undefined ? phone.trim() : existing.phone,
      bio: bio !== undefined ? bio.trim() : existing.bio,
      color: color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : existing.color,
    };
    writeDb(db);

    res.json({ member: publicMember(db.members[idx]) });
  });

  // Change logged-in member's password
  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };

    if (!currentPassword || !newPassword || newPassword.length < 6) {
      res.status(400).json({ error: 'Current password and a new password (min 6 chars) are required.' });
      return;
    }

    const db = readDb();
    const idx = db.members.findIndex((m) => m.id === req.auth!.memberId);
    if (idx === -1) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    if (!verifyPassword(currentPassword, db.members[idx].passwordHash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    db.members[idx].passwordHash = hashPassword(newPassword);
    writeDb(db);
    res.json({ ok: true });
  });

  // Founder assigns a new member to the company with a specific position and role
  app.post('/api/company/members', requireAuth, (req: AuthedRequest, res) => {
    const { fullName, loginId, phone, password, role, position } = req.body as {
      fullName?: string;
      loginId?: string;
      phone?: string;
      password?: string;
      role?: string;
      position?: string;
    };

    const db = readDb();
    const company = db.companies.find((c) => c.id === req.auth!.companyId);
    const actingMember = db.members.find((m) => m.id === req.auth!.memberId);
    if (!company || !actingMember) {
      res.status(404).json({ error: 'Company or member not found.' });
      return;
    }

    if (!isCompanyFounder(company, actingMember)) {
      res.status(403).json({ error: 'Only the person who registered the company can assign new members.' });
      return;
    }

    const cleanName = (fullName || '').trim();
    const cleanLogin = (loginId || '').trim().toLowerCase();
    const cleanPosition = (position || '').trim();
    const cleanPassword = password || '';

    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Member full name is required.' });
      return;
    }
    if (cleanLogin.length < 3) {
      res.status(400).json({ error: 'Member ID or Email is required (min 3 characters).' });
      return;
    }
    if (cleanPassword.length < 6) {
      res.status(400).json({ error: 'Initial password must be at least 6 characters.' });
      return;
    }

    if (db.members.some((m) => m.companyId === company.id && m.loginId.toLowerCase() === cleanLogin)) {
      res.status(409).json({ error: 'A member with that ID or Email is already in this company.' });
      return;
    }

    const allowedRoles = new Set(['Executive', 'Manager', 'Member']);
    const chosenRole = allowedRoles.has(role || '') ? (role as 'Executive' | 'Manager' | 'Member') : 'Member';

    const memberCount = db.members.filter((m) => m.companyId === company.id).length;
    const created: StoredMember = {
      id: `mem-${crypto.randomUUID().slice(0, 8)}`,
      companyId: company.id,
      fullName: cleanName,
      loginId: cleanLogin,
      phone: (phone || '').trim(),
      bio: '',
      role: chosenRole,
      position: cleanPosition || chosenRole,
      passwordHash: hashPassword(cleanPassword),
      color: MEMBER_COLORS[memberCount % MEMBER_COLORS.length],
      createdAt: new Date().toISOString(),
    };

    db.members.push(created);
    writeDb(db);
    res.status(201).json({ member: publicMember(created) });
  });

  // Founder updates an existing member's position and role
  app.patch('/api/company/members/:memberId', requireAuth, (req: AuthedRequest, res) => {
    const targetId = req.params.memberId;
    const { role, position } = req.body as { role?: string; position?: string };

    const db = readDb();
    const company = db.companies.find((c) => c.id === req.auth!.companyId);
    const actingMember = db.members.find((m) => m.id === req.auth!.memberId);
    if (!company || !actingMember) {
      res.status(404).json({ error: 'Company or member not found.' });
      return;
    }

    if (!isCompanyFounder(company, actingMember)) {
      res.status(403).json({ error: 'Only the company founder can update member positions.' });
      return;
    }

    const idx = db.members.findIndex((m) => m.id === targetId && m.companyId === company.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Target member not found in your company.' });
      return;
    }

    const target = db.members[idx];
    const allowedRoles = new Set(['Executive', 'Manager', 'Member']);
    const nextRole =
      target.role === 'Founder'
        ? 'Founder'
        : allowedRoles.has(role || '')
        ? (role as 'Executive' | 'Manager' | 'Member')
        : target.role;

    db.members[idx] = {
      ...target,
      role: nextRole,
      position: position !== undefined ? position.trim() || nextRole : target.position,
    };
    writeDb(db);

    res.json({ member: publicMember(db.members[idx]) });
  });

  // Founder removes a member from company
  app.delete('/api/company/members/:memberId', requireAuth, (req: AuthedRequest, res) => {
    const targetId = req.params.memberId;
    const db = readDb();
    const company = db.companies.find((c) => c.id === req.auth!.companyId);
    const actingMember = db.members.find((m) => m.id === req.auth!.memberId);
    if (!company || !actingMember) {
      res.status(404).json({ error: 'Company or member not found.' });
      return;
    }
    if (!isCompanyFounder(company, actingMember)) {
      res.status(403).json({ error: 'Only the company founder can remove members.' });
      return;
    }
    if (targetId === actingMember.id) {
      res.status(400).json({ error: 'You cannot remove yourself as Founder.' });
      return;
    }

    db.members = db.members.filter((m) => !(m.id === targetId && m.companyId === company.id));
    writeDb(db);
    res.json({ ok: true });
  });

  // Match user contacts against registered app members (by phone or loginId/email)
  app.post('/api/contacts/match', requireAuth, (req: AuthedRequest, res) => {
    const { contacts } = req.body as {
      contacts?: { id: string; name: string; phone: string; email?: string }[];
    };

    if (!Array.isArray(contacts)) {
      res.status(400).json({ error: 'Contacts array required.' });
      return;
    }

    const db = readDb();
    const results = contacts.map((contact) => {
      const cPhone = normalizePhone(contact.phone);
      const cEmail = (contact.email || '').trim().toLowerCase();

      const match = db.members.find((m) => {
        if (m.id === req.auth!.memberId) return false;
        const mPhone = normalizePhone(m.phone);
        const mLogin = m.loginId.toLowerCase();
        if (cPhone && mPhone && cPhone === mPhone) return true;
        if (cEmail && mLogin === cEmail) return true;
        return false;
      });

      return {
        contact,
        matchedMember: match ? publicMember(match) : null,
      };
    });

    res.json({ matches: results });
  });

  // Fetch company workspace, members, and member direct messages
  app.get('/api/workspace', requireAuth, (req: AuthedRequest, res) => {
    const { companyId, memberId } = req.auth!;
    const db = readDb();
    const company = db.companies.find((c) => c.id === companyId);
    if (!company) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    const workspace = db.workspaces[companyId] || emptyWorkspace();
    const members = db.members
      .filter((m) => m.companyId === companyId)
      .map(publicMember);
    const messages = db.messages.filter(
      (msg) =>
        msg.companyId === companyId &&
        (msg.fromMemberId === memberId || msg.toMemberId === memberId)
    );

    res.json({
      company,
      members,
      messages,
      workspace,
    });
  });

  // Save company workspace updates
  app.put('/api/workspace', requireAuth, (req: AuthedRequest, res) => {
    const { companyId } = req.auth!;
    const incoming = req.body as Partial<CompanyWorkspaceData>;
    const db = readDb();
    const existing = db.workspaces[companyId] || emptyWorkspace();

    const updated: CompanyWorkspaceData = {
      documents: Array.isArray(incoming.documents) ? incoming.documents : existing.documents,
      learnModules: Array.isArray(incoming.learnModules) ? incoming.learnModules : existing.learnModules,
      quizQuestions: Array.isArray(incoming.quizQuestions) ? incoming.quizQuestions : existing.quizQuestions,
      quizBestScores:
        incoming.quizBestScores && typeof incoming.quizBestScores === 'object'
          ? incoming.quizBestScores
          : existing.quizBestScores,
      stories: Array.isArray(incoming.stories) ? incoming.stories : existing.stories,
      groups: Array.isArray(incoming.groups) ? incoming.groups : existing.groups,
      tasks: Array.isArray(incoming.tasks) ? incoming.tasks : existing.tasks,
      marketplace: Array.isArray(incoming.marketplace) ? incoming.marketplace : existing.marketplace,
      helpPosts: Array.isArray(incoming.helpPosts) ? incoming.helpPosts : existing.helpPosts,
      announcements: Array.isArray(incoming.announcements) ? incoming.announcements : existing.announcements,
      jobOpenings: Array.isArray(incoming.jobOpenings) ? incoming.jobOpenings : existing.jobOpenings,
      expenses: Array.isArray(incoming.expenses) ? incoming.expenses : existing.expenses,
      habits: Array.isArray(incoming.habits) ? incoming.habits : existing.habits,
      flashcards: Array.isArray(incoming.flashcards) ? incoming.flashcards : existing.flashcards,
      events: Array.isArray(incoming.events) ? incoming.events : existing.events,
      healthLogs:
        incoming.healthLogs && typeof incoming.healthLogs === 'object'
          ? incoming.healthLogs
          : existing.healthLogs,
      memberSettings:
        incoming.memberSettings && typeof incoming.memberSettings === 'object'
          ? incoming.memberSettings
          : existing.memberSettings,
      memberContacts:
        incoming.memberContacts && typeof incoming.memberContacts === 'object'
          ? incoming.memberContacts
          : existing.memberContacts || {},
    };

    db.workspaces[companyId] = updated;
    writeDb(db);
    res.json({ workspace: updated });
  });

  // Real member-to-member messaging (company members or matched app contacts)
  app.post('/api/messages', requireAuth, (req: AuthedRequest, res) => {
    const { companyId, memberId } = req.auth!;
    const { toMemberId, text } = req.body as { toMemberId?: string; text?: string };
    const cleanText = (text || '').trim();
    if (!toMemberId || !cleanText) {
      res.status(400).json({ error: 'Recipient and message text are required.' });
      return;
    }

    const db = readDb();
    const recipient = db.members.find((m) => m.id === toMemberId);
    if (!recipient) {
      res.status(404).json({ error: 'Recipient not found.' });
      return;
    }

    const msg: DirectMessage = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      companyId,
      fromMemberId: memberId,
      toMemberId,
      text: cleanText,
      createdAt: new Date().toISOString(),
    };
    db.messages.push(msg);
    writeDb(db);

    res.status(201).json({ message: msg });
  });

  // Fast Streaming Sage AI (SSE) using gemini-4-hydrogen with thinking_level: "low"
  app.post('/api/sage/stream', requireAuth, async (req: AuthedRequest, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const { prompt, history, contextCompanyName, contextMemberName, contextDetails } = req.body as {
      prompt?: string;
      history?: { role: 'user' | 'model'; text: string }[];
      contextCompanyName?: string;
      contextMemberName?: string;
      contextDetails?: SageContextDetails;
    };

    const cleanPrompt = (prompt || '').trim();
    if (!cleanPrompt) {
      res.status(400).json({ error: 'Please enter a prompt for Sage AI.' });
      return;
    }

    const hasClientContext = Boolean(contextCompanyName && contextMemberName);
    const db = hasClientContext ? null : readDb();
    const company =
      db?.companies.find((c) => c.id === req.auth!.companyId) ||
      (contextCompanyName
        ? ({ id: req.auth!.companyId, name: contextCompanyName, industry: contextDetails?.industry || 'Organization', createdAt: '', createdByMemberId: '' } as StoredCompany)
        : undefined);
    const member =
      db?.members.find((m) => m.id === req.auth!.memberId) ||
      (contextMemberName || req.auth!.firebaseName
        ? ({
            id: req.auth!.memberId,
            companyId: req.auth!.companyId,
            fullName: contextMemberName || req.auth!.firebaseName || 'Member',
            loginId: '',
            role: 'Member',
            position: contextDetails?.memberPosition || 'Member',
            passwordHash: '',
            color: '#3b82f6',
            createdAt: '',
          } as StoredMember)
        : undefined);
    const systemInstruction = buildSageSystemPrompt(company, member, contextDetails);

    const recentHistory = Array.isArray(history) ? history.slice(-4) : [];
    const conversationInput = recentHistory.length
      ? [
          ...recentHistory.map((h) => ({
            type: (h.role === 'model' ? 'model_output' : 'user_input') as 'model_output' | 'user_input',
            content: [{ type: 'text' as const, text: h.text }],
          })),
          { type: 'user_input' as const, content: [{ type: 'text' as const, text: cleanPrompt }] },
        ]
      : cleanPrompt;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const runStream = async (model: string, thinkingLevel: 'minimal' | 'low') => {
      const stream = await ai.interactions.create({
        model,
        input: conversationInput,
        system_instruction: systemInstruction,
        generation_config: {
          thinking_level: thinkingLevel,
          max_output_tokens: 650,
        },
        stream: true,
        store: false,
      });

      let sentAny = false;
      for await (const event of stream as AsyncIterable<{
        event_type?: string;
        delta?: { type?: string; text?: string };
        interaction?: { output_text?: string };
      }>) {
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          sentAny = true;
          res.write(`data: ${JSON.stringify({ delta: event.delta.text })}\n\n`);
        } else if (
          event.event_type === 'interaction.completed' &&
          !sentAny &&
          event.interaction?.output_text
        ) {
          sentAny = true;
          res.write(`data: ${JSON.stringify({ delta: event.interaction.output_text })}\n\n`);
        }
      }
      return sentAny;
    };

    try {
      let ok = false;
      try {
        ok = await runStream('gemini-3.5-flash-lite', 'minimal');
      } catch {
        ok = false;
      }
      if (!ok) {
        await runStream('gemini-helium', 'minimal');
      }
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sage AI stream failed.';
      res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
      res.end();
    }
  });

  // Sanitize AI-generated SVG strictly so it can never execute scripts or fetch external resources
  const sanitizeGeneratedSvg = (raw: string, width: number, height: number): string | null => {
    const startIdx = raw.search(/<svg[\s>]/i);
    const endIdx = raw.toLowerCase().lastIndexOf('</svg>');
    if (startIdx < 0 || endIdx <= startIdx) return null;
    let svg = raw.slice(startIdx, endIdx + 6).trim();

    // Strip dangerous containers
    const dropTags = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'link', 'meta', 'audio', 'video', 'base', 'applet'];
    for (const tag of dropTags) {
      svg = svg.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'gi'), '');
      svg = svg.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '');
    }

    // Strip CSS @import and external url(...) inside <style>
    svg = svg.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, css: string) => {
      const cleaned = css
        .replace(/@import[^;]*;?/gi, '')
        .replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, 'none');
      return `<style>${cleaned}</style>`;
    });

    // Strip inline event handlers (on*)
    svg = svg.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

    // Strip javascript:, data:, or external http(s) href / xlink:href / src
    svg = svg.replace(
      /\s+(?:xlink:)?(?:href|src)\s*=\s*("([^"]*)"|'([^']*)')/gi,
      (full, _q, dVal: string, sVal: string) => {
        const val = (dVal ?? sVal ?? '').trim();
        if (val.startsWith('#')) return full;
        return '';
      }
    );

    // Strip external url(...) references in attributes
    svg = svg.replace(/url\(\s*['"]?(?!#)[^)'"]*['"]?\s*\)/gi, 'none');

    // Guarantee xmlns and viewBox on root <svg>
    svg = svg.replace(/^<svg\b([^>]*)>/i, (_match, attrs: string) => {
      let nextAttrs = attrs;
      if (!/\bxmlns\s*=/i.test(nextAttrs)) {
        nextAttrs = ` xmlns="http://www.w3.org/2000/svg"${nextAttrs}`;
      }
      if (!/\bviewBox\s*=/i.test(nextAttrs)) {
        nextAttrs = `${nextAttrs} viewBox="0 0 ${width} ${height}"`;
      }
      if (!/\bwidth\s*=/i.test(nextAttrs)) {
        nextAttrs = `${nextAttrs} width="${width}"`;
      }
      if (!/\bheight\s*=/i.test(nextAttrs)) {
        nextAttrs = `${nextAttrs} height="${height}"`;
      }
      return `<svg${nextAttrs}>`;
    });

    return svg;
  };

  // Free-tier AI Vector Image Generator (uses gemini-helium — no paid image API key required)
  app.post('/api/sage/image', requireAuth, async (req: AuthedRequest, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const { prompt, aspectRatio } = req.body as {
      prompt?: string;
      aspectRatio?: string;
    };

    const cleanPrompt = (prompt || '').trim();
    if (!cleanPrompt) {
      res.status(400).json({ error: 'Describe the image you want Sage AI to create.' });
      return;
    }
    if (cleanPrompt.length > 600) {
      res.status(400).json({ error: 'Please keep your image description under 600 characters.' });
      return;
    }

    const ratioMap: Record<string, { w: number; h: number; label: string }> = {
      '1:1': { w: 1024, h: 1024, label: '1:1' },
      '16:9': { w: 1280, h: 720, label: '16:9' },
      '9:16': { w: 720, h: 1280, label: '9:16' },
      '4:3': { w: 1024, h: 768, label: '4:3' },
    };
    const chosen = ratioMap[aspectRatio || '1:1'] || ratioMap['1:1'];

    const systemInstruction = [
      'You are an expert vector illustrator and graphic designer.',
      'Return ONLY a single complete, self-contained, valid SVG graphic.',
      'Do NOT include markdown fences, commentary, or explanations—output raw <svg>...</svg> only.',
      `The root element must be <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${chosen.w} ${chosen.h}" width="${chosen.w}" height="${chosen.h}">.`,
      'Make it visually rich, balanced, colorful, and crisp: use layered shapes, smooth paths, gradients (<linearGradient>, <radialGradient>), soft glows/filters where tasteful, atmospheric lighting, foreground/midground/background depth, and harmonious typography only if the user explicitly asks for text or a logo.',
      'Never use <script>, <foreignObject>, external image links, or event handler attributes.',
    ].join(' ');

    try {
      let interaction;
      try {
        interaction = await ai.interactions.create({
          model: 'gemini-helium',
          input: `Create a high-craft vector illustration (${chosen.label}, ${chosen.w}x${chosen.h}) of: ${cleanPrompt}`,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: 'low',
            max_output_tokens: 4000,
          },
          store: false,
        });
      } catch {
        interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: `Create a high-craft vector illustration (${chosen.label}, ${chosen.w}x${chosen.h}) of: ${cleanPrompt}`,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: 'minimal',
            max_output_tokens: 4000,
          },
          store: false,
        });
      }

      const rawOutput = (interaction.output_text || '').trim();
      const svg = sanitizeGeneratedSvg(rawOutput, chosen.w, chosen.h);
      if (!svg) {
        res.status(502).json({
          error: 'Could not produce a valid vector graphic for that prompt. Try describing the scene more simply.',
        });
        return;
      }

      const safeTitle = cleanPrompt
        .replace(/^(create|generate|draw|make|design|paint|sketch|illustrate)\s+(an?\s+)?(image|picture|illustration|art|artwork|logo|icon|poster|banner|graphic|drawing)\s+(of|for|showing|with)?\s*/i, '')
        .trim()
        .slice(0, 48) || 'Sage AI Illustration';

      res.json({
        svg,
        mimeType: 'image/svg+xml',
        title: safeTitle,
        aspectRatio: chosen.label,
        width: chosen.w,
        height: chosen.h,
        mode: 'vector',
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Image generation failed.';
      res.status(502).json({ error: msg });
    }
  });

  // Fast Non-Streaming Sage AI fallback
  app.post('/api/sage', requireAuth, async (req: AuthedRequest, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const { prompt, history, contextCompanyName, contextMemberName, contextDetails } = req.body as {
      prompt?: string;
      history?: { role: 'user' | 'model'; text: string }[];
      contextCompanyName?: string;
      contextMemberName?: string;
      contextDetails?: SageContextDetails;
    };

    const cleanPrompt = (prompt || '').trim();
    if (!cleanPrompt) {
      res.status(400).json({ error: 'Please enter a prompt for Sage AI.' });
      return;
    }

    const hasClientContext = Boolean(contextCompanyName && contextMemberName);
    const db = hasClientContext ? null : readDb();
    const company =
      db?.companies.find((c) => c.id === req.auth!.companyId) ||
      (contextCompanyName
        ? ({ id: req.auth!.companyId, name: contextCompanyName, industry: contextDetails?.industry || 'Organization', createdAt: '', createdByMemberId: '' } as StoredCompany)
        : undefined);
    const member =
      db?.members.find((m) => m.id === req.auth!.memberId) ||
      (contextMemberName || req.auth!.firebaseName
        ? ({
            id: req.auth!.memberId,
            companyId: req.auth!.companyId,
            fullName: contextMemberName || req.auth!.firebaseName || 'Member',
            loginId: '',
            role: 'Member',
            position: contextDetails?.memberPosition || 'Member',
            passwordHash: '',
            color: '#3b82f6',
            createdAt: '',
          } as StoredMember)
        : undefined);
    const systemInstruction = buildSageSystemPrompt(company, member, contextDetails);

    try {
      const recentHistory = Array.isArray(history) ? history.slice(-4) : [];
      const conversationInput = recentHistory.length
        ? [
            ...recentHistory.map((h) => ({
              type: (h.role === 'model' ? 'model_output' : 'user_input') as 'model_output' | 'user_input',
              content: [{ type: 'text' as const, text: h.text }],
            })),
            { type: 'user_input' as const, content: [{ type: 'text' as const, text: cleanPrompt }] },
          ]
        : cleanPrompt;

      let interaction;
      try {
        interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: conversationInput,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: 'minimal', max_output_tokens: 650 },
          store: false,
        });
      } catch {
        interaction = await ai.interactions.create({
          model: 'gemini-helium',
          input: conversationInput,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: 'minimal', max_output_tokens: 650 },
          store: false,
        });
      }

      const reply = interaction.output_text?.trim();
      if (!reply) {
        res.status(502).json({ error: 'Sage AI returned an empty response.' });
        return;
      }

      res.json({ reply });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sage AI request failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/sage/quiz', requireAuth, async (req: AuthedRequest, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const { topic, count } = req.body as { topic?: string; count?: number };
    const cleanTopic = (topic || 'Business Strategy & Finance').trim();
    const numQuestions = Math.min(8, Math.max(2, Number(count) || 4));

    try {
      const quizConfig = {
        input: `Generate ${numQuestions} multiple-choice quiz questions about "${cleanTopic}" for company team members. Each question must have 4 concise options, 1 correctIndex (0-3), and a brief explanation.`,
        store: false,
        response_format: {
          type: 'text' as const,
          mime_type: 'application/json' as const,
          schema: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                category: { type: 'string' },
                question: { type: 'string' },
                options: { type: 'array', items: { type: 'string' } },
                correctIndex: { type: 'integer' },
                explanation: { type: 'string' },
              },
              required: ['category', 'question', 'options', 'correctIndex', 'explanation'],
            },
          },
        },
      };

      let interaction;
      try {
        interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          generation_config: { thinking_level: 'minimal' },
          ...quizConfig,
        });
      } catch {
        interaction = await ai.interactions.create({
          model: 'gemini-4-hydrogen',
          generation_config: { thinking_level: 'low' },
          ...quizConfig,
        });
      }

      const jsonText = interaction.output_text?.trim() || '[]';
      const parsed = JSON.parse(jsonText) as Array<{
        category: string;
        question: string;
        options: string[];
        correctIndex: number;
        explanation: string;
      }>;

      const normalized = parsed.map((q) => ({
        id: `q-${crypto.randomUUID().slice(0, 8)}`,
        category: q.category || cleanTopic,
        question: q.question,
        options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
        correctIndex: Math.min(3, Math.max(0, Number(q.correctIndex) || 0)),
        explanation: q.explanation || '',
      }));

      res.json({ questions: normalized });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to generate quiz questions.';
      res.status(502).json({ error: msg });
    }
  });

  // Fast timeout helper + in-memory greeting cache so voice calls answer in <=5s
  const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
      promise.then(
        (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  const greetingTtsCache = new Map<string, { audioBase64: string; mimeType: string }>();

  // Synthesize natural speech WAV using gemini-3.8-flash-lite-tts
  app.post('/api/sage/tts', requireAuth, async (req: AuthedRequest, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const { text, voice } = (req.body || {}) as { text?: string; voice?: string };
    const cleanText = cleanTextForSpeech(text || '');
    if (!cleanText) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }
    const chosenVoice = sanitizeVoice(voice);
    const cacheKey = `${chosenVoice}::${cleanText}`;
    if (cleanText.length <= 80 && greetingTtsCache.has(cacheKey)) {
      const cached = greetingTtsCache.get(cacheKey)!;
      res.json({ ...cached, voice: chosenVoice, cached: true });
      return;
    }

    try {
      const interaction = await withTimeout(
        audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Warm, natural, expressive, friendly conversational voice assistant speaking clearly on a live phone call',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'en-US',
              voice: chosenVoice,
            },
          ],
        },
        store: false,
      }),
        4500,
        'TTS'
      );

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ error: 'Voice model returned no audio.' });
        return;
      }

      if (cleanText.length <= 80 && greetingTtsCache.size < 40) {
        greetingTtsCache.set(cacheKey, {
          audioBase64: audio.data,
          mimeType: audio.mime_type || 'audio/wav',
        });
      }

      res.json({
        audioBase64: audio.data,
        mimeType: audio.mime_type || 'audio/wav',
        voice: chosenVoice,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Voice synthesis failed.';
      res.status(502).json({ error: msg });
    }
  });

  // Transcribe user voice audio using gemini-3.5-transcribe
  app.post('/api/sage/transcribe', requireAuth, async (req: AuthedRequest, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const { audioBase64, mimeType } = (req.body || {}) as {
      audioBase64?: string;
      mimeType?: string;
    };
    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({ error: 'Audio data is required for transcription.' });
      return;
    }

    try {
      const safeMime = (mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: safeMime,
          },
          {
            type: 'text',
            text: 'Transcribe the spoken words accurately. Output only the exact transcript with no extra commentary.',
          },
        ],
        store: false,
      });

      const transcript = (interaction.output_text || '').trim();
      res.json({ transcript });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Audio transcription failed.';
      res.status(502).json({ error: msg });
    }
  });

  // Single fast round-trip voice conversation turn: (audio -> transcribe) -> AI reply -> TTS WAV
  app.post('/api/sage/voice-turn', requireAuth, async (req: AuthedRequest, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const {
      transcript: clientTranscript,
      audioBase64,
      mimeType,
      history,
      voice,
      contextCompanyName,
      contextMemberName,
      contextDetails,
    } = (req.body || {}) as {
      transcript?: string;
      audioBase64?: string;
      mimeType?: string;
      history?: { role: 'user' | 'model'; text: string }[];
      voice?: string;
      contextCompanyName?: string;
      contextMemberName?: string;
      contextDetails?: SageContextDetails;
    };

    const chosenVoice = sanitizeVoice(voice);

    try {
      // 1. Resolve spoken text (either direct transcript or Gemini 3.5 Transcribe)
      let userText = (clientTranscript || '').trim();
      if (!userText && audioBase64 && typeof audioBase64 === 'string') {
        const safeMime = (mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
        const trans = await withTimeout(
          audioAi.interactions.create({
            model: 'gemini-3.5-transcribe',
            input: [
              {
                type: 'audio',
                data: audioBase64,
                mime_type: safeMime,
              },
              {
                type: 'text',
                text: 'Transcribe the spoken words accurately. Output only the exact transcript with no commentary. If there is only silence or noise, return empty.',
              },
            ],
            store: false,
          }),
          4200,
          'Transcription'
        );
        userText = (trans.output_text || '').trim();
      }

      if (!userText) {
        res.json({ userText: '', replyText: '', audioBase64: null, mimeType: 'audio/wav', voice: chosenVoice });
        return;
      }

      // 2. Build conversational voice-mode system prompt
      const hasClientContext = Boolean(contextCompanyName && contextMemberName);
      const db = hasClientContext ? null : readDb();
      const company =
        db?.companies.find((c) => c.id === req.auth!.companyId) ||
        (contextCompanyName
          ? ({ id: req.auth!.companyId, name: contextCompanyName, industry: contextDetails?.industry || 'Organization', createdAt: '', createdByMemberId: '' } as StoredCompany)
          : undefined);
      const member =
        db?.members.find((m) => m.id === req.auth!.memberId) ||
        (contextMemberName || req.auth!.firebaseName
          ? ({
              id: req.auth!.memberId,
              companyId: req.auth!.companyId,
              fullName: contextMemberName || req.auth!.firebaseName || 'Member',
              loginId: '',
              role: 'Member',
              position: contextDetails?.memberPosition || 'Member',
              passwordHash: '',
              color: '#3b82f6',
              createdAt: '',
            } as StoredMember)
          : undefined);

      const baseSys = buildSageSystemPrompt(company, member, contextDetails);
      const voiceSystemInstruction = `${baseSys}
LIVE VOICE CALL RULES:
- You are on a real-time spoken voice call with the user, like a warm, sharp human advisor.
- Reply in 1 to 2 short, natural, conversational sentences that sound great spoken aloud.
- Never use markdown formatting, bullet points, asterisks, emojis, or code blocks.
- Keep numbers and dates easy to hear. Ask a light natural follow-up only when helpful.`;

      const recentHistory = Array.isArray(history) ? history.slice(-4) : [];
      const conversationInput = recentHistory.length
        ? [
            ...recentHistory.map((h) => ({
              type: (h.role === 'model' ? 'model_output' : 'user_input') as 'model_output' | 'user_input',
              content: [{ type: 'text' as const, text: h.text }],
            })),
            { type: 'user_input' as const, content: [{ type: 'text' as const, text: userText }] },
          ]
        : userText;

      let replyInteraction;
      try {
        replyInteraction = await withTimeout(
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            input: conversationInput,
            system_instruction: voiceSystemInstruction,
            generation_config: { thinking_level: 'minimal', max_output_tokens: 130 },
            store: false,
          }),
          3800,
          'Sage reply'
        );
      } catch {
        replyInteraction = await withTimeout(
          ai.interactions.create({
            model: 'gemini-helium',
            input: conversationInput,
            system_instruction: voiceSystemInstruction,
            generation_config: { thinking_level: 'minimal', max_output_tokens: 130 },
            store: false,
          }),
          3800,
          'Sage fallback reply'
        );
      }

      const rawReply = (replyInteraction.output_text || '').trim();
      const replyText = cleanTextForSpeech(rawReply) || "I didn't quite catch that—could you say that again?";

      // 3. Synthesize high-quality WAV audio with a strict 2.6s ceiling so the user never waits 30s
      let audioOut: string | null = null;
      let audioMime = 'audio/wav';
      let ttsError: string | undefined;
      try {
        const ttsInteraction = await withTimeout(
          audioAi.interactions.create({
            model: 'gemini-3.8-flash-lite-tts',
            input: [
              {
                type: 'text',
                text: replyText,
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: 'Warm, natural, friendly, expressive conversational assistant on a live phone call',
                  },
                ],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [
                {
                  language: 'en-US',
                  voice: chosenVoice,
                },
              ],
            },
            store: false,
          }),
          2600,
          'Voice audio'
        );
        if (ttsInteraction.output_audio?.data) {
          audioOut = ttsInteraction.output_audio.data;
          audioMime = ttsInteraction.output_audio.mime_type || 'audio/wav';
        }
      } catch {
        // Client falls back immediately to instant local speech synthesis with zero delay
        ttsError = 'fast_fallback';
      }

      res.json({
        userText,
        replyText,
        audioBase64: audioOut,
        mimeType: audioMime,
        voice: chosenVoice,
        ttsError,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Voice turn failed.';
      res.status(502).json({ error: msg });
    }
  });

  // ---------- COLLABORATIVE WORKSPACE ROOMS (INVITES, LIVE MIC, VERSUS, ACCEPT/REJECT PROPOSALS) ----------
  function makeRoomInviteCode(existing: Set<string>): string {
    for (let i = 0; i < 40; i++) {
      const code = `WS-${crypto.randomInt(100000, 1000000)}`;
      if (!existing.has(code)) return code;
    }
    return `WS-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  function resolveCallerInfo(db: DatabaseSchema, auth: SessionPayload) {
    const member = db.members.find((m) => m.id === auth.memberId);
    const name = (member?.fullName || auth.firebaseName || 'Participant').slice(0, 60);
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('') || 'U';
    const color = member?.color || MEMBER_COLORS[Math.abs(auth.memberId.charCodeAt(0) || 0) % MEMBER_COLORS.length];
    return { id: auth.memberId, name, initials, color, companyId: auth.companyId };
  }

  function canAccessRoom(room: StoredCollabRoom, callerId: string, callerCompanyId: string): boolean {
    if (room.hostId === callerId) return true;
    if (room.participants.some((p) => p.id === callerId)) return true;
    if (room.mode === 'public' && (room.companyId === callerCompanyId || callerCompanyId === 'firebase')) {
      return true;
    }
    return false;
  }

  function serializeRoomForCaller(room: StoredCollabRoom, callerId: string) {
    const isHost = room.hostId === callerId;
    return {
      ...room,
      isHost,
      proposals: isHost ? room.proposals : [],
    };
  }

  app.get('/api/collab-rooms', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const rooms = (db.collabRooms || [])
      .filter((r) => canAccessRoom(r, caller.id, caller.companyId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((r) => ({
        id: r.id,
        inviteCode: r.inviteCode,
        title: r.title,
        mode: r.mode,
        maxParticipants: r.maxParticipants,
        canvasType: r.canvasType,
        hostId: r.hostId,
        hostName: r.hostName,
        isHost: r.hostId === caller.id,
        participantCount: r.participants.length,
        pendingProposals:
          r.hostId === caller.id ? r.proposals.filter((p) => p.status === 'pending').length : 0,
        updatedAt: r.updatedAt,
      }));
    res.json({ rooms });
  });

  app.post('/api/collab-rooms', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      title?: string;
      mode?: string;
      maxParticipants?: number;
      canvasType?: string;
      slides?: Record<string, unknown>[];
      displayName?: string;
    };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const safeName = String(body.displayName || caller.name).trim().slice(0, 60) || caller.name;
    const safeInitials = safeName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('') || 'H';

    const mode =
      body.mode === 'versus' || body.mode === 'solo' || body.mode === 'private' || body.mode === 'public'
        ? body.mode
        : 'versus';
    const canvasType =
      body.canvasType === 'blank' || body.canvasType === 'grid' || body.canvasType === 'template'
        ? body.canvasType
        : 'blank';
    const maxParticipants = Math.min(20, Math.max(1, Number(body.maxParticipants) || 2));
    const title = String(body.title || 'New Presentation v1').trim().slice(0, 90) || 'New Presentation v1';

    if (!Array.isArray(db.collabRooms)) db.collabRooms = [];
    const existingCodes = new Set(db.collabRooms.map((r) => r.inviteCode.toUpperCase()));
    const now = new Date().toISOString();
    const initialSlides =
      Array.isArray(body.slides) && body.slides.length > 0 ? body.slides.slice(0, 30) : [];

    const room: StoredCollabRoom = {
      id: `room_${crypto.randomUUID().slice(0, 8)}`,
      inviteCode: makeRoomInviteCode(existingCodes),
      companyId: caller.companyId,
      title,
      mode,
      maxParticipants,
      canvasType,
      hostId: caller.id,
      hostName: safeName,
      participants: [
        {
          id: caller.id,
          name: safeName,
          initials: safeInitials,
          color: caller.color,
          role: 'host',
          micOn: false,
          isSpeaking: false,
          lastSeenAt: Date.now(),
        },
      ],
      slides: initialSlides,
      partnerCanvases: {},
      proposals: [],
      chat: [
        {
          id: `c_${crypto.randomUUID().slice(0, 6)}`,
          authorId: caller.id,
          authorName: safeName,
          authorColor: caller.color,
          text: `Created ${mode === 'versus' ? 'Versus Split-Screen' : mode} workspace "${title}". Share code to invite others!`,
          kind: 'system',
          createdAt: now,
        },
      ],
      versions: [
        {
          id: `v_${crypto.randomUUID().slice(0, 6)}`,
          label: 'Initial Version',
          authorName: safeName,
          createdAt: now,
          slides: initialSlides,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    db.collabRooms.push(room);
    writeDb(db);
    res.status(201).json({ room: serializeRoomForCaller(room, caller.id) });
  });

  app.post('/api/collab-rooms/join', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { inviteCode?: string; displayName?: string };
    const code = String(body.inviteCode || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!code) {
      res.status(400).json({ error: 'Enter a room invite code (e.g. WS-123456).' });
      return;
    }
    const db = readDb();
    const room = (db.collabRooms || []).find(
      (r) => r.inviteCode.toUpperCase() === code || r.id === code
    );
    if (!room) {
      res.status(404).json({ error: 'Workspace room not found. Check the invite code and try again.' });
      return;
    }
    const caller = resolveCallerInfo(db, req.auth!);
    const safeName = String(body.displayName || caller.name).trim().slice(0, 60) || caller.name;
    const safeInitials = safeName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('') || 'U';
    const existingP = room.participants.find((p) => p.id === caller.id);
    if (!existingP) {
      if (room.participants.length >= room.maxParticipants && room.mode !== 'public') {
        res.status(403).json({ error: `This room is full (${room.maxParticipants} participants max).` });
        return;
      }
      room.participants.push({
        id: caller.id,
        name: safeName,
        initials: safeInitials,
        color: MEMBER_COLORS[room.participants.length % MEMBER_COLORS.length],
        role: room.hostId === caller.id ? 'host' : 'participant',
        micOn: false,
        isSpeaking: false,
        lastSeenAt: Date.now(),
      });
      room.chat.push({
        id: `c_${crypto.randomUUID().slice(0, 6)}`,
        authorId: caller.id,
        authorName: safeName,
        authorColor: caller.color,
        text: `${safeName} joined the workspace.`,
        kind: 'system',
        createdAt: new Date().toISOString(),
      });
    } else {
      existingP.lastSeenAt = Date.now();
      existingP.name = safeName;
    }
    room.updatedAt = new Date().toISOString();
    writeDb(db);
    res.json({ room: serializeRoomForCaller(room, caller.id) });
  });

  app.get('/api/collab-rooms/:roomId', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const room = (db.collabRooms || []).find((r) => r.id === req.params.roomId);
    if (!room || !canAccessRoom(room, caller.id, caller.companyId)) {
      res.status(404).json({ error: 'Workspace room not found.' });
      return;
    }
    res.json({ room: serializeRoomForCaller(room, caller.id) });
  });

  app.post('/api/collab-rooms/:roomId/mic', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { micOn?: boolean; isSpeaking?: boolean };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const room = (db.collabRooms || []).find((r) => r.id === req.params.roomId);
    if (!room || !canAccessRoom(room, caller.id, caller.companyId)) {
      res.status(404).json({ error: 'Workspace room not found.' });
      return;
    }
    const p = room.participants.find((m) => m.id === caller.id);
    if (p) {
      p.micOn = Boolean(body.micOn);
      p.isSpeaking = Boolean(body.micOn && body.isSpeaking);
      p.lastSeenAt = Date.now();
      room.updatedAt = new Date().toISOString();
      writeDb(db);
    }
    res.json({ room: serializeRoomForCaller(room, caller.id) });
  });

  app.post('/api/collab-rooms/:roomId/sync-canvas', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      title?: string;
      slides?: Record<string, unknown>[];
      myPartnerElements?: Record<string, unknown>[];
    };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const room = (db.collabRooms || []).find((r) => r.id === req.params.roomId);
    if (!room || !canAccessRoom(room, caller.id, caller.companyId)) {
      res.status(404).json({ error: 'Workspace room not found.' });
      return;
    }
    if (Array.isArray(body.myPartnerElements)) {
      room.partnerCanvases[caller.id] = body.myPartnerElements.slice(0, 80);
    }
    if (room.hostId === caller.id) {
      if (typeof body.title === 'string' && body.title.trim()) {
        room.title = body.title.trim().slice(0, 90);
      }
      if (Array.isArray(body.slides)) {
        room.slides = body.slides.slice(0, 30);
      }
    }
    room.updatedAt = new Date().toISOString();
    writeDb(db);
    res.json({ room: serializeRoomForCaller(room, caller.id) });
  });

  app.post('/api/collab-rooms/:roomId/propose', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      slideIdx?: number;
      field?: StoredCollabRoom['proposals'][number]['field'];
      targetElementId?: string;
      summary?: string;
      newValue?: unknown;
      previousValue?: unknown;
      authorLabel?: string;
    };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const room = (db.collabRooms || []).find((r) => r.id === req.params.roomId);
    if (!room || !canAccessRoom(room, caller.id, caller.companyId)) {
      res.status(404).json({ error: 'Workspace room not found.' });
      return;
    }
    const allowedFields = new Set([
      'title',
      'subtitle',
      'body',
      'theme',
      'add_note',
      'add_element',
      'edit_element',
      'delete_element',
      'slide_add',
    ]);
    if (!body.field || !allowedFields.has(body.field)) {
      res.status(400).json({ error: 'Invalid proposal type.' });
      return;
    }
    const displayAuthor =
      room.hostId === caller.id && body.authorLabel
        ? String(body.authorLabel).trim().slice(0, 50)
        : caller.name;

    const proposal = {
      id: `prop_${crypto.randomUUID().slice(0, 8)}`,
      slideIdx: Math.max(0, Math.min(29, Number(body.slideIdx) || 0)),
      authorId: caller.id,
      authorName: displayAuthor,
      field: body.field,
      targetElementId:
        typeof body.targetElementId === 'string'
          ? body.targetElementId.trim().slice(0, 80)
          : undefined,
      summary: String(body.summary || `Change ${body.field}`).trim().slice(0, 180),
      newValue: body.newValue,
      previousValue: body.previousValue,
      status: 'pending' as const,
      createdAt: new Date().toISOString(),
    };
    room.proposals.unshift(proposal);
    room.proposals = room.proposals.slice(0, 60);
    room.updatedAt = proposal.createdAt;
    writeDb(db);
    res.status(201).json({ room: serializeRoomForCaller(room, caller.id), proposal });
  });

  app.post('/api/collab-rooms/:roomId/proposals/:proposalId/decide', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { decision?: 'accept' | 'reject' };
    const decision = body.decision;
    if (decision !== 'accept' && decision !== 'reject') {
      res.status(400).json({ error: 'Decision must be accept or reject.' });
      return;
    }
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const room = (db.collabRooms || []).find((r) => r.id === req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'Workspace room not found.' });
      return;
    }
    if (room.hostId !== caller.id) {
      res.status(403).json({ error: 'Only the workspace host can accept or reject proposed changes.' });
      return;
    }
    const prop = room.proposals.find((p) => p.id === req.params.proposalId);
    if (!prop || prop.status !== 'pending') {
      res.status(404).json({ error: 'Pending proposal not found.' });
      return;
    }
    const now = new Date().toISOString();
    prop.status = decision === 'accept' ? 'accepted' : 'rejected';
    prop.decidedAt = now;
    prop.decidedBy = caller.name;

    if (decision === 'accept') {
      const idx = Math.min(Math.max(0, prop.slideIdx), Math.max(0, room.slides.length - 1));
      const slide = room.slides[idx] ? { ...room.slides[idx] } : null;
      if (slide) {
        if (prop.field === 'title' && typeof prop.newValue === 'string') {
          slide.title = prop.newValue.slice(0, 140);
          room.slides[idx] = slide;
        } else if (prop.field === 'subtitle' && typeof prop.newValue === 'string') {
          slide.subtitle = prop.newValue.slice(0, 200);
          room.slides[idx] = slide;
        } else if (prop.field === 'body' && typeof prop.newValue === 'string') {
          slide.body = prop.newValue.slice(0, 1200);
          room.slides[idx] = slide;
        } else if (prop.field === 'theme' && typeof prop.newValue === 'string') {
          slide.theme = prop.newValue;
          room.slides[idx] = slide;
        } else if ((prop.field === 'add_note' || prop.field === 'add_element') && prop.newValue && typeof prop.newValue === 'object') {
          const prevEls = Array.isArray(slide.elements) ? slide.elements : [];
          slide.elements = [...prevEls, prop.newValue].slice(0, 80);
          room.slides[idx] = slide;
        } else if (prop.field === 'edit_element' && prop.targetElementId && prop.newValue && typeof prop.newValue === 'object') {
          const prevEls = Array.isArray(slide.elements) ? (slide.elements as Record<string, unknown>[]) : [];
          const patch = prop.newValue as Record<string, unknown>;
          slide.elements = prevEls.map((el) =>
            el.id === prop.targetElementId ? { ...el, ...patch, id: el.id } : el
          );
          room.slides[idx] = slide;
        } else if (prop.field === 'delete_element' && prop.targetElementId) {
          const prevEls = Array.isArray(slide.elements) ? (slide.elements as Record<string, unknown>[]) : [];
          slide.elements = prevEls.filter((el) => el.id !== prop.targetElementId);
          room.slides[idx] = slide;
        }
      }
      if (prop.field === 'slide_add' && prop.newValue && typeof prop.newValue === 'object') {
        room.slides = [...room.slides, prop.newValue as Record<string, unknown>].slice(0, 30);
      }
      room.versions.unshift({
        id: `v_${crypto.randomUUID().slice(0, 6)}`,
        label: `Accepted: ${prop.summary.slice(0, 48)}`,
        authorName: prop.authorName,
        createdAt: now,
        slides: JSON.parse(JSON.stringify(room.slides)) as Record<string, unknown>[],
      });
      room.versions = room.versions.slice(0, 25);
    }

    room.chat.push({
      id: `c_${crypto.randomUUID().slice(0, 6)}`,
      authorId: caller.id,
      authorName: caller.name,
      authorColor: caller.color,
      text: `${decision === 'accept' ? 'Accepted' : 'Rejected'} ${prop.authorName}'s edit: ${prop.summary}`,
      kind: 'system',
      createdAt: now,
    });
    room.updatedAt = now;
    writeDb(db);
    res.json({ room: serializeRoomForCaller(room, caller.id), proposal: prop });
  });

  app.post('/api/collab-rooms/:roomId/chat', requireAuth, (req: AuthedRequest, res) => {
    const text = String((req.body || {}).text || '').trim().slice(0, 600);
    if (!text) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const room = (db.collabRooms || []).find((r) => r.id === req.params.roomId);
    if (!room || !canAccessRoom(room, caller.id, caller.companyId)) {
      res.status(404).json({ error: 'Workspace room not found.' });
      return;
    }
    room.chat.push({
      id: `c_${crypto.randomUUID().slice(0, 6)}`,
      authorId: caller.id,
      authorName: caller.name,
      authorColor: caller.color,
      text,
      kind: 'message',
      createdAt: new Date().toISOString(),
    });
    room.chat = room.chat.slice(-120);
    room.updatedAt = new Date().toISOString();
    writeDb(db);
    res.json({ room: serializeRoomForCaller(room, caller.id) });
  });

  app.post('/api/collab-rooms/:roomId/snapshot', requireAuth, (req: AuthedRequest, res) => {
    const label = String((req.body || {}).label || 'Manual Snapshot').trim().slice(0, 80);
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const room = (db.collabRooms || []).find((r) => r.id === req.params.roomId);
    if (!room || !canAccessRoom(room, caller.id, caller.companyId)) {
      res.status(404).json({ error: 'Workspace room not found.' });
      return;
    }
    room.versions.unshift({
      id: `v_${crypto.randomUUID().slice(0, 6)}`,
      label,
      authorName: caller.name,
      createdAt: new Date().toISOString(),
      slides: JSON.parse(JSON.stringify(room.slides)) as Record<string, unknown>[],
    });
    room.versions = room.versions.slice(0, 25);
    room.updatedAt = new Date().toISOString();
    writeDb(db);
    res.json({ room: serializeRoomForCaller(room, caller.id) });
  });

  app.delete('/api/collab-rooms/:roomId', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const idx = (db.collabRooms || []).findIndex((r) => r.id === req.params.roomId);
    if (idx === -1) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (db.collabRooms![idx].hostId !== caller.id) {
      res.status(403).json({ error: 'Only the host can close or delete this workspace room.' });
      return;
    }
    db.collabRooms!.splice(idx, 1);
    writeDb(db);
    res.json({ ok: true });
  });

  // ── GLOBALLY UNIQUE USERNAME ENDPOINTS ────────────────────────────────────
  app.get('/api/usernames/check', (req, res) => {
    const clean = normalizeUsername(String(req.query.username || ''));
    const excludeId = String(req.query.excludeUserId || '').trim() || undefined;
    if (!clean) {
      res.json({ valid: false, available: false, normalized: '', message: 'Enter a username (3–24 chars).' });
      return;
    }
    if (!isValidUsernameFormat(clean)) {
      res.json({
        valid: false,
        available: false,
        normalized: clean,
        message: 'Use 3–24 letters, numbers, dot, dash, or underscore.',
      });
      return;
    }
    const db = readDb();
    const taken = isUsernameTaken(db, clean, excludeId);
    res.json({
      valid: true,
      available: !taken,
      normalized: clean,
      message: taken ? 'Username already used. Please choose another.' : `@${clean} is available!`,
    });
  });

  app.get('/api/usernames/me', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const entry = Object.values(db.globalUsernames || {}).find((u) => u.userId === caller.id);
    const member = db.members.find((m) => m.id === caller.id);
    res.json({ username: entry?.username || member?.username || null });
  });

  app.post('/api/usernames/claim', requireAuth, (req: AuthedRequest, res) => {
    const raw = String((req.body as { username?: string })?.username || '');
    const clean = normalizeUsername(raw);
    if (!isValidUsernameFormat(clean)) {
      res.status(400).json({ error: 'Username must be 3–24 characters using letters, numbers, dot, dash, or underscore.' });
      return;
    }
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    if (isUsernameTaken(db, clean, caller.id)) {
      res.status(409).json({ error: 'Username already used. Please choose a different username.' });
      return;
    }
    reserveGlobalUsername(db, {
      id: caller.id,
      username: clean,
      displayName: caller.name,
      initials: caller.initials,
      color: caller.color,
    });
    const mIdx = db.members.findIndex((m) => m.id === caller.id);
    if (mIdx !== -1) db.members[mIdx].username = clean;
    writeDb(db);
    res.json({ ok: true, username: clean });
  });

  app.get('/api/usernames/search', requireAuth, (req: AuthedRequest, res) => {
    const q = normalizeUsername(String(req.query.q || ''));
    const rawQ = String(req.query.q || '').trim().toLowerCase();
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const byId = new Map<string, { userId: string; username: string; displayName: string; initials: string; color: string }>();

    for (const u of Object.values(db.globalUsernames || {})) {
      if (u.userId === caller.id) continue;
      if (
        !rawQ ||
        u.username.includes(q) ||
        u.displayName.toLowerCase().includes(rawQ)
      ) {
        byId.set(u.userId, {
          userId: u.userId,
          username: u.username,
          displayName: u.displayName,
          initials: u.initials,
          color: u.color,
        });
      }
    }

    for (const m of db.members) {
      if (m.id === caller.id || !m.username) continue;
      if (byId.has(m.id)) continue;
      const u = normalizeUsername(m.username);
      if (!rawQ || u.includes(q) || m.fullName.toLowerCase().includes(rawQ)) {
        const initials = m.fullName.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 2) || 'MB';
        byId.set(m.id, { userId: m.id, username: u, displayName: m.fullName, initials, color: m.color });
      }
    }

    res.json({ users: Array.from(byId.values()).slice(0, 12) });
  });

  // ── VERSUS MODE INVITES (NOTIFY OPPONENT → ACCEPT TO ENTER ROOM) ──────────
  app.post('/api/versus-invites', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { roomId?: string; targetUsername?: string };
    const roomId = String(body.roomId || '').trim();
    const targetUsername = normalizeUsername(body.targetUsername);
    if (!roomId || !targetUsername) {
      res.status(400).json({ error: 'Room and opponent @username are required.' });
      return;
    }

    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const room = (db.collabRooms || []).find((r) => r.id === roomId);
    if (!room) {
      res.status(404).json({ error: 'Workspace room not found.' });
      return;
    }
    if (room.hostId !== caller.id) {
      res.status(403).json({ error: 'Only the room host can send Versus invites.' });
      return;
    }

    const targetGlobal = db.globalUsernames?.[targetUsername];
    const targetMember = db.members.find((m) => normalizeUsername(m.username || '') === targetUsername);
    const targetUserId = targetGlobal?.userId || targetMember?.id || '';

    if (!targetUserId) {
      res.status(404).json({ error: `No user found with username @${targetUsername}. Ask them to claim it in Settings first.` });
      return;
    }
    if (targetUserId === caller.id) {
      res.status(400).json({ error: 'You cannot invite yourself to Versus Mode. Enter your opponent’s @username.' });
      return;
    }

    const callerGlobal = Object.values(db.globalUsernames || {}).find((u) => u.userId === caller.id);
    const callerMember = db.members.find((m) => m.id === caller.id);
    const fromUsername = callerGlobal?.username || callerMember?.username || normalizeUsername(caller.name);

    if (!Array.isArray(db.versusInvites)) db.versusInvites = [];
    // Cancel any old pending invite for this same room
    for (const old of db.versusInvites) {
      if (old.roomId === room.id && old.status === 'pending') {
        old.status = 'cancelled';
        old.respondedAt = new Date().toISOString();
      }
    }

    const invite: StoredVersusInvite = {
      id: `vi_${crypto.randomUUID().slice(0, 10)}`,
      roomId: room.id,
      roomTitle: room.title,
      inviteCode: room.inviteCode,
      fromUserId: caller.id,
      fromName: caller.name,
      fromUsername: fromUsername || 'host',
      fromColor: caller.color,
      toUserId: targetUserId,
      toUsername: targetUsername,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    db.versusInvites.unshift(invite);
    db.versusInvites = db.versusInvites.slice(0, 200);

    room.chat.push({
      id: `cm_${crypto.randomUUID().slice(0, 6)}`,
      authorId: 'system',
      authorName: 'System',
      authorColor: '#38bdf8',
      text: `Sent Versus invite to @${targetUsername}. Waiting for opponent to accept…`,
      kind: 'system',
      createdAt: new Date().toISOString(),
    });
    room.updatedAt = new Date().toISOString();
    writeDb(db);
    res.status(201).json({ invite });
  });

  app.get('/api/versus-invites/inbox', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const callerGlobal = Object.values(db.globalUsernames || {}).find((u) => u.userId === caller.id);
    const callerMember = db.members.find((m) => m.id === caller.id);
    const myUsername = normalizeUsername(callerGlobal?.username || callerMember?.username || '');

    const invites = (db.versusInvites || []).filter((inv) => {
      if (inv.status !== 'pending') return false;
      const roomExists = (db.collabRooms || []).some((r) => r.id === inv.roomId);
      if (!roomExists) return false;
      return inv.toUserId === caller.id || (Boolean(myUsername) && inv.toUsername === myUsername);
    });
    res.json({ invites });
  });

  app.get('/api/versus-invites/room/:roomId', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const invite = (db.versusInvites || []).find((inv) => inv.roomId === req.params.roomId) || null;
    res.json({ invite });
  });

  app.post('/api/versus-invites/:inviteId/respond', requireAuth, (req: AuthedRequest, res) => {
    const decision = (req.body as { decision?: string })?.decision === 'accept' ? 'accepted' : 'declined';
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const invite = (db.versusInvites || []).find((inv) => inv.id === req.params.inviteId);
    if (!invite) {
      res.status(404).json({ error: 'Invite not found.' });
      return;
    }
    const callerGlobal = Object.values(db.globalUsernames || {}).find((u) => u.userId === caller.id);
    const callerMember = db.members.find((m) => m.id === caller.id);
    const myUsername = normalizeUsername(callerGlobal?.username || callerMember?.username || '');
    if (invite.toUserId !== caller.id && (!myUsername || invite.toUsername !== myUsername)) {
      res.status(403).json({ error: 'This invite is addressed to another user.' });
      return;
    }
    if (invite.status !== 'pending') {
      res.status(409).json({ error: `This invite was already ${invite.status}.` });
      return;
    }

    invite.status = decision;
    invite.respondedAt = new Date().toISOString();

    const room = (db.collabRooms || []).find((r) => r.id === invite.roomId);
    if (room) {
      if (decision === 'accepted') {
        const exists = room.participants.some((p) => p.id === caller.id);
        if (!exists) {
          room.participants.push({
            id: caller.id,
            name: caller.name,
            initials: caller.initials,
            color: caller.color,
            role: 'participant',
            micOn: false,
            isSpeaking: false,
            lastSeenAt: Date.now(),
          });
        }
        room.chat.push({
          id: `cm_${crypto.randomUUID().slice(0, 6)}`,
          authorId: 'system',
          authorName: 'System',
          authorColor: '#10b981',
          text: `@${invite.toUsername} accepted the Versus invite and entered the room!`,
          kind: 'system',
          createdAt: new Date().toISOString(),
        });
      } else {
        room.chat.push({
          id: `cm_${crypto.randomUUID().slice(0, 6)}`,
          authorId: 'system',
          authorName: 'System',
          authorColor: '#f43f5e',
          text: `@${invite.toUsername} declined the Versus invite.`,
          kind: 'system',
          createdAt: new Date().toISOString(),
        });
      }
      room.updatedAt = new Date().toISOString();
    }

    writeDb(db);
    res.json({ invite, room: decision === 'accepted' ? room || null : null });
  });

  app.post('/api/versus-invites/:inviteId/cancel', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const invite = (db.versusInvites || []).find((inv) => inv.id === req.params.inviteId);
    if (!invite) {
      res.status(404).json({ error: 'Invite not found.' });
      return;
    }
    if (invite.fromUserId !== caller.id) {
      res.status(403).json({ error: 'Only the host can cancel this invite.' });
      return;
    }
    invite.status = 'cancelled';
    invite.respondedAt = new Date().toISOString();
    writeDb(db);
    res.json({ ok: true, invite });
  });

  // ── Company Posts Feed (same-company sharing, like ONCE per user, comments) ──
  function serializePost(p: StoredCompanyPost, callerId: string) {
    return {
      id: p.id,
      companyId: p.companyId,
      authorId: p.authorId,
      authorName: p.authorName,
      authorInitials: p.authorInitials,
      authorColor: p.authorColor,
      authorRole: p.authorRole || '',
      title: p.title,
      body: p.body,
      category: p.category,
      imageUrl: p.imageUrl,
      attachmentLabel: p.attachmentLabel,
      meetingId: p.meetingId,
      meetingProposalId: p.meetingProposalId,
      approvalStatus: p.approvalStatus,
      approvalNote: p.approvalNote,
      approvedByName: p.approvedByName,
      likeCount: Array.isArray(p.likedBy) ? p.likedBy.length : 0,
      likedByMe: Array.isArray(p.likedBy) ? p.likedBy.includes(callerId) : false,
      comments: Array.isArray(p.comments) ? p.comments : [],
      createdAt: p.createdAt,
    };
  }

  app.get('/api/posts', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const posts = (db.companyPosts || [])
      .filter((p) => p.companyId === caller.companyId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 100)
      .map((p) => serializePost(p, caller.id));
    res.json({ posts });
  });

  app.post('/api/posts', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      title?: string;
      body?: string;
      category?: string;
      imageUrl?: string;
      attachmentLabel?: string;
      meetingId?: string;
      meetingProposalId?: string;
    };
    const safeTitle = String(body.title || '').trim().slice(0, 120);
    const safeBody = String(body.body || '').trim().slice(0, 2000);
    const rawImage = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
    const safeImage =
      rawImage &&
      rawImage.length <= 2_100_000 &&
      (rawImage.startsWith('data:image/') || rawImage.startsWith('https://'))
        ? rawImage
        : undefined;
    if (!safeTitle && !safeBody && !safeImage) {
      res.status(400).json({ error: 'Write a message or attach a photo before posting.' });
      return;
    }
    const allowedCats = new Set(['update', 'workspace', 'file', 'finance', 'task', 'photo', 'proposal', 'meeting']);
    const category = (allowedCats.has(String(body.category || ''))
      ? body.category
      : safeImage
      ? 'photo'
      : 'update') as StoredCompanyPost['category'];
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const member = db.members.find((m) => m.id === caller.id);
    if (!Array.isArray(db.companyPosts)) db.companyPosts = [];
    const post: StoredCompanyPost = {
      id: `post_${crypto.randomUUID().slice(0, 10)}`,
      companyId: caller.companyId,
      authorId: caller.id,
      authorName: caller.name,
      authorInitials: caller.initials,
      authorColor: caller.color,
      authorRole: member?.role || 'Member',
      title: safeTitle,
      body: safeBody,
      category,
      imageUrl: safeImage,
      attachmentLabel: body.attachmentLabel ? String(body.attachmentLabel).trim().slice(0, 100) : undefined,
      meetingId: body.meetingId ? String(body.meetingId).slice(0, 80) : undefined,
      meetingProposalId: body.meetingProposalId ? String(body.meetingProposalId).slice(0, 80) : undefined,
      approvalStatus: category === 'proposal' ? 'pending' : undefined,
      likedBy: [],
      comments: [],
      createdAt: new Date().toISOString(),
    };
    db.companyPosts.unshift(post);
    db.companyPosts = db.companyPosts.slice(0, 500);
    writeDb(db);
    res.status(201).json({ post: serializePost(post, caller.id) });
  });

  app.post('/api/posts/:postId/decision', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { decision?: string; note?: string };
    const decision = body.decision === 'approved' ? 'approved' : body.decision === 'rejected' ? 'rejected' : null;
    if (!decision) {
      res.status(400).json({ error: 'Invalid decision.' });
      return;
    }
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const post = (db.companyPosts || []).find((p) => p.id === req.params.postId);
    if (!post || post.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    const member = db.members.find((m) => m.id === caller.id);
    const isLeader = member && (member.role === 'Founder' || member.role === 'Executive');
    const linkedMeeting = post.meetingId
      ? (db.meetings || []).find((m) => m.id === post.meetingId && m.companyId === caller.companyId)
      : undefined;
    const isChair = linkedMeeting && linkedMeeting.chairpersonId === caller.id;
    if (!isLeader && !isChair) {
      res.status(403).json({ error: 'Only the company leader or meeting Chairperson can approve or reject.' });
      return;
    }
    post.approvalStatus = decision;
    post.approvalNote = body.note ? String(body.note).trim().slice(0, 400) : undefined;
    post.approvedByName = caller.name;

    if (linkedMeeting && post.meetingProposalId) {
      const prop = linkedMeeting.proposals.find((x) => x.id === post.meetingProposalId);
      if (prop) {
        prop.status = decision === 'approved' ? 'approved' : 'declined';
        prop.chairComment = post.approvalNote;
        prop.decidedByName = caller.name;
        prop.decidedAt = new Date().toISOString();
        linkedMeeting.logs.unshift({
          id: `log_${crypto.randomUUID().slice(0, 8)}`,
          text: `${caller.name} ${decision} proposal "${prop.topic}" from Company Posts.`,
          createdAt: new Date().toISOString(),
        });
      }
    }
    writeDb(db);
    res.json({ post: serializePost(post, caller.id) });
  });

  app.post('/api/posts/:postId/like', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const post = (db.companyPosts || []).find((p) => p.id === req.params.postId);
    if (!post || post.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    if (!Array.isArray(post.likedBy)) post.likedBy = [];
    // Like strictly ONCE per user
    const alreadyLiked = post.likedBy.includes(caller.id);
    if (!alreadyLiked) {
      post.likedBy.push(caller.id);
      writeDb(db);
    }
    res.json({ post: serializePost(post, caller.id), alreadyLiked });
  });

  app.post('/api/posts/:postId/comments', requireAuth, (req: AuthedRequest, res) => {
    const text = String((req.body || {}).text || '').trim().slice(0, 800);
    if (!text) {
      res.status(400).json({ error: 'Write a comment first.' });
      return;
    }
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const post = (db.companyPosts || []).find((p) => p.id === req.params.postId);
    if (!post || post.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    if (!Array.isArray(post.comments)) post.comments = [];
    post.comments.push({
      id: `cmt_${crypto.randomUUID().slice(0, 8)}`,
      authorId: caller.id,
      authorName: caller.name,
      authorInitials: caller.initials,
      authorColor: caller.color,
      text,
      createdAt: new Date().toISOString(),
    });
    post.comments = post.comments.slice(-200);
    writeDb(db);
    res.status(201).json({ post: serializePost(post, caller.id) });
  });

  app.delete('/api/posts/:postId', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const idx = (db.companyPosts || []).findIndex((p) => p.id === req.params.postId);
    if (idx === -1) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    const post = db.companyPosts![idx];
    if (post.companyId !== caller.companyId) {
      res.status(403).json({ error: 'Not allowed to delete this post.' });
      return;
    }
    const member = db.members.find((m) => m.id === caller.id);
    const isAdmin = member && (member.role === 'Founder' || member.role === 'Executive');
    if (post.authorId !== caller.id && !isAdmin) {
      res.status(403).json({ error: 'Only the author or a company leader can delete this post.' });
      return;
    }
    db.companyPosts!.splice(idx, 1);
    writeDb(db);
    res.json({ ok: true });
  });

  // ── Meetings & Governance APIs (Role-gated Secretary/Chairperson Codes + Real Chairperson Reclaim) ──
  const DEFAULT_MEETING_ORDER: StoredMeetingSectionKey[] = [
    'agenda',
    'attendance',
    'discussion',
    'proposals',
    'decisions',
    'actions',
  ];
  const MEETING_CODE_TTL_MS = 3 * 60 * 1000; // 3 minutes for unclaimed Secretary/Chairperson codes

  function generateSixDigits(): string {
    return String(crypto.randomInt(100000, 1000000));
  }

  function hashMeetingSecret(secret: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(secret, salt, 32).toString('hex');
    return `${salt}:${derived}`;
  }

  function verifyMeetingSecret(secret: string, stored: string | null): boolean {
    if (!stored || !secret) return false;
    const parts = stored.split(':');
    if (parts.length !== 2) return false;
    try {
      const expected = Buffer.from(parts[1], 'hex');
      const actual = crypto.scryptSync(secret, parts[0], 32);
      if (expected.length !== actual.length) return false;
      return crypto.timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }

  function serializeMeetingSummary(m: StoredMeeting, callerId: string) {
    const me = m.participants.find((p) => p.id === callerId);
    return {
      id: m.id,
      companyId: m.companyId,
      title: m.title,
      meetingCode: m.meetingCode,
      creatorId: m.creatorId,
      creatorName: m.creatorName,
      participantCount: m.participants.length,
      hasChairperson: Boolean(m.chairpersonId),
      hasSecretary: Boolean(m.secretaryId),
      chairpersonIsTemporary: Boolean(m.chairpersonIsTemporary),
      secretaryIsTemporary: Boolean(m.secretaryIsTemporary),
      myRole: me?.role || null,
      pendingProposalCount: m.proposals.filter((p) => p.status === 'pending').length,
      agendaLocked: Boolean(m.agendaLocked),
      createdAt: m.createdAt,
    };
  }

  function serializeMeeting(m: StoredMeeting, callerId: string) {
    const me = m.participants.find((p) => p.id === callerId);
    return {
      id: m.id,
      companyId: m.companyId,
      title: m.title,
      meetingCode: m.meetingCode,
      creatorId: m.creatorId,
      creatorName: m.creatorName,
      chairpersonId: m.chairpersonId,
      chairpersonName: m.chairpersonName,
      chairpersonIsTemporary: Boolean(m.chairpersonIsTemporary),
      realChairpersonNumberSet: Boolean(m.realChairpersonHash),
      secretaryId: m.secretaryId,
      secretaryName: m.secretaryName,
      secretaryIsTemporary: Boolean(m.secretaryIsTemporary),
      chairCodeExpiresAt: m.chairCodeExpiresAt,
      secCodeExpiresAt: m.secCodeExpiresAt,
      agendaLocked: Boolean(m.agendaLocked),
      participants: m.participants,
      agenda: m.agenda,
      attendance: m.attendance,
      discussions: m.discussions,
      proposals: m.proposals,
      actions: m.actions,
      sectionOrder:
        Array.isArray(m.sectionOrder) && m.sectionOrder.length === DEFAULT_MEETING_ORDER.length
          ? m.sectionOrder
          : DEFAULT_MEETING_ORDER,
      activeElection: m.activeElection,
      logs: m.logs.slice(0, 40),
      myRole: me?.role || null,
      createdAt: m.createdAt,
    };
  }

  function ensureMeetingParticipant(
    m: StoredMeeting,
    caller: { id: string; name: string; initials: string; color: string },
    role: StoredMeetingRole,
    opts?: { isTemporaryRole?: boolean; isRealChairperson?: boolean }
  ) {
    const now = Date.now();
    const existing = m.participants.find((p) => p.id === caller.id);
    if (existing) {
      existing.role = role;
      existing.lastSeenAt = now;
      if (typeof opts?.isTemporaryRole === 'boolean') existing.isTemporaryRole = opts.isTemporaryRole;
      if (typeof opts?.isRealChairperson === 'boolean') existing.isRealChairperson = opts.isRealChairperson;
    } else {
      m.participants.push({
        id: caller.id,
        name: caller.name,
        initials: caller.initials,
        color: caller.color,
        role,
        isTemporaryRole: opts?.isTemporaryRole,
        isRealChairperson: opts?.isRealChairperson,
        joinedAt: new Date().toISOString(),
        lastSeenAt: now,
      });
    }
    if (!m.attendance.some((a) => a.id === caller.id)) {
      m.attendance.push({
        id: caller.id,
        name: caller.name,
        status: 'present',
        markedAt: new Date().toISOString(),
      });
    }
  }

  function addMeetingLog(m: StoredMeeting, text: string) {
    m.logs.unshift({
      id: `log_${crypto.randomUUID().slice(0, 8)}`,
      text,
      createdAt: new Date().toISOString(),
    });
    m.logs = m.logs.slice(0, 60);
  }

  app.get('/api/meetings', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meetings = (db.meetings || [])
      .filter((m) => m.companyId === caller.companyId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((m) => serializeMeetingSummary(m, caller.id));
    res.json({ meetings });
  });

  app.post('/api/meetings', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      title?: string;
      realChairpersonNumber?: string;
      joinAs?: StoredMeetingRole;
    };
    const title = String(body.title || '').trim().slice(0, 120) || 'Team Strategy Meeting';
    const realNum = String(body.realChairpersonNumber || '').trim().slice(0, 32);
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    if (!Array.isArray(db.meetings)) db.meetings = [];

    const meetingCode = generateSixDigits();
    const chairCode = generateSixDigits();
    const secCode = generateSixDigits();
    const now = Date.now();
    const meeting: StoredMeeting = {
      id: `mtg_${crypto.randomUUID().slice(0, 10)}`,
      companyId: caller.companyId,
      title,
      meetingCode,
      creatorId: caller.id,
      creatorName: caller.name,
      chairpersonId: body.joinAs === 'chairperson' ? caller.id : null,
      chairpersonName: body.joinAs === 'chairperson' ? caller.name : null,
      chairpersonIsTemporary: false,
      realChairpersonHash: realNum ? hashMeetingSecret(realNum) : null,
      secretaryId: body.joinAs === 'secretary' ? caller.id : null,
      secretaryName: body.joinAs === 'secretary' ? caller.name : null,
      secretaryIsTemporary: false,
      chairCodeHash: hashMeetingSecret(chairCode),
      chairCodeExpiresAt: now + MEETING_CODE_TTL_MS,
      secCodeHash: hashMeetingSecret(secCode),
      secCodeExpiresAt: now + MEETING_CODE_TTL_MS,
      agendaLocked: false,
      participants: [],
      agenda: [
        {
          id: `ag_${crypto.randomUUID().slice(0, 6)}`,
          title: 'Opening & Welcome',
          notes: 'Confirm attendance and review today’s meeting goals.',
          durationMins: 10,
          status: 'upcoming',
          addedBy: caller.name,
        },
      ],
      attendance: [],
      discussions: [],
      proposals: [],
      actions: [],
      sectionOrder: [...DEFAULT_MEETING_ORDER],
      activeElection: null,
      logs: [],
      createdAt: new Date().toISOString(),
    };

    const initialRole: StoredMeetingRole =
      body.joinAs === 'chairperson' || body.joinAs === 'secretary' ? body.joinAs : 'participant';
    ensureMeetingParticipant(meeting, caller, initialRole, {
      isRealChairperson: initialRole === 'chairperson' && Boolean(realNum),
    });
    addMeetingLog(meeting, `${caller.name} created meeting "${title}" (ID: ${meetingCode}).`);
    db.meetings.unshift(meeting);
    db.meetings = db.meetings.slice(0, 100);
    writeDb(db);

    res.status(201).json({
      meeting: serializeMeeting(meeting, caller.id),
      generatedCodes: {
        meetingCode,
        chairpersonCode: chairCode,
        secretaryCode: secCode,
        expiresInSeconds: 180,
      },
    });
  });

  app.get('/api/meetings/my-role-codes', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const now = Date.now();
    const callerUsername = normalizeUsername(
      db.members.find((m) => m.id === caller.id)?.username || ''
    );
    const list = (db.meetingCodeInvites || [])
      .filter((inv) => {
        if (inv.toUserId === caller.id) return true;
        if (callerUsername && inv.toUsername && normalizeUsername(inv.toUsername) === callerUsername) {
          return true;
        }
        return false;
      })
      .map((inv) => {
        const expired = inv.status === 'active' && now > inv.expiresAt;
        const effectiveStatus: 'active' | 'used' | 'expired' = inv.usedAt
          ? 'used'
          : expired
          ? 'expired'
          : inv.status;
        return {
          id: inv.id,
          meetingId: inv.meetingId,
          meetingTitle: inv.meetingTitle,
          meetingCode: inv.meetingCode,
          fromName: inv.fromName,
          role: inv.role,
          code: effectiveStatus === 'active' ? inv.code : '',
          expiresAt: inv.expiresAt,
          expiresInSeconds: effectiveStatus === 'active' ? Math.max(0, Math.round((inv.expiresAt - now) / 1000)) : 0,
          createdAt: inv.createdAt,
          status: effectiveStatus,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 20);
    res.json({ invites: list });
  });

  app.get('/api/meetings/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.activeElection && meeting.activeElection.status === 'active' && Date.now() > meeting.activeElection.endsAt) {
      meeting.activeElection.status = 'expired';
      writeDb(db);
    }
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/join', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      meetingId?: string;
      meetingCode?: string;
      role?: StoredMeetingRole;
      roleCode?: string;
      realChairpersonNumber?: string;
    };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const cleanCode = String(body.meetingCode || '').replace(/\D+/g, '');
    const meeting = (db.meetings || []).find(
      (m) =>
        m.companyId === caller.companyId &&
        ((body.meetingId && m.id === body.meetingId) || (cleanCode && m.meetingCode === cleanCode))
    );
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found. Check the 6-digit meeting code and try again.' });
      return;
    }

    const requestedRole: StoredMeetingRole =
      body.role === 'chairperson' || body.role === 'secretary' ? body.role : 'participant';

    if (requestedRole === 'participant') {
      // NB: Regular users NEVER need a code to join!
      const existing = meeting.participants.find((p) => p.id === caller.id);
      const keepRole = existing ? existing.role : 'participant';
      ensureMeetingParticipant(meeting, caller, keepRole);
      addMeetingLog(meeting, `${caller.name} entered the meeting.`);
      writeDb(db);
      res.json({ meeting: serializeMeeting(meeting, caller.id) });
      return;
    }

    if (requestedRole === 'secretary') {
      const code = String(body.roleCode || '').replace(/\D+/g, '');
      const alreadySec = meeting.secretaryId === caller.id;
      if (!alreadySec) {
        if (!code || !meeting.secCodeHash) {
          res.status(403).json({ error: 'Enter the 6-digit Secretary Access Code to unlock Secretary Mode.' });
          return;
        }
        if (meeting.secCodeExpiresAt && Date.now() > meeting.secCodeExpiresAt) {
          res.status(403).json({ error: 'This Secretary code expired after 3 minutes. Ask the Chairperson or creator to issue a new code.' });
          return;
        }
        if (!verifyMeetingSecret(code, meeting.secCodeHash)) {
          res.status(403).json({ error: 'Invalid Secretary Access Code.' });
          return;
        }
        // Demote previous secretary if another member held it
        if (meeting.secretaryId && meeting.secretaryId !== caller.id) {
          const prev = meeting.participants.find((p) => p.id === meeting.secretaryId);
          if (prev && prev.role === 'secretary') prev.role = 'participant';
        }
        meeting.secretaryId = caller.id;
        meeting.secretaryName = caller.name;
        meeting.secretaryIsTemporary = false;
        meeting.secCodeHash = null;
        meeting.secCodeExpiresAt = null;
        for (const inv of db.meetingCodeInvites || []) {
          if (inv.meetingId === meeting.id && inv.role === 'secretary' && inv.code === code && inv.status === 'active') {
            inv.status = 'used';
            inv.usedAt = new Date().toISOString();
          }
        }
        addMeetingLog(meeting, `${caller.name} verified Secretary code and activated Secretary Mode.`);
      }
      ensureMeetingParticipant(meeting, caller, 'secretary', { isTemporaryRole: false });
      writeDb(db);
      res.json({ meeting: serializeMeeting(meeting, caller.id) });
      return;
    }

    // requestedRole === 'chairperson'
    const chairCode = String(body.roleCode || '').replace(/\D+/g, '');
    const realNum = String(body.realChairpersonNumber || '').trim();
    const alreadyChair = meeting.chairpersonId === caller.id;
    let verifiedByRealNum = false;
    if (!alreadyChair) {
      if (realNum && meeting.realChairpersonHash && verifyMeetingSecret(realNum, meeting.realChairpersonHash)) {
        verifiedByRealNum = true;
      } else if (chairCode && meeting.chairCodeHash) {
        if (meeting.chairCodeExpiresAt && Date.now() > meeting.chairCodeExpiresAt) {
          res.status(403).json({ error: 'This Chairperson code expired after 3 minutes. Request a new code or enter your Real Chairperson Number.' });
          return;
        }
        if (!verifyMeetingSecret(chairCode, meeting.chairCodeHash)) {
          res.status(403).json({ error: 'Invalid Chairperson Access Code.' });
          return;
        }
        meeting.chairCodeHash = null;
        meeting.chairCodeExpiresAt = null;
        for (const inv of db.meetingCodeInvites || []) {
          if (inv.meetingId === meeting.id && inv.role === 'chairperson' && inv.code === chairCode && inv.status === 'active') {
            inv.status = 'used';
            inv.usedAt = new Date().toISOString();
          }
        }
      } else {
        res.status(403).json({ error: 'Enter the 6-digit Chairperson Code or your registered Chairperson Secret Number.' });
        return;
      }
      if (meeting.chairpersonId && meeting.chairpersonId !== caller.id) {
        const prev = meeting.participants.find((p) => p.id === meeting.chairpersonId);
        if (prev && prev.role === 'chairperson') {
          prev.role = 'participant';
          prev.isTemporaryRole = false;
          prev.isRealChairperson = false;
        }
        addMeetingLog(
          meeting,
          verifiedByRealNum
            ? `Real Chairperson ${caller.name} verified their number and reclaimed the seat. Previous temporary holder was moved back to Participant.`
            : `${caller.name} verified the Chairperson code.`
        );
      } else {
        addMeetingLog(meeting, `${caller.name} entered as Chairperson.`);
      }
      meeting.chairpersonId = caller.id;
      meeting.chairpersonName = caller.name;
      meeting.chairpersonIsTemporary = false;
    }
    ensureMeetingParticipant(meeting, caller, 'chairperson', {
      isTemporaryRole: false,
      isRealChairperson: verifiedByRealNum || alreadyChair,
    });
    writeDb(db);
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/:id/regenerate-codes', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const isCreator = meeting.creatorId === caller.id;
    const isChair = meeting.chairpersonId === caller.id;
    if (!isCreator && !isChair) {
      res.status(403).json({ error: 'Only the meeting creator or Chairperson can issue new access codes.' });
      return;
    }
    const chairCode = generateSixDigits();
    const secCode = generateSixDigits();
    const now = Date.now();
    meeting.chairCodeHash = hashMeetingSecret(chairCode);
    meeting.chairCodeExpiresAt = now + MEETING_CODE_TTL_MS;
    meeting.secCodeHash = hashMeetingSecret(secCode);
    meeting.secCodeExpiresAt = now + MEETING_CODE_TTL_MS;
    addMeetingLog(meeting, `${caller.name} issued fresh 3-minute Secretary & Chairperson codes.`);
    writeDb(db);
    res.json({
      meeting: serializeMeeting(meeting, caller.id),
      generatedCodes: {
        meetingCode: meeting.meetingCode,
        chairpersonCode: chairCode,
        secretaryCode: secCode,
        expiresInSeconds: 180,
      },
    });
  });

  app.post('/api/meetings/:id/send-role-code', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      targetUserId?: string;
      targetUsername?: string;
      role?: 'secretary' | 'chairperson';
    };
    const targetRole = body.role === 'chairperson' ? 'chairperson' : 'secretary';
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const isCreator = meeting.creatorId === caller.id;
    const isChair = meeting.chairpersonId === caller.id;
    if (!isCreator && !isChair) {
      res.status(403).json({ error: 'Only the meeting creator or Chairperson can send role codes.' });
      return;
    }

    const cleanUsername = normalizeUsername(body.targetUsername || '');
    const rawUserId = String(body.targetUserId || '').trim();
    let targetId = '';
    let targetName = '';
    let targetUsername = '';

    if (rawUserId) {
      const m = db.members.find((x) => x.id === rawUserId);
      if (m) {
        targetId = m.id;
        targetName = m.fullName;
        targetUsername = m.username ? normalizeUsername(m.username) : '';
      }
    }
    if (!targetId && cleanUsername) {
      const g = (db.globalUsernames || {})[cleanUsername];
      if (g) {
        targetId = g.userId;
        targetName = g.displayName;
        targetUsername = g.username;
      } else {
        const m = db.members.find((x) => x.username && normalizeUsername(x.username) === cleanUsername);
        if (m) {
          targetId = m.id;
          targetName = m.fullName;
          targetUsername = cleanUsername;
        }
      }
    }
    if (!targetId) {
      res.status(404).json({ error: 'No user found with that username or member selection.' });
      return;
    }

    const code = generateSixDigits();
    const now = Date.now();
    const expiresAt = now + MEETING_CODE_TTL_MS;
    if (targetRole === 'secretary') {
      meeting.secCodeHash = hashMeetingSecret(code);
      meeting.secCodeExpiresAt = expiresAt;
    } else {
      meeting.chairCodeHash = hashMeetingSecret(code);
      meeting.chairCodeExpiresAt = expiresAt;
    }

    if (!Array.isArray(db.meetingCodeInvites)) db.meetingCodeInvites = [];
    // Expire previous active codes sent for this meeting+role
    for (const prev of db.meetingCodeInvites) {
      if (prev.meetingId === meeting.id && prev.role === targetRole && prev.status === 'active') {
        prev.status = 'expired';
      }
    }
    const invite: StoredMeetingRoleCodeInvite = {
      id: `mci_${crypto.randomUUID().slice(0, 10)}`,
      companyId: meeting.companyId,
      meetingId: meeting.id,
      meetingTitle: meeting.title,
      meetingCode: meeting.meetingCode,
      fromUserId: caller.id,
      fromName: caller.name,
      toUserId: targetId,
      toUsername: targetUsername || undefined,
      toName: targetName,
      role: targetRole,
      code,
      expiresAt,
      createdAt: new Date().toISOString(),
      status: 'active',
    };
    db.meetingCodeInvites.unshift(invite);
    db.meetingCodeInvites = db.meetingCodeInvites.slice(0, 200);
    addMeetingLog(
      meeting,
      `${caller.name} sent a 3-minute ${targetRole} code directly to ${targetName}${targetUsername ? ` (@${targetUsername})` : ''}.`
    );
    writeDb(db);

    res.status(201).json({
      ok: true,
      meeting: serializeMeeting(meeting, caller.id),
      sentTo: {
        name: targetName,
        username: targetUsername || undefined,
        role: targetRole,
        code,
        expiresInSeconds: 180,
      },
    });
  });

  app.post('/api/meetings/:id/recovery', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      action?: 'claim_chairperson' | 'step_in_secretary' | 'start_election' | 'vote_election' | 'reclaim_chairperson';
      targetRole?: 'chairperson' | 'secretary';
      vote?: 'yes' | 'no';
      realChairpersonNumber?: string;
    };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    if (body.action === 'reclaim_chairperson') {
      const secretNum = String(body.realChairpersonNumber || '').trim();
      if (!meeting.realChairpersonHash) {
        res.status(400).json({ error: 'No Real Chairperson Number was registered for this meeting.' });
        return;
      }
      if (!verifyMeetingSecret(secretNum, meeting.realChairpersonHash)) {
        res.status(403).json({ error: 'That number does not match the registered Real Chairperson Number.' });
        return;
      }
      const prevChairName = meeting.chairpersonName;
      if (meeting.chairpersonId && meeting.chairpersonId !== caller.id) {
        const prev = meeting.participants.find((p) => p.id === meeting.chairpersonId);
        if (prev) {
          prev.role = 'participant';
          prev.isTemporaryRole = false;
          prev.isRealChairperson = false;
        }
      }
      meeting.chairpersonId = caller.id;
      meeting.chairpersonName = caller.name;
      meeting.chairpersonIsTemporary = false;
      ensureMeetingParticipant(meeting, caller, 'chairperson', {
        isTemporaryRole: false,
        isRealChairperson: true,
      });
      addMeetingLog(
        meeting,
        prevChairName && prevChairName !== caller.name
          ? `Real Chairperson ${caller.name} reclaimed control! Temporary holder ${prevChairName} was automatically removed back to Participant.`
          : `Real Chairperson ${caller.name} reclaimed control.`
      );
      writeDb(db);
      res.json({ meeting: serializeMeeting(meeting, caller.id) });
      return;
    }

    if (body.action === 'claim_chairperson') {
      if (meeting.chairpersonId && !meeting.chairpersonIsTemporary && meeting.chairpersonId !== caller.id) {
        res.status(409).json({ error: `${meeting.chairpersonName} is already active as Chairperson.` });
        return;
      }
      if (meeting.chairpersonId && meeting.chairpersonId !== caller.id) {
        const prev = meeting.participants.find((p) => p.id === meeting.chairpersonId);
        if (prev) prev.role = 'participant';
      }
      meeting.chairpersonId = caller.id;
      meeting.chairpersonName = caller.name;
      meeting.chairpersonIsTemporary = true;
      ensureMeetingParticipant(meeting, caller, 'chairperson', { isTemporaryRole: true });
      addMeetingLog(meeting, `${caller.name} temporarily claimed the Chairperson role (auto-removed if real Chairperson enters their number).`);
      writeDb(db);
      res.json({ meeting: serializeMeeting(meeting, caller.id) });
      return;
    }

    if (body.action === 'step_in_secretary') {
      if (meeting.secretaryId && !meeting.secretaryIsTemporary && meeting.secretaryId !== caller.id) {
        res.status(409).json({ error: `${meeting.secretaryName} is already active as Secretary.` });
        return;
      }
      if (meeting.secretaryId && meeting.secretaryId !== caller.id) {
        const prev = meeting.participants.find((p) => p.id === meeting.secretaryId);
        if (prev) prev.role = 'participant';
      }
      meeting.secretaryId = caller.id;
      meeting.secretaryName = caller.name;
      meeting.secretaryIsTemporary = true;
      ensureMeetingParticipant(meeting, caller, 'secretary', { isTemporaryRole: true });
      addMeetingLog(meeting, `${caller.name} stepped in as temporary Secretary.`);
      writeDb(db);
      res.json({ meeting: serializeMeeting(meeting, caller.id) });
      return;
    }

    if (body.action === 'start_election') {
      const targetRole = body.targetRole === 'secretary' ? 'secretary' : 'chairperson';
      meeting.activeElection = {
        id: `el_${crypto.randomUUID().slice(0, 8)}`,
        targetRole,
        candidateId: caller.id,
        candidateName: caller.name,
        startedAt: Date.now(),
        endsAt: Date.now() + 60_000,
        votes: { [caller.id]: 'yes' },
        status: 'active',
      };
      addMeetingLog(meeting, `60-second vote started to elect ${caller.name} as ${targetRole}.`);
      writeDb(db);
      res.json({ meeting: serializeMeeting(meeting, caller.id) });
      return;
    }

    if (body.action === 'vote_election' && meeting.activeElection) {
      const el = meeting.activeElection;
      if (el.status !== 'active' || Date.now() > el.endsAt) {
        el.status = 'expired';
        writeDb(db);
        res.status(400).json({ error: 'This election vote has ended.' });
        return;
      }
      el.votes[caller.id] = body.vote === 'no' ? 'no' : 'yes';
      const yesCount = Object.values(el.votes).filter((v) => v === 'yes').length;
      const needed = Math.max(1, Math.ceil(meeting.participants.length / 2));
      if (yesCount >= needed) {
        el.status = 'passed';
        const candidate = meeting.participants.find((p) => p.id === el.candidateId);
        if (el.targetRole === 'chairperson') {
          if (meeting.chairpersonId && meeting.chairpersonId !== el.candidateId) {
            const prev = meeting.participants.find((p) => p.id === meeting.chairpersonId);
            if (prev) prev.role = 'participant';
          }
          meeting.chairpersonId = el.candidateId;
          meeting.chairpersonName = el.candidateName;
          meeting.chairpersonIsTemporary = true;
          if (candidate) {
            candidate.role = 'chairperson';
            candidate.isTemporaryRole = true;
          }
        } else {
          if (meeting.secretaryId && meeting.secretaryId !== el.candidateId) {
            const prev = meeting.participants.find((p) => p.id === meeting.secretaryId);
            if (prev) prev.role = 'participant';
          }
          meeting.secretaryId = el.candidateId;
          meeting.secretaryName = el.candidateName;
          meeting.secretaryIsTemporary = true;
          if (candidate) {
            candidate.role = 'secretary';
            candidate.isTemporaryRole = true;
          }
        }
        addMeetingLog(meeting, `${el.candidateName} was elected temporary ${el.targetRole}!`);
      }
      writeDb(db);
      res.json({ meeting: serializeMeeting(meeting, caller.id) });
      return;
    }

    res.status(400).json({ error: 'Invalid recovery action.' });
  });

  app.post('/api/meetings/:id/appoint-secretary', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { memberId?: string; proposalId?: string };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.chairpersonId !== caller.id && meeting.creatorId !== caller.id) {
      res.status(403).json({ error: 'Only the Chairperson can appoint the Secretary.' });
      return;
    }
    const target =
      meeting.participants.find((p) => p.id === body.memberId) ||
      meeting.participants.find((p) => p.id !== caller.id);
    if (!target) {
      res.status(404).json({ error: 'Select a participant to appoint as Secretary.' });
      return;
    }
    if (meeting.secretaryId && meeting.secretaryId !== target.id) {
      const prev = meeting.participants.find((p) => p.id === meeting.secretaryId);
      if (prev && prev.role === 'secretary') prev.role = 'participant';
    }
    meeting.secretaryId = target.id;
    meeting.secretaryName = target.name;
    meeting.secretaryIsTemporary = false;
    target.role = 'secretary';
    target.isTemporaryRole = false;
    if (body.proposalId) {
      const prop = meeting.proposals.find((p) => p.id === body.proposalId);
      if (prop) {
        prop.appointedSecretaryId = target.id;
        prop.appointedSecretaryName = target.name;
      }
    }
    addMeetingLog(meeting, `Chairperson ${caller.name} appointed ${target.name} as Secretary.`);
    writeDb(db);
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/:id/agenda', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      op: 'add' | 'update' | 'delete' | 'lock';
      id?: string;
      title?: string;
      notes?: string;
      durationMins?: number;
      status?: 'upcoming' | 'discussing' | 'done';
      locked?: boolean;
    };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.secretaryId !== caller.id && meeting.chairpersonId !== caller.id) {
      res.status(403).json({ error: 'Only the Secretary or Chairperson can edit the Agenda.' });
      return;
    }
    if (body.op === 'lock') {
      if (meeting.chairpersonId !== caller.id) {
        res.status(403).json({ error: 'Only the Chairperson can lock or unlock the Agenda.' });
        return;
      }
      meeting.agendaLocked = Boolean(body.locked);
      addMeetingLog(meeting, `${caller.name} ${meeting.agendaLocked ? 'locked' : 'unlocked'} the agenda.`);
    } else if (body.op === 'add') {
      meeting.agenda.push({
        id: `ag_${crypto.randomUUID().slice(0, 8)}`,
        title: String(body.title || '').trim().slice(0, 140) || 'New Agenda Item',
        notes: String(body.notes || '').trim().slice(0, 1500),
        durationMins: Math.max(1, Math.min(240, Number(body.durationMins) || 10)),
        status: 'upcoming',
        addedBy: caller.name,
      });
    } else if (body.op === 'update' && body.id) {
      const item = meeting.agenda.find((a) => a.id === body.id);
      if (item) {
        if (typeof body.title === 'string') item.title = body.title.trim().slice(0, 140);
        if (typeof body.notes === 'string') item.notes = body.notes.trim().slice(0, 1500);
        if (typeof body.durationMins === 'number') item.durationMins = Math.max(1, Math.min(240, body.durationMins));
        if (body.status) item.status = body.status;
      }
    } else if (body.op === 'delete' && body.id) {
      meeting.agenda = meeting.agenda.filter((a) => a.id !== body.id);
    }
    writeDb(db);
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/:id/attendance', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      op: 'upsert' | 'delete';
      id?: string;
      name?: string;
      status?: 'present' | 'late' | 'absent' | 'excused';
      note?: string;
    };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.secretaryId !== caller.id && meeting.chairpersonId !== caller.id) {
      res.status(403).json({ error: 'Only the Secretary or Chairperson can update Attendance.' });
      return;
    }
    if (body.op === 'delete' && body.id) {
      meeting.attendance = meeting.attendance.filter((a) => a.id !== body.id);
    } else if (body.op === 'upsert') {
      const id = body.id || `att_${crypto.randomUUID().slice(0, 8)}`;
      const existing = meeting.attendance.find((a) => a.id === id);
      const validStatus =
        body.status === 'late' || body.status === 'absent' || body.status === 'excused'
          ? body.status
          : 'present';
      if (existing) {
        existing.status = validStatus;
        if (typeof body.note === 'string') existing.note = body.note.slice(0, 200);
        existing.markedAt = new Date().toISOString();
      } else {
        meeting.attendance.push({
          id,
          name: String(body.name || 'Guest Attendee').trim().slice(0, 80),
          status: validStatus,
          note: body.note ? String(body.note).slice(0, 200) : undefined,
          markedAt: new Date().toISOString(),
        });
      }
    }
    writeDb(db);
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/:id/discussions', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      op?: 'add' | 'delete';
      id?: string;
      speaker?: string;
      text?: string;
      kind?: 'note' | 'voice' | 'photo' | 'transcript';
      audioDataUrl?: string;
      photoDataUrl?: string;
    };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (body.op === 'delete' && body.id) {
      if (meeting.secretaryId !== caller.id && meeting.chairpersonId !== caller.id) {
        res.status(403).json({ error: 'Only the Secretary or Chairperson can delete discussion entries.' });
        return;
      }
      meeting.discussions = meeting.discussions.filter((d) => d.id !== body.id);
    } else {
      const safeAudio =
        typeof body.audioDataUrl === 'string' && body.audioDataUrl.startsWith('data:audio/') && body.audioDataUrl.length <= 2_200_000
          ? body.audioDataUrl
          : undefined;
      const safePhoto =
        typeof body.photoDataUrl === 'string' && body.photoDataUrl.startsWith('data:image/') && body.photoDataUrl.length <= 2_100_000
          ? body.photoDataUrl
          : undefined;
      const text = String(body.text || '').trim().slice(0, 2000);
      if (!text && !safeAudio && !safePhoto) {
        res.status(400).json({ error: 'Enter discussion notes or attach media first.' });
        return;
      }
      meeting.discussions.unshift({
        id: `disc_${crypto.randomUUID().slice(0, 8)}`,
        speaker: String(body.speaker || caller.name).trim().slice(0, 80),
        text,
        audioDataUrl: safeAudio,
        photoDataUrl: safePhoto,
        kind: body.kind || (safeAudio ? 'voice' : safePhoto ? 'photo' : 'note'),
        createdAt: new Date().toISOString(),
      });
      meeting.discussions = meeting.discussions.slice(0, 200);
    }
    writeDb(db);
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/:id/proposals', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      topic?: string;
      proposedByName?: string;
      details?: string;
      keyActions?: string;
      responsiblePerson?: string;
      targetDate?: string;
      attachmentName?: string;
      audioMemoDataUrl?: string;
      alsoPostToCompany?: boolean;
    };
    const topic = String(body.topic || '').trim().slice(0, 140);
    const details = String(body.details || '').trim().slice(0, 2000);
    if (!topic) {
      res.status(400).json({ error: 'Enter a proposal topic first.' });
      return;
    }
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const safeAudio =
      typeof body.audioMemoDataUrl === 'string' &&
      body.audioMemoDataUrl.startsWith('data:audio/') &&
      body.audioMemoDataUrl.length <= 2_200_000
        ? body.audioMemoDataUrl
        : undefined;
    const prop = {
      id: `prop_${crypto.randomUUID().slice(0, 8)}`,
      topic,
      proposedById: caller.id,
      proposedByName: String(body.proposedByName || caller.name).trim().slice(0, 80),
      details,
      keyActions: String(body.keyActions || '').trim().slice(0, 800),
      responsiblePerson: String(body.responsiblePerson || caller.name).trim().slice(0, 80),
      targetDate: String(body.targetDate || '').trim().slice(0, 40),
      attachmentName: body.attachmentName ? String(body.attachmentName).trim().slice(0, 120) : undefined,
      audioMemoDataUrl: safeAudio,
      votes: { [caller.id]: 'agree' as const },
      status: 'pending' as const,
      createdAt: new Date().toISOString(),
    };
    meeting.proposals.unshift(prop);
    addMeetingLog(meeting, `${prop.proposedByName} posted proposal "${topic}" for voting & Chairperson approval.`);

    // Optionally publish straight to Company Posts so everyone in the same company sees it & owner can approve/reject!
    if (body.alsoPostToCompany !== false) {
      if (!Array.isArray(db.companyPosts)) db.companyPosts = [];
      const member = db.members.find((m) => m.id === caller.id);
      db.companyPosts.unshift({
        id: `post_${crypto.randomUUID().slice(0, 10)}`,
        companyId: caller.companyId,
        authorId: caller.id,
        authorName: caller.name,
        authorInitials: caller.initials,
        authorColor: caller.color,
        authorRole: member?.role || 'Member',
        title: `Proposal: ${topic}`,
        body: `${details}${prop.keyActions ? `\n\nKey Actions: ${prop.keyActions}` : ''}${prop.responsiblePerson ? `\nLead: ${prop.responsiblePerson}` : ''}${prop.targetDate ? ` · Target: ${prop.targetDate}` : ''}`,
        category: 'proposal',
        attachmentLabel: `Meeting: ${meeting.title}`,
        meetingId: meeting.id,
        meetingProposalId: prop.id,
        approvalStatus: 'pending',
        likedBy: [],
        comments: [],
        createdAt: new Date().toISOString(),
      });
    }
    writeDb(db);
    res.status(201).json({ meeting: serializeMeeting(meeting, caller.id), proposal: prop });
  });

  app.post('/api/meetings/:id/proposals/:propId/vote', requireAuth, (req: AuthedRequest, res) => {
    const choice = (req.body || {}).vote;
    const valid = choice === 'disagree' ? 'disagree' : choice === 'neutral' ? 'neutral' : 'agree';
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const prop = meeting.proposals.find((p) => p.id === req.params.propId);
    if (!prop) {
      res.status(404).json({ error: 'Proposal not found.' });
      return;
    }
    prop.votes[caller.id] = valid;
    writeDb(db);
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/:id/proposals/:propId/decide', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { decision?: 'approved' | 'declined'; comment?: string };
    const decision = body.decision === 'approved' ? 'approved' : body.decision === 'declined' ? 'declined' : null;
    if (!decision) {
      res.status(400).json({ error: 'Choose approve or decline.' });
      return;
    }
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.chairpersonId !== caller.id && meeting.creatorId !== caller.id) {
      res.status(403).json({ error: 'Only the Chairperson can approve or decline proposals.' });
      return;
    }
    const prop = meeting.proposals.find((p) => p.id === req.params.propId);
    if (!prop) {
      res.status(404).json({ error: 'Proposal not found.' });
      return;
    }
    prop.status = decision;
    prop.chairComment = body.comment ? String(body.comment).trim().slice(0, 400) : undefined;
    prop.decidedByName = caller.name;
    prop.decidedAt = new Date().toISOString();

    if (decision === 'approved' && prop.keyActions) {
      meeting.actions.unshift({
        id: `act_${crypto.randomUUID().slice(0, 8)}`,
        title: `${prop.topic}: ${prop.keyActions.slice(0, 120)}`,
        ownerName: prop.responsiblePerson || prop.proposedByName,
        dueDate: prop.targetDate || '',
        done: false,
        sourceProposalId: prop.id,
      });
    }
    // Sync decision back to any linked company post
    for (const post of db.companyPosts || []) {
      if (post.companyId === caller.companyId && post.meetingProposalId === prop.id) {
        post.approvalStatus = decision === 'approved' ? 'approved' : 'rejected';
        post.approvalNote = prop.chairComment;
        post.approvedByName = caller.name;
      }
    }
    addMeetingLog(meeting, `Chairperson ${caller.name} ${decision} "${prop.topic}".`);
    writeDb(db);
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/:id/actions', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      op: 'add' | 'toggle' | 'delete';
      id?: string;
      title?: string;
      ownerName?: string;
      dueDate?: string;
    };
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.secretaryId !== caller.id && meeting.chairpersonId !== caller.id) {
      res.status(403).json({ error: 'Only the Secretary or Chairperson can update Action Items.' });
      return;
    }
    if (body.op === 'add') {
      meeting.actions.unshift({
        id: `act_${crypto.randomUUID().slice(0, 8)}`,
        title: String(body.title || '').trim().slice(0, 180) || 'Action item',
        ownerName: String(body.ownerName || caller.name).trim().slice(0, 80),
        dueDate: String(body.dueDate || '').trim().slice(0, 40),
        done: false,
      });
    } else if (body.op === 'toggle' && body.id) {
      const item = meeting.actions.find((a) => a.id === body.id);
      if (item) item.done = !item.done;
    } else if (body.op === 'delete' && body.id) {
      meeting.actions = meeting.actions.filter((a) => a.id !== body.id);
    }
    writeDb(db);
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/:id/section-order', requireAuth, (req: AuthedRequest, res) => {
    const rawOrder = (req.body || {}).sectionOrder;
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.secretaryId !== caller.id && meeting.chairpersonId !== caller.id) {
      res.status(403).json({ error: 'Only the Secretary or Chairperson can reorder the Overall report.' });
      return;
    }
    if (Array.isArray(rawOrder)) {
      const validSet = new Set(DEFAULT_MEETING_ORDER);
      const cleaned = rawOrder.filter((x): x is StoredMeetingSectionKey => typeof x === 'string' && validSet.has(x as StoredMeetingSectionKey));
      const unique = Array.from(new Set(cleaned));
      for (const k of DEFAULT_MEETING_ORDER) {
        if (!unique.includes(k)) unique.push(k);
      }
      meeting.sectionOrder = unique;
      writeDb(db);
    }
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  app.post('/api/meetings/:id/hand-raise', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const caller = resolveCallerInfo(db, req.auth!);
    const meeting = (db.meetings || []).find((m) => m.id === req.params.id);
    if (!meeting || meeting.companyId !== caller.companyId) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const me = meeting.participants.find((p) => p.id === caller.id);
    if (me) {
      me.handRaised = !me.handRaised;
      writeDb(db);
    }
    res.json({ meeting: serializeMeeting(meeting, caller.id) });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sage Connect server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
