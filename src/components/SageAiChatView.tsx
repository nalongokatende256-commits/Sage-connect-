import React, { useCallback, useEffect, useRef, useState } from 'react';
import { playUiChime } from '../storage';
import { saveFileToSageConnect, sanitizeFileName } from '../services/deviceFolderStorage';
import ConfirmDeleteModal from './ConfirmDeleteModal';

export type SageImageAspectRatio = '1:1' | '16:9' | '9:16' | '4:3';

export interface SageChatMessage {
  role: 'user' | 'model';
  text: string;
  imageUrl?: string;
  imageSvg?: string;
  imageTitle?: string;
  imagePrompt?: string;
  imageWidth?: number;
  imageHeight?: number;
  imageAspectRatio?: SageImageAspectRatio;
  isGeneratingImage?: boolean;
}

interface SageAiChatViewProps {
  companyName: string;
  memberName: string;
  messages: SageChatMessage[];
  inputValue: string;
  loading: boolean;
  error: string | null;
  speakingMsgIdx: number | null;
  soundEnabled: boolean;
  imageMode: boolean;
  imageAspectRatio: SageImageAspectRatio;
  onChangeImageMode: (active: boolean) => void;
  onChangeImageAspectRatio: (ratio: SageImageAspectRatio) => void;
  onChangeInput: (val: string) => void;
  onSend: (promptText?: string) => void;
  onGenerateImage: (promptText: string, ratio: SageImageAspectRatio) => void;
  onClearChat: () => void;
  onDeleteMessage: (idx: number) => void;
  onListenMessage: (idx: number, text: string) => void;
  onSaveToDoc: (text: string) => void;
  onOpenVoiceCall: () => void;
  onBack: () => void;
  getToken: () => Promise<string | null>;
}

const ASPECT_OPTIONS: { value: SageImageAspectRatio; label: string }[] = [
  { value: '1:1', label: '1:1' },
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '4:3', label: '4:3' },
];

function pickAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c)) return c;
    } catch {
      // continue
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

function svgToPngBlob(svg: string, width: number, height: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width || 1024;
      canvas.height = height || 1024;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable.'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Failed to encode PNG image.'));
        },
        'image/png',
        0.95
      );
    };
    img.onerror = () => reject(new Error('Unable to render vector image to PNG.'));
    img.src = dataUrl;
  });
}

export default function SageAiChatView({
  companyName,
  memberName,
  messages,
  inputValue,
  loading,
  error,
  speakingMsgIdx,
  soundEnabled,
  imageMode,
  imageAspectRatio,
  onChangeImageMode,
  onChangeImageAspectRatio,
  onChangeInput,
  onSend,
  onGenerateImage,
  onClearChat,
  onDeleteMessage,
  onListenMessage,
  onSaveToDoc,
  onOpenVoiceCall,
  onBack,
  getToken,
}: SageAiChatViewProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [plusSheetOpen, setPlusSheetOpen] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micToast, setMicToast] = useState<string | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [savingImgIdx, setSavingImgIdx] = useState<number | null>(null);
  const [previewImg, setPreviewImg] = useState<{
    url: string;
    svg?: string;
    title: string;
    width: number;
    height: number;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const showToast = useCallback((msg: string) => {
    setMicToast(msg);
    window.setTimeout(() => setMicToast((prev) => (prev === msg ? null : prev)), 3000);
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, loading]);

  const stopMicStream = useCallback(() => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.onstop = null;
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      stopMicStream();
    };
  }, [stopMicStream]);

  const handleToggleDictation = async () => {
    if (transcribing) return;

    if (dictating && recorderRef.current) {
      setDictating(false);
      try {
        if (recorderRef.current.state === 'recording') {
          recorderRef.current.stop();
        }
      } catch {
        stopMicStream();
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Microphone dictation is not supported in this browser.');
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
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      micStreamRef.current = stream;
      chunksRef.current = [];
      const mimeType = pickAudioMime();
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      rec.onstop = async () => {
        const finalMime = rec.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        chunksRef.current = [];
        stopMicStream();
        recorderRef.current = null;

        if (blob.size < 400) {
          showToast('Hold or speak longer, then tap the mic to transcribe.');
          return;
        }

        setTranscribing(true);
        try {
          const token = await getToken();
          if (!token) throw new Error('Sign in required to transcribe audio.');
          const audioBase64 = await blobToBase64(blob);
          const resp = await fetch('/api/sage/transcribe', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ audioBase64, mimeType: finalMime }),
          });
          const data = (await resp.json().catch(() => ({}))) as { transcript?: string; error?: string };
          if (!resp.ok) throw new Error(data.error || 'Could not transcribe speech.');
          const text = (data.transcript || '').trim();
          if (text) {
            onChangeInput(inputValue ? `${inputValue.trim()} ${text}` : text);
            playUiChime(soundEnabled, 780);
            inputRef.current?.focus();
          } else {
            showToast('No speech detected — try speaking closer to the mic.');
          }
        } catch (err: unknown) {
          showToast(err instanceof Error ? err.message : 'Transcription failed.');
        } finally {
          setTranscribing(false);
        }
      };

      rec.start(250);
      recorderRef.current = rec;
      setDictating(true);
      playUiChime(soundEnabled, 660);
    } catch (err: unknown) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        showToast('Mic permission blocked — allow microphone in browser settings.');
      } else if (name === 'NotReadableError') {
        showToast('Microphone is busy in another app. Close it and tap again.');
      } else {
        showToast('Could not start microphone. Try Chrome or check app permissions.');
      }
      stopMicStream();
      setDictating(false);
    }
  };

  const handleQuickAction = (kind: 'learn' | 'image' | 'write') => {
    if (kind === 'learn') {
      onChangeImageMode(false);
      onChangeInput('Teach me something practical about ');
      inputRef.current?.focus();
    } else if (kind === 'image') {
      onChangeImageMode(true);
      window.setTimeout(() => inputRef.current?.focus(), 40);
    } else {
      onChangeImageMode(false);
      onChangeInput('Write and polish ');
      inputRef.current?.focus();
    }
  };

  const handleCopy = async (idx: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      window.setTimeout(() => setCopiedIdx((prev) => (prev === idx ? null : prev)), 1600);
    } catch {
      showToast('Could not copy text.');
    }
  };

  const handleSaveGeneratedImage = async (
    idx: number,
    entry: SageChatMessage,
    format: 'png' | 'svg'
  ) => {
    const svg = entry.imageSvg;
    if (!svg) return;
    setSavingImgIdx(idx);
    try {
      const base = sanitizeFileName(entry.imageTitle || 'sage_ai_image').replace(/\s+/g, '_');
      if (format === 'svg') {
        const result = await saveFileToSageConnect({
          subfolder: 'Media',
          filename: `${base}_${Date.now()}.svg`,
          content: svg,
          mimeType: 'image/svg+xml',
          fallbackDownload: true,
        });
        showToast(result.message);
      } else {
        const blob = await svgToPngBlob(svg, entry.imageWidth || 1024, entry.imageHeight || 1024);
        const result = await saveFileToSageConnect({
          subfolder: 'Media',
          filename: `${base}_${Date.now()}.png`,
          content: blob,
          mimeType: 'image/png',
          fallbackDownload: true,
        });
        showToast(result.message);
      }
      playUiChime(soundEnabled, 820);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not save image.');
    } finally {
      setSavingImgIdx(null);
    }
  };

  const handleFormSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = inputValue.trim();
    if (loading || !trimmed) return;
    if (imageMode) {
      onGenerateImage(trimmed, imageAspectRatio);
    } else {
      onSend();
    }
  };

  const hasText = inputValue.trim().length > 0;
  const firstName = (memberName || 'there').split(/\s+/)[0];

  return (
    <div className="relative flex flex-col h-full w-full bg-[#000000] text-white overflow-hidden select-none">
      {/* Subtle Toast */}
      {micToast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[95] max-w-[90%] text-center bg-zinc-900 border border-white/15 text-white text-xs font-semibold px-4 py-2 rounded-full shadow-2xl pointer-events-none">
          {micToast}
        </div>
      )}

      {/* TOP BAR matching attached dark screenshot */}
      <header className="relative z-30 flex items-center justify-between gap-2 px-4 pt-3 pb-2 bg-black shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open Sage AI menu"
            className="w-10 h-10 rounded-full bg-[#1b1b1e] hover:bg-[#27272b] border border-white/10 flex flex-col items-start justify-center gap-[4px] pl-3 cursor-pointer active:scale-95 transition-transform shrink-0"
          >
            <span className="w-4 h-[2px] rounded-full bg-white" />
            <span className="w-2.5 h-[2px] rounded-full bg-white/90" />
          </button>

          <button
            type="button"
            onClick={onOpenVoiceCall}
            aria-label="Start Sage AI voice call"
            className="h-10 px-4 rounded-full bg-[#24323f] hover:bg-[#2d3e4f] border border-sky-300/15 flex items-center gap-2 cursor-pointer active:scale-95 transition-transform min-w-0"
          >
            <i className="fa-solid fa-sparkles text-[12px] text-sky-400 shrink-0" />
            <span className="text-[13.5px] font-bold text-sky-200 truncate">Sage AI</span>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (messages.length > 0) {
                setConfirmDelete({
                  title: 'Are you sure you want to delete this chat?',
                  message: 'All messages and generated images in this Sage AI conversation will be cleared.',
                  onConfirm: () => {
                    onClearChat();
                    setConfirmDelete(null);
                    showToast('Started a fresh chat');
                  },
                });
              } else {
                onBack();
              }
            }}
            aria-label={messages.length > 0 ? 'New chat' : 'Back to Home'}
            title={messages.length > 0 ? 'New chat' : 'Back to Home'}
            className="w-10 h-10 rounded-full bg-[#1b1b1e] hover:bg-[#27272b] border border-white/10 flex items-center justify-center text-white cursor-pointer active:scale-95 transition-transform"
          >
            {messages.length > 0 ? (
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="4 3">
                <circle cx="12" cy="12" r="8.5" />
              </svg>
            ) : (
              <i className="fa-solid fa-xmark text-[15px] text-zinc-200" />
            )}
          </button>
        </div>
      </header>

      {/* MAIN CHAT AREA */}
      <main className="flex-1 min-h-0 overflow-y-auto px-4 pt-2 pb-2 flex flex-col">
        {messages.length === 0 ? (
          <div className="flex-1 flex flex-col justify-end pb-4">
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => handleQuickAction('learn')}
                className="w-full flex items-center gap-4 px-2 py-3 rounded-2xl hover:bg-white/[0.06] active:bg-white/[0.09] transition-colors text-left cursor-pointer"
              >
                <span className="w-7 flex items-center justify-center text-zinc-200 shrink-0">
                  <i className="fa-solid fa-graduation-cap text-[19px]" />
                </span>
                <span className="text-[16px] font-medium text-zinc-100">Learn something</span>
              </button>

              <button
                type="button"
                onClick={() => handleQuickAction('image')}
                className="w-full flex items-center gap-4 px-2 py-3 rounded-2xl hover:bg-white/[0.06] active:bg-white/[0.09] transition-colors text-left cursor-pointer"
              >
                <span className="w-7 flex items-center justify-center text-emerald-300 shrink-0">
                  <i className="fa-regular fa-image text-[19px]" />
                </span>
                <span className="text-[16px] font-medium text-zinc-100">Create an image</span>
              </button>

              <button
                type="button"
                onClick={() => handleQuickAction('write')}
                className="w-full flex items-center gap-4 px-2 py-3 rounded-2xl hover:bg-white/[0.06] active:bg-white/[0.09] transition-colors text-left cursor-pointer"
              >
                <span className="w-7 flex items-center justify-center text-zinc-200 shrink-0">
                  <i className="fa-solid fa-pen text-[17px]" />
                </span>
                <span className="text-[16px] font-medium text-zinc-100">Write or edit</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            {messages.map((entry, idx) => (
              <div
                key={idx}
                className={`flex flex-col ${entry.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                {entry.role === 'user' ? (
                  <div className="max-w-[86%] flex flex-col items-end gap-1">
                    <div className="w-full rounded-3xl bg-[#222226] text-white px-4 py-2.5 text-[14.5px] leading-relaxed whitespace-pre-wrap break-words select-text">
                      {entry.text}
                    </div>
                    <div className="flex items-center gap-3 pr-2 text-zinc-400">
                      <button
                        type="button"
                        onClick={() => void handleCopy(idx, entry.text)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold hover:text-white cursor-pointer"
                      >
                        <i className={`fa-regular ${copiedIdx === idx ? 'fa-circle-check text-emerald-400' : 'fa-copy'}`} />
                        <span>{copiedIdx === idx ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeInput(entry.text);
                          inputRef.current?.focus();
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold hover:text-white cursor-pointer"
                      >
                        <i className="fa-solid fa-pen text-[9.5px]" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            title: 'Delete your message?',
                            message: 'This message you wrote will be removed from this Sage AI chat.',
                            onConfirm: () => {
                              onDeleteMessage(idx);
                              setConfirmDelete(null);
                            },
                          })
                        }
                        aria-label="Delete your message"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold hover:text-rose-400 cursor-pointer"
                      >
                        <i className="fa-regular fa-trash-can" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="w-full space-y-2.5">
                    <div className="flex items-start gap-2.5">
                      <span className="w-7 h-7 rounded-full bg-gradient-to-br from-sky-500 to-teal-400 flex items-center justify-center text-white text-[11px] shrink-0 mt-0.5">
                        <i className="fa-solid fa-sparkles" />
                      </span>
                      <div className="flex-1 min-w-0 space-y-2.5">
                        {entry.isGeneratingImage ? (
                          <div className="max-w-[340px] rounded-2xl border border-emerald-400/20 bg-zinc-900/90 overflow-hidden p-4 space-y-3">
                            <div className="h-44 rounded-xl bg-gradient-to-br from-zinc-800 via-emerald-950/40 to-zinc-800 animate-pulse flex flex-col items-center justify-center gap-2 text-emerald-300">
                              <i className="fa-solid fa-wand-magic-sparkles text-2xl animate-bounce" />
                              <span className="text-xs font-semibold text-zinc-200">Creating vector artwork…</span>
                            </div>
                            <p className="text-[11px] text-zinc-400 truncate">
                              {entry.imagePrompt || 'Crafting illustration…'}
                            </p>
                          </div>
                        ) : entry.imageUrl ? (
                          <div className="max-w-[360px] rounded-2xl border border-white/15 bg-[#121215] overflow-hidden shadow-xl">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewImg({
                                  url: entry.imageUrl!,
                                  svg: entry.imageSvg,
                                  title: entry.imageTitle || 'Sage AI Image',
                                  width: entry.imageWidth || 1024,
                                  height: entry.imageHeight || 1024,
                                })
                              }
                              className="block w-full bg-zinc-950 cursor-zoom-in focus:outline-none"
                              aria-label="Preview generated image full screen"
                            >
                              <img
                                src={entry.imageUrl}
                                alt={entry.imageTitle || entry.imagePrompt || 'Generated vector illustration'}
                                className="w-full h-auto max-h-[340px] object-contain mx-auto"
                              />
                            </button>
                            <div className="px-3 py-2 border-t border-white/10 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white truncate">
                                  {entry.imageTitle || 'Generated artwork'}
                                </div>
                                <div className="text-[10.5px] text-zinc-400 truncate">
                                  Vector · {entry.imageAspectRatio || '1:1'}
                                </div>
                              </div>
                              <i className="fa-solid fa-expand text-[11px] text-zinc-400 shrink-0" />
                            </div>
                          </div>
                        ) : null}

                        {entry.text ? (
                          <div className="text-[15px] text-zinc-100 leading-relaxed whitespace-pre-wrap break-words select-text">
                            {entry.text}
                          </div>
                        ) : !entry.isGeneratingImage && !entry.imageUrl && loading ? (
                          <div className="text-[15px] text-zinc-400">Thinking…</div>
                        ) : null}
                      </div>
                    </div>

                    {/* Image Action Row */}
                    {entry.imageUrl && !entry.isGeneratingImage && (
                      <div className="flex flex-wrap items-center gap-2 pl-9">
                        <button
                          type="button"
                          disabled={savingImgIdx === idx}
                          onClick={() => void handleSaveGeneratedImage(idx, entry, 'png')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-[11.5px] font-bold text-emerald-200 cursor-pointer disabled:opacity-50"
                        >
                          <i className={`fa-solid ${savingImgIdx === idx ? 'fa-spinner fa-spin' : 'fa-download'}`} />
                          <span>Save PNG</span>
                        </button>

                        <button
                          type="button"
                          disabled={savingImgIdx === idx}
                          onClick={() => void handleSaveGeneratedImage(idx, entry, 'svg')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/10 text-[11.5px] font-semibold text-zinc-100 cursor-pointer disabled:opacity-50"
                        >
                          <i className="fa-solid fa-folder-arrow-down" />
                          <span>Save SVG</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onChangeImageMode(true);
                            onChangeInput(entry.imagePrompt || entry.imageTitle || '');
                            inputRef.current?.focus();
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-[11.5px] font-semibold text-zinc-300 cursor-pointer"
                        >
                          <i className="fa-solid fa-rotate-right" />
                          <span>Remix</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDelete({
                              title: 'Are you sure you want to delete this image?',
                              message: `“${entry.imageTitle || 'Generated artwork'}” will be removed from this chat.`,
                              onConfirm: () => {
                                onDeleteMessage(idx);
                                setConfirmDelete(null);
                              },
                            })
                          }
                          aria-label="Delete generated image"
                          className="inline-flex items-center gap-1 px-2 py-1.5 text-[11.5px] font-semibold text-zinc-400 hover:text-rose-400 cursor-pointer"
                        >
                          <i className="fa-regular fa-trash-can" />
                        </button>
                      </div>
                    )}

                    {/* Text Action Row */}
                    {entry.text && !entry.imageUrl && (
                      <div className="flex flex-wrap items-center gap-3 pl-9 text-zinc-400">
                        <button
                          type="button"
                          onClick={() => onListenMessage(idx, entry.text)}
                          className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold hover:text-white cursor-pointer"
                        >
                          <i className={`fa-solid ${speakingMsgIdx === idx ? 'fa-stop text-pink-400' : 'fa-volume-high'}`} />
                          <span>{speakingMsgIdx === idx ? 'Stop' : 'Listen'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleCopy(idx, entry.text)}
                          className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold hover:text-white cursor-pointer"
                        >
                          <i className={`fa-regular ${copiedIdx === idx ? 'fa-circle-check text-emerald-400' : 'fa-copy'}`} />
                          <span>{copiedIdx === idx ? 'Copied' : 'Copy'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onSaveToDoc(entry.text)}
                          className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold hover:text-white cursor-pointer"
                        >
                          <i className="fa-regular fa-file-lines" />
                          <span>Save doc</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDelete({
                              title: 'Are you sure you want to delete this message?',
                              message: 'This Sage AI reply will be permanently removed from the chat.',
                              onConfirm: () => {
                                onDeleteMessage(idx);
                                setConfirmDelete(null);
                              },
                            })
                          }
                          aria-label="Delete message"
                          className="inline-flex items-center gap-1 text-[11.5px] font-semibold hover:text-rose-400 cursor-pointer"
                        >
                          <i className="fa-regular fa-trash-can" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>
        )}

        {error && (
          <div className="mt-2 px-3.5 py-2.5 rounded-2xl bg-rose-950/70 border border-rose-500/40 text-rose-200 text-xs font-medium">
            <i className="fa-solid fa-circle-exclamation mr-1.5" />
            {error}
          </div>
        )}
      </main>

      {/* BOTTOM COMPOSER PILL */}
      <form
        onSubmit={handleFormSubmit}
        className="relative z-30 px-3 pt-1.5 pb-3 bg-black shrink-0 space-y-2"
      >
        {imageMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-[#141f1b] border border-emerald-400/25">
            <div className="flex items-center gap-2 min-w-0">
              <i className="fa-solid fa-wand-magic-sparkles text-emerald-400 text-xs shrink-0" />
              <div className="min-w-0">
                <div className="text-[11.5px] font-bold text-emerald-200 leading-tight">
                  Create Image (Free Vector Mode)
                </div>
                <div className="text-[10px] text-zinc-400 leading-tight truncate">
                  Photorealistic AI needs a paid API key
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {ASPECT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeImageAspectRatio(opt.value)}
                  className={`px-2 py-1 rounded-full text-[10.5px] font-bold cursor-pointer transition-colors ${
                    imageAspectRatio === opt.value
                      ? 'bg-emerald-500 text-black'
                      : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onChangeImageMode(false)}
                aria-label="Exit image mode"
                className="w-6 h-6 ml-0.5 rounded-full bg-white/10 hover:bg-white/20 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-[10px]" />
              </button>
            </div>
          </div>
        )}

        <div
          className={`flex items-center gap-1.5 rounded-full bg-[#1f1f22] border pl-1.5 pr-1.5 py-1.5 shadow-[0_8px_32px_rgba(0,0,0,0.6)] ${
            imageMode ? 'border-emerald-400/40' : 'border-white/10'
          }`}
        >
          <button
            type="button"
            onClick={() => setPlusSheetOpen(true)}
            aria-label="More actions"
            className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white shrink-0 cursor-pointer active:scale-95 transition-transform"
          >
            <i className="fa-solid fa-plus text-[19px]" />
          </button>

          <input
            ref={inputRef}
            type="text"
            value={inputValue}
            onChange={(e) => onChangeInput(e.target.value)}
            placeholder={
              dictating
                ? 'Listening… tap mic to finish'
                : transcribing
                ? 'Transcribing speech…'
                : imageMode
                ? 'Describe the image to create…'
                : 'Ask Sage AI'
            }
            aria-label={imageMode ? 'Describe the image to create' : 'Ask Sage AI'}
            className="flex-1 min-w-0 bg-transparent text-[15.5px] text-white placeholder:text-zinc-400 outline-none caret-[#ec4899] px-1 select-text"
          />

          <button
            type="button"
            onClick={() => void handleToggleDictation()}
            aria-label={dictating ? 'Stop recording and transcribe' : 'Speak message'}
            title={dictating ? 'Tap to finish speaking' : 'Voice dictation'}
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-all ${
              dictating
                ? 'bg-rose-500/25 text-rose-400 ring-2 ring-rose-500/60 animate-pulse'
                : transcribing
                ? 'text-sky-400'
                : 'text-zinc-200 hover:bg-white/10'
            }`}
          >
            <i
              className={`fa-solid ${
                transcribing ? 'fa-spinner fa-spin' : dictating ? 'fa-stop' : 'fa-microphone'
              } text-[16px]`}
            />
          </button>

          {hasText ? (
            <button
              type="submit"
              disabled={loading}
              aria-label={imageMode ? 'Create image' : 'Send message'}
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform disabled:opacity-50 ${
                imageMode
                  ? 'bg-emerald-400 hover:bg-emerald-300 text-black'
                  : 'bg-white hover:bg-zinc-200 text-black'
              }`}
            >
              <i
                className={`fa-solid ${
                  loading ? 'fa-spinner fa-spin' : imageMode ? 'fa-wand-magic-sparkles' : 'fa-arrow-up'
                } text-[16px]`}
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenVoiceCall}
              aria-label="Start live voice call with Sage AI"
              title="Voice call with Sage AI"
              className="w-10 h-10 rounded-full bg-gradient-to-br from-[#ff3f97] to-[#e91e8c] hover:brightness-110 text-white flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform shadow-[0_4px_16px_rgba(236,72,153,0.45)]"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3.5" y="10" width="2.2" height="4" rx="1.1" fill="currentColor" />
                <rect x="7.5" y="7" width="2.2" height="10" rx="1.1" fill="currentColor" />
                <rect x="11.5" y="4.5" width="2.2" height="15" rx="1.1" fill="currentColor" />
                <rect x="15.5" y="7.5" width="2.2" height="9" rx="1.1" fill="currentColor" />
                <rect x="19.5" y="10" width="2.2" height="4" rx="1.1" fill="currentColor" />
              </svg>
            </button>
          )}
        </div>
      </form>

      {/* FULLSCREEN IMAGE PREVIEW LIGHTBOX */}
      {previewImg && (
        <div
          className="fixed inset-0 z-[100] bg-black/95 flex flex-col justify-between p-4"
          onClick={() => setPreviewImg(null)}
        >
          <div className="flex items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
            <div className="min-w-0">
              <div className="text-sm font-bold text-white truncate">{previewImg.title}</div>
              <div className="text-[11px] text-zinc-400">
                {previewImg.width} × {previewImg.height} · Vector illustration
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPreviewImg(null)}
              aria-label="Close preview"
              className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>

          <div
            className="flex-1 min-h-0 flex items-center justify-center py-4"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={previewImg.url}
              alt={previewImg.title}
              className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
            />
          </div>

          <div className="flex items-center justify-center gap-3" onClick={(e) => e.stopPropagation()}>
            {previewImg.svg && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void handleSaveGeneratedImage(-1, {
                      role: 'model',
                      text: '',
                      imageSvg: previewImg.svg,
                      imageTitle: previewImg.title,
                      imageWidth: previewImg.width,
                      imageHeight: previewImg.height,
                    }, 'png')
                  }
                  className="px-4 py-2.5 rounded-full bg-emerald-500 text-black text-xs font-extrabold cursor-pointer"
                >
                  <i className="fa-solid fa-download mr-1.5" />
                  Save PNG to Sage Connect
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleSaveGeneratedImage(-1, {
                      role: 'model',
                      text: '',
                      imageSvg: previewImg.svg,
                      imageTitle: previewImg.title,
                      imageWidth: previewImg.width,
                      imageHeight: previewImg.height,
                    }, 'svg')
                  }
                  className="px-4 py-2.5 rounded-full bg-white/15 text-white text-xs font-bold cursor-pointer"
                >
                  Save SVG
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* LEFT MENU DRAWER (= button) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-[80] flex bg-black/70 backdrop-blur-[2px]">
          <div className="w-[290px] max-w-[82vw] h-full bg-[#111114] border-r border-white/10 p-4 flex flex-col justify-between shadow-2xl">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-8 h-8 rounded-full bg-gradient-to-br from-sky-500 to-teal-400 flex items-center justify-center text-xs shrink-0">
                    <i className="fa-solid fa-sparkles" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold text-white truncate">Sage AI</div>
                    <div className="text-[11px] text-zinc-400 truncate">{companyName}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close menu"
                  className="w-8 h-8 rounded-full bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
                >
                  <i className="fa-solid fa-xmark text-xs" />
                </button>
              </div>

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onBack();
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white text-sm font-bold cursor-pointer text-left"
                >
                  <i className="fa-solid fa-arrow-left w-4 text-center text-zinc-300" />
                  <span>Back to Home</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onClearChat();
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/[0.08] text-zinc-100 text-sm font-semibold cursor-pointer text-left"
                >
                  <i className="fa-solid fa-plus w-4 text-center text-sky-400" />
                  <span>New chat</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    handleQuickAction('image');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/[0.08] text-zinc-100 text-sm font-semibold cursor-pointer text-left"
                >
                  <i className="fa-regular fa-image w-4 text-center text-emerald-400" />
                  <span>Create an image</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenVoiceCall();
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/[0.08] text-zinc-100 text-sm font-semibold cursor-pointer text-left"
                >
                  <i className="fa-solid fa-phone-volume w-4 text-center text-pink-400" />
                  <span>Call Sage AI</span>
                </button>
              </div>

              {messages.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 px-1">
                    Current Session ({messages.length})
                  </div>
                  <div className="max-h-[42dvh] overflow-y-auto space-y-1">
                    {messages
                      .map((m, origIdx) => ({ m, origIdx }))
                      .filter(({ m }) => m.role === 'user')
                      .slice(-12)
                      .reverse()
                      .map(({ m, origIdx }) => (
                        <div
                          key={origIdx}
                          className="flex items-center gap-1.5 rounded-xl hover:bg-white/[0.06] pr-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => setDrawerOpen(false)}
                            className="flex-1 min-w-0 text-left px-3 py-2 text-xs text-zinc-300 truncate cursor-pointer"
                          >
                            {m.text}
                          </button>
                          <button
                            type="button"
                            aria-label="Delete written message"
                            onClick={() => {
                              setConfirmDelete({
                                title: 'Delete your message?',
                                message: 'This message will be permanently removed from this chat.',
                                onConfirm: () => {
                                  onDeleteMessage(origIdx);
                                  setConfirmDelete(null);
                                },
                              });
                            }}
                            className="w-7 h-7 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <i className="fa-regular fa-trash-can text-[11px]" />
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-400 truncate">Signed in: {firstName}</span>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setConfirmDelete({
                      title: 'Are you sure you want to delete this chat?',
                      message: 'All messages and images in this chat will be cleared.',
                      onConfirm: () => {
                        onClearChat();
                        setConfirmDelete(null);
                      },
                    });
                  }}
                  className="text-xs font-bold text-rose-400 hover:text-rose-300 cursor-pointer shrink-0"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <div className="flex-1" onClick={() => setDrawerOpen(false)} />
        </div>
      )}

      {/* + ACTION SHEET */}
      {plusSheetOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-[2px] flex items-end justify-center p-3"
          onClick={() => setPlusSheetOpen(false)}
        >
          <div
            className="w-full max-w-[430px] bg-[#18181b] border border-white/10 rounded-3xl p-4 space-y-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-2" />
            <button
              type="button"
              onClick={() => {
                setPlusSheetOpen(false);
                handleQuickAction('learn');
              }}
              className="w-full flex items-center gap-3.5 px-3.5 py-3 rounded-2xl hover:bg-white/10 text-left text-sm font-semibold text-white cursor-pointer"
            >
              <i className="fa-solid fa-graduation-cap w-5 text-center text-sky-400" />
              <span>Learn something</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPlusSheetOpen(false);
                handleQuickAction('image');
              }}
              className="w-full flex items-center gap-3.5 px-3.5 py-3 rounded-2xl hover:bg-white/10 text-left text-sm font-semibold text-white cursor-pointer"
            >
              <i className="fa-regular fa-image w-5 text-center text-emerald-400" />
              <div className="min-w-0">
                <div>Create an image</div>
                <div className="text-[11px] font-normal text-zinc-400">Custom AI vector art (free)</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setPlusSheetOpen(false);
                handleQuickAction('write');
              }}
              className="w-full flex items-center gap-3.5 px-3.5 py-3 rounded-2xl hover:bg-white/10 text-left text-sm font-semibold text-white cursor-pointer"
            >
              <i className="fa-solid fa-pen w-5 text-center text-amber-400" />
              <span>Write or edit</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPlusSheetOpen(false);
                onOpenVoiceCall();
              }}
              className="w-full flex items-center gap-3.5 px-3.5 py-3 rounded-2xl hover:bg-white/10 text-left text-sm font-semibold text-white cursor-pointer"
            >
              <i className="fa-solid fa-phone-volume w-5 text-center text-pink-400" />
              <span>Live voice call with Sage AI</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPlusSheetOpen(false);
                onBack();
              }}
              className="w-full flex items-center gap-3.5 px-3.5 py-3 rounded-2xl hover:bg-white/10 text-left text-sm font-semibold text-zinc-300 cursor-pointer"
            >
              <i className="fa-solid fa-arrow-left w-5 text-center" />
              <span>Back to Home</span>
            </button>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(confirmDelete)}
        title={confirmDelete?.title}
        message={confirmDelete?.message || ''}
        theme="dark"
        yesLabel="Yes"
        noLabel="No"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete?.onConfirm()}
      />
    </div>
  );
}
