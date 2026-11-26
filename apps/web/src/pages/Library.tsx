import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdSlot } from '../components/AdSlot';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { coverGradient, relativeDate } from '../lib/format';
import { usePrefs } from '../lib/prefs';

type LibraryItem = Awaited<ReturnType<typeof api.library>>[number];

export function Library() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    void api
      .library()
      .then(setItems)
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
              {(index + 1) % 6 === 0 && <AdSlot placement="list-banner" className="mt-3" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
