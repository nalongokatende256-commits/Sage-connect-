import { auth } from './firebase';

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 2048; // ~128ms at 16kHz (~4KB raw Int16 PCM per chunk)
const VIDEO_MAX_DIM = 320;
const VIDEO_INTERVAL_MS = 220; // ~4.5 fps over HTTPS relay

function downsampleToInt16(input: Float32Array, inputRate: number, outputRate: number): Int16Array {
  if (inputRate === outputRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / outputRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[idx + 1] ?? s0;
    const s = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToInt16(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

function computeRms(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const norm = samples[i] / 0x8000;
    sumSq += norm * norm;
  }
  return Math.sqrt(sumSq / samples.length);
}

async function buildAuthHeader(getToken?: () => Promise<string | null>): Promise<Record<string, string>> {
  try {
    if (getToken) {
      const provided = await getToken().catch(() => null);
      if (provided) return { Authorization: `Bearer ${provided}` };
    }
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (token) return { Authorization: `Bearer ${token}` };
  } catch {
    // Fall back to HttpOnly cookie session
  }
  return {};
}

export interface CallRelayCallbacks {
  onConnected?: (peerOnline: boolean) => void;
  onPeerPresence?: (online: boolean) => void;
  onRemoteAudio?: (rms: number) => void;
  onLocalAudio?: (rms: number) => void;
  onRemoteVideoFrame?: (dataUrl: string) => void;
  onPlaybackBlocked?: () => void;
  onError?: (err: string) => void;
}

export class CallRelayClient {
  private readonly callId: string;
  private readonly peerUid: string;
  private readonly callbacks: CallRelayCallbacks;
  private readonly getToken?: () => Promise<string | null>;

  private disposed = false;
  private streamAbort: AbortController | null = null;
  private reconnectTimer: number | null = null;
  private audioPaused = false; // True when direct WebRTC P2P is connected
  private micMuted = false;
  private speakerMuted = false;

  private capCtx: AudioContext | null = null;
  private capSource: MediaStreamAudioSourceNode | null = null;
  private capProcessor: ScriptProcessorNode | null = null;
  private capMuteGain: GainNode | null = null;
  private capStreamId: string | null = null;
  private pendingPcm: number[] = [];
  private audioInFlight = false;

  private playCtx: AudioContext | null = null;
  private nextPlayTime = 0;

  private videoTimer: number | null = null;
  private videoInFlight = false;
  private canvas: HTMLCanvasElement | null = null;
  private getVideoEl: (() => HTMLVideoElement | null) | null = null;
  private shouldSendVideo: (() => boolean) | null = null;
  private resumeHandler: (() => void) | null = null;

  constructor(
    callId: string,
    peerUid: string,
    callbacks: CallRelayCallbacks,
    getToken?: () => Promise<string | null>
  ) {
    this.callId = callId;
    this.peerUid = peerUid;
    this.callbacks = callbacks;
    this.getToken = getToken;
  }

  public unlockAllAudio() {
    this.unlockPlayback();
    if (this.capCtx && this.capCtx.state === 'suspended') {
      void this.capCtx.resume().catch(() => undefined);
    }
  }

  public unlockPlayback() {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      if (!this.playCtx || this.playCtx.state === 'closed') {
        this.playCtx = new AudioCtx();
      }
      if (this.playCtx.state === 'suspended') {
        void this.playCtx.resume().catch(() => undefined);
      }
    } catch {
      // Ignore unsupported audio contexts
    }
  }

  public setWebRtcDirectActive(active: boolean) {
    this.audioPaused = active;
    if (active) {
      this.pendingPcm = [];
    }
  }

  public setMicMuted(muted: boolean) {
    this.micMuted = muted;
    if (muted) {
      this.pendingPcm = [];
      this.callbacks.onLocalAudio?.(0);
    }
  }

  public setSpeakerMuted(muted: boolean) {
    this.speakerMuted = muted;
    if (muted) {
      this.callbacks.onRemoteAudio?.(0);
    } else {
      this.unlockPlayback();
    }
  }

  public start() {
    if (this.disposed) return;
    this.unlockAllAudio();
    if (!this.resumeHandler && typeof document !== 'undefined') {
      this.resumeHandler = () => {
        if (!this.disposed) this.unlockAllAudio();
      };
      document.addEventListener('pointerdown', this.resumeHandler, { passive: true });
      document.addEventListener('touchstart', this.resumeHandler, { passive: true });
    }
    void this.openStreamLoop();
  }

  private async openStreamLoop() {
    if (this.disposed) return;
    this.streamAbort?.abort();
    const ctrl = new AbortController();
    this.streamAbort = ctrl;

    try {
      const authHeader = await buildAuthHeader(this.getToken);
      if (this.disposed) return;

      const url = `/api/call-relay/${encodeURIComponent(this.callId)}/stream?peerUid=${encodeURIComponent(
        this.peerUid
      )}`;
      const res = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        headers: {
          ...authHeader,
          Accept: 'text/event-stream',
        },
        signal: ctrl.signal,
        cache: 'no-store',
      });

      if (res.status === 401) {
        this.callbacks.onError?.('Please sign in again to connect call audio.');
        return;
      }
      if (!res.ok || !res.body) {
        throw new Error(`Relay HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!this.disposed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let splitIdx = buffer.indexOf('\n\n');
        while (splitIdx !== -1) {
          const rawEvent = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          splitIdx = buffer.indexOf('\n\n');

          for (const line of rawEvent.split('\n')) {
            if (!line.startsWith('data:')) continue;
            const jsonText = line.slice(5).trim();
            if (!jsonText) continue;
            try {
              const evt = JSON.parse(jsonText) as {
                type?: string;
                kind?: string;
                data?: string;
                sampleRate?: number;
                peerOnline?: boolean;
              };
              this.handleEvent(evt);
            } catch {
              // Ignore malformed keepalive packet
            }
          }
        }
      }
    } catch (err: unknown) {
      if (this.disposed || ctrl.signal.aborted) return;
      this.callbacks.onError?.(err instanceof Error ? err.message : 'Relay reconnecting...');
    }

    if (!this.disposed) {
      this.reconnectTimer = window.setTimeout(() => {
        void this.openStreamLoop();
      }, 900);
    }
  }

  private handleEvent(evt: {
    type?: string;
    kind?: string;
    data?: string;
    sampleRate?: number;
    peerOnline?: boolean;
  }) {
    if (evt.type === 'connected') {
      this.callbacks.onConnected?.(Boolean(evt.peerOnline));
      return;
    }
    if (evt.type === 'peer_joined') {
      this.callbacks.onPeerPresence?.(true);
      return;
    }
    if (evt.type === 'peer_left') {
      this.callbacks.onPeerPresence?.(false);
      return;
    }
    if (evt.type === 'media') {
      this.callbacks.onPeerPresence?.(true);
      if (this.audioPaused) return;
      if (evt.kind === 'audio' && evt.data) {
        this.playIncomingAudio(evt.data, evt.sampleRate || TARGET_SAMPLE_RATE);
      } else if (evt.kind === 'video' && evt.data) {
        this.callbacks.onRemoteVideoFrame?.(`data:image/jpeg;base64,${evt.data}`);
      }
    }
  }

  private playIncomingAudio(base64: string, sampleRate: number) {
    if (this.speakerMuted || this.disposed || this.audioPaused) return;
    try {
      const pcm = base64ToInt16(base64);
      if (pcm.length === 0) return;

      const rms = computeRms(pcm);
      this.callbacks.onRemoteAudio?.(rms);

      this.unlockPlayback();
      const ctx = this.playCtx;
      if (!ctx) return;

      if (ctx.state === 'suspended') {
        void ctx
          .resume()
          .then(() => {
            // Resumed successfully
          })
          .catch(() => {
            this.callbacks.onPlaybackBlocked?.();
          });
      }

      const audioBuf = ctx.createBuffer(1, pcm.length, sampleRate);
      const channel = audioBuf.getChannelData(0);
      for (let i = 0; i < pcm.length; i += 1) {
        channel[i] = pcm[i] / 0x8000;
      }

      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);

      const now = ctx.currentTime;
      if (this.nextPlayTime < now + 0.015 || this.nextPlayTime > now + 0.65) {
        this.nextPlayTime = now + 0.06;
      }
      src.start(this.nextPlayTime);
      this.nextPlayTime += audioBuf.duration;
    } catch {
      // Ignore corrupt packet
    }
  }

  public updateMicStream(stream: MediaStream | null) {
    const audioTracks = stream?.getAudioTracks().filter((t) => t.readyState === 'live') || [];
    if (audioTracks.length === 0) {
      this.stopMicCapture();
      return;
    }
    const streamId = `${stream?.id || 's'}_${audioTracks[0].id}`;
    if (this.capStreamId === streamId && this.capProcessor) return;

    this.stopMicCapture();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx || !stream) return;

    try {
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
      const audioOnlyStream = new MediaStream([audioTracks[0]]);
      const source = ctx.createMediaStreamSource(audioOnlyStream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const muteGain = ctx.createGain();
      muteGain.gain.value = 0;

      processor.onaudioprocess = (ev) => {
        if (this.disposed || this.audioPaused || this.micMuted) {
          this.pendingPcm = [];
          return;
        }
        if (audioTracks[0].readyState !== 'live' || !audioTracks[0].enabled) {
          return;
        }
        const raw = ev.inputBuffer.getChannelData(0);
        const down = downsampleToInt16(raw, ctx.sampleRate, TARGET_SAMPLE_RATE);
        for (let i = 0; i < down.length; i += 1) {
          this.pendingPcm.push(down[i]);
        }
        if (this.pendingPcm.length >= CHUNK_SAMPLES) {
          const slice = this.pendingPcm.slice(0, Math.min(this.pendingPcm.length, CHUNK_SAMPLES * 2));
          this.pendingPcm = this.pendingPcm.slice(slice.length);
          const chunk = new Int16Array(slice);
          this.callbacks.onLocalAudio?.(computeRms(chunk));
          void this.sendMedia('audio', int16ToBase64(chunk), TARGET_SAMPLE_RATE);
        }
      };

      source.connect(processor);
      processor.connect(muteGain);
      muteGain.connect(ctx.destination);

      this.capCtx = ctx;
      this.capSource = source;
      this.capProcessor = processor;
      this.capMuteGain = muteGain;
      this.capStreamId = streamId;
    } catch {
      this.stopMicCapture();
    }
  }

  private stopMicCapture() {
    try {
      this.capSource?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.capProcessor?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.capMuteGain?.disconnect();
    } catch {
      // Ignore
    }
    if (this.capCtx) {
      void this.capCtx.close().catch(() => undefined);
    }
    this.capCtx = null;
    this.capSource = null;
    this.capProcessor = null;
    this.capMuteGain = null;
    this.capStreamId = null;
    this.pendingPcm = [];
  }

  public startVideoCapture(
    getVideoEl: () => HTMLVideoElement | null,
    shouldSendVideo: () => boolean
  ) {
    this.getVideoEl = getVideoEl;
    this.shouldSendVideo = shouldSendVideo;
    if (this.videoTimer !== null) return;
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
    }
    this.videoTimer = window.setInterval(() => {
      if (this.disposed || this.audioPaused || this.videoInFlight) return;
      if (!this.shouldSendVideo?.()) return;
      const el = this.getVideoEl?.();
      if (!el || el.readyState < 2 || el.videoWidth === 0 || el.videoHeight === 0) return;
      const canvas = this.canvas;
      if (!canvas) return;
      const scale = Math.min(1, VIDEO_MAX_DIM / Math.max(el.videoWidth, el.videoHeight));
      const w = Math.max(120, Math.round(el.videoWidth * scale));
      const h = Math.max(90, Math.round(el.videoHeight * scale));
      canvas.width = w;
      canvas.height = h;
      const c2d = canvas.getContext('2d');
      if (!c2d) return;
      c2d.drawImage(el, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.48);
      const comma = dataUrl.indexOf(',');
      if (comma === -1) return;
      const base64 = dataUrl.slice(comma + 1);
      if (base64.length > 220_000) return;
      void this.sendMedia('video', base64);
    }, VIDEO_INTERVAL_MS);
  }

  private async sendMedia(kind: 'audio' | 'video', data: string, sampleRate?: number) {
    if (this.disposed || this.audioPaused) return;
    if (kind === 'audio') {
      if (this.audioInFlight) return;
      this.audioInFlight = true;
    } else {
      if (this.videoInFlight) return;
      this.videoInFlight = true;
    }

    try {
      const authHeader = await buildAuthHeader(this.getToken);
      if (this.disposed) return;
      await fetch(`/api/call-relay/${encodeURIComponent(this.callId)}/media`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeader,
        },
        body: JSON.stringify({
          kind,
          data,
          sampleRate,
          peerUid: this.peerUid,
        }),
      });
    } catch {
      // Transient 4G hiccup; next frame will retry automatically
    } finally {
      if (kind === 'audio') this.audioInFlight = false;
      else this.videoInFlight = false;
    }
  }

  public disconnect() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.videoTimer !== null) {
      window.clearInterval(this.videoTimer);
      this.videoTimer = null;
    }
    if (this.resumeHandler && typeof document !== 'undefined') {
      document.removeEventListener('pointerdown', this.resumeHandler);
      document.removeEventListener('touchstart', this.resumeHandler);
      this.resumeHandler = null;
    }
    this.streamAbort?.abort();
    this.streamAbort = null;
    this.stopMicCapture();
    if (this.playCtx) {
      void this.playCtx.close().catch(() => undefined);
      this.playCtx = null;
    }
    void buildAuthHeader(this.getToken).then((authHeader) => {
      void fetch(`/api/call-relay/${encodeURIComponent(this.callId)}/leave`, {
        method: 'POST',
        credentials: 'include',
        headers: authHeader,
      }).catch(() => undefined);
    });
  }
}
