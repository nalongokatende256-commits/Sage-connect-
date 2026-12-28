import React, { useCallback, useEffect, useState } from 'react';
import {
  CompanyInfo,
  CompanyPost,
  CompanyPostCategory,
  CompanyPostDraft,
  MemberProfile,
} from '../types';
import { compressGalleryImage, playUiChime } from '../storage';
import ConfirmDeleteModal from './ConfirmDeleteModal';

interface CompanyPostsHubProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  soundEnabled: boolean;
  getToken: () => Promise<string | null>;
  initialDraft?: CompanyPostDraft | null;
  onClearInitialDraft?: () => void;
}

const CATEGORY_OPTIONS: { id: CompanyPostCategory; label: string }[] = [
  { id: 'update', label: 'Update' },
  { id: 'proposal', label: 'Proposal' },
  { id: 'meeting', label: 'Meeting' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'file', label: 'File' },
  { id: 'finance', label: 'Finance' },
  { id: 'task', label: 'Task' },
  { id: 'photo', label: 'Photo' },
];

const CATEGORY_BADGE: Record<CompanyPostCategory, string> = {
  update: 'bg-sky-50 text-sky-700 border-sky-200',
  proposal: 'bg-amber-50 text-amber-800 border-amber-200',
  meeting: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  workspace: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  file: 'bg-slate-100 text-slate-700 border-slate-200',
  finance: 'bg-yellow-50 text-amber-800 border-yellow-200',
  task: 'bg-orange-50 text-orange-700 border-orange-200',
  photo: 'bg-rose-50 text-rose-700 border-rose-200',
};

function formatRelativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms) || ms < 60_000) return 'Just now';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function CompanyPostsHub({
  company,
  currentMember,
  soundEnabled,
  getToken,
  initialDraft,
  onClearInitialDraft,
}: CompanyPostsHubProps) {
  const [posts, setPosts] = useState<CompanyPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Composer state
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<CompanyPostCategory>('update');
  const [attachmentLabel, setAttachmentLabel] = useState<string | undefined>(undefined);
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined);
  const [linkedMeetingId, setLinkedMeetingId] = useState<string | undefined>(undefined);
  const [linkedProposalId, setLinkedProposalId] = useState<string | undefined>(undefined);
  const [posting, setPosting] = useState(false);

  // Comments & Approval UI state
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentBusyId, setCommentBusyId] = useState<string | null>(null);
  const [likeBusyId, setLikeBusyId] = useState<string | null>(null);
  const [decisionBusyId, setDecisionBusyId] = useState<string | null>(null);
  const [approvalNotes, setApprovalNotes] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<CompanyPost | null>(null);

  const authFetch = useCallback(
    async <T,>(url: string, options: { method?: string; body?: unknown } = {}): Promise<T> => {
      const token = await getToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SageConnect',
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const resp = await fetch(url, {
        method: options.method || 'GET',
        credentials: 'include',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
      const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
      if (!resp.ok) throw new Error(data.error || `Request failed (${resp.status})`);
      return data;
    },
    [getToken]
  );

  // Pre-fill composer if another module pressed "Post"
  useEffect(() => {
    if (!initialDraft) return;
    if (initialDraft.title) setTitle(initialDraft.title);
    if (initialDraft.body) setBody(initialDraft.body);
    if (initialDraft.category) setCategory(initialDraft.category);
    if (initialDraft.attachmentLabel) setAttachmentLabel(initialDraft.attachmentLabel);
    if (initialDraft.imageUrl) setImageUrl(initialDraft.imageUrl);
    setLinkedMeetingId(initialDraft.meetingId);
    setLinkedProposalId(initialDraft.meetingProposalId);
    onClearInitialDraft?.();
  }, [initialDraft, onClearInitialDraft]);

  const loadPosts = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const res = await authFetch<{ posts: CompanyPost[] }>('/api/posts');
        setPosts(Array.isArray(res.posts) ? res.posts : []);
        setError(null);
      } catch (err: unknown) {
        if (!quiet) setError(err instanceof Error ? err.message : 'Could not load company posts.');
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [authFetch]
  );

  useEffect(() => {
    void loadPosts(false);
    const id = window.setInterval(() => {
      void loadPosts(true);
    }, 8000);
    return () => window.clearInterval(id);
  }, [loadPosts]);

  const showToast = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((p) => (p === msg ? null : p)), 2600);
  };

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please select an image file.');
      return;
    }
    try {
      const dataUrl = await compressGalleryImage(file);
      setImageUrl(dataUrl);
      if (category === 'update') setCategory('photo');
    } catch {
      showToast('Could not read that image.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() && !body.trim() && !imageUrl) {
      showToast('Write something or attach a photo first.');
      return;
    }
    setPosting(true);
    setError(null);
    try {
      const res = await authFetch<{ post: CompanyPost }>('/api/posts', {
        method: 'POST',
        body: {
          title: title.trim(),
          body: body.trim(),
          category,
          attachmentLabel,
          imageUrl,
          meetingId: linkedMeetingId,
          meetingProposalId: linkedProposalId,
        },
      });
      setPosts((prev) => [res.post, ...prev]);
      setTitle('');
      setBody('');
      setCategory('update');
      setAttachmentLabel(undefined);
      setImageUrl(undefined);
      setLinkedMeetingId(undefined);
      setLinkedProposalId(undefined);
      playUiChime(soundEnabled, 880);
      showToast(`Posted to ${company.name}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not publish post.');
    } finally {
      setPosting(false);
    }
  };

  const handleLikeOnce = async (post: CompanyPost) => {
    if (post.likedByMe || likeBusyId === post.id) return;
    setLikeBusyId(post.id);
    try {
      const res = await authFetch<{ post: CompanyPost; alreadyLiked?: boolean }>(
        `/api/posts/${post.id}/like`,
        { method: 'POST' }
      );
      setPosts((prev) => prev.map((p) => (p.id === post.id ? res.post : p)));
      playUiChime(soundEnabled, 760);
      if (res.alreadyLiked) showToast('You already liked this post');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not like post.');
    } finally {
      setLikeBusyId(null);
    }
  };

  const handleAddComment = async (postId: string) => {
    const text = (commentDrafts[postId] || '').trim();
    if (!text || commentBusyId === postId) return;
    setCommentBusyId(postId);
    try {
      const res = await authFetch<{ post: CompanyPost }>(`/api/posts/${postId}/comments`, {
        method: 'POST',
        body: { text },
      });
      setPosts((prev) => prev.map((p) => (p.id === postId ? res.post : p)));
      setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
      setOpenComments((prev) => ({ ...prev, [postId]: true }));
      playUiChime(soundEnabled, 700);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not send comment.');
    } finally {
      setCommentBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    setDeleteTarget(null);
    try {
      await authFetch(`/api/posts/${id}`, { method: 'DELETE' });
      setPosts((prev) => prev.filter((p) => p.id !== id));
      showToast('Post deleted');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not delete post.');
    }
  };

  const handleDecision = async (postId: string, decision: 'approved' | 'rejected') => {
    if (decisionBusyId === postId) return;
    setDecisionBusyId(postId);
    try {
      const note = (approvalNotes[postId] || '').trim();
      const res = await authFetch<{ post: CompanyPost }>(`/api/posts/${postId}/decision`, {
        method: 'POST',
        body: { decision, note },
      });
      setPosts((prev) => prev.map((p) => (p.id === postId ? res.post : p)));
      setApprovalNotes((prev) => ({ ...prev, [postId]: '' }));
      playUiChime(soundEnabled, decision === 'approved' ? 920 : 420);
      showToast(decision === 'approved' ? 'Proposal approved & synced!' : 'Proposal rejected.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not save decision.');
    } finally {
      setDecisionBusyId(null);
    }
  };

  const canDelete = (p: CompanyPost) =>
    p.authorId === currentMember.id ||
    currentMember.role === 'Founder' ||
    currentMember.role === 'Executive' ||
    currentMember.role === 'Admin';

  const canApprovePosts =
    currentMember.role === 'Founder' ||
    currentMember.role === 'Executive' ||
    currentMember.role === 'Admin';

  return (
    <div className="space-y-4 pb-6 bg-gradient-to-b from-sky-50/70 via-white to-indigo-50/40 min-h-full -mx-1 px-1">
      {/* Bright Modern Post Composer */}
      <form
        onSubmit={(e) => void handleCreatePost(e)}
        className="rounded-2xl bg-white border border-sky-200/80 shadow-[0_8px_24px_rgba(37,99,235,0.08)] p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900">Share to {company.name}</h3>
            <p className="text-[11px] text-slate-500">
              Everyone in your company sees posts, can like once, comment, and approve proposals.
            </p>
          </div>
          {attachmentLabel && (
            <button
              type="button"
              onClick={() => {
                setAttachmentLabel(undefined);
                setLinkedMeetingId(undefined);
                setLinkedProposalId(undefined);
              }}
              className="text-[10.5px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg hover:text-rose-600 cursor-pointer shrink-0"
            >
              {attachmentLabel} ×
            </button>
          )}
        </div>

        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title (optional)"
          maxLength={120}
          className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:bg-white"
        />

        <textarea
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="What did you create, propose, or finish for your company?"
          maxLength={2000}
          className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:bg-white resize-none"
        />

        {imageUrl && (
          <div className="relative rounded-xl overflow-hidden border border-slate-200">
            <img
              src={imageUrl}
              alt="Post attachment preview"
              referrerPolicy="no-referrer"
              className="w-full max-h-52 object-cover"
            />
            <button
              type="button"
              onClick={() => setImageUrl(undefined)}
              aria-label="Remove photo"
              className="absolute top-2 right-2 w-7 h-7 rounded-full bg-slate-900/80 text-white text-xs flex items-center justify-center cursor-pointer"
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {CATEGORY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCategory(opt.id)}
                className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition-colors cursor-pointer border ${
                  category === opt.id
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-sky-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <label className="px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-[11px] font-bold text-blue-700 cursor-pointer flex items-center gap-1.5">
              <i className="fa-regular fa-image" />
              <span>Photo</span>
              <input type="file" accept="image/*" onChange={(e) => void handlePickPhoto(e)} className="hidden" />
            </label>
            <button
              type="submit"
              disabled={posting}
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-md shadow-blue-500/25 cursor-pointer transition-all"
            >
              {posting ? 'Posting…' : 'Post'}
            </button>
          </div>
        </div>
      </form>

      {notice && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11.5px] font-bold text-emerald-800">
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11.5px] font-semibold text-rose-700">
          {error}
        </div>
      )}

      {/* Feed */}
      {loading ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-6 text-center text-xs font-semibold text-slate-500">
          Loading posts from {company.name}…
        </div>
      ) : posts.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center space-y-1.5">
          <div className="text-sm font-black text-slate-900">No posts yet</div>
          <p className="text-xs text-slate-500">
            Be the first in {company.name} to post a meeting update, proposal, work, or photo.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {posts.map((post) => {
            const commentsExpanded = Boolean(openComments[post.id]);
            const isProposal = post.category === 'proposal' || Boolean(post.approvalStatus);
            const status = post.approvalStatus || (post.category === 'proposal' ? 'pending' : undefined);
            return (
              <article
                key={post.id}
                className="rounded-2xl bg-white border border-slate-200/90 shadow-[0_6px_20px_rgba(15,23,42,0.05)] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-9 h-9 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0 ring-2 ring-sky-100"
                      style={{ background: post.authorColor || '#2563eb' }}
                    >
                      {post.authorInitials}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-slate-900 truncate">
                        {post.authorName}
                      </div>
                      <div className="text-[10.5px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`px-1.5 py-0.5 rounded-md border text-[9.5px] font-extrabold capitalize ${
                            CATEGORY_BADGE[post.category] || CATEGORY_BADGE.update
                          }`}
                        >
                          {post.category}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeTime(post.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {status && (
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wide border ${
                          status === 'approved'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : status === 'rejected'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-800 border-amber-300'
                        }`}
                      >
                        {status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Pending'}
                      </span>
                    )}
                    {canDelete(post) && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(post)}
                        aria-label="Delete post"
                        className="w-8 h-8 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                      >
                        <i className="fa-regular fa-trash-can text-xs" />
                      </button>
                    )}
                  </div>
                </div>

                {post.attachmentLabel && (
                  <div className="text-[11px] font-bold text-emerald-700">
                    Shared from: {post.attachmentLabel}
                  </div>
                )}

                {post.title && (
                  <h4 className="text-sm font-black text-slate-900 leading-snug">
                    {post.title}
                  </h4>
                )}

                {post.body && (
                  <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {post.body}
                  </p>
                )}

                {post.imageUrl && (
                  <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                    <img
                      src={post.imageUrl}
                      alt={post.title || `Post by ${post.authorName}`}
                      referrerPolicy="no-referrer"
                      className="w-full max-h-72 object-cover"
                    />
                  </div>
                )}

                {/* Proposal Approval Decision Summary or Inline Leader Actions */}
                {isProposal && status !== 'pending' && post.approvedByName && (
                  <div
                    className={`rounded-xl px-3 py-2 text-[11px] font-semibold border ${
                      status === 'approved'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    <span className="font-black">
                      {status === 'approved' ? 'Approved' : 'Rejected'} by {post.approvedByName}
                    </span>
                    {post.approvalNote ? ` — "${post.approvalNote}"` : ''}
                  </div>
                )}

                {isProposal && status === 'pending' && canApprovePosts && (
                  <div className="rounded-xl bg-amber-50/80 border border-amber-200 p-2.5 space-y-2">
                    <div className="text-[10.5px] font-extrabold text-amber-900 flex items-center gap-1.5">
                      <i className="fa-solid fa-gavel" />
                      <span>Leader Approval Required</span>
                    </div>
                    <input
                      type="text"
                      value={approvalNotes[post.id] || ''}
                      onChange={(e) =>
                        setApprovalNotes((prev) => ({ ...prev, [post.id]: e.target.value }))
                      }
                      placeholder="Optional approval note…"
                      maxLength={300}
                      className="w-full rounded-lg bg-white border border-amber-200 px-2.5 py-1.5 text-[11px] text-slate-900 outline-none focus:border-amber-500"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={decisionBusyId === post.id}
                        onClick={() => void handleDecision(post.id, 'approved')}
                        className="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-black cursor-pointer"
                      >
                        <i className="fa-solid fa-check mr-1" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={decisionBusyId === post.id}
                        onClick={() => void handleDecision(post.id, 'rejected')}
                        className="flex-1 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-black cursor-pointer"
                      >
                        <i className="fa-solid fa-xmark mr-1" />
                        Reject
                      </button>
                    </div>
                  </div>
                )}

                {/* Actions: Like ONCE + Comment */}
                <div className="pt-2 border-t border-slate-100 flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={post.likedByMe || likeBusyId === post.id}
                    onClick={() => void handleLikeOnce(post)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold flex items-center gap-1.5 transition-colors tabular-nums border ${
                      post.likedByMe
                        ? 'bg-rose-50 text-rose-700 border-rose-200 cursor-default'
                        : 'bg-slate-50 hover:bg-rose-50 text-slate-700 border-slate-200 cursor-pointer'
                    }`}
                  >
                    <i className={post.likedByMe ? 'fa-solid fa-heart text-rose-500' : 'fa-regular fa-heart'} />
                    <span>
                      {post.likedByMe ? 'Liked' : 'Like'} · {post.likeCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setOpenComments((prev) => ({ ...prev, [post.id]: !prev[post.id] }))
                    }
                    className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-sky-50 border border-slate-200 text-[11px] font-extrabold text-slate-700 flex items-center gap-1.5 cursor-pointer tabular-nums"
                  >
                    <i className="fa-regular fa-comment text-blue-600" />
                    <span>Comment · {post.comments.length}</span>
                  </button>
                </div>

                {/* Inline Comments */}
                {commentsExpanded && (
                  <div className="pt-2 space-y-2 border-t border-slate-100">
                    {post.comments.length === 0 ? (
                      <div className="text-[11px] text-slate-400">No comments yet.</div>
                    ) : (
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {post.comments.map((c) => (
                          <div key={c.id} className="flex items-start gap-2 rounded-xl bg-slate-50 px-2.5 py-2 border border-slate-100">
                            <span
                              className="w-6 h-6 rounded-full text-white text-[9.5px] font-extrabold flex items-center justify-center shrink-0 mt-0.5"
                              style={{ background: c.authorColor || '#2563eb' }}
                            >
                              {c.authorInitials}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-extrabold text-slate-900 truncate">
                                  {c.authorName}
                                </span>
                                <span className="text-[9.5px] text-slate-400">
                                  {formatRelativeTime(c.createdAt)}
                                </span>
                              </div>
                              <p className="text-[11.5px] text-slate-700 whitespace-pre-wrap leading-snug">
                                {c.text}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={commentDrafts[post.id] || ''}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleAddComment(post.id);
                          }
                        }}
                        placeholder="Write a comment…"
                        maxLength={800}
                        className="flex-1 min-w-0 rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:bg-white"
                      />
                      <button
                        type="button"
                        disabled={commentBusyId === post.id || !(commentDrafts[post.id] || '').trim()}
                        onClick={() => void handleAddComment(post.id)}
                        className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-[11px] font-extrabold cursor-pointer shrink-0"
                      >
                        Send
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete this post?"
        message="This will remove the post from your company feed for everyone."
        yesLabel="Yes"
        noLabel="No"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
