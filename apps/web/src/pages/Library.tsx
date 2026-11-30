import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdSlot } from '../components/AdSlot';
import { Icon } from '../components/Icon';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { coverGradient, languageLabel, relativeDate } from '../lib/format';
import { Cover } from '../components/Cover';
import { usePrefs } from '../lib/prefs';
import { clearOffline, offlineShelf } from '../lib/offline';

type LibraryItem = Awaited<ReturnType<typeof api.library>>[number];
type SavedStory = Awaited<ReturnType<typeof api.savedStories>>[number];
type Bookmark = Awaited<ReturnType<typeof api.bookmarks>>[number];
type OfflineChapter = ReturnType<typeof offlineShelf>[number];

export function Library() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [saved, setSaved] = useState<SavedStory[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [offline, setOffline] = useState<OfflineChapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    setOffline(offlineShelf());
    void Promise.all([api.library(), api.savedStories(), api.bookmarks()])
      .then(([progress, shelf, marks]) => {
        setItems(progress);
        setSaved(shelf);
        setBookmarks(marks);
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
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{t('yourShelf')}</p>
          <h1 className="mt-1 text-2xl font-semibold">{t('myLibrary')}</h1>
        </div>
        <Link to="/history" className="text-xs font-semibold text-saffron-600">
          {t('readingHistory')}
        </Link>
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

      {bookmarks.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-ink-900">
              {t('bookmarksTitle')}
            </h2>
            <Link to="/history" className="text-xs font-semibold text-saffron-600">
              {t('readingHistory')}
            </Link>
          </div>
          <ul className="space-y-2">
            {bookmarks.map((mark) => (
              <li key={mark.chapterId}>
                <Link
                  to={`/read/${mark.storyId}/${mark.chapterIndex}`}
                  className="card flex items-center gap-3 p-3 transition hover:shadow-lift"
                >
                  <Icon name="bookmark" size={16} filled className="shrink-0 text-saffron-500" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink-900">{mark.storyTitle}</p>
                    <p className="truncate text-[11px] text-ink-500">
                      {t('chapter')} {mark.chapterIndex} · {mark.chapterTitle}
                    </p>
                  </div>
                  <span className="shrink-0 text-[11px] text-ink-400">
                    {relativeDate(mark.createdAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {offline.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-ink-900">
                {t('offlineShelf')}
              </h2>
              <p className="text-[11px] text-ink-500">{t('offlineShelfHint')}</p>
            </div>
            <button
              onClick={() => {
                clearOffline();
                setOffline([]);
              }}
              className="shrink-0 text-xs font-semibold text-ink-500"
            >
              {t('offlineClear')}
            </button>
          </div>
          <ul className="grid grid-cols-2 gap-2">
            {offline.slice(0, 6).map((entry) => (
              <li key={`${entry.storyId}-${entry.index}`}>
                <Link
                  to={`/read/${entry.storyId}/${entry.index}`}
                  className="card flex items-center gap-2 p-2.5 transition hover:shadow-lift"
                >
                  <Icon name="download" size={14} className="shrink-0 text-saffron-500" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ink-900">
                      {entry.content.storyTitle}
                    </p>
                    <p className="truncate text-[11px] text-ink-500">
                      {t('chapter')} {entry.index}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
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
