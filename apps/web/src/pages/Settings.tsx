import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CATEGORIES } from '@katha/shared';
import { Icon, type IconName } from '../components/Icon';
import { Avatar, EmptyState } from '../components/UI';
import { useAuth } from '../lib/auth';
import { useReaderSettings } from '../lib/reader-settings';

const PREFS_KEY = 'katha.prefs';

interface Prefs {
  categories: string[];
  notifications: boolean;
}

function readPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { categories: [], notifications: true, ...JSON.parse(raw) } as Prefs;
  } catch {
    /* ignore malformed prefs and fall back to defaults */
  }
  return { categories: [], notifications: true };
}

export function Settings() {
  const { user, signOut } = useAuth();
  const { settings, setTheme } = useReaderSettings();
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);

  if (!user) {
    return (
      <EmptyState
        title="सेटिंग्स के लिए साइन इन करें"
        action={
          <Link to="/login" className="btn-primary mt-2">
            साइन इन
          </Link>
        }
      />
    );
  }

  const darkMode = settings.theme === 'dark';

  async function invite() {
    const url = `${window.location.origin}/signup?ref=${user?.id.slice(0, 6) ?? ''}`;
    try {
      await navigator.clipboard.writeText(url);
      setNotice('आमंत्रण लिंक कॉपी हो गया — दोस्तों को भेजें।');
    } catch {
      setNotice(url);
    }
  }

  const rows: Array<{ label: string; icon: IconName; onClick: () => void; hint?: string }> = [
    { label: 'अकाउंट', icon: 'users', onClick: () => navigate('/account') },
    { label: 'पसंदीदा श्रेणी', icon: 'heart', onClick: () => document.getElementById('prefs')?.scrollIntoView({ behavior: 'smooth' }) },
    { label: 'सूचनाएँ', icon: 'bell', onClick: () => setPrefs((p) => ({ ...p, notifications: !p.notifications })), hint: prefs.notifications ? 'चालू' : 'बंद' },
    { label: 'नाइट मोड', icon: 'moon', onClick: () => setTheme(darkMode ? 'light' : 'dark'), hint: darkMode ? 'चालू' : 'बंद' },
    { label: 'दोस्तों को आमंत्रित करें', icon: 'share', onClick: () => void invite() },
    { label: 'अपडेट', icon: 'download', onClick: () => setNotice('कथा v0.1.0 · सब कुछ अप-टू-डेट है।') },
    {
      label: 'हेल्प सेंटर',
      icon: 'help',
      onClick: () => window.dispatchEvent(new Event('katha:support-open')),
    },
    { label: 'हमें संपर्क करें', icon: 'mail', onClick: () => { window.location.href = 'mailto:support@katha.app'; } },
    ...(user.role === 'ADMIN'
      ? [{ label: 'एडमिन पैनल', icon: 'shield' as IconName, onClick: () => navigate('/admin') }]
      : []),
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="btn-quiet -ml-2 px-2" aria-label="वापस">
          <Icon name="arrowLeft" size={18} />
        </button>
        <h1 className="font-display text-lg font-semibold text-ink-900">सेटिंग्स</h1>
      </div>

      <section className="flex flex-col items-center gap-2 py-4">
        <Link to="/account" className="relative">
          <Avatar name={user.displayName} size={86} />
          <span className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full border-2 border-ink-50 bg-ink-300 text-ink-800">
            <Icon name="camera" size={13} />
          </span>
        </Link>
        <p className="text-base font-semibold text-ink-900">{user.displayName}</p>
        <p className="text-xs text-ink-500">
          {user.role === 'ADMIN' ? 'प्रशासक' : user.role === 'WRITER' ? 'लेखक' : 'पाठक'} · {user.email}
        </p>
      </section>

      {notice && (
        <p className="rounded-xl border border-saffron-500/40 bg-saffron-500/10 px-3 py-2 text-xs text-saffron-600">
          {notice}
        </p>
      )}

      <section className="card divide-y divide-ink-200 overflow-hidden">
        {rows.map((row) => (
          <button key={row.label} onClick={row.onClick} className="row w-full text-left">
            <span className="flex items-center gap-3">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-ink-200 text-saffron-600">
                <Icon name={row.icon} size={15} />
              </span>
              <span className="text-sm text-ink-800">{row.label}</span>
            </span>
            <span className="flex items-center gap-2 text-xs text-ink-500">
              {row.hint}
              <Icon name="chevronRight" size={14} />
            </span>
          </button>
        ))}
      </section>

      <section id="prefs" className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">पसंदीदा श्रेणियाँ</h2>
        <p className="text-[11px] text-ink-500">इन श्रेणियों की कहानियाँ होम पर पहले दिखेंगी।</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {CATEGORIES.map((category) => {
            const active = prefs.categories.includes(category.slug);
            return (
              <button
                key={category.slug}
                onClick={() =>
                  setPrefs((current) => ({
                    ...current,
                    categories: active
                      ? current.categories.filter((slug) => slug !== category.slug)
                      : [...current.categories, category.slug],
                  }))
                }
                className={`chip ${active ? 'chip-active' : ''}`}
              >
                {category.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className="card divide-y divide-ink-200 overflow-hidden">
        <button
          onClick={() => {
            signOut();
            navigate('/');
          }}
          className="row w-full text-left text-sm text-coral-400"
        >
          साइन आउट
          <Icon name="chevronRight" size={14} />
        </button>
        <Link to="/account" className="row text-sm text-coral-400">
          अकाउंट डिलीट/डीएक्टिवेट करें
          <Icon name="chevronRight" size={14} />
        </Link>
      </section>
    </div>
  );
}
