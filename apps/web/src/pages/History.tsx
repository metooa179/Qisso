import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { relativeDate } from '../lib/format';
import { usePrefs } from '../lib/prefs';

type HistoryRow = Awaited<ReturnType<typeof api.readingHistory>>[number];

export function History() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setRows(await api.readingHistory(100));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    void load();
  }, [user, load]);

  async function removeOne(chapterId: string) {
    setBusy(chapterId);
    try {
      await api.clearReadingHistory(chapterId);
      setRows((current) => current.filter((row) => row.chapterId !== chapterId));
      setNotice(t('historyRemoved'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function clearAll() {
    if (!window.confirm(t('historyClearConfirm'))) return;
    setBusy('all');
    try {
      await api.clearReadingHistory();
      setRows([]);
      setNotice(t('historyCleared'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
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
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{t('readingHistory')}</p>
          <h1 className="mt-1 text-2xl font-semibold">{t('readingHistory')}</h1>
          <p className="mt-1 text-xs text-ink-500">{t('historyHint')}</p>
        </div>
        {rows.length > 0 && (
          <button
            onClick={() => void clearAll()}
            disabled={busy === 'all'}
            className="shrink-0 text-xs font-semibold text-red-600"
          >
            {t('historyClear')}
          </button>
        )}
      </div>

      {error && <div className="text-sm text-red-600">{error}</div>}
      {notice && <div className="text-xs text-ink-500">{notice}</div>}

      {rows.length === 0 ? (
        <EmptyState
          title={t('historyEmpty')}
          action={
            <Link to="/" className="btn-primary mt-2">
              {t('findStories')}
            </Link>
          }
        />
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.chapterId} className="card flex items-center gap-3 p-3">
              <Link
                to={`/read/${row.storyId}/${row.chapterIndex}`}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <Icon name="book" size={16} className="shrink-0 text-saffron-500" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-ink-900">
                    {row.storyTitle}
                  </span>
                  <span className="block truncate text-[11px] text-ink-500">
                    {t('chapter')} {row.chapterIndex} · {row.chapterTitle}
                  </span>
                </span>
                <span className="shrink-0 text-right text-[11px] text-ink-400">
                  <span className="block">{relativeDate(row.readAt)}</span>
                  {row.percent > 0 && <span className="block">{row.percent}%</span>}
                </span>
              </Link>
              <button
                onClick={() => void removeOne(row.chapterId)}
                disabled={busy === row.chapterId}
                className="shrink-0 text-[11px] text-ink-400 hover:text-red-600"
              >
                {t('historyRemove')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
