import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { WRITER_BADGE, roleLabel } from '@qisso/shared';
import type { MyProfileView, PostView, StorySummary, SupporterView } from '@qisso/shared';
import { Cover } from '../components/Cover';
import { Icon, type IconName } from '../components/Icon';
import { Avatar, EmptyState, Modal, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { coinRupees, compactNumber, relativeDate } from '../lib/format';
import { usePrefs } from '../lib/prefs';

type LibraryRow = StorySummary & { lastChapter: { index: number; title: string }; lastReadAt: string };
type Tab = 'works' | 'posts' | 'library';

const WEEKLY_GOAL = 3;

export function Profile() {
  const { user, loading, refresh } = useAuth();
  const { t, locale } = usePrefs();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);

  const [profile, setProfile] = useState<MyProfileView | null>(null);
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [posts, setPosts] = useState<PostView[]>([]);
  const [library, setLibrary] = useState<LibraryRow[]>([]);
  const [supporters, setSupporters] = useState<SupporterView[] | null>(null);
  const [tab, setTab] = useState<Tab>('works');
  const [sheet, setSheet] = useState<'supporters' | 'challenge' | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    void api.myProfile().then(setProfile).catch(() => setProfile(null));
    void api.myStories().then(setStories).catch(() => setStories([]));
    void api
      .posts(20, user.id)
      .then(setPosts)
      .catch(() => setPosts([]));
    void api
      .library()
      .then((rows) => setLibrary(rows as LibraryRow[]))
      .catch(() => setLibrary([]));
  }, [user]);

  if (loading) return <Spinner />;
  if (!user) {
    return (
      <EmptyState
        title={t('profileSignIn')}
        action={
          <Link to="/login" className="btn-primary mt-2">
            {t('signIn')}
          </Link>
        }
      />
    );
  }

  const isWriter = user.role !== 'READER';
  const published = stories.filter((story) => story.status === 'PUBLISHED');
  const best = [...published].sort((a, b) => b.readCount - a.readCount).slice(0, 8);
  const readsLine = isWriter
    ? t('readsCount', { count: compactNumber(profile?.totalReads ?? 0) })
    : t('storiesReadCount', { count: compactNumber(profile?.readStoryCount ?? 0) });
  const weekReads = profile?.weekReads ?? 0;

  async function openSupporters() {
    setSheet('supporters');
    if (!supporters) {
      const rows = await api.mySupporters().catch(() => [] as SupporterView[]);
      setSupporters(rows);
    }
  }

  async function shareApp() {
    const url = window.location.origin;
    const payload = { title: 'Qisso', text: t('shareAppText'), url };
    try {
      if (navigator.share) {
        await navigator.share(payload);
        return;
      }
      await navigator.clipboard.writeText(url);
      setNotice(t('copyInvite'));
    } catch {
      setNotice(t('shareFailed'));
    }
  }

  async function uploadAvatar(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setNotice('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('read_failed'));
        reader.readAsDataURL(file);
      });
      const upload = await api.uploadMedia(dataUrl);
      await api.updateProfile({ avatarUrl: upload.url });
      await refresh();
      setNotice(t('avatarUpdated'));
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <header className="-mx-3 flex items-center gap-1 px-3 pb-2 sm:-mx-5 sm:px-5">
        <button onClick={() => navigate(-1)} className="btn-quiet -ml-2 px-2" aria-label={t('back')}>
          <Icon name="arrowLeft" size={18} />
        </button>
        <h1 className="min-w-0 flex-1 truncate font-display text-lg font-semibold text-ink-900">
          {user.displayName}
        </h1>
        {user.verifiedTier && <VerifiedBadge tier={user.verifiedTier} size={18} />}
        <button onClick={shareApp} className="btn-quiet px-2" aria-label={t('shareProfile')}>
          <Icon name="share" size={18} />
        </button>
        <button onClick={() => navigate('/settings')} className="btn-quiet px-2" aria-label={t('settingsLabel')}>
          <Icon name="settings" size={18} />
        </button>
      </header>

      {notice && (
        <p className="mb-2 rounded-xl border border-saffron-500/40 bg-saffron-500/10 px-3 py-2 text-xs text-saffron-600">
          {notice}
        </p>
      )}

      <section className="relative -mx-3 overflow-hidden rounded-b-3xl text-white sm:-mx-5">
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            backgroundColor: '#07191d',
            backgroundImage: user.coverUrl
              ? `linear-gradient(180deg, rgb(7 25 29 / 0.15) 0%, rgb(7 25 29 / 0.85) 100%), url(${user.coverUrl})`
              : 'radial-gradient(130% 130% at 8% -20%, rgb(var(--accent-600) / 0.55) 0%, rgb(var(--accent-700) / 0.22) 45%, transparent 78%)',
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        />
        <div className="relative px-4 pb-10 pt-14 sm:px-6">
          <Link
            to="/profile/edit"
            className="absolute right-4 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-black/65 sm:right-6"
          >
            <Icon name="edit" size={12} />
            {t('editProfile')}
          </Link>
          <div className="flex items-center gap-4">
            <div className="relative">
              <span className="block rounded-full ring-4 ring-white/25">
                <Avatar name={user.displayName} src={user.avatarUrl} size={84} />
              </span>
              <button
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                className="absolute -bottom-1 -left-1 grid h-7 w-7 place-items-center rounded-full border border-white/30 bg-black/60 text-white transition hover:bg-black/80 disabled:opacity-50"
                aria-label={t('changePhoto')}
              >
                <Icon name="camera" size={13} />
              </button>
              {user.verified && (
                <span className="absolute -bottom-1 -right-1 rounded-full bg-white/90 p-0.5">
                  <VerifiedBadge tier={user.verifiedTier ?? 'SILVER'} size={16} />
                </span>
              )}
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={uploadAvatar} />
            </div>
            <div className="min-w-0">
              <p className="truncate font-display text-xl font-semibold leading-tight">
                {user.displayName}
              </p>
              {user.username && (
                <p className="truncate text-sm text-white/70">@{user.username}</p>
              )}
              <p className="mt-1 text-sm text-white/75">{readsLine}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="rounded-full bg-white/15 px-2 py-0.5">
                  {roleLabel(locale, user.role)}
                </span>
                {user.profileVisibility === 'PRIVATE' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5">
                    <Icon name="lock" size={10} />
                    {t('privateAccount')}
                  </span>
                )}
                {profile?.membership.tier && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-gold-500/25 px-2 py-0.5 text-gold-400">
                    <Icon name="diamond" size={10} />
                    {profile.membership.tier}
                  </span>
                )}
              </div>
            </div>
          </div>

        {user.bio && (
          <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-white/85">{user.bio}</p>
        )}
        <p className="mt-2 text-[11px] text-white/65">
          {t('joinedOn', { date: relativeDate(user.createdAt) })}
        </p>
        </div>
      </section>

      <section className="relative z-10 -mt-8 grid grid-cols-2 divide-x divide-ink-300 rounded-2xl border border-ink-200 bg-ink-100 shadow-card">
        <Link to={`/author/${user.id}?tab=followers`} className="px-3 py-3.5 text-center">
          <p className="font-display text-xl font-semibold text-ink-900">
            {compactNumber(profile?.followerCount ?? 0)}
          </p>
          <p className="mt-0.5 text-[11px] text-ink-500">{t('followers')}</p>
        </Link>
        <Link to={`/author/${user.id}?tab=following`} className="px-3 py-3.5 text-center">
          <p className="font-display text-xl font-semibold text-ink-900">
            {compactNumber(profile?.followingCount ?? 0)}
          </p>
          <p className="mt-0.5 text-[11px] text-ink-500">{t('following')}</p>
        </Link>
      </section>

      {isWriter && profile?.writerStanding && (
        <section
          className={`mt-4 rounded-2xl border p-3.5 ${
            profile.writerStanding.writerBadge
              ? 'border-gold-500/40 bg-gold-500/10'
              : 'border-ink-200 bg-ink-100'
          }`}
        >
          <div className="flex items-center gap-2">
            <Icon name="crown" size={15} className="text-gold-500" />
            <p className="flex-1 text-sm font-semibold text-ink-900">{t('writerBatch')}</p>
            {profile.writerStanding.writerBadge && (
              <span className="rounded-full bg-gold-500 px-2 py-0.5 text-[10px] font-bold text-night-950">
                ✓
              </span>
            )}
          </div>
          <p className="mt-1.5 text-[11px] text-ink-600">
            {profile.writerStanding.writerBadge
              ? t('writerBatchEarned')
              : t('writerBatchProgress', {
                  followers: profile.writerStanding.followers,
                  minFollowers: WRITER_BADGE.minFollowers,
                  views: profile.writerStanding.views,
                  minViews: WRITER_BADGE.minViews,
                })}
          </p>
          {!profile.writerStanding.writerBadge && (
            <p className="mt-1 text-[11px] text-ink-500">{t('writerBatchRule')}</p>
          )}
        </section>
      )}

      <section className="mt-4 overflow-hidden rounded-2xl border border-ink-200 bg-ink-100">
        <MenuRow
          icon="coin"
          tint="gold"
          label={t('myEarnings')}
          value={coinRupees(profile?.lifetimeEarned ?? 0)}
          onClick={() => navigate('/wallet')}
        />
        <MenuRow
          icon="calendar"
          tint="accent"
          label={t('activeSubscription')}
          value={
            profile?.membership.tier
              ? t('daysLeft', {
                  tier: profile.membership.tier,
                  days: profile.membership.daysRemaining ?? 0,
                })
              : t('none')
          }
          onClick={() => navigate('/membership')}
        />
        <MenuRow
          icon="star"
          tint="accent"
          label={t('viewSupporters')}
          value={profile?.supportCoins ? coinRupees(profile.supportCoins) : undefined}
          onClick={() => void openSupporters()}
        />
        <MenuRow
          icon="fire"
          tint="coral"
          label={t('readingChallenge')}
          value={`${weekReads}/${WEEKLY_GOAL}`}
          onClick={() => setSheet('challenge')}
        />
        <MenuRow
          icon="gift"
          tint="coral"
          label={t('shareQisso')}
          onClick={() => void shareApp()}
        />
      </section>

      <nav className="mt-5 flex border-b border-ink-200">
        {[
          { id: 'works' as Tab, label: t('tabWorks') },
          { id: 'posts' as Tab, label: t('tabPosts') },
          { id: 'library' as Tab, label: t('tabLibrary') },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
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

      {tab === 'works' && (
        <div className="mt-4 space-y-4">
          {published.length === 0 ? (
            <EmptyState
              title={t('noPublished')}
              hint={t('noPublishedHint')}
              action={
                <Link to="/write" className="btn-primary mt-2">
                  {t('startWriting')}
                </Link>
              }
            />
          ) : (
            <>
              <div>
                <h2 className="mb-2.5 font-display text-base font-semibold text-ink-900">
                  {t('topWorks')}
                </h2>
                <div className="no-scrollbar -mx-3 flex gap-3 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
                  {best.map((story) => (
                    <Link key={story.id} to={`/story/${story.slug}`} className="w-[112px] shrink-0">
                      <div className="relative">
                        <Cover story={story} size="sm" />
                        {story.chapterCount > story.freeChapterCount && (
                          <span className="absolute left-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-black/55 text-gold-400">
                            <Icon name="diamond" size={12} />
                          </span>
                        )}
                        <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-md bg-saffron-500 px-1.5 py-0.5 text-[10px] font-bold text-night-950">
                          {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'}
                          <Icon name="star" size={8} filled />
                        </span>
                        <span className="absolute inset-x-0 bottom-0 inline-flex items-center gap-1 bg-black/65 px-1.5 py-1 text-[10px] font-medium text-white">
                          <Icon name="book" size={9} />
                          {t('partsCount', { count: story.chapterCount })}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-[11px] font-medium leading-snug text-ink-800">
                        {story.title}
                      </p>
                    </Link>
                  ))}
                </div>
              </div>

              <div>
                <h2 className="mb-2 font-display text-base font-semibold text-ink-900">{t('allWorks')}</h2>
                <div className="space-y-2">
                  {stories.map((story) => (
                    <Link
                      key={story.id}
                      to={story.status === 'PUBLISHED' ? `/story/${story.slug}` : `/write/${story.id}`}
                      className="flex items-center gap-3 rounded-2xl border border-ink-200 bg-ink-100 p-2.5 transition hover:border-ink-300"
                    >
                      <Cover story={story} size="sm" thumbnail className="w-[44px] shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-1 text-sm font-semibold text-ink-900">{story.title}</p>
                        <p className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-500">
                          <span>{t('partsCount', { count: story.chapterCount })}</span>
                          <span className="inline-flex items-center gap-0.5">
                            <Icon name="eye" size={10} />
                            {compactNumber(story.readCount)}
                          </span>
                          <span
                            className={
                              story.status === 'PUBLISHED' ? 'text-emerald-400' : 'text-ink-400'
                            }
                          >
                            {story.status === 'PUBLISHED' ? t('published') : t('draft')}
                          </span>
                        </p>
                      </div>
                      <Icon name="chevronRight" size={14} className="shrink-0 text-ink-400" />
                    </Link>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'posts' && (
        <div className="mt-4 space-y-2">
          {posts.length === 0 ? (
            <EmptyState
              title={t('noPosts')}
              hint={t('noPostsHintProfile')}
              action={
                <Link to="/feed" className="btn-primary mt-2">
                  {t('writePost')}
                </Link>
              }
            />
          ) : (
            posts.map((post) => (
              <article key={post.id} className="rounded-2xl border border-ink-200 bg-ink-100 p-3.5">
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-800">{post.body}</p>
                <div className="mt-2 flex items-center gap-3 text-[11px] text-ink-500">
                  <span>{relativeDate(post.createdAt)}</span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="heart" size={11} filled={post.likedByMe} className="text-coral-500" />
                    {post.likeCount}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="comments" size={11} />
                    {post.commentCount}
                  </span>
                  <Link to="/feed" className="ml-auto text-saffron-600">
                    {t('seeInFeed')}
                  </Link>
                </div>
              </article>
            ))
          )}
        </div>
      )}

      {tab === 'library' && (
        <div className="mt-4 space-y-2">
          {library.length === 0 ? (
            <EmptyState
              title={t('libraryEmptyProfile')}
              hint={t('libraryEmptyProfileHint')}
              action={
                <Link to="/" className="btn-primary mt-2">
                  {t('findStories')}
                </Link>
              }
            />
          ) : (
            library.map((story) => (
              <Link
                key={story.id}
                to={`/read/${story.id}/${story.lastChapter.index}`}
                className="flex items-center gap-3 rounded-2xl border border-ink-200 bg-ink-100 p-2.5 transition hover:border-ink-300"
              >
                <Cover story={story} size="sm" thumbnail className="w-[44px] shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-1 text-sm font-semibold text-ink-900">{story.title}</p>
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-ink-500">
                    {t('chapter')} {story.lastChapter.index} · {story.lastChapter.title}
                  </p>
                  <p className="text-[10px] text-ink-400">
                    {t('readBadge')} · {relativeDate(story.lastReadAt)}
                  </p>
                </div>
                <Icon name="chevronRight" size={14} className="shrink-0 text-ink-400" />
              </Link>
            ))
          )}
        </div>
      )}

      <Modal open={sheet === 'supporters'} title={t('supportersTitle')} onClose={() => setSheet(null)}>
        {!supporters ? (
          <Spinner />
        ) : supporters.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-500">
            {t('noSupporters')}
          </p>
        ) : (
          <ul className="space-y-1">
            {supporters.map((supporter) => (
              <li key={supporter.userId} className="flex items-center gap-3 rounded-xl px-1 py-2">
                <Avatar name={supporter.displayName} src={supporter.avatarUrl} size={34} />
                <span className="min-w-0 flex-1 truncate text-sm text-ink-800">
                  {supporter.displayName}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-gold-400">
                  <Icon name="coin" size={12} />
                  {supporter.coins}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <Modal open={sheet === 'challenge'} title={t('readingChallenge')} onClose={() => setSheet(null)}>
        <p className="text-sm text-ink-600">
          {t('challengeGoal', { goal: WEEKLY_GOAL })}
        </p>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-ink-200">
          <span
            className="block h-full rounded-full bg-saffron-500 transition-all"
            style={{ width: `${Math.min(100, (weekReads / WEEKLY_GOAL) * 100)}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-ink-500">
          {t('challengeProgress', { read: weekReads, goal: WEEKLY_GOAL })}
          {weekReads >= WEEKLY_GOAL ? t('challengeDone') : ''}
        </p>
        <Link to="/" className="btn-primary mt-5 w-full" onClick={() => setSheet(null)}>
          {t('keepReading')}
        </Link>
      </Modal>
    </div>
  );
}

function MenuRow({
  icon,
  tint,
  label,
  value,
  onClick,
}: {
  icon: IconName;
  tint: 'gold' | 'accent' | 'coral';
  label: string;
  value?: string;
  onClick: () => void;
}) {
  const tintClass = {
    gold: 'bg-gold-500/20 text-gold-400',
    accent: 'bg-saffron-500/20 text-saffron-600',
    coral: 'bg-coral-500/20 text-coral-400',
  }[tint];

  return (
    <button onClick={onClick} className="row w-full text-left transition hover:bg-ink-200/40">
      <span className="flex min-w-0 items-center gap-3">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${tintClass}`}>
          <Icon name={icon} size={15} />
        </span>
        <span className="truncate text-sm text-ink-800">{label}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-ink-600">
        {value}
        <Icon name="chevronRight" size={14} className="text-ink-400" />
      </span>
    </button>
  );
}
