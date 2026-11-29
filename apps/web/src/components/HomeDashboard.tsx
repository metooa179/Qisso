import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  HOME_SECTIONS_ALWAYS_ON,
  type AuthorCardView,
  type HomeFeedView,
  type HomeSectionId,
  type StorySummary,
} from '@qisso/shared';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { categoryLabel, compactNumber, relativeDate } from '../lib/format';
import { useContentLanguages } from '../lib/languages';
import { useShelves } from '../lib/categories';
import { usePrefs } from '../lib/prefs';
import { Cover } from './Cover';
import { Icon } from './Icon';
import { StoryCard, StoryRow } from './StoryCard';
import { Avatar, Button, EmptyState, Modal, Spinner } from './UI';
import { VerifiedBadge } from './VerifiedBadge';

/** Titles live in the dictionary; the id is what the server stores. */
const SECTION_TITLE = {
  featured: 'sectionFeatured',
  continueReading: 'sectionContinueReading',
  recommended: 'sectionRecommended',
  trending: 'sectionTrending',
  newChapters: 'sectionNewChapters',
  recentlyPublished: 'sectionRecentlyPublished',
  premium: 'sectionPremium',
  popularWriters: 'sectionPopularWriters',
  recommendedAuthors: 'sectionRecommendedAuthors',
  communityPosts: 'sectionCommunityPosts',
  popularCategories: 'sectionPopularCategories',
  languageSelection: 'sectionLanguageSelection',
} as const;

function Rail({ children }: { children: React.ReactNode }) {
  return (
    <div className="no-scrollbar -mx-3 flex gap-3 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
      {children}
    </div>
  );
}

function SectionHeader({
  title,
  action,
}: {
  title: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 className="font-display text-lg font-semibold text-ink-900">{title}</h2>
      {action && (
        <button onClick={action.onClick} className="text-xs font-semibold text-saffron-600">
          {action.label}
        </button>
      )}
    </div>
  );
}

function WriterCard({
  author,
  onFollow,
  busy,
}: {
  author: AuthorCardView;
  onFollow: (author: AuthorCardView) => void;
  busy: boolean;
}) {
  const { t } = usePrefs();
  return (
    <div className="w-[168px] shrink-0 rounded-2xl border border-ink-200 bg-ink-100 p-3">
      <Link to={`/author/${author.id}`} className="block">
        <Avatar name={author.displayName} src={author.avatarUrl} size={44} />
        <p className="mt-2 flex items-center gap-1 truncate text-sm font-semibold text-ink-900">
          {author.displayName}
          {author.verified && <VerifiedBadge tier={author.verifiedTier ?? 'SILVER'} size={12} />}
        </p>
        <p className="truncate text-[11px] text-ink-400">
          {author.username ? `@${author.username}` : t('writer')}
        </p>
        <p className="mt-1 text-[11px] text-ink-500">
          {t('followersWord', { count: compactNumber(author.followerCount) })}
        </p>
      </Link>
      <button
        onClick={() => onFollow(author)}
        disabled={busy}
        className={`mt-2 w-full rounded-full border px-2 py-1 text-[11px] font-semibold transition disabled:opacity-60 ${
          author.isFollowing
            ? 'border-ink-300 text-ink-600'
            : 'border-saffron-500 bg-saffron-500/10 text-saffron-600'
        }`}
      >
        {author.isFollowing ? t('followedAlready') : t('follow')}
      </button>
    </div>
  );
}

/**
 * The home dashboard: every rail the PRD names, arranged by the reader and
 * labelled by the server. One fetch, because the rails share their data.
 */
export function HomeDashboard({ onBrowse }: { onBrowse: (category?: string) => void }) {
  const { user } = useAuth();
  const { t } = usePrefs();
  const contentLanguages = useContentLanguages();

  const [feed, setFeed] = useState<HomeFeedView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [busyAuthor, setBusyAuthor] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setFeed(await api.home());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, user?.id]);

  const hidden = useMemo(() => new Set(feed?.hiddenSections ?? []), [feed]);
  const on = (id: HomeSectionId) => !hidden.has(id);

  async function toggleFollow(author: AuthorCardView) {
    if (busyAuthor) return;
    setBusyAuthor(author.id);
    try {
      const result = await api.followUser(author.id);
      const patch = (rows: AuthorCardView[]) =>
        rows.map((row) => (row.id === author.id ? { ...row, isFollowing: result.following } : row));
      setFeed((current) =>
        current
          ? {
              ...current,
              popularWriters: patch(current.popularWriters),
              recommendedAuthors: patch(current.recommendedAuthors),
            }
          : current,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyAuthor('');
    }
  }

  async function savePreferences(next: {
    hiddenSections: HomeSectionId[];
    interests: string[];
    languages: string[];
  }) {
    setSaving(true);
    setError('');
    try {
      await api.saveHomePreferences(next);
      setPrefsOpen(false);
      setNotice(t('homeSaved'));
      await load();
      setTimeout(() => setNotice(''), 2500);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading && !feed) return <Spinner />;
  if (error && !feed) return <p className="text-sm text-coral-400">{error}</p>;
  if (!feed) return null;

  const empty =
    feed.featured.length === 0 &&
    feed.recommended.length === 0 &&
    feed.recentlyPublished.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-semibold text-ink-900">
            {user
              ? t('homeGreeting', { name: user.displayName.split(' ')[0] ?? '' })
              : t('homeGuest')}
          </h1>
          <p className="text-[11px] text-ink-500">
            {feed.mode === 'PERSONALISED' ? t('homePersonalised') : t('homePopularFallback')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setPrefsOpen(true)} className="chip gap-1">
            <Icon name="settings" size={12} /> {t('homePrefs')}
          </button>
          <button onClick={() => onBrowse()} className="chip gap-1">
            <Icon name="search" size={12} /> {t('browse')}
          </button>
        </div>
      </div>

      {notice && <p className="text-xs font-semibold text-mint-400">{notice}</p>}
      {error && <p className="text-sm text-coral-400">{error}</p>}

      {on('featured') && feed.featured.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title={t('sectionFeatured')} />
          <Rail>
            {feed.featured.map((story) => (
              <div key={story.id} className="w-36 shrink-0">
                <StoryCard story={story} />
              </div>
            ))}
          </Rail>
        </section>
      )}

      {feed.sponsored.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title={t('sponsored')} />
          <div className="space-y-2">
            {feed.sponsored.map((story: StorySummary) => (
              <StoryRow key={story.id} story={story} />
            ))}
          </div>
        </section>
      )}

      {on('continueReading') && feed.continueReading.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title={t('sectionContinueReading')} />
          <div className="space-y-2">
            {feed.continueReading.slice(0, 4).map((row) => (
              <Link
                key={row.story.id}
                to={`/read/${row.story.id}/${row.chapterIndex}`}
                className="flex items-center gap-3 rounded-2xl border border-ink-200 bg-ink-100 p-3 transition hover:border-ink-300"
              >
                <Cover story={row.story} size="sm" className="w-[46px] shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink-900">{row.story.title}</p>
                  <p className="truncate text-[11px] text-ink-500">
                    {t('newChapterAt', { index: row.chapterIndex, title: row.chapterTitle })}
                  </p>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-ink-300">
                    <div
                      className="h-full rounded-full bg-saffron-500"
                      style={{ width: `${Math.min(100, Math.max(2, row.percent))}%` }}
                    />
                  </div>
                </div>
                <span className="shrink-0 text-[11px] text-ink-400">
                  {t('continueReadingPercent', { percent: row.percent })}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {on('recommended') && feed.recommended.length > 0 && (
        <section className="space-y-2">
          <SectionHeader
            title={t('sectionRecommended')}
            action={{ label: t('seeAllStories'), onClick: () => onBrowse() }}
          />
          <div className="space-y-2">
            {feed.recommended.slice(0, 6).map((story) => (
              <StoryRow key={story.id} story={story} />
            ))}
          </div>
        </section>
      )}

      {on('trending') && feed.trending.length > 0 && (
        <section className="space-y-2">
          <SectionHeader
            title={t('sectionTrending')}
            action={{ label: t('seeAllStories'), onClick: () => onBrowse() }}
          />
          <Rail>
            {feed.trending.map((story) => (
              <div key={story.id} className="w-[116px] shrink-0">
                <StoryCard story={story} />
              </div>
            ))}
          </Rail>
        </section>
      )}

      {on('newChapters') && feed.newChapters.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title={t('sectionNewChapters')} />
          <div className="space-y-2">
            {feed.newChapters.slice(0, 6).map((row) => (
              <Link
                key={row.chapterId}
                to={`/read/${row.story.id}/${row.chapterIndex}`}
                className="flex items-center gap-3 rounded-2xl border border-ink-200 bg-ink-100 p-3 transition hover:border-ink-300"
              >
                <Cover story={row.story} size="sm" className="w-[46px] shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink-900">{row.story.title}</p>
                  <p className="truncate text-[11px] text-ink-500">
                    {t('newChapterAt', { index: row.chapterIndex, title: row.chapterTitle })}
                  </p>
                </div>
                <span className="shrink-0 text-[11px] text-ink-400">
                  {relativeDate(row.publishedAt)}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {on('recentlyPublished') && feed.recentlyPublished.length > 0 && (
        <section className="space-y-2">
          <SectionHeader
            title={t('sectionRecentlyPublished')}
            action={{ label: t('seeAllStories'), onClick: () => onBrowse() }}
          />
          <Rail>
            {feed.recentlyPublished.map((story) => (
              <div key={story.id} className="w-[116px] shrink-0">
                <StoryCard story={story} />
              </div>
            ))}
          </Rail>
        </section>
      )}

      {on('premium') && feed.premium.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title={t('sectionPremium')} />
          <Rail>
            {feed.premium.map((story) => (
              <div key={story.id} className="w-[116px] shrink-0">
                <StoryCard story={story} />
              </div>
            ))}
          </Rail>
        </section>
      )}

      {on('popularWriters') && feed.popularWriters.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title={t('sectionPopularWriters')} />
          <Rail>
            {feed.popularWriters.map((author) => (
              <WriterCard
                key={author.id}
                author={author}
                onFollow={toggleFollow}
                busy={busyAuthor === author.id}
              />
            ))}
          </Rail>
        </section>
      )}

      {on('recommendedAuthors') && feed.recommendedAuthors.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title={t('sectionRecommendedAuthors')} />
          <Rail>
            {feed.recommendedAuthors.map((author) => (
              <WriterCard
                key={author.id}
                author={author}
                onFollow={toggleFollow}
                busy={busyAuthor === author.id}
              />
            ))}
          </Rail>
        </section>
      )}

      {on('communityPosts') && feed.communityPosts.length > 0 && (
        <section className="space-y-2">
          <SectionHeader
            title={t('sectionCommunityPosts')}
            action={{ label: t('openCommunity'), onClick: () => onBrowse() }}
          />
          <div className="space-y-2">
            {feed.communityPosts.map((post) => (
              <article key={post.id} className="rounded-2xl border border-ink-200 bg-ink-100 p-3">
                <div className="flex items-center gap-2">
                  <Avatar name={post.author.displayName} src={post.author.avatarUrl} size={28} />
                  <Link
                    to={`/author/${post.author.id}`}
                    className="flex items-center gap-1 text-xs font-semibold text-ink-900"
                  >
                    {post.author.displayName}
                    {post.author.verified && (
                      <VerifiedBadge tier={post.author.verifiedTier ?? 'SILVER'} size={11} />
                    )}
                  </Link>
                  <span className="text-[10px] text-ink-400">{relativeDate(post.createdAt)}</span>
                </div>
                <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-ink-700">{post.body}</p>
                <div className="mt-2 flex items-center gap-3 text-[11px] text-ink-400">
                  <span className="inline-flex items-center gap-1">
                    <Icon name="heart" size={11} /> {compactNumber(post.likeCount)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="comments" size={11} /> {compactNumber(post.commentCount)}
                  </span>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {on('popularCategories') && feed.popularCategories.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title={t('sectionPopularCategories')} />
          <div className="flex flex-wrap gap-2">
            {feed.popularCategories.map((category) => (
              <button
                key={category.slug}
                onClick={() => onBrowse(category.slug)}
                className={`chip gap-1 ${category.isFollowing ? 'chip-active' : ''}`}
              >
                {categoryLabel(category.slug)}
                <span className="text-[10px] opacity-70">{category.storyCount}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {on('languageSelection') && contentLanguages.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title={t('sectionLanguageSelection')} />
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() =>
                savePreferences({
                  hiddenSections: [...hidden],
                  interests: feed.interests,
                  languages: [],
                })
              }
              className="chip"
            >
              {t('allLanguages')}
            </button>
            {contentLanguages.map((language) => (
              <button
                key={language.code}
                onClick={() =>
                  savePreferences({
                    hiddenSections: [...hidden],
                    interests: feed.interests,
                    languages: [language.code],
                  })
                }
                className={`chip ${feed.language === language.code ? 'chip-active' : ''}`}
              >
                {language.label}
              </button>
            ))}
          </div>
        </section>
      )}

      {empty && <EmptyState title={t('emptyStories')} hint={t('emptyStoriesHint')} />}

      <HomePreferencesSheet
        open={prefsOpen}
        feed={feed}
        saving={saving}
        onClose={() => setPrefsOpen(false)}
        onSave={savePreferences}
      />
    </div>
  );
}

function HomePreferencesSheet({
  open,
  feed,
  saving,
  onClose,
  onSave,
}: {
  open: boolean;
  feed: HomeFeedView;
  saving: boolean;
  onClose: () => void;
  onSave: (next: {
    hiddenSections: HomeSectionId[];
    interests: string[];
    languages: string[];
  }) => void;
}) {
  const { t } = usePrefs();
  const shelves = useShelves();
  const [hidden, setHidden] = useState<HomeSectionId[]>(feed.hiddenSections);
  const [interests, setInterests] = useState<string[]>(feed.interests);

  useEffect(() => {
    if (!open) return;
    setHidden(feed.hiddenSections);
    setInterests(feed.interests);
  }, [open, feed]);

  const alwaysOn = new Set<string>(HOME_SECTIONS_ALWAYS_ON);

  return (
    <Modal open={open} title={t('homePrefs')} onClose={onClose}>
      <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
        <div>
          <p className="text-xs font-semibold text-ink-900">{t('homeSections')}</p>
          <p className="text-[11px] text-ink-500">{t('homePrefsHint')}</p>
          <div className="mt-2 space-y-1">
            {(Object.keys(SECTION_TITLE) as HomeSectionId[]).map((id) => {
              const locked = alwaysOn.has(id);
              const off = hidden.includes(id);
              return (
                <label
                  key={id}
                  className="flex items-center justify-between rounded-lg px-1 py-1 text-xs text-ink-700"
                >
                  <span className={off ? 'text-ink-400 line-through' : ''}>
                    {t(SECTION_TITLE[id])}
                  </span>
                  <input
                    type="checkbox"
                    checked={!off}
                    disabled={locked}
                    onChange={() =>
                      setHidden((current) =>
                        off ? current.filter((row) => row !== id) : [...current, id],
                      )
                    }
                    className="h-4 w-4 accent-saffron-500"
                  />
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-ink-900">{t('homeInterests')}</p>
          <p className="text-[11px] text-ink-500">{t('homeInterestsHint')}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {shelves.map((category) => {
              const picked = interests.includes(category.slug);
              return (
                <button
                  key={category.slug}
                  onClick={() =>
                    setInterests((current) =>
                      picked
                        ? current.filter((row) => row !== category.slug)
                        : [...current, category.slug],
                    )
                  }
                  className={`chip text-[11px] ${picked ? 'chip-active' : ''}`}
                >
                  {categoryLabel(category.slug)}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving}>
          {t('cancel')}
        </Button>
        <Button
          onClick={() => onSave({ hiddenSections: hidden, interests, languages: [] })}
          disabled={saving}
        >
          {t('save')}
        </Button>
      </div>
    </Modal>
  );
}
