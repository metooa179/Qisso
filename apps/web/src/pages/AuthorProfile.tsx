import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { roleLabel } from '@qisso/shared';
import type {
  FollowListPage,
  FollowListUser,
  PostView,
  PublicProfileView,
  StorySummary,
} from '@qisso/shared';
import { Icon } from '../components/Icon';
import { StoryCard } from '../components/StoryCard';
import { Avatar, EmptyState, Modal, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { compactNumber, relativeDate, useLabelLocale } from '../lib/format';
import { usePrefs } from '../lib/prefs';

type Tab = 'stories' | 'posts' | 'followers' | 'following';

/** ISO country code to its flag emoji; the profile only shows the country. */
function countryFlag(code: string | null): string {
  if (!code || code.length !== 2) return '';
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/**
 * Anyone's profile: what they published, who follows them and who they follow.
 * Follow edges are readable for readers too — a reader is a person worth following back.
 */
export function AuthorProfile() {
  const { id = '' } = useParams<{ id: string }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t, locale } = usePrefs();
  useLabelLocale();

  const [profile, setProfile] = useState<PublicProfileView | null>(null);
  const [error, setError] = useState('');
  const requested = params.get('tab');
  const [tab, setTab] = useState<Tab>(
    requested === 'followers' || requested === 'following' || requested === 'posts'
      ? requested
      : 'stories',
  );
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<'report' | 'block' | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(
    () =>
      api
        .userProfile(id)
        .then(setProfile)
        .catch((err) => setError(errorMessage(err))),
    [id],
  );

  useEffect(() => {
    setProfile(null);
    setError('');
    setNotice('');
    void load();
  }, [load]);

  /** The tab lives in the URL so "followers" lists can be linked and shared. */
  const openTab = (next: Tab) => {
    setTab(next);
    setParams(next === 'stories' ? {} : { tab: next }, { replace: true });
  };

  /**
   * One button covers follow, unfollow and "ask to follow": the server answers
   * with whichever of the three actually happened.
   */
  const toggleFollow = useCallback(async () => {
    if (!profile || busy) return;
    setBusy(true);
    try {
      const body = await api.followUser(profile.id);
      setProfile({
        ...profile,
        isFollowing: body.following,
        isRequested: body.requested,
        followerCount: body.followerCount,
      });
      setNotice(body.requested ? t('requestSent') : '');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [profile, busy, t]);

  const block = async () => {
    if (!profile || busy) return;
    setBusy(true);
    try {
      await api.blockUser(profile.id);
      setMenu(null);
      navigate(-1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const report = async (reason: string) => {
    if (!profile || busy) return;
    setBusy(true);
    try {
      await api.reportProfile(profile.id, reason);
      setMenu(null);
      setNotice(t('reportSent'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <EmptyState title={t('notFoundTitle')} hint={error} />;
  if (!profile) return <Spinner />;

  const stats: Array<{ id: Tab; label: string; value: number }> = [
    { id: 'stories', label: t('tabWorks'), value: profile.storyCount },
    ...(profile.canViewContent ? [{ id: 'posts' as Tab, label: t('tabPosts'), value: profile.postCount }] : []),
    { id: 'followers', label: t('followers'), value: profile.followerCount },
    { id: 'following', label: t('following'), value: profile.followingCount },
  ];

  const tabs: Tab[] = profile.canViewContent
    ? ['stories', 'posts', 'followers', 'following']
    : ['stories'];

  return (
    <div className="mx-auto max-w-2xl">
      <header className="-mx-3 flex items-center gap-1 px-3 pb-2 sm:-mx-5 sm:px-5">
        <button onClick={() => navigate(-1)} className="btn-quiet -ml-2 px-2" aria-label={t('back')}>
          <Icon name="arrowLeft" size={18} />
        </button>
        <h1 className="min-w-0 flex-1 truncate font-display text-lg font-semibold text-ink-900">
          {profile.displayName}
        </h1>
        {profile.verified && <VerifiedBadge tier={profile.verifiedTier ?? 'SILVER'} size={18} />}
        {!profile.isSelf && user && (
          <>
            <button
              onClick={() => setMenu('report')}
              className="btn-quiet px-2"
              aria-label={t('reportProfile')}
            >
              <Icon name="alert" size={18} />
            </button>
            <button
              onClick={() => setMenu('block')}
              className="btn-quiet px-2"
              aria-label={t('block')}
            >
              <Icon name="shield" size={18} />
            </button>
          </>
        )}
      </header>

      <section className="relative -mx-3 overflow-hidden rounded-b-3xl text-white sm:-mx-5">
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            backgroundColor: '#07191d',
            backgroundImage: profile.coverUrl
              ? `linear-gradient(180deg, rgb(7 25 29 / 0.15) 0%, rgb(7 25 29 / 0.85) 100%), url(${profile.coverUrl})`
              : 'radial-gradient(130% 130% at 8% -20%, rgb(var(--accent-600) / 0.55) 0%, rgb(var(--accent-700) / 0.22) 45%, transparent 78%)',
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        />
        <div className="relative px-4 pb-10 pt-16 sm:px-6">
          <div className="flex items-end gap-4">
            <span className="block rounded-full ring-4 ring-white/25">
              <Avatar name={profile.displayName} src={profile.avatarUrl} size={84} />
            </span>
            <div className="min-w-0 flex-1 pb-1">
              <p className="truncate font-display text-xl font-semibold leading-tight">
                {profile.displayName}
              </p>
              {profile.username && (
                <p className="truncate text-sm text-white/70">@{profile.username}</p>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded-full bg-white/15 px-2 py-0.5">
              {roleLabel(locale, profile.role)}
            </span>
            {profile.writerBadge && (
              <span className="inline-flex items-center gap-1 rounded-full bg-gold-500/25 px-2 py-0.5 text-gold-400">
                <Icon name="crown" size={10} />
                {t('writerBatch')}
              </span>
            )}
            {profile.profileVisibility === 'PRIVATE' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5">
                <Icon name="lock" size={10} />
                {t('privateAccount')}
              </span>
            )}
            {profile.country && (
              <span className="rounded-full bg-white/15 px-2 py-0.5">
                {countryFlag(profile.country)} {profile.country}
              </span>
            )}
          </div>

          {profile.bio && (
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-white/85">
              {profile.bio}
            </p>
          )}

          <p className="mt-2 text-[11px] text-white/65">
            {t('joinedOn', { date: relativeDate(profile.joinedAt) })}
          </p>

          {!profile.isSelf && user && (
            <button
              onClick={() => void toggleFollow()}
              disabled={busy}
              className={`mt-4 w-full rounded-full py-2.5 text-sm font-semibold transition disabled:opacity-60 ${
                profile.isFollowing
                  ? 'border border-white/40 text-white hover:bg-white/10'
                  : profile.isRequested
                    ? 'border border-white/40 text-white/80 hover:bg-white/10'
                    : 'bg-saffron-500 text-night-950 hover:brightness-105'
              }`}
            >
              {profile.isFollowing
                ? t('following')
                : profile.isRequested
                  ? t('requested')
                  : profile.profileVisibility === 'PRIVATE'
                    ? t('requestFollow')
                    : `+ ${t('follow')}`}
            </button>
          )}
          {profile.isSelf && (
            <Link
              to="/profile"
              className="mt-4 block rounded-full border border-white/40 py-2.5 text-center text-sm font-semibold text-white hover:bg-white/10"
            >
              {t('profile')}
            </Link>
          )}
        </div>
      </section>

      {notice && (
        <p className="mt-3 rounded-xl border border-saffron-500/40 bg-saffron-500/10 px-3 py-2 text-xs text-saffron-600">
          {notice}
        </p>
      )}

      <section
        className={`relative z-10 -mt-8 grid divide-x divide-ink-300 rounded-2xl border border-ink-200 bg-ink-100 shadow-card ${
          stats.length === 4 ? 'grid-cols-4' : 'grid-cols-3'
        }`}
      >
        {stats.map((stat) => (
          <button
            key={stat.id}
            onClick={() => openTab(stat.id)}
            className="px-2 py-3.5 text-center transition hover:bg-ink-200/50"
            aria-pressed={tab === stat.id}
          >
            <p className="font-display text-xl font-semibold text-ink-900">
              {compactNumber(stat.value)}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-500">{stat.label}</p>
          </button>
        ))}
      </section>

      <p className="mt-3 text-center text-[11px] text-ink-500">
        {t('readsCount', { count: compactNumber(profile.totalReads) })} ·{' '}
        {t('likesCount', { count: compactNumber(profile.totalLikes) })}
      </p>

      <nav className="mt-4 flex border-b border-ink-200">
        {tabs.map((item) => (
          <button
            key={item}
            onClick={() => openTab(item)}
            className={`relative flex-1 pb-2.5 pt-1 text-sm font-medium transition ${
              tab === item ? 'text-saffron-600' : 'text-ink-500 hover:text-ink-800'
            }`}
            aria-current={tab === item ? 'page' : undefined}
          >
            {item === 'stories'
              ? t('tabWorks')
              : item === 'posts'
                ? t('tabPosts')
                : item === 'followers'
                  ? t('followers')
                  : t('following')}
            {tab === item && (
              <span className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-saffron-500" />
            )}
          </button>
        ))}
      </nav>

      <div className="mt-4">
        {!profile.canViewContent && (
          <div className="rounded-2xl border border-ink-200 bg-ink-100 px-4 py-8 text-center">
            <Icon name="lock" size={22} className="mx-auto text-ink-400" />
            <p className="mt-2 font-display text-base font-semibold text-ink-900">
              {t('profilePrivate')}
            </p>
            <p className="mt-1 text-xs text-ink-500">{t('privateProfileHint')}</p>
            {profile.isRequested && (
              <p className="mt-2 text-xs font-medium text-saffron-600">{t('requested')}</p>
            )}
          </div>
        )}
        {profile.canViewContent && tab === 'stories' && (
          <ProfileStories userId={id} empty={profile.storyCount === 0} />
        )}
        {profile.canViewContent && tab === 'posts' && (
          <ProfilePosts userId={id} empty={profile.postCount === 0} />
        )}
        {/* The count is the key: following the person refetches their follower list. */}
        {profile.canViewContent && tab === 'followers' && (
          <PeopleList
            key={`followers-${profile.followerCount}`}
            mode="followers"
            userId={id}
            viewerId={user?.id}
          />
        )}
        {profile.canViewContent && tab === 'following' && (
          <PeopleList key="following" mode="following" userId={id} viewerId={user?.id} />
        )}
      </div>

      {menu === 'report' && (
        <Modal open title={t('reportProfile')} onClose={() => setMenu(null)}>
          <p className="mb-2 text-xs text-ink-500">{t('reportReason')}</p>
          <div className="space-y-2">
            {(
              [
                ['ABUSE', t('reportReasonAbuse')],
                ['SPAM', t('reportReasonSpam')],
                ['ADULT', t('reportReasonAdult')],
                ['COPYRIGHT', t('reportReasonCopyright')],
                ['OTHER', t('reportReasonOther')],
              ] as const
            ).map(([reason, label]) => (
              <button
                key={reason}
                onClick={() => void report(reason)}
                disabled={busy}
                className="w-full rounded-xl border border-ink-200 px-3 py-2.5 text-left text-sm text-ink-800 transition hover:bg-ink-200/60 disabled:opacity-60"
              >
                {label}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {menu === 'block' && (
        <Modal open title={t('block')} onClose={() => setMenu(null)}>
          <p className="text-sm text-ink-700">{t('blockConfirm')}</p>
          <div className="mt-4 flex gap-2">
            <button onClick={() => setMenu(null)} className="btn-quiet flex-1 py-2.5">
              {t('cancel')}
            </button>
            <button
              onClick={() => void block()}
              disabled={busy}
              className="flex-1 rounded-full bg-coral-500 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {t('block')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** The social timeline lives on the profile, not only in the feed. */
function ProfilePosts({ userId, empty }: { userId: string; empty: boolean }) {
  const { t } = usePrefs();
  useLabelLocale();
  const [posts, setPosts] = useState<PostView[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void api
      .posts(20, userId)
      .then((rows) => !cancelled && setPosts(rows))
      .catch(() => undefined)
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (loading) return <Spinner />;
  if (posts.length === 0 && empty) {
    return <EmptyState title={t('noPostsYet')} hint={t('privateFollowerHint')} />;
  }

  return (
    <ul className="space-y-3">
      {posts.map((post) => (
        <li key={post.id} className="rounded-2xl border border-ink-200 bg-ink-100 p-3.5">
          <p className="whitespace-pre-line text-sm leading-relaxed text-ink-800">{post.body}</p>
          {post.imageUrl && (
            <img
              src={post.imageUrl}
              alt=""
              loading="lazy"
              className="mt-2 w-full rounded-xl object-cover"
            />
          )}
          <p className="mt-2 text-[11px] text-ink-500">
            {relativeDate(post.createdAt)} · {t('likesCount', { count: post.likeCount })} ·{' '}
            {t('comments')} {post.commentCount}
          </p>
        </li>
      ))}
    </ul>
  );
}

function ProfileStories({ userId, empty }: { userId: string; empty: boolean }) {
  const { t } = usePrefs();
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void api
      .userStories(userId, { limit: 18 })
      .then((page) => {
        if (cancelled) return;
        setStories(page.items);
        setCursor(page.nextCursor);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const loadMore = async () => {
    if (!cursor || busy) return;
    setBusy(true);
    try {
      const page = await api.userStories(userId, { cursor, limit: 18 });
      setStories((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Spinner />;
  if (stories.length === 0 && empty) {
    return <EmptyState title={t('noStoriesYet')} hint={t('noStoriesYetHint')} />;
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3">
        {stories.map((story) => (
          <StoryCard key={story.id} story={story} />
        ))}
      </div>
      {cursor && (
        <button onClick={() => void loadMore()} disabled={busy} className="btn-quiet w-full py-2">
          {t('seeAll')}
        </button>
      )}
    </div>
  );
}

function PeopleList({
  mode,
  userId,
  viewerId,
}: {
  mode: 'followers' | 'following';
  userId: string;
  viewerId?: string;
}) {
  const { t } = usePrefs();
  useLabelLocale();
  const [rows, setRows] = useState<FollowListUser[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  // Bound through a closure: `api.userFollowers` loses `this` if passed around.
  const load = useCallback(
    (next?: string): Promise<FollowListPage> =>
      mode === 'followers'
        ? api.userFollowers(userId, { cursor: next, limit: 20 })
        : api.userFollowing(userId, { cursor: next, limit: 20 }),
    [mode, userId],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void load()
      .then((page) => {
        if (cancelled) return;
        setRows(page.items);
        setCursor(page.nextCursor);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [load]);

  const loadMore = async () => {
    if (!cursor) return;
    const page = await load(cursor).catch(() => null);
    if (page) {
      setRows((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    }
  };

  const toggle = async (person: FollowListUser) => {
    if (busy) return;
    setBusy(person.id);
    try {
      const body = await api.followUser(person.id);
      setRows((current) =>
        current.map((row) => (row.id === person.id ? { ...row, isFollowing: body.following } : row)),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  if (loading) return <Spinner />;

  return (
    <div className="space-y-3">
      {error && <p className="text-xs text-coral-400">{error}</p>}
      {rows.length === 0 ? (
        <EmptyState
          title={mode === 'followers' ? t('noFollowersYet') : t('noFollowingYet')}
          hint={t('followListHint')}
        />
      ) : (
        <>
          <ul className="overflow-hidden rounded-2xl border border-ink-200 bg-ink-100">
            {rows.map((person) => (
              <li
                key={person.id}
                className="flex items-center gap-3 border-b border-ink-200 px-3 py-2.5 last:border-0"
              >
                <Link to={`/author/${person.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar name={person.displayName} src={person.avatarUrl} size={38} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 truncate text-sm font-semibold text-ink-900">
                      {person.displayName}
                      {person.verified && (
                        <VerifiedBadge tier={person.verifiedTier ?? 'SILVER'} size={12} />
                      )}
                    </span>
                    <span className="block truncate text-[11px] text-ink-500">
                      {compactNumber(person.followerCount)} {t('followers', { count: person.followerCount })}
                      {person.storyCount > 0
                        ? ` · ${compactNumber(person.storyCount)} ${t('tabWorks')}`
                        : ''}
                    </span>
                  </span>
                </Link>
                {person.id !== viewerId && person.id !== userId && (
                  <button
                    onClick={() => void toggle(person)}
                    disabled={busy === person.id}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-60 ${
                      person.isFollowing
                        ? 'border border-ink-300 text-ink-700'
                        : 'bg-saffron-500 text-night-950'
                    }`}
                  >
                    {person.isFollowing ? t('following') : t('follow')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {cursor && (
            <button onClick={() => void loadMore()} className="btn-quiet w-full py-2">
              {t('seeAll')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
