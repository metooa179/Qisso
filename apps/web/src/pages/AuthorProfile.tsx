import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { FollowListPage, FollowListUser, PublicProfileView, StorySummary } from '@qisso/shared';
import { Icon } from '../components/Icon';
import { StoryCard } from '../components/StoryCard';
import { Avatar, EmptyState, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { compactNumber, relativeDate, useLabelLocale } from '../lib/format';
import { usePrefs } from '../lib/prefs';

type Tab = 'stories' | 'followers' | 'following';

/**
 * Anyone's profile: what they published, who follows them and who they follow.
 * Follow edges are readable for readers too — a reader is a person worth following back.
 */
export function AuthorProfile() {
  const { id = '' } = useParams<{ id: string }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = usePrefs();
  useLabelLocale();

  const [profile, setProfile] = useState<PublicProfileView | null>(null);
  const [error, setError] = useState('');
  const requested = params.get('tab');
  const [tab, setTab] = useState<Tab>(
    requested === 'followers' || requested === 'following' ? requested : 'stories',
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setProfile(null);
    setError('');
    void api
      .userProfile(id)
      .then(setProfile)
      .catch((err) => setError(errorMessage(err)));
  }, [id]);

  /** The tab lives in the URL so "followers" lists can be linked and shared. */
  const openTab = (next: Tab) => {
    setTab(next);
    setParams(next === 'stories' ? {} : { tab: next }, { replace: true });
  };

  const toggleFollow = useCallback(async () => {
    if (!profile || busy) return;
    setBusy(true);
    try {
      const body = await api.followAuthor(profile.id);
      setProfile({ ...profile, isFollowing: body.following, followerCount: body.followerCount });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [profile, busy]);

  if (error) return <EmptyState title={t('notFoundTitle')} hint={error} />;
  if (!profile) return <Spinner />;

  const stats = [
    { id: 'stories' as Tab, label: t('tabWorks'), value: profile.storyCount },
    { id: 'followers' as Tab, label: t('followers'), value: profile.followerCount },
    { id: 'following' as Tab, label: t('following'), value: profile.followingCount },
  ];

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
      </header>

      <section
        className="relative -mx-3 overflow-hidden rounded-b-3xl px-4 pb-10 pt-5 text-white sm:-mx-5 sm:px-6"
        style={{
          backgroundColor: '#07191d',
          backgroundImage:
            'radial-gradient(130% 130% at 8% -20%, rgb(var(--accent-600) / 0.55) 0%, rgb(var(--accent-700) / 0.22) 45%, transparent 78%)',
        }}
      >
        <div className="relative flex items-center gap-4">
          <span className="block rounded-full ring-4 ring-white/25">
            <Avatar name={profile.displayName} src={profile.avatarUrl} size={84} />
          </span>
          <div className="min-w-0">
            <p className="truncate font-display text-xl font-semibold leading-tight">
              {profile.displayName}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="rounded-full bg-white/15 px-2 py-0.5">
                {profile.role === 'ADMIN'
                  ? t('roleAdmin')
                  : profile.role === 'WRITER'
                    ? t('roleWriter')
                    : t('roleReader')}
              </span>
              {profile.writerBadge && (
                <span className="inline-flex items-center gap-1 rounded-full bg-gold-500/25 px-2 py-0.5 text-gold-400">
                  <Icon name="crown" size={10} />
                  {t('writerBatch')}
                </span>
              )}
            </div>
            <p className="mt-2 text-[11px] text-white/65">
              {t('joinedOn', { date: relativeDate(profile.joinedAt) })}
            </p>
          </div>
        </div>

        {!profile.isSelf && user && (
          <button
            onClick={() => void toggleFollow()}
            disabled={busy}
            className={`mt-4 w-full rounded-full py-2.5 text-sm font-semibold transition disabled:opacity-60 ${
              profile.isFollowing
                ? 'border border-white/40 text-white hover:bg-white/10'
                : 'bg-saffron-500 text-night-950 hover:brightness-105'
            }`}
          >
            {profile.isFollowing ? t('following') : `+ ${t('follow')}`}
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
      </section>

      <section className="relative z-10 -mt-8 grid grid-cols-3 divide-x divide-ink-300 rounded-2xl border border-ink-200 bg-ink-100 shadow-card">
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
        {t('readsCount', { count: compactNumber(profile.totalReads) })}
      </p>

      <nav className="mt-4 flex border-b border-ink-200">
        {(
          [
            { id: 'stories' as Tab, label: t('tabWorks') },
            { id: 'followers' as Tab, label: t('followers') },
            { id: 'following' as Tab, label: t('following') },
          ]
        ).map((item) => (
          <button
            key={item.id}
            onClick={() => openTab(item.id)}
            className={`relative flex-1 pb-2.5 pt-1 text-sm font-medium transition ${
              tab === item.id ? 'text-saffron-600' : 'text-ink-500 hover:text-ink-800'
            }`}
            aria-current={tab === item.id ? 'page' : undefined}
          >
            {item.label}
            {tab === item.id && (
              <span className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-saffron-500" />
            )}
          </button>
        ))}
      </nav>

      <div className="mt-4">
        {tab === 'stories' && <ProfileStories userId={id} empty={profile.storyCount === 0} />}
        {/* The count is the key: following the person refetches their follower list. */}
        {tab === 'followers' && (
          <PeopleList
            key={`followers-${profile.followerCount}`}
            mode="followers"
            userId={id}
            viewerId={user?.id}
          />
        )}
        {tab === 'following' && (
          <PeopleList key="following" mode="following" userId={id} viewerId={user?.id} />
        )}
      </div>
    </div>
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
      const body = await api.followAuthor(person.id);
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
