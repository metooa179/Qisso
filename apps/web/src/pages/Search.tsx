import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type {
  SearchCategoryHit,
  SearchHistoryEntry,
  SearchPersonHit,
  SearchResponse,
  SearchStoryHit,
  SearchSuggestion,
  SearchTagHit,
  SearchTrendingTerm,
} from '@qisso/shared';
import { Icon } from '../components/Icon';
import { StoryCard } from '../components/StoryCard';
import { Avatar, EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useContentLanguages } from '../lib/languages';
import { usePrefs } from '../lib/prefs';

type Tab = 'all' | 'story' | 'writer' | 'user' | 'category' | 'tag';

const TABS = [
  { key: 'all', labelKey: 'searchAll' },
  { key: 'story', labelKey: 'searchStories' },
  { key: 'writer', labelKey: 'searchWriters' },
  { key: 'user', labelKey: 'searchUsers' },
  { key: 'category', labelKey: 'searchCategories' },
  { key: 'tag', labelKey: 'searchTags' },
] as const satisfies ReadonlyArray<{ key: Tab; labelKey: string }>;

/** The reason a story matched, drawn under its card. */
const MATCH_KEYS = {
  title: 'searchMatchedTitle',
  tags: 'searchMatchedTags',
  description: 'searchMatchedDescription',
  author: 'searchMatchedAuthor',
} as const satisfies Record<SearchStoryHit['matchedOn'], string>;

export function Search() {
  const { t } = usePrefs();
  const { user } = useAuth();
  const contentLanguages = useContentLanguages();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const query = params.get('q') ?? '';
  const tab = (params.get('type') as Tab | null) ?? 'all';
  const language = params.get('lang') ?? '';

  const [draft, setDraft] = useState(query);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [stories, setStories] = useState<SearchStoryHit[]>([]);
  const [people, setPeople] = useState<SearchPersonHit[]>([]);
  const [categories, setCategories] = useState<SearchCategoryHit[]>([]);
  const [tags, setTags] = useState<SearchTagHit[]>([]);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [trending, setTrending] = useState<SearchTrendingTerm[]>([]);
  const [history, setHistory] = useState<SearchHistoryEntry[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const languageOptions = useMemo(
    () => [
      { code: '', label: t('searchAllLanguages') },
      ...contentLanguages.map((row) => ({ code: row.code, label: row.label })),
    ],
    [t, contentLanguages],
  );

  const writeParams = useCallback(
    (next: { q?: string; type?: Tab; lang?: string }) => {
      const search = new URLSearchParams(params);
      const apply = (key: string, value: string | undefined, fallback = '') => {
        if (value === undefined) return;
        if (!value || value === fallback) search.delete(key);
        else search.set(key, value);
      };
      apply('q', next.q);
      apply('type', next.type, 'all');
      apply('lang', next.lang);
      setParams(search, { replace: true });
    },
    [params, setParams],
  );

  const submit = useCallback(
    (value: string) => {
      setShowSuggestions(false);
      writeParams({ q: value.trim() });
    },
    [writeParams],
  );

  // Typing is debounced; the URL is only written when the reader submits, so the
  // back button steps through real searches instead of every keystroke.
  useEffect(() => {
    const handle = window.setTimeout(() => {
      if (draft.trim() === query) return;
      submit(draft);
    }, 450);
    return () => window.clearTimeout(handle);
  }, [draft, query, submit]);

  useEffect(() => {
    setDraft(query);
  }, [query]);

  useEffect(() => {
    const focus = (window.history.state?.usr as { focusSearch?: boolean } | null)?.focusSearch;
    if (focus) inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!query) {
      setResult(null);
      setStories([]);
      setPeople([]);
      setCategories([]);
      setTags([]);
      return;
    }
    let live = true;
    setLoading(true);
    setError('');

    const run = async () => {
      if (tab === 'all') {
        const body = await api.search({ q: query, language: language || undefined });
        if (!live) return;
        setResult(body);
        setStories(body.stories.items);
        setPeople([...body.writers.items, ...body.users.items]);
        setCategories(body.categories.items);
        setTags(body.tags.items);
        return;
      }
      if (tab === 'story') {
        const page = await api.searchStories({
          q: query,
          language: language || undefined,
          limit: 20,
        });
        if (!live) return;
        setStories(page.items);
        setPeople([]);
        setCategories([]);
        setTags([]);
        return;
      }
      if (tab === 'writer' || tab === 'user') {
        const rows = await api.searchPeople({ q: query, kind: tab, limit: 20 });
        if (!live) return;
        setPeople(rows);
        setStories([]);
        setCategories([]);
        setTags([]);
        return;
      }
      if (tab === 'category') {
        const rows = await api.searchCategories({ q: query, limit: 20 });
        if (!live) return;
        setCategories(rows);
        setStories([]);
        setPeople([]);
        setTags([]);
        return;
      }
      const rows = await api.searchTags({ q: query, limit: 20 });
      if (!live) return;
      setTags(rows);
      setStories([]);
      setPeople([]);
      setCategories([]);
    };

    run()
      .catch((cause: unknown) => {
        if (live) setError(errorMessage(cause));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [query, tab, language]);

  useEffect(() => {
    if (!draft.trim()) {
      setSuggestions([]);
      return;
    }
    let live = true;
    const handle = window.setTimeout(() => {
      api
        .searchSuggestions({ q: draft, language: language || undefined })
        .then((rows) => live && setSuggestions(rows))
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(handle);
    };
  }, [draft, language]);

  useEffect(() => {
    api
      .searchTrending({ window: 'week', limit: 10 })
      .then(setTrending)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!user) return;
    api.searchHistory(10).then(setHistory).catch(() => undefined);
  }, [user, query]);

  const removeHistory = async (id: string) => {
    setHistory((rows) => rows.filter((row) => row.id !== id));
    await api.deleteSearchHistory(id).catch(() => undefined);
  };

  const clearHistory = async () => {
    setHistory([]);
    await api.clearSearchHistory().catch(() => undefined);
  };

  const total =
    (result?.stories.total ?? stories.length) +
    (result ? result.writers.total + result.users.total : people.length) +
    categories.length +
    tags.length;

  return (
    <div className="space-y-5">
      <div className="relative">
        <div className="flex items-center gap-2 rounded-full border border-ink-300 bg-ink-100 px-4 py-2.5">
          <Icon name="search" size={18} className="text-ink-500" />
          <input
            ref={inputRef}
            value={draft}
            autoFocus
            onChange={(event) => {
              setDraft(event.target.value);
              setShowSuggestions(true);
            }}
            onFocus={() => setShowSuggestions(true)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit(draft);
              if (event.key === 'Escape') setShowSuggestions(false);
            }}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchLabel')}
            className="w-full bg-transparent text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />
          {draft && (
            <button
              onClick={() => {
                setDraft('');
                submit('');
                inputRef.current?.focus();
              }}
              className="text-xs text-ink-500"
              aria-label={t('searchClearInput')}
            >
              ✕
            </button>
          )}
        </div>

        {showSuggestions && suggestions.length > 0 && (
          <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-2xl border border-ink-200 bg-ink-100 shadow-lift">
            <p className="px-4 pt-3 text-[11px] font-semibold uppercase tracking-wide text-ink-500">
              {t('searchSuggestions')}
            </p>
            <ul className="pb-2">
              {suggestions.map((row) => (
                <li key={`${row.kind}-${row.text}`}>
                  <button
                    onClick={() => {
                      if (row.href) {
                        setShowSuggestions(false);
                        navigate(row.href);
                        return;
                      }
                      setDraft(row.text);
                      submit(row.text);
                    }}
                    className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ink-800 hover:bg-ink-200"
                  >
                    <Icon
                      name={row.kind === 'writer' ? 'user' : row.kind === 'trending' ? 'fire' : 'search'}
                      size={14}
                      className="shrink-0 text-ink-500"
                    />
                    <span className="truncate">{row.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 sm:mx-0 sm:px-0">
        {TABS.map((row) => (
          <button
            key={row.key}
            onClick={() => writeParams({ type: row.key })}
            className={`chip ${tab === row.key ? 'chip-active' : ''}`}
          >
            {t(row.labelKey)}
          </button>
        ))}
      </div>

      <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 sm:mx-0 sm:px-0">
        {languageOptions.map((option) => (
          <button
            key={option.code || 'all'}
            onClick={() => writeParams({ lang: option.code })}
            className={`chip ${language === option.code ? 'chip-active' : ''}`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-coral-500">{error}</p>}

      {!query && (
        <div className="space-y-5">
          {history.length > 0 && (
            <section>
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-base font-semibold text-ink-900">{t('searchRecent')}</h2>
                <button onClick={clearHistory} className="text-xs text-ink-500 hover:text-ink-800">
                  {t('searchHistoryClear')}
                </button>
              </div>
              <ul className="mt-2 divide-y divide-ink-200 rounded-2xl border border-ink-200 bg-ink-100">
                {history.map((row) => (
                  <li key={row.id} className="flex items-center gap-2 px-3 py-2">
                    <Icon name="clock" size={14} className="shrink-0 text-ink-500" />
                    <button
                      onClick={() => {
                        setDraft(row.query);
                        submit(row.query);
                      }}
                      className="flex-1 truncate text-left text-sm text-ink-800"
                    >
                      {row.query}
                    </button>
                    <button
                      onClick={() => removeHistory(row.id)}
                      className="text-xs text-ink-500 hover:text-coral-500"
                      aria-label={t('searchHistoryClear')}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {trending.length > 0 && (
            <section>
              <h2 className="font-display text-base font-semibold text-ink-900">{t('searchTrending')}</h2>
              <div className="mt-2 flex flex-wrap gap-2">
                {trending.map((row) => (
                  <button
                    key={row.query}
                    onClick={() => {
                      setDraft(row.query);
                      submit(row.query);
                    }}
                    className="chip"
                  >
                    <Icon name="fire" size={12} className="mr-1 inline text-saffron-500" />
                    {row.query}
                  </button>
                ))}
              </div>
            </section>
          )}

          <EmptyState title={t('searchStartTitle')} hint={t('searchStartHint')} />
        </div>
      )}

      {query && loading && <Spinner />}

      {query && !loading && total === 0 && !error && (
        <EmptyState title={t('searchNoResults')} hint={t('searchNoResultsHint')} />
      )}

      {query && !loading && stories.length > 0 && (
        <section>
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-base font-semibold text-ink-900">{t('searchStories')}</h2>
            <span className="text-[11px] text-ink-500">
              {t('searchStoriesFound', { count: result?.stories.total ?? stories.length })}
            </span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {stories.map((hit) => (
              <div key={hit.story.id}>
                <StoryCard story={hit.story} />
                <p className="mt-1 text-[11px] text-ink-500">
                  {t(MATCH_KEYS[hit.matchedOn])}
                  {hit.matchedVia && ` · ${t('searchViaTerm', { term: hit.matchedVia })}`}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {query && !loading && people.length > 0 && (
        <section>
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-base font-semibold text-ink-900">
              {tab === 'user' ? t('searchUsers') : t('searchWriters')}
            </h2>
            <span className="text-[11px] text-ink-500">
              {t('searchPeopleFound', { count: people.length })}
            </span>
          </div>
          <ul className="mt-2 divide-y divide-ink-200 rounded-2xl border border-ink-200 bg-ink-100">
            {people.map((row) => (
              <li key={row.id}>
                <Link to={`/author/${row.id}`} className="flex items-center gap-3 px-3 py-2.5">
                  <Avatar name={row.displayName} src={row.avatarUrl} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 text-sm font-semibold text-ink-900">
                      <span className="truncate">{row.displayName}</span>
                      {row.verified && <Icon name="check" size={12} className="text-sky-400" />}
                    </span>
                    <span className="block truncate text-[11px] text-ink-500">
                      {row.username ? `@${row.username}` : t(row.role === 'WRITER' ? 'searchWriters' : 'searchUsers')}
                      {row.role === 'WRITER' &&
                        ` · ${t('searchStoriesFound', { count: row.storyCount })}`}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {query && !loading && categories.length > 0 && (
        <section>
          <h2 className="font-display text-base font-semibold text-ink-900">{t('searchCategories')}</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {categories.map((row) => (
              <button
                key={row.slug}
                onClick={() => {
                  setDraft(row.label);
                  submit(row.label);
                }}
                className="chip"
              >
                {row.label}
                <span className="ml-1 text-[10px] text-ink-500">{row.storyCount}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {query && !loading && tags.length > 0 && (
        <section>
          <h2 className="font-display text-base font-semibold text-ink-900">{t('searchTags')}</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {tags.map((row) => (
              <button
                key={row.tag}
                onClick={() => {
                  setDraft(row.tag);
                  submit(row.tag);
                }}
                className="chip"
              >
                #{row.tag}
                <span className="ml-1 text-[10px] text-ink-500">{row.storyCount}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
