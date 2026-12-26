import React, { useMemo, useState } from 'react';
import { ActiveModalType } from '../types';
import overviewImg from '../assets/images/manual_overview_guide_1798317413367.jpg';
import workspaceImg from '../assets/images/manual_workspace_studio_1798317415237.jpg';
import aiPrivacyImg from '../assets/images/manual_ai_privacy_1798317414714.jpg';
import deviceStorageImg from '../assets/images/manual_device_storage_1798317415392.jpg';

interface ManualSection {
  id: string;
  tabLabel: string;
  title: string;
  subtitle: string;
  icon: string;
  accent: string;
  image?: string;
  imageCaption?: string;
  targetModal?: ActiveModalType;
  targetLabel?: string;
  summary: string;
  steps: { heading: string; detail: string }[];
  buttonsGuide: { name: string; does: string }[];
  tips: string[];
}

const SECTIONS: ManualSection[] = [
  {
    id: 'start',
    tabLabel: 'Overview',
    title: 'Welcome to Sage Connect',
    subtitle: 'Your all-in-one private company hub for chat, AI, tasks, slides & finance.',
    icon: 'fa-compass',
    accent: 'from-blue-600 to-cyan-500',
    image: overviewImg,
    imageCaption: 'Quick map of the Home Dashboard: Sage AI, Tasks, Workspace, Messages, Finance & Files.',
    summary:
      'Every company inside Sage Connect has its own private workspace. Your tasks, messages, slides, finances, and AI insights belong strictly to your company and are never shared with any other organization.',
    steps: [
      {
        heading: '1. Sign in or switch organization',
        detail: 'Log in with your Google/email account or Guest Mode. You can switch between companies or accounts anytime inside Settings.',
      },
      {
        heading: '2. Navigate from the Home screen',
        detail: 'Everything fits on one clean screen with zero scrolling needed—tap any colored tile to open a tool, or use the bottom bar for Home, Messages, Broadcast, Files, and Sheets.',
      },
      {
        heading: '3. Use Back safely everywhere',
        detail: 'Pressing the Back button takes you to the exact previous screen, slide, or drawer you were editing—not just straight back to Home.',
      },
    ],
    buttonsGuide: [
      { name: 'Sage AI tile', does: 'Opens your private company AI assistant (chat, voice call & free vector image creation).' },
      { name: 'Tasks tile', does: 'Create, assign, filter, schedule alarms, and mark team tasks Done or Undone.' },
      { name: 'Workspace tile', does: 'Write notes, build slides with charts/tables/images, rehearse with AI & export PPTX.' },
      { name: 'Binance / Finance tile', does: 'Track real Cash In, Cash Out, wallet balance, top clients & categories.' },
      { name: 'Bottom Bar', does: 'Instant 1-tap access to Home, Message, Broadcast, My Files & Excel Sheets.' },
    ],
    tips: [
      'Every delete action across the app asks “Are you sure you want to delete...?” with clear Yes / No buttons so you never lose work by accident.',
      'Connect your Sage Connect device folder inside Settings > Storage & Sync so saved files stay safe on your phone or PC even if you uninstall the app.',
    ],
  },
  {
    id: 'ai',
    tabLabel: 'Sage AI',
    title: 'Sage AI & Company Privacy',
    subtitle: 'Knows your company activities AND general world knowledge—strictly private.',
    icon: 'fa-sparkles',
    accent: 'from-sky-500 to-teal-500',
    image: aiPrivacyImg,
    imageCaption: 'Your company AI stays inside a private shield—never leaking data to or from other companies.',
    targetModal: 'sage',
    targetLabel: 'Open Sage AI',
    summary:
      'Sage AI works in dual mode: it answers general questions (business, coding, science, writing, math) AND knows your company’s real live directory, roles (such as secretary or manager), task completion leaderboard, calendar events, finances, and recorded call logs.',
    steps: [
      {
        heading: '1. Ask company or general questions',
        detail: 'Try “Who is our secretary?”, “Who has completed the most tasks?”, “Summarize our finance balance”, or “Help me write a client proposal.”',
      },
      {
        heading: '2. Create images for free',
        detail: 'Tap “Create an image” (or type “create an image of...”), choose 1:1, 16:9, 9:16, or 4:3, then tap Save PNG or Save SVG to store it in your Sage Connect/Media folder.',
      },
      {
        heading: '3. Speak or start a live voice call',
        detail: 'Tap the microphone button to dictate text, or tap the pink waveform button to talk directly with Sage AI in a live voice call.',
      },
    ],
    buttonsGuide: [
      { name: '+ Button', does: 'Open quick actions: Learn something, Create an image, Write or edit, Voice call.' },
      { name: 'Mic icon', does: 'Tap to record your voice and transcribe it straight into the prompt bar.' },
      { name: 'Pink Waveform button', does: 'Start a live two-way voice conversation with Sage AI.' },
      { name: 'Listen / Copy / Save doc', does: 'Hear a reply read aloud, copy text, or save it directly to your Documents.' },
      { name: 'Save PNG / Save SVG', does: 'Download generated artwork directly into Sage Connect/Media.' },
    ],
    tips: [
      'Sage AI strictly refuses to reveal or guess private data from any other company.',
      'If no voice call attendance record exists yet, Sage AI honestly tells you instead of making up names.',
    ],
  },
  {
    id: 'workspace',
    tabLabel: 'Workspace',
    title: 'Workspace Presentation Studio',
    subtitle: 'Turn quick notes into polished presentations with charts, tables & PowerPoint export.',
    icon: 'fa-person-chalkboard',
    accent: 'from-indigo-600 to-blue-500',
    image: workspaceImg,
    imageCaption: '4-step steady studio: Notes → Editor → Design → Deck & Export, with the 4-part Insert Wheel.',
    targetModal: 'workspace',
    targetLabel: 'Open Workspace',
    summary:
      'Build decks easily using four steady tabs: Notes, Editor, Design, and Deck. Every tool button is spaced cleanly with zero overlap, and pressing Back always takes you back to the previous slide, tab, or drawer so you can keep editing.',
    steps: [
      {
        heading: '1. Write your outline (Notes tab)',
        detail: 'Pick a template or Blank Deck, write your headline and bullet points, and tap AI Polish to sharpen the message instantly.',
      },
      {
        heading: '2. Insert rich elements (Radial Wheel)',
        detail: 'Tap the Insert button or the floating + wheel to add a Calendar Timeline, Image, Bar/Line/Pie Graph, or Excel CSV Table.',
      },
      {
        heading: '3. Style each slide (Design tab)',
        detail: 'Choose from 6 themes, 6 layouts, fonts, photos, charts, accent icons, and smooth animations.',
      },
      {
        heading: '4. Rehearse, present & export (Deck tab)',
        detail: 'Reorder, duplicate, or delete slides (with Yes/No confirmation), rehearse with AI coaching, cast full-screen with a laser pointer & speaker notes, or export real PowerPoint (.pptx) and PDF/HTML.',
      },
    ],
    buttonsGuide: [
      { name: 'Back / Home', does: 'Back steps back one screen, slide, or drawer. Home returns straight to the dashboard.' },
      { name: 'Undo / Redo / Save', does: 'Reverse edits safely or save a backup file to Sage Connect/Presentations.' },
      { name: 'Decks', does: 'Switch between presentations, create a new deck from a template, or delete old decks.' },
      { name: 'Present', does: 'Full-screen slideshow with timer, laser pointer, speaker notes & keyboard arrows.' },
      { name: 'Export', does: 'Download as real PowerPoint (.pptx), printable HTML/PDF slides, or JSON backup.' },
    ],
    tips: [
      'Use Arrow Left/Right or Spacebar to move slides during Present mode, and Esc to exit back to editing.',
    ],
  },
  {
    id: 'messages',
    tabLabel: 'Messages',
    title: 'Messages, Groups & Live Calls',
    subtitle: 'Private 1-to-1 chats, team groups, search by phone/email, voice & video calling.',
    icon: 'fa-comments',
    accent: 'from-emerald-600 to-teal-500',
    targetModal: 'messages',
    targetLabel: 'Open Messages',
    summary:
      'Chat privately with any teammate or group inside the dark doodle-wallpaper chat screen. Search a person by phone number or email and tap + to add them directly to your Chats tab.',
    steps: [
      {
        heading: '1. Find a teammate & start chatting',
        detail: 'Open Message, use search to find a name, phone number, or email, then tap the + button to pin them directly in your Chats list.',
      },
      {
        heading: '2. Reply, react & save media',
        detail: 'Tap any message to add reactions, reply with a quote bar, forward, pin, bookmark, edit, delete (with Yes/No confirm), or save attached media to Sage Connect/Media.',
      },
      {
        heading: '3. Start Voice or Video calls',
        detail: 'Tap the phone or video camera icon in the chat header. Allow microphone/camera permissions when prompted.',
      },
    ],
    buttonsGuide: [
      { name: 'Emoji & Attach', does: 'Send emojis, photos, documents, or camera snaps inside the chat pill.' },
      { name: 'Video / Phone icons', does: 'Start an instant video or voice call with that person.' },
      { name: '3-dot menu', does: 'Search inside chat, mute, block, view saved items, or clear chat history (asks Yes/No).' },
    ],
    tips: [
      'Sending 1–3 emojis by themselves displays them extra large for expressive replies.',
      'If your microphone is blocked, open Settings > Storage & Sync / Permissions to re-test it.',
    ],
  },
  {
    id: 'tasks',
    tabLabel: 'Tasks',
    title: 'Tasks & Team Workflow',
    subtitle: 'Stay organized with priorities, assignees, dates, alarms & Done/Undone filters.',
    icon: 'fa-list-check',
    accent: 'from-orange-500 to-rose-500',
    targetModal: 'tasks',
    targetLabel: 'Open Tasks',
    summary:
      'Track every assignment cleanly. Completed task counts automatically power Sage AI’s team productivity insights so managers know who is moving work forward.',
    steps: [
      {
        heading: '1. Add a new task',
        detail: 'Tap + to create a task with title, description, priority (High / Medium / Low), date, time, repeat rule, and alarm.',
      },
      {
        heading: '2. Filter Done & Undone',
        detail: 'Switch cleanly between Done and Undone tabs at the bottom to focus only on pending items.',
      },
      {
        heading: '3. Manage safely with confirmations',
        detail: 'Use the Options menu to view, edit, jump to date, save, or delete tasks—every delete confirms with Yes / No.',
      },
    ],
    buttonsGuide: [
      { name: '+ Button', does: 'Open the full Create / Edit Task form.' },
      { name: 'Options menu', does: 'View, New, Edit, Delete, Delete all done/undone/all, Jump to date & Save.' },
    ],
    tips: [
      'Assign tasks to real team members so Sage AI can answer “who is the most hardworking?” accurately.',
    ],
  },
  {
    id: 'finance',
    tabLabel: 'Finance',
    title: 'Finance & Capital Hub',
    subtitle: 'Real Cash In, Cash Out, Wallet Balance, Clients & visual charts.',
    icon: 'fa-coins',
    accent: 'from-amber-500 to-yellow-600',
    targetModal: 'binance',
    targetLabel: 'Open Finance',
    summary:
      'Record real company income and expenses with zero fake numbers. View your live balance in USD or UGX, filter by client or category, and monitor spending breakdown charts.',
    steps: [
      {
        heading: '1. Record Cash In',
        detail: 'Select Bank Transfer, Mobile Money, Crypto/Binance, or Invoice Paid, enter the amount & optional client name, and save.',
      },
      {
        heading: '2. Record Cash Out',
        detail: 'Choose payout channel (Bank, Crypto, Mobile Money, or Supplier/Labor), tag the expense purpose, and confirm.',
      },
      {
        heading: '3. Track Clients & Balance',
        detail: 'Open the Wallet tab to review total Cash In, total Cash Out, and full transaction progress—delete any entry safely with Yes/No confirmation.',
      },
    ],
    buttonsGuide: [
      { name: 'Dashboard', does: 'Live pie chart breakdown, trend line & quick action shortcuts.' },
      { name: 'Wallet', does: 'Total balance, Cash In vs Cash Out summary & full ledger.' },
      { name: 'Cash In / Cash Out', does: 'Fast entry forms for deposits, invoices, payouts & expenses.' },
    ],
    tips: [
      'Adding client names to Cash In records automatically updates your Top Clients ranking.',
    ],
  },
  {
    id: 'storage',
    tabLabel: 'Storage',
    title: 'Sage Connect Folder & App Code',
    subtitle: 'Save files permanently to your phone/PC storage and download your app source code.',
    icon: 'fa-folder-open',
    accent: 'from-slate-700 to-blue-700',
    image: deviceStorageImg,
    imageCaption: 'Files saved into your Sage Connect folder stay on your device even if you uninstall the app.',
    targetModal: 'settings',
    targetLabel: 'Open Settings',
    summary:
      'Connect a real “Sage Connect” folder on your phone or computer so Documents, Presentations, Chats, Finance exports, Media, and Backups are stored outside the browser and remain safe even after uninstalling the app.',
    steps: [
      {
        heading: '1. Connect your folder',
        detail: 'Go to Settings > Storage & Sync and tap Connect Sage Connect Folder to choose where on your device to create it.',
      },
      {
        heading: '2. Automatic subfolders',
        detail: 'Sage Connect creates Documents, Presentations, Chats, Finance, Media, and Backups automatically.',
      },
      {
        heading: '3. Download all app source code (.zip)',
        detail: 'Inside Settings > Storage & Sync, tap “Download All App Codes (.zip)” to download a clean copy of the complete app source code.',
      },
    ],
    buttonsGuide: [
      { name: 'Connect Folder', does: 'Creates the real Sage Connect folder on your device storage (or uses direct download fallback on unsupported browsers).' },
      { name: 'Download App Code (.zip)', does: 'Packages all clean project source files into one downloadable ZIP archive.' },
      { name: 'Settings Search', does: 'Quickly find any toggle, permission, sync option, or help guide.' },
    ],
    tips: [
      'Your secret API keys and runtime database files are automatically excluded from source code ZIP exports for safety.',
    ],
  },
];

interface UserManualHubProps {
  onBack: () => void;
  onOpenModal: (modal: ActiveModalType) => void;
}

export default function UserManualHub({ onBack, onOpenModal }: UserManualHubProps) {
  const [selectedId, setSelectedId] = useState<string>('start');
  const [query, setQuery] = useState('');

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SECTIONS;
    return SECTIONS.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.subtitle.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.steps.some((st) => st.heading.toLowerCase().includes(q) || st.detail.toLowerCase().includes(q)) ||
        s.buttonsGuide.some((b) => b.name.toLowerCase().includes(q) || b.does.toLowerCase().includes(q)) ||
        s.tips.some((t) => t.toLowerCase().includes(q))
    );
  }, [query]);

  const activeSection =
    filteredSections.find((s) => s.id === selectedId) || filteredSections[0] || null;

  return (
    <div className="flex flex-col h-full bg-[#f4f7fb] text-slate-900 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-white border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 flex items-center gap-1.5 text-xs font-extrabold cursor-pointer shrink-0"
        >
          <i className="fa-solid fa-arrow-left text-xs" />
          <span>Back</span>
        </button>

        <div className="text-center min-w-0 flex-1">
          <h2 className="text-sm font-extrabold text-slate-900 truncate">User Manual</h2>
          <p className="text-[11px] text-slate-500 truncate">Complete illustrated guide to Sage Connect</p>
        </div>

        <button
          type="button"
          onClick={() => onOpenModal('sage')}
          className="h-9 px-3 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-extrabold cursor-pointer shrink-0 flex items-center gap-1"
        >
          <i className="fa-solid fa-sparkles text-[11px]" />
          <span>Ask AI</span>
        </button>
      </div>

      {/* Search Bar */}
      <div className="px-3 pt-2.5 pb-2 bg-white border-b border-slate-200/80 shrink-0 space-y-2">
        <div className="flex items-center gap-2 bg-slate-100 border border-slate-200 rounded-xl px-3 py-2">
          <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search any feature, button, or question..."
            className="flex-1 min-w-0 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-slate-400 hover:text-slate-700 cursor-pointer text-xs"
            >
              ×
            </button>
          )}
        </div>

        {/* Section Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {filteredSections.map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => setSelectedId(sec.id)}
              className={`px-3 py-1.5 rounded-full text-[11.5px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeSection?.id === sec.id
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <i className={`fa-solid ${sec.icon} text-[10px]`} />
              <span>{sec.tabLabel}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
        {!activeSection ? (
          <div className="py-12 text-center space-y-2">
            <i className="fa-solid fa-book-open text-3xl text-slate-300" />
            <div className="text-sm font-extrabold text-slate-800">No guide topic matched “{query}”</div>
            <p className="text-xs text-slate-500">Try searching for “image”, “workspace”, “call”, “folder”, or “settings”.</p>
          </div>
        ) : (
          <div className="max-w-2xl mx-auto space-y-3.5 pb-6">
            {/* Hero Card */}
            <div className={`rounded-3xl bg-gradient-to-br ${activeSection.accent} p-4 sm:p-5 text-white shadow-md space-y-2`}>
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 text-[10.5px] font-bold">
                    <i className={`fa-solid ${activeSection.icon}`} />
                    <span>{activeSection.tabLabel} Guide</span>
                  </div>
                  <h3 className="text-lg sm:text-xl font-extrabold leading-tight">{activeSection.title}</h3>
                  <p className="text-xs text-white/90 leading-relaxed">{activeSection.subtitle}</p>
                </div>
              </div>
              {activeSection.targetModal && activeSection.targetLabel && (
                <button
                  type="button"
                  onClick={() => onOpenModal(activeSection.targetModal!)}
                  className="mt-1 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-slate-900 text-xs font-extrabold cursor-pointer shadow-xs hover:bg-slate-50"
                >
                  <span>{activeSection.targetLabel}</span>
                  <i className="fa-solid fa-arrow-right text-[10px]" />
                </button>
              )}
            </div>

            {/* Illustrated Guide Picture */}
            {activeSection.image && (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                <img
                  src={activeSection.image}
                  alt={activeSection.imageCaption || activeSection.title}
                  className="w-full h-auto object-cover"
                />
                {activeSection.imageCaption && (
                  <div className="px-3.5 py-2.5 text-[11.5px] font-semibold text-slate-600 border-t border-slate-100 bg-slate-50/70">
                    <i className="fa-regular fa-image mr-1.5 text-blue-600" />
                    {activeSection.imageCaption}
                  </div>
                )}
              </div>
            )}

            {/* Overview Summary */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1.5 shadow-xs">
              <div className="text-xs font-extrabold uppercase tracking-wider text-blue-600">What It Does</div>
              <p className="text-[13px] text-slate-700 leading-relaxed">{activeSection.summary}</p>
            </div>

            {/* Step-by-Step */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs">
              <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-700">Step-by-Step Guide</div>
              <div className="space-y-2.5">
                {activeSection.steps.map((step, i) => (
                  <div key={i} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <div className="text-xs font-extrabold text-slate-900">{step.heading}</div>
                    <p className="text-xs text-slate-600 leading-relaxed">{step.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Every Button Explained */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 shadow-xs">
              <div className="text-xs font-extrabold uppercase tracking-wider text-indigo-600">Every Button Explained</div>
              <div className="divide-y divide-slate-100">
                {activeSection.buttonsGuide.map((btn, i) => (
                  <div key={i} className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
                    <span className="inline-flex self-start px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 text-[11px] font-extrabold shrink-0">
                      {btn.name}
                    </span>
                    <span className="text-xs text-slate-700 leading-relaxed">{btn.does}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Helpful Tips */}
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                <i className="fa-solid fa-lightbulb" /> Helpful Tips
              </div>
              <ul className="space-y-1.5">
                {activeSection.tips.map((tip, i) => (
                  <li key={i} className="text-xs text-amber-950 leading-relaxed flex items-start gap-2">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-amber-600 shrink-0" />
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Prev / Next Section Footer */}
            <div className="flex items-center justify-between gap-2 pt-1">
              {(() => {
                const idx = filteredSections.findIndex((s) => s.id === activeSection.id);
                const prev = idx > 0 ? filteredSections[idx - 1] : null;
                const next = idx < filteredSections.length - 1 ? filteredSections[idx + 1] : null;
                return (
                  <>
                    <button
                      type="button"
                      disabled={!prev}
                      onClick={() => prev && setSelectedId(prev.id)}
                      className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-35 text-xs font-extrabold text-slate-800 cursor-pointer flex items-center gap-1.5"
                    >
                      <i className="fa-solid fa-arrow-left text-[10px]" />
                      <span>{prev ? prev.tabLabel : 'Start'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={!next}
                      onClick={() => next && setSelectedId(next.id)}
                      className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-35 text-xs font-extrabold text-white cursor-pointer flex items-center gap-1.5"
                    >
                      <span>{next ? `Next: ${next.tabLabel}` : 'Done'}</span>
                      {next && <i className="fa-solid fa-arrow-right text-[10px]" />}
                    </button>
                  </>
                );
              })()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
