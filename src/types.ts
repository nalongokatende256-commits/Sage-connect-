export type ChartTypeOption = 'bar' | 'line' | 'pie' | 'doughnut' | 'polarArea';

export type OrgRole =
  | 'Super administrator'
  | 'Organization owner'
  | 'Administrator'
  | 'Moderator'
  | 'Member'
  | 'Guest'
  | 'Founder'
  | 'Admin'
  | 'Executive'
  | 'Manager';

export type PresenceStatus = 'online' | 'offline' | 'busy' | 'away';

export const ROLE_DESCRIPTIONS: { role: OrgRole; label: string; summary: string }[] = [
  { role: 'Super administrator', label: 'Super administrator', summary: 'Manage the entire platform' },
  { role: 'Organization owner', label: 'Organization owner', summary: 'Control their organization' },
  { role: 'Administrator', label: 'Administrator', summary: 'Manage members and settings' },
  { role: 'Moderator', label: 'Moderator', summary: 'Moderate conversations and channels' },
  { role: 'Member', label: 'Member', summary: 'Communicate and collaborate' },
  { role: 'Guest', label: 'Guest', summary: 'Access specifically shared resources' },
];

export function isAdminOrOwnerRole(role?: string): boolean {
  return (
    role === 'Super administrator' ||
    role === 'Organization owner' ||
    role === 'Administrator' ||
    role === 'Founder' ||
    role === 'Admin'
  );
}

export function isModeratorOrAboveRole(role?: string): boolean {
  return isAdminOrOwnerRole(role) || role === 'Moderator' || role === 'Executive' || role === 'Manager';
}

export interface CompanyInfo {
  id: string;
  name: string;
  industry: string;
  description?: string;
  visibility?: 'directory' | 'private';
  createdAt: string;
  createdByMemberId?: string;
  memberCount?: number;
}

export interface UserOrgMembership {
  orgId: string;
  orgName: string;
  industry: string;
  role: OrgRole;
  position: string;
  departmentId?: string;
}

export interface MemberProfile {
  id: string;
  companyId: string;
  fullName: string;
  loginId: string;
  username?: string;
  phone?: string;
  bio?: string;
  photoUrl?: string;
  role: OrgRole;
  position: string;
  departmentId?: string;
  presence?: PresenceStatus;
  initials: string;
  color: string;
  createdAt: string;
}

export interface DepartmentItem {
  id: string;
  orgId: string;
  name: string;
  description?: string;
  leadUid?: string;
  createdBy: string;
  createdAt: string;
}

export interface ProjectBoardItem {
  id: string;
  orgId: string;
  name: string;
  description?: string;
  departmentId?: string;
  createdBy: string;
  createdAt: string;
}

export interface ContactEntry {
  id: string;
  name: string;
  phone: string;
  email?: string;
  matchedUid?: string;
}

export interface MatchedContactResult {
  contact: ContactEntry;
  matchedMember: MemberProfile | null;
}

export interface MessageAttachment {
  kind: 'image' | 'video' | 'document' | 'audio' | 'sticker' | 'gif';
  name: string;
  mimeType: string;
  url: string;
  caption?: string;
  durationSec?: number;
}

export interface DirectMessage {
  id: string;
  companyId: string;
  threadId?: string;
  fromMemberId: string;
  toMemberId: string;
  fromName?: string;
  text: string;
  sticker?: string;
  attachment?: MessageAttachment;
  replyToId?: string;
  replyPreview?: string;
  threadParentId?: string;
  forwardedFrom?: string;
  reactions?: Record<string, string[]>;
  pinned?: boolean;
  editedAt?: string;
  deleted?: boolean;
  readBy?: string[];
  deliveredTo?: string[];
  createdAt: string;
}

export type CallMode = 'video' | 'audio';
export type CallStatus = 'ringing' | 'active' | 'ended' | 'declined' | 'missed';

export interface CallSession {
  id: string;
  callerUid: string;
  callerName: string;
  callerInitials: string;
  callerColor: string;
  calleeUid: string;
  calleeName: string;
  participants: string[];
  mode: CallMode;
  status: CallStatus;
  offer?: { type: RTCSdpType; sdp: string };
  answer?: { type: RTCSdpType; sdp: string };
  wasAnswered?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface LiveUserLocation {
  uid: string;
  displayName: string;
  initials: string;
  color: string;
  orgId?: string;
  lat: number;
  lng: number;
  accuracy?: number;
  systemActive: boolean;
  updatedAt: string;
}

export interface MessageReportItem {
  id: string;
  orgId: string;
  contextType: 'dm' | 'group';
  contextId: string;
  messageId: string;
  excerpt: string;
  reportedMemberId: string;
  reporterId: string;
  reporterName: string;
  reason: string;
  status: 'open' | 'resolved';
  createdAt: string;
}

export interface DocBlock {
  id: string;
  type: 'media' | 'excel' | 'chart' | 'calendar' | 'checklist';
  title?: string;
  mediaKind?: 'image' | 'video' | 'audio' | 'file' | 'note';
  mediaUrl?: string;
  mediaName?: string;
  mimeType?: string;
  localMediaKey?: string;
  caption?: string;
  sheetData?: (string | number | null)[][];
  sheetFreezeHeader?: boolean;
  sheetCurrency?: string;
  sheetColFormats?: Record<number, 'general' | 'currency' | 'percent' | 'bold'>;
  sheetWorkbook?: SheetWorkbook;
  chartType?: ChartTypeOption;
  chartLabels?: string[];
  chartValues?: number[];
  calendarNotes?: Record<string, string[]>;
  checklistItems?: { id: string; text: string; done: boolean }[];
}

export type SheetCellAlign = 'left' | 'center' | 'right';
export type SheetCellVAlign = 'top' | 'middle' | 'bottom';
export type SheetCellWrap = 'overflow' | 'wrap' | 'clip';
export type SheetNumberFormat = 'auto' | 'text' | 'number' | 'percent' | 'currency' | 'date' | 'accounting';

export interface SheetCellStyle {
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  textColor?: string;
  fillColor?: string;
  align?: SheetCellAlign;
  vAlign?: SheetCellVAlign;
  wrap?: SheetCellWrap;
  border?: 'none' | 'all' | 'outer' | 'top' | 'bottom' | 'left' | 'right';
  numberFormat?: SheetNumberFormat;
  decimals?: number;
  currency?: string;
}

export interface SheetCommentItem {
  id: string;
  cellRef: string;
  author: string;
  text: string;
  createdAt: string;
  resolved?: boolean;
}

export interface SheetNamedRange {
  id: string;
  name: string;
  sheetId: string;
  range: string;
}

export interface SheetDataValidation {
  id: string;
  range: string;
  type: 'list' | 'number' | 'checkbox' | 'not_empty';
  options?: string[];
  min?: number;
  max?: number;
  note?: string;
}

export interface SheetConditionalRule {
  id: string;
  range: string;
  op: 'gt' | 'lt' | 'eq' | 'neq' | 'contains' | 'not_empty';
  value: string;
  fillColor: string;
  textColor: string;
}

export interface SheetMergeRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export interface SheetTabData {
  id: string;
  name: string;
  tabColor?: string;
  hidden?: boolean;
  cells: Record<string, string | number>;
  styles: Record<string, SheetCellStyle>;
  colWidths?: Record<number, number>;
  rowHeights?: Record<number, number>;
  merges?: SheetMergeRange[];
  links?: Record<string, { label: string; url: string }>;
  images?: Record<string, { name: string; dataUrl: string }>;
  filterEnabled?: boolean;
  rowCount: number;
  colCount: number;
  frozenRows?: number;
  frozenCols?: number;
}

export interface SheetAccessibilitySettings {
  readFormattingProps: boolean;
  textFormatting: boolean;
  cellFormatting: boolean;
  numberFormatting: boolean;
  readFonts: boolean;
  readCollabChanges: boolean;
}

export interface SheetWorkbook {
  id: string;
  title: string;
  sheets: SheetTabData[];
  activeSheetId: string;
  comments: SheetCommentItem[];
  namedRanges: SheetNamedRange[];
  validations: SheetDataValidation[];
  conditionalRules: SheetConditionalRule[];
  starred?: boolean;
  availableOffline?: boolean;
  theme?: 'dark' | 'light';
  updatedAt: string;
  accessibility?: SheetAccessibilitySettings;
}

export interface CollectionDocument {
  id: string;
  title: string;
  contentHtml: string;
  blocks: DocBlock[];
  updatedAt: string;
}

export interface QuizQuestion {
  id: string;
  category: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface LearnModule {
  id: string;
  title: string;
  category: string;
  duration: string;
  summary: string;
  keyTakeaways: string[];
  completedBy: string[];
  authorName: string;
}

export interface StoryItem {
  id: string;
  authorId: string;
  author: string;
  initials: string;
  gradient: string;
  text: string;
  mediaUrl?: string;
  time: string;
  likedBy: string[];
}

export interface GroupPost {
  id: string;
  authorUid?: string;
  author: string;
  text: string;
  time: string;
  sticker?: string;
  attachment?: MessageAttachment;
  replyToId?: string;
  replyPreview?: string;
  threadParentId?: string;
  forwardedFrom?: string;
  reactions?: Record<string, string[]>;
  pinned?: boolean;
  editedAt?: string;
  deleted?: boolean;
  readBy?: string[];
}

export interface GroupItem {
  id: string;
  name: string;
  topic: string;
  visibility?: 'public' | 'private';
  canPost?: 'all' | 'admins_only';
  canInvite?: 'all' | 'admins_only';
  allowMedia?: boolean;
  adminIds?: string[];
  memberIds: string[];
  posts: GroupPost[];
}

export interface TaskItem {
  id: string;
  boardId?: string;
  column?: 'todo' | 'in_progress' | 'review' | 'done';
  title: string;
  description?: string;
  priority: 'high' | 'medium' | 'low';
  done: boolean;
  progress?: number;
  due: string;
  reminderMinutes?: number;
  assigneeUid?: string;
  assigneeName: string;
}

export interface MarketplaceItem {
  id: string;
  title: string;
  price: string;
  category: string;
  seller: string;
  sold: boolean;
}

export interface HelpPost {
  id: string;
  type: 'request' | 'offer';
  title: string;
  author: string;
  details: string;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  message: string;
  audience?: string;
  pinned?: boolean;
  author: string;
  createdAt: string;
}

export interface JobOpeningItem {
  id: string;
  role: string;
  department: string;
  compensation: string;
  applicants: string[];
}

export interface ExpenseEntry {
  id: string;
  label: string;
  amount: number;
  kind: 'income' | 'expense';
  category: string;
  date: string;
}

export interface HabitItem {
  id: string;
  name: string;
  streak: number;
  doneToday: boolean;
  ownerId: string;
}

export interface FlashcardItem {
  id: string;
  front: string;
  back: string;
  mastered: boolean;
}

export interface EventItem {
  id: string;
  title: string;
  date: string;
  startTime?: string;
  location: string;
  category?: 'meeting' | 'deadline' | 'milestone' | 'reminder';
  reminderMinutes?: number;
  rsvpMemberIds: string[];
}

export interface HealthLog {
  waterGlasses: number;
  steps: number;
  workoutMins: number;
}

export interface MemberPreferences {
  systemActive: boolean;
  soundEnabled: boolean;
  compactMode?: boolean;
  showPresence?: boolean;
  locationSharingEnabled?: boolean;
  clearedCallsBefore?: string;
  presenceStatus?: PresenceStatus;
  mutedThreadIds?: string[];
  blockedMemberIds?: string[];
  savedMessages?: { id: string; sender: string; text: string; savedAt: string }[];
  hiddenCallIds?: string[];
  hiddenMessageIds?: string[];
  clearedThreadsBefore?: Record<string, string>;
}

export interface CompanyWorkspace {
  documents: CollectionDocument[];
  departments?: DepartmentItem[];
  boards?: ProjectBoardItem[];
  reports?: MessageReportItem[];
  learnModules: LearnModule[];
  quizQuestions: QuizQuestion[];
  quizBestScores: Record<string, number>;
  stories: StoryItem[];
  groups: GroupItem[];
  tasks: TaskItem[];
  marketplace: MarketplaceItem[];
  helpPosts: HelpPost[];
  announcements: AnnouncementItem[];
  jobOpenings: JobOpeningItem[];
  expenses: ExpenseEntry[];
  habits: HabitItem[];
  flashcards: FlashcardItem[];
  events: EventItem[];
  healthLogs: Record<string, HealthLog>;
  memberSettings: Record<string, MemberPreferences>;
  memberContacts?: Record<string, ContactEntry[]>;
}

export interface AppNotificationItem {
  id: string;
  title: string;
  body: string;
  kind: 'message' | 'call' | 'deadline' | 'announcement' | 'system';
  createdAt: string;
  read: boolean;
  targetModal?: ActiveModalType;
  peerId?: string;
}

export interface SageContextPayload {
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

export type AccountingCurrency = 'UGX' | 'USD' | 'KES' | 'TZS' | 'EUR' | 'GBP';
export type LedgerAccountType = 'cash' | 'bank' | 'mobile_money' | 'vault';
export type LedgerTxType = 'in' | 'out' | 'transfer';
export type LedgerTxStatus = 'pending' | 'pending_approval' | 'cleared' | 'void';
export type LedgerInflowClass =
  | 'sales'
  | 'invoice_payment'
  | 'capital_equity'
  | 'loan_liability'
  | 'adjustment'
  | 'reversal';
export type InvoiceStatus = 'unpaid' | 'partial' | 'paid' | 'void';

export interface AccountingConfig {
  orgId: string;
  baseCurrency: AccountingCurrency;
  fiscalStartDay: number;
  approvalThreshold: number;
  autoSplitEnabled: boolean;
  updatedAt?: string;
}

export interface LedgerAccount {
  id: string;
  orgId: string;
  name: string;
  type: LedgerAccountType;
  openingBalance: number;
  parentAccountId?: string;
  autoSplitPct?: number;
  archived: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface BudgetLine {
  id: string;
  orgId: string;
  category: string;
  period: string;
  limitAmount: number;
  alertPct: number;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface InvoiceRecord {
  id: string;
  orgId: string;
  invoiceNumber: string;
  customerName: string;
  description: string;
  accountId: string;
  category: string;
  totalAmount: number;
  paidAmount: number;
  dueDate: string;
  status: InvoiceStatus;
  voidReason?: string;
  voidedBy?: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt?: string;
}

export interface LedgerTransaction {
  id: string;
  orgId: string;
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
  isReversal?: boolean;
  reversesTxId?: string;
  voidedByTxId?: string;
  voidReason?: string;
  voidedBy?: string;
  approvedBy?: string;
  approvedByName?: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ReconciliationCheckpoint {
  id: string;
  orgId: string;
  accountId: string;
  accountName: string;
  bookBalance: number;
  actualBalance: number;
  variance: number;
  adjustmentTxId?: string;
  note: string;
  reconciledBy: string;
  reconciledByName: string;
  createdAt: string;
}

export interface SageCountSnapshot {
  config: AccountingConfig;
  accounts: LedgerAccount[];
  budgets: BudgetLine[];
  invoices: InvoiceRecord[];
  transactions: LedgerTransaction[];
  reconciliations: ReconciliationCheckpoint[];
}

export type CompanyPostCategory = 'update' | 'workspace' | 'file' | 'finance' | 'task' | 'photo' | 'proposal' | 'meeting';

export interface CompanyPostComment {
  id: string;
  authorId: string;
  authorName: string;
  authorInitials: string;
  authorColor: string;
  text: string;
  createdAt: string;
}

export interface CompanyPost {
  id: string;
  companyId: string;
  authorId: string;
  authorName: string;
  authorInitials: string;
  authorColor: string;
  authorRole?: string;
  title: string;
  body: string;
  category: CompanyPostCategory;
  imageUrl?: string;
  attachmentLabel?: string;
  meetingId?: string;
  meetingProposalId?: string;
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  approvalNote?: string;
  approvedByName?: string;
  likeCount: number;
  likedByMe: boolean;
  comments: CompanyPostComment[];
  createdAt: string;
}

export interface CompanyPostDraft {
  title?: string;
  body?: string;
  category?: CompanyPostCategory;
  attachmentLabel?: string;
  imageUrl?: string;
  meetingId?: string;
  meetingProposalId?: string;
}

export type MeetingRole = 'participant' | 'secretary' | 'chairperson';
export type MeetingSectionKey = 'agenda' | 'attendance' | 'discussion' | 'proposals' | 'decisions' | 'actions';

export interface MeetingParticipant {
  id: string;
  name: string;
  initials: string;
  color: string;
  role: MeetingRole;
  isTemporaryRole?: boolean;
  isRealChairperson?: boolean;
  joinedAt: string;
  lastSeenAt: number;
  handRaised?: boolean;
}

export interface MeetingAgendaItem {
  id: string;
  title: string;
  notes: string;
  durationMins: number;
  status: 'upcoming' | 'discussing' | 'done';
  addedBy: string;
}

export interface MeetingAttendanceEntry {
  id: string;
  name: string;
  status: 'present' | 'late' | 'absent' | 'excused';
  note?: string;
  markedAt: string;
}

export interface MeetingDiscussionEntry {
  id: string;
  speaker: string;
  text: string;
  audioDataUrl?: string;
  photoDataUrl?: string;
  kind: 'note' | 'voice' | 'photo' | 'transcript';
  createdAt: string;
}

export interface MeetingProposal {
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
}

export interface MeetingActionItem {
  id: string;
  title: string;
  ownerName: string;
  dueDate: string;
  done: boolean;
  sourceProposalId?: string;
}

export interface MeetingElection {
  id: string;
  targetRole: 'chairperson' | 'secretary';
  candidateId: string;
  candidateName: string;
  startedAt: number;
  endsAt: number;
  votes: Record<string, 'yes' | 'no'>;
  status: 'active' | 'passed' | 'expired';
}

export interface MeetingSummary {
  id: string;
  companyId: string;
  title: string;
  meetingCode: string;
  creatorId: string;
  creatorName: string;
  participantCount: number;
  hasChairperson: boolean;
  hasSecretary: boolean;
  chairpersonIsTemporary: boolean;
  secretaryIsTemporary: boolean;
  myRole: MeetingRole | null;
  pendingProposalCount: number;
  agendaLocked: boolean;
  createdAt: string;
}

export interface MeetingRecord {
  id: string;
  companyId: string;
  title: string;
  meetingCode: string;
  creatorId: string;
  creatorName: string;
  chairpersonId: string | null;
  chairpersonName: string | null;
  chairpersonIsTemporary: boolean;
  realChairpersonNumberSet: boolean;
  secretaryId: string | null;
  secretaryName: string | null;
  secretaryIsTemporary: boolean;
  chairCodeExpiresAt: number | null;
  secCodeExpiresAt: number | null;
  agendaLocked: boolean;
  participants: MeetingParticipant[];
  agenda: MeetingAgendaItem[];
  attendance: MeetingAttendanceEntry[];
  discussions: MeetingDiscussionEntry[];
  proposals: MeetingProposal[];
  actions: MeetingActionItem[];
  sectionOrder: MeetingSectionKey[];
  activeElection: MeetingElection | null;
  logs: { id: string; text: string; createdAt: string }[];
  myRole: MeetingRole | null;
  createdAt: string;
}

export type ActiveModalType =
  | null
  | 'learn'
  | 'sage'
  | 'sagecount'
  | 'comrades'
  | 'quiz'
  | 'stories'
  | 'teams'
  | 'groups'
  | 'messages'
  | 'calls'
  | 'tasks'
  | 'calendar'
  | 'insights'
  | 'quicknote'
  | 'calculator'
  | 'planner'
  | 'charts'
  | 'maps'
  | 'files'
  | 'guide'
  | 'binance'
  | 'broadcast'
  | 'posts'
  | 'meetings'
  | 'notifications'
  | 'profile'
  | 'settings'
  | 'workspace'
  | 'excel';
