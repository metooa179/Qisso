import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { storyStatusLabel } from '@qisso/shared';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';
import { relativeDate } from '../lib/format';

type ListView = Awaited<ReturnType<typeof api.readingList>>;

export function ReadingListDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t, locale } = usePrefs();
  const [view, setView] = useState<ListView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');

  const load = useCallback(async () => {
    if (!user || !id) return;
    try {
      const data = await api.readingList(id);
      setView(data);
      setName(data.list.name);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [id, user]);

  useEffect(() => {
    void load();
  }, [load]);

  async function rename() {
    const next = name.trim();
    if (!view || !next || next === view.list.name) {
      setRenaming(false);
      return;
    }
    setBusy('rename');
    try {
      const list = await api.updateReadingList(view.list.id, { name: next });
      setView((current) => (current ? { ...current, list } : current));
      setRenaming(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function removeList() {
    if (!view) return;
    if (!window.confirm(t('readingListDeleteConfirm'))) return;
    setBusy('delete');
    try {
      await api.deleteReadingList(view.list.id);
      navigate('/library');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  async function removeStory(storyId: string) {
    if (!view) return;
    setBusy(storyId);
    try {
      const { itemCount } = await api.removeFromReadingList(view.list.id, storyId);
      setView((current) =>
        current
          ? {
              list: { ...current.list, itemCount },
              items: current.items.filter((item) => item.story.id !== storyId),
            }
          : current,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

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
  if (!view) return <div className="text-sm text-red-600">{error || t('readingListEmpty')}</div>;

  return (
    <div className="space-y-5">
      <Link to="/library" className="inline-flex items-center gap-1 text-xs font-semibold text-ink-500">
        <Icon name="arrowLeft" size={13} /> {t('myLibrary')}
      </Link>

      <header className="space-y-1">
        {renaming ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={60}
              aria-label={t('readingListName')}
              className="input min-w-0 flex-1 text-sm"
            />
            <button onClick={() => void rename()} disabled={busy === 'rename'} className="btn-primary text-xs">
              {t('save')}
            </button>
            <button onClick={() => setRenaming(false)} className="btn-ghost text-xs">
              {t('cancel')}
            </button>
          </div>
        ) : (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="eyebrow">{t('readingListsTitle')}</p>
              <h1 className="mt-1 truncate text-2xl font-semibold">{view.list.name}</h1>
              <p className="mt-1 text-xs text-ink-500">
                {t('readingListCount', { count: view.list.itemCount })}
                {view.list.description ? ` · ${view.list.description}` : ''}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button onClick={() => setRenaming(true)} className="btn-ghost text-xs">
                {t('readingListRename')}
              </button>
              <button
                onClick={() => void removeList()}
                disabled={busy === 'delete'}
                className="text-xs font-semibold text-red-600"
              >
                {t('readingListDelete')}
              </button>
            </div>
          </div>
        )}
      </header>

      {error && <div className="text-sm text-red-600">{error}</div>}

      {view.items.length === 0 ? (
        <EmptyState
          title={t('readingListEmpty')}
          hint={t('readingListsHint')}
          action={
            <Link to="/" className="btn-primary mt-2">
              {t('findStories')}
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {view.items.map((item) => (
            <li key={item.story.id} className="card flex items-center gap-3 p-3">
              <Link to={`/story/${item.story.slug}`} className="shrink-0">
                <Cover story={item.story} size="sm" />
              </Link>
              <div className="min-w-0 flex-1">
                <Link
                  to={`/story/${item.story.slug}`}
                  className="block truncate text-sm font-semibold text-ink-900"
                >
                  {item.story.title}
                </Link>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-ink-500">
                  <span className="rounded-full bg-ink-100 px-2 py-0.5 font-semibold text-ink-700">
                    {storyStatusLabel(locale, item.story.status)}
                  </span>
                  {item.lastChapter ? (
                    <span>
                      {t('chapter')} {item.lastChapter.index} · {t('libraryProgress', { percent: item.percent })}
                    </span>
                  ) : (
                    <span>{t('storyStartReading')}</span>
                  )}
                </p>
                <p className="mt-0.5 text-[11px] text-ink-400">
                  {item.newChapters > 0
                    ? t('libraryNewChapters', { count: item.newChapters })
                    : t('libraryUpToDate')}{' '}
                  · {relativeDate(item.addedAt)}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Link
                  to={`/read/${item.story.id}/${item.lastChapter?.index ?? 1}`}
                  className="btn-ghost text-xs"
                >
                  {item.lastChapter ? t('continueReading') : t('storyStartReading')}
                </Link>
                <button
                  onClick={() => void removeStory(item.story.id)}
                  disabled={busy === item.story.id}
                  className="text-[11px] text-ink-400 hover:text-red-600"
                >
                  {t('remove')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
