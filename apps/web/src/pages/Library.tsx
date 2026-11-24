import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdSlot } from '../components/AdSlot';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { coverGradient, relativeDate } from '../lib/format';

type LibraryItem = Awaited<ReturnType<typeof api.library>>[number];

export function Library() {
  const { user, loading: authLoading } = useAuth();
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
        title="लाइब्रेरी देखने के लिए साइन इन करें"
        hint="आपकी पढ़ी हुई कहानियाँ यहाँ सुरक्षित रहेंगी।"
        action={
          <Link to="/login" className="btn-primary mt-2">
            साइन इन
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
        <p className="eyebrow">आपकी रैक</p>
        <h1 className="mt-1 text-2xl font-semibold">मेरी लाइब्रेरी</h1>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="अभी कोई कहानी नहीं"
          hint="जो कहानी पढ़ना शुरू करेंगे, वह यहाँ अपने आप जुड़ जाएगी।"
          action={
            <Link to="/" className="btn-primary mt-2">
              कहानियाँ खोजें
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
                    अध्याय {item.lastChapter.index} · {item.lastChapter.title}
                  </p>
                  <p className="mt-1 text-[11px] text-ink-400">
                    {relativeDate(item.lastReadAt)} पढ़ा
                  </p>
                </div>
                <span className="btn-ghost shrink-0 text-xs">पढ़ना जारी रखें</span>
              </Link>
              {(index + 1) % 6 === 0 && <AdSlot placement="list-banner" className="mt-3" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
