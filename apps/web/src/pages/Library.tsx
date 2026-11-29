import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdSlot } from '../components/AdSlot';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { coverGradient, languageLabel, relativeDate } from '../lib/format';
import { Cover } from '../components/Cover';
import { usePrefs } from '../lib/prefs';

type LibraryItem = Awaited<ReturnType<typeof api.library>>[number];
type SavedStory = Awaited<ReturnType<typeof api.savedStories>>[number];

export function Library() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [saved, setSaved] = useState<SavedStory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    void Promise.all([api.library(), api.savedStories()])
      .then(([progress, shelf]) => {
        setItems(progress);
        setSaved(shelf);
      })
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [user]);

  if (authLoading) return <Spinner />;
  if (!user) {
    return (
      <EmptyState
        title={t('librarySignIn')}
        hint={t('librarySignInHint')}
        action={
          <Link to="/login" className="btn-primary mt-2">
            {t('signIn')}
          </Link>
        }
      />
    );
  }

  if (loading) return <Spinner />;
  if (error) return <div className="text-sm text-red-600">{error}</div>;

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">{t('yourShelf')}</p>
        <h1 className="mt-1 text-2xl font-semibold">{t('myLibrary')}</h1>
      </div>

      {saved.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-base font-semibold text-ink-900">{t('savedStories')}</h2>
          <div className="no-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
            {saved.map((story) => (
              <Link
                key={story.id}
                to={`/story/${story.slug}`}
                className="card w-[132px] shrink-0 overflow-hidden p-2 transition hover:border-saffron-500/40"
              >
                <Cover story={story} size="sm" />
                <p className="mt-2 line-clamp-2 text-xs font-semibold leading-snug text-ink-900">
                  {story.title}
                </p>
                <p className="mt-1 truncate text-[11px] text-ink-500">
                  {story.author.displayName} · {languageLabel(story.language)}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {items.length === 0 ? (
        <EmptyState
          title={saved.length > 0 ? t('savedStories') : t('libraryEmpty')}
          hint={saved.length > 0 ? t('savedStoriesEmpty') : t('libraryEmptyHint')}
          action={
            <Link to="/" className="btn-primary mt-2">
              {t('findStories')}
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {items.map((item, index) => (
            <li key={item.id}>
              <Link
                to={`/read/${item.id}/${item.lastChapter.index}`}
                className="card flex items-center gap-4 p-4 transition hover:shadow-lift"
              >
                <span
                  className="grid h-16 w-12 shrink-0 place-items-center rounded-lg font-display text-lg text-white"
                  style={{ background: coverGradient(item.id) }}
                >
                  {item.title.slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink-900">{item.title}</p>
                  <p className="truncate text-xs text-ink-400">
                    {t('chapter')} {item.lastChapter.index} · {item.lastChapter.title}
                  </p>
                  <p className="mt-1 text-[11px] text-ink-400">
                    {t('readBadge')} · {relativeDate(item.lastReadAt)}
                  </p>
                </div>
                <span className="btn-ghost shrink-0 text-xs">{t('continueReading')}</span>
              </Link>
              {(index + 1) % 6 === 0 && <AdSlot placement="explore" className="mt-3" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
