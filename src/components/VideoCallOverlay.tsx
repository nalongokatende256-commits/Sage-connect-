import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  addCallIceCandidate,
  answerCallSession,
  createCallSession,
  fetchUserPresenceStatus,
  sendPrivateDirectMessage,
  subscribeCallCandidates,
  subscribeCallSession,
  updateCallOffer,
  updateCallStatus,
} from '../firestoreService';
import { CallMode, CallSession, MemberProfile } from '../types';
import { acquireMicrophoneOrCamera, isAndroidWebViewHost, playUiChime } from '../storage';
import { CallRelayClient } from '../callRelayClient';

interface VideoCallOverlayProps {
  currentMember: MemberProfile;
  outgoingTarget: { peer: MemberProfile; mode: CallMode } | null;
  incomingCall: CallSession | null;
  soundEnabled: boolean;
  getToken?: () => Promise<string | null>;
  externalAction?: { callId: string; action: 'answer' | 'decline' } | null;
  onClearExternalAction?: () => void;
  onSwitchToMessage?: (peerId: string) => void;
  onClearCall: () => void;
}

type CallPhase =
  | 'idle'
  | 'permission_prompt'
  | 'ringing_in'
  | 'calling'
  | 'connecting'
  | 'reconnecting'
  | 'active';

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
        'stun:global.stun.twilio.com:3478',
        'stun:stun.cloudflare.com:3478',
      ],
    },
  ],
  iceCandidatePoolSize: 10,
  iceTransportPolicy: 'all',
};

// Transparent 1x1 GIF poster prevents Android WebView from rendering its giant default play icon
const TRANSPARENT_VIDEO_POSTER =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function queryMediaPermState(
  name: 'microphone' | 'camera'
): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  try {
    if (!navigator.permissions?.query) return 'unknown';
    const status = await navigator.permissions.query({ name: name as PermissionName });
    return status.state;
  } catch {
    return 'unknown';
  }
}

export default function VideoCallOverlay({
  currentMember,
  outgoingTarget,
  incomingCall,
  soundEnabled,
  getToken,
  externalAction,
  onClearExternalAction,
  onSwitchToMessage,
  onClearCall,
}: VideoCallOverlayProps) {
  const [phase, setPhase] = useState<CallPhase>('idle');
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [callMode, setCallMode] = useState<CallMode>('video');
  const [role, setRole] = useState<'caller' | 'callee' | null>(null);
  const [peerInfo, setPeerInfo] = useState<{
    id: string;
    name: string;
    username?: string;
    initials: string;
    color: string;
  } | null>(null);
  const [peerPresenceNote, setPeerPresenceNote] = useState<string | null>(null);
  const [permIntent, setPermIntent] = useState<'outgoing' | 'incoming' | null>(null);
  const [permError, setPermError] = useState<string | null>(null);
  const [requestingPerm, setRequestingPerm] = useState(false);

  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [hasRemoteFrames, setHasRemoteFrames] = useState(false);
  const [hasRemoteAudio, setHasRemoteAudio] = useState(false);
  const [hasLocalVideo, setHasLocalVideo] = useState(false);
  const [hasLocalAudio, setHasLocalAudio] = useState(false);
  const [audioPlayBlocked, setAudioPlayBlocked] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [callNotice, setCallNotice] = useState<string | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const [showInCallChat, setShowInCallChat] = useState(false);
  const [inCallText, setInCallText] = useState('');
  const [inCallSending, setInCallSending] = useState(false);
  const [inCallSentLog, setInCallSentLog] = useState<string[]>([]);
  const [relayActive, setRelayActive] = useState(false);
  const [relayPeerOnline, setRelayPeerOnline] = useState(false);
  const [relayRemoteVideoSrc, setRelayRemoteVideoSrc] = useState<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const roleRef = useRef<'caller' | 'callee' | null>(null);
  const relayClientRef = useRef<CallRelayClient | null>(null);
  const webrtcConnectedRef = useRef(false);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteVideoStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const lastRemoteOfferRef = useRef<string>('');
  const lastRemoteAnswerRef = useRef<string>('');
  const activeCallIdRef = useRef<string | null>(null);
  const unsubsRef = useRef<(() => void)[]>([]);
  const mountedKeyRef = useRef<string | null>(null);
  const pendingIncomingRef = useRef<CallSession | null>(null);
  const endingRef = useRef(false);
  const iceRestartTimerRef = useRef<number | null>(null);
  const iceWatchdogTimerRef = useRef<number | null>(null);
  const fastConnectTimerRef = useRef<number | null>(null);
  const relaySpeakTimerRef = useRef<number | null>(null);
  const localRelaySpeakTimerRef = useRef<number | null>(null);
  const iceRestartCountRef = useRef(0);
  const phaseRef = useRef<CallPhase>(phase);
  const micMutedRef = useRef(micMuted);
  const speakerMutedRef = useRef(speakerMuted);
  const camOffRef = useRef(camOff);
  const callModeRef = useRef(callMode);
  phaseRef.current = phase;
  roleRef.current = role;
  micMutedRef.current = micMuted;
  speakerMutedRef.current = speakerMuted;
  camOffRef.current = camOff;
  callModeRef.current = callMode;

  const stopIceRestartTimer = useCallback(() => {
    if (iceRestartTimerRef.current !== null) {
      window.clearTimeout(iceRestartTimerRef.current);
      iceRestartTimerRef.current = null;
    }
    if (iceWatchdogTimerRef.current !== null) {
      window.clearTimeout(iceWatchdogTimerRef.current);
      iceWatchdogTimerRef.current = null;
    }
    if (fastConnectTimerRef.current !== null) {
      window.clearTimeout(fastConnectTimerRef.current);
      fastConnectTimerRef.current = null;
    }
  }, []);

  const stopRelayChannel = useCallback(() => {
    if (relaySpeakTimerRef.current !== null) {
      window.clearTimeout(relaySpeakTimerRef.current);
      relaySpeakTimerRef.current = null;
    }
    if (localRelaySpeakTimerRef.current !== null) {
      window.clearTimeout(localRelaySpeakTimerRef.current);
      localRelaySpeakTimerRef.current = null;
    }
    if (relayClientRef.current) {
      try {
        relayClientRef.current.disconnect();
      } catch {
        // Ignore
      }
      relayClientRef.current = null;
    }
    webrtcConnectedRef.current = false;
    setRelayActive(false);
    setRelayPeerOnline(false);
    setRelayRemoteVideoSrc(null);
  }, []);

  const stopAllMediaAndSubscriptions = useCallback(() => {
    stopIceRestartTimer();
    stopRelayChannel();
    iceRestartCountRef.current = 0;

    unsubsRef.current.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore cleanup errors
      }
    });
    unsubsRef.current = [];

    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // Ignore
      }
      pcRef.current = null;
    }

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      });
      localStreamRef.current = null;
    }

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }

    remoteVideoStreamRef.current = null;
    remoteAudioStreamRef.current = null;
    pendingIceRef.current = [];
    lastRemoteOfferRef.current = '';
    lastRemoteAnswerRef.current = '';
    activeCallIdRef.current = null;
    setHasRemoteVideo(false);
    setHasRemoteFrames(false);
    setHasRemoteAudio(false);
    setHasLocalVideo(false);
    setHasLocalAudio(false);
    setAudioPlayBlocked(false);
    setLocalSpeaking(false);
    setRemoteSpeaking(false);
  }, [stopIceRestartTimer, stopRelayChannel]);

  const startRelayChannel = useCallback(
    (callId: string, peerUid: string, mode: CallMode) => {
      if (relayClientRef.current) {
        relayClientRef.current.updateMicStream(localStreamRef.current);
        relayClientRef.current.unlockPlayback();
        return;
      }

      const client = new CallRelayClient(callId, peerUid, {
        onConnected: (peerOnline) => {
          setRelayPeerOnline(peerOnline);
          if (!webrtcConnectedRef.current) {
            setRelayActive(true);
            setPhase('active');
            setCallError(null);
            setCallNotice((prev) =>
              prev === 'Reconnecting call audio...' ||
              prev === 'Connecting audio & video...' ||
              prev === 'Trying relay connection...'
                ? null
                : prev
            );
          }
        },
        onPeerPresence: (online) => {
          setRelayPeerOnline(online);
          if (online && !webrtcConnectedRef.current) {
            setRelayActive(true);
            setPhase('active');
            setCallError(null);
            setCallNotice((prev) =>
              prev === 'Reconnecting call audio...' ||
              prev === 'Connecting audio & video...' ||
              prev === 'Trying relay connection...'
                ? null
                : prev
            );
          }
        },
        onRemoteAudio: (rms) => {
          if (webrtcConnectedRef.current) return;
          setHasRemoteAudio(true);
          if (rms > 0.02) {
            setRemoteSpeaking(true);
            if (relaySpeakTimerRef.current !== null) {
              window.clearTimeout(relaySpeakTimerRef.current);
            }
            relaySpeakTimerRef.current = window.setTimeout(() => {
              setRemoteSpeaking(false);
            }, 260);
          }
        },
        onLocalAudio: (rms) => {
          if (webrtcConnectedRef.current) return;
          if (rms > 0.02) {
            setLocalSpeaking(true);
            if (localRelaySpeakTimerRef.current !== null) {
              window.clearTimeout(localRelaySpeakTimerRef.current);
            }
            localRelaySpeakTimerRef.current = window.setTimeout(() => {
              setLocalSpeaking(false);
            }, 260);
          }
        },
        onRemoteVideoFrame: (dataUrl) => {
          if (webrtcConnectedRef.current) return;
          setRelayRemoteVideoSrc(dataUrl);
        },
        onPlaybackBlocked: () => {
          setAudioPlayBlocked(true);
        },
      }, getToken);

      relayClientRef.current = client;
      client.setWebRtcDirectActive(webrtcConnectedRef.current);
      client.setMicMuted(micMutedRef.current);
      client.setSpeakerMuted(speakerMutedRef.current);
      client.updateMicStream(localStreamRef.current);
      if (mode === 'video') {
        client.startVideoCapture(
          () => localVideoRef.current,
          () => !camOffRef.current && callModeRef.current === 'video' && !webrtcConnectedRef.current
        );
      }
      client.start();

      // Guarantee the call moves out of 'connecting' within 2.2s even if one side has a brief 4G hiccup
      if (fastConnectTimerRef.current !== null) {
        window.clearTimeout(fastConnectTimerRef.current);
      }
      fastConnectTimerRef.current = window.setTimeout(() => {
        if (!webrtcConnectedRef.current && activeCallIdRef.current === callId) {
          setRelayActive(true);
          setPhase('active');
          setCallNotice((prev) =>
            prev === 'Connecting audio & video...' || prev === 'Trying relay connection...'
              ? null
              : prev
          );
        }
      }, 2200);
    },
    [getToken]
  );

  const tryPlayRemoteAudio = useCallback(() => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl || !remoteAudioStreamRef.current) return;
    if (audioEl.srcObject !== remoteAudioStreamRef.current) {
      audioEl.srcObject = remoteAudioStreamRef.current;
    }
    audioEl.volume = 1;
    audioEl.muted = speakerMuted;
    const promise = audioEl.play();
    if (promise && typeof promise.then === 'function') {
      promise
        .then(() => {
          setAudioPlayBlocked(false);
        })
        .catch(() => {
          setAudioPlayBlocked(true);
        });
    }
  }, [speakerMuted]);

  const bindMediaElements = useCallback(() => {
    if (localVideoRef.current && localStreamRef.current) {
      if (localVideoRef.current.srcObject !== localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      localVideoRef.current.play().catch(() => undefined);
    }
    if (remoteVideoRef.current && remoteVideoStreamRef.current) {
      if (remoteVideoRef.current.srcObject !== remoteVideoStreamRef.current) {
        remoteVideoRef.current.srcObject = remoteVideoStreamRef.current;
      }
      // Keep remote <video> muted; all incoming voice plays cleanly through remoteAudioRef
      remoteVideoRef.current.muted = true;
      remoteVideoRef.current.play().catch(() => undefined);
    }
    tryPlayRemoteAudio();
  }, [tryPlayRemoteAudio]);

  useEffect(() => {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = speakerMuted;
      if (!speakerMuted && audioPlayBlocked) {
        tryPlayRemoteAudio();
      }
    }
  }, [speakerMuted, audioPlayBlocked, tryPlayRemoteAudio]);

  useEffect(() => {
    bindMediaElements();
  }, [phase, hasLocalVideo, hasRemoteVideo, hasRemoteAudio, hasRemoteFrames, camOff, bindMediaElements]);

  // Lightweight frame-check polling so Android WebView detects arriving remote video frames reliably
  useEffect(() => {
    if (
      callMode !== 'video' ||
      hasRemoteFrames ||
      (phase !== 'connecting' && phase !== 'active' && phase !== 'reconnecting')
    ) {
      return;
    }
    const id = window.setInterval(() => {
      const el = remoteVideoRef.current;
      if (!el || !remoteVideoStreamRef.current) return;
      if (el.srcObject !== remoteVideoStreamRef.current) {
        el.srcObject = remoteVideoStreamRef.current;
      }
      if (el.paused) {
        el.play().catch(() => undefined);
      }
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setHasRemoteFrames(true);
      }
    }, 400);
    return () => window.clearInterval(id);
  }, [callMode, hasRemoteFrames, phase]);

  // Real-time local & remote voice activity level indicators (WebRTC direct mode; relay drives RMS directly)
  useEffect(() => {
    if (relayActive || (phase !== 'active' && phase !== 'connecting' && phase !== 'reconnecting')) {
      if (!relayActive) {
        setLocalSpeaking(false);
        setRemoteSpeaking(false);
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let ctx: AudioContext | null = null;
    let rafId = 0;
    let localAnalyser: AnalyserNode | null = null;
    let remoteAnalyser: AnalyserNode | null = null;
    const buf = new Uint8Array(64);
    let lastUpdate = 0;

    try {
      ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }

      if (localStreamRef.current && localStreamRef.current.getAudioTracks().length > 0) {
        const src = ctx.createMediaStreamSource(localStreamRef.current);
        localAnalyser = ctx.createAnalyser();
        localAnalyser.fftSize = 128;
        src.connect(localAnalyser);
      }
      if (remoteAudioStreamRef.current && remoteAudioStreamRef.current.getAudioTracks().length > 0) {
        const src = ctx.createMediaStreamSource(remoteAudioStreamRef.current);
        remoteAnalyser = ctx.createAnalyser();
        remoteAnalyser.fftSize = 128;
        src.connect(remoteAnalyser);
      }
    } catch {
      return;
    }

    const avgLevel = (an: AnalyserNode | null): number => {
      if (!an) return 0;
      an.getByteFrequencyData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 1) sum += buf[i];
      return sum / buf.length;
    };

    const tick = (ts: number) => {
      if (ts - lastUpdate > 90) {
        lastUpdate = ts;
        setLocalSpeaking(!micMuted && avgLevel(localAnalyser) > 14);
        setRemoteSpeaking(!speakerMuted && avgLevel(remoteAnalyser) > 12);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (ctx) void ctx.close().catch(() => undefined);
    };
  }, [phase, relayActive, hasLocalAudio, hasRemoteAudio, micMuted, speakerMuted]);

  const attachRemoteTrack = useCallback(
    (track: MediaStreamTrack) => {
      const rebuildStream = (existing: MediaStream | null, nextTrack?: MediaStreamTrack): MediaStream => {
        const kept = (existing?.getTracks() || []).filter((t) => t.readyState !== 'ended');
        if (nextTrack && !kept.some((t) => t.id === nextTrack.id)) {
          kept.push(nextTrack);
        }
        return new MediaStream(kept);
      };

      if (track.kind === 'audio') {
        remoteAudioStreamRef.current = rebuildStream(remoteAudioStreamRef.current, track);
      } else {
        remoteVideoStreamRef.current = rebuildStream(remoteVideoStreamRef.current, track);
      }

      const refreshFlags = () => {
        if (track.kind === 'audio') {
          remoteAudioStreamRef.current = rebuildStream(remoteAudioStreamRef.current);
        } else {
          remoteVideoStreamRef.current = rebuildStream(remoteVideoStreamRef.current);
        }
        const videoTracks = remoteVideoStreamRef.current?.getVideoTracks() || [];
        const liveUnmutedVid = videoTracks.some((t) => t.readyState === 'live' && !t.muted);
        const liveAud =
          remoteAudioStreamRef.current?.getAudioTracks().some((t) => t.readyState === 'live') ||
          false;
        setHasRemoteVideo(liveUnmutedVid);
        setHasRemoteAudio(liveAud);
        if (!liveUnmutedVid) {
          setHasRemoteFrames(false);
        } else if (
          remoteVideoRef.current &&
          remoteVideoRef.current.videoWidth > 0 &&
          remoteVideoRef.current.videoHeight > 0
        ) {
          setHasRemoteFrames(true);
        }
        bindMediaElements();
      };

      track.onunmute = refreshFlags;
      track.onmute = refreshFlags;
      track.onended = refreshFlags;
      refreshFlags();
    },
    [bindMediaElements]
  );

  const acquireLocalMedia = useCallback(
    async (
      mode: CallMode,
      preferredFacing: 'user' | 'environment',
      strictFeedback = false
    ): Promise<{ stream: MediaStream | null; errorMsg: string | null }> => {
      const result = await acquireMicrophoneOrCamera({
        needVideo: mode === 'video',
        facingMode: preferredFacing,
      });

      if (result.stream) {
        const audioTracks = result.stream.getAudioTracks();
        const videoTracks = result.stream.getVideoTracks();
        setHasLocalAudio(audioTracks.length > 0);
        setHasLocalVideo(videoTracks.length > 0);
        setCamOff(videoTracks.length === 0);
        if (result.videoOnlyFallback) {
          setCallNotice(
            'Camera is live — microphone unavailable here. Tap Chat below to message during the call.'
          );
        } else if (result.audioOnlyFallback) {
          setCallNotice('Camera unavailable — connected with microphone audio.');
        } else {
          setCallNotice(null);
        }
        return { stream: result.stream, errorMsg: null };
      }

      if (!strictFeedback) {
        setCallNotice('Microphone not active — connected in listen & live chat mode.');
      }
      return { stream: null, errorMsg: result.errorMsg };
    },
    []
  );

  const flushPendingIce = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !pc.remoteDescription) return;
    const queued = [...pendingIceRef.current];
    pendingIceRef.current = [];
    for (const c of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale candidate from previous generation
      }
    }
  }, []);

  const triggerIceRestart = useCallback(async () => {
    const pc = pcRef.current;
    const callId = activeCallIdRef.current;
    if (!pc || !callId || pc.signalingState !== 'stable') return;
    const hasRelay = Boolean(relayClientRef.current);
    if (iceRestartCountRef.current >= 3) {
      if (!hasRelay) {
        setCallError('Network connection dropped. Tap Reconnect or End call and try again.');
      }
      return;
    }
    iceRestartCountRef.current += 1;
    if (!hasRelay) {
      setPhase('reconnecting');
      setCallNotice('Reconnecting call audio...');
    }
    try {
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      await updateCallOffer(callId, offer);
    } catch {
      // Fallback if peer connection is already closing
    }
  }, []);

  const attachConnectionMonitors = useCallback(
    (pc: RTCPeerConnection, side: 'caller' | 'callee') => {
      const markConnectedIfReady = () => {
        const connected =
          pc.connectionState === 'connected' ||
          pc.iceConnectionState === 'connected' ||
          pc.iceConnectionState === 'completed';
        if (connected) {
          stopIceRestartTimer();
          iceRestartCountRef.current = 0;
          webrtcConnectedRef.current = true;
          setRelayActive(false);
          setRelayRemoteVideoSrc(null);
          relayClientRef.current?.setWebRtcDirectActive(true);
          setPhase('active');
          setCallError(null);
          setCallNotice((prev) =>
            prev === 'Reconnecting call audio...' ||
            prev === 'Connecting audio & video...' ||
            prev === 'Trying relay connection...'
              ? null
              : prev
          );
          tryPlayRemoteAudio();
        }
      };

      const handleDirectDrop = () => {
        webrtcConnectedRef.current = false;
        if (relayClientRef.current) {
          relayClientRef.current.setWebRtcDirectActive(false);
          setRelayActive(true);
          setPhase('active');
          setCallError(null);
          return true;
        }
        return false;
      };

      pc.onconnectionstatechange = () => {
        markConnectedIfReady();
        if (pc.connectionState === 'disconnected') {
          const stayedLiveOnRelay = handleDirectDrop();
          if (!stayedLiveOnRelay) setCallNotice('Reconnecting call audio...');
          stopIceRestartTimer();
          if (side === 'caller') {
            iceRestartTimerRef.current = window.setTimeout(() => {
              void triggerIceRestart();
            }, 3000);
          }
        } else if (pc.connectionState === 'failed') {
          const stayedLiveOnRelay = handleDirectDrop();
          if (side === 'caller') {
            void triggerIceRestart();
          } else if (!stayedLiveOnRelay) {
            setCallNotice('Reconnecting call audio...');
            setCallError('Network switched. Waiting for reconnect or tap Reconnect.');
          }
        }
      };

      pc.oniceconnectionstatechange = () => {
        markConnectedIfReady();
        if (pc.iceConnectionState === 'checking' && phaseRef.current !== 'active') {
          setPhase('connecting');
        } else if (pc.iceConnectionState === 'disconnected') {
          handleDirectDrop();
          stopIceRestartTimer();
          if (side === 'caller') {
            iceRestartTimerRef.current = window.setTimeout(() => {
              void triggerIceRestart();
            }, 3000);
          }
        } else if (pc.iceConnectionState === 'failed') {
          const stayedLiveOnRelay = handleDirectDrop();
          if (side === 'caller') {
            void triggerIceRestart();
          } else if (!stayedLiveOnRelay) {
            setCallError('Connection interrupted. Tap Reconnect below.');
          }
        }
      };
    },
    [stopIceRestartTimer, triggerIceRestart, tryPlayRemoteAudio]
  );

  const endCall = useCallback(
    async (
      nextStatus: 'ended' | 'declined' | 'missed' = 'ended',
      skipRemoteWrite = false
    ) => {
      if (endingRef.current) return;
      endingRef.current = true;
      try {
        const id = activeCallIdRef.current || pendingIncomingRef.current?.id || null;
        if (id && !skipRemoteWrite) {
          await updateCallStatus(id, nextStatus).catch(() => undefined);
        }
        stopAllMediaAndSubscriptions();
        mountedKeyRef.current = null;
        pendingIncomingRef.current = null;
        setRole(null);
        setPhase('idle');
        setActiveCallId(null);
        setPeerInfo(null);
        setPeerPresenceNote(null);
        setPermIntent(null);
        setPermError(null);
        setElapsedSec(0);
        setCallNotice(null);
        setCallError(null);
        setShowInCallChat(false);
        setInCallText('');
        setInCallSentLog([]);
        onClearCall();
      } finally {
        endingRef.current = false;
      }
    },
    [onClearCall, stopAllMediaAndSubscriptions]
  );

  const ensurePeerTracksAndTransceivers = (
    pc: RTCPeerConnection,
    localStream: MediaStream | null,
    mode: CallMode
  ) => {
    if (localStream) {
      localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
    }
    if (!localStream || localStream.getAudioTracks().length === 0) {
      try {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      } catch {
        // Optional fallback
      }
    }
    if (mode === 'video' && (!localStream || localStream.getVideoTracks().length === 0)) {
      try {
        pc.addTransceiver('video', { direction: 'recvonly' });
      } catch {
        // Optional fallback
      }
    }
  };

  // Start outgoing WebRTC call cleanly
  const beginOutgoingWebRtc = useCallback(
    async (
      target: { peer: MemberProfile; mode: CallMode },
      preAcquiredStream: MediaStream | null
    ) => {
      stopAllMediaAndSubscriptions();
      setRole('caller');
      setCallError(null);
      setElapsedSec(0);
      setMicMuted(false);
      setSpeakerMuted(false);
      setPhase('calling');
      playUiChime(soundEnabled, 880);

      try {
        let localStream = preAcquiredStream;
        if (!localStream) {
          const acq = await acquireLocalMedia(target.mode, 'user', false);
          localStream = acq.stream;
        }
        localStreamRef.current = localStream;
        setHasLocalAudio(Boolean(localStream && localStream.getAudioTracks().length > 0));
        setHasLocalVideo(Boolean(localStream && localStream.getVideoTracks().length > 0));
        bindMediaElements();

        const pc = new RTCPeerConnection(ICE_CONFIG);
        pcRef.current = pc;
        remoteVideoStreamRef.current = new MediaStream();
        remoteAudioStreamRef.current = new MediaStream();

        ensurePeerTracksAndTransceivers(pc, localStream, target.mode);

        const localQueued: RTCIceCandidateInit[] = [];
        pc.ontrack = (ev) => {
          attachRemoteTrack(ev.track);
        };

        pc.onicecandidate = (ev) => {
          if (!ev.candidate) return;
          const candJson = ev.candidate.toJSON();
          if (activeCallIdRef.current) {
            void addCallIceCandidate(activeCallIdRef.current, 'caller', candJson);
          } else {
            localQueued.push(candJson);
          }
        };

        attachConnectionMonitors(pc, 'caller');

        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: target.mode === 'video',
        });
        await pc.setLocalDescription(offer);

        const callId = await createCallSession(currentMember, target.peer, target.mode, offer);
        activeCallIdRef.current = callId;
        setActiveCallId(callId);

        for (const c of localQueued) {
          void addCallIceCandidate(callId, 'caller', c);
        }

        const unsubCall = subscribeCallSession(
          callId,
          async (call) => {
            if (!call) return;
            if (call.status === 'declined') {
              setCallNotice(`${target.peer.fullName} declined the call.`);
              window.setTimeout(() => void endCall('declined', true), 1100);
              return;
            }
            if (call.status === 'ended' || call.status === 'missed') {
              void endCall(call.status, true);
              return;
            }

            const curPc = pcRef.current;
            if (!curPc) return;

            // Start instant HTTPS live relay as soon as callee answers
            if (call.status === 'active' || call.answer?.sdp) {
              startRelayChannel(callId, target.peer.id, target.mode);
            }

            // Handle callee SDP answer (initial or renegotiation)
            if (call.answer?.sdp && call.answer.sdp !== lastRemoteAnswerRef.current) {
              if (curPc.signalingState === 'have-local-offer') {
                lastRemoteAnswerRef.current = call.answer.sdp;
                if (phaseRef.current === 'calling') {
                  setPhase('connecting');
                }
                setCallNotice((prev) => prev || 'Connecting audio & video...');
                await curPc
                  .setRemoteDescription(new RTCSessionDescription(call.answer))
                  .catch(() => undefined);
                await flushPendingIce();
                playUiChime(soundEnabled, 740);

                // Keep trying direct P2P upgrade silently if ICE stays in checking
                if (iceWatchdogTimerRef.current !== null) {
                  window.clearTimeout(iceWatchdogTimerRef.current);
                }
                iceWatchdogTimerRef.current = window.setTimeout(() => {
                  const p = pcRef.current;
                  if (!p || webrtcConnectedRef.current) return;
                  const s = p.iceConnectionState;
                  if (s === 'new' || s === 'checking' || s === 'disconnected' || s === 'failed') {
                    void triggerIceRestart();
                  }
                }, 6000);
              }
            }

            // Handle mid-call renegotiation offer sent by callee (e.g. callee turned on mic mid-call)
            if (
              call.offer?.sdp &&
              curPc.localDescription?.sdp !== call.offer.sdp &&
              call.offer.sdp !== lastRemoteOfferRef.current &&
              (curPc.signalingState === 'stable' || curPc.signalingState === 'have-local-offer')
            ) {
              lastRemoteOfferRef.current = call.offer.sdp;
              try {
                if (curPc.signalingState === 'have-local-offer') {
                  await curPc.setLocalDescription({ type: 'rollback' });
                }
                await curPc.setRemoteDescription(new RTCSessionDescription(call.offer));
                await flushPendingIce();
                const renegotiatedAnswer = await curPc.createAnswer();
                await curPc.setLocalDescription(renegotiatedAnswer);
                lastRemoteAnswerRef.current = renegotiatedAnswer.sdp || '';
                await answerCallSession(callId, renegotiatedAnswer, false);
              } catch {
                // Ignore transient glare race
              }
            }
          },
          (err) => setCallError(err)
        );

        const unsubCand = subscribeCallCandidates(callId, 'callee', async (cand) => {
          const curPc = pcRef.current;
          if (!curPc) return;
          if (curPc.remoteDescription) {
            await curPc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
          } else {
            pendingIceRef.current.push(cand);
          }
        });

        unsubsRef.current.push(unsubCall, unsubCand);
      } catch (err: unknown) {
        setCallError(err instanceof Error ? err.message : 'Unable to start call.');
      }
    },
    [
      acquireLocalMedia,
      attachConnectionMonitors,
      attachRemoteTrack,
      bindMediaElements,
      currentMember,
      endCall,
      flushPendingIce,
      soundEnabled,
      startRelayChannel,
      stopAllMediaAndSubscriptions,
      triggerIceRestart,
    ]
  );

  // Triggered on outgoingTarget change: NEVER block calls on stale presence!
  useEffect(() => {
    if (!outgoingTarget) {
      mountedKeyRef.current = null;
      return;
    }
    const key = `out_${outgoingTarget.peer.id}_${outgoingTarget.mode}`;
    if (mountedKeyRef.current === key && phaseRef.current !== 'idle') return;
    mountedKeyRef.current = key;

    let cancelled = false;
    setCallError(null);
    setCallNotice(null);
    setPermError(null);
    setPeerPresenceNote(null);
    setElapsedSec(0);
    setMicMuted(false);
    setSpeakerMuted(false);
    setCallMode(outgoingTarget.mode);
    setPeerInfo({
      id: outgoingTarget.peer.id,
      name: outgoingTarget.peer.fullName,
      username: outgoingTarget.peer.username,
      initials: outgoingTarget.peer.initials,
      color: outgoingTarget.peer.color,
    });

    // Non-blocking quick presence hint (never prevents ringing!)
    void fetchUserPresenceStatus(outgoingTarget.peer.id)
      .then((st) => {
        if (cancelled) return;
        if (st.presence === 'busy') {
          setPeerPresenceNote('Set to Busy — still ringing');
        } else if (st.presence === 'offline') {
          setPeerPresenceNote('May be away — still ringing their app');
        } else {
          setPeerPresenceNote(null);
        }
      })
      .catch(() => undefined);

    void (async () => {
      const micPerm = await queryMediaPermState('microphone');
      if (cancelled) return;
      // Only pause on the permission screen when explicitly denied; otherwise start right away
      // so the original user tap gesture stays intact for getUserMedia & audio playback!
      if (micPerm === 'denied') {
        setPermIntent('outgoing');
        setPermError(null);
        setPhase('permission_prompt');
        return;
      }
      await beginOutgoingWebRtc(outgoingTarget, null);
    })();

    return () => {
      cancelled = true;
    };
  }, [outgoingTarget, beginOutgoingWebRtc]);

  // Show incoming full-screen ringing screen without interrupting an active/connecting call
  useEffect(() => {
    if (!incomingCall) {
      if (phaseRef.current === 'ringing_in') {
        setPhase('idle');
        setPeerInfo(null);
        pendingIncomingRef.current = null;
      }
      return;
    }
    if (outgoingTarget) return;
    if (activeCallIdRef.current && activeCallIdRef.current !== incomingCall.id) return;
    const p = phaseRef.current;
    if (
      p === 'active' ||
      p === 'connecting' ||
      p === 'reconnecting' ||
      p === 'calling' ||
      (p === 'permission_prompt' && permIntent === 'incoming')
    ) {
      return;
    }

    pendingIncomingRef.current = incomingCall;
    setCallMode(incomingCall.mode);
    setPeerInfo({
      id: incomingCall.callerUid,
      name: incomingCall.callerName,
      initials: incomingCall.callerInitials,
      color: incomingCall.callerColor,
    });
    setPhase('ringing_in');
  }, [incomingCall, outgoingTarget, permIntent]);

  // Ringtone / ringback tone
  useEffect(() => {
    if (phase !== 'ringing_in' && phase !== 'calling') return;

    let stopped = false;
    let ctx: AudioContext | null = null;

    const ringBurst = () => {
      if (stopped || !soundEnabled) return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!ctx) ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => undefined);
        }
        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();

        if (phase === 'ringing_in') {
          osc1.frequency.setValueAtTime(523.25, now);
          osc2.frequency.setValueAtTime(659.25, now);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
          osc1.connect(gain);
          osc2.connect(gain);
          gain.connect(ctx.destination);
          osc1.start(now);
          osc2.start(now);
          osc1.stop(now + 0.78);
          osc2.stop(now + 0.78);
        } else {
          osc1.frequency.setValueAtTime(440, now);
          osc2.frequency.setValueAtTime(480, now);
          gain.gain.setValueAtTime(0.03, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
          osc1.connect(gain);
          osc2.connect(gain);
          gain.connect(ctx.destination);
          osc1.start(now);
          osc2.start(now);
          osc1.stop(now + 0.58);
          osc2.stop(now + 0.58);
        }
      } catch {
        // AudioContext requires user gesture
      }

      if (phase === 'ringing_in' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([420, 220, 420]);
        } catch {
          // Optional
        }
      }
    };

    ringBurst();
    const intervalId = window.setInterval(ringBurst, phase === 'ringing_in' ? 2100 : 2800);

    return () => {
      stopped = true;
      window.clearInterval(intervalId);
      if (typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(0);
        } catch {
          // Ignore
        }
      }
      if (ctx) void ctx.close().catch(() => undefined);
    };
  }, [phase, soundEnabled]);

  // Timeout unanswered outgoing call after 45s
  useEffect(() => {
    if (phase !== 'calling') return;
    const timeoutId = window.setTimeout(() => {
      setCallNotice(`${peerInfo?.name || 'Recipient'} did not answer.`);
      window.setTimeout(() => void endCall('missed'), 1500);
    }, 45000);
    return () => window.clearTimeout(timeoutId);
  }, [phase, peerInfo?.name, endCall]);

  // Call duration timer runs ONLY while actually connected
  useEffect(() => {
    if (phase !== 'active') return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  // Cleanup on unmount
  useEffect(() => {
    return () => stopAllMediaAndSubscriptions();
  }, [stopAllMediaAndSubscriptions]);

  const completeIncomingAccept = useCallback(
    async (call: CallSession, preAcquiredStream: MediaStream | null) => {
      stopAllMediaAndSubscriptions();
      setRole('callee');
      setCallError(null);
      setCallNotice(null);
      setElapsedSec(0);
      setMicMuted(false);
      setSpeakerMuted(false);
      setCallMode(call.mode);
      setActiveCallId(call.id);
      activeCallIdRef.current = call.id;
      setPhase('connecting');

      try {
        let localStream = preAcquiredStream;
        if (!localStream) {
          const acq = await acquireLocalMedia(call.mode, 'user', false);
          localStream = acq.stream;
        }
        localStreamRef.current = localStream;
        setHasLocalAudio(Boolean(localStream && localStream.getAudioTracks().length > 0));
        setHasLocalVideo(Boolean(localStream && localStream.getVideoTracks().length > 0));
        bindMediaElements();

        // Launch instant HTTPS live relay in parallel so callee connects within ~1-2 seconds on 4G/CGNAT
        startRelayChannel(call.id, call.callerUid, call.mode);

        const pc = new RTCPeerConnection(ICE_CONFIG);
        pcRef.current = pc;
        remoteVideoStreamRef.current = new MediaStream();
        remoteAudioStreamRef.current = new MediaStream();

        pc.ontrack = (event) => {
          attachRemoteTrack(event.track);
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            void addCallIceCandidate(call.id, 'callee', event.candidate.toJSON());
          }
        };

        attachConnectionMonitors(pc, 'callee');

        // Callee MUST setRemoteDescription(offer) BEFORE attaching local tracks so m-line mids match cleanly
        if (call.offer?.sdp) {
          lastRemoteOfferRef.current = call.offer.sdp;
          await pc.setRemoteDescription(new RTCSessionDescription(call.offer));
          await flushPendingIce();
        }

        if (localStream) {
          const transceivers = pc.getTransceivers();
          for (const track of localStream.getTracks()) {
            const matchingTr = transceivers.find(
              (tr) =>
                (tr.receiver.track?.kind === track.kind || tr.sender.track?.kind === track.kind) &&
                !tr.sender.track
            );
            if (matchingTr) {
              matchingTr.direction = 'sendrecv';
              await matchingTr.sender.replaceTrack(track);
            } else {
              pc.addTrack(track, localStream);
            }
          }
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        lastRemoteAnswerRef.current = answer.sdp || '';
        await answerCallSession(call.id, answer, true);
        playUiChime(soundEnabled, 780);

        const unsubCall = subscribeCallSession(
          call.id,
          async (updatedCall) => {
            if (!updatedCall) return;
            if (
              updatedCall.status === 'ended' ||
              updatedCall.status === 'declined' ||
              updatedCall.status === 'missed'
            ) {
              void endCall(updatedCall.status, true);
              return;
            }
            const curPc = pcRef.current;
            if (!curPc) return;

            // Handle caller renegotiation / ICE restart offers
            if (
              updatedCall.offer?.sdp &&
              updatedCall.offer.sdp !== lastRemoteOfferRef.current &&
              curPc.localDescription?.sdp !== updatedCall.offer.sdp
            ) {
              lastRemoteOfferRef.current = updatedCall.offer.sdp;
              try {
                if (curPc.signalingState === 'have-local-offer') {
                  await curPc.setLocalDescription({ type: 'rollback' });
                }
                await curPc.setRemoteDescription(new RTCSessionDescription(updatedCall.offer));
                await flushPendingIce();
                const newAns = await curPc.createAnswer();
                await curPc.setLocalDescription(newAns);
                lastRemoteAnswerRef.current = newAns.sdp || '';
                await answerCallSession(call.id, newAns, true);
              } catch {
                // Ignore transient glare race
              }
            }

            // Handle answer if callee initiated renegotiation
            if (
              updatedCall.answer?.sdp &&
              updatedCall.answer.sdp !== lastRemoteAnswerRef.current &&
              curPc.signalingState === 'have-local-offer'
            ) {
              lastRemoteAnswerRef.current = updatedCall.answer.sdp;
              await curPc
                .setRemoteDescription(new RTCSessionDescription(updatedCall.answer))
                .catch(() => undefined);
              await flushPendingIce();
            }
          },
          (err) => setCallError(err)
        );

        const unsubCand = subscribeCallCandidates(call.id, 'caller', async (cand) => {
          const curPc = pcRef.current;
          if (!curPc) return;
          if (curPc.remoteDescription) {
            await curPc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
          } else {
            pendingIceRef.current.push(cand);
          }
        });

        unsubsRef.current.push(unsubCall, unsubCand);
      } catch (err: unknown) {
        setCallError(err instanceof Error ? err.message : 'Unable to answer call.');
      }
    },
    [
      acquireLocalMedia,
      attachConnectionMonitors,
      attachRemoteTrack,
      bindMediaElements,
      endCall,
      flushPendingIce,
      soundEnabled,
      startRelayChannel,
      stopAllMediaAndSubscriptions,
    ]
  );

  const handleAcceptIncoming = useCallback(async () => {
    const call = incomingCall || pendingIncomingRef.current;
    if (!call) return;
    pendingIncomingRef.current = call;

    // Unlock audio & request mic/camera directly inside the Answer tap gesture!
    relayClientRef.current?.unlockAllAudio();
    await completeIncomingAccept(call, null);
  }, [incomingCall, completeIncomingAccept]);

  const handleDeclineIncoming = useCallback(async () => {
    const call = incomingCall || pendingIncomingRef.current;
    if (call) {
      await updateCallStatus(call.id, 'declined').catch(() => undefined);
    }
    pendingIncomingRef.current = null;
    setPhase('idle');
    setPeerInfo(null);
    onClearCall();
  }, [incomingCall, onClearCall]);

  useEffect(() => {
    if (!externalAction || !incomingCall) return;
    if (externalAction.callId && externalAction.callId !== incomingCall.id) return;
    const action = externalAction.action;
    onClearExternalAction?.();
    if (action === 'answer') {
      void handleAcceptIncoming();
    } else if (action === 'decline') {
      void handleDeclineIncoming();
    }
  }, [externalAction, incomingCall, onClearExternalAction, handleAcceptIncoming, handleDeclineIncoming]);

  const handleGrantPermissionsClick = async () => {
    setRequestingPerm(true);
    setPermError(null);
    relayClientRef.current?.unlockAllAudio();
    try {
      const { stream, errorMsg } = await acquireLocalMedia(callMode, 'user', true);
      if (!stream) {
        setPermError(
          errorMsg || 'Please allow microphone access in your browser prompt to speak on the call.'
        );
        return;
      }
      if (permIntent === 'outgoing' && outgoingTarget) {
        setPermIntent(null);
        await beginOutgoingWebRtc(outgoingTarget, stream);
      } else if (permIntent === 'incoming' && (incomingCall || pendingIncomingRef.current)) {
        const targetCall = (incomingCall || pendingIncomingRef.current) as CallSession;
        setPermIntent(null);
        await completeIncomingAccept(targetCall, stream);
      }
    } finally {
      setRequestingPerm(false);
    }
  };

  const handleContinueListenOnly = async () => {
    setPermError(null);
    relayClientRef.current?.unlockAllAudio();
    if (permIntent === 'outgoing' && outgoingTarget) {
      setPermIntent(null);
      await beginOutgoingWebRtc(outgoingTarget, null);
    } else if (permIntent === 'incoming' && (incomingCall || pendingIncomingRef.current)) {
      const targetCall = (incomingCall || pendingIncomingRef.current) as CallSession;
      setPermIntent(null);
      await completeIncomingAccept(targetCall, null);
    }
  };

  // In-call mic/cam upgrade & safe SDP renegotiation
  const handleRetryMicInCall = async () => {
    const { stream, errorMsg } = await acquireLocalMedia(callMode, facingMode, true);
    if (!stream) {
      setCallNotice(errorMsg || 'Allow Microphone in browser settings, then tap Retry Mic.');
      return;
    }

    // Preserve existing live tracks of any kind not present in the newly acquired stream
    const newKinds = new Set(stream.getTracks().map((t) => t.kind));
    const prevTracks = localStreamRef.current?.getTracks() || [];
    const preservedTracks: MediaStreamTrack[] = [];
    for (const oldTrack of prevTracks) {
      if (!newKinds.has(oldTrack.kind) && oldTrack.readyState === 'live') {
        preservedTracks.push(oldTrack);
      } else {
        try {
          oldTrack.stop();
        } catch {
          // Ignore
        }
      }
    }
    const mergedStream = new MediaStream([...stream.getTracks(), ...preservedTracks]);
    localStreamRef.current = mergedStream;
    setHasLocalAudio(mergedStream.getAudioTracks().some((t) => t.readyState === 'live'));
    setHasLocalVideo(mergedStream.getVideoTracks().some((t) => t.readyState === 'live'));
    setCamOff(!mergedStream.getVideoTracks().some((t) => t.readyState === 'live'));
    if (stream.getAudioTracks().length > 0) {
      setMicMuted(false);
      relayClientRef.current?.setMicMuted(false);
    }
    relayClientRef.current?.unlockAllAudio();
    relayClientRef.current?.updateMicStream(mergedStream);
    bindMediaElements();

    const pc = pcRef.current;
    const callId = activeCallIdRef.current;
    if (pc && callId) {
      const transceivers = pc.getTransceivers();
      for (const track of stream.getTracks()) {
        const matchingTr = transceivers.find(
          (tr) =>
            tr.receiver.track?.kind === track.kind || tr.sender.track?.kind === track.kind
        );
        if (matchingTr) {
          matchingTr.direction = 'sendrecv';
          await matchingTr.sender.replaceTrack(track);
        } else {
          pc.addTrack(track, mergedStream);
        }
      }

      if (pc.signalingState === 'stable') {
        try {
          const newOffer = await pc.createOffer();
          await pc.setLocalDescription(newOffer);
          await updateCallOffer(callId, newOffer);
        } catch {
          // Safe fallback if peer is simultaneously negotiating
        }
      }
    }
    setCallNotice(null);
    tryPlayRemoteAudio();
  };

  const toggleMute = () => {
    const next = !micMuted;
    setMicMuted(next);
    relayClientRef.current?.unlockAllAudio();
    relayClientRef.current?.setMicMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    tryPlayRemoteAudio();
  };

  const toggleSpeaker = () => {
    const next = !speakerMuted;
    setSpeakerMuted(next);
    relayClientRef.current?.unlockAllAudio();
    relayClientRef.current?.setSpeakerMuted(next);
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = next;
      if (!next) tryPlayRemoteAudio();
    }
  };

  const toggleCamera = () => {
    const next = !camOff;
    setCamOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const flipCamera = async () => {
    if (callMode !== 'video' || !pcRef.current) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: nextFacing },
      });
      const newTrack = nextStream.getVideoTracks()[0];
      if (!newTrack) return;
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newTrack);
      }
      localStreamRef.current?.getVideoTracks().forEach((t) => t.stop());
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
        localStreamRef.current.addTrack(newTrack);
      } else {
        localStreamRef.current = nextStream;
      }
      setFacingMode(nextFacing);
      setCamOff(false);
      setHasLocalVideo(true);
      relayClientRef.current?.updateMicStream(localStreamRef.current);
      bindMediaElements();
    } catch {
      setCallNotice('Only one camera available on this device.');
    }
  };

  if (phase === 'idle') return null;

  // 1. MICROPHONE & CAMERA PERMISSION PROMPT
  if (phase === 'permission_prompt') {
    const needsCam = callMode === 'video';
    return (
      <div
        className="fixed inset-0 z-[3600] bg-slate-950/95 backdrop-blur-xl text-white flex flex-col items-center justify-center p-6 text-center"
        role="dialog"
        aria-modal="true"
        aria-label="Microphone and camera permissions"
      >
        <div className="w-full max-w-sm bg-slate-900 border border-slate-700 rounded-3xl p-6 shadow-2xl space-y-4">
          <div className="w-16 h-16 mx-auto rounded-full bg-emerald-500/20 border border-emerald-400/50 flex items-center justify-center text-emerald-300 text-2xl">
            <i className={`fa-solid ${needsCam ? 'fa-video' : 'fa-microphone'}`} />
          </div>

          <div className="space-y-1.5">
            <h3 className="text-base font-extrabold">
              {needsCam ? 'Allow Microphone & Camera' : 'Allow Microphone Access'}
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              {permIntent === 'incoming'
                ? `To speak with ${peerInfo?.name || 'this caller'}, allow your ${needsCam ? 'microphone and camera' : 'microphone'}.`
                : `Before calling ${peerInfo?.name || 'this person'}, allow your ${needsCam ? 'microphone and camera' : 'microphone'} so you can talk clearly.`}
            </p>
          </div>

          {permError && (
            <div className="bg-rose-950/75 border border-rose-500/50 text-rose-100 text-[11px] font-semibold p-3 rounded-2xl text-left space-y-2">
              <div>{permError}</div>
              <div className="text-[10.5px] text-amber-200 leading-relaxed">
                <strong>Quick Fix:</strong> Tap the <strong>lock / sliders icon</strong> at the top of Chrome&apos;s address bar → <strong>Permissions</strong> → set <strong>Microphone</strong>{needsCam ? ' & Camera' : ''} to <strong>Allow</strong>, then tap the green button below.
              </div>
              {(() => {
                let inFrame = false;
                try {
                  inFrame = window.self !== window.top;
                } catch {
                  inFrame = true;
                }
                if (!inFrame && !isAndroidWebViewHost()) return null;
                return (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold"
                  >
                    <i className="fa-solid fa-arrow-up-right-from-square" />
                    <span>Open Full App in Chrome</span>
                  </a>
                );
              })()}
            </div>
          )}

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={requestingPerm}
              onClick={() => void handleGrantPermissionsClick()}
              className="w-full py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold cursor-pointer flex items-center justify-center gap-2 shadow-lg disabled:opacity-60"
            >
              <i className={`fa-solid ${needsCam ? 'fa-video' : 'fa-microphone'}`} />
              <span>
                {requestingPerm
                  ? 'Requesting...'
                  : needsCam
                  ? 'Allow Mic & Camera & Call'
                  : 'Allow Microphone & Call'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleContinueListenOnly()}
              className="w-full py-2.5 rounded-2xl bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] font-bold cursor-pointer"
            >
              Join in Listen &amp; Chat Mode
            </button>

            <button
              type="button"
              onClick={() =>
                permIntent === 'incoming' ? void handleDeclineIncoming() : void endCall('ended')
              }
              className="w-full py-2 text-rose-400 hover:text-rose-300 text-xs font-bold cursor-pointer"
            >
              {permIntent === 'incoming' ? 'Decline Call' : 'Cancel Call'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 2. FULLSCREEN INCOMING CALL SCREEN
  if (phase === 'ringing_in' && incomingCall) {
    return (
      <div
        className="fixed inset-0 z-[3600] bg-gradient-to-b from-slate-950 via-slate-900 to-emerald-950 text-white flex flex-col justify-between py-12 px-6 overflow-hidden"
        role="alertdialog"
        aria-modal="true"
        aria-label="Incoming call"
      >
        <div className="text-center space-y-1.5">
          <div className="inline-flex items-center gap-1.5 bg-white/10 border border-white/15 px-3 py-1 rounded-full text-[11px] font-bold text-emerald-300">
            <i className="fa-solid fa-lock text-[10px]" />
            <span>Sage Connect · Direct Call</span>
          </div>
          <div className="text-xs font-semibold text-slate-300 flex items-center justify-center gap-1.5 pt-1">
            <i
              className={`fa-solid ${incomingCall.mode === 'video' ? 'fa-video' : 'fa-phone'} text-emerald-400`}
            />
            <span>Incoming {incomingCall.mode === 'video' ? 'Video Call' : 'Voice Call'}</span>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center text-center gap-5">
          <div className="relative flex items-center justify-center">
            <span className="absolute w-44 h-44 rounded-full border border-emerald-400/25 animate-ping" />
            <span className="absolute w-36 h-36 rounded-full bg-emerald-500/15 animate-pulse" />
            <div
              className="relative w-28 h-28 rounded-full flex items-center justify-center text-3xl font-extrabold text-white shadow-2xl ring-4 ring-emerald-400/60"
              style={{ backgroundColor: incomingCall.callerColor || '#3b82f6' }}
            >
              {incomingCall.callerInitials}
            </div>
          </div>

          <div className="space-y-1">
            <h2 className="text-2xl font-extrabold tracking-tight">{incomingCall.callerName}</h2>
            <p className="text-sm text-emerald-300 font-semibold animate-pulse">
              Incoming call — tap Answer to talk
            </p>
          </div>
        </div>

        <div className="w-full max-w-xs mx-auto flex items-center justify-around pb-4">
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDeclineIncoming()}
              aria-label="Decline call"
              className="w-16 h-16 rounded-full bg-rose-600 hover:bg-rose-500 active:scale-95 text-white flex items-center justify-center cursor-pointer shadow-2xl transition-transform"
            >
              <i className="fa-solid fa-phone-slash text-xl" />
            </button>
            <span className="text-xs font-bold text-slate-200">Decline</span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => void handleAcceptIncoming()}
              aria-label="Answer call"
              className="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 flex items-center justify-center cursor-pointer shadow-2xl ring-4 ring-emerald-400/35 animate-bounce transition-transform"
            >
              <i
                className={`fa-solid ${incomingCall.mode === 'video' ? 'fa-video' : 'fa-phone'} text-xl`}
              />
            </button>
            <span className="text-xs font-bold text-emerald-300">Answer</span>
          </div>
        </div>
      </div>
    );
  }

  // 3. OUTGOING / CONNECTING / ACTIVE CALL FULLSCREEN OVERLAY
  const statusLabel =
    phase === 'calling'
      ? peerPresenceNote
        ? `Ringing · ${peerPresenceNote}`
        : 'Ringing their app...'
      : phase === 'connecting'
      ? 'Connecting voice & video...'
      : phase === 'reconnecting'
      ? 'Reconnecting...'
      : `${callMode === 'video' ? 'Video' : 'Voice'} · ${formatDuration(elapsedSec)}`;

  return (
    <div
      className="fixed inset-0 z-[3600] bg-slate-950/95 backdrop-blur-md text-white flex flex-col justify-between p-4 sm:p-6 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Live Call"
      onClick={() => {
        relayClientRef.current?.unlockPlayback();
        if (audioPlayBlocked) {
          setAudioPlayBlocked(false);
          tryPlayRemoteAudio();
        }
      }}
    >
      {/* Dedicated audio element ensures two-way voice plays cleanly with zero echo */}
      <audio
        ref={remoteAudioRef}
        autoPlay
        playsInline
        muted={speakerMuted}
        onLoadedMetadata={() => tryPlayRemoteAudio()}
        className="hidden"
      />

      {/* Top Call Info Header */}
      <div className="flex items-center justify-between gap-3 max-w-4xl w-full mx-auto">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0 transition-shadow ${
              remoteSpeaking ? 'ring-2 ring-emerald-400 shadow-lg shadow-emerald-500/40' : ''
            }`}
            style={{ backgroundColor: peerInfo?.color || '#3b82f6' }}
          >
            {peerInfo?.initials || 'SC'}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-extrabold truncate">
              {peerInfo?.name || 'Sage Connect Call'}
              {peerInfo?.username ? (
                <span className="ml-1.5 text-[11px] font-bold text-sky-300">@{peerInfo.username}</span>
              ) : null}
            </div>
            <div className="text-[11px] text-slate-300 flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  phase === 'active'
                    ? 'bg-emerald-400'
                    : phase === 'reconnecting'
                    ? 'bg-rose-400 animate-pulse'
                    : 'bg-amber-400 animate-pulse'
                }`}
              />
              <span className="truncate">{statusLabel}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!hasLocalAudio && (
            <button
              type="button"
              onClick={() => void handleRetryMicInCall()}
              className="text-[10px] font-extrabold bg-amber-400 hover:bg-amber-300 text-slate-950 px-3 py-1.5 rounded-full cursor-pointer animate-pulse shadow"
            >
              <i className="fa-solid fa-microphone mr-1" />
              Enable Mic
            </button>
          )}
          {hasLocalAudio && !micMuted && (
            <div
              className={`text-[10px] font-bold px-2.5 py-1 rounded-full transition-colors ${
                localSpeaking ? 'bg-emerald-500/25 text-emerald-300' : 'bg-white/10 text-slate-300'
              }`}
            >
              <i className="fa-solid fa-microphone mr-1" />
              {localSpeaking ? 'Speaking' : 'Mic On'}
            </div>
          )}
        </div>
      </div>

      {/* Main Call Stage */}
      <div className="relative flex-1 my-3 max-w-4xl w-full mx-auto rounded-3xl overflow-hidden bg-slate-900 border border-slate-800 flex items-center justify-center">
        {/* Remote Video — ALWAYS kept mounted so frames decode immediately; hidden cleanly until real frames arrive */}
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          muted
          controls={false}
          disablePictureInPicture
          poster={TRANSPARENT_VIDEO_POSTER}
          onLoadedMetadata={() => {
            const el = remoteVideoRef.current;
            if (!el) return;
            el.play().catch(() => undefined);
            if (el.videoWidth > 0 && el.videoHeight > 0) setHasRemoteFrames(true);
          }}
          onLoadedData={() => {
            const el = remoteVideoRef.current;
            if (el && el.videoWidth > 0 && el.videoHeight > 0) setHasRemoteFrames(true);
          }}
          onPlaying={() => {
            const el = remoteVideoRef.current;
            if (el && el.videoWidth > 0 && el.videoHeight > 0) setHasRemoteFrames(true);
          }}
          onResize={() => {
            const el = remoteVideoRef.current;
            if (el && el.videoWidth > 0 && el.videoHeight > 0) setHasRemoteFrames(true);
          }}
          className={`absolute inset-0 w-full h-full object-cover ${
            callMode === 'video' && hasRemoteVideo && hasRemoteFrames
              ? 'opacity-100 z-[1]'
              : 'opacity-0 pointer-events-none z-0'
          }`}
        />

        {/* Live HTTPS Relay Video Frame (shows seamlessly whenever direct WebRTC video isn't live yet) */}
        {callMode === 'video' && (!hasRemoteVideo || !hasRemoteFrames) && relayRemoteVideoSrc && (
          <img
            src={relayRemoteVideoSrc}
            alt={peerInfo?.name || 'Caller video'}
            className="absolute inset-0 w-full h-full object-cover z-[1]"
          />
        )}

        {/* Local Camera — Fullscreen while ringing/waiting (WhatsApp style), smoothly moves to PiP once peer video arrives! */}
        {callMode === 'video' && hasLocalVideo && !camOff && (
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            controls={false}
            disablePictureInPicture
            poster={TRANSPARENT_VIDEO_POSTER}
            className={`transition-all duration-300 object-cover bg-slate-900 ${
              facingMode === 'user' ? '-scale-x-100' : ''
            } ${
              (hasRemoteVideo && hasRemoteFrames) || relayRemoteVideoSrc
                ? 'absolute bottom-3 right-3 z-[4] w-28 sm:w-40 aspect-[3/4] sm:aspect-video rounded-2xl border-2 border-white/40 shadow-xl'
                : 'absolute inset-0 z-[1] w-full h-full opacity-90'
            }`}
          />
        )}

        {/* Avatar & Status Overlay when remote video frames aren't live yet */}
        {((!hasRemoteVideo || !hasRemoteFrames) && !relayRemoteVideoSrc || callMode === 'audio') && (
          <div
            className={`relative z-[2] flex flex-col items-center justify-center text-center p-6 space-y-3 w-full h-full ${
              callMode === 'video' && hasLocalVideo && !camOff
                ? 'bg-gradient-to-b from-slate-950/60 via-slate-950/40 to-slate-950/75'
                : ''
            }`}
          >
            <div className="relative flex items-center justify-center">
              {remoteSpeaking && (
                <span className="absolute w-32 h-32 rounded-full border-2 border-emerald-400/60 animate-ping" />
              )}
              <div
                className={`relative w-24 h-24 rounded-full flex items-center justify-center text-2xl font-extrabold text-white shadow-xl transition-all ${
                  remoteSpeaking
                    ? 'ring-4 ring-emerald-400 scale-105'
                    : phase === 'active'
                    ? 'ring-4 ring-emerald-500/40'
                    : 'ring-4 ring-white/25'
                }`}
                style={{ backgroundColor: peerInfo?.color || '#3b82f6' }}
              >
                {peerInfo?.initials || 'SC'}
              </div>
            </div>
            <div className="text-base font-extrabold drop-shadow">{peerInfo?.name}</div>
            {peerInfo?.username && (
              <div className="text-[11px] font-bold text-sky-300 -mt-2">@{peerInfo.username}</div>
            )}
            <div className="text-xs text-slate-200 max-w-xs drop-shadow">
              {phase === 'calling'
                ? 'Ringing their Sage Connect app...'
                : phase === 'connecting'
                ? 'Linking live video & audio...'
                : phase === 'reconnecting'
                ? 'Reconnecting your call...'
                : callMode === 'video'
                ? relayActive && !relayPeerOnline
                  ? 'Live audio ready · Waiting for peer...'
                  : 'Connected · Waiting for their camera'
                : remoteSpeaking
                ? 'Speaking...'
                : hasRemoteAudio || relayPeerOnline
                ? 'Connected · Voice live'
                : 'Connected · Ready to talk'}
            </div>

            {phase === 'calling' && onSwitchToMessage && peerInfo && (
              <button
                type="button"
                onClick={() => {
                  const pid = peerInfo.id;
                  void endCall('ended');
                  onSwitchToMessage(pid);
                }}
                className="mt-1 px-4 py-2 rounded-full bg-slate-950/70 hover:bg-slate-950/90 border border-white/20 text-xs font-bold text-white cursor-pointer"
              >
                <i className="fa-solid fa-comment-dots mr-1.5" />
                Send Message Instead
              </button>
            )}
          </div>
        )}

        {/* Prominent Tap-to-Hear banner if browser blocked autoplay */}
        {audioPlayBlocked && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              tryPlayRemoteAudio();
            }}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-10 bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold px-4 py-2 rounded-full shadow-lg cursor-pointer flex items-center gap-2 animate-bounce"
          >
            <i className="fa-solid fa-volume-high" />
            <span>Tap to Hear Audio</span>
          </button>
        )}

        {callNotice && !audioPlayBlocked && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[6] max-w-[92%] bg-slate-950/90 border border-slate-700 text-amber-300 text-[11px] font-bold px-3 py-1.5 rounded-full shadow flex items-center gap-2">
            <span className="truncate">{callNotice}</span>
            {!hasLocalAudio && (
              <button
                type="button"
                onClick={() => void handleRetryMicInCall()}
                className="bg-amber-400 text-slate-950 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 cursor-pointer"
              >
                Allow Mic
              </button>
            )}
          </div>
        )}

        {callError && (
          <div className="absolute bottom-3 left-3 z-[6] max-w-[90%] bg-rose-600/95 text-white text-xs font-bold px-3 py-2 rounded-xl shadow flex items-center gap-2">
            <span className="truncate">{callError}</span>
            {roleRef.current === 'caller' && (
              <button
                type="button"
                onClick={() => {
                  iceRestartCountRef.current = 0;
                  void triggerIceRestart();
                }}
                className="bg-white text-rose-700 px-2.5 py-0.5 rounded-lg text-[10px] font-extrabold shrink-0 cursor-pointer"
              >
                Reconnect
              </button>
            )}
          </div>
        )}

        {/* Integrated In-Call Quick Message Panel */}
        {showInCallChat && peerInfo && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const clean = inCallText.trim();
              if (!clean || inCallSending) return;
              setInCallSending(true);
              try {
                await sendPrivateDirectMessage(currentMember.id, currentMember.fullName, peerInfo.id, {
                  text: clean,
                });
                setInCallSentLog((prev) => [...prev.slice(-3), clean]);
                setInCallText('');
              } catch {
                setCallNotice('Unable to send message right now.');
              } finally {
                setInCallSending(false);
              }
            }}
            className="absolute bottom-3 left-3 right-3 sm:right-auto sm:w-80 bg-slate-950/92 border border-slate-700 rounded-2xl p-2.5 space-y-1.5 shadow-2xl"
          >
            <div className="flex items-center justify-between text-[10px] font-bold text-emerald-300">
              <span>Live Chat with {peerInfo.name}</span>
              <button
                type="button"
                onClick={() => setShowInCallChat(false)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>
            {inCallSentLog.length > 0 && (
              <div className="space-y-1 max-h-20 overflow-y-auto">
                {inCallSentLog.map((msg, i) => (
                  <div key={i} className="text-[11px] bg-blue-600/90 text-white rounded-lg px-2 py-1">
                    {msg}
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-1.5">
              <input
                type="text"
                value={inCallText}
                onChange={(e) => setInCallText(e.target.value)}
                placeholder="Type message inside call..."
                className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-white outline-none focus:border-emerald-400"
              />
              <button
                type="submit"
                disabled={inCallSending}
                className="px-3 py-1.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-extrabold cursor-pointer disabled:opacity-60"
              >
                Send
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Bottom Call Controls */}
      <div className="flex items-center justify-center gap-2.5 sm:gap-3.5 max-w-lg w-full mx-auto pb-1">
        <button
          type="button"
          onClick={hasLocalAudio ? toggleMute : () => void handleRetryMicInCall()}
          aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
          title={micMuted ? 'Unmute mic' : 'Mute mic'}
          className={`w-12 h-12 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            !hasLocalAudio || micMuted
              ? 'bg-amber-400 text-slate-950'
              : 'bg-white/15 hover:bg-white/25 text-white'
          }`}
        >
          <i
            className={`fa-solid ${!hasLocalAudio || micMuted ? 'fa-microphone-slash' : 'fa-microphone'} text-base`}
          />
        </button>

        <button
          type="button"
          onClick={toggleSpeaker}
          aria-label={speakerMuted ? 'Unmute speaker' : 'Mute speaker'}
          title={speakerMuted ? 'Speaker muted' : 'Speaker on'}
          className={`w-12 h-12 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            speakerMuted
              ? 'bg-amber-400 text-slate-950'
              : 'bg-white/15 hover:bg-white/25 text-white'
          }`}
        >
          <i
            className={`fa-solid ${speakerMuted ? 'fa-volume-xmark' : 'fa-volume-high'} text-base`}
          />
        </button>

        {callMode === 'video' && (
          <>
            <button
              type="button"
              onClick={hasLocalVideo ? toggleCamera : () => void handleRetryMicInCall()}
              aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
              className={`w-12 h-12 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                camOff || !hasLocalVideo
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
            >
              <i
                className={`fa-solid ${camOff || !hasLocalVideo ? 'fa-video-slash' : 'fa-video'} text-base`}
              />
            </button>

            <button
              type="button"
              onClick={() => void flipCamera()}
              aria-label="Switch camera"
              className="w-12 h-12 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <i className="fa-solid fa-camera-rotate text-base" />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => setShowInCallChat((s) => !s)}
          aria-label="Live chat in call"
          title="Send live message during call"
          className={`w-12 h-12 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            showInCallChat ? 'bg-blue-500 text-white' : 'bg-white/15 hover:bg-white/25 text-white'
          }`}
        >
          <i className="fa-solid fa-comment-dots text-base" />
        </button>

        <button
          type="button"
          onClick={() => void endCall(phase === 'calling' ? 'missed' : 'ended')}
          aria-label="End call"
          className="px-5 h-12 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-xs flex items-center gap-2 cursor-pointer shadow-lg"
        >
          <i className="fa-solid fa-phone-slash text-sm" />
          <span>End</span>
        </button>
      </div>
    </div>
  );
}
