import React, { useCallback, useEffect, useRef, useState } from 'react';
import { acquireMicrophoneOrCamera, playUiChime } from '../storage';
import {
  connectSageConnectFolder,
  getConnectedFolderInfo,
  isFolderPickerSupported,
  SAGE_FOLDER_NAME,
} from '../services/deviceFolderStorage';

type PermState = 'granted' | 'denied' | 'prompt' | 'unknown';

interface DevicePermissionsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  soundEnabled?: boolean;
  onEnableNotifications?: () => Promise<void> | void;
  onRequestLocation?: () => Promise<void> | void;
  gpsPermission?: 'granted' | 'denied' | 'prompt' | 'unknown' | 'unsupported';
  notifPermission?: NotificationPermission | 'unsupported';
}

function isInCrossOriginFrame(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export default function DevicePermissionsSheet({
  isOpen,
  onClose,
  soundEnabled = true,
  onEnableNotifications,
  onRequestLocation,
  gpsPermission = 'prompt',
  notifPermission = 'default',
}: DevicePermissionsSheetProps) {
  const [micState, setMicState] = useState<PermState>('prompt');
  const [camState, setCamState] = useState<PermState>('prompt');
  const [folderConnected, setFolderConnected] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [testingMic, setTestingMic] = useState(false);
  const [testingCam, setTestingCam] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const micStreamRef = useRef<MediaStream | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const camVideoRef = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const stopTests = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => undefined);
    }
    audioCtxRef.current = null;
    setTestingMic(false);
    setTestingCam(false);
    setMicLevel(0);
  }, []);

  const refreshStates = useCallback(async () => {
    if (navigator.permissions?.query) {
      try {
        const m = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        setMicState(m.state);
      } catch {
        setMicState('unknown');
      }
      try {
        const c = await navigator.permissions.query({ name: 'camera' as PermissionName });
        setCamState(c.state);
      } catch {
        setCamState('unknown');
      }
    }
    const info = await getConnectedFolderInfo().catch(() => ({ connected: false }));
    setFolderConnected(Boolean(info.connected));
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopTests();
      return;
    }
    void refreshStates();
    setFeedback(null);
    return () => stopTests();
  }, [isOpen, refreshStates, stopTests]);

  if (!isOpen) return null;

  const inIframe = isInCrossOriginFrame();
  const standaloneHref = typeof window !== 'undefined' ? window.location.href : '/';

  const handleAllowMic = async () => {
    stopTests();
    setBusyKey('mic');
    setFeedback(null);
    try {
      const res = await acquireMicrophoneOrCamera({ needVideo: false });
      if (!res.stream) {
        if (res.isBlocked) setMicState('denied');
        setFeedback({
          kind: 'err',
          text:
            res.errorMsg ||
            'Microphone blocked. Tap the lock/sliders icon in your browser bar → Permissions → Microphone → Allow.',
        });
        return;
      }
      setMicState('granted');
      micStreamRef.current = res.stream;
      setTestingMic(true);
      playUiChime(soundEnabled, 860);
      setFeedback({
        kind: 'ok',
        text: 'Microphone allowed! Speak now to see the live volume bar respond.',
      });

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(res.stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i];
          const avg = sum / buf.length;
          setMicLevel(Math.min(100, Math.round(avg * 2.1)));
          rafRef.current = requestAnimationFrame(tick);
        };
        tick();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleAllowCamera = async () => {
    stopTests();
    setBusyKey('cam');
    setFeedback(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setFeedback({ kind: 'err', text: 'Camera is not supported in this browser view.' });
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user' },
        audio: false,
      });
      camStreamRef.current = stream;
      setCamState('granted');
      setTestingCam(true);
      playUiChime(soundEnabled, 840);
      setFeedback({ kind: 'ok', text: 'Camera allowed and working smoothly for video calls!' });
      window.setTimeout(() => {
        if (camVideoRef.current) {
          camVideoRef.current.srcObject = stream;
          void camVideoRef.current.play().catch(() => undefined);
        }
      }, 60);
    } catch (err: unknown) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCamState('denied');
        setFeedback({
          kind: 'err',
          text: 'Camera was blocked. Tap the lock/sliders icon in your browser bar → Permissions → Camera → Allow.',
        });
      } else {
        setFeedback({
          kind: 'err',
          text: 'Could not open camera right now. Close any other camera app and try again.',
        });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleAllowFiles = async () => {
    setBusyKey('files');
    setFeedback(null);
    try {
      if (!isFolderPickerSupported()) {
        setFeedback({
          kind: 'ok',
          text: 'Your phone allows Gallery & File uploads directly whenever you tap Attach or Photo inside chats and Workspace. Direct folder linking works in Chrome/Edge on Android or PC.',
        });
        return;
      }
      const res = await connectSageConnectFolder();
      if (res.connected) {
        setFolderConnected(true);
        setFeedback({
          kind: 'ok',
          text: `${SAGE_FOLDER_NAME} folder connected! Saved files and backups stay safely on your device.`,
        });
        playUiChime(soundEnabled, 880);
      } else {
        setFeedback({ kind: 'err', text: 'Folder connection was cancelled or denied.' });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleAllowNotifications = async () => {
    setBusyKey('notif');
    setFeedback(null);
    try {
      if (onEnableNotifications) {
        await onEnableNotifications();
        setFeedback({ kind: 'ok', text: 'Notification prompt sent. Allow alerts to hear incoming calls.' });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleAllowLocation = async () => {
    setBusyKey('loc');
    setFeedback(null);
    try {
      if (onRequestLocation) {
        await onRequestLocation();
        setFeedback({ kind: 'ok', text: 'Location request sent for Live Maps.' });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const statusBadge = (st: string) => {
    if (st === 'granted' || st === 'connected') {
      return (
        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold shrink-0">
          Allowed
        </span>
      );
    }
    if (st === 'denied') {
      return (
        <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-extrabold shrink-0">
          Blocked
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 text-[10px] font-extrabold shrink-0">
        Tap Allow
      </span>
    );
  };

  const anyMediaBlocked = micState === 'denied' || camState === 'denied';

  return (
    <div
      className="fixed inset-0 z-[4100] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Phone permissions setup"
    >
      <div className="w-full max-w-[440px] max-h-[92dvh] rounded-[24px] bg-[#0f172a] border border-slate-700/80 text-white shadow-2xl flex flex-col overflow-hidden">
        <header className="px-5 py-4 bg-gradient-to-r from-[#122e66] to-[#0b4b5c] flex items-center justify-between gap-2 shrink-0">
          <div>
            <h3 className="text-base font-black tracking-tight">Device Permissions</h3>
            <p className="text-[11px] text-sky-200/90">
              Enable mic, camera, files &amp; alerts for smooth calls and chat.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopTests();
              onClose();
            }}
            aria-label="Close permissions"
            className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-xmark text-sm" />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          {feedback && (
            <div
              className={`rounded-2xl px-3.5 py-2.5 text-xs font-semibold border ${
                feedback.kind === 'ok'
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-100'
                  : 'bg-rose-500/15 border-rose-400/40 text-rose-100'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {(anyMediaBlocked || inIframe) && (
            <div className="rounded-2xl bg-amber-500/15 border border-amber-400/40 p-3 space-y-2 text-[11px] text-amber-100 leading-relaxed">
              <div className="font-extrabold flex items-center gap-1.5">
                <i className="fa-solid fa-circle-info text-amber-300" />
                <span>Quick Phone Fix (2 Taps)</span>
              </div>
              <p>
                If Chrome says blocked, tap the <strong>lock / sliders icon</strong> at the top of your browser bar → <strong>Permissions</strong> → allow <strong>Microphone</strong> &amp; <strong>Camera</strong>.
              </p>
              {inIframe && (
                <a
                  href={standaloneHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-[11px]"
                >
                  <i className="fa-solid fa-arrow-up-right-from-square" />
                  <span>Open Full App in Chrome</span>
                </a>
              )}
            </div>
          )}

          {/* Live Mic Meter when testing */}
          {testingMic && (
            <div className="rounded-2xl bg-emerald-950/70 border border-emerald-500/40 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-bold text-emerald-200">
                <span>Live Microphone Test</span>
                <button
                  type="button"
                  onClick={stopTests}
                  className="text-rose-300 hover:underline cursor-pointer"
                >
                  Stop
                </button>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-900 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-75"
                  style={{ width: `${Math.max(6, micLevel)}%` }}
                />
              </div>
            </div>
          )}

          {/* Live Camera Preview when testing */}
          {testingCam && (
            <div className="rounded-2xl overflow-hidden border border-sky-400/40 bg-black relative">
              <video ref={camVideoRef} muted playsInline autoPlay className="w-full h-36 object-cover scale-x-[-1]" />
              <button
                type="button"
                onClick={stopTests}
                className="absolute top-2 right-2 px-2.5 py-1 rounded-lg bg-slate-900/80 text-white text-[10px] font-bold cursor-pointer"
              >
                Stop Preview
              </button>
            </div>
          )}

          {/* Permission Cards */}
          {[
            {
              key: 'mic',
              icon: 'fa-microphone',
              color: 'bg-emerald-500/20 text-emerald-300',
              title: 'Microphone',
              desc: 'Voice calls, live Sage AI voice & voice notes',
              state: micState,
              btn: micState === 'granted' ? 'Test Mic' : 'Allow Mic',
              onClick: () => void handleAllowMic(),
            },
            {
              key: 'cam',
              icon: 'fa-video',
              color: 'bg-sky-500/20 text-sky-300',
              title: 'Camera',
              desc: 'Two-way video calls & taking photos in chat',
              state: camState,
              btn: camState === 'granted' ? 'Test Cam' : 'Allow Cam',
              onClick: () => void handleAllowCamera(),
            },
            {
              key: 'files',
              icon: 'fa-folder-open',
              color: 'bg-indigo-500/20 text-indigo-300',
              title: 'Files & Gallery',
              desc: `Save to ${SAGE_FOLDER_NAME} folder & attach media`,
              state: folderConnected ? 'connected' : 'prompt',
              btn: folderConnected ? 'Connected' : 'Connect',
              onClick: () => void handleAllowFiles(),
            },
            {
              key: 'notif',
              icon: 'fa-bell',
              color: 'bg-amber-500/20 text-amber-300',
              title: 'Call & Message Alerts',
              desc: 'Ring alerts for incoming calls & new chats',
              state: notifPermission === 'granted' ? 'granted' : notifPermission === 'denied' ? 'denied' : 'prompt',
              btn: notifPermission === 'granted' ? 'On' : 'Allow',
              onClick: () => void handleAllowNotifications(),
            },
            {
              key: 'loc',
              icon: 'fa-location-dot',
              color: 'bg-teal-500/20 text-teal-300',
              title: 'Location (Optional)',
              desc: 'Live Maps & finding nearby teammates',
              state: gpsPermission === 'granted' ? 'granted' : gpsPermission === 'denied' ? 'denied' : 'prompt',
              btn: gpsPermission === 'granted' ? 'Allowed' : 'Allow',
              onClick: () => void handleAllowLocation(),
            },
          ].map((row) => (
            <div
              key={row.key}
              className="rounded-2xl bg-slate-900 border border-slate-700/70 p-3 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${row.color}`}>
                  <i className={`fa-solid ${row.icon} text-sm`} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold text-white truncate">{row.title}</span>
                    {statusBadge(row.state)}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">{row.desc}</div>
                </div>
              </div>
              <button
                type="button"
                disabled={busyKey === row.key}
                onClick={row.onClick}
                className="px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 text-[11px] font-extrabold cursor-pointer shrink-0"
              >
                {busyKey === row.key ? '…' : row.btn}
              </button>
            </div>
          ))}
        </div>

        <footer className="px-4 py-3 bg-slate-950/60 border-t border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => {
              stopTests();
              onClose();
            }}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#3c4be6] via-[#4b94f0] to-[#1bc4b6] text-white text-xs font-extrabold cursor-pointer"
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
