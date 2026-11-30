import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { storyStatusLabel } from '@qisso/shared';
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
type ReadingList = Awaited<ReturnType<typeof api.readingLists>>[number];
type OfflineChapter = ReturnType<typeof offlineShelf>[number];

/** How far into the last chapter the reader got, as a thin bar. */
function ProgressBar({ percent }: { percent: number }) {
  return (
    <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-ink-200/60">
      <span
        className="block h-full rounded-full bg-saffron-500"
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </span>
  );
}

export function Library() {
  const { user, loading: authLoading } = useAuth();
  const { t, locale } = usePrefs();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [saved, setSaved] = useState<SavedStory[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [lists, setLists] = useState<ReadingList[]>([]);
  const [offline, setOffline] = useState<OfflineChapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [listName, setListName] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const [progress, shelf, marks, named] = await Promise.all([
        api.library(),
        api.savedStories(),
        api.bookmarks(),
        api.readingLists(),
      ]);
      setItems(progress);
      setSaved(shelf);
      setBookmarks(marks);
      setLists(named);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    setOffline(offlineShelf());
    void load().finally(() => setLoading(false));
  }, [user, load]);

  async function removeFromShelf(storyId: string) {
    setBusy(`library-${storyId}`);
    try {
      await api.removeFromLibrary(storyId);
      setItems((rows) => rows.filter((row) => row.id !== storyId));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function removeSaved(storyId: string) {
    setBusy(`saved-${storyId}`);
    try {
      await api.saveStory(storyId);
      setSaved((rows) => rows.filter((row) => row.id !== storyId));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function removeBookmark(chapterId: string) {
    setBusy(`bookmark-${chapterId}`);
    try {
      await api.toggleBookmark(chapterId);
      setBookmarks((rows) => rows.filter((row) => row.chapterId !== chapterId));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function createList() {
    const name = listName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const list = await api.createReadingList({ name });
      setLists((rows) => [list, ...rows]);
      setListName('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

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

  return (
    <div className="space-y-7">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{t('yourShelf')}</p>
          <h1 className="mt-1 text-2xl font-semibold">{t('myLibrary')}</h1>
        </div>
        <Link to="/history" className="text-xs font-semibold text-saffron-600">
          {t('readingHistory')}
        </Link>
      </div>

      {error && <div className="text-sm text-red-600">{error}</div>}

      <section className="space-y-3">
        <h2 className="font-display text-base font-semibold text-ink-900">
          {t('continueReading')}
        </h2>
        {items.length === 0 ? (
          <EmptyState
            title={t('libraryEmpty')}
            hint={t('libraryEmptyHint')}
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
                <div className="card flex items-center gap-4 p-4">
                  <Link
                    to={`/story/${item.slug}`}
                    className="grid h-16 w-12 shrink-0 place-items-center rounded-lg font-display text-lg text-white"
                    style={{ background: coverGradient(item.id) }}
                  >
                    {item.title.slice(0, 1)}
                  </Link>
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/story/${item.slug}`}
                      className="block truncate font-medium text-ink-900"
                    >
                      {item.title}
                    </Link>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-500">
                      <span className="rounded-full bg-ink-100 px-2 py-0.5 font-semibold text-ink-700">
                        {storyStatusLabel(locale, item.status)}
                      </span>
                      <span>
                        {t('chapter')} {item.lastChapter.index} · {item.lastChapter.title}
                      </span>
                    </p>
                    <ProgressBar percent={item.percent} />
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-ink-400">
                      <span>{t('libraryProgress', { percent: item.percent })}</span>
                      {item.newChapters > 0 ? (
                        <span className="font-semibold text-saffron-600">
                          {t('libraryNewChapters', { count: item.newChapters })}
                        </span>
                      ) : (
                        <span>{t('libraryUpToDate')}</span>
                      )}
                      <span>· {relativeDate(item.lastReadAt)}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <Link
                      to={`/read/${item.id}/${item.lastChapter.index}`}
                      className="btn-ghost text-xs"
                    >
                      {t('continueReading')}
                    </Link>
                    <button
                      onClick={() => void removeFromShelf(item.id)}
                      disabled={busy === `library-${item.id}`}
                      className="text-[11px] text-ink-400 hover:text-red-600"
                    >
                      {t('libraryRemove')}
                    </button>
                  </div>
                </div>
                {(index + 1) % 6 === 0 && <AdSlot placement="explore" className="mt-3" />}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-display text-base font-semibold text-ink-900">
            {t('favoritesTitle')}
          </h2>
          <p className="text-[11px] text-ink-500">{t('favoritesHint')}</p>
        </div>
        {saved.length === 0 ? (
          <p className="card p-4 text-xs text-ink-500">{t('savedStoriesEmpty')}</p>
        ) : (
          <div className="no-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
            {saved.map((story) => (
              <div key={story.id} className="card relative w-[132px] shrink-0 overflow-hidden p-2">
                <Link to={`/story/${story.slug}`} className="block">
                  <Cover story={story} size="sm" />
                  <p className="mt-2 line-clamp-2 text-xs font-semibold leading-snug text-ink-900">
                    {story.title}
                  </p>
                  <p className="mt-1 truncate text-[11px] text-ink-500">
                    {story.author.displayName} · {languageLabel(story.language)}
                  </p>
                </Link>
                <button
                  onClick={() => void removeSaved(story.id)}
                  disabled={busy === `saved-${story.id}`}
                  aria-label={t('favoritesRemove')}
                  className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-night-950/60 text-xs text-white"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-display text-base font-semibold text-ink-900">
            {t('readingListsTitle')}
          </h2>
          <p className="text-[11px] text-ink-500">{t('readingListsHint')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={listName}
            onChange={(event) => setListName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void createList();
            }}
            maxLength={60}
            placeholder={t('readingListNamePlaceholder')}
            aria-label={t('readingListName')}
            className="input min-w-0 flex-1 text-sm"
          />
          <button
            onClick={() => void createList()}
            disabled={creating || !listName.trim()}
            className="btn-primary shrink-0 text-xs disabled:opacity-50"
          >
            <Icon name="plus" size={14} /> {t('readingListCreate')}
          </button>
        </div>

        {lists.length === 0 ? (
          <p className="card p-4 text-xs text-ink-500">{t('readingListCreateHint')}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {lists.map((list) => (
              <li key={list.id}>
                <Link
                  to={`/library/list/${list.id}`}
                  className="card flex items-center gap-3 p-3 transition hover:shadow-lift"
                >
                  <span className="flex shrink-0 gap-1">
                    {list.covers.length === 0 ? (
                      <span className="grid h-14 w-10 place-items-center rounded-md bg-ink-100 text-ink-400">
                        <Icon name="book" size={16} />
                      </span>
                    ) : (
                      list.covers.slice(0, 3).map((cover, position) => (
                        <img
                          key={`${cover}-${position}`}
                          src={cover}
                          alt=""
                          className="h-14 w-10 rounded-md object-cover"
                          loading="lazy"
                        />
                      ))
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink-900">
                      {list.name}
                    </span>
                    <span className="block truncate text-[11px] text-ink-500">
                      {t('readingListCount', { count: list.itemCount })}
                      {list.description ? ` · ${list.description}` : ''}
                    </span>
                  </span>
                  <Icon name="chevronRight" size={14} className="shrink-0 text-ink-400" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {bookmarks.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-base font-semibold text-ink-900">
            {t('bookmarksTitle')}
          </h2>
          <ul className="space-y-2">
            {bookmarks.map((mark) => (
              <li
                key={mark.chapterId}
                className="card flex items-center gap-3 p-3 transition hover:shadow-lift"
              >
                <Link
                  to={`/read/${mark.storyId}/${mark.chapterIndex}`}
                  className="flex min-w-0 flex-1 items-center gap-3"
                >
                  <Icon name="bookmark" size={16} filled className="shrink-0 text-saffron-500" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink-900">
                      {mark.storyTitle}
                    </span>
                    <span className="block truncate text-[11px] text-ink-500">
                      {t('chapter')} {mark.chapterIndex} · {mark.chapterTitle}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-400">
                    {relativeDate(mark.createdAt)}
                  </span>
                </Link>
                <button
                  onClick={() => void removeBookmark(mark.chapterId)}
                  disabled={busy === `bookmark-${mark.chapterId}`}
                  className="shrink-0 text-[11px] text-ink-400 hover:text-red-600"
                >
                  {t('bookmarkRemove')}
                </button>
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
    </div>
  );
}
