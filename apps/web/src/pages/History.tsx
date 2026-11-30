import { useEffect, useState } from 'react';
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

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    void api
      .readingHistory(100)
      .then(setRows)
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
    <div className="space-y-4">
      <div>
        <p className="eyebrow">{t('readingHistory')}</p>
        <h1 className="mt-1 text-2xl font-semibold">{t('readingHistory')}</h1>
        <p className="mt-1 text-xs text-ink-500">{t('historyHint')}</p>
      </div>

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
            <li key={row.chapterId}>
              <Link
                to={`/read/${row.storyId}/${row.chapterIndex}`}
                className="card flex items-center gap-3 p-3 transition hover:shadow-lift"
              >
                <Icon name="book" size={16} className="shrink-0 text-saffron-500" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink-900">{row.storyTitle}</p>
                  <p className="truncate text-[11px] text-ink-500">
                    {t('chapter')} {row.chapterIndex} · {row.chapterTitle}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[11px] text-ink-400">{relativeDate(row.readAt)}</p>
                  {row.percent > 0 && (
                    <p className="text-[11px] text-ink-400">{row.percent}%</p>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
