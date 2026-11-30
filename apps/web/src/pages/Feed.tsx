import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { hasRole } from '@qisso/shared';
import type { ChatRoomView, PostView, StorySummary, StringKey } from '@qisso/shared';
import { AdSlot } from '../components/AdSlot';
import { Icon } from '../components/Icon';
import { ReportButton } from '../components/ReportDialog';
import { Avatar, EmptyState, Modal, Spinner, TextArea } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';
import { formatWhen } from '../lib/time';

type Tab = 'posts' | 'works' | 'messages';

const TABS: Array<{ id: Tab; label: StringKey }> = [
  { id: 'posts', label: 'feed' },
  { id: 'works', label: 'myWorks' },
  { id: 'messages', label: 'messages' },
];

function RingAvatar({
  name,
  verified,
  tier,
  label,
  onAdd,
}: {
  name?: string;
  verified?: boolean;
  tier?: 'SILVER' | 'GOLD' | 'DIAMOND' | null;
  label?: string;
  onAdd?: boolean;
}) {
  return (
    <div className="flex w-20 shrink-0 flex-col items-center gap-1.5">
      <div className="relative">
        <span
          className={`grid h-16 w-16 place-items-center rounded-full p-[3px] ${
            verified
              ? tier === 'DIAMOND'
                ? 'bg-gradient-to-br from-[#9ff2ff] to-[#2aa8e0]'
                : tier === 'GOLD'
                  ? 'bg-gradient-to-br from-[#ffe08a] to-[#d9a017]'
                  : 'bg-gradient-to-br from-[#e8eef5] to-[#9fb0c4]'
              : 'bg-gradient-to-br from-coral-500 to-saffron-500'
          }`}
        >
          <span className="grid h-full w-full place-items-center rounded-full bg-ink-100">
            {onAdd ? (
              <Icon name="plus" size={22} className="text-saffron-600" />
            ) : (
              <Avatar name={name ?? '?'} size={52} />
            )}
          </span>
        </span>
        {onAdd && (
          <span className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full bg-saffron-500 text-[11px] font-bold text-night-950">
            +
          </span>
        )}
        {verified && !onAdd && (
          <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-ink-100">
            <VerifiedBadge tier={tier ?? 'SILVER'} size={16} />
          </span>
        )}
      </div>
      <span className="w-full truncate text-center text-[11px] text-ink-600">{label}</span>
    </div>
  );
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;

export function Feed() {
  const { user } = useAuth();
  const { t } = usePrefs();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab | null) ?? 'posts';

  const [posts, setPosts] = useState<PostView[]>([]);
  const [rooms, setRooms] = useState<ChatRoomView[]>([]);
  const [communityOpen, setCommunityOpen] = useState(false);
  const [communityName, setCommunityName] = useState('');
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupAbout, setGroupAbout] = useState('');
  const [groupRules, setGroupRules] = useState('');
  const [groupAvatar, setGroupAvatar] = useState<string | null>(null);
  const [groupBusy, setGroupBusy] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [communityAbout, setCommunityAbout] = useState('');
  const [communityBusy, setCommunityBusy] = useState(false);
  const [works, setWorks] = useState<StorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [commentDraft, setCommentDraft] = useState<Record<string, string>>({});
  // Reply targets are keyed by post so switching posts never carries a stale parent.
  const [replyTo, setReplyTo] = useState<Record<string, { id: string; name: string } | null>>({});
  const [media, setMedia] = useState<{
    url: string;
    kind: 'image' | 'video';
    local: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextPosts, nextRooms, mine] = await Promise.all([
        api.posts(20),
        api.chatRooms(),
        user ? api.myStories() : Promise.resolve([] as StorySummary[]),
      ]);
      setPosts(nextPosts);
      setRooms(nextRooms);
      setWorks(mine);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const circleAuthors = useMemo(() => {
    const seen = new Set<string>();
    return posts
      .filter((post) => (seen.has(post.author.id) ? false : seen.add(post.author.id)))
      .slice(0, 7);
  }, [posts]);

  const canCreateCommunity = hasRole(user?.role, ['CREATOR', 'WRITER', 'ADMIN']);
  const superfanRoom = rooms.find((room) => room.kind === 'SUPERFAN');
  const directRooms = rooms.filter((room) => room.kind !== 'SUPERFAN');
  const unreadTotal = rooms.reduce((sum, room) => sum + room.unreadCount, 0);

  async function createCommunity() {
    if (communityName.trim().length < 3) return;
    setCommunityBusy(true);
    setError('');
    try {
      const room = await api.createRoom({
        name: communityName.trim(),
        ...(communityAbout.trim() ? { description: communityAbout.trim() } : {}),
      });
      setRooms((current) => [room, ...current]);
      setCommunityOpen(false);
      setCommunityName('');
      setCommunityAbout('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCommunityBusy(false);
    }
  }

  async function uploadGroupAvatar(file: File) {
    if (!file.type.startsWith('image/')) {
      setError(t('mediaOnly'));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError(t('photoTooBig'));
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error('file_read_failed'));
        reader.readAsDataURL(file);
      });
      const uploaded = await api.uploadMedia(dataUrl);
      setGroupAvatar(uploaded.url);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function createGroup() {
    if (groupName.trim().length < 3) return;
    setGroupBusy(true);
    setError('');
    try {
      const room = await api.createRoom({
        name: groupName.trim(),
        kind: 'GROUP',
        ...(groupAbout.trim() ? { description: groupAbout.trim() } : {}),
        ...(groupRules.trim() ? { rules: groupRules.trim() } : {}),
        ...(groupAvatar ? { avatarUrl: groupAvatar } : {}),
      });
      setRooms((current) => [room, ...current]);
      setGroupOpen(false);
      setGroupName('');
      setGroupAbout('');
      setGroupRules('');
      setGroupAvatar(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGroupBusy(false);
    }
  }

  async function joinByCode() {
    const raw = joinCode.trim();
    if (!raw) return;
    // A pasted link and a bare code both work: take the last path segment.
    const code = raw.split('/').filter(Boolean).pop() ?? raw;
    setGroupBusy(true);
    setError('');
    try {
      const room = await api.joinChatInvite(code);
      setRooms((current) => [room, ...current.filter((row) => row.id !== room.id)]);
      setJoinCode('');
      navigate(`/chat/${room.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGroupBusy(false);
    }
  }

  async function attachFile(file: File) {
    const isVideo = file.type.startsWith('video/');
    if (!isVideo && !file.type.startsWith('image/')) {
      setError(t('mediaOnly'));
      return;
    }
    if (file.size > (isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) {
      setError(isVideo ? t('videoTooBig') : t('photoTooBig'));
      return;
    }

    setUploading(true);
    setError('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error('file_read_failed'));
        reader.readAsDataURL(file);
      });
      const uploaded = await api.uploadMedia(dataUrl);
      setMedia({ url: uploaded.url, kind: uploaded.kind, local: dataUrl });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  async function publishPost() {
    if (!draft.trim() || posting) return;
    setPosting(true);
    try {
      const post = await api.createPost({
        body: draft.trim(),
        ...(media?.kind === 'image' ? { imageUrl: media.url } : {}),
        ...(media?.kind === 'video' ? { videoUrl: media.url } : {}),
      });
      setPosts((current) => [post, ...current]);
      setDraft('');
      setMedia(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPosting(false);
    }
  }

  async function toggleLike(postId: string) {
    try {
      const result = await api.likePost(postId);
      setPosts((current) =>
        current.map((post) =>
          post.id === postId
            ? { ...post, likedByMe: result.liked, likeCount: result.likeCount }
            : post,
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function sendComment(postId: string) {
    const body = commentDraft[postId]?.trim();
    if (!body) return;
    const parent = replyTo[postId] ?? null;
    try {
      const comment = await api.commentOnPost(postId, body, parent?.id);
      setPosts((current) =>
        current.map((post) =>
          post.id === postId
            ? {
                ...post,
                comments: [...post.comments, comment],
                commentCount: post.commentCount + 1,
              }
            : post,
        ),
      );
      setCommentDraft((current) => ({ ...current, [postId]: '' }));
      setReplyTo((current) => ({ ...current, [postId]: null }));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-ink-900">{t('feedTitle')}</h1>

      <div className="grid grid-cols-3 border-b border-ink-200">
        {TABS.map((item) => (
          <button
            key={item.id}
            onClick={() => setParams({ tab: item.id })}
            className={`relative pb-2.5 pt-1 text-sm font-medium transition ${
              tab === item.id ? 'text-saffron-600' : 'text-ink-500 hover:text-ink-800'
            }`}
          >
            {t(item.label)}
            {item.id === 'messages' && unreadTotal > 0 && (
              <span className="ml-1 rounded-full bg-coral-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {unreadTotal}
              </span>
            )}
            {tab === item.id && (
              <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-saffron-500" />
            )}
          </button>
        ))}
      </div>

      {tab === 'messages' && (
        <div className="flex items-center justify-between">
          <p className="text-[11px] text-ink-500">{t('chatPrivacyNoteFooter')}</p>
          <Link to="/calls" className="btn-quiet px-3 py-1 text-[11px]">
            {t('calls')}
          </Link>
        </div>
      )}

      {error && <p className="text-sm text-coral-400">{error}</p>}
      {loading ? (
        <Spinner />
      ) : tab === 'posts' ? (
        <div className="space-y-4">
          <div className="no-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
            <button
              onClick={() => document.getElementById('post-composer')?.focus()}
              className="contents text-left"
            >
              <RingAvatar onAdd label={t('addPost')} />
            </button>
            {circleAuthors.map((post) => (
              <RingAvatar
                key={post.author.id}
                name={post.author.displayName}
                verified={post.author.verified}
                tier={post.author.verifiedTier}
                label={post.author.displayName.split(' ')[0]}
              />
            ))}
          </div>

          <div className="card p-4">
            <div className="flex gap-3">
              <Avatar name={user?.displayName ?? 'Q'} size={38} />
              <TextArea
                label=""
                id="post-composer"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={t('postHint')}
                className="field min-h-16 resize-y"
                maxLength={2000}
              />
            </div>
            {media && (
              <div className="relative mt-2 overflow-hidden rounded-xl border border-ink-300">
                {media.kind === 'image' ? (
                  <img src={media.local} alt="" className="max-h-64 w-full object-contain" />
                ) : (
                  <video
                    src={media.local}
                    controls
                    playsInline
                    className="max-h-64 w-full bg-black"
                  />
                )}
                <button
                  onClick={() => setMedia(null)}
                  className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-xs text-white"
                  aria-label={t('remove')}
                >
                  ✕
                </button>
              </div>
            )}

            <div className="mt-2 flex items-center gap-1">
              <input
                ref={imageInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void attachFile(file);
                }}
              />
              <input
                ref={videoInput}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void attachFile(file);
                }}
              />
              <button
                onClick={() => imageInput.current?.click()}
                disabled={uploading || posting}
                className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium text-ink-500 hover:bg-ink-200 disabled:opacity-50"
              >
                <Icon name="image" size={15} /> {t('photo')}
              </button>
              <button
                onClick={() => videoInput.current?.click()}
                disabled={uploading || posting}
                className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium text-ink-500 hover:bg-ink-200 disabled:opacity-50"
              >
                <Icon name="video" size={15} /> {t('video')}
              </button>
              {uploading && <span className="text-[11px] text-saffron-600">{t('loading')}</span>}
              <span className="ml-auto text-[11px] text-ink-400">{draft.length}/2000</span>
              <button
                className="btn-primary px-4 py-1.5 text-xs"
                onClick={() => void publishPost()}
                disabled={posting || uploading || !draft.trim()}
              >
                {posting ? t('publishing') : t('publish')}
              </button>
            </div>
          </div>

          {posts.length === 0 ? (
            <EmptyState title={t('noPosts')} hint={t('noPostsHint')} />
          ) : (
            posts.map((post, index) => (
              <div key={post.id} className="space-y-4">
                <article className="card p-4">
                  <header className="flex items-center gap-2.5">
                    <Link
                      to={`/author/${post.author.id}`}
                      className="flex min-w-0 flex-1 items-center gap-2.5"
                    >
                      <Avatar name={post.author.displayName} size={38} />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1 truncate text-sm font-semibold text-ink-900">
                          {post.author.displayName}
                          {post.author.verified && (
                            <VerifiedBadge tier={post.author.verifiedTier ?? 'SILVER'} size={13} />
                          )}
                        </p>
                        <p className="text-[11px] text-ink-400">{formatWhen(post.createdAt)}</p>
                      </div>
                    </Link>
                    {post.author.id === user?.id ? (
                      <button
                        className="text-xs text-ink-400 hover:text-coral-400"
                        onClick={async () => {
                          await api.deletePost(post.id).catch(() => undefined);
                          setPosts((current) => current.filter((row) => row.id !== post.id));
                        }}
                        aria-label={t('removePost')}
                      >
                        ✕
                      </button>
                    ) : (
                      <ReportButton targetType="POST" targetId={post.id} />
                    )}
                  </header>

                  <p className="mt-3 whitespace-pre-line text-[14px] leading-relaxed text-ink-800">
                    {post.body}
                  </p>
                  {post.videoUrl && (
                    <video
                      src={post.videoUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className="mt-3 max-h-80 w-full rounded-xl bg-black"
                    />
                  )}
                  {post.imageUrl && (
                    <img
                      src={post.imageUrl}
                      alt=""
                      className="mt-3 max-h-80 w-full rounded-xl object-cover"
                    />
                  )}

                  <div className="mt-3 flex items-center gap-4 border-t border-ink-200 pt-2.5 text-xs text-ink-500">
                    <button
                      onClick={() => void toggleLike(post.id)}
                      className={`flex items-center gap-1.5 ${post.likedByMe ? 'text-coral-400' : ''}`}
                    >
                      <Icon name="heart" size={15} filled={post.likedByMe} />
                      {post.likeCount}
                    </button>
                    <span className="flex items-center gap-1.5">
                      <Icon name="comments" size={15} />
                      {post.commentCount}
                    </span>
                  </div>

                  {post.comments.length > 0 && (
                    <ul className="mt-2 space-y-1.5">
                      {post.comments.map((comment) => (
                        <li
                          key={comment.id}
                          className="flex items-start gap-2 text-[12px] text-ink-600"
                        >
                          <Avatar name={comment.author.displayName} size={22} />
                          <div className="min-w-0 flex-1">
                            <p>
                              <span className="mr-1 font-semibold text-ink-800">
                                {comment.author.displayName}
                              </span>
                              {comment.replyTo && (
                                <span className="mr-1 text-ink-400">
                                  {t('replyingTo', { name: comment.replyTo })}
                                </span>
                              )}
                              {comment.body}
                            </p>
                            <button
                              onClick={() =>
                                setReplyTo((current) => ({
                                  ...current,
                                  [post.id]: { id: comment.id, name: comment.author.displayName },
                                }))
                              }
                              className="mt-0.5 text-[10px] text-coral-500 hover:underline"
                            >
                              {t('replyAction')}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {replyTo[post.id] && (
                    <p className="mt-2 flex items-center gap-2 text-[10px] text-ink-500">
                      {t('replyingTo', { name: replyTo[post.id]!.name })}
                      <button
                        onClick={() => setReplyTo((current) => ({ ...current, [post.id]: null }))}
                        className="text-coral-500 hover:underline"
                      >
                        {t('cancel')}
                      </button>
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      value={commentDraft[post.id] ?? ''}
                      onChange={(event) =>
                        setCommentDraft((current) => ({
                          ...current,
                          [post.id]: event.target.value,
                        }))
                      }
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void sendComment(post.id);
                      }}
                      placeholder={t('commentPlaceholder')}
                      className="field !rounded-full !py-1.5 text-xs"
                      maxLength={600}
                    />
                    <button
                      className="btn-quiet px-2 py-1 text-xs"
                      onClick={() => void sendComment(post.id)}
                      disabled={!commentDraft[post.id]?.trim()}
                    >
                      {t('send')}
                    </button>
                  </div>
                </article>
                {index > 0 && (index + 1) % 4 === 0 && <AdSlot placement="home-feed" />}
              </div>
            ))
          )}
        </div>
      ) : tab === 'works' ? (
        <div className="space-y-3">
          <Link to="/write" className="btn-primary w-full py-2.5 text-sm">
            {t('writeNewStory')}
          </Link>
          {works.length === 0 ? (
            <EmptyState title={t('noWorks')} hint={t('noWorksHint')} />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {works.map((story) => (
                <Link key={story.id} to={`/write/${story.id}`} className="card overflow-hidden">
                  <div className="h-28 bg-gradient-to-br from-saffron-500/25 to-coral-500/20" />
                  <div className="p-3">
                    <p className="truncate text-sm font-semibold text-ink-900">{story.title}</p>
                    <p className="mt-0.5 text-[11px] text-ink-500">
                      {t('partsViews', { parts: story.chapterCount, views: story.readCount })}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {superfanRoom && (
            <Link
              to={`/chat/${superfanRoom.id}`}
              className="flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#0f8ea3] to-[#14b8d0] px-4 py-3.5 text-white shadow-lift"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/20">
                <Icon name="crown" size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{t('superFanRoom')}</span>
                <span className="block text-[11px] text-white/80">{t(superfanRoom.canRead ? 'superfanRoomHint' : 'superfanRoomLockedHint')}</span>
              </span>
              <Icon name="chevronRight" size={18} />
            </Link>
          )}

          <div className="card p-4">
            <button
              onClick={() => setGroupOpen(true)}
              className="flex w-full items-center gap-2 text-left text-sm font-semibold text-ink-900"
            >
              <Icon name="users" size={16} />
              {t('groupNew')}
            </button>
          </div>

          <div className="card p-4">
            <p className="text-sm font-semibold text-ink-900">{t('groupJoinByLink')}</p>
            <div className="mt-2 flex gap-2">
              <input
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value)}
                placeholder={t('groupJoinPlaceholder')}
                className="field"
              />
              <button
                onClick={() => void joinByCode()}
                disabled={groupBusy || !joinCode.trim()}
                className="btn-primary shrink-0 px-3 py-2 text-xs"
              >
                {t('groupJoin')}
              </button>
            </div>
          </div>

          <Modal open={groupOpen} title={t('groupNew')} onClose={() => setGroupOpen(false)}>
            <div className="space-y-2">
              <label className="flex items-center gap-3">
                <Avatar name={groupName || 'Q'} size={48} src={groupAvatar} />
                <span className="text-[11px] text-ink-500">{t('groupAvatar')}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="ml-auto w-28 text-[10px] text-ink-500"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadGroupAvatar(file);
                  }}
                />
              </label>
              <input
                value={groupName}
                onChange={(event) => setGroupName(event.target.value)}
                placeholder={t('groupNamePlaceholder')}
                maxLength={60}
                className="field"
              />
              <textarea
                value={groupAbout}
                onChange={(event) => setGroupAbout(event.target.value)}
                placeholder={t('groupDescription')}
                maxLength={300}
                className="field min-h-16"
              />
              <textarea
                value={groupRules}
                onChange={(event) => setGroupRules(event.target.value)}
                placeholder={t('groupRulesPlaceholder')}
                maxLength={1500}
                className="field min-h-24"
              />
              <div className="flex gap-2">
                <button
                  onClick={() => void createGroup()}
                  disabled={groupBusy || groupName.trim().length < 3}
                  className="btn-primary flex-1 py-2 text-xs"
                >
                  {t('groupCreate')}
                </button>
                <button onClick={() => setGroupOpen(false)} className="btn-ghost px-3 py-2 text-xs">
                  {t('cancel')}
                </button>
              </div>
            </div>
          </Modal>

          {canCreateCommunity && (
            <div className="card p-4">
              {communityOpen ? (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-ink-900">{t('communityNew')}</p>
                  <input
                    value={communityName}
                    onChange={(event) => setCommunityName(event.target.value)}
                    placeholder={t('communityName')}
                    maxLength={60}
                    className="field"
                  />
                  <input
                    value={communityAbout}
                    onChange={(event) => setCommunityAbout(event.target.value)}
                    placeholder={t('communityDescription')}
                    maxLength={300}
                    className="field"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => void createCommunity()}
                      disabled={communityBusy || communityName.trim().length < 3}
                      className="btn-primary flex-1 py-2 text-xs"
                    >
                      {t('communityCreate')}
                    </button>
                    <button onClick={() => setCommunityOpen(false)} className="btn-ghost px-3 py-2 text-xs">
                      {t('cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setCommunityOpen(true)}
                  className="flex w-full items-center gap-2 text-left text-sm font-semibold text-ink-900"
                >
                  <Icon name="users" size={16} />
                  {t('communityNew')}
                </button>
              )}
            </div>
          )}

          <div className="card divide-y divide-ink-200">
            {directRooms.map((room) => (
              <Link
                key={room.id}
                to={`/chat/${room.id}`}
                className="flex items-center gap-3 px-4 py-3 transition hover:bg-ink-200/50"
              >
                <Avatar name={room.name} size={44} src={room.avatarUrl} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-semibold text-ink-900">{room.name}</p>
                    {room.peer?.verified && (
                      <VerifiedBadge tier={room.peer.verifiedTier ?? 'SILVER'} size={12} />
                    )}
                    <span className="ml-auto shrink-0 text-[11px] text-ink-400">
                      {room.lastMessage ? formatWhen(room.lastMessage.createdAt) : ''}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[12px] text-ink-500">
                    {room.lastMessage
                      ? `${room.kind === 'PUBLIC' || room.kind === 'GROUP' ? `${room.lastMessage.authorName}: ` : ''}${room.lastMessage.body}`
                      : (room.description ?? t('newChat'))}
                  </p>
                </div>
                {room.unreadCount > 0 && (
                  <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-coral-500 px-1.5 text-[10px] font-bold text-white">
                    {room.unreadCount}
                  </span>
                )}
              </Link>
            ))}
            {directRooms.length === 0 && (
              <EmptyState title={t('noChats')} hint={t('noChatsHint')} />
            )}
          </div>
          <p className="px-1 text-[11px] text-ink-400">{t('chatPrivacyNote')}</p>
        </div>
      )}
    </div>
  );
}
