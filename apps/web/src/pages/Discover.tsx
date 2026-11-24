import { Fragment, useEffect, useMemo, useState } from 'react';
import { ADS, CATEGORIES, LANGUAGES, type StorySummary } from '@katha/shared';
import { AdSlot } from '../components/AdSlot';
import { Icon } from '../components/Icon';
import { StoryCard } from '../components/StoryCard';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';

export function Discover() {
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<'recent' | 'popular' | 'rating'>('recent');
  const [cursor, setCursor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void api
      .discover({
        q: query || undefined,
        language: language || undefined,
        category: category || undefined,
        sort,
        limit: 24,
      })
      .then((page) => {
        if (cancelled) return;
        setStories(page.items);
        setCursor(page.nextCursor);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [query, language, category, sort]);

  const languageOptions = useMemo(
    () => [
      { code: '', label: 'सभी भाषाएँ' },
      ...LANGUAGES.map((l) => ({ code: l.code, label: l.label })),
    ],
    [],
  );

  return (
    <div className="space-y-8">
      <section className="relative overflow-hidden rounded-3xl bg-ink-900 px-6 py-12 text-ink-50 sm:px-10">
        <div
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full opacity-40 blur-3xl"
          style={{ background: 'radial-gradient(circle, #e08c3a 0%, transparent 70%)' }}
        />
        <div className="relative max-w-2xl">
          <p className="eyebrow text-saffron-300">भारतीय भाषाओं की कहानियाँ</p>
          <h1 className="mt-3 font-display text-4xl leading-[1.1] sm:text-5xl">
            हर भाषा में एक कहानी,
            <br />
            हर कहानी में एक दुनिया।
          </h1>
          <p className="mt-4 max-w-xl text-sm leading-relaxed text-ink-200">
            नए लेखक लिखते हैं, पाठक पढ़ते हैं, और पसंदीदा अध्याय खोलने पर कमाई सीधे लेखक तक
            पहुँचती है।
          </p>

          <div className="mt-6 flex items-center gap-2 rounded-full bg-white/95 p-1.5 shadow-lg">
            <span className="pl-3 text-ink-400">
              <Icon name="search" size={16} />
            </span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="कहानी, लेखक या शब्द खोजें"
              className="w-full bg-transparent py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
              aria-label="खोजें"
            />
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as typeof sort)}
              className="hidden shrink-0 rounded-full bg-ink-100 px-3 py-1.5 text-xs text-ink-700 focus:outline-none sm:block"
              aria-label="क्रम"
            >
              <option value="recent">नई</option>
              <option value="popular">लोकप्रिय</option>
              <option value="rating">रेटिंग</option>
            </select>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {languageOptions.map((option) => (
            <button
              key={option.code}
              onClick={() => setLanguage(option.code)}
              className={`chip ${language === option.code ? 'chip-active' : ''}`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          <button
            onClick={() => setCategory('')}
            className={`chip ${category === '' ? 'chip-active' : ''}`}
          >
            सभी श्रेणियाँ
          </button>
          {CATEGORIES.map((item) => (
            <button
              key={item.slug}
              onClick={() => setCategory(item.slug)}
              className={`chip ${category === item.slug ? 'chip-active' : ''}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error} — क्या API चल रहा है? <code className="text-xs">npm run dev:api</code>
        </div>
      )}

      {loading ? (
        <Spinner />
      ) : stories.length === 0 ? (
        <EmptyState
          title="कोई कहानी नहीं मिली"
          hint="फ़िल्टर बदलकर देखें, या पहली कहानी आप ही लिख दें।"
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {stories.map((story, index) => (
              <Fragment key={story.id}>
                <StoryCard story={story} />
                {(index + 1) % ADS.bannerEveryNStoriesInList === 0 &&
                  index !== stories.length - 1 && (
                    <AdSlot placement="list" className="sm:col-span-2 lg:col-span-3" />
                  )}
              </Fragment>
            ))}
          </div>
          {cursor && (
            <div className="flex justify-center pt-2">
              <button
                className="btn-ghost"
                onClick={() => {
                  setLoading(true);
                  void api
                    .discover({
                      q: query || undefined,
                      language: language || undefined,
                      category: category || undefined,
                      sort,
                      limit: 24,
                      cursor,
                    })
                    .then((page) => {
                      setStories((current) => [...current, ...page.items]);
                      setCursor(page.nextCursor);
                    })
                    .finally(() => setLoading(false));
                }}
              >
                और कहानियाँ देखें
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
