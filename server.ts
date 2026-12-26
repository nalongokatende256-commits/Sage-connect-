import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import JSZip from 'jszip';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = path.join(DATA_DIR, 'company-db.json');
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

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
  name: string;
  industry: string;
  createdAt: string;
  createdByMemberId: string;
}

interface StoredMember {
  id: string;
  companyId: string;
  fullName: string;
  loginId: string;
  phone?: string;
  bio?: string;
  role: 'Founder' | 'Executive' | 'Manager' | 'Member';
  position?: string;
  passwordHash: string;
  color: string;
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

interface DatabaseSchema {
  companies: StoredCompany[];
  members: StoredMember[];
  messages: DirectMessage[];
  workspaces: Record<string, CompanyWorkspaceData>;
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
    };
  } catch {
    return { companies: [], members: [], messages: [], workspaces: {} };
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

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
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
    phone: m.phone || '',
    bio: m.bio || '',
    role: m.role,
    position: m.position || (m.role === 'Founder' ? 'Founder & CEO' : m.role),
    initials,
    color: m.color,
    createdAt: m.createdAt,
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
    res.setHeader('Permissions-Policy', 'microphone=*, camera=*, geolocation=*');
    next();
  });
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Download full app source code as a clean .zip archive (excludes secrets, node_modules, dist, .git, runtime db)
  app.get('/api/export/source', requireAuth, async (_req: AuthedRequest, res) => {
    try {
      const rootDir = process.cwd();
      const zip = new JSZip();

      const EXCLUDED_DIRS = new Set([
        'node_modules',
        'dist',
        '.git',
        '.data',
        '.cache',
        '.vite',
        '.aistudio',
        '.gmp_cache',
        'coverage',
      ]);
      const EXCLUDED_FILE_PATTERNS = [
        /^\.env($|\.)/i,
        /\.pem$/i,
        /\.key$/i,
        /\.log$/i,
        /firebase-admin.*\.json$/i,
        /\.DS_Store$/,
      ];

      let fileCount = 0;
      const MAX_FILES = 600;
      const MAX_FILE_BYTES = 12 * 1024 * 1024; // 12 MB per file safety cap

      const walkDir = (dir: string, relBase: string) => {
        if (fileCount >= MAX_FILES) return;
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (fileCount >= MAX_FILES) break;
          if (EXCLUDED_DIRS.has(entry.name)) continue;
          const fullPath = path.join(dir, entry.name);
          const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            walkDir(fullPath, relPath);
          } else if (entry.isFile()) {
            if (EXCLUDED_FILE_PATTERNS.some((re) => re.test(entry.name))) continue;
            const stat = fs.statSync(fullPath);
            if (stat.size > MAX_FILE_BYTES) continue;
            zip.file(relPath, fs.readFileSync(fullPath));
            fileCount += 1;
          }
        }
      };

      walkDir(rootDir, '');

      zip.file(
        'HOW_TO_RUN.md',
        [
          '# Sage Connect — Full Source Code Export',
          '',
          `Exported: ${new Date().toISOString()}`,
          `Files included: ${fileCount}`,
          '',
          '## Setup Instructions',
          '1. Extract this ZIP archive into a folder.',
          '2. Run `npm install` to install all dependencies.',
          '3. Copy `.env.example` to `.env` (if present) and fill in your `GEMINI_API_KEY`.',
          '4. Start development server: `npm run dev`',
          '5. Build for production: `npm run build`',
          '',
          'Note: Secret `.env` files, `node_modules`, `.git`, build outputs, and runtime database files are excluded for safety.',
          '',
        ].join('\n')
      );

      const zipBuffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="sage-connect-source-code.zip"'
      );
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to package source code.';
      res.status(500).json({ error: msg });
    }
  });

  // One-tap browser download page for the clean source code ZIP archive
  app.get('/download-code', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Download Sage Connect Source Code</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: #0f1621;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: #182230;
      border: 1px solid #263448;
      border-radius: 22px;
      padding: 28px 24px;
      text-align: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    h1 { font-size: 20px; margin: 0 0 8px; font-weight: 800; }
    p { font-size: 13px; line-height: 1.5; color: #94a3b8; margin: 0 0 22px; }
    button {
      width: 100%;
      border: 0;
      border-radius: 14px;
      padding: 14px 18px;
      font-size: 15px;
      font-weight: 800;
      color: #fff;
      background: linear-gradient(135deg, #10b981, #0ea5e9);
      cursor: pointer;
    }
    button:disabled { opacity: 0.6; cursor: wait; }
    .status { margin-top: 14px; font-size: 12px; color: #cbd5e1; min-height: 18px; }
    .err { color: #fda4af; }
    .ok { color: #6ee7b7; }
    .back {
      display: inline-block;
      margin-top: 18px;
      font-size: 12px;
      color: #7dd3fc;
      text-decoration: none;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>Sage Connect Source Code</h1>
    <p>Download all clean app files as a single ZIP archive (secret keys, build outputs, and runtime database files are excluded).</p>
    <button id="dlBtn" type="button">Download All App Codes (.zip)</button>
    <div id="status" class="status">Starting download...</div>
    <a class="back" href="/">Back to Sage Connect</a>
  </div>
  <script>
    const btn = document.getElementById('dlBtn');
    const status = document.getElementById('status');
    async function startDownload() {
      btn.disabled = true;
      status.className = 'status';
      status.textContent = 'Preparing ZIP archive...';
      try {
        const authRes = await fetch('/api/auth/guest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ guestName: 'Source Downloader' })
        });
        if (!authRes.ok) throw new Error('Could not authorize download.');
        const authData = await authRes.json();
        const zipRes = await fetch('/api/export/source', {
          headers: { Authorization: 'Bearer ' + authData.token }
        });
        if (!zipRes.ok) throw new Error('Could not create ZIP archive.');
        const blob = await zipRes.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'sage-connect-source-code.zip';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        const mb = (blob.size / (1024 * 1024)).toFixed(2);
        status.className = 'status ok';
        status.textContent = 'Download ready (' + mb + ' MB). Check your Downloads folder.';
      } catch (e) {
        status.className = 'status err';
        status.textContent = e && e.message ? e.message : 'Download failed. Please tap again.';
      } finally {
        btn.disabled = false;
      }
    }
    btn.addEventListener('click', startDownload);
    window.addEventListener('load', () => { setTimeout(startDownload, 250); });
  </script>
</body>
</html>`);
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
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });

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
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });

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
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });

    res.json({
      token,
      company,
      member: publicMember(member),
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const db = readDb();
    const member = db.members.find((m) => m.id === req.auth!.memberId);
    const company = db.companies.find((c) => c.id === req.auth!.companyId);
    if (!member || !company) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    res.json({ company, member: publicMember(member) });
  });

  // Update logged-in member's profile
  app.put('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const { fullName, phone, bio, color } = req.body as {
      fullName?: string;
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

    db.members[idx] = {
      ...existing,
      fullName: cleanName || existing.fullName,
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
