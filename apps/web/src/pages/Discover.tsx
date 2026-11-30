import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ADS, type StorySummary } from '@qisso/shared';
import { AdSlot } from '../components/AdSlot';
import { HomeDashboard } from '../components/HomeDashboard';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { StoryCard, StoryRow } from '../components/StoryCard';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useContentLanguages } from '../lib/languages';
import { usePrefs } from '../lib/prefs';
import { useShelves } from '../lib/categories';
import { categoryLabel, compactNumber, useLabelLocale } from '../lib/format';

type Tab = 'home' | 'browse' | 'categories';

export function Discover() {
  const location = useLocation();
  const { user } = useAuth();
  const { t } = usePrefs();
  const shelves = useShelves();
  const contentLanguages = useContentLanguages();
  useLabelLocale();
  const searchRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<Tab>('home');
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<'recent' | 'popular' | 'rating'>('popular');
  const [continueStory, setContinueStory] = useState<{ story: StorySummary; index: number } | null>(
    null,
  );
  const [featured, setFeatured] = useState<StorySummary[]>([]);
  const [followed, setFollowed] = useState<string[]>([]);
  const [followBusy, setFollowBusy] = useState('');
  const [ownStoriesOnly, setOwnStoriesOnly] = useState(false);

  // The curated shelf: admins pin stories by rank, so it is fetched once.
  useEffect(() => {
    api
      .featuredStories(language || undefined)
      .then(setFeatured)
      .catch(() => setFeatured([]));
  }, [language]);

  const [params] = useSearchParams();
  const queryParam = params.get('q') ?? '';

  useEffect(() => {
    if (!queryParam) return;
    setQuery(queryParam);
    setTab('categories');
  }, [queryParam]);

  useEffect(() => {
    const state = location.state as { focusSearch?: boolean } | null;
    if (state?.focusSearch) {
      setTab('categories');
      searchRef.current?.focus();
    }
  }, [location.state]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');

    // The For-you tab runs the ranked pipeline; any filter or search falls back
    // to plain discovery so results stay predictable.
    const filtered = Boolean(query || language || category);
    const request =
      tab === 'browse' && !filtered
        ? api.forYou(24).then((page) => {
            setOwnStoriesOnly(Boolean(page.ownStoriesOnly));
            return page.items;
          })
        : api
            .discover({
              q: query || undefined,
              language: language || undefined,
              category: category || undefined,
              sort,
              limit: 24,
            })
            .then((page) => page.items);

    void request
      .then((items) => {
        if (!cancelled) setStories(items);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [tab, query, language, category, sort]);

  // Shelf follows are per account, so the list is dropped on sign-out.
  useEffect(() => {
    if (!user) {
      setFollowed([]);
      return;
    }
    let cancelled = false;
    void api
      .followingCategories()
      .then((body) => !cancelled && setFollowed(body.slugs))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user]);

  const toggleFollow = (slug: string) => {
    if (followBusy) return;
    setFollowBusy(slug);
    void api
      .followCategory(slug)
      .then((body) => {
        setFollowed((current) =>
          body.following ? [...current, slug] : current.filter((item) => item !== slug),
        );
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setFollowBusy(''));
  };

  useEffect(() => {
    if (!user) {
      setContinueStory(null);
      return;
    }
    void api
      .library()
      .then((items) => {
        const first = items[0];
        if (first) setContinueStory({ story: first, index: first.lastChapter.index });
      })
      .catch(() => setContinueStory(null));
  }, [user]);

  const premium = useMemo(() => stories.filter((story) => story.isPremium).slice(0, 8), [stories]);

  const languageOptions = useMemo(
    () => [
      { code: '', label: t('allLanguages') },
      ...contentLanguages.map((l) => ({ code: l.code, label: l.label })),
    ],
    [t, contentLanguages],
  );

  return (
    <div className={`space-y-5 ${continueStory ? 'pb-16' : ''}`}>
      <div className="flex items-center gap-6 border-b border-ink-200 text-sm font-semibold">
        {(
          [
            { id: 'home', label: t('homeTitle') },
            { id: 'browse', label: t('browseCategories') },
            { id: 'categories', label: t('categories') },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            className={`-mb-px border-b-2 pb-2.5 transition ${
              tab === item.id
                ? 'border-saffron-500 text-saffron-600'
                : 'border-transparent text-ink-500 hover:text-ink-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-coral-400">{error}</p>}

      {tab === 'home' ? (
        <HomeDashboard
          onBrowse={(slug?: string) => {
            setCategory(slug ?? '');
            setTab('browse');
          }}
        />
      ) : tab === 'browse' ? (
        <div className="space-y-6">
          <Link
            to="/wallet"
            className="relative block overflow-hidden rounded-2xl border border-gold-500/30 bg-gradient-to-r from-[#20180b] via-[#2a1f10] to-[#151013] p-5"
          >
            <div className="relative z-10 max-w-[70%]">
              <p className="text-[10px] uppercase tracking-[0.2em] text-gold-400">
                {t('awardKicker')}
              </p>
              <h2 className="mt-2 font-display text-2xl font-semibold text-gold-400">
                {t('awardTitle')}
              </h2>
              <p className="mt-1 text-xs text-gold-400/80">{t('awardSeason')}</p>
              <span className="mt-3 inline-flex rounded-full border border-gold-500/50 px-3 py-1 text-[11px] font-semibold text-gold-400">
                {t('joinToday')}
              </span>
            </div>
            <span
              aria-hidden="true"
              className="absolute -right-2 top-1/2 -translate-y-1/2 text-gold-500/25"
            >
              <Icon name="diamond" size={92} />
            </span>
          </Link>

          {followed.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-ink-900">
                  {t('yourShelves')}
                </h2>
                <button
                  onClick={() => setTab('categories')}
                  className="text-xs font-semibold text-saffron-600"
                >
                  {t('seeAll')}
                </button>
              </div>
              <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 sm:mx-0 sm:px-0">
                {followed.map((slug) => (
                  <button
                    key={slug}
                    onClick={() => {
                      setCategory(slug);
                      setTab('categories');
                    }}
                    className="chip"
                  >
                    {categoryLabel(slug)}
                  </button>
                ))}
              </div>
            </section>
          )}

          {premium.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-gold-400">
                  <Icon name="diamond" size={16} /> {t('premiumShelf')}
                </h2>
                <Link to="/library" className="flex items-center gap-1 text-xs text-ink-500">
                  {t('more')} <Icon name="chevronRight" size={12} />
                </Link>
              </div>
              <div className="no-scrollbar -mx-3 flex gap-3 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
                {premium.map((story) => (
                  <div key={story.id} className="w-[116px] shrink-0">
                    <StoryCard story={story} />
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-ink-900">{t('forYou')}</h2>
              <button
                onClick={() => setTab('categories')}
                className="text-xs font-semibold text-saffron-600"
              >
                {t('seeAll')}
              </button>
            </div>

            {loading && <Spinner />}
            {!loading && stories.length === 0 && (
              <EmptyState
                title={ownStoriesOnly ? t('forYouOwnOnly') : t('emptyStories')}
                hint={ownStoriesOnly ? t('forYouOwnOnlyHint') : t('emptyStoriesHint')}
                action={
                  ownStoriesOnly ? (
                    <button onClick={() => setTab('categories')} className="btn-ghost mt-2 text-xs">
                      {t('browseCategories')}
                    </button>
                  ) : undefined
                }
              />
            )}

            <div className="space-y-2.5">
              {stories.map((story, index) => (
                <Fragment key={story.id}>
                  <StoryRow story={story} />
                  {ADS.bannerAtChapterEnd && (index + 1) % ADS.bannerEveryNStoriesInList === 0 && (
                    <AdSlot placement={category ? 'category' : 'explore'} />
                  )}
                </Fragment>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="space-y-4">
          <section className="rounded-xl border border-ink-300 bg-ink-100/60 p-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-ink-900">{t('yourShelves')}</h2>
              {followed.length > 0 && (
                <span className="text-[11px] text-ink-500">{followed.length}</span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-ink-500">{t('shelvesFollowHint')}</p>
            {followed.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {followed.map((slug) => (
                  <span key={slug} className="chip chip-active gap-1 pr-1">
                    <button onClick={() => setCategory(slug)}>{categoryLabel(slug)}</button>
                    <button
                      onClick={() => toggleFollow(slug)}
                      aria-label={`${t('unfollowShelf')}: ${categoryLabel(slug)}`}
                      className="rounded-full px-1 text-[11px] leading-none opacity-70 hover:opacity-100"
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}
          </section>

          {tab === 'categories' && featured.length > 0 && (
            <section>
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-base font-semibold text-ink-900">{t('editorsPicks')}</h2>
                <span className="text-[11px] text-ink-500">{featured.length} {t('storiesCount', { count: featured.length })}</span>
              </div>
              <div className="no-scrollbar -mx-3 mt-2 flex gap-3 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
                {featured.map((story) => (
                  <div key={story.id} className="w-36 shrink-0">
                    <StoryCard story={story} />
                  </div>
                ))}
              </div>
            </section>
          )}
          <div className="flex items-center gap-2 rounded-full border border-ink-300 bg-ink-100 px-3 py-2">
            <Icon name="search" size={16} className="text-ink-500" />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('searchPlaceholder')}
              className="w-full bg-transparent text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
              aria-label={t('searchLabel')}
            />
            {query && (
              <button onClick={() => setQuery('')} className="text-xs text-ink-500">
                ✕
              </button>
            )}
          </div>

          <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 sm:mx-0 sm:px-0">
            {languageOptions.map((option) => (
              <button
                key={option.code || 'all'}
                onClick={() => setLanguage(option.code)}
                className={`chip ${language === option.code ? 'chip-active' : ''}`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 sm:mx-0 sm:px-0">
            <button
              onClick={() => setCategory('')}
              className={`chip ${category === '' ? 'chip-active' : ''}`}
            >
              {t('allCategories')}
            </button>
            {shelves.map((item) => (
              <button
                key={item.slug}
                onClick={() => setCategory(item.slug)}
                className={`chip gap-1 ${category === item.slug ? 'chip-active' : ''}`}
              >
                {followed.includes(item.slug) && (
                  <Icon name="check" size={11} aria-hidden="true" />
                )}
                {categoryLabel(item.slug)}
              </button>
            ))}
          </div>

          {category && user && (
            <button
              onClick={() => toggleFollow(category)}
              disabled={followBusy === category}
              aria-pressed={followed.includes(category)}
              className={`chip ${
                followed.includes(category) ? 'chip-active' : ''
              } disabled:opacity-60`}
            >
              {followed.includes(category)
                ? `✓ ${t('followingShelf')}`
                : `+ ${t('followShelf')}`}
              {` · ${categoryLabel(category)}`}
            </button>
          )}

          <div className="flex items-center gap-2 text-xs text-ink-500">
            {t('sortBy')}
            {(
              [
                { id: 'recent', label: t('sortRecent') },
                { id: 'popular', label: t('sortPopular') },
                { id: 'rating', label: t('sortRating') },
              ] as const
            ).map((option) => (
              <button
                key={option.id}
                onClick={() => setSort(option.id)}
                className={`rounded-full px-2.5 py-1 ${
                  sort === option.id ? 'bg-ink-200 text-ink-900' : 'hover:text-ink-800'
                }`}
              >
                {option.label}
              </button>
            ))}
            <span className="ml-auto">
              {compactNumber(stories.length)} {t('storiesWord')}
            </span>
          </div>

          {loading && <Spinner />}
          {!loading && stories.length === 0 && (
            <EmptyState title={t('emptyFilter')} hint={t('emptyFilterHint')} />
          )}

          <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
            {stories.map((story) => (
              <StoryCard key={story.id} story={story} />
            ))}
          </div>
        </div>
      )}

      {continueStory && (
        <div className="fixed inset-x-0 bottom-[72px] z-20 mx-auto max-w-5xl pb-2 pl-3 pr-32 md:bottom-4 md:pr-3">
          <Link
            to={`/read/${continueStory.story.id}/${continueStory.index}`}
            className="flex items-center gap-3 rounded-xl border border-ink-300 bg-ink-200/95 px-3 py-2 shadow-lift backdrop-blur"
          >
            <Cover story={continueStory.story} size="sm" className="w-8" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-ink-500">{t('resumeReading')}</p>
              <p className="truncate text-sm font-semibold text-ink-900">{continueStory.story.title}</p>
            </div>
            <span className="text-xs font-semibold text-saffron-600">{t('readNow')}</span>
          </Link>
        </div>
      )}
    </div>
  );
}
