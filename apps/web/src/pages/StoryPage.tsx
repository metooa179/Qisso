import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CHAPTER_ACCESS,
  isStoryReadable,
  storyStatusLabel,
  type StoryDetail,
  type StorySummary,
  type StoryTranslationsView,
  type StringKey,
} from '@qisso/shared';
import { Alert, Avatar, Modal, Spinner } from '../components/UI';
import { AdSlot } from '../components/AdSlot';
import { Cover } from '../components/Cover';
import { GiftSheet } from '../components/GiftSheet';
import { Icon } from '../components/Icon';
import { PremiumDiamond } from '../components/PremiumDiamond';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useContentLanguages } from '../lib/languages';
import { useAuth } from '../lib/auth';
import { categoryLabel, compactNumber, languageLabel, relativeDate, useLabelLocale } from '../lib/format';
import { usePrefs } from '../lib/prefs';

const SEASON_SIZE = 100;

/** Status chips read at a glance: green while healthy, amber when paused, red when gone. */
const STATUS_TONE: Record<string, string> = {
  DRAFT: 'border-ink-300 text-ink-600',
  ONGOING: 'border-emerald-500/40 text-emerald-400',
  COMPLETED: 'border-sky-500/40 text-sky-400',
  ON_HOLD: 'border-amber-500/40 text-amber-400',
  DISCONTINUED: 'border-ink-400 text-ink-500',
  UNDER_REVIEW: 'border-saffron-500/50 text-saffron-600',
  REMOVED: 'border-rose-500/40 text-rose-400',
};

/** Reading time estimate: ~220 Devanagari words a minute. */
function readingTime(wordCount: number, t: (key: StringKey) => string): string {
  const minutes = Math.max(1, Math.round(wordCount / 220));
  return minutes >= 60 ? `${Math.round(minutes / 60)} ${t('hours')}` : `${minutes} ${t('minutes')}`;
}

export function StoryPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t, locale } = usePrefs();
  const contentLanguages = useContentLanguages();
  useLabelLocale();

  const [story, setStory] = useState<StoryDetail | null>(null);
  const [error, setError] = useState('');
  const [season, setSeason] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [listsOpen, setListsOpen] = useState(false);
  const [lists, setLists] = useState<{ id: string; name: string; itemCount: number }[] | null>(null);
  const [newListName, setNewListName] = useState('');
  const [listBusy, setListBusy] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<StorySummary[]>([]);
  const [translations, setTranslations] = useState<StoryTranslationsView | null>(null);
  const [translation, setTranslation] = useState('');
  const [translating, setTranslating] = useState(false);

  const loadTranslations = useCallback(async (storyId: string) => {
    try {
      setTranslations(await api.storyTranslations(storyId));
    } catch {
      // A missing translation table is not worth an error banner.
      setTranslations(null);
    }
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const detail = await api.getStory(slug);
      setStory(detail);
      void loadTranslations(detail.id);
      const published = detail.chapters.filter((chapter) => chapter.publishedAt);
      const firstUnread = published.find((chapter) => !chapter.isUnlocked && chapter.isPremium);
      const target = firstUnread ?? published[0];
      if (target) setSeason(Math.floor((target.index - 1) / SEASON_SIZE));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [slug, loadTranslations]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let alive = true;
    void api
      .similarStories(slug)
      .then((items) => {
        if (alive) setSuggestions(items);
      })
      .catch(() => {
        if (alive) setSuggestions([]);
      });
    return () => {
      alive = false;
    };
  }, [slug]);

  const seasons = useMemo(() => {
    if (!story) return [] as StoryDetail['chapters'][];
    const groups: StoryDetail['chapters'][] = [];
    for (let start = 0; start < story.chapters.length; start += SEASON_SIZE) {
      groups.push(story.chapters.slice(start, start + SEASON_SIZE));
    }
    return groups;
  }, [story]);

  const activeChapters = seasons[season] ?? [];
  const firstChapter = activeChapters[0];

  const tags = useMemo(() => {
    if (!story) return [];
    return [
      ...story.categories.map((slug) => `#${categoryLabel(slug)}`),
      `#${languageLabel(story.language)}`,
      story.isPremium ? t('tagPremium') : t('tagFree'),
      t('tagOriginal'),
    ];
  }, [story, t]);

  /** Resume from the saved chapter, or open the first one of the season. */
  function startReading() {
    if (!story) return;
    navigate(`/read/${story.id}/${story.progress?.chapterIndex ?? firstChapter?.index ?? 1}`);
  }

  /** Adds or removes the story from the reader's shelf, without opening it. */
  async function toggleLibrary() {
    if (!story) return;
    if (!user) {
      navigate('/login', { state: { next: `/story/${story.slug}` } });
      return;
    }
    setBusy(true);
    try {
      const { saved } = await api.saveStory(story.id);
      setStory((current) => (current ? { ...current, isSaved: saved } : current));
      setNotice(saved ? t('storyLibraryAdded') : t('storyLibraryRemoved'));
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /** The list sheet loads on open: a reader may create a list on the spot. */
  async function openLists() {
    if (!story) return;
    if (!user) {
      navigate('/login', { state: { next: `/story/${story.slug}` } });
      return;
    }
    setListsOpen(true);
    if (lists === null) {
      try {
        setLists(await api.readingLists());
      } catch (err) {
        setNotice(errorMessage(err));
      }
    }
  }

  async function addToList(listId: string) {
    if (!story) return;
    setListBusy(listId);
    try {
      await api.addToReadingList(listId, story.id);
      setNotice(t('readingListAdded'));
      setLists((current) =>
        current?.map((list) =>
          list.id === listId ? { ...list, itemCount: list.itemCount + 1 } : list,
        ) ?? current,
      );
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setListBusy(null);
    }
  }

  async function createListAndAdd() {
    if (!story) return;
    const name = newListName.trim();
    if (!name) return;
    setListBusy('new');
    try {
      const list = await api.createReadingList({ name });
      setLists((current) => [list, ...(current ?? [])]);
      setNewListName('');
      await api.addToReadingList(list.id, story.id);
      setNotice(t('readingListAdded'));
      setLists((current) =>
        current?.map((row) => (row.id === list.id ? { ...row, itemCount: row.itemCount + 1 } : row)) ??
        current,
      );
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setListBusy(null);
    }
  }

  async function share() {
    if (!story) return;
    const url = `${window.location.origin}/story/${story.slug}`;
    try {
      let channel = 'copy';
      if (navigator.share) {
        await navigator.share({ title: story.title, text: `${story.title} — ${t('readOnQisso')}`, url });
        channel = 'native';
      } else {
        await navigator.clipboard.writeText(url);
      }
      const { shareCount } = await api.shareStory(story.id, channel);
      setStory((current) => (current ? { ...current, shareCount } : current));
      setNotice(t('linkShared'));
    } catch {
      /* the reader dismissed the share sheet */
    }
  }

  async function follow() {
    if (!story) return;
    if (!user) {
      navigate('/login', { state: { next: `/story/${story.slug}` } });
      return;
    }
    setBusy(true);
    try {
      await api.followAuthor(story.author.id);
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div className="space-y-4">
        <Alert>{error}</Alert>
        <Link to="/" className="btn-ghost">
          {t('homeOn')}
        </Link>
      </div>
    );
  }
  if (!story) return <Spinner />;

  const isAuthor = Boolean(user && story.author.id === user.id);

  const pickedTranslation =
    translations?.story.find((row) => row.locale === translation) ?? null;
  const hasReviewed = story.myRating !== null || story.myReviewed;
  const canGift = Boolean(user && !isAuthor && hasReviewed);
  const needsReview = Boolean(user && !isAuthor && !hasReviewed);

  /** Machine-translates the story copy into the reader's second language. */
  async function requestTranslation() {
    if (!story) return;
    const target =
      window.prompt(
        `${t('translatePrompt')} (${contentLanguages
          .filter((l) => l.code !== story.language)
          .map((l) => l.code)
          .slice(0, 6)
          .join(', ')} …)`,
        'en',
      ) ?? '';
    if (!target.trim()) return;
    setTranslating(true);
    setError('');
    setNotice('');
    try {
      await api.translateStory(story.id, { locale: target.trim() });
      const fresh = await api.storyTranslations(story.id);
      setTranslations(fresh);
      setTranslation(target.trim());
      setNotice(t('translationReady'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setTranslating(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 pb-24">
      <button onClick={() => navigate(-1)} className="btn-quiet -ml-2 px-2 text-sm">
        <Icon name="arrowLeft" size={16} /> {t('back')}
      </button>

      <section className="card p-4 sm:p-5">
        <div className="flex gap-4">
          <Cover story={story} size="lg" className="w-[104px] shrink-0 sm:w-[124px]" />
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-xl font-semibold leading-tight text-ink-900 sm:text-2xl">
              {story.title}
            </h1>
            <Link
              to={`/author/${story.author.id}`}
              className="mt-2 inline-flex items-center gap-2 text-sm text-ink-600"
            >
              <Avatar name={story.author.displayName} size={22} />
              <span className="truncate">{story.author.displayName}</span>
              {story.author.verified && <VerifiedBadge size={14} tier={(story.author as { verifiedTier?: 'SILVER' | 'GOLD' | 'DIAMOND' | null }).verifiedTier ?? 'SILVER'} />}
            </Link>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {story.isPremium && <PremiumDiamond className="h-6 w-auto" />}
              {story.categories.map((slug) => (
                <span
                  key={slug}
                  className="rounded-full border border-ink-300 px-3 py-1 text-[11px] text-ink-600"
                >
                  {categoryLabel(slug)}
                </span>
              ))}
              <span className="rounded-full border border-ink-300 px-3 py-1 text-[11px] text-ink-600">
                {languageLabel(story.language)}
              </span>
              <span
                className={`rounded-full border px-3 py-1 text-[11px] ${STATUS_TONE[story.status] ?? 'border-ink-300 text-ink-600'}`}
              >
                {storyStatusLabel(locale, story.status)}
              </span>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-4 divide-x divide-ink-200 border-y border-ink-200 py-3 text-center">
          <div>
            <p className="flex items-center justify-center gap-1 font-display text-lg font-semibold text-ink-900">
              <Icon name="star" size={14} filled className="text-gold-400" />
              {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-500">
              {story.ratingCount} {t('reviews', { count: story.ratingCount })}
            </p>
          </div>
          <div>
            <p className="font-display text-lg font-semibold text-ink-900">
              {compactNumber(story.readCount)}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-500">{t('readCountLabel')}</p>
          </div>
          <div>
            <p className="flex items-center justify-center gap-1 font-display text-lg font-semibold text-ink-900">
              <Icon name="heart" size={13} className="text-rose-400" />
              {compactNumber(story.likeCount)}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-500">{t('storyTotalLikes')}</p>
          </div>
          <div>
            <p className="font-display text-lg font-semibold text-ink-900">{story.chapterCount}</p>
            <p className="mt-0.5 text-[11px] text-ink-500">{t('storyTotalChapters')}</p>
          </div>
        </div>

        <div className="mt-3 grid gap-2">
          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={startReading}
              className="col-span-3 flex items-center justify-center gap-2 rounded-xl bg-saffron-500 py-2.5 text-sm font-semibold text-night-950"
            >
              <Icon name="book" size={16} />
              {story.progress ? t('storyContinueReading') : t('storyStartReading')}
            </button>
            {story.progress && (
              <p className="col-span-3 -mt-1 text-center text-[11px] text-ink-500">
                {t('chapter')} {story.progress.chapterIndex} · {story.progress.percent}%
              </p>
            )}
            <button
              onClick={toggleLibrary}
              disabled={busy}
              aria-pressed={story.isSaved}
              className={`flex items-center justify-center gap-2 rounded-xl border py-2 text-xs font-semibold ${
                story.isSaved
                  ? 'border-saffron-500/60 text-saffron-600'
                  : 'border-ink-300 text-ink-800'
              }`}
            >
              <Icon name={story.isSaved ? 'check' : 'plus'} size={15} />
              {story.isSaved ? t('storyInLibrary') : t('storyAddToLibrary')}
            </button>
            <button
              onClick={() => void share()}
              className="flex items-center justify-center gap-2 rounded-xl border border-ink-300 py-2 text-xs font-semibold text-ink-800"
            >
              <Icon name="share" size={15} /> {t('share')}
            </button>
            <button
              onClick={() => void openLists()}
              className="col-span-3 flex items-center justify-center gap-2 rounded-xl border border-ink-300 py-2 text-xs font-semibold text-ink-800"
            >
              <Icon name="bookmark" size={15} /> {t('readingListAddStory')}
            </button>
            <button
              onClick={() => void follow()}
              disabled={busy || isAuthor}
              className={`flex items-center justify-center gap-2 rounded-xl border py-2 text-xs font-semibold ${
                story.isFollowingAuthor
                  ? 'border-ink-300 text-ink-700'
                  : 'border-saffron-500/60 text-saffron-600'
              }`}
            >
              <Icon name={story.isFollowingAuthor ? 'check' : 'plus'} size={15} />
              {story.isFollowingAuthor ? t('following') : t('follow')}
            </button>
          </div>
          {(canGift || needsReview) && (
            <div className="grid grid-cols-2 gap-2">
              {canGift && (
                <button
                  onClick={() => setGiftOpen(true)}
                  className="flex items-center justify-center gap-2 rounded-xl bg-gold-500/15 py-2 text-sm font-semibold text-gold-400"
                >
                  <Icon name="gift" size={16} /> {t('supportAuthor')}
                </button>
              )}
              {needsReview && (
                <button
                  onClick={() => navigate(`/read/${story.id}/${firstChapter?.index ?? 1}?review=1`)}
                  className="flex items-center justify-center gap-2 rounded-xl border border-saffron-500/50 py-2 text-sm font-semibold text-saffron-600"
                >
                  <Icon name="star" size={16} /> {t('writeReview')}
                </button>
              )}
            </div>
          )}
        </div>
        {needsReview && (
          <p className="mt-2 text-[11px] text-ink-500">{t('reviewFirst')}</p>
        )}
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-500">
          <span className="inline-flex items-center gap-1">
            <Icon name="clock" size={11} />
            {t('storyLastUpdated')} · {relativeDate(story.updatedAt)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Icon name="book" size={11} />
            {story.chapterCount} {t('storyTotalChapters')}
          </span>
          {isAuthor && !isStoryReadable(story.status) && (
            <span className="text-saffron-600">{t('storyStatusHint')}</span>
          )}
        </p>
      </section>

      <section className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-base font-semibold text-ink-900">{t('summary')}</h2>
          {translations && translations.story.length > 0 && (
            <select
              className="field ml-auto w-auto py-1 text-xs"
              value={translation}
              onChange={(e) => setTranslation(e.target.value)}
              aria-label={t('translationLanguageAria')}
            >
              <option value="">{languageLabel(story.language)} {t('originalLabel')}</option>
              {translations.story.map((row) => (
                <option key={row.locale} value={row.locale}>
                  {languageLabel(row.locale)}
                </option>
              ))}
            </select>
          )}
          {isAuthor && (
            <button
              onClick={() => void requestTranslation()}
              disabled={translating}
              className="btn-quiet px-2 py-1 text-[11px]"
            >
              <Icon name="globe" size={13} /> {t('addTranslation')}
            </button>
          )}
        </div>
        <p className={`mt-2 text-sm leading-relaxed text-ink-700 ${expanded ? '' : 'line-clamp-3'}`}>
          {pickedTranslation ? pickedTranslation.description : story.description}
        </p>
        {pickedTranslation && (
          <p className="mt-1 text-[10px] text-ink-500">
            {t('machineTranslation')} · {pickedTranslation.provider} · {t('summary')}
          </p>
        )}
        <button
          onClick={() => setExpanded((open) => !open)}
          className="mt-1 text-xs font-semibold text-saffron-600"
        >
          {expanded ? t('showLess') : t('showMore')}
        </button>

        <div className="mt-3 flex flex-wrap gap-2">
          {(story.tags ?? []).map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => navigate(`/?q=${encodeURIComponent(tag)}`)}
              className="rounded-full border border-ink-200 bg-ink-100 px-3 py-1 text-[11px] text-ink-700 transition hover:border-saffron-500/60 hover:text-saffron-700"
            >
              #{tag}
            </button>
          ))}
          {tags.map((tag) => (
            <span
              key={tag}
              className="rounded-full border border-saffron-500/40 px-3 py-1 text-[11px] text-saffron-600"
            >
              {tag} ›
            </span>
          ))}
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center gap-2 px-4 pt-4">
          <Icon name="book" size={16} className="text-ink-500" />
          <div>
            <p className="text-sm font-semibold text-ink-900">
              {t('season')} {season + 1}
            </p>
            <p className="text-[11px] text-ink-500">
              {seasons.length} {t('seasonsCount', { count: seasons.length })}
            </p>
          </div>
          <span className="ml-auto text-xs text-ink-500">
              {t('chapters')} ({story.chapters.length})
            </span>
        </div>

        <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto px-4 pb-3">
          {seasons.map((_, index) => (
            <button
              key={index}
              onClick={() => setSeason(index)}
              className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                season === index
                  ? 'bg-saffron-500 text-night-950'
                  : 'border border-ink-300 text-ink-600'
              }`}
            >
              {t('season')} {index + 1}
            </button>
          ))}
        </div>

        <p className="border-t border-ink-200 px-4 py-2 text-[11px] text-ink-500">
          {t('freeTierNote', { count: CHAPTER_ACCESS.freeChapters })}
        </p>

        <ul className="divide-y divide-ink-200 border-t border-ink-200">
          {activeChapters.map((chapter) => (
            <li key={chapter.id}>
              <Link
                to={`/read/${story.id}/${chapter.index}`}
                className="block px-4 py-3.5 transition hover:bg-ink-200/40"
              >
                <div className="flex items-start gap-3">
                  <p className="min-w-0 flex-1 text-sm font-medium leading-snug text-ink-900">
                    {chapter.index}. {chapter.title}
                  </p>
                  {chapter.isFreeTier || !chapter.isPremium ? (
                    <span className="badge-live shrink-0">{t('freeChapterBadge')}</span>
                  ) : chapter.isUnlocked ? (
                    <span className="badge-live shrink-0">{t('unlockedBadge')}</span>
                  ) : (
                    <span className="badge-gold shrink-0">
                      <Icon name="lock" size={10} />
                      {chapter.coinPrice}
                    </span>
                  )}
                  <span className="shrink-0 text-ink-500">
                    <Icon name="download" size={16} />
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-ink-500">
                  <span className="inline-flex items-center gap-1">
                    <Icon name="star" size={11} className="text-gold-400" filled />
                    {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="eye" size={11} />
                    {compactNumber(story.readCount)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="clock" size={11} />
                    {readingTime(chapter.wordCount, t)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="calendar" size={11} />
                    {relativeDate(chapter.publishedAt)}
                  </span>
                </div>
                <span className="mt-2 inline-block whitespace-nowrap rounded-full border border-saffron-500/40 px-2.5 py-1 text-[10px] text-saffron-600">
                  {compactNumber(story.ratingCount)} {t('reviews', { count: story.ratingCount })} ›
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="card flex items-center gap-3 p-4">
        <Link to={`/author/${story.author.id}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar name={story.author.displayName} size={48} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 truncate text-sm font-semibold text-ink-900">
            {story.author.displayName}
            {story.author.verified && <VerifiedBadge size={13} tier={(story.author as { verifiedTier?: 'SILVER' | 'GOLD' | 'DIAMOND' | null }).verifiedTier ?? 'SILVER'} />}
          </p>
          <p className="flex flex-wrap items-center gap-1 text-[11px] text-ink-500">
            {story.author.writerBadge && (
              <span className="inline-flex items-center gap-1 rounded-full bg-gold-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-gold-500">
                <Icon name="crown" size={10} /> {t('writerBatch')}
              </span>
            )}
            {story.author.verified ? `${t('verified')} · ` : ''}
            {t('followForUpdates')}
          </p>
        </div>
        </Link>
        <button
          onClick={follow}
          disabled={busy}
          className={`shrink-0 rounded-full px-4 py-2 text-xs font-semibold ${
            story.isFollowingAuthor
              ? 'border border-ink-300 text-ink-700'
              : 'bg-saffron-500 text-night-950'
          }`}
        >
          {story.isFollowingAuthor ? t('following') : `+ ${t('follow')}`}
        </button>
      </section>

      {suggestions.length > 0 && (
        <section className="space-y-2">
          <h2 className="px-1 font-display text-base font-semibold text-ink-900">
            {t('suggestions')}
          </h2>
          <div className="no-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
            {suggestions.map((item) => (
              <Link
                key={item.id}
                to={`/story/${item.slug}`}
                className="card w-[142px] shrink-0 overflow-hidden p-2 transition hover:border-saffron-500/40"
              >
                <Cover story={item} size="sm" />
                <p className="mt-2 line-clamp-2 text-xs font-semibold leading-snug text-ink-900">
                  {item.title}
                </p>
                <p className="mt-1 truncate text-[11px] text-ink-500">{item.author.displayName}</p>
                <p className="mt-1 flex items-center gap-1 text-[11px] text-ink-500">
                  <Icon name="star" size={10} filled className="text-gold-400" />
                  {item.ratingAverage !== null ? item.ratingAverage.toFixed(1) : '—'}
                  <span className="text-ink-400">·</span>
                  {languageLabel(item.language)}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {!story.author.writerBadge && <AdSlot placement="story-details" storyId={story.id} />}

      {notice && <Alert tone="info">{notice}</Alert>}

      <div className="fixed inset-x-0 bottom-[72px] z-20 mx-auto max-w-3xl pb-2 pl-3 pr-32 md:bottom-4 md:pr-3">
        <div className="flex items-center gap-3 rounded-2xl border border-ink-300 bg-ink-100/95 p-2 shadow-lift backdrop-blur">
          <div className="min-w-0 flex-1 px-2">
            <p className="truncate text-sm font-semibold text-ink-900">{story.title}</p>
            <p className="truncate text-[11px] text-ink-500">
              {firstChapter
                ? `${firstChapter.index}. ${firstChapter.title}`
                : t('chaptersComingSoon')}
            </p>
          </div>
          {firstChapter ? (
            <Link
              to={`/read/${story.id}/${firstChapter.index}`}
              className="shrink-0 rounded-xl bg-saffron-500 px-8 py-2.5 text-sm font-semibold text-night-950"
            >
              {t('readNow')}
            </Link>
          ) : (
            <span className="shrink-0 rounded-xl bg-ink-300 px-8 py-2.5 text-sm font-semibold text-ink-500">
              {t('soon')}
            </span>
          )}
        </div>
      </div>
      <Modal open={listsOpen} title={t('readingListAddStory')} onClose={() => setListsOpen(false)}>
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <input
              value={newListName}
              onChange={(event) => setNewListName(event.target.value)}
              maxLength={60}
              placeholder={t('readingListNamePlaceholder')}
              aria-label={t('readingListName')}
              className="input min-w-0 flex-1 text-sm"
            />
            <button
              onClick={() => void createListAndAdd()}
              disabled={listBusy === 'new' || !newListName.trim()}
              className="btn-primary shrink-0 text-xs disabled:opacity-50"
            >
              {t('readingListCreate')}
            </button>
          </div>
          {lists === null ? (
            <Spinner />
          ) : lists.length === 0 ? (
            <p className="text-xs text-ink-500">{t('readingListNoLists')}</p>
          ) : (
            <ul className="max-h-64 space-y-1.5 overflow-y-auto">
              {lists.map((list) => (
                <li key={list.id}>
                  <button
                    onClick={() => void addToList(list.id)}
                    disabled={listBusy === list.id}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-ink-200 px-3 py-2 text-left text-sm text-ink-800 hover:border-saffron-500/60 disabled:opacity-50"
                  >
                    <span className="min-w-0 truncate">{list.name}</span>
                    <span className="shrink-0 text-[11px] text-ink-400">
                      {t('readingListCount', { count: list.itemCount })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
      {canGift && (
        <GiftSheet
          storyId={story.id}
          storyTitle={story.title}
          open={giftOpen}
          onClose={() => setGiftOpen(false)}
          onSent={() => setNotice(t('gifted'))}
        />
      )}
    </div>
  );
}
