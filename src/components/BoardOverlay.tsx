import React, { useEffect, useState } from 'react';
import { ActiveModalType, CompanyInfo, CompanyWorkspace, MemberProfile } from '../types';
import { apiRequest, playUiChime } from '../storage';

export interface BoardItemDef {
  id: number;
  icon: string;
  label: string;
}

export const BOARD_ITEMS: BoardItemDef[] = [
  { id: 1, icon: 'fa-store', label: '1. Company Marketplace' },
  { id: 2, icon: 'fa-hands-holding-child', label: '2. Team Help Board' },
  { id: 3, icon: 'fa-bullhorn', label: '3. Company Announcements' },
  { id: 4, icon: 'fa-cloud-sun', label: '4. Live Weather Updates' },
  { id: 5, icon: 'fa-briefcase', label: '5. Company Roles & Openings' },
  { id: 6, icon: 'fa-address-book', label: '6. Company Member Directory' },
  { id: 7, icon: 'fa-sparkles', label: '7. Sage AI Executive Brief' },
  { id: 8, icon: 'fa-heart-pulse', label: '8. Health & Hydration Tracker' },
  { id: 9, icon: 'fa-wallet', label: '9. Company Budget & Expenses' },
  { id: 10, icon: 'fa-book-open', label: '10. Study Notes & Flashcards' },
  { id: 11, icon: 'fa-calendar-days', label: '11. Company Events & Meetups' },
  { id: 12, icon: 'fa-handshake', label: '12. Team Roles & Mentors' },
  { id: 13, icon: 'fa-stopwatch', label: '13. Focus Timer & Pomodoro' },
  { id: 14, icon: 'fa-bullseye', label: '14. Habit & Goal Streak' },
  { id: 15, icon: 'fa-chart-pie', label: '15. Live Workspace Totals' },
];

export type AppThemeId = 'light' | 'ocean' | 'emerald' | 'royal' | 'dark';

const THEME_OPTIONS: { id: AppThemeId; label: string; swatch: string }[] = [
  { id: 'light', label: 'Vibrant', swatch: 'linear-gradient(135deg,#38bdf8,#ffffff,#34d399)' },
  { id: 'ocean', label: 'Ocean', swatch: 'linear-gradient(135deg,#0284c7,#38bdf8,#bae6fd)' },
  { id: 'emerald', label: 'Emerald', swatch: 'linear-gradient(135deg,#059669,#34d399,#bbf7d0)' },
  { id: 'royal', label: 'Royal', swatch: 'linear-gradient(135deg,#6d28d9,#a855f7,#f472b6)' },
  { id: 'dark', label: 'Dark', swatch: 'linear-gradient(135deg,#0f172a,#1e293b,#38bdf8)' },
];

interface BoardOverlayProps {
  boardOpen: boolean;
  onCloseBoard: () => void;
  activeBoardId: number | null;
  onSelectBoardItem: (id: number | null) => void;
  getToken: () => Promise<string | null>;
  company: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  workspace: CompanyWorkspace;
  updateWorkspace: (updater: (prev: CompanyWorkspace) => CompanyWorkspace) => void;
  soundEnabled: boolean;
  onToggleSound?: () => void;
  systemActive?: boolean;
  onToggleSystemActive?: () => void;
  theme?: AppThemeId;
  onChangeTheme?: (theme: AppThemeId) => void;
  onOpenModal?: (modal: ActiveModalType) => void;
}

const MENU_QUICK_TOOLS: { label: string; icon: string; color: string; modal: ActiveModalType }[] = [
  { label: 'Meetings', icon: 'fa-people-group', color: 'text-violet-300', modal: 'meetings' },
  { label: 'Excel', icon: 'fa-table-cells', color: 'text-emerald-300', modal: 'excel' },
  { label: 'Calls', icon: 'fa-video', color: 'text-sky-300', modal: 'calls' },
  { label: 'Sage AI', icon: 'fa-wand-magic-sparkles', color: 'text-amber-300', modal: 'sage' },
  { label: 'Finance', icon: 'fa-wallet', color: 'text-teal-300', modal: 'binance' },
  { label: 'Calendar', icon: 'fa-calendar-days', color: 'text-rose-300', modal: 'calendar' },
  { label: 'Sage Count', icon: 'fa-scale-balanced', color: 'text-cyan-300', modal: 'sagecount' },
  { label: 'Charts', icon: 'fa-chart-pie', color: 'text-fuchsia-300', modal: 'charts' },
  { label: 'Comrades', icon: 'fa-user-group', color: 'text-indigo-300', modal: 'comrades' },
  { label: 'Learn', icon: 'fa-graduation-cap', color: 'text-lime-300', modal: 'learn' },
  { label: 'Quick Note', icon: 'fa-feather-pointed', color: 'text-orange-300', modal: 'quicknote' },
  { label: 'Calculator', icon: 'fa-calculator', color: 'text-slate-200', modal: 'calculator' },
];

export default function BoardOverlay({
  boardOpen,
  onCloseBoard,
  activeBoardId,
  onSelectBoardItem,
  getToken,
  company,
  currentMember,
  members,
  workspace,
  updateWorkspace,
  soundEnabled,
  onToggleSound,
  systemActive = true,
  onToggleSystemActive,
  theme = 'light',
  onChangeTheme,
  onOpenModal,
}: BoardOverlayProps) {
  const [boardExpanded, setBoardExpanded] = useState(false);
  // 1. Marketplace
  const [mkTitle, setMkTitle] = useState('');
  const [mkPrice, setMkPrice] = useState('');
  const [mkCat, setMkCat] = useState('Equipment');

  // 2. Help Board
  const [hpType, setHpType] = useState<'request' | 'offer'>('offer');
  const [hpTitle, setHpTitle] = useState('');
  const [hpDetails, setHpDetails] = useState('');

  // 3. Announcements
  const [annTitle, setAnnTitle] = useState('');
  const [annMsg, setAnnMsg] = useState('');

  // 4. Weather
  const [cityQuery, setCityQuery] = useState('');
  const [weatherInfo, setWeatherInfo] = useState<{
    city: string;
    temp: string;
    wind: string;
    condition: string;
  } | null>(null);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);

  // 5. Openings
  const [jobRole, setJobRole] = useState('');
  const [jobDept, setJobDept] = useState('');
  const [jobComp, setJobComp] = useState('');

  // 7. Sage AI Brief
  const [briefPrompt, setBriefPrompt] = useState('');
  const [briefResult, setBriefResult] = useState<string | null>(null);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);

  // 9. Budget
  const [expLabel, setExpLabel] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expKind, setExpKind] = useState<'expense' | 'income'>('expense');

  // 10. Flashcards
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');

  // 11. Events
  const [evTitle, setEvTitle] = useState('');
  const [evDate, setEvDate] = useState('');
  const [evLoc, setEvLoc] = useState('');

  // 13. Pomodoro
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [timerRunning, setTimerRunning] = useState(false);
  const [focusSessions, setFocusSessions] = useState(0);

  // 14. Habits
  const [newHabit, setNewHabit] = useState('');

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          setFocusSessions((s) => s + 1);
          playUiChime(soundEnabled, 880);
          return 25 * 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning, soundEnabled]);

  const fetchWeather = async () => {
    if (!cityQuery.trim()) return;
    setWeatherLoading(true);
    setWeatherError(null);
    try {
      const geoRes = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityQuery.trim())}&count=1`
      );
      const geo = await geoRes.json();
      if (!geo.results || !geo.results[0]) {
        setWeatherInfo(null);
        setWeatherError('City not found. Please check spelling.');
        return;
      }
      const { latitude, longitude, name, country } = geo.results[0];
      const wRes = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current_weather=true`
      );
      const wData = await wRes.json();
      if (!wData.current_weather) {
        setWeatherError('Weather data unavailable.');
        return;
      }
      const code = wData.current_weather.weathercode;
      const cond =
        code === 0 ? 'Clear Sky' : code < 4 ? 'Partly Cloudy' : code < 70 ? 'Rain / Drizzle' : 'Showers / Storm';
      setWeatherInfo({
        city: `${name}${country ? `, ${country}` : ''}`,
        temp: `${wData.current_weather.temperature}°C`,
        wind: `${wData.current_weather.windspeed} km/h`,
        condition: cond,
      });
    } catch {
      setWeatherError('Unable to reach live weather service.');
    } finally {
      setWeatherLoading(false);
    }
  };

  const generateAiBrief = async () => {
    setBriefLoading(true);
    setBriefError(null);
    try {
      const idToken = await getToken();
      if (!idToken) throw new Error('Please sign in again.');
      const prompt =
        briefPrompt.trim() ||
        `Give a concise executive brief for ${company.name} (${company.industry}) with 3 immediate priorities for a ${currentMember.role}.`;
      const res = await apiRequest<{ reply: string }>('/api/sage', {
        method: 'POST',
        token: idToken,
        body: {
          prompt,
          contextCompanyName: company.name,
          contextMemberName: currentMember.fullName,
        },
      });
      setBriefResult(res.reply);
    } catch (err: unknown) {
      setBriefError(err instanceof Error ? err.message : 'Sage AI failed.');
    } finally {
      setBriefLoading(false);
    }
  };

  const myHealth = workspace.healthLogs[currentMember.id] || {
    waterGlasses: 0,
    steps: 0,
    workoutMins: 0,
  };

  const myHabits = workspace.habits.filter((h) => h.ownerId === currentMember.id);
  const activeDef = BOARD_ITEMS.find((b) => b.id === activeBoardId);

  return (
    <>
      <div className={`slide-board ${boardOpen ? 'active' : ''}`}>
        <div className="board-header">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-black text-white shrink-0 shadow"
              style={{ backgroundColor: currentMember.color || '#2563eb' }}
            >
              {currentMember.initials}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-black text-white truncate">{currentMember.fullName}</div>
              <div className="text-[10.5px] text-sky-300 font-bold truncate">
                {currentMember.username ? `@${currentMember.username} · ` : ''}{company.name}
              </div>
            </div>
          </div>
          <button type="button" className="close-board" onClick={onCloseBoard} aria-label="Close menu">
            <i className="fa-solid fa-xmark" />
          </button>
        </div>

        <div className="board-items-list space-y-3">
          {/* Theme Switcher */}
          {onChangeTheme && (
            <div className="rounded-2xl bg-white/10 border border-white/10 p-3 space-y-2">
              <div className="text-[11px] font-black text-sky-300 flex items-center gap-1.5">
                <i className="fa-solid fa-palette" />
                <span>App Theme</span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {THEME_OPTIONS.map((t) => {
                  const active = theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        playUiChime(soundEnabled, 700);
                        onChangeTheme(t.id);
                      }}
                      className={`flex flex-col items-center gap-1 p-1.5 rounded-xl border cursor-pointer transition-all ${
                        active ? 'bg-white/20 border-sky-300 scale-105' : 'bg-white/5 border-transparent hover:bg-white/10'
                      }`}
                    >
                      <span
                        className="w-7 h-7 rounded-full border border-white/40 shadow-inner"
                        style={{ background: t.swatch }}
                      />
                      <span className="text-[9.5px] font-extrabold text-white">{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quick Preferences */}
          <div className="grid grid-cols-2 gap-2">
            {onToggleSound && (
              <button
                type="button"
                onClick={onToggleSound}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold text-white cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <i className={`fa-solid ${soundEnabled ? 'fa-volume-high text-emerald-300' : 'fa-volume-xmark text-slate-400'}`} />
                  <span>Sound</span>
                </span>
                <span className={`text-[10px] font-black ${soundEnabled ? 'text-emerald-300' : 'text-slate-400'}`}>
                  {soundEnabled ? 'ON' : 'OFF'}
                </span>
              </button>
            )}
            {onToggleSystemActive && (
              <button
                type="button"
                onClick={onToggleSystemActive}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold text-white cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <span className={`w-2.5 h-2.5 rounded-full ${systemActive ? 'bg-emerald-400' : 'bg-slate-400'}`} />
                  <span>Status</span>
                </span>
                <span className={`text-[10px] font-black ${systemActive ? 'text-emerald-300' : 'text-slate-400'}`}>
                  {systemActive ? 'LIVE' : 'AWAY'}
                </span>
              </button>
            )}
          </div>

          {/* Account & Settings */}
          {onOpenModal && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  playUiChime(soundEnabled, 640);
                  onCloseBoard();
                  onOpenModal('profile');
                }}
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-blue-600/80 hover:bg-blue-500 text-white text-xs font-black cursor-pointer"
              >
                <i className="fa-solid fa-user-circle" />
                <span>My Profile</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playUiChime(soundEnabled, 640);
                  onCloseBoard();
                  onOpenModal('settings');
                }}
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-black cursor-pointer"
              >
                <i className="fa-solid fa-gear" />
                <span>Settings</span>
              </button>
            </div>
          )}

          {/* Quick Tools */}
          {onOpenModal && (
            <div>
              <div className="text-[11px] font-black text-sky-300 mb-2 flex items-center gap-1.5">
                <i className="fa-solid fa-grip" />
                <span>Quick Tools</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {MENU_QUICK_TOOLS.map((tool) => (
                  <button
                    key={tool.label}
                    type="button"
                    onClick={() => {
                      playUiChime(soundEnabled, 640);
                      onCloseBoard();
                      onOpenModal(tool.modal);
                    }}
                    className="flex flex-col items-center justify-center gap-1 py-2.5 px-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[10px] font-bold cursor-pointer transition-colors"
                  >
                    <i className={`fa-solid ${tool.icon} ${tool.color} text-sm`} />
                    <span className="truncate max-w-full">{tool.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Collapsible Organization Board (15 Tools) */}
          <div className="rounded-2xl bg-white/5 border border-white/10 overflow-hidden">
            <button
              type="button"
              onClick={() => setBoardExpanded((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-black text-slate-200 hover:bg-white/10 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <i className="fa-solid fa-list-check text-sky-300" />
                <span>Organization Board (15 Tools)</span>
              </span>
              <i className={`fa-solid ${boardExpanded ? 'fa-chevron-up' : 'fa-chevron-down'} text-[11px]`} />
            </button>
            {boardExpanded && (
              <div className="p-2 pt-0 space-y-1.5">
                {BOARD_ITEMS.map((item) => (
                  <div
                    key={item.id}
                    className="board-item"
                    onClick={() => {
                      playUiChime(soundEnabled, 620);
                      onSelectBoardItem(item.id);
                    }}
                  >
                    <i className={`fa-solid ${item.icon}`} />
                    <span>{item.label}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {activeBoardId !== null && activeDef && (
        <div className="app-subpanel">
          <div className="subpanel-header">
            <button
              type="button"
              className="subpanel-back"
              onClick={() => onSelectBoardItem(null)}
            >
              <i className="fa-solid fa-arrow-left" />
            </button>
            <h3 className="text-sm font-extrabold text-slate-900 truncate px-2">
              {activeDef.label}
            </h3>
            <button
              type="button"
              className="subpanel-back"
              onClick={() => {
                onSelectBoardItem(null);
                onCloseBoard();
              }}
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>

          <div className="subpanel-body space-y-3">
            {/* 1. Company Marketplace */}
            {activeBoardId === 1 && (
              <>
                <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
                  <input
                    type="text"
                    placeholder="Item or service title..."
                    value={mkTitle}
                    onChange={(e) => setMkTitle(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="$ Price"
                      value={mkPrice}
                      onChange={(e) => setMkPrice(e.target.value)}
                      className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none"
                    />
                    <select
                      value={mkCat}
                      onChange={(e) => setMkCat(e.target.value)}
                      className="text-xs border border-slate-200 rounded-lg px-2 py-2 bg-white"
                    >
                      <option>Equipment</option>
                      <option>Office</option>
                      <option>Digital</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!mkTitle.trim()) return;
                      updateWorkspace((w) => ({
                        ...w,
                        marketplace: [
                          {
                            id: `mk-${Date.now()}`,
                            title: mkTitle.trim(),
                            price: mkPrice.trim() || '$0',
                            category: mkCat,
                            seller: currentMember.fullName,
                            sold: false,
                          },
                          ...w.marketplace,
                        ],
                      }));
                      setMkTitle('');
                      setMkPrice('');
                    }}
                    className="w-full bg-blue-600 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                  >
                    Post Listing
                  </button>
                </div>

                {workspace.marketplace.length === 0 ? (
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 text-center text-xs text-slate-500">
                    No marketplace listings in {company.name} yet.
                  </div>
                ) : (
                  workspace.marketplace.map((item) => (
                    <div key={item.id} className="bg-white p-3 rounded-2xl border border-slate-200 flex justify-between items-center">
                      <div>
                        <div className="text-xs font-extrabold text-slate-900">{item.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {item.category} · {item.seller}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs font-extrabold text-emerald-600">{item.price}</div>
                        <button
                          type="button"
                          onClick={() =>
                            updateWorkspace((w) => ({
                              ...w,
                              marketplace: w.marketplace.map((m) =>
                                m.id === item.id ? { ...m, sold: !m.sold } : m
                              ),
                            }))
                          }
                          className={`text-[10px] font-bold px-2 py-1 rounded-lg mt-1 cursor-pointer ${
                            item.sold ? 'bg-slate-200 text-slate-600' : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {item.sold ? 'Claimed' : 'Claim'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {/* 2. Team Help Board */}
            {activeBoardId === 2 && (
              <>
                <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setHpType('offer')}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        hpType === 'offer' ? 'bg-emerald-600 text-white' : 'bg-slate-100'
                      }`}
                    >
                      Offer Support
                    </button>
                    <button
                      type="button"
                      onClick={() => setHpType('request')}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        hpType === 'request' ? 'bg-amber-500 text-white' : 'bg-slate-100'
                      }`}
                    >
                      Request Help
                    </button>
                  </div>
                  <input
                    type="text"
                    placeholder="Title..."
                    value={hpTitle}
                    onChange={(e) => setHpTitle(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                  />
                  <textarea
                    rows={2}
                    placeholder="Details..."
                    value={hpDetails}
                    onChange={(e) => setHpDetails(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!hpTitle.trim()) return;
                      updateWorkspace((w) => ({
                        ...w,
                        helpPosts: [
                          {
                            id: `hp-${Date.now()}`,
                            type: hpType,
                            title: hpTitle.trim(),
                            author: currentMember.fullName,
                            details: hpDetails.trim(),
                          },
                          ...w.helpPosts,
                        ],
                      }));
                      setHpTitle('');
                      setHpDetails('');
                    }}
                    className="w-full bg-slate-900 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                  >
                    Post to Team
                  </button>
                </div>

                {workspace.helpPosts.length === 0 ? (
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 text-center text-xs text-slate-500">
                    No help posts yet.
                  </div>
                ) : (
                  workspace.helpPosts.map((p) => (
                    <div key={p.id} className="bg-white p-3 rounded-2xl border border-slate-200">
                      <span
                        className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded mb-1 ${
                          p.type === 'offer' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {p.type.toUpperCase()}
                      </span>
                      <div className="text-xs font-extrabold text-slate-900">{p.title}</div>
                      {p.details && <p className="text-[11px] text-slate-600 mt-1">{p.details}</p>}
                      <div className="text-[10px] text-slate-400 mt-1">By {p.author}</div>
                    </div>
                  ))
                )}
              </>
            )}

            {/* 3. Company Announcements */}
            {activeBoardId === 3 && (
              <>
                <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
                  <input
                    type="text"
                    placeholder="Announcement headline..."
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                  />
                  <textarea
                    rows={2}
                    placeholder="Broadcast message to all company members..."
                    value={annMsg}
                    onChange={(e) => setAnnMsg(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!annTitle.trim()) return;
                      updateWorkspace((w) => ({
                        ...w,
                        announcements: [
                          {
                            id: `ann-${Date.now()}`,
                            title: annTitle.trim(),
                            message: annMsg.trim(),
                            author: currentMember.fullName,
                            createdAt: new Date().toLocaleDateString(),
                          },
                          ...w.announcements,
                        ],
                      }));
                      setAnnTitle('');
                      setAnnMsg('');
                    }}
                    className="w-full bg-rose-600 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                  >
                    Publish Announcement
                  </button>
                </div>

                {workspace.announcements.length === 0 ? (
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 text-center text-xs text-slate-500">
                    No announcements yet.
                  </div>
                ) : (
                  workspace.announcements.map((a) => (
                    <div key={a.id} className="bg-white p-3 rounded-2xl border border-slate-200">
                      <div className="text-xs font-extrabold text-slate-900">{a.title}</div>
                      {a.message && <p className="text-xs text-slate-600 mt-1">{a.message}</p>}
                      <div className="text-[10px] text-slate-400 mt-1">
                        {a.author} · {a.createdAt}
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {/* 4. Live Weather */}
            {activeBoardId === 4 && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={cityQuery}
                    onChange={(e) => setCityQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void fetchWeather()}
                    placeholder="Enter your city (e.g. Kampala, Nairobi, London)..."
                    className="flex-1 text-xs bg-white border border-slate-200 rounded-xl px-3 py-2 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void fetchWeather()}
                    className="bg-blue-600 text-white text-xs font-bold px-4 rounded-xl cursor-pointer"
                  >
                    {weatherLoading ? '...' : 'Fetch'}
                  </button>
                </div>
                {weatherError && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs p-3 rounded-xl">
                    {weatherError}
                  </div>
                )}
                {weatherInfo && (
                  <div className="bg-gradient-to-br from-sky-500 to-indigo-600 text-white p-5 rounded-2xl shadow">
                    <div className="text-xs opacity-85">{weatherInfo.city}</div>
                    <div className="text-3xl font-extrabold my-1">{weatherInfo.temp}</div>
                    <div className="text-xs font-semibold">{weatherInfo.condition}</div>
                    <div className="text-[11px] opacity-85 mt-2">Wind: {weatherInfo.wind}</div>
                  </div>
                )}
              </div>
            )}

            {/* 5. Company Roles & Openings */}
            {activeBoardId === 5 && (
              <div className="space-y-3">
                <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
                  <input
                    type="text"
                    placeholder="Role Title"
                    value={jobRole}
                    onChange={(e) => setJobRole(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Department"
                      value={jobDept}
                      onChange={(e) => setJobDept(e.target.value)}
                      className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                    <input
                      type="text"
                      placeholder="Compensation"
                      value={jobComp}
                      onChange={(e) => setJobComp(e.target.value)}
                      className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!jobRole.trim()) return;
                      updateWorkspace((w) => ({
                        ...w,
                        jobOpenings: [
                          {
                            id: `job-${Date.now()}`,
                            role: jobRole.trim(),
                            department: jobDept.trim() || 'Operations',
                            compensation: jobComp.trim() || 'Competitive',
                            applicants: [],
                          },
                          ...w.jobOpenings,
                        ],
                      }));
                      setJobRole('');
                      setJobDept('');
                      setJobComp('');
                    }}
                    className="w-full bg-slate-900 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                  >
                    Post Opening
                  </button>
                </div>

                {workspace.jobOpenings.length === 0 ? (
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 text-center text-xs text-slate-500">
                    No openings posted in {company.name} yet.
                  </div>
                ) : (
                  workspace.jobOpenings.map((job) => {
                    const applied = job.applicants.includes(currentMember.id);
                    return (
                      <div key={job.id} className="bg-white p-3 rounded-2xl border border-slate-200 flex justify-between items-center">
                        <div>
                          <div className="text-xs font-extrabold text-slate-900">{job.role}</div>
                          <div className="text-[11px] text-slate-500">
                            {job.department} · {job.compensation}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateWorkspace((w) => ({
                              ...w,
                              jobOpenings: w.jobOpenings.map((j) =>
                                j.id === job.id
                                  ? {
                                      ...j,
                                      applicants: applied
                                        ? j.applicants.filter((id) => id !== currentMember.id)
                                        : [...j.applicants, currentMember.id],
                                    }
                                  : j
                              ),
                            }))
                          }
                          className={`text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer ${
                            applied ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-600 text-white'
                          }`}
                        >
                          {applied ? 'Applied' : 'Apply'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* 6. Company Directory & 12. Team Roles */}
            {(activeBoardId === 6 || activeBoardId === 12) && (
              <div className="space-y-2.5">
                {members.map((m) => (
                  <div key={m.id} className="bg-white p-3 rounded-2xl border border-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold text-white"
                        style={{ backgroundColor: m.color }}
                      >
                        {m.initials}
                      </span>
                      <div>
                        <div className="text-xs font-extrabold text-slate-900">
                          {m.fullName} {m.id === currentMember.id ? '(You)' : ''}
                        </div>
                        <div className="text-[10px] text-slate-500">{m.loginId}</div>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold bg-blue-50 text-blue-700 px-2.5 py-1 rounded-full">
                      {m.role}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* 7. Sage AI Executive Brief */}
            {activeBoardId === 7 && (
              <div className="space-y-3">
                <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2">
                  <textarea
                    rows={2}
                    placeholder={`Focus topic for ${company.name} brief (optional)...`}
                    value={briefPrompt}
                    onChange={(e) => setBriefPrompt(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 outline-none"
                  />
                  <button
                    type="button"
                    disabled={briefLoading}
                    onClick={() => void generateAiBrief()}
                    className="w-full bg-blue-600 text-white text-xs font-bold py-2.5 rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    {briefLoading ? 'Generating with Sage AI...' : 'Generate Executive Brief'}
                  </button>
                </div>
                {briefError && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs p-3 rounded-xl">
                    {briefError}
                  </div>
                )}
                {briefResult && (
                  <div className="bg-white p-4 rounded-2xl border border-slate-200 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                    {briefResult}
                  </div>
                )}
              </div>
            )}

            {/* 8. Health & Hydration Tracker */}
            {activeBoardId === 8 && (
              <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex justify-between items-center">
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">Hydration</div>
                    <div className="text-[11px] text-slate-500">{myHealth.waterGlasses} / 8 glasses</div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateWorkspace((w) => ({
                          ...w,
                          healthLogs: {
                            ...w.healthLogs,
                            [currentMember.id]: {
                              ...myHealth,
                              waterGlasses: Math.max(0, myHealth.waterGlasses - 1),
                            },
                          },
                        }))
                      }
                      className="w-8 h-8 rounded-lg bg-slate-100 font-bold cursor-pointer"
                    >
                      -
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateWorkspace((w) => ({
                          ...w,
                          healthLogs: {
                            ...w.healthLogs,
                            [currentMember.id]: {
                              ...myHealth,
                              waterGlasses: myHealth.waterGlasses + 1,
                            },
                          },
                        }))
                      }
                      className="w-8 h-8 rounded-lg bg-sky-600 text-white font-bold cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className="flex justify-between items-center pt-2 border-t border-slate-100">
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">Steps</div>
                    <div className="text-[11px] text-slate-500">{myHealth.steps.toLocaleString()}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateWorkspace((w) => ({
                        ...w,
                        healthLogs: {
                          ...w.healthLogs,
                          [currentMember.id]: { ...myHealth, steps: myHealth.steps + 500 },
                        },
                      }))
                    }
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                  >
                    +500 Steps
                  </button>
                </div>
              </div>
            )}

            {/* 9. Company Budget & Expenses */}
            {activeBoardId === 9 && (
              <div className="space-y-3">
                <div className="bg-slate-900 text-white p-4 rounded-2xl">
                  <div className="text-[11px] text-slate-400">Net Balance</div>
                  <div className="text-2xl font-extrabold text-emerald-400">
                    $
                    {workspace.expenses
                      .reduce((acc, e) => (e.kind === 'income' ? acc + e.amount : acc - e.amount), 0)
                      .toLocaleString()}
                  </div>
                </div>
                <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setExpKind('expense')}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        expKind === 'expense' ? 'bg-rose-600 text-white' : 'bg-slate-100'
                      }`}
                    >
                      Expense
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpKind('income')}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        expKind === 'income' ? 'bg-emerald-600 text-white' : 'bg-slate-100'
                      }`}
                    >
                      Income
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Label"
                      value={expLabel}
                      onChange={(e) => setExpLabel(e.target.value)}
                      className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                    <input
                      type="number"
                      placeholder="$"
                      value={expAmount}
                      onChange={(e) => setExpAmount(e.target.value)}
                      className="w-24 text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const amt = Number(expAmount);
                      if (!expLabel.trim() || !amt) return;
                      updateWorkspace((w) => ({
                        ...w,
                        expenses: [
                          {
                            id: `ex-${Date.now()}`,
                            label: expLabel.trim(),
                            amount: amt,
                            kind: expKind,
                            category: expKind === 'income' ? 'Income' : 'Expense',
                            date: new Date().toLocaleDateString(),
                          },
                          ...w.expenses,
                        ],
                      }));
                      setExpLabel('');
                      setExpAmount('');
                    }}
                    className="w-full bg-blue-600 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                  >
                    Add Entry
                  </button>
                </div>

                {workspace.expenses.map((ex) => (
                  <div key={ex.id} className="bg-white p-3 rounded-xl border border-slate-200 flex justify-between text-xs">
                    <div>
                      <div className="font-bold text-slate-900">{ex.label}</div>
                      <div className="text-[10px] text-slate-400">{ex.date}</div>
                    </div>
                    <span className={`font-extrabold ${ex.kind === 'income' ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {ex.kind === 'income' ? '+' : '-'}${ex.amount}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* 10. Flashcards */}
            {activeBoardId === 10 && (
              <div className="space-y-3">
                {workspace.flashcards.length > 0 && (() => {
                  const safeIdx = cardIdx % workspace.flashcards.length;
                  const card = workspace.flashcards[safeIdx];
                  return (
                    <>
                      <div
                        onClick={() => setFlipped(!flipped)}
                        className="bg-gradient-to-br from-indigo-600 to-blue-700 text-white p-6 rounded-2xl shadow cursor-pointer min-h-[130px] flex flex-col justify-center items-center text-center"
                      >
                        <div className="text-[10px] uppercase opacity-75 mb-2">
                          {flipped ? 'Answer' : `Card ${safeIdx + 1} / ${workspace.flashcards.length}`}
                        </div>
                        <div className="text-sm font-bold">{flipped ? card.back : card.front}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setFlipped(false);
                          setCardIdx((i) => i + 1);
                        }}
                        className="w-full bg-slate-900 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                      >
                        Next Card
                      </button>
                    </>
                  );
                })()}
                <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
                  <input
                    type="text"
                    placeholder="Front (Question / Term)"
                    value={newFront}
                    onChange={(e) => setNewFront(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                  />
                  <input
                    type="text"
                    placeholder="Back (Answer)"
                    value={newBack}
                    onChange={(e) => setNewBack(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newFront.trim() || !newBack.trim()) return;
                      updateWorkspace((w) => ({
                        ...w,
                        flashcards: [
                          ...w.flashcards,
                          { id: `fc-${Date.now()}`, front: newFront.trim(), back: newBack.trim(), mastered: false },
                        ],
                      }));
                      setNewFront('');
                      setNewBack('');
                    }}
                    className="w-full bg-emerald-600 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                  >
                    Save Flashcard
                  </button>
                </div>
              </div>
            )}

            {/* 11. Company Events */}
            {activeBoardId === 11 && (
              <div className="space-y-3">
                <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
                  <input
                    type="text"
                    placeholder="Event or meeting title..."
                    value={evTitle}
                    onChange={(e) => setEvTitle(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Date & time"
                      value={evDate}
                      onChange={(e) => setEvDate(e.target.value)}
                      className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                    <input
                      type="text"
                      placeholder="Location / Link"
                      value={evLoc}
                      onChange={(e) => setEvLoc(e.target.value)}
                      className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!evTitle.trim()) return;
                      updateWorkspace((w) => ({
                        ...w,
                        events: [
                          {
                            id: `ev-${Date.now()}`,
                            title: evTitle.trim(),
                            date: evDate.trim() || 'TBD',
                            location: evLoc.trim() || company.name,
                            rsvpMemberIds: [currentMember.id],
                          },
                          ...w.events,
                        ],
                      }));
                      setEvTitle('');
                      setEvDate('');
                      setEvLoc('');
                    }}
                    className="w-full bg-blue-600 text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                  >
                    Schedule Event
                  </button>
                </div>

                {workspace.events.map((ev) => {
                  const going = ev.rsvpMemberIds.includes(currentMember.id);
                  return (
                    <div key={ev.id} className="bg-white p-3 rounded-2xl border border-slate-200 flex justify-between items-center">
                      <div>
                        <div className="text-xs font-extrabold text-slate-900">{ev.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {ev.date} · {ev.location}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateWorkspace((w) => ({
                            ...w,
                            events: w.events.map((x) =>
                              x.id === ev.id
                                ? {
                                    ...x,
                                    rsvpMemberIds: going
                                      ? x.rsvpMemberIds.filter((id) => id !== currentMember.id)
                                      : [...x.rsvpMemberIds, currentMember.id],
                                  }
                                : x
                            ),
                          }))
                        }
                        className={`text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer ${
                          going ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-900 text-white'
                        }`}
                      >
                        {going ? 'Going' : 'RSVP'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 13. Focus Timer & Pomodoro */}
            {activeBoardId === 13 && (
              <div className="bg-white p-5 rounded-2xl border border-slate-200 text-center space-y-4">
                <div className="text-xs font-bold text-slate-500">
                  Completed Sessions: <strong className="text-emerald-600">{focusSessions}</strong>
                </div>
                <div className="text-4xl font-extrabold text-slate-900 font-mono">
                  {String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:
                  {String(secondsLeft % 60).padStart(2, '0')}
                </div>
                <div className="flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTimerRunning(!timerRunning)}
                    className={`px-5 py-2.5 rounded-xl text-xs font-extrabold text-white cursor-pointer ${
                      timerRunning ? 'bg-amber-500' : 'bg-emerald-600'
                    }`}
                  >
                    {timerRunning ? 'Pause' : 'Start Focus'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTimerRunning(false);
                      setSecondsLeft(25 * 60);
                    }}
                    className="px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-200 text-slate-800 cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
              </div>
            )}

            {/* 14. Habits */}
            {activeBoardId === 14 && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Add personal habit..."
                    value={newHabit}
                    onChange={(e) => setNewHabit(e.target.value)}
                    className="flex-1 text-xs bg-white border border-slate-200 rounded-xl px-3 py-2 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newHabit.trim()) return;
                      updateWorkspace((w) => ({
                        ...w,
                        habits: [
                          ...w.habits,
                          {
                            id: `hb-${Date.now()}`,
                            name: newHabit.trim(),
                            streak: 0,
                            doneToday: false,
                            ownerId: currentMember.id,
                          },
                        ],
                      }));
                      setNewHabit('');
                    }}
                    className="bg-emerald-600 text-white text-xs font-bold px-4 rounded-xl cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {myHabits.map((h) => (
                  <div
                    key={h.id}
                    onClick={() =>
                      updateWorkspace((w) => ({
                        ...w,
                        habits: w.habits.map((x) =>
                          x.id === h.id
                            ? {
                                ...x,
                                doneToday: !x.doneToday,
                                streak: !x.doneToday ? x.streak + 1 : Math.max(0, x.streak - 1),
                              }
                            : x
                        ),
                      }))
                    }
                    className="bg-white p-3 rounded-2xl border border-slate-200 flex justify-between items-center cursor-pointer"
                  >
                    <span className="text-xs font-bold text-slate-900">{h.name}</span>
                    <span className="text-[11px] font-extrabold text-amber-600">
                      {h.doneToday ? 'Done · ' : ''}
                      {h.streak}d
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* 15. Live Workspace Totals */}
            {activeBoardId === 15 && (
              <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-2 text-xs">
                <div className="font-extrabold text-slate-900">{company.name} Totals</div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span>Members</span>
                  <strong>{members.length}</strong>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span>Documents</span>
                  <strong>{workspace.documents.length}</strong>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span>Tasks</span>
                  <strong>{workspace.tasks.length}</strong>
                </div>
                <div className="flex justify-between py-1">
                  <span>Groups</span>
                  <strong>{workspace.groups.length}</strong>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
