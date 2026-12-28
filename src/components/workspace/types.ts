export type WorkspaceMode = 'versus' | 'solo' | 'private' | 'public';
export type CanvasType = 'blank' | 'grid' | 'template';
export type SlideThemeId = 'light' | 'midnight' | 'ocean' | 'emerald' | 'sunset' | 'royal';
export type SlideTransitionId = 'none' | 'fade' | 'slide' | 'push' | 'zoom';
export type SlideAspect = '16:9' | '9:16';

export type CanvasElementKind = 'text' | 'red_note' | 'shape' | 'chart' | 'photo' | 'icon' | 'sketch';

export interface CanvasElement {
  id: string;
  kind: CanvasElementKind;
  x: number; // % of canvas width (0-100)
  y: number; // % of canvas height (0-100)
  w: number; // % width
  h?: number; // % height
  x2?: number; // % endpoint X for lines/arrows
  y2?: number; // % endpoint Y for lines/arrows
  arrowHead?: boolean;
  lineStyle?: 'solid' | 'dashed';
  filled?: boolean;
  text?: string;
  color?: string;
  bgColor?: string;
  fontSize?: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  shapeType?: 'square' | 'circle' | 'arrow' | 'triangle' | 'line' | 'process';
  iconClass?: string;
  imageUrl?: string;
  strokeWidth?: number;
  opacity?: number;
  chartKind?: 'bar' | 'pie' | 'line';
  chartTitle?: string;
  chartLabels?: string[];
  chartValues?: number[];
  pathPoints?: { x: number; y: number }[];
}

export interface CanvasRulerState {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  phase: 'adjust' | 'draw';
}

export interface StudioSlide {
  id: string;
  title: string;
  subtitle: string;
  body: string;
  theme: SlideThemeId;
  transition: SlideTransitionId;
  transitionSec: number;
  elements: CanvasElement[];
}

export interface CollabParticipant {
  id: string;
  name: string;
  initials: string;
  color: string;
  role: 'host' | 'participant';
  micOn: boolean;
  isSpeaking: boolean;
  lastSeenAt: number;
}

export interface CollabProposal {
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
}

export interface CollabChatMessage {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string;
  text: string;
  kind: 'message' | 'system';
  createdAt: string;
}

export interface CollabVersion {
  id: string;
  label: string;
  authorName: string;
  createdAt: string;
  slides: StudioSlide[];
}

export interface CollabRoom {
  id: string;
  inviteCode: string;
  companyId: string;
  title: string;
  mode: WorkspaceMode;
  maxParticipants: number;
  canvasType: CanvasType;
  hostId: string;
  hostName: string;
  isHost?: boolean;
  participants: CollabParticipant[];
  slides: StudioSlide[];
  partnerCanvases: Record<string, CanvasElement[]>;
  proposals: CollabProposal[];
  chat: CollabChatMessage[];
  versions: CollabVersion[];
  createdAt: string;
  updatedAt: string;
}

export interface CollabRoomSummary {
  id: string;
  inviteCode: string;
  title: string;
  mode: WorkspaceMode;
  maxParticipants: number;
  canvasType: CanvasType;
  hostId: string;
  hostName: string;
  isHost?: boolean;
  participantCount: number;
  pendingProposals: number;
  updatedAt: string;
}

export interface UsernameSearchResult {
  userId: string;
  username: string;
  displayName: string;
  initials: string;
  color: string;
}

export interface VersusInvite {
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

export const STUDIO_THEMES: Record<
  SlideThemeId,
  { name: string; bg: string; text: string; muted: string; accent: string; pptxBg: string; pptxText: string; pptxAccent: string; swatch: string }
> = {
  light: {
    name: 'Crisp White',
    bg: '#ffffff',
    text: '#0f172a',
    muted: '#64748b',
    accent: '#2563eb',
    pptxBg: 'FFFFFF',
    pptxText: '0F172A',
    pptxAccent: '2563EB',
    swatch: 'linear-gradient(135deg,#ffffff,#dbeafe)',
  },
  midnight: {
    name: 'Midnight',
    bg: 'linear-gradient(135deg,#0b1220 0%,#1d2b45 100%)',
    text: '#f8fafc',
    muted: '#94a3b8',
    accent: '#3b82f6',
    pptxBg: '0F172A',
    pptxText: 'F8FAFC',
    pptxAccent: '3B82F6',
    swatch: 'linear-gradient(135deg,#0b1220,#3b82f6)',
  },
  ocean: {
    name: 'Ocean Sky',
    bg: 'linear-gradient(135deg,#eff6ff 0%,#dbeafe 100%)',
    text: '#0f172a',
    muted: '#475569',
    accent: '#0284c7',
    pptxBg: 'EFF6FF',
    pptxText: '0F172A',
    pptxAccent: '0284C7',
    swatch: 'linear-gradient(135deg,#0ea5e9,#2563eb)',
  },
  emerald: {
    name: 'Emerald',
    bg: 'linear-gradient(135deg,#ecfdf5 0%,#d1fae5 100%)',
    text: '#064e3b',
    muted: '#047857',
    accent: '#059669',
    pptxBg: 'ECFDF5',
    pptxText: '064E3B',
    pptxAccent: '059669',
    swatch: 'linear-gradient(135deg,#10b981,#047857)',
  },
  sunset: {
    name: 'Warm Sunset',
    bg: 'linear-gradient(135deg,#fff7ed 0%,#fee2e2 100%)',
    text: '#431407',
    muted: '#9a3412',
    accent: '#ea580c',
    pptxBg: 'FFF7ED',
    pptxText: '431407',
    pptxAccent: 'EA580C',
    swatch: 'linear-gradient(135deg,#f97316,#ef4444)',
  },
  royal: {
    name: 'Royal Blue',
    bg: 'linear-gradient(135deg,#1e1b4b 0%,#312e81 100%)',
    text: '#f5f3ff',
    muted: '#c7d2fe',
    accent: '#38bdf8',
    pptxBg: '1E1B4B',
    pptxText: 'F5F3FF',
    pptxAccent: '38BDF8',
    swatch: 'linear-gradient(135deg,#3730a3,#38bdf8)',
  },
};

export const SWATCH_COLORS = [
  '#0f172a',
  '#ffffff',
  '#ef4444',
  '#f59e0b',
  '#10b981',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
];

export const STUDIO_ICONS: { icon: string; label: string; tags: string }[] = [
  { icon: 'fa-check-circle', label: 'Approved', tags: 'done check ok' },
  { icon: 'fa-lightbulb', label: 'Idea', tags: 'spark tip' },
  { icon: 'fa-chart-line', label: 'Growth', tags: 'stats revenue' },
  { icon: 'fa-users', label: 'Team', tags: 'people group' },
  { icon: 'fa-rocket', label: 'Launch', tags: 'start ship' },
  { icon: 'fa-shield-halved', label: 'Secure', tags: 'safe lock' },
  { icon: 'fa-bullseye', label: 'Target', tags: 'goal kpi' },
  { icon: 'fa-coins', label: 'Finance', tags: 'money cash' },
  { icon: 'fa-globe', label: 'Global', tags: 'world map' },
  { icon: 'fa-trophy', label: 'Win', tags: 'award prize' },
  { icon: 'fa-bolt', label: 'Fast', tags: 'energy power' },
  { icon: 'fa-handshake', label: 'Deal', tags: 'partner agree' },
  { icon: 'fa-calendar-check', label: 'Schedule', tags: 'date plan' },
  { icon: 'fa-comments', label: 'Discuss', tags: 'chat talk' },
  { icon: 'fa-star', label: 'Featured', tags: 'top best' },
  { icon: 'fa-compass', label: 'Strategy', tags: 'guide path' },
];

export function createBlankSlide(partial?: Partial<StudioSlide>): StudioSlide {
  return {
    id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: partial?.title ?? 'Tap to add title',
    subtitle: partial?.subtitle ?? 'Tap to add subtitle',
    body: partial?.body ?? '',
    theme: partial?.theme ?? 'light',
    transition: partial?.transition ?? 'fade',
    transitionSec: partial?.transitionSec ?? 0.6,
    elements: partial?.elements ?? [],
  };
}

export function createInitialSlides(canvasType: CanvasType): StudioSlide[] {
  if (canvasType === 'template') {
    return [
      createBlankSlide({
        title: 'Project Vision & Goals',
        subtitle: 'Team Collaborative Deck',
        theme: 'light',
        elements: [
          {
            id: `el_${Date.now()}_1`,
            kind: 'chart',
            x: 10,
            y: 44,
            w: 44,
            h: 40,
            chartKind: 'bar',
            chartTitle: 'Quarterly Targets',
            chartLabels: ['Q1', 'Q2', 'Q3', 'Q4'],
            chartValues: [30, 55, 72, 95],
          },
          {
            id: `el_${Date.now()}_2`,
            kind: 'red_note',
            x: 58,
            y: 44,
            w: 34,
            text: 'Key Design Notes\n• Clean layout\n• Team voice ready\n• Host approval on',
            color: '#ef4444',
            fontSize: 12,
          },
        ],
      }),
      createBlankSlide({
        title: 'Next Steps & Roles',
        subtitle: 'Tap any tool below to customize',
        theme: 'ocean',
      }),
    ];
  }
  return [
    createBlankSlide({
      title: 'Tap to add title',
      subtitle: 'Tap to add subtitle',
      theme: 'light',
    }),
    createBlankSlide({
      title: 'Slide 2',
      subtitle: 'Double-tap canvas for radial wheel',
      theme: 'light',
    }),
  ];
}
