import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CallMode,
  DirectMessage,
  GroupItem,
  GroupPost,
  MemberPreferences,
  MemberProfile,
  MessageAttachment,
} from '../types';
import {
  dataUrlToBlob,
  SAGE_FOLDER_NAME,
  sanitizeFileName,
  saveFileToSageConnect,
} from '../services/deviceFolderStorage';
import ConfirmDeleteModal from './ConfirmDeleteModal';

interface DarkChatThreadViewProps {
  channelType: 'dm' | 'group';
  selectedPeer: MemberProfile | null;
  selectedGroup: GroupItem | null;
  groupMemberCount: number;
  currentMember: MemberProfile;
  peerTyping: boolean;
  isMuted: boolean;
  isPeerBlocked: boolean;
  savedPeerPhone?: string;
  dmMessages: DirectMessage[];
  groupPosts: GroupPost[];
  prefs: MemberPreferences;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  composerText: string;
  onChangeComposerText: (txt: string) => void;
  replyTarget: { id: string; preview: string; threadParentId?: string } | null;
  onClearReply: () => void;
  onSetReply: (target: { id: string; preview: string; threadParentId?: string }) => void;
  pendingAttachment: MessageAttachment | null;
  onClearAttachment: () => void;
  editingMsg: { id: string; text: string } | null;
  onStartEdit: (msg: { id: string; text: string }) => void;
  onCancelEdit: () => void;
  sending: boolean;
  recordingAudio: boolean;
  micPermission: 'granted' | 'denied' | 'prompt' | 'unknown';
  micRequesting: boolean;
  dmError: string | null;
  statusFeedback: string | null;
  onClearFeedback: () => void;
  onBack: () => void;
  onStartCall?: (peer: MemberProfile, mode: CallMode) => void;
  onSend: () => void;
  onToggleVoiceRecording: () => void;
  onRequestMic: () => void;
  onPickFile: (e: React.ChangeEvent<HTMLInputElement>, kind: 'image' | 'video' | 'document' | 'audio') => void;
  onToggleReaction: (msgId: string, emoji: string, reactions?: Record<string, string[]>) => void;
  onDeleteMessage: (msgId: string, isMine: boolean) => void;
  onTogglePin: (msgId: string, pinned: boolean) => void;
  onSaveBookmark: (sender: string, text: string, id: string) => void;
  onReportMessage: (msgId: string, excerpt: string, reportedUid: string) => void;
  onForwardMessage: (msg: { text: string; sender: string }) => void;
  onToggleMute: () => void;
  onToggleBlock: () => void;
  onClearChat: () => void;
  onOpenSaveContact?: () => void;
  onOpenAddMembers?: () => void;
  onOpenSavedDrawer: () => void;
  onQuickSticker: (sticker: string) => void;
  extraTopBanner?: React.ReactNode;
}

const DARK_EMOJIS = [
  '😂', '😘', '😀', '❤️', '😭', '🧐', '🥹', '💰', '🫠', '🍩',
  '👍', '🙏', '🔥', '🎉', '👏', '✅', '🚀', '💯', '🤝', '🌟',
  '😎', '🥳', '😍', '🤩', '🙌', '💪', '⚡', '💎', '📌', '✨',
];

const QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '🙏', '👍'];

// Detect messages made of only 1-3 emojis so they render large & standalone like the screenshot
function isEmojiOnlyMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 16) return false;
  // Strip emoji variation selectors & zero-width joiners and check no letters/numbers remain
  const stripped = trimmed.replace(
    /[\p{Emoji_Presentation}\p{Extended_Pictographic}\u200d\ufe0f\s]/gu,
    ''
  );
  return stripped.length === 0;
}

function formatTimeShort(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function DarkChatThreadView({
  channelType,
  selectedPeer,
  selectedGroup,
  groupMemberCount,
  currentMember,
  peerTyping,
  isMuted,
  isPeerBlocked,
  savedPeerPhone,
  dmMessages,
  groupPosts,
  searchQuery,
  onChangeSearch,
  composerText,
  onChangeComposerText,
  replyTarget,
  onClearReply,
  onSetReply,
  pendingAttachment,
  onClearAttachment,
  editingMsg,
  onStartEdit,
  onCancelEdit,
  sending,
  recordingAudio,
  micPermission,
  micRequesting,
  dmError,
  statusFeedback,
  onClearFeedback,
  onBack,
  onStartCall,
  onSend,
  onToggleVoiceRecording,
  onRequestMic,
  onPickFile,
  onToggleReaction,
  onDeleteMessage,
  onTogglePin,
  onSaveBookmark,
  onReportMessage,
  onForwardMessage,
  onToggleMute,
  onToggleBlock,
  onClearChat,
  onOpenSaveContact,
  onOpenAddMembers,
  onOpenSavedDrawer,
  onQuickSticker,
  extraTopBanner,
}: DarkChatThreadViewProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showAttachTray, setShowAttachTray] = useState(false);
  const [localToast, setLocalToast] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);
  const [actionTarget, setActionTarget] = useState<{
    id: string;
    sender: string;
    senderId: string;
    text: string;
    mine: boolean;
    pinned: boolean;
    reactions?: Record<string, string[]>;
    attachment?: MessageAttachment;
  } | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [dmMessages.length, groupPosts.length]);

  const notifyLocal = (msg: string) => {
    setLocalToast(msg);
    window.setTimeout(() => setLocalToast((p) => (p === msg ? null : p)), 2800);
  };

  const title = channelType === 'dm'
    ? selectedPeer?.fullName || 'Chat'
    : selectedGroup?.name || 'Group Chat';

  const subtitle = useMemo(() => {
    if (channelType === 'dm') {
      if (peerTyping) return 'typing...';
      if (savedPeerPhone) return savedPeerPhone;
      return selectedPeer?.presence === 'online'
        ? 'online'
        : selectedPeer?.presence || '';
    }
    return `${groupMemberCount} members${selectedGroup?.topic ? ` · ${selectedGroup.topic}` : ''}`;
  }, [channelType, peerTyping, savedPeerPhone, selectedPeer?.presence, groupMemberCount, selectedGroup?.topic]);

  const handleExportChatToFolder = async () => {
    setMenuOpen(false);
    const lines =
      channelType === 'dm'
        ? dmMessages.map(
            (m) =>
              `[${formatTimeShort(m.createdAt)}] ${m.fromMemberId === currentMember.id ? 'You' : title}: ${m.text || m.sticker || m.attachment?.name || ''}`
          )
        : groupPosts.map(
            (p) =>
              `[${formatTimeShort(p.time)}] ${p.author}: ${p.text || p.sticker || p.attachment?.name || ''}`
          );
    const content = `Sage Connect Chat Export: ${title}\nExported: ${new Date().toLocaleString()}\n\n${lines.join('\n')}`;
    const res = await saveFileToSageConnect({
      subfolder: 'Chats',
      filename: `${sanitizeFileName(title)}_Chat_${new Date().toISOString().slice(0, 10)}.txt`,
      content,
      mimeType: 'text/plain',
      fallbackDownload: true,
    });
    notifyLocal(res.message);
  };

  const handleSaveAttachmentToFolder = async (att: MessageAttachment) => {
    try {
      const blob = att.url.startsWith('data:')
        ? await dataUrlToBlob(att.url)
        : await fetch(att.url).then((r) => r.blob());
      const res = await saveFileToSageConnect({
        subfolder: 'Media',
        filename: sanitizeFileName(att.name || `sage_media_${Date.now()}`),
        content: blob,
        mimeType: att.mimeType,
        fallbackDownload: true,
      });
      notifyLocal(res.message);
    } catch {
      notifyLocal('Could not save attachment to device folder.');
    }
  };

  const canSendText = Boolean(composerText.trim() || pendingAttachment || editingMsg);

  return (
    <div className="relative flex flex-col flex-1 min-h-0 h-full w-full bg-[#0b141a] text-white overflow-hidden">
      {/* Dark Header matching reference screenshot */}
      <div className="relative z-20 flex items-center justify-between gap-2 px-2 py-2.5 bg-[#0b141a] border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Chats"
            className="w-9 h-9 rounded-full hover:bg-white/10 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-arrow-left text-base" />
          </button>

          <div
            className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0 overflow-hidden"
            style={{
              backgroundColor:
                channelType === 'dm' ? selectedPeer?.color || '#00a884' : '#00a884',
            }}
          >
            {channelType === 'dm' && selectedPeer?.photoUrl ? (
              <img
                src={selectedPeer.photoUrl}
                alt={selectedPeer.fullName}
                className="w-full h-full object-cover"
              />
            ) : channelType === 'dm' ? (
              selectedPeer?.initials || '?'
            ) : (
              <i className="fa-solid fa-users text-sm" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-[16px] font-semibold text-white truncate leading-tight">
              {title}
            </div>
            {subtitle && (
              <div
                className={`text-[11px] truncate leading-tight ${
                  peerTyping ? 'text-[#21c063] font-semibold' : 'text-slate-400'
                }`}
              >
                {subtitle}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {channelType === 'dm' && selectedPeer && onStartCall && (
            <>
              <button
                type="button"
                onClick={() => onStartCall(selectedPeer, 'video')}
                aria-label={`Video call ${selectedPeer.fullName}`}
                title="Video Call"
                className="w-9 h-9 rounded-full hover:bg-white/10 text-white flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-video text-[17px]" />
              </button>
              <button
                type="button"
                onClick={() => onStartCall(selectedPeer, 'audio')}
                aria-label={`Voice call ${selectedPeer.fullName}`}
                title="Voice Call"
                className="w-9 h-9 rounded-full hover:bg-white/10 text-white flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-phone text-[16px]" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="More options"
            className="w-9 h-9 rounded-full hover:bg-white/10 text-white flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-ellipsis-vertical text-[17px]" />
          </button>
        </div>

        {/* Overflow Menu */}
        {menuOpen && (
          <>
            <div
              onClick={() => setMenuOpen(false)}
              className="fixed inset-0 z-30"
            />
            <div className="absolute right-2 top-14 z-40 w-56 bg-[#233138] border border-white/10 rounded-xl shadow-2xl py-1.5 text-[13px] text-slate-100">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setShowSearch((s) => !s);
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-white/10 flex items-center gap-3 cursor-pointer"
              >
                <i className="fa-solid fa-magnifying-glass w-4 text-slate-300" />
                <span>Search messages</span>
              </button>
              {channelType === 'dm' && onOpenSaveContact && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSaveContact();
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-white/10 flex items-center gap-3 cursor-pointer"
                >
                  <i className="fa-solid fa-user-plus w-4 text-emerald-400" />
                  <span>Save contact number</span>
                </button>
              )}
              {channelType === 'group' && onOpenAddMembers && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenAddMembers();
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-white/10 flex items-center gap-3 cursor-pointer"
                >
                  <i className="fa-solid fa-user-plus w-4 text-emerald-400" />
                  <span>Add people to group</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleExportChatToFolder()}
                className="w-full text-left px-4 py-2.5 hover:bg-white/10 flex items-center gap-3 cursor-pointer"
              >
                <i className="fa-solid fa-folder-open w-4 text-amber-400" />
                <span>Save chat to {SAGE_FOLDER_NAME}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSavedDrawer();
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-white/10 flex items-center gap-3 cursor-pointer"
              >
                <i className="fa-solid fa-bookmark w-4 text-sky-400" />
                <span>Saved bookmarks</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onToggleMute();
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-white/10 flex items-center gap-3 cursor-pointer"
              >
                <i className={`fa-solid ${isMuted ? 'fa-bell' : 'fa-bell-slash'} w-4 text-slate-300`} />
                <span>{isMuted ? 'Unmute notifications' : 'Mute notifications'}</span>
              </button>
              {channelType === 'dm' && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onToggleBlock();
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-white/10 flex items-center gap-3 cursor-pointer"
                >
                  <i className="fa-solid fa-ban w-4 text-rose-400" />
                  <span>{isPeerBlocked ? 'Unblock person' : 'Block person'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setConfirmDelete({
                    title: 'Are you sure you want to delete this chat?',
                    message: 'All messages in this conversation will be permanently cleared.',
                    onConfirm: () => {
                      onClearChat();
                      setConfirmDelete(null);
                    },
                  });
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-white/10 flex items-center gap-3 text-rose-300 cursor-pointer"
              >
                <i className="fa-solid fa-trash w-4" />
                <span>Clear chat history</span>
              </button>
            </div>
          </>
        )}
      </div>

      {/* Expandable Search Bar */}
      {showSearch && (
        <div className="bg-[#182229] px-3 py-2 flex items-center gap-2 border-b border-white/10 shrink-0">
          <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs" />
          <input
            type="text"
            autoFocus
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder="Search in conversation..."
            className="flex-1 bg-transparent text-xs text-white placeholder-slate-400 outline-none"
          />
          <button
            type="button"
            onClick={() => {
              onChangeSearch('');
              setShowSearch(false);
            }}
            className="text-slate-400 hover:text-white text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {extraTopBanner}

      {/* Toast / Feedback */}
      {(localToast || statusFeedback) && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 bg-[#1f2c34]/95 border border-white/10 text-emerald-300 text-[11px] font-semibold px-3.5 py-1.5 rounded-full shadow-xl flex items-center gap-2 max-w-[90vw]">
          <span className="truncate">{localToast || statusFeedback}</span>
          <button
            type="button"
            onClick={() => {
              setLocalToast(null);
              onClearFeedback();
            }}
            className="text-slate-300 cursor-pointer font-bold"
          >
            ×
          </button>
        </div>
      )}

      {/* Message Stream with Authentic Dark Doodle Wallpaper */}
      <div className="sage-chat-doodle-bg flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2.5">
        {channelType === 'dm' ? (
          dmMessages.length === 0 ? (
            <div className="h-full flex items-center justify-center">
              <div className="bg-[#182229]/90 border border-white/5 text-slate-300 text-xs px-4 py-2.5 rounded-xl text-center max-w-[260px]">
                No messages yet. Say hi to {title}!
              </div>
            </div>
          ) : (
            dmMessages.map((m) => {
              const mine = m.fromMemberId === currentMember.id;
              const isOptimistic = m.id.startsWith('opt_');
              const isRead = selectedPeer && m.readBy?.includes(selectedPeer.id);
              const emojiOnly =
                !m.attachment && !m.sticker && m.text && isEmojiOnlyMessage(m.text);
              const reactionsEntries = Object.entries(m.reactions || {}).filter(
                ([, users]) => users.length > 0
              );

              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (!isOptimistic) {
                        setActionTarget({
                          id: m.id,
                          sender: mine ? 'You' : title,
                          senderId: m.fromMemberId,
                          text: m.text || m.sticker || m.attachment?.name || '',
                          mine,
                          pinned: Boolean(m.pinned),
                          reactions: m.reactions,
                          attachment: m.attachment,
                        });
                      }
                    }}
                    className={`text-left max-w-[82%] cursor-pointer focus:outline-none ${
                      emojiOnly ? 'bg-transparent p-0' : ''
                    }`}
                  >
                    {/* Reply / Status Quote Box (matches screenshot green left accent) */}
                    {m.replyPreview && (
                      <div className="mb-1 px-2.5 py-1.5 rounded-lg bg-[#1d282f]/95 border-l-[3px] border-[#21c063] text-[12px] text-slate-200 max-w-full">
                        <div className="text-[11px] font-bold text-[#21c063] truncate">
                          {mine ? 'You • Reply' : `${title} • Reply`}
                        </div>
                        <div className="truncate opacity-85">{m.replyPreview}</div>
                      </div>
                    )}

                    {emojiOnly ? (
                      <div className="flex flex-col items-start gap-1">
                        <div className="text-5xl leading-none py-0.5 select-none">
                          {m.text.trim()}
                        </div>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#182229]/90 text-[11px] text-slate-300">
                          {formatTimeShort(m.createdAt)}
                          {mine && (
                            <span className={isRead ? 'text-sky-400' : 'text-slate-400'}>
                              {isOptimistic ? '•' : isRead ? '✓✓' : '✓'}
                            </span>
                          )}
                        </span>
                      </div>
                    ) : (
                      <div
                        className={`rounded-2xl px-3 py-2 text-[14px] leading-snug shadow-sm space-y-1 ${
                          mine
                            ? 'bg-[#005c4b] text-[#e9edef] rounded-tr-sm'
                            : 'bg-[#202c33] text-[#e9edef] rounded-tl-sm'
                        }`}
                      >
                        {m.forwardedFrom && (
                          <div className="text-[11px] italic text-slate-300/80">
                            <i className="fa-solid fa-share mr-1" />
                            Forwarded from {m.forwardedFrom}
                          </div>
                        )}
                        {m.sticker && (
                          <div className="text-xl font-extrabold">{m.sticker}</div>
                        )}
                        {m.attachment?.kind === 'image' && (
                          <img
                            src={m.attachment.url}
                            alt={m.attachment.name}
                            className="rounded-xl max-h-60 max-w-full object-cover"
                          />
                        )}
                        {m.attachment?.kind === 'video' && (
                          <video
                            src={m.attachment.url}
                            controls
                            className="rounded-xl max-h-60 max-w-full"
                          />
                        )}
                        {m.attachment?.kind === 'audio' && (
                          <audio
                            src={m.attachment.url}
                            controls
                            className="max-w-[230px] h-9"
                          />
                        )}
                        {m.attachment?.kind === 'document' && (
                          <div className="flex items-center gap-2 bg-black/20 rounded-xl px-2.5 py-2 text-xs">
                            <i className="fa-solid fa-file-lines text-emerald-300 text-base" />
                            <span className="truncate font-semibold flex-1">
                              {m.attachment.name}
                            </span>
                          </div>
                        )}
                        {m.text && (
                          <div
                            className={`whitespace-pre-wrap break-words ${
                              m.deleted ? 'italic opacity-70' : ''
                            }`}
                          >
                            {m.text}
                          </div>
                        )}
                        <div className="flex items-center justify-end gap-1 text-[10.5px] text-slate-300/80 pt-0.5">
                          {m.pinned && <i className="fa-solid fa-thumbtack text-[9px] text-amber-300" />}
                          {m.editedAt && <span>edited</span>}
                          <span>{formatTimeShort(m.createdAt)}</span>
                          {mine && (
                            <span className={isRead ? 'text-sky-400 font-bold' : ''}>
                              {isOptimistic ? '⏱' : isRead ? '✓✓' : '✓'}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </button>

                  {reactionsEntries.length > 0 && (
                    <div className="flex flex-wrap gap-1 -mt-1.5 px-2 z-10">
                      {reactionsEntries.map(([emoji, users]) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => onToggleReaction(m.id, emoji, m.reactions)}
                          className="bg-[#202c33] border border-[#0b141a] rounded-full px-1.5 py-0.5 text-[11px] text-white shadow cursor-pointer"
                        >
                          {emoji} {users.length > 1 ? users.length : ''}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )
        ) : groupPosts.length === 0 ? (
          <div className="h-full flex items-center justify-center">
            <div className="bg-[#182229]/90 text-slate-300 text-xs px-4 py-2.5 rounded-xl text-center">
              No messages in {title} yet. Start the conversation below!
            </div>
          </div>
        ) : (
          groupPosts.map((p) => {
            const mine = p.authorUid === currentMember.id;
            const emojiOnly =
              !p.attachment && !p.sticker && p.text && isEmojiOnlyMessage(p.text);
            return (
              <div
                key={p.id}
                className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setActionTarget({
                      id: p.id,
                      sender: mine ? 'You' : p.author,
                      senderId: p.authorUid || '',
                      text: p.text || p.sticker || p.attachment?.name || '',
                      mine,
                      pinned: Boolean(p.pinned),
                      reactions: p.reactions,
                      attachment: p.attachment,
                    })
                  }
                  className="text-left max-w-[82%] cursor-pointer"
                >
                  {emojiOnly ? (
                    <div className="flex flex-col items-start gap-1">
                      {!mine && (
                        <span className="text-[11px] font-bold text-[#21c063] px-1">
                          {p.author}
                        </span>
                      )}
                      <div className="text-5xl leading-none">{p.text.trim()}</div>
                      <span className="px-2 py-0.5 rounded-full bg-[#182229]/90 text-[10.5px] text-slate-300">
                        {formatTimeShort(p.time)}
                      </span>
                    </div>
                  ) : (
                    <div
                      className={`rounded-2xl px-3 py-2 text-[14px] leading-snug shadow-sm space-y-1 ${
                        mine
                          ? 'bg-[#005c4b] text-[#e9edef] rounded-tr-sm'
                          : 'bg-[#202c33] text-[#e9edef] rounded-tl-sm'
                      }`}
                    >
                      {!mine && (
                        <div className="text-[11.5px] font-bold text-[#21c063]">
                          {p.author}
                        </div>
                      )}
                      {p.replyPreview && (
                        <div className="px-2 py-1 rounded-lg bg-black/25 border-l-[3px] border-[#21c063] text-[11px] text-slate-200 truncate">
                          {p.replyPreview}
                        </div>
                      )}
                      {p.sticker && <div className="text-xl font-extrabold">{p.sticker}</div>}
                      {p.attachment?.kind === 'image' && (
                        <img src={p.attachment.url} alt={p.attachment.name} className="rounded-xl max-h-60 max-w-full object-cover" />
                      )}
                      {p.attachment?.kind === 'video' && (
                        <video src={p.attachment.url} controls className="rounded-xl max-h-60 max-w-full" />
                      )}
                      {p.attachment?.kind === 'audio' && (
                        <audio src={p.attachment.url} controls className="max-w-[230px] h-9" />
                      )}
                      {p.attachment?.kind === 'document' && (
                        <div className="flex items-center gap-2 bg-black/20 rounded-xl px-2.5 py-2 text-xs">
                          <i className="fa-solid fa-file-lines text-emerald-300" />
                          <span className="truncate">{p.attachment.name}</span>
                        </div>
                      )}
                      {p.text && (
                        <div className={p.deleted ? 'italic opacity-70' : 'whitespace-pre-wrap break-words'}>
                          {p.text}
                        </div>
                      )}
                      <div className="text-[10px] text-right text-slate-300/80">
                        {formatTimeShort(p.time)}
                      </div>
                    </div>
                  )}
                </button>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Notices (error / reply / attachment / mic permission) */}
      {dmError && (
        <div className="bg-rose-950/95 border-t border-rose-500/40 px-3 py-1.5 text-[11px] text-rose-200 flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">{dmError}</span>
          {micPermission !== 'granted' && (
            <button
              type="button"
              disabled={micRequesting}
              onClick={onRequestMic}
              className="bg-[#21c063] text-slate-950 text-[10px] font-extrabold px-2.5 py-1 rounded-full shrink-0 cursor-pointer"
            >
              Allow Mic
            </button>
          )}
        </div>
      )}

      {replyTarget && (
        <div className="bg-[#182229] border-t border-white/10 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
          <div className="border-l-[3px] border-[#21c063] pl-2 min-w-0">
            <div className="text-[10px] font-bold text-[#21c063]">Replying to</div>
            <div className="text-xs text-slate-200 truncate">{replyTarget.preview}</div>
          </div>
          <button type="button" onClick={onClearReply} className="text-slate-400 hover:text-white font-bold cursor-pointer">
            ×
          </button>
        </div>
      )}

      {pendingAttachment && (
        <div className="bg-[#182229] border-t border-white/10 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs text-emerald-300 font-semibold truncate">
            <i className="fa-solid fa-paperclip mr-1.5" />
            {pendingAttachment.name}
          </span>
          <button type="button" onClick={onClearAttachment} className="text-slate-400 hover:text-white font-bold cursor-pointer">
            ×
          </button>
        </div>
      )}

      {editingMsg && (
        <div className="bg-[#182229] border-t border-white/10 px-3 py-1.5 flex items-center justify-between gap-2 text-xs text-amber-300 shrink-0">
          <span>Editing message</span>
          <button type="button" onClick={onCancelEdit} className="font-bold cursor-pointer">
            Cancel
          </button>
        </div>
      )}

      {/* Attach Tray */}
      {showAttachTray && (
        <div className="bg-[#1f2c34] border-t border-white/10 px-4 py-3 grid grid-cols-4 gap-3 text-center shrink-0">
          <label className="flex flex-col items-center gap-1 cursor-pointer">
            <span className="w-11 h-11 rounded-full bg-violet-600 text-white flex items-center justify-center text-base">
              <i className="fa-solid fa-images" />
            </span>
            <span className="text-[11px] text-slate-200 font-semibold">Gallery</span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                setShowAttachTray(false);
                onPickFile(e, 'image');
              }}
            />
          </label>
          <label className="flex flex-col items-center gap-1 cursor-pointer">
            <span className="w-11 h-11 rounded-full bg-pink-600 text-white flex items-center justify-center text-base">
              <i className="fa-solid fa-video" />
            </span>
            <span className="text-[11px] text-slate-200 font-semibold">Video</span>
            <input
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                setShowAttachTray(false);
                onPickFile(e, 'video');
              }}
            />
          </label>
          <label className="flex flex-col items-center gap-1 cursor-pointer">
            <span className="w-11 h-11 rounded-full bg-orange-500 text-white flex items-center justify-center text-base">
              <i className="fa-solid fa-headphones" />
            </span>
            <span className="text-[11px] text-slate-200 font-semibold">Audio</span>
            <input
              type="file"
              accept="audio/*,.mp3,.m4a,.wav,.ogg"
              className="hidden"
              onChange={(e) => {
                setShowAttachTray(false);
                onPickFile(e, 'audio');
              }}
            />
          </label>
          <label className="flex flex-col items-center gap-1 cursor-pointer">
            <span className="w-11 h-11 rounded-full bg-indigo-600 text-white flex items-center justify-center text-base">
              <i className="fa-solid fa-file-lines" />
            </span>
            <span className="text-[11px] text-slate-200 font-semibold">Document</span>
            <input
              type="file"
              accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.json"
              className="hidden"
              onChange={(e) => {
                setShowAttachTray(false);
                onPickFile(e, 'document');
              }}
            />
          </label>
        </div>
      )}

      {/* Emoji Picker Bar */}
      {showEmojiPicker && (
        <div className="bg-[#1f2c34] border-t border-white/10 p-2.5 space-y-2 max-h-44 overflow-y-auto shrink-0">
          <div className="grid grid-cols-10 gap-1">
            {DARK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => onChangeComposerText(`${composerText}${em}`)}
                className="text-xl py-1 hover:bg-white/10 rounded-lg cursor-pointer"
              >
                {em}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/10">
            {['🚀 Let’s go!', '🙏 Thanks!', '❤️ Love it', '✅ Done!'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  onQuickSticker(st);
                  setShowEmojiPicker(false);
                }}
                className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer"
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Bottom Dark Composer Pill + Green Circular Mic / Send Button */}
      <div className="relative z-20 px-2 py-2 bg-[#0b141a]/95 flex items-center gap-2 shrink-0">
        <div className="flex-1 min-w-0 bg-[#202c33] rounded-full flex items-center px-2 py-1.5 gap-1">
          <button
            type="button"
            onClick={() => {
              setShowAttachTray(false);
              setShowEmojiPicker((v) => !v);
            }}
            aria-label="Emojis"
            className="w-8 h-8 rounded-full hover:bg-white/10 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <i className="fa-regular fa-face-smile text-[19px]" />
          </button>

          <input
            type="text"
            value={composerText}
            onChange={(e) => onChangeComposerText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                onSend();
              }
            }}
            placeholder={recordingAudio ? 'Recording voice note...' : 'Message'}
            className="flex-1 min-w-0 bg-transparent text-[15px] text-white placeholder-slate-400 outline-none px-1"
          />

          <button
            type="button"
            onClick={() => {
              setShowEmojiPicker(false);
              setShowAttachTray((v) => !v);
            }}
            aria-label="Attach file"
            className="w-8 h-8 rounded-full hover:bg-white/10 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <i className="fa-solid fa-paperclip text-[17px]" />
          </button>

          <label
            aria-label="Open camera"
            className="w-8 h-8 rounded-full hover:bg-white/10 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <i className="fa-solid fa-camera text-[17px]" />
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => onPickFile(e, 'image')}
            />
          </label>
        </div>

        {/* Circular Green Mic / Send Button matching screenshot */}
        <button
          type="button"
          disabled={sending}
          onClick={() => {
            if (canSendText) {
              onSend();
            } else {
              onToggleVoiceRecording();
            }
          }}
          aria-label={canSendText ? 'Send message' : recordingAudio ? 'Stop recording' : 'Record voice note'}
          className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 shadow-lg cursor-pointer active:scale-95 transition-transform ${
            recordingAudio
              ? 'bg-rose-600 text-white animate-pulse'
              : 'bg-[#21c063] hover:bg-[#1ca957] text-[#0b141a]'
          }`}
        >
          {canSendText ? (
            <i className="fa-solid fa-paper-plane text-[17px]" />
          ) : (
            <i className={`fa-solid ${recordingAudio ? 'fa-stop' : 'fa-microphone'} text-[19px]`} />
          )}
        </button>
      </div>

      {/* Message Action Sheet (clean uncluttered tap-to-react/save/delete) */}
      {actionTarget && (
        <div
          onClick={() => setActionTarget(null)}
          className="absolute inset-0 z-50 bg-black/60 flex items-end"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-[#1f2c34] rounded-t-3xl p-4 space-y-3 text-slate-100 border-t border-white/10"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
              {QUICK_REACTIONS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => {
                    onToggleReaction(actionTarget.id, em, actionTarget.reactions);
                    setActionTarget(null);
                  }}
                  className="text-2xl hover:scale-125 transition-transform cursor-pointer"
                >
                  {em}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  onSetReply({
                    id: actionTarget.id,
                    preview: actionTarget.text.slice(0, 60) || 'Media',
                  });
                  setActionTarget(null);
                }}
                className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 flex items-center gap-2 cursor-pointer"
              >
                <i className="fa-solid fa-reply text-emerald-400" /> Reply
              </button>
              <button
                type="button"
                onClick={() => {
                  onForwardMessage({ text: actionTarget.text, sender: actionTarget.sender });
                  setActionTarget(null);
                }}
                className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 flex items-center gap-2 cursor-pointer"
              >
                <i className="fa-solid fa-share text-sky-400" /> Forward
              </button>
              <button
                type="button"
                onClick={() => {
                  onTogglePin(actionTarget.id, actionTarget.pinned);
                  setActionTarget(null);
                }}
                className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 flex items-center gap-2 cursor-pointer"
              >
                <i className="fa-solid fa-thumbtack text-amber-400" />
                {actionTarget.pinned ? 'Unpin' : 'Pin'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveBookmark(actionTarget.sender, actionTarget.text, actionTarget.id);
                  setActionTarget(null);
                }}
                className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 flex items-center gap-2 cursor-pointer"
              >
                <i className="fa-solid fa-bookmark text-indigo-400" /> Bookmark
              </button>
              {actionTarget.attachment && (
                <button
                  type="button"
                  onClick={() => {
                    const att = actionTarget.attachment!;
                    setActionTarget(null);
                    void handleSaveAttachmentToFolder(att);
                  }}
                  className="col-span-2 py-2.5 px-3 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-200 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <i className="fa-solid fa-folder-open" /> Save Media to {SAGE_FOLDER_NAME} Folder
                </button>
              )}
              {actionTarget.mine && (
                <button
                  type="button"
                  onClick={() => {
                    onStartEdit({ id: actionTarget.id, text: actionTarget.text });
                    setActionTarget(null);
                  }}
                  className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 flex items-center gap-2 cursor-pointer"
                >
                  <i className="fa-solid fa-pen text-sky-300" /> Edit
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const target = actionTarget;
                  setActionTarget(null);
                  setConfirmDelete({
                    title: 'Are you sure you want to delete this message?',
                    message: 'This message will be permanently removed from the conversation.',
                    onConfirm: () => {
                      onDeleteMessage(target.id, target.mine);
                      setConfirmDelete(null);
                    },
                  });
                }}
                className="py-2.5 px-3 rounded-xl bg-rose-500/20 text-rose-300 flex items-center gap-2 cursor-pointer"
              >
                <i className="fa-solid fa-trash" /> Delete
              </button>
              {!actionTarget.mine && (
                <button
                  type="button"
                  onClick={() => {
                    onReportMessage(actionTarget.id, actionTarget.text, actionTarget.senderId);
                    setActionTarget(null);
                  }}
                  className="py-2.5 px-3 rounded-xl bg-white/5 text-slate-300 flex items-center gap-2 cursor-pointer"
                >
                  <i className="fa-solid fa-flag text-rose-400" /> Report
                </button>
              )}
            </div>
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
