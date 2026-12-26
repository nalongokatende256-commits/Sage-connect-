import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SageContextPayload } from '../types';

export type SageVoiceName = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';

const VOICE_OPTIONS: { id: SageVoiceName; label: string; tone: string }[] = [
  { id: 'Zephyr', label: 'Zephyr', tone: 'Warm & natural' },
  { id: 'Kore', label: 'Kore', tone: 'Clear & calm' },
  { id: 'Puck', label: 'Puck', tone: 'Friendly & upbeat' },
  { id: 'Charon', label: 'Charon', tone: 'Deep & steady' },
  { id: 'Fenrir', label: 'Fenrir', tone: 'Rich & confident' },
];

const VOICE_STORAGE_KEY = 'sage_ai_preferred_voice';

type CallPhase =
  | 'permission'
  | 'connecting'
  | 'listening'
  | 'recording'
  | 'thinking'
  | 'speaking'
  | 'muted'
  | 'error';

interface SageVoiceCallOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  getToken: () => Promise<string | null>;
  memberName: string;
  companyName: string;
  history: { role: 'user' | 'model'; text: string }[];
  contextPayload: SageContextPayload;
  onAppendTurn: (userText: string, modelText: string) => void;
}

function base64FromBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read audio clip.'));
    reader.readAsDataURL(blob);
  });
}

function formatCallTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

export default function SageVoiceCallOverlay({
  isOpen,
  onClose,
  getToken,
  memberName,
  companyName,
  history,
  contextPayload,
  onAppendTurn,
}: SageVoiceCallOverlayProps) {
  const [phase, setPhase] = useState<CallPhase>('connecting');
  const [voice, setVoice] = useState<SageVoiceName>(() => {
    try {
      const saved = localStorage.getItem(VOICE_STORAGE_KEY) as SageVoiceName | null;
      return VOICE_OPTIONS.some((v) => v.id === saved) ? (saved as SageVoiceName) : 'Zephyr';
    } catch {
      return 'Zephyr';
    }
  });
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [callSeconds, setCallSeconds] = useState(0);
  const [level, setLevel] = useState(0); // 0..1 audio amplitude driving the orb
  const [lastUserLine, setLastUserLine] = useState('');
  const [lastAiLine, setLastAiLine] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [typedFallback, setTypedFallback] = useState('');
  const [micAvailable, setMicAvailable] = useState(true);

  const mountedRef = useRef(false);
  const phaseRef = useRef<CallPhase>('connecting');
  phaseRef.current = phase;
  const mutedRef = useRef(false);
  mutedRef.current = muted;
  const speakerRef = useRef(true);
  speakerRef.current = speakerOn;
  const voiceRef = useRef<SageVoiceName>(voice);
  voiceRef.current = voice;
  const historyRef = useRef(history);
  historyRef.current = history;

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const outAnalyserRef = useRef<AnalyserNode | null>(null);
  const outAudioRef = useRef<HTMLAudioElement | null>(null);
  const outAudioUrlRef = useRef<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // VAD tracking
  const speechActiveRef = useRef(false);
  const manualStopRef = useRef(false);
  const speechStartTsRef = useRef(0);
  const silenceStartTsRef = useRef(0);
  const noiseFloorRef = useRef(0.014);
  const greetedRef = useRef(false);

  const stopOutputAudio = useCallback(() => {
    if (outAudioRef.current) {
      outAudioRef.current.pause();
      outAudioRef.current.currentTime = 0;
    }
    if (outAudioUrlRef.current) {
      URL.revokeObjectURL(outAudioUrlRef.current);
      outAudioUrlRef.current = null;
    }
    outAnalyserRef.current = null;
  }, []);

  const stopRecorderSilently = useCallback(() => {
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.onstop = null;
        rec.stop();
      } catch {
        // ignore
      }
    }
    chunksRef.current = [];
    speechActiveRef.current = false;
  }, []);

  const teardownAll = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    stopRecorderSilently();
    stopOutputAudio();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    micAnalyserRef.current = null;
  }, [stopOutputAudio, stopRecorderSilently]);

  // Call duration timer
  useEffect(() => {
    if (!isOpen) return;
    setCallSeconds(0);
    const id = window.setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isOpen]);

  const ensureAudioContext = () => {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new Ctor();
    }
    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  };

  // Forward declaration refs so callbacks can safely loop hands-free
  const beginListeningRef = useRef<() => void>(() => {});
  const sendTurnRef = useRef<(opts: { audioBlob?: Blob; transcript?: string }) => Promise<void>>(
    async () => {}
  );

  // Play WAV audio returned by Gemini 3.8 Flash Lite TTS with live orb amplitude
  const playWavBase64 = useCallback(
    async (base64: string, mimeType = 'audio/wav'): Promise<void> => {
      if (!speakerRef.current) return;
      stopOutputAudio();
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: mimeType });
      const url = URL.createObjectURL(blob);
      outAudioUrlRef.current = url;

      const audio = new Audio(url);
      audio.preload = 'auto';
      outAudioRef.current = audio;

      // Hook up analyser so the orb dances organically to Sage AI's actual voice!
      try {
        const ctx = ensureAudioContext();
        const src = ctx.createMediaElementSource(audio);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        src.connect(analyser);
        analyser.connect(ctx.destination);
        outAnalyserRef.current = analyser;
      } catch {
        outAnalyserRef.current = null;
      }

      setPhase('speaking');
      await new Promise<void>((resolve) => {
        audio.onended = () => resolve();
        audio.onerror = () => resolve();
        audio.play().catch(() => resolve());
      });
      outAnalyserRef.current = null;
    },
    [stopOutputAudio]
  );

  // Instant zero-latency spoken fallback when cloud TTS takes >2.6s or is unavailable
  const speakInstantFallback = useCallback(async (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !speakerRef.current) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = 1.03;
      const voices = window.speechSynthesis.getVoices();
      const natural = voices.find((v) => /en[-_]/i.test(v.lang) && /natural|google|samantha|aria|jenny/i.test(v.name));
      if (natural) utter.voice = natural;
      setPhase('speaking');
      await new Promise<void>((resolve) => {
        const safety = window.setTimeout(resolve, 6000);
        utter.onend = () => {
          window.clearTimeout(safety);
          resolve();
        };
        utter.onerror = () => {
          window.clearTimeout(safety);
          resolve();
        };
        window.speechSynthesis.speak(utter);
      });
    } catch {
      // Ignore synthesis errors cleanly
    }
  }, []);

  // Send either recorded audio clip or typed text to single fast /api/sage/voice-turn endpoint
  const sendTurn = useCallback(
    async ({ audioBlob, transcript }: { audioBlob?: Blob; transcript?: string }) => {
      if (!mountedRef.current) return;
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      setStatusError(null);
      setPhase('thinking');
      setLevel(0.25);

      try {
        const token = await getToken();
        if (!token) throw new Error('Please sign in or enter Guest Mode first.');

        let audioBase64: string | undefined;
        let mimeType: string | undefined;
        if (audioBlob) {
          if (audioBlob.size < 1600) {
            // Too short / empty tap — silently resume listening
            if (mountedRef.current && !mutedRef.current) beginListeningRef.current();
            return;
          }
          audioBase64 = await base64FromBlob(audioBlob);
          mimeType = audioBlob.type || 'audio/webm';
        }

        const resp = await fetch('/api/sage/voice-turn', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            transcript,
            audioBase64,
            mimeType,
            history: historyRef.current.slice(-6),
            voice: voiceRef.current,
            contextCompanyName: companyName,
            contextMemberName: memberName,
            contextDetails: contextPayload,
          }),
          signal: ctrl.signal,
        });

        const data = (await resp.json()) as {
          userText?: string;
          replyText?: string;
          audioBase64?: string | null;
          mimeType?: string;
          ttsError?: string;
          error?: string;
        };

        if (!resp.ok) {
          throw new Error(data.error || 'Could not reach Sage AI voice.');
        }

        if (!mountedRef.current) return;

        if (!data.userText || !data.replyText) {
          // Heard only silence — seamlessly go back to listening
          if (!mutedRef.current && streamRef.current) beginListeningRef.current();
          else setPhase(mutedRef.current ? 'muted' : 'listening');
          return;
        }

        setLastUserLine(data.userText);
        setLastAiLine(data.replyText);
        onAppendTurn(data.userText, data.replyText);

        if (data.audioBase64 && speakerRef.current) {
          await playWavBase64(data.audioBase64, data.mimeType || 'audio/wav');
        } else if (speakerRef.current) {
          await speakInstantFallback(data.replyText);
        }

        if (mountedRef.current) {
          if (mutedRef.current) setPhase('muted');
          else if (streamRef.current) beginListeningRef.current();
          else setPhase('listening');
        }
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Voice call error.';
        if (mountedRef.current) {
          setStatusError(msg);
          setPhase('error');
        }
      }
    },
    [companyName, contextPayload, getToken, memberName, onAppendTurn, playWavBase64, speakInstantFallback]
  );
  sendTurnRef.current = sendTurn;

  // Start capturing microphone audio with automatic silence detection (VAD)
  const beginListening = useCallback(() => {
    if (!mountedRef.current || mutedRef.current) {
      setPhase('muted');
      return;
    }
    const stream = streamRef.current;
    if (!stream) {
      setPhase('permission');
      return;
    }

    stopRecorderSilently();
    setPhase('listening');

    const mimeType = pickSupportedAudioMime();
    try {
      const rec = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      speechActiveRef.current = false;
      speechStartTsRef.current = 0;
      silenceStartTsRef.current = 0;

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || mimeType || 'audio/webm' });
        chunksRef.current = [];
        const spoke = speechActiveRef.current || manualStopRef.current;
        speechActiveRef.current = false;
        manualStopRef.current = false;
        if (spoke && blob.size > 300 && mountedRef.current && (phaseRef.current === 'recording' || phaseRef.current === 'listening')) {
          void sendTurnRef.current({ audioBlob: blob });
        }
      };

      rec.start(250);
      recorderRef.current = rec;
    } catch {
      setStatusError('Could not start microphone recorder on this browser.');
      setMicAvailable(false);
    }
  }, [stopRecorderSilently]);
  beginListeningRef.current = beginListening;

  // Request Microphone permission & start live VAD + greeting
  const requestMicAndStart = useCallback(async () => {
    setStatusError(null);
    setPhase('connecting');

    // Unlock audio playback immediately inside gesture so Sage AI replies are always audible
    try {
      const ctx = ensureAudioContext();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
    } catch {
      // ignore
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicAvailable(false);
      setStatusError('Microphone is not available in this view—open the full app in Chrome or type below and Sage AI will reply aloud.');
      setPhase('permission');
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch {
        // Fallback to plain { audio: true } for phones/browsers that reject strict constraints
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      if (!mountedRef.current) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      streamRef.current = stream;
      setMicAvailable(true);

      try {
        const ctx = ensureAudioContext();
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => undefined);
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.8;
        source.connect(analyser);
        micAnalyserRef.current = analyser;
      } catch {
        // Even if WebAudio analyser is restricted, MediaRecorder still records cleanly!
        micAnalyserRef.current = null;
      }

      // Connect immediately (no 30s wait on greeting TTS!)
      if (!greetedRef.current) {
        greetedRef.current = true;
        const firstName = (memberName || 'there').split(/\s+/)[0];
        const greeting = `Hey ${firstName}, I'm Sage AI. How can I help?`;
        setLastAiLine(greeting);
        if (speakerRef.current && mountedRef.current) {
          void speakInstantFallback(greeting).then(() => {
            if (mountedRef.current && !mutedRef.current && phaseRef.current !== 'recording' && phaseRef.current !== 'thinking') {
              beginListeningRef.current();
            }
          });
        }
      }

      if (mountedRef.current && !mutedRef.current) {
        beginListeningRef.current();
      }
    } catch (err: unknown) {
      setMicAvailable(false);
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setStatusError('Microphone is busy in another app or call. Close it and tap Retry.');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setStatusError('No microphone found on this device. You can type below and Sage AI will answer by voice.');
      } else {
        setStatusError('Microphone access was blocked. Allow microphone permission to speak hands-free, or type below to hear Sage AI.');
      }
      setPhase('permission');
    }
  }, [memberName, speakInstantFallback]);

  // Open/Close lifecycle
  useEffect(() => {
    if (!isOpen) return;
    mountedRef.current = true;
    greetedRef.current = false;
    setMuted(false);
    setLastUserLine('');
    setLastAiLine('');
    setStatusError(null);
    void requestMicAndStart();

    return () => {
      mountedRef.current = false;
      teardownAll();
    };
  }, [isOpen, requestMicAndStart, teardownAll]);

  // Real-time audio amplitude + Voice Activity Detection loop (60fps smooth orb!)
  useEffect(() => {
    if (!isOpen) return;
    const dataBuf = new Uint8Array(128);

    const tick = () => {
      if (!mountedRef.current) return;
      const curPhase = phaseRef.current;

      if (curPhase === 'speaking' && outAnalyserRef.current) {
        outAnalyserRef.current.getByteTimeDomainData(dataBuf);
        let sum = 0;
        for (let i = 0; i < dataBuf.length; i++) {
          const v = (dataBuf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / dataBuf.length);
        setLevel(Math.min(1, rms * 4.2));
      } else if (
        (curPhase === 'listening' || curPhase === 'recording') &&
        micAnalyserRef.current &&
        !mutedRef.current
      ) {
        micAnalyserRef.current.getByteTimeDomainData(dataBuf);
        let sum = 0;
        for (let i = 0; i < dataBuf.length; i++) {
          const v = (dataBuf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / dataBuf.length);
        setLevel(Math.min(1, rms * 5));

        const now = performance.now();
        // Slowly adapt noise floor while silent
        if (!speechActiveRef.current) {
          noiseFloorRef.current = noiseFloorRef.current * 0.96 + Math.min(rms, 0.08) * 0.04;
        }
        const threshold = Math.max(0.032, noiseFloorRef.current * 2.6);

        if (rms > threshold) {
          if (!speechActiveRef.current) {
            speechActiveRef.current = true;
            speechStartTsRef.current = now;
            setPhase('recording');
          }
          silenceStartTsRef.current = 0;
        } else if (speechActiveRef.current) {
          if (silenceStartTsRef.current === 0) {
            silenceStartTsRef.current = now;
          } else {
            const spokeMs = now - speechStartTsRef.current;
            const silentMs = now - silenceStartTsRef.current;
            // End turn automatically after ~1.3s natural pause (or max 22s clip)
            if ((silentMs > 1300 && spokeMs > 350) || spokeMs > 22000) {
              const rec = recorderRef.current;
              if (rec && rec.state === 'recording') {
                rec.stop();
              }
            }
          }
        }
      } else if (curPhase === 'thinking') {
        const pulse = 0.28 + Math.sin(performance.now() / 260) * 0.14;
        setLevel(pulse);
      } else {
        setLevel(0.04);
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isOpen]);

  // Manual orb interaction: interrupt AI, send early, or resume listening
  const handleOrbTap = () => {
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => undefined);
    }
    if (phase === 'speaking') {
      stopOutputAudio();
      beginListening();
      return;
    }
    if (phase === 'recording' || (phase === 'listening' && recorderRef.current?.state === 'recording')) {
      const rec = recorderRef.current;
      if (rec && rec.state === 'recording') {
        manualStopRef.current = true;
        speechActiveRef.current = true;
        rec.stop();
      }
      return;
    }
    if (phase === 'thinking') {
      abortRef.current?.abort();
      beginListening();
      return;
    }
    if (phase === 'muted') {
      setMuted(false);
      mutedRef.current = false;
      beginListening();
      return;
    }
    if (phase === 'permission' || phase === 'error') {
      void requestMicAndStart();
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    mutedRef.current = next;
    if (next) {
      stopRecorderSilently();
      if (phase !== 'speaking' && phase !== 'thinking') setPhase('muted');
    } else if (streamRef.current) {
      beginListening();
    } else {
      void requestMicAndStart();
    }
  };

  const handleVoicePick = (v: SageVoiceName) => {
    setVoice(v);
    voiceRef.current = v;
    setVoiceMenuOpen(false);
    try {
      localStorage.setItem(VOICE_STORAGE_KEY, v);
    } catch {
      // ignore
    }
  };

  const handleTypedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = typedFallback.trim();
    if (!text) return;
    setTypedFallback('');
    stopOutputAudio();
    stopRecorderSilently();
    void sendTurn({ transcript: text });
  };

  if (!isOpen) return null;

  const orbScale = 1 + level * (phase === 'speaking' ? 0.34 : phase === 'recording' ? 0.28 : 0.12);
  const orbPalette =
    phase === 'speaking'
      ? {
          core: 'radial-gradient(circle at 35% 30%, #FFFFFF 0%, #93C5FD 30%, #6366F1 62%, #312E81 100%)',
          glow: 'rgba(99, 102, 241, 0.55)',
          label: 'Sage AI is speaking… Tap to interrupt',
        }
      : phase === 'recording'
      ? {
          core: 'radial-gradient(circle at 35% 30%, #ECFDF5 0%, #34D399 36%, #059669 72%, #064E3B 100%)',
          glow: 'rgba(16, 185, 129, 0.55)',
          label: 'Listening… Tap orb to send now',
        }
      : phase === 'thinking'
      ? {
          core: 'radial-gradient(circle at 35% 30%, #FEF3C7 0%, #F59E0B 38%, #7C3AED 78%, #1E1B4B 100%)',
          glow: 'rgba(245, 158, 11, 0.45)',
          label: 'Thinking…',
        }
      : phase === 'muted'
      ? {
          core: 'radial-gradient(circle at 35% 30%, #64748B 0%, #334155 60%, #0F172A 100%)',
          glow: 'rgba(100, 116, 139, 0.25)',
          label: 'Microphone muted · Tap to unmute',
        }
      : phase === 'permission' || phase === 'error'
      ? {
          core: 'radial-gradient(circle at 35% 30%, #FDE2E4 0%, #E11D48 55%, #4C0519 100%)',
          glow: 'rgba(225, 29, 72, 0.35)',
          label: phase === 'permission' ? 'Microphone permission needed' : 'Connection hiccup · Tap to retry',
        }
      : {
          core: 'radial-gradient(circle at 35% 30%, #E0F2FE 0%, #38BDF8 35%, #2563EB 68%, #1E293B 100%)',
          glow: 'rgba(56, 189, 248, 0.42)',
          label: phase === 'connecting' ? 'Connecting to Sage AI…' : 'Listening · Go ahead and speak',
        };

  return (
    <div
      className="fixed inset-0 z-[1500] flex flex-col justify-between overflow-hidden select-none text-white"
      style={{
        background: 'radial-gradient(circle at 50% 42%, #15192B 0%, #07080F 65%, #020306 100%)',
        height: '100dvh',
      }}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 pt-4 pb-2 relative z-20">
        <div className="flex flex-col">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-sm font-bold tracking-tight">Sage AI Voice</span>
          </div>
          <span className="text-[11px] text-white/55 font-mono tabular-nums pl-4">
            {formatCallTimer(callSeconds)} · {companyName}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Voice Picker */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setVoiceMenuOpen((v) => !v)}
              className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-wave-square text-[11px] text-sky-300" />
              <span>{voice}</span>
              <i className="fa-solid fa-chevron-down text-[9px] opacity-70" />
            </button>

            {voiceMenuOpen && (
              <div className="absolute right-0 mt-2 w-48 rounded-2xl bg-[#141724] border border-white/15 shadow-2xl p-1.5 z-50">
                <div className="px-2.5 py-1 text-[10px] uppercase tracking-wider text-white/45 font-bold">
                  AI Voice
                </div>
                {VOICE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleVoicePick(opt.id)}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between cursor-pointer ${
                      voice === opt.id
                        ? 'bg-indigo-500/30 text-white font-bold'
                        : 'text-white/80 hover:bg-white/10'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className="text-[10px] text-white/50">{opt.tone}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowCaptions((c) => !c)}
            className={`w-9 h-9 rounded-full border text-xs font-bold flex items-center justify-center cursor-pointer ${
              showCaptions
                ? 'bg-white text-slate-950 border-white'
                : 'bg-white/10 text-white/70 border-white/15'
            }`}
            title="Toggle live captions"
          >
            CC
          </button>
        </div>
      </div>

      {/* Center Interactive Voice Orb */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 gap-7 relative">
        <button
          type="button"
          onClick={handleOrbTap}
          aria-label={orbPalette.label}
          className="relative flex items-center justify-center cursor-pointer focus:outline-none"
          style={{ width: 240, height: 240 }}
        >
          {/* Ambient pulsing halo */}
          <div
            className="absolute inset-0 rounded-full transition-transform duration-100 ease-out pointer-events-none"
            style={{
              background: orbPalette.glow,
              filter: 'blur(42px)',
              transform: `scale(${orbScale * 1.15})`,
              opacity: 0.72,
            }}
          />
          {/* Subtle ripple ring when listening or speaking */}
          {(phase === 'speaking' || phase === 'recording') && (
            <div
              className="absolute inset-4 rounded-full border border-white/25 pointer-events-none transition-transform duration-100"
              style={{ transform: `scale(${orbScale * 1.08})` }}
            />
          )}
          {/* Main glowing sphere */}
          <div
            className="relative w-44 h-44 rounded-full shadow-2xl transition-transform duration-75 ease-out flex items-center justify-center"
            style={{
              background: orbPalette.core,
              transform: `scale(${orbScale})`,
              boxShadow: `0 0 60px ${orbPalette.glow}, inset 0 -18px 34px rgba(0,0,0,0.32)`,
            }}
          >
            {phase === 'thinking' && (
              <div className="w-12 h-12 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            )}
            {phase === 'muted' && (
              <i className="fa-solid fa-microphone-slash text-3xl text-white/80" />
            )}
            {phase === 'permission' && (
              <i className="fa-solid fa-microphone text-3xl text-white" />
            )}
          </div>
        </button>

        {/* Status label */}
        <div className="text-center space-y-2 max-w-md">
          <div className="text-sm font-medium text-white/85">{orbPalette.label}</div>

          {phase === 'permission' && (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => void requestMicAndStart()}
                className="px-5 py-2.5 rounded-full bg-white text-slate-950 text-xs font-extrabold shadow-lg cursor-pointer hover:opacity-90"
              >
                <i className="fa-solid fa-microphone mr-2" />
                Allow Microphone to Speak
              </button>

              {(() => {
                let inFrame = false;
                try {
                  inFrame = window.self !== window.top;
                } catch {
                  inFrame = true;
                }
                if (!inFrame) return null;
                return (
                  <div className="pt-1">
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold shadow"
                    >
                      <i className="fa-solid fa-arrow-up-right-from-square" />
                      <span>Open Full App in Chrome</span>
                    </a>
                  </div>
                );
              })()}
            </div>
          )}

          {statusError && (
            <div className="text-xs text-rose-100 bg-rose-500/20 border border-rose-400/35 rounded-2xl px-3.5 py-2.5 space-y-1">
              <div>{statusError}</div>
              {phase === 'permission' && (
                <div className="text-[11px] text-amber-200/95 leading-snug">
                  Tap the <strong>lock / sliders icon</strong> in Chrome&apos;s top bar → <strong>Permissions</strong> → allow <strong>Microphone</strong>, then tap <strong>Allow Microphone to Speak</strong>.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Live Captions (CC) */}
        {showCaptions && (lastUserLine || lastAiLine) && (
          <div className="w-full max-w-md space-y-2 text-center px-2">
            {lastUserLine && (
              <p className="text-xs text-white/55 italic line-clamp-2">“{lastUserLine}”</p>
            )}
            {lastAiLine && (
              <p className="text-sm text-white/95 leading-relaxed font-medium line-clamp-4">
                {lastAiLine}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls Dock */}
      <div className="px-4 pb-6 pt-2 space-y-3 relative z-20 max-w-md w-full mx-auto">
        {/* Optional quick type-to-speak bar (works great if mic unavailable) */}
        {!micAvailable && (
          <form onSubmit={handleTypedSubmit} className="flex gap-2">
            <input
              type="text"
              value={typedFallback}
              onChange={(e) => setTypedFallback(e.target.value)}
              placeholder="Type to speak with Sage AI..."
              className="flex-1 rounded-full bg-white/10 border border-white/15 px-4 py-2 text-xs text-white placeholder-white/45 outline-none"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-full bg-indigo-500 hover:bg-indigo-400 text-xs font-bold cursor-pointer"
            >
              Speak
            </button>
          </form>
        )}

        <div className="flex items-center justify-center gap-5">
          {/* Mute / Unmute */}
          <button
            type="button"
            onClick={toggleMute}
            className={`w-14 h-14 rounded-full flex items-center justify-center text-lg transition-colors cursor-pointer ${
              muted
                ? 'bg-white text-slate-950'
                : 'bg-white/12 hover:bg-white/20 text-white border border-white/15'
            }`}
            title={muted ? 'Unmute microphone' : 'Mute microphone'}
            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
          >
            <i className={`fa-solid ${muted ? 'fa-microphone-slash' : 'fa-microphone'}`} />
          </button>

          {/* Speaker On / Off */}
          <button
            type="button"
            onClick={() => {
              const next = !speakerOn;
              setSpeakerOn(next);
              if (!next) stopOutputAudio();
            }}
            className={`w-14 h-14 rounded-full flex items-center justify-center text-lg transition-colors cursor-pointer ${
              !speakerOn
                ? 'bg-white text-slate-950'
                : 'bg-white/12 hover:bg-white/20 text-white border border-white/15'
            }`}
            title={speakerOn ? 'Mute AI voice speaker' : 'Unmute AI voice speaker'}
            aria-label={speakerOn ? 'Mute AI voice speaker' : 'Unmute AI voice speaker'}
          >
            <i className={`fa-solid ${speakerOn ? 'fa-volume-high' : 'fa-volume-xmark'}`} />
          </button>

          {/* Tap to interrupt / send now */}
          <button
            type="button"
            onClick={handleOrbTap}
            className="w-14 h-14 rounded-full bg-indigo-500/85 hover:bg-indigo-400 text-white flex items-center justify-center text-lg cursor-pointer shadow-lg"
            title={phase === 'recording' ? 'Send now' : phase === 'speaking' ? 'Interrupt & speak' : 'Talk'}
            aria-label="Talk or send"
          >
            <i
              className={`fa-solid ${
                phase === 'recording'
                  ? 'fa-arrow-up'
                  : phase === 'speaking'
                  ? 'fa-hand'
                  : 'fa-wave-square'
              }`}
            />
          </button>

          {/* End Call */}
          <button
            type="button"
            onClick={() => {
              teardownAll();
              onClose();
            }}
            className="w-14 h-14 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center text-lg cursor-pointer shadow-lg"
            title="End call"
            aria-label="End AI voice call"
          >
            <i className="fa-solid fa-xmark text-xl" />
          </button>
        </div>
      </div>
    </div>
  );
}
